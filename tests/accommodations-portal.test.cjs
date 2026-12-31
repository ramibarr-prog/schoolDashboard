'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Engine = require('../js/accommodationsEngine.js');

// 1. Official 5 categories lock & strict normGrade
assert.deepStrictEqual(
  Engine.OFFICIAL_CATEGORIES,
  ['רבי מלל', 'דלי מלל', 'אנגלית', 'מתמטיקה', 'עברית'],
  'Must lock to the exact 5 official Ministry of Education categories'
);
assert.strictEqual(Engine.EXCEL_COLUMNS.length, 13, 'Must have exactly 13 fixed Excel columns');

assert.strictEqual(Engine.normGrade('10'), 'י');
assert.strictEqual(Engine.normGrade('11'), 'יא');
assert.strictEqual(Engine.normGrade('12'), 'יב');
assert.strictEqual(Engine.normGrade('יא-1'), 'יא');
assert.strictEqual(Engine.normGrade('שכבת י"ב'), 'יב');
assert.strictEqual(Engine.normGrade('חנמ'), '', 'Unknown grade string must normalize to empty string');
assert.strictEqual(Engine.normGrade('ז'), '', 'Junior grade ז must normalize to empty string');

// 2. Category matching tests (including spoken language under English & Hebrew phrasing)
{
  const allSubj = Engine.normalizeAccommodation({
    type: 'תוספת זמן (25%)',
    subjects: 'כל המקצועות',
    source: 'אבחון פסיכודידקטי'
  });
  for (const cat of Engine.OFFICIAL_CATEGORIES) {
    assert.strictEqual(Engine.matchesCategory(allSubj, cat), true);
  }

  const ravMelal = Engine.normalizeAccommodation({
    type: 'הקראת / השמעת שאלון',
    subjects: 'רבי מלל',
    source: 'ועדת התאמות'
  });
  assert.strictEqual(Engine.matchesCategory(ravMelal, 'רבי מלל'), true);
  assert.strictEqual(Engine.matchesCategory(ravMelal, 'דלי מלל'), false);
  assert.strictEqual(Engine.matchesCategory(ravMelal, 'מתמטיקה'), false);

  const dalMelal = Engine.normalizeAccommodation({
    type: 'דף נוסחאות מורחב',
    subjects: 'דלי מלל',
    source: 'מל"ל'
  });
  assert.strictEqual(Engine.matchesCategory(dalMelal, 'דלי מלל'), true);
  assert.strictEqual(Engine.matchesCategory(dalMelal, 'רבי מלל'), false);

  const spokenEng = Engine.normalizeAccommodation({
    type: 'בוחן אנושי לשאלון בשפה דבורה',
    subjects: '016481',
    source: 'משרד החינוך'
  });
  assert.strictEqual(spokenEng.category, 'בוחן אנושי / ליווי');
  assert.strictEqual(Engine.matchesCategory(spokenEng, 'אנגלית'), true);
  assert.deepStrictEqual(spokenEng.subjects, ['016481']);

  const heb = Engine.normalizeAccommodation({
    type: 'התעלמות משגיאות כתיב',
    subjects: 'עברית: הבעה, הבנה ולשון',
    source: 'חנ"מ'
  });
  assert.deepStrictEqual(heb.subjects, ['עברית: הבעה, הבנה ולשון']);
  assert.strictEqual(Engine.matchesCategory(heb, 'עברית'), true);
  assert.strictEqual(Engine.matchesCategory(heb, 'מתמטיקה'), false);
}

// 3. Roster (including unknown grade strings like "חנמ" / "ז"), Mashov groups, overrides, and privacy
const rosterRows = [
  { tz: '012345678', name: 'נועם כהן', grade: 'יא', homeroom: 'יא-1', className: 'זיקית', score: 92, bagrut: 'זכאי', ramzor: 'ירוק', note: 'הערה פרטית' },
  { tz: '234567890', name: 'דנה לוי', grade: 'יא', homeroom: 'יא-2', className: 'קואלה', grades: [88], email: 'd@example.com' },
  { tz: '345678901', name: 'אביגיל בר', grade: 'יא', homeroom: 'יא-1', className: 'זיקית', reason: 'סיבה סודית' },
  // Grade י student + Grade יב student in a multi-grade group whose Mashov header says י"ב
  { tz: '666666666', name: 'תמר גל', grade: '10', homeroom: 'י-1', className: 'למור' },
  { tz: '777777777', name: 'עידו רם', grade: '12', homeroom: 'יב-1', className: 'נמרה' },
  // Student with ZERO accommodations in an active group
  { tz: '888888888', name: 'מאיה שלם', grade: 'י', homeroom: 'י-2', className: 'דביבון' },
  // Unknown grade strings ("חנמ" / "ז") must NOT trip hasForbiddenFields or throw
  { tz: '111222333', name: 'אורי חריג', grade: 'חנמ', homeroom: 'חנמ-1', className: 'מרחב' },
  { tz: '111222444', name: 'גיא צעיר', grade: 'ז', homeroom: 'ז-1', className: 'ז1' },
  { tz: '444444444', name: 'יוסי ישראלי', grade: 'י', homeroom: 'י-1', className: 'למור' },
  { tz: '555555555', name: 'יוסי ישראלי', grade: 'י', homeroom: 'י-2', className: 'דביבון' }
];

