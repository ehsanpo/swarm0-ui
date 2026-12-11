/* Office tab: sidebar-first 2D pixel-art pod floor + replay. Builds DOM once, patches in place. */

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

const OFFICE_STATE_LABEL = {
  working: 'BUSY',
  waiting: 'WAIT',
  done: 'DONE',
  idle: 'IDLE',
};

/* 2D multi-room pixel-art floor coordinates in 448x416 room units */
const OFFICE_STAGE_W = 448;
const OFFICE_STAGE_H = 416;
const OFFICE_FACING_FRAME = {
  down: 7,
  up: 1,
  right: 5,
  left: 3,
};
const OFFICE_SEATS = {
  martin:  { x: 76,  y: 88,  facing: 'down',  chair: 'chair-down.png',       desk: 'desk-tan.png',         prop: 'mon-wide-back.png',       screenMode: 'back' },
  rebecca: { x: 162, y: 88,  facing: 'down',  chair: 'chair-down.png',       desk: 'desk-tan.png',         prop: 'mon-wide-back.png',       screenMode: 'back' },
  ida:     { x: 76,  y: 186, facing: 'up',    chair: 'chair-up.png',         desk: 'desk-tan.png',         prop: 'prop-ida.png',            screenMode: 'front' },
  luong:   { x: 162, y: 186, facing: 'up',    chair: 'chair-up.png',         desk: 'desk-tan.png',         prop: 'mon-wide-front.png',      screenMode: 'front' },
  jony:    { x: 282, y: 88,  facing: 'down',  chair: 'chair-down.png',       desk: 'desk-dark.png',        prop: 'mon-dual-back.png',       screenMode: 'back' },
  andreas: { x: 368, y: 88,  facing: 'down',  chair: 'chair-down.png',       desk: 'desk-dark.png',        prop: 'mon-dual-back.png',       screenMode: 'back' },
  david:   { x: 282, y: 186, facing: 'up',    chair: 'chair-up.png',         desk: 'desk-dark.png',        prop: 'prop-david.png',          screenMode: 'front' },
  lenny:   { x: 134, y: 344, facing: 'right', chair: 'chair-exec-right.png', desk: 'desk-l-tan-right.png', prop: 'mon-side-left.png',       screenMode: 'side-left' },
  fredrik: { x: 302, y: 344, facing: 'left',  chair: 'chair-exec-left.png',  desk: 'desk-l-dark-left.png', prop: 'mon-dual-side-right.png', screenMode: 'side-right' },
  esi:     { x: 386, y: 344, facing: 'up',    chair: 'chair-up.png',         desk: 'desk-dark.png',        prop: 'prop-esi.png',            screenMode: 'front' },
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

function officeShortName(name) {
  return String(name || '').split(/[\s(]/)[0].trim() || String(name || '');
}

function officePlain(text, max) {
  const flat = String(text || '').replace(/`/g, '').replace(/\*\*|__/g, '').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function officeEl(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}

function officeSpriteImg(name, cls) {
  const img = officeEl('img', cls);
  img.src = `/office-sprite?name=${encodeURIComponent(name)}`;
  img.alt = '';
  img.draggable = false;
  img.decoding = 'async';
  img.addEventListener('error', () => {
    img.hidden = true;
    img.parentElement?.classList.add('sprite-fallback-active');
  });
  return img;
}

function createDesk(id) {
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

  const infoWrap = officeEl('span', 'desk-info');
  const topRow = officeEl('span', 'desk-top');
  const name = officeEl('strong', 'desk-name', fb.name);
  const status = officeEl('span', 'desk-status', 'IDLE');
  topRow.append(name, status);

  const role = officeEl('span', 'desk-role', fb.role);
  const ctx = officeEl('span', 'desk-ctx');
  const ctxText = officeEl('span', 'num', 'Standby');
  const track = officeEl('span', 'bar-track');
  const fill = officeEl('span', 'bar-fill');
  fill.style.width = '0%';
  track.append(fill);
  ctx.append(ctxText, track);

  const say = officeEl('span', 'desk-say', '');
  infoWrap.append(topRow, role, ctx, say);
  btn.append(sprite, infoWrap);

  const desk = {
    id, btn, dir, react, fallback, dot, name, role, status, ctxText, fill, say,
    frame: 4, reacting: false, reactionIndex: 0, finish: 0, worker: null, state: 'idle', urlKey: '', personalNote: '',
  };
  btn.addEventListener('click', () => {
    if (!officeMotion.matches) {
      clearTimeout(desk.finish);
      desk.reacting = true;
      desk.react.style.backgroundPosition = officeFramePos(OFFICE_REACTION_FRAMES[desk.reactionIndex++ % 9]);
      btn.classList.add('reacting');
      desk.finish = setTimeout(() => { desk.reacting = false; btn.classList.remove('reacting'); }, 680);
    }
    office.selectedId = desk.id;
    officeUpdateInspector();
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
    if (office.scene) officeRenderScene();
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

const office = {
  root: null,
  desks: new Map(),
  pods: new Map(),
  inspector: null,
  metaEl: null,
  selectedId: 'lenny',
  onFocus: () => {},
  onInspectWorker: () => {},
  bound: false,
};

function officeBuildInspector() {
  const box = officeEl('div', 'office-inspector');
  box.setAttribute('role', 'status');
  const head = officeEl('div', 'inspector-head');
  const who = officeEl('div', 'inspector-who');
  const name = officeEl('strong', 'inspector-name', 'Lenny');
  const pill = officeEl('span', 'inspector-pill is-idle', 'IDLE');
  const role = officeEl('span', 'inspector-role', 'Coordinator');
  who.append(name, pill, role);
  const openBtn = officeEl('button', 'btn inspector-open', 'Context');
  openBtn.type = 'button';
  openBtn.hidden = true;
  openBtn.addEventListener('click', () => {
    const d = office.desks.get(office.selectedId);
    if (d?.worker?.conversationId) office.onInspectWorker(d.worker);
  });
  head.append(who, openBtn);
  const quote = officeEl('div', 'inspector-quote', 'Select any desk to inspect status and personal notes.');
  box.append(head, quote);
  office.inspector = { box, name, pill, role, openBtn, quote };
  return box;
}

function officeUpdateInspector() {
  const ins = office.inspector;
  if (!ins) return;
  const r = office.replay;
  const snap = r?.snap;
  const desk = office.desks.get(office.selectedId) || office.desks.get('lenny');
  if (!desk) return;
  const info = officeRosterInfo(snap, desk.id);
  const label = OFFICE_STATE_LABEL[desk.state] || 'IDLE';
  ins.name.textContent = info.name;
  ins.role.textContent = info.role;
  ins.pill.textContent = label;
  ins.pill.className = `inspector-pill is-${desk.state}`;
  ins.openBtn.hidden = !desk.worker?.conversationId;

  const maxIdx = r && r.index >= 0 ? r.index : -1;
  const note = desk.personalNote || latestPersonalNoteFor(r?.board || [], desk.worker?.name || '', desk.id, maxIdx);
  if (note) {
    ins.quote.textContent = `“${note}”`;
    ins.quote.classList.add('is-personal');
  } else {
    const last = officeLastMessage(snap, desk.id, maxIdx);
    ins.quote.classList.remove('is-personal');
    ins.quote.textContent = last
      ? `Last post #${last.seq}: ${officePlain(last.text, 140)}`
      : `${info.name} (${info.role}) — standing by for next brief.`;
  }

  for (const [id, seat] of office.scene?.seats || []) {
    seat.btn.classList.toggle('is-selected', id === desk.id);
  }
  for (const [id, d] of office.desks) {
    d.btn.classList.toggle('is-selected', id === desk.id);
  }
}

function officeBuild(container) {
  container.textContent = '';
  office.desks.clear();
  office.pods.clear();

  const root = officeEl('div', 'office');
  const head = officeEl('div', 'office-head');
  const titleWrap = officeEl('div', 'office-title-wrap');
  titleWrap.append(officeEl('div', 'office-kicker', 'Live floor'), officeEl('h2', 'office-title', 'Studio Office'));
  office.metaEl = officeEl('span', 'office-meta num', '');
  head.append(titleWrap, office.metaEl);

  const floor = officeEl('div', 'floor');
  officeBuildScene(floor);
  floor.append(officeBuildInspector());

  const podsWrap = officeEl('div', 'office-pods');
  const command = officeEl('section', 'command');
  command.setAttribute('aria-label', 'Command desk');
  command.append(officeEl('div', 'pod-label', 'Command desk'));
  const lenny = createDesk('lenny');
  office.desks.set('lenny', lenny);
  command.append(lenny.btn);
  podsWrap.append(command);
  office.pods.set('command', command);

  for (const pod of OFFICE_PODS) {
    const sec = officeEl('section', `pod pod-${pod.key}`);
    sec.setAttribute('aria-label', pod.label);
    const label = officeEl('div', 'pod-label');
    const count = officeEl('span', 'pod-count num', '');
    label.append(officeEl('span', '', pod.label), count);
    const desks = officeEl('div', 'pod-desks');
    for (const id of pod.ids) {
      const desk = createDesk(id);
      office.desks.set(id, desk);
      desks.append(desk.btn);
    }
    sec.append(label, desks);
    sec._count = count;
    podsWrap.append(sec);
    office.pods.set(pod.key, sec);
  }

  floor.append(podsWrap);
  root.append(head, officeBuildReplay(), floor);
  container.append(root);
  office.root = root;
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
      const seat = office.scene?.seats.get(d.id);
      if (seat) seat.mascot.style.backgroundPosition = d.react.style.backgroundPosition;
    });
  }, 1400);
}

