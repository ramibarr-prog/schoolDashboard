const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');

function makeElement(id = '') {
  return {
    id,
    innerHTML: '',
    textContent: '',
    dataset: {},
    classList: {
      _set: new Set(),
      add(...cls) { cls.forEach(c => this._set.add(c)); },
      remove(...cls) { cls.forEach(c => this._set.delete(c)); },
      toggle(c, on) { if (on === undefined) { if (this._set.has(c)) this._set.delete(c); else this._set.add(c); } else if (on) this._set.add(c); else this._set.delete(c); },
      contains(c) { return this._set.has(c); }
    },
    style: {},
    querySelector(sel) { return sel === '.ga-table-scroll' ? { scrollTop: 0, scrollLeft: 0 } : null; },
    querySelectorAll() { return []; },
    addEventListener() {},
    setAttribute() {},
    remove() {},
    focus() {},
    closest() { return null; }
  };
}

const elements = new Map([
  ['overview-body', makeElement('overview-body')],
  ['panel-overview', makeElement('panel-overview')],
  ['weakness-styles', makeElement('weakness-styles')],
  ['groups-kpis', makeElement('groups-kpis')],
  ['groups-mode-extra', makeElement('groups-mode-extra')],
  ['groups-table', makeElement('groups-table')],
  ['panel-groups', makeElement('panel-groups')],
  ['groups-mode', makeElement('groups-mode')]
]);

const fixtureTrainees = [
  { tz: '101', name: 'אלון כהן', gradeKey: 'יב', classKey: 'יב1' },
  { tz: '102', name: 'נועה לוי', gradeKey: 'יב', classKey: 'יב1' },
  { tz: '103', name: 'יעל מזרחי', gradeKey: 'יב', classKey: 'יב1' },
  { tz: '104', name: 'דני אברהם', gradeKey: 'יב', classKey: 'יב1' }
];

const fixtureAnomalies = [
  { tz: '101', t: fixtureTrainees[0], category: 'missing', kind: 'none', kindLabel: 'חוסר', subject: 'מתמטיקה', groups: [], sadinGroups: [], isRoutineDuplicate: false },
  { tz: '101', t: fixtureTrainees[0], category: 'duplicate', kind: 'dup', kindLabel: 'כפילות', subject: 'אנגלית', groups: [{ groupId: 'G3', teacher: 'מורה' }, { groupId: 'G4', teacher: 'מורה' }], sadinGroups: [], isRoutineDuplicate: false },
  { tz: '102', t: fixtureTrainees[1], category: 'missing_major', kind: 'nomajor', kindLabel: 'ללא מגמה', subject: 'מגמה', groups: [], sadinGroups: [], isRoutineDuplicate: false },
  { tz: '103', t: fixtureTrainees[2], category: 'duplicate', kind: 'dup', kindLabel: 'כפילות', subject: 'אנגלית', groups: [{ groupId: 'G1', teacher: 'מורה' }, { groupId: 'G2', teacher: 'מורה' }], sadinGroups: [], isRoutineDuplicate: false },
  { tz: '103', t: fixtureTrainees[2], category: 'duplicate', kind: 'dup', kindLabel: 'כפילות', subject: 'מגדר', groups: [{ groupId: 'M1', teacher: 'מורה' }, { groupId: 'M2', teacher: 'מורה' }], sadinGroups: [], isRoutineDuplicate: true },
  { tz: '104', t: fixtureTrainees[3], category: 'duplicate', kind: 'dup', kindLabel: 'כפילות', subject: 'מפגש בוקר', groups: [{ groupId: 'B1', teacher: 'מורה' }, { groupId: 'B2', teacher: 'מורה' }], sadinGroups: [], isRoutineDuplicate: true },
  { tz: '104', t: fixtureTrainees[3], category: 'suspect', kind: 'outlier', kindLabel: 'בודד מכיתתו', subject: 'ספרות', groups: [{ groupId: 'S1', teacher: 'מורה' }], sadinGroups: [], isRoutineDuplicate: false }
];

