const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const plain = v => JSON.parse(JSON.stringify(v));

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
  const windowObj = {
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {},
    localStorage: {
      getItem: k => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: k => storage.delete(k)
    },
    CustomEvent: class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } }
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
    console,
    Math,
    Date,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    JSON,
    RegExp,
    Error,
    Promise,
    parseInt,
    parseFloat,
    isFinite,
    isNaN,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {},
    TextEncoder,
    TextDecoder,
    document: documentObj,
    navigator: { onLine: true },
    location: { href: 'http://localhost/', search: '', protocol: 'http:' },
    localStorage: windowObj.localStorage,
    CustomEvent: windowObj.CustomEvent,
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
  load('js/config.js');
  load('js/syncMerge.js');
  load('js/tracking.js');
  load('js/vault30.js');
  load('js/parser.js');
  load('js/bagrutFacts.js');
  load('js/bagrutPolicies.js');
  load('js/bagrutEngine.js');
  load('js/bagrutAdvisor.js');
  load('js/groupAnalyzer.js');
  load('js/signalEngine.js');
  load('js/storage.js');
  load('js/views/sadinView.js');
  load('js/views/groupsView.js');
  load('js/views/bagrutView.js');
  load('js/views/trackingView.js');
  load('js/views/overviewView.js');
  load('js/importQuarantine.js');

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
  const stu = (n, grade, homeroom) => ({ tz: T(n), firstName: `חניך${n}`, lastName: 'בדיקה', grade, homeroom, track: 'רגילה' });
  const BAGRUT_MAP = { tz: 'tz', subject: 'subject', questionnaireCode: 'code', finalGrade: 'final', examGrade: 'exam', submissionGrade: 'sub', moed: 'moed' };
  const GROUP_MAP = { tz: 'tz', grade: 'grade', classNum: 'cls', groupId: 'gid', isTeacher: 'teacher' };
  const SADIN_MAP = { tz: 'tz', event: 'ev', score: 'sc', group: 'grp', date: 'dt' };

  const seedWorld = ({ roster = [], groups = [], sadin = [], bagrut = [] } = {}) => {
    const norm = ctx.Config.normalizeRosterRows(roster);
    const stamp = Date.now();
    const cache = {};
    if (roster.length) cache.masterRoster = { data: norm.rows, ignoredIds: norm.ignoredIds, fileName: 'roster.xlsx', uploadedAt: stamp };
    const bagrutRows = bagrut.length ? ctx.Parser.normalize('bagrut', bagrut, BAGRUT_MAP).rows : [];
    const groupRows = groups.length ? ctx.Parser.normalize('groups', groups, GROUP_MAP).rows : [];
    const sadinRows = sadin.length ? ctx.Parser.normalize('grades', sadin, SADIN_MAP).rows : [];
    if (bagrutRows.length) cache.bagrutData = { data: bagrutRows, fileName: 'bagrut.xlsx', uploadedAt: stamp };
    if (groupRows.length) cache.groupsData = { data: groupRows, fileName: 'groups.xlsx', uploadedAt: stamp };
    if (sadinRows.length) cache.sadinData = { data: sadinRows, fileName: 'sadin.xlsx', uploadedAt: stamp };
    ctx.Config._cache = cache;
    ctx.Config._ignoredCache = new Set();
    if (cache.masterRoster) ctx.Config._write(ctx.Config.KEYS.masterRoster, cache.masterRoster);
    ctx.Config._invalidateRoster();
    ctx.Store.refresh();
    ctx.SignalEngine.invalidate();
  };

  return { ctx, T, stu, seedWorld, elements };
}

