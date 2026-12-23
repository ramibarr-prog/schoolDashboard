const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const loadFile = rel => fs.readFileSync(path.join(root, rel), 'utf8');

function createHarness() {
  const datasets = { groupsData: [], sadinData: [], bagrutData: [] };
  let roster = [];

  const rules = {
    passGrade: 55,
    borderlineMin: 45,
    compensationMin: 45,
    coreSubjects: [
      { id: 'math', name: 'מתמטיקה', keywords: ['מתמטיקה'] },
      { id: 'english', name: 'אנגלית', keywords: ['אנגלית'] },
      { id: 'history', name: 'היסטוריה', keywords: ['היסטוריה'] },
      { id: 'civics', name: 'אזרחות', keywords: ['אזרחות'] },
      { id: 'bible', name: 'תנ"ך', keywords: ['תנך', 'תנ"ך'] }
    ],
    majors: [],
    internals: [],
    questionnaires: {},
    gates: { major: { requiredUnits: 5 } }
  };

  const Util = {
    esc: s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])),
    stripQuotes: s => String(s ?? '').replace(/["'״׳]/g, ''),
    norm: s => String(s ?? '').replace(/["'״׳]/g, '').trim(),
    normId: s => String(s ?? '').trim(),
    normGrade: g => String(g ?? '').replace(/["'״׳]/g, '').trim(),
    gl: g => ({ 'י': 'י׳', 'יא': 'י״א', 'יב': 'י״ב' }[g] || g),
    ord: g => ({ 'י': 10, 'יא': 11, 'יב': 12 }[g] || 0),
    fmt: (n, d = 0) => (n == null || isNaN(n) ? '—' : Number(n).toFixed(d).replace(/\.0+$/, '')),
    parseClass: (grade, homeroom) => {
      const clean = String(homeroom || '').replace(/["'״׳]/g, '');
      const m = clean.match(/^(יב|יא|י)(\d+)?/);
      return { gradeKey: grade || (m ? m[1] : ''), num: m && m[2] ? Number(m[2]) : 0 };
    },
    matchKeywords: (text, keywords) => {
      const t = String(text || '').replace(/["'״׳]/g, '');
      return (keywords || []).some(kw => t.includes(String(kw).replace(/["'״׳]/g, '')));
    },
    GRADE_KEYS: ['י', 'יא', 'יב']
  };

  const Config = {
    rev: 1,
    SPECIAL_ED: 'חנ"מ',
    data: { dismissedGroupAnomalies: {} },
    getRows: key => datasets[key] || [],
    getRoster: () => roster.slice(),
    getRosterEntry: () => (roster.length ? { fileName: 'roster.xlsx', data: roster, uploadedAt: '2026-10-01' } : null),
    getDataset: key => (datasets[key]?.length ? { fileName: `${key}.xlsx`, data: datasets[key], uploadedAt: '2026-10-01' } : null),
    rosterClassNames: () => ({}),
    rosterMap: () => new Map(roster.map(r => [r.tz, r])),
    ignoredIds: () => new Set(),
    hiddenIds: () => new Set(),
    activeGhostClasses: () => [],
    classLabel: c => c,
    rules: () => rules,
    rulesForGrade: () => rules,
    withRulesForGrade: (_g, fn) => fn(),
    getException: () => ({ isException: false }),
    getCohortProfiles: () => ({})
  };

  const Parser = {
    parseGroupString(name) {
      const clean = String(name || '').replace(/\[\d+\]/g, '').trim();
      const parts = clean.split(/\s+/);
      return { subject: parts[0] || clean, teacher: parts.slice(2).join(' '), targetClasses: parts[1] || '', declaredCount: null, major: false };
    },
    classify: () => ({ kind: 'none' }),
    resolveAttempt: () => ({ cls: { kind: 'none' }, shown: '', derived: false, partial: false })
  };

  const makeEl = () => ({
    innerHTML: '',
    textContent: '',
    value: '',
    hidden: false,
    dataset: {},
    style: {},
    classList: {
      _s: new Set(),
      add(...xs) { xs.forEach(x => this._s.add(x)); },
      remove(...xs) { xs.forEach(x => this._s.delete(x)); },
      toggle(x, on) { if (on === undefined) { if (this._s.has(x)) this._s.delete(x); else this._s.add(x); } else if (on) this._s.add(x); else this._s.delete(x); },
      contains(x) { return this._s.has(x); }
    },
    setAttribute() {},
    removeAttribute() {},
    querySelector: () => null,
    querySelectorAll: () => []
  });

  const ctx = {
    console, Math, Date, Map, Set, JSON, Array, Object, String, Number, Boolean, RegExp, Promise, Intl,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: {
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => makeEl(),
      addEventListener() {},
      head: { appendChild() {} },
      body: makeEl()
    },
    Util,
    Config,
    Parser,
    BagrutEngine: {
      decoratorVersion: 1,
      evaluate: tz => ({ tz, tier: 1, rank: 12, paceStatus: 'eligible', atRisk: false, manual: false, blockers: [], subjects: [], major: { cands: [] } })
    },
    BagrutAdvisor: {
      summarize: evals => ({ total: evals.length, counted: evals.length, eligible: evals.length }),
      summarizePace: evals => ({ total: evals.length, counted: evals.length, onTrack: evals.length })
    },
    GroupsView: {
      duplicateSubjectExclusions: () => new Set(),
      anomalyCategoryRows: () => [],
      topAnomalyHotspots: () => ({ total: 0, items: [] })
    },
    BagrutView: {
      eligibilitySummary: () => ({ known: [], eligible: () => false, totalCount: 0, eligibleCount: 0 })
    },
    UI: { signalBadge: () => '' }
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;

  vm.createContext(ctx);
  vm.runInContext(loadFile('js/groupAnalyzer.js') + '\nthis.Store = Store; this.GroupAnalyzer = GroupAnalyzer; this.natural = natural;', ctx, { filename: 'js/groupAnalyzer.js' });
  vm.runInContext(loadFile('js/signalEngine.js'), ctx, { filename: 'js/signalEngine.js' });
  vm.runInContext(loadFile('js/views/sadinView.js'), ctx, { filename: 'js/views/sadinView.js' });
  vm.runInContext(loadFile('js/views/overviewView.js'), ctx, { filename: 'js/views/overviewView.js' });
  vm.runInContext(loadFile('js/views/profileView.js'), ctx, { filename: 'js/views/profileView.js' });
  vm.runInContext(loadFile('js/importQuarantine.js'), ctx, { filename: 'js/importQuarantine.js' });

  function setWorld(data) {
    roster = data.roster || [];
    datasets.groupsData = data.groups || [];
    datasets.sadinData = data.sadin || [];
    datasets.bagrutData = data.bagrut || [];
    Config.rev++;
    ctx.Store.refresh();
    ctx.SignalEngine.invalidate();
  }

  return { ctx, setWorld };
}

const { ctx, setWorld } = createHarness();

// 1. Direct Store.weightedAverage checks (mixed, weighted, zeros-only)
{
  const mixedEvents = [
    { score: 90, weight: 10 },
    { score: 91, weight: 10 },
    { score: 78, weight: 10 },
    { score: 100, weight: 10 },
    ...Array.from({ length: 7 }, () => ({ score: 0, weight: 10 }))
  ];
  const res = ctx.Store.weightedAverage(mixedEvents);
  assert.strictEqual(res.avg, 89.75, 'Mixed 90, 91, 78, 100 + seven 0s must average to 89.75');
  assert.strictEqual(ctx.Util.fmt(res.avg, 1), '89.8', 'Formatted display average must be 89.8 (not 32.6)');
  assert.strictEqual(res.n, 4, 'Counted events n excludes the seven 0s');

  // Weight exclusion check: weight 50 of score 0 must NOT enter denominator
  const weighted = ctx.Store.weightedAverage([
    { score: 80, weight: 20 },
    { score: 100, weight: 80 },
    { score: 0, weight: 50 }
  ]);
  assert.strictEqual(weighted.avg, 96, 'Weight of zero-score event must be excluded from denominator');
  assert.strictEqual(weighted.n, 2);

  // Zero with positive weight + positive score with 0 weight falls back to unweighted over positive scores
  const zeroWeightFallback = ctx.Store.weightedAverage([
    { score: 0, weight: 50 },
    { score: 75, weight: 0 }
  ]);
  assert.strictEqual(zeroWeightFallback.avg, 75, 'Zero-score weight must not suppress remaining 0-weight positive score');
  assert.strictEqual(zeroWeightFallback.n, 1);

  // Zeros-only subject returns null avg and n=0
  const zerosOnly = ctx.Store.weightedAverage([
    { score: 0, weight: 30 },
    { score: 0, weight: 70 }
  ]);
  assert.strictEqual(zerosOnly.avg, null, 'Zeros-only events return avg: null');
  assert.strictEqual(zerosOnly.n, 0, 'Zeros-only events return n: 0');
}

// 2. End-to-end Store + GroupAnalyzer.sadinSheet + SignalEngine + Profile + Overview + auditConsistency
{
  const roster = [
    { tz: '201', firstName: 'נועה', lastName: 'מעורב', grade: 'יב', homeroom: 'יב1', track: 'רגיל' },
    { tz: '202', firstName: 'יואב', lastName: 'מקצוע-אפסים', grade: 'יב', homeroom: 'יב1', track: 'רגיל' },
    { tz: '203', firstName: 'דנה', lastName: 'אפסים-בלבד', grade: 'יב', homeroom: 'יב1', track: 'רגיל' },
    { tz: '204', firstName: 'אורי', lastName: 'שתי-נכשלים-ואפס', grade: 'יב', homeroom: 'יב1', track: 'רגיל' },
    { tz: '205', firstName: 'תמר', lastName: 'שלושה-נכשלים', grade: 'יב', homeroom: 'יב1', track: 'רגיל' }
  ];

  const groupDefs = [
    { groupId: 'G_MATH', groupName: 'מתמטיקה יב1 דוד [G_MATH]' },
    { groupId: 'G_ENG', groupName: 'אנגלית יב1 מיכל [G_ENG]' },
    { groupId: 'G_HIST', groupName: 'היסטוריה יב1 רונית [G_HIST]' },
    { groupId: 'G_CIV', groupName: 'אזרחות יב1 רמי [G_CIV]' }
  ];

  const groups = [];
  roster.forEach(t => {
    groupDefs.forEach(g => {
      groups.push({ tz: t.tz, firstName: t.firstName, lastName: t.lastName, grade: t.grade, homeroom: t.homeroom, groupId: g.groupId, groupName: g.groupName });
    });
  });

  const ev = (tz, groupId, subject, eventName, score, weight = 10, date = '2026-10-01') => ({
    tz, groupId, subject, teacher: '', eventName, score, scoreRaw: String(score), weight, date
  });

  const sadin = [
    // 201: Math has 90, 91, 78, 100 + seven 0s => avg 89.75, 7 missed, NOT <=60 / <55
    ev('201', 'G_MATH', 'מתמטיקה', 'מבחן 1', 90),
    ev('201', 'G_MATH', 'מתמטיקה', 'מבחן 2', 91),
    ev('201', 'G_MATH', 'מתמטיקה', 'מבחן 3', 78),
    ev('201', 'G_MATH', 'מתמטיקה', 'מבחן 4', 100),
    ...Array.from({ length: 7 }, (_, i) => ev('201', 'G_MATH', 'מתמטיקה', `החמצה ${i + 1}`, 0)),

    // 202: Math 84 (passing), English ONLY zeros (2 zeros) => English avg null, overall 84, 2 missed, 0 fails
    ev('202', 'G_MATH', 'מתמטיקה', 'מבחן 1', 84),
    ev('202', 'G_ENG', 'אנגלית', 'בוחן 1', 0),
    ev('202', 'G_ENG', 'אנגלית', 'בוחן 2', 0),

    // 203: ONLY zeros across ALL subjects => overall null, disconnected (zeros_only / אפסים בלבד), 3 missed
    ev('203', 'G_MATH', 'מתמטיקה', 'מבחן 1', 0),
    ev('203', 'G_ENG', 'אנגלית', 'בוחן 1', 0),
    ev('203', 'G_HIST', 'היסטוריה', 'עבודה 1', 0),

    // 204: 2 real failing subjects (<55) + 1 zeros-only subject => actualFailCount=2 (NOT in 3+ below 55!)
    ev('204', 'G_MATH', 'מתמטיקה', 'מבחן 1', 40),
    ev('204', 'G_ENG', 'אנגלית', 'בוחן 1', 50),
    ev('204', 'G_HIST', 'היסטוריה', 'עבודה 1', 0),

    // 205: 3 real failing subjects (<55) + Civics with 90, 91, 78, 100 + seven 0s => actualFailCount=3 (IN 3+ below 55!)
    ev('205', 'G_MATH', 'מתמטיקה', 'מבחן 1', 42),
    ev('205', 'G_ENG', 'אנגלית', 'בוחן 1', 48),
    ev('205', 'G_HIST', 'היסטוריה', 'עבודה 1', 52),
    ev('205', 'G_CIV', 'אזרחות', 'מבחן 1', 90),
    ev('205', 'G_CIV', 'אזרחות', 'מבחן 2', 91),
    ev('205', 'G_CIV', 'אזרחות', 'מבחן 3', 78),
    ev('205', 'G_CIV', 'אזרחות', 'מבחן 4', 100),
    ...Array.from({ length: 7 }, (_, i) => ev('205', 'G_CIV', 'אזרחות', `החמצה ${i + 1}`, 0))
  ];

  setWorld({ roster, groups, sadin });

  const sheet = ctx.GroupAnalyzer.sadinSheet(ctx.Store.traineeList(), {});
  const rowOf = tz => sheet.find(r => r.t.tz === tz);

  // Check 201 (mixed 90,91,78,100 + seven 0s)
  const r201 = rowOf('201');
  const math201 = r201.subjects.get('מתמטיקה');
  assert.strictEqual(math201.avg, 89.75, '201 Math subject avg is 89.75');
  assert.strictEqual(r201.overall, 89.75, '201 overall avg is 89.75');
  assert.strictEqual(math201.missed.size, 7, '201 keeps all 7 missed zero events');
  assert.deepStrictEqual({ ...ctx.SignalEngine.subjectState(math201, 'יב', true) }, { fail: false, borderline: false, missed: 7 });

  // Check 202 (one subject zeros-only, another subject 84)
  const r202 = rowOf('202');
  const eng202 = r202.subjects.get('אנגלית');
  assert.strictEqual(eng202.avg, null, '202 zeros-only subject avg is null');
  assert.strictEqual(r202.overall, 84, '202 overall avg ignores zeros-only subject and stays 84');
  assert.strictEqual(r202.failing, 0, '202 has 0 failing subjects');
  assert.strictEqual(eng202.missed.size, 2, '202 zeros-only subject retains 2 missed events');
  assert.deepStrictEqual({ ...ctx.SignalEngine.subjectState(eng202, 'יב', true) }, { fail: false, borderline: false, missed: 2 });
  assert.ok(ctx.SadinView.sadinScore(eng202.avg, false).includes('—'), 'null avg renders as — (not red 0)');
  assert.ok(!ctx.SadinView.sadinScore(eng202.avg, false).includes('is-bad'), 'null avg without missed alert is not red');
  const tip202 = ctx.SadinView.sadinTip(eng202, true, '202');
  assert.ok(tip202.includes('ממוצע מקצוע —') && tip202.includes('0 · הוחמץ'), 'Tooltip shows — for avg and preserves 0 · הוחמץ');

  // Check 203 (zeros-only across ALL subjects)
  const r203 = rowOf('203');
  assert.strictEqual(r203.overall, null, '203 overall avg is null');
  assert.strictEqual(r203.failing, 0, '203 has 0 failing subjects');
  assert.strictEqual(r203.missed, 3, '203 retains 3 missed events across subjects');

  // Check Care Signals (<= 60 space)
  const care60 = ctx.SignalEngine.computeCareSignals(ctx.Store.traineeList(), { gradeThreshold: 60, inclusive: true, minFailingSubjects: 1 });
  assert.ok(!care60.edgeStudents.some(s => s.t.tz === '201'), '201 (89.75 + 7 zeros) is NOT in <=60 space');
  assert.ok(!care60.edgeStudents.some(s => s.t.tz === '202'), '202 (84 + zeros-only English) is NOT in <=60 space');
  assert.ok(!care60.edgeStudents.some(s => s.t.tz === '203'), '203 (all zeros) is NOT a stone in <=60 space');
  assert.deepStrictEqual(
    Array.from(care60.disconnectedStudents, d => [d.t.tz, d.reason, d.reasonLabel, d.missedCount]),
    [['203', 'zeros_only', 'אפסים בלבד', 3]],
    '203 is placed in disconnectedStudents under zeros_only / אפסים בלבד with 3 missed'
  );
  const s204 = care60.edgeStudents.find(s => s.t.tz === '204');
  assert.strictEqual(s204.actualFailCount, 2, '204 has 2 actual fails (zeros-only History excluded)');
  assert.strictEqual(s204.failingSubjectsCount, 2, '204 has 2 concern subjects (zeros-only History excluded)');
  assert.strictEqual(s204.overallAvg, 45, '204 overall avg is (40+50)/2 = 45 (zeros-only History excluded)');
  assert.strictEqual(s204.missedCount, 1, '204 retains 1 missed count from History');

  const s205 = care60.edgeStudents.find(s => s.t.tz === '205');
  assert.strictEqual(s205.actualFailCount, 3, '205 has 3 actual fails (Civics 89.75 + 7 zeros excluded from fails)');
  assert.strictEqual(s205.missedCount, 7, '205 retains 7 missed counts from Civics');

  // Check ProfileView.profileCurrentModel for zeros-only subject
  const ev202 = ctx.BagrutEngine.evaluate('202');
  const prof202 = ctx.ProfileView.profileCurrentModel(ctx.Store.trainees.get('202'), ev202, ctx.Config.rules());
  assert.strictEqual(prof202.failing.length, 0, 'ProfileView does not mark zeros-only subject as failing');
  const currentHtml = ctx.ProfileView.currentCell({ state: 'ok', value: 81, missed: 8 });
  assert.ok(currentHtml.includes('81') && !/הוחמצו|הוחמץ/.test(currentHtml),
    'Profile current summary shows a valid average without duplicating its missed-event count');
  const failedHtml = ctx.ProfileView.currentCell({ state: 'fail', value: 47, missed: 1 });
  assert.ok(failedHtml.includes('47') && failedHtml.includes('נכשל') && !/הוחמצו|הוחמץ/.test(failedHtml),
    'Profile current summary retains the failure label without a missed-event tag');
  const missedOnlyHtml = ctx.ProfileView.currentCell({ state: 'missed', value: null, missed: 4 });
  assert.ok(missedOnlyHtml.includes('—') && !/הוחמצו|הוחמץ/.test(missedOnlyHtml),
    'A zeros-only subject shows a dash when its missed count is already in the adjacent column');
  const noGradesHtml = ctx.ProfileView.currentCell({ state: 'missing', value: null, missed: 0 });
  assert.ok(noGradesHtml.includes('חסר ציון') && !/הוחמצו|הוחמץ/.test(noGradesHtml),
    'A subject without grades or missed events remains labeled חסר ציון');

  // Check Overview 3+ below 55 and ImportQuarantine.auditConsistency parity
  const app = {
    state: {
      filters: { grade: 'all', cls: 'all', track: 'all', q: '' },
      sim: { fullMode: false, useCurrent: false, ignoreInternals: false },
      sadin: { subject: 'all', teacher: 'all', view: 'sheet', mode: 'early', strip: 'all' }
    },
    filtered: () => ctx.Store.traineeList(),
    sortTrainees: list => list.slice(),
    getEval: tz => ctx.BagrutEngine.evaluate(tz),
    trackOf: t => t.track || 'רגיל',
    tierBased: () => true,
    filterByChip: (rows, chip) => chip === 'eligible' ? rows : [],
    placementAnomaliesModel: () => ({ rows: [], total: 0, studentsCount: 0, byCategory: { missing: 0, duplicate: 0, suspect: 0 }, byTrainee: new Map() }),
    ...ctx.SadinView,
    ...ctx.OverviewView
  };

  const ovWeak = app.overviewWeaknessModel(ctx.Store.traineeList());
  assert.deepStrictEqual(Array.from(ovWeak.edgeStudents, s => s.t.tz), ['205'], 'Overview 3+ below 55 includes ONLY 205 (not 204 with 2 fails + 1 zeros-only)');

  const audit = ctx.ImportQuarantine.auditConsistency(app);
  const weakIssues = Array.from(audit.issues).filter(i => i.code === 'weakness-population' || i.code === 'audit-error');
  assert.deepStrictEqual(weakIssues, [], 'auditConsistency confirms exact parity with Overview 3+ below 55');
}

console.log('zero-score-average.test.cjs: ALL PASSED');
