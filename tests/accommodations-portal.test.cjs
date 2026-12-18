'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Engine = require('../js/accommodationsEngine.js');

// 1. Official 5 categories lock
assert.deepStrictEqual(
  Engine.OFFICIAL_CATEGORIES,
  ['רבי מלל', 'דלי מלל', 'אנגלית', 'מתמטיקה', 'עברית'],
  'Must lock to the exact 5 official Ministry of Education categories'
);

assert.strictEqual(Engine.EXCEL_COLUMNS.length, 13, 'Must have exactly 13 fixed Excel columns');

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

// 3. Roster, Mashov groups, overrides, and privacy guarantees
const rosterRows = [
  { tz: '012345678', name: 'נועם כהן', grade: 'יא', homeroom: 'יא-1', className: 'זיקית', score: 92, bagrut: 'זכאי', ramzor: 'ירוק', note: 'הערה פרטית' },
  { tz: '234567890', name: 'דנה לוי', grade: 'יא', homeroom: 'יא-2', className: 'קואלה', grades: [88], email: 'd@example.com' },
  { tz: '345678901', name: 'אביגיל בר', grade: 'יא', homeroom: 'יא-1', className: 'זיקית', reason: 'סיבה סודית' },
  // Grade י student + Grade יב student in a multi-grade group whose Mashov header says י"ב
  { tz: '666666666', name: 'תמר גל', grade: 'י', homeroom: 'י-1', className: 'למור' },
  { tz: '777777777', name: 'עידו רם', grade: 'יב', homeroom: 'יב-1', className: 'נמרה' },
  // Student with ZERO accommodations in an active group
  { tz: '888888888', name: 'מאיה שלם', grade: 'י', homeroom: 'י-2', className: 'דביבון' },
  { tz: '444444444', name: 'יוסי ישראלי', grade: 'י', homeroom: 'י-1', className: 'למור' },
  { tz: '555555555', name: 'יוסי ישראלי', grade: 'י', homeroom: 'י-2', className: 'דביבון' }
];

const groupRows = [
  { groupId: '2094', displayName: 'אזרחות יא1-יא2', groupName: 'אזרחות יא1-יא2', subject: 'אזרחות', teacher: 'רונית מזרחי', grade: 'יא', tz: '012345678' },
  { groupId: '2095', displayName: 'אזרחות יא3-יא6', groupName: 'אזרחות יא3-יא6', subject: 'אזרחות', teacher: 'עומר שחר', grade: 'יא', tz: '345678901' },
  { groupId: '6', displayName: 'רובוטיקה י3-י6 [6]', groupName: 'רובוטיקה י3-י6 [6]', subject: 'רובוטיקה', teacher: 'אבי גל', grade: 'יא', tz: '234567890' },
  { groupId: '3010', displayName: 'אנגלית 5 יחל', groupName: 'אנגלית 5 יחל', subject: 'אנגלית', teacher: 'שרה כץ', grade: 'יא', tz: '345678901' },
  // Multi-grade group (Mashov header says יב, actual members are from י and יב)
  { groupId: '9', displayName: 'אזרחות יב1-יב3 [9]', groupName: 'אזרחות יב1-יב3 [9]', subject: 'אזרחות', teacher: 'רמי בר', grade: 'יב', tz: '666666666' },
  { groupId: '9', displayName: 'אזרחות יב1-יב3 [9]', groupName: 'אזרחות יב1-יב3 [9]', subject: 'אזרחות', teacher: 'רמי בר', grade: 'יב', tz: '777777777' },
  // Active group in grade י with 0 accommodations
  { groupId: '24', displayName: 'אזרחות י2-י5 [24]', groupName: 'אזרחות י2-י5 [24]', subject: 'אזרחות', teacher: 'רמי בר', grade: 'י', tz: '888888888' }
];

const accommodationRows = [
  // Oral exam with Special Ed -> column 5 (בחינה בע"פ (חנ"מ))
  { id: '12345678', name: 'נועם כהן', accommodation: 'בחינה בעל פה', subjects: 'רבי מלל', source: 'חינוך מיוחד' },
  // Human read-aloud -> column 3 (הקראת / השמעת שאלון)
  { id: '12345678', name: 'נועם כהן', accommodation: 'הקראת שאלון ע"י גורם אנושי (עד 20% מחנ"מ)', subjects: 'כל המקצועות', source: 'חנ"מ' },
  // Oral exam WITHOUT Special Ed -> column 6 (בחינה בע"פ (במחשב))
  { id: '', name: 'דנה לוי', accommodation: 'בחינה בעל פה', subjects: 'רבי מלל', source: 'אבחון דידקטי' },
  // Time extension for both Noam and Avigail (must sort alphabetically: אביגיל בר before נועם כהן)
  { id: '12345678', name: 'נועם כהן', accommodation: 'תוספת זמן של 25%', subjects: 'כל המקצועות', source: 'אבחון' },
  { id: '345678901', name: 'אביגיל בר', accommodation: 'תוספת זמן של 25%', subjects: 'כל המקצועות', source: 'אבחון' },
  // Ambiguous name & unknown ID -> kept unmatched
  { id: '', name: 'יוסי ישראלי', accommodation: 'הגדלת שאלון הבחינה', subjects: 'כל המקצועות', source: 'רפואי' },
  { id: '999999999', name: 'תלמיד חדש', accommodation: 'הקלדה ב-iTest', subjects: 'כל המקצועות', source: 'אבחון' }
];