const groupRows = [
  { groupId: '2094', rawGroupName: 'אזרחות יא1-יא2', subject: 'אזרחות', teacher: 'רונית מזרחי', grade: 'יא', tz: '012345678' },
  { groupId: '2095', rawGroupName: 'אזרחות יא3-יא6', subject: 'אזרחות', teacher: 'עומר שחר', grade: 'יא', tz: '345678901' },
  { groupId: '6', rawGroupName: 'רובוטיקה י3-י6 [6]', subject: 'רובוטיקה', teacher: 'אבי גל', grade: 'יא', tz: '234567890' },
  { groupId: '3010', rawGroupName: 'אנגלית 5 יח"ל יא1-יא2', subject: 'אנגלית', teacher: 'שרה כץ', grade: 'יא', tz: '345678901' },
  // Multi-grade group (Mashov header says יב, actual members are from י and יב)
  { groupId: '9', rawGroupName: 'אזרחות יב1-יב3 [9]', subject: 'אזרחות', teacher: 'רמי בר', grade: 'יב', tz: '666666666' },
  { groupId: '9', rawGroupName: 'אזרחות יב1-יב3 [9]', subject: 'אזרחות', teacher: 'רמי בר', grade: 'יב', tz: '777777777' },
  // Active group in grade י with 0 accommodations
  { groupId: '24', rawGroupName: 'אזרחות י2-י5 [24]', subject: 'אזרחות', teacher: 'רמי בר', grade: 'י', tz: '888888888' },
  // Group with unknown grade string
  { groupId: '99', rawGroupName: 'אזרחות חנמ', subject: 'אזרחות', teacher: 'טל רן', grade: 'חנמ', tz: '111222333' }
];

const accommodationRows = [
  { id: '12345678', name: 'נועם כהן', accommodation: 'בחינה בעל פה', subjects: 'רבי מלל', source: 'חינוך מיוחד' },
  { id: '12345678', name: 'נועם כהן', accommodation: 'הקראת שאלון ע"י גורם אנושי (עד 20% מחנ"מ)', subjects: 'כל המקצועות', source: 'חנ"מ' },
  { id: '', name: 'דנה לוי', accommodation: 'בחינה בעל פה', subjects: 'רבי מלל', source: 'אבחון דידקטי' },
  { id: '12345678', name: 'נועם כהן', accommodation: 'תוספת זמן של 25%', subjects: 'כל המקצועות', source: 'אבחון' },
  { id: '345678901', name: 'אביגיל בר', accommodation: 'תוספת זמן של 25%', subjects: 'כל המקצועות', source: 'אבחון' },
  { id: '666666666', name: 'תמר גל', accommodation: 'תוספת זמן של 25%', subjects: 'כל המקצועות', source: 'אבחון' },
  { id: '', name: 'יוסי ישראלי', accommodation: 'הגדלת שאלון הבחינה', subjects: 'כל המקצועות', source: 'רפואי' },
  { id: '999999999', name: 'תלמיד חדש', accommodation: 'הקלדה ב-iTest', subjects: 'כל המקצועות', source: 'אבחון' }
];

const snapshotDefault = Engine.buildSnapshot({
  rosterRows,
  groupRows,
  accommodationRows,
  updatedAt: 1700000000000
});

// Zero forbidden fields — even with unknown grades ("חנמ", "ז") and NO special-case `grades` bypass!
assert.deepStrictEqual(Engine.hasForbiddenFields(snapshotDefault), []);

// Privacy: `source` & `tags` MUST be stripped from final snapshot (after oral split), and `hasForbiddenFields` MUST reject `source`
for (const s of snapshotDefault.students) {
  for (const a of s.accommodations || []) {
    assert.strictEqual(a.source, undefined, 'Snapshot accommodation must NEVER include source');
    assert.strictEqual(a.tags, undefined, 'Snapshot accommodation must NEVER include tags');
  }
}
assert.ok(
  Engine.hasForbiddenFields({ students: [{ id: '1', accommodations: [{ type: 'תוספת זמן', source: 'אבחון פסיכודידקטי' }] }] }).length > 0,
  'hasForbiddenFields must flag any presence of source'
);

// Lean schema check: students store `groupIds` (strings only), NEVER duplicated `groups` objects
for (const s of snapshotDefault.students) {
  assert.ok(Array.isArray(s.groupIds), 'Every student must have lean groupIds array');
  assert.strictEqual(s.groups, undefined, 'Students must NOT duplicate full group objects');
  for (const gid of s.groupIds) assert.strictEqual(typeof gid, 'string');
}
// Groups use `gradeKeys`, never `grades`, and no redundant name/displayName/label fields
for (const g of snapshotDefault.groups) {
  assert.ok(Array.isArray(g.gradeKeys), 'Every group must use gradeKeys');
  assert.strictEqual(g.grades, undefined, 'Group must NOT contain forbidden `grades` field');
  assert.strictEqual(g.label, undefined, 'Group must not bloat snapshot with redundant label');
  assert.strictEqual(g.displayName, undefined, 'Group must not bloat snapshot with redundant displayName');
}

// 4. Excel 13-column matrix assertions (without extra column)
const matrixDefault = Engine.buildExcelMatrix(snapshotDefault, { grade: 'יא', category: 'רבי מלל' });
assert.strictEqual(matrixDefault.columns.length, 13, 'Should have exactly 13 columns when no unmapped accommodations exist');
assert.strictEqual(matrixDefault.hasExtraColumn, false);
assert.strictEqual(matrixDefault.eligibleStudentsCount, 3, 'Noam, Dana, Avigail are eligible in יא / רבי מלל');
assert.strictEqual(matrixDefault.totalAllocationsCount, 5);
assert.deepStrictEqual(matrixDefault.columns[0].cells.map(c => c.student.name), ['אביגיל בר', 'נועם כהן']);
assert.deepStrictEqual(matrixDefault.columns[2].cells.map(c => c.student.name), ['נועם כהן']);
assert.deepStrictEqual(matrixDefault.columns[4].cells.map(c => c.student.name), ['נועם כהן']);
assert.deepStrictEqual(matrixDefault.columns[5].cells.map(c => c.student.name), ['דנה לוי']);

