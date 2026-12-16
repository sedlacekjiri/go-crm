// Partnerships: companies (baths, tours, whale watching…) that give our guests a discount code, pay us
// commission and buy ads from us. Labels and sums for the page, and the reader for the
// "PARTNERSHIPS - FYRIRTÆKI" workbook, which is merged into one record per company.
import { monthOfName } from './lib.js';

export const PSHIP_STATUSES = [
  { value: 'active', label: 'Active', hint: 'Deal and code are running' },
  { value: 'talks', label: 'In talks', hint: 'Agreeing on commission, discount or code' },
  { value: 'contacted', label: 'Request sent', hint: 'We wrote to them, waiting for an answer' },
  { value: 'idea', label: 'Idea / later', hint: 'Not contacted yet, or waiting for the season' },
  { value: 'ending', label: 'Ending', hint: 'Still running, but probably on the way out' },
  { value: 'staff', label: 'Staff offer only', hint: 'Only a perk for our own staff' },
  { value: 'declined', label: 'Declined', hint: 'Said no – don’t write again' },
];
export const pshipStatusLabel = (s) => PSHIP_STATUSES.find((x) => x.value === s)?.label ?? s;

export const PSHIP_CATEGORIES = [
  { value: 'baths', label: 'Baths & wellness' },
  { value: 'boats', label: 'Boats & whales' },
  { value: 'adventure', label: 'Adventure' },
  { value: 'tours', label: 'Tours' },
  { value: 'shows', label: 'Shows & museums' },
  { value: 'food', label: 'Food' },
  { value: 'other', label: 'Other' },
];
export const pshipCategoryLabel = (c) => PSHIP_CATEGORIES.find((x) => x.value === c)?.label ?? null;

// What's done each year (one tick per item and year).
export const PSHIP_STEPS = [
  { value: 'reminder', label: 'Reminder e-mail' },
  { value: 'confirmation', label: 'Confirmation e-mail' },
  { value: 'sign', label: 'Sign' },
  { value: 'tv', label: 'TV ad' },
  { value: 'brochure', label: 'Brochure ad' },
  { value: 'web', label: 'Website' }, // they're on our website (not in the workbook; 'website' is their own address)
];

// "10" → "10%", "10 til 15" → "10–15%", other text stays as written.
export function percentText(v) {
  const s = String(v ?? '').trim();
  if (!s) return '–';
  const range = s.match(/^(\d+(?:[.,]\d+)?)\s*(?:til|to|-|–)\s*(\d+(?:[.,]\d+)?)$/i);
  if (range) return `${range[1]}–${range[2]}%`;
  return /^\d+(?:[.,]\d+)?$/.test(s) ? `${s}%` : s;
}

// The year's commission payments: [{ amount, paid (date or null), note }]. Before payments could be
// split there was one date for the whole amount, which counts as a single payment.
export const commissionPayments = (y) => y?.payments ?? (y?.commission_paid ? [{ amount: y.commission ?? 0, paid: y.commission_paid, note: null }] : []);
const sumAmounts = (list) => list.reduce((n, x) => n + (x.amount ?? 0), 0);

// The payments once everything still open is paid on `date`.
export function payRest(y, date) {
  const list = commissionPayments(y).map((x) => ({ ...x, paid: x.paid ?? date }));
  const rest = (y?.commission ?? 0) - sumAmounts(list);
  return rest > 0 ? [...list, { amount: rest, paid: date, note: null }] : list;
}

// Has the year's commission / ads been paid? Commission can come in several payments, ads with
// monthly invoices are paid invoice by invoice.
// → { amount, paid (ISK), date (once all of it is paid), part (what to say while only some is) }
export function pshipPaid(p, year, kind) {
  const y = p.years?.[year] ?? {};
  const amount = y[kind] ?? 0;
  if (kind === 'commission') {
    const done = commissionPayments(y).filter((x) => x.paid);
    const paid = sumAmounts(done);
    const all = amount > 0 && paid >= amount;
    return { amount, paid: Math.min(amount, paid), date: all ? done.map((x) => x.paid).sort().at(-1) : null, part: paid && !all ? `${done.length} payment${done.length === 1 ? '' : 's'}` : null };
  }
  const invoices = (p.invoices ?? []).filter((i) => i.month.startsWith(year));
  if (!invoices.length) return { amount, paid: y.ad_paid ? amount : 0, date: y.ad_paid ?? null, part: null };
  const paid = invoices.filter((i) => i.paid);
  if (paid.length === invoices.length) return { amount, paid: amount, date: paid.map((i) => i.paid).sort().at(-1), part: null };
  return { amount, paid: Math.min(amount, sumAmounts(paid)), date: null, part: `${paid.length}/${invoices.length} paid` };
}

