'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const CombinedSheet = require('../js/views/combinedSheet.js');

// ---------------------------------------------------------------------------
// 1. Engine flags BEFORE any numeric calculation: blocked & incompleteAttempt
//    (even when sim100=true!)
// ---------------------------------------------------------------------------
{
  const blockedSubj = {
    id: 'history', name: 'היסטוריה',
    comps: [
      { code: '22261', codes: ['22261'], weight: 70, internal: false, state: 'missing', failed: true, blocked: true },
      { code: '22283', codes: ['22283'], weight: 30, internal: true, state: 'missing' }
    ]
  };
  const blockedAttempts = [{ code: '22261', submission: '88', exam: '4', final: 'חסם', cls: { kind: 'fail', block: true } }];

  const blkOff = CombinedSheet.resolveCellState(blockedSubj, null, { passGrade: 55, sim100: false, attempts: blockedAttempts });
  assert.strictEqual(blkOff.tier, 'bagrut');
  assert.strictEqual(blkOff.displayText, 'חסם');
  assert.strictEqual(blkOff.trafficTier, 'low');
  assert.strictEqual(blkOff.fail, true);

  const blkOn = CombinedSheet.resolveCellState(blockedSubj, null, { passGrade: 55, sim100: true, attempts: blockedAttempts });
  assert.strictEqual(blkOn.tier, 'bagrut');
  assert.strictEqual(blkOn.displayText, 'חסם', 'sim100 must NEVER fix a blocked exam');
  assert.strictEqual(blkOn.trafficTier, 'low');
  assert.strictEqual(blkOn.fail, true);

  // incompleteAttempt (submission without exam -> "לא ניגש", even with sim100=true)
  const noShowSubj = {
    id: 'civics', name: 'אזרחות',
    comps: [
      { code: '34281', codes: ['34281'], weight: 70, internal: false, state: 'missing', incompleteAttempt: true },
      { code: '34283', codes: ['34283'], weight: 30, internal: true, state: 'num', num: 90 }
    ]
  };
  const noShowAttempts = [{ code: '34281', submission: '85', exam: '', final: '', partial: 'magen', cls: { kind: 'none' } }];

  const nsOn = CombinedSheet.resolveCellState(noShowSubj, null, { passGrade: 55, sim100: true, attempts: noShowAttempts });
  assert.strictEqual(nsOn.tier, 'bagrut');
  assert.strictEqual(nsOn.displayText, 'לא ניגש', 'sim100 must NEVER turn submission-only into passing');
  assert.strictEqual(nsOn.trafficTier, 'low');
  assert.strictEqual(nsOn.fail, true);
  assert.strictEqual(nsOn.breakdown.extFinalDisplay, 'לא ניגש');
}

// ---------------------------------------------------------------------------
// 2. 70/30 scoring & traffic-light tiers (high / mid / low)
// ---------------------------------------------------------------------------
{
  const civics80 = {
    id: 'civics', name: 'אזרחות',
    comps: [
      { code: '34281', codes: ['34281'], weight: 70, internal: false, state: 'num', num: 80 },
      { code: '34283', codes: ['34283'], weight: 30, internal: true, state: 'missing' }
    ]
  };
  const off80 = CombinedSheet.resolveCellState(civics80, null, { passGrade: 55, sim100: false });
  assert.strictEqual(off80.displayText, '56');
  assert.strictEqual(off80.trafficTier, 'mid', '56 is borderline orange (55-69)');

  const on80 = CombinedSheet.resolveCellState(civics80, null, { passGrade: 55, sim100: true });
  assert.strictEqual(on80.displayText, '86');
  assert.strictEqual(on80.trafficTier, 'high', '86 is green (70+)');

  const civics70 = {
    id: 'civics', name: 'אזרחות',
    comps: [
      { code: '34281', codes: ['34281'], weight: 70, internal: false, state: 'num', num: 70 },
      { code: '34283', codes: ['34283'], weight: 30, internal: true, state: 'missing' }
    ]
  };
  const off70 = CombinedSheet.resolveCellState(civics70, null, { passGrade: 55, sim100: false });
  assert.strictEqual(off70.displayText, '49');
  assert.strictEqual(off70.trafficTier, 'low', '49 is red (<55)');
}

