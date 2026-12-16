// /api/partnerships (Marketing edit access) — companies we exchange codes, commission and ads with
// (replaces the "PARTNERSHIPS - FYRIRTÆKI" workbook).
//   POST   { id?, name, status, category, …, years, invoices }   create / update (only fields sent)
//            years:    { "2026": { commission, ad (ISK), ad_paid (date), reminder, confirmation, sign, tv, brochure, web,
//                                payments: [{ amount, paid (date), note }] } }   commission, often paid in parts
//            invoices: [{ month: "2026-12", amount, note, sent, paid (date) }]   ad invoices
//   POST   { import: [rows] }   from the workbook (parsePartnershipBook in public/js/partnerships.js);
//          adds new companies and fills empty fields, never overwrites what's in the CRM (except last
//          year's commission counted in this year: it moves to its own year, see mergeYears)
//   DELETE ?id=…

import { authorize, bad, int, isDate, json, now, oneOf, parseJson, readJson, str, uuid } from '../_lib/db.js';
import { mergeYears } from '../_lib/partnerships.js';

const STATUSES = ['active', 'talks', 'contacted', 'idea', 'ending', 'staff', 'declined'];
const CATEGORIES = ['baths', 'boats', 'adventure', 'tours', 'shows', 'food', 'other'];
const STEPS = ['reminder', 'confirmation', 'sign', 'tv', 'brochure', 'web'];
const MAX_ISK = 1_000_000_000;

function cleanYears(v) {
  const out = {};
  for (const [year, y] of Object.entries(v && typeof v === 'object' ? v : {}).slice(0, 30)) {
    if (!/^20\d{2}$/.test(year) || !y || typeof y !== 'object') continue;
    const row = {};
    for (const k of ['commission', 'ad']) if (int(y[k], 0, MAX_ISK)) row[k] = int(y[k], 0, MAX_ISK);
    for (const k of ['commission_paid', 'ad_paid']) if (isDate(y[k])) row[k] = y[k];
    const payments = (Array.isArray(y.payments) ? y.payments : [])
      .slice(0, 50)
      .map((x) => ({ amount: int(x?.amount, 0, MAX_ISK), paid: isDate(x?.paid) ? x.paid : null, note: str(x?.note, 300) }))
      .filter((x) => x.amount);
    if (payments.length) {
      row.payments = payments;
      row.commission = Math.max(row.commission ?? 0, payments.reduce((n, x) => n + x.amount, 0));
      delete row.commission_paid; // the single date from before payments could be split
    }
    for (const k of STEPS) if (y[k]) row[k] = true;
    if (Object.keys(row).length) out[year] = row;
  }
  return Object.keys(out).length ? JSON.stringify(out) : null;
}

function cleanInvoices(v) {
  const list = (Array.isArray(v) ? v : [])
    .filter((i) => /^20\d{2}-(0[1-9]|1[0-2])$/.test(i?.month))
    .slice(0, 200)
    .map((i) => ({ month: i.month, amount: int(i.amount, 0, MAX_ISK), note: str(i.note, 300), sent: !!i.sent || isDate(i.paid), paid: isDate(i.paid) ? i.paid : null }))
    .sort((a, b) => a.month.localeCompare(b.month));
  return list.length ? JSON.stringify(list) : null;
}

const FIELDS = {
  name: (v) => str(v, 200),
  status: (v) => oneOf(v, STATUSES, 'idea'),
  category: (v) => oneOf(v, CATEGORIES, null),
  offer: (v) => str(v, 300),
  email: (v) => str(v, 500),
  website: (v) => str(v, 1000),
  commission: (v) => str(v, 100),
  discount: (v) => str(v, 100),
  code: (v) => str(v, 100),
  code_status: (v) => str(v, 200),
  landing_page: (v) => str(v, 1000),
  invoicing: (v) => str(v, 200),
  company_id: (v) => str(v, 20),
  billing_email: (v) => str(v, 300),
  payment_note: (v) => str(v, 2000),
  staff_discount: (v) => str(v, 100),
  staff_code: (v) => str(v, 200),
  staff_info: (v) => str(v, 4000),
  staff_request: (v) => str(v, 200),
  comment: (v) => str(v, 5000),
  years: cleanYears,
  invoices: cleanInvoices,
};

