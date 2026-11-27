import { useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  Bell,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Coffee,
  ExternalLink,
  Home,
  MapPin,
  Minus,
  Moon,
  Pencil,
  Plus,
  Receipt,
  Share2,
  Sparkles,
  Sun,
  Trash2,
  Users,
  UtensilsCrossed,
  Wallet,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  MEAL_SLOT_META,
  buildCountMessage,
  buildHotelBillMessage,
  buildLocationShareMessage,
  formatCurrency,
  formatReadableDate,
  getGoogleMapsLink,
  getTodayLocalStr,
  shiftDateStr,
} from '../lib/format';
import { BulkHotelSplitModal, HotelExpenseModal, MessageShareModal, PaymentModal, SwapMealDateModal } from './ActionModals';

const SLOT_ICONS = {
  morning: Coffee,
  noon: Sun,
  night: Moon,
};

const SLOT_BADGE_STYLES = {
  morning: 'bg-amber-100 text-amber-800',
  noon: 'bg-teal-100 text-teal-800',
  night: 'bg-indigo-100 text-indigo-800',
};

const SOURCE_OPTIONS = [
  { id: 'home', label: 'Home', icon: Home, activeClass: 'bg-emerald-600 text-white border-emerald-600' },
  { id: 'hotel', label: 'Hotel', icon: UtensilsCrossed, activeClass: 'bg-amber-600 text-white border-amber-600' },
  { id: 'madrasa', label: 'Madrasa', icon: Building2, activeClass: 'bg-teal-700 text-white border-teal-700' },
];

