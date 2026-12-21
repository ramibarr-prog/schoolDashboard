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
// 1. אורי בן שלוש: עמודות שוטף (תחילה) ואז בגרות; שימוש ישיר ב-BagrutEngine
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
    majors: [],
    questionnaires: {}
  };
  const evalCalls = [];
  const deps = {
    Config: { rulesForGrade: () => rules },
    Vault30: { isActive: () => false },
    currentSubjects: ['מתמטיקה', 'אנגלית', 'היסטוריה'],
    Store: {
      groups: new Map(),
      missed: [{ tz: 'uri', groupId: 'h1', subject: 'היסטוריה יב1', eventName: 'מבחן 1' }],
      isActiveMissed: () => true,
      bagrutBest: () => null,
      activeCurrentOf: () => [
        { groupId: 'm5', subject: 'מתמטיקה 5 יח"ל', avg: 5, events: [{ score: 5, date: '2026-03-01' }, { score: 5, date: '2026-03-10' }] },
        { groupId: 'e5', subject: 'אנגלית 5 יח"ל', avg: 88, events: [{ score: 88, date: '2026-03-01' }] },
        { groupId: 'h1', subject: 'היסטוריה יב1', avg: null, events: [] }
      ],
      attemptsOf: () => [
        { code: '35581', submission: '70', exam: '74', final: '72', cls: { kind: 'num', num: 72 } },
        { code: '16582', submission: '90', exam: '', final: '', partial: 'magen', cls: { kind: 'none' } }
      ]
    },
    BagrutEngine: {
      evaluate: (tz, opts) => {
        evalCalls.push({ tz, opts });
        return {
          tz,
          subjects: [
            {
              id: 'hebrew', name: 'עברית', final: opts.sim100 ? 86 : null,
              comps: [
                { code: '11281', codes: ['11281'], weight: 70, internal: false, state: 'num', num: 80 },
                { code: '11283', codes: ['11283'], weight: 30, internal: true, state: opts.sim100 ? 'num' : 'missing', ...(opts.sim100 ? { num: 100, simulated: true } : {}) }
              ]
            },
            {
              id: 'english', name: 'אנגלית', variableUnits: true, units: '5', final: null,
              comps: [
                { code: '16481', codes: ['16481'], weight: 27, internal: false, state: 'num', num: 92 },
                { code: '16582', codes: ['16582'], weight: 27, internal: false, state: 'missing', incompleteAttempt: true },
                { code: '16583', codes: ['16583'], weight: 26, internal: true, state: 'missing' },
                { code: '16586', codes: ['16586'], weight: 20, internal: false, state: 'missing' }
              ]
            },
            {
              id: 'math', name: 'מתמטיקה', variableUnits: true, units: '5', final: null,
              comps: [
                { code: '35581', codes: ['35581'], weight: 60, internal: false, state: 'num', num: 72 },
                { code: '35582', codes: ['35582'], weight: 40, internal: false, state: 'missing' }
              ]
            },
            {
              id: 'history', name: 'היסטוריה', final: null,
              comps: [
                { code: '22261', codes: ['22261'], weight: 70, internal: false, state: 'missing' },
                { code: '22283', codes: ['22283'], weight: 30, internal: true, state: 'missing' }
              ]
            }
          ],
          major: { cands: [] },
          internals: [],
          manualReview: { foreignCodes: [] }
        };
      }
    }
  };
  const students = [{ tz: 'uri', name: 'אורי בן שלוש' }];

  const mOff = CombinedSheet.buildModel(students, 'יב', { combinedSim100: false }, deps);
  assert.deepStrictEqual(evalCalls[0].opts, { useCurrent: false, sim100: false, useVault30: false });

  // הפרדה מלאה: כל עמודות השוטף ואז כל הבגרויות (כל הסט)
  assert.deepStrictEqual(mOff.columns.map(c => c.key), [
    'cur:מתמטיקה', 'cur:אנגלית', 'cur:היסטוריה',
    'bag:core:hebrew', 'bag:core:english', 'bag:core:math', 'bag:core:history', 'bag:major1'
  ]);
  assert.deepStrictEqual(mOff.runs, [{ group: 'cur', span: 3 }, { group: 'bag', span: 5 }]);
  assert.strictEqual(mOff.headerRowCount, 2);

  const row = mOff.rowsByTz.get('uri');
  const curMath = row.curCells.get('מתמטיקה');
  assert.strictEqual(curMath.displayText, '5');
  assert.strictEqual(curMath.trafficTier, 'low');
  // בגרות מתמטיקה: שאלון 2 חסר ← '—' (לא 72)
  const bagMath = row.bagCells.get('core:math');
  assert.strictEqual(bagMath.tier, 'empty');
  assert.strictEqual(bagMath.displayText, '—');
  // אנגלית: incompleteAttempt ← '—' נקי
  assert.strictEqual(row.bagCells.get('core:english').displayText, '—');
  // 70/30 ללא 30%: sim100=false ← 0 ברכיב החסר
  assert.strictEqual(row.bagCells.get('core:hebrew').displayText, '56');
  assert.strictEqual(row.curCells.get('אנגלית').displayText, '88');

  // היסטוריה: שוטף ללא ציון + החמצה — בתא הסגור רק '—', הפירוט ב-tooltip
  const html = CombinedSheet.renderRowCells(mOff, students[0]);
  const visible = stripTitles(html);
  assert.ok(!visible.includes('ללא ציון') && !visible.includes('הוחמץ'), 'תא סגור לא מציג ללא ציון / הוחמץ');
  assert.ok(html.includes('1 הוחמץ'), 'פירוט ההחמצה נשאר ב-tooltip');
  assert.ok(!html.includes('לא ניגש'), 'אין תווית אי-הגעה בשום תא');
  assert.ok(!html.includes('repeating-linear-gradient'));

  // sim100=true עובר למנוע וה-final נלקח ישירות ממנו
  const mOn = CombinedSheet.buildModel(students, 'יב', { combinedSim100: true }, deps);
  assert.strictEqual(evalCalls[evalCalls.length - 1].opts.sim100, true);
  assert.strictEqual(mOn.rowsByTz.get('uri').bagCells.get('core:hebrew').displayText, '86');

  // ---- מיקוד מקצוע ----
  const fHist = CombinedSheet.buildModel(students, 'יב', { combinedFocus: 'core:history' }, deps);
  assert.strictEqual(fHist.headerRowCount, 3);
  assert.deepStrictEqual(fHist.columns.map(c => c.key), ['cur:__focus', 'bag:core:history']);
  assert.deepStrictEqual(fHist.focusSubCols.map(c => c.label), ['30%', 'הגשה', 'בחינה', 'סופי שאלון', 'סופי מקצוע']);
  const histHtml = CombinedSheet.renderRowCells(fHist, students[0]);
  assert.ok(histHtml.includes('ללא ציון') && histHtml.includes('1 הוחמץ'), 'במיקוד: שוטף כולל ללא ציון + הוחמץ');
  assert.ok(histHtml.includes('data-cs-sub="bag:core:history:final"'));

  const fMath = CombinedSheet.buildModel(students, 'יב', { combinedFocus: 'core:math' }, deps);
  assert.deepStrictEqual(fMath.focusSubCols.map(c => c.label), ['שאלונים', 'סופי מקצוע']);
  const mathHtml = CombinedSheet.renderRowCells(fMath, students[0]);
  assert.ok(mathHtml.includes('35581') && mathHtml.includes('35582'), 'סמלי שאלונים אמיתיים מהמנוע');
  assert.ok(mathHtml.includes('>5<'), 'שוטף מתמטיקה (5) במיקוד');
  assert.ok(!/שאלון [1-4]/.test(stripTitles(mathHtml)));
  assert.ok(!mathHtml.includes('פנימי 30%') && !mathHtml.includes('חיצוני (70%)'));

  // מיקוד מגמה: רכיבי המנוע האמיתיים בלבד
  const majorDeps = {
    ...deps,
    BagrutEngine: {
      evaluate: tz => ({
        tz, subjects: [],
        major: { cands: [{ id: 'bio', name: 'ביולוגיה / מדעי החיים', final: 88, comps: [
          { code: '43581', codes: ['43581'], weight: 50, internal: false, state: 'num', num: 90 },
          { code: '43582', codes: ['43582'], weight: 50, internal: false, state: 'num', num: 86 }
        ] }] },
        internals: [], manualReview: { foreignCodes: [] }
      })
    }
  };
  const fMajor = CombinedSheet.buildModel(students, 'יב', { combinedFocus: 'major1' }, majorDeps);
  assert.deepStrictEqual(fMajor.focusSubCols.map(c => c.label), ['שאלונים', 'סופי מקצוע']);
  const majorHtml = CombinedSheet.renderRowCells(fMajor, students[0]);
  assert.ok(majorHtml.includes('43581') && majorHtml.includes('43582') && majorHtml.includes('>88<'));
  assert.ok(!majorHtml.includes('פנימי 30%') && !majorHtml.includes('חיצוני (70%)') && !/שאלון [1-4]/.test(stripTitles(majorHtml)));

  // טולבר: בורר מיקוד + חזרה
  const toolbar = CombinedSheet.renderToolbar(fHist);
  assert.ok(toolbar.includes('data-combined-focus') && toolbar.includes('מיקוד מקצוע') && toolbar.includes('← חזרה לכל המקצועות'));
  assert.ok(!CombinedSheet.renderToolbar(mOff).includes('חזרה לכל המקצועות'));
  const head = CombinedSheet.renderHeaderRow2(mOff, { sort: 'class' });
  assert.ok(head.includes('data-combined-act="focus"') && head.includes('data-tracking-drag="cur:מתמטיקה"'));

  // ---- סדר עמודות מותאם + איפוס ----
  assert.strictEqual(mOff.orderChanged, false);
  assert.ok(!CombinedSheet.renderToolbar(mOff).includes('איפוס סדר'));
  const custom = CombinedSheet.buildModel(students, 'יב', { combinedOrder: ['cur:מתמטיקה', 'bag:core:math', 'cur:אנגלית'] }, deps);
  assert.deepStrictEqual(custom.columns.slice(0, 3).map(c => c.key), ['cur:מתמטיקה', 'bag:core:math', 'cur:אנגלית']);
  assert.strictEqual(custom.orderChanged, true);
  assert.ok(CombinedSheet.renderToolbar(custom).includes('איפוס סדר'));
  const customHead = CombinedSheet.renderHeaderRow2(custom, { sort: 'class' });
  assert.ok(customHead.includes('cs-tag-bag') && customHead.includes('cs-tag-cur'), 'כל כותרת מסומנת שוטף/בגרות גם אחרי ערבוב');
  assert.ok(custom.columns[0].runEnd === true && custom.columns[1].runEnd === true, 'קו הפרדה בכל מעבר בין שוטף לבגרות');
  const reset = CombinedSheet.buildModel(students, 'יב', { combinedOrder: [] }, deps);
  assert.strictEqual(reset.orderChanged, false);
  assert.deepStrictEqual(CombinedSheet.moveColumn(['a', 'b', 'c'], 'a', 'c', 'after'), ['b', 'c', 'a']);
  assert.deepStrictEqual(CombinedSheet.moveColumn(['a', 'b', 'c'], 'c', 'a', 'after'), ['a', 'c', 'b']);
  assert.deepStrictEqual(CombinedSheet.applyOrder(['a', 'b', 'c'], ['c', 'x', 'c']), ['c', 'a', 'b']);

  // מיון לפי עמודת שוטף
  const two = [{ tz: 'uri', name: 'א' }, { tz: 'uri2', name: 'ב' }];
  const sortedDeps = { ...deps, Store: { ...deps.Store, activeCurrentOf: tz => (tz === 'uri' ? deps.Store.activeCurrentOf() : [{ groupId: 'm5', subject: 'מתמטיקה', avg: 90, events: [{ score: 90, date: '2026-03-01' }] }]) } };
  const sorted = CombinedSheet.buildModel(two, 'יב', { sort: 'combined:cur:מתמטיקה', sortDir: 'desc' }, sortedDeps);
  assert.deepStrictEqual(sorted.visibleStudents.map(t => t.tz), ['uri2', 'uri']);
}

