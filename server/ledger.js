/**
 * Computes family balances, FIFO expense settlement status, overdue age,
 * Food Secretary GPay pool, and per-usthad out-of-pocket reimbursement balances.
 */
export function computeLedgerSummary(db, todayStr) {
  const today = todayStr || new Date().toISOString().slice(0, 10);

  const settingsRows = db.prepare('SELECT key, value FROM settings').all();
  const settings = Object.fromEntries(settingsRows.map((r) => [r.key, r.value]));
  const secretaryName = settings.food_secretary_name || 'Food Secretary';

  const usthads = db.prepare('SELECT * FROM usthads ORDER BY is_active DESC, id ASC').all();
  const families = db.prepare('SELECT * FROM families ORDER BY is_active DESC, house_name ASC').all();

  const expenses = db.prepare(`
    SELECT
      he.*,
      m.meal_date,
      m.meal_slot,
      m.family_id,
      m.headcount,
      u.name AS paid_by_name,
      u.phone AS paid_by_phone,
      u.upi_id AS paid_by_upi,
      f.house_name AS family_house_name,
      f.contact_name AS family_contact_name,
      f.phone AS family_phone
    FROM hotel_expenses he
    JOIN meals m ON m.id = he.meal_id
    JOIN usthads u ON u.id = he.paid_by_usthad_id
    LEFT JOIN families f ON f.id = m.family_id
    ORDER BY m.meal_date ASC, CASE m.meal_slot WHEN 'morning' THEN 1 WHEN 'noon' THEN 2 ELSE 3 END ASC, he.id ASC
  `).all();

  const reimbursements = db.prepare(`
    SELECT
      r.*,
      CASE WHEN r.received_by_type = 'food_secretary' THEN ? ELSE COALESCE(u.name, 'Usthad') END AS received_by_name,
      f.house_name AS family_house_name
    FROM reimbursements r
    LEFT JOIN usthads u ON u.id = r.received_by_usthad_id
    JOIN families f ON f.id = r.family_id
    ORDER BY r.payment_date DESC, r.id DESC
  `).all(secretaryName);

  const transfers = db.prepare(`
    SELECT
      t.*,
      CASE WHEN t.from_type = 'food_secretary' THEN ? ELSE COALESCE(fu.name, 'Usthad') END AS from_name,
      tu.name AS to_name
    FROM usthad_transfers t
    LEFT JOIN usthads fu ON fu.id = t.from_usthad_id
    JOIN usthads tu ON tu.id = t.to_usthad_id
    ORDER BY t.transfer_date DESC, t.id DESC
  `).all(secretaryName);

  // Map expenses by id to track FIFO paid allocation
  const expenseMap = new Map();
  for (const exp of expenses) {
    expenseMap.set(exp.id, {
      ...exp,
      covered_usthad_ids: safeParseJsonArray(exp.covered_usthad_ids),
      paid_allocated: 0,
      remaining_due: Number(exp.amount),
      settlement_status: Number(exp.amount) === 0 ? 'settled' : 'pending',
    });
  }

  // Group reimbursements by family_id (chronological for FIFO)
  const reimbsByFamily = new Map();
  for (const r of [...reimbursements].reverse()) {
    if (!reimbsByFamily.has(r.family_id)) reimbsByFamily.set(r.family_id, []);
    reimbsByFamily.get(r.family_id).push(r);
  }

  // Group expenses by family_id
  const expensesByFamily = new Map();
  for (const exp of expenseMap.values()) {
    const key = exp.family_id ?? 'unassigned';
    if (!expensesByFamily.has(key)) expensesByFamily.set(key, []);
    expensesByFamily.get(key).push(exp);
  }

  // Allocate family payments: targeted expense_id first, then FIFO oldest expenses
  for (const [familyId, famReimbs] of reimbsByFamily.entries()) {
    const famExpenses = expensesByFamily.get(familyId) || [];
    let pool = 0;

    for (const r of famReimbs) {
      let amt = Number(r.amount);
      if (r.expense_id && expenseMap.has(r.expense_id)) {
        const target = expenseMap.get(r.expense_id);
        if (target.family_id === familyId && target.remaining_due > 0) {
          const apply = Math.min(amt, target.remaining_due);
          target.paid_allocated += apply;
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

  // Build per-family summary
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

  // Food Secretary Pool Summary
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

  // Build per-usthad balance summary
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
    const transfersSent = roundMoney(
      transfers
        .filter((t) => t.from_type === 'usthad' && t.from_usthad_id === u.id)
        .reduce((s, t) => s + Number(t.amount), 0)
    );
    const transfersReceived = roundMoney(
      transfers
        .filter((t) => t.from_type === 'usthad' && t.to_usthad_id === u.id)
        .reduce((s, t) => s + Number(t.amount), 0)
    );

    const totalReceived = roundMoney(directCollected + receivedFromSecretary + transfersReceived);
    const netOwed = roundMoney(paidOut - totalReceived + transfersSent);

    return {
      ...u,
      total_paid_out: paidOut,
      total_collected: totalReceived,
      received_from_secretary: receivedFromSecretary,
      direct_collected: directCollected,
      transfers_sent: transfersSent,
      transfers_received: transfersReceived,
      net_owed: netOwed,
    };
  });

  const unassignedExpenses = expensesByFamily.get('unassigned') || [];
  const unassignedTotal = roundMoney(unassignedExpenses.reduce((s, e) => s + Number(e.amount), 0));

  const totalPendingFromFamilies = roundMoney(
    familySummaries.reduce((s, f) => s + Math.max(0, f.pending_balance), 0)
  );
  const totalUnnotifiedExpenses = [...expenseMap.values()].filter(
    (e) => e.settlement_status !== 'settled' && !e.family_informed && e.family_id
  ).length;
  const totalOwedToUsthads = roundMoney(
    usthadSummaries.reduce((s, u) => s + Math.max(0, u.net_owed), 0)
  );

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
      total_pending_from_families: totalPendingFromFamilies,
      total_unassigned_hotel: unassignedTotal,
      families_with_dues: familySummaries.filter((f) => f.pending_balance > 0).length,
      total_unnotified_expenses: totalUnnotifiedExpenses,
      total_owed_to_usthads: totalOwedToUsthads,
    },
    families: familySummaries,
    usthads: usthadSummaries,
    expenses: [...expenseMap.values()].reverse(),
    unassigned_expenses: unassignedExpenses,
    reimbursements,
    transfers,
  };
}

export function safeParseJsonArray(val) {
  if (Array.isArray(val)) return val;
  try {
    const parsed = JSON.parse(val || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function roundMoney(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

export function diffDays(fromDateStr, toDateStr) {
  if (!fromDateStr || !toDateStr) return 0;
  const from = new Date(`${fromDateStr}T00:00:00Z`);
  const to = new Date(`${toDateStr}T00:00:00Z`);
  const diff = Math.floor((to.getTime() - from.getTime()) / (1000 * 60 * 60 * 24));
  return Math.max(0, diff);
}
