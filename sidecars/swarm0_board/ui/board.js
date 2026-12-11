
function renderBoardTab(container, state, handlers) {
  const snapshot = state.snapshot;
  const messages = Array.isArray(snapshot?.board) ? snapshot.board : [];
  const totalCount = Number(snapshot?.totalBoardCount) || messages.length;

  const agentMap = new Map();
  for (const msg of messages) {
    if (!agentMap.has(msg.agent)) {
      agentMap.set(msg.agent, {
        agent: msg.agent,
        displayName: msg.persona?.displayName || msg.agent,
        avatarUrl: msg.persona?.avatarUrl || null,
        count: 0,
      });
    }
    agentMap.get(msg.agent).count += 1;
  }

  const uniqueAgents = Array.from(agentMap.values()).sort((a, b) => b.count - a.count);
  const query = state.boardSearch.trim().toLowerCase();
  const agentFilter = state.boardAgentFilter;

  let filtered = messages.filter((m) => {
    if (agentFilter && m.agent !== agentFilter) return false;
    if (query) {
      const hay = `${m.agent} ${m.persona?.displayName || ''} ${m.text || ''} #${m.seq}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  if (state.boardNewestFirst) {
    filtered = [...filtered].reverse();
  }

  const pillsHtml = [
    `<button type="button" class="filter-pill${agentFilter === '' ? ' is-active' : ''}" data-board-agent="">All <span class="num">${messages.length}</span></button>`,
    ...uniqueAgents.slice(0, 14).map(
      (a) => `
        <button type="button" class="filter-pill${agentFilter === a.agent ? ' is-active' : ''}" data-board-agent="${escapeHtml(a.agent)}">
          ${renderAvatar(a.avatarUrl, a.displayName, 'xs')}
          <span>${escapeHtml(a.agent)}</span>
          <span class="num">${a.count}</span>
        </button>
      `,
    ),
  ].join('');

  const listHtml = !snapshot
    ? '<div class="empty-box"><div class="empty-title">Loading message board…</div><div class="empty-sub">Waiting for board.jsonl snapshot.</div></div>'
    : !filtered.length
      ? '<div class="empty-box"><div class="empty-title">No matching messages</div><div class="empty-sub">Adjust your search or agent filter.</div></div>'
      : `<div id="board-list" class="board-list">${filtered
          .map((m) => {
            const displayName = m.persona?.displayName || m.agent;
            const badges = [];
            if (m.isDone) badges.push('<span class="pill pill-mint">done</span>');
            if (m.kind === 'brief') badges.push('<span class="pill pill-mustard">brief</span>');
            const { body, note } = splitPersonalNote(m.text);
            const noteHtml = note
              ? `<blockquote class="board-personal-note"><span class="board-note-label">Personal note</span><span class="board-note-quote">&ldquo;${escapeHtml(note)}&rdquo;</span></blockquote>`
              : '';
            return `
              <article class="board-msg" data-seq="${Number(m.seq) || 0}">
                <header class="board-msg-head">
                  ${renderAvatar(m.persona?.avatarUrl, displayName, 'sm')}
                  <div class="board-msg-meta">
                    <div class="board-msg-who">
                      <span class="board-author">${escapeHtml(displayName)}</span>
                      <span class="board-worker-id num">${escapeHtml(m.agent)}</span>
                      ${badges.join('')}
                    </div>
                    <div class="board-msg-right num">
                      <span>#${Number(m.seq) || 0}</span>
                      ${m.time ? `<span>&middot; ${escapeHtml(fmtTime(m.time))}</span>` : ''}
                    </div>
                  </div>
                </header>
                <div class="board-body">${formatBoardText(body)}</div>
                ${noteHtml}
              </article>
            `;
          })
          .join('')}</div>`;

  const prevInput = container.querySelector('#board-search-input');
  const hadFocus = prevInput && document.activeElement === prevInput;
  const selStart = hadFocus ? prevInput.selectionStart : null;
  const selEnd = hadFocus ? prevInput.selectionEnd : null;

  container.innerHTML = `
    <div class="board-controls">
      <div class="board-search-row">
        <label class="sr-only" for="board-search-input">Search board messages</label>
        <input id="board-search-input" class="text-input" type="search" placeholder="Filter messages, @mentions, #seq…" value="${escapeHtml(state.boardSearch)}" autocomplete="off">
        <button type="button" id="btn-board-order" class="btn" title="Toggle chronological order">${state.boardNewestFirst ? 'Newest' : 'Oldest'}</button>
        <button type="button" id="btn-board-latest" class="btn" title="Jump to latest message">Latest</button>
      </div>
      <div class="filter-pills" role="group" aria-label="Filter by agent">${pillsHtml}</div>
      <div class="toolbar-meta num">Showing ${filtered.length} of ${messages.length} loaded (${totalCount} total)</div>
    </div>
    ${listHtml}
  `;

  const searchInput = container.querySelector('#board-search-input');
  if (searchInput) {
    if (hadFocus) {
      searchInput.focus();
      if (selStart != null && selEnd != null) {
        searchInput.setSelectionRange(selStart, selEnd);
      }
    }
    searchInput.addEventListener('input', (e) => {
      handlers.onSearchChange(e.target.value);
    });
  }

  container.querySelector('#btn-board-order')?.addEventListener('click', () => {
    handlers.onToggleOrder();
  });

  container.querySelector('#btn-board-latest')?.addEventListener('click', () => {
    const list = container.querySelector('#board-list');
    if (!list) return;
    const target = state.boardNewestFirst ? list.firstElementChild : list.lastElementChild;
    target?.scrollIntoView({ behavior: 'auto', block: 'nearest' });
  });

  container.querySelectorAll('[data-board-agent]').forEach((btn) => {
    btn.addEventListener('click', () => {
      handlers.onAgentFilterChange(btn.getAttribute('data-board-agent') || '');
    });
  });
}
