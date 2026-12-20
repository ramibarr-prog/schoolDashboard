'use strict';
const assert = require('assert');
const CombinedSheet = require('../js/views/combinedSheet.js');

// ---------------------------------------------------------------------------
// 1. Full Bagrut (pass & fail) overrides current, current goes into tooltip
// ---------------------------------------------------------------------------
{
  const curInfo = CombinedSheet.pickCurrentGrade([
    { groupId: 'g1', subject: 'היסטוריה יב1', teacher: 'דני', avg: 62, n: 3, events: [{ score: 62, date: '2026-02-01' }] }
  ], ['היסטוריה']);

  const fullPass = CombinedSheet.resolveCellState({
    id: 'history', name: 'היסטוריה', final: 84, status: 'pass',
    comps: [
      { code: '22261', weight: 70, internal: false, state: 'num', num: 82 },
      { code: '22283', weight: 30, internal: true, state: 'num', num: 89, fromVault30: true }
    ]
  }, curInfo, { passGrade: 55 });

  assert.strictEqual(fullPass.tier, 'full');
  assert.strictEqual(fullPass.displayText, '84');
  assert.strictEqual(fullPass.pass, true);
  assert.strictEqual(fullPass.fail, false);
  assert.strictEqual(fullPass.fromVault30, true);
  assert.ok(fullPass.tooltip.includes('שוטף: 62'), 'current grade should be in tooltip');
  assert.ok(fullPass.tooltip.includes('כספת 30%'), 'vault30 should be mentioned in tooltip');

  const fullFail = CombinedSheet.resolveCellState({
    id: 'history', name: 'היסטוריה', final: 48, status: 'fail',
    comps: [
      { code: '22261', weight: 70, internal: false, state: 'num', num: 45 },
      { code: '22283', weight: 30, internal: true, state: 'num', num: 55 }
    ]
  }, curInfo, { passGrade: 55 });

  assert.strictEqual(fullFail.tier, 'full');
  assert.strictEqual(fullFail.displayText, '48');
  assert.strictEqual(fullFail.pass, false);
  assert.strictEqual(fullFail.fail, true);
  assert.strictEqual(fullFail.fromVault30, false);
  assert.ok(fullFail.tooltip.includes('שוטף: 62'));
}

// ---------------------------------------------------------------------------
// 2. 70% external present without 30% -> 70% overrides current
// ---------------------------------------------------------------------------
{
  const curInfo = CombinedSheet.pickCurrentGrade([
    { groupId: 'g2', subject: 'אזרחות יב2', avg: 91, n: 4, events: [{ score: 91, date: '2026-03-01' }] }
  ], ['אזרחות']);

  const partialExt = CombinedSheet.resolveCellState({
    id: 'civics', name: 'אזרחות', final: null, status: 'await',
    comps: [
      { code: '34281', weight: 70, internal: false, state: 'num', num: 74 },
      { code: '34283', weight: 30, internal: true, state: 'missing' }
    ]
  }, curInfo, { passGrade: 55 });

  assert.strictEqual(partialExt.tier, 'partial_external');
  assert.strictEqual(partialExt.displayText, '74');
  assert.strictEqual(partialExt.partialTag, '70%');
  assert.ok(partialExt.tooltip.includes('34281'));
  assert.ok(partialExt.tooltip.includes('חסר: 30%'));
  assert.ok(partialExt.tooltip.includes('שוטף: 91'));
}

