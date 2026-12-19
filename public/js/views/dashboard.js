// Home: the overview for you (follow-ups) and the owners (results).
import { revenueChart } from '../chart.js';
import { assigneeAvatar, avatar, followUpPill, kpi, miniKpi, stageBadge } from '../components.js';
import {
  activityTitle,
  actuals,
  agenda,
  eventTimeText,
  marketingDeadlines,
  postWeekStats,
  roomTotals,
  zoneStats,
  overdue,
  GOAL_METRICS,
  isPartnerSale,
  monthElapsed,
  monthOf,
  nextFollowUps,
  partnerByCode,
  revenueByPartner,
  unlinkedCodes,
  revenueSeries,
  shiftDate,
  STAGES,
  today,
  totals,
  welcomeStats,
} from '../lib.js';
import { can, currency, isAdmin, loadSales, state, assigneeId, taskPerson } from '../store.js';
import { dateTime, esc, money, monthLabel, num, pct, shortDate } from '../util.js';
import { renderMarketingReport } from './mkt-report.js';

export async function render(page, { isCurrent }) {
  const t = today();
  const month = monthOf(t);
  const chartFrom = shiftDate(t, -7 * 12 + 1);
  const from = `${month}-01` < chartFrom ? `${month}-01` : chartFrom;
  const cur = currency.value;

  if (!can('sales')) return renderLite(page, isCurrent);

  page.innerHTML = '<div class="loading">Loading…</div>';
  const sales = await loadSales(from, t);
  if (!isCurrent()) return;

  const byCode = partnerByCode(state.partners, state.affiliates);
  const partnerSales = sales.filter((s) => isPartnerSale(s, byCode));
  const last30 = (s) => s.booking_date >= shiftDate(t, -29);
  const p30 = totals(partnerSales.filter(last30), cur);
  const all30 = totals(sales.filter(last30), cur);
  const count = (stage) => state.partners.filter((p) => p.stage === stage).length;
  const day = agenda(t, state);
  const late = overdue(t, state);
  const lateCount = late.tasks.length + late.followUps.length;
  const todayItems = [
    ...day.events.map((x) => ({ title: x.title, sub: ['Event', eventTimeText(x, t), x.location].filter(Boolean).join(' · '), href: '#/tasks', done: false, pill: '<span class="pill">📅 Event</span>' })),
    ...day.visits.map((v) => ({ title: v.partner.name, sub: ['Visit', v.due_time, v.partner.area].filter(Boolean).join(' · '), href: `#/partner/${v.partner.id}`, done: v.done, pill: v.done ? '<span class="pill good">Visited</span>' : '<span class="pill">Visit</span>' })),
    ...day.followUps.map((p) => ({ title: p.name, sub: `Follow-up · ${STAGES.find((s) => s.value === p.stage)?.label}`, href: `#/partner/${p.id}`, done: false, pill: followUpPill(p.next_follow_up) })),
    ...day.posts.map((x) => ({ title: x.title, sub: ['Post', x.publish_time, x.channels.map((c) => c[0].toUpperCase() + c.slice(1)).join(', ')].filter(Boolean).join(' · '), href: '#/marketing', done: x.status === 'published', pill: x.status === 'published' ? '<span class="pill good">Published</span>' : '<span class="pill">Post</span>', who: x })),
    ...day.ongoing.map((x) => ({ title: x.title, sub: `In progress · deadline ${shortDate(x.due_date)}`, href: '#/tasks', done: false, pill: '', who: x })),
    ...day.todos.map((x) => ({ title: x.title, sub: ['To-do', x.due_time, x.partner?.name, x.subtasks?.length ? `${x.subtasks.filter((st) => st.done).length}/${x.subtasks.length} subtasks` : null].filter(Boolean).join(' · '), href: '#/tasks', done: x.done, pill: x.done ? '<span class="pill good">Done</span>' : '', who: x })),
  ];
  const actual = actuals(month, { ...state, sales });
  const target = Object.fromEntries(state.goals.filter((g) => g.month === month).map((g) => [g.metric, g.target]));
  const elapsed = monthElapsed(month);
  const top = revenueByPartner(partnerSales, state.partners, cur, state.affiliates).slice(0, 5);
  const byId = new Map(state.partners.map((p) => [p.id, p]));
  const unlinked = unlinkedCodes(sales.filter((s) => s.booking_date >= chartFrom), state.partners, cur, state.affiliates);
  const recent = state.activities.slice(0, 8);
  const maxStage = Math.max(1, ...STAGES.map((s) => count(s.value)));
  const rooms = roomTotals(state.partners);
  const zones = zoneStats(state.partners);
  const [rvk, out, unknown] = zones;
  const welcome = welcomeStats(state.partners, t);
  const lastWelcome = state.partners.filter((p) => p.welcome_sent).sort((a, b) => b.welcome_sent.localeCompare(a.welcome_sent)).slice(0, 5);
  const follows = nextFollowUps(state.partners);
  const fmtGoal = (metric, v) => (metric === 'revenue_eur' ? money(v, 'EUR') : num(v));

  page.innerHTML = `
    <header class="top">
      <div>
        <h1 class="page-title">Góðan daginn</h1>
        <p class="page-sub">${new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })} · Partner network in Reykjavík and around Iceland</p>
      </div>
      ${isAdmin() ? '<div class="controls"><a class="btn" href="#/partners/new">+ Add partner</a></div>' : ''}
    </header>

    <div class="kpis five">
      ${kpi('Active partners', count('accepted'), `${count('in_talks')} interested · ${count('new')} to visit`)}
      ${kpi('Partner revenue · 30 days', money(p30.revenue, cur), `${p30.bookings} bookings`)}
      ${kpi('Share of all sales · 30 days', pct(p30.revenue, all30.revenue), all30.revenue ? `of ${money(all30.revenue, cur)}` : 'no sales imported yet')}
      ${kpi(`Visits · ${monthLabel(month).split(' ')[0]}`, actual.visits, target.visits !== undefined ? `target ${num(target.visits)}` : 'visits + meetings')}
      ${kpi('Hotel rooms', num(rooms.all), `<b>${num(rooms.partners)}</b> at partners${rooms.all ? ` · ${pct(rooms.partners, rooms.all)}` : ''}<br>Reykjavík ${num(rvk.rooms.all)} · outside ${num(out.rooms.all)}${rooms.missing ? `<br><a href="#/partners?type=hotel">${num(rooms.missing)} of ${num(rooms.places)} without a number</a>` : ''}`)}
    </div>

    <section class="card zones">
      <div class="card-head"><h2>Reykjavík and outside</h2>${unknown.places ? `<a class="link-btn" href="#/partners?type=all&zone=none">${num(unknown.places)} without an area →</a>` : ''}</div>
      <div class="zone-grid">${[rvk, out]
        .map(
          (z) => `<a class="zone-box zone-${z.zone}" href="#/partners?type=all&zone=${z.zone}">
            <div class="zone-title"><b>${z.label}</b><span>${num(z.places)} places →</span></div>
            <dl>
              <div><dt>Partners</dt><dd class="num">${num(z.partners)}</dd></div>
              <div><dt>Interested</dt><dd class="num">${num(z.interested)}</dd></div>
              <div><dt>To visit</dt><dd class="num">${num(z.toVisit)}</dd></div>
              <div><dt>Hotel rooms</dt><dd class="num">${num(z.rooms.all)}<small>${num(z.rooms.partners)} at partners</small></dd></div>
            </dl>
          </a>`
        )
        .join('')}</div>
    </section>

    <div class="grid grid-side">
      <section class="card">
        <div class="card-head"><h2>Revenue from partners · last 12 weeks</h2><a class="link-btn" href="#/sales">Sales →</a></div>
        <div id="dashChart"></div>
      </section>
      <section class="card">
        <div class="card-head"><h2>Today</h2><a class="link-btn" href="#/tasks">Tasks →</a></div>
        ${
          todayItems.length
            ? `<div class="list">${todayItems
                .slice(0, 8)
                .map(
                  (x) => `<a class="row" href="${x.href}"><span class="name">${x.done ? '<span class="muted">✓ </span>' : ''}<b>${esc(x.title)}</b><br><span class="muted small">${esc(x.sub)}</span></span><span class="row-end">${assigneeAvatar(taskPerson(x.who))}${x.pill}</span></a>`
                )
                .join('')}${todayItems.length > 8 ? `<a class="link-btn" style="padding:6px 8px" href="#/tasks">+ ${todayItems.length - 8} more</a>` : ''}</div>`
            : `<p class="empty">Nothing planned for today. ${isAdmin() ? '<a class="link-btn" href="#/tasks">Plan visits →</a>' : ''}</p>`
        }
        ${lateCount ? `<a class="pill overdue" style="margin-top:10px" href="#/tasks">⚠ ${lateCount} overdue</a>` : ''}
      </section>
    </div>

    <div class="grid grid-3">
      <section class="card">
        <div class="card-head"><h2>Goals · ${esc(monthLabel(month))}</h2><a class="link-btn" href="#/goals">Open →</a></div>
        ${GOAL_METRICS.map((g) => {
          const tg = target[g.value];
          const a = actual[g.value];
          return `<div class="goal-row">
            <div class="top-line"><span>${g.label}</span><span class="num"><b>${fmtGoal(g.value, a)}</b>${tg !== undefined ? ` / ${fmtGoal(g.value, tg)}` : ''}</span></div>
            <div class="progress ${tg !== undefined && a >= tg ? 'done' : ''}">
              ${tg !== undefined ? `<i style="width:${Math.min(100, (a / (tg || 1)) * 100)}%"></i>${elapsed < 1 ? `<b style="left:calc(${elapsed * 100}% - 1px)" title="Expected by today"></b>` : ''}` : ''}
            </div></div>`;
        }).join('')}
      </section>
      <section class="card">
        <div class="card-head"><h2>Pipeline</h2><a class="link-btn" href="#/pipeline">Open →</a></div>
        <div class="funnel">
          ${STAGES.map((s) => {
            const n = count(s.value);
            return `<div class="f"><span>${s.label}</span><span class="bar"><i style="width:${(n / maxStage) * 100}%"></i></span><span class="n num">${n}</span></div>`;
          }).join('')}
        </div>
      </section>
      <section class="card">
        <div class="card-head"><h2>Top partners · 12 weeks</h2></div>
        ${
          top.length
            ? `<div class="list">${top
                .map(
                  (r) => `<a class="row" href="#/partner/${r.partner.id}"><span class="fill" style="width:${(r.revenue / top[0].revenue) * 100}%"></span>
                    <span class="name">${esc(r.partner.name)}</span><span class="val num">${money(r.revenue, cur)}<small>${r.bookings}×</small></span></a>`
                )
                .join('')}</div>`
            : '<p class="empty">No partner bookings yet. They show up once a partner’s affiliate code appears in imported sales.</p>'
        }
        ${
          unlinked.length
            ? `<p class="muted small" style="margin:14px 0 6px">Not linked to a partner – not counted above. Give the hotel this code or name to count it.</p>
              <div class="list">${unlinked
                .slice(0, 5)
                .map(
                  (r) => `<a class="row" href="${isAdmin() ? `#/partners/new?name=${encodeURIComponent(r.code)}` : '#/sales'}"><span class="name">${esc(r.code)}${isAdmin() ? ' <span class="muted small">· + Add as partner</span>' : ''}</span><span class="val num">${money(r.revenue, cur)}<small>${r.bookings}×</small></span></a>`
                )
                .join('')}</div>`
            : ''
        }
      </section>
    </div>

    <div class="grid grid-side">
      <section class="card">
        <div class="card-head"><h2>Next follow-ups <span class="muted">(${follows.length})</span></h2><a class="link-btn" href="#/tasks">Tasks →</a></div>
        ${
          follows.length
            ? `<div class="list">${follows
                .slice(0, 10)
                .map(
                  (p) => `<a class="row" href="#/partner/${p.id}"><span class="name"><b>${esc(p.name)}</b><br><span class="muted small">${esc([STAGES.find((s) => s.value === p.stage)?.label, p.chain, p.area?.replace(/\s*\(.*\)/, '')].filter(Boolean).join(' · '))}</span></span><span class="row-end">${followUpPill(p.next_follow_up)}</span></a>`
                )
                .join('')}${follows.length > 10 ? `<a class="link-btn" style="padding:6px 8px" href="#/pipeline">+ ${follows.length - 10} more</a>` : ''}</div>`
            : '<p class="empty">No follow-ups planned. Set one on a partner’s page.</p>'
        }
      </section>
      <section class="card">
        <div class="card-head"><h2>Welcome e-mails</h2><a class="link-btn" href="#/partners?type=all&welcome=not_sent">Not sent →</a></div>
        <div class="mini-kpis two">
          ${miniKpi('Sent in total', num(welcome.total))}
          ${miniKpi(monthLabel(month).split(' ')[0], num(welcome.month))}
          ${miniKpi('Replies', num(welcome.replies), welcome.total ? `${pct(welcome.replies, welcome.total)} of sent` : '')}
          ${miniKpi('Visited, not sent yet', num(welcome.toSend))}
        </div>
        ${
          lastWelcome.length
            ? `<div class="list" style="margin-top:10px">${lastWelcome
                .map((p) => `<a class="row" href="#/partner/${p.id}"><span class="name">${esc(p.name)}</span><span class="row-end">${p.welcome_reply ? '<span class="pill good">Replied</span>' : ''}<span class="muted small">${shortDate(p.welcome_sent)}</span></span></a>`)
                .join('')}</div>`
            : ''
        }
      </section>
    </div>

    <section class="card" style="margin-top:12px">
      <div class="card-head"><h2>Recent activity</h2></div>
      ${
        recent.length
          ? `<div class="table-wrap"><table><tbody>${recent
              .map((a) => {
                const p = byId.get(a.partner_id);
                return `<tr class="clickable" data-href="#/partner/${a.partner_id}">
                  <td class="nowrap muted">${dateTime(a.happened_at)}</td>
                  <td><b>${esc(activityTitle(a))}</b> · ${esc(p?.name ?? '–')}${a.summary ? `<span class="muted"> – ${esc(a.summary.length > 110 ? `${a.summary.slice(0, 110)}…` : a.summary)}</span>` : ''}</td>
                  <td class="r opt">${p ? stageBadge(p.stage) : ''}</td></tr>`;
              })
              .join('')}</tbody></table></div>`
          : '<p class="empty">No visits logged yet. Open a partner and tap “Log activity” after each visit.</p>'
      }
    </section>`;

  revenueChart(page.querySelector('#dashChart'), revenueSeries(partnerSales, chartFrom, t, 'week', cur), { currency: cur, granularity: 'week', height: 230 });
  page.querySelectorAll('tr[data-href]').forEach((tr) => tr.addEventListener('click', () => (location.hash = tr.dataset.href)));
}

