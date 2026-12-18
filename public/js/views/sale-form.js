// Add a sale by hand, or change / delete one that was added by hand. Sales imported from Caren
// are only shown. The amount is converted to EUR and ISK with the ECB rate of the booking date,
// exactly like an import.
import { codeKey, convert, daysBetween, parseNumber, today } from '../lib.js';
import { api, clearSalesCache, currency, fetchDailyRates, state, userById } from '../store.js';
import { esc, formData, fullDate, money, openModal, options, toast } from '../util.js';

const OTHER = '__other';

// Everyone who can bring a booking: hotels with a code, and front-line people.
export function sourceOptions(partners = [], affiliates = []) {
  const hotels = new Map(partners.map((p) => [p.id, p]));
  const people = affiliates
    .filter((a) => a.code && a.status !== 'inactive')
    .map((a) => ({ value: a.code, label: `${a.name}${hotels.get(a.partner_id) ? ` · ${hotels.get(a.partner_id).name}` : ''} (${a.code})` }));
  const places = partners.filter((p) => p.affiliate_code?.trim()).map((p) => ({ value: p.affiliate_code.trim(), label: `${p.name} (${p.affiliate_code.trim()})` }));
  const byName = (a, b) => a.label.localeCompare(b.label);
  return { people: people.sort(byName), places: places.sort(byName) };
}

// EUR / ISK for one amount on one day. Falls back to today's cached rate between EUR and ISK.
async function convertOne(amount, cur, date) {
  try {
    return convert(amount, cur, date, await fetchDailyRates(date, date, [cur]));
  } catch (err) {
    if (cur !== 'EUR' && cur !== 'ISK') throw err;
    if (!currency.rate) throw new Error('Could not load the exchange rate. Check the connection and try again.');
    return convert(amount, cur, date, { [today()]: { ISK: currency.rate } });
  }
}

