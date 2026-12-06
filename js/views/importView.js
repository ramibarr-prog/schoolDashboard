(function () {
  'use strict';

  const mashovOrigin = 'https://web.mashov.info';
  const maxFileBytes = 50 * 1024 * 1024;
  let app = null, pending = null, received = false, starting = false, startTimer;

  function makeFiles(entries) {
    if (!Array.isArray(entries) || entries.length !== 7) throw new Error('חבילת הסנכרון חייבת להכיל 7 קבצים.');
    const seen = new Set();
    return entries.map(entry => {
      if (!entry || typeof entry.name !== 'string' || !/^[^\\/:*?"<>|]+\.xlsx$/i.test(entry.name) ||
          seen.has(entry.name) || !(entry.buffer instanceof ArrayBuffer) ||
          !entry.buffer.byteLength || entry.buffer.byteLength > maxFileBytes) {
        throw new Error('חבילת הסנכרון מכילה קובץ לא תקין.');
      }
      seen.add(entry.name);
      return new File([entry.buffer], entry.name, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    });
  }

  async function expandFiles(files) {
    const result = [];
    for (const file of files) {
      if (!/\.sdpack$/i.test(file.name)) { result.push(file); continue; }
      if (file.size > 7 * maxFileBytes * 1.4) throw new Error('חבילת הסנכרון גדולה מדי.');
      let pack;
      try { pack = JSON.parse(await file.text()); }
      catch (error) { throw new Error('לא ניתן לקרוא את חבילת הסנכרון: ' + error.message); }
      if (!pack || pack.format !== 'sdpack-v1' || !Array.isArray(pack.files) || pack.files.length !== 7)
        throw new Error('פורמט חבילת הסנכרון אינו תקין.');
      const entries = pack.files.map(entry => {
        if (!entry || typeof entry.data !== 'string' || !entry.data.length ||
            entry.data.length > Math.ceil(maxFileBytes / 3) * 4 ||
            !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(entry.data))
          throw new Error('קידוד הקובץ בחבילת הסנכרון אינו תקין.');
        const binary = atob(entry.data);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        return { name: entry.name, buffer: bytes.buffer };
      });
      result.push(...makeFiles(entries));
    }
    return result;
  }

  function showPending() {
    if (!app || !pending) return;
    const status = document.getElementById('mashovSyncStatus');
    const load = document.getElementById('mashovSyncLoad');
    status.textContent = 'התקבלו 7 קבצים ישירות ממשו״ב. לאחר ההתחברות לחצו להכנת הקליטה.';
    load.hidden = false;
    app.showTab('aiPrivacy');
    maybeLoadPending();
  }

  function maybeLoadPending() {
    if (pending && app && app.canEdit() && !app.busy &&
        (!app._batchItems || !app._batchItems.length || app._batchFinished))
      loadPending().catch(error => {
        console.error('Mashov sync import', error);
        app.toast('הכנת הקבצים ממשו״ב נכשלה: ' + error.message, 'error');
      });
  }

  async function loadPending() {
    if (!pending || !app || app.busy || !app.requireEdit()) return;
    if (app._batchItems && app._batchItems.length && !app._batchFinished &&
        !app.confirmAction('קיימת רשימת קבצים שטרם נקלטה. להחליף אותה בקבצים ממשו״ב?')) return;
    const files = pending;
    pending = null;
    document.getElementById('mashovSyncLoad').hidden = true;
    document.getElementById('mashovSyncStatus').textContent = 'הקבצים התקבלו ישירות ממשו״ב. יש לבדוק את הסיכום ולהתחיל קליטה.';
    await app.handleFiles('batch', files);
  }

  window.addEventListener('message', event => {
    if (event.source === window && event.origin === location.origin && event.data &&
        event.data.type === 'SD_MASHOV_START_RESULT' && starting) {
      clearTimeout(startTimer);
      starting = false;
      document.getElementById('mashovSyncStart').disabled = false;
      document.getElementById('mashovSyncStatus').textContent = event.data.message;
      return;
    }
    if (location.hash !== '#mashov-sync' || !window.opener || event.source !== window.opener ||
        event.origin !== mashovOrigin || !event.data || event.data.type !== 'SD_SYNC_PAYLOAD' || received) return;
    try {
      pending = makeFiles(event.data.files);
      received = true;
      event.source.postMessage({ type: 'SD_SYNC_RECEIVED' }, mashovOrigin);
      showPending();
    } catch (error) {
      console.error('Mashov sync payload', error);
      if (app) app.toast('קבלת הקבצים ממשו״ב נכשלה: ' + error.message, 'error');
    }
  });
  if (location.hash === '#mashov-sync' && window.opener)
    window.opener.postMessage({ type: 'SD_SYNC_READY' }, mashovOrigin);

  function init(instance) {
    app = instance;
    const start = document.getElementById('mashovSyncStart');
    const load = document.getElementById('mashovSyncLoad');
    if (!start || !load) return;
    start.addEventListener('click', () => {
      if (starting) return;
      starting = true;
      start.disabled = true;
      document.getElementById('mashovSyncStatus').textContent = 'מפעיל את תוסף Chrome…';
      window.postMessage({ type: 'SD_MASHOV_START' }, location.origin);
      startTimer = setTimeout(() => {
        starting = false;
        start.disabled = false;
        document.getElementById('mashovSyncStatus').textContent = 'התוסף לא ענה. התקינו או הפעילו אותו ורעננו את הדף.';
      }, 4000);
    });
    load.addEventListener('click', loadPending);
    window.addEventListener('sd:cloud-status', maybeLoadPending);
    showPending();
  }

  window.ImportView = { init, expandFiles };
})();
