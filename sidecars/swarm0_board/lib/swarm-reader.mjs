// @ts-check
import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';

export const ID_RE = /^[0-9a-f-]{8,}$/i;

export const ROSTER_NAMES = [
  'lenny',
  'rebecca',
  'ida',
  'andreas',
  'fredrik',
  'jony',
  'luong',
  'martin',
  'david',
  'esi',
];

const ROSTER_SET = new Set(ROSTER_NAMES);

/** @type {Record<string, string>} */
const DEPARTMENTS = {
  lenny: 'command',
  martin: 'design',
  rebecca: 'design',
  ida: 'design',
  luong: 'design',
  jony: 'engineering',
  andreas: 'engineering',
  david: 'engineering',
  fredrik: 'security',
  esi: 'security',
};

const FALLBACK_ROLES = {
  lenny: 'Swarm0 Orchestrator',
  rebecca: 'Senior UX Designer',
  ida: 'Senior Copywriter',
  andreas: 'Senior Backend Lead',
  fredrik: 'Backend Security Engineer',
  jony: 'Senior Frontend Lead',
  luong: 'Creative Technologist',
  martin: 'Head of Design',
  david: 'Frontend Dev Intern',
  esi: 'Fullstack & A11y Specialist',
};

/** @type {Map<string, { sig: string, persona: { id: string, name: string, role: string, tagline: string, avatarUrl: string, department: string, mascotDirectionsUrl: string, mascotReactionsUrl: string } }>} */
const identityCache = new Map();

/** @type {Map<string, { sig: string, lines: any[] }>} */
const boardCache = new Map();

/** @type {Map<string, string>} */
const transcriptPathCache = new Map();

export function defaultSwarm0Root(env = process.env, home = homedir()) {
  return env.SWARM0_ROOT || join(home, '.swarm0');
}

/**
 * Locate Antigravity app data directories containing a `brain/` folder.
 * @param {{ env?: NodeJS.ProcessEnv, home?: string }} [options]
 * @returns {string[]}
 */
export function findAppDataDirs({ env = process.env, home = homedir() } = {}) {
  const dataDir = env.ANTIGRAVITY_EXECUTABLE_DATA_DIR;
  if (dataDir) {
    for (let d = dataDir; d !== dirname(d); d = dirname(d)) {
      if (basename(d) !== 'sidecar_data') continue;
      const appData = dirname(d);
      return existsSync(join(appData, 'brain')) ? [appData] : [];
    }
    return [];
  }
  const geminiRoot = join(home, '.gemini');
  try {
    return readdirSync(geminiRoot)
      .sort()
      .map((name) => join(geminiRoot, name))
      .filter((dir) => existsSync(join(dir, 'brain')));
  } catch {
    return [];
  }
}

/**
 * Locate `<appData>/brain/<conversationId>` on disk.
 * @param {string} conversationId
 * @param {string[]} [appDataDirs]
 * @returns {string | null}
 */
export function findConversationDir(conversationId, appDataDirs = findAppDataDirs()) {
  if (!conversationId || !ID_RE.test(conversationId)) return null;
  for (const appData of appDataDirs) {
    const dir = join(appData, 'brain', conversationId);
    if (existsSync(dir)) return dir;
  }
  return null;
}

/**
 * Locate `transcript_full.jsonl` (preferred) or `transcript.jsonl` for a conversation.
 * @param {string} conversationId
 * @param {string[]} [appDataDirs]
 * @returns {{ path: string, stat: import('node:fs').Stats } | null}
 */
export function findTranscriptFile(conversationId, appDataDirs = findAppDataDirs()) {
  if (!conversationId || !ID_RE.test(conversationId)) return null;
  const cachedPath = transcriptPathCache.get(conversationId);
  if (cachedPath) {
    try {
      const stat = statSync(cachedPath);
      if (stat.isFile()) return { path: cachedPath, stat };
    } catch {
      transcriptPathCache.delete(conversationId);
    }
  }
  for (const appData of appDataDirs) {
    const logsDir = join(appData, 'brain', conversationId, '.system_generated', 'logs');
    for (const fileName of ['transcript_full.jsonl', 'transcript.jsonl']) {
      const candidate = join(logsDir, fileName);
      try {
        const stat = statSync(candidate);
        if (stat.isFile()) {
          if (transcriptPathCache.size > 512) transcriptPathCache.delete(transcriptPathCache.keys().next().value);
          transcriptPathCache.set(conversationId, candidate);
          return { path: candidate, stat };
        }
      } catch {
        // Check next candidate.
      }
    }
  }
  return null;
}

