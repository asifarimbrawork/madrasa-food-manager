import {
  addDaysStr,
  appendSwapNote,
  buildMealsForDate,
  computeLedgerFromRows,
  extractLatLngFromMapsUrl,
} from './ledgerEngine';

const STORAGE_KEY = 'madrasa_food_tracker_db_v1';

function defaultState() {
  return {
    nextId: {
      usthads: 1,
      families: 1,
      saved_hotels: 1,
      weekly_schedule: 1,
      meals: 1,
      hotel_expenses: 1,
      reimbursements: 1,
      usthad_transfers: 1,
    },
    settings: {
      madrasa_name: 'Madrasa Food Manager',
      currency_symbol: '₹',
      food_secretary_name: 'Food Secretary',
      food_secretary_phone: '',
      food_secretary_upi: '',
    },
    usthads: [],
    families: [],
    saved_hotels: [],
    weekly_schedule: [],
    meals: [],
    hotel_expenses: [],
    reimbursements: [],
    usthad_transfers: [],
  };
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw);
    return { ...defaultState(), ...parsed };
  } catch {
    return defaultState();
  }
}

function saveState(state) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function nextId(state, table) {
  const id = state.nextId[table] || 1;
  state.nextId[table] = id + 1;
  return id;
}

function ensureMeal(state, mealDate, mealSlot, overrides = {}) {
  let meal = state.meals.find((m) => m.meal_date === mealDate && m.meal_slot === mealSlot);
  if (meal) return meal;

  const activeIds = state.usthads.filter((u) => u.is_active).map((u) => u.id);
  const dayOfWeek = new Date(`${mealDate}T00:00:00Z`).getUTCDay();
  const tmpl = state.weekly_schedule.find((w) => w.day_of_week === dayOfWeek && w.meal_slot === mealSlot);
  const attending = overrides.attending_usthad_ids || activeIds;

  meal = {
    id: nextId(state, 'meals'),
    meal_date: mealDate,
    meal_slot: mealSlot,
    source_type: overrides.source_type || tmpl?.source_type || 'madrasa',
    family_id: overrides.family_id !== undefined ? overrides.family_id : tmpl?.family_id ?? null,
    headcount: overrides.headcount ?? (attending.length || 1),
    attending_usthad_ids: attending,
    count_notified: 0,
    count_notified_at: null,
    notes: overrides.notes ?? tmpl?.notes ?? '',
  };
  state.meals.push(meal);
  return meal;
}

