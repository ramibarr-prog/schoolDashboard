'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const workerMod = require(path.join(root, 'js', 'mashovExtensionWorker.js'));

test('manifest.json and extension package files are complete and exist on disk', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  assert.ok(manifest.permissions.includes('storage'), 'manifest must include storage permission');
  assert.ok(manifest.permissions.includes('alarms'), 'manifest must include alarms permission');
  assert.ok(manifest.permissions.includes('scripting'), 'manifest must include scripting permission');
  assert.ok(manifest.permissions.includes('tabs'), 'manifest must include tabs permission');
  assert.equal(manifest.background.service_worker, 'js/mashovExtensionWorker.js');
  assert.ok(fs.existsSync(path.join(root, manifest.background.service_worker)), 'worker file must exist');
  const mashovScript = manifest.content_scripts.find(cs => cs.matches.includes('https://web.mashov.info/*'));
  assert.ok(mashovScript && mashovScript.js.includes('js/mashovPromptContent.js'), 'Mashov prompt content script must be registered');
  for (const cs of manifest.content_scripts) {
    for (const file of cs.js) {
      assert.ok(fs.existsSync(path.join(root, file)), `content script ${file} must exist on disk`);
    }
  }
  assert.ok(fs.existsSync(path.join(root, 'js', 'mashovConnector.js')), 'mashovConnector.js must exist');
});

test('localDateKey formats local YYYY-MM-DD without UTC shift', () => {
  const d = new Date(2026, 11, 11, 0, 15, 0); // Dec 11 00:15 local time
  assert.equal(workerMod.localDateKey(d.getTime()), '2026-12-11');
});

test('shouldShowMashovPrompt enforces lastDoneDate, snoozeUntil, and 5-minute isRunning TTL', () => {
  const now = new Date(2026, 11, 11, 10, 0, 0).getTime();
  const today = workerMod.localDateKey(now);
  assert.equal(workerMod.shouldShowMashovPrompt({}, now), true);
  assert.equal(workerMod.shouldShowMashovPrompt({ lastDoneDate: today }, now), false);
  assert.equal(workerMod.shouldShowMashovPrompt({ lastDoneDate: '2026-12-10' }, now), true);
  assert.equal(workerMod.shouldShowMashovPrompt({ snoozeUntil: now + 60000 }, now), false);
  assert.equal(workerMod.shouldShowMashovPrompt({ snoozeUntil: now }, now), true);
  assert.equal(workerMod.shouldShowMashovPrompt({ isRunning: { active: true, startedAt: now - 60000 } }, now), false);
  assert.equal(workerMod.shouldShowMashovPrompt({ isRunning: { active: true, startedAt: now - workerMod.RUNNING_TTL_MS } }, now), true);
});

