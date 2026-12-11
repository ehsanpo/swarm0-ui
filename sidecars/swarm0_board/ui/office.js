/* Office tab: live pod floor. Builds the DOM once, then patches desks in place on every poll. */

const OFFICE_PODS = [
  { key: 'design', label: 'Design Pod', ids: ['martin', 'rebecca', 'ida', 'luong'] },
  { key: 'engineering', label: 'Engineering Pod', ids: ['jony', 'andreas', 'david'] },
  { key: 'security', label: 'Security & Ops', ids: ['fredrik', 'esi'] },
];

const OFFICE_FALLBACK = {
  lenny: { name: 'Lenny', role: 'Coordinator' },
  martin: { name: 'Martin', role: 'Head of Design' },
  rebecca: { name: 'Rebecca', role: 'UX Designer' },
  ida: { name: 'Ida', role: 'UX Copywriter' },
  luong: { name: 'Luong', role: 'Creative Technologist' },
  jony: { name: 'Jony', role: 'Frontend Lead' },
  andreas: { name: 'Andreas', role: 'Backend Lead' },
  david: { name: 'David', role: 'Frontend Intern' },
  fredrik: { name: 'Fredrik', role: 'Security Engineer' },
  esi: { name: 'Esi', role: 'Ops' },
};

const OFFICE_DIRECTION_ORDER = [5, 8, 7, 6, 3, 0, 1, 2];
const OFFICE_REACTION_FRAMES = [1, 4, 2, 8, 3, 5, 0, 6, 7];
const officeMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const officeFine = window.matchMedia('(hover: hover) and (pointer: fine)');

function officeFramePos(index) {
  return `${(index % 3) * 50}% ${Math.floor(index / 3) * 50}%`;
}

function officeStatus(worker) {
  if (!worker) return 'idle';
  if (worker.status === 'running') return 'working';
  if (worker.status === 'waiting') return 'waiting';
  return 'idle';
}

const OFFICE_RANK = { working: 3, waiting: 2, idle: 1 };

function officeBestWorker(workers, id) {
  let best = null;
  for (const w of workers) {
    if ((w.persona?.base || w.name) !== id || w.killed) continue;
    if (!best || OFFICE_RANK[officeStatus(w)] > OFFICE_RANK[officeStatus(best)]) best = w;
  }
  return best;
}