// ---------------------------------------------------------------------------
// 3. 30% internal only (Mashov or Vault30) -> current overrides 30%;
//    without current -> displays 30% so cell does not appear empty
// ---------------------------------------------------------------------------
{
  const curInfo = CombinedSheet.pickCurrentGrade([
    { groupId: 'g3', subject: 'ספרות יב1', avg: 77, n: 2, events: [{ score: 77, date: '2026-04-10' }] }
  ], ['ספרות']);

  const intOnlyWithCur = CombinedSheet.resolveCellState({
    id: 'literature', name: 'ספרות', final: null, status: 'pending',
    comps: [
      { code: '8281', weight: 70, internal: false, state: 'missing' },
      { code: '8283', weight: 30, internal: true, state: 'num', num: 88, fromVault30: true }
    ]
  }, curInfo, { passGrade: 55 });

  assert.strictEqual(intOnlyWithCur.tier, 'internal_only_with_current');
  assert.strictEqual(intOnlyWithCur.displayText, '77');
  assert.strictEqual(intOnlyWithCur.hasInternal30, true);
  assert.strictEqual(intOnlyWithCur.internal30FromVault, true);
  assert.strictEqual(intOnlyWithCur.fromVault30, false);
  assert.ok(intOnlyWithCur.tooltip.includes('שוטף: 77'));
  assert.ok(intOnlyWithCur.tooltip.includes('פנימי 30%: 88 · כספת 30%'));

  const intOnlyNoCur = CombinedSheet.resolveCellState({
    id: 'literature', name: 'ספרות', final: null, status: 'pending',
    comps: [
      { code: '8281', weight: 70, internal: false, state: 'missing' },
      { code: '8283', weight: 30, internal: true, state: 'num', num: 88, fromVault30: true }
    ]
  }, null, { passGrade: 55 });

  assert.strictEqual(intOnlyNoCur.tier, 'internal_only_no_current');
  assert.strictEqual(intOnlyNoCur.displayText, '88');
  assert.strictEqual(intOnlyNoCur.fromVault30, true);

  // Mashov 30% (not from vault)
  const intMashovWithCur = CombinedSheet.resolveCellState({
    id: 'tanach', name: 'תנ"ך', final: null, status: 'pending',
    comps: [
      { code: '1281', weight: 70, internal: false, state: 'missing' },
      { code: '1283', weight: 30, internal: true, state: 'num', num: 90, fromVault30: false }
    ]
  }, curInfo, { passGrade: 55 });

  assert.strictEqual(intMashovWithCur.tier, 'internal_only_with_current');
  assert.strictEqual(intMashovWithCur.hasInternal30, true);
  assert.strictEqual(intMashovWithCur.internal30FromVault, false);
  assert.ok(intMashovWithCur.tooltip.includes('פנימי 30%: 90 · משו"ב'));
}

// ---------------------------------------------------------------------------
// 4. Not tested at all -> clean current; 2 duplicate groups -> NO averaging,
//    picks latest event date (or largest event count if no dates), sets warning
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

  assert.strictEqual(dupByDate.rounded, 85, 'must pick latest event date without averaging');
  assert.strictEqual(dupByDate.duplicate, true);
  assert.strictEqual(dupByDate.count, 2);

  const cellDup = CombinedSheet.resolveCellState({
    id: 'math', name: 'מתמטיקה', variableUnits: true, units: '3', comps: [
      { code: '35381', weight: 100, internal: false, state: 'missing' }
    ]
  }, dupByDate, { passGrade: 55 });

  assert.strictEqual(cellDup.tier, 'current_only');
  assert.strictEqual(cellDup.displayText, '85');
  assert.strictEqual(cellDup.unitsLabel, '3');
  assert.strictEqual(cellDup.duplicateWarning, true);
  assert.ok(cellDup.tooltip.includes('רשום ל-2 קבוצות במקצוע'));
  assert.ok(cellDup.tooltip.includes('מתמטיקה 4 יח"ל קבוצה ישנה [oldG]: 40'));
  assert.ok(cellDup.tooltip.includes('מתמטיקה 3 יח"ל קבוצה חדשה [newG]: 85'));

  // Tie-breaker when no dates exist: largest event count wins (still no averaging)
  const dupByCount = CombinedSheet.pickCurrentGrade([
    { groupId: 'a', subject: 'אנגלית 4 יח"ל', avg: 50, n: 1, events: [{ score: 50 }] },
    { groupId: 'b', subject: 'אנגלית 5 יח"ל', avg: 92, n: 4, events: [{ score: 90 }, { score: 94 }, { score: 92 }, { score: 92 }] }
  ], ['אנגלית']);

  assert.strictEqual(dupByCount.rounded, 92, 'must pick group with more events when no dates exist');
  assert.strictEqual(dupByCount.duplicate, true);

  // Single event with score 0 is ignored (missed quiz guard)
  const singleZero = CombinedSheet.pickCurrentGrade([
    { groupId: 'z', subject: 'עברית', avg: 0, n: 1, events: [{ score: 0, date: '2026-01-05' }] }
  ], ['עברית']);
  assert.strictEqual(singleZero, null, 'single event with score 0 must not be treated as failing current grade');

  // Empty cell when no bagrut and no current
  const emptyCell = CombinedSheet.resolveCellState({ id: 'hebrew', name: 'עברית', comps: [] }, null, { passGrade: 55 });
  assert.strictEqual(emptyCell.tier, 'empty');
  assert.strictEqual(emptyCell.displayText, '—');
}

