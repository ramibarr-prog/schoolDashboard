'use strict';

if (location.origin === 'https://ramibarr-prog.github.io' &&
    /^\/schoolDashboard\/(?:index\.html)?$/.test(location.pathname)) {
  window.addEventListener('message', event => {
    if (event.source !== window || event.origin !== location.origin ||
        !event.data || event.data.type !== 'SD_MASHOV_START') return;
    chrome.runtime.sendMessage({ type: 'SD_MASHOV_START' }, response => {
      const error = chrome.runtime.lastError;
      window.postMessage({
        type: 'SD_MASHOV_START_RESULT',
        ok: !error && !!(response && response.ok),
        message: error ? 'התוסף אינו זמין. יש לרענן את הדף ולנסות שוב.' :
          (response && response.message) || 'התוסף לא החזיר תשובה.'
      }, location.origin);
    });
  });
}