function officePlain(text, max) {
  const flat = String(text || '').replace(/`/g, '').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function officeEl(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}

function createDesk(id, office) {
  const fb = OFFICE_FALLBACK[id] || { name: id, role: '' };
  const btn = officeEl('button', 'desk is-idle');
  btn.type = 'button';
  btn.dataset.agent = id;

  const sprite = officeEl('span', 'desk-sprite');
  const fallback = officeEl('span', 'sprite-fallback', fb.name.slice(0, 2).toUpperCase());
  fallback.setAttribute('aria-hidden', 'true');
  const dir = officeEl('span', 'mascot-sprite dir');
  const react = officeEl('span', 'mascot-sprite react');
  const dot = officeEl('span', 'status-dot is-idle');
  dot.setAttribute('aria-hidden', 'true');
  sprite.append(fallback, dir, react, dot);

  const name = officeEl('strong', 'desk-name', fb.name);
  const role = officeEl('span', 'desk-role', fb.role);
  const status = officeEl('span', 'desk-status', 'idle');
  const ctx = officeEl('span', 'desk-ctx');
  const ctxText = officeEl('span', 'num', 'Context unavailable');
  const track = officeEl('span', 'bar-track');
  const fill = officeEl('span', 'bar-fill');
  fill.style.width = '0%';
  track.append(fill);
  ctx.append(ctxText, track);
  const say = officeEl('span', 'desk-say');
  btn.append(sprite, name, role, status, ctx, say);

  const desk = {
    id, btn, dir, react, fallback, name, role, status, ctxText, fill, say,
    frame: 4, reacting: false, reactionIndex: 0, finish: 0, worker: null, state: 'idle', urlKey: '',
  };
  btn.addEventListener('click', () => {
    if (officeMotion.matches) { office.onFocus(desk); return; }
    clearTimeout(desk.finish);
    desk.reacting = true;
    desk.react.style.backgroundPosition = officeFramePos(OFFICE_REACTION_FRAMES[desk.reactionIndex++ % 9]);
    btn.classList.add('reacting');
    desk.finish = setTimeout(() => { desk.reacting = false; btn.classList.remove('reacting'); }, 680);
    office.onFocus(desk);
  });
  return desk;
}

function setDeskSprites(desk, dirUrl, reactUrl) {
  const key = `${dirUrl}|${reactUrl}`;
  if (desk.urlKey === key) return;
  desk.urlKey = key;
  const load = (url) => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(url);
    img.onerror = reject;
    img.src = url;
  });
  Promise.all([load(dirUrl), load(reactUrl)]).then(() => {
    if (desk.urlKey !== key) return;
    desk.dir.style.backgroundImage = `url("${dirUrl}")`;
    desk.react.style.backgroundImage = `url("${reactUrl}")`;
    desk.dir.style.backgroundPosition = officeFramePos(desk.frame);
    desk.react.style.backgroundPosition = officeFramePos(4);
    desk.fallback.hidden = true;
    desk.btn.dataset.sprite = 'ready';
  }).catch(() => { desk.btn.dataset.sprite = 'failed'; });
}

function aimDesk(desk, x, y) {
  if (desk.reacting || !desk.btn.isConnected) return;
  let frame = 4;
  if (!officeMotion.matches && officeFine.matches && x !== undefined) {
    const rect = desk.dir.getBoundingClientRect();
    const dx = x - rect.left - rect.width / 2;
    const dy = y - rect.top - rect.height / 2;
    if (Math.hypot(dx, dy) > 24) {
      frame = OFFICE_DIRECTION_ORDER[(Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 8) % 8];
    }
  }
  if (frame !== desk.frame) {
    desk.frame = frame;
    desk.dir.style.backgroundPosition = officeFramePos(frame);
  }
}

const office = { root: null, desks: new Map(), pods: new Map(), lines: null, floor: null, noteEl: null, metaEl: null, onFocus: () => {}, bound: false, resizeObs: null };

function officeBuild(container) {
  container.textContent = '';
  office.desks.clear();
  office.pods.clear();

  const root = officeEl('div', 'office');
  const head = officeEl('div', 'office-head');
  const titleWrap = officeEl('div');
  titleWrap.append(officeEl('div', 'office-kicker', 'Live floor'), officeEl('h2', 'office-title', 'Studio Office'));
  office.metaEl = officeEl('span', 'office-meta num', '');
  head.append(titleWrap, office.metaEl);

  const floor = officeEl('div', 'floor');
  const svgNs = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNs, 'svg');
  svg.setAttribute('class', 'office-lines');
  svg.setAttribute('aria-hidden', 'true');
  floor.append(svg);

  const command = officeEl('section', 'command');
  command.setAttribute('aria-label', 'Command desk');
  command.append(officeEl('div', 'pod-label', 'Command desk'));
  const lenny = createDesk('lenny', office);
  office.desks.set('lenny', lenny);
  command.append(lenny.btn);
  floor.append(command);
  office.pods.set('command', command);

  for (const pod of OFFICE_PODS) {
    const sec = officeEl('section', `pod pod-${pod.key}`);
    sec.setAttribute('aria-label', pod.label);
    const label = officeEl('div', 'pod-label');
    const count = officeEl('span', 'pod-count num', '');
    label.append(officeEl('span', '', pod.label), count);
    const desks = officeEl('div', 'pod-desks');
    for (const id of pod.ids) {
      const desk = createDesk(id, office);
      office.desks.set(id, desk);
      desks.append(desk.btn);
    }
    sec.append(label, desks);
    sec._count = count;
    floor.append(sec);
    office.pods.set(pod.key, sec);
  }

  office.noteEl = officeEl('div', 'office-note');
  office.noteEl.setAttribute('role', 'status');
  root.append(head, floor, office.noteEl);
  container.append(root);
  office.root = root;
  office.floor = floor;
  office.lines = svg;

  if (typeof ResizeObserver === 'function') {
    office.resizeObs?.disconnect();
    office.resizeObs = new ResizeObserver(() => officeDrawLines());
    office.resizeObs.observe(floor);
  }
  officeBindGlobal(container);
}

function officeBindGlobal(container) {
  if (office.bound) return;
  office.bound = true;
  let scheduled = 0;
  let pointer;
  window.addEventListener('pointermove', (e) => {
    if (officeMotion.matches || !officeFine.matches || container.hidden) return;
    pointer = [e.clientX, e.clientY];
    if (!scheduled) {
      scheduled = requestAnimationFrame(() => {
        scheduled = 0;
        office.desks.forEach((d) => aimDesk(d, ...pointer));
      });
    }
  }, { passive: true });
  document.documentElement.addEventListener('pointerleave', () => office.desks.forEach((d) => aimDesk(d)));
  officeMotion.addEventListener('change', () => office.desks.forEach((d) => aimDesk(d)));
  setInterval(() => {
    if (container.hidden || officeMotion.matches || document.hidden) return;
    office.desks.forEach((d) => {
      if (d.state !== 'working' || d.reacting) return;
      d.react.style.backgroundPosition = officeFramePos(OFFICE_REACTION_FRAMES[d.reactionIndex++ % 9]);
    });
  }, 1400);
}

function officeDrawLines() {
  const svg = office.lines;
  if (!svg || !office.floor) return;
  svg.textContent = '';
  const fr = office.floor.getBoundingClientRect();
  if (fr.width < 10 || getComputedStyle(svg).display === 'none') return;
  const cmd = office.pods.get('command').getBoundingClientRect();
  const rel = (r) => ({ l: r.left - fr.left, r: r.right - fr.left, t: r.top - fr.top, b: r.bottom - fr.top, cx: (r.left + r.right) / 2 - fr.left, cy: (r.top + r.bottom) / 2 - fr.top });
  const c = rel(cmd);
  svg.setAttribute('viewBox', `0 0 ${fr.width} ${fr.height}`);
  for (const pod of OFFICE_PODS) {
    const el = office.pods.get(pod.key);
    if (!el.classList.contains('is-active')) continue;
    const p = rel(el.getBoundingClientRect());
    let a, b;
    if (p.r <= c.l + 2) { a = [c.l, c.cy]; b = [p.r, p.cy]; }
    else if (p.l >= c.r - 2) { a = [c.r, c.cy]; b = [p.l, p.cy]; }
    else { a = [c.cx, c.b]; b = [p.cx, p.t]; }
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    const mx = (a[0] + b[0]) / 2;
    const my = (a[1] + b[1]) / 2;
    path.setAttribute('d', a[0] === b[0] || Math.abs(a[0] - b[0]) < 2 ? `M${a[0]} ${a[1]} L${b[0]} ${b[1]}` : `M${a[0]} ${a[1]} Q${mx} ${a[1]} ${mx} ${my} T${b[0]} ${b[1]}`);
    path.setAttribute('class', 'dispatch-line');
    svg.append(path);
  }
}

function officeRosterInfo(snap, id) {
  const entry = (snap?.roster || []).find((r) => r.id === id);
  const fb = OFFICE_FALLBACK[id] || { name: id, role: '' };
  return { name: entry?.name || fb.name, role: entry?.role || fb.role, entry };
}

function officeLastMessage(snap, id) {
  const board = snap?.board || [];
  for (let i = board.length - 1; i >= 0; i--) {
    const m = board[i];
    if ((m.persona?.base || m.agent) === id) return m;
  }
  return null;
}

function updateDesk(desk, snap, workers) {
  const info = officeRosterInfo(snap, desk.id);
  const worker = officeBestWorker(workers, desk.id);
  const st = officeStatus(worker);
  desk.worker = worker;
  desk.state = st;
  desk.name.textContent = info.name;
  desk.role.textContent = info.role;
  desk.btn.className = `desk is-${st}${desk.reacting ? ' reacting' : ''}`;
  desk.status.textContent = st;
  desk.btn.querySelector('.status-dot').className = `status-dot is-${st}`;

  const persona = worker?.persona || info.entry || {};
  setDeskSprites(
    desk,
    persona.mascotDirectionsUrl || `/mascot?name=${desk.id}-directions.webp`,
    persona.mascotReactionsUrl || `/mascot?name=${desk.id}-reactions.webp`,
  );

  const m = worker?.metrics;
  const pct = m && Number.isFinite(Number(m.contextPct)) ? Math.max(0, Math.min(100, Number(m.contextPct))) : null;
  desk.ctxText.textContent = pct == null ? 'Context unavailable' : `${pct.toFixed(0)}% context`;
  desk.fill.style.width = `${pct ?? 0}%`;
  const level = m?.compactionStatus?.level;
  desk.fill.className = `bar-fill${level === 'compact-now' ? ' is-compact-now' : level === 'watch' ? ' is-watch' : ''}`;

  const ownMessage = snap?.board?.findLast((m) => m.agent === worker?.name);
  const msg = st === 'idle' ? null : ownMessage || officeLastMessage(snap, desk.id);
  desk.say.textContent = msg ? officePlain(msg.text, desk.id === 'lenny' ? 160 : 90) : '';
}

function renderOfficeTab(container, state, handlers) {
  if (!office.root || !container.contains(office.root)) officeBuild(container);
  const snap = state.snapshot;
  const workers = snap?.workers || [];
  office.onFocus = (desk) => {
    if (desk.worker?.conversationId) {
      office.noteEl.textContent = '';
      handlers.onFocusAgent(desk.worker);
      return;
    }
    const info = officeRosterInfo(snap, desk.id);
    const last = officeLastMessage(snap, desk.id);
    office.noteEl.textContent = last
      ? `${info.name} is not in this session. Last board post #${last.seq}: ${officePlain(last.text, 140)}`
      : `${info.name} (${info.role}) is not in this session.`;
  };

  office.desks.forEach((desk) => updateDesk(desk, snap, workers));

  let activeTotal = 0;
  for (const pod of OFFICE_PODS) {
    const el = office.pods.get(pod.key);
    const active = pod.ids.filter((id) => office.desks.get(id).state !== 'idle').length;
    activeTotal += active;
    el.classList.toggle('is-active', active > 0);
    el._count.textContent = `${active}/${pod.ids.length} active`;
  }
  const lenny = office.desks.get('lenny');
  if (!lenny.say.textContent && snap?.swarm?.title) lenny.say.textContent = officePlain(`Goal: ${snap.swarm.title}`, 160);
  office.metaEl.textContent = snap?.hasSwarm
    ? `${activeTotal} active of ${OFFICE_PODS.reduce((n, p) => n + p.ids.length, 0)} desks`
    : snap ? 'No swarm in this session' : 'Loading office';
  officeDrawLines();
}
