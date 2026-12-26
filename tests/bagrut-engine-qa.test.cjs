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
    'js/bagrutAdvisor.js',
    'js/groupAnalyzer.js'
  ]) {
    vm.runInContext(fs.readFileSync(path.join(root, rel), 'utf8'), ctx, { filename: rel });
  }
  return vm.runInContext('({ Util, Config, Parser, Store, BagrutFacts, BagrutPolicies, BagrutEngine, BagrutAdvisor })', ctx);
}

const { Config, Parser, Store, BagrutFacts, BagrutPolicies, BagrutEngine, BagrutAdvisor } = loadEngineEnv();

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
  '36361': 80, '36371': 80, // physics 5u (both mandatory components)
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
        '899371': 60, '36361': 98, '36371': 98
      }),
      ...bagrutFor(tz2, { '899371': 85, '36361': 85, '36371': 85 }),
      ...bagrutFor(tz3, { '36361': 'עבר', '36371': 'עבר' }),
      ...bagrutFor(tz4, { '899371': 'עבר', '36361': 72, '36371': 72 })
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
      '36361': 74, '36371': 74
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
      ...bagrutFor(tzSciExempt, { '43183': null, '899371': 80, '36361': 85, '36371': 85 }),
      ...bagrutFor(tzPass, { '86083': 3, '41083': 'בוצע', '43183': 70, '82083': 'עמד בדרישות' })
    ],
    groups: [
      { tz: tzPeFail, grade: 'יב', cls: '1', gid: '501', gname: 'חינוך גופני יב1 מורה [501]', teacher: '' },
      { tz: tzPeFail, grade: 'יב', cls: '1', gid: '502', gname: 'מבוא למדעים יב1 מורה [502]', teacher: '' }
    ]
  });

  // Final diploma mode with inGroup: true on PE and Science
  const evPe = BagrutEngine.evaluate(tzPeFail);
  const peInt = evPe.internals.find(i => i.id === 'pe');
  const sciInt = evPe.internals.find(i => i.id === 'science');
  assert.strictEqual(peInt.inGroup, true, 'Precondition: student is enrolled in PE group');
  assert.strictEqual(peInt.done, false, 'BE-04: PE 40 is not done');
  assert.strictEqual(peInt.explicitFail, true, 'BE-04: PE numeric 40 must be explicitFail');
  assert.strictEqual(sciInt.explicitFail, true, 'BE-04: Science numeric 40 must be explicitFail');
  const peBlocker = evPe.blockers.find(b => b.gate === 3 && b.text.includes('חנ"ג'));
  assert.ok(peBlocker && peBlocker.hard === true && peBlocker.text.startsWith('חסם נכשל'), 'BE-04: numeric fail in Gate 3 must be hard blocker even with inGroup=true');
  assert.strictEqual(evPe.gates[3], 'fail', 'BE-04: Gate 3 status must be fail');

  // Social involvement numeric 10 (outside 2..4 and < 55)
  const evSoc = BagrutEngine.evaluate(tzSocFail);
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

/* =====================================================================
   BE-03: Foreign codes present in rules.questionnaires (e.g. disabled
          major/subject or catalog-only) must NOT be silently swallowed
   ===================================================================== */
{
  const tzDisabledMajor = T(30);
  const tzActiveAndTraffic = T(31);

  setupWorld({
    roster: [stu(30), stu(31)],
    bagrut: [
      // Student 30 took Chemistry (37381), which exists in rules.questionnaires, while Chemistry major is disabled
      ...bagrutFor(tzDisabledMajor, { '37381': 85 }),
      // Student 31 took active subjects + non-bagrut traffic education (700181)
      ...bagrutFor(tzActiveAndTraffic, { '700181': 90 })
    ],
    rulesPatch: r => {
      const chem = r.majors.find(m => m.id === 'chemistry');
      if (chem) chem.enabled = false;
      // Also disable chemistry in other cohorts so it doesn't match 'other-cohort'
      Object.values(Config.getCohortProfiles()).forEach(p => {
        const c = p.rules.majors.find(m => m.id === 'chemistry');
        if (c) c.enabled = false;
      });
    }
  });

  const evDis = BagrutEngine.evaluate(tzDisabledMajor, { fullMode: true });
  const hit = evDis.manualReview.foreignCodes.find(f => f.code === '37381');
  assert.ok(hit, 'BE-03: catalogued questionnaire from disabled major must appear in foreignCodes');
  assert.strictEqual(hit.reason, 'disabled-or-unmapped', 'BE-03: catalogued unmapped/disabled code gets reason disabled-or-unmapped');
  assert.strictEqual(evDis.manualReview.required, true, 'BE-03: must trigger manualReview.required');

  const evOk = BagrutEngine.evaluate(tzActiveAndTraffic, { fullMode: true });
  assert.strictEqual(evOk.manualReview.foreignCodes.length, 0, 'BE-03: active questionnaires and 700181 traffic education must not produce false positives');
  assert.strictEqual(evOk.manualReview.required, false);
}

/* =====================================================================
   BE-05: Preserve magenWeight on sync, distinguish cohort/reference/default
          in magenWeightInfo, and mark magenFallback on default-30 derived grades
   ===================================================================== */
{
  setupWorld({ roster: [stu(40)], bagrut: [] });

  // 1) _syncQuestionnairesOf preserves magenWeight when adding missing default catalog entries (e.g. 50 / 0)
  const r = Config.rulesForGrade('יב');
  delete r.questionnaires['819579']; // Robotics: default magenWeight 50
  delete r.questionnaires['43283'];  // Biology internal: default magenWeight 0
  Config._syncQuestionnairesOf(r);
  assert.strictEqual(r.questionnaires['819579'].magenWeight, 50, 'BE-05: _syncQuestionnairesOf must preserve magenWeight=50');
  assert.strictEqual(r.questionnaires['43283'].magenWeight, 0, 'BE-05: _syncQuestionnairesOf must preserve magenWeight=0');

  // 2) Legacy saved cohort without magenWeightsMigrated backfills missing magenWeight without overwriting manual value
  const legacyRules = JSON.parse(JSON.stringify(Config.rulesForGrade('יב')));
  delete legacyRules.magenWeightsMigrated;
  delete legacyRules.questionnaires['36361'].magenWeight;
  legacyRules.questionnaires['36371'].magenWeight = 45; // coordinator manual override
  Config._syncQuestionnairesOf(legacyRules);
  assert.strictEqual(legacyRules.questionnaires['36361'].magenWeight, 30, 'BE-05: legacy missing magenWeight backfilled from defaults');
  assert.strictEqual(legacyRules.questionnaires['36371'].magenWeight, 45, 'BE-05: coordinator manual magenWeight override is never overwritten');
  assert.strictEqual(legacyRules.magenWeightsMigrated, true);

  // 3) magenWeightInfo distinguishes 'cohort', 'reference', and 'default'
  const cohortInfo = Config.magenWeightInfo('35471', r);
  assert.deepStrictEqual({ ...cohortInfo }, { weight: 50, isDefault: false, source: 'cohort' });

  // Upload custom reference catalog with code 899371 (CS, no magenWeight in cohort rules) -> source: 'reference'
  const refParsed = Parser.parseReferenceCatalogCsv('סמל שאלון,שם שאלון,משקל מגן 9501\n899371,מדעי המחשב,40\n', { fileName: 'ref.csv' });
  assert.strictEqual(refParsed.ok, true);
  assert.strictEqual(Config.setReferenceCatalog(refParsed).ok, true);
  const refInfo = Config.magenWeightInfo('899371', r);
  assert.deepStrictEqual({ ...refInfo }, { weight: 40, isDefault: false, source: 'reference' });

  // Unknown code with no cohort or reference magenWeight -> falls back to default 30
  const defInfo = Config.magenWeightInfo('998877', r);
  assert.deepStrictEqual({ ...defInfo }, { weight: 30, isDefault: true, source: 'default' });

  // 4) Parser.resolveAttempt marks magenFallback: true ONLY when derived falls back to default
  const derivedDefault = Parser.resolveAttempt('', 60, 100, '998877', r);
  assert.strictEqual(derivedDefault.derived, true);
  assert.strictEqual(derivedDefault.magenFallback, true, 'BE-05: derived score using default 30 must set magenFallback=true');
  assert.strictEqual(derivedDefault.cls.num, 72);

  const derivedKnown = Parser.resolveAttempt('', 60, 100, '35471', r);
  assert.strictEqual(derivedKnown.derived, true);
  assert.strictEqual(derivedKnown.magenFallback, undefined, 'BE-05: derived score using cohort magenWeight must NOT set magenFallback');
  assert.strictEqual(derivedKnown.cls.num, 80);

  const officialFinal = Parser.resolveAttempt(88, 60, 100, '998877', r);
  assert.strictEqual(officialFinal.derived, false);
  assert.strictEqual(officialFinal.magenFallback, undefined, 'BE-05: official Mashov final score must NEVER set magenFallback');
  assert.strictEqual(officialFinal.cls.num, 88);

  Config.resetReferenceCatalog();
}

/* =====================================================================
   BE-07: Remove weight<=30 heuristic in _backfillInternalFlags & harden
          isInternalComp (including 'הערכה חלופית' / 'תלקיט')
   ===================================================================== */
{
  setupWorld({ roster: [stu(50)], bagrut: [] });
  const refParsed = Parser.parseReferenceCatalogCsv(
    'סמל שאלון,שם שאלון,סוג היבחנות\n95001,בדיקת מילון פנימית,פנימי\n95002,בדיקת מילון חיצונית,חיצוני\n',
    { fileName: 'ref-int.csv' }
  );
  assert.strictEqual(Config.setReferenceCatalog(refParsed).ok, true);

  const legacy = JSON.parse(JSON.stringify(Config.rulesForGrade('יב')));
  delete legacy.internalFlagsMigrated;
  // Strip internal from English 4/5 oral (weight 20%, external)
  legacy.coreSubjects.find(s => s.id === 'english').levels['4'].forEach(c => { delete c.internal; });
  legacy.coreSubjects.find(s => s.id === 'english').levels['5'].forEach(c => { delete c.internal; });
  // Add custom subject with:
  // - unknown external code at weight 20% (must become false, NOT true!)
  // - code matched in reference catalog as internal (95001, weight 50%) -> true
  // - code matched in reference catalog as external (95002, weight 20%) -> false
  // - component named 'הערכה חלופית' -> true
  // - component with catalog name 'תלקיט' -> true
  legacy.questionnaires['95004'] = { name: 'תלקיט שנתי', expectedGrade: 'יב' };
  legacy.coreSubjects.push({
    id: 'be07_test',
    name: 'בדיקת פנימי',
    units: 2,
    keywords: ['בדיקת פנימי'],
    enabled: true,
    components: [
      { enabled: true, codes: ['95000'], weight: 20, expectedGrade: 'יב' },
      { enabled: true, codes: ['95001'], weight: 50, expectedGrade: 'יב' },
      { enabled: true, codes: ['95002'], weight: 20, expectedGrade: 'יב' },
      { enabled: true, codes: ['95003'], weight: 30, label: 'הערכה חלופית', expectedGrade: 'יב' },
      { enabled: true, codes: ['95004'], weight: 25, expectedGrade: 'יב' }
    ]
  });

  Config._backfillInternalFlags(legacy);
  const eng4Oral = legacy.coreSubjects.find(s => s.id === 'english').levels['4'].find(c => c.codes.includes('16486'));
  const eng5Oral = legacy.coreSubjects.find(s => s.id === 'english').levels['5'].find(c => c.codes.includes('16586'));
  assert.strictEqual(eng4Oral.internal, false, 'BE-07: English 4u oral 16486 (20%) must be internal:false');
  assert.strictEqual(eng5Oral.internal, false, 'BE-07: English 5u oral 16586 (20%) must be internal:false');

  const comps = legacy.coreSubjects.find(s => s.id === 'be07_test').components;
  assert.strictEqual(comps[0].internal, false, 'BE-07: unknown custom code with weight 20% must default to internal:false (no weight heuristic)');
  assert.strictEqual(comps[1].internal, true, 'BE-07: reference catalog internal:true overrides default even at weight 50%');
  assert.strictEqual(comps[2].internal, false, 'BE-07: reference catalog internal:false respected at weight 20%');
  assert.strictEqual(comps[3].internal, true, 'BE-07: explicit label "הערכה חלופית" detected as internal:true');
  assert.strictEqual(comps[4].internal, true, 'BE-07: explicit catalog name "תלקיט" detected as internal:true');

  // BagrutFacts.isInternalComp recognizes 'הערכה חלופית' and 'תלקיט' on unflagged components, never weight
  assert.strictEqual(BagrutFacts.isInternalComp({ codes: ['95003'], weight: 30, label: 'הערכה חלופית' }), true);
  assert.strictEqual(BagrutFacts.isInternalComp({ codes: ['95000'], weight: 20 }), false);

  // Config.upsertComponent always persists explicit boolean internal even if omitted
  const up = Config.upsertComponent('core', 'history', '', null, { codes: ['95099'], weight: 20 });
  assert.strictEqual(up.ok, true);
  const inserted = Config.editRules().coreSubjects.find(s => s.id === 'history').components.find(c => c.codes.includes('95099'));
  assert.strictEqual(inserted.internal, false, 'BE-07: upsertComponent must persist explicit boolean internal=false when omitted');

  Config.resetReferenceCatalog();
}

