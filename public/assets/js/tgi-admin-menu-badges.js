/* The Grapes Institute — Admin Live Unread Event Badges on Every Sidebar Menu */
(() => {
  'use strict';

  const isAdminPage = window.location.pathname.toLowerCase().includes('/admin-dashboard');
  if (!isAdminPage) return;

  function ensureBadgeEl(btn, badgeClass) {
    let badge = btn.querySelector('.tgi-menu-unread-badge');
    if (!badge) {
      badge = document.createElement('span');
      badge.className = badgeClass;
      btn.appendChild(badge);
    }
    return badge;
  }

  function applyCounts(counts = {}) {
    const isMobile = window.location.pathname.toLowerCase().includes('admin-dashboard-mobile');
    const navButtons = document.querySelectorAll('button.admin-nav[data-admin-tab]');

    navButtons.forEach((btn) => {
      const key = btn.getAttribute('data-admin-tab') || '';
      const num = Number(counts[key] || 0);
      const badge = btn.querySelector('.tgi-menu-unread-badge');
      if (num <= 0) {
        if (badge) badge.remove();
        return;
      }
      const cls = isMobile
        ? 'tgi-menu-unread-badge ml-1.5 inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-[#B43F71] text-white text-[10px] font-bold tabular-nums leading-none shrink-0'
        : 'tgi-menu-unread-badge ml-2 inline-flex items-center justify-center min-w-[20px] h-[20px] px-1.5 rounded-full bg-[#B43F71] text-white text-[10px] font-bold tabular-nums leading-none shrink-0';
      const el = ensureBadgeEl(btn, cls);
      el.textContent = num > 99 ? '99+' : String(num);
      el.setAttribute('aria-label', `${num} unread events`);
      el.title = `${num} pending / unread event${num === 1 ? '' : 's'}`;
    });

    // Roll up unread badge counts onto collapsible sidebar group headers
    const groupHeaders = document.querySelectorAll('button[aria-controls^="adm-grp-"]');
    groupHeaders.forEach((hdr) => {
      const targetId = hdr.getAttribute('aria-controls');
      const container = targetId ? document.getElementById(targetId) : null;
      if (!container) return;
      let groupTotal = 0;
      container.querySelectorAll('button.admin-nav[data-admin-tab]').forEach((b) => {
        const k = b.getAttribute('data-admin-tab') || '';
        if (k === 'dashboard') return;
        groupTotal += Number(counts[k] || 0);
      });
      const existing = hdr.querySelector('.tgi-group-unread-badge');
      if (groupTotal <= 0) {
        if (existing) existing.remove();
        return;
      }
      let gBadge = existing;
      if (!gBadge) {
        gBadge = document.createElement('span');
        gBadge.className = 'tgi-group-unread-badge ml-auto mr-1.5 inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-[#B43F71] text-white text-[9px] font-bold tabular-nums leading-none shrink-0';
        const arrow = hdr.querySelector('.material-symbols-outlined');
        if (arrow) hdr.insertBefore(gBadge, arrow);
        else hdr.appendChild(gBadge);
      }
      gBadge.textContent = groupTotal > 99 ? '99+' : String(groupTotal);
      gBadge.title = `${groupTotal} unread event${groupTotal === 1 ? '' : 's'} in this section`;
    });
  }

  let fetchTimer = null;
  async function refreshBadges() {
    if (!window.TGIApi?.adminGetMenuBadges) return;
    try {
      const out = await window.TGIApi.adminGetMenuBadges();
      if (out?.data?.counts) applyCounts(out.data.counts);
    } catch {
      // Silently skip when logged out or unauthorized
    }
  }

  function scheduleRefresh(delayMs = 250) {
    clearTimeout(fetchTimer);
    fetchTimer = setTimeout(refreshBadges, delayMs);
  }

  function initBadges() {
    refreshBadges();
    setInterval(refreshBadges, 15000);

    // Real-time refresh whenever unread events arrive or are resolved
    const events = [
      'admin:menu-badges',
      'ticket:created',
      'ticket:updated',
      'chat:message',
      'payment:updated',
      'users:updated',
      'enrollment:updated',
      'course:updated',
      'notification:new'
    ];
    if (window.TGIRealtime?.on) {
      for (const evt of events) {
        window.TGIRealtime.on(evt, (payload) => {
          if (evt === 'admin:menu-badges' && payload?.counts) {
            applyCounts(payload.counts);
          } else {
            scheduleRefresh(200);
          }
        });
      }
    }

    // Also refresh shortly after clicking any admin menu tab (in case items were reviewed)
    document.addEventListener('click', (e) => {
      if (e.target.closest?.('button.admin-nav[data-admin-tab]')) {
        scheduleRefresh(1200);
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(initBadges, 450));
  } else {
    setTimeout(initBadges, 450);
  }
})();
