/* =====================================================================
 * uiMicro.js — Subtle, zero-shift micro-interactions (To Sent + Selection Hop)
 * Shared by index.html and accommodations.html. No external dependencies.
 * ===================================================================== */
(function () {
  const sentState = new WeakMap();
  const hopTimers = new WeakMap();

  const HOP_SELECTOR = [
    '.tracking-filter', '.tracking-tag-filter', '.cs-30-toggle-btn', '.cs-track-pill',
    '.tracking-prep-level-btn', '.tracking-prep-filter-btn', '.vault30-toggle-btn',
    '.hm-pill', '.hm-gap-pill',
    '.ac-core-pill', '.ac-grp-tag', '.ac-multi-toggle',
    '.gd-dock-seg-btn', '.gd-tf-dot-btn', '.gd-gf-btn', '.gd-cls-pill',
    '.an-card', '.ga-routine', '.sm-scope-btn',
    '.bagrut-tabs .gstat', '[data-subject-kpis] .gstat', '[data-act="bagrutReadinessClass"]', '#bagrut-whatif .seg button',
    '#settingsTabs .seg-tab', '.cohort-tab', '#quarantineReports .hr-pill',
    '[data-profile-tabs] .chip', '.care-lens-tab', '.care-stone'
  ].join(', ');

  const TRANSIENT_CLASSES = new Set([
    'is-active', 'is-selected', 'is-dimmed', 'is-open', 'active', 'ui-hop-pop'
  ]);

  const IGNORED_DATA_ATTRS = new Set(['data-sent', 'data-count']);

  const escHtml = s => String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  const escCss = s => {
    const str = String(s == null ? '' : s);
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(str);
    return str.replace(/([!"#$%&'()*+,./:;<=>?@[\\\]^`{|}~])/g, '\\$1');
  };

  const formatSentHtml = label => {
    const text = String(label || 'הועתק ✓').trim();
    const idx = text.indexOf('✓');
    if (idx === -1) {
      return `<span class="ui-sent-label">${escHtml(text)}</span>`;
    }
    const before = text.slice(0, idx).trim();
    const after = text.slice(idx + 1).trim();
    return `<span class="ui-sent-label">${before ? `<span>${escHtml(before)}</span>` : ''}<span class="ui-sent-check" aria-hidden="true">✓</span>${after ? `<span>${escHtml(after)}</span>` : ''}</span>`;
  };

  /**
   * Flashes an in-button confirmation state (data-sent="true") while locking minWidth
   * to guarantee zero horizontal layout shift in flex toolbars.
   * Safe on rapid double-clicks: preserves original innerHTML and only refreshes the timer.
   */
  function flashSent(btn, sentLabel = 'הועתק ✓', durationMs = 1500) {
    if (!btn) return false;
    const ms = Number(durationMs) > 0 ? Number(durationMs) : 1500;
    const isAlreadySent = (typeof btn.getAttribute === 'function' && btn.getAttribute('data-sent') === 'true')
      || (btn.dataset && btn.dataset.sent === 'true');
    const existing = sentState.get(btn);

    if (isAlreadySent && existing) {
      if (existing.timer != null && typeof clearTimeout === 'function') clearTimeout(existing.timer);
      existing.timer = setTimeout(() => restoreSent(btn), ms);
      return true;
    }

    const origHtml = btn.innerHTML;
    const origMinWidth = btn.style ? (btn.style.minWidth || '') : '';
    const rect = typeof btn.getBoundingClientRect === 'function' ? btn.getBoundingClientRect() : null;
    const width = rect && Number.isFinite(rect.width) && rect.width > 0 ? Math.ceil(rect.width) : 0;
    if (width > 0 && btn.style) {
      btn.style.minWidth = `${width}px`;
    }

    if (typeof btn.setAttribute === 'function') btn.setAttribute('data-sent', 'true');
    else if (btn.dataset) btn.dataset.sent = 'true';
    btn.innerHTML = formatSentHtml(sentLabel);

    const entry = { origHtml, origMinWidth, timer: null };
    entry.timer = setTimeout(() => restoreSent(btn), ms);
    sentState.set(btn, entry);
    return true;
  }

  function restoreSent(btn) {
    const entry = sentState.get(btn);
    if (!entry) return;
    sentState.delete(btn);
    if (entry.timer != null && typeof clearTimeout === 'function') clearTimeout(entry.timer);
    if (typeof btn.removeAttribute === 'function') btn.removeAttribute('data-sent');
    else if (btn.dataset) delete btn.dataset.sent;
    btn.innerHTML = entry.origHtml;
    if (btn.style) btn.style.minWidth = entry.origMinWidth;
  }

  function buildSelectorFor(el) {
    if (!el) return '';
    if (el.id) return `#${escCss(el.id)}`;
    const parts = [];
    if (el.classList && el.classList.length) {
      for (let i = 0; i < el.classList.length; i++) {
        const cls = el.classList[i];
        if (!cls || TRANSIENT_CLASSES.has(cls)) continue;
        parts.push(`.${escCss(cls)}`);
        if (parts.length >= 2) break;
      }
    }
    if (el.attributes && el.attributes.length) {
      let dataCount = 0;
      for (let i = 0; i < el.attributes.length; i++) {
        const attr = el.attributes[i];
        if (!attr || !attr.name || !attr.name.startsWith('data-')) continue;
        if (IGNORED_DATA_ATTRS.has(attr.name)) continue;
        const val = attr.value || '';
        parts.push(val === '' ? `[${attr.name}]` : `[${attr.name}="${val.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`);
        dataCount++;
        if (dataCount >= 4) break;
      }
    }
    return parts.join('');
  }

  function triggerHop(target) {
    if (!target || !target.classList) return;
    const prevTimer = hopTimers.get(target);
    if (prevTimer != null && typeof clearTimeout === 'function') clearTimeout(prevTimer);

    target.classList.remove('ui-hop-pop');
    // Force reflow so consecutive clicks on an in-place button re-trigger the animation
    void target.offsetWidth;
    target.classList.add('ui-hop-pop');

    const cleanup = () => {
      target.classList.remove('ui-hop-pop');
      const t = hopTimers.get(target);
      if (t != null && typeof clearTimeout === 'function') clearTimeout(t);
      hopTimers.delete(target);
      if (typeof target.removeEventListener === 'function') {
        target.removeEventListener('animationend', cleanup);
      }
    };
    if (typeof target.addEventListener === 'function') {
      target.addEventListener('animationend', cleanup, { once: true });
    }
    hopTimers.set(target, setTimeout(cleanup, 260));
  }

  function bindSelectionHop() {
    if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
    document.addEventListener('click', e => {
      const src = e.target && typeof e.target.closest === 'function' ? e.target.closest(HOP_SELECTOR) : null;
      if (!src || src.disabled) return;
      const selector = buildSelectorFor(src);
      const run = () => {
        const target = src.isConnected ? src : (selector && typeof document.querySelector === 'function' ? document.querySelector(selector) : null);
        if (target) triggerHop(target);
      };
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(run);
      }
    }, true);
  }

  bindSelectionHop();

  if (typeof window !== 'undefined') {
    window.UiMicro = {
      flashSent,
      restoreSent,
      triggerHop,
      buildSelectorFor,
      HOP_SELECTOR
    };
  }
})();