/* =====================================================================
   BE-06: Remove 5-unit heuristic from "מצטיינים" / "הקבצה א" and flag
          conflicting level groups instead of arbitrarily picking first
   ===================================================================== */
{
  const tzNoGuess = T(60);
  const tzExplicit = T(61);
  const tzConflict = T(62);

  setupWorld({
    roster: [stu(60), stu(61), stu(62)],
    bagrut: [
      // Give basic bagrut records (no math/english questionnaires) so bagrutLoaded=true
      { tz: tzNoGuess, code: '22283', final: 80 },
      { tz: tzExplicit, code: '22283', final: 80 },
      { tz: tzConflict, code: '22283', final: 80 }
    ],
    groups: [
      { tz: tzNoGuess, grade: 'יב', cls: '1', gid: '601', gname: 'מתמטיקה הקבצה א יב1 מורה [601]', teacher: '' },
      { tz: tzNoGuess, grade: 'יב', cls: '1', gid: '602', gname: 'אנגלית מצטיינים יב1 מורה [602]', teacher: '' },
      { tz: tzExplicit, grade: 'יב', cls: '1', gid: '603', gname: 'מתמטיקה 5 יח"ל יב1 מורה [603]', teacher: '' },
      { tz: tzExplicit, grade: 'יב', cls: '1', gid: '604', gname: 'אנגלית רמה 5 יב1 מורה [604]', teacher: '' },
      // Conflict: student 62 enrolled in BOTH 4-unit and 5-unit Math groups
      { tz: tzConflict, grade: 'יב', cls: '1', gid: '605', gname: 'מתמטיקה 4 יח"ל יב1 מורה א [605]', teacher: '' },
      { tz: tzConflict, grade: 'יב', cls: '1', gid: '606', gname: 'מתמטיקה 5 יח"ל יב1 מורה ב [606]', teacher: '' }
    ]
  });

  const mathDef = Config.rulesForGrade('יב').coreSubjects.find(s => s.id === 'math');
  const engDef = Config.rulesForGrade('יב').coreSubjects.find(s => s.id === 'english');

  // 1) "הקבצה א" and "מצטיינים" do NOT set g.units = '5' -> defaultLevel '4' applies
  assert.strictEqual(Store.groups.get('601').units, null, 'BE-06: "מתמטיקה הקבצה א" must not infer 5 units');
  assert.strictEqual(Store.groups.get('602').units, null, 'BE-06: "אנגלית מצטיינים" must not infer 5 units');
  assert.strictEqual(BagrutFacts.levelChoice(tzNoGuess, mathDef).source, 'default');
  assert.strictEqual(BagrutFacts.levelChoice(tzNoGuess, engDef).source, 'default');

  // 2) Explicit "5 יח\"ל" and "רמה 5" ARE recognized as 5 units
  assert.strictEqual(Store.groups.get('603').units, '5', 'BE-06: "מתמטיקה 5 יח\\"ל" must be detected as 5 units');
  assert.strictEqual(Store.groups.get('604').units, '5', 'BE-06: "אנגלית רמה 5" must be detected as 5 units');
  assert.deepStrictEqual({ ...BagrutFacts.levelChoice(tzExplicit, mathDef) }, { level: '5', source: 'group' });
  assert.deepStrictEqual({ ...BagrutFacts.levelChoice(tzExplicit, engDef) }, { level: '5', source: 'group' });

  // 3) Conflicting groups (4u and 5u): does NOT arbitrarily accept 'group', raises groupLevelConflict & manualReview
  const conflictChoice = BagrutFacts.levelChoice(tzConflict, mathDef);
  assert.notStrictEqual(conflictChoice.source, 'group', 'BE-06: conflicting level groups must not silently pick the first group');
  assert.deepStrictEqual([...conflictChoice.groupLevelConflict], ['4', '5'], 'BE-06: must report sorted conflicting levels [4, 5]');
  const evConflict = BagrutEngine.evaluate(tzConflict, { fullMode: true });
  assert.strictEqual(evConflict.manualReview.required, true, 'BE-06: conflicting level groups must trigger manualReview.required');
  assert.ok(evConflict.manualReview.reasons.some(r => r.includes('מתמטיקה') && r.includes('4/5')), 'BE-06: conflict reason surfaced in manualReview');

  // Manual level selection resolves the conflict cleanly
  assert.strictEqual(Config.setSubjectLevel(tzConflict, 'math', '5').ok, true);
  assert.strictEqual(BagrutFacts.levelChoice(tzConflict, mathDef).groupLevelConflict, undefined);
  assert.strictEqual(BagrutEngine.evaluate(tzConflict, { fullMode: true }).manualReview.required, false);
}

/* =====================================================================
   BE-08: Store.bestOf precedence — passing num > pass > failing num
          (and 0 never overrides pass or hides block)
   ===================================================================== */
{
  const mk = val => {
    const res = Parser.resolveAttempt(val, '', '', '22261');
    return { final: String(val), shown: res.shown, scoreRaw: res.shown, cls: res.cls, partial: res.partial };
  };

  // [0, pass] -> pass wins over numeric 0
  const zeroAndPass = Store.bestOf([mk(0), mk('עבר')], 55);
  assert.deepStrictEqual({ ...zeroAndPass }, { kind: 'pass' }, 'BE-08: pass must beat numeric 0');

  // [40, pass] -> pass wins over failing numeric 40
  const failNumAndPass = Store.bestOf([mk(40), mk('בוצע')], 55);
  assert.deepStrictEqual({ ...failNumAndPass }, { kind: 'pass' }, 'BE-08: pass must beat failing numeric < passGrade');

  // [82, pass] -> passing numeric 82 wins over pass
  const passNumAndPass = Store.bestOf([mk(82), mk('עבר')], 55);
  assert.deepStrictEqual({ ...passNumAndPass }, { kind: 'num', num: 82 }, 'BE-08: passing numeric >= passGrade must beat verbal pass');

  // [0, block] -> block is preserved, NOT swallowed by 0
  const zeroAndBlock = Store.bestOf([mk(0), mk('חסם')], 55);
  assert.deepStrictEqual({ ...zeroAndBlock }, { kind: 'fail', block: true }, 'BE-08: block must survive alongside numeric 0');

  // [0] alone -> stays numeric 0 (fails without points compensation)
  const zeroOnly = Store.bestOf([mk(0)], 55);
  assert.deepStrictEqual({ ...zeroOnly }, { kind: 'num', num: 0 }, 'BE-08: standalone numeric 0 stays kind=num, num=0');

  // End-to-end check: student with 0 + חסם on History external gets bagrut-block blocker
  const tzBlock = T(70);
  setupWorld({
    roster: [stu(70)],
    bagrut: [
      ...bagrutFor(tzBlock, { '22261': null }),
      { tz: tzBlock, code: '22261', final: 0, moed: 'קיץ' },
      { tz: tzBlock, code: '22261', final: 'חסם', moed: 'חורף' }
    ]
  });
  const evBlock = BagrutEngine.evaluate(tzBlock, { fullMode: true });
  assert.ok(evBlock.blockers.some(b => b.k === 'bagrut-block' && b.hard), 'BE-08: 0 + חסם must preserve bagrut-block in BagrutEngine');
}

/* =====================================================================
   BE-09: Extended FAIL_RE statuses + non-blocking warning on unrecognized
          text values in Bagrut grade columns (zero PII)
   ===================================================================== */
{
  for (const text of ['נפסל', 'פסול', 'חשד להעתקה', 'מעוכב', 'אי זכאות', 'אי-זכאות', 'אי־זכאות']) {
    const c = Parser.classify(text);
    assert.strictEqual(c.kind, 'fail', `BE-09: classify("${text}") must be fail, got ${c.kind}`);
  }
  // Existing non-fail semantics preserved
  assert.strictEqual(Parser.classify('לא נבחן').kind, 'none');
  assert.strictEqual(Parser.classify('פטור').exempt, true);
  assert.strictEqual(Parser.classify('חסם').block, true);

  // Unrecognized non-empty grade text triggers non-blocking import warning without PII
  const norm = Parser.normalize('bagrut', [
    { tz: T(80), code: '22261', final: 'בהמתנה לוועדה', exam: '', sub: '' },
    { tz: T(81), code: '22261', final: '-', exam: '', sub: '' },
    { tz: T(82), code: '22261', final: 'נפסל', exam: '', sub: '' }
  ], BAGRUT_MAP);
  assert.strictEqual(norm.rows.length, 3, 'BE-09: import must stay non-blocking');
  assert.strictEqual(norm.rows[0].cls.kind, 'none');
  assert.strictEqual(norm.rows[2].cls.kind, 'fail');
  assert.strictEqual(norm.warnings.length, 1, 'BE-09: unrecognized text must emit exactly one summary warning (ignoring "-" and "נפסל")');
  assert.ok(norm.warnings[0].includes('בהמתנה לוועדה'), 'BE-09: warning includes unrecognized token sample');
  assert.ok(!norm.warnings[0].includes(T(80)), 'BE-09: warning must never leak student ID / PII');
}

