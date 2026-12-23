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

const elements = new Map([
  ['panel-sadin', makeElement('panel-sadin')],
  ['weakStickyHeader', makeElement('weakStickyHeader')],
  ['careLensTabs', makeElement('careLensTabs')],
  ['sadin-mode', makeElement('sadin-mode')],
  ['sadin-summary', makeElement('sadin-summary')],
  ['sadin-table', makeElement('sadin-table')],
  ['sadinSubjectSelect', makeElement('sadinSubjectSelect')],
  ['sadinTeacherSelect', makeElement('sadinTeacherSelect')],
  ['sadinFilterSelect', makeElement('sadinFilterSelect')],
  ['weak-questionnaires', makeElement('weak-questionnaires')],
  ['weakness-styles', makeElement('weakness-styles')],
  ['overview-body', makeElement('overview-body')],
  ['panel-overview', makeElement('panel-overview')]
]);
const careHeaderStatus = makeElement('care-header-status');
const careHeader = { querySelector: selector => selector === '.care-header-status' ? careHeaderStatus : null };

const trainees = [
  { tz: '101', name: 'חניך שתי חזיתות', gradeKey: 'יב', classKey: 'יב1' },
  { tz: '102', name: 'חניך שני מבחנים באותו מקצוע', gradeKey: 'יב', classKey: 'יב1' },
  { tz: '103', name: 'חניך גבולי 54.5', gradeKey: 'יב', classKey: 'יב2' },
  { tz: '104', name: 'חניך עובר 55 וממוצע 60', gradeKey: 'יב', classKey: 'יב2' },
  { tz: '105', name: 'חניך שלוש חזיתות', gradeKey: 'יב', classKey: 'יב2' },
  { tz: '106', name: 'חניך ללא ציונים', gradeKey: 'יב', classKey: 'יב1' },
  { tz: '107', name: 'חניך אפסים בלבד', gradeKey: 'יב', classKey: 'יב2' }
];

const ev = (score, groupId, teacher, eventName, weight = 50) => ({
  score,
  weight,
  groupId,
  teacher,
  eventName,
  key: JSON.stringify([groupId, teacher, eventName, weight])
});

const mkSubject = (name, tz, events, missedList = []) => {
  const scored = events.filter(e => e && e.score != null && Number.isFinite(Number(e.score)) && Number(e.score) !== 0);
  const useWeights = scored.some(e => e.weight > 0);
  let sum = 0, weight = 0;
  scored.forEach(e => {
    const w = useWeights ? e.weight : 1;
    if (!(w > 0)) return;
    sum += Number(e.score) * w; weight += w;
  });
  const avg = weight ? sum / weight : null;
  const missed = new Map();
  events.filter(e => e.score === 0).forEach(e => missed.set(e.key, { ...e, kind: 'zero' }));
  missedList.forEach(m => missed.set(m.key, m));
  const entries = [{ groupId: events[0]?.groupId || '', subject: name, displaySubject: name, teacher: events[0]?.teacher || '', events, avg }];
  return [name, { name, tz, gradeKey: 'יב', entries, events, missed, avg }];
};

const groups = new Map([
  ['G1', { groupId: 'G1', inFile: true, subject: 'מתמטיקה', teacher: 'דוד', members: new Set(['101', '102', '103', '104', '105', '107']) }],
  ['G2', { groupId: 'G2', inFile: true, subject: 'אנגלית', teacher: 'מיכל', members: new Set(['101', '103', '104', '105']) }],
  ['G3', { groupId: 'G3', inFile: true, subject: 'היסטוריה', teacher: 'רונית', members: new Set(['105']) }]
]);

