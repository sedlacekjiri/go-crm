// Affiliate report rows are estimates: real bookings of the same hotel and day replace them.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { settleEstimates } from '../public/js/lib.js';

const partners = [{ id: 'k', name: 'Hotel Klettur', affiliate_code: 'KLT' }, { id: 'l', name: 'Hotel Lotus', affiliate_code: 'LOTUS' }];
const est = (ref, date, code) => ({ booking_ref: ref, booking_date: date, affiliate_code: code, is_cancelled: false, entered_by: null });
const real = (ref, date, code, extra = {}) => ({ booking_ref: ref, booking_date: date, affiliate_code: code, is_cancelled: false, entered_by: null, ...extra });
const report = [est('CA-HOTELKLETTUR-20261218-EUR1', '2026-12-18', 'Hotel Klettur'), est('CA-HOTELKLETTUR-20261218-EUR2', '2026-12-18', 'Hotel Klettur'), est('CA-HOTELKLETTUR-20261216-EUR1', '2026-12-16', 'Hotel Klettur'), est('CA-HOTELLOTUS-20261218-ISK1', '2026-12-18', 'LOTUS')];

describe('settleEstimates', () => {
  it('real bookings replace the estimates of that hotel and day, matched by code or name', () => {
    const { drop, skip } = settleEstimates(report, [real('C-1001', '2026-12-18', 'KLT'), real('C-1002', '2026-12-18', 'KLT')], partners);
    assert.deepEqual(drop, ['CA-HOTELKLETTUR-20261218-EUR1', 'CA-HOTELKLETTUR-20261218-EUR2']);
    assert.deepEqual(skip, []);
  });
  it('a report imported later leaves out the days that already have real bookings', () => {
    const { drop, skip } = settleEstimates([real('C-1001', '2026-12-18', 'KLT')], report, partners);
    assert.deepEqual(drop, []);
    assert.deepEqual(skip, ['CA-HOTELKLETTUR-20261218-EUR1', 'CA-HOTELKLETTUR-20261218-EUR2']);
  });
  it('keeps estimates of other days, other hotels, and when the real booking is cancelled', () => {
    const { drop } = settleEstimates(report, [real('C-1003', '2026-12-17', 'KLT'), real('C-1004', '2026-12-16', 'KLT', { is_cancelled: true })], partners);
    assert.deepEqual(drop, []);
  });
  it('a booking entered by hand counts as real; hand-entered rows are never dropped', () => {
    const { drop } = settleEstimates([...report, real('M-261216-AAAA', '2026-12-16', 'Hotel Klettur', { entered_by: 'u1' })], [], partners);
    assert.deepEqual(drop, ['CA-HOTELKLETTUR-20261216-EUR1']);
  });
  it('codes no partner has still match by the same code', () => {
    const { drop } = settleEstimates([est('CA-HOTELSAGA-20261218-EUR1', '2026-12-18', 'Hotel Saga')], [real('C-9', '2026-12-18', 'hotel saga')], partners);
    assert.deepEqual(drop, ['CA-HOTELSAGA-20261218-EUR1']);
  });
});
