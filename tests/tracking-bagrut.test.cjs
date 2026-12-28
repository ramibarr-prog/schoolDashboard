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
  crypto: require('crypto'),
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
let cloudDirtyCount = 0;
context.CloudSync = {
  identity: () => ({ email: 'tester@school.il' }),
  markDirty: opts => { if (opts && opts.tracking) cloudDirtyCount++; },
  serverNow: () => Date.now()
};
context.SadinView = {
  trackingRows: list => list.map(t => ({ t, subjects: new Map(), overall: null, failing: 0 })),
  overallCell: () => ({ html: '—', title: '' }),
  subjectCell: () => '—'
};
// Guard: BagrutEngine.evaluate / BagrutPolicies must NEVER be called by tracking Bagrut mode.
context.BagrutEngine = {
  evaluate: () => { throw new Error('BagrutEngine.evaluate must not be called in tracking Bagrut mode'); }
};
context.BagrutPolicies = {
  evalFinalDiploma: () => { throw new Error('BagrutPolicies must not be called'); }
};

vm.createContext(context);
vm.runInContext(read('js/config.js'), context);
vm.runInContext(read('js/syncMerge.js'), context);
vm.runInContext(read('js/tracking.js'), context);
vm.runInContext(read('js/parser.js'), context);
vm.runInContext(read('js/bagrutFacts.js'), context);
vm.runInContext(read('js/groupAnalyzer.js'), context);
vm.runInContext(read('js/views/trackingView.js'), context);
vm.runInContext('Object.assign(window, { Util, Config, SyncMerge, Tracking, Parser, BagrutFacts, Store, GroupAnalyzer });', context);

const { Config, SyncMerge, Tracking, Store, BagrutFacts, TrackingView } = context;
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
  // Students 4, 5, 6: Math 4u + Visual Art major (0 bagrut scores!)
  { tz: '000000004', gradeKey: 'יב', classKey: 'יב1', groupId: '101', groupName: 'מתמטיקה 4 יח"ל יב1 מורה א [101]', subject: 'מתמטיקה 4 יח"ל', teacher: 'מורה א', isTeacher: false },
  { tz: '000000005', gradeKey: 'יב', classKey: 'יב1', groupId: '101', groupName: 'מתמטיקה 4 יח"ל יב1 מורה א [101]', subject: 'מתמטיקה 4 יח"ל', teacher: 'מורה א', isTeacher: false },
  { tz: '000000006', gradeKey: 'יב', classKey: 'יב1', groupId: '101', groupName: 'מתמטיקה 4 יח"ל יב1 מורה א [101]', subject: 'מתמטיקה 4 יח"ל', teacher: 'מורה א', isTeacher: false },
  { tz: '000000004', gradeKey: 'יב', classKey: 'יב1', groupId: '305', groupName: 'אמנות חזותית 5 יח"ל יב1 מורה ז [305]', subject: 'אמנות חזותית 5 יח"ל', teacher: 'מורה ז', isTeacher: false },
  { tz: '000000005', gradeKey: 'יב', classKey: 'יב1', groupId: '305', groupName: 'אמנות חזותית 5 יח"ל יב1 מורה ז [305]', subject: 'אמנות חזותית 5 יח"ל', teacher: 'מורה ז', isTeacher: false }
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
  // Hebrew: 11281 (6 students) and 11283 (3 students — 30%!) -> MUST stay adjacent under Hebrew, NOT split by History (5 students)!
  mkAttempt('000000001', '11281', 'עברית', '85', '88', '87'),
  mkAttempt('000000002', '11281', 'עברית', '75', '70', '72'),
  mkAttempt('000000003', '11281', 'עברית', '68', '64', '65'),
  mkAttempt('000000004', '11281', 'עברית', '90', '86', '87'),
  mkAttempt('000000005', '11281', 'עברית', '80', '82', '81'),
  mkAttempt('000000006', '11281', 'עברית', '77', '79', '78'),
  mkAttempt('000000001', '11283', 'עברית', '', '', '92'),
  mkAttempt('000000002', '11283', 'עברית', '', '', '84'),
  mkAttempt('000000003', '11283', 'עברית', '', '', '79'),
  // Core: History 22261 (5 students), Civics 34271 (3 students, incl. derived + partial exam-only!), Literature 8281 (1 student — rare -> נוספים!)
  // Note: History 30% (22283) has 0 students -> must NOT appear as a column!
  mkAttempt('000000001', '22261', 'היסטוריה', '85', '80', '82'),
  mkAttempt('000000002', '22261', 'היסטוריה', '70', '60', '63'),
  mkAttempt('000000003', '22261', 'היסטוריה', '50', '40', '43'),
  mkAttempt('000000004', '22261', 'היסטוריה', '90', '92', '91'),
  mkAttempt('000000005', '22261', 'היסטוריה', '78', '80', '79'),
  mkAttempt('000000001', '34271', 'אזרחות', '88', '84', ''),   // derived: true (no raw final!)
  mkAttempt('000000002', '34271', 'אזרחות', '', '66', ''),     // partial exam-only (no submission, no raw final!)
  mkAttempt('000000003', '34271', 'אזרחות', '66', '68', '67'), // raw final
  mkAttempt('000000001', '8281', 'ספרות', '90', '90', '90'),   // rare (1/6)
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

// 0. Label rename check: "הערות מעקב" instead of "ללא סדין"
const trackingViewSrc = read('js/views/trackingView.js');
assert.ok(trackingViewSrc.includes('הערות מעקב'), 'trackingView.js must use label "הערות מעקב"');
assert.ok(!trackingViewSrc.includes('ללא סדין'), 'trackingView.js must not contain old label "ללא סדין"');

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

// 3. Zero calculations: derived & partial attempts must NEVER show a computed final score
const derivedCivics = rec1.byCode.get('34271');
assert.strictEqual(derivedCivics.derived, true);
assert.strictEqual(derivedCivics.final, '', 'Derived attempt must have empty raw final');
const derivedRawFin = TrackingView.bagrutRawFinal(derivedCivics, 55);
assert.strictEqual(derivedRawFin.empty, true, 'Expanded סופי must show — for derived attempt');
assert.strictEqual(derivedRawFin.text, '—');
const derivedCollapsed = TrackingView.bagrutScoreDisplay(derivedCivics, 55);
assert.strictEqual(derivedCollapsed.text, '84', 'Collapsed derived attempt must show raw exam score');
assert.strictEqual(derivedCollapsed.partialTag, 'בחינה', 'Collapsed derived attempt must be tagged with בחינה');

const partialCivics = rec2.byCode.get('34271');
assert.strictEqual(TrackingView.bagrutRawFinal(partialCivics, 55).text, '—', 'Expanded סופי must show — for exam-only attempt');
const partialCollapsed = TrackingView.bagrutScoreDisplay(partialCivics, 55);
assert.strictEqual(partialCollapsed.text, '66');
assert.strictEqual(partialCollapsed.partialTag, 'בחינה');

// 4-7. Unified Bagrut sheet (no lens selector): deterministic block order core -> math (3->4->5) -> english (3->4->5) -> majors -> extras, no hasMajorPeek, ignores legacy bagrutLens
const coreModel = TrackingView.buildBagrutModel(list, 'יב', { bagrutLens: 'core', bagrutLevel: 'all', bagrutMajor: '', bagrutExpanded: [] });
const coreCodes = Array.from(coreModel.mainCols.map(c => c.code));
assert.strictEqual(coreModel.visibleStudents.length, list.length, 'Unified Bagrut sheet must show all filtered students');
assert.strictEqual(coreModel.hasMajorPeek, false, 'Unified Bagrut sheet must NOT include duplicate major peek column');
assert.strictEqual(coreModel.hasExtras, true, 'Unified Bagrut sheet must include נוספים for unlisted codes');
assert.ok(coreModel.extrasByTz.get('000000002').some(x => x.code === '999999'), 'Unlisted code 999999 must appear in נוספים');
assert.ok(coreCodes.includes('11281') && coreCodes.includes('11283') && coreCodes.includes('22261') && coreCodes.includes('34271') && coreCodes.includes('8281'), 'All active core codes with scores must appear as main columns');
assert.ok(coreCodes.includes('35471') && coreCodes.includes('35571'), 'Active math codes (including consolidated 35581->35571) must appear in unified sheet');
assert.ok(coreCodes.includes('36361') && coreCodes.includes('36371'), 'Active major codes (physics 36361/36371) must appear separately in unified sheet');
// Block order: core before math before english before majors
const idxCoreLast = Math.max(coreCodes.indexOf('11281'), coreCodes.indexOf('22261'), coreCodes.indexOf('34271'), coreCodes.indexOf('8281'));
const firstMathCol = coreModel.subjectGroups.find(g => g.block === 'math').cols[0];
const firstEngCol = coreModel.subjectGroups.find(g => g.block === 'english').cols[0];
const firstMajorCol = coreModel.subjectGroups.find(g => g.block === 'majors').cols[0];
const idxMathFirst = coreCodes.indexOf(firstMathCol.code);
const idxEngFirst = coreCodes.indexOf(firstEngCol.code);
const idxMajorFirst = coreCodes.indexOf(firstMajorCol.code);
assert.ok(idxCoreLast < idxMathFirst && idxMathFirst < idxEngFirst && idxEngFirst < idxMajorFirst, `Blocks must follow core -> math -> english -> majors order, got: ${coreCodes.join(', ')}`);
assert.strictEqual(coreModel.mainCols.find(c => c.code === '11283').roleLabel, '30%');
assert.strictEqual(firstMathCol.blockStart, true, 'First math column must have blockStart divider');
assert.strictEqual(firstEngCol.blockStart, true, 'First english column must have blockStart divider');
assert.strictEqual(firstMajorCol.blockStart, true, 'First major column must have blockStart divider');

// Legacy state with bagrutLens='math'/bagrutLevel='4' or bagrutLens='majors' is silently ignored and still returns the full unified sheet
const legacyMathModel = TrackingView.buildBagrutModel(list, 'יב', { bagrutLens: 'math', bagrutLevel: '4', bagrutMajor: '', bagrutExpanded: [] });
assert.deepStrictEqual(Array.from(legacyMathModel.mainCols.map(c => c.code)), coreCodes, 'Legacy bagrutLens/bagrutLevel must be ignored in unified sheet');
const legacyMajorModel = TrackingView.buildBagrutModel(list, 'יב', { bagrutLens: 'majors', bagrutLevel: 'all', bagrutMajor: 'art', bagrutExpanded: [] });
assert.deepStrictEqual(Array.from(legacyMajorModel.mainCols.map(c => c.code)), coreCodes, 'Legacy bagrutMajor must be ignored in unified sheet');

const renderedHost = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [], contains: () => false };
context.document.getElementById = id => (id === 'trackingRoot' ? renderedHost : null);
const renderApp = {
  state: {
    filters: { grade: 'יב', cls: 'all', track: 'all', q: '' },
    tracking: { status: 'all', query: '', sort: 'class', sortDir: 'asc', sheet: true, sheetMode: 'bagrut', bagrutLens: 'core', bagrutLevel: 'all', bagrutMajor: 'all', bagrutExpanded: [], columnOrder: [], focusSubject: '' }
  },
  toast: () => {}
};
TrackingView.render(renderApp);
assert.ok(!renderedHost.innerHTML.includes('data-tracking-bagrut-lens'), 'Grade Bagrut mode must NOT render lens selector buttons');
assert.ok(!renderedHost.innerHTML.includes('tracking-bagrut-col-peek'), 'Grade Bagrut mode must NOT render duplicate major peek column');
assert.ok(renderedHost.innerHTML.includes('tracking-block-start'), 'Unified Bagrut sheet must render block dividers');
assert.ok(renderedHost.innerHTML.includes('tracking-pin-notes') && !renderedHost.innerHTML.includes('tracking-notes-wide'), 'Bagrut sheet must keep compact pinned notes');

// 8. Grade with 0 bagrut scores still renders expected core/math/english 0/N primary columns and NO inactive majors
const grade10 = [{ tz: '000000010', name: 'חניך י', gradeKey: 'י', classKey: 'י1', inRoster: true }];
const emptyModel = TrackingView.buildBagrutModel(grade10, 'י', { bagrutLens: 'core', bagrutLevel: 'all', bagrutMajor: '', bagrutExpanded: [] });
const emptyCodes = Array.from(emptyModel.mainCols.map(c => c.code));
assert.strictEqual(emptyModel.hasAnyData, true, 'Grade with 0 bagrut scores must still render expected primary questionnaires');
assert.ok(emptyCodes.includes('8283') && emptyCodes.includes('8281'), 'Literature must always include both expected questionnaires (8283 and 8281) even at 0/N');
assert.ok(emptyCodes.includes('35173') && emptyCodes.includes('35472') && emptyCodes.includes('35572'), 'Math must always include all expected 3->4->5 questionnaires even at 0/N');
assert.ok(emptyModel.mainCols.every(c => c.count === 0), 'Empty grade columns must report count=0');
assert.ok(emptyModel.subjectGroups.every(g => g.block !== 'majors'), 'Grade with no enrolled students or scores in majors must NOT include inactive majors');

// 9. Backwards compatibility of loadColumnOrder() in current-grades mode
storageMap.set('sd.tracking.columns.v1', JSON.stringify(['subj:היסטוריה', 'avg']));
const fakeApp = { state: { tracking: { columnOrder: [] } }, toast: () => { throw new Error('loadColumnOrder should accept valid current columns'); } };
TrackingView.loadColumnOrder(fakeApp);
assert.deepStrictEqual(Array.from(fakeApp.state.tracking.columnOrder), ['subj:היסטוריה', 'avg']);

// === Stage B tests ===

// 10. No "כל השכבות" option in tracking grade selector + auto-normalization of state 'all'
const allGradeApp = {
  state: {
    filters: { grade: 'all', cls: 'all', track: 'all', q: '' },
    tracking: { status: 'all', tag: '', query: '', sort: 'class', sortDir: 'asc', sheet: true, sheetMode: 'bagrut', bagrutLens: 'core', bagrutLevel: 'all', bagrutMajor: '', bagrutExpanded: [], columnOrder: [], focusSubject: '' }
  },
  toast: () => {}
};
const allGradeModel = TrackingView.model(allGradeApp);
assert.strictEqual(allGradeModel.grade, 'יב', 'grade "all" must normalize to first grade with data (יב)');
assert.strictEqual(allGradeApp.state.filters.grade, 'יב', 'filters.grade must be normalized in place');
TrackingView.render(allGradeApp);
const gradeSelectMatch = renderedHost.innerHTML.match(/<select data-tracking-field="grade"[^>]*>([\s\S]*?)<\/select>/);
assert.ok(gradeSelectMatch, 'Grade select must be rendered');
assert.ok(!gradeSelectMatch[1].includes('value="all"'), 'Grade select must NOT include value="all"');
assert.ok(!gradeSelectMatch[1].includes('כל השכבות'), 'Grade select must NOT include "כל השכבות"');
assert.strictEqual(TrackingView.resolveGrade('all', [{ gradeKey: 'יא' }]), 'יא', 'resolveGrade must fall back to first populated grade (יא)');

// 11. Tracking.normalize / SyncMerge.normalizeTracking / SyncMerge.mergeRecord (LWW for tags & ignoredCodes)
const legacyPayload = {
  '000000001': { status: 'red', statusUpdatedAt: '2026-05-01T10:00:00.000Z', statusUpdatedBy: 'a@b.il', notes: [] }
};
const normLegacy = SyncMerge.normalizeTracking(legacyPayload);
assert.deepStrictEqual(Object.keys(normLegacy['1']).sort(), ['notes', 'status', 'statusUpdatedAt', 'statusUpdatedBy'], 'Legacy record stays clean and backward compatible');

const rawExtended = {
  '000000002': {
    status: null, statusUpdatedAt: null, statusUpdatedBy: '', notes: [],
    tags: ['  חנ"מ  ', '', 'חנ"מ', 'תגית ארוכה מאוד מאוד מאוד מאוד מאוד מאוד'],
    tagsUpdatedAt: '2026-05-02T10:00:00.000Z',
    ignoredCodes: ['0022261', '22261', '08281'],
    ignoredCodesUpdatedAt: '2026-05-02T11:00:00.000Z'
  }
};
const normExt = Tracking.normalize(rawExtended);
assert.deepStrictEqual(Array.from(normExt['2'].tags), ['חנ"מ', 'תגית ארוכה מאוד מאוד מאוד מאוד'], 'tags trimmed, deduped, non-empty, <=30 chars');
assert.deepStrictEqual(Array.from(normExt['2'].ignoredCodes), ['22261', '8281'], 'ignoredCodes stripped of leading zeros, deduped, sorted');

// LWW merge: local has newer tags & older status; remote has newer status, older tags, newer ignoredCodes, plus a note
const localRec = {
  status: 'orange', statusUpdatedAt: '2026-05-01T08:00:00.000Z', statusUpdatedBy: 'local@il',
  notes: [{ id: 'n1', text: 'הערה מקומית', author: 'local@il', createdAt: '2026-05-01T09:00:00.000Z' }],
  tags: ['עולה חדש'], tagsUpdatedAt: '2026-05-03T12:00:00.000Z',
  ignoredCodes: ['11281'], ignoredCodesUpdatedAt: '2026-05-01T08:00:00.000Z'
};
const remoteRec = {
  status: 'green', statusUpdatedAt: '2026-05-02T08:00:00.000Z', statusUpdatedBy: 'remote@il',
  notes: [{ id: 'n2', text: 'הערה מהענן', author: 'remote@il', createdAt: '2026-05-02T09:00:00.000Z' }],
  tags: ['ישן'], tagsUpdatedAt: '2026-05-01T12:00:00.000Z',
  ignoredCodes: ['22261'], ignoredCodesUpdatedAt: '2026-05-04T08:00:00.000Z'
};
const mergedRec = SyncMerge.mergeRecord(localRec, remoteRec);
assert.strictEqual(mergedRec.status, 'green', 'Newer status wins');
assert.strictEqual(mergedRec.notes.length, 2, 'Notes union preserved');
assert.deepStrictEqual(Array.from(mergedRec.tags), ['עולה חדש'], 'Newer tags wins without clobbering status/notes');
assert.deepStrictEqual(Array.from(mergedRec.ignoredCodes), ['22261'], 'Newer ignoredCodes wins independently');

// Record with ONLY a tag or ONLY ignoredCodes is saved and triggers CloudSync.markDirty
Tracking.data = {};
const dirtyBefore = cloudDirtyCount;
Tracking.addTag('000000005', 'עולה חדש');
assert.ok(cloudDirtyCount > dirtyBefore, 'addTag must trigger CloudSync.markDirty({ tracking: true })');
assert.deepStrictEqual(Array.from(Tracking.tags('000000005')), ['עולה חדש']);
assert.ok(Tracking.data['5'] && Tracking.data['5'].tagsUpdatedAt, 'Tag-only record must be stored in Tracking.data');

// 12. Auto-detection of חנ"מ & 12 שנות לימוד + manual tags without duplication + tag filter
Config.data.specialEdClasses = { 'יב2': true };
Config.data.traineeExceptions = {
  '000000004': { isException: true, overrideStatus: 'twelve', reason: 'מסלול אישי', trackOverride: '', note: '' }
};
// Add a special-ed class student and rebuild roster
const traineesWithSpec = [
  ...trainees,
  { tz: '000000007', firstName: 'יואב', lastName: 'ז', grade: 'יב', homeroom: 'יב2', className: 'יב חנמ', track: 'רגילה' }
];
Store.raw = { roster: traineesWithSpec, groups, grades: [], bagrut };
Store.rebuild();
const updatedList = Store.sortedTrainees();
const s4 = updatedList.find(t => t.tz === '000000004');
const s7 = updatedList.find(t => t.tz === '000000007');
const s6 = updatedList.find(t => t.tz === '000000006');
assert.deepStrictEqual(Array.from(Config.autoTagsForTrainee(s7)), ['חנ"מ'], 'Special-ed homeroom student auto-detected as חנ"מ');
assert.deepStrictEqual(Array.from(Config.autoTagsForTrainee(s4)), ['12 שנות לימוד'], 'Exception overrideStatus=twelve auto-detected as 12 שנות לימוד');
// Even if manual חנ"מ is added on auto-detected student 7, it must NOT duplicate
Tracking.addTag('000000007', 'חנ"מ');
const s7Tags = TrackingView.traineeTags(s7);
assert.deepStrictEqual(Array.from(s7Tags.auto), ['חנ"מ']);
assert.deepStrictEqual(Array.from(s7Tags.manual), [], 'Auto-detected חנ"מ must not duplicate in manual list');
assert.deepStrictEqual(Array.from(s7Tags.all), ['חנ"מ']);
// Manual חנ"מ on integrated student 6 in regular class
Tracking.addTag('000000006', 'חנ"מ');
const gradeSummary = Tracking.tagsForGrade(updatedList, t => Config.autoTagsForTrainee(t));
const specEntry = gradeSummary.find(x => x.tag === 'חנ"מ');
assert.strictEqual(specEntry.count, 2, 'חנ"מ count must include auto (s7, counted once) + manual (s6) = 2');
// Filter by tag חנ"מ must catch BOTH s6 (manual) and s7 (auto)
const tagFilterApp = {
  state: {
    filters: { grade: 'יב', cls: 'all', track: 'all', q: '' },
    tracking: { status: 'all', tag: 'חנ"מ', query: '', sort: 'class', sortDir: 'asc', sheet: true, sheetMode: 'current', bagrutLens: 'core', bagrutLevel: 'all', bagrutMajor: '', bagrutExpanded: [], columnOrder: [], focusSubject: '' }
  },
  toast: () => {}
};
const tagFilteredModel = TrackingView.model(tagFilterApp);
assert.deepStrictEqual(Array.from(tagFilteredModel.students.map(t => t.tz)).sort(), ['000000006', '000000007'], 'Tag filter must return both manual and auto-detected students');
// Render check: no hardcoded default tags like אתגר / מב"ר in tag editor quick picks
TrackingView.render(tagFilterApp);
assert.ok(!renderedHost.innerHTML.includes('data-tracking-tag-add="אתגר"'), 'Must not hardcode default tag אתגר');
assert.ok(!renderedHost.innerHTML.includes('data-tracking-tag-add="מב&quot;ר"'), 'Must not hardcode default tag מב"ר');
assert.ok(!renderedHost.innerHTML.includes('data-tracking-tag-add="חנ&quot;מ"'), 'Must not offer cosmetic quick-pick for system tag חנ"מ');
assert.ok(!renderedHost.innerHTML.includes('data-tracking-tag-add="12 שנות לימוד"'), 'Must not offer cosmetic quick-pick for system tag 12 שנות לימוד');
assert.ok(renderedHost.innerHTML.includes('data-tracking-tag-add="עולה חדש"'), 'Existing grade free tag must appear as quick-pick');
assert.ok(renderedHost.innerHTML.includes('זוהה אוטומטית מהכיתה / מסלול'), 'Auto tag must include explanatory tooltip');
// Tag popover UI/UX: close button × + separated "משויכות לחניך" and "הוספה מהירה" sections
assert.ok(renderedHost.innerHTML.includes('data-tracking-pop-close'), 'Tag popover must include close button');
assert.ok(renderedHost.innerHTML.includes('aria-label="סגור"'), 'Tag popover close button must have aria-label="סגור"');
assert.ok(renderedHost.innerHTML.includes('data-tracking-tag-section="assigned"') && renderedHost.innerHTML.includes('משויכות לחניך'), 'Tag popover must have assigned tags section');
assert.ok(renderedHost.innerHTML.includes('data-tracking-tag-section="quick"') && renderedHost.innerHTML.includes('הוספה מהירה'), 'Tag popover must have quick-add section');
assert.ok(renderedHost.innerHTML.includes('tracking-tag-divider'), 'Tag popover must separate assigned and quick-add sections with divider');
// removeTag works
Tracking.removeTag('000000006', 'חנ"מ');
assert.deepStrictEqual(Array.from(Tracking.tags('000000006')), []);