// Everything they owe us for the year is paid (false when there's nothing to pay).
export function pshipAllPaid(p, year) {
  const due = ['commission', 'ad'].map((kind) => pshipPaid(p, year, kind)).filter((x) => x.amount);
  return due.length > 0 && due.every((x) => x.date);
}

export function pshipTotals(list, year) {
  const sum = (kind, key) => list.reduce((n, p) => n + pshipPaid(p, year, kind)[key], 0);
  return {
    count: list.length,
    active: list.filter((p) => p.status === 'active').length,
    commission: sum('commission', 'amount'),
    commissionPaid: sum('commission', 'paid'),
    ad: sum('ad', 'amount'),
    adPaid: sum('ad', 'paid'),
  };
}

// Ad invoices of one month ("2026-12"): [{ partnership, invoice }].
export const invoicesOf = (list, month) =>
  list.flatMap((partnership) => (partnership.invoices ?? []).filter((i) => i.month === month).map((invoice) => ({ partnership, invoice })));

// ── Workbook import ────────────────────────────────────────────
// Company name → what the same company is recognised by on every tab.
export const pshipKey = (name) =>
  String(name ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

// (Unticked checkbox cells arrive as false.)
const text = (v) => String(typeof v === 'boolean' ? '' : (v ?? '')).replace(/\r/g, '').trim();
// "X" and "?" mean "nothing" / "don't know yet" in the text columns.
const value = (v) => (/^[x?]$/i.test(text(v)) ? '' : text(v));
const ticked = (v) => /^(x\b|sent)/i.test(text(v));
const amount = (v) => (typeof v === 'number' ? Math.round(v) : /^\d+$/.test(text(v)) ? Number(text(v)) : null);
const isUrl = (s) => /^https?:\/\//i.test(s);
const EMAIL = /[^\s<>,;]+@[^\s<>,;]+\.[a-z]{2,}/i;
const excelDate = (n) => new Date(Math.round((n - 25569) * 86400000)).toISOString().slice(0, 10).split('-').reverse().join('.');
const dateText = (v) => (typeof v === 'number' && v > 40000 && v < 60000 ? excelDate(v) : value(v));
const join = (...parts) => parts.map(text).filter(Boolean).join('\n');

// Links copied from ads carry click ids; our own utm tags stay.
function cleanUrl(v) {
  const s = value(v);
  if (!isUrl(s)) return s;
  try {
    const u = new URL(s);
    const junk = [...u.searchParams.keys()].filter((k) => /^(_gl|_ga|gclid|gbraid|wbraid|gad_.*)$/i.test(k));
    junk.forEach((k) => u.searchParams.delete(k));
    return junk.length ? u.href : s;
  } catch {
    return s;
  }
}

export function guessCategory(what) {
  const s = String(what ?? '').toLowerCase();
  if (/böð|bath|lagoon|\bspa\b|fontana|treatment/.test(s)) return 'baths';
  if (/buggy|atv|raft|kayak|zipline|jetski|snorkel|quad|hundar|hest|adrenalin/.test(s)) return 'adventure';
  if (/sigling|hval|whale|lund/.test(s)) return 'boats';
  if (/matur|food/.test(s)) return 'food';
  if (/\bvr\b|sýning|safn|museum|lava cent|volcano/.test(s)) return 'shows';
  if (/ferð|tour|guide|safari|track/.test(s)) return 'tours';
  return 'other';
}

const OVERVIEW = {
  name: /^fyrirtæki/i, email: /^email/i, offer: /^hvað/i, website: /^web/i, commission: /^% com/i, discount: /^% afsl/i,
  invoicing: /^invoices/i, amount: /^upphæð/i, payment_note: /^síðasta/i, code: /^kóði/i, code_status: /^staða/i, comment: /^comment/i,
  landing_page: /^lend/i, reminder: /^ámmin/i, confirmation: /^staðf/i, sign: /^spjald/i, tv: /^ad sjónv/i, brochure: /^ad bækl/i,
  ad: /^ad moneys/i, staff_request: /^staffak/i,
};
const REQUESTS = { name: /^fyrirtæki/i, contact: /^linkur/i, info: /^info/i, status: /^status/i };
const STAFF = { name: /^fyrirtæki/i, discount: /^discount/i, code: /^kóði/i, info: /^info/i, status: /^status/i, page: /^inná/i };

const headerOf = (rows) => rows.findIndex((r) => /^fyrirtæki/i.test(text(r[0])));
const columns = (header, spec) => Object.fromEntries(Object.entries(spec).map(([key, re]) => [key, header.findIndex((h) => re.test(text(h)))]));
const tabYear = (name) => {
  const m = String(name).match(/(?:20)?(\d{2})\s*$/);
  return m ? 2000 + Number(m[1]) : null;
};

// Ad invoices per month: a small grid headed "Reikningar | Janúar | Febrúar …" beside the money table.
function invoiceGrid(rows, year) {
  const out = [];
  rows.forEach((row, r) => {
    const col = row.findIndex((c) => /^reikningar/i.test(text(c)));
    if (col < 0) return;
    const months = row.map((c, i) => (i > col && text(c) ? monthOfName(text(c)) : null));
    for (let k = r + 1; k < rows.length && text(rows[k][col]); k++) {
      rows[k].forEach((cell, i) => {
        if (!months[i] || !text(cell)) return;
        const m = text(cell).match(/^(\d+(?:\.\d+)?)\s*([\s\S]*)$/);
        if (!m) return;
        let n = Number(m[1]);
        if (n < 1000 && !Number.isInteger(n)) n *= 1000; // "16.129" typed with an Icelandic thousands dot
        out.push({ name: text(rows[k][col]), month: `${year}-${String(months[i]).padStart(2, '0')}`, amount: Math.round(n), note: m[2].replace(/\s+/g, ' ').trim() });
      });
    }
  });
  return out;
}

// When `amt` was paid, read from the "last payout" notes ("(84837) 27.04.2026", "apríl 2026 = 163.632kr").
const amountsIn = (s) => (s.match(/(?<![\d.])\d{1,3}(?:\.\d{3})+(?!\d)|\d{4,}/g) ?? []).map((n) => Number(n.replace(/\./g, '')));
function payoutOf(amt, notes) {
  // Within 1%: the notes have a typo or two.
  const line = notes.split('\n').find((l) => amountsIn(l).some((n) => Math.abs(n - amt) <= amt / 100)) ?? '';
  const d = line.match(/(\d{1,2})[./](\d{1,2})[./](20\d{2})/);
  if (d) return { amount: amt, paid: `${d[3]}-${d[2].padStart(2, '0')}-${d[1].padStart(2, '0')}`, note: null };
  const m = line.match(/(\p{L}+)\s+(20\d{2})/u);
  const mon = m && monthOfName(m[1]);
  return mon ? { amount: amt, paid: `${m[2]}-${String(mon).padStart(2, '0')}-01`, note: `${m[0]} (exact day not in the spreadsheet)` } : { amount: amt, paid: null, note: null };
}

// Last year's commission ("COM FULL 2025" on this year's money tab). It's paid out in spring, so this
// year's amount on the overview can include it: then it moves to the year it was earned. `moved` tells
// the import to do the same for a company that's already in the CRM.
function addLastYear(item, year, amt) {
  const last = String(year - 1);
  const now = item.years[year];
  const notes = item.payment_note ?? '';
  item.years[last] = { ...item.years[last], commission: amt, payments: [payoutOf(amt, notes)] };
  const total = now?.commission ?? 0;
  const said = amountsIn(notes);
  if (total !== amt && !(total > amt && said.includes(amt) && !said.includes(total))) return;
  item.moved = { from: String(year), to: last, was: total, amount: amt };
  if (total > amt) now.commission = total - amt;
  else delete now.commission;
  if (!Object.keys(now).length) delete item.years[year];
}

// sheets: [{ name, rows }] with rows as arrays of cells → one item per company.
export function parsePartnershipBook(sheets, thisYear = new Date().getFullYear()) {
  const items = new Map();
  const get = (name, fresh) => {
    const key = pshipKey(name);
    if (!items.has(key)) items.set(key, { import_key: key, name: text(name), years: {}, invoices: [], ...fresh });
    return items.get(key);
  };
  const fill = (item, fields) => {
    for (const [k, v] of Object.entries(fields)) if (v && !item[k]) item[k] = v;
  };
  const found = (re) => sheets.map((sh) => ({ ...sh, head: headerOf(sh.rows) })).filter((sh) => sh.head >= 0 && sh.rows[sh.head].some((c) => re.test(text(c))));

  // The yearly overview tabs: this year's decides, the others fill the gaps.
  const overview = found(/^% com/i)
    .map((sh) => ({ ...sh, year: tabYear(sh.name) }))
    .filter((sh) => sh.year)
    .sort((a, b) => (b.year === thisYear) - (a.year === thisYear) || b.year - a.year);
  for (const { rows, head, year } of overview) {
    const c = columns(rows[head], OVERVIEW);
    let running = true; // companies above the "Samtals" line have a deal
    for (const row of rows.slice(head + 1)) {
      const cell = (key) => (c[key] < 0 ? '' : row[c[key]]);
      const name = text(cell('name'));
      if (/^samtals/i.test(name)) running = false;
      if (!name || /^samtals/i.test(name) || (!text(cell('email')) && !text(cell('offer')))) continue;
      const item = get(name, { status: running ? 'active' : /^virkur/i.test(text(cell('code_status'))) ? 'ending' : 'talks' });
      if (!EMAIL.test(item.email ?? '') && EMAIL.test(text(cell('email')))) item.email = '';
      fill(item, {
        email: value(cell('email')).split(/\s*\n\s*/).join(', '),
        offer: value(cell('offer')),
        website: cleanUrl(cell('website')),
        commission: value(cell('commission')),
        discount: value(cell('discount')),
        invoicing: value(cell('invoicing')),
        payment_note: dateText(cell('payment_note')),
        code: value(cell('code')),
        code_status: value(cell('code_status')),
        landing_page: value(cell('landing_page')),
        staff_request: value(cell('staff_request')),
      });
      const comment = value(cell('comment'));
      if (comment && !(item.comment ?? '').includes(comment)) item.comment = item.comment || year !== overview[0].year ? join(item.comment, `${year}: ${comment}`) : comment;
      const y = {};
      // Next year's tab starts as a copy, so it still shows the last payout: only count money paid that year.
      const paid = dateText(cell('payment_note')).match(/20\d{2}/g);
      if (amount(cell('amount')) && (!paid || paid.includes(String(year)))) y.commission = amount(cell('amount'));
      if (amount(cell('ad'))) y.ad = amount(cell('ad'));
      for (const s of PSHIP_STEPS) if (ticked(cell(s.value))) y[s.value] = true;
      if (Object.keys(y).length) item.years[year] = y;
    }
  }

  // Money tabs: company ID and billing e-mail sit under the name; ad invoices are in the grid beside it.
  for (const { name, rows, head } of found(/^com\s+full/i)) {
    // Only this year's tab: next year's starts as a copy with the old amounts under a new heading.
    const lastYear = tabYear(name) === thisYear ? rows[head].findIndex((h) => new RegExp(`^com\\s+full\\s+${thisYear - 1}`, 'i').test(text(h))) : -1;
    for (const row of rows.slice(head + 1)) {
      const [company, ...lines] = text(row[0]).split('\n').map((l) => l.trim());
      const item = items.get(pshipKey(company));
      if (!item) continue;
      const info = lines.join(' ');
      fill(item, { company_id: info.match(/KT:?\s*([\d-]{10,11})/i)?.[1], billing_email: info.match(EMAIL)?.[0] });
      if (lastYear > 0 && amount(row[lastYear]) && !item.years[thisYear - 1]?.commission) addLastYear(item, thisYear, amount(row[lastYear]));
    }
    const year = tabYear(name);
    for (const inv of invoiceGrid(rows, year)) {
      // The grid uses short names ("Arctic"); prefer the company that bought an ad that year.
      const matches = [...items.values()].filter((i) => i.import_key.startsWith(pshipKey(inv.name)));
      const item = matches.find((i) => i.years[year]?.ad) ?? matches[0];
      if (item) item.invoices.push({ month: inv.month, amount: inv.amount, note: inv.note, sent: false });
    }
  }

  for (const { rows, head } of found(/^linkur/i)) {
    const c = columns(rows[head], REQUESTS);
    let declined = false;
    for (const row of rows.slice(head + 1)) {
      const full = text(row[c.name]);
      if (!full) {
        if (row.some((x) => /ekki senda aftur/i.test(text(x)))) declined = true;
        continue;
      }
      const name = full.replace(/\s+X$/, '');
      const status = text(row[c.status]);
      const extra = row.slice(c.status + 1).map(text).filter(Boolean);
      const all = [text(row[c.contact]).replace('(at)', '@'), ...extra];
      const email = all.find((x) => !isUrl(x) && EMAIL.test(x));
      const site = all.find(isUrl);
      const item = get(name, { status: declined ? 'declined' : !/^senda/i.test(status) && /send|svar/i.test([status, ...extra].join(' ')) ? 'contacted' : 'idea' });
      fill(item, {
        email,
        website: cleanUrl(site),
        comment: join(status, text(row[c.info]) && `Offer: ${text(row[c.info])}`, ...all.filter((x) => x !== email && x !== site), full !== name && 'Marked X in the sheet'),
      });
    }
  }

  for (const { rows, head } of found(/^inná/i)) {
    const c = columns(rows[head], STAFF);
    for (const row of rows.slice(head + 1)) {
      const name = text(row[c.name]);
      if (!name) continue;
      const d = row[c.discount];
      const page = text(row[c.page]);
      fill(get(name, { status: 'staff' }), {
        staff_discount: typeof d === 'number' && d <= 1 ? `${Math.round(d * 100)}%` : text(d),
        staff_code: text(row[c.code]).replace(/\s*\n\s*/g, ' · '),
        staff_info: join(row[c.info], row[c.status], /^x$/i.test(page) ? 'On the staff page' : page),
      });
    }
  }

  return [...items.values()].map((i) => ({ ...i, category: guessCategory(i.offer || i.name), invoices: i.invoices.sort((a, b) => a.month.localeCompare(b.month)) }));
}
