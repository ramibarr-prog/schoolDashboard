'use strict';

const assert = require('assert');
const Engine = require('../js/accommodationsEngine.js');

// 1. Subject matching tests
{
  const allSubj = Engine.normalizeAccommodation({
    type: 'תוספת זמן (25%)',
    subjects: 'כל המקצועות',
    source: 'אבחון פסיכודידקטי'
  });
  assert.strictEqual(Engine.matchesSubject(allSubj, 'אנגלית'), true);
  assert.strictEqual(Engine.matchesSubject(allSubj, 'מתמטיקה'), true);
  assert.strictEqual(Engine.matchesSubject(allSubj, 'היסטוריה'), true);
  assert.strictEqual(Engine.matchesSubject(allSubj, 'פיזיקה'), true);
  assert.strictEqual(Engine.matchesSubject(allSubj, 'כל המקצועות'), true);

  const ravMelal = Engine.normalizeAccommodation({
    type: 'הקראת / השמעת שאלון',
    subjects: 'רבי מלל',
    source: 'ועדת התאמות'
  });
  assert.strictEqual(Engine.matchesSubject(ravMelal, 'היסטוריה'), true);
  assert.strictEqual(Engine.matchesSubject(ravMelal, 'אזרחות'), true);
  assert.strictEqual(Engine.matchesSubject(ravMelal, 'ספרות'), true);
  assert.strictEqual(Engine.matchesSubject(ravMelal, 'תנ"ך'), true);
  assert.strictEqual(Engine.matchesSubject(ravMelal, 'תקשורת'), true);
  assert.strictEqual(Engine.matchesSubject(ravMelal, 'פיזיקה'), false);
  assert.strictEqual(Engine.matchesSubject(ravMelal, 'מתמטיקה'), false);

  const dalMelal = Engine.normalizeAccommodation({
    type: 'דף נוסחאות מורחב',
    subjects: 'דלי מלל',
    source: 'מל"ל'
  });
  assert.strictEqual(Engine.matchesSubject(dalMelal, 'פיזיקה'), true);
  assert.strictEqual(Engine.matchesSubject(dalMelal, 'כימיה'), true);
  assert.strictEqual(Engine.matchesSubject(dalMelal, 'ביולוגיה'), true);
  assert.strictEqual(Engine.matchesSubject(dalMelal, 'מדעי המחשב'), true);
  assert.strictEqual(Engine.matchesSubject(dalMelal, 'הנדסת תוכנה'), true);
  assert.strictEqual(Engine.matchesSubject(dalMelal, 'היסטוריה'), false);

  const eng = Engine.normalizeAccommodation({
    type: 'E - שימוש במילונית לאנגלית',
    subjects: 'אנגלית',
    source: 'אבחון'
  });
  assert.strictEqual(Engine.matchesSubject(eng, 'אנגלית'), true);
  assert.strictEqual(Engine.matchesSubject(eng, 'מתמטיקה'), false);

  const math = Engine.normalizeAccommodation({
    type: 'שאלון מותאם',
    subjects: 'מתמטיקה',
    source: 'אבחון'
  });
  assert.strictEqual(Engine.matchesSubject(math, 'מתמטיקה'), true);
  assert.strictEqual(Engine.matchesSubject(math, 'אנגלית'), false);

  const heb = Engine.normalizeAccommodation({
    type: 'התעלמות משגיאות כתיב',
    subjects: 'עברית: הבעה, הבנה ולשון',
    source: 'חנ"מ'
  });
  assert.deepStrictEqual(heb.subjects, ['עברית: הבעה, הבנה ולשון']);
  assert.strictEqual(Engine.matchesSubject(heb, 'לשון'), true);
  assert.strictEqual(Engine.matchesSubject(heb, 'עברית'), true);
  assert.strictEqual(Engine.matchesSubject(heb, 'עברית: הבעה, הבנה ולשון'), true);
  assert.strictEqual(Engine.matchesSubject(heb, 'מתמטיקה'), false);

  // Questionnaire code preserved as clean text
  const qCode = Engine.normalizeAccommodation({
    type: 'שאלון מותאם',
    subjects: '016481, 035581',
    source: 'משרד החינוך'
  });
  assert.deepStrictEqual(qCode.subjects, ['016481', '035581']);
}

// 2. Roster & Mashov groups linkage, safe fallback, and unmatched preservation
const rosterRows = [
  { tz: '012345678', name: 'נועם כהן', grade: 'יא', homeroom: 'יא-1', className: 'יא-1', score: 92, bagrut: 'זכאי', ramzor: 'ירוק', note: 'הערה פרטית' },
  { tz: '234567890', name: 'דנה לוי', grade: 'יא', homeroom: 'יא-2', className: 'יא-2', grades: [88], email: 'd@example.com' },
  { tz: '345678901', name: 'שחר אור', grade: 'יב', homeroom: 'יב-1', className: 'יב-1', reason: 'סיבה סודית' },
  // Ambiguous duplicate name (should NOT match by name fallback)
  { tz: '444444444', name: 'יוסי ישראלי', grade: 'י', homeroom: 'י-1', className: 'י-1' },
  { tz: '555555555', name: 'יוסי ישראלי', grade: 'י', homeroom: 'י-2', className: 'י-2' }
];

