/* The Grapes Institute — Selectable Agent Offers with Thumbnails for Signup */
(() => {
  'use strict';

  const DEFAULT_THUMBS = {
    1: '/assets/images/agent-offer-starter.jpg',
    2: '/assets/images/agent-offer-growth.jpg',
    3: '/assets/images/agent-offer-pro.jpg'
  };

  const DEFAULT_OFFERS = [
    {
      id: 1,
      name: 'Starter Target',
      badge: 'Best for Beginners',
      tagline: 'Start earning steady monthly income with 4 admissions.',
      description: 'Ideal for new education partners launching their student referral network.',
      thumbnail_url: '/assets/images/agent-offer-starter.jpg',
      min_admissions: 4,
      credit_cost: 500,
      base_salary_pkr: 10000,
      commission_pct: 5
    },
    {
      id: 2,
      name: 'Growth Target',
      badge: 'Most Popular',
      tagline: 'Double your base salary and unlock 6% bonus commission.',
      description: 'Built for active agents and counselors closing 8+ admissions each month.',
      thumbnail_url: '/assets/images/agent-offer-growth.jpg',
      min_admissions: 8,
      credit_cost: 900,
      base_salary_pkr: 22000,
      commission_pct: 6
    },
    {
      id: 3,
      name: 'Pro Agency',
      badge: 'Top Tier Partner',
      tagline: 'Maximum salary plus 8% commission for high-volume agencies.',
      description: 'Designed for established teams and training partners bringing 15+ students/month.',
      thumbnail_url: '/assets/images/agent-offer-pro.jpg',
      min_admissions: 15,
      credit_cost: 1500,
      base_salary_pkr: 45000,
      commission_pct: 8
    }
  ];

  function safeThumbUrl(raw, id) {
    const val = String(raw || '').trim();
    if (/^https?:\/\//i.test(val) || (val.startsWith('/') && !val.startsWith('//'))) return val;
    return DEFAULT_THUMBS[Number(id)] || '/assets/images/agent-offer-starter.jpg';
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

  function makeThumb(offer, cls) {
    const wrap = el('div', `relative overflow-hidden bg-light-surface-container-low ${cls}`);
    const fallback = el('div', 'absolute inset-0 flex items-center justify-center bg-gradient-to-br from-light-primary/10 to-light-secondary/10 text-light-primary');
    const ico = el('span', 'material-symbols-outlined text-[28px]', offer ? 'workspace_premium' : 'handshake');
    ico.setAttribute('aria-hidden', 'true');
    fallback.appendChild(ico);
    wrap.appendChild(fallback);

    if (offer) {
      const img = document.createElement('img');
      img.src = safeThumbUrl(offer.thumbnail_url, offer.id);
      img.alt = `${offer.name || 'Agent offer'} thumbnail`;
      img.loading = 'lazy';
      img.className = 'relative z-10 w-full h-full object-cover';
      img.addEventListener('error', () => img.remove());
      wrap.appendChild(img);
    }
    return wrap;
  }

  function initAgentOffers() {
    const selectedMount = document.getElementById('regAgentSelectedOfferMount');
    const gridMount = document.getElementById('agentOffersGridMount');
    const hiddenInput = document.getElementById('regAgentTargetSelect');
    if (!selectedMount && !gridMount) return;

    let offers = DEFAULT_OFFERS.slice();
    let regPolicies = {
      agent_default_signup_free: true,
      allow_same_identity_second_account: true,
      agent_second_account_credit_fee: 100,
      credit_rate_pkr: 10
    };
    const params = new URLSearchParams(window.location.search);
    const paramOffer = params.get('offer') || params.get('target_package_id');
    let selectedId = paramOffer && Number(paramOffer) > 0 ? String(Number(paramOffer)) : '';
    let payoutPlan = selectedId ? 'monthly' : 'commission_only'; // Default option for Agents is FREE!

    function syncHidden() {
      if (!hiddenInput) return;
      hiddenInput.value = payoutPlan === 'commission_only' ? '' : String(selectedId || '');
      hiddenInput.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function getSelectedOffer() {
      if (payoutPlan === 'commission_only' || !selectedId) return null;
      return offers.find((o) => String(o.id) === String(selectedId)) || offers[0] || null;
    }

    function scrollToOffers() {
      document.getElementById('agentOffersBelowSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    function renderSelectedAboveForm() {
      if (!selectedMount) return;
      selectedMount.textContent = '';

      const box = el('div', 'bg-light-surface-container-low border border-light-outline-variant rounded-lg p-gutter-md flex flex-col gap-3');
      const header = el('div', 'flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-light-outline-variant');
      const hLeft = el('div', 'flex items-center gap-2');
      const ico = el('span', 'material-symbols-outlined text-[20px] text-light-primary', 'workspace_premium');
      ico.setAttribute('aria-hidden', 'true');
      hLeft.append(
        ico,
        el('h2', 'font-title text-title-md sm:text-title-lg text-light-on-surface', 'Selected Agent Offer'),
        el('span', 'px-2 py-0.5 rounded-full bg-warning-container text-on-warning-container text-[11px] font-semibold', payoutPlan === 'commission_only' ? 'Commission Only' : 'Target Plan')
      );
      const changeBtn = el('button', 'px-3 py-1 rounded border border-light-primary text-light-primary bg-white text-[12px] font-label font-semibold hover:bg-light-primary hover:text-white transition-colors', 'Change Offer ↓');
      changeBtn.type = 'button';
      changeBtn.addEventListener('click', scrollToOffers);
      header.append(hLeft, changeBtn);
      box.appendChild(header);

      const sel = getSelectedOffer();
      if (!sel) {
        const row = el('div', 'flex items-center gap-3 p-2.5 rounded-md bg-white border border-success/50');
        row.appendChild(makeThumb(null, 'w-20 h-14 sm:w-24 sm:h-16 rounded border border-light-outline-variant shrink-0'));
        const info = el('div', 'flex-1 min-w-0 flex flex-col gap-0.5');
        const tRow = el('div', 'flex flex-wrap items-center gap-2');
        tRow.append(
          el('div', 'font-title text-[14px] font-semibold text-light-on-surface', 'Free Agent Partner Plan (Default)'),
          el('span', 'px-2 py-0.5 rounded-full bg-success-container text-on-success-container text-[10px] font-semibold', 'FREE • 0 Credits')
        );
        info.append(
          tRow,
          el('div', 'text-[12px] text-light-on-surface-variant', '1st Agent account per CNIC / Bay-Form is completely FREE. Earn verified referral commission on every confirmed student admission.')
        );
        row.appendChild(info);
        box.appendChild(row);
      } else {
        const row = el('div', 'flex flex-wrap sm:flex-nowrap items-start gap-3 p-3 rounded-md bg-white border border-light-primary/40 shadow-xs');
        row.appendChild(makeThumb(sel, 'w-24 h-16 sm:w-32 sm:h-20 rounded border border-light-outline-variant shrink-0'));

        const info = el('div', 'flex-1 min-w-0 flex flex-col gap-1');
        const titleRow = el('div', 'flex flex-wrap items-center gap-2');
        titleRow.appendChild(el('div', 'font-title text-[15px] font-semibold text-light-on-surface', sel.name));
        if (sel.badge) {
          titleRow.appendChild(el('span', 'px-2 py-0.5 rounded-full bg-light-primary/10 text-light-primary text-[10px] font-semibold', sel.badge));
        }
        info.appendChild(titleRow);

        if (sel.tagline) {
          info.appendChild(el('div', 'text-[12px] text-light-on-surface-variant', sel.tagline));
        }

        const metrics = el('div', 'flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-[12px]');
        metrics.append(
          el('span', 'font-semibold text-light-primary tabular-nums', `${formatPkr(sel.base_salary_pkr)} / mo Salary`),
          el('span', 'font-semibold text-success tabular-nums', `+ ${Number(sel.commission_pct || 5)}% Commission`),
          el('span', 'text-light-on-surface-variant tabular-nums', `Target: ${sel.min_admissions} Admissions/mo`),
          el('span', 'font-mono text-light-on-surface tabular-nums', `${Number(sel.credit_cost || 0).toLocaleString()} Credits`)
        );
        info.appendChild(metrics);
        row.appendChild(info);
        box.appendChild(row);
      }

      const foot = el('div', 'flex flex-wrap items-center justify-between gap-2 text-[12px]');
      const modeSwitch = el('button', 'text-light-secondary font-label font-semibold hover:underline',
        payoutPlan === 'commission_only' ? 'Switch to a Monthly Salary Target Plan ↓' : 'Or start with Commission-Only (0 Credits)'
      );
      modeSwitch.type = 'button';
      modeSwitch.addEventListener('click', () => {
        if (payoutPlan === 'commission_only') {
          payoutPlan = 'monthly';
          if (!selectedId && offers[0]) selectedId = String(offers[0].id);
        } else {
          payoutPlan = 'commission_only';
        }
        syncHidden();
        renderAll();
      });
      const fillBtn = el('button', 'px-3 py-1 rounded bg-light-primary text-white font-label font-semibold hover:bg-light-primary-container', 'Fill Agent Form ↓');
      fillBtn.type = 'button';
      fillBtn.addEventListener('click', () => {
        document.getElementById('regForm')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      foot.append(modeSwitch, fillBtn);
      box.appendChild(foot);

      const feeCr = Number(regPolicies.agent_second_account_credit_fee || 0);
      const ratePkr = Number(regPolicies.credit_rate_pkr || 10);
      const policyNote = el('div', 'flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-md bg-white/80 border border-light-outline-variant text-[12px] text-light-on-surface-variant');
      policyNote.appendChild(
        el(
          'span',
          '',
          regPolicies.allow_same_identity_second_account
            ? (feeCr > 0
                ? `Policy: 1st Agent account is ${regPolicies.agent_default_signup_free ? 'FREE' : 'standard'}. A 2nd account with the same CNIC/Bay-Form requires ${feeCr} Credits (Rs. ${(feeCr * ratePkr).toLocaleString()} PKR).`
                : 'Policy: 1st Agent account is FREE. Same-identity additional accounts are allowed.')
            : 'Policy: Only 1 Agent account is allowed per CNIC/Bay-Form identity.'
        )
      );
      const applyCreditsLink = document.createElement('a');
      applyCreditsLink.href = '../apply-credits/ApplyCredits.html';
      applyCreditsLink.className = 'font-label font-semibold text-light-primary hover:underline whitespace-nowrap';
      applyCreditsLink.textContent = 'Apply for Credits →';
      policyNote.appendChild(applyCreditsLink);
      box.appendChild(policyNote);

      selectedMount.appendChild(box);
    }

    function renderGridBelowForm() {
      if (!gridMount) return;
      gridMount.textContent = '';

      const wrap = el('div', 'flex flex-col gap-3');
      const head = el('div', 'flex flex-wrap items-center justify-between gap-2');
      const hText = el('div', 'flex flex-col');
      hText.append(
        el('h2', 'font-title text-title-lg text-light-on-surface', 'Available Agent Offers & Commission Plans'),
        el('p', 'text-body-md text-light-on-surface-variant', 'Choose the monthly target package that fits your agency. Your selected offer stays pinned above the form.')
      );
      head.appendChild(hText);
      wrap.appendChild(head);

      const grid = el('div', 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 items-stretch');

      for (const offer of offers) {
        const isSel = payoutPlan === 'monthly' && String(offer.id) === String(selectedId);
        const card = el(
          'article',
          `group h-full flex flex-col justify-between rounded-lg overflow-hidden bg-white border transition-all duration-150 cursor-pointer ${isSel ? 'border-light-primary ring-2 ring-light-primary/20 shadow-md' : 'border-light-outline-variant hover:border-light-primary/60 hover:-translate-y-0.5 hover:shadow-md'}`
        );

        const top = el('div', 'flex flex-col');
        const thumbWrap = makeThumb(offer, 'aspect-[16/9] w-full border-b border-light-outline-variant');
        if (offer.badge) {
          const badge = el('span', 'absolute top-2.5 left-2.5 z-20 px-2.5 py-0.5 rounded-full bg-light-primary text-white text-[10px] font-semibold shadow-sm', offer.badge);
          thumbWrap.appendChild(badge);
        }
        top.appendChild(thumbWrap);

        const body = el('div', 'p-3.5 flex flex-col gap-2');
        body.appendChild(el('h3', 'font-title text-[16px] font-semibold text-light-on-surface leading-snug', offer.name));
        body.appendChild(el('p', 'text-[12px] text-light-on-surface-variant leading-relaxed', offer.description || offer.tagline || 'Monthly admission target package with fixed base salary and commission.'));

        const stats = el('div', 'grid grid-cols-2 gap-2 pt-2 border-t border-light-outline-variant/60 text-[12px]');
        const s1 = el('div', 'p-2 rounded bg-light-surface-container-low');
        s1.append(el('div', 'text-[10px] uppercase tracking-wider text-light-on-surface-variant', 'Base Salary'), el('div', 'font-title font-semibold text-light-on-surface tabular-nums', formatPkr(offer.base_salary_pkr)));
        const s2 = el('div', 'p-2 rounded bg-light-surface-container-low');
        s2.append(el('div', 'text-[10px] uppercase tracking-wider text-light-on-surface-variant', 'Commission'), el('div', 'font-title font-semibold text-success tabular-nums', `${Number(offer.commission_pct || 5)}% / sale`));
        const s3 = el('div', 'p-2 rounded bg-light-surface-container-low');
        s3.append(el('div', 'text-[10px] uppercase tracking-wider text-light-on-surface-variant', 'Target'), el('div', 'font-semibold text-light-on-surface tabular-nums', `${offer.min_admissions} Admissions/mo`));
        const s4 = el('div', 'p-2 rounded bg-light-surface-container-low');
        s4.append(el('div', 'text-[10px] uppercase tracking-wider text-light-on-surface-variant', 'Credit Cost'), el('div', 'font-mono font-semibold text-light-primary tabular-nums', `${Number(offer.credit_cost || 0).toLocaleString()} Cr`));
        stats.append(s1, s2, s3, s4);
        body.appendChild(stats);
        top.appendChild(body);
        card.appendChild(top);

        const foot = el('div', 'px-3.5 py-3 border-t border-light-outline-variant bg-light-surface-container-low/40');
        const btn = el(
          'button',
          `w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded font-label text-[13px] font-semibold transition-colors ${isSel ? 'bg-success text-white' : 'bg-light-primary text-white hover:bg-light-primary-container'}`,
          ''
        );
        btn.type = 'button';
        const bIco = el('span', 'material-symbols-outlined text-[16px]', isSel ? 'check_circle' : 'add_task');
        bIco.setAttribute('aria-hidden', 'true');
        btn.append(bIco, el('span', '', isSel ? 'Selected Offer' : `Select ${offer.name}`));
        foot.appendChild(btn);
        card.appendChild(foot);

        card.addEventListener('click', () => {
          payoutPlan = 'monthly';
          selectedId = String(offer.id);
          syncHidden();
          renderAll();
          selectedMount?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        });

        grid.appendChild(card);
      }

      wrap.appendChild(grid);

      // Commission-Only selectable card
      const isCommOnly = payoutPlan === 'commission_only';
      const commCard = el(
        'div',
        `p-3.5 rounded-lg border flex flex-wrap items-center justify-between gap-3 cursor-pointer transition-colors ${isCommOnly ? 'border-light-primary ring-2 ring-light-primary/20 bg-white' : 'border-light-outline-variant bg-white hover:border-light-primary/60'}`
      );
      const commLeft = el('div', 'flex items-center gap-3 min-w-0');
      commLeft.appendChild(makeThumb(null, 'w-14 h-12 rounded border border-light-outline-variant shrink-0'));
      const commText = el('div', 'min-w-0');
      commText.append(
        el('div', 'font-title text-[14px] font-semibold text-light-on-surface', 'Free Agent Plan — Default (0 Credits for 1st Account)'),
        el('div', 'text-[12px] text-light-on-surface-variant', 'No upfront fee or monthly target required. 2nd account with the same identity is paid via Credits.')
      );
      commLeft.appendChild(commText);
      const commBtn = el(
        'button',
        `px-4 py-2 rounded font-label text-[12px] font-semibold whitespace-nowrap ${isCommOnly ? 'bg-success text-white' : 'border border-light-primary text-light-primary bg-white hover:bg-light-primary hover:text-white'}`,
        isCommOnly ? 'Selected (Free Default)' : 'Choose Free Plan'
      );
      commBtn.type = 'button';
      commCard.append(commLeft, commBtn);
      commCard.addEventListener('click', () => {
        payoutPlan = 'commission_only';
        syncHidden();
        renderAll();
        selectedMount?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
      wrap.appendChild(commCard);

      gridMount.appendChild(wrap);
    }

    function renderAll() {
      renderSelectedAboveForm();
      renderGridBelowForm();
    }

    // Hydrate from live backend config so Admin edits in Master CRUD reflect immediately
    fetch('/api/v1/public/site-config')
      .then((r) => r.json())
      .then((json) => {
        if (json?.data?.registration_policies) {
          regPolicies = { ...regPolicies, ...json.data.registration_policies };
        }
        const tps = json?.data?.target_packages;
        if (Array.isArray(tps) && tps.length) {
          offers = tps.filter((tp) => tp && tp.is_active !== 0 && tp.is_active !== false).map((tp) => {
            const def = DEFAULT_OFFERS.find((d) => Number(d.id) === Number(tp.id)) || {};
            return {
              ...def,
              ...tp,
              thumbnail_url: tp.thumbnail_url || def.thumbnail_url || DEFAULT_THUMBS[Number(tp.id)] || '/assets/images/agent-offer-starter.jpg',
              badge: tp.badge || def.badge || '',
              tagline: tp.tagline || def.tagline || '',
              description: tp.description || def.description || ''
            };
          });
          if (!paramOffer) {
            const defPkg = offers.find((o) => Number(o.is_default) === 1);
            if (defPkg && !regPolicies.agent_default_signup_free) {
              selectedId = String(defPkg.id);
              payoutPlan = 'monthly';
            } else if (defPkg && Number(defPkg.is_free) === 1) {
              selectedId = String(defPkg.id);
              payoutPlan = 'monthly';
            }
          } else if (payoutPlan === 'monthly' && !offers.some((o) => String(o.id) === String(selectedId))) {
            selectedId = '';
            payoutPlan = 'commission_only';
          }
        }
        syncHidden();
        renderAll();
      })
      .catch(() => {});

    syncHidden();
    renderAll();

    window.TGIAgentOffers = {
      getSelectedOfferId: () => (payoutPlan === 'commission_only' ? null : Number(selectedId) || null),
      refresh: renderAll
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAgentOffers);
  } else {
    initAgentOffers();
  }
})();
