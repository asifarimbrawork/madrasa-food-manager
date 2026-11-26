/**
 * Pure client-side persistent store (localStorage) mirroring the backend SQLite
 * schema & FIFO ledger math so the PWA and Android APK work 100% offline.
 */

const STORAGE_KEY = 'madrasa_food_tracker_db_v1';
const MEAL_SLOTS = ['morning', 'noon', 'night'];

function roundMoney(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function diffDays(fromDateStr, toDateStr) {
  if (!fromDateStr || !toDateStr) return 0;
  const from = new Date(`${fromDateStr}T00:00:00Z`);
  const to = new Date(`${toDateStr}T00:00:00Z`);
  return Math.max(0, Math.floor((to.getTime() - from.getTime()) / (1000 * 60 * 60 * 24)));
}

function extractLatLngFromMapsUrl(url) {
  if (!url || typeof url !== 'string') return { lat: null, lng: null };
  const patterns = [
    /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/,
    /[?&](?:q|ll|query|destination)=(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/,
    /(-?\d{1,2}\.\d{4,}),\s*(-?\d{1,3}\.\d{4,})/,
  ];
  for (const re of patterns) {
    const m = url.match(re);
    if (m) {
      const lat = Number(m[1]);
      const lng = Number(m[2]);
      if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
        return { lat, lng };
      }
    }
  }
  return { lat: null, lng: null };
}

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

function computeLedger(state, todayStr) {
  const today = todayStr || new Date().toISOString().slice(0, 10);
  const usthads = [...state.usthads].sort((a, b) => b.is_active - a.is_active || a.id - b.id);
  const families = [...state.families].sort((a, b) => b.is_active - a.is_active || a.house_name.localeCompare(b.house_name));
  const usthadById = new Map(usthads.map((u) => [u.id, u]));
  const familyById = new Map(families.map((f) => [f.id, f]));
  const mealById = new Map(state.meals.map((m) => [m.id, m]));

  const slotOrder = { morning: 1, noon: 2, night: 3 };
  const expenses = state.hotel_expenses
    .map((he) => {
      const m = mealById.get(he.meal_id);
      const u = usthadById.get(he.paid_by_usthad_id);
      const f = m?.family_id ? familyById.get(m.family_id) : null;
      return {
        ...he,
        meal_date: m?.meal_date || today,
        meal_slot: m?.meal_slot || 'noon',
        family_id: m?.family_id ?? null,
        headcount: m?.headcount ?? 1,
        paid_by_name: u?.name || 'Usthad',
        paid_by_phone: u?.phone || '',
        paid_by_upi: u?.upi_id || '',
        family_house_name: f?.house_name || null,
        family_contact_name: f?.contact_name || null,
        family_phone: f?.phone || null,
      };
    })
    .sort(
      (a, b) =>
        a.meal_date.localeCompare(b.meal_date) ||
        (slotOrder[a.meal_slot] || 9) - (slotOrder[b.meal_slot] || 9) ||
        a.id - b.id
    );

  const secretaryName = state.settings?.food_secretary_name || 'Food Secretary';

  const reimbursements = state.reimbursements
    .map((r) => {
      const rType = r.received_by_type || (r.received_by_usthad_id ? 'usthad' : 'food_secretary');
      return {
        ...r,
        received_by_type: rType,
        received_by_name:
          rType === 'food_secretary'
            ? secretaryName
            : usthadById.get(r.received_by_usthad_id)?.name || 'Usthad',
        family_house_name: familyById.get(r.family_id)?.house_name || 'House',
      };
    })
    .sort((a, b) => b.payment_date.localeCompare(a.payment_date) || b.id - a.id);

  const transfers = state.usthad_transfers
    .map((t) => {
      const fType = t.from_type || (t.from_usthad_id ? 'usthad' : 'food_secretary');
      return {
        ...t,
        from_type: fType,
        from_name:
          fType === 'food_secretary'
            ? secretaryName
            : usthadById.get(t.from_usthad_id)?.name || 'Usthad',
        to_name: usthadById.get(t.to_usthad_id)?.name || 'Usthad',
      };
    })
    .sort((a, b) => b.transfer_date.localeCompare(a.transfer_date) || b.id - a.id);

  const expenseMap = new Map();
  for (const exp of expenses) {
    expenseMap.set(exp.id, {
      ...exp,
      paid_allocated: 0,
      remaining_due: Number(exp.amount),
      settlement_status: Number(exp.amount) === 0 ? 'settled' : 'pending',
    });
  }

  const reimbsByFamily = new Map();
  for (const r of [...reimbursements].reverse()) {
    if (!reimbsByFamily.has(r.family_id)) reimbsByFamily.set(r.family_id, []);
    reimbsByFamily.get(r.family_id).push(r);
  }

  const expensesByFamily = new Map();
  for (const exp of expenseMap.values()) {
    const key = exp.family_id ?? 'unassigned';
    if (!expensesByFamily.has(key)) expensesByFamily.set(key, []);
    expensesByFamily.get(key).push(exp);
  }

  for (const [familyId, famReimbs] of reimbsByFamily.entries()) {
    const famExpenses = expensesByFamily.get(familyId) || [];
    let pool = 0;

    for (const r of famReimbs) {
      let amt = Number(r.amount);
      if (r.expense_id && expenseMap.has(r.expense_id)) {
        const target = expenseMap.get(r.expense_id);
        if (target.family_id === familyId && target.remaining_due > 0) {
          const apply = Math.min(amt, target.remaining_due);
          target.paid_allocated = roundMoney(target.paid_allocated + apply);
          target.remaining_due = roundMoney(target.remaining_due - apply);
          amt = roundMoney(amt - apply);
        }
      }
      pool = roundMoney(pool + amt);
    }

    for (const exp of famExpenses) {
      if (pool <= 0) break;
      if (exp.remaining_due > 0) {
        const apply = Math.min(pool, exp.remaining_due);
        exp.paid_allocated = roundMoney(exp.paid_allocated + apply);
        exp.remaining_due = roundMoney(exp.remaining_due - apply);
        pool = roundMoney(pool - apply);
      }
    }
  }

  for (const exp of expenseMap.values()) {
    if (exp.remaining_due <= 0.01) {
      exp.remaining_due = 0;
      exp.settlement_status = 'settled';
    } else if (exp.paid_allocated > 0) {
      exp.settlement_status = 'partial';
    } else {
      exp.settlement_status = 'pending';
    }
    exp.days_pending = exp.settlement_status === 'settled' ? 0 : diffDays(exp.meal_date, today);
  }

  const familySummaries = families.map((fam) => {
    const famExpenses = expensesByFamily.get(fam.id) || [];
    const famReimbs = reimbursements.filter((r) => r.family_id === fam.id);
    const totalBilled = roundMoney(famExpenses.reduce((s, e) => s + Number(e.amount), 0));
    const totalPaid = roundMoney(famReimbs.reduce((s, r) => s + Number(r.amount), 0));
    const pendingBalance = roundMoney(totalBilled - totalPaid);
    const unpaidExpenses = famExpenses.filter((e) => e.settlement_status !== 'settled');
    const unnotifiedCount = unpaidExpenses.filter((e) => !e.family_informed).length;
    const oldestUnpaidDate = unpaidExpenses.length > 0 ? unpaidExpenses[0].meal_date : null;
    const maxDaysPending = oldestUnpaidDate && pendingBalance > 0 ? diffDays(oldestUnpaidDate, today) : 0;

    return {
      ...fam,
      total_billed: totalBilled,
      total_paid: totalPaid,
      pending_balance: pendingBalance,
      unpaid_expense_count: unpaidExpenses.length,
      unnotified_count: unnotifiedCount,
      oldest_unpaid_date: oldestUnpaidDate,
      max_days_pending: maxDaysPending,
      unpaid_expenses: unpaidExpenses,
      recent_payments: famReimbs.slice(0, 10),
    };
  });

  const secretaryCollected = roundMoney(
    reimbursements
      .filter((r) => r.received_by_type === 'food_secretary')
      .reduce((s, r) => s + Number(r.amount), 0)
  );
  const secretaryDistributed = roundMoney(
    transfers
      .filter((t) => t.from_type === 'food_secretary')
      .reduce((s, t) => s + Number(t.amount), 0)
  );
  const secretaryBalanceInHand = roundMoney(secretaryCollected - secretaryDistributed);

  const usthadSummaries = usthads.map((u) => {
    const paidOut = roundMoney(
      expenses.filter((e) => e.paid_by_usthad_id === u.id).reduce((s, e) => s + Number(e.amount), 0)
    );
    const directCollected = roundMoney(
      reimbursements
        .filter((r) => r.received_by_type === 'usthad' && r.received_by_usthad_id === u.id)
        .reduce((s, r) => s + Number(r.amount), 0)
    );
    const receivedFromSecretary = roundMoney(
      transfers
        .filter((t) => t.from_type === 'food_secretary' && t.to_usthad_id === u.id)
        .reduce((s, t) => s + Number(t.amount), 0)
    );
    const sent = roundMoney(
      transfers
        .filter((t) => t.from_type === 'usthad' && t.from_usthad_id === u.id)
        .reduce((s, t) => s + Number(t.amount), 0)
    );
    const received = roundMoney(
      transfers
        .filter((t) => t.from_type === 'usthad' && t.to_usthad_id === u.id)
        .reduce((s, t) => s + Number(t.amount), 0)
    );
    const totalCollected = roundMoney(directCollected + receivedFromSecretary + received);
    return {
      ...u,
      total_paid_out: paidOut,
      total_collected: totalCollected,
      received_from_secretary: receivedFromSecretary,
      direct_collected: directCollected,
      transfers_sent: sent,
      transfers_received: received,
      net_owed: roundMoney(paidOut - totalCollected + sent),
    };
  });

  const totalPending = roundMoney(
    familySummaries.reduce((s, f) => s + Math.max(0, f.pending_balance), 0)
  );
  const totalOwedToUsthads = roundMoney(
    usthadSummaries.reduce((s, u) => s + Math.max(0, u.net_owed), 0)
  );
  const unassigned = expensesByFamily.get('unassigned') || [];

  return {
    today,
    secretary: {
      name: secretaryName,
      phone: state.settings?.food_secretary_phone || '',
      upi_id: state.settings?.food_secretary_upi || '',
      collected: secretaryCollected,
      distributed: secretaryDistributed,
      balance_in_hand: secretaryBalanceInHand,
    },
    totals: {
      total_pending_from_families: totalPending,
      total_unassigned_hotel: roundMoney(unassigned.reduce((s, e) => s + Number(e.amount), 0)),
      families_with_dues: familySummaries.filter((f) => f.pending_balance > 0).length,
      total_unnotified_expenses: [...expenseMap.values()].filter(
        (e) => e.settlement_status !== 'settled' && !e.family_informed && e.family_id
      ).length,
      total_owed_to_usthads: totalOwedToUsthads,
    },
    families: familySummaries,
    usthads: usthadSummaries,
    expenses: [...expenseMap.values()].reverse(),
    unassigned_expenses: unassigned,
    reimbursements,
    transfers,
  };
}

function getMealsForDate(state, mealDate, ledger) {
  const activeIds = state.usthads.filter((u) => u.is_active).map((u) => u.id);
  const dayOfWeek = new Date(`${mealDate}T00:00:00Z`).getUTCDay();
  const expenseById = new Map(ledger.expenses.map((e) => [e.id, e]));

  return MEAL_SLOTS.map((slot) => {
    const existing = state.meals.find((m) => m.meal_date === mealDate && m.meal_slot === slot);
    if (existing) {
      const expenses = state.hotel_expenses
        .filter((he) => he.meal_id === existing.id)
        .map((he) => expenseById.get(he.id))
        .filter(Boolean);
      const total = roundMoney(expenses.reduce((s, e) => s + Number(e.amount), 0));
      return {
        ...existing,
        is_template: false,
        expenses,
        total_hotel_amount: total,
      };
    }

    const tmpl = state.weekly_schedule.find((w) => w.day_of_week === dayOfWeek && w.meal_slot === slot);
    return {
      id: null,
      meal_date: mealDate,
      meal_slot: slot,
      source_type: tmpl ? tmpl.source_type : 'madrasa',
      family_id: tmpl ? tmpl.family_id : null,
      headcount: activeIds.length || 1,
      attending_usthad_ids: activeIds,
      count_notified: 0,
      count_notified_at: null,
      notes: tmpl ? tmpl.notes : '',
      is_template: true,
      expenses: [],
      total_hotel_amount: 0,
    };
  });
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

function addDays(dateStr, delta) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

export const offlineStore = {
  getBootstrap(date) {
    const state = loadState();
    const ledger = computeLedger(state, date);
    return {
      date,
      settings: state.settings,
      saved_hotels: [...state.saved_hotels].sort((a, b) => a.name.localeCompare(b.name)),
      weekly_schedule: state.weekly_schedule,
      meals: getMealsForDate(state, date, ledger),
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
    const append = (cur, add) => (cur ? (cur.includes(add) ? cur : `${cur} • ${add}`) : add);

    if (mode === 'swap') {
      const prevFrom = { source_type: fromMeal.source_type, family_id: fromMeal.family_id };
      fromMeal.source_type = toMeal.source_type;
      fromMeal.family_id = toMeal.family_id;
      fromMeal.notes = append(fromMeal.notes, `Swapped with ${to_date} (${to_slot})`);

      toMeal.source_type = prevFrom.source_type;
      toMeal.family_id = prevFrom.family_id;
      toMeal.notes = append(toMeal.notes, `Swapped with ${from_date} (${from_slot})`);
    } else {
      const prevFrom = { source_type: fromMeal.source_type, family_id: fromMeal.family_id };
      toMeal.source_type = prevFrom.source_type;
      toMeal.family_id = prevFrom.family_id;
      toMeal.notes = append(toMeal.notes, `Moved from ${from_date} (${from_slot})`);

      fromMeal.source_type = payload.replacement_source_type || 'hotel';
      fromMeal.family_id = payload.replacement_family_id ? Number(payload.replacement_family_id) : null;
      fromMeal.notes = append(fromMeal.notes, `Moved to ${to_date} (${to_slot})`);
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

    const mPast1 = {
      id: nextId(state, 'meals'),
      meal_date: addDays(today, -9),
      meal_slot: 'noon',
      source_type: 'hotel',
      family_id: f3.id,
      headcount: 4,
      attending_usthad_ids: [u1.id, u2.id, u3.id, u4.id],
      count_notified: 1,
      notes: '',
    };
    const mPast2 = {
      id: nextId(state, 'meals'),
      meal_date: addDays(today, -3),
      meal_slot: 'night',
      source_type: 'hotel',
      family_id: f1.id,
      headcount: 3,
      attending_usthad_ids: [u1.id, u2.id, u3.id],
      count_notified: 1,
      notes: '',
    };
    const mToday1 = {
      id: nextId(state, 'meals'),
      meal_date: today,
      meal_slot: 'morning',
      source_type: 'madrasa',
      family_id: null,
      headcount: 4,
      attending_usthad_ids: [u1.id, u2.id, u3.id, u4.id],
      count_notified: 0,
      notes: '',
    };
    const mToday2 = {
      id: nextId(state, 'meals'),
      meal_date: today,
      meal_slot: 'noon',
      source_type: 'home',
      family_id: f1.id,
      headcount: 3,
      attending_usthad_ids: [u1.id, u2.id, u3.id],
      count_notified: 1,
      notes: '',
    };
    const mToday3 = {
      id: nextId(state, 'meals'),
      meal_date: today,
      meal_slot: 'night',
      source_type: 'hotel',
      family_id: f2.id,
      headcount: 2,
      attending_usthad_ids: [u1.id, u2.id],
      count_notified: 1,
      notes: '',
    };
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
      payment_date: addDays(today, -1),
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