const sheetByTz = new Map([
  // 101: Math [40, 60] => avg 50 (<55); English [40, 40] => avg 40 (<55). 2 failing subjects, 2 teachers.
  ['101', {
    t: trainees[0],
    subjects: new Map([
      mkSubject('מתמטיקה', '101', [ev(40, 'G1', 'דוד', 'מבחן 1'), ev(60, 'G1', 'דוד', 'מבחן 2')]),
      mkSubject('אנגלית', '101', [ev(40, 'G2', 'מיכל', 'מבחן 1'), ev(40, 'G2', 'מיכל', 'מבחן 2')])
    ])
  }],
  // 102: Math [30, 40] => 2 failing exams in SAME subject => 1 failing subject (NOT 2!)
  ['102', {
    t: trainees[1],
    subjects: new Map([
      mkSubject('מתמטיקה', '102', [ev(30, 'G1', 'דוד', 'מבחן 1'), ev(40, 'G1', 'דוד', 'מבחן 2')])
    ])
  }],
  // 103: Math [54, 55] => avg 54.5 (<55 => fail); English [54, 55] => avg 54.5 (<55 => fail) => 2 failing subjects
  ['103', {
    t: trainees[2],
    subjects: new Map([
      mkSubject('מתמטיקה', '103', [ev(54, 'G1', 'דוד', 'מבחן 1'), ev(55, 'G1', 'דוד', 'מבחן 2')]),
      mkSubject('אנגלית', '103', [ev(54, 'G2', 'מיכל', 'מבחן 1'), ev(55, 'G2', 'מיכל', 'מבחן 2')])
    ])
  }],
  // 104: Math [40, 80] => avg 60 (>=55 pass); English [55] => avg 55 (>=55 pass) => 0 failing subjects
  ['104', {
    t: trainees[3],
    subjects: new Map([
      mkSubject('מתמטיקה', '104', [ev(40, 'G1', 'דוד', 'מבחן 1'), ev(80, 'G1', 'דוד', 'מבחן 2')]),
      mkSubject('אנגלית', '104', [ev(55, 'G2', 'מיכל', 'מבחן 1')])
    ])
  }],
  // 105: 3 failing subjects (Math 30, English 45, History 50)
  ['105', {
    t: trainees[4],
    subjects: new Map([
      mkSubject('מתמטיקה', '105', [ev(30, 'G1', 'דוד', 'מבחן 1')]),
      mkSubject('אנגלית', '105', [ev(45, 'G2', 'מיכל', 'מבחן 1')]),
      mkSubject('היסטוריה', '105', [ev(50, 'G3', 'רונית', 'מבחן 1')])
    ])
  }],
  // 106: No numeric grades at all => disconnected (no_grades)
  ['106', {
    t: trainees[5],
    subjects: new Map()
  }],
  // 107: Only zeros => disconnected (zeros_only)
  ['107', {
    t: trainees[6],
    subjects: new Map([
      mkSubject('מתמטיקה', '107', [ev(0, 'G1', 'דוד', 'מבחן 1')])
    ])
  }]
]);

const store = {
  version: 1,
  loaded: { groups: true, grades: true, bagrut: false },
  raw: { grades: [] },
  trainees: new Map(trainees.map(t => [t.tz, t])),
  groups,
  unknown: {},
  prerequisiteSets: { bagrut: new Set(), groups: new Set(['יב']), sadin: new Set(['יב']) },
  hasData: () => true,
  traineeList: () => trainees.slice(),
  groupsOf: () => [],
  activeCurrentOf: () => [],
  currentOf: () => [],
  attemptsOf: () => [],
  weightedAverage(events) {
    const scored = (events || []).filter(e => e && e.score != null && Number.isFinite(Number(e.score)) && Number(e.score) !== 0);
    const useWeights = scored.some(e => e.weight > 0);
    let sum = 0, weight = 0, n = 0;
    scored.forEach(e => {
      const w = useWeights ? e.weight : 1;
      if (!(w > 0)) return;
      sum += Number(e.score) * w; weight += w; n++;
    });
    return { avg: weight ? sum / weight : null, n };
  }
};

const ls = new Map();
const ctx = {
  console, Math, Date, Map, Set, JSON, Array, Object, String, Number, Boolean, RegExp, Promise,
  localStorage: {
    getItem: k => (ls.has(k) ? ls.get(k) : null),
    setItem: (k, v) => ls.set(k, String(v)),
    removeItem: k => ls.delete(k)
  },
  document: {
    getElementById: id => elements.get(id) || null,
    querySelector: sel => sel === '#sadin-mode .weak-quality-slot' ? makeElement('quality')
      : sel === '#weakStickyHeader' ? careHeader
      : sel === '#weakStickyHeader .care-header-status' ? careHeaderStatus : null,
    querySelectorAll: () => [],
    createElement: tag => makeElement(tag),
    addEventListener() {},
    head: { appendChild() {} },
    body: { classList: makeElement().classList, offsetWidth: 0 }
  },
  Util: {
    esc: s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])),
    norm: s => String(s ?? '').replace(/["'״׳]/g, '').trim(),
    normGrade: g => g,
    gl: g => (g === 'יב' ? 'י״ב' : g),
    ord: g => (g === 'יב' ? 12 : 11),
    fmt: (n, d = 0) => (n == null || isNaN(n) ? '—' : Number(n).toFixed(d).replace(/\.0+$/, '')),
    GRADE_KEYS: ['י', 'יא', 'יב']
  },
  natural: (a, b) => String(a || '').localeCompare(String(b || ''), 'he', { numeric: true }),
  Store: store,
  Config: {
    rev: 1,
    data: { dismissedGroupAnomalies: {} },
    classLabel: c => (c === 'יב1' ? 'למור' : c === 'יב2' ? 'אורן' : c),
    withRulesForGrade: (_g, fn) => fn(),
    rules: () => ({ passGrade: 55, borderlineMin: 45, coreSubjects: [], majors: [], internals: [], questionnaires: {} }),
    rulesForGrade: () => ({ passGrade: 55, borderlineMin: 45, coreSubjects: [], majors: [], internals: [], questionnaires: {} })
  },
  BagrutEngine: {
    decoratorVersion: 1,
    evaluate: tz => ({ tier: 1, manual: false, atRisk: false, blockers: [], manualReview: { required: false, foreignCodes: [] } })
  },
  BagrutAdvisor: { summarize: () => ({ counted: 0 }), summarizePace: () => ({ counted: 0 }) },
  BagrutView: { eligibilitySummary: () => ({ known: [], eligibleCount: 0, totalCount: 0, eligible: () => false }) },
  GroupAnalyzer: {
    ANOMALY_LABEL: {},
    sadinSubject: s => s,
    sadinSheet: list => list.map(t => sheetByTz.get(t.tz) || { t, subjects: new Map() }),
    placementAnomalies: () => ({ rows: [], outside: { unmatched: 0, unmatchedList: [] } }),
    unmatchedIds: () => [],
    riskSubjects: () => []
  },
  GroupsView: {
    anomalyCategoryRows: () => [],
    duplicateSubjectExclusions: () => new Set()
  },
  UI: { signalBadge: (_id, lbl) => lbl || '' }
};
ctx.window = ctx;
ctx.setTimeout = () => 0;
ctx.scrollTo = () => {};

