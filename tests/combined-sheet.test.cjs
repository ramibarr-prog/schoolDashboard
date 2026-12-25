'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const CombinedSheet = require('../js/views/combinedSheet.js');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const J = x => JSON.parse(JSON.stringify(x));
const stripTitles = html => html.replace(/\btitle="[^"]*"/g, '');

// ---------------------------------------------------------------------------
// 1. מקור אמת יחיד 1:1 מול BagrutFacts.combinedSheetFacts (אפס חישובים מקומיים, ללא BagrutEngine)
//    - sim100: false ו-sim100: true זהים 1:1 לפלט BagrutFacts
//    - מגמות עם 839381 (73) / 43381 (90) ב-sim100: false מציגות 73 / 90 1:1
//    - עברית 70/30 ללא 30%: sim100=false -> '—' (בלי שיקלול 0 מקומי!), sim100=true -> 86
// ---------------------------------------------------------------------------
{
  const rules = {
    passGrade: 55,
    coreSubjects: [
      { id: 'hebrew', name: 'עברית', keywords: ['עברית'], enabled: true },
      { id: 'english', name: 'אנגלית', variableUnits: true, keywords: ['אנגלית'], enabled: true },
      { id: 'math', name: 'מתמטיקה', variableUnits: true, keywords: ['מתמטיקה'], enabled: true },
      { id: 'history', name: 'היסטוריה', keywords: ['היסטוריה'], enabled: true }
    ],
    majors: [
      { id: 'business', name: 'ניהול עסקי / מינהל וכלכלה', codeMode: 'any', keywords: ['ניהול עסקי', 'מינהל וכלכלה'], codes: ['839381', '839283', '839282'] },
      { id: 'biology', name: 'ביולוגיה', codeMode: 'any', keywords: ['ביולוגיה'], codes: ['43381', '43379'] }
    ],
    questionnaires: {}
  };
  const evalCalls = [];
  const deps = {
    Config: { rulesForGrade: () => rules },
    Vault30: { isActive: () => false },
    currentSubjects: ['מתמטיקה', 'אנגלית', 'היסטוריה'],
    BagrutView: {
      majorExamsFor: (tz, cand) => {
        if (cand.id === 'business') {
          return [{ code: '839381', codes: ['839381'], weight: 70, state: 'num', num: 73, blocked: false, failed: false }];
        }
        if (cand.id === 'biology') {
          return [{ code: '43381', codes: ['43381'], weight: 55, state: 'num', num: 90, blocked: false, failed: false }];
        }
        return [];
      }
    },
    Store: {
      groups: new Map([
        ['m5', { groupId: 'm5', name: 'מתמטיקה 5 יח"ל · דנה', subject: 'מתמטיקה 5 יח"ל', teacher: 'דנה' }],
        ['h1', { groupId: 'h1', name: 'היסטוריה יב1 · רון', subject: 'היסטוריה יב1', teacher: 'רון' }]
      ]),
      missed: [{ tz: 'uri', groupId: 'h1', subject: 'היסטוריה יב1', eventName: 'מבחן 1', date: '2026-02-10' }],
      isActiveMissed: () => true,
      groupsOf: tz => (tz === 'uri'
        ? [{ groupId: 'm5', subject: 'מתמטיקה 5 יח"ל' }, { groupId: 'h1', subject: 'היסטוריה יב1' }]
        : []),
      activeCurrentOf: tz => (tz === 'uri'
        ? [
          { groupId: 'm5', subject: 'מתמטיקה 5 יח"ל', avg: 5, events: [
            { eventName: 'מבחן א', date: '2026-03-01', score: 10 },
            { eventName: 'מבחן ב', date: '2026-03-10', score: 0 }
          ] },
          { groupId: 'e5', subject: 'אנגלית 5 יח"ל', avg: 88, events: [{ eventName: 'בוחן 1', date: '2026-03-01', score: 88 }] },
          { groupId: 'h1', subject: 'היסטוריה יב1', avg: null, events: [] }
        ]
        : [
          // תלמיד עמית בקבוצה m5 עם מבחן שלישי שחסר לאורי
          { groupId: 'm5', subject: 'מתמטיקה 5 יח"ל', avg: 85, events: [
            { eventName: 'מבחן א', date: '2026-03-01', score: 80 },
            { eventName: 'מבחן ב', date: '2026-03-10', score: 90 },
            { eventName: 'מבחן ג', date: '2026-03-20', score: 85 }
          ] },
          { groupId: 'h1', subject: 'היסטוריה יב1', avg: 78, events: [
            { eventName: 'מבחן 1', date: '2026-02-10', score: 78 }
          ] }
        ]),
      attemptsOf: () => [
        { code: '35581', submission: '70', exam: '74', final: '72', cls: { kind: 'num', num: 72 } },
        { code: '16582', submission: '90', exam: '', final: '', partial: 'magen', cls: { kind: 'none' } }
      ]
    },
    BagrutEngine: {
      evaluate: () => { throw new Error('CombinedSheet must never call BagrutEngine.evaluate'); }
    },
    BagrutFacts: {
      combinedSheetFacts: (t, _rules, opts) => {
        const tz = t.tz;
        evalCalls.push({ tz, opts });
        return {
          tz,
          subjects: [
            {
              id: 'hebrew', name: 'עברית',
              final: opts.sim100 ? 86 : null,
              adj: opts.sim100 ? 86 : null,
              status: opts.sim100 ? 'pass' : 'missing',
              comps: [
                { code: '11281', codes: ['11281'], weight: 70, internal: false, state: 'num', num: 80 },
                { code: '11283', codes: ['11283'], weight: 30, internal: true, state: opts.sim100 ? 'num' : 'missing', ...(opts.sim100 ? { num: 100, simulated: true } : {}) }
              ]
            },
            {
              id: 'english', name: 'אנגלית', variableUnits: true, units: '5', final: null, adj: null, status: 'missing',
              comps: [
                { code: '16481', codes: ['16481'], weight: 27, internal: false, state: 'num', num: 92 },
                { code: '16582', codes: ['16582'], weight: 27, internal: false, state: 'missing', incompleteAttempt: true },
                { code: '16583', codes: ['16583'], weight: 26, internal: true, state: 'missing' },
                { code: '16586', codes: ['16586'], weight: 20, internal: false, state: 'missing' }
              ]
            },
            {
              id: 'math', name: 'מתמטיקה', variableUnits: true, units: '5', final: null, adj: null, status: 'missing', incomplete: true,
              comps: [
                { code: '35581', codes: ['35581'], weight: 60, internal: false, state: 'num', num: 72 },
                { code: '35582', codes: ['35582'], weight: 40, internal: false, state: 'missing' }
              ]
            },
            {
              id: 'history', name: 'היסטוריה', final: null, adj: null, status: 'nodata',
              comps: [
                { code: '22261', codes: ['22261'], weight: 70, internal: false, state: 'missing' },
                { code: '22283', codes: ['22283'], weight: 30, internal: true, state: 'missing' }
              ]
            }
          ],
          majors: [
            { id: 'business', name: 'ניהול עסקי / מינהל וכלכלה', complete: true, adj: 73, grade: 73, bagrut: 73, status: 'pass', source: 'bagrut' },
            { id: 'biology', name: 'ביולוגיה', complete: true, adj: 90, grade: 90, bagrut: 90, status: 'pass', source: 'bagrut' }
          ],
          internals: [],
          foreignCodes: []
        };
      }
    }
  };
  const students = [{ tz: 'uri', name: 'אורי בן שלוש' }];
  const gradeRoster = [{ tz: 'uri', name: 'אורי בן שלוש' }, { tz: 'peer', name: 'עמית' }];

  const mOff = CombinedSheet.buildModel(students, 'יב', { combinedSim100: false }, { ...deps, gradeRoster });
  assert.deepStrictEqual(evalCalls[0].opts, { sim100: false, useVault30: false });

  // הפרדה מלאה: שוטף תחילה ואז כל הבגרויות (כולל מגמה א' + מגמה ב')
  assert.deepStrictEqual(mOff.columns.map(c => c.key), [
    'cur:מתמטיקה', 'cur:אנגלית', 'cur:היסטוריה',
    'bag:core:hebrew', 'bag:core:english', 'bag:core:math', 'bag:core:history', 'bag:major1', 'bag:major2'
  ]);
  const row = mOff.rowsByTz.get('uri');
  assert.strictEqual(row.curCells.get('מתמטיקה').displayText, '5');
  assert.strictEqual(row.bagCells.get('core:math').displayText, '—', 'שאלון חיצוני חסר -> —');
  assert.strictEqual(row.bagCells.get('core:english').displayText, '—', 'incompleteAttempt -> —');
  assert.strictEqual(row.bagCells.get('core:hebrew').displayText, '—', 'ב-sim100=false כשהמנוע מחזיר final=null אין חישוב 0 מקומי');
  assert.strictEqual(row.bagCells.get('major1').displayText, '73', '839381 (73) ב-sim100=false זהה 1:1 למנוע');
  assert.strictEqual(row.bagCells.get('major2').displayText, '90', '43381 (90) ב-sim100=false זהה 1:1 למנוע');

  // sim100=true: נלקח ישירות מהמנוע (86)
  const mOn = CombinedSheet.buildModel(students, 'יב', { combinedSim100: true }, { ...deps, gradeRoster });
  assert.strictEqual(evalCalls[evalCalls.length - 1].opts.sim100, true);
  assert.strictEqual(mOn.rowsByTz.get('uri').bagCells.get('core:hebrew').displayText, '86');
  assert.strictEqual(mOn.rowsByTz.get('uri').bagCells.get('major1').displayText, '73');
  assert.strictEqual(mOn.rowsByTz.get('uri').bagCells.get('major2').displayText, '90');

  // ---------------------------------------------------------------------------
  // 2. טולטיפ שוטף מעוצב: כל מבחני הקבוצה כולל 0 ו-חסר, ללא ממוצעים/חישובים
  // ---------------------------------------------------------------------------
  const curMathCell = CombinedSheet.getCurrentCellForTooltip(mOff, 'uri', 'cur:מתמטיקה');
  const mathTipHtml = CombinedSheet.renderCurrentTooltipHtml(curMathCell);
  assert.ok(mathTipHtml.includes('מתמטיקה 5 יח&quot;ל · דנה'), 'כותרת עם שם הקבוצה');
  assert.ok(mathTipHtml.includes('מבחן א') && mathTipHtml.includes('>10<'), 'מבחן רגיל');
  assert.ok(mathTipHtml.includes('cs-tip-ev-name') && mathTipHtml.includes('cs-tip-date'), 'ריווח מופרד בין שם המבחן לתאריך');
  assert.ok(mathTipHtml.includes('מבחן ב') && mathTipHtml.includes('cs-tip-zero') && mathTipHtml.includes('>0<'), 'ציון 0 מודגש באדום');
  assert.ok(mathTipHtml.includes('מבחן ג') && mathTipHtml.includes('cs-tip-miss') && mathTipHtml.includes('>חסר<'), 'מבחן קבוצתי ללא ציון -> חסר');
  assert.ok(!mathTipHtml.includes('ממוצע') && !mathTipHtml.includes('%'), 'אין ממוצע או אחוזים בטולטיפ שוטף');

  // טולטיפ כהה מאוחד לאנגלית 5 יח"ל (16481, 16582, 16583, 16586) ומגמות — אפס title גולמי
  const engTipHtml = CombinedSheet.getTooltipHtml(mOff, 'uri', 'bagrut', 'core:english');
  assert.ok(engTipHtml.includes('אנגלית · 5 יח&quot;ל'), 'כותרת אנגלית 5 יח"ל');
  assert.ok(engTipHtml.includes('16481') && engTipHtml.includes('16582') && engTipHtml.includes('16583') && engTipHtml.includes('16586'), 'כל שאלוני אנגלית מופיעים בשורות נפרדות');
  assert.ok(engTipHtml.includes('cs-tip-row-bag') && !engTipHtml.includes(' | '), 'שורות נקיות ללא גוש |');
  const majorTipHtml = CombinedSheet.getTooltipHtml(mOff, 'uri', 'bagrut', 'major1');
  assert.ok(majorTipHtml.includes('839381') && majorTipHtml.includes('>73<'), 'טולטיפ מגמה עם עובדות המנוע');

  // תלמיד ללא ציון מספרי (היסטוריה) עדיין מקבל טולטיפ עם מבחני הקבוצה כ-"חסר"
  const curHistCell = CombinedSheet.getCurrentCellForTooltip(mOff, 'uri', 'cur:היסטוריה');
  const histTipHtml = CombinedSheet.renderCurrentTooltipHtml(curHistCell);
  assert.ok(histTipHtml.includes('מבחן 1') && histTipHtml.includes('>חסר<'));

  // תאי שוטף ובגרות ללא title דפדפני, עם data-cs-tip-kind מאוחד
  const rowHtml = CombinedSheet.renderRowCells(mOff, students[0]);
  assert.ok(rowHtml.includes('data-cs-cur-tip="1"') && rowHtml.includes('data-cs-tip-kind="bagrut"'));
  assert.ok(!rowHtml.includes('title='), 'אין title דפדפני גולמי על תאי שוטף/בגרות/פנימיים/חריגים');
  assert.ok(!rowHtml.includes('לא ניגש'));

  // ---------------------------------------------------------------------------
  // 3. מיקוד מגמה: עמודת מגמה + עמודות שאלונים מיושרות + כותרות מיון ללא ⇅
  // ---------------------------------------------------------------------------
  const fMajor = CombinedSheet.buildModel(students, 'יב', { combinedFocus: 'major1' }, { ...deps, gradeRoster });
  assert.deepStrictEqual(fMajor.focusSubCols.map(c => c.label), ['מגמה', '839381', 'סופי מקצוע']);
  const majorRowHtml = CombinedSheet.renderRowCells(fMajor, students[0]);
  assert.ok(majorRowHtml.includes('cs-major-name') && majorRowHtml.includes('ניהול עסקי'), 'עמודת שם מגמה מוצגת בכל שורה');
  assert.ok(majorRowHtml.includes('cs-q-col-cell') && majorRowHtml.includes('>73<'), 'ציון שאלון מיושר בעמודה נפרדת');
  assert.ok(!majorRowHtml.includes('title=') && majorRowHtml.includes('data-cs-tip-kind="comp"'), 'תא שאלון מחובר לטולטיפ המאוחד ללא title גולמי');
  const majorHeadHtml = CombinedSheet.renderHeaderRow2(fMajor, { sort: 'combined:bag:major1', sortDir: 'desc' });
  assert.ok(majorHeadHtml.includes('cs-subth-code') && majorHeadHtml.includes('839381') && majorHeadHtml.includes('70%'), 'כותרת עמודה מאוחדת מציגה סמל ומשקל אמיתיים');
  assert.ok(!majorHeadHtml.includes('cs-focus-close-btn') && !stripTitles(majorHeadHtml).includes('חזרה לכל המקצועות'), 'אין כפתור חזרה כפול בתוך כותרת המקצוע');
  assert.ok(!majorHeadHtml.includes('⇅') && !majorHeadHtml.includes('data-combined-act="focus'), 'ללא כפתורי ⇅ וללא מיקוד בלחיצה על כותרת עמודה');
  assert.ok(majorHeadHtml.includes('data-tracking-sort="combined:bag:major1"') && majorHeadHtml.includes('▼'), 'רק העמודה הממוינת מציגה חץ כיוון');

  // 3b. מיקוד אנגלית (יח"ל מעורבים מול סינון 5 יח"ל) + מתמטיקה (3 עמודות -> 2 בסינון 4 יח"ל)
  const multiStudents = [{ tz: 's5', name: 'חניך 5' }, { tz: 's4', name: 'חניך 4' }, { tz: 's3', name: 'חניך 3' }];
  const multiDeps = {
    ...deps,
    Store: { ...deps.Store, activeCurrentOf: () => [], groupsOf: () => [], attemptsOf: () => [] },
    BagrutFacts: {
      combinedSheetFacts: t => {
        const tz = t.tz;
        if (tz === 's5') return { tz, subjects: [
          { id: 'english', name: 'אנגלית', variableUnits: true, units: '5', final: 88, adj: 88, status: 'pass', comps: [
            { code: '16481', weight: 27, state: 'num', num: 92 }, { code: '16582', weight: 27, state: 'num', num: 84 },
            { code: '16583', weight: 26, internal: true, state: 'num', num: 90 }, { code: '16586', weight: 20, state: 'num', num: 85 }
          ] },
          { id: 'math', name: 'מתמטיקה', variableUnits: true, units: '5', final: null, adj: null, status: 'missing', comps: [
            { code: '35581', weight: 60, state: 'num', num: 72 }, { code: '35582', weight: 40, state: 'missing' }
          ] }
        ], majors: [], internals: [], foreignCodes: [] };
        if (tz === 's4') return { tz, subjects: [
          { id: 'english', name: 'אנגלית', variableUnits: true, units: '4', final: 80, adj: 80, status: 'pass', comps: [
            { code: '16381', weight: 27, state: 'num', num: 80 }, { code: '16481', weight: 27, state: 'num', num: 82 }
          ] },
          { id: 'math', name: 'מתמטיקה', variableUnits: true, units: '4', final: 76, adj: 76, status: 'pass', comps: [
            { code: '35481', weight: 65, state: 'num', num: 74 }, { code: '35482', weight: 35, state: 'num', num: 80 }
          ] }
        ], majors: [], internals: [], foreignCodes: [] };
        return { tz, subjects: [
          { id: 'english', name: 'אנגלית', variableUnits: true, units: '3', final: null, adj: null, status: 'missing', comps: [
            { code: '16181', weight: 27, state: 'num', num: 70 }
          ] },
          { id: 'math', name: 'מתמטיקה', variableUnits: true, units: '3', final: 75, adj: 75, status: 'pass', comps: [
            { code: '35183', weight: 25, internal: true, state: 'num', num: 80 },
            { code: '35381', weight: 35, state: 'num', num: 70 },
            { code: '35382', weight: 40, state: 'num', num: 76 }
          ] }
        ], majors: [], internals: [], foreignCodes: [] };
      }
    }
  };
  const engAll = CombinedSheet.buildModel(multiStudents, 'יב', { combinedFocus: 'core:english' }, multiDeps);
  assert.deepStrictEqual(engAll.focusSubCols.map(c => c.label), ['יח"ל', "א'", "ב'", '16583', '16586', 'סופי מקצוע'], 'מעורב: א׳/ב׳ ללא שאלון 1/2/3/4, וסמלים אמיתיים היכן שכל השורות בעמודה חולקות אותו שאלון');
  assert.ok(CombinedSheet.renderToolbar(engAll).includes('data-combined-act="focusTrack"') && CombinedSheet.renderToolbar(engAll).includes('5 יח&quot;ל'));
  const eng5 = CombinedSheet.buildModel(multiStudents, 'יב', { combinedFocus: 'core:english', combinedFocusTrack: '5' }, multiDeps);
  assert.deepStrictEqual(eng5.visibleStudents.map(t => t.tz), ['s5']);
  assert.deepStrictEqual(eng5.focusSubCols.map(c => c.label), ['יח"ל', '16481', '16582', '16583', '16586', 'סופי מקצוע'], 'סינון 5 יח"ל מציג סמלי שאלונים אמיתיים בכותרות');
  const eng5Html = CombinedSheet.renderRowCells(eng5, multiStudents[0]);
  assert.ok(!eng5Html.includes('title=') && eng5Html.includes('data-cs-tip-kind="comp"'));

  const mathAll = CombinedSheet.buildModel(multiStudents, 'יב', { combinedFocus: 'core:math' }, multiDeps);
  assert.deepStrictEqual(mathAll.focusSubCols.map(c => c.label), ['יח"ל', "א'", "ב'", '35382', 'סופי מקצוע'], 'מתמטיקה הכול: 3 עמודות שאלונים (עמודה 3 מאוחדת על 35382)');
  assert.ok(CombinedSheet.renderRowCells(mathAll, multiStudents[1]).includes('cs-q-empty-cell'), 'ל-4 יח"ל העמודה השלישית ריקה ושקטה');
  const math4 = CombinedSheet.buildModel(multiStudents, 'יב', { combinedFocus: 'core:math', combinedFocusTrack: '4' }, multiDeps);
  assert.deepStrictEqual(math4.focusSubCols.map(c => c.label), ['יח"ל', '35481', '35482', 'סופי מקצוע'], 'סינון 4 יח"ל מצמצם ל-2 עמודות עם סמלים אמיתיים');
  assert.strictEqual(math4.rowsByTz.get('s4').bagCells.get('core:math').displayText, '76', 'סופי מקצוע זהה 1:1 למנוע');

  // מיקוד ליבה 70/30: תתי-עמודות + שוטף כולל הוחמץ / ללא ציון
  const fHist = CombinedSheet.buildModel(students, 'יב', { combinedFocus: 'core:history' }, { ...deps, gradeRoster });
  assert.deepStrictEqual(fHist.focusSubCols.map(c => c.label), ['30%', 'הגשה', 'בחינה', 'סופי שאלון', 'סופי מקצוע']);
  const histFocusHtml = CombinedSheet.renderRowCells(fHist, students[0]);
  assert.ok(histFocusHtml.includes('ללא ציון') && histFocusHtml.includes('1 הוחמץ'));
}

