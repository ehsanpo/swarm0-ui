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

const office = { root: null, desks: new Map(), pods: new Map(), noteEl: null, metaEl: null, onFocus: () => {}, bound: false };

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
  officeBuildScene(floor);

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
  root.append(head, officeBuildReplay(), floor, office.noteEl);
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
      const sprite = office.scene.buttons.get(d.id)?.firstChild;
      if (sprite) sprite.style.backgroundPosition = d.react.style.backgroundPosition;
    });
  }, 1400);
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

  officeUpdateReplay(snap);
}

const OFFICE_POS = {
  lenny: [215, 215], martin: [65, 265], rebecca: [143, 265], ida: [65, 342], luong: [143, 342],
  jony: [265, 65], andreas: [345, 65], david: [345, 143], fredrik: [278, 315], esi: [356, 315],
};
const isoPoint = (x, y, z = 0) => [430 + (x - y) * Math.sqrt(3) / 2, 63 + (x + y) / 2 - z];
const isoPoly = (cls, ...points) => `<polygon class="${cls}" points="${points.map(p => isoPoint(...p).join(',')).join(' ')}"/>`;
function isoBox(cls, x, y, z, w, d, h) {
  const a = [x, y, z+h], b = [x+w, y, z+h], c = [x+w, y+d, z+h], e = [x, y+d, z+h];
  return isoPoly(`${cls} iso-front`, e, c, [x+w,y+d,z], [x,y+d,z]) +
    isoPoly(`${cls} iso-side`, b, c, [x+w,y+d,z], [x+w,y,z]) + isoPoly(`${cls} iso-top`, a,b,c,e);
}
const isoLine = (cls, points) => `<polyline class="${cls}" points="${points.map(p => isoPoint(...p).join(',')).join(' ')}"/>`;

// Terminal layout adapted from dontbemichael floor-inline.html (MIT; assets/dontbemichael-LICENSE.txt).
function officeTerminal(x, y) {
  const screen = (xx, zz, w) => isoLine('iso-readout', [[x+xx,y-7,zz],[x+xx+w,y-7,zz]]);
  return isoBox('iso-desk',x-24,y-12,0,4,4,20) + isoBox('iso-desk',x+20,y+10,0,4,4,20) +
    isoBox('iso-desk',x-25,y-15,19,50,30,4) + isoBox('iso-screen',x-21,y-11,23,29,4,19) +
    screen(-21,37,29) + screen(-17,32,14) + screen(-17,27,19);
}

function officeBuildScene(floor) {
  const scene = officeEl('div', 'iso-office');
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns,'svg');
  svg.setAttribute('viewBox','0 0 860 520');
  svg.setAttribute('aria-hidden','true');
  let content = isoBox('iso-slab',0,0,-18,430,430,18);
  for(let i=20;i<430;i+=20) {
    content += isoLine('iso-grid',[[i,0],[i,430]]) + isoLine('iso-grid',[[0,i],[430,i]]);
  }
  content += isoBox('iso-pad iso-design',31,229,0,149,150,2) +
    isoBox('iso-pad iso-engineering',232,31,0,149,149,2) +
    isoBox('iso-pad iso-security',242,279,0,151,73,2);
  content += '<g class="iso-paths"></g>';
  for (const [id,[x,y]] of Object.entries(OFFICE_POS).sort((a,b)=>(a[1][0]+a[1][1])-(b[1][0]+b[1][1]))) {
    content += `<g data-seat="${id}">${id === 'lenny' ? isoBox('iso-glass',181,181,0,68,68,74) : officeTerminal(x,y)}</g>`;
  }
  for (const [x,y] of [[35,183],[401,176],[201,394]]) {
    const [px,py]=isoPoint(x,y,16);
    content += isoBox('iso-pot',x-7,y-7,0,14,14,16) + `<path class="iso-plant" d="M${px} ${py}q-19-24 0-12q12-25 16-14q-1 16-16 26Z"/>`;
  }
  content += isoBox('iso-cooler',97,102,0,18,18,28) + isoBox('iso-glass',100,105,28,12,12,16);
  svg.innerHTML = content;
  const counts = officeEl('div','iso-counts');
  const bubble = officeEl('div','iso-bubble');
  bubble.hidden = true;
  scene.append(svg, counts, bubble);
  floor.append(scene);
  office.scene = { paths: svg.querySelector('.iso-paths'), scene, counts, bubble, buttons: new Map() };
}

