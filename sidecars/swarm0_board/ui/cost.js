
function renderQuotaWindow(label, win) {
  if (!win) return '';
  const usedPct = Math.max(0, Math.min(100, (Number(win.usedFraction) || 0) * 100));
  const remPct = Math.max(0, Math.min(100, (Number(win.remainingFraction) || 0) * 100));
  const barCls = remPct <= 15 ? 'is-compact-now' : remPct <= 35 ? 'is-watch' : '';
  const resetStr = fmtResetCountdown(win.resetTimeMs);
  return `
    <div class="quota-row">
      <div class="quota-meta">
        <span>${escapeHtml(label)}</span>
        <span class="num">${remPct.toFixed(0)}% left (${usedPct.toFixed(0)}% used)${resetStr ? ` &middot; ${escapeHtml(resetStr)}` : ''}</span>
      </div>
      <div class="bar-track" role="img" aria-label="${escapeHtml(label)} ${usedPct.toFixed(0)}% used">
        <div class="bar-fill ${barCls}" style="width:${usedPct.toFixed(1)}%"></div>
      </div>
    </div>
  `;
}

function renderQuotaSection(quota) {
  const groups = quota?.groups && typeof quota.groups === 'object' ? Object.values(quota.groups) : [];
  if (!groups.length) {
    return `
      <section class="section-card">
        <div class="section-head">
          <h3 class="section-title">Quota</h3>
          <span class="toolbar-meta">Unavailable</span>
        </div>
        <div class="toolbar-meta">Quota unavailable: live usage telemetry was not reported by the host CLI.</div>
      </section>
    `;
  }

  return `
    <section class="section-card">
      <div class="section-head">
        <h3 class="section-title">Quota</h3>
        <span class="toolbar-meta num">${groups.length} group${groups.length === 1 ? '' : 's'}</span>
      </div>
      ${groups
        .map(
          (g) => `
            <div class="quota-group">
              <div class="quota-group-name">${escapeHtml(g.name || 'Model group')}</div>
              ${renderQuotaWindow('5-hour window', g.fiveHour)}
              ${renderQuotaWindow('Weekly window', g.weekly)}
            </div>
          `,
        )
        .join('')}
    </section>
  `;
}