// 5. Extra column 14 ("התאמות נוספות") appears ONLY when unmapped accommodation exists
const snapshotWithExtra = Engine.buildSnapshot({
  rosterRows,
  groupRows,
  accommodationRows: [
    ...accommodationRows,
    { id: '345678901', name: 'אביגיל בר', accommodation: 'שימוש במחשבון גרפי חריג', subjects: 'כל המקצועות', source: 'אישור מיוחד' }
  ]
});
const matrixExtra = Engine.buildExcelMatrix(snapshotWithExtra, { grade: 'יא', category: 'רבי מלל' });
assert.strictEqual(matrixExtra.columns.length, 14);
assert.strictEqual(matrixExtra.hasExtraColumn, true);
assert.strictEqual(matrixExtra.columns[13].title, 'התאמות נוספות');

// 6. Animal-name translation, descriptor, multi-grade groups, 0-accommodation groups, and groupIds filtering
const ravGroupsBefore = Engine.groupsForCategory(snapshotDefault, { grade: 'יא', category: 'רבי מלל' });
assert.ok(ravGroupsBefore.some(g => g.subject === 'רובוטיקה'));
const civicsGrp1 = ravGroupsBefore.find(g => g.id === '2094');
assert.ok(civicsGrp1);
assert.strictEqual(civicsGrp1.composition, 'זיקית (1)');
assert.strictEqual(Engine.formatGroupLabel(civicsGrp1, { omitSubject: true }), 'רונית מזרחי · זיקית (1)');
const engGrp = snapshotDefault.groups.find(g => g.id === '3010');
assert.strictEqual(engGrp.descriptor, '5 יח"ל', 'Descriptor keeps 5 יח"ל while stripping raw class codes');
assert.strictEqual(Engine.formatGroupLabel(engGrp, { omitSubject: true }), 'שרה כץ · 5 יח"ל · זיקית (1)');
const roboticsGrp = ravGroupsBefore.find(g => g.id === '6');
assert.ok(!Engine.formatGroupLabel(roboticsGrp, { omitSubject: true }).includes('[6]'));
assert.ok(!Engine.formatGroupLabel(roboticsGrp, { omitSubject: true }).includes('י3-י6'));

// Multi-grade group (header יב, actual members from י and יב) appears in grade י AND grade יב
const yodCivicsGroups = Engine.groupsForSubject(snapshotDefault, { grade: 'י', category: 'רבי מלל', subject: 'אזרחות' });
assert.ok(yodCivicsGroups.some(g => g.id === '9'), 'Multi-grade group 9 must appear under grade י');
assert.ok(yodCivicsGroups.some(g => g.id === '24'), 'Group 24 with 0 accommodations must still appear');
const multiGrp = yodCivicsGroups.find(g => g.id === '9');
assert.deepStrictEqual(multiGrp.gradeKeys, ['י', 'יב']);
assert.strictEqual(Engine.formatGroupLabel(multiGrp, { omitSubject: true }), 'רמי בר · למור (1), נמרה (1)');
const yodBetCivicsGroups = Engine.groupsForSubject(snapshotDefault, { grade: 'יב', category: 'רבי מלל', subject: 'אזרחות' });
assert.ok(yodBetCivicsGroups.some(g => g.id === '9'), 'Multi-grade group 9 must also appear under grade יב');

// Filtering & groupByStudyGroup work fully with lean `groupIds` (including multi-select union)
const ravSubjects = Engine.subjectsForCategory(snapshotDefault, { grade: 'יא', category: 'רבי מלל' });
assert.deepStrictEqual(ravSubjects, ['אזרחות', 'רובוטיקה']);
const civicsAll = Engine.filterStudentsWithAccommodations(snapshotDefault, { grade: 'יא', category: 'רבי מלל', mashovSubject: 'אזרחות' });
assert.deepStrictEqual(civicsAll.map(r => r.student.name).sort(), ['אביגיל בר', 'נועם כהן']);
const civicsSingleGroup = Engine.filterStudentsWithAccommodations(snapshotDefault, { grade: 'יא', category: 'רבי מלל', mashovSubject: 'אזרחות', groupId: '2094' });
assert.deepStrictEqual(civicsSingleGroup.map(r => r.student.name), ['נועם כהן']);
const civicsMultiGroup = Engine.filterStudentsWithAccommodations(snapshotDefault, { grade: 'יא', category: 'רבי מלל', groupIds: ['2094', '2095'] });
assert.deepStrictEqual(civicsMultiGroup.map(r => r.student.name).sort(), ['אביגיל בר', 'נועם כהן'], 'Multi-select groupIds returns exact union of both groups without Dana (group 6)');
const matrixMultiGroup = Engine.buildExcelMatrix(snapshotDefault, { grade: 'יא', category: 'רבי מלל', groupIds: ['2094', '2095'] });
assert.strictEqual(matrixMultiGroup.eligibleStudentsCount, 2, 'buildExcelMatrix supports multi-select groupIds without duplicates');
assert.deepStrictEqual(matrixMultiGroup.columns[0].cells.map(c => c.student.name), ['אביגיל בר', 'נועם כהן']);

// Column reordering (`columnOrder`) preserves all 13 columns + 14th extra column in custom order
const customOrder = ['שאלון מותאם', 'הקלדה ב-iTest', 'תוספת זמן (25%)'];
const reordered13 = Engine.buildExcelMatrix(snapshotDefault, { grade: 'יא', category: 'רבי מלל', columnOrder: customOrder });
assert.strictEqual(reordered13.columns.length, 13, 'Custom columnOrder preserves all 13 fixed columns');
assert.deepStrictEqual(reordered13.columns.slice(0, 3).map(c => c.title), customOrder);
const reordered14 = Engine.buildExcelMatrix(snapshotWithExtra, { grade: 'יא', category: 'רבי מלל', columnOrder: ['התאמות נוספות', 'שאלון מותאם'] });
assert.strictEqual(reordered14.columns.length, 14, 'Custom columnOrder preserves 14th extra column');
assert.strictEqual(reordered14.columns[0].title, 'התאמות נוספות');
assert.strictEqual(reordered14.columns[1].title, 'שאלון מותאם');

