// @ts-check
import { randomUUID } from 'node:crypto';
import { constants, closeSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { defaultSwarm0Root } from './swarm-reader.mjs';

const FILE_RE = /^(?:[a-zA-Z0-9._-]+\/)?[a-zA-Z0-9._-]+\.md$/;
const WINDOWS_DEVICE_RE = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i;
const TEMPLATE = '_TEMPLATE.MD';
const MAX_CONTENT_BYTES = 512 * 1024;

export class JournalStoreError extends Error {
  /** @param {number} statusCode @param {string} code @param {string} message */
  constructor(statusCode, code, message) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

/** @param {string} file */
function isJournalFile(file) {
  return FILE_RE.exec(file)?.[0] === file && file.split('/').every((part) =>
    part.length <= 255 && !part.endsWith('.') && !WINDOWS_DEVICE_RE.test(part));
}

/** @param {unknown} file */
function validateFile(file) {
  if (typeof file !== 'string' || !isJournalFile(file)) {
    throw new JournalStoreError(400, 'INVALID_JOURNAL_FILE', 'Use a .md filename, optionally prefixed by one project directory. Use only letters, numbers, dots, underscores or hyphens in each name.');
  }
  return file;
}

/** @param {unknown} err */
function isMissing(err) {
  return err instanceof Error && 'code' in err && err.code === 'ENOENT';
}

/** @param {string} dir */
function checkedDirectory(dir) {
  try {
    const stat = lstatSync(dir);
    if (!stat.isDirectory() || realpathSync(dir) !== dir) {
      throw new JournalStoreError(403, 'UNSAFE_JOURNAL_DIRECTORY', 'Journal directories must not redirect to another location.');
    }
    return dir;
  } catch (err) {
    if (isMissing(err)) return null;
    throw err;
  }
}

function journalDirectory() {
  const dir = resolve(defaultSwarm0Root(), 'journal');
  try {
    const root = realpathSync(dirname(dir));
    return checkedDirectory(join(root, 'journal'));
  } catch (err) {
    if (isMissing(err)) return null;
    throw err;
  }
}

/** @param {string} root @param {string} project @param {boolean} [create] */
function projectDirectory(root, project, create = false) {
  const dir = join(root, project);
  if (create && !checkedDirectory(dir)) {
    try {
      mkdirSync(dir);
    } catch (err) {
      if (!(err instanceof Error && 'code' in err && err.code === 'EEXIST')) throw err;
    }
  }
  return checkedDirectory(dir);
}

/** @param {string} path @param {string} dir */
function existingFile(path, dir) {
  if (dirname(path) !== dir) throw new JournalStoreError(400, 'INVALID_JOURNAL_FILE', 'Use a valid journal path.');
  let stat;
  try {
    stat = lstatSync(path);
  } catch (err) {
    if (isMissing(err)) return null;
    throw err;
  }
  if (!stat.isFile() || stat.nlink !== 1 || dirname(realpathSync(path)) !== dir) {
    throw new JournalStoreError(403, 'UNSAFE_JOURNAL_FILE', 'Journal files must be regular files inside the journal directory.');
  }
  return stat;
}

/** @param {string} dir @param {string} name @param {string} file */
function loadFile(dir, name, file) {
  const path = resolve(dir, name);
  const stat = existingFile(path, dir);
  if (!stat) return null;
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const actual = fstatSync(fd);
    if (!actual.isFile() || actual.nlink !== 1 || stat.ino !== actual.ino || stat.dev !== actual.dev) {
      throw new JournalStoreError(403, 'UNSAFE_JOURNAL_FILE', 'Journal files must be regular files inside the journal directory.');
    }
    return { file, content: readFileSync(fd, 'utf8'), size: actual.size, updatedAt: actual.mtime.toISOString() };
  } finally {
    closeSync(fd);
  }
}

/** @param {NonNullable<ReturnType<typeof loadFile>>} journal */
function summarize({ file, content, size, updatedAt }) {
  const heading = /^#[ \t]+([^\r\n]+)$/m.exec(content);
  const title = heading?.[1].trim() || (file.split('/').at(-1) ?? file).slice(0, -3);
  const date = /\d{4}-\d{2}-\d{2}/.exec(file)?.[0]
    ?? /\d{4}-\d{2}-\d{2}/.exec(title)?.[0]
    ?? updatedAt.slice(0, 10);
  const excerpt = (heading ? content.slice(heading.index + heading[0].length) : content).trim().replace(/\s+/g, ' ').slice(0, 180);
  return { file, title, date, excerpt, size, updatedAt };
}

export function listJournals() {
  const root = journalDirectory();
  /** @type {ReturnType<typeof summarize>[]} */
  const entries = [];
  /** @type {string|null} */
  let template = null;
  /** @param {string} dir @param {string} prefix */
  function scan(dir, prefix) {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      const file = prefix + item.name;
      try {
        if (!prefix && item.isDirectory() && isJournalFile(`${item.name}/entry.md`)) {
          const project = projectDirectory(dir, item.name);
          if (project) scan(project, `${item.name}/`);
        } else if (item.isFile() && isJournalFile(file)) {
          const journal = loadFile(dir, item.name, file);
          if (!journal) continue;
          if (file.toUpperCase() === TEMPLATE) template = journal.content;
          else entries.push(summarize(journal));
        }
      } catch (err) {
        if (!isMissing(err) && !(err instanceof JournalStoreError && err.statusCode === 403)) throw err;
      }
    }
  }
  if (root) scan(root, '');
  entries.sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt.localeCompare(a.updatedAt) || a.file.localeCompare(b.file));
  return { entries, template };
}

