'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const Core = require('../js/docShareCore.js');
const Drive = require('../js/docShareDrive.js');

function loadSyncFakes() {
  const code = fs.readFileSync(path.join(__dirname, 'sync-fakes.js'), 'utf8');
  const ctx = {
    console,
    Date,
    Map,
    Set,
    Promise,
    JSON,
    Number,
    Array,
    Object,
    String,
    Boolean,
    Error,
    RegExp,
    structuredClone,
    DOMException
  };
  vm.createContext(ctx);
  vm.runInContext(code + '\nthis.FakeFirebaseStore = FakeFirebaseStore;', ctx);
  return ctx.FakeFirebaseStore;
}

test('extractFileId parses all Google Docs / Drive URL formats and rejects invalid input', () => {
  const sampleId = '1AbCdEfGhIjKlMnOpQrStUvWxYz_0123456789';

  assert.equal(
    Drive.extractFileId(`https://docs.google.com/document/d/${sampleId}/edit`),
    sampleId
  );
  assert.equal(
    Drive.extractFileId(`https://docs.google.com/document/d/${sampleId}/edit?usp=sharing`),
    sampleId
  );
  assert.equal(
    Drive.extractFileId(`https://docs.google.com/document/u/2/d/${sampleId}/view#heading=h.1`),
    sampleId
  );
  assert.equal(
    Drive.extractFileId(`https://drive.google.com/file/d/${sampleId}/view?usp=drive_link`),
    sampleId
  );
  assert.equal(
    Drive.extractFileId(`https://drive.google.com/open?id=${sampleId}`),
    sampleId
  );
  assert.equal(
    Drive.extractFileId(`  ${sampleId}  `),
    sampleId
  );

  // Invalid inputs
  assert.equal(Drive.extractFileId(''), '');
  assert.equal(Drive.extractFileId('   '), '');
  assert.equal(Drive.extractFileId(null), '');
  assert.equal(Drive.extractFileId(undefined), '');
  assert.equal(Drive.extractFileId('short'), '');
  assert.equal(Drive.extractFileId('https://example.com/not-a-doc'), '');
  assert.equal(Drive.extractFileId('https://docs.google.com/document/u/0/'), '');
  assert.equal(Drive.extractFileId('not a valid id with spaces 1234567890'), '');
});

test('buildRosterSyncPayload preserves existing PINs, generates non-trivial PINs for new students, maps via opaque dsKey, and updates classes/groups', () => {
  const trainees = new Map([
    ['111111111', { tz: '111111111', firstName: 'נועה', lastName: 'כהן', classKey: 'יא2', gradeKey: 'יא' }],
    ['222222222', { tz: '222222222', firstName: 'דניאל', lastName: 'לוי', classKey: 'י1', gradeKey: 'י' }]
  ]);
  const groups = new Map([
    ['g1', { groupId: 'g1', name: 'היסטוריה יא', inFile: true, members: new Set(['111111111']) }],
    ['g2', { groupId: 'g2', name: 'אנגלית 5 יחל', inFile: true, members: new Set(['111111111', '222222222']) }]
  ]);
  const existingRoster = {
    updatedAt: 1000,
    students: {
      '111111111': { firstName: 'נועה', lastName: 'כהן', cls: 'י2', grade: 'י', groups: ['קבוצה ישנה'], pin: '7391' }
    },
    groups: ['קבוצה ישנה']
  };

  // Feed trivial random outputs first (0000, 1234, 1212) then valid 5829
  const seq = [0.0, 0.1234, 0.1212, 0.5829];
  let idx = 0;
  const randomFn = () => seq[idx++ % seq.length];

  const { payload, pinsPayload, idMapPayload, stats } = Core.buildRosterSyncPayload({
    trainees,
    groups,
    existingRoster,
    now: 2000,
    randomFn
  });

  assert.equal(payload.schemaVersion, 2);
  assert.equal(payload.updatedAt, 2000);
  assert.equal(stats.totalStudents, 2);
  assert.equal(stats.preservedPins, 1);
  assert.equal(stats.generatedPins, 1);

  const key1 = idMapPayload.sidToKey['111111111'];
  const key2 = idMapPayload.sidToKey['222222222'];
  assert.match(key1, /^ds_[0-9a-f]{16}$/);
  assert.match(key2, /^ds_[0-9a-f]{16}$/);
  assert.notEqual(key1, key2);

  // Returning student keeps exact PIN, gets updated class, grade, and groups under opaque dsKey
  assert.equal(payload.students['111111111'], undefined);
  assert.equal(payload.students[key1].pin, '7391');
  assert.equal(payload.students[key1].cls, 'יא2');
  assert.equal(payload.students[key1].grade, 'יא');
  assert.deepEqual(payload.students[key1].groups, ['אנגלית 5 יחל', 'היסטוריה יא']);

  // New student gets valid non-trivial 4-digit PIN (skipped 0000, 1234, 1212)
  assert.equal(payload.students[key2].pin, '5829');
  assert.equal(Core.isTrivialPin(payload.students[key2].pin), false);
  assert.deepEqual(payload.students[key2].groups, ['אנגלית 5 יחל']);
  assert.deepEqual(payload.groups, ['אנגלית 5 יחל', 'היסטוריה יא']);

  // Append-only pinsPayload stores all PINs keyed ONLY by dsKey even when a student leaves and later returns
  assert.equal(pinsPayload.pins['111111111'], undefined);
  assert.equal(pinsPayload.pins[key1], '7391');
  assert.equal(pinsPayload.pins[key2], '5829');

  // Next sync: student 111111111 leaves school
  const afterLeave = Core.buildRosterSyncPayload({
    trainees: new Map([['222222222', { tz: '222222222', firstName: 'דניאל', lastName: 'לוי', classKey: 'י1', gradeKey: 'י' }]]),
    groups,
    existingRoster: payload,
    existingPins: pinsPayload,
    existingIdMap: idMapPayload,
    now: 3000
  });
  assert.equal(afterLeave.payload.students[key1], undefined);
  assert.equal(afterLeave.pinsPayload.pins[key1], '7391'); // still retained in append-only registry
  assert.equal(afterLeave.idMapPayload.sidToKey['111111111'], key1);

  // Later sync: student 111111111 returns to school -> gets original dsKey and PIN back
  const afterReturn = Core.buildRosterSyncPayload({
    trainees,
    groups,
    existingRoster: afterLeave.payload,
    existingPins: afterLeave.pinsPayload,
    existingIdMap: afterLeave.idMapPayload,
    now: 4000
  });
  assert.equal(afterReturn.idMapPayload.sidToKey['111111111'], key1);
  assert.equal(afterReturn.payload.students[key1].pin, '7391');
  assert.equal(afterReturn.stats.preservedPins, 2);
  assert.equal(afterReturn.stats.generatedPins, 0);
});

test('formatClassLabel returns animal nickname when present and falls back to raw class key', () => {
  const nicknames = { 'יא2': 'שועל', 'י1': 'נשר (י\')', 'יב1': 'יב1' };
  assert.equal(Core.formatClassLabel('יא2', nicknames), 'שועל');
  assert.equal(Core.formatClassLabel('י1', nicknames), 'נשר (י\')');
  assert.equal(Core.formatClassLabel('יב1', nicknames), 'יב1');
  assert.equal(Core.formatClassLabel('יא5', nicknames), 'יא5');
  assert.equal(Core.formatClassLabel('יא2', null), 'יא2');
  assert.equal(Core.formatClassLabel('', nicknames), '');
  assert.equal(Core.formatClassLabel(null, nicknames), '');
});

test('buildRosterSyncPayload includes active classNicknames while keeping students[dsKey].cls canonical', () => {
  const trainees = new Map([
    ['111', { tz: '111', firstName: 'אור', lastName: 'טל', classKey: 'יא2', gradeKey: 'יא' }],
    ['222', { tz: '222', firstName: 'תמר', lastName: 'בר', classKey: 'י1', gradeKey: 'י' }]
  ]);
  const { payload, idMapPayload } = Core.buildRosterSyncPayload({
    trainees,
    groups: [],
    classNicknames: { 'יא2': 'שועל', 'י1': 'נשר', 'יב9': 'אריה' },
    now: 5000
  });
  assert.equal(payload.students[idMapPayload.sidToKey['111']].cls, 'יא2');
  assert.equal(payload.students[idMapPayload.sidToKey['222']].cls, 'י1');
  assert.deepEqual(payload.classNicknames, { 'יא2': 'שועל', 'י1': 'נשר' });
});

test('isTrivialPin rejects identical digits, straight sequences, and repeated pairs', () => {
  for (const bad of ['0000', '1111', '9999', '1234', '4321', '0123', '9876', '1212', '0101', 'abc1', '123']) {
    assert.equal(Core.isTrivialPin(bad), true, `Expected ${bad} to be trivial`);
  }
  for (const good of ['4829', '0731', '9042', '5183']) {
    assert.equal(Core.isTrivialPin(good), false, `Expected ${good} to be valid`);
  }
});