// 13. Ignored questionnaire codes in Bagrut mode: dimmed, not red/fail, excluded from column active count
const bagrutBeforeIgnore = TrackingView.buildBagrutModel(updatedList, 'יב', { bagrutLens: 'core', bagrutLevel: 'all', bagrutMajor: '', bagrutExpanded: [] });
const histColBefore = bagrutBeforeIgnore.mainCols.find(c => c.code === '22261');
assert.strictEqual(histColBefore.count, 5, 'History 22261 active count before ignore = 5');

// Mark student 3's failing History 22261 (score 43), student 6's EMPTY History 22261 (no score!), and student 2's extra unlisted 999999 as ignored
Tracking.toggleIgnoredCode('000000003', '022261');
Tracking.toggleIgnoredCode('000000006', '22261');
Tracking.toggleIgnoredCode('000000002', '999999');
assert.strictEqual(Tracking.isCodeIgnored('000000003', '22261'), true);
assert.strictEqual(Tracking.isCodeIgnored('000000006', '22261'), true);
const bagrutAfterIgnore = TrackingView.buildBagrutModel(updatedList, 'יב', { bagrutLens: 'core', bagrutLevel: 'all', bagrutMajor: '', bagrutExpanded: ['22261'] });
const histColAfter = bagrutAfterIgnore.mainCols.find(c => c.code === '22261');
assert.strictEqual(histColAfter.count, 4, 'History 22261 active count after ignore must drop from 5 to 4');
assert.strictEqual(histColAfter.relevantTotal, 5, 'History 22261 denominator must exclude both ignored students (7 - 2 = 5)');

const bagrutRenderApp = {
  state: {
    filters: { grade: 'יב', cls: 'all', track: 'all', q: '' },
    tracking: { status: 'all', tag: '', query: '', sort: 'class', sortDir: 'asc', sheet: true, sheetMode: 'bagrut', bagrutLens: 'core', bagrutLevel: 'all', bagrutMajor: '', bagrutExpanded: [], columnOrder: [], focusSubject: '' }
  },
  toast: () => {}
};
TrackingView.render(bagrutRenderApp);
assert.ok(renderedHost.innerHTML.includes('4/5'), 'Header active count must reflect 4/5 after ignoring 1 scored and 1 empty student');
assert.ok(renderedHost.innerHTML.includes('סומן כלא רלוונטי למסלול · לחץ להחזרה'), 'Ignored cell must display exact restore tooltip');
assert.ok(renderedHost.innerHTML.includes('אין ציון · לחץ לסימון כלא רלוונטי למסלול'), 'Non-ignored empty cell must display clickable ignore tooltip');
assert.ok(renderedHost.innerHTML.includes('tracking-bagrut-chip-ignored'), 'Ignored נוספים chip must be marked ignored');
// Student 3's failing 43 cell must be ignored and NOT colored red (.tracking-bagrut-fail)
const s3CellMatch = renderedHost.innerHTML.match(/<td class="([^"]*)" data-tracking-bagrut-cell="22261"[^>]*><button[^>]*data-tz="000000003"/);
assert.ok(s3CellMatch, 'Student 3 History 22261 cell must be rendered');
assert.ok(s3CellMatch[1].includes('tracking-bagrut-ignored'), 'Ignored failing cell must have tracking-bagrut-ignored');
assert.ok(!s3CellMatch[1].includes('tracking-bagrut-fail'), 'Ignored failing cell must NOT have tracking-bagrut-fail');
// Student 6's empty cell in 22261 must show "לא רלוונטי" instead of "—"
const s6CellMatch = renderedHost.innerHTML.match(/<td class="([^"]*)" data-tracking-bagrut-cell="22261"[^>]*><button[^>]*data-tz="000000006"[^>]*>([\s\S]*?)<\/button>/);
assert.ok(s6CellMatch, 'Student 6 ignored empty cell in 22261 must be rendered as clickable button');
assert.ok(s6CellMatch[1].includes('tracking-bagrut-ignored-empty-cell'), 'Ignored empty cell must have quiet gray background class');
assert.ok(s6CellMatch[2].includes('לא רלוונטי') && !s6CellMatch[2].includes('—'), 'Ignored empty cell must display "לא רלוונטי" instead of "—"');

// Toggle both back to restore
Tracking.toggleIgnoredCode('000000003', '22261');
Tracking.toggleIgnoredCode('000000006', '22261');
const bagrutRestored = TrackingView.buildBagrutModel(updatedList, 'יב', { bagrutLens: 'core', bagrutLevel: 'all', bagrutMajor: '', bagrutExpanded: [] });
const histRestored = bagrutRestored.mainCols.find(c => c.code === '22261');
assert.strictEqual(histRestored.count, 5, 'Restoring ignored codes must restore active count to 5');
assert.strictEqual(histRestored.relevantTotal, 7, 'Restoring ignored codes must restore denominator to 7');

// 14. Current-grades (SadinView.subjectCell) missed-events Hebrew singular/plural & visual separation
const sadinCtx = {
  console,
  window: {},
  Util: context.Util,
  Config: context.Config,
  Store: context.Store,
  GroupAnalyzer: context.GroupAnalyzer,
  SignalEngine: {
    prerequisitesFor: () => ({ hasGroups: true }),
    isConfirmedMissed: () => true,
    isPassingScore: v => v >= 55,
    subjectState: subj => ({ missed: subj.missed ? subj.missed.size : 0, fail: subj.avg != null && subj.avg < 55 })
  }
};
sadinCtx.window = sadinCtx;
vm.createContext(sadinCtx);
vm.runInContext(read('js/views/sadinView.js'), sadinCtx);
const RealSadin = sadinCtx.SadinView;
assert.strictEqual(RealSadin.formatMissedCount(0), '');
assert.strictEqual(RealSadin.formatMissedCount(1), '1 הוחמץ', 'Singular missed count must be "1 הוחמץ"');
assert.strictEqual(RealSadin.formatMissedCount(2), '2 הוחמצו', 'Plural missed count must be "2 הוחמצו"');

const mkSubj = (avg, missedCount) => {
  const missed = new Map();
  for (let i = 1; i <= missedCount; i++) missed.set(`k${i}`, { key: `k${i}`, eventName: `בוחן ${i}`, date: '2026-03-01', weight: 10 });
  return { name: 'היסטוריה', gradeKey: 'יב', avg, events: [], entries: [], missed };
};
const sampleTrainee = { tz: '000000001', gradeKey: 'יב' };
const cellNoScore1 = RealSadin.subjectCell(mkSubj(null, 1), sampleTrainee);
assert.ok(cellNoScore1.includes('ללא ציון') && cellNoScore1.includes('1 הוחמץ'), 'No-score + 1 missed must show "ללא ציון" and "1 הוחמץ"');
assert.ok(!cellNoScore1.includes('has-num'), 'No-score cell must stay inline-flex without has-num grid');
assert.ok(!cellNoScore1.includes('חסר 1 הוחמצו') && !cellNoScore1.includes('>חסר<'), 'Must not render broken "חסר 1 הוחמצו"');
const cellNoScore0 = RealSadin.subjectCell(mkSubj(null, 0), sampleTrainee);
assert.ok(cellNoScore0.includes('>—<') && !cellNoScore0.includes('miss-grade'), 'No-score + 0 missed must remain "—"');
const cellScore2 = RealSadin.subjectCell(mkSubj(81, 2), sampleTrainee);
assert.ok(cellScore2.includes('sadin-cell-val has-num has-missed') && cellScore2.includes('>81<') && cellScore2.includes('2 הוחמצו'), 'Numeric score + 2 missed must render grid-aligned score and "2 הוחמצו" pill');

// 15. Current-grades tiered highlighting (<60 / missed-only = red, 60-69 = orange, 70+ = green, empty = neutral) & CSS rules
const origSadin = context.SadinView;
const mkCurrSubj = (name, avg, hasMissed = false) => ({
  name, avg, events: avg != null ? [{}] : [], missed: hasMissed ? new Map([['m1', {}]]) : new Map()
});
context.SadinView = {
  trackingRows: list => list.map(t => {
    if (t.tz === '000000001') {
      return {
        t, overall: 59, failing: 2,
        subjects: new Map([
          ['היסטוריה', mkCurrSubj('היסטוריה', 0)],
          ['מתמטיקה', mkCurrSubj('מתמטיקה', 59.4)]
        ])
      };
    }
    if (t.tz === '000000002') {
      return {
        t, overall: 60, failing: 0,
        subjects: new Map([
          ['היסטוריה', mkCurrSubj('היסטוריה', 59.6)],
          ['מתמטיקה', mkCurrSubj('מתמטיקה', 69.4)]
        ])
      };
    }
    if (t.tz === '000000003') {
      return {
        t, overall: 70, failing: 0,
        subjects: new Map([
          ['היסטוריה', mkCurrSubj('היסטוריה', 69.6)],
          ['מתמטיקה', mkCurrSubj('מתמטיקה', 92)]
        ])
      };
    }
    if (t.tz === '000000004') {
      return {
        t, overall: null, failing: 0,
        subjects: new Map([
          ['היסטוריה', mkCurrSubj('היסטוריה', null, true)],
          ['מתמטיקה', mkCurrSubj('מתמטיקה', null, false)]
        ])
      };
    }
    return { t, overall: null, failing: 0, subjects: new Map() };
  }),
  overallCell: row => ({ html: row.overall != null ? `<span class="sadin-score">${Math.round(row.overall)}</span>` : '—', title: '' }),
  subjectCell: subj => (subj && subj.avg != null ? `<span class="sadin-score">${Math.round(subj.avg)}</span>` : '—')
};
try {
  const currentApp = {
    state: {
      filters: { grade: 'יב', cls: 'all', track: 'all', q: '' },
      tracking: { status: 'all', tag: '', query: '', sort: 'class', sortDir: 'asc', sheet: true, sheetMode: 'current', bagrutLens: 'core', bagrutLevel: 'all', bagrutMajor: '', bagrutExpanded: [], columnOrder: [], focusSubject: 'היסטוריה' }
    },
    toast: () => {}
  };
  TrackingView.render(currentApp);
  const rowsHtml = renderedHost.innerHTML.match(/<tr>[\s\S]*?<\/tr>/g) || [];
  const row1 = rowsHtml.find(r => r.includes('data-tz="000000001"'));
  const row2 = rowsHtml.find(r => r.includes('data-tz="000000002"'));
  const row3 = rowsHtml.find(r => r.includes('data-tz="000000003"'));
  const row4 = rowsHtml.find(r => r.includes('data-tz="000000004"'));
  const row5 = rowsHtml.find(r => r.includes('data-tz="000000005"'));
  assert.ok(row1 && row2 && row3 && row4 && row5, 'Sample students must be rendered in current mode');

  const cellClasses = (rowHtml, colKey) => {
    const escaped = colKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = rowHtml.match(new RegExp(`<td class="([^"]*)" data-tracking-cell="${escaped}"`));
    assert.ok(m, `Cell ${colKey} must be rendered`);
    return m[1].split(/\s+/);
  };

  // Red (<60)
  assert.ok(cellClasses(row1, 'avg').includes('tracking-grade-low'), 'Overall avg 59 must receive tracking-grade-low');
  assert.ok(cellClasses(row1, 'subj:היסטוריה').includes('tracking-grade-low'), 'Subject score 0 must receive tracking-grade-low');
  assert.ok(cellClasses(row1, 'subj:היסטוריה').includes('tracking-column-focus'), 'Focused low subject must keep tracking-column-focus');
  assert.ok(cellClasses(row1, 'subj:מתמטיקה').includes('tracking-grade-low'), 'Subject score 59.4 (rounds to 59) must receive tracking-grade-low');

  // Orange (60-69)
  assert.ok(cellClasses(row2, 'avg').includes('tracking-grade-mid'), 'Overall avg 60 must receive tracking-grade-mid');
  assert.ok(cellClasses(row2, 'subj:היסטוריה').includes('tracking-grade-mid'), 'Subject score 59.6 (rounds to 60) must receive tracking-grade-mid');
  assert.ok(cellClasses(row2, 'subj:מתמטיקה').includes('tracking-grade-mid'), 'Subject score 69.4 (rounds to 69) must receive tracking-grade-mid');

  // Green (70+ -> tracking-grade-high)
  assert.ok(cellClasses(row3, 'avg').includes('tracking-grade-high'), 'Overall avg 70 must receive tracking-grade-high');
  assert.ok(cellClasses(row3, 'subj:היסטוריה').includes('tracking-grade-high'), 'Subject score 69.6 (rounds to 70) must receive tracking-grade-high');
  assert.ok(cellClasses(row3, 'subj:מתמטיקה').includes('tracking-grade-high'), 'Subject score 92 must receive tracking-grade-high');

  // Missed without score on subject -> red; null overall or empty subject without missed -> neutral
  assert.ok(cellClasses(row4, 'subj:היסטוריה').includes('tracking-grade-low'), 'Null subject score with missed event must receive tracking-grade-low');
  assert.ok(!cellClasses(row4, 'avg').some(c => c.startsWith('tracking-grade-')), 'Null overall must remain neutral');
  assert.ok(!cellClasses(row4, 'subj:מתמטיקה').some(c => c.startsWith('tracking-grade-')), 'Null score without missed event must remain neutral');
  assert.ok(!cellClasses(row5, 'avg').some(c => c.startsWith('tracking-grade-')), 'Student with no scores and no missed events must remain neutral');
} finally {
  context.SadinView = origSadin;
}

const styleCss = read('css/style.css');
assert.ok(styleCss.includes('.tracking-grade-low') && styleCss.includes('#f87171'), 'css/style.css must define true red #f87171');
assert.ok(styleCss.includes('.tracking-grade-mid') && styleCss.includes('#fb923c'), 'css/style.css must define true orange #fb923c');
assert.ok(styleCss.includes('.tracking-grade-high') && styleCss.includes('#6bd968'), 'css/style.css must define true green #6bd968');
assert.ok(styleCss.includes('.tracking-grade-low .miss-grade'), 'css/style.css must define .tracking-grade-low .miss-grade');
assert.ok(styleCss.includes('.tracking-grade-mid .miss-grade'), 'css/style.css must define .tracking-grade-mid .miss-grade');
assert.ok(styleCss.includes('.tracking-grade-high .miss-grade'), 'css/style.css must define .tracking-grade-high .miss-grade');
assert.ok(styleCss.includes('.tracking-bagrut-pass'), 'css/style.css must define .tracking-bagrut-pass');
assert.ok(styleCss.includes('.tracking-print-grade-low'), 'css/style.css must define .tracking-print-grade-low');
assert.ok(styleCss.includes('.tracking-print-grade-mid'), 'css/style.css must define .tracking-print-grade-mid');
assert.ok(styleCss.includes('.tracking-print-grade-high'), 'css/style.css must define .tracking-print-grade-high');
assert.ok(styleCss.includes('.tracking-print-bagrut-pass'), 'css/style.css must define .tracking-print-bagrut-pass');

// 16. Default column order in current-grades mode: avg, then core subjects, then English, then Math, then others alphabetically
storageMap.delete('sd.tracking.columns.v1');
const origSadin2 = context.SadinView;
context.SadinView = {
  trackingRows: list => list.map((t, idx) => idx === 0 ? {
    t, overall: 80, failing: 0,
    subjects: new Map([
      ['מוזיקה תולדות', mkCurrSubj('מוזיקה תולדות', 85)],
      ['מתמטיקה', mkCurrSubj('מתמטיקה', 78)],
      ['כלכלה חברתית', mkCurrSubj('כלכלה חברתית', 88)],
      ['עברית', mkCurrSubj('עברית', 82)],
      ['אנגלית', mkCurrSubj('אנגלית', 90)],
      ['היסטוריה', mkCurrSubj('היסטוריה', 70)]
    ])
  } : { t, overall: null, failing: 0, subjects: new Map() }),
  overallCell: () => ({ html: '—', title: '' }),
  subjectCell: () => '—'
};
try {
  const orderApp = {
    state: {
      filters: { grade: 'יב', cls: 'all', track: 'all', q: '' },
      tracking: { status: 'all', tag: '', query: '', sort: 'class', sortDir: 'asc', sheet: true, sheetMode: 'current', bagrutLens: 'core', bagrutLevel: 'all', bagrutMajor: '', bagrutExpanded: [], columnOrder: [], focusSubject: '' }
    },
    toast: () => {}
  };
  const orderModel = TrackingView.model(orderApp);
  assert.deepStrictEqual(
    Array.from(orderModel.columns.map(c => c.key)),
    ['avg', 'subj:היסטוריה', 'subj:עברית', 'subj:אנגלית', 'subj:מתמטיקה', 'subj:כלכלה חברתית', 'subj:מוזיקה תולדות'],
    'Default column order must be avg, general core subjects, English, Math, then remaining subjects alphabetically'
  );
} finally {
  context.SadinView = origSadin2;
}

// 17. Final Bagrut 54.5 exception (green tracking-bagrut-pass) vs fail (<54.5 tracking-bagrut-fail) vs partial/ignored
const fin545 = TrackingView.bagrutRawFinal({ final: '54.5', derived: false }, 55);
assert.strictEqual(fin545.text, '55');
assert.strictEqual(fin545.fail, false, '54.5 final Bagrut must NOT fail');
assert.strictEqual(fin545.pass, true, '54.5 final Bagrut must pass');
const disp545 = TrackingView.bagrutScoreDisplay({ final: '54.5', derived: false }, 55);
assert.strictEqual(disp545.text, '55');
assert.strictEqual(disp545.fail, false);
assert.strictEqual(disp545.pass, true);

const fin544 = TrackingView.bagrutRawFinal({ final: '54.4', derived: false }, 55);
assert.strictEqual(fin544.text, '54');
assert.strictEqual(fin544.fail, true, '54.4 final Bagrut must fail');
assert.strictEqual(fin544.pass, false, '54.4 final Bagrut must NOT pass');
const disp544 = TrackingView.bagrutScoreDisplay({ final: '54.4', derived: false }, 55);
assert.strictEqual(disp544.text, '54');
assert.strictEqual(disp544.fail, true);
assert.strictEqual(disp544.pass, false);

const bagrutTierApp = {
  state: {
    filters: { grade: 'יב', cls: 'all', track: 'all', q: '' },
    tracking: { status: 'all', tag: '', query: '', sort: 'class', sortDir: 'asc', sheet: true, sheetMode: 'bagrut', bagrutLens: 'core', bagrutLevel: 'all', bagrutMajor: '', bagrutExpanded: [], columnOrder: [], focusSubject: '' }
  },
  toast: () => {}
};
TrackingView.render(bagrutTierApp);
const bagrutCellClasses = (tz, code) => {
  const m = renderedHost.innerHTML.match(new RegExp(`<td class="([^"]*)" data-tracking-bagrut-cell="${code}"[^>]*><button[^>]*data-tz="${tz}"`));
  assert.ok(m, `Bagrut cell ${code} for ${tz} must be rendered`);
  return m[1].split(/\s+/);
};
assert.ok(bagrutCellClasses('000000001', '22261').includes('tracking-bagrut-pass'), 'Final Bagrut 82 must receive tracking-bagrut-pass');
assert.ok(bagrutCellClasses('000000002', '22261').includes('tracking-bagrut-pass'), 'Final Bagrut 63 (>=54.5) must receive tracking-bagrut-pass');
assert.ok(bagrutCellClasses('000000003', '22261').includes('tracking-bagrut-fail'), 'Final Bagrut 43 (<54.5) must receive tracking-bagrut-fail');
assert.ok(!bagrutCellClasses('000000002', '34271').includes('tracking-bagrut-pass'), 'Partial exam-only 66 (בחינה) must NOT receive final green tracking-bagrut-pass');
assert.ok(!bagrutCellClasses('000000002', '34271').includes('tracking-bagrut-fail'), 'Partial exam-only 66 must NOT receive tracking-bagrut-fail');
assert.ok(!bagrutCellClasses('000000006', '22261').some(c => c === 'tracking-bagrut-pass' || c === 'tracking-bagrut-fail'), 'Empty Bagrut cell must remain neutral');

// Ignored Bagrut cell must NOT receive pass or fail class
Tracking.toggleIgnoredCode('000000003', '22261');
TrackingView.render(bagrutTierApp);
assert.ok(!bagrutCellClasses('000000003', '22261').includes('tracking-bagrut-fail'), 'Ignored Bagrut cell must NOT receive tracking-bagrut-fail');
assert.ok(!bagrutCellClasses('000000003', '22261').includes('tracking-bagrut-pass'), 'Ignored Bagrut cell must NOT receive tracking-bagrut-pass');
Tracking.toggleIgnoredCode('000000003', '22261');

