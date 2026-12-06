'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'mashovConnector.js'), 'utf8')
  .replace('(async function run() {', 'window.testExport = exportCurrent; (async function run() { return;');

function fixture(method) {
  let downloads = 0, unrelated = 0, revoked = 0;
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
      if (method === 'error') throw new Error('export failed');
      const url = urlApi.createObjectURL(new Blob(['excel'], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const anchor = new Anchor(url, true);
      setTimeout(() => {
        if (method === 'click') anchor.click();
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
    setTimeout: (callback, delay) => setTimeout(callback, Math.min(delay, 1)),
    clearTimeout, alert() {}, Date, Promise, Uint8Array
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(source, context);
  return {
    context, urlApi, nativeCreate, nativeClick, nativeDispatch, Anchor, Target,
    counts: () => ({ downloads, unrelated, revoked })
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

test('extension worker injects only for the authorized dashboard and one Mashov tab', async () => {
  const worker = fs.readFileSync(path.join(__dirname, '..', 'js', 'mashovExtensionWorker.js'), 'utf8');
  let listener, tabs = [], injection;
  const chrome = {
    runtime: { onMessage: { addListener(fn) { listener = fn; } } },
    tabs: { query: async () => tabs, update: async () => {} },
    windows: { update: async () => {} },
    scripting: { executeScript: async request => { injection = request; } }
  };
  vm.runInNewContext(worker, { chrome, console });
  const sender = { tab: { id: 2 }, frameId: 0, url: 'https://ramibarr-prog.github.io/schoolDashboard/' };
  assert.equal(listener({ type: 'SD_MASHOV_START' }, { ...sender, url: 'https://evil.example/' }, () => {}), undefined);
  const invoke = () => new Promise(resolve => listener({ type: 'SD_MASHOV_START' }, sender, resolve));
  assert.equal((await invoke()).ok, false);
  tabs = [{ id: 4, windowId: 5 }, { id: 6, windowId: 7 }];
  assert.equal((await invoke()).ok, false);
  tabs = [{ id: 4, windowId: 5 }];
  assert.equal((await invoke()).ok, true);
  assert.equal(injection.target.tabId, 4);
  assert.equal(injection.world, 'MAIN');
  assert.equal(injection.files[0], 'js/mashovConnector.js');
});