vm.runInNewContext(fs.readFileSync(path.join(root, 'js/signalEngine.js'), 'utf8'), ctx, { filename: 'signalEngine.js' });
vm.runInNewContext(fs.readFileSync(path.join(root, 'js/views/sadinView.js'), 'utf8'), ctx, { filename: 'sadinView.js' });
vm.runInNewContext(fs.readFileSync(path.join(root, 'js/views/overviewView.js'), 'utf8'), ctx, { filename: 'overviewView.js' });
vm.runInNewContext(fs.readFileSync(path.join(root, 'js/views/profileView.js'), 'utf8'), ctx, { filename: 'profileView.js' });

// 1. Strict failures remain separate from inclusive map concerns.
const care2 = ctx.SignalEngine.computeCareSignals(trainees, { minFails: 2, minMissed: 0 });
assert.deepStrictEqual(
  Array.from(care2.edgeStudents, s => s.t.tz),
  ['105', '101', '103'],
  'Default 2+ includes 105 (3 subj), 101 (2 subj, avg 45), 103 (2 subj, avg 54.5) in exact sort order'
);
assert.strictEqual(care2.edgeStudents[0].failingSubjectsCount, 3, '105 has 3 failing subjects');
assert.strictEqual(care2.edgeStudents[1].failingSubjectsCount, 2, '101 has 2 failing subjects (Math avg 50, English avg 40)');
assert.strictEqual(care2.edgeStudents[1].failedSubjects[0].teachersCount, 1, 'Each failing subject tracks teachersCount');
assert.strictEqual(care2.edgeStudents[1].distinctFailTeachers, 2, '101 has 2 distinct teachers across failing subjects');
assert.strictEqual(care2.edgeStudents[2].failingSubjectsCount, 2, '103 has 2 failing subjects at 54.5 (< 55)');

// 2. Map concerns include 60 but exclude 60.1; actual failures remain strictly below 55.
const care1 = ctx.SignalEngine.computeCareSignals(trainees, { minFails: 1, minMissed: 0 });
const stu102 = care1.edgeStudents.find(s => s.t.tz === '102');
assert.ok(stu102, '102 appears at threshold 1+');
assert.strictEqual(stu102.failingSubjectsCount, 1, '2 failing exams in Math count as 1 subject, not 2');
assert.ok(!care1.edgeStudents.some(s => s.t.tz === '104'), '104 ([40,80]=60 and 55) is NOT counted as failing');
const care60 = ctx.SignalEngine.computeCareSignals(trainees, { gradeThreshold: 60, inclusive: true, minFailingSubjects: 1 });
const stu104 = care60.edgeStudents.find(s => s.t.tz === '104');
assert.strictEqual(stu104.failingSubjectsCount, 2, '60 and 55 are both included in the fixed 60-and-below map');
assert.strictEqual(stu104.actualFailCount, 0, 'Scores of 55 and 60 are not actual failures');
assert.ok(stu104.concernSubjects.some(s => s.avg === 60), 'The exact 60 boundary is included');
const math104 = sheetByTz.get('104').subjects.get('מתמטיקה');
math104.avg = 60.1;
const care601 = ctx.SignalEngine.computeCareSignals([trainees[3]], { gradeThreshold: 60, inclusive: true, minFailingSubjects: 1 });
assert.strictEqual(care601.edgeStudents[0].failingSubjectsCount, 1, '60.1 is excluded while the 55 subject remains');
math104.avg = 60;
const care50 = ctx.SignalEngine.computeCareSignals(trainees, { gradeThreshold: 50, minFailingSubjects: 1 });
const stu105At50 = care50.edgeStudents.find(s => s.t.tz === '105');
assert.strictEqual(stu105At50.actualFailCount, 3, 'Actual failure count always includes all scores below 55');
assert.deepStrictEqual(Array.from(stu105At50.failedSubjects, s => s.avg), [30, 45, 50],
  'Actual failed subjects stay independent of the selected concern threshold');
