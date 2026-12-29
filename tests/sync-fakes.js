'use strict';

class FakeServer {
  constructor(now = 1700000000000) {
    this.now = now;
    this.main = { rev: 0, updatedAt: 0, payload: null };
    this.tracking = { rev: 0, updatedAt: 0, payload: null };
    this.calls = [];
    this.busy = 0;
    this.retryAfterMs = 1500;
    this.hooks = {};
    this.maxBytes = 9500000;
    this.teamKey = '1'.repeat(64);
  }
}

  class FakeFirebaseStore {
    constructor() {
      this.docs = new Map([
        ['allowedUsers/admin@example.test', { role: 'admin', active: true }],
        ['allowedUsers/teacher@example.test', { role: 'teacher', active: true }]
      ]);
      this.queue = Promise.resolve();
      this.nextId = 0;
      this.listeners = new Map();
    }
    adapter(email = 'admin@example.test') {
      const store = this;
      const auth = {
        currentUser: { email, uid: email, emailVerified: true,
          getIdToken: async () => 'fake-fb-token-' + email,
          reauthenticateWithPopup: async provider => {
            auth.providers.push(provider);
            if (auth.popupError) throw auth.popupError;
            return { credential: { accessToken: 'token-' + auth.providers.length } };
          } },
        providers: [],
        onAuthStateChanged(callback) { Promise.resolve().then(() => callback(auth.currentUser)); },
        getRedirectResult: async () => ({}),
        signInWithPopup: async provider => auth.currentUser.reauthenticateWithPopup(provider),
        signInWithRedirect: async () => {},
        signOut: async () => { auth.currentUser = null; }
      };
      const deny = () => { const error = new Error('permission-denied'); error.code = 'permission-denied'; throw error; };
      const role = () => {
        const user = auth.currentUser;
        const entry = user && user.email && user.emailVerified && store.docs.get('allowedUsers/' + user.email.toLowerCase());
        return entry && entry.active !== false ? entry.role : null;
      };
      const isOrgTeacher = () => {
        const user = auth.currentUser;
        return Boolean(user && typeof user.email === 'string' && user.emailVerified === true &&
          /@edu-haifa\.org\.il$/i.test(user.email));
      };
      const checkRead = (path, list = false) => {
        if (auth.currentUser && path === 'transferPortal/index') return;
        if (auth.currentUser && path === 'homeroomPortal/index') return;
        if (path === 'accommodationsPortal/index' || path === 'docShareMeta/config') {
          if (role() || isOrgTeacher()) return;
          deny();
        }
        if (auth.currentUser && path === 'docShareMeta/roster') return;
        if (path === 'docShareMeta/pins') {
          if (role() || isOrgTeacher()) return;
          deny();
        }
        if (path === 'docShareMeta/idMap') {
          if (role()) return;
          deny();
        }
        if (auth.currentUser && (path === 'docShareAssignments' || path.startsWith('docShareAssignments/'))) return;
        if (auth.currentUser && !list && (path.startsWith('homeroomReports/') || path.startsWith('groupTransfers/')) &&
            store.docs.get(path)?.createdByUid === auth.currentUser.uid) return;
        const user = auth.currentUser, own = user && user.email && user.emailVerified && path === 'allowedUsers/' + user.email.toLowerCase();
        if (path.startsWith('allowedUsers') ? !(own && !list) && role() !== 'admin' : !role()) deny();
      };
      const checkWrite = (path, next, old) => {
        const currentRole = role();
        if (path === 'docShareMeta/config' || path === 'docShareMeta/roster' || path === 'docShareMeta/pins' || path === 'docShareMeta/idMap') {
          if (!currentRole) deny();
          return;
        }
        if (path.startsWith('docShareMeta/')) deny();
        if (path.startsWith('docShareAssignments/')) {
          const isDelete = next === undefined;
          if (currentRole) return;
          if (isOrgTeacher()) {
            if (!isDelete) return;
            if (old && typeof old.teacherEmail === 'string' &&
                old.teacherEmail.toLowerCase() === auth.currentUser.email.toLowerCase()) return;
          }
          deny();
        }
        if (path.startsWith('homeroomReports/') && !currentRole && auth.currentUser && !old) {
          const keys = (value, wanted) => value && typeof value === 'object' &&
            Object.keys(value).sort().join(',') === [...wanted].sort().join(',');
          if (keys(next, ['homeroomId', 'snapshotId', 'decisionRev', 'kind', 'reporterName', 'createdAt',
            'createdByUid', 'status', 'decisions', 'pendingStudents']) &&
            next.createdByUid === auth.currentUser.uid && next.status === 'open' &&
            ['approve', 'changes'].includes(next.kind) && typeof next.homeroomId === 'string' && next.homeroomId.length > 0 &&
            typeof next.snapshotId === 'string' && Number.isSafeInteger(next.decisionRev) && next.decisionRev >= 0 &&
            typeof next.reporterName === 'string' && next.reporterName.length >= 2 && next.reporterName.length <= 80 &&
            Number.isSafeInteger(next.createdAt) && Array.isArray(next.decisions) && next.decisions.length <= 50 &&
            Array.isArray(next.pendingStudents) && next.pendingStudents.length <= 30 &&
            next.decisions.every(d => keys(d, ['sid', 'action', 'targetClass', 'note']) &&
              /^s[0-9a-f]{16}$/.test(d.sid) && ['transfer', 'unassigned_inquiry', 'left_school'].includes(d.action) &&
              typeof d.targetClass === 'string' && typeof d.note === 'string' && d.note.length <= 200) &&
            next.pendingStudents.every(p => keys(p, ['name', 'note']) && typeof p.name === 'string' &&
              p.name.length > 0 && p.name.length <= 150 && typeof p.note === 'string' && p.note.length <= 200) &&
            (next.kind === 'approve' ? !next.decisions.length && !next.pendingStudents.length :
              next.decisions.length + next.pendingStudents.length > 0)) return;
          deny();
        }
        if (path.startsWith('groupTransfers/') && !currentRole && auth.currentUser) {
          if (!old && next?.status === 'pending' && next.emailed === false &&
              next.createdByUid === auth.currentUser.uid && next.id === path.split('/')[1] &&
              ['swap', 'remove', 'add'].includes(next.action) && next.appliedAt === null && next.emailedAt === null) return;
          if (old && next && old.createdByUid === auth.currentUser.uid &&
              ['pending', 'partial'].includes(old.status) && next.status === 'cancelled' &&
              [...new Set([...Object.keys(old), ...Object.keys(next)])].every(key =>
                key === 'status' || JSON.stringify(old[key]) === JSON.stringify(next[key]))) return;
          deny();
        }
        if (!currentRole) deny();
        if (path.startsWith('allowedUsers/')) {
          if (currentRole !== 'admin') deny();
          if (path === 'allowedUsers/' + auth.currentUser.email.toLowerCase() &&
              (!next || next.role !== 'admin' || next.active === false)) deny();
        }
        if (path === 'config/rules' && currentRole !== 'admin' &&
            ['accommodationsSheetId', 'accommodationsSheetName'].some(key => next?.[key] !== old?.[key])) deny();
      };
      const snapshot = (path, data) => ({ id: path.split('/').pop(), ref: doc(path), exists: data !== undefined,
        metadata: { fromCache: false }, data: () => {
          if (data === undefined) return undefined;
          const result = structuredClone(data);
          if (path.startsWith('syncLog/') && result.at) result.at = { toMillis: () => result.atMillis };
          return result;
        } });
      const doc = path => ({
        id: path.split('/').pop(), path,
        async get() { checkRead(path); return snapshot(path, store.docs.get(path)); },
        onSnapshot(options, callback, onError) {
          if (typeof options === 'function') { onError = callback; callback = options; }
          return listen(path, () => { checkRead(path); callback(snapshot(path, store.docs.get(path))); }, onError);
        },
        async set(value, options) { write(path, value, options && options.merge); },
        async update(value) { if (!store.docs.has(path)) throw new Error('not-found'); write(path, value, true); },
        async delete() { write(path, undefined, false); }
      });
      const write = (path, value, merge) => {
        const old = store.docs.get(path);
        const next = value === undefined ? undefined : merge ? { ...old, ...value } : value;
        checkWrite(path, next, old);
        if (next === undefined) store.docs.delete(path);
        else store.docs.set(path, structuredClone(path.startsWith('syncLog/') ? { ...next, atMillis: Date.now() } : next));
        for (const key of [path, path.split('/')[0]])
          for (const listener of store.listeners.get(key) || []) Promise.resolve().then(listener);
      };
      const listen = (key, callback, onError) => {
        if (!store.listeners.has(key)) store.listeners.set(key, new Set());
        const listeners = store.listeners.get(key);
        const listener = () => {
          if (!listeners.has(listener)) return;
          try { callback(); }
          catch (error) { if (onError) onError(error); else throw error; }
        };
        listeners.add(listener);
        Promise.resolve().then(listener);
        return () => listeners.delete(listener);
      };
      const collection = name => ({
        doc: id => doc(name + '/' + (id || 'auto' + (++store.nextId))),
        where: (field, op, values) => {
          if (!['in', '=='].includes(op)) throw new Error('Unsupported fake query');
          const filter = result => {
            const docs = result.docs.filter(doc => op === 'in' ? values.includes(doc.data()[field]) : values === doc.data()[field]);
            return { ...result, docs, forEach: fn => docs.forEach(fn) };
          };
          return {
            get: async () => filter(await collection(name).get()),
            onSnapshot(options, next, error) {
              if (typeof options === 'function') { error = next; next = options; }
              return collection(name).onSnapshot(result => next(filter(result)), error);
            }
          };
        },
        async add(value) {
          const ref = doc(name + '/auto' + (++store.nextId));
          await ref.set(value);
          return ref;
        },
        orderBy(field, direction) {
          return { limit: count => {
            const filter = result => {
              const time = value => value?.toMillis?.() ?? value;
              const docs = result.docs.filter(doc => doc.data()[field] !== undefined)
                .sort((a, b) => (direction === 'desc' ? -1 : 1) *
                  (time(a.data()[field]) > time(b.data()[field]) ? 1 : time(a.data()[field]) < time(b.data()[field]) ? -1 : 0))
                .slice(0, count);
              return { ...result, docs, forEach: fn => docs.forEach(fn) };
            };
            return {
              get: async () => filter(await collection(name).get()),
              onSnapshot(options, next, error) {
                if (typeof options === 'function') { error = next; next = options; }
                return collection(name).onSnapshot(result => next(filter(result)), error);
              }
            };
          } };
        },
        onSnapshot(options, callback, onError) {
          if (typeof options === 'function') { onError = callback; callback = options; }
          return listen(name, () => {
            checkRead(name, true);
            const docs = [...store.docs].filter(([path]) => path.startsWith(name + '/'))
              .map(([path, value]) => snapshot(path, value));
            callback({ docs, metadata: { fromCache: false }, forEach: fn => docs.forEach(fn) });
          }, onError);
        },
        async get() {
          checkRead(name, true);
          const docs = [...store.docs].filter(([path]) => path.startsWith(name + '/')).map(([path, value]) => snapshot(path, value));
          return { docs, forEach: fn => docs.forEach(fn) };
        }
      });
      const db = {
        collection,
        batch() {
          const writes = [];
          return {
            set: (ref, value, options) => writes.push([ref.path, value, Boolean(options && options.merge)]),
            delete: ref => writes.push([ref.path, undefined, false]),
            commit: async () => {
              for (const [path, value, merge] of writes) {
                const old = store.docs.get(path);
                checkWrite(path, merge ? { ...old, ...value } : value, old);
              }
              for (const [path, value, merge] of writes) write(path, value, merge);
            }
          };
        },
        runTransaction(fn) {
          const operation = store.queue.then(async () => {
            const writes = [];
            const tx = { get: ref => ref.get(), set: (ref, value, options) => writes.push([ref.path, value, options && options.merge]),
              update: (ref, value) => writes.push([ref.path, value, true]), delete: ref => writes.push([ref.path, undefined, false]) };
            const result = await fn(tx);
            for (const [path, value, merge] of writes) write(path, value, merge);
            return result;
          });
          store.queue = operation.catch(() => {});
          return operation;
        }
      };
      return { auth, db, createGoogleProvider: () => ({
        scopes: [], addScope(scope) { this.scopes.push(scope); },
        setCustomParameters(params) { this.params = params; }
      }), serverTimestamp: () => true };
    }
  }

  class FakeSheets {
    constructor() { this.calls = []; this.status = 200; this.publicStatus = 200; this.values = []; }
    async fetch(url, options = {}) {
      if (url.startsWith('https://docs.google.com/spreadsheets/d/') && url.includes('/gviz/tq?')) {
        this.calls.push({ url, options });
        const status = this.publicStatus;
        return { ok: status === 200, status, text: async () => '/*O_o*/\ngoogle.visualization.Query.setResponse(' +
          JSON.stringify({ status: 'ok', table: { rows: this.values.map(row => ({
            c: row.map(value => value == null ? null : { v: value, f: String(value) })
          })) } }) + ');' };
      }
      if (!url.startsWith('https://sheets.googleapis.com/v4/spreadsheets')) throw new Error('Unexpected network request');
      this.calls.push({ url, options });
      const status = this.status;
      this.status = 200;
      if (status !== 200) return { ok: false, status, json: async () => ({}) };
      if (url.includes('/values/')) return { ok: true, status, json: async () => ({ values: this.values }) };
      if (url.endsWith(':batchUpdate')) return { ok: true, status, json: async () => ({}) };
      return { ok: true, status, json: async () => ({
        spreadsheetId: 'created-id', spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/created-id/edit'
      }) };
    }
  }
