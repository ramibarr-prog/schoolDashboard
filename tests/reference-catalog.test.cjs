const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');

function loadEnv() {
  const listeners = [];
  const store = new Map();
  const ctx = {
    console, Math, Date, Map, Set, JSON, Array, Object, String, Number, Boolean, RegExp, Promise, isFinite, parseFloat, parseInt,
    TextEncoder, TextDecoder,
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: k => store.delete(k)
    },
    CustomEvent: function (name, init) { this.type = name; this.detail = init && init.detail; },
    dispatchEvent: ev => listeners.push(ev),
    addEventListener() {},
    document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] }
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;

  vm.createContext(ctx);
  for (const rel of ['js/config.js', 'js/syncMerge.js', 'js/parser.js']) {
    const code = fs.readFileSync(path.join(root, rel), 'utf8');
    vm.runInContext(code, ctx, { filename: rel });
  }
  return vm.runInContext('({ Config, Parser, SyncMerge })', ctx);
}

const ctx = loadEnv();
const { Config, Parser, SyncMerge } = ctx;

// 1. Default reference catalog comes from built-in questionnaires
const defCat = Config.getReferenceCatalog();
assert.strictEqual(defCat.source, 'default');
assert.ok(defCat.count >= 50, 'Built-in fallback catalog should contain default questionnaires');
const builtInLookup = Config.lookupReferenceQuestionnaire('035481');
assert.ok(builtInLookup && builtInLookup.source === 'default' && builtInLookup.magenWeight === 50);

// Snapshot existing cohort rules & expectedGrades BEFORE uploading any reference catalog
const cohortBefore = JSON.stringify(Config.data.cohortProfiles);
const civicsBefore = Config.editRules().coreSubjects.find(s => s.id === 'civics');
const origCivicsGrade = civicsBefore.components[0].expectedGrade;

// 2. Parse valid CSV with UTF-8 BOM, flexible headers, extra 'כיתה' column, and duplicate code
const csvWithBom = '\uFEFF' + [
  'סמל שאלון,שם מקצוע,שם שאלון,משקל יחסי,סוג היבחנות,משקל מגן 9501,עולים/מותאם,מחליף את,כיתה,הערה מיותרת',
  '034281,אזרחות,בחינה חיצונית,70%,חיצוני,30%,לא,,י,עמודה עודפת',
  '034283,אזרחות,הערכה בית ספרית,30%,פנימי,0%,לא,,יא,עמודה עודפת',
  '005384,היסטוריה,היסטוריה לעולים,70,חיצוני,30,עולים,22261,י,טקסט',
  '34281,אזרחות,בחינה חיצונית מעודכנת,70%,חיצוני,30%,לא,,יב,כפילות'
].join('\r\n');

const parsed = Parser.parseReferenceCatalogCsv(csvWithBom, { fileName: 'moe_2027.csv', uploadedAt: 1700000000000 });
assert.strictEqual(parsed.ok, true, 'Valid CSV must parse successfully');
assert.strictEqual(parsed.count, 3, 'Duplicate 034281/34281 must be deduplicated');
assert.strictEqual(parsed.duplicates, 1, 'Duplicate counter must equal 1');
assert.strictEqual(parsed.items['34281'].n, 'אזרחות – בחינה חיצונית מעודכנת');
assert.strictEqual(parsed.items['34281'].w, 70);
assert.strictEqual(parsed.items['34281'].i, 0);
assert.strictEqual(parsed.items['34281'].m, 30);
assert.strictEqual(parsed.items['34283'].i, 1);
assert.strictEqual(parsed.items['34283'].m, 0);
assert.strictEqual(parsed.items['5384'].im, 1);
assert.strictEqual(parsed.items['5384'].r, '22261');
// Iron rule: 'כיתה' and extra columns must NOT be stored
assert.strictEqual('expectedGrade' in parsed.items['34281'], false);
assert.strictEqual('grade' in parsed.items['34281'], false);

// 3. Save custom reference catalog and verify cohort rules & expectedGrade are untouched
const saveRes = Config.setReferenceCatalog(parsed);
assert.strictEqual(saveRes.ok, true, 'Saving valid reference catalog must succeed');
assert.strictEqual(JSON.stringify(Config.data.cohortProfiles), cohortBefore, 'Uploading reference catalog must NEVER alter cohort rules or expectedGrade');
assert.strictEqual(Config.editRules().coreSubjects.find(s => s.id === 'civics').components[0].expectedGrade, origCivicsGrade);

