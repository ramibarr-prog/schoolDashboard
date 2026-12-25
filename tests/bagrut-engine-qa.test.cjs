const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');

function loadEngineEnv() {
  const store = new Map();
  const ctx = {
    console, Math, Date, Map, Set, JSON, Array, Object, String, Number, Boolean, RegExp, Promise, isFinite, parseFloat, parseInt,
    Intl, TextEncoder, TextDecoder,
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: k => store.delete(k)
    },
    CustomEvent: function (name, init) { this.type = name; this.detail = init && init.detail; },
    dispatchEvent() {},
    addEventListener() {},
    document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] }
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const rel of [
    'js/config.js',
    'js/parser.js',
    'js/bagrutFacts.js',
    'js/bagrutPolicies.js',
    'js/bagrutEngine.js',
    'js/groupAnalyzer.js'
  ]) {
    vm.runInContext(fs.readFileSync(path.join(root, rel), 'utf8'), ctx, { filename: rel });
  }
  return vm.runInContext('({ Util, Config, Parser, Store, BagrutFacts, BagrutPolicies, BagrutEngine })', ctx);
}

const { Config, Parser, Store, BagrutEngine } = loadEngineEnv();

const T = n => String(910000000 + n);
const BAGRUT_MAP = { tz: 'tz', subject: 'subject', questionnaireCode: 'code', finalGrade: 'final', examGrade: 'exam', submissionGrade: 'sub', moed: 'moed' };
const GROUP_MAP = { tz: 'tz', grade: 'grade', classNum: 'cls', groupId: 'gid', groupName: 'gname', isTeacher: 'teacher' };

const BASE_SENIOR = {
  '22283': 70, '22261': 70, // history 2u
  '34221': 70, '34225': 70, // civics 2u
  '8283': 70, '8281': 70,   // literature 2u
  '1263': 70, '1264': 70,   // tanach 2u
  '11283': 70, '11281': 70, // hebrew 2u
  '16382': 80, '16471': 80, '16483': 80, '16486': 80, // english 4u
  '35471': 80, '35472': 80, // math 4u
  '36361': 80,              // physics 5u
  '86083': 'עמד בדרישות', '41083': 'בוצע', '43183': 70, '82083': 'בוצע'
};

function setupWorld({ roster, bagrut = [], groups = [], rulesPatch = null }) {
  Config.data = Config.defaults();
  Config._activeCohort = Config.data.gradeCohortMap['12'];
  Config._rulesOverride = null;
  Config._cache = {};
  Config._memory = {};
  Config._syncQuestionnaires();
  if (rulesPatch) {
    const r = Config.rulesForGrade('יב');
    rulesPatch(r);
    Config._syncQuestionnaires();
    Config.rev++;
  }
  Config._cache.masterRoster = { data: roster, ignoredIds: [], fileName: 'qa.xlsx', uploadedAt: Date.now() };
  Config._invalidateRoster();
  Config._cache.bagrutData = { data: Parser.normalize('bagrut', bagrut, BAGRUT_MAP).rows, fileName: 'b.xlsx', uploadedAt: Date.now() };
  Config._cache.groupsData = { data: Parser.normalize('groups', groups, GROUP_MAP).rows, fileName: 'g.xlsx', uploadedAt: Date.now() };
  Config._cache.sadinData = { data: [], fileName: '', uploadedAt: Date.now() };
  Store.refresh();
}

function bagrutFor(tz, overrides = {}) {
  return Object.entries({ ...BASE_SENIOR, ...overrides })
    .filter(([, val]) => val !== null)
    .map(([code, val]) => ({ tz, code, final: val }));
}

const stu = (n, grade = 'יב', homeroom = 'יב1') => ({
  tz: T(n), firstName: 'חניך' + n, lastName: 'בדיקה', grade, homeroom, track: 'רגילה', className: ''
});

