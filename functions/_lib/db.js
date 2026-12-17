// Shared helpers for the /api functions: JSON responses, password check, D1 schema.

export function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}

export const bad = (message, status = 400) => json({ error: message }, status);

// Constant-time string compare so the password can't be guessed by timing.
export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ── Who is asking ─────────────────────────────────────────────
// Every request carries "Authorization: Bearer <token>". The token is either
//   • a session token from /api/auth/login (team members, and the owner), or
//   • the ADMIN_PASSWORD itself → the owner account (older browsers that stored the password), or
//   • the VIEWER_PASSWORD → read-only access to everything.
// Roles: owner (you, everything + team), admin (everything + team), member (edits its sections),
// viewer (reads its sections). Sections: 'sales', 'marketing' – the menu groups.
export const SECTIONS = ['sales', 'marketing'];
export const OWNER_ID = 'owner';

const encoder = new TextEncoder();
const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
export const sha256 = async (text) => toHex(await crypto.subtle.digest('SHA-256', encoder.encode(text)));
export const randomToken = () => {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

// PBKDF2 (100 000 rounds – the maximum Cloudflare Workers allow) with a random salt.
export async function hashPassword(password, salt = toHex(crypto.getRandomValues(new Uint8Array(16)))) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode(salt), iterations: 100000 }, key, 256);
  return `${salt}:${toHex(bits)}`;
}
export async function checkPassword(password, stored) {
  if (!stored || !password) return false;
  const [salt] = stored.split(':');
  return safeEqual(await hashPassword(password, salt), stored);
}

export const parseSections = (v) => {
  try {
    const list = JSON.parse(v ?? '[]');
    return Array.isArray(list) ? list.filter((s) => SECTIONS.includes(s)) : [];
  } catch {
    return [];
  }
};

// Public shape of a user (never the password hash).
export const publicUser = (u) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  photo: u.photo ?? null,
  role: u.role,
  sections: u.role === 'owner' || u.role === 'admin' ? [...SECTIONS] : parseSections(u.sections),
  active: u.active !== 0,
});

// The owner account always exists (created on first use) and signs in with ADMIN_PASSWORD.
export async function ownerUser(db) {
  let u = await db.prepare('SELECT * FROM users WHERE id = ?').bind(OWNER_ID).first();
  if (!u) {
    const t = now();
    await db.prepare(`INSERT INTO users (id, name, role, sections, active, created_at, updated_at) VALUES (?, 'Admin', 'owner', ?, 1, ?, ?)`).bind(OWNER_ID, JSON.stringify(SECTIONS), t, t).run();
    u = await db.prepare('SELECT * FROM users WHERE id = ?').bind(OWNER_ID).first();
  }
  return u;
}