/* =====================================================================
   BE-01 + BE-13: Component-based majors — all-or-nothing coupling,
                  real weighted average, 8/10u & optional extensions,
                  and non-destructive legacy migration
   ===================================================================== */
{
  // 1) All-or-nothing coupling: student with ONLY 1 of 2 mandatory components
  //    (e.g. Biology 30% bioheker 43283=95 without 55% exam 43381, OR Physics 36361=90 without 36371)
  //    -> complete=false, 0 earned units, fails Gate 2, NOT eligible, NOT in compensation pool.
  const tzBioPartial = T(90);
  const tzPhysPartial = T(91);
  setupWorld({
    roster: [stu(90), stu(91)],
    bagrut: [
      ...bagrutFor(tzBioPartial, { '36361': null, '36371': null, '43283': 95 }),
      ...bagrutFor(tzPhysPartial, {
        '22283': 30, '22261': 30,
        '16381': 60, '16382': 60, '16383': 60, '16387': 60,
        '16471': null, '16483': null, '16486': null,
        '35173': 60, '35371': 60, '35372': 60,
        '35471': null, '35472': null,
        '36361': 95, '36371': null
      })
    ]
  });

  const evBioPart = BagrutEngine.evaluate(tzBioPartial, { fullMode: true });
  const bioCand = evBioPart.major.cands.find(c => c.id === 'biology');
  assert.ok(bioCand && bioCand.complete === false, 'BE-01: partial Biology (only 30% internal) must have complete=false');
  assert.strictEqual(evBioPart.major.chosen, null, 'BE-01: partial major must NOT pass Gate 2');
  assert.strictEqual(evBioPart.gates[2], 'fail', 'BE-01: Gate 2 must fail when major is incomplete');
  assert.strictEqual(evBioPart.totalUnits, 18, 'BE-01: incomplete major must award 0 earned units (10 core + 4 eng + 4 math = 18)');
  assert.ok(evBioPart.tier >= 3, 'BE-01: student with incomplete major must NOT be eligible');
  assert.ok(bioCand.missingComponents.length === 1 && bioCand.missingComponents[0].codes.includes('43381'), 'BE-01: missingComponents exposes missing mandatory exam');

  const evPhysPart = BagrutEngine.evaluate(tzPhysPartial, { fullMode: true });
  const physCand = evPhysPart.major.cands.find(c => c.id === 'physics');
  assert.strictEqual(physCand.complete, false, 'BE-01: Physics with only 36361 (missing 36371) must be incomplete');
  assert.strictEqual(evPhysPart.major.chosen, null);
  assert.strictEqual(evPhysPart.compensation, null, 'BE-01: incomplete major (95) must NOT enter points-compensation pool');
  assert.strictEqual(evPhysPart.totalUnits, 14, 'BE-01: incomplete Physics awards 0 units (8 passing core + 3 eng + 3 math = 14)');

  // 2) Real weighted average (70% / 30% in Business: 839381 [70%] + 839283 [30%])
  //    Case A: ext=50, int=100 -> 50*0.7 + 100*0.3 = 65 -> PASS (not 75 equal avg)
  //    Case B: ext=35, int=90  -> 35*0.7 + 90*0.3 = 51.5 -> rounded 52 -> FAIL (whereas equal avg would be 62.5 PASS!)
  const tzBizPass = T(92);
  const tzBizFail = T(93);
  setupWorld({
    roster: [stu(92), stu(93)],
    bagrut: [
      ...bagrutFor(tzBizPass, { '36361': null, '36371': null, '839381': 50, '839283': 100 }),
      ...bagrutFor(tzBizFail, { '36361': null, '36371': null, '839381': 35, '839283': 90 })
    ]
  });
  const evBizPass = BagrutEngine.evaluate(tzBizPass, { fullMode: true });
  const bizPass = evBizPass.major.cands.find(c => c.id === 'business');
  assert.strictEqual(bizPass.complete, true);
  assert.strictEqual(Math.round(bizPass.adj), 65, 'BE-01: 70/30 weighted Business score must be 65 (not 75 equal avg)');
  assert.strictEqual(bizPass.status, 'pass');
  assert.strictEqual(evBizPass.tier, 1);

  const evBizFail = BagrutEngine.evaluate(tzBizFail, { fullMode: true });
  const bizFail = evBizFail.major.cands.find(c => c.id === 'business');
  assert.strictEqual(bizFail.complete, true);
  assert.strictEqual(Math.round(bizFail.adj), 52, 'BE-01: 35*0.7 + 90*0.3 = 51.5 -> 52 (FAIL, not 63 equal avg)');
  assert.strictEqual(bizFail.status, 'fail');
  assert.strictEqual(evBizFail.gates[2], 'fail');

  // 3) 8 & 10-unit majors:
  //    (a) Direct units: 10 major -> complete & pass grants 10 units
  const tz10Direct = T(94);
  setupWorld({
    roster: [stu(94)],
    bagrut: bagrutFor(tz10Direct, { '36361': null, '36371': null, '899371': 85 }),
    rulesPatch: r => {
      const cs = r.majors.find(m => m.id === 'cs');
      cs.units = 10;
    }
  });
  const ev10Direct = BagrutEngine.evaluate(tz10Direct, { fullMode: true });
  assert.strictEqual(ev10Direct.major.chosen.units, 10, 'BE-13: direct 10-unit major grants 10 units');
  assert.strictEqual(ev10Direct.totalUnits, 28, 'BE-13: 10 core + 4 eng + 4 math + 10 cs = 28 units');

  //    (b) Base 5-unit major + optional +5 extension component (total 10u):
  //        - tzExtPass: base complete (pass) + extension pass -> 10u, no foreign code!
  //        - tzExtFail: base complete (pass) + extension fail/missing -> 5u (base still passes!)
  //        - tzExtBaseIncomplete: base incomplete + extension pass -> 0u (all-or-nothing on base!)
  const tzExtPass = T(95), tzExtFail = T(96), tzExtBaseInc = T(97);
  setupWorld({
    roster: [stu(95), stu(96), stu(97)],
    bagrut: [
      ...bagrutFor(tzExtPass, { '36361': 80, '36371': 80, '36999': 90 }),
      ...bagrutFor(tzExtFail, { '36361': 80, '36371': 80, '36999': 40 }),
      ...bagrutFor(tzExtBaseInc, { '36361': 80, '36371': null, '36999': 95 })
    ],
    rulesPatch: r => {
      const phys = r.majors.find(m => m.id === 'physics');
      phys.components.push({
        id: 'ext5', name: 'פרויקט הרחבה +5 יח"ל', codes: ['36999'], weight: 0,
        internal: false, optional: true, extraUnits: 5, enabled: true, expectedGrade: 'יב'
      });
    }
  });

  const evExtPass = BagrutEngine.evaluate(tzExtPass, { fullMode: true });
  const cExtPass = evExtPass.major.cands.find(c => c.id === 'physics');
  assert.strictEqual(cExtPass.baseUnits, 5);
  assert.strictEqual(cExtPass.extraUnits, 5);
  assert.strictEqual(cExtPass.units, 10, 'BE-13: base 5 + passing optional +5 grants 10 units');
  assert.strictEqual(evExtPass.totalUnits, 28, 'BE-13: 10 core + 4 eng + 4 math + 10 phys = 28');
  assert.strictEqual(evExtPass.manualReview.foreignCodes.length, 0, 'BE-13: optional extension code must NOT trigger foreign code false positive');

  const evExtFail = BagrutEngine.evaluate(tzExtFail, { fullMode: true });
  const cExtFail = evExtFail.major.cands.find(c => c.id === 'physics');
  assert.strictEqual(cExtFail.status, 'pass', 'BE-13: failing optional extension must NOT fail base major');
  assert.strictEqual(cExtFail.extraUnits, 0);
  assert.strictEqual(cExtFail.units, 5, 'BE-13: base major stays 5 units when optional extension fails');
  assert.strictEqual(evExtFail.totalUnits, 23);

  const evExtBaseInc = BagrutEngine.evaluate(tzExtBaseInc, { fullMode: true });
  const cExtBaseInc = evExtBaseInc.major.cands.find(c => c.id === 'physics');
  assert.strictEqual(cExtBaseInc.complete, false);
  assert.strictEqual(cExtBaseInc.extraUnits, 0, 'BE-13: passing extension grants 0 extraUnits when base major is incomplete');
  assert.strictEqual(evExtBaseInc.totalUnits, 18, 'BE-13: incomplete base major grants 0 units even when optional extension passed');

  // 4) Non-destructive migration of legacy cohort without major components:
  //    preserves enabled:false, expectedGrade, and coordinator custom code without losing it
  const legacyCohort = JSON.parse(JSON.stringify(Config.rulesForGrade('יב')));
  delete legacyCohort.majorComponentsMigrated;
  legacyCohort.majors.forEach(m => {
    delete m.components;
    delete m.units;
    m.codeMode = m.id === 'philosophy' ? 'all' : 'any';
  });
  const legacyPhys = legacyCohort.majors.find(m => m.id === 'physics');
  legacyPhys.codes = ['36361', '36371', '36991']; // coordinator added custom code 36991
  legacyPhys.expectedGrade = 'יא';
  const legacyChem = legacyCohort.majors.find(m => m.id === 'chemistry');
  legacyChem.enabled = false;

  const migrated = Config.normalizeCohorts(
    { old: { id: 'old', name: 'ישן', rules: legacyCohort } },
    { '12': 'old', '11': 'old', '10': 'old' }
  );
  const mr = migrated.profiles.old.rules;
  const mPhys = mr.majors.find(m => m.id === 'physics');
  const mChem = mr.majors.find(m => m.id === 'chemistry');
  assert.strictEqual(mr.majorComponentsMigrated, true);
  assert.strictEqual(mPhys.units, 5, 'BE-13 migration: units backfilled to 5');
  assert.ok(Array.isArray(mPhys.components) && mPhys.components.length === 2, 'BE-13 migration: physics receives explicit 2 components');
  assert.ok(mPhys.codes.includes('36991'), 'BE-13 migration: coordinator custom code 36991 is preserved in m.codes');
  assert.ok(mPhys.components.some(c => c.codes.includes('36991')), 'BE-13 migration: coordinator custom code 36991 is preserved in components');
  assert.strictEqual(mPhys.expectedGrade, 'יא', 'BE-13 migration: expectedGrade preserved');
  assert.strictEqual(mChem.enabled, false, 'BE-13 migration: enabled:false preserved');
}

