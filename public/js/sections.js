// Long windows and pages split into cards, with a menu on top that jumps to a card and shows which one
// you're looking at (partnership, collaborator and partner).

// items: [[id, label]] – each id belongs to a card with data-sec="id".
export const sectionMenu = (items, cls = '') =>
  `<nav class="sheet-menu ${cls}" aria-label="Sections">${items.map(([id, label]) => `<button type="button" data-go="${id}">${label}</button>`).join('')}</nav>`;

// A light card for one topic. title, hint, body and controls are HTML.
export const sectionCard = (id, title, hint, body, controls = '') => `<section class="sheet-card" data-sec="${id}">
    <header><div><h3>${title}</h3><p>${hint}</p></div>${controls}</header>${body}</section>`;

// Turns an openModal() window into the card layout. Returns a slot beside the title (for a status badge).
export function sectionModal(m) {
  const modal = m.el.querySelector('.modal');
  modal.classList.add('sheet-modal');
  const slot = document.createElement('span');
  modal.querySelector('.modal-head h2').after(slot);
  wireSections(modal, modal);
  return slot;
}

// root holds the menu and the cards; scroller is the element that scrolls (none = the page).
// Returns a function to call after cards were shown or hidden.
export function wireSections(root, scroller = null) {
  const nav = root.querySelector('.sheet-menu');
  const all = [...root.querySelectorAll('[data-sec]')];
  const box = scroller ?? document.documentElement;
  const target = scroller ?? window;
  let picked = null; // a clicked section stays marked, even one too close to the end to reach the top

  const spy = () => {
    if (!nav.isConnected) return stop();
    if (!scroller) {
      const bar = [...document.querySelectorAll('.topbar, .mobile-top')].find((x) => x.offsetHeight);
      root.style.setProperty('--bar-h', `${bar?.offsetHeight ?? 0}px`);
    }
    const shown = all.filter((c) => c.offsetHeight);
    if (!shown.length) return;
    // With two columns side by side, scrolling follows the first one.
    const left = shown[0].getBoundingClientRect().left;
    const column = shown.filter((c) => Math.abs(c.getBoundingClientRect().left - left) < 4);
    const line = nav.getBoundingClientRect().bottom + 40;
    const atEnd = box.scrollTop > 0 && box.scrollTop + box.clientHeight >= box.scrollHeight - 4;
    if (!shown.includes(picked)) picked = null;
    const now = picked ?? (atEnd ? column.at(-1) : (column.filter((c) => c.getBoundingClientRect().top <= line).at(-1) ?? column[0]));
    nav.querySelectorAll('button').forEach((b) => {
      const on = b.dataset.go === now.dataset.sec;
      b.hidden = !shown.some((c) => c.dataset.sec === b.dataset.go);
      if (on && b.getAttribute('aria-current') !== 'true') nav.scrollTo({ left: b.offsetLeft - nav.clientWidth / 2 + b.offsetWidth / 2 });
      b.setAttribute('aria-current', String(on));
    });
    all.forEach((c) => c.classList.toggle('now', c === now));
  };
  const unpick = () => (picked = null);
  const moves = ['wheel', 'touchmove', 'keydown', 'pointerdown'];
  // The page is redrawn after every change, so listeners on the window go away with their menu.
  const stop = () => {
    target.removeEventListener('scroll', spy);
    moves.forEach((e) => target.removeEventListener(e, unpick));
  };
  target.addEventListener('scroll', spy, { passive: true });
  moves.forEach((e) => target.addEventListener(e, unpick, { passive: true }));
  nav.addEventListener('click', (e) => {
    const b = e.target.closest('[data-go]');
    if (!b) return;
    picked = all.find((c) => c.dataset.sec === b.dataset.go);
    picked.scrollIntoView({ behavior: 'smooth' });
    spy();
  });
  spy();
  return spy;
}