// ---------------------------------------------------------------------------
// 4. חסם / פטור / כספת 30%
// ---------------------------------------------------------------------------
{
  const blocked = CombinedSheet.resolveBagrutCell({
    id: 'history', name: 'היסטוריה', final: null,
    comps: [
      { code: '22261', codes: ['22261'], weight: 70, internal: false, state: 'missing', failed: true, blocked: true },
      { code: '22283', codes: ['22283'], weight: 30, internal: true, state: 'missing' }
    ]
  }, { passGrade: 55 });
  assert.strictEqual(blocked.displayText, 'חסם');
  assert.strictEqual(blocked.blocked, true);
  assert.strictEqual(blocked.trafficTier, 'low');

  const noShow = CombinedSheet.resolveBagrutCell({
    id: 'history', name: 'היסטוריה', final: null,
    comps: [
      { code: '22261', codes: ['22261'], weight: 70, internal: false, state: 'missing', incompleteAttempt: true },
      { code: '22283', codes: ['22283'], weight: 30, internal: true, state: 'num', num: 90 }
    ]
  }, { passGrade: 55 });
  assert.strictEqual(noShow.tier, 'empty');
  assert.strictEqual(noShow.displayText, '—');

  const full = CombinedSheet.resolveBagrutCell({
    id: 'history', name: 'היסטוריה', final: 84, adj: 84, status: 'pass',
    comps: [
      { code: '22261', codes: ['22261'], weight: 70, internal: false, state: 'num', num: 80 },
      { code: '22283', codes: ['22283'], weight: 30, internal: true, state: 'num', num: 94, fromVault30: true }
    ]
  }, { passGrade: 55 });
  assert.strictEqual(full.displayText, '84');
  assert.strictEqual(full.fromVault30, true);
}