// Subject catalog classification (core vs majors)
const catalogYodAlef = Engine.catalogSubjectsForGrade(snapshotDefault, 'יא');
assert.deepStrictEqual(catalogYodAlef.core.map(c => c.subject), ['אנגלית', 'אזרחות']);
assert.deepStrictEqual(catalogYodAlef.ravMelalMajors.map(c => c.subject), ['רובוטיקה']);

const byStudy = Engine.groupByStudyGroup(snapshotDefault, { grade: 'יא', category: 'רבי מלל' });
assert.ok(byStudy.groups.some(g => g.id === '2094' && g.students.length === 1), 'groupByStudyGroup resolves students via groupIds');

// Coordinator override immediately moves Mashov study group between categories
const snapshotOverridden = Engine.buildSnapshot({
  rosterRows,
  groupRows,
  accommodationRows,
  configuredClusters: { 'רובוטיקה': 'דלי מלל' }
});
assert.ok(!Engine.groupsForCategory(snapshotOverridden, { grade: 'יא', category: 'רבי מלל' }).some(g => g.subject === 'רובוטיקה'));
assert.ok(Engine.groupsForCategory(snapshotOverridden, { grade: 'יא', category: 'דלי מלל' }).some(g => g.subject === 'רובוטיקה'));

// 7. hydrateSnapshot() recovers animal-name composition & gradeKeys from older/partial snapshots
const legacySnapshot = {
  updatedAt: 1700000000000,
  students: [
    { id: '1', name: 'תמר גל', grade: 'י', homeroom: 'י1', homeroomLabel: 'למור', groups: [{ id: '9', subject: 'אזרחות' }], accommodations: [] },
    { id: '2', name: 'עידו רם', grade: 'יב', homeroom: 'יב1', homeroomLabel: 'נמרה', groupIds: ['9'], accommodations: [] }
  ],
  groups: [
    // Old snapshot missing `composition` and `gradeKeys` (only header grade יב)
    { id: '9', grade: 'יב', subject: 'אזרחות', teacher: 'רמי בר', name: 'אזרחות יב1-יב3' }
  ]
};
const hydrated = Engine.hydrateSnapshot(legacySnapshot);
const hydratedGrp = hydrated.groups.find(g => g.id === '9');
assert.strictEqual(hydratedGrp.composition, 'למור (1), נמרה (1)', 'hydrateSnapshot must rebuild animal-name composition from students');
assert.deepStrictEqual(hydratedGrp.gradeKeys, ['י', 'יב'], 'hydrateSnapshot must rebuild multi-grade gradeKeys from students');
assert.deepStrictEqual(hydratedGrp.gradeCounts, { 'י': 1, 'יב': 1 }, 'hydrateSnapshot must rebuild per-grade student counts from students');
assert.strictEqual(Engine.formatGroupLabel(hydratedGrp, { omitSubject: true }), 'רמי בר · למור (1), נמרה (1)');
assert.ok(Engine.groupsForCategory(hydrated, { grade: 'י', category: 'רבי מלל' }).some(g => g.id === '9'));

// 7b. partitionGroupsForGrade() separates real primary groups from stray cross-grade extra groups
{
  const gStray = { id: 'stray', grade: 'יא', gradeKeys: ['יא', 'יב'], gradeCounts: { 'יא': 30, 'יב': 1 }, studentCount: 31 };
  const gMixed = { id: 'mixed', grade: 'י', gradeKeys: ['י', 'יב'], gradeCounts: { 'י': 7, 'יב': 5 }, studentCount: 12 };
  const gSmall = { id: 'small', grade: 'י', gradeKeys: ['י'], gradeCounts: { 'י': 3 }, studentCount: 3 };

  const forYodBet = Engine.partitionGroupsForGrade([gStray, gMixed], 'יב');
  assert.deepStrictEqual(forYodBet.primary.map(g => g.id), ['mixed'], '7 י + 5 יב stays primary in יב');
  assert.deepStrictEqual(forYodBet.extra.map(g => g.id), ['stray'], '30 יא + 1 יב moves to extra in יב');

  const forYod = Engine.partitionGroupsForGrade([gMixed, gSmall], 'י');
  assert.deepStrictEqual(forYod.primary.map(g => g.id), ['mixed', 'small'], 'Mixed 7+5 and small 3-student group both stay primary in י');
  assert.deepStrictEqual(forYod.extra, []);

  const forAll = Engine.partitionGroupsForGrade([gStray, gMixed, gSmall], 'all');
  assert.strictEqual(forAll.primary.length, 3);
  assert.strictEqual(forAll.extra.length, 0);
}

// 7c. isNonExamSubject() filters non-exam Mashov classes, keeps עברית אולפן, and respects coordinator overrides
assert.strictEqual(Engine.isNonExamSubject('מפגש בוקר'), true);
assert.strictEqual(Engine.isNonExamSubject('חינוך'), true);
assert.strictEqual(Engine.isNonExamSubject('חינוך גופני'), true);
assert.strictEqual(Engine.isNonExamSubject('גוף ונפש'), true);
assert.strictEqual(Engine.isNonExamSubject('חנ"ג מעשי'), true);
assert.strictEqual(Engine.isNonExamSubject('פרטני אולפן'), true);
assert.strictEqual(Engine.isNonExamSubject('עברית אולפן'), false, 'עברית אולפן must remain available naturally');
assert.strictEqual(Engine.isNonExamSubject('חינוך', { 'חינוך': 'רבי מלל' }), false, 'Explicit coordinator override keeps subject');

