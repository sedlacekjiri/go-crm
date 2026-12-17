// Partner validation + save, shared by /api/partners and /api/activities.

import { codeOwner, int, isDate, now, oneOf, str, uuid } from './db.js';

export const TYPES = ['hotel', 'guesthouse', 'hostel', 'campsite', 'airbnb', 'ota', 'cafe', 'other'];
const STAGES = ['new', 'contacted', 'in_talks', 'accepted', 'declined', 'on_hold'];

const FIELDS = {
  name: (v) => str(v, 200),
  chain: (v) => str(v, 100),
  type: (v) => oneOf(v, TYPES, 'hotel'),
  area: (v) => str(v, 100),
  address: (v) => str(v, 300),
  website: (v) => str(v, 300),
  phone: (v) => str(v, 60),
  email: (v) => str(v, 200),
  rooms: (v) => int(v, 0, 100000),
  stars: (v) => int(v, 1, 5),
  stage: (v) => oneOf(v, STAGES, 'new'),
  interest: (v) => int(v, 1, 3),
  affiliate_code: (v) => str(v, 100),
  affiliate_url: (v) => str(v, 500),
  next_follow_up: (v) => (isDate(v) ? v : null),
  welcome_sent: (v) => (isDate(v) ? v : null),
  welcome_reply: (v) => (isDate(v) ? v : null),
  flyers_a4: (v) => (isDate(v) ? v : null),
  flyers_a5: (v) => (isDate(v) ? v : null),
  declined_reason: (v) => str(v, 500),
  notes: (v) => str(v, 5000),
};

// Applies the allowed fields from body onto a partner row (used by activities.js too).
// options.visitLogged: the caller has just logged the visit itself (activities.js).
// options.flyersLogged: the caller's own activity already says flyers were left.
export async function savePartner(db, body, { visitLogged = false, flyersLogged = false } = {}) {
  const existing = body.id ? await db.prepare('SELECT * FROM partners WHERE id = ?').bind(body.id).first() : null;
  if (body.id && !existing) return { error: 'Partner not found', status: 404 };
  const row = existing ? { ...existing } : { id: uuid(), created_at: now(), stage: 'new', type: 'hotel' };
  for (const [key, clean] of Object.entries(FIELDS)) {
    if (key in body) row[key] = clean(body[key]);
  }
  if (!row.name) return { error: 'Name is required', status: 400 };
  // A new name or address means the map pin has to be looked up again.
  if (existing && (row.name !== existing.name || row.address !== existing.address)) row.lat = row.lng = row.geo_status = null;
  if (row.stage === 'accepted' && !row.accepted_at) row.accepted_at = now().slice(0, 10);
  row.updated_at = now();

  if (row.affiliate_code) {
    const owner = await codeOwner(db, row.affiliate_code, { partnerId: row.id });
    if (owner) return { error: `Affiliate code "${row.affiliate_code}" is already used by ${owner}.`, status: 409 };
  }

  const cols = Object.keys(row);
  await db
    .prepare(
      `INSERT INTO partners (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})
       ON CONFLICT(id) DO UPDATE SET ${cols.filter((c) => c !== 'id').map((c) => `${c} = excluded.${c}`).join(', ')}`
    )
    .bind(...cols.map((c) => row[c] ?? null))
    .run();

  // Leaving "To visit" means you've been there: record a visit (unless one is already logged
  // that day), so it counts in Goals and the visit history, and tick off any planned visit.
  // body.visited_on: the day it actually happened, when it's confirmed later.
  const visitedOn = isDate(body.visited_on) && body.visited_on <= now().slice(0, 10) ? body.visited_on : null;
  if (!visitLogged && (!existing || existing.stage === 'new') && row.stage !== 'new') await recordVisit(db, row.id, visitedOn, str(body.visit_note, 5000));
  // Going on hold is noted in the activity history with the reason and when to talk again.
  if (row.stage === 'on_hold' && existing?.stage !== 'on_hold') {
    const summary = ['On hold', row.declined_reason, row.next_follow_up && `talk again ${row.next_follow_up.split('-').reverse().join('.')}`].filter(Boolean).join(' – ');
    await db.prepare(`INSERT INTO activities (id, partner_id, type, happened_at, summary, created_at) VALUES (?, ?, 'note', ?, ?, ?)`).bind(uuid(), row.id, now(), summary, now()).run();
  }
  // Leaving flyers goes into the history too (unless it was logged with an activity).
  const left = ['A4', 'A5'].filter((size) => {
    const day = row[`flyers_${size.toLowerCase()}`];
    return day && day !== existing?.[`flyers_${size.toLowerCase()}`];
  });
  if (left.length && !flyersLogged) {
    const day = row[`flyers_${left[0].toLowerCase()}`];
    const at = day === now().slice(0, 10) ? now() : `${day}T12:00:00.000Z`;
    await db
      .prepare(`INSERT INTO activities (id, partner_id, type, happened_at, tags, created_at) VALUES (?, ?, 'other', ?, ?, ?)`)
      .bind(uuid(), row.id, at, JSON.stringify(left.map((size) => `${size} flyers left`)), now())
      .run();
  }
  return { partner: row };
}

export async function recordVisit(db, partnerId, visitedOn = null, note = null) {
  const today = now().slice(0, 10);
  const day = visitedOn ?? today;
  const already = await db
    .prepare(`SELECT 1 FROM activities WHERE partner_id = ? AND type IN ('visit', 'meeting') AND substr(happened_at, 1, 10) = ?`)
    .bind(partnerId, day)
    .first();
  if (already) return;
  const t = now();
  const at = day === today ? t : `${day}T12:00:00.000Z`;
  await db.batch([
    db
      .prepare(`INSERT INTO activities (id, partner_id, type, happened_at, summary, created_at) VALUES (?, ?, 'visit', ?, ?, ?)`)
      .bind(uuid(), partnerId, at, note || 'Marked as visited', t),
    // Planned visits up to today are this visit, even when it's confirmed a few days late.
    db.prepare(`UPDATE tasks SET done = 1, done_at = ? WHERE partner_id = ? AND type = 'visit' AND done = 0 AND due_date <= ?`).bind(t, partnerId, today),
  ]);
}