// ---------------------------------------------------------------------------
// 5. שורה באזור התחתון: פריסה דו-שורתית מוגנת (שם + ↑ בשורה 1, תגית אוטומטי בשורה 2)
// ---------------------------------------------------------------------------
{
  const rules = { passGrade: 55, coreSubjects: [{ id: 'hebrew', name: 'עברית', keywords: ['עברית'], enabled: true }], majors: [], questionnaires: {} };
  const perTz = {
    normal: { cur: [{ groupId: 'g', subject: 'עברית', avg: 80, events: [{ eventName: 'מבחן', score: 80, date: '2026-01-01' }] }], foreign: [] },
    nodata: { cur: [], foreign: [] },
    prog: { cur: [{ groupId: 'g', subject: 'עברית', avg: 70, events: [{ eventName: 'מבחן', score: 70, date: '2026-01-01' }] }], foreign: [{ code: '99999', grade: 80, subject: 'אחר' }] }
  };
  const deps = {
    Config: { rulesForGrade: () => rules },
    Vault30: { isActive: () => false },
    currentSubjects: ['עברית'],
    Store: { groups: new Map(), missed: [], activeCurrentOf: tz => perTz[tz].cur, groupsOf: () => [], attemptsOf: () => [] },
    BagrutFacts: {
      combinedSheetFacts: t => ({ tz: t.tz, subjects: [{ id: 'hebrew', name: 'עברית', comps: [] }], majors: [], internals: [], foreignCodes: perTz[t.tz].foreign })
    }
  };
  const students = [{ tz: 'normal', name: 'נועם כהן' }, { tz: 'nodata', name: 'דנה לוי' }, { tz: 'prog', name: 'רון ישראלי' }];
  const auto = CombinedSheet.buildModel(students, 'יב', {}, deps);
  assert.deepStrictEqual(auto.mainStudents.map(t => t.tz), ['normal']);
  assert.deepStrictEqual(auto.demotedStudents.map(t => t.tz), ['nodata', 'prog']);

  const nameCellDemoted = CombinedSheet.renderNameCellInner(auto, students[1], 'דנה לוי · יב1');
  assert.ok(nameCellDemoted.includes('cs-person-wrap'), 'מעטפת דו-שורתית');
  assert.ok(nameCellDemoted.includes('cs-person-main') && nameCellDemoted.includes('דנה לוי') && nameCellDemoted.includes('data-combined-act="promote"'), 'שורה 1: שם + כפתור ↑');
  assert.ok(nameCellDemoted.includes('cs-person-sub') && nameCellDemoted.includes('אוטומטי · ללא נתונים'), 'שורה 2: תגית אוטומטי מופרדת');
  assert.ok(nameCellDemoted.indexOf('cs-person-main') < nameCellDemoted.indexOf('cs-person-sub'), 'תגית אוטומטי מתחת לשם ולא חופפת');

  const nameCellNormal = CombinedSheet.renderNameCellInner(auto, students[0], 'נועם כהן · יב1');
  assert.ok(nameCellNormal.includes('data-combined-act="demote"') && !nameCellNormal.includes('cs-person-sub'));

  // combinedManualUp גובר על אוטומטי
  const manual = CombinedSheet.buildModel(students, 'יב', { combinedManualUp: ['nodata'], combinedManualDown: ['normal'] }, deps);
  assert.deepStrictEqual(manual.mainStudents.map(t => t.tz), ['nodata']);
  assert.deepStrictEqual(manual.demotedStudents.map(t => t.tz), ['normal', 'prog']);
}