/* =====================================================================
   BE-18 Phase A: Decouple screens/signals/overview/rules from adaptive
                  pace and lock eligibility verdicts to Grade 12 bagrutView;
                  ProfileView is strictly facts-only across ALL grades (incl. י"ב)
   ===================================================================== */
{
  const loadView = (rel, extraCtx = {}) => {
    const dom = new Map();
    const mkEl = (id = '') => {
      const el = {
        id,
        innerHTML: '',
        textContent: '',
        hidden: false,
        disabled: false,
        value: '',
        dataset: {},
        classList: {
          _s: new Set(),
          add(...c) { c.forEach(x => this._s.add(x)); },
          remove(...c) { c.forEach(x => this._s.delete(x)); },
          toggle(c, on) { if (on === undefined) { if (this._s.has(c)) this._s.delete(c); else this._s.add(c); } else if (on) this._s.add(c); else this._s.delete(c); },
          contains(c) { return this._s.has(c); }
        },
        querySelector: () => null,
        querySelectorAll: () => [],
        insertAdjacentHTML(_pos, html) { this.innerHTML += html; },
        addEventListener() {},
        setAttribute() {},
        remove() {}
      };
      if (id) dom.set(id, el);
      return el;
    };
    ['panel-profile', 'profNav', 'profHeader', 'profSelect', 'profTraffic', 'profName', 'profMeta', 'profBadges', 'profBody', 'excOpen', 'profBack', 'profFindBtn', 'profStepper', 'profPrev', 'profNext', 'profPos', 'qualityDetails', 'setBadgeData', 'staleSourcesPill'].forEach(mkEl);
    const header = dom.get('profHeader');
    const actionsBox = mkEl('profActions');
    header.querySelector = sel => sel === '.profile-360-actions' ? actionsBox : null;

    const store = new Map();
    const vctx = {
      console, Math, Date, Map, Set, JSON, Array, Object, String, Number, Boolean, RegExp, Promise, isFinite, parseFloat, parseInt,
      Intl, TextEncoder, TextDecoder,
      setTimeout: () => 1, clearTimeout() {},
      localStorage: {
        getItem: k => store.has(k) ? store.get(k) : null,
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: k => store.delete(k)
      },
      CustomEvent: function (name, init) { this.type = name; this.detail = init && init.detail; },
      dispatchEvent() {}, addEventListener() {},
      document: {
        getElementById: id => dom.get(id) || null,
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener() {}
      },
      UI: {
        esc: s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
        signalBadge: id => `[badge:${id}]`
      },
      ...extraCtx
    };
    vctx.window = vctx;
    vctx.globalThis = vctx;
    vm.createContext(vctx);
    for (const file of [
      'js/config.js',
      'js/parser.js',
      'js/bagrutFacts.js',
      'js/bagrutPolicies.js',
      'js/bagrutEngine.js',
      'js/groupAnalyzer.js',
      'js/signalEngine.js',
      rel
    ]) {
      vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), vctx, { filename: file });
    }
    const exportsObj = vm.runInContext('({ Config, Util, Parser, Store, GroupAnalyzer, BagrutFacts, BagrutPolicies, BagrutEngine, SignalEngine })', vctx);
    Object.assign(vctx, exportsObj);
    vctx.Config._write = () => ({ ok: true });
    vctx.Config._storePut = async () => ({ ok: true });
    vctx.Config._storeDelete = async () => {};
    vctx.Config.data = vctx.Config.defaults();
    vctx.Config._activeCohort = vctx.Config.data.gradeCohortMap['12'];
    vctx.Config._syncQuestionnaires();
    return { vctx, dom, actionsBox };
  };

  // 1) ProfileView renders Grade 12, Grade 11 and Grade 10 strictly as facts-only (never calls BagrutEngine.evaluate or reverseNeed)
  const { vctx: pCtx, dom: pDom, actionsBox } = loadView('js/views/profileView.js');
  const normR = pCtx.Config.normalizeRosterRows([
    { tz: T(301), firstName: 'חניך', lastName: 'יב', grade: 'יב', homeroom: 'יב1', track: 'רגילה' },
    { tz: T(302), firstName: 'חניך', lastName: 'יא', grade: 'יא', homeroom: 'יא1', track: 'רגילה' },
    { tz: T(303), firstName: 'חניך', lastName: 'י', grade: 'י', homeroom: 'י1', track: 'רגילה' }
  ]);
  const bRows = pCtx.Parser.normalize('bagrut', [
    ...bagrutFor(T(301), { '22283': null, '22261': 40, '999991': 88 }),
    { tz: T(302), code: '22283', final: 75 },
    { tz: T(303), code: '16382', final: 82 }
  ], BAGRUT_MAP).rows;
  pCtx.Config._cache = {
    masterRoster: { data: normR.rows, ignoredIds: [], fileName: 'r.xlsx', uploadedAt: Date.now() },
    bagrutData: { data: bRows, fileName: 'b.xlsx', uploadedAt: Date.now() }
  };
  pCtx.Config._invalidateRoster();
  pCtx.Store.refresh();

  let engineCalls = 0, reverseCalls = 0;
  pCtx.BagrutEngine.evaluate = () => { engineCalls++; throw new Error('ProfileView must never call BagrutEngine.evaluate'); };
  pCtx.BagrutPolicies.reverseNeed = () => { reverseCalls++; throw new Error('ProfileView must never call BagrutPolicies.reverseNeed'); };
  pCtx.BagrutAdvisor = { compTip: () => { throw new Error('ProfileView must never call BagrutAdvisor.compTip'); } };

  const profApp = {
    state: { tab: 'profile', profileTz: T(301), profTab: 'bagrut', profile: { activeTab: 'bagrut', sadinTab: 'events', openSections: {}, sectionsTz: '' }, navOrigin: null },
    sortTrainees: list => list.slice(),
    trackOf: t => t.track || 'רגילה',
    overrideBadge: () => '',
    studentMapModel: () => ({ tiles: [] }),
    getEval: () => { throw new Error('ProfileView must never call App.getEval'); },
    ...pCtx.ProfileView
  };

  for (const [tz, grade] of [[T(301), 'יב'], [T(302), 'יא'], [T(303), 'י']]) {
    profApp.state.profileTz = tz;
    actionsBox.innerHTML = '';
    profApp.renderTrainee360Inner();
    assert.strictEqual(engineCalls, 0, `BE-18: ProfileView (${grade}) must not call BagrutEngine.evaluate`);
    assert.strictEqual(reverseCalls, 0, `BE-18: ProfileView (${grade}) must not call BagrutPolicies.reverseNeed`);
    assert.strictEqual(pDom.get('profBadges').innerHTML, '', `BE-18: ProfileView (${grade}) must not render any eligibility status badge`);
    assert.strictEqual(pDom.get('excOpen').hidden, true, `BE-18: ProfileView (${grade}) hides legacy exception override button`);
    assert.ok(!pDom.get('profBody').innerHTML.includes('נדרשת החלטת רכזת'), `BE-18: ProfileView (${grade}) must not display coordinator verdict`);
    assert.ok(!pDom.get('profBody').innerHTML.includes('קיזוז'), `BE-18: ProfileView (${grade}) must not display compensation verdicts`);
    if (grade === 'יב') {
      assert.ok(actionsBox.innerHTML.includes('פתח בבירור זכאות י״ב'), 'BE-18: Grade 12 profile offers neutral navigation link to Grade 12 eligibility');
      assert.ok(pDom.get('profBody').innerHTML.includes('999991'), 'BE-18: Grade 12 profile shows unmapped questionnaire as a pure fact');
    } else {
      assert.ok(!actionsBox.innerHTML.includes('פתח בבירור זכאות י״ב'), `BE-18: ${grade} profile has no Grade 12 eligibility button`);
    }
  }

  // 2) SignalEngine emits NO paceStatus / bagrut.* signals for Grade 10/11 and skips BagrutEngine.evaluate for juniors
  const { vctx: sCtx } = loadView('js/views/overviewView.js');
  const sNorm = sCtx.Config.normalizeRosterRows([
    { tz: T(311), firstName: 'יב', lastName: 'טסט', grade: 'יב', homeroom: 'יב1', track: 'רגילה' },
    { tz: T(312), firstName: 'יא', lastName: 'טסט', grade: 'יא', homeroom: 'יא1', track: 'רגילה' },
    { tz: T(313), firstName: 'י', lastName: 'טסט', grade: 'י', homeroom: 'י1', track: 'רגילה' }
  ]);
  const sBagrut = sCtx.Parser.normalize('bagrut', [
    ...bagrutFor(T(311), { '999992': 70 }),
    { tz: T(312), code: '22283', final: 40 },
    { tz: T(313), code: '16382', final: 30 }
  ], BAGRUT_MAP).rows;
  sCtx.Config._cache = {
    masterRoster: { data: sNorm.rows, ignoredIds: [], fileName: 'r.xlsx', uploadedAt: Date.now() },
    bagrutData: { data: sBagrut, fileName: 'b.xlsx', uploadedAt: Date.now() }
  };
  sCtx.Config._invalidateRoster();
  sCtx.Store.refresh();

  const evaluatedTzs = [];
  const origEval = sCtx.BagrutEngine.evaluate;
  sCtx.BagrutEngine.evaluate = (tz, opts) => {
    evaluatedTzs.push({ tz, fullMode: !!(opts && opts.fullMode) });
    return origEval(tz, opts);
  };
  const allSig = sCtx.SignalEngine.computeAll({ fullMode: false });
  assert.deepStrictEqual(evaluatedTzs, [{ tz: T(311), fullMode: true }], 'BE-18: SignalEngine only evaluates Grade 12 (always fullMode: true), never Grade 10/11');
  for (const jTz of [T(312), T(313)]) {
    const jSig = allSig.byTz.get(jTz);
    assert.strictEqual(jSig.ev, null, 'BE-18: Junior signal carries ev: null');
    assert.ok(!jSig.pedagogical.some(f => f.family === 'bagrut'), 'BE-18: Junior signal emits zero bagrut eligibility flags');
  }
  assert.ok(allSig.byTz.get(T(311)).pedagogical.some(f => f.family === 'bagrut'), 'BE-18: Grade 12 signal retains bagrut status');

  // 3) OverviewView and RulesView detect unmapped foreignCodes directly via BagrutFacts without calling BagrutEngine.evaluate
  sCtx.BagrutEngine.evaluate = () => { throw new Error('Overview/Rules must never invoke BagrutEngine.evaluate'); };
  const ovApp = {
    state: { filters: { grade: 'all', cls: 'all', track: 'all', q: '' } },
    sortTrainees: list => list.slice(),
    placementAnomaliesModel: () => ({ rows: [], total: 0, studentsCount: 0, byCategory: { missing: 0, duplicate: 0, suspect: 0 }, byTrainee: new Map() }),
    sadinSummary: () => ({ avg: null, cleanCount: 0 }),
    ...sCtx.OverviewView
  };
  const ovModel = ovApp.overviewModel();
  assert.strictEqual(ovModel.hasUnmappedCodes, true, 'BE-18: OverviewView detects unlisted foreign code directly via BagrutFacts');

  const { vctx: rCtx, dom: rDom } = loadView('js/views/rulesView.js');
  rCtx.Config._cache = {
    masterRoster: { data: sNorm.rows, ignoredIds: [], fileName: 'r.xlsx', uploadedAt: Date.now() },
    bagrutData: { data: sBagrut, fileName: 'b.xlsx', uploadedAt: Date.now() }
  };
  rCtx.Config._invalidateRoster();
  rCtx.Store.refresh();
  rCtx.BagrutEngine.evaluate = () => { throw new Error('RulesView quality card must never invoke BagrutEngine.evaluate'); };
  const rulesApp = { state: { qualityExpanded: false, diagnosticsOpen: false }, ...rCtx.RulesView };
  rulesApp.renderQualityCard();
  assert.ok(rDom.get('qualityDetails').innerHTML.includes('999992'), 'BE-18: RulesView renders unmapped code 999992 directly via BagrutFacts without BagrutEngine');
}

