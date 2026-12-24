/* The Grapes Institute — Admin Master Records & Registrations CRUD Manager */
(() => {
  'use strict';

  function waitForControlCenter(cb, retries = 50) {
    if (window.TGIAdminControl && window.TGIApi) return cb(window.TGIAdminControl);
    if (retries <= 0) return;
    setTimeout(() => waitForControlCenter(cb, retries - 1), 100);
  }

  function formatFieldLabel(key) {
    return String(key || '')
      .replace(/_/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }

  function formatCellValue(val) {
    if (val === null || val === undefined || val === '') return '—';
    if (typeof val === 'boolean') return val ? 'Yes' : 'No';
    if (Array.isArray(val)) return val.length ? `[${val.length} items]` : '[]';
    if (typeof val === 'object') {
      const s = JSON.stringify(val);
      return s.length > 48 ? `${s.slice(0, 48)}…` : s;
    }
    const s = String(val);
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) {
      const d = new Date(s);
      if (Number.isFinite(d.getTime())) return d.toLocaleDateString();
    }
    return s.length > 52 ? `${s.slice(0, 52)}…` : s;
  }

  function initMasterCrud(ctrl) {
    const { createPanelShell, switchAdminTab, showToast, el, inp, registerLoader } = ctrl;

    const sec = createPanelShell(
      'master_crud',
      'All Records & Registrations (CRUD)',
      'Create, search, edit, update, or remove any registration, enrollment, course, payment, ticket, lead, FAQ, or record across your platform from one secure console.'
    );
    if (!sec) return;

    const body = el('div', 'flex flex-col gap-4');
    sec.appendChild(body);

    let allCollections = [];
    let activeCollectionKey = 'users';
    let currentMeta = null;
    let currentItems = [];
    let currentPage = 1;
    let currentLimit = 25;
    let currentTotal = 0;
    let currentQuery = '';
    let searchTimer = null;
    let pendingDeleteId = null;

    // ── Mode Switcher + Global Search Across ALL Collections ─────────────────
    const topStrip = el('div', 'flex flex-col gap-3 p-3 rounded-md bg-light-surface-container-low border border-light-outline-variant');
    const topRow = el('div', 'flex flex-wrap items-center justify-between gap-2');
    const modeTabs = el('div', 'inline-flex rounded border border-light-outline-variant bg-white p-0.5 gap-0.5');
    const modeRecordsBtn = el('button', 'px-3 py-1.5 rounded bg-light-primary text-white font-label text-[12px] font-semibold', 'All Collections');
    modeRecordsBtn.type = 'button';
    const modeSettingsBtn = el('button', 'px-3 py-1.5 rounded text-light-on-surface hover:bg-light-surface-container-low font-label text-[12px] font-semibold', 'System Settings & Config');
    modeSettingsBtn.type = 'button';
    modeTabs.append(modeRecordsBtn, modeSettingsBtn);

    const gSearchForm = el('form', 'flex-1 min-w-[240px] max-w-xl flex items-center gap-2');
    const gSearchInp = inp('flex-1 px-3 py-1.5 text-[12px] bg-white', { type: 'search', placeholder: 'Global search every record (name, email, TGI ID, ticket, course)...' });
    const gSearchBtn = el('button', 'px-3.5 py-1.5 rounded bg-light-secondary text-white font-label text-[12px] font-semibold whitespace-nowrap', 'Find Any Record');
    gSearchBtn.type = 'submit';
    const gSearchClear = el('button', 'hidden px-2.5 py-1.5 rounded border border-light-outline-variant bg-white text-[12px] font-label', 'Clear');
    gSearchClear.type = 'button';
    gSearchForm.append(gSearchInp, gSearchBtn, gSearchClear);
    topRow.append(modeTabs, gSearchForm);

    const gResultsBox = el('div', 'hidden flex-col gap-2 pt-2 border-t border-light-outline-variant');
    const gResultsMeta = el('div', 'text-[11px] font-semibold text-light-on-surface-variant', '');
    const gResultsList = el('div', 'grid grid-cols-1 md:grid-cols-2 gap-2 max-h-[260px] overflow-y-auto pr-1');
    gResultsBox.append(gResultsMeta, gResultsList);
    topStrip.append(topRow, gResultsBox);
    body.appendChild(topStrip);

    // ── System Settings & Config Editor (Super Admin Only) ───────────────────
    const settingsPane = el('div', 'hidden flex-col gap-4');
    const settingsStatus = el('div', 'hidden px-3 py-2 rounded border border-light-outline-variant bg-light-surface-container-low text-[12px] text-light-on-surface-variant');
    const settingsGrid = el('div', 'flex flex-col gap-4');
    settingsPane.append(settingsStatus, settingsGrid);
    body.appendChild(settingsPane);

    // Mobile Collection Selector
    const mobilePickWrap = el('div', 'lg:hidden flex flex-col gap-1');
    mobilePickWrap.appendChild(el('label', 'text-[11px] font-semibold uppercase tracking-wider text-light-on-surface-variant', 'Select Record Type'));
    const mobileSelect = document.createElement('select');
    mobileSelect.className = 'w-full px-3 py-2 rounded border border-light-outline-variant bg-white text-[13px] font-medium text-light-on-surface';
    mobilePickWrap.appendChild(mobileSelect);
    body.appendChild(mobilePickWrap);

    // Main Split Layout
    const layout = el('div', 'grid grid-cols-1 lg:grid-cols-12 gap-4 items-start');

    // Left Sidebar: Grouped Collections Directory
    const dirCard = el('div', 'hidden lg:flex lg:col-span-3 flex-col rounded-md border border-light-outline-variant bg-white overflow-hidden max-h-[680px]');
    const dirHeader = el('div', 'px-3 py-2.5 bg-light-surface-container-low border-b border-light-outline-variant flex items-center justify-between');
    dirHeader.appendChild(el('span', 'text-[12px] font-semibold text-light-on-surface', 'Record Collections'));
    const dirTotalBadge = el('span', 'text-[11px] font-mono text-light-on-surface-variant tabular-nums', '0');
    dirHeader.appendChild(dirTotalBadge);
    const dirFilter = inp('mx-2 mt-2 mb-1 px-2.5 py-1.5 text-[12px]', { type: 'search', placeholder: 'Filter collections...' });
    const dirList = el('div', 'overflow-y-auto flex-1 p-2 flex flex-col gap-2');
    dirCard.append(dirHeader, dirFilter, dirList);

    // Right Main Panel: Toolbar + Table + Pagination
    const mainCard = el('div', 'lg:col-span-9 rounded-md border border-light-outline-variant bg-white flex flex-col overflow-hidden min-w-0');

    const toolbar = el('div', 'p-3 bg-light-surface-container-low border-b border-light-outline-variant flex flex-wrap items-center justify-between gap-2');
    const titleWrap = el('div', 'flex flex-col min-w-0');
    const activeTitle = el('h3', 'font-title text-[15px] font-semibold text-light-on-surface truncate', 'Registrations & Users');
    const activeSub = el('span', 'text-[11px] text-light-on-surface-variant tabular-nums', 'Loading...');
    titleWrap.append(activeTitle, activeSub);

    const actionsWrap = el('div', 'flex flex-wrap items-center gap-2');
    const searchInput = inp('w-48 sm:w-60 px-2.5 py-1.5 text-[12px] bg-white', { type: 'search', placeholder: 'Search records...' });
    const refreshBtn = el('button', 'px-3 py-1.5 rounded border border-light-outline-variant bg-white text-light-on-surface font-label text-[12px] hover:bg-light-surface-container-low', 'Refresh');
    refreshBtn.type = 'button';
    const addBtn = el('button', 'px-3.5 py-1.5 rounded bg-light-primary text-white font-label text-[12px] font-semibold hover:opacity-95', '+ Add New Record');
    addBtn.type = 'button';
    actionsWrap.append(searchInput, refreshBtn, addBtn);
    toolbar.append(titleWrap, actionsWrap);

    const tableWrap = el('div', 'overflow-x-auto w-full min-h-[260px]');
    const table = el('table', 'w-full text-left border-collapse text-[12px]');
    const thead = document.createElement('thead');
    thead.className = 'bg-[#FAF9F6] border-b border-light-outline-variant text-[11px] uppercase tracking-wider text-light-on-surface-variant font-label';
    const tbody = document.createElement('tbody');
    tbody.className = 'divide-y divide-light-outline-variant/60';
    table.append(thead, tbody);
    tableWrap.appendChild(table);

    const emptyNotice = el('div', 'hidden p-8 text-center text-[13px] text-light-on-surface-variant', 'No records found.');

    const footerBar = el('div', 'px-3 py-2.5 bg-light-surface-container-low border-t border-light-outline-variant flex flex-wrap items-center justify-between gap-2 text-[12px]');
    const pageInfo = el('span', 'text-light-on-surface-variant tabular-nums', 'Page 1 of 1');
    const pagerBtns = el('div', 'flex items-center gap-2');
    const prevBtn = el('button', 'px-3 py-1 rounded border border-light-outline-variant bg-white font-label text-[12px] disabled:opacity-40', 'Prev');
    prevBtn.type = 'button';
    const nextBtn = el('button', 'px-3 py-1 rounded border border-light-outline-variant bg-white font-label text-[12px] disabled:opacity-40', 'Next');
    nextBtn.type = 'button';
    pagerBtns.append(prevBtn, nextBtn);
    footerBar.append(pageInfo, pagerBtns);

    mainCard.append(toolbar, tableWrap, emptyNotice, footerBar);
    layout.append(dirCard, mainCard);
    body.appendChild(layout);

    // ── Create / Edit Modal (no browser alert/confirm/prompt, zero innerHTML) ──
    const modalBackdrop = el('div', 'hidden fixed inset-0 z-[9980] bg-black/50 flex items-center justify-center p-4');
    modalBackdrop.setAttribute('role', 'dialog');
    modalBackdrop.setAttribute('aria-modal', 'true');

    const modalCard = el('div', 'w-full max-w-2xl max-h-[88vh] rounded-lg bg-white border border-light-outline-variant shadow-2xl flex flex-col overflow-hidden');
    const modalHead = el('div', 'px-5 py-3.5 bg-[#14213D] text-white flex items-center justify-between gap-3 shrink-0');
    const modalTitle = el('h3', 'font-title text-[15px] font-bold truncate', 'Edit Record');
    const modalClose = el('button', 'px-2.5 py-1 rounded bg-white/15 hover:bg-white/25 text-white text-[12px] font-semibold', 'Close');
    modalClose.type = 'button';
    modalHead.append(modalTitle, modalClose);

    const modalForm = el('form', 'flex-1 min-h-0 flex flex-col overflow-hidden');
    const modalBody = el('div', 'flex-1 overflow-y-auto p-5 flex flex-col gap-3');
    const modalErr = el('div', 'hidden px-3 py-2 rounded border border-light-error bg-light-error-container text-light-on-error-container text-[12px] font-semibold');
    const modalFieldsWrap = el('div', 'grid grid-cols-1 sm:grid-cols-2 gap-3');
    const modalMetaNote = el('div', 'hidden px-3 py-2 rounded bg-light-surface-container-low border border-light-outline-variant text-[11px] font-mono text-light-on-surface-variant break-all');
    modalBody.append(modalErr, modalMetaNote, modalFieldsWrap);

    const modalFoot = el('div', 'px-5 py-3 bg-light-surface-container-low border-t border-light-outline-variant flex items-center justify-end gap-2 shrink-0');
    const modalCancel = el('button', 'px-4 py-2 rounded border border-light-outline-variant bg-white font-label text-[12px]', 'Cancel');
    modalCancel.type = 'button';
    const modalSubmit = el('button', 'px-5 py-2 rounded bg-light-primary text-white font-label text-[12px] font-semibold', 'Save Changes');
    modalSubmit.type = 'submit';
    modalFoot.append(modalCancel, modalSubmit);

    modalForm.append(modalBody, modalFoot);
    modalCard.append(modalHead, modalForm);
    modalBackdrop.appendChild(modalCard);
    document.body.appendChild(modalBackdrop);

    let modalState = { mode: 'edit', collectionKey: '', id: null, fieldDefs: [] };

    function closeModal() {
      modalBackdrop.classList.add('hidden');
      modalErr.classList.add('hidden');
      modalErr.textContent = '';
      modalState = { mode: 'edit', collectionKey: '', id: null, fieldDefs: [] };
    }

    modalClose.addEventListener('click', closeModal);
    modalCancel.addEventListener('click', closeModal);
    modalBackdrop.addEventListener('click', (e) => {
      if (e.target === modalBackdrop) closeModal();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !modalBackdrop.classList.contains('hidden')) closeModal();
    });

    function openRecordEditor({ mode, collectionKey, record = null, fields = null }) {
      const colMeta = allCollections.find((c) => c.key === collectionKey) || currentMeta;
      const colLabel = colMeta?.label || collectionKey;
      const idField = colMeta?.id_field || 'id';
      const fieldList = Array.isArray(fields) && fields.length ? fields : (colMeta?.fields || []);

      modalState = {
        mode,
        collectionKey,
        id: mode === 'edit' && record ? record[idField] : null,
        fieldDefs: []
      };

      modalTitle.textContent = mode === 'create'
        ? `Add New Record — ${colLabel}`
        : `Edit ${colLabel} #${record?.[idField]}`;
      modalSubmit.textContent = mode === 'create' ? 'Create Record' : 'Save Changes';
      modalErr.classList.add('hidden');
      modalFieldsWrap.textContent = '';

      const readonlyParts = [];
      for (const f of fieldList) {
        const key = f.key;
        const val = mode === 'edit' && record ? record[key] : undefined;

        if (f.readonly) {
          if (mode === 'edit' && val !== undefined && val !== null && val !== '') {
            readonlyParts.push(`${formatFieldLabel(key)}: ${typeof val === 'object' ? JSON.stringify(val) : String(val)}`);
          }
          continue;
        }

        const isFullWidth = f.type === 'textarea' || f.type === 'json';
        const wrap = el('label', `flex flex-col gap-1 ${isFullWidth ? 'sm:col-span-2' : ''}`);
        const lblRow = el('span', 'text-[11px] font-semibold text-light-on-surface flex items-center gap-1');
        lblRow.appendChild(document.createTextNode(formatFieldLabel(key)));
        if (f.required) lblRow.appendChild(el('span', 'text-light-error', '*'));
        if (key === 'new_password') {
          lblRow.appendChild(el('span', 'text-[10px] font-normal text-light-on-surface-variant', mode === 'edit' ? '(leave blank to keep current)' : '(min 6 chars)'));
        }
        wrap.appendChild(lblRow);

        let control;
        if (f.type === 'select' && Array.isArray(f.options)) {
          control = document.createElement('select');
          control.className = 'px-2.5 py-2 rounded border border-light-outline-variant bg-white text-[13px]';
          const blankOpt = document.createElement('option');
          blankOpt.value = '';
          blankOpt.textContent = '— Select —';
          if (!f.required) control.appendChild(blankOpt);
          for (const optVal of f.options) {
            const opt = document.createElement('option');
            opt.value = optVal;
            opt.textContent = optVal;
            if (val !== undefined && String(val) === String(optVal)) opt.selected = true;
            control.appendChild(opt);
          }
        } else if (f.type === 'boolean') {
          wrap.className = 'flex flex-row items-center gap-2 pt-4';
          control = document.createElement('input');
          control.type = 'checkbox';
          control.className = 'rounded border-light-outline-variant text-light-primary w-4 h-4';
          control.checked = Boolean(val);
          wrap.textContent = '';
          wrap.append(control, el('span', 'text-[13px] font-medium text-light-on-surface', formatFieldLabel(key)));
        } else if (f.type === 'textarea' || f.type === 'json') {
          control = document.createElement('textarea');
          control.rows = f.type === 'json' ? 3 : 2;
          control.className = `px-2.5 py-2 rounded border border-light-outline-variant bg-white text-[12px] ${f.type === 'json' ? 'font-mono' : ''}`;
          if (f.type === 'json') {
            control.value = val !== undefined ? JSON.stringify(val, null, 2) : '[]';
          } else {
            control.value = val !== undefined && val !== null ? String(val) : '';
          }
        } else {
          control = document.createElement('input');
          control.type = f.type === 'password' ? 'password' : f.type === 'number' ? 'number' : f.type === 'email' ? 'email' : f.type === 'url' ? 'url' : 'text';
          if (f.type === 'number') control.step = 'any';
          if (f.type === 'password') control.autocomplete = 'new-password';
          control.className = 'px-2.5 py-2 rounded border border-light-outline-variant bg-white text-[13px]';
          control.value = val !== undefined && val !== null && f.type !== 'password' ? String(val) : '';
          if (f.required && mode === 'create') control.required = true;
        }

        if (f.type !== 'boolean') wrap.appendChild(control);
        modalFieldsWrap.appendChild(wrap);
        modalState.fieldDefs.push({ key, type: f.type, required: Boolean(f.required), el: control });
      }

      if (readonlyParts.length) {
        modalMetaNote.textContent = readonlyParts.join('  •  ');
        modalMetaNote.classList.remove('hidden');
      } else {
        modalMetaNote.classList.add('hidden');
      }

      modalBackdrop.classList.remove('hidden');
    }

    modalForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!modalState.collectionKey) return;
      modalErr.classList.add('hidden');

      const payload = {};
      for (const fd of modalState.fieldDefs) {
        if (fd.type === 'boolean') {
          payload[fd.key] = Boolean(fd.el.checked);
        } else if (fd.type === 'number') {
          const raw = fd.el.value.trim();
          if (raw === '') {
            if (modalState.mode === 'edit') payload[fd.key] = 0;
          } else {
            const num = Number(raw);
            if (!Number.isFinite(num)) {
              modalErr.textContent = `"${formatFieldLabel(fd.key)}" must be a valid number.`;
              modalErr.classList.remove('hidden');
              return;
            }
            payload[fd.key] = num;
          }
        } else if (fd.type === 'json') {
          const raw = fd.el.value.trim();
          if (!raw) {
            payload[fd.key] = [];
          } else {
            try {
              payload[fd.key] = JSON.parse(raw);
            } catch {
              modalErr.textContent = `"${formatFieldLabel(fd.key)}" must be valid JSON.`;
              modalErr.classList.remove('hidden');
              return;
            }
          }
        } else if (fd.type === 'password') {
          const pw = fd.el.value;
          if (pw && pw.length > 0) payload[fd.key] = pw;
        } else {
          const v = fd.el.value.trim();
          if (modalState.mode === 'create' && v === '' && !fd.required) continue;
          payload[fd.key] = v;
        }
      }

      modalSubmit.disabled = true;
      modalSubmit.textContent = modalState.mode === 'create' ? 'Creating...' : 'Saving...';
      try {
        let out;
        if (modalState.mode === 'create') {
          out = await window.TGIApi.adminCrudCreate(modalState.collectionKey, payload);
        } else {
          out = await window.TGIApi.adminCrudUpdate(modalState.collectionKey, modalState.id, payload);
        }
        showToast(out.message || 'Saved.');
        closeModal();
        await Promise.all([loadSchema(false), loadRecords()]);
      } catch (err) {
        modalErr.textContent = err.message || 'Failed to save changes.';
        modalErr.classList.remove('hidden');
      } finally {
        modalSubmit.disabled = false;
        modalSubmit.textContent = modalState.mode === 'create' ? 'Create Record' : 'Save Changes';
      }
    });

    function renderDirectory(filterStr = '') {
      const q = filterStr.trim().toLowerCase();
      dirList.textContent = '';
      mobileSelect.textContent = '';

      const filtered = allCollections.filter((c) => !q || c.label.toLowerCase().includes(q) || c.group.toLowerCase().includes(q) || c.key.toLowerCase().includes(q));
      dirTotalBadge.textContent = String(allCollections.length);

      const groups = new Map();
      for (const col of filtered) {
        if (!groups.has(col.group)) groups.set(col.group, []);
        groups.get(col.group).push(col);
      }

      for (const [grpName, cols] of groups.entries()) {
        const grpBox = el('div', 'flex flex-col gap-0.5');
        grpBox.appendChild(el('div', 'px-2 pt-1 text-[10px] font-bold uppercase tracking-wider text-light-on-surface-variant', grpName));

        const optGroup = document.createElement('optgroup');
        optGroup.label = grpName;

        for (const col of cols) {
          const isActive = col.key === activeCollectionKey;
          const btn = el(
            'button',
            isActive
              ? 'w-full px-2.5 py-1.5 rounded bg-light-primary text-white text-[12px] font-medium flex items-center justify-between gap-2 text-start'
              : 'w-full px-2.5 py-1.5 rounded hover:bg-light-surface-container-low text-light-on-surface text-[12px] flex items-center justify-between gap-2 text-start'
          );
          btn.type = 'button';
          btn.appendChild(el('span', 'truncate', col.label));
          btn.appendChild(el('span', `text-[11px] font-mono tabular-nums shrink-0 ${isActive ? 'text-white/80' : 'text-light-on-surface-variant'}`, String(col.count)));
          btn.addEventListener('click', () => selectCollection(col.key));
          grpBox.appendChild(btn);

          const opt = document.createElement('option');
          opt.value = col.key;
          opt.textContent = `${col.label} (${col.count})`;
          if (isActive) opt.selected = true;
          optGroup.appendChild(opt);
        }
        dirList.appendChild(grpBox);
        mobileSelect.appendChild(optGroup);
      }
    }

    dirFilter.addEventListener('input', () => renderDirectory(dirFilter.value));
    mobileSelect.addEventListener('change', () => {
      if (mobileSelect.value) selectCollection(mobileSelect.value);
    });

    function selectCollection(key) {
      activeCollectionKey = key;
      currentPage = 1;
      currentQuery = '';
      searchInput.value = '';
      pendingDeleteId = null;
      renderDirectory(dirFilter.value);
      loadRecords();
    }

    function renderTable() {
      thead.textContent = '';
      tbody.textContent = '';

      if (!currentMeta) return;
      const cols = (currentMeta.summary_fields || []).slice(0, 7);
      const idField = currentMeta.id_field || 'id';

      const headTr = document.createElement('tr');
      for (const col of cols) {
        const th = el('th', 'px-3 py-2.5 whitespace-nowrap font-semibold', formatFieldLabel(col));
        headTr.appendChild(th);
      }
      headTr.appendChild(el('th', 'px-3 py-2.5 text-right whitespace-nowrap font-semibold', 'Actions'));
      thead.appendChild(headTr);

      if (!currentItems.length) {
        table.classList.add('hidden');
        emptyNotice.classList.remove('hidden');
        emptyNotice.textContent = currentQuery ? `No matching records for "${currentQuery}".` : `No records in ${currentMeta.label} yet.`;
        return;
      }

      table.classList.remove('hidden');
      emptyNotice.classList.add('hidden');

      for (const row of currentItems) {
        const recId = row[idField];
        const tr = document.createElement('tr');
        tr.className = 'hover:bg-light-surface-container-low/50';

        for (const col of cols) {
          const val = row[col];
          const td = el('td', `px-3 py-2.5 whitespace-nowrap max-w-[200px] truncate ${typeof val === 'number' || col === 'id' ? 'font-mono tabular-nums' : 'text-light-on-surface'}`);
          if (col === 'status' || col === 'role') {
            const st = String(val || '');
            const tone = /ACTIVE|APPROVED|VERIFIED|ISSUED|RESOLVED|COMPLETED|OPEN|PUBLISHED|SUBSCRIBED/i.test(st)
              ? 'bg-green-100 text-green-800'
              : /PENDING|REVIEW|HOLD|PROGRESS|WAITING|SCHEDULED/i.test(st)
                ? 'bg-amber-100 text-amber-800'
                : /REJECT|SUSPEND|CANCEL|FAIL|REVOKE|DROP|LOST|CLOSE/i.test(st)
                  ? 'bg-red-100 text-red-800'
                  : 'bg-light-surface-container-low text-light-on-surface';
            td.appendChild(el('span', `px-2 py-0.5 rounded-full text-[10px] font-semibold ${tone}`, st || '—'));
          } else {
            td.textContent = formatCellValue(val);
            if (val !== null && val !== undefined) td.title = typeof val === 'object' ? JSON.stringify(val) : String(val);
          }
          tr.appendChild(td);
        }

        const actTd = el('td', 'px-3 py-2.5 text-right whitespace-nowrap');
        const btnGroup = el('div', 'inline-flex items-center justify-end gap-1.5');

        if (String(pendingDeleteId) === String(recId)) {
          const confirmBtn = el('button', 'px-2.5 py-1 rounded bg-light-error text-white font-label text-[11px] font-semibold', 'Confirm Delete');
          confirmBtn.type = 'button';
          confirmBtn.addEventListener('click', async () => {
            try {
              confirmBtn.disabled = true;
              const out = await window.TGIApi.adminCrudDelete(activeCollectionKey, recId);
              pendingDeleteId = null;
              showToast(out.message || 'Record deleted.');
              await Promise.all([loadSchema(false), loadRecords()]);
            } catch (err) {
              pendingDeleteId = null;
              renderTable();
              showToast(err.message, true);
            }
          });
          const cancelBtn = el('button', 'px-2 py-1 rounded border border-light-outline-variant bg-white text-light-on-surface font-label text-[11px]', 'Cancel');
          cancelBtn.type = 'button';
          cancelBtn.addEventListener('click', () => {
            pendingDeleteId = null;
            renderTable();
          });
          btnGroup.append(confirmBtn, cancelBtn);
        } else {
          const editBtn = el('button', 'px-2.5 py-1 rounded border border-light-primary text-light-primary bg-white hover:bg-light-primary hover:text-white font-label text-[11px] font-semibold transition-colors', 'Edit');
          editBtn.type = 'button';
          editBtn.addEventListener('click', async () => {
            try {
              const detail = await window.TGIApi.adminCrudGet(activeCollectionKey, recId);
              openRecordEditor({
                mode: 'edit',
                collectionKey: activeCollectionKey,
                record: detail.data?.record || row,
                fields: detail.data?.fields || currentMeta.fields
              });
            } catch {
              openRecordEditor({
                mode: 'edit',
                collectionKey: activeCollectionKey,
                record: row,
                fields: currentMeta.fields
              });
            }
          });
          btnGroup.appendChild(editBtn);

          if (currentMeta.can_delete) {
            const delBtn = el('button', 'px-2.5 py-1 rounded border border-light-error text-light-error bg-white hover:bg-light-error hover:text-white font-label text-[11px] font-semibold transition-colors', 'Delete');
            delBtn.type = 'button';
            delBtn.addEventListener('click', () => {
              pendingDeleteId = recId;
              renderTable();
            });
            btnGroup.appendChild(delBtn);
          }
        }

        actTd.appendChild(btnGroup);
        tr.appendChild(actTd);
        tbody.appendChild(tr);
      }
    }

    function updatePagination() {
      const totalPages = Math.max(1, Math.ceil(currentTotal / currentLimit));
      pageInfo.textContent = `Showing ${currentItems.length} of ${currentTotal} records • Page ${currentPage} of ${totalPages}`;
      prevBtn.disabled = currentPage <= 1;
      nextBtn.disabled = currentPage >= totalPages;
      activeSub.textContent = `${currentTotal} total record${currentTotal === 1 ? '' : 's'}${currentQuery ? ` matching "${currentQuery}"` : ''}`;
    }

    async function loadRecords() {
      try {
        const out = await window.TGIApi.adminCrudList(activeCollectionKey, {
          q: currentQuery,
          page: currentPage,
          limit: currentLimit
        });
        const d = out.data || {};
        currentMeta = d;
        currentItems = Array.isArray(d.items) ? d.items : [];
        currentTotal = Number(d.total || 0);
        activeTitle.textContent = d.label || activeCollectionKey;
        renderTable();
        updatePagination();
      } catch (err) {
        showToast(err.message || 'Unable to load records.', true);
      }
    }

    async function loadSchema(alsoLoadRecords = true) {
      try {
        const out = await window.TGIApi.adminCrudSchema();
        allCollections = Array.isArray(out.data?.collections) ? out.data.collections : [];
        if (allCollections.length && !allCollections.some((c) => c.key === activeCollectionKey)) {
          activeCollectionKey = allCollections[0].key;
        }
        renderDirectory(dirFilter.value);
        if (alsoLoadRecords) await loadRecords();
      } catch (err) {
        showToast(err.message || 'Unable to load Master CRUD schema.', true);
      }
    }

    searchInput.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        currentQuery = searchInput.value.trim();
        currentPage = 1;
        loadRecords();
      }, 280);
    });

    refreshBtn.addEventListener('click', () => loadSchema(true));
    addBtn.addEventListener('click', () => {
      openRecordEditor({
        mode: 'create',
        collectionKey: activeCollectionKey,
        record: null,
        fields: currentMeta?.fields || []
      });
    });

    prevBtn.addEventListener('click', () => {
      if (currentPage > 1) {
        currentPage -= 1;
        loadRecords();
      }
    });
    nextBtn.addEventListener('click', () => {
      const totalPages = Math.max(1, Math.ceil(currentTotal / currentLimit));
      if (currentPage < totalPages) {
        currentPage += 1;
        loadRecords();
      }
    });

    // ── Mode Switching & Global Search Handlers ──────────────────────────────
    function setActiveMode(mode) {
      const isSettings = mode === 'settings';
      settingsPane.classList.toggle('hidden', !isSettings);
      settingsPane.classList.toggle('flex', isSettings);
      layout.classList.toggle('hidden', isSettings);
      mobilePickWrap.classList.toggle('hidden', isSettings);

      modeRecordsBtn.className = isSettings
        ? 'px-3 py-1.5 rounded text-light-on-surface hover:bg-light-surface-container-low font-label text-[12px] font-semibold'
        : 'px-3 py-1.5 rounded bg-light-primary text-white font-label text-[12px] font-semibold';
      modeSettingsBtn.className = isSettings
        ? 'px-3 py-1.5 rounded bg-light-primary text-white font-label text-[12px] font-semibold'
        : 'px-3 py-1.5 rounded text-light-on-surface hover:bg-light-surface-container-low font-label text-[12px] font-semibold';

      if (isSettings) loadSettingsSections();
    }

    modeRecordsBtn.addEventListener('click', () => setActiveMode('records'));
    modeSettingsBtn.addEventListener('click', () => setActiveMode('settings'));

    async function loadSettingsSections() {
      settingsGrid.textContent = '';
      settingsStatus.classList.remove('hidden');
      settingsStatus.textContent = 'Loading editable system settings...';
      try {
        const out = await window.TGIApi.adminCrudGetSettings();
        const sections = Array.isArray(out.data?.sections) ? out.data.sections : [];
        if (!sections.length) {
          settingsStatus.textContent = 'No editable configuration sections returned.';
          return;
        }
        settingsStatus.classList.add('hidden');
        for (const secObj of sections) {
          const card = el('div', 'rounded-md border border-light-outline-variant bg-white overflow-hidden');
          const head = el('div', 'px-4 py-2.5 bg-light-surface-container-low border-b border-light-outline-variant flex flex-wrap items-center justify-between gap-2');
          const entries = secObj.entries || {};
          const keys = Object.keys(entries);
          const hLeft = el('div', 'flex flex-col');
          hLeft.append(
            el('h4', 'font-title text-[14px] font-semibold text-light-on-surface', secObj.label || secObj.key),
            el('span', 'text-[11px] font-mono text-light-on-surface-variant', `${secObj.key} • ${keys.length} editable keys (secrets protected)`)
          );
          const saveSecBtn = el('button', 'px-3.5 py-1.5 rounded bg-light-primary text-white font-label text-[12px] font-semibold hover:opacity-95', 'Save Section');
          saveSecBtn.type = 'button';
          head.append(hLeft, saveSecBtn);
          card.appendChild(head);

          const grid = el('div', 'p-4 grid grid-cols-1 md:grid-cols-2 gap-3');
          const fieldRefs = [];

          if (!keys.length) {
            grid.appendChild(el('div', 'col-span-full text-[12px] text-light-on-surface-variant', 'No non-secret keys currently configured in this section.'));
          } else {
            for (const k of keys) {
              const v = entries[k];
              const isObj = v !== null && typeof v === 'object';
              const isBool = typeof v === 'boolean';
              const isNum = typeof v === 'number';
              const wrap = el('label', `flex flex-col gap-1 ${isObj ? 'md:col-span-2' : ''}`);
              if (isBool) {
                wrap.className = 'flex flex-row items-center gap-2 pt-3';
                const chk = document.createElement('input');
                chk.type = 'checkbox';
                chk.checked = v;
                chk.className = 'w-4 h-4 rounded border-light-outline-variant text-light-primary';
                wrap.append(chk, el('span', 'text-[12px] font-medium text-light-on-surface', formatFieldLabel(k)));
                fieldRefs.push({ key: k, kind: 'bool', el: chk });
              } else if (isObj) {
                wrap.appendChild(el('span', 'text-[11px] font-semibold text-light-on-surface', `${formatFieldLabel(k)} (JSON)`));
                const ta = document.createElement('textarea');
                ta.rows = 3;
                ta.className = 'px-2.5 py-1.5 rounded border border-light-outline-variant bg-white font-mono text-[11px]';
                ta.value = JSON.stringify(v, null, 2);
                wrap.appendChild(ta);
                fieldRefs.push({ key: k, kind: 'json', el: ta });
              } else if (isNum) {
                wrap.appendChild(el('span', 'text-[11px] font-semibold text-light-on-surface', formatFieldLabel(k)));
                const numInp = document.createElement('input');
                numInp.type = 'number';
                numInp.step = 'any';
                numInp.className = 'px-2.5 py-1.5 rounded border border-light-outline-variant bg-white text-[12px] font-mono';
                numInp.value = String(v);
                wrap.appendChild(numInp);
                fieldRefs.push({ key: k, kind: 'num', el: numInp });
              } else {
                wrap.appendChild(el('span', 'text-[11px] font-semibold text-light-on-surface', formatFieldLabel(k)));
                const txtInp = document.createElement('input');
                txtInp.type = 'text';
                txtInp.className = 'px-2.5 py-1.5 rounded border border-light-outline-variant bg-white text-[12px]';
                txtInp.value = v === null || v === undefined ? '' : String(v);
                wrap.appendChild(txtInp);
                fieldRefs.push({ key: k, kind: 'str', el: txtInp });
              }
              grid.appendChild(wrap);
            }
          }

          saveSecBtn.addEventListener('click', async () => {
            const payload = {};
            for (const f of fieldRefs) {
              if (f.kind === 'bool') payload[f.key] = Boolean(f.el.checked);
              else if (f.kind === 'num') {
                const n = Number(f.el.value);
                if (!Number.isFinite(n)) {
                  showToast(`"${formatFieldLabel(f.key)}" must be a valid number.`, true);
                  return;
                }
                payload[f.key] = n;
              } else if (f.kind === 'json') {
                try {
                  payload[f.key] = JSON.parse(f.el.value || '{}');
                } catch {
                  showToast(`"${formatFieldLabel(f.key)}" must be valid JSON.`, true);
                  return;
                }
              } else {
                payload[f.key] = f.el.value;
              }
            }
            saveSecBtn.disabled = true;
            saveSecBtn.textContent = 'Saving...';
            try {
              const res = await window.TGIApi.adminCrudUpdateSettings(secObj.key, payload);
              showToast(res.message || 'Settings updated.');
              await loadSettingsSections();
            } catch (err) {
              showToast(err.message || 'Failed to update settings.', true);
            } finally {
              saveSecBtn.disabled = false;
              saveSecBtn.textContent = 'Save Section';
            }
          });

          card.appendChild(grid);
          settingsGrid.appendChild(card);
        }
      } catch (err) {
        settingsStatus.classList.remove('hidden');
        settingsStatus.textContent = err.message || 'Only Super Admin can view and edit global system settings.';
      }
    }

    async function editRecordByRef(collectionKey, recId) {
      if (!allCollections.length) {
        try {
          const schemaOut = await window.TGIApi.adminCrudSchema();
          allCollections = Array.isArray(schemaOut.data?.collections) ? schemaOut.data.collections : [];
        } catch {}
      }
      try {
        const detail = await window.TGIApi.adminCrudGet(collectionKey, recId);
        openRecordEditor({
          mode: 'edit',
          collectionKey,
          record: detail.data?.record,
          fields: detail.data?.fields
        });
      } catch (err) {
        showToast(err.message || 'Unable to load record for editing.', true);
      }
    }

    gSearchClear.addEventListener('click', () => {
      gSearchInp.value = '';
      gResultsBox.classList.add('hidden');
      gResultsBox.classList.remove('flex');
      gSearchClear.classList.add('hidden');
      gResultsList.textContent = '';
    });

    gSearchForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const q = gSearchInp.value.trim();
      if (q.length < 2) {
        showToast('Enter at least 2 characters to search across all records.', true);
        return;
      }
      gResultsBox.classList.remove('hidden');
      gResultsBox.classList.add('flex');
      gSearchClear.classList.remove('hidden');
      gResultsMeta.textContent = `Searching all collections for "${q}"...`;
      gResultsList.textContent = '';
      try {
        const out = await window.TGIApi.adminCrudGlobalSearch(q);
        const matches = Array.isArray(out.data?.matches) ? out.data.matches : [];
        gResultsMeta.textContent = `Found ${matches.length} record${matches.length === 1 ? '' : 's'} matching "${q}" across all authorized collections.`;
        if (!matches.length) {
          gResultsList.appendChild(el('div', 'col-span-full text-[12px] text-light-on-surface-variant py-2', 'No matching records found. Try another name, email, phone, or ID.'));
          return;
        }
        for (const m of matches) {
          const item = el('div', 'p-2.5 rounded border border-light-outline-variant bg-white flex items-center justify-between gap-2');
          const info = el('div', 'min-w-0 flex flex-col');
          info.append(
            el('div', 'text-[12px] font-semibold text-light-on-surface truncate', m.preview || `#${m.id}`),
            el('div', 'text-[11px] font-mono text-light-on-surface-variant truncate', `${m.collection_label} • #${m.id}${m.status ? ` • ${m.status}` : ''}`)
          );
          const editBtn = el('button', 'px-2.5 py-1 rounded bg-light-primary text-white font-label text-[11px] font-semibold shrink-0 hover:opacity-95', 'Edit');
          editBtn.type = 'button';
          editBtn.addEventListener('click', () => editRecordByRef(m.collection, m.id));
          item.append(info, editBtn);
          gResultsList.appendChild(item);
        }
      } catch (err) {
        gResultsMeta.textContent = err.message || 'Global search failed.';
      }
    });

    // Expose quick-jump helper for other Admin views
    function openCollection(collectionKey) {
      setActiveMode('records');
      switchAdminTab('master_crud');
      if (collectionKey) activeCollectionKey = collectionKey;
      currentPage = 1;
      currentQuery = '';
      searchInput.value = '';
      loadSchema(true);
    }

    window.TGIAdminCrud = { openCollection, openRecordEditor, editRecordByRef, openSettings: () => { switchAdminTab('master_crud'); setActiveMode('settings'); } };

    // Add unobtrusive "Edit / Delete All Records" jump strip on core Admin panels
    const panelToCollection = [
      ['users', 'users', 'Edit / Delete User Registrations'],
      ['verifications', 'users', 'Edit / Delete Pending Registrations'],
      ['students', 'enrollments', 'Edit / Delete Enrollments'],
      ['agents', 'agent_profiles', 'Edit / Delete Agent Profiles'],
      ['payments', 'transactions', 'Edit / Delete Transactions'],
      ['tickets', 'support_tickets', 'Edit / Delete Support Tickets'],
      ['inquiries', 'contact_inquiries', 'Edit / Delete Inquiries'],
      ['pricing', 'courses', 'Edit / Delete Courses (CRUD)'],
      ['faculty', 'users', 'Edit / Delete Faculty Records'],
      ['lectures', 'lecture_videos', 'Edit / Delete Lectures'],
      ['upcoming', 'upcoming_events', 'Edit / Delete Upcoming Events'],
      ['referrals', 'referral_codes', 'Edit / Delete Referral Codes'],
      ['packcontrols', 'seminars', 'Edit / Delete Seminars & Packs']
    ];
    for (const [panelKey, colKey, label] of panelToCollection) {
      const panelEl = document.getElementById(`admin-panel-${panelKey}`);
      if (!panelEl || panelEl.querySelector('.tgi-crud-jump-bar')) continue;
      const bar = el('div', 'tgi-crud-jump-bar flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-md bg-light-surface-container-low border border-light-outline-variant text-[12px]');
      bar.appendChild(el('span', 'text-light-on-surface-variant', 'Need to edit, update, add, or delete any record directly?'));
      const btn = el('button', 'px-3 py-1 rounded bg-light-primary text-white font-label text-[11px] font-semibold hover:opacity-95', label);
      btn.type = 'button';
      btn.addEventListener('click', () => openCollection(colKey));
      bar.appendChild(btn);
      panelEl.insertBefore(bar, panelEl.firstChild);
    }

    // ── Inline Quick-Edit Buttons on Rendered Admin Panel Rows ───────────────
    function extractLookupToken(text) {
      const s = String(text || '');
      const tgiMatch = s.match(/\bTGI-[A-Z0-9-]{4,}\b/i);
      if (tgiMatch) return tgiMatch[0];
      const emailMatch = s.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i);
      if (emailMatch) return emailMatch[0];
      return '';
    }

    function attachQuickEditButtons(panelEl, defaultCollection) {
      if (!panelEl) return;
      const rows = panelEl.querySelectorAll('tbody tr');
      rows.forEach((tr) => {
        if (tr.dataset.tgiQeAttached === '1') return;
        const txt = (tr.textContent || '').trim();
        if (!txt || tr.querySelectorAll('td').length < 2) return;
        const token = extractLookupToken(txt);
        if (!token) return;
        tr.dataset.tgiQeAttached = '1';
        const lastTd = tr.querySelector('td:last-child');
        if (!lastTd) return;
        const qBtn = el('button', 'tgi-quick-edit-btn ml-1.5 mt-1 px-2 py-0.5 rounded border border-light-primary text-light-primary bg-white hover:bg-light-primary hover:text-white text-[10px] font-label font-semibold transition-colors whitespace-nowrap', 'Quick Edit');
        qBtn.type = 'button';
        qBtn.addEventListener('click', async (ev) => {
          ev.stopPropagation();
          qBtn.disabled = true;
          try {
            const res = await window.TGIApi.adminCrudGlobalSearch(token);
            const matches = Array.isArray(res.data?.matches) ? res.data.matches : [];
            const preferred = matches.find((m) => m.collection === defaultCollection) || matches[0];
            if (preferred) {
              await editRecordByRef(preferred.collection, preferred.id);
            } else {
              openCollection(defaultCollection);
              searchInput.value = token;
              currentQuery = token;
              loadRecords();
            }
          } catch (err) {
            showToast(err.message || 'Unable to locate record.', true);
          } finally {
            qBtn.disabled = false;
          }
        });
        lastTd.appendChild(qBtn);
      });
    }

    let qeTimer = null;
    const watchedPanels = panelToCollection
      .map(([panelKey, colKey]) => ({ el: document.getElementById(`admin-panel-${panelKey}`), colKey }))
      .filter((x) => x.el);

    if (watchedPanels.length && typeof MutationObserver !== 'undefined') {
      const obs = new MutationObserver(() => {
        clearTimeout(qeTimer);
        qeTimer = setTimeout(() => {
          for (const wp of watchedPanels) attachQuickEditButtons(wp.el, wp.colKey);
        }, 250);
      });
      for (const wp of watchedPanels) {
        obs.observe(wp.el, { childList: true, subtree: true });
      }
    }

    registerLoader('master_crud', () => loadSchema(true));
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => waitForControlCenter(initMasterCrud));
  } else {
    waitForControlCenter(initMasterCrud);
  }
})();