const snapshotDefault = Engine.buildSnapshot({
  rosterRows,
  groupRows,
  accommodationRows,
  updatedAt: 1700000000000
});

// Zero sensitive fields
assert.deepStrictEqual(Engine.hasForbiddenFields(snapshotDefault), []);

// 4. Excel 13-column matrix assertions (without extra column)
const matrixDefault = Engine.buildExcelMatrix(snapshotDefault, { grade: 'יא', category: 'רבי מלל' });
assert.strictEqual(matrixDefault.columns.length, 13, 'Should have exactly 13 columns when no unmapped accommodations exist');
assert.strictEqual(matrixDefault.hasExtraColumn, false);
assert.strictEqual(matrixDefault.eligibleStudentsCount, 3, 'Noam, Dana, Avigail are eligible in יא / רבי מלל');
assert.strictEqual(matrixDefault.totalAllocationsCount, 5, '2 time extensions + 1 read-aloud + 1 oral(חנ"מ) + 1 oral(במחשב) = 5');

// Column 1: תוספת זמן (25%) — alphabetical & densely packed (index 0, 1)
const colTime = matrixDefault.columns[0];
assert.strictEqual(colTime.title, 'תוספת זמן (25%)');
assert.deepStrictEqual(colTime.cells.map(c => c.student.name), ['אביגיל בר', 'נועם כהן']);

// Column 3: הקראת / השמעת שאלון includes human read-aloud
const colRead = matrixDefault.columns[2];
assert.strictEqual(colRead.title, 'הקראת / השמעת שאלון');
assert.deepStrictEqual(colRead.cells.map(c => c.student.name), ['נועם כהן']);

// Column 5 vs Column 6: Oral exam split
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
assert.strictEqual(matrixExtra.columns.length, 14, '14th column must appear when unmapped accommodation exists');
assert.strictEqual(matrixExtra.hasExtraColumn, true);
assert.strictEqual(matrixExtra.columns[13].title, 'התאמות נוספות');
assert.deepStrictEqual(matrixExtra.columns[13].cells.map(c => c.student.name), ['אביגיל בר']);
assert.strictEqual(matrixExtra.eligibleStudentsCount, 3);
assert.strictEqual(matrixExtra.totalAllocationsCount, 6);

// 6. Animal-name translation, multi-grade groups, 0-accommodation groups, and cascading filters
const ravGroupsBefore = Engine.groupsForCategory(snapshotDefault, { grade: 'יא', category: 'רבי מלל' });
assert.ok(ravGroupsBefore.some(g => g.subject === 'רובוטיקה'), 'Robotics defaults to רבי מלל');
const civicsGrp1 = ravGroupsBefore.find(g => g.id === '2094');
assert.ok(civicsGrp1, 'Civics group should exist');
assert.strictEqual(civicsGrp1.composition, 'זיקית (1)', 'Group composition must translate to school animal name');
assert.strictEqual(Engine.formatGroupLabel(civicsGrp1, { omitSubject: true }), 'רונית מזרחי · זיקית (1)', 'Group dropdown format must be Teacher · Animal composition');
assert.ok(!civicsGrp1.label.includes('[2094]') && !civicsGrp1.label.includes('יא1-יא2'), 'No technical [groupId] or raw Mashov class codes in group label');
const roboticsGrp = ravGroupsBefore.find(g => g.id === '6');
assert.ok(!roboticsGrp.label.includes('[6]') && !roboticsGrp.label.includes('י3-י6'), 'Raw class codes and [6] must never appear');

// Multi-grade group (header יב, actual members from י and יב) MUST appear in grade י AND grade יב
const yodCivicsGroups = Engine.groupsForSubject(snapshotDefault, { grade: 'י', category: 'רבי מלל', subject: 'אזרחות' });
assert.ok(yodCivicsGroups.some(g => g.id === '9'), 'Multi-grade group 9 (header יב, member in י) must appear under grade י');
assert.ok(yodCivicsGroups.some(g => g.id === '24'), 'Group 24 with 0 accommodations must still appear in group dropdown');
const multiGrp = yodCivicsGroups.find(g => g.id === '9');
assert.deepStrictEqual(multiGrp.grades, ['י', 'יב'], 'Multi-grade group must record all actual student grades');
assert.strictEqual(Engine.formatGroupLabel(multiGrp, { omitSubject: true }), 'רמי בר · למור (1), נמרה (1)');
const yodBetCivicsGroups = Engine.groupsForSubject(snapshotDefault, { grade: 'יב', category: 'רבי מלל', subject: 'אזרחות' });
assert.ok(yodBetCivicsGroups.some(g => g.id === '9'), 'Multi-grade group 9 must also appear under grade יב');

