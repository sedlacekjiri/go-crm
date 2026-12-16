// Partnerships: companies we exchange discount codes, commission and ads with – one record per
// company with the deal, the money per year, ad invoices and the offer for our own staff.
import { emptyBox, kpi, pageHeader } from '../components.js';
import { commissionPayments, invoicesOf, parsePartnershipBook, payRest, percentText, PSHIP_CATEGORIES, PSHIP_STATUSES, PSHIP_STEPS, pshipAllPaid, pshipCategoryLabel, pshipPaid, pshipStatusLabel, pshipTotals } from '../partnerships.js';
import { today } from '../lib.js';
import { api, isAdmin, state } from '../store.js';
import { copyText, esc, formData, money, monthLabel, openModal, options, shortDate, toast } from '../util.js';

const XLSX = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs';

const v = { status: 'active', q: '', category: '', year: '' };
const isk = (n) => (n ? money(n, 'ISK') : '–');
const badge = (s) => `<span class="cphase ps-${s}">${esc(pshipStatusLabel(s))}</span>`;
// Only real links become links: "fáum síðu" in the landing page field stays text.
const href = (s) => (/^https?:\/\//i.test(s ?? '') ? s : /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(s ?? '') ? `https://${s}` : null);
const host = (s) => s.replace(/^https?:\/\/(www\.)?/i, '').replace(/[/?].*$/, '');
const site = (p) => (href(p.website) ? `<a class="ps-site" href="${esc(href(p.website))}" target="_blank" rel="noreferrer">${esc(host(p.website))} ↗</a>` : '');
// Amount of the year; green with the date once it's paid, else a one-click "Mark paid".
function paidCell(p, year, kind) {
  const s = pshipPaid(p, year, kind);
  if (!s.amount) return '–';
  if (s.date) return `<b class="ps-paid">${isk(s.amount)}</b><div class="ps-paid small">✓ Paid ${esc(shortDate(s.date))}</div>`;
  const button = (label) => (isAdmin() ? `<div><button type="button" class="link-btn" data-paid="${p.id}" data-kind="${kind}">${label}</button></div>` : '');
  if (s.part && kind === 'commission') return `${isk(s.amount)}<div class="ps-paid small" title="${s.part}">${isk(s.paid)} paid</div><div class="muted small">${isk(s.amount - s.paid)} open</div>${button('Mark rest paid')}`;
  if (s.part) return `${isk(s.amount)}<div class="muted small">${s.part}</div>`;
  return `${isk(s.amount)}${button('Mark paid')}`;
}
const paidLine = (paid, amount) => (amount ? `<span class="ps-paid">${isk(paid)} paid</span>${amount > paid ? ` · ${isk(amount - paid)} open` : ''}` : '–');
const steps = (p, year) =>
  PSHIP_STEPS.filter((s) => p.years?.[year]?.[s.value])
    .map((s) => `<span class="flag on">✓ ${s.label}</span>`)
    .join('');

export function render(page, ctx) {
  const admin = isAdmin();
  const all = [...(state.partnerships ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  const month = today().slice(0, 7);
  const thisYear = month.slice(0, 4);
  const years = [...new Set([thisYear, ...all.flatMap((p) => Object.keys(p.years ?? {}))])].sort().reverse();
  if (!years.includes(v.year)) v.year = thisYear;
  const totals = pshipTotals(all, v.year);
  const due = invoicesOf(all, month).filter((x) => !x.invoice.sent);
  const dueIds = new Set(due.map((x) => x.partnership.id));
  if (v.status === 'invoice' && !due.length) v.status = '';
  const q = v.q.trim().toLowerCase();
  // Searching looks through every status, so a company is found wherever it is.
  const list = all.filter(
    (p) =>
      (q || !v.status || (v.status === 'invoice' ? dueIds.has(p.id) : p.status === v.status)) &&
      (!v.category || p.category === v.category) &&
      (!q || [p.name, p.email, p.offer, p.website, p.code, p.comment, p.staff_code].some((x) => x && x.toLowerCase().includes(q)))
  );
  const lt = pshipTotals(list, v.year);
  const count = (s) => all.filter((p) => p.status === s).length;

  page.innerHTML = `
    ${pageHeader('Partnerships', 'Baths, tours & other companies – codes, commission, ads and staff offers', admin ? '<button class="btn secondary" data-import>Import spreadsheet</button><button class="btn" data-new>+ Partnership</button>' : '')}
    ${
      due.length
        ? `<button type="button" class="banner warn-banner" data-status-jump="invoice">🧾 <b>${due.length} ad invoice${due.length === 1 ? '' : 's'}</b> for ${esc(monthLabel(month))} not ticked as sent: ${due.map((x) => esc(x.partnership.name)).join(', ')} →</button>`
        : ''
    }
    <div class="kpis">
      ${kpi('Active partnerships', totals.active, `${count('talks')} in talks · ${count('contacted')} requests sent`)}
      ${kpi(`Commission · ${v.year}`, isk(totals.commission), paidLine(totals.commissionPaid, totals.commission))}
      ${kpi(`Ads · ${v.year}`, isk(totals.ad), paidLine(totals.adPaid, totals.ad))}
      ${kpi(`Together · ${v.year}`, isk(totals.commission + totals.ad), paidLine(totals.commissionPaid + totals.adPaid, totals.commission + totals.ad))}
    </div>
    <div class="toolbar">
      <input class="input grow" type="search" placeholder="Search company, e-mail, code, comment…" value="${esc(v.q)}" data-q />
      <select class="input" data-f="category" aria-label="Type">${options(PSHIP_CATEGORIES, v.category, { empty: 'All types' })}</select>
      <select class="input" data-f="year" aria-label="Year">${options(years, v.year)}</select>
    </div>
    <div class="chips" style="margin-bottom:14px">${[{ value: '', label: 'All', n: all.length }, ...PSHIP_STATUSES.map((s) => ({ ...s, n: count(s.value) })), ...(due.length ? [{ value: 'invoice', label: 'To invoice', n: due.length }] : [])]
      .map((s) => `<button type="button" data-status="${s.value}" aria-pressed="${!q && v.status === s.value}" title="${esc(s.hint ?? '')}">${esc(s.label)}<span class="count">${s.n}</span></button>`)
      .join('')}</div>
    ${
      !all.length
        ? emptyBox('No partnerships yet', admin ? '<p>Import your PARTNERSHIPS spreadsheet, or add one with “+ Partnership”.</p>' : '')
        : !list.length
          ? emptyBox('Nothing matches these filters')
          : `<section class="card collab-card">
        <div class="table-wrap"><table class="collab-table">
          <thead><tr><th>Company</th><th>Website</th><th class="r" title="Commission to us">To us</th><th class="r" title="Discount for our guests">Guests</th><th>Code</th><th>Status</th><th class="r">Commission ${v.year}</th><th class="r">Ads ${v.year}</th><th class="opt">Done in ${v.year}</th></tr></thead>
          <tbody>${list
            .map(
              (p) => `<tr class="clickable ${pshipAllPaid(p, v.year) ? 'row-paid' : ''}" data-open="${p.id}">
                <td><b>${esc(p.name)}</b><div class="muted small">${esc(pshipCategoryLabel(p.category) ?? '')}</div></td>
                <td>${site(p) || '–'}</td>
                <td class="r num">${esc(percentText(p.commission))}</td>
                <td class="r num">${esc(percentText(p.discount))}</td>
                <td>${p.code ? `<span class="mono">${esc(p.code)}</span>` : '–'}${p.code_status ? `<div class="muted small">${esc(p.code_status)}</div>` : ''}</td>
                <td>${badge(p.status)}</td>
                <td class="r num nowrap">${paidCell(p, v.year, 'commission')}</td>
                <td class="r num nowrap">${paidCell(p, v.year, 'ad')}</td>
                <td class="opt"><div class="flags">${steps(p, v.year)}</div></td>
              </tr>`
            )
            .join('')}</tbody>
          <tfoot><tr><td><b>${lt.count} shown</b></td><td></td><td></td><td></td><td></td><td></td><td class="r num nowrap"><b>${isk(lt.commission)}</b></td><td class="r num nowrap"><b>${isk(lt.ad)}</b></td><td class="opt"></td></tr></tfoot>
        </table></div>
        <ul class="collab-cards">${list
          .map((p) => {
            const y = p.years?.[v.year] ?? {};
            return `<li class="${pshipAllPaid(p, v.year) ? 'row-paid' : ''}" data-open="${p.id}">
              <div class="cc-top"><b>${esc(p.name)}</b>${badge(p.status)}</div>
              <div class="muted small">${[pshipCategoryLabel(p.category), p.commission ? `${percentText(p.commission)} to us` : null, p.discount ? `${percentText(p.discount)} for guests` : null, p.code].filter(Boolean).map(esc).join(' · ')}</div>
              ${site(p) ? `<div>${site(p)}</div>` : ''}
              ${y.commission || y.ad ? `<div class="cc-money num">${y.commission ? `<div>Commission ${paidCell(p, v.year, 'commission')}</div>` : ''}${y.ad ? `<div>Ads ${paidCell(p, v.year, 'ad')}</div>` : ''}</div>` : ''}
              <div class="flags">${steps(p, v.year)}</div>
            </li>`;
          })
          .join('')}</ul>
      </section>`
    }`;

  const rerender = () => render(page, ctx);
  page.querySelector('[data-q]').addEventListener('input', (e) => {
    v.q = e.target.value;
    clearTimeout(page._qTimer);
    page._qTimer = setTimeout(() => {
      if (!ctx.isCurrent()) return;
      rerender();
      const input = page.querySelector('[data-q]');
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }, 250);
  });
  page.querySelectorAll('select[data-f]').forEach((sel) =>
    sel.addEventListener('change', () => {
      v[sel.dataset.f] = sel.value;
      rerender();
    })
  );
  page.onclick = async (e) => {
    if (e.target.closest('a')) return; // website links open normally
    const b = e.target.closest('[data-paid], [data-status], [data-status-jump], [data-new], [data-open], [data-import]');
    if (!b) return;
    const d = b.dataset;
    if (d.paid) {
      const p = all.find((x) => x.id === d.paid);
      const y = p.years[v.year];
      const years = { ...p.years, [v.year]: { ...y, ...(d.kind === 'commission' ? { payments: payRest(y, today()) } : { ad_paid: today() }) } };
      b.disabled = true;
      try {
        await api('/api/partnerships', { method: 'POST', body: { id: p.id, years } });
        toast(`${p.name}: paid today – change the date in the company`);
        ctx.refresh();
      } catch (err) {
        b.disabled = false;
        toast(err.message, 'error');
      }
    } else if (d.status !== undefined || d.statusJump) {
      v.status = d.statusJump ?? d.status;
      v.q = '';
      rerender();
    } else if ('import' in d) importModal(ctx.refresh);
    else if ('new' in d) partnershipModal({ status: 'talks' }, ctx.refresh);
    else if (d.open) partnershipModal(all.find((p) => p.id === d.open), ctx.refresh);
  };
}

export function partnershipModal(p, refresh) {
  const admin = isAdmin();
  const month = today().slice(0, 7);
  const thisYear = Number(month.slice(0, 4));
  let status = p.status;
  const byYear = structuredClone(p.years ?? {});
  const invoices = structuredClone(p.invoices ?? []);
  const years = [...new Set([thisYear - 1, thisYear, thisYear + 1, ...Object.keys(byYear).map(Number)])].sort().map(String);
  let year = years.includes(v.year) ? v.year : String(thisYear);
  const input = (name, label, attrs = '') => `<label class="field"><span>${label}</span><input class="input" name="${name}" value="${esc(p[name] ?? '')}" ${attrs} /></label>`;
  const area = (name, label, rows, attrs = '') => `<label class="field full"><span>${label}</span><textarea class="input" name="${name}" rows="${rows}" ${attrs}>${esc(p[name] ?? '')}</textarea></label>`;
  const links = [
    href(p.website) && `<a class="btn secondary sm" href="${esc(href(p.website))}" target="_blank" rel="noreferrer">Website ↗</a>`,
    href(p.landing_page) && `<a class="btn secondary sm" href="${esc(href(p.landing_page))}" target="_blank" rel="noreferrer">Landing page ↗</a>`,
    /@/.test(p.email ?? '') && `<a class="btn secondary sm" href="mailto:${esc(p.email)}">Write e-mail</a>`,
    p.code && `<button type="button" class="btn secondary sm" data-copy="${esc(p.code)}">Copy code</button>`,
  ].filter(Boolean);
  // One card per topic; the menu on top jumps to them and shows which one you're looking at.
  const card = (id, title, hint, body, controls = '') => `<section class="ps-card" id="ps-${id}">
      <header><div><h3>${title}</h3><p>${hint}</p></div>${controls}</header>${body}</section>`;
  const menu = [['company', 'Company'], ['deal', 'Deal & code'], ['money', 'Money'], ['done', 'Done'], ['billing', 'Billing'], ['staff', 'Staff offer'], ['comment', 'Comment']];
  const m = openModal(
    p.id ? p.name : 'New partnership',
    `<form>
      <nav class="ps-menu" aria-label="Sections">${menu.map(([id, label]) => `<button type="button" data-go="${id}">${label}</button>`).join('')}</nav>
      ${card(
        'company',
        'Company',
        'Who they are and how to reach them',
        `${links.length ? `<div class="ps-links">${links.join('')}</div>` : ''}
        <div class="field"><span>Status</span><div class="chips wrap-chips" data-status>${PSHIP_STATUSES.map(
          (s) => `<button type="button" data-v="${s.value}" title="${esc(s.hint)}" aria-pressed="${status === s.value}">${s.label}</button>`
        ).join('')}</div></div>
        <div class="form-grid">
          ${input('name', 'Name *', 'required')}
          <label class="field"><span>Type</span><select class="input" name="category">${options(PSHIP_CATEGORIES, p.category, { empty: '–' })}</select></label>
          ${input('offer', 'What they do', 'placeholder="e.g. whale watching"')}
          ${input('email', 'E-mail', 'placeholder="one or more"')}
          ${input('website', 'Website', 'placeholder="e.g. krauma.is"')}
          ${input('landing_page', 'Our landing page', 'placeholder="page they made for our guests"')}
        </div>`
      )}
      ${card(
        'deal',
        'Deal & code',
        'What we get and what our guests get',
        `<div class="form-grid">
          ${input('commission', 'Commission to us (%)', 'placeholder="e.g. 10"')}
          ${input('discount', 'Discount for guests (%)', 'placeholder="e.g. 10"')}
          ${input('code', 'Discount code')}
          ${input('code_status', 'Code status', 'placeholder="e.g. active until April"')}
        </div>`
      )}
      ${card('money', 'Money', 'Commission and ads, year by year', '<div class="ps-money" data-year></div>', '<div class="chips" data-years></div>')}
      ${card('done', 'Done in <span data-done-year></span>', 'Tick what’s finished for the year', '<div class="ps-steps" data-steps></div>')}
      ${card(
        'billing',
        'Billing details',
        'Where the invoices go',
        `<div class="form-grid">
          ${input('company_id', 'Company ID (kennitala)')}
          ${input('billing_email', 'Billing e-mail')}
          ${input('invoicing', 'How often we invoice', 'placeholder="e.g. once a year"')}
          ${area('payment_note', 'Notes about payments', 2)}
        </div>`
      )}
      ${card(
        'staff',
        'Offer for our staff',
        'The perk our own people get',
        `<div class="form-grid">
          ${input('staff_discount', 'Staff discount', 'placeholder="e.g. 20% or free"')}
          ${input('staff_code', 'Staff code')}
          ${input('staff_request', 'Did we ask them?', 'placeholder="e.g. sent"')}
          ${area('staff_info', 'How it works', 3)}
        </div>`
      )}
      ${card('comment', 'Comment', 'Anything else worth knowing', `<textarea class="input" name="comment" rows="4" aria-label="Comment">${esc(p.comment ?? '')}</textarea>`)}
      ${
        admin
          ? `<footer class="ps-foot">${p.id ? `<button class="btn danger" type="button" data-remove>Delete</button><span class="muted small">updated ${esc(shortDate(p.updated_at?.slice(0, 10)))}</span>` : ''}
            <button class="btn" type="submit">${p.id ? 'Save' : 'Add partnership'}</button></footer>`
          : ''
      }
    </form>`
  );
  const modal = m.el.querySelector('.modal');
  modal.classList.add('ps-modal');
  const pill = document.createElement('span');
  modal.querySelector('.modal-head h2').after(pill);
  const drawPill = () => (pill.innerHTML = p.id ? badge(status) : '');
  drawPill();
  const form = m.el.querySelector('form');
  const $ = (sel) => m.el.querySelector(sel);

  // The year, payment and invoice inputs have no name, so they stay out of formData and are kept here.
  const inYear = (i) => !i.month || i.month.startsWith(year);
  const paidInput = (attrs, date) => `<input class="input ${date ? 'is-paid' : ''}" type="date" ${attrs} value="${esc(date ?? '')}" aria-label="Paid on" />`;
  const paidCellInput = (attrs, date) => `<label class="ps-date"><span>Paid on</span>${paidInput(attrs, date)}</label>`;
  const numInput = (attrs, n, label) => `<input class="input num" type="number" min="0" step="1" ${attrs} value="${esc(n ?? '')}" placeholder="ISK" aria-label="${label}" />`;
  const remove = (attr, n, label) => (admin ? `<button type="button" class="ps-x" ${attr}="${n}" aria-label="${label}" title="${label}">×</button>` : '<span></span>');
  const drawYear = () => {
    const y = byYear[year] ?? {};
    const payments = commissionPayments(y);
    const shown = invoices.map((i, n) => ({ ...i, n })).filter(inYear);
    $('[data-years]').innerHTML = years.map((x) => `<button type="button" data-y="${x}" aria-pressed="${x === year}">${x}</button>`).join('');
    $('[data-done-year]').textContent = year;
    $('[data-steps]').innerHTML = PSHIP_STEPS.map((s) => `<label class="ps-step"><input type="checkbox" data-m="${s.value}" ${y[s.value] ? 'checked' : ''} /> ${s.label}</label>`).join('');
    $('[data-year]').innerHTML = `<div class="ps-box">
        <div class="ps-box-head"><h4>Commission ${year}</h4><span class="small" data-open-sum="commission"></span></div>
        <label class="field"><span>Total (ISK)</span>${numInput('data-m="commission"', y.commission, 'Commission total in ISK')}</label>
        ${
          payments.length
            ? `<ul class="ps-rows payments"><li class="head"><span>Payment</span><span>Paid on</span><span>Note</span></li>${payments
                .map(
                  (x, n) => `<li>
                    ${numInput(`data-p="${n}" data-k="amount"`, x.amount, 'Payment in ISK')}
                    ${paidCellInput(`data-p="${n}" data-k="paid"`, x.paid)}
                    <input class="input wide" data-p="${n}" data-k="note" value="${esc(x.note ?? '')}" placeholder="e.g. May–August" aria-label="Note" />
                    ${remove('data-del-payment', n, 'Remove payment')}
                  </li>`
                )
                .join('')}</ul>`
            : ''
        }
        ${admin ? '<button type="button" class="link-btn" data-add-payment>+ Add payment</button>' : ''}
      </div>
      <div class="ps-box">
        <div class="ps-box-head"><h4>Ads ${year}</h4><span class="small" data-open-sum="ad"></span></div>
        <div class="form-grid">
          <label class="field"><span>Total (ISK)</span>${numInput('data-m="ad"', y.ad, 'Ads total in ISK')}</label>
          ${shown.length ? '' : `<label class="field"><span>Paid on</span>${paidInput('data-m="ad_paid"', y.ad_paid)}</label>`}
        </div>
        ${
          shown.length
            ? `<ul class="ps-rows invoices"><li class="head"><span>Invoice for</span><span>Amount</span><span>Sent</span><span>Paid on</span></li>${shown
                .map(
                  (i) => `<li>
                    <input class="input" type="month" data-i="${i.n}" data-k="month" value="${esc(i.month)}" aria-label="Month" required />
                    ${numInput(`data-i="${i.n}" data-k="amount"`, i.amount, 'Amount in ISK')}
                    <label class="check"><input type="checkbox" data-i="${i.n}" data-k="sent" ${i.sent ? 'checked' : ''} aria-label="Sent" /><span>Sent</span></label>
                    ${paidCellInput(`data-i="${i.n}" data-k="paid"`, i.paid)}
                    ${remove('data-del-invoice', i.n, 'Remove invoice')}
                    ${i.note ? `<span class="muted small note">${esc(i.note)}</span>` : ''}
                  </li>`
                )
                .join('')}</ul>`
            : ''
        }
        ${admin ? '<button type="button" class="link-btn" data-add-invoice>+ Add invoice</button>' : ''}
      </div>`;
    drawOpen();
  };
  const drawOpen = () => {
    for (const kind of ['commission', 'ad']) {
      const s = pshipPaid({ years: byYear, invoices: invoices.filter((i) => i.month) }, year, kind);
      $(`[data-open-sum="${kind}"]`).innerHTML = s.amount ? paidLine(s.paid, s.amount) : '';
    }
  };
  // The year's payments as a list that can be edited (takes over the old single paid date).
  const editPayments = () => {
    const y = (byYear[year] ??= {});
    y.payments = commissionPayments(y);
    delete y.commission_paid;
    return y;
  };
  drawYear();

  // The menu follows the scroll: the active section is the last one that reached the top.
  const cards = [...m.el.querySelectorAll('.ps-card')];
  const nav = $('.ps-menu');
  let picked = null; // a clicked section stays marked, even one too close to the end to reach the top
  const spy = () => {
    const line = nav.getBoundingClientRect().bottom + 40;
    const atEnd = modal.scrollTop > 0 && modal.scrollTop + modal.clientHeight >= modal.scrollHeight - 4;
    const now = picked ?? (atEnd ? cards.at(-1) : (cards.filter((c) => c.getBoundingClientRect().top <= line).at(-1) ?? cards[0]));
    nav.querySelectorAll('button').forEach((b) => {
      const on = `ps-${b.dataset.go}` === now.id;
      if (on && b.getAttribute('aria-current') !== 'true') nav.scrollTo({ left: b.offsetLeft - nav.clientWidth / 2 + b.offsetWidth / 2 });
      b.setAttribute('aria-current', String(on));
    });
    cards.forEach((c) => c.classList.toggle('now', c === now));
  };
  modal.addEventListener('scroll', spy, { passive: true });
  for (const e of ['wheel', 'touchmove', 'keydown', 'pointerdown']) modal.addEventListener(e, () => (picked = null), { passive: true });
  spy();

  form.addEventListener('input', (e) => {
    const t = e.target;
    const val = t.type === 'checkbox' ? t.checked : t.type === 'number' ? (t.value === '' ? null : Number(t.value)) : t.value;
    if (t.dataset.m) (byYear[year] ??= {})[t.dataset.m] = val;
    else if (t.dataset.p) {
      const y = editPayments();
      y.payments[t.dataset.p][t.dataset.k] = val;
      // Payments can't add up to more than the total, so the total follows.
      const sum = y.payments.reduce((n, x) => n + (x.amount ?? 0), 0);
      if (sum > (y.commission ?? 0)) form.querySelector('[data-m="commission"]').value = y.commission = sum;
    } else if (t.dataset.i) invoices[t.dataset.i][t.dataset.k] = val;
    if (t.dataset.m || t.dataset.p || t.dataset.i) drawOpen();
    if (t.type === 'date') t.classList.toggle('is-paid', !!val);
  });
  form.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    if (d.go) {
      picked = $(`#ps-${d.go}`);
      picked.scrollIntoView({ behavior: 'smooth' });
      spy();
    } else if (d.v) {
      status = d.v;
      drawPill();
      m.el.querySelectorAll('[data-status] button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    } else if (d.y) {
      year = d.y;
      drawYear();
    } else if (d.copy) {
      await copyText(d.copy);
      toast('Code copied');
    } else if ('addPayment' in d) {
      // Starts with what's still missing to the total.
      const y = editPayments();
      const rest = (y.commission ?? 0) - y.payments.reduce((n, x) => n + (x.amount ?? 0), 0);
      y.payments.push({ amount: rest > 0 ? rest : null, paid: null, note: null });
      drawYear();
    } else if (d.delPayment) {
      editPayments().payments.splice(Number(d.delPayment), 1);
      drawYear();
    } else if ('addInvoice' in d) {
      // The month after the year's last one, for the same amount (after December: next year's tab).
      const last = invoices.filter((i) => i.month?.startsWith(year)).sort((x, y) => x.month.localeCompare(y.month)).at(-1);
      const [y, mo] = (last?.month ?? '').split('-').map(Number);
      const next = !last ? (year === String(thisYear) ? month : `${year}-01`) : mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
      invoices.push({ month: next, amount: last?.amount ?? null, sent: false });
      year = next.slice(0, 4);
      if (!years.includes(year)) years.push(year);
      drawYear();
    } else if (d.delInvoice) {
      invoices.splice(Number(d.delInvoice), 1);
      drawYear();
    } else if ('remove' in d) {
      if (!confirm(`Delete ${p.name}?`)) return;
      try {
        await api(`/api/partnerships?id=${p.id}`, { method: 'DELETE' });
        m.close();
        refresh();
      } catch (err) {
        toast(err.message, 'error');
      }
    }
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!admin) return;
    try {
      await api('/api/partnerships', { method: 'POST', body: { ...formData(form), id: p.id, status, years: byYear, invoices } });
      m.close();
      toast(p.id ? 'Saved' : 'Partnership added');
      refresh();
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}

// Commission per year in the file, and what moves out of this year because it was earned last year.
function moneyPreview(items) {
  const sums = {};
  for (const i of items) for (const [y, x] of Object.entries(i.years)) if (x.commission) sums[y] = (sums[y] ?? 0) + x.commission;
  const moved = items.filter((i) => i.moved);
  const { from, to } = moved[0]?.moved ?? {};
  return `<p class="small" style="margin-top:10px">Commission: ${Object.entries(sums).map(([y, n]) => `<b>${y}</b> ${money(n, 'ISK')}`).join(' · ')}</p>${
    moved.length
      ? `<p class="muted small">${money(moved.reduce((n, i) => n + i.moved.amount, 0), 'ISK')} in the ${from} amounts was earned in ${to}, so it counts as ${to} (${moved.map((i) => esc(i.name)).join(', ')}).</p>`
      : ''
  }`;
}

// ── Import of the "PARTNERSHIPS - FYRIRTÆKI" workbook ──────────
function importModal(refresh) {
  let items = [];
  const m = openModal(
    'Import partnerships spreadsheet',
    `<div class="stack">
      <p class="muted">Upload the PARTNERSHIPS Excel file. All its tabs are merged into one record per company.
      Importing again only adds new companies and fills empty fields – what you changed here stays.</p>
      <label class="drop"><b data-file-label>Choose the Excel file</b><span>.xlsx</span><input type="file" accept=".xlsx,.xls,.ods" hidden data-file /></label>
      <div data-preview></div>
      <button class="btn block" data-run disabled>Import</button>
    </div>`
  );
  const run = m.el.querySelector('[data-run]');
  m.el.querySelector('[data-file]').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const X = await import(XLSX);
      const wb = X.read(await file.arrayBuffer());
      items = parsePartnershipBook(wb.SheetNames.map((name) => ({ name, rows: X.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: '', raw: true }) })));
      m.el.querySelector('[data-file-label]').textContent = file.name;
      m.el.querySelector('[data-preview]').innerHTML = items.length
        ? `<div class="flags">${PSHIP_STATUSES.map((s) => ({ ...s, n: items.filter((i) => i.status === s.value).length }))
            .filter((s) => s.n)
            .map((s) => `<span class="cphase ps-${s.value}">${s.n} ${esc(s.label)}</span>`)
            .join('')}</div>${moneyPreview(items)}`
        : '<p class="muted">No companies found – is this the PARTNERSHIPS file?</p>';
      run.disabled = !items.length;
      run.textContent = items.length ? `Import ${items.length} companies` : 'Import';
    } catch (err) {
      toast(err.message, 'error');
    }
  });
  run.addEventListener('click', async () => {
    run.disabled = true;
    try {
      const r = await api('/api/partnerships', { method: 'POST', body: { import: items } });
      m.close();
      toast(`${r.added} added, ${r.updated} updated${r.check?.length ? `. Check the commission of: ${r.check.join(', ')}` : ''}`);
      refresh();
    } catch (err) {
      toast(err.message, 'error');
      run.disabled = false;
    }
  });
}