const store = {
  loaded: { groups: true, grades: true, bagrut: false },
  trainees: new Map(fixtureTrainees.map(t => [t.tz, t])),
  groups: new Map(),
  unknown: {},
  hasData: () => true,
  traineeList: () => fixtureTrainees.slice(),
  groupsOf: () => []
};

const ctx = {
  console,
  Math,
  Date,
  Map,
  Set,
  JSON,
  Array,
  Object,
  String,
  Number,
  Boolean,
  RegExp,
  Promise,
  addEventListener() {},
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  document: {
    getElementById: id => elements.get(id) || null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: tag => makeElement(tag),
    addEventListener() {},
    head: { appendChild() {} },
    body: { offsetWidth: 0 }
  },
  Util: {
    esc: s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])),
    gl: g => g === 'יב' ? 'י״ב' : g,
    ord: g => g === 'יב' ? 12 : 11,
    fmt: n => String(n),
    GRADE_KEYS: ['י', 'יא', 'יב']
  },
  natural: (a, b) => String(a || '').localeCompare(String(b || ''), 'he'),
  Store: store,
  Config: {
    data: { dismissedGroupAnomalies: {} },
    classLabel: c => c,
    withRulesForGrade: (_g, fn) => fn(),
    rules: () => ({ coreSubjects: [], majors: [], questionnaires: {} })
  },
  GroupAnalyzer: {
    MAJOR_KEY: '__major__',
    ANOMALY_LABEL: { none: 'חוסר', nomajor: 'ללא מגמה', dup: 'כפילות', outlier: 'בודד מכיתתו' },
    placementAnomalies: list => {
      const allowed = new Set(list.map(t => t.tz));
      return { rows: fixtureAnomalies.filter(r => allowed.has(r.tz)), outside: { unmatched: 0, unmatchedList: [] } };
    },
    anomalyKey: r => `${r.tz}|${r.category}|${r.subject}|${r.kind}`,
    sadinSheet: () => [],
    riskSubjects: () => [],
    blockingSubjects: () => [],
    anomalyTargets: () => ({ home: null, candidates: [] })
  },
  SignalEngine: {
    prerequisitesFor: () => ({ hasGroups: true, hasBagrut: false, hasSadin: true }),
    computeAll: () => ({ byTz: new Map(fixtureTrainees.map(t => [t.tz, { pedagogical: [], dataQuality: [], ev: { manualReview: { foreignCodes: [] } } }])) })
  },
  BagrutAdvisor: {
    summarize: () => ({ counted: 0 }),
    summarizePace: () => ({ counted: 0 })
  },
  SadinView: {
    overviewWeaknessModel: () => ({ edgeStudents: [], disconnectedStudents: [], homerooms: [], rules: { gradeThreshold: 55, minFailingSubjects: 3 } }),
    riskRuleCaption: () => '<bdi dir="ltr">3+</bdi> מקצועות מתחת ל־55'
  },
  BagrutView: {
    eligibilitySummary: () => ({ known: [], eligibleCount: 0, totalCount: 0, eligible: () => false })
  },
  GroupTransfers: {
    watchOpenRequests: () => () => {},
    sid: tz => tz,
    findOpenRequestFor: () => null,
    extractGroupNumber: g => g.groupId,
    summarizeGroupComposition: () => null,
    formatGroupCompositionLabel: g => g.groupId
  },
  UI: { signalBadge: (_k, label) => label }
};
ctx.window = ctx;

vm.runInNewContext(fs.readFileSync(path.join(root, 'js/views/groupsView.js'), 'utf8'), ctx, { filename: 'groupsView.js' });
vm.runInNewContext(fs.readFileSync(path.join(root, 'js/views/overviewView.js'), 'utf8'), ctx, { filename: 'overviewView.js' });

function makeApp(showRoutineDuplicates = false, anomalyCategoryFilter = 'missing') {
  return {
    state: {
      filters: { grade: 'all', cls: 'all', track: 'all', q: '' },
      sim: { fullMode: false, useCurrent: false, ignoreInternals: false },
      groups: { anomSort: '', anomDir: 1 },
      showRoutineDuplicates,
      anomalyCategoryFilter,
      anomalySubject: 'all',
      overviewAllAnomalies: false
    },
    dirty: new Set(),
    toast() {},
    filtered: () => fixtureTrainees.slice(),
    sortTrainees: list => list.slice(),
    getEval: () => ({ rank: 12, manual: false, atRisk: false, blockers: [], manualReview: { required: false, foreignCodes: [] } }),
    sadinSummary: () => ({ avg: null, cleanCount: 0 }),
    overrideBadge: () => '',
    renderTab() {},
    noRoster() {},
    ...ctx.GroupsView,
    ...ctx.OverviewView
  };
}