test('runBatched enforces concurrency limit, retries on 429 with backoff, and isolates single-item failure', async () => {
  const items = [1, 2, 3, 4, 5, 6, 7, 8];
  let inFlight = 0;
  let maxInFlight = 0;
  const attempts = new Map();
  const sleepDelays = [];
  const progressEvents = [];

  const result = await Drive.runBatched(
    items,
    async item => {
      inFlight++;
      if (inFlight > maxInFlight) maxInFlight = inFlight;
      const count = (attempts.get(item) || 0) + 1;
      attempts.set(item, count);

      await new Promise(r => setTimeout(r, 5));
      inFlight--;

      // Item 3 hits HTTP 429 twice, then succeeds
      if (item === 3 && count <= 2) {
        const err = new Error('Rate limit exceeded');
        err.status = 429;
        throw err;
      }
      // Item 5 fails permanently with HTTP 403
      if (item === 5) {
        const err = new Error('Forbidden');
        err.status = 403;
        throw err;
      }
      return item * 10;
    },
    {
      concurrency: 3,
      maxRetries: 3,
      baseDelayMs: 50,
      sleepImpl: async ms => { sleepDelays.push(ms); },
      onProgress: p => progressEvents.push(p)
    }
  );

  assert.ok(maxInFlight <= 3, `maxInFlight=${maxInFlight} exceeded concurrency=3`);
  assert.equal(result.total, 8);
  assert.equal(result.succeeded.length, 7);
  assert.equal(result.failed.length, 1);
  assert.equal(result.failed[0].item, 5);
  assert.equal(result.failed[0].error.status, 403);
  assert.equal(attempts.get(3), 3);
  assert.deepEqual(sleepDelays, [50, 100]);
  assert.equal(progressEvents.length, 8);
  assert.equal(progressEvents[progressEvents.length - 1].completed, 8);
});

test('firestore.rules enforces DocShare access matrix (anonymous, org teacher, gmail, allowed)', async () => {
  // 1. Structural check on firestore.rules file itself
  const rulesText = fs.readFileSync(path.join(__dirname, '..', 'firestore.rules'), 'utf8');
  assert.match(rulesText, /function\s+isOrgTeacher\s*\(\)/);
  assert.match(rulesText, /@edu-haifa\\\\\.org\\\\\.il\$/);
  assert.match(rulesText, /match\s+\/docShareMeta\/config\b/);
  assert.match(rulesText, /match\s+\/docShareMeta\/roster\b/);
  assert.match(rulesText, /match\s+\/docShareMeta\/pins\b/);
  assert.match(rulesText, /match\s+\/docShareMeta\/idMap\b/);
  assert.match(rulesText, /match\s+\/docShareAssignments\/\{id\}/);

  // 2. Behavioral verification via FakeFirebaseStore
  const FakeFirebaseStore = loadSyncFakes();
  const store = new FakeFirebaseStore();

  // Seed data as admin (allowed)
  const adminAdapter = store.adapter('admin@example.test');
  await adminAdapter.db.collection('docShareMeta').doc('config').set({
    sharedDriveId: '0ADriveId',
    oauthClientId: '123.apps.googleusercontent.com'
  });
  await adminAdapter.db.collection('accommodationsPortal').doc('index').set({
    updatedAt: 12345,
    students: [{ id: 'ac_0123456789abcdef', name: 'אורי שחר', grade: 'י', homeroom: 'י1', homeroomLabel: 'שועל', groupIds: [], accommodations: [] }],
    groups: []
  });
  await adminAdapter.db.collection('docShareMeta').doc('roster').set({
    updatedAt: 12345,
    students: { '100': { firstName: 'אורי', lastName: 'שחר', cls: 'י1', grade: 'י', groups: [], pin: '4829' } },
    groups: []
  });
  await adminAdapter.db.collection('docShareMeta').doc('pins').set({
    updatedAt: 12345,
    pins: { 'ds_aaaaaaaaaaaaaaaa': '4829', 'ds_bbbbbbbbbbbbbbbb': '6150' }
  });
  await adminAdapter.db.collection('docShareMeta').doc('idMap').set({
    updatedAt: 12345,
    sidToKey: { '301234567': 'ds_aaaaaaaaaaaaaaaa', '309876543': 'ds_bbbbbbbbbbbbbbbb' }
  });
  const allowedTeacher = store.adapter('teacher@example.test');
  const allowedIdMapSnap = await allowedTeacher.db.collection('docShareMeta').doc('idMap').get();
  assert.equal(allowedIdMapSnap.exists, true);
  assert.equal(allowedIdMapSnap.data().sidToKey['301234567'], 'ds_aaaaaaaaaaaaaaaa');
  await allowedTeacher.db.collection('docShareMeta').doc('idMap').set({
    updatedAt: 12346,
    sidToKey: { '301234567': 'ds_aaaaaaaaaaaaaaaa', '309876543': 'ds_bbbbbbbbbbbbbbbb' }
  });
  await adminAdapter.db.collection('snapshots').doc('meta').set({ rev: 1 });

  // Anonymous student user
  const anonAdapter = store.adapter('');
  anonAdapter.auth.currentUser = { uid: 'anon-1', email: null, emailVerified: false };

  const rosterSnap = await anonAdapter.db.collection('docShareMeta').doc('roster').get();
  assert.equal(rosterSnap.exists, true);
  assert.equal(rosterSnap.data().students['100'].pin, '4829');

  await assert.rejects(
    () => anonAdapter.db.collection('docShareMeta').doc('pins').get(),
    { code: 'permission-denied' }
  );
  await assert.rejects(
    () => anonAdapter.db.collection('docShareMeta').doc('config').get(),
    { code: 'permission-denied' }
  );
  await assert.rejects(
    () => anonAdapter.db.collection('accommodationsPortal').doc('index').get(),
    { code: 'permission-denied' }
  );
  await assert.rejects(
    () => anonAdapter.db.collection('docShareMeta').doc('idMap').get(),
    { code: 'permission-denied' }
  );
  await assert.rejects(
    () => anonAdapter.db.collection('docShareMeta').doc('idMap').set({ sidToKey: {} }),
    { code: 'permission-denied' }
  );

  await assert.rejects(
    () => anonAdapter.db.collection('docShareMeta').doc('roster').set({ hacked: true }),
    { code: 'permission-denied' }
  );
  await assert.rejects(
    () => anonAdapter.db.collection('docShareAssignments').doc('a1').set({ title: 'hack' }),
    { code: 'permission-denied' }
  );
  await assert.rejects(
    () => anonAdapter.db.collection('snapshots').doc('meta').get(),
    { code: 'permission-denied' }
  );

  // Org teacher (@edu-haifa.org.il) NOT in allowedUsers
  const orgTeacher = store.adapter('dana@edu-haifa.org.il');
  const aRef = orgTeacher.db.collection('docShareAssignments').doc('assign-1');
  await aRef.set({
    title: 'דף עבודה 1',
    subject: 'היסטוריה',
    teacherEmail: 'dana@edu-haifa.org.il',
    status: 'open',
    visible: true,
    copies: {}
  });
  await aRef.update({ status: 'locked' });
  const aSnap = await aRef.get();
  assert.equal(aSnap.data().status, 'locked');

  // Org teacher CAN read docShareMeta/pins, docShareMeta/config, and accommodationsPortal/index
  const orgPinsSnap = await orgTeacher.db.collection('docShareMeta').doc('pins').get();
  assert.equal(orgPinsSnap.exists, true);
  assert.equal(orgPinsSnap.data().pins['ds_aaaaaaaaaaaaaaaa'], '4829');
  const orgConfigSnap = await orgTeacher.db.collection('docShareMeta').doc('config').get();
  assert.equal(orgConfigSnap.exists, true);
  const orgAccomSnap = await orgTeacher.db.collection('accommodationsPortal').doc('index').get();
  assert.equal(orgAccomSnap.exists, true);
  await assert.rejects(
    () => orgTeacher.db.collection('docShareMeta').doc('idMap').get(),
    { code: 'permission-denied' }
  );
  await assert.rejects(
    () => orgTeacher.db.collection('docShareMeta').doc('idMap').set({ sidToKey: {} }),
    { code: 'permission-denied' }
  );
  await assert.rejects(
    () => orgTeacher.db.collection('docShareMeta').doc('pins').set({ pins: {} }),
    { code: 'permission-denied' }
  );
  await assert.rejects(
    () => orgTeacher.db.collection('docShareMeta').doc('roster').set({ updatedAt: 999 }),
    { code: 'permission-denied' }
  );
  await assert.rejects(
    () => orgTeacher.db.collection('docShareMeta').doc('config').set({ sharedDriveId: 'x' }),
    { code: 'permission-denied' }
  );
  await assert.rejects(
    () => orgTeacher.db.collection('snapshots').doc('meta').get(),
    { code: 'permission-denied' }
  );

  // Another org teacher cannot delete Dana's assignment, but Dana can
  const otherOrgTeacher = store.adapter('yossi@edu-haifa.org.il');
  await assert.rejects(() => otherOrgTeacher.db.collection('docShareAssignments').doc('assign-1').delete(), {
    code: 'permission-denied'
  });
  await aRef.delete();

  // Regular @gmail.com user is blocked from reading pins/config/accommodationsPortal/idMap and writing everywhere
  const gmailUser = store.adapter('someone@gmail.com');
  await assert.rejects(
    () => gmailUser.db.collection('docShareMeta').doc('pins').get(),
    { code: 'permission-denied' }
  );
  await assert.rejects(
    () => gmailUser.db.collection('docShareMeta').doc('config').get(),
    { code: 'permission-denied' }
  );
  await assert.rejects(
    () => gmailUser.db.collection('accommodationsPortal').doc('index').get(),
    { code: 'permission-denied' }
  );
  await assert.rejects(
    () => gmailUser.db.collection('docShareMeta').doc('idMap').get(),
    { code: 'permission-denied' }
  );
  await assert.rejects(
    () => gmailUser.db.collection('docShareMeta').doc('idMap').set({ sidToKey: {} }),
    { code: 'permission-denied' }
  );
  await assert.rejects(
    () => gmailUser.db.collection('docShareAssignments').doc('assign-2').set({ title: 'nope' }),
    { code: 'permission-denied' }
  );
  await assert.rejects(
    () => gmailUser.db.collection('docShareMeta').doc('roster').set({ nope: true }),
    { code: 'permission-denied' }
  );
  await assert.rejects(
    () => gmailUser.db.collection('snapshots').doc('meta').set({ nope: true }),
    { code: 'permission-denied' }
  );
});

