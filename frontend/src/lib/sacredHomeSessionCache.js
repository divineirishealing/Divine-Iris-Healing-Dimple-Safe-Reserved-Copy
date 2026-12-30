/** Client-side Sacred Home caches — instant paint on refresh, then background revalidate. */

const HOME_TTL_MS = 10 * 60 * 1000;
const QUOTE_TTL_MS = 8 * 60 * 1000;

function homeKey(email) {
  const e = String(email || '').trim().toLowerCase();
  return e ? `dih-student-home-v1:${e}` : '';
}

export function readStudentHomeCache(email) {
  const key = homeKey(email);
  if (!key || typeof sessionStorage === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const { savedAt, data } = JSON.parse(raw);
    if (!data || Date.now() - (savedAt || 0) > HOME_TTL_MS) return null;
    return data;
  } catch {
    return null;
  }
}

export function writeStudentHomeCache(email, data) {
  const key = homeKey(email);
  if (!key || !data || typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), data }));
  } catch {
    /* quota / private mode */
  }
}

function quoteStoreKey(email, currency) {
  const e = String(email || '').trim().toLowerCase();
  const c = String(currency || 'aed').toLowerCase();
  return e ? `dih-dashboard-quotes-v1:${e}:${c}` : '';
}

/** @returns {Record<string, { savedAt: number, data: object }>} */
function readQuoteStore(email, currency) {
  const key = quoteStoreKey(email, currency);
  if (!key || typeof sessionStorage === 'undefined') return {};
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function hydrateDashboardQuotesFromCache(email, currency, programRequestKeys) {
  const store = readQuoteStore(email, currency);
  const out = {};
  const now = Date.now();
  for (const { programId, requestKey } of programRequestKeys) {
    const row = store[requestKey];
    if (!row?.data || now - (row.savedAt || 0) > QUOTE_TTL_MS) continue;
    out[programId] = row.data;
  }
  return out;
}

export function writeDashboardQuoteCache(email, currency, requestKey, data) {
  const key = quoteStoreKey(email, currency);
  if (!key || !requestKey || !data || typeof sessionStorage === 'undefined') return;
  try {
    const store = readQuoteStore(email, currency);
    store[requestKey] = { savedAt: Date.now(), data };
    const keys = Object.keys(store);
    if (keys.length > 80) {
      keys
        .sort((a, b) => (store[a]?.savedAt || 0) - (store[b]?.savedAt || 0))
        .slice(0, keys.length - 80)
        .forEach((k) => delete store[k]);
    }
    sessionStorage.setItem(key, JSON.stringify(store));
  } catch {
    /* ignore */
  }
}

export function buildDashboardQuoteRequestKey(programId, tierIndex, familyIds, bookerJoins) {
  const ids = (familyIds || []).map(String).filter(Boolean).sort().join(':');
  const ti = tierIndex == null ? 'x' : String(tierIndex);
  const bj = bookerJoins ? '1' : '0';
  return `${programId}|${ti}|${ids}|${bj}`;
}