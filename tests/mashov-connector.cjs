'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'mashovConnector.js'), 'utf8')
  .replace('(async function run() {', 'window.testExport = exportCurrent; (async function run() { return;');

function fixture(method) {
  let downloads = 0, unrelated = 0, revoked = 0, clock = 0;
  const messages = [], clicks = [], listeners = new Map();
  class Target {
    dispatchEvent() { unrelated++; return true; }
  }
  class Anchor extends Target {
    constructor(href, download) { super(); this.tagName = 'A'; this.href = href; this.download = download; }
    hasAttribute(name) { return name === 'download' && this.download; }
    click() { downloads++; }
  }
  const nativeClick = Anchor.prototype.click, nativeDispatch = Target.prototype.dispatchEvent;
  const urlApi = {
    createObjectURL() { return 'blob:export'; },
    revokeObjectURL() { revoked++; }
  };
  const nativeCreate = urlApi.createObjectURL;
  const exportButton = {
    innerText: 'ייצוא לאקסל', disabled: false, offsetWidth: 1,
    getAttribute: () => null,
    click() {
      clicks.push(clock);
      if (method === 'error') throw new Error('export failed');
      if (method === 'timeout' || (method === 'retry' && clicks.length === 1)) return;
      const url = urlApi.createObjectURL(new Blob(['excel'], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const anchor = new Anchor(url, true);
      setTimeout(() => {
        if (method === 'click' || method === 'retry') anchor.click();
        else anchor.dispatchEvent({ type: 'click' });
      }, 5);
      new Anchor('blob:unrecognized', true).click();
      new Anchor('https://example.test/', false).click();
      new Target().dispatchEvent({ type: 'click' });
    }
  };
  const document = {
    createElement() { return { style: {}, appendChild() {}, remove() {} }; },
    body: { appendChild() {} },
    querySelectorAll(selector) { return selector === 'button' ? [exportButton] : []; }
  };
  const context = {
    location: { origin: 'https://web.mashov.info', pathname: '/' }, document, URL: urlApi,
    HTMLAnchorElement: Anchor, EventTarget: Target, Blob, Set, console,
    setTimeout: (callback, delay) => setTimeout(() => { clock += delay; callback(); }, Math.min(delay, 1)),
    clearTimeout, alert() {}, Date: { now: () => clock }, Promise, Uint8Array,
    postMessage: message => messages.push(message),
    addEventListener(type, listener) { listeners.set(type, listener); },
    removeEventListener(type) { listeners.delete(type); }
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(source, context);
  return {
    context, urlApi, nativeCreate, nativeClick, nativeDispatch, Anchor, Target,
    counts: () => ({ downloads, unrelated, revoked }), messages, clicks, now: () => clock,
    cancel: () => listeners.get('message')({ source: vm.runInContext('window', context), origin: context.location.origin, data: { type: 'SD_MASHOV_CANCEL' } })
  };
}

for (const method of ['click', 'dispatch']) {
  test(`captures Excel and suppresses asynchronous ${method} downloads`, async () => {
    const f = fixture(method);
    await f.context.testExport('test');
    assert.deepEqual(f.counts(), { downloads: 1, unrelated: 1, revoked: 1 });
    assert.equal(f.urlApi.createObjectURL, f.nativeCreate);
    assert.equal(f.Anchor.prototype.click, f.nativeClick);
    assert.equal(f.Target.prototype.dispatchEvent, f.nativeDispatch);
  });
}

test('restores all interception hooks when export throws', async () => {
  const f = fixture('error');
  await assert.rejects(f.context.testExport('test'), /export failed/);
  assert.equal(f.urlApi.createObjectURL, f.nativeCreate);
  assert.equal(f.Anchor.prototype.click, f.nativeClick);
  assert.equal(f.Target.prototype.dispatchEvent, f.nativeDispatch);
});

test('retries once after 40 seconds without a Blob and restores hooks on success', async () => {
  const f = fixture('retry');
  await f.context.testExport('7/7: מצבת');
  assert.equal(f.clicks.length, 2);
  assert.ok(f.clicks[1] - f.clicks[0] >= 40000);
  assert.ok(f.messages.some(message => message.message && message.message.includes('מנסה שוב')));
  assert.equal(f.urlApi.createObjectURL, f.nativeCreate);
  assert.equal(f.Anchor.prototype.click, f.nativeClick);
  assert.equal(f.Target.prototype.dispatchEvent, f.nativeDispatch);
});

test('reports the stage after two 40-second timeouts and restores all hooks', async () => {
  const f = fixture('timeout');
  await assert.rejects(f.context.testExport('7/7: מצבת'), /7\/7: מצבת.*שני ניסיונות/);
  assert.equal(f.clicks.length, 2);
  assert.ok(f.clicks[1] - f.clicks[0] >= 40000);
  assert.ok(f.now() - f.clicks[1] >= 40000);
  assert.equal(f.urlApi.createObjectURL, f.nativeCreate);
  assert.equal(f.Anchor.prototype.click, f.nativeClick);
  assert.equal(f.Target.prototype.dispatchEvent, f.nativeDispatch);
});

test('cancellation stops a pending export without a retry and restores hooks', async () => {
  const f = fixture('timeout');
  const exporting = f.context.testExport('7/7: מצבת');
  await new Promise(resolve => setTimeout(resolve, 30));
  f.cancel();
  await assert.rejects(exporting, /נעצר ידנית/);
  assert.equal(f.clicks.length, 1);
  assert.equal(f.urlApi.createObjectURL, f.nativeCreate);
  assert.equal(f.Anchor.prototype.click, f.nativeClick);
  assert.equal(f.Target.prototype.dispatchEvent, f.nativeDispatch);
});

function event() {
  const listeners = [];
  return { addListener: fn => listeners.push(fn), fire: (...args) => listeners.forEach(fn => fn(...args)) };
}

function makePort(name, sender) {
  return {
    name, sender, onMessage: event(), onDisconnect: event(), sent: [],
    postMessage(message) { this.sent.push(message); },
    disconnect() { this.disconnected = true; this.onDisconnect.fire(); }
  };
}

test('worker routes progress, failures, transfer acknowledgement and dashboard focus', async () => {
  const worker = fs.readFileSync(path.join(__dirname, '..', 'js', 'mashovExtensionWorker.js'), 'utf8');
  let tabs = [], injections = [], focused = [], mashov;
  const onConnect = event();
  const dashboardSender = { tab: { id: 2, windowId: 3 }, frameId: 0, url: 'https://ramibarr-prog.github.io/schoolDashboard/' };
  const chrome = {
    runtime: { onConnect },
    tabs: { query: async () => tabs, update: async id => { focused.push(['tab', id]); } },
    windows: { update: async id => { focused.push(['window', id]); } },
    scripting: { executeScript: async request => {
      injections.push(request);
      if (!request.world) {
        mashov = makePort('sd-mashov', { tab: { id: 4 }, frameId: 0, url: 'https://web.mashov.info/page' });
        onConnect.fire(mashov);
      }
    } }
  };
  vm.runInNewContext(worker, { chrome, console, URL, setTimeout, clearTimeout });
  const wait = () => new Promise(resolve => setImmediate(resolve));
  const denied = makePort('sd-dashboard', { ...dashboardSender, url: 'https://evil.example/' });
  onConnect.fire(denied);
  assert.equal(denied.disconnected, true);
  const dashboard = makePort('sd-dashboard', dashboardSender);
  onConnect.fire(dashboard);
  dashboard.onMessage.fire({ type: 'start' });
  await wait();
  assert.equal(dashboard.sent.at(-1).type, 'error');
  tabs = [{ id: 4, windowId: 5 }, { id: 6, windowId: 7 }];
  const second = makePort('sd-dashboard', dashboardSender);
  onConnect.fire(second); second.onMessage.fire({ type: 'start' });
  await wait();
  assert.equal(second.sent.at(-1).type, 'error');
  tabs = [{ id: 4, windowId: 5 }];
  const third = makePort('sd-dashboard', dashboardSender);
  onConnect.fire(third); third.onMessage.fire({ type: 'start' });
  await wait();
  assert.equal(injections.at(-1).target.tabId, 4);
  assert.equal(injections.at(-1).world, 'MAIN');
  assert.equal(injections.at(-1).files[0], 'js/mashovConnector.js');
  mashov.onMessage.fire({ type: 'progress', message: '3/7' });
  assert.equal(third.sent.at(-1).message, '3/7');
  mashov.onMessage.fire({ type: 'error', message: '504' });
  await wait();
  assert.equal(third.sent.at(-1).message, '504');
  assert.deepEqual(focused.slice(-2), [['tab', 2], ['window', 3]]);
  const fourth = makePort('sd-dashboard', dashboardSender);
  onConnect.fire(fourth); fourth.onMessage.fire({ type: 'start' });
  await wait();
  mashov.onMessage.fire({ type: 'file-start', index: 0, size: 1 });
  mashov.onMessage.fire({ type: 'files-end' });
  assert.equal(fourth.sent.at(-1).type, 'files-end');
  fourth.onMessage.fire({ type: 'received', ok: true });
  await wait();
  assert.equal(fourth.sent.at(-1).type, 'done');
  assert.deepEqual(focused.slice(-2), [['tab', 2], ['window', 3]]);
  const fifth = makePort('sd-dashboard', dashboardSender);
  onConnect.fire(fifth); fifth.onMessage.fire({ type: 'start' });
  await wait();
  mashov.onDisconnect.fire();
  await wait();
  assert.match(fifth.sent.at(-1).message, /נותק/);
  assert.deepEqual(focused.slice(-2), [['tab', 2], ['window', 3]]);
  const sixth = makePort('sd-dashboard', dashboardSender);
  onConnect.fire(sixth); sixth.onMessage.fire({ type: 'start' });
  await wait();
  sixth.onDisconnect.fire();
  assert.equal(mashov.sent.at(-1).type, 'cancel');
  assert.equal(mashov.disconnected, true);
});

test('bridges chunked files without losing bytes and reports disconnects', async () => {
  const bridge = fs.readFileSync(path.join(__dirname, '..', 'js', 'mashovExtensionBridge.js'), 'utf8');
  function makeWindow(origin) {
    let handler;
    const messages = [];
    const window = {
      addEventListener(type, fn) { if (type === 'message') handler = fn; },
      postMessage(data) { messages.push(data); }
    };
    return { window, messages, receive: data => handler({ source: window, origin, data }) };
  }
  let dashboardPort = makePort('sd-dashboard');
  const dashboard = makeWindow('https://ramibarr-prog.github.io');
  vm.runInNewContext(bridge, {
    window: dashboard.window, location: { origin: 'https://ramibarr-prog.github.io', pathname: '/schoolDashboard/' },
    chrome: { runtime: { connect: () => dashboardPort, getManifest: () => ({ version: '1.1.0' }) } }, console, setInterval, clearInterval,
    Uint8Array, Object, Number, Date, atob
  });
  dashboard.receive({ type: 'SD_MASHOV_HELLO', requestId: 'run' });
  assert.equal(dashboard.messages.at(-1).protocol, 2);
  assert.equal(dashboard.messages.at(-1).version, '1.1.0');
  dashboard.receive({ type: 'SD_MASHOV_START', requestId: 'run' });
  assert.equal(dashboardPort.sent.at(-1).type, 'start');
  dashboardPort.onMessage.fire({ type: 'progress', message: '2/7' });
  assert.equal(dashboard.messages.at(-1).message, '2/7');
  for (let i = 0; i < 7; i++) {
    dashboardPort.onMessage.fire({ type: 'file-start', index: i, name: `file${i}.xlsx`, size: 2 });
    dashboardPort.onMessage.fire({ type: 'file-chunk', index: i, data: Buffer.from([i, 255]).toString('base64') });
  }
  dashboardPort.onMessage.fire({ type: 'files-end' });
  const payload = dashboard.messages.at(-1);
  assert.equal(payload.type, 'SD_SYNC_EXTENSION_PAYLOAD');
  assert.equal(payload.version, '1.1.0');
  assert.equal(payload.files.length, 7);
  assert.deepEqual([...new Uint8Array(payload.files[6].buffer)], [6, 255]);
  dashboard.receive({ type: 'SD_MASHOV_RECEIVED', requestId: 'run', ok: true });
  assert.equal(dashboardPort.sent.at(-1).type, 'received');
  dashboardPort.onMessage.fire({ type: 'done' });
  assert.equal(dashboard.messages.at(-1).type, 'SD_MASHOV_DONE');
  assert.equal(dashboardPort.disconnected, true);
  dashboardPort = makePort('sd-dashboard');
  dashboard.receive({ type: 'SD_MASHOV_START', requestId: 'again' });
  dashboardPort.onDisconnect.fire();
  assert.equal(dashboard.messages.at(-1).type, 'SD_MASHOV_ERROR');
  assert.match(dashboard.messages.at(-1).message, /נותק/);

  const mashovPort = makePort('sd-mashov');
  const mashov = makeWindow('https://web.mashov.info');
  vm.runInNewContext(bridge, {
    window: mashov.window, location: { origin: 'https://web.mashov.info' },
    chrome: { runtime: { connect: () => mashovPort } }, console, setTimeout, Uint8Array, btoa
  });
  mashov.receive({ type: 'SD_MASHOV_CONNECTOR', kind: 'progress', message: '7/7' });
  assert.equal(mashovPort.sent.at(-1).message, '7/7');
  const entries = Array.from({ length: 7 }, (_, i) => ({ name: `file${i}.xlsx`, buffer: new Uint8Array([i, 255]).buffer }));
  mashov.receive({ type: 'SD_MASHOV_CONNECTOR', kind: 'complete', files: entries });
  const deadline = Date.now() + 2000;
  while (!mashovPort.sent.some(message => message.type === 'files-end') && Date.now() < deadline)
    await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(mashovPort.sent.filter(message => message.type === 'file-start').length, 7);
  assert.equal(mashovPort.sent.at(-1).type, 'files-end');
  assert.deepEqual([...Buffer.from(mashovPort.sent.find(message => message.type === 'file-chunk').data, 'base64')], [0, 255]);
  mashovPort.disconnect();
  assert.equal(mashov.messages.at(-1).type, 'SD_MASHOV_CANCEL');
});

test('bridge reports refreshed extension during handshake and heartbeat without uncaught errors', () => {
  const bridge = fs.readFileSync(path.join(__dirname, '..', 'js', 'mashovExtensionBridge.js'), 'utf8');
  let handler, heartbeat, invalidated = true;
  const messages = [], port = makePort('sd-dashboard');
  const window = {
    addEventListener(type, fn) { handler = fn; },
    postMessage(data) { messages.push(data); }
  };
  const fail = () => { throw new Error('Extension context invalidated.'); };
  vm.runInNewContext(bridge, {
    window, location: { origin: 'https://ramibarr-prog.github.io', pathname: '/schoolDashboard/' },
    chrome: { runtime: {
      connect: () => port,
      getManifest: () => { if (invalidated) fail(); return { version: '1.1.0' }; }
    } },
    console: { error() {} }, setInterval: fn => { heartbeat = fn; return 1; }, clearInterval() {},
    Uint8Array, Object, Number, Date, atob
  });
  const receive = data => handler({ source: window, origin: 'https://ramibarr-prog.github.io', data });
  receive({ type: 'SD_MASHOV_HELLO', requestId: 'probe' });
  assert.equal(messages.at(-1).code, 'EXTENSION_CONTEXT_INVALIDATED');
  assert.equal(messages.at(-1).requestId, 'probe');
  invalidated = false;
  receive({ type: 'SD_MASHOV_START', requestId: 'sync' });
  port.postMessage = fail;
  heartbeat();
  assert.equal(messages.at(-1).code, 'EXTENSION_CONTEXT_INVALIDATED');
  assert.equal(messages.at(-1).requestId, 'sync');
  assert.equal(port.disconnected, true);
});