test('evaluateDocShareAutoSync enforces auth, non-empty roster, >30% Anti-Wipe guard, and real-change fingerprint', () => {
  const mkStudents = n => {
    const out = {};
    for (let i = 1; i <= n; i++) {
      out[String(1000 + i)] = { firstName: `תלמיד${i}`, lastName: 'בדיקה', cls: 'י1', grade: 'י', groups: ['אנגלית'], pin: '4829' };
    }
    return out;
  };
  const existingRoster = {
    updatedAt: 1000,
    students: mkStudents(100),
    groups: ['אנגלית'],
    classNicknames: { 'י1': 'שועל' }
  };

  // Unauthorized -> skip
  assert.equal(
    Core.evaluateDocShareAutoSync({ authorized: false, studentCount: 100, existingRoster, nextPayload: existingRoster }).action,
    'skip'
  );

  // Empty roster -> skip
  const emptyRes = Core.evaluateDocShareAutoSync({ authorized: true, studentCount: 0, existingRoster, nextPayload: { students: {}, groups: [] } });
  assert.equal(emptyRes.action, 'skip');
  assert.equal(emptyRes.reason, 'empty_roster');

  // Drop > 30% (100 -> 60 = 40% drop) -> anti_wipe
  const wipeRes = Core.evaluateDocShareAutoSync({
    authorized: true,
    studentCount: 60,
    existingRoster,
    nextPayload: { updatedAt: 2000, students: mkStudents(60), groups: ['אנגלית'], classNicknames: { 'י1': 'שועל' } }
  });
  assert.equal(wipeRes.action, 'anti_wipe');
  assert.equal(wipeRes.reason, 'anti_wipe_drop');
  assert.equal(wipeRes.existingCount, 100);
  assert.equal(wipeRes.nextCount, 60);

  // Identical roster with different updatedAt -> skip (unchanged fingerprint)
  const sameRes = Core.evaluateDocShareAutoSync({
    authorized: true,
    studentCount: 100,
    existingRoster,
    nextPayload: { updatedAt: 999999, students: mkStudents(100), groups: ['אנגלית'], classNicknames: { 'י1': 'שועל' } }
  });
  assert.equal(sameRes.action, 'skip');
  assert.equal(sameRes.reason, 'unchanged');

  // Real change (e.g. classNickname updated or small legitimate drop <= 30%) -> sync
  const nickChangedRes = Core.evaluateDocShareAutoSync({
    authorized: true,
    studentCount: 100,
    existingRoster,
    nextPayload: { updatedAt: 3000, students: mkStudents(100), groups: ['אנגלית'], classNicknames: { 'י1': 'נשר' } }
  });
  assert.equal(nickChangedRes.action, 'sync');
  assert.equal(nickChangedRes.reason, 'changed');

  const smallDropRes = Core.evaluateDocShareAutoSync({
    authorized: true,
    studentCount: 80,
    existingRoster,
    nextPayload: { updatedAt: 4000, students: mkStudents(80), groups: ['אנגלית'], classNicknames: { 'י1': 'שועל' } }
  });
  assert.equal(smallDropRes.action, 'sync');
});

test('evaluateAccommodationsAutoSync enforces overwrite guards and blocks resetForNewYear', () => {
  const populated = { configured: true, rows: [{ id: '111', type: 'תוספת זמן' }] };

  assert.deepEqual(
    Core.evaluateAccommodationsAutoSync({ authorized: true, isReset: true, studentCount: 50, accommodationsState: populated }),
    { shouldSync: false, reason: 'new_year_reset' }
  );
  assert.deepEqual(
    Core.evaluateAccommodationsAutoSync({ authorized: false, isReset: false, studentCount: 50, accommodationsState: populated }),
    { shouldSync: false, reason: 'unauthorized' }
  );
  assert.deepEqual(
    Core.evaluateAccommodationsAutoSync({ authorized: true, isReset: false, studentCount: 0, accommodationsState: populated }),
    { shouldSync: false, reason: 'empty_roster' }
  );
  assert.deepEqual(
    Core.evaluateAccommodationsAutoSync({ authorized: true, isReset: false, studentCount: 50, accommodationsState: { configured: false, rows: [{ id: '1' }] } }),
    { shouldSync: false, reason: 'accommodations_not_configured' }
  );
  assert.deepEqual(
    Core.evaluateAccommodationsAutoSync({ authorized: true, isReset: false, studentCount: 50, accommodationsState: { configured: true, rows: [] } }),
    { shouldSync: false, reason: 'accommodations_empty' }
  );
  assert.deepEqual(
    Core.evaluateAccommodationsAutoSync({ authorized: true, isReset: false, studentCount: 50, accommodationsState: populated }),
    { shouldSync: true, reason: 'ok' }
  );

  // Confirm resetForNewYear path in rulesView.js never triggers post-import auto-sync
  const rulesViewSrc = fs.readFileSync(path.join(__dirname, '..', 'js', 'views', 'rulesView.js'), 'utf8');
  const newYearBlock = rulesViewSrc.slice(rulesViewSrc.indexOf('async newYearConfirm()'), rulesViewSrc.indexOf('calibAdd()'));
  assert.ok(!newYearBlock.includes('schedulePostImportSync'), 'newYearConfirm must not trigger schedulePostImportSync');
  assert.ok(!newYearBlock.includes('runAutoSync'), 'newYearConfirm must not trigger DocShare runAutoSync');
  assert.ok(!newYearBlock.includes('refreshAccommodationsPortal'), 'newYearConfirm must not trigger refreshAccommodationsPortal');
});

test('DocShare internal panel omits routine manual refresh button and keeps Anti-Wipe confirmation & print PINs', () => {
  const adminSrc = fs.readFileSync(path.join(__dirname, '..', 'js', 'docShareAdmin.js'), 'utf8');
  assert.ok(!adminSrc.includes('רענון ידני'), 'Routine manual refresh button must be removed');
  assert.ok(adminSrc.includes('רשימת קודים להדפסה'), 'Primary print PINs button must be present');
  assert.ok(adminSrc.includes('אשר ועדכן ידנית'), 'Anti-Wipe manual confirmation button must be preserved');
});

test('formatGroupLabelWithAnimals lists every participating animal class, strips Mashov range and [ID], and handles missing nicknames', () => {
  const grpName = 'אזרחות י1-יב4 רמי בר [2521]';
  const students = {
    '1': { cls: 'יב4', groups: [grpName] },
    '2': { cls: 'י1', groups: [grpName] },
    '3': { cls: 'יא2', groups: [grpName] },
    '4': { cls: 'י3', groups: [grpName] },
    '5': { cls: 'י2', groups: ['קבוצה אחרת'] }
  };
  const nicknames = {
    'י1': 'י 1 (שועל)',
    'י3': 'י 3 (אריה)',
    'יא2': 'יא 2 (נשר)',
    'יב4': 'יב 4 (צבי)'
  };

  const label = Core.formatGroupLabelWithAnimals(grpName, students, nicknames);
  assert.equal(label, 'אזרחות · י 1 (שועל), י 3 (אריה), יא 2 (נשר), יב 4 (צבי) · רמי בר');
  assert.ok(!label.includes('[2521]'), 'Bracketed Mashov ID must be stripped');
  assert.ok(!label.includes('י1-יב4'), 'Mashov class range must be stripped');

  // Without nicknames: falls back to sorted raw participating homeroom classes
  const noNickLabel = Core.formatGroupLabelWithAnimals('היסטוריה ט\' ט1-יב4 דנה לוי [6]', {
    '10': { cls: 'י3', groups: ['היסטוריה ט\' ט1-יב4 דנה לוי [6]'] },
    '11': { cls: 'י1', groups: ['היסטוריה ט\' ט1-יב4 דנה לוי [6]'] }
  }, {});
  assert.equal(noNickLabel, 'היסטוריה · י1, י3 · דנה לוי');

  // Group with no matching students falls back cleanly without [ID]
  assert.equal(Core.formatGroupLabelWithAnimals('סדנת כתיבה [12]', {}, {}), 'סדנת כתיבה');
});

test('trashFolder sends PATCH trashed:true with supportsAllDrives, handles 404 as alreadyGone, and throws friendly error on 403', async () => {
  const calls = [];
  const okFetch = async (url, opts) => {
    calls.push({ url, method: opts.method, body: JSON.parse(opts.body) });
    return { ok: true, status: 200, json: async () => ({ id: 'fld-1', trashed: true }) };
  };
  const okRes = await Drive.trashFolder('tok-1', 'fld-1', { fetchImpl: okFetch });
  assert.deepEqual(okRes, { trashed: true, alreadyGone: false });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'PATCH');
  assert.ok(calls[0].url.includes('/files/fld-1?supportsAllDrives=true'));
  assert.deepEqual(calls[0].body, { trashed: true });

  // 404 -> alreadyGone: true (allows Firestore cleanup)
  const notFoundFetch = async () => ({ ok: false, status: 404, statusText: 'Not Found', json: async () => ({ error: { message: 'File not found' } }) });
  const goneRes = await Drive.trashFolder('tok-1', 'fld-missing', { fetchImpl: notFoundFetch });
  assert.deepEqual(goneRes, { trashed: false, alreadyGone: true });

  // 403 -> throws explicit Hebrew error with status 403
  const forbiddenFetch = async () => ({ ok: false, status: 403, statusText: 'Forbidden', json: async () => ({ error: { message: 'Insufficient permissions' } }) });
  await assert.rejects(
    () => Drive.trashFolder('tok-1', 'fld-locked', { fetchImpl: forbiddenFetch }),
    err => err.status === 403 && /אין לך הרשאה/.test(err.message)
  );
});