// ---------------------------------------------------------------------------
// 3. Current grade with missed exams: avg==null+missed & avg===0+missed
// ---------------------------------------------------------------------------
{
  // avg == null + missed: 1 -> red cell with "ללא ציון" + "1 הוחמץ" (NOT "—")
  const curNullMissed = CombinedSheet.pickCurrentGrade([
    { groupId: 'g1', subject: 'מתמטיקה 4 יח"ל', avg: null, events: [], missedCount: 1 }
  ], ['מתמטיקה']);
  assert.ok(curNullMissed, 'must not drop entry when missedCount > 0');
  const cellNullMissed = CombinedSheet.resolveCellState({ id: 'math', name: 'מתמטיקה', comps: [] }, curNullMissed, { passGrade: 55 });
  assert.strictEqual(cellNullMissed.tier, 'current');
  assert.strictEqual(cellNullMissed.trafficTier, 'low');
  assert.strictEqual(cellNullMissed.displayText, 'ללא ציון');
  assert.strictEqual(cellNullMissed.missedCount, 1);

  // avg === 0 + missed: 1 -> red cell with "0" + "1 הוחמץ" (NOT dropped!)
  const curZeroMissed = CombinedSheet.pickCurrentGrade([
    { groupId: 'g2', subject: 'אנגלית 4 יח"ל', avg: 0, events: [{ score: 0, date: '2026-03-01' }], missedCount: 1 }
  ], ['אנגלית']);
  assert.ok(curZeroMissed, 'must keep 0 when missedCount > 0');
  const cellZeroMissed = CombinedSheet.resolveCellState({ id: 'english', name: 'אנגלית', comps: [] }, curZeroMissed, { passGrade: 55 });
  assert.strictEqual(cellZeroMissed.tier, 'current');
  assert.strictEqual(cellZeroMissed.trafficTier, 'low');
  assert.strictEqual(cellZeroMissed.displayText, '0');
  assert.strictEqual(cellZeroMissed.missedCount, 1);

  // Regular score + missed: 2 -> green cell with score + "2 הוחמצו"
  const curGoodMissed = CombinedSheet.pickCurrentGrade([
    { groupId: 'g3', subject: 'ספרות יב1', avg: 82, events: [{ score: 82, date: '2026-03-01' }], missedCount: 2 }
  ], ['ספרות']);
  const cellGoodMissed = CombinedSheet.resolveCellState({ id: 'literature', name: 'ספרות', comps: [] }, curGoodMissed, { passGrade: 55 });
  assert.strictEqual(cellGoodMissed.tier, 'current');
  assert.strictEqual(cellGoodMissed.trafficTier, 'high');
  assert.strictEqual(cellGoodMissed.displayText, '82');
  assert.strictEqual(cellGoodMissed.missedCount, 2);

  // Duplicate groups without averaging still works
  const dup = CombinedSheet.pickCurrentGrade([
    { groupId: 'oldG', subject: 'מתמטיקה 4', avg: 40, events: [{ score: 40, date: '15/10/2025' }] },
    { groupId: 'newG', subject: 'מתמטיקה 3', avg: 85, events: [{ score: 85, date: '20/03/2026' }] }
  ], ['מתמטיקה']);
  assert.strictEqual(dup.rounded, 85);
  assert.strictEqual(dup.duplicate, true);
}