// 7d. English & Math group chip labels: teacher name only (+ #2 for duplicate teacher), while other subjects keep animal names
{
  const mathGroups = [
    { id: 'm1', subject: 'מתמטיקה', teacher: 'דן מלול', composition: 'דביבון (10), קואלה (8)', studentCount: 18 },
    { id: 'm2', subject: 'מתמטיקה', teacher: 'דן מלול', composition: 'למור (6)', studentCount: 6 },
    { id: 'm3', subject: 'מתמטיקה', teacher: 'מיכל רז', composition: 'זיקית (15)', studentCount: 15 }
  ];
  const mathLabels = Engine.buildGroupChipLabels(mathGroups, 'מתמטיקה');
  assert.strictEqual(mathLabels.get('m1'), 'דן מלול', 'Math group shows teacher name only');
  assert.strictEqual(mathLabels.get('m2'), 'דן מלול #2', 'Second group for same teacher gets #2 suffix');
  assert.strictEqual(mathLabels.get('m3'), 'מיכל רז');

  const engLabels = Engine.buildGroupChipLabels([
    { id: 'e1', subject: 'אנגלית', teacher: 'שרה כץ', descriptor: '5 יח"ל', composition: 'שכבת י (25: דביבון, קואלה)', studentCount: 25 }
  ], 'אנגלית');
  assert.strictEqual(engLabels.get('e1'), 'שרה כץ', 'English group shows teacher name only without classes or units');

  const civLabels = Engine.buildGroupChipLabels([civicsGrp1], 'אזרחות');
  assert.strictEqual(civLabels.get('2094'), 'רונית מזרחי · זיקית (1)', 'Civics preserves school animal-name composition');
}

// Zero-ID Invariant: accommodationsPortal/index MUST NOT contain any raw student ID number (tz)
{
  const snapJson = JSON.stringify(snapshotDefault);
  for (const r of [...rosterRows, ...accommodationRows]) {
    const cleanTz = Engine.idKey(r.tz || r.id);
    if (cleanTz && cleanTz.length >= 6) {
      assert.ok(!snapJson.includes(cleanTz), `accommodationsPortal/index must not contain student ID ${cleanTz}`);
    }
  }
  for (const s of snapshotDefault.students) {
    assert.match(s.id, /^ac_[0-9a-f]{16}$/, `Student id must be an opaque random key, got ${s.id}`);
  }
}

// 8. Search word-order independence and Zero-ID (must NOT match raw tz)
assert.strictEqual(Engine.searchStudents(snapshotDefault, 'כהן נועם').length, 1);
assert.strictEqual(Engine.searchStudents(snapshotDefault, '345678901').length, 0, 'Must not match raw student ID numbers');

// 9. Student ✓ checkmark matrix ("לפי כיתה / קבוצה")
const Portal = require('../js/accommodationsPortal.js');
const groupRecords = Engine.filterStudentsWithAccommodations(snapshotDefault, { grade: 'יא', category: 'רבי מלל' });

const checkDefault = Portal.buildStudentCheckMatrix(groupRecords, { showAllColumns: false });
assert.strictEqual(checkDefault.eligibleStudentsCount, 3);
assert.strictEqual(checkDefault.totalAllocationsCount, 5);
assert.strictEqual(checkDefault.columns.length, 4);
assert.deepStrictEqual(checkDefault.rows.map(r => r.student.name), ['אביגיל בר', 'דנה לוי', 'נועם כהן']);

const checkAllCols = Portal.buildStudentCheckMatrix(groupRecords, { showAllColumns: true });
assert.strictEqual(checkAllCols.columns.length, 13);

// 9a. Row-per-student mode Parity test ("שורה לכל חניך") — 0 lost/added pairs, full data preserved
{
  const extractPairs = m => {
    const pairs = [];
    for (const col of m.columns) {
      for (const cell of col.cells) {
        pairs.push(`${cell.student.id}|${col.key}|${cell.accommodations.map(a => `${a.type}:${a.category}:${(a.subjects || []).join(',')}`).join(';')}`);
      }
    }
    return pairs.sort();
  };
  const extractAlignedPairs = aligned => {
    const pairs = [];
    for (const row of aligned.rows) {
      for (const col of aligned.columns) {
        const cell = row.cellsByCol.get(col.key || col.title);
        if (!cell) continue;
        pairs.push(`${cell.student.id}|${col.key}|${cell.accommodations.map(a => `${a.type}:${a.category}:${(a.subjects || []).join(',')}`).join(';')}`);
      }
    }
    return pairs.sort();
  };

  for (const cfg of [
    { snap: snapshotDefault, opts: { grade: 'יא', category: 'רבי מלל', hideEmpty: false } },
    { snap: snapshotDefault, opts: { grade: 'יא', category: 'רבי מלל', hideEmpty: true } },
    { snap: snapshotDefault, opts: { grade: 'יא', category: 'רבי מלל', hideEmpty: true, columnOrder: ['שאלון מותאם', 'בחינה בע"פ (במחשב)', 'תוספת זמן (25%)'] } },
    { snap: snapshotWithExtra, opts: { grade: 'יא', category: 'רבי מלל', hideEmpty: false } },
    { snap: snapshotWithExtra, opts: { grade: 'יא', category: 'רבי מלל', hideEmpty: true, columnOrder: ['התאמות נוספות'] } }
  ]) {
    const mat = Engine.buildExcelMatrix(cfg.snap, cfg.opts);
    const aligned = Portal.buildRowPerStudentMatrix(mat);
    assert.deepStrictEqual(aligned.columns, mat.columns, 'Columns and their order must stay identical');
    assert.strictEqual(aligned.rowCount, mat.eligibleStudentsCount, 'Exactly one row per eligible student');
    assert.strictEqual(aligned.totalAllocationsCount, mat.totalAllocationsCount, 'Total allocations count must match');
    assert.strictEqual(aligned.hasExtraColumn, mat.hasExtraColumn, 'Extra column flag must match');
    assert.deepStrictEqual(extractAlignedPairs(aligned), extractPairs(mat), 'Exact parity of (student, column, accommodation details)');
  }

  // Row order must be alphabetical by student name, with Noam holding 3 accommodations on one horizontal row
  const alignedDef = Portal.buildRowPerStudentMatrix(Engine.buildExcelMatrix(snapshotDefault, { grade: 'יא', category: 'רבי מלל' }));
  assert.deepStrictEqual(alignedDef.rows.map(r => r.student.name), ['אביגיל בר', 'דנה לוי', 'נועם כהן']);
  const noamRow = alignedDef.rows.find(r => r.student.name === 'נועם כהן');
  assert.strictEqual(noamRow.cellsByCol.size, 3, 'Noam must have all 3 accommodations aligned on his single row');
}

