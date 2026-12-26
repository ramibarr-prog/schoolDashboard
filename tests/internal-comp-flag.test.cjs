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

function loadEnv({ includeBagrutFacts = true, includeRulesView = false } = {}) {
  const storage = createFakeStorage();
  const trainees = new Map([
    ['000001001', { tz: '000001001', name: 'חניך א', gradeKey: 'יב', classKey: 'יב1', inRoster: true }],
    ['000001002', { tz: '000001002', name: 'חניך ב', gradeKey: 'יב', classKey: 'יב1', inRoster: true }]
  ]);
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
    dispatchEvent() {}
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
    UI: { esc: s => String(s ?? '') },
    document: {
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {}
    },
    setTimeout: () => 1,
    clearTimeout() {},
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
  if (includeBagrutFacts) {
    loadFile('js/bagrutFacts.js');
    loadFile('js/bagrutPolicies.js');
    loadFile('js/bagrutEngine.js');
  }
  if (includeRulesView) {
    loadFile('js/views/rulesView.js');
  }

  const globals = vm.runInContext(
    `({ Util, Config, Vault30, defaultBagrutRules${includeBagrutFacts ? ', BagrutFacts, BagrutEngine' : ''}${includeRulesView ? ', RulesView: window.RulesView' : ''} })`,
    sandbox
  );

  return {
    ...globals,
    Store,
    setScore(tz, code, num) {
      const id = String(tz);
      const norm = String(code).replace(/^0+(?=\d)/, '');
      if (!bagrutMap.has(id)) bagrutMap.set(id, new Map());
      bagrutMap.get(id).set(norm, { code: norm, kind: 'num', num });
      if (!attemptsMap.has(id)) attemptsMap.set(id, []);
      attemptsMap.get(id).push({ code: norm, cls: { kind: 'num', num } });
      Store.version++;
      Store._cohortCache.clear();
    }
  };
}

