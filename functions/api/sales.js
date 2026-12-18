// /api/sales — bookings imported from Caren, and sales entered by hand.
//   GET    ?from=YYYY-MM-DD&to=YYYY-MM-DD   bookings in the period (everyone with Sales access)
//   POST   { rows: [...], replace? }        import: insert or update by booking number. `replace`
//                                           { from, to, prefixes } first clears an earlier affiliate
//                                           report import (booking numbers CA-…) for that period.
//                                           The page converts amounts to EUR/ISK before sending.
//   PUT    { sale: {...}, original_ref? }   add one sale by hand, or change one that was added by hand
//   DELETE ?ref=…                           delete a sale that was added by hand
// A Caren import of the same booking number replaces a hand-entered sale (it stops being manual),
// so entering the Caren number by hand never counts a booking twice.

import { authorize, bad, isDate, json, now, readJson, str } from '../_lib/db.js';
import { settleEstimates } from '../../public/js/lib.js';

const COLUMNS =
  'booking_ref, booking_date, pickup_date, return_date, brand, vehicle, rental_days, amount, currency, amount_eur, amount_isk, fx_eur_isk, affiliate_code, status, is_cancelled, customer_country, imported_at';

export async function onRequestGet({ request, env }) {
  const auth = await authorize(request, env, { section: 'sales' });
  if (auth instanceof Response) return auth;
  const url = new URL(request.url);
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  if (!isDate(from) || !isDate(to)) return bad('from and to (YYYY-MM-DD) are required');
  const { results } = await env.DB.prepare(
    `SELECT ${COLUMNS}, entered_by, customer, note FROM sales WHERE booking_date >= ? AND booking_date <= ? ORDER BY booking_date DESC, booking_ref`
  )
    .bind(from, to)
    .all();
  return json(results.map((s) => ({ ...s, is_cancelled: !!s.is_cancelled })));
}

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export async function onRequestPost({ request, env }) {
  const auth = await authorize(request, env, { write: true, section: 'sales' });
  if (auth instanceof Response) return auth;
  const b = await readJson(request);
  if (!b || !Array.isArray(b.rows)) return bad('Invalid request');
  if (b.rows.length > 1000) return bad('Send at most 1000 rows per request');

  const t = now();
  const statements = [];
  // Real bookings replace the affiliate report's estimates for the same hotel and day.
  const { drop, skip } = await estimatesToSettle(env, b.rows);
  for (const r of b.rows) {
    const ref = str(r.booking_ref, 100);
    if (!ref || !isDate(r.booking_date) || skip.has(ref)) continue;
    statements.push(
      env.DB.prepare(
        `INSERT INTO sales (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(booking_ref) DO UPDATE SET ${COLUMNS.split(', ')
           .filter((c) => c !== 'booking_ref')
           .map((c) => `${c} = excluded.${c}`)
           .join(', ')}, entered_by = NULL`
      ).bind(
        ref,
        r.booking_date,
        isDate(r.pickup_date) ? r.pickup_date : null,
        isDate(r.return_date) ? r.return_date : null,
        r.brand === 'car' || r.brand === 'camper' ? r.brand : null,
        str(r.vehicle, 200),
        Number.isFinite(Number(r.rental_days)) && r.rental_days !== null ? Math.round(Number(r.rental_days)) : null,
        num(r.amount),
        str(r.currency, 3) || 'EUR',
        num(r.amount_eur),
        Math.round(num(r.amount_isk)),
        Number.isFinite(Number(r.fx_eur_isk)) ? Number(r.fx_eur_isk) : null,
        str(r.affiliate_code, 100),
        str(r.status, 100),
        r.is_cancelled ? 1 : 0,
        str(r.customer_country, 100),
        t
      )
    );
  }
  // An affiliate report import replaces what an earlier import of the same report made for
  // these affiliates in this period, so a cancelled order disappears instead of staying counted.
  const r = b.replace;
  let cleared = 0;
  if (r) {
    const prefixes = Array.isArray(r.prefixes) ? r.prefixes.filter((p) => typeof p === 'string' && /^CA-[A-Z0-9]{1,40}-$/.test(p)) : [];
    if (!isDate(r.from) || !isDate(r.to) || !prefixes.length || prefixes.length > 500) return bad('Invalid replace');
    cleared = prefixes.length;
    statements.unshift(
      ...prefixes.map((p) =>
        env.DB.prepare('DELETE FROM sales WHERE booking_ref LIKE ? AND booking_date >= ? AND booking_date <= ? AND entered_by IS NULL').bind(`${p}%`, r.from, r.to)
      )
    );
  }
  const imported = statements.length - cleared;
  // After the replace, so an estimate that it would put back stays out too.
  for (const ref of drop) statements.push(env.DB.prepare("DELETE FROM sales WHERE booking_ref = ? AND booking_ref LIKE 'CA-%' AND entered_by IS NULL").bind(ref));
  // D1 batches are transactions; keep them reasonably small.
  for (let i = 0; i < statements.length; i += 100) await env.DB.batch(statements.slice(i, i + 100));
  return json({ imported, skipped: b.rows.length - imported, estimates_replaced: skip.size || drop.size });
}