export const offlineStore = {
  getBootstrap(date) {
    const state = loadState();
    const ledger = computeLedgerFromRows(state, date);
    return {
      date,
      settings: state.settings,
      saved_hotels: [...state.saved_hotels].sort((a, b) => a.name.localeCompare(b.name)),
      weekly_schedule: state.weekly_schedule,
      meals: buildMealsForDate(state, date, ledger),
      ledger,
    };
  },

  updateSettings(payload) {
    const state = loadState();
    state.settings = { ...state.settings, ...payload };
    saveState(state);
    return state.settings;
  },

  createUsthad(payload) {
    const state = loadState();
    const u = {
      id: nextId(state, 'usthads'),
      name: String(payload.name || '').trim(),
      phone: String(payload.phone || '').trim(),
      upi_id: String(payload.upi_id || '').trim(),
      is_active: 1,
    };
    state.usthads.push(u);
    saveState(state);
    return u;
  },

  updateUsthad(id, payload) {
    const state = loadState();
    const u = state.usthads.find((x) => x.id === id);
    if (!u) throw new Error('Usthad not found');
    Object.assign(u, {
      name: payload.name ?? u.name,
      phone: payload.phone ?? u.phone,
      upi_id: payload.upi_id ?? u.upi_id,
      is_active: payload.is_active !== undefined ? (payload.is_active ? 1 : 0) : u.is_active,
    });
    saveState(state);
    return u;
  },

  deleteUsthad(id) {
    const state = loadState();
    const used =
      state.hotel_expenses.some((e) => e.paid_by_usthad_id === id) ||
      state.reimbursements.some((r) => r.received_by_usthad_id === id) ||
      state.usthad_transfers.some((t) => t.from_usthad_id === id || t.to_usthad_id === id);
    if (used) {
      const u = state.usthads.find((x) => x.id === id);
      if (u) u.is_active = 0;
    } else {
      state.usthads = state.usthads.filter((x) => x.id !== id);
    }
    saveState(state);
    return { ok: true };
  },

  createFamily(payload) {
    const state = loadState();
    const mapsUrl = String(payload.maps_url || '').trim();
    const ext = extractLatLngFromMapsUrl(mapsUrl);
    const lat = payload.latitude !== undefined && payload.latitude !== null && payload.latitude !== '' ? Number(payload.latitude) : ext.lat;
    const lng = payload.longitude !== undefined && payload.longitude !== null && payload.longitude !== '' ? Number(payload.longitude) : ext.lng;
    const f = {
      id: nextId(state, 'families'),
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
    };
    state.families.push(f);
    saveState(state);
    return f;
  },

  updateFamily(id, payload) {
    const state = loadState();
    const f = state.families.find((x) => x.id === id);
    if (!f) throw new Error('Family not found');
    const mapsUrl = payload.maps_url !== undefined ? String(payload.maps_url).trim() : f.maps_url;
    const ext = extractLatLngFromMapsUrl(mapsUrl);
    const lat = payload.latitude !== undefined ? (payload.latitude === '' || payload.latitude === null ? ext.lat : Number(payload.latitude)) : f.latitude;
    const lng = payload.longitude !== undefined ? (payload.longitude === '' || payload.longitude === null ? ext.lng : Number(payload.longitude)) : f.longitude;

    Object.assign(f, {
      house_name: payload.house_name ?? f.house_name,
      contact_name: payload.contact_name ?? f.contact_name,
      phone: payload.phone ?? f.phone,
      address: payload.address ?? f.address,
      landmark: payload.landmark ?? f.landmark,
      maps_url: mapsUrl || (lat != null && lng != null ? `https://maps.google.com/?q=${lat},${lng}` : ''),
      latitude: Number.isFinite(lat) ? lat : null,
      longitude: Number.isFinite(lng) ? lng : null,
      notes: payload.notes ?? f.notes,
    });
    saveState(state);
    return f;
  },

  deleteFamily(id) {
    const state = loadState();
    const mealIds = new Set(state.meals.filter((m) => m.family_id === id).map((m) => m.id));
    const used =
      state.hotel_expenses.some((e) => mealIds.has(e.meal_id)) ||
      state.reimbursements.some((r) => r.family_id === id);
    if (used) {
      const f = state.families.find((x) => x.id === id);
      if (f) f.is_active = 0;
    } else {
      state.families = state.families.filter((x) => x.id !== id);
    }
    saveState(state);
    return { ok: true };
  },

  createSavedHotel(payload) {
    const state = loadState();
    const name = String(payload.name || '').trim();
    let h = state.saved_hotels.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (!h) {
      h = { id: nextId(state, 'saved_hotels'), name, location: payload.location || '', phone: payload.phone || '' };
      state.saved_hotels.push(h);
      saveState(state);
    }
    return h;
  },

  deleteSavedHotel(id) {
    const state = loadState();
    state.saved_hotels = state.saved_hotels.filter((x) => x.id !== id);
    saveState(state);
    return { ok: true };
  },

  updateWeeklySchedule(payload) {
    const state = loadState();
    let entry = state.weekly_schedule.find(
      (w) => w.day_of_week === payload.day_of_week && w.meal_slot === payload.meal_slot
    );
    if (entry) {
      entry.source_type = payload.source_type;
      entry.family_id = payload.family_id || null;
      entry.notes = payload.notes || '';
    } else {
      entry = {
        id: nextId(state, 'weekly_schedule'),
        day_of_week: payload.day_of_week,
        meal_slot: payload.meal_slot,
        source_type: payload.source_type,
        family_id: payload.family_id || null,
        notes: payload.notes || '',
      };
      state.weekly_schedule.push(entry);
    }
    saveState(state);
    return entry;
  },

  upsertMeal(payload) {
    const state = loadState();
    const meal = ensureMeal(state, payload.meal_date, payload.meal_slot, payload);
    meal.source_type = payload.source_type;
    meal.family_id = payload.family_id || null;
    meal.attending_usthad_ids = payload.attending_usthad_ids || [];
    meal.headcount = Number(payload.headcount ?? meal.attending_usthad_ids.length);
    meal.notes = payload.notes || '';
    if (payload.count_notified) {
      meal.count_notified = 1;
      meal.count_notified_at = meal.count_notified_at || new Date().toISOString();
    }
    saveState(state);
    return meal;
  },

  notifyMealCount(date, slot, payload) {
    const state = loadState();
    const meal = ensureMeal(state, date, slot, payload);
    meal.count_notified = 1;
    meal.count_notified_at = new Date().toISOString();
    saveState(state);
    return meal;
  },

  swapMeals(payload) {
    const state = loadState();
    const { from_date, from_slot, to_date, to_slot, mode = 'swap' } = payload;
    const fromMeal = ensureMeal(state, from_date, from_slot);
    const toMeal = ensureMeal(state, to_date, to_slot);

    if (mode === 'swap') {
      const prevFrom = { source_type: fromMeal.source_type, family_id: fromMeal.family_id };
      fromMeal.source_type = toMeal.source_type;
      fromMeal.family_id = toMeal.family_id;
      fromMeal.notes = appendSwapNote(fromMeal.notes, `Swapped with ${to_date} (${to_slot})`);

      toMeal.source_type = prevFrom.source_type;
      toMeal.family_id = prevFrom.family_id;
      toMeal.notes = appendSwapNote(toMeal.notes, `Swapped with ${from_date} (${from_slot})`);
    } else {
      const prevFrom = { source_type: fromMeal.source_type, family_id: fromMeal.family_id };
      toMeal.source_type = prevFrom.source_type;
      toMeal.family_id = prevFrom.family_id;
      toMeal.notes = appendSwapNote(toMeal.notes, `Moved from ${from_date} (${from_slot})`);

      fromMeal.source_type = payload.replacement_source_type || 'hotel';
      fromMeal.family_id = payload.replacement_family_id ? Number(payload.replacement_family_id) : null;
      fromMeal.notes = appendSwapNote(fromMeal.notes, `Moved to ${to_date} (${to_slot})`);
    }
    saveState(state);
    return { ok: true };
  },

  createHotelExpense(payload) {
    const state = loadState();
    const meal = ensureMeal(state, payload.meal_date, payload.meal_slot, {
      source_type: 'hotel',
      family_id: payload.family_id,
      attending_usthad_ids: payload.attending_usthad_ids,
    });
    meal.source_type = 'hotel';
    if (payload.family_id !== undefined) meal.family_id = payload.family_id || null;

    const hotelName = String(payload.hotel_name || '').trim() || 'Hotel';
    const exp = {
      id: nextId(state, 'hotel_expenses'),
      meal_id: meal.id,
      hotel_name: hotelName,
      amount: Number(payload.amount),
      paid_by_usthad_id: Number(payload.paid_by_usthad_id),
      covered_count: Number(payload.covered_count || 1),
      covered_usthad_ids: payload.covered_usthad_ids || [],
      family_informed: payload.family_informed ? 1 : 0,
      family_informed_at: payload.family_informed ? new Date().toISOString() : null,
      notes: String(payload.notes || '').trim(),
    };
    state.hotel_expenses.push(exp);

    if (hotelName.toLowerCase() !== 'hotel' && !state.saved_hotels.some((h) => h.name === hotelName)) {
      state.saved_hotels.push({ id: nextId(state, 'saved_hotels'), name: hotelName, location: '', phone: '' });
    }
    saveState(state);
    return exp;
  },

  createBulkHotelExpenses(payload) {
    const state = loadState();
    const meal = ensureMeal(state, payload.meal_date, payload.meal_slot, {
      source_type: 'hotel',
      family_id: payload.family_id,
      attending_usthad_ids: payload.attending_usthad_ids,
    });
    meal.source_type = 'hotel';
    if (payload.family_id !== undefined) meal.family_id = payload.family_id || null;

    const validItems = (payload.items || []).filter((it) => Number(it.amount) > 0 && it.paid_by_usthad_id);
    for (const it of validItems) {
      const hotelName = String(it.hotel_name || '').trim() || 'Hotel';
      state.hotel_expenses.push({
        id: nextId(state, 'hotel_expenses'),
        meal_id: meal.id,
        hotel_name: hotelName,
        amount: Number(it.amount),
        paid_by_usthad_id: Number(it.paid_by_usthad_id),
        covered_count: Number(it.covered_count || 1),
        covered_usthad_ids: it.covered_usthad_ids || [Number(it.paid_by_usthad_id)],
        family_informed: 0,
        family_informed_at: null,
        notes: String(it.notes || '').trim(),
      });
      if (hotelName.toLowerCase() !== 'hotel' && !state.saved_hotels.some((h) => h.name === hotelName)) {
        state.saved_hotels.push({ id: nextId(state, 'saved_hotels'), name: hotelName, location: '', phone: '' });
      }
    }
    saveState(state);
    return { meal_id: meal.id, count: validItems.length };
  },

  updateHotelExpense(id, payload) {
    const state = loadState();
    const exp = state.hotel_expenses.find((e) => e.id === id);
    if (!exp) throw new Error('Expense not found');
    Object.assign(exp, {
      hotel_name: payload.hotel_name ?? exp.hotel_name,
      amount: payload.amount !== undefined ? Number(payload.amount) : exp.amount,
      paid_by_usthad_id: payload.paid_by_usthad_id !== undefined ? Number(payload.paid_by_usthad_id) : exp.paid_by_usthad_id,
      covered_count: payload.covered_count !== undefined ? Number(payload.covered_count) : exp.covered_count,
      covered_usthad_ids: payload.covered_usthad_ids ?? exp.covered_usthad_ids,
      notes: payload.notes ?? exp.notes,
    });
    saveState(state);
    return exp;
  },

  markExpenseInformed(id) {
    const state = loadState();
    const exp = state.hotel_expenses.find((e) => e.id === id);
    if (exp) {
      exp.family_informed = 1;
      exp.family_informed_at = exp.family_informed_at || new Date().toISOString();
      saveState(state);
    }
    return { ok: true };
  },

  markMealInformed(mealId) {
    const state = loadState();
    for (const exp of state.hotel_expenses) {
      if (exp.meal_id === mealId) {
        exp.family_informed = 1;
        exp.family_informed_at = exp.family_informed_at || new Date().toISOString();
      }
    }
    saveState(state);
    return { ok: true };
  },

  deleteHotelExpense(id) {
    const state = loadState();
    state.hotel_expenses = state.hotel_expenses.filter((e) => e.id !== id);
    saveState(state);
    return { ok: true };
  },

  createReimbursement(payload) {
    const state = loadState();
    const receivedByType = payload.received_by_type === 'usthad' ? 'usthad' : 'food_secretary';
    const r = {
      id: nextId(state, 'reimbursements'),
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
    };
    state.reimbursements.push(r);
    saveState(state);
    return r;
  },

  deleteReimbursement(id) {
    const state = loadState();
    state.reimbursements = state.reimbursements.filter((r) => r.id !== id);
    saveState(state);
    return { ok: true };
  },

  createUsthadTransfer(payload) {
    const state = loadState();
    const fromType = payload.from_type === 'usthad' ? 'usthad' : 'food_secretary';
    const t = {
      id: nextId(state, 'usthad_transfers'),
      from_type: fromType,
      from_usthad_id: fromType === 'usthad' && payload.from_usthad_id ? Number(payload.from_usthad_id) : null,
      to_usthad_id: Number(payload.to_usthad_id),
      amount: Number(payload.amount),
      transfer_date: payload.transfer_date,
      notes: String(payload.notes || '').trim(),
    };
    state.usthad_transfers.push(t);
    saveState(state);
    return t;
  },

  distributeFromSecretary(payload) {
    const state = loadState();
    const valid = (payload.payouts || []).filter((p) => p.to_usthad_id && Number(p.amount) > 0);
    for (const p of valid) {
      state.usthad_transfers.push({
        id: nextId(state, 'usthad_transfers'),
        from_type: 'food_secretary',
        from_usthad_id: null,
        to_usthad_id: Number(p.to_usthad_id),
        amount: Number(p.amount),
        transfer_date: payload.transfer_date,
        notes: String(payload.notes || 'Divided by Food Secretary').trim(),
      });
    }
    saveState(state);
    return { count: valid.length };
  },

  deleteUsthadTransfer(id) {
    const state = loadState();
    state.usthad_transfers = state.usthad_transfers.filter((t) => t.id !== id);
    saveState(state);
    return { ok: true };
  },

  seedDemo(todayStr) {
    const state = loadState();
    if (state.usthads.length > 0 || state.families.length > 0) return { ok: true };
    const today = todayStr || new Date().toISOString().slice(0, 10);

    state.settings.madrasa_name = 'Darul Huda Madrasa';
    state.settings.food_secretary_name = 'Secretary Rasheed';
    state.settings.food_secretary_upi = 'madrasasecretary@okicici';
    const u1 = { id: nextId(state, 'usthads'), name: 'Usthad Ahmad', phone: '919847001101', upi_id: 'ahmad@okicici', is_active: 1 };
    const u2 = { id: nextId(state, 'usthads'), name: 'Usthad Bilal', phone: '919847001102', upi_id: 'bilal@okaxis', is_active: 1 };
    const u3 = { id: nextId(state, 'usthads'), name: 'Usthad Yusuf', phone: '919847001103', upi_id: 'yusuf@oksbi', is_active: 1 };
    const u4 = { id: nextId(state, 'usthads'), name: 'Usthad Zaid', phone: '919847001104', upi_id: '', is_active: 1 };
    state.usthads.push(u1, u2, u3, u4);

    const f1 = {
      id: nextId(state, 'families'),
      house_name: 'Haji Ibrahim House',
      contact_name: 'Ibrahim K.',
      phone: '919895112201',
      address: 'Pallikkara Road, Ward 4',
      landmark: 'Near Old Juma Masjid, 2nd right after bridge, green gate',
      maps_url: 'https://maps.google.com/?q=11.2588,75.7804',
      latitude: 11.2588,
      longitude: 75.7804,
      notes: 'Usually sends money via GPay on Fridays',
      is_active: 1,
    };
    const f2 = {
      id: nextId(state, 'families'),
      house_name: 'Koya Thangal House',
      contact_name: 'Musthafa Koya',
      phone: '919895112202',
      address: 'Market Junction East',
      landmark: 'Behind Cooperative Bank, white two-storey house',
      maps_url: 'https://maps.google.com/?q=11.2612,75.7841',
      latitude: 11.2612,
      longitude: 75.7841,
      notes: 'Confirm count by 11:30 AM for lunch',
      is_active: 1,
    };
    const f3 = {
      id: nextId(state, 'families'),
      house_name: 'Abdurrahman Haji House',
      contact_name: 'Sadiq Ali',
      phone: '919895112203',
      address: 'Canal Side Lane',
      landmark: 'Opposite Primary School gate, blue roof',
      maps_url: 'https://maps.google.com/?q=11.2545,75.7762',
      latitude: 11.2545,
      longitude: 75.7762,
      notes: '',
      is_active: 1,
    };
    const f4 = {
      id: nextId(state, 'families'),
      house_name: 'Noor Mahal (Rashid)',
      contact_name: 'Rashid P.',
      phone: '919895112204',
      address: 'Hilltop Cross Road',
      landmark: '100m up from petrol pump, stone compound wall',
      maps_url: 'https://maps.google.com/?q=11.2640,75.7790',
      latitude: 11.264,
      longitude: 75.779,
      notes: '',
      is_active: 1,
    };
    state.families.push(f1, f2, f3, f4);

    state.saved_hotels.push(
      { id: nextId(state, 'saved_hotels'), name: 'Bismillah Hotel', location: 'Town Junction', phone: '' },
      { id: nextId(state, 'saved_hotels'), name: 'Malabar Kitchen', location: 'Bus Stand Road', phone: '' },
      { id: nextId(state, 'saved_hotels'), name: 'Al-Baik Restaurant', location: 'Market Corner', phone: '' }
    );

    const famRot = [f1.id, f2.id, f3.id, f4.id, f1.id, f2.id, f3.id];
    const nightRot = [f4.id, f1.id, f2.id, f3.id, f1.id, f4.id, f2.id];
    for (let d = 0; d < 7; d++) {
      state.weekly_schedule.push(
        { id: nextId(state, 'weekly_schedule'), day_of_week: d, meal_slot: 'morning', source_type: d % 2 === 0 ? 'madrasa' : 'home', family_id: d % 2 === 0 ? null : f2.id, notes: '' },
        { id: nextId(state, 'weekly_schedule'), day_of_week: d, meal_slot: 'noon', source_type: 'home', family_id: famRot[d], notes: '' },
        { id: nextId(state, 'weekly_schedule'), day_of_week: d, meal_slot: 'night', source_type: d === 4 ? 'hotel' : 'home', family_id: nightRot[d], notes: '' }
      );
    }

    const mPast1 = { id: nextId(state, 'meals'), meal_date: addDaysStr(today, -9), meal_slot: 'noon', source_type: 'hotel', family_id: f3.id, headcount: 4, attending_usthad_ids: [u1.id, u2.id, u3.id, u4.id], count_notified: 1, notes: '' };
    const mPast2 = { id: nextId(state, 'meals'), meal_date: addDaysStr(today, -3), meal_slot: 'night', source_type: 'hotel', family_id: f1.id, headcount: 3, attending_usthad_ids: [u1.id, u2.id, u3.id], count_notified: 1, notes: '' };
    const mToday1 = { id: nextId(state, 'meals'), meal_date: today, meal_slot: 'morning', source_type: 'madrasa', family_id: null, headcount: 4, attending_usthad_ids: [u1.id, u2.id, u3.id, u4.id], count_notified: 0, notes: '' };
    const mToday2 = { id: nextId(state, 'meals'), meal_date: today, meal_slot: 'noon', source_type: 'home', family_id: f1.id, headcount: 3, attending_usthad_ids: [u1.id, u2.id, u3.id], count_notified: 1, notes: '' };
    const mToday3 = { id: nextId(state, 'meals'), meal_date: today, meal_slot: 'night', source_type: 'hotel', family_id: f2.id, headcount: 2, attending_usthad_ids: [u1.id, u2.id], count_notified: 1, notes: '' };
    state.meals.push(mPast1, mPast2, mToday1, mToday2, mToday3);

    state.hotel_expenses.push(
      { id: nextId(state, 'hotel_expenses'), meal_id: mPast1.id, hotel_name: 'Bismillah Hotel', amount: 560, paid_by_usthad_id: u1.id, covered_count: 4, covered_usthad_ids: [u1.id, u2.id, u3.id, u4.id], family_informed: 1, notes: '' },
      { id: nextId(state, 'hotel_expenses'), meal_id: mPast2.id, hotel_name: 'Malabar Kitchen', amount: 300, paid_by_usthad_id: u2.id, covered_count: 2, covered_usthad_ids: [u1.id, u2.id], family_informed: 1, notes: '' },
      { id: nextId(state, 'hotel_expenses'), meal_id: mPast2.id, hotel_name: 'Al-Baik Restaurant', amount: 160, paid_by_usthad_id: u3.id, covered_count: 1, covered_usthad_ids: [u3.id], family_informed: 1, notes: '' },
      { id: nextId(state, 'hotel_expenses'), meal_id: mToday3.id, hotel_name: 'Bismillah Hotel', amount: 180, paid_by_usthad_id: u1.id, covered_count: 1, covered_usthad_ids: [u1.id], family_informed: 0, notes: '' },
      { id: nextId(state, 'hotel_expenses'), meal_id: mToday3.id, hotel_name: 'Malabar Kitchen', amount: 150, paid_by_usthad_id: u2.id, covered_count: 1, covered_usthad_ids: [u2.id], family_informed: 0, notes: '' }
    );

    state.reimbursements.push({
      id: nextId(state, 'reimbursements'),
      family_id: f1.id,
      received_by_type: 'food_secretary',
      received_by_usthad_id: null,
      amount: 200,
      payment_date: addDaysStr(today, -1),
      payment_method: 'UPI / GPay',
      expense_id: null,
      notes: 'Sent to Food Secretary GPay, balance next week',
    });

    saveState(state);
    return { ok: true };
  },

  resetDemo() {
    saveState(defaultState());
    return { ok: true };
  },

  exportBackup() {
    const state = loadState();
    return { exported_at: new Date().toISOString(), ...state };
  },

  importBackup(jsonObj) {
    if (!jsonObj || typeof jsonObj !== 'object') throw new Error('Invalid backup file');
    const state = defaultState();
    if (Array.isArray(jsonObj.settings)) {
      state.settings = Object.fromEntries(jsonObj.settings.map((r) => [r.key, r.value]));
    } else if (jsonObj.settings && typeof jsonObj.settings === 'object') {
      state.settings = { ...state.settings, ...jsonObj.settings };
    }
    for (const key of ['usthads', 'families', 'saved_hotels', 'weekly_schedule', 'meals', 'hotel_expenses', 'reimbursements', 'usthad_transfers']) {
      if (Array.isArray(jsonObj[key])) {
        state[key] = jsonObj[key].map((row) => ({
          ...row,
          attending_usthad_ids: typeof row.attending_usthad_ids === 'string' ? JSON.parse(row.attending_usthad_ids || '[]') : row.attending_usthad_ids,
          covered_usthad_ids: typeof row.covered_usthad_ids === 'string' ? JSON.parse(row.covered_usthad_ids || '[]') : row.covered_usthad_ids,
        }));
        const maxId = state[key].reduce((m, r) => Math.max(m, Number(r.id) || 0), 0);
        state.nextId[key] = maxId + 1;
      }
    }
    saveState(state);
    return { ok: true };
  },
};
