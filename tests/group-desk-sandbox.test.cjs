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
    explorerModel: () => ({ groups: realGroups }),
    sadinSubject: s => String(s || '').replace(/\s+\d+\s*יח.*/, '').trim()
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
    Studio: sandbox.window.GroupDeskView.Studio,
    Dialog: sandbox.window.GroupDeskView.Dialog,
    DeskStore: sandbox.window.GroupDeskView.DeskStore,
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

// 6. Cinematic Studio controller (Fullscreen API + transitions) – driven by a fake env with manual timers (no DOM / Fullscreen API in Node)
function makeStudioEnv(opts = {}) {
  const classes = new Set();
  const log = [];
  const timers = [];
  const pending = { settle: [], frames: [] };
  let now = 0, nextId = 1;
  let fsActive = false;
  const tabs = ['overview', 'groups', 'groupDesk', 'profile'];
  const hidden = { overview: false, groups: false, groupDesk: true, profile: true };
  const env = {
    state: { tab: opts.startTab || 'groups', lastNonDeskTab: 'overview' },
    classes: {
      add: (...n) => n.forEach(x => classes.add(x)),
      remove: (...n) => n.forEach(x => classes.delete(x))
    },
    requestFullscreen() {
      log.push('fs:request');
      if (opts.fsThrows) throw new Error('blocked');
      if (opts.noFs) return null;
      fsActive = true;
      return Promise.resolve();
    },
    afterFullscreenSettle(p, cb) { log.push(`settle:${p ? 'promise' : 'none'}`); pending.settle.push(cb); },
    nextFrames(n, cb) { log.push(`frames:${n}`); pending.frames.push(cb); },
    exitFullscreen() { log.push('fs:exit'); fsActive = false; },
    fullscreenElement: () => (fsActive ? {} : null),
    showTab(name, o) {
      log.push(`showTab:${name}${o && o.keep ? `+keep:${o.keep}` : ''}${o && o.internal ? ':internal' : ''}`);
      env.state.tab = name;
      tabs.forEach(t => { hidden[t] = t !== name && t !== (o && o.keep); });
    },
    hidePanel(id) { log.push(`hide:${id}`); hidden[id] = true; },
    getScroll: () => 340,
    setScroll(v) { log.push(`scroll:${v}`); },
    setTimeout(fn, ms) { const id = nextId++; timers.push({ id, at: now + ms, fn }); return id; },
    clearTimeout(id) { const i = timers.findIndex(t => t.id === id); if (i >= 0) timers.splice(i, 1); },
    reducedMotion: () => !!opts.reduced,
    mountEdge() { log.push('edge:mount'); },
    unmountEdge() { log.push('edge:unmount'); }
  };
  const advance = ms => {
    const end = now + ms;
    for (;;) {
      const due = timers.filter(t => t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      timers.splice(timers.indexOf(due), 1);
      now = due.at;
      due.fn();
    }
    now = end;
  };
  const flushSettle = () => pending.settle.splice(0).forEach(cb => cb());
  const flushFrames = () => pending.frames.splice(0).forEach(cb => cb());
  return { env, classes, log, hidden, advance, flushSettle, flushFrames, setFs: v => { fsActive = v; }, timers };
}

{
  const { Studio, Sandbox, realGroupsById } = loadGroupDeskSandbox();
  const T = Studio.TIMING;
  assert.strictEqual(T.ENTER_MS, 820);
  assert.strictEqual(T.EXIT_MS, 620);

  // --- Animated enter → active → exit with all guards ---
  const h = makeStudioEnv();
  const ctl = Studio.createController(h.env);
  h.env.state.groupDesk = Sandbox.createState();
  const desk = h.env.state.groupDesk;
  const temp = Sandbox.createTempGroup(desk, 'סטודיו', { x: 20, y: 20 });
  Sandbox.moveStudent(desk, '1001', 'ENG-1', temp.id, 'x', realGroupsById);
  Sandbox.paintStudent(desk, '1002', 'b3');
  desk.showTraffic = true;
  Sandbox.toggleTrafficFilter(desk, 'red');
  const deskBefore = JSON.stringify(desk);

  assert.strictEqual(ctl.enter(), true);
  assert.ok(h.log.indexOf('fs:request') >= 0 && h.log.indexOf('fs:request') < h.log.findIndex(l => l.startsWith('showTab:groupDesk')),
    'requestFullscreen is called synchronously, before any tab switch / awaiting');
  assert.strictEqual(h.env.state.lastNonDeskTab, 'groups');
  assert.ok(h.classes.has('group-desk-studio') && h.classes.has('gd-studio-prep'));
  assert.strictEqual(h.classes.has('gd-studio-entering'), false, 'animation waits for fullscreen settle + 2 frames');
  assert.strictEqual(h.hidden.groups, false, 'dashboard panel stays visible underneath during the transition');
  assert.strictEqual(h.hidden.groupDesk, false);
  assert.strictEqual(ctl.busy, true);
  assert.strictEqual(ctl.enter(), false, 'double-click guard while transitioning');
  assert.strictEqual(h.log.filter(l => l === 'fs:request').length, 1);
  assert.strictEqual(ctl.exit(), false, 'exit is blocked while entering');

  h.flushSettle();
  assert.ok(h.log.includes('frames:2'), 'two requestAnimationFrames after the settle window');
  assert.strictEqual(h.classes.has('gd-studio-entering'), false);
  h.flushFrames();
  assert.ok(h.classes.has('gd-studio-entering') && h.classes.has('gd-studio-retreat'));
  assert.strictEqual(h.classes.has('gd-studio-prep'), false);
  assert.strictEqual(ctl.phase, 'entering');

  h.advance(T.ENTER_MS - 1);
  assert.strictEqual(ctl.busy, true);
  h.advance(1);
  assert.strictEqual(ctl.phase, 'active');
  assert.strictEqual(ctl.busy, false);
  assert.strictEqual(h.hidden.groups, true, 'dashboard panel hidden only after the unroll finishes');
  assert.ok(h.classes.has('gd-studio-hidden-bg'));
  assert.ok(h.classes.has('gd-studio-entering'), 'card stagger tail still running');
  h.advance(T.ENTER_TAIL_MS - T.ENTER_MS);
  assert.strictEqual(h.classes.has('gd-studio-entering'), false);

  // Esc / fullscreenchange to windowed never leaves the studio (controller has no fullscreen-exit handler)
  h.setFs(false);
  assert.strictEqual(ctl.phase, 'active');
  h.setFs(true);

  // Exit: dashboard revealed first, fullscreen exits only at the end of the fold
  assert.strictEqual(ctl.exit(), true);
  assert.strictEqual(ctl.phase, 'exiting');
  assert.ok(h.log.includes('showTab:groups+keep:groupDesk:internal'), 'dashboard shown beneath, desk layer kept for the fold');
  assert.strictEqual(h.hidden.groups, false);
  assert.strictEqual(h.hidden.groupDesk, false);
  assert.ok(h.classes.has('group-desk-exiting'));
  ['gd-studio-retreat', 'gd-studio-hidden-bg', 'gd-studio-entering'].forEach(c => assert.strictEqual(h.classes.has(c), false, c));
  assert.strictEqual(ctl.exit(), false, 'double-click guard while exiting');
  assert.strictEqual(h.log.includes('fs:exit'), false, 'exitFullscreen must not run at the start of the exit');
  h.advance(T.EXIT_MS - 1);
  assert.strictEqual(ctl.phase, 'exiting');
  assert.strictEqual(h.log.includes('fs:exit'), false);
  h.advance(1);
  assert.strictEqual(ctl.phase, 'idle');
  assert.strictEqual(ctl.busy, false);
  assert.strictEqual(h.classes.size, 0, 'all studio classes cleaned up');
  assert.strictEqual(h.hidden.groupDesk, true);
  assert.strictEqual(h.env.state.tab, 'groups', 'returns to lastNonDeskTab');
  assert.strictEqual(h.log.filter(l => l === 'fs:exit').length, 1);
  assert.strictEqual(h.timers.length, 0, 'no leaked timers');
  assert.strictEqual(JSON.stringify(desk), deskBefore, 'desk state (moves, temp groups, brush, traffic filter) fully preserved');

  // Re-entering works again and keeps the same state object
  assert.strictEqual(ctl.enter(), true);
  assert.strictEqual(JSON.stringify(desk), deskBefore);

  // Leaving through another tab (e.g. 360° profile) tears down instantly
  ctl.teardownImmediate();
  assert.strictEqual(ctl.phase, 'idle');
  assert.strictEqual(ctl.busy, false);
  assert.strictEqual(h.classes.size, 0);
  h.flushSettle(); h.flushFrames();
  assert.strictEqual(h.classes.size, 0, 'stale settle/frame callbacks after teardown are ignored');

  // --- Fullscreen API missing / blocked: studio still works ---
  for (const variant of [{ noFs: true }, { fsThrows: true }]) {
    const v = makeStudioEnv(variant);
    const c = Studio.createController(v.env);
    assert.doesNotThrow(() => c.enter());
    v.flushSettle(); v.flushFrames();
    v.advance(T.ENTER_MS);
    assert.strictEqual(c.phase, 'active');
    assert.ok(v.log.includes('settle:none'));
    assert.doesNotThrow(() => c.exit());
    v.advance(T.EXIT_MS);
    assert.strictEqual(c.phase, 'idle');
    assert.strictEqual(v.log.includes('fs:exit'), false, 'nothing to exit when fullscreen was never active');
  }

  // --- prefers-reduced-motion=true: studio animation STILL runs in full (independent of OS/browser setting) ---
  assert.strictEqual(T.FS_POST_CHANGE_MS, 180);
  assert.strictEqual(T.FS_SETTLE_MS, 260);
  const r = makeStudioEnv({ reduced: true });
  const rc = Studio.createController(r.env);
  assert.strictEqual(rc.enter(), true);
  assert.strictEqual(rc.phase, 'prep', 'enter waits for fullscreen settle even when reducedMotion is true');
  assert.strictEqual(rc.busy, true);
  r.flushSettle(); r.flushFrames();
  assert.strictEqual(rc.phase, 'entering');
  assert.ok(r.classes.has('gd-studio-entering'), 'entering animation class applied even when reducedMotion is true');
  r.advance(T.ENTER_MS);
  assert.strictEqual(rc.phase, 'active');
  assert.strictEqual(rc.busy, false);
  assert.strictEqual(rc.exit(), true);
  assert.strictEqual(rc.phase, 'exiting', 'exit animation runs even when reducedMotion is true');
  assert.ok(r.classes.has('group-desk-exiting'));
  r.advance(T.EXIT_MS);
  assert.strictEqual(rc.phase, 'idle');
  assert.strictEqual(r.classes.size, 0);
}

// 7. No native dialogs (window.confirm/prompt/alert break browser fullscreen) + in-DOM dialog fallback without a DOM
{
  const src = fs.readFileSync(path.join(rootDir, 'js/views/groupDeskView.js'), 'utf8');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.ok(!/\bwindow\.(confirm|prompt|alert)\s*\(/.test(code), 'no window.confirm/prompt/alert calls');
  const scrubbed = code.replace(/\bconfirm\(opts\) \{/, '').replace(/\bprompt\(opts\) \{/, '');
  assert.ok(!/(^|[^.\w])(confirm|prompt|alert)\s*\(/m.test(scrubbed), 'no bare confirm/prompt/alert calls');
}

// 8. Cloud sync (Firestore groupDesks adapter), offline fallback, silent migration & zero mutation of Store/Tracking
function makeMockCloud(opts = {}) {
  const docs = new Map();
  let connected = opts.connected !== false;
  let failSave = !!opts.failSave;
  let failList = !!opts.failList;
  let user = opts.user || 'רמי';
  return {
    docs,
    setConnected: v => { connected = v; },
    setFailSave: v => { failSave = v; },
    setFailList: v => { failList = v; },
    setUser: v => { user = v; },
    adapter: {
      isConnected: () => connected,
      currentUser: () => user,
      async list() {
        if (!connected || failList) throw new Error('cloud list error');
        return [...docs.values()].map(d => JSON.parse(JSON.stringify(d)));
      },
      async save(doc) {
        if (!connected || failSave) throw new Error('cloud save error');
        assert.strictEqual(doc._localOnly, undefined, 'cloud doc must never contain internal _localOnly flag');
        assert.ok(typeof doc.name === 'string' && doc.name.length > 0, 'cloud doc must have non-empty name');
        docs.set(doc.id, JSON.parse(JSON.stringify(doc)));
      },
      async remove(id) {
        if (!connected) throw new Error('cloud delete error');
        docs.delete(id);
      }
    }
  };
}

(async () => {
  const env = loadGroupDeskSandbox();
  const { Dialog, Sandbox, DeskStore, Store, Tracking, realGroupsById, trainees, storage } = env;
  const storeBefore = JSON.stringify([...Store.trainees.entries()]);
  const trackingBefore = JSON.stringify(Tracking.data);

  assert.strictEqual(Dialog.isOpen(), false);
  assert.strictEqual(await Dialog.confirm({ message: 'x' }), false, 'no DOM: default is NOT confirmed');
  assert.strictEqual(await Dialog.confirm({ message: 'x', fallback: true }), true, 'no DOM: injectable fallback');
  assert.strictEqual(await Dialog.prompt({ title: 'save' }), null, 'no DOM: prompt default is null');
  assert.strictEqual(await Dialog.prompt({ title: 'save', fallback: 'מרתון' }), 'מרתון', 'no DOM: prompt fallback');
  assert.strictEqual(Dialog.isOpen(), false);
  assert.doesNotThrow(() => Dialog.close(true));

  // Reset still demands an explicit confirmation function (the dialog supplies it)
  const st = Sandbox.createState();
  Sandbox.paintStudent(st, '1001', 'b1');
  assert.strictEqual(Sandbox.resetSandbox(st, () => false), false);
  assert.strictEqual(st.brushMarks['1001'], 'b1');
  assert.strictEqual(Sandbox.resetSandbox(st, () => true), true);
  assert.strictEqual(Object.keys(st.brushMarks).length, 0);

  // --- Cloud save, update vs new, descending sort, and delete ---
  const cloudStorage = createFakeStorage();
  const cloud = makeMockCloud({ user: 'רמי' });
  const ds = DeskStore.create({ storage: cloudStorage, cloud: cloud.adapter });

  const s1 = Sandbox.createState();
  s1.subject = 'אנגלית';
  s1.items.push({ id: 'ENG-1', x: 18, y: 18, w: 286, h: 340, z: 2, isTemp: false });
  const r1 = await ds.saveBoard(s1, 'מרתון אנגלית י״ב', null);
  assert.strictEqual(r1.synced, true);
  assert.strictEqual(r1.board.version, 1);
  assert.strictEqual(r1.board.updatedBy, 'רמי');
  assert.strictEqual(cloud.docs.size, 1);

  // Update same board (passing existing id) keeps same deskId and updates metadata
  cloud.setUser('דנה');
  const r1Upd = await ds.saveBoard(s1, 'מרתון אנגלית י״ב', r1.board.id);
  assert.strictEqual(r1Upd.synced, true);
  assert.strictEqual(r1Upd.board.id, r1.board.id, 'updating existing board preserves deskId');
  assert.strictEqual(r1Upd.board.updatedBy, 'דנה');
  assert.strictEqual(cloud.docs.size, 1);

  // Save with a new name (existingId = null) creates a brand-new deskId
  const r2 = await ds.saveBoard(s1, 'יום מרוכז בוקר', null);
  assert.strictEqual(r2.synced, true);
  assert.notStrictEqual(r2.board.id, r1.board.id, 'new board gets a distinct deskId');
  assert.strictEqual(cloud.docs.size, 2);

  // Verify client-side descending sort by updatedAt on syncFromCloud
  cloud.docs.get(r1.board.id).updatedAt = 1000;
  cloud.docs.get(r2.board.id).updatedAt = 2000;
  const synced = await ds.syncFromCloud();
  assert.strictEqual(synced.synced, true);
  assert.strictEqual(synced.boards.length, 2);
  assert.strictEqual(synced.boards[0].id, r2.board.id, 'newest board appears first');
  assert.strictEqual(synced.boards[1].id, r1.board.id);

  // Delete removes from both cloud and local cache
  const delRes = await ds.deleteBoard(r1.board.id);
  assert.strictEqual(delRes.ok, true);
  assert.strictEqual(delRes.synced, true);
  assert.strictEqual(cloud.docs.has(r1.board.id), false);
  assert.strictEqual(ds.listLocal().some(b => b.id === r1.board.id), false);

  // --- Offline / cloud error fallback: never throws and never loses work ---
  cloud.setFailSave(true);
  const offRes = await ds.saveBoard(s1, 'שולחן אופליין', null);
  assert.strictEqual(offRes.synced, false, 'reports local-only when cloud save fails');
  assert.ok(offRes.board && offRes.board.id, 'board object still returned');
  assert.ok(ds.listLocal().some(b => b.id === offRes.board.id), 'offline board saved safely to localStorage');

  // Reconnect: offline-saved board automatically syncs up to Firestore on next syncFromCloud
  cloud.setFailSave(false);
  const resync = await ds.syncFromCloud();
  assert.strictEqual(resync.synced, true);
  assert.strictEqual(resync.migratedCount, 1, 'offline-created board uploaded on reconnect');
  assert.strictEqual(cloud.docs.has(offRes.board.id), true);

  // Signed out / disconnected returns local cache cleanly without error
  cloud.setConnected(false);
  const offSync = await ds.syncFromCloud();
  assert.strictEqual(offSync.synced, false);
  assert.ok(offSync.boards.length >= 2);

  // --- Silent one-time migration of legacy localStorage boards to Firestore ---
  const migStorage = createFakeStorage();
  const legacyBoard = {
    v: 1,
    id: 'board_legacy_1',
    name: 'שולחן ישן מקומי',
    savedAt: '2026-12-10T08:00:00.000Z',
    sort: 'alpha',
    showTraffic: true,
    items: [{ id: 'ENG-1', x: 18, y: 18, w: 286, h: 340, z: 2, isTemp: false }],
    tempGroups: {},
    moves: {},
    brushMarks: { '1001': 'b2' },
    brushLabels: { b1: 'א', b2: 'ב', b3: 'ג', b4: 'ד' }
  };
  migStorage.setItem(DeskStore.SAVED_BOARDS_KEY, JSON.stringify([legacyBoard]));
  const migCloud = makeMockCloud({ user: 'רמי' });
  const migStore = DeskStore.create({ storage: migStorage, cloud: migCloud.adapter });

  const migRes = await migStore.syncFromCloud();
  assert.strictEqual(migRes.synced, true);
  assert.strictEqual(migRes.migratedCount, 1, 'legacy local board migrated silently to Firestore');
  assert.strictEqual(migCloud.docs.has('board_legacy_1'), true);
  assert.strictEqual(migCloud.docs.get('board_legacy_1').snapshot.brushMarks['1001'], 'b2');

  // Apply migrated cloud doc back to state & verify full restoration
  const restored = Sandbox.createState();
  Sandbox.applySnapshot(restored, migCloud.docs.get('board_legacy_1'), realGroupsById, trainees);
  assert.strictEqual(restored.activeBoardId, 'board_legacy_1');
  assert.strictEqual(restored.brushMarks['1001'], 'b2');

  // If teammate deletes migrated board in cloud, subsequent sync does NOT resurrect it
  migCloud.docs.delete('board_legacy_1');
  const afterTeamDel = await migStore.syncFromCloud();
  assert.strictEqual(afterTeamDel.synced, true);
  assert.strictEqual(afterTeamDel.migratedCount, 0);
  assert.strictEqual(afterTeamDel.boards.length, 0, 'deleted cloud board is not resurrected after migration completed');

  // Date formatter check
  assert.strictEqual(DeskStore.formatShortDate(new Date(2026, 11, 18).getTime()), '18.12');

  // --- 9. Start New Desk (+ שולחן חדש) + Dirty State detection + non-destructive cloud isolation ---
  const ndStorage = createFakeStorage();
  const ndCloud = makeMockCloud({ user: 'רמי' });
  const ndStore = DeskStore.create({ storage: ndStorage, cloud: ndCloud.adapter });

  const desk = Sandbox.createState();
  desk.subject = 'אנגלית';
  desk.teacher = 'דנה';
  desk.items.push({ id: 'ENG-1', x: 20, y: 20, w: 286, h: 340, z: 2, isTemp: false });
  const ndTemp = Sandbox.createTempGroup(desk, 'קבוצת תגבור', { x: 320, y: 20 });
  Sandbox.moveStudent(desk, '1001', 'ENG-1', ndTemp.id, 'דנה [ENG-1]', realGroupsById);
  Sandbox.paintStudent(desk, '1001', 'b1');
  Sandbox.setBrushLabel(desk, 'b1', 'מקרא מותאם');
  desk.showTraffic = true;
  Sandbox.toggleTrafficFilter(desk, 'red');

  // Save as board A
  const savedA = await ndStore.saveBoard(desk, 'מתכונת אנגלית מועד א', null);
  assert.strictEqual(savedA.synced, true);
  const boardABefore = JSON.stringify(ndCloud.docs.get(savedA.board.id));
  assert.strictEqual(desk.activeBoardId, savedA.board.id);
  assert.strictEqual(desk.activeBoardName, 'מתכונת אנגלית מועד א');
  assert.strictEqual(Sandbox.isDirty(desk), false, 'freshly saved board is NOT dirty');

  // When CLEAN: requestNewDesk opens immediately WITHOUT calling confirmFn
  let promptCalls = 0;
  const cleanRes = await Sandbox.requestNewDesk(desk, async () => { promptCalls++; return true; });
  assert.strictEqual(cleanRes.started, true);
  assert.strictEqual(cleanRes.prompted, false, 'no confirm dialog when clean');
  assert.strictEqual(promptCalls, 0);

  // Canvas & Sandbox completely clean, activeBoard disconnected, tray filters preserved
  assert.strictEqual(desk.activeBoardId, null);
  assert.strictEqual(desk.activeBoardName, '');
  assert.strictEqual(desk.items.length, 0);
  assert.strictEqual(Object.keys(desk.tempGroups).length, 0);
  assert.strictEqual(Object.keys(desk.moves).length, 0);
  assert.strictEqual(Object.keys(desk.brushMarks).length, 0);
  assert.strictEqual(desk.brushLabels.b1, Sandbox.DEFAULT_BRUSH_LABELS.b1);
  assert.strictEqual(desk.activeBrush, null);
  assert.deepStrictEqual(plain(desk.trafficFilter), []);
  assert.strictEqual(desk.subject, 'אנגלית', 'subject filter preserved for quick redeploy');
  assert.strictEqual(desk.teacher, 'דנה', 'teacher filter preserved for quick redeploy');

  // Previous saved board A is completely UNTOUCHED in Firestore & localStorage
  assert.strictEqual(JSON.stringify(ndCloud.docs.get(savedA.board.id)), boardABefore, 'previous cloud board untouched');
  assert.ok(ndStore.listLocal().some(b => b.id === savedA.board.id), 'previous local cache board untouched');

  // Load board A again -> clean; make an unsaved edit -> dirty!
  Sandbox.applySnapshot(desk, ndCloud.docs.get(savedA.board.id), realGroupsById, trainees);
  assert.strictEqual(desk.activeBoardId, savedA.board.id);
  assert.strictEqual(desk.activeBoardName, 'מתכונת אנגלית מועד א');
  assert.strictEqual(Sandbox.isDirty(desk), false, 'freshly loaded board is NOT dirty');

  Sandbox.paintStudent(desk, '1002', 'b4');
  assert.strictEqual(Sandbox.isDirty(desk), true, 'unsaved brush edit marks desk dirty');

  // When DIRTY & user cancels -> dialog prompted, state stays intact
  const cancelRes = await Sandbox.requestNewDesk(desk, async () => { promptCalls++; return false; });
  assert.strictEqual(cancelRes.prompted, true);
  assert.strictEqual(cancelRes.started, false);
  assert.strictEqual(promptCalls, 1);
  assert.strictEqual(desk.activeBoardId, savedA.board.id, 'cancelled new desk keeps activeBoardId');
  assert.strictEqual(desk.brushMarks['1002'], 'b4', 'cancelled new desk keeps unsaved edits');

  // When DIRTY & user confirms -> dialog prompted, opens clean new desk
  const confirmRes = await Sandbox.requestNewDesk(desk, async () => { promptCalls++; return true; });
  assert.strictEqual(confirmRes.prompted, true);
  assert.strictEqual(confirmRes.started, true);
  assert.strictEqual(promptCalls, 2);
  assert.strictEqual(desk.activeBoardId, null);
  assert.strictEqual(desk.items.length, 0);
  assert.strictEqual(Sandbox.isDirty(desk), false);

  // Saving after starting a new desk creates a NEW deskId and does NOT overwrite board A
  desk.items.push({ id: 'ENG-2', x: 18, y: 18, w: 286, h: 340, z: 2, isTemp: false });
  const savedB = await ndStore.saveBoard(desk, 'מתכונת אנגלית מועד ב', null);
  assert.strictEqual(savedB.synced, true);
  assert.notStrictEqual(savedB.board.id, savedA.board.id, 'new save gets brand-new deskId');
  assert.strictEqual(ndCloud.docs.size, 2, 'both board A and board B coexist in cloud');
  assert.strictEqual(JSON.stringify(ndCloud.docs.get(savedA.board.id)), boardABefore, 'board A never overwritten');

  // Verify ZERO mutation of Store and Tracking across all cloud sync & new desk operations
  assert.strictEqual(JSON.stringify([...Store.trainees.entries()]), storeBefore);
  assert.strictEqual(JSON.stringify(Tracking.data), trackingBefore);
  assert.strictEqual(env.getTrackingWriteAttempts(), 0);
  assert.ok(storage);

  // 10. Dual-mode indicatorMode ('traffic' <-> 'grades'), gradeFilter OR, current-grade lookup & snapshot migration
  {
    const gEnv = loadGroupDeskSandbox();
    const { Sandbox: gSandbox, Store: gStore, Tracking: gTracking, realGroupsById: gById, trainees: gTrainees, storage: gStorage } = gEnv;

    // Provide read-only current grades & missed events on Store mock
    const currentByTz = new Map([
      ['1001', [{ groupId: 'ENG-1', subject: 'אנגלית', avg: 54.4, events: [{ score: 54 }, { score: 55 }], enrollmentStatus: 'active' }]],
      ['1002', [{ groupId: 'ENG-1', subject: 'אנגלית', avg: 68.5, events: [{ score: 68.5 }], enrollmentStatus: 'active' }]],
      // 1003 has a different groupId in currentOf -> tests normalized subject fallback via GroupAnalyzer.sadinSubject
      ['1003', [{ groupId: 'ENG-OLD', subject: 'אנגלית 5 יח"ל', avg: 84, events: [{ score: 84 }, { score: 84 }], enrollmentStatus: 'active' }]],
      // 1004 has no avg, only an active missed event in ENG-2 -> should bucket as 'low'
      ['1004', []]
    ]);
    gStore.currentOf = tz => currentByTz.get(String(tz)) || [];
    gStore.missed = [
      { tz: '1004', groupId: 'ENG-2', subject: 'אנגלית', active: true },
      { tz: '1004', groupId: 'ENG-2', subject: 'אנגלית', active: false }
    ];
    gStore.isActiveMissed = m => m.active === true;
    // Inject sadinSubject on GroupAnalyzer mock
    const gs = gEnv.realGroups;
    assert.ok(gs.length === 2);

    const storeSnapBefore = JSON.stringify([...gStore.trainees.entries()]);
    const currentSnapBefore = JSON.stringify([...currentByTz.entries()]);
    const missedSnapBefore = JSON.stringify(gStore.missed);
    const trackingSnapBefore = JSON.stringify(gTracking.data);

    const st = gSandbox.createState();
    assert.strictEqual(st.indicatorMode, 'traffic', 'default indicatorMode is traffic');
    assert.deepStrictEqual(plain(st.gradeFilter), []);

    st.items.push(
      { id: 'ENG-1', x: 18, y: 18, w: 286, h: 340, z: 2, isTemp: false },
      { id: 'ENG-2', x: 320, y: 18, w: 286, h: 340, z: 3, isTemp: false }
    );
    const temp = gSandbox.createTempGroup(st, 'תגבור אנגלית', { x: 640, y: 18 });

    // Activate traffic filter, then switch to grades -> previous trafficFilter must clear
    gSandbox.setIndicatorMode(st, 'traffic');
    gSandbox.toggleTrafficFilter(st, 'red');
    assert.strictEqual(gSandbox.isTrafficFilterActive(st), true);

    gSandbox.setIndicatorMode(st, 'grades');
    assert.strictEqual(st.indicatorMode, 'grades');
    assert.deepStrictEqual(plain(st.trafficFilter), [], 'switching to grades clears trafficFilter');
    assert.deepStrictEqual(plain(st.gradeFilter), []);
    assert.strictEqual(gSandbox.isTrafficFilterActive(st), false);
    assert.strictEqual(gSandbox.isGradeFilterActive(st), false);

    // Resolve ENG-1: 1001 is 54.4 (low), 1002 is 68.5 (mid)
    let r1 = gSandbox.resolveCardMembers('ENG-1', st, gById, gTrainees);
    assert.deepStrictEqual(plain(r1.gradeCounts), { low: 1, mid: 1, high: 0, none: 0 });
    assert.strictEqual(r1.countLabel, '2');

    // Resolve ENG-2: 1003 matches via GroupAnalyzer.sadinSubject fallback (84 -> high),
    // 1004 has active missed event -> 'low' (inactive missed ignored)
    let r2 = gSandbox.resolveCardMembers('ENG-2', st, gById, gTrainees);
    const m1003 = r2.members.find(m => m.t.tz === '1003');
    assert.strictEqual(m1003.grade.bucket, 'high', 'subject fallback via sadinSubject resolves 84 as high');
    assert.strictEqual(m1003.grade.rounded, 84);
    const m1004 = r2.members.find(m => m.t.tz === '1004');
    assert.strictEqual(m1004.grade.bucket, 'low', 'active missed with null avg maps to low');
    assert.strictEqual(m1004.grade.missedCount, 1, 'only active missed counted');
    assert.deepStrictEqual(plain(r2.gradeCounts), { low: 1, mid: 0, high: 1, none: 0 });

    // Now test dragged student in temp group: move 1001 (from ENG-1) into temp group -> still reads ENG-1 avg (54.4 -> low)
    gSandbox.moveStudent(st, '1001', 'ENG-1', temp.id, 'דנה [ENG-1]', gById);
    const rTemp = gSandbox.resolveCardMembers(temp.id, st, gById, gTrainees);
    assert.strictEqual(rTemp.total, 1);
    assert.strictEqual(rTemp.members[0].grade.rounded, 54);
    assert.strictEqual(rTemp.members[0].grade.bucket, 'low');
    assert.deepStrictEqual(plain(rTemp.gradeCounts), { low: 1, mid: 0, high: 0, none: 0 });

    // Multi-select OR gradeFilter: select 'mid' -> ENG-1 shows 1/1 (1002), temp shows 0/1
    gSandbox.toggleGradeFilter(st, 'mid');
    assert.strictEqual(gSandbox.isGradeFilterActive(st), true);
    assert.deepStrictEqual(plain(st.gradeFilter), ['mid']);
    r1 = gSandbox.resolveCardMembers('ENG-1', st, gById, gTrainees);
    assert.strictEqual(r1.visibleTotal, 1);
    assert.strictEqual(r1.countLabel, '1/1');
    assert.strictEqual(r1.filterMode, 'grades');
    const rTempFiltered = gSandbox.resolveCardMembers(temp.id, st, gById, gTrainees);
    assert.strictEqual(rTempFiltered.visibleTotal, 0);
    assert.strictEqual(rTempFiltered.countLabel, '0/1');

    // Copy lists under active gradeFilter shows grade-specific empty message for filtered-out temp card
    const copyUnderGrade = gSandbox.formatCopyLists(st, gById, gTrainees);
    assert.ok(copyUnderGrade.includes('אין חניכים בטווחי הציון שנבחרו'), 'formatCopyLists uses grade empty message');
    assert.ok(copyUnderGrade.includes('נועה כהן'), 'visible mid student included');
    assert.ok(!copyUnderGrade.includes('אורי לוי'), 'hidden low student excluded');

    // Add 'low' -> OR filter now shows both mid & low
    gSandbox.toggleGradeFilter(st, 'low');
    assert.deepStrictEqual(plain(st.gradeFilter), ['low', 'mid']);
    assert.strictEqual(gSandbox.resolveCardMembers(temp.id, st, gById, gTrainees).visibleTotal, 1);

    // Selecting all 4 resets gradeFilter to []
    gSandbox.toggleGradeFilter(st, 'high');
    gSandbox.toggleGradeFilter(st, 'none');
    assert.strictEqual(gSandbox.isGradeFilterActive(st), false, 'selecting all 4 resets gradeFilter');
    assert.deepStrictEqual(plain(st.gradeFilter), []);

    // Deselecting last bucket resets gradeFilter to []
    gSandbox.toggleGradeFilter(st, 'low');
    assert.strictEqual(gSandbox.isGradeFilterActive(st), true);
    gSandbox.toggleGradeFilter(st, 'low');
    assert.strictEqual(gSandbox.isGradeFilterActive(st), false);

    // Snapshot persistence of indicatorMode='grades' + legacy showTraffic-only snapshot migration -> 'traffic'
    const savedGrades = gSandbox.saveBoard(gStorage, st, 'בדיקת ציונים');
    assert.strictEqual(savedGrades.snapshot.indicatorMode, 'grades');
    const restoredGrades = gSandbox.createState();
    gSandbox.applySnapshot(restoredGrades, savedGrades, gById, gTrainees);
    assert.strictEqual(restoredGrades.indicatorMode, 'grades', 'applySnapshot restores indicatorMode=grades');

    const legacyRec = gSandbox.normalizeBoardRecord({
      id: 'legacy_1',
      name: 'שולחן ישן',
      updatedAt: 1700000000000,
      snapshot: { showTraffic: true, items: [{ id: 'ENG-1', x: 18, y: 18, w: 286, h: 340, z: 2 }] }
    });
    assert.strictEqual(legacyRec.snapshot.indicatorMode, 'traffic', 'legacy snapshot maps to indicatorMode=traffic');
    const restoredLegacy = gSandbox.createState();
    gSandbox.setIndicatorMode(restoredLegacy, 'grades');
    gSandbox.applySnapshot(restoredLegacy, legacyRec, gById, gTrainees);
    assert.strictEqual(restoredLegacy.indicatorMode, 'traffic', 'applying legacy snapshot switches back to traffic');

    // Switching back to traffic clears gradeFilter
    gSandbox.setIndicatorMode(st, 'grades');
    gSandbox.toggleGradeFilter(st, 'low');
    gSandbox.setIndicatorMode(st, 'traffic');
    assert.strictEqual(st.indicatorMode, 'traffic');
    assert.deepStrictEqual(plain(st.gradeFilter), [], 'switching to traffic clears gradeFilter');

    // Zero mutation of Store & Tracking
    assert.strictEqual(JSON.stringify([...gStore.trainees.entries()]), storeSnapBefore);
    assert.strictEqual(JSON.stringify([...currentByTz.entries()]), currentSnapBefore);
    assert.strictEqual(JSON.stringify(gStore.missed), missedSnapBefore);
    assert.strictEqual(JSON.stringify(gTracking.data), trackingSnapBefore);
    assert.strictEqual(gEnv.getTrackingWriteAttempts(), 0);
  }

  // -------------------------------------------------------------------
  // 10. Unifying all majors under a single 'מגמות' subject (allowlist)
  // -------------------------------------------------------------------
  {
    const groups12 = [
      // Allowlisted core + regular PE + framework groups
      { groupId: 'MATH-1', subject: 'מתמטיקה', teacher: 'אבי', major: false, total: 1, members: [{ t: { tz: '1', name: 'א', gradeKey: 'יב', classKey: 'יב-1' } }] },
      { groupId: 'ENG-1', subject: 'אנגלית', teacher: 'דנה', major: false, total: 1, members: [{ t: { tz: '2', name: 'ב', gradeKey: 'יב', classKey: 'יב-1' } }] },
      { groupId: 'CIV-1', subject: 'אזרחות', teacher: 'רמי', major: false, total: 1, members: [{ t: { tz: '13', name: 'מ', gradeKey: 'יב', classKey: 'יב-1' } }] },
      { groupId: 'HIST-1', subject: 'היסטוריה', teacher: 'תמר', major: false, total: 1, members: [{ t: { tz: '14', name: 'נ', gradeKey: 'יב', classKey: 'יב-1' } }] },
      { groupId: 'LIT-1', subject: 'ספרות', teacher: 'ליאור', major: false, total: 1, members: [{ t: { tz: '15', name: 'ס', gradeKey: 'יב', classKey: 'יב-1' } }] },
      { groupId: 'HEB-1', subject: 'עברית', teacher: 'מאיה', major: false, total: 1, members: [{ t: { tz: '16', name: 'ע', gradeKey: 'יב', classKey: 'יב-1' } }] },
      { groupId: 'TAN-1', subject: 'תנ"ך', teacher: 'נועם', major: false, total: 1, members: [{ t: { tz: '17', name: 'פ', gradeKey: 'יב', classKey: 'יב-1' } }] },
      { groupId: 'PE-INT', subject: 'חינוך גופני', teacher: 'עמי', major: false, total: 1, members: [{ t: { tz: '9', name: 'ט', gradeKey: 'יב', classKey: 'יב-1' } }] },
      { groupId: 'HOMEROOM-1', subject: 'חינוך', teacher: 'דפנה', major: false, total: 1, members: [{ t: { tz: '18', name: 'צ', gradeKey: 'יב', classKey: 'יב-1' } }] },
      { groupId: 'MORNING-1', subject: 'מפגש בוקר', teacher: 'דפנה', major: false, total: 1, members: [{ t: { tz: '19', name: 'ק', gradeKey: 'יב', classKey: 'יב-1' } }] },
      { groupId: 'SOC-1', subject: 'מעורבות חברתית', teacher: 'דפנה', major: false, total: 1, members: [{ t: { tz: '20', name: 'ר', gradeKey: 'יב', classKey: 'יב-1' } }] },
      // Real-world majors & elective sub-courses that must ALL go into '__majors__'
      { groupId: 'GEO-1', subject: 'גאוגרפיה', teacher: 'אור', major: false, total: 1, members: [{ t: { tz: '21', name: 'ש', gradeKey: 'יב', classKey: 'יב-1' } }] },
      { groupId: 'PE-ANAT', subject: 'חנ"ג אנטומיה', teacher: 'עמי', major: false, total: 1, members: [{ t: { tz: '22', name: 'ת', gradeKey: 'יב', classKey: 'יב-1' } }] },
      { groupId: 'PE-PRAC', subject: 'חנ"ג מעשי כ"ג', teacher: 'עמי', major: false, total: 1, members: [{ t: { tz: '23', name: 'א', gradeKey: 'יב', classKey: 'יב-1' } }] },
      { groupId: 'PE-FIT', subject: 'חנ"ג תורת כושר גופני', teacher: 'עמי', major: false, total: 1, members: [{ t: { tz: '24', name: 'ב', gradeKey: 'יב', classKey: 'יב-1' } }] },
      { groupId: 'ENS-1', subject: 'הרכב י', teacher: 'גל', major: false, total: 1, members: [{ t: { tz: '25', name: 'ג', gradeKey: 'יב', classKey: 'יב-1' } }] },
      { groupId: 'MIND-1', subject: 'גוף ונפש', teacher: 'טל', major: false, total: 1, members: [{ t: { tz: '26', name: 'ד', gradeKey: 'יב', classKey: 'יב-1' } }] },
      { groupId: 'ULPAN-1', subject: 'אולפן', teacher: 'דינה', major: false, total: 1, members: [{ t: { tz: '29', name: 'ח', gradeKey: 'יב', classKey: 'יב-1' } }] },
      { groupId: 'ULPAN-2', subject: 'אולפן עברית', teacher: 'דינה', major: false, total: 1, members: [{ t: { tz: '30', name: 'ט', gradeKey: 'יב', classKey: 'יב-1' } }] },
      { groupId: 'ECON-1', subject: 'כלכלה חברתית', teacher: 'שי', major: false, total: 1, members: [{ t: { tz: '27', name: 'ה', gradeKey: 'יב', classKey: 'יב-1' } }] },
      { groupId: 'GEN-1', subject: 'מגדר', teacher: 'חן', major: false, total: 1, members: [{ t: { tz: '28', name: 'ו', gradeKey: 'יב', classKey: 'יב-1' } }] },
      { groupId: 'PHY-1', subject: 'פיזיקה', teacher: 'יוסי', major: false, total: 1, members: [{ t: { tz: '3', name: 'ג', gradeKey: 'יב', classKey: 'יב-1' } }] },
      { groupId: 'CS-2', subject: 'מדעי המחשב', teacher: 'שיר', major: true, total: 1, members: [{ t: { tz: '4', name: 'ד', gradeKey: 'יב', classKey: 'יב-2' } }] },
      { groupId: 'CS-1', subject: 'מדעי המחשב', teacher: 'גיל', major: true, total: 1, members: [{ t: { tz: '5', name: 'ה', gradeKey: 'יב', classKey: 'יב-2' } }] },
      { groupId: 'BIO-1', subject: 'ביולוגיה', teacher: 'יעל', major: true, total: 1, members: [{ t: { tz: '6', name: 'ו', gradeKey: 'יב', classKey: 'יב-1' } }] },
      { groupId: 'MUS-1', subject: 'אומנות המוסיקה והמחול', teacher: 'נעה', major: false, total: 1, members: [{ t: { tz: '10', name: 'י', gradeKey: 'יב', classKey: 'יב-1' } }] },
      { groupId: 'PSY-1', subject: 'פסיכולוגיה', name: 'מגמת פסיכולוגיה יב1 [1]', teacher: 'מיכל', major: true, total: 1, members: [{ t: { tz: '11', name: 'כ', gradeKey: 'יב', classKey: 'יב-2' } }] },
      { groupId: 'PSY-2', subject: 'פסיכולוגיה', name: 'פסיכולוגיה יב2 [1]', teacher: 'שני', major: false, total: 1, members: [{ t: { tz: '12', name: 'ל', gradeKey: 'יב', classKey: 'יב-2' } }] },
      // Grade 10 has no majors at all (only allowlisted subjects)
      { groupId: 'MATH-10', subject: 'מתמטיקה', teacher: 'רון', major: false, total: 1, members: [{ t: { tz: '7', name: 'ז', gradeKey: 'י', classKey: 'י-1' } }] },
      { groupId: 'HIST-10', subject: 'היסטוריה', teacher: 'תמר', major: false, total: 1, members: [{ t: { tz: '8', name: 'ח', gradeKey: 'י', classKey: 'י-1' } }] }
    ];
    const coreRules = [
      { id: 'history', name: 'היסטוריה', enabled: true, keywords: ['היסטוריה'] },
      { id: 'civics', name: 'אזרחות', enabled: true, keywords: ['אזרחות'] },
      { id: 'literature', name: 'ספרות', enabled: true, keywords: ['ספרות'] },
      { id: 'tanach', name: 'תנ"ך', enabled: true, keywords: ['תנך', 'תנ"ך', 'מקרא'] },
      { id: 'hebrew', name: 'עברית', enabled: true, keywords: ['עברית', 'הבעה', 'לשון'] },
      { id: 'english', name: 'אנגלית', enabled: true, keywords: ['אנגלית'] },
      { id: 'math', name: 'מתמטיקה', enabled: true, keywords: ['מתמטיקה', 'חשבון'] }
    ];
    const internalRules = [
      { id: 'pe', name: 'חנ"ג פנימי', enabled: true, groupKeywords: ['חינוך גופני'] },
      { id: 'general', name: 'השכלה כללית', enabled: true, groupKeywords: ['מגדר'] }
    ];
    const mockRoot = {
      innerHTML: '',
      classList: { toggle() {}, add() {}, remove() {}, contains() { return false; } },
      dataset: {},
      addEventListener() {},
      querySelector: () => null,
      querySelectorAll: () => []
    };
    const mockDoc = {
      getElementById: id => (id === 'groupDeskRoot' ? mockRoot : null),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
      head: { appendChild() {} },
      body: { appendChild() {}, classList: { contains: () => false, add() {}, remove() {} } },
      createElement: () => ({ id: '', rel: '', href: '' })
    };
    const mockMem = new Map();
    const mockStorage = {
      getItem: k => (mockMem.has(k) ? mockMem.get(k) : null),
      setItem: (k, v) => mockMem.set(k, String(v)),
      removeItem: k => mockMem.delete(k)
    };
    const mockGroupAnalyzer = {
      explorerModel: () => ({ groups: groups12 }),
      sadinSubject: s => String(s || '').trim()
    };
    const mockConfig = {
      classLabel: k => String(k),
      rules: () => ({ coreSubjects: coreRules, internals: internalRules, majors: [] })
    };
    const mockUtil = {
      esc: s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
      norm: s => String(s || '').replace(/["'״׳]/g, '').trim().toLowerCase(),
      matchKeywords: (text, kws) => {
        const t = String(text || '').replace(/["'״׳]/g, '').trim().toLowerCase();
        return !!t && (kws || []).some(k => k && t.includes(String(k).replace(/["'״׳]/g, '').trim().toLowerCase()));
      },
      gl: g => `שכבת ${g}`,
      ord: g => ({ 'י': 1, 'יא': 2, 'יב': 3 }[g] || 9)
    };
    const mockStore = {
      trainees: new Map(),
      loaded: { groups: true },
      hasData: () => true,
      gradeKeys: () => ['י', 'יב']
    };
    const mockTracking = { get: () => null };
    const w = {
      localStorage: mockStorage,
      addEventListener() {},
      Store: mockStore,
      Config: mockConfig,
      Util: mockUtil,
      Tracking: mockTracking,
      GroupAnalyzer: mockGroupAnalyzer
    };
    w.window = w;
    const sbx = {
      window: w,
      document: mockDoc,
      Store: mockStore,
      Config: mockConfig,
      Util: mockUtil,
      Tracking: mockTracking,
      GroupAnalyzer: mockGroupAnalyzer,
      console
    };
    vm.createContext(sbx);
    vm.runInContext(fs.readFileSync(path.join(rootDir, 'js/views/groupDeskView.js'), 'utf8'), sbx, { filename: 'js/views/groupDeskView.js' });

    const GD = sbx.window.GroupDeskView;
    sbx.GroupDeskView = GD;
    const SB = GD.Sandbox;

    const parseSelectOptions = html => {
      const m = String(html).match(/<select[^>]*data-chg="gdSubject"[^>]*>([\s\S]*?)<\/select>/);
      assert.ok(m, 'subject combobox <select data-chg="gdSubject"> must be rendered');
      const opts = [];
      const re = /<option\s+value="([^"]*)"[^>]*>([\s\S]*?)<\/option>/g;
      let om;
      while ((om = re.exec(m[1])) !== null) opts.push({ value: om[1], label: om[2] });
      return opts;
    };

    // 1. Only allowlisted core + regular PE + framework subjects stay separate; ALL others collapse into '__majors__'
    const grade12Groups = groups12.filter(g => g.members.some(m => m.t.gradeKey === 'יב'));
    const opts12 = SB.buildSubjectOptions(grade12Groups);
    assert.strictEqual(opts12.hasMajors, true);
    const expectedRegular = ['אולפן', 'אולפן עברית', 'אזרחות', 'אנגלית', 'גוף ונפש', 'היסטוריה', 'חינוך', 'חינוך גופני', 'מגדר', 'מעורבות חברתית', 'מפגש בוקר', 'מתמטיקה', 'ספרות', 'עברית', 'תנ"ך'];
    assert.deepStrictEqual(
      plain(opts12.options.map(o => o.value)),
      [...expectedRegular, '__majors__'],
      'allowlist subjects stay separate while every non-allowlisted subject collapses into __majors__'
    );

    // Grade with no majors does NOT show 'מגמות'
    const grade10Groups = groups12.filter(g => g.members.some(m => m.t.gradeKey === 'י'));
    const opts10 = SB.buildSubjectOptions(grade10Groups);
    assert.strictEqual(opts10.hasMajors, false);
    assert.ok(!opts10.options.some(o => o.value === '__majors__' || o.label === 'מגמות'), 'no empty מגמות option when grade has no majors');

    // 2. Render & inspect <select> HTML directly
    const appCtx = {
      state: {
        filters: { grade: 'יב' },
        groupDesk: SB.createState()
      }
    };
    appCtx.state.groupDesk.items = [{ id: 'PHY-1', x: 18, y: 18, w: 286, h: 340, z: 10, isTemp: false }];

    GD.gdSubjectChange.call(appCtx, 'חנ"ג אנטומיה');
    assert.strictEqual(appCtx.state.groupDesk.subject, '__majors__', 'elective PE sub-course normalizes to __majors__');

    const renderedOpts = parseSelectOptions(mockRoot.innerHTML);
    assert.strictEqual(
      renderedOpts.filter(o => o.value === '__majors__').length,
      1,
      '__majors__ option appears exactly once in subject combobox'
    );
    const leakedMajors = [
      'גאוגרפיה', 'חנ"ג אנטומיה', 'חנ"ג מעשי כ"ג', 'חנ"ג תורת כושר גופני',
      'הרכב י', 'כלכלה חברתית',
      'פיזיקה', 'מדעי המחשב', 'ביולוגיה', 'אומנות המוסיקה והמחול', 'פסיכולוגיה'
    ];
    leakedMajors.forEach(name => {
      assert.ok(
        !renderedOpts.some(o => o.value === name || o.label === name || o.label === mockUtil.esc(name)),
        `non-allowlisted subject "${name}" must NOT appear in subject combobox`
      );
    });

    // Invariant: groups excluded from regular combobox options === 100% of groups under '__majors__'
    const regularValues = new Set(renderedOpts.filter(o => o.value !== 'all' && o.value !== '__majors__').map(o => o.value));
    const removedGroups = grade12Groups.filter(g => !regularValues.has(g.subject) && !regularValues.has(mockUtil.esc(g.subject)));
    const majorFiltered = GD._filteredGroups.call(appCtx);
    assert.deepStrictEqual(
      majorFiltered.map(g => g.groupId).sort(),
      removedGroups.map(g => g.groupId).sort(),
      'every group removed from the combobox must appear in the basket under __majors__ (zero orphans)'
    );
    assert.ok(majorFiltered.some(g => g.groupId === 'PE-ANAT' && g.subject === 'חנ"ג אנטומיה'));
    assert.ok(majorFiltered.some(g => g.groupId === 'GEO-1' && g.subject === 'גאוגרפיה'));
    assert.ok(!majorFiltered.some(g => g.groupId === 'GEN-1'), 'מגדר must stay outside __majors__');
    assert.ok(!majorFiltered.some(g => g.groupId === 'MIND-1'), 'גוף ונפש must stay outside __majors__');
    assert.ok(!majorFiltered.some(g => g.groupId === 'ULPAN-1' || g.groupId === 'ULPAN-2'), 'אולפן must stay outside __majors__');
    assert.ok(majorFiltered.some(g => g.groupId === 'ENS-1' && g.subject === 'הרכב י'));
    assert.ok(majorFiltered.some(g => g.groupId === 'ECON-1' && g.subject === 'כלכלה חברתית'));

    // Verify rendered HTML keeps real major names visible in basket and desk card
    assert.ok(mockRoot.innerHTML.includes('<option value="__majors__" selected>מגמות</option>'), 'select shows unified מגמות option selected');
    assert.ok(mockRoot.innerHTML.includes('גאוגרפיה · [GEO-1]'), 'tray item keeps real major subject name');
    assert.ok(mockRoot.innerHTML.includes('חנ&quot;ג אנטומיה · [PE-ANAT]') || mockRoot.innerHTML.includes('חנ&#39;ג אנטומיה') || mockRoot.innerHTML.includes('PE-ANAT'), 'tray item keeps real sub-course name');
    assert.ok(mockRoot.innerHTML.includes('פיזיקה · יוסי'), 'desk card keeps real major subject name');

    // Verify saved state with specific major name normalizes automatically on render
    appCtx.state.groupDesk.subject = 'גאוגרפיה';
    GD.renderGroupDeskPanel.call(appCtx);
    assert.strictEqual(appCtx.state.groupDesk.subject, '__majors__', 'saved non-allowlisted subject normalizes on render');

    // Verify switching to a grade without majors normalizes '__majors__' to 'all'
    appCtx.state.filters.grade = 'י';
    GD.renderGroupDeskPanel.call(appCtx);
    assert.strictEqual(appCtx.state.groupDesk.subject, 'all', 'switching to grade without majors resets __majors__ to all');
    assert.ok(!parseSelectOptions(mockRoot.innerHTML).some(o => o.value === '__majors__'), 'no מגמות option rendered when grade has no majors');

    // Verify regular & framework subjects still filter normally
    appCtx.state.filters.grade = 'יב';
    GD.gdSubjectChange.call(appCtx, 'חינוך גופני');
    assert.strictEqual(appCtx.state.groupDesk.subject, 'חינוך גופני');
    assert.deepStrictEqual(GD._filteredGroups.call(appCtx).map(g => g.groupId), ['PE-INT']);
    GD.gdSubjectChange.call(appCtx, 'מפגש בוקר');
    assert.strictEqual(appCtx.state.groupDesk.subject, 'מפגש בוקר');
    assert.deepStrictEqual(GD._filteredGroups.call(appCtx).map(g => g.groupId), ['MORNING-1']);
    GD.gdSubjectChange.call(appCtx, 'מגדר');
    assert.strictEqual(appCtx.state.groupDesk.subject, 'מגדר');
    assert.deepStrictEqual(GD._filteredGroups.call(appCtx).map(g => g.groupId), ['GEN-1']);
    GD.gdSubjectChange.call(appCtx, 'גוף ונפש');
    assert.strictEqual(appCtx.state.groupDesk.subject, 'גוף ונפש');
    assert.deepStrictEqual(GD._filteredGroups.call(appCtx).map(g => g.groupId), ['MIND-1']);
    GD.gdSubjectChange.call(appCtx, 'אולפן עברית');
    assert.strictEqual(appCtx.state.groupDesk.subject, 'אולפן עברית');
    assert.deepStrictEqual(GD._filteredGroups.call(appCtx).map(g => g.groupId), ['ULPAN-2']);
  }

  // -------------------------------------------------------------------
  // 11. Last Assessment Event mode ('lastEvent' vs 'avg') in Group Desk
  // -------------------------------------------------------------------
  {
    const lEnv = loadGroupDeskSandbox();
    const { Sandbox: lSandbox, Store: lStore, realGroupsById: lById, trainees: lTrainees } = lEnv;

    // Group ENG-1 has two events:
    //   1) 'בוחן פתיחה' on 2026-11-10
    //   2) 'מבחן מחצית' on 2026-12-18 (latest!)
    // Student 1001: 85 in earlier event, 0 in latest event -> must show 0 (bucket 'low'), NOT fall back to 85!
    // Student 1002: 78 in earlier event, NO entry in latest event -> must show '—' (bucket 'none'), NOT fall back to 78!
    // Group ENG-2 has two events:
    //   1) 'בוחן 1' on 2026-10-05
    //   2) 'מתכונת א' on 2026-12-22 (latest!)
    // Student 1003: 64 in latest event -> bucket 'mid'
    // Student 1004: 91 in latest event -> bucket 'high'
    const currentByTz = new Map([
      ['1001', [{
        groupId: 'ENG-1',
        subject: 'אנגלית',
        avg: 85, // weightedAverage excludes 0!
        events: [
          { eventName: 'בוחן פתיחה', date: '2026-11-10', score: 85 },
          { eventName: 'מבחן מחצית', date: '2026-12-18', score: 0 }
        ],
        enrollmentStatus: 'active'
      }]],
      ['1002', [{
        groupId: 'ENG-1',
        subject: 'אנגלית',
        avg: 78,
        events: [
          { eventName: 'בוחן פתיחה', date: '2026-11-10', score: 78 }
        ],
        enrollmentStatus: 'active'
      }]],
      ['1003', [{
        groupId: 'ENG-2',
        subject: 'אנגלית',
        avg: 52,
        events: [
          { eventName: 'בוחן 1', date: '2026-10-05', score: 40 },
          { eventName: 'מתכונת א', date: '2026-12-22', score: 64 }
        ],
        enrollmentStatus: 'active'
      }]],
      ['1004', [{
        groupId: 'ENG-2',
        subject: 'אנגלית',
        avg: 80,
        events: [
          { eventName: 'בוחן 1', date: '2026-10-05', score: 69 },
          { eventName: 'מתכונת א', date: '2026-12-22', score: 91 }
        ],
        enrollmentStatus: 'active'
      }]]
    ]);
    lStore.currentOf = tz => currentByTz.get(String(tz)) || [];
    lStore.missed = [];
    lStore.isActiveMissed = () => false;

    // 1. Detecting the latest assessment event per group
    const latest1 = lSandbox.getGroupLatestEvent('ENG-1', lById);
    assert.deepStrictEqual(plain(latest1), { date: '2026-12-18', dateShort: '18.12', eventName: 'מבחן מחצית' });
    const latest2 = lSandbox.getGroupLatestEvent('ENG-2', lById);
    assert.deepStrictEqual(plain(latest2), { date: '2026-12-22', dateShort: '22.12', eventName: 'מתכונת א' });

    const st = lSandbox.createState();
    st.items.push(
      { id: 'ENG-1', x: 18, y: 18, w: 286, h: 340, z: 2, isTemp: false },
      { id: 'ENG-2', x: 320, y: 18, w: 286, h: 340, z: 3, isTemp: false }
    );

    // 2. Default grades mode is 'avg' -> ENG-1 has two 'high' (85, 78); ENG-2 has 1 low (52) & 1 high (80)
    lSandbox.setIndicatorMode(st, 'grades');
    assert.strictEqual(st.gradeMetric, 'avg');
    let r1Avg = lSandbox.resolveCardMembers('ENG-1', st, lById, lTrainees);
    let r2Avg = lSandbox.resolveCardMembers('ENG-2', st, lById, lTrainees);
    assert.deepStrictEqual(plain(r1Avg.gradeCounts), { low: 0, mid: 0, high: 2, none: 0 });
    assert.deepStrictEqual(plain(r2Avg.gradeCounts), { low: 1, mid: 0, high: 1, none: 0 });

    // 3. Clicking grades pill while already in grades mode toggles to 'lastEvent'
    const clickRes1 = lSandbox.clickGradesPill(st);
    assert.deepStrictEqual(plain(clickRes1), { indicatorMode: 'grades', gradeMetric: 'lastEvent' });

    // ENG-1 in lastEvent mode:
    //   1001 -> score 0, rounded 0, bucket 'low' (0-59), NOT 85
    //   1002 -> score null, rounded null ('—'), bucket 'none', NOT 78
    //   Header gradeCounts -> { low: 1, mid: 0, high: 0, none: 1 }
    const r1Last = lSandbox.resolveCardMembers('ENG-1', st, lById, lTrainees);
    const m1001 = r1Last.members.find(m => m.t.tz === '1001');
    const m1002 = r1Last.members.find(m => m.t.tz === '1002');
    assert.strictEqual(m1001.grade.metric, 'lastEvent');
    assert.strictEqual(m1001.grade.score, 0, 'score 0 must be preserved as 0');
    assert.strictEqual(m1001.grade.rounded, 0);
    assert.strictEqual(m1001.grade.bucket, 'low', 'score 0 maps to 0-59 (low)');
    assert.strictEqual(m1001.grade.eventName, 'מבחן מחצית');
    assert.strictEqual(m1001.grade.eventDateShort, '18.12');

    assert.strictEqual(m1002.grade.metric, 'lastEvent');
    assert.strictEqual(m1002.grade.score, null, 'student missing from latest event must have null score');
    assert.strictEqual(m1002.grade.rounded, null);
    assert.strictEqual(m1002.grade.bucket, 'none', 'student missing from latest event maps to none');
    assert.strictEqual(m1002.grade.eventName, 'מבחן מחצית');
    assert.strictEqual(m1002.grade.eventDateShort, '18.12');
    assert.deepStrictEqual(plain(r1Last.gradeCounts), { low: 1, mid: 0, high: 0, none: 1 });

    // ENG-2 in lastEvent mode:
    //   1003 -> 64 (mid), 1004 -> 91 (high) -> gradeCounts { low: 0, mid: 1, high: 1, none: 0 }
    const r2Last = lSandbox.resolveCardMembers('ENG-2', st, lById, lTrainees);
    assert.deepStrictEqual(plain(r2Last.gradeCounts), { low: 0, mid: 1, high: 1, none: 0 });

    // 4. Switching to traffic and clicking grades pill restores last chosen metric ('lastEvent')
    lSandbox.setIndicatorMode(st, 'traffic');
    assert.strictEqual(st.indicatorMode, 'traffic');
    assert.strictEqual(st.gradeMetric, 'lastEvent', 'last chosen gradeMetric preserved while in traffic');
    const clickBack = lSandbox.clickGradesPill(st);
    assert.deepStrictEqual(plain(clickBack), { indicatorMode: 'grades', gradeMetric: 'lastEvent' });

    // 5. Clicking grades pill again while active toggles back to 'avg'
    const clickToggle = lSandbox.clickGradesPill(st);
    assert.deepStrictEqual(plain(clickToggle), { indicatorMode: 'grades', gradeMetric: 'avg' });

    // 6. Firestore snapshot schema remains unchanged (no gradeMetric persisted)
    lSandbox.setGradeMetric(st, 'lastEvent');
    const snapDoc = lSandbox.buildSnapshot(st, 'שמירה ללא שינוי סכימה', null);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(snapDoc.snapshot, 'gradeMetric'), false, 'gradeMetric must remain local-only and not alter Firestore schema');
  }
})().then(() => {
  console.log('PASS: groupDesk Sandbox invariants, startNewDesk + dirty tracking, Firestore groupDesks cloud sync + fallback + silent migration, cinematic studio controller, in-DOM dialogs, zero Store/Tracking mutation');
}).catch(err => {
  console.error(err);
  process.exit(1);
});