test('Worker cancels handshake timeout on AUTH_REQUIRED, focuses dashboard, and finishes on IMPORT_DONE', async () => {
  const source = fs.readFileSync(path.join(root, 'js', 'mashovExtensionWorker.js'), 'utf8');
  const storage = {};
  const alarms = new Map();
  const alarmListeners = [];
  const msgListeners = [];
  const connectListeners = [];
  const sentTabMessages = [];
  const removedTabs = [];
  const focusedTabs = [];
  let createdTab = null;

  const chromeMock = {
    storage: {
      local: {
        get: (keys, cb) => cb(Object.fromEntries(keys.map(k => [k, storage[k]]))),
        set: (patch, cb) => { Object.assign(storage, patch); if (cb) cb(); }
      }
    },
    alarms: {
      create: async (name, info) => { alarms.set(name, info); },
      clear: async name => alarms.delete(name),
      onAlarm: { addListener: fn => alarmListeners.push(fn) }
    },
    runtime: {
      onInstalled: { addListener: () => {} },
      onStartup: { addListener: () => {} },
      onMessage: { addListener: fn => msgListeners.push(fn) },
      onConnect: { addListener: fn => connectListeners.push(fn) }
    },
    scripting: {
      executeScript: async () => []
    },
    tabs: {
      query: async ({ url }) => {
        if (url.includes('web.mashov.info')) return [{ id: 10, windowId: 1, url: 'https://web.mashov.info/students' }];
        return [];
      },
      create: async opts => {
        createdTab = { id: 20, windowId: 1, url: opts.url, active: opts.active };
        return createdTab;
      },
      update: async (id, opts) => { focusedTabs.push({ id, opts }); return { id }; },
      remove: async id => { removedTabs.push(id); },
      sendMessage: async (id, msg) => { sentTabMessages.push({ id, msg }); }
    },
    windows: {
      update: async () => {}
    }
  };

  const ctx = {
    chrome: chromeMock,
    console,
    URL,
    Date,
    Promise,
    Set,
    Map,
    Number,
    String,
    Object,
    Array,
    Error,
    setTimeout,
    clearTimeout
  };
  vm.createContext(ctx);
  vm.runInContext(source, ctx);

  // 1. User clicks Accept on Mashov card
  const acceptRes = await new Promise(resolve => {
    msgListeners[0](
      { type: 'SD_PROMPT_ACCEPT' },
      { tab: { id: 10, windowId: 1, url: 'https://web.mashov.info/students' } },
      resolve
    );
  });
  assert.equal(acceptRes.ok, true);
  assert.equal(storage.isRunning.active, true);

  // 2. Mashov bridge connects & sends files-end
  const mashovPortMsgListeners = [];
  const mashovPort = {
    name: 'sd-mashov',
    sender: { tab: { id: 10, windowId: 1, url: 'https://web.mashov.info/students' }, frameId: 0, url: 'https://web.mashov.info/students' },
    onMessage: { addListener: fn => mashovPortMsgListeners.push(fn) },
    onDisconnect: { addListener: () => {} },
    postMessage: () => {},
    disconnect: () => {}
  };
  connectListeners.forEach(fn => fn(mashovPort));
  mashovPortMsgListeners.forEach(fn => fn({ type: 'files-end' }));
  await new Promise(r => setTimeout(r, 20));

  assert.ok(createdTab && createdTab.active === false && createdTab.url.includes('autoSync=1'),
    'Must open background dashboard tab with ?autoSync=1');
  assert.ok(alarms.has(workerMod.HANDSHAKE_ALARM), 'Must arm 45s handshake timeout alarm');

  // 3. Dashboard auto-sync port connects & sends AUTH_REQUIRED
  const dashPortMsgListeners = [];
  const dashPort = {
    name: 'sd-auto-sync',
    sender: { tab: { id: 20, windowId: 1, url: createdTab.url }, frameId: 0, url: createdTab.url },
    onMessage: { addListener: fn => dashPortMsgListeners.push(fn) },
    onDisconnect: { addListener: () => {} },
    postMessage: () => {},
    disconnect: () => {}
  };
  connectListeners.forEach(fn => fn(dashPort));
  dashPortMsgListeners.forEach(fn => fn({ type: 'AUTH_REQUIRED' }));
  await new Promise(r => setTimeout(r, 20));

  assert.equal(alarms.has(workerMod.HANDSHAKE_ALARM), false, 'AUTH_REQUIRED must immediately cancel handshake timeout alarm');
  assert.equal(removedTabs.length, 0, 'Dashboard tab must NOT be closed on AUTH_REQUIRED');
  assert.ok(focusedTabs.some(f => f.id === 20 && f.opts.active === true), 'Dashboard tab must be brought to front on AUTH_REQUIRED');
  assert.ok(sentTabMessages.some(m => m.id === 10 && m.msg.type === 'SD_OVERLAY_AUTH_REQUIRED'),
    'Mashov overlay must release with auth notice');

  // 4. User finishes signing in, dashboard sends IMPORT_DONE
  dashPortMsgListeners.forEach(fn => fn({ type: 'IMPORT_DONE' }));
  await new Promise(r => setTimeout(r, 450));

  assert.ok(removedTabs.includes(20), 'Extension-opened dashboard tab must close after IMPORT_DONE');
  assert.equal(storage.isRunning.active, false, 'isRunning must unlock after IMPORT_DONE');
  assert.equal(storage.lastDoneDate, workerMod.localDateKey(), 'lastDoneDate must update to today after IMPORT_DONE');
  assert.ok(sentTabMessages.some(m => m.id === 10 && m.msg.type === 'SD_OVERLAY_DONE'),
    'Mashov tab must receive SD_OVERLAY_DONE');
});

