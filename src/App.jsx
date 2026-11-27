import { useCallback, useEffect, useState } from 'react';
import { CalendarDays, Download, Home, Lock, Settings, ShieldCheck, Utensils, Wallet } from 'lucide-react';
import { api, getActiveMode, getSupabaseStatus, resetConnectionModeCache } from './lib/api';
import { getTodayLocalStr } from './lib/format';
import { MealsView } from './components/MealsView';
import { PaymentsView } from './components/PaymentsView';
import { FamiliesView } from './components/FamiliesView';
import { ScheduleView } from './components/ScheduleView';
import { SettingsView } from './components/SettingsView';
import { PinLockScreen } from './components/PinLockScreen';

const TABS = [
  { id: 'meals', label: 'Meals', icon: Utensils },
  { id: 'payments', label: 'Payments', icon: Wallet },
  { id: 'families', label: 'Houses', icon: Home },
  { id: 'schedule', label: 'Schedule', icon: CalendarDays },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const APP_UNLOCK_KEY = 'madrasa_unlocked_pin_sig';

export default function App() {
  const [activeTab, setActiveTab] = useState('meals');
  const [selectedDate, setSelectedDate] = useState(getTodayLocalStr);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [installPrompt, setInstallPrompt] = useState(null);
  const [unlockedPinSig, setUnlockedPinSig] = useState(() => localStorage.getItem(APP_UNLOCK_KEY) || '');
  const [secretaryUnlockedPin, setSecretaryUnlockedPin] = useState('');
  const [pendingSecretaryTab, setPendingSecretaryTab] = useState(null);

  useEffect(() => {
    const handler = (e) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const handleInstallPwa = async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  };

  const loadData = useCallback(async () => {
    try {
      setError('');
      const res = await api.getBootstrap(selectedDate);
      setData(res);
    } catch (err) {
      setError(err.message || 'Failed to load data');
    } finally {
      setLoading(false);
    }
  }, [selectedDate]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const pendingBadgeCount = data?.ledger?.totals?.families_with_dues || 0;
  const mode = getActiveMode();
  const supaStatus = getSupabaseStatus();
  const appPin = (data?.settings?.app_pin || '').trim();
  const secretaryPin = (data?.settings?.secretary_pin || '').trim();
  const isAppLocked = Boolean(appPin && unlockedPinSig !== appPin);
  const isSecretaryLocked = Boolean(secretaryPin && secretaryUnlockedPin !== secretaryPin);

  const handleSelectTab = (tabId) => {
    if ((tabId === 'payments' || tabId === 'settings') && isSecretaryLocked) {
      setPendingSecretaryTab(tabId);
      return;
    }
    setActiveTab(tabId);
  };

  if (data && isAppLocked) {
    return (
      <PinLockScreen
        title={data.settings?.madrasa_name || 'Madrasa Food Manager'}
        subtitle="Enter Madrasa PIN to unlock"
        expectedPin={appPin}
        onUnlock={() => {
          localStorage.setItem(APP_UNLOCK_KEY, appPin);
          setUnlockedPinSig(appPin);
        }}
      />
    );
  }

  if (pendingSecretaryTab && isSecretaryLocked) {
    return (
      <PinLockScreen
        title="Food Secretary Access"
        subtitle="Enter Secretary PIN to view Payments & Settings"
        expectedPin={secretaryPin}
        onUnlock={() => {
          setSecretaryUnlockedPin(secretaryPin);
          const target = pendingSecretaryTab;
          setPendingSecretaryTab(null);
          setActiveTab(target);
        }}
        onCancel={() => setPendingSecretaryTab(null)}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-50/80 pb-24 sm:pb-10">
      {/* Top Header */}
      <header className="sticky top-0 z-30 bg-white/90 backdrop-blur-md border-b border-slate-200/80 shadow-[0_1px_12px_rgba(15,23,42,0.04)] pt-[env(safe-area-inset-top)]">
        <div className="max-w-5xl mx-auto px-4 py-2.5 sm:py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <img src="/icon-192.png" alt="App Icon" className="w-9 h-9 rounded-xl shadow-xs ring-1 ring-black/5 shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 sm:gap-2">
                <h1 className="text-sm sm:text-base font-bold text-slate-900 leading-tight truncate">
                  {data?.settings?.madrasa_name || 'Madrasa Food Manager'}
                </h1>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold shrink-0 ${
                    mode === 'supabase'
                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                      : mode === 'server'
                      ? 'bg-teal-50 text-teal-800 border border-teal-200'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {mode === 'supabase' && <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />}
                  {mode === 'supabase' ? 'Supabase Cloud' : mode === 'server' ? 'Server Sync' : 'Offline'}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 truncate">Meals, Headcount, Hotel Bills & House Locations</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {(appPin || secretaryPin) && (
              <button
                type="button"
                onClick={() => {
                  if (appPin) {
                    localStorage.removeItem(APP_UNLOCK_KEY);
                    setUnlockedPinSig('');
                  }
                  setSecretaryUnlockedPin('');
                }}
                className="p-2 rounded-xl border border-slate-200 bg-white text-slate-600 hover:text-teal-800 hover:bg-slate-50"
                title="Lock App"
                aria-label="Lock App"
              >
                <Lock className="w-4 h-4" />
              </button>
            )}
            {installPrompt && (
              <button
                type="button"
                onClick={handleInstallPwa}
                className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 shadow-xs"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden xs:inline sm:inline">Install</span>
              </button>
            )}

            {/* Desktop Navigation */}
            <nav className="hidden sm:flex items-center gap-1 bg-slate-100/90 p-1 rounded-xl">
              {TABS.map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                const locked = (tab.id === 'payments' || tab.id === 'settings') && isSecretaryLocked;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => handleSelectTab(tab.id)}
                    className={`relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                      active ? 'bg-white text-teal-800 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {tab.label}
                    {locked && <ShieldCheck className="w-3 h-3 text-amber-600" />}
                    {tab.id === 'payments' && pendingBadgeCount > 0 && (
                      <span className="ml-0.5 rounded-full bg-amber-500 text-white text-[10px] px-1.5 py-0.2 font-bold">
                        {pendingBadgeCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-5xl mx-auto px-4 py-5">
        {supaStatus === 'needs_schema' && mode !== 'supabase' && (
          <div className="mb-4 rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs sm:text-sm text-amber-900 flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>Supabase setup 1 step left:</strong> Paste <code className="bg-amber-100 px-1 rounded">supabase/schema.sql</code> into your Supabase <strong>SQL Editor → Run</strong>, then tap Retry.
            </span>
            <button
              type="button"
              onClick={() => {
                resetConnectionModeCache();
                loadData();
              }}
              className="rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800"
            >
              Retry Cloud Sync
            </button>
          </div>
        )}
        {error && (
          <div className="mb-4 rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm text-rose-800 flex items-center justify-between">
            <span>{error}</span>
            <button type="button" onClick={loadData} className="font-semibold underline">
              Retry
            </button>
          </div>
        )}

        {loading && !data ? (
          <div className="rounded-2xl bg-white border border-slate-200 p-10 text-center text-sm text-slate-500">
            Loading Madrasa food records...
          </div>
        ) : data ? (
          <>
            {activeTab === 'meals' && (
              <MealsView
                data={data}
                selectedDate={selectedDate}
                setSelectedDate={setSelectedDate}
                onRefresh={loadData}
                onNavigateTab={handleSelectTab}
              />
            )}
            {activeTab === 'payments' && <PaymentsView data={data} onRefresh={loadData} />}
            {activeTab === 'families' && <FamiliesView data={data} onRefresh={loadData} />}
            {activeTab === 'schedule' && <ScheduleView data={data} onRefresh={loadData} />}
            {activeTab === 'settings' && <SettingsView data={data} onRefresh={loadData} />}
          </>
        ) : null}
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="sm:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200/90 shadow-[0_-4px_20px_rgba(15,23,42,0.06)] flex items-center justify-around px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleSelectTab(tab.id)}
              className={`relative flex flex-col items-center justify-center py-1 px-2.5 rounded-2xl text-[11px] font-semibold transition ${
                active ? 'text-teal-800' : 'text-slate-500 active:scale-95'
              }`}
            >
              <div
                className={`px-3 py-1 rounded-full mb-0.5 transition ${
                  active ? 'bg-teal-100/80 text-teal-800' : 'bg-transparent'
                }`}
              >
                <Icon className="w-5 h-5" />
              </div>
              <span>{tab.label}</span>
              {tab.id === 'payments' && pendingBadgeCount > 0 && (
                <span className="absolute top-0.5 right-2 rounded-full bg-amber-500 text-white text-[9px] min-w-[16px] h-4 flex items-center justify-center px-1 font-bold shadow-xs">
                  {pendingBadgeCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </div>
  );
}