(async () => {
  // 1. Core subjects only with explicit expectedGrade === grade && !internal
  {
    const { ctx, T, stu, seedWorld } = createHarness();
    const gHist12 = 'היסטוריה יב1 דוד [1001]';
    const gPhys12 = 'פיזיקה 5 יח"ל יב1 שרה [1002]'; // major — must be excluded in stage 1
    const gHist11 = 'היסטוריה יא1 דוד [1003]'; // default expectedGrade for history is יב — must be excluded for יא
    const gMath11 = 'מתמטיקה 4 יח"ל יא1 רותי [1004]'; // default math 4 has 35471 expectedGrade: 'יא', internal: false
    const gLit12 = 'ספרות יב1 נועה [1005]';
    // Make literature have NO external expectedGrade in יב (only internal: true in יב, external missing expectedGrade)
    ctx.Config.withRulesForGrade('יב', () => {
      const lit = ctx.Config.rules().coreSubjects.find(s => s.id === 'literature');
      lit.components.forEach(c => {
        if (!c.internal) c.expectedGrade = ''; // missing expectedGrade must NOT be guessed
      });
    });

    const roster = [
      stu(1, 'יב', 'יב1'), stu(2, 'יב', 'יב1'), stu(3, 'יב', 'יב1'), stu(4, 'יב', 'יב1'),
      stu(11, 'יא', 'יא1'), stu(12, 'יא', 'יא1'), stu(13, 'יא', 'יא1')
    ];
    const groups = [
      ...[1, 2, 3, 4].flatMap(n => [
        { tz: T(n), grade: 'יב', cls: 'יב1', gid: gHist12 },
        { tz: T(n), grade: 'יב', cls: 'יב1', gid: gPhys12 },
        { tz: T(n), grade: 'יב', cls: 'יב1', gid: gLit12 }
      ]),
      ...[11, 12, 13].flatMap(n => [
        { tz: T(n), grade: 'יא', cls: 'יא1', gid: gHist11 },
        { tz: T(n), grade: 'יא', cls: 'יא1', gid: gMath11 }
      ])
    ];
    const sadin = [
      { tz: T(1), ev: 'מבחן (100)', sc: 59, grp: gHist12, dt: '01/10/2026' }, // low (<60)
      { tz: T(2), ev: 'מבחן (100)', sc: 60, grp: gHist12, dt: '01/10/2026' }, // mid (60-69)
      { tz: T(3), ev: 'מבחן (100)', sc: 70, grp: gHist12, dt: '01/10/2026' }, // high (70+)
      // T(4) has no current grade in history => noGrade
      { tz: T(1), ev: 'מבחן (100)', sc: 40, grp: gPhys12, dt: '01/10/2026' }, // major — ignored
      { tz: T(1), ev: 'מבחן (100)', sc: 40, grp: gLit12, dt: '01/10/2026' },  // no external expectedGrade — ignored
      { tz: T(11), ev: 'מבחן (100)', sc: 50, grp: gHist11, dt: '01/10/2026' }, // not expected in יא — ignored
      { tz: T(11), ev: 'מבחן (100)', sc: 55, grp: gMath11, dt: '01/10/2026' }, // low (<60)
      { tz: T(12), ev: 'מבחן (100)', sc: 69, grp: gMath11, dt: '01/10/2026' }, // mid (60-69)
      { tz: T(13), ev: 'מבחן (100)', sc: 85, grp: gMath11, dt: '01/10/2026' }  // high (70+)
    ];
    seedWorld({ roster, groups, sadin });

    const pulse = ctx.TrackingView.buildBagrutPulseSummary();
    assert.strictEqual(pulse.ready, true, 'Pulse is ready when groups and grades are loaded');
    const keys = pulse.activeSubjects.map(s => s.key).sort();
    assert.deepStrictEqual(plain(keys), ['יא::core:math', 'יב::core:history'],
      'Only core subjects with explicit expectedGrade === grade and internal === false are included');

    // Verify 1:1 parity with buildSubjectPrepModel thresholds (<60, 60-69, noGrade)
    const hist = pulse.activeSubjects.find(s => s.key === 'יב::core:history');
    const prepHist = ctx.TrackingView.buildSubjectPrepModel('יב',
      ctx.Store.traineeList().filter(t => t.gradeKey === 'יב'),
      { prepSubject: 'core:history', prepLevel: 'all', prepGroupId: 'all', prepFilters: [], prepFilter: 'all', prepShowCurrent: false, bagrutExpanded: [] });
    assert.strictEqual(hist.lowCount, prepHist.filterCounts.low, 'low count matches bagrutPrep 1:1');
    assert.strictEqual(hist.midCount, prepHist.filterCounts.mid, 'mid count matches bagrutPrep 1:1');
    assert.strictEqual(hist.noGradeCount, prepHist.filterCounts.noGrade, 'noGrade count matches bagrutPrep 1:1');
    assert.deepStrictEqual(plain(hist.lowSids), [T(1)], '59 is classified as low (<60)');
    assert.deepStrictEqual(plain(hist.midSids), [T(2)], '60 is classified as mid (60-69)');
    assert.deepStrictEqual(plain(hist.noGradeSids), [T(4)], 'Missing current grade is classified as noGrade');
    assert.deepStrictEqual(plain(hist.gapSids), [T(1), T(2), T(4)], '70+ is not in gap; missing 30% internal grade is NOT a gap');

    const math = pulse.activeSubjects.find(s => s.key === 'יא::core:math');
    assert.deepStrictEqual(plain(math.lowSids), [T(11)], '55 is classified as low (<60) matching bagrutPrep');
    assert.deepStrictEqual(plain(math.midSids), [T(12)], '69 is classified as mid (60-69)');
    assert.deepStrictEqual(plain(pulse.lowSids), [T(1), T(11)], 'Primary KPI lowSids union across active subjects');
    assert.deepStrictEqual(plain(pulse.uniqueGapSids), [T(1), T(2), T(4), T(11), T(12)], 'Unique gap union preserved');
    assert.ok(pulse.topSubjects.every(s => s.lowCount > 0), 'topSubjects only includes subjects with lowCount > 0');
  }

  // 1b. Subject with many noGrade and 0 below-60 must NOT affect KPI or enter topSubjects
  {
    const { ctx, T, stu, seedWorld } = createHarness();
    const gHist = 'היסטוריה יב1 דוד [1101]';
    const gCivNoGrade = 'אזרחות יב1 מירה [1102]';
    const roster = Array.from({ length: 10 }, (_, i) => stu(i + 1, 'יב', 'יב1'));
    const groups = [
      ...Array.from({ length: 4 }, (_, i) => ({ tz: T(i + 1), grade: 'יב', cls: 'יב1', gid: gHist })),
      ...Array.from({ length: 10 }, (_, i) => ({ tz: T(i + 1), grade: 'יב', cls: 'יב1', gid: gCivNoGrade }))
    ];
    const sadin = [
      { tz: T(1), ev: 'מבחן (100)', sc: 52, grp: gHist, dt: '01/10/2026' },
      { tz: T(2), ev: 'מבחן (100)', sc: 78, grp: gHist, dt: '01/10/2026' },
      { tz: T(3), ev: 'מבחן (100)', sc: 65, grp: gHist, dt: '01/10/2026' },
      { tz: T(4), ev: 'מבחן (100)', sc: 82, grp: gHist, dt: '01/10/2026' }
      // All 10 civics students have NO current grade
    ];
    seedWorld({ roster, groups, sadin });

    const pulse = ctx.TrackingView.buildBagrutPulseSummary();
    assert.deepStrictEqual(plain(pulse.lowSids), [T(1)], 'noGrade students must NOT raise lowSids KPI');
    assert.strictEqual(pulse.noGradeSids.length, 10, 'noGradeSids still tracks all 10 unreported students');
    assert.deepStrictEqual(plain(pulse.topSubjects.map(s => s.key)), ['יב::core:history'],
      'Subject with 10 noGrade and 0 lowCount must NOT enter topSubjects');
  }

  // 2. Auto-hide rules: min-3 floor, 30% threshold, Vault30 never closes, autoHidePct=0 shows all
  {
    const { ctx, T, stu, seedWorld } = createHarness();
    const gHistSmall = 'היסטוריה יב1 דוד [2001]'; // 4 students, 2 official (50% >= 30%, but 2 < 3 => MUST NOT close)
    const gCivLarge = 'אזרחות יב1 מירה [2002]';  // 10 students, 3 official (30% >= 30% and 3 >= 3 => MUST close)
    const gHebVault = 'עברית יב1 יעל [2003]';    // 10 students, 10 in Vault30 (internal 30% only) => MUST NOT close

    const roster = Array.from({ length: 10 }, (_, i) => stu(i + 1, 'יב', 'יב1'));
    const groups = [
      ...[1, 2, 3, 4].map(n => ({ tz: T(n), grade: 'יב', cls: 'יב1', gid: gHistSmall })),
      ...Array.from({ length: 10 }, (_, i) => ({ tz: T(i + 1), grade: 'יב', cls: 'יב1', gid: gCivLarge })),
      ...Array.from({ length: 10 }, (_, i) => ({ tz: T(i + 1), grade: 'יב', cls: 'יב1', gid: gHebVault }))
    ];
    const sadin = [
      ...[1, 2, 3, 4].map(n => ({ tz: T(n), ev: 'מבחן (100)', sc: 50, grp: gHistSmall, dt: '01/10/2026' })),
      ...Array.from({ length: 10 }, (_, i) => ({ tz: T(i + 1), ev: 'מבחן (100)', sc: 50, grp: gCivLarge, dt: '01/10/2026' })),
      ...Array.from({ length: 10 }, (_, i) => ({ tz: T(i + 1), ev: 'מבחן (100)', sc: 50, grp: gHebVault, dt: '01/10/2026' }))
    ];
    const bagrut = [
      // History external (22261): 2 of 4 = 50%, below min-3 floor
      { tz: T(1), code: '22261', final: 80 },
      { tz: T(2), code: '22261', final: 75 },
      // Civics external (34271): 3 of 10 = 30%, meets floor & threshold
      { tz: T(1), code: '34271', final: 82 },
      { tz: T(2), code: '34271', final: 70 },
      { tz: T(3), code: '34271', final: 65 },
      // Hebrew internal 30% (11283) in Mashov: internal 30% must NEVER close external exam
      ...Array.from({ length: 10 }, (_, i) => ({ tz: T(i + 1), code: '11283', final: 90 }))
    ];
    seedWorld({ roster, groups, sadin, bagrut });

    // Also activate Vault30 for Hebrew (30%) to verify Vault30 never closes an exam
    ctx.Vault30.isActive = () => true;
    ctx.Vault30.get = () => ({ score: 95, note: 'כספת 30%' });

    // When SHOW_PULSE_AUTO_HIDE is false (default), effective autoHidePct is 0 even if 30 is saved
    assert.strictEqual(ctx.Config.SHOW_PULSE_AUTO_HIDE, false, 'SHOW_PULSE_AUTO_HIDE defaults to false');
    assert.strictEqual(ctx.Config.defaults().readinessAutoHidePct, 0, 'Config.defaults().readinessAutoHidePct is 0');
    assert.strictEqual(ctx.Config.setReadinessAutoHidePct(30).ok, true, 'setReadinessAutoHidePct(30) succeeds');
    const pulseFlagOff = ctx.TrackingView.buildBagrutPulseSummary();
    assert.strictEqual(pulseFlagOff.autoHidePct, 0, 'Effective autoHidePct is 0 when SHOW_PULSE_AUTO_HIDE === false even with saved 30');
    assert.ok(pulseFlagOff.activeSubjects.some(s => s.key === 'יב::core:civics'),
      'Saved 30 must not auto-hide civics while SHOW_PULSE_AUTO_HIDE === false');
    assert.strictEqual(pulseFlagOff.doneCount, 0);

    // Explicit opts.autoHidePct tests the underlying auto-hide engine
    const pulse30 = ctx.TrackingView.buildBagrutPulseSummary(undefined, { autoHidePct: 30 });
    assert.ok(pulse30.activeSubjects.some(s => s.key === 'יב::core:history'),
      '2 out of 4 (50%) must NOT auto-close because officialCount < 3');
    assert.ok(pulse30.activeSubjects.some(s => s.key === 'יב::core:hebrew'),
      'Internal 30% / Vault30 must NEVER auto-close a subject');
    const civDone = pulse30.doneSubjects.find(s => s.key === 'יב::core:civics');
    assert.ok(civDone && civDone.doneReason === 'auto' && civDone.officialCount === 3 && civDone.officialPct === 30,
      '3 out of 10 (30%) auto-closes at explicit 30% threshold');

    // Setting autoHidePct = 0 disables auto-hide and shows civics as active again
    assert.strictEqual(ctx.Config.setReadinessAutoHidePct(0).ok, true, 'setReadinessAutoHidePct(0) succeeds');
    const pulse0 = ctx.TrackingView.buildBagrutPulseSummary(undefined, { autoHidePct: 0 });
    assert.strictEqual(pulse0.autoHidePct, 0);
    assert.ok(pulse0.activeSubjects.some(s => s.key === 'יב::core:civics'),
      'autoHidePct = 0 shows all non-manually-done subjects');
    assert.strictEqual(pulse0.doneCount, 0);
  }

  // 3. Manual toggleReadinessDone + SyncMerge merge + resetForNewYear clearing/preservation
  {
    const { ctx } = createHarness();
    assert.strictEqual(ctx.Config.isReadinessDone('יא', 'core:history'), false);
    assert.strictEqual(ctx.Config.toggleReadinessDone('יא', 'core:history').ok, true);
    assert.strictEqual(ctx.Config.isReadinessDone('יא', 'core:history'), true);
    assert.strictEqual(ctx.Config.setReadinessAutoHidePct(50).ok, true);
    assert.strictEqual(ctx.Config.readinessAutoHidePct(), 50);

    // SyncMerge merges readinessDoneSubjects per-key without conflict
    const base = { app: 'schoolDashboard', readinessDoneSubjects: {}, readinessAutoHidePct: 30 };
    const local = { app: 'schoolDashboard', readinessDoneSubjects: { 'יא::core:history': true }, readinessAutoHidePct: 50 };
    const remote = { app: 'schoolDashboard', readinessDoneSubjects: { 'יב::core:civics': true }, readinessAutoHidePct: 30 };
    const merged = ctx.SyncMerge.mergeMain(base, local, remote);
    assert.strictEqual(merged.X.length, 0, 'Different keys in readinessDoneSubjects merge cleanly without conflict');
    assert.deepStrictEqual(plain(merged.merged.readinessDoneSubjects), {
      'יא::core:history': true,
      'יב::core:civics': true
    });
    assert.strictEqual(merged.merged.readinessAutoHidePct, 50, 'Scalar readinessAutoHidePct merges cleanly');

    // resetForNewYear clears readinessDoneSubjects and preserves readinessAutoHidePct
    let writtenMain = null;
    const fakeDoc = (data = {}) => ({
      exists: true,
      data: () => data,
      ref: {}
    });
    const fakeCol = () => ({
      get: async () => ({ docs: [] }),
      doc: () => ({
        get: async () => fakeDoc({ rev: 1 }),
        delete: async () => {}
      })
    });
    ctx.CloudSync._firebase = {
      db: { collection: fakeCol, batch: () => ({ delete() {}, commit: async () => {} }) },
      serverTimestamp: () => ({ toMillis: () => Date.now() })
    };
    ctx.CloudSync.configured = () => true;
    ctx.CloudSync.isAdmin = () => true;
    ctx.CloudSync.identity = () => ({ email: 'admin@school.test' });
    ctx.CloudSync._transport = {
      overrides: {},
      rosterData: null,
      writeStream: async (payload, rev, email, isTracking) => {
        if (!isTracking) writtenMain = payload;
        return { rev: rev + 1, updatedAt: Date.now() };
      }
    };
    ctx.CloudSync._engine = {
      main: { rev: 1, base: null, dirty: false },
      tracking: { rev: 1, base: null, dirty: false }
    };
    ctx.CloudSync._persistDirty = () => {};
    ctx.CloudSync._setMeta = () => {};
    ctx.CloudSync.recordSyncLog = async () => {};
    ctx.CloudSync.emitStatus = () => {};
    ctx.CloudSync._enqueue = fn => fn();

    await ctx.CloudSync.resetForNewYear();
    assert.deepStrictEqual(plain(writtenMain.readinessDoneSubjects), {}, 'resetForNewYear clears readinessDoneSubjects in cloud state');
    assert.strictEqual(writtenMain.readinessAutoHidePct, 50, 'resetForNewYear preserves readinessAutoHidePct in cloud state');
    assert.deepStrictEqual(plain(ctx.Config.data.readinessDoneSubjects), {}, 'resetForNewYear clears local readinessDoneSubjects');
    assert.strictEqual(ctx.Config.readinessAutoHidePct(), 50, 'resetForNewYear preserves local readinessAutoHidePct');
  }

  // 4. Overview always renders full school even when app.state.filters has grade/cls from another screen
  {
    const { ctx, T, stu, seedWorld, elements } = createHarness();
    const gHist12 = 'היסטוריה יב1 דוד [3001]';
    const gMath11 = 'מתמטיקה 4 יח"ל יא1 רותי [3002]';
    seedWorld({
      roster: [stu(1, 'יב', 'יב1'), stu(2, 'יב', 'יב2'), stu(3, 'יא', 'יא1'), stu(4, 'י', 'י1')],
      groups: [
        { tz: T(1), grade: 'יב', cls: 'יב1', gid: gHist12 },
        { tz: T(3), grade: 'יא', cls: 'יא1', gid: gMath11 }
      ],
      sadin: [
        { tz: T(1), ev: 'מבחן (100)', sc: 45, grp: gHist12, dt: '01/10/2026' },
        { tz: T(3), ev: 'מבחן (100)', sc: 52, grp: gMath11, dt: '01/10/2026' }
      ]
    });
    const app = {
      state: {
        tab: 'overview',
        filters: { grade: 'יא', cls: 'יא1', track: 'all', q: '' },
        sim: { fullMode: true, useCurrent: false, ignoreInternals: false },
        showRoutineDuplicates: false
      },
      sortTrainees: list => list.slice().sort((a, b) => a.tz.localeCompare(b.tz)),
      getEval: tz => ctx.BagrutEngine.evaluate(tz, { fullMode: true, useCurrent: false, ignoreInternals: false }),
      trackOf: t => ctx.Config.trackFor(t.tz, t.track, t.classKey),
      placementAnomaliesModel: list => ctx.GroupAnalyzer.placementAnomalies(list),
      sadinSummary: sheet => ctx.SadinView.sadinSummary(sheet),
      filterByChip: () => [],
      tierBased: ev => ev.rank >= 12 || ev.manual,
      noRoster() {}
    };
    app.overviewList = (...args) => ctx.OverviewView.overviewList.call(app, ...args);
    app.attentionModel = (...args) => ctx.OverviewView.attentionModel.call(app, ...args);
    app.bagrutBenchmark = (...args) => ctx.OverviewView.bagrutBenchmark.call(app, ...args);
    app.overviewModel = (...args) => ctx.OverviewView.overviewModel.call(app, ...args);
    app.overviewParityModel = (...args) => ctx.OverviewView.overviewParityModel.call(app, ...args);
    app.renderOverviewPanel = (...args) => ctx.OverviewView.renderOverviewPanel.call(app, ...args);

    const m = app.overviewModel();
    assert.strictEqual(m.list.length, 4, 'Overview model includes all 4 students across י, יא, יב despite filters.grade=יא, filters.cls=יא1');
    assert.deepStrictEqual([app.state.filters.grade, app.state.filters.cls], ['יא', 'יא1'], 'Overview does not mutate or clear filters');

    app.renderOverviewPanel();
    const html = elements.get('overview-body').innerHTML;
    assert.ok(html.includes('דופק מקצועות בגרות'), 'Overview renders new Bagrut pulse card');
    assert.ok(html.includes('data-go="bagrutPrep"'), 'Bagrut pulse card links directly to bagrutPrep');
    assert.ok(html.includes('כלל בית הספר'), 'Overview header shows school-wide scope');
    assert.ok(!html.includes('זכאות לבגרות'), 'Old grade-12 eligibility card is replaced');

    const audit = ctx.ImportQuarantine.auditConsistency(app);
    assert.ok(!audit.issues.some(i => i.code === 'bagrut-pulse-parity' || i.code === 'audit-error'),
      'auditConsistency confirms exact bagrut-pulse-parity: ' + JSON.stringify(audit.issues));
  }

  console.log('overview-bagrut-pulse.test.cjs: ALL PASSED');
})().catch(err => {
  console.error(err);
  process.exit(1);
});