// 1. Explicit internal flag wins over weight in both BagrutFacts and Vault30 (integrated + standalone)
{
  const { Config, BagrutFacts, Vault30 } = loadEnv({ includeBagrutFacts: true });
  const standalone = loadEnv({ includeBagrutFacts: false });

  // Every default core component must carry an explicit boolean internal flag
  const def = Config.rules();
  def.coreSubjects.forEach(s => {
    const lists = s.variableUnits ? Object.values(s.levels || {}) : [s.components || []];
    lists.flat().forEach(c => {
      assert.strictEqual(typeof c.internal, 'boolean', `default core subject ${s.id} code ${c.codes[0]} must have explicit boolean internal`);
    });
  });

  // Heavy internal (60% / 70%) + light external (20% / 30%)
  const pair60_40 = [
    { codes: ['99001'], weight: 60, internal: true },
    { codes: ['99002'], weight: 40, internal: false }
  ];
  const pair70_30 = [
    { codes: ['99011'], weight: 70, internal: true },
    { codes: ['99012'], weight: 30, internal: false }
  ];
  const pair80_20 = [
    { codes: ['99021'], weight: 80, internal: false },
    { codes: ['99022'], weight: 20, internal: false }
  ];
  const unflaggedLight = [
    { codes: ['99031'], weight: 80 },
    { codes: ['99032'], weight: 20 }
  ];

  assert.strictEqual(BagrutFacts.isInternalComp(pair60_40[0], pair60_40), true, 'BagrutFacts: internal:true with weight 60 stays internal');
  assert.strictEqual(BagrutFacts.isInternalComp(pair60_40[1], pair60_40), false, 'BagrutFacts: internal:false with weight 40 stays external');
  assert.strictEqual(BagrutFacts.isInternalComp(pair70_30[0], pair70_30), true, 'BagrutFacts: internal:true with weight 70 stays internal');
  assert.strictEqual(BagrutFacts.isInternalComp(pair70_30[1], pair70_30), false, 'BagrutFacts: internal:false with weight 30 stays external');
  assert.strictEqual(BagrutFacts.isInternalComp(pair80_20[1], pair80_20), false, 'BagrutFacts: internal:false with weight 20 stays external');
  assert.strictEqual(BagrutFacts.isInternalComp(unflaggedLight[1], unflaggedLight), false, 'BagrutFacts: unflagged weight 20 is NOT classified internal by weight heuristic');
  assert.strictEqual(BagrutFacts.isInternalComp({ codes: ['008283'] }), true, 'BagrutFacts: catalog lookup compatibility preserved for padded code 008283');

  // Vault30 with BagrutFacts present
  assert.strictEqual(Vault30.isInternalComp(pair60_40[0], pair60_40), true, 'Vault30 (delegated): internal:true with weight 60 stays internal');
  assert.strictEqual(Vault30.isInternalComp(pair70_30[0], pair70_30), true, 'Vault30 (delegated): internal:true with weight 70 stays internal');
  assert.strictEqual(Vault30.isInternalComp(pair70_30[1], pair70_30), false, 'Vault30 (delegated): internal:false with weight 30 stays external');
  assert.strictEqual(Vault30.isInternalComp(pair80_20[1], pair80_20), false, 'Vault30 (delegated): internal:false with weight 20 stays external');
  assert.strictEqual(Vault30.isInternalComp(unflaggedLight[1], unflaggedLight), false, 'Vault30 (delegated): unflagged weight 20 is external');

  // Vault30 standalone (without BagrutFacts)
  assert.strictEqual(standalone.Vault30.isInternalComp(pair60_40[0], pair60_40), true, 'Vault30 (standalone): internal:true with weight 60 stays internal');
  assert.strictEqual(standalone.Vault30.isInternalComp(pair70_30[0], pair70_30), true, 'Vault30 (standalone): internal:true with weight 70 stays internal');
  assert.strictEqual(standalone.Vault30.isInternalComp(pair70_30[1], pair70_30), false, 'Vault30 (standalone): internal:false with weight 30 stays external');
  assert.strictEqual(standalone.Vault30.isInternalComp(pair80_20[1], pair80_20), false, 'Vault30 (standalone): internal:false with weight 20 stays external');
  assert.strictEqual(standalone.Vault30.isInternalComp(unflaggedLight[1], unflaggedLight), false, 'Vault30 (standalone): unflagged weight 20 is external');
  assert.strictEqual(standalone.Vault30.isInternalComp({ codes: ['008283'] }), true, 'Vault30 (standalone): catalog lookup preserved for 008283');
}

// 2. detectPotentialException uses x.internal (not x.weight <= 30)
{
  const { Config, BagrutFacts, BagrutEngine, setScore } = loadEnv({ includeBagrutFacts: true });

  // Student 1: English 4 units — has 16382 (27%, ext) and 16483 (26%, internal),
  // missing 16471 (27%, ext) and 16486 (20%, ext). Must NOT trigger missing internal!
  setScore('000001001', '16382', 85);
  setScore('000001001', '16483', 90);
  const ev1 = BagrutEngine.evaluate('000001001', { fullMode: true });
  const engMissing = ev1.suspect.filter(r => r.includes('אנגלית') && r.includes('בית-ספרי'));
  assert.strictEqual(engMissing.length, 0, 'Missing external English 20%/27% must NOT trigger missing-internal exception');

  // Student 2: Custom core subject with internal:true at weight 60 (missing) and internal:false at weight 40 (scored 80).
  // Must trigger missing-internal exception even though internal weight is 60 (> 30)!
  const res = Config.addClause('core', {
    id: 'custom_heavy_int',
    name: 'מקצוע הדגמה',
    units: 2,
    keywords: ['מקצוע הדגמה'],
    components: [
      { enabled: true, codes: ['98101'], weight: 60, expectedGrade: 'יב', internal: true },
      { enabled: true, codes: ['98102'], weight: 40, expectedGrade: 'יב', internal: false }
    ]
  });
  assert.strictEqual(res.ok, true, 'Custom core subject added cleanly');
  setScore('000001002', '98102', 80);
  const ev2 = BagrutEngine.evaluate('000001002', { fullMode: true });
  const customMissing = ev2.suspect.filter(r => r.includes('מקצוע הדגמה') && r.includes('בית-ספרי'));
  assert.strictEqual(customMissing.length, 1, 'Missing internal component with weight 60 MUST trigger missing-internal exception');

  // Direct call to BagrutFacts.detectPotentialException also agrees
  const direct = BagrutFacts.detectPotentialException('000001002', null, ev2.subjects);
  assert.strictEqual(direct.isPotentialException, true);
  assert.ok(direct.reasons.some(r => r.includes('מקצוע הדגמה')));
}