const groupRows = [
  { groupId: 'g1', groupName: 'היסטוריה קבוצה 1', subject: 'היסטוריה', teacher: 'רונית מזרחי', grade: 'יא', tz: '012345678' },
  { groupId: 'g1', groupName: 'היסטוריה קבוצה 1', subject: 'היסטוריה', teacher: 'רונית מזרחי', grade: 'יא', tz: '234567890' },
  { groupId: 'g2', groupName: 'פיזיקה קבוצה 2', subject: 'פיזיקה', teacher: 'אבי גל', grade: 'יא', tz: '234567890' },
  { groupId: 'g3', groupName: 'אנגלית קבוצה 1', subject: 'אנגלית', teacher: 'שרה כץ', grade: 'יב', tz: '345678901' }
];

const accommodationRows = [
  // Matches by ID (with leading zeros stripped)
  { id: '12345678', name: 'נועם כהן', accommodation: 'תוספת זמן (25%)', subjects: 'כל המקצועות', source: 'אבחון' },
  { id: '12345678', name: 'נועם כהן', accommodation: 'הקראת / השמעת שאלון', subjects: 'רבי מלל', source: 'חנ"מ' },
  // Matches by unique normalized name fallback (missing ID)
  { id: '', name: 'דנה לוי', accommodation: 'דף נוסחאות מורחב', subjects: 'דלי מלל', source: 'מל"ל' },
  // Matches by ID, has group in English only (not History)
  { id: '345678901', name: 'שחר אור', accommodation: 'E - שימוש במילונית לאנגלית', subjects: 'אנגלית', source: 'אבחון' },
  // Ambiguous name with no ID -> must NOT silently merge into wrong student; kept unmatched
  { id: '', name: 'יוסי ישראלי', accommodation: 'הגדלת שאלון הבחינה', subjects: 'כל המקצועות', source: 'רפואי' },
  // Unknown ID not in roster -> kept silently with unmatched: true
  { id: '999999999', name: 'תלמיד חדש', accommodation: 'הקלדה ב-iTest', subjects: 'כל המקצועות', source: 'אבחון' }
];

const snapshot = Engine.buildSnapshot({
  rosterRows,
  groupRows,
  accommodationRows,
  updatedAt: 1700000000000
});

// 3. Privacy / zero sensitive fields verification
const forbidden = Engine.hasForbiddenFields(snapshot);
assert.deepStrictEqual(forbidden, [], `Snapshot contains forbidden sensitive fields: ${forbidden.join(', ')}`);

const noam = snapshot.students.find(s => s.id === '12345678');
assert.ok(noam, 'Noam should match by ID regardless of leading zeros');
assert.strictEqual(noam.accommodations.length, 2);
assert.strictEqual(noam.groups.length, 1);
assert.strictEqual(noam.groups[0].subject, 'היסטוריה');

const dana = snapshot.students.find(s => s.id === '234567890');
assert.ok(dana, 'Dana should exist');
assert.strictEqual(dana.accommodations.length, 1, 'Dana should match via unique normalized name fallback');

const ghostNew = snapshot.students.find(s => s.id === '999999999');
assert.ok(ghostNew, 'Unmatched student must be preserved silently');
assert.strictEqual(ghostNew.unmatched, true);

assert.strictEqual(snapshot.unmatchedCount, 2, 'Ambiguous name + unknown ID should both be flagged unmatched');

// 4. Grouping by type vs grouping by study group
const byTypeHistory = Engine.groupByType(snapshot, { grade: 'יא', subject: 'היסטוריה' });
assert.strictEqual(byTypeHistory.totalStudents, 1, 'Only Noam has History-relevant accommodation in יא');
assert.strictEqual(byTypeHistory.groups.length, 2, 'Noam has time extension + read-aloud in History');

const byGroupHistory = Engine.groupByStudyGroup(snapshot, { grade: 'יא', subject: 'היסטוריה' });
assert.strictEqual(byGroupHistory.totalStudents, 1);
assert.strictEqual(byGroupHistory.groups[0].label, 'היסטוריה · קבוצה 1 · רונית מזרחי');

const byGroupAll = Engine.groupByStudyGroup(snapshot, { subject: 'all' });
assert.ok(byGroupAll.groups.some(g => g.unmatched === true), 'Unmatched students appear in unassigned bucket instead of vanishing');

const byHomeroom = Engine.groupByStudyGroup(snapshot, { grade: 'יא', subject: 'all', groupMode: 'homeroom' });
assert.strictEqual(byHomeroom.totalStudents, 2);

// 5. Search word-order independence and ID search
const searchReversed = Engine.searchStudents(snapshot, 'כהן נועם');
assert.strictEqual(searchReversed.length, 1);
assert.strictEqual(searchReversed[0].id, '12345678');

const searchById = Engine.searchStudents(snapshot, '345678901');
assert.strictEqual(searchById.length, 1);
assert.strictEqual(searchById[0].name, 'שחר אור');

console.log('PASS accommodations-portal: subject mapping, ID/fallback matching, grouping modes, search, and privacy guarantees');