function officeRenderScene() {
  const sc = office.scene;
  const counts = { working:0,waiting:0,done:0,idle:0 };
  const replay = office.replay;
  const message = replay?.index >= 0 ? replay.board[replay.index] : null;
  const targets = new Set((message?.mentions || []).map(name => officePersona(name, replay.snap)));
  const speaker = message?.persona?.base || officePersona(message?.agent, replay?.snap);
  let lines = '';
  for (const [id,d] of office.desks) {
    const [x,y] = OFFICE_POS[id];
    const [px,py] = isoPoint(x,y,id === 'lenny' ? 45 : 30);
    if (!sc.buttons.has(id)) {
      const button = officeEl('button','iso-seat');
      button.type = 'button';
      button.style.setProperty('--seat-x',`${px/8.6}%`);
      button.style.setProperty('--seat-y',`${py/5.2}%`);
      const sprite = officeEl('span','iso-mascot');
      const hud = officeEl('span','iso-hud');
      hud.setAttribute('aria-hidden','true');
      hud.append(officeEl('strong'),officeEl('span'),officeEl('span','iso-hud-status'),officeEl('span'),officeEl('progress'));
      button.append(sprite,hud);
      button.addEventListener('click',() => d.btn.click());
      sc.scene.append(button);
      sc.buttons.set(id,button);
    }
    const button = sc.buttons.get(id);
    button.setAttribute('aria-label',`${d.name.textContent}: ${d.state}. Open agent details`);
    button.dataset.state = d.state;
    const sprite = d.state === 'working' && !officeMotion.matches ? d.react : d.dir;
    button.firstChild.style.backgroundImage = sprite.style.backgroundImage;
    button.firstChild.style.backgroundPosition = sprite.style.backgroundPosition;
    button.firstChild.textContent = d.dir.style.backgroundImage ? '' : d.name.textContent.slice(0,2);
    const [label,role,status,snippet,progress] = button.lastChild.children;
    label.textContent = d.name.textContent;
    role.textContent = d.role.textContent;
    status.textContent = d.state;
    snippet.textContent = d.say.textContent;
    progress.max = 100;
    const context = parseFloat(d.fill.style.width);
    progress.hidden = !d.ctxText.textContent.includes('%');
    progress.value = Number.isFinite(context) ? context : 0;
    counts[d.state]++;
    if (id !== 'lenny' && (message ? targets.has(id) : d.state === 'working')) {
      lines += isoLine('dispatch-line',[[215,215],[x,215],[x,y]]);
    }
  }
  if (sc.paths.innerHTML !== lines) sc.paths.innerHTML = lines;
  sc.counts.textContent = `${counts.working} working · ${counts.waiting} waiting · ${counts.done} done · ${office.desks.size} desks`;
  sc.bubble.hidden = !speaker || !OFFICE_POS[speaker];
  if (!sc.bubble.hidden) {
    const [x,y] = isoPoint(...OFFICE_POS[speaker],65);
    sc.bubble.style.setProperty('--seat-x',`${Math.max(20,Math.min(80,x/8.6))}%`);
    sc.bubble.style.setProperty('--seat-y',`${y/5.2}%`);
    sc.bubble.textContent = officePlain(message.text,110);
  }
}

function officePersona(name, snap) {
  if (name === 'coordinator') return 'lenny';
  return snap?.workers?.find(w => w.name === name)?.persona?.base || name;
}

