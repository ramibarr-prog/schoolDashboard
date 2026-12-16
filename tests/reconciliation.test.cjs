'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const storage = fs.readFileSync(path.join(__dirname, '..', 'js', 'storage.js'), 'utf8');
const sanitize = storage.slice(storage.indexOf('function sanitizeState'), storage.indexOf('\nclass SyncEngine'));
const audit = storage.slice(storage.indexOf('const HomeroomAudit = {'), storage.indexOf('\nconst CloudSync = {'));
const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'reconciliation.js'), 'utf8');
const saved = new Map();
const elements = { summary: { innerHTML: '' }, groups: { innerHTML: '' } };
const context = {
  console, window: {},
  Util: { normId: String, norm: s => String(s || '').trim(), parseClass: (_, cls) => ({ classKey: cls, gradeKey: '', num: '' }), gl: () => '', esc: s => String(s) },
  Config: { data: { reconciliationDiff: null }, DATASET_KEYS: [], KEYS: { config: 'config' }, _write: () => ({ ok: true }), emit: () => {},
    getRosterEntry: () => context.roster, getHomeroomDisplayName: cls => ({ A: 'קואלה', B: 'מרחב רינה', C: 'זיקית' }[cls] || cls) },
  GroupAnalyzer: { placementAnomalies: () => { throw new Error('placement must not be read'); } },
  SignalEngine: { prerequisitesFor: () => { throw new Error('signals must not be read'); } },
  Store: { loaded: { groups: true, grades: true }, trainees: new Map(), currentOf: () => { throw new Error('grades must not be read'); } },
  CloudSync: { homeroomAudit: { ready: true, signoffs: {} } },
  document: { getElementById: id => elements[id] },
  localStorage: { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value),
    removeItem: key => saved.delete(key) }
};
vm.createContext(context);
vm.runInContext(sanitize + '\n' + audit + '\n' + source + '\nwindow.audit = HomeroomAudit; window.sanitizeState = sanitizeState;', context);
const reconciliation = context.window.Reconciliation;
const homeroom = context.window.audit;
const app = { state: { showRoutineDuplicates: true }, toast: () => {} };
const person = (tz, name, homeroom) => ({ tz, name, homeroom });
const rows = [
  person('1', 'נועם כהן', 'A'), person('2', 'רוני לוי', 'A'),
  person('3', 'דנה שרון', 'A'), person('4', 'שחר אור', 'A'),
  person('5', 'פתוח עדיין', 'A'), person('8', 'היה ונעלם', 'A')
];
const signoffs = {
  A: { decisions: {
    '1': { action: 'transfer', targetClass: 'B' },
    '2': { action: 'left_school' },
    '3': { action: 'unassigned_inquiry' },
    '4': { action: 'unassigned_inquiry' },
    '5': { action: 'transfer', targetClass: 'B' }
  }, pendingStudents: [{ tz: '6', name: 'חדש אחד' }, { name: 'חדש שני' },
    { name: 'שם כפול' }, { tz: '8', name: 'היה ונעלם' }] }
};
context.roster = { data: rows };
context.CloudSync.homeroomAudit.signoffs = signoffs;
const before = reconciliation.capture(app);
assert.strictEqual(before.gaps.length, homeroom.report(rows, signoffs).length);
assert.strictEqual(before.gaps.length, 8);
const newRows = [
  person('1', 'נועם כהן', 'B'), person('4', 'שחר אור', 'C'),
  person('5', 'פתוח עדיין', 'A'), person('6', 'חדש אחד', 'B'),
  person('7', 'חדש שני', 'C'), person('9', 'שם כפול', 'A'), person('10', 'שם כפול', 'A')
];
context.roster = { data: newRows };
context.CloudSync.homeroomAudit.signoffs = {};
const result = reconciliation.finish(before);
assert.strictEqual(result.resolved.length, 6);
assert.strictEqual(result.remaining.length, homeroom.report(newRows, signoffs).length);
assert.strictEqual(result.remaining.length, 3, 'includes a newly opened gap and ambiguous name');
for (const label of [
  'נועם כהן · עבר מ־קואלה ל־מרחב רינה', 'רוני לוי · עזב בית ספר',
  'דנה שרון · הוסר מהמצבת', 'שחר אור · עבר מ־קואלה ל־זיקית',
  'חדש אחד · נקלט ב־מרחב רינה', 'חדש שני · נקלט ב־זיקית'
]) assert.ok(result.resolved.some(item => item.label === label), label);
assert.ok(result.remaining.some(item => item.label.includes('היה ונעלם')), 'newly opened gap appears in remaining');
assert.ok(result.remaining.some(item => item.label.includes('שם כפול')), 'ambiguous name remains open');
assert.strictEqual(Object.keys(homeroom.decisionsOpen('A', { '3': { action: 'unassigned_inquiry' } }, newRows)).length, 0,
  'removed inquiry is closed for the secretary report and cloud cleanup');