test('filterGroupOptions supports order-independent multi-token search by subject, teacher, animal name, empty query, and no matches', () => {
  const options = [
    {
      value: 'אזרחות י1-י3 רמי בר [9]',
      label: 'אזרחות · י 1 (שועל), י 2 (נשר), י 3 (אריה) · רמי בר',
      searchText: 'אזרחות · י 1 (שועל), י 2 (נשר), י 3 (אריה) · רמי בר אזרחות י1-י3 רמי בר [9]'
    },
    {
      value: 'היסטוריה יא1-יא2 דנה לוי [12]',
      label: 'היסטוריה · יא 1 (צבי), יא 2 (דולפין) · דנה לוי',
      searchText: 'היסטוריה · יא 1 (צבי), יא 2 (דולפין) · דנה לוי היסטוריה יא1-יא2 דנה לוי [12]'
    },
    {
      value: 'אנגלית 5 יח"ל יב1 שרה כהן [30]',
      label: 'אנגלית 5 יח"ל · יב 1 (ינשוף) · שרה כהן',
      searchText: 'אנגלית 5 יח"ל · יב 1 (ינשוף) · שרה כהן אנגלית 5 יח"ל יב1 שרה כהן [30]'
    }
  ];

  // Empty query -> returns all options sorted
  assert.equal(Core.filterGroupOptions(options, '').length, 3);
  assert.equal(Core.filterGroupOptions(options, '   ').length, 3);

  // Order-independent multi-word search (teacher + subject)
  const byTeacherSubject = Core.filterGroupOptions(options, 'רמי אזרחות');
  assert.equal(byTeacherSubject.length, 1);
  assert.equal(byTeacherSubject[0].value, 'אזרחות י1-י3 רמי בר [9]');

  // Search by animal name + subject
  const byAnimal = Core.filterGroupOptions(options, 'דולפין היסטוריה');
  assert.equal(byAnimal.length, 1);
  assert.equal(byAnimal[0].value, 'היסטוריה יא1-יא2 דנה לוי [12]');

  // Forgiving Hebrew quotes (יחל matches יח"ל)
  const byQuotes = Core.filterGroupOptions(options, 'יחל ינשוף');
  assert.equal(byQuotes.length, 1);
  assert.equal(byQuotes[0].value, 'אנגלית 5 יח"ל יב1 שרה כהן [30]');

  // Search by teacher name only
  const byTeacher = Core.filterGroupOptions(options, 'דנה');
  assert.equal(byTeacher.length, 1);
  assert.equal(byTeacher[0].value, 'היסטוריה יא1-יא2 דנה לוי [12]');

  // No matches
  assert.deepEqual(Core.filterGroupOptions(options, 'פיזיקה קוונטית'), []);
});

test('Performance at scale: buildDocShareIndexes (1000 students, 700 groups) < 50ms and filterGroupOptions < 5ms', () => {
  const subjects = ['מתמטיקה', 'אנגלית', 'אזרחות', 'היסטוריה', 'עברית', 'ספרות', 'תנ"ך', 'פיזיקה', 'ביולוגיה', 'כימיה', 'מדעי המחשב', 'גאוגרפיה', 'ספורט', 'חינוך'];
  const teachers = ['רמי בר', 'דנה לוי', 'שרה כהן', 'יוסי מזרחי', 'נועה שחר', 'אבי גולן', 'מיכל כץ', 'עומר אברהם'];
  const animals = ['שועל', 'נשר', 'אריה', 'צבי', 'דולפין', 'ינשוף', 'זאב', 'נמר', 'פנתר', 'אייל', 'בז', 'דרור'];
  const grades = ['ז', 'ח', 'ט', 'י', 'יא', 'יב'];

  const classes = [];
  const classNicknames = {};
  for (const g of grades) {
    for (let n = 1; n <= 6; n++) {
      const cls = `${g}${n}`;
      classes.push(cls);
      classNicknames[cls] = `${g} ${n} (${animals[(classes.length - 1) % animals.length]})`;
    }
  }

  const groups = [];
  for (let i = 0; i < 700; i++) {
    const subj = subjects[i % subjects.length];
    const teacher = teachers[i % teachers.length];
    const c1 = classes[i % classes.length];
    const c2 = classes[(i + 2) % classes.length];
    groups.push(`${subj} ${c1}-${c2} ${teacher} [${1000 + i}]`);
  }

  const students = {};
  for (let i = 0; i < 1000; i++) {
    const sid = String(300000000 + i);
    const cls = classes[i % classes.length];
    const studentGroups = [
      groups[i % 700],
      groups[(i * 3 + 7) % 700],
      groups[(i * 7 + 13) % 700],
      groups[(i * 11 + 29) % 700],
      groups[(i * 17 + 41) % 700],
      groups[(i * 23 + 53) % 700]
    ];
    students[sid] = {
      firstName: `חניך${i}`,
      lastName: `משפחה${i % 80}`,
      cls,
      grade: cls.replace(/\d+$/, ''),
      groups: studentGroups,
      pin: String(1000 + (i % 8999))
    };
  }

  const roster = { updatedAt: Date.now(), students, groups, classNicknames };

  // Warm up V8 JIT on a 1-student fixture so cold-compile jitter does not skew the 1000-student benchmark
  Core.buildDocShareIndexes({
    students: { ds_0000000000000001: { firstName: 'א', lastName: 'ב', cls: 'י1', groups: ['אזרחות י1 רמי בר [1]'], pin: '4829' } },
    groups: ['אזרחות י1 רמי בר [1]'],
    classNicknames: { 'י1': 'י 1 (שועל)' }
  });

  const t0 = performance.now();
  const indexes = Core.buildDocShareIndexes(roster);
  const indexMs = performance.now() - t0;

  assert.equal(indexes.allStudents.length, 1000);
  assert.equal(indexes.groupOptions.length, 700);
  assert.equal(indexes.pinSearchItems.length, 1000);

  const q0 = performance.now();
  const res1 = Core.filterGroupOptions(indexes.groupOptions, 'רמי אזרחות');
  const filterMs1 = performance.now() - q0;

  const q1 = performance.now();
  const res2 = Core.filterGroupOptions(indexes.groupOptions, 'דולפין מתמטיקה');
  const filterMs2 = performance.now() - q1;

  console.log(`[DocShare Perf] buildDocShareIndexes(1000 students, 700 groups): ${indexMs.toFixed(2)}ms | filterGroupOptions: ${filterMs1.toFixed(2)}ms, ${filterMs2.toFixed(2)}ms`);

  assert.ok(res1.length > 0, 'Expected matches for רמי אזרחות');
  assert.ok(res2.length > 0, 'Expected matches for דולפין מתמטיקה');
  assert.ok(indexMs < 50, `buildDocShareIndexes took ${indexMs.toFixed(2)}ms (target < 50ms)`);
  assert.ok(filterMs1 < 5, `filterGroupOptions query 1 took ${filterMs1.toFixed(2)}ms (target < 5ms)`);
  assert.ok(filterMs2 < 5, `filterGroupOptions query 2 took ${filterMs2.toFixed(2)}ms (target < 5ms)`);

  // Verify prefix ranking: group starting with query ranks ahead of mid-string match
  const ranked = Core.filterGroupOptions([
    { value: 'g1', label: 'סדנת פיזיקה מתקדמת', labelNorm: 'סדנת פיזיקה מתקדמת', searchNorm: 'סדנת פיזיקה מתקדמת' },
    { value: 'g2', label: 'פיזיקה · י 1 (שועל)', labelNorm: 'פיזיקה י 1 שועל', searchNorm: 'פיזיקה י 1 שועל' }
  ], 'פיזיקה');
  assert.equal(ranked[0].value, 'g2');
});

test('runBatched uses continuous Sliding Worker Pool (slow item does not stall others) and retries 403 rateLimitExceeded', async () => {
  const finishOrder = [];
  let inFlight = 0;
  let maxInFlight = 0;
  let item4Attempts = 0;

  const res = await Drive.runBatched(
    [0, 1, 2, 3, 4, 5],
    async item => {
      inFlight++;
      if (inFlight > maxInFlight) maxInFlight = inFlight;

      if (item === 4 && item4Attempts === 0) {
        item4Attempts++;
        inFlight--;
        const err = new Error('User Rate Limit Exceeded');
        err.status = 403;
        err.data = { error: { errors: [{ reason: 'userRateLimitExceeded' }] } };
        throw err;
      }

      const delay = item === 0 ? 75 : 8;
      await new Promise(r => setTimeout(r, delay));
      inFlight--;
      finishOrder.push(item);
      return item;
    },
    { concurrency: 3, baseDelayMs: 10, sleepImpl: async () => {} }
  );

  assert.equal(res.succeeded.length, 6);
  assert.equal(res.failed.length, 0);
  assert.ok(maxInFlight <= 3, `maxInFlight=${maxInFlight} exceeded 3`);
  // Items 3, 4, 5 must finish BEFORE slow item 0 finishes (proving continuous sliding pool)
  const idx0 = finishOrder.indexOf(0);
  assert.ok(finishOrder.indexOf(3) < idx0, `Item 3 should finish before slow item 0 (${finishOrder})`);
  assert.ok(finishOrder.indexOf(4) < idx0, `Item 4 should finish before slow item 0 (${finishOrder})`);
  assert.ok(finishOrder.indexOf(5) < idx0, `Item 5 should finish before slow item 0 (${finishOrder})`);
});