const activeCat = Config.getReferenceCatalog();
assert.strictEqual(activeCat.source, 'custom');
assert.strictEqual(activeCat.fileName, 'moe_2027.csv');
assert.strictEqual(activeCat.count, 3);
const lookedUp = Config.lookupReferenceQuestionnaire('34283');
assert.strictEqual(lookedUp.source, 'custom');
assert.strictEqual(lookedUp.internal, true);
assert.strictEqual(lookedUp.weight, 30);
// Fallback lookup for codes not in custom catalog still resolves from built-in catalog
const fallbackLookup = Config.lookupReferenceQuestionnaire('35481');
assert.strictEqual(fallbackLookup.source, 'default');

// 4. Reject invalid / empty / missing-column files without overwriting active catalog
const emptyRes = Parser.parseReferenceCatalogCsv('');
assert.strictEqual(emptyRes.ok, false);
const missingColsRes = Parser.parseReferenceCatalogAoa([['עמודה א', 'עמודה ב'], ['1', '2']]);
assert.strictEqual(missingColsRes.ok, false);
const noValidRowsRes = Parser.parseReferenceCatalogAoa([['סמל שאלון', 'שם שאלון'], ['abc', 'ללא קוד מספרי']]);
assert.strictEqual(noValidRowsRes.ok, false);
const badSave = Config.setReferenceCatalog(missingColsRes);
assert.strictEqual(badSave.ok, false);
assert.strictEqual(Config.getReferenceCatalog().source, 'custom', 'Failed upload must not overwrite active catalog');
assert.strictEqual(Config.getReferenceCatalog().fileName, 'moe_2027.csv');

// 5. SyncMerge tracks referenceCatalog as an atomic unit
const base = { referenceCatalog: null };
const local = { referenceCatalog: Config.data.referenceCatalog };
const remote = { referenceCatalog: null };
const merged = SyncMerge.mergeMain(base, local, remote);
assert.strictEqual(merged.X.length, 0);
assert.strictEqual(merged.merged.referenceCatalog.fileName, 'moe_2027.csv');

// 6. Export/Import preserves referenceCatalog and storage.js resetForNewYear keeps it
const exported = Config.exportObject();
assert.strictEqual(exported.referenceCatalog.fileName, 'moe_2027.csv');
const storageSrc = fs.readFileSync(path.join(root, 'js/storage.js'), 'utf8');
assert.match(storageSrc, /resetForNewYear[\s\S]*referenceCatalog:\s*Config\.data\.referenceCatalog\s*\|\|\s*null/, 'resetForNewYear must preserve referenceCatalog');

// 7. RulesView.openCalibModal auto-fills name, weight, internal & magenWeight from uploaded reference catalog
{
  const rulesCtx = {
    console, Math, Date, Map, Set, JSON, Array, Object, String, Number, Boolean, RegExp, Promise, isFinite,
    UI: { esc: s => String(s ?? '') },
    Util: { gl: g => g, norm: s => String(s ?? '').trim() },
    BagrutEngine: { isInternalComp: c => !!(c && c.internal) },
    Config,
    document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} }
  };
  rulesCtx.window = rulesCtx;
  vm.createContext(rulesCtx);
  vm.runInContext(fs.readFileSync(path.join(root, 'js/views/rulesView.js'), 'utf8'), rulesCtx, { filename: 'js/views/rulesView.js' });
  let modalHtml = '';
  const mockApp = {
    CALIB_ORDER: [],
    ...rulesCtx.RulesView,
    openModal(html) { modalHtml = html; },
    toast() {}
  };
  mockApp.openCalibModal(null, { code: '34283' });
  assert.ok(modalHtml.includes('אזרחות – הערכה בית ספרית'), 'Modal must auto-fill name from uploaded reference catalog');
  assert.ok(modalHtml.includes('value="30"'), 'Modal must auto-fill weight from uploaded reference catalog');
  assert.ok(modalHtml.includes('value="0"'), 'Modal must auto-fill magenWeight from uploaded reference catalog');
  assert.ok(modalHtml.includes('<option value="1" selected>הערכה פנימית'), 'Modal must auto-fill internal flag from uploaded reference catalog');
  assert.ok(modalHtml.includes('נמצא במילון הייחוס (קטלוג שהועלה)'), 'Modal must display reference catalog hint');
}

// 8. Reset back to built-in default catalog
const resetRes = Config.resetReferenceCatalog();
assert.strictEqual(resetRes.ok, true);
assert.strictEqual(Config.getReferenceCatalog().source, 'default');
assert.strictEqual(Config.data.referenceCatalog, null);
assert.strictEqual(JSON.stringify(Config.data.cohortProfiles), cohortBefore, 'Resetting reference catalog must not alter cohort rules');

console.log('reference-catalog.test.cjs: PASS');