// 3. Backfill in config.js for legacy Firestore rules without `internal` preserves 1:1 classification
{
  const { Config, defaultBagrutRules } = loadEnv({ includeBagrutFacts: true });
  const legacy = JSON.parse(JSON.stringify(defaultBagrutRules()));
  delete legacy.internalFlagsMigrated;

  // Strip `internal` from EVERY default core component to simulate old Firestore rules
  legacy.coreSubjects.forEach(s => {
    const lists = s.variableUnits ? Object.values(s.levels || {}) : [s.components || []];
    lists.flat().forEach(c => { delete c.internal; });
  });

  // Add a custom subject with:
  // (a) label matching regex even at weight 60 -> priority 2 -> true
  // (b) catalog name matching regex at weight 55 -> priority 2 -> true
  // (c) legacy custom unlabelled small component weight 25 vs 75 -> priority 3 -> true / false
  // (d) explicit internal:false on weight 20 and explicit internal:true on weight 70 -> never overwritten
  legacy.questionnaires['97002'] = { name: 'פרויקט פנימי מותאם', expectedGrade: 'יב' };
  legacy.coreSubjects.push(
    {
      id: 'custom_regex',
      name: 'מותאם רגקס',
      units: 2,
      keywords: ['מותאם רגקס'],
      enabled: true,
      components: [
        { enabled: true, codes: ['97001'], weight: 60, label: 'עבודה בית-ספרית', expectedGrade: 'יב' },
        { enabled: true, codes: ['97002'], weight: 55, expectedGrade: 'יב' }
      ]
    },
    {
      id: 'custom_legacy_weight',
      name: 'מותאם משקל ישן',
      units: 2,
      keywords: ['מותאם משקל ישן'],
      enabled: true,
      components: [
        { enabled: true, codes: ['97011'], weight: 25, expectedGrade: 'יב' },
        { enabled: true, codes: ['97012'], weight: 75, expectedGrade: 'יב' }
      ]
    },
    {
      id: 'custom_explicit_kept',
      name: 'מותאם מפורש',
      units: 2,
      keywords: ['מותאם מפורש'],
      enabled: true,
      components: [
        { enabled: true, codes: ['97021'], weight: 70, internal: true, expectedGrade: 'יב' },
        { enabled: true, codes: ['97022'], weight: 20, internal: false, expectedGrade: 'יב' }
      ]
    }
  );

  const normalized = Config.normalizeCohorts(
    { mahzor_legacy: { id: 'mahzor_legacy', name: 'מחזור ישן', rules: legacy } },
    { '12': 'mahzor_legacy', '11': 'mahzor_legacy', '10': 'mahzor_legacy' },
    null
  );
  const r = normalized.profiles.mahzor_legacy.rules;
  const fresh = defaultBagrutRules();

  // Priority 1: every default core subject component matches fresh defaultBagrutRules() 1:1
  fresh.coreSubjects.forEach(ds => {
    const rs = r.coreSubjects.find(x => x.id === ds.id);
    assert.ok(rs, `subject ${ds.id} present`);
    if (ds.variableUnits) {
      Object.keys(ds.levels).forEach(lv => {
        const expectedFlags = ds.levels[lv].map(c => c.internal);
        const actualFlags = rs.levels[lv].map(c => c.internal);
        assert.deepStrictEqual(plain(actualFlags), plain(expectedFlags), `backfill ${ds.id} level ${lv} matches defaults 1:1`);
      });
    } else {
      assert.deepStrictEqual(
        plain(rs.components.map(c => c.internal)),
        plain(ds.components.map(c => c.internal)),
        `backfill ${ds.id} matches defaults 1:1`
      );
    }
  });

  // Priority 2: regex on label and catalog name
  const regexSubj = r.coreSubjects.find(x => x.id === 'custom_regex');
  assert.deepStrictEqual(plain(regexSubj.components.map(c => c.internal)), [true, true], 'priority 2: regex on label and catalog backfills internal:true');

  // Priority 5: no weight heuristic fallback — unlabelled low-weight components default to external (false)
  const legacyWSubj = r.coreSubjects.find(x => x.id === 'custom_legacy_weight');
  assert.deepStrictEqual(plain(legacyWSubj.components.map(c => c.internal)), [false, false], 'BE-07: weight<=30 heuristic removed — unlabelled components default to internal:false');

  // Explicit flags untouched
  const explicitSubj = r.coreSubjects.find(x => x.id === 'custom_explicit_kept');
  assert.deepStrictEqual(plain(explicitSubj.components.map(c => c.internal)), [true, false], 'explicit internal booleans are never overwritten by backfill');
}