/* =====================================================================
   BE-02: Highest-scoring passing major chosen + all passing majors in
          points-compensation pool with real units (no double-counting)
   ===================================================================== */
{
  // 1) Student with 2 passing majors: CS (first in list) = 60, Physics (later in list) = 98.
  //    Also has 1 severe core fail (History = 30), and English 3u = 60, Math 3u = 60.
  //    Previously: chosen=CS(60) and only CS entered pool -> max pair 60+60=120 < 146 -> compensation FAILED.
  //    Now: chosen=Physics(98) AND both CS(60, 5u) & Physics(98, 5u) enter pool -> 60+98=158 >= 140 (10u) -> PASS!
  const tz1 = T(1);
  // 2) Deterministic tie-breaker: CS = 85, Physics = 85 -> CS (first in list) wins.
  const tz2 = T(2);
  // 3) Verbal pass major only -> still chosen (not dropped).
  const tz3 = T(3);
  // 4) Verbal pass (CS='עבר') + numeric pass (Physics=72) -> numeric Physics wins.
  const tz4 = T(4);

  setupWorld({
    roster: [stu(1), stu(2), stu(3), stu(4)],
    bagrut: [
      ...bagrutFor(tz1, {
        '22283': 30, '22261': 30, // History = 30 (severe)
        // English 3u = 60
        '16381': 60, '16382': 60, '16383': 60, '16387': 60,
        '16471': null, '16483': null, '16486': null,
        // Math 3u = 60
        '35173': 60, '35371': 60, '35372': 60,
        '35471': null, '35472': null,
        // Majors: CS (1st in list) = 60, Physics = 98
        '899371': 60, '36361': 98
      }),
      ...bagrutFor(tz2, { '899371': 85, '36361': 85 }),
      ...bagrutFor(tz3, { '36361': 'עבר' }),
      ...bagrutFor(tz4, { '899371': 'עבר', '36361': 72 })
    ]
  });

  const ev1 = BagrutEngine.evaluate(tz1, { fullMode: true });
  assert.strictEqual(ev1.major.chosen.id, 'physics', 'BE-02: highest-scoring major (Physics 98) must be chosen over first-listed (CS 60)');
  assert.strictEqual(ev1.compensation && ev1.compensation.type, 'points', 'BE-02: points compensation must succeed using all passing majors in pool');
  assert.strictEqual(ev1.tier, 2, 'BE-02: student rescued by points compensation must reach tier 2');
  assert.strictEqual(ev1.totalUnits, 26, 'BE-02: totalUnits stays consistent (10 core + 3 eng + 3 math + 5 cs + 5 phys = 26)');

  const ev2 = BagrutEngine.evaluate(tz2, { fullMode: true });
  assert.strictEqual(ev2.major.chosen.id, 'cs', 'BE-02: equal scores must preserve rules.majors list order as deterministic tie-breaker');

  const ev3 = BagrutEngine.evaluate(tz3, { fullMode: true });
  assert.strictEqual(ev3.major.chosen && ev3.major.chosen.id, 'physics', 'BE-02: verbal pass major must still be chosen when no numeric major exists');

  const ev4 = BagrutEngine.evaluate(tz4, { fullMode: true });
  assert.strictEqual(ev4.major.chosen && ev4.major.chosen.id, 'physics', 'BE-02: numeric passing major must beat verbal pass major');

  // 5) Real units of major used in points compensation (not hardcoded 5):
  //    Major with units=4 (grade 74) + English 3u (grade 73) -> 7u requires 148 -> 74+73=147 < 148 -> must FAIL
  //    (whereas hardcoded 5u would compute 5+3=8u -> requires 146 -> 147 >= 146 -> FALSE PASS!)
  const tz5 = T(5);
  setupWorld({
    roster: [stu(5)],
    bagrut: bagrutFor(tz5, {
      '22283': 30, '22261': 30, // History = 30 (severe)
      '16381': 73, '16382': 73, '16383': 73, '16387': 73,
      '16471': null, '16483': null, '16486': null,
      '35173': 55, '35371': 55, '35372': 55,
      '35471': null, '35472': null,
      '36361': 74
    }),
    rulesPatch: r => {
      r.gates.major.requiredUnits = 4;
      const phys = r.majors.find(m => m.id === 'physics');
      phys.units = 4;
    }
  });
  const ev5 = BagrutEngine.evaluate(tz5, { fullMode: true });
  assert.strictEqual(ev5.compensation, null, 'BE-02: must use real major units (4u + 3u = 7u -> req 148), not hardcoded 5u (8u -> req 146)');
  assert.ok(ev5.blockers.some(b => b.k === 'severe' && b.hard), 'BE-02: severe blocker must remain when real-unit sum is below table requirement');
}

