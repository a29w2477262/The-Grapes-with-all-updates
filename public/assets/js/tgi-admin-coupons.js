/* The Grapes Institute — WooCommerce-Style Coupon & Promo Code Listing Manager (Admin) */
(() => {
  'use strict';

  function waitForPanel(cb, retries = 80) {
    const panel = document.getElementById('admin-panel-promotions_coupons');
    if (panel && window.TGIAdminControl && window.TGIApi) return cb(panel, window.TGIAdminControl);
    if (retries <= 0) return;
    setTimeout(() => waitForPanel(cb, retries - 1), 100);
  }

  const TYPE_LABELS = {
    COURSE_DISCOUNT: 'Course Discount',
    SERVICE_DISCOUNT: 'Service Discount',
    REGISTRATION_OFFER: 'Registration Offer',
    AGENT_BONUS: 'Agent Bonus'
  };

  const ROLE_LABELS = {
    ALL: 'All Roles',
    STUDENT: 'Students',
    AGENT: 'Agents Only',
    PUBLIC: 'Public'
  };

  function getCouponStatus(p, nowMs = Date.now()) {
    if (p.is_archived) return 'ARCHIVED';
    if (!p.is_active) return 'PAUSED';
    if (p.starts_at && Date.parse(p.starts_at) > nowMs) return 'SCHEDULED';
    if (p.ends_at && Date.parse(p.ends_at) < nowMs) return 'EXPIRED';
    if (p.usage_limit && Number(p.used_count || 0) >= Number(p.usage_limit)) return 'EXHAUSTED';
    return 'ACTIVE';
  }

  function statusStyle(st) {
    if (st === 'ACTIVE') return 'bg-success-container text-on-success-container';
    if (st === 'SCHEDULED') return 'bg-light-secondary/15 text-light-secondary';
    if (st === 'EXPIRED' || st === 'EXHAUSTED') return 'bg-light-error-container text-light-on-error-container';
    if (st === 'ARCHIVED') return 'bg-warning-container text-on-warning-container';
    return 'bg-light-surface-container-low border border-light-outline-variant text-light-on-surface-variant';
  }

  function fmtDateShort(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  function toDatetimeLocal(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function randomCouponCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let s = 'TGI-';
    const arr = new Uint32Array(6);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(arr);
    else for (let i = 0; i < 6; i++) arr[i] = Math.floor(Math.random() * 1e9);
    for (let i = 0; i < 6; i++) s += chars[arr[i] % chars.length];
    return s;
  }

  function initCouponsCenter(panel, ctrl) {
    const { el, showToast } = ctrl;
    if (document.getElementById('tgiWooCouponsRoot')) return;

    let coupons = [];
    let coursesList = [];
    let statusTab = 'ALL';
    let typeFilter = 'ALL';
    let roleFilter = 'ALL';
    let kindFilter = 'ALL';
    let sortMode = 'NEWEST';
    let searchQuery = '';
    const selectedIds = new Set();
    let quickEditId = null;
    let confirmDeleteId = null;
    let isLoading = false;

    panel.textContent = '';

    const root = el('div', 'flex flex-col gap-4');
    root.id = 'tgiWooCouponsRoot';
    panel.appendChild(root);

    // ── Header ──────────────────────────────────────────────────────────────
    const header = el('div', 'bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-4 sm:p-5 flex flex-wrap items-start justify-between gap-3');
    const hText = el('div', 'flex flex-col gap-0.5');
    hText.append(
      el('h2', 'font-title text-title-lg text-light-on-surface', 'Coupons & Promo Codes'),
      el('p', 'text-[12px] text-light-on-surface-variant', 'Full WooCommerce-style coupon listing, eligibility controls, course restrictions, usage caps, bulk actions, live calculator, and CSV/JSON export.')
    );
    const hBtns = el('div', 'flex flex-wrap items-center gap-2');
    const addBtn = el('button', 'px-3.5 py-2 rounded bg-light-primary text-light-on-primary font-label text-[12px] font-semibold hover:opacity-95 whitespace-nowrap', '+ Add New Coupon');
    addBtn.type = 'button';
    addBtn.id = 'wooAddCouponBtn';
    const expCsv = el('a', 'px-3 py-2 rounded border border-light-outline-variant bg-white text-light-on-surface font-label text-[12px] font-semibold hover:bg-light-surface-container-low whitespace-nowrap', 'Export CSV');
    expCsv.href = '/api/v1/admin/promotions/export?format=csv';
    expCsv.setAttribute('download', '');
    const expJson = el('a', 'px-3 py-2 rounded border border-light-outline-variant bg-white text-light-on-surface font-label text-[12px] font-semibold hover:bg-light-surface-container-low whitespace-nowrap', 'Export JSON');
    expJson.href = '/api/v1/admin/promotions/export?format=json';
    expJson.setAttribute('download', '');
    const refreshBtn = el('button', 'px-3 py-2 rounded border border-light-outline-variant bg-white text-light-on-surface font-label text-[12px] font-semibold hover:bg-light-surface-container-low whitespace-nowrap', 'Refresh');
    refreshBtn.type = 'button';
    refreshBtn.addEventListener('click', () => loadData());
    hBtns.append(addBtn, expCsv, expJson, refreshBtn);
    header.append(hText, hBtns);
    root.appendChild(header);

    // ── KPI Row ─────────────────────────────────────────────────────────────
    const kpiRow = el('div', 'grid grid-cols-2 sm:grid-cols-5 gap-3');
    const kpiRefs = {};
    [
      ['total', 'Total Coupons'],
      ['active', 'Active Now'],
      ['paused', 'Paused / Scheduled'],
      ['ended', 'Expired / Exhausted'],
      ['used', 'Total Redemptions']
    ].forEach(([k, label]) => {
      const box = el('div', 'p-3.5 rounded-md bg-light-surface-container-lowest border border-light-outline-variant flex flex-col gap-0.5');
      const v = el('div', 'font-headline text-title-lg font-bold text-light-on-surface tabular-nums', '0');
      box.append(el('span', 'text-[11px] font-label text-light-on-surface-variant', label), v);
      kpiRefs[k] = v;
      kpiRow.appendChild(box);
    });
    root.appendChild(kpiRow);

    // ── Main Listing Card ───────────────────────────────────────────────────
    const listCard = el('div', 'bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-4 sm:p-5 flex flex-col gap-3.5');

    // Status tabs
    const tabsRow = el('div', 'flex flex-wrap items-center gap-3 border-b border-light-outline-variant pb-2 text-[12px]');
    const tabRefs = {};
    [
      ['ALL', 'All'],
      ['ACTIVE', 'Active'],
      ['PAUSED', 'Paused'],
      ['SCHEDULED', 'Scheduled'],
      ['EXPIRED', 'Expired'],
      ['EXHAUSTED', 'Exhausted'],
      ['ARCHIVED', 'Archived']
    ].forEach(([k, label]) => {
      const b = el('button', 'inline-flex items-center gap-1 pb-1 font-label cursor-pointer', '');
      b.type = 'button';
      const cnt = el('span', 'text-[11px] tabular-nums opacity-75', '(0)');
      b.append(el('span', '', label), cnt);
      b.addEventListener('click', () => {
        statusTab = k;
        selectedIds.clear();
        renderTable();
      });
      tabRefs[k] = { btn: b, cnt };
      tabsRow.appendChild(b);
    });
    listCard.appendChild(tabsRow);

    // Toolbar
    const toolbar = el('div', 'flex flex-wrap items-center justify-between gap-2.5');
    const leftTools = el('div', 'flex flex-wrap items-center gap-2');

    const bulkSel = el('select', 'px-2.5 py-1.5 rounded border border-light-outline-variant bg-white text-[12px]');
    bulkSel.id = 'wooCouponBulkSelect';
    [
      ['', 'Bulk Actions'],
      ['ACTIVATE', 'Activate Selected'],
      ['PAUSE', 'Pause Selected'],
      ['ARCHIVE', 'Move to Archive'],
      ['RESTORE', 'Restore from Archive'],
      ['RESET_USAGE', 'Reset Usage Count'],
      ['DELETE', 'Delete Permanently']
    ].forEach(([v, t]) => {
      const o = document.createElement('option');
      o.value = v; o.textContent = t;
      bulkSel.appendChild(o);
    });
    const bulkBtn = el('button', 'px-3 py-1.5 rounded border border-light-primary text-light-primary bg-white font-label text-[12px] font-semibold hover:bg-light-primary hover:text-white transition-colors', 'Apply');
    bulkBtn.type = 'button';

    const typeSel = el('select', 'px-2.5 py-1.5 rounded border border-light-outline-variant bg-white text-[12px]');
    [['ALL', 'All Types'], ['COURSE_DISCOUNT', 'Course Discount'], ['SERVICE_DISCOUNT', 'Service Discount'], ['REGISTRATION_OFFER', 'Registration Offer'], ['AGENT_BONUS', 'Agent Bonus']].forEach(([v, t]) => {
      const o = document.createElement('option'); o.value = v; o.textContent = t; typeSel.appendChild(o);
    });
    typeSel.addEventListener('change', () => { typeFilter = typeSel.value; renderTable(); });

    const roleSel = el('select', 'px-2.5 py-1.5 rounded border border-light-outline-variant bg-white text-[12px]');
    [['ALL', 'All Roles'], ['STUDENT', 'Students'], ['AGENT', 'Agents Only'], ['PUBLIC', 'Public']].forEach(([v, t]) => {
      const o = document.createElement('option'); o.value = v; o.textContent = t; roleSel.appendChild(o);
    });
    roleSel.addEventListener('change', () => { roleFilter = roleSel.value; renderTable(); });

    const kindSel = el('select', 'px-2.5 py-1.5 rounded border border-light-outline-variant bg-white text-[12px]');
    [['ALL', 'All Discounts'], ['PERCENT', 'Percentage (%)'], ['FIXED_PKR', 'Fixed PKR']].forEach(([v, t]) => {
      const o = document.createElement('option'); o.value = v; o.textContent = t; kindSel.appendChild(o);
    });
    kindSel.addEventListener('change', () => { kindFilter = kindSel.value; renderTable(); });

    const sortSel = el('select', 'px-2.5 py-1.5 rounded border border-light-outline-variant bg-white text-[12px]');
    [['NEWEST', 'Sort: Newest'], ['CODE_ASC', 'Sort: Code A–Z'], ['USED_DESC', 'Sort: Most Used'], ['EXPIRING', 'Sort: Expiring Soon'], ['DISC_DESC', 'Sort: Highest Value']].forEach(([v, t]) => {
      const o = document.createElement('option'); o.value = v; o.textContent = t; sortSel.appendChild(o);
    });
    sortSel.addEventListener('change', () => { sortMode = sortSel.value; renderTable(); });

    leftTools.append(bulkSel, bulkBtn, typeSel, roleSel, kindSel, sortSel);

    const searchInp = el('input', 'px-3 py-1.5 rounded border border-light-outline-variant bg-white text-[12px] w-[220px]');
    searchInp.type = 'search';
    searchInp.id = 'wooCouponSearchInput';
    searchInp.placeholder = 'Search code, title, banner...';
    searchInp.addEventListener('input', () => { searchQuery = searchInp.value.trim().toLowerCase(); renderTable(); });

    toolbar.append(leftTools, searchInp);
    listCard.appendChild(toolbar);

    // Inline bulk delete confirm bar
    const bulkConfirmBar = el('div', 'hidden px-3.5 py-2.5 rounded border border-light-error bg-light-error-container text-light-on-error-container flex flex-wrap items-center justify-between gap-2 text-[12px]');
    const bulkConfirmMsg = el('span', 'font-semibold', '');
    const bulkConfirmBtns = el('div', 'flex items-center gap-2');
    const bulkYes = el('button', 'px-3 py-1 rounded bg-light-error text-white font-label text-[11px] font-semibold', 'Yes, Delete Selected');
    bulkYes.type = 'button';
    const bulkNo = el('button', 'px-2.5 py-1 rounded border border-light-outline-variant bg-white text-light-on-surface font-label text-[11px]', 'Cancel');
    bulkNo.type = 'button';
    bulkConfirmBtns.append(bulkYes, bulkNo);
    bulkConfirmBar.append(bulkConfirmMsg, bulkConfirmBtns);
    listCard.appendChild(bulkConfirmBar);

    // Table
    const tblWrap = el('div', 'overflow-x-auto border border-light-outline-variant rounded-md');
    const table = el('table', 'w-full text-left border-collapse text-[12px]');
    table.id = 'wooCouponsTable';
    const thead = el('thead', 'bg-light-surface-container-low border-b border-light-outline-variant text-light-on-surface-variant');
    const hr = document.createElement('tr');
    const masterChk = document.createElement('input');
    masterChk.type = 'checkbox';
    masterChk.className = 'rounded';
    const chkTh = el('th', 'px-3 py-2.5 w-9');
    chkTh.appendChild(masterChk);
    hr.appendChild(chkTh);
    ['Code & Actions', 'Discount', 'Type & Scope', 'Role', 'Usage / Limits', 'Schedule', 'Status'].forEach((h) => {
      hr.appendChild(el('th', 'px-3 py-2.5 whitespace-nowrap font-label text-[11px] uppercase', h));
    });
    thead.appendChild(hr);
    const tbody = el('tbody', 'divide-y divide-light-outline-variant bg-white');
    tbody.id = 'wooCouponsTbody';
    table.append(thead, tbody);
    tblWrap.appendChild(table);
    listCard.appendChild(tblWrap);

    const footer = el('div', 'flex flex-wrap items-center justify-between gap-2 text-[12px] text-light-on-surface-variant');
    const countSpan = el('span', 'tabular-nums', '');
    const selSpan = el('span', 'tabular-nums font-medium', '');
    footer.append(countSpan, selSpan);
    listCard.appendChild(footer);
    root.appendChild(listCard);

    // ── Live Server Coupon Calculator ───────────────────────────────────────
    const calcCard = el('div', 'bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-4 flex flex-col gap-3');
    calcCard.appendChild(el('h3', 'font-title text-title-md text-light-on-surface', 'Live Server Coupon Tester'));
    const calcRow = el('div', 'grid grid-cols-1 sm:grid-cols-5 gap-2.5 items-end');
    const mkLbl = (lbl, node) => {
      const l = el('label', 'flex flex-col gap-1 text-[11px] font-label text-light-on-surface-variant');
      l.append(document.createTextNode(lbl), node);
      return l;
    };
    const tcCode = el('input', 'px-2.5 py-1.5 rounded border border-light-outline-variant bg-white font-mono text-[12px] uppercase');
    tcCode.placeholder = 'GRAPES10';
    const tcAmt = el('input', 'px-2.5 py-1.5 rounded border border-light-outline-variant bg-white text-[12px] tabular-nums');
    tcAmt.type = 'number'; tcAmt.min = '0'; tcAmt.value = '15000';
    const tcRole = el('select', 'px-2.5 py-1.5 rounded border border-light-outline-variant bg-white text-[12px]');
    [['STUDENT', 'As Student'], ['AGENT', 'As Agent'], ['PUBLIC', 'As Public']].forEach(([v, t]) => {
      const o = document.createElement('option'); o.value = v; o.textContent = t; tcRole.appendChild(o);
    });
    const tcCourse = el('select', 'px-2.5 py-1.5 rounded border border-light-outline-variant bg-white text-[12px]');
    const tcBtn = el('button', 'px-3.5 py-2 rounded bg-light-secondary text-white font-label text-[12px] font-semibold', 'Test Calculation');
    tcBtn.type = 'button';
    const tcOut = el('div', 'text-[12px] font-medium hidden p-2.5 rounded');
    tcBtn.addEventListener('click', async () => {
      try {
        const res = await window.TGIApi.evaluatePromo({
          promo_code: tcCode.value.trim().toUpperCase(),
          amount_pkr: Number(tcAmt.value || 0),
          role: tcRole.value,
          course_id: tcCourse.value ? Number(tcCourse.value) : undefined
        });
        tcOut.className = 'text-[12px] font-semibold p-2.5 rounded bg-success-container text-on-success-container';
        tcOut.textContent = `${res.message} — Original: Rs. ${Number(res.data.original_pkr || 0).toLocaleString()} → Net Payable: Rs. ${Number(res.data.net_payable_pkr || 0).toLocaleString()}`;
      } catch (err) {
        tcOut.className = 'text-[12px] font-semibold p-2.5 rounded bg-light-error-container text-light-on-error-container';
        tcOut.textContent = err.message || 'Coupon invalid.';
      }
    });
    calcRow.append(mkLbl('Coupon Code', tcCode), mkLbl('Fee Amount (PKR)', tcAmt), mkLbl('Simulate Role', tcRole), mkLbl('Course (Optional)', tcCourse), tcBtn);
    calcCard.append(calcRow, tcOut);
    root.appendChild(calcCard);

    // ── Create / Edit Modal ─────────────────────────────────────────────────
    function openCouponModal(existing = null) {
      const overlay = el('div', 'fixed inset-0 z-[120] bg-light-on-surface/50 flex items-center justify-center p-3 sm:p-5 overflow-y-auto');
      const dialog = el('div', 'bg-white border border-light-outline-variant rounded-lg shadow-2xl w-full max-w-3xl max-h-[92vh] overflow-y-auto flex flex-col');

      const mHead = el('div', 'px-5 py-3.5 border-b border-light-outline-variant flex items-center justify-between gap-3 sticky top-0 bg-white z-10');
      mHead.appendChild(el('h3', 'font-title text-title-md text-light-on-surface', existing ? `Edit Coupon — ${existing.promo_code}` : 'Create New Coupon / Promo Code'));
      const closeBtn = el('button', 'px-2.5 py-1 rounded border border-light-outline-variant text-[12px] font-label', 'Close');
      closeBtn.type = 'button';
      closeBtn.addEventListener('click', () => overlay.remove());
      mHead.appendChild(closeBtn);

      const form = el('form', 'p-5 flex flex-col gap-4');
      const fErr = el('div', 'hidden p-2.5 rounded bg-light-error-container text-light-on-error-container text-[12px] font-medium');

      const g1 = el('div', 'grid grid-cols-1 sm:grid-cols-3 gap-3');
      const codeWrap = el('div', 'flex gap-1.5');
      const fCode = el('input', 'flex-1 min-w-0 px-2.5 py-2 rounded border border-light-outline-variant font-mono text-[12px] uppercase');
      fCode.required = true;
      fCode.placeholder = 'GRAPES20';
      fCode.value = existing?.promo_code || '';
      const genBtn = el('button', 'px-2.5 py-2 rounded border border-light-outline-variant bg-light-surface-container-low text-[11px] font-label font-semibold shrink-0', 'Generate');
      genBtn.type = 'button';
      genBtn.addEventListener('click', () => { fCode.value = randomCouponCode(); });
      codeWrap.append(fCode, genBtn);

      const fTitle = el('input', 'px-2.5 py-2 rounded border border-light-outline-variant text-[12px]');
      fTitle.required = true; fTitle.placeholder = 'Summer Scholarship 20%'; fTitle.value = existing?.title || '';
      const fTitleUr = el('input', 'px-2.5 py-2 rounded border border-light-outline-variant text-[12px]');
      fTitleUr.dir = 'rtl'; fTitleUr.placeholder = 'اردو عنوان'; fTitleUr.value = existing?.title_ur || '';
      g1.append(mkLbl('Coupon Code *', codeWrap), mkLbl('Title (EN) *', fTitle), mkLbl('Title (UR Optional)', fTitleUr));

      const g2 = el('div', 'grid grid-cols-1 sm:grid-cols-4 gap-3');
      const fType = el('select', 'px-2.5 py-2 rounded border border-light-outline-variant bg-white text-[12px]');
      Object.entries(TYPE_LABELS).forEach(([v, t]) => {
        const o = document.createElement('option'); o.value = v; o.textContent = t;
        if ((existing?.promo_type || 'COURSE_DISCOUNT') === v) o.selected = true;
        fType.appendChild(o);
      });
      const fKind = el('select', 'px-2.5 py-2 rounded border border-light-outline-variant bg-white text-[12px]');
      [['PERCENT', 'Percentage (%)'], ['FIXED_PKR', 'Fixed PKR']].forEach(([v, t]) => {
        const o = document.createElement('option'); o.value = v; o.textContent = t;
        if ((existing?.discount_kind || 'PERCENT') === v) o.selected = true;
        fKind.appendChild(o);
      });
      const fVal = el('input', 'px-2.5 py-2 rounded border border-light-outline-variant text-[12px] tabular-nums');
      fVal.type = 'number'; fVal.min = '1'; fVal.required = true; fVal.value = String(existing?.discount_value ?? 10);
      const fMax = el('input', 'px-2.5 py-2 rounded border border-light-outline-variant text-[12px] tabular-nums');
      fMax.type = 'number'; fMax.min = '0'; fMax.placeholder = 'Optional cap'; fMax.value = existing?.max_discount_pkr ? String(existing.max_discount_pkr) : '';
      g2.append(mkLbl('Coupon Type', fType), mkLbl('Discount Kind', fKind), mkLbl('Discount Value *', fVal), mkLbl('Max Cap (PKR)', fMax));

      const g3 = el('div', 'grid grid-cols-1 sm:grid-cols-4 gap-3');
      const fMin = el('input', 'px-2.5 py-2 rounded border border-light-outline-variant text-[12px] tabular-nums');
      fMin.type = 'number'; fMin.min = '0'; fMin.value = String(existing?.min_spend_pkr ?? 0);
      const fRole = el('select', 'px-2.5 py-2 rounded border border-light-outline-variant bg-white text-[12px]');
      Object.entries(ROLE_LABELS).forEach(([v, t]) => {
        const o = document.createElement('option'); o.value = v; o.textContent = t;
        if ((existing?.eligible_role || 'STUDENT') === v) o.selected = true;
        fRole.appendChild(o);
      });
      const fLimit = el('input', 'px-2.5 py-2 rounded border border-light-outline-variant text-[12px] tabular-nums');
      fLimit.type = 'number'; fLimit.min = '1'; fLimit.placeholder = 'Blank = unlimited'; fLimit.value = existing?.usage_limit ? String(existing.usage_limit) : '';
      const fPerUser = el('input', 'px-2.5 py-2 rounded border border-light-outline-variant text-[12px] tabular-nums');
      fPerUser.type = 'number'; fPerUser.min = '1'; fPerUser.value = String(existing?.per_user_limit ?? 1);
      g3.append(mkLbl('Min Spend (PKR)', fMin), mkLbl('Eligible Role', fRole), mkLbl('Global Usage Limit', fLimit), mkLbl('Per-User Limit', fPerUser));

      const g4 = el('div', 'grid grid-cols-1 sm:grid-cols-2 gap-3');
      const fStart = el('input', 'px-2.5 py-2 rounded border border-light-outline-variant text-[12px]');
      fStart.type = 'datetime-local'; fStart.value = toDatetimeLocal(existing?.starts_at);
      const fEnd = el('input', 'px-2.5 py-2 rounded border border-light-outline-variant text-[12px]');
      fEnd.type = 'datetime-local'; fEnd.value = toDatetimeLocal(existing?.ends_at);
      g4.append(mkLbl('Starts At (Optional)', fStart), mkLbl('Expires At (Optional)', fEnd));

      // Course Inclusion / Exclusion Checkboxes
      const incSet = new Set((existing?.applicable_course_ids || []).map(Number));
      const excSet = new Set((existing?.excluded_course_ids || []).map(Number));
      const courseBox = el('div', 'grid grid-cols-1 sm:grid-cols-2 gap-3');
      const buildCourseChecklist = (heading, targetSet, hint) => {
        const box = el('div', 'p-3 rounded border border-light-outline-variant bg-light-surface-container-low/50 flex flex-col gap-1.5');
        box.append(el('span', 'text-[11px] font-label font-semibold text-light-on-surface', heading), el('span', 'text-[10px] text-light-on-surface-variant', hint));
        const sc = el('div', 'max-h-32 overflow-y-auto flex flex-col gap-1 pt-1');
        if (!coursesList.length) {
          sc.appendChild(el('span', 'text-[11px] text-light-on-surface-variant', 'No courses loaded yet.'));
        }
        coursesList.forEach((c) => {
          const l = el('label', 'inline-flex items-center gap-1.5 text-[11px] cursor-pointer');
          const ch = document.createElement('input');
          ch.type = 'checkbox'; ch.className = 'rounded';
          ch.checked = targetSet.has(Number(c.id));
          ch.addEventListener('change', () => {
            if (ch.checked) targetSet.add(Number(c.id));
            else targetSet.delete(Number(c.id));
          });
          l.append(ch, el('span', '', c.title));
          sc.appendChild(l);
        });
        box.appendChild(sc);
        return box;
      };
      courseBox.append(
        buildCourseChecklist('Restrict to Selected Courses', incSet, 'Leave empty to allow all courses.'),
        buildCourseChecklist('Exclude Courses', excSet, 'Coupon will be blocked on checked courses.')
      );

      const fBanner = el('input', 'px-2.5 py-2 rounded border border-light-outline-variant text-[12px]');
      fBanner.placeholder = 'Public banner / helper note shown with this coupon';
      fBanner.value = existing?.banner_text || '';
      const fNotes = el('textarea', 'px-2.5 py-2 rounded border border-light-outline-variant text-[12px]');
      fNotes.rows = 2; fNotes.placeholder = 'Internal admin notes (never shown to users)';
      fNotes.value = existing?.admin_notes || '';

      const flagsRow = el('div', 'flex flex-wrap items-center gap-4 text-[12px]');
      const mkChk = (label, checked) => {
        const l = el('label', 'inline-flex items-center gap-1.5 cursor-pointer');
        const ch = document.createElement('input'); ch.type = 'checkbox'; ch.className = 'rounded'; ch.checked = Boolean(checked);
        l.append(ch, el('span', '', label));
        return { l, ch };
      };
      const fActive = mkChk('Active (Enabled)', existing ? Boolean(existing.is_active) : true);
      const fFirst = mkChk('First-Time Order Only', Boolean(existing?.first_order_only));
      flagsRow.append(fActive.l, fFirst.l);

      const fFoot = el('div', 'flex items-center justify-end gap-2 pt-3 border-t border-light-outline-variant');
      const cancelBtn = el('button', 'px-3.5 py-2 rounded border border-light-outline-variant bg-white text-[12px] font-label', 'Cancel');
      cancelBtn.type = 'button'; cancelBtn.addEventListener('click', () => overlay.remove());
      const saveBtn = el('button', 'px-4 py-2 rounded bg-light-primary text-white text-[12px] font-label font-semibold', existing ? 'Save Changes' : 'Create Coupon');
      saveBtn.type = 'submit';
      fFoot.append(cancelBtn, saveBtn);

      form.append(fErr, g1, g2, g3, g4, courseBox, mkLbl('Public Banner Caption', fBanner), mkLbl('Internal Admin Notes', fNotes), flagsRow, fFoot);

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        fErr.classList.add('hidden');
        const payload = {
          promo_code: fCode.value.trim().toUpperCase(),
          title: fTitle.value.trim(),
          title_ur: fTitleUr.value.trim(),
          promo_type: fType.value,
          discount_kind: fKind.value,
          discount_value: Number(fVal.value || 10),
          max_discount_pkr: fMax.value ? Number(fMax.value) : null,
          min_spend_pkr: Number(fMin.value || 0),
          eligible_role: fRole.value,
          usage_limit: fLimit.value ? Number(fLimit.value) : null,
          per_user_limit: fPerUser.value ? Number(fPerUser.value) : 1,
          starts_at: fStart.value ? new Date(fStart.value).toISOString() : null,
          ends_at: fEnd.value ? new Date(fEnd.value).toISOString() : null,
          applicable_course_ids: Array.from(incSet),
          excluded_course_ids: Array.from(excSet),
          first_order_only: fFirst.ch.checked,
          banner_text: fBanner.value.trim(),
          admin_notes: fNotes.value.trim(),
          is_active: fActive.ch.checked
        };
        saveBtn.disabled = true;
        saveBtn.textContent = 'Saving...';
        try {
          if (existing) {
            await window.TGIApi.adminUpdatePromotion(existing.id, payload);
            showToast(`Updated coupon ${payload.promo_code}.`);
          } else {
            await window.TGIApi.adminCreatePromotion(payload);
            showToast(`Created coupon ${payload.promo_code}.`);
          }
          overlay.remove();
          await loadData();
        } catch (err) {
          saveBtn.disabled = false;
          saveBtn.textContent = existing ? 'Save Changes' : 'Create Coupon';
          fErr.textContent = err.message || 'Could not save coupon.';
          fErr.classList.remove('hidden');
        }
      });

      dialog.append(mHead, form);
      overlay.appendChild(dialog);
      overlay.addEventListener('click', (ev) => { if (ev.target === overlay) overlay.remove(); });
      document.body.appendChild(overlay);
    }

    addBtn.addEventListener('click', () => openCouponModal(null));

    function getFiltered() {
      const nowMs = Date.now();
      const rows = coupons.filter((p) => {
        const st = getCouponStatus(p, nowMs);
        if (statusTab !== 'ALL' && st !== statusTab) return false;
        if (typeFilter !== 'ALL' && p.promo_type !== typeFilter) return false;
        if (roleFilter !== 'ALL' && p.eligible_role !== roleFilter) return false;
        if (kindFilter !== 'ALL' && p.discount_kind !== kindFilter) return false;
        if (searchQuery) {
          const hay = `${p.promo_code || ''} ${p.title || ''} ${p.title_ur || ''} ${p.banner_text || ''} ${p.admin_notes || ''}`.toLowerCase();
          if (!hay.includes(searchQuery)) return false;
        }
        return true;
      });
      rows.sort((a, b) => {
        if (sortMode === 'CODE_ASC') return String(a.promo_code || '').localeCompare(String(b.promo_code || ''));
        if (sortMode === 'USED_DESC') return Number(b.used_count || 0) - Number(a.used_count || 0);
        if (sortMode === 'EXPIRING') {
          const ta = a.ends_at ? Date.parse(a.ends_at) : Infinity;
          const tb = b.ends_at ? Date.parse(b.ends_at) : Infinity;
          return ta - tb;
        }
        if (sortMode === 'DISC_DESC') return Number(b.discount_value || 0) - Number(a.discount_value || 0);
        return Number(b.id || 0) - Number(a.id || 0);
      });
      return rows;
    }

    function updateSummaryAndTabs() {
      const nowMs = Date.now();
      const counts = { ALL: coupons.length, ACTIVE: 0, PAUSED: 0, SCHEDULED: 0, EXPIRED: 0, EXHAUSTED: 0, ARCHIVED: 0 };
      let totalUsed = 0;
      coupons.forEach((p) => {
        counts[getCouponStatus(p, nowMs)] = (counts[getCouponStatus(p, nowMs)] || 0) + 1;
        totalUsed += Number(p.used_count || 0);
      });
      kpiRefs.total.textContent = String(counts.ALL);
      kpiRefs.active.textContent = String(counts.ACTIVE);
      kpiRefs.paused.textContent = String(counts.PAUSED + counts.SCHEDULED);
      kpiRefs.ended.textContent = String(counts.EXPIRED + counts.EXHAUSTED);
      kpiRefs.used.textContent = totalUsed.toLocaleString();

      Object.entries(tabRefs).forEach(([k, ref]) => {
        ref.cnt.textContent = `(${counts[k] || 0})`;
        ref.btn.className = statusTab === k
          ? 'inline-flex items-center gap-1 pb-1 font-label text-light-primary font-semibold border-b-2 border-light-primary cursor-pointer'
          : 'inline-flex items-center gap-1 pb-1 font-label text-light-on-surface-variant hover:text-light-on-surface border-b-2 border-transparent cursor-pointer';
      });
    }

    function buildQuickEditRow(p) {
      const tr = el('tr', 'bg-light-surface-container-low/80');
      const td = el('td', 'p-4 border-t border-b border-light-primary/30');
      td.colSpan = 8;
      const wrap = el('div', 'flex flex-col gap-3');
      wrap.appendChild(el('div', 'font-label text-[11px] font-bold uppercase text-light-primary', `Quick Edit — ${p.promo_code}`));

      const g = el('div', 'grid grid-cols-1 sm:grid-cols-5 gap-2.5');
      const qTitle = el('input', 'px-2.5 py-1.5 rounded border border-light-outline-variant bg-white text-[12px]');
      qTitle.value = p.title || '';
      const qVal = el('input', 'px-2.5 py-1.5 rounded border border-light-outline-variant bg-white text-[12px] tabular-nums');
      qVal.type = 'number'; qVal.min = '1'; qVal.value = String(p.discount_value || 10);
      const qMin = el('input', 'px-2.5 py-1.5 rounded border border-light-outline-variant bg-white text-[12px] tabular-nums');
      qMin.type = 'number'; qMin.min = '0'; qMin.value = String(p.min_spend_pkr || 0);
      const qLimit = el('input', 'px-2.5 py-1.5 rounded border border-light-outline-variant bg-white text-[12px] tabular-nums');
      qLimit.type = 'number'; qLimit.min = '1'; qLimit.placeholder = 'Unlimited'; qLimit.value = p.usage_limit ? String(p.usage_limit) : '';
      const qEnd = el('input', 'px-2.5 py-1.5 rounded border border-light-outline-variant bg-white text-[12px]');
      qEnd.type = 'datetime-local'; qEnd.value = toDatetimeLocal(p.ends_at);
      g.append(mkLbl('Title', qTitle), mkLbl(p.discount_kind === 'PERCENT' ? 'Percent (%)' : 'PKR Off', qVal), mkLbl('Min Spend', qMin), mkLbl('Usage Cap', qLimit), mkLbl('Expires At', qEnd));

      const acts = el('div', 'flex items-center gap-2');
      const qSave = el('button', 'px-3.5 py-1.5 rounded bg-light-primary text-white text-[12px] font-label font-semibold', 'Update Coupon');
      qSave.type = 'button';
      const qCancel = el('button', 'px-3 py-1.5 rounded border border-light-outline-variant bg-white text-[12px] font-label', 'Cancel');
      qCancel.type = 'button';
      const qReset = el('button', 'ms-auto px-3 py-1.5 rounded border border-warning text-warning bg-white text-[11px] font-label font-semibold', 'Reset Usage to 0');
      qReset.type = 'button';
      qCancel.addEventListener('click', () => { quickEditId = null; renderTable(); });
      qReset.addEventListener('click', async () => {
        await window.TGIApi.adminUpdatePromotion(p.id, { reset_usage: true });
        quickEditId = null;
        showToast(`Usage counter reset for ${p.promo_code}.`);
        await loadData();
      });
      qSave.addEventListener('click', async () => {
        try {
          await window.TGIApi.adminUpdatePromotion(p.id, {
            title: qTitle.value.trim() || p.title,
            discount_value: Number(qVal.value || p.discount_value),
            min_spend_pkr: Number(qMin.value || 0),
            usage_limit: qLimit.value ? Number(qLimit.value) : null,
            ends_at: qEnd.value ? new Date(qEnd.value).toISOString() : null
          });
          quickEditId = null;
          showToast(`Quick updated ${p.promo_code}.`);
          await loadData();
        } catch (err) {
          showToast(err.message || 'Quick update failed.', true);
        }
      });
      acts.append(qSave, qCancel, qReset);
      wrap.append(g, acts);
      td.appendChild(wrap);
      tr.appendChild(td);
      return tr;
    }

    function renderTable() {
      updateSummaryAndTabs();
      const rows = getFiltered();
      tbody.textContent = '';
      masterChk.checked = rows.length > 0 && rows.every((p) => selectedIds.has(p.id));
      countSpan.textContent = `Showing ${rows.length} of ${coupons.length} coupon(s)`;
      selSpan.textContent = selectedIds.size ? `${selectedIds.size} selected` : '';

      if (isLoading && !coupons.length) {
        const tr = document.createElement('tr');
        const td = el('td', 'px-4 py-8 text-center text-light-on-surface-variant', 'Loading coupons...');
        td.colSpan = 8; tr.appendChild(td); tbody.appendChild(tr); return;
      }
      if (!rows.length) {
        const tr = document.createElement('tr');
        const td = el('td', 'px-4 py-8 text-center text-light-on-surface-variant', 'No coupons match the current filters.');
        td.colSpan = 8; tr.appendChild(td); tbody.appendChild(tr); return;
      }

      const nowMs = Date.now();
      rows.forEach((p) => {
        if (quickEditId === p.id) {
          tbody.appendChild(buildQuickEditRow(p));
          return;
        }
        const st = getCouponStatus(p, nowMs);
        const tr = el('tr', 'hover:bg-light-surface-container-low/50 transition-colors');

        const tdChk = el('td', 'px-3 py-2.5 align-top');
        const chk = document.createElement('input');
        chk.type = 'checkbox'; chk.className = 'rounded mt-1';
        chk.checked = selectedIds.has(p.id);
        chk.addEventListener('change', () => {
          if (chk.checked) selectedIds.add(p.id); else selectedIds.delete(p.id);
          selSpan.textContent = selectedIds.size ? `${selectedIds.size} selected` : '';
          masterChk.checked = rows.length > 0 && rows.every((x) => selectedIds.has(x.id));
        });
        tdChk.appendChild(chk);

        const tdCode = el('td', 'px-3 py-2.5 align-top min-w-[230px]');
        const codeRow = el('div', 'flex items-center gap-1.5');
        const codeBtn = el('button', 'font-mono font-bold text-[13px] text-light-primary hover:underline', p.promo_code);
        codeBtn.type = 'button';
        codeBtn.addEventListener('click', () => openCouponModal(p));
        const copyBtn = el('button', 'px-1.5 py-0.5 rounded border border-light-outline-variant bg-white text-[10px] font-label hover:bg-light-surface-container-low', 'Copy');
        copyBtn.type = 'button';
        copyBtn.addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(p.promo_code);
            showToast(`Copied code ${p.promo_code}`);
          } catch {
            showToast(`Code: ${p.promo_code}`);
          }
        });
        codeRow.append(codeBtn, copyBtn);
        tdCode.append(codeRow, el('div', 'text-[12px] text-light-on-surface mt-0.5', p.title || '—'));

        const acts = el('div', 'flex flex-wrap items-center gap-x-2 gap-y-0.5 pt-1 text-[11px] text-light-on-surface-variant');
        const mkAct = (label, cls, fn) => {
          const b = el('button', cls, label); b.type = 'button'; b.addEventListener('click', fn); return b;
        };
        acts.append(
          mkAct('Edit', 'text-light-primary hover:underline font-medium', () => openCouponModal(p)),
          el('span', 'opacity-40', '|'),
          mkAct('Quick Edit', 'text-light-secondary hover:underline font-medium', () => { quickEditId = p.id; renderTable(); }),
          el('span', 'opacity-40', '|'),
          mkAct('Duplicate', 'text-light-on-surface hover:underline', async () => {
            try {
              const out = await window.TGIApi.adminDuplicatePromotion(p.id);
              showToast(out.message);
              await loadData();
            } catch (err) { showToast(err.message, true); }
          }),
          el('span', 'opacity-40', '|'),
          mkAct(p.is_archived ? 'Restore' : 'Archive', 'text-warning hover:underline', async () => {
            const out = p.is_archived
              ? await window.TGIApi.adminRestorePromotion(p.id)
              : await window.TGIApi.adminArchivePromotion(p.id);
            showToast(out.message);
            await loadData();
          }),
          el('span', 'opacity-40', '|')
        );
        if (confirmDeleteId === p.id) {
          acts.append(
            mkAct('Confirm Delete', 'text-light-error font-bold hover:underline', async () => {
              await window.TGIApi.adminDeletePromotion(p.id);
              confirmDeleteId = null;
              selectedIds.delete(p.id);
              showToast(`Deleted ${p.promo_code}.`);
              await loadData();
            }),
            mkAct('Cancel', 'hover:underline', () => { confirmDeleteId = null; renderTable(); })
          );
        } else {
          acts.append(mkAct('Delete', 'text-light-error hover:underline', () => { confirmDeleteId = p.id; renderTable(); }));
        }
        tdCode.appendChild(acts);

        const tdDisc = el('td', 'px-3 py-2.5 align-top whitespace-nowrap tabular-nums');
        tdDisc.appendChild(el('div', 'font-semibold text-light-on-surface', p.discount_kind === 'PERCENT' ? `${p.discount_value}% Off` : `Rs. ${Number(p.discount_value || 0).toLocaleString()} Off`));
        if (p.max_discount_pkr) tdDisc.appendChild(el('div', 'text-[10px] text-light-on-surface-variant', `Max Rs. ${Number(p.max_discount_pkr).toLocaleString()}`));
        if (Number(p.min_spend_pkr || 0) > 0) tdDisc.appendChild(el('div', 'text-[10px] text-light-on-surface-variant', `Min Rs. ${Number(p.min_spend_pkr).toLocaleString()}`));

        const tdType = el('td', 'px-3 py-2.5 align-top whitespace-nowrap');
        const incLen = Array.isArray(p.applicable_course_ids) ? p.applicable_course_ids.length : 0;
        const excLen = Array.isArray(p.excluded_course_ids) ? p.excluded_course_ids.length : 0;
        tdType.appendChild(el('div', 'font-medium', TYPE_LABELS[p.promo_type] || p.promo_type));
        tdType.appendChild(el('div', 'text-[10px] text-light-on-surface-variant', incLen ? `${incLen} course(s)` : 'All courses'));
        if (excLen) tdType.appendChild(el('div', 'text-[10px] text-light-error', `${excLen} excluded`));
        if (p.first_order_only) tdType.appendChild(el('div', 'text-[10px] text-light-secondary font-medium', '1st order only'));

        const tdRole = el('td', 'px-3 py-2.5 align-top whitespace-nowrap', ROLE_LABELS[p.eligible_role] || p.eligible_role);

        const used = Number(p.used_count || 0);
        const cap = p.usage_limit ? Number(p.usage_limit) : null;
        const tdUse = el('td', 'px-3 py-2.5 align-top whitespace-nowrap tabular-nums');
        tdUse.appendChild(el('div', 'font-medium', cap ? `${used} / ${cap}` : `${used} / ∞`));
        if (cap) {
          const track = el('div', 'w-20 h-1.5 rounded bg-light-surface-container-low overflow-hidden mt-1');
          const fill = el('div', used >= cap ? 'h-full bg-light-error' : 'h-full bg-light-primary');
          fill.style.width = `${Math.min(100, Math.round((used / Math.max(1, cap)) * 100))}%`;
          track.appendChild(fill);
          tdUse.appendChild(track);
        }
        tdUse.appendChild(el('div', 'text-[10px] text-light-on-surface-variant', `${p.per_user_limit || 1} / user`));

        const tdSched = el('td', 'px-3 py-2.5 align-top whitespace-nowrap text-[11px] text-light-on-surface-variant');
        tdSched.textContent = (!p.starts_at && !p.ends_at)
          ? 'Always Active'
          : `${p.starts_at ? fmtDateShort(p.starts_at) : 'Now'} → ${p.ends_at ? fmtDateShort(p.ends_at) : 'No expiry'}`;

        const tdSt = el('td', 'px-3 py-2.5 align-top whitespace-nowrap');
        if (st === 'ARCHIVED') {
          tdSt.appendChild(el('span', `px-2 py-0.5 rounded font-label text-[11px] font-semibold ${statusStyle(st)}`, st));
        } else {
          const stBtn = el('button', `px-2 py-0.5 rounded font-label text-[11px] font-semibold hover:opacity-85 ${statusStyle(st)}`, st);
          stBtn.type = 'button';
          stBtn.title = 'Click to toggle Active / Paused';
          stBtn.addEventListener('click', async () => {
            await window.TGIApi.adminUpdatePromotion(p.id, { is_active: !p.is_active });
            showToast(`${p.promo_code} ${!p.is_active ? 'activated' : 'paused'}.`);
            await loadData();
          });
          tdSt.appendChild(stBtn);
        }

        tr.append(tdChk, tdCode, tdDisc, tdType, tdRole, tdUse, tdSched, tdSt);
        tbody.appendChild(tr);
      });
    }

    masterChk.addEventListener('change', () => {
      const rows = getFiltered();
      if (masterChk.checked) rows.forEach((p) => selectedIds.add(p.id));
      else rows.forEach((p) => selectedIds.delete(p.id));
      renderTable();
    });

    async function runBulk(action) {
      const ids = Array.from(selectedIds);
      if (!ids.length) return showToast('Select one or more coupons first.', true);
      try {
        const out = await window.TGIApi.adminBulkPromotions(action, ids);
        showToast(out.message);
        selectedIds.clear();
        bulkConfirmBar.classList.add('hidden');
        await loadData();
      } catch (err) {
        showToast(err.message || 'Bulk action failed.', true);
      }
    }

    bulkBtn.addEventListener('click', () => {
      const action = bulkSel.value;
      if (!action) return showToast('Choose a bulk action first.', true);
      if (!selectedIds.size) return showToast('Select one or more coupons first.', true);
      if (action === 'DELETE') {
        bulkConfirmMsg.textContent = `Permanently delete ${selectedIds.size} selected coupon(s)?`;
        bulkConfirmBar.classList.remove('hidden');
        return;
      }
      runBulk(action);
    });
    bulkYes.addEventListener('click', () => runBulk('DELETE'));
    bulkNo.addEventListener('click', () => bulkConfirmBar.classList.add('hidden'));

    async function loadData() {
      isLoading = true;
      renderTable();
      try {
        const [pRes, cRes] = await Promise.all([
          window.TGIApi.adminListPromotions(),
          window.TGIApi.getCourses().catch(() => ({ data: { courses: [] } }))
        ]);
        coupons = Array.isArray(pRes?.data?.promotions) ? pRes.data.promotions : [];
        coursesList = Array.isArray(cRes?.data?.courses) ? cRes.data.courses : [];
        const prevC = tcCourse.value;
        tcCourse.textContent = '';
        const allOpt = document.createElement('option'); allOpt.value = ''; allOpt.textContent = 'Any Course';
        tcCourse.appendChild(allOpt);
        coursesList.forEach((c) => {
          const o = document.createElement('option'); o.value = String(c.id); o.textContent = c.title;
          tcCourse.appendChild(o);
        });
        if (prevC) tcCourse.value = prevC;
      } catch (err) {
        showToast(err.message || 'Could not load coupons.', true);
      } finally {
        isLoading = false;
        renderTable();
      }
    }

    document.querySelectorAll('[data-admin-tab="promotions_coupons"]').forEach((tab) => {
      tab.addEventListener('click', () => loadData());
    });
    loadData();
  }

  waitForPanel(initCouponsCenter);
})();
