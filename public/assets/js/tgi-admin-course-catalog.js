/* The Grapes Institute — WooCommerce-Style Course / Product Listing Manager (Admin) */
(() => {
  'use strict';

  function waitForAdmin(cb, retries = 60) {
    if (window.TGIAdminControl && window.TGIApi) return cb(window.TGIAdminControl);
    if (retries <= 0) return;
    setTimeout(() => waitForAdmin(cb, retries - 1), 100);
  }

  function safeUrl(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    if (s.startsWith('/') && !s.startsWith('//')) return s;
    try {
      const u = new URL(s);
      if (u.protocol === 'https:' || u.protocol === 'http:') return u.href;
    } catch {}
    return '';
  }

  const CATEGORY_LABELS = {
    ecommerce: 'E-Commerce',
    digital: 'Digital Skills',
    programming: 'Programming & Web',
    it: 'IT & Certificates'
  };

  function getCourseStatus(c) {
    if (c.is_archived) return 'ARCHIVED';
    if (c.is_active) return 'PUBLISHED';
    return 'DRAFT';
  }

  function getCoursePriceRange(c) {
    const pkgs = Array.isArray(c.packages) ? c.packages.filter((p) => p && p.is_active !== 0) : [];
    const vals = pkgs.length
      ? pkgs.map((p) => Number(p.fee_pkr || 0)).filter((n) => Number.isFinite(n) && n >= 0)
      : [Number(c.base_fee_pkr || 0)];
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    return { min, max, count: pkgs.length };
  }

  function initCourseCatalog(ctrl) {
    const { el, showToast } = ctrl;
    const panel = document.getElementById('admin-panel-pricing');
    if (!panel || document.getElementById('tgiWooCoursesCard')) return;

    let allCourses = [];
    let statusTab = 'ALL'; // ALL | PUBLISHED | DRAFT | ARCHIVED
    let catFilter = 'ALL';
    let mediaFilter = 'ALL'; // ALL | HAS_VIDEO | NO_VIDEO | NO_THUMB
    let sortMode = 'ID_ASC'; // ID_ASC | TITLE_ASC | TITLE_DESC | PRICE_ASC | PRICE_DESC | RATING_DESC
    let searchQuery = '';
    const selectedIds = new Set();
    let quickEditId = null;
    let confirmDeleteId = null;
    let isLoading = false;

    const card = el('div', 'bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-4 sm:p-5 flex flex-col gap-3.5');
    card.id = 'tgiWooCoursesCard';

    // ── Header Bar ──────────────────────────────────────────────────────────
    const topBar = el('div', 'flex flex-wrap items-start justify-between gap-3');
    const titleBox = el('div', 'flex flex-col gap-0.5');
    const h2 = el('h2', 'font-title text-title-lg text-light-on-surface', 'Courses & Packages Listing');
    const sub = el('p', 'text-[12px] text-light-on-surface-variant', 'WooCommerce-style catalog table: search, filter, bulk update, quick edit pricing/status, duplicate, archive, or remove any course.');
    titleBox.append(h2, sub);

    const topBtns = el('div', 'flex flex-wrap items-center gap-2');
    const addBtn = el('button', 'px-3.5 py-2 rounded bg-light-primary text-light-on-primary font-label text-[12px] font-semibold hover:opacity-95 whitespace-nowrap', '+ Add New Course');
    addBtn.type = 'button';
    addBtn.id = 'wooAddCourseBtn';
    addBtn.addEventListener('click', () => {
      const form = document.getElementById('createCourseForm');
      if (form) {
        form.scrollIntoView({ behavior: 'smooth', block: 'center' });
        document.getElementById('newCourseTitle')?.focus();
      }
    });

    const ioBtn = el('button', 'px-3 py-2 rounded border border-light-outline-variant bg-white text-light-on-surface font-label text-[12px] font-semibold hover:bg-light-surface-container-low whitespace-nowrap', 'Import / Export');
    ioBtn.type = 'button';
    ioBtn.addEventListener('click', () => {
      document.getElementById('tgiCoursesIoCard')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    const refreshBtn = el('button', 'px-3 py-2 rounded border border-light-outline-variant bg-white text-light-on-surface font-label text-[12px] font-semibold hover:bg-light-surface-container-low whitespace-nowrap', 'Refresh');
    refreshBtn.type = 'button';
    refreshBtn.addEventListener('click', () => loadCourses());

    topBtns.append(addBtn, ioBtn, refreshBtn);
    topBar.append(titleBox, topBtns);
    card.appendChild(topBar);

    // ── Status Tabs ─────────────────────────────────────────────────────────
    const tabsRow = el('div', 'flex flex-wrap items-center gap-3 border-b border-light-outline-variant pb-2 text-[12px]');
    const tabButtons = {};
    [
      ['ALL', 'All'],
      ['PUBLISHED', 'Published'],
      ['DRAFT', 'Draft'],
      ['ARCHIVED', 'Archived']
    ].forEach(([key, label]) => {
      const b = el('button', 'inline-flex items-center gap-1 pb-1 font-label transition-colors cursor-pointer', '');
      b.type = 'button';
      b.dataset.wooTab = key;
      const lblSpan = el('span', '', label);
      const cntSpan = el('span', 'text-[11px] tabular-nums opacity-75', '(0)');
      b.append(lblSpan, cntSpan);
      b.addEventListener('click', () => {
        statusTab = key;
        selectedIds.clear();
        renderAll();
      });
      tabButtons[key] = { btn: b, cnt: cntSpan };
      tabsRow.appendChild(b);
    });
    card.appendChild(tabsRow);

    // ── Bulk Actions + Filters + Search ─────────────────────────────────────
    const toolbar = el('div', 'flex flex-wrap items-center justify-between gap-2.5');

    const leftTools = el('div', 'flex flex-wrap items-center gap-2');
    const bulkSel = el('select', 'px-2.5 py-1.5 rounded border border-light-outline-variant bg-white text-[12px] text-light-on-surface');
    bulkSel.id = 'wooBulkActionSelect';
    [
      ['', 'Bulk Actions'],
      ['PUBLISH', 'Set Published'],
      ['DRAFT', 'Set Draft'],
      ['ARCHIVE', 'Move to Archive'],
      ['RESTORE', 'Restore from Archive'],
      ['DELETE', 'Delete Permanently']
    ].forEach(([val, txt]) => {
      const o = document.createElement('option');
      o.value = val;
      o.textContent = txt;
      bulkSel.appendChild(o);
    });

    const bulkApplyBtn = el('button', 'px-3 py-1.5 rounded border border-light-primary text-light-primary bg-white font-label text-[12px] font-semibold hover:bg-light-primary hover:text-white transition-colors whitespace-nowrap', 'Apply');
    bulkApplyBtn.type = 'button';
    bulkApplyBtn.id = 'wooBulkApplyBtn';

    const catSel = el('select', 'px-2.5 py-1.5 rounded border border-light-outline-variant bg-white text-[12px] text-light-on-surface');
    [
      ['ALL', 'All Categories'],
      ['ecommerce', 'E-Commerce'],
      ['digital', 'Digital Skills'],
      ['programming', 'Programming & Web'],
      ['it', 'IT & Certificates']
    ].forEach(([val, txt]) => {
      const o = document.createElement('option');
      o.value = val;
      o.textContent = txt;
      catSel.appendChild(o);
    });
    catSel.addEventListener('change', () => {
      catFilter = catSel.value;
      renderTable();
    });

    const mediaSel = el('select', 'px-2.5 py-1.5 rounded border border-light-outline-variant bg-white text-[12px] text-light-on-surface');
    [
      ['ALL', 'All Media'],
      ['HAS_VIDEO', 'Has Helping Video'],
      ['NO_VIDEO', 'Missing Video'],
      ['NO_THUMB', 'Missing Thumbnail']
    ].forEach(([val, txt]) => {
      const o = document.createElement('option');
      o.value = val;
      o.textContent = txt;
      mediaSel.appendChild(o);
    });
    mediaSel.addEventListener('change', () => {
      mediaFilter = mediaSel.value;
      renderTable();
    });

    const sortSel = el('select', 'px-2.5 py-1.5 rounded border border-light-outline-variant bg-white text-[12px] text-light-on-surface');
    [
      ['ID_ASC', 'Sort: Default Order'],
      ['TITLE_ASC', 'Sort: Title A–Z'],
      ['TITLE_DESC', 'Sort: Title Z–A'],
      ['PRICE_ASC', 'Sort: Price Low–High'],
      ['PRICE_DESC', 'Sort: Price High–Low'],
      ['RATING_DESC', 'Sort: Rating High–Low']
    ].forEach(([val, txt]) => {
      const o = document.createElement('option');
      o.value = val;
      o.textContent = txt;
      sortSel.appendChild(o);
    });
    sortSel.addEventListener('change', () => {
      sortMode = sortSel.value;
      renderTable();
    });

    leftTools.append(bulkSel, bulkApplyBtn, catSel, mediaSel, sortSel);

    const searchWrap = el('div', 'flex items-center gap-2');
    const searchInput = el('input', 'px-3 py-1.5 rounded border border-light-outline-variant bg-white text-[12px] w-[220px] sm:w-[250px]');
    searchInput.type = 'search';
    searchInput.id = 'wooCourseSearchInput';
    searchInput.placeholder = 'Search courses, slug, tier...';
    searchInput.addEventListener('input', () => {
      searchQuery = searchInput.value.trim().toLowerCase();
      renderTable();
    });
    searchWrap.appendChild(searchInput);

    toolbar.append(leftTools, searchWrap);
    card.appendChild(toolbar);

    // ── Inline Confirm Bar for Bulk Delete (No window.confirm) ──────────────
    const bulkConfirmBar = el('div', 'hidden px-3.5 py-2.5 rounded border border-light-error bg-light-error-container text-light-on-error-container flex flex-wrap items-center justify-between gap-2 text-[12px]');
    const bulkConfirmMsg = el('span', 'font-semibold', '');
    const bulkConfirmBtns = el('div', 'flex items-center gap-2');
    const bulkConfirmYes = el('button', 'px-3 py-1 rounded bg-light-error text-white font-label text-[11px] font-semibold', 'Yes, Delete Selected');
    bulkConfirmYes.type = 'button';
    const bulkConfirmNo = el('button', 'px-2.5 py-1 rounded border border-light-outline-variant bg-white text-light-on-surface font-label text-[11px]', 'Cancel');
    bulkConfirmNo.type = 'button';
    bulkConfirmBtns.append(bulkConfirmYes, bulkConfirmNo);
    bulkConfirmBar.append(bulkConfirmMsg, bulkConfirmBtns);
    card.appendChild(bulkConfirmBar);

    // ── Product Table ───────────────────────────────────────────────────────
    const tableWrap = el('div', 'overflow-x-auto border border-light-outline-variant rounded-md');
    const table = el('table', 'w-full text-left border-collapse text-[12px]');
    table.id = 'wooCoursesTable';

    const thead = el('thead', 'bg-light-surface-container-low border-b border-light-outline-variant text-light-on-surface-variant');
    const hr = document.createElement('tr');
    const masterChk = document.createElement('input');
    masterChk.type = 'checkbox';
    masterChk.className = 'rounded';
    masterChk.setAttribute('aria-label', 'Select all courses');
    const chkTh = el('th', 'px-3 py-2.5 w-9');
    chkTh.appendChild(masterChk);
    hr.appendChild(chkTh);
    [
      ['Image', 'px-2 py-2.5 w-16 font-label text-[11px] uppercase'],
      ['Course / Product', 'px-3 py-2.5 min-w-[240px] font-label text-[11px] uppercase'],
      ['Category', 'px-3 py-2.5 whitespace-nowrap font-label text-[11px] uppercase'],
      ['Price / Tiers', 'px-3 py-2.5 whitespace-nowrap font-label text-[11px] uppercase'],
      ['Schedule', 'px-3 py-2.5 whitespace-nowrap font-label text-[11px] uppercase'],
      ['Videos', 'px-3 py-2.5 whitespace-nowrap font-label text-[11px] uppercase'],
      ['Status', 'px-3 py-2.5 whitespace-nowrap font-label text-[11px] uppercase'],
      ['Rating', 'px-3 py-2.5 whitespace-nowrap font-label text-[11px] uppercase']
    ].forEach(([text, cls]) => {
      hr.appendChild(el('th', cls, text));
    });
    thead.appendChild(hr);

    const tbody = el('tbody', 'divide-y divide-light-outline-variant bg-white');
    tbody.id = 'wooCoursesTbody';
    table.append(thead, tbody);
    tableWrap.appendChild(table);
    card.appendChild(tableWrap);

    const footer = el('div', 'flex flex-wrap items-center justify-between gap-2 text-[12px] text-light-on-surface-variant');
    const countText = el('span', 'tabular-nums', '');
    const selectedText = el('span', 'tabular-nums font-medium', '');
    footer.append(countText, selectedText);
    card.appendChild(footer);

    // Mount at top of #admin-panel-pricing
    panel.prepend(card);

    function getFiltered() {
      const list = allCourses.filter((c) => {
        const st = getCourseStatus(c);
        if (statusTab !== 'ALL' && st !== statusTab) return false;
        if (catFilter !== 'ALL' && String(c.category || '').toLowerCase() !== catFilter) return false;
        const hasJoin = Boolean(c.how_to_join_video_url);
        const hasBen = Boolean(c.benefits_toc_video_url);
        const hasAnyVid = Boolean(hasJoin || hasBen || c.feature_video_url || c.policy_video_url);
        if (mediaFilter === 'HAS_VIDEO' && !hasAnyVid) return false;
        if (mediaFilter === 'NO_VIDEO' && hasAnyVid) return false;
        if (mediaFilter === 'NO_THUMB' && String(c.thumbnail_url || '').trim()) return false;
        if (searchQuery) {
          const pkgNames = Array.isArray(c.packages) ? c.packages.map((p) => p.tier_name || '').join(' ') : '';
          const hay = `${c.id} ${c.title || ''} ${c.title_ur || ''} ${c.slug || ''} ${c.category || ''} ${c.category_label || ''} ${pkgNames}`.toLowerCase();
          if (!hay.includes(searchQuery)) return false;
        }
        return true;
      });
      list.sort((a, b) => {
        if (sortMode === 'TITLE_ASC') return String(a.title || '').localeCompare(String(b.title || ''));
        if (sortMode === 'TITLE_DESC') return String(b.title || '').localeCompare(String(a.title || ''));
        if (sortMode === 'PRICE_ASC') return getCoursePriceRange(a).min - getCoursePriceRange(b).min;
        if (sortMode === 'PRICE_DESC') return getCoursePriceRange(b).min - getCoursePriceRange(a).min;
        if (sortMode === 'RATING_DESC') return Number(b.rating || 0) - Number(a.rating || 0);
        return Number(a.id || 0) - Number(b.id || 0);
      });
      return list;
    }

    function updateTabCounts() {
      const counts = { ALL: allCourses.length, PUBLISHED: 0, DRAFT: 0, ARCHIVED: 0 };
      allCourses.forEach((c) => {
        counts[getCourseStatus(c)] = (counts[getCourseStatus(c)] || 0) + 1;
      });
      Object.entries(tabButtons).forEach(([k, ref]) => {
        ref.cnt.textContent = `(${counts[k] || 0})`;
        const active = statusTab === k;
        ref.btn.className = active
          ? 'inline-flex items-center gap-1 pb-1 font-label text-light-primary font-semibold border-b-2 border-light-primary transition-colors cursor-pointer'
          : 'inline-flex items-center gap-1 pb-1 font-label text-light-on-surface-variant hover:text-light-on-surface border-b-2 border-transparent transition-colors cursor-pointer';
      });
    }

    function openFullEditor(courseId) {
      const sel = document.getElementById('adminCourseSelect');
      if (sel) {
        sel.value = String(courseId);
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        sel.closest('.bg-light-surface-container-lowest')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }

    async function duplicateCourse(course) {
      try {
        const range = getCoursePriceRange(course);
        await window.TGIApi.adminCreateCourse({
          title: `${course.title} (Copy)`,
          category: course.category || 'ecommerce',
          base_fee_pkr: Math.max(1000, Number(range.min || course.base_fee_pkr || 12000)),
          description: course.description || 'Course copy — review syllabus and publish.',
          target_audience: course.target_audience || '',
          benefits: Array.isArray(course.benefits) ? course.benefits.join('\n') : '',
          thumbnail_url: course.thumbnail_url || '',
          feature_video_url: course.feature_video_url || '',
          policy_video_url: course.policy_video_url || '',
          how_to_join_video_url: course.how_to_join_video_url || '',
          benefits_toc_video_url: course.benefits_toc_video_url || ''
        });
        showToast(`Duplicated "${course.title}". Refreshing listing...`);
        await refreshEverything();
      } catch (err) {
        showToast(err.message || 'Could not duplicate course.', true);
      }
    }

    async function togglePublish(course) {
      if (course.is_archived) return;
      try {
        const nextActive = !course.is_active;
        await window.TGIApi.adminUpdateCourse(course.id, { is_active: nextActive });
        showToast(`${course.title} set to ${nextActive ? 'Published' : 'Draft'}.`);
        await refreshEverything();
      } catch (err) {
        showToast(err.message || 'Status update failed.', true);
      }
    }

    async function archiveOrRestore(course) {
      try {
        if (course.is_archived) {
          await window.TGIApi.adminRestoreCourse(course.id);
          showToast(`Restored "${course.title}" to Published.`);
        } else {
          await window.TGIApi.adminArchiveCourse(course.id);
          showToast(`Archived "${course.title}" (existing enrollments kept safe).`);
        }
        await refreshEverything();
      } catch (err) {
        showToast(err.message || 'Archive action failed.', true);
      }
    }

    async function deleteCourse(course) {
      try {
        await window.TGIApi.adminDeleteCourse(course.id);
        confirmDeleteId = null;
        selectedIds.delete(course.id);
        showToast(`Deleted "${course.title}".`);
        await refreshEverything();
      } catch (err) {
        confirmDeleteId = null;
        showToast(err.message || 'Could not delete course.', true);
        renderTable();
      }
    }

    async function runBulkAction(action, ids) {
      if (!ids.length) return;
      let okCount = 0;
      let failCount = 0;
      let lastErr = '';
      for (const id of ids) {
        try {
          if (action === 'PUBLISH') await window.TGIApi.adminUpdateCourse(id, { is_active: true });
          else if (action === 'DRAFT') await window.TGIApi.adminUpdateCourse(id, { is_active: false });
          else if (action === 'ARCHIVE') await window.TGIApi.adminArchiveCourse(id);
          else if (action === 'RESTORE') await window.TGIApi.adminRestoreCourse(id);
          else if (action === 'DELETE') await window.TGIApi.adminDeleteCourse(id);
          okCount++;
        } catch (err) {
          failCount++;
          lastErr = err.message || '';
        }
      }
      selectedIds.clear();
      bulkConfirmBar.classList.add('hidden');
      if (okCount > 0) {
        showToast(`Updated ${okCount} course(s)${failCount ? ` (${failCount} skipped: ${lastErr})` : ''}.`, false);
      } else {
        showToast(lastErr || 'Bulk action failed.', true);
      }
      await refreshEverything();
    }

    bulkApplyBtn.addEventListener('click', () => {
      const action = bulkSel.value;
      const ids = Array.from(selectedIds);
      if (!action) return showToast('Choose a bulk action first.', true);
      if (!ids.length) return showToast('Select one or more courses first.', true);
      if (action === 'DELETE') {
        bulkConfirmMsg.textContent = `Permanently delete ${ids.length} selected course(s)? Courses with active enrollments will be skipped.`;
        bulkConfirmBar.classList.remove('hidden');
        return;
      }
      runBulkAction(action, ids);
    });
    bulkConfirmNo.addEventListener('click', () => bulkConfirmBar.classList.add('hidden'));
    bulkConfirmYes.addEventListener('click', () => runBulkAction('DELETE', Array.from(selectedIds)));

    masterChk.addEventListener('change', () => {
      const visible = getFiltered();
      if (masterChk.checked) visible.forEach((c) => selectedIds.add(c.id));
      else visible.forEach((c) => selectedIds.delete(c.id));
      renderTable();
    });

    function buildQuickEditRow(course) {
      const tr = el('tr', 'bg-light-surface-container-low/80');
      const td = el('td', 'p-4 border-t border-b border-light-primary/30');
      td.colSpan = 9;

      const wrap = el('div', 'flex flex-col gap-3');
      wrap.appendChild(el('div', 'font-label text-[11px] font-bold uppercase tracking-wider text-light-primary', `Quick Edit — Course #${course.id}`));

      const grid = el('div', 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3');

      const mkField = (labelTxt, inputEl) => {
        const lbl = el('label', 'flex flex-col gap-1');
        lbl.append(el('span', 'text-[11px] font-label text-light-on-surface-variant', labelTxt), inputEl);
        return lbl;
      };

      const titleInp = el('input', 'px-2.5 py-1.5 rounded border border-light-outline-variant bg-white text-[12px]');
      titleInp.type = 'text';
      titleInp.value = course.title || '';

      const catInp = el('select', 'px-2.5 py-1.5 rounded border border-light-outline-variant bg-white text-[12px]');
      [['ecommerce', 'E-Commerce'], ['digital', 'Digital Skills'], ['programming', 'Programming & Web'], ['it', 'IT & Certificates']].forEach(([v, t]) => {
        const o = document.createElement('option');
        o.value = v;
        o.textContent = t;
        if (String(course.category || '').toLowerCase() === v) o.selected = true;
        catInp.appendChild(o);
      });

      const feeInp = el('input', 'px-2.5 py-1.5 rounded border border-light-outline-variant bg-white text-[12px] tabular-nums');
      feeInp.type = 'number';
      feeInp.min = '0';
      feeInp.value = String(course.base_fee_pkr || 0);

      const ratingInp = el('input', 'px-2.5 py-1.5 rounded border border-light-outline-variant bg-white text-[12px] tabular-nums');
      ratingInp.type = 'number';
      ratingInp.step = '0.1';
      ratingInp.min = '1';
      ratingInp.max = '5';
      ratingInp.value = String(course.rating || 4.8);

      grid.append(
        mkField('Course Title', titleInp),
        mkField('Category', catInp),
        mkField('Base Fee (PKR)', feeInp),
        mkField('Star Rating (1.0–5.0)', ratingInp)
      );

      const flagsRow = el('div', 'flex flex-wrap items-center gap-4 pt-1 text-[12px]');
      const mkChk = (labelTxt, checked) => {
        const lbl = el('label', 'inline-flex items-center gap-1.5 cursor-pointer');
        const c = document.createElement('input');
        c.type = 'checkbox';
        c.className = 'rounded';
        c.checked = Boolean(checked);
        lbl.append(c, el('span', '', labelTxt));
        return { lbl, chk: c };
      };
      const pubChk = mkChk('Published (Visible on Site)', Boolean(course.is_active));
      const starsChk = mkChk('Show Stars', course.show_stars !== 0);
      const odChk = mkChk('Online Day', course.online_day !== 0);
      const onChk = mkChk('Online Night', course.online_night !== 0);
      const pdChk = mkChk('Physical Day', course.physical_day !== 0);
      const peChk = mkChk('Physical Evening', Boolean(course.physical_evening));
      flagsRow.append(pubChk.lbl, starsChk.lbl, odChk.lbl, onChk.lbl, pdChk.lbl, peChk.lbl);

      const btns = el('div', 'flex items-center gap-2 pt-1');
      const saveBtn = el('button', 'px-3.5 py-1.5 rounded bg-light-primary text-white font-label text-[12px] font-semibold', 'Update Course');
      saveBtn.type = 'button';
      const cancelBtn = el('button', 'px-3 py-1.5 rounded border border-light-outline-variant bg-white text-light-on-surface font-label text-[12px]', 'Cancel');
      cancelBtn.type = 'button';
      const fullEditBtn = el('button', 'ms-auto px-3 py-1.5 rounded text-light-secondary font-label text-[12px] font-semibold hover:underline', 'Open Full Editor (Videos, Tiers & SEO) →');
      fullEditBtn.type = 'button';

      cancelBtn.addEventListener('click', () => {
        quickEditId = null;
        renderTable();
      });
      fullEditBtn.addEventListener('click', () => {
        quickEditId = null;
        openFullEditor(course.id);
      });
      saveBtn.addEventListener('click', async () => {
        saveBtn.disabled = true;
        saveBtn.textContent = 'Saving...';
        try {
          await window.TGIApi.adminUpdateCourse(course.id, {
            title: titleInp.value.trim() || course.title,
            category: catInp.value,
            base_fee_pkr: Number(feeInp.value || 0),
            rating: Number(ratingInp.value || 4.8),
            show_stars: starsChk.chk.checked,
            is_active: pubChk.chk.checked,
            online_day: odChk.chk.checked,
            online_night: onChk.chk.checked,
            physical_day: pdChk.chk.checked,
            physical_evening: peChk.chk.checked
          });
          quickEditId = null;
          showToast(`Quick updated "${titleInp.value.trim() || course.title}".`);
          await refreshEverything();
        } catch (err) {
          saveBtn.disabled = false;
          saveBtn.textContent = 'Update Course';
          showToast(err.message || 'Quick update failed.', true);
        }
      });

      btns.append(saveBtn, cancelBtn, fullEditBtn);
      wrap.append(grid, flagsRow, btns);
      td.appendChild(wrap);
      tr.appendChild(td);
      return tr;
    }

    function renderTable() {
      updateTabCounts();
      const rows = getFiltered();
      tbody.textContent = '';

      masterChk.checked = rows.length > 0 && rows.every((c) => selectedIds.has(c.id));
      countText.textContent = `Showing ${rows.length} of ${allCourses.length} course(s)`;
      selectedText.textContent = selectedIds.size ? `${selectedIds.size} selected` : '';

      if (isLoading && !allCourses.length) {
        const tr = document.createElement('tr');
        const td = el('td', 'px-4 py-8 text-center text-light-on-surface-variant', 'Loading course catalog...');
        td.colSpan = 9;
        tr.appendChild(td);
        tbody.appendChild(tr);
        return;
      }

      if (!rows.length) {
        const tr = document.createElement('tr');
        const td = el('td', 'px-4 py-8 text-center text-light-on-surface-variant', 'No courses match the current filter.');
        td.colSpan = 9;
        tr.appendChild(td);
        tbody.appendChild(tr);
        return;
      }

      rows.forEach((course) => {
        if (quickEditId === course.id) {
          tbody.appendChild(buildQuickEditRow(course));
          return;
        }

        const st = getCourseStatus(course);
        const tr = el('tr', 'group hover:bg-light-surface-container-low/50 transition-colors');

        // Checkbox
        const tdChk = el('td', 'px-3 py-2.5 align-top');
        const chk = document.createElement('input');
        chk.type = 'checkbox';
        chk.className = 'rounded mt-1';
        chk.checked = selectedIds.has(course.id);
        chk.addEventListener('change', () => {
          if (chk.checked) selectedIds.add(course.id);
          else selectedIds.delete(course.id);
          selectedText.textContent = selectedIds.size ? `${selectedIds.size} selected` : '';
          masterChk.checked = rows.length > 0 && rows.every((c) => selectedIds.has(c.id));
        });
        tdChk.appendChild(chk);

        // Thumbnail
        const tdImg = el('td', 'px-2 py-2.5 align-top');
        const tUrl = safeUrl(course.thumbnail_url);
        if (tUrl) {
          const img = document.createElement('img');
          img.src = tUrl;
          img.alt = course.title || 'Course thumbnail';
          img.loading = 'lazy';
          img.className = 'w-12 h-9 rounded object-cover border border-light-outline-variant bg-light-surface-container-low';
          tdImg.appendChild(img);
        } else {
          const ph = el('div', 'w-12 h-9 rounded border border-light-outline-variant bg-light-surface-container-low flex items-center justify-center text-light-on-surface-variant text-[10px]', 'No img');
          tdImg.appendChild(ph);
        }

        // Name + WooCommerce Row Actions
        const tdName = el('td', 'px-3 py-2.5 align-top');
        const titleBtn = el('button', 'text-left font-title text-[13px] font-semibold text-light-primary hover:underline leading-snug', course.title || `Course #${course.id}`);
        titleBtn.type = 'button';
        titleBtn.addEventListener('click', () => openFullEditor(course.id));
        tdName.appendChild(titleBtn);
        if (course.title_ur) {
          const urDiv = el('div', 'text-[11px] text-light-on-surface-variant truncate max-w-[260px]', course.title_ur);
          urDiv.dir = 'rtl';
          tdName.appendChild(urDiv);
        }
        const actions = el('div', 'flex flex-wrap items-center gap-x-2 gap-y-0.5 pt-1 text-[11px] text-light-on-surface-variant');
        actions.appendChild(el('span', 'tabular-nums opacity-80', `ID: ${course.id}`));

        const mkAct = (label, cls, fn) => {
          const b = el('button', cls, label);
          b.type = 'button';
          b.addEventListener('click', fn);
          return b;
        };
        actions.append(
          el('span', 'opacity-40', '|'),
          mkAct('Edit', 'text-light-primary hover:underline font-medium', () => openFullEditor(course.id)),
          el('span', 'opacity-40', '|'),
          mkAct('Quick Edit', 'text-light-secondary hover:underline font-medium', () => { quickEditId = course.id; renderTable(); }),
          el('span', 'opacity-40', '|'),
          mkAct('Duplicate', 'text-light-on-surface hover:underline', () => duplicateCourse(course))
        );
        const viewA = el('a', 'text-light-on-surface hover:underline', 'View');
        viewA.href = `/admissions-registration/AdmissionsRegistration.html?course=${encodeURIComponent(course.id)}`;
        viewA.target = '_blank';
        viewA.rel = 'noopener noreferrer';
        actions.append(el('span', 'opacity-40', '|'), viewA);

        actions.append(
          el('span', 'opacity-40', '|'),
          mkAct(course.is_archived ? 'Restore' : 'Archive', 'text-warning hover:underline', () => archiveOrRestore(course))
        );
        actions.append(el('span', 'opacity-40', '|'));
        if (confirmDeleteId === course.id) {
          actions.append(
            mkAct('Confirm Delete', 'text-light-error font-bold hover:underline', () => deleteCourse(course)),
            mkAct('Cancel', 'text-light-on-surface-variant hover:underline', () => { confirmDeleteId = null; renderTable(); })
          );
        } else {
          actions.append(mkAct('Delete', 'text-light-error hover:underline', () => { confirmDeleteId = course.id; renderTable(); }));
        }
        tdName.appendChild(actions);

        // Category
        const tdCat = el('td', 'px-3 py-2.5 align-top text-light-on-surface whitespace-nowrap', CATEGORY_LABELS[String(course.category || '').toLowerCase()] || course.category_label || course.category || '—');

        // Price / Tiers
        const rng = getCoursePriceRange(course);
        const tdPrice = el('td', 'px-3 py-2.5 align-top tabular-nums whitespace-nowrap');
        const pTxt = rng.min === rng.max
          ? `Rs. ${rng.min.toLocaleString()}`
          : `Rs. ${rng.min.toLocaleString()} – ${rng.max.toLocaleString()}`;
        tdPrice.appendChild(el('div', 'font-medium text-light-on-surface', pTxt));
        tdPrice.appendChild(el('div', 'text-[11px] text-light-on-surface-variant', `${rng.count || 0} tier${rng.count === 1 ? '' : 's'}`));

        // Schedule Flags
        const modes = [];
        if (course.online_day !== 0) modes.push('Online Day');
        if (course.online_night !== 0) modes.push('Online Night');
        if (course.physical_day !== 0) modes.push('Campus Day');
        if (course.physical_evening) modes.push('Campus Eve');
        const tdModes = el('td', 'px-3 py-2.5 align-top text-[11px] text-light-on-surface-variant max-w-[160px]', modes.length ? modes.join(' · ') : 'None');

        // Videos Status
        const vids = [];
        if (course.how_to_join_video_url) vids.push('Join');
        if (course.benefits_toc_video_url) vids.push('Benefits');
        if (course.feature_video_url) vids.push('Feature');
        if (course.policy_video_url) vids.push('Policy');
        const tdVids = el('td', 'px-3 py-2.5 align-top whitespace-nowrap');
        tdVids.appendChild(el('span', vids.length ? 'text-[11px] text-success font-medium' : 'text-[11px] text-light-on-surface-variant opacity-70', vids.length ? vids.join(' · ') : 'None'));

        // Status (1-click toggle between Published and Draft)
        const tdStatus = el('td', 'px-3 py-2.5 align-top whitespace-nowrap');
        if (st === 'ARCHIVED') {
          tdStatus.appendChild(el('span', 'text-[11px] font-semibold text-warning', 'Archived'));
        } else {
          const stBtn = el(
            'button',
            st === 'PUBLISHED'
              ? 'px-2 py-0.5 rounded bg-success-container text-on-success-container font-label text-[11px] font-semibold hover:opacity-85'
              : 'px-2 py-0.5 rounded bg-light-surface-container-low border border-light-outline-variant text-light-on-surface-variant font-label text-[11px] font-semibold hover:text-light-on-surface',
            st === 'PUBLISHED' ? 'Published' : 'Draft'
          );
          stBtn.type = 'button';
          stBtn.title = 'Click to toggle Published / Draft';
          stBtn.addEventListener('click', () => togglePublish(course));
          tdStatus.appendChild(stBtn);
        }

        // Rating
        const tdRate = el('td', 'px-3 py-2.5 align-top whitespace-nowrap tabular-nums text-[12px]');
        tdRate.textContent = course.show_stars !== 0 ? `★ ${Number(course.rating || 4.8).toFixed(1)}` : 'Hidden';

        tr.append(tdChk, tdImg, tdName, tdCat, tdPrice, tdModes, tdVids, tdStatus, tdRate);
        tbody.appendChild(tr);
      });
    }

    function renderAll() {
      renderTable();
    }

    async function loadCourses() {
      isLoading = true;
      renderTable();
      try {
        const res = await window.TGIApi.adminOverview();
        allCourses = Array.isArray(res?.data?.courses) ? res.data.courses : [];
      } catch (err) {
        showToast(err.message || 'Could not load course listing.', true);
      } finally {
        isLoading = false;
        renderTable();
      }
    }

    async function refreshEverything() {
      await loadCourses();
      const syncBtn = document.getElementById('adminSyncBtn');
      if (syncBtn) syncBtn.click();
    }

    // Re-load when admin clicks Courses & Packages tab or saves/imports courses
    document.querySelectorAll('[data-admin-tab="pricing"]').forEach((tab) => {
      tab.addEventListener('click', () => loadCourses());
    });
    document.getElementById('createCourseForm')?.addEventListener('submit', () => {
      setTimeout(loadCourses, 600);
    });
    document.getElementById('saveCourseAndPackagesBtn')?.addEventListener('click', () => {
      setTimeout(loadCourses, 700);
    });
    document.getElementById('addCourseTierBtn')?.addEventListener('click', () => {
      setTimeout(loadCourses, 600);
    });

    loadCourses();
  }

  waitForAdmin(initCourseCatalog);
})();