// 1. Overview always excludes routine duplicates even when groupsView has showRoutineDuplicates = true
const appDefault = makeApp(false);
const appRoutineOn = makeApp(true);

const mDefault = appDefault.overviewModel();
const mRoutineOn = appRoutineOn.overviewModel();
const pDefault = appDefault.overviewParityModel(mDefault);
const pRoutineOn = appRoutineOn.overviewParityModel(mRoutineOn);

assert.strictEqual(pDefault.confirmedCount, 4, 'Default overview anomaly count keeps missing + missing_major + non-routine duplicate rows');
assert.strictEqual(pRoutineOn.confirmedCount, 4, 'Overview anomaly count stays at 4 even when groupsView showRoutineDuplicates is true');
assert.strictEqual(mDefault.missingStudents, 1, 'overviewModel exposes missingStudents');
assert.strictEqual(mDefault.noMajorStudents, 1, 'overviewModel exposes noMajorStudents');
assert.strictEqual(mDefault.dupStudents, 2, 'overviewModel exposes dupStudents excluding routine duplicates');
assert.strictEqual(mDefault.uniqueStudents, 3, 'overviewModel uniqueStudents unions categories without double-counting trainee 101');
assert.strictEqual(pRoutineOn.missingStudents, 1, 'parity missingStudents matches big KPI');
assert.strictEqual(pRoutineOn.noMajorStudents, 1, 'parity noMajorStudents matches big KPI');
assert.strictEqual(pRoutineOn.dupStudents, 2, 'parity dupStudents excludes routine duplicates (מגדר, מפגש בוקר)');
assert.strictEqual(pRoutineOn.uniqueStudents, 3, 'parity uniqueStudents counts trainee 101 only once');
assert.strictEqual(
  pRoutineOn.confirmedCategories.find(c => c.category === 'duplicate').count,
  2,
  'Original anomaly count field on duplicate category is preserved'
);
assert.deepStrictEqual(Array.from(pRoutineOn.suspectTzs), ['104'], 'Suspect trainee is tracked separately');

appRoutineOn.renderOverviewPanel();
const ovHtml = elements.get('overview-body').innerHTML;
assert.ok(ovHtml.includes('3 חניכים'), 'Overview headline shows uniqueStudents in חניכים');
assert.ok(ovHtml.includes('<bdi dir="ltr">3+</bdi> מקצועות מתחת ל־55'),
  'The care card subtitle marks the fixed 3+ threshold in LTR');
assert.ok(ovHtml.includes('4 חריגות שיבוץ פעילות'), 'Overview subtitle shows confirmed anomaly count');
assert.ok(ovHtml.includes('היעדר ליבה <strong>1</strong>'), 'Missing core pill displays missingStudents');
assert.ok(ovHtml.includes('ללא מגמה <strong>1</strong>'), 'No major pill displays noMajorStudents');
assert.ok(ovHtml.includes('כפילות <strong>2</strong>'), 'Duplicate pill displays dupStudents');
assert.ok(!ovHtml.includes('מגדר'), 'Routine subject מגדר must not appear in overview hotspots');
assert.ok(!ovHtml.includes('מפגש בוקר'), 'Routine subject מפגש בוקר must not appear in overview hotspots');
assert.ok(ovHtml.includes('לבדיקה: <strong>חניך אחד</strong> (חשד לשיבוץ שגוי)'), 'Suspect row uses exact wording without leading +');
assert.ok(!ovHtml.includes('<span>+ '), 'Suspect row must not show misleading + prefix');
assert.ok(!ovHtml.includes('חשד לאי־התאמה'), 'Old wording חשד לאי־התאמה is removed');
assert.ok(ovHtml.includes('<strong class="ov-pill-badge">2 חניכים</strong>'), 'Hotspot badge shows unique students for אנגלית');
assert.ok(ovHtml.includes('title="2 חניכים • 2 חריגות"'), 'Hotspot title includes students and anomalies counts');

