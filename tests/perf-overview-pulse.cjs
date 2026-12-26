const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { performance } = require('perf_hooks');

const root = path.resolve(__dirname, '..');
const baselinePath = path.join(require('os').tmpdir(), 'overview-pulse-baseline.json');

function makeElement(id = '') {
  return {
    id,
    innerHTML: '',
    textContent: '',
    value: '',
    hidden: false,
    dataset: {},
    style: {},
    className: '',
    parentElement: null,
    classList: {
      _set: new Set(),
      add(...cls) { cls.forEach(c => this._set.add(c)); },
      remove(...cls) { cls.forEach(c => this._set.delete(c)); },
      toggle(c, on) {
        if (on === undefined) { if (this._set.has(c)) this._set.delete(c); else this._set.add(c); }
        else if (on) this._set.add(c); else this._set.delete(c);
      },
      contains(c) { return this._set.has(c); }
    },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    addEventListener() {},
    setAttribute() {},
    insertAdjacentElement() {},
    insertBefore() {},
    appendChild(child) { if (child) child.parentElement = this; },
    remove() {},
    focus() {},
    closest() { return null; }
  };
}

function createHarness() {
  const storage = new Map();
  const elements = new Map([
    ['overview-body', makeElement('overview-body')],
    ['panel-overview', makeElement('panel-overview')],
    ['weakness-styles', makeElement('weakness-styles')],
    ['trackingRoot', makeElement('trackingRoot')]
  ]);
  const localStorage = {
    getItem: k => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: k => storage.delete(k)
  };
  const documentObj = {
    getElementById: id => elements.get(id) || null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    createElement: tag => makeElement(tag),
    head: makeElement('head'),
    body: makeElement('body')
  };
  const ctx = vm.createContext({
    console, Math, Date, Number, String, Boolean, Array, Object, Map, Set, JSON, RegExp, Error, Promise,
    parseInt, parseFloat, isFinite, isNaN,
    setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => {},
    TextEncoder, TextDecoder,
    document: documentObj,
    navigator: { onLine: true },
    location: { href: 'http://localhost/', search: '', protocol: 'http:' },
    localStorage,
    CustomEvent: class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {},
    natural: (a, b) => String(a || '').localeCompare(String(b || ''), 'he', { numeric: true })
  });
  ctx.window = ctx;
  ctx.globalThis = ctx;
  ctx.self = ctx;

  const load = rel => {
    const code = fs.readFileSync(path.join(root, rel), 'utf8');
    const origErr = console.error;
    if (rel === 'js/storage.js') console.error = () => {};
    try { vm.runInContext(code, ctx, { filename: rel }); }
    finally { console.error = origErr; }
  };
  [
    'js/config.js', 'js/syncMerge.js', 'js/tracking.js', 'js/vault30.js', 'js/parser.js',
    'js/bagrutFacts.js', 'js/bagrutPolicies.js', 'js/bagrutEngine.js', 'js/bagrutAdvisor.js',
    'js/groupAnalyzer.js', 'js/signalEngine.js', 'js/storage.js',
    'js/views/sadinView.js', 'js/views/groupsView.js', 'js/views/bagrutView.js',
    'js/views/trackingView.js', 'js/views/overviewView.js', 'js/importQuarantine.js'
  ].forEach(load);

  vm.runInContext('Object.assign(globalThis, { Util, Config, Store, SyncMerge, Parser, BagrutFacts, BagrutPolicies, BagrutEngine, BagrutAdvisor, GroupAnalyzer, SignalEngine, CloudSync });', ctx);

  ctx.Config.data = ctx.Config.defaults();
  ctx.Config._activeCohort = ctx.Config.data.gradeCohortMap['12'];
  ctx.Config._rulesOverride = null;
  ctx.Config._syncQuestionnaires();
  ctx.Config._cache = {};
  ctx.Config._ignoredCache = new Set();
  ctx.Config._invalidateRoster();
  ctx.Tracking.data = {};
  ctx.Config.requireEdit = () => null;
  ctx.Config._write = (k, v) => { ctx.Config._memory[k] = v; return { ok: true }; };
  ctx.Config._read = k => ctx.Config._memory[k] ?? null;

  const T = n => String(900000000 + n);
  const BAGRUT_MAP = { tz: 'tz', subject: 'subject', questionnaireCode: 'code', finalGrade: 'final', examGrade: 'exam', submissionGrade: 'sub', moed: 'moed' };
  const GROUP_MAP = { tz: 'tz', grade: 'grade', classNum: 'cls', groupId: 'gid', isTeacher: 'teacher' };
  const SADIN_MAP = { tz: 'tz', event: 'ev', score: 'sc', group: 'grp', date: 'dt' };

  const grades = ['יב', 'יא', 'י'];
  const roster = [];
  const groups = [];
  const sadin = [];
  const bagrut = [];

  for (let i = 1; i <= 500; i++) {
    const grade = grades[(i - 1) % grades.length];
    const clsNum = ((i - 1) % 5) + 1;
    const homeroom = `${grade}${clsNum}`;
    const tz = T(i);
    roster.push({ tz, firstName: `חניך${i}`, lastName: 'בדיקה', grade, homeroom, track: 'רגילה' });

    const mathLv = i % 3 === 0 ? 5 : (i % 2 === 0 ? 4 : 3);
    const engLv = i % 3 === 0 ? 5 : 4;
    const sGroups = [
      `היסטוריה ${homeroom} דוד [10${clsNum}]`,
      `אזרחות ${homeroom} מיכל [20${clsNum}]`,
      `תנ"ך ${homeroom} אבי [30${clsNum}]`,
      `ספרות ${homeroom} נועה [40${clsNum}]`,
      `עברית ${homeroom} רונית [50${clsNum}]`,
      `מתמטיקה ${mathLv} יח"ל ${homeroom} רותי [60${mathLv}]`,
      `אנגלית ${engLv} יח"ל ${homeroom} דנה [70${engLv}]`,
      `פיזיקה 5 יח"ל ${homeroom} שרה [80${clsNum}]`
    ];
    sGroups.forEach((gid, idx) => {
      groups.push({ tz, grade, cls: homeroom, gid });
      if ((i + idx) % 7 !== 0) {
        sadin.push({ tz, ev: 'מבחן א (50)', sc: 45 + ((i * 13 + idx * 7) % 50), grp: gid, dt: '01/10/2026' });
        sadin.push({ tz, ev: 'מבחן ב (50)', sc: 50 + ((i * 17 + idx * 11) % 45), grp: gid, dt: '01/11/2026' });
      }
    });

    if (grade === 'יב') {
      bagrut.push({ tz, subject: 'היסטוריה', code: '22281', final: 70 + (i % 25), exam: 68 + (i % 25), sub: 72 + (i % 20), moed: 'קיץ' });
      bagrut.push({ tz, subject: 'מתמטיקה', code: mathLv === 5 ? '35571' : (mathLv === 4 ? '35471' : '35371'), final: 60 + (i % 35), exam: 60 + (i % 35), sub: 65 + (i % 25), moed: 'קיץ' });
    } else if (grade === 'יא') {
      bagrut.push({ tz, subject: 'מתמטיקה', code: mathLv === 5 ? '35571' : (mathLv === 4 ? '35471' : '35371'), final: 58 + (i % 35), exam: 58 + (i % 35), sub: 62 + (i % 25), moed: 'קיץ' });
    }
  }

  const norm = ctx.Config.normalizeRosterRows(roster);
  const stamp = Date.now();
  const cache = {
    masterRoster: { data: norm.rows, ignoredIds: norm.ignoredIds, fileName: 'roster.xlsx', uploadedAt: stamp },
    bagrutData: { data: ctx.Parser.normalize('bagrut', bagrut, BAGRUT_MAP).rows, fileName: 'bagrut.xlsx', uploadedAt: stamp },
    groupsData: { data: ctx.Parser.normalize('groups', groups, GROUP_MAP).rows, fileName: 'groups.xlsx', uploadedAt: stamp },
    sadinData: { data: ctx.Parser.normalize('grades', sadin, SADIN_MAP).rows, fileName: 'sadin.xlsx', uploadedAt: stamp }
  };
  ctx.Config._cache = cache;
  ctx.Config._ignoredCache = new Set();
  ctx.Config._write(ctx.Config.KEYS.masterRoster, cache.masterRoster);
  ctx.Config._invalidateRoster();
  ctx.Store.refresh();
  ctx.SignalEngine.invalidate();

  return ctx;
}