// 4. Config.upsertComponent & RulesView (calibSave + compAdd) persist explicit internal booleans
{
  const { Config, RulesView } = loadEnv({ includeBagrutFacts: true, includeRulesView: true });

  // upsertComponent keeps internal:false even when weight is 20
  const upRes = Config.upsertComponent('core', 'history', '', null, { codes: ['96001'], weight: 20, internal: false });
  assert.strictEqual(upRes.ok, true);
  const added1 = Config.editRules().coreSubjects.find(s => s.id === 'history').components.find(c => c.codes.includes('96001'));
  assert.strictEqual(added1.internal, false, 'upsertComponent persists explicit internal:false on weight 20');

  // RulesView.calibSave saves internal:false on new core component with weight 20
  const fakeApp = {
    calibModel: () => [],
    calibDetach: RulesView.calibDetach,
    afterRulesEdit() {},
    formModal(title, fields, onSubmit) { this._modal = { title, fields, onSubmit }; }
  };
  const saveExt = RulesView.calibSave.call(fakeApp, {
    code: '96002', name: 'בחינה חיצונית קצרה', target: 'core:history:', sub: '', weight: '20', internal: ''
  }, null);
  assert.strictEqual(saveExt.ok, true);
  const added2 = Config.editRules().coreSubjects.find(s => s.id === 'history').components.find(c => c.codes.includes('96002'));
  assert.strictEqual(added2.internal, false, 'calibSave persists explicit internal:false when adding external weight 20');

  const saveInt = RulesView.calibSave.call(fakeApp, {
    code: '96003', name: 'עבודה מורחבת', target: 'core:history:', sub: '', weight: '60', internal: '1'
  }, null);
  assert.strictEqual(saveInt.ok, true);
  const added3 = Config.editRules().coreSubjects.find(s => s.id === 'history').components.find(c => c.codes.includes('96003'));
  assert.strictEqual(added3.internal, true, 'calibSave persists explicit internal:true when adding internal weight 60');

  // RulesView.compAdd exposes select field defaulting to external and saves explicit booleans
  RulesView.compAdd.call(fakeApp, { dataset: { kind: 'core', id: 'history', level: '' } });
  const intField = fakeApp._modal.fields.find(f => f.key === 'internal');
  assert.ok(intField && intField.type === 'select' && intField.value === '', 'compAdd includes compact internal select defaulting to external');
  const addExtRes = fakeApp._modal.onSubmit({ codes: '96004', weight: '20', internal: '', label: '' });
  assert.strictEqual(addExtRes.ok, true);
  RulesView.rulesDraftSave.call(fakeApp);
  const added4 = Config.editRules().coreSubjects.find(s => s.id === 'history').components.find(c => c.codes.includes('96004'));
  assert.strictEqual(added4.internal, false, 'compAdd persists explicit internal:false on weight 20');

  const addIntRes = fakeApp._modal.onSubmit({ codes: '96005', weight: '65', internal: '1', label: '' });
  assert.strictEqual(addIntRes.ok, true);
  RulesView.rulesDraftSave.call(fakeApp);
  const added5 = Config.editRules().coreSubjects.find(s => s.id === 'history').components.find(c => c.codes.includes('96005'));
  assert.strictEqual(added5.internal, true, 'compAdd persists explicit internal:true on weight 65');
}

console.log('internal-comp-flag.test.cjs: ALL PASSED');
