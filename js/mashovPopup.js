'use strict';

function localDateKeyPopup(ts) {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatLastSync(lastSyncAt, lastDoneDate = '', now = Date.now()) {
  const ts = Number(lastSyncAt);
  if (Number.isFinite(ts) && ts > 0) {
    const d = new Date(ts);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const timeStr = `${hh}:${mm}`;
    const todayKey = localDateKeyPopup(now);
    const yesterdayKey = localDateKeyPopup(now - 24 * 60 * 60 * 1000);
    const syncKey = localDateKeyPopup(ts);
    if (syncKey === todayKey) return `סנכרון אחרון: היום, ${timeStr}`;
    if (syncKey === yesterdayKey) return `סנכרון אחרון: אתמול, ${timeStr}`;
    const dd = String(d.getDate()).padStart(2, '0');
    const mo = String(d.getMonth() + 1).padStart(2, '0');
    return `סנכרון אחרון: ${dd}.${mo}, ${timeStr}`;
  }
  if (typeof lastDoneDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(lastDoneDate)) {
    const todayKey = localDateKeyPopup(now);
    const yesterdayKey = localDateKeyPopup(now - 24 * 60 * 60 * 1000);
    if (lastDoneDate === todayKey) return 'סנכרון אחרון: היום';
    if (lastDoneDate === yesterdayKey) return 'סנכרון אחרון: אתמול';
    const [, mo, dd] = lastDoneDate.split('-');
    return `סנכרון אחרון: ${dd}.${mo}`;
  }
  return 'טרם בוצע סנכרון';
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { formatLastSync };
}

if (typeof document !== 'undefined' && typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
  let currentTabId = null;
  let lastMeta = { lastSyncAt: 0, lastDoneDate: '' };

  const lastSyncEl = document.getElementById('lastSyncText');
  const statusBox = document.getElementById('statusBox');
  const statusSpinner = document.getElementById('statusSpinner');
  const statusText = document.getElementById('statusText');
  const syncBtn = document.getElementById('syncBtn');
  const openMashovBtn = document.getElementById('openMashovBtn');

  function sendRuntimeMessage(message) {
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

  function renderState(data) {
    currentTabId = data && Number.isInteger(data.tabId) ? data.tabId : null;
    if (data && (data.lastSyncAt !== undefined || data.lastDoneDate !== undefined)) {
      lastMeta = { lastSyncAt: data.lastSyncAt || 0, lastDoneDate: data.lastDoneDate || '' };
    }
    if (lastSyncEl) {
      lastSyncEl.textContent = formatLastSync(lastMeta.lastSyncAt, lastMeta.lastDoneDate);
    }
    const status = data?.status || 'needs_login';
    if (status === 'running') {
      statusBox.hidden = false;
      statusBox.classList.remove('is-warn');
      statusSpinner.hidden = false;
      statusText.textContent = 'מסנכרן נתונים כרגע...';
      syncBtn.disabled = true;
      openMashovBtn.hidden = true;
    } else if (status === 'ready') {
      statusBox.hidden = true;
      statusSpinner.hidden = true;
      syncBtn.disabled = false;
      openMashovBtn.hidden = true;
    } else if (status === 'unresponsive') {
      statusBox.hidden = false;
      statusBox.classList.add('is-warn');
      statusSpinner.hidden = true;
      statusText.textContent = data?.message || 'יש לרענן את דף המשו״ב ולנסות שוב';
      syncBtn.disabled = true;
      openMashovBtn.hidden = false;
    } else {
      statusBox.hidden = false;
      statusBox.classList.add('is-warn');
      statusSpinner.hidden = true;
      statusText.textContent = data?.message || 'יש להתחבר למשו״ב כדי לסנכרן';
      syncBtn.disabled = true;
      openMashovBtn.hidden = false;
    }
  }

  async function refresh() {
    const res = await sendRuntimeMessage({ type: 'SD_POPUP_GET_STATUS' });
    if (!res || !res.ok) {
      renderState({ status: 'needs_login', message: 'לא ניתן לבדוק את מצב המשו״ב כרגע.' });
      return;
    }
    renderState(res);
  }

  syncBtn?.addEventListener('click', async () => {
    syncBtn.disabled = true;
    const res = await sendRuntimeMessage({ type: 'SD_POPUP_START_SYNC', tabId: currentTabId });
    if (res && res.ok) {
      renderState({ status: 'running' });
      setTimeout(() => { try { window.close(); } catch (e) {} }, 350);
      return;
    }
    if (res && res.reason === 'busy') {
      renderState({ status: 'running' });
      return;
    }
    if (res && res.reason === 'unresponsive') {
      renderState({ status: 'unresponsive', tabId: currentTabId, message: res.message });
      return;
    }
    renderState({ status: 'needs_login', tabId: currentTabId, message: res?.message || 'יש להתחבר למשו״ב כדי לסנכרן' });
  });

  openMashovBtn?.addEventListener('click', async () => {
    await sendRuntimeMessage({ type: 'SD_POPUP_OPEN_MASHOV', tabId: currentTabId });
    try { window.close(); } catch (e) {}
  });

  refresh();
}
