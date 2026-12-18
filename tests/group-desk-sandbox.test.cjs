'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const rootDir = path.join(__dirname, '..');

const plain = v => JSON.parse(JSON.stringify(v));

function createFakeStorage() {
  const map = new Map();
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(String(k), String(v)); },
    removeItem(k) { map.delete(k); },
    clear() { map.clear(); }
  };
}

function loadGroupDeskSandbox() {
  const storage = createFakeStorage();

  const trainees = new Map([
    ['1001', { tz: '1001', name: 'אורי לוי', classKey: 'יב-1', gradeKey: 'יב', inRoster: true }],
    ['1002', { tz: '1002', name: 'נועה כהן', classKey: 'יב-1', gradeKey: 'יב', inRoster: true }],
    ['1003', { tz: '1003', name: 'דניאל מזרחי', classKey: 'יב-2', gradeKey: 'יב', inRoster: true }],
    ['1004', { tz: '1004', name: 'תמר אברהם', classKey: 'יב-2', gradeKey: 'יב', inRoster: true }]
  ]);

  const realGroups = [
    {
      groupId: 'ENG-1',
      subject: 'אנגלית',
      teacher: 'דנה',
      total: 2,
      members: [{ t: trainees.get('1001') }, { t: trainees.get('1002') }],
      classes: [{ classKey: 'יב-1', n: 2 }]
    },
    {
      groupId: 'ENG-2',
      subject: 'אנגלית',
      teacher: 'יוסי',
      total: 2,
      members: [{ t: trainees.get('1003') }, { t: trainees.get('1004') }],
      classes: [{ classKey: 'יב-2', n: 2 }]
    }
  ];

  const trackingData = {
    '1001': { status: 'red', notes: [] },
    '1002': { status: 'green', notes: [] },
    '1003': { status: 'orange', notes: [] },
    '1004': { status: null, notes: [] }
  };

  let trackingWriteAttempts = 0;
  const Tracking = {
    data: trackingData,
    get(tz) { return { status: null, ...(trackingData[String(tz)] || {}) }; },
    setStatus() { trackingWriteAttempts++; throw new Error('Tracking.setStatus must never be called from GroupDesk'); },
    update() { trackingWriteAttempts++; throw new Error('Tracking.update must never be called from GroupDesk'); },
    addNote() { trackingWriteAttempts++; throw new Error('Tracking.addNote must never be called from GroupDesk'); },
    addTag() { trackingWriteAttempts++; throw new Error('Tracking.addTag must never be called from GroupDesk'); }
  };

  const Store = {
    trainees,
    loaded: { groups: true },
    hasData: () => true,
    gradeKeys: () => ['יב']
  };

  const Config = {
    classLabel: k => String(k)
  };

  const Util = {
    esc: s => String(s ?? ''),
    ord: g => ({ 'י': 1, 'יא': 2, 'יב': 3 }[g] || 9),
    gl: g => `שכבת ${g}`
  };

  const GroupAnalyzer = {
    explorerModel: () => ({ groups: realGroups })
  };

  const windowObj = {
    localStorage: storage,
    Tracking,
    Store,
    Config,
    Util,
    GroupAnalyzer
  };
  windowObj.window = windowObj;

  const sandbox = {
    window: windowObj,
    document: {
      getElementById: () => null,
      querySelector: () => null
    },
    Util,
    Store,
    Tracking,
    Config,
    GroupAnalyzer,
    console
  };
  vm.createContext(sandbox);
  const src = fs.readFileSync(path.join(rootDir, 'js/views/groupDeskView.js'), 'utf8');
  vm.runInContext(src, sandbox, { filename: 'js/views/groupDeskView.js' });

  return {
    Sandbox: sandbox.window.GroupDeskView.Sandbox,
    storage,
    Store,
    Tracking,
    trackingData,
    getTrackingWriteAttempts: () => trackingWriteAttempts,
    realGroups,
    realGroupsById: new Map(realGroups.map(g => [g.groupId, g])),
    trainees
  };
}

