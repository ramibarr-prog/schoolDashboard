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

console.log('settings-tabs-ui.test.cjs: ALL PASSED');
