/**
 * Shared client-side ledger, meal builder, URL coordinate parser, and demo dataset
 * used identically by both offlineStore (localStorage) and supabaseStore (PostgreSQL).
 */

export const MEAL_SLOTS = ['morning', 'noon', 'night'];

export function roundMoney(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

export function diffDays(fromDateStr, toDateStr) {
  if (!fromDateStr || !toDateStr) return 0;
  const from = new Date(`${fromDateStr}T00:00:00Z`);
  const to = new Date(`${toDateStr}T00:00:00Z`);
  return Math.max(0, Math.floor((to.getTime() - from.getTime()) / (1000 * 60 * 60 * 24)));
}

export function safeParseIds(val) {
  if (Array.isArray(val)) return val.map(Number).filter(Number.isFinite);
  try {
    const parsed = JSON.parse(val || '[]');
    return Array.isArray(parsed) ? parsed.map(Number).filter(Number.isFinite) : [];
  } catch {
    return [];
  }
}

export function extractLatLngFromMapsUrl(url) {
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

export function appendSwapNote(existing, addition) {
  const clean = String(existing || '').trim();
  if (!clean) return addition;
  if (clean.includes(addition)) return clean;
  return `${clean} • ${addition}`;
}

export function computeLedgerFromRows(rows, todayStr) {
  const today = todayStr || new Date().toISOString().slice(0, 10);
  const settings = rows.settings || {};
  const secretaryName = settings.food_secretary_name || 'Food Secretary';

  const usthads = [...(rows.usthads || [])].sort((a, b) => b.is_active - a.is_active || a.id - b.id);
  const families = [...(rows.families || [])].sort(
    (a, b) => b.is_active - a.is_active || String(a.house_name).localeCompare(String(b.house_name))
  );
  const usthadById = new Map(usthads.map((u) => [u.id, u]));
  const familyById = new Map(families.map((f) => [f.id, f]));
  const mealById = new Map((rows.meals || []).map((m) => [m.id, m]));

  const slotOrder = { morning: 1, noon: 2, night: 3 };
  const expenses = (rows.hotel_expenses || [])
    .map((he) => {
      const m = mealById.get(he.meal_id);
      const u = usthadById.get(he.paid_by_usthad_id);
      const f = m?.family_id ? familyById.get(m.family_id) : null;
      return {
        ...he,
        amount: Number(he.amount),
        covered_usthad_ids: safeParseIds(he.covered_usthad_ids),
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

  const reimbursements = (rows.reimbursements || [])
    .map((r) => {
      const rType = r.received_by_type || (r.received_by_usthad_id ? 'usthad' : 'food_secretary');
      return {
        ...r,
        amount: Number(r.amount),
        received_by_type: rType,
        received_by_name:
          rType === 'food_secretary'
            ? secretaryName
            : usthadById.get(r.received_by_usthad_id)?.name || 'Usthad',
        family_house_name: familyById.get(r.family_id)?.house_name || 'House',
      };
    })
    .sort((a, b) => b.payment_date.localeCompare(a.payment_date) || b.id - a.id);

  const transfers = (rows.usthad_transfers || [])
    .map((t) => {
      const fType = t.from_type || (t.from_usthad_id ? 'usthad' : 'food_secretary');
      return {
        ...t,
        amount: Number(t.amount),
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
      phone: settings.food_secretary_phone || '',
      upi_id: settings.food_secretary_upi || '',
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

export function buildMealsForDate({ usthads, weekly_schedule, meals, hotel_expenses }, mealDate, ledger) {
  const activeIds = (usthads || []).filter((u) => u.is_active).map((u) => u.id);
  const dayOfWeek = new Date(`${mealDate}T00:00:00Z`).getUTCDay();
  const expenseById = new Map(ledger.expenses.map((e) => [e.id, e]));

  return MEAL_SLOTS.map((slot) => {
    const existing = (meals || []).find((m) => m.meal_date === mealDate && m.meal_slot === slot);
    if (existing) {
      const expenses = (hotel_expenses || [])
        .filter((he) => he.meal_id === existing.id)
        .map((he) => expenseById.get(he.id))
        .filter(Boolean);
      const total = roundMoney(expenses.reduce((s, e) => s + Number(e.amount), 0));
      return {
        ...existing,
        attending_usthad_ids: safeParseIds(existing.attending_usthad_ids),
        is_template: false,
        expenses,
        total_hotel_amount: total,
      };
    }

    const tmpl = (weekly_schedule || []).find((w) => w.day_of_week === dayOfWeek && w.meal_slot === slot);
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

export function addDaysStr(dateStr, delta) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}