function officeRosterInfo(snap, id) {
  const entry = (snap?.roster || []).find((r) => r.id === id);
  const fb = OFFICE_FALLBACK[id] || { name: id, role: '' };
  return { name: entry?.name || fb.name, role: entry?.role || fb.role, entry };
}

function officeLastMessage(snap, id, maxIndex = -1) {
  const board = snap?.board || [];
  const start = maxIndex >= 0 ? Math.min(maxIndex, board.length - 1) : board.length - 1;
  for (let i = start; i >= 0; i--) {
    const m = board[i];
    if ((m.persona?.base || m.agent) === id) return m;
  }
  return null;
}

function updateDesk(desk, snap, workers, boardOverride) {
  const info = officeRosterInfo(snap, desk.id);
  const worker = officeBestWorker(workers, desk.id);
  const st = officeStatus(worker);
  desk.worker = worker;
  desk.state = st;
  desk.name.textContent = info.name;
  desk.role.textContent = info.role;
  desk.btn.className = `desk is-${st}${desk.reacting ? ' reacting' : ''}${office.selectedId === desk.id ? ' is-selected' : ''}`;
  desk.status.textContent = OFFICE_STATE_LABEL[st] || 'IDLE';
  desk.dot.className = `status-dot is-${st}`;

  const persona = worker?.persona || info.entry || {};
  setDeskSprites(
    desk,
    persona.mascotDirectionsUrl || `/mascot?name=${desk.id}-directions.webp`,
    persona.mascotReactionsUrl || `/mascot?name=${desk.id}-reactions.webp`,
  );

  const m = worker?.metrics;
  const pct = m && Number.isFinite(Number(m.contextPct)) ? Math.max(0, Math.min(100, Number(m.contextPct))) : null;
  desk.ctxText.textContent = pct == null ? 'Standby' : `${pct.toFixed(0)}% ctx`;
  desk.fill.style.width = `${pct ?? 0}%`;
  const level = m?.compactionStatus?.level;
  desk.fill.className = `bar-fill${level === 'compact-now' ? ' is-compact-now' : level === 'watch' ? ' is-watch' : ''}`;

  const board = boardOverride || snap?.board || [];
  const personalNote = latestPersonalNoteFor(board, worker?.name || '', desk.id);
  desk.personalNote = personalNote;
  desk.say.textContent = personalNote ? `“${personalNote}”` : '';
}