// 1. Zero mutation of Store & Tracking during temp group creation, student drag, brush paint, legend edit
{
  const env = loadGroupDeskSandbox();
  const { Sandbox, Store, Tracking, realGroups, realGroupsById, trainees } = env;

  const storeBefore = JSON.stringify([...Store.trainees.entries()]);
  const groupsBefore = JSON.stringify(realGroups);
  const trackingBefore = JSON.stringify(Tracking.data);

  const st = Sandbox.createState();
  st.items.push(
    { id: 'ENG-1', x: 18, y: 18, w: 286, h: 340, z: 2, isTemp: false },
    { id: 'ENG-2', x: 320, y: 18, w: 286, h: 340, z: 3, isTemp: false }
  );

  // Create temp group
  const temp = Sandbox.createTempGroup(st, 'תגבור אנסינים · חדר 203', { x: 640, y: 18 });
  assert.ok(temp && temp.id.startsWith('temp_'), 'temp group created with id');
  assert.strictEqual(st.tempGroups[temp.id].title, 'תגבור אנסינים · חדר 203');
  assert.strictEqual(st.items.length, 3);

  // Drag student 1001 from ENG-1 to temp group, and 1003 from ENG-2 to ENG-1
  assert.strictEqual(Sandbox.moveStudent(st, '1001', 'ENG-1', temp.id, 'דנה [ENG-1]', realGroupsById), true);
  assert.strictEqual(Sandbox.moveStudent(st, '1003', 'ENG-2', 'ENG-1', 'יוסי [ENG-2]', realGroupsById), true);

  // Paint students with temporary brush + edit legend
  assert.strictEqual(Sandbox.paintStudent(st, '1001', 'b1'), true);
  assert.strictEqual(Sandbox.paintStudent(st, '1003', 'b2'), true);
  assert.strictEqual(Sandbox.setBrushLabel(st, 'b1', 'מרתון אנסינים'), true);

  // Assert ZERO mutations to Store, realGroups, and Tracking
  assert.strictEqual(JSON.stringify([...Store.trainees.entries()]), storeBefore, 'Store.trainees must not mutate');
  assert.strictEqual(JSON.stringify(realGroups), groupsBefore, 'realGroups must not mutate');
  assert.strictEqual(JSON.stringify(Tracking.data), trackingBefore, 'Tracking.data must not mutate');
  assert.strictEqual(env.getTrackingWriteAttempts(), 0, 'Tracking write methods must never be called');
}

