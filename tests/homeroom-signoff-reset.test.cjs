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
  window: { innerWidth: 1200, dispatchEvent: event => events.push(event) },
  location: { search: '' },
  CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options?.detail; } },
  SyncMerge: { canon: value => JSON.stringify(value ?? null) }
});

vm.runInContext(
  read('config.js').split('const RULES_VERSION')[0] + '\n' +
  read('parser.js') + '\n' +
  read('groupTransfers.js') + '\n' +
  read('homeroomMobile.js') + '\n' +
  read('storage.js').slice(0, read('storage.js').lastIndexOf('CloudSync.init();')) +
  '\nthis.FirebaseTransport = FirebaseTransport; this.HomeroomAudit = HomeroomAudit; this.CloudSync = CloudSync; this.Util = Util;',
  context
);

const { FirebaseTransport, HomeroomAudit, CloudSync } = context;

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

  // 2. Count change (2 -> 3) resets approval and preserves lastApprovedAt (even from legacy approvedAt)
  const y2 = db.docs.get('homeroomSignoffs/י2');
  assert.equal(y2.status, 'pending', 'Count change must reset approval to pending');
  assert.equal(y2.lastApprovedAt, t2, 'lastApprovedAt must be preserved from previous approvedAt');
  assert.equal(y2.approvalResetReason, 'roster_changed');

  // 3. 1-in / 1-out swap (same count, different IDs) resets approval and preserves lastApprovedAt
  const y3 = db.docs.get('homeroomSignoffs/י3');
  assert.equal(y3.status, 'pending', '1-in/1-out student swap must reset approval to pending');
  assert.equal(y3.lastApprovedAt, t3, 'lastApprovedAt must be preserved on swap reset');
  assert.equal(y3.approvalResetReason, 'roster_changed');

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
  assert.deepEqual(y1AfterRound.decisions, {});
  assert.deepEqual(y1AfterRound.pendingStudents, []);

  const y4AfterRound = db.docs.get('homeroomSignoffs/י4');
  assert.equal(y4AfterRound.status, 'pending');
  assert.equal(y4AfterRound.lastApprovedAt, t4, 'New round must preserve legacy approvedAt as lastApprovedAt');
  assert.equal(y4AfterRound.approvalResetReason, 'new_round');

  assert.equal(db.docs.has('homeroomSignoffs/י5'), false, 'Never-approved class doc should be deleted on round reset');
  assert.equal(db.docs.get('homeroomSignoffs/יא1').status, 'approved', 'Other grades must remain untouched');

  console.log('PASS: homeroom signoff auto-reset (unchanged, count change, 1-in/1-out swap, legacy no-snapshot protection, open transfer isolation, new round lastApprovedAt)');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
