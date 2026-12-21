'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const CombinedSheet = require('../js/views/combinedSheet.js');

// ---------------------------------------------------------------------------
// 1. Uri Ben Shlosh scenario: Math 5u (Q1=72, Q2 missing, current=5)
//    - BagrutEngine receives real sim100 value
//    - Collapsed shows 5 (current, red striped) — NOT 72
//    - Expanded shows Q1=72, Q2=—, סופי מקצוע=—, שוטף=5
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
    Store: {
      groups: new Map(),
      missed: [
        { tz: 'uri', groupId: 'h1', subject: 'היסטוריה יב1', eventName: 'מבחן 1' }
      ],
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
              id: 'hebrew', name: 'עברית',
              final: opts.sim100 ? 86 : null,
              comps: [
                { code: '11281', codes: ['11281'], weight: 70, internal: false, state: 'num', num: 80 },
                { code: '11283', codes: ['11283'], weight: 30, internal: true, state: opts.sim100 ? 'num' : 'missing', ...(opts.sim100 ? { num: 100, simulated: true } : {}) }
              ]
            },
            {
              // English 5u: Module E done, Module G has pre-submitted magen (incompleteAttempt), COBE missing + live current 88
              id: 'english', name: 'אנגלית', variableUnits: true, units: '5', final: null,
              comps: [
                { code: '16481', codes: ['16481'], weight: 27, internal: false, state: 'num', num: 92 },
                { code: '16582', codes: ['16582'], weight: 27, internal: false, state: 'missing', incompleteAttempt: true },
                { code: '16583', codes: ['16583'], weight: 26, internal: true, state: 'missing' },
                { code: '16586', codes: ['16586'], weight: 20, internal: false, state: 'missing' }
              ]
            },
            {
              // Uri Math 5u: Q1=72, Q2 missing, current=5
              id: 'math', name: 'מתמטיקה', variableUnits: true, units: '5', final: null,
              comps: [
                { code: '35581', codes: ['35581'], weight: 60, internal: false, state: 'num', num: 72 },
                { code: '35582', codes: ['35582'], weight: 40, internal: false, state: 'missing' }
              ]
            },
            {
              // History: no bagrut, avg=null + 1 missed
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

  // 1a. Collapsed + sim100=false
  const mOff = CombinedSheet.buildModel(students, 'יב', { combinedSim100: false }, deps);
  assert.deepStrictEqual(evalCalls[0].opts, { useCurrent: false, sim100: false, useVault30: false });

  const uriRowOff = mOff.rowsByTz.get('uri');
  // Math 5u: must show current 5 (red), NOT 72!
  const mathCell = uriRowOff.coreCells.get('math');
  assert.strictEqual(mathCell.tier, 'current');
  assert.strictEqual(mathCell.displayText, '5');
  assert.strictEqual(mathCell.trafficTier, 'low');

  // English 5u: incompleteAttempt with missing COBE + live current -> must show current 88, NOT "לא ניגש"!
  const engCell = uriRowOff.coreCells.get('english');
  assert.strictEqual(engCell.tier, 'current');
  assert.strictEqual(engCell.displayText, '88');
  assert.strictEqual(engCell.trafficTier, 'high');

  // Hebrew 70/30 without 30% + sim100=false -> 80*0.70 = 56
  const hebOff = uriRowOff.coreCells.get('hebrew');
  assert.strictEqual(hebOff.tier, 'bagrut');
  assert.strictEqual(hebOff.displayText, '56');

  // History (avg=null + 1 missed): collapsed cell shows clean "—", NO "ללא ציון" and NO "1 הוחמץ" in HTML!
  const histCollapsedHtml = CombinedSheet.renderRowCells(mOff, students[0]);
  const visibleCollapsed = histCollapsedHtml.replace(/\btitle="[^"]*"/g, '');
  assert.ok(!visibleCollapsed.includes('ללא ציון'), 'collapsed cell must never render ללא ציון');
  assert.ok(!visibleCollapsed.includes('הוחמץ'), 'collapsed cell must never render הוחמץ');
  assert.ok(histCollapsedHtml.includes('1 הוחמץ'), 'missed info remains in tooltip');

  // 1b. Expanded Math 5u: Q1=72, Q2=—, סופי מקצוע=—, שוטף=5
  const mExpMath = CombinedSheet.buildModel(students, 'יב', { combinedExpanded: 'core:math', combinedSim100: false }, deps);
  const mathExpHtml = CombinedSheet.renderRowCells(mExpMath, students[0]);
  assert.ok(mathExpHtml.includes('data-cs-sub="core:math:q0"') && mathExpHtml.includes('>72<'));
  assert.ok(mathExpHtml.includes('data-cs-sub="core:math:q1"') && mathExpHtml.includes('cs-empty'));
  assert.ok(mathExpHtml.includes('data-cs-sub="core:math:final"') && !mathExpHtml.includes('data-cs-sub="core:math:final" title="מתמטיקה (5 יח&quot;ל) | 72"'));
  assert.ok(mathExpHtml.includes('data-cs-sub="core:math:current"') && mathExpHtml.includes('>5<'));

  // 1c. Expanded History (70/30 core subject): includes שוטף column with ללא ציון + 1 הוחמץ!
  const mExpHist = CombinedSheet.buildModel(students, 'יב', { combinedExpanded: 'core:history', combinedSim100: false }, deps);
  assert.deepStrictEqual(mExpHist.expandedSubCols.map(c => c.label), ['30%', 'הגשה', 'בחינה', 'סופי שאלון', 'סופי מקצוע', 'שוטף']);
  const histExpHtml = CombinedSheet.renderRowCells(mExpHist, students[0]);
  assert.ok(histExpHtml.includes('data-cs-sub="core:history:current"'));
  assert.ok(histExpHtml.includes('ללא ציון') && histExpHtml.includes('1 הוחמץ'), 'expanded current column shows ללא ציון + 1 הוחמץ');

  // 1d. sim100=true passed directly to BagrutEngine -> takes sub.final = 86 directly
  const mOn = CombinedSheet.buildModel(students, 'יב', { combinedSim100: true }, deps);
  assert.strictEqual(evalCalls[evalCalls.length - 1].opts.sim100, true, 'real sim100 must be passed to BagrutEngine.evaluate');
  assert.strictEqual(mOn.rowsByTz.get('uri').coreCells.get('hebrew').displayText, '86');
}