// ---------------------------------------------------------------------------
// 6. אינטגרציה עם trackingView (vm): סדר עמודות, Escape סוגר מיקוד, שמירת סדר והורדה
// ---------------------------------------------------------------------------
{
  const storageMap = new Map();
  let renderedHtml = '';
  const listeners = new Map();
  const fakeHost = {
    get innerHTML() { return renderedHtml; },
    set innerHTML(v) { renderedHtml = String(v); },
    querySelector: () => null,
    querySelectorAll: () => []
  };
  const rules = {
    passGrade: 55,
    coreSubjects: [{ id: 'hebrew', name: 'עברית', keywords: ['עברית'], enabled: true }],
    majors: [],
    questionnaires: {}
  };
  const mathSubject = { name: 'מתמטיקה', avg: 80, events: [{ eventName: 'מבחן 1', score: 80, date: '2026-03-01' }], missed: new Map(),
    entries: [{ subject: 'מתמטיקה', avg: 80, groupId: 'g1', events: [{ eventName: 'מבחן 1', score: 80, date: '2026-03-01' }] }] };
  const saved = [];
  const docTarget = {
    getElementById: id => (id === 'trackingRoot' ? fakeHost : null),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: (ev, fn) => {
      if (!listeners.has(ev)) listeners.set(ev, []);
      listeners.get(ev).push(fn);
    }
  };
  const ctx = {
    console, window: {},
    document: docTarget,
    localStorage: { getItem: k => (storageMap.has(k) ? storageMap.get(k) : null), setItem: (k, v) => storageMap.set(String(k), String(v)), removeItem: k => storageMap.delete(k) },
    addEventListener: () => {}, dispatchEvent: () => {},
    Util: { esc: s => String(s ?? ''), GRADE_KEYS: ['י', 'יא', 'יב'], gl: g => g, normQuestionnaireCode: s => String(s ?? '') },
    Config: { _read: () => null, _write: () => ({ ok: true }), rulesForGrade: () => rules, classLabel: c => c },
    CloudSync: { trackingLayout: () => ({ grades: {}, pinnedWidth: null }), saveTrackingGradeLayout: (g, l, o) => saved.push({ g, l, o }) },
    Tracking: {
      data: {}, idKey: tz => tz,
      get: tz => (tz === '111' ? { status: 'green', notes: [] } : { status: null, notes: [] }),
      notes: tz => (tz === '111' ? [
        { id: 'n1', text: 'שיחה', author: 'רות', createdAt: 1700000000000 },
        { id: 'n2', text: 'מעקב', author: 'רות', createdAt: 1700000001000 }
      ] : [])
    },
    SadinView: {
      trackingRows: list => list.map(t => ({ t, subjects: t.tz === '111' ? new Map([['מתמטיקה', mathSubject]]) : new Map(), overall: null })),
      overallCell: () => ({ html: '', title: '' }),
      subjectCell: () => ''
    },
    Store: {
      trainees: new Map([
        ['111', { tz: '111', name: 'אורי', gradeKey: 'יב', classKey: 'יב1', inRoster: true }],
        ['222', { tz: '222', name: 'דנה', gradeKey: 'יב', classKey: 'יב1', inRoster: true }]
      ]),
      groups: new Map(), missed: [],
      groupsOf: () => [],
      activeCurrentOf: tz => (tz === '111' ? mathSubject.entries : []), attemptsOf: () => []
    },
    BagrutFacts: { combinedSheetFacts: t => ({ tz: t.tz, subjects: [{ id: 'hebrew', name: 'עברית', comps: [] }], majors: [], internals: [], foreignCodes: [] }) }
  };
  ctx.window = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('js/views/combinedSheet.js'), ctx);
  vm.runInContext(read('js/views/trackingView.js'), ctx);

  const app = {
    state: {
      filters: { grade: 'יב', cls: 'all' },
      tracking: { viewMode: 'grade', sheetMode: 'combined', sheet: true, sort: 'combined:bag:core:hebrew', sortDir: 'desc' }
    },
    toast() {}, requireEdit: () => true
  };
  ctx.Vault30 = { isAvailable: () => true, useVault30: true, syncTimeLabel: () => '21:39', setUseVault30(v) { this.useVault30 = !!v; } };
  ctx.TrackingView.bind(app, docTarget);
  // שם הטאב הרשמי "סדין ציונים" (ללא "ניסוי"), סדר RTL ['combined', 'none'], וברירת מחדל 'combined' עם מחלקת active
  const defaultApp = {
    state: {
      filters: { grade: 'יב', cls: 'all' },
      tracking: { viewMode: 'grade', sort: 'class', sortDir: 'asc' }
    },
    toast() {}, requireEdit: () => true
  };
  ctx.TrackingView.render(defaultApp);
  const tabMatches = [...renderedHtml.matchAll(/<button[^>]*data-tracking-mode="([^"]+)"[^>]*>([^<]+)<\/button>/g)];
  assert.deepStrictEqual(tabMatches.map(m => m[1]), ['combined', 'none'], 'סדר טאבים RTL: סדין ציונים והערות מעקב בלבד');
  assert.strictEqual(tabMatches[0][2], 'סדין ציונים', 'שם הטאב עודכן ל-סדין ציונים');
  assert.strictEqual(tabMatches[1][2], 'הערות מעקב', 'טאב שני הוא הערות מעקב');
  assert.ok(!renderedHtml.includes('ניסוי'), 'הוסרה התווית ניסוי');
  assert.ok(/data-tracking-mode="combined"/.test(tabMatches[0][0]) && /\bactive\b/.test(tabMatches[0][0]) && /aria-pressed="true"/.test(tabMatches[0][0]), 'בכניסה רגילה combined הוא הטאב הפעיל עם class active');

  // הקוד של current / bagrut נשאר שמור ופועל כשהוא מופעל ישירות ב-sheetMode מפורש; ל-none הכפתור עדיין פעיל בסרגל
  ['current', 'bagrut', 'none'].forEach(explicitMode => {
    defaultApp.state.tracking.sheetMode = explicitMode;
    ctx.TrackingView.render(defaultApp);
    if (explicitMode === 'none') {
      const activeTab = [...renderedHtml.matchAll(/<button[^>]*data-tracking-mode="([^"]+)"[^>]*>/g)]
        .filter(m => /aria-pressed="true"/.test(m[0]))
        .map(m => m[1]);
      assert.deepStrictEqual(activeTab, ['none'], 'ניווט מפורש ל-none מסמן את טאב הערות מעקב כפעיל');
    } else if (explicitMode === 'current') {
      assert.ok(renderedHtml.includes('tracking-sheet-open') && !renderedHtml.includes('tracking-combined-open'), 'מצב current מפורש ממשיך לרנדר את הטבלה השמורה');
    } else if (explicitMode === 'bagrut') {
      assert.ok((renderedHtml.includes('tracking-bagrut-open') || renderedHtml.includes('tracking-bagrut-empty-mode')) && !renderedHtml.includes('tracking-combined-open'), 'מצב bagrut מפורש ממשיך לרנדר את מצב הבגרות השמור');
    }
  });

  // בסיידבר ב-index.html, סדין שכבתי ומיפוי מקצוע לבגרות ממוקמים בין כיתות אם לבין התאמות, ושולחן קבוצות נמצא בקבוצת כלי עזר
  const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const homeroomsIdx = indexHtml.indexOf('id="tab-homerooms"');
  const trackingIdx = indexHtml.indexOf('id="tab-tracking"');
  const bagrutPrepIdx = indexHtml.indexOf('id="tab-bagrutPrep"');
  const accommodationsIdx = indexHtml.indexOf('id="tab-accommodations"');
  const groupDeskIdx = indexHtml.indexOf('id="tab-groupDesk"');
  assert.ok(homeroomsIdx > -1 && trackingIdx > -1 && bagrutPrepIdx > -1 && accommodationsIdx > -1 && groupDeskIdx > -1, 'כל חמשת כפתורי הניווט קיימים בסיידבר');
  assert.ok(homeroomsIdx < trackingIdx && trackingIdx < bagrutPrepIdx && bagrutPrepIdx < accommodationsIdx && accommodationsIdx < groupDeskIdx, 'סדר הסיידבר: כיתות אם → סדין שכבתי → מיפוי מקצוע לבגרות → התאמות → שולחן קבוצות');

  // אתחול ברירת מחדל ב-app.js הוא combined (ולא current), ושחזור state שמור ישן (current/bagrut) מומר ל-combined
  const appSrc = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8');
  assert.ok(/tracking:\s*\{[^\r\n]*sheetMode:\s*'combined'/.test(appSrc), 'ברירת המחדל של App.state.tracking.sheetMode היא combined');
  assert.ok(/savedTracking\.sheetMode === 'current' \|\| savedTracking\.sheetMode === 'bagrut'/.test(appSrc) && /savedTracking\.sheetMode = 'combined'/.test(appSrc), 'שחזור state שמור ישן ממיר current/bagrut ל-combined');

  ctx.TrackingView.render(app);

  // Split Pane: 3 פאנלים + מחיצה אנכית נגררת + אותו סדר data-tz בכל הפאנלים
  assert.ok(renderedHtml.includes('data-cs-pane="pinned"') && renderedHtml.includes('data-cs-pane="current"') && renderedHtml.includes('data-cs-pane="bagrut"'), '3 פאנלים ב-Split Pane');
  assert.ok(renderedHtml.includes('cs-split-handle') && renderedHtml.includes('data-cs-split-handle'), 'מחיצה אנכית נגררת');
  assert.ok(renderedHtml.includes('cs-col-resizer') && renderedHtml.includes('data-cs-col-resize="__name"'), 'ידית רוחב עמודה לחניך');
  assert.ok(renderedHtml.includes('data-cs-col-resize="cur:מתמטיקה"') && renderedHtml.includes('data-cs-col-resize="bag:core:hebrew"'), 'ידיות רוחב לעמודות שוטף ובגרות');
  assert.ok(renderedHtml.includes('cs-person-wrap') && renderedHtml.includes('cs-person-sub'));

  const paneTzs = name => {
    const start = renderedHtml.indexOf(`data-cs-pane="${name}"`);
    const slice = renderedHtml.slice(start, renderedHtml.indexOf('</table>', start));
    return [...slice.matchAll(/<tr[^>]*\sdata-tz="([^"]+)"/g)].map(m => m[1]);
  };
  assert.deepStrictEqual(paneTzs('pinned'), ['111', '222']);
  assert.deepStrictEqual(paneTzs('current'), ['111', '222']);
  assert.deepStrictEqual(paneTzs('bagrut'), ['111', '222']);

  // ניקוי UI: אין מקרא שוטף · בגרות, אין בורר select של מיקוד מקצוע בסרגל העליון, שני מתגי 30% מאוחדים
  assert.ok(!renderedHtml.includes('cs-legend'), 'הוסר מקרא שוטף · בגרות');
  assert.ok(!renderedHtml.includes('data-combined-focus') && !renderedHtml.includes('cs-focus-select'), 'הוסר בורר מיקוד מקצוע מהסרגל העליון');
  assert.ok(renderedHtml.includes('cs-30-toggles') && renderedHtml.includes('data-combined-act="toggleVault30"'), 'זוג מתגי 30% מאוחד');
  assert.ok(!renderedHtml.includes('vault30OpenImport') && !renderedHtml.includes('21:39'), 'ללא שעה וללא קישור ניהול כספת במצב combined');
  const toggleBtnCount = (renderedHtml.match(/class="cs-30-toggle-btn"/g) || []).length;
  assert.strictEqual(toggleBtnCount, 2, 'שני מתגי ה-30% חולקים את אותו class אחיד');
  // 2 עמודות נעוצות בלבד ב-combined (רמזור | חניך), ללא עמודת הערות נפרדת; אייקון עיפרון מוטמע בתא חניך + בלוק צבע מלא
  const pinnedSlice = renderedHtml.slice(renderedHtml.indexOf('data-cs-pane="pinned"'), renderedHtml.indexOf('</table>', renderedHtml.indexOf('data-cs-pane="pinned"')));
  assert.ok(!pinnedSlice.includes('tracking-pin-notes') && !pinnedSlice.includes('cs-pin-notes-th'), 'הוסרה עמודת ההערות הנפרדת ב-combined');
  assert.ok(pinnedSlice.includes('cs-notes-pop cs-notes-has') && pinnedSlice.includes('<span class="cs-notes-count">2</span>'), 'חניך עם הערות מציג עיפרון ומונה הערות');
  assert.ok(pinnedSlice.includes('cs-notes-pop cs-notes-zero') && !pinnedSlice.includes('<span class="cs-notes-count">0</span>'), 'חניך ללא הערות מציג עיפרון בלבד ללא הספרה 0');
  assert.ok(pinnedSlice.includes('tracking-pin tracking-pin-light tracking-tint tracking-green') && pinnedSlice.includes('tracking-pin tracking-pin-name tracking-tint tracking-green'), 'רמזור וחניך מקבלים בלוק צבע מלא ב-הכול');
  // אין כפתורי ⇅ ואין תגיות בגרות/שוטף כפולות בכותרות עמודות של combined, ורק העמודה הממוינת מציגה חץ כיוון
  assert.ok(!renderedHtml.includes('⇅'), 'אין כפתורי ⇅ ב-combined');
  assert.ok(!renderedHtml.includes('cs-tag-cur') && !renderedHtml.includes('cs-tag-bag'), 'הוסרו תגיות שוטף/בגרות הכפולות מכותרות העמודות');
  assert.strictEqual((renderedHtml.match(/class="cs-sort-arrow"/g) || []).length, 1, 'חץ כיוון אחד בלבד על העמודה הממוינת');
  // אייקון זכוכית מגדלת מופיע על מקצועות בגרות הניתנים למיקוד בלבד (לא על שוטף / פנימיים / חריגים)
  assert.ok(renderedHtml.includes('class="cs-zoom-btn" data-combined-act="focus" data-combined-val="core:hebrew"'), 'זכוכית מגדלת על עמודת בגרות הניתנת למיקוד');
  assert.ok(!renderedHtml.includes('data-combined-val="bag:internals"') && !renderedHtml.includes('data-combined-val="bag:foreign"'), 'ללא זכוכית מגדלת על פנימיים/חריגים');
  const curPaneSlice = renderedHtml.slice(renderedHtml.indexOf('data-cs-pane="current"'), renderedHtml.indexOf('data-cs-pane="bagrut"'));
  assert.ok(!curPaneSlice.includes('cs-zoom-btn'), 'ללא זכוכית מגדלת בעמודות שוטף');

  // כפתור הסתר (.cs-hide-col-btn) מופיע רק על עמודות שוטף בתצוגת הכול (לא על בגרות / לא במיקוד / לא בטאבים מוקפאים)
  assert.ok(curPaneSlice.includes('class="cs-hide-col-btn" data-combined-act="hideCurCol" data-combined-val="cur:מתמטיקה"'), 'עין-חצויה על עמודת שוטף ב-הכול');
  const bagPaneSlice = renderedHtml.slice(renderedHtml.indexOf('data-cs-pane="bagrut"'));
  assert.ok(!bagPaneSlice.includes('cs-hide-col-btn'), 'ללא כפתור הסתר בעמודות בגרות');
  assert.ok(!renderedHtml.includes('cs-hidden-cur-pill'), 'כשאין עמודות מוסתרות אין גלולת מוסתרות (N)');

  // הסתרת עמודה שהטבלה ממוינת לפיה -> fallback בטוח ל-class, הצגת מוסתרות (N), ושמירת header כשכל השוטף מוסתר
  app.state.tracking.sort = 'combined:cur:מתמטיקה';
  app.state.tracking.sortDir = 'desc';
  ctx.TrackingView.combinedAction(app, { dataset: { combinedAct: 'hideCurCol', combinedVal: 'cur:מתמטיקה' } });
  assert.deepStrictEqual(J(app.state.tracking.combinedHiddenCurrent), ['cur:מתמטיקה']);
  assert.strictEqual(app.state.tracking.sort, 'class', 'מיון לפי עמודה שהוסתרה חוזר ל-class');
  assert.strictEqual(app.state.tracking.sortDir, 'asc');
  assert.deepStrictEqual(J(saved[saved.length - 1].l.combinedHiddenCurrent), ['cur:מתמטיקה'], 'נשמר ב-combinedHiddenCurrent');
  assert.ok(renderedHtml.includes('cs-hidden-cur-pill') && renderedHtml.includes('מוסתרות (1)'), 'מוצגת גלולת מוסתרות (1)');
  assert.ok(renderedHtml.includes('cs-cur-super-inner') && renderedHtml.includes('« קפל'), 'פס הראש הכחול נשאר גלוי גם כשכל עמודות השוטף הוסתרו');
  assert.ok(renderedHtml.includes('data-combined-act="unhideCurCol" data-combined-val="cur:מתמטיקה"'), 'כפתור שחזור בודד בפופאובר');
  assert.ok(renderedHtml.includes('data-combined-act="unhideAllCurCols"') && renderedHtml.includes('הצג הכול'), 'כפתור הצג הכול בפופאובר');

  // שחזור עמודה בודדת
  ctx.TrackingView.combinedAction(app, { dataset: { combinedAct: 'unhideCurCol', combinedVal: 'cur:מתמטיקה' } });
  assert.deepStrictEqual(J(app.state.tracking.combinedHiddenCurrent), []);
  assert.ok(!renderedHtml.includes('cs-hidden-cur-pill'));
  assert.ok(renderedHtml.includes('data-cs-col-th="cur:מתמטיקה"'));

  // הסתרה ושחזור דרך "הצג הכול"
  ctx.TrackingView.combinedAction(app, { dataset: { combinedAct: 'hideCurCol', combinedVal: 'cur:מתמטיקה' } });
  assert.ok(renderedHtml.includes('מוסתרות (1)'));
  ctx.TrackingView.combinedAction(app, { dataset: { combinedAct: 'unhideAllCurCols' } });
  assert.deepStrictEqual(J(app.state.tracking.combinedHiddenCurrent), []);
  assert.ok(!renderedHtml.includes('cs-hidden-cur-pill'));

  // כניסה למיקוד דרך זכוכית המגדלת: אינה משנה מיון, מציגה "סדין מציץ ברקע" מטושטש + גלולת חזרה ללא Esc, ו-Escape אינו סוגר מיקוד
  const sortBeforeZoom = app.state.tracking.sort;
  ctx.TrackingView.combinedAction(app, { dataset: { combinedAct: 'focus', combinedVal: 'core:hebrew' } });
  assert.ok(!renderedHtml.includes('cs-hide-col-btn'), 'ללא כפתור הסתר במיקוד מקצוע');
  assert.strictEqual(app.state.tracking.combinedFocus, 'core:hebrew');
  assert.strictEqual(app.state.tracking.sort, sortBeforeZoom, 'כניסה למיקוד אינה משנה את המיון');
  assert.ok(!renderedHtml.includes('data-cs-split-shell'), 'אין Split Pane במיקוד מקצוע');
  assert.ok(!renderedHtml.includes('tracking-pin-notes'), 'אין עמודת הערות נפרדת גם במיקוד מקצוע');
  assert.ok(renderedHtml.includes('tracking-pin tracking-pin-light tracking-tint tracking-green') && renderedHtml.includes('tracking-pin tracking-pin-name tracking-tint tracking-green'), 'בלוק צבע מלא ל-רמזור | חניך גם במיקוד מקצוע');
  assert.ok(renderedHtml.includes('class="cs-focus-backdrop" data-combined-act="focusClear" role="button" tabindex="0"'), 'אזור הסדין המציץ ברקע לחיץ להחזרה להכול');
  assert.ok(renderedHtml.includes('class="tracking-table cs-table cs-backdrop-table" aria-hidden="true"') && renderedHtml.includes('cs-backdrop-veil'), 'טבלת רקע מטושטשת עם aria-hidden וכיסוי חלבי');
  const backdropSlice = renderedHtml.slice(renderedHtml.indexOf('class="cs-focus-backdrop"'));
  assert.ok(renderedHtml.includes('cs-backdrop-cue') && renderedHtml.includes('לחצו לחזרה לטבלה המלאה') && renderedHtml.includes('בכל מקום על הרקע') && !renderedHtml.includes('cs-backdrop-pill') && !renderedHtml.includes('cs-focus-back-arrow') && !backdropSlice.includes('→'), 'חיווי טקסטואלי נקי ללא חץ וללא צורת כפתור על הרקע המטושטש');
  assert.ok(!renderedHtml.includes('Esc') && !renderedHtml.includes('<kbd>'), 'הוסרה לחלוטין הכוונת Esc ממיקוד המקצוע');
  assert.ok(!backdropSlice.includes('>עברית<'), 'טבלת הרקע אינה כוללת את המקצוע הממוקד הנוכחי');
  let prevented = false;
  (listeners.get('keydown') || []).forEach(fn => fn({
    key: 'Escape', target: { matches: () => false }, preventDefault: () => { prevented = true; }
  }));
  assert.strictEqual(prevented, false, 'לחיצת Escape אינה חוסמת או מוציאה ממיקוד מקצוע');
  assert.strictEqual(app.state.tracking.combinedFocus, 'core:hebrew', 'מקש Escape משאיר את מיקוד המקצוע פתוח');
  // יציאה מסודרת בקליק על האזור המטושטש (.cs-focus-backdrop)
  ctx.TrackingView.combinedAction(app, { dataset: { combinedAct: 'focusClear' } });
  assert.strictEqual(app.state.tracking.combinedFocus, '', 'קליק על האזור המטושטש מחזיר להכול');
  assert.ok(!renderedHtml.includes('cs-focus-backdrop'));

  // בדיקת טאב מוקפא (current): עמודת הערות הנפרדת נשמרת ללא שינוי וללא cs-hide-col-btn
  app.state.tracking.sheetMode = 'current';
  ctx.TrackingView.render(app);
  assert.ok(renderedHtml.includes('tracking-pin-notes'), 'עמודת הערות נשארת ללא שינוי בטאב ציונים שוטפים המוקפא');
  assert.ok(!renderedHtml.includes('cs-hide-col-btn'), 'ללא cs-hide-col-btn בטאב current המוקפא');
  app.state.tracking.sheetMode = 'combined';
  ctx.TrackingView.render(app);

  // פאנל שוטף מרונדר עם כפתור « קפל; פאנל בגרות הוא הגולל האופקי היחיד
  assert.ok(renderedHtml.includes('cs-cur-collapse-btn') && renderedHtml.includes('« קפל'), 'כפתור קפל בכותרת-העל של שוטף');
  assert.ok(renderedHtml.includes('data-combined-act="toggleCurrentCollapse"'));

  // קיפול ציונים שוטפים: מציג פס פתיחה צר, מסתיר cs-split-handle, שומר סדר data-tz זהה בנעוץ ובבגרויות (ללא כתיבה ל-Firestore)
  const savedBeforeCollapse = saved.length;
  ctx.TrackingView.combinedAction(app, { dataset: { combinedAct: 'toggleCurrentCollapse' } });
  assert.strictEqual(app.state.tracking.combinedCurCollapsed, true);
  assert.strictEqual(saved.length, savedBeforeCollapse, 'מצב קיפול הוא זמני בסשן ולא נכתב ל-Firestore');
  assert.ok(renderedHtml.includes('cs-pane-cur-collapsed') && renderedHtml.includes('cs-cur-expand-strip'), 'פס פתיחה צר מוצג במצב מקופל');
  assert.ok(!renderedHtml.includes('data-cs-split-handle'), 'מחיצת split מוסתרת כשהשוטף מקופל');
  assert.deepStrictEqual(paneTzs('pinned'), ['111', '222']);
  assert.deepStrictEqual(paneTzs('bagrut'), ['111', '222']);
  // פתיחה חזרה
  ctx.TrackingView.combinedAction(app, { dataset: { combinedAct: 'toggleCurrentCollapse' } });
  assert.strictEqual(app.state.tracking.combinedCurCollapsed, false);
  assert.ok(renderedHtml.includes('data-cs-split-handle'), 'מחיצת split חוזרת לאחר פתיחה');

  // סקיילינג פרופורציונלי של עמודות שוטף (46..180px לעמודה, חסם maxTotal ששומר לפחות 240px לבגרויות)
  const sCols = [{ key: 'cur:א', width: 60 }, { key: 'cur:ב', width: 100 }];
  const sUp = CombinedSheet.scaleCurrentWidths(sCols, { 'cur:א': 60, 'cur:ב': 100 }, 240, 400);
  assert.strictEqual(sUp.total, 240);
  assert.ok(sUp.widths['cur:א'] < sUp.widths['cur:ב'], 'סקיילינג שומר על פרופורציה');
  const sMin = CombinedSheet.scaleCurrentWidths(sCols, { 'cur:א': 60, 'cur:ב': 100 }, 40, 400);
  assert.deepStrictEqual(J(sMin.widths), { 'cur:א': 46, 'cur:ב': 46 }, 'גבול תחתון 46px לעמודה');
  const sMax = CombinedSheet.scaleCurrentWidths(sCols, { 'cur:א': 60, 'cur:ב': 100 }, 600, 400);
  assert.deepStrictEqual(J(sMax.widths), { 'cur:א': 180, 'cur:ב': 180 }, 'גבול עליון 180px לעמודה');
  const sCap = CombinedSheet.scaleCurrentWidths(sCols, { 'cur:א': 60, 'cur:ב': 100 }, 360, 200);
  assert.strictEqual(sCap.total, 200, 'מכבד maxTotal כדי להשאיר לפחות 240px לבגרויות');

  // דאבל-קליק על המחיצה מאפס רק את עמודות השוטף ושומר על חניך ובגרויות
  app.state.tracking.combinedColWidths = { 'cur:מתמטיקה': 130, __name: 220, 'bag:core:hebrew': 140 };
  app.state.tracking.combinedSplitPx = 310;
  (listeners.get('dblclick') || []).forEach(fn => fn({
    target: { closest: sel => (sel === '[data-cs-split-handle]' ? {} : null) },
    preventDefault() {}, stopPropagation() {}
  }));
  assert.deepStrictEqual(J(app.state.tracking.combinedColWidths), { __name: 220, 'bag:core:hebrew': 140 }, 'איפוס מחיצה מאפס שוטף בלבד');
  assert.strictEqual(app.state.tracking.combinedSplitPx, null);

  // גרירת .cs-split-handle עם מפתח שמכיל גרשיים (cur:תנ"ך) — ללא SyntaxError ושינוי רוחב בפועל
  const colTanach = { dataset: { csColCol: 'cur:תנ"ך' }, style: { width: '76px' } };
  const fakeCurTable = { querySelectorAll: () => [colTanach], style: { width: '76px' } };
  const fakeCurPane = { querySelector: () => fakeCurTable, style: { width: '76px' } };
  const fakeBagPane = { offsetHeight: 400, clientHeight: 400, scrollTop: 0, addEventListener() {}, style: {} };
  const fakePinnedPane = { getBoundingClientRect: () => ({ width: 298 }), scrollTop: 0, style: {} };
  const fakeShell = {
    clientWidth: 1200,
    style: { setProperty() {} },
    classList: { add() {}, remove() {} },
    querySelector: sel => sel.includes('current') ? fakeCurPane : sel.includes('bagrut') ? fakeBagPane : fakePinnedPane
  };
  let capturedId = null;
  const fakeHandle = {
    closest: () => fakeShell,
    setPointerCapture: id => { capturedId = id; },
    releasePointerCapture() {}
  };
  const docEvs = new Map();
  const prevDocAdd = ctx.document.addEventListener;
  const prevDocRem = ctx.document.removeEventListener;
  ctx.document.addEventListener = (ev, fn) => docEvs.set(ev, fn);
  ctx.document.removeEventListener = ev => docEvs.delete(ev);
  app._combinedModel = { curColumns: [{ key: 'cur:תנ"ך', width: 76 }] };
  (listeners.get('pointerdown') || []).forEach(fn => fn({
    button: 0, pointerId: 7, clientX: 500,
    target: { closest: sel => (sel === '[data-cs-split-handle]' ? fakeHandle : null) },
    preventDefault() {}, stopPropagation() {}
  }));
  assert.strictEqual(capturedId, 7, 'לוכד pointerId בגרירת המחיצה');
  assert.ok(typeof docEvs.get('pointermove') === 'function');
  docEvs.get('pointermove')({ clientX: 440 }); // 60px שמאלה -> מרחיב עמודת שוטף ל-136px
  assert.strictEqual(colTanach.style.width, '136px', 'רוחב עמודת cur:תנ"ך מתעדכן בלי SyntaxError');
  docEvs.get('pointerup')({ pointerId: 7 });
  assert.strictEqual(app.state.tracking.combinedColWidths['cur:תנ"ך'], 136, 'שומר רוחב מעודכן ב-combinedColWidths');
  assert.strictEqual(app.state.tracking.combinedSplitPx, null);
  // גרירת .cs-split-handle כשכל עמודות השוטף מוסתרות (0 עמודות גלויות) -> מעדכן combinedSplitPx בלי NaN
  const emptyColEl = { style: { width: '224px' } };
  const emptyCurTable = { querySelector: () => emptyColEl, querySelectorAll: () => [], style: { width: '224px' } };
  const emptyCurPane = { querySelector: () => emptyCurTable, getBoundingClientRect: () => ({ width: 224 }), style: { width: '224px' } };
  const emptyShell = {
    clientWidth: 1200,
    style: { setProperty() {} },
    classList: { add() {}, remove() {} },
    querySelector: sel => sel.includes('current') ? emptyCurPane : sel.includes('bagrut') ? fakeBagPane : fakePinnedPane
  };
  const emptyHandle = {
    closest: () => emptyShell,
    setPointerCapture() {},
    releasePointerCapture() {}
  };
  ctx.document.addEventListener = (ev, fn) => docEvs.set(ev, fn);
  ctx.document.removeEventListener = ev => docEvs.delete(ev);
  app._combinedModel = { curColumns: [], hiddenCurColumns: [{ key: 'cur:מתמטיקה', label: 'מתמטיקה' }] };
  (listeners.get('pointerdown') || []).forEach(fn => fn({
    button: 0, pointerId: 9, clientX: 500,
    target: { closest: sel => (sel === '[data-cs-split-handle]' ? emptyHandle : null) },
    preventDefault() {}, stopPropagation() {}
  }));
  docEvs.get('pointermove')({ clientX: 430 }); // 70px שמאלה -> 294px
  assert.strictEqual(emptyCurPane.style.width, '294px', 'גרירה עם 0 עמודות שוטף מרחיבה את הפאנל');
  assert.strictEqual(emptyColEl.style.width, '294px', 'רוחב עמודת השלד מתעדכן');
  docEvs.get('pointerup')({ pointerId: 9 });
  assert.strictEqual(app.state.tracking.combinedSplitPx, 294, 'שומר combinedSplitPx בלי NaN');
  ctx.document.addEventListener = prevDocAdd;
  ctx.document.removeEventListener = prevDocRem;

  // מעבר מקצוע מאפס את סינון המסלול (combinedFocusTrack)
  app.state.tracking.combinedFocus = 'core:english';
  app.state.tracking.combinedFocusTrack = '5';
  ctx.TrackingView.combinedAction(app, { dataset: { combinedAct: 'focus', combinedVal: 'core:math' } });
  assert.strictEqual(app.state.tracking.combinedFocusTrack, '', 'מעבר מקצוע מאפס סינון מסלול');

  // גרירת עמודות בתוך אותו פאנל בלבד (אי אפשר לגרור בגרות אל שוטף)
  ctx.TrackingView.reorderColumn(app, 'bag:core:hebrew', 'cur:מתמטיקה', 'before');
  assert.ok(!app.state.tracking.combinedOrder || app.state.tracking.combinedOrder.length === 0, 'לא ניתן לגרור עמודה בין פאנל בגרות לשוטף');

  // הורדה למטה + איפוס פריסה (מאפס order/hiddenCurrent/widths/split ושומר על manualDown/manualUp)
  ctx.TrackingView.combinedAction(app, { dataset: { combinedAct: 'demote', combinedVal: '111' } });
  assert.deepStrictEqual(J(saved[saved.length - 1].l.combinedManualDown), ['111']);
  app.state.tracking.combinedColWidths = { 'cur:מתמטיקה': 130, __name: 220 };
  app.state.tracking.combinedSplitPx = 310;
  app.state.tracking.combinedOrder = ['bag:major1', 'bag:core:hebrew'];
  app.state.tracking.combinedHiddenCurrent = ['cur:מתמטיקה'];
  ctx.TrackingView.render(app);
  assert.ok(renderedHtml.includes('איפוס פריסה') && renderedHtml.includes('data-combined-act="resetLayout"'));
  ctx.TrackingView.combinedAction(app, { dataset: { combinedAct: 'resetLayout' } });
  const resetPayload = saved[saved.length - 1].l;
  assert.deepStrictEqual(J(resetPayload.combinedOrder), []);
  assert.deepStrictEqual(J(resetPayload.combinedHiddenCurrent), []);
  assert.deepStrictEqual(J(resetPayload.combinedColWidths), {});
  assert.strictEqual(resetPayload.combinedSplitPx, null);
  assert.deepStrictEqual(J(resetPayload.combinedManualDown), ['111'], 'איפוס פריסה אינו נוגע בהורדה למטה');
  assert.ok(!renderedHtml.includes('איפוס פריסה'));
}

