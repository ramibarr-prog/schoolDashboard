'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const CombinedSheet = require('../js/views/combinedSheet.js');

// ---------------------------------------------------------------------------
// 1. 70/30 scoring: missing 30% = 0 when sim100=false, 100 when sim100=true
// ---------------------------------------------------------------------------
{
  const curInfo = CombinedSheet.pickCurrentGrade([
    { groupId: 'g1', subject: 'אזרחות יב1', avg: 91, n: 4, events: [{ score: 91, date: '2026-03-01' }] }
  ], ['אזרחות']);

  const civics80 = {
    id: 'civics', name: 'אזרחות',
    comps: [
      { code: '34281', codes: ['34281'], weight: 70, internal: false, state: 'num', num: 80 },
      { code: '34283', codes: ['34283'], weight: 30, internal: true, state: 'missing' }
    ]
  };
  const attempts80 = [{ code: '34281', submission: '84', exam: '78', final: '80', cls: { kind: 'num', num: 80 } }];

  const off80 = CombinedSheet.resolveCellState(civics80, curInfo, { passGrade: 55, sim100: false, attempts: attempts80 });
  assert.strictEqual(off80.tier, 'bagrut');
  assert.strictEqual(off80.displayText, '56', '80 * 0.70 + 0 * 0.30 = 56');
  assert.strictEqual(off80.pass, true);
  assert.strictEqual(off80.fail, false);
  assert.strictEqual(off80.breakdown.int30Display, '—');
  assert.strictEqual(off80.breakdown.submission, '84');
  assert.strictEqual(off80.breakdown.exam, '78');
  assert.strictEqual(off80.breakdown.extFinalDisplay, '80');

  const on80 = CombinedSheet.resolveCellState(civics80, curInfo, { passGrade: 55, sim100: true, attempts: attempts80 });
  assert.strictEqual(on80.tier, 'bagrut');
  assert.strictEqual(on80.displayText, '86', '80 * 0.70 + 100 * 0.30 = 86');
  assert.strictEqual(on80.pass, true);
  assert.strictEqual(on80.breakdown.int30Display, '100');
  assert.strictEqual(on80.breakdown.int30Simulated, true);

  // External 70 without 30%: 49 (fail) when sim100=false, 79 (pass) when sim100=true
  const civics70 = {
    id: 'civics', name: 'אזרחות',
    comps: [
      { code: '34281', codes: ['34281'], weight: 70, internal: false, state: 'num', num: 70 },
      { code: '34283', codes: ['34283'], weight: 30, internal: true, state: 'missing' }
    ]
  };
  const off70 = CombinedSheet.resolveCellState(civics70, curInfo, { passGrade: 55, sim100: false });
  assert.strictEqual(off70.tier, 'bagrut');
  assert.strictEqual(off70.displayText, '49', '70 * 0.70 = 49');
  assert.strictEqual(off70.fail, true);
  assert.strictEqual(off70.pass, false);

  const on70 = CombinedSheet.resolveCellState(civics70, curInfo, { passGrade: 55, sim100: true });
  assert.strictEqual(on70.tier, 'bagrut');
  assert.strictEqual(on70.displayText, '79', '70 * 0.70 + 100 * 0.30 = 79');
  assert.strictEqual(on70.fail, false);
  assert.strictEqual(on70.pass, true);
}

// ---------------------------------------------------------------------------
// 2. Full 70/30 with Mashov/Vault30 30% -> weighted average
// ---------------------------------------------------------------------------
{
  const historyEv = {
    id: 'history', name: 'היסטוריה',
    comps: [
      { code: '22261', codes: ['22261'], weight: 70, internal: false, state: 'num', num: 82 },
      { code: '22283', codes: ['22283'], weight: 30, internal: true, state: 'num', num: 89, fromVault30: true }
    ]
  };
  const cell = CombinedSheet.resolveCellState(historyEv, null, { passGrade: 55, sim100: false });
  assert.strictEqual(cell.tier, 'bagrut');
  assert.strictEqual(cell.displayText, '84', 'round(82*0.7 + 89*0.3) = 84');
  assert.strictEqual(cell.fromVault30, true);
  assert.strictEqual(cell.breakdown.int30Display, '89');
  assert.strictEqual(cell.breakdown.int30FromVault, true);
}