function renderOfficeTab(container, state, handlers) {
  if (!office.root || !container.contains(office.root)) officeBuild(container);
  const snap = state.snapshot;
  office.onInspectWorker = (worker) => handlers.onFocusAgent(worker);
  office.onFocus = () => {};
  officeUpdateReplay(snap);
}

function officeBuildScene(floor) {
  const scene = officeEl('div', 'px-office');

  const bg = officeSpriteImg('office-bg.png', 'px-bg');
  scene.append(bg);

  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'px-conduits');
  svg.setAttribute('viewBox', `0 0 ${OFFICE_STAGE_W} ${OFFICE_STAGE_H}`);
  svg.setAttribute('aria-hidden', 'true');
  const paths = document.createElementNS(ns, 'g');
  paths.setAttribute('class', 'px-paths');
  svg.append(paths);
  scene.append(svg);

  const zoneDesign = officeEl('span', 'px-zone px-zone-design', 'DESIGN POD');
  const zoneEng = officeEl('span', 'px-zone px-zone-eng', 'ENGINEERING');
  const zoneCmd = officeEl('span', 'px-zone px-zone-cmd', 'COMMAND OFFICE');
  const zoneSec = officeEl('span', 'px-zone px-zone-sec', 'SECURITY & OPS');
  scene.append(zoneDesign, zoneEng, zoneCmd, zoneSec);

  const counts = officeEl('div', 'px-counts num');
  scene.append(counts);
  floor.append(scene);

  office.scene = { paths, scene, counts, seats: new Map() };
}

