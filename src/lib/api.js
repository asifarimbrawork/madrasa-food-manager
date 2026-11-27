import { offlineStore } from './offlineStore';
import { isSupabaseConfigured } from './supabaseClient';
import { supabaseStore } from './supabaseStore';

const SERVER_URL_KEY = 'madrasa_custom_server_url';

let cachedMode = null; // 'supabase' | 'server' | 'offline'
let supabaseStatus = isSupabaseConfigured() ? 'checking' : 'unconfigured';

export function getCustomServerUrl() {
  return localStorage.getItem(SERVER_URL_KEY) || '';
}

export function setCustomServerUrl(url) {
  const cleaned = String(url || '').trim().replace(/\/+$/, '');
  if (cleaned) {
    localStorage.setItem(SERVER_URL_KEY, cleaned);
  } else {
    localStorage.removeItem(SERVER_URL_KEY);
  }
  cachedMode = null;
}

export function resetConnectionModeCache() {
  cachedMode = null;
}

export function getActiveMode() {
  return cachedMode || 'offline';
}

export function getSupabaseStatus() {
  return supabaseStatus;
}

function isNativeCapacitor() {
  return Boolean(typeof window !== 'undefined' && window.Capacitor && window.Capacitor.isNativePlatform?.());
}

async function resolveMode() {
  if (cachedMode) return cachedMode;
  const customUrl = getCustomServerUrl();

  // 1. Explicit custom Node server URL takes priority if set
  if (customUrl) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1800);
      const res = await fetch(`${customUrl}/api/health`, { signal: controller.signal });
      clearTimeout(timer);
      if (res.ok) {
        cachedMode = 'server';
        return cachedMode;
      }
    } catch {
      // Fall through to Supabase or offline
    }
  }

  // 2. Supabase Cloud Database (works across Web, Vercel, PWA, and Android APK!)
  if (isSupabaseConfigured()) {
    try {
      const check = await supabaseStore.checkConnection();
      supabaseStatus = check.status;
      if (check.status === 'connected') {
        cachedMode = 'supabase';
        return cachedMode;
      }
    } catch {
      supabaseStatus = 'unreachable';
    }
  }

  // 3. Local Express/SQLite server when running via localhost/LAN
  if (!isNativeCapacitor() && !customUrl) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1200);
      const res = await fetch('/api/health', { signal: controller.signal });
      clearTimeout(timer);
      if (res.ok) {
        cachedMode = 'server';
        return cachedMode;
      }
    } catch {
      // Fallback to offline device storage
    }
  }

  cachedMode = 'offline';
  return cachedMode;
}

