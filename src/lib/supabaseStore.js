import {
  addDaysStr,
  appendSwapNote,
  buildMealsForDate,
  computeLedgerFromRows,
  extractLatLngFromMapsUrl,
} from './ledgerEngine';
import { getSupabaseClient } from './supabaseClient';

function db() {
  const client = getSupabaseClient();
  if (!client) throw new Error('Supabase is not configured');
  return client;
}

function unwrap({ data, error }) {
  if (error) throw new Error(error.message || 'Supabase query failed');
  return data;
}

async function fetchAllTables(date) {
  const client = db();
  const [
    settingsRes,
    usthadsRes,
    familiesRes,
    hotelsRes,
    scheduleRes,
    mealsRes,
    expensesRes,
    reimbsRes,
    transfersRes,
  ] = await Promise.all([
    client.from('settings').select('key, value'),
    client.from('usthads').select('*').order('id', { ascending: true }),
    client.from('families').select('*').order('house_name', { ascending: true }),
    client.from('saved_hotels').select('*').order('name', { ascending: true }),
    client.from('weekly_schedule').select('*').order('day_of_week', { ascending: true }),
    client.from('meals').select('*'),
    client.from('hotel_expenses').select('*').order('id', { ascending: true }),
    client.from('reimbursements').select('*').order('id', { ascending: true }),
    client.from('usthad_transfers').select('*').order('id', { ascending: true }),
  ]);

  const settingsArr = unwrap(settingsRes) || [];
  const settings = {
    madrasa_name: 'Madrasa Food Manager',
    currency_symbol: '₹',
    food_secretary_name: 'Food Secretary',
    food_secretary_phone: '',
    food_secretary_upi: '',
    ...Object.fromEntries(settingsArr.map((r) => [r.key, r.value])),
  };

  return {
    date,
    settings,
    usthads: unwrap(usthadsRes) || [],
    families: unwrap(familiesRes) || [],
    saved_hotels: unwrap(hotelsRes) || [],
    weekly_schedule: unwrap(scheduleRes) || [],
    meals: unwrap(mealsRes) || [],
    hotel_expenses: unwrap(expensesRes) || [],
    reimbursements: unwrap(reimbsRes) || [],
    usthad_transfers: unwrap(transfersRes) || [],
  };
}

async function ensureMealRow(mealDate, mealSlot, overrides = {}) {
  const client = db();
  const existing = unwrap(
    await client.from('meals').select('*').eq('meal_date', mealDate).eq('meal_slot', mealSlot).maybeSingle()
  );
  if (existing) return existing;

  const activeUsthads = unwrap(await client.from('usthads').select('id').eq('is_active', 1).order('id', { ascending: true })) || [];
  const activeIds = activeUsthads.map((u) => u.id);
  const dayOfWeek = new Date(`${mealDate}T00:00:00Z`).getUTCDay();
  const tmpl = unwrap(
    await client.from('weekly_schedule').select('*').eq('day_of_week', dayOfWeek).eq('meal_slot', mealSlot).maybeSingle()
  );

  const attending = overrides.attending_usthad_ids || activeIds;
  const payload = {
    meal_date: mealDate,
    meal_slot: mealSlot,
    source_type: overrides.source_type || tmpl?.source_type || 'madrasa',
    family_id: overrides.family_id !== undefined ? overrides.family_id || null : tmpl?.family_id ?? null,
    headcount: Number(overrides.headcount ?? (attending.length || 1)),
    attending_usthad_ids: attending,
    notes: overrides.notes ?? tmpl?.notes ?? '',
  };

  return unwrap(await client.from('meals').insert(payload).select('*').single());
}

