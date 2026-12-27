/* The Grapes Institute — Shared E-Commerce Course Cart, Slide-Over Drawer & Live Signup Course Storefront */
(() => {
  'use strict';

  const STORAGE_KEY = 'tgi_course_cart_v1';
  const SCHEDULE_OPTIONS = [
    { value: 'ONLINE|DAY', label: 'Online · Day' },
    { value: 'ONLINE|NIGHT', label: 'Online · Night' },
    { value: 'PHYSICAL|DAY', label: 'Campus · Day' },
    { value: 'PHYSICAL|EVENING', label: 'Campus · Evening' }
  ];

  let catalogCache = [];
  let catalogPromise = null;
  const listeners = new Set();
  let drawerEl = null;
  let drawerBodyEl = null;
  let drawerSubtotalEl = null;
  let drawerCountEl = null;
  let drawerCheckoutBtn = null;
  let drawerClearBtn = null;
  let toastEl = null;
  let toastTimer = null;

  function isMobilePath() {
    return window.location.pathname.toLowerCase().includes('mobile');
  }

  function safeThumbUrl(raw) {
    const val = String(raw || '').trim();
    if (!val) return '';
    if (/^https?:\/\//i.test(val) || (val.startsWith('/') && !val.startsWith('//'))) return val;
    return '';
  }

  function formatPkr(amount) {
    const n = Number(amount || 0);
    return `Rs. ${Number.isFinite(n) ? Math.round(n).toLocaleString() : '0'}`;
  }

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function createCourseThumb(course, className) {
    const wrap = el('div', `relative overflow-hidden bg-light-surface-container-low ${className || 'aspect-[16/10] w-full'}`);
    const fallback = el('div', 'absolute inset-0 flex flex-col items-center justify-center gap-1 bg-gradient-to-br from-light-primary/10 via-light-surface-container-low to-light-secondary/10 text-light-primary px-3 text-center');
    const ico = el('span', 'material-symbols-outlined text-[28px] opacity-80', course?.icon || 'school');
    ico.setAttribute('aria-hidden', 'true');
    const lbl = el('span', 'text-[11px] font-medium text-light-on-surface-variant line-clamp-1', course?.category_label || course?.title || 'Program');
    fallback.append(ico, lbl);
    wrap.appendChild(fallback);

    const src = safeThumbUrl(course?.thumbnail_url || course?.thumb);
    if (src) {
      const img = document.createElement('img');
      img.src = src;
      img.alt = `${course?.title || course?.name || 'Course'} thumbnail`;
      img.referrerPolicy = 'no-referrer';
      img.loading = 'lazy';
      img.className = 'relative z-10 w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.03]';
      img.addEventListener('error', () => {
        img.remove();
      });
      wrap.appendChild(img);
    }
    return wrap;
  }

  function readStorage() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const seen = new Set();
      const clean = [];
      for (const item of parsed) {
        const cid = Number(item?.course_id || 0);
        if (!Number.isInteger(cid) || cid <= 0 || seen.has(cid)) continue;
        seen.add(cid);
        clean.push({
          course_id: cid,
          package_id: item?.package_id ? Number(item.package_id) : null,
          study_mode: item?.study_mode === 'PHYSICAL' ? 'PHYSICAL' : 'ONLINE',
          shift_slot: ['DAY', 'NIGHT', 'EVENING'].includes(item?.shift_slot) ? item.shift_slot : 'DAY'
        });
      }
      return clean;
    } catch {
      return [];
    }
  }

  let cartItems = readStorage();

  function writeStorage() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cartItems));
    } catch {}
  }

  function getActivePackages(course) {
    if (!course || !Array.isArray(course.packages)) return [];
    return course.packages.filter((p) => p && p.is_active !== 0 && p.is_active !== false);
  }

  function resolveCourse(courseId) {
    return catalogCache.find((c) => Number(c.id) === Number(courseId)) || null;
  }

  function resolvePackage(course, packageId) {
    const pkgs = getActivePackages(course);
    if (!pkgs.length) return null;
    if (packageId) {
      const hit = pkgs.find((p) => Number(p.id) === Number(packageId));
      if (hit) return hit;
    }
    return pkgs.find((p) => p.is_featured) || pkgs[0];
  }

  function getDetailedItems() {
    return cartItems.map((item) => {
      const course = resolveCourse(item.course_id);
      const pkg = resolvePackage(course, item.package_id);
      const feePkr = pkg ? Number(pkg.fee_pkr || 0) : Number(course?.base_fee_pkr || 0);
      return {
        ...item,
        course,
        pkg,
        package_id: pkg ? Number(pkg.id) : item.package_id,
        title: course
          ? (window.TGI_I18N ? window.TGI_I18N.translateCourseField(course, 'title') : course.title)
          : `Course #${item.course_id}`,
        package_name: pkg
          ? (window.TGI_I18N ? window.TGI_I18N.translatePkgField(pkg, 'tier_name') : pkg.tier_name)
          : 'Standard',
        fee_pkr: Number.isFinite(feePkr) ? feePkr : 0
      };
    });
  }

  function getSubtotal() {
    return getDetailedItems().reduce((sum, x) => sum + Number(x.fee_pkr || 0), 0);
  }

  function isOnSignupPage() {
    const p = String(window.location.pathname || '').toLowerCase();
    return p.includes('admissionsregistration');
  }

  function getCheckoutUrl(overrideCourseId, overridePkgId) {
    const base = isMobilePath()
      ? '../admissions-registration-mobile/AdmissionsRegistrationMobile.html'
      : '../admissions-registration/AdmissionsRegistration.html';
    const curQs = new URLSearchParams(window.location.search);
    const ref = (curQs.get('ref') || '').trim();
    const outQs = new URLSearchParams();
    if (ref) outQs.set('ref', ref);
    const cid = overrideCourseId || (cartItems.length > 0 ? cartItems[0].course_id : null);
    const pid = overridePkgId !== undefined ? overridePkgId : (cartItems.length > 0 ? cartItems[0].package_id : null);
    if (cid) {
      outQs.set('course', String(cid));
      if (pid) outQs.set('pkg', String(pid));
    }
    const qsStr = outQs.toString();
    return `${base}${qsStr ? `?${qsStr}` : ''}`;
  }

  function updateHeaderBadges() {
    const count = cartItems.length;
    document.querySelectorAll('[data-tgi-cart-count]').forEach((node) => {
      node.textContent = String(count);
      node.classList.toggle('hidden', count === 0);
    });
    document.querySelectorAll('[data-tgi-cart-btn]').forEach((btn) => {
      btn.setAttribute('aria-label', count > 0 ? `Open course cart (${count} selected)` : 'Open course cart');
    });
  }

  function notify() {
    writeStorage();
    updateHeaderBadges();
    renderDrawer();
    const detailed = getDetailedItems();
    listeners.forEach((fn) => {
      try { fn(detailed); } catch {}
    });
  }

  function showToast(message, showViewBtn = true) {
    if (!toastEl) {
      toastEl = el('div', 'fixed bottom-5 right-5 z-[95] hidden max-w-[340px] rounded-lg bg-light-on-surface text-white shadow-xl px-4 py-3 flex items-center justify-between gap-3 text-[13px]');
      toastEl.setAttribute('role', 'status');
      toastEl.setAttribute('aria-live', 'polite');
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = '';
    toastEl.appendChild(el('span', 'font-medium leading-snug', message));
    if (showViewBtn) {
      const btn = el('button', 'shrink-0 px-2.5 py-1 rounded bg-white text-light-on-surface font-label text-[12px] font-semibold hover:opacity-90 whitespace-nowrap', 'View Cart');
      btn.type = 'button';
      btn.addEventListener('click', () => {
        toastEl.classList.add('hidden');
        openDrawer();
      });
      toastEl.appendChild(btn);
    }
    toastEl.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.classList.add('hidden');
    }, 3200);
  }

  async function ensureCatalog(forceRefresh = false) {
    if (!forceRefresh && catalogCache.length) return catalogCache;
    if (!forceRefresh && catalogPromise) return catalogPromise;
    catalogPromise = (async () => {
      try {
        if (window.TGIApi && typeof window.TGIApi.getCourses === 'function') {
          const res = await window.TGIApi.getCourses();
          catalogCache = Array.isArray(res?.data?.courses) ? res.data.courses : [];
        } else {
          const r = await fetch('/api/v1/courses', { cache: 'no-store' });
          const j = await r.json();
          catalogCache = Array.isArray(j?.data?.courses) ? j.data.courses : [];
        }
        // Drop any stale course IDs that no longer exist on the server
        if (catalogCache.length) {
          const validIds = new Set(catalogCache.map((c) => Number(c.id)));
          const before = cartItems.length;
          cartItems = cartItems.filter((it) => validIds.has(Number(it.course_id)));
          if (cartItems.length !== before) writeStorage();
        }
      } catch {
        // Keep existing cache on transient network errors
      } finally {
        catalogPromise = null;
      }
      updateHeaderBadges();
      renderDrawer();
      listeners.forEach((fn) => {
        try { fn(getDetailedItems()); } catch {}
      });
      return catalogCache;
    })();
    return catalogPromise;
  }

  function addItem(courseId, opts = {}) {
    const cid = Number(courseId || 0);
    if (!Number.isInteger(cid) || cid <= 0) return;
    const course = resolveCourse(cid);
    const pkg = resolvePackage(course, opts.package_id);
    const mode = opts.study_mode === 'PHYSICAL' ? 'PHYSICAL' : 'ONLINE';
    const slot = ['DAY', 'NIGHT', 'EVENING'].includes(opts.shift_slot) ? opts.shift_slot : 'DAY';

    const existing = cartItems.find((x) => Number(x.course_id) === cid);
    let resolvedPkgId = pkg ? Number(pkg.id) : (opts.package_id ? Number(opts.package_id) : null);
    if (existing) {
      if (opts.package_id !== undefined) existing.package_id = resolvedPkgId;
      if (opts.study_mode !== undefined) existing.study_mode = mode;
      if (opts.shift_slot !== undefined) existing.shift_slot = slot;
      resolvedPkgId = existing.package_id || null;
      notify();
      if (!opts.noRedirect && !opts.silent && !isOnSignupPage()) {
        window.location.href = getCheckoutUrl(cid, resolvedPkgId);
        return;
      }
      if (!opts.silent) showToast(`Updated ${course?.title || 'course'} in cart`, opts.showViewBtn !== false);
      return;
    }

    if (cartItems.length >= 12) {
      showToast('Maximum 12 courses can be added per application.', false);
      return;
    }

    cartItems.push({
      course_id: cid,
      package_id: resolvedPkgId,
      study_mode: mode,
      shift_slot: slot
    });
    notify();
    if (!opts.noRedirect && !opts.silent && !isOnSignupPage()) {
      window.location.href = getCheckoutUrl(cid, resolvedPkgId);
      return;
    }
    if (!opts.silent) showToast(`Added ${course?.title || 'course'} to cart`, opts.showViewBtn !== false);
  }

  function removeItem(courseId) {
    const cid = Number(courseId || 0);
    const prev = cartItems.length;
    cartItems = cartItems.filter((x) => Number(x.course_id) !== cid);
    if (cartItems.length !== prev) notify();
  }

  function updateItem(courseId, patch = {}) {
    const cid = Number(courseId || 0);
    const item = cartItems.find((x) => Number(x.course_id) === cid);
    if (!item) return;
    if (patch.package_id !== undefined) item.package_id = patch.package_id ? Number(patch.package_id) : null;
    if (patch.study_mode !== undefined) item.study_mode = patch.study_mode === 'PHYSICAL' ? 'PHYSICAL' : 'ONLINE';
    if (patch.shift_slot !== undefined) item.shift_slot = ['DAY', 'NIGHT', 'EVENING'].includes(patch.shift_slot) ? patch.shift_slot : 'DAY';
    notify();
  }

  function toggleItem(courseId, opts = {}) {
    if (hasCourse(courseId)) {
      removeItem(courseId);
      if (!opts.silent) showToast('Removed course from cart', false);
      return false;
    }
    addItem(courseId, opts);
    return true;
  }

  function hasCourse(courseId) {
    return cartItems.some((x) => Number(x.course_id) === Number(courseId));
  }

  function clear() {
    cartItems = [];
    notify();
  }

  function ensureDrawer() {
    if (drawerEl) return;
    drawerEl = el('div', 'fixed inset-0 z-[90] hidden');
    drawerEl.setAttribute('role', 'dialog');
    drawerEl.setAttribute('aria-modal', 'true');
    drawerEl.setAttribute('aria-label', 'Selected Courses Cart');

    const backdrop = el('div', 'absolute inset-0 bg-black/45 transition-opacity');
    backdrop.addEventListener('click', closeDrawer);

    const panel = el('aside', 'absolute inset-y-0 right-0 w-full max-w-[430px] bg-light-surface-container-lowest shadow-2xl flex flex-col border-l border-light-outline-variant');

    const header = el('div', 'px-5 py-4 border-b border-light-outline-variant flex items-center justify-between gap-3');
    const titleWrap = el('div', 'flex items-center gap-2');
    const title = el('h2', 'font-title text-title-lg text-light-on-surface', 'Course Cart');
    drawerCountEl = el('span', 'text-[13px] font-medium text-light-on-surface-variant tabular-nums', '(0)');
    titleWrap.append(title, drawerCountEl);
    const closeBtn = el('button', 'w-9 h-9 rounded-md border border-light-outline-variant bg-white text-light-on-surface flex items-center justify-center hover:bg-light-surface-container-low focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close cart');
    const closeIco = el('span', 'material-symbols-outlined text-[20px]', 'close');
    closeIco.setAttribute('aria-hidden', 'true');
    closeBtn.appendChild(closeIco);
    closeBtn.addEventListener('click', closeDrawer);
    header.append(titleWrap, closeBtn);

    drawerBodyEl = el('div', 'flex-1 overflow-y-auto px-5 py-4 flex flex-col gap-3');

    const footer = el('div', 'px-5 py-4 border-t border-light-outline-variant bg-light-surface-container-low flex flex-col gap-3');
    const sumRow = el('div', 'flex items-baseline justify-between gap-3');
    sumRow.appendChild(el('span', 'text-[13px] font-medium text-light-on-surface-variant', 'Estimated Subtotal'));
    drawerSubtotalEl = el('span', 'font-title text-title-lg text-light-on-surface tabular-nums font-semibold', 'Rs. 0');
    sumRow.appendChild(drawerSubtotalEl);

    const actionsRow = el('div', 'flex items-center gap-2');
    drawerClearBtn = el('button', 'px-3.5 py-2.5 rounded border border-light-outline-variant bg-white text-light-on-surface-variant font-label text-[13px] hover:border-light-error hover:text-light-error transition-colors whitespace-nowrap', 'Clear');
    drawerClearBtn.type = 'button';
    drawerClearBtn.addEventListener('click', () => clear());

    drawerCheckoutBtn = el('a', 'flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded bg-light-primary text-light-on-primary font-label text-[13px] font-semibold hover:bg-light-primary-container transition-colors whitespace-nowrap', 'Proceed to Checkout');
    drawerCheckoutBtn.href = getCheckoutUrl();
    actionsRow.append(drawerClearBtn, drawerCheckoutBtn);
    footer.append(sumRow, actionsRow);

    panel.append(header, drawerBodyEl, footer);
    drawerEl.append(backdrop, panel);
    document.body.appendChild(drawerEl);

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && drawerEl && !drawerEl.classList.contains('hidden')) closeDrawer();
    });
  }

  function renderDrawer() {
    if (!drawerEl || !drawerBodyEl) return;
    const items = getDetailedItems();
    drawerCountEl.textContent = `(${items.length})`;
    drawerSubtotalEl.textContent = formatPkr(getSubtotal());
    drawerCheckoutBtn.href = getCheckoutUrl();
    const isSignupPage = window.location.pathname.toLowerCase().includes('admissionsregistration');
    drawerCheckoutBtn.textContent = isSignupPage ? 'Continue to Details' : 'Proceed to Checkout';
    if (isSignupPage) {
      drawerCheckoutBtn.onclick = (ev) => {
        ev.preventDefault();
        closeDrawer();
        document.getElementById('regForm')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      };
    } else {
      drawerCheckoutBtn.onclick = null;
    }

    drawerClearBtn.classList.toggle('hidden', items.length === 0);
    drawerCheckoutBtn.classList.toggle('opacity-50', items.length === 0);
    drawerCheckoutBtn.classList.toggle('pointer-events-none', items.length === 0);

    drawerBodyEl.textContent = '';
    if (!items.length) {
      const empty = el('div', 'py-12 px-4 flex flex-col items-center text-center gap-3');
      const ico = el('span', 'material-symbols-outlined text-[40px] text-light-on-surface-variant opacity-50', 'shopping_bag');
      ico.setAttribute('aria-hidden', 'true');
      empty.append(
        ico,
        el('div', 'font-title text-title-md text-light-on-surface', 'Your course cart is empty'),
        el('p', 'text-[13px] text-light-on-surface-variant max-w-[260px]', 'Select one or more courses from the catalog to build your admission package and proceed to checkout.')
      );
      drawerBodyEl.appendChild(empty);
      return;
    }

    items.forEach((it) => {
      const card = el('div', 'flex gap-3 pb-3 border-b border-light-outline-variant last:border-b-0');
      const thumb = createCourseThumb(it.course, 'w-20 h-20 rounded shrink-0');
      const body = el('div', 'flex-1 min-w-0 flex flex-col gap-1.5');
      const topRow = el('div', 'flex items-start justify-between gap-2');
      topRow.appendChild(el('div', 'font-title text-[14px] font-semibold text-light-on-surface leading-snug line-clamp-2', it.title));
      const rmBtn = el('button', 'shrink-0 w-7 h-7 rounded text-light-on-surface-variant hover:text-light-error hover:bg-light-error-container/50 flex items-center justify-center', '');
      rmBtn.type = 'button';
      rmBtn.setAttribute('aria-label', `Remove ${it.title}`);
      const rmIco = el('span', 'material-symbols-outlined text-[16px]', 'delete');
      rmIco.setAttribute('aria-hidden', 'true');
      rmBtn.appendChild(rmIco);
      rmBtn.addEventListener('click', () => removeItem(it.course_id));
      topRow.appendChild(rmBtn);
      body.appendChild(topRow);

      const pkgs = getActivePackages(it.course);
      if (pkgs.length > 1) {
        const pSel = el('select', 'w-full px-2 py-1 rounded border border-light-outline-variant bg-white text-[12px] text-light-on-surface');
        pSel.setAttribute('aria-label', `Package for ${it.title}`);
        pkgs.forEach((p) => {
          const opt = document.createElement('option');
          opt.value = String(p.id);
          const nm = window.TGI_I18N ? window.TGI_I18N.translatePkgField(p, 'tier_name') : p.tier_name;
          opt.textContent = `${nm} — ${formatPkr(p.fee_pkr)}`;
          if (Number(p.id) === Number(it.package_id)) opt.selected = true;
          pSel.appendChild(opt);
        });
        pSel.addEventListener('change', () => updateItem(it.course_id, { package_id: Number(pSel.value) }));
        body.appendChild(pSel);
      } else {
        body.appendChild(el('div', 'text-[12px] text-light-on-surface-variant', it.package_name));
      }

      const bottomRow = el('div', 'flex items-center justify-between gap-2');
      const sSel = el('select', 'px-2 py-1 rounded border border-light-outline-variant bg-white text-[11px] text-light-on-surface-variant');
      sSel.setAttribute('aria-label', `Schedule for ${it.title}`);
      const curSched = `${it.study_mode}|${it.shift_slot}`;
      SCHEDULE_OPTIONS.forEach((so) => {
        const opt = document.createElement('option');
        opt.value = so.value;
        opt.textContent = so.label;
        if (so.value === curSched) opt.selected = true;
        sSel.appendChild(opt);
      });
      sSel.addEventListener('change', () => {
        const [m, sl] = sSel.value.split('|');
        updateItem(it.course_id, { study_mode: m, shift_slot: sl });
      });
      const priceEl = el('span', 'font-label text-[13px] font-semibold text-light-primary tabular-nums whitespace-nowrap', formatPkr(it.fee_pkr));
      bottomRow.append(sSel, priceEl);
      body.appendChild(bottomRow);

      card.append(thumb, body);
      drawerBodyEl.appendChild(card);
    });
  }

  function openDrawer() {
    ensureDrawer();
    renderDrawer();
    drawerEl.classList.remove('hidden');
    if (!catalogCache.length) ensureCatalog();
  }

  function closeDrawer() {
    if (drawerEl) drawerEl.classList.add('hidden');
  }

  // Mount interactive header cart buttons anywhere tagged with [data-tgi-cart-btn]
  function wireCartButtons() {
    document.querySelectorAll('[data-tgi-cart-btn]').forEach((btn) => {
      if (btn.dataset.tgiCartWired) return;
      btn.dataset.tgiCartWired = '1';
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        openDrawer();
      });
    });
    updateHeaderBadges();
  }

  // ── SIGNUP PAGE: E-COMMERCE THUMBNAIL COURSE STOREFRONT ────────────────────
  function mountSignupCourseCatalog(mountEl, opts = {}) {
    if (!mountEl) return null;
    mountEl.textContent = '';

    let activeCat = 'all';
    let searchQuery = '';
    const selectedPkgByCourse = new Map();

    // Sync initial URL query selection (?course=&pkg=) into cart automatically
    const qs = new URLSearchParams(window.location.search);
    const paramCourse = (qs.get('course') || '').trim();
    const paramPkg = (qs.get('pkg') || '').trim();

    const wrap = el('div', 'flex flex-col gap-4');

    // Top bar: heading + search + category filter tabs
    const headRow = el('div', 'flex flex-wrap items-end justify-between gap-3');
    const titleBox = el('div', 'flex flex-col gap-0.5');
    const headingEl = el('h2', 'font-title text-title-lg text-light-on-surface', 'Suggested Courses You Can Also Add');
    const subEl = el('p', 'text-[13px] text-light-on-surface-variant', 'Optional — add extra courses to your current admission order in one tap.');
    titleBox.append(headingEl, subEl);
    headRow.appendChild(titleBox);

    const searchWrap = el('div', 'relative w-full sm:w-[240px]');
    const sIco = el('span', 'material-symbols-outlined text-[18px] text-light-on-surface-variant absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none', 'search');
    sIco.setAttribute('aria-hidden', 'true');
    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.placeholder = 'Search courses...';
    searchInput.className = 'w-full pl-9 pr-3 py-2 rounded border border-light-outline-variant bg-white text-[13px] text-light-on-surface focus:outline-none focus:border-light-primary focus:ring-2 focus:ring-light-primary/20';
    searchInput.addEventListener('input', () => {
      searchQuery = (searchInput.value || '').trim().toLowerCase();
      renderGrid();
    });
    searchWrap.append(sIco, searchInput);
    headRow.appendChild(searchWrap);
    wrap.appendChild(headRow);

    const filterBar = el('div', 'flex items-center gap-1.5 overflow-x-auto pb-1');
    wrap.appendChild(filterBar);

    const grid = el('div', 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 items-stretch');
    wrap.appendChild(grid);

    const videoMount = el('div', 'hidden');
    videoMount.id = 'regCourseVideoMount';
    wrap.appendChild(videoMount);

    mountEl.appendChild(wrap);

    function renderFilters() {
      filterBar.textContent = '';
      const cats = new Map();
      catalogCache.forEach((c) => {
        const key = String(c.category || c.category_label || '').trim().toLowerCase();
        if (!key) return;
        const label = window.TGI_I18N ? window.TGI_I18N.translatePhrase(c.category_label || c.category) : (c.category_label || c.category);
        if (!cats.has(key)) cats.set(key, label);
      });
      const allTab = el('button', `px-3 py-1.5 rounded-md text-[12px] font-label whitespace-nowrap shrink-0 transition-colors ${activeCat === 'all' ? 'bg-light-primary text-white' : 'bg-light-surface-container-low text-light-on-surface-variant hover:text-light-on-surface'}`, 'All Programs');
      allTab.type = 'button';
      allTab.addEventListener('click', () => {
        activeCat = 'all';
        renderFilters();
        renderGrid();
      });
      filterBar.appendChild(allTab);

      cats.forEach((label, key) => {
        const tab = el('button', `px-3 py-1.5 rounded-md text-[12px] font-label whitespace-nowrap shrink-0 transition-colors ${activeCat === key ? 'bg-light-primary text-white' : 'bg-light-surface-container-low text-light-on-surface-variant hover:text-light-on-surface'}`, label);
        tab.type = 'button';
        tab.addEventListener('click', () => {
          activeCat = key;
          renderFilters();
          renderGrid();
        });
        filterBar.appendChild(tab);
      });
    }

    function renderGrid() {
      grid.textContent = '';
      if (!catalogCache.length) {
        const skeleton = el('div', 'col-span-full py-10 text-center text-[13px] text-light-on-surface-variant', 'Loading available courses...');
        grid.appendChild(skeleton);
        return;
      }

      const hasSelected = cartItems.length > 0;
      headingEl.textContent = hasSelected ? 'Other Suggested Courses (Optional)' : 'Select a Course to Enroll';
      subEl.textContent = hasSelected
        ? 'Your selected course is in Order Summary. Add extra courses below anytime.'
        : 'Choose one or more courses below to add to your admission order.';

      const filtered = catalogCache.filter((c) => {
        const alreadyInCart = cartItems.some((it) => Number(it.course_id) === Number(c.id));
        if (hasSelected && alreadyInCart && !searchQuery) return false;
        const catKey = String(c.category || c.category_label || '').trim().toLowerCase();
        const matchCat = activeCat === 'all' || catKey === activeCat;
        const text = `${c.title || ''} ${c.description || ''} ${c.category_label || ''}`.toLowerCase();
        const matchQ = !searchQuery || text.includes(searchQuery);
        return matchCat && matchQ;
      });

      if (!filtered.length) {
        const msg = hasSelected && !searchQuery && activeCat === 'all'
          ? 'All available courses are already added to your Order Summary.'
          : 'No other courses match your search.';
        grid.appendChild(el('div', 'col-span-full p-6 rounded-md bg-light-surface-container-low border border-light-outline-variant text-center text-[13px] text-light-on-surface-variant', msg));
        return;
      }

      filtered.forEach((course) => {
        const inCartItem = cartItems.find((it) => Number(it.course_id) === Number(course.id));
        const inCart = Boolean(inCartItem);
        const pkgs = getActivePackages(course);

        let chosenPkgId = inCartItem?.package_id || selectedPkgByCourse.get(course.id);
        let activePkg = resolvePackage(course, chosenPkgId);
        if (activePkg) chosenPkgId = Number(activePkg.id);
        const feePkr = activePkg ? Number(activePkg.fee_pkr || 0) : Number(course.base_fee_pkr || 0);

        const card = el(
          'article',
          `group h-full flex flex-col justify-between rounded-lg overflow-hidden bg-white border transition-all duration-150 ${inCart ? 'border-light-primary ring-2 ring-light-primary/20 shadow-sm' : 'border-light-outline-variant hover:border-light-primary/60 hover:-translate-y-0.5 hover:shadow-md'}`
        );

        const topSection = el('div', 'flex flex-col');
        const thumbWrap = createCourseThumb(course, 'aspect-[16/10] w-full border-b border-light-outline-variant cursor-pointer');
        thumbWrap.addEventListener('click', () => {
          toggleItem(course.id, { package_id: chosenPkgId || null, showViewBtn: false });
          if (typeof opts.onSelectionChange === 'function') opts.onSelectionChange(getDetailedItems());
        });
        topSection.appendChild(thumbWrap);

        const body = el('div', 'p-3.5 flex flex-col gap-2');

        // Unboxed metadata with typographic separator
        const metaLine = el('div', 'flex items-center gap-1.5 text-[11px] text-light-on-surface-variant');
        const catTxt = window.TGI_I18N ? window.TGI_I18N.translatePhrase(course.category_label || course.category) : (course.category_label || 'Program');
        metaLine.appendChild(el('span', 'font-medium text-light-secondary', catTxt));
        if (course.show_stars !== 0) {
          metaLine.appendChild(el('span', 'opacity-50', '·'));
          metaLine.appendChild(el('span', 'tabular-nums', `${Number(course.rating || 4.8).toFixed(1)} ★ (${course.review_count || 0})`));
        }
        body.appendChild(metaLine);

        const titleEl = el('h3', 'font-title text-[15px] font-semibold text-light-on-surface leading-snug cursor-pointer hover:text-light-primary', window.TGI_I18N ? window.TGI_I18N.translateCourseField(course, 'title') : course.title);
        titleEl.addEventListener('click', () => {
          toggleItem(course.id, { package_id: chosenPkgId || null, showViewBtn: false });
          if (typeof opts.onSelectionChange === 'function') opts.onSelectionChange(getDetailedItems());
        });
        body.appendChild(titleEl);

        const descTxt = String((window.TGI_I18N ? window.TGI_I18N.translateCourseField(course, 'description') : course.description) || '').trim();
        if (descTxt) {
          body.appendChild(el('p', 'text-[12px] text-light-on-surface-variant line-clamp-2 leading-relaxed', descTxt));
        }

        // Package selector buttons (clean segmented control when multiple packages exist)
        if (pkgs.length > 1) {
          const pkgBar = el('div', 'flex flex-wrap gap-1 pt-1');
          pkgs.forEach((p) => {
            const isSel = activePkg && Number(p.id) === Number(activePkg.id);
            const tName = window.TGI_I18N ? window.TGI_I18N.translatePkgField(p, 'tier_name') : p.tier_name;
            const pBtn = el('button', `px-2 py-1 rounded text-[11px] font-label transition-colors whitespace-nowrap ${isSel ? 'bg-light-on-surface text-white' : 'bg-light-surface-container-low text-light-on-surface-variant hover:text-light-on-surface'}`, tName);
            pBtn.type = 'button';
            pBtn.addEventListener('click', () => {
              selectedPkgByCourse.set(course.id, Number(p.id));
              if (inCart) {
                updateItem(course.id, { package_id: Number(p.id) });
              } else {
                renderGrid();
              }
            });
            pkgBar.appendChild(pBtn);
          });
          body.appendChild(pkgBar);
        }

        topSection.appendChild(body);
        card.appendChild(topSection);

        // Card footer: live tabular price + video button (if uploaded) + Add to Cart CTA
        const footer = el('div', 'px-3.5 py-3 border-t border-light-outline-variant bg-light-surface-container-low/40 flex flex-col gap-2');
        const priceRow = el('div', 'flex items-baseline justify-between gap-2');
        const priceBox = el('div', 'flex flex-col');
        priceBox.appendChild(el('span', 'font-title text-[15px] font-semibold text-light-on-surface tabular-nums', formatPkr(feePkr)));
        if (activePkg?.duration_summary) {
          priceBox.appendChild(el('span', 'text-[11px] text-light-on-surface-variant', activePkg.duration_summary));
        }
        priceRow.appendChild(priceBox);

        const hasJoinVid = Boolean(course.how_to_join_video_url);
        const hasBenVid = Boolean(course.benefits_toc_video_url);
        const hasAnyVid = Boolean(hasJoinVid || hasBenVid || course.feature_video_url || course.policy_video_url);
        if (hasAnyVid && window.TGICourseVideo) {
          const vidWrap = el('div', 'flex flex-wrap items-center gap-1.5 shrink-0');
          if (hasJoinVid) {
            const jBtn = el('button', 'inline-flex items-center gap-0.5 text-[11px] font-label text-light-primary hover:underline whitespace-nowrap', '');
            jBtn.type = 'button';
            const jIco = el('span', 'material-symbols-outlined text-[14px]', 'help');
            jIco.setAttribute('aria-hidden', 'true');
            jBtn.append(jIco, el('span', '', 'How to Join'));
            jBtn.addEventListener('click', () => window.TGICourseVideo.openCourseVideoModal(course, 'join'));
            vidWrap.appendChild(jBtn);
          }
          if (hasBenVid) {
            const bBtn = el('button', 'inline-flex items-center gap-0.5 text-[11px] font-label text-light-secondary hover:underline whitespace-nowrap', '');
            bBtn.type = 'button';
            const bIco = el('span', 'material-symbols-outlined text-[14px]', 'menu_book');
            bIco.setAttribute('aria-hidden', 'true');
            bBtn.append(bIco, el('span', '', 'Benefits & TOC'));
            bBtn.addEventListener('click', () => window.TGICourseVideo.openCourseVideoModal(course, 'benefits'));
            vidWrap.appendChild(bBtn);
          }
          if (!hasJoinVid && !hasBenVid) {
            const vidBtn = el('button', 'inline-flex items-center gap-1 text-[11px] font-label text-light-secondary hover:underline whitespace-nowrap', '');
            vidBtn.type = 'button';
            const vIco = el('span', 'material-symbols-outlined text-[15px]', 'play_circle');
            vIco.setAttribute('aria-hidden', 'true');
            vidBtn.append(vIco, el('span', '', 'Preview'));
            vidBtn.addEventListener('click', () => {
              window.TGICourseVideo.openCourseVideoModal(course, course.feature_video_url ? 'feature' : 'policy');
            });
            vidWrap.appendChild(vidBtn);
          }
          priceRow.appendChild(vidWrap);
        }
        footer.appendChild(priceRow);

        const ctaBtn = el(
          'button',
          `w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded font-label text-[13px] font-semibold transition-colors whitespace-nowrap ${inCart ? 'bg-success text-white hover:opacity-90' : 'bg-light-primary text-light-on-primary hover:bg-light-primary-container'}`,
          ''
        );
        ctaBtn.type = 'button';
        const cIco = el('span', 'material-symbols-outlined text-[16px]', inCart ? 'check_circle' : 'add_shopping_cart');
        cIco.setAttribute('aria-hidden', 'true');
        ctaBtn.append(cIco, el('span', '', inCart ? 'Selected in Cart' : 'Add to Cart'));
        ctaBtn.addEventListener('click', () => {
          toggleItem(course.id, { package_id: chosenPkgId || null, showViewBtn: false });
          if (typeof opts.onSelectionChange === 'function') opts.onSelectionChange(getDetailedItems());
        });
        footer.appendChild(ctaBtn);

        card.appendChild(footer);
        grid.appendChild(card);
      });
    }

    const unsub = onChange(() => {
      renderFilters();
      renderGrid();
    });

    ensureCatalog().then(() => {
      if (paramCourse) {
        const matched = catalogCache.find((c) => String(c.id) === paramCourse || String(c.slug) === paramCourse);
        if (matched) {
          addItem(matched.id, { package_id: paramPkg ? Number(paramPkg) : undefined, silent: true });
        }
      }
      renderFilters();
      renderGrid();
      if (typeof opts.onSelectionChange === 'function') opts.onSelectionChange(getDetailedItems());
    });

    return { destroy: unsub, refresh: renderGrid };
  }

  // ── SIGNUP PAGE: SELECTED COURSES SUMMARY (ABOVE SIGNUP FORM WITH THUMBNAILS) ─
  function mountCheckoutCartSummary(mountEl) {
    if (!mountEl) return null;

    function scrollToOtherCourses() {
      document.getElementById('courseSelectionSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    function render() {
      mountEl.textContent = '';
      const items = getDetailedItems();

      const header = el('div', 'flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-light-outline-variant');
      const titleGroup = el('div', 'flex items-center gap-2');
      const hIco = el('span', 'material-symbols-outlined text-[20px] text-light-primary', 'menu_book');
      hIco.setAttribute('aria-hidden', 'true');
      titleGroup.append(
        hIco,
        el('h2', 'font-title text-title-md sm:text-title-lg text-light-on-surface', 'Selected Courses'),
        el('span', 'px-2 py-0.5 rounded-full bg-light-primary/10 text-light-primary text-[11px] font-semibold tabular-nums', `${items.length}`)
      );
      header.appendChild(titleGroup);

      const headerRight = el('div', 'flex items-center gap-3');
      if (items.length) {
        headerRight.appendChild(el('span', 'font-title text-[14px] font-semibold text-light-on-surface tabular-nums', `Total: ${formatPkr(getSubtotal())}`));
        const clearLink = el('button', 'text-[12px] text-light-on-surface-variant hover:text-light-error underline', 'Clear All');
        clearLink.type = 'button';
        clearLink.addEventListener('click', clear);
        headerRight.appendChild(clearLink);
      } else {
        const browseBtn = el('button', 'px-3 py-1 rounded border border-light-primary text-light-primary bg-white text-[12px] font-label font-semibold hover:bg-light-primary hover:text-white transition-colors', 'Browse Courses Below ↓');
        browseBtn.type = 'button';
        browseBtn.addEventListener('click', scrollToOtherCourses);
        headerRight.appendChild(browseBtn);
      }
      header.appendChild(headerRight);
      mountEl.appendChild(header);

      if (!items.length) {
        const empty = el('div', 'py-3 flex flex-wrap items-center justify-between gap-2 text-[13px] text-light-on-surface-variant');
        empty.appendChild(el('span', '', 'No courses selected yet. Scroll below the form to pick one or more courses with thumbnails.'));
        mountEl.appendChild(empty);
        return;
      }

      const list = el('div', 'grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3');
      items.forEach((it) => {
        const card = el('div', 'group flex items-start gap-3 p-2.5 rounded-md bg-white border border-light-outline-variant shadow-xs');
        card.appendChild(createCourseThumb(it.course, 'w-20 h-16 sm:w-24 sm:h-16 rounded border border-light-outline-variant shrink-0'));

        const info = el('div', 'flex-1 min-w-0 flex flex-col gap-1');
        const top = el('div', 'flex items-start justify-between gap-2');
        top.appendChild(el('div', 'font-title text-[13px] font-semibold text-light-on-surface leading-snug line-clamp-2', it.title));
        const rm = el('button', 'shrink-0 text-light-on-surface-variant hover:text-light-error', '');
        rm.type = 'button';
        rm.setAttribute('aria-label', `Remove ${it.title}`);
        const ri = el('span', 'material-symbols-outlined text-[16px]', 'close');
        ri.setAttribute('aria-hidden', 'true');
        rm.appendChild(ri);
        rm.addEventListener('click', () => removeItem(it.course_id));
        top.appendChild(rm);
        info.appendChild(top);

        const pkgs = getActivePackages(it.course);
        if (pkgs.length > 1) {
          const pkgSel = el('select', 'w-full max-w-[190px] px-1.5 py-0.5 rounded border border-light-outline-variant bg-white text-[11px] text-light-on-surface');
          pkgSel.setAttribute('aria-label', `Package for ${it.title}`);
          pkgs.forEach((p) => {
            const opt = document.createElement('option');
            opt.value = String(p.id);
            const tName = window.TGI_I18N ? window.TGI_I18N.translatePkgField(p, 'tier_name') : p.tier_name;
            opt.textContent = `${tName} (${formatPkr(p.fee_pkr)})`;
            if (Number(p.id) === Number(it.package_id)) opt.selected = true;
            pkgSel.appendChild(opt);
          });
          pkgSel.addEventListener('change', () => updateItem(it.course_id, { package_id: Number(pkgSel.value) }));
          info.appendChild(pkgSel);
        } else {
          info.appendChild(el('div', 'text-[11px] text-light-on-surface-variant truncate', it.package_name));
        }

        const bottom = el('div', 'flex flex-wrap items-center justify-between gap-2 pt-0.5');
        const schedSel = el('select', 'px-1.5 py-0.5 rounded border border-light-outline-variant bg-white text-[11px] text-light-on-surface-variant');
        schedSel.setAttribute('aria-label', `Schedule for ${it.title}`);
        const curSched = `${it.study_mode}|${it.shift_slot}`;
        SCHEDULE_OPTIONS.forEach((so) => {
          const opt = document.createElement('option');
          opt.value = so.value;
          opt.textContent = so.label;
          if (so.value === curSched) opt.selected = true;
          schedSel.appendChild(opt);
        });
        schedSel.addEventListener('change', () => {
          const [m, sl] = schedSel.value.split('|');
          updateItem(it.course_id, { study_mode: m, shift_slot: sl });
        });
        bottom.append(schedSel, el('span', 'font-label text-[13px] font-semibold text-light-primary tabular-nums whitespace-nowrap', formatPkr(it.fee_pkr)));
        info.appendChild(bottom);

        card.appendChild(info);
        list.appendChild(card);
      });
      mountEl.appendChild(list);

      const couponHost = el('div', 'pt-2.5');
      mountEl.appendChild(couponHost);
      if (window.TGICouponWidget && typeof window.TGICouponWidget.mountInlineCouponBox === 'function') {
        window.TGICouponWidget.mountInlineCouponBox(couponHost, {
          role: 'STUDENT',
          getAmount: () => getSubtotal(),
          getCourseId: () => items[0]?.course_id,
          autoApply: true
        });
      }

      const footActions = el('div', 'pt-2.5 mt-2.5 border-t border-light-outline-variant/60 flex flex-wrap items-center justify-between gap-2');
      const addMoreBtn = el('button', 'text-[12px] font-label font-semibold text-light-secondary hover:underline', '+ Add More Courses Below ↓');
      addMoreBtn.type = 'button';
      addMoreBtn.addEventListener('click', scrollToOtherCourses);
      footActions.append(
        addMoreBtn,
        el('span', 'text-[11px] text-light-on-surface-variant', 'Submit the form below to proceed straight to Checkout.')
      );
      mountEl.appendChild(footActions);
    }

    const unsub = onChange(render);
    render();
    ensureCatalog();
    return { destroy: unsub, render };
  }

  function onChange(fn) {
    if (typeof fn !== 'function') return () => {};
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  // Real-time live catalog refresh when Admin edits/adds/deletes a course
  window.addEventListener('tgi:realtime', (ev) => {
    const type = ev?.detail?.type || '';
    if (type === 'course:updated' || type === 'catalog:updated') {
      ensureCatalog(true);
    }
  });

  function boot() {
    wireCartButtons();
    if (cartItems.length) ensureCatalog();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  window.TGICourseCart = {
    getItems: () => cartItems.map((x) => ({ ...x })),
    getDetailedItems,
    getSubtotal,
    getCheckoutUrl,
    hasCourse,
    addItem,
    removeItem,
    updateItem,
    toggleItem,
    clear,
    openDrawer,
    closeDrawer,
    onChange,
    ensureCatalog,
    mountSignupCourseCatalog,
    mountCheckoutCartSummary
  };
})();