const mode = process.argv[2] || 'measure';
const ctx = createHarness();
const rosterList = ctx.Config.activeRoster ? ctx.Config.activeRoster() : (typeof ctx.Store.roster === 'function' ? ctx.Store.roster() : undefined);
const studentCount = ctx.Config._cache.masterRoster.data.length;

// Warm up JIT once (not counted)
const warm = ctx.TrackingView.buildBagrutPulseSummary(rosterList);
const serialized = JSON.stringify(warm);
const hash = crypto.createHash('sha256').update(serialized).digest('hex');

const times = [];
const heaps = [];
for (let i = 0; i < 5; i++) {
  if (global.gc) global.gc();
  const h0 = process.memoryUsage().heapUsed;
  const t0 = performance.now();
  ctx.TrackingView.buildBagrutPulseSummary(rosterList);
  const t1 = performance.now();
  const h1 = process.memoryUsage().heapUsed;
  times.push(t1 - t0);
  heaps.push((h1 - h0) / (1024 * 1024));
}

const median = arr => {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

const medMs = median(times);
const medMb = median(heaps);

if (mode === 'save') {
  fs.writeFileSync(baselinePath, serialized, 'utf8');
  console.log(`BASELINE saved | n=${studentCount} | subjects=${warm.activeCount}/${warm.doneCount} | median=${medMs.toFixed(1)}ms | heapDelta=${medMb.toFixed(2)}MB | runs=[${times.map(t => t.toFixed(1)).join(', ')}] | sha256=${hash.slice(0, 12)}`);
} else if (mode === 'compare') {
  const baselineStr = fs.readFileSync(baselinePath, 'utf8');
  const baselineObj = JSON.parse(baselineStr);
  const currentObj = JSON.parse(serialized);
  assert.deepStrictEqual(currentObj, baselineObj, 'Pulse output differs from baseline!');
  console.log(`AFTER MATCH (0 diffs) | n=${studentCount} | subjects=${warm.activeCount}/${warm.doneCount} | median=${medMs.toFixed(1)}ms | heapDelta=${medMb.toFixed(2)}MB | runs=[${times.map(t => t.toFixed(1)).join(', ')}] | sha256=${hash.slice(0, 12)}`);
} else {
  console.log(`MEASURE | n=${studentCount} | subjects=${warm.activeCount}/${warm.doneCount} | median=${medMs.toFixed(1)}ms | heapDelta=${medMb.toFixed(2)}MB | runs=[${times.map(t => t.toFixed(1)).join(', ')}] | sha256=${hash.slice(0, 12)}`);
}
