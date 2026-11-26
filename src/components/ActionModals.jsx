import { useEffect, useState } from 'react';
import { Check, Copy, LocateFixed, MapPin, MessageCircle, Send, Smartphone } from 'lucide-react';
import { Modal } from './Modal';
import { api } from '../lib/api';
import { MEAL_SLOT_META, buildWhatsAppUrl, formatCurrency, formatReadableDate, getTodayLocalStr, shiftDateStr } from '../lib/format';
import { launchGPayPayment } from '../lib/upi';

export function MessageShareModal({ open, onClose, title, phone, initialText, onConfirmSent, confirmLabel }) {
  const [text, setText] = useState(initialText || '');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setText(initialText || '');
    setCopied(false);
  }, [initialText, open]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      if (onConfirmSent) await onConfirmSent();
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback
    }
  };

  const handleWhatsApp = async () => {
    if (onConfirmSent) await onConfirmSent();
    window.open(buildWhatsAppUrl(phone, text), '_blank', 'noopener,noreferrer');
    onClose();
  };

  return (
    <Modal open={open} onClose={onClose} title={title} subtitle={phone ? `WhatsApp: ${phone}` : 'No phone saved — copy or pick contact in WhatsApp'}>
      <div className="space-y-4">
        <textarea
          rows={8}
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-800 focus:border-teal-600 focus:bg-white focus:outline-none"
        />
        <div className="flex flex-col sm:flex-row gap-2.5">
          <button
            type="button"
            onClick={handleWhatsApp}
            className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700"
          >
            <MessageCircle className="w-4 h-4" />
            {confirmLabel || 'Send via WhatsApp'}
          </button>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            {copied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
            {copied ? 'Copied!' : 'Copy Text'}
          </button>
        </div>
        {onConfirmSent && (
          <button
            type="button"
            onClick={async () => {
              await onConfirmSent();
              onClose();
            }}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-slate-100 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-200"
          >
            <Send className="w-3.5 h-3.5" />
            Mark as Informed Without Opening WhatsApp
          </button>
        )}
      </div>
    </Modal>
  );
}