function createSceneSeat(id, d) {
  const cfg = OFFICE_SEATS[id];
  const isCmd = id === 'lenny';
  const isCorner = cfg.facing === 'right' || cfg.facing === 'left';
  const btn = officeEl('button', `px-seat${isCmd ? ' is-command' : ''}${isCorner ? ' is-corner' : ''}`);
  btn.type = 'button';
  btn.dataset.seat = id;
  btn.dataset.facing = cfg.facing;
  btn.dataset.screen = cfg.screenMode;
  btn.dataset.state = 'idle';
  btn.style.setProperty('--seat-x', `${(cfg.x / OFFICE_STAGE_W) * 100}%`);
  btn.style.setProperty('--seat-y', `${(cfg.y / OFFICE_STAGE_H) * 100}%`);

  const ring = officeEl('span', 'px-ring');
  ring.setAttribute('aria-hidden', 'true');

  const chair = officeSpriteImg(cfg.chair, 'px-chair');
  const mascot = officeEl('span', 'px-mascot');

  const furniture = officeEl('span', 'px-furniture');
  furniture.setAttribute('aria-hidden', 'true');
  const deskImg = officeSpriteImg(cfg.desk, 'px-desk-img');
  const monitorWrap = officeEl('span', 'px-monitor-wrap');
  const monitorImg = officeSpriteImg(cfg.prop, 'px-monitor-img');
  const screenGlow = officeEl('span', 'px-screen-glow');
  monitorWrap.append(monitorImg, screenGlow);
  furniture.append(deskImg, monitorWrap);

  const badge = officeEl('span', 'px-pill num', d.name.textContent);
  badge.dataset.state = 'idle';

  btn.append(ring, chair, mascot, furniture, badge);
  btn.addEventListener('click', () => {
    office.selectedId = id;
    officeUpdateInspector();
    if (!officeMotion.matches) {
      clearTimeout(d.finish);
      d.reacting = true;
      d.react.style.backgroundPosition = officeFramePos(OFFICE_REACTION_FRAMES[d.reactionIndex++ % 9]);
      d.btn.classList.add('reacting');
      d.finish = setTimeout(() => { d.reacting = false; d.btn.classList.remove('reacting'); }, 680);
    }
  });

  return { btn, mascot, badge, cfg };
}

function officeRoutePoints(targetId) {
  const lenny = OFFICE_SEATS.lenny;
  const target = OFFICE_SEATS[targetId];
  const hallX = 232;
  if (targetId === 'fredrik' || targetId === 'esi') {
    return `${lenny.x + 28},${lenny.y - 2} ${hallX},${lenny.y - 2} ${hallX},304 ${target.x},304 ${target.x},${target.y - 16}`;
  }
  const laneY = target.y < 140 ? 120 : 228;
  return `${lenny.x + 28},${lenny.y - 2} ${hallX},${lenny.y - 2} ${hallX},${laneY} ${target.x},${laneY} ${target.x},${target.y}`;
}