// 9b. Excel Slicer group selection logic (single-select default, Ctrl+Click, multi-select toggle, clear)
{
  let s = { selectedGroupIds: [], multiSelectGroups: false };
  // Single-select: click g1 -> [g1]
  s = Portal.applyGroupSelection(s, { type: 'click', groupId: 'g1' });
  assert.deepStrictEqual(s, { selectedGroupIds: ['g1'], multiSelectGroups: false });
  // Single-select: click g2 -> replaces with [g2]
  s = Portal.applyGroupSelection(s, { type: 'click', groupId: 'g2' });
  assert.deepStrictEqual(s, { selectedGroupIds: ['g2'], multiSelectGroups: false });
  // Single-select: click g2 again -> clears to []
  s = Portal.applyGroupSelection(s, { type: 'click', groupId: 'g2' });
  assert.deepStrictEqual(s, { selectedGroupIds: [], multiSelectGroups: false });
  // Ctrl+Click turns on multi-select and appends
  s = Portal.applyGroupSelection({ selectedGroupIds: ['g1'], multiSelectGroups: false }, { type: 'click', groupId: 'g2', ctrlOrMeta: true });
  assert.deepStrictEqual(s, { selectedGroupIds: ['g1', 'g2'], multiSelectGroups: true });
  // Multi-select: click g3 adds, click g1 removes
  s = Portal.applyGroupSelection(s, { type: 'click', groupId: 'g3' });
  assert.deepStrictEqual(s.selectedGroupIds, ['g1', 'g2', 'g3']);
  s = Portal.applyGroupSelection(s, { type: 'click', groupId: 'g1' });
  assert.deepStrictEqual(s.selectedGroupIds, ['g2', 'g3']);
  // Turning off multi-select with 2+ selected keeps only the first
  s = Portal.applyGroupSelection(s, { type: 'toggleMulti' });
  assert.deepStrictEqual(s, { selectedGroupIds: ['g2'], multiSelectGroups: false });
  // Clear ("הצג הכל ×") resets to []
  s = Portal.applyGroupSelection(s, { type: 'clear' });
  assert.deepStrictEqual(s.selectedGroupIds, []);
}

// 10. Static guards: 3-layer hierarchy, hermetic tabs, Excel resize/reorder, privacy, Autocomplete
const portalJs = fs.readFileSync(path.join(__dirname, '..', 'js', 'accommodationsPortal.js'), 'utf8');
const portalCss = fs.readFileSync(path.join(__dirname, '..', 'css', 'accommodationsPortal.css'), 'utf8');
const portalHtml = fs.readFileSync(path.join(__dirname, '..', 'accommodations.html'), 'utf8');
const appJs = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8');
assert.ok(portalJs.includes('Engine.OFFICIAL_CATEGORIES'));
assert.ok(portalJs.includes('Engine.hydrateSnapshot'));
assert.ok(portalHtml.includes('דוח היערכות למבחן') && portalHtml.includes('ac-top-nav'), 'Layer 1 forest-green top nav bar with דוח היערכות למבחן must be present');
assert.ok(portalHtml.includes('התאמות לפי כיתת אם'), 'Tab 2 must be named התאמות לפי כיתת אם');
assert.ok(portalJs.includes('ac-canvas-filters') && portalJs.includes('ac-sheet-toolbar') && portalJs.includes('ac-sheet-slicer'), 'Layers 2 and 3 (open canvas filters, sheet toolbar, and group slicer) must be present');
const reportTabSrc = portalJs.slice(portalJs.indexOf('function renderReportTab'), portalJs.indexOf('// ==================== TAB 2:'));
const homeroomTabSrc = portalJs.slice(portalJs.indexOf('function renderHomeroomTab'), portalJs.indexOf('// ==================== TAB 3'));
assert.ok(!reportTabSrc.includes('availableHomerooms') && !reportTabSrc.includes('כיתת אם'), 'Exam prep tab must NOT mix homeroom filters');
assert.ok(!homeroomTabSrc.includes('groupsForSubject') && !homeroomTabSrc.includes('קבוצות לימוד'), 'Homeroom tab must NOT mix study group filters');
assert.ok(portalJs.includes('ac-col-resizer') && portalJs.includes('ac-draggable-th') && portalJs.includes('ac.portal.colPrefs.v1'), 'Excel column resize, reorder, and persistence must be present');
assert.ok(!portalJs.includes('מבט שכבתי כללי'), 'General cluster view must be removed from extra subjects dropdown');
assert.ok(!portalJs.includes('ac-grp-badge'), 'Count badges must be removed from group tags');
assert.ok(portalJs.includes('partitionGroupsForGrade') && portalJs.includes('buildGroupChipLabels'), 'Portal must partition extra groups and use buildGroupChipLabels');
assert.ok(!reportTabSrc.includes('ac-kpi-pill') && !homeroomTabSrc.includes('ac-kpi-pill'), 'KPI pills must be removed from main exam & homeroom views');
assert.ok(!portalJs.includes('ac-student-cls'), 'Matrix cells must not display homeroom next to student name');
assert.ok(!portalJs.includes('a.source') && !portalJs.includes('>מקור<'), 'Portal UI must never expose accommodation source');
assert.ok(!portalJs.includes('acSearchGrade') && !portalJs.includes('acSearchCategory'), 'Search tab must not have grade/cluster selects');
assert.ok(portalJs.includes('ac-suggest-list') && portalJs.includes('role="listbox"') && portalJs.includes('התאמה אחת'), 'Search tab must use Soft UI Autocomplete with proper Hebrew singular');
assert.ok(portalJs.includes('state.searchOpen = false'), 'Suggestions must close immediately when a student is picked');
assert.ok(portalJs.includes('ac-check-mark'));
assert.ok(!portalJs.includes('xl-tag') && !portalJs.includes('ac-chip'));
assert.ok(!portalCss.toLowerCase().includes('#1b365d'));
assert.ok(!appJs.includes('refreshAccommodationsPortal().catch(() => {})'), 'Must not swallow cloud refresh errors silently');

