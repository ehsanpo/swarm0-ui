
const POLL_MS = 2500;
const API_TIMEOUT_MS = 10000;
const THEME_KEY = 'swarm0-ui-theme';

const state = {
  tab: 'office',
  sessions: [],
  currentSessionId: '',
  selectedSessionId: '',
  etag: '',
  snapshot: null,
  pollingTimer: null,
  inFlight: false,

  agentFilter: 'active',
  agentFilterTouched: false,
  expandedWorkerId: null,
  agentDetails: new Map(),

  boardSearch: '',
  boardAgentFilter: '',
  boardNewestFirst: true,

  memory: {
    loaded: false,
    loadingList: false,
    listError: '',
    agents: [],
    selectedAgent: '',
    selectedFile: '',
    content: '',
    savedContent: '',
    updatedAt: null,
    dirty: false,
    loadingFile: false,
    saving: false,
    savedMessage: '',
    error: '',
    addingFile: false,
    newFileName: '',
  },
};

const els = {
  sessionSelect: document.getElementById('session-select'),
  sessionMeta: document.getElementById('session-meta'),
  btnRefresh: document.getElementById('btn-refresh'),
  btnTheme: document.getElementById('btn-theme'),
  livePill: document.getElementById('live-pill'),
  banner: document.getElementById('global-banner'),
  badgeAgents: document.getElementById('badge-agents'),
  badgeBoard: document.getElementById('badge-board'),
  tabs: Array.from(document.querySelectorAll('[role="tab"]')),
  panels: {
    office: document.getElementById('panel-office'),
    agents: document.getElementById('panel-agents'),
    board: document.getElementById('panel-board'),
    cost: document.getElementById('panel-cost'),
    memory: document.getElementById('panel-memory'),
    journal: document.getElementById('panel-journal'),
  },
};

async function apiJson(url, options = {}) {
  const f = window.sidecar?.fetch ? window.sidecar.fetch.bind(window.sidecar) : fetch;
  const init = options.body
    ? { method: options.method || 'POST', headers: { 'Content-Type': 'application/json' }, body: options.body }
    : { method: options.method || 'GET' };
  let timer = 0;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Request timed out after 10s')), API_TIMEOUT_MS);
  });
  try {
    const res = await Promise.race([f(url, init), timeout]);
    let payload = null;
    try {
      payload = await Promise.race([res.json(), timeout]);
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Request timed out')) throw err;
      payload = null;
    }
    if (!res.ok) {
      const msg = payload?.error?.message || `Request failed (${res.status})`;
      throw new Error(msg);
    }
    return payload;
  } finally {
    clearTimeout(timer);
  }
}

function setBanner(kind, message) {
  if (!message) {
    els.banner.className = 'banner hidden';
    els.banner.textContent = '';
    return;
  }
  els.banner.className = `banner ${kind ? `is-${kind}` : ''}`;
  els.banner.textContent = message;
}

function syncThemeButton() {
  const isDark = document.documentElement.dataset.theme === 'dark';
  els.btnTheme.setAttribute('aria-pressed', String(isDark));
  els.btnTheme.title = isDark ? 'Switch to Light theme' : 'Switch to Dark theme';
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
  syncThemeButton();
}

function toggleTheme() {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch (_) {}
  applyTheme(next);
}

function switchTab(nextTab) {
  if (!els.panels[nextTab]) return;
  state.tab = nextTab;

  for (const btn of els.tabs) {
    const active = btn.dataset.tab === nextTab;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
    btn.tabIndex = active ? 0 : -1;
  }

  for (const [key, panel] of Object.entries(els.panels)) {
    const active = key === nextTab;
    panel.classList.toggle('hidden', !active);
    panel.hidden = !active;
  }

  if (nextTab === 'memory' && !state.memory.loaded && !state.memory.loadingList) {
    loadMemoryList();
  } else {
    renderActiveTab();
  }
}

function renderSessionSelector() {
  const sessions = state.sessions;
  if (!sessions.length) {
    els.sessionSelect.innerHTML = '<option value="">No sessions found</option>';
    els.sessionMeta.textContent = '';
    return;
  }

  els.sessionSelect.innerHTML = sessions
    .map((s) => {
      const title = s.swarmTitle || s.title || s.id.slice(0, 8);
      const tag = s.hasSwarm ? ` [${s.activeWorkers}/${s.totalWorkers}]` : '';
      const cur = s.id === state.currentSessionId ? '\u2605 ' : '';
      const selected = s.id === state.selectedSessionId ? ' selected' : '';
      const label = `${cur}${title}${tag}`;
      return `<option value="${s.id.replace(/"/g, '&quot;')}"${selected}>${label.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</option>`;
    })
    .join('');

  const active = sessions.find((s) => s.id === state.selectedSessionId);
  if (active && active.hasSwarm) {
    els.sessionMeta.textContent = `${active.activeWorkers} active / ${active.totalWorkers}`;
  } else if (active) {
    els.sessionMeta.textContent = 'no swarm';
  } else {
    els.sessionMeta.textContent = '';
  }
}