// ---------------------------------------------------------------------------
// 3. No external score (even if 30% exists) -> current grade ONLY, no 30% dot;
//    and without current -> '—'
// ---------------------------------------------------------------------------
{
  const curInfo = CombinedSheet.pickCurrentGrade([
    { groupId: 'g3', subject: 'ספרות יב1', avg: 77, n: 2, events: [{ score: 77, date: '2026-04-10' }] }
  ], ['ספרות']);

  const litOnly30 = {
    id: 'literature', name: 'ספרות',
    comps: [
      { code: '8281', codes: ['8281'], weight: 70, internal: false, state: 'missing' },
      { code: '8283', codes: ['8283'], weight: 30, internal: true, state: 'num', num: 88, fromVault30: true }
    ]
  };

  const withCur = CombinedSheet.resolveCellState(litOnly30, curInfo, { passGrade: 55 });
  assert.strictEqual(withCur.tier, 'current');
  assert.strictEqual(withCur.displayText, '77');
  assert.strictEqual(withCur.breakdown.int30Display, '88');

  const withoutCur = CombinedSheet.resolveCellState(litOnly30, null, { passGrade: 55 });
  assert.strictEqual(withoutCur.tier, 'empty');
  assert.strictEqual(withoutCur.displayText, '—');
}

// ---------------------------------------------------------------------------
// 4. Duplicate current groups: NO averaging, latest date / largest event count
// ---------------------------------------------------------------------------
{
  const groupsMap = new Map([
    ['oldG', { name: 'מתמטיקה 4 יח"ל קבוצה ישנה [oldG]' }],
    ['newG', { name: 'מתמטיקה 3 יח"ל קבוצה חדשה [newG]' }]
  ]);
  const dupByDate = CombinedSheet.pickCurrentGrade([
    { groupId: 'oldG', subject: 'מתמטיקה 4 יח"ל', avg: 40, n: 5, events: [{ score: 40, date: '15/10/2025' }] },
    { groupId: 'newG', subject: 'מתמטיקה 3 יח"ל', avg: 85, n: 2, events: [{ score: 85, date: '20/03/2026' }] }
  ], ['מתמטיקה'], groupsMap);

  assert.strictEqual(dupByDate.rounded, 85);
  assert.strictEqual(dupByDate.duplicate, true);

  const dupByCount = CombinedSheet.pickCurrentGrade([
    { groupId: 'a', subject: 'אנגלית 4 יח"ל', avg: 50, n: 1, events: [{ score: 50 }] },
    { groupId: 'b', subject: 'אנגלית 5 יח"ל', avg: 92, n: 4, events: [{ score: 90 }, { score: 94 }, { score: 92 }, { score: 92 }] }
  ], ['אנגלית']);
  assert.strictEqual(dupByCount.rounded, 92);

  const singleZero = CombinedSheet.pickCurrentGrade([
    { groupId: 'z', subject: 'עברית', avg: 0, n: 1, events: [{ score: 0, date: '2026-01-05' }] }
  ], ['עברית']);
  assert.strictEqual(singleZero, null);
}