function renderCostTab(container, state) {
  const snapshot = state.snapshot;
  if (!snapshot) {
    container.innerHTML = '<div class="empty-box"><div class="empty-title">Loading cost &amp; context ledger…</div><div class="empty-sub">Aggregating per-agent transcripts.</div></div>';
    return;
  }

  const totals = snapshot.totals;
  if (!totals) {
    container.innerHTML = '<div class="empty-box"><div class="empty-title">No cost data for this session</div><div class="empty-sub">Select a swarm session with recorded turns.</div></div>';
    return;
  }

  const byModel = Array.isArray(totals.byModel) ? totals.byModel : [];
  const workers = Array.isArray(snapshot.workers) ? snapshot.workers : [];
  const rankedWorkers = [...workers]
    .map((w) => {
      const m = w.metrics || {};
      const totalTokens = (Number(m.inputTokens) || 0) + (Number(m.cacheReadTokens) || 0) + (Number(m.cacheWriteTokens) || 0) + (Number(m.outputTokens) || 0);
      return {
        worker: w,
        cost: Number(m.estimatedCostUsd) || 0,
        totalTokens,
        cacheHitPct: Number(m.cacheHitPct) || 0,
      };
    })
    .filter((row) => row.cost > 0 || row.totalTokens > 0)
    .sort((a, b) => (b.cost - a.cost) || (b.totalTokens - a.totalTokens));

  const maxCost = rankedWorkers.reduce((m, r) => Math.max(m, r.cost), 0);
  const maxTokens = rankedWorkers.reduce((m, r) => Math.max(m, r.totalTokens), 1);

  const kpisHtml = `
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">Total Tokens</div>
        <div class="kpi-val num">${fmtTokens(totals.totalTokens)}</div>
        <div class="kpi-sub num">${Number(totals.turns) || 0} turns</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Cache Hit</div>
        <div class="kpi-val num is-mint">${fmtPct(totals.cacheHitPct)}</div>
        <div class="kpi-sub num">${fmtTokens(totals.cacheReadTokens)} read</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Est. Cost</div>
        <div class="kpi-val num">${fmtUsd(totals.estimatedCostUsd)}</div>
        <div class="kpi-sub num">${Number(totals.toolCalls) || 0} tool calls</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Cache Saved</div>
        <div class="kpi-val num is-mint">${fmtUsd(totals.cacheSavingsUsd)}</div>
        <div class="kpi-sub">via prompt cache</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Workers</div>
        <div class="kpi-val num">${Number(totals.activeAgentCount) || 0} / ${Number(totals.agentCount) || 0}</div>
        <div class="kpi-sub">active / total</div>
      </div>
    </div>
  `;

  const modelsHtml = byModel.length
    ? `<div class="model-list">${byModel
        .map((m) => {
          const denom = (Number(m.inputTokens) || 0) + (Number(m.cacheReadTokens) || 0);
          const cachePct = denom > 0 ? ((Number(m.cacheReadTokens) || 0) / denom) * 100 : 0;
          return `
            <div class="model-row">
              <div class="model-row-top">
                <span class="model-name" title="${escapeHtml(m.modelName || m.model)}">${escapeHtml(m.modelName || m.model)}</span>
                <span class="num">${fmtUsd(m.estimatedCostUsd)}</span>
              </div>
              <div class="model-row-sub num">
                <span>${Number(m.agents) || 0} agents</span>
                <span>${Number(m.turns) || 0} turns</span>
                <span>${fmtPct(cachePct)} cache</span>
                <span>saved ${fmtUsd(m.cacheSavingsUsd)}</span>
              </div>
            </div>
          `;
        })
        .join('')}</div>`
    : '<div class="toolbar-meta">No model usage recorded.</div>';

  const agentsHtml = rankedWorkers.length
    ? `<div class="agent-cost-list">${rankedWorkers
        .slice(0, 20)
        .map((row) => {
          const w = row.worker;
          const displayName = w.persona?.displayName || w.name;
          const ratio = maxCost > 0 ? row.cost / maxCost : row.totalTokens / maxTokens;
          const pct = Math.max(3, Math.min(100, Math.round(ratio * 100)));
          return `
            <div class="agent-cost-row">
              ${renderAvatar(w.persona?.avatarUrl, displayName, 'xs', w.status)}
              <div class="agent-cost-main">
                <div class="agent-cost-top">
                  <span class="agent-cost-name" title="${escapeHtml(w.name)}">${escapeHtml(w.name)}</span>
                  <span class="agent-cost-nums num">${fmtUsd(row.cost)} &middot; ${fmtTokens(row.totalTokens)}</span>
                </div>
                <div class="bar-track"><div class="bar-fill is-pink" style="width:${pct}%"></div></div>
              </div>
            </div>
          `;
        })
        .join('')}</div>`
    : '<div class="toolbar-meta">No per-agent usage recorded.</div>';

  container.innerHTML = `
    ${kpisHtml}
    ${renderQuotaSection(snapshot.quota)}
    <div class="cost-split">
      <section class="section-card">
        <div class="section-head">
          <h3 class="section-title">By Model</h3>
          <span class="toolbar-meta num">${byModel.length}</span>
        </div>
        ${modelsHtml}
      </section>

      <section class="section-card">
        <div class="section-head">
          <h3 class="section-title">Per-Agent Burn</h3>
          <span class="toolbar-meta num">Top ${Math.min(20, rankedWorkers.length)}</span>
        </div>
        ${agentsHtml}
      </section>
    </div>
  `;
}
