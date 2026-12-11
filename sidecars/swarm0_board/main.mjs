// @ts-check
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
// @ts-expect-error -- Antigravity provides sidecar_sdk at runtime without published types.
import { SidecarApp, Response } from 'sidecar_sdk';
import {
  ID_RE,
  findAppDataDirs,
  listSessions,
  loadRoster,
  readSwarmData,
} from './lib/swarm-reader.mjs';
import {
  analyzeAgentContext,
  computeSwarmTotals,
  getQuotaSnapshot,
  refreshQuotaAsync,
} from './lib/context-analyzer.mjs';
import {
  MemoryStoreError,
  listMemories,
  readMemory,
  writeMemory,
} from './lib/memory-store.mjs';
import { JournalStoreError, listJournals, readJournal, writeJournal } from './lib/journal-store.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const UI_FILE_RE = /^[\w-]+\.js$/;
const AVATAR_FILE_RE = /^[a-z0-9_-]+\.png$/;
const MASCOT_FILE_RE = /^[a-z0-9_-]+\.webp$/;
const OFFICE_SPRITE_RE = /^[a-z0-9_-]+\.(png|webp|gif)$/;

/**
 * @param {number} status
 * @param {string} code
 * @param {string} message
 */
function jsonError(status, code, message) {
  return new Response(JSON.stringify({ error: { code, message } }), {
    status,
    contentType: 'application/json; charset=utf-8',
    headers: { 'Cache-Control': 'no-store' },
  });
}

/**
 * @param {string} raw
 */
function shortHash(raw) {
  return createHash('sha1').update(raw).digest('hex').slice(0, 16);
}

/**
 * @type {{
 *   page: (path: string, render: () => string) => void,
 *   api: (path: string, handler: (data: { [key: string]: any } | undefined) => unknown, method?: string) => void,
 *   run: () => void,
 *   config?: { conversationId?: string },
 * }}
 */
const app = new SidecarApp();

app.page('/', () => {
  const indexPath = join(__dirname, 'index.html');
  if (!existsSync(indexPath)) {
    return '<!doctype html><meta charset="utf-8"><title>SWARM0 UI</title><body><p>SWARM0 UI frontend not installed yet.</p></body>';
  }
  return readFileSync(indexPath, 'utf-8');
});

app.api(
  '/styles.css',
  () => {
    const cssPath = join(__dirname, 'styles.css');
    if (!existsSync(cssPath)) {
      return new Response('not found', { status: 404, contentType: 'text/plain; charset=utf-8' });
    }
    return new Response(readFileSync(cssPath, 'utf-8'), {
      contentType: 'text/css; charset=utf-8',
      headers: { 'Cache-Control': 'no-store' },
    });
  },
  'GET',
);

app.api(
  '/ui',
  (data) => {
    const name = typeof data?.file === 'string' ? data.file : '';
    const file = join(__dirname, 'ui', name);
    if (!UI_FILE_RE.test(name) || !existsSync(file)) {
      return new Response('not found', { status: 404, contentType: 'text/plain; charset=utf-8' });
    }
    return new Response(readFileSync(file, 'utf-8'), {
      contentType: 'application/javascript; charset=utf-8',
      headers: { 'Cache-Control': 'no-store' },
    });
  },
  'GET',
);

app.api(
  '/avatar',
  (data) => {
    const name = typeof data?.name === 'string' ? data.name : '';
    const file = join(__dirname, 'assets', 'avatars', name);
    if (!AVATAR_FILE_RE.test(name) || !existsSync(file)) {
      return new Response('not found', { status: 404, contentType: 'text/plain; charset=utf-8' });
    }
    return new Response(readFileSync(file), {
      contentType: 'image/png',
      headers: { 'Cache-Control': 'public, max-age=3600' },
    });
  },
  'GET',
);

app.api(
  '/mascot',
  (data) => {
    const name = typeof data?.name === 'string' ? data.name : '';
    const file = join(__dirname, 'assets', 'mascots', name);
    if (!MASCOT_FILE_RE.test(name) || !existsSync(file)) {
      return new Response('not found', { status: 404, contentType: 'text/plain; charset=utf-8' });
    }
    return new Response(readFileSync(file), {
      contentType: 'image/webp',
      headers: { 'Cache-Control': 'public, max-age=3600' },
    });
  },
  'GET',
);

app.api(
  '/office-sprite',
  (data) => {
    const name = typeof data?.name === 'string' ? data.name : '';
    const match = OFFICE_SPRITE_RE.exec(name);
    const file = join(__dirname, 'assets', 'office-sprites', name);
    if (!match || !existsSync(file)) {
      return new Response('not found', { status: 404, contentType: 'text/plain; charset=utf-8' });
    }
    const ext = match[1];
    const contentType = ext === 'webp' ? 'image/webp' : ext === 'gif' ? 'image/gif' : 'image/png';
    return new Response(readFileSync(file), {
      contentType,
      headers: { 'Cache-Control': 'public, max-age=3600' },
    });
  },
  'GET',
);

