/* The Grapes Institute — All-Types Users & Access Full CRUD Manager (Admin Dashboard) */
(() => {
  'use strict';

  function waitReady(cb, retries = 50) {
    if (window.TGIAdminControl && window.TGIApi) return cb(window.TGIAdminControl);
    if (retries <= 0) return;
    setTimeout(() => waitReady(cb, retries - 1), 100);
  }

  function initUsersCrudEnhancer(ctrl) {
    const { el, showToast, switchAdminTab } = ctrl;
    const panel = document.getElementById('admin-panel-users');
    if (!panel || document.getElementById('tgiUsersCrudToolbar')) return;

    let allUsers = [];
    let activeFilter = 'ALL';
    let searchQuery = '';
    let pendingDeleteId = null;

    // ── Header Action Bar: Create Any User + Quick Shortcuts to Roles/CRUD/Settings ──
    const bar = el('div', 'flex flex-wrap items-center justify-between gap-2 p-3 rounded-md bg-light-surface-container-low border border-light-outline-variant');
    bar.id = 'tgiUsersCrudToolbar';

    const leftBtns = el('div', 'flex flex-wrap items-center gap-2');
    const createUserBtn = el('button', 'px-4 py-2 rounded bg-light-primary text-white font-label text-[12px] font-semibold hover:opacity-95', '+ Create New User');
    createUserBtn.type = 'button';
    const refreshUsersBtn = el('button', 'px-3 py-2 rounded border border-light-outline-variant bg-white text-light-on-surface font-label text-[12px] hover:bg-light-surface-container-low', 'Refresh Users');
    refreshUsersBtn.type = 'button';
    leftBtns.append(createUserBtn, refreshUsersBtn);

    const rightLinks = el('div', 'flex flex-wrap items-center gap-2');
    const rbacBtn = el('button', 'px-3 py-1.5 rounded border border-light-outline-variant bg-white text-light-on-surface font-label text-[11px] font-semibold hover:border-light-primary', 'Roles & Permissions');
    rbacBtn.type = 'button';
    rbacBtn.addEventListener('click', () => switchAdminTab('rbac_security'));

    const allCrudBtn = el('button', 'px-3 py-1.5 rounded border border-light-outline-variant bg-white text-light-on-surface font-label text-[11px] font-semibold hover:border-light-primary', 'All 83 Records (CRUD)');
    allCrudBtn.type = 'button';
    allCrudBtn.addEventListener('click', () => {
      if (window.TGIAdminCrud?.openCollection) window.TGIAdminCrud.openCollection('users');
      else switchAdminTab('master_crud');
    });

    const settingsBtn = el('button', 'px-3 py-1.5 rounded border border-light-outline-variant bg-white text-light-on-surface font-label text-[11px] font-semibold hover:border-light-primary', 'System Settings');
    settingsBtn.type = 'button';
    settingsBtn.addEventListener('click', () => {
      if (window.TGIAdminCrud?.openSettings) window.TGIAdminCrud.openSettings();
      else switchAdminTab('master_crud');
    });

    rightLinks.append(rbacBtn, allCrudBtn, settingsBtn);
    bar.append(leftBtns, rightLinks);

    // ── Role Filter Tabs with Live Counts ──
    const tabsWrap = el('div', 'flex flex-wrap items-center gap-1.5');
    tabsWrap.id = 'tgiUsersRoleTabs';

    // ── Clean Dedicated Table (replaces clutter, zero innerHTML) ──
    const tableShell = el('div', 'overflow-x-auto border border-light-outline-variant rounded-md bg-white');
    const table = el('table', 'w-full text-left border-collapse text-[12px]');
    const thead = document.createElement('thead');
    thead.className = 'bg-[#FAF9F6] border-b border-light-outline-variant text-[11px] uppercase tracking-wider text-light-on-surface-variant font-label';
    const hTr = document.createElement('tr');
    ['User / Static ID', 'Role & Status', 'Email & Phone', 'Location', 'Credits', 'Actions (CRUD)'].forEach((h, idx) => {
      const th = el('th', `px-3 py-2.5 whitespace-nowrap font-semibold ${idx === 5 ? 'text-right' : ''}`, h);
      hTr.appendChild(th);
    });
    thead.appendChild(hTr);
    const tbody = document.createElement('tbody');
    tbody.className = 'divide-y divide-light-outline-variant/60';
    table.append(thead, tbody);
    tableShell.appendChild(table);

    const searchInp = el('input', 'flex-1 min-w-[220px] max-w-md px-3 py-2 rounded border border-light-outline-variant bg-white text-[13px]');
    searchInp.type = 'search';
    searchInp.placeholder = 'Search any user (name, email, TGI ID, phone, city, role)...';
    searchInp.addEventListener('input', () => {
      searchQuery = searchInp.value.trim().toLowerCase();
      renderUsers();
    });

    const filterRow = el('div', 'flex flex-wrap items-center justify-between gap-2');
    const countLabel = el('span', 'text-[12px] text-light-on-surface-variant tabular-nums', 'Loading users...');
    filterRow.append(searchInp, countLabel);

    // Mount cleanly right inside #admin-panel-users (after its heading & existing controls)
    const headerDiv = panel.firstElementChild;
    const mount = el('div', 'flex flex-col gap-3');
    mount.append(bar, tabsWrap, filterRow, tableShell);
    if (headerDiv && headerDiv.nextSibling) panel.insertBefore(mount, headerDiv.nextSibling);
    else panel.appendChild(mount);

    // Hide the older duplicate table inside #admin-panel-users so there is one unified CRUD table
    const oldTableWrap = panel.querySelector('#adminUsersTbody')?.closest('div.overflow-x-auto');
    if (oldTableWrap) oldTableWrap.classList.add('hidden');
    const oldSearch = document.getElementById('adminUsersSearch');
    const oldRoleSel = document.getElementById('adminUsersRoleFilter');
    if (oldSearch?.parentElement) oldSearch.parentElement.classList.add('hidden');
    if (oldRoleSel) oldRoleSel.classList.add('hidden');

    // ── Create / Edit User Modal ──
    const modal = el('div', 'hidden fixed inset-0 z-[9990] bg-black/50 flex items-center justify-center p-4');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    const mCard = el('div', 'w-full max-w-2xl max-h-[90vh] rounded-lg bg-white border border-light-outline-variant shadow-2xl flex flex-col overflow-hidden');
    const mHead = el('div', 'px-5 py-3.5 bg-[#14213D] text-white flex items-center justify-between gap-2 shrink-0');
    const mTitle = el('h3', 'font-title text-[15px] font-bold', 'Create User');
    const mClose = el('button', 'px-2.5 py-1 rounded bg-white/15 hover:bg-white/25 text-white text-[12px] font-semibold', 'Close');
    mClose.type = 'button';
    mHead.append(mTitle, mClose);

    const mForm = el('form', 'flex-1 min-h-0 flex flex-col overflow-hidden');
    const mBody = el('div', 'flex-1 overflow-y-auto p-5 flex flex-col gap-3');
    const mErr = el('div', 'hidden px-3 py-2 rounded border border-light-error bg-light-error-container text-light-on-error-container text-[12px] font-semibold');
    const mGrid = el('div', 'grid grid-cols-1 sm:grid-cols-2 gap-3');
    mBody.append(mErr, mGrid);
    const mFoot = el('div', 'px-5 py-3 bg-light-surface-container-low border-t border-light-outline-variant flex items-center justify-end gap-2 shrink-0');
    const mCancel = el('button', 'px-4 py-2 rounded border border-light-outline-variant bg-white font-label text-[12px]', 'Cancel');
    mCancel.type = 'button';
    const mSave = el('button', 'px-5 py-2 rounded bg-light-primary text-white font-label text-[12px] font-semibold', 'Save User');
    mSave.type = 'submit';
    mFoot.append(mCancel, mSave);
    mForm.append(mBody, mFoot);
    mCard.append(mHead, mForm);
    modal.appendChild(mCard);
    document.body.appendChild(modal);

    let modalMode = 'create';
    let modalUserId = null;
    let mInputs = {};

    function closeModal() {
      modal.classList.add('hidden');
      mErr.classList.add('hidden');
      mInputs = {};
    }
    mClose.addEventListener('click', closeModal);
    mCancel.addEventListener('click', closeModal);
    modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });

    function makeField(label, key, type, value, opts = null) {
      const wrap = el('label', `flex flex-col gap-1 ${type === 'textarea' ? 'sm:col-span-2' : ''}`);
      wrap.appendChild(el('span', 'text-[11px] font-semibold text-light-on-surface', label));
      let c;
      if (type === 'select' && Array.isArray(opts)) {
        c = document.createElement('select');
        c.className = 'px-2.5 py-2 rounded border border-light-outline-variant bg-white text-[13px]';
        opts.forEach(([val, txt]) => {
          const o = document.createElement('option');
          o.value = val;
          o.textContent = txt;
          if (String(value ?? '') === String(val)) o.selected = true;
          c.appendChild(o);
        });
      } else if (type === 'textarea') {
        c = document.createElement('textarea');
        c.rows = 2;
        c.className = 'px-2.5 py-2 rounded border border-light-outline-variant bg-white text-[13px]';
        c.value = value ?? '';
      } else {
        c = document.createElement('input');
        c.type = type;
        if (type === 'number') c.step = '1';
        if (type === 'password') c.autocomplete = 'new-password';
        c.className = 'px-2.5 py-2 rounded border border-light-outline-variant bg-white text-[13px]';
        c.value = value ?? '';
      }
      wrap.appendChild(c);
      mInputs[key] = c;
      mGrid.appendChild(wrap);
    }

    function openUserModal(mode, user = null) {
      modalMode = mode;
      modalUserId = mode === 'edit' && user ? user.id : null;
      mTitle.textContent = mode === 'create'
        ? 'Create New User (Any Role)'
        : `Edit User — ${user?.full_name || user?.email || `#${user?.id}`}`;
      mSave.textContent = mode === 'create' ? 'Create User' : 'Save Changes';
      mErr.classList.add('hidden');
      mGrid.textContent = '';
      mInputs = {};

      makeField('Full Name *', 'full_name', 'text', user?.full_name || '');
      makeField('Login Email *', 'email', 'email', user?.email || '');
      makeField('User Role *', 'role', 'select', user?.role || 'STUDENT', [
        ['STUDENT', 'Student'],
        ['AGENT', 'Agent'],
        ['FACULTY', 'Faculty / Teacher'],
        ['ADMIN', 'Admin']
      ]);
      makeField('Account Status *', 'status', 'select', user?.status || 'ACTIVE', [
        ['ACTIVE', 'ACTIVE'],
        ['PENDING_REVIEW', 'PENDING_REVIEW'],
        ['APPROVED', 'APPROVED'],
        ['SUSPENDED', 'SUSPENDED'],
        ['REJECTED', 'REJECTED'],
        ['HOLD', 'HOLD']
      ]);
      makeField('Static ID (optional)', 'static_id', 'text', user?.static_id || '');
      makeField('Phone Number', 'phone', 'text', user?.phone || '');
      makeField('WhatsApp Number', 'whatsapp', 'text', user?.whatsapp || '');
      makeField('Credit Balance', 'credit_balance', 'number', user?.credit_balance ?? 0);
      makeField('City', 'city', 'text', user?.city || '');
      makeField('Country', 'country', 'text', user?.country || '');
      makeField(
        mode === 'create' ? 'Password (min 6 chars, optional)' : 'Set / Reset Password (leave blank to keep)',
        'new_password',
        'password',
        ''
      );
      makeField('Short Bio / Notes', 'short_bio', 'textarea', user?.short_bio || '');

      modal.classList.remove('hidden');
    }

    mForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      mErr.classList.add('hidden');
      const payload = {
        full_name: mInputs.full_name.value.trim(),
        email: mInputs.email.value.trim(),
        role: mInputs.role.value,
        status: mInputs.status.value,
        phone: mInputs.phone.value.trim(),
        whatsapp: mInputs.whatsapp.value.trim(),
        city: mInputs.city.value.trim(),
        country: mInputs.country.value.trim(),
        credit_balance: Number(mInputs.credit_balance.value || 0),
        short_bio: mInputs.short_bio.value.trim()
      };
      if (mInputs.static_id.value.trim()) payload.static_id = mInputs.static_id.value.trim();
      const pw = mInputs.new_password.value;
      if (pw && pw.length > 0) payload.new_password = pw;

      if (!payload.full_name || !payload.email) {
        mErr.textContent = 'Full name and email are required.';
        mErr.classList.remove('hidden');
        return;
      }

      mSave.disabled = true;
      try {
        const out = modalMode === 'create'
          ? await window.TGIApi.adminCrudCreate('users', payload)
          : await window.TGIApi.adminCrudUpdate('users', modalUserId, payload);
        showToast(out.message || 'User saved.');
        closeModal();
        await loadUsers();
      } catch (err) {
        mErr.textContent = err.message || 'Failed to save user.';
        mErr.classList.remove('hidden');
      } finally {
        mSave.disabled = false;
      }
    });

    function roleCounts() {
      const counts = { ALL: allUsers.length, ADMIN: 0, STUDENT: 0, AGENT: 0, FACULTY: 0, PENDING_REVIEW: 0, SUSPENDED: 0 };
      for (const u of allUsers) {
        const r = String(u.role || '').toUpperCase();
        const st = String(u.status || '').toUpperCase();
        if (r === 'ADMIN') counts.ADMIN += 1;
        else if (r === 'STUDENT') counts.STUDENT += 1;
        else if (r === 'AGENT') counts.AGENT += 1;
        else if (r === 'FACULTY' || r === 'TEACHER') counts.FACULTY += 1;
        if (st === 'PENDING_REVIEW') counts.PENDING_REVIEW += 1;
        if (st === 'SUSPENDED' || st === 'REJECTED') counts.SUSPENDED += 1;
      }
      return counts;
    }

    function renderTabs() {
      tabsWrap.textContent = '';
      const c = roleCounts();
      const defs = [
        ['ALL', `All Users (${c.ALL})`],
        ['ADMIN', `Admins (${c.ADMIN})`],
        ['STUDENT', `Students (${c.STUDENT})`],
        ['AGENT', `Agents (${c.AGENT})`],
        ['FACULTY', `Faculty (${c.FACULTY})`],
        ['PENDING_REVIEW', `Pending (${c.PENDING_REVIEW})`],
        ['SUSPENDED', `Suspended (${c.SUSPENDED})`]
      ];
      for (const [key, label] of defs) {
        const active = activeFilter === key;
        const btn = el(
          'button',
          active
            ? 'px-3 py-1.5 rounded bg-light-primary text-white font-label text-[11px] font-semibold'
            : 'px-3 py-1.5 rounded border border-light-outline-variant bg-white text-light-on-surface hover:bg-light-surface-container-low font-label text-[11px] font-semibold',
          label
        );
        btn.type = 'button';
        btn.addEventListener('click', () => {
          activeFilter = key;
          renderTabs();
          renderUsers();
        });
        tabsWrap.appendChild(btn);
      }
    }

    function renderUsers() {
      tbody.textContent = '';
      const filtered = allUsers.filter((u) => {
        const r = String(u.role || '').toUpperCase();
        const st = String(u.status || '').toUpperCase();
        if (activeFilter === 'ADMIN' && r !== 'ADMIN') return false;
        if (activeFilter === 'STUDENT' && r !== 'STUDENT') return false;
        if (activeFilter === 'AGENT' && r !== 'AGENT') return false;
        if (activeFilter === 'FACULTY' && r !== 'FACULTY' && r !== 'TEACHER') return false;
        if (activeFilter === 'PENDING_REVIEW' && st !== 'PENDING_REVIEW') return false;
        if (activeFilter === 'SUSPENDED' && st !== 'SUSPENDED' && st !== 'REJECTED') return false;
        if (!searchQuery) return true;
        const hay = `${u.full_name || ''} ${u.email || ''} ${u.static_id || ''} ${u.phone || ''} ${u.city || ''} ${u.country || ''} ${r} ${st}`.toLowerCase();
        return hay.includes(searchQuery);
      });

      countLabel.textContent = `Showing ${filtered.length} of ${allUsers.length} users`;

      if (!filtered.length) {
        const tr = document.createElement('tr');
        const td = el('td', 'px-4 py-8 text-center text-[13px] text-light-on-surface-variant', 'No matching users found.');
        td.colSpan = 6;
        tr.appendChild(td);
        tbody.appendChild(tr);
        return;
      }

      for (const u of filtered) {
        const tr = document.createElement('tr');
        tr.className = 'hover:bg-light-surface-container-low/50';

        // Name / Static ID
        const td1 = el('td', 'px-3 py-2.5 align-middle');
        td1.append(
          el('div', 'font-semibold text-light-on-surface', u.full_name || '—'),
          el('div', 'text-[11px] font-mono text-light-on-surface-variant', u.static_id || `ID #${u.id}`)
        );

        // Role / Status
        const td2 = el('td', 'px-3 py-2.5 align-middle whitespace-nowrap');
        const stTone = u.status === 'ACTIVE'
          ? 'bg-green-100 text-green-800'
          : u.status === 'PENDING_REVIEW'
            ? 'bg-amber-100 text-amber-800'
            : 'bg-red-100 text-red-800';
        const rsRow = el('div', 'flex items-center gap-1.5');
        rsRow.append(
          el('span', 'px-2 py-0.5 rounded-full bg-light-surface-container-low text-light-on-surface text-[10px] font-semibold', u.role || '—'),
          el('span', `px-2 py-0.5 rounded-full text-[10px] font-semibold ${stTone}`, u.status || '—')
        );
        td2.appendChild(rsRow);

        // Contact
        const td3 = el('td', 'px-3 py-2.5 align-middle');
        td3.append(
          el('div', 'text-light-on-surface truncate max-w-[200px]', u.email || '—'),
          el('div', 'text-[11px] font-mono text-light-on-surface-variant', u.phone || u.whatsapp || '—')
        );

        // Location
        const td4 = el('td', 'px-3 py-2.5 align-middle text-light-on-surface-variant whitespace-nowrap', [u.city, u.country].filter(Boolean).join(', ') || '—');

        // Credits
        const td5 = el('td', 'px-3 py-2.5 align-middle font-mono font-semibold tabular-nums whitespace-nowrap', `${Number(u.credit_balance || 0).toLocaleString()} Cr`);

        // Actions
        const td6 = el('td', 'px-3 py-2.5 align-middle text-right whitespace-nowrap');
        const acts = el('div', 'inline-flex items-center justify-end gap-1.5');

        if (String(pendingDeleteId) === String(u.id)) {
          const confirmBtn = el('button', 'px-2.5 py-1 rounded bg-light-error text-white font-label text-[11px] font-semibold', 'Confirm Delete');
          confirmBtn.type = 'button';
          confirmBtn.addEventListener('click', async () => {
            try {
              confirmBtn.disabled = true;
              const out = await window.TGIApi.adminCrudDelete('users', u.id);
              pendingDeleteId = null;
              showToast(out.message || 'User deleted.');
              await loadUsers();
            } catch (err) {
              pendingDeleteId = null;
              renderUsers();
              showToast(err.message || 'Unable to delete user.', true);
            }
          });
          const cancelBtn = el('button', 'px-2 py-1 rounded border border-light-outline-variant bg-white text-[11px] font-label', 'Cancel');
          cancelBtn.type = 'button';
          cancelBtn.addEventListener('click', () => { pendingDeleteId = null; renderUsers(); });
          acts.append(confirmBtn, cancelBtn);
        } else {
          const editBtn = el('button', 'px-2.5 py-1 rounded border border-light-primary text-light-primary bg-white hover:bg-light-primary hover:text-white font-label text-[11px] font-semibold', 'Edit');
          editBtn.type = 'button';
          editBtn.addEventListener('click', () => openUserModal('edit', u));
          acts.appendChild(editBtn);

          const nextStatus = u.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
          const toggleLabel = u.status === 'PENDING_REVIEW' ? 'Approve' : (u.status === 'ACTIVE' ? 'Suspend' : 'Activate');
          const togBtn = el('button', 'px-2.5 py-1 rounded border border-light-outline-variant bg-white hover:bg-light-surface-container-low font-label text-[11px] font-semibold', toggleLabel);
          togBtn.type = 'button';
          togBtn.addEventListener('click', async () => {
            try {
              const out = await window.TGIApi.adminCrudUpdate('users', u.id, { status: nextStatus });
              showToast(out.message || `User updated to ${nextStatus}.`);
              await loadUsers();
            } catch (err) { showToast(err.message || 'Failed to update status.', true); }
          });
          acts.appendChild(togBtn);

          const delBtn = el('button', 'px-2.5 py-1 rounded border border-light-error text-light-error bg-white hover:bg-light-error hover:text-white font-label text-[11px] font-semibold', 'Delete');
          delBtn.type = 'button';
          delBtn.addEventListener('click', () => { pendingDeleteId = u.id; renderUsers(); });
          acts.appendChild(delBtn);
        }

        td6.appendChild(acts);
        tr.append(td1, td2, td3, td4, td5, td6);
        tbody.appendChild(tr);
      }
    }

    async function loadUsers() {
      try {
        const out = await window.TGIApi.adminCrudList('users', { page: 1, limit: 500 });
        allUsers = Array.isArray(out.data?.items) ? out.data.items : [];
        renderTabs();
        renderUsers();
      } catch (err) {
        countLabel.textContent = err.message || 'Unable to load users.';
      }
    }

    createUserBtn.addEventListener('click', () => openUserModal('create'));
    refreshUsersBtn.addEventListener('click', loadUsers);

    // Load whenever Users tab becomes visible or clicked
    document.querySelectorAll('[data-admin-tab="users"]').forEach((btn) => {
      btn.addEventListener('click', () => setTimeout(loadUsers, 60));
    });
    if (!panel.classList.contains('hidden')) loadUsers();
    window.TGIAdminUsersCrud = { reload: loadUsers, openCreate: () => openUserModal('create') };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => waitReady(initUsersCrudEnhancer));
  } else {
    waitReady(initUsersCrudEnhancer);
  }
})();
