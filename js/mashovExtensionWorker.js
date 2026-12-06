'use strict';

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.type !== 'SD_MASHOV_START' || !sender.tab || sender.frameId !== 0 ||
      !sender.url || !/^https:\/\/ramibarr-prog\.github\.io\/schoolDashboard\/(?:index\.html)?(?:[?#]|$)/.test(sender.url)) return;
  (async () => {
    const tabs = await chrome.tabs.query({ url: 'https://web.mashov.info/*' });
    if (tabs.length !== 1) {
      throw new Error(tabs.length ? 'יש להשאיר לשונית משו״ב אחת פתוחה בלבד.' : 'יש לפתוח את משו״ב ולהתחבר לפני הסנכרון.');
    }
    await chrome.scripting.executeScript({ target: { tabId: tabs[0].id }, world: 'MAIN', files: ['js/mashovConnector.js'] });
    await chrome.tabs.update(tabs[0].id, { active: true });
    await chrome.windows.update(tabs[0].windowId, { focused: true });
    return 'הסנכרון התחיל בלשונית משו״ב. יש להשאיר אותה פתוחה.';
  })().then(message => sendResponse({ ok: true, message }), error => {
    console.error('Mashov sync start', error);
    sendResponse({ ok: false, message: error.message || 'לא ניתן להתחיל את הסנכרון.' });
  });
  return true;
});