// 2. GroupsView suspect tab labels findings as לבדיקה and never as חריגות
const groupsApp = makeApp(false, 'suspect');
const am = groupsApp.placementAnomaliesModel(fixtureTrainees);
groupsApp.renderAnomalyWorkspace(am);
const kpisHtml = elements.get('groups-kpis').innerHTML;
const tableHtml = elements.get('groups-table').innerHTML;

const suspectCardMatch = kpisHtml.match(/data-cat="suspect"[\s\S]*?<\/button>/);
assert.ok(suspectCardMatch, 'Suspect card is rendered');
assert.ok(suspectCardMatch[0].includes('1 לבדיקה'), 'Suspect card shows "1 לבדיקה"');
assert.ok(!suspectCardMatch[0].includes('חריגות'), 'Suspect card does not contain the word "חריגות"');

assert.ok(tableHtml.includes('<span>1 לבדיקה</span>'), 'Suspect table row badge shows "1 לבדיקה"');
assert.ok(!tableHtml.includes("מס' חריגות"), 'Suspect table header does not say "מס\' חריגות"');
assert.ok(tableHtml.includes('לבדיקה'), 'Suspect table header says "לבדיקה"');

// 3. Regression: app.js delegates explicitly to OverviewView without mixing in defaultAnomaliesModel
const detachedApp = makeApp(true);
delete detachedApp.defaultAnomaliesModel;
detachedApp.overviewList = (...args) => ctx.OverviewView.overviewList.call(detachedApp, ...args);
detachedApp.attentionModel = (...args) => ctx.OverviewView.attentionModel.call(detachedApp, ...args);
detachedApp.bagrutBenchmark = (...args) => ctx.OverviewView.bagrutBenchmark.call(detachedApp, ...args);
detachedApp.overviewModel = (...args) => ctx.OverviewView.overviewModel.call(detachedApp, ...args);
detachedApp.overviewParityModel = (...args) => ctx.OverviewView.overviewParityModel.call(detachedApp, ...args);
detachedApp.renderOverviewPanel = (...args) => ctx.OverviewView.renderOverviewPanel.call(detachedApp, ...args);

const detachedModel = detachedApp.overviewModel();
const detachedParity = detachedApp.overviewParityModel(detachedModel);
assert.strictEqual(detachedParity.confirmedCount, 4, 'Detached App.overviewModel preserves confirmedCount');
assert.strictEqual(detachedParity.uniqueStudents, 3, 'Detached App.overviewModel computes uniqueStudents without this helpers');
assert.strictEqual(detachedParity.missingStudents, 1, 'Detached App.overviewModel computes missingStudents');
assert.strictEqual(detachedParity.noMajorStudents, 1, 'Detached App.overviewModel computes noMajorStudents');
assert.strictEqual(detachedParity.dupStudents, 2, 'Detached App.overviewModel computes dupStudents');
detachedApp.renderOverviewPanel();
const detachedHtml = elements.get('overview-body').innerHTML;
assert.ok(detachedHtml.includes('3 חניכים'), 'Detached App.renderOverviewPanel renders uniqueStudents headline');
assert.ok(detachedHtml.includes('<bdi dir="ltr">3+</bdi> מקצועות מתחת ל־55'),
  'Detached App.renderOverviewPanel keeps the fixed 3+ threshold subtitle');
assert.ok(detachedHtml.includes('4 חריגות שיבוץ פעילות'), 'Detached App.renderOverviewPanel renders anomaly subtitle');
assert.ok(detachedHtml.includes('<strong class="ov-pill-badge">2 חניכים</strong>'), 'Detached App.renderOverviewPanel renders hotspot student count');
assert.ok(detachedHtml.includes('לבדיקה: <strong>חניך אחד</strong> (חשד לשיבוץ שגוי)'), 'Detached App.renderOverviewPanel renders suspect row without +');

console.log('overview-groups-parity.test.cjs: ALL PASSED');