function officeRenderScene() {
  const sc = office.scene;
  if (!sc) return;
  const counts = { working: 0, waiting: 0, done: 0, idle: 0 };
  const replay = office.replay;
  const message = replay?.index >= 0 ? replay.board[replay.index] : null;
  const targets = new Set((message?.mentions || []).map((name) => officePersona(name, replay.snap)));
  let lines = '';

  for (const [id, d] of office.desks) {
    if (!OFFICE_SEATS[id]) continue;
    if (!sc.seats.has(id)) {
      const seat = createSceneSeat(id, d);
      sc.scene.append(seat.btn);
      sc.seats.set(id, seat);
    }

    const seat = sc.seats.get(id);
    const labelText = OFFICE_STATE_LABEL[d.state] || 'IDLE';
    seat.btn.setAttribute('aria-label', `${d.name.textContent}: ${labelText}. Select desk`);
    seat.btn.dataset.state = d.state;
    seat.btn.classList.toggle('is-selected', office.selectedId === id);

    const isWorkingAnim = d.state === 'working' && !officeMotion.matches;
    const sprite = isWorkingAnim ? d.react : d.dir;
    seat.mascot.style.backgroundImage = sprite.style.backgroundImage;
    seat.mascot.style.backgroundPosition = isWorkingAnim
      ? sprite.style.backgroundPosition
      : officeFramePos(OFFICE_FACING_FRAME[seat.cfg.facing] ?? 4);
    seat.mascot.textContent = d.dir.style.backgroundImage ? '' : d.name.textContent.slice(0, 2);

    const shortName = officeShortName(d.name.textContent);
    seat.badge.textContent = d.state === 'idle' ? shortName : `${shortName} · ${labelText}`;
    seat.badge.dataset.state = d.state;

    counts[d.state] = (counts[d.state] || 0) + 1;

    const isLit = id !== 'lenny' && (d.state === 'working' || (message && targets.has(id)));
    if (isLit) {
      const pts = officeRoutePoints(id);
      lines += `<polyline class="dispatch-glow" points="${pts}"/><polyline class="dispatch-line" points="${pts}"/>`;
    }
  }

  if (sc.paths.innerHTML !== lines) sc.paths.innerHTML = lines;
  sc.counts.textContent = `${counts.working} busy · ${counts.waiting} wait · ${counts.idle} idle`;
}

function officePersona(name, snap) {
  if (name === 'coordinator') return 'lenny';
  return snap?.workers?.find((w) => w.name === name)?.persona?.base || name;
}

function officeBuildReplay() {
  const root = officeEl('div', 'office-replay');
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', 'Session replay');

  const controls = officeEl('div', 'replay-controls');
  const play = officeEl('button', 'btn btn-primary', 'Replay');
  const live = officeEl('button', 'btn', 'Live');
  play.type = live.type = 'button';
  const speed = officeEl('select');
  speed.setAttribute('aria-label', 'Playback speed');
  for (const rate of [1, 2, 5, 10]) {
    const opt = officeEl('option', '', `${rate}x`);
    opt.value = rate;
    speed.append(opt);
  }
  const scrub = officeEl('input');
  scrub.type = 'range';
  scrub.min = '0';
  scrub.setAttribute('aria-label', 'Board message');
  const readout = officeEl('output', 'num');
  const saveGif = officeEl('button', 'btn replay-export', 'Save GIF');
  saveGif.type = 'button';
  saveGif.disabled = true;
  controls.append(play, speed, scrub, readout, live, saveGif);

  const ticker = officeEl('div', 'office-ticker');
  const tickerWho = officeEl('span', 'ticker-who num', 'LIVE');
  const tickerText = officeEl('span', 'ticker-text', 'Live floor — select any desk or press Replay.');
  ticker.append(tickerWho, tickerText);

  const exportError = officeEl('div', 'journal-error');
  exportError.setAttribute('role', 'alert');
  exportError.hidden = true;
  office.replay = {
    saveGif, exportError, exporting: false, play, live, speed, scrub, readout, ticker, tickerWho, tickerText,
    index: -1, timer: 0, board: [], snap: null, sessionId: null,
  };
  play.addEventListener('click', () => {
    const r = office.replay;
    if (r.timer) officePauseReplay();
    else if (r.index < 0 || r.index >= r.board.length - 1) {
      r.index = 0;
      officeAdvanceReplay();
    } else officeAdvanceReplay();
    officeRefreshFrame();
  });
  live.addEventListener('click', () => {
    officePauseReplay();
    office.replay.index = -1;
    officeUpdateReplay(office.replay.latest);
  });
  scrub.addEventListener('input', () => {
    officePauseReplay();
    office.replay.index = Number(scrub.value);
    officeRefreshFrame();
  });
  speed.addEventListener('change', () => {
    if (office.replay.timer) officeAdvanceReplay();
  });
  const replay = office.replay;
  saveGif.addEventListener('click', () => {
    exportError.hidden = true;
    void officeSaveGif(replay);
  });
  root.append(controls, ticker, exportError);
  return root;
}

function officeGifAsset(url) {
  const image = new Image();
  image.src = url;
  return image.decode().then(() => image, () => null);
}

function officeGifText(ctx, value, x, y, width) {
  const text = officePlain(value, 180);
  if (ctx.measureText(text).width <= width) {
    ctx.fillText(text, x, y);
    return;
  }
  const chars = Array.from(text);
  while (chars.length && ctx.measureText(`${chars.join('')}…`).width > width) chars.pop();
  ctx.fillText(`${chars.join('')}…`, x, y);
}