assert.deepStrictEqual(
  Array.from(ctx.SignalEngine.computeCareSignals(trainees, { gradeThreshold: 55, minFailingSubjects: 3 }).edgeStudents, s => s.t.tz),
  ['105'],
  'Dashboard threshold 3+ includes only the trainee with at least three subjects below 55'
);
assert.deepStrictEqual(
  Array.from(ctx.SadinView.overviewWeaknessModel(trainees).edgeStudents, s => s.t.tz),
  ['105'],
  'Overview model matches the strict 3+ below-55 population'
);
const borderlineStudent = { tz: '108', name: 'ארבעה מקצועות גבוליים', gradeKey: 'יב', classKey: 'יב2' };
const borderlineSubjects = new Map(['כימיה', 'ספרות', 'אזרחות', 'תנ״ך'].map((name, i) =>
  mkSubject(name, '108', [ev(59, '', '', `גבולי ${i + 1}`)])
));
sheetByTz.set('108', { t: borderlineStudent, subjects: borderlineSubjects });
const priorityModel = ctx.SignalEngine.computeCareSignals([trainees[4], borderlineStudent],
  { gradeThreshold: 60, inclusive: true, minFailingSubjects: 1 });
assert.deepStrictEqual(Array.from(priorityModel.edgeStudents, s => s.t.tz), ['105', '108'],
  'Three actual failures rank ahead of four borderline 55–60 concerns');
assert.deepStrictEqual(
  [priorityModel.edgeStudents[0].actualFailCount, priorityModel.edgeStudents[1].actualFailCount],
  [3, 0],
  'Priority sorting is based on actual failures before total concerns'
);

// 3. Disconnected / noise bucket separation (no grades + zeros only)
assert.deepStrictEqual(
  Array.from(care2.disconnectedStudents, d => [d.t.tz, d.reason, d.reasonLabel]),
  [
    ['106', 'no_grades', 'ללא ציונים'],
    ['107', 'zeros_only', 'אפסים בלבד']
  ],
  'Students with no grades or zeros only are isolated into disconnectedStudents with exact sub-reasons'
);
assert.ok(!care2.edgeStudents.some(s => s.t.tz === '106' || s.t.tz === '107'), 'Disconnected students never mix into main edgeStudents');

// 4. Homeroom distribution accuracy
const lamor = care2.homerooms.find(h => h.key === 'יב1');
const oren = care2.homerooms.find(h => h.key === 'יב2');
assert.strictEqual(lamor.concernCount, 1, 'למור has 1 concern student (101)');
assert.strictEqual(lamor.disconnectedCount, 1, 'למור tracks 1 disconnected student (106) separately');
assert.strictEqual(oren.concernCount, 2, 'אורן has 2 concern students (105, 103)');
assert.strictEqual(oren.disconnectedCount, 1, 'אורן tracks 1 disconnected student (107) separately');

// 5. UI rendering & Overview parity
const app = {
  state: {
    filters: { grade: 'all', cls: 'all', track: 'all', q: '' },
    sim: { fullMode: false, useCurrent: false, ignoreInternals: false },
    sadin: { subject: 'all', teacher: 'all', view: 'sheet', mode: 'early', strip: 'all', weakStudentFilter: 'all', weakStudentTz: null }
  },
  dirty: new Set(),
  toast() {},
  renderFreshnessBar() {},
  syncFilters() {},
  onFilterChange() { this.renderTab('sadin'); },
  renderTab(tab) { if (tab === 'sadin') ctx.SadinView.renderSadinPanel.call(this); },
  filtered(_incSearch = true, ignoreClass = false) {
    return trainees.filter(t => ignoreClass || this.state.filters.cls === 'all' || t.classKey === this.state.filters.cls);
  },
  sortTrainees: list => list.slice(),
  getEval: tz => ctx.BagrutEngine.evaluate(tz),
  sadinSummary: () => ({ avg: null, cleanCount: 0 }),
  placementAnomaliesModel: () => ({ rows: [], outside: { unmatched: 0, unmatchedList: [] } }),
  ...ctx.SadinView,
  ...ctx.OverviewView
};

app.renderSadinPanel();
const modeHtml = elements.get('sadin-mode').innerHTML;
const tableHtml = elements.get('sadin-table').innerHTML;
const careTabsHtml = elements.get('careLensTabs').innerHTML;