// 18. Consolidating alternative questionnaires (Hebrew 11281+11284, History 22261+22264) while keeping majors (36361/36371) separate
const bagrutWithAlts = [
  ...bagrut,
  mkAttempt('000000006', '22264', 'היסטוריה', '60', '50', '54.5'), // alt code for History 22261 (54.5 -> 55 pass!)
  mkAttempt('000000007', '11284', 'עברית', '75', '72', '74')       // alt code for Hebrew 11281
];
const groupsWithCore = [
  ...groups,
  // Add active History groups (2 teachers) for subjectPrep test: s1, s2 in group H1 (מורה היסט א), s3, s4 in group H2 (מורה היסט ב).
  // s5 passed History (22261=79 + 22283 if needed -> let's give s5 22283 too), s6 & s7 NOT in any History group!
  { tz: '000000001', gradeKey: 'יב', classKey: 'יב1', groupId: '501', groupName: 'היסטוריה יב1 מורה היסט א [501]', subject: 'היסטוריה', teacher: 'מורה היסט א', isTeacher: false, inFile: true },
  { tz: '000000002', gradeKey: 'יב', classKey: 'יב1', groupId: '501', groupName: 'היסטוריה יב1 מורה היסט א [501]', subject: 'היסטוריה', teacher: 'מורה היסט א', isTeacher: false, inFile: true },
  { tz: '000000003', gradeKey: 'יב', classKey: 'יב1', groupId: '502', groupName: 'היסטוריה יב2 מורה היסט ב [502]', subject: 'היסטוריה', teacher: 'מורה היסט ב', isTeacher: false, inFile: true },
  { tz: '000000004', gradeKey: 'יב', classKey: 'יב1', groupId: '502', groupName: 'היסטוריה יב2 מורה היסט ב [502]', subject: 'היסטוריה', teacher: 'מורה היסט ב', isTeacher: false, inFile: true }
];
bagrutWithAlts.push(mkAttempt('000000005', '22283', 'היסטוריה', '', '', '85')); // so s5 passed ALL History components (22283 + 22261)
Store.raw = { roster: traineesWithSpec, groups: groupsWithCore, grades: [], bagrut: bagrutWithAlts };
Store.rebuild();
const altList = Store.sortedTrainees();

const altCoreModel = TrackingView.buildBagrutModel(altList, 'יב', { bagrutLens: 'core', bagrutLevel: 'all', bagrutMajor: '', bagrutExpanded: [] });
const altColCodes = Array.from(altCoreModel.mainCols.map(c => c.code));
assert.ok(altColCodes.includes('11281') && !altColCodes.includes('11284'), 'Hebrew 11284 must consolidate into primary column 11281');
assert.ok(altColCodes.includes('22261') && !altColCodes.includes('22264'), 'History 22264 must consolidate into primary column 22261');
const histMergedCol = altCoreModel.mainCols.find(c => c.code === '22261');
assert.ok(histMergedCol.altCodes.includes('22264'), 'History 22261 column must track alt code 22264');
const hebMergedCol = altCoreModel.mainCols.find(c => c.code === '11281');
assert.ok(hebMergedCol.altCodes.includes('11284'), 'Hebrew 11281 column must track alt code 11284');
// Majors still separate inside the unified sheet
assert.ok(altColCodes.includes('36361') && altColCodes.includes('36371'), 'Majors must NOT consolidate separate codes in unified sheet');

// Render check: alt indicator in cell + 54.5 renders green tracking-bagrut-pass!
TrackingView.render(bagrutTierApp);
assert.ok(renderedHost.innerHTML.includes('tracking-bagrut-alt'), 'Alternative questionnaire cell must display quiet alt indicator');
const s6HistCell = renderedHost.innerHTML.match(/<td class="([^"]*)" data-tracking-bagrut-cell="22261"[^>]*><button[^>]*data-tz="000000006"[^>]*>([\s\S]*?)<\/button>/);
assert.ok(s6HistCell, 'Student 6 consolidated 22264 attempt must render inside 22261 column');
assert.ok(s6HistCell[1].includes('tracking-bagrut-pass'), 'Student 6 score 54.5 must receive tracking-bagrut-pass');
assert.ok(!s6HistCell[1].includes('tracking-bagrut-fail'), 'Student 6 score 54.5 must NOT receive tracking-bagrut-fail');
assert.ok(s6HistCell[2].includes('55') && s6HistCell[2].includes('tracking-bagrut-alt'), 'Student 6 cell must display rounded 55 and alt tag');

// 19. Separated Bagrut sort button vs expand button + asc/desc sorting with empty & ignored always last
assert.ok(renderedHost.innerHTML.includes('data-tracking-sort="bagrut:22261"'), 'Bagrut column header must have separate sort button');
assert.ok(renderedHost.innerHTML.includes('data-tracking-bagrut-expand="22261"'), 'Bagrut column header must have separate expand button');
// Ignore student 1 (score 82); student 7 has empty in 22261 -> both ignored (s1) and empty (s7) must stay at end in both asc and desc!
Tracking.toggleIgnoredCode('000000001', '22261');
const sortedAscModel = TrackingView.buildBagrutModel(altList, 'יב', { bagrutLens: 'core', bagrutLevel: 'all', bagrutMajor: '', bagrutExpanded: [], sort: 'bagrut:22261', sortDir: 'asc' });
const ascIds = Array.from(sortedAscModel.visibleStudents.map(t => t.tz));
// Active scores in 22261: s3=43, s6=54.5, s2=63, s5=79, s4=91; ignored/empty: s1, s7
assert.deepStrictEqual(ascIds.slice(0, 5), ['000000003', '000000006', '000000002', '000000005', '000000004'], 'Ascending Bagrut sort must put lowest/failing scores first');
assert.deepStrictEqual(ascIds.slice(5).sort(), ['000000001', '000000007'], 'Ignored and empty cells must stay at the end in ascending sort');

const sortedDescModel = TrackingView.buildBagrutModel(altList, 'יב', { bagrutLens: 'core', bagrutLevel: 'all', bagrutMajor: '', bagrutExpanded: [], sort: 'bagrut:22261', sortDir: 'desc' });
const descIds = Array.from(sortedDescModel.visibleStudents.map(t => t.tz));
assert.deepStrictEqual(descIds.slice(0, 5), ['000000004', '000000005', '000000002', '000000006', '000000003'], 'Descending Bagrut sort must put highest scores first');
assert.deepStrictEqual(descIds.slice(5).sort(), ['000000001', '000000007'], 'Ignored and empty cells must stay at the end in descending sort');
Tracking.toggleIgnoredCode('000000001', '22261');

// 20. Dual-mode toggle & Subject Prep mode (מיפוי מקצוע לקראת בגרות)
const origSadinPrep = context.SadinView;
context.SadinView = {
  trackingRows: list => list.map(t => {
    const scoreMap = { '000000001': 82, '000000002': 52, '000000003': 65, '000000004': null };
    const avg = Object.prototype.hasOwnProperty.call(scoreMap, t.tz) ? scoreMap[t.tz] : null;
    return { t, overall: avg, failing: avg != null && avg < 55 ? 1 : 0, subjects: new Map([['היסטוריה', mkCurrSubj('היסטוריה', avg)]]) };
  }),
  overallCell: () => ({ html: '—', title: '' }),
  subjectCell: subj => (subj && subj.avg != null ? `<span class="sadin-score">${Math.round(subj.avg)}</span>` : '—')
};
try {
  const prepApp = {
    state: {
      filters: { grade: 'יב', cls: 'all', track: 'all', q: '' },
      tracking: { viewMode: 'subjectPrep', prepSubject: 'core:history', prepGroupId: 'all', prepShowCurrent: true, prepFilter: 'all', status: 'all', tag: '', query: '', sort: 'prepCurrent', sortDir: 'asc', sheet: true, sheetMode: 'current', bagrutLens: 'core', bagrutLevel: 'all', bagrutMajor: '', bagrutExpanded: [], columnOrder: [], focusSubject: '' }
    },
    toast: () => {}
  };
  const prepModelAll = TrackingView.model(prepApp);
  assert.strictEqual(prepModelAll.viewMode, 'subjectPrep');
  assert.strictEqual(prepModelAll.prep.showCurrent, true, 'prepShowCurrent must default to true');
  assert.strictEqual(prepModelAll.prep.groups.length, 2, 'History must have 2 active teaching groups');
  // Default sort: prepCurrent asc -> s2(52), s3(65), s1(82), s4(null last)
  assert.deepStrictEqual(Array.from(prepModelAll.prep.visibleStudents.map(t => t.tz)), ['000000002', '000000003', '000000001', '000000004'], 'Subject prep default sort must put lowest current score first and null last');
  // Unassigned grade students: s5 (passed all History 22283 + 22261), s6 (only 22264, missing 22283 -> notPassed), s7 (no History bagrut -> notPassed)
  assert.deepStrictEqual(Array.from(prepModelAll.prep.unassigned.passed.map(x => x.t.tz)), ['000000005'], 'Unassigned student 5 who passed all History components must appear in passed list');
  assert.deepStrictEqual(Array.from(prepModelAll.prep.unassigned.notPassed.map(x => x.t.tz)).sort(), ['000000006', '000000007'], 'Unassigned students 6 and 7 must appear in notPassed check list');

  TrackingView.render(prepApp);
  assert.ok(!renderedHost.innerHTML.includes('data-tracking-view-mode'), 'Dual-mode toggle must be removed from topbar now that screens have separate sidebar tabs');
  assert.ok(renderedHost.innerHTML.includes('<h2>מיפוי מקצוע לבגרות</h2>'), 'SubjectPrep topbar must display clean screen title מיפוי מקצוע לבגרות');
  assert.ok(renderedHost.innerHTML.includes('קבוצה / מורה'), 'Group/teacher column must be shown when "all" groups selected');
  assert.ok(renderedHost.innerHTML.includes('tracking-prep-unassigned-list'), 'Unassigned students must render as a single flat neutral list');
  assert.ok(!renderedHost.innerHTML.includes('טרם עברו בגרות במקצוע'), 'Red "not passed" unassigned heading must be removed');
  assert.ok(!renderedHost.innerHTML.includes('כבר עברו את הבגרות במקצוע'), 'Split "passed" unassigned heading must be removed');
  assert.ok(!renderedHost.innerHTML.includes('ללא ציון בגרות'), 'Repetitive "ללא ציון בגרות" text must not appear in unassigned list');
  const unassignedStatusSpans = Array.from(renderedHost.innerHTML.matchAll(/<span class="tracking-prep-unassigned-status">([\s\S]*?)<\/span>/g)).map(m => m[1]);
  assert.ok(unassignedStatusSpans.some(s => s.includes('22261: 79')), 'Unassigned student with score must show concise code:score');
  assert.ok(unassignedStatusSpans.every(s => !s.includes('עבר') && !s.includes('נכשל')), 'Visible unassigned status must not include עבר/נכשל');

  // Filter to single group 501 -> only s1 & s2, and group/teacher column hidden!
  prepApp.state.tracking.prepGroupId = '501';
  const prepModelSingle = TrackingView.model(prepApp);
  assert.deepStrictEqual(Array.from(prepModelSingle.prep.visibleStudents.map(t => t.tz)), ['000000002', '000000001'], 'Filtering to group 501 must return only its members');
  TrackingView.render(prepApp);
  assert.ok(!renderedHost.innerHTML.includes('tracking-prep-th-group'), 'Group/teacher column must be hidden when a single group is selected');
  assert.ok(!renderedHost.innerHTML.includes('tracking-prep-grp-low') && !renderedHost.innerHTML.includes('tracking-prep-grp-nodata'), 'Group picker must NOT render inline <60 or no-data badges');
  assert.ok(renderedHost.innerHTML.includes('data-tracking-prep-group-select'), 'Group picker select must render');
  assert.ok(renderedHost.innerHTML.includes('data-tracking-prep-major') && !renderedHost.innerHTML.includes('מגמות ▾'), 'Rendered majors <select> must not include duplicate ▾ glyph');
  assert.ok(renderedHost.innerHTML.includes('data-tracking-prep-group-step="-1"') && renderedHost.innerHTML.includes('data-tracking-prep-group-step="1"'), 'Group prev/next stepper buttons must render');
  const optMatch = renderedHost.innerHTML.match(/<option value="501"[^>]*>([\s\S]*?)<\/option>/);
  assert.ok(optMatch && !optMatch[1].includes('מתחת ל-60') && !optMatch[1].includes('טרם דווח'), 'Group option label must show only clean teacher name and count');
  assert.ok(optMatch[0].includes('title="מורה היסט א') && optMatch[0].includes('1 מתחת ל-60'), `Full details including <60 count must remain in option title tooltip, got: ${optMatch[0]}`);
} finally {
  context.SadinView = origSadinPrep;
}

// 21. Expandable current-grade assessment events in BOTH grade->current and subjectPrep modes + scroll listener fix
const origSadinEvts = context.SadinView;
context.SadinView = {
  trackingRows: list => list.map(t => {
    const byTz = {
      '000000001': { avg: 80, events: [{ key: 'e1', eventName: 'מבחן 1', date: '01/11/2026', weight: 50, score: 85, groupId: '501' }, { key: 'e2', eventName: 'בוחן 1', date: '15/11/2026', weight: 20, score: 75, groupId: '501' }], missed: new Map() },
      '000000002': { avg: 55, events: [{ key: 'e1', eventName: 'מבחן 1', date: '01/11/2026', weight: 50, score: 52, groupId: '501' }], missed: new Map([['e2', { key: 'e2', eventName: 'בוחן 1', date: '15/11/2026', weight: 20, groupId: '501' }]]) },
      '000000003': { avg: 65, events: [{ key: 'e1b', eventName: 'מבחן 1', date: '02/11/2026', weight: 50, score: 65, groupId: '502' }], missed: new Map() }
    }[t.tz];
    const subj = byTz ? { name: 'היסטוריה', avg: byTz.avg, events: byTz.events, missed: byTz.missed } : null;
    return { t, overall: byTz ? byTz.avg : null, failing: byTz && byTz.avg < 55 ? 1 : 0, subjects: subj ? new Map([['היסטוריה', subj]]) : new Map() };
  }),
  overallCell: row => ({ html: row.overall != null ? `<span class="sadin-score">${Math.round(row.overall)}</span>` : '—', title: '' }),
  subjectCell: subj => (subj && subj.avg != null ? `<span class="sadin-score">${Math.round(subj.avg)}</span>` : '—')
};
try {
  // Grade -> current mode: collapsed keeps 1 header row; expanded shows super-row + ממוצע + merged 'מבחן 1' & 'בוחן 1' with 3-tier colors and sorting
  const currExpApp = {
    state: {
      filters: { grade: 'יב', cls: 'all', track: 'all', q: '' },
      tracking: { viewMode: 'grade', currentExpanded: ['היסטוריה'], status: 'all', tag: '', query: '', sort: 'currEvt:היסטוריה:מבחן 1', sortDir: 'asc', sheet: true, sheetMode: 'current', bagrutLens: 'core', bagrutLevel: 'all', bagrutMajor: 'all', bagrutExpanded: [], columnOrder: [], focusSubject: '' }
    },
    toast: () => {}
  };
  const currExpModel = TrackingView.model(currExpApp);
  assert.strictEqual(currExpModel.currentEventsBySubj.get('היסטוריה').length, 2, 'Cross-group "מבחן 1" must merge into 1 event column alongside "בוחן 1"');
  assert.deepStrictEqual(Array.from(currExpModel.students.slice(0, 3).map(t => t.tz)), ['000000002', '000000003', '000000001'], 'Sorting by currEvt must order lowest to highest (52, 65, 85)');
  TrackingView.render(currExpApp);
  assert.ok(renderedHost.innerHTML.includes('data-tracking-current-expand="היסטוריה"'), 'Current mode must render expand/collapse button for subject with events');
  assert.ok(renderedHost.innerHTML.includes('tracking-event-cell tracking-grade-low') && renderedHost.innerHTML.includes('tracking-event-cell tracking-grade-mid') && renderedHost.innerHTML.includes('tracking-event-cell tracking-grade-high'), 'Event cells must apply 3-tier colors (low/mid/high)');

  // SubjectPrep mode: prepCurrentExpanded expands שוטף into ממוצע + events (and supports prepEvt sorting)
  const prepExpApp = {
    state: {
      filters: { grade: 'יב', cls: 'all', track: 'all', q: '' },
      tracking: { viewMode: 'subjectPrep', prepSubject: 'core:history', prepGroupId: '501', prepShowCurrent: true, prepCurrentExpanded: true, prepFilter: 'all', status: 'all', tag: '', query: '', sort: 'prepEvt:e1', sortDir: 'desc', sheet: true, sheetMode: 'current', bagrutLens: 'core', bagrutLevel: 'all', bagrutMajor: 'all', bagrutExpanded: [], columnOrder: [], focusSubject: '' }
    },
    toast: () => {}
  };
  const prepExpModel = TrackingView.model(prepExpApp);
  assert.strictEqual(prepExpModel.prep.currentExpanded, true);
  assert.deepStrictEqual(Array.from(prepExpModel.prep.visibleStudents.map(t => t.tz)), ['000000001', '000000002'], 'Descending prepEvt:e1 sort must put 85 before 52');
  TrackingView.render(prepExpApp);
  assert.ok(renderedHost.innerHTML.includes('data-tracking-prep-current-expand') && renderedHost.innerHTML.includes('ציונים שוטפים'), 'SubjectPrep expanded current header must render');
} finally {
  context.SadinView = origSadinEvts;
}

// 22. Scroll listener must NOT call fitViewport() (prevents scroll jump toward unassigned section)
const updatedTrackingSrc = read('js/views/trackingView.js');
const scrollBlock = updatedTrackingSrc.match(/target\.addEventListener\('scroll',[\s\S]*?\}, true\);/);
assert.ok(scrollBlock && !scrollBlock[0].includes('fitViewport'), 'Scroll event listener must NOT call fitViewport()');

// 23. Unified traffic-light tint colors + compact default pinned widths (168px / 78px) + pinned panel resizer & persistence
assert.ok(styleCss.includes('--tracking-name-width:168px'), 'css/style.css must set default --tracking-name-width to 168px');
assert.ok(styleCss.includes('--tracking-notes-width:78px'), 'css/style.css must set default --tracking-notes-width to 78px');
assert.ok(styleCss.includes('.tracking-red { --tracking-color:#dc2626; --tracking-pale:#fecaca; --tracking-tint:#f87171; }'), 'Red traffic light & tint must match true red');
assert.ok(styleCss.includes('.tracking-orange { --tracking-color:#ea580c; --tracking-pale:#fed7aa; --tracking-tint:#fb923c; }'), 'Orange traffic light & tint must match true orange');
assert.ok(styleCss.includes('.tracking-green { --tracking-color:#16a34a; --tracking-pale:#bbf7d0; --tracking-tint:#6bd968; }'), 'Green traffic light & tint must match true green');
assert.ok(renderedHost.innerHTML.includes('data-tracking-pin-resize'), 'Rendered sheet must include pinned panel resizer handle');

// computePinnedWidths: narrows notesWidth first (down to 68), then nameWidth (down to 120); widens nameWidth back to 168 first, then notesWidth
assert.deepStrictEqual({ ...TrackingView.computePinnedWidths(168, 78, -10) }, { nameWidth: 168, notesWidth: 68 });
assert.deepStrictEqual({ ...TrackingView.computePinnedWidths(168, 78, -30) }, { nameWidth: 148, notesWidth: 68 });
assert.deepStrictEqual({ ...TrackingView.computePinnedWidths(168, 78, -300) }, { nameWidth: 120, notesWidth: 68 });
assert.deepStrictEqual({ ...TrackingView.computePinnedWidths(148, 68, 40) }, { nameWidth: 168, notesWidth: 88 });
assert.deepStrictEqual({ ...TrackingView.computePinnedWidths(168, 78, 400) }, { nameWidth: 168, notesWidth: 340 });

// savePinnedWidth / loadPinnedWidth persistence & default reset
const pinApp = { toast: () => {} };
assert.strictEqual(TrackingView.savePinnedWidth(pinApp, { nameWidth: 190, notesWidth: 72 }), true);
const pinApp2 = { toast: () => {} };
assert.deepStrictEqual({ ...TrackingView.loadPinnedWidth(pinApp2) }, { nameWidth: 190, notesWidth: 72 }, 'Saved pinned widths must persist via localStorage');
assert.strictEqual(TrackingView.savePinnedWidth(pinApp2, { nameWidth: 168, notesWidth: 78 }), true);
const pinApp3 = { toast: () => {} };
assert.deepStrictEqual({ ...TrackingView.loadPinnedWidth(pinApp3) }, { nameWidth: 168, notesWidth: 78 }, 'Resetting to default must restore 168/78');

// 24. Sparse subjects (<15% coverage in grade >=10 students) hidden by default with toggle pill; focusSubject never hidden
const bigCohort = Array.from({ length: 12 }, (_, i) => ({
  tz: String(100000001 + i), firstName: `תלמיד${i + 1}`, lastName: 'טסט', grade: 'יב', homeroom: 'יב1', className: '', track: 'רגילה'
}));
const origRaw = Store.raw;
const origSadinSparse = context.SadinView;
Store.raw = { roster: bigCohort, groups: [], grades: [], bagrut: [] };
Store.rebuild();
context.SadinView = {
  trackingRows: list => list.map((t, idx) => {
    const map = new Map();
    map.set('תנ"ך', mkCurrSubj('תנ"ך', 80)); // 12/12 = 100% -> NOT sparse
    if (idx === 0) map.set('היסטוריה', mkCurrSubj('היסטוריה', 72)); // 1/12 = 8.3% < 15% -> sparse!
    if (idx === 1) map.set('אזרחות', mkCurrSubj('אזרחות', 65)); // 1/12 = 8.3% < 15% -> sparse!
    return { t, overall: 80, failing: 0, subjects: map };
  }),
  overallCell: () => ({ html: '80', title: '' }),
  subjectCell: () => '80'
};
try {
  const sparseApp = {
    state: {
      filters: { grade: 'יב', cls: 'all', track: 'all', q: '' },
      tracking: { viewMode: 'grade', showSparseCurrent: false, currentExpanded: [], status: 'all', tag: '', query: '', sort: 'class', sortDir: 'asc', sheet: true, sheetMode: 'current', bagrutLens: 'core', bagrutLevel: 'all', bagrutMajor: 'all', bagrutExpanded: [], columnOrder: [], focusSubject: '' }
    },
    toast: () => {}
  };
  const mHidden = TrackingView.model(sparseApp);
  assert.strictEqual(mHidden.sparseSubjects.length, 2, 'Two subjects with 1/12 coverage must be classified as sparse');
  assert.deepStrictEqual(Array.from(mHidden.columns.map(c => c.key)), ['avg', 'subj:תנ"ך'], 'Sparse subjects must be hidden from columns by default');

  TrackingView.render(sparseApp);
  assert.ok(renderedHost.innerHTML.includes('data-tracking-toggle-sparse'), 'Sparse toggle pill must be rendered');
  assert.ok(renderedHost.innerHTML.includes('+ הצג 2 מקצועות דלילים'), 'Sparse toggle pill must show count of hidden sparse subjects');
  assert.ok(renderedHost.innerHTML.includes('היסטוריה (1/12)') && renderedHost.innerHTML.includes('אזרחות (1/12)'), 'Sparse toggle tooltip must list hidden subjects and counts');

  // Revealing sparse subjects brings them back into columns
  sparseApp.state.tracking.showSparseCurrent = true;
  const mShown = TrackingView.model(sparseApp);
  assert.ok(mShown.columns.some(c => c.key === 'subj:היסטוריה') && mShown.columns.some(c => c.key === 'subj:אזרחות'), 'Enabling showSparseCurrent must reveal sparse subjects');

  // focusSubject is NEVER hidden even when sparse and showSparseCurrent is false
  sparseApp.state.tracking.showSparseCurrent = false;
  sparseApp.state.tracking.focusSubject = 'היסטוריה';
  const mFocus = TrackingView.model(sparseApp);
  assert.ok(mFocus.columns.some(c => c.key === 'subj:היסטוריה'), 'focusSubject must never be hidden even if sparse');
  assert.ok(!mFocus.columns.some(c => c.key === 'subj:אזרחות'), 'Other sparse subject must stay hidden');
} finally {
  context.SadinView = origSadinSparse;
  Store.raw = origRaw;
  Store.rebuild();
}