export function saleModal(sale, onSaved) {
  const editing = !!sale;
  const s = sale ?? { booking_date: today(), brand: 'car', currency: 'EUR' };
  const { people, places } = sourceOptions(state.partners, state.affiliates);
  const known = new Set([...people, ...places].map((o) => codeKey(o.value)));
  const code = s.affiliate_code?.trim() ?? '';
  const choice = !code ? '' : known.has(codeKey(code)) ? [...people, ...places].find((o) => codeKey(o.value) === codeKey(code)).value : OTHER;
  const by = editing ? userById(s.entered_by) : null;

  const m = openModal(
    editing ? 'Manual sale' : 'Add sale',
    `<form novalidate>
      <div class="form-grid">
        <label class="field"><span>Brand *</span><select class="input" name="brand">${options(
          [
            { value: 'car', label: 'Go Car Rentals' },
            { value: 'camper', label: 'Go Campers' },
          ],
          s.brand
        )}</select></label>
        <label class="field"><span>Booked on *</span><input class="input" type="date" name="booking_date" required max="${today()}" value="${esc(s.booking_date)}" /></label>
        <label class="field"><span>Amount *</span><input class="input num" name="amount" inputmode="decimal" required placeholder="0" value="${esc(s.amount ?? '')}" /></label>
        <label class="field"><span>Currency</span><select class="input" name="currency">${options(['EUR', 'ISK', 'USD', 'GBP'], s.currency)}</select></label>
      </div>
      <label class="field"><span>Who brought the customer</span><select class="input" name="source">
        <option value="">Direct / no affiliate</option>
        ${people.length ? `<optgroup label="Front-line people">${options(people, choice)}</optgroup>` : ''}
        ${places.length ? `<optgroup label="Hotels &amp; partners">${options(places, choice)}</optgroup>` : ''}
        <option value="${OTHER}"${choice === OTHER ? ' selected' : ''}>Other code…</option>
      </select></label>
      <label class="field" data-other ${choice === OTHER ? '' : 'hidden'}><span>Affiliate code</span><input class="input mono" name="other_code" value="${esc(choice === OTHER ? code : '')}" placeholder="Exactly as on the booking" /></label>
      <div class="form-grid">
        <label class="field"><span>Pickup</span><input class="input" type="date" name="pickup_date" value="${esc(s.pickup_date ?? '')}" /></label>
        <label class="field"><span>Return</span><input class="input" type="date" name="return_date" value="${esc(s.return_date ?? '')}" /></label>
        <label class="field"><span>Vehicle</span><input class="input" name="vehicle" value="${esc(s.vehicle ?? '')}" placeholder="Dacia Duster 4x4" /></label>
        <label class="field"><span>Customer country</span><input class="input" name="customer_country" value="${esc(s.customer_country ?? '')}" placeholder="Germany" /></label>
      </div>
      <label class="field"><span>Customer</span><input class="input" name="customer" value="${esc(s.customer ?? '')}" placeholder="Name, e-mail or phone" /></label>
      <label class="field"><span>Booking number</span><input class="input mono" name="booking_ref" value="${esc(s.booking_ref ?? '')}" placeholder="Leave empty to create one" />
        <small>If the booking is also in Caren, enter its Caren number: the next import then updates this sale instead of counting it twice.</small></label>
      <label class="field"><span>Note</span><textarea class="input" name="note" rows="2" placeholder="Paid at the office, phone booking…">${esc(s.note ?? '')}</textarea></label>
      <label class="check"><input type="checkbox" name="is_cancelled" ${s.is_cancelled ? 'checked' : ''} /> Cancelled (kept, but not counted)</label>
      <p class="muted small" data-preview style="margin:10px 0 0"></p>
      <button class="btn block" type="submit">${editing ? 'Save' : 'Add sale'}</button>
      ${editing ? `<p class="muted small" style="margin-top:10px">Added by hand${by ? ` by ${esc(by.name)}` : ''} · ${fullDate(s.imported_at)}</p>
        <button type="button" class="btn danger block" data-delete style="margin-top:8px">Delete this sale</button>` : ''}
    </form>`
  );
  m.el.querySelector('.modal').classList.add('narrow');
  const form = m.el.querySelector('form');
  const preview = form.querySelector('[data-preview]');

  // Rental length and the other currency, as you type.
  const show = () => {
    const f = formData(form);
    const n = parseNumber(f.amount);
    const parts = [];
    if (f.pickup_date && f.return_date && f.return_date >= f.pickup_date) parts.push(`${Math.max(1, daysBetween(f.pickup_date, f.return_date))} rental days`);
    if (n && currency.rate && (f.currency === 'EUR' || f.currency === 'ISK'))
      parts.push(`≈ ${f.currency === 'EUR' ? money(n * currency.rate, 'ISK') : money(n / currency.rate, 'EUR')} at today’s rate`);
    preview.textContent = parts.join(' · ');
  };
  form.addEventListener('input', show);
  show();
  form.querySelector('[name=source]').addEventListener('change', (e) => {
    form.querySelector('[data-other]').hidden = e.target.value !== OTHER;
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = formData(form);
    const amount = parseNumber(f.amount);
    const problem =
      !f.booking_date ? 'Booking date is required'
      : f.booking_date > today() ? 'The booking date can’t be in the future'
      : !(amount > 0) ? 'Enter the amount'
      : f.pickup_date && f.return_date && f.return_date < f.pickup_date ? 'Return is before pickup'
      : f.source === OTHER && !f.other_code.trim() ? 'Enter the affiliate code'
      : null;
    if (problem) return toast(problem, 'error');
    const button = form.querySelector('[type=submit]');
    button.disabled = true;
    button.textContent = 'Saving…';
    try {
      const body = {
        ...f,
        amount,
        affiliate_code: f.source === OTHER ? f.other_code.trim() : f.source,
        ...(await convertOne(amount, f.currency, f.booking_date)),
      };
      const saved = await api('/api/sales', { method: 'PUT', body: { sale: body, original_ref: editing ? s.booking_ref : undefined } });
      clearSalesCache();
      m.close();
      toast((editing ? 'Sale saved' : `Sale ${saved.booking_ref} added`) + (saved.estimates_replaced ? ` · replaces ${saved.estimates_replaced} estimated ${saved.estimates_replaced === 1 ? 'row' : 'rows'} from the affiliate report` : ''));
      onSaved(saved);
    } catch (err) {
      toast(err.message, 'error');
      button.disabled = false;
      button.textContent = editing ? 'Save' : 'Add sale';
    }
  });

  form.querySelector('[data-delete]')?.addEventListener('click', async () => {
    if (!confirm(`Delete sale ${s.booking_ref}?`)) return;
    try {
      await api(`/api/sales?ref=${encodeURIComponent(s.booking_ref)}`, { method: 'DELETE' });
      clearSalesCache();
      m.close();
      toast('Sale deleted');
      onSaved(null);
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}