// ---------------------------------------------------------------------------
// 6b. storage.js: נרמול ושמירה תוספתית של combinedColWidths ו-combinedSplitPx
// ---------------------------------------------------------------------------
{
  const src = read('js/storage.js');
  const a = src.indexOf('  _normalizeTrackingGradeLayout(raw) {');
  const b = src.indexOf('  _readTrackingLayoutCache() {');
  const c = src.indexOf('  saveTrackingGradeLayout(grade, layout, opts = {}) {');
  const d = src.indexOf('  saveTrackingPinnedWidth(');
  assert.ok(a > 0 && b > a && c > b && d > c);
  const methods = `({${src.slice(a, b)}${src.slice(c, d)}})`;
  const prevUtil = globalThis.Util;
  globalThis.Util = { GRADE_KEYS: ['י', 'יא', 'יב'] };
  const store = (0, eval)(methods);
  if (prevUtil === undefined) delete globalThis.Util; else globalThis.Util = prevUtil;
  const cloudWrites = [];
  Object.assign(store, {
    _trackingLayout: null, _trackingLayoutTimers: {}, _wiping: false,
    identity: () => ({ email: 'a@b.c' }),
    trackingLayout() { return this._trackingLayout || { grades: {}, pinnedWidth: null }; },
    _writeTrackingLayoutCache() {},
    _firebase: { db: { collection: () => ({ doc: () => ({ set: payload => { cloudWrites.push(payload); return Promise.resolve(); } }) }) } }
  });

  const normalized = store._normalizeTrackingGradeLayout({
    columnOrder: ['avg'],
    combinedColWidths: { 'cur:מתמטיקה': 140, tiny: 12, huge: 999, bad: 'abc' },
    combinedSplitPx: 330.6
  });
  assert.deepStrictEqual(J(normalized.combinedColWidths), { 'cur:מתמטיקה': 140, tiny: 44, huge: 320 });
  assert.strictEqual(normalized.combinedSplitPx, 331);
  assert.strictEqual(store._normalizeTrackingGradeLayout({ combinedSplitPx: null }).combinedSplitPx, null);
  assert.ok(!('combinedSplitPx' in store._normalizeTrackingGradeLayout({ combinedSplitPx: -5 })));

  // שמירה של combined ואז שמירת טאב רגיל לא דורסת את combinedColWidths/combinedSplitPx
  store.saveTrackingGradeLayout('יב', { combinedColWidths: { __name: 210 }, combinedSplitPx: 290 }, { immediate: true });
  store.saveTrackingGradeLayout('יב', { columnOrder: ['avg'], sort: 'status' }, { immediate: true });
  const kept = store.trackingLayout().grades['יב'];
  assert.deepStrictEqual(J(kept.combinedColWidths), { __name: 210 });
  assert.strictEqual(kept.combinedSplitPx, 290);
  assert.ok(!('combinedColWidths' in cloudWrites[1].grades['יב']), 'שמירת שוטף בענן לא נוגעת ב-combinedColWidths');
  assert.ok(!('combinedSplitPx' in cloudWrites[1].grades['יב']), 'שמירת שוטף בענן לא נוגעת ב-combinedSplitPx');
}