test('Worker cancel during scraping snoozes for 1 hour instead of setting lastDoneDate', async () => {
  const source = fs.readFileSync(path.join(root, 'js', 'mashovExtensionWorker.js'), 'utf8');
  const storage = {};
  const alarms = new Map();
  const msgListeners = [];
  const connectListeners = [];
  const sentTabMessages = [];

  const chromeMock = {
    storage: {
      local: {
        get: (keys, cb) => cb(Object.fromEntries(keys.map(k => [k, storage[k]]))),
        set: (patch, cb) => { Object.assign(storage, patch); if (cb) cb(); }
      }
    },
    alarms: {
      create: async (name, info) => { alarms.set(name, info); },
      clear: async name => alarms.delete(name),
      onAlarm: { addListener: () => {} }
    },
    runtime: {
      onInstalled: { addListener: () => {} },
      onStartup: { addListener: () => {} },
      onMessage: { addListener: fn => msgListeners.push(fn) },
      onConnect: { addListener: fn => connectListeners.push(fn) }
    },
    scripting: { executeScript: async () => [] },
    tabs: {
      query: async () => [],
      update: async () => ({}),
      remove: async () => {},
      sendMessage: async (id, msg) => { sentTabMessages.push({ id, msg }); }
    },
    windows: { update: async () => {} }
  };

  const ctx = {
    chrome: chromeMock, console, URL, Date, Promise, Set, Map, Number, String, Object, Array, Error, setTimeout, clearTimeout
  };
  vm.createContext(ctx);
  vm.runInContext(source, ctx);

  await new Promise(resolve => {
    msgListeners[0](
      { type: 'SD_PROMPT_ACCEPT' },
      { tab: { id: 10, windowId: 1, url: 'https://web.mashov.info/students' } },
      resolve
    );
  });
  await new Promise(resolve => {
    msgListeners[0](
      { type: 'SD_PROMPT_CANCEL' },
      { tab: { id: 10, windowId: 1, url: 'https://web.mashov.info/students' } },
      resolve
    );
  });
  await new Promise(r => setTimeout(r, 20));

  assert.equal(storage.isRunning.active, false, 'isRunning must unlock on cancel');
  assert.equal(storage.lastDoneDate, undefined, 'Cancel must NOT set lastDoneDate');
  assert.ok(storage.snoozeUntil > Date.now() + 50 * 60 * 1000, 'Cancel must set snoozeUntil ~1 hour ahead');
  assert.ok(alarms.has(workerMod.SNOOZE_ALARM), 'Cancel must arm 60-minute snooze alarm');
  assert.ok(sentTabMessages.some(m => m.id === 10 && m.msg.type === 'SD_OVERLAY_CANCELLED'),
    'Mashov tab must receive SD_OVERLAY_CANCELLED');
});

test('index.html extension install and update links point directly to Chrome Web Store', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.ok(!/href="https:\/\/github\.com\/ramibarr-prog\/schoolDashboard\/archive\/refs\/heads\/main\.zip"/.test(html),
    'index.html must not link to legacy GitHub ZIP download');
  const storeMatches = html.match(/href="https:\/\/chromewebstore\.google\.com\/detail\/idojpnkkjndfbdclgimlbogaemcbppao"[^>]*target="_blank"/g) || [];
  assert.ok(storeMatches.length >= 2, 'Both update and first-install links must point to Chrome Web Store with target="_blank"');
});