/**
 * Parse `IDENTITY.md` for a single SWARM0 agent.
 * @param {string} id
 * @param {string} swarm0Root
 */
function readIdentity(id, swarm0Root) {
  const filePath = join(swarm0Root, 'agents', id, 'IDENTITY.md');
  let sig = 'missing';
  try {
    const st = statSync(filePath);
    sig = `${st.mtimeMs}:${st.size}`;
  } catch {
    sig = 'missing';
  }
  const cached = identityCache.get(filePath);
  if (cached && cached.sig === sig) return cached.persona;

  const fallbackName = id.charAt(0).toUpperCase() + id.slice(1);
  let name = fallbackName;
  let role = FALLBACK_ROLES[id] || 'Swarm Agent';
  let tagline = '';

  if (sig !== 'missing') {
    try {
      const text = readFileSync(filePath, 'utf-8');
      const nameMatch = /^-\s*Name:\s*(.+)$/im.exec(text);
      if (nameMatch) name = nameMatch[1].trim();
      const roleMatch = /^-\s*Role(?:\s+archetype)?:\s*(.+)$/im.exec(text);
      if (roleMatch) role = roleMatch[1].trim();
      const vibeMatch = /^-\s*Vibe:\s*(.+)$/im.exec(text);
      if (vibeMatch) {
        const firstSentence = vibeMatch[1].trim().split(/(?<=[.!?])\s+/)[0] || vibeMatch[1].trim();
        tagline = firstSentence;
      }
    } catch {
      // Keep fallback persona metadata.
    }
  }

  const persona = {
    id,
    name,
    role,
    tagline,
    avatarUrl: `/avatar?name=${id}.png`,
    department: DEPARTMENTS[id],
    mascotDirectionsUrl: `/mascot?name=${id}-directions.webp`,
    mascotReactionsUrl: `/mascot?name=${id}-reactions.webp`,
  };
  identityCache.set(filePath, { sig, persona });
  return persona;
}

/**
 * Load all 10 SWARM0 personas from `~/.swarm0/agents/<id>/IDENTITY.md`.
 * @param {string} [swarm0Root]
 */
export function loadRoster(swarm0Root = defaultSwarm0Root()) {
  return ROSTER_NAMES.map((id) => readIdentity(id, swarm0Root));
}

/**
 * Map a swarm member name (e.g. `jony-deck`, `andreas-8`, `coordinator`) to its base SWARM0 persona.
 * @param {string} memberName
 * @param {string} [role]
 * @param {Map<string, ReturnType<typeof readIdentity>>} [rosterMap]
 */
export function resolvePersona(memberName, role = 'worker', rosterMap = null) {
  const raw = String(memberName || '').trim();
  const lower = raw.toLowerCase();
  let base = null;

  if (lower === 'coordinator' || role === 'coordinator') {
    base = 'lenny';
  } else if (ROSTER_SET.has(lower)) {
    base = lower;
  } else {
    const prefix = lower.split(/[-_]/)[0];
    if (ROSTER_SET.has(prefix)) base = prefix;
  }

  if (base) {
    const entry = rosterMap?.get(base) || readIdentity(base, defaultSwarm0Root());
    return {
      base,
      displayName: entry.name,
      role: entry.role,
      tagline: entry.tagline,
      avatarUrl: entry.avatarUrl,
      department: entry.department,
      mascotDirectionsUrl: entry.mascotDirectionsUrl,
      mascotReactionsUrl: entry.mascotReactionsUrl,
    };
  }

  return {
    base: null,
    displayName: raw || 'Unknown',
    role: role === 'coordinator' ? 'Coordinator' : 'Swarm Worker',
    tagline: '',
    avatarUrl: null,
    department: null,
    mascotDirectionsUrl: null,
    mascotReactionsUrl: null,
  };
}

/**
 * @param {string} filePath
 */
function readJsonSafe(filePath) {
  try {
    return JSON.parse(readFileSync(filePath, 'utf-8'));
  } catch {
    return null;
  }
}

/**
 * @param {string} filePath
 */
function statSig(filePath) {
  try {
    const st = statSync(filePath);
    return `${st.mtimeMs}:${st.size}`;
  } catch {
    return '0:0';
  }
}

/**
 * Derive a normalized UI status string from Antigravity's member record.
 * @param {any} m
 * @returns {'running' | 'waiting' | 'stopped' | 'killed'}
 */