test('Drive API requests include minimal fields parameters alongside supportsAllDrives=true', async () => {
  const urls = [];
  const fakeFetch = async (url, opts) => {
    urls.push({ method: opts.method || 'GET', url });
    if (url.includes('corpora=drive')) return { ok: true, status: 200, json: async () => ({ files: [] }) };
    if (url.includes('/copy?')) return { ok: true, status: 200, json: async () => ({ id: 'doc-new', webViewLink: 'https://docs.google.com/document/d/doc-new/edit' }) };
    if (url.includes('/permissions')) return { ok: true, status: 200, json: async () => ({ id: 'perm-1' }) };
    return { ok: true, status: 200, json: async () => ({ id: 'fld-new' }) };
  };

  await Drive.ensureFolderPath('tok', 'drive-1', ['היסטוריה'], { fetchImpl: fakeFetch });
  await Drive.copyAndShareForStudent('tok', '1AbCdEfGhIjKlMnOpQrSt', 'fld-new', 'תלמיד - מטלה', { fetchImpl: fakeFetch });
  await Drive.setAssignmentLock('tok', [{ sid: '1', docId: 'doc-new', permissionId: 'perm-1' }], true, { fetchImpl: fakeFetch });

  assert.ok(urls.some(u => u.method === 'GET' && u.url.includes('supportsAllDrives=true') && u.url.includes('fields=files(id)')), 'Folder search must request fields=files(id)');
  assert.ok(urls.some(u => u.method === 'POST' && u.url.endsWith('/files?supportsAllDrives=true&fields=id')), 'Folder create must request fields=id');
  assert.ok(urls.some(u => u.method === 'POST' && u.url.includes('/copy?supportsAllDrives=true&fields=id,webViewLink')), 'files.copy must request fields=id,webViewLink');
  assert.ok(urls.some(u => u.method === 'POST' && u.url.includes('/permissions?supportsAllDrives=true&fields=id')), 'permissions.create must request fields=id');
  assert.ok(urls.some(u => u.method === 'PATCH' && u.url.includes('/permissions/perm-1?supportsAllDrives=true&fields=id')), 'permissions.update must request fields=id');
});

test('buildRosterSyncPayload prevents PIN collisions for same-name / same-class students and studentTeacherLabel disambiguates duplicates via opaque dsKey without exposing ID digits', () => {
  const trainees = new Map([
    ['100000123', { tz: '100000123', firstName: 'נועה', lastName: 'כהן', classKey: 'י1', gradeKey: 'י' }],
    ['200000456', { tz: '200000456', firstName: 'נועה', lastName: 'כהן', classKey: 'י1', gradeKey: 'י' }],
    ['300000789', { tz: '300000789', firstName: 'דניאל', lastName: 'לוי', classKey: 'י1', gradeKey: 'י' }]
  ]);

  // Force randomFn to return the exact same PIN (5829) twice, then 7391, then 8412
  const seq = [0.5829, 0.5829, 0.7391, 0.5829, 0.8412];
  let idx = 0;
  const { payload, idMapPayload } = Core.buildRosterSyncPayload({
    trainees,
    groups: [],
    now: 9000,
    randomFn: () => seq[idx++ % seq.length]
  });

  const k1 = idMapPayload.sidToKey['100000123'];
  const k2 = idMapPayload.sidToKey['200000456'];
  const k3 = idMapPayload.sidToKey['300000789'];
  const pin1 = payload.students[k1].pin;
  const pin2 = payload.students[k2].pin;
  const pin3 = payload.students[k3].pin;
  assert.equal(pin1, '5829');
  assert.equal(pin2, '7391');
  assert.equal(pin3, '8412');
  assert.notEqual(pin1, pin2, 'Two students with the same name must never get the same PIN');
  assert.notEqual(pin1, pin3, 'Two students in the same class must never get the same PIN');

  // Teacher label appends opaque dsKey suffix ONLY for duplicate full names (never ID digits)
  const indexes = Core.buildDocShareIndexes(payload);
  const noa1 = indexes.pinSearchItems.find(s => s.dsKey === k1);
  const noa2 = indexes.pinSearchItems.find(s => s.dsKey === k2);
  const daniel = indexes.pinSearchItems.find(s => s.dsKey === k3);
  assert.equal(noa1.displayName, `נועה כהן (${k1.slice(-4).toUpperCase()})`);
  assert.equal(noa2.displayName, `נועה כהן (${k2.slice(-4).toUpperCase()})`);
  assert.notEqual(noa1.displayName, noa2.displayName);
  assert.ok(!noa1.displayName.includes('123'), 'Must never expose sid digits');
  assert.ok(!noa2.displayName.includes('456'), 'Must never expose sid digits');
  assert.equal(daniel.displayName, 'דניאל לוי');
});

test('Zero-ID Invariant: roster, pins, and migrated assignment copies NEVER contain any student ID number (sid)', () => {
  const sids = ['312345678', '209876543', '324567891', '039112233'];
  const trainees = new Map([
    [sids[0], { tz: sids[0], firstName: 'מאיה', lastName: 'אברהם', classKey: 'יא1', gradeKey: 'יא' }],
    [sids[1], { tz: sids[1], firstName: 'איתי', lastName: 'שלום', classKey: 'יא1', gradeKey: 'יא' }],
    [sids[2], { tz: sids[2], firstName: 'יעל', lastName: 'דוד', classKey: 'יב2', gradeKey: 'יב' }]
  ]);
  const groups = new Map([
    ['g1', { groupId: 'g1', name: 'ספרות יא', inFile: true, members: new Set([sids[0], sids[1]]) }]
  ]);
  // Include a departed student (sids[3]) in legacy pins to ensure even departed IDs are purged from pins
  const legacyPins = {
    updatedAt: 1000,
    pins: {
      [sids[0]]: '4829',
      [sids[1]]: '7391',
      [sids[2]]: '6052',
      [sids[3]]: '9147'
    }
  };

  const { payload, pinsPayload, idMapPayload } = Core.buildRosterSyncPayload({
    trainees,
    groups,
    existingPins: legacyPins,
    now: 5000
  });

  const legacyCopies = {
    [sids[0]]: { docId: 'doc-a', docUrl: 'https://docs.google.com/document/d/doc-a/edit', permissionId: 'p-a', studentName: 'מאיה אברהם' },
    [sids[1]]: { docId: 'doc-b', docUrl: 'https://docs.google.com/document/d/doc-b/edit', permissionId: 'p-b', studentName: 'איתי שלום' }
  };
  const migrated = Core.migrateAssignmentCopies(legacyCopies, idMapPayload.sidToKey);
  assert.equal(migrated.changed, true);

  const rosterJson = JSON.stringify(payload);
  const pinsJson = JSON.stringify(pinsPayload);
  const copiesJson = JSON.stringify(migrated.copies);

  for (const sid of sids) {
    assert.ok(!rosterJson.includes(sid), `roster must not contain sid ${sid}`);
    assert.ok(!pinsJson.includes(sid), `pins must not contain sid ${sid}`);
    assert.ok(!copiesJson.includes(sid), `assignment.copies must not contain sid ${sid}`);
  }

  for (const [k, stu] of Object.entries(payload.students)) {
    assert.match(k, /^ds_[0-9a-f]{16}$/);
    assert.equal(stu.sid, undefined);
    assert.equal(stu.tz, undefined);
    assert.equal(stu.idNumber, undefined);
  }
  for (const k of Object.keys(pinsPayload.pins)) {
    assert.match(k, /^ds_[0-9a-f]{16}$/);
  }
  for (const k of Object.keys(migrated.copies)) {
    assert.match(k, /^ds_[0-9a-f]{16}$/);
  }
});