async function estimatesToSettle(env, rows) {
  const dates = rows.map((r) => r.booking_date).filter(isDate).sort();
  if (!dates.length) return { drop: new Set(), skip: new Set() };
  const [existing, partners, affiliates] = await Promise.all([
    env.DB.prepare('SELECT booking_ref, booking_date, affiliate_code, is_cancelled, entered_by FROM sales WHERE booking_date >= ? AND booking_date <= ?').bind(dates[0], dates.at(-1)).all(),
    env.DB.prepare('SELECT id, name, affiliate_code FROM partners').all(),
    env.DB.prepare('SELECT partner_id, code FROM affiliates').all(),
  ]);
  const incoming = rows.map((r) => ({ booking_ref: str(r.booking_ref, 100), booking_date: r.booking_date, affiliate_code: str(r.affiliate_code, 100), is_cancelled: !!r.is_cancelled }));
  const refs = new Set(incoming.map((r) => r.booking_ref));
  // A row that this import rewrites counts as it is in the import.
  const before = existing.results.filter((s) => !refs.has(s.booking_ref)).map((s) => ({ ...s, is_cancelled: !!s.is_cancelled }));
  const { drop, skip } = settleEstimates(before, incoming, partners.results, affiliates.results);
  return { drop: new Set(drop), skip: new Set(skip) };
}

const CURRENCIES = ['EUR', 'ISK', 'USD', 'GBP'];
const round2 = (n) => Math.round(n * 100) / 100;

// A new booking number for a sale without one: M-YYMMDD-XXXX.
const manualRef = (date) =>
  `M-${date.slice(2).replace(/-/g, '')}-${[...crypto.getRandomValues(new Uint8Array(4))].map((b) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('')}`;