// 25. Per-grade layout separation, manual column hiding/restoring, CloudSync config/trackingLayout { merge: true }, and per-grade reset
storageMap.delete('sd.tracking.layout.v1');
storageMap.delete('sd.tracking.columns.v1');
storageMap.delete('sd.tracking.pinnedWidth.v1');

const multiGradeCohort = [
  { tz: '200000001', firstName: 'נועה', lastName: 'יב', grade: 'יב', homeroom: 'יב1', className: '', track: 'רגילה' },
  { tz: '200000002', firstName: 'יובל', lastName: 'יב', grade: 'יב', homeroom: 'יב1', className: '', track: 'רגילה' },
  { tz: '200000003', firstName: 'עידו', lastName: 'יא', grade: 'יא', homeroom: 'יא1', className: '', track: 'רגילה' },
  { tz: '200000004', firstName: 'מאיה', lastName: 'יא', grade: 'יא', homeroom: 'יא1', className: '', track: 'רגילה' }
];
const origRawMulti = Store.raw;
const origSadinMulti = context.SadinView;
const origCloudSync = context.CloudSync;
const origAddEventListener = context.addEventListener;
const origDispatchEvent = context.dispatchEvent;

// Load real CloudSync from js/storage.js in an isolated sandbox with mock Firestore db
const cloudWrites = [];
let snapshotCb = null;
const cloudListeners = new Map();
const storageCtx = {
  console,
  setTimeout,
  clearTimeout,
  setInterval: () => 0,
  clearInterval: () => {},
  navigator: { onLine: true },
  location: { origin: 'http://localhost', href: 'http://localhost/', protocol: 'http:' },
  window: {},
  document: { addEventListener: () => {}, hidden: false },
  localStorage: context.localStorage,
  Util: context.Util,
  Config: context.Config,
  CustomEvent: context.CustomEvent,
  addEventListener: (ev, fn) => {
    if (!cloudListeners.has(ev)) cloudListeners.set(ev, []);
    cloudListeners.get(ev).push(fn);
  },
  dispatchEvent: ev => {
    (cloudListeners.get(ev.type) || []).forEach(fn => fn(ev));
  }
};
storageCtx.window = storageCtx;
storageCtx.globalThis = storageCtx;
vm.createContext(storageCtx);
vm.runInContext(read('js/storage.js'), storageCtx);
vm.runInContext('window.CloudSync = CloudSync;', storageCtx);
const RealCloudSync = storageCtx.CloudSync;
RealCloudSync._identity = { email: 'coord@school.il' };
RealCloudSync._authGeneration = 1;
RealCloudSync._firebase = {
  db: {
    collection: colName => ({
      doc: docName => ({
        set: (payload, opts) => {
          cloudWrites.push({ colName, docName, payload: JSON.parse(JSON.stringify(payload)), opts: JSON.parse(JSON.stringify(opts)) });
          return Promise.resolve();
        },
        onSnapshot: (_opts, cb) => {
          snapshotCb = cb;
          return () => {};
        }
      })
    })
  }
};
RealCloudSync._watchTrackingLayout(1);
assert.strictEqual(typeof snapshotCb, 'function', '_watchTrackingLayout must subscribe to config/trackingLayout');

context.CloudSync = RealCloudSync;
context.addEventListener = storageCtx.addEventListener;
context.dispatchEvent = storageCtx.dispatchEvent;

Store.raw = { roster: multiGradeCohort, groups: [], grades: [], bagrut: [] };
Store.rebuild();
context.SadinView = {
  trackingRows: list => list.map((t, idx) => ({
    t, overall: 70 + idx * 5, failing: 0,
    subjects: new Map([
      ['היסטוריה', mkCurrSubj('היסטוריה', 65 + idx * 5)],
      ['אזרחות', mkCurrSubj('אזרחות', 80 - idx * 5)],
      ['תנ"ך', mkCurrSubj('תנ"ך', 75)]
    ])
  })),
  overallCell: row => ({ html: String(row.overall), title: '' }),
  subjectCell: subj => (subj ? String(subj.avg) : '—')
};

try {
  const layoutApp = {
    state: {
      tab: 'tracking',
      filters: { grade: 'יב', cls: 'all', track: 'all', q: '' },
      tracking: { viewMode: 'grade', showSparseCurrent: false, hiddenCols: [], currentExpanded: [], status: 'all', tag: '', query: '', sort: 'class', sortDir: 'asc', sheet: true, sheetMode: 'current', bagrutLens: 'core', bagrutLevel: 'all', bagrutMajor: 'all', bagrutExpanded: [], columnOrder: [], focusSubject: '' }
    },
    dirty: new Set(),
    toast: () => {}
  };

  // Load initial יב
  TrackingView.model(layoutApp);

  // Guard: avg and focusSubject cannot be hidden
  assert.strictEqual(TrackingView.hideCol(layoutApp, 'avg'), false, 'avg column must never be hideable');
  layoutApp.state.tracking.focusSubject = 'תנ"ך';
  assert.strictEqual(TrackingView.hideCol(layoutApp, 'subj:תנ"ך'), false, 'focusSubject column must never be hideable');
  layoutApp.state.tracking.focusSubject = '';

  // Customize יב: hide היסטוריה, reorder אזרחות first, set sort to subj:אזרחות desc
  assert.strictEqual(TrackingView.hideCol(layoutApp, 'subj:היסטוריה'), true);
  TrackingView.saveColumnOrder(layoutApp, ['subj:אזרחות', 'avg', 'subj:תנ"ך'], { immediate: true });
  layoutApp.state.tracking.sort = 'subj:אזרחות';
  layoutApp.state.tracking.sortDir = 'desc';
  TrackingView.saveGradeLayout(layoutApp, 'יב', { immediate: true });

  const m12 = TrackingView.model(layoutApp);
  assert.deepStrictEqual(Array.from(m12.columns.map(c => c.key)), ['subj:אזרחות', 'avg', 'subj:תנ"ך'], 'יב must hide היסטוריה and apply custom order');
  assert.deepStrictEqual(Array.from(m12.hiddenSubjects), ['היסטוריה'], 'hiddenSubjects must list היסטוריה');

  TrackingView.render(layoutApp);
  assert.ok(renderedHost.innerHTML.includes('data-tracking-hidden-menu') && renderedHost.innerHTML.includes('מוסתר מקצוע אחד'), 'Hidden columns restore menu must render');
  assert.ok(renderedHost.innerHTML.includes('data-tracking-unhide-col="subj:היסטוריה"') && renderedHost.innerHTML.includes('data-tracking-unhide-all'), 'Restore menu must include individual and restore-all buttons');

  // Verify Firestore write used config/trackingLayout with { merge: true }
  const gradeWrite = cloudWrites.filter(w => w.colName === 'config' && w.docName === 'trackingLayout' && w.payload.grades && w.payload.grades['יב']).pop();
  assert.ok(gradeWrite, 'saveTrackingGradeLayout must write to config/trackingLayout');
  assert.deepStrictEqual(gradeWrite.opts, { merge: true }, 'Cloud write must use { merge: true }');
  assert.deepStrictEqual(gradeWrite.payload.grades['יב'].hiddenCols, ['subj:היסטוריה']);
  assert.strictEqual(gradeWrite.payload.grades['יב'].sort, 'subj:אזרחות');
  assert.strictEqual(gradeWrite.payload.grades['יב'].sortDir, 'desc');

  // Verify savePinnedWidth writes { pinnedWidth } with { merge: true }
  TrackingView.savePinnedWidth(layoutApp, { nameWidth: 185, notesWidth: 80 }, { immediate: true });
  const pinWrite = cloudWrites.find(w => w.colName === 'config' && w.docName === 'trackingLayout' && w.payload.pinnedWidth);
  assert.ok(pinWrite && pinWrite.opts.merge === true, 'saveTrackingPinnedWidth must write pinnedWidth with { merge: true }');
  assert.deepStrictEqual(pinWrite.payload.pinnedWidth, { nameWidth: 185, notesWidth: 80 });

  // Switch to יא -> completely unaffected (clean defaults!)
  layoutApp.state.filters.grade = 'יא';
  const m11 = TrackingView.model(layoutApp);
  assert.deepStrictEqual(Array.from(m11.hiddenSubjects), [], 'יא must not inherit יב hiddenCols');
  assert.strictEqual(layoutApp.state.tracking.sort, 'class', 'יא must default to class sort');
  assert.ok(m11.columns.some(c => c.key === 'subj:היסטוריה'), 'היסטוריה must remain visible in יא');

  // Customize יא separately (hide תנ"ך)
  TrackingView.hideCol(layoutApp, 'subj:תנ"ך');
  TrackingView.saveGradeLayout(layoutApp, 'יא', { immediate: true });

  // Switch back to יב -> restores יב exact state!
  layoutApp.state.filters.grade = 'יב';
  const m12Back = TrackingView.model(layoutApp);
  assert.deepStrictEqual(Array.from(m12Back.hiddenSubjects), ['היסטוריה'], 'Returning to יב must restore its hiddenCols');
  assert.strictEqual(layoutApp.state.tracking.sort, 'subj:אזרחות', 'Returning to יב must restore its sort');

  // Resetting יב clears ONLY יב and preserves יא!
  assert.strictEqual(TrackingView.resetGradeLayout(layoutApp), true);
  assert.deepStrictEqual(Array.from(layoutApp.state.tracking.hiddenCols), [], 'Resetting יב must clear יב hiddenCols');
  assert.strictEqual(layoutApp.state.tracking.sort, 'class', 'Resetting יב must reset sort to class');
  layoutApp.state.filters.grade = 'יא';
  const m11AfterReset = TrackingView.model(layoutApp);
  assert.deepStrictEqual(Array.from(m11AfterReset.hiddenSubjects), ['תנ"ך'], 'Resetting יב must NOT affect יא layout');

  // Unhide single & unhideAll work
  TrackingView.unhideCol(layoutApp, 'subj:תנ"ך');
  assert.deepStrictEqual(Array.from(layoutApp.state.tracking.hiddenCols), []);
  TrackingView.hideCol(layoutApp, 'subj:תנ"ך');
  TrackingView.hideCol(layoutApp, 'subj:אזרחות');
  TrackingView.unhideAll(layoutApp);
  assert.deepStrictEqual(Array.from(layoutApp.state.tracking.hiddenCols), []);

  // Cloud snapshot update triggers sd:tracking-layout and automatically reloads active grade & pinnedWidth
  const fakeTarget = { addEventListener: () => {} };
  TrackingView.bind(layoutApp, fakeTarget);
  snapshotCb({
    exists: true,
    metadata: { fromCache: false, hasPendingWrites: false },
    data: () => ({
      grades: {
        'יא': { columnOrder: ['subj:תנ"ך', 'avg'], hiddenCols: ['subj:היסטוריה'], sort: 'subj:תנ"ך', sortDir: 'desc', showSparseCurrent: true }
      },
      pinnedWidth: { nameWidth: 160, notesWidth: 90 },
      updatedAt: Date.now(),
      updatedBy: 'peer@school.il'
    })
  });
  assert.deepStrictEqual(Array.from(layoutApp.state.tracking.hiddenCols), ['subj:היסטוריה'], 'Cloud snapshot must update active grade hiddenCols');
  assert.deepStrictEqual(Array.from(layoutApp.state.tracking.columnOrder), ['subj:תנ"ך', 'avg'], 'Cloud snapshot must update active grade columnOrder');
  assert.strictEqual(layoutApp.state.tracking.sort, 'subj:תנ"ך', 'Cloud snapshot must update active grade sort');
  assert.deepStrictEqual({ ...TrackingView.loadPinnedWidth(layoutApp) }, { nameWidth: 160, notesWidth: 90 }, 'Cloud snapshot must update pinnedWidth');
} finally {
  RealCloudSync._clearTrackingLayoutTimers();
  context.CloudSync = origCloudSync;
  context.SadinView = origSadinMulti;
  context.addEventListener = origAddEventListener;
  context.dispatchEvent = origDispatchEvent;
  Store.raw = origRawMulti;
  Store.rebuild();
}

// 26. Clean teacher pills (duplicate-teacher class suffix only), English & Math 3->4->5 level bar, group ordering, and fixed questionnaire order
const engMathRoster = [
  { tz: '300000001', firstName: 'אדם', lastName: 'א', grade: 'יב', homeroom: 'יב1', className: '', track: 'רגילה' },
  { tz: '300000002', firstName: 'בר', lastName: 'ב', grade: 'יב', homeroom: 'יב2', className: '', track: 'רגילה' },
  { tz: '300000003', firstName: 'גיל', lastName: 'ג', grade: 'יב', homeroom: 'יב1', className: '', track: 'רגילה' },
  { tz: '300000004', firstName: 'דני', lastName: 'ד', grade: 'יב', homeroom: 'יב2', className: '', track: 'רגילה' },
  { tz: '300000005', firstName: 'הדר', lastName: 'ה', grade: 'יב', homeroom: 'יב1', className: '', track: 'רגילה' }
];
const engMathGroups = [
  // English: 5u (לילו אלקוני), 3u (אורי כהן), TWO 4u groups by same teacher (רמי בר) -> only רמי בר gets class suffix!
  // Also one 5u group WITHOUT explicit units in text -> inferred from member's Bagrut 16582 score!
  { tz: '300000001', gradeKey: 'יב', classKey: 'יב1', groupId: '601', groupName: 'אנגלית 5 יח"ל יב1 לילו אלקוני [601]', subject: 'אנגלית 5 יח"ל', teacher: 'לילו אלקוני', isTeacher: false, inFile: true },
  { tz: '300000002', gradeKey: 'יב', classKey: 'יב2', groupId: '602', groupName: 'אנגלית 3 יח"ל יב2 אורי כהן [602]', subject: 'אנגלית 3 יח"ל', teacher: 'אורי כהן', isTeacher: false, inFile: true },
  { tz: '300000003', gradeKey: 'יב', classKey: 'יב1', groupId: '603', groupName: 'אנגלית 4 יח"ל יב1 רמי בר [603]', subject: 'אנגלית 4 יח"ל', teacher: 'רמי בר', isTeacher: false, inFile: true },
  { tz: '300000004', gradeKey: 'יב', classKey: 'יב2', groupId: '604', groupName: 'אנגלית 4 יח"ל יב2 רמי בר [604]', subject: 'אנגלית 4 יח"ל', teacher: 'רמי בר', isTeacher: false, inFile: true },
  { tz: '300000005', gradeKey: 'יב', classKey: 'יב1', groupId: '605', groupName: 'אנגלית יב1 יעל לוי [605]', subject: 'אנגלית', teacher: 'יעל לוי', isTeacher: false, inFile: true },
  // Math: 5u + 4u + 3u
  { tz: '300000001', gradeKey: 'יב', classKey: 'יב1', groupId: '611', groupName: 'מתמטיקה 5 יח"ל יב1 מורה 5 [611]', subject: 'מתמטיקה 5 יח"ל', teacher: 'מורה 5', isTeacher: false, inFile: true },
  { tz: '300000002', gradeKey: 'יב', classKey: 'יב2', groupId: '612', groupName: 'מתמטיקה 4 יח"ל יב2 מורה 4 [612]', subject: 'מתמטיקה 4 יח"ל', teacher: 'מורה 4', isTeacher: false, inFile: true },
  { tz: '300000003', gradeKey: 'יב', classKey: 'יב1', groupId: '613', groupName: 'מתמטיקה 3 יח"ל יב1 מורה 3 [613]', subject: 'מתמטיקה 3 יח"ל', teacher: 'מורה 3', isTeacher: false, inFile: true }
];
const engMathBagrut = [
  mkAttempt('300000005', '16582', 'אנגלית', '90', '92', '91'), // unique to 5u -> infers group e5b = '5'
  mkAttempt('300000001', '16471', 'אנגלית', '85', '88', '87'),
  mkAttempt('300000002', '16381', 'אנגלית', '75', '78', '77'),
  mkAttempt('300000001', '35571', 'מתמטיקה', '88', '90', '89'),
  mkAttempt('300000002', '35471', 'מתמטיקה', '72', '76', '74'),
  mkAttempt('300000003', '35371', 'מתמטיקה', '65', '70', '68')
];
const origRawEM = Store.raw;
Store.raw = { roster: engMathRoster, groups: engMathGroups, grades: [], bagrut: engMathBagrut };
Store.rebuild();
try {
  const emApp = {
    state: {
      filters: { grade: 'יב', cls: 'all', track: 'all', q: '' },
      tracking: { viewMode: 'subjectPrep', prepSubject: 'core:english', prepLevel: 'all', prepGroupId: 'all', prepShowCurrent: true, prepCurrentExpanded: false, prepFilter: 'all', status: 'all', tag: '', query: '', sort: 'prepCurrent', sortDir: 'asc', sheet: true, sheetMode: 'current', bagrutLens: 'english', bagrutLevel: 'all', bagrutMajor: 'all', bagrutExpanded: [], columnOrder: [], focusSubject: '' }
    },
    toast: () => {}
  };

  // English all levels: groups ordered 3 -> 4 -> 5, inferred e5b as 5u, duplicate teacher disambiguated, exact 10 columns in fixed order
  const engAll = TrackingView.model(emApp).prep;
  assert.deepStrictEqual(Array.from(engAll.availableLevels), ['3', '4', '5'], 'English levels must be ordered 3 -> 4 -> 5');
  assert.deepStrictEqual(
    Array.from(engAll.groups.map(g => g.level)),
    ['3', '4', '4', '5', '5'],
    'English groups must be sorted 3 -> 4 -> 5 (including inferred e5b=5)'
  );
  const gLilo = engAll.groups.find(g => g.groupId === '601');
  const gRami1 = engAll.groups.find(g => g.groupId === '603');
  const gRami2 = engAll.groups.find(g => g.groupId === '604');
  assert.strictEqual(gLilo.pillLabel, 'לילו אלקוני', 'Single group for teacher must show only teacher name');
  assert.ok(gRami1.pillLabel.includes('רמי בר ·') && gRami2.pillLabel.includes('רמי בר ·') && gRami1.pillLabel !== gRami2.pillLabel, 'Duplicate teacher in same level must include class suffix to disambiguate');
  assert.deepStrictEqual(
    Array.from(engAll.mainCols.map(c => c.code)),
    ['16381', '16382', '16383', '16387', '16471', '16483', '16486', '16582', '16583', '16586'],
    'English all-levels columns must follow exact fixed 3 -> 4 -> 5 order'
  );
  assert.strictEqual(engAll.mainCols.find(c => c.code === '16471').levelStart, true, '16471 must start the 4u block divider');
  assert.strictEqual(engAll.mainCols.find(c => c.code === '16582').levelStart, true, '16582 must start the 5u block divider');
  assert.strictEqual(engAll.mainCols.find(c => c.code === '16382').levelBadge, '3–4 יח׳');
  assert.strictEqual(engAll.mainCols.find(c => c.code === '16471').levelBadge, '4–5 יח׳');

  TrackingView.render(emApp);
  assert.ok(renderedHost.innerHTML.includes('data-tracking-prep-level="3"') && renderedHost.innerHTML.includes('data-tracking-prep-level="5"'), 'Level selector bar must render');
  assert.ok(
    renderedHost.innerHTML.includes('data-tracking-prep-group-select') &&
    renderedHost.innerHTML.includes('<optgroup label="3 יח&quot;ל">') &&
    renderedHost.innerHTML.includes('<optgroup label="4 יח&quot;ל">') &&
    renderedHost.innerHTML.includes('<optgroup label="5 יח&quot;ל">'),
    'Group select must group variable-unit levels into 3 -> 4 -> 5 optgroups'
  );
  assert.ok(renderedHost.innerHTML.includes('tracking-level-start'), 'Vertical level block separators must render in all-levels view');
  // Verify optgroups appear in strict 3 -> 4 -> 5 order
  const i3 = renderedHost.innerHTML.indexOf('<optgroup label="3 יח&quot;ל">');
  const i4 = renderedHost.innerHTML.indexOf('<optgroup label="4 יח&quot;ל">');
  const i5 = renderedHost.innerHTML.indexOf('<optgroup label="5 יח&quot;ל">');
  assert.ok(i3 > 0 && i3 < i4 && i4 < i5, 'Optgroups must appear in 3 -> 4 -> 5 order');

  // Step forward and backward through all English groups (all -> 602 -> 603 -> 604 -> 605 -> 601 -> all)
  const expectedAllIds = Array.from(engAll.visibleGroups.map(g => g.groupId));
  assert.strictEqual(emApp.state.tracking.prepGroupId, 'all');
  TrackingView.stepPrepGroup(emApp, 1);
  assert.strictEqual(emApp.state.tracking.prepGroupId, expectedAllIds[0], 'Forward step from all must select first group');
  TrackingView.stepPrepGroup(emApp, -1);
  assert.strictEqual(emApp.state.tracking.prepGroupId, 'all', 'Backward step from first group must return to all');
  TrackingView.stepPrepGroup(emApp, -1);
  assert.strictEqual(emApp.state.tracking.prepGroupId, expectedAllIds[expectedAllIds.length - 1], 'Backward step from all must wrap to last group');
  TrackingView.stepPrepGroup(emApp, 1);
  assert.strictEqual(emApp.state.tracking.prepGroupId, 'all', 'Forward step past last group must wrap back to all');

  // Stepping while a specific level (5u) is selected cycles ONLY through all + 5u groups!
  emApp.state.tracking.prepLevel = '5';
  const expected5Ids = Array.from(TrackingView.model(emApp).prep.visibleGroups.map(g => g.groupId));
  assert.strictEqual(expected5Ids.length, 2, '5u should have exactly 2 groups');
  TrackingView.stepPrepGroup(emApp, 1);
  assert.strictEqual(emApp.state.tracking.prepGroupId, expected5Ids[0]);
  TrackingView.stepPrepGroup(emApp, 1);
  assert.strictEqual(emApp.state.tracking.prepGroupId, expected5Ids[1]);
  TrackingView.stepPrepGroup(emApp, 1);
  assert.strictEqual(emApp.state.tracking.prepGroupId, 'all', 'Forward step past last 5u group must return to all while keeping 5u level');
  assert.strictEqual(emApp.state.tracking.prepLevel, '5', 'Stepping groups must preserve selected level filter');
  emApp.state.tracking.prepLevel = 'all';
  emApp.state.tracking.prepGroupId = 'all';

  // English 5u level -> ONLY ['16471', '16582', '16583', '16586']
  emApp.state.tracking.prepLevel = '5';
  const eng5 = TrackingView.model(emApp).prep;
  assert.deepStrictEqual(Array.from(eng5.mainCols.map(c => c.code)), ['16471', '16582', '16583', '16586'], 'English 5u must show only its 4 questionnaires in fixed order');
  assert.strictEqual(eng5.visibleGroups.length, 2, 'English 5u must show only the two 5u groups');

  // Selecting a 5u group directly from all levels -> ALSO shows ONLY the 4 5u columns!
  emApp.state.tracking.prepLevel = 'all';
  emApp.state.tracking.prepGroupId = '601';
  const eng5FromGroup = TrackingView.model(emApp).prep;
  assert.deepStrictEqual(Array.from(eng5FromGroup.mainCols.map(c => c.code)), ['16471', '16582', '16583', '16586'], 'Selecting a 5u group from all-levels must show only 5u questionnaires');

  // English 4u level -> ONLY ['16382', '16471', '16483', '16486']
  emApp.state.tracking.prepGroupId = 'all';
  emApp.state.tracking.prepLevel = '4';
  const eng4 = TrackingView.model(emApp).prep;
  assert.deepStrictEqual(Array.from(eng4.mainCols.map(c => c.code)), ['16382', '16471', '16483', '16486'], 'English 4u must show only its 4 questionnaires in fixed order');

  // Math all levels -> exact 3 -> 4 -> 5 order; selecting 4u group -> ONLY ['35471', '35472']
  emApp.state.tracking.prepSubject = 'core:math';
  emApp.state.tracking.prepLevel = 'all';
  emApp.state.tracking.prepGroupId = 'all';
  const mathAll = TrackingView.model(emApp).prep;
  assert.deepStrictEqual(
    Array.from(mathAll.mainCols.map(c => c.code)),
    ['35173', '35371', '35372', '35471', '35472', '35571', '35572'],
    'Math all-levels columns must follow exact fixed 3 -> 4 -> 5 order'
  );
  emApp.state.tracking.prepGroupId = '612';
  const math4Grp = TrackingView.model(emApp).prep;
  assert.deepStrictEqual(Array.from(math4Grp.mainCols.map(c => c.code)), ['35471', '35472'], 'Selecting Math 4u group must show only 4u questionnaires');

  // Unified Grade Bagrut sheet: core followed by full Math (3 -> 4 -> 5) followed by full English (3 -> 4 -> 5)
  const unifiedEMModel = TrackingView.buildBagrutModel(Store.sortedTrainees(), 'יב', { bagrutExpanded: [] });
  const mathGroupCols = Array.from(unifiedEMModel.subjectGroups.find(g => g.block === 'math').cols.map(c => c.code));
  const engGroupCols = Array.from(unifiedEMModel.subjectGroups.find(g => g.block === 'english').cols.map(c => c.code));
  assert.deepStrictEqual(
    mathGroupCols,
    ['35173', '35371', '35372', '35471', '35472', '35571', '35572'],
    'Unified Grade Bagrut sheet must render all expected Math 3->4->5 questionnaires in fixed order'
  );
  assert.deepStrictEqual(
    engGroupCols,
    ['16381', '16382', '16383', '16387', '16471', '16483', '16486', '16582', '16583', '16586'],
    'Unified Grade Bagrut sheet must render all expected English 3->4->5 questionnaires in fixed order'
  );
  assert.strictEqual(unifiedEMModel.mainCols.find(c => c.code === '16381').blockStart, true, 'First English column after Math must carry blockStart divider');
} finally {
  Store.raw = origRawEM;
  Store.rebuild();
}

