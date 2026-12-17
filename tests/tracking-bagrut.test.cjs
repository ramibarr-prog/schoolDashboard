'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

const storageMap = new Map();
const context = {
  console,
  window: {},
  document: {
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => []
  },
  localStorage: {
    getItem: k => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(String(k), String(v)),
    removeItem: k => storageMap.delete(k)
  },
  CustomEvent: function CustomEvent(type, init) { this.type = type; this.detail = init && init.detail; },
  dispatchEvent: () => {},
  addEventListener: () => {}
};
context.window = context;
context.globalThis = context;
context.SadinView = {
  trackingRows: list => list.map(t => ({ t, subjects: new Map(), overall: null, failing: 0 })),
  overallCell: () => ({ html: '—', title: '' }),
  subjectCell: () => '—'
};
context.Tracking = {
  data: {},
  error: '',
  idKey: v => String(v ?? '').replace(/\D/g, '').replace(/^0+(?=\d)/, ''),
  get: () => ({ status: null, statusUpdatedAt: null, statusUpdatedBy: '', notes: [] }),
  notes: () => []
};
// Guard: BagrutEngine.evaluate / BagrutPolicies must NEVER be called by tracking Bagrut mode.
context.BagrutEngine = {
  evaluate: () => { throw new Error('BagrutEngine.evaluate must not be called in tracking Bagrut mode'); }
};
context.BagrutPolicies = {
  evalFinalDiploma: () => { throw new Error('BagrutPolicies must not be called'); },
  evalAdaptivePace: () => { throw new Error('BagrutPolicies must not be called'); }
};

vm.createContext(context);
vm.runInContext(read('js/config.js'), context);
vm.runInContext(read('js/parser.js'), context);
vm.runInContext(read('js/bagrutFacts.js'), context);
vm.runInContext(read('js/groupAnalyzer.js'), context);
vm.runInContext(read('js/views/trackingView.js'), context);
vm.runInContext('Object.assign(window, { Util, Config, Parser, BagrutFacts, Store, GroupAnalyzer });', context);

const { Config, Store, BagrutFacts, TrackingView } = context;
Config.load();

// Build synthetic 12th-grade cohort (6 students)
const trainees = [
  { tz: '000000001', firstName: 'נועם', lastName: 'א', grade: 'יב', homeroom: 'יב1', className: '', track: 'רגילה' },
  { tz: '000000002', firstName: 'רוני', lastName: 'ב', grade: 'יב', homeroom: 'יב1', className: '', track: 'רגילה' },
  { tz: '000000003', firstName: 'דנה', lastName: 'ג', grade: 'יב', homeroom: 'יב1', className: '', track: 'רגילה' },
  { tz: '000000004', firstName: 'שחר', lastName: 'ד', grade: 'יב', homeroom: 'יב1', className: '', track: 'רגילה' },
  { tz: '000000005', firstName: 'עומר', lastName: 'ה', grade: 'יב', homeroom: 'יב1', className: '', track: 'רגילה' },
  { tz: '000000006', firstName: 'תמר', lastName: 'ו', grade: 'יב', homeroom: 'יב1', className: '', track: 'רגילה' }
];

const groups = [
  // Student 1: Math 4u + English 5u + Physics
  { tz: '000000001', gradeKey: 'יב', classKey: 'יב1', groupId: '101', groupName: 'מתמטיקה 4 יח"ל יב1 מורה א [101]', subject: 'מתמטיקה 4 יח"ל', teacher: 'מורה א', isTeacher: false },
  { tz: '000000001', gradeKey: 'יב', classKey: 'יב1', groupId: '201', groupName: 'אנגלית 5 יח"ל יב1 מורה ב [201]', subject: 'אנגלית 5 יח"ל', teacher: 'מורה ב', isTeacher: false },
  { tz: '000000001', gradeKey: 'יב', classKey: 'יב1', groupId: '301', groupName: 'פיזיקה 5 יח"ל יב1 מורה ג [301]', subject: 'פיזיקה 5 יח"ל', teacher: 'מורה ג', isTeacher: false },
  // Student 2: Duplicate math (4u + 5u), English 4u, Physics
  { tz: '000000002', gradeKey: 'יב', classKey: 'יב1', groupId: '101', groupName: 'מתמטיקה 4 יח"ל יב1 מורה א [101]', subject: 'מתמטיקה 4 יח"ל', teacher: 'מורה א', isTeacher: false },
  { tz: '000000002', gradeKey: 'יב', classKey: 'יב1', groupId: '102', groupName: 'מתמטיקה 5 יח"ל יב1 מורה ד [102]', subject: 'מתמטיקה 5 יח"ל', teacher: 'מורה ד', isTeacher: false },
  { tz: '000000002', gradeKey: 'יב', classKey: 'יב1', groupId: '202', groupName: 'אנגלית 4 יח"ל יב1 מורה ה [202]', subject: 'אנגלית 4 יח"ל', teacher: 'מורה ה', isTeacher: false },
  { tz: '000000002', gradeKey: 'יב', classKey: 'יב1', groupId: '301', groupName: 'פיזיקה 5 יח"ל יב1 מורה ג [301]', subject: 'פיזיקה 5 יח"ל', teacher: 'מורה ג', isTeacher: false },
  // Student 3: NO math group, Duplicate English (4u + 5u), Biology
  { tz: '000000003', gradeKey: 'יב', classKey: 'יב1', groupId: '201', groupName: 'אנגלית 5 יח"ל יב1 מורה ב [201]', subject: 'אנגלית 5 יח"ל', teacher: 'מורה ב', isTeacher: false },
  { tz: '000000003', gradeKey: 'יב', classKey: 'יב1', groupId: '202', groupName: 'אנגלית 4 יח"ל יב1 מורה ה [202]', subject: 'אנגלית 4 יח"ל', teacher: 'מורה ה', isTeacher: false },
  { tz: '000000003', gradeKey: 'יב', classKey: 'יב1', groupId: '302', groupName: 'ביולוגיה 5 יח"ל יב1 מורה ו [302]', subject: 'ביולוגיה 5 יח"ל', teacher: 'מורה ו', isTeacher: false },
  // Students 4, 5, 6: Math 4u
  { tz: '000000004', gradeKey: 'יב', classKey: 'יב1', groupId: '101', groupName: 'מתמטיקה 4 יח"ל יב1 מורה א [101]', subject: 'מתמטיקה 4 יח"ל', teacher: 'מורה א', isTeacher: false },
  { tz: '000000005', gradeKey: 'יב', classKey: 'יב1', groupId: '101', groupName: 'מתמטיקה 4 יח"ל יב1 מורה א [101]', subject: 'מתמטיקה 4 יח"ל', teacher: 'מורה א', isTeacher: false },
  { tz: '000000006', gradeKey: 'יב', classKey: 'יב1', groupId: '101', groupName: 'מתמטיקה 4 יח"ל יב1 מורה א [101]', subject: 'מתמטיקה 4 יח"ל', teacher: 'מורה א', isTeacher: false }
];