/* =====================================================================
   BE-18B: Complete removal of adaptive pace from core + CombinedSheet
           decoupled to pure BagrutFacts
   ===================================================================== */
{
  assert.strictEqual(BagrutPolicies.evalAdaptivePace, undefined, 'BE-18B: BagrutPolicies.evalAdaptivePace must be deleted');
  assert.strictEqual(BagrutPolicies.PACE_TIER, undefined, 'BE-18B: BagrutPolicies.PACE_TIER must be deleted');
  assert.strictEqual(BagrutPolicies.paceText, undefined, 'BE-18B: BagrutPolicies.paceText must be deleted');
  assert.strictEqual(BagrutPolicies.TIER_TEXT.adaptive, undefined, 'BE-18B: TIER_TEXT.adaptive must be deleted');
  assert.strictEqual(BagrutEngine.PACE_TIER, undefined, 'BE-18B: BagrutEngine.PACE_TIER must be deleted');
  assert.strictEqual(BagrutEngine.paceText, undefined, 'BE-18B: BagrutEngine.paceText must be deleted');
  assert.strictEqual(BagrutEngine.resolveTiming, undefined, 'BE-18B: BagrutEngine.resolveTiming must be deleted');
  assert.strictEqual(BagrutFacts.resolveTiming, undefined, 'BE-18B: BagrutFacts.resolveTiming must be deleted');
  assert.strictEqual(BagrutFacts.COHORT_MIN_PCT, undefined, 'BE-18B: BagrutFacts.COHORT_MIN_PCT must be deleted');
  assert.strictEqual(BagrutFacts.COHORT_MAJOR_PCT, undefined, 'BE-18B: BagrutFacts.COHORT_MAJOR_PCT must be deleted');
  assert.strictEqual(BagrutAdvisor.summarizePace, undefined, 'BE-18B: BagrutAdvisor.summarizePace must be deleted');

  // BagrutEngine.evaluate always uses the single final-diploma path (even without opts or with fullMode: false)
  const tzSingle = T(320);
  setupWorld({
    roster: [stu(320, 'יב', 'יב1')],
    bagrut: bagrutFor(tzSingle, { '22261': null, '35472': null })
  });
  const evDefault = BagrutEngine.evaluate(tzSingle);
  const evFalse = BagrutEngine.evaluate(tzSingle, { fullMode: false });
  assert.strictEqual(evDefault.mode, 'full', 'BE-18B: evaluate() always runs in full mode');
  assert.strictEqual(evDefault.adaptive, undefined, 'BE-18B: ev.adaptive must be absent');
  assert.strictEqual(evDefault.paceStatus, undefined, 'BE-18B: ev.paceStatus must be absent');
  assert.strictEqual(evDefault.paceInfo, undefined, 'BE-18B: ev.paceInfo must be absent');
  assert.strictEqual(evDefault.paceText, undefined, 'BE-18B: ev.paceText must be absent');
  assert.strictEqual(evDefault.tier, 4, 'BE-18B: partial subjects + <21 units block in single final-diploma mode');
  assert.deepStrictEqual(evFalse, evDefault, 'BE-18B: passing fullMode: false produces the exact same final-diploma result');

  // CombinedSheet relies exclusively on BagrutFacts.combinedSheetFacts (never calls BagrutEngine.evaluate)
  const csVm = {
    console, Math, Date, Map, Set, JSON, Array, Object, String, Number, Boolean, RegExp, Promise, isFinite, parseFloat, parseInt,
    Intl, TextEncoder, TextDecoder, window: {}, globalThis: null,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    CustomEvent: function (name, init) { this.type = name; this.detail = init && init.detail; },
    dispatchEvent: () => {}, addEventListener: () => {},
    document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] }
  };
  csVm.window = csVm; csVm.globalThis = csVm;
  const readRel = rel => fs.readFileSync(path.join(root, rel), 'utf8');
  vm.createContext(csVm);
  vm.runInContext(readRel('js/config.js'), csVm);
  vm.runInContext(readRel('js/parser.js'), csVm);
  vm.runInContext(readRel('js/groupAnalyzer.js'), csVm);
  vm.runInContext(readRel('js/bagrutFacts.js'), csVm);
  vm.runInContext(readRel('js/views/combinedSheet.js'), csVm);
  const cs = vm.runInContext('({ Config, Parser, Store, BagrutFacts, CombinedSheet: window.CombinedSheet })', csVm);
  cs.Config.load();
  const csRoster = cs.Config.normalizeRosterRows([{ tz: T(321), firstName: 'עובדות', lastName: 'בלבד', grade: 'יב', homeroom: 'יב1', track: 'רגילה' }]);
  const csBagrut = cs.Parser.normalize('bagrut', bagrutFor(T(321), { '11281': 80, '11283': null, '36361': 84, '36371': 84, '999993': 65 }), BAGRUT_MAP).rows;
  cs.Config._cache = {
    masterRoster: { data: csRoster.rows, ignoredIds: [], fileName: 'r.xlsx', uploadedAt: Date.now() },
    bagrutData: { data: csBagrut, fileName: 'b.xlsx', uploadedAt: Date.now() }
  };
  cs.Config._invalidateRoster();
  cs.Store.refresh();
  csVm.BagrutEngine = { evaluate: () => { throw new Error('BE-18B: CombinedSheet must never call BagrutEngine.evaluate'); } };
  const csStudents = cs.Store.traineeList();
  const csModelOff = cs.CombinedSheet.buildModel(csStudents, 'יב', { combinedSim100: false });
  const csRowOff = csModelOff.rowsByTz.get(T(321));
  assert.strictEqual(csRowOff.bagCells.get('core:hebrew').displayText, '—', 'BE-18B: CombinedSheet computes partial core via BagrutFacts');
  assert.strictEqual(csRowOff.bagCells.get('major1').displayText, '84', 'BE-18B: CombinedSheet computes complete major via BagrutFacts');
  assert.strictEqual(csRowOff.foreign.count, 1, 'BE-18B: CombinedSheet surfaces foreign code via BagrutFacts');
  const csModelOn = cs.CombinedSheet.buildModel(csStudents, 'יב', { combinedSim100: true });
  assert.strictEqual(csModelOn.rowsByTz.get(T(321)).bagCells.get('core:hebrew').displayText, '86', 'BE-18B: CombinedSheet sim100 works via BagrutFacts without BagrutEngine');
}

/* =====================================================================
   BE-11: Mixed levels ALWAYS trigger reviewHold regardless of autoTier;
          manual subjectLevels resolves the reviewHold cleanly
   ===================================================================== */
{
  const tzMixed4 = T(330);
  // Student has 3u (35173, 35371) and 4u (35471) math questionnaires, missing 35472 and failing History + Civics -> autoTier === 4
  setupWorld({
    roster: [stu(330, 'יב', 'יב1')],
    bagrut: bagrutFor(tzMixed4, {
      '22283': 30, '22261': 30, // History fail
      '34221': 30, '34225': 30, // Civics fail (prevents compensation -> guaranteed autoTier === 4)
      '35471': 80, '35472': null, // 4u math partial
      '35173': 85, '35371': 82 // 3u math questionnaires (mixed levels!)
    })
  });
  const evMixed = BagrutEngine.evaluate(tzMixed4);
  assert.strictEqual(evMixed.autoTier, 4, 'BE-11 precondition: heuristic autoTier drops student to tier 4');
  assert.strictEqual(evMixed.reviewHold, true, 'BE-11: mixed levels must ALWAYS trigger reviewHold even when autoTier === 4');
  assert.strictEqual(evMixed.manualReview.required, true, 'BE-11: manualReview.required must be true');
  assert.strictEqual(evMixed.manualReview.mixedLevelHold, true, 'BE-11: manualReview.mixedLevelHold must be true');
  assert.strictEqual(evMixed.tier, 3, 'BE-11: reviewHold holds student at tier 3 (awaiting decision), not tier 4 ineligible');
  assert.ok(evMixed.tierText.includes('ממתין להחלטת רכזת'), 'BE-11: tierText clearly indicates awaiting coordinator decision');
  assert.ok(evMixed.diagnostic.includes('ממתין להחלטת רכזת'), 'BE-11: diagnostic indicates awaiting coordinator decision');

  // Setting manual subjectLevels removes the mixed-level reviewHold cleanly
  assert.strictEqual(Config.setSubjectLevel(tzMixed4, 'math', '4').ok, true, 'BE-11: setSubjectLevel succeeds');
  const evResolved = BagrutEngine.evaluate(tzMixed4);
  assert.strictEqual(evResolved.reviewHold, false, 'BE-11: manual subjectLevels removes mixed-level reviewHold');
  assert.strictEqual(evResolved.manualReview.required, false, 'BE-11: manualReview.required clears once level is chosen');
  assert.strictEqual(evResolved.tier, 4, 'BE-11: after manual level resolution, true autoTier (4) applies');
  Config.setSubjectLevel(tzMixed4, 'math', '');
}