function updateTabBadges() {
  const snap = state.snapshot;
  if (!snap) return;
  const activeCount = snap.swarm?.activeCount ?? snap.totals?.activeAgentCount ?? 0;
  const totalCount = snap.swarm?.totalCount ?? snap.workers?.length ?? 0;
  els.badgeAgents.textContent = `${activeCount}/${totalCount}`;
  els.badgeBoard.textContent = String(snap.totalBoardCount ?? snap.board?.length ?? 0);
}

function renderActiveTab() {
  if (state.tab === 'office') {
    renderOfficeTab(els.panels.office, state, {
      onFocusAgent(worker) {
        state.agentFilter = 'all';
        state.agentFilterTouched = true;
        state.expandedWorkerId = worker.conversationId;
        switchTab('agents');
        loadAgentDetail(worker.conversationId);
        const summary = Array.from(els.panels.agents.querySelectorAll('[data-toggle-worker]'))
          .find((button) => button.dataset.toggleWorker === worker.conversationId);
        summary?.focus();
      },
    });
  } else if (state.tab === 'agents') {
    renderAgentsTab(els.panels.agents, state, {
      onFilterChange(nextFilter) {
        state.agentFilter = nextFilter;
        state.agentFilterTouched = true;
        renderAgentsTab(els.panels.agents, state, this);
      },
      onToggleWorker(convId) {
        if (state.expandedWorkerId === convId) {
          state.expandedWorkerId = null;
          renderActiveTab();
          return;
        }
        state.expandedWorkerId = convId;
        renderActiveTab();
        loadAgentDetail(convId, false);
      },
    });
  } else if (state.tab === 'board') {
    renderBoardTab(els.panels.board, state, {
      onSearchChange(val) {
        state.boardSearch = val;
        renderActiveTab();
      },
      onAgentFilterChange(agent) {
        state.boardAgentFilter = agent;
        renderActiveTab();
      },
      onToggleOrder() {
        state.boardNewestFirst = !state.boardNewestFirst;
        renderActiveTab();
      },
    });
  } else if (state.tab === 'cost') {
    renderCostTab(els.panels.cost, state);
  } else if (state.tab === 'memory') {
    renderMemoryTab(els.panels.memory, state, memoryHandlers);
  } else if (state.tab === 'journal') {
    renderJournalTab(els.panels.journal);
  }
}

async function loadAgentDetail(convId, silent = false) {
  if (!convId) return;
  const existing = state.agentDetails.get(convId);
  if (!silent || !existing?.data) {
    state.agentDetails.set(convId, { loading: true, data: existing?.data || null, error: '' });
    if (state.tab === 'agents') renderActiveTab();
  }
  try {
    const data = await apiJson(`/api/agent?conversationId=${encodeURIComponent(convId)}`);
    state.agentDetails.set(convId, { loading: false, data, error: '' });
  } catch (err) {
    state.agentDetails.set(convId, {
      loading: false,
      data: existing?.data || null,
      error: err instanceof Error ? err.message : 'Failed to load agent context',
    });
  }
  if (state.tab === 'agents' && state.expandedWorkerId === convId) {
    const focused = document.activeElement?.dataset.toggleWorker === convId;
    renderActiveTab();
    if (focused) els.panels.agents.querySelector('.agent-card.is-expanded .agent-summary')?.focus({ preventScroll: true });
  }
}

async function loadSessions() {
  try {
    const data = await apiJson('/api/sessions?limit=40');
    state.sessions = Array.isArray(data.sessions) ? data.sessions : [];
    state.currentSessionId = window.sidecar?.conversationId || data.current || '';
    if (!state.sessions.length) {
      els.sessionSelect.innerHTML = '<option value="">No sessions found</option>';
      setBanner('warn', 'No swarm sessions found yet.');
    } else if (els.banner.textContent.startsWith('Sessions unavailable')) {
      setBanner('', '');
    }
    if (!state.selectedSessionId) {
      if (state.currentSessionId && state.sessions.some((s) => s.id === state.currentSessionId)) {
        state.selectedSessionId = state.currentSessionId;
      } else {
        const firstSwarm = state.sessions.find((s) => s.hasSwarm) || state.sessions[0];
        state.selectedSessionId = firstSwarm?.id || state.currentSessionId || '';
      }
    }
    renderSessionSelector();
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to load sessions';
    els.sessionSelect.innerHTML = '<option value="">Sessions unavailable</option>';
    setBanner('error', `Sessions unavailable: ${msg}`);
  }
}