// 2. Accurate live group counters (total + trafficCounts + brushCounts) after drag, return, and closing temp group
{
  const env = loadGroupDeskSandbox();
  const { Sandbox, realGroupsById, trainees } = env;

  const st = Sandbox.createState();
  st.showTraffic = true;
  st.items.push(
    { id: 'ENG-1', x: 18, y: 18, w: 286, h: 340, z: 2, isTemp: false },
    { id: 'ENG-2', x: 320, y: 18, w: 286, h: 340, z: 3, isTemp: false }
  );
  const temp = Sandbox.createTempGroup(st, 'תגבור מיוחד', { x: 640, y: 18 });

  // Before move: ENG-1 has 1001 (red) & 1002 (green) -> total 2
  let r1 = Sandbox.resolveCardMembers('ENG-1', st, realGroupsById, trainees);
  assert.strictEqual(r1.total, 2);
  assert.deepStrictEqual(plain(r1.trafficCounts), { red: 1, orange: 0, green: 1 });
  assert.deepStrictEqual(plain(r1.brushCounts), { b1: 0, b2: 0, b3: 0, b4: 0 });

  // Paint 1001 (b1) and 1003 (b1), move both to temp group
  Sandbox.paintStudent(st, '1001', 'b1');
  Sandbox.paintStudent(st, '1003', 'b1');
  Sandbox.moveStudent(st, '1001', 'ENG-1', temp.id, 'דנה [ENG-1]', realGroupsById);
  Sandbox.moveStudent(st, '1003', 'ENG-2', temp.id, 'יוסי [ENG-2]', realGroupsById);

  r1 = Sandbox.resolveCardMembers('ENG-1', st, realGroupsById, trainees);
  const r2 = Sandbox.resolveCardMembers('ENG-2', st, realGroupsById, trainees);
  const rTemp = Sandbox.resolveCardMembers(temp.id, st, realGroupsById, trainees);

  assert.strictEqual(r1.total, 1, 'ENG-1 count decremented after drag');
  assert.deepStrictEqual(plain(r1.trafficCounts), { red: 0, orange: 0, green: 1 });
  assert.strictEqual(r2.total, 1, 'ENG-2 count decremented after drag');
  assert.deepStrictEqual(plain(r2.trafficCounts), { red: 0, orange: 0, green: 0 });

  assert.strictEqual(rTemp.total, 2, 'Temp group count updated after drag');
  assert.deepStrictEqual(plain(rTemp.trafficCounts), { red: 1, orange: 1, green: 0 });
  assert.deepStrictEqual(plain(rTemp.brushCounts), { b1: 2, b2: 0, b3: 0, b4: 0 });
  assert.strictEqual(rTemp.members.every(m => m.moved === true), true, 'Moved students carry moved=true');

  // Return 1001 to origin
  assert.strictEqual(Sandbox.returnStudent(st, '1001', 'ENG-1'), true);
  assert.strictEqual(Sandbox.resolveCardMembers('ENG-1', st, realGroupsById, trainees).total, 2);
  assert.strictEqual(Sandbox.resolveCardMembers(temp.id, st, realGroupsById, trainees).total, 1);

  // Closing (returning to tray) a temp group does NOT delete it or its dragged students!
  Sandbox.returnGroupToTray(st, temp.id);
  assert.strictEqual(st.items.some(it => it.id === temp.id), false, 'Temp group card hidden from canvas');
  assert.ok(st.tempGroups[temp.id], 'Temp group preserved in tray');
  assert.strictEqual(Sandbox.resolveCardMembers(temp.id, st, realGroupsById, trainees).total, 1, 'Temp group keeps its dragged student in tray');
  assert.strictEqual(Sandbox.resolveCardMembers('ENG-2', st, realGroupsById, trainees).total, 1, 'ENG-2 still reflects student moved out');
  assert.strictEqual(Sandbox.groupHasSandboxChanges('ENG-2', st), true, 'Tray detects sandbox modification on ENG-2');

  // Reopening temp group from tray restores its dragged student and brush mark
  st.items.push({ id: temp.id, x: 640, y: 18, w: 286, h: 340, z: 9, isTemp: true });
  const rTempReopened = Sandbox.resolveCardMembers(temp.id, st, realGroupsById, trainees);
  assert.strictEqual(rTempReopened.total, 1);
  assert.strictEqual(rTempReopened.members[0].t.tz, '1003');
  assert.strictEqual(st.brushMarks['1003'], 'b1', 'Brush mark preserved across tray return & reopen');

  // Returning ALL groups to tray ("החזר קבוצות לסל") preserves moves, brushMarks, and tempGroups
  Sandbox.returnAllGroupsToTray(st);
  assert.strictEqual(st.items.length, 0, 'Canvas is empty after returnAllGroupsToTray');
  assert.ok(st.tempGroups[temp.id], 'Temp group still exists in tray after returnAllGroupsToTray');
  assert.strictEqual(Object.keys(st.moves).length, 1, 'Student moves preserved after returnAllGroupsToTray');
  assert.strictEqual(st.brushMarks['1003'], 'b1', 'Brush marks preserved after returnAllGroupsToTray');

  // Explicit deleteTempGroup removes temp group and returns its dragged student (1003) back to ENG-2
  assert.strictEqual(Sandbox.deleteTempGroup(st, temp.id), true);
  assert.strictEqual(st.tempGroups[temp.id], undefined, 'Temp group removed after explicit delete');
  assert.strictEqual(Sandbox.resolveCardMembers('ENG-2', st, realGroupsById, trainees).total, 2, 'Student returned to ENG-2 after temp group deletion');
  assert.strictEqual(Object.keys(st.moves).length, 0);
}