async function serverRequest(path, options = {}) {
  const base = getCustomServerUrl();
  const res = await fetch(`${base}${path}`, {
    headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

async function call(supabaseFn, serverFn, offlineFn) {
  const mode = await resolveMode();
  if (mode === 'supabase') return supabaseFn();
  if (mode === 'server') return serverFn();
  return offlineFn();
}

export const api = {
  getBootstrap: (date) =>
    call(
      () => supabaseStore.getBootstrap(date),
      () => serverRequest(`/api/bootstrap?date=${encodeURIComponent(date)}`),
      () => offlineStore.getBootstrap(date)
    ),
  updateSettings: (payload) =>
    call(
      () => supabaseStore.updateSettings(payload),
      () => serverRequest('/api/settings', { method: 'PUT', body: payload }),
      () => offlineStore.updateSettings(payload)
    ),

  createUsthad: (payload) =>
    call(
      () => supabaseStore.createUsthad(payload),
      () => serverRequest('/api/usthads', { method: 'POST', body: payload }),
      () => offlineStore.createUsthad(payload)
    ),
  updateUsthad: (id, payload) =>
    call(
      () => supabaseStore.updateUsthad(id, payload),
      () => serverRequest(`/api/usthads/${id}`, { method: 'PUT', body: payload }),
      () => offlineStore.updateUsthad(id, payload)
    ),
  deleteUsthad: (id) =>
    call(
      () => supabaseStore.deleteUsthad(id),
      () => serverRequest(`/api/usthads/${id}`, { method: 'DELETE' }),
      () => offlineStore.deleteUsthad(id)
    ),

  createFamily: (payload) =>
    call(
      () => supabaseStore.createFamily(payload),
      () => serverRequest('/api/families', { method: 'POST', body: payload }),
      () => offlineStore.createFamily(payload)
    ),
  updateFamily: (id, payload) =>
    call(
      () => supabaseStore.updateFamily(id, payload),
      () => serverRequest(`/api/families/${id}`, { method: 'PUT', body: payload }),
      () => offlineStore.updateFamily(id, payload)
    ),
  deleteFamily: (id) =>
    call(
      () => supabaseStore.deleteFamily(id),
      () => serverRequest(`/api/families/${id}`, { method: 'DELETE' }),
      () => offlineStore.deleteFamily(id)
    ),

  createSavedHotel: (payload) =>
    call(
      () => supabaseStore.createSavedHotel(payload),
      () => serverRequest('/api/saved-hotels', { method: 'POST', body: payload }),
      () => offlineStore.createSavedHotel(payload)
    ),
  deleteSavedHotel: (id) =>
    call(
      () => supabaseStore.deleteSavedHotel(id),
      () => serverRequest(`/api/saved-hotels/${id}`, { method: 'DELETE' }),
      () => offlineStore.deleteSavedHotel(id)
    ),

  updateWeeklySchedule: (payload) =>
    call(
      () => supabaseStore.updateWeeklySchedule(payload),
      () => serverRequest('/api/weekly-schedule', { method: 'PUT', body: payload }),
      () => offlineStore.updateWeeklySchedule(payload)
    ),

  upsertMeal: (payload) =>
    call(
      () => supabaseStore.upsertMeal(payload),
      () => serverRequest('/api/meals', { method: 'PUT', body: payload }),
      () => offlineStore.upsertMeal(payload)
    ),
  swapMeals: (payload) =>
    call(
      () => supabaseStore.swapMeals(payload),
      () => serverRequest('/api/meals/swap', { method: 'POST', body: payload }),
      () => offlineStore.swapMeals(payload)
    ),
  notifyMealCount: (date, slot, payload) =>
    call(
      () => supabaseStore.notifyMealCount(date, slot, payload),
      () => serverRequest(`/api/meals/${date}/${slot}/notify-count`, { method: 'POST', body: payload }),
      () => offlineStore.notifyMealCount(date, slot, payload)
    ),

  createHotelExpense: (payload) =>
    call(
      () => supabaseStore.createHotelExpense(payload),
      () => serverRequest('/api/hotel-expenses', { method: 'POST', body: payload }),
      () => offlineStore.createHotelExpense(payload)
    ),
  createBulkHotelExpenses: (payload) =>
    call(
      () => supabaseStore.createBulkHotelExpenses(payload),
      () => serverRequest('/api/hotel-expenses/bulk', { method: 'POST', body: payload }),
      () => offlineStore.createBulkHotelExpenses(payload)
    ),
  updateHotelExpense: (id, payload) =>
    call(
      () => supabaseStore.updateHotelExpense(id, payload),
      () => serverRequest(`/api/hotel-expenses/${id}`, { method: 'PUT', body: payload }),
      () => offlineStore.updateHotelExpense(id, payload)
    ),
  markExpenseInformed: (id) =>
    call(
      () => supabaseStore.markExpenseInformed(id),
      () => serverRequest(`/api/hotel-expenses/${id}/mark-informed`, { method: 'POST' }),
      () => offlineStore.markExpenseInformed(id)
    ),
  markMealInformed: (mealId) =>
    call(
      () => supabaseStore.markMealInformed(mealId),
      () => serverRequest(`/api/meals/${mealId}/mark-all-informed`, { method: 'POST' }),
      () => offlineStore.markMealInformed(mealId)
    ),
  deleteHotelExpense: (id) =>
    call(
      () => supabaseStore.deleteHotelExpense(id),
      () => serverRequest(`/api/hotel-expenses/${id}`, { method: 'DELETE' }),
      () => offlineStore.deleteHotelExpense(id)
    ),

  createReimbursement: (payload) =>
    call(
      () => supabaseStore.createReimbursement(payload),
      () => serverRequest('/api/reimbursements', { method: 'POST', body: payload }),
      () => offlineStore.createReimbursement(payload)
    ),
  deleteReimbursement: (id) =>
    call(
      () => supabaseStore.deleteReimbursement(id),
      () => serverRequest(`/api/reimbursements/${id}`, { method: 'DELETE' }),
      () => offlineStore.deleteReimbursement(id)
    ),

  createUsthadTransfer: (payload) =>
    call(
      () => supabaseStore.createUsthadTransfer(payload),
      () => serverRequest('/api/usthad-transfers', { method: 'POST', body: payload }),
      () => offlineStore.createUsthadTransfer(payload)
    ),
  distributeFromSecretary: (payload) =>
    call(
      () => supabaseStore.distributeFromSecretary(payload),
      () => serverRequest('/api/secretary-distribute', { method: 'POST', body: payload }),
      () => offlineStore.distributeFromSecretary(payload)
    ),
  deleteUsthadTransfer: (id) =>
    call(
      () => supabaseStore.deleteUsthadTransfer(id),
      () => serverRequest(`/api/usthad-transfers/${id}`, { method: 'DELETE' }),
      () => offlineStore.deleteUsthadTransfer(id)
    ),

  seedDemo: (today) =>
    call(
      () => supabaseStore.seedDemo(today),
      () => serverRequest('/api/demo/seed', { method: 'POST', body: { today } }),
      () => offlineStore.seedDemo(today)
    ),
  resetDemo: () =>
    call(
      () => supabaseStore.resetDemo(),
      () => serverRequest('/api/demo/reset', { method: 'POST' }),
      () => offlineStore.resetDemo()
    ),

  exportBackup: () =>
    call(
      () => supabaseStore.exportBackup(),
      () => serverRequest('/api/export'),
      () => offlineStore.exportBackup()
    ),
  importBackup: (jsonObj) =>
    call(
      () => supabaseStore.importBackup(jsonObj),
      () => serverRequest('/api/import', { method: 'POST', body: jsonObj }),
      () => offlineStore.importBackup(jsonObj)
    ),
};