// Firebase Auth isolation: named app 'accommodationsPortal' + Google Sign-In (@edu-haifa.org.il) + remember-me Persistence (LOCAL / SESSION)
assert.ok(portalJs.includes("const PORTAL_APP_NAME = 'accommodationsPortal'"), 'Portal must initialize a named Firebase app');
assert.ok(portalJs.includes('setPersistence') && portalJs.includes('resolveAuthPersistence'), 'Portal must set auth persistence before sign-in');
assert.ok(portalJs.includes('GoogleAuthProvider') && portalJs.includes('edu-haifa.org.il'), 'Portal must require institutional Google Sign-In');
assert.ok(!portalJs.includes('signInAnonymously'), 'Portal must NOT use anonymous sign-in');
assert.ok(!portalJs.includes('PinGate'), 'Dormant client-side PinGate must be removed');
assert.ok(!portalJs.includes('firebase.app()'), 'Portal must never use the default [DEFAULT] Firebase app shared with index.html');

// GoogleAuthProvider params: prompt: 'select_account' WITHOUT hd domain lock
{
  const params = Portal.buildGoogleAuthProviderParams();
  assert.deepStrictEqual(params, { prompt: 'select_account' }, 'GoogleAuthProvider must force select_account without hd');
  assert.strictEqual('hd' in params, false, 'Must NOT lock hd domain so allowedUsers outside org domain are not blocked');
  assert.ok(!/setCustomParameters\s*\([^)]*\bhd\b/.test(portalJs), 'setCustomParameters must not contain hd');
}

// Remember-me persistence: checked -> LOCAL, unchecked -> SESSION; smart device defaults
{
  const fakeEnum = { LOCAL: 'local', SESSION: 'session', NONE: 'none' };
  assert.strictEqual(Portal.resolveAuthPersistence(true, fakeEnum), 'local', 'Checked remember-me must select Persistence.LOCAL');
  assert.strictEqual(Portal.resolveAuthPersistence(false, fakeEnum), 'session', 'Unchecked remember-me must select Persistence.SESSION');

  assert.strictEqual(Portal.defaultRememberMe({ innerWidth: 390, matchMedia: () => ({ matches: true }) }), true, 'Mobile coarse pointer defaults to remember-me ON');
  assert.strictEqual(Portal.defaultRememberMe({ innerWidth: 768, matchMedia: () => ({ matches: false }) }), true, 'Mobile narrow viewport (<=768) defaults to remember-me ON');
  assert.strictEqual(Portal.defaultRememberMe({ innerWidth: 1280, matchMedia: () => ({ matches: false }) }), false, 'Desktop defaults to remember-me OFF');

  const initFirebaseSrc = portalJs.slice(portalJs.indexOf('async function initFirebase'), portalJs.indexOf('function start()'));
  assert.ok(!initFirebaseSrc.includes('setPersistence'), 'initFirebase must NOT overwrite existing LOCAL persistence before onAuthStateChanged');
  assert.ok(portalJs.includes('acRememberMe') && portalJs.includes('זכור אותי במכשיר זה'), 'Sign-in screen must include remember-me checkbox');

  const closedErr = Portal.classifyAuthError({ code: 'auth/popup-closed-by-user' });
  assert.strictEqual(closedErr.kind, 'info', 'Popup closed by user must show calm info notice');
  const cancelledErr = Portal.classifyAuthError({ code: 'auth/cancelled-popup-request' });
  assert.strictEqual(cancelledErr.kind, 'info', 'Cancelled popup request must show calm info notice');
  const blockedErr = Portal.classifyAuthError({ code: 'auth/popup-blocked' });
  assert.strictEqual(blockedErr.kind, 'error');
  assert.ok(blockedErr.message.includes('גלישה בסתר'), 'Popup blocked error must suggest incognito');
}

// Mobile top nav two-row flex layout guard (no overlap between user block and tabs)
assert.ok(
  portalCss.includes('flex-direction: column') && portalCss.includes('position: static') && portalCss.includes('order: -1'),
  'Mobile top nav must stack auth actions above tabs in two clean flex rows'
);
// Excel Slicer UI guards: no "כל הקבוצות" pill inside slicer, "הצג הכל ×" sits right beside "בחירה מרובה" before the separator
const slicerSrc = portalJs.slice(portalJs.indexOf('ac-sheet-slicer'), portalJs.indexOf('ac-sheet-empty'));
assert.ok(!slicerSrc.includes('כל הקבוצות'), 'Slicer must not render a כל הקבוצות pill');
assert.ok(slicerSrc.includes('בחירה מרובה') && slicerSrc.includes('הצג הכל ×'), 'Slicer must include בחירה מרובה toggle and הצג הכל × reset');
assert.ok(slicerSrc.indexOf('הצג הכל ×') < slicerSrc.indexOf('ac-slicer-sep'), 'הצג הכל × must sit before the vertical separator beside בחירה מרובה');
assert.ok(portalJs.includes('ac-col-drag-handle'), 'Draggable column headers must display subtle ⋮⋮ drag handle');
assert.ok(portalJs.includes('repRowPerStudent: false') && portalJs.includes('שורה לכל חניך') && portalJs.includes('ac-desktop-only'), 'Row-per-student toggle must exist, default to false, and be desktop-only');
assert.ok(portalCss.includes('@media (max-width: 959px)') && portalCss.includes('.ac-desktop-only'), 'Mobile CSS must hide desktop-only toggle');