/* =====================================================================
   BE-14: Vault30 links by subj.id (resilient to cosmetic name renames)
          + conflicting duplicate scores raise conflict & manualReview
          (while identical duplicates stay silent & Mashov still wins)
   ===================================================================== */
{
  const vStorage = new Map();
  const vCtx = {
    console, Math, Date, Map, Set, JSON, Array, Object, String, Number, Boolean, RegExp, Promise, isFinite, parseFloat, parseInt,
    Intl, TextEncoder, TextDecoder, window: {}, globalThis: null,
    localStorage: {
      getItem: k => (vStorage.has(k) ? vStorage.get(k) : null),
      setItem: (k, v) => vStorage.set(String(k), String(v)),
      removeItem: k => vStorage.delete(k)
    },
    CustomEvent: function (name, init) { this.type = name; this.detail = init && init.detail; },
    dispatchEvent() {}, addEventListener() {},
    document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] }
  };
  vCtx.window = vCtx; vCtx.globalThis = vCtx;
  const readRel = rel => fs.readFileSync(path.join(root, rel), 'utf8');
  vm.createContext(vCtx);
  for (const rel of ['js/config.js', 'js/parser.js', 'js/vault30.js', 'js/bagrutFacts.js', 'js/bagrutPolicies.js', 'js/bagrutEngine.js', 'js/groupAnalyzer.js']) {
    vm.runInContext(readRel(rel), vCtx, { filename: rel });
  }
  const v = vm.runInContext('({ Config, Parser, Store, Vault30, BagrutEngine })', vCtx);
  v.Config.load();

  const tzRename = T(340);
  const tzConflict = T(341);
  const tzMashovWins = T(342);
  const vRoster = v.Config.normalizeRosterRows([
    { tz: tzRename, firstName: 'שינוי', lastName: 'שם', grade: 'יב', homeroom: 'יב1', track: 'רגילה' },
    { tz: tzConflict, firstName: 'כפילות', lastName: 'סותרת', grade: 'יב', homeroom: 'יב1', track: 'רגילה' },
    { tz: tzMashovWins, firstName: 'משוב', lastName: 'גובר', grade: 'יב', homeroom: 'יב1', track: 'רגילה' }
  ]);
  const vBagrut = v.Parser.normalize('bagrut', [
    ...bagrutFor(tzRename, { '1263': null, '1264': 80 }),      // Tanach missing internal 30%
    ...bagrutFor(tzConflict, { '22283': null, '22261': 80, '8283': null, '8281': 80 }), // History & Literature missing 30%
    ...bagrutFor(tzMashovWins, { '22283': 88, '22261': 80 })   // History has official Mashov 88
  ], BAGRUT_MAP).rows;
  v.Config._cache = {
    masterRoster: { data: vRoster.rows, ignoredIds: [], fileName: 'r.xlsx', uploadedAt: Date.now() },
    bagrutData: { data: vBagrut, fileName: 'b.xlsx', uploadedAt: Date.now() }
  };
  v.Config._invalidateRoster();
  v.Store.refresh();

  // Cosmetic rename of Tanach ('tanach' -> 'תנ"ך 2 יח"ל') AND custom dynamic subject with id 'bible' renamed to 'תנ"ך מורחב'
  const rules12 = v.Config.rulesForGrade('יב');
  const tanachSubj = rules12.coreSubjects.find(s => s.id === 'tanach');
  tanachSubj.name = 'תנ"ך 2 יח"ל';

  v.Vault30.useVault30 = true;
  v.Vault30.applyRaw({
    configured: true,
    spreadsheetId: 'vault_be14',
    rows: [
      // Sheet tab still says 'תנ"ך' (or has subjectId: 'tanach') while rules renamed subject to 'תנ"ך 2 יח"ל'
      { subject: 'תנ"ך', sheetId: 1, rowNum: 2, tzRaw: tzRename, scoreRaw: '94', note: 'כספת תנך' },
      // History conflicting duplicates (75 and 92) -> conflict!
      { subject: 'היסטוריה', sheetId: 2, rowNum: 2, tzRaw: tzConflict, scoreRaw: '75', note: 'שורה 1' },
      { subject: 'היסטוריה', sheetId: 2, rowNum: 5, tzRaw: tzConflict, scoreRaw: '92', note: 'שורה 2' },
      // Literature identical duplicates (85 and 85) -> NO conflict!
      { subject: 'ספרות', sheetId: 3, rowNum: 2, tzRaw: tzConflict, scoreRaw: '85', note: '' },
      { subject: 'ספרות', sheetId: 3, rowNum: 4, tzRaw: tzConflict, scoreRaw: '85', note: 'זהה' },
      // Conflicting duplicates for tzMashovWins (60 and 95) -> Mashov official 88 MUST override without vault conflict in manualReview
      { subject: 'היסטוריה', sheetId: 2, rowNum: 6, tzRaw: tzMashovWins, scoreRaw: '60', note: '' },
      { subject: 'היסטוריה', sheetId: 2, rowNum: 7, tzRaw: tzMashovWins, scoreRaw: '95', note: '' }
    ]
  }, { store: v.Store, rules: rules12 });

  const sum14 = v.Vault30.summary();
  assert.strictEqual(sum14.duplicateConflicts.length, 2, 'BE-14: summary reports exactly 2 conflicting duplicates (identical 85/85 is silent)');
  const confHist = sum14.duplicateConflicts.find(c => c.tz === tzConflict && c.subjectId === 'history');
  assert.ok(confHist && confHist.scores.includes(75) && confHist.scores.includes(92) && confHist.chosenScore === 92,
    'BE-14: conflict records both scores (75, 92) and winning last score (92)');

  // 1) Renamed subject ('תנ"ך 2 יח"ל', id 'tanach') still pulls 94 from Vault30!
  const evRename = v.BagrutEngine.evaluate(tzRename);
  const tanComp = evRename.subjects.find(s => s.id === 'tanach').comps[0];
  assert.strictEqual(tanComp.fromVault30, true, 'BE-14: renamed subject still pulls from Vault30 via subj.id');
  assert.strictEqual(tanComp.num, 94, 'BE-14: renamed subject gets exact Vault30 score 94');

  // 2) Conflicting duplicate without Mashov raises manualReview + vaultConflicts, while identical 85/85 does not
  const evConflict = v.BagrutEngine.evaluate(tzConflict);
  const histComp = evConflict.subjects.find(s => s.id === 'history').comps[0];
  const litComp = evConflict.subjects.find(s => s.id === 'literature').comps[0];
  assert.strictEqual(histComp.num, 92, 'BE-14: last conflicting Vault30 score (92) is used');
  assert.strictEqual(histComp.vaultConflict, true, 'BE-14: conflicting Vault30 component carries vaultConflict: true');
  assert.strictEqual(litComp.num, 85, 'BE-14: identical duplicate still provides score 85');
  assert.strictEqual(litComp.vaultConflict, undefined, 'BE-14: identical duplicate (85/85) raises NO vaultConflict');
  assert.strictEqual(evConflict.manualReview.required, true, 'BE-14: active Vault30 conflict triggers manualReview.required');
  assert.strictEqual(evConflict.manualReview.vaultConflicts.length, 1, 'BE-14: manualReview.vaultConflicts lists exactly the 1 conflicting subject');

  // 3) Mashov official score (88) still beats Vault30 (60/95) and raises NO vault conflict in manualReview
  const evMashov = v.BagrutEngine.evaluate(tzMashovWins);
  const mashovHistComp = evMashov.subjects.find(s => s.id === 'history').comps[0];
  assert.strictEqual(mashovHistComp.num, 88, 'BE-14: official Mashov 88 overrides conflicting Vault30');
  assert.strictEqual(mashovHistComp.fromVault30, undefined, 'BE-14: Mashov component is not marked fromVault30');
  assert.strictEqual(evMashov.manualReview.required, false, 'BE-14: overridden Vault30 conflict does not trigger manualReview');
  assert.strictEqual(evMashov.manualReview.vaultConflicts, undefined, 'BE-14: no vaultConflicts when Mashov wins');
}

/* =====================================================================
   BE-16: Corrupted/unrecognized overrideStatus in DB does NOT silently
          fall back to 'atrisk' (tier 3); returns to automatic calculation
          and surfaces invalidOverrideStatus + manualReview warning
   ===================================================================== */
{
  const tzCorrupt = T(350);
  setupWorld({
    roster: [stu(350, 'יב', 'יב1')],
    bagrut: bagrutFor(tzCorrupt) // fully eligible student (autoTier === 1)
  });
  // Simulate corrupted DB record directly (bypassing UI validation)
  Config.data.traineeExceptions[tzCorrupt] = {
    isException: true,
    overrideStatus: 'corrupted_value',
    reason: 'רשומה ישנה פגומה'
  };
  Config.emit('exceptions-changed', { tz: tzCorrupt });

  const evCorrupt = BagrutEngine.evaluate(tzCorrupt);
  assert.strictEqual(evCorrupt.manual, false, 'BE-16: corrupted overrideStatus must NOT apply manual override');
  assert.strictEqual(evCorrupt.overrideStatus, '', 'BE-16: corrupted overrideStatus must NOT become "atrisk"');
  assert.strictEqual(evCorrupt.autoTier, 1, 'BE-16: automatic calculation stays intact (tier 1)');
  assert.strictEqual(evCorrupt.invalidOverrideStatus, 'corrupted_value', 'BE-16: invalidOverrideStatus diagnostic flag exposed on ev');
  assert.strictEqual(evCorrupt.manualReview.required, true, 'BE-16: corrupted overrideStatus triggers manualReview');
  assert.strictEqual(evCorrupt.manualReview.invalidOverrideStatus, 'corrupted_value', 'BE-16: invalidOverrideStatus exposed in manualReview');
  assert.ok(evCorrupt.notes.some(n => n.includes('corrupted_value')), 'BE-16: diagnostic notes mention the corrupted override value');

  // Verify on a failing student (autoTier === 4) too: must stay tier 4 (not silently promoted to tier 3 'atrisk'!)
  const tzCorruptFail = T(351);
  setupWorld({
    roster: [stu(351, 'יב', 'יב1')],
    bagrut: bagrutFor(tzCorruptFail, { '22283': 30, '22261': 30, '34221': 30, '34225': 30 })
  });
  Config.data.traineeExceptions[tzCorruptFail] = {
    isException: true,
    overrideStatus: 'legacy_garbage',
    reason: ''
  };
  Config.emit('exceptions-changed', { tz: tzCorruptFail });

  const evCorruptFail = BagrutEngine.evaluate(tzCorruptFail);
  assert.strictEqual(evCorruptFail.manual, false, 'BE-16: corrupted override on tier-4 student does not apply manual override');
  assert.strictEqual(evCorruptFail.tier, 4, 'BE-16: tier-4 student stays tier 4 (never silently turned into tier 3 atrisk)');
  assert.strictEqual(evCorruptFail.invalidOverrideStatus, 'legacy_garbage', 'BE-16: invalidOverrideStatus reported');

  delete Config.data.traineeExceptions[tzCorrupt];
  delete Config.data.traineeExceptions[tzCorruptFail];
  Config.emit('exceptions-changed', {});
}

/* =====================================================================
   QA-ARENA-1: Numeric block scores 1-4 in Gates 1 & 2 (without breaking
               social involvement 86083 1-4 scale in Gate 3)
   ===================================================================== */
{
  const tzMajorBlock = T(360);
  const tzCoreBlockZero = T(361);
  const tzCoreBlockCleared = T(362);
  const tzCoreBlockVerbalCleared = T(363);
  const tzSocial2 = T(364);
  const tzSocial3 = T(365);
  const tzSocial4 = T(366);
  const tzSocial1 = T(367);

  setupWorld({
    roster: [stu(360), stu(361), stu(362), stu(363), stu(364), stu(365), stu(366), stu(367)],
    bagrut: [
      // Philosophy major (40371=40% ext, 40373=60% int): score 2 + 95 must NOT average to 58; must block major (0 units)
      ...bagrutFor(tzMajorBlock, { '36361': null, '36371': null, '40371': 2, '40373': 95 }),
      // Gate 1 English 4u: [1, 0] on 16486 (20%) with 95 on rest (80%) must NOT average to 76 or be compensated
      ...bagrutFor(tzCoreBlockZero, { '16382': 95, '16471': 95, '16483': 95, '16486': null }),
      { tz: tzCoreBlockZero, code: '16486', final: 1, moed: 'חורף' },
      { tz: tzCoreBlockZero, code: '16486', final: 0, moed: 'קיץ' },
      // Gate 1 repeat sitting [1, 75] clears the block and passes
      ...bagrutFor(tzCoreBlockCleared, { '16382': 95, '16471': 95, '16483': 95, '16486': null }),
      { tz: tzCoreBlockCleared, code: '16486', final: 1, moed: 'חורף' },
      { tz: tzCoreBlockCleared, code: '16486', final: 75, moed: 'קיץ' },
      // Gate 1 repeat sitting [1, 'עבר'] clears the block
      ...bagrutFor(tzCoreBlockVerbalCleared, { '16382': 95, '16471': 95, '16483': 95, '16486': null }),
      { tz: tzCoreBlockVerbalCleared, code: '16486', final: 1, moed: 'חורף' },
      { tz: tzCoreBlockVerbalCleared, code: '16486', final: 'עבר', moed: 'קיץ' },
      // Gate 3 social involvement 86083 on 1-4 scale: 2/3/4 pass, 1 fails
      ...bagrutFor(tzSocial2, { '86083': 2 }),
      ...bagrutFor(tzSocial3, { '86083': 3 }),
      ...bagrutFor(tzSocial4, { '86083': 4 }),
      ...bagrutFor(tzSocial1, { '86083': 1 })
    ]
  });

  // 1) Major with numeric block 2 + 95
  const evMajorBlock = BagrutEngine.evaluate(tzMajorBlock);
  const phil = evMajorBlock.major.cands.find(c => c.id === 'philosophy');
  assert.ok(phil && phil.complete === false && phil.blocked === '40371', 'Numeric block 2 in major must block component and prevent completion');
  assert.strictEqual(evMajorBlock.major.chosen, null, 'Blocked major must not pass Gate 2');
  assert.strictEqual(evMajorBlock.totalUnits, 18, 'Blocked major must grant 0 units (18 total, not 23)');
  assert.ok(evMajorBlock.tier >= 3 && !evMajorBlock.reviewHold, 'Blocked major must be notEligible');
  assert.ok(evMajorBlock.blockers.some(b => b.gate === 2 && b.k === 'bagrut-block' && b.hard), 'Blocked major emits hard Gate 2 bagrut-block');

  // 2) Gate 1 [1, 0] with 95 on rest
  const evCoreBlock = BagrutEngine.evaluate(tzCoreBlockZero);
  const engBlock = evCoreBlock.subjects.find(s => s.id === 'english');
  assert.strictEqual(engBlock.final, null, 'Gate 1 [1, 0] must NOT average into subject final score');
  assert.strictEqual(engBlock.status, 'missing', 'Gate 1 [1, 0] leaves subject unresolved/missing');
  assert.strictEqual(engBlock.comps.find(c => c.codes.includes('16486')).blocked, true, '16486 component must be marked blocked');
  assert.ok(evCoreBlock.blockers.some(b => b.gate === 1 && b.k === 'bagrut-block' && b.hard && b.text.includes('16486')), 'Gate 1 [1, 0] emits hard bagrut-block');
  assert.strictEqual(evCoreBlock.compensation, null, 'Blocked component cannot be compensated');
  assert.ok(evCoreBlock.tier >= 3 && !evCoreBlock.reviewHold, 'Gate 1 [1, 0] must be notEligible');

  // 3) Gate 1 [1, 75] repeat sitting clears block
  const evCleared = BagrutEngine.evaluate(tzCoreBlockCleared);
  const engCleared = evCleared.subjects.find(s => s.id === 'english');
  assert.strictEqual(engCleared.comps.find(c => c.codes.includes('16486')).num, 75, '[1, 75] repeat sitting resolves to 75');
  assert.strictEqual(engCleared.status, 'pass');
  assert.strictEqual(evCleared.tier, 1, '[1, 75] repeat sitting clears block and yields eligible (tier 1)');

  // 4) Gate 1 [1, 'עבר'] repeat sitting clears block
  const evVerbalCleared = BagrutEngine.evaluate(tzCoreBlockVerbalCleared);
  assert.strictEqual(evVerbalCleared.tier, 1, '[1, עבר] repeat sitting clears block and yields eligible (tier 1)');

  // 5) Social involvement 86083: 2/3/4 remain passing in Gate 3, 1 fails
  for (const [tzSoc, val] of [[tzSocial2, 2], [tzSocial3, 3], [tzSocial4, 4]]) {
    const evSoc = BagrutEngine.evaluate(tzSoc);
    const soc = evSoc.internals.find(i => i.id === 'social');
    assert.strictEqual(soc.done, true, `Social 86083=${val} must stay done=true`);
    assert.strictEqual(soc.value, val, `Social 86083=${val} must preserve numeric value ${val}`);
    assert.strictEqual(evSoc.gates[3], 'pass', `Social 86083=${val} must pass Gate 3`);
    assert.strictEqual(evSoc.tier, 1, `Social 86083=${val} must remain eligible`);
  }
  const evSoc1 = BagrutEngine.evaluate(tzSocial1);
  assert.strictEqual(evSoc1.internals.find(i => i.id === 'social').done, false, 'Social 86083=1 must fail');
  assert.strictEqual(evSoc1.gates[3], 'fail', 'Social 86083=1 must fail Gate 3');
  assert.ok(evSoc1.tier >= 3, 'Social 86083=1 must block eligibility');
}

