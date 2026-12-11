function journalDate() {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
}

function renderJournalTab(container) {
  if (container.firstElementChild) return;
  container.innerHTML = `
    <div class="journal">
      <section class="journal-index" aria-labelledby="journal-index-title">
        <header class="journal-head">
          <h2 id="journal-index-title">Journal</h2>
          <button type="button" class="btn btn-primary" data-journal-new disabled>+ New entry</button>
        </header>
        <label class="journal-label" for="journal-query">Search entries</label>
        <input id="journal-query" type="search">
        <p class="journal-meta" data-journal-list-status role="status">Loading entries…</p>
        <button type="button" class="btn" data-journal-retry hidden>Retry</button>
        <ul class="journal-list"></ul>
      </section>
      <section class="journal-editor" aria-labelledby="journal-editor-title">
        <header class="journal-head"><h2 id="journal-editor-title">Entry</h2></header>
        <p class="journal-meta" data-journal-status role="status">Select an entry or start a new one.</p>
        <p data-journal-error class="journal-error" role="alert" hidden></p>
        <div class="journal-discard" hidden>
          <span>Discard unsaved changes?</span>
          <button type="button" class="btn" data-journal-discard>Discard changes</button>
          <button type="button" class="btn" data-journal-keep>Keep editing</button>
        </div>
        <form class="journal-form" hidden>
          <div class="journal-path" hidden>
            <label class="journal-label">Filename <input data-journal-filename required maxlength="160" spellcheck="false"></label>
            <label class="journal-label">Project folder <span>(optional)</span><input data-journal-folder maxlength="160" spellcheck="false"></label>
          </div>
          <label class="journal-label" for="journal-content">Markdown</label>
          <textarea id="journal-content" rows="15" spellcheck="true"></textarea>
          <footer class="journal-actions">
            <button type="submit" class="btn btn-primary">Save</button>
            <span class="journal-meta">Ctrl+S / ⌘S</span>
          </footer>
        </form>
      </section>
    </div>`;
  const find = (selector) => container.querySelector(selector);
  const list = find('.journal-list');
  const search = find('#journal-query');
  const listStatus = find('[data-journal-list-status]');
  const retry = find('[data-journal-retry]');
  const newButton = find('[data-journal-new]');
  const status = find('[data-journal-status]');
  const alert = find('[data-journal-error]');
  const confirm = find('.journal-discard');
  const form = find('.journal-form');
  const path = find('.journal-path');
  const filename = find('[data-journal-filename]');
  const folder = find('[data-journal-folder]');
  const content = find('#journal-content');
  const title = find('#journal-editor-title');
  const save = find('[type="submit"]');
  let entries = [];
  let template = '';
  let selected = '';
  let original = '';
  let draft = false;
  let draftFilename = '';
  let pending = null;
  let saving = false;
  let readVersion = 0;
  let listVersion = 0;

  function error(message = '') {
    alert.hidden = !message;
    alert.textContent = message;
  }

  function renderList() {
    const term = search.value.trim().toLowerCase();
    const matched = entries.filter((entry) => [entry.file, entry.title, entry.date, entry.excerpt].join(' ').toLowerCase().includes(term));
    listStatus.textContent = matched.length
      ? `${matched.length} ${matched.length === 1 ? 'entry' : 'entries'}`
      : term ? 'No entries match this search.' : 'No entries yet. Select + New entry to start.';
    list.replaceChildren(...matched.map((entry) => {
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'journal-entry';
      if (selected === entry.file) button.setAttribute('aria-current', 'true');
      const heading = document.createElement('strong');
      heading.textContent = entry.title || entry.file;
      const details = document.createElement('span');
      details.className = 'journal-meta';
      details.textContent = entry.file;
      button.append(heading, details);
      button.addEventListener('click', () => leave(() => openEntry(entry.file)));
      li.append(button);
      return li;
    }));
  }

  async function loadList() {
    const version = ++listVersion;
    retry.hidden = true;
    listStatus.textContent = 'Loading entries…';
    try {
      const data = await apiJson('/api/journal');
      if (version !== listVersion) return;
      if (!Array.isArray(data?.entries)) throw new Error('Journal server returned an invalid entry list.');
      entries = data.entries;
      template = typeof data.template === 'string' ? data.template : '';
      newButton.disabled = false;
      renderList();
    } catch (e) {
      if (version !== listVersion) return;
      listStatus.textContent = `Unable to load entries: ${e.message}`;
      retry.hidden = false;
    }
  }

  function leave(action) {
    if (saving) return;
    if (!form.hidden && (content.value !== original || (draft && (filename.value !== draftFilename || folder.value)))) {
      pending = action;
      confirm.hidden = false;
      find('[data-journal-keep]').focus();
    } else action();
  }

  function showEditor(text, isDraft) {
    draft = isDraft;
    content.value = text;
    original = content.value;
    path.hidden = !draft;
    filename.disabled = !draft;
    folder.disabled = !draft;
    form.hidden = false;
    (draft ? filename : content).focus();
  }

  async function openEntry(file) {
    const version = ++readVersion;
    error();
    form.hidden = true;
    status.textContent = 'Loading entry…';
    try {
      const data = await apiJson(`/api/journal?${new URLSearchParams({file})}`);
      if (version !== readVersion) return;
      if (data?.file !== file || typeof data.content !== 'string') throw new Error('Journal server returned an invalid entry.');
      selected = file;
      title.textContent = file;
      status.textContent = '';
      showEditor(data.content, false);
      renderList();
    } catch (e) {
      if (version !== readVersion) return;
      status.textContent = '';
      error(`Unable to open ${file}: ${e.message}`);
    }
  }

  function newEntry() {
    readVersion++;
    selected = '';
    title.textContent = 'New entry';
    status.textContent = '';
    draftFilename = `${journalDate()}.md`;
    filename.value = draftFilename;
    folder.value = '';
    error();
    const text = template.replaceAll('YYYY-MM-DD', journalDate());
    showEditor(text, true);
    renderList();
  }

  async function saveEntry(event) {
    event.preventDefault();
    if (saving || form.hidden || !form.reportValidity()) return;
    error();
    let file = selected;
    const body = content.value;
    if (draft) {
      const name = filename.value.trim();
      const project = folder.value.trim();
      if (!/^[\w.-]+\.md$/.test(name) || !/^[\w.-]*$/.test(project) || name.includes('..') || project.includes('..') || project === '.') {
        error('Use a .md filename and a folder name with letters, numbers, dots, dashes, or underscores. Do not include slashes or “..”.');
        return;
      }
      file = project ? `${project}/${name}` : name;
      if (entries.some((entry) => entry.file.toLowerCase() === file.toLowerCase())) {
        error('An entry with this path already exists. Open that entry to edit it or choose another filename.');
        return;
      }
    }
    saving = true;
    save.disabled = true;
    content.readOnly = filename.readOnly = folder.readOnly = true;
    status.textContent = 'Saving…';
    try {
      const result = await apiJson('/api/journal', {body:JSON.stringify({file,content:body})});
      if (result?.ok !== true || result.file !== file) throw new Error('The Journal server did not confirm the write.');
      selected = file;
      draft = false;
      original = body;
      path.hidden = true;
      filename.disabled = folder.disabled = true;
      title.textContent = file;
      status.textContent = `Saved ${file}.`;
      void loadList();
    } catch (e) {
      status.textContent = '';
      error(`Unable to save: ${e.message}`);
    } finally {
      saving = false;
      save.disabled = false;
      content.readOnly = filename.readOnly = folder.readOnly = false;
    }
  }

  search.addEventListener('input', () => { if (retry.hidden) renderList(); });
  retry.addEventListener('click', loadList);
  newButton.addEventListener('click', () => leave(newEntry));
  form.addEventListener('submit', saveEntry);
  container.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's' && !form.hidden) saveEntry(event);
  });
  find('[data-journal-discard]').addEventListener('click', () => {
    const action = pending;
    pending = null;
    confirm.hidden = true;
    action?.();
  });
  find('[data-journal-keep]').addEventListener('click', () => {
    pending = null;
    confirm.hidden = true;
    content.focus();
  });
  void loadList();
}