// ---------------------------------------------------------------------------
// 5. Internals column: ok vs single missing vs multiple missing vs none
// ---------------------------------------------------------------------------
{
  const allOk = CombinedSheet.resolveInternalsCell([
    { id: 'pe', name: 'חינוך גופני', required: true, done: true },
    { id: 'social', name: 'מעורבות חברתית', required: true, done: true }
  ]);
  assert.strictEqual(allOk.state, 'ok');
  assert.strictEqual(allOk.text, '✓');

  const oneMissing = CombinedSheet.resolveInternalsCell([
    { id: 'pe', name: 'חינוך גופני', required: true, done: false },
    { id: 'social', name: 'מעורבות חברתית', required: true, done: true }
  ]);
  assert.strictEqual(oneMissing.state, 'missing');
  assert.strictEqual(oneMissing.text, 'חסר: חנ"ג');

  const twoMissing = CombinedSheet.resolveInternalsCell([
    { id: 'pe', name: 'חינוך גופני', required: true, done: false },
    { id: 'social', name: 'מעורבות חברתית', required: true, done: false, explicitFail: true },
    { id: 'science', name: 'מבוא למדעים', required: true, done: true }
  ]);
  assert.strictEqual(twoMissing.state, 'missing');
  assert.strictEqual(twoMissing.text, 'חסרים 2');

  const noneReq = CombinedSheet.resolveInternalsCell([
    { id: 'pe', name: 'חינוך גופני', required: false, done: false }
  ]);
  assert.strictEqual(noneReq.state, 'none');
  assert.strictEqual(noneReq.text, '—');
}