// ---------------------------------------------------------------------------
// 2. חסם / אי-הגעה / נכשל
// ---------------------------------------------------------------------------
{
  const blocked = CombinedSheet.resolveBagrutCell({
    id: 'history', name: 'היסטוריה', final: null,
    comps: [
      { code: '22261', codes: ['22261'], weight: 70, internal: false, state: 'missing', failed: true, blocked: true },
      { code: '22283', codes: ['22283'], weight: 30, internal: true, state: 'missing' }
    ]
  }, { passGrade: 55, sim100: true });
  assert.strictEqual(blocked.displayText, 'חסם');
  assert.strictEqual(blocked.blocked, true);
  assert.strictEqual(blocked.trafficTier, 'low');

  const failedNotBlocked = CombinedSheet.resolveBagrutCell({
    id: 'history', name: 'היסטוריה', final: null,
    comps: [{ code: '22261', codes: ['22261'], weight: 70, internal: false, state: 'missing', failed: true }]
  }, { passGrade: 55 });
  assert.notStrictEqual(failedNotBlocked.displayText, 'חסם');
  assert.strictEqual(failedNotBlocked.blocked, false);

  const noShow = CombinedSheet.resolveBagrutCell({
    id: 'history', name: 'היסטוריה', final: null,
    comps: [
      { code: '22261', codes: ['22261'], weight: 70, internal: false, state: 'missing', incompleteAttempt: true },
      { code: '22283', codes: ['22283'], weight: 30, internal: true, state: 'num', num: 90 }
    ]
  }, { passGrade: 55, sim100: true });
  assert.strictEqual(noShow.tier, 'empty');
  assert.strictEqual(noShow.displayText, '—');

  const full = CombinedSheet.resolveBagrutCell({
    id: 'history', name: 'היסטוריה', final: 84,
    comps: [
      { code: '22261', codes: ['22261'], weight: 70, internal: false, state: 'num', num: 80 },
      { code: '22283', codes: ['22283'], weight: 30, internal: true, state: 'num', num: 94, fromVault30: true }
    ]
  }, { passGrade: 55 });
  assert.strictEqual(full.displayText, '84');
  assert.strictEqual(full.trafficTier, 'high');
  assert.strictEqual(full.fromVault30, true);
  const fullHtml = CombinedSheet.renderRowCells({
    hasFocus: false, totalColCount: 1,
    columns: [{ key: 'bag:core:history', group: 'bag', kind: 'core', subjectKey: 'core:history' }],
    rowsByTz: new Map([['t', { bagCells: new Map([['core:history', full]]) }]])
  }, { tz: 't' });
  assert.ok(fullHtml.includes('vault30-mark') && fullHtml.includes('cs-tl-high'));
}

