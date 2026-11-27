import { useEffect, useRef, useState } from 'react';
import {
  Download,
  Globe,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
  Users,
  UtensilsCrossed,
} from 'lucide-react';
import { api, getActiveMode, getCustomServerUrl, setCustomServerUrl } from '../lib/api';
import { getTodayLocalStr } from '../lib/format';
import { Modal } from './Modal';

export function SettingsView({ data, onRefresh }) {
  const { settings, ledger, saved_hotels: savedHotels } = data;
  const [madrasaName, setMadrasaName] = useState(settings.madrasa_name || 'Madrasa Food Manager');
  const [currencySymbol, setCurrencySymbol] = useState(settings.currency_symbol || '₹');
  const [secretaryName, setSecretaryName] = useState(settings.food_secretary_name || 'Food Secretary');
  const [secretaryPhone, setSecretaryPhone] = useState(settings.food_secretary_phone || '');
  const [secretaryUpi, setSecretaryUpi] = useState(settings.food_secretary_upi || '');
  const [appPinInput, setAppPinInput] = useState(settings.app_pin || '');
  const [secretaryPinInput, setSecretaryPinInput] = useState(settings.secretary_pin || '');
  const [pinMessage, setPinMessage] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setMadrasaName(settings.madrasa_name || 'Madrasa Food Manager');
    setCurrencySymbol(settings.currency_symbol || '₹');
    setSecretaryName(settings.food_secretary_name || 'Food Secretary');
    setSecretaryPhone(settings.food_secretary_phone || '');
    setSecretaryUpi(settings.food_secretary_upi || '');
    setAppPinInput(settings.app_pin || '');
    setSecretaryPinInput(settings.secretary_pin || '');
  }, [settings]);

  const [serverUrl, setServerUrlInput] = useState(getCustomServerUrl());
  const [syncMessage, setSyncMessage] = useState('');

  const [usthadModal, setUsthadModal] = useState({ open: false, usthad: null });
  const [uName, setUName] = useState('');
  const [uPhone, setUPhone] = useState('');
  const [uUpi, setUUpi] = useState('');

  const [newHotelName, setNewHotelName] = useState('');
  const fileInputRef = useRef(null);

  const openUsthadForm = (usthad = null) => {
    setUName(usthad?.name || '');
    setUPhone(usthad?.phone || '');
    setUUpi(usthad?.upi_id || '');
    setUsthadModal({ open: true, usthad });
  };

  const handleSaveUsthad = async (e) => {
    e.preventDefault();
    if (!uName.trim()) return;
    if (usthadModal.usthad) {
      await api.updateUsthad(usthadModal.usthad.id, {
        name: uName.trim(),
        phone: uPhone.trim(),
        upi_id: uUpi.trim(),
      });
    } else {
      await api.createUsthad({
        name: uName.trim(),
        phone: uPhone.trim(),
        upi_id: uUpi.trim(),
      });
    }
    setUsthadModal({ open: false, usthad: null });
    await onRefresh();
  };

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    await api.updateSettings({
      madrasa_name: madrasaName.trim() || 'Madrasa Food Manager',
      currency_symbol: currencySymbol.trim() || '₹',
      food_secretary_name: secretaryName.trim() || 'Food Secretary',
      food_secretary_phone: secretaryPhone.trim(),
      food_secretary_upi: secretaryUpi.trim(),
    });
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
    await onRefresh();
  };

  const handleAddHotel = async (e) => {
    e.preventDefault();
    if (!newHotelName.trim()) return;
    await api.createSavedHotel({ name: newHotelName.trim() });
    setNewHotelName('');
    await onRefresh();
  };

  const handleDownloadBackup = async () => {
    const backup = await api.exportBackup();
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `madrasa-backup-${getTodayLocalStr()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      await api.importBackup(json);
      setSyncMessage('Backup imported successfully!');
      await onRefresh();
    } catch (err) {
      setSyncMessage(`Import failed: ${err.message}`);
    } finally {
      e.target.value = '';
    }
  };

  const handleSaveServerUrl = async (e) => {
    e.preventDefault();
    setCustomServerUrl(serverUrl);
    setSyncMessage('Checking connection...');
    await onRefresh();
    setSyncMessage(
      getActiveMode() === 'supabase'
        ? 'Connected to Supabase Cloud!'
        : getActiveMode() === 'server'
          ? 'Connected to shared server!'
          : 'Server unreachable — using offline device storage.'
    );
  };

  return (
    <div className="space-y-5">
      {/* Usthads List */}
      <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-teal-700" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">Usthads Roster</h2>
              <p className="text-xs text-slate-500">Manage Usthads for headcount tracking & hotel bill payments</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => openUsthadForm(null)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-800"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Usthad
          </button>
        </div>

        {ledger.usthads.length === 0 ? (
          <p className="text-xs text-slate-500 py-2">No Usthads added yet.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {ledger.usthads.map((u) => (
              <div key={u.id} className="py-2.5 flex items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                    {u.name}
                    {!u.is_active && (
                      <span className="text-[10px] bg-slate-100 text-slate-500 px-2 py-0.5 rounded-full">Inactive</span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500">
                    {[u.phone && `Phone: ${u.phone}`, u.upi_id && `UPI: ${u.upi_id}`].filter(Boolean).join(' • ') ||
                      'No phone/UPI saved'}
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => openUsthadForm(u)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.deleteUsthad(u.id);
                      await onRefresh();
                    }}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Saved Hotels */}
      <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-3">
        <div className="flex items-center gap-2">
          <UtensilsCrossed className="w-4 h-4 text-amber-600" />
          <div>
            <h2 className="text-sm font-bold text-slate-900">Quick-Pick Hotels</h2>
            <p className="text-xs text-slate-500">Frequent hotels appear as 1-tap buttons when entering hotel bills</p>
          </div>
        </div>

        <form onSubmit={handleAddHotel} className="flex gap-2">
          <input
            type="text"
            placeholder="Add hotel name (e.g., Bismillah Hotel)"
            value={newHotelName}
            onChange={(e) => setNewHotelName(e.target.value)}
            className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
          />
          <button
            type="submit"
            className="rounded-xl bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700"
          >
            Add
          </button>
        </form>

        <div className="flex flex-wrap gap-2">
          {savedHotels.map((h) => (
            <span
              key={h.id}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-700"
            >
              {h.name}
              <button
                type="button"
                onClick={async () => {
                  await api.deleteSavedHotel(h.id);
                  await onRefresh();
                }}
                className="text-slate-400 hover:text-red-600"
              >
                ×
              </button>
            </span>
          ))}
        </div>
      </div>

      {/* General & Food Secretary GPay Settings */}
      <form onSubmit={handleSaveSettings} className="rounded-2xl bg-white border border-slate-200 p-4 space-y-3">
        <h2 className="text-sm font-bold text-slate-900">Madrasa & Food Secretary (GPay)</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-600 mb-1">Madrasa Name (used in WhatsApp messages)</label>
            <input
              type="text"
              value={madrasaName}
              onChange={(e) => setMadrasaName(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Currency Symbol</label>
            <input
              type="text"
              value={currencySymbol}
              onChange={(e) => setCurrencySymbol(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
            />
          </div>
        </div>

        <div className="rounded-xl bg-teal-50/70 border border-teal-200 p-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-semibold text-teal-900 mb-1">Food Secretary Name</label>
            <input
              type="text"
              placeholder="e.g., Secretary Rasheed"
              value={secretaryName}
              onChange={(e) => setSecretaryName(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-teal-900 mb-1">Food Secretary GPay / UPI ID</label>
            <input
              type="text"
              placeholder="e.g., secretary@okicici"
              value={secretaryUpi}
              onChange={(e) => setSecretaryUpi(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-teal-900 mb-1">Secretary Phone (optional)</label>
            <input
              type="tel"
              placeholder="e.g., 9847001100"
              value={secretaryPhone}
              onChange={(e) => setSecretaryPhone(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
            />
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="submit"
            className="rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
          >
            Save Settings
          </button>
          {savedNotice && <span className="text-xs font-semibold text-emerald-700">Saved!</span>}
        </div>
      </form>

      {/* Security & PIN Lock */}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const p1 = appPinInput.replace(/\D/g, '');
          const p2 = secretaryPinInput.replace(/\D/g, '');
          if (p1 && (p1.length < 4 || p1.length > 6)) {
            setPinMessage('App PIN must be 4 to 6 digits (or leave blank to disable).');
            return;
          }
          if (p2 && (p2.length < 4 || p2.length > 6)) {
            setPinMessage('Secretary PIN must be 4 to 6 digits (or leave blank to disable).');
            return;
          }
          await api.updateSettings({ app_pin: p1, secretary_pin: p2 });
          if (p1) localStorage.setItem('madrasa_unlocked_pin_sig', p1);
          setPinMessage(p1 || p2 ? 'PIN lock saved & active!' : 'PIN lock disabled.');
          await onRefresh();
        }}
        className="rounded-2xl bg-white border border-slate-200 p-4 space-y-3"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-teal-700" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">Security & PIN Lock</h2>
              <p className="text-xs text-slate-500">
                Protect your public web link so only your Madrasa Usthads & Food Secretary can open it
              </p>
            </div>
          </div>
          <span
            className={`text-[10px] font-semibold px-2.5 py-1 rounded-full shrink-0 ${
              settings.app_pin || settings.secretary_pin
                ? 'bg-emerald-100 text-emerald-800'
                : 'bg-slate-100 text-slate-600'
            }`}
          >
            {settings.app_pin || settings.secretary_pin ? 'Protected' : 'No PIN'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Madrasa App PIN (4–6 digits)
            </label>
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              placeholder="e.g., 1234 (blank = no lock)"
              value={appPinInput}
              onChange={(e) => setAppPinInput(e.target.value.replace(/\D/g, ''))}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm tracking-widest focus:border-teal-600 focus:outline-none"
            />
            <p className="text-[11px] text-slate-400 mt-1">Required when opening the app on any phone</p>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Food Secretary PIN (optional)
            </label>
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              placeholder="Optional — locks Payments & Settings"
              value={secretaryPinInput}
              onChange={(e) => setSecretaryPinInput(e.target.value.replace(/\D/g, ''))}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm tracking-widest focus:border-teal-600 focus:outline-none"
            />
            <p className="text-[11px] text-slate-400 mt-1">Extra lock for Payments & Settings tabs</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="submit"
            className="rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
          >
            Save PIN Lock
          </button>
          {(settings.app_pin || settings.secretary_pin) && (
            <button
              type="button"
              onClick={async () => {
                setAppPinInput('');
                setSecretaryPinInput('');
                await api.updateSettings({ app_pin: '', secretary_pin: '' });
                localStorage.removeItem('madrasa_unlocked_pin_sig');
                setPinMessage('PIN lock removed.');
                await onRefresh();
              }}
              className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Remove PIN
            </button>
          )}
          {pinMessage && <span className="text-xs font-semibold text-teal-800">{pinMessage}</span>}
        </div>
      </form>

      {/* Shared Server Sync (optional for Android / Multi-phone) */}
      <form onSubmit={handleSaveServerUrl} className="rounded-2xl bg-white border border-slate-200 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Globe className="w-4 h-4 text-teal-700" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">Storage Mode & Shared Server (Optional)</h2>
              <p className="text-xs text-slate-500">
                Works 100% offline on your phone by default. Enter a shared server URL if multiple Usthads want live sync.
              </p>
            </div>
          </div>
          <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-slate-100 text-slate-700">
            {getActiveMode() === 'supabase'
              ? 'Supabase Cloud'
              : getActiveMode() === 'server'
                ? 'Server Mode'
                : 'Offline Mode'}
          </span>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="url"
            placeholder="e.g., http://192.168.1.10:3001 (leave blank for offline phone storage)"
            value={serverUrl}
            onChange={(e) => setServerUrlInput(e.target.value)}
            className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
          />
          <button
            type="submit"
            className="rounded-xl bg-slate-800 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-900"
          >
            Apply Mode
          </button>
        </div>
        {syncMessage && <p className="text-xs font-medium text-teal-800">{syncMessage}</p>}
      </form>

      {/* Data Tools */}
      <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-3">
        <h2 className="text-sm font-bold text-slate-900">Backup, Transfer & Demo Tools</h2>
        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={handleDownloadBackup}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Download className="w-3.5 h-3.5" />
            Download Backup (JSON)
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Upload className="w-3.5 h-3.5" />
            Restore Backup (JSON)
          </button>
          <input ref={fileInputRef} type="file" accept=".json,application/json" onChange={handleImportFile} className="hidden" />
          <button
            type="button"
            onClick={async () => {
              await api.seedDemo(getTodayLocalStr());
              await onRefresh();
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2 text-xs font-semibold text-teal-800 hover:bg-teal-100"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Load Demo Data (if empty)
          </button>
          <button
            type="button"
            onClick={async () => {
              if (window.confirm('Clear all Usthads, Houses, Meals, and Payment records?')) {
                await api.resetDemo();
                await onRefresh();
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Clear All Data
          </button>
        </div>
      </div>

      {/* Add/Edit Usthad Modal */}
      <Modal
        open={usthadModal.open}
        onClose={() => setUsthadModal({ open: false, usthad: null })}
        title={usthadModal.usthad ? 'Edit Usthad' : 'Add Usthad'}
      >
        <form onSubmit={handleSaveUsthad} className="space-y-3.5">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Name *</label>
            <input
              type="text"
              required
              placeholder="e.g., Usthad Ahmad"
              value={uName}
              onChange={(e) => setUName(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Phone (optional)</label>
            <input
              type="tel"
              placeholder="e.g., 9847001101"
              value={uPhone}
              onChange={(e) => setUPhone(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">UPI / GPay ID (included in bill notices)</label>
            <input
              type="text"
              placeholder="e.g., ahmad@okicici"
              value={uUpi}
              onChange={(e) => setUUpi(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
            />
          </div>
          <div className="flex gap-2 pt-2">
            <button
              type="button"
              onClick={() => setUsthadModal({ open: false, usthad: null })}
              className="flex-1 rounded-xl border border-slate-200 py-2.5 text-sm font-semibold text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="flex-1 rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white hover:bg-teal-800"
            >
              Save Usthad
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