// 27. Excel-like column resizing across all 3 modes, independent name resizer, per-grade colWidths isolation, reset, and CloudSync normalization
storageMap.delete('sd.tracking.layout.v1');
storageMap.delete('sd.tracking.columns.v1');
storageMap.delete('sd.tracking.pinnedWidth.v1');

// 27a. CloudSync._normalizeTrackingLayout clamping (56..400), invalid filtering, missing colWidths fallback, and expanded pinnedWidth bounds
const normTest = RealCloudSync._normalizeTrackingLayout({
  grades: {
    'יב': {
      columnOrder: ['avg'],
      colWidths: {
        avg: 20,              // clamped up to 56
        'subj:היסטוריה': 999, // clamped down to 400
        'bagrut:22261': 142.6,// rounded to 143
        '': 100,              // ignored empty key
        badNum: 'nope'        // ignored NaN
      }
    },
    'יא': { columnOrder: [] } // legacy grade without colWidths -> defaults to {}
  },
  pinnedWidth: { nameWidth: 340, notesWidth: 68 }
});
assert.deepStrictEqual({ ...normTest.grades['יב'].colWidths }, { avg: 56, 'subj:היסטוריה': 400, 'bagrut:22261': 143 }, 'colWidths must clamp to 56..400 and drop invalid entries');
assert.deepStrictEqual({ ...normTest.grades['יא'].colWidths }, {}, 'Legacy grade without colWidths must normalize to {}');
assert.deepStrictEqual({ ...normTest.pinnedWidth }, { nameWidth: 340, notesWidth: 68 }, 'pinnedWidth must allow expanded bounds 120..340 and 68..360');

const normClampPin = RealCloudSync._normalizeTrackingPinnedWidth({ nameWidth: 50, notesWidth: 900 });
assert.deepStrictEqual({ ...normClampPin }, { nameWidth: 120, notesWidth: 360 }, 'pinnedWidth must clamp to 120..340 and 68..360');

// 27b. Rendering resizers on leaf headers only (NOT colspan > 1 super-headers) across current, bagrut, and subjectPrep + persistence & per-grade isolation
const colResizeCloudWrites = [];
RealCloudSync._trackingLayout = null;
RealCloudSync._firebase = {
  db: {
    collection: colName => ({
      doc: docName => ({
        set: (payload, opts) => {
          colResizeCloudWrites.push({ colName, docName, payload: JSON.parse(JSON.stringify(payload)), opts: JSON.parse(JSON.stringify(opts)) });
          return Promise.resolve();
        }
      })
    })
  }
};
const origCloud27 = context.CloudSync;
const origRaw27 = Store.raw;
const origSadin27 = context.SadinView;
context.CloudSync = RealCloudSync;
const resizeRoster = [
  { tz: '400000001', firstName: 'תמר', lastName: 'יב', grade: 'יב', homeroom: 'יב1', className: '', track: 'רגילה' },
  { tz: '400000002', firstName: 'אלון', lastName: 'יא', grade: 'יא', homeroom: 'יא1', className: '', track: 'רגילה' }
];
const resizeGroups = [
  { tz: '400000001', gradeKey: 'יב', classKey: 'יב1', groupId: '701', groupName: 'היסטוריה יב1 דנה לוי [701]', subject: 'היסטוריה', teacher: 'דנה לוי', isTeacher: false, inFile: true }
];
const resizeBagrut = [
  mkAttempt('400000001', '22261', 'היסטוריה', '80', '82', '81'),
  mkAttempt('400000001', '34271', 'אזרחות', '75', '78', '77')
];
Store.raw = { roster: resizeRoster, groups: resizeGroups, grades: [], bagrut: resizeBagrut };
Store.rebuild();
context.SadinView = {
  trackingRows: list => list.map(t => ({
    t, overall: 78, failing: 0,
    subjects: new Map([
      ['היסטוריה', {
        name: 'היסטוריה', avg: 78,
        events: [{ key: 'ev1', eventName: 'מבחן 1', date: '01/11/2026', weight: 40, score: 78 }],
        entries: [], missed: new Map()
      }],
      ['אזרחות', mkCurrSubj('אזרחות', 82)]
    ])
  })),
  overallCell: row => ({ html: String(row.overall), title: '' }),
  subjectCell: subj => (subj ? String(subj.avg) : '—')
};