// ---------------------------------------------------------------------------
// 4. הורד למטה / החזר למעלה
// ---------------------------------------------------------------------------
{
  const rules = { passGrade: 55, coreSubjects: [{ id: 'hebrew', name: 'עברית', keywords: ['עברית'], enabled: true }], majors: [], questionnaires: {} };
  const perTz = {
    normal: { cur: [{ groupId: 'g', subject: 'עברית', avg: 80, events: [{ score: 80, date: '2026-01-01' }] }], foreign: [] },
    nodata: { cur: [], foreign: [] },
    prog: { cur: [{ groupId: 'g', subject: 'עברית', avg: 70, events: [{ score: 70, date: '2026-01-01' }] }], foreign: [{ code: '99999', grade: 80, subject: 'אחר' }] }
  };
  const deps = {
    Config: { rulesForGrade: () => rules },
    Vault30: { isActive: () => false },
    currentSubjects: ['עברית'],
    Store: { groups: new Map(), missed: [], activeCurrentOf: tz => perTz[tz].cur, attemptsOf: () => [] },
    BagrutEngine: {
      evaluate: tz => ({ tz, subjects: [{ id: 'hebrew', name: 'עברית', comps: [] }], major: { cands: [] }, internals: [], manualReview: { foreignCodes: perTz[tz].foreign } })
    }
  };
  const students = [{ tz: 'normal' }, { tz: 'nodata' }, { tz: 'prog' }];

  const auto = CombinedSheet.buildModel(students, 'יב', {}, deps);
  assert.deepStrictEqual(auto.mainStudents.map(t => t.tz), ['normal']);
  assert.deepStrictEqual(auto.demotedStudents.map(t => t.tz), ['nodata', 'prog']);
  assert.strictEqual(auto.rowInfo.get('nodata').autoLabel, 'אוטומטי · ללא נתונים');
  assert.strictEqual(auto.rowInfo.get('prog').autoLabel, 'אוטומטי · תוכנית שונה');
  assert.ok(CombinedSheet.renderRowControls(auto, 'nodata').includes('data-combined-act="promote"'));
  assert.ok(CombinedSheet.renderRowControls(auto, 'normal').includes('data-combined-act="demote"'));
  assert.ok(CombinedSheet.renderDemotedDivider(auto, 5).includes('חריגים / הורדו למטה (2)'));

  // combinedManualUp גובר על אוטומטי, combinedManualDown מוריד גם חניך רגיל
  const manual = CombinedSheet.buildModel(students, 'יב', { combinedManualUp: ['nodata'], combinedManualDown: ['normal'] }, deps);
  assert.deepStrictEqual(manual.mainStudents.map(t => t.tz), ['nodata']);
  assert.deepStrictEqual(manual.demotedStudents.map(t => t.tz), ['normal', 'prog']);
  assert.strictEqual(manual.rowInfo.get('nodata').autoLabel, '');
  assert.strictEqual(manual.rowInfo.get('normal').manual, 'down');

  assert.deepStrictEqual(CombinedSheet.toggleDemote({ down: ['a'], up: ['b'] }, 'b', 'down'), { down: ['a', 'b'], up: [] });
  assert.deepStrictEqual(CombinedSheet.toggleDemote({ down: ['a'], up: [] }, 'a', 'up'), { down: [], up: ['a'] });
  assert.strictEqual(CombinedSheet.isDemoted('x', 'nodata', new Set(), new Set(['x'])), false);
  assert.strictEqual(CombinedSheet.isDemoted('x', '', new Set(['x']), new Set()), true);
}