assert.ok(modeHtml.includes('<h1>סימני דאגה</h1>'), 'Screen title is סימני דאגה');
assert.strictEqual(ctx.SadinView.CARE_LENSES.length, 1, 'Only real care lenses are registered');
assert.strictEqual(ctx.SadinView.CARE_LENSES[0].id, 'breadth-failures', 'The first lens has its stable ID');
assert.strictEqual(ctx.SadinView.CARE_LENSES[0].label, 'ריבוי נכשלים רוחבי', 'The first lens has its intended label');
assert.ok(careTabsHtml.includes('role="tab"') && careTabsHtml.includes('aria-selected="true"') &&
  careTabsHtml.includes('ריבוי נכשלים רוחבי') &&
  fs.readFileSync(path.join(root, 'index.html'), 'utf8').includes('id="careLensTabs" class="care-lens-tabs" role="tablist"'),
  'The early screen renders its active registered lens in an accessible tablist');
assert.strictEqual(app.state.sadin.careLens, 'breadth-failures', 'The initial care screen uses the first registered lens');
assert.ok(!modeHtml.includes('weak-quality-slot') && !modeHtml.includes('לבדיקה'), 'Quality slot / לבדיקה is removed from care signals screen');
assert.ok(!modeHtml.includes('מקצועות וקבוצות'), 'Old subjects & groups tab is removed');
assert.ok(!tableHtml.includes('weak-homeroom-strip'), 'Homeroom pill strip is removed');
assert.ok(!tableHtml.includes('weakStudentFilter'), 'Redundant left filter pills are removed');
assert.ok(!tableHtml.includes('סף מקצוע:') && !tableHtml.includes('care-grade-threshold') &&
  !tableHtml.includes('gradeThreshold') && !ls.has('schoolDashboard.careSignals.gradeThreshold.v1'),
  'The fixed-threshold care meadow has no selector or localStorage threshold');
assert.ok(tableHtml.includes('care-meadow') && tableHtml.includes('care-stone'), 'Botanical stepping-stone canvas is rendered');
assert.ok(tableHtml.includes('care-depth-lane') && tableHtml.includes('data-value="55"') &&
  tableHtml.includes('ממוצע 55') && tableHtml.includes('ממוצע 40'),
  'Meadow shows breadth lanes and fixed, explicitly labeled 55/40 average guides');
assert.ok(tableHtml.includes('care-stone-tooltip') && tableHtml.includes('3 מקצועות בציון 60 ומטה'),
  'Each stone exposes the fixed inclusive 60 threshold in its tooltip');
assert.ok(!tableHtml.includes('3 מק׳') && !tableHtml.includes('2 מק׳'), 'Stepping stones contain student name only without breadth pills');
assert.ok(!tableHtml.includes('care-detail-card'), 'Floating detail card is closed by default');
assert.ok(!tableHtml.includes('care-status-wrap') && !tableHtml.includes('care-status-bar'),
  'Student count and disconnected status no longer occupy the meadow bottom');

// Clicking a stone opens the floating detail card; closing hides it
app.weakPickStudent({ dataset: { tz: '105' } });
const openDetailHtml = elements.get('sadin-table').innerHTML;
assert.ok(openDetailHtml.includes('care-detail-card') && openDetailHtml.includes('פתח תיק חניך'), 'Clicking a stone opens floating detail card with פתח תיק חניך CTA');
assert.ok(!openDetailHtml.includes('פתח כרטיס 360°'), 'Legacy 360 wording is not used');
assert.ok(!openDetailHtml.includes('מורים') && !openDetailHtml.includes('החמצות ב:') &&
  openDetailHtml.includes('is-fail') && openDetailHtml.includes('בציון 60 ומטה'),
  'Focus card omits teacher counts and the missed-subject detail line');
app.weakCloseDetail();
assert.ok(!elements.get('sadin-table').innerHTML.includes('care-detail-card'), 'Closing detail card returns to clean meadow');
app.weakPickStudent({ dataset: { tz: '104' } });
const borderlineDetailHtml = elements.get('sadin-table').innerHTML;
assert.ok(borderlineDetailHtml.includes('is-concern') && !borderlineDetailHtml.includes('is-fail'),
  'Subjects scoring 55–60 receive the softer concern chip rather than the failure style');
app.weakCloseDetail();
const originalFilteredForPriority = app.filtered;
app.filtered = () => [trainees[4], borderlineStudent];
app.renderWeakness(app.filtered(), app.state.sadin);
const priorityHtml = elements.get('sadin-table').innerHTML;
assert.ok(priorityHtml.indexOf('data-tz="105"') < priorityHtml.indexOf('data-tz="108"'),
  'Rendered stone order keeps actual failures ahead of borderline students');
assert.ok(priorityHtml.includes('data-tz="105"') && priorityHtml.includes('is-tier-3') &&
  priorityHtml.includes('data-tz="108"') && priorityHtml.includes('is-tier-0'),
  'Deep terracotta is reserved for the student with actual failures, not four 59 averages');
app.filtered = originalFilteredForPriority;
sheetByTz.delete('108');

