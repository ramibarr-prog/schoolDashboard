'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = name => fs.readFileSync(path.join(__dirname, '..', 'js', name), 'utf8');

const events = [];
const config = {
  data: { ghostClasses: {} },
  rules: () => ({}),
  requireEdit: () => null,
  getHomeroomDisplayName: key => key,
  getRosterEntry: () => ({ data: [] })
};

const context = vm.createContext({
  console,
  Config: config,
  URLSearchParams,
  TextEncoder,
  TextDecoder,
  btoa,
  atob,
  Uint8Array,
  navigator: { onLine: true },
  window: {
    innerWidth: 1200,
    dispatchEvent: event => events.push(event),
    addEventListener: () => {}
  },
  location: { search: '' },
  CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options?.detail; } },
  SyncMerge: { canon: value => JSON.stringify(value ?? null) }
});

vm.runInContext(
  read('config.js').split('const RULES_VERSION')[0] + '\n' +
  read('parser.js') + '\n' +
  read('groupTransfers.js') + '\n' +
  read('homeroomMobile.js') + '\n' +
  read('storage.js').slice(0, read('storage.js').lastIndexOf('CloudSync.init();')) + '\n' +
  read('views/homeroomAuditView.js') +
  '\nthis.FirebaseTransport = FirebaseTransport; this.HomeroomAudit = HomeroomAudit; this.HomeroomMobile = HomeroomMobile; this.GroupTransfers = GroupTransfers; this.CloudSync = CloudSync; this.Util = Util; this.HomeroomAuditView = window.HomeroomAuditView;',
  context
);

const { FirebaseTransport, HomeroomAudit, CloudSync, HomeroomAuditView } = context;

function makeFakeDb(initialDocs = {}) {
  const docs = new Map(Object.entries(initialDocs).map(([k, v]) => [k, JSON.parse(JSON.stringify(v))]));
  const db = {
    docs,
    collection(name) {
      return {
        doc(id) { return { path: `${name}/${id}`, id }; },
        get: async () => ({
          docs: [...docs.entries()]
            .filter(([k]) => k.startsWith(`${name}/`))
            .map(([k, v]) => ({
              id: k.split('/')[1],
              ref: { path: k, id: k.split('/')[1] },
              exists: true,
              data: () => JSON.parse(JSON.stringify(v))
            }))
        })
      };
    },
    batch() {
      const ops = [];
      return {
        set(ref, value, opts) { ops.push({ type: 'set', ref, value, opts }); },
        delete(ref) { ops.push({ type: 'delete', ref }); },
        async commit() {
          for (const op of ops) {
            if (op.type === 'delete') docs.delete(op.ref.path);
            else if (op.opts?.merge && docs.has(op.ref.path)) {
              docs.set(op.ref.path, { ...docs.get(op.ref.path), ...JSON.parse(JSON.stringify(op.value)) });
            } else {
              docs.set(op.ref.path, JSON.parse(JSON.stringify(op.value)));
            }
          }
        }
      };
    },
    async runTransaction(fn) {
      const tx = {
        async get(ref) {
          return {
            exists: docs.has(ref.path),
            id: ref.id,
            data: () => (docs.has(ref.path) ? JSON.parse(JSON.stringify(docs.get(ref.path))) : undefined)
          };
        },
        set(ref, value, opts) {
          if (opts?.merge && docs.has(ref.path)) {
            docs.set(ref.path, { ...docs.get(ref.path), ...JSON.parse(JSON.stringify(value)) });
          } else {
            docs.set(ref.path, JSON.parse(JSON.stringify(value)));
          }
        },
        update(ref, patch) {
          docs.set(ref.path, { ...(docs.get(ref.path) || {}), ...JSON.parse(JSON.stringify(patch)) });
        },
        delete(ref) {
          docs.delete(ref.path);
        }
      };
      return fn(tx);
    }
  };
  return db;
}

const mkRow = (tz, homeroom, name) => ({ tz: String(tz), homeroom, name, firstName: name, lastName: '' });