test('mashovConnector suppresses green status box when __sdMashovHideBox is true', () => {
  const source = fs.readFileSync(path.join(root, 'js', 'mashovConnector.js'), 'utf8');
  const appended = [];
  const doc = {
    body: { appendChild: el => appended.push(el) },
    createElement: tag => ({ tag, style: {}, appendChild: () => {}, remove: () => {} }),
    querySelectorAll: () => []
  };
  const ctx = {
    location: { origin: 'https://web.mashov.info', pathname: '/students' },
    document: doc,
    window: null,
    URL: { createObjectURL: () => '', revokeObjectURL: () => {} },
    HTMLAnchorElement: { prototype: { click: () => {} } },
    EventTarget: { prototype: { dispatchEvent: () => {} } },
    addEventListener: () => {},
    removeEventListener: () => {},
    postMessage: () => {},
    setTimeout: () => 1,
    clearTimeout: () => {},
    Promise,
    Set,
    Date,
    Error,
    __sdMashovHideBox: true
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(source, ctx);
  assert.equal(appended.length, 0, 'Green status box must NOT be appended to DOM when __sdMashovHideBox is true');
  assert.equal(ctx.__sdMashovHideBox, false, '__sdMashovHideBox flag must reset after read');
});

test('Manual dashboard launch uses unified Mashov Overlay, hides green box, and cancels without snooze', async () => {
  const source = fs.readFileSync(path.join(root, 'js', 'mashovExtensionWorker.js'), 'utf8');
  const storage = {};
  const alarms = new Map();
  const msgListeners = [];
  const connectListeners = [];
  const sentTabMessages = [];
  const executedFuncs = [];
  const dashMessages = [];

  const chromeMock = {
    storage: {
      local: {
        get: (keys, cb) => cb(Object.fromEntries(keys.map(k => [k, storage[k]]))),
        set: (patch, cb) => { Object.assign(storage, patch); if (cb) cb(); }
      }
    },
    alarms: {
      create: async (name, info) => { alarms.set(name, info); },
      clear: async name => alarms.delete(name),
      onAlarm: { addListener: () => {} }
    },
    runtime: {
      onInstalled: { addListener: () => {} },
      onStartup: { addListener: () => {} },
      onMessage: { addListener: fn => msgListeners.push(fn) },
      onConnect: { addListener: fn => connectListeners.push(fn) }
    },
    scripting: {
      executeScript: async opts => {
        if (typeof opts.func === 'function') executedFuncs.push(opts.func);
        if (opts.files && opts.files.includes('js/mashovExtensionBridge.js')) {
          const mashovPortMsgListeners = [];
          const mashovPort = {
            name: 'sd-mashov',
            sender: { tab: { id: 10, windowId: 1, url: 'https://web.mashov.info/students' }, frameId: 0, url: 'https://web.mashov.info/students' },
            onMessage: { addListener: fn => mashovPortMsgListeners.push(fn) },
            onDisconnect: { addListener: () => {} },
            postMessage: () => {},
            disconnect: () => {}
          };
          connectListeners.forEach(fn => fn(mashovPort));
          setTimeout(() => mashovPortMsgListeners.forEach(fn => fn({ type: 'progress', message: '2/7: סדין' })), 10);
        }
        return [];
      }
    },
    tabs: {
      query: async () => [{ id: 10, windowId: 1, url: 'https://web.mashov.info/students' }],
      update: async () => ({}),
      remove: async () => {},
      sendMessage: async (id, msg) => { sentTabMessages.push({ id, msg }); }
    },
    windows: { update: async () => {} }
  };

  const ctx = {
    chrome: chromeMock, console, URL, Date, Promise, Set, Map, Number, String, Object, Array, Error, setTimeout, clearTimeout
  };
  vm.createContext(ctx);
  vm.runInContext(source, ctx);

  const dashPortMsgListeners = [];
  const dashPort = {
    name: 'sd-dashboard',
    sender: { tab: { id: 30, windowId: 1, url: 'https://ramibarr-prog.github.io/schoolDashboard/' }, frameId: 0, url: 'https://ramibarr-prog.github.io/schoolDashboard/' },
    onMessage: { addListener: fn => dashPortMsgListeners.push(fn) },
    onDisconnect: { addListener: () => {} },
    postMessage: msg => dashMessages.push(msg),
    disconnect: () => {}
  };
  connectListeners.forEach(fn => fn(dashPort));
  dashPortMsgListeners.forEach(fn => fn({ type: 'start' }));
  await new Promise(r => setTimeout(r, 40));

  assert.ok(sentTabMessages.some(m => m.id === 10 && m.msg.type === 'SD_OVERLAY_START'),
    'Manual launch must open unified Overlay on Mashov tab');
  assert.ok(sentTabMessages.some(m => m.id === 10 && m.msg.type === 'SD_OVERLAY_PROGRESS' && m.msg.message === '2/7: סדין'),
    'Manual launch must forward progress to Mashov Overlay');
  assert.ok(dashMessages.some(m => m.type === 'progress' && m.message === '2/7: סדין'),
    'Manual launch must still forward progress to dashboard');

  const cancelRes = await new Promise(resolve => {
    msgListeners[0](
      { type: 'SD_PROMPT_CANCEL' },
      { tab: { id: 10, windowId: 1, url: 'https://web.mashov.info/students' } },
      resolve
    );
  });
  await new Promise(r => setTimeout(r, 20));
  assert.equal(cancelRes.mode, 'dashboard');
  assert.equal(storage.isRunning.active, false, 'Manual cancel must unlock isRunning');
  assert.equal(storage.snoozeUntil, undefined, 'Manual cancel must NOT set snoozeUntil');
  assert.equal(alarms.has(workerMod.SNOOZE_ALARM), false, 'Manual cancel must NOT arm snooze alarm');
  assert.ok(sentTabMessages.some(m => m.id === 10 && m.msg.type === 'SD_OVERLAY_CLOSE'),
    'Manual cancel must close Mashov Overlay');
  assert.ok(dashMessages.some(m => m.type === 'error'),
    'Manual cancel must notify dashboard port');
});

test('Telemetry sends HEARTBEAT once per local day, reports events without PII, and survives network failure', async () => {
  const source = fs.readFileSync(path.join(root, 'js', 'mashovExtensionWorker.js'), 'utf8');
  const storage = { telemetryUrl: 'https://script.google.com/macros/s/test-deploy/exec' };
  const alarms = new Map();
  const alarmListeners = [];
  const msgListeners = [];
  const connectListeners = [];
  const removedTabs = [];
  const fetchCalls = [];
  let failNetwork = false;

  const chromeMock = {
    storage: {
      local: {
        get: (keys, cb) => cb(Object.fromEntries(keys.map(k => [k, storage[k]]))),
        set: (patch, cb) => { Object.assign(storage, patch); if (cb) cb(); }
      }
    },
    alarms: {
      create: async (name, info) => { alarms.set(name, info); },
      clear: async name => alarms.delete(name),
      onAlarm: { addListener: fn => alarmListeners.push(fn) }
    },
    runtime: {
      getManifest: () => ({ version: '1.3.0' }),
      onInstalled: { addListener: () => {} },
      onStartup: { addListener: () => {} },
      onMessage: { addListener: fn => msgListeners.push(fn) },
      onConnect: { addListener: fn => connectListeners.push(fn) }
    },
    scripting: { executeScript: async () => [] },
    tabs: {
      query: async () => [],
      create: async opts => ({ id: 40, windowId: 1, url: opts.url, active: opts.active }),
      update: async () => ({}),
      remove: async id => { removedTabs.push(id); },
      sendMessage: async () => {}
    },
    windows: { update: async () => {} }
  };

  const ctx = {
    chrome: chromeMock,
    fetch: async (url, opts) => {
      fetchCalls.push({ url, body: JSON.parse(opts.body) });
      if (failNetwork) throw new Error('Network down');
      return { ok: true, status: 200 };
    },
    AbortController,
    crypto: require('node:crypto').webcrypto,
    console, URL, Date, Promise, Set, Map, Number, String, Object, Array, Error, setTimeout, clearTimeout
  };
  vm.createContext(ctx);
  vm.runInContext(source, ctx);

  // 1. HEARTBEAT fires once per local day
  await new Promise(r => msgListeners[0]({ type: 'SD_PROMPT_SHOULD_SHOW' }, { tab: { id: 10, url: 'https://web.mashov.info/students' } }, r));
  await new Promise(r => msgListeners[0]({ type: 'SD_PROMPT_SHOULD_SHOW' }, { tab: { id: 10, url: 'https://web.mashov.info/students' } }, r));
  await new Promise(r => setTimeout(r, 20));
  const heartbeats = fetchCalls.filter(c => c.body.event === 'HEARTBEAT');
  assert.equal(heartbeats.length, 1, 'HEARTBEAT must fire only once per local calendar day');
  assert.equal(heartbeats[0].body.version, '1.3.0');
  assert.ok(/^[0-9a-f-]{8,64}$/i.test(heartbeats[0].body.installId), 'installId must be anonymous UUID/token');

  // 2. DEFERRED_TOMORROW
  await new Promise(r => msgListeners[0]({ type: 'SD_PROMPT_DISMISS_TODAY' }, { tab: { id: 10, url: 'https://web.mashov.info/students' } }, r));
  await new Promise(r => setTimeout(r, 20));
  assert.ok(fetchCalls.some(c => c.body.event === 'DEFERRED_TOMORROW'));

  // 3. Reset lastDoneDate & test SCRAPE_FAILED + HTML sanitization + network failure resilience
  delete storage.lastDoneDate;
  failNetwork = true;
  await new Promise(r => msgListeners[0]({ type: 'SD_PROMPT_ACCEPT' }, { tab: { id: 10, url: 'https://web.mashov.info/students' } }, r));
  const mashovPortMsgListeners = [];
  connectListeners.forEach(fn => fn({
    name: 'sd-mashov',
    sender: { tab: { id: 10, windowId: 1, url: 'https://web.mashov.info/students' }, frameId: 0, url: 'https://web.mashov.info/students' },
    onMessage: { addListener: fn2 => mashovPortMsgListeners.push(fn2) },
    onDisconnect: { addListener: () => {} },
    postMessage: () => {},
    disconnect: () => {}
  }));
  mashovPortMsgListeners.forEach(fn => fn({ type: 'progress', message: '<b>3/7</b> סדין' }));
  mashovPortMsgListeners.forEach(fn => fn({ type: 'error', message: '<script>alert(1)</script>timeout ' + 'x'.repeat(200) }));
  await new Promise(r => setTimeout(r, 20));
  const scrapeErr = fetchCalls.find(c => c.body.event === 'SCRAPE_FAILED');
  assert.ok(scrapeErr, 'SCRAPE_FAILED must be reported');
  assert.equal(scrapeErr.body.step, '3/7 סדין', 'HTML tags must be stripped from step');
  assert.ok(!scrapeErr.body.error.includes('<script>') && scrapeErr.body.error.length <= 160, 'error must be sanitized and <= 160 chars');
  assert.equal(storage.isRunning.active, false, 'Network failure in telemetry must not prevent unlocking isRunning');

  // 4. Test AUTH_REQUIRED + IMPORT_TIMEOUT + IMPORT_DONE even when telemetry network fails
  delete storage.lastDoneDate;
  await new Promise(r => msgListeners[0]({ type: 'SD_PROMPT_ACCEPT' }, { tab: { id: 10, url: 'https://web.mashov.info/students' } }, r));
  const mashovPortMsg2 = [];
  connectListeners.forEach(fn => fn({
    name: 'sd-mashov',
    sender: { tab: { id: 10, windowId: 1, url: 'https://web.mashov.info/students' }, frameId: 0, url: 'https://web.mashov.info/students' },
    onMessage: { addListener: fn2 => mashovPortMsg2.push(fn2) },
    onDisconnect: { addListener: () => {} },
    postMessage: () => {},
    disconnect: () => {}
  }));
  mashovPortMsg2.forEach(fn => fn({ type: 'files-end' }));
  await new Promise(r => setTimeout(r, 20));
  const dashMsgs = [];
  connectListeners.forEach(fn => fn({
    name: 'sd-auto-sync',
    sender: { tab: { id: 40, windowId: 1, url: 'https://ramibarr-prog.github.io/schoolDashboard/?autoSync=1' }, frameId: 0, url: 'https://ramibarr-prog.github.io/schoolDashboard/?autoSync=1' },
    onMessage: { addListener: fn2 => dashMsgs.push(fn2) },
    onDisconnect: { addListener: () => {} },
    postMessage: () => {},
    disconnect: () => {}
  }));
  dashMsgs.forEach(fn => fn({ type: 'AUTH_REQUIRED' }));
  await new Promise(r => setTimeout(r, 20));
  assert.ok(fetchCalls.some(c => c.body.event === 'AUTH_REQUIRED'), 'AUTH_REQUIRED must be reported');

  dashMsgs.forEach(fn => fn({ type: 'IMPORT_DONE' }));
  await new Promise(r => setTimeout(r, 450));
  assert.ok(fetchCalls.some(c => c.body.event === 'IMPORT_DONE'), 'IMPORT_DONE must be reported');
  assert.ok(removedTabs.includes(40), 'Tab must still close even when telemetry fetch fails');

  // 5. IMPORT_TIMEOUT on handshake alarm
  delete storage.lastDoneDate;
  await new Promise(r => msgListeners[0]({ type: 'SD_PROMPT_ACCEPT' }, { tab: { id: 10, url: 'https://web.mashov.info/students' } }, r));
  const mashovPortMsg3 = [];
  connectListeners.forEach(fn => fn({
    name: 'sd-mashov',
    sender: { tab: { id: 10, windowId: 1, url: 'https://web.mashov.info/students' }, frameId: 0, url: 'https://web.mashov.info/students' },
    onMessage: { addListener: fn2 => mashovPortMsg3.push(fn2) },
    onDisconnect: { addListener: () => {} },
    postMessage: () => {},
    disconnect: () => {}
  }));
  mashovPortMsg3.forEach(fn => fn({ type: 'files-end' }));
  await new Promise(r => setTimeout(r, 20));
  alarmListeners.forEach(fn => fn({ name: workerMod.HANDSHAKE_ALARM }));
  await new Promise(r => setTimeout(r, 20));
  assert.ok(fetchCalls.some(c => c.body.event === 'IMPORT_TIMEOUT'), 'IMPORT_TIMEOUT must be reported when handshake alarm fires');
});

test('HEARTBEAT does not lock lastHeartbeatDate without telemetryUrl or on network failure, and syncs via SD_EXTENSION_CONFIG', async () => {
  const source = fs.readFileSync(path.join(root, 'js', 'mashovExtensionWorker.js'), 'utf8');
  const storage = {};
  const msgListeners = [];
  const fetchCalls = [];
  let failNetwork = false;
  let mashovTabsOpen = [];

  const chromeMock = {
    storage: {
      local: {
        get: (keys, cb) => cb(Object.fromEntries(keys.map(k => [k, storage[k]]))),
        set: (patch, cb) => { Object.assign(storage, patch); if (cb) cb(); }
      }
    },
    alarms: {
      create: async () => {},
      clear: async () => {},
      onAlarm: { addListener: () => {} }
    },
    runtime: {
      getManifest: () => ({ version: '1.3.0' }),
      onInstalled: { addListener: () => {} },
      onStartup: { addListener: () => {} },
      onMessage: { addListener: fn => msgListeners.push(fn) },
      onConnect: { addListener: () => {} }
    },
    scripting: { executeScript: async () => [] },
    tabs: {
      query: async () => mashovTabsOpen,
      update: async () => ({}),
      remove: async () => {},
      sendMessage: async () => {}
    },
    windows: { update: async () => {} }
  };

  const ctx = {
    chrome: chromeMock,
    fetch: async (url, opts) => {
      fetchCalls.push({ url, body: JSON.parse(opts.body) });
      if (failNetwork) throw new Error('Network down');
      return { ok: true, status: 200 };
    },
    AbortController,
    crypto: require('node:crypto').webcrypto,
    console, URL, Date, Promise, Set, Map, Number, String, Object, Array, Error, setTimeout, clearTimeout
  };
  vm.createContext(ctx);
  vm.runInContext(source, ctx);

  // (a) No telemetryUrl -> HEARTBEAT not sent and lastHeartbeatDate NOT locked
  await new Promise(r => msgListeners[0]({ type: 'SD_PROMPT_SHOULD_SHOW' }, { tab: { id: 10, url: 'https://web.mashov.info/students' } }, r));
  await new Promise(r => setTimeout(r, 20));
  assert.equal(fetchCalls.length, 0);
  assert.equal(storage.lastHeartbeatDate, undefined, 'Must not lock lastHeartbeatDate when telemetryUrl is missing');

  // (b) Network failure -> lastHeartbeatDate NOT locked
  storage.telemetryUrl = 'https://script.google.com/macros/s/test-deploy/exec';
  failNetwork = true;
  await new Promise(r => msgListeners[0]({ type: 'SD_PROMPT_SHOULD_SHOW' }, { tab: { id: 10, url: 'https://web.mashov.info/students' } }, r));
  await new Promise(r => setTimeout(r, 20));
  assert.equal(fetchCalls.length, 1);
  assert.equal(storage.lastHeartbeatDate, undefined, 'Must not lock lastHeartbeatDate when fetch fails');

  // (c) SD_EXTENSION_CONFIG with valid URL + open Mashov tab sends HEARTBEAT and saves installId + telemetryUrl + lastHeartbeatDate
  delete storage.telemetryUrl;
  failNetwork = false;
  mashovTabsOpen = [{ id: 10, url: 'https://web.mashov.info/students' }];
  await new Promise(r => msgListeners[0](
    { type: 'SD_EXTENSION_CONFIG', telemetryUrl: 'https://script.google.com/macros/s/live-deploy/exec' },
    { tab: { id: 20, url: 'https://ramibarr-prog.github.io/schoolDashboard/' } },
    r
  ));
  await new Promise(r => setTimeout(r, 20));
  assert.equal(storage.telemetryUrl, 'https://script.google.com/macros/s/live-deploy/exec');
  assert.ok(/^[0-9a-f-]{8,64}$/i.test(storage.installId), 'installId must be saved on SD_EXTENSION_CONFIG');
  assert.equal(storage.lastHeartbeatDate, workerMod.localDateKey(), 'lastHeartbeatDate must lock after successful HEARTBEAT');
  assert.equal(fetchCalls.filter(c => c.body.event === 'HEARTBEAT').length, 2);
});

test('manifest.json adds popup without introducing any new permissions or host_permissions', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  assert.deepEqual([...manifest.permissions].sort(), ['alarms', 'scripting', 'storage', 'tabs']);
  assert.deepEqual([...manifest.host_permissions].sort(), [
    'https://ramibarr-prog.github.io/schoolDashboard/*',
    'https://script.google.com/*',
    'https://script.googleusercontent.com/*',
    'https://web.mashov.info/*'
  ]);
  assert.equal(manifest.action && manifest.action.default_popup, 'popup.html');
  assert.ok(fs.existsSync(path.join(root, 'popup.html')), 'popup.html must exist on disk');
  assert.ok(fs.existsSync(path.join(root, 'js', 'mashovPopup.js')), 'js/mashovPopup.js must exist on disk');
});