const oneSubjectMisses = { tz: '109', name: 'שמונה החמצות במקצוע אחד', gradeKey: 'יב', classKey: 'יב1' };
const threeSubjectMisses = { tz: '110', name: 'החמצות בשלושה מקצועות', gradeKey: 'יב', classKey: 'יב1' };
const missedSubjectRows = new Map();
const makeConcernWithMisses = (student, missedPerSubject) => {
  const subjects = new Map();
  [['מתמטיקה', 'G1'], ['אנגלית', 'G2'], ['היסטוריה', 'G3']].forEach(([name, groupId], index) => {
    const missedCount = missedPerSubject[index] || 0;
    const events = [
      ev(50, groupId, groups.get(groupId).teacher, 'ציון'),
      ...Array.from({ length: missedCount }, (_, n) =>
        ev(0, groupId, groups.get(groupId).teacher, `החמצה ${n + 1}`))
    ];
    const [subjectName, subject] = mkSubject(name, student.tz, events);
    subject.avg = 50;
    subjects.set(subjectName, subject);
    groups.get(groupId).members.add(student.tz);
  });
  missedSubjectRows.set(student.tz, { t: student, subjects });
};
makeConcernWithMisses(oneSubjectMisses, [8, 0, 0]);
makeConcernWithMisses(threeSubjectMisses, [1, 1, 1]);
const originalCareSadinSheet = ctx.GroupAnalyzer.sadinSheet;
ctx.GroupAnalyzer.sadinSheet = list => list.map(t => missedSubjectRows.get(t.tz) || { t, subjects: new Map() });
const missedPriority = ctx.SignalEngine.computeCareSignals(
  [oneSubjectMisses, threeSubjectMisses],
  { gradeThreshold: 60, inclusive: true, minFailingSubjects: 1 }
);
const oneSubjectMissed = missedPriority.edgeStudents.find(s => s.t.tz === oneSubjectMisses.tz);
const threeSubjectMissed = missedPriority.edgeStudents.find(s => s.t.tz === threeSubjectMisses.tz);
assert.strictEqual(oneSubjectMissed.missedSubjectsCount, 1, 'Eight missed events in one subject count as one missed subject');
assert.strictEqual(oneSubjectMissed.missedCount, 8, 'The legacy total missed-event count remains available');
assert.strictEqual(threeSubjectMissed.missedSubjectsCount, 3, 'One missed event in each of three subjects counts as three missed subjects');
assert.strictEqual(threeSubjectMissed.missedCount, 3, 'The three-subject case retains its total missed-event count');
assert.deepStrictEqual(
  Array.from(missedPriority.edgeStudents, s => s.t.tz),
  [threeSubjectMisses.tz, oneSubjectMisses.tz],
  'Missed breadth ranks ahead of total missed events after other priority keys tie'
);
const originalFilteredForMissedSubjects = app.filtered;
app.filtered = () => [oneSubjectMisses, threeSubjectMisses];
app.weakPickStudent({ dataset: { tz: threeSubjectMisses.tz } });
const threeSubjectDetail = elements.get('sadin-table').innerHTML;
assert.ok(threeSubjectDetail.includes('החמצות ב־3 מקצועות') && !threeSubjectDetail.includes('3 החמצות'),
  'Focus-card copy describes missed subjects rather than summing events');
app.weakCloseDetail();
app.weakPickStudent({ dataset: { tz: oneSubjectMisses.tz } });
const oneSubjectDetail = elements.get('sadin-table').innerHTML;
assert.ok(oneSubjectDetail.includes('החמצות במקצוע אחד') && !oneSubjectDetail.includes('8 החמצות'),
  'A single missed subject displays the singular subject count, not eight missed events');
app.weakCloseDetail();
app.filtered = originalFilteredForMissedSubjects;
ctx.GroupAnalyzer.sadinSheet = originalCareSadinSheet;
groups.get('G1').members.delete(oneSubjectMisses.tz);
groups.get('G2').members.delete(oneSubjectMisses.tz);
groups.get('G3').members.delete(oneSubjectMisses.tz);
groups.get('G1').members.delete(threeSubjectMisses.tz);
groups.get('G2').members.delete(threeSubjectMisses.tz);
groups.get('G3').members.delete(threeSubjectMisses.tz);

