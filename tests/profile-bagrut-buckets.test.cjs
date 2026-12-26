'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const rootDir = path.join(__dirname, '..');

function createFakeStorage() {
  const map = new Map();
  return {
    _map: map,
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(String(k), String(v)); },
    removeItem(k) { map.delete(k); },
    clear() { map.clear(); }
  };
}

function loadEnv() {
  const storage = createFakeStorage();
  const trainees = new Map([
    ['000001001', { tz: '000001001', name: 'חניך א', gradeKey: 'יב', classKey: 'יב1', inRoster: true }],
    ['000001002', { tz: '000001002', name: 'חניך ב', gradeKey: 'יב', classKey: 'יב1', inRoster: true }],
    ['000001003', { tz: '000001003', name: 'חניך ג', gradeKey: 'יא', classKey: 'יא1', inRoster: true }]
  ]);

  const bagrutMap = new Map();
  const attemptsMap = new Map();
  const groupsMap = new Map();

  const Store = {
    version: 1,
    trainees,
    loaded: { bagrut: true, groups: false, grades: false },
    _cohortCache: new Map(),
    bagrutBest(tz, codes) {
      const m = bagrutMap.get(String(tz));
      if (!m) return null;
      for (const c of (codes || [])) {
        const key = String(c).replace(/^0+(?=\d)/, '');
        if (m.has(key)) return m.get(key);
      }
      return null;
    },
    attemptsOf(tz) { return attemptsMap.get(String(tz)) || []; },
    groupsOf(tz) { return groupsMap.get(String(tz)) || []; },
    groupsLoaded() { return false; },
    activeCurrentOf() { return []; },
    inactiveCurrentOf() { return []; },
    currentOf() { return []; },
    traineeList() { return [...trainees.values()]; }
  };

  const Tracking = {
    _mutated: false,
    setStatus() { this._mutated = true; },
    addNote() { this._mutated = true; }
  };

  const windowObj = {
    localStorage: storage,
    dispatchEvent() {}
  };
  windowObj.window = windowObj;

  const sandbox = {
    window: windowObj,
    globalThis: null,
    document: { getElementById() { return null; } },
    localStorage: storage,
    CustomEvent: function CustomEvent(type, init) { this.type = type; this.detail = init && init.detail; },
    Store,
    Tracking,
    Parser: {
      roundWeightedScore: (a, b, w) => Math.round(a * w + b * (1 - w)),
      classify: () => ({ kind: 'none', exempt: false })
    },
    console
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  const loadFile = rel => {
    const src = fs.readFileSync(path.join(rootDir, rel), 'utf8');
    vm.runInContext(src, sandbox, { filename: rel });
  };

  loadFile('js/config.js');
  vm.runInContext('Config.load();', sandbox);
  loadFile('js/vault30.js');
  loadFile('js/bagrutFacts.js');
  loadFile('js/bagrutPolicies.js');
  loadFile('js/bagrutEngine.js');
  loadFile('js/signalEngine.js');
  loadFile('js/views/profileView.js');

  const globals = vm.runInContext(
    '({ Util, Config, Vault30, BagrutFacts, BagrutPolicies, BagrutEngine, ProfileView: window.ProfileView })',
    sandbox
  );

  function setScore(tz, code, result, subjectName) {
    const id = String(tz);
    const normCode = String(code).replace(/^0+(?=\d)/, '');
    if (!bagrutMap.has(id)) bagrutMap.set(id, new Map());
    const entry = { code: normCode, ...result };
    bagrutMap.get(id).set(normCode, entry);

    if (!attemptsMap.has(id)) attemptsMap.set(id, []);
    const list = attemptsMap.get(id).filter(a => a.code !== normCode);
    list.push({
      code: normCode,
      subject: subjectName || '',
      cls: {
        kind: result.kind,
        num: result.num,
        exempt: !!result.exempt,
        block: !!result.block
      }
    });
    attemptsMap.set(id, list);
    Store.version++;
  }

  function setSubjectScore(tz, subjId, score, kind = 'num') {
    const rules = globals.Config.rules();
    const subj = rules.coreSubjects.find(s => s.id === subjId);
    assert(subj, `Subject ${subjId} must exist in rules`);
    const comps = subj.variableUnits ? subj.levels[String(subj.defaultLevel)] : subj.components;
    comps.forEach(c => {
      const code = c.codes[0];
      if (kind === 'exempt') setScore(tz, code, { kind: 'pass', exempt: true }, subj.name);
      else if (kind === 'num') setScore(tz, code, { kind: 'num', num: score }, subj.name);
      else setScore(tz, code, { kind }, subj.name);
    });
  }

  function setMajorScore(tz, majorId, score, kind = 'num') {
    const rules = globals.Config.rules();
    const major = rules.majors.find(m => m.id === majorId);
    assert(major, `Major ${majorId} must exist in rules`);
    const comps = globals.BagrutFacts.majorComponentsOf(major).filter(c => !c.optional);
    comps.forEach(c => {
      const code = c.codes[0];
      if (kind === 'exempt') setScore(tz, code, { kind: 'pass', exempt: true }, major.name);
      else if (kind === 'num') setScore(tz, code, { kind: 'num', num: score }, major.name);
      else setScore(tz, code, { kind }, major.name);
    });
  }

  return {
    ...globals,
    Store,
    Tracking,
    storage,
    setScore,
    setSubjectScore,
    setMajorScore
  };
}

const findIn = (list, pred) => list.find(pred);

// 1. Order of returned buckets matches סיים · פתוח · נכשל
{
  const { Store, Config, ProfileView } = loadEnv();
  const t = Store.trainees.get('000001001');
  const res = ProfileView.classifyBagrutBuckets(t, null, Config.rules());
  assert.deepStrictEqual(Array.from(res.order), ['passed', 'open', 'failed'], 'Bucket order must be passed, open, failed');
  assert.deepStrictEqual(
    Object.keys(res).filter(k => ['passed', 'open', 'failed'].includes(k)),
    ['passed', 'open', 'failed'],
    'Keys order must match passed, open, failed'
  );
  assert.strictEqual(res.counts.passed, res.passed.length);
  assert.strictEqual(res.counts.open, res.open.length);
  assert.strictEqual(res.counts.failed, res.failed.length);
}

// 2. Social 86083 with score 2 AND auto-exempt in Science (2 completed science majors) -> passed
{
  const { Store, Config, ProfileView, setScore, setMajorScore } = loadEnv();
  const tz = '000001001';
  const t = Store.trainees.get(tz);
  setScore(tz, '86083', { kind: 'num', num: 2 }, 'מעורבות חברתית');
  setMajorScore(tz, 'physics', 85);
  setMajorScore(tz, 'biology', 90);

  const res = ProfileView.classifyBagrutBuckets(t, null, Config.rules());
  const social = findIn(res.passed, x => x.id === 'internal:social');
  assert(social, 'Social involvement 86083 with score 2 must be in passed');
  assert.strictEqual(findIn(res.failed, x => x.id === 'internal:social'), undefined, 'Social 86083 score 2 must NOT be in failed');

  const science = findIn(res.passed, x => x.id === 'internal:science');
  assert(science, 'Intro to Science with 2 completed science majors must be in passed (auto-exempt)');
  assert.strictEqual(science.autoExempt, true, 'Science must be marked autoExempt');
  assert.strictEqual(findIn(res.failed, x => x.id === 'internal:science'), undefined, 'Auto-exempt science must NOT be in failed/review');
}

// 3. Unreported subject, 30%-only passing subject, and missing major -> open
{
  const { Store, Config, ProfileView, setScore } = loadEnv();
  const tz = '000001003'; // grade יא — must NOT be filtered by expectedGrade
  const t = Store.trainees.get(tz);
  const rules = Config.rulesForGrade(t.gradeKey);
  const history = rules.coreSubjects.find(s => s.id === 'history');
  const internal30 = history.components.find(c => c.internal);
  assert(internal30, 'History must have an internal 30% component');
  setScore(tz, internal30.codes[0], { kind: 'num', num: 88 }, history.name);

  const res = ProfileView.classifyBagrutBuckets(t, null, rules);
  const histItem = findIn(res.open, x => x.id === 'core:history');
  assert(histItem, 'Subject with only passing 30% reported must be in open');
  assert(findIn(res.open, x => x.id === 'core:tanach'), 'Unreported subject must be in open regardless of grade/expectedGrade');

  const missingMajor = findIn(res.open, x => x.id === 'major:missing');
  assert(missingMajor, 'Student with no majors must have a synthetic major row in open');
  assert.strictEqual(missingMajor.name, 'מגמה (5 יח״ל)');
  assert.strictEqual(missingMajor.statusText, 'טרם דווח');
}

// 4. Failed / blocked / review tags:
//    - bible 38 & literature 40 -> בטווח פיצוי (5–44)
//    - hebrew 40, score 0, numeric block 1–4 (Mashov & Vault30), failing major -> חובה — ללא פיצוי
//    - verbal exempt in Gate 1 & Gate 3 (without 2 science majors), foreignCodes, vaultConflicts -> לבדיקת רכזת
{
  const { Store, Config, Vault30, ProfileView, setScore, setSubjectScore, setMajorScore } = loadEnv();
  const tz = '000001001';
  const t = Store.trainees.get(tz);
  const rules = Config.rules();

  // Tanach 38 & Literature 40 -> בטווח פיצוי (5–44)
  setSubjectScore(tz, 'tanach', 38);
  setSubjectScore(tz, 'literature', 40);
  // Hebrew 40 -> חובה — ללא פיצוי
  setSubjectScore(tz, 'hebrew', 40);
  // History 0 -> חובה — ללא פיצוי
  setSubjectScore(tz, 'history', 0);
  // Civics numeric block 3 in Mashov -> חובה — ללא פיצוי
  const civics = rules.coreSubjects.find(s => s.id === 'civics');
  setScore(tz, civics.components[0].codes[0], { kind: 'num', num: 3 }, civics.name);
  // Failing major (biology 40) -> חובה — ללא פיצוי
  setMajorScore(tz, 'biology', 40);
  // Verbal exempt in Gate 3 (science without 2 science majors) -> לבדיקת רכזת
  setScore(tz, '43183', { kind: 'pass', exempt: true }, 'מבוא למדעים');
  // Foreign unlisted code -> לבדיקת רכזת
  setScore(tz, '99999', { kind: 'num', num: 80 }, 'שאלון חיצוני לא מוכר');

  const res = ProfileView.classifyBagrutBuckets(t, null, rules);

  const tanach = findIn(res.failed, x => x.id === 'core:tanach');
  assert(tanach && tanach.tag === 'בטווח פיצוי (5–44)', `Expected tanach 38 to be בטווח פיצוי (5–44), got ${tanach && tanach.tag}`);

  const lit = findIn(res.failed, x => x.id === 'core:literature');
  assert(lit && lit.tag === 'בטווח פיצוי (5–44)', `Expected literature 40 to be בטווח פיצוי (5–44), got ${lit && lit.tag}`);

  const heb = findIn(res.failed, x => x.id === 'core:hebrew');
  assert(heb && heb.tag === 'חובה — ללא פיצוי', `Expected hebrew 40 to be חובה — ללא פיצוי, got ${heb && heb.tag}`);

  const hist = findIn(res.failed, x => x.id === 'core:history');
  assert(hist && hist.tag === 'חובה — ללא פיצוי', `Expected history 0 to be חובה — ללא פיצוי, got ${hist && hist.tag}`);

  const civ = findIn(res.failed, x => x.id === 'core:civics');
  assert(civ && civ.tag === 'חובה — ללא פיצוי', `Expected civics Mashov block 3 to be חובה — ללא פיצוי, got ${civ && civ.tag}`);

  const bio = findIn(res.failed, x => x.id === 'major:biology');
  assert(bio && bio.tag === 'חובה — ללא פיצוי', `Expected failing major to be חובה — ללא פיצוי, got ${bio && bio.tag}`);

  const sci = findIn(res.failed, x => x.id === 'internal:science');
  assert(sci && sci.tag === 'לבדיקת רכזת', `Expected verbal exempt in Gate 3 to be לבדיקת רכזת, got ${sci && sci.tag}`);

  const foreign = findIn(res.failed, x => x.id === 'foreign:99999');
  assert(foreign && foreign.tag === 'לבדיקת רכזת', `Expected foreign code 99999 to be לבדיקת רכזת, got ${foreign && foreign.tag}`);

  // Verbal exempt in Gate 1 + Vault30 numeric block 1–4 + Vault30 conflict on student 2
  const tz2 = '000001002';
  const t2 = Store.trainees.get(tz2);
  setSubjectScore(tz2, 'history', 0, 'exempt'); // Gate 1 verbal exempt
  Vault30.applyRaw({
    configured: true,
    spreadsheetId: 'vault_test_1',
    rows: [
      { subject: 'אזרחות', sheetId: 1, rowNum: 2, tzRaw: tz2, scoreRaw: '2', note: 'חסם כספת' },
      { subject: 'ספרות', sheetId: 2, rowNum: 2, tzRaw: tz2, scoreRaw: '80', note: 'רשומה א' },
      { subject: 'ספרות', sheetId: 2, rowNum: 3, tzRaw: tz2, scoreRaw: '92', note: 'רשומה ב' }
    ]
  });
  Vault30.useVault30 = true;

  const res2 = ProfileView.classifyBagrutBuckets(t2, null, rules);
  const hist2 = findIn(res2.failed, x => x.id === 'core:history');
  assert(hist2 && hist2.tag === 'לבדיקת רכזת', `Expected Gate 1 verbal exempt to be לבדיקת רכזת, got ${hist2 && hist2.tag}`);

  const civ2 = findIn(res2.failed, x => x.id === 'core:civics');
  assert(civ2 && civ2.tag === 'חובה — ללא פיצוי' && civ2.usedVault30, `Expected Vault30 block 2 to be חובה — ללא פיצוי, got ${civ2 && civ2.tag}`);

  const lit2 = findIn(res2.failed, x => x.id === 'core:literature');
  assert(lit2 && lit2.tag === 'לבדיקת רכזת', `Expected Vault30 conflict to be לבדיקת רכזת, got ${lit2 && lit2.tag}`);

  // Mixed levels in math (4-unit + 5-unit questionnaires) -> לבדיקת רכזת
  const math = rules.coreSubjects.find(s => s.id === 'math');
  const code4 = math.levels['4'][0].codes[0];
  const code5 = math.levels['5'][0].codes[0];
  setScore(tz2, code4, { kind: 'num', num: 80 }, 'מתמטיקה');
  setScore(tz2, code5, { kind: 'num', num: 75 }, 'מתמטיקה');
  const resMixed = ProfileView.classifyBagrutBuckets(t2, null, rules);
  const mathItem = findIn(resMixed.failed, x => x.id === 'core:math');
  assert(mathItem && mathItem.tag === 'לבדיקת רכזת', `Expected mixed levels in math to be לבדיקת רכזת, got ${mathItem && mathItem.tag}`);
}

// 5. Profile ALWAYS includes Vault30 (even when Vault30 toggle is OFF in other screens)
//    AND zero mutations to Store / Config / Tracking / localStorage
{
  const { Store, Config, Vault30, Tracking, storage, ProfileView, setScore } = loadEnv();
  const tz = '000001001';
  const t = Store.trainees.get(tz);
  const rules = Config.rules();
  const history = rules.coreSubjects.find(s => s.id === 'history');
  const ext70 = history.components.find(c => !c.internal);
  setScore(tz, ext70.codes[0], { kind: 'num', num: 80 }, history.name);

  Vault30.applyRaw({
    configured: true,
    spreadsheetId: 'vault_test_2',
    rows: [
      { subject: 'היסטוריה', sheetId: 1, rowNum: 2, tzRaw: tz, scoreRaw: '90', note: 'כספת' }
    ]
  });

  // Vault30 toggle OFF globally (e.g. turned off in bagrutView / combinedSheet) ->
  // profileView / classifyBagrutBuckets MUST STILL show Vault30 data
  Vault30.useVault30 = false;
  const storeVOff = Store.version;
  const configRevOff = Config.rev;
  const storageOff = JSON.stringify([...storage._map.entries()]);
  const offRes = ProfileView.classifyBagrutBuckets(t, null, rules);
  const histPassedWhenOff = findIn(offRes.passed, x => x.id === 'core:history');
  assert(histPassedWhenOff && histPassedWhenOff.usedVault30 === true, 'Profile must ALWAYS include Vault30 even when global toggle is OFF');
  assert.strictEqual(findIn(offRes.open, x => x.id === 'core:history'), undefined);
  assert.strictEqual(Store.version, storeVOff, 'classifyBagrutBuckets (Vault30 global OFF) must not mutate Store');
  assert.strictEqual(Config.rev, configRevOff, 'classifyBagrutBuckets (Vault30 global OFF) must not mutate Config');
  assert.strictEqual(JSON.stringify([...storage._map.entries()]), storageOff, 'classifyBagrutBuckets (Vault30 global OFF) must not mutate localStorage');

  // Vault30 toggle ON globally -> identical result in profile
  Vault30.useVault30 = true;
  const storeVOn = Store.version;
  const configRevOn = Config.rev;
  const storageOn = JSON.stringify([...storage._map.entries()]);
  const onRes = ProfileView.classifyBagrutBuckets(t, null, rules);
  const histPassed = findIn(onRes.passed, x => x.id === 'core:history');
  assert(histPassed && histPassed.usedVault30 === true, 'With Vault30 ON, history must remain in passed with usedVault30');

  // Toggle sub-view mode in ProfileView (in-memory only: bySubject | passed | open | failed)
  const fakeApp = {
    state: { profile: { bagrutMode: 'bySubject' } },
    dirty: new Set(),
    renderTab() {}
  };
  ProfileView.setBagrutMode.call(fakeApp, 'passed');
  assert.strictEqual(fakeApp.state.profile.bagrutMode, 'passed');
  ProfileView.setBagrutMode.call(fakeApp, 'open');
  assert.strictEqual(fakeApp.state.profile.bagrutMode, 'open');
  ProfileView.setBagrutMode.call(fakeApp, 'failed');
  assert.strictEqual(fakeApp.state.profile.bagrutMode, 'failed');
  ProfileView.setBagrutMode.call(fakeApp, 'bySubject');
  assert.strictEqual(fakeApp.state.profile.bagrutMode, 'bySubject');
  ProfileView.setBagrutMode.call(fakeApp, 'unknown');
  assert.strictEqual(fakeApp.state.profile.bagrutMode, 'bySubject');

  // Zero mutation checks
  assert.strictEqual(Store.version, storeVOn, 'Store must not be mutated');
  assert.strictEqual(Config.rev, configRevOn, 'Config must not be mutated');
  assert.strictEqual(Tracking._mutated, false, 'Tracking must not be mutated');
  assert.strictEqual(JSON.stringify([...storage._map.entries()]), storageOn, 'localStorage must not be mutated');
}

// 6. Routing from סימני דאגה opens ציונים שוטפים -> סיכום לפי מקצוע & preserves navOrigin.careLens
//    Other screens keep their existing default tab behavior.
{
  const { Store, ProfileView } = loadEnv();
  const tz = '000001001';
  const makeApp = (tab, sadinMode, activeTab, sadinTab) => {
    const app = {
      state: {
        tab,
        profileTz: '000001002',
        profileSection: 'overview',
        profile: { activeTab, sadinTab, bagrutMode: 'buckets' },
        sadin: { mode: sadinMode, view: 'sheet', careLens: 'breadth-failures' },
        groupsViewMode: 'table',
        bagrut: { drill: '' },
        tracking: { origin: null },
        navOrigin: null
      },
      NAV_LABELS: { sadin: 'סדין ציונים', bagrut: 'זכאות לבגרות' },
      dirty: new Set(),
      rememberScreenFilters() {},
      filtered() { return Store.traineeList(); },
      navScrollTarget() { return null; },
      closeModal() {},
      showTab(next) { this.state.tab = next; },
      scrollToTop() {},
      captureNavOrigin(id, el) { return ProfileView.captureNavOrigin.call(this, id, el); }
    };
    return app;
  };

  // From care signals after previously viewing bagrut + events
  const careApp = makeApp('sadin', 'early', 'bagrut', 'events');
  ProfileView.openProfile.call(careApp, tz, null);
  assert.strictEqual(careApp.state.profile.activeTab, 'current', 'Care signals must route to current tab');
  assert.strictEqual(careApp.state.profile.sadinTab, 'summary', 'Care signals must route to summary sub-tab');
  assert.strictEqual(careApp.state.navOrigin.tab, 'sadin', 'navOrigin.tab must remain sadin');
  assert.strictEqual(careApp.state.navOrigin.careLens, 'breadth-failures', 'navOrigin.careLens must be preserved');
  assert.strictEqual(careApp.state.navOrigin.label, 'סימני דאגה', 'navOrigin.label must remain סימני דאגה');

  // From regular bagrut view -> preserves previous activeTab/sadinTab
  const bagrutApp = makeApp('bagrut', 'full', 'bagrut', 'events');
  ProfileView.openProfile.call(bagrutApp, tz, null);
  assert.strictEqual(bagrutApp.state.profile.activeTab, 'bagrut', 'Non-care-signals navigation must preserve activeTab');
  assert.strictEqual(bagrutApp.state.profile.sadinTab, 'events', 'Non-care-signals navigation must preserve sadinTab');

  // From full sadin view -> preserves previous activeTab/sadinTab
  const sadinFullApp = makeApp('sadin', 'full', 'bagrut', 'events');
  ProfileView.openProfile.call(sadinFullApp, tz, null);
  assert.strictEqual(sadinFullApp.state.profile.activeTab, 'bagrut', 'Full sadin view must preserve activeTab');
  assert.strictEqual(sadinFullApp.state.profile.sadinTab, 'events', 'Full sadin view must preserve sadinTab');
}

// 7. Static markup contract for folder tab bar, unified 4-tab pill bar, single-table view, and Hebrew units format
{
  const src = fs.readFileSync(path.join(rootDir, 'js/views/profileView.js'), 'utf8');
  assert(src.includes('class="p360-folder-shell"'), 'Main 4 tabs and panels must be wrapped in .p360-folder-shell');
  assert(!src.includes('בגרות ופנימיים — נתונים שדווחו'), 'Redundant heading must be removed from bagrut tab');
  assert(!src.includes('profileBagrutJump'), 'Old jump-scroll handler must be removed');
  assert(
    src.includes('data-act="profileBagrutMode" data-mode="bySubject"') &&
    src.includes('data-act="profileBagrutMode" data-mode="passed"') &&
    src.includes('data-act="profileBagrutMode" data-mode="open"') &&
    src.includes('data-act="profileBagrutMode" data-mode="failed"'),
    'Unified 4-tab pill bar must expose bySubject, passed, open, and failed'
  );
  assert(
    src.includes('<strong>${buckets.counts.earnedUnits}</strong> מתוך <strong>${buckets.counts.minUnits}</strong> יח״ל'),
    'Units counter must render in natural Hebrew: X מתוך 21 יח״ל'
  );
  assert(
    !src.includes('${buckets.counts.earnedUnits} / ${buckets.counts.minUnits}'),
    'Old slash format must be removed'
  );
  assert(
    src.includes('const group = bucketMeta[bagrutMode];'),
    'Selecting passed/open/failed must render only a single group table'
  );
}

console.log('profile-bagrut-buckets.test.cjs: ALL PASSED');