const save = (db, row) => {
  const cols = Object.keys(row);
  return db
    .prepare(
      `INSERT INTO partnerships (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})
       ON CONFLICT(id) DO UPDATE SET ${cols.filter((c) => c !== 'id').map((c) => `${c} = excluded.${c}`).join(', ')}`
    )
    .bind(...cols.map((c) => row[c] ?? null));
};

export async function onRequestPost({ request, env }) {
  const auth = await authorize(request, env, { write: true, section: 'marketing' });
  if (auth instanceof Response) return auth;
  const b = await readJson(request);
  if (!b || typeof b !== 'object') return bad('Invalid request');
  const db = env.DB;

  if (Array.isArray(b.import)) {
    if (b.import.length > 500) return bad('Send at most 500 rows at a time');
    const { results } = await db.prepare('SELECT * FROM partnerships').all();
    const byKey = new Map(results.filter((r) => r.import_key).map((r) => [r.import_key, r]));
    const byName = new Map(results.map((r) => [r.name.toLowerCase(), r]));
    const changed = new Map();
    const check = []; // companies whose two years need a look by hand
    let added = 0;
    for (const item of b.import) {
      const key = str(item?.import_key, 200);
      const name = str(item?.name, 200);
      if (!key || !name) continue;
      const old = byKey.get(key) ?? byName.get(name.toLowerCase());
      const row = old ? { ...old, import_key: old.import_key ?? key } : { id: uuid(), import_key: key, created_at: now(), updated_at: now() };
      for (const [k, clean] of Object.entries(FIELDS)) {
        if (!old) row[k] = clean(item[k]);
        else if (k === 'years') {
          const r = mergeYears(parseJson(old.years, {}), item.years, item.moved);
          row.years = cleanYears(r.years);
          if (r.check) check.push(old.name);
        }
        else if (!old[k]) row[k] = clean(item[k]);
      }
      if (old && Object.keys(row).every((k) => (row[k] ?? null) === (old[k] ?? null))) continue;
      if (old) row.updated_at = now();
      else added++;
      byKey.set(key, row);
      changed.set(row.id, row);
    }
    const rows = [...changed.values()];
    for (let i = 0; i < rows.length; i += 50) await db.batch(rows.slice(i, i + 50).map((r) => save(db, r)));
    return json({ added, updated: rows.length - added, check });
  }

  const existing = b.id ? await db.prepare('SELECT * FROM partnerships WHERE id = ?').bind(b.id).first() : null;
  if (b.id && !existing) return bad('Partnership not found', 404);
  const row = existing ? { ...existing } : { id: uuid(), status: 'idea', created_at: now() };
  for (const [key, clean] of Object.entries(FIELDS)) if (key in b) row[key] = clean(b[key]);
  if (!row.name) return bad('Name is required');
  const twin = await db.prepare('SELECT name FROM partnerships WHERE lower(name) = lower(?) AND id != ?').bind(row.name, row.id).first();
  if (twin) return bad(`${twin.name} is already in the list`, 409);
  row.updated_at = now();
  await save(db, row).run();
  return json({ ...row, years: parseJson(row.years, {}), invoices: parseJson(row.invoices, []) });
}

export async function onRequestDelete({ request, env }) {
  const auth = await authorize(request, env, { write: true, section: 'marketing' });
  if (auth instanceof Response) return auth;
  const id = new URL(request.url).searchParams.get('id');
  if (!id) return bad('Missing id');
  await env.DB.prepare('DELETE FROM partnerships WHERE id = ?').bind(id).run();
  return json({ ok: true });
}
