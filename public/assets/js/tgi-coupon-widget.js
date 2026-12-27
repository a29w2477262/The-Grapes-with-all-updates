/* The Grapes Institute — Shared Coupon / Promo Code Widget Across Checkout, Signup Cart & Portals */
(() => {
  'use strict';

  const STORAGE_KEY = 'tgi_pending_coupon';

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }

  function getSavedCode() {
    try {
      const qs = new URLSearchParams(window.location.search);
      const fromUrl = (qs.get('promo') || qs.get('coupon') || '').trim().toUpperCase();
      if (fromUrl) {
        localStorage.setItem(STORAGE_KEY, fromUrl);
        return fromUrl;
      }
      return (localStorage.getItem(STORAGE_KEY) || '').trim().toUpperCase();
    } catch {
      return '';
    }
  }

  function setSavedCode(code) {
    try {
      const clean = String(code || '').trim().toUpperCase();
      if (clean) localStorage.setItem(STORAGE_KEY, clean);
      else localStorage.removeItem(STORAGE_KEY);
    } catch {}
  }

  function isMobilePath() {
    return String(window.location.pathname || '').toLowerCase().includes('mobile');
  }

  async function evaluateCode(code, amountPkr, courseId, role) {
    const payload = {
      promo_code: String(code || '').trim().toUpperCase(),
      amount_pkr: Number(amountPkr || 0)
    };
    if (courseId) payload.course_id = Number(courseId);
    if (role) payload.role = role;
    if (window.TGIApi && typeof window.TGIApi.evaluatePromo === 'function') {
      return window.TGIApi.evaluatePromo(payload);
    }
    const res = await fetch('/api/v1/promotions/evaluate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
      body: JSON.stringify(payload)
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.message || 'Invalid coupon code.');
    return json;
  }

  function mountInlineCouponBox(hostEl, opts = {}) {
    if (!hostEl) return null;
    const existing = hostEl.querySelector('[data-tgi-coupon-box]');
    if (existing) existing.remove();

    const wrap = el('div', 'p-2.5 rounded-md border border-light-outline-variant bg-light-surface-container-low/70 flex flex-col gap-1.5');
    wrap.setAttribute('data-tgi-coupon-box', '1');

    const lbl = el('div', 'flex items-center justify-between gap-2 text-[11px] font-label font-semibold text-light-on-surface');
    lbl.append(el('span', '', 'Have a Coupon / Promo Code?'));
    const clrBtn = el('button', 'hidden text-[11px] text-light-error hover:underline font-normal', 'Remove');
    clrBtn.type = 'button';
    lbl.appendChild(clrBtn);

    const row = el('div', 'flex items-center gap-1.5');
    const input = el('input', 'flex-1 min-w-0 px-2.5 py-1.5 rounded border border-light-outline-variant bg-white font-mono text-[12px] uppercase');
    input.type = 'text';
    input.placeholder = 'Enter coupon (e.g., GRAPES10)';
    input.value = getSavedCode();
    const applyBtn = el('button', 'px-3 py-1.5 rounded bg-light-secondary text-white font-label text-[11px] font-semibold shrink-0 whitespace-nowrap hover:opacity-95', 'Apply Coupon');
    applyBtn.type = 'button';
    row.append(input, applyBtn);

    const msg = el('div', 'hidden text-[11px] font-medium');

    async function runApply(silentIfEmpty = false) {
      const code = input.value.trim().toUpperCase();
      if (!code) {
        setSavedCode('');
        clrBtn.classList.add('hidden');
        if (!silentIfEmpty) {
          msg.className = 'text-[11px] text-light-on-surface-variant';
          msg.textContent = 'Coupon cleared.';
        } else {
          msg.classList.add('hidden');
        }
        if (typeof opts.onResult === 'function') opts.onResult(null);
        return;
      }
      applyBtn.disabled = true;
      const origTxt = applyBtn.textContent;
      applyBtn.textContent = 'Checking...';
      try {
        const amt = typeof opts.getAmount === 'function' ? Number(opts.getAmount() || 0) : 0;
        const cid = typeof opts.getCourseId === 'function' ? opts.getCourseId() : undefined;
        const out = await evaluateCode(code, amt, cid, opts.role);
        setSavedCode(code);
        clrBtn.classList.remove('hidden');
        msg.className = 'text-[11px] font-semibold text-success';
        msg.textContent = `${out.message} (Net: Rs. ${Number(out.data?.net_payable_pkr || 0).toLocaleString()} PKR)`;
        if (typeof opts.onResult === 'function') opts.onResult(out.data);
      } catch (err) {
        setSavedCode('');
        clrBtn.classList.add('hidden');
        msg.className = 'text-[11px] font-semibold text-light-error';
        msg.textContent = err.message || 'Invalid or ineligible coupon code.';
        if (typeof opts.onResult === 'function') opts.onResult(null);
      } finally {
        applyBtn.disabled = false;
        applyBtn.textContent = origTxt;
      }
    }

    clrBtn.addEventListener('click', () => {
      input.value = '';
      runApply(false);
    });
    applyBtn.addEventListener('click', () => runApply(false));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); runApply(false); }
    });

    wrap.append(lbl, row, msg);
    hostEl.appendChild(wrap);

    if (input.value) {
      clrBtn.classList.remove('hidden');
      if (opts.autoApply) runApply(true);
    }
    return { refresh: () => runApply(true), input };
  }

  // Auto-populate and trigger Apply on FeeCheckout pages
  function wireFeeCheckoutPrefill() {
    const inp = document.getElementById('checkoutPromoCodeInput');
    const btn = document.getElementById('applyCheckoutPromoBtn');
    if (!inp || !btn) return;
    const saved = getSavedCode();
    if (saved && !inp.value) {
      inp.value = saved;
      setTimeout(() => btn.click(), 450);
    }
    btn.addEventListener('click', () => {
      const v = inp.value.trim().toUpperCase();
      if (v) setSavedCode(v);
    });
  }

  // Mount coupon box + active role-eligible offers on Student / Agent dashboards
  async function mountPortalCouponSection() {
    const isStudent = window.location.pathname.includes('student-dashboard');
    const isAgent = window.location.pathname.includes('agent-dashboard');
    if (!isStudent && !isAgent) return;
    const main = document.querySelector('main');
    if (!main || document.getElementById('tgiPortalCouponsCard')) return;

    const card = el('section', 'mt-4 p-4 rounded-md bg-light-surface-container-lowest border border-light-outline-variant flex flex-col gap-3');
    card.id = 'tgiPortalCouponsCard';
    const head = el('div', 'flex flex-wrap items-center justify-between gap-2');
    head.append(
      el('h3', 'font-title text-title-md text-light-on-surface', 'Coupons & Promo Offers'),
      el('span', 'text-[11px] text-light-on-surface-variant', 'Apply a verified code to carry straight into Fee Checkout.')
    );
    card.appendChild(head);

    const boxHost = el('div', '');
    card.appendChild(boxHost);
    const checkoutBase = isMobilePath() ? '../fee-checkout-mobile/FeeCheckoutMobile.html' : '../fee-checkout/FeeCheckout.html';
    const goCheckout = el('a', 'hidden self-start px-3.5 py-1.5 rounded bg-light-primary text-white font-label text-[12px] font-semibold hover:opacity-95', 'Use Coupon at Fee Checkout →');
    goCheckout.href = checkoutBase;
    card.appendChild(goCheckout);

    const widget = mountInlineCouponBox(boxHost, {
      role: isAgent ? 'AGENT' : 'STUDENT',
      getAmount: () => 15000,
      onResult: (data) => {
        if (data?.promo_code) {
          goCheckout.href = `${checkoutBase}?promo=${encodeURIComponent(data.promo_code)}`;
          goCheckout.classList.remove('hidden');
        } else {
          goCheckout.classList.add('hidden');
        }
      }
    });

    // Active eligible offers list
    try {
      const res = await fetch('/api/v1/promotions/active', { cache: 'no-store' });
      const json = await res.json();
      const promos = Array.isArray(json?.data?.promotions) ? json.data.promotions : [];
      if (promos.length) {
        const list = el('div', 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pt-1');
        promos.slice(0, 6).forEach((p) => {
          const tile = el('div', 'p-2.5 rounded border border-dashed border-light-primary/40 bg-light-surface-container-low/50 flex flex-col gap-1');
          const top = el('div', 'flex items-center justify-between gap-2');
          top.append(
            el('span', 'font-mono font-bold text-[12px] text-light-primary', p.promo_code),
            el('span', 'text-[11px] font-semibold text-success tabular-nums', p.discount_kind === 'PERCENT' ? `${p.discount_value}% OFF` : `Rs. ${Number(p.discount_value || 0).toLocaleString()} OFF`)
          );
          tile.append(top, el('div', 'text-[11px] text-light-on-surface-variant line-clamp-2', p.banner_text || p.title));
          const useBtn = el('button', 'mt-1 self-start text-[11px] font-label font-semibold text-light-secondary hover:underline', 'Apply This Code');
          useBtn.type = 'button';
          useBtn.addEventListener('click', () => {
            if (widget?.input) {
              widget.input.value = p.promo_code;
              widget.refresh();
            }
          });
          tile.appendChild(useBtn);
          list.appendChild(tile);
        });
        card.appendChild(list);
      }
    } catch {}

    main.appendChild(card);
  }

  function boot() {
    wireFeeCheckoutPrefill();
    mountPortalCouponSection();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  window.TGICouponWidget = {
    getSavedCode,
    setSavedCode,
    evaluateCode,
    mountInlineCouponBox
  };
})();
