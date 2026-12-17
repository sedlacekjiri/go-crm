// /api/widget — the numbers for the phone widget. No password: an iPhone widget can't keep one.
// So it gives only totals (partner revenue and bookings in the last 30 days, all sales, partner
// revenue per week), never a hotel, person, customer or booking. Read only.

import { ensureSchema, json } from '../_lib/db.js';
import { shiftDate, today, widgetNumbers } from '../../public/js/lib.js';

export async function onRequestGet({ env }) {
  if (!env.DB) return json({ error: 'Not available' }, 503);
  await ensureSchema(env.DB);
  const t = today();
  const [sales, partners, affiliates] = await Promise.all([
    env.DB.prepare('SELECT booking_date, brand, amount_eur, amount_isk, affiliate_code, is_cancelled, rental_days FROM sales WHERE booking_date >= ? AND booking_date <= ?')
      .bind(shiftDate(t, -7 * 12), t)
      .all(),
    env.DB.prepare('SELECT id, name, affiliate_code FROM partners').all(),
    env.DB.prepare('SELECT partner_id, code FROM affiliates').all(),
  ]);
  const res = json(widgetNumbers(sales.results.map((s) => ({ ...s, is_cancelled: !!s.is_cancelled })), partners.results, affiliates.results, t));
  res.headers.set('cache-control', 'public, max-age=300');
  return res;
}