app.api(
  '/api/sessions',
  (data) => {
    const host = app.config?.conversationId || '';
    const limit = data?.limit != null ? Number(data.limit) : 40;
    const swarmOnly = data?.swarmOnly === '1' || data?.swarmOnly === true;
    return {
      current: ID_RE.test(host) ? host : '',
      sessions: listSessions({ limit, swarmOnly }),
    };
  },
  'GET',
);

app.api(
  '/api/swarm',
  (data) => {
    const conv = typeof data?.conversationId === 'string' && data.conversationId.trim()
      ? data.conversationId.trim()
      : app.config?.conversationId || '';

    if (!conv || !ID_RE.test(conv)) {
      return {
        conversationId: null,
        hasSwarm: false,
        etag: 'none',
        swarm: null,
        plan: null,
        totals: null,
        quota: null,
        roster: loadRoster(),
        workers: [],
        board: [],
        totalBoardCount: 0,
      };
    }

    const clientEtag = typeof data?.etag === 'string' ? data.etag : '';
    const boardLimit = data?.boardLimit != null ? Number(data.boardLimit) : 200;
    const appDataDirs = findAppDataDirs();

    refreshQuotaAsync({ force: clientEtag === '' });

    const swarmData = readSwarmData(conv, { appDataDirs, boardLimit });
    const quota = getQuotaSnapshot(appDataDirs);

    const workers = swarmData.workers.map((w) => ({
      ...w,
      metrics: analyzeAgentContext(w.conversationId, { appDataDirs, includeDetail: false }),
    }));

    const totals = computeSwarmTotals(workers);

    const metricsSig = workers
      .map((w) => `${w.name}:${w.status}:${w.metrics.turns}:${w.metrics.contextUsed}:${w.metrics.outputTokens}`)
      .join(',');
    const etag = shortHash(
      `${swarmData.swarmFilesEtag}|${boardLimit}|${quota?.fetchedAtMs ?? 0}|${metricsSig}`,
    );

    if (clientEtag && clientEtag === etag) {
      return { conversationId: conv, unchanged: true, etag };
    }

    return {
      conversationId: conv,
      etag,
      hasSwarm: swarmData.hasSwarm,
      swarm: swarmData.swarm,
      plan: swarmData.plan,
      totals,
      quota,
      roster: swarmData.roster,
      workers,
      board: swarmData.board,
      totalBoardCount: swarmData.totalBoardCount,
    };
  },
  'GET',
);

app.api(
  '/api/agent',
  (data) => {
    const conv = typeof data?.conversationId === 'string' ? data.conversationId.trim() : '';
    if (!conv || !ID_RE.test(conv)) {
      return jsonError(400, 'INVALID_CONVERSATION_ID', 'Query parameter "conversationId" must be a valid conversation ID');
    }
    return analyzeAgentContext(conv, { includeDetail: true });
  },
  'GET',
);

app.api(
  '/api/memory',
  (data) => {
    const agent = typeof data?.agent === 'string' ? data.agent.trim() : '';
    const file = typeof data?.file === 'string' ? data.file.trim() : '';
    if (!agent && !file) {
      return listMemories();
    }
    if (!agent || !file) {
      return jsonError(400, 'MISSING_PARAMETER', 'Provide both "agent" and "file" to read a memory file, or neither to list all');
    }
    try {
      return readMemory(agent, file);
    } catch (err) {
      if (err instanceof MemoryStoreError) return jsonError(err.statusCode, err.code, err.message);
      return jsonError(500, 'MEMORY_READ_ERROR', 'Unable to read memory file');
    }
  },
  'GET',
);

app.api(
  '/api/memory',
  (data) => {
    try {
      return writeMemory(data?.agent, data?.file, data?.content);
    } catch (err) {
      if (err instanceof MemoryStoreError) return jsonError(err.statusCode, err.code, err.message);
      return jsonError(500, 'MEMORY_WRITE_ERROR', 'Unable to save memory file');
    }
  },
  'POST',
);

app.api(
  '/api/journal',
  (data) => {
    try {
      return data?.file === undefined ? listJournals() : readJournal(data.file);
    } catch (err) {
      if (err instanceof JournalStoreError) return jsonError(err.statusCode, err.code, err.message);
      return jsonError(500, 'JOURNAL_READ_ERROR', 'Unable to read the journal.');
    }
  },
  'GET',
);

app.api(
  '/api/journal',
  (data) => {
    try {
      return writeJournal(data?.file, data?.content);
    } catch (err) {
      if (err instanceof JournalStoreError) return jsonError(err.statusCode, err.code, err.message);
      return jsonError(500, 'JOURNAL_WRITE_ERROR', 'Unable to save the journal.');
    }
  },
  'POST',
);

app.run();