const mkAttempt = (tz, code, subject, sub, exam, fin, moed = 'קיץ תשפ"ו') => {
  const res = context.Parser.resolveAttempt(fin, exam, sub, code);
  return {
    tz, gradeKey: 'יב', subject, code: String(code),
    submission: String(sub ?? ''), exam: String(exam ?? ''), final: String(fin ?? ''),
    moed, cls: res.cls, shown: res.shown, scoreRaw: res.shown, derived: res.derived, partial: res.partial
  };
};

const bagrut = [
  // Core: History 22261 (5 students — most frequent), Civics 34271 (3 students), Literature 8281 (1 student — rare -> נוספים!)
  // Note: History 30% (22283) has 0 students -> must NOT appear as a column!
  mkAttempt('000000001', '22261', 'היסטוריה', '85', '80', '82'),
  mkAttempt('000000002', '22261', 'היסטוריה', '70', '60', '63'),
  mkAttempt('000000003', '22261', 'היסטוריה', '50', '40', '43'),
  mkAttempt('000000004', '22261', 'היסטוריה', '90', '92', '91'),
  mkAttempt('000000005', '22261', 'היסטוריה', '78', '80', '79'),
  mkAttempt('000000001', '34271', 'אזרחות', '88', '84', '85'),
  mkAttempt('000000002', '34271', 'אזרחות', '75', '72', '73'),
  mkAttempt('000000003', '34271', 'אזרחות', '66', '68', '67'),
  mkAttempt('000000001', '8281', 'ספרות', '90', '90', '90'), // rare (1/6)
  // Unlisted foreign code -> must go to extra (נוספים)
  mkAttempt('000000002', '999999', 'שאלון זר', '80', '75', '77'),
  // Non-bagrut traffic code (700181) -> must be ignored
  mkAttempt('000000001', '700181', 'חינוך תעבורתי', '', '', 'עבר'),
  // Math: Student 1 is in 4u group, has 4u code 35471 AND old 5u code 35581 (dropped from 5u to 4u!)
  mkAttempt('000000001', '35471', 'מתמטיקה', '82', '86', '84'),
  mkAttempt('000000001', '35581', 'מתמטיקה', '50', '34', '42'),
  mkAttempt('000000004', '35471', 'מתמטיקה', '78', '80', '79'),
  mkAttempt('000000005', '35471', 'מתמטיקה', '91', '93', '92'),
  // Physics (codeMode: 'any' in rules!): Student 1 has BOTH 36361 (mechanics) and 36371 (electricity)
  mkAttempt('000000001', '36361', 'פיזיקה', '88', '90', '89'),
  mkAttempt('000000001', '36371', 'פיזיקה', '82', '84', '83'),
  mkAttempt('000000002', '36361', 'פיזיקה', '74', '70', '71')
];

Store.raw = { roster: trainees, groups, grades: [], bagrut };
Store.loaded = { roster: true, groups: true, grades: false, bagrut: true };
Store.rebuild();

const list = Store.sortedTrainees();
const snap = BagrutFacts.trackingBagrutSnapshot('יב', list);