// ---------------------------------------------------------------------------
// 6. buildModel: enrolled major without bagrut, dynamic major2 & foreign cols,
//    exact BagrutEngine.evaluate opts, and HTML rendering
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
      { id: 'physics', name: 'פיזיקה', keywords: ['פיזיקה'], codes: ['36381'], enabled: true },
      { id: 'cs', name: 'מדעי המחשב', keywords: ['מדעי המחשב'], codes: ['899381'], enabled: true }
    ],
    questionnaires: {}
  };

  const calls = [];
  const makeMockDeps = ({ withMajor2 = false, withInternals = false, withForeign = false } = {}) => ({
    Config: { rulesForGrade: () => rules },
    Vault30: { isActive: () => true },
    Store: {
      groups: new Map(),
      bagrutBest: () => null,
      activeCurrentOf: tz => {
        if (tz === '111') {
          return [
            { groupId: 'p1', subject: 'פיזיקה 5 יח"ל', avg: 83, n: 3, events: [{ score: 83, date: '2026-03-10' }] },
            { groupId: 'l1', subject: 'ספרות יב1', avg: 79, n: 2, events: [{ score: 79, date: '2026-03-11' }] }
          ];
        }
        return [];
      }
    },
    BagrutEngine: {
      evaluate: (tz, opts) => {
        calls.push({ tz, opts });
        return {
          tz,
          tier: tz === '111' ? 1 : 3,
          tierText: tz === '111' ? 'זכאי מלא' : 'בסיכון',
          diagnostic: tz === '111' ? 'זכאי' : 'חסר שאלון',
          totalUnits: 21,
          paceInfo: { isSenior: true },
          subjects: rules.coreSubjects.map(s => {
            if (tz === '111' && s.id === 'civics') {
              return {
                id: s.id, name: s.name, comps: [
                  { code: '34281', weight: 70, internal: false, state: 'num', num: 80 },
                  { code: '34283', weight: 30, internal: true, state: 'missing' }
                ]
              };
            }
            if (tz === '111' && s.id === 'literature') {
              return {
                id: s.id, name: s.name, comps: [
                  { code: '8281', weight: 70, internal: false, state: 'missing' },
                  { code: '8283', weight: 30, internal: true, state: 'num', num: 88, fromVault30: true }
                ]
              };
            }
            return { id: s.id, name: s.name, variableUnits: !!s.variableUnits, units: s.variableUnits ? '4' : 2, comps: [] };
          }),
          major: {
            cands: tz === '111'
              ? [
                { id: 'physics', name: 'פיזיקה', enrolled: true, complete: false, bagrut: null, missing: ['36381'] },
                ...(withMajor2 ? [{ id: 'cs', name: 'מדעי המחשב', enrolled: true, complete: true, bagrut: 95, missing: [] }] : [])
              ]
              : []
          },
          internals: withInternals
            ? [{ id: 'pe', name: 'חינוך גופני', required: true, done: true }]
            : [{ id: 'pe', name: 'חינוך גופני', required: false, done: false }],
          manualReview: {
            foreignCodes: withForeign && tz === '222' ? [{ code: '5384', grade: 78, subject: 'עברית' }] : []
          }
        };
      }
    }
  });

  const students = [{ tz: '111', name: 'אורי' }, { tz: '222', name: 'נועה' }];

  // Case A: eligibility column removed; major2, internals, and foreign all hidden when empty
  const modelA = CombinedSheet.buildModel(students, 'יב', {}, makeMockDeps({ withMajor2: false, withInternals: false, withForeign: false }));
  assert.ok(!modelA.columns.some(c => c.key === 'eligibility'), 'eligibility column must be removed');
  assert.strictEqual(modelA.hasMajor2, false);
  assert.strictEqual(modelA.hasInternals, false);
  assert.strictEqual(modelA.hasForeign, false);
  assert.ok(!modelA.columns.some(c => c.key === 'major2'), 'major2 must not appear when no student has 2 majors');
  assert.ok(!modelA.columns.some(c => c.key === 'internals'), 'internals must not appear when all rows would be empty');
  assert.ok(!modelA.columns.some(c => c.key === 'foreign'), 'foreign must not appear when no student has foreign codes');

  // Verify BagrutEngine.evaluate was called with strict opts
  assert.deepStrictEqual(calls[0].opts, { useCurrent: false, sim100: false, useVault30: true });

  // Enrolled major without bagrut gets current grade (83)
  const r111 = modelA.rowsByTz.get('111');
  assert.strictEqual(r111.major1.tier, 'current_only');
  assert.strictEqual(r111.major1.displayText, '83');
  assert.strictEqual(r111.major1.subLabel, 'פיזיקה');

  // Case B: major2, internals, and foreign present -> all appear
  const modelB = CombinedSheet.buildModel(students, 'יב', {}, makeMockDeps({ withMajor2: true, withInternals: true, withForeign: true }));
  assert.strictEqual(modelB.hasMajor2, true);
  assert.strictEqual(modelB.hasInternals, true);
  assert.strictEqual(modelB.hasForeign, true);
  assert.ok(modelB.columns.some(c => c.key === 'major2'));
  assert.ok(modelB.columns.some(c => c.key === 'internals'));
  assert.ok(modelB.columns.some(c => c.key === 'foreign'));
  assert.strictEqual(modelB.rowsByTz.get('222').foreign.count, 1);
  assert.ok(modelB.rowsByTz.get('222').foreign.tooltip.includes('הגדרות'));

  // Render checks: single-number cells, partial without %, current with 30% dot, units on sub-line
  const rowHtml = CombinedSheet.renderRowCells(modelB, students[0]);
  assert.ok(!rowHtml.includes('cs-elig'), 'eligibility cell must not render');
  assert.ok(rowHtml.includes('cs-pill cs-pill-pass'), 'closed bagrut uses filled pill');
  assert.ok(rowHtml.includes('<span class="cs-partial cs-partial-ok">80</span>'), 'partial cell shows only score without % tag');
  assert.ok(rowHtml.includes('cs-int-dot cs-int-dot-vault vault30-mark'), 'current with vault 30% shows quiet purple dot instead of text');
  const visibleRowHtml = rowHtml.replace(/\btitle="[^"]*"/g, '');
  assert.ok(!visibleRowHtml.includes('30%:'), 'no duplicate 30%: text inside visible cell');
  assert.ok(!visibleRowHtml.includes('70%'), 'no percentage text inside visible partial cell');
  assert.ok(rowHtml.includes('<span class="cs-sub-name">4 יח&quot;ל</span>'), 'units rendered on separate sub-line');
  assert.ok(rowHtml.includes('<span class="cs-sub-name">מדעי המחשב</span>'), 'major name rendered on sub-line');

  const legendHtml = CombinedSheet.renderLegend();
  assert.ok(legendHtml.includes('בגרות סגורה'));
  assert.ok(legendHtml.includes('בגרות חלקית'));
  assert.ok(legendHtml.includes('שוטף'));
  assert.ok(legendHtml.includes('כספת 30%'));
}

console.log('combined-sheet.test.cjs: ALL PASSED');
