// Session token, API calls, loaded data and the EUR/ISK setting.
import { storage } from './util.js';

// Holds a session token (or, from before accounts existed, the admin password itself).
const TOKEN_KEY = 'go-crm-password';

let token = null;
try {
  token = sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY);
} catch {}

export const hasToken = () => !!token;

export function setToken(value, remember) {
  token = value;
  try {
    localStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(TOKEN_KEY);
    if (value) (remember ? localStorage : sessionStorage).setItem(TOKEN_KEY, value);
  } catch {}
}

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try {
    data = await res.json();
  } catch {}
  if (!res.ok) {
    if (res.status === 401) window.dispatchEvent(new Event('go-crm:logout'));
    throw new ApiError(data?.error || `Request failed (${res.status})`, res.status);
  }
  return data;
}

// Upload a file (multipart) – api() only sends JSON.
export async function uploadFile(path, fields) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  const res = await fetch(path, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(data?.error || `Upload failed (${res.status})`, res.status);
  return data;
}

// Download a protected file as a Blob (links can't carry the login token).
export async function fetchFile(path) {
  const res = await fetch(path, { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) throw new ApiError((await res.json().catch(() => null))?.error || `Download failed (${res.status})`, res.status);
  return res.blob();
}

// ── Loaded data ────────────────────────────────────────────────
export const state = {
  role: null,
  me: null,
  users: [],
  sections: [],
  partners: [],
  contacts: [],
  activities: [],
  activityTypes: [],
  tasks: [],
  posts: [],
  affiliates: [],
  payouts: [],
  notes: [],
  collaborators: [],
  partnerships: [],
  goals: [],
  salesInfo: null,
};

// Can the signed-in person edit? (Everyone except viewers; sections they can't see aren't shown at all.)
export const isAdmin = () => !!state.role && state.role !== 'viewer';
export const can = (section) => (state.sections ?? []).includes(section);
export const isTeamAdmin = () => state.role === 'owner' || state.role === 'admin';
export const userById = (id) => (state.users ?? []).find((u) => u.id === id) ?? null;
// Who a task or post is assigned to. Only an explicit assignment counts – except for tasks from
// before team accounts existed (no creator recorded), which were all the owner's.
export const assigneeId = (t) => {
  if (!t || t.type === 'visit') return null;
  if (t.assignee_id) return t.assignee_id;
  const isOldTask = 'due_date' in t && !t.created_by;
  return isOldTask ? 'owner' : null;
};
export const taskPerson = (t) => userById(assigneeId(t));

export async function login(email, password, remember) {
  token = null;
  const data = await api('/api/auth', { method: 'POST', body: { action: 'login', email, password } });
  setToken(data.token, remember);
  return data.user;
}

export async function logoutSession() {
  try {
    await api('/api/auth', { method: 'POST', body: { action: 'logout' } });
  } catch {}
  setToken(null);
}

export async function loadData() {
  const data = await api('/api/data');
  Object.assign(state, data);
  return state;
}

// Sales are loaded per period and cached until the next import.
// Kept 2 minutes, so bookings imported on another device (or by someone else) show up without a reload.
const salesCache = new Map();
const SALES_TTL = 2 * 60 * 1000;
export async function loadSales(from, to) {
  const key = `${from}|${to}`;
  const hit = salesCache.get(key);
  if (hit && Date.now() - hit.at < SALES_TTL) return hit.request;
  const request = api(`/api/sales?from=${from}&to=${to}`).catch((e) => (salesCache.delete(key), Promise.reject(e)));
  salesCache.set(key, { at: Date.now(), request });
  return request;
}
export const clearSalesCache = () => salesCache.clear();

// ── Currency ───────────────────────────────────────────────────
export const currency = {
  value: storage.get('go-crm-currency') === 'ISK' ? 'ISK' : 'EUR',
  rate: null, // today's EUR→ISK
  rateDate: null,
  set(c) {
    this.value = c;
    storage.set('go-crm-currency', c);
    window.dispatchEvent(new Event('go-crm:currency'));
  },
};

const FX = 'https://api.frankfurter.dev/v1';

export async function loadTodayRate() {
  try {
    const cached = JSON.parse(storage.get('go-crm-eurisk') || 'null');
    if (cached) Object.assign(currency, { rate: cached.rate, rateDate: cached.date });
    if (cached && Date.now() - cached.fetched < 6 * 3600_000) return;
    const res = await fetch(`${FX}/latest?from=EUR&to=ISK`);
    const json = await res.json();
    Object.assign(currency, { rate: json.rates.ISK, rateDate: json.date });
    storage.set('go-crm-eurisk', JSON.stringify({ rate: json.rates.ISK, date: json.date, fetched: Date.now() }));
  } catch {
    // offline – keep cached rate
  }
}

// Daily ECB rates for an import: { 'YYYY-MM-DD': { ISK, USD, … } }. Starts a week early so
// bookings on the first days (weekends) still have an earlier rate.
export async function fetchDailyRates(start, end, currencies) {
  const symbols = [...new Set(['ISK', ...currencies.filter((c) => c !== 'EUR')])].join(',');
  const d = new Date(`${start}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 7);
  const res = await fetch(`${FX}/${d.toISOString().slice(0, 10)}..${end}?from=EUR&to=${symbols}`);
  if (!res.ok) throw new Error(`Exchange rate request failed (${res.status})`);
  return (await res.json()).rates;
}