async function pollSwarm({ force = false } = {}) {
  if (state.inFlight) return;
  state.inFlight = true;
  if (force) els.btnRefresh.classList.add('is-spinning');

  try {
    const qs = new URLSearchParams();
    if (state.selectedSessionId) qs.set('conversationId', state.selectedSessionId);
    qs.set('boardLimit', state.snapshot?.totalBoardCount > 600 ? '0' : '600');
    if (!force && state.etag) qs.set('etag', state.etag);

    let data = await apiJson(`/api/swarm?${qs.toString()}`);
    if (!data.unchanged && data.board?.length < data.totalBoardCount && qs.get('boardLimit') !== '0') {
      qs.set('boardLimit', '0');
      qs.delete('etag');
      data = await apiJson(`/api/swarm?${qs.toString()}`);
    }
    setBanner('', '');

    if (data.unchanged) {
      return;
    }

    state.etag = data.etag || '';
    state.snapshot = data;

    if (!state.agentFilterTouched) {
      const hasActive = (data.workers || []).some((w) => w.status === 'running' || w.status === 'waiting');
      state.agentFilter = hasActive ? 'active' : 'all';
    }

    if (data.swarm && state.selectedSessionId) {
      els.sessionMeta.textContent = `${data.swarm.activeCount} active / ${data.swarm.totalCount}`;
    }

    updateTabBadges();
    renderActiveTab();

    if (state.expandedWorkerId && state.tab === 'agents') {
      loadAgentDetail(state.expandedWorkerId, true);
    }
  } catch (err) {
    setBanner('error', err instanceof Error ? err.message : 'Failed to poll swarm');
  } finally {
    state.inFlight = false;
    els.btnRefresh.classList.remove('is-spinning');
  }
}

function schedulePolling() {
  if (state.pollingTimer) {
    clearInterval(state.pollingTimer);
    state.pollingTimer = null;
  }
  if (document.hidden) {
    els.livePill.textContent = 'PAUSED';
    els.livePill.classList.add('is-paused');
    return;
  }
  els.livePill.textContent = 'LIVE';
  els.livePill.classList.remove('is-paused');
  state.pollingTimer = setInterval(() => {
    if (!document.hidden) pollSwarm();
  }, POLL_MS);
}

/* Memory tab state & handlers */
async function loadMemoryList() {
  const mem = state.memory;
  mem.loadingList = true;
  mem.listError = '';
  if (state.tab === 'memory') renderActiveTab();

  try {
    const data = await apiJson('/api/memory');
    mem.agents = Array.isArray(data.agents) ? data.agents : [];
    mem.loaded = true;
    if (!mem.selectedAgent && mem.agents.length) {
      const firstWithFiles = mem.agents.find((a) => a.files.length > 0) || mem.agents[0];
      mem.selectedAgent = firstWithFiles.agent;
    }
    const agentObj = mem.agents.find((a) => a.agent === mem.selectedAgent);
    if (agentObj) {
      if (!mem.selectedFile || !agentObj.files.some((f) => f.file === mem.selectedFile)) {
        mem.selectedFile = agentObj.files[0]?.file || '';
      }
      if (mem.selectedFile) {
        await loadMemoryFile(mem.selectedAgent, mem.selectedFile);
        return;
      }
    }
  } catch (err) {
    mem.listError = err instanceof Error ? err.message : 'Failed to load memories';
  } finally {
    mem.loadingList = false;
  }
  if (state.tab === 'memory') renderActiveTab();
}

async function loadMemoryFile(agent, file) {
  const mem = state.memory;
  mem.loadingFile = true;
  mem.error = '';
  mem.savedMessage = '';
  if (state.tab === 'memory') renderActiveTab();

  try {
    const qs = new URLSearchParams({ agent, file });
    const data = await apiJson(`/api/memory?${qs.toString()}`);
    mem.content = data.content ?? '';
    mem.savedContent = mem.content;
    mem.updatedAt = data.updatedAt || null;
    mem.dirty = false;
  } catch (err) {
    mem.error = err instanceof Error ? err.message : 'Failed to load file';
  } finally {
    mem.loadingFile = false;
  }
  if (state.tab === 'memory') renderActiveTab();
}

