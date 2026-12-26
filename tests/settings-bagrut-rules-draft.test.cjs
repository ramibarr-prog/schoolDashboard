const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const configSrc = fs.readFileSync(path.join(root, 'js/config.js'), 'utf8');
const factsSrc = fs.readFileSync(path.join(root, 'js/bagrutFacts.js'), 'utf8');
const rulesSrc = fs.readFileSync(path.join(root, 'js/views/rulesView.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const styleCss = fs.readFileSync(path.join(root, 'css/style.css'), 'utf8');

// Static markup & styling checks for sticky draft bar
assert.match(indexHtml, /id="rulesDraftBar"[^>]*\bhidden\b/, 'rulesDraftBar must exist and start hidden');
assert.match(indexHtml, /data-act="rulesDraftSave"[^>]*>שמור והחל</, 'Save & Apply button must exist');
assert.match(indexHtml, /data-act="rulesDraftDiscard"[^>]*>בטל שינויים</, 'Discard button must exist');
assert.match(styleCss, /#panel-settings\s+\.sd-rules-draft-bar\s*\{[\s\S]*?position:\s*sticky;/, 'Draft bar must be sticky');

// Minimal DOM harness
const nodes = new Map();
const makeEl = (id, extra = {}) => {
  const el = {
    id,
    hidden: true,
    innerHTML: '',
    textContent: '',
    className: '',
    dataset: {},
    style: {},
    classList: {
      _set: new Set(),
      add(c) { this._set.add(c); },
      remove(c) { this._set.delete(c); },
      toggle(c, on) { if (on === undefined) { if (this._set.has(c)) this._set.delete(c); else this._set.add(c); } else if (on) this._set.add(c); else this._set.delete(c); },
      contains(c) { return this._set.has(c); }
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    setAttribute() {},
    addEventListener() {},
    ...extra
  };
  nodes.set(id, el);
  return el;
};

makeEl('rulesDraftBar', { hidden: true });
makeEl('rulesDraftWarn', { hidden: true });
makeEl('rulesCore');
makeEl('rulesMajor');
makeEl('rulesInternal');
makeEl('rulesPlan');
makeEl('rulesTabs');
makeEl('rulesWarnings');
makeEl('rulesGates');

const storage = new Map();
const events = [];
let saveCalls = 0;
let engineCalls = 0;
let setRulesCalls = 0;

const ctx = {
  console, Math, Date, Map, Set, JSON, Array, Object, String, Number, Boolean, RegExp, Promise, isFinite,
  setTimeout: () => 1,
  clearTimeout() {},
  localStorage: {
    getItem: k => storage.has(k) ? storage.get(k) : null,
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: k => storage.delete(k)
  },
  CustomEvent: function (name, opts) { return { type: name, detail: opts && opts.detail }; },
  dispatchEvent(ev) { events.push(ev.type); },
  addEventListener() {},
  UI: { esc: s => String(s ?? '') },
  Store: { groups: new Map(), loaded: { bagrut: false }, traineeList: () => [] },
  BagrutEngine: { evaluate: () => { engineCalls++; return {}; } },
  document: {
    getElementById: id => nodes.get(id) || null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {}
  }
};
ctx.window = ctx;
ctx.globalThis = ctx;

vm.createContext(ctx);
vm.runInContext(configSrc, ctx, { filename: 'config.js' });
vm.runInContext(factsSrc, ctx, { filename: 'bagrutFacts.js' });
vm.runInContext(rulesSrc, ctx, { filename: 'rulesView.js' });
Object.assign(ctx, vm.runInContext('({ Config, Util, BagrutFacts })', ctx));

ctx.Config.load();

// Wrap Config.save and Config.setRules to spy on calls
const origSave = ctx.Config.save.bind(ctx.Config);
ctx.Config.save = function (...args) { saveCalls++; return origSave(...args); };
const origSetRules = ctx.Config.setRules.bind(ctx.Config);
ctx.Config.setRules = function (...args) { setRulesCalls++; return origSetRules(...args); };

const toasts = [];
let drawerRenders = 0;
const app = {
  state: { selectedCoreSubjectId: 'history', rulesTab: 'core', settingsView: 'rules', sim: {} },
  canEdit: () => true,
  requireEdit: () => true,
  renderCohortUi() {},
  toast: (msg, type) => toasts.push({ msg, type }),
  renderRulesDrawer(...args) {
    drawerRenders++;
    return ctx.RulesView.renderRulesDrawer.apply(this, args);
  }
};

// Initial render loads draft cleanly (not dirty)
app.renderRulesDrawer();
assert.strictEqual(ctx.RulesView.isDraftDirty(), false, 'Initially not dirty');
assert.strictEqual(nodes.get('rulesDraftBar').hidden, true, 'Draft bar hidden initially');

const origHistoryWeight0 = ctx.Config.editRules().coreSubjects.find(s => s.id === 'history').components[0].weight;
const origHistoryWeight1 = ctx.Config.editRules().coreSubjects.find(s => s.id === 'history').components[1].weight;
const origMagen = ctx.Config.editRules().coreSubjects.find(s => s.id === 'history').components[1].magenWeight;

// Build lightweight DOM weight bar mocks for live input updates
const totalEl = { textContent: '', className: '' };
const blockEl = {
  dataset: { defaultMagen: '30' },
  querySelector: sel => sel === '[data-weight-total]' ? totalEl : null,
  querySelectorAll: () => [
    { dataset: { internal: '1' }, querySelector: sel => sel === '[data-chg="compWeight"]' ? { value: '40' } : sel === '[data-chg="compEnabled"]' ? { checked: true } : null },
    { dataset: { internal: '0' }, querySelector: sel => sel === '[data-chg="compWeight"]' ? { value: '70' } : sel === '[data-chg="compMagen"]' ? { value: '45' } : sel === '[data-chg="compEnabled"]' ? { checked: true } : null }
  ]
};
const weightInput = {
  value: '40',
  dataset: { chg: 'compWeight', kind: 'core', id: 'history', level: '', i: '0' },
  closest: sel => sel === '[data-comp-block]' ? blockEl : null
};
const magenInput = {
  value: '45',
  dataset: { chg: 'compMagen', kind: 'core', id: 'history', level: '', i: '1' },
  closest: sel => sel === '[data-comp-block]' ? blockEl : null
};

const rendersBeforeTyping = drawerRenders;
const eventsBeforeTyping = events.length;

// 1. Multiple consecutive edits update draft + local DOM WITHOUT touching Config, save, sync, engine, or full re-render
ctx.RulesView.handleCompNumInput.call(app, weightInput);
ctx.RulesView.handleCompNumInput.call(app, magenInput);

assert.strictEqual(ctx.RulesView.isDraftDirty(), true, 'Draft becomes dirty after edits');
assert.strictEqual(nodes.get('rulesDraftBar').hidden, false, 'Sticky draft bar becomes visible');
assert.strictEqual(nodes.get('rulesDraftWarn').hidden, false, 'Amber warning appears when sum != 100%');
assert.match(nodes.get('rulesDraftWarn').textContent, /100%/, 'Warning mentions weight sum != 100%');
assert.match(totalEl.textContent, /110%/, 'Local block weight total updated immediately');

const draftHist = ctx.RulesView.getDraftRules().coreSubjects.find(s => s.id === 'history');
assert.strictEqual(draftHist.components[0].weight, 40, 'Draft weight updated');
assert.strictEqual(draftHist.components[1].magenWeight, 45, 'Draft magen updated');

// Config.editRules() MUST remain untouched!
const savedHist = ctx.Config.editRules().coreSubjects.find(s => s.id === 'history');
assert.strictEqual(savedHist.components[0].weight, origHistoryWeight0, 'Config weight untouched during editing');
assert.strictEqual(savedHist.components[1].magenWeight, origMagen, 'Config magen untouched during editing');
assert.strictEqual(saveCalls, 0, 'ZERO Config.save() calls during typing');
assert.strictEqual(setRulesCalls, 0, 'ZERO Config.setRules() calls during typing');
assert.strictEqual(engineCalls, 0, 'ZERO BagrutEngine calls during typing');
assert.strictEqual(events.length, eventsBeforeTyping, 'ZERO sd:rules-changed / sd:config-changed events during typing');
assert.strictEqual(drawerRenders, rendersBeforeTyping, 'ZERO full drawer re-renders on numeric input');

// 2. Discard restores original values and clears isDirty
ctx.RulesView.rulesDraftDiscard.call(app);
assert.strictEqual(ctx.RulesView.isDraftDirty(), false, 'Discard clears isDirty');
assert.strictEqual(nodes.get('rulesDraftBar').hidden, true, 'Sticky bar hides after discard');
assert.strictEqual(ctx.RulesView.getDraftRules().coreSubjects.find(s => s.id === 'history').components[0].weight, origHistoryWeight0, 'Draft weight restored after discard');
assert.strictEqual(saveCalls, 0, 'Discard never saves to Config');

// 3. Edit again, then Save & Apply commits ONCE, updates Config, emits rules-changed (cache invalidation), and clears isDirty
weightInput.value = '35';
ctx.RulesView.handleCompNumInput.call(app, weightInput);
const weightInput2 = {
  value: '65',
  dataset: { chg: 'compWeight', kind: 'core', id: 'history', level: '', i: '1' },
  closest: sel => sel === '[data-comp-block]' ? blockEl : null
};
ctx.RulesView.handleCompNumInput.call(app, weightInput2);

assert.strictEqual(ctx.RulesView.isDraftDirty(), true);
const eventsBeforeSave = events.length;
const revBeforeSave = ctx.Config.rev;

ctx.RulesView.rulesDraftSave.call(app);

assert.strictEqual(setRulesCalls, 1, 'Save & Apply calls Config.setRules() exactly ONCE');
assert.strictEqual(saveCalls, 1, 'Save & Apply calls Config.save() exactly ONCE');
assert.strictEqual(ctx.RulesView.isDraftDirty(), false, 'Save & Apply clears isDirty');
assert.strictEqual(nodes.get('rulesDraftBar').hidden, true, 'Sticky bar hides after Save & Apply');
assert.ok(ctx.Config.rev > revBeforeSave, 'Config.rev incremented so engine caches invalidate');
assert.ok(events.slice(eventsBeforeSave).includes('sd:rules-changed'), 'sd:rules-changed emitted on Save & Apply');
assert.strictEqual(ctx.Config.editRules().coreSubjects.find(s => s.id === 'history').components[0].weight, 35, 'New weight persisted in Config');
assert.strictEqual(ctx.Config.editRules().coreSubjects.find(s => s.id === 'history').components[1].weight, 65, 'Second weight persisted in Config');
assert.ok(toasts.some(t => t.msg.includes('נשמרו והוחלו')), 'Success toast shown after Save & Apply');

console.log('settings-bagrut-rules-draft.test.cjs: ALL PASSED');
