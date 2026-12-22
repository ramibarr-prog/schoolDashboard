const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const styleCss = fs.readFileSync(path.join(root, 'css/style.css'), 'utf8');
const rulesSrc = fs.readFileSync(path.join(root, 'js/views/rulesView.js'), 'utf8');

// 1. Static HTML hides the homeroom-org tab and pane and defaults to rules
assert.match(indexHtml, /id="settingsOverridesTab"[^>]*\bhidden\b/, 'settingsOverridesTab must be hidden in index.html');
assert.match(indexHtml, /id="settingsOverridesPane"[^>]*\bhidden\b/, 'settingsOverridesPane must be hidden in index.html');
assert.match(indexHtml, /data-view="rules"[^>]*aria-selected="true"/, 'rules tab must be selected by default in index.html');
assert.match(indexHtml, /data-settings-pane="rules" class="space-y-4">/, 'rules pane must be visible by default in index.html');

// 2. CSS no longer pushes admin tab to the left
assert.ok(!/#settingsTabs\s+\.settings-admin-tab\s*\{[^}]*margin-inline-start\s*:\s*auto/.test(styleCss), 'Admin tab must not use margin-inline-start: auto');

// 3. Flag and routing fallback in rulesView.js
assert.match(rulesSrc, /const\s+SHOW_HOMEROOM_ORG_TAB\s*=\s*false\s*;/, 'SHOW_HOMEROOM_ORG_TAB flag must be false');

const makeTab = view => ({
  dataset: { view },
  hidden: view === 'overrides' || view === 'system',
  attrs: {},
  setAttribute(k, v) { this.attrs[k] = String(v); },
  getAttribute(k) { return this.attrs[k]; }
});
const makePane = pane => ({
  dataset: { settingsPane: pane },
  hidden: pane !== 'rules'
});

const tabs = { overrides: makeTab('overrides'), rules: makeTab('rules'), system: makeTab('system') };
const panes = [makePane('overrides'), makePane('rules'), makePane('system')];

const ctx = {
  console, Math, Date, Map, Set, JSON, Array, Object, String, Number, Boolean, RegExp, Promise,
  UI: { esc: s => String(s ?? '') },
  document: {
    getElementById: () => null,
    querySelector: sel => {
      const m = sel.match(/\[data-view="(\w+)"\]/);
      return m ? tabs[m[1]] || null : null;
    },
    querySelectorAll: sel => {
      if (sel === '[data-settings-pane]') return panes;
      if (sel === '#settingsTabs [data-view]') return Object.values(tabs);
      return [];
    },
    addEventListener() {}
  },
  Config: { DATASET_KEYS: [] }
};
ctx.window = ctx;

vm.runInNewContext(rulesSrc, ctx, { filename: 'rulesView.js' });

let admin = false;
const app = {
  state: { settingsView: 'overrides', sim: {} },
  cloudService: () => ({ isAdmin: () => admin }),
  ...ctx.RulesView,
  unrecognizedCodes: () => []
};

// Non-admin with state pointing at hidden 'overrides' -> falls back to 'rules'
app.renderSettingsNav();
assert.strictEqual(app.state.settingsView, 'rules', 'Hidden overrides view normalizes to rules');
assert.strictEqual(tabs.overrides.hidden, true, 'overrides tab stays hidden');
assert.strictEqual(tabs.system.hidden, true, 'system tab stays hidden for non-admin');
assert.strictEqual(panes.find(p => p.dataset.settingsPane === 'rules').hidden, false, 'rules pane is visible');
assert.strictEqual(panes.find(p => p.dataset.settingsPane === 'overrides').hidden, true, 'overrides pane is hidden');
assert.strictEqual(tabs.rules.getAttribute('aria-selected'), 'true', 'rules tab is aria-selected');

// Non-admin attempting 'system' -> still falls back to 'rules'
app.state.settingsView = 'system';
app.renderSettingsNav();
assert.strictEqual(app.state.settingsView, 'rules', 'Non-admin cannot open system view');

// Admin sees 'system' and can open it, while 'overrides' remains hidden
admin = true;
app.state.settingsView = 'system';
app.renderSettingsNav();
assert.strictEqual(tabs.overrides.hidden, true, 'overrides tab remains hidden for admin');
assert.strictEqual(tabs.system.hidden, false, 'system tab is visible for admin');
assert.strictEqual(app.state.settingsView, 'system', 'Admin can open system view');
assert.strictEqual(panes.find(p => p.dataset.settingsPane === 'system').hidden, false, 'system pane is visible for admin');

// Admin losing role -> falls back to 'rules'
admin = false;
app.renderSettingsNav();
assert.strictEqual(app.state.settingsView, 'rules', 'Role loss falls back to visible rules tab');
assert.strictEqual(tabs.system.hidden, true, 'system tab hides on role loss');

// 4. Duplicate accommodation clusters panel is hidden in rules view
assert.match(rulesSrc, /const\s+SHOW_ACCOMMODATION_CLUSTERS_IN_RULES\s*=\s*false\s*;/, 'SHOW_ACCOMMODATION_CLUSTERS_IN_RULES flag must be false');
{
  const accomCard = { hidden: false };
  const accomHost = { innerHTML: 'stale', closest: sel => sel === 'details.cohort-card' ? accomCard : null };
  const rulesCtx = {
    console, Math, Date, Map, Set, JSON, Array, Object, String, Number, Boolean, RegExp, Promise, isFinite,
    setTimeout: (fn, ms) => { timerQueue.push({ fn, ms, cancelled: false }); return timerQueue.length; },
    clearTimeout: id => { if (timerQueue[id - 1]) timerQueue[id - 1].cancelled = true; },
    UI: { esc: s => String(s ?? '') },
    Util: { gl: g => g },
    Store: { groups: new Map() },
    BagrutFacts: { isInternalComp: () => false },
    Config: {
      DATASET_KEYS: [],
      ACCOMMODATION_CLUSTERS: ['א'],
      data: {},
      getCohortProfiles: () => ({}),
      getGradeCohortMap: () => ({}),
      getActiveCohortId: () => 'default',
      editRules: () => ({ coreSubjects: [], majors: [], internals: [], questionnaires: {}, gates: {}, passGrade: 55, borderlineMin: 45 }),
      rulesWarnings: () => [],
      pointsCompensation: () => ({ enabled: false }),
      magenWeight: () => 30
    },
    document: {
      getElementById: id => id === 'accomClusterSettings' ? accomHost : null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {}
    }
  };
  const timerQueue = [];
  rulesCtx.window = rulesCtx;
  vm.runInNewContext(rulesSrc, rulesCtx, { filename: 'rulesView.js' });
  const rApp = { state: { selectedCoreSubjectId: '', sim: {} }, ...rulesCtx.RulesView, renderCohortUi() {}, renderRulesSections() {} };
  rApp.renderRulesDrawer();
  assert.strictEqual(accomCard.hidden, true, 'Accommodation clusters card must be hidden in rules view');
  assert.strictEqual(accomHost.innerHTML, 'stale', 'Accommodation clusters panel must not be rendered in rules view');

  // 5. 3-part effective final-grade bar with inline labels (no legend below)
  const b30 = rulesCtx.RulesView.computeWeightBreakdown([
    { enabled: true, weight: 70, magenWeight: 30, internal: false },
    { enabled: true, weight: 30, internal: true }
  ], 30);
  assert.strictEqual(b30.exam, 49);
  assert.strictEqual(b30.magen, 21);
  assert.strictEqual(b30.internal, 30);
  assert.strictEqual(b30.examText, 'בחינה 49%');
  assert.strictEqual(b30.magenText, 'מגן 21%');
  assert.strictEqual(b30.internalText, 'פנימית 30%');
  assert.ok(!rulesSrc.includes('data-weight-key'), 'Legend row below bar must be removed');

  const bNarrow = rulesCtx.RulesView.computeWeightBreakdown([
    { enabled: true, weight: 60, magenWeight: 20, internal: false },
    { enabled: true, weight: 5, magenWeight: 100, internal: false },
    { enabled: true, weight: 35, internal: true }
  ], 30);
  assert.strictEqual(bNarrow.magenWidth, 17);
  const bSub15 = rulesCtx.RulesView.computeWeightBreakdown([
    { enabled: true, weight: 60, magenWeight: 20, internal: false },
    { enabled: true, weight: 40, internal: true }
  ], 30);
  assert.strictEqual(bSub15.magenWidth, 12);
  assert.strictEqual(bSub15.magenText, '12%', 'Narrow segment <15% shows percent only');
  const bTiny = rulesCtx.RulesView.computeWeightBreakdown([
    { enabled: true, weight: 60, magenWeight: 10, internal: false },
    { enabled: true, weight: 40, internal: true }
  ], 30);
  assert.strictEqual(bTiny.magenWidth, 6);
  assert.strictEqual(bTiny.magenText, '', 'Tiny segment <7% hides text inside bar');
  assert.strictEqual(bTiny.magenTitle, 'מגן 6%', 'Tiny segment keeps full title tooltip');

  const b50 = rulesCtx.RulesView.computeWeightBreakdown([
    { enabled: true, weight: 70, magenWeight: 50, internal: false },
    { enabled: true, weight: 30, internal: true }
  ], 30);
  assert.strictEqual(b50.examText, 'בחינה 35%');
  assert.strictEqual(b50.magenText, 'מגן 35%');
  assert.strictEqual(b50.internalText, 'פנימית 30%');

  const b100 = rulesCtx.RulesView.computeWeightBreakdown([
    { enabled: true, weight: 70, magenWeight: 100, internal: false },
    { enabled: true, weight: 30, internal: true }
  ], 30);
  assert.strictEqual(b100.examText, '');
  assert.strictEqual(b100.magenText, 'מגן 70%');
  assert.strictEqual(b100.internalText, 'פנימית 30%');

  // 6. Live tooltip without duplicate "בחינה X%" text in row
  const meta30 = rulesCtx.RulesView.magenSplitMeta(30, 70);
  assert.strictEqual(meta30.title, 'בתוך השאלון: 30% מגן + 70% בחינה • מהציון הסופי: מגן 21% + בחינה 49%');
  assert.ok(!rulesSrc.includes('data-exam-complement'), 'Duplicate inline exam complement span must be removed from q-row');

  // 7. Live bar update (width + text + title) + 350ms debounce + flush on blur without re-rendering input row
  const segs = {
    exam: { style: { width: '' }, textContent: '', title: '' },
    magen: { style: { width: '' }, textContent: '', title: '' },
    internal: { style: { width: '' }, textContent: '', title: '' }
  };
  const barEl = { attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, querySelector: sel => { const m = sel.match(/\[data-seg="(\w+)"\]/); return m ? segs[m[1]] : null; } };
  const totalEl = { textContent: '', className: '' };
  const magenInput = { value: '30', dataset: { chg: 'compMagen', kind: 'core', id: 'math', level: '5', i: '0' } };
  const weightInput = { value: '70', dataset: { chg: 'compWeight', kind: 'core', id: 'math', level: '5', i: '0' } };
  const group = {
    dataset: { defaultMagen: '30', compWeight: '70' },
    title: '',
    querySelector: sel => sel === '[data-chg="compMagen"]' ? magenInput : null
  };
  const extRow = {
    dataset: { internal: '0' },
    querySelector: sel => sel === '[data-magen-group]' ? group : sel === '[data-chg="compWeight"]' ? weightInput : sel === '[data-chg="compMagen"]' ? magenInput : sel === '[data-chg="compEnabled"]' ? { checked: true } : null
  };
  const intRow = {
    dataset: { internal: '1' },
    querySelector: sel => sel === '[data-chg="compWeight"]' ? { value: '30' } : sel === '[data-chg="compEnabled"]' ? { checked: true } : null
  };
  const block = {
    dataset: { defaultMagen: '30' },
    querySelector: sel => sel === '[data-weight-bar]' ? barEl : sel === '[data-weight-total]' ? totalEl : null,
    querySelectorAll: sel => sel === '.q-row' ? [extRow, intRow] : []
  };
  magenInput.closest = sel => sel === '.q-row' ? extRow : sel === '[data-comp-block]' ? block : null;

  const savedPatches = [];
  let drawerRenders = 0;
  // Simulate real App context (does NOT have flushPendingCompSaves / updateMagenComplement / scheduleCompCommit copied directly onto this)
  const appLike = {
    patchComp: (el, patch) => savedPatches.push({ el, patch }),
    renderRulesDrawer: () => { drawerRenders++; }
  };

  // Rapid sequence of magen edits
  magenInput.value = '40';
  rulesCtx.RulesView.handleCompNumInput.call(appLike, magenInput);
  assert.strictEqual(segs.magen.style.width, '28%', 'Bar updates immediately on step 1');
  assert.strictEqual(segs.magen.textContent, 'מגן 28%');
  magenInput.value = '50';
  rulesCtx.RulesView.handleCompNumInput.call(appLike, magenInput);
  assert.strictEqual(segs.magen.style.width, '35%', 'Bar updates immediately on step 2');
  assert.strictEqual(segs.magen.textContent, 'מגן 35%');
  assert.strictEqual(segs.exam.textContent, 'בחינה 35%');
  assert.strictEqual(segs.internal.textContent, 'פנימית 30%');
  assert.strictEqual(group.title, 'בתוך השאלון: 50% מגן + 50% בחינה • מהציון הסופי: מגן 35% + בחינה 35%');
  assert.strictEqual(savedPatches.length, 0, 'No heavy save during rapid edits');
  assert.strictEqual(drawerRenders, 0, 'No drawer re-render during rapid edits');

  // Fire only the latest active timer
  timerQueue.filter(t => !t.cancelled).forEach(t => { assert.strictEqual(t.ms, 350); t.fn(); });
  assert.strictEqual(savedPatches.length, 1, 'Debounced rapid edits commit only once');
  assert.strictEqual(savedPatches[0].patch.magenWeight, 50, 'Latest magenWeight is committed');
  assert.strictEqual(drawerRenders, 0, 'Commit does not destroy input row');

  // Blur flush saves immediately without waiting for timer
  magenInput.value = '100';
  rulesCtx.RulesView.handleCompNumInput.call(appLike, magenInput);
  assert.strictEqual(segs.exam.style.width, '0%');
  assert.strictEqual(segs.exam.textContent, '');
  assert.strictEqual(segs.magen.textContent, 'מגן 70%');
  rulesCtx.RulesView.flushPendingCompSaves.call(appLike);
  assert.strictEqual(savedPatches.length, 2, 'Flush commits pending edit immediately');
  assert.strictEqual(savedPatches[1].patch.magenWeight, 100);

  // 8. Regression test: compGrade persists expectedGrade when called on real App-like context (without flushPendingCompSaves on `this`)
  const historyRules = {
    coreSubjects: [
      { id: 'history', name: 'היסטוריה', units: 2, components: [{ codes: ['22261'], weight: 70, expectedGrade: 'יב', enabled: true }, { codes: ['22283'], weight: 30, expectedGrade: 'יב', enabled: true }] },
      { id: 'civics', name: 'אזרחות', units: 2, components: [{ codes: ['34271'], weight: 70, expectedGrade: 'יב', enabled: true }] }
    ],
    majors: [],
    internals: [],
    questionnaires: { '22261': { name: 'היסטוריה – בחינה', expectedGrade: 'יב' }, '22283': { name: 'היסטוריה – ציון בית-ספרי', expectedGrade: 'יב' }, '34271': { name: 'אזרחות', expectedGrade: 'יב' } },
    gates: {},
    passGrade: 55,
    borderlineMin: 45
  };
  let rulesCoreHtml = '';
  const gCtx = {
    console, Math, Date, Map, Set, JSON, Array, Object, String, Number, Boolean, RegExp, Promise, isFinite,
    setTimeout: () => 1,
    clearTimeout() {},
    UI: { esc: s => String(s ?? '') },
    Util: { gl: g => g === 'יא' ? 'י"א' : g === 'יב' ? 'י"ב' : g, ord: g => g === 'י' ? 10 : g === 'יא' ? 11 : 12 },
    Store: { groups: new Map() },
    BagrutFacts: { isInternalComp: c => c.codes[0] === '22283', compOrd: c => c.expectedGrade === 'יא' ? 11 : 12 },
    Config: {
      DATASET_KEYS: [],
      ACCOMMODATION_CLUSTERS: ['א'],
      data: {},
      withRules: (_, fn) => fn(),
      getCohortProfiles: () => ({}),
      getGradeCohortMap: () => ({}),
      getActiveCohortId: () => 'default',
      editRules: () => historyRules,
      rulesWarnings: () => [],
      pointsCompensation: () => ({ enabled: false }),
      magenWeight: () => 30,
      upsertComponent(kind, id, level, i, comp) {
        const s = historyRules.coreSubjects.find(x => x.id === id);
        s.components[i] = { ...s.components[i], ...comp };
        return { ok: true };
      }
    },
    document: {
      getElementById: id => id === 'rulesCore' ? { set innerHTML(v) { rulesCoreHtml = v; }, get innerHTML() { return rulesCoreHtml; }, querySelector: () => null } : null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {}
    }
  };
  gCtx.window = gCtx;
  vm.runInNewContext(rulesSrc, gCtx, { filename: 'rulesView.js' });
  const gradeApp = {
    state: { selectedCoreSubjectId: 'history', rulesTab: 'core', sim: {} },
    renderCohortUi() {},
    patchComp: gCtx.RulesView.patchComp,
    applyRule: gCtx.RulesView.applyRule,
    renderRulesDrawer: gCtx.RulesView.renderRulesDrawer
  };
  // Deliberately do NOT copy flushPendingCompSaves onto gradeApp
  gCtx.RulesView.compGrade.call(gradeApp, { dataset: { kind: 'core', id: 'history', level: '', i: '0' }, value: 'יא' });
  assert.strictEqual(historyRules.coreSubjects[0].components[0].expectedGrade, 'יא', 'expectedGrade persisted to history component');
  // Switch to civics and back to history
  gradeApp.state.selectedCoreSubjectId = 'civics';
  gradeApp.renderRulesDrawer();
  gradeApp.state.selectedCoreSubjectId = 'history';
  gradeApp.renderRulesDrawer();
  assert.ok(!rulesCoreHtml.includes('שכבות יעד:'), 'Duplicate target grades summary line must be removed');
  assert.match(rulesCoreHtml, /<option value="יא" selected>י"א<\/option>/, 'Select keeps י"א selected after switching subjects');

  // 9. Natural RTL DOM order in .q-row: checkbox -> q-name -> q-codes -> q-weight -> magen -> q-grade -> remove
  const idxName = rulesCoreHtml.indexOf('class="inp q-name"');
  const idxCodes = rulesCoreHtml.indexOf('class="inp q-codes"');
  const idxWeight = rulesCoreHtml.indexOf('class="q-weight-label"');
  const idxMagen = rulesCoreHtml.indexOf('class="q-magen-group"');
  const idxGrade = rulesCoreHtml.indexOf('class="inp q-grade"');
  assert.ok(idxName > 0 && idxName < idxCodes && idxCodes < idxWeight && idxWeight < idxMagen && idxMagen < idxGrade,
    'DOM order in .q-row must be q-name -> q-codes -> q-weight -> magen -> q-grade');
}

// 10. CSS width, tabular-nums, 3-part bar with inline labels & Grid alignment
assert.match(styleCss, /#panel-settings\s+#rulesCore\s+\.q-row\s+\.q-num[\s\S]*?width:\s*7[4-9]px|80px/, 'Numeric inputs must be wide enough for 100');
assert.match(styleCss, /#panel-settings\s+#rulesCore\s+\.q-row\s+\.q-magen\s*\{[\s\S]*?font-variant-numeric:\s*tabular-nums/, 'Numeric inputs must use tabular-nums');
assert.match(styleCss, /#panel-settings\s+\.sd-weight-magen\s*\{\s*background:\s*#6b947e;/, 'Magen bar segment must use distinct sage green');
assert.match(styleCss, /#panel-settings\s+\.sd-weight-internal[\s\S]*?transition:\s*width\s+160ms\s+ease/, 'Bar segments must animate width smoothly');
assert.match(styleCss, /grid-template-columns:\s*auto\s+minmax\(120px,\s*1\.25fr\)\s+minmax\(92px,\s*\.9fr\)\s+auto\s+136px\s+auto\s+auto/, 'Desktop .q-row uses tighter aligned CSS Grid columns');
assert.match(styleCss, /#panel-settings\s+#rulesCore\s+\.q-row\s+\.q-codes\s*\{[\s\S]*?direction:\s*ltr;[\s\S]*?text-align:\s*right;/, '.q-codes aligns questionnaire codes flush right in LTR order');
assert.match(styleCss, /@media\s*\(max-width:\s*860px\)\s*\{[\s\S]*?\.q-magen-slot-empty\s*\{\s*display:\s*none;/, 'Narrow fallback hides empty magen slot to avoid blank gap');

console.log('settings-tabs-ui.test.cjs: ALL PASSED');