function normalizeMemberStatus(m) {
  if (!m || typeof m !== 'object') return 'stopped';
  if (m.killed || String(m.phase || '').toUpperCase() === 'KILLED' || String(m.desired_state || '').toUpperCase() === 'KILLED') {
    return 'killed';
  }
  const phase = String(m.phase || m.desired_state || '').toUpperCase();
  if (phase === 'STOPPED') return 'stopped';
  const wake = String(m.wake_mode || '').toLowerCase();
  if (wake === 'working') return 'running';
  if (wake === 'mentions' || wake === 'all' || wake === 'waiting') return 'waiting';
  return phase === 'RUNNING' ? 'running' : 'stopped';
}

/**
 * @param {string} text
 * @returns {string[]}
 */
function extractMentions(text) {
  if (!text) return [];
  const seen = new Set();
  const re = /(?:^|[\s(])@([a-z0-9][a-z0-9_-]*)/gi;
  let m;
  while ((m = re.exec(text)) !== null) {
    seen.add(m[1].toLowerCase());
  }
  return [...seen];
}

/**
 * Parse `board.jsonl` with stat caching.
 * @param {string} filePath
 */
function readBoardLines(filePath) {
  const sig = statSig(filePath);
  if (sig === '0:0') return [];
  const cached = boardCache.get(filePath);
  if (cached && cached.sig === sig) return cached.lines;

  const lines = [];
  try {
    const raw = readFileSync(filePath, 'utf-8');
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const obj = JSON.parse(trimmed);
        if (obj && typeof obj === 'object') lines.push(obj);
      } catch {
        // Ignore partial trailing line while Antigravity appends.
      }
    }
  } catch {
    return [];
  }
  if (boardCache.size > 32) boardCache.delete(boardCache.keys().next().value);
  boardCache.set(filePath, { sig, lines });
  return lines;
}

/**
 * Read `subagents/*.json` metadata indexed by child conversationId.
 * @param {string} convDir
 */
function readSubagentRecords(convDir) {
  const subDir = join(convDir, '.system_generated', 'subagents');
  /** @type {Map<string, any>} */
  const map = new Map();
  let entries;
  try {
    entries = readdirSync(subDir);
  } catch {
    return map;
  }
  for (const name of entries) {
    if (!name.endsWith('.json')) continue;
    const rec = readJsonSafe(join(subDir, name));
    if (rec && typeof rec.conversationId === 'string') {
      map.set(rec.conversationId, rec);
    }
  }
  return map;
}

/**
 * Read all swarm files for a conversation.
 * @param {string} conversationId
 * @param {{ appDataDirs?: string[], swarm0Root?: string, boardLimit?: number }} [options]
 */