// Print gridlines guard: border-collapse: separate + border-spacing: 0 + pt borders
const printCss = portalCss.slice(portalCss.indexOf('@media print'));
assert.ok(printCss.includes('border-collapse: separate') && printCss.includes('border-spacing: 0'), 'Print CSS must use border-collapse: separate and border-spacing: 0');
assert.ok(printCss.includes('0.75pt solid') && printCss.includes('1pt solid'), 'Print CSS must use pt units for gridline borders');

// Protected dashboard tab (accommodationsView.js) + terminology + Soft UI guards
const accomViewJs = fs.readFileSync(path.join(__dirname, '..', 'js', 'views', 'accommodationsView.js'), 'utf8');
const styleCss = fs.readFileSync(path.join(__dirname, '..', 'css', 'style.css'), 'utf8');
assert.ok(accomViewJs.includes('href="accommodations.html"') && accomViewJs.includes('דף ההתאמות לצוות'), 'Dashboard tab must link directly to accommodations.html as דף ההתאמות לצוות');
assert.ok(!accomViewJs.includes('data-act="accomMode"'), 'Dashboard tab must not render duplicate internal report mode tabs');
assert.ok(!accomViewJs.includes('פורטל') && !appJs.includes('פורטל') && !portalJs.includes('פורטל') && !portalHtml.includes('פורטל'), 'User-facing text must use דף ההתאמות לצוות instead of פורטל');
assert.ok(!accomViewJs.toLowerCase().includes('#1b365d') && !accomViewJs.toLowerCase().includes('#1d4ed8') && !styleCss.toLowerCase().includes('#1b365d'), 'Dashboard mapping panel must use Soft UI palette, not foreign navy/blue');
assert.ok(accomViewJs.includes('isNonExam') && accomViewJs.includes('מקור / אבחון'), 'Dashboard tab must filter non-exam subjects and preserve protected מקור / אבחון column');
assert.ok(appJs.includes('ההתאמות עודכנו — גם בדף לצוות'), 'accomRefresh must confirm update for staff page');

// Cloud overwrite guard in js/storage.js refreshAccommodationsPortal()
const storageJs = fs.readFileSync(path.join(__dirname, '..', 'js', 'storage.js'), 'utf8');
const mStart = storageJs.indexOf('async refreshAccommodationsPortal(');
const mEnd = storageJs.indexOf('\n  _triggerTransferSheetSync', mStart);
assert.ok(mStart > 0 && mEnd > mStart, 'Must locate refreshAccommodationsPortal in js/storage.js');
const methodSrc = storageJs.slice(mStart, mEnd).replace(/,\s*$/, '');
const vm = require('vm');
(async () => {
  let setCalls = 0;
  let lastDoc = null;
  let restoreCalled = 0;
  let refreshCalled = 0;
  const mockAccom = {
    state: { configured: false, rows: [], stale: false, error: '' },
    restore() { restoreCalled++; },
    async refresh() { refreshCalled++; }
  };
  const sandbox = {
    AccommodationsEngine: Engine,
    Accommodations: mockAccom,
    Config: {
      data: { accommodationClusters: {} },
      getRoster: () => [{ id: '123456789', name: 'דנה כהן', grade: 'י', homeroom: 'י1' }],
      getRosterEntry: () => null,
      getRows: () => [],
      classLabel: c => c
    },
    Store: { groups: new Map() },
    TextEncoder,
    console: { warn() {}, error() {}, log() {} }
  };
  const holder = vm.runInNewContext(`({ ${methodSrc} })`, sandbox);
  const fakeCloud = {
    configured: () => true,
    accommodationsSheetSettings: () => ({ id: 'sheet-1', sheetName: 'התאמות' }),
    _firebase: {
      db: {
        collection: () => ({
          doc: () => ({
            async set(doc) { setCalls++; lastDoc = doc; }
          })
        })
      }
    },
    refreshAccommodationsPortal: holder.refreshAccommodationsPortal
  };

  // Case 1: unconfigured / empty rows -> must NOT overwrite Firestore
  const skipped = await fakeCloud.refreshAccommodationsPortal();
  assert.strictEqual(skipped, null, 'Must return null when accommodations are not loaded');
  assert.strictEqual(setCalls, 0, 'Must NOT overwrite Firestore when accommodations are empty/unloaded');
  assert.ok(restoreCalled >= 1 && refreshCalled >= 1, 'Guard must attempt restore and live refresh before aborting');

  // Case 2: restore populates valid rows -> MUST publish sanitized snapshot without source
  mockAccom.restore = () => {
    mockAccom.state = {
      configured: true,
      rows: [{ id: '123456789', name: 'דנה כהן', type: 'תוספת זמן', subjects: ['כל המקצועות'], source: 'אבחון רגיש' }],
      stale: false,
      error: ''
    };
  };
  const published = await fakeCloud.refreshAccommodationsPortal();
  assert.ok(published && setCalls === 1, 'Must publish to Firestore once accommodations are restored');
  assert.deepStrictEqual(Engine.hasForbiddenFields(lastDoc), [], 'Published snapshot must pass hasForbiddenFields');
  assert.strictEqual(lastDoc.students[0].accommodations[0].source, undefined, 'Published snapshot must never leak source');

  console.log('PASS accommodations-portal: overwrite guard, unified dashboard workspace, terminology, print pt gridlines, Auth isolation, Excel Slicer, and privacy');
})().catch(err => {
  console.error(err);
  process.exit(1);
});