// Checks one hand-entered sale. Returns the row to store, or an error message.
export function cleanManualSale(b) {
  if (!b || typeof b !== 'object') return 'Invalid request';
  if (!isDate(b.booking_date)) return 'Booking date is required';
  if (b.booking_date > new Date().toISOString().slice(0, 10)) return 'The booking date can’t be in the future';
  if (b.brand !== 'car' && b.brand !== 'camper') return 'Choose Go Car Rentals or Go Campers';
  const amount = Number(b.amount);
  if (!Number.isFinite(amount) || amount <= 0) return 'Enter the amount';
  const currency = CURRENCIES.includes(b.currency) ? b.currency : null;
  if (!currency) return 'Unknown currency';
  const eur = Number(b.amount_eur), isk = Number(b.amount_isk), fx = Number(b.fx_eur_isk);
  if (!(eur > 0) || !(isk > 0) || !(fx > 0)) return 'The amount could not be converted – try again';
  const pickup = isDate(b.pickup_date) ? b.pickup_date : null;
  const ret = isDate(b.return_date) ? b.return_date : null;
  if (pickup && ret && ret < pickup) return 'Return is before pickup';
  const days = pickup && ret ? Math.max(1, Math.round((Date.parse(ret) - Date.parse(pickup)) / 86400000)) : null;
  return {
    booking_ref: str(b.booking_ref, 100),
    booking_date: b.booking_date,
    pickup_date: pickup,
    return_date: ret,
    brand: b.brand,
    vehicle: str(b.vehicle, 200),
    rental_days: days,
    amount: round2(amount),
    currency,
    amount_eur: round2(eur),
    amount_isk: Math.round(isk),
    fx_eur_isk: fx,
    affiliate_code: str(b.affiliate_code, 100),
    status: b.is_cancelled ? 'Cancelled' : 'Confirmed',
    is_cancelled: b.is_cancelled ? 1 : 0,
    customer_country: str(b.customer_country, 100),
    customer: str(b.customer, 200),
    note: str(b.note, 2000),
  };
}

const MANUAL = [...COLUMNS.split(', '), 'entered_by', 'customer', 'note'];

export async function onRequestPut({ request, env }) {
  const auth = await authorize(request, env, { write: true, section: 'sales' });
  if (auth instanceof Response) return auth;
  const b = await readJson(request);
  const sale = cleanManualSale(b?.sale);
  if (typeof sale === 'string') return bad(sale);
  const original = str(b.original_ref, 100);
  if (original) {
    const old = await env.DB.prepare('SELECT entered_by FROM sales WHERE booking_ref = ?').bind(original).first();
    if (!old) return bad('This sale no longer exists', 404);
    if (!old.entered_by) return bad('Sales imported from Caren can’t be changed here', 403);
  }
  sale.booking_ref ||= original || manualRef(sale.booking_date);
  if (sale.booking_ref !== original) {
    const taken = await env.DB.prepare('SELECT entered_by FROM sales WHERE booking_ref = ?').bind(sale.booking_ref).first();
    if (taken) return bad(taken.entered_by ? `Booking ${sale.booking_ref} is already in the CRM` : `Booking ${sale.booking_ref} is already imported from Caren`, 409);
  }
  const row = { ...sale, entered_by: auth.user.id, imported_at: now() };
  if (original) {
    await env.DB.prepare(`UPDATE sales SET ${MANUAL.map((c) => `${c} = ?`).join(', ')} WHERE booking_ref = ? AND entered_by IS NOT NULL`)
      .bind(...MANUAL.map((c) => row[c]), original)
      .run();
  } else {
    await env.DB.prepare(`INSERT INTO sales (${MANUAL.join(', ')}) VALUES (${MANUAL.map(() => '?').join(', ')})`)
      .bind(...MANUAL.map((c) => row[c]))
      .run();
  }
  // A real booking entered by hand replaces the affiliate report's estimates for that hotel and day.
  const { drop } = await estimatesToSettle(env, [row]);
  if (drop.size) await env.DB.batch([...drop].map((ref) => env.DB.prepare("DELETE FROM sales WHERE booking_ref = ? AND booking_ref LIKE 'CA-%' AND entered_by IS NULL").bind(ref)));
  return json({ ...row, estimates_replaced: drop.size });
}

export async function onRequestDelete({ request, env }) {
  const auth = await authorize(request, env, { write: true, section: 'sales' });
  if (auth instanceof Response) return auth;
  const ref = str(new URL(request.url).searchParams.get('ref'), 100);
  if (!ref) return bad('ref is required');
  const { meta } = await env.DB.prepare('DELETE FROM sales WHERE booking_ref = ? AND entered_by IS NOT NULL').bind(ref).run();
  if (!meta.changes) return bad('Only sales added by hand can be deleted', 403);
  return json({ deleted: ref });
}