FakeServer.prototype.request = async function (body, signal) {
    this.calls.push(structuredClone(body));
    if (this.hooks[body.action]) await this.hooks[body.action](body, signal);
    if (signal && signal.aborted) throw new DOMException('Aborted', 'AbortError');
    const reply = value => ({ ...value, proto: 2, serverTime: this.now });
    if (this.busy > 0) {
      this.busy--;
      return reply({ ok: false, error: 'busy', retryAfterMs: this.retryAfterMs });
    }
    if (body.action === 'meta') return reply({ ok: true, rev: this.main.rev, updatedAt: this.main.updatedAt,
      trackingRev: this.tracking.rev, trackingUpdatedAt: this.tracking.updatedAt, teamKey: this.teamKey });
    const tracking = body.action === 'pullTracking' || body.action === 'pushTracking';
    const doc = tracking ? this.tracking : this.main;
    const rev = tracking ? 'trackingRev' : 'rev';
    if (body.action === 'pull' || body.action === 'pullTracking')
      return reply({ ok: true, [rev]: doc.rev, updatedAt: doc.updatedAt, payload: structuredClone(doc.payload), teamKey: this.teamKey });
    if (body.action === 'push' || body.action === 'pushTracking') {
      const base = tracking ? body.baseTrackingRev : body.baseRev;
      if (base !== doc.rev) return reply({ ok: false, error: 'conflict', conflict: true, [rev]: doc.rev, updatedAt: doc.updatedAt });
      if (!body.payload || body.payload.enc !== 'aes2' || !body.payload.salt || !body.payload.iv || !body.payload.data ||
          (body.payload.z !== undefined && body.payload.z !== 'gzip')) return reply({ ok: false, error: 'invalid_envelope' });
      if (JSON.stringify({ rev: doc.rev + 1, updatedAt: this.now, payload: body.payload }).length > this.maxBytes)
        return reply({ ok: false, error: 'payload_too_large' });
      doc.rev++;
      doc.updatedAt = this.now;
      doc.payload = structuredClone(body.payload);
      return reply({ ok: true, [rev]: doc.rev, updatedAt: doc.updatedAt });
    }
    return reply({ ok: false, error: 'unknown_action' });
  };
FakeServer.prototype.hold = function (action) {
    let release, entered;
    const waiting = new Promise(resolve => { release = resolve; });
    const started = new Promise(resolve => { entered = resolve; });
    this.hooks[action] = async () => { delete this.hooks[action]; entered(); await waiting; };
    return { started, release };
  };