/* =====================================================================
   QA-ARENA-2: evalFinalDiploma pins rank=12 for all grades (no pending
               exemptions for grade 10/11), while buildCtx & combinedSheet
               continue using the student's actual grade rank
   ===================================================================== */
{
  const tz11 = T(370);
  const tz10 = T(371);
  setupWorld({
    roster: [stu(370, 'יא', 'יא1'), stu(371, 'י', 'י1')],
    bagrut: [
      // Grade 11 student with 23 earned units (5u English + 4u Math + 5u Physics + 4 cores) but MISSING Literature (grade-12 subject)
      ...bagrutFor(tz11, {
        '8283': null, '8281': null,
        '16471': null, '16483': null, '16486': null, '16382': null,
        '16582': 90, '16583': 90, '16584': 90, '16586': 90,
        '35471': 90, '35472': 90,
        '36361': 90, '36371': 90,
        '899371': 90
      }),
      // Grade 10 student missing Literature and PE (grade-12 internal)
      ...bagrutFor(tz10, { '8283': null, '8281': null, '41083': null })
    ]
  });

  const ev11 = BagrutEngine.evaluate(tz11, { fullMode: true });
  const lit11 = ev11.subjects.find(s => s.id === 'literature');
  assert.strictEqual(ev11.rank, 12, 'evalFinalDiploma must pin ev.rank to 12 for grade 11');
  assert.strictEqual(lit11.status, 'missing', 'Grade 11 missing Literature must be missing (not pending)');
  assert.strictEqual(lit11.pending.length, 0, 'evalFinalDiploma must not leave grade-12 components pending');
  assert.ok(ev11.blockers.some(b => b.gate === 1 && b.k === 'questionnaire' && b.hard && b.text.includes('ספרות')), 'Missing Literature must emit hard blocker');
  assert.ok(ev11.tier >= 3 && !ev11.reviewHold, 'Grade 11 student missing Literature must be notEligible even with >=21 units');

  const ev10 = BagrutEngine.evaluate(tz10, { fullMode: true });
  assert.strictEqual(ev10.rank, 12, 'evalFinalDiploma must pin ev.rank to 12 for grade 10');
  assert.strictEqual(ev10.internals.find(i => i.id === 'pe').required, true, 'Gate 3 grade-12 internal must be required in final diploma mode for grade 10');
  assert.strictEqual(ev10.gates[3], 'fail', 'Missing PE must fail Gate 3 for grade 10 in final diploma mode');
  assert.ok(ev10.tier >= 3, 'Grade 10 student missing Literature & PE must be notEligible');

  // Verify BagrutFacts.buildCtx and combinedSheetFacts still use student's actual grade rank (11 / 10)
  const t11 = Store.trainees.get(tz11);
  const ctx11 = Config.withRulesForGrade('יא', () => BagrutFacts.buildCtx(t11));
  assert.strictEqual(ctx11.rank, 11, 'BagrutFacts.buildCtx must still return student actual grade rank (11)');
  const cs11 = BagrutFacts.combinedSheetFacts(t11);
  const csLit11 = cs11.subjects.find(s => s.id === 'literature');
  assert.ok(csLit11.comps.every(c => c.pending === true), 'combinedSheetFacts must keep grade-12 components pending for grade 11');
}

/* =====================================================================
   QA-ARENA-3: exempt-review excluded from classificationBlockers:
               - exempt alone (or with valid range comp) -> reviewHold
               - exempt + independent hard blocker -> notEligible + manualReview.required
   ===================================================================== */
{
  const tzExemptAlone = T(380);
  const tzExemptWithComp = T(381);
  const tzExempt3uUnits = T(382);
  const tzExemptMajor = T(383);
  const tzExemptPlusHard = T(384);

  setupWorld({
    roster: [stu(380), stu(381), stu(382), stu(383), stu(384)],
    bagrut: [
      // 1) Exempt alone in Literature (21 earned units from remaining subjects)
      ...bagrutFor(tzExemptAlone, { '8283': 'פטור', '8281': 'פטור' }),
      // 2) Exempt in Literature + valid borderline 50 in Civics (W7-07)
      ...bagrutFor(tzExemptWithComp, { '8283': 'פטור', '8281': 'פטור', '34221': 50, '34225': 50 }),
      // 3) Exempt in History with 3u English + 3u Math + 5u Physics (19 earned units -> 21 if exemption resolved)
      ...bagrutFor(tzExempt3uUnits, {
        '22283': 'פטור', '22261': 'פטור',
        '16381': 80, '16382': 80, '16383': 80, '16387': 80,
        '16471': null, '16483': null, '16486': null,
        '35173': 80, '35371': 80, '35372': 80,
        '35471': null, '35472': null
      }),
      // 4) Exempt in 5u Major (Physics) alone (18 earned units -> 23 if exemption resolved)
      ...bagrutFor(tzExemptMajor, { '36361': 'פטור', '36371': 'פטור' }),
      // 5) Exempt in Hebrew + independent hard blockers: Literature 0 + PE 40 (W9-10)
      ...bagrutFor(tzExemptPlusHard, { '11283': 'פטור', '11281': 'פטור', '8283': 0, '8281': 0, '41083': 40 })
    ]
  });

  // 1) Exempt alone -> reviewHold
  const evExAlone = BagrutEngine.evaluate(tzExemptAlone);
  assert.strictEqual(evExAlone.autoTier, 1, 'Exempt alone must have autoTier=1');
  assert.strictEqual(evExAlone.reviewHold, true, 'Exempt alone must trigger reviewHold=true');
  assert.strictEqual(evExAlone.tier, 3, 'reviewHold holds tier at 3 (never eligible)');
  assert.strictEqual(evExAlone.manualReview.required, true, 'Exempt alone sets manualReview.required=true');
  assert.ok(evExAlone.blockers.some(b => b.k === 'exempt-review' && b.hard), 'exempt-review stays in blockers for coordinator visibility');

  // 2) Exempt + valid range comp (50) -> reviewHold
  const evExComp = BagrutEngine.evaluate(tzExemptWithComp);
  assert.strictEqual(evExComp.autoTier, 2, 'Exempt + compensated 50 must have autoTier=2');
  assert.strictEqual(evExComp.reviewHold, true, 'Exempt + compensated 50 must trigger reviewHold=true');
  assert.strictEqual(evExComp.tier, 3, 'reviewHold holds tier at 3');
  assert.strictEqual(evExComp.manualReview.required, true);

  // 3) Exempt in 3u+3u+5u (unit deficit derived solely from exempt subject) -> reviewHold
  const evEx3u = BagrutEngine.evaluate(tzExempt3uUnits);
  assert.strictEqual(evEx3u.autoTier, 1, 'Unit deficit caused solely by exempt subject must not block autoTier');
  assert.strictEqual(evEx3u.reviewHold, true, 'Exempt on 3u+3u+5u must trigger reviewHold=true');
  assert.strictEqual(evEx3u.manualReview.required, true);

  // 4) Exempt in 5u Major alone -> reviewHold
  const evExMajor = BagrutEngine.evaluate(tzExemptMajor);
  assert.strictEqual(evExMajor.autoTier, 1, 'Major exemption alone must have autoTier=1');
  assert.strictEqual(evExMajor.reviewHold, true, 'Major exemption alone must trigger reviewHold=true');
  assert.strictEqual(evExMajor.manualReview.required, true);

  // 5) Exempt + independent hard blockers (Literature 0 + PE 40) -> notEligible + manualReview.required=true
  const evExHard = BagrutEngine.evaluate(tzExemptPlusHard);
  assert.strictEqual(evExHard.autoTier, 4, 'Exempt + Literature 0 + PE 40 must have autoTier=4');
  assert.strictEqual(evExHard.reviewHold, false, 'Exempt + independent hard blockers must NOT trigger reviewHold (notEligible)');
  assert.strictEqual(evExHard.tier, 4, 'Must remain tier 4 (notEligible)');
  assert.strictEqual(evExHard.manualReview.required, true, 'Must still flag manualReview.required=true');
  assert.ok(evExHard.manualReview.reasons.some(r => r.includes('פטור')), 'Must still surface exemption reason for coordinator');
}

