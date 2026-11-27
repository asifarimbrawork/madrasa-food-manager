import { useState } from 'react';
import {
  ArrowRightLeft,
  Bell,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Plus,
  Smartphone,
  Trash2,
  Wallet,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  MEAL_SLOT_META,
  buildFamilyReminderMessage,
  formatCurrency,
  formatDaysAgo,
  formatReadableDate,
  getTodayLocalStr,
} from '../lib/format';
import { launchGPayPayment } from '../lib/upi';
import { DistributeFromSecretaryModal, MessageShareModal, PaymentModal } from './ActionModals';
import { Modal } from './Modal';

export function PaymentsView({ data, onRefresh }) {
  const { settings, ledger } = data;
  const currency = settings.currency_symbol || '₹';
  const [subTab, setSubTab] = useState('families'); // 'families' | 'usthads' | 'history'
  const [showAllFamilies, setShowAllFamilies] = useState(false);
  const [expandedFamilyId, setExpandedFamilyId] = useState(null);
  const [paymentModal, setPaymentModal] = useState({ open: false, family: null });
  const [distributeModal, setDistributeModal] = useState(false);
  const [reminderModal, setReminderModal] = useState({ open: false, family: null, text: '' });
  const [transferModal, setTransferModal] = useState(false);
  const [confirmUsthadPay, setConfirmUsthadPay] = useState(null);
  const [gpayBanner, setGpayBanner] = useState('');

  const [tFrom, setTFrom] = useState('');
  const [tTo, setTTo] = useState('');
  const [tAmount, setTAmount] = useState('');
  const [tDate, setTDate] = useState(getTodayLocalStr());
  const [tNotes, setTNotes] = useState('');

  const sortedFamilies = [...ledger.families].sort((a, b) => b.pending_balance - a.pending_balance);
  const displayedFamilies = showAllFamilies
    ? sortedFamilies
    : sortedFamilies.filter((f) => f.pending_balance > 0 || f.total_billed > 0);

  const openReminder = (family) => {
    const text = buildFamilyReminderMessage({
      madrasaName: settings.madrasa_name,
      family,
      currency,
      secretary: ledger.secretary,
    });
    setReminderModal({ open: true, family, text });
  };

  const handleSaveTransfer = async (e) => {
    e.preventDefault();
    await api.createUsthadTransfer({
      from_type: 'usthad',
      from_usthad_id: Number(tFrom),
      to_usthad_id: Number(tTo),
      amount: Number(tAmount),
      transfer_date: tDate,
      notes: tNotes.trim(),
    });
    setTransferModal(false);
    setTAmount('');
    setTNotes('');
    await onRefresh();
  };

  const handlePayUsthadViaGPay = async (u) => {
    setGpayBanner('');
    const amt = Math.round(u.net_owed * 100) / 100;
    if (amt <= 0 || !u.upi_id) return;
    const res = await launchGPayPayment({
      upiId: u.upi_id,
      name: u.name,
      amount: amt,
      note: 'Madrasa food payout',
    });
    if (res.status === 'SUCCESS') {
      await api.distributeFromSecretary({
        transfer_date: getTodayLocalStr(),
        notes: 'Paid via Google Pay',
        payouts: [{ to_usthad_id: u.id, amount: amt }],
      });
      await onRefresh();
      setGpayBanner(`Paid ${formatCurrency(amt, currency)} to ${u.name} via Google Pay — status updated!`);
    } else if (res.status === 'FAILURE' || res.status === 'CANCELLED') {
      setGpayBanner(`Payment to ${u.name} was ${res.status.toLowerCase()}. Not marked as paid.`);
    } else if (res.status === 'NO_APP') {
      setGpayBanner('No Google Pay or UPI app found on this phone.');
    } else {
      setConfirmUsthadPay({ usthad: u, amount: amt });
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Totals */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4">
          <div className="text-xs font-semibold text-amber-800">Total Pending from Families</div>
          <div className="text-2xl font-bold text-amber-950 mt-1">
            {formatCurrency(ledger.totals.total_pending_from_families, currency)}
          </div>
          <div className="text-xs text-amber-700 mt-0.5">
            Across {ledger.totals.families_with_dues} sponsor house(s)
          </div>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200 p-4">
          <div className="text-xs font-semibold text-slate-500">Uninformed Hotel Bills</div>
          <div className="text-2xl font-bold text-rose-600 mt-1">{ledger.totals.total_unnotified_expenses}</div>
          <div className="text-xs text-slate-500 mt-0.5">Bills not yet sent to family</div>
        </div>

        <div className="rounded-2xl bg-gradient-to-br from-teal-700 via-teal-800 to-emerald-900 text-white p-4 shadow-sm flex flex-col justify-between gap-2.5">
          <div>
            <div className="text-xs font-medium text-teal-100">
              {ledger.secretary?.name || 'Food Secretary'} GPay Pool
            </div>
            <div className="text-2xl font-bold mt-1">
              {formatCurrency(ledger.secretary?.balance_in_hand || 0, currency)}
            </div>
            <div className="text-[11px] text-teal-100/90 mt-0.5">
              Collected: {formatCurrency(ledger.secretary?.collected || 0, currency)} • Divided:{' '}
              {formatCurrency(ledger.secretary?.distributed || 0, currency)}
            </div>
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              onClick={() => setPaymentModal({ open: true, family: null })}
              disabled={ledger.families.length === 0}
              className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl bg-white px-3 py-2 text-xs font-bold text-teal-900 hover:bg-teal-50 disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" />
              Receive GPay
            </button>
            <button
              type="button"
              onClick={() => setDistributeModal(true)}
              disabled={ledger.usthads.length === 0}
              className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl bg-teal-600/70 border border-white/20 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-600 disabled:opacity-50"
            >
              <ArrowRightLeft className="w-3.5 h-3.5" />
              Divide to Usthads
            </button>
          </div>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="flex gap-1.5 bg-slate-200/70 p-1 rounded-2xl">
        {[
          { id: 'families', label: `Family Dues (${ledger.totals.families_with_dues})` },
          { id: 'usthads', label: 'Usthad Balances' },
          { id: 'history', label: 'Transactions Log' },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSubTab(tab.id)}
            className={`flex-1 rounded-xl py-2 px-3 text-xs sm:text-sm font-semibold transition ${
              subTab === tab.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* TAB 1: Family Dues */}
      {subTab === 'families' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-800">House Payment Balances</h2>
            <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={showAllFamilies}
                onChange={(e) => setShowAllFamilies(e.target.checked)}
                className="rounded border-slate-300 text-teal-700"
              />
              Show houses with zero bills
            </label>
          </div>

          {displayedFamilies.length === 0 ? (
            <div className="rounded-2xl bg-white border border-slate-200 p-8 text-center text-sm text-slate-500">
              No pending hotel bills right now. When Usthads pay for a hotel meal, the sponsor house balance will appear here.
            </div>
          ) : (
            displayedFamilies.map((fam) => {
              const expanded = expandedFamilyId === fam.id;
              const isOverdueWeek = fam.max_days_pending >= 7;
              const hasDue = fam.pending_balance > 0;

              return (
                <div key={fam.id} className="rounded-2xl bg-white border border-slate-200 shadow-xs overflow-hidden">
                  <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-bold text-slate-900">{fam.house_name}</h3>
                        {hasDue ? (
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                              isOverdueWeek ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            <Clock className="w-3 h-3" />
                            {formatDaysAgo(fam.max_days_pending)}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 text-emerald-800 px-2.5 py-0.5 text-[11px] font-semibold">
                            <CheckCircle2 className="w-3 h-3" />
                            All Settled
                          </span>
                        )}
                        {fam.unnotified_count > 0 && (
                          <span className="rounded-full bg-rose-600 text-white px-2 py-0.5 text-[10px] font-semibold">
                            {fam.unnotified_count} bill(s) not informed
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500 flex flex-wrap gap-x-4 gap-y-0.5">
                        {fam.contact_name && <span>Contact: {fam.contact_name}</span>}
                        {fam.phone && <span>Phone: {fam.phone}</span>}
                        <span>Total Billed: {formatCurrency(fam.total_billed, currency)}</span>
                        <span>Received: {formatCurrency(fam.total_paid, currency)}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                      <div className="text-left sm:text-right mr-2">
                        <div className="text-[11px] text-slate-500">Pending Balance</div>
                        <div className={`text-lg font-bold ${hasDue ? 'text-amber-700' : 'text-emerald-700'}`}>
                          {formatCurrency(fam.pending_balance, currency)}
                        </div>
                      </div>

                      {hasDue && (
                        <>
                          <button
                            type="button"
                            onClick={() => openReminder(fam)}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                          >
                            <Bell className="w-3.5 h-3.5" />
                            Remind (WhatsApp)
                          </button>
                          <button
                            type="button"
                            onClick={() => setPaymentModal({ open: true, family: fam })}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                          >
                            <Wallet className="w-3.5 h-3.5" />
                            Record Payment
                          </button>
                        </>
                      )}

                      <button
                        type="button"
                        onClick={() => setExpandedFamilyId(expanded ? null : fam.id)}
                        className="p-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50"
                        aria-label="Toggle details"
                      >
                        {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {expanded && (
                    <div className="border-t border-slate-100 bg-slate-50/70 p-4 space-y-3">
                      {fam.unpaid_expenses.length > 0 && (
                        <div>
                          <div className="text-xs font-bold text-slate-700 mb-2">Unpaid / Partial Hotel Bills</div>
                          <div className="space-y-1.5">
                            {fam.unpaid_expenses.map((exp) => (
                              <div
                                key={exp.id}
                                className="flex flex-wrap items-center justify-between gap-2 bg-white rounded-xl border border-slate-200 px-3 py-2 text-xs"
                              >
                                <div>
                                  <span className="font-semibold text-slate-900">
                                    {formatReadableDate(exp.meal_date)} ({MEAL_SLOT_META[exp.meal_slot]?.label})
                                  </span>
                                  <span className="text-slate-600">
                                    {' '}
                                    — {exp.hotel_name} • Paid by <strong>{exp.paid_by_name}</strong>
                                  </span>
                                </div>
                                <div className="flex items-center gap-2">
                                  {!exp.family_informed && (
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        await api.markExpenseInformed(exp.id);
                                        await onRefresh();
                                      }}
                                      className="rounded-lg bg-rose-50 border border-rose-200 px-2 py-0.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
                                    >
                                      Mark Informed
                                    </button>
                                  )}
                                  <span className="font-bold text-amber-800">
                                    {formatCurrency(exp.remaining_due, currency)} due
                                    {exp.settlement_status === 'partial' && (
                                      <span className="text-slate-400 font-normal">
                                        {' '}
                                        (of {formatCurrency(exp.amount, currency)})
                                      </span>
                                    )}
                                  </span>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {fam.recent_payments.length > 0 && (
                        <div>
                          <div className="text-xs font-bold text-slate-700 mb-2">Recent Payments Received</div>
                          <div className="space-y-1.5">
                            {fam.recent_payments.map((p) => (
                              <div
                                key={p.id}
                                className="flex items-center justify-between bg-white rounded-xl border border-slate-200 px-3 py-2 text-xs"
                              >
                                <div>
                                  <span className="font-semibold text-emerald-700">
                                    +{formatCurrency(p.amount, currency)}
                                  </span>
                                  <span className="text-slate-600">
                                    {' '}
                                    on {formatReadableDate(p.payment_date)} • {p.payment_method} • Received by{' '}
                                    <strong>{p.received_by_name}</strong>
                                  </span>
                                  {p.notes && <span className="text-slate-400"> ({p.notes})</span>}
                                </div>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await api.deleteReimbursement(p.id);
                                    await onRefresh();
                                  }}
                                  className="p-1 text-slate-400 hover:text-red-600"
                                  title="Delete payment entry"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 2: Usthad Balances */}
      {subTab === 'usthads' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-800">Usthad Out-of-Pocket Balances</h2>
              <p className="text-xs text-slate-500">
                Usthads submit bills to {ledger.secretary?.name || 'Food Secretary'}; when family pays GPay, divide here
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setDistributeModal(true)}
                disabled={ledger.usthads.length === 0}
                className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                <Wallet className="w-3.5 h-3.5" />
                Divide & Pay Usthads
              </button>
              {ledger.usthads.length >= 2 && (
                <button
                  type="button"
                  onClick={() => {
                    setTFrom(String(ledger.usthads[0].id));
                    setTTo(String(ledger.usthads[1].id));
                    setTransferModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <ArrowRightLeft className="w-3.5 h-3.5" />
                  Usthad Handover
                </button>
              )}
            </div>
          </div>

          {gpayBanner && (
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs font-semibold text-emerald-800">
              {gpayBanner}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {ledger.usthads.map((u) => {
              const owedPositive = u.net_owed > 0.01;
              const holdingExtra = u.net_owed < -0.01;
              const awaitingConfirm = confirmUsthadPay?.usthad?.id === u.id;

              return (
                <div key={u.id} className="rounded-2xl bg-white border border-slate-200 p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="w-9 h-9 rounded-full bg-gradient-to-br from-teal-600 to-emerald-700 text-white font-bold text-xs flex items-center justify-center shrink-0">
                        {(u.name || 'U').replace(/^usthad\s+/i, '').charAt(0).toUpperCase()}
                      </div>
                      <div>
                        <div className="text-sm font-bold text-slate-900">{u.name}</div>
                        {u.upi_id && <div className="text-[11px] text-slate-500">UPI: {u.upi_id}</div>}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[11px] text-slate-500">
                        {owedPositive ? 'Owed to Usthad' : holdingExtra ? 'Holding Extra Cash' : 'Settled'}
                      </div>
                      <div
                        className={`text-base font-bold ${
                          owedPositive ? 'text-emerald-700' : holdingExtra ? 'text-amber-700' : 'text-slate-700'
                        }`}
                      >
                        {formatCurrency(Math.abs(u.net_owed), currency)}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100 text-xs">
                    <div className="text-slate-500">
                      Paid at Hotels: <strong className="text-slate-800">{formatCurrency(u.total_paid_out, currency)}</strong>
                    </div>
                    <div className="text-slate-500 text-right">
                      Collected: <strong className="text-slate-800">{formatCurrency(u.total_collected, currency)}</strong>
                    </div>
                  </div>

                  {owedPositive && (
                    <div className="pt-2 border-t border-slate-100 space-y-2">
                      {awaitingConfirm ? (
                        <div className="rounded-xl bg-amber-50 border border-amber-200 p-2.5 flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-amber-900">
                            Did GPay {formatCurrency(confirmUsthadPay.amount, currency)} succeed?
                          </span>
                          <div className="flex gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={async () => {
                                await api.distributeFromSecretary({
                                  transfer_date: getTodayLocalStr(),
                                  notes: 'Paid via Google Pay',
                                  payouts: [{ to_usthad_id: u.id, amount: confirmUsthadPay.amount }],
                                });
                                setConfirmUsthadPay(null);
                                await onRefresh();
                              }}
                              className="rounded-lg bg-emerald-600 px-2.5 py-1 font-semibold text-white hover:bg-emerald-700"
                            >
                              Yes, Paid ✓
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmUsthadPay(null)}
                              className="rounded-lg border border-slate-300 bg-white px-2 py-1 font-semibold text-slate-700"
                            >
                              No
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex gap-2">
                          {u.upi_id ? (
                            <button
                              type="button"
                              onClick={() => handlePayUsthadViaGPay(u)}
                              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                            >
                              <Smartphone className="w-3.5 h-3.5" />
                              Pay {formatCurrency(u.net_owed, currency)} via GPay
                            </button>
                          ) : (
                            <span className="flex-1 text-[11px] text-slate-400 self-center">
                              Add UPI ID in Settings for GPay
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={async () => {
                              await api.distributeFromSecretary({
                                transfer_date: getTodayLocalStr(),
                                notes: 'Paid in Cash',
                                payouts: [{ to_usthad_id: u.id, amount: Math.round(u.net_owed * 100) / 100 }],
                              });
                              await onRefresh();
                            }}
                            className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                          >
                            Mark Paid
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 3: History Log */}
      {subTab === 'history' && (
        <div className="space-y-4">
          <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-2.5">
            <h3 className="text-sm font-bold text-slate-900">All Hotel Bills</h3>
            {ledger.expenses.length === 0 ? (
              <p className="text-xs text-slate-500">No hotel bills recorded yet.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {ledger.expenses.map((exp) => (
                  <div key={exp.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="font-semibold text-slate-900">
                        {exp.hotel_name} — {formatCurrency(exp.amount, currency)}
                      </div>
                      <div className="text-slate-500">
                        {formatReadableDate(exp.meal_date)} ({MEAL_SLOT_META[exp.meal_slot]?.label}) • House:{' '}
                        {exp.family_house_name || 'Unassigned'} • Paid by {exp.paid_by_name}
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full font-semibold shrink-0 ${
                        exp.settlement_status === 'settled'
                          ? 'bg-emerald-100 text-emerald-800'
                          : exp.settlement_status === 'partial'
                          ? 'bg-blue-100 text-blue-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {exp.settlement_status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-2.5">
            <h3 className="text-sm font-bold text-slate-900">Family Reimbursements</h3>
            {ledger.reimbursements.length === 0 ? (
              <p className="text-xs text-slate-500">No family payments recorded yet.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {ledger.reimbursements.map((r) => (
                  <div key={r.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="font-semibold text-emerald-700">
                        +{formatCurrency(r.amount, currency)} from {r.family_house_name}
                      </div>
                      <div className="text-slate-500">
                        {formatReadableDate(r.payment_date)} • {r.payment_method} • Received by {r.received_by_name}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.deleteReimbursement(r.id);
                        await onRefresh();
                      }}
                      className="p-1.5 text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-2.5">
            <h3 className="text-sm font-bold text-slate-900">Food Secretary Payouts & Usthad Handovers</h3>
            {ledger.transfers.length === 0 ? (
              <p className="text-xs text-slate-500">No payouts or handovers recorded yet.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {ledger.transfers.map((t) => (
                  <div key={t.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="font-semibold text-teal-800">
                        {formatCurrency(t.amount, currency)} • {t.from_name} → {t.to_name}
                      </div>
                      <div className="text-slate-500">
                        {formatReadableDate(t.transfer_date)}
                        {t.notes ? ` • ${t.notes}` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.deleteUsthadTransfer(t.id);
                        await onRefresh();
                      }}
                      className="p-1.5 text-slate-400 hover:text-red-600"
                      title="Delete payout entry"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modals */}
      <PaymentModal
        open={paymentModal.open}
        onClose={() => setPaymentModal({ open: false, family: null })}
        onSave={async (payload) => {
          await api.createReimbursement(payload);
          await onRefresh();
        }}
        family={paymentModal.family}
        usthads={ledger.usthads}
        families={ledger.families}
        secretary={ledger.secretary}
        currency={currency}
      />

      <DistributeFromSecretaryModal
        open={distributeModal}
        onClose={() => setDistributeModal(false)}
        onSave={async (payload) => {
          await api.distributeFromSecretary(payload);
          await onRefresh();
        }}
        onPaySingle={async ({ to_usthad_id, amount, transfer_date, notes }) => {
          await api.distributeFromSecretary({
            transfer_date,
            notes,
            payouts: [{ to_usthad_id, amount }],
          });
          await onRefresh();
        }}
        secretary={ledger.secretary}
        usthads={ledger.usthads}
        currency={currency}
      />

      <MessageShareModal
        open={reminderModal.open}
        onClose={() => setReminderModal({ open: false, family: null, text: '' })}
        title={`Send Payment Reminder: ${reminderModal.family?.house_name || ''}`}
        phone={reminderModal.family?.phone || ''}
        initialText={reminderModal.text}
        confirmLabel="Send Reminder on WhatsApp"
        onConfirmSent={async () => {
          if (reminderModal.family?.unpaid_expenses?.length) {
            for (const exp of reminderModal.family.unpaid_expenses) {
              if (!exp.family_informed) await api.markExpenseInformed(exp.id);
            }
            await onRefresh();
          }
        }}
      />

      <Modal
        open={transferModal}
        onClose={() => setTransferModal(false)}
        title="Record Usthad Cash Handover"
        subtitle="Use this if one Usthad collected money from a family and handed cash to another Usthad"
      >
        <form onSubmit={handleSaveTransfer} className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">From Usthad</label>
              <select
                value={tFrom}
                onChange={(e) => setTFrom(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
                required
              >
                {ledger.usthads.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">To Usthad</label>
              <select
                value={tTo}
                onChange={(e) => setTTo(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
                required
              >
                {ledger.usthads.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Amount ({currency})</label>
              <input
                type="number"
                min="1"
                step="0.01"
                required
                value={tAmount}
                onChange={(e) => setTAmount(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Date</label>
              <input
                type="date"
                value={tDate}
                onChange={(e) => setTDate(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Notes</label>
            <input
              type="text"
              placeholder="e.g., Handed cash for hotel share"
              value={tNotes}
              onChange={(e) => setTNotes(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
            />
          </div>
          <div className="flex gap-2 pt-2">
            <button
              type="button"
              onClick={() => setTransferModal(false)}
              className="flex-1 rounded-xl border border-slate-200 py-2.5 text-sm font-semibold text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="flex-1 rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white hover:bg-teal-800"
            >
              Save Handover
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
