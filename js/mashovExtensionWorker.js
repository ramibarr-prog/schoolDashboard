'use strict';

let active = null;
const dashboardUrl = /^https:\/\/ramibarr-prog\.github\.io\/schoolDashboard\/(?:index\.html)?(?:[?#]|$)/;

function withTimeout(promise, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error(message)), 10000); })
  ]).finally(() => clearTimeout(timer));
}

async function focusDashboard(run) {
  try {
    await chrome.tabs.update(run.dashboardTab.id, { active: true });
    await chrome.windows.update(run.dashboardTab.windowId, { focused: true });
  } catch (error) {
    console.error('Mashov dashboard focus', error);
  }
}

function finish(run, error) {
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
  focusDashboard(run);
}

async function start(run) {
  try {
    const tabs = await withTimeout(chrome.tabs.query({ url: 'https://web.mashov.info/*' }), 'איתור לשונית משו״ב נכשל: פג הזמן.');
    if (active !== run) return;
    if (tabs.length !== 1)
      throw new Error(tabs.length ? 'יש להשאיר לשונית משו״ב אחת פתוחה בלבד.' : 'יש לפתוח את משו״ב ולהתחבר לפני הסנכרון.');
    run.mashovTab = tabs[0];
    const connected = new Promise((resolve, reject) => {
      run.connected = resolve;
      run.connectTimer = setTimeout(() => reject(new Error('החיבור ללשונית משו״ב לא נוצר.')), 4000);
    });
    await withTimeout(Promise.all([
      chrome.scripting.executeScript({ target: { tabId: tabs[0].id }, files: ['js/mashovExtensionBridge.js'] }),
      connected
    ]), 'הפעלת החיבור למשוב נכשלה: פג הזמן.');
    clearTimeout(run.connectTimer);
    if (active !== run) return;
    await withTimeout(chrome.tabs.update(tabs[0].id, { active: true }), 'המעבר ללשונית משו״ב נכשל: פג הזמן.');
    if (active !== run) return;
    await withTimeout(chrome.windows.update(tabs[0].windowId, { focused: true }), 'המעבר לחלון משו״ב נכשל: פג הזמן.');
    if (active !== run) return;
    await withTimeout(chrome.scripting.executeScript({ target: { tabId: tabs[0].id }, world: 'MAIN', files: ['js/mashovConnector.js'] }),
      'הפעלת הסנכרון במשו״ב נכשלה: פג הזמן.');
  } catch (error) {
    console.error('Mashov sync start', error);
    finish(run, error.message || 'לא ניתן להתחיל את הסנכרון.');
  }
}

chrome.runtime.onConnect.addListener(port => {
  const sender = port.sender;
  if (!sender || !sender.tab || sender.frameId !== 0 || !sender.url) { port.disconnect(); return; }
  if (port.name === 'sd-dashboard' && dashboardUrl.test(sender.url)) {
    let run = null;
    port.onMessage.addListener(message => {
      if (!message) return;
      if (message.type === 'start') {
        if (active || run) {
          port.postMessage({ type: 'error', message: 'סנכרון אחר כבר פועל. המתינו לסיומו.' });
          return;
        }
        run = { dashboard: port, dashboardTab: sender.tab, mashov: null };
        active = run;
        start(run);
      } else if (active === run && run) {
        if (message.type === 'cancel') finish(run, message.message || 'הסנכרון בוטל.');
        else if (message.type === 'received') finish(run, message.ok ? null : (message.message || 'קליטת הקבצים נכשלה.'));
      }
    });
    port.onDisconnect.addListener(() => {
      if (active === run && run) finish(run, 'החיבור ללוח הבקרה נותק.');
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
      if (message.type === 'error') { finish(run, message.message || 'הסנכרון במשו״ב נכשל.'); return; }
      if (!['progress', 'file-start', 'file-chunk', 'files-end'].includes(message.type)) return;
      try { run.dashboard.postMessage(message); }
      catch (error) { finish(run, 'החיבור ללוח הבקרה נותק.'); return; }
      if (message.type === 'files-end') {
        run.transferTimer = setTimeout(() => finish(run, 'לוח הבקרה לא אישר את קבלת הקבצים.'), 30000);
      }
    });
    port.onDisconnect.addListener(() => {
      if (active === run) finish(run, 'החיבור ללשונית משו״ב נותק. ודאו שהלשונית פתוחה ונסו שוב.');
    });
    return;
  }
  port.disconnect();
});