// ---------------------------------------------------------------------------
// storage: שדות combined* תוספתיים, ללא פגיעה בשדות קיימים
// ---------------------------------------------------------------------------
{
  const src = read('js/storage.js');
  const a = src.indexOf('  _normalizeTrackingGradeLayout(raw) {');
  const b = src.indexOf('  _normalizeTrackingPinnedWidth(raw) {');
  const c = src.indexOf('  saveTrackingGradeLayout(grade, layout, opts = {}) {');
  const d = src.indexOf('  saveTrackingPinnedWidth(');
  const e = src.indexOf('  _normalizeTrackingLayout(raw) {');
  const f = src.indexOf('  _readTrackingLayoutCache() {');
  assert.ok(a > 0 && b > a && c > b && d > c && e > b && f > e);
  const methods = `({${src.slice(a, f)}${src.slice(c, d)}})`;
  const hadUtil = Object.prototype.hasOwnProperty.call(globalThis, 'Util');
  const prevUtil = globalThis.Util;
  globalThis.Util = { GRADE_KEYS: ['י', 'יא', 'יב'] };
  const store = (0, eval)(methods);
  const cloudWrites = [];
  Object.assign(store, {
    _trackingLayout: null, _trackingLayoutTimers: {}, _wiping: false,
    identity: () => ({ email: 'a@b.c' }),
    trackingLayout() { return this._trackingLayout || { grades: {}, pinnedWidth: null }; },
    _writeTrackingLayoutCache() {},
    _firebase: { db: { collection: () => ({ doc: () => ({ set: payload => { cloudWrites.push(payload); return Promise.resolve(); } }) }) } }
  });

  const plain = store._normalizeTrackingGradeLayout({ columnOrder: ['avg', 'subj:x'], sort: 'avg', colWidths: { a: 100 } });
  assert.deepStrictEqual(plain.columnOrder, ['avg', 'subj:x']);
  assert.strictEqual(plain.sort, 'avg');
  assert.ok(!('combinedOrder' in plain), 'ללא שדות combined אם לא נשלחו');

  const withCombined = store._normalizeTrackingGradeLayout({
    columnOrder: ['avg'], combinedOrder: ['bag:core:math', 'cur:מתמטיקה', 'junk', 5, 'bag:core:math'],
    combinedManualDown: ['111', '111', '', 7], combinedManualUp: ['222']
  });
  assert.deepStrictEqual(withCombined.combinedOrder, ['bag:core:math', 'cur:מתמטיקה']);
  assert.deepStrictEqual(withCombined.combinedManualDown, ['111']);
  assert.deepStrictEqual(withCombined.combinedManualUp, ['222']);
  assert.deepStrictEqual(withCombined.columnOrder, ['avg']);

  // שמירת combined, ואז שמירה רגילה של "שוטף" (בלי שדות combined): מקומית נשמר, בענן לא נכתב
  store.saveTrackingGradeLayout('יב', { combinedOrder: ['cur:a'], combinedManualDown: ['111'], combinedManualUp: [] }, { immediate: true });
  store.saveTrackingGradeLayout('יב', { columnOrder: ['avg'], sort: 'status' }, { immediate: true });
  const local = store.trackingLayout().grades['יב'];
  assert.deepStrictEqual(local.combinedOrder, ['cur:a']);
  assert.deepStrictEqual(local.combinedManualDown, ['111']);
  assert.strictEqual(local.sort, 'status');
  assert.ok(!('combinedOrder' in cloudWrites[1].grades['יב']), 'כתיבת ענן של שוטף לא כוללת combined*');
  assert.deepStrictEqual(cloudWrites[0].grades['יב'].combinedManualDown, ['111']);
}