export function HotelExpenseModal({
  open,
  onClose,
  onSave,
  usthads,
  savedHotels,
  initialExpense,
  mealDate,
  mealSlot,
  familyId,
  attendingIds,
  currency = '₹',
}) {
  const activeUsthads = usthads.filter((u) => u.is_active);
  const [hotelName, setHotelName] = useState('');
  const [amount, setAmount] = useState('');
  const [paidBy, setPaidBy] = useState('');
  const [coveredIds, setCoveredIds] = useState([]);
  const [coveredCount, setCoveredCount] = useState(1);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    if (initialExpense) {
      setHotelName(initialExpense.hotel_name || '');
      setAmount(String(initialExpense.amount || ''));
      setPaidBy(String(initialExpense.paid_by_usthad_id || ''));
      const cIds = initialExpense.covered_usthad_ids || [];
      setCoveredIds(cIds);
      setCoveredCount(initialExpense.covered_count || cIds.length || 1);
      setNotes(initialExpense.notes || '');
    } else {
      setHotelName('');
      setAmount('');
      setPaidBy(String(activeUsthads[0]?.id || usthads[0]?.id || ''));
      const defaultCovered = attendingIds?.length ? attendingIds : activeUsthads.map((u) => u.id);
      setCoveredIds(defaultCovered);
      setCoveredCount(defaultCovered.length || 1);
      setNotes('');
    }
  }, [open, initialExpense]);

  const toggleCovered = (id) => {
    setCoveredIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      setCoveredCount(Math.max(1, next.length));
      return next;
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!paidBy) {
      setError('Please select who paid the bill');
      return;
    }
    const numAmount = Number(amount);
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      setError('Enter a valid amount greater than 0');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave({
        id: initialExpense?.id,
        meal_date: mealDate,
        meal_slot: mealSlot,
        family_id: familyId,
        hotel_name: hotelName.trim() || 'Hotel',
        amount: numAmount,
        paid_by_usthad_id: Number(paidBy),
        covered_usthad_ids: coveredIds,
        covered_count: Number(coveredCount) || 1,
        notes: notes.trim(),
      });
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={initialExpense ? 'Edit Hotel Bill' : 'Add Hotel Bill'}
      subtitle="If multiple Usthads ate at different hotels, add one bill per hotel/payer"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">{error}</div>}

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">Hotel / Restaurant Name</label>
          <input
            type="text"
            placeholder="e.g., Bismillah Hotel"
            value={hotelName}
            onChange={(e) => setHotelName(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm focus:border-teal-600 focus:outline-none"
          />
          {savedHotels.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mt-2">
              {savedHotels.map((h) => (
                <button
                  key={h.id}
                  type="button"
                  onClick={() => setHotelName(h.name)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition ${
                    hotelName === h.name
                      ? 'bg-teal-50 border-teal-500 text-teal-800'
                      : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {h.name}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">Amount ({currency}) *</label>
            <input
              type="number"
              step="0.01"
              min="1"
              required
              placeholder="0"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-semibold focus:border-teal-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">Paid By (Cash/UPI) *</label>
            <select
              value={paidBy}
              onChange={(e) => setPaidBy(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm bg-white focus:border-teal-600 focus:outline-none"
              required
            >
              <option value="">Select Usthad</option>
              {usthads.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} {!u.is_active ? '(Inactive)' : ''}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-xs font-semibold text-slate-700">Usthads Covered by This Bill</label>
            <span className="text-xs font-semibold text-teal-700">{coveredCount} Usthad(s)</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {activeUsthads.map((u) => {
              const selected = coveredIds.includes(u.id);
              return (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => toggleCovered(u.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition ${
                    selected
                      ? 'bg-teal-600 border-teal-600 text-white'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {u.name}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">Notes (optional)</label>
          <input
            type="text"
            placeholder="e.g., Parcel / Tea included"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
          />
        </div>

        <div className="flex gap-2.5 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-xl border border-slate-200 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="flex-1 rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
          >
            {saving ? 'Saving...' : initialExpense ? 'Update Bill' : 'Save Hotel Bill'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function BulkHotelSplitModal({
  open,
  onClose,
  onSave,
  usthads,
  savedHotels,
  mealDate,
  mealSlot,
  familyId,
  attendingIds,
  currency = '₹',
}) {
  const activeUsthads = usthads.filter((u) => u.is_active);
  const [rows, setRows] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    const targetUsthads =
      attendingIds?.length > 0
        ? activeUsthads.filter((u) => attendingIds.includes(u.id))
        : activeUsthads;
    const list = targetUsthads.length > 0 ? targetUsthads : usthads;
    setRows(
      list.map((u) => ({
        usthad_id: u.id,
        usthad_name: u.name,
        hotel_name: '',
        amount: '',
      }))
    );
  }, [open]);

  const updateRow = (idx, field, val) => {
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, [field]: val } : r)));
  };

  const totalAmount = rows.reduce((s, r) => s + (Number(r.amount) > 0 ? Number(r.amount) : 0), 0);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const valid = rows.filter((r) => Number(r.amount) > 0);
    if (valid.length === 0) {
      setError('Enter amount for at least one Usthad');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave({
        meal_date: mealDate,
        meal_slot: mealSlot,
        family_id: familyId,
        attending_usthad_ids: attendingIds,
        items: valid.map((r) => ({
          paid_by_usthad_id: r.usthad_id,
          hotel_name: r.hotel_name.trim() || 'Hotel',
          amount: Number(r.amount),
          covered_count: 1,
          covered_usthad_ids: [r.usthad_id],
        })),
      });
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Different Hotels per Usthad"
      subtitle="Enter each Usthad's hotel & amount to submit together to Food Secretary"
    >
      <form onSubmit={handleSubmit} className="space-y-3.5">
        {error && <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">{error}</div>}

        <div className="space-y-2.5">
          {rows.map((row, idx) => (
            <div key={row.usthad_id} className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
              <div className="text-xs font-bold text-slate-900">{row.usthad_name}</div>
              <div className="grid grid-cols-5 gap-2">
                <input
                  type="text"
                  placeholder="Hotel name"
                  value={row.hotel_name}
                  onChange={(e) => updateRow(idx, 'hotel_name', e.target.value)}
                  className="col-span-3 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs focus:border-teal-600 focus:outline-none"
                />
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder={`${currency} Amount`}
                  value={row.amount}
                  onChange={(e) => updateRow(idx, 'amount', e.target.value)}
                  className="col-span-2 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-bold focus:border-teal-600 focus:outline-none"
                />
              </div>
              {savedHotels.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {savedHotels.slice(0, 4).map((h) => (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() => updateRow(idx, 'hotel_name', h.name)}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-medium border ${
                        row.hotel_name === h.name
                          ? 'bg-teal-600 border-teal-600 text-white'
                          : 'bg-white border-slate-200 text-slate-600'
                      }`}
                    >
                      {h.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 flex items-center justify-between">
          <span className="text-xs font-semibold text-amber-900">Total to Inform Family</span>
          <span className="text-base font-bold text-amber-950">{formatCurrency(totalAmount, currency)}</span>
        </div>

        <div className="flex gap-2.5 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-xl border border-slate-200 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="flex-1 rounded-xl bg-amber-600 py-2.5 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
          >
            {saving ? 'Submitting...' : 'Submit All Bills'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function PaymentModal({ open, onClose, onSave, family, usthads, families, secretary, currency = '₹' }) {
  const activeUsthads = usthads.filter((u) => u.is_active);
  const [familyId, setFamilyId] = useState('');
  const [amount, setAmount] = useState('');
  const [receivedByType, setReceivedByType] = useState('food_secretary');
  const [receivedByUsthad, setReceivedByUsthad] = useState('');
  const [paymentDate, setPaymentDate] = useState(getTodayLocalStr());
  const [paymentMethod, setPaymentMethod] = useState('UPI / GPay');
  const [expenseId, setExpenseId] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const selectedFamily = family || families?.find((f) => f.id === Number(familyId));

  useEffect(() => {
    if (!open) return;
    setError('');
    const targetFam = family || families?.find((f) => f.pending_balance > 0) || families?.[0];
    setFamilyId(targetFam ? String(targetFam.id) : '');
    setAmount(targetFam && targetFam.pending_balance > 0 ? String(targetFam.pending_balance) : '');
    setReceivedByType('food_secretary');
    setReceivedByUsthad(String(activeUsthads[0]?.id || usthads[0]?.id || ''));
    setPaymentDate(getTodayLocalStr());
    setPaymentMethod('UPI / GPay');
    setExpenseId('');
    setNotes('');
  }, [open, family]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const numAmount = Number(amount);
    if (!familyId) {
      setError('Select sponsor family');
      return;
    }
    if (receivedByType === 'usthad' && !receivedByUsthad) {
      setError('Select which Usthad received the payment');
      return;
    }
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      setError('Enter a valid amount');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave({
        family_id: Number(familyId),
        received_by_type: receivedByType,
        received_by_usthad_id: receivedByType === 'usthad' ? Number(receivedByUsthad) : null,
        amount: numAmount,
        payment_date: paymentDate,
        payment_method: paymentMethod,
        expense_id: expenseId ? Number(expenseId) : null,
        notes: notes.trim(),
      });
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Record Family Payment"
      subtitle="Defaults to Food Secretary GPay — divide among Usthads afterward"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">{error}</div>}

        {!family && families && (
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">Sponsor Family / House *</label>
            <select
              value={familyId}
              onChange={(e) => {
                setFamilyId(e.target.value);
                const f = families.find((x) => x.id === Number(e.target.value));
                if (f && f.pending_balance > 0) setAmount(String(f.pending_balance));
              }}
              className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm bg-white focus:border-teal-600 focus:outline-none"
              required
            >
              <option value="">Select House</option>
              {families.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.house_name} {f.pending_balance > 0 ? `(Due: ${formatCurrency(f.pending_balance, currency)})` : ''}
                </option>
              ))}
            </select>
          </div>
        )}

        {selectedFamily && (
          <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-amber-800">{selectedFamily.house_name}</p>
              <p className="text-sm font-bold text-amber-950">
                Pending: {formatCurrency(selectedFamily.pending_balance, currency)}
              </p>
            </div>
            {selectedFamily.pending_balance > 0 && (
              <button
                type="button"
                onClick={() => setAmount(String(selectedFamily.pending_balance))}
                className="rounded-lg bg-amber-200/80 px-2.5 py-1 text-xs font-semibold text-amber-950 hover:bg-amber-300"
              >
                Full Amount
              </button>
            )}
          </div>
        )}

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">Received Into</label>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setReceivedByType('food_secretary')}
              className={`rounded-xl border px-3 py-2 text-xs font-semibold text-left transition ${
                receivedByType === 'food_secretary'
                  ? 'bg-teal-700 border-teal-700 text-white'
                  : 'bg-white border-slate-200 text-slate-700'
              }`}
            >
              <div>{secretary?.name || 'Food Secretary'} (GPay)</div>
              {secretary?.upi_id && (
                <div className={`text-[10px] truncate ${receivedByType === 'food_secretary' ? 'text-teal-100' : 'text-slate-400'}`}>
                  {secretary.upi_id}
                </div>
              )}
            </button>
            <button
              type="button"
              onClick={() => setReceivedByType('usthad')}
              className={`rounded-xl border px-3 py-2 text-xs font-semibold text-left transition ${
                receivedByType === 'usthad'
                  ? 'bg-teal-700 border-teal-700 text-white'
                  : 'bg-white border-slate-200 text-slate-700'
              }`}
            >
              <div>Directly to an Usthad</div>
              <div className={`text-[10px] ${receivedByType === 'usthad' ? 'text-teal-100' : 'text-slate-400'}`}>
                Cash or personal GPay
              </div>
            </button>
          </div>
        </div>

        {receivedByType === 'usthad' && (
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">Select Usthad *</label>
            <select
              value={receivedByUsthad}
              onChange={(e) => setReceivedByUsthad(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm bg-white focus:border-teal-600 focus:outline-none"
              required
            >
              <option value="">Select Usthad</option>
              {usthads.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">Amount Received ({currency}) *</label>
            <input
              type="number"
              step="0.01"
              min="1"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-semibold focus:border-teal-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">Received Date</label>
            <input
              type="date"
              value={paymentDate}
              onChange={(e) => setPaymentDate(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm focus:border-teal-600 focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">Payment Method</label>
          <select
            value={paymentMethod}
            onChange={(e) => setPaymentMethod(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm bg-white focus:border-teal-600 focus:outline-none"
          >
            <option value="UPI / GPay">UPI / GPay</option>
            <option value="Cash">Cash</option>
            <option value="Bank Transfer">Bank Transfer</option>
          </select>
        </div>

        {selectedFamily?.unpaid_expenses?.length > 0 && (
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">Apply To Specific Bill (optional)</label>
            <select
              value={expenseId}
              onChange={(e) => setExpenseId(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs bg-white focus:border-teal-600 focus:outline-none"
            >
              <option value="">Auto-settle oldest unpaid bills first (Recommended)</option>
              {selectedFamily.unpaid_expenses.map((exp) => (
                <option key={exp.id} value={exp.id}>
                  {exp.meal_date} ({exp.meal_slot}) — {exp.hotel_name}: {formatCurrency(exp.remaining_due, currency)} due (Paid by {exp.paid_by_name})
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">Notes (optional)</label>
          <input
            type="text"
            placeholder="e.g., GPay screenshot received"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
          />
        </div>

        <div className="flex gap-2.5 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-xl border border-slate-200 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="flex-1 rounded-xl bg-emerald-600 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save Payment'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function DistributeFromSecretaryModal({ open, onClose, onSave, onPaySingle, secretary, usthads, currency = '₹' }) {
  const [payouts, setPayouts] = useState([]);
  const [transferDate, setTransferDate] = useState(getTodayLocalStr());
  const [notes, setNotes] = useState('Divided by Food Secretary');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [gpayStatusMsg, setGpayStatusMsg] = useState('');
  const [confirmRowId, setConfirmRowId] = useState(null);
  const [payingId, setPayingId] = useState(null);

  const buildAutoAmounts = (list, available) => {
    const owedList = list.filter((u) => u.net_owed > 0);
    const totalOwed = owedList.reduce((s, u) => s + u.net_owed, 0);
    const budget = available > 0 ? Math.min(available, totalOwed) : totalOwed;

    let remaining = Math.round(budget * 100) / 100;
    return list.map((u) => {
      if (u.net_owed <= 0 || totalOwed <= 0) {
        return { usthad_id: u.id, name: u.name, upi_id: u.upi_id, net_owed: u.net_owed, amount: '', paid: false };
      }
      let share;
      if (budget >= totalOwed - 0.01) {
        share = u.net_owed;
      } else {
        const isLastOwed = owedList[owedList.length - 1].id === u.id;
        share = isLastOwed
          ? Math.max(0, Math.round(remaining * 100) / 100)
          : Math.round(((u.net_owed / totalOwed) * budget) * 100) / 100;
        remaining = Math.round((remaining - share) * 100) / 100;
      }
      return {
        usthad_id: u.id,
        name: u.name,
        upi_id: u.upi_id,
        net_owed: u.net_owed,
        amount: share > 0 ? String(share) : '',
        paid: false,
      };
    });
  };

  useEffect(() => {
    if (!open) return;
    setError('');
    setGpayStatusMsg('');
    setConfirmRowId(null);
    setPayingId(null);
    setTransferDate(getTodayLocalStr());
    setNotes('Divided by Food Secretary');
    setPayouts(buildAutoAmounts(usthads, secretary?.balance_in_hand || 0));
  }, [open]);

  const markSinglePaid = async (row) => {
    const amt = Number(row.amount);
    if (!amt || amt <= 0) return;
    await onPaySingle({
      to_usthad_id: row.usthad_id,
      amount: amt,
      transfer_date: transferDate,
      notes: `${notes.trim() || 'Divided by Food Secretary'} (GPay)`,
    });
    setPayouts((prev) =>
      prev.map((r) => (r.usthad_id === row.usthad_id ? { ...r, paid: true, amount: '', net_owed: Math.max(0, r.net_owed - amt) } : r))
    );
    setConfirmRowId(null);
  };

  const handlePayViaGPay = async (row) => {
    const amt = Number(row.amount);
    if (!row.upi_id) {
      setError(`Add UPI ID for ${row.name} in Settings first`);
      return;
    }
    if (!amt || amt <= 0) {
      setError(`Enter amount for ${row.name}`);
      return;
    }
    setError('');
    setGpayStatusMsg('');
    setPayingId(row.usthad_id);
    try {
      const res = await launchGPayPayment({
        upiId: row.upi_id,
        name: row.name,
        amount: amt,
        note: notes.trim() || 'Madrasa food payout',
      });
      if (res.status === 'SUCCESS') {
        await markSinglePaid(row);
        setGpayStatusMsg(`Paid ${formatCurrency(amt, currency)} to ${row.name} via Google Pay — status updated!`);
      } else if (res.status === 'FAILURE' || res.status === 'CANCELLED') {
        setGpayStatusMsg(`Payment to ${row.name} was ${res.status.toLowerCase()}. Not marked as paid.`);
      } else if (res.status === 'NO_APP') {
        setError('No Google Pay or UPI app found on this phone.');
      } else {
        // SUBMITTED / UNKNOWN / BROWSER_OPENED -> let user confirm with 1 tap
        setConfirmRowId(row.usthad_id);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setPayingId(null);
    }
  };

  const totalPayout = payouts.reduce((s, p) => s + (Number(p.amount) > 0 ? Number(p.amount) : 0), 0);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const valid = payouts.filter((p) => Number(p.amount) > 0 && !p.paid);
    if (valid.length === 0) {
      setError('Enter an amount for at least one unpaid Usthad');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave({
        transfer_date: transferDate,
        notes: notes.trim() || 'Divided by Food Secretary',
        payouts: valid.map((p) => ({
          to_usthad_id: p.usthad_id,
          amount: Number(p.amount),
        })),
      });
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Divide & Pay Usthads"
      subtitle={`Tap Pay GPay next to any Usthad to open Google Pay and update Paid status`}
    >
      <form onSubmit={handleSubmit} className="space-y-3.5">
        {error && <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">{error}</div>}
        {gpayStatusMsg && (
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs font-medium text-emerald-800">
            {gpayStatusMsg}
          </div>
        )}

        <div className="rounded-xl bg-teal-50 border border-teal-200 p-3 flex items-center justify-between">
          <div>
            <div className="text-xs font-medium text-teal-800">{secretary?.name || 'Food Secretary'} Holding</div>
            <div className="text-lg font-bold text-teal-950">
              {formatCurrency(secretary?.balance_in_hand || 0, currency)}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setPayouts(buildAutoAmounts(usthads, secretary?.balance_in_hand || 0))}
            className="rounded-lg bg-teal-700 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-800"
          >
            Auto-Divide
          </button>
        </div>

        <div className="space-y-2">
          {payouts.map((p, idx) => (
            <div key={p.usthad_id} className="rounded-xl border border-slate-200 p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-bold text-slate-900">{p.name}</span>
                    {p.paid && (
                      <span className="rounded-full bg-emerald-100 text-emerald-800 px-2 py-0.5 text-[10px] font-bold">
                        Paid ✓
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">
                    Owed: {formatCurrency(Math.max(0, p.net_owed), currency)}
                    {p.upi_id ? ` • ${p.upi_id}` : ' • No UPI ID saved'}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="0"
                    disabled={p.paid}
                    value={p.amount}
                    onChange={(e) =>
                      setPayouts((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, amount: e.target.value } : row))
                      )
                    }
                    className="w-20 rounded-lg border border-slate-200 px-2 py-1.5 text-sm font-bold text-right focus:border-teal-600 focus:outline-none disabled:bg-slate-100"
                  />
                  {!p.paid && p.upi_id && Number(p.amount) > 0 && (
                    <button
                      type="button"
                      onClick={() => handlePayViaGPay(p)}
                      disabled={payingId === p.usthad_id}
                      className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                    >
                      <Smartphone className="w-3.5 h-3.5" />
                      {payingId === p.usthad_id ? '...' : 'GPay'}
                    </button>
                  )}
                </div>
              </div>

              {confirmRowId === p.usthad_id && (
                <div className="rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-2 flex items-center justify-between gap-2 text-xs">
                  <span className="text-amber-900 font-medium">
                    Did GPay {formatCurrency(p.amount, currency)} to {p.name} succeed?
                  </span>
                  <div className="flex gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => markSinglePaid(p)}
                      className="rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                    >
                      Yes, Mark Paid
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmRowId(null)}
                      className="rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700"
                    >
                      No
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Payout Date</label>
            <input
              type="date"
              value={transferDate}
              onChange={(e) => setTransferDate(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Remaining to Save</label>
            <div className="rounded-xl bg-slate-100 px-3 py-2 text-sm font-bold text-slate-900">
              {formatCurrency(totalPayout, currency)}
            </div>
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Notes</label>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
          />
        </div>

        <div className="flex gap-2.5 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-xl border border-slate-200 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Close
          </button>
          <button
            type="submit"
            disabled={saving || totalPayout <= 0}
            className="flex-1 rounded-xl bg-emerald-600 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Mark Remaining Paid'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function FamilyFormModal({ open, onClose, onSave, initialFamily }) {
  const [houseName, setHouseName] = useState('');
  const [contactName, setContactName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [landmark, setLandmark] = useState('');
  const [mapsUrl, setMapsUrl] = useState('');
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [notes, setNotes] = useState('');
  const [locating, setLocating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    if (initialFamily) {
      setHouseName(initialFamily.house_name || '');
      setContactName(initialFamily.contact_name || '');
      setPhone(initialFamily.phone || '');
      setAddress(initialFamily.address || '');
      setLandmark(initialFamily.landmark || '');
      setMapsUrl(initialFamily.maps_url || '');
      setLatitude(initialFamily.latitude != null ? String(initialFamily.latitude) : '');
      setLongitude(initialFamily.longitude != null ? String(initialFamily.longitude) : '');
      setNotes(initialFamily.notes || '');
    } else {
      setHouseName('');
      setContactName('');
      setPhone('');
      setAddress('');
      setLandmark('');
      setMapsUrl('');
      setLatitude('');
      setLongitude('');
      setNotes('');
    }
  }, [open, initialFamily]);

  const handleUseCurrentGps = () => {
    if (!navigator.geolocation) {
      setError('GPS location is not supported on this browser');
      return;
    }
    setLocating(true);
    setError('');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        setLatitude(String(lat));
        setLongitude(String(lng));
        setMapsUrl(`https://maps.google.com/?q=${lat},${lng}`);
        setLocating(false);
      },
      (err) => {
        setError(`Could not read GPS: ${err.message}`);
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!houseName.trim()) {
      setError('House / Family name is required');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave({
        id: initialFamily?.id,
        house_name: houseName.trim(),
        contact_name: contactName.trim(),
        phone: phone.trim(),
        address: address.trim(),
        landmark: landmark.trim(),
        maps_url: mapsUrl.trim(),
        latitude: latitude !== '' ? Number(latitude) : null,
        longitude: longitude !== '' ? Number(longitude) : null,
        notes: notes.trim(),
      });
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={initialFamily ? 'Edit House / Family' : 'Add House / Sponsor Family'}
      subtitle="Save contact details and location so every Usthad can find the house easily"
    >
      <form onSubmit={handleSubmit} className="space-y-3.5">
        {error && <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">{error}</div>}

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">House / Family Name *</label>
          <input
            type="text"
            required
            placeholder="e.g., Haji Ibrahim House"
            value={houseName}
            onChange={(e) => setHouseName(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Contact Person</label>
            <input
              type="text"
              placeholder="e.g., Ibrahim K."
              value={contactName}
              onChange={(e) => setContactName(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Phone / WhatsApp</label>
            <input
              type="tel"
              placeholder="e.g., 9895112201"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
            />
          </div>
        </div>

        <div className="rounded-xl bg-teal-50/70 border border-teal-200 p-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-900">
              <MapPin className="w-3.5 h-3.5" />
              House Location & Directions
            </span>
            <button
              type="button"
              onClick={handleUseCurrentGps}
              disabled={locating}
              className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
            >
              <LocateFixed className="w-3 h-3" />
              {locating ? 'Getting GPS...' : 'Use My Current GPS'}
            </button>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Landmark / Route Directions</label>
            <input
              type="text"
              placeholder="e.g., Near Old Masjid, 2nd right after bridge, green gate"
              value={landmark}
              onChange={(e) => setLandmark(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-teal-600 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Google Maps Link</label>
            <input
              type="url"
              placeholder="Paste Google Maps share link here"
              value={mapsUrl}
              onChange={(e) => setMapsUrl(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-teal-600 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <input
              type="text"
              placeholder="Latitude (optional)"
              value={latitude}
              onChange={(e) => setLatitude(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs focus:border-teal-600 focus:outline-none"
            />
            <input
              type="text"
              placeholder="Longitude (optional)"
              value={longitude}
              onChange={(e) => setLongitude(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs focus:border-teal-600 focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Address (optional)</label>
          <input
            type="text"
            placeholder="Street / Ward / Area"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Notes</label>
          <input
            type="text"
            placeholder="e.g., Pays by GPay at month end"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
          />
        </div>

        <div className="flex gap-2.5 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-xl border border-slate-200 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="flex-1 rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
          >
            {saving ? 'Saving...' : initialFamily ? 'Save Changes' : 'Add House'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function SwapMealDateModal({ open, onClose, onSave, meal, mealDate, families }) {
  const [mode, setMode] = useState('swap'); // 'swap' | 'move'
  const [toDate, setToDate] = useState('');
  const [toSlot, setToSlot] = useState('noon');
  const [replacementSource, setReplacementSource] = useState('hotel');
  const [replacementFamilyId, setReplacementFamilyId] = useState('');
  const [targetPreview, setTargetPreview] = useState(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const fromFamily = families.find((f) => f.id === meal?.family_id);

  useEffect(() => {
    if (!open || !meal) return;
    setError('');
    setMode('swap');
    const nextDay = shiftDateStr(mealDate, 1);
    setToDate(nextDay);
    setToSlot(meal.meal_slot);
    setReplacementSource('hotel');
    setReplacementFamilyId('');
  }, [open, meal, mealDate]);

  useEffect(() => {
    if (!open || !toDate) return;
    let cancelled = false;
    setLoadingPreview(true);
    api
      .getBootstrap(toDate)
      .then((res) => {
        if (cancelled) return;
        const found = res.meals?.find((m) => m.meal_slot === toSlot) || null;
        setTargetPreview(found);
      })
      .catch(() => {
        if (!cancelled) setTargetPreview(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingPreview(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, toDate, toSlot]);

  if (!meal) return null;

  const targetFamily = families.find((f) => f.id === targetPreview?.family_id);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!toDate) {
      setError('Choose target date');
      return;
    }
    if (toDate === mealDate && toSlot === meal.meal_slot) {
      setError('Target date & meal must be different from current meal');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave({
        from_date: mealDate,
        from_slot: meal.meal_slot,
        to_date: toDate,
        to_slot: toSlot,
        mode,
        replacement_source_type: replacementSource,
        replacement_family_id: replacementFamilyId ? Number(replacementFamilyId) : null,
      });
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Adjust / Swap Food Date"
      subtitle="Swap dates between two houses or move this house's food to another date"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">{error}</div>}

        <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs space-y-1">
          <div className="text-slate-500 font-medium">Current Meal</div>
          <div className="font-bold text-slate-900">
            {formatReadableDate(mealDate)} — {MEAL_SLOT_META[meal.meal_slot]?.label}
          </div>
          <div className="text-teal-800 font-semibold">
            {fromFamily ? `${fromFamily.house_name} (${meal.source_type})` : `Unassigned (${meal.source_type})`}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setMode('swap')}
            className={`rounded-xl border px-3 py-2 text-xs font-semibold text-left ${
              mode === 'swap' ? 'bg-teal-700 border-teal-700 text-white' : 'bg-white border-slate-200 text-slate-700'
            }`}
          >
            <div>Swap Two Houses</div>
            <div className={`text-[10px] ${mode === 'swap' ? 'text-teal-100' : 'text-slate-400'}`}>
              Exchange dates with another day
            </div>
          </button>
          <button
            type="button"
            onClick={() => setMode('move')}
            className={`rounded-xl border px-3 py-2 text-xs font-semibold text-left ${
              mode === 'move' ? 'bg-teal-700 border-teal-700 text-white' : 'bg-white border-slate-200 text-slate-700'
            }`}
          >
            <div>Move to Another Date</div>
            <div className={`text-[10px] ${mode === 'move' ? 'text-teal-100' : 'text-slate-400'}`}>
              Shift this house & set today's mode
            </div>
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Target Date *</label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
              required
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Target Meal</label>
            <select
              value={toSlot}
              onChange={(e) => setToSlot(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white focus:border-teal-600 focus:outline-none"
            >
              <option value="morning">Morning (Breakfast)</option>
              <option value="noon">Noon (Lunch)</option>
              <option value="night">Night (Dinner)</option>
            </select>
          </div>
        </div>

        <div className="rounded-xl bg-amber-50/80 border border-amber-200 p-3 text-xs space-y-1">
          <div className="text-amber-800 font-medium">Currently on {formatReadableDate(toDate)} ({MEAL_SLOT_META[toSlot]?.label}):</div>
          {loadingPreview ? (
            <div className="text-slate-500">Checking schedule...</div>
          ) : (
            <div className="font-bold text-amber-950">
              {targetFamily
                ? `${targetFamily.house_name} (${targetPreview?.source_type})`
                : `No house assigned (${targetPreview?.source_type || 'madrasa'})`}
            </div>
          )}
        </div>

        {mode === 'move' && (
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-2.5">
            <div className="text-xs font-semibold text-slate-700">
              What should {formatReadableDate(mealDate)} ({MEAL_SLOT_META[meal.meal_slot]?.label}) become?
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={replacementSource}
                onChange={(e) => setReplacementSource(e.target.value)}
                className="rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold"
              >
                <option value="hotel">Hotel</option>
                <option value="home">Home</option>
                <option value="madrasa">Madrasa</option>
              </select>
              <select
                value={replacementFamilyId}
                onChange={(e) => setReplacementFamilyId(e.target.value)}
                className="rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs"
              >
                <option value="">No House / Optional</option>
                {families.filter((f) => f.is_active).map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.house_name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        <div className="flex gap-2.5 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-xl border border-slate-200 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="flex-1 rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
          >
            {saving ? 'Updating...' : mode === 'swap' ? 'Confirm Swap' : 'Confirm Move'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