function officeBuildReplay() {
  const root = officeEl('div','office-replay');
  root.setAttribute('role','group');
  root.setAttribute('aria-label','Session replay');
  const play = officeEl('button','btn btn-primary','Replay');
  const live = officeEl('button','btn','Live');
  play.type = live.type = 'button';
  const speed = officeEl('select');
  speed.setAttribute('aria-label','Playback speed');
  for (const rate of [1,2,5,10]) {
    const opt = officeEl('option','',`${rate}x`);
    opt.value = rate;
    speed.append(opt);
  }
  const scrub = officeEl('input');
  scrub.type = 'range';
  scrub.min = '0';
  scrub.setAttribute('aria-label','Board message');
  const readout = officeEl('output','num');
  const ticker = officeEl('div','office-ticker');
  office.replay = { play,live,speed,scrub,readout,ticker,index:-1,timer:0,board:[],snap:null,sessionId:null };
  play.addEventListener('click',() => {
    const r = office.replay;
    if (r.timer) officePauseReplay();
    else if (r.index < 0 || r.index >= r.board.length-1) {
      r.index = 0;
      officeAdvanceReplay();
    } else officeAdvanceReplay();
    officeRefreshFrame();
  });
  live.addEventListener('click',() => { officePauseReplay(); office.replay.index = -1; officeUpdateReplay(office.replay.latest); });
  scrub.addEventListener('input',() => { officePauseReplay(); office.replay.index = Number(scrub.value); officeRefreshFrame(); });
  speed.addEventListener('change',() => { if (office.replay.timer) officeAdvanceReplay(); });
  root.append(play,speed,scrub,readout,live,ticker);
  return root;
}

function officePauseReplay() {
  clearTimeout(office.replay.timer);
  office.replay.timer = 0;
}

function officeAdvanceReplay() {
  const r = office.replay;
  officePauseReplay();
  if (r.index >= r.board.length-1) return;
  const delay = Date.parse(r.board[r.index+1].time) - Date.parse(r.board[r.index].time);
  r.timer = setTimeout(() => { r.index++; officeAdvanceReplay(); officeRefreshFrame(); },
    Math.max(100,Math.min(5000, delay || 1000)/Number(r.speed.value)));
}

function officeRefreshFrame() {
  const r = office.replay;
  const msg = r.board[r.index];
  const history = new Map();
  const last = new Map();
  for (let i=0;i<=r.index;i++) {
    const m = r.board[i];
    if (m.kind === 'brief') {
      for (const name of m.mentions || []) history.set(name,'working');
    }
    history.set(m.agent,m.isDone ? 'done' : 'working');
    last.set(m.persona?.base || officePersona(m.agent,r.snap),m);
  }
  const statusByPersona = new Map();
  for (const [name,status] of history) {
    const id = officePersona(name,r.snap);
    if (statusByPersona.get(id) !== 'working') statusByPersona.set(id,status);
  }
  for (const desk of office.desks.values()) {
    updateDesk(desk,r.snap,r.snap?.workers || []);
    if (msg) {
      desk.state = statusByPersona.get(desk.id) || 'idle';
      desk.status.textContent = desk.state;
      desk.btn.className = `desk is-${desk.state}`;
      desk.btn.querySelector('.status-dot').className = `status-dot is-${desk.state}`;
      desk.ctxText.textContent = 'Context not recorded';
      desk.fill.style.width = '0%';
      desk.say.textContent = officePlain(last.get(desk.id)?.text,90);
    }
  }
  let active=0;
  for (const pod of OFFICE_PODS) {
    const el = office.pods.get(pod.key);
    const count = pod.ids.filter(id => ['working','waiting'].includes(office.desks.get(id).state)).length;
    active+=count;
    el.classList.toggle('is-active',count>0);
    el._count.textContent = `${count}/${pod.ids.length} active`;
  }
  office.metaEl.textContent = msg ? 'Status inferred from board posts' : r.snap?.hasSwarm ? `${active} active · ${office.desks.size} desks` : r.snap ? 'No swarm in this session' : 'Loading office';
  r.play.textContent = r.timer ? 'Pause' : msg ? 'Play' : 'Replay';
  r.play.disabled = !r.board.length;
  r.live.disabled = !msg;
  r.scrub.disabled = !r.board.length;
  r.scrub.max = Math.max(0,r.board.length-1);
  r.scrub.value = msg ? r.index : Math.max(0,r.board.length-1);
  r.scrub.setAttribute('aria-valuetext', msg ? `Message ${msg.seq}` : 'Live');
  r.readout.textContent = msg ? `#${msg.seq} · ${fmtTime(msg.time)}` : r.board.length ? `#${r.board[0].seq}–#${r.board.at(-1).seq}` : 'No history';
  r.ticker.textContent = msg ? `${msg.persona?.displayName || msg.agent}: ${officePlain(msg.text,240)}` : '';
  officeRenderScene();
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