// Home for people without Sales access: their day, their open tasks and – with Marketing – how content is going.
function renderLite(page, isCurrent) {
  const t = today();
  const me = state.me;
  const mine = state.tasks.filter((x) => !x.done && x.type !== 'visit' && (assigneeId(x) === me?.id || (x.subtasks ?? []).some((s) => s.assignee_id === me?.id && !s.done)));
  const day = agenda(t, state);
  const late = overdue(t, state);
  const week = can('marketing') ? postWeekStats(state.posts ?? [], t) : null;
  const deadlines = can('marketing') ? marketingDeadlines(state, t, 14) : [];
  const items = [
    ...day.events.map((x) => ({ title: x.title, sub: ['📅 Event', eventTimeText(x, t), x.location].filter(Boolean).join(' · '), done: false })),
    ...day.todos.map((x) => ({ title: x.title, sub: ['To-do', x.due_time].filter(Boolean).join(' · '), done: x.done, who: x })),
    ...day.ongoing.map((x) => ({ title: x.title, sub: `In progress · deadline ${shortDate(x.due_date)}`, done: false, who: x })),
    ...day.posts.map((x) => ({ title: x.title, sub: `Post · ${x.channels.join(', ')}`, done: x.status === 'published', who: x })),
    ...day.readyBy.map((x) => ({ title: x.title, sub: 'Content deadline', done: false })),
  ];
  const lateCount = late.tasks.length + late.posts.length;
  page.innerHTML = `
    <header class="top"><div class="hello">${avatar(me, 44)}<div><h1 class="page-title">Góðan daginn${me?.name ? `, ${esc(me.name.split(' ')[0])}` : ''}</h1>
      <p class="page-sub">${new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</p></div></div></header>
    <div class="kpis">
      ${kpi('My open tasks', mine.length, lateCount ? `<b class="late">${lateCount} overdue</b>` : 'nothing overdue')}
      ${kpi('Today', items.filter((x) => !x.done).length, 'to do today')}
      ${week ? kpi('Published · last 7 days', week.published, `${week.scheduled} scheduled next 7 days`) : ''}
      ${can('marketing') ? kpi('Deadlines · 14 days', deadlines.length, deadlines.some((d) => d.daysLeft < 0) ? '<b class="late">some are late</b>' : 'content & marketing tasks') : ''}
    </div>
    <div class="grid">
      <section class="card"><div class="card-head"><h2>Today</h2><a class="link-btn" href="#/tasks">Tasks →</a></div>
        ${
          items.length
            ? `<div class="list">${items.map((x) => `<a class="row" href="#/tasks"><span class="name">${x.done ? '<span class="muted">✓ </span>' : ''}<b>${esc(x.title)}</b><br><span class="muted small">${esc(x.sub)}</span></span>${assigneeAvatar(taskPerson(x.who))}</a>`).join('')}</div>`
            : '<p class="empty">Nothing for today.</p>'
        }
        ${lateCount ? `<a class="pill overdue" style="margin-top:10px" href="#/tasks">⚠ ${lateCount} overdue</a>` : ''}
      </section>
      <section class="card"><div class="card-head"><h2>My open tasks</h2></div>
        ${
          mine.length
            ? `<div class="list">${mine
                .sort((a, b) => a.due_date.localeCompare(b.due_date))
                .slice(0, 10)
                .map((x) => `<a class="row" href="#/tasks"><span class="name"><b>${esc(x.title)}</b><br><span class="muted small">${x.category === 'marketing' ? 'Marketing' : 'Sales'} · ${esc(shortDate(x.due_date))}</span></span>${x.due_date < t ? '<span class="pill overdue">late</span>' : ''}</a>`)
                .join('')}</div>`
            : '<p class="empty">No open tasks assigned to you.</p>'
        }
      </section>
    </div>
    ${can('marketing') ? '<div id="mktReport"></div>' : ''}`;
  if (can('marketing')) renderMarketingReport(page.querySelector('#mktReport'), isCurrent);
}
