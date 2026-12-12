'use strict';

if (location.origin === 'https://ramibarr-prog.github.io' &&
    /^\/schoolDashboard\/(?:index\.html)?$/.test(location.pathname)) {
  let session = null;
  let autoSyncPort = null;
  let autoSyncFiles = [];
  let autoSyncRequestId = '';

  function reportFailure(error, requestId) {
    console.error('Mashov extension bridge', error);
    const invalidated = /Extension context invalidated/i.test(error.message || '');
    window.postMessage({
      type: 'SD_MASHOV_ERROR', requestId,
      code: invalidated ? 'EXTENSION_CONTEXT_INVALIDATED' : 'EXTENSION_BRIDGE_ERROR',
      message: invalidated ? 'התוסף רוענן בהצלחה — יש לרענן את לוח הבקרה כדי להמשיך' : 'החיבור לתוסף נכשל: ' + error.message
    }, location.origin);
    if (session) {
      clearInterval(session.heartbeat);
      const port = session.port;
      session = null;
      try { port.disconnect(); } catch (disconnectError) { console.error('Mashov disconnect', disconnectError); }
    }
  }
  function sendToPort(port, message) {
    try { port.postMessage(message); }
    catch (error) { reportFailure(error, session && session.id); }
  }
  function notify(type, data) {
    window.postMessage(Object.assign({ type, requestId: session.id, version: session.version }, data), location.origin);
  }
  function closeSession() {
    if (!session) return;
    clearInterval(session.heartbeat);
    const port = session.port, requestId = session.id;
    session = null;
    try { port.disconnect(); }
    catch (error) { reportFailure(error, requestId); }
  }

  function connectAutoSync() {
    if (autoSyncPort) return;
    let port;
    try {
      port = chrome.runtime.connect({ name: 'sd-auto-sync' });
    } catch (error) {
      console.error('Mashov auto-sync connect', error);
      return;
    }
    autoSyncPort = port;
    autoSyncFiles = [];
    autoSyncRequestId = 'auto-' + Date.now() + '-' + Math.random().toString(36).slice(2);
    port.onMessage.addListener(message => {
      if (autoSyncPort !== port || !message) return;
      try {
        if (message.type === 'file-start') {
          if (message.index !== autoSyncFiles.length || message.index >= 7 ||
              !Number.isInteger(message.size) || message.size < 1 || message.size > 50 * 1024 * 1024)
            throw new Error('פרטי הקובץ שהתקבלו אינם תקינים.');
          autoSyncFiles.push({ name: message.name, bytes: new Uint8Array(message.size), offset: 0 });
        } else if (message.type === 'file-chunk') {
          const file = autoSyncFiles[message.index], binary = atob(message.data);
          if (!file || file.offset + binary.length > file.bytes.length) throw new Error('תוכן הקובץ שהתקבל אינו תקין.');
          for (let i = 0; i < binary.length; i++) file.bytes[file.offset++] = binary.charCodeAt(i);
        } else if (message.type === 'files-end') {
          if (autoSyncFiles.length !== 7 || autoSyncFiles.some(file => file.offset !== file.bytes.length))
            throw new Error('העברת הקבצים לא הושלמה.');
          window.postMessage({
            type: 'SD_SYNC_EXTENSION_PAYLOAD',
            requestId: autoSyncRequestId,
            autoSync: true,
            files: autoSyncFiles.map(file => ({ name: file.name, buffer: file.bytes.buffer }))
          }, location.origin);
        }
      } catch (error) {
        console.error('Mashov auto-sync payload', error);
        try { port.postMessage({ type: 'IMPORT_FAILED', message: error.message }); } catch (e) {}
      }
    });
    port.onDisconnect.addListener(() => {
      if (autoSyncPort === port) {
        autoSyncPort = null;
        autoSyncFiles = [];
      }
    });
  }

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (message && message.type === 'SD_AUTO_SYNC_PING') {
        connectAutoSync();
        sendResponse({ ok: true });
      }
    });
  }
  if (/[?&]autoSync=1(?:&|$)/.test(location.search || '')) {
    connectAutoSync();
  }

  window.addEventListener('message', event => {
    if (event.source !== window || event.origin !== location.origin || !event.data) return;
    const data = event.data;
    if (data.type === 'SD_EXTENSION_CONFIG') {
      try {
        chrome.runtime.sendMessage({ type: 'SD_EXTENSION_CONFIG', telemetryUrl: data.telemetryUrl || '' }, () => { void chrome.runtime.lastError; });
      } catch (e) {}
      return;
    }
    if (data.type === 'SD_AUTO_SYNC_RESULT' && autoSyncPort && data.requestId === autoSyncRequestId) {
      if (['IMPORT_DONE', 'AUTH_REQUIRED', 'IMPORT_FAILED'].includes(data.status)) {
        try { autoSyncPort.postMessage({ type: data.status, message: data.message || '' }); }
        catch (e) { console.error('Mashov auto-sync result', e); }
      }
      return;
    }
    if (data.type === 'SD_MASHOV_HELLO') {
      try {
        window.postMessage({
          type: 'SD_MASHOV_HELLO_RESULT', requestId: data.requestId, protocol: 2,
          version: chrome.runtime.getManifest().version
        }, location.origin);
      } catch (error) { reportFailure(error, data.requestId); }
    } else if (data.type === 'SD_MASHOV_START' && !session) {
      let port, version;
      try {
        version = chrome.runtime.getManifest().version;
        port = chrome.runtime.connect({ name: 'sd-dashboard' });
      }
      catch (error) {
        reportFailure(error, data.requestId);
        return;
      }
      session = { id: data.requestId, port, version, files: [], heartbeat: setInterval(() => sendToPort(port, { type: 'ping' }), 20000) };
      port.onMessage.addListener(message => {
        if (!session || session.port !== port) return;
        try {
          if (message.type === 'progress') notify('SD_MASHOV_PROGRESS', { message: message.message });
          else if (message.type === 'file-start') {
            if (message.index !== session.files.length || message.index >= 7 ||
                !Number.isInteger(message.size) || message.size < 1 || message.size > 50 * 1024 * 1024)
              throw new Error('פרטי הקובץ שהתקבלו אינם תקינים.');
            session.files.push({ name: message.name, bytes: new Uint8Array(message.size), offset: 0 });
            notify('SD_MASHOV_PROGRESS', { message: 'מעביר קובץ ' + (message.index + 1) + ' מתוך 7 ללוח הבקרה...' });
          } else if (message.type === 'file-chunk') {
            const file = session.files[message.index], binary = atob(message.data);
            if (!file || file.offset + binary.length > file.bytes.length) throw new Error('תוכן הקובץ שהתקבל אינו תקין.');
            for (let i = 0; i < binary.length; i++) file.bytes[file.offset++] = binary.charCodeAt(i);
            if (!file.lastProgress || Date.now() - file.lastProgress >= 10000) {
              file.lastProgress = Date.now();
              notify('SD_MASHOV_PROGRESS', { message: 'מעביר קובץ ' + (message.index + 1) + ' מתוך 7 ללוח הבקרה...' });
            }
          } else if (message.type === 'files-end') {
            if (session.files.length !== 7 || session.files.some(file => file.offset !== file.bytes.length))
              throw new Error('העברת הקבצים לא הושלמה.');
            notify('SD_SYNC_EXTENSION_PAYLOAD', { files: session.files.map(file => ({ name: file.name, buffer: file.bytes.buffer })) });
          } else if (message.type === 'error' || message.type === 'done') {
            notify(message.type === 'error' ? 'SD_MASHOV_ERROR' : 'SD_MASHOV_DONE', { message: message.message });
            closeSession();
          }
        } catch (error) {
          console.error('Mashov transfer', error);
          sendToPort(port, { type: 'cancel', message: 'העברת הקבצים נכשלה: ' + error.message });
        }
      });
      port.onDisconnect.addListener(() => {
        if (!session || session.port !== port) return;
        let error;
        try {
          // Reading the manifest also detects a refreshed extension with a stale content script.
          chrome.runtime.getManifest();
          error = chrome.runtime.lastError;
        } catch (runtimeError) { reportFailure(runtimeError, session.id); return; }
        if (error && /Extension context invalidated/i.test(error.message || '')) {
          reportFailure(error, session.id);
          return;
        }
        notify('SD_MASHOV_ERROR', { message: error ? 'החיבור לתוסף נותק: ' + error.message : 'החיבור לתוסף נותק. נסו שוב.' });
        clearInterval(session.heartbeat);
        session = null;
      });
      sendToPort(port, { type: 'start' });
    } else if (session && data.requestId === session.id && data.type === 'SD_MASHOV_CANCEL') {
      sendToPort(session.port, { type: 'cancel', message: data.message });
      closeSession();
    } else if (session && data.requestId === session.id && data.type === 'SD_MASHOV_RECEIVED') {
      sendToPort(session.port, { type: 'received', ok: data.ok, message: data.message });
    }
  });
} else if (location.origin === 'https://web.mashov.info') {
  const port = chrome.runtime.connect({ name: 'sd-mashov' });
  let connected = true;
  port.onDisconnect.addListener(() => {
    connected = false;
    window.postMessage({ type: 'SD_MASHOV_CANCEL' }, location.origin);
  });
  port.onMessage.addListener(message => {
    if (message && message.type === 'cancel') window.postMessage({ type: 'SD_MASHOV_CANCEL' }, location.origin);
  });
  async function sendFiles(files) {
    for (let index = 0; index < files.length; index++) {
      const file = files[index], bytes = new Uint8Array(file.buffer);
      port.postMessage({ type: 'file-start', index, name: file.name, size: bytes.length });
      for (let i = 0; i < bytes.length; i += 32768) {
        if (!connected) throw new Error('החיבור לתוסף נותק.');
        const binary = String.fromCharCode.apply(null, bytes.subarray(i, i + 32768));
        port.postMessage({ type: 'file-chunk', index, data: btoa(binary) });
        if (i % (32768 * 16) === 0) await new Promise(resolve => setTimeout(resolve, 0));
      }
    }
    port.postMessage({ type: 'files-end' });
  }
  window.addEventListener('message', event => {
    if (!connected || event.source !== window || event.origin !== location.origin ||
        !event.data || event.data.type !== 'SD_MASHOV_CONNECTOR') return;
    const data = event.data;
    if (data.kind === 'progress' || data.kind === 'error') port.postMessage({ type: data.kind, message: data.message });
    else if (data.kind === 'complete') {
      sendFiles(data.files).catch(error => {
        console.error('Mashov transfer', error);
        if (connected) port.postMessage({ type: 'error', message: 'העברת הקבצים נכשלה: ' + error.message });
      });
    }
  });
}
