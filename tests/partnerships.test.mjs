import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mergeYears } from '../functions/_lib/partnerships.js';
import { invoicesOf, parsePartnershipBook, payRest, percentText, pshipAllPaid, pshipPaid, pshipTotals } from '../public/js/partnerships.js';

// Made-up companies in the layout of the "PARTNERSHIPS - FYRIRTÆKI" workbook.
const HEAD = ['FYRIRTÆKI', 'EMAIL', 'HVAÐ?', 'Web', '% COM', '% AFSL', 'UPPHÆÐ', 'SÍÐASTA ÚTBORGUN', 'STAÐA KÓÐA', 'COMMENT', 'ÁMMIN.PÓST', 'AD MONEYS'];
const book = [
  {
    name: 'Fyrirtæki 26',
    rows: [
      ['', '', 'PARTNERSHIPS 2026'],
      HEAD,
      ['Test Böð', 'NO CONTACT', 'Böð', 'https://test.is/?utm_source=go&gclid=abc', 5, '10 til 15', 1000, '28.04.2026 = 1000kr', 'Virkur', 'first', 'X', ''],
      ['Arctic Test', 'a@test.is', 'Buggy ferðir', '', '?', 10, 'x', '', 'virkur', '', '', 500],
      ['Samtals ACTIVE:'],
      [2, '', '', '', '', '', 1000],
      ['Maybe Museum', 'm@test.is', 'VR', '', 'X', 'X', '', '', 'ekki m/kóða', '', '', ''],
      ['Leaving Tours', 'l@test.is', 'Ferðir', '', 10, 10, '', '', 'Virkur', 'out', '', ''],
    ],
  },
  // A copy of 2026: its payout is last year's money and must not be counted again.
  { name: 'Fyrirtæki 27', rows: [HEAD, ['Test Böð', 'hi@test.is', 'Böð', '', 5, 15, 1000, 46140, 'Virkur', 'second', '', 700]] },
  {
    name: 'MONEYS 26',
    rows: [
      ['FYRIRTÆKI', 'COM FULL 2025'],
      ['Arctic Test\nKT: 000000-0000\nbills@test.is', '', 'Reikningar', 'Nóv', 'Des'],
      ['', '', 'Arctic', '250+vsk\n\nask first', 16.129],
    ],
  },
  {
    name: 'Requests',
    rows: [
      ['FYRIRTÆKI', 'LINKUR/EMAIL', '', 'INFO', '', 'STATUS'],
      ['Asked Spa', 'spa(at)test.is', '', '10%', '', 'buin að senda 6/07', false],
      ['Later Quads X', 'q@test.is', '', '', '', 'Senda fyrir næsta season', false],
      ['', 'ekki fá þessi - ekki senda aftur'],
      ['No Thanks', 'n@test.is', '', '', '', 'buin að senda'],
    ],
  },
  {
    name: 'staff',
    rows: [
      ['FYRIRTÆKI', 'Discount', 'Kóði', 'INFO', '', 'STATUS', 'INNÁ STAFF SÍÐUNNI'],
      ['TEST BÖÐ', 0.15, 'STAFFTEST', 'show card', '', 'always', 'X'],
      ['Only Staff', 'frítt', 'Request', '', '', '', ''],
    ],
  },
];