// ---------------------------------------------------------------------------
// 5. buildModel: 5-column breakdown, single expanded subject, sorting, legend
// ---------------------------------------------------------------------------
{
  const rules = {
    passGrade: 55,
    coreSubjects: [
      { id: 'hebrew', name: 'עברית', keywords: ['עברית'], enabled: true },
      { id: 'english', name: 'אנגלית', variableUnits: true, keywords: ['אנגלית'], enabled: true },
      { id: 'math', name: 'מתמטיקה', variableUnits: true, keywords: ['מתמטיקה'], enabled: true },
      { id: 'history', name: 'היסטוריה', keywords: ['היסטוריה'], enabled: true },
      { id: 'literature', name: 'ספרות', keywords: ['ספרות'], enabled: true },
      { id: 'civics', name: 'אזרחות', keywords: ['אזרחות'], enabled: true },
      { id: 'tanach', name: 'תנ"ך', keywords: ['תנ"ך'], enabled: true }
    ],
    majors: [
      { id: 'physics', name: 'פיזיקה', keywords: ['פיזיקה'], codes: ['36381'], enabled: true }
    ],
    questionnaires: {}
  };

  const makeMockDeps = () => ({
    Config: { rulesForGrade: () => rules },
    Vault30: { isActive: () => false },
    Store: {
      groups: new Map(),
      bagrutBest: () => null,
      activeCurrentOf: tz => (tz === '111' ? [{ groupId: 'p1', subject: 'ספרות יב1', avg: 75, n: 2, events: [{ score: 75, date: '2026-03-01' }] }] : []),
      attemptsOf: tz => {
        if (tz === '111') return [{ code: '22261', submission: '85', exam: '75', final: '80', cls: { kind: 'num', num: 80 } }];
        if (tz === '222') return [{ code: '22261', submission: '95', exam: '95', final: '95', cls: { kind: 'num', num: 95 } }];
        return [];
      }
    },
    BagrutEngine: {
      evaluate: tz => ({
        tz,
        subjects: rules.coreSubjects.map(s => {
          if (s.id === 'history') {
            if (tz === '111') {
              return {
                id: 'history', name: 'היסטוריה', comps: [
                  { code: '22261', codes: ['22261'], weight: 70, internal: false, state: 'num', num: 80 },
                  { code: '22283', codes: ['22283'], weight: 30, internal: true, state: 'missing' }
                ]
              };
            }
            if (tz === '222') {
              return {
                id: 'history', name: 'היסטוריה', comps: [
                  { code: '22261', codes: ['22261'], weight: 70, internal: false, state: 'num', num: 95 },
                  { code: '22283', codes: ['22283'], weight: 30, internal: true, state: 'num', num: 90 }
                ]
              };
            }
          }
          if (s.id === 'literature' && tz === '111') {
            return {
              id: 'literature', name: 'ספרות', comps: [
                { code: '8281', codes: ['8281'], weight: 70, internal: false, state: 'missing' },
                { code: '8283', codes: ['8283'], weight: 30, internal: true, state: 'num', num: 88 }
              ]
            };
          }
          return { id: s.id, name: s.name, variableUnits: !!s.variableUnits, units: s.variableUnits ? '4' : 2, comps: [] };
        }),
        major: { cands: [] },
        internals: [],
        manualReview: { foreignCodes: [] }
      })
    }
  });

  const students = [
    { tz: '333', name: 'גיל' },   // empty history
    { tz: '111', name: 'אורי' },  // history: 80*0.7 = 56
    { tz: '222', name: 'נועה' }   // history: 95*0.7 + 90*0.3 = 94
  ];

  // Expand history -> 5 sub-columns (30%, הגשה, בחינה, סופי שאלון, סופי מקצוע)
  const modelExp = CombinedSheet.buildModel(students, 'יב', {
    combinedExpanded: 'core:history',
    combinedSim100: false,
    sort: 'combined:core:history',
    sortDir: 'desc'
  }, makeMockDeps());

  assert.strictEqual(modelExp.expandedKey, 'core:history');
  assert.deepStrictEqual(modelExp.expandedSubCols.map(c => c.label), ['30%', 'הגשה', 'בחינה', 'סופי שאלון', 'סופי מקצוע']);

  // Verify descending sort order with empty ('333') always at the end
  assert.deepStrictEqual(modelExp.visibleStudents.map(s => s.tz), ['222', '111', '333']);

  // Verify ascending sort order still keeps empty ('333') at the end
  const modelAsc = CombinedSheet.buildModel(students, 'יב', {
    combinedExpanded: 'core:civics', // opening another subject automatically replaces history
    sort: 'combined:core:history',
    sortDir: 'asc'
  }, makeMockDeps());
  assert.strictEqual(modelAsc.expandedKey, 'core:civics');
  assert.deepStrictEqual(modelAsc.visibleStudents.map(s => s.tz), ['111', '222', '333']);

  // Verify rendered HTML of expanded row has all 5 cells and NO partial/30%-dot markup
  const row111Html = CombinedSheet.renderRowCells(modelExp, students[1]);
  assert.ok(row111Html.includes('data-cs-sub="core:history:int30"'));
  assert.ok(row111Html.includes('data-cs-sub="core:history:submission"'));
  assert.ok(row111Html.includes('>85<'));
  assert.ok(row111Html.includes('data-cs-sub="core:history:exam"'));
  assert.ok(row111Html.includes('>75<'));
  assert.ok(row111Html.includes('data-cs-sub="core:history:extFinal"'));
  assert.ok(row111Html.includes('>80<'));
  assert.ok(row111Html.includes('data-cs-sub="core:history:final"'));
  assert.ok(row111Html.includes('>56<'));
  assert.ok(!row111Html.includes('cs-partial'), 'no dashed partial class');
  assert.ok(!row111Html.includes('cs-int-dot'), 'no 30% dot next to current');

  // Legend has exactly 2 items
  const legend = CombinedSheet.renderLegend();
  assert.ok(legend.includes('גלולה = בגרות'));
  assert.ok(legend.includes('טקסט נקי = שוטף'));
  assert.ok(!legend.includes('בגרות חלקית'));
}