/* =====================================================================
   QA-ARENA-4: Vault30 numeric block 1-4 (W12-08) + conflict chosenScore
   ===================================================================== */
{
  const vStorage = new Map();
  const vCtx = {
    console, Math, Date, Map, Set, JSON, Array, Object, String, Number, Boolean, RegExp, Promise, isFinite, parseFloat, parseInt,
    Intl, TextEncoder, TextDecoder, window: {}, globalThis: null,
    localStorage: {
      getItem: k => (vStorage.has(k) ? vStorage.get(k) : null),
      setItem: (k, v) => vStorage.set(String(k), String(v)),
      removeItem: k => vStorage.delete(k)
    },
    CustomEvent: function (name, init) { this.type = name; this.detail = init && init.detail; },
    dispatchEvent() {}, addEventListener() {},
    document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] }
  };
  vCtx.window = vCtx; vCtx.globalThis = vCtx;
  const readRel = rel => fs.readFileSync(path.join(root, rel), 'utf8');
  vm.createContext(vCtx);
  for (const rel of ['js/config.js', 'js/parser.js', 'js/vault30.js', 'js/bagrutFacts.js', 'js/bagrutPolicies.js', 'js/bagrutEngine.js', 'js/groupAnalyzer.js']) {
    vm.runInContext(readRel(rel), vCtx, { filename: rel });
  }
  const v = vm.runInContext('({ Config, Parser, Store, Vault30, BagrutEngine })', vCtx);
  v.Config.load();

  const tzVaultBlock = T(390);
  const tzVaultBlockConflict = T(391);
  const vRoster = v.Config.normalizeRosterRows([
    { tz: tzVaultBlock, firstName: 'כספת', lastName: 'חסם', grade: 'יב', homeroom: 'יב1', track: 'רגילה' },
    { tz: tzVaultBlockConflict, firstName: 'כספת', lastName: 'כפילותחסם', grade: 'יב', homeroom: 'יב1', track: 'רגילה' }
  ]);
  const vBagrut = v.Parser.normalize('bagrut', [
    // Literature missing 8283 (30%), 8281 (70%) = 95, strong 5+5 surplus (190) -> score 3 in Vault30 must BLOCK, never average to 67
    ...bagrutFor(tzVaultBlock, {
      '8283': null, '8281': 95,
      '35571': 95, '35572': 95, '35471': null, '35472': null,
      '899371': 95
    }),
    ...bagrutFor(tzVaultBlockConflict, { '8283': null, '8281': 95 })
  ], BAGRUT_MAP).rows;
  v.Config._cache = {
    masterRoster: { data: vRoster.rows, ignoredIds: [], fileName: 'r.xlsx', uploadedAt: Date.now() },
    bagrutData: { data: vBagrut, fileName: 'b.xlsx', uploadedAt: Date.now() }
  };
  v.Config._invalidateRoster();
  v.Store.refresh();

  const rules12 = v.Config.rulesForGrade('יב');
  v.Vault30.useVault30 = true;
  v.Vault30.applyRaw({
    configured: true,
    spreadsheetId: 'vault_w12_08',
    rows: [
      { subjectId: 'literature', subject: 'ספרות', sheetId: 1, rowNum: 2, tzRaw: tzVaultBlock, scoreRaw: '3', note: 'חסם בכספת' },
      { subjectId: 'literature', subject: 'ספרות', sheetId: 1, rowNum: 3, tzRaw: tzVaultBlockConflict, scoreRaw: '88', note: 'שורה 1' },
      { subjectId: 'literature', subject: 'ספרות', sheetId: 1, rowNum: 4, tzRaw: tzVaultBlockConflict, scoreRaw: '3', note: 'שורה 2' }
    ]
  }, { store: v.Store, rules: rules12, persist: false });

  // 1) Vault30 score 3 vs 95 external -> blocked, not averaged, notEligible
  const evVB = v.BagrutEngine.evaluate(tzVaultBlock, { fullMode: true, useVault30: true });
  const litVB = evVB.subjects.find(s => s.id === 'literature');
  const compVB = litVB.comps[0];
  assert.strictEqual(compVB.fromVault30, true, 'W12-08: blocked Vault30 component keeps fromVault30: true');
  assert.strictEqual(compVB.state, 'missing', 'W12-08: Vault30 numeric block 3 must produce state=missing (not num)');
  assert.strictEqual(compVB.blocked, true, 'W12-08: Vault30 numeric block 3 must mark blocked=true');
  assert.strictEqual(compVB.blockScore, 3, 'W12-08: Vault30 numeric block 3 preserves blockScore=3');
  assert.strictEqual(litVB.final, null, 'W12-08: Vault30 score 3 must NOT average with 95 external');
  assert.ok(evVB.blockers.some(b => b.gate === 1 && b.k === 'bagrut-block' && b.hard), 'W12-08: emits hard bagrut-block');
  assert.ok(evVB.tier >= 3 && !evVB.reviewHold, 'W12-08: Vault30 numeric block must be notEligible');

  // 2) Vault30 conflicting duplicates ending in 3 -> blocked AND reports vaultConflicts with chosenScore: 3
  const evVBC = v.BagrutEngine.evaluate(tzVaultBlockConflict, { fullMode: true, useVault30: true });
  assert.ok(evVBC.tier >= 3 && !evVBC.reviewHold, 'Vault30 conflict with block 3 is notEligible (hard block)');
  assert.ok(evVBC.blockers.some(b => b.gate === 1 && b.k === 'bagrut-block' && b.hard), 'Emits hard bagrut-block');
  assert.strictEqual(evVBC.manualReview.required, true, 'Conflicting Vault30 block still triggers manualReview.required');
  assert.ok(Array.isArray(evVBC.manualReview.vaultConflicts) && evVBC.manualReview.vaultConflicts.length === 1, 'vaultConflicts is populated');
  assert.strictEqual(evVBC.manualReview.vaultConflicts[0].chosenScore, 3, 'vaultConflicts chosenScore must be 3 (via c.blockScore ?? c.num)');
  assert.deepStrictEqual([...evVBC.manualReview.vaultConflicts[0].scores], [88, 3], 'vaultConflicts preserves all conflicting scores');
}

/* =====================================================================
   QA-ARENA-5: Gate 3 verbal "פטור" requires coordinator review
               (W11-07, W13-10), while legal automatic science exemption
               (2 complete science majors) stays eligible without review
   ===================================================================== */
{
  const tzPeExempt = T(395);
  const tzSciExempt0Maj = T(396);
  const tzSciExempt2Maj = T(397);
  const tzGate3ExemptPlusHard = T(398);
  const tzGate3ExemptWithComp = T(399);

  setupWorld({
    roster: [stu(395), stu(396), stu(397), stu(398), stu(399)],
    bagrut: [
      // 1) Verbal "פטור" in PE 41083 alone (with 2 science majors for science auto-exempt) -> reviewHold (W11-07)
      ...bagrutFor(tzPeExempt, { '41083': 'פטור', '43183': null, '43283': 84, '43381': 84, '700181': 85 }),
      // 2) Verbal "פטור" in Intro to Science 43183 with 0 science majors (only Philosophy) -> reviewHold
      ...bagrutFor(tzSciExempt0Maj, { '36361': null, '36371': null, '40371': 80, '40373': 80, '43183': 'פטור' }),
      // 3) Verbal "פטור" in Intro to Science 43183 WITH 2 complete science majors (Physics + Biology) -> eligible!
      ...bagrutFor(tzSciExempt2Maj, { '43183': 'פטור', '43283': 84, '43381': 84 }),
      // 4) Verbal "פטור" in PE 41083 + independent hard blocker (Literature 0) -> notEligible + manualReview.required
      ...bagrutFor(tzGate3ExemptPlusHard, { '41083': 'פטור', '8283': 0, '8281': 0 }),
      // 5) Verbal "פטור" in Gate 3 + valid points compensation (W13-10) -> reviewHold + compensation preserved
      ...bagrutFor(tzGate3ExemptWithComp, {
        '34221': 32, '34225': 32, // Civics 32 rescued by 5u Physics (80) + 4u Math (80) = 160 >= 144
        '43183': 'פטור', '82083': 'פטור'
      })
    ]
  });

  // 1) PE "פטור" alone -> reviewHold
  const evPeEx = BagrutEngine.evaluate(tzPeExempt);
  const peExItem = evPeEx.internals.find(i => i.id === 'pe');
  const sciAutoItem = evPeEx.internals.find(i => i.id === 'science');
  assert.strictEqual(peExItem.exempt, true);
  assert.strictEqual(peExItem.done, false, 'W11-07: verbal exempt in PE must NOT be done=true');
  assert.strictEqual(sciAutoItem.exempt, true);
  assert.strictEqual(sciAutoItem.done, true, 'W11-07: legal 2-science-majors exemption must be done=true');
  assert.strictEqual(evPeEx.reviewHold, true, 'W11-07: verbal exempt in PE alone must trigger reviewHold');
  assert.strictEqual(evPeEx.tier, 3);
  assert.strictEqual(evPeEx.manualReview.required, true);
  assert.ok(evPeEx.blockers.some(b => b.gate === 3 && b.k === 'exempt-review' && b.hard), 'W11-07: emits Gate 3 exempt-review blocker');
  const peCell = evPeEx.internalCells.find(c => c.id === 'pe');
  const sciCell = evPeEx.internalCells.find(c => c.id === 'science');
  assert.ok(peCell && peCell.state === 'miss' && peCell.tip.includes('נדרשת החלטת רכזת'), 'Advisor internalCell shows PE verbal exempt as requiring coordinator review');
  assert.ok(sciCell && sciCell.state === 'na' && sciCell.tip.includes('שני מקצועות מדעיים'), 'Advisor internalCell keeps legal science exemption label');

  // 2) Science "פטור" with 0 science majors -> reviewHold
  const evSci0 = BagrutEngine.evaluate(tzSciExempt0Maj);
  assert.strictEqual(evSci0.internals.find(i => i.id === 'science').done, false, 'Science verbal exempt with 0 science majors is NOT done');
  assert.strictEqual(evSci0.reviewHold, true, 'Science verbal exempt with 0 science majors must trigger reviewHold');
  assert.strictEqual(evSci0.manualReview.required, true);
  assert.ok(evSci0.blockers.some(b => b.gate === 3 && b.k === 'exempt-review'));

  // 3) Science "פטור" with 2 complete science majors -> eligible (auto-exempt takes precedence)
  const evSci2 = BagrutEngine.evaluate(tzSciExempt2Maj);
  const sci2Item = evSci2.internals.find(i => i.id === 'science');
  assert.strictEqual(sci2Item.exempt, true);
  assert.strictEqual(sci2Item.done, true, '2 complete science majors legal exemption sets done=true even when 43183="פטור"');
  assert.strictEqual(evSci2.reviewHold, false, 'Legal science exemption must NOT trigger reviewHold');
  assert.strictEqual(evSci2.manualReview.required, false, 'Legal science exemption must NOT require manualReview');
  assert.strictEqual(evSci2.tier, 1, 'Legal science exemption yields eligible (tier 1)');

  // 4) Gate 3 verbal "פטור" + independent hard blocker -> notEligible + manualReview.required
  const evG3Hard = BagrutEngine.evaluate(tzGate3ExemptPlusHard);
  assert.strictEqual(evG3Hard.reviewHold, false, 'Gate 3 exempt + independent hard blocker must be notEligible (not reviewHold)');
  assert.ok(evG3Hard.tier >= 3);
  assert.strictEqual(evG3Hard.manualReview.required, true, 'Must still require manualReview for Gate 3 verbal exempt');

  // 5) Gate 3 verbal "פטור" + valid points compensation (W13-10) -> reviewHold + compensation preserved
  const evG3Comp = BagrutEngine.evaluate(tzGate3ExemptWithComp);
  assert.strictEqual(evG3Comp.reviewHold, true, 'W13-10: Gate 3 exempt + compensated core triggers reviewHold');
  assert.strictEqual(evG3Comp.autoTier, 2);
  assert.strictEqual(evG3Comp.compensation && evG3Comp.compensation.type, 'points', 'W13-10: points compensation remains exposed on ev.compensation');
  assert.strictEqual(evG3Comp.manualReview.required, true);
}

console.log('bagrut-engine-qa.test.cjs: ALL PASSED (BE-01..BE-18B + QA-ARENA-1..5)');