// Cascading filter: full Mashov subject across multiple groups (אזרחות = Noam + Avigail) vs single study group
const ravSubjects = Engine.subjectsForCategory(snapshotDefault, { grade: 'יא', category: 'רבי מלל' });
assert.deepStrictEqual(ravSubjects, ['אזרחות', 'רובוטיקה']);
const civicsAll = Engine.filterStudentsWithAccommodations(snapshotDefault, { grade: 'יא', category: 'רבי מלל', mashovSubject: 'אזרחות' });
assert.deepStrictEqual(civicsAll.map(r => r.student.name).sort(), ['אביגיל בר', 'נועם כהן'], 'Selecting Mashov subject אזרחות includes students across ALL civics groups');
const civicsSingleGroup = Engine.filterStudentsWithAccommodations(snapshotDefault, { grade: 'יא', category: 'רבי מלל', mashovSubject: 'אזרחות', groupId: '2094' });
assert.deepStrictEqual(civicsSingleGroup.map(r => r.student.name), ['נועם כהן'], 'Selecting specific study group narrows to that group only');

const snapshotOverridden = Engine.buildSnapshot({
  rosterRows,
  groupRows,
  accommodationRows,
  configuredClusters: { 'רובוטיקה': 'דלי מלל' }
});
const ravGroupsAfter = Engine.groupsForCategory(snapshotOverridden, { grade: 'יא', category: 'רבי מלל' });
const dalGroupsAfter = Engine.groupsForCategory(snapshotOverridden, { grade: 'יא', category: 'דלי מלל' });
assert.ok(!ravGroupsAfter.some(g => g.subject === 'רובוטיקה'), 'Robotics must leave רבי מלל after coordinator override');
assert.ok(dalGroupsAfter.some(g => g.subject === 'רובוטיקה'), 'Robotics must immediately appear under דלי מלל after override');
assert.strictEqual(snapshotOverridden.categoryBySubject['רובוטיקה'], 'דלי מלל');

// 7. Search word-order independence and ID search
assert.strictEqual(Engine.searchStudents(snapshotDefault, 'כהן נועם').length, 1);
assert.strictEqual(Engine.searchStudents(snapshotDefault, '345678901')[0].name, 'אביגיל בר');

// 8. Student ✓ checkmark matrix ("לפי כיתה / קבוצה")
const Portal = require('../js/accommodationsPortal.js');
const groupRecords = Engine.filterStudentsWithAccommodations(snapshotDefault, { grade: 'יא', category: 'רבי מלל' });

const checkDefault = Portal.buildStudentCheckMatrix(groupRecords, { showAllColumns: false });
assert.strictEqual(checkDefault.eligibleStudentsCount, 3, 'All 3 eligible students appear as rows');
assert.strictEqual(checkDefault.totalAllocationsCount, 5, 'Total ✓ marks equals 5');
assert.strictEqual(checkDefault.columns.length, 4, 'Empty columns are hidden by default (only 4 populated columns)');
assert.deepStrictEqual(checkDefault.rows.map(r => r.student.name), ['אביגיל בר', 'דנה לוי', 'נועם כהן']);
assert.strictEqual(checkDefault.rows[0].cells.has('תוספת זמן (25%)'), true);
assert.strictEqual(checkDefault.rows[0].cells.has('בחינה בע"פ (חנ"מ)'), false);

const checkAllCols = Portal.buildStudentCheckMatrix(groupRecords, { showAllColumns: true });
assert.strictEqual(checkAllCols.columns.length, 13, 'All 13 fixed columns appear when showAllColumns is true');

// 9. Static guards: 5-category lock, no dark navy, no boxed tags around accommodations
const portalJs = fs.readFileSync(path.join(__dirname, '..', 'js', 'accommodationsPortal.js'), 'utf8');
const portalCss = fs.readFileSync(path.join(__dirname, '..', 'css', 'accommodationsPortal.css'), 'utf8');
assert.ok(portalJs.includes('Engine.OFFICIAL_CATEGORIES'), 'Portal must drive category selects from OFFICIAL_CATEGORIES');
assert.ok(!portalJs.includes('availableSubjects'), 'Portal must not offer a specific-subject picker');
assert.ok(portalJs.includes('ac-check-mark'), 'Group tab must render clean ✓ checkmarks');
assert.ok(!portalJs.includes('xl-tag') && !portalJs.includes('ac-chip'), 'Portal must not render boxed tags around accommodations');
assert.ok(!portalCss.toLowerCase().includes('#1b365d'), 'Dark navy #1b365d must be completely removed');

console.log('PASS accommodations-portal: 5 categories lock, cascading subject/group filter, real dashboard group names, ✓ check matrix, and privacy');
