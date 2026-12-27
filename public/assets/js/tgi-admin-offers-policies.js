/* The Grapes Institute — Admin Offers, Policies & Dashboard Tabs CRUD Center */
(() => {
  'use strict';

  function waitForHost(cb, retries = 80) {
    const panel = document.getElementById('admin-panel-agents') || document.getElementById('admin-panel-settings');
    if (panel && window.TGIAdminControl && window.TGIApi) return cb(panel, window.TGIAdminControl);
    if (retries <= 0) return;
    setTimeout(() => waitForHost(cb, retries - 1), 100);
  }

  function safeImg(raw) {
    const val = String(raw || '').trim();
    if (/^https?:\/\//i.test(val) || (val.startsWith('/') && !val.startsWith('//'))) return val;
    return '/assets/images/agent-offer-starter.jpg';
  }

  function initOffersPoliciesCenter(hostPanel, ctrl) {
    const { el, showToast } = ctrl;
    if (document.getElementById('tgiAdminOffersPoliciesRoot')) return;

    const root = el('section', 'bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-5 flex flex-col gap-4 mb-6 shadow-xs');
    root.id = 'tgiAdminOffersPoliciesRoot';

    // Header
    const head = el('div', 'flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-light-outline-variant');
    const hLeft = el('div', 'flex flex-col gap-0.5');
    hLeft.append(
      el('h3', 'font-title text-[19px] font-bold text-light-on-surface', 'Offers, Policies & Student/Agent Dashboard CRUD'),
      el('p', 'text-[13px] text-light-on-surface-variant', 'Manage free/paid Agent offers, 2nd same-identity credit rules, custom offers for any user, published policies, and Student/Agent dashboard tabs.')
    );
    const hRight = el('div', 'flex flex-wrap items-center gap-2');
    const pubLink = document.createElement('a');
    pubLink.href = '../apply-credits/ApplyCredits.html';
    pubLink.target = '_blank';
    pubLink.rel = 'noopener';
    pubLink.className = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-light-outline-variant bg-light-surface-container-low text-[12px] font-semibold text-light-on-surface hover:bg-light-surface-container';
    pubLink.textContent = 'Public Apply Credits Page ↗';
    const refreshBtn = el('button', 'px-3 py-1.5 rounded-md bg-light-primary text-white text-[12px] font-semibold hover:bg-light-primary-container', 'Refresh Data');
    refreshBtn.type = 'button';
    hRight.append(pubLink, refreshBtn);
    head.append(hLeft, hRight);
    root.appendChild(head);

    // Tabs bar
    const tabBar = el('div', 'flex flex-wrap items-center gap-2');
    const contentArea = el('div', 'flex flex-col gap-4');
    root.append(tabBar, contentArea);

    const TABS = [
      { key: 'offers', label: 'Agent Offers CRUD' },
      { key: 'grant', label: 'Give Offer to User' },
      { key: 'policies', label: 'Policies & Announcements' },
      { key: 'tabs', label: 'Student & Agent Tabs CRUD' }
    ];

    let activeTab = 'offers';
    let state = {
      overview: null,
      policies: null,
      siteConfig: null,
      users: [],
      targetPackages: [],
      announcements: []
    };
    let editingOfferId = null;
    let editingPolicyId = null;
    let deleteArm = { key: null, timer: null };

    function isArmed(key) {
      return deleteArm.key === key;
    }
    function armDelete(key) {
      if (deleteArm.timer) clearTimeout(deleteArm.timer);
      deleteArm.key = key;
      deleteArm.timer = setTimeout(() => {
        if (deleteArm.key === key) {
          deleteArm.key = null;
          renderTab();
        }
      }, 4000);
      renderTab();
    }
    function clearArm() {
      if (deleteArm.timer) clearTimeout(deleteArm.timer);
      deleteArm.key = null;
    }

    function renderTabButtons() {
      tabBar.textContent = '';
      for (const t of TABS) {
        const active = activeTab === t.key;
        const btn = el(
          'button',
          `px-3.5 py-2 rounded-md text-[12px] font-semibold transition-colors ${active ? 'bg-light-primary text-white shadow-xs' : 'bg-light-surface-container-low border border-light-outline-variant text-light-on-surface hover:bg-light-surface-container'}`,
          t.label
        );
        btn.type = 'button';
        btn.addEventListener('click', () => {
          activeTab = t.key;
          clearArm();
          renderTabButtons();
          renderTab();
        });
        tabBar.appendChild(btn);
      }
    }

    function mkInput(type, val, placeholder, cls = '') {
      const inp = document.createElement('input');
      inp.type = type;
      if (val !== undefined && val !== null) inp.value = String(val);
      if (placeholder) inp.placeholder = placeholder;
      inp.className = `w-full px-3 py-2 rounded-md border border-light-outline-variant bg-white text-[13px] text-light-on-surface ${cls}`;
      return inp;
    }
    function mkTextarea(val, placeholder, rows = 2) {
      const ta = document.createElement('textarea');
      ta.rows = rows;
      ta.value = String(val || '');
      if (placeholder) ta.placeholder = placeholder;
      ta.className = 'w-full px-3 py-2 rounded-md border border-light-outline-variant bg-white text-[13px] text-light-on-surface';
      return ta;
    }
    function mkField(label, inputNode) {
      const wrap = el('label', 'flex flex-col gap-1 text-[12px] font-semibold text-light-on-surface-variant');
      wrap.append(el('span', '', label), inputNode);
      return wrap;
    }
    function mkCheckbox(label, checked) {
      const wrap = el('label', 'inline-flex items-center gap-2 text-[12px] font-semibold text-light-on-surface cursor-pointer select-none');
      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.checked = Boolean(checked);
      chk.className = 'w-4 h-4 accent-light-primary';
      wrap.append(chk, el('span', '', label));
      return { wrap, chk };
    }

    async function loadAll() {
      try {
        const [ovRes, polRes, cfgRes, usersRes] = await Promise.all([
          window.TGIApi.adminOverview(),
          window.TGIApi.adminGetPolicies(),
          window.TGIApi.adminGetSiteConfig(),
          window.TGIApi.request('/admin/users')
        ]);
        const ov = ovRes?.data || {};
        state.overview = ov;
        state.policies = polRes?.data || {};
        state.siteConfig = cfgRes?.data?.site_config || cfgRes?.data || {};
        state.users = Array.isArray(usersRes?.data?.users) ? usersRes.data.users : (Array.isArray(ov.users) ? ov.users : []);
        state.targetPackages = Array.isArray(ov.target_packages) ? ov.target_packages : [];
        state.announcements = Array.isArray(ov.announcements_policies) ? ov.announcements_policies : (Array.isArray(ov.announcements) ? ov.announcements : []);
      } catch (err) {
        showToast(err.message || 'Could not load offers & policies data.', 'error');
      }
      renderTab();
    }

    // ─── TAB 1: AGENT OFFERS CRUD ────────────────────────────────────────────
    function renderOffersTab() {
      const editing = editingOfferId ? state.targetPackages.find((p) => Number(p.id) === Number(editingOfferId)) : null;

      const formCard = el('form', 'p-4 rounded-lg border border-light-outline-variant bg-light-surface-container-low/60 flex flex-col gap-3');
      formCard.appendChild(el('div', 'font-title text-[15px] font-semibold text-light-on-surface', editing ? `Edit Agent Offer: ${editing.name}` : 'Create New Agent Offer / Package'));

      const grid1 = el('div', 'grid grid-cols-1 md:grid-cols-3 gap-3');
      const nameInp = mkInput('text', editing?.name || '', 'e.g. Starter Target');
      const badgeInp = mkInput('text', editing?.badge || '', 'e.g. Most Popular / Free Default');
      const thumbInp = mkInput('text', editing?.thumbnail_url || '/assets/images/agent-offer-starter.jpg', '/assets/images/...');
      grid1.append(mkField('Offer Name *', nameInp), mkField('Badge Label', badgeInp), mkField('Thumbnail URL', thumbInp));

      const grid2 = el('div', 'grid grid-cols-2 md:grid-cols-4 gap-3');
      const minAdmInp = mkInput('number', editing?.min_admissions ?? 4, '4');
      const credCostInp = mkInput('number', editing?.credit_cost ?? 0, '0');
      const salaryInp = mkInput('number', editing?.base_salary_pkr ?? 0, '10000');
      const commInp = mkInput('number', editing?.commission_pct ?? 5, '5');
      commInp.step = '0.25';
      grid2.append(mkField('Min Admissions / mo', minAdmInp), mkField('Credit Cost', credCostInp), mkField('Base Salary (PKR)', salaryInp), mkField('Commission %', commInp));

      const taglineInp = mkInput('text', editing?.tagline || '', 'Short catchy subtitle shown on card');
      const descInp = mkTextarea(editing?.description || '', 'Full offer details & eligibility...', 2);

      const flagsRow = el('div', 'flex flex-wrap items-center gap-5');
      const freeChk = mkCheckbox('Free Offer (0 Credits)', editing?.is_free);
      const defChk = mkCheckbox('Default Signup Selection', editing?.is_default);
      const actChk = mkCheckbox('Active (Visible on Signup)', editing ? editing.is_active !== 0 : true);
      freeChk.chk.addEventListener('change', () => {
        if (freeChk.chk.checked) credCostInp.value = '0';
      });
      flagsRow.append(freeChk.wrap, defChk.wrap, actChk.wrap);

      const btnRow = el('div', 'flex flex-wrap items-center gap-2');
      const saveBtn = el('button', 'px-4 py-2 rounded-md bg-light-primary text-white text-[13px] font-semibold hover:bg-light-primary-container', editing ? 'Update Offer' : 'Create Offer');
      saveBtn.type = 'submit';
      btnRow.appendChild(saveBtn);
      if (editing) {
        const cancelBtn = el('button', 'px-3 py-2 rounded-md border border-light-outline-variant bg-white text-[13px] font-semibold', 'Cancel Edit');
        cancelBtn.type = 'button';
        cancelBtn.addEventListener('click', () => { editingOfferId = null; renderTab(); });
        btnRow.appendChild(cancelBtn);
      }

      formCard.append(grid1, grid2, mkField('Tagline', taglineInp), mkField('Description', descInp), flagsRow, btnRow);
      formCard.addEventListener('submit', async (e) => {
        e.preventDefault();
        const payload = {
          name: nameInp.value.trim(),
          badge: badgeInp.value.trim(),
          thumbnail_url: thumbInp.value.trim(),
          tagline: taglineInp.value.trim(),
          description: descInp.value.trim(),
          min_admissions: Number(minAdmInp.value || 0),
          credit_cost: freeChk.chk.checked ? 0 : Number(credCostInp.value || 0),
          base_salary_pkr: Number(salaryInp.value || 0),
          commission_pct: Number(commInp.value || 0),
          is_free: freeChk.chk.checked,
          is_default: defChk.chk.checked,
          is_active: actChk.chk.checked
        };
        if (!payload.name) return showToast('Offer name is required.', 'error');
        try {
          if (editing) await window.TGIApi.adminUpdateTargetPackage(editing.id, payload);
          else await window.TGIApi.adminCreateTargetPackage(payload);
          showToast(editing ? 'Agent offer updated.' : 'New Agent offer created.', 'success');
          editingOfferId = null;
          await loadAll();
        } catch (err) {
          showToast(err.message || 'Could not save Agent offer.', 'error');
        }
      });

      const tableWrap = el('div', 'overflow-x-auto border border-light-outline-variant rounded-lg');
      const table = el('table', 'w-full text-left border-collapse text-[13px]');
      const thead = el('thead', 'bg-light-surface-container-low text-[11px] uppercase tracking-wider text-light-on-surface-variant');
      const hr = el('tr', '');
      for (const h of ['Offer', 'Terms', 'Cost', 'Flags', 'Actions']) {
        hr.appendChild(el('th', 'px-3 py-2.5 font-semibold border-b border-light-outline-variant', h));
      }
      thead.appendChild(hr);
      const tbody = el('tbody', 'divide-y divide-light-outline-variant bg-white');

      for (const p of state.targetPackages) {
        const tr = el('tr', 'hover:bg-light-surface-container-low/40');
        const td1 = el('td', 'px-3 py-2.5');
        const row1 = el('div', 'flex items-center gap-2.5');
        const img = document.createElement('img');
        img.src = safeImg(p.thumbnail_url);
        img.alt = p.name || 'Offer';
        img.className = 'w-12 h-8 rounded object-cover border border-light-outline-variant shrink-0';
        const info = el('div', 'min-w-0');
        info.append(el('div', 'font-semibold text-light-on-surface', p.name), el('div', 'text-[11px] text-light-on-surface-variant truncate max-w-[200px]', p.badge || p.tagline || '—'));
        row1.append(img, info);
        td1.appendChild(row1);

        const td2 = el('td', 'px-3 py-2.5 tabular-nums text-[12px]');
        td2.textContent = `Target: ${p.min_admissions}/mo • Rs. ${Number(p.base_salary_pkr || 0).toLocaleString()} • ${Number(p.commission_pct || 0)}%`;

        const td3 = el('td', 'px-3 py-2.5 font-mono text-[12px] tabular-nums');
        td3.textContent = p.is_free || Number(p.credit_cost || 0) === 0 ? 'FREE (0 Cr)' : `${Number(p.credit_cost).toLocaleString()} Cr`;

        const td4 = el('td', 'px-3 py-2.5');
        const badges = el('div', 'flex flex-wrap gap-1');
        badges.appendChild(el('span', `px-2 py-0.5 rounded-full text-[10px] font-semibold ${p.is_active ? 'bg-success-container text-on-success-container' : 'bg-light-error-container text-light-on-error-container'}`, p.is_active ? 'ACTIVE' : 'HIDDEN'));
        if (p.is_free) badges.appendChild(el('span', 'px-2 py-0.5 rounded-full text-[10px] font-semibold bg-success/15 text-success', 'FREE'));
        if (p.is_default) badges.appendChild(el('span', 'px-2 py-0.5 rounded-full text-[10px] font-semibold bg-light-primary/15 text-light-primary', 'DEFAULT'));
        td4.appendChild(badges);

        const td5 = el('td', 'px-3 py-2.5');
        const acts = el('div', 'flex flex-wrap gap-1.5');
        const editBtn = el('button', 'px-2 py-1 rounded border border-light-outline-variant text-[11px] font-semibold hover:bg-light-surface-container', 'Edit');
        editBtn.type = 'button';
        editBtn.addEventListener('click', () => { editingOfferId = p.id; renderTab(); });

        const dupBtn = el('button', 'px-2 py-1 rounded border border-light-outline-variant text-[11px] font-semibold hover:bg-light-surface-container', 'Duplicate');
        dupBtn.type = 'button';
        dupBtn.addEventListener('click', async () => {
          try {
            await window.TGIApi.adminDuplicateTargetPackage(p.id);
            showToast(`Duplicated "${p.name}".`, 'success');
            await loadAll();
          } catch (err) { showToast(err.message, 'error'); }
        });

        const togBtn = el('button', 'px-2 py-1 rounded border border-light-outline-variant text-[11px] font-semibold hover:bg-light-surface-container', p.is_active ? 'Hide' : 'Show');
        togBtn.type = 'button';
        togBtn.addEventListener('click', async () => {
          try {
            await window.TGIApi.adminUpdateTargetPackage(p.id, { is_active: !p.is_active });
            showToast('Offer visibility updated.', 'success');
            await loadAll();
          } catch (err) { showToast(err.message, 'error'); }
        });

        const armKey = `offer:${p.id}`;
        const delBtn = el('button', `px-2 py-1 rounded text-[11px] font-semibold ${isArmed(armKey) ? 'bg-light-error text-white' : 'border border-light-error/40 text-light-error hover:bg-light-error-container'}`, isArmed(armKey) ? 'Confirm Delete' : 'Delete');
        delBtn.type = 'button';
        delBtn.addEventListener('click', async () => {
          if (!isArmed(armKey)) return armDelete(armKey);
          try {
            await window.TGIApi.adminDeleteTargetPackage(p.id);
            clearArm();
            showToast(`Deleted "${p.name}".`, 'success');
            await loadAll();
          } catch (err) { showToast(err.message, 'error'); }
        });

        acts.append(editBtn, dupBtn, togBtn, delBtn);
        td5.appendChild(acts);
        tr.append(td1, td2, td3, td4, td5);
        tbody.appendChild(tr);
      }
      if (!state.targetPackages.length) {
        const er = el('tr', '');
        const ed = el('td', 'px-4 py-6 text-center text-light-on-surface-variant', 'No Agent offers created yet.');
        ed.colSpan = 5;
        er.appendChild(ed);
        tbody.appendChild(er);
      }
      table.append(thead, tbody);
      tableWrap.appendChild(table);
      contentArea.append(formCard, tableWrap);
    }

    // ─── TAB 2: GIVE OFFER TO ANY USER ───────────────────────────────────────
    function renderGrantTab() {
      const form = el('form', 'p-4 rounded-lg border border-light-outline-variant bg-light-surface-container-low/60 flex flex-col gap-3');
      form.appendChild(el('div', 'font-title text-[15px] font-semibold text-light-on-surface', 'Give Custom Offer, Bonus Credits, or Terms to Any Student / Agent'));

      const userSel = document.createElement('select');
      userSel.className = 'w-full px-3 py-2 rounded-md border border-light-outline-variant bg-white text-[13px] text-light-on-surface';
      const opt0 = el('option', '', '— Select Student or Agent —');
      opt0.value = '';
      userSel.appendChild(opt0);
      const eligible = state.users.filter((u) => u.role === 'STUDENT' || u.role === 'AGENT');
      for (const u of eligible) {
        const o = el('option', '', `[${u.role}] ${u.full_name} (${u.static_id || u.email}) — ${Number(u.credit_balance || 0)} Cr`);
        o.value = String(u.id);
        userSel.appendChild(o);
      }

      const titleInp = mkInput('text', 'Special Bonus Offer from Admin', 'Offer headline');
      const creditInp = mkInput('number', '0', '+100 or -50');
      const msgInp = mkTextarea('', 'Explain this special offer or reward to the user...', 2);

      const agentTermsGrid = el('div', 'grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 rounded-md bg-white border border-light-outline-variant');
      const cCommInp = mkInput('number', '', 'Optional custom % (Agents)');
      cCommInp.step = '0.25';
      const cTgtInp = mkInput('number', '', 'Optional monthly target');
      const cSalInp = mkInput('number', '', 'Optional base salary PKR');
      agentTermsGrid.append(
        mkField('Agent Custom Commission %', cCommInp),
        mkField('Agent Custom Monthly Target', cTgtInp),
        mkField('Agent Custom Base Salary (PKR)', cSalInp)
      );

      const submitBtn = el('button', 'self-start px-5 py-2.5 rounded-md bg-light-primary text-white text-[13px] font-semibold hover:bg-light-primary-container', 'Grant Offer & Notify User');
      submitBtn.type = 'submit';

      form.append(
        mkField('Target User (Student or Agent) *', userSel),
        el('div', 'grid grid-cols-1 sm:grid-cols-2 gap-3'),
        mkField('Offer Message / Note', msgInp),
        agentTermsGrid,
        submitBtn
      );
      form.children[2].append(mkField('Offer Title *', titleInp), mkField('Credit Grant / Adjustment (+/-)', creditInp));

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!userSel.value) return showToast('Please select a Student or Agent account.', 'error');
        const payload = {
          user_id: Number(userSel.value),
          offer_title: titleInp.value.trim() || 'Special Offer from Admin',
          credit_delta: Number(creditInp.value || 0),
          offer_message: msgInp.value.trim()
        };
        if (cCommInp.value.trim() !== '') payload.custom_commission_pct = Number(cCommInp.value);
        if (cTgtInp.value.trim() !== '') payload.custom_monthly_target = Number(cTgtInp.value);
        if (cSalInp.value.trim() !== '') payload.custom_base_salary_pkr = Number(cSalInp.value);
        try {
          const res = await window.TGIApi.adminGrantOffer(payload);
          showToast(res.message || 'Offer granted successfully.', 'success');
          creditInp.value = '0';
          msgInp.value = '';
          await loadAll();
        } catch (err) {
          showToast(err.message || 'Could not grant offer.', 'error');
        }
      });

      contentArea.appendChild(form);
    }

    // ─── TAB 3: POLICIES & ANNOUNCEMENTS CRUD ────────────────────────────────
    function renderPoliciesTab() {
      const pol = state.policies || {};
      const polForm = el('form', 'p-4 rounded-lg border border-light-outline-variant bg-light-surface-container-low/60 flex flex-col gap-3');
      polForm.appendChild(el('div', 'font-title text-[15px] font-semibold text-light-on-surface', 'Registration & Same-Identity Credit Policies'));

      const chkFree = mkCheckbox('Default option for Agents is FREE (1st Account)', pol.agent_default_signup_free !== false);
      const chkAllow2nd = mkCheckbox('Allow 2nd+ account with same CNIC / Bay-Form (paid via Credits)', pol.allow_same_identity_second_account !== false);
      const chkRow = el('div', 'flex flex-col sm:flex-row flex-wrap gap-4');
      chkRow.append(chkFree.wrap, chkAllow2nd.wrap);

      const grid = el('div', 'grid grid-cols-2 md:grid-cols-5 gap-3');
      const agt2ndInp = mkInput('number', pol.agent_second_account_credit_fee ?? 100);
      const stu2ndInp = mkInput('number', pol.student_second_account_credit_fee ?? 0);
      const rateInp = mkInput('number', pol.credit_rate_pkr ?? 10);
      const stuMinW = mkInput('number', pol.min_withdrawal_credits ?? 300);
      const agtMinW = mkInput('number', pol.agent_min_withdrawal_credits ?? 500);
      grid.append(
        mkField('Agent 2nd Acct (Credits)', agt2ndInp),
        mkField('Student 2nd Acct (Credits)', stu2ndInp),
        mkField('PKR per 1 Credit', rateInp),
        mkField('Student Min Withdraw (Cr)', stuMinW),
        mkField('Agent Min Withdraw (Cr)', agtMinW)
      );

      const savePolBtn = el('button', 'self-start px-5 py-2 rounded-md bg-light-primary text-white text-[13px] font-semibold hover:bg-light-primary-container', 'Save Policies Live');
      savePolBtn.type = 'submit';
      polForm.append(chkRow, grid, savePolBtn);
      polForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await window.TGIApi.adminUpdatePolicies({
            agent_default_signup_free: chkFree.chk.checked,
            allow_same_identity_second_account: chkAllow2nd.chk.checked,
            agent_second_account_credit_fee: Number(agt2ndInp.value || 0),
            student_second_account_credit_fee: Number(stu2ndInp.value || 0),
            credit_rate_pkr: Number(rateInp.value || 10),
            min_withdrawal_credits: Number(stuMinW.value || 0),
            agent_min_withdrawal_credits: Number(agtMinW.value || 0)
          });
          showToast('Institute policies updated and live immediately.', 'success');
          await loadAll();
        } catch (err) {
          showToast(err.message || 'Could not save policies.', 'error');
        }
      });

      // Announcements / Policy Notices CRUD
      const editingPol = editingPolicyId ? state.announcements.find((a) => Number(a.id) === Number(editingPolicyId)) : null;
      const annForm = el('form', 'p-4 rounded-lg border border-light-outline-variant bg-white flex flex-col gap-3');
      annForm.appendChild(el('div', 'font-title text-[15px] font-semibold text-light-on-surface', editingPol ? `Edit Published Notice: ${editingPol.title}` : 'Publish New Policy, Offer, News or Notice'));

      const row1 = el('div', 'grid grid-cols-1 md:grid-cols-3 gap-3');
      const catSel = document.createElement('select');
      catSel.className = 'w-full px-3 py-2 rounded-md border border-light-outline-variant bg-white text-[13px]';
      for (const c of ['POLICY', 'OFFER', 'NOTICE', 'NEWS']) {
        const o = el('option', '', c);
        o.value = c;
        if ((editingPol?.category || 'POLICY') === c) o.selected = true;
        catSel.appendChild(o);
      }
      const audSel = document.createElement('select');
      audSel.className = 'w-full px-3 py-2 rounded-md border border-light-outline-variant bg-white text-[13px]';
      for (const a of ['ALL', 'STUDENT', 'AGENT']) {
        const o = el('option', '', a === 'ALL' ? 'Everyone (Student & Agent)' : a);
        o.value = a;
        if ((editingPol?.audience || 'ALL') === a) o.selected = true;
        audSel.appendChild(o);
      }
      const annTitle = mkInput('text', editingPol?.title || '', 'e.g. Updated 2nd Account Credit Policy');
      row1.append(mkField('Category', catSel), mkField('Audience', audSel), mkField('Headline *', annTitle));
      const annBody = mkTextarea(editingPol?.body || '', 'Write clear policy or offer details...', 2);

      const annBtns = el('div', 'flex gap-2');
      const pubBtn = el('button', 'px-4 py-2 rounded-md bg-light-secondary text-white text-[13px] font-semibold', editingPol ? 'Update Notice' : 'Publish Live');
      pubBtn.type = 'submit';
      annBtns.appendChild(pubBtn);
      if (editingPol) {
        const cBtn = el('button', 'px-3 py-2 rounded-md border border-light-outline-variant text-[13px] font-semibold', 'Cancel');
        cBtn.type = 'button';
        cBtn.addEventListener('click', () => { editingPolicyId = null; renderTab(); });
        annBtns.appendChild(cBtn);
      }
      annForm.append(row1, mkField('Message Body *', annBody), annBtns);
      annForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const payload = { category: catSel.value, audience: audSel.value, title: annTitle.value.trim(), body: annBody.value.trim() };
        if (!payload.title || !payload.body) return showToast('Title and body are required.', 'error');
        try {
          if (editingPol) await window.TGIApi.adminUpdateAnnouncement(editingPol.id, payload);
          else await window.TGIApi.adminCreateUpdate(payload);
          showToast(editingPol ? 'Notice updated.' : 'Notice published.', 'success');
          editingPolicyId = null;
          await loadAll();
        } catch (err) { showToast(err.message, 'error'); }
      });

      const listWrap = el('div', 'flex flex-col gap-2');
      for (const a of state.announcements) {
        const card = el('div', 'p-3 rounded-lg border border-light-outline-variant bg-white flex flex-wrap items-start justify-between gap-3');
        const info = el('div', 'flex-1 min-w-[200px]');
        const top = el('div', 'flex flex-wrap items-center gap-1.5 mb-1');
        top.append(
          el('span', 'px-2 py-0.5 rounded-full bg-light-primary/10 text-light-primary text-[10px] font-semibold', a.category),
          el('span', 'px-2 py-0.5 rounded-full bg-light-surface-container text-light-on-surface text-[10px] font-semibold', a.audience),
          el('span', `px-2 py-0.5 rounded-full text-[10px] font-semibold ${a.is_active ? 'bg-success-container text-on-success-container' : 'bg-light-error-container text-light-on-error-container'}`, a.is_active ? 'ACTIVE' : 'HIDDEN')
        );
        info.append(top, el('div', 'font-semibold text-[13px] text-light-on-surface', a.title), el('div', 'text-[12px] text-light-on-surface-variant', a.body));

        const acts = el('div', 'flex items-center gap-1.5');
        const eBtn = el('button', 'px-2 py-1 rounded border border-light-outline-variant text-[11px] font-semibold', 'Edit');
        eBtn.type = 'button';
        eBtn.addEventListener('click', () => { editingPolicyId = a.id; renderTab(); });
        const tBtn = el('button', 'px-2 py-1 rounded border border-light-outline-variant text-[11px] font-semibold', a.is_active ? 'Hide' : 'Show');
        tBtn.type = 'button';
        tBtn.addEventListener('click', async () => {
          try {
            await window.TGIApi.adminUpdateAnnouncement(a.id, { is_active: !a.is_active });
            await loadAll();
          } catch (err) { showToast(err.message, 'error'); }
        });
        const ak = `ann:${a.id}`;
        const dBtn = el('button', `px-2 py-1 rounded text-[11px] font-semibold ${isArmed(ak) ? 'bg-light-error text-white' : 'border border-light-error/40 text-light-error'}`, isArmed(ak) ? 'Confirm' : 'Delete');
        dBtn.type = 'button';
        dBtn.addEventListener('click', async () => {
          if (!isArmed(ak)) return armDelete(ak);
          try {
            await window.TGIApi.adminDeleteUpdate(a.id);
            clearArm();
            showToast('Notice deleted.', 'success');
            await loadAll();
          } catch (err) { showToast(err.message, 'error'); }
        });
        acts.append(eBtn, tBtn, dBtn);
        card.append(info, acts);
        listWrap.appendChild(card);
      }

      contentArea.append(polForm, annForm, listWrap);
    }

    // ─── TAB 4: STUDENT & AGENT DASHBOARD TABS CRUD ──────────────────────────
    function renderTabsCrud() {
      const nav = state.siteConfig?.portal_navigation || { student_tabs: [], agent_tabs: [] };
      const stuTabs = (nav.student_tabs || []).map((t) => ({ ...t }));
      const agtTabs = (nav.agent_tabs || []).map((t) => ({ ...t }));

      async function savePortalNav(nextStu, nextAgt) {
        try {
          await window.TGIApi.adminUpdateSiteConfig({
            portal_navigation: { student_tabs: nextStu, agent_tabs: nextAgt }
          });
          showToast('Dashboard tabs saved live.', 'success');
          await loadAll();
        } catch (err) {
          showToast(err.message || 'Could not update dashboard tabs.', 'error');
        }
      }

      function buildRoleSection(roleLabel, list, isStudent) {
        const box = el('div', 'p-4 rounded-lg border border-light-outline-variant bg-white flex flex-col gap-3');
        box.appendChild(el('div', 'font-title text-[15px] font-semibold text-light-on-surface', `${roleLabel} Dashboard Tabs`));

        const rows = el('div', 'flex flex-col gap-2');
        list.forEach((tab, idx) => {
          const row = el('div', 'flex flex-wrap items-center gap-2 p-2.5 rounded-md border border-light-outline-variant bg-light-surface-container-low/50');
          const keyBadge = el('span', 'font-mono text-[11px] px-2 py-0.5 rounded bg-white border border-light-outline-variant text-light-on-surface-variant', tab.key);
          const lblEn = mkInput('text', tab.label, 'English label', 'max-w-[170px] py-1');
          const lblUr = mkInput('text', tab.label_ur || '', 'Urdu label', 'max-w-[160px] py-1');
          const urlInp = tab.custom ? mkInput('text', tab.url || '', 'Target URL', 'max-w-[190px] py-1') : null;
          const enChk = mkCheckbox('Visible', tab.enabled !== false);

          lblEn.addEventListener('change', () => { tab.label = lblEn.value.trim() || tab.label; });
          lblUr.addEventListener('change', () => { tab.label_ur = lblUr.value.trim(); });
          if (urlInp) urlInp.addEventListener('change', () => { tab.url = urlInp.value.trim(); });
          enChk.chk.addEventListener('change', () => { tab.enabled = enChk.chk.checked; });

          const upBtn = el('button', 'px-2 py-1 rounded border border-light-outline-variant bg-white text-[11px] font-semibold', '↑');
          upBtn.type = 'button';
          upBtn.disabled = idx === 0;
          upBtn.addEventListener('click', () => {
            if (idx === 0) return;
            const [m] = list.splice(idx, 1);
            list.splice(idx - 1, 0, m);
            savePortalNav(isStudent ? list : stuTabs, isStudent ? agtTabs : list);
          });

          const dnBtn = el('button', 'px-2 py-1 rounded border border-light-outline-variant bg-white text-[11px] font-semibold', '↓');
          dnBtn.type = 'button';
          dnBtn.disabled = idx === list.length - 1;
          dnBtn.addEventListener('click', () => {
            if (idx === list.length - 1) return;
            const [m] = list.splice(idx, 1);
            list.splice(idx + 1, 0, m);
            savePortalNav(isStudent ? list : stuTabs, isStudent ? agtTabs : list);
          });

          row.append(keyBadge, lblEn, lblUr);
          if (urlInp) row.appendChild(urlInp);
          row.append(enChk.wrap, upBtn, dnBtn);

          if (tab.custom) {
            const delBtn = el('button', 'px-2 py-1 rounded border border-light-error/40 text-light-error text-[11px] font-semibold', 'Remove');
            delBtn.type = 'button';
            delBtn.addEventListener('click', () => {
              list.splice(idx, 1);
              savePortalNav(isStudent ? list : stuTabs, isStudent ? agtTabs : list);
            });
            row.appendChild(delBtn);
          }
          rows.appendChild(row);
        });

        const addRow = el('div', 'grid grid-cols-1 sm:grid-cols-4 gap-2 pt-2 border-t border-light-outline-variant');
        const newKey = mkInput('text', '', 'tab_key (e.g. offers_hub)');
        const newLbl = mkInput('text', '', 'English Label');
        const newUrl = mkInput('text', '', 'Optional URL (../apply-credits/...)');
        const addBtn = el('button', 'px-3 py-2 rounded-md bg-light-secondary text-white text-[12px] font-semibold', '+ Add Tab');
        addBtn.type = 'button';
        addBtn.addEventListener('click', () => {
          const k = newKey.value.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
          if (!k || !newLbl.value.trim()) return showToast('Tab key and label are required.', 'error');
          list.push({ key: k, label: newLbl.value.trim(), label_ur: '', enabled: true, custom: true, url: newUrl.value.trim(), icon: 'extension' });
          savePortalNav(isStudent ? list : stuTabs, isStudent ? agtTabs : list);
        });
        addRow.append(newKey, newLbl, newUrl, addBtn);

        const saveBtn = el('button', 'self-start px-4 py-2 rounded-md bg-light-primary text-white text-[12px] font-semibold', `Save ${roleLabel} Tabs`);
        saveBtn.type = 'button';
        saveBtn.addEventListener('click', () => savePortalNav(isStudent ? list : stuTabs, isStudent ? agtTabs : list));

        box.append(rows, addRow, saveBtn);
        return box;
      }

      contentArea.append(
        buildRoleSection('Student', stuTabs, true),
        buildRoleSection('Agent', agtTabs, false)
      );
    }

    function renderTab() {
      contentArea.textContent = '';
      if (activeTab === 'offers') renderOffersTab();
      else if (activeTab === 'grant') renderGrantTab();
      else if (activeTab === 'policies') renderPoliciesTab();
      else renderTabsCrud();
    }

    refreshBtn.addEventListener('click', loadAll);
    hostPanel.insertBefore(root, hostPanel.firstChild);
    renderTabButtons();
    loadAll();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => waitForHost(initOffersPoliciesCenter));
  } else {
    waitForHost(initOffersPoliciesCenter);
  }
})();
