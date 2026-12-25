'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const rootDir = path.join(__dirname, '..');
const plain = v => JSON.parse(JSON.stringify(v));

function createFakeStorage() {
  const map = new Map();
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(String(k), String(v)); },
    removeItem(k) { map.delete(k); },
    clear() { map.clear(); }
  };
}

function loadEngineEnv() {
  const storage = createFakeStorage();
  const dispatched = [];
  const trainees = new Map([
    ['000001001', { tz: '000001001', name: 'אורי לוי', gradeKey: 'יב', classKey: 'יב1', inRoster: true }],
    ['000001002', { tz: '000001002', name: 'נועה כהן', gradeKey: 'יב', classKey: 'יב1', inRoster: true }],
    ['000001003', { tz: '000001003', name: 'דניאל מזרחי', gradeKey: 'יב', classKey: 'יב1', inRoster: true }],
    ['000009999', { tz: '000009999', name: 'לא פעיל', gradeKey: 'יב', classKey: 'יב1', inRoster: false }]
  ]);

  // Bagrut results map: tz -> Map(code -> bestResult)
  const bagrutMap = new Map();
  const attemptsMap = new Map();

  const Store = {
    version: 1,
    trainees,
    loaded: { bagrut: true, groups: false, grades: false },
    _cohortCache: new Map(),
    bagrutBest(tz, codes) {
      const m = bagrutMap.get(String(tz));
      if (!m) return null;
      for (const c of codes) {
        const key = String(c).replace(/^0+(?=\d)/, '');
        if (m.has(key)) return m.get(key);
      }
      return null;
    },
    attemptsOf(tz) { return attemptsMap.get(String(tz)) || []; },
    groupsOf() { return []; },
    groupsLoaded() { return false; },
    activeCurrentOf() { return []; }
  };

  const windowObj = {
    localStorage: storage,
    dispatchEvent(ev) { dispatched.push(ev && ev.type); }
  };
  windowObj.window = windowObj;

  const sandbox = {
    window: windowObj,
    globalThis: null,
    localStorage: storage,
    CustomEvent: function CustomEvent(type, init) { this.type = type; this.detail = init && init.detail; },
    Store,
    Parser: {
      roundWeightedScore: (a, b, w) => Math.round(a * w + b * (1 - w))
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

  const globals = vm.runInContext('({ Util, Config, Vault30, BagrutFacts, BagrutEngine })', sandbox);

  return {
    sandbox,
    Util: globals.Util,
    Config: globals.Config,
    Store,
    Vault30: globals.Vault30,
    BagrutFacts: globals.BagrutFacts,
    BagrutEngine: globals.BagrutEngine,
    bagrutMap,
    attemptsMap,
    storage,
    dispatched,
    setBagrut(tz, code, result) {
      const id = String(tz);
      if (!bagrutMap.has(id)) bagrutMap.set(id, new Map());
      bagrutMap.get(id).set(String(code), { code: String(code), ...result });
      Store.version++;
    }
  };
}

// 1. Subject eligibility & default 5 core subjects against real config.js
{
  const { Config, Vault30 } = loadEngineEnv();
  const rules = Config.rules();

  const defaults = Vault30.defaultVault30Subjects(rules);
  assert.deepStrictEqual(
    plain(defaults),
    ['היסטוריה', 'ספרות', 'אזרחות', 'תנ"ך', 'עברית'],
    'defaultVault30Subjects returns exact 5 core subjects from config.js'
  );

  const eligible = Vault30.eligibleVault30Subjects(rules);
  const eligibleNames = eligible.map(s => s.name);
  assert.strictEqual(eligible.length, 5, 'Exactly 5 single-level core subjects are eligible by default');
  assert.ok(!eligibleNames.includes('מתמטיקה'), 'Math (multi-level) excluded');
  assert.ok(!eligibleNames.includes('אנגלית'), 'English (multi-level) excluded');
  assert.ok(!eligibleNames.includes('פיזיקה'), 'Majors excluded');

  // Dynamic addition of a new eligible single-level core subject works without code changes
  const customRules = JSON.parse(JSON.stringify(rules));
  customRules.coreSubjects.push(
    {
      id: 'mahshevet',
      name: 'מחשבת ישראל',
      units: 2,
      enabled: true,
      components: [
        { codes: ['99901'], weight: 30, enabled: true, internal: true },
        { codes: ['99902'], weight: 70, enabled: true, internal: false }
      ]
    },
    {
      id: 'no_internal',
      name: 'מקצוע ללא פנימי',
      units: 2,
      enabled: true,
      components: [{ codes: ['99911'], weight: 100, enabled: true, internal: false }]
    },
    {
      id: 'two_internals',
      name: 'מקצוע עם שני פנימיים',
      units: 2,
      enabled: true,
      components: [
        { codes: ['99921'], weight: 20, enabled: true, internal: true },
        { codes: ['99922'], weight: 20, enabled: true, internal: true },
        { codes: ['99923'], weight: 60, enabled: true, internal: false }
      ]
    }
  );
  const customEligible = Vault30.eligibleVault30Subjects(customRules).map(s => s.name);
  assert.ok(customEligible.includes('מחשבת ישראל'), 'New eligible core subject picked up dynamically');
  assert.ok(!customEligible.includes('מקצוע ללא פנימי'), 'Subject with 0 internal components excluded');
  assert.ok(!customEligible.includes('מקצוע עם שני פנימיים'), 'Subject with 2 internal components excluded');
}

// 2. Normalization, filtering, duplicates, issues, and unmappedTabsWithData
{
  const { Config, Store, Vault30 } = loadEngineEnv();
  const rules = Config.rules();

  const rawRows = [
    // Valid row with unpadded tz & decimal score -> rounds to 88
    { subject: 'היסטוריה', sheetId: 10, rowNum: 2, tzRaw: '1001', name: 'אורי לוי', cohort: 'ה', scoreRaw: '87.6', note: 'עבודה מצוינת' },
    // Duplicate same score -> silent merge
    { subject: 'היסטוריה', sheetId: 10, rowNum: 3, tzRaw: '000001001', name: 'אורי לוי', cohort: 'ה', scoreRaw: 88, note: '' },
    // Valid row then duplicate different score -> last row wins + duplicate_diff
    { subject: 'ספרות', sheetId: 11, rowNum: 2, tzRaw: '1001', name: 'אורי לוי', cohort: 'ה', scoreRaw: '70', note: 'טיוטה' },
    { subject: 'ספרות', sheetId: 11, rowNum: 5, tzRaw: '1001', name: 'אורי לוי', cohort: 'ה', scoreRaw: '85', note: 'מתוקן' },
    // Invalid scores: -1, 101, text, empty
    { subject: 'אזרחות', sheetId: 12, rowNum: 2, tzRaw: '1001', name: 'אורי לוי', cohort: 'ה', scoreRaw: '-1', note: '' },
    { subject: 'אזרחות', sheetId: 12, rowNum: 3, tzRaw: '1002', name: 'נועה כהן', cohort: 'ה', scoreRaw: '101', note: '' },
    { subject: 'אזרחות', sheetId: 12, rowNum: 4, tzRaw: '1002', name: 'נועה כהן', cohort: 'ה', scoreRaw: 'לא הוגש', note: '' },
    { subject: 'אזרחות', sheetId: 12, rowNum: 5, tzRaw: '1002', name: 'נועה כהן', cohort: 'ה', scoreRaw: '', note: '' },
    // Unknown tz + inactive roster tz
    { subject: 'תנ"ך', sheetId: 13, rowNum: 2, tzRaw: '555555555', name: 'זר', cohort: 'ה', scoreRaw: '90', note: '' },
    { subject: 'תנ"ך', sheetId: 13, rowNum: 3, tzRaw: '9999', name: 'לא פעיל', cohort: 'ה', scoreRaw: '90', note: '' },
    // Ineligible subjects
    { subject: 'מתמטיקה', sheetId: 14, rowNum: 2, tzRaw: '1001', name: 'אורי לוי', cohort: 'ה', scoreRaw: '95', note: '' },
    { subject: 'אנגלית', sheetId: 15, rowNum: 2, tzRaw: '1001', name: 'אורי לוי', cohort: 'ה', scoreRaw: '92', note: '' },
    // Valid boundary scores: 0 and 100
    { subject: 'תנ"ך', sheetId: 13, rowNum: 4, tzRaw: '1002', name: 'נועה כהן', cohort: 'ה', scoreRaw: '0', note: '' },
    { subject: 'עברית', sheetId: 16, rowNum: 2, tzRaw: '1002', name: 'נועה כהן', cohort: 'ה', scoreRaw: '100', note: 'מצוין' }
  ];

  const res = Vault30.normalizeRows(rawRows, {
    trainees: Store.trainees,
    rules,
    spreadsheetId: 'sheet_abc',
    unmappedTabsWithData: ['גיליון זר 1'],
    missingSheetIds: [999],
    lastSyncedAt: 1700000000000
  });

  assert.strictEqual(res.totalValid, 4, '4 valid unique (tz, subject) entries');
  assert.strictEqual(res.byTzSubject.get('000001001|היסטוריה').score, 88);
  assert.strictEqual(res.byTzSubject.get('000001001|ספרות').score, 85, 'Last row wins on duplicate_diff');
  assert.strictEqual(res.byTzSubject.get('000001001|ספרות').note, 'מתוקן');
  assert.strictEqual(res.byTzSubject.get('000001002|תנך').score, 0, 'Score 0 is valid');
  assert.strictEqual(res.byTzSubject.get('000001002|עברית').score, 100, 'Score 100 is valid');

  const countReason = r => res.issues.filter(i => i.reason === r).length;
  assert.strictEqual(countReason('duplicate_diff'), 1, '1 duplicate_diff issue (same-score duplicate merged silently)');
  assert.strictEqual(countReason('invalid_score'), 4, '4 invalid_score issues (-1, 101, text, empty)');
  assert.strictEqual(countReason('unknown_tz'), 2, '2 unknown_tz issues (unknown + inRoster:false)');
  assert.strictEqual(countReason('subject_not_eligible'), 2, '2 subject_not_eligible issues (math + english)');
  assert.deepStrictEqual(plain(res.unmappedTabsWithData), ['גיליון זר 1']);
  assert.deepStrictEqual(plain(res.missingSheetIds), [999]);
  assert.strictEqual(res.bySubject['היסטוריה'], 1);
  assert.strictEqual(res.bySubject['ספרות'], 1);
}

// 3. Engine precedence: Mashov (num / pass / exempt / incomplete / block / fail) > Vault30 > sim100, and useVault30=false toggle
{
  const env = loadEngineEnv();
  const { Store, Vault30, BagrutEngine, setBagrut } = env;
  const tz1 = '000001001';
  const tz2 = '000001002';

  // Seed Mashov official grades for tz1:
  // - History (22283 internal, 22261 external): Mashov has external 80, NO internal -> Vault30 should fill 22283 with 92!
  setBagrut(tz1, '22261', { kind: 'num', num: 80 });
  // - Civics (34263 internal, 34271 external): Mashov has internal 75 -> Mashov MUST win over Vault30 (95)!
  setBagrut(tz1, '34263', { kind: 'num', num: 75 });
  setBagrut(tz1, '34271', { kind: 'num', num: 80 });
  // - Literature (8283 internal): Mashov has pass/exempt -> Mashov MUST win over Vault30!
  setBagrut(tz1, '8283', { kind: 'pass', exempt: true });
  // - Tanach (1263 internal): Mashov has incomplete -> Mashov MUST win over Vault30!
  setBagrut(tz1, '1263', { kind: 'none', incomplete: true });
  // - Hebrew (11283 internal): Mashov has block -> Mashov MUST win over Vault30!
  setBagrut(tz1, '11283', { kind: 'fail', block: true });

  // For tz2:
  // - History: no Mashov internal, Vault30 has 84 -> Vault30 wins over sim100!
  // - Civics: no Mashov internal AND no Vault30 -> sim100 fills 100!
  setBagrut(tz2, '22261', { kind: 'num', num: 70 });
  setBagrut(tz2, '34271', { kind: 'num', num: 70 });

  // Evaluate pure Mashov baseline BEFORE loading Vault30
  const baseline1 = JSON.stringify(BagrutEngine.evaluate(tz1, { fullMode: true, sim100: false }));
  const baseline2Sim = BagrutEngine.evaluate(tz2, { fullMode: true, sim100: true });
  assert.strictEqual(baseline2Sim.subjects.find(s => s.id === 'history').comps[0].num, 100);
  assert.strictEqual(baseline2Sim.subjects.find(s => s.id === 'history').comps[0].simulated, true);

  // Load Vault30 data
  Vault30.applyRaw({
    configured: true,
    spreadsheetId: 'vault_sheet_1',
    rows: [
      { subject: 'היסטוריה', sheetId: 1, rowNum: 2, tzRaw: tz1, scoreRaw: '92', note: 'פרויקט 30%' },
      { subject: 'אזרחות', sheetId: 2, rowNum: 2, tzRaw: tz1, scoreRaw: '95', note: 'אסור לדרוס משוב' },
      { subject: 'ספרות', sheetId: 3, rowNum: 2, tzRaw: tz1, scoreRaw: '91', note: 'אסור לדרוס פטור' },
      { subject: 'תנ"ך', sheetId: 4, rowNum: 2, tzRaw: tz1, scoreRaw: '89', note: 'אסור לדרוס חלקי' },
      { subject: 'עברית', sheetId: 5, rowNum: 2, tzRaw: tz1, scoreRaw: '93', note: 'אסור לדרוס חסם' },
      { subject: 'היסטוריה', sheetId: 1, rowNum: 3, tzRaw: tz2, scoreRaw: '84', note: 'כספת לפני sim100' }
    ],
    unmappedTabsWithData: ['טיוטה ישנה']
  });

  // Evaluate tz1 with Vault30 active (default)
  const ev1 = BagrutEngine.evaluate(tz1, { fullMode: true, sim100: true });
  const getSubj = (ev, id) => ev.subjects.find(s => s.id === id);

  // History: internal filled from Vault30, external stays Mashov 80
  const hist1 = getSubj(ev1, 'history');
  assert.strictEqual(hist1.comps[0].state, 'num');
  assert.strictEqual(hist1.comps[0].num, 92, 'Vault30 fills missing internal 30%');
  assert.strictEqual(hist1.comps[0].fromVault30, true, 'fromVault30 survives to BagrutEngine.evaluate output');
  assert.strictEqual(hist1.comps[0].vaultNote, 'פרויקט 30%', 'vaultNote survives to BagrutEngine.evaluate output');
  assert.strictEqual(hist1.comps[1].num, 80, 'External 70% untouched');
  assert.strictEqual(hist1.comps[1].fromVault30, undefined);

  // Civics: Mashov numeric 75 beats Vault30 95
  const civ1 = getSubj(ev1, 'civics');
  assert.strictEqual(civ1.comps[0].num, 75, 'Mashov numeric beats Vault30');
  assert.strictEqual(civ1.comps[0].fromVault30, undefined);

  // Literature: Mashov exempt beats Vault30
  const lit1 = getSubj(ev1, 'literature');
  assert.strictEqual(lit1.comps[0].state, 'exempt', 'Mashov exempt beats Vault30');
  assert.strictEqual(lit1.comps[0].fromVault30, undefined);

  // Tanach: Mashov incomplete beats Vault30
  const tan1 = getSubj(ev1, 'tanach');
  assert.strictEqual(tan1.comps[0].state, 'missing', 'Mashov incomplete beats Vault30');
  assert.strictEqual(tan1.comps[0].incompleteAttempt, true);
  assert.strictEqual(tan1.comps[0].fromVault30, undefined);

  // Hebrew: Mashov block/fail beats Vault30
  const heb1 = getSubj(ev1, 'hebrew');
  assert.strictEqual(heb1.comps[0].state, 'missing', 'Mashov block/fail beats Vault30');
  assert.strictEqual(heb1.comps[0].blocked, true);
  assert.strictEqual(heb1.comps[0].fromVault30, undefined);

  // tz2 with sim100=true: History gets Vault30 (84) > sim100; Civics (no Vault30) gets sim100 (100)!
  const ev2 = BagrutEngine.evaluate(tz2, { fullMode: true, sim100: true });
  const hist2 = getSubj(ev2, 'history');
  assert.strictEqual(hist2.comps[0].num, 84, 'Vault30 beats sim100');
  assert.strictEqual(hist2.comps[0].fromVault30, true);
  assert.strictEqual(hist2.comps[0].simulated, undefined);

  const civ2 = getSubj(ev2, 'civics');
  assert.strictEqual(civ2.comps[0].num, 100, 'sim100 still fills when neither Mashov nor Vault30 exists');
  assert.strictEqual(civ2.comps[0].simulated, true);
  assert.strictEqual(civ2.comps[0].fromVault30, undefined);

  // Explicit useVault30: false returns 100% identical output to pure Mashov baseline
  const ev1Off = JSON.stringify(BagrutEngine.evaluate(tz1, { fullMode: true, sim100: false, useVault30: false }));
  assert.strictEqual(ev1Off, baseline1, 'useVault30: false matches pure Mashov baseline 100%');

  // Global toggle off bumps Store.version and matches pure Mashov baseline
  const verBefore = Store.version;
  Vault30.useVault30 = false;
  assert.ok(Store.version > verBefore, 'Toggling Vault30.useVault30 bumps Store.version');
  const ev1GlobalOff = JSON.stringify(BagrutEngine.evaluate(tz1, { fullMode: true, sim100: false }));
  assert.strictEqual(ev1GlobalOff, baseline1, 'Global useVault30=false matches pure Mashov baseline 100%');
}

// 4. Apps Script ensureVault30Tabs_ & getVault30_ behavior (by sheetId, rename-resilient, unmapped tabs)
{
  const makeFakeSheet = (id, name, initialRows) => {
    let sheetName = name;
    const rows = (initialRows || []).map(r => r.slice());
    let protectedRow1 = false;
    return {
      getSheetId: () => id,
      getName: () => sheetName,
      setName: n => { sheetName = n; },
      getLastRow: () => rows.length,
      getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
      getMaxColumns: () => Math.max(5, rows.reduce((m, r) => Math.max(m, r.length), 0)),
      setFrozenRows: () => {},
      getProtections: () => (protectedRow1 ? [{ getRange: () => ({ getRow: () => 1, getNumRows: () => 1 }) }] : []),
      getRange(r, c, nr, nc) {
        return {
          setValues(vals) {
            for (let i = 0; i < vals.length; i++) {
              const rowIdx = r - 1 + i;
              while (rows.length <= rowIdx) rows.push([]);
              for (let j = 0; j < vals[i].length; j++) rows[rowIdx][c - 1 + j] = vals[i][j];
            }
          },
          setFontWeight: () => {},
          protect: () => { protectedRow1 = true; return { setDescription: () => {} }; },
          getDisplayValues() {
            const out = [];
            for (let i = 0; i < nr; i++) {
              const src = rows[r - 1 + i] || [];
              const line = [];
              for (let j = 0; j < nc; j++) line.push(src[c - 1 + j] == null ? '' : String(src[c - 1 + j]));
              out.push(line);
            }
            return out;
          }
        };
      }
    };
  };

  let nextId = 100;
  const fakeSheets = [
    makeFakeSheet(10, 'היסטוריה', [['ת"ז', 'שם חניך', 'מחזור', 'ציון', 'הערה'], ['1001', 'אורי', 'ה', '90', 'טוב'], ['', '', '', '', '']]),
    makeFakeSheet(20, '_הנחיות', [['מידע'], ['טקסט עזר']]),
    makeFakeSheet(30, 'לשונית זרה', [['כותרת'], ['נתון זר']])
  ];
  const fakeSS = {
    getSheets: () => fakeSheets,
    insertSheet(name) {
      const sh = makeFakeSheet(++nextId, name, []);
      fakeSheets.push(sh);
      return sh;
    }
  };

  const gsSandbox = {
    SpreadsheetApp: {
      ProtectionType: { RANGE: 'RANGE' },
      openById: () => fakeSS
    },
    DriveApp: {
      getFileById: () => ({ getLastUpdated: () => new Date('2026-12-20T12:00:00Z') })
    },
    console
  };
  vm.createContext(gsSandbox);
  const codeGs = fs.readFileSync(path.join(rootDir, 'cloud/Code.gs'), 'utf8');
  vm.runInContext(codeGs, gsSandbox, { filename: 'cloud/Code.gs' });

  // ensureVault30Tabs_ adopts 'היסטוריה' (id 10) and creates 'ספרות' with 5 headers
  const ensured = gsSandbox.ensureVault30Tabs_({
    spreadsheetId: 'sheet_123',
    subjects: ['היסטוריה', 'ספרות']
  }, { getProperty: () => '' });
  assert.strictEqual(ensured.ok, true);
  assert.strictEqual(ensured.tabs.length, 2);
  assert.strictEqual(ensured.tabs[0].sheetId, 10);
  assert.strictEqual(ensured.tabs[0].created, false);
  assert.strictEqual(ensured.tabs[1].created, true);

  // Rename 'היסטוריה' tab in Sheets -> getVault30_ still reads it strictly by sheetId=10!
  fakeSheets[0].setName('היסטוריה-תשפז-חדש');
  const fetched = gsSandbox.getVault30_({
    spreadsheetId: 'sheet_123',
    tabs: [
      { subject: 'היסטוריה', sheetId: 10 },
      { subject: 'חסר', sheetId: 9999 }
    ]
  }, { getProperty: () => '' });

  assert.strictEqual(fetched.ok, true);
  assert.strictEqual(fetched.configured, true);
  assert.strictEqual(fetched.rows.length, 1, 'Empty row skipped; renamed tab still read by sheetId');
  assert.strictEqual(fetched.rows[0].subject, 'היסטוריה');
  assert.strictEqual(fetched.rows[0].tzRaw, '1001');
  assert.strictEqual(fetched.rows[0].scoreRaw, '90');
  assert.deepStrictEqual(Array.from(fetched.missingSheetIds), [9999]);
  assert.deepStrictEqual(Array.from(fetched.unmappedTabsWithData), ['לשונית זרה'], '_הנחיות ignored, unmapped tab with data reported');
}

// 5. Cross-view parity (BagrutEngine / BagrutView / ProfileView / TrackingView) with Vault30 ON vs OFF & zero-noise when absent
{
  const env = loadEngineEnv();
  const { sandbox, Config, Store, Vault30, BagrutEngine, setBagrut } = env;
  const tz1 = '000001001';
  const rules = Config.rules();

  // Give tz1 official external 70% in History (80), missing internal 30% (22283)
  setBagrut(tz1, '22261', { kind: 'num', num: 80 });
  env.attemptsMap.set(tz1, [{ code: '22261', final: '80', finalNum: 80, subject: 'היסטוריה', cls: { kind: 'num', num: 80 } }]);

  // Load Vault30 with History 30% = 90
  Vault30.applyRaw({
    configured: true,
    spreadsheetId: 'sheet_cross',
    rows: [
      { subject: 'היסטוריה', sheetId: 10, rowNum: 2, tzRaw: tz1, scoreRaw: '90', note: 'עבודת חקר' }
    ],
    lastSyncedAt: Date.now()
  });

  // Load TrackingView in the same VM to verify buildBagrutModel reflects Vault30 ON vs OFF
  sandbox.Tracking = { get: () => ({ status: null, notes: [], tags: [] }), notes: () => [], error: '' };
  sandbox.SadinView = { overallCell: () => ({ html: '', title: '' }), subjectCell: () => '' };
  sandbox.GroupAnalyzer = { explorerModel: () => ({ groups: [] }), sadinModel: () => ({ rows: [] }) };
  const tvSrc = fs.readFileSync(path.join(rootDir, 'js/views/trackingView.js'), 'utf8');
  vm.runInContext(tvSrc, sandbox, { filename: 'js/views/trackingView.js' });
  const TrackingView = vm.runInContext('window.TrackingView', sandbox);

  // When Vault30 is ON: BagrutEngine & TrackingView both show History 22283 = 90 with fromVault30=true
  Vault30.useVault30 = true;
  const evOn = BagrutEngine.evaluate(tz1, { fullMode: true });
  const histCompOn = evOn.subjects.find(s => s.id === 'history').comps[0];
  assert.strictEqual(histCompOn.num, 90);
  assert.strictEqual(histCompOn.fromVault30, true);

  const bmOn = TrackingView.buildBagrutModel([Store.trainees.get(tz1)], 'יב', { bagrutExpanded: [] });
  const tvItemOn = bmOn.mainItemsByTz.get(tz1).get('22283');
  assert.ok(tvItemOn, 'TrackingView shows Vault30 internal 30% score when active');
  assert.strictEqual(tvItemOn.finalNum, 90);
  assert.strictEqual(tvItemOn.fromVault30, true);

  // When Vault30 is OFF: BOTH BagrutEngine & TrackingView omit 22283 cleanly (1:1 parity)
  Vault30.useVault30 = false;
  const evOff = BagrutEngine.evaluate(tz1, { fullMode: true });
  const histCompOff = evOff.subjects.find(s => s.id === 'history').comps[0];
  assert.strictEqual(histCompOff.state, 'missing');
  assert.strictEqual(histCompOff.fromVault30, undefined);

  const bmOff = TrackingView.buildBagrutModel([Store.trainees.get(tz1)], 'יב', { bagrutExpanded: [] });
  assert.strictEqual(bmOff.mainItemsByTz.get(tz1).has('22283'), false, 'TrackingView hides Vault30 score when toggle is OFF');

  // Verify zero-noise rule: when Vault30 is cleared and no cloud sheet configured, isAvailable() === false
  Vault30.clear();
  assert.strictEqual(Vault30.isAvailable(null), false, 'Zero-noise: isAvailable is false when no sheet/data');
}

// 6. BE-14: subj.id resolution after cosmetic subject rename + duplicateConflicts reporting
{
  const { Config, Store, Vault30, BagrutEngine, setBagrut } = loadEngineEnv();
  const tz1 = '000001001';
  const rules = Config.rules();
  const tanach = rules.coreSubjects.find(s => s.id === 'tanach');
  tanach.name = 'תנ"ך 2 יח"ל';
  setBagrut(tz1, '1264', { kind: 'num', num: 78 });
  setBagrut(tz1, '22261', { kind: 'num', num: 80 });

  Vault30.useVault30 = true;
  Vault30.applyRaw({
    configured: true,
    spreadsheetId: 'vault_id_test',
    rows: [
      { subject: 'תנ"ך', sheetId: 13, rowNum: 2, tzRaw: tz1, scoreRaw: '91', note: 'תנך כספת' },
      { subject: 'היסטוריה', sheetId: 10, rowNum: 2, tzRaw: tz1, scoreRaw: '75', note: '' },
      { subject: 'היסטוריה', sheetId: 10, rowNum: 4, tzRaw: tz1, scoreRaw: '92', note: '' }
    ]
  }, { store: Store, rules });

  assert.strictEqual(Vault30.get(tz1, { id: 'tanach', name: 'תנ"ך 2 יח"ל' }).score, 91, 'Vault30.get resolves by subj.id despite renamed subj.name');
  assert.strictEqual(Vault30.summary().duplicateConflicts.length, 1, 'Summary exposes duplicateConflicts for differing scores');
  const ev = BagrutEngine.evaluate(tz1, { fullMode: true });
  assert.strictEqual(ev.subjects.find(s => s.id === 'tanach').comps[0].num, 91, 'Engine pulls 91 for renamed tanach via subj.id');
  assert.strictEqual(ev.manualReview.required, true, 'Engine surfaces Vault30 conflicting duplicate in manualReview');
  assert.strictEqual(ev.manualReview.vaultConflicts.length, 1);
}

console.log('PASS vault30: eligibility, normalization, duplicates, BagrutEngine precedence (Mashov > Vault30 > sim100), cross-view parity, toggle, BE-14 subj.id/conflicts, and Apps Script handlers');
