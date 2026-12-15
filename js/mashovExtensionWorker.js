'use strict';

const RUNNING_TTL_MS = 5 * 60 * 1000;
const SNOOZE_MS = 60 * 60 * 1000;
const HANDSHAKE_TIMEOUT_MS = 45 * 1000;
const SNOOZE_ALARM = 'sd-mashov-snooze';
const HANDSHAKE_ALARM = 'sd-mashov-handshake-timeout';
const STORAGE_KEYS = ['lastDoneDate', 'lastSyncAt', 'snoozeUntil', 'isRunning', 'lastHeartbeatDate', 'installId', 'telemetryUrl'];
const MASHOV_HOME_URL = 'https://web.mashov.info/';
const HEALTH_EVENTS = new Set(['HEARTBEAT', 'IMPORT_DONE', 'SCRAPE_FAILED', 'IMPORT_FAILED', 'IMPORT_TIMEOUT', 'AUTH_REQUIRED', 'DEFERRED_TOMORROW']);
const dashboardUrl = /^https:\/\/ramibarr-prog\.github\.io\/schoolDashboard\/(?:index\.html)?(?:[?#]|$)/;

function sanitizeTelemetryField(value, maxLen = 160) {
  return String(value || '')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function localDateKey(ts = Date.now()) {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function isRunningActive(isRunning, now = Date.now()) {
  if (!isRunning || !isRunning.active) return false;
  const startedAt = Number(isRunning.startedAt);
  if (!Number.isFinite(startedAt)) return false;
  const elapsed = now - startedAt;
  return elapsed < RUNNING_TTL_MS && elapsed >= -60000;
}

function shouldShowMashovPrompt(state = {}, now = Date.now()) {
  if (!state) return true;
  if (state.lastDoneDate === localDateKey(now)) return false;
  if (now < (Number(state.snoozeUntil) || 0)) return false;
  if (isRunningActive(state.isRunning, now)) return false;
  return true;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    RUNNING_TTL_MS,
    SNOOZE_MS,
    HANDSHAKE_TIMEOUT_MS,
    SNOOZE_ALARM,
    HANDSHAKE_ALARM,
    HEALTH_EVENTS,
    localDateKey,
    isRunningActive,
    shouldShowMashovPrompt,
    sanitizeTelemetryField
  };
}

if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onConnect) {
  let active = null;
  let heartbeatInFlight = false;

  function getSyncState() {
    if (!chrome.storage || !chrome.storage.local) return Promise.resolve({});
    return new Promise(resolve => {
      chrome.storage.local.get(STORAGE_KEYS, data => resolve(data || {}));
    });
  }

  function setSyncState(patch) {
    if (!chrome.storage || !chrome.storage.local) return Promise.resolve();
    return new Promise(resolve => {
      chrome.storage.local.set(patch, () => resolve());
    });
  }

  async function getOrCreateInstallId(state) {
    if (state && typeof state.installId === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(state.installId)) {
      return state.installId;
    }
    const id = (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
      ? crypto.randomUUID()
      : 'ext-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
    await setSyncState({ installId: id });
    return id;
  }

  async function reportHealth(event, details = {}) {
    try {
      if (!HEALTH_EVENTS.has(event) || typeof fetch !== 'function') return false;
      const state = await getSyncState();
      const url = typeof state.telemetryUrl === 'string' ? state.telemetryUrl.trim() : '';
      if (!/^https:\/\/script\.google\.com\//.test(url)) return false;
      const installId = await getOrCreateInstallId(state);
      let version = '';
      try { version = chrome.runtime.getManifest().version || ''; } catch (e) {}
      const payload = {
        action: 'extensionHealth',
        event,
        version: sanitizeTelemetryField(version, 32),
        installId,
        step: sanitizeTelemetryField(details.step, 160),
        error: sanitizeTelemetryField(details.error, 160),
        ts: Date.now()
      };
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 5000) : null;
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(payload),
          signal: controller ? controller.signal : undefined
        });
        return !!(res && res.ok);
      } finally {
        if (timer) clearTimeout(timer);
      }
    } catch (e) {
      return false;
    }
  }

  async function maybeSendHeartbeat(stateOverride) {
    if (heartbeatInFlight) return false;
    const state = stateOverride || await getSyncState();
    const today = localDateKey();
    if (state.lastHeartbeatDate === today) return false;
    heartbeatInFlight = true;
    try {
      const ok = await reportHealth('HEARTBEAT');
      if (ok) await setSyncState({ lastHeartbeatDate: today });
      return ok;
    } finally {
      heartbeatInFlight = false;
    }
  }

  function withTimeout(promise, message) {
    let timer;
    return Promise.race([
      promise,
      new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error(message)), 10000); })
    ]).finally(() => clearTimeout(timer));
  }

  function sendTabMessage(tabId, message) {
    if (!tabId || !chrome.tabs || typeof chrome.tabs.sendMessage !== 'function') return Promise.resolve();
    return chrome.tabs.sendMessage(tabId, message).catch(() => {});
  }

  async function broadcastMashov(message) {
    try {
      const tabs = await chrome.tabs.query({ url: 'https://web.mashov.info/*' });
      await Promise.all(tabs.map(t => sendTabMessage(t.id, message)));
    } catch (e) {}
  }

  async function focusTab(tab) {
    if (!tab || !tab.id) return;
    try {
      await chrome.tabs.update(tab.id, { active: true });
      if (tab.windowId) await chrome.windows.update(tab.windowId, { focused: true });
    } catch (error) {
      console.error('Mashov tab focus', error);
    }
  }

  async function unlockRunning(extra = {}) {
    await setSyncState(Object.assign({ isRunning: { active: false, startedAt: 0 } }, extra));
  }

  function finishDashboardRun(run, error) {
    if (active !== run) return;
    active = null;
    clearTimeout(run.connectTimer);
    clearTimeout(run.transferTimer);
    if (error && run.mashov) {
      try { run.mashov.postMessage({ type: 'cancel' }); } catch (e) { console.error('Mashov cancellation', e); }
    }
    if (run.mashov) {
      try { run.mashov.disconnect(); } catch (e) { console.error('Mashov bridge disconnect', e); }
    }
    try {
      run.dashboard.postMessage(error ? { type: 'error', message: error } : { type: 'done' });
    } catch (e) { console.error('Mashov dashboard disconnected', e); }
    unlockRunning(error ? {} : { lastDoneDate: localDateKey(), lastSyncAt: Date.now() });
    if (!error) {
      reportHealth('IMPORT_DONE');
    } else if (!run.healthReported) {
      reportHealth(run.scrapeError ? 'SCRAPE_FAILED' : 'IMPORT_FAILED', { step: run.lastStep || '', error });
    }
    if (run.mashovTab && run.mashovTab.id) {
      sendTabMessage(run.mashovTab.id, { type: 'SD_OVERLAY_CLOSE' });
    }
    focusTab(run.dashboardTab);
  }

  async function finishPromptRun(run, status, errorMsg, healthEvent) {
    if (active !== run) return;
    active = null;
    clearTimeout(run.connectTimer);
    await chrome.alarms?.clear(HANDSHAKE_ALARM)?.catch(() => {});
    if (status !== 'done' && run.mashov) {
      try { run.mashov.postMessage({ type: 'cancel' }); } catch (e) {}
    }
    if (run.mashov) {
      try { run.mashov.disconnect(); } catch (e) {}
    }
    if (run.dashboard) {
      try { run.dashboard.disconnect(); } catch (e) {}
    }
    if (status === 'cancelled') {
      const snoozeUntil = Date.now() + SNOOZE_MS;
      await unlockRunning({ snoozeUntil });
      await chrome.alarms?.create(SNOOZE_ALARM, { delayInMinutes: 60 });
    } else if (status === 'done') {
      await unlockRunning({ lastDoneDate: localDateKey(), lastSyncAt: Date.now() });
    } else {
      await unlockRunning({ lastDoneDate: localDateKey() });
    }
    if (status === 'done') {
      reportHealth('IMPORT_DONE');
    } else if (status === 'timeout') {
      reportHealth('IMPORT_TIMEOUT', { step: run.lastStep || 'handshake', error: errorMsg || '' });
    } else if (status === 'error') {
      reportHealth(healthEvent || (run.scrapeError ? 'SCRAPE_FAILED' : 'IMPORT_FAILED'), {
        step: run.lastStep || '',
        error: errorMsg || ''
      });
    }
    if (run.openedByExtension && run.dashboardTab && run.dashboardTab.id) {
      if (status === 'done') await new Promise(resolve => setTimeout(resolve, 400));
      await chrome.tabs.remove(run.dashboardTab.id).catch(() => {});
      await focusTab(run.mashovTab);
    }
    if (run.mashovTab && run.mashovTab.id) {
      if (status === 'cancelled') {
        await sendTabMessage(run.mashovTab.id, { type: 'SD_OVERLAY_CANCELLED', message: errorMsg || '' });
      } else {
        const msgType = status === 'done' ? 'SD_OVERLAY_DONE' : 'SD_OVERLAY_ERROR';
        await sendTabMessage(run.mashovTab.id, { type: msgType, message: errorMsg || '' });
      }
    }
  }

  async function startMashovScrape(run, tab) {
    run.mashovTab = tab;
    const connected = new Promise((resolve, reject) => {
      run.connected = resolve;
      run.connectTimer = setTimeout(() => reject(new Error('החיבור ללשונית משו״ב לא נוצר.')), 4000);
    });
    await withTimeout(Promise.all([
      chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['js/mashovExtensionBridge.js'] }),
      connected
    ]), 'הפעלת החיבור למשוב נכשלה: פג הזמן.');
    clearTimeout(run.connectTimer);
    if (active !== run) return;
    await withTimeout(chrome.tabs.update(tab.id, { active: true }), 'המעבר ללשונית משו״ב נכשל: פג הזמן.');
    if (active !== run) return;
    await withTimeout(chrome.windows.update(tab.windowId, { focused: true }), 'המעבר לחלון משו״ב נכשל: פג הזמן.');
    if (active !== run) return;
    await withTimeout(chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'MAIN', files: ['js/mashovConnector.js'] }),
      'הפעלת הסנכרון במשו״ב נכשלה: פג הזמן.');
  }

  async function startDashboardRun(run) {
    try {
      const tabs = await withTimeout(chrome.tabs.query({ url: 'https://web.mashov.info/*' }), 'איתור לשונית משו״ב נכשל: פג הזמן.');
      if (active !== run) return;
      if (tabs.length !== 1)
        throw new Error(tabs.length ? 'יש להשאיר לשונית משו״ב אחת פתוחה בלבד.' : 'יש לפתוח את משו״ב ולהתחבר לפני הסנכרון.');
      await sendTabMessage(tabs[0].id, { type: 'SD_OVERLAY_START', message: 'מתחיל ייצוא 7 קבצים...' });
      await startMashovScrape(run, tabs[0]);
    } catch (error) {
      console.error('Mashov sync start', error);
      run.scrapeError = true;
      finishDashboardRun(run, error.message || 'לא ניתן להתחיל את הסנכרון.');
    }
  }

  async function deliverPromptFiles(run) {
    if (active !== run) return;
    try {
      if (run.mashov) {
        try { run.mashov.disconnect(); } catch (e) {}
        run.mashov = null;
      }
      const tabs = await chrome.tabs.query({ url: 'https://ramibarr-prog.github.io/schoolDashboard/*' });
      const existing = tabs.find(t => t.url && dashboardUrl.test(t.url));
      if (existing) {
        run.dashboardTab = existing;
        run.openedByExtension = false;
      } else {
        run.dashboardTab = await chrome.tabs.create({
          url: 'https://ramibarr-prog.github.io/schoolDashboard/?autoSync=1',
          active: false
        });
        run.openedByExtension = true;
      }
      run.waitingHandshake = true;
      await chrome.alarms.create(HANDSHAKE_ALARM, { when: Date.now() + HANDSHAKE_TIMEOUT_MS });
      await sendTabMessage(run.dashboardTab.id, { type: 'SD_AUTO_SYNC_PING' });
    } catch (error) {
      console.error('Mashov dashboard delivery', error);
      await finishPromptRun(run, 'error', error.message);
    }
  }

  chrome.runtime.onInstalled?.addListener(() => {
    unlockRunning();
  });

  chrome.runtime.onStartup?.addListener(() => {
    unlockRunning();
  });

  chrome.alarms?.onAlarm?.addListener(alarm => {
    if (!alarm) return;
    if (alarm.name === SNOOZE_ALARM) {
      broadcastMashov({ type: 'SD_PROMPT_CHECK' });
    } else if (alarm.name === HANDSHAKE_ALARM) {
      if (active && active.mode === 'prompt' && active.waitingHandshake) {
        finishPromptRun(active, 'timeout', 'פג הזמן להשלמת הקליטה בדשבורד.');
      }
    }
  });

  function probeMashovTabSession(tabId) {
    if (!tabId || !chrome.tabs || typeof chrome.tabs.sendMessage !== 'function') {
      return Promise.resolve({ responsive: false, loggedIn: false });
    }
    let timer;
    return Promise.race([
      chrome.tabs.sendMessage(tabId, { type: 'SD_MASHOV_SESSION_STATUS' })
        .then(res => (res && res.ok ? { responsive: true, loggedIn: Boolean(res.loggedIn) } : { responsive: false, loggedIn: false }))
        .catch(() => ({ responsive: false, loggedIn: false })),
      new Promise(resolve => { timer = setTimeout(() => resolve({ responsive: false, loggedIn: false }), 1500); })
    ]).finally(() => clearTimeout(timer));
  }

  async function inspectMashovTabs(preferredTabId = null) {
    const mashovTabs = await chrome.tabs.query({ url: 'https://web.mashov.info/*' }).catch(() => []);
    if (!mashovTabs.length) {
      return { loggedInTab: null, loginTab: null, unresponsiveTab: null, tabs: [] };
    }
    const activeTabs = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
    const currentActiveId = activeTabs && activeTabs[0] ? activeTabs[0].id : null;
    const ordered = [...mashovTabs].sort((a, b) => {
      if (preferredTabId != null) {
        if (a.id === preferredTabId && b.id !== preferredTabId) return -1;
        if (b.id === preferredTabId && a.id !== preferredTabId) return 1;
      }
      if (currentActiveId != null) {
        if (a.id === currentActiveId && b.id !== currentActiveId) return -1;
        if (b.id === currentActiveId && a.id !== currentActiveId) return 1;
      }
      if (Boolean(a.active) !== Boolean(b.active)) return a.active ? -1 : 1;
      return 0;
    });
    let loggedInTab = null;
    let loginTab = null;
    let unresponsiveTab = null;
    for (const tab of ordered) {
      const probe = await probeMashovTabSession(tab.id);
      if (probe.responsive && probe.loggedIn) {
        loggedInTab = tab;
        break;
      }
      if (probe.responsive && !probe.loggedIn && !loginTab) {
        loginTab = tab;
      } else if (!probe.responsive && !unresponsiveTab) {
        unresponsiveTab = tab;
      }
    }
    return { loggedInTab, loginTab, unresponsiveTab, tabs: ordered };
  }

  async function startPromptSyncForTab(tab, { showOverlay = false } = {}) {
    const state = await getSyncState();
    if (active || isRunningActive(state.isRunning, Date.now())) {
      return { ok: false, reason: 'busy' };
    }
    await setSyncState({ isRunning: { active: true, startedAt: Date.now() } });
    await chrome.alarms?.clear(SNOOZE_ALARM)?.catch(() => {});
    const run = {
      mode: 'prompt',
      mashovTab: tab,
      mashov: null,
      dashboardTab: null,
      dashboard: null,
      openedByExtension: false,
      bufferedMessages: [],
      waitingHandshake: false,
      authPending: false
    };
    active = run;
    if (showOverlay && tab && tab.id) {
      await sendTabMessage(tab.id, { type: 'SD_OVERLAY_START', message: 'מתחיל שאיבת נתונים...' });
    }
    (async () => {
      try {
        await startMashovScrape(run, tab);
      } catch (error) {
        console.error('Mashov prompt sync start', error);
        run.scrapeError = true;
        await finishPromptRun(run, 'error', error.message, 'SCRAPE_FAILED');
      }
    })();
    return { ok: true };
  }

  chrome.runtime.onMessage?.addListener((message, sender, sendResponse) => {
    if (!message || !message.type) return;
    if (message.type === 'SD_EXTENSION_CONFIG' && sender && sender.tab && sender.tab.url && dashboardUrl.test(sender.tab.url)) {
      const rawUrl = typeof message.telemetryUrl === 'string' ? message.telemetryUrl.trim() : '';
      const telemetryUrl = /^https:\/\/script\.google\.com\//.test(rawUrl) ? rawUrl : '';
      (async () => {
        const state = await getSyncState();
        await setSyncState({ telemetryUrl });
        await getOrCreateInstallId(state);
        if (telemetryUrl && state.lastHeartbeatDate !== localDateKey()) {
          const mashovTabs = await chrome.tabs.query({ url: 'https://web.mashov.info/*' }).catch(() => []);
          if (mashovTabs.length) await maybeSendHeartbeat();
        }
        sendResponse({ ok: true });
      })();
      return true;
    }

    const isExtensionPopup = !sender?.tab && (!chrome.runtime?.id || !sender?.id || sender.id === chrome.runtime.id);
    if (isExtensionPopup && message.type === 'SD_POPUP_GET_STATUS') {
      (async () => {
        const state = await getSyncState();
        const running = Boolean(active || isRunningActive(state.isRunning, Date.now()));
        const lastSyncAt = Number(state.lastSyncAt) || 0;
        const lastDoneDate = state.lastDoneDate || '';
        if (running) {
          sendResponse({ ok: true, running: true, status: 'running', lastSyncAt, lastDoneDate, tabId: null });
          return;
        }
        const { loggedInTab, loginTab, unresponsiveTab } = await inspectMashovTabs();
        if (loggedInTab) {
          sendResponse({ ok: true, running: false, status: 'ready', lastSyncAt, lastDoneDate, tabId: loggedInTab.id });
        } else if (unresponsiveTab && !loginTab) {
          sendResponse({ ok: true, running: false, status: 'unresponsive', lastSyncAt, lastDoneDate, tabId: unresponsiveTab.id });
        } else {
          sendResponse({ ok: true, running: false, status: 'needs_login', lastSyncAt, lastDoneDate, tabId: loginTab ? loginTab.id : null });
        }
      })();
      return true;
    }

    if (isExtensionPopup && message.type === 'SD_POPUP_START_SYNC') {
      (async () => {
        const state = await getSyncState();
        if (active || isRunningActive(state.isRunning, Date.now())) {
          sendResponse({ ok: false, reason: 'busy' });
          return;
        }
        const preferredTabId = Number.isInteger(message.tabId) ? message.tabId : null;
        const { loggedInTab, loginTab, unresponsiveTab } = await inspectMashovTabs(preferredTabId);
        if (!loggedInTab) {
          if (unresponsiveTab && !loginTab) {
            sendResponse({ ok: false, reason: 'unresponsive', message: 'יש לרענן את דף המשו״ב ולנסות שוב' });
          } else {
            sendResponse({ ok: false, reason: 'needs_login', message: 'יש להתחבר למשו״ב כדי לסנכרן' });
          }
          return;
        }
        await focusTab(loggedInTab);
        const result = await startPromptSyncForTab(loggedInTab, { showOverlay: true });
        sendResponse(result);
      })();
      return true;
    }

    if (isExtensionPopup && message.type === 'SD_POPUP_OPEN_MASHOV') {
      (async () => {
        const mashovTabs = await chrome.tabs.query({ url: 'https://web.mashov.info/*' }).catch(() => []);
        const preferredTabId = Number.isInteger(message.tabId) ? message.tabId : null;
        const target = (preferredTabId != null && mashovTabs.find(t => t.id === preferredTabId)) || mashovTabs[0] || null;
        if (target) {
          await focusTab(target);
        } else {
          await chrome.tabs.create({ url: MASHOV_HOME_URL, active: true });
        }
        sendResponse({ ok: true });
      })();
      return true;
    }

    const isMashovSender = sender && sender.tab && sender.tab.url && new URL(sender.tab.url).origin === 'https://web.mashov.info';
    if (!isMashovSender) return;

    if (message.type === 'SD_PROMPT_SHOULD_SHOW') {
      getSyncState().then(state => {
        maybeSendHeartbeat(state);
        sendResponse({ show: !active && shouldShowMashovPrompt(state, Date.now()) });
      });
      return true;
    }

    if (message.type === 'SD_PROMPT_SNOOZE') {
      const snoozeUntil = Date.now() + SNOOZE_MS;
      setSyncState({ snoozeUntil }).then(() => {
        chrome.alarms.create(SNOOZE_ALARM, { delayInMinutes: 60 });
        sendResponse({ ok: true, snoozeUntil });
      });
      return true;
    }

    if (message.type === 'SD_PROMPT_DISMISS_TODAY') {
      setSyncState({ lastDoneDate: localDateKey() }).then(() => {
        chrome.alarms?.clear(SNOOZE_ALARM)?.catch(() => {});
        reportHealth('DEFERRED_TOMORROW');
        sendResponse({ ok: true });
      });
      return true;
    }

    if (message.type === 'SD_PROMPT_CANCEL') {
      const cancelledMode = active ? active.mode : 'prompt';
      if (active && active.mode === 'prompt') {
        finishPromptRun(active, 'cancelled', 'התהליך נעצר ידנית');
      } else if (active && active.mode === 'dashboard') {
        finishDashboardRun(active, 'הסנכרון נעצר ידנית.');
      } else {
        const snoozeUntil = Date.now() + SNOOZE_MS;
        setSyncState({ snoozeUntil, isRunning: { active: false, startedAt: 0 } }).then(() => {
          chrome.alarms?.create(SNOOZE_ALARM, { delayInMinutes: 60 });
        });
      }
      sendResponse({ ok: true, mode: cancelledMode });
      return true;
    }

    if (message.type === 'SD_PROMPT_ACCEPT') {
      startPromptSyncForTab(sender.tab, { showOverlay: false }).then(sendResponse);
      return true;
    }
  });

  chrome.runtime.onConnect.addListener(port => {
    const sender = port.sender;
    if (!sender || !sender.tab || sender.frameId !== 0 || !sender.url) { port.disconnect(); return; }

    if (port.name === 'sd-dashboard' && dashboardUrl.test(sender.url)) {
      let run = null;
      port.onMessage.addListener(async message => {
        if (!message) return;
        if (message.type === 'start') {
          const state = await getSyncState();
          if (active || run || isRunningActive(state.isRunning, Date.now())) {
            port.postMessage({ type: 'error', message: 'סנכרון אחר כבר פועל. המתינו לסיומו.' });
            return;
          }
          await setSyncState({ isRunning: { active: true, startedAt: Date.now() } });
          await broadcastMashov({ type: 'SD_PROMPT_HIDE' });
          run = { mode: 'dashboard', dashboard: port, dashboardTab: sender.tab, mashov: null };
          active = run;
          startDashboardRun(run);
        } else if (active === run && run) {
          if (message.type === 'cancel') finishDashboardRun(run, message.message || 'הסנכרון בוטל.');
          else if (message.type === 'received') finishDashboardRun(run, message.ok ? null : (message.message || 'קליטת הקבצים נכשלה.'));
        }
      });
      port.onDisconnect.addListener(() => {
        if (active === run && run) finishDashboardRun(run, 'החיבור ללוח הבקרה נותק.');
      });
      return;
    }

    if (port.name === 'sd-auto-sync' && dashboardUrl.test(sender.url) &&
        active && active.mode === 'prompt' && active.dashboardTab && sender.tab.id === active.dashboardTab.id && !active.dashboard) {
      const run = active;
      run.dashboard = port;
      try {
        for (const msg of run.bufferedMessages) {
          port.postMessage(msg);
        }
      } catch (error) {
        finishPromptRun(run, 'error', 'העברת הנתונים ללוח הבקרה נכשלה.');
        return;
      }
      port.onMessage.addListener(message => {
        if (active !== run || !message) return;
        if (message.type === 'IMPORT_DONE') {
          finishPromptRun(run, 'done');
        } else if (message.type === 'IMPORT_FAILED') {
          finishPromptRun(run, 'error', message.message || 'קליטת הקבצים נכשלה.', 'IMPORT_FAILED');
        } else if (message.type === 'AUTH_REQUIRED') {
          chrome.alarms.clear(HANDSHAKE_ALARM).catch(() => {});
          run.waitingHandshake = false;
          run.authPending = true;
          reportHealth('AUTH_REQUIRED', { step: run.lastStep || 'auth' });
          focusTab(run.dashboardTab);
          if (run.mashovTab && run.mashovTab.id) {
            sendTabMessage(run.mashovTab.id, { type: 'SD_OVERLAY_AUTH_REQUIRED' });
          }
        }
      });
      port.onDisconnect.addListener(() => {
        if (active === run) {
          finishPromptRun(run, 'error', 'לשונית לוח הבקרה נסגרה לפני סיום הסנכרון.');
        }
      });
      return;
    }

    if (port.name === 'sd-mashov' && new URL(sender.url).origin === 'https://web.mashov.info' &&
        active && active.mashovTab && sender.tab.id === active.mashovTab.id && !active.mashov) {
      const run = active;
      run.mashov = port;
      run.connected();
      port.onMessage.addListener(message => {
        if (active !== run || !message) return;
        if (message.type === 'error') {
          run.scrapeError = true;
          if (run.mode === 'prompt') finishPromptRun(run, 'error', message.message || 'הסנכרון במשו״ב נכשל.', 'SCRAPE_FAILED');
          else finishDashboardRun(run, message.message || 'הסנכרון במשו״ב נכשל.');
          return;
        }
        if (!['progress', 'file-start', 'file-chunk', 'files-end'].includes(message.type)) return;

        if (message.type === 'progress') {
          run.lastStep = sanitizeTelemetryField(message.message, 160);
        }

        if (run.mode === 'prompt') {
          if (message.type === 'progress') {
            sendTabMessage(run.mashovTab.id, { type: 'SD_OVERLAY_PROGRESS', message: message.message || '' });
            return;
          }
          run.bufferedMessages.push(message);
          if (message.type === 'files-end') {
            sendTabMessage(run.mashovTab.id, { type: 'SD_OVERLAY_PROGRESS', message: 'שומר נתונים לצוות בלוח הבקרה...' });
            deliverPromptFiles(run);
          }
          return;
        }

        if (message.type === 'progress' && run.mashovTab && run.mashovTab.id) {
          sendTabMessage(run.mashovTab.id, { type: 'SD_OVERLAY_PROGRESS', message: message.message || '' });
        }
        try { run.dashboard.postMessage(message); }
        catch (error) { finishDashboardRun(run, 'החיבור ללוח הבקרה נותק.'); return; }
        if (message.type === 'files-end') {
          run.transferTimer = setTimeout(() => finishDashboardRun(run, 'לוח הבקרה לא אישר את קבלת הקבצים.'), 30000);
        }
      });
      port.onDisconnect.addListener(() => {
        if (active === run) {
          if (run.mode === 'prompt' && run.waitingHandshake) return;
          if (run.mode === 'prompt') finishPromptRun(run, 'error', 'החיבור ללשונית משו״ב נותק.');
          else finishDashboardRun(run, 'החיבור ללשונית משו״ב נותק. ודאו שהלשונית פתוחה ונסו שוב.');
        }
      });
      return;
    }

    port.disconnect();
  });
}