// Lens transitions deactivate the previous lens and retain the active lens in profile navigation.
let syntheticLensDeactivated = 0;
const syntheticLens = {
  id: 'test-lens',
  label: 'עדשת בדיקה',
  render(_app, context) { this.renderHeaderStatus(_app, context); },
  renderHeaderStatus() {},
  onDeactivate(target) {
    syntheticLensDeactivated++;
    target.state.sadin.weakStudentTz = null;
    target.state.sadin.weakDisconnectedOpen = false;
  }
};
ctx.SadinView.CARE_LENSES.push(syntheticLens);
app.state.sadin.weakStudentTz = '105';
app.state.sadin.weakDisconnectedOpen = true;
app.weakSetCareLens({ dataset: { lens: syntheticLens.id } });
assert.strictEqual(app.state.sadin.weakStudentTz, null, 'Leaving the breadth lens clears its selected student');
assert.strictEqual(app.state.sadin.weakDisconnectedOpen, false, 'Leaving the breadth lens closes its disconnected popover');
app.state.sadin.weakStudentTz = '105';
app.state.sadin.weakDisconnectedOpen = true;
app.weakSetCareLens({ dataset: { lens: 'breadth-failures' } });
assert.strictEqual(syntheticLensDeactivated, 1, 'Switching lenses calls the previous lens deactivation hook');
assert.strictEqual(app.state.sadin.weakStudentTz, null, 'Deactivation clears lens-local student selection');
app.state.sadin.careLens = syntheticLens.id;
app.state.sadin.weakStudentTz = '105';
ctx.SadinView.resetCareLens.call(app);
assert.strictEqual(app.state.sadin.careLens, 'breadth-failures', 'Today navigation resets to the first available lens');
assert.strictEqual(app.state.sadin.weakStudentTz, null, 'Today navigation also deactivates stale focus state');
ctx.SadinView.CARE_LENSES.pop();
app.renderSadinPanel();
app.state.sadin.careLens = 'removed-lens';
app.state.sadin.weakStudentTz = '105';
app.renderSadinPanel();
assert.strictEqual(app.state.sadin.careLens, 'breadth-failures', 'Unknown lens IDs safely fall back to the first available lens');
assert.strictEqual(app.state.sadin.weakStudentTz, null, 'Fallback deactivates stale lens-local focus state');

const navApp = {
  state: {
    tab: 'sadin',
    sadin: { mode: 'early', view: 'sheet', careLens: 'breadth-failures' },
    bagrut: { drill: 'all' }
  },
  dirty: new Set(),
  NAV_LABELS: { sadin: 'סדין ציונים שוטפים' },
  filtered: () => trainees,
  navScrollTarget: () => null,
  showTab(tab) { this.state.tab = tab; this.careLensOnReturn = this.state.sadin.careLens; }
};
ctx.ProfileView.captureNavOrigin.call(navApp, '101', null);
assert.strictEqual(navApp.state.navOrigin.careLens, 'breadth-failures', 'Profile navigation origin captures the care lens');
navApp.state.tab = 'profile';
navApp.state.sadin.careLens = 'changed-while-away';
ctx.ProfileView.returnToOrigin.call(navApp);
assert.strictEqual(navApp.careLensOnReturn, 'breadth-failures', 'Returning from profile restores the saved care lens before rendering');

// Toggling disconnected popover displays sub-reasons
app.weakToggleDisconnected();
const discHtml = careHeaderStatus.innerHTML;
assert.ok(discHtml.includes('care-disconnected-popover') && discHtml.includes('אפסים בלבד') && discHtml.includes('ללא ציונים'), 'Disconnected popover shows students and sub-reasons in the header');
app.weakToggleDisconnected();
assert.ok(!careHeaderStatus.innerHTML.includes('care-disconnected-popover'), 'Toggling again closes disconnected popover');

// Info popover ("על המפה"): open, exact content, mutual exclusion with disconnected popover, close
assert.ok(careHeaderStatus.innerHTML.includes('data-act="weakToggleInfo"') && careHeaderStatus.innerHTML.includes('על המפה'), 'Header renders quiet "על המפה" info button');
assert.ok(!careHeaderStatus.innerHTML.includes('care-info-popover'), 'Info popover is closed by default');
app.weakToggleDisconnected();
assert.ok(careHeaderStatus.innerHTML.includes('care-disconnected-popover'), 'Disconnected popover opens before toggling info');
app.weakToggleInfo();
assert.strictEqual(app.state.sadin.weakInfoOpen, true, 'weakToggleInfo opens info popover');
assert.strictEqual(app.state.sadin.weakDisconnectedOpen, false, 'Opening info popover closes disconnected popover');
assert.ok(careHeaderStatus.innerHTML.includes('care-info-popover') && !careHeaderStatus.innerHTML.includes('care-disconnected-popover'), 'Only info popover is rendered after mutual switch');
assert.ok(careHeaderStatus.innerHTML.includes('את מי המפה הזו מחפשת?') && careHeaderStatus.innerHTML.includes('מה עלול להתפספס כאן?'), 'Info popover renders expected headings');
assert.ok(!careHeaderStatus.innerHTML.includes('נתק מלא'), 'Info popover omits the removed "נתק מלא" bullet');
app.weakToggleDisconnected();
assert.strictEqual(app.state.sadin.weakDisconnectedOpen, true, 'weakToggleDisconnected reopens disconnected popover');
assert.strictEqual(app.state.sadin.weakInfoOpen, false, 'Opening disconnected popover closes info popover');
assert.ok(careHeaderStatus.innerHTML.includes('care-disconnected-popover') && !careHeaderStatus.innerHTML.includes('care-info-popover'), 'Only disconnected popover is rendered after reverse mutual switch');
app.weakToggleInfo();
ctx.SadinView.weakCloseOverlays.call(app);
assert.strictEqual(app.state.sadin.weakInfoOpen, false, 'weakCloseOverlays closes info popover');
assert.strictEqual(app.state.sadin.weakDisconnectedOpen, false, 'weakCloseOverlays keeps disconnected popover closed');

