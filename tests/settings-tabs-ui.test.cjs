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

  // 5. 3-part effective final-grade bar & legend calculation
  const b30 = rulesCtx.RulesView.computeWeightBreakdown([
    { enabled: true, weight: 70, magenWeight: 30, internal: false },
    { enabled: true, weight: 30, internal: true }
  ], 30);
  assert.strictEqual(b30.exam, 49);
  assert.strictEqual(b30.magen, 21);
  assert.strictEqual(b30.internal, 30);
  assert.strictEqual(b30.text, 'בחינה 49% • מגן 21% • הערכה פנימית 30%');

  const b50 = rulesCtx.RulesView.computeWeightBreakdown([
    { enabled: true, weight: 70, magenWeight: 50, internal: false },
    { enabled: true, weight: 30, internal: true }
  ], 30);
  assert.strictEqual(b50.exam, 35);
  assert.strictEqual(b50.magen, 35);
  assert.strictEqual(b50.internal, 30);
  assert.strictEqual(b50.text, 'בחינה 35% • מגן 35% • הערכה פנימית 30%');

  const b100 = rulesCtx.RulesView.computeWeightBreakdown([
    { enabled: true, weight: 70, magenWeight: 100, internal: false },
    { enabled: true, weight: 30, internal: true }
  ], 30);
  assert.strictEqual(b100.exam, 0);
  assert.strictEqual(b100.magen, 70);
  assert.strictEqual(b100.internal, 30);
  assert.strictEqual(b100.text, 'מגן 70% • הערכה פנימית 30%');
  assert.ok(!b100.text.includes('בחינה'), '0% exam must be omitted from legend');

  const bFrac = rulesCtx.RulesView.computeWeightBreakdown([
    { enabled: true, weight: 50, magenWeight: 45, internal: false }
  ], 30);
  assert.strictEqual(bFrac.magen, 22.5, 'Fractional magen share preserves 1 decimal place');
  assert.strictEqual(bFrac.exam, 27.5);

  // 6. Live tooltip without duplicate "בחינה X%" text in row
  const meta30 = rulesCtx.RulesView.magenSplitMeta(30, 70);
  assert.strictEqual(meta30.title, 'בתוך השאלון: 30% מגן + 70% בחינה • מהציון הסופי: מגן 21% + בחינה 49%');
  assert.ok(!rulesSrc.includes('data-exam-complement'), 'Duplicate inline exam complement span must be removed from q-row');

  // 7. Live bar update + 350ms debounce + flush on blur without re-rendering input row
  const segs = { exam: { style: { width: '' } }, magen: { style: { width: '' } }, internal: { style: { width: '' } } };
  const barEl = { attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, querySelector: sel => { const m = sel.match(/\[data-seg="(\w+)"\]/); return m ? segs[m[1]] : null; } };
  const keyEl = { innerHTML: '' };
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
    querySelector: sel => sel === '[data-weight-bar]' ? barEl : sel === '[data-weight-key]' ? keyEl : sel === '[data-weight-total]' ? totalEl : null,
    querySelectorAll: sel => sel === '.q-row' ? [extRow, intRow] : []
  };
  magenInput.closest = sel => sel === '.q-row' ? extRow : sel === '[data-comp-block]' ? block : null;

  const savedPatches = [];
  let drawerRenders = 0;
  const editApp = {
    ...rulesCtx.RulesView,
    patchComp: (el, patch) => savedPatches.push({ el, patch }),
    renderRulesDrawer: () => { drawerRenders++; }
  };

  // Rapid sequence of magen edits
  magenInput.value = '40';
  editApp.handleCompNumInput(magenInput);
  assert.strictEqual(segs.magen.style.width, '28%', 'Bar updates immediately on step 1');
  magenInput.value = '50';
  editApp.handleCompNumInput(magenInput);
  assert.strictEqual(segs.magen.style.width, '35%', 'Bar updates immediately on step 2');
  assert.strictEqual(segs.exam.style.width, '35%');
  assert.strictEqual(segs.internal.style.width, '30%');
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
  editApp.handleCompNumInput(magenInput);
  assert.strictEqual(segs.exam.style.width, '0%');
  assert.strictEqual(segs.magen.style.width, '70%');
  editApp.flushPendingCompSaves();
  assert.strictEqual(savedPatches.length, 2, 'Flush commits pending edit immediately');
  assert.strictEqual(savedPatches[1].patch.magenWeight, 100);
}

// 8. CSS width, tabular-nums, 3-part bar & clean magen spacing
assert.match(styleCss, /#panel-settings\s+#rulesCore\s+\.q-row\s+\.q-num[\s\S]*?width:\s*7[4-9]px|80px/, 'Numeric inputs must be wide enough for 100');
assert.match(styleCss, /#panel-settings\s+#rulesCore\s+\.q-row\s+\.q-magen\s*\{[\s\S]*?font-variant-numeric:\s*tabular-nums/, 'Numeric inputs must use tabular-nums');
assert.match(styleCss, /#panel-settings\s+\.sd-weight-magen\s*\{\s*background:\s*#6b947e;/, 'Magen bar segment must use distinct sage green');
assert.match(styleCss, /#panel-settings\s+\.sd-weight-internal[\s\S]*?transition:\s*width\s+160ms\s+ease/, 'Bar segments must animate width smoothly');
assert.match(styleCss, /#panel-settings\s+#rulesCore\s+\.q-row\s+\.q-magen-group\s*\{[\s\S]*?gap:\s*[6-8]px/, 'Magen group must keep comfortable spacing');

console.log('settings-tabs-ui.test.cjs: ALL PASSED');
