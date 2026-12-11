function escapeHtml(value) {
  if (value == null) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtTokens(n) {
  const num = Number(n) || 0;
  const abs = Math.abs(num);
  if (abs >= 1_000_000_000) return `${(num / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
  return String(Math.round(num));
}

function fmtUsd(amount) {
  const num = Number(amount) || 0;
  if (num === 0) return '$0.00';
  if (Math.abs(num) < 0.01) return `$${num.toFixed(4)}`;
  if (Math.abs(num) >= 100) return `$${num.toFixed(2)}`;
  return `$${num.toFixed(2)}`;
}

function fmtPct(value) {
  const num = Number(value) || 0;
  return `${num.toFixed(1)}%`;
}

function fmtTime(isoOrStr) {
  if (!isoOrStr) return '';
  const d = new Date(isoOrStr);
  if (Number.isNaN(d.getTime())) {
    const match = String(isoOrStr).match(/\d{2}:\d{2}(?::\d{2})?/);
    return match ? match[0] : String(isoOrStr);
  }
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function fmtResetCountdown(resetTimeMs) {
  if (!resetTimeMs || !Number.isFinite(resetTimeMs)) return '';
  const diff = resetTimeMs - Date.now();
  if (diff <= 0) return 'resets soon';
  const mins = Math.floor(diff / 60_000);
  const hours = Math.floor(mins / 60);
  const days = Math.floor(hours / 24);
  if (days > 0) return `resets in ${days}d ${hours % 24}h`;
  if (hours > 0) return `resets in ${hours}h ${mins % 60}m`;
  return `resets in ${mins}m`;
}

function initialsFor(name) {
  const clean = String(name || '?').trim();
  if (!clean) return '?';
  const parts = clean.split(/[\s_-]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return clean.slice(0, 2).toUpperCase();
}

function renderAvatar(avatarUrl, name, size = '', status = '') {
  const sizeCls = size ? ` ${size}` : '';
  const dot = status ? `<span class="status-dot is-${escapeHtml(status)}" aria-hidden="true"></span>` : '';
  const fallback = `<span class="avatar-fallback" aria-hidden="true">${escapeHtml(initialsFor(name))}</span>`;
  if (!avatarUrl) {
    return `<span class="avatar-wrap${sizeCls}">${fallback}${dot}</span>`;
  }
  return `<span class="avatar-wrap${sizeCls}"><img class="avatar" src="${escapeHtml(avatarUrl)}" alt="" loading="lazy" data-initials="${escapeHtml(initialsFor(name))}">${dot}</span>`;
}

function formatBoardText(rawText) {
  const escaped = escapeHtml(rawText || '');
  const withCode = escaped.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  return withCode.replace(/(^|[\s([{"'])(@[a-zA-Z0-9_-]+)/g, '$1<span class="mention">$2</span>');
}

const PERSONAL_NOTE_LINE_RE =
  /^\s*(?:[-*•>]\s*)?(?:\*{1,2}|_{1,2})?(?:personal\s+note(?:\s*\([^)\n]{1,40}\)|\s*[—–-]\s*[^:\n]{1,30})?|[A-Za-z][A-Za-z0-9_-]{1,24}(?:'s|’s)\s+(?:personal\s+)?note|note\s+from\s+[A-Za-z][A-Za-z0-9_-]{1,24})(?:\*{1,2}|_{1,2})?\s*:\s*(?:\*{1,2}|_{1,2})?\s*(.+?)\s*$/i;

function cleanPersonalNote(raw) {
  let s = String(raw || '').trim();
  s = s.replace(/^\*{1,2}|\*{1,2}$/g, '').replace(/^_{1,2}|_{1,2}$/g, '').trim();
  s = s.replace(/^["“'‘]+|["”'’]+$/g, '').trim();
  s = s.replace(/\s+/g, ' ');
  return s.length >= 4 ? s : '';
}

function splitPersonalNote(text) {
  const raw = String(text || '');
  if (!raw) return { body: '', note: '' };
  const lines = raw.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const match = lines[i].match(PERSONAL_NOTE_LINE_RE);
    if (!match) continue;
    const note = cleanPersonalNote(match[1]);
    if (!note) continue;
    const remaining = lines.slice(0, i).concat(lines.slice(i + 1)).join('\n').trim();
    return { body: remaining || raw, note };
  }
  return { body: raw, note: '' };
}

function extractPersonalNote(text) {
  return splitPersonalNote(text).note;
}

function latestPersonalNoteFor(board, agentName, baseId, maxIndex = -1) {
  if (!Array.isArray(board) || !board.length) return '';
  const start = maxIndex >= 0 ? Math.min(maxIndex, board.length - 1) : board.length - 1;
  let fallback = '';
  for (let i = start; i >= 0; i--) {
    const m = board[i];
    if (!m?.text || m.kind === 'brief') continue;
    const exact = agentName && m.agent === agentName;
    const sameBase = baseId && ((m.persona?.base || m.agent) === baseId);
    if (!exact && !sameBase) continue;
    const note = extractPersonalNote(m.text);
    if (!note) continue;
    if (exact) return note;
    if (!fallback) fallback = note;
  }
  return fallback;
}

function compactionLevelMeta(level) {
  switch (level) {
    case 'compact-now':
      return { cls: 'is-compact-now', pill: 'pill-tomato', label: 'Compact now' };
    case 'watch':
      return { cls: 'is-watch', pill: 'pill-mustard', label: 'Watch' };
    default:
      return { cls: 'is-healthy', pill: 'pill-mint', label: 'Healthy' };
  }
}

function statusPillMeta(status) {
  switch (status) {
    case 'running':
      return { pill: 'pill-mint', label: 'Running' };
    case 'waiting':
      return { pill: 'pill-mustard', label: 'Waiting' };
    case 'killed':
      return { pill: 'pill-tomato', label: 'Killed' };
    default:
      return { pill: 'pill-stone', label: status ? status[0].toUpperCase() + status.slice(1) : 'Stopped' };
  }
}