/* =====================================================================
   BE-04: Numeric failing score in Gate 3 -> explicitFail & hard blocker
          even in adaptive mode with inGroup === true; science exemption
          and verbal pass preserved
   ===================================================================== */
{
  const tzPeFail = T(10);
  const tzSocFail = T(11);
  const tzSciExempt = T(12);
  const tzPass = T(13);

  setupWorld({
    roster: [stu(10), stu(11), stu(12), stu(13)],
    bagrut: [
      ...bagrutFor(tzPeFail, { '41083': 40, '43183': 40 }),
      ...bagrutFor(tzSocFail, { '86083': 10 }),
      // 2 science majors (CS + Physics) -> Intro to Science exempt even with missing/failing 43183
      ...bagrutFor(tzSciExempt, { '43183': null, '899371': 80, '36361': 85 }),
      ...bagrutFor(tzPass, { '86083': 3, '41083': 'בוצע', '43183': 70, '82083': 'עמד בדרישות' })
    ],
    groups: [
      { tz: tzPeFail, grade: 'יב', cls: '1', gid: '501', gname: 'חינוך גופני יב1 מורה [501]', teacher: '' },
      { tz: tzPeFail, grade: 'יב', cls: '1', gid: '502', gname: 'מבוא למדעים יב1 מורה [502]', teacher: '' }
    ]
  });

  // Adaptive mode (fullMode: false) with inGroup: true on PE and Science
  const evPe = BagrutEngine.evaluate(tzPeFail, { fullMode: false });
  const peInt = evPe.internals.find(i => i.id === 'pe');
  const sciInt = evPe.internals.find(i => i.id === 'science');
  assert.strictEqual(peInt.inGroup, true, 'Precondition: student is enrolled in PE group');
  assert.strictEqual(peInt.done, false, 'BE-04: PE 40 is not done');
  assert.strictEqual(peInt.explicitFail, true, 'BE-04: PE numeric 40 must be explicitFail');
  assert.strictEqual(sciInt.explicitFail, true, 'BE-04: Science numeric 40 must be explicitFail');
  const peBlocker = evPe.blockers.find(b => b.gate === 3 && b.text.includes('חנ"ג'));
  assert.ok(peBlocker && peBlocker.hard === true && peBlocker.text.startsWith('חסם נכשל'), 'BE-04: numeric fail in Gate 3 must be hard blocker even with inGroup=true in adaptive mode');
  assert.strictEqual(evPe.gates[3], 'fail', 'BE-04: Gate 3 status must be fail');

  // Social involvement numeric 10 (outside 2..4 and < 55)
  const evSoc = BagrutEngine.evaluate(tzSocFail, { fullMode: false });
  const socInt = evSoc.internals.find(i => i.id === 'social');
  assert.strictEqual(socInt.done, false);
  assert.strictEqual(socInt.explicitFail, true, 'BE-04: Social numeric 10 must be explicitFail');
  const socBlocker = evSoc.blockers.find(b => b.gate === 3 && b.text.includes('מעורבות'));
  assert.ok(socBlocker && socBlocker.hard === true && socBlocker.text.startsWith('חסם נכשל'), 'BE-04: Social numeric 10 must emit hard חסם נכשל');

  // Science exemption preserved
  const evExempt = BagrutEngine.evaluate(tzSciExempt, { fullMode: true });
  const exemptSci = evExempt.internals.find(i => i.id === 'science');
  assert.strictEqual(exemptSci.exempt, true, 'BE-04: 2 science majors must still exempt Intro to Science');
  assert.strictEqual(evExempt.gates[3], 'pass', 'BE-04: Gate 3 must pass when exempt via 2 science majors');

  // Verbal pass & Social 2-4 preserved
  const evPass = BagrutEngine.evaluate(tzPass, { fullMode: true });
  assert.strictEqual(evPass.gates[3], 'pass');
  assert.ok(evPass.internals.every(i => i.done && !i.explicitFail), 'BE-04: verbal pass and social 3 must remain done with explicitFail=false');
}