try {
  const rApp = {
    state: {
      tab: 'tracking',
      filters: { grade: 'יב', cls: 'all', track: 'all', q: '' },
      tracking: {
        viewMode: 'grade', prepSubject: 'core:history', prepLevel: 'all', prepGroupId: 'all',
        prepShowCurrent: true, prepCurrentExpanded: false, prepFilter: 'all',
        currentExpanded: [], showSparseCurrent: false, hiddenCols: [], colWidths: {},
        status: 'all', tag: '', query: '', sort: 'class', sortDir: 'asc',
        sheet: true, sheetMode: 'current', bagrutLens: 'core', bagrutLevel: 'all', bagrutMajor: 'all',
        bagrutExpanded: [], columnOrder: [], focusSubject: ''
      }
    },
    toast: () => {}
  };

  // Mode 1: Current grades (unexpanded + expanded events)
  TrackingView.render(rApp);
  const currHtml = renderedHost.innerHTML;
  assert.ok(currHtml.includes('data-tracking-pin-name-resize'), 'th.tracking-pin-name must include independent name resizer');
  assert.ok(currHtml.includes('data-tracking-col-resize="avg"') && currHtml.includes('data-tracking-col-resize="subj:היסטוריה"'), 'Current leaf headers must include col resizers');
  assert.ok(!currHtml.includes('tracking-has-col-widths'), 'Default table with no custom widths must not have tracking-has-col-widths');
  assert.ok(!currHtml.includes('data-tracking-reset'), 'Default current mode with no customizations must hide reset button');

  // Expand היסטוריה events -> super-header (colspan > 1) must NOT have col-resize; leaf sub-headers MUST have col-resize
  rApp.state.tracking.currentExpanded = ['היסטוריה'];
  TrackingView.render(rApp);
  const currExpHtml = renderedHost.innerHTML;
  const superThMatch = currExpHtml.match(/<th class="tracking-current-super-th[^"]*"[^>]*>[\s\S]*?<\/th>/);
  assert.ok(superThMatch && !superThMatch[0].includes('data-tracking-col-resize'), 'Expanded current super-header (colspan > 1) must NOT include col resizer');
  assert.ok(currExpHtml.includes('data-tracking-col-resize="subj:היסטוריה"') && currExpHtml.includes('data-tracking-col-resize="evt:היסטוריה:'), 'Expanded current avg and event leaf headers must include col resizers');
  rApp.state.tracking.currentExpanded = [];

  // Mode 2: Bagrut (unexpanded + expanded 3 sub-columns)
  rApp.state.tracking.sheetMode = 'bagrut';
  TrackingView.render(rApp);
  const bagHtml = renderedHost.innerHTML;
  const bagSubjTh = bagHtml.match(/<th class="tracking-bagrut-subj-th[^>]*>[\s\S]*?<\/th>/);
  assert.ok(bagSubjTh && !bagSubjTh[0].includes('data-tracking-col-resize'), 'Bagrut subject super-header must NOT include col resizer');
  assert.ok(bagHtml.includes('data-tracking-col-resize="bagrut:22261"'), 'Unexpanded Bagrut leaf column must include col resizer');

  rApp.state.tracking.bagrutExpanded = ['22261'];
  TrackingView.render(rApp);
  const bagExpHtml = renderedHost.innerHTML;
  const bagParentTh = bagExpHtml.match(/<th class="tracking-bagrut-th[^>]*data-tracking-bagrut-col="22261"[^>]*>[\s\S]*?<\/th>/);
  assert.ok(bagParentTh && bagParentTh[0].includes('colspan="3"') && !bagParentTh[0].includes('data-tracking-col-resize'), 'Expanded Bagrut colspan=3 header must NOT include col resizer');
  assert.ok(
    bagExpHtml.includes('data-tracking-col-resize="bagrutSub:22261:submission"') &&
    bagExpHtml.includes('data-tracking-col-resize="bagrutSub:22261:exam"') &&
    bagExpHtml.includes('data-tracking-col-resize="bagrutSub:22261:final"'),
    'Expanded Bagrut sub-column leaf headers must include col resizers'
  );
  rApp.state.tracking.bagrutExpanded = [];

  // Mode 3: SubjectPrep
  rApp.state.tracking.viewMode = 'subjectPrep';
  TrackingView.render(rApp);
  const prepHtml = renderedHost.innerHTML;
  assert.ok(prepHtml.includes('data-tracking-pin-name-resize'), 'SubjectPrep must include independent name resizer');
  assert.ok(
    prepHtml.includes('data-tracking-col-resize="prep:group"') &&
    prepHtml.includes('data-tracking-col-resize="prep:current"') &&
    prepHtml.includes('data-tracking-col-resize="bagrut:22261"'),
    'SubjectPrep leaf headers must include col resizers'
  );

  // Resize multiple columns in יב (avg, subj:היסטוריה, bagrut:22261, prep:current) and verify DOM injection + CloudSync write
  TrackingView.setColWidth(rApp, 'prep:current', 210, { immediate: true });
  TrackingView.setColWidth(rApp, 'bagrut:22261', 150, { immediate: true });
  TrackingView.render(rApp);
  assert.ok(renderedHost.innerHTML.includes('tracking-has-col-widths'), 'Table must receive tracking-has-col-widths when visible column has custom width');
  assert.ok(renderedHost.innerHTML.includes('data-tracking-col-key="prep:current" style="width:210px"'), 'Custom width must be injected on <col> for prep:current');
  assert.ok(renderedHost.innerHTML.includes('data-tracking-col-key="bagrut:22261" style="width:150px"'), 'Custom width must be injected on <col> for bagrut:22261');
  assert.ok(renderedHost.innerHTML.includes('data-tracking-reset-widths'), 'SubjectPrep must show reset-widths button when custom widths exist');

  rApp.state.tracking.viewMode = 'grade';
  rApp.state.tracking.sheetMode = 'current';
  TrackingView.setColWidth(rApp, 'avg', 88, { immediate: true });
  TrackingView.setColWidth(rApp, 'subj:היסטוריה', 240, { immediate: true });
  TrackingView.render(rApp);
  assert.ok(renderedHost.innerHTML.includes('data-tracking-col-key="avg" style="width:88px"'), 'Custom width must be injected on <col> for avg');
  assert.ok(renderedHost.innerHTML.includes('data-tracking-col-key="subj:היסטוריה" style="width:240px"'), 'Custom width must be injected on <col> for subj:היסטוריה');
  // 88 + 240 + 160 (אזרחות default) = 488px
  assert.ok(renderedHost.innerHTML.includes('--tracking-cols-width:488px'), 'Table must compute exact --tracking-cols-width sum');
  assert.ok(renderedHost.innerHTML.includes('data-tracking-reset'), 'Current mode must show reset button when colWidths is non-empty');

  const lastWrite12 = colResizeCloudWrites.filter(w => w.payload.grades && w.payload.grades['יב']).pop();
  assert.ok(lastWrite12 && lastWrite12.opts.merge === true, 'setColWidth must persist via CloudSync.saveTrackingGradeLayout with merge:true');
  assert.deepStrictEqual(lastWrite12.payload.grades['יב'].colWidths, { 'prep:current': 210, 'bagrut:22261': 150, avg: 88, 'subj:היסטוריה': 240 });

  // Single-column reset restores only that column and keeps others
  assert.strictEqual(TrackingView.resetColWidth(rApp, 'avg', { immediate: true }), true);
  assert.strictEqual(rApp.state.tracking.colWidths.avg, undefined, 'resetColWidth must remove only the target column');
  assert.strictEqual(rApp.state.tracking.colWidths['subj:היסטוריה'], 240, 'resetColWidth must preserve other column widths');

  // Switch to יא -> isolated from יב!
  rApp.state.filters.grade = 'יא';
  TrackingView.model(rApp);
  assert.deepStrictEqual({ ...rApp.state.tracking.colWidths }, {}, 'יא must not inherit יב colWidths');
  TrackingView.setColWidth(rApp, 'avg', 95, { immediate: true });

  // Switch back to יב -> restores יב colWidths; resetGradeLayout clears יב ONLY and leaves יא intact!
  rApp.state.filters.grade = 'יב';
  TrackingView.model(rApp);
  assert.strictEqual(rApp.state.tracking.colWidths['subj:היסטוריה'], 240, 'Returning to יב must restore its colWidths');
  assert.strictEqual(TrackingView.resetGradeLayout(rApp), true);
  assert.deepStrictEqual({ ...rApp.state.tracking.colWidths }, {}, 'resetGradeLayout must clear colWidths for active grade');
  rApp.state.filters.grade = 'יא';
  TrackingView.model(rApp);
  assert.strictEqual(rApp.state.tracking.colWidths.avg, 95, 'Resetting יב must NOT clear יא colWidths');

  // CSS rules check
  assert.ok(styleCss.includes('.tracking-col-resizer') && styleCss.includes('tracking-has-col-widths'), 'style.css must define .tracking-col-resizer and .tracking-has-col-widths');

  // 28. Unified 3-layer hierarchy: [data-tracking-reset] inside .tracking-table-toolbar (not .tracking-heading), compact search inside toolbar in BOTH modes
  rApp.state.filters.grade = 'יב';
  rApp.state.tracking.viewMode = 'grade';
  rApp.state.tracking.sheetMode = 'current';
  TrackingView.setColWidth(rApp, 'avg', 110, { immediate: true });
  TrackingView.render(rApp);
  const gradeHtml28 = renderedHost.innerHTML;
  const headingMatch28 = gradeHtml28.match(/<header class="tracking-heading[^"]*">[\s\S]*?<\/header>/);
  const toolbarMatch28 = gradeHtml28.match(/<div class="tracking-table-toolbar[^>]*>[\s\S]*?<div class="tracking-scroll/);
  assert.ok(headingMatch28 && !headingMatch28[0].includes('data-tracking-reset'), '[data-tracking-reset] must NOT be inside .tracking-heading');
  assert.ok(toolbarMatch28 && toolbarMatch28[0].includes('data-tracking-reset'), '[data-tracking-reset] must live inside .tracking-table-toolbar');
  assert.ok(!toolbarMatch28[0].includes('data-tracking-field="query"') && !toolbarMatch28[0].includes('data-tracking-search'), 'Grade mode .tracking-table-toolbar must NOT contain trainee search input');
  assert.ok(gradeHtml28.includes('tracking-grade-unified-bar') && gradeHtml28.includes('tracking-context-tab') && !gradeHtml28.includes('tracking-context-bar tracking-grade-context'), 'Grade mode must merge context + table toolbar into one compact bar directly above .tracking-scroll');

  rApp.state.tracking.viewMode = 'subjectPrep';
  TrackingView.render(rApp);
  const prepHtml28 = renderedHost.innerHTML;
  const prepHeading28 = prepHtml28.match(/<header class="tracking-heading[^"]*">[\s\S]*?<\/header>/);
  const prepCard28 = prepHtml28.match(/<section class="tracking-prep-card"[^>]*>[\s\S]*?<\/section>/);
  assert.ok(prepHeading28 && !prepHeading28[0].includes('data-tracking-reset'), 'SubjectPrep .tracking-heading must stay clean with global actions only');
  assert.ok(prepCard28 && !prepCard28[0].includes('data-tracking-field="query"') && !prepCard28[0].includes('data-tracking-search'), 'SubjectPrep .tracking-prep-card must NOT contain trainee search input');
  assert.ok(prepCard28[0].includes('data-tracking-reset-widths'), 'SubjectPrep .tracking-prep-card row 1 must contain reset-widths button when custom widths exist');
  assert.ok(prepHtml28.includes('tracking-context-bar') && prepHtml28.includes('tracking-context-tab'), 'SubjectPrep must use flat .tracking-context-bar tabs');

  // 29. Visual distinction between modes + compact 2-row prep card + no duplicate arrow on majors <select>
  assert.ok(
    gradeHtml28.includes('tracking-grade-unified-bar') &&
    gradeHtml28.includes('tracking-toolbar-grade') &&
    gradeHtml28.includes('tracking-scroll-grade') &&
    gradeHtml28.includes('data-tracking-surface="grade"') &&
    !gradeHtml28.includes('tracking-prep-card'),
    'Grade mode must render distinct neutral grade-sheet classes without prep card'
  );
  assert.ok(
    prepHtml28.includes('tracking-prep-card') &&
    !prepHtml28.includes('tracking-prep-card-kicker') &&
    !prepHtml28.includes('עמדת עבודה למקצוע') &&
    !prepHtml28.includes('בחירת קבוצת לימוד') &&
    !prepHtml28.includes('tracking-toolbar-prep') &&
    prepHtml28.includes('tracking-scroll-prep') &&
    prepHtml28.includes('data-tracking-surface="prep"') &&
    !prepHtml28.includes('tracking-toolbar-grade'),
    'SubjectPrep mode must render compact 2-row forest-tinted prep card directly above .tracking-scroll without kicker or separate third toolbar row'
  );
  // Ensure majors <select> does NOT contain duplicate ▾ glyph
  const majorSelectMatch = prepHtml28.match(/<select[^>]*data-tracking-prep-major[^>]*>[\s\S]*?<\/select>/);
  assert.ok(!majorSelectMatch || !majorSelectMatch[0].includes('מגמות ▾'), 'Majors <select> must not include a duplicate ▾ arrow');
  assert.ok(
    styleCss.includes('.tracking-prep-card {') &&
    styleCss.includes('border-right:4px solid var(--forest)') &&
    styleCss.includes('.tracking-table-toolbar.tracking-toolbar-grade') &&
    !styleCss.includes('.tracking-viewmode-switch {'),
    'style.css must define distinct visual styles for grade vs prep modes without removed dual-mode switch'
  );
} finally {
  RealCloudSync._clearTrackingLayoutTimers();
  clearTimeout(RealCloudSync._timer);
  context.CloudSync = origCloud27;
  context.SadinView = origSadin27;
  Store.raw = origRaw27;
  Store.rebuild();
}

// 30. Visual simplification: multi-select 4 traffic filters (no "הכל"), clean name/notes cells, no subtitle, empty cells without dashes, dark #334155 miss-grade
const origRaw30 = Store.raw;
const origSadin30 = context.SadinView;
try {
  const msRoster = [
    { tz: '500000001', firstName: 'אור', lastName: 'אדום', grade: 'יב', homeroom: 'יב1', className: '', track: 'רגילה' },
    { tz: '500000002', firstName: 'ברק', lastName: 'כתום', grade: 'יב', homeroom: 'יב1', className: '', track: 'רגילה' },
    { tz: '500000003', firstName: 'גיל', lastName: 'ירוק', grade: 'יב', homeroom: 'יב2', className: '', track: 'רגילה' },
    { tz: '500000004', firstName: 'דנה', lastName: 'ללא', grade: 'יב', homeroom: 'יב2', className: '', track: 'רגילה' }
  ];
  Store.raw = { roster: msRoster, groups: [], grades: [], bagrut: [mkAttempt('500000001', '22261', 'היסטוריה', '80', '80', '80')] };
  Store.rebuild();
  Tracking.setStatus('500000001', 'red');
  Tracking.setStatus('500000002', 'orange');
  Tracking.setStatus('500000003', 'green');
  Tracking.setStatus('500000004', null);
  Tracking.addNote('500000001', 'שיחה תפעולית');
  context.SadinView = {
    trackingRows: list => list.map(t => ({
      t,
      overall: t.tz === '500000001' ? 50 : null,
      failing: t.tz === '500000001' ? 1 : 0,
      subjects: t.tz === '500000001'
        ? new Map([['היסטוריה', mkCurrSubj('היסטוריה', 50)]])
        : new Map()
    })),
    overallCell: row => ({ html: row.overall != null ? String(row.overall) : '—', title: '' }),
    subjectCell: subj => (subj ? String(subj.avg) : '—')
  };
  const msApp = {
    state: {
      tab: 'tracking',
      filters: { grade: 'יב', cls: 'all', track: 'all', q: '' },
      tracking: {
        viewMode: 'grade', prepSubject: 'core:history', prepLevel: 'all', prepGroupId: 'all',
        prepShowCurrent: true, prepCurrentExpanded: false, prepFilter: 'all',
        currentExpanded: [], showSparseCurrent: false, hiddenCols: [], colWidths: {},
        status: 'all', statusFilters: [], tag: '', query: '', sort: 'class', sortDir: 'asc',
        sheet: true, sheetMode: 'current', bagrutLens: 'core', bagrutLevel: 'all', bagrutMajor: 'all',
        bagrutExpanded: [], columnOrder: [], focusSubject: ''
      }
    },
    toast: () => {}
  };

  // Default (statusFilters = []): shows all 4, NO "הכל" button, NO filter counter, NO subtitle, clean name/notes cells, empty cells without dashes!
  TrackingView.render(msApp);
  const msHtml = renderedHost.innerHTML;
  assert.strictEqual(TrackingView.model(msApp).students.length, 4, 'Empty statusFilters must display all 4 students');
  assert.ok(!msHtml.includes('data-tracking-filter="all"'), 'Traffic filter bar must NOT render "הכל" button');
  assert.ok(
    msHtml.includes('data-tracking-filter="red"') &&
    msHtml.includes('data-tracking-filter="orange"') &&
    msHtml.includes('data-tracking-filter="green"') &&
    msHtml.includes('data-tracking-filter="none"'),
    'Traffic filter bar must render all 4 status toggle buttons'
  );
  assert.ok(!msHtml.includes('tracking-filter-count'), 'Filter count must be hidden when no filter or query is active');
  assert.ok(!msHtml.includes('סימון צוות ידני בלבד'), 'Header subtitle must be removed');
  assert.ok(!msHtml.includes('חניך וכיתה') && !msHtml.includes('מעקב והערות'), 'Pinned column headers must be shortened to חניך and הערות');
  assert.ok(!msHtml.includes('tracking-tag-pop') && !msHtml.includes('נכשלים בשוטף'), 'Name cell must not contain + tag popover or automatic failing badge');
  const nameCellMatch = msHtml.match(/<td class="tracking-pin tracking-pin-name[^"]*">([\s\S]*?)<\/td>/);
  assert.ok(nameCellMatch && !nameCellMatch[1].includes('<small>') && nameCellMatch[1].includes('title="אור אדום · '), 'Name cell must not render inline class label and must put class in title tooltip');
  assert.ok(msHtml.includes('tracking-notes-has') && msHtml.includes('tracking-notes-zero'), 'Compact notes cell must distinguish >0 notes vs 0 notes');
  assert.ok(msHtml.includes('aria-label="1 הערות צוות"') && !msHtml.includes('<span class="sr-only">הערות צוות</span>'), 'Compact notes button must render ✎ N only with aria-label');

  // Empty current cells for student 2 (null overall & no היסטוריה) must be truly empty (no — or -)
  const s2AvgCell = msHtml.match(/<tr[^>]*>[\s\S]*?data-tz="500000002"[\s\S]*?<td class="tracking-grade" data-tracking-cell="avg">([\s\S]*?)<\/td>/);
  assert.ok(s2AvgCell && s2AvgCell[1] === '', `Empty avg cell must be completely empty, got: ${s2AvgCell && s2AvgCell[1]}`);
  const s2HistCell = msHtml.match(/<tr[^>]*>[\s\S]*?data-tz="500000002"[\s\S]*?<td class="tracking-grade" data-tracking-cell="subj:היסטוריה">([\s\S]*?)<\/td>/);
  assert.ok(s2HistCell && s2HistCell[1] === '', `Empty subject cell must be completely empty, got: ${s2HistCell && s2HistCell[1]}`);

  // Empty Bagrut cell must also have no —
  msApp.state.tracking.sheetMode = 'bagrut';
  TrackingView.render(msApp);
  const s2BagCell = renderedHost.innerHTML.match(/<td class="tracking-grade tracking-bagrut-cell[^"]*" data-tracking-bagrut-cell="22261"[^>]*><button[^>]*data-tz="500000002"[^>]*>([\s\S]*?)<\/button>/);
  assert.ok(s2BagCell && s2BagCell[1] === '', `Empty Bagrut cell must be completely empty, got: ${s2BagCell && s2BagCell[1]}`);
  msApp.state.tracking.sheetMode = 'current';

  // Multi-select OR toggle: red -> 1 student; red + orange -> 2 students; un-toggle red -> 1 (orange); un-toggle orange -> all 4!
  TrackingView.toggleStatusFilter(msApp, 'red');
  assert.deepStrictEqual(Array.from(TrackingView.model(msApp).students.map(t => t.tz)), ['500000001'], 'Selecting red must show only red student');
  TrackingView.toggleStatusFilter(msApp, 'orange');
  assert.deepStrictEqual(Array.from(TrackingView.model(msApp).students.map(t => t.tz)).sort(), ['500000001', '500000002'], 'Selecting red + orange must union both');
  TrackingView.render(msApp);
  assert.ok(renderedHost.innerHTML.includes('מוצגים 2 מתוך 4'), 'Active multi-select filter must show quiet count "מוצגים 2 מתוך 4"');
  TrackingView.toggleStatusFilter(msApp, 'red');
  assert.deepStrictEqual(Array.from(TrackingView.model(msApp).students.map(t => t.tz)), ['500000002'], 'Deselecting red must leave only orange');
  TrackingView.toggleStatusFilter(msApp, 'orange');
  assert.strictEqual(TrackingView.model(msApp).students.length, 4, 'Deselecting all must return to showing all 4 students');

  // Backward compatibility with legacy statusFilter string
  const legacyApp = {
    state: {
      filters: { grade: 'יב', cls: 'all', track: 'all', q: '' },
      tracking: { viewMode: 'grade', statusFilter: 'green', tag: '', query: '', sort: 'class', sortDir: 'asc', sheet: true, sheetMode: 'current', columnOrder: [], hiddenCols: [], colWidths: [] }
    },
    toast: () => {}
  };
  assert.deepStrictEqual(Array.from(TrackingView.model(legacyApp).students.map(t => t.tz)), ['500000003'], 'Legacy statusFilter string must remain supported');

  // Dark crisp #334155 styling for .miss-grade in style.css (screen and print)
  assert.ok(
    styleCss.includes('background:#334155; color:#f8fafc;') &&
    styleCss.includes('#trackingPrint .miss-grade'),
    'style.css must style .miss-grade with dark #334155 background and #f8fafc text on screen and print'
  );

  // 31. Full-window tracking-workspace shell (no forced Fullscreen), slim top bar with back + fullscreen buttons, dark colored gridlines, and right-aligned scores
  const origDocBody = context.document.body;
  const origDocEl = context.document.documentElement;
  const origGetById = context.document.getElementById;
  const origExitFs = context.document.exitFullscreen;
  const origFsEnabled = context.document.fullscreenEnabled;
  const origFsEl = context.document.fullscreenElement;
  const bodyClasses = new Set();
  const makeClassList = set => ({
    add: (...cs) => cs.forEach(c => set.add(c)),
    remove: (...cs) => cs.forEach(c => set.delete(c)),
    toggle: (c, force) => { const on = force === undefined ? !set.has(c) : !!force; if (on) set.add(c); else set.delete(c); return on; },
    contains: c => set.has(c)
  });
  let reqFsCalls = 0, exitFsCalls = 0, fakeHasSidebar = false;
  context.document.body = { classList: makeClassList(bodyClasses) };
  context.document.documentElement = {
    requestFullscreen: () => { reqFsCalls++; context.document.fullscreenElement = context.document.documentElement; return Promise.resolve(); }
  };
  context.document.exitFullscreen = () => { exitFsCalls++; context.document.fullscreenElement = null; return Promise.resolve(); };
  context.document.fullscreenEnabled = true;
  context.document.fullscreenElement = null;
  context.document.getElementById = id => {
    if (id === 'sidebar') return fakeHasSidebar ? { id: 'sidebar' } : null;
    if (id === 'headerCloudStatus') return { textContent: 'נשמר בענן' };
    return origGetById ? origGetById(id) : null;
  };
  try {
    // Slim topbar renders back button, fullscreen toggle, compact title, mode switch, cloud chip, alerts, and print
    TrackingView.render(msApp);
    const tbHtml = renderedHost.innerHTML;
    assert.ok(tbHtml.includes('class="tracking-heading tracking-topbar"'), 'Must render unified slim .tracking-topbar');
    assert.ok(tbHtml.includes('data-tracking-back') && tbHtml.includes('חזרה לדשבורד') && tbHtml.includes('ui-back-arrow'), 'Topbar must render back-to-dashboard button');
    assert.ok(tbHtml.includes('data-tracking-fullscreen') && tbHtml.includes('title="מסך מלא"'), 'Topbar must render browser fullscreen toggle button');
    assert.ok(tbHtml.includes('tracking-topbar-sync') && tbHtml.includes('נשמר בענן'), 'Topbar must surface compact cloud sync status when banner is hidden');
    assert.ok(tbHtml.includes('data-act="trackingAlerts"') && tbHtml.includes('data-tracking-print'), 'Topbar must keep alerts and print actions');

    // Without #sidebar/#appShell (like standalone tests/tracking.html), syncWorkspaceMode must NOT activate body.tracking-workspace
    assert.strictEqual(TrackingView.syncWorkspaceMode(msApp, true), false, 'Without app shell, tracking-workspace must stay off for tests/tracking.html safety');
    assert.strictEqual(bodyClasses.has('tracking-workspace'), false);

    // With real app shell (#sidebar present): entering workspace activates body.tracking-workspace, triggers entrance animation class, and auto-requests browser Fullscreen!
    fakeHasSidebar = true;
    assert.strictEqual(TrackingView.syncWorkspaceMode(msApp, true), true);
    assert.strictEqual(bodyClasses.has('tracking-workspace'), true, 'Entering tracking with app shell must activate body.tracking-workspace');
    assert.strictEqual(bodyClasses.has('tracking-workspace-entering'), true, 'Entering tracking must trigger entrance animation class');
    assert.strictEqual(reqFsCalls, 1, 'Entering tracking-workspace must auto-request browser Fullscreen');

    // Manual fullscreen toggle exits and re-enters browser Fullscreen API
    assert.strictEqual(TrackingView.toggleFullscreen(), true);
    assert.strictEqual(exitFsCalls, 1, 'toggleFullscreen while in fullscreen must call document.exitFullscreen()');
    assert.strictEqual(TrackingView.toggleFullscreen(), true);
    assert.strictEqual(reqFsCalls, 2, 'toggleFullscreen while out of fullscreen must call documentElement.requestFullscreen()');

    // Silent handling if requestFullscreen rejects (e.g. without user gesture)
    context.document.fullscreenElement = null;
    bodyClasses.delete('tracking-workspace');
    msApp._trackingFsRequested = false;
    context.document.documentElement.requestFullscreen = () => { reqFsCalls++; return Promise.reject(new Error('No user gesture')); };
    assert.strictEqual(TrackingView.syncWorkspaceMode(msApp, true), true, 'Rejected requestFullscreen must fail silently and keep tracking-workspace active');
    assert.strictEqual(bodyClasses.has('tracking-workspace'), true);
    context.document.documentElement.requestFullscreen = () => { reqFsCalls++; context.document.fullscreenElement = context.document.documentElement; return Promise.resolve(); };

    // Clicking back exits workspace, returns to remembered tab (_trackingReturnTab), removes tracking-workspace, and exits fullscreen if active
    TrackingView.toggleFullscreen(); // enter fullscreen manually
    let returnedTo = '';
    msApp._trackingReturnTab = 'bagrut';
    msApp.showTab = tab => { returnedTo = tab; };
    TrackingView.exitWorkspace(msApp);
    assert.strictEqual(returnedTo, 'bagrut', 'exitWorkspace must return to remembered _trackingReturnTab');
    assert.strictEqual(bodyClasses.has('tracking-workspace'), false, 'exitWorkspace must remove body.tracking-workspace');
    assert.strictEqual(bodyClasses.has('tracking-workspace-leaving'), false, 'exitWorkspace must clean up tracking-workspace-leaving');
    assert.strictEqual(exitFsCalls, 2, 'exitWorkspace must gently exit browser fullscreen if active');

    // Verify animated 480ms exit path runs in browser (requestAnimationFrame present) EVEN when prefers-reduced-motion: reduce is true!
    const origMatchMedia = context.matchMedia;
    const origSetTimeout = context.setTimeout;
    const origRaf31 = context.requestAnimationFrame;
    const queuedExitTimers = [];
    context.matchMedia = () => ({ matches: true }); // Windows reduced-motion ON must NOT disable tracking-workspace animations
    context.requestAnimationFrame = fn => { fn(); return 1; };
    context.setTimeout = (fn, ms) => { queuedExitTimers.push({ fn, ms }); return queuedExitTimers.length; };
    try {
      TrackingView.syncWorkspaceMode(msApp, true);
      returnedTo = '';
      const exitFsBeforeAnim = exitFsCalls;
      TrackingView.exitWorkspace(msApp);
      TrackingView.exitWorkspace(msApp); // double-click guard during 480ms exit
      assert.strictEqual(bodyClasses.has('tracking-workspace-leaving'), true, 'Animated exit must add body.tracking-workspace-leaving even when prefers-reduced-motion: reduce is true');
      assert.strictEqual(returnedTo, '', 'Animated exit must wait 480ms before completing navigation');
      assert.strictEqual(exitFsCalls, exitFsBeforeAnim, 'Animated exit must NOT exit fullscreen until after 480ms fade');
      const exitJobs = queuedExitTimers.filter(t => t.ms === 480);
      assert.strictEqual(exitJobs.length, 1, 'Animated exit must schedule exactly one 480ms timer (double-click protected)');
      exitJobs[0].fn();
      assert.strictEqual(returnedTo, 'bagrut', 'After exit timer finishes, must navigate to return tab');
      assert.strictEqual(bodyClasses.has('tracking-workspace'), false);
      assert.strictEqual(bodyClasses.has('tracking-workspace-leaving'), false);
      assert.strictEqual(exitFsCalls, exitFsBeforeAnim + 1, 'Fullscreen must exit cleanly after 480ms fade');
    } finally {
      context.matchMedia = origMatchMedia;
      context.setTimeout = origSetTimeout;
      context.requestAnimationFrame = origRaf31;
    }

    // 32. Single-circle cyclic traffic light (empty -> green -> orange -> red -> empty) and header without "רמזור" text
    assert.deepStrictEqual(
      [null, 'green', 'orange', 'red'].map(TrackingView.nextTrafficStatus),
      ['green', 'orange', 'red', null],
      'Traffic light cycle must follow exact order empty -> green -> orange -> red -> empty'
    );
    const lightThMatch = tbHtml.match(/<th class="tracking-pin tracking-pin-light"[^>]*>([\s\S]*?)<\/th>/);
    assert.ok(lightThMatch && !lightThMatch[1].includes('רמזור <span') && lightThMatch[1].includes('aria-label="מיון לפי רמזור"'), 'Traffic header must omit visible "רמזור" text and keep accessible sort button');
    const firstLightCellMatch = tbHtml.match(/<td class="tracking-pin tracking-pin-light[^"]*">([\s\S]*?)<\/td>/);
    assert.ok(firstLightCellMatch, 'Traffic cell must render');
    const lightBtnsInCell = firstLightCellMatch[1].match(/<button\b/g) || [];
    assert.strictEqual(lightBtnsInCell.length, 1, 'Each traffic cell must contain exactly ONE cyclic circle button');
    assert.ok(styleCss.includes('--tracking-light-width:44px'), 'style.css must narrow --tracking-light-width to 44px');
    assert.ok(
      styleCss.includes('body.tracking-workspace,') &&
      styleCss.includes('body.tracking-workspace.tracking-workspace-prep #trackingRoot') &&
      styleCss.includes('will-change:opacity, transform;') &&
      styleCss.includes('@keyframes tracking-ws-in') &&
      styleCss.includes('tracking-ws-in 900ms cubic-bezier(0.25, 0.1, 0.25, 1) both') &&
      styleCss.includes('opacity 480ms cubic-bezier(0.4, 0, 0.2, 1)') &&
      styleCss.includes('translateY(6px)') &&
      styleCss.includes('translateY(14px)') &&
      !styleCss.includes('scale(0.988)') &&
      !styleCss.includes('scale(0.99)'),
      'style.css must define silky 900ms enter (translateY 6px, prep state, will-change) and 480ms exit workspace animations'
    );

    // Weakness origin back button renders data-act="trackingBack" and routes via returnToWeakness
    let returnedWeakness = false;
    const origRetWeak = TrackingView.returnToWeakness;
    TrackingView.returnToWeakness = () => { returnedWeakness = true; };
    msApp.state.tracking.origin = 'weakness';
    msApp.state.tracking.weaknessState = { filters: {}, sadin: {} };
    TrackingView.render(msApp);
    assert.ok(renderedHost.innerHTML.includes('data-tracking-back data-act="trackingBack"'), 'Weakness origin must expose data-act="trackingBack" on topbar back button');
    TrackingView.exitWorkspace(msApp);
    assert.strictEqual(returnedWeakness, true, 'exitWorkspace from weakness origin must route through returnToWeakness');
    TrackingView.returnToWeakness = origRetWeak;
    msApp.state.tracking.origin = null;
    msApp.state.tracking.weaknessState = null;

    // CSS assertions: workspace shell, dark gridlines on colored cells, and right-aligned tabular scores
    assert.ok(
      styleCss.includes('body.tracking-workspace #sidebar') &&
      styleCss.includes('body.tracking-workspace #brandBanner') &&
      styleCss.includes('body.tracking-workspace #toast-root { z-index:1000; }') &&
      styleCss.includes('body.tracking-workspace #modal-root > div { z-index:1000 !important; }'),
      'style.css must define body.tracking-workspace shell hiding sidebar/banner and elevating overlays'
    );
    assert.ok(
      styleCss.includes('border-bottom-color:rgba(15, 23, 42, 0.42); border-left-color:rgba(15, 23, 42, 0.42);'),
      'style.css must define crisp dark gridlines rgba(15, 23, 42, 0.42) on colored tracking cells'
    );
    assert.ok(
      styleCss.includes('.tracking-table td.tracking-grade,') &&
      styleCss.includes('text-align:right !important; padding-inline:10px; font-variant-numeric:tabular-nums; white-space:nowrap;') &&
      styleCss.includes('display:inline-flex; align-items:center; justify-content:flex-start; gap:6px; width:100%;'),
      'style.css must right-align tracking score numbers with tabular-nums and place badges cleanly to the left'
    );
  } finally {
    context.document.body = origDocBody;
    context.document.documentElement = origDocEl;
    context.document.getElementById = origGetById;
    context.document.exitFullscreen = origExitFs;
    context.document.fullscreenEnabled = origFsEnabled;
    context.document.fullscreenElement = origFsEl;
  }
} finally {
  context.SadinView = origSadin30;
  Store.raw = origRaw30;
  Store.rebuild();
}

// 33. Five targeted polishes: per-subject dividers, expected 0/N questionnaires, no search inputs, multi-select OR prepFilters (no "הכל"), smooth 380ms/260ms animations
const origRaw33 = Store.raw;
const origSadin33 = context.SadinView;
try {
  const pRoster = [
    { tz: '600000001', firstName: 'אביב', lastName: 'א', grade: 'יב', homeroom: 'יב1', className: '', track: 'רגילה' },
    { tz: '600000002', firstName: 'בני', lastName: 'ב', grade: 'יב', homeroom: 'יב1', className: '', track: 'רגילה' },
    { tz: '600000003', firstName: 'גלי', lastName: 'ג', grade: 'יב', homeroom: 'יב1', className: '', track: 'רגילה' },
    { tz: '600000004', firstName: 'דני', lastName: 'ד', grade: 'יב', homeroom: 'יב1', className: '', track: 'רגילה' }
  ];
  // Active groups: History for all 4, plus Art major (enrolled student 1 with 0 art bagrut scores!) — NO Physics/Biology enrollment or scores!
  const pGroups = [
    { tz: '600000001', gradeKey: 'יב', classKey: 'יב1', subject: 'היסטוריה', teacher: 'מורה א', groupId: '701', groupName: 'היסטוריה יב1 מורה א [701]', isTeacher: false },
    { tz: '600000002', gradeKey: 'יב', classKey: 'יב1', subject: 'היסטוריה', teacher: 'מורה א', groupId: '701', groupName: 'היסטוריה יב1 מורה א [701]', isTeacher: false },
    { tz: '600000003', gradeKey: 'יב', classKey: 'יב1', subject: 'היסטוריה', teacher: 'מורה א', groupId: '701', groupName: 'היסטוריה יב1 מורה א [701]', isTeacher: false },
    { tz: '600000004', gradeKey: 'יב', classKey: 'יב1', subject: 'היסטוריה', teacher: 'מורה א', groupId: '701', groupName: 'היסטוריה יב1 מורה א [701]', isTeacher: false },
    { tz: '600000001', gradeKey: 'יב', classKey: 'יב1', subject: 'אמנות חזותית 5 יח"ל', teacher: 'מורה אמנות', groupId: '702', groupName: 'אמנות חזותית 5 יח"ל יב1 מורה אמנות [702]', isTeacher: false }
  ];
  // Only 1 bagrut score in History 22261; Literature 8283/8281, Math 35173/35472/35572, English, and Art codes all have 0 scores!
  const pBagrut = [mkAttempt('600000001', '22261', 'היסטוריה', '85', '85', '85')];
  Store.raw = { roster: pRoster, groups: pGroups, grades: [], bagrut: pBagrut };
  Store.rebuild();
  Tracking.setStatus('600000001', 'red');
  Tracking.setStatus('600000002', 'green');
  Tracking.setStatus('600000003', 'orange');
  Tracking.setStatus('600000004', null);

  context.SadinView = {
    trackingRows: list => list.map(t => {
      const scoreByTz = { '600000001': 52, '600000002': 64, '600000003': 82, '600000004': null };
      const sc = scoreByTz[t.tz];
      const subj = sc != null
        ? { name: 'היסטוריה', avg: sc, events: [{ key: 'e1', eventName: 'מבחן 1', date: '01/11/2026', weight: 50, score: sc, groupId: '701' }], missed: new Map() }
        : { name: 'היסטוריה', avg: null, events: [], missed: new Map() };
      return { t, overall: sc, failing: sc != null && sc < 55 ? 1 : 0, subjects: new Map([['היסטוריה', subj]]) };
    }),
    overallCell: row => ({ html: row.overall != null ? String(row.overall) : '—', title: '' }),
    subjectCell: subj => (subj && subj.avg != null ? String(subj.avg) : '—')
  };

  // (a) Per-subject dividers + expected 0/N questionnaires in grade -> bagrut
  const bag33App = {
    state: {
      filters: { grade: 'יב', cls: 'all', track: 'all', q: '' },
      tracking: {
        viewMode: 'grade', prepSubject: 'core:history', prepLevel: 'all', prepGroupId: 'all',
        prepShowCurrent: true, prepCurrentExpanded: false, prepFilter: 'all', prepFilters: [],
        currentExpanded: [], showSparseCurrent: false, hiddenCols: [], colWidths: {},
        status: 'all', statusFilters: [], tag: '', query: 'טקסט ישן', search: 'טקסט ישן',
        sort: 'class', sortDir: 'asc', sheet: true, sheetMode: 'bagrut',
        bagrutLens: 'core', bagrutLevel: 'all', bagrutMajor: 'all', bagrutExpanded: [], columnOrder: [], focusSubject: ''
      }
    },
    toast: () => {}
  };
  const bag33Model = TrackingView.model(bag33App);
  assert.strictEqual(bag33Model.students.length, 4, 'Stale st.query/st.search must NOT filter students');
  const bGroups = bag33Model.bagrut.subjectGroups;
  assert.ok(bGroups.length >= 7, 'Must include all 5 core subjects + math + english + active Art major');
  assert.strictEqual(bGroups[0].subjectStart, false, 'First subject group must not have subjectStart');
  assert.ok(bGroups.slice(1).every(g => g.subjectStart === true && g.cols[0].subjectStart === true), 'Every subject group after the first (including between core subjects) must set subjectStart=true');
  const bCodes = Array.from(bag33Model.bagrut.mainCols.map(c => c.code));
  assert.ok(bCodes.includes('8283') && bCodes.includes('8281'), 'Literature must include both 8283 (30%) and 8281 even when 0/4');
  assert.ok(bCodes.includes('35173') && bCodes.includes('35472') && bCodes.includes('35572'), 'Math must include all expected 3->4->5 questionnaires even when 0/4');
  assert.ok(bGroups.some(g => g.block === 'majors' && g.subjectId === 'art'), 'Active Art major (enrolled student with 0 scores) must appear with expected 0/N columns');
  assert.ok(!bGroups.some(g => g.block === 'majors' && g.subjectId === 'physics'), 'Inactive Physics major (0 enrolled, 0 scores) must NOT be added');
  TrackingView.render(bag33App);
  const bag33Html = renderedHost.innerHTML;
  assert.ok(bag33Html.includes('tracking-subject-start'), 'Bagrut table HTML must emit tracking-subject-start dividers');
  assert.ok(!bag33Html.includes('data-tracking-field="query"') && !bag33Html.includes('data-tracking-search'), 'Grade mode must NOT render trainee search input');

  // Expanded current subject framing borders (start + end)
  bag33App.state.tracking.sheetMode = 'current';
  bag33App.state.tracking.currentExpanded = ['היסטוריה'];
  TrackingView.render(bag33App);
  const curExp33Html = renderedHost.innerHTML;
  assert.ok(curExp33Html.includes('tracking-current-exp-start') && curExp33Html.includes('tracking-current-exp-end'), 'Expanded current subject must frame start and end borders');
  assert.ok(
    styleCss.includes('.tracking-table th.tracking-subject-start') &&
    styleCss.includes('border-right:2px solid #475569 !important;') &&
    styleCss.includes('border-right:2px dashed #64748b !important;') &&
    styleCss.includes('.tracking-table th.tracking-current-exp-end'),
    'style.css must distinguish solid subject/expanded borders from dashed internal level dividers'
  );

  // (b) SubjectPrep multi-select OR filters without "הכל" button + no search input + quiet count
  const prep33App = {
    state: {
      filters: { grade: 'יב', cls: 'all', track: 'all', q: '' },
      tracking: {
        viewMode: 'subjectPrep', prepSubject: 'core:history', prepLevel: 'all', prepGroupId: 'all',
        prepShowCurrent: true, prepCurrentExpanded: false, prepFilter: 'all', prepFilters: [],
        currentExpanded: [], showSparseCurrent: false, hiddenCols: [], colWidths: {},
        status: 'all', statusFilters: [], tag: '', query: 'טקסט ישן', search: 'טקסט ישן',
        sort: 'prepCurrent', sortDir: 'asc', sheet: true, sheetMode: 'current',
        bagrutLens: 'core', bagrutLevel: 'all', bagrutMajor: 'all', bagrutExpanded: [], columnOrder: [], focusSubject: ''
      }
    },
    toast: () => {}
  };
  // Default (prepFilters = []): all 4 visible, NO "הכל" button, all 5 filter buttons rendered, NO counter, NO search input
  TrackingView.render(prep33App);
  const prep33Html = renderedHost.innerHTML;
  assert.strictEqual(TrackingView.model(prep33App).prep.visibleStudents.length, 4, 'Default empty prepFilters must show all 4 students');
  assert.ok(!prep33Html.includes('data-tracking-prep-filter="all"'), 'SubjectPrep must NOT render "הכל" filter button');
  assert.ok(
    prep33Html.includes('data-tracking-prep-filter="low"') &&
    prep33Html.includes('data-tracking-prep-filter="mid"') &&
    prep33Html.includes('data-tracking-prep-filter="high"') &&
    prep33Html.includes('data-tracking-prep-filter="noGrade"') &&
    prep33Html.includes('data-tracking-prep-filter="unmarked"'),
    'SubjectPrep must render all 5 multi-select filter buttons'
  );
  assert.ok(!prep33Html.includes('tracking-filter-count'), 'Quiet count must stay hidden when prepFilters is empty');
  assert.ok(!prep33Html.includes('data-tracking-field="query"') && !prep33Html.includes('data-tracking-search'), 'SubjectPrep must NOT render trainee search input');

  // Toggle below60 (low) + mid60 (mid) -> OR union of s1 (52) & s2 (64), plus quiet count "מוצגים 2 מתוך 4"
  TrackingView.togglePrepFilter(prep33App, 'below60');
  assert.deepStrictEqual(Array.from(TrackingView.model(prep33App).prep.visibleStudents.map(t => t.tz)), ['600000001'], 'Selecting low must show only <60 student');
  TrackingView.togglePrepFilter(prep33App, 'mid60');
  assert.deepStrictEqual(Array.from(TrackingView.model(prep33App).prep.visibleStudents.map(t => t.tz)), ['600000001', '600000002'], 'Selecting low + mid must union both (<70)');
  TrackingView.render(prep33App);
  assert.ok(renderedHost.innerHTML.includes('מוצגים 2 מתוך 4'), 'Active prepFilters must render quiet count "מוצגים 2 מתוך 4"');
  // Toggle both off -> returns to all 4
  TrackingView.togglePrepFilter(prep33App, 'low');
  TrackingView.togglePrepFilter(prep33App, 'mid');
  assert.strictEqual(TrackingView.model(prep33App).prep.visibleStudents.length, 4, 'Deselecting all prepFilters must return to showing all 4 students');
  // Backward compatibility: legacy single-string prepFilter='unmarked'
  prep33App.state.tracking.prepFilters = [];
  prep33App.state.tracking.prepFilter = 'unmarked';
  assert.deepStrictEqual(Array.from(TrackingView.model(prep33App).prep.visibleStudents.map(t => t.tz)), ['600000004'], 'Legacy prepFilter string must remain supported');

  // (c) Verify groupDesk-style zero-flash entrance: prep class added synchronously, waits 2 rAFs (after fullscreen settle), then swaps prep -> entering and cleans up after 750ms
  const origRaf = context.requestAnimationFrame;
  const origSetT = context.setTimeout;
  const origBody33 = context.document.body;
  const origGetById33 = context.document.getElementById;
  const cls33 = new Set();
  const rafs = [], timers33 = [];
  context.requestAnimationFrame = fn => { rafs.push(fn); return rafs.length; };
  context.setTimeout = (fn, ms) => { timers33.push({ fn, ms }); return timers33.length; };
  context.document.body = { classList: { add: (...cs) => cs.forEach(c => cls33.add(c)), remove: (...cs) => cs.forEach(c => cls33.delete(c)), contains: c => cls33.has(c) } };
  context.document.getElementById = id => (id === 'sidebar' ? { id: 'sidebar' } : origGetById33(id));
  try {
    TrackingView.syncWorkspaceMode(prep33App, true, { autoFullscreen: false });
    assert.strictEqual(cls33.has('tracking-workspace'), true);
    assert.strictEqual(cls33.has('tracking-workspace-prep'), true, 'Entrance must hold hidden prep state synchronously before first paint');
    assert.strictEqual(cls33.has('tracking-workspace-entering'), false, 'When rAF exists, entering class must wait for 2 animation frames');
    assert.strictEqual(rafs.length, 1);
    rafs[0]();
    assert.strictEqual(cls33.has('tracking-workspace-prep'), true, 'After frame 1, prep state must still hold');
    assert.strictEqual(rafs.length, 2);
    rafs[1]();
    assert.strictEqual(cls33.has('tracking-workspace-prep'), false, 'Frame 2 must release prep class');
    assert.strictEqual(cls33.has('tracking-workspace-entering'), true, 'Frame 2 must add tracking-workspace-entering');
    const cleanJob = timers33.find(t => t.ms === 960);
    assert.ok(cleanJob, 'Enter animation must schedule 960ms cleanup timer');
    cleanJob.fn();
    assert.strictEqual(cls33.has('tracking-workspace-entering'), false, '960ms timer must remove tracking-workspace-entering');
  } finally {
    context.requestAnimationFrame = origRaf;
    context.setTimeout = origSetT;
    context.document.body = origBody33;
    context.document.getElementById = origGetById33;
  }
} finally {
  context.SadinView = origSadin33;
  Store.raw = origRaw33;
  Store.rebuild();
}

// 34. Separate sidebar tabs ("סדין שכבתי" [tracking] and "מיפוי מקצוע לבגרות" [bagrutPrep] between homerooms & accommodations, groupDesk in tools), shared workspace/fullscreen routing, no dual-mode toggle, and "רמזור שכבתי" micro-copy
{
  const indexHtml = read('index.html');
  const hrPos = indexHtml.indexOf('id="tab-homerooms"');
  const trPos = indexHtml.indexOf('id="tab-tracking"');
  const bpPos = indexHtml.indexOf('id="tab-bagrutPrep"');
  const accPos = indexHtml.indexOf('id="tab-accommodations"');
  const profPos = indexHtml.indexOf('id="tab-profile"');
  const weakPos = indexHtml.indexOf('id="tab-weakness"');
  const gdPos = indexHtml.indexOf('id="tab-groupDesk"');
  assert.ok(hrPos > -1 && trPos > -1 && bpPos > -1 && accPos > -1 && profPos > -1 && weakPos > -1 && gdPos > -1 && hrPos < trPos && trPos < bpPos && bpPos < accPos && accPos < profPos && profPos < weakPos && weakPos < gdPos, 'סדר הסיידבר חייב להיות: כיתות אם -> סדין שכבתי -> מיפוי מקצוע לבגרות -> התאמות -> תיק חניך -> מוקדי חולשה -> שולחן קבוצות');
  const personalGroupMatch = indexHtml.match(/<div class="side-group"[^>]*aria-labelledby="side-grp-personal"[^>]*>([\s\S]*?)<\/div>\s*<div class="side-group side-group-tools"/);
  assert.ok(personalGroupMatch, 'index.html must have the personal sidebar group ("מבט אישי") directly above "כלי עזר"');
  const visiblePersonalBtns = [...personalGroupMatch[1].matchAll(/<button[^>]*class="side-tab(?:\s[^"]*)?"[^>]*data-tab="([^"]+)"[^>]*>([\s\S]*?)<\/button>/g)]
    .filter(m => !m[0].includes(' hidden'))
    .map(m => ({ tab: m[1], label: m[2].replace(/<[^>]+>/g, '').trim() }));
  assert.deepStrictEqual(
    visiblePersonalBtns.map(b => b.tab),
    ['profile', 'sadin'],
    'Personal sidebar tabs must follow exact order: profile (תיק חניך) -> sadin (מוקדי חולשה)'
  );
  assert.ok(
    visiblePersonalBtns[0].label === 'תיק חניך' &&
    visiblePersonalBtns[1].label.includes('סימני דאגה'),
    `Personal sidebar labels mismatch: ${visiblePersonalBtns.map(b => b.label).join(' | ')}`
  );
  const toolsGroupMatch = indexHtml.match(/<div class="side-group side-group-tools"[\s\S]*?>([\s\S]*?)<\/div>\s*<div class="side-utils"/);
  assert.ok(toolsGroupMatch, 'index.html must have the tools sidebar group ("כלי עזר") above the bottom system row');
  const visibleToolsBtns = [...toolsGroupMatch[1].matchAll(/<button[^>]*class="side-tab(?:\s[^"]*)?"[^>]*data-tab="([^"]+)"[^>]*>([\s\S]*?)<\/button>/g)]
    .filter(m => !m[0].includes(' hidden'))
    .map(m => ({ tab: m[1], label: m[2].replace(/<[^>]+>/g, '').trim() }));
  assert.deepStrictEqual(
    visibleToolsBtns.map(b => b.tab),
    ['groupDesk', 'docShare', 'bagrut'],
    'Tools sidebar tabs must follow exact order: groupDesk -> docShare -> bagrut'
  );
  assert.ok(
    visibleToolsBtns[0].label.includes('שולחן קבוצות') &&
    visibleToolsBtns[1].label.includes('הפצת מטלות מתוקשבות') &&
    visibleToolsBtns[2].label.includes('זכאות לבגרות'),
    `Tools sidebar labels mismatch: ${visibleToolsBtns.map(b => b.label).join(' | ')}`
  );

  // Verify App.showTab routing for both 'tracking' and 'bagrutPrep'
  const appSrc = read('js/app.js');
  const routeEls = new Map();
  const makeFakePanel = id => {
    const el = { id, hidden: true, attrs: {}, setAttribute: (k, v) => { el.attrs[k] = v; }, classList: { toggle: () => {}, add: () => {}, remove: () => {} }, insertBefore: () => {}, firstChild: null };
    routeEls.set(id, el);
    return el;
  };
  ['panel-overview', 'panel-bagrut', 'panel-tracking', 'panel-sadin', 'panel-profile'].forEach(makeFakePanel);
  routeEls.set('sidebar', { id: 'sidebar' });
  const bodyCls34 = new Set();
  let reqFs34 = 0, exitFs34 = 0;
  const fakeDoc34 = {
    readyState: 'loading',
    body: {
      classList: {
        add: (...cs) => cs.forEach(c => bodyCls34.add(c)),
        remove: (...cs) => cs.forEach(c => bodyCls34.delete(c)),
        toggle: (c, f) => { const on = f === undefined ? !bodyCls34.has(c) : !!f; if (on) bodyCls34.add(c); else bodyCls34.delete(c); return on; },
        contains: c => bodyCls34.has(c)
      }
    },
    documentElement: {
      requestFullscreen: () => { reqFs34++; fakeDoc34.fullscreenElement = fakeDoc34.documentElement; return Promise.resolve(); }
    },
    fullscreenEnabled: true,
    fullscreenElement: null,
    exitFullscreen: () => { exitFs34++; fakeDoc34.fullscreenElement = null; return Promise.resolve(); },
    getElementById: id => routeEls.get(id) || null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {}
  };
  const routeCtx = {
    ...context,
    document: fakeDoc34,
    window: {},
    localStorage: context.localStorage,
    Store: context.Store,
    Config: context.Config,
    Util: context.Util,
    Tracking: context.Tracking,
    TrackingView: context.TrackingView,
    SadinView: { ...context.SadinView, closeColumnFilter: () => {} },
    GroupsView: { closeStudentMap: () => {} },
    ProfileView: { navScrollTarget: () => null },
    BagrutView: {},
    OverviewView: { animateOverviewBars: () => {} },
    RulesView: {},
    CloudSync: { status: { kind: 'idle' }, identity: () => null, configured: () => false, url: () => '', hasUnpublished: () => false, isAdmin: () => false }
  };
  routeCtx.window = routeCtx;
  vm.createContext(routeCtx);
  const RouteApp = vm.runInContext(appSrc + '\nApp;', routeCtx);
  RouteApp.syncFilters = () => {};
  RouteApp.renderChrome = () => {};
  RouteApp.renderTab = () => {};
  RouteApp.renderSearchChrome = () => {};
  RouteApp.hideSuggestions = () => {};
  RouteApp.fitTables = () => {};
  RouteApp.syncGroupLayout = () => {};

  // Override context.document temporarily so TrackingView.syncWorkspaceMode/exitWorkspace use fakeDoc34
  const origDocBody34 = context.document.body;
  const origDocEl34 = context.document.documentElement;
  const origGetById34 = context.document.getElementById;
  const origExitFs34 = context.document.exitFullscreen;
  const origFsEnabled34 = context.document.fullscreenEnabled;
  const origFsEl34 = context.document.fullscreenElement;
  context.document.body = fakeDoc34.body;
  context.document.documentElement = fakeDoc34.documentElement;
  context.document.getElementById = id => (id === 'trackingRoot' ? renderedHost : routeEls.get(id) || null);
  context.document.exitFullscreen = fakeDoc34.exitFullscreen;
  context.document.fullscreenEnabled = true;
  Object.defineProperty(context.document, 'fullscreenElement', {
    configurable: true,
    get: () => fakeDoc34.fullscreenElement,
    set: v => { fakeDoc34.fullscreenElement = v; }
  });
  try {
    // Enter 'tracking' from 'bagrut'
    RouteApp.state.tab = 'bagrut';
    RouteApp.showTab('tracking');
    assert.strictEqual(RouteApp.state.tab, 'tracking');
    assert.strictEqual(RouteApp.state.tracking.mode, 'current', 'Entering tracking must set mode="current"');
    assert.strictEqual(RouteApp.state.tracking.viewMode, 'grade', 'Entering tracking must set viewMode="grade"');
    assert.strictEqual(RouteApp._trackingReturnTab, 'bagrut', 'Must remember previous non-tracking tab bagrut');
    assert.strictEqual(bodyCls34.has('tracking-workspace'), true, 'tracking tab must activate body.tracking-workspace');
    assert.strictEqual(reqFs34, 1, 'tracking tab must auto-request fullscreen');
    assert.strictEqual(routeEls.get('panel-tracking').hidden, false, 'panel-tracking must be visible on tracking tab');
    assert.strictEqual(routeEls.get('panel-tracking').attrs['aria-labelledby'], 'tab-tracking');

    TrackingView.render(RouteApp);
    const gradeTopHtml = renderedHost.innerHTML;
    assert.ok(gradeTopHtml.includes('<h2>סדין שכבתי</h2>'), 'tracking screen topbar must display title "סדין שכבתי"');
    assert.ok(!gradeTopHtml.includes('data-tracking-view-mode') && !gradeTopHtml.includes('tracking-viewmode-switch'), 'tracking topbar must NOT render dual-mode toggle');

    // Back returns cleanly to remembered 'bagrut', exits workspace and fullscreen
    TrackingView.exitWorkspace(RouteApp);
    assert.strictEqual(RouteApp.state.tab, 'bagrut', 'Back button from tracking must return to bagrut');
    assert.strictEqual(bodyCls34.has('tracking-workspace'), false, 'Leaving tracking must deactivate body.tracking-workspace');
    assert.strictEqual(exitFs34, 1, 'Leaving tracking must exit fullscreen');

    // Enter 'bagrutPrep' from 'overview'
    RouteApp.state.tab = 'overview';
    RouteApp.showTab('bagrutPrep');
    assert.strictEqual(RouteApp.state.tab, 'bagrutPrep');
    assert.strictEqual(RouteApp.state.tracking.mode, 'prep', 'Entering bagrutPrep must set mode="prep"');
    assert.strictEqual(RouteApp.state.tracking.viewMode, 'subjectPrep', 'Entering bagrutPrep must set viewMode="subjectPrep"');
    assert.strictEqual(RouteApp._trackingReturnTab, 'overview', 'Must remember previous non-tracking tab overview');
    assert.strictEqual(bodyCls34.has('tracking-workspace'), true, 'bagrutPrep tab must activate body.tracking-workspace');
    assert.strictEqual(reqFs34, 2, 'bagrutPrep tab must auto-request fullscreen');
    assert.strictEqual(routeEls.get('panel-tracking').hidden, false, 'panel-tracking must be visible on bagrutPrep tab');
    assert.strictEqual(routeEls.get('panel-tracking').attrs['aria-labelledby'], 'tab-bagrutPrep');

    // Switching directly from bagrutPrep -> tracking must preserve _trackingReturnTab ('overview')
    RouteApp.showTab('tracking');
    assert.strictEqual(RouteApp._trackingReturnTab, 'overview', 'Switching between tracking and bagrutPrep must NOT overwrite _trackingReturnTab');
    RouteApp.showTab('bagrutPrep');
    assert.strictEqual(RouteApp._trackingReturnTab, 'overview');

    // Ensure bagrutPrep renders with a populated subject (math has enrolled students in base fixture) and verify "רמזור שכבתי" micro-copy on BOTH sort header and traffic circle button
    RouteApp.state.tracking.prepSubject = 'core:math';
    TrackingView.render(RouteApp);
    const prepTopHtml = renderedHost.innerHTML;
    assert.ok(prepTopHtml.includes('<h2>מיפוי מקצוע לבגרות</h2>'), 'bagrutPrep topbar must display title "מיפוי מקצוע לבגרות"');
    assert.ok(!prepTopHtml.includes('data-tracking-view-mode') && !prepTopHtml.includes('tracking-viewmode-switch'), 'bagrutPrep topbar must NOT render dual-mode toggle');
    assert.ok(prepTopHtml.includes('aria-label="מיון לפי רמזור שכבתי"') && prepTopHtml.includes('title="מיון לפי רמזור שכבתי"'), 'bagrutPrep light column sort must label "מיון לפי רמזור שכבתי"');
    const prepCircleBtn = prepTopHtml.match(/<button[^>]*data-tracking-status-cycle[^>]*>/);
    assert.ok(prepCircleBtn && prepCircleBtn[0].includes('aria-label="') && prepCircleBtn[0].includes('רמזור שכבתי') && prepCircleBtn[0].includes('title="'), 'bagrutPrep traffic circle button must explicitly mention "רמזור שכבתי" in aria-label and title');

    // Back from bagrutPrep returns cleanly to 'overview', exits workspace and fullscreen
    TrackingView.exitWorkspace(RouteApp);
    assert.strictEqual(RouteApp.state.tab, 'overview', 'Back button from bagrutPrep must return to overview');
    assert.strictEqual(bodyCls34.has('tracking-workspace'), false, 'Leaving bagrutPrep must deactivate body.tracking-workspace');
    assert.strictEqual(exitFs34, 2, 'Leaving bagrutPrep must exit fullscreen');
  } finally {
    context.document.body = origDocBody34;
    context.document.documentElement = origDocEl34;
    context.document.getElementById = origGetById34;
    context.document.exitFullscreen = origExitFs34;
    context.document.fullscreenEnabled = origFsEnabled34;
    delete context.document.fullscreenElement;
    context.document.fullscreenElement = origFsEl34;
  }
}

// 35. Prominent active-filter visual state (.has-active-filters + CSS ring/checkmark/dimming/dark neutral) & compact 2-row prep card layout
{
  const fApp = {
    state: {
      tab: 'tracking',
      filters: { grade: 'יב', cls: 'all', track: 'all', q: '' },
      tracking: {
        viewMode: 'grade', mode: 'current', prepSubject: 'core:math', prepLevel: 'all', prepGroupId: 'all',
        prepShowCurrent: true, prepCurrentExpanded: false, prepFilter: 'all', prepFilters: [],
        currentExpanded: [], showSparseCurrent: false, hiddenCols: [], colWidths: {},
        status: 'all', statusFilters: [], tag: '', query: '', sort: 'class', sortDir: 'asc',
        sheet: true, sheetMode: 'current', bagrutExpanded: [], columnOrder: [], focusSubject: ''
      }
    },
    toast: () => {}
  };
  // Grade mode: no active filter -> NO .has-active-filters
  TrackingView.render(fApp);
  assert.ok(!renderedHost.innerHTML.includes('has-active-filters'), 'Grade filter container must NOT have .has-active-filters when no filter is selected');
  // Activate red status filter -> .has-active-filters appears
  TrackingView.toggleStatusFilter(fApp, 'red');
  TrackingView.render(fApp);
  assert.ok(renderedHost.innerHTML.includes('tracking-filters has-active-filters') && renderedHost.innerHTML.includes('tracking-toolbar-filters has-active-filters'), 'Grade filter container must add .has-active-filters when a status filter is active');
  TrackingView.toggleStatusFilter(fApp, 'red');

  // Prep mode: no active filter -> NO .has-active-filters; compact 2-row structure inside .tracking-prep-card
  fApp.state.tab = 'bagrutPrep';
  fApp.state.tracking.viewMode = 'subjectPrep';
  fApp.state.tracking.mode = 'prep';
  TrackingView.render(fApp);
  const pHtml0 = renderedHost.innerHTML;
  assert.ok(!pHtml0.includes('has-active-filters'), 'Prep filter container must NOT have .has-active-filters when no prep filter is selected');
  assert.ok(!pHtml0.includes('עמדת עבודה למקצוע'), 'Prep card must omit removed kicker "עמדת עבודה למקצוע"');
  assert.ok(!pHtml0.includes('בחירת קבוצת לימוד'), 'Prep card must omit removed static label "בחירת קבוצת לימוד"');
  assert.ok(!pHtml0.includes('tracking-toolbar-prep'), 'Prep mode must NOT render a separate third toolbar row');
  const row1Match = pHtml0.match(/<div class="tracking-context-bar tracking-prep-context">([\s\S]*?)<div class="tracking-prep-focus-bar"/);
  const row2Match = pHtml0.match(/<div class="tracking-prep-focus-bar"[^>]*>([\s\S]*?)<\/section>/);
  assert.ok(row1Match && row1Match[1].includes('data-tracking-prep-current') && row1Match[1].includes('data-tracking-prep-copy'), 'Row 1 of prep card must hold subject tabs alongside שלב שוטף and העתק רשימת חיזוק');
  assert.ok(row2Match && row2Match[1].includes('data-tracking-prep-group-select') && row2Match[1].includes('tracking-prep-filters') && row2Match[1].includes('data-tracking-prep-filter="low"'), 'Row 2 of prep card must hold levels/group picker alongside the 5 filter buttons');

  // Activate a prep filter -> .tracking-prep-filters gets .has-active-filters
  TrackingView.togglePrepFilter(fApp, 'low');
  TrackingView.render(fApp);
  assert.ok(renderedHost.innerHTML.includes('tracking-prep-filters has-active-filters'), 'Prep filter container must add .has-active-filters when a prep filter is active');

  // CSS rules verification for prominent active filter highlight
  assert.ok(
    styleCss.includes("content:'✓ '; font-weight:800;") &&
    styleCss.includes('box-shadow:0 0 0 2px #ffffff, 0 0 0 4px #0f172a;') &&
    styleCss.includes('opacity:0.4; filter:saturate(0.35);') &&
    styleCss.includes('opacity:0.85; filter:saturate(0.8);') &&
    styleCss.includes('background:#1e293b; color:#ffffff; border-color:#0f172a;'),
    'style.css must define ✓ prefix, double #0f172a ring, 0.4 dimming with 0.85 hover, and #1e293b dark active state for neutral filters'
  );
}

// 36. Fixed viewport table height in workspace (incl. 0 results & notes-only tab + sticky empty msg), zero-shift filter counter placement, fullscreen locked to entry only, and no reduced-motion gate on tracking-workspace
{
  // (a) fitViewport() sets fixed height === maxHeight in body.tracking-workspace for ALL modes (including 0 results & notes-only tab without .tracking-sheet-open)
  const origDocBody36 = context.document.body;
  const origQS36 = context.document.querySelector;
  const origGetById36 = context.document.getElementById;
  const origInnerH36 = context.innerHeight;
  const cls36 = new Set(['tracking-workspace']);
  const props36 = new Map();
  const fakeScroll36 = {
    getClientRects: () => [{ height: 200 }],
    getBoundingClientRect: () => ({ top: 120 }),
    style: {
      height: '',
      maxHeight: '',
      getPropertyValue: k => props36.get(k) || '',
      setProperty: (k, v) => props36.set(k, v)
    }
  };
  const queriedSelectors36 = [];
  context.document.body = { classList: { contains: c => cls36.has(c), add: c => cls36.add(c), remove: c => cls36.delete(c) } };
  context.document.querySelector = sel => {
    queriedSelectors36.push(sel);
    if (sel === '#trackingRoot .tracking-scroll' || sel === '#trackingRoot .tracking-sheet-open') return fakeScroll36;
    return null;
  };
  context.document.getElementById = id => (id === 'mainContent' ? null : origGetById36(id));
  context.innerHeight = 900;
  try {
    TrackingView.fitViewport();
    assert.strictEqual(queriedSelectors36[0], '#trackingRoot .tracking-scroll', 'In tracking-workspace, fitViewport must target .tracking-scroll (covers all tabs incl. הערות מעקב)');
    assert.strictEqual(fakeScroll36.style.height, '764px', 'fitViewport in tracking-workspace must set explicit fixed height (900 - 120 - 16 = 764px)');
    assert.strictEqual(fakeScroll36.style.maxHeight, '764px', 'fitViewport in tracking-workspace must set maxHeight equal to fixed height');
    assert.strictEqual(props36.get('--tracking-available-height'), '764px');

    // Verify fitViewport neutralizes transform: translateY(6px) on #trackingRoot during tracking-workspace-prep so height stays identical!
    const fakePanel36 = { getBoundingClientRect: () => ({ top: 8 }) };
    const fakeRoot36 = { parentElement: fakePanel36, getBoundingClientRect: () => ({ top: 14 }) }; // shifted +6px by translateY(6px)
    fakeScroll36.getBoundingClientRect = () => ({ top: 126 }); // also shifted +6px (120 + 6)
    context.document.getElementById = id => (id === 'trackingRoot' ? fakeRoot36 : id === 'mainContent' ? null : origGetById36(id));
    TrackingView.fitViewport();
    assert.strictEqual(fakeScroll36.style.height, '764px', 'fitViewport must neutralize translateY(6px) on #trackingRoot so table height never jumps during entrance');
    fakeScroll36.getBoundingClientRect = () => ({ top: 120 });
    context.document.getElementById = id => (id === 'mainContent' ? null : origGetById36(id));

    // Outside tracking-workspace (like tests/tracking.html), fitViewport must NOT set fixed inline height
    cls36.delete('tracking-workspace');
    TrackingView.fitViewport();
    assert.strictEqual(fakeScroll36.style.height, '', 'Outside tracking-workspace, inline height must remain unset for tests/tracking.html compatibility');
  } finally {
    context.document.body = origDocBody36;
    context.document.querySelector = origQS36;
    context.document.getElementById = origGetById36;
    context.innerHeight = origInnerH36;
  }

  // (b) Sticky empty message in 0-result state + counter DOM order (prep: BEFORE pills; grade: AFTER pills)
  const zApp = {
    state: {
      tab: 'tracking',
      filters: { grade: 'יב', cls: 'all', track: 'all', q: '' },
      tracking: {
        viewMode: 'grade', mode: 'current', prepSubject: 'core:math', prepLevel: 'all', prepGroupId: 'all',
        prepShowCurrent: true, prepCurrentExpanded: false, prepFilter: 'all', prepFilters: [],
        currentExpanded: [], showSparseCurrent: false, hiddenCols: [], colWidths: {},
        status: 'all', statusFilters: ['orange'], tag: '', query: '', sort: 'class', sortDir: 'asc',
        sheet: true, sheetMode: 'current', bagrutExpanded: [], columnOrder: [], focusSubject: ''
      }
    },
    toast: () => {}
  };
  // Ensure 0 orange students in grade יב -> renders sticky empty row, and counter is AFTER filter pills
  Store.sortedTrainees().forEach(t => { if (Tracking.get(t.tz).status === 'orange') Tracking.setStatus(t.tz, null); });
  TrackingView.render(zApp);
  const gZeroHtml = renderedHost.innerHTML;
  assert.ok(gZeroHtml.includes('class="tracking-empty-row"') && gZeroHtml.includes('<span class="tracking-empty-msg">אין חניכים בסינון הנוכחי.</span>'), 'Grade mode 0-results must wrap empty message in sticky .tracking-empty-msg');
  const gFilterIdx = gZeroHtml.indexOf('data-tracking-filter="none"');
  const gCountIdx = gZeroHtml.indexOf('class="tracking-filter-count"');
  assert.ok(gFilterIdx > 0 && gCountIdx > gFilterIdx, 'Grade mode counter must render AFTER filter pills in DOM (to their left in RTL)');

  // Prep mode: counter BEFORE filter pills in DOM (to their right in RTL) + sticky empty message when 0 results
  zApp.state.tab = 'bagrutPrep';
  zApp.state.tracking.viewMode = 'subjectPrep';
  zApp.state.tracking.mode = 'prep';
  zApp.state.tracking.prepFilters = ['mid']; // 0 students in mid (60-69)
  TrackingView.render(zApp);
  const pZeroHtml = renderedHost.innerHTML;
  assert.ok(pZeroHtml.includes('class="tracking-empty-row"') && pZeroHtml.includes('<span class="tracking-empty-msg">אין חניכים בסינון הנוכחי.</span>'), 'Prep mode 0-results must wrap empty message in sticky .tracking-empty-msg');
  const pCountIdx = pZeroHtml.indexOf('class="tracking-filter-count"');
  const pFirstFilterIdx = pZeroHtml.indexOf('data-tracking-prep-filter="low"');
  assert.ok(pCountIdx > 0 && pFirstFilterIdx > pCountIdx, 'Prep mode counter must render BEFORE filter pills in DOM (to their right in RTL)');

  // (c) Fullscreen locked to first entry only: filter toggle, sub-tab switch, and re-renders never re-call requestFullscreen()
  let fsReCalls = 0;
  const origDocEl36 = context.document.documentElement;
  const origBody36b = context.document.body;
  const origGetById36b = context.document.getElementById;
  const cls36b = new Set();
  context.document.body = { classList: { contains: c => cls36b.has(c), add: (...cs) => cs.forEach(c => cls36b.add(c)), remove: (...cs) => cs.forEach(c => cls36b.delete(c)) } };
  context.document.documentElement = { requestFullscreen: () => { fsReCalls++; return Promise.resolve(); } };
  context.document.getElementById = id => (id === 'sidebar' ? { id: 'sidebar' } : id === 'trackingRoot' ? renderedHost : null);
  try {
    TrackingView.syncWorkspaceMode(zApp, true);
    assert.strictEqual(fsReCalls, 1, 'First entry into workspace must call requestFullscreen once');
    // Simulate user pressing Esc (fullscreenElement is null, still in workspace)
    TrackingView.togglePrepFilter(zApp, 'low');
    TrackingView.render(zApp);
    zApp.state.tracking.viewMode = 'grade';
    zApp.state.tracking.mode = 'current';
    TrackingView.setSheetMode(zApp, 'bagrut');
    TrackingView.setSheetMode(zApp, 'none');
    TrackingView.syncWorkspaceMode(zApp, true); // switching between tracking tabs while already active
    assert.strictEqual(fsReCalls, 1, 'Filtering, sub-tab switching, and re-rendering inside workspace must NEVER re-call requestFullscreen()');
  } finally {
    context.document.documentElement = origDocEl36;
    context.document.body = origBody36b;
    context.document.getElementById = origGetById36b;
  }

  // (d) CSS must NOT have a prefers-reduced-motion rule disabling tracking-workspace-entering / tracking-workspace-leaving, and must style calm #f1f5f9 workspace scroll backdrop + white sheet shadow + sticky empty msg + balanced active padding
  const wsCssSlice = styleCss.slice(styleCss.indexOf('body.tracking-workspace #sidebar'), styleCss.indexOf('/* Manual staff tracking'));
  assert.ok(!wsCssSlice.includes('prefers-reduced-motion'), 'tracking-workspace CSS must NOT be disabled by prefers-reduced-motion (mirrors groupDesk)');
  assert.ok(
    wsCssSlice.includes('background:#f1f5f9;') &&
    wsCssSlice.includes('box-shadow:0 2px 6px rgba(15, 23, 42, 0.05);') &&
    wsCssSlice.includes('.tracking-table:has(.tracking-empty-row)') &&
    styleCss.includes('.tracking-table tbody tr:not(.tracking-empty-row) > td { background:#ffffff; }') &&
    styleCss.includes('height:var(--tracking-available-height') &&
    styleCss.includes('min-height:280px;') &&
    styleCss.includes('.tracking-empty-msg { position:sticky; right:24px; display:inline-block; padding:32px 16px;') &&
    styleCss.includes('padding-inline:.42rem;'),
    'style.css must define calm #f1f5f9 workspace scroll backdrop, white sheet table shadow, sticky RTL empty message, and balanced active filter padding'
  );
}

// 37. Current-grade sorting in Bagrut subjectPrep: no-grade + missed exams ranked via -missedCount, no-data always last
{
  const { getCurrentGradeSortKey, compareCurrentGradeRows } = TrackingView;
  assert.strictEqual(typeof getCurrentGradeSortKey, 'function', 'TrackingView.getCurrentGradeSortKey must be exposed');
  assert.strictEqual(typeof compareCurrentGradeRows, 'function', 'TrackingView.compareCurrentGradeRows must be exposed');

  assert.strictEqual(getCurrentGradeSortKey(null, 3), -3);
  assert.strictEqual(getCurrentGradeSortKey(null, 1), -1);
  assert.strictEqual(getCurrentGradeSortKey(0, 0), 0);
  assert.strictEqual(getCurrentGradeSortKey(55, 0), 55);
  assert.strictEqual(getCurrentGradeSortKey(90, 2), 90);
  assert.strictEqual(getCurrentGradeSortKey(null, 0), null);
  assert.strictEqual(getCurrentGradeSortKey(undefined, 0), null);

  const sampleRows = [
    { id: 'grade55', grade: 55, missedCount: 0 },
    { id: 'noData', grade: null, missedCount: 0 },
    { id: 'missed1', grade: null, missedCount: 1 },
    { id: 'grade90', grade: 90, missedCount: 0 },
    { id: 'missed3', grade: null, missedCount: 3 },
    { id: 'grade0', grade: 0, missedCount: 0 }
  ];
  const ascSorted = sampleRows.slice().sort((a, b) => compareCurrentGradeRows(a, b, 'asc'));
  assert.deepStrictEqual(
    ascSorted.map(r => r.id),
    ['missed3', 'missed1', 'grade0', 'grade55', 'grade90', 'noData'],
    'Ascending sort: 3 missed -> 1 missed -> 0 -> 55 -> 90 -> no data last'
  );

  const descSorted = sampleRows.slice().sort((a, b) => compareCurrentGradeRows(a, b, 'desc'));
  assert.deepStrictEqual(
    descSorted.map(r => r.id),
    ['grade90', 'grade55', 'grade0', 'missed1', 'missed3', 'noData'],
    'Descending sort: 90 -> 55 -> 0 -> 1 missed -> 3 missed -> no data last'
  );

  // Raw grade null must never be mutated to 0
  sampleRows.forEach(r => {
    if (r.id === 'noData' || r.id === 'missed1' || r.id === 'missed3') {
      assert.strictEqual(r.grade, null, `Raw grade for ${r.id} must remain null`);
    }
  });

  // End-to-end integration through TrackingView.buildSubjectPrepModel + render
  const origRaw37 = Store.raw;
  const origSadin37 = context.SadinView;
  const origSignal37 = context.SignalEngine;
  try {
    const t37 = [
      { tz: '370000001', firstName: 'חניך', lastName: 'תשעים', grade: 'יב', homeroom: 'יב1', className: '', track: 'רגילה' },
      { tz: '370000002', firstName: 'חניך', lastName: 'חמישים וחמש', grade: 'יב', homeroom: 'יב1', className: '', track: 'רגילה' },
      { tz: '370000003', firstName: 'חניך', lastName: 'אפס', grade: 'יב', homeroom: 'יב1', className: '', track: 'רגילה' },
      { tz: '370000004', firstName: 'חניך', lastName: 'החמצה אחת', grade: 'יב', homeroom: 'יב1', className: '', track: 'רגילה' },
      { tz: '370000005', firstName: 'חניך', lastName: 'שלוש החמצות', grade: 'יב', homeroom: 'יב1', className: '', track: 'רגילה' },
      { tz: '370000006', firstName: 'חניך', lastName: 'ללא נתונים', grade: 'יב', homeroom: 'יב1', className: '', track: 'רגילה' }
    ];
    const g37 = t37.map(t => ({
      tz: t.tz, gradeKey: 'יב', classKey: 'יב1', groupId: '3701',
      groupName: 'היסטוריה יב1 מורה בדיקה [3701]', subject: 'היסטוריה', teacher: 'מורה בדיקה', isTeacher: false, inFile: true
    }));
    Store.raw = { roster: t37, groups: g37, grades: [], bagrut: [] };
    Store.rebuild();

    const specByTz = {
      '370000001': { avg: 90, missed: 0 },
      '370000002': { avg: 55, missed: 0 },
      '370000003': { avg: 0, missed: 0 },
      '370000004': { avg: null, missed: 1 },
      '370000005': { avg: null, missed: 3 },
      '370000006': { avg: null, missed: 0 }
    };
    context.SignalEngine = undefined;
    context.SadinView = {
      trackingRows: list => list.map(t => {
        const sp = specByTz[t.tz] || { avg: null, missed: 0 };
        const missedMap = new Map();
        for (let i = 1; i <= sp.missed; i++) missedMap.set(`m${i}`, { event: `מבחן ${i}` });
        const subj = { name: 'היסטוריה', avg: sp.avg, events: [], entries: [], missed: missedMap };
        return { t, overall: sp.avg, failing: 0, subjects: new Map([['היסטוריה', subj]]) };
      }),
      overallCell: () => ({ html: '—', title: '' }),
      subjectCell: subj => {
        if (!subj) return '—';
        const m = subj.missed ? subj.missed.size : 0;
        if (subj.avg == null && m > 0) return `<span class="sadin-score sadin-score-none">ללא ציון</span><span class="miss-grade">${m === 1 ? '1 הוחמץ' : `${m} הוחמצו`}</span>`;
        return subj.avg != null ? `<span class="sadin-score">${Math.round(subj.avg)}</span>` : '—';
      }
    };

    const mkApp37 = sortDir => ({
      state: {
        tab: 'bagrutPrep',
        filters: { grade: 'יב', cls: 'all', track: 'all', q: '' },
        tracking: {
          viewMode: 'subjectPrep', prepSubject: 'core:history', prepGroupId: 'all', prepShowCurrent: true,
          prepFilters: [], prepFilter: 'all', status: 'all', tag: '', query: '',
          sort: 'prepCurrent', sortDir, sheet: true, sheetMode: 'current',
          bagrutLens: 'core', bagrutLevel: 'all', bagrutMajor: '', bagrutExpanded: [], columnOrder: [], focusSubject: ''
        }
      },
      toast: () => {}
    });

    const ascModel37 = TrackingView.model(mkApp37('asc'));
    assert.deepStrictEqual(
      Array.from(ascModel37.prep.visibleStudents.map(t => t.tz)),
      ['370000005', '370000004', '370000003', '370000002', '370000001', '370000006'],
      'subjectPrep prepCurrent asc must order 3 missed -> 1 missed -> 0 -> 55 -> 90 -> no data last'
    );
    assert.strictEqual(ascModel37.prep.subjByTz.get('370000005').avg, null, 'Raw subj.avg for missed-only student must remain null');
    assert.strictEqual(ascModel37.prep.subjByTz.get('370000006').avg, null, 'Raw subj.avg for no-data student must remain null');

    const descApp37 = mkApp37('desc');
    const descModel37 = TrackingView.model(descApp37);
    assert.deepStrictEqual(
      Array.from(descModel37.prep.visibleStudents.map(t => t.tz)),
      ['370000001', '370000002', '370000003', '370000004', '370000005', '370000006'],
      'subjectPrep prepCurrent desc must order 90 -> 55 -> 0 -> 1 missed -> 3 missed -> no data last'
    );

    TrackingView.render(descApp37);
    const html37 = renderedHost.innerHTML;
    assert.ok(html37.includes('title="אין ציון שוטף — 3 החמצות"'), 'No-grade cell with 3 missed exams must have concise tooltip');
    assert.ok(html37.includes('title="אין ציון שוטף — החמצה אחת"'), 'No-grade cell with 1 missed exam must have concise tooltip');
  } finally {
    context.SignalEngine = origSignal37;
    context.SadinView = origSadin37;
    Store.raw = origRaw37;
    Store.rebuild();
  }
}

console.log('tracking-bagrut.test.cjs: all assertions passed');