(async () => {
  const initialRoster = [
    mkRow('101', 'י1', 'דנה א'),
    mkRow('102', 'י1', 'נועם ב'),
    mkRow('201', 'י2', 'תמר ג'),
    mkRow('202', 'י2', 'יואב ד'),
    mkRow('301', 'י3', 'אורי ה'),
    mkRow('302', 'י3', 'מיכל ו'),
    mkRow('401', 'י4', 'רון ז'),
    mkRow('501', 'יא1', 'ליאור ח')
  ];

  const t1 = Date.UTC(2026, 11, 10, 8, 0, 0);
  const t2 = Date.UTC(2026, 11, 11, 9, 0, 0);
  const t3 = Date.UTC(2026, 11, 12, 10, 0, 0);
  const t4 = Date.UTC(2026, 11, 13, 11, 0, 0);
  const t5 = Date.UTC(2026, 11, 14, 12, 0, 0);

  const db = makeFakeDb({
    'snapshots/meta': { rev: 1, chunkCount: 1, snapshotId: 'snap-1', rosterSnapshotId: 'snap-1' },
    // י1: approved with snapshot, will NOT change -> must stay approved
    'homeroomSignoffs/י1': {
      status: 'approved', approvedAt: t1, lastApprovedAt: t1,
      approvedIds: HomeroomAudit.rosterIds('י1', initialRoster), decisions: {}, pendingStudents: [], decisionRev: 1
    },
    // י2: approved with snapshot, count will grow (2 -> 3) -> must reset & preserve lastApprovedAt
    'homeroomSignoffs/י2': {
      status: 'approved', approvedAt: t2,
      approvedIds: HomeroomAudit.rosterIds('י2', initialRoster), decisions: {}, pendingStudents: [], decisionRev: 1
    },
    // י3: approved with snapshot, 1-in/1-out swap (same count 2 -> 2) -> must reset & preserve lastApprovedAt
    'homeroomSignoffs/י3': {
      status: 'approved', approvedAt: t3, lastApprovedAt: t3,
      approvedIds: HomeroomAudit.rosterIds('י3', initialRoster), decisions: {}, pendingStudents: [], decisionRev: 1
    },
    // י4: legacy approved WITHOUT approvedIds -> must NOT reset on import (conservative protection)
    'homeroomSignoffs/י4': {
      status: 'approved', approvedAt: t4, decisions: {}, pendingStudents: [], decisionRev: 1
    },
    // יא1: approved with snapshot; has an open transfer decision pointing to it from another class (before Mashov import) -> must stay approved
    'homeroomSignoffs/יא1': {
      status: 'approved', approvedAt: t5, lastApprovedAt: t5,
      approvedIds: HomeroomAudit.rosterIds('יא1', initialRoster), decisions: {}, pendingStudents: [], decisionRev: 1
    },
    // יא2: has an open transfer decision targeting יא1 (not yet applied in Mashov)
    'homeroomSignoffs/יא2': {
      status: 'pending',
      decisions: { '000000999': { action: 'transfer', targetClass: 'יא1' } },
      pendingStudents: [],
      decisionRev: 1
    },
    // groupTransfers open request targeting יא1 (must NOT reset יא1)
    'groupTransfers/open-req': { status: 'pending', action: 'add', toGroupKey: 'g1', studentName: 'חניך' }
  });

  const transport = new FirebaseTransport({ db });
  transport.rosterData = { data: initialRoster };

  // Next Mashov import:
  // - י1 unchanged (101, 102)
  // - י2 count changed 2 -> 3 (added 203)
  // - י3 swapped 302 -> 303 (same count 2, different IDs)
  // - י4 changed (added 402), but י4 has NO approvedIds snapshot -> protected
  // - יא1 unchanged (501), even though יא2 has an open transfer targeting יא1 & groupTransfers has open request
  const nextRoster = [
    mkRow('101', 'י1', 'דנה א'),
    mkRow('102', 'י1', 'נועם ב'),
    mkRow('201', 'י2', 'תמר ג'),
    mkRow('202', 'י2', 'יואב ד'),
    mkRow('203', 'י2', 'שירה חדש'),
    mkRow('301', 'י3', 'אורי ה'),
    mkRow('303', 'י3', 'עידן מחליף'),
    mkRow('401', 'י4', 'רון ז'),
    mkRow('402', 'י4', 'נועה חדש'),
    mkRow('501', 'יא1', 'ליאור ח')
  ];

  const writeRes = await transport.writeStream(
    { rosterData: { data: nextRoster }, overrides: {}, settings: {} },
    1,
    'admin@school.test',
    false,
    'מנהל'
  );
  assert.equal(writeRes.rev, 2);

  // 1. Approved class with snapshot and NO roster change stays approved
  const y1 = db.docs.get('homeroomSignoffs/י1');
  assert.equal(y1.status, 'approved', 'Unchanged class must remain approved');
  assert.equal(y1.lastApprovedAt, t1);

  // 2. Count change (2 -> 3) resets approval and preserves lastApprovedAt + exact added/removed counts
  const y2 = db.docs.get('homeroomSignoffs/י2');
  assert.equal(y2.status, 'pending', 'Count change must reset approval to pending');
  assert.equal(y2.lastApprovedAt, t2, 'lastApprovedAt must be preserved from previous approvedAt');
  assert.equal(y2.approvalResetReason, 'roster_changed');
  assert.equal(y2.approvalResetAdded, 1);
  assert.equal(y2.approvalResetRemoved, 0);

  // 3. 1-in / 1-out swap (same count, different IDs) resets approval and preserves lastApprovedAt + added=1, removed=1
  const y3 = db.docs.get('homeroomSignoffs/י3');
  assert.equal(y3.status, 'pending', '1-in/1-out student swap must reset approval to pending');
  assert.equal(y3.lastApprovedAt, t3, 'lastApprovedAt must be preserved on swap reset');
  assert.equal(y3.approvalResetReason, 'roster_changed');
  assert.equal(y3.approvalResetAdded, 1);
  assert.equal(y3.approvalResetRemoved, 1);

  // 4. Legacy approved class without approvedIds snapshot is NOT auto-reset
  const y4 = db.docs.get('homeroomSignoffs/י4');
  assert.equal(y4.status, 'approved', 'Legacy approved class without snapshot must not be auto-reset');

  // 5. Open transfer targeting יא1 before Mashov applies it does NOT reset יא1
  const ya1 = db.docs.get('homeroomSignoffs/יא1');
  assert.equal(ya1.status, 'approved', 'Open transfer request must not reset target class before Mashov import');
  assert.equal(ya1.lastApprovedAt, t5);

  // 6. "סבב אישורים חדש" (resetHomeroomGradeRound) resets grade י but preserves lastApprovedAt
  // Add a never-approved class י5 to verify it gets deleted cleanly
  db.docs.set('homeroomSignoffs/י5', { status: 'pending', decisions: {}, pendingStudents: [], decisionRev: 1 });
  CloudSync._firebase = { db, auth: { currentUser: { uid: 'u1', displayName: 'רכזת' } } };
  CloudSync._identity = { email: 'admin@school.test' };
  CloudSync._ready = true;
  CloudSync._batchActive = false;
  CloudSync._engine = { main: { dirty: false, rev: 2 } };
  CloudSync.homeroomAudit = {
    ready: true,
    rev: 2,
    signoffs: {
      'י1': db.docs.get('homeroomSignoffs/י1'),
      'י4': db.docs.get('homeroomSignoffs/י4'),
      'י5': db.docs.get('homeroomSignoffs/י5'),
      'יא1': db.docs.get('homeroomSignoffs/יא1')
    }
  };
  CloudSync.configured = () => true;
  CloudSync.refreshHomeroomPortal = async () => {};

  await CloudSync.resetHomeroomGradeRound('י');

  const y1AfterRound = db.docs.get('homeroomSignoffs/י1');
  assert.equal(y1AfterRound.status, 'pending', 'New round must reset approved class status to pending');
  assert.equal(y1AfterRound.lastApprovedAt, t1, 'New round must preserve lastApprovedAt');
  assert.equal(y1AfterRound.approvalResetReason, 'new_round');
  assert.equal(y1AfterRound.approvalResetAdded, 0);
  assert.equal(y1AfterRound.approvalResetRemoved, 0);
  assert.deepEqual(y1AfterRound.decisions, {});
  assert.deepEqual(y1AfterRound.pendingStudents, []);

  const y4AfterRound = db.docs.get('homeroomSignoffs/י4');
  assert.equal(y4AfterRound.status, 'pending');
  assert.equal(y4AfterRound.lastApprovedAt, t4, 'New round must preserve legacy approvedAt as lastApprovedAt');
  assert.equal(y4AfterRound.approvalResetReason, 'new_round');
  assert.equal(y4AfterRound.approvalResetAdded, 0);
  assert.equal(y4AfterRound.approvalResetRemoved, 0);

  assert.equal(db.docs.has('homeroomSignoffs/י5'), false, 'Never-approved class doc should be deleted on round reset');
  assert.equal(db.docs.get('homeroomSignoffs/יא1').status, 'approved', 'Other grades must remain untouched');

  // 7. Manual reopen ("פתיחה מחדש לבדיקה") sets approvalResetReason = 'reopened', zeroes counts, preserves lastApprovedAt
  const reopened = await transport.updateSignoff('יא1', { status: 'pending', snapshotId: db.docs.get('snapshots/meta').rosterSnapshotId }, 'admin@school.test', 'מנהל');
  assert.equal(reopened.status, 'pending');
  assert.equal(reopened.lastApprovedAt, t5);
  assert.equal(reopened.approvalResetReason, 'reopened');
  assert.equal(reopened.approvalResetAdded, 0);
  assert.equal(reopened.approvalResetRemoved, 0);

  // 8. Effective approval with incoming transfer requests (1 and 3), undo restores green, Mashov import transitions smoothly to roster_changed
  const viewRoster = [
    mkRow('601', 'יב1', 'אלון א'),
    mkRow('602', 'יב2', 'בר ב'),
    mkRow('603', 'יב2', 'גל ג'),
    mkRow('604', 'יב2', 'דור ד')
  ];
  config.getRosterEntry = () => ({ data: viewRoster });
  const dec15 = new Date(2026, 11, 15, 10, 0, 0).getTime();
  const shortDec15 = new Date(dec15).toLocaleDateString('he-IL', { day: '2-digit', month: '2-digit' });
  CloudSync._teamNames = {};

  // 8a. 1 incoming open transfer targeting approved יב1
  CloudSync.homeroomAudit = {
    ready: true,
    rev: 2,
    signoffs: {
      'יב1': { status: 'approved', approvedAt: dec15, lastApprovedAt: dec15, approvedName: 'רמי בר', approvedIds: HomeroomAudit.rosterIds('יב1', viewRoster), decisions: {}, pendingStudents: [] },
      'יב2': { status: 'pending', decisions: { '000000602': { action: 'transfer', targetClass: 'יב1' } }, pendingStudents: [] }
    }
  };
  let vmModel = HomeroomAuditView._test.model();
  assert.equal(vmModel.incomingCount('יב1'), 1);
  assert.equal(vmModel.approved('יב1'), false, 'Approved class with 1 open incoming transfer must not be effectively approved');
  assert.equal(vmModel.classes.filter(vmModel.approved).length, 0, 'Top approved counter must exclude class with incoming transfer');
  assert.equal(vmModel.gaps.length, 1, 'Secretary gaps count must NOT double-count incoming transfer');
  const badge1 = HomeroomAuditView._test.approvedBadgeHtml(CloudSync.homeroomAudit.signoffs['יב1'], false, 1);
  assert.ok(badge1.includes(`אושרה ב־${shortDec15} · נכנסה בקשה חדשה`), `Unexpected 1-incoming badge: ${badge1}`);
  const sub1 = HomeroomAuditView._test.detailSubtitleText(1, CloudSync.homeroomAudit.signoffs['יב1'], false, 1, false, null, false);
  assert.ok(sub1.includes('לא מאושרת · נכנסה בקשה חדשה (ממתינה לטיפול המזכירה)'), `Unexpected 1-incoming subtitle: ${sub1}`);

  // 8b. 3 incoming open transfers targeting approved יב1
  CloudSync.homeroomAudit.signoffs['יב2'].decisions = {
    '000000602': { action: 'transfer', targetClass: 'יב1' },
    '000000603': { action: 'transfer', targetClass: 'יב1' },
    '000000604': { action: 'transfer', targetClass: 'יב1' }
  };
  vmModel = HomeroomAuditView._test.model();
  assert.equal(vmModel.incomingCount('יב1'), 3);
  assert.equal(vmModel.approved('יב1'), false);
  assert.equal(vmModel.gaps.length, 3, 'Secretary gaps count must remain 3 (not 6)');
  const badge3 = HomeroomAuditView._test.approvedBadgeHtml(CloudSync.homeroomAudit.signoffs['יב1'], false, 3);
  assert.ok(badge3.includes(`אושרה ב־${shortDec15} · נכנסו 3 בקשות חדשות`), `Unexpected 3-incoming badge: ${badge3}`);
  const sub3 = HomeroomAuditView._test.detailSubtitleText(1, CloudSync.homeroomAudit.signoffs['יב1'], false, 3, false, null, false);
  assert.ok(sub3.includes('לא מאושרת · נכנסו 3 בקשות חדשות (ממתינות לטיפול המזכירה)'), `Unexpected 3-incoming subtitle: ${sub3}`);

  // 8c. Cancelling the incoming transfer restores יב1 to approved automatically
  CloudSync.homeroomAudit.signoffs['יב2'].decisions = {};
  vmModel = HomeroomAuditView._test.model();
  assert.equal(vmModel.incomingCount('יב1'), 0);
  assert.equal(vmModel.approved('יב1'), true, 'Cancelling incoming transfer must restore approved status automatically');
  assert.equal(HomeroomAuditView._test.approvedBadgeHtml(CloudSync.homeroomAudit.signoffs['יב1'], true, 0), '', 'Effectively approved class must not render a second separate approved pill');

  // 8d. Smooth transition after Mashov import: 3 students actually move to יב1 -> writeStream permanently resets יב1 to roster_changed (added=3, removed=0)
  const dbSmooth = makeFakeDb({
    'snapshots/meta': { rev: 1, chunkCount: 1, snapshotId: 's1', rosterSnapshotId: 's1' },
    'homeroomSignoffs/יב1': { status: 'approved', approvedAt: dec15, lastApprovedAt: dec15, approvedIds: HomeroomAudit.rosterIds('יב1', viewRoster), decisions: {}, pendingStudents: [], decisionRev: 1 },
    'homeroomSignoffs/יב2': {
      status: 'pending',
      decisions: {
        '000000602': { action: 'transfer', targetClass: 'יב1' },
        '000000603': { action: 'transfer', targetClass: 'יב1' },
        '000000604': { action: 'transfer', targetClass: 'יב1' }
      },
      pendingStudents: [],
      decisionRev: 1
    }
  });
  const smoothTransport = new FirebaseTransport({ db: dbSmooth });
  smoothTransport.rosterData = { data: viewRoster };
  const afterMashovRoster = [
    mkRow('601', 'יב1', 'אלון א'),
    mkRow('602', 'יב1', 'בר ב'),
    mkRow('603', 'יב1', 'גל ג'),
    mkRow('604', 'יב1', 'דור ד')
  ];
  await smoothTransport.writeStream({ rosterData: { data: afterMashovRoster }, overrides: {}, settings: {} }, 1, 'admin@school.test', false, 'מנהל');
  const yb1Final = dbSmooth.docs.get('homeroomSignoffs/יב1');
  assert.equal(yb1Final.status, 'pending', 'After Mashov import, יב1 must transition directly to permanently pending');
  assert.equal(yb1Final.approvalResetReason, 'roster_changed');
  assert.equal(yb1Final.approvalResetAdded, 3);
  assert.equal(yb1Final.approvalResetRemoved, 0);
  const badgeAfterImport = HomeroomAuditView._test.approvedBadgeHtml(yb1Final, false, 0);
  assert.ok(badgeAfterImport.includes(`אושרה ב־${shortDec15} · נכנסו 3 חניכים חדשים`), `Unexpected post-import badge: ${badgeAfterImport}`);

  // 9. Natural Hebrew wording checks & zero occurrences of "המצבת השתנתה"
  assert.equal(HomeroomAuditView._test.rosterResetDetail(1, 0), 'נכנס חניך חדש');
  assert.equal(HomeroomAuditView._test.rosterResetDetail(2, 0), 'נכנסו 2 חניכים חדשים');
  assert.equal(HomeroomAuditView._test.rosterResetDetail(0, 1), 'עזב חניך');
  assert.equal(HomeroomAuditView._test.rosterResetDetail(0, 4), 'עזבו 4 חניכים');
  assert.equal(HomeroomAuditView._test.rosterResetDetail(1, 1), 'נכנס 1, עזב 1');
  assert.equal(HomeroomAuditView._test.rosterResetDetail(2, 3), 'נכנסו 2, עזבו 3');
  assert.equal(HomeroomAuditView._test.rosterResetDetail(0, 0), 'התעדכנו חניכים');
  assert.ok(HomeroomAuditView._test.approvedBadgeHtml({ lastApprovedAt: dec15, approvalResetReason: 'new_round' }, false, 0).includes('סבב חדש'));
  assert.ok(HomeroomAuditView._test.approvedBadgeHtml({ lastApprovedAt: dec15, approvalResetReason: 'reopened' }, false, 0).includes('נפתחה מחדש'));
  assert.equal(read('views/homeroomAuditView.js').includes('המצבת השתנתה'), false, 'homeroomAuditView.js must not contain technical phrasing "המצבת השתנתה"');

  // 10. Never-approved class with status === 'resolved' and incomingCount = 3:
  //     blue "כל הבקשות טופלו" pill is hidden, gray pill shows "נכנסו 3 בקשות חדשות", subtitle hides "כל הבקשות טופלו" and mentions incoming requests
  const neverApprovedResolved = { status: 'resolved', resolvedAt: dec15, decisions: {}, pendingStudents: [] };
  assert.equal(HomeroomAuditView._test.isClassResolved(neverApprovedResolved, 0, 3), false,
    'Blue "כל הבקשות טופלו" pill must be hidden when incomingCount > 0');
  assert.equal(HomeroomAuditView._test.isClassResolved(neverApprovedResolved, 0, 0), true,
    'Blue "כל הבקשות טופלו" pill must still show when incomingCount === 0');
  const neverApprovedBadge3 = HomeroomAuditView._test.approvedBadgeHtml(neverApprovedResolved, false, 3);
  assert.ok(neverApprovedBadge3.includes('>נכנסו 3 בקשות חדשות<'), `Unexpected never-approved 3-incoming badge: ${neverApprovedBadge3}`);
  assert.ok(neverApprovedBadge3.includes('title="נכנסו 3 בקשות העברה לכיתה שממתינות לטיפול המזכירה"'));
  const neverApprovedBadge1 = HomeroomAuditView._test.approvedBadgeHtml(neverApprovedResolved, false, 1);
  assert.ok(neverApprovedBadge1.includes('>נכנסה בקשה חדשה<'), `Unexpected never-approved 1-incoming badge: ${neverApprovedBadge1}`);
  assert.equal(HomeroomAuditView._test.approvedBadgeHtml(neverApprovedResolved, false, 0), '',
    'Never-approved class with 0 incoming requests must not show gray badge');
  const neverApprovedSub3 = HomeroomAuditView._test.detailSubtitleText(28, neverApprovedResolved, false, 3, false, null, false);
  assert.ok(!neverApprovedSub3.includes('כל הבקשות טופלו'), 'Detail subtitle must hide "כל הבקשות טופלו" when incomingCount > 0');
  assert.ok(neverApprovedSub3.includes('נכנסו 3 בקשות חדשות'), `Detail subtitle must mention incoming requests: ${neverApprovedSub3}`);

  // 11. HomeroomMobile.buildPortal Zero-ID & Non-FNV-1a invariant + opaque sid roundtrip
  const hmPortal = context.HomeroomMobile.buildPortal(initialRoster, {}, 'snap-1', Date.now());
  const hmIndexJson = JSON.stringify(hmPortal.index);
  for (const r of initialRoster) {
    const normTz = context.Util.normId(r.tz);
    const legacyFnv = context.GroupTransfers.legacyFnvSid(normTz);
    assert.ok(!hmIndexJson.includes(normTz), `homeroomPortal/index must not contain tz ${normTz}`);
    assert.ok(!hmIndexJson.includes(legacyFnv), `homeroomPortal/index must not contain FNV-1a hash ${legacyFnv}`);
  }
  for (const s of hmPortal.index.students) {
    assert.match(s.sid, /^s[0-9a-f]{16}$/);
    const resolvedTz = hmPortal.privateMap.tzMap[s.sid];
    assert.ok(resolvedTz, 'privateMap.tzMap must map every opaque sid back to its student tz');
    assert.notEqual(s.sid, context.GroupTransfers.legacyFnvSid(resolvedTz), 'sid must not be reversible FNV-1a');
  }
  // Stability when existingTzMap is provided, while retaining legacy FNV-1a entries for in-flight reports
  const legacy101 = context.GroupTransfers.legacyFnvSid('101');
  const hmPortal2 = context.HomeroomMobile.buildPortal(initialRoster, {}, 'snap-1', Date.now(), {
    ...hmPortal.privateMap.tzMap,
    [legacy101]: context.Util.normId('101')
  });
  const stu101First = hmPortal.index.students.find(s => hmPortal.privateMap.tzMap[s.sid] === context.Util.normId('101'));
  const stu101Second = hmPortal2.index.students.find(s => hmPortal2.privateMap.tzMap[s.sid] === context.Util.normId('101'));
  assert.equal(stu101Second.sid, stu101First.sid, 'Opaque sid must remain stable across refreshes');
  assert.equal(hmPortal2.privateMap.tzMap[legacy101], context.Util.normId('101'), 'Legacy FNV-1a key stays in privateMap for open reports');

  console.log('PASS: homeroom signoff auto-reset, effective approval on incoming transfers, natural Hebrew badges, reopen & new round');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