// ---------------------------------------------------------------------------
// 7. אינווריאנטי קוד מקור: אפס חישובים מקומיים, אפס פסים, רוחב מדויק ללא חיתוך רמזור
// ---------------------------------------------------------------------------
{
  const cs = read('js/views/combinedSheet.js');
  assert.ok(!cs.includes('weightedWithZeroInternal'), 'אסור חישוב 0 ל-30% מקומי');
  assert.ok(!cs.includes('buildMajorComps'), 'אסור בניית רכיבי מגמה מקומית — משתמשים ב-BagrutView.majorExamsFor');
  assert.ok(!cs.includes('לא ניגש'), 'ללא תווית לא ניגש');

  const css = read('css/style.css');
  const block = css.slice(css.indexOf('סדין ציונים — Split Pane'));
  assert.ok(/\.cs-tl-high\s*\{\s*background:\s*#6bd968;/.test(block) && /\.cs-tl-mid\s*\{\s*background:\s*#fb923c;/.test(block) && /\.cs-tl-low\s*\{\s*background:\s*#dc2626;\s*color:\s*#ffffff;/.test(block), 'תאי ציון מלאים במילוי אחיד עם אדום אמיתי #dc2626 וטקסט לבן');
  assert.ok(/\.cs-ml-green\s*\{[^}]*repeating-linear-gradient\(-45deg,\s*rgba\(107,\s*217,\s*104,/.test(block) && /\.cs-ml-orange\s*\{[^}]*repeating-linear-gradient\(-45deg,\s*rgba\(251,\s*146,\s*60,/.test(block) && /\.cs-ml-red\s*\{[^}]*repeating-linear-gradient\(-45deg,\s*rgba\(220,\s*38,\s*38,/.test(block), 'רמזור ידני משתמש בקווקוו אלכסוני בגווני הרמזור המדויקים כולל אדום #dc2626');
  assert.ok(/tracking-pin\.tracking-tint\.tracking-red\s*\{\s*background:\s*#dc2626\s*!important;\s*color:\s*#ffffff;/.test(block), 'בלוק רמזור אדום נעוץ בצבע #dc2626 וטקסט לבן');
  assert.ok(/is-combined-mode\s+\.tracking-filter\.tracking-red\s*\{[^}]*background:\s*#dc2626;[^}]*color:\s*#ffffff;/.test(block), 'כפתור סינון אדום בסרגל תחום ל-combined בלבד');
  assert.ok(css.includes('.tracking-filter.tracking-red { background:#f87171; border-color:#dc2626; color:#450a0a; font-weight:700; }'), 'הטאבים הישנים נשארים ללא שינוי');
  assert.ok(/\.cs-hidden-cur-pill,\s*\.cs-hidden-cols-btn\s*\{[^}]*background:\s*#ffffff;[^}]*color:\s*#1e3a5f;/.test(block), 'כפתור מוסתרות (N) בניגודיות חדה');
  assert.ok(/\.cs-hidden-cur-body\s*\{[^}]*position:\s*fixed;[^}]*background:\s*#ffffff;[^}]*color:\s*#0f172a;/.test(block), 'פופאובר השחזור ב-position: fixed עם רקע לבן וטקסט כהה מפורש');
  assert.ok(/\.cs-hidden-cur-item\s*\{[^}]*background:\s*#ffffff;[^}]*color:\s*#0f172a;/.test(block), 'כפתורי הפריטים בפופאובר השחזור בצבע כהה מפורש');
  assert.ok(/\.cs-cur-super-inner\s*\{[^}]*white-space:\s*nowrap;/.test(block), 'כותרת ציונים שוטפים נעולה בשורה אחת');
  assert.ok(!block.includes('#f87171') && !block.includes('248, 113, 113'), 'אין שאריות של האדום הוורדרד בתצוגת combined');
  assert.ok(!block.includes('width: max(100%,'), 'רוחב טבלה מדויק ללא מתיחת עמודות נעוצות');
  assert.ok(!block.includes('.cs-legend'), 'הוסר CSS יתום של מקרא שוטף · בגרות');
  assert.ok(/\.cs-pane-cur\s*\{[^}]*overflow-x:\s*hidden/.test(block), 'חלונית שוטף מוקפאת ללא גלילה אופקית');
  assert.ok(/\.cs-pane-bag\s*\{[^}]*overflow-x:\s*auto/.test(block) && /\.cs-pane-bag\s*\{[^}]*min-width:\s*240px/.test(block), 'פאנל בגרות הוא הגולל האופקי היחיד עם min-width 240px');
  assert.ok(/\.cs-split-shell\s*\{[^}]*width:\s*100%/.test(block), 'מיכל Split Pane תחום ב-100% למניעת חיתוך רמזור');
  assert.ok(block.includes('.cs-cur-tooltip') && block.includes('unicode-bidi: isolate'));
  assert.ok(CombinedSheet.renderSim100Toggle({ combinedSim100: false }).includes('הוסף ציון 100 ב-30%'));
}

// ---------------------------------------------------------------------------
// 8. אינטגרציה מול BagrutEngine / BagrutPolicies / BagrutFacts / Vault30 האמיתיים:
//    מאמת ש-"הוסף ציון 100 ב-30%" מפעיל fullMode: true + sim100: true בדיוק כמו
//    זכאות לבגרות, ושסדר הקדימות משו"ב > כספת 30% > 100 מדומה נשמר 1:1.
// ---------------------------------------------------------------------------
{
  const storage = new Map();
  const trainees = new Map([
    ['000001001', { tz: '000001001', name: 'אורי לוי', gradeKey: 'יב', classKey: 'יב1', inRoster: true }],
    ['000001002', { tz: '000001002', name: 'נועה כהן', gradeKey: 'יב', classKey: 'יב1', inRoster: true }]
  ]);
  const bagrutMap = new Map([
    // עברית 70% (11281) = 80, ללא 30% (11283); היסטוריה 70% (22261) = 70, ללא 30% (22283)
    ['000001001', new Map([
      ['11281', { kind: 'num', num: 80, code: '11281' }],
      ['22261', { kind: 'num', num: 70, code: '22261' }]
    ])],
    // תלמידה נוספת עם עברית 70% = 80 ו-30% רשמי במשו"ב = 60
    ['000001002', new Map([
      ['11281', { kind: 'num', num: 80, code: '11281' }],
      ['11283', { kind: 'num', num: 60, code: '11283' }]
    ])]
  ]);
  const Store = {
    version: 1,
    trainees,
    groups: new Map(),
    missed: [],
    loaded: { bagrut: true, groups: false, grades: false },
    _cohortCache: new Map(),
    bagrutBest(tz, codes) {
      const m = bagrutMap.get(String(tz));
      if (!m) return null;
      for (const c of codes) {
        const key = String(c).replace(/^0+(?=\d)/, '');
        if (m.has(key)) return m.get(key);
      }
      return null;
    },
    attemptsOf(tz) {
      if (tz === '000001001') {
        return [
          { code: '11281', submission: '78', exam: '82', final: '80', cls: { kind: 'num', num: 80 } },
          { code: '22261', submission: '70', exam: '70', final: '70', cls: { kind: 'num', num: 70 } }
        ];
      }
      return [];
    },
    groupsOf() { return []; },
    groupsLoaded() { return false; },
    activeCurrentOf() { return []; }
  };
  const win = {
    localStorage: {
      getItem: k => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(String(k), String(v)),
      removeItem: k => storage.delete(k)
    },
    dispatchEvent() {}
  };
  win.window = win;
  const sb = {
    window: win, globalThis: null, localStorage: win.localStorage,
    CustomEvent: function CustomEvent(t, i) { this.type = t; this.detail = i && i.detail; },
    Store, Parser: { roundWeightedScore: (a, b, w) => Math.round(a * w + b * (1 - w)) }, console
  };
  sb.globalThis = sb;
  vm.createContext(sb);
  const load = rel => vm.runInContext(read(rel), sb, { filename: rel });
  load('js/config.js');
  vm.runInContext('Config.load();', sb);
  load('js/vault30.js');
  load('js/bagrutFacts.js');
  load('js/bagrutPolicies.js');
  load('js/bagrutEngine.js');
  load('js/views/combinedSheet.js');

  const g = vm.runInContext('({ Config, Vault30, BagrutEngine, CombinedSheet: window.CombinedSheet })', sb);
  const list = [...trainees.values()];

  // 8a. sim100 כבוי -> זהה 1:1 לפלט BagrutEngine (בלי 100 מדומה), תוך אימות ש-CombinedSheet לא קורא כלל ל-BagrutEngine.evaluate
  const offEv = g.BagrutEngine.evaluate('000001001', { fullMode: true, useCurrent: false, ignoreInternals: false, sim100: false, useVault30: false });
  const onEv = g.BagrutEngine.evaluate('000001001', { fullMode: true, useCurrent: false, ignoreInternals: false, sim100: true, useVault30: false });
  const origEval = g.BagrutEngine.evaluate;
  g.BagrutEngine.evaluate = () => { throw new Error('CombinedSheet must rely on BagrutFacts only, never BagrutEngine.evaluate'); };
  try {
  const offModel = g.CombinedSheet.buildModel(list, 'יב', { combinedSim100: false });
  assert.strictEqual(offEv.subjects.find(s => s.id === 'hebrew').final, null);
  assert.strictEqual(offModel.rowsByTz.get('000001001').bagCells.get('core:hebrew').displayText, '—');
  assert.strictEqual(offModel.rowsByTz.get('000001001').bagCells.get('core:history').displayText, '—');

  // 8b. sim100 דולק -> 80*0.7 + 100*0.3 = 86 (עברית), 70*0.7 + 100*0.3 = 79 (היסטוריה), זהה 1:1 לזכאות לבגרות
  const onModel = g.CombinedSheet.buildModel(list, 'יב', { combinedSim100: true });
  assert.strictEqual(Math.round(onEv.subjects.find(s => s.id === 'hebrew').final), 86);
  assert.strictEqual(Math.round(onEv.subjects.find(s => s.id === 'history').final), 79);
  assert.strictEqual(onModel.rowsByTz.get('000001001').bagCells.get('core:hebrew').displayText, '86');
  assert.strictEqual(onModel.rowsByTz.get('000001001').bagCells.get('core:history').displayText, '79');
  // במשו"ב רשמי (000001002: 80*0.7 + 60*0.3 = 74) -> משו"ב גובר על sim100
  assert.strictEqual(onModel.rowsByTz.get('000001002').bagCells.get('core:hebrew').displayText, '74');

  // במיקוד מקצוע: עמודת 30% מציגה 100 עם חיווי סימולציה וסופי מקצוע 86
  const focusOn = g.CombinedSheet.buildModel(list, 'יב', { combinedSim100: true, combinedFocus: 'core:hebrew' });
  const focusHtml = g.CombinedSheet.renderRowCells(focusOn, list[0]);
  assert.ok(focusHtml.includes('cs-sim-val') && focusHtml.includes('>86<') && !focusHtml.includes('title='));
  const int30Tip = g.CombinedSheet.getTooltipHtml(focusOn, '000001001', 'sub', 'core:hebrew', 'int30');
  assert.ok(int30Tip.includes('100 סימולציה') && int30Tip.includes('>100<'));

  // 8c. כספת 30% (ציון 90 בעברית) גוברת על sim100: 80*0.7 + 90*0.3 = 83
  g.Vault30.applyRaw({
    configured: true,
    spreadsheetId: 'vault_1',
    rows: [{ subject: 'עברית', sheetId: 1, rowNum: 2, tzRaw: '000001001', scoreRaw: '90', note: 'כספת' }]
  });
  g.Vault30.useVault30 = true;
  const vaultModel = g.CombinedSheet.buildModel(list, 'יב', { combinedSim100: true });
  assert.strictEqual(vaultModel.rowsByTz.get('000001001').bagCells.get('core:hebrew').displayText, '83');
  assert.strictEqual(vaultModel.rowsByTz.get('000001001').bagCells.get('core:hebrew').fromVault30, true);
  // היסטוריה ללא כספת -> עדיין מקבלת 100 מדומה (79)
  assert.strictEqual(vaultModel.rowsByTz.get('000001001').bagCells.get('core:history').displayText, '79');
  } finally { g.BagrutEngine.evaluate = origEval; }

  // ---------------------------------------------------------------------------
  // 9. שמות שאלונים ממקור האמת (Config.rules().questionnaires) + שקיפות ברירת מחדל ליח"ל
  // ---------------------------------------------------------------------------
  assert.strictEqual(g.CombinedSheet.getQuestionnaireName('16586'), 'אנגלית 5 יח"ל – בחינה חיצונית בעל פה (20%)');
  assert.strictEqual(g.CombinedSheet.getQuestionnaireName('00011281'), 'עברית – בחינה');
  assert.strictEqual(
    g.CombinedSheet.shortQuestionnaireLabel('אנגלית 5 יח"ל – בחינה חיצונית בעל פה (20%)', 'אנגלית'),
    'בחינה חיצונית בעל פה'
  );
  assert.strictEqual(
    g.CombinedSheet.shortQuestionnaireLabel('מתמטיקה 4 יח"ל – שאלון א', 'מתמטיקה'),
    'שאלון א'
  );

  // תגובה אוטומטית לעדכון שם שאלון בהגדרות (ללא שמות קשיחים)
  const rulesObj = g.Config.rulesForGrade('יב');
  const origOralName = rulesObj.questionnaires['16586'].name;
  rulesObj.questionnaires['16586'].name = 'אנגלית 5 יח"ל – בחינה בעל פה מתוקשבת (20%)';
  assert.strictEqual(g.CombinedSheet.getQuestionnaireName('16586', rulesObj), 'אנגלית 5 יח"ל – בחינה בעל פה מתוקשבת (20%)');

  // טולטיפ כהה מציג שם מלא לעברית ולאנגלית + תגית ברירת מחדל כש-levelSource === 'default'
  g.Vault30.useVault30 = false;
  const tipModel = g.CombinedSheet.buildModel(list, 'יב', { combinedSim100: false });
  const hebTip = g.CombinedSheet.getTooltipHtml(tipModel, '000001001', 'bagrut', 'core:hebrew');
  assert.ok(hebTip.includes('עברית – בחינה') && hebTip.includes('עברית – ציון בית-ספרי'), 'טולטיפ עברית מציג את שמות השאלונים מהקטלוג');
  const engTip = g.CombinedSheet.getTooltipHtml(tipModel, '000001001', 'bagrut', 'core:english');
  assert.ok(engTip.includes('ברירת מחדל'), 'טולטיפ אנגלית מציג תגית ברירת מחדל כשאין שאלון או קבוצת שוטף');

  // כותרת עמודת שאלון בסינון מסלול מציגה שם מקוצר נקי + סמל · משקל
  const engFocus5 = CombinedSheet.buildModel(
    [{ tz: 'u1', name: 'תלמיד א' }],
    'יב',
    { combinedFocus: 'core:english', combinedFocusTrack: '5' },
    {
      Config: { rulesForGrade: () => rulesObj },
      BagrutFacts: {
        combinedSheetFacts: t => ({
          tz: t.tz,
          subjects: [{
            id: 'english', name: 'אנגלית', variableUnits: true, units: '5', levelSource: 'questionnaires', final: null, adj: null,
            comps: [
              { code: '16586', codes: ['16586'], weight: 20, internal: false, state: 'num', num: 90 }
            ]
          }],
          majors: [], internals: [], foreignCodes: []
        })
      },
      Store: { activeCurrentOf: () => [], groupsOf: () => [], attemptsOf: () => [] },
      currentSubjects: []
    }
  );
  const engHeadHtml = CombinedSheet.renderHeaderRow2(engFocus5, {});
  assert.ok(engHeadHtml.includes('בחינה בעל פה מתוקשבת') && engHeadHtml.includes('16586 · 20%'), 'כותרת שאלון אחידה מציגה שם מקוצר וסמל · משקל');
  const engToolbarHtml = CombinedSheet.renderToolbar(engFocus5);
  assert.ok(!engToolbarHtml.includes('<select') && engToolbarHtml.includes('cs-focus-track-title') && engToolbarHtml.includes('אנגלית:') && engToolbarHtml.includes('5 יח&quot;ל'), 'סרגל מיקוד רב-מסלולי מציג תווית מקצוע וגלולות מסלול ללא select');
  rulesObj.questionnaires['16586'].name = origOralName;

  // ---------------------------------------------------------------------------
  // 10. רמזור ידני מקווקו: מחזור קליק, סנכרון הכול<->מיקוד, עדיפות לציון סופי/sim100, שמירה ואיפוס פריסה
  // ---------------------------------------------------------------------------
  let mlState = {};
  let res = CombinedSheet.cycleManualLight(mlState, '000001001', 'core:hebrew');
  assert.strictEqual(res.color, 'green');
  mlState = res.lights;
  res = CombinedSheet.cycleManualLight(mlState, '000001001', 'core:hebrew');
  assert.strictEqual(res.color, 'orange');
  mlState = res.lights;
  res = CombinedSheet.cycleManualLight(mlState, '000001001', 'core:hebrew');
  assert.strictEqual(res.color, 'red');
  mlState = res.lights;
  res = CombinedSheet.cycleManualLight(mlState, '000001001', 'core:hebrew');
  assert.strictEqual(res.color, '');
  assert.deepStrictEqual(res.lights, {}, 'ניקוי סימון מוחק גם את מפתח התלמיד הריק');

  // סנכרון הכול <-> מיקוד + עדיפות ל-sim100 וחזרה כשמכבים sim100
  const savedLights = CombinedSheet.setManualLight({}, '000001001', 'core:hebrew', 'orange');
  const allWithLight = g.CombinedSheet.buildModel(list, 'יב', { combinedSim100: false, combinedSubjectLights: savedLights });
  const allRowHtml = g.CombinedSheet.renderRowCells(allWithLight, list[0]);
  assert.ok(allRowHtml.includes('cs-manual-light cs-ml-orange') && allRowHtml.includes('data-cs-manual-light="core:hebrew"'), 'תא ריק בהכול מציג רמזור ידני מקווקו');
  const tipWithManual = g.CombinedSheet.getTooltipHtml(allWithLight, '000001001', 'bagrut', 'core:hebrew');
  assert.ok(tipWithManual.includes('סימון ידני: כתום · לחיצה להחלפה'), 'טולטיפ תא מסומן ידנית מציג שורת סימון ידני');

  const focusWithLight = g.CombinedSheet.buildModel(list, 'יב', { combinedSim100: false, combinedFocus: 'core:hebrew', combinedSubjectLights: savedLights });
  const focusRowHtml = g.CombinedSheet.renderRowCells(focusWithLight, list[0]);
  assert.ok(focusRowHtml.includes('cs-exp-final cs-manual-eligible cs-manual-light cs-ml-orange'), 'סופי מקצוע במיקוד מסונכרן עם הסימון הידני מהכול');

  // כש-sim100 דולק ומייצר ציון סופי (86) — הציון גובר, אין מסגרת מקווקוות ואין מאפיין קליק ידני
  const allSimOn = g.CombinedSheet.buildModel(list, 'יב', { combinedSim100: true, combinedSubjectLights: savedLights });
  const simOnHtml = g.CombinedSheet.renderRowCells(allSimOn, list[0]);
  assert.ok(!simOnHtml.includes('data-cs-manual-light="core:hebrew"') && !simOnHtml.includes('cs-ml-orange'), 'ציון סופי (כולל sim100) גובר על רמזור ידני מקווקו');
  // כשמכבים sim100 — הסימון הידני השמור חוזר מיד
  const allSimOffAgain = g.CombinedSheet.buildModel(list, 'יב', { combinedSim100: false, combinedSubjectLights: savedLights });
  assert.ok(g.CombinedSheet.renderRowCells(allSimOffAgain, list[0]).includes('cs-ml-orange'), 'הסימון הידני חוזר להופיע כשמכבים sim100');

  // נרמול ושמירה ב-storage.js + הגנה מפני מחיקה באיפוס פריסה
  const storageSrc = read('js/storage.js');
  const iA = storageSrc.indexOf('  _normalizeTrackingGradeLayout(raw) {');
  const iB = storageSrc.indexOf('  _readTrackingLayoutCache() {');
  const iC = storageSrc.indexOf('  saveTrackingGradeLayout(grade, layout, opts = {}) {');
  const iD = storageSrc.indexOf('  saveTrackingPinnedWidth(pinnedWidth, opts = {}) {');
  const storeObj = vm.runInNewContext(`({ ${storageSrc.slice(iA, iB)}\n${storageSrc.slice(iC, iD)} })`, {
    Util: { GRADE_KEYS: ['י', 'יא', 'יב'] },
    setTimeout: fn => (fn(), 1), clearTimeout() {}, console
  });
  Object.assign(storeObj, {
    _trackingLayout: null, _trackingLayoutTimers: {}, _firebase: null, _wiping: false,
    identity: () => null,
    trackingLayout() { return this._trackingLayout || this._normalizeTrackingLayout(null); },
    _writeTrackingLayoutCache() {}
  });
  const normLights = storeObj._normalizeTrackingGradeLayout({
    combinedHiddenCurrent: ['cur:מתמטיקה', 'cur:מתמטיקה', 'bag:core:hebrew', 'bad'],
    combinedSubjectLights: {
      '111': { 'core:hebrew': 'green', 'core:math': 'purple' },
      '222': { 'core:english': '' }
    }
  });
  assert.deepStrictEqual(J(normLights.combinedHiddenCurrent), ['cur:מתמטיקה'], 'נרמול combinedHiddenCurrent מנקה כפילויות וקידומות לא תקינות');
  assert.deepStrictEqual(J(normLights.combinedSubjectLights), { '111': { 'core:hebrew': 'green' } }, 'נרמול מסנן צבעים לא חוקיים ומפתחות ריקים');
  storeObj.saveTrackingGradeLayout('יב', { combinedOrder: ['bag:core:hebrew'], combinedHiddenCurrent: ['cur:מתמטיקה'], combinedSubjectLights: { '111': { 'core:hebrew': 'red' } } }, { immediate: true });
  // שמירה ללא combinedHiddenCurrent (למשל טאב שוטף רגיל) אינה דורסת את הקיים
  storeObj.saveTrackingGradeLayout('יב', { columnOrder: ['avg'] }, { immediate: true });
  assert.deepStrictEqual(J(storeObj.trackingLayout().grades['יב'].combinedHiddenCurrent), ['cur:מתמטיקה'], 'שמירה חלקית לא דורסת combinedHiddenCurrent');
  // סימולציית איפוס פריסה (ללא combinedSubjectLights) — מאפס combinedHiddenCurrent וחייב לשמר את הסימונים הידניים
  storeObj.saveTrackingGradeLayout('יב', { combinedOrder: [], combinedHiddenCurrent: [], combinedColWidths: {}, combinedSplitPx: null }, { immediate: true });
  assert.deepStrictEqual(J(storeObj.trackingLayout().grades['יב'].combinedHiddenCurrent), [], 'איפוס פריסה מאפס את combinedHiddenCurrent');
  assert.deepStrictEqual(
    J(storeObj.trackingLayout().grades['יב'].combinedSubjectLights),
    { '111': { 'core:hebrew': 'red' } },
    'איפוס פריסה אינו מוחק את combinedSubjectLights'
  );
}

console.log('combined-sheet.test.cjs: ALL PASSED');