// ---------------------------------------------------------------------------
// 4. HTML class separation (bagrut vs current full traffic fills) + expanded no-show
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
    majors: [],
    questionnaires: {}
  };

  const deps = {
    Config: { rulesForGrade: () => rules },
    Vault30: { isActive: () => false },
    Store: {
      groups: new Map(),
      missed: [{ tz: '111', groupId: 'm1', subject: 'מתמטיקה 4 יח"ל', eventName: 'מבחן 1' }],
      isActiveMissed: () => true,
      bagrutBest: () => null,
      activeCurrentOf: tz => (tz === '111' ? [
        { groupId: 'm1', subject: 'מתמטיקה 4 יח"ל', avg: null, events: [] },
        { groupId: 'l1', subject: 'ספרות יב1', avg: 78, events: [{ score: 78, date: '2026-03-01' }] }
      ] : []),
      attemptsOf: () => [{ code: '34281', submission: '85', exam: '', final: '', partial: 'magen', cls: { kind: 'none' } }]
    },
    BagrutEngine: {
      evaluate: tz => ({
        tz,
        subjects: rules.coreSubjects.map(s => {
          if (s.id === 'hebrew') {
            return {
              id: 'hebrew', name: 'עברית', comps: [
                { code: '11281', codes: ['11281'], weight: 70, internal: false, state: 'num', num: 84 },
                { code: '11283', codes: ['11283'], weight: 30, internal: true, state: 'num', num: 90 }
              ]
            };
          }
          if (s.id === 'civics') {
            return {
              id: 'civics', name: 'אזרחות', comps: [
                { code: '34281', codes: ['34281'], weight: 70, internal: false, state: 'missing', incompleteAttempt: true },
                { code: '34283', codes: ['34283'], weight: 30, internal: true, state: 'missing' }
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
  };

  const students = [{ tz: '111', name: 'אורי' }];
  const model = CombinedSheet.buildModel(students, 'יב', { combinedExpanded: 'core:civics', combinedSim100: true }, deps);
  const html = CombinedSheet.renderRowCells(model, students[0]);

  assert.ok(html.includes('cs-src-bagrut cs-tl-high'), 'bagrut pass gets rich full traffic-light class');
  assert.ok(html.includes('cs-src-current cs-tl-high'), 'current pass gets soft full traffic-light class');
  assert.ok(html.includes('cs-src-current cs-tl-low'), 'missed current without grade gets red class');
  assert.ok(html.includes('ללא ציון') && html.includes('1 הוחמץ'), 'missed current renders ללא ציון + 1 הוחמץ');
  assert.ok(html.includes('data-cs-sub="core:civics:final"') && html.includes('לא ניגש') && html.includes('cs-src-bagrut cs-tl-low'), 'expanded final shows red לא ניגש even with sim100=true');
}

// ---------------------------------------------------------------------------
// 5. Pinned column order in TrackingView: combined = רמזור -> הערות -> חניך -> עברית
//    while current keeps רמזור -> חניך -> הערות, AND sort survives loadGradeLayout
// ---------------------------------------------------------------------------
{
  const root = path.join(__dirname, '..');
  const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
  const storageMap = new Map();
  storageMap.set('sd.tracking.layout.v1', JSON.stringify({
    grades: { 'יב': { columnOrder: [], hiddenCols: [], sort: 'class', sortDir: 'asc', showSparseCurrent: false, colWidths: {} } }
  }));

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

  const ctx = {
    console,
    window: {},
    document: {
      getElementById: id => (id === 'trackingRoot' ? fakeHost : null),
      querySelector: () => null,
      querySelectorAll: () => []
    },
    localStorage: {
      getItem: k => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => storageMap.set(String(k), String(v)),
      removeItem: k => storageMap.delete(k)
    },
    addEventListener: () => {},
    dispatchEvent: () => {},
    Util: { esc: s => String(s ?? ''), GRADE_KEYS: ['י', 'יא', 'יב'], gl: g => g, normQuestionnaireCode: s => String(s ?? '') },
    Config: {
      _read: k => (storageMap.has(k) ? JSON.parse(storageMap.get(k)) : null),
      _write: () => ({ ok: true }),
      rulesForGrade: () => rules,
      classLabel: c => c
    },
    Tracking: { data: {}, idKey: tz => tz, get: () => ({ status: null, notes: [] }), notes: () => [] },
    SadinView: { trackingRows: list => list.map(t => ({ t, subjects: new Map(), overall: null })) },
    Store: {
      trainees: new Map([['111', { tz: '111', name: 'אורי', gradeKey: 'יב', classKey: 'יב1', inRoster: true }]]),
      groups: new Map(),
      missed: [],
      activeCurrentOf: () => [],
      attemptsOf: () => []
    },
    BagrutEngine: {
      evaluate: tz => ({ tz, subjects: [{ id: 'hebrew', name: 'עברית', comps: [] }], major: { cands: [] }, internals: [], manualReview: { foreignCodes: [] } })
    }
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('js/views/combinedSheet.js'), ctx);
  vm.runInContext(read('js/views/trackingView.js'), ctx);

  const app = {
    state: {
      filters: { grade: 'יב', cls: 'all' },
      tracking: { viewMode: 'grade', sheetMode: 'combined', sheet: true, sort: 'combined:core:hebrew', sortDir: 'desc' }
    }
  };
  ctx.TrackingView.render(app);

  // Verify pinned header order in combined: light -> notes -> name -> עברית
  const idxLight = renderedHtml.indexOf('tracking-pin-light');
  const idxNotes = renderedHtml.indexOf('tracking-pin-notes');
  const idxName = renderedHtml.indexOf('tracking-pin-name');
  const idxHebrew = renderedHtml.indexOf('עברית');
  assert.ok(idxLight > 0 && idxNotes > idxLight && idxName > idxNotes && idxHebrew > idxName,
    'combined mode pinned order must be light -> notes -> name -> עברית');

  // Sort still survives loadGradeLayout
  ctx.TrackingView.loadGradeLayout(app, 'יב', true);
  assert.strictEqual(app.state.tracking.sort, 'combined:core:hebrew');
}

console.log('combined-sheet.test.cjs: ALL PASSED');