// 1. Short label formatters
assert.strictEqual(BagrutFacts.shortMajorName('מכטרוניקה / בקרת מכונות / רובוטיקה'), 'מכטרוניקה');
assert.strictEqual(BagrutFacts.shortCodeLabel('22283', Config.rulesForGrade('יב')), 'היסטוריה 22283 30%');
assert.strictEqual(BagrutFacts.shortCodeLabel('22261', Config.rulesForGrade('יב')), 'היסטוריה 22261');
assert.ok(!BagrutFacts.shortCodeLabel('34263', Config.rulesForGrade('יב')).includes('חלופית'), 'shortCodeLabel must not include long phrasing');

// 2. No fallback to default 4 units when trainee has no math group + dupMath / dupEnglish detection
const rec1 = snap.trainees.get('000000001');
const rec2 = snap.trainees.get('000000002');
const rec3 = snap.trainees.get('000000003');
assert.strictEqual(rec1.mathLevel, '4');
assert.strictEqual(rec1.dupMath, 0);
assert.strictEqual(rec2.dupMath, 2, 'Student 2 in 2 math groups must set dupMath=2');
assert.strictEqual(rec3.mathLevel, null, 'Student 3 without math group must NOT fall back to default 4 units');
assert.strictEqual(rec3.dupEnglish, 2, 'Student 3 in 2 english groups must set dupEnglish=2');
assert.ok(!rec1.byCode.has('700181'), 'Non-bagrut traffic code 700181 must be excluded');
assert.strictEqual(rec2.extra.length, 1);
assert.strictEqual(rec2.extra[0].code, '999999');

// 3. Core lens: frequency sorting (right-to-left), hiding 0-count 30% questionnaires, folding rare (1/6) & foreign to נוספים
const coreModel = TrackingView.buildBagrutModel(list, 'יב', { bagrutLens: 'core', bagrutLevel: 'all', bagrutMajor: '', bagrutExpanded: [] });
assert.deepStrictEqual(Array.from(coreModel.mainCols.map(c => c.code)), ['22261', '34271'], 'Columns must sort by frequency desc and omit 0-count 22283 and rare 8281');
assert.strictEqual(coreModel.mainCols[0].count, 5);
assert.strictEqual(coreModel.mainCols[1].count, 3);
assert.strictEqual(coreModel.hasMajorPeek, true, 'Core lens should include major peek column when majors exist');
assert.strictEqual(coreModel.hasExtras, true, 'Core lens should include נוספים for rare/unlisted codes');
assert.ok(coreModel.extrasByTz.get('000000001').some(x => x.code === '8281'), 'Rare core code 8281 (1/6) must fold into נוספים');
assert.ok(coreModel.extrasByTz.get('000000002').some(x => x.code === '999999'), 'Unlisted code 999999 must appear in נוספים');

// 4. Math lens filtered to 4 units: other-level code (35581 from 5u) must fold to נוספים
const math4Model = TrackingView.buildBagrutModel(list, 'יב', { bagrutLens: 'math', bagrutLevel: '4', bagrutMajor: '', bagrutExpanded: [] });
assert.ok(!math4Model.visibleStudents.some(t => t.tz === '000000003'), 'Student without math group must not appear in 4u filter');
assert.deepStrictEqual(Array.from(math4Model.mainCols.map(c => c.code)), ['35471']);
assert.ok(math4Model.extrasByTz.get('000000001').some(x => x.code === '35581'), 'Old 5u attempt 35581 must go to נוספים in 4u view');

// 5. Majors lens: keep each questionnaire code separate (do NOT merge codeMode: 'any')
const majorModel = TrackingView.buildBagrutModel(list, 'יב', { bagrutLens: 'majors', bagrutLevel: 'all', bagrutMajor: 'physics', bagrutExpanded: [] });
assert.deepStrictEqual(Array.from(majorModel.visibleStudents.map(t => t.tz)), ['000000001', '000000002'], 'Physics filter must show only active physics students');
assert.deepStrictEqual(Array.from(majorModel.mainCols.map(c => c.code)), ['36361', '36371'], 'Physics codes 36361 and 36371 must remain separate columns');

// 6. Empty bagrut state (e.g. 10th grade with no bagrut scores)
const grade10 = [{ tz: '000000010', name: 'חניך י', gradeKey: 'י', classKey: 'י1', inRoster: true }];
const emptyModel = TrackingView.buildBagrutModel(grade10, 'י', { bagrutLens: 'core', bagrutLevel: 'all', bagrutMajor: '', bagrutExpanded: [] });
assert.strictEqual(emptyModel.hasAnyData, false);
assert.strictEqual(emptyModel.mainCols.length, 0);

// 7. Backwards compatibility of loadColumnOrder() in current-grades mode
storageMap.set('sd.tracking.columns.v1', JSON.stringify(['subj:היסטוריה', 'avg']));
const fakeApp = { state: { tracking: { columnOrder: [] } }, toast: () => { throw new Error('loadColumnOrder should accept valid current columns'); } };
TrackingView.loadColumnOrder(fakeApp);
assert.deepStrictEqual(Array.from(fakeApp.state.tracking.columnOrder), ['subj:היסטוריה', 'avg']);

console.log('tracking-bagrut.test.cjs: all assertions passed');
