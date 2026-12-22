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
  rulesCtx.window = rulesCtx;
  vm.runInNewContext(rulesSrc, rulesCtx, { filename: 'rulesView.js' });
  const rApp = { state: { selectedCoreSubjectId: '', sim: {} }, ...rulesCtx.RulesView, renderCohortUi() {}, renderRulesSections() {} };
  rApp.renderRulesDrawer();
  assert.strictEqual(accomCard.hidden, true, 'Accommodation clusters card must be hidden in rules view');
  assert.strictEqual(accomHost.innerHTML, 'stale', 'Accommodation clusters panel must not be rendered in rules view');

  // 5. Live exam complement calculation & DOM update
  const meta30 = rulesCtx.RulesView.magenSplitMeta(30, 70);
  assert.strictEqual(meta30.examText, 'בחינה 70%');
  assert.strictEqual(meta30.title, 'חלוקה בתוך השאלון (משקלו במקצוע: 70%): מגן 21% + בחינה 49% מהציון הסופי');

  const meta50 = rulesCtx.RulesView.magenSplitMeta(50, 70);
  assert.strictEqual(meta50.examText, 'בחינה 50%');

  const meta100 = rulesCtx.RulesView.magenSplitMeta(100, 70);
  assert.strictEqual(meta100.examText, 'בחינה 0%');

  const magenInput = { value: '50' };
  const weightInput = { value: '70' };
  const outSpan = { textContent: '' };
  const group = {
    dataset: { defaultMagen: '30', compWeight: '70' },
    title: '',
    querySelector: sel => sel === '[data-chg="compMagen"]' ? magenInput : sel === '[data-exam-complement]' ? outSpan : null
  };
  const row = {
    querySelector: sel => sel === '[data-magen-group]' ? group : sel === '[data-chg="compWeight"]' ? weightInput : null
  };
  magenInput.closest = sel => sel === '.q-row' ? row : null;

  rulesCtx.RulesView.updateMagenComplement(magenInput);
  assert.strictEqual(outSpan.textContent, 'בחינה 50%', 'Live complement updates to 50% for magen=50');
  assert.strictEqual(group.title, 'חלוקה בתוך השאלון (משקלו במקצוע: 70%): מגן 35% + בחינה 35% מהציון הסופי');

  magenInput.value = '100';
  rulesCtx.RulesView.updateMagenComplement(magenInput);
  assert.strictEqual(outSpan.textContent, 'בחינה 0%', 'Live complement updates to 0% for magen=100');
  assert.strictEqual(group.title, 'חלוקה בתוך השאלון (משקלו במקצוע: 70%): מגן 70% + בחינה 0% מהציון הסופי');
}

// 6. CSS width & tabular-nums for 3-digit magen/weight inputs and stable exam complement
assert.match(styleCss, /#panel-settings\s+#rulesCore\s+\.q-row\s+\.q-num[\s\S]*?width:\s*7[4-9]px|80px/, 'Numeric inputs must be wide enough for 100');
assert.match(styleCss, /#panel-settings\s+#rulesCore\s+\.q-row\s+\.q-magen\s*\{[\s\S]*?font-variant-numeric:\s*tabular-nums/, 'Numeric inputs must use tabular-nums');
assert.match(styleCss, /#panel-settings\s+#rulesCore\s+\.q-row\s+\.q-exam-complement\s*\{[\s\S]*?min-width:[\s\S]*?font-variant-numeric:\s*tabular-nums/, 'Exam complement must lock min-width and tabular-nums');

console.log('settings-tabs-ui.test.cjs: ALL PASSED');
