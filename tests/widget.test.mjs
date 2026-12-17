// The phone widget's numbers: totals only, partner sales by the same rules as Home.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { widgetNumbers } from '../public/js/lib.js';

describe('widgetNumbers', () => {
  const partners = [{ id: 'k', name: 'Klettur', affiliate_code: 'KLT' }];
  const sale = (booking_date, affiliate_code, eur, extra = {}) => ({ booking_date, affiliate_code, amount_eur: eur, amount_isk: eur * 140, is_cancelled: false, brand: 'car', ...extra });
  const sales = [
    sale('2026-12-16', 'Hotel Klettur', 260),
    sale('2026-12-10', 'KLT', 100),
    sale('2026-12-01', '', 500),
    sale('2026-12-02', 'KLT', 999, { is_cancelled: true }),
    sale('2026-10-01', 'KLT', 50),
  ];
  const n = widgetNumbers(sales, partners, [], '2026-12-17');
  it('sums partner and all sales in the last 30 days', () => {
    assert.deepEqual(n.partner30, { eur: 360, isk: 50400, bookings: 2 });
    assert.deepEqual(n.all30, { eur: 860, isk: 120400, bookings: 3 });
  });
  it('gives 12 weeks of partner revenue, older ones included', () => {
    assert.equal(n.weeks.length, 12);
    assert.equal(n.weeks.reduce((a, w) => a + w.eur, 0), 410);
  });
  it('names no hotel, code or booking', () => {
    const text = JSON.stringify(n);
    for (const word of ['Klettur', 'KLT', 'booking_ref', 'customer']) assert.ok(!text.includes(word), word);
  });
});
