import { useCallback, useEffect, useState } from 'react';
import { CalendarDays, Download, Home, Settings, Utensils, Wallet } from 'lucide-react';
import { api, getActiveMode, getSupabaseStatus, resetConnectionModeCache } from './lib/api';
import { getTodayLocalStr } from './lib/format';
import { MealsView } from './components/MealsView';
import { PaymentsView } from './components/PaymentsView';
import { FamiliesView } from './components/FamiliesView';
import { ScheduleView } from './components/ScheduleView';
import { SettingsView } from './components/SettingsView';

const TABS = [
  { id: 'meals', label: 'Daily Meals', icon: Utensils },
  { id: 'payments', label: 'Payments', icon: Wallet },
  { id: 'families', label: 'Houses', icon: Home },
  { id: 'schedule', label: 'Schedule', icon: CalendarDays },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export default function App() {
  const [activeTab, setActiveTab] = useState('meals');
  const [selectedDate, setSelectedDate] = useState(getTodayLocalStr);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [installPrompt, setInstallPrompt] = useState(null);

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

  return (
    <div className="min-h-screen bg-slate-50 pb-20 sm:pb-8">
      {/* Top Header */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-5xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <img src="/icon-192.png" alt="App Icon" className="w-9 h-9 rounded-xl shadow-xs shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-sm sm:text-base font-bold text-slate-900 leading-tight truncate">
                  {data?.settings?.madrasa_name || 'Madrasa Food Manager'}
                </h1>
                <span
                  className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold shrink-0 ${
                    mode === 'supabase'
                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                      : mode === 'server'
                      ? 'bg-teal-50 text-teal-800'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {mode === 'supabase' ? 'Supabase Cloud' : mode === 'server' ? 'Server Sync' : 'Offline'}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 truncate">Meals, Headcount, Hotel Bills & House Locations</p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {installPrompt && (
              <button
                type="button"
                onClick={handleInstallPwa}
                className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800"
              >
                <Download className="w-3.5 h-3.5" />
                Install App
              </button>
            )}

            {/* Desktop Navigation */}
            <nav className="hidden sm:flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
              {TABS.map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                      active ? 'bg-white text-teal-800 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {tab.label}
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
                onNavigateTab={setActiveTab}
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
      <nav className="sm:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-slate-200 flex items-center justify-around px-1 py-1.5">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`relative flex flex-col items-center justify-center py-1 px-2 rounded-xl text-[11px] font-semibold ${
                active ? 'text-teal-700' : 'text-slate-500'
              }`}
            >
              <Icon className="w-5 h-5 mb-0.5" />
              <span>{tab.label}</span>
              {tab.id === 'payments' && pendingBadgeCount > 0 && (
                <span className="absolute top-0.5 right-1 rounded-full bg-amber-500 text-white text-[9px] min-w-[16px] h-4 flex items-center justify-center px-1 font-bold">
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