describe('partnerships workbook', () => {
  const items = parsePartnershipBook(book, 2026);
  const by = Object.fromEntries(items.map((i) => [i.name, i]));

  it('merges the tabs into one record per company with a status', () => {
    assert.deepEqual(Object.fromEntries(items.map((i) => [i.name, i.status])), {
      'Test Böð': 'active', 'Arctic Test': 'active', 'Maybe Museum': 'talks', 'Leaving Tours': 'ending',
      'Asked Spa': 'contacted', 'Later Quads': 'idea', 'No Thanks': 'declined', 'Only Staff': 'staff',
    });
    const t = by['Test Böð'];
    assert.equal(t.email, 'hi@test.is');
    assert.equal(t.website, 'https://test.is/?utm_source=go');
    assert.equal(t.comment, 'first\n2027: second');
    assert.equal(t.staff_discount, '15%');
    assert.equal(t.category, 'baths');
    assert.equal(by['Arctic Test'].commission, undefined);
    assert.equal(by['Arctic Test'].category, 'adventure');
    assert.equal(by['Asked Spa'].email, 'spa@test.is');
    assert.equal(by['Asked Spa'].comment, 'buin að senda 6/07\nOffer: 10%');
  });

  it('keeps money per year without counting a copied payout twice', () => {
    assert.deepEqual(by['Test Böð'].years, { 2026: { commission: 1000, reminder: true }, 2027: { ad: 700 } });
    assert.deepEqual(pshipTotals(items, '2026'), { count: 8, active: 2, commission: 1000, commissionPaid: 0, ad: 500, adPaid: 0 });
  });

  it('reads billing details and monthly ad invoices', () => {
    const a = by['Arctic Test'];
    assert.equal(a.company_id, '000000-0000');
    assert.equal(a.billing_email, 'bills@test.is');
    assert.deepEqual(a.invoices, [
      { month: '2026-11', amount: 250, note: '+vsk ask first', sent: false },
      { month: '2026-12', amount: 16129, note: '', sent: false },
    ]);
    assert.equal(invoicesOf(items, '2026-12').length, 1);
  });

  it('knows what is paid: commission by date, ads invoice by invoice', () => {
    const p = { years: { 2026: { commission: 100, commission_paid: '2026-04-28', ad: 50 } }, invoices: [{ month: '2026-05', amount: 20, paid: '2026-06-01' }, { month: '2026-06', amount: 30 }] };
    assert.equal(pshipPaid(p, '2026', 'commission').date, '2026-04-28');
    assert.deepEqual(pshipPaid(p, '2026', 'ad'), { amount: 50, paid: 20, date: null, part: '1/2 paid' });
    assert.equal(pshipAllPaid(p, '2026'), false);
    p.invoices[1].paid = '2026-07-02';
    assert.equal(pshipPaid(p, '2026', 'ad').date, '2026-07-02');
    assert.equal(pshipAllPaid(p, '2026'), true);
    assert.equal(pshipAllPaid(p, '2027'), false);
  });

  it('splits commission into payments', () => {
    const y = { commission: 130, payments: [{ amount: 80, paid: '2026-04-27' }, { amount: 30, paid: null }] };
    const s = pshipPaid({ years: { 2026: y } }, '2026', 'commission');
    assert.deepEqual([s.paid, s.date, s.part], [80, null, '1 payment']);
    const rest = payRest(y, '2026-12-16');
    assert.deepEqual(rest.map((x) => [x.amount, x.paid]), [[80, '2026-04-27'], [30, '2026-12-16'], [20, '2026-12-16']]);
    assert.equal(pshipPaid({ years: { 2026: { ...y, payments: rest } } }, '2026', 'commission').date, '2026-12-16');
  });

  it('puts last year’s commission in its own year', () => {
    const row = (name, total, note) => [name, 'a@test.is', 'Böð', '', 5, 5, total, note, 'Virkur', '', '', ''];
    const list = parsePartnershipBook(
      [
        { name: 'Fyrirtæki 26', rows: [HEAD, row('Same', 5000, 'apríl 2026 (f. 2025) = 5.000kr'), row('Both', 9000, '(6000) 27.04.2026 - greitt\n(3000) 17.9.26'), row('Apart', 8000, '11/12/2025 = 7.010kr\n10/12/2026 = 8.000 kr')] },
        { name: 'MONEYS 26', rows: [['FYRIRTÆKI', '', 'COM FULL 2025\n(x)'], ['Same', '', 5000], ['Both', '', 6000], ['Apart', '', 7000]] },
        { name: 'MONEYS 27', rows: [['FYRIRTÆKI', '', 'COM FULL 2026'], ['Same', '', 5000]] },
      ],
      2026
    );
    const [same, both, apart] = list;
    assert.deepEqual(same.years, { 2025: { commission: 5000, payments: [{ amount: 5000, paid: '2026-04-01', note: 'apríl 2026 (exact day not in the spreadsheet)' }] } });
    assert.equal(both.years[2026].commission, 3000);
    assert.equal(both.years[2025].payments[0].paid, '2026-04-27');
    assert.equal(apart.years[2026].commission, 8000);
    assert.equal(apart.years[2025].payments[0].paid, '2025-12-11');
    assert.equal(apart.moved, undefined);
  });

  it('moves it for companies already in the CRM, but keeps changed amounts', () => {
    const moved = { from: '2026', to: '2025', was: 9000, amount: 6000 };
    const fresh = { 2025: { commission: 6000, payments: [{ amount: 6000, paid: '2026-04-27' }] }, 2026: { commission: 3000 } };
    const merge = (y) => mergeYears({ 2026: y }, fresh, moved);
    const plain = merge({ commission: 9000, tv: true });
    assert.deepEqual(plain.years[2026], { commission: 3000, tv: true, payments: [] });
    assert.equal(plain.years[2025].commission, 6000);
    assert.deepEqual(mergeYears(plain.years, fresh, moved).years, plain.years); // importing again changes nothing
    const split = merge({ commission: 9000, payments: [{ amount: 6000, paid: '2026-05-01' }, { amount: 3000, paid: null }] });
    assert.equal(split.years[2025].payments[0].paid, '2026-05-01');
    assert.deepEqual(split.years[2026].payments, [{ amount: 3000, paid: null }]);
    const whole = merge({ commission: 9000, commission_paid: '2026-09-01' });
    assert.deepEqual(whole.years[2026].payments, [{ amount: 3000, paid: '2026-09-01', note: null }]);
    const changed = merge({ commission: 9500 });
    assert.equal(changed.check, true);
    assert.equal(changed.years[2026].commission, 9500);
  });

  it('shows percentages', () => {
    assert.deepEqual(['10', '10 til 15', '', '15/ 10% later'].map(percentText), ['10%', '10–15%', '–', '15/ 10% later']);
  });
});