test('Popup formatLastSync formats today, yesterday, older date, and empty state', () => {
  const popupMod = require(path.join(root, 'js', 'mashovPopup.js'));
  const now = new Date(2026, 11, 15, 14, 30, 0).getTime();
  const todaySync = new Date(2026, 11, 15, 8, 45, 0).getTime();
  const yestSync = new Date(2026, 11, 14, 9, 5, 0).getTime();
  const oldSync = new Date(2026, 11, 10, 16, 20, 0).getTime();
  assert.equal(popupMod.formatLastSync(todaySync, '', now), 'סנכרון אחרון: היום, 08:45');
  assert.equal(popupMod.formatLastSync(yestSync, '', now), 'סנכרון אחרון: אתמול, 09:05');
  assert.equal(popupMod.formatLastSync(oldSync, '', now), 'סנכרון אחרון: 10.12, 16:20');
  assert.equal(popupMod.formatLastSync(0, '', now), 'טרם בוצע סנכרון');
});

test('Popup manual sync bypasses lastDoneDate/snoozeUntil, enforces isRunning lock, and updates lastSyncAt on IMPORT_DONE', async () => {
  const source = fs.readFileSync(path.join(root, 'js', 'mashovExtensionWorker.js'), 'utf8');
  const today = workerMod.localDateKey();
  const storage = {
    lastDoneDate: today,
    snoozeUntil: Date.now() + 3600000
  };
  const msgListeners = [];
  const connectListeners = [];
  const sentTabMessages = [];
  const focusedTabs = [];
  let mashovTabs = [
    { id: 10, windowId: 1, active: false, url: 'https://web.mashov.info/students' },
    { id: 11, windowId: 1, active: true, url: 'https://web.mashov.info/teachers' }
  ];
  let tabSessionStatus = {
    10: { ok: true, loggedIn: true },
    11: { ok: true, loggedIn: true }
  };

  const chromeMock = {
    storage: {
      local: {
        get: (keys, cb) => cb(Object.fromEntries(keys.map(k => [k, storage[k]]))),
        set: (patch, cb) => { Object.assign(storage, patch); if (cb) cb(); }
      }
    },
    alarms: {
      create: async () => {},
      clear: async () => true,
      onAlarm: { addListener: () => {} }
    },
    runtime: {
      id: 'ext-test-id',
      getManifest: () => ({ version: '1.3.1' }),
      onInstalled: { addListener: () => {} },
      onStartup: { addListener: () => {} },
      onMessage: { addListener: fn => msgListeners.push(fn) },
      onConnect: { addListener: fn => connectListeners.push(fn) }
    },
    scripting: {
      executeScript: async () => []
    },
    tabs: {
      query: async (q = {}) => {
        if (q.url && q.url.includes('web.mashov.info')) return mashovTabs;
        if (q.active && q.currentWindow) return mashovTabs.filter(t => t.active);
        return [];
      },
      create: async opts => ({ id: 30, windowId: 1, url: opts.url, active: opts.active }),
      update: async (id, opts) => { focusedTabs.push({ id, opts }); return { id }; },
      remove: async () => {},
      sendMessage: async (id, msg) => {
        sentTabMessages.push({ id, msg });
        if (msg && msg.type === 'SD_MASHOV_SESSION_STATUS') {
          if (tabSessionStatus[id] === 'reject') throw new Error('Receiving end does not exist');
          return tabSessionStatus[id];
        }
        return { ok: true };
      }
    },
    windows: { update: async () => {} }
  };

  const ctx = {
    chrome: chromeMock,
    console,
    Date,
    URL,
    Promise,
    Set,
    Map,
    Number,
    String,
    Object,
    Array,
    Math,
    setTimeout,
    clearTimeout,
    module: { exports: {} }
  };
  vm.createContext(ctx);
  vm.runInContext(source, ctx);

  const popupSender = { id: 'ext-test-id' };
  const sendPopup = msg => new Promise(resolve => msgListeners[0](msg, popupSender, resolve));

  // 1. Active Mashov tab in current window is preferred
  const status1 = await sendPopup({ type: 'SD_POPUP_GET_STATUS' });
  assert.equal(status1.status, 'ready');
  assert.equal(status1.tabId, 11, 'Must prefer active Mashov tab in current window');

  // 2. Unresponsive content script reports unresponsive
  tabSessionStatus = { 10: 'reject', 11: 'reject' };
  const statusUnresp = await sendPopup({ type: 'SD_POPUP_GET_STATUS' });
  assert.equal(statusUnresp.status, 'unresponsive');

  // 3. Login page reports needs_login
  tabSessionStatus = { 10: { ok: true, loggedIn: false }, 11: { ok: true, loggedIn: false } };
  const statusLogin = await sendPopup({ type: 'SD_POPUP_GET_STATUS' });
  assert.equal(statusLogin.status, 'needs_login');
  assert.equal(statusLogin.tabId, 11);

  // 4. Manual sync starts even though lastDoneDate === today and snoozeUntil is in the future
  tabSessionStatus = { 10: { ok: true, loggedIn: true }, 11: { ok: true, loggedIn: true } };
  const startRes = await sendPopup({ type: 'SD_POPUP_START_SYNC', tabId: 11 });
  assert.equal(startRes.ok, true, 'Manual popup sync must bypass lastDoneDate and snoozeUntil');
  assert.equal(storage.isRunning.active, true, 'isRunning must be locked during manual sync');
  assert.ok(focusedTabs.some(f => f.id === 11), 'Must focus target Mashov tab');
  assert.ok(sentTabMessages.some(m => m.id === 11 && m.msg.type === 'SD_OVERLAY_START'), 'Must show Mashov overlay');

  // 5. Duplicate start while running is rejected as busy and status reports running
  const dupRes = await sendPopup({ type: 'SD_POPUP_START_SYNC', tabId: 11 });
  assert.equal(dupRes.ok, false);
  assert.equal(dupRes.reason, 'busy');
  const statusRunning = await sendPopup({ type: 'SD_POPUP_GET_STATUS' });
  assert.equal(statusRunning.status, 'running');

  // 6. Simulate Mashov scrape finishing and dashboard IMPORT_DONE -> unlocks and sets lastSyncAt + lastDoneDate
  let mashovPortMsg = null;
  connectListeners[0]({
    name: 'sd-mashov',
    sender: { tab: { id: 11 }, frameId: 0, url: 'https://web.mashov.info/teachers' },
    postMessage: () => {},
    disconnect: () => {},
    onMessage: { addListener: fn => { mashovPortMsg = fn; } },
    onDisconnect: { addListener: () => {} }
  });
  mashovPortMsg({ type: 'files-end' });
  await new Promise(r => setTimeout(r, 30));

  let dashPortMsg = null;
  connectListeners[0]({
    name: 'sd-auto-sync',
    sender: { tab: { id: 30 }, frameId: 0, url: 'https://ramibarr-prog.github.io/schoolDashboard/?autoSync=1' },
    postMessage: () => {},
    disconnect: () => {},
    onMessage: { addListener: fn => { dashPortMsg = fn; } },
    onDisconnect: { addListener: () => {} }
  });
  dashPortMsg({ type: 'IMPORT_DONE' });
  await new Promise(r => setTimeout(r, 450));

  assert.equal(storage.isRunning.active, false, 'isRunning must unlock after IMPORT_DONE');
  assert.equal(storage.lastDoneDate, today, 'lastDoneDate must be set to today');
  assert.ok(Number(storage.lastSyncAt) > 0, 'lastSyncAt must be recorded on successful sync');
});
