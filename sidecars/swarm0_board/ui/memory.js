
const FILE_RE = /^[a-z0-9._-]+\.md$/;

function renderMemoryTab(container, state, handlers) {
  const mem = state.memory;

  if (mem.loadingList && !mem.agents.length) {
    container.innerHTML = '<div class="empty-box"><div class="empty-title">Loading agent memories…</div><div class="empty-sub">Reading ~/.swarm0/agents/*/memory/</div></div>';
    return;
  }

  if (mem.listError && !mem.agents.length) {
    container.innerHTML = `<div class="empty-box"><div class="empty-title">Could not load memory list</div><div class="empty-sub">${escapeHtml(mem.listError)}</div></div>`;
    return;
  }

  const selectedAgentObj = mem.agents.find((a) => a.agent === mem.selectedAgent) || mem.agents[0] || null;
  const files = selectedAgentObj?.files || [];

  const agentsHtml = mem.agents
    .map(
      (a) => `
        <button type="button" class="mem-agent-btn${selectedAgentObj && a.agent === selectedAgentObj.agent ? ' is-active' : ''}" data-mem-agent="${escapeHtml(a.agent)}">
          ${renderAvatar(a.avatarUrl, a.displayName || a.agent, 'xs')}
          <span>${escapeHtml(a.displayName || a.agent)}</span>
          <span class="mem-agent-count num">${a.files.length}</span>
        </button>
      `,
    )
    .join('');

  const fileOptions = files.length
    ? files
        .map(
          (f) => `<option value="${escapeHtml(f.file)}"${f.file === mem.selectedFile ? ' selected' : ''}>${escapeHtml(f.file)}</option>`,
        )
        .join('')
    : '<option value="">No memory files yet</option>';

  const selectedIsNew = mem.selectedFile && !files.some((f) => f.file === mem.selectedFile);
  const fullOptions = selectedIsNew
    ? `<option value="${escapeHtml(mem.selectedFile)}" selected>${escapeHtml(mem.selectedFile)} (new)</option>${fileOptions}`
    : fileOptions;

  let statusCls = '';
  let statusText = 'Select a file to edit.';
  if (mem.saving) {
    statusText = 'Saving…';
  } else if (mem.error) {
    statusCls = 'is-error';
    statusText = mem.error;
  } else if (mem.dirty) {
    statusCls = 'is-dirty';
    statusText = 'Unsaved changes · Ctrl+S to save';
  } else if (mem.savedMessage) {
    statusCls = 'is-saved';
    statusText = mem.savedMessage;
  } else if (mem.updatedAt) {
    statusText = `Last modified ${fmtTime(mem.updatedAt)}`;
  }

  const newFileRow = mem.addingFile
    ? `
      <form id="mem-new-form" class="new-file-row">
        <label class="sr-only" for="mem-new-input">New memory filename</label>
        <input id="mem-new-input" class="text-input num" type="text" placeholder="project-slug.md" value="${escapeHtml(mem.newFileName)}" autocomplete="off" spellcheck="false">
        <button type="submit" class="btn btn-primary">Create</button>
        <button type="button" id="mem-new-cancel" class="btn">Cancel</button>
      </form>
    `
    : '';

  const canSave = Boolean(selectedAgentObj && mem.selectedFile && !mem.saving && !mem.loadingFile);

  container.innerHTML = `
    <div class="memory-layout">
      <div class="memory-agents" role="listbox" aria-label="SWARM0 agents">
        ${agentsHtml}
      </div>

      <div class="memory-editor-card">
        <div class="memory-file-bar">
          <label class="sr-only" for="mem-file-select">Memory file</label>
          <select id="mem-file-select" class="memory-file-select" aria-label="Memory file" ${!selectedAgentObj ? 'disabled' : ''}>
            ${fullOptions}
          </select>
          <button type="button" id="mem-new-btn" class="btn">+ New file</button>
        </div>

        ${newFileRow}

        <label class="sr-only" for="mem-textarea">Markdown content</label>
        <textarea id="mem-textarea" class="memory-textarea" spellcheck="false" placeholder="${mem.selectedFile ? 'Write agent memory in Markdown…' : 'Choose a file or click + New file to start…'}" ${!mem.selectedFile || mem.loadingFile ? 'disabled' : ''}>${escapeHtml(mem.loadingFile ? 'Loading file…' : mem.content)}</textarea>

        <div class="memory-footer">
          <span id="mem-status" class="memory-status num ${statusCls}" role="status" aria-live="polite">${escapeHtml(statusText)}</span>
          <button type="button" id="mem-save-btn" class="btn btn-primary" ${canSave ? '' : 'disabled'}>${mem.saving ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </div>
  `;

  container.querySelectorAll('[data-mem-agent]').forEach((btn) => {
    btn.addEventListener('click', () => {
      handlers.onSelectAgent(btn.getAttribute('data-mem-agent'));
    });
  });

  container.querySelector('#mem-file-select')?.addEventListener('change', (e) => {
    handlers.onSelectFile(e.target.value);
  });

  container.querySelector('#mem-new-btn')?.addEventListener('click', () => {
    handlers.onToggleNewFile(true);
  });

  container.querySelector('#mem-new-cancel')?.addEventListener('click', () => {
    handlers.onToggleNewFile(false);
  });

  const newForm = container.querySelector('#mem-new-form');
  if (newForm) {
    const input = container.querySelector('#mem-new-input');
    input?.focus();
    input?.addEventListener('input', (e) => {
      mem.newFileName = e.target.value;
    });
    newForm.addEventListener('submit', (e) => {
      e.preventDefault();
      let name = (mem.newFileName || '').trim().toLowerCase();
      if (name && !name.endsWith('.md')) name += '.md';
      if (!FILE_RE.test(name)) {
        handlers.onNewFileError('Filename must match ^[a-z0-9._-]+\\.md$ (e.g. portfolio2026.md).');
        return;
      }
      handlers.onCreateFile(name);
    });
  }

  const textarea = container.querySelector('#mem-textarea');
  if (textarea) {
    textarea.addEventListener('input', (e) => {
      handlers.onEditContent(e.target.value);
      const statusEl = container.querySelector('#mem-status');
      if (statusEl) {
        statusEl.className = 'memory-status num is-dirty';
        statusEl.textContent = 'Unsaved changes · Ctrl+S to save';
      }
    });
    textarea.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (canSave) handlers.onSave();
      }
    });
  }

  container.querySelector('#mem-save-btn')?.addEventListener('click', () => {
    if (canSave) handlers.onSave();
  });
}
