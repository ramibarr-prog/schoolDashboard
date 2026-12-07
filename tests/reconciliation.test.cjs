'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const storage = fs.readFileSync(path.join(__dirname, '..', 'js', 'storage.js'), 'utf8');
const audit = storage.slice(storage.indexOf('const HomeroomAudit = {'), storage.indexOf('\nconst CloudSync = {'));
const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'reconciliation.js'), 'utf8');
const saved = new Map();
const elements = { summary: { innerHTML: '' }, groups: { innerHTML: '' } };
const context = {
  console, window: {},
  Util: { normId: String, norm: s => String(s || '').trim(), parseClass: (_, cls) => ({ classKey: cls, gradeKey: '', num: '' }), gl: () => '', esc: s => String(s) },
  Config: { data: { reconciliationDiff: null }, KEYS: { config: 'config' }, _write: () => ({ ok: true }), emit: () => {},
    getRosterEntry: () => context.roster, getHomeroomDisplayName: cls => cls },
  Store: { loaded: { groups: true, grades: false }, trainees: new Map(), prerequisiteSets: { groups: new Set(['A']), sadin: new Set() },
    currentOf: () => [{ enrollmentStatus: 'unassigned', groupId: '42', subject: 'Science' }] },
  SignalEngine: { prerequisitesFor: () => ({ hasGroups: true, hasSadin: true }) },
  GroupAnalyzer: { placementAnomalies: () => ({ rows: context.placements }) },
  CloudSync: { homeroomAudit: { ready: true, signoffs: {} } },
  document: { getElementById: id => elements[id] },
  localStorage: { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value),
    removeItem: key => saved.delete(key) }
};
vm.createContext(context);
vm.runInContext(audit + '\n' + source, context);
const reconciliation = context.window.Reconciliation;
const app = { state: { showRoutineDuplicates: false }, toast: () => {} };
const person = { tz: '1', name: 'Student', homeroom: 'A', gradeKey: 'A' };
context.roster = { data: [person] };
context.CloudSync.homeroomAudit.signoffs = {
  A: { decisions: { '1': { action: 'transfer', targetClass: 'B' } },
    pendingStudents: [{ tz: '2', name: 'New' }, { name: 'Duplicate' }] }
};
context.placements = [{ kind: 'dup', kindLabel: 'Duplicate', tz: '1', t: person, subject: 'Math', sadinGroups: [] }];
const before = reconciliation.capture(app);
assert.strictEqual(before.gaps.length, 4);
context.roster = { data: [{ ...person, homeroom: 'B' }, { tz: '2', name: 'New', homeroom: 'A' },
  { tz: '3', name: 'Duplicate', homeroom: 'A' }, { tz: '4', name: 'Duplicate', homeroom: 'A' }] };
context.CloudSync.homeroomAudit.signoffs = {};
context.placements = [];
const result = reconciliation.finish(before);
assert.strictEqual(result.resolved.length, 3);
assert.strictEqual(result.remaining.length, 1, 'ambiguous pending name remains open');
assert.ok(result.remaining[0].label.includes('Duplicate'));
assert.ok(!('dismissed' in result));
assert.ok(result.timestamp > 0);

context.Store.loaded.groups = false;
const unavailable = reconciliation.finish(before);
assert.strictEqual(unavailable.resolved.length, 2, 'missing source must not look resolved');
assert.strictEqual(unavailable.remaining.length, 2);
context.Store.loaded.groups = true;
context.Store.prerequisiteSets.groups.clear();
assert.strictEqual(reconciliation.finish(before).remaining.length, 2, 'missing grade coverage must not look resolved');
assert.strictEqual(reconciliation.diff(null, []), null, 'first import has no comparison');
context.roster = null;
assert.strictEqual(reconciliation.capture(app), null);
saved.set('schoolDashboard.reconciliation.v1', JSON.stringify({ ...result, timestamp: result.timestamp - 1, dismissed: true }));
reconciliation.render(app, 'summary', true);
assert.strictEqual(elements.summary.innerHTML, '', 'legacy diff must not be used as current state');
assert.strictEqual(saved.has('schoolDashboard.reconciliation.v1'), false, 'legacy diff should be removed');
reconciliation.save(app, result);
reconciliation.render(app, 'summary', true);
assert.ok(elements.summary.innerHTML.includes('הצג מה תוקן'));
reconciliation.render(app, 'groups', false);
assert.ok(elements.groups.innerHTML.includes('נותרו 1 פתוחים'));
reconciliation.dismiss(app);
assert.deepStrictEqual([...saved.keys()], ['schoolDashboard.reconciliation.dismissedTimestamp.v1']);
assert.strictEqual(JSON.parse([...saved.values()][0]), result.timestamp);
reconciliation.render(app, 'groups', false);
assert.strictEqual(elements.groups.innerHTML, '');
reconciliation.save(app, { ...result, timestamp: result.timestamp + 1 });
reconciliation.render(app, 'groups', false);
assert.ok(elements.groups.innerHTML.includes('נותרו 1 פתוחים'), 'new timestamp must show again');
reconciliation.save(app, { ...result, resolved: [], timestamp: result.timestamp + 2 });
reconciliation.render(app, 'summary', true);
assert.ok(elements.summary.innerHTML.includes('עדיין ממתינים'));
reconciliation.render(app, 'groups', false);
assert.strictEqual(elements.groups.innerHTML, '');
reconciliation.save(app, null);
assert.strictEqual(reconciliation.get(app), null, 'clearing shared data clears the displayed summary');
context.roster = { data: [person] };
context.Store.trainees.set('1', person);
context.Store.loaded.grades = true;
context.Store.prerequisiteSets.groups.add('A');
context.Store.prerequisiteSets.sadin.add('A');
const withUnassigned = reconciliation.capture(app);
assert.ok(withUnassigned.gaps.some(item => item.label.includes('Science [42]')), 'unassigned current grades are included');
context.Store.currentOf = () => [];
assert.ok(reconciliation.finish(withUnassigned).resolved.some(item => item.label.includes('Science [42]')));
console.log('PASS reconciliation diff, audit cleanup, ambiguous names, missing data and first import');
