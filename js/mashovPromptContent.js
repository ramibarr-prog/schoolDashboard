(function () {
  'use strict';

  if (location.origin !== 'https://web.mashov.info') return;
  if (window.__sdMashovPromptLoaded) return;
  window.__sdMashovPromptLoaded = true;

  const HOST_ID = 'sd-mashov-prompt-host';
  let host = null;
  let shadow = null;
  let mode = 'idle'; // 'idle' | 'prompt' | 'overlay' | 'toast'
  let checkTimer = null;
  let toastTimer = null;
  let checking = false;

  function isVisible(el) {
    return !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
  }

  function isLoggedInMashov() {
    const path = `${location.pathname || ''} ${location.hash || ''}`.toLowerCase();
    if (/\/login\b|\/auth\b|\/signin\b/.test(path)) return false;
    const passwords = document.querySelectorAll('input[type="password"]');
    for (const input of passwords) {
      if (isVisible(input)) return false;
    }
    return !!(document.querySelector('mat-sidenav-container, app-root nav, header, [class*="sidenav"], [class*="toolbar"]') ||
      (document.body && document.body.innerText.trim().length > 40));
  }

  function ensureShadow() {
    if (host && document.documentElement.contains(host) && shadow) return shadow;
    host = document.getElementById(HOST_ID);
    if (!host) {
      host = document.createElement('div');
      host.id = HOST_ID;
      host.style.cssText = 'all: initial; position: fixed; z-index: 2147483647; pointer-events: none; inset: 0;';
      (document.body || document.documentElement).appendChild(host);
    }
    shadow = host.shadowRoot || host.attachShadow({ mode: 'open' });
    return shadow;
  }

  function clearUi() {
    clearTimeout(toastTimer);
    if (shadow) shadow.innerHTML = '';
    if (host) {
      host.remove();
      host = null;
      shadow = null;
    }
    mode = 'idle';
  }

  const BASE_CSS = `
    :host { all: initial; font-family: 'Rubik', 'Segoe UI', Arial, sans-serif; direction: rtl; }
    * { box-sizing: border-box; font-family: inherit; }
    @keyframes sd-slide-up {
      from { opacity: 0; transform: translateY(14px); }
      to { opacity: 1; transform: translateY(0); }
    }
    .sd-card {
      pointer-events: auto;
      position: fixed;
      bottom: 20px;
      left: 20px;
      width: min(372px, calc(100vw - 32px));
      background: #1f2937;
      color: #f8fafc;
      border: 2px solid #f59e0b;
      border-top: 5px solid #f59e0b;
      border-radius: 14px;
      box-shadow: 0 16px 36px rgba(0, 0, 0, 0.35);
      padding: 16px 18px;
      display: flex;
      flex-direction: column;
      gap: 12px;
      direction: rtl;
      text-align: right;
      animation: sd-slide-up 0.25s ease-out;
    }
    .sd-badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      font-weight: 700;
      color: #111827;
      background: #f59e0b;
      padding: 3px 10px;
      border-radius: 999px;
      width: fit-content;
    }
    .sd-title {
      margin: 0;
      font-size: 15.5px;
      font-weight: 700;
      line-height: 1.45;
      color: #f8fafc;
    }
    .sd-actions {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .sd-row-secondary {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
    }
    button {
      border: 0;
      border-radius: 10px;
      padding: 9px 12px;
      font-size: 13.5px;
      font-weight: 600;
      cursor: pointer;
      transition: background 0.15s ease, border-color 0.15s ease, transform 0.08s ease;
    }
    button:active { transform: scale(0.99); }
    .sd-btn-primary {
      background: #f59e0b;
      color: #111827;
      font-size: 14.5px;
      font-weight: 700;
      padding: 11px 14px;
      box-shadow: 0 4px 12px rgba(245, 158, 11, 0.3);
    }
    .sd-btn-primary:hover { background: #fbbf24; }
    .sd-btn-secondary {
      background: #334155;
      color: #f1f5f9;
      border: 1px solid #64748b;
    }
    .sd-btn-secondary:hover { background: #475569; border-color: #94a3b8; }
    .sd-overlay {
      pointer-events: auto;
      position: fixed;
      inset: 0;
      background: rgba(20, 36, 28, 0.56);
      backdrop-filter: blur(2px);
      display: grid;
      place-items: center;
      padding: 20px;
      direction: rtl;
    }
    .sd-overlay-box {
      width: min(440px, 100%);
      background: #fffdf9;
      color: #22332b;
      border: 1px solid #c3d1c7;
      border-radius: 18px;
      box-shadow: 0 22px 54px rgba(15, 28, 22, 0.34);
      padding: 24px 24px 20px;
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      gap: 12px;
    }
    .sd-spinner {
      width: 34px;
      height: 34px;
      border: 3.5px solid #dce6de;
      border-top-color: #355747;
      border-radius: 50%;
      animation: sd-spin 0.85s linear infinite;
    }
    @keyframes sd-spin { to { transform: rotate(360deg); } }
    .sd-overlay-title {
      margin: 0;
      font-size: 17px;
      font-weight: 700;
      line-height: 1.45;
      color: #22332b;
    }
    .sd-overlay-progress {
      margin: 0;
      font-size: 13.5px;
      color: #4a5b51;
      min-height: 20px;
    }
    .sd-btn-cancel {
      margin-top: 4px;
      background: #f5ebe6;
      color: #8f3917;
      padding: 6px 14px;
      font-size: 12.5px;
      border-radius: 8px;
    }
    .sd-btn-cancel:hover { background: #ebd9d0; }
    .sd-toast {
      pointer-events: auto;
      position: fixed;
      bottom: 20px;
      left: 20px;
      max-width: min(360px, calc(100vw - 32px));
      padding: 12px 16px;
      border-radius: 12px;
      font-size: 14px;
      font-weight: 700;
      box-shadow: 0 16px 36px rgba(0, 0, 0, 0.35);
      direction: rtl;
      text-align: right;
      animation: sd-slide-up 0.25s ease-out;
    }
    .sd-toast-ok { background: #1f2937; color: #f8fafc; border: 2px solid #10b981; }
    .sd-toast-info { background: #1f2937; color: #f8fafc; border: 2px solid #f59e0b; }
  `;

  function sendMessageSafe(message) {
    return new Promise(resolve => {
      try {
        chrome.runtime.sendMessage(message, response => {
          if (chrome.runtime.lastError) resolve(null);
          else resolve(response || null);
        });
      } catch (e) {
        resolve(null);
      }
    });
  }

  function showPromptCard() {
    if (mode === 'overlay' || mode === 'prompt') return;
    clearTimeout(toastTimer);
    const root = ensureShadow();
    mode = 'prompt';
    root.innerHTML = `<style>${BASE_CSS}</style>
      <section class="sd-card" role="dialog" aria-label="אישור סנכרון יומי מהמשו״ב">
        <span class="sd-badge">לוח הבקרה הפדגוגי</span>
        <p class="sd-title">אישור העברה לצוות של עדכוני משוב מאתמול?</p>
        <div class="sd-actions">
          <button type="button" class="sd-btn-primary" data-sd-act="accept">כן, העבר עכשיו (כדקה)</button>
          <div class="sd-row-secondary">
            <button type="button" class="sd-btn-secondary" data-sd-act="snooze">דחה בשעה</button>
            <button type="button" class="sd-btn-secondary" data-sd-act="tomorrow">דחה למחר</button>
          </div>
        </div>
      </section>`;
    root.querySelector('[data-sd-act="accept"]').addEventListener('click', async () => {
      showOverlay('מתחיל שאיבת נתונים...');
      const res = await sendMessageSafe({ type: 'SD_PROMPT_ACCEPT' });
      if (!res || !res.ok) {
        showToast('העדכון לא הושלם, אין צורך לעשות דבר', 'info', 4000);
      }
    });
    root.querySelector('[data-sd-act="snooze"]').addEventListener('click', async () => {
      clearUi();
      await sendMessageSafe({ type: 'SD_PROMPT_SNOOZE' });
    });
    root.querySelector('[data-sd-act="tomorrow"]').addEventListener('click', async () => {
      clearUi();
      await sendMessageSafe({ type: 'SD_PROMPT_DISMISS_TODAY' });
    });
  }

  function showOverlay(progressText = '') {
    clearTimeout(toastTimer);
    const root = ensureShadow();
    mode = 'overlay';
    root.innerHTML = `<style>${BASE_CSS}</style>
      <div class="sd-overlay" role="dialog" aria-modal="true" aria-label="מעביר עדכוני משו״ב לצוות">
        <div class="sd-overlay-box">
          <div class="sd-spinner" aria-hidden="true"></div>
          <p class="sd-overlay-title">מעביר עדכוני משו״ב לצוות... נא להמתין כדקה</p>
          <p class="sd-overlay-progress" data-sd-progress></p>
          <button type="button" class="sd-btn-cancel" data-sd-act="cancel">עצור / ביטול</button>
        </div>
      </div>`;
    const prog = root.querySelector('[data-sd-progress]');
    if (prog && progressText) prog.textContent = progressText;
    root.querySelector('[data-sd-act="cancel"]').addEventListener('click', async () => {
      window.postMessage({ type: 'SD_MASHOV_CANCEL' }, location.origin);
      clearUi();
      const res = await sendMessageSafe({ type: 'SD_PROMPT_CANCEL' });
      if (res && res.mode === 'prompt') {
        showToast('העברת העדכון נעצרה — נציע שוב בעוד שעה', 'info', 4000);
      }
    });
  }

  function updateOverlayProgress(message) {
    if (mode !== 'overlay' || !shadow) return;
    const prog = shadow.querySelector('[data-sd-progress]');
    if (prog && message) prog.textContent = message;
  }

  function showToast(message, kind = 'ok', durationMs = 3000) {
    clearTimeout(toastTimer);
    const root = ensureShadow();
    mode = 'toast';
    root.innerHTML = `<style>${BASE_CSS}</style>
      <div class="sd-toast ${kind === 'ok' ? 'sd-toast-ok' : 'sd-toast-info'}" role="status" aria-live="polite"></div>`;
    const box = root.querySelector('.sd-toast');
    if (box) box.textContent = message;
    toastTimer = setTimeout(() => {
      if (mode === 'toast') clearUi();
    }, durationMs);
  }

  async function evaluatePrompt() {
    if (checking || mode === 'overlay' || mode === 'prompt') return;
    if (!isLoggedInMashov()) return;
    checking = true;
    try {
      const res = await sendMessageSafe({ type: 'SD_PROMPT_SHOULD_SHOW' });
      if (res && res.show && isLoggedInMashov() && mode === 'idle') {
        showPromptCard();
      }
    } finally {
      checking = false;
    }
  }

  function scheduleEvaluate(delay = 600) {
    clearTimeout(checkTimer);
    checkTimer = setTimeout(evaluatePrompt, delay);
  }

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || !message.type) return;
      if (message.type === 'SD_MASHOV_SESSION_STATUS') {
        sendResponse({ ok: true, loggedIn: isLoggedInMashov(), url: location.href });
      } else if (message.type === 'SD_PROMPT_CHECK') {
        evaluatePrompt();
        sendResponse({ ok: true });
      } else if (message.type === 'SD_PROMPT_HIDE') {
        if (mode === 'prompt') clearUi();
        sendResponse({ ok: true });
      } else if (message.type === 'SD_OVERLAY_START') {
        showOverlay(message.message || '');
      } else if (message.type === 'SD_OVERLAY_PROGRESS') {
        updateOverlayProgress(message.message || '');
      } else if (message.type === 'SD_OVERLAY_CLOSE') {
        clearUi();
      } else if (message.type === 'SD_OVERLAY_DONE') {
        showToast('העדכון הועבר לצוות בהצלחה ✓', 'ok', 3000);
      } else if (message.type === 'SD_OVERLAY_AUTH_REQUIRED') {
        showToast('נדרשת התחברות לגוגל בלשונית לוח הבקרה שנפתחה', 'info', 5000);
      } else if (message.type === 'SD_OVERLAY_CANCELLED') {
        showToast('העברת העדכון נעצרה — נציע שוב בעוד שעה', 'info', 4000);
      } else if (message.type === 'SD_OVERLAY_ERROR') {
        showToast('העדכון לא הושלם, אין צורך לעשות דבר', 'info', 4000);
      }
    });
  }

  window.addEventListener('hashchange', () => scheduleEvaluate(500));
  window.addEventListener('popstate', () => scheduleEvaluate(500));

  for (const method of ['pushState', 'replaceState']) {
    const orig = history[method];
    if (typeof orig === 'function') {
      history[method] = function (...args) {
        const result = orig.apply(this, args);
        scheduleEvaluate(500);
        return result;
      };
    }
  }

  const observer = new MutationObserver(() => {
    if (mode === 'idle') scheduleEvaluate(900);
  });
  if (document.documentElement) {
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }
  scheduleEvaluate(800);
})();