// 3. Round-trip save & load (including temp groups, drags, brush marks, custom legend, live Tracking, missing student safety)
{
  const env = loadGroupDeskSandbox();
  const { Sandbox, storage, realGroupsById, trainees, trackingData } = env;

  const st = Sandbox.createState();
  st.showTraffic = true;
  st.sort = 'alpha';
  st.items.push(
    { id: 'ENG-1', x: 40, y: 50, w: 300, h: 360, z: 4, isTemp: false },
    { id: 'ENG-2', x: 360, y: 50, w: 300, h: 360, z: 5, isTemp: false }
  );
  const temp = Sandbox.createTempGroup(st, 'מרתון אנסינים · חדר 203', { x: 680, y: 50 });
  Sandbox.moveStudent(st, '1001', 'ENG-1', temp.id, 'דנה [ENG-1]', realGroupsById);
  Sandbox.moveStudent(st, '1004', 'ENG-2', 'ENG-1', 'יוסי [ENG-2]', realGroupsById);
  Sandbox.paintStudent(st, '1001', 'b3');
  Sandbox.paintStudent(st, '1004', 'b4');
  Sandbox.setBrushLabel(st, 'b3', 'עצמאי מתקדם');
  Sandbox.setBrushLabel(st, 'b4', ''); // color-only label allowed

  const saved = Sandbox.saveBoard(storage, st, 'מרתון מתכונת · אנגלית י"ב');
  assert.ok(saved && saved.id, 'Board saved');
  assert.strictEqual(Sandbox.loadSavedBoards(storage).length, 1);

  // Simulate future session where:
  // - Student 1004 left school (no longer in current roster)
  // - Student 1001's Tracking status changed from 'red' to 'green'
  const futureTrainees = new Map(trainees);
  futureTrainees.delete('1004');
  trackingData['1001'] = { status: 'green', notes: [] };

  const restored = Sandbox.createState();
  const boards = Sandbox.loadSavedBoards(storage);
  const loadRes = Sandbox.applySnapshot(restored, boards[0], realGroupsById, futureTrainees);

  assert.strictEqual(loadRes.missingStudents, 1, 'Missing student 1004 safely detected and skipped');
  assert.strictEqual(restored.missingStudentsCount, 1);
  assert.strictEqual(restored.items.length, 3, 'All 3 cards (2 real + 1 temp) restored');
  assert.strictEqual(restored.tempGroups[temp.id].title, 'מרתון אנסינים · חדר 203');
  assert.strictEqual(restored.brushLabels.b3, 'עצמאי מתקדם');
  assert.strictEqual(restored.brushLabels.b4, '');
  assert.strictEqual(restored.brushMarks['1001'], 'b3');
  assert.strictEqual(restored.brushMarks['1004'], undefined, 'Missing student brush mark omitted');
  assert.strictEqual(restored.sort, 'alpha');
  assert.strictEqual(restored.showTraffic, true);

  // Temp group still has 1001 and reads LIVE updated Tracking status ('green', not stale 'red')
  const rTemp = Sandbox.resolveCardMembers(temp.id, restored, realGroupsById, futureTrainees);
  assert.strictEqual(rTemp.total, 1);
  assert.strictEqual(rTemp.members[0].t.tz, '1001');
  assert.strictEqual(rTemp.members[0].fromLabel, 'דנה [ENG-1]');
  assert.deepStrictEqual(plain(rTemp.trafficCounts), { red: 0, orange: 0, green: 1 }, 'Traffic light always fetched live from Tracking');
  assert.deepStrictEqual(plain(rTemp.brushCounts), { b1: 0, b2: 0, b3: 1, b4: 0 });

  // Copy lists output includes temp group and moved student tag
  const copied = Sandbox.formatCopyLists(restored, realGroupsById, futureTrainees);
  assert.ok(copied.includes('מרתון אנסינים · חדר 203 (זמנית) (1):'), 'Copy lists includes temp group');
  assert.ok(copied.includes('אורי לוי (יב-1) · עצמאי מתקדם (מ־דנה [ENG-1])'), 'Copy lists includes student, brush label, and origin');

  // Reset sandbox does NOT reset if confirmation is cancelled
  let confirmCalls = 0;
  const cancelled = Sandbox.resetSandbox(restored, msg => {
    confirmCalls++;
    assert.ok(msg.includes('לאפס'), 'Confirmation prompt explains reset warning');
    return false;
  });
  assert.strictEqual(cancelled, false, 'Cancelled reset returns false');
  assert.strictEqual(confirmCalls, 1);
  assert.strictEqual(restored.items.length, 3, 'Cancelled reset keeps all cards intact');
  assert.strictEqual(Object.keys(restored.moves).length, 1, 'Cancelled reset keeps moves intact');
  assert.strictEqual(Object.keys(restored.tempGroups).length, 1, 'Cancelled reset keeps temp groups intact');
  assert.strictEqual(restored.brushMarks['1001'], 'b3', 'Cancelled reset keeps brush marks intact');

  // Reset sandbox performs full reset ONLY after confirmation
  const confirmed = Sandbox.resetSandbox(restored, () => {
    confirmCalls++;
    return true;
  });
  assert.strictEqual(confirmed, true, 'Confirmed reset returns true');
  assert.strictEqual(confirmCalls, 2);
  assert.strictEqual(restored.items.length, 2, 'Reset removes temp cards and keeps real cards');
  assert.strictEqual(Object.keys(restored.moves).length, 0);
  assert.strictEqual(Object.keys(restored.tempGroups).length, 0);
  assert.strictEqual(Object.keys(restored.brushMarks).length, 0);
  assert.strictEqual(restored.activeBoardId, null);

  // Delete saved board
  assert.strictEqual(Sandbox.deleteSavedBoard(storage, saved.id), true);
  assert.strictEqual(Sandbox.loadSavedBoards(storage).length, 0);
}