assert.strictEqual(reconciliation.diff(null, []), null);
const duplicate = { id: JSON.stringify(['pending', ['name', 'duplicate'], 'A']), label: 'duplicate' };
const multiset = reconciliation.diff([duplicate, duplicate], [duplicate]);
assert.strictEqual(multiset.resolved.length, 1, 'duplicate reports are counted individually');
assert.strictEqual(multiset.remaining.length, 1);
context.roster = null;
assert.strictEqual(reconciliation.capture(app), null);
context.roster = { data: newRows };

const placement = i => ({ id: JSON.stringify(['placement', ['dup', 'core', 'major'][i % 3], String(i), 'Math', '', '']), label: 'placement ' + i });
const old = {
  resolved: [placement(0), { id: JSON.stringify(['homeroom', 'transfer', '1', 'A', 'B']), label: 'העברת כיתה · נועם כהן · קואלה ← רינה' }],
  remaining: [...Array.from({ length: 627 }, (_, i) => placement(i)), result.remaining[0],
    { id: 'invalid', label: 'invalid' }, { id: JSON.stringify(['unknown', '1']), label: 'unknown' }],
  timestamp: result.timestamp + 1, incomplete: true, dismissed: true
};
const remote = context.window.sanitizeState({ app: 'schoolDashboard', reconciliationDiff: old });
context.Config.data.reconciliationDiff = remote.reconciliationDiff;
assert.strictEqual(reconciliation.get().resolved.length, 1);
assert.strictEqual(reconciliation.get().remaining.length, 1);
reconciliation.render(app, 'summary', true);
assert.ok(elements.summary.innerHTML.includes('עדכון מצבת אחד מהעדכון הקודם כבר תוקן במשו״ב ונסגר'));
assert.ok(elements.summary.innerHTML.includes('נותר 1 פתוח'));
assert.ok(elements.summary.innerHTML.includes('נועם כהן · עבר מ־קואלה ל־מרחב רינה'));
assert.ok(!elements.summary.innerHTML.includes('627') && !elements.summary.innerHTML.includes('placement'));
reconciliation.render(app, 'groups', false);
assert.ok(elements.groups.innerHTML.includes('הצג מה תוקן'));
reconciliation.dismiss(app);
reconciliation.render(app, 'groups', false);
assert.strictEqual(elements.groups.innerHTML, '');

reconciliation.save(app, { ...result, timestamp: old.timestamp + 1 });
reconciliation.render(app, 'groups', false);
assert.ok(elements.groups.innerHTML.includes('6 עדכוני מצבת') && elements.groups.innerHTML.includes('נותרו 3 פתוחים'));
reconciliation.save(app, { ...result, resolved: [result.resolved[0]], remaining: [], timestamp: old.timestamp + 2 });
reconciliation.render(app, 'groups', false);
assert.ok(elements.groups.innerHTML.includes('כל הפערים נסגרו'));
reconciliation.save(app, { ...result, resolved: [placement(0)], remaining: [placement(1)], timestamp: old.timestamp + 3 });
reconciliation.render(app, 'summary', true);
reconciliation.render(app, 'groups', false);
assert.strictEqual(elements.summary.innerHTML, '', 'placement-only old diff must be hidden in import');
assert.strictEqual(elements.groups.innerHTML, '', 'placement-only old diff must be hidden in groups');
reconciliation.save(app, { ...result, resolved: [], remaining: [result.remaining[0], placement(0)], timestamp: old.timestamp + 4 });
reconciliation.render(app, 'summary', true);
reconciliation.render(app, 'groups', false);
assert.ok(elements.summary.innerHTML.includes('פער מצבת אחד עדיין ממתין'));
assert.strictEqual(elements.groups.innerHTML, '');
reconciliation.save(app, {
  resolved: [],
  remaining: [
    { id: JSON.stringify(['homeroom', 'unassigned_inquiry', '3', 'A', '']), label: 'דנה שרון · לא אצלי ב־קואלה' },
    { id: JSON.stringify(['homeroom', 'unassigned_inquiry', '4', 'A', '']), label: 'שחר אור · לא אצלי — טעון בירור' }
  ],
  timestamp: old.timestamp + 5
});
assert.deepStrictEqual(reconciliation.get().remaining.map(item => item.label), [
  'דנה שרון · ממתין להסרה מהכיתה',
  'שחר אור · ממתין להסרה מהכיתה'
]);
reconciliation.save(app, null);
assert.strictEqual(reconciliation.get(), null);
console.log('PASS reconciliation: roster gaps, report counts, names, old cloud payload and display');