export function readSwarmData(
  conversationId,
  { appDataDirs = findAppDataDirs(), swarm0Root = defaultSwarm0Root(), boardLimit = 200 } = {},
) {
  const roster = loadRoster(swarm0Root);
  const rosterMap = new Map(roster.map((r) => [r.id, r]));

  const convDir = findConversationDir(conversationId, appDataDirs);
  if (!convDir) {
    return {
      conversationId,
      hasSwarm: false,
      swarmFilesEtag: 'missing',
      swarm: null,
      plan: null,
      roster,
      workers: [],
      board: [],
      totalBoardCount: 0,
    };
  }

  const swarmDir = join(convDir, '.system_generated', 'swarm');
  const swarmPath = join(swarmDir, 'swarm.json');
  const membersPath = join(swarmDir, 'members.json');
  const planPath = join(swarmDir, 'plan.json');
  const boardPath = join(swarmDir, 'board.jsonl');

  const swarmFilesEtag = [statSig(swarmPath), statSig(membersPath), statSig(planPath), statSig(boardPath)].join('|');

  const swarmJson = readJsonSafe(swarmPath);
  const membersJson = readJsonSafe(membersPath);
  const planJson = readJsonSafe(planPath);
  const rawBoard = readBoardLines(boardPath);

  const hasSwarm = Boolean(swarmJson || membersJson || rawBoard.length > 0);
  if (!hasSwarm) {
    return {
      conversationId,
      hasSwarm: false,
      swarmFilesEtag,
      swarm: null,
      plan: null,
      roster,
      workers: [],
      board: [],
      totalBoardCount: 0,
    };
  }

  const subagents = readSubagentRecords(convDir);
  const rawMembers = membersJson?.members && typeof membersJson.members === 'object' ? membersJson.members : {};

  const workers = Object.entries(rawMembers).map(([name, m]) => {
    const convId = typeof m?.conversation_id === 'string' ? m.conversation_id : '';
    const sub = convId ? subagents.get(convId) : null;
    const role = m?.role === 'coordinator' || name === 'coordinator' ? 'coordinator' : 'worker';
    const status = normalizeMemberStatus(m);
    const persona = resolvePersona(name, role, rosterMap);
    return {
      name,
      conversationId: convId,
      role,
      status,
      phase: typeof m?.phase === 'string' ? m.phase : status.toUpperCase(),
      wakeMode: typeof m?.wake_mode === 'string' ? m.wake_mode : null,
      killed: status === 'killed',
      model: typeof m?.applied_model === 'string' ? m.applied_model : typeof m?.model === 'string' ? m.model : '',
      workspaceMode: typeof m?.workspace_mode === 'string' ? m.workspace_mode : 'inherit',
      workspace: typeof m?.workspace === 'string' ? m.workspace : null,
      lastReadSeq: Number.isFinite(Number(m?.last_read_seq)) ? Number(m.last_read_seq) : 0,
      waitSince: Number.isFinite(Number(m?.wait_since)) ? Number(m.wait_since) : 0,
      spawnStepIndex: Number.isFinite(Number(sub?.spawnStepIndex)) ? Number(sub.spawnStepIndex) : null,
      subagentState: typeof sub?.state === 'string' ? sub.state : null,
      persona,
    };
  });

  // Coordinator first, then active workers alphabetically, then killed workers by most recent seq.
  workers.sort((a, b) => {
    if (a.role === 'coordinator' && b.role !== 'coordinator') return -1;
    if (b.role === 'coordinator' && a.role !== 'coordinator') return 1;
    if (a.killed !== b.killed) return a.killed ? 1 : -1;
    if (!a.killed) return a.name.localeCompare(b.name);
    return b.lastReadSeq - a.lastReadSeq || a.name.localeCompare(b.name);
  });

  const limit = Number.isFinite(Number(boardLimit)) ? Math.max(0, Math.floor(Number(boardLimit))) : 200;
  const slicedBoard = limit > 0 && rawBoard.length > limit ? rawBoard.slice(-limit) : rawBoard;

  const board = slicedBoard.map((entry) => {
    const agent = typeof entry.agent === 'string' ? entry.agent : 'unknown';
    const text = typeof entry.text === 'string' ? entry.text : '';
    const persona = resolvePersona(agent, agent === 'coordinator' ? 'coordinator' : 'worker', rosterMap);
    return {
      seq: Number.isFinite(Number(entry.seq)) ? Number(entry.seq) : 0,
      agent,
      persona: {
        base: persona.base,
        displayName: persona.displayName,
        role: persona.role,
        avatarUrl: persona.avatarUrl,
        department: persona.department,
        mascotDirectionsUrl: persona.mascotDirectionsUrl,
        mascotReactionsUrl: persona.mascotReactionsUrl,
      },
      text,
      time: typeof entry.time === 'string' ? entry.time : '',
      kind: typeof entry.kind === 'string' ? entry.kind : null,
      requestId: typeof entry.request_id === 'string' ? entry.request_id : null,
      mentions: extractMentions(text),
      isDone: /\[done\]/i.test(text),
    };
  });

  const activeCount = workers.filter((w) => !w.killed).length;

  return {
    conversationId,
    hasSwarm: true,
    swarmFilesEtag,
    swarm: {
      swarmId: swarmJson?.swarm_id || conversationId,
      title: typeof membersJson?.title === 'string' ? membersJson.title : '',
      backend: typeof swarmJson?.backend === 'string' ? swarmJson.backend : 'local',
      createdAt: typeof swarmJson?.created_at === 'string' ? swarmJson.created_at : null,
      activeCount,
      totalCount: workers.length,
    },
    plan: planJson
      ? {
          goal: planJson.goal || null,
          tasks: planJson.tasks && typeof planJson.tasks === 'object' ? planJson.tasks : {},
          threads: Array.isArray(planJson.threads) ? planJson.threads : [],
        }
      : null,
    roster,
    workers,
    board,
    totalBoardCount: rawBoard.length,
  };
}

/**
 * Extract a concise title from the first user prompt in a transcript (reads at most 32KB).
 * @param {string} filePath
 */