// 4. Interactive Traffic-Light live filter (single, multi-select, none, reset on off/unselect, drag under filter, zero mutations)
{
  const env = loadGroupDeskSandbox();
  const { Sandbox, Store, Tracking, realGroups, realGroupsById, trainees } = env;

  const storeBefore = JSON.stringify([...Store.trainees.entries()]);
  const trackingBefore = JSON.stringify(Tracking.data);

  const st = Sandbox.createState();
  st.items.push(
    { id: 'ENG-1', x: 18, y: 18, w: 286, h: 340, z: 2, isTemp: false },
    { id: 'ENG-2', x: 320, y: 18, w: 286, h: 340, z: 3, isTemp: false }
  );
  const temp = Sandbox.createTempGroup(st, 'תגבור אדומים', { x: 640, y: 18 });

  // Traffic OFF: clicking a filter dot simply turns traffic ON with empty filter (all visible)
  assert.strictEqual(st.showTraffic, false);
  Sandbox.toggleTrafficFilter(st, 'red');
  assert.strictEqual(st.showTraffic, true);
  assert.strictEqual(Sandbox.isTrafficFilterActive(st), false);
  assert.strictEqual(Sandbox.resolveCardMembers('ENG-1', st, realGroupsById, trainees).countLabel, '2');

  // Select single color: 'red' (1001 in ENG-1 is red; ENG-2 has orange 1003 & none 1004 -> 0 visible)
  Sandbox.toggleTrafficFilter(st, 'red');
  assert.strictEqual(Sandbox.isTrafficFilterActive(st), true);
  assert.deepStrictEqual(plain(st.trafficFilter), ['red']);

  let r1 = Sandbox.resolveCardMembers('ENG-1', st, realGroupsById, trainees);
  let r2 = Sandbox.resolveCardMembers('ENG-2', st, realGroupsById, trainees);
  assert.strictEqual(r1.visibleTotal, 1);
  assert.strictEqual(r1.total, 2);
  assert.strictEqual(r1.countLabel, '1/2');
  assert.strictEqual(r1.visibleMembers[0].t.tz, '1001');
  assert.strictEqual(r2.visibleTotal, 0);
  assert.strictEqual(r2.total, 2);
  assert.strictEqual(r2.countLabel, '0/2');

  // Add second color: 'orange' (Multi-select red + orange -> ENG-2 now shows 1003)
  Sandbox.toggleTrafficFilter(st, 'orange');
  assert.deepStrictEqual(plain(st.trafficFilter), ['red', 'orange']);
  r2 = Sandbox.resolveCardMembers('ENG-2', st, realGroupsById, trainees);
  assert.strictEqual(r2.visibleTotal, 1);
  assert.strictEqual(r2.countLabel, '1/2');
  assert.strictEqual(r2.visibleMembers[0].t.tz, '1003');

  // Add 'none' (unmarked student 1004 in ENG-2 now also visible)
  Sandbox.toggleTrafficFilter(st, 'none');
  assert.deepStrictEqual(plain(st.trafficFilter), ['red', 'orange', 'none']);
  r2 = Sandbox.resolveCardMembers('ENG-2', st, realGroupsById, trainees);
  assert.strictEqual(r2.visibleTotal, 2);
  assert.strictEqual(r2.countLabel, '2/2');

  // Selecting all 4 resets back to default (unfiltered)
  Sandbox.toggleTrafficFilter(st, 'green');
  assert.strictEqual(Sandbox.isTrafficFilterActive(st), false, 'Selecting all 4 returns to default unfiltered');
  assert.deepStrictEqual(plain(st.trafficFilter), []);

  // Re-filter to 'red' and drag 1001 from ENG-1 into temp group while filter is active
  Sandbox.toggleTrafficFilter(st, 'red');
  assert.strictEqual(Sandbox.moveStudent(st, '1001', 'ENG-1', temp.id, 'דנה [ENG-1]', realGroupsById), true);
  r1 = Sandbox.resolveCardMembers('ENG-1', st, realGroupsById, trainees);
  const rTemp = Sandbox.resolveCardMembers(temp.id, st, realGroupsById, trainees);
  assert.strictEqual(r1.total, 1, 'Hidden green student 1002 remains safely in ENG-1');
  assert.strictEqual(r1.visibleTotal, 0);
  assert.strictEqual(r1.countLabel, '0/1');
  assert.strictEqual(rTemp.total, 1);
  assert.strictEqual(rTemp.visibleTotal, 1);
  assert.strictEqual(rTemp.countLabel, '1/1');

  // Copy lists under active filter exports only visible students
  const filteredCopy = Sandbox.formatCopyLists(st, realGroupsById, trainees);
  assert.ok(filteredCopy.includes('אורי לוי'), 'Visible red student included in copy lists');
  assert.ok(!filteredCopy.includes('נועה כהן'), 'Hidden green student excluded from filtered copy lists');

  // Unselecting the last selected color returns to unfiltered (all shown)
  Sandbox.toggleTrafficFilter(st, 'red');
  assert.strictEqual(Sandbox.isTrafficFilterActive(st), false);
  assert.strictEqual(Sandbox.resolveCardMembers('ENG-1', st, realGroupsById, trainees).visibleTotal, 1);

  // Turning traffic OFF automatically clears any active filter
  Sandbox.toggleTrafficFilter(st, 'orange');
  assert.strictEqual(Sandbox.isTrafficFilterActive(st), true);
  Sandbox.toggleTraffic(st);
  assert.strictEqual(st.showTraffic, false);
  assert.deepStrictEqual(plain(st.trafficFilter), []);
  assert.strictEqual(Sandbox.isTrafficFilterActive(st), false);

  // Zero mutation to Store & Tracking
  assert.strictEqual(JSON.stringify([...Store.trainees.entries()]), storeBefore);
  assert.strictEqual(JSON.stringify(Tracking.data), trackingBefore);
  assert.strictEqual(env.getTrackingWriteAttempts(), 0);
}