// ---------------------------------------------------------------------------
// אינטגרציה עם trackingView (vm)
// ---------------------------------------------------------------------------
{
  const storageMap = new Map();
  let renderedHtml = '';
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
  const mathSubject = { name: 'מתמטיקה', avg: 80, events: [{ score: 80, date: '2026-03-01' }], missed: new Map(),
    entries: [{ subject: 'מתמטיקה', avg: 80, groupId: 'g1', events: [{ score: 80, date: '2026-03-01' }] }] };
  const saved = [];
  const ctx = {
    console, window: {},
    document: { getElementById: id => (id === 'trackingRoot' ? fakeHost : null), querySelector: () => null, querySelectorAll: () => [] },
    localStorage: { getItem: k => (storageMap.has(k) ? storageMap.get(k) : null), setItem: (k, v) => storageMap.set(String(k), String(v)), removeItem: k => storageMap.delete(k) },
    addEventListener: () => {}, dispatchEvent: () => {},
    Util: { esc: s => String(s ?? ''), GRADE_KEYS: ['י', 'יא', 'יב'], gl: g => g, normQuestionnaireCode: s => String(s ?? '') },
    Config: { _read: () => null, _write: () => ({ ok: true }), rulesForGrade: () => rules, classLabel: c => c },
    CloudSync: { trackingLayout: () => ({ grades: {}, pinnedWidth: null }), saveTrackingGradeLayout: (g, l, o) => saved.push({ g, l, o }) },
    Tracking: { data: {}, idKey: tz => tz, get: () => ({ status: null, notes: [] }), notes: () => [] },
    SadinView: { trackingRows: list => list.map(t => ({ t, subjects: t.tz === '111' ? new Map([['מתמטיקה', mathSubject]]) : new Map(), overall: null })) },
    Store: {
      trainees: new Map([
        ['111', { tz: '111', name: 'אורי', gradeKey: 'יב', classKey: 'יב1', inRoster: true }],
        ['222', { tz: '222', name: 'דנה', gradeKey: 'יב', classKey: 'יב1', inRoster: true }]
      ]),
      groups: new Map(), missed: [],
      activeCurrentOf: tz => (tz === '111' ? mathSubject.entries : []), attemptsOf: () => []
    },
    BagrutEngine: { evaluate: tz => ({ tz, subjects: [{ id: 'hebrew', name: 'עברית', comps: [] }], major: { cands: [] }, internals: [], manualReview: { foreignCodes: [] } }) }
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
  ctx.TrackingView.render(app);
  const idxLight = renderedHtml.indexOf('tracking-pin-light');
  const idxNotes = renderedHtml.indexOf('tracking-pin-notes');
  const idxName = renderedHtml.indexOf('tracking-pin-name');
  const idxCurSuper = renderedHtml.indexOf('cs-th-super cs-g-cur');
  const idxBagSuper = renderedHtml.indexOf('cs-th-super cs-g-bag');
  assert.ok(idxLight > 0 && idxNotes > idxLight && idxName > idxNotes, 'רמזור | הערות | חניך');
  assert.ok(idxCurSuper > idxName && idxBagSuper > idxCurSuper, 'חניך ← ציונים שוטפים ← ציוני בגרות');
  assert.ok(renderedHtml.includes('data-combined-focus') && renderedHtml.includes('מיקוד מקצוע'));
  assert.ok(renderedHtml.includes('data-cs-col="cur:מתמטיקה"') && renderedHtml.includes('data-cs-col="bag:core:hebrew"'));
  assert.ok(renderedHtml.includes('cs-row-demoted') && renderedHtml.includes('חריגים / הורדו למטה (1)'), 'חניך ללא נתונים יורד אוטומטית');
  assert.ok(renderedHtml.includes('אוטומטי · ללא נתונים'));
  assert.ok(renderedHtml.includes('data-combined-act="demote"') && renderedHtml.includes('data-combined-act="promote"'));
  assert.ok(!renderedHtml.includes('לא ניגש') && !renderedHtml.includes('repeating-linear-gradient'));
  ctx.TrackingView.loadGradeLayout(app, 'יב', true);
  assert.strictEqual(app.state.tracking.sort, 'combined:bag:core:hebrew', 'מיון לא מתאפס מ-onSnapshot');

  // הורד למטה / החזר למעלה נשמרים בשדות combined* בלבד
  ctx.TrackingView.combinedAction(app, { dataset: { combinedAct: 'demote', combinedVal: '111' } });
  let last = saved[saved.length - 1];
  assert.deepStrictEqual(J(last.l.combinedManualDown), ['111']);
  assert.deepStrictEqual(J(last.l.combinedManualUp), []);
  assert.ok(renderedHtml.includes('חריגים / הורדו למטה (2)'));
  ctx.TrackingView.combinedAction(app, { dataset: { combinedAct: 'promote', combinedVal: '222' } });
  last = saved[saved.length - 1];
  assert.deepStrictEqual(J(last.l.combinedManualUp), ['222']);
  assert.ok(renderedHtml.includes('חריגים / הורדו למטה (1)'));

  // סדר עמודות נשמר, "איפוס סדר" מופיע רק כשהסדר שונה
  assert.ok(!renderedHtml.includes('איפוס סדר'));
  ctx.TrackingView.reorderColumn(app, 'bag:core:hebrew', 'cur:מתמטיקה', 'before');
  last = saved[saved.length - 1];
  assert.strictEqual(last.l.combinedOrder[0], 'bag:core:hebrew');
  assert.ok(renderedHtml.includes('איפוס סדר'));
  ctx.TrackingView.combinedAction(app, { dataset: { combinedAct: 'resetOrder' } });
  last = saved[saved.length - 1];
  assert.deepStrictEqual(J(last.l.combinedOrder), []);
  assert.ok(!renderedHtml.includes('איפוס סדר'));

  // מיקוד מקצוע ויציאה ממנו
  ctx.TrackingView.combinedAction(app, { dataset: { combinedAct: 'focus', combinedVal: 'core:hebrew' } });
  assert.ok(renderedHtml.includes('← חזרה לכל המקצועות') && renderedHtml.includes('סופי מקצוע'));
  ctx.TrackingView.combinedAction(app, { dataset: { combinedAct: 'focusClear' } });
  assert.ok(!renderedHtml.includes('← חזרה לכל המקצועות'));
}

// ---------------------------------------------------------------------------
// קוד מקור וסגנונות: ללא תווית אי-הגעה וללא פסים אלכסוניים בסדין המשולב
// ---------------------------------------------------------------------------
{
  assert.ok(!read('js/views/combinedSheet.js').includes('לא ניגש'));
  const css = read('css/style.css');
  const block = css.slice(css.indexOf('סדין ניסוי משולב'));
  assert.ok(!block.includes('repeating-linear-gradient'));
}

console.log('combined-sheet.test.cjs: ALL PASSED');