// ALL_CAP = 18 in all-classes view, with toggle to show all and collapse back
const manyTrainees = Array.from({ length: 22 }, (_, i) => ({
  tz: String(500 + i), name: `חניך אבן ${i + 1}`, gradeKey: 'יב', classKey: i % 2 === 0 ? 'יב1' : 'יב2'
}));
const manySheet = new Map(manyTrainees.map((t, i) => [t.tz, {
  t,
  subjects: new Map([
    mkSubject('מתמטיקה', t.tz, [ev(30 + (i % 20), 'G1', 'דוד', 'מבחן 1')]),
    mkSubject('אנגלית', t.tz, [ev(35 + (i % 15), 'G2', 'מיכל', 'מבחן 1')])
  ])
}]));
const origSheet = ctx.GroupAnalyzer.sadinSheet;
const origFiltered = app.filtered;
ctx.GroupAnalyzer.sadinSheet = list => list.map(t => manySheet.get(t.tz) || { t, subjects: new Map() });
app.filtered = () => manyTrainees;
app.state.filters.cls = 'all';
app.state.sadin.weakShowAll = false;
app.renderSadinPanel();
const cappedHtml = elements.get('sadin-table').innerHTML;
assert.strictEqual((cappedHtml.match(/class="care-stone /g) || []).length, 18, 'All-classes view caps visible stones at 18 by default');
assert.ok(careHeaderStatus.innerHTML.includes('הצג את כל 22'), 'Header status exposes expand button for all 22');
app.weakToggleShowAll();
const expandedHtml = elements.get('sadin-table').innerHTML;
assert.strictEqual((expandedHtml.match(/class="care-stone /g) || []).length, 22, 'Expanding renders all 22 stones');
assert.ok(careHeaderStatus.innerHTML.includes('צמצם ל־18 בולטים'), 'Expanded header status exposes collapse button');
app.weakToggleShowAll();
ctx.GroupAnalyzer.sadinSheet = origSheet;
app.filtered = origFiltered;

// Overview parity check
app.renderOverviewPanel();
const ovHtml = elements.get('overview-body').innerHTML;
const hotspots = app.getHotspotsSummary(trainees);
assert.ok(ovHtml.includes('סימני דאגה') && !ovHtml.includes('מוקדי חולשה'), 'Overview card renamed to סימני דאגה');
assert.ok(ovHtml.includes('חניך אחד') && ovHtml.includes('<bdi dir="ltr">3+</bdi> מקצועות מתחת ל־55'),
  'Overview care card shows the 3+ below-55 definition and its matching count');
const overviewHotspots = app.getHotspotsSummary(trainees, { gradeThreshold: 55, minFailingSubjects: 3 });
assert.deepStrictEqual(Array.from(overviewHotspots.riskStudentTzs).sort(), ['105'],
  'Dashboard 3+ population is exact');
assert.ok(hotspots.riskStudentTzs.includes('104') && hotspots.riskStudentTzs.length === 5,
  'The care map uses the fixed inclusive threshold of 60, including trainee 104');

vm.runInNewContext(fs.readFileSync(path.join(root, 'js/importQuarantine.js'), 'utf8'), ctx, { filename: 'importQuarantine.js' });
const computeAll = ctx.SignalEngine.computeAll;
ctx.SignalEngine.computeAll = () => ({
  byTz: new Map(trainees.map(t => [t.tz, { overall: 'unknown', ev: { tier: 0 }, prereqs: { hasBagrut: false }, pedagogical: [] }])),
  counts: { total: 0, ok: 0, watch: 0, risk: 0, unknown: 0, twelve: 0 }
});
const auditModel = {
  list: trainees, rows: [], bench: { rows: [], pace: false }, stats: { counted: 0 },
  att: { tzSet: new Set() }, anomaliesModel: {}
};
const auditApp = {
  state: { sim: {} },
  overviewModel: () => auditModel,
  overviewParityModel: () => ({
    weakness: ctx.SadinView.overviewWeaknessModel(trainees),
    categories: [], confirmedTzs: [], confirmedCount: 0, suspectTzs: [],
    eligibility: { known: [], totalCount: 0, eligibleCount: 0, eligible: () => false }
  }),
  filterByChip: () => [],
  getEval: () => ({ tier: 0 }),
  tierBased: () => true
};
const consistency = ctx.ImportQuarantine.auditConsistency(auditApp);
assert.ok(!consistency.issues.some(issue => issue.code === 'weakness-population' || issue.code === 'audit-error'),
  'auditConsistency reaches and confirms exact parity with the overview 3+ below-55 model');
ctx.SignalEngine.computeAll = computeAll;

console.log('care-signals.test.cjs: ALL PASSED');
