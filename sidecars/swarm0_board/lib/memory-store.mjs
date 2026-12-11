// @ts-check
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { ROSTER_NAMES, defaultSwarm0Root, loadRoster } from './swarm-reader.mjs';

const ALLOWED_AGENTS = new Set(ROSTER_NAMES);
const MEMORY_FILE_RE = /^[a-z0-9._-]+\.md$/;
const MAX_CONTENT_BYTES = 512 * 1024;

export class MemoryStoreError extends Error {
  /**
   * @param {number} statusCode
   * @param {string} code
   * @param {string} message
   */
  constructor(statusCode, code, message) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

/**
 * Validate agent name and optional filename, returning the strictly contained resolved path.
 * @param {unknown} agent
 * @param {unknown} file
 * @param {string} swarm0Root
 */
function resolveSafeMemoryPath(agent, file, swarm0Root) {
  if (typeof agent !== 'string' || !ALLOWED_AGENTS.has(agent)) {
    throw new MemoryStoreError(
      400,
      'INVALID_AGENT',
      `Field "agent" must be one of: ${ROSTER_NAMES.join(', ')}`,
    );
  }
  if (typeof file !== 'string' || !MEMORY_FILE_RE.test(file) || file.includes('..')) {
    throw new MemoryStoreError(
      400,
      'INVALID_FILENAME',
      'Field "file" must match ^[a-z0-9._-]+\\.md$ without path traversal segments',
    );
  }

  const memDir = resolve(swarm0Root, 'agents', agent, 'memory');
  const targetPath = resolve(memDir, file);
  const expectedPrefix = memDir.endsWith(sep) ? memDir : `${memDir}${sep}`;

  if (!targetPath.startsWith(expectedPrefix)) {
    throw new MemoryStoreError(400, 'PATH_TRAVERSAL', 'Resolved memory path escapes agent memory directory');
  }

  return { agent, file, memDir, targetPath };
}

/**
 * List all SWARM0 agents and their memory markdown files.
 * @param {{ swarm0Root?: string }} [options]
 */
export function listMemories({ swarm0Root = defaultSwarm0Root() } = {}) {
  const roster = loadRoster(swarm0Root);
  const agents = roster.map((persona) => {
    const memDir = resolve(swarm0Root, 'agents', persona.id, 'memory');
    const files = [];
    let entries = [];
    try {
      entries = readdirSync(memDir, { withFileTypes: true });
    } catch {
      entries = [];
    }
    for (const ent of entries) {
      if (!ent.isFile() || !MEMORY_FILE_RE.test(ent.name)) continue;
      const fullPath = join(memDir, ent.name);
      try {
        const st = statSync(fullPath);
        files.push({
          file: ent.name,
          size: st.size,
          updatedAt: new Date(st.mtimeMs).toISOString(),
        });
      } catch {
        // Ignore unreadable file.
      }
    }
    files.sort((a, b) => a.file.localeCompare(b.file));
    return {
      agent: persona.id,
      displayName: persona.name,
      role: persona.role,
      avatarUrl: persona.avatarUrl,
      files,
    };
  });

  return { agents };
}

/**
 * Read a single agent memory markdown file.
 * @param {unknown} agent
 * @param {unknown} file
 * @param {{ swarm0Root?: string }} [options]
 */
export function readMemory(agent, file, { swarm0Root = defaultSwarm0Root() } = {}) {
  const safe = resolveSafeMemoryPath(agent, file, swarm0Root);
  let st;
  try {
    st = statSync(safe.targetPath);
  } catch {
    throw new MemoryStoreError(404, 'MEMORY_NOT_FOUND', `Memory file "${safe.file}" not found for agent "${safe.agent}"`);
  }
  if (!st.isFile()) {
    throw new MemoryStoreError(404, 'MEMORY_NOT_FOUND', `Memory file "${safe.file}" is not a regular file`);
  }
  const content = readFileSync(safe.targetPath, 'utf-8');
  return {
    agent: safe.agent,
    file: safe.file,
    content,
    size: st.size,
    updatedAt: new Date(st.mtimeMs).toISOString(),
  };
}

/**
 * Atomically write a memory markdown file (`tmp` + `rename`) after strict validation.
 * @param {unknown} agent
 * @param {unknown} file
 * @param {unknown} content
 * @param {{ swarm0Root?: string }} [options]
 */
export function writeMemory(agent, file, content, { swarm0Root = defaultSwarm0Root() } = {}) {
  const safe = resolveSafeMemoryPath(agent, file, swarm0Root);
  if (typeof content !== 'string') {
    throw new MemoryStoreError(400, 'INVALID_CONTENT', 'Field "content" must be a UTF-8 string');
  }
  const byteLen = Buffer.byteLength(content, 'utf-8');
  if (byteLen > MAX_CONTENT_BYTES) {
    throw new MemoryStoreError(
      422,
      'CONTENT_TOO_LARGE',
      `Field "content" exceeds maximum size of ${MAX_CONTENT_BYTES} bytes`,
    );
  }

  mkdirSync(safe.memDir, { recursive: true });
  const tmpPath = join(safe.memDir, `.${safe.file}.${randomUUID()}.tmp`);
  try {
    writeFileSync(tmpPath, content, 'utf-8');
    renameSync(tmpPath, safe.targetPath);
  } catch (err) {
    try {
      unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup error if temp file was never created.
    }
    throw new MemoryStoreError(500, 'WRITE_FAILED', 'Failed to persist memory file');
  }

  const st = statSync(safe.targetPath);
  return {
    ok: true,
    agent: safe.agent,
    file: safe.file,
    size: st.size,
    updatedAt: new Date(st.mtimeMs).toISOString(),
  };
}
