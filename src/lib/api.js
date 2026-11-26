import { offlineStore } from './offlineStore';

const SERVER_URL_KEY = 'madrasa_custom_server_url';

let cachedMode = null; // 'server' | 'offline'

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

export function getActiveMode() {
  return cachedMode || 'offline';
}

function isNativeCapacitor() {
  return Boolean(typeof window !== 'undefined' && window.Capacitor && window.Capacitor.isNativePlatform?.());
}

async function resolveMode() {
  if (cachedMode) return cachedMode;
  const customUrl = getCustomServerUrl();
  // Inside Capacitor APK, stay offline unless user explicitly configured a remote server URL
  if (isNativeCapacitor() && !customUrl) {
    cachedMode = 'offline';
    return cachedMode;
  }

  const base = customUrl || '';
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const res = await fetch(`${base}/api/health`, { signal: controller.signal });
    clearTimeout(timer);
    if (res.ok) {
      cachedMode = 'server';
      return cachedMode;
    }
  } catch {
    // Fallback to offline device storage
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

async function call(serverFn, offlineFn) {
  const mode = await resolveMode();
  if (mode === 'server') {
    try {
      return await serverFn();
    } catch (err) {
      // If network drops mid-session, only fail if it was an HTTP validation error;
      // if fetch itself failed, allow caller to see error or retry
      throw err;
    }
  }
  return offlineFn();
}

export const api = {
  getBootstrap: (date) =>
    call(
      () => serverRequest(`/api/bootstrap?date=${encodeURIComponent(date)}`),
      () => offlineStore.getBootstrap(date)
    ),
  updateSettings: (payload) =>
    call(
      () => serverRequest('/api/settings', { method: 'PUT', body: payload }),
      () => offlineStore.updateSettings(payload)
    ),

  createUsthad: (payload) =>
    call(
      () => serverRequest('/api/usthads', { method: 'POST', body: payload }),
      () => offlineStore.createUsthad(payload)
    ),
  updateUsthad: (id, payload) =>
    call(
      () => serverRequest(`/api/usthads/${id}`, { method: 'PUT', body: payload }),
      () => offlineStore.updateUsthad(id, payload)
    ),
  deleteUsthad: (id) =>
    call(
      () => serverRequest(`/api/usthads/${id}`, { method: 'DELETE' }),
      () => offlineStore.deleteUsthad(id)
    ),

  createFamily: (payload) =>
    call(
      () => serverRequest('/api/families', { method: 'POST', body: payload }),
      () => offlineStore.createFamily(payload)
    ),
  updateFamily: (id, payload) =>
    call(
      () => serverRequest(`/api/families/${id}`, { method: 'PUT', body: payload }),
      () => offlineStore.updateFamily(id, payload)
    ),
  deleteFamily: (id) =>
    call(
      () => serverRequest(`/api/families/${id}`, { method: 'DELETE' }),
      () => offlineStore.deleteFamily(id)
    ),

  createSavedHotel: (payload) =>
    call(
      () => serverRequest('/api/saved-hotels', { method: 'POST', body: payload }),
      () => offlineStore.createSavedHotel(payload)
    ),
  deleteSavedHotel: (id) =>
    call(
      () => serverRequest(`/api/saved-hotels/${id}`, { method: 'DELETE' }),
      () => offlineStore.deleteSavedHotel(id)
    ),

  updateWeeklySchedule: (payload) =>
    call(
      () => serverRequest('/api/weekly-schedule', { method: 'PUT', body: payload }),
      () => offlineStore.updateWeeklySchedule(payload)
    ),

  upsertMeal: (payload) =>
    call(
      () => serverRequest('/api/meals', { method: 'PUT', body: payload }),
      () => offlineStore.upsertMeal(payload)
    ),
  swapMeals: (payload) =>
    call(
      () => serverRequest('/api/meals/swap', { method: 'POST', body: payload }),
      () => offlineStore.swapMeals(payload)
    ),
  notifyMealCount: (date, slot, payload) =>
    call(
      () => serverRequest(`/api/meals/${date}/${slot}/notify-count`, { method: 'POST', body: payload }),
      () => offlineStore.notifyMealCount(date, slot, payload)
    ),

  createHotelExpense: (payload) =>
    call(
      () => serverRequest('/api/hotel-expenses', { method: 'POST', body: payload }),
      () => offlineStore.createHotelExpense(payload)
    ),
  createBulkHotelExpenses: (payload) =>
    call(
      () => serverRequest('/api/hotel-expenses/bulk', { method: 'POST', body: payload }),
      () => offlineStore.createBulkHotelExpenses(payload)
    ),
  updateHotelExpense: (id, payload) =>
    call(
      () => serverRequest(`/api/hotel-expenses/${id}`, { method: 'PUT', body: payload }),
      () => offlineStore.updateHotelExpense(id, payload)
    ),
  markExpenseInformed: (id) =>
    call(
      () => serverRequest(`/api/hotel-expenses/${id}/mark-informed`, { method: 'POST' }),
      () => offlineStore.markExpenseInformed(id)
    ),
  markMealInformed: (mealId) =>
    call(
      () => serverRequest(`/api/meals/${mealId}/mark-all-informed`, { method: 'POST' }),
      () => offlineStore.markMealInformed(mealId)
    ),
  deleteHotelExpense: (id) =>
    call(
      () => serverRequest(`/api/hotel-expenses/${id}`, { method: 'DELETE' }),
      () => offlineStore.deleteHotelExpense(id)
    ),

  createReimbursement: (payload) =>
    call(
      () => serverRequest('/api/reimbursements', { method: 'POST', body: payload }),
      () => offlineStore.createReimbursement(payload)
    ),
  deleteReimbursement: (id) =>
    call(
      () => serverRequest(`/api/reimbursements/${id}`, { method: 'DELETE' }),
      () => offlineStore.deleteReimbursement(id)
    ),

  createUsthadTransfer: (payload) =>
    call(
      () => serverRequest('/api/usthad-transfers', { method: 'POST', body: payload }),
      () => offlineStore.createUsthadTransfer(payload)
    ),
  distributeFromSecretary: (payload) =>
    call(
      () => serverRequest('/api/secretary-distribute', { method: 'POST', body: payload }),
      () => offlineStore.distributeFromSecretary(payload)
    ),
  deleteUsthadTransfer: (id) =>
    call(
      () => serverRequest(`/api/usthad-transfers/${id}`, { method: 'DELETE' }),
      () => offlineStore.deleteUsthadTransfer(id)
    ),

  seedDemo: (today) =>
    call(
      () => serverRequest('/api/demo/seed', { method: 'POST', body: { today } }),
      () => offlineStore.seedDemo(today)
    ),
  resetDemo: () =>
    call(
      () => serverRequest('/api/demo/reset', { method: 'POST' }),
      () => offlineStore.resetDemo()
    ),

  exportBackup: () =>
    call(
      () => serverRequest('/api/export'),
      () => offlineStore.exportBackup()
    ),
  importBackup: (jsonObj) =>
    call(
      () => serverRequest('/api/import', { method: 'POST', body: jsonObj }),
      () => offlineStore.importBackup(jsonObj)
    ),
};