function extractSessionTitle(filePath) {
  let fd;
  try {
    fd = openSync(filePath, 'r');
    const buf = Buffer.allocUnsafe(32768);
    const bytes = readSync(fd, buf, 0, buf.length, 0);
    if (bytes <= 0) return { title: '', isSubagent: false };
    const chunk = buf.subarray(0, bytes).toString('utf-8');
    const lines = chunk.split('\n');
    let isSubagent = false;

    for (let i = 0; i < lines.length; i++) {
      const trimmed = lines[i].trim();
      if (!trimmed || !trimmed.startsWith('{') || !trimmed.endsWith('}')) continue;
      try {
        const obj = JSON.parse(trimmed);
        if (i === 0 && obj.type === 'SYSTEM_MESSAGE' && typeof obj.content === 'string') {
          if (/\[Message\][^\n]*?\bsender=(?:system|[0-9a-f-]{8,})/i.test(obj.content)) {
            isSubagent = true;
          }
        }
        if ((obj.type === 'USER_INPUT' || obj.source === 'USER_EXPLICIT') && typeof obj.content === 'string') {
          const req = /<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i.exec(obj.content);
          let text = (req ? req[1] : obj.content)
            .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, ' ')
            .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, ' ')
            .replace(/<\/?USER_REQUEST>/gi, ' ')
            .replace(/\s+/g, ' ')
            .trim();
          if (text.length > 64) text = `${text.slice(0, 63)}…`;
          if (text) return { title: text, isSubagent };
        }
      } catch {
        // Ignore truncated line.
      }
    }
    return { title: '', isSubagent };
  } catch {
    return { title: '', isSubagent: false };
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // Ignore close error.
      }
    }
  }
}

/**
 * List recent Antigravity sessions with `hasSwarm` flag so the UI can switch between active/past swarms.
 * @param {{ appDataDirs?: string[], limit?: number, swarmOnly?: boolean }} [options]
 */
export function listSessions({ appDataDirs = findAppDataDirs(), limit = 40, swarmOnly = false } = {}) {
  const max = Number.isFinite(Number(limit)) ? Math.min(200, Math.max(1, Math.floor(Number(limit)))) : 40;
  const rows = [];

  for (const appData of appDataDirs) {
    const brainDir = join(appData, 'brain');
    let entries;
    try {
      entries = readdirSync(brainDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const ent of entries) {
      if (!ent.isDirectory() || !ID_RE.test(ent.name)) continue;
      const convDir = join(brainDir, ent.name);
      const membersPath = join(convDir, '.system_generated', 'swarm', 'members.json');
      const boardPath = join(convDir, '.system_generated', 'swarm', 'board.jsonl');
      const hasSwarm = existsSync(membersPath) || existsSync(boardPath);

      if (swarmOnly && !hasSwarm) continue;

      let transcriptPath = '';
      let mtimeMs = 0;
      const logsDir = join(convDir, '.system_generated', 'logs');
      for (const fileName of ['transcript_full.jsonl', 'transcript.jsonl']) {
        const candidate = join(logsDir, fileName);
        try {
          const st = statSync(candidate);
          if (st.isFile()) {
            transcriptPath = candidate;
            mtimeMs = st.mtimeMs;
            break;
          }
        } catch {
          // Check next transcript file.
        }
      }

      if (hasSwarm) {
        try {
          mtimeMs = Math.max(mtimeMs, statSync(membersPath).mtimeMs);
        } catch {
          // Ignore missing members.json.
        }
        try {
          mtimeMs = Math.max(mtimeMs, statSync(boardPath).mtimeMs);
        } catch {
          // Ignore missing board.jsonl.
        }
      }

      if (!transcriptPath && !hasSwarm) continue;

      rows.push({ id: ent.name, convDir, membersPath, transcriptPath, mtimeMs, hasSwarm });
    }
  }

  rows.sort((a, b) => b.mtimeMs - a.mtimeMs || a.id.localeCompare(b.id));

  const sessions = [];
  for (const row of rows) {
    if (sessions.length >= max) break;

    let swarmTitle = '';
    let activeWorkers = 0;
    let totalWorkers = 0;

    if (row.hasSwarm) {
      const m = readJsonSafe(row.membersPath);
      if (m && typeof m.title === 'string') swarmTitle = m.title;
      if (m?.members && typeof m.members === 'object') {
        const vals = Object.values(m.members);
        totalWorkers = vals.length;
        activeWorkers = vals.filter((w) => normalizeMemberStatus(w) !== 'killed').length;
      }
    }

    const meta = row.transcriptPath ? extractSessionTitle(row.transcriptPath) : { title: '', isSubagent: false };
    if (!row.hasSwarm && meta.isSubagent) continue;

    sessions.push({
      id: row.id,
      title: swarmTitle || meta.title || row.id.slice(0, 8),
      swarmTitle: swarmTitle || null,
      mtimeMs: row.mtimeMs,
      hasSwarm: row.hasSwarm,
      activeWorkers,
      totalWorkers,
    });
  }

  return sessions;
}