async function userFromToken(env, token) {
  const db = env.DB;
  if (!token) return null;
  if (safeEqual(token, env.ADMIN_PASSWORD)) return ownerUser(db);
  if (env.VIEWER_PASSWORD && safeEqual(token, env.VIEWER_PASSWORD)) {
    return { id: 'viewer', name: 'Viewer', role: 'viewer', sections: JSON.stringify(SECTIONS), active: 1 };
  }
  const row = await db
    .prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`)
    .bind(await sha256(token), now())
    .first();
  return row ?? null;
}

// Who sees a task: planned visits are Sales; to-dos follow their category – and you always see
// the ones assigned to you or created by you.
export function canSeeTask(t, auth) {
  if (t.type === 'visit') return auth.has('sales');
  if (auth.has(t.category || 'sales')) return true;
  return t.assignee_id === auth.user.id || t.created_by === auth.user.id || hasSubtaskFor(t, auth.user.id) || parseList(t.followers).includes(auth.user.id);
}

// A JSON list of ids stored in a text column (task followers, comment mentions).
export function parseList(v) {
  try {
    const list = typeof v === 'string' ? JSON.parse(v) : v;
    return Array.isArray(list) ? list.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

// What another team member could see, for checking @mentions: a stand-in for their auth context.
export const authFor = (u) => {
  const p = publicUser(u);
  return { user: p, role: p.role, has: (sec) => p.sections.includes(sec) };
};

// Events: the section's people see them, plus whoever created them or is invited.
const eventPeople = (e) => {
  try {
    const list = typeof e.attendees === 'string' ? JSON.parse(e.attendees) : e.attendees;
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
};
export const canSeeEvent = (e, auth) => auth.has(e.category || 'sales') || e.created_by === auth.user.id || eventPeople(e).includes(auth.user.id);
export const canEditEvent = (e, auth) => auth.role !== 'viewer' && (auth.canEdit(e.category || 'sales') || e.created_by === auth.user.id);
export const parseAttendees = eventPeople;

// Someone is responsible for one of the task's subtasks.
export function hasSubtaskFor(t, userId) {
  const list = typeof t.subtasks === 'string' ? parseSubtasks(t.subtasks) : t.subtasks ?? [];
  return list.some((s) => s.assignee_id === userId);
}

// The people subtasks are assigned to must be active team members. Returns an error text or null.
export async function checkSubtaskPeople(db, json) {
  const ids = [...new Set(parseSubtasks(json).map((s) => s.assignee_id).filter(Boolean))];
  if (!ids.length) return null;
  const { results } = await db.prepare(`SELECT id FROM users WHERE active = 1 AND id IN (${ids.map(() => '?').join(', ')})`).bind(...ids).all();
  return results.length === ids.length ? null : 'A subtask is assigned to someone who isn’t in the team';
}

// Notes are personal. Notes from before accounts existed belong to the owner.
// Who may change a task (and its files): its section's editors, or the person it's assigned to.
export function canEditTask(t, auth) {
  if (auth.role === 'viewer') return false;
  if (t.type === 'visit') return auth.canEdit('sales');
  return auth.canEdit(t.category || 'sales') || t.assignee_id === auth.user.id || hasSubtaskFor(t, auth.user.id);
}

export const ownsNote = (n, auth) => (n.created_by ?? OWNER_ID) === auth.user.id;

// Returns an auth context { user, role, sections, canEdit(section), isTeamAdmin } or an error Response.
//   write:   needs an editing role (not viewer)
//   section: needs access to that section ('sales' / 'marketing')
//   team:    needs owner/admin (managing users)
export async function authorize(request, env, { write = false, section = null, team = false } = {}) {
  if (!env.ADMIN_PASSWORD) {
    return bad('ADMIN_PASSWORD is not set in Cloudflare Pages → Settings → Variables and Secrets.', 503);
  }
  if (!env.DB) return bad('The D1 database is not bound (Cloudflare Pages → Settings → Bindings).', 503);
  await ensureSchema(env.DB);
  const header = request.headers.get('authorization') || '';
  const user = await userFromToken(env, header.startsWith('Bearer ') ? header.slice(7) : '');
  if (!user) {
    await new Promise((r) => setTimeout(r, 400)); // slow down guessing
    return bad('Please log in again', 401);
  }
  // "Last active" on the Team page: people stay logged in for months, so record use, not logins
  // (at most once every 15 minutes, to keep writes down).
  if (user.id !== 'viewer' && (!user.last_login || Date.now() - Date.parse(user.last_login) > 15 * 60 * 1000)) {
    await env.DB.prepare('UPDATE users SET last_login = ? WHERE id = ?').bind(now(), user.id).run();
  }
  const pub = publicUser(user);
  const ctx = {
    user: pub,
    role: pub.role,
    sections: pub.sections,
    isTeamAdmin: pub.role === 'owner' || pub.role === 'admin',
    has: (s) => pub.sections.includes(s),
    canEdit: (s) => pub.role !== 'viewer' && (!s || pub.sections.includes(s)),
  };
  if (section && !ctx.has(section)) return bad('You don’t have access to this section', 403);
  if (write && !ctx.canEdit(section)) return bad('View-only access', 403);
  if (team && !ctx.isTeamAdmin) return bad('Only an admin can manage the team', 403);
  return ctx;
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS partners (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'hotel',
    area TEXT, address TEXT, website TEXT, phone TEXT, email TEXT,
    rooms INTEGER, stars INTEGER,
    stage TEXT NOT NULL DEFAULT 'new',
    interest INTEGER,
    affiliate_code TEXT, affiliate_url TEXT,
    next_follow_up TEXT, accepted_at TEXT, declined_reason TEXT, notes TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS partners_code ON partners (lower(affiliate_code)) WHERE affiliate_code IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS contacts (
    id TEXT PRIMARY KEY,
    partner_id TEXT NOT NULL,
    name TEXT NOT NULL, role TEXT, email TEXT, phone TEXT,
    is_primary INTEGER NOT NULL DEFAULT 0,
    notes TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS contacts_partner ON contacts (partner_id)`,
  `CREATE TABLE IF NOT EXISTS activities (
    id TEXT PRIMARY KEY,
    partner_id TEXT NOT NULL,
    contact_id TEXT,
    type TEXT NOT NULL DEFAULT 'visit',
    happened_at TEXT NOT NULL,
    summary TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS activities_partner ON activities (partner_id, happened_at)`,
  // Our own activity types (e.g. "Staff training", "Brochure restock"), next to the built-in ones.
  `CREATE TABLE IF NOT EXISTS activity_types (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS activity_types_label ON activity_types (lower(label))`,
  `CREATE TABLE IF NOT EXISTS sales (
    booking_ref TEXT PRIMARY KEY,
    booking_date TEXT NOT NULL,
    pickup_date TEXT, return_date TEXT,
    brand TEXT, vehicle TEXT, rental_days INTEGER,
    amount REAL NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'EUR',
    amount_eur REAL NOT NULL DEFAULT 0,
    amount_isk REAL NOT NULL DEFAULT 0,
    fx_eur_isk REAL,
    affiliate_code TEXT,
    status TEXT,
    is_cancelled INTEGER NOT NULL DEFAULT 0,
    customer_country TEXT,
    imported_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS sales_date ON sales (booking_date)`,
  `CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL DEFAULT 'todo',
    title TEXT,
    partner_id TEXT,
    due_date TEXT NOT NULL,
    due_time TEXT,
    notes TEXT,
    done INTEGER NOT NULL DEFAULT 0,
    done_at TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS tasks_due ON tasks (done, due_date)`,
  `CREATE INDEX IF NOT EXISTS tasks_partner ON tasks (partner_id, done)`,
  `CREATE TABLE IF NOT EXISTS posts (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    brand TEXT,
    channels TEXT,
    format TEXT,
    theme TEXT,
    status TEXT NOT NULL DEFAULT 'idea',
    publish_date TEXT,
    publish_time TEXT,
    caption TEXT,
    media_url TEXT,
    post_url TEXT,
    notes TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS posts_date ON posts (publish_date)`,
  `CREATE TABLE IF NOT EXISTS review_places (
    place_id TEXT PRIMARY KEY,
    label TEXT,
    name TEXT,
    address TEXT,
    maps_uri TEXT,
    rating REAL,
    rating_count INTEGER,
    fetched_at TEXT,
    error TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS review_snapshots (
    place_id TEXT NOT NULL,
    day TEXT NOT NULL,
    rating REAL,
    rating_count INTEGER,
    PRIMARY KEY (place_id, day)
  )`,
  `CREATE TABLE IF NOT EXISTS reviews (
    id TEXT PRIMARY KEY,
    place_id TEXT NOT NULL,
    rating INTEGER,
    text TEXT,
    language TEXT,
    author TEXT,
    author_uri TEXT,
    author_photo TEXT,
    published_at TEXT,
    review_uri TEXT,
    first_seen TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS reviews_place ON reviews (place_id, published_at)`,
  `CREATE TABLE IF NOT EXISTS affiliates (
    id TEXT PRIMARY KEY,
    partner_id TEXT,
    name TEXT NOT NULL,
    role TEXT, email TEXT, phone TEXT,
    code TEXT NOT NULL,
    url TEXT,
    commission_type TEXT NOT NULL DEFAULT 'percent',
    commission_value REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'offered',
    confirmed_at TEXT,
    card_given_at TEXT,
    notes TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS affiliates_code ON affiliates (lower(code))`,
  `CREATE TABLE IF NOT EXISTS payouts (
    id TEXT PRIMARY KEY,
    affiliate_id TEXT NOT NULL,
    amount_eur REAL NOT NULL,
    paid_at TEXT NOT NULL,
    note TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS payouts_affiliate ON payouts (affiliate_id)`,
  `CREATE TABLE IF NOT EXISTS notes (
    id TEXT PRIMARY KEY,
    text TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT 'yellow',
    pinned INTEGER NOT NULL DEFAULT 0,
    category TEXT,
    partner_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS google_auth (
    id TEXT PRIMARY KEY,
    email TEXT,
    refresh_token TEXT NOT NULL,
    connected_at TEXT NOT NULL,
    last_sync TEXT,
    error TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS gbp_locations (
    name TEXT PRIMARY KEY,
    account TEXT NOT NULL,
    title TEXT,
    address TEXT,
    place_id TEXT,
    label TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    synced_at TEXT,
    total INTEGER,
    average REAL
  )`,
  `CREATE TABLE IF NOT EXISTS collaborators (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT,
    socials TEXT,
    followers INTEGER,
    content TEXT,
    brand TEXT,
    vehicle TEXT,
    pickup_date TEXT,
    dropoff_date TEXT,
    handled_by TEXT,
    booking_ref TEXT,
    terms TEXT,
    comment TEXT,
    price_eur REAL,
    refund_eur REAL,
    status TEXT NOT NULL DEFAULT 'request',
    moodboard INTEGER NOT NULL DEFAULT 0,
    content_delivered INTEGER NOT NULL DEFAULT 0,
    in_onedrive INTEGER NOT NULL DEFAULT 0,
    content_link TEXT,
    refunded_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS collaborators_dates ON collaborators (pickup_date)`,
  // Companies we exchange codes, commission and ads with. years / invoices: JSON, see api/partnerships.js.
  `CREATE TABLE IF NOT EXISTS partnerships (
    id TEXT PRIMARY KEY,
    import_key TEXT UNIQUE,
    name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'idea',
    category TEXT,
    offer TEXT,
    email TEXT,
    website TEXT,
    commission TEXT,
    discount TEXT,
    code TEXT,
    code_status TEXT,
    landing_page TEXT,
    invoicing TEXT,
    company_id TEXT,
    billing_email TEXT,
    payment_note TEXT,
    staff_discount TEXT,
    staff_code TEXT,
    staff_info TEXT,
    staff_request TEXT,
    comment TEXT,
    years TEXT,
    invoices TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT,
    name TEXT NOT NULL,
    photo TEXT,
    role TEXT NOT NULL DEFAULT 'member',
    sections TEXT,
    password_hash TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    last_login TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS users_email ON users (lower(email)) WHERE email IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id)`,
  // Private calendar feed links (Google Calendar subscribes to them); only the hash is kept.
  `CREATE TABLE IF NOT EXISTS calendar_feeds (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  // Followers on our own social accounts, typed in by hand now and then (account = "instagram:car").
  `CREATE TABLE IF NOT EXISTS social_stats (
    account TEXT NOT NULL,
    date TEXT NOT NULL,
    followers INTEGER NOT NULL,
    updated_by TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (account, date)
  )`,
  // Files attached to a task or a marketing post (scripts, PDFs, images…), kept in the database.
  `CREATE TABLE IF NOT EXISTS files (
    id TEXT PRIMARY KEY,
    parent_type TEXT NOT NULL,
    parent_id TEXT NOT NULL,
    name TEXT NOT NULL,
    type TEXT,
    size INTEGER NOT NULL,
    data BLOB NOT NULL,
    created_by TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS files_parent ON files (parent_type, parent_id)`,
  // Folders on the Files page (one level, Marketing).
  `CREATE TABLE IF NOT EXISTS folders (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  // Calendar events: meetings, fairs, shoots… (not tasks – nothing to tick off).
  `CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'sales',
    date TEXT NOT NULL,
    end_date TEXT,
    start_time TEXT,
    end_time TEXT,
    location TEXT,
    partner_id TEXT,
    attendees TEXT,
    notes TEXT,
    created_by TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS events_date ON events (date)`,
  // Notes for the weekly marketing meeting (week = its Monday).
  `CREATE TABLE IF NOT EXISTS report_notes (
    week TEXT PRIMARY KEY,
    notes TEXT,
    updated_by TEXT,
    updated_at TEXT NOT NULL
  )`,
  // Comments on tasks and posts. Mentions are written into the text as <@userId>.
  `CREATE TABLE IF NOT EXISTS comments (
    id TEXT PRIMARY KEY,
    parent_type TEXT NOT NULL,
    parent_id TEXT NOT NULL,
    body TEXT NOT NULL,
    mentions TEXT,
    reactions TEXT,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    edited_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS comments_parent ON comments (parent_type, parent_id)`,
  // When someone last read the comments of a task / post (for "new" in their inbox).
  `CREATE TABLE IF NOT EXISTS comment_reads (
    user_id TEXT NOT NULL,
    parent_type TEXT NOT NULL,
    parent_id TEXT NOT NULL,
    read_at TEXT NOT NULL,
    PRIMARY KEY (user_id, parent_type, parent_id)
  )`,
  `CREATE TABLE IF NOT EXISTS goals (
    month TEXT NOT NULL,
    metric TEXT NOT NULL,
    target REAL NOT NULL,
    PRIMARY KEY (month, metric)
  )`,
];

// Columns added after the first release. SQLite has no "ADD COLUMN IF NOT EXISTS",
// so each one is tried and the "duplicate column" error is ignored.
const MIGRATIONS = [
  `ALTER TABLE tasks ADD COLUMN category TEXT NOT NULL DEFAULT 'sales'`,
  `ALTER TABLE tasks ADD COLUMN start_date TEXT`,
  `ALTER TABLE tasks ADD COLUMN subtasks TEXT`, // JSON: [{ id, title, done }]
  `ALTER TABLE posts ADD COLUMN deadline TEXT`, // content ready by
  `ALTER TABLE posts ADD COLUMN subtasks TEXT`, // JSON checklist, like tasks.subtasks
  `ALTER TABLE partners ADD COLUMN chain TEXT`, // hotel chain, e.g. Hilton, Center Hotels
  `ALTER TABLE collaborators ADD COLUMN import_key TEXT`, // spreadsheet row identity, so re-imports update
  `CREATE UNIQUE INDEX IF NOT EXISTS collaborators_import ON collaborators (import_key)`,
  `ALTER TABLE posts ADD COLUMN published_at TEXT`, // when it actually went live
  // Posts published before published_at existed: their last change is when they were marked published.
  `UPDATE posts SET published_at = updated_at WHERE status = 'published' AND published_at IS NULL`,
  `ALTER TABLE tasks ADD COLUMN assignee_id TEXT`, // who does it (to-dos only)
  `ALTER TABLE tasks ADD COLUMN created_by TEXT`,
  `ALTER TABLE notes ADD COLUMN created_by TEXT`, // notes are personal; old ones belong to the owner
  // Reviews from the Business Profile API (complete, newest first) next to the Places API ones.
  `ALTER TABLE reviews ADD COLUMN source TEXT NOT NULL DEFAULT 'places'`,
  `ALTER TABLE reviews ADD COLUMN location TEXT`,
  `ALTER TABLE reviews ADD COLUMN updated_at TEXT`,
  `ALTER TABLE reviews ADD COLUMN reply_text TEXT`,
  `ALTER TABLE reviews ADD COLUMN reply_at TEXT`,
  `ALTER TABLE files ADD COLUMN folder_id TEXT`, // Files page folder (null = not in a folder)
  `ALTER TABLE posts ADD COLUMN assignee_id TEXT`, // who makes the post
  `ALTER TABLE posts ADD COLUMN series_id TEXT`, // repeating post: the id of the first one
  `ALTER TABLE tasks ADD COLUMN followers TEXT`, // JSON ids: people @mentioned in its comments see the task
  `ALTER TABLE partners ADD COLUMN welcome_sent TEXT`, // date the welcome / intro e-mail went out
  `ALTER TABLE partners ADD COLUMN welcome_reply TEXT`, // date they replied to it
  `ALTER TABLE partners ADD COLUMN flyers_a4 TEXT`, // date our A4 flyers were last left there
  `ALTER TABLE partners ADD COLUMN flyers_a5 TEXT`, // same for A5
  `ALTER TABLE activities ADD COLUMN tags TEXT`, // JSON labels of our own activity types done with it
  // Map pin, found via Google Places from name + address (geo_status: ok / notfound / manual).
  `ALTER TABLE partners ADD COLUMN lat REAL`,
  `ALTER TABLE partners ADD COLUMN lng REAL`,
  `ALTER TABLE partners ADD COLUMN geo_status TEXT`,
  `ALTER TABLE posts ADD COLUMN published_by TEXT`, // who marked it published
  // Sales entered by hand (null = imported from Caren), with who entered them and a few extras.
  `ALTER TABLE sales ADD COLUMN entered_by TEXT`,
  `ALTER TABLE sales ADD COLUMN customer TEXT`,
  `ALTER TABLE sales ADD COLUMN note TEXT`,
];

let schemaReady = false;
export async function ensureSchema(db) {
  if (schemaReady) return;
  await db.batch(SCHEMA.map((sql) => db.prepare(sql)));
  for (const sql of MIGRATIONS) {
    try {
      await db.prepare(sql).run();
    } catch {}
  }
  schemaReady = true;
}

export async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

// Trimmed string or null, capped in length.
export function str(value, max = 500) {
  if (value === undefined || value === null) return null;
  const s = String(value).trim();
  return s ? s.slice(0, max) : null;
}

export function int(value, min, max) {
  if (value === undefined || value === null || value === '') return null;
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return null;
  return Math.min(max, Math.max(min, n));
}

export const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
export const oneOf = (v, list, fallback) => (list.includes(v) ? v : fallback);
export const now = () => new Date().toISOString();
export const uuid = () => crypto.randomUUID();

// Checklist (tasks.subtasks / posts.subtasks): [{ id?, title, done }] → cleaned JSON text or null.
export function cleanSubtasks(list) {
  if (!Array.isArray(list)) return undefined;
  const out = list
    .map((s) => ({ id: str(s?.id, 64) || uuid(), title: str(s?.title, 200), done: !!s?.done, ...(str(s?.assignee_id, 64) ? { assignee_id: str(s.assignee_id, 64) } : {}) }))
    .filter((s) => s.title)
    .slice(0, 50);
  return out.length ? JSON.stringify(out) : null;
}

// A column stored as JSON text; `fallback` when it's empty or broken.
export function parseJson(v, fallback) {
  try {
    return (v && JSON.parse(v)) || fallback;
  } catch {
    return fallback;
  }
}

// tasks.subtasks / posts.subtasks are stored as JSON text.
export function parseSubtasks(v) {
  try {
    const list = v ? JSON.parse(v) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

// Affiliate codes must be unique across hotels and front-line people. Returns the owner's name or null.
export async function codeOwner(db, code, { partnerId = '', affiliateId = '' } = {}) {
  const p = await db.prepare('SELECT name FROM partners WHERE lower(affiliate_code) = lower(?) AND id != ?').bind(code, partnerId).first();
  if (p) return p.name;
  const a = await db.prepare('SELECT name FROM affiliates WHERE lower(code) = lower(?) AND id != ?').bind(code, affiliateId).first();
  return a ? a.name : null;
}
