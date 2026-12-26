const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { performance } = require('perf_hooks');

const root = path.resolve(__dirname, '..');
const SIZES = [300, 750, 1500];
const SNAPSHOT_LIMIT_BYTES = 7000000; // js/storage.js:349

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

function createHarness(n) {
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

  const T = i => String(900000000 + i);
  const BAGRUT_MAP = { tz: 'tz', subject: 'subject', questionnaireCode: 'code', finalGrade: 'final', examGrade: 'exam', submissionGrade: 'sub', moed: 'moed' };
  const GROUP_MAP = { tz: 'tz', grade: 'grade', classNum: 'cls', groupId: 'gid', isTeacher: 'teacher' };
  const SADIN_MAP = { tz: 'tz', event: 'ev', score: 'sc', group: 'grp', date: 'dt' };

  const grades = ['יב', 'יא', 'י'];
  const classesPerGrade = Math.max(5, Math.round(n / 100)); // ~33 students per class
  const roster = [];
  const groups = [];
  const sadin = [];
  const bagrut = [];

  for (let i = 1; i <= n; i++) {
    const grade = grades[(i - 1) % grades.length];
    const clsNum = ((i - 1) % classesPerGrade) + 1;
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
      `מתמטיקה ${mathLv} יח"ל ${homeroom} רותי [60${clsNum}${mathLv}]`,
      `אנגלית ${engLv} יח"ל ${homeroom} דנה [70${clsNum}${engLv}]`,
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

function median(arr) {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function measure(fn) {
  fn(); // 1 warmup
  const runs = [];
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    fn();
    runs.push(performance.now() - t0);
  }
  return median(runs);
}

function makeAppCtx(ctx) {
  const appCtx = {
    state: { showRoutineDuplicates: false },
    sortTrainees(list) {
      return [...list].sort((a, b) =>
        ctx.Util.ord(a.gradeKey) - ctx.Util.ord(b.gradeKey) ||
        ctx.natural(a.classKey, b.classKey) ||
        String(a.name || '').localeCompare(String(b.name || ''), 'he')
      );
    },
    overviewList() { return ctx.OverviewView.overviewList.call(appCtx); },
    placementAnomaliesModel(list) { return ctx.GroupsView.placementAnomaliesModel.call(appCtx, list); },
    sadinSummary(sheet) { return ctx.SadinView.sadinSummary.call(appCtx, sheet); }
  };
  return appCtx;
}

const modules = [
  { name: 'sadinSheet (uncached)', run: (ctx, list) => { ctx.Store.version++; return ctx.GroupAnalyzer.sadinSheet(list, {}); } },
  { name: 'SadinView.trackingRows', run: (ctx, list) => { ctx.Store.version++; return ctx.SadinView.trackingRows(list); } },
  { name: 'explorerModel', run: ctx => ctx.GroupAnalyzer.explorerModel() },
  { name: 'overviewModel (uncached)', run: (ctx, list, appCtx) => { ctx.Store.version++; return ctx.OverviewView.overviewModel.call(appCtx); } },
  { name: 'buildBagrutPulseSummary', run: (ctx, list) => ctx.TrackingView.buildBagrutPulseSummary(list) },
  { name: 'BagrutFacts.trackingSnapshot', run: (ctx, list) => ctx.BagrutFacts.trackingBagrutSnapshot('all', list) },
  { name: 'GroupAnalyzer.placementAnomalies', run: (ctx, list) => ctx.GroupAnalyzer.placementAnomalies(list) },
  {
    name: 'natural() sort (n items)',
    run: (ctx, list) => {
      const items = list.map(t => `${t.classKey} ${t.name}`);
      items.sort((a, b) => ctx.natural(a, b));
      return items.length;
    }
  }
];

const results = new Map(modules.map(m => [m.name, {}]));
const snapshotSizes = [];

for (const n of SIZES) {
  const ctx = createHarness(n);
  const rosterList = ctx.Store.traineeList();
  const appCtx = makeAppCtx(ctx);

  for (const mod of modules) {
    try {
      const ms = measure(() => mod.run(ctx, rosterList, appCtx));
      results.get(mod.name)[n] = ms;
    } catch (err) {
      results.get(mod.name)[n] = `ERR:${err.message.slice(0, 24)}`;
    }
  }

  const stateSnapshot = ctx.CloudSync.buildState();
  const bytes = Buffer.byteLength(JSON.stringify(stateSnapshot), 'utf8');
  const mb = bytes / 1000000;
  const pct = (bytes / SNAPSHOT_LIMIT_BYTES) * 100;
  snapshotSizes.push({ n, bytes, mb, pct });
}

console.log('מודול | 300 (ms) | 750 (ms) | 1500 (ms) | יחס 1500/750 | סטטוס');
console.log('---|---:|---:|---:|---:|---');
for (const mod of modules) {
  const r = results.get(mod.name);
  const t300 = typeof r[300] === 'number' ? r[300].toFixed(1) : r[300];
  const t750 = typeof r[750] === 'number' ? r[750].toFixed(1) : r[750];
  const t1500 = typeof r[1500] === 'number' ? r[1500].toFixed(1) : r[1500];
  let ratioStr = '—';
  let status = 'ERR';
  if (typeof r[750] === 'number' && typeof r[1500] === 'number' && r[750] > 0) {
    const ratio = r[1500] / r[750];
    ratioStr = `${ratio.toFixed(2)}x`;
    status = ratio > 2.5 ? '⚠️ >O(N)' : '✅ O(N)';
  }
  console.log(`${mod.name} | ${t300} | ${t750} | ${t1500} | ${ratioStr} | ${status}`);
}

console.log('');
console.log('חניכים | Snapshot (MB) | אחוז מתקרת 7MB');
console.log('---:|---:|---:');
for (const s of snapshotSizes) {
  console.log(`${s.n} | ${s.mb.toFixed(2)} MB | ${s.pct.toFixed(1)}%`);
}