const memoryHandlers = {
  onSelectAgent(agentId) {
    const mem = state.memory;
    if (mem.selectedAgent === agentId) return;
    mem.selectedAgent = agentId;
    mem.addingFile = false;
    mem.error = '';
    mem.savedMessage = '';
    const agentObj = mem.agents.find((a) => a.agent === agentId);
    mem.selectedFile = agentObj?.files[0]?.file || '';
    mem.content = '';
    mem.savedContent = '';
    mem.updatedAt = null;
    mem.dirty = false;
    if (mem.selectedFile) {
      loadMemoryFile(agentId, mem.selectedFile);
    } else {
      renderActiveTab();
    }
  },
  onSelectFile(file) {
    const mem = state.memory;
    mem.selectedFile = file;
    mem.addingFile = false;
    mem.error = '';
    mem.savedMessage = '';
    if (file && mem.selectedAgent) {
      loadMemoryFile(mem.selectedAgent, file);
    } else {
      mem.content = '';
      mem.savedContent = '';
      mem.dirty = false;
      renderActiveTab();
    }
  },
  onToggleNewFile(open) {
    state.memory.addingFile = open;
    state.memory.newFileName = '';
    state.memory.error = '';
    renderActiveTab();
  },
  onNewFileError(msg) {
    state.memory.error = msg;
    renderActiveTab();
  },
  onCreateFile(fileName) {
    const mem = state.memory;
    mem.addingFile = false;
    mem.newFileName = '';
    mem.selectedFile = fileName;
    mem.content = `# ${mem.selectedAgent} \u2014 ${fileName.replace(/\.md$/, '')}\n\n`;
    mem.savedContent = '';
    mem.updatedAt = null;
    mem.dirty = true;
    mem.error = '';
    mem.savedMessage = '';
    renderActiveTab();
  },
  onEditContent(val) {
    state.memory.content = val;
    state.memory.dirty = val !== state.memory.savedContent;
    state.memory.savedMessage = '';
    state.memory.error = '';
  },
  async onSave() {
    const mem = state.memory;
    if (!mem.selectedAgent || !mem.selectedFile || mem.saving) return;
    mem.saving = true;
    mem.error = '';
    mem.savedMessage = '';
    renderActiveTab();

    try {
      const res = await apiJson('/api/memory', {
        method: 'POST',
        body: JSON.stringify({
          agent: mem.selectedAgent,
          file: mem.selectedFile,
          content: mem.content,
        }),
      });
      mem.savedContent = mem.content;
      mem.dirty = false;
      mem.updatedAt = res.updatedAt || new Date().toISOString();
      mem.savedMessage = `Saved ${mem.selectedFile} at ${fmtTime(mem.updatedAt)}`;
      const listData = await apiJson('/api/memory');
      if (Array.isArray(listData.agents)) mem.agents = listData.agents;
    } catch (err) {
      mem.error = err instanceof Error ? err.message : 'Save failed';
    } finally {
      mem.saving = false;
    }
    if (state.tab === 'memory') renderActiveTab();
  },
};

/* Wire events */
applyTheme(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');

els.btnTheme.addEventListener('click', toggleTheme);

els.btnRefresh.addEventListener('click', async () => {
  await loadSessions();
  await pollSwarm({ force: true });
  if (state.tab === 'memory') await loadMemoryList();
});

els.sessionSelect.addEventListener('change', (e) => {
  state.selectedSessionId = e.target.value;
  state.etag = '';
  state.expandedWorkerId = null;
  state.agentFilterTouched = false;
  state.boardAgentFilter = '';
  renderSessionSelector();
  pollSwarm({ force: true });
});

els.tabs.forEach((btn, idx) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  btn.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const dir = e.key === 'ArrowRight' ? 1 : -1;
    const next = els.tabs[(idx + dir + els.tabs.length) % els.tabs.length];
    next.focus();
    switchTab(next.dataset.tab);
  });
});

document.addEventListener('visibilitychange', () => {
  schedulePolling();
  if (!document.hidden) pollSwarm();
});

document.addEventListener(
  'error',
  (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || !img.classList.contains('avatar')) return;
    const span = document.createElement('span');
    span.className = 'avatar-fallback';
    span.setAttribute('aria-hidden', 'true');
    span.textContent = img.dataset.initials || '?';
    img.replaceWith(span);
  },
  true,
);

window.sidecar?.onRefresh?.(() => {
  state.etag = '';
  loadSessions().then(() => pollSwarm({ force: true }));
});

/* Boot */
(async function boot() {
  renderActiveTab();
  await loadSessions();
  await pollSwarm({ force: true });
  schedulePolling();
})();