export const supabaseStore = {
  async checkConnection() {
    const client = getSupabaseClient();
    if (!client) return { status: 'unconfigured' };
    const { error } = await client.from('settings').select('key').limit(1);
    if (!error) return { status: 'connected' };
    if (
      error.code === 'PGRST205' ||
      error.code === '42P01' ||
      error.code === '42501' ||
      /does not exist|schema cache|permission denied/i.test(error.message)
    ) {
      return { status: 'needs_schema', error: error.message };
    }
    return { status: 'unreachable', error: error.message };
  },

  async getBootstrap(date) {
    const all = await fetchAllTables(date);
    const ledger = computeLedgerFromRows(all, date);
    const meals = buildMealsForDate(all, date, ledger);
    return {
      date,
      settings: all.settings,
      saved_hotels: all.saved_hotels,
      weekly_schedule: all.weekly_schedule,
      meals,
      ledger,
    };
  },

  async updateSettings(payload) {
    const client = db();
    const entries = Object.entries(payload).map(([key, value]) => ({
      key,
      value: String(value ?? '').trim(),
    }));
    unwrap(await client.from('settings').upsert(entries, { onConflict: 'key' }));
    return payload;
  },

  async createUsthad(payload) {
    const client = db();
    return unwrap(
      await client
        .from('usthads')
        .insert({
          name: String(payload.name || '').trim(),
          phone: String(payload.phone || '').trim(),
          upi_id: String(payload.upi_id || '').trim(),
          is_active: 1,
        })
        .select('*')
        .single()
    );
  },

  async updateUsthad(id, payload) {
    const client = db();
    return unwrap(
      await client
        .from('usthads')
        .update({
          ...(payload.name !== undefined ? { name: String(payload.name).trim() } : {}),
          ...(payload.phone !== undefined ? { phone: String(payload.phone).trim() } : {}),
          ...(payload.upi_id !== undefined ? { upi_id: String(payload.upi_id).trim() } : {}),
          ...(payload.is_active !== undefined ? { is_active: payload.is_active ? 1 : 0 } : {}),
        })
        .eq('id', id)
        .select('*')
        .single()
    );
  },

  async deleteUsthad(id) {
    const client = db();
    const [{ count: expCount }, { count: reimbCount }, { count: trCount }] = await Promise.all([
      client.from('hotel_expenses').select('id', { count: 'exact', head: true }).eq('paid_by_usthad_id', id),
      client.from('reimbursements').select('id', { count: 'exact', head: true }).eq('received_by_usthad_id', id),
      client.from('usthad_transfers').select('id', { count: 'exact', head: true }).or(`from_usthad_id.eq.${id},to_usthad_id.eq.${id}`),
    ]);
    if ((expCount || 0) + (reimbCount || 0) + (trCount || 0) > 0) {
      unwrap(await client.from('usthads').update({ is_active: 0 }).eq('id', id));
      return { deactivated: true };
    }
    unwrap(await client.from('usthads').delete().eq('id', id));
    return { deleted: true };
  },

  async createFamily(payload) {
    const client = db();
    const mapsUrl = String(payload.maps_url || '').trim();
    const ext = extractLatLngFromMapsUrl(mapsUrl);
    const lat = payload.latitude !== undefined && payload.latitude !== null && payload.latitude !== '' ? Number(payload.latitude) : ext.lat;
    const lng = payload.longitude !== undefined && payload.longitude !== null && payload.longitude !== '' ? Number(payload.longitude) : ext.lng;
    return unwrap(
      await client
        .from('families')
        .insert({
          house_name: String(payload.house_name || '').trim(),
          contact_name: String(payload.contact_name || '').trim(),
          phone: String(payload.phone || '').trim(),
          address: String(payload.address || '').trim(),
          landmark: String(payload.landmark || '').trim(),
          maps_url: mapsUrl || (lat != null && lng != null ? `https://maps.google.com/?q=${lat},${lng}` : ''),
          latitude: Number.isFinite(lat) ? lat : null,
          longitude: Number.isFinite(lng) ? lng : null,
          notes: String(payload.notes || '').trim(),
          is_active: 1,
        })
        .select('*')
        .single()
    );
  },

  async updateFamily(id, payload) {
    const client = db();
    const existing = unwrap(await client.from('families').select('*').eq('id', id).single());
    const mapsUrl = payload.maps_url !== undefined ? String(payload.maps_url).trim() : existing.maps_url;
    const ext = extractLatLngFromMapsUrl(mapsUrl);
    const lat = payload.latitude !== undefined ? (payload.latitude === '' || payload.latitude === null ? ext.lat : Number(payload.latitude)) : existing.latitude;
    const lng = payload.longitude !== undefined ? (payload.longitude === '' || payload.longitude === null ? ext.lng : Number(payload.longitude)) : existing.longitude;
    return unwrap(
      await client
        .from('families')
        .update({
          house_name: payload.house_name ?? existing.house_name,
          contact_name: payload.contact_name ?? existing.contact_name,
          phone: payload.phone ?? existing.phone,
          address: payload.address ?? existing.address,
          landmark: payload.landmark ?? existing.landmark,
          maps_url: mapsUrl || (lat != null && lng != null ? `https://maps.google.com/?q=${lat},${lng}` : ''),
          latitude: Number.isFinite(lat) ? lat : null,
          longitude: Number.isFinite(lng) ? lng : null,
          notes: payload.notes ?? existing.notes,
        })
        .eq('id', id)
        .select('*')
        .single()
    );
  },

  async deleteFamily(id) {
    const client = db();
    const famMeals = unwrap(await client.from('meals').select('id').eq('family_id', id)) || [];
    const mealIds = famMeals.map((m) => m.id);
    const [{ count: reimbCount }, expRes] = await Promise.all([
      client.from('reimbursements').select('id', { count: 'exact', head: true }).eq('family_id', id),
      mealIds.length > 0
        ? client.from('hotel_expenses').select('id', { count: 'exact', head: true }).in('meal_id', mealIds)
        : Promise.resolve({ count: 0 }),
    ]);
    if ((reimbCount || 0) + (expRes.count || 0) > 0) {
      unwrap(await client.from('families').update({ is_active: 0 }).eq('id', id));
      return { deactivated: true };
    }
    unwrap(await client.from('families').delete().eq('id', id));
    return { deleted: true };
  },

  async createSavedHotel(payload) {
    const client = db();
    const name = String(payload.name || '').trim();
    return unwrap(
      await client
        .from('saved_hotels')
        .upsert({ name, location: payload.location || '', phone: payload.phone || '' }, { onConflict: 'name' })
        .select('*')
        .single()
    );
  },

  async deleteSavedHotel(id) {
    unwrap(await db().from('saved_hotels').delete().eq('id', id));
    return { deleted: true };
  },

  async updateWeeklySchedule(payload) {
    return unwrap(
      await db()
        .from('weekly_schedule')
        .upsert(
          {
            day_of_week: payload.day_of_week,
            meal_slot: payload.meal_slot,
            source_type: payload.source_type,
            family_id: payload.family_id || null,
            notes: payload.notes || '',
          },
          { onConflict: 'day_of_week,meal_slot' }
        )
        .select('*')
        .single()
    );
  },

  async upsertMeal(payload) {
    const client = db();
    const existing = unwrap(
      await client.from('meals').select('*').eq('meal_date', payload.meal_date).eq('meal_slot', payload.meal_slot).maybeSingle()
    );
    const attending = payload.attending_usthad_ids || [];
    const nextPayload = {
      meal_date: payload.meal_date,
      meal_slot: payload.meal_slot,
      source_type: payload.source_type,
      family_id: payload.family_id || null,
      headcount: Number(payload.headcount ?? attending.length),
      attending_usthad_ids: attending,
      notes: payload.notes || '',
      updated_at: new Date().toISOString(),
      ...(payload.count_notified
        ? { count_notified: 1, count_notified_at: existing?.count_notified_at || new Date().toISOString() }
        : {}),
    };
    if (existing) {
      return unwrap(await client.from('meals').update(nextPayload).eq('id', existing.id).select('*').single());
    }
    return unwrap(await client.from('meals').insert(nextPayload).select('*').single());
  },

  async notifyMealCount(date, slot, payload) {
    const meal = await ensureMealRow(date, slot, payload);
    return unwrap(
      await db()
        .from('meals')
        .update({ count_notified: 1, count_notified_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq('id', meal.id)
        .select('*')
        .single()
    );
  },

  async swapMeals(payload) {
    const client = db();
    const { from_date, from_slot, to_date, to_slot, mode = 'swap' } = payload;
    const fromMeal = await ensureMealRow(from_date, from_slot);
    const toMeal = await ensureMealRow(to_date, to_slot);

    if (mode === 'swap') {
      await Promise.all([
        client
          .from('meals')
          .update({
            source_type: toMeal.source_type,
            family_id: toMeal.family_id,
            notes: appendSwapNote(fromMeal.notes, `Swapped with ${to_date} (${to_slot})`),
            updated_at: new Date().toISOString(),
          })
          .eq('id', fromMeal.id),
        client
          .from('meals')
          .update({
            source_type: fromMeal.source_type,
            family_id: fromMeal.family_id,
            notes: appendSwapNote(toMeal.notes, `Swapped with ${from_date} (${from_slot})`),
            updated_at: new Date().toISOString(),
          })
          .eq('id', toMeal.id),
      ]);
    } else {
      await Promise.all([
        client
          .from('meals')
          .update({
            source_type: fromMeal.source_type,
            family_id: fromMeal.family_id,
            notes: appendSwapNote(toMeal.notes, `Moved from ${from_date} (${from_slot})`),
            updated_at: new Date().toISOString(),
          })
          .eq('id', toMeal.id),
        client
          .from('meals')
          .update({
            source_type: payload.replacement_source_type || 'hotel',
            family_id: payload.replacement_family_id ? Number(payload.replacement_family_id) : null,
            notes: appendSwapNote(fromMeal.notes, `Moved to ${to_date} (${to_slot})`),
            updated_at: new Date().toISOString(),
          })
          .eq('id', fromMeal.id),
      ]);
    }
    return { ok: true };
  },

  async createHotelExpense(payload) {
    const client = db();
    const meal = await ensureMealRow(payload.meal_date, payload.meal_slot, {
      source_type: 'hotel',
      family_id: payload.family_id,
      attending_usthad_ids: payload.attending_usthad_ids,
    });
    if (meal.source_type !== 'hotel' || payload.family_id !== undefined) {
      unwrap(
        await client
          .from('meals')
          .update({
            source_type: 'hotel',
            family_id: payload.family_id !== undefined ? payload.family_id || null : meal.family_id,
            updated_at: new Date().toISOString(),
          })
          .eq('id', meal.id)
      );
    }

    const hotelName = String(payload.hotel_name || '').trim() || 'Hotel';
    const created = unwrap(
      await client
        .from('hotel_expenses')
        .insert({
          meal_id: meal.id,
          hotel_name: hotelName,
          amount: Number(payload.amount),
          paid_by_usthad_id: Number(payload.paid_by_usthad_id),
          covered_count: Number(payload.covered_count || 1),
          covered_usthad_ids: payload.covered_usthad_ids || [],
          family_informed: payload.family_informed ? 1 : 0,
          family_informed_at: payload.family_informed ? new Date().toISOString() : null,
          notes: String(payload.notes || '').trim(),
        })
        .select('*')
        .single()
    );

    if (hotelName.toLowerCase() !== 'hotel') {
      await client.from('saved_hotels').upsert({ name: hotelName }, { onConflict: 'name', ignoreDuplicates: true });
    }
    return created;
  },

  async createBulkHotelExpenses(payload) {
    const client = db();
    const meal = await ensureMealRow(payload.meal_date, payload.meal_slot, {
      source_type: 'hotel',
      family_id: payload.family_id,
      attending_usthad_ids: payload.attending_usthad_ids,
    });
    unwrap(
      await client
        .from('meals')
        .update({
          source_type: 'hotel',
          family_id: payload.family_id !== undefined ? payload.family_id || null : meal.family_id,
          updated_at: new Date().toISOString(),
        })
        .eq('id', meal.id)
    );

    const validItems = (payload.items || []).filter((it) => Number(it.amount) > 0 && it.paid_by_usthad_id);
    if (validItems.length === 0) throw new Error('Enter at least one valid hotel bill amount');

    const rows = validItems.map((it) => ({
      meal_id: meal.id,
      hotel_name: String(it.hotel_name || '').trim() || 'Hotel',
      amount: Number(it.amount),
      paid_by_usthad_id: Number(it.paid_by_usthad_id),
      covered_count: Number(it.covered_count || 1),
      covered_usthad_ids: it.covered_usthad_ids || [Number(it.paid_by_usthad_id)],
      family_informed: 0,
      notes: String(it.notes || '').trim(),
    }));
    unwrap(await client.from('hotel_expenses').insert(rows));

    const hotelNames = [...new Set(rows.map((r) => r.hotel_name).filter((n) => n.toLowerCase() !== 'hotel'))];
    if (hotelNames.length > 0) {
      await client.from('saved_hotels').upsert(hotelNames.map((name) => ({ name })), { onConflict: 'name', ignoreDuplicates: true });
    }
    return { meal_id: meal.id, count: rows.length };
  },

  async updateHotelExpense(id, payload) {
    return unwrap(
      await db()
        .from('hotel_expenses')
        .update({
          ...(payload.hotel_name !== undefined ? { hotel_name: String(payload.hotel_name).trim() || 'Hotel' } : {}),
          ...(payload.amount !== undefined ? { amount: Number(payload.amount) } : {}),
          ...(payload.paid_by_usthad_id !== undefined ? { paid_by_usthad_id: Number(payload.paid_by_usthad_id) } : {}),
          ...(payload.covered_count !== undefined ? { covered_count: Number(payload.covered_count) } : {}),
          ...(payload.covered_usthad_ids !== undefined ? { covered_usthad_ids: payload.covered_usthad_ids } : {}),
          ...(payload.notes !== undefined ? { notes: String(payload.notes).trim() } : {}),
        })
        .eq('id', id)
        .select('*')
        .single()
    );
  },

  async markExpenseInformed(id) {
    unwrap(
      await db()
        .from('hotel_expenses')
        .update({ family_informed: 1, family_informed_at: new Date().toISOString() })
        .eq('id', id)
    );
    return { ok: true };
  },

  async markMealInformed(mealId) {
    unwrap(
      await db()
        .from('hotel_expenses')
        .update({ family_informed: 1, family_informed_at: new Date().toISOString() })
        .eq('meal_id', mealId)
    );
    return { ok: true };
  },

  async deleteHotelExpense(id) {
    unwrap(await db().from('hotel_expenses').delete().eq('id', id));
    return { deleted: true };
  },

  async createReimbursement(payload) {
    const receivedByType = payload.received_by_type === 'usthad' ? 'usthad' : 'food_secretary';
    return unwrap(
      await db()
        .from('reimbursements')
        .insert({
          family_id: Number(payload.family_id),
          received_by_type: receivedByType,
          received_by_usthad_id:
            receivedByType === 'usthad' && payload.received_by_usthad_id
              ? Number(payload.received_by_usthad_id)
              : null,
          amount: Number(payload.amount),
          payment_date: payload.payment_date,
          payment_method: payload.payment_method || 'UPI / GPay',
          expense_id: payload.expense_id ? Number(payload.expense_id) : null,
          notes: String(payload.notes || '').trim(),
        })
        .select('*')
        .single()
    );
  },

  async deleteReimbursement(id) {
    unwrap(await db().from('reimbursements').delete().eq('id', id));
    return { deleted: true };
  },

  async createUsthadTransfer(payload) {
    const fromType = payload.from_type === 'usthad' ? 'usthad' : 'food_secretary';
    return unwrap(
      await db()
        .from('usthad_transfers')
        .insert({
          from_type: fromType,
          from_usthad_id: fromType === 'usthad' && payload.from_usthad_id ? Number(payload.from_usthad_id) : null,
          to_usthad_id: Number(payload.to_usthad_id),
          amount: Number(payload.amount),
          transfer_date: payload.transfer_date,
          notes: String(payload.notes || '').trim(),
        })
        .select('*')
        .single()
    );
  },

  async distributeFromSecretary(payload) {
    const valid = (payload.payouts || []).filter((p) => p.to_usthad_id && Number(p.amount) > 0);
    if (valid.length === 0) throw new Error('Enter at least one payout amount > 0');
    const rows = valid.map((p) => ({
      from_type: 'food_secretary',
      from_usthad_id: null,
      to_usthad_id: Number(p.to_usthad_id),
      amount: Number(p.amount),
      transfer_date: payload.transfer_date,
      notes: String(payload.notes || 'Divided by Food Secretary').trim(),
    }));
    unwrap(await db().from('usthad_transfers').insert(rows));
    return { count: rows.length };
  },

  async deleteUsthadTransfer(id) {
    unwrap(await db().from('usthad_transfers').delete().eq('id', id));
    return { deleted: true };
  },

  async seedDemo(todayStr) {
    const client = db();
    const [{ count: uCount }, { count: fCount }] = await Promise.all([
      client.from('usthads').select('id', { count: 'exact', head: true }),
      client.from('families').select('id', { count: 'exact', head: true }),
    ]);
    if ((uCount || 0) > 0 || (fCount || 0) > 0) return { ok: true };

    const today = todayStr || new Date().toISOString().slice(0, 10);
    await this.updateSettings({
      madrasa_name: 'Darul Huda Madrasa',
      food_secretary_name: 'Secretary Rasheed',
      food_secretary_upi: 'madrasasecretary@okicici',
    });

    const usthads = unwrap(
      await client
        .from('usthads')
        .insert([
          { name: 'Usthad Ahmad', phone: '919847001101', upi_id: 'ahmad@okicici', is_active: 1 },
          { name: 'Usthad Bilal', phone: '919847001102', upi_id: 'bilal@okaxis', is_active: 1 },
          { name: 'Usthad Yusuf', phone: '919847001103', upi_id: 'yusuf@oksbi', is_active: 1 },
          { name: 'Usthad Zaid', phone: '919847001104', upi_id: '', is_active: 1 },
        ])
        .select('*')
    );
    const [u1, u2, u3, u4] = usthads;

    const families = unwrap(
      await client
        .from('families')
        .insert([
          {
            house_name: 'Haji Ibrahim House',
            contact_name: 'Ibrahim K.',
            phone: '919895112201',
            address: 'Pallikkara Road, Ward 4',
            landmark: 'Near Old Juma Masjid, 2nd right after bridge, green gate',
            maps_url: 'https://maps.google.com/?q=11.2588,75.7804',
            latitude: 11.2588,
            longitude: 75.7804,
            notes: 'Usually sends money via GPay on Fridays',
          },
          {
            house_name: 'Koya Thangal House',
            contact_name: 'Musthafa Koya',
            phone: '919895112202',
            address: 'Market Junction East',
            landmark: 'Behind Cooperative Bank, white two-storey house',
            maps_url: 'https://maps.google.com/?q=11.2612,75.7841',
            latitude: 11.2612,
            longitude: 75.7841,
            notes: 'Confirm count by 11:30 AM for lunch',
          },
          {
            house_name: 'Abdurrahman Haji House',
            contact_name: 'Sadiq Ali',
            phone: '919895112203',
            address: 'Canal Side Lane',
            landmark: 'Opposite Primary School gate, blue roof',
            maps_url: 'https://maps.google.com/?q=11.2545,75.7762',
            latitude: 11.2545,
            longitude: 75.7762,
            notes: '',
          },
          {
            house_name: 'Noor Mahal (Rashid)',
            contact_name: 'Rashid P.',
            phone: '919895112204',
            address: 'Hilltop Cross Road',
            landmark: '100m up from petrol pump, stone compound wall',
            maps_url: 'https://maps.google.com/?q=11.2640,75.7790',
            latitude: 11.264,
            longitude: 75.779,
            notes: '',
          },
        ])
        .select('*')
    );
    const [f1, f2, f3, f4] = families;

    await client.from('saved_hotels').insert([
      { name: 'Bismillah Hotel', location: 'Town Junction', phone: '' },
      { name: 'Malabar Kitchen', location: 'Bus Stand Road', phone: '' },
      { name: 'Al-Baik Restaurant', location: 'Market Corner', phone: '' },
    ]);

    const famRot = [f1.id, f2.id, f3.id, f4.id, f1.id, f2.id, f3.id];
    const nightRot = [f4.id, f1.id, f2.id, f3.id, f1.id, f4.id, f2.id];
    const schedRows = [];
    for (let d = 0; d < 7; d++) {
      schedRows.push(
        { day_of_week: d, meal_slot: 'morning', source_type: d % 2 === 0 ? 'madrasa' : 'home', family_id: d % 2 === 0 ? null : f2.id, notes: '' },
        { day_of_week: d, meal_slot: 'noon', source_type: 'home', family_id: famRot[d], notes: '' },
        { day_of_week: d, meal_slot: 'night', source_type: d === 4 ? 'hotel' : 'home', family_id: nightRot[d], notes: '' }
      );
    }
    await client.from('weekly_schedule').insert(schedRows);

    const meals = unwrap(
      await client
        .from('meals')
        .insert([
          { meal_date: addDaysStr(today, -9), meal_slot: 'noon', source_type: 'hotel', family_id: f3.id, headcount: 4, attending_usthad_ids: [u1.id, u2.id, u3.id, u4.id], count_notified: 1, notes: '' },
          { meal_date: addDaysStr(today, -3), meal_slot: 'night', source_type: 'hotel', family_id: f1.id, headcount: 3, attending_usthad_ids: [u1.id, u2.id, u3.id], count_notified: 1, notes: '' },
          { meal_date: today, meal_slot: 'morning', source_type: 'madrasa', family_id: null, headcount: 4, attending_usthad_ids: [u1.id, u2.id, u3.id, u4.id], count_notified: 0, notes: '' },
          { meal_date: today, meal_slot: 'noon', source_type: 'home', family_id: f1.id, headcount: 3, attending_usthad_ids: [u1.id, u2.id, u3.id], count_notified: 1, notes: '' },
          { meal_date: today, meal_slot: 'night', source_type: 'hotel', family_id: f2.id, headcount: 2, attending_usthad_ids: [u1.id, u2.id], count_notified: 1, notes: '' },
        ])
        .select('*')
    );
    const [mPast1, mPast2, , , mToday3] = meals;

    await client.from('hotel_expenses').insert([
      { meal_id: mPast1.id, hotel_name: 'Bismillah Hotel', amount: 560, paid_by_usthad_id: u1.id, covered_count: 4, covered_usthad_ids: [u1.id, u2.id, u3.id, u4.id], family_informed: 1 },
      { meal_id: mPast2.id, hotel_name: 'Malabar Kitchen', amount: 300, paid_by_usthad_id: u2.id, covered_count: 2, covered_usthad_ids: [u1.id, u2.id], family_informed: 1 },
      { meal_id: mPast2.id, hotel_name: 'Al-Baik Restaurant', amount: 160, paid_by_usthad_id: u3.id, covered_count: 1, covered_usthad_ids: [u3.id], family_informed: 1 },
      { meal_id: mToday3.id, hotel_name: 'Bismillah Hotel', amount: 180, paid_by_usthad_id: u1.id, covered_count: 1, covered_usthad_ids: [u1.id], family_informed: 0 },
      { meal_id: mToday3.id, hotel_name: 'Malabar Kitchen', amount: 150, paid_by_usthad_id: u2.id, covered_count: 1, covered_usthad_ids: [u2.id], family_informed: 0 },
    ]);

    await client.from('reimbursements').insert({
      family_id: f1.id,
      received_by_type: 'food_secretary',
      received_by_usthad_id: null,
      amount: 200,
      payment_date: addDaysStr(today, -1),
      payment_method: 'UPI / GPay',
      notes: 'Sent to Food Secretary GPay, balance next week',
    });

    return { ok: true };
  },

  async resetDemo() {
    const client = db();
    // Delete in dependency order
    await client.from('usthad_transfers').delete().gt('id', 0);
    await client.from('reimbursements').delete().gt('id', 0);
    await client.from('hotel_expenses').delete().gt('id', 0);
    await client.from('meals').delete().gt('id', 0);
    await client.from('weekly_schedule').delete().gt('id', 0);
    await client.from('saved_hotels').delete().gt('id', 0);
    await client.from('families').delete().gt('id', 0);
    await client.from('usthads').delete().gt('id', 0);
    return { ok: true };
  },

  async exportBackup() {
    const all = await fetchAllTables(new Date().toISOString().slice(0, 10));
    return { exported_at: new Date().toISOString(), ...all };
  },

  async importBackup(jsonObj) {
    if (!jsonObj || typeof jsonObj !== 'object') throw new Error('Invalid backup file');
    await this.resetDemo();
    const client = db();

    if (jsonObj.settings) {
      const settingsObj = Array.isArray(jsonObj.settings)
        ? Object.fromEntries(jsonObj.settings.map((r) => [r.key, r.value]))
        : jsonObj.settings;
      await this.updateSettings(settingsObj);
    }
    if (jsonObj.usthads?.length) unwrap(await client.from('usthads').insert(jsonObj.usthads));
    if (jsonObj.families?.length) unwrap(await client.from('families').insert(jsonObj.families));
    if (jsonObj.saved_hotels?.length) unwrap(await client.from('saved_hotels').insert(jsonObj.saved_hotels));
    if (jsonObj.weekly_schedule?.length) unwrap(await client.from('weekly_schedule').insert(jsonObj.weekly_schedule));
    if (jsonObj.meals?.length) {
      unwrap(
        await client.from('meals').insert(
          jsonObj.meals.map((m) => ({
            ...m,
            attending_usthad_ids: typeof m.attending_usthad_ids === 'string' ? JSON.parse(m.attending_usthad_ids || '[]') : m.attending_usthad_ids,
          }))
        )
      );
    }
    if (jsonObj.hotel_expenses?.length) {
      unwrap(
        await client.from('hotel_expenses').insert(
          jsonObj.hotel_expenses.map((e) => ({
            ...e,
            covered_usthad_ids: typeof e.covered_usthad_ids === 'string' ? JSON.parse(e.covered_usthad_ids || '[]') : e.covered_usthad_ids,
          }))
        )
      );
    }
    if (jsonObj.reimbursements?.length) unwrap(await client.from('reimbursements').insert(jsonObj.reimbursements));
    if (jsonObj.usthad_transfers?.length) unwrap(await client.from('usthad_transfers').insert(jsonObj.usthad_transfers));
    return { ok: true };
  },
};