function officeGifDraw(ctx, art, boardStep, status, palette, snap) {
  const { floor, seats } = art;
  ctx.drawImage(floor, 0, 0, OFFICE_STAGE_W, OFFICE_STAGE_H);
  const targets = new Set((boardStep.mentions || []).map((name) => officePersona(name, snap)));
  for (const [id, info] of seats) {
    if (id === 'lenny' || !(targets.has(id) || status.get(id) === 'working')) continue;
    ctx.save();
    ctx.strokeStyle = '#ffd376';
    ctx.shadowColor = '#ffc558';
    ctx.shadowBlur = 7;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (const [i, pair] of officeRoutePoints(id).split(' ').entries()) {
      const [x, y] = pair.split(',').map(Number);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();
  }
  for (const [id, { chair, desk, monitor, sheet, name, cfg }] of seats) {
    const { x, y, facing } = cfg;
    const state = status.get(id) || 'idle';
    const fromBack = facing === 'down';
    const side = facing === 'right' ? 1 : facing === 'left' ? -1 : 0;
    const accent = state === 'working' ? '#9aebad' : state === 'waiting' ? '#ffd376' : '#b1dbd0';
    if (state === 'working' || state === 'waiting') {
      ctx.save();
      ctx.shadowColor = ctx.strokeStyle = accent;
      ctx.shadowBlur = 8;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(x, y, 34, 24, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    function furniture() {
      if (desk) ctx.drawImage(desk, x - 31 + side * 11, y + (fromBack ? 0 : -20), 62, 33);
      if (monitor) ctx.drawImage(monitor, x - 17 + side * 16, y + (fromBack ? -11 : -27), 34, 19);
    }
    if (!fromBack) furniture();
    if (chair) ctx.drawImage(chair, x - 14 - side * 11, y + (fromBack ? -21 : 0), 28, 29);
    const frame = OFFICE_FACING_FRAME[facing] ?? 4;
    if (sheet) {
      const sw = sheet.naturalWidth / 3;
      const sh = sheet.naturalHeight / 3;
      ctx.drawImage(sheet, (frame % 3) * sw, Math.floor(frame / 3) * sh, sw, sh, x - 14 - side * 11, y - 21, 28, 28);
    } else {
      ctx.fillStyle = '#f7eedb';
      ctx.font = 'bold 12px Consolas, monospace';
      ctx.fillText(name.slice(0, 2), x - 7, y);
    }
    if (fromBack) furniture();
    const label = `${officeShortName(name)}${state === 'idle' ? '' : ` · ${OFFICE_STATE_LABEL[state]}`}`;
    ctx.font = 'bold 9px Consolas, monospace';
    const labelWidth = Math.ceil(ctx.measureText(label).width);
    ctx.fillStyle = '#1b2627';
    ctx.fillRect(x - labelWidth / 2 - 3, y + 23, labelWidth + 6, 14);
    ctx.fillStyle = state === 'idle' ? '#f7eedb' : accent;
    ctx.fillText(label, x - labelWidth / 2, y + 33);
  }
  const {body,note} = splitPersonalNote(boardStep.text);
  const base = boardStep.persona?.base || officePersona(boardStep.agent, snap);
  const speaker = boardStep.persona?.displayName || officeRosterInfo(snap, base).name;
  ctx.fillStyle = palette.panel;
  ctx.fillRect(0, OFFICE_STAGE_H, OFFICE_STAGE_W, 84);
  ctx.fillStyle = palette.signal;
  ctx.font = 'bold 13px Consolas, monospace';
  officeGifText(ctx, `SWARM0 · #${boardStep.seq} · ${speaker}`, 14, 437, 420);
  ctx.fillStyle = palette.ink;
  ctx.font = '15px Bahnschrift, Segoe UI, sans-serif';
  officeGifText(ctx, body || note, 14, 460, 420);
  if (note && body) {
    ctx.fillStyle = palette.muted;
    ctx.font = 'italic 13px Segoe UI, sans-serif';
    officeGifText(ctx, `“${note}”`, 14, 480, 420);
  }
}

async function officeSaveGif(replay) {
  if (replay.exporting || !replay.board.length) return;
  replay.exporting = true;
  replay.saveGif.disabled = true;
  replay.saveGif.textContent = 'Preparing GIF…';
  const board = [...replay.board].sort((a,b) => a.seq - b.seq);
  const snap = replay.snap;
  const nextPaint = () => new Promise((resolve) => setTimeout(resolve, 0));
  try {
    const encoder = window.SwarmGifEncoder;
    if (!encoder?.encodeAnimatedGif) throw new Error('GIF encoder did not load. Reopen SWARM0 and retry.');
    const floorUrl = (file) => `/office-sprite?name=${encodeURIComponent(file)}`;
    const assets = new Map();
    const load = (url) => {
      if (!assets.has(url)) assets.set(url, officeGifAsset(url));
      return assets.get(url);
    };
    const [floor, seats] = await Promise.all([
      load(floorUrl('office-bg.png')),
      Promise.all(Object.entries(OFFICE_SEATS).map(async ([id,cfg]) => {
        const info = officeRosterInfo(snap, id);
        const [chair, desk, monitor, sheet] = await Promise.all([
          load(floorUrl(cfg.chair)), load(floorUrl(cfg.desk)), load(floorUrl(cfg.prop)),
          load(info.entry?.mascotDirectionsUrl || `/mascot?name=${id}-directions.webp`),
        ]);
        return [id,{chair,desk,monitor,sheet,name:info.name,cfg}];
      })),
    ]);
    if (!floor) throw new Error('Office floor artwork did not load. Reopen SWARM0 and retry.');
    const canvas = document.createElement('canvas');
    canvas.width = OFFICE_STAGE_W;
    canvas.height = OFFICE_STAGE_H + 84;
    const ctx = canvas.getContext('2d', {willReadFrequently:true});
    if (!ctx) throw new Error('Canvas is unavailable.');
    ctx.imageSmoothingEnabled = false;
    const palette = Object.fromEntries(['panel','ink','signal','muted'].map((key) => [key,getComputedStyle(document.documentElement).getPropertyValue(`--${key}`).trim()]));
    const count = Math.min(36, board.length);
    const indices = Array.from({length:count}, (_,i) => count === 1 ? 0 : Math.round(i * (board.length - 1) / (count - 1)));
    const frames = [];
    const history = new Map();
    let next = 0;
    for (const index of indices) {
      while (next <= index) {
        const msg = board[next++];
        if (msg.kind === 'brief') for (const target of msg.mentions || []) history.set(target, 'waiting');
        history.set(msg.agent, msg.isDone ? 'done' : 'working');
      }
      const status = new Map();
      for (const [worker, value] of history) {
        const base = officePersona(worker, snap);
        const rank = { idle:0, done:1, waiting:2, working:3 };
        if (rank[value] > rank[status.get(base) || 'idle']) status.set(base,value);
      }
      officeGifDraw(ctx, {floor,seats}, board[index], status, palette, snap);
      frames.push(ctx.getImageData(0,0,canvas.width,canvas.height));
      replay.saveGif.textContent = `GIF ${frames.length}/${count}…`;
      await nextPaint();
    }
    replay.saveGif.textContent = 'Encoding GIF…';
    await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
    const blob = encoder.encodeAnimatedGif({width:canvas.width,height:canvas.height,frames,delayMs:500});
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'swarm0-workflow.gif';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  } catch (error) {
    replay.exportError.textContent = error instanceof Error ? `GIF export failed: ${error.message}` : 'GIF export failed. Try again.';
    replay.exportError.hidden = false;
  } finally {
    replay.exporting = false;
    replay.saveGif.disabled = !replay.board.length;
    replay.saveGif.textContent = 'Save GIF';
  }
}

function officePauseReplay() {
  clearTimeout(office.replay.timer);
  office.replay.timer = 0;
}

function officeAdvanceReplay() {
  const r = office.replay;
  officePauseReplay();
  if (r.index >= r.board.length - 1) return;
  const delay = Date.parse(r.board[r.index + 1].time) - Date.parse(r.board[r.index].time);
  r.timer = setTimeout(() => {
    r.index++;
    officeAdvanceReplay();
    officeRefreshFrame();
  }, Math.max(100, Math.min(5000, delay || 1000) / Number(r.speed.value)));
}

function officeRefreshFrame() {
  const r = office.replay;
  const msg = r.index >= 0 ? r.board[r.index] : null;
  const history = new Map();
  const lastNoteByBase = new Map();

  if (msg) {
    for (let i = 0; i <= r.index; i++) {
      const m = r.board[i];
      if (m.kind === 'brief') {
        for (const name of m.mentions || []) history.set(name, 'working');
      }
      history.set(m.agent, m.isDone ? 'done' : 'working');
      const base = m.persona?.base || officePersona(m.agent, r.snap);
      const note = extractPersonalNote(m.text);
      if (note) lastNoteByBase.set(base, note);
    }
  }

  const statusByPersona = new Map();
  for (const [name, status] of history) {
    const id = officePersona(name, r.snap);
    if (statusByPersona.get(id) !== 'working') statusByPersona.set(id, status);
  }

  for (const desk of office.desks.values()) {
    updateDesk(desk, r.snap, r.snap?.workers || [], r.board);
    if (msg) {
      desk.state = statusByPersona.get(desk.id) || 'idle';
      desk.status.textContent = OFFICE_STATE_LABEL[desk.state] || 'IDLE';
      desk.btn.className = `desk is-${desk.state}${office.selectedId === desk.id ? ' is-selected' : ''}`;
      desk.dot.className = `status-dot is-${desk.state}`;
      desk.ctxText.textContent = 'Replay';
      desk.fill.style.width = '0%';
      const replayNote = lastNoteByBase.get(desk.id) || '';
      desk.personalNote = replayNote;
      desk.say.textContent = replayNote ? `“${replayNote}”` : '';
    }
  }

  let active = 0;
  for (const pod of OFFICE_PODS) {
    const el = office.pods.get(pod.key);
    const count = pod.ids.filter((id) => ['working', 'waiting'].includes(office.desks.get(id).state)).length;
    active += count;
    el.classList.toggle('is-active', count > 0);
    el._count.textContent = `${count}/${pod.ids.length} active`;
  }

  office.metaEl.textContent = msg
    ? 'Status inferred from board'
    : r.snap?.hasSwarm
      ? `${active} active · ${office.desks.size} desks`
      : r.snap
        ? 'No swarm in session'
        : 'Loading office';

  r.play.textContent = r.timer ? 'Pause' : msg ? 'Play' : 'Replay';
  r.play.disabled = !r.board.length;
  r.saveGif.disabled = r.exporting || !r.board.length;
  r.live.disabled = !msg;
  r.scrub.disabled = !r.board.length;
  r.scrub.max = Math.max(0, r.board.length - 1);
  r.scrub.value = msg ? r.index : Math.max(0, r.board.length - 1);
  r.scrub.setAttribute('aria-valuetext', msg ? `Message ${msg.seq}` : 'Live');
  r.readout.textContent = msg
    ? `#${msg.seq} · ${fmtTime(msg.time)}`
    : r.board.length
      ? `#${r.board[0].seq}–#${r.board.at(-1).seq}`
      : 'No history';

  if (msg) {
    const speakerBase = msg.persona?.base || officePersona(msg.agent, r.snap);
    const speakerName = msg.persona?.displayName || officeRosterInfo(r.snap, speakerBase).name;
    const msgNote = extractPersonalNote(msg.text);
    r.tickerWho.textContent = speakerName.toUpperCase();
    r.tickerText.textContent = msgNote ? `“${msgNote}”` : officePlain(msg.text, 180);
    r.tickerText.classList.toggle('is-personal', Boolean(msgNote));
    if (OFFICE_SEATS[speakerBase]) office.selectedId = speakerBase;
  } else {
    let latestLiveNote = '';
    let latestSpeaker = '';
    for (let i = r.board.length - 1; i >= 0; i--) {
      const m = r.board[i];
      const n = extractPersonalNote(m.text);
      if (n) {
        latestLiveNote = n;
        latestSpeaker = m.persona?.displayName || officeRosterInfo(r.snap, officePersona(m.agent, r.snap)).name;
        break;
      }
    }
    if (latestLiveNote) {
      r.tickerWho.textContent = latestSpeaker.toUpperCase();
      r.tickerText.textContent = `“${latestLiveNote}”`;
      r.tickerText.classList.add('is-personal');
    } else {
      r.tickerWho.textContent = 'LIVE';
      r.tickerText.textContent = 'Live floor — select any desk or press Replay.';
      r.tickerText.classList.remove('is-personal');
    }
  }

  officeRenderScene();
  officeUpdateInspector();
}

function officeUpdateReplay(snap) {
  const r = office.replay;
  r.latest = snap;
  if (r.sessionId !== snap?.conversationId) {
    officePauseReplay();
    r.index = -1;
    r.sessionId = snap?.conversationId;
  }
  if (r.index < 0) {
    r.snap = snap;
    r.board = snap?.board || [];
  }
  officeRefreshFrame();
}