export function MealsView({ data, selectedDate, setSelectedDate, onRefresh, onNavigateTab }) {
  const { settings, meals, ledger, saved_hotels: savedHotels } = data;
  const currency = settings.currency_symbol || '₹';
  const usthads = ledger.usthads;
  const activeUsthads = usthads.filter((u) => u.is_active);
  const families = ledger.families;
  const activeFamilies = families.filter((f) => f.is_active);

  const [expenseModal, setExpenseModal] = useState({ open: false, meal: null, expense: null });
  const [bulkSplitModal, setBulkSplitModal] = useState({ open: false, meal: null });
  const [swapModal, setSwapModal] = useState({ open: false, meal: null });
  const [shareModal, setShareModal] = useState({ open: false, title: '', phone: '', text: '', onConfirm: null, label: '' });
  const [paymentModal, setPaymentModal] = useState({ open: false, family: null });
  const [loadingDemo, setLoadingDemo] = useState(false);
  const [actionError, setActionError] = useState('');

  const isBrandNew = usthads.length === 0 && families.length === 0;

  const handleLoadDemo = async () => {
    setLoadingDemo(true);
    setActionError('');
    try {
      await api.seedDemo(selectedDate);
      await onRefresh();
    } catch (err) {
      setActionError(err.message || 'Failed to load demo data');
    } finally {
      setLoadingDemo(false);
    }
  };

  const updateMeal = async (meal, patch) => {
    setActionError('');
    try {
      await api.upsertMeal({
        meal_date: selectedDate,
        meal_slot: meal.meal_slot,
        source_type: patch.source_type ?? meal.source_type,
        family_id: patch.family_id !== undefined ? patch.family_id : meal.family_id,
        headcount: patch.headcount !== undefined ? patch.headcount : meal.headcount,
        attending_usthad_ids: patch.attending_usthad_ids ?? meal.attending_usthad_ids,
        count_notified: patch.count_notified ?? meal.count_notified,
        notes: patch.notes ?? meal.notes,
      });
      await onRefresh();
    } catch (err) {
      setActionError(err.message || 'Failed to update meal');
    }
  };

  const toggleUsthadInMeal = async (meal, usthadId) => {
    const current = meal.attending_usthad_ids || [];
    const next = current.includes(usthadId) ? current.filter((id) => id !== usthadId) : [...current, usthadId];
    await updateMeal(meal, {
      attending_usthad_ids: next,
      headcount: next.length,
    });
  };

  const openNotifyCount = (meal, family) => {
    if (!family) {
      setActionError('Select an Assigned House / Sponsor Family first before sending headcount.');
      return;
    }
    setActionError('');
    const attendingNames = usthads
      .filter((u) => (meal.attending_usthad_ids || []).includes(u.id))
      .map((u) => u.name);

    const text = buildCountMessage({
      madrasaName: settings.madrasa_name,
      mealDate: selectedDate,
      mealSlot: meal.meal_slot,
      family,
      headcount: meal.headcount,
      attendingNames,
    });

    setShareModal({
      open: true,
      title: `Send Headcount (${meal.headcount} Usthads)`,
      phone: family?.phone || '',
      text,
      label: 'Send Count on WhatsApp',
      onConfirm: async () => {
        await api.notifyMealCount(selectedDate, meal.meal_slot, {
          source_type: meal.source_type,
          family_id: meal.family_id,
          headcount: meal.headcount,
          attending_usthad_ids: meal.attending_usthad_ids,
        });
        await onRefresh();
      },
    });
  };

  const openInformHotelBill = (meal, family) => {
    if (!family) {
      setActionError('Select an Assigned House / Sponsor Family first before informing of the hotel bill.');
      return;
    }
    setActionError('');
    const text = buildHotelBillMessage({
      madrasaName: settings.madrasa_name,
      mealDate: selectedDate,
      mealSlot: meal.meal_slot,
      family,
      headcount: meal.headcount,
      expenses: meal.expenses,
      currency,
      totalFamilyBalance: family?.pending_balance || 0,
      secretary: ledger.secretary,
    });

    setShareModal({
      open: true,
      title: `Inform Family of Hotel Bill`,
      phone: family?.phone || '',
      text,
      label: 'Send Bill on WhatsApp',
      onConfirm: async () => {
        if (meal.id) {
          await api.markMealInformed(meal.id);
          await onRefresh();
        }
      },
    });
  };

  const openShareLocation = (family) => {
    setShareModal({
      open: true,
      title: `Share Location: ${family.house_name}`,
      phone: '',
      text: buildLocationShareMessage(family),
      label: 'Share via WhatsApp',
      onConfirm: null,
    });
  };

  const handleSaveExpense = async (payload) => {
    if (payload.id) {
      await api.updateHotelExpense(payload.id, payload);
    } else {
      await api.createHotelExpense(payload);
    }
    await onRefresh();
  };

  const handleDeleteExpense = async (expenseId) => {
    await api.deleteHotelExpense(expenseId);
    await onRefresh();
  };

  return (
    <div className="space-y-5">
      {actionError && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs font-medium text-rose-800 flex items-center justify-between gap-2">
          <span>{actionError}</span>
          <button type="button" onClick={() => setActionError('')} className="font-bold underline">
            Dismiss
          </button>
        </div>
      )}
      {/* Date Selector Bar */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-3 shadow-sm flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setSelectedDate(shiftDateStr(selectedDate, -1))}
          className="w-10 h-10 rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-slate-100 active:scale-95 text-slate-700 flex items-center justify-center shrink-0 transition"
          aria-label="Previous day"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>

        <div className="flex items-center gap-2.5 min-w-0">
          <div className="text-center">
            <div className="text-sm sm:text-base font-bold text-slate-900 truncate">
              {formatReadableDate(selectedDate)}
            </div>
            <div className="flex items-center justify-center gap-2 mt-0.5">
              {selectedDate === getTodayLocalStr() ? (
                <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.2 text-[10px] font-semibold text-emerald-700">
                  Today
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => setSelectedDate(getTodayLocalStr())}
                  className="rounded-full bg-teal-50 border border-teal-200 px-2.5 py-0.2 text-[10px] font-semibold text-teal-800 hover:bg-teal-100"
                >
                  Back to Today
                </button>
              )}
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
                className="text-[11px] font-medium text-slate-500 bg-transparent border-0 p-0 focus:outline-none cursor-pointer"
                aria-label="Pick date"
              />
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setSelectedDate(shiftDateStr(selectedDate, 1))}
          className="w-10 h-10 rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-slate-100 active:scale-95 text-slate-700 flex items-center justify-center shrink-0 transition"
          aria-label="Next day"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      {/* Onboarding Banner if Empty */}
      {isBrandNew && (
        <div className="rounded-2xl bg-gradient-to-br from-teal-700 to-emerald-800 text-white p-5 shadow-sm">
          <h2 className="text-lg font-bold">Welcome to Madrasa Food & Payment Manager</h2>
          <p className="text-sm text-teal-100 mt-1">
            Add your Usthads and Sponsor Houses to get started, or load sample Madrasa data to explore how daily meals, hotel split bills, delayed repayments, and house GPS locations work.
          </p>
          <div className="flex flex-wrap gap-2.5 mt-4">
            <button
              type="button"
              onClick={handleLoadDemo}
              disabled={loadingDemo}
              className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2 text-sm font-semibold text-teal-900 hover:bg-teal-50 disabled:opacity-50"
            >
              <Sparkles className="w-4 h-4" />
              {loadingDemo ? 'Loading...' : 'Load Sample Demo Data'}
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('settings')}
              className="inline-flex items-center gap-2 rounded-xl bg-teal-600/60 border border-teal-400/40 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-600"
            >
              Add Usthads Manually
            </button>
          </div>
        </div>
      )}

      {/* Summary Alert Strip */}
      {!isBrandNew && (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          <button
            type="button"
            onClick={() => onNavigateTab('payments')}
            className="text-left rounded-2xl bg-white border border-slate-200 p-3.5 hover:border-amber-300 transition"
          >
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Pending from Families</span>
              <Wallet className="w-4 h-4 text-amber-600" />
            </div>
            <div className="text-lg font-bold text-slate-900 mt-1">
              {formatCurrency(ledger.totals.total_pending_from_families, currency)}
            </div>
            <div className="text-[11px] text-amber-700 font-medium mt-0.5">
              {ledger.totals.families_with_dues} house(s) pending
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab('payments')}
            className="text-left rounded-2xl bg-white border border-slate-200 p-3.5 hover:border-red-300 transition"
          >
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Bills Not Informed</span>
              <Bell className="w-4 h-4 text-rose-600" />
            </div>
            <div className="text-lg font-bold text-slate-900 mt-1">{ledger.totals.total_unnotified_expenses}</div>
            <div className="text-[11px] text-slate-500 mt-0.5">Hotel bills awaiting notice</div>
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab('settings')}
            className="col-span-2 sm:col-span-1 text-left rounded-2xl bg-white border border-slate-200 p-3.5 hover:border-teal-300 transition"
          >
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Active Usthads</span>
              <Users className="w-4 h-4 text-teal-700" />
            </div>
            <div className="text-lg font-bold text-slate-900 mt-1">{activeUsthads.length}</div>
            <div className="text-[11px] text-slate-500 mt-0.5">Default headcount for meals</div>
          </button>
        </div>
      )}

      {/* 3 Meal Cards: Morning, Noon, Night */}
      <div className="space-y-4">
        {meals.map((meal) => {
          const meta = MEAL_SLOT_META[meal.meal_slot];
          const SlotIcon = SLOT_ICONS[meal.meal_slot];
          const family = families.find((f) => f.id === meal.family_id) || null;
          const mapsLink = getGoogleMapsLink(family);
          const hasUninformedBills = meal.expenses.some((e) => !e.family_informed);
          const allSettled = meal.expenses.length > 0 && meal.expenses.every((e) => e.settlement_status === 'settled');

          return (
            <div key={meal.meal_slot} className="bg-white rounded-2xl border border-slate-200/90 shadow-sm overflow-hidden">
              {/* Meal Header */}
              <div className="px-4 py-3.5 bg-slate-50/70 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5">
                  <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${SLOT_BADGE_STYLES[meal.meal_slot]}`}>
                    <SlotIcon className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-base font-bold text-slate-900">{meta.label}</h3>
                      <span className="text-xs text-slate-500">({meta.sublabel})</span>
                    </div>
                    {meal.is_template ? (
                      <span className="text-[11px] text-slate-400">From weekly schedule</span>
                    ) : meal.notes ? (
                      <span className="text-[11px] text-teal-700 font-medium">{meal.notes}</span>
                    ) : null}
                  </div>
                </div>

                {/* Source Pills: Home / Hotel / Madrasa */}
                <div className="grid grid-cols-3 sm:flex items-center gap-1 bg-slate-100/90 p-1 rounded-xl w-full sm:w-auto">
                  {SOURCE_OPTIONS.map((opt) => {
                    const Icon = opt.icon;
                    const active = meal.source_type === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => updateMeal(meal, { source_type: opt.id })}
                        className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 rounded-lg text-xs font-semibold border transition ${
                          active ? `${opt.activeClass} shadow-xs` : 'border-transparent text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Meal Body */}
              <div className="p-4 space-y-4">
                {/* Sponsor Family Selector (for Home or Hotel, optional for Madrasa) */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-semibold text-slate-600">
                        {meal.source_type === 'madrasa' ? 'Sponsor Family (optional)' : 'Assigned House / Sponsor Family'}
                      </label>
                      <button
                        type="button"
                        onClick={() => setSwapModal({ open: true, meal })}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 hover:text-teal-900"
                      >
                        <ArrowLeftRight className="w-3 h-3" />
                        Swap / Move Date
                      </button>
                    </div>
                    <select
                      value={meal.family_id || ''}
                      onChange={(e) => updateMeal(meal, { family_id: e.target.value ? Number(e.target.value) : null })}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus:border-teal-600 focus:outline-none"
                    >
                      <option value="">
                        {meal.source_type === 'madrasa' ? 'Madrasa General (No Sponsor)' : '-- Select Sponsor House --'}
                      </option>
                      {activeFamilies.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.house_name} {f.contact_name ? `(${f.contact_name})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Usthad Headcount & Quick Notify */}
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-semibold text-slate-600">Usthad Headcount to Inform</label>
                      {meal.count_notified ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
                          <CheckCircle2 className="w-3 h-3" /> Count Sent
                        </span>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-50">
                        <button
                          type="button"
                          onClick={() => updateMeal(meal, { headcount: Math.max(0, meal.headcount - 1) })}
                          className="p-2 text-slate-600 hover:text-slate-900"
                          aria-label="Decrease headcount"
                        >
                          <Minus className="w-4 h-4" />
                        </button>
                        <span className="px-3 text-sm font-bold text-slate-900 min-w-[4.5rem] text-center">
                          {meal.headcount} {meal.headcount === 1 ? 'Usthad' : 'Usthads'}
                        </span>
                        <button
                          type="button"
                          onClick={() => updateMeal(meal, { headcount: meal.headcount + 1 })}
                          className="p-2 text-slate-600 hover:text-slate-900"
                          aria-label="Increase headcount"
                        >
                          <Plus className="w-4 h-4" />
                        </button>
                      </div>

                      {meal.source_type !== 'madrasa' && (
                        <button
                          type="button"
                          onClick={() => openNotifyCount(meal, family)}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-teal-50 border border-teal-200 px-3 py-2 text-xs font-semibold text-teal-800 hover:bg-teal-100"
                        >
                          <Bell className="w-3.5 h-3.5" />
                          Notify Count
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Toggle Which Usthads Are Present */}
                {activeUsthads.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-medium text-slate-500 mr-1">Eating today:</span>
                    {activeUsthads.map((u) => {
                      const present = (meal.attending_usthad_ids || []).includes(u.id);
                      return (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() => toggleUsthadInMeal(meal, u.id)}
                          className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition ${
                            present
                              ? 'bg-teal-700 border-teal-700 text-white'
                              : 'bg-slate-50 border-slate-200 text-slate-500 hover:bg-slate-100'
                          }`}
                        >
                          {u.name}
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* HOME MODE: House Location & Directions Card */}
                {meal.source_type === 'home' && (
                  <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-3.5">
                    {family ? (
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex items-center gap-1.5 text-sm font-bold text-emerald-950">
                            <MapPin className="w-4 h-4 text-emerald-700 shrink-0" />
                            <span>{family.house_name}</span>
                            {family.contact_name && (
                              <span className="text-xs font-normal text-emerald-800">({family.contact_name})</span>
                            )}
                          </div>
                          {family.landmark && (
                            <p className="text-xs text-emerald-900 font-medium">Landmark: {family.landmark}</p>
                          )}
                          {family.address && <p className="text-xs text-emerald-700">{family.address}</p>}
                          {!family.landmark && !family.maps_url && family.latitude == null && (
                            <p className="text-xs text-amber-700">No location saved yet — edit this house in Houses tab to add GPS/landmark.</p>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {mapsLink && (
                            <a
                              href={mapsLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                              Open Maps
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => openShareLocation(family)}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-white px-3 py-2 text-xs font-semibold text-emerald-900 hover:bg-emerald-50"
                          >
                            <Share2 className="w-3.5 h-3.5" />
                            Share Pin
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2 text-xs text-amber-800">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        Select a Sponsor House above to view house location & send headcount.
                      </div>
                    )}
                  </div>
                )}

                {/* HOTEL MODE: Multi-Hotel Bills, Payers & Family Notification */}
                {meal.source_type === 'hotel' && (
                  <div className="rounded-xl bg-amber-50/70 border border-amber-200 p-3.5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <Receipt className="w-4 h-4 text-amber-700" />
                          <span className="text-sm font-bold text-amber-950">
                            Hotel Bills — Total {formatCurrency(meal.total_hotel_amount, currency)}
                          </span>
                          {meal.expenses.length > 0 && (
                            <span
                              className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                                allSettled
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : hasUninformedBills
                                  ? 'bg-rose-100 text-rose-800'
                                  : 'bg-amber-200 text-amber-900'
                              }`}
                            >
                              {allSettled
                                ? 'Paid / Settled'
                                : hasUninformedBills
                                ? 'Not Informed Yet'
                                : 'Waiting Family Payment'}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-amber-800 mt-0.5">
                          Add separate rows if Usthads ate at different hotels or paid separately
                        </p>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => setBulkSplitModal({ open: true, meal })}
                          disabled={usthads.length === 0}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-3 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                        >
                          <Users className="w-3.5 h-3.5" />
                          Split by Usthad
                        </button>
                        <button
                          type="button"
                          onClick={() => setExpenseModal({ open: true, meal, expense: null })}
                          disabled={usthads.length === 0}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-white px-3 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-50 disabled:opacity-50"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Add Single Bill
                        </button>
                      </div>
                    </div>

                    {meal.expenses.length === 0 ? (
                      <div className="text-xs text-amber-800 bg-white/70 rounded-xl border border-amber-200/80 p-3">
                        No hotel bills recorded for this meal yet. Tap <strong>Add Hotel Bill</strong> after paying.
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {meal.expenses.map((exp) => (
                          <div
                            key={exp.id}
                            className="bg-white rounded-xl border border-amber-200/80 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2"
                          >
                            <div className="space-y-0.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-bold text-slate-900">{exp.hotel_name}</span>
                                <span className="text-sm font-bold text-amber-700">
                                  {formatCurrency(exp.amount, currency)}
                                </span>
                                <span
                                  className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                                    exp.settlement_status === 'settled'
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : exp.settlement_status === 'partial'
                                      ? 'bg-blue-100 text-blue-800'
                                      : 'bg-slate-100 text-slate-700'
                                  }`}
                                >
                                  {exp.settlement_status === 'settled'
                                    ? 'Settled'
                                    : exp.settlement_status === 'partial'
                                    ? `Partial (${formatCurrency(exp.remaining_due, currency)} due)`
                                    : 'Pending'}
                                </span>
                              </div>
                              <div className="text-xs text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                                <span>
                                  Paid by: <strong className="text-slate-800">{exp.paid_by_name}</strong>
                                </span>
                                <span>Covered: {exp.covered_count} Usthad(s)</span>
                                {exp.family_informed ? (
                                  <span className="text-emerald-700 font-medium inline-flex items-center gap-0.5">
                                    <CheckCircle2 className="w-3 h-3" /> Informed
                                  </span>
                                ) : (
                                  <span className="text-rose-600 font-medium inline-flex items-center gap-0.5">
                                    <Clock className="w-3 h-3" /> Not informed
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setExpenseModal({ open: true, meal, expense: exp })}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                                title="Edit bill"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteExpense(exp.id)}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"
                                title="Delete bill"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}

                        {/* Action Bar: Inform Family + Record Payment */}
                        <div className="flex flex-wrap gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => openInformHotelBill(meal, family)}
                            className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition ${
                              hasUninformedBills
                                ? 'bg-rose-600 text-white hover:bg-rose-700'
                                : 'bg-white border border-amber-300 text-amber-900 hover:bg-amber-50'
                            }`}
                          >
                            <Bell className="w-3.5 h-3.5" />
                            {hasUninformedBills ? 'Inform Family of Bill (WhatsApp)' : 'Resend Bill on WhatsApp'}
                          </button>

                          {family && family.pending_balance > 0 && (
                            <button
                              type="button"
                              onClick={() => setPaymentModal({ open: true, family })}
                              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                            >
                              <Wallet className="w-3.5 h-3.5" />
                              Record Payment Received
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Modals */}
      <HotelExpenseModal
        open={expenseModal.open}
        onClose={() => setExpenseModal({ open: false, meal: null, expense: null })}
        onSave={handleSaveExpense}
        usthads={usthads}
        savedHotels={savedHotels}
        initialExpense={expenseModal.expense}
        mealDate={selectedDate}
        mealSlot={expenseModal.meal?.meal_slot}
        familyId={expenseModal.meal?.family_id}
        attendingIds={expenseModal.meal?.attending_usthad_ids}
        currency={currency}
      />

      <MessageShareModal
        open={shareModal.open}
        onClose={() => setShareModal({ ...shareModal, open: false })}
        title={shareModal.title}
        phone={shareModal.phone}
        initialText={shareModal.text}
        onConfirmSent={shareModal.onConfirm}
        confirmLabel={shareModal.label}
      />

      <BulkHotelSplitModal
        open={bulkSplitModal.open}
        onClose={() => setBulkSplitModal({ open: false, meal: null })}
        onSave={async (payload) => {
          await api.createBulkHotelExpenses(payload);
          await onRefresh();
        }}
        usthads={usthads}
        savedHotels={savedHotels}
        mealDate={selectedDate}
        mealSlot={bulkSplitModal.meal?.meal_slot}
        familyId={bulkSplitModal.meal?.family_id}
        attendingIds={bulkSplitModal.meal?.attending_usthad_ids}
        currency={currency}
      />

      <PaymentModal
        open={paymentModal.open}
        onClose={() => setPaymentModal({ open: false, family: null })}
        onSave={async (payload) => {
          await api.createReimbursement(payload);
          await onRefresh();
        }}
        family={paymentModal.family}
        usthads={usthads}
        families={families}
        secretary={ledger.secretary}
        currency={currency}
      />

      <SwapMealDateModal
        open={swapModal.open}
        onClose={() => setSwapModal({ open: false, meal: null })}
        onSave={async (payload) => {
          await api.swapMeals(payload);
          await onRefresh();
        }}
        meal={swapModal.meal}
        mealDate={selectedDate}
        families={families}
      />
    </div>
  );
}