test('Transparent migration from legacy sid-keyed pins/roster/assignments preserves all PINs 1:1, triggers auto-sync without Anti-Wipe, and authenticates student with dsKey', async () => {
  const trainees = new Map([
    ['301112223', { tz: '301112223', firstName: 'עומר', lastName: 'גולן', classKey: 'י1', gradeKey: 'י' }],
    ['304445556', { tz: '304445556', firstName: 'שירה', lastName: 'כץ', classKey: 'י2', gradeKey: 'י' }],
    ['307778889', { tz: '307778889', firstName: 'ליאם', lastName: 'פרץ', classKey: 'י1', gradeKey: 'י' }]
  ]);
  const legacyRoster = {
    updatedAt: 1000,
    students: {
      '301112223': { firstName: 'עומר', lastName: 'גולן', cls: 'י1', grade: 'י', groups: [], pin: '4829' },
      '304445556': { firstName: 'שירה', lastName: 'כץ', cls: 'י2', grade: 'י', groups: [], pin: '7391' },
      '307778889': { firstName: 'ליאם', lastName: 'פרץ', cls: 'י1', grade: 'י', groups: [], pin: '8164' }
    },
    groups: [],
    classNicknames: {}
  };
  const legacyPins = {
    updatedAt: 1000,
    pins: {
      '301112223': '4829',
      '304445556': '7391',
      '307778889': '8164',
      '309990001': '5209' // departed student
    }
  };

  const { payload, pinsPayload, idMapPayload, stats } = Core.buildRosterSyncPayload({
    trainees,
    groups: [],
    existingRoster: legacyRoster,
    existingPins: legacyPins,
    existingIdMap: null,
    now: 2000
  });

  // Auto-sync immediately detects schemaVersion 2 / key upgrade without hitting Anti-Wipe
  const decision = Core.evaluateDocShareAutoSync({
    authorized: true,
    studentCount: stats.totalStudents,
    existingRoster: legacyRoster,
    nextPayload: payload
  });
  assert.equal(decision.action, 'sync');
  assert.equal(decision.reason, 'changed');
  assert.equal(decision.dropRatio, 0);

  // All 3 active PINs + 1 departed PIN preserved 1:1
  assert.equal(stats.preservedPins, 3);
  assert.equal(stats.generatedPins, 0);
  const k1 = idMapPayload.sidToKey['301112223'];
  const k2 = idMapPayload.sidToKey['304445556'];
  const k3 = idMapPayload.sidToKey['307778889'];
  const kDeparted = idMapPayload.sidToKey['309990001'];

  assert.equal(pinsPayload.pins[k1], '4829');
  assert.equal(pinsPayload.pins[k2], '7391');
  assert.equal(pinsPayload.pins[k3], '8164');
  assert.equal(pinsPayload.pins[kDeparted], '5209');
  assert.equal(Object.keys(pinsPayload.pins).length, 4);

  // All legacy sid keys removed
  for (const oldSid of ['301112223', '304445556', '307778889', '309990001']) {
    assert.equal(payload.students[oldSid], undefined);
    assert.equal(pinsPayload.pins[oldSid], undefined);
  }

  // Subsequent sync with same data is a no-op (unchanged fingerprint)
  const repeat = Core.buildRosterSyncPayload({
    trainees,
    groups: [],
    existingRoster: payload,
    existingPins: pinsPayload,
    existingIdMap: idMapPayload,
    now: 3000
  });
  const repeatDecision = Core.evaluateDocShareAutoSync({
    authorized: true,
    studentCount: repeat.stats.totalStudents,
    existingRoster: payload,
    nextPayload: repeat.payload
  });
  assert.equal(repeatDecision.action, 'skip');
  assert.equal(repeatDecision.reason, 'unchanged');

  // Student login (docs.html flow) authenticates with dsKey and preserved PIN
  assert.equal(payload.students[k1].pin, '4829');
  assert.equal(payload.students['301112223'], undefined);

  // Idempotent assignment copies migration in FakeFirebaseStore
  const FakeFirebaseStore = loadSyncFakes();
  const store = new FakeFirebaseStore();
  const adminDb = store.adapter('admin@example.test').db;
  await adminDb.collection('docShareAssignments').doc('a1').set({
    title: 'דף עבודה',
    copies: {
      '301112223': { docId: 'd1', docUrl: 'https://docs.google.com/document/d/d1/edit', permissionId: 'p1', studentName: 'עומר גולן' },
      '304445556': { docId: 'd2', docUrl: 'https://docs.google.com/document/d/d2/edit', permissionId: 'p2', studentName: 'שירה כץ' }
    }
  });
  const beforeSnap = await adminDb.collection('docShareAssignments').doc('a1').get();
  const res1 = Core.migrateAssignmentCopies(beforeSnap.data().copies, idMapPayload.sidToKey);
  assert.equal(res1.changed, true);
  assert.equal(res1.copies[k1].docId, 'd1');
  assert.equal(res1.copies[k2].docId, 'd2');
  assert.equal(res1.copies['301112223'], undefined);
  await adminDb.collection('docShareAssignments').doc('a1').update({ copies: res1.copies });

  // Running migration a second time is a no-op
  const afterSnap = await adminDb.collection('docShareAssignments').doc('a1').get();
  const res2 = Core.migrateAssignmentCopies(afterSnap.data().copies, idMapPayload.sidToKey);
  assert.equal(res2.changed, false);
});