// 5. Full-screen Studio mode entry/exit state preservation
{
  const env = loadGroupDeskSandbox();
  const { Sandbox, realGroupsById } = env;

  const appState = {
    tab: 'groups',
    lastNonDeskTab: 'overview',
    groupDesk: Sandbox.createState()
  };

  // Entering studio from 'groups' remembers lastNonDeskTab = 'groups'
  Sandbox.enterStudio(appState);
  assert.strictEqual(appState.tab, 'groupDesk');
  assert.strictEqual(appState.lastNonDeskTab, 'groups');

  // Make sandbox edits inside studio
  const temp = Sandbox.createTempGroup(appState.groupDesk, 'קבוצת סטודיו', { x: 40, y: 40 });
  Sandbox.moveStudent(appState.groupDesk, '1001', 'ENG-1', temp.id, 'דנה [ENG-1]', realGroupsById);
  Sandbox.paintStudent(appState.groupDesk, '1001', 'b2');

  // Re-entering studio while already in groupDesk does not overwrite lastNonDeskTab with 'groupDesk'
  Sandbox.enterStudio(appState);
  assert.strictEqual(appState.lastNonDeskTab, 'groups');

  // Exit studio returns to saved lastNonDeskTab and preserves full desk state in memory
  const exitTarget = Sandbox.exitStudioTarget(appState);
  assert.strictEqual(exitTarget, 'groups');
  assert.ok(appState.groupDesk.tempGroups[temp.id], 'Temp group preserved after exiting studio');
  assert.strictEqual(Object.keys(appState.groupDesk.moves).length, 1, 'Student moves preserved after exiting studio');
  assert.strictEqual(appState.groupDesk.brushMarks['1001'], 'b2', 'Brush marks preserved after exiting studio');

  // Fallback to 'overview' if lastNonDeskTab is missing or invalid
  assert.strictEqual(Sandbox.exitStudioTarget({ tab: 'groupDesk', lastNonDeskTab: 'groupDesk' }), 'overview');
  assert.strictEqual(Sandbox.exitStudioTarget({ tab: 'groupDesk' }), 'overview');
}

console.log('PASS: groupDesk Sandbox invariants, studio full-screen state, tray preservation, reset confirmation, traffic-light filter, zero Store/Tracking mutation');
