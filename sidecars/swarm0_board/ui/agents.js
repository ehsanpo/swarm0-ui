
function isActiveWorker(worker) {
  return worker.status === 'running' || worker.status === 'waiting';
}

function renderDrawerBody(detailState) {
  if (!detailState || detailState.loading) {
    return '<div class="drawer-loading">Loading context telemetry…</div>';
  }
  if (detailState.error) {
    return `<div class="drawer-error">${escapeHtml(detailState.error)}</div>`;
  }
  const d = detailState.data;
  if (!d || !d.hasTranscript) {
    return '<div class="drawer-loading">No transcript recorded for this agent yet.</div>';
  }

  const comp = compactionLevelMeta(d.compactionStatus?.level);
  const hogs = Array.isArray(d.topHogs) ? d.topHogs : [];
  const maxHog = hogs.reduce((m, h) => Math.max(m, Number(h.estTokens) || 0), 1);
  const dups = Array.isArray(d.duplicateReads) ? d.duplicateReads : [];
  const tools = Array.isArray(d.toolBreakdown) ? d.toolBreakdown.slice(0, 8) : [];

  const hogsHtml = hogs.length
    ? `<div class="hog-list">${hogs
        .map((h) => {
          const pct = Math.max(3, Math.min(100, Math.round(((Number(h.estTokens) || 0) / maxHog) * 100)));
          const label = h.label || h.toolName || h.kind || `step #${h.stepIndex}`;
          return `
            <div class="hog-row">
              <div class="hog-top">
                <span class="hog-label" title="${escapeHtml(label)}">${escapeHtml(label)}</span>
                <span class="hog-val num">${fmtTokens(h.estTokens)} tok</span>
              </div>
              <div class="bar-track"><div class="bar-fill is-pink" style="width:${pct}%"></div></div>
            </div>
          `;
        })
        .join('')}</div>`
    : '<div class="drawer-loading">No significant context hogs detected.</div>';

  const dupsHtml = dups.length
    ? `<div class="dup-list">${dups
        .slice(0, 8)
        .map((dup) => {
          const label = dup.label || dup.path;
          return `
            <div class="dup-row">
              <span class="dup-path" title="${escapeHtml(dup.path || label)}">${escapeHtml(label)}</span>
              <span class="dup-meta num">&times;${Number(dup.count) || 0} &middot; ${fmtTokens(dup.estWastedTokens)} wasted</span>
            </div>
          `;
        })
        .join('')}</div>`
    : '<div class="drawer-loading">No duplicate file reads detected.</div>';

  const toolsHtml = tools.length
    ? `<div class="tool-list">${tools
        .map(
          (t) => `
            <div class="tool-row">
              <span class="dup-path">${escapeHtml(t.name)}</span>
              <span class="num">${Number(t.count) || 0} calls &middot; ${fmtTokens(t.estTokens)} tok</span>
            </div>
          `,
        )
        .join('')}</div>`
    : '<div class="drawer-loading">No tool calls recorded.</div>';

  return `
    <div class="advice-banner ${comp.cls}">
      <span class="pill ${comp.pill}">${escapeHtml(comp.label)}</span>
      <span>${escapeHtml(d.compactionStatus?.reason || 'Context usage within normal bounds.')}</span>
    </div>

    <div class="drawer-grid">
      <div class="mini-stat">
        <div class="mini-stat-label">Input</div>
        <div class="mini-stat-val num">${fmtTokens(d.inputTokens)}</div>
      </div>
      <div class="mini-stat">
        <div class="mini-stat-label">Cache Read</div>
        <div class="mini-stat-val num">${fmtTokens(d.cacheReadTokens)}</div>
      </div>
      <div class="mini-stat">
        <div class="mini-stat-label">Cache Write</div>
        <div class="mini-stat-val num">${fmtTokens(d.cacheWriteTokens)}</div>
      </div>
      <div class="mini-stat">
        <div class="mini-stat-label">Output</div>
        <div class="mini-stat-val num">${fmtTokens(d.outputTokens)}</div>
      </div>
      <div class="mini-stat">
        <div class="mini-stat-label">Cache Saved</div>
        <div class="mini-stat-val num">${fmtUsd(d.cacheSavingsUsd)}</div>
      </div>
    </div>

    <div class="drawer-sec">
      <h4 class="drawer-sec-title"><span>Top Context Hogs</span><span class="num">${hogs.length}</span></h4>
      ${hogsHtml}
    </div>

    <div class="drawer-sec">
      <h4 class="drawer-sec-title"><span>Duplicate File Reads</span><span class="num">${dups.length}</span></h4>
      ${dupsHtml}
    </div>

    <div class="drawer-sec">
      <h4 class="drawer-sec-title"><span>Tool Breakdown</span><span class="num">${tools.length}</span></h4>
      ${toolsHtml}
    </div>
  `;
}

function renderWorkerCard(worker, isExpanded, detailState, personalNote = '') {
  const m = worker.metrics || {};
  const persona = worker.persona || {};
  const displayName = persona.displayName || worker.name;
  const roleLabel = persona.role || (worker.role === 'coordinator' ? 'Coordinator' : 'Worker');
  const statusMeta = statusPillMeta(worker.status);
  const compLevel = m.compactionStatus?.level || 'healthy';
  const compMeta = compactionLevelMeta(compLevel);
  const showCompPill = isExpanded || compLevel === 'watch' || compLevel === 'compact-now';
  const ctxPct = Math.max(0, Math.min(100, Number(m.contextPct) || 0));
  const cachePct = Number(m.cacheHitPct) || 0;
  const cacheCls = cachePct >= 75 ? 'is-good' : cachePct >= 40 ? '' : 'is-warn';
  const modelLabel = m.modelName || m.model || worker.model || 'unknown';
  const drawerId = `drawer-${escapeHtml(worker.conversationId || worker.name)}`;
  const noteHtml = personalNote
    ? `<div class="agent-personal-note" title="${escapeHtml(personalNote)}">&ldquo;${escapeHtml(personalNote)}&rdquo;</div>`
    : '';

  return `
    <article class="agent-card${isExpanded ? ' is-expanded' : ''}" data-worker-id="${escapeHtml(worker.conversationId)}">
      <button type="button" class="agent-summary" data-toggle-worker="${escapeHtml(worker.conversationId)}" aria-expanded="${isExpanded ? 'true' : 'false'}" aria-controls="${drawerId}">
        <div class="agent-head">
          ${renderAvatar(persona.avatarUrl, displayName, '', worker.status)}
          <div class="agent-ident">
            <div class="agent-name-row">
              <span class="agent-name">${escapeHtml(worker.name)}</span>
              <span class="pill ${statusMeta.pill}">${escapeHtml(statusMeta.label)}</span>
              ${showCompPill ? `<span class="pill ${compMeta.pill}">${escapeHtml(compMeta.label)}</span>` : ''}
            </div>
            <div class="agent-sub">
              <span>${escapeHtml(displayName)} &middot; ${escapeHtml(roleLabel)}</span>
              <span class="num">${escapeHtml(modelLabel)}</span>
            </div>
          </div>
          <svg class="agent-chevron" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M4 6l4 4 4-4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        </div>

        <div class="ctx-row">
          <span class="ctx-pct num ${compMeta.cls}">${fmtPct(m.contextPct)} context</span>
          <span class="ctx-tokens num">${fmtTokens(m.contextUsed)} / ${fmtTokens(m.contextLimit)}</span>
        </div>
        <div class="bar-track" role="img" aria-label="Context window ${fmtPct(m.contextPct)} used">
          <div class="bar-fill ${compMeta.cls}" style="width:${ctxPct}%"></div>
        </div>

        <div class="agent-metrics">
          <span class="metric-pair"><span class="metric-k">Cache</span><span class="metric-v num ${cacheCls}">${fmtPct(cachePct)}</span></span>
          <span class="metric-pair"><span class="metric-k">Cost</span><span class="metric-v num">${fmtUsd(m.estimatedCostUsd)}</span></span>
          <span class="metric-pair"><span class="metric-k">Turns</span><span class="metric-v num">${Number(m.turns) || 0}</span></span>
          <span class="metric-pair"><span class="metric-k">Tools</span><span class="metric-v num">${Number(m.toolCalls) || 0}</span></span>
        </div>
        ${noteHtml}
      </button>
      ${isExpanded ? `<div id="${drawerId}" class="agent-drawer">${renderDrawerBody(detailState)}</div>` : ''}
    </article>
  `;
}

function renderRosterView(roster, workers, board) {
  if (!roster.length) {
    return '<div class="empty-box"><div class="empty-title">No SWARM0 roster found</div><div class="empty-sub">Roster personas load from ~/.swarm0/agents.</div></div>';
  }
  const activeByBase = new Map();
  for (const w of workers) {
    if (!isActiveWorker(w)) continue;
    const base = w.persona?.base;
    if (base) activeByBase.set(base, (activeByBase.get(base) || 0) + 1);
  }

  return `<div class="agent-grid">${roster
    .map((p) => {
      const count = activeByBase.get(p.id) || 0;
      const pill = count > 0
        ? `<span class="pill pill-mint num">${count} active</span>`
        : '<span class="pill pill-stone">Standby</span>';
      const note = latestPersonalNoteFor(board, '', p.id);
      const noteHtml = note
        ? `<div class="agent-personal-note" title="${escapeHtml(note)}">&ldquo;${escapeHtml(note)}&rdquo;</div>`
        : '';
      return `
        <article class="roster-card">
          ${renderAvatar(p.avatarUrl, p.name, '', count > 0 ? 'running' : 'stopped')}
          <div class="roster-body">
            <div class="roster-top">
              <span class="roster-name">${escapeHtml(p.name)}</span>
              ${pill}
            </div>
            <div class="roster-role">${escapeHtml(p.role)}</div>
            ${p.tagline ? `<div class="roster-tagline">${escapeHtml(p.tagline)}</div>` : ''}
            ${noteHtml}
          </div>
        </article>
      `;
    })
    .join('')}</div>`;
}

function renderAgentsTab(container, state, handlers) {
  const snapshot = state.snapshot;
  const workers = Array.isArray(snapshot?.workers) ? snapshot.workers : [];
  const roster = Array.isArray(snapshot?.roster) ? snapshot.roster : [];
  const activeWorkers = workers.filter(isActiveWorker);

  const filter = state.agentFilter;
  const list = filter === 'active' ? activeWorkers : workers;

  const toolbarHtml = `
    <div class="toolbar">
      <div class="segmented" role="group" aria-label="Agent view filter">
        <button type="button" class="seg-btn${filter === 'active' ? ' is-active' : ''}" data-agent-filter="active">Active (${activeWorkers.length})</button>
        <button type="button" class="seg-btn${filter === 'all' ? ' is-active' : ''}" data-agent-filter="all">All (${workers.length})</button>
        <button type="button" class="seg-btn${filter === 'roster' ? ' is-active' : ''}" data-agent-filter="roster">Roster (${roster.length})</button>
      </div>
      <span class="toolbar-meta num">Click any agent to inspect context</span>
    </div>
  `;

  const board = Array.isArray(snapshot?.board) ? snapshot.board : [];
  let bodyHtml = '';
  if (filter === 'roster') {
    bodyHtml = renderRosterView(roster, workers, board);
  } else if (!snapshot) {
    bodyHtml = '<div class="empty-box"><div class="empty-title">Loading swarm agents…</div><div class="empty-sub">Reading live transcripts and context metrics.</div></div>';
  } else if (!list.length) {
    const sub = filter === 'active' && workers.length > 0
      ? `No active workers right now. Switch to All (${workers.length}) or Roster.`
      : 'This session has no recorded swarm workers yet.';
    bodyHtml = `<div class="empty-box"><div class="empty-title">No ${filter === 'active' ? 'active ' : ''}workers</div><div class="empty-sub">${escapeHtml(sub)}</div></div>`;
  } else {
    bodyHtml = `<div class="agent-grid">${list
      .map((w) => {
        const isExpanded = state.expandedWorkerId === w.conversationId;
        const detailState = state.agentDetails.get(w.conversationId);
        const personalNote = latestPersonalNoteFor(board, w.name, w.persona?.base);
        return renderWorkerCard(w, isExpanded, detailState, personalNote);
      })
      .join('')}</div>`;
  }

  container.innerHTML = toolbarHtml + bodyHtml;

  container.querySelectorAll('[data-agent-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      handlers.onFilterChange(btn.getAttribute('data-agent-filter'));
    });
  });

  container.querySelectorAll('[data-toggle-worker]').forEach((btn) => {
    btn.addEventListener('click', () => {
      handlers.onToggleWorker(btn.getAttribute('data-toggle-worker'));
    });
  });
}