/** @param {unknown} input */
export function readJournal(input) {
  const file = validateFile(input);
  const [first, nested] = file.split('/');
  const root = journalDirectory();
  const dir = root && (nested ? projectDirectory(root, first) : root);
  const journal = dir && loadFile(dir, nested ?? first, file);
  if (!journal) throw new JournalStoreError(404, 'JOURNAL_NOT_FOUND', 'No journal file exists with that name.');
  return journal;
}

/** @param {unknown} input @param {unknown} content */
export function writeJournal(input, content) {
  const file = validateFile(input);
  if (file.toUpperCase() === TEMPLATE) throw new JournalStoreError(403, 'READ_ONLY_TEMPLATE', 'Create or edit a journal file instead of the template.');
  if (typeof content !== 'string') throw new JournalStoreError(400, 'INVALID_JOURNAL_CONTENT', 'Provide journal content as a Markdown string.');
  if (Buffer.byteLength(content) > MAX_CONTENT_BYTES) throw new JournalStoreError(413, 'JOURNAL_TOO_LARGE', 'Journal content cannot exceed 512 KiB.');

  const root = journalDirectory();
  const [first, nested] = file.split('/');
  const dir = root && (nested ? projectDirectory(root, first, true) : root);
  if (!dir) throw new JournalStoreError(404, 'JOURNAL_DIRECTORY_NOT_FOUND', 'The SWARM0 journal directory does not exist.');
  const path = resolve(dir, nested ?? first);
  existingFile(path, dir);
  const temp = join(dir, `.journal-${randomUUID()}.tmp`);
  const fd = openSync(temp, 'wx', 0o600);
  let stat;
  try {
    try {
      writeFileSync(fd, content, 'utf8');
      stat = fstatSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temp, path);
  } catch (err) {
    try {
      unlinkSync(temp);
    } catch (cleanupErr) {
      if (!isMissing(cleanupErr)) throw new AggregateError([err, cleanupErr], 'Unable to save the journal and remove its temporary file.');
    }
    throw err;
  }
  return { ok: true, file, size: stat.size, updatedAt: stat.mtime.toISOString() };
}
