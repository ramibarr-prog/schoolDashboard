'use strict';

if (location.origin === 'https://ramibarr-prog.github.io' &&
    /^\/schoolDashboard\/(?:index\.html)?$/.test(location.pathname)) {
  let session = null;
  function notify(type, data) {
    window.postMessage(Object.assign({ type, requestId: session.id }, data), location.origin);
  }
  function closeSession() {
    if (!session) return;
    clearInterval(session.heartbeat);
    const port = session.port;
    session = null;
    port.disconnect();
  }
  window.addEventListener('message', event => {
    if (event.source !== window || event.origin !== location.origin || !event.data) return;
    const data = event.data;
    if (data.type === 'SD_MASHOV_HELLO') {
      window.postMessage({ type: 'SD_MASHOV_HELLO_RESULT', requestId: data.requestId, protocol: 2 }, location.origin);
    } else if (data.type === 'SD_MASHOV_START' && !session) {
      let port;
      try { port = chrome.runtime.connect({ name: 'sd-dashboard' }); }
      catch (error) {
        window.postMessage({ type: 'SD_MASHOV_ERROR', requestId: data.requestId, message: 'החיבור לתוסף נכשל: ' + error.message }, location.origin);
        return;
      }
      session = { id: data.requestId, port, files: [], heartbeat: setInterval(() => port.postMessage({ type: 'ping' }), 20000) };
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
          port.postMessage({ type: 'cancel', message: 'העברת הקבצים נכשלה: ' + error.message });
        }
      });
      port.onDisconnect.addListener(() => {
        if (!session || session.port !== port) return;
        const error = chrome.runtime.lastError;
        notify('SD_MASHOV_ERROR', { message: error ? 'החיבור לתוסף נותק: ' + error.message : 'החיבור לתוסף נותק. נסו שוב.' });
        clearInterval(session.heartbeat);
        session = null;
      });
      port.postMessage({ type: 'start' });
    } else if (session && data.requestId === session.id && data.type === 'SD_MASHOV_CANCEL') {
      session.port.postMessage({ type: 'cancel', message: data.message });
      closeSession();
    } else if (session && data.requestId === session.id && data.type === 'SD_MASHOV_RECEIVED') {
      session.port.postMessage({ type: 'received', ok: data.ok, message: data.message });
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
