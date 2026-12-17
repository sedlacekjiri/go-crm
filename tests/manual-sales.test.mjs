// Sales added by hand: what the server accepts and stores.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cleanManualSale } from '../functions/api/sales.js';
import { sourceOptions } from '../public/js/views/sale-form.js';

const base = { brand: 'car', booking_date: '2026-12-01', amount: '450', currency: 'EUR', amount_eur: 450, amount_isk: 64800, fx_eur_isk: 144 };

describe('cleanManualSale', () => {
  it('keeps a complete sale and works out the rental days', () => {
    const s = cleanManualSale({ ...base, pickup_date: '2026-12-10', return_date: '2026-12-14', affiliate_code: ' ANNA10 ', customer: 'Jane Doe', is_cancelled: false });
    assert.equal(s.rental_days, 4);
    assert.equal(s.affiliate_code, 'ANNA10');
    assert.equal(s.amount, 450);
    assert.equal(s.status, 'Confirmed');
    assert.equal(s.is_cancelled, 0);
    assert.equal(s.booking_ref, null);
  });
  it('marks a cancelled sale', () => {
    const s = cleanManualSale({ ...base, is_cancelled: true });
    assert.equal(s.is_cancelled, 1);
    assert.equal(s.status, 'Cancelled');
  });
  it('refuses what cannot be counted', () => {
    assert.match(cleanManualSale({ ...base, amount: 0 }), /amount/);
    assert.match(cleanManualSale({ ...base, brand: 'boat' }), /Go Car Rentals/);
    assert.match(cleanManualSale({ ...base, booking_date: '1.12.2026' }), /date/);
    assert.match(cleanManualSale({ ...base, booking_date: '2999-01-01' }), /future/);
    assert.match(cleanManualSale({ ...base, currency: 'DKK' }), /currency/);
    assert.match(cleanManualSale({ ...base, amount_isk: 0 }), /converted/);
    assert.match(cleanManualSale({ ...base, pickup_date: '2026-12-10', return_date: '2026-12-09' }), /before pickup/);
    assert.equal(cleanManualSale(null), 'Invalid request');
  });
});

describe('sourceOptions', () => {
  it('lists active front-line people with their hotel, and hotels with a code', () => {
    const partners = [{ id: 'p1', name: 'Hotel Borg', affiliate_code: 'BORG ' }, { id: 'p2', name: 'No Code Inn', affiliate_code: '' }];
    const affiliates = [
      { name: 'Anna', code: 'ANNA10', partner_id: 'p1', status: 'card_given' },
      { name: 'Left', code: 'OLD1', partner_id: 'p1', status: 'inactive' },
    ];
    const { people, places } = sourceOptions(partners, affiliates);
    assert.deepEqual(people, [{ value: 'ANNA10', label: 'Anna · Hotel Borg (ANNA10)' }]);
    assert.deepEqual(places, [{ value: 'BORG', label: 'Hotel Borg (BORG)' }]);
  });
});