/* =====================================================================
   BE-10: Config-driven borderlineMin and minUnits thresholds
   ===================================================================== */
{
  // Verify defaultBagrutRules sets minUnits: 21 and backfills legacy profiles without overwriting custom values
  assert.strictEqual(Config.rulesForGrade('יב').minUnits, 21, 'BE-10: default minUnits must be 21');
  const legacyProfile = { id: 'old', name: 'ישן', rules: JSON.parse(JSON.stringify(Config.rulesForGrade('יב'))) };
  delete legacyProfile.rules.minUnits;
  const customProfile = { id: 'custom', name: 'מותאם', rules: JSON.parse(JSON.stringify(Config.rulesForGrade('יב'))) };
  customProfile.rules.minUnits = 24;
  const norm = Config.normalizeCohorts({ old: legacyProfile, custom: customProfile }, { '12': 'old', '11': 'custom', '10': 'old' });
  Config._syncQuestionnairesOf(norm.profiles.old.rules);
  Config._syncQuestionnairesOf(norm.profiles.custom.rules);
  assert.strictEqual(norm.profiles.old.rules.minUnits, 21, 'BE-10: legacy profile without minUnits must backfill 21');
  assert.strictEqual(norm.profiles.custom.rules.minUnits, 24, 'BE-10: custom minUnits must never be overwritten');

  // 1) borderlineMin: two hard failing subjects at grade 48 (with compensation disabled so both are hard)
  const tzBorder = T(20);
  const borderBagrut = bagrutFor(tzBorder, { '22283': 48, '22261': 48, '34221': 48, '34225': 48 });

  setupWorld({
    roster: [stu(20)],
    bagrut: borderBagrut,
    rulesPatch: r => { r.allowCompensationRule = false; r.borderlineMin = 50; }
  });
  const evBorderDefault = BagrutEngine.evaluate(tzBorder, { fullMode: true });
  assert.strictEqual(evBorderDefault.tier, 4, 'BE-10: 2 fails at 48 with borderlineMin=50 must classify as tier 4');

  setupWorld({
    roster: [stu(20)],
    bagrut: borderBagrut,
    rulesPatch: r => { r.allowCompensationRule = false; r.borderlineMin = 48; }
  });
  const evBorderLowered = BagrutEngine.evaluate(tzBorder, { fullMode: true });
  assert.strictEqual(evBorderLowered.tier, 3, 'BE-10: 2 fails at 48 with borderlineMin=48 must classify as tier 3');

  // 2) minUnits: student with 21 earned units (10 core + 3 eng + 3 math + 5 phys = 21)
  const tzUnits = T(21);
  const units21Bagrut = bagrutFor(tzUnits, {
    '16381': 80, '16382': 80, '16383': 80, '16387': 80,
    '16471': null, '16483': null, '16486': null,
    '35173': 80, '35371': 80, '35372': 80,
    '35471': null, '35472': null
  });

  setupWorld({
    roster: [stu(21)],
    bagrut: units21Bagrut,
    rulesPatch: r => { r.minUnits = 21; }
  });
  const ev21Ok = BagrutEngine.evaluate(tzUnits, { fullMode: true });
  assert.strictEqual(ev21Ok.totalUnits, 21);
  assert.strictEqual(ev21Ok.tier, 1, 'BE-10: 21 units must pass when minUnits=21');

  setupWorld({
    roster: [stu(21)],
    bagrut: units21Bagrut,
    rulesPatch: r => { r.minUnits = 22; }
  });
  const ev22Block = BagrutEngine.evaluate(tzUnits, { fullMode: true });
  assert.ok(ev22Block.blockers.some(b => b.k === 'units' && b.hard && b.text.includes('22')), 'BE-10: 21 units must trigger hard units blocker referencing 22 when minUnits=22');
  assert.strictEqual(ev22Block.tier, 3, 'BE-10: single hard units blocker must prevent tier 1/2');
}

console.log('bagrut-engine-qa.test.cjs: ALL PASSED (BE-02, BE-04, BE-10)');