// ---------------------------------------------------------------------------
// 6. Regression test: TrackingView.loadGradeLayout must NOT reset combined sort
// ---------------------------------------------------------------------------
{
  const root = path.join(__dirname, '..');
  const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
  const storageMap = new Map();
  storageMap.set('sd.tracking.layout.v1', JSON.stringify({
    grades: { 'יב': { columnOrder: [], hiddenCols: [], sort: 'class', sortDir: 'asc', showSparseCurrent: false, colWidths: {} } }
  }));
  const ctx = {
    console,
    window: {},
    document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] },
    localStorage: {
      getItem: k => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => storageMap.set(String(k), String(v)),
      removeItem: k => storageMap.delete(k)
    },
    addEventListener: () => {},
    dispatchEvent: () => {},
    Util: { esc: s => String(s ?? ''), GRADE_KEYS: ['י', 'יא', 'יב'], normQuestionnaireCode: s => String(s ?? '') },
    Config: { _read: k => (storageMap.has(k) ? JSON.parse(storageMap.get(k)) : null), _write: () => ({ ok: true }) },
    Tracking: { get: () => ({ status: null, notes: [] }), notes: () => [] },
    Store: { trainees: new Map() },
    CombinedSheet
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('js/views/trackingView.js'), ctx);

  const app = {
    state: {
      filters: { grade: 'יב', cls: 'all' },
      tracking: { viewMode: 'grade', sheetMode: 'combined', sheet: true, sort: 'combined:core:history', sortDir: 'desc', combinedExpanded: 'core:history' }
    }
  };
  // Simulate Firestore sd:tracking-layout snapshot echo triggering force reload
  ctx.TrackingView.loadGradeLayout(app, 'יב', true);
  assert.strictEqual(app.state.tracking.sort, 'combined:core:history', 'combined sort must survive loadGradeLayout');
  assert.strictEqual(app.state.tracking.sortDir, 'desc', 'combined sortDir must survive loadGradeLayout');
}

console.log('combined-sheet.test.cjs: ALL PASSED');
