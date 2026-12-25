'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const rootDir = path.join(__dirname, '..');
const uiMicroCode = fs.readFileSync(path.join(rootDir, 'js', 'uiMicro.js'), 'utf8');
const uiMicroCss = fs.readFileSync(path.join(rootDir, 'css', 'uiMicro.css'), 'utf8');
const indexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
const portalHtml = fs.readFileSync(path.join(rootDir, 'accommodations.html'), 'utf8');

// Fake timer harness for deterministic tests
let nowMs = 0;
let nextTimerId = 1;
const timers = new Map();
function fakeSetTimeout(fn, ms) {
  const id = nextTimerId++;
  timers.set(id, { fn, due: nowMs + (Number(ms) || 0) });
  return id;
}
function fakeClearTimeout(id) {
  timers.delete(id);
}
function advanceTimers(ms) {
  nowMs += ms;
  let ran = true;
  while (ran) {
    ran = false;
    for (const [id, t] of [...timers.entries()]) {
      if (t.due <= nowMs) {
        timers.delete(id);
        t.fn();
        ran = true;
      }
    }
  }
}

const context = {
  window: {},
  document: { addEventListener: () => {} },
  setTimeout: fakeSetTimeout,
  clearTimeout: fakeClearTimeout,
  console
};
context.window = context;
vm.createContext(context);
vm.runInContext(uiMicroCode, context, { filename: 'js/uiMicro.js' });

const UiMicro = context.UiMicro;
assert.ok(UiMicro && typeof UiMicro.flashSent === 'function', 'window.UiMicro.flashSent must be exposed');

function makeButton(initialHtml, widthPx) {
  const attrs = new Map();
  const classes = new Set();
  const listeners = new Map();
  return {
    innerHTML: initialHtml,
    style: { minWidth: '' },
    getBoundingClientRect: () => ({ width: widthPx }),
    getAttribute: k => (attrs.has(k) ? attrs.get(k) : null),
    setAttribute: (k, v) => attrs.set(k, String(v)),
    removeAttribute: k => attrs.delete(k),
    classList: {
      add: c => classes.add(c),
      remove: c => classes.delete(c),
      contains: c => classes.has(c)
    },
    addEventListener: (ev, fn) => listeners.set(ev, fn),
    removeEventListener: ev => listeners.delete(ev),
    dispatch: ev => { const fn = listeners.get(ev); if (fn) fn(); },
    offsetWidth: widthPx
  };
}

// 1. flashSent locks minWidth, sets data-sent="true", renders checkmark, and restores cleanly
const btn = makeButton('📋 העתק רשימת חיזוק', 142.3);
const ok1 = UiMicro.flashSent(btn, 'הועתק ✓', 1500);
assert.strictEqual(ok1, true);
assert.strictEqual(btn.style.minWidth, '143px', 'minWidth must lock to Math.ceil(rect.width)px');
assert.strictEqual(btn.getAttribute('data-sent'), 'true', 'data-sent must be true while flashing');
assert.ok(btn.innerHTML.includes('ui-sent-check') && btn.innerHTML.includes('✓') && btn.innerHTML.includes('הועתק'), 'flashSent must render checkmark and label');

// 2. Rapid double-click must NOT lose original label or minWidth, and must extend timer
advanceTimers(900);
assert.strictEqual(btn.getAttribute('data-sent'), 'true', 'still in sent state before durationMs');
const ok2 = UiMicro.flashSent(btn, 'הועתק ✓', 1500);
assert.strictEqual(ok2, true);
advanceTimers(900); // 1800ms total since 1st click, only 900ms since 2nd click
assert.strictEqual(btn.getAttribute('data-sent'), 'true', 'timer must have been refreshed on rapid 2nd click');
assert.strictEqual(btn.style.minWidth, '143px', 'minWidth must stay locked during refreshed timer');

advanceTimers(600); // 1500ms since 2nd click -> should now restore
assert.strictEqual(btn.getAttribute('data-sent'), null, 'data-sent must be removed after restore');
assert.strictEqual(btn.innerHTML, '📋 העתק רשימת חיזוק', 'original innerHTML must be restored intact');
assert.strictEqual(btn.style.minWidth, '', 'minWidth must be restored to original value');

// 3. triggerHop adds .ui-hop-pop and cleans up via animationend or fallback timeout
const pill = makeButton('מתחת ל-60', 80);
UiMicro.triggerHop(pill);
assert.strictEqual(pill.classList.contains('ui-hop-pop'), true, 'triggerHop must add .ui-hop-pop');
pill.dispatch('animationend');
assert.strictEqual(pill.classList.contains('ui-hop-pop'), false, 'animationend must remove .ui-hop-pop');

UiMicro.triggerHop(pill);
assert.strictEqual(pill.classList.contains('ui-hop-pop'), true);
advanceTimers(260);
assert.strictEqual(pill.classList.contains('ui-hop-pop'), false, 'fallback timeout must remove .ui-hop-pop');

// 4. CSS & HTML guardrails
assert.ok(!uiMicroCss.includes('prefers-reduced-motion'), 'uiMicro.css must NOT disable animations under prefers-reduced-motion');
assert.ok(uiMicroCss.includes('details.ui-disclosure > summary::before'), 'Plus-to-Cross must be explicitly scoped to details.ui-disclosure');
assert.ok(!/(^|\n)\s*summary::before/.test(uiMicroCss), 'uiMicro.css must NOT define a blanket summary::before rule');
assert.ok(indexHtml.includes('css/uiMicro.css') && indexHtml.includes('js/uiMicro.js'), 'index.html must load uiMicro.css and uiMicro.js');
assert.ok(portalHtml.includes('css/uiMicro.css') && portalHtml.includes('js/uiMicro.js'), 'accommodations.html must load uiMicro.css and uiMicro.js');

console.log('ui-micro.test.cjs: ALL PASSED');