// ---------------------------------------------------------------------------
// 2. Blocked exam & no-show without current (e.g. 11th grade History closed)
// ---------------------------------------------------------------------------
{
  const blocked = CombinedSheet.resolveCellState({
    id: 'history', name: 'היסטוריה', final: null,
    comps: [
      { code: '22261', codes: ['22261'], weight: 70, internal: false, state: 'missing', failed: true, blocked: true },
      { code: '22283', codes: ['22283'], weight: 30, internal: true, state: 'missing' }
    ]
  }, null, { passGrade: 55, sim100: true });
  assert.strictEqual(blocked.tier, 'bagrut');
  assert.strictEqual(blocked.displayText, 'חסם');
  assert.strictEqual(blocked.trafficTier, 'low');

  const noShowNoCurrent = CombinedSheet.resolveCellState({
    id: 'history', name: 'היסטוריה', final: null,
    comps: [
      { code: '22261', codes: ['22261'], weight: 70, internal: false, state: 'missing', incompleteAttempt: true },
      { code: '22283', codes: ['22283'], weight: 30, internal: true, state: 'num', num: 90 }
    ]
  }, null, { passGrade: 55, sim100: true });
  assert.strictEqual(noShowNoCurrent.tier, 'bagrut');
  assert.strictEqual(noShowNoCurrent.displayText, 'לא ניגש');
  assert.strictEqual(noShowNoCurrent.trafficTier, 'low');
}

// ---------------------------------------------------------------------------
// 3. Legend & Pinned column order (combined = light -> notes -> name -> עברית)
// ---------------------------------------------------------------------------
{
  const legend = CombinedSheet.renderLegend();
  assert.ok(legend.includes('cs-legend-bagrut') && legend.includes('בגרות'));
  assert.ok(legend.includes('cs-legend-curr') && legend.includes('שוטף'));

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
    console, window: {},
    document: { getElementById: id => (id === 'trackingRoot' ? fakeHost : null), querySelector: () => null, querySelectorAll: () => [] },
    localStorage: { getItem: k => (storageMap.has(k) ? storageMap.get(k) : null), setItem: (k, v) => storageMap.set(String(k), String(v)), removeItem: k => storageMap.delete(k) },
    addEventListener: () => {}, dispatchEvent: () => {},
    Util: { esc: s => String(s ?? ''), GRADE_KEYS: ['י', 'יא', 'יב'], gl: g => g, normQuestionnaireCode: s => String(s ?? '') },
    Config: { _read: k => (storageMap.has(k) ? JSON.parse(storageMap.get(k)) : null), _write: () => ({ ok: true }), rulesForGrade: () => rules, classLabel: c => c },
    Tracking: { data: {}, idKey: tz => tz, get: () => ({ status: null, notes: [] }), notes: () => [] },
    SadinView: { trackingRows: list => list.map(t => ({ t, subjects: new Map(), overall: null })) },
    Store: { trainees: new Map([['111', { tz: '111', name: 'אורי', gradeKey: 'יב', classKey: 'יב1', inRoster: true }]]), groups: new Map(), missed: [], activeCurrentOf: () => [], attemptsOf: () => [] },
    BagrutEngine: { evaluate: tz => ({ tz, subjects: [{ id: 'hebrew', name: 'עברית', comps: [] }], major: { cands: [] }, internals: [], manualReview: { foreignCodes: [] } }) }
  };
  ctx.window = ctx; ctx.globalThis = ctx;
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
  const idxLight = renderedHtml.indexOf('tracking-pin-light');
  const idxNotes = renderedHtml.indexOf('tracking-pin-notes');
  const idxName = renderedHtml.indexOf('tracking-pin-name');
  const idxHebrew = renderedHtml.indexOf('עברית');
  assert.ok(idxLight > 0 && idxNotes > idxLight && idxName > idxNotes && idxHebrew > idxName);
  ctx.TrackingView.loadGradeLayout(app, 'יב', true);
  assert.strictEqual(app.state.tracking.sort, 'combined:core:hebrew');
}

console.log('combined-sheet.test.cjs: ALL PASSED');