test('Student drawer UI (docs.html / docShareStudent.js / docShare.css) enforces clean layout, clickable cards, no switch-student/close exit, and PIN help while preserving Zero-ID & session v2', () => {
  const studentSrc = fs.readFileSync(path.join(__dirname, '..', 'js', 'docShareStudent.js'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(__dirname, '..', 'css', 'docShare.css'), 'utf8');
  const htmlSrc = fs.readFileSync(path.join(__dirname, '..', 'docs.html'), 'utf8');

  // Zero-ID & sessionStorage v2 preserved
  assert.ok(studentSrc.includes("const SESSION_KEY = 'docShare.student.session.v2'"));
  assert.ok(studentSrc.includes('dir="ltr"'));

  // Removed clutter from Screens 1-4 (including both "סגור מגירה" and "החלף חניך")
  assert.ok(!studentSrc.includes('המגירה האישית שלך · תיכון אתגרי העתיד'));
  assert.ok(!studentSrc.includes('מונח עכשיו'));
  assert.ok(!studentSrc.includes('טרי במגירה'));
  assert.ok(!studentSrc.includes('סגור מגירה'));
  assert.ok(!studentSrc.includes('החלף חניך'));
  assert.ok(!studentSrc.includes('נפתח אוטומטית בספרה הרביעית'));
  assert.ok(!studentSrc.includes('נעילה אישית'));
  assert.ok(!studentSrc.includes('ds-switch-student-link'));
  assert.ok(!studentSrc.includes('data-act="logout"'));
  assert.ok(!cssSrc.includes('.ds-switch-student-link'));
  assert.ok(!studentSrc.includes('פתח דף'));
  assert.ok(!studentSrc.includes('בחרו את השם שלכם מהרשימה'));
  assert.ok(!studentSrc.includes('חניכים</span>'));
  assert.ok(!studentSrc.includes("classCount === 1 ? 'כיתה' : 'כיתות'"));

  // Added / updated student polish elements
  assert.ok(studentSrc.includes('<a class="ds-active-sheet"'));
  assert.ok(studentSrc.includes('target="_blank" rel="noopener noreferrer"'));
  assert.ok(studentSrc.includes('שכחת את הקוד? המורה רואה אותו אצלו'));

  // Open drawer width narrowed to 640px
  assert.match(cssSrc, /\.ds-drawer-interior\s*\{[^}]*max-width:\s*640px/);

  // Cache-busters updated in docs.html
  assert.ok(htmlSrc.includes('css/docShare.css?v=20270102g'));
  assert.ok(htmlSrc.includes('js/docShareStudent.js?v=20270102g'));
  assert.ok(studentSrc.includes('עובדים מהטלפון? כדי לכתוב בדף צריך את אפליקציית'));
});

test('getMobileDocsAppLink detects Android, iPhone, and iPadOS store links and returns null on desktop', () => {
  const Student = require('../js/docShareStudent.js');
  // Android -> Google Play
  const android = Student.getMobileDocsAppLink(
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36',
    'Linux armv8l',
    5
  );
  assert.deepEqual(android, {
    os: 'android',
    url: 'https://play.google.com/store/apps/details?id=com.google.android.apps.docs.editors.docs'
  });

  // iPhone -> App Store
  const iphone = Student.getMobileDocsAppLink(
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
    'iPhone',
    5
  );
  assert.deepEqual(iphone, {
    os: 'ios',
    url: 'https://apps.apple.com/app/id842842640'
  });

  // iPadOS (desktop-class UA reporting MacIntel + maxTouchPoints > 1) -> App Store
  const ipadOs = Student.getMobileDocsAppLink(
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15',
    'MacIntel',
    5
  );
  assert.deepEqual(ipadOs, {
    os: 'ios',
    url: 'https://apps.apple.com/app/id842842640'
  });

  // Desktop Windows / macOS -> null
  assert.equal(
    Student.getMobileDocsAppLink('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122.0.0.0 Safari/537.36', 'Win32', 0),
    null
  );
  assert.equal(
    Student.getMobileDocsAppLink('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15', 'MacIntel', 0),
    null
  );
});

test('teacherNamesMatch & filterTeacherGroups normalize Hebrew word-order reversal, combine past/saved groups, and fall back when empty', () => {
  assert.equal(Core.teacherNamesMatch('רמי בר', 'בר רמי'), true);
  assert.equal(Core.teacherNamesMatch('  רמי,   בר! ', 'בר - רמי'), true);
  assert.equal(Core.teacherNamesMatch('דנה לוי', 'שרה כהן'), false);
  assert.equal(Core.teacherNamesMatch('', 'רמי בר'), false);

  const options = [
    { value: 'אזרחות י1-י3 בר רמי [9]', label: 'אזרחות · י 1 (שועל) · בר רמי', count: 18 },
    { value: 'היסטוריה יא1-יא2 דנה לוי [12]', label: 'היסטוריה · יא 1 (צבי) · דנה לוי', count: 22 },
    { value: 'סדנת כתיבה [44]', label: 'סדנת כתיבה', count: 10 }
  ];

  // Reversed word order + saved group
  const res = Core.filterTeacherGroups({
    groupOptions: options,
    teacherName: 'רמי בר',
    pastTargets: [],
    savedGroups: ['סדנת כתיבה [44]']
  });
  assert.equal(res.hasMatches, true);
  assert.deepEqual(res.matched.map(o => o.value), ['אזרחות י1-י3 בר רמי [9]', 'סדנת כתיבה [44]']);
  assert.deepEqual(res.visible.map(o => o.value), ['אזרחות י1-י3 בר רמי [9]', 'סדנת כתיבה [44]']);

  // Fallback when no groups match -> visible returns all options so teacher is never stuck
  const fallback = Core.filterTeacherGroups({
    groupOptions: options,
    teacherName: 'מורה חדש',
    pastTargets: [],
    savedGroups: []
  });
  assert.equal(fallback.hasMatches, false);
  assert.equal(fallback.matched.length, 0);
  assert.equal(fallback.visible.length, 3);
});

test('extractGroupSubject and resolveGroupSubject auto-fill subject cleanly with fallback to כללי', () => {
  assert.equal(Core.extractGroupSubject('אזרחות י1-יב4 רמי בר [2521]'), 'אזרחות');
  assert.equal(Core.extractGroupSubject('היסטוריה ט\' ט1-יב4 דנה לוי [6]'), 'היסטוריה');
  assert.equal(Core.extractGroupSubject('אנגלית 5 יח"ל יב1 שרה כהן [30]'), 'אנגלית 5 יח"ל');
  assert.equal(Core.extractGroupSubject('סדנת כתיבה [12]'), 'סדנת כתיבה');
  assert.equal(Core.extractGroupSubject(''), '');
  assert.equal(Core.resolveGroupSubject('אזרחות י1-יב4 רמי בר [2521]'), 'אזרחות');
  assert.equal(Core.resolveGroupSubject(''), 'כללי');
  assert.equal(Core.resolveGroupSubject('י1-י3 רמי בר [9]'), 'כללי');
});

test('detectCopyEditStatus distinguishes <=15s (not edited) vs >15s (edited), supports baselineModifiedTime, and handles missing fields', () => {
  const t0 = '2027-01-02T08:00:00.000Z';
  const t15 = '2027-01-02T08:00:15.000Z';
  const t16 = '2027-01-02T08:00:16.000Z';
  const tLater = '2027-01-02T08:12:00.000Z';

  // Exactly 15s -> not edited
  const eq15 = Core.detectCopyEditStatus({ createdTime: t0, modifiedTime: t15 });
  assert.equal(eq15.edited, false);
  assert.equal(eq15.statusLabel, 'לא בוצעה עריכה');

  // 16s -> edited
  const gt15 = Core.detectCopyEditStatus({ createdTime: t0, modifiedTime: t16 });
  assert.equal(gt15.edited, true);
  assert.equal(gt15.statusLabel, 'בוצעה עריכה');

  // Baseline initialModifiedTime overrides createdTime
  const withBaselineNotEdited = Core.detectCopyEditStatus({ createdTime: t0, modifiedTime: tLater }, tLater);
  assert.equal(withBaselineNotEdited.edited, false);
  const withBaselineEdited = Core.detectCopyEditStatus({ createdTime: t0, modifiedTime: tLater }, t15);
  assert.equal(withBaselineEdited.edited, true);

  // Missing or invalid fields -> safe non-throwing fallback to not edited
  assert.equal(Core.detectCopyEditStatus(null).edited, false);
  assert.equal(Core.detectCopyEditStatus({}).edited, false);
  assert.equal(Core.detectCopyEditStatus({ createdTime: t0 }).edited, false);
  assert.equal(Core.detectCopyEditStatus({ modifiedTime: tLater }).edited, false);
  assert.equal(Core.detectCopyEditStatus({ createdTime: 'bad', modifiedTime: 'also-bad' }).edited, false);
});

test('Hebrew singular/plural helpers format drawers, students, selection labels, and toast messages cleanly', () => {
  assert.equal(Core.formatDrawerCount(1), 'מגירה אחת');
  assert.equal(Core.formatDrawerCount(5), '5 מגירות');
  assert.equal(Core.formatStudentCount(1), 'חניך אחד');
  assert.equal(Core.formatStudentCount(12), '12 חניכים');
  assert.equal(Core.formatCopyCount(1), 'עותק אחד');
  assert.equal(Core.formatCopyCount(3), '3 עותקים');

  assert.equal(Core.formatSelectedStudentsLabel(24, 24), 'כל הקבוצה (24)');
  assert.equal(Core.formatSelectedStudentsLabel(1, 24), 'חניך אחד מתוך 24');
  assert.equal(Core.formatSelectedStudentsLabel(7, 24), 'נבחרו 7 מתוך 24');

  assert.equal(Core.formatDistributionSuccessToast('דף עבודה', 1), 'הדף "דף עבודה" הונח במגירה אחת');
  assert.equal(Core.formatDistributionSuccessToast('דף עבודה', 14), 'הדף "דף עבודה" הונח ב-14 מגירות');
});

test('Drive listFolderFiles, escapeDriveQueryString, fetchDocMetadata, listRecentGoogleDocs, and formatDriveErrorMessage', async () => {
  // escapeDriveQueryString
  assert.equal(Drive.escapeDriveQueryString("דף עבודה 'מיוחד' \\ 1"), "דף עבודה \\'מיוחד\\' \\\\ 1");

  // listFolderFiles
  const calls = [];
  const fakeFetch = async (url, opts) => {
    calls.push({ method: opts.method || 'GET', url });
    return {
      ok: true,
      status: 200,
      json: async () => ({
        files: [
          { id: 'f1', name: 'נועה - דף', createdTime: '2027-01-02T08:00:00Z', modifiedTime: '2027-01-02T08:05:00Z', webViewLink: 'https://docs.google.com/document/d/f1/edit' }
        ]
      })
    };
  };

  const files = await Drive.listFolderFiles('tok-1', 'fld-123', { fetchImpl: fakeFetch });
  assert.equal(calls.length, 1);
  assert.equal(files.length, 1);
  assert.equal(files[0].id, 'f1');
  assert.ok(calls[0].url.includes('supportsAllDrives=true'));
  assert.ok(calls[0].url.includes('includeItemsFromAllDrives=true'));
  assert.ok(decodeURIComponent(calls[0].url).includes("'fld-123' in parents and trashed = false"));
  assert.ok(decodeURIComponent(calls[0].url).includes('files(id,name,createdTime,modifiedTime,webViewLink)'));

  // fetchDocMetadata
  let metaUrl = '';
  const meta = await Drive.fetchDocMetadata('tok-1', '1AbCdEfGhIjKlMnOpQrStUvWx', {
    fetchImpl: async url => {
      metaUrl = url;
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: '1AbCdEfGhIjKlMnOpQrStUvWx', name: 'דף חזרה לבגרות', mimeType: 'application/vnd.google-apps.document' })
      };
    }
  });
  assert.equal(meta.name, 'דף חזרה לבגרות');
  assert.equal(meta.mimeType, Drive.GOOGLE_DOC_MIME);
  assert.ok(metaUrl.includes('fields=id,name,mimeType&supportsAllDrives=true'));

  // listRecentGoogleDocs with search query containing single quote
  let recentUrl = '';
  const recent = await Drive.listRecentGoogleDocs('tok-1', {
    query: "תנ'ך",
    pageSize: 15,
    fetchImpl: async url => {
      recentUrl = url;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          files: [{ id: 'd1', name: "דף תנ'ך", modifiedTime: '2027-01-02T09:00:00Z', webViewLink: 'https://docs.google.com/document/d/d1/edit' }]
        })
      };
    }
  });
  assert.equal(recent.length, 1);
  assert.ok(recentUrl.includes('pageSize=15'));
  assert.ok(recentUrl.includes('supportsAllDrives=true'));
  assert.ok(recentUrl.includes('includeItemsFromAllDrives=true'));
  assert.ok(decodeURIComponent(recentUrl).includes("mimeType = 'application/vnd.google-apps.document' and trashed = false"));
  assert.ok(decodeURIComponent(recentUrl).includes("name contains 'תנ\\'ך'"));
  assert.ok(decodeURIComponent(recentUrl).includes('modifiedTime desc'));

  // formatDriveErrorMessage (404/403 private-drive guidance + 401 reconnect)
  const err404 = Object.assign(new Error('Not Found'), { status: 404 });
  const err403 = Object.assign(new Error('Forbidden'), { status: 403 });
  const err401 = Object.assign(new Error('Unauthorized'), { status: 401 });
  assert.match(Drive.formatDriveErrorMessage(err404), /כל מי שקיבל את הקישור/);
  assert.match(Drive.formatDriveErrorMessage(err403), /כל מי שקיבל את הקישור/);
  assert.match(Drive.formatDriveErrorMessage(err401), /חיבור לדרייב/);
});

test('buildGroupPinsList resolves PINs by dsKey, sorts alphabetically א-ב, falls back to — when missing, and never exposes sid', () => {
  const students = [
    { dsKey: 'ds_bbbbbbbbbbbbbbbb', firstName: 'נועה', lastName: 'כהן', sid: '301234567' },
    { dsKey: 'ds_aaaaaaaaaaaaaaaa', firstName: 'איתי', lastName: 'לוי', sid: '309876543' },
    { dsKey: 'ds_cccccccccccccccc', firstName: 'דניאל', lastName: 'בר', sid: '305556667' }
  ];
  const pinsMap = {
    ds_bbbbbbbbbbbbbbbb: '4829',
    ds_aaaaaaaaaaaaaaaa: '7391'
    // ds_cccccccccccccccc intentionally missing PIN
  };

  const rows = Core.buildGroupPinsList(students, pinsMap);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map(r => r.displayName), ['איתי לוי', 'דניאל בר', 'נועה כהן']);
  assert.equal(rows[0].pin, '7391');
  assert.equal(rows[1].pin, '—');
  assert.equal(rows[2].pin, '4829');

  const json = JSON.stringify(rows);
  assert.ok(!json.includes('301234567'));
  assert.ok(!json.includes('309876543'));
  assert.ok(!json.includes('305556667'));
});

