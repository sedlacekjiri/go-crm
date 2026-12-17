// Caren's affiliate report (Reports → Affiliates): totals per affiliate and day become sales.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isAffiliateReport, parseAffiliateReport, reportKey } from '../public/js/lib.js';

const HEAD = ['Affiliate', 'Date', 'All Order', 'Total Days', 'Avg Days', 'Order EUR', 'Days EUR', 'Avg Days EUR', 'Amount EUR', 'Average EUR', 'Order ISK', 'Days ISK', 'Avg Days ISK', 'Amount ISK', 'Average ISK'];
const row = (values) => Object.fromEntries(HEAD.map((h, i) => [h, values[i] ?? '0']));
const day = [
  row(['Hotel Klettur', '15.12.2026']),
  row(['Hotel Klettur', '16.12.2026', '1', '2', '2', '1', '2', '2', '260', '260']),
  row(['Hotel Lotus', '6.12.2026', '1', '6', '6', '0', '0', '0', '0', '0', '1', '6', '6', '73399', '73399']),
  row(['Hotel Lotus', '7.12.2026', '3', '10', '3,33', '3', '10', '3,33', '1000', '333,33']),
  row(['Hotel Lotus', '31.12.2026']),
];

describe('affiliate report', () => {
  it('is recognised by its columns, and the totals-only report is not', () => {
    assert.ok(isAffiliateReport(HEAD));
    assert.ok(!isAffiliateReport(HEAD.slice(1)));
    assert.ok(!isAffiliateReport(['Booking number', 'Date', 'Total']));
  });
  it('makes one sale per order, in its own currency, on that day', () => {
    const { sales, errors, from, to, prefixes } = parseAffiliateReport(day, { brand: 'camper', codeFor: (n) => (n === 'Hotel Lotus' ? 'LOTUS' : n) });
    assert.deepEqual(errors, []);
    assert.equal(from, '2026-12-06');
    assert.equal(to, '2026-12-31');
    assert.deepEqual(prefixes, ['CA-HOTELKLETTUR-', 'CA-HOTELLOTUS-']);
    assert.equal(sales.length, 5);
    const klettur = sales.find((s) => s.booking_ref === 'CA-HOTELKLETTUR-20261216-EUR1');
    assert.deepEqual([klettur.booking_date, klettur.amount, klettur.currency, klettur.rental_days, klettur.brand, klettur.affiliate_code], ['2026-12-16', 260, 'EUR', 2, 'camper', 'Hotel Klettur']);
    const isk = sales.find((s) => s.currency === 'ISK');
    assert.deepEqual([isk.booking_ref, isk.amount, isk.affiliate_code], ['CA-HOTELLOTUS-20261206-ISK1', 73399, 'LOTUS']);
  });
  it('splits a day with several orders and keeps the total exact', () => {
    const three = parseAffiliateReport(day).sales.filter((s) => s.booking_date === '2026-12-07');
    assert.deepEqual(three.map((s) => s.booking_ref), ['CA-HOTELLOTUS-20261207-EUR1', 'CA-HOTELLOTUS-20261207-EUR2', 'CA-HOTELLOTUS-20261207-EUR3']);
    assert.equal(Math.round(three.reduce((t, s) => t + s.amount, 0) * 100) / 100, 1000);
    assert.deepEqual(three.map((s) => s.rental_days), [3, 3, 3]);
  });
  it('reads decimal commas and reports a broken date', () => {
    const { sales, errors } = parseAffiliateReport([row(['X', '1.12.2026', '1', '1', '1', '1', '1', '1', '1234,5']), row(['X', 'Hotel Klettur', '1'])]);
    assert.equal(sales[0].amount, 1234.5);
    assert.equal(errors.length, 1);
  });
  it('makes safe, stable keys from names', () => {
    assert.equal(reportKey('Hótel Klettur / Ásbrú!'), 'HTELKLETTURSBR');
    assert.equal(reportKey(''), 'NONAME');
  });
});

import { partnerByCode, revenueByPartner, unlinkedCodes } from '../public/js/lib.js';
describe('hotels matched by name', () => {
  const partners = [
    { id: 'k', name: 'Hotel Klettur', affiliate_code: null },
    { id: 'l', name: 'Hotel Lotus', affiliate_code: 'LOTUS' },
    { id: 'x', name: 'LOTUS', affiliate_code: null },
  ];
  it('links a report sale to the hotel with that name, codes first', () => {
    const map = partnerByCode(partners);
    assert.equal(map.get('hotel klettur').id, 'k');
    assert.equal(map.get('hotel lotus').id, 'l');
    assert.equal(map.get('lotus').id, 'l', 'a code wins over another partner’s name');
  });
  it('counts it as partner revenue', () => {
    const sales = [{ affiliate_code: 'Hotel Klettur', amount_eur: 260, amount_isk: 35000, is_cancelled: false }];
    const [row] = revenueByPartner(sales, partners, 'EUR');
    assert.equal(row.partner.id, 'k');
    assert.equal(row.revenue, 260);
  });
});

describe('hotels matched by a loosely equal name', () => {
  const partners = [
    { id: 'k', name: 'Klettur', affiliate_code: 'KLT' },
    { id: 'l', name: 'Hótel Lotus', affiliate_code: null },
    { id: 'b1', name: 'Hotel Borg', affiliate_code: null },
    { id: 'b2', name: 'Borg Guesthouse', affiliate_code: null },
  ];
  const affiliates = [{ id: 'a', partner_id: null, name: 'Sara', code: 'hotel sara' }];
  it('ignores "hotel", accents and case', () => {
    const map = partnerByCode(partners, affiliates);
    assert.equal(map.get('Hotel Klettur').id, 'k');
    assert.equal(map.get('Klettur Hotel').id, 'k');
    assert.equal(map.get('hotel lotus').id, 'l');
    assert.equal(map.get('KLT').id, 'k');
  });
  it('does not guess when two hotels fit, or when it is a person’s code', () => {
    const map = partnerByCode(partners, affiliates);
    assert.equal(map.get('Borg'), undefined);
    assert.equal(map.has('Hotel Sara'), false);
    assert.equal(map.get('Hotel Borg').id, 'b1', 'the exact name still works');
  });
  it('lists sales no partner has, so they are not lost', () => {
    const sales = [
      { affiliate_code: 'Hotel Klettur', amount_eur: 260, amount_isk: 0, is_cancelled: false },
      { affiliate_code: 'Hotel Saga', amount_eur: 100, amount_isk: 0, is_cancelled: false },
      { affiliate_code: 'hotel sara', amount_eur: 50, amount_isk: 0, is_cancelled: false },
      { affiliate_code: '', amount_eur: 70, amount_isk: 0, is_cancelled: false },
    ];
    assert.deepEqual(unlinkedCodes(sales, partners, 'EUR', affiliates), [{ code: 'Hotel Saga', bookings: 1, revenue: 100 }]);
    assert.equal(revenueByPartner(sales.slice(0, 1), partners, 'EUR', affiliates)[0].partner.id, 'k');
  });
});

describe('Airbnb hosts', () => {
  it('are a partner type the server accepts, sized in apartments', async () => {
    const { PARTNER_TYPES, capacityOf } = await import('../public/js/lib.js');
    const { TYPES } = await import('../functions/_lib/partners.js');
    assert.ok(PARTNER_TYPES.some((t) => t.value === 'airbnb'));
    assert.ok(TYPES.includes('airbnb'));
    assert.equal(capacityOf('airbnb'), 'apartments');
  });
});