test('Teacher desk UI (docs-teacher.html / docShareTeacher.js / docShare.css) enforces flat topbar, centered single-column layout, collapsed My Sheets, 2-step form, group PINs modal without Zoom banner, live doc check, recent docs picker, and Bidi', () => {
  const teacherHtml = fs.readFileSync(path.join(__dirname, '..', 'docs-teacher.html'), 'utf8');
  const teacherSrc = fs.readFileSync(path.join(__dirname, '..', 'js', 'docShareTeacher.js'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(__dirname, '..', 'css', 'docShare.css'), 'utf8');

  // Flat pinned topbar & topbar cleanup
  assert.ok(teacherHtml.includes('class="ds-teacher-topbar"'), 'Teacher topbar must be flat pinned bar');
  assert.ok(!teacherHtml.includes('המגירה שלי · תיכון אתגרי העתיד'), 'Subtitle must be removed from docs-teacher.html');
  assert.ok(!teacherSrc.includes('קיר המגירות'), 'Drawer wall link must be removed from teacher topbar');
  assert.ok(!teacherSrc.includes('דרייב מחובר'), 'Connected Drive badge must be removed');
  assert.ok(teacherSrc.includes('איתור קוד חניך'), 'PIN button must be labeled איתור קוד חניך');
  assert.ok(teacherSrc.includes('חיבור לדרייב'), 'Drive connect button must be shown only when disconnected');

  // 2-step form, no visible subject field, no homeroom toggle, no Drive folder links
  assert.ok(teacherSrc.includes('1. למי?'));
  assert.ok(teacherSrc.includes('2. איזה דף?'));
  assert.ok(!teacherSrc.includes('id="dsSubject"'), 'Visible subject input must be removed from distribute form');
  assert.ok(!teacherSrc.includes('כיתת אם'), 'Homeroom audience mode toggle must be removed');
  assert.ok(!teacherSrc.includes('פתח תיקייה בדרייב'), 'Success banner Drive folder link must be removed');
  assert.ok(!teacherSrc.includes('תיקייה בדרייב'), 'Card Drive folder link must be removed');
  assert.ok(!teacherSrc.includes('ds-masking-tape'), 'Yellow masking tape must be removed');
  assert.ok(!teacherSrc.includes('דפים שהונחו במגירות'), 'Separate white assignments header card must be removed');

  // Group PINs modal (without Zoom warning banner) + Recent Docs picker + Bidi
  assert.ok(teacherSrc.includes('קודי הכניסה של הקבוצה'));
  assert.ok(!teacherSrc.includes('אל תשתפו מסך בזום'), 'Zoom screen-share warning banner must be removed from Group PINs modal');
  assert.ok(!cssSrc.includes('.ds-zoom-warn-banner'), 'Unused .ds-zoom-warn-banner style must be removed');
  assert.ok(teacherSrc.includes('בחר מהדרייב המוסדי'));
  assert.ok(teacherSrc.includes('לא רואה קבוצה? הצג הכול'));
  assert.ok(teacherSrc.includes('הצג רק את הקבוצות שלי'));
  assert.ok(teacherSrc.includes('<bdi dir="ltr">@${esc(Core.ORG_DOMAIN)}</bdi>'), 'Org domain must be wrapped in <bdi dir="ltr">');

  // Centered single-column layout (max-width: 640px) & collapsed-by-default "הדפים שלי" with aria-expanded
  assert.match(cssSrc, /\.ds-teacher-workspace\s*\{[^}]*max-width:\s*640px/);
  assert.match(cssSrc, /\.ds-combo\s*\{[^}]*flex:\s*0\s+0\s+auto/);
  assert.ok(teacherSrc.includes('assignmentsExpanded: false'), 'הדפים שלי must be collapsed by default');
  assert.ok(teacherSrc.includes('data-act="toggleAssignmentsPanel" aria-expanded="${state.assignmentsExpanded}"'), 'הדפים שלי toggle must expose aria-expanded');
  assert.ok(teacherSrc.includes('class="ds-combo-input-wrap"'), 'Group clear button must be anchored inside input-only wrapper');

  // Admin-only gating & live tracking modal preserved
  assert.ok(teacherSrc.includes('const adminControlsHtml = state.isAdmin ?'), 'All-school toggle and search must be gated by state.isAdmin');
  assert.ok(teacherSrc.includes('כלל בית הספר'));
  assert.ok(teacherSrc.includes('הדפים שלי'));
  assert.ok(teacherSrc.includes('נעל עריכה'));
  assert.ok(teacherSrc.includes('פתח עריכה'));
  assert.ok(teacherSrc.includes('בוצעה עריכה'));
  assert.ok(teacherSrc.includes('לא בוצעה עריכה'));
  assert.ok(teacherSrc.includes('התחבר לדרייב לבדיקת עריכות'));

  // Student link & QR modal contract
  assert.ok(teacherSrc.includes('קישור לחניכים'), 'Topbar must include קישור לחניכים button');
  assert.ok(teacherSrc.includes('המגירה שלי — קישור לחניכים'), 'Student link modal title must be present');
  assert.ok(teacherSrc.includes('העתק קישור'), 'Copy link button must be present');
  assert.ok(teacherSrc.includes('✓ הקישור הועתק'), 'Copied feedback state must be present');
  assert.ok(!teacherSrc.includes('qrserver'), 'QR generation must be local without qrserver');
  assert.ok(!teacherSrc.includes('chart.googleapis'), 'QR generation must be local without chart.googleapis');

  // Cache-busters updated in docs-teacher.html
  assert.ok(teacherHtml.includes('css/docShare.css?v=20270102g'));
  assert.ok(teacherHtml.includes('js/vendor/qrcodegen.js?v=20270102f'));
  assert.ok(teacherHtml.includes('js/docShareTeacher.js?v=20270102g'));
});

test('Studio colophon ("מבית מאחז מטאטא") appears in teacher desk, admin panel, printable PIN sheet, and student wall (Screen 1) ONLY — never in student PIN or open drawer', () => {
  const teacherHtml = fs.readFileSync(path.join(__dirname, '..', 'docs-teacher.html'), 'utf8');
  const teacherSrc = fs.readFileSync(path.join(__dirname, '..', 'js', 'docShareTeacher.js'), 'utf8');
  const studentSrc = fs.readFileSync(path.join(__dirname, '..', 'js', 'docShareStudent.js'), 'utf8');
  const adminSrc = fs.readFileSync(path.join(__dirname, '..', 'js', 'docShareAdmin.js'), 'utf8');
  const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

  // Present in teacher topbar, login & workspace footer
  assert.ok(teacherHtml.includes('<span class="ds-brand-sub">מבית מאחז מטאטא</span>'));
  assert.ok(teacherSrc.includes('המגירה שלי · מבית מאחז מטאטא'));

  // Present in admin dashboard panel & printable PIN sheet
  assert.ok(adminSrc.includes('המגירה שלי · מבית מאחז מטאטא'));
  assert.ok(adminSrc.includes('class="sheet-colophon"'));
  assert.ok(indexHtml.includes('js/docShareAdmin.js?v=20270102g'));

  // Present in student Screen 1 (wall) ONLY
  const wallIdx = studentSrc.indexOf("if (view === 'wall')");
  const namesHeaderIdx = studentSrc.indexOf("if (view === 'names')");
  const wallHeaderBlock = studentSrc.slice(wallIdx, namesHeaderIdx);
  assert.ok(wallHeaderBlock.includes('המגירה שלי · מבית מאחז מטאטא'), 'Colophon must appear in Screen 1 (wall) footer');

  // Absent from student name picker (Screen 2), PIN screen (Screen 3), and open drawer (Screen 4)
  const namePickerBlock = studentSrc.slice(studentSrc.indexOf('function renderNamePicker()'), studentSrc.indexOf('function renderFocusedPinDrawer()'));
  const pinDrawerBlock = studentSrc.slice(studentSrc.indexOf('function renderFocusedPinDrawer()'), studentSrc.indexOf('function renderInsideDrawer('));
  const insideDrawerBlock = studentSrc.slice(studentSrc.indexOf('function renderInsideDrawer('), studentSrc.indexOf('function focusPinSlot('));
  assert.ok(!namePickerBlock.includes('מאחז מטאטא'), 'Colophon must not appear in Screen 2 (name picker)');
  assert.ok(!pinDrawerBlock.includes('מאחז מטאטא'), 'Colophon must not appear in Screen 3 (PIN screen)');
  assert.ok(!insideDrawerBlock.includes('מאחז מטאטא'), 'Colophon must not appear in Screen 4 (open drawer)');
});

test('buildStudentPortalUrl and renderQrSvg generate dynamic docs.html URL and local vector QR SVG without external calls', () => {
  const Teacher = require('../js/docShareTeacher.js');

  // GitHub Pages subpath
  assert.equal(
    Teacher.buildStudentPortalUrl('https://ramibarr-prog.github.io/schoolDashboard/docs-teacher.html'),
    'https://ramibarr-prog.github.io/schoolDashboard/docs.html'
  );
  // Domain root
  assert.equal(
    Teacher.buildStudentPortalUrl('https://example.org/docs-teacher.html?foo=1'),
    'https://example.org/docs.html'
  );

  // Local vector QR SVG
  const fullUrl = Teacher.buildStudentPortalUrl('https://ramibarr-prog.github.io/schoolDashboard/docs-teacher.html');
  const svg = Teacher.renderQrSvg(fullUrl);
  assert.match(svg, /^<svg\b[^>]*viewBox="0 0 \d+ \d+"/);
  assert.match(svg, /<rect\b[^>]*fill="#ffffff"/);
  assert.match(svg, /<path\b[^>]*d="M[^"]+"[^>]*fill="#000000"/);
  assert.ok(!svg.includes('qrserver') && !svg.includes('chart.googleapis'));
});
