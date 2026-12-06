/* סנכרון Firebase עם מיזוג מבוסס גרסאות ושמירה מקומית. */

function sanitizeState(s) {
  const obj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  if (!obj(s) || s.app !== 'schoolDashboard') throw new Error('קובץ / תמונת מצב לא תקינים');
  const text = v => typeof v === 'string' ? v : '';
  const number = v => typeof v === 'number' && Number.isFinite(v) ? v : 0;
  const id = v => typeof v === 'string' || typeof v === 'number' ? Util.normId(v) : '';
  const clean = v => {
    if (Array.isArray(v)) return v.map(clean);
    if (obj(v)) return Object.fromEntries(Object.entries(v)
      .filter(([k, value]) => value !== undefined && !['__proto__', 'prototype', 'constructor'].includes(k))
      .map(([k, value]) => [k, k === 'tz' ? id(value) : clean(value)]));
    return v === null || ['string', 'boolean'].includes(typeof v) || (typeof v === 'number' && Number.isFinite(v)) ? v : null;
  };
  const result = clean(s);
  const bools = new Set(['isTeacher', 'derived', 'hidden', 'isException']);
  const numbers = new Set(['score', 'weight', 'declaredCount', 'updatedAt']);
  for (const key of ['rosterData', ...Config.DATASET_KEYS]) {
    const entry = s[key];
    if (entry === undefined) { delete result[key]; continue; }
    if (entry === null) { result[key] = null; continue; }
    if (!obj(entry) || !Array.isArray(entry.data)) throw new Error(`מבנה נתונים לא תקין: ${key}`);
    const rows = entry.data.filter(obj).map(row => {
      const rec = {};
      for (const [field, value] of Object.entries(row)) {
        if (['__proto__', 'prototype', 'constructor'].includes(field)) continue;
        if (field === 'tz') rec.tz = id(value);
        else if (bools.has(field)) rec[field] = value === true;
        else if (numbers.has(field)) rec[field] = typeof value === 'number' && Number.isFinite(value) ? value : null;
        else if (field === 'cls' && obj(value)) rec.cls = {
          kind: ['num', 'pass', 'none', 'fail'].includes(value.kind) ? value.kind : 'none',
          ...(value.block === true ? { block: true } : {}),
          ...(value.exempt === true ? { exempt: true } : {}),
          ...(typeof value.num === 'number' && Number.isFinite(value.num) ? { num: value.num } : {})
        };
        else if (typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))) rec[field] = field === 'scoreRaw' ? value : String(value);
      }
      return rec;
    }).filter(row => row.tz || (key === 'groupsData' && row.isTeacher));
    result[key] = {
      data: key === 'rosterData' ? Config.normalizeRosterRows(rows).rows : rows,
      fileName: text(entry.fileName), uploadedAt: number(entry.uploadedAt),
      ...(key === 'rosterData' ? { ignoredIds: Array.isArray(entry.ignoredIds) ? entry.ignoredIds.map(id).filter(Boolean) : [] } : {})
    };
  }
  const records = (source, convert) => Object.fromEntries(Object.entries(obj(source) ? source : {})
    .filter(([tz, value]) => id(tz) && obj(value)).map(([tz, value]) => [id(tz), convert(value, id(tz))]));
  if (s.rosterOverrides !== undefined) result.rosterOverrides = records(s.rosterOverrides, (v, tz) => ({
    tz, grade: Util.GRADE_KEYS.includes(v.grade) ? v.grade : '',
    homeroom: text(v.homeroom), track: Config.TRACKS.includes(v.track) ? v.track : '',
    hidden: v.hidden === true, ...(v.manual === true ? { manual: true } : {}),
    name: text(v.name), note: text(v.note).slice(0, 200), updatedAt: number(v.updatedAt)
  }));
  if (s.ghostClasses !== undefined) {
    result.ghostClasses = Object.fromEntries(Object.entries(obj(s.ghostClasses) ? s.ghostClasses : {})
      .map(([k, v]) => {
        if (!obj(v) || ['__proto__', 'prototype', 'constructor'].includes(k)) return null;
        const p = Util.parseClass(v.grade || '', v.classKey || k);
        if (!p.classKey || !Util.GRADE_KEYS.includes(p.gradeKey)) return null;
        return [p.classKey, { classKey: p.classKey, grade: p.gradeKey, dormant: v.dormant === true, updatedAt: number(v.updatedAt) }];
      }).filter(Boolean));
  }
  if (s.studentMeta !== undefined) result.studentMeta = records(s.studentMeta, v => ({
    isException: v.isException === true,
    overrideStatus: Config.OVERRIDE_STATUSES.some(status => status.value === v.overrideStatus) ? v.overrideStatus : '',
    trackOverride: Config.TRACKS.includes(v.trackOverride) ? v.trackOverride : '',
    reason: text(v.reason), note: text(v.note),
    ...(obj(v.subjectLevels) ? { subjectLevels: Object.fromEntries(Object.entries(v.subjectLevels)
      .filter(([key, value]) => /^[a-zA-Z0-9_-]+$/.test(key) && typeof value === 'string' && /^\d+$/.test(value))) } : {})
  }));
  for (const [key, type] of [['classNicknames', 'string'], ['specialEdClasses', 'boolean'], ['rosterMismatchDismissed', 'string'], ['classReviews', 'boolean']]) {
    if (s[key] === undefined) continue;
    result[key] = Object.fromEntries(Object.entries(obj(s[key]) ? s[key] : {})
      .filter(([k, v]) => !['__proto__', 'prototype', 'constructor'].includes(k) && typeof v === type)
      .map(([k, v]) => [key === 'rosterMismatchDismissed' ? id(k) : k, v]).filter(([k]) => k));
  }
  if (s.accommodationClusters !== undefined) result.accommodationClusters = Config.normalizeAccommodationClusters(s.accommodationClusters);
  if (s.tracking !== undefined) result.tracking = Tracking.normalize(s.tracking);
  return result;
}

class SyncEngine {
  constructor({ transport, clock, timers, stateAdapter, crypto, onConflict, notify, protocolHandled = false }) {
    this.transport = transport;
    this.clock = clock;
    this.timers = timers;
    this.adapter = stateAdapter;
    this.crypto = crypto;
    this.onConflict = onConflict;
    this.notify = notify;
    this.protocolHandled = protocolHandled;
    this.samples = [];
    this.skewMs = 0;
    this.main = { rev: 0, base: null, gen: 0, dirty: false };
    this.tracking = { rev: 0, gen: 0, dirty: false };
    this.legacyTracking = null;
    this.conflictRev = null;
  }
  serverNow() { return this.clock.now() + this.skewMs; }
  assertCurrent() {
    if (this.adapter.assertCurrent) this.adapter.assertCurrent();
  }
  async request(body) {
    this.assertCurrent();
    if (this.protocolHandled) {
      const result = await this.transport(body);
      this.assertCurrent();
      return result;
    }
    const delays = [0, 2000, 5000, 15000, 30000];
    for (let attempt = 0; attempt < delays.length; attempt++) {
      const controller = new AbortController(), started = this.clock.now();
      let timeout;
      const expired = new Promise((resolve, reject) => {
        timeout = this.timers.setTimeout(() => {
          controller.abort();
          const error = new Error('זמן ההמתנה לשרת הענן הסתיים');
          error.name = 'AbortError';
          reject(error);
        }, 30000);
      });
      let response;
      try { response = await Promise.race([this.transport(body, controller.signal), expired]); }
      finally { this.timers.clearTimeout(timeout); }
      this.assertCurrent();
      const received = this.clock.now();
      if (!response || response.proto !== 2) throw new Error('שרת הענן לא עודכן לגרסה הנדרשת');
      if (!Number.isFinite(response.serverTime)) throw new Error('זמן השרת אינו תקין');
      this.samples.push(response.serverTime + (received - started) / 2 - received);
      if (this.samples.length > 5) this.samples.shift();
      const sorted = [...this.samples].sort((a, b) => a - b);
      const middle = Math.floor(sorted.length / 2);
      this.skewMs = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
      if (response.error === 'busy') {
        if (attempt === delays.length - 1) throw new Error('שרת הענן עסוק');
        if (!Number.isFinite(response.retryAfterMs) || response.retryAfterMs < 0) throw new Error('זמן ההמתנה מהשרת אינו תקין');
        await new Promise(resolve => this.timers.setTimeout(resolve, Math.max(response.retryAfterMs, delays[attempt])));
        this.assertCurrent();
        continue;
      }
      if (!response.ok && !response.conflict) {
        const error = new Error(response.error || 'שרת הענן דחה את הבקשה');
        error.code = response.error;
        throw error;
      }
      return response;
    }
  }
  async open(payload) {
    const value = await this.crypto.open(payload);
    this.assertCurrent();
    return value;
  }
  async seal(value, options) {
    const payload = await this.crypto.seal(value, options);
    this.assertCurrent();
    return payload;
  }
  markDirty(kind) {
    const stream = this[kind];
    stream.gen++;
    stream.dirty = true;
  }
  snapshot(value) { return JSON.parse(SyncMerge.canon(value)); }
  async syncTracking() {
    for (let attempt = 0; attempt < 5; attempt++) {
      const remote = await this.request({ action: 'pullTracking' });
      if (!Number.isSafeInteger(remote.trackingRev) || remote.trackingRev < 0) throw new Error('גרסת המעקב מהשרת אינה תקינה');
      const initial = remote.trackingRev === 0 && remote.payload === null;
      const empty = { app: 'schoolDashboardTracking', v: 1, tracking: {}, work: {} };
      if (!remote.payload && !initial) throw new Error('קובץ המעקב בענן ריק');
      const doc = remote.payload ? SyncMerge.normalizeTrackingDoc(await this.open(remote.payload)) : empty;
      let local = this.snapshot(this.adapter.getTracking());
      if (initial && this.legacyTracking) {
        local = SyncMerge.mergeTrackingDoc(local, { ...empty, tracking: this.legacyTracking });
      }
      const merged = SyncMerge.mergeTrackingDoc(doc, local);
      this.adapter.setTracking(merged);
      this.tracking.rev = remote.trackingRev;
      const bootstrap = initial && SyncMerge.canon(merged) !== SyncMerge.canon(empty);
      if (!this.tracking.dirty && !bootstrap) return 'current';
      if (bootstrap) this.tracking.dirty = true;
      const gen = this.tracking.gen;
      const snapshot = this.snapshot(this.adapter.getTracking());
      const payload = await this.seal(snapshot, { compress: true });
      const result = await this.request({ action: 'pushTracking', baseTrackingRev: this.tracking.rev, payload });
      if (result.conflict) continue;
      if (!Number.isSafeInteger(result.trackingRev) || result.trackingRev <= this.tracking.rev)
        throw new Error('גרסת המעקב לאחר שמירה אינה תקינה');
      this.tracking.rev = result.trackingRev;
      this.legacyTracking = null;
      if (gen === this.tracking.gen) this.tracking.dirty = false;
      this.notify({ trackingRev: result.trackingRev });
      return result;
    }
    throw new Error('סנכרון המעקב נכשל לאחר מספר ניסיונות. השינויים נשמרו מקומית.');
  }
  async syncMain({ push = false, choice } = {}) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const startGen = this.main.gen;
      const response = await this.request({ action: 'pull' });
      if (!Number.isSafeInteger(response.rev) || response.rev < 0) throw new Error('גרסת הקובץ הראשי אינה תקינה');
      const remote = response.payload ? this.adapter.normalizeMain(await this.open(response.payload)) : null;
      if (remote && remote.tracking !== undefined) this.legacyTracking = remote.tracking;
      if (remote) delete remote.tracking;
      if (startGen !== this.main.gen) return 'pending';
      const local = this.snapshot(this.adapter.getMain());
      let applied = false;
      if (remote) {
        const base = this.main.base || (this.main.dirty ? { app: 'schoolDashboard' } : local);
        const result = this.main.dirty ? SyncMerge.mergeMain(base, local, remote, choice) : { merged: remote, X: [] };
        if (result.X.length && (!choice || this.conflictRev !== response.rev)) {
          this.conflictRev = response.rev;
          this.onConflict({ ...response, units: result.X });
          return 'kept-local';
        }
        const validation = this.adapter.validateMain(result.merged, base);
        if (validation) {
          this.conflictRev = response.rev;
          this.onConflict({ ...response, units: result.X, validation });
          return 'kept-local';
        }
        this.conflictRev = null;
        if (SyncMerge.changedUnits(local, result.merged).length) {
          if (await this.adapter.setMain(result.merged) === 'kept-local' || startGen !== this.main.gen) return 'pending';
          applied = true;
        }
        this.main.base = remote;
        this.main.dirty = SyncMerge.changedUnits(remote, this.adapter.getMain()).length > 0;
      } else {
        this.main.base = { app: 'schoolDashboard' };
      }
      this.main.rev = response.rev;
      if (!push || !this.main.dirty) return remote ? (applied ? 'applied' : 'current') : 'empty';
      const gen = this.main.gen;
      const snapshot = this.snapshot(this.adapter.getMain());
      const payload = await this.seal(snapshot);
      const saved = await this.request({ action: 'push', baseRev: this.main.rev, payload });
      if (saved.conflict) { choice = undefined; continue; }
      if (!Number.isSafeInteger(saved.rev) || saved.rev <= this.main.rev) throw new Error('גרסת הקובץ לאחר שמירה אינה תקינה');
      this.main.base = snapshot;
      this.main.rev = saved.rev;
      if (gen === this.main.gen) this.main.dirty = false;
      this.notify({ rev: saved.rev });
      return saved;
    }
    throw new Error('סנכרון הקובץ הראשי נכשל לאחר מספר ניסיונות. השינויים נשמרו מקומית.');
  }
}

class FirebaseTransport {
  constructor(adapter) {
    this.db = adapter.db;
    this.overrides = {};
    this.rosterData = undefined;
  }
  ref(collection, id) { return this.db.collection(collection).doc(id); }
  async readStream(tracking = false) {
    const metaRef = this.ref('snapshots', tracking ? 'tracking_meta' : 'meta');
    for (let attempt = 0; attempt < 5; attempt++) {
      const metaDoc = await metaRef.get({ source: 'server' });
      if (!metaDoc.exists) {
        if (!tracking) this.overrides = {};
        return { rev: 0, updatedAt: 0, payload: null };
      }
      const meta = metaDoc.data();
      if (!Number.isSafeInteger(meta.rev) || meta.rev < 1 ||
          !Number.isSafeInteger(meta.chunkCount) || meta.chunkCount < 1 || meta.chunkCount > 400 ||
          typeof meta.snapshotId !== 'string') throw new Error('תמונת הענן אינה תקינה');
      const prefix = tracking ? 'tracking_chunk_' : 'chunk_';
      const [chunks, config, overrides] = await Promise.all([
        Promise.all(Array.from({ length: meta.chunkCount }, (_, i) =>
          this.ref('snapshots', prefix + i).get({ source: 'server' }))),
        tracking ? null : this.ref('config', 'rules').get({ source: 'server' }),
        tracking ? null : this.db.collection('overrides').get({ source: 'server' })
      ]);
      const confirmed = await metaRef.get({ source: 'server' });
      if (!confirmed.exists || confirmed.data().snapshotId !== meta.snapshotId || confirmed.data().rev !== meta.rev) continue;
      if (chunks.some(doc => !doc.exists || doc.data().snapshotId !== meta.snapshotId ||
          typeof doc.data().data !== 'string') ||
          (!tracking && (!config.exists || config.data().snapshotId !== meta.snapshotId)))
        throw new Error('חסרים מקטעים בתמונת הענן. הנתונים המקומיים נשמרו.');
      const bytes = chunks.map(doc => atob(doc.data().data)).join('');
      const data = Uint8Array.from(bytes, c => c.charCodeAt(0));
      let payload;
      try { payload = JSON.parse(new TextDecoder().decode(data)); }
      catch (error) { throw new Error('תמונת הענן אינה תקינה'); }
      if (!tracking) {
        let settings;
        try { settings = JSON.parse(config.data().state); }
        catch (error) { throw new Error('הגדרות הענן אינן תקינות'); }
        const values = Object.create(null);
        overrides.forEach(doc => {
          const value = doc.data().value;
          if (!value || typeof value !== 'object' || Array.isArray(value) || !/^[A-Z0-9]+$/.test(doc.id))
            throw new Error('רשומת שיבוץ ידני בענן אינה תקינה');
          if (Object.keys(value).length) values[doc.id] = value;
        });
        this.overrides = values;
        this.rosterData = payload.rosterData;
        payload = { ...settings, ...payload, rosterOverrides: values };
      }
      return { rev: meta.rev, updatedAt: meta.updatedAt, payload };
    }
    throw new Error('הנתונים בענן משתנים ללא הרף. יש לנסות שוב.');
  }
  async writeStream(payload, baseRev, email, tracking = false, displayName = '') {
    const metaRef = this.ref('snapshots', tracking ? 'tracking_meta' : 'meta');
    const prefix = tracking ? 'tracking_chunk_' : 'chunk_';
    const snapshotId = this.db.collection('snapshots').doc().id;
    let data = payload, settings, nextOverrides;
    if (!tracking) {
      const { rosterData, groupsData, sadinData, bagrutData, rosterOverrides, ...rest } = payload;
      data = { rosterData, groupsData, sadinData, bagrutData };
      settings = JSON.stringify(rest);
      nextOverrides = rosterOverrides || {};
      if (new TextEncoder().encode(settings).length > 800000)
        throw new Error('הגדרות הענן גדולות מדי לשמירה');
    }
    const bytes = new TextEncoder().encode(JSON.stringify(data));
    if (bytes.length > 7000000) throw new Error('הנתונים גדולים מדי לשמירה אטומית בענן');
    const chunks = [];
    for (let i = 0; i < bytes.length; i += 500000) {
      const part = bytes.subarray(i, i + 500000);
      let binary = '';
      for (let j = 0; j < part.length; j += 16384) binary += String.fromCharCode(...part.subarray(j, j + 16384));
      chunks.push(btoa(binary));
    }
    if (!chunks.length) chunks.push('');
    const changed = tracking ? [] : [...new Set([...Object.keys(this.overrides), ...Object.keys(nextOverrides)])]
      .filter(id => SyncMerge.canon(this.overrides[id]) !== SyncMerge.canon(nextOverrides[id]));
    const updatedAt = Date.now();
    const rosterChanged = !tracking && SyncMerge.canon(this.rosterData) !== SyncMerge.canon(data.rosterData);
    const reconcileRoster = rosterChanged && Array.isArray(data.rosterData?.data);
    const auditDocs = reconcileRoster ? await this.db.collection('homeroomSignoffs').get({ source: 'server' }) : null;
    const overrideDocs = reconcileRoster ? await this.db.collection('overrides').get({ source: 'server' }) : null;
    const signoffIds = [...new Set([...(auditDocs ? auditDocs.docs.map(doc => doc.id) : []),
      ...(reconcileRoster ? data.rosterData.data.map(row => row.homeroom) : [])])];
    const incoming = new Map((reconcileRoster ? data.rosterData.data : []).map(row => [Util.normId(row.tz), row]));
    const ids = [...new Set([...changed, ...(overrideDocs ? overrideDocs.docs.map(doc => doc.id) : [])])];
    const result = await this.db.runTransaction(async tx => {
      const doc = await tx.get(metaRef);
      const current = doc.exists ? doc.data() : { rev: 0, chunkCount: 0 };
      if (current.rev !== baseRev) return { conflict: true };
      const records = await Promise.all(ids.map(id => tx.get(this.ref('overrides', id))));
      const signoffs = await Promise.all(signoffIds.map(id => tx.get(this.ref('homeroomSignoffs', id))));
      const overrideWrites = [];
      ids.forEach((id, i) => {
        const old = records[i].exists ? records[i].data() : {};
        let value = { ...(changed.includes(id) ? (nextOverrides[id] || {}) : (old.value || {})) };
        const row = incoming.get(id);
        if (row && value.homeroom === row.homeroom) {
          value.homeroom = '';
          if (value.grade === row.grade) value.grade = '';
          if (!value.grade && !value.homeroom && !value.track && !value.hidden && !value.note && !value.manual)
            value = {};
        }
        const leftResolved = reconcileRoster && old.homeroomStatus === 'left_school' && !incoming.has(id);
        if (!changed.includes(id) && !leftResolved && SyncMerge.canon(value) === SyncMerge.canon(old.value || {})) return;
        const next = { ...old, value, homeroom: value.homeroom || '',
          ...(leftResolved ? { homeroomStatus: null } : {}), updatedAt, updatedBy: email,
          updatedByName: displayName || (old.updatedBy === email ? old.updatedByName || '' : '') };
        overrideWrites.push({ id, next: Object.keys(value).length || next.homeroomStatus ? next : null });
      });
      const signoffWrites = [];
      signoffs.forEach((doc, i) => {
        if (!doc.exists || !Array.isArray(doc.data().pendingStudents)) return;
        const pendingStudents = HomeroomAudit.pendingOpen(doc.data().pendingStudents, data.rosterData?.data || []);
        if (pendingStudents.length !== doc.data().pendingStudents.length)
          signoffWrites.push({ id: signoffIds[i], pendingStudents,
            updatedByName: displayName || (doc.data().updatedBy === email ? doc.data().updatedByName || '' : '') });
      });
      if (!Number.isSafeInteger(current.chunkCount) || current.chunkCount < 0 || current.chunkCount > 400 ||
          chunks.length + Math.max(0, current.chunkCount - chunks.length) + overrideWrites.length + signoffWrites.length + 2 > 500)
        throw new Error('יותר מדי שינויים לשמירה אחת. הנתונים נשמרו מקומית.');
      chunks.forEach((value, i) => tx.set(this.ref('snapshots', prefix + i), { snapshotId, data: value }));
      for (let i = chunks.length; i < current.chunkCount; i++) tx.delete(this.ref('snapshots', prefix + i));
      if (!tracking) {
        tx.set(this.ref('config', 'rules'), { snapshotId, state: settings }, { merge: true });
        overrideWrites.forEach(({ id, next }) => {
          const ref = this.ref('overrides', id);
          if (next) tx.set(ref, next); else tx.delete(ref);
        });
        signoffWrites.forEach(({ id, pendingStudents, updatedByName }) => {
          tx.update(this.ref('homeroomSignoffs', id), { pendingStudents, updatedAt, updatedBy: email, updatedByName });
        });
      }
      tx.set(metaRef, { snapshotId, chunkCount: chunks.length, rev: baseRev + 1, updatedAt,
        ...(!tracking ? { rosterSnapshotId: rosterChanged ? snapshotId : (current.rosterSnapshotId || current.snapshotId || snapshotId) } : {}) });
      return { rev: baseRev + 1, updatedAt };
    });
    if (!tracking && !result.conflict) this.rosterData = data.rosterData;
    return result;
  }
  async updateHomeroom(studentId, patch, email, displayName = '') {
    if (!/^[A-Z0-9]+$/.test(studentId) || Util.normId(studentId) !== studentId ||
        !patch || Object.keys(patch).some(key => !['homeroom', 'homeroomStatus'].includes(key)) ||
        ('homeroomStatus' in patch && ![null, 'unassigned_inquiry', 'left_school'].includes(patch.homeroomStatus)))
      throw new Error('שינוי מצבת אינו תקין');
    const target = 'homeroom' in patch ? Util.parseClass('', patch.homeroom) : null;
    if (target && (!target.classKey || !Util.GRADE_KEYS.includes(target.gradeKey)))
      throw new Error('כיתת היעד אינה תקינה');
    return this.db.runTransaction(async tx => {
      const metaRef = this.ref('snapshots', 'meta'), ref = this.ref('overrides', studentId);
      const [metaDoc, doc] = await Promise.all([tx.get(metaRef), tx.get(ref)]);
      if (!metaDoc.exists) throw new Error('יש לסנכרן מצבת לפני שינוי כיתה');
      const old = doc.exists ? doc.data() : {}, updatedAt = Date.now();
      const raw = this.rosterData?.data?.find(row => Util.normId(row.tz) === studentId);
      const source = old.value?.homeroom || raw?.homeroom;
      const classIds = [...new Set([source, target?.classKey].filter(Boolean))];
      const signoffs = await Promise.all(classIds.map(id => tx.get(this.ref('homeroomSignoffs', id))));
      const value = { ...(old.value || {}) };
      if (target) Object.assign(value, { tz: studentId, homeroom: target.classKey, grade: target.gradeKey, updatedAt });
      const next = { ...old, value, ...patch, ...(target ? { homeroom: target.classKey } : {}),
        updatedAt, updatedBy: email, updatedByName: displayName || (old.updatedBy === email ? old.updatedByName || '' : '') };
      tx.set(ref, next);
      tx.update(metaRef, { rev: metaDoc.data().rev + 1, updatedAt });
      signoffs.forEach((signoff, i) => {
        if (signoff.exists) tx.update(this.ref('homeroomSignoffs', classIds[i]), {
          status: 'pending', updatedAt, updatedBy: email,
          updatedByName: displayName || (signoff.data().updatedBy === email ? signoff.data().updatedByName || '' : '')
        });
      });
    });
  }
  async updateSignoff(homeroomId, payload, email, displayName = '') {
    const parsed = Util.parseClass('', homeroomId);
    if (parsed.classKey !== homeroomId || !Util.GRADE_KEYS.includes(parsed.gradeKey) ||
        !payload || typeof payload !== 'object' || Array.isArray(payload))
      throw new Error('פרטי אישור הכיתה אינם תקינים');
    if (payload.pendingStudent && (typeof payload.pendingStudent.name !== 'string' ||
        !payload.pendingStudent.name.trim() || payload.pendingStudent.name.length > 150 ||
        String(payload.pendingStudent.note || '').length > 200 ||
        (payload.pendingStudent.tz && !Util.normId(payload.pendingStudent.tz))))
      throw new Error('פרטי החניך החסר אינם תקינים');
    return this.db.runTransaction(async tx => {
      const ref = this.ref('homeroomSignoffs', homeroomId);
      const [doc, meta] = await Promise.all([tx.get(ref), tx.get(this.ref('snapshots', 'meta'))]);
      if (!meta.exists) throw new Error('יש לסנכרן מצבת לפני אישור כיתה');
      const old = doc.exists ? doc.data() : {};
      const snapshotId = meta.data().rosterSnapshotId || meta.data().snapshotId;
      if ((payload.status === 'approved' || payload.pendingStudent) && payload.snapshotId !== snapshotId)
        throw new Error('מצבת המשו״ב השתנתה. יש לבדוק את הכיתה מחדש');
      if (payload.expectedRev !== undefined && payload.expectedRev !== meta.data().rev)
        throw new Error('שיוכי המצבת השתנו. יש לבדוק את הכיתה מחדש');
      let next = { ...old, ...payload, updatedAt: Date.now(), updatedBy: email,
        updatedByName: displayName || (old.updatedBy === email ? old.updatedByName || '' : '') };
      delete next.expectedRev;
      if (payload.pendingStudent) {
        next.pendingStudents = [...(old.pendingStudents || []), {
          ...payload.pendingStudent, reportedBy: email, addedByName: displayName || payload.pendingStudent.addedByName || ''
        }];
        delete next.pendingStudent;
        next.status = 'pending';
      }
      if (payload.status === 'approved') {
        next.approvedBy = email;
        next.approvedAt = Date.now();
      }
      tx.set(ref, next);
    });
  }
  async request(body, email, displayName = '') {
    if (body.action === 'meta') {
      const [main, tracking] = await Promise.all([
        this.ref('snapshots', 'meta').get({ source: 'server' }),
        this.ref('snapshots', 'tracking_meta').get({ source: 'server' })
      ]);
      return { rev: main.exists ? main.data().rev : 0, trackingRev: tracking.exists ? tracking.data().rev : 0 };
    }
    if (body.action === 'pull' || body.action === 'pullTracking') {
      const tracking = body.action === 'pullTracking';
      const result = await this.readStream(tracking);
      return tracking ? { ...result, trackingRev: result.rev } : result;
    }
    if (body.action === 'push' || body.action === 'pushTracking') {
      const tracking = body.action === 'pushTracking';
      const result = await this.writeStream(body.payload, tracking ? body.baseTrackingRev : body.baseRev, email, tracking, displayName);
      return tracking && !result.conflict ? { ...result, trackingRev: result.rev } : result;
    }
    throw new Error('פעולת הענן אינה נתמכת');
  }
}

const HomeroomAudit = {
  name(row) { return row.name || [row.firstName, row.lastName].filter(Boolean).join(' '); },
  normalizedName(row) {
    return Util.norm(this.name(row)).replace(/[\u0591-\u05C7]/g, '').toLowerCase();
  },
  pendingOpen(pending, rows) {
    const ids = new Set(rows.map(row => Util.normId(row.tz)));
    const names = new Map();
    rows.forEach(row => {
      const name = this.normalizedName(row);
      if (name) names.set(name, (names.get(name) || 0) + 1);
    });
    return pending.filter(student => student.tz ? !ids.has(Util.normId(student.tz)) :
      names.get(this.normalizedName(student)) !== 1);
  },
  reportClassLabel(classKey) {
    const name = Config.getHomeroomDisplayName(classKey);
    if (!classKey) return name;
    const parsed = Util.parseClass('', classKey);
    const short = parsed.classKey ? `${Util.gl(parsed.gradeKey)}${parsed.num}` : classKey;
    const normalized = Util.norm(name), prefix = Util.norm(short);
    if (normalized === prefix) return short;
    if ([' ', '—', '–', '-'].some(separator => normalized.startsWith(prefix + separator))) return name;
    return `${short} — ${name}`;
  },
  reporterName(email, savedName, teamNames) {
    return String(savedName || '').trim() || teamNames[String(email || '').trim().toLowerCase()] || email || '';
  },
  report(rows, overrides, signoffs, teamNames = {}) {
    const result = [];
    const names = { ...teamNames };
    const remember = (email, name) => {
      const key = String(email || '').trim().toLowerCase();
      if (key && name && !names[key]) names[key] = name;
    };
    Object.values(overrides).forEach(doc => remember(doc.updatedBy, doc.updatedByName));
    Object.values(signoffs).forEach(signoff => {
      remember(signoff.updatedBy, signoff.updatedByName);
      (signoff.pendingStudents || []).forEach(student =>
        remember(student.reportedBy || student.addedBy, student.addedByName || student.reportedByName));
    });
    rows.forEach(row => {
      const doc = overrides[row.tz] || {}, target = doc.value?.homeroom || row.homeroom;
      const sourceLabel = this.reportClassLabel(row.homeroom);
      const reporter = this.reporterName(doc.updatedBy, doc.updatedByName, names);
      if (target !== row.homeroom)
        result.push(['העברת כיתה', this.name(row), row.tz, sourceLabel, this.reportClassLabel(target), '', reporter]);
      if (['left_school', 'unassigned_inquiry'].includes(doc.homeroomStatus))
        result.push([doc.homeroomStatus === 'left_school' ? 'עזב בית ספר' : 'לא אצלי — טעון בירור',
          this.name(row), row.tz, sourceLabel,
          doc.homeroomStatus === 'left_school' ? 'עזב בית ספר' : 'לא ידוע — טעון בירור', '', reporter]);
    });
    Object.entries(signoffs).forEach(([cls, signoff]) => {
      this.pendingOpen(signoff.pendingStudents || [], rows).forEach(student =>
        result.push(['חניך חדש', student.name, student.tz || '', 'טרם נקלט במשו״ב', this.reportClassLabel(cls), student.note || '',
          this.reporterName(student.reportedBy || student.addedBy || signoff.updatedBy,
            student.addedByName || student.reportedByName, names)]));
    });
    return result;
  }
};

const CloudSync = {
  _meta: {},
  status: { kind: 'locked', text: '', updatedAt: 0 },
  _suppress: 0,
  _timer: null,
  _maxTimer: null,
  _revision: 0,
  /* גרסת הענן שהלשונית הזו עצמה סנכרנה לאחרונה; localStorage משותף לכל הלשוניות ולכן אינו משמש לבדיקת דריסה */
  _tabRev: 0,
  _settingsRevision: 0,
  _ready: false,
  _wiping: false,
  _requestController: null,
  _queue: Promise.resolve(),
  _identity: null,
  _isAdmin: false,
  _engine: null,
  _work: {},
  _samples: [],
  skewMs: 0,
  _channel: null,
  _metaTimer: null,
  _operationSettings: null,
  _failure: null,
  _offline: navigator.onLine === false,
  _retryAttempt: 0,
  _retryTimer: null,
  _retryAt: 0,
  _saving: false,
  _pushing: false,
  _lastSavedAt: 0,
  _migrationReady: null,
  _sheetsToken: null,
  _sheetsTokenPending: null,
  homeroomAudit: { signoffs: {}, overrides: {}, snapshotId: '', ready: false, error: '' },
  _auditUnsubscribes: [],
  _teamNames: {},
  serverNow() { return Date.now() + this.skewMs; },
  currentUserDisplayName() {
    return String(this._firebase?.auth.currentUser?.displayName || this._teamNames[this.identity()?.email] || '').trim();
  },

  _setAdmin(value) {
    if (this._isAdmin === value) return;
    this._isAdmin = value;
    window.dispatchEvent(new CustomEvent('sd:cloud-admin'));
  },
  _clearPushTimers() {
    clearTimeout(this._timer);
    clearTimeout(this._maxTimer);
    this._timer = null;
    this._maxTimer = null;
  },
  _clearRetry() {
    clearTimeout(this._retryTimer);
    this._retryTimer = null;
    this._retryAt = 0;
  },
  _retryNow() {
    this._clearRetry();
    if (!this.configured() || this._wiping || this._failure?.fatal) return;
    const operation = this.hasUnpublished() ? this.pushCloudState({ auto: true }) : this.checkCloudMeta();
    operation.catch(error => console.error('cloud retry', error));
  },
  _scheduleRetry() {
    if (this._retryTimer || this._wiping || !this.configured() || this._failure?.fatal) return;
    const delays = [2000, 5000, 15000, 30000];
    const delay = Math.round(delays[Math.min(this._retryAttempt++, delays.length - 1)] * (0.8 + Math.random() * 0.4));
    this._retryAt = Date.now() + delay;
    this._retryTimer = setTimeout(() => { this._retryTimer = null; this._retryNow(); }, delay);
  },
  _recordFailure(error) {
    if (this._wiping) return;
    const fatal = ['permission-denied', 'unauthenticated'].includes(error.code);
    this._failure = { message: error.message, code: error.code || '', fatal };
    if (['unavailable', 'deadline-exceeded', 'resource-exhausted'].includes(error.code)) this._scheduleRetry();
    this.emitStatus();
  },
  meta() {
    const m = this._meta;
    const mainDirty = this._engine ? this._engine.main.dirty : !!m?.dirty && !m?.trackingOnly;
    const trackingDirty = this._engine ? this._engine.tracking.dirty : !!m?.dirty && m?.trackingOnly === true;
    return { syncedAt: Number(m?.syncedAt) || 0, dirty: mainDirty || trackingDirty, trackingOnly: !mainDirty && trackingDirty,
      rev: Number.isSafeInteger(m?.rev) && m.rev >= 0 ? m.rev : 0 };
  },
  _setMeta(m) {
    this._meta = { ...this._meta, ...m };
  },
  hasUnpublished() { return !!this.meta().dirty; },

  async beginBatch() {
    if (this._batchActive) throw new Error('כבר מתבצעת קליטת אצווה');
    this._batchActive = true;
    this._clearPushTimers();
    this._clearRetry();
    await this._queue;
  },
  async endBatch() {
    if (!this._batchActive) throw new Error('אין אצוות קליטה פעילה');
    this._batchActive = false;
    if (!this.hasUnpublished()) return 'current';
    if (!this.configured() || this._wiping || this._failure?.fatal) return 'deferred';
    const result = await this.pushCloudState({ auto: true });
    await this.recordSyncLog('import', result === 'kept-local' ? 'conflict' : 'ok');
    return result;
  },

  markDirty({ tracking = false } = {}) {
    if (this._suppress) return;
    this._revision++;
    this._engine.markDirty(tracking ? 'tracking' : 'main');
    this._persistDirty();
    this.emitStatus();
    this._schedulePush();
  },
  _schedulePush() {
    if (!this._batchActive && !this._suppress && !this._wiping && this.configured() && this.hasUnpublished() &&
        !this._retryTimer && !this._failure?.fatal && !this._offline &&
        (this.status.kind !== 'conflict' || this._engine.tracking.dirty)) {
      clearTimeout(this._timer);
      const push = () => {
        this._clearPushTimers();
        this.pushCloudState({ auto: true }).catch(e => {
        console.error('cloud push', e);
        window.dispatchEvent(new CustomEvent('sd:cloud-auto-error', { detail: { error: e && e.message } }));
        });
      };
      this._timer = setTimeout(push, 3000);
      if (this._maxTimer === null) this._maxTimer = setTimeout(push, 15000);
    }
  },
  _persistDirty() {
    this._setMeta({ dirty: this.hasUnpublished(), trackingOnly: !this._engine.main.dirty && this._engine.tracking.dirty });
  },
  _enqueue(fn) {
    const operation = this._queue.then(() => {
      if (this._wiping) throw new Error('הסנכרון חסום בזמן מחיקת הנתונים המקומיים');
      return fn();
    });
    this._queue = operation.catch(e => console.error('cloud sync', e));
    return operation;
  },
  _conflict(remote) {
    this._clearPushTimers();
    this.emitStatus({ text: 'משתמשת אחרת עדכנה את הנתונים' });
    window.dispatchEvent(new CustomEvent('sd:cloud-conflict', { detail: remote }));
    return 'kept-local';
  },
  async checkCloudMeta() {
    if (this._batchActive) return 'deferred';
    if (this._failure?.fatal) return;
    return this._enqueue(async () => {
      await this._migrationReady;
      try {
        const remote = await this._post({ action: 'meta' });
        if (!this._ready || remote.rev > this._engine.main.rev || remote.trackingRev > this._engine.tracking.rev) {
          await this._pullCloudState();
          this._schedulePush();
        }
        this._failure = null;
        this._retryAttempt = 0;
        this._clearRetry();
        this.emitStatus();
        this._schedulePush();
      } catch (e) {
        this._recordFailure(e);
        throw e;
      }
    });
  },
  /* ---------- בניית מצב מלא וטעינתו ---------- */
  buildState() {
    const ds = k => Config.getDataset(k);
    return {
      app: 'schoolDashboard', version: 1, schema: 2, updatedAt: Date.now(),
      rosterData: Config.getRosterEntry(),
      bagrutData: ds('bagrutData'), groupsData: ds('groupsData'), sadinData: ds('sadinData'),
      rosterOverrides: Config.data.rosterOverrides,
      ghostClasses: Config.data.ghostClasses,
      classReviews: Config.data.classReviews,
      studentMeta: Config.data.traineeExceptions,
      customQuestionnaires: Config.rulesForGrade('12'),
      cohortProfiles: Config.data.cohortProfiles, gradeCohortMap: Config.data.gradeCohortMap,
      classNicknames: Config.data.classNicknames, specialEdClasses: Config.data.specialEdClasses,
      accommodationClusters: Config.data.accommodationClusters,
      rosterMismatchDismissed: Config.data.rosterMismatchDismissed,
      fileTimestamps: Object.fromEntries(['masterRoster', ...Config.DATASET_KEYS].map(k => {
        const e = k === 'masterRoster' ? Config.getRosterEntry() : ds(k);
        return [k, e ? { uploadedAt: e.uploadedAt || 0, fileName: e.fileName || '' } : null];
      }))
    };
  },

  async applyState(s, { userEdit = false } = {}) {
    if (this._wiping) throw new Error('לא ניתן לטעון נתונים בזמן מחיקת ההפעלה המקומית');
    if (userEdit) { const denied = Config.requireEdit(); if (denied) throw new Error(denied.error); }
    s = sanitizeState(s);
    if (s.customQuestionnaires) {
      const err = Config.validateRules(s.customQuestionnaires);
      if (err) throw new Error(`כללי הזכאות בתמונת המצב לא תקינים: ${err}`);
    }
    if (s.cohortProfiles) {
      const list = Array.isArray(s.cohortProfiles) ? s.cohortProfiles : Object.values(s.cohortProfiles || {});
      const bad = list.find(p => p && p.rules && Config.validateRules(p.rules));
      if (bad) throw new Error(`כללי המחזור "${bad.name || bad.id}" בתמונת המצב לא תקינים: ${Config.validateRules(bad.rules)}`);
    }
    const revision = this._revision;
    const written = [];
    let committed = false;
    try {
      for (const key of Config.DATASET_KEYS) {
        if (!(key in s)) continue;
        written.push(key);
        if (s[key] === null) await Config._storeDelete(key, userEdit);
        else {
          const r = await Config._storePut(key, s[key], userEdit);
          if (!r.ok) throw new Error(r.error);
        }
        if (revision !== this._revision) return 'kept-local';
      }
      // Suppress only our synchronous commit, never user edits during IndexedDB awaits.
      if (userEdit) { const denied = Config.requireEdit(); if (denied) throw new Error(denied.error); }
      const previous = Config.data, activeCohort = Config._activeCohort;
      const savedKeys = [Config.KEYS.config, Config.KEYS.masterRoster, Config.KEYS.rosterCleared];
      const previousMemory = savedKeys.map(key => Config._memory[key]);
      const previousCache = { ...Config._cache };
      const previousIgnored = Config._ignoredCache;
      const previousTracking = typeof Tracking !== 'undefined' ? Tracking.data : null;
      this._suppress++;
      try {
        Config.data = Util.clone(previous);
        const d = Config.data;
        if (s.rosterOverrides !== undefined) d.rosterOverrides = s.rosterOverrides;
        if (s.ghostClasses !== undefined) d.ghostClasses = s.ghostClasses;
        if (s.classReviews !== undefined) d.classReviews = s.classReviews;
        if (s.studentMeta !== undefined) d.traineeExceptions = s.studentMeta;
        if (s.classNicknames !== undefined) d.classNicknames = s.classNicknames;
        if (s.specialEdClasses !== undefined) d.specialEdClasses = s.specialEdClasses;
        if (s.accommodationClusters !== undefined) d.accommodationClusters = s.accommodationClusters;
        if (s.rosterMismatchDismissed !== undefined) d.rosterMismatchDismissed = s.rosterMismatchDismissed;
        Config.applyCohortState(s.cohortProfiles, s.gradeCohortMap, s.customQuestionnaires);
        Config._syncQuestionnaires();
        const saved = Config._write(Config.KEYS.config, Config.data);
        if (!saved.ok) throw new Error(saved.error);
        Config.emit('config-changed');
        if (s.rosterData !== undefined) {
          if (s.rosterData === null) {
            delete Config._memory[Config.KEYS.masterRoster];
            Config._memory[Config.KEYS.rosterCleared] = true;
          } else {
            const w = Config._write(Config.KEYS.masterRoster, s.rosterData);
            if (!w.ok) throw new Error(w.error);
            Config._memory[Config.KEYS.rosterCleared] = false;
          }
          Config._cache.masterRoster = s.rosterData;
          Config._ignoredCache = new Set(s.rosterData?.ignoredIds || []);
        }
        for (const key of written) Config._cache[key] = s[key];
        Config._cache = { ...Config._cache };
        Config._invalidateRoster();
        if (s.tracking !== undefined) Tracking.accept(Tracking.mergeTracking(Tracking.data, s.tracking));
        committed = true;
        return 'applied';
      } catch (e) {
        Config.data = previous;
        Config.rev++;
        Config._activeCohort = activeCohort;
        Config._cache = previousCache;
        Config._ignoredCache = previousIgnored;
        if (previousTracking) Tracking.data = previousTracking;
        savedKeys.forEach((key, i) => {
          if (previousMemory[i] === undefined) delete Config._memory[key];
          else Config._memory[key] = previousMemory[i];
        });
        Config._invalidateRoster();
        throw e;
      } finally { this._suppress--; }
    } finally {
      if (!committed && !this._wiping) {
        // The cache still holds the latest local edits, including edits made while awaiting.
        for (const key of written) {
          let current;
          do {
            current = Config.getDataset(key);
            if (current) {
              const r = await Config._storePut(key, current);
              if (!r.ok) throw new Error(`שחזור הנתונים המקומיים נכשל: ${r.error}`);
            } else await Config._storeDelete(key);
          } while (current !== Config.getDataset(key));
        }
      }
    }
  },

  pushCloudState(opts = {}) {
    if (this._batchActive) {
      if (opts.auto) return Promise.resolve('deferred');
      return Promise.reject(new Error('הסנכרון יוכל להתבצע לאחר סיום קליטת האצווה'));
    }
    return this._enqueue(async () => {
      await Config.ready;
      if (opts.auto && (!this.configured() || !this.hasUnpublished())) return 'current';
      return this._syncCloud({ push: true, choice: opts.force ? 'local' : undefined });
    });
  },
  syncHomeroomNames() {
    if (!this.configured() || this._batchActive || this._offline || navigator.onLine === false || this._failure?.fatal)
      return Promise.resolve('deferred');
    return this.pushCloudState({ auto: true });
  },
  pullCloudState(opts = {}) {
    if (this._batchActive) return Promise.reject(new Error('לא ניתן לטעון מהענן בזמן קליטת אצווה'));
    return this._enqueue(async () => {
      await Config.ready;
      return this._syncCloud({ choice: opts.force ? 'remote' : undefined });
    });
  },
  _pullCloudState() { return this._syncCloud(); },
  async _syncCloud({ push = false, choice } = {}) {
    await this._migrationReady;
    this._clearPushTimers();
    this._clearRetry();
    const settings = this._settingsRevision;
    this._operationSettings = settings;
    const blocked = this.status.kind === 'conflict' && !choice;
    this._saving = true;
    this._pushing = push || this._engine.tracking.dirty;
    this._failure = null;
    this.emitStatus();
    try {
      let trackingResult;
      if (this._engine.main.base !== null) trackingResult = await this._engine.syncTracking();
      const result = blocked ? 'kept-local' : await this._engine.syncMain({ push, choice });
      if (settings !== this._settingsRevision) throw new Error('החיבור השתנה במהלך הסנכרון');
      if (trackingResult === undefined) trackingResult = await this._engine.syncTracking();
      if (settings !== this._settingsRevision) throw new Error('החיבור השתנה במהלך הסנכרון');
      if (result !== 'kept-local' && result !== 'pending') this._ready = true;
      this._tabRev = this._engine.main.rev;
      this._persistDirty();
      const updatedAt = this.serverNow();
      this._setMeta({ rev: this._tabRev, syncedAt: updatedAt });
      if (typeof result === 'object' || typeof trackingResult === 'object')
        this._lastSavedAt = Number((typeof result === 'object' ? result : trackingResult).updatedAt) || updatedAt;
      this._failure = null;
      this._retryAttempt = 0;
      this._saving = false;
      this._pushing = false;
      this.emitStatus();
      this._schedulePush();
      try { await this.recordSyncLog(push ? 'sync' : 'pull', result === 'kept-local' ? 'conflict' : 'ok'); }
      catch (error) {
        console.error('Firebase sync log', error);
        window.dispatchEvent(new CustomEvent('sd:cloud-auto-error', { detail: { error: `רישום יומן הסנכרון נכשל: ${error.message}` } }));
      }
      return result === 'pending' ? 'current' : result;
    } catch (e) {
      this._saving = false;
      this._pushing = false;
      if (settings === this._settingsRevision) this._recordFailure(e);
      if (!this._wiping) this._persistDirty();
      if (this.configured()) {
        try { await this.recordSyncLog(push ? 'sync' : 'pull', 'error'); }
        catch (logError) { console.error('Firebase sync log', logError); }
      }
      throw e;
    } finally {
      this._operationSettings = null;
    }
  },

  importBackup(text) {
    if (this._batchActive) return Promise.reject(new Error('לא ניתן לשחזר גיבוי בזמן קליטת אצווה'));
    return this._enqueue(() => this._importBackup(text));
  },
  async _importBackup(text) {
    await Config.ready;
    let s;
    try { s = JSON.parse(text); } catch (e) { throw new Error('קובץ JSON לא תקין'); }
    if (s && (s.enc === 'aes2' || s.enc === 'aes1'))
      throw new Error('גיבוי מוצפן ישן אינו נתמך. יש לבחור גיבוי JSON רגיל.');
    const denied = Config.requireEdit(); if (denied) throw new Error(denied.error);
    if (this._wiping) throw new Error('השחזור בוטל בזמן מחיקת ההפעלה המקומית');
    const LEGACY_KEYS = ['masterRoster', 'bagrutRules', 'cohortProfiles', 'classNicknames', 'specialEdClasses', 'rosterOverrides', 'traineeExceptions', 'mappingProfiles'];
    const isFull = s && typeof s === 'object' && !Array.isArray(s) && ('fileTimestamps' in s || 'studentMeta' in s || 'rosterData' in s);
    if (s && typeof s === 'object' && !Array.isArray(s) && !isFull && LEGACY_KEYS.some(k => k in s)) {
      await Config.importJSON(JSON.stringify(s), { silent: true });
      this.markDirty();
      await this.recordSyncLog('import', 'ok');
      return 'legacy';
    }
    if (await this.applyState(s, { userEdit: true }) === 'kept-local') throw new Error('בוצעו שינויים בזמן השחזור. הנתונים המקומיים נשמרו; יש לנסות שוב.');
    this.markDirty();
    if (s.tracking !== undefined) this.markDirty({ tracking: true });
    if (s.mappingProfiles && typeof s.mappingProfiles === 'object' && !Array.isArray(s.mappingProfiles)) {
      const denied = Config.requireEdit(); if (denied) throw new Error(denied.error);
      const saved = Config._write(Config.MAPPING_KEY, s.mappingProfiles);
      if (!saved.ok) throw new Error(saved.error);
      Config.mappingProfiles = s.mappingProfiles;
    }
    await this.recordSyncLog('import', 'ok');
    return 'full';
  },

  async wipeLocalSession() {
    this._suppress++;
    this._clearPushTimers();
    this._wiping = true;
    window.dispatchEvent(new CustomEvent('sd:cloud-wipe'));
    Config._sessionClosing = true;
    await this.signOutGoogle();
    this._revision++;
    this._settingsRevision++;
    this._tabRev = 0;
    this._requestController?.abort();
    // Drain in-flight/queued work before deletion so late responses cannot restore data.
    await this._queue;
    await Config.ready;
    const dashboardKeys = new Set([...Object.keys(Config.KEYS), ...Object.values(Config.KEYS)]);
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key && (key.startsWith('sd.') || key.startsWith('schoolDashboard.') || dashboardKeys.has(key))) localStorage.removeItem(key);
    }
    localStorage.removeItem('apiToken');
    sessionStorage.clear();
    if (Config._idb) { Config._idb.close(); Config._idb = null; }
    if (typeof indexedDB !== 'undefined') {
      await new Promise((resolve, reject) => {
        const request = indexedDB.deleteDatabase('schoolDashboard');
        request.onsuccess = () => resolve();
        request.onerror = () => reject(new Error('מחיקת מסד הנתונים המקומי נכשלה'));
        request.onblocked = () => reject(new Error('מחיקת מסד הנתונים נחסמה; יש לסגור לשוניות אחרות ולנסות שוב'));
      });
    }
    Config._cache = {};
    Config._memory = {};
    Config.data = Config.defaults();
    Config.mappingProfiles = {};
    Config._ignoredCache = null;
    Config._invalidateRoster();
    Tracking.data = {};
    this._work = {};
    this._meta = {};
    this._samples = [];
    this.skewMs = 0;
    this._engine = null;
    location.reload();
  },

  getWork() {
    const identity = this.identity();
    if (!identity) throw new Error('יש להתחבר עם Google כדי לקרוא נתוני עבודה');
    const email = identity.email.toLowerCase();
    return Util.clone(this._work[email] || { pins: {}, deferred: {} });
  },
  setWork(field, tz, on) {
    const denied = Config.requireEdit();
    if (denied) throw new Error(denied.error);
    if (!['pins', 'deferred'].includes(field) || typeof on !== 'boolean') throw new Error('עדכון נתוני עבודה אינו תקין');
    const identity = this.identity(), id = Tracking.idKey(tz);
    if (!identity || !id) throw new Error('חסרים משתמש או מזהה חניך');
    const email = identity.email.toLowerCase(), work = this.getWork();
    const previous = work[field][id];
    work[field][id] = { on, at: Math.max(this.serverNow(), previous ? previous.at + 1 : 0) };
    this._work = { ...this._work, [email]: work };
    this.markDirty({ tracking: true });
    return Util.clone(work);
  },
  _validateMergedMain(state, base) {
    const clean = sanitizeState(state);
    if (clean.customQuestionnaires) {
      const error = Config.validateRules(clean.customQuestionnaires);
      if (error) return error;
    }
    for (const profile of Object.values(clean.cohortProfiles || {})) {
      if (profile && profile.rules) {
        const error = Config.validateRules(profile.rules);
        if (error) return error;
      }
    }
    const removed = Object.keys(base.ghostClasses || {}).filter(key => !(key in (clean.ghostClasses || {})));
    if (!removed.length) return '';
    const overrides = clean.rosterOverrides || {};
    const rows = clean.rosterData?.data || [];
    const seen = new Set(rows.map(row => Util.normId(row.tz)));
    const active = rows.some(row => {
      const override = overrides[Util.normId(row.tz)];
      return !Util.isJunior(row.grade) && !override?.hidden && removed.includes(override?.homeroom || row.homeroom);
    }) || Object.entries(overrides).some(([id, override]) =>
      !seen.has(id) && !override.hidden && override.grade && removed.includes(override.homeroom));
    return active ? 'לא ניתן למחוק כיתת רפאים המשויכת לחניכים פעילים' : '';
  },
  _createEngine() {
    const initialMeta = this.meta();
    const engine = new SyncEngine({
      transport: body => this._post(body),
      clock: { now: () => Date.now() },
      timers: { setTimeout, clearTimeout },
      protocolHandled: true,
      crypto: { seal: (value, options) => this.seal(value, options), open: value => this.open(value) },
      stateAdapter: {
        assertCurrent: () => {
          if (this._operationSettings !== this._settingsRevision || this._wiping)
            throw new Error('החיבור השתנה במהלך הסנכרון');
        },
        getMain: () => this.buildState(),
        normalizeMain: state => sanitizeState(state),
        validateMain: (state, base) => this._validateMergedMain(state, base),
        setMain: async state => {
          const result = await this.applyState(state);
          if (result === 'applied') window.dispatchEvent(new CustomEvent('sd:cloud-rebased'));
          return result;
        },
        getTracking: () => ({ app: 'schoolDashboardTracking', v: 1, tracking: Tracking.data, work: this._work }),
        setTracking: doc => {
          Tracking.accept(doc.tracking);
          this._work = doc.work;
          window.dispatchEvent(new CustomEvent('sd:cloud-work'));
        }
      },
      onConflict: detail => this._conflict(detail),
      notify: message => { if (this._channel) this._channel.postMessage(message); }
    });
    engine.main.dirty = initialMeta.dirty && !initialMeta.trackingOnly;
    engine.tracking.dirty = initialMeta.trackingOnly;
    return engine;
  },
  identity() { return this._identity; },
  isAdmin() { return !!this._identity && this._isAdmin; },
  configured() { return !!(this._firebase && this._identity); },
  url() { return this._firebase ? 'firebase' : ''; },
  passcode() { return ''; },
  async seal(value) { return value; },
  async open(value) { return value; },
  teamJoinLink() { return location.origin + location.pathname; },

  emitStatus() {
    const conflict = this._engine && this._engine.conflictRev !== null;
    const failure = this._failure;
    this.status = {
      kind: this._wiping || !this._firebase ? 'locked' : !this._identity ? 'auth' :
        this._offline || navigator.onLine === false ? 'offline' : failure?.fatal ? 'fatal' :
        conflict ? 'conflict' : failure ? 'error' : this._saving ? 'saving' :
        !this._ready ? 'locked' : this.hasUnpublished() ? 'pending' : 'idle',
      text: failure?.message || '', error: failure?.message || this._authError || '',
      updatedAt: this._lastSavedAt, retryAt: this._retryAt
    };
    window.dispatchEvent(new CustomEvent('sd:cloud-status', { detail: this.status }));
  },

  async signInGoogle() {
    if (!this._firebase || this._wiping) throw new Error('שירות ההתחברות אינו זמין');
    const provider = this._firebase.createGoogleProvider();
    try { await this._firebase.auth.signInWithPopup(provider); }
    catch (error) {
      if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment'].includes(error.code))
        return this._firebase.auth.signInWithRedirect(provider);
      throw error;
    }
  },
  async _acceptFirebaseUser(user) {
    const generation = ++this._authGeneration;
    this._sheetsToken = null;
    this._sheetsTokenPending = null;
    if (this._authUnsubscribe) { this._authUnsubscribe(); this._authUnsubscribe = null; }
    this._stopHomeroomAudit();
    this._teamNames = {};
    this._identity = null;
    this._setAdmin(false);
    this._ready = false;
    this._settingsRevision++;
    this._revision++;
    if (!user || this._wiping) {
      this.emitStatus();
      window.dispatchEvent(new CustomEvent('sd:cloud-signedout'));
      return;
    }
    const email = String(user.email || '').trim().toLowerCase();
    try {
      if (!email || user.emailVerified !== true) throw new Error('נדרש חשבון Google עם כתובת מייל מאומתת');
      const doc = await this._firebase.db.collection('allowedUsers').doc(email).get({ source: 'server' });
      if (generation !== this._authGeneration || this._wiping) return;
      if (!doc.exists || doc.data().active === false) {
        this._authError = 'כתובת המייל עדיין אינה מורשית. יש לפנות למנהל המערכת.';
        await this._firebase.auth.signOut();
        this.emitStatus();
        return;
      }
      this._identity = { email, uid: user.uid };
      this._teamNames[email] = String(user.displayName || doc.data().displayName || doc.data().name || '').trim();
      this._watchHomeroomAudit(generation);
      this._authError = '';
      this._failure = null;
      this._setAdmin(doc.data().role === 'admin');
      this._authUnsubscribe = this._firebase.db.collection('allowedUsers').doc(email).onSnapshot(snapshot => {
        if (generation !== this._authGeneration || this._wiping) return;
        if (snapshot.metadata && snapshot.metadata.fromCache) return;
        if (!snapshot.exists || snapshot.data().active === false) {
          this._authError = 'כתובת המייל עדיין אינה מורשית. יש לפנות למנהל המערכת.';
          this.signOutGoogle().catch(error => console.error('Firebase sign out', error));
        } else this._setAdmin(snapshot.data().role === 'admin');
      }, error => {
        this._recordFailure(error);
      });
      this.emitStatus();
      window.dispatchEvent(new CustomEvent('sd:cloud-auth'));
    } catch (error) {
      if (generation !== this._authGeneration) return;
      this._authError = error.message || 'לא ניתן לבדוק הרשאה לחשבון';
      console.error('Firebase authentication', error);
      try { await this._firebase.auth.signOut(); }
      catch (signOutError) { console.error('Firebase sign out', signOutError); }
      this.emitStatus();
    }
  },
  async signOutGoogle() {
    this._authGeneration++;
    this._sheetsToken = null;
    this._sheetsTokenPending = null;
    if (this._authUnsubscribe) { this._authUnsubscribe(); this._authUnsubscribe = null; }
    this._stopHomeroomAudit();
    this._teamNames = {};
    this._clearPushTimers();
    this._clearRetry();
    this._identity = null;
    this._setAdmin(false);
    this._ready = false;
    this._revision++;
    this._settingsRevision++;
    this.emitStatus();
    window.dispatchEvent(new CustomEvent('sd:cloud-signedout'));
    if (this._firebase) await this._firebase.auth.signOut();
  },
  renderGoogleButton(element) {
    if (!element || !this._firebase) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-ghost';
    button.style.width = '100%';
    button.textContent = 'המשך באמצעות Google';
    button.addEventListener('click', () => {
      this.signInGoogle().catch(error => {
        this._authError = error.message || 'ההתחברות עם Google נכשלה';
        this.emitStatus();
      });
    });
    element.replaceChildren(button);
  },
  async _post(body) {
    const identity = this.identity(), revision = this._settingsRevision;
    if (this._wiping || !identity || !this._transport) throw new Error('נדרשת התחברות עם Google');
    const result = await this._transport.request(body, identity.email, this.currentUserDisplayName());
    if (this._wiping || identity !== this.identity() || revision !== this._settingsRevision)
      throw new Error('החיבור השתנה במהלך הסנכרון');
    this._offline = false;
    return result;
  },
  async askAi() { throw new Error('שירות ה-AI אינו זמין זמנית עד לפיתוח חלופה.'); },
  async requestSheetsAccessToken(opts = {}) {
    const identity = this.identity(), revision = this._settingsRevision;
    if (!this.configured()) throw new Error('יש להתחבר עם Google כדי להשתמש בגיליונות');
    if (!opts.forceConsent && this._sheetsToken && this._sheetsToken.email === identity.email && this._sheetsToken.expires > Date.now())
      return this._sheetsToken.value;
    if (this._sheetsTokenPending) return this._sheetsTokenPending;
    const operation = (async () => {
      const user = this._firebase.auth.currentUser;
      if (!user || !user.email) throw new Error('יש להתחבר עם Google כדי להשתמש בגיליונות');
      const provider = new firebase.auth.GoogleAuthProvider();
      provider.addScope('https://www.googleapis.com/auth/spreadsheets');
      provider.setCustomParameters({ login_hint: user.email, prompt: 'consent' });
      let result;
      try {
        result = await user.reauthenticateWithPopup(provider);
      } catch (error) {
        if (['auth/popup-closed-by-user', 'auth/cancelled-popup-request'].includes(error.code))
          throw new Error('חלון האישור של Google נסגר. יש לאשר גישה לגיליונות כדי להמשיך.');
        throw error;
      }
      if (identity !== this.identity() || revision !== this._settingsRevision || this._wiping)
        throw new Error('החיבור השתנה במהלך אישור הגישה לגיליונות');
      const token = result && result.credential && result.credential.accessToken;
      if (!token) throw new Error('לא התקבל אישור גישה ל-Google Sheets');
      this._sheetsToken = { value: token, email: identity.email, expires: Date.now() + 50 * 60 * 1000 };
      return token;
    })();
    this._sheetsTokenPending = operation;
    try { return await operation; }
    finally { if (this._sheetsTokenPending === operation) this._sheetsTokenPending = null; }
  },
  async _sheetsRequest(url, options = {}) {
    const identity = this.identity(), revision = this._settingsRevision;
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.requestSheetsAccessToken();
      const response = await fetch(url, { ...options, headers: { ...options.headers, Authorization: `Bearer ${token}` } });
      if ((response.status === 401 || response.status === 403) && this._sheetsToken && this._sheetsToken.value === token)
        this._sheetsToken = null;
      if (identity !== this.identity() || revision !== this._settingsRevision || this._wiping)
        throw new Error('החיבור השתנה במהלך הבקשה לגיליון');
      if (response.status === 401 && attempt === 0) {
        continue;
      }
      if (response.status === 403) throw new Error('אין הרשאת גישה לגיליון Google. יש לוודא שהגיליון משותף עם החשבון המחובר ושהרשאת Sheets אושרה.');
      if (!response.ok) throw new Error(`הבקשה ל-Google Sheets נכשלה (${response.status})`);
      return response.json();
    }
    throw new Error('אישור הגישה ל-Google Sheets פג. יש לנסות שוב.');
  },
  async getAccommodationsSheetId() {
    if (!this.configured()) throw new Error('יש להתחבר כדי לקרוא את הגדרת גיליון ההתאמות');
    const doc = await this._firebase.db.collection('config').doc('rules').get({ source: 'server' });
    return doc.exists ? doc.data().accommodationsSheetId || '' : '';
  },
  async setAccommodationsSheetId(value) {
    if (!this.isAdmin()) throw new Error('הגדרת גיליון ההתאמות זמינה למנהלים בלבד');
    let id = String(value || '').trim();
    if (/^https?:/i.test(id)) {
      let url;
      try { url = new URL(id); } catch (error) { throw new Error('כתובת הגיליון אינה תקינה'); }
      const match = url.hostname === 'docs.google.com' && /^\/spreadsheets\/d\/([a-zA-Z0-9_-]+)(?:\/|$)/.exec(url.pathname);
      if (!match || url.protocol !== 'https:') throw new Error('יש להזין קישור תקין ל-Google Sheets');
      id = match[1];
    }
    if (id && !/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('מזהה הגיליון אינו תקין');
    await this._firebase.db.collection('config').doc('rules').set({ accommodationsSheetId: id }, { merge: true });
    return id;
  },
  async fetchAccommodations(opts = {}) {
    const identity = this.identity(), revision = this._settingsRevision;
    await this.requestSheetsAccessToken(opts);
    const id = await this.getAccommodationsSheetId();
    if (identity !== this.identity() || revision !== this._settingsRevision || this._wiping)
      throw new Error('החיבור השתנה במהלך הבקשה לגיליון');
    if (!id) throw new Error('גיליון ההתאמות לא הוגדר. יש לפנות למנהל המערכת להגדרת הגיליון.');
    const range = "'יבוא נתוני משרד החינוך'!A:G";
    const result = await this._sheetsRequest(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(id)}/values/${encodeURIComponent(range)}?valueRenderOption=FORMATTED_VALUE`);
    if (!Array.isArray(result.values) && result.values !== undefined) throw new Error('נתוני גיליון ההתאמות אינם תקינים');
    const rows = (result.values || []).filter(row => Array.isArray(row) && /\d/.test(row[6] || '')).map(row => ({
      id: row[6] || '', name: row[5] || '', accommodation: row[3] || '', subjects: row[2] || '', source: row[0] || ''
    }));
    return { configured: true, rows, updatedAt: null };
  },
  async exportAnomaliesToSheet(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('נתוני הייצוא אינם תקינים');
    const text = (value, max) => String(value == null ? '' : value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').slice(0, max);
    const table = (value, width) => Array.isArray(value) && value.length <= 5000 &&
      value.every(row => Array.isArray(row) && (!width || row.length === width)) ?
      value.map(row => row.map(cell => text(cell, 2000))) : null;
    const headers = table([body.headers], 0), width = headers && headers[0].length;
    const rows = width >= 2 && width <= 12 ? table(body.rows, width) : null;
    const reference = table(body.groupReference || [], 3);
    const title = text(body.title, 150).trim(), prompt = text(body.aiPrompt, 8000);
    if (!rows || !rows.length || !reference || !title || !prompt) throw new Error('נתוני הייצוא אינם תקינים');
    const headerColor = { red: 238 / 255, green: 242 / 255, blue: 239 / 255 };
    const lastColor = { red: 253 / 255, green: 243 / 255, blue: 215 / 255 };
    const sheet = (sheetId, name, values, frozen, main) => ({
      properties: { sheetId, title: name, rightToLeft: true,
        gridProperties: { frozenRowCount: frozen ? 1 : 0, rowCount: Math.max(1000, values.length), columnCount: 26 } },
      data: [{ rowData: values.map((row, i) => ({ values: row.map((value, j) => {
        const format = { numberFormat: { type: 'TEXT' } };
        if (frozen && i === 0) { format.textFormat = { bold: true }; format.backgroundColor = headerColor; }
        if (main && j === width - 1) format.backgroundColor = lastColor;
        if ((main && j === width - 2) || !frozen) format.wrapStrategy = 'WRAP';
        if (!frozen) format.verticalAlignment = 'TOP';
        return { userEnteredValue: { stringValue: value }, userEnteredFormat: format };
      }) })) }]
    });
    const sheets = [sheet(0, 'חריגות_לטיפול', headers.concat(rows), true, true),
      sheet(1, 'הנחיה_ל_AI', [[prompt]], false, false)];
    if (reference.length) sheets.push(sheet(2, 'מפתח_קבוצות', [['מספר קבוצה', 'מקצוע', 'שם קבוצה']].concat(reference), true, false));
    const options = data => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    const created = await this._sheetsRequest('https://sheets.googleapis.com/v4/spreadsheets', options({ properties: { title }, sheets }));
    if (!created.spreadsheetId || !/^https:\/\/docs\.google\.com\/spreadsheets\/d\//.test(created.spreadsheetUrl || ''))
      throw new Error('תשובת יצירת הגיליון אינה תקינה');
    const dimensions = (sheetId, startIndex, endIndex) => ({ sheetId, dimension: 'COLUMNS', startIndex, endIndex });
    const requests = [
      { autoResizeDimensions: { dimensions: dimensions(0, 0, width) } },
      { updateDimensionProperties: { range: dimensions(0, width - 2, width - 1), properties: { pixelSize: 380 }, fields: 'pixelSize' } },
      { updateDimensionProperties: { range: dimensions(1, 0, 1), properties: { pixelSize: 700 }, fields: 'pixelSize' } }
    ];
    if (reference.length) requests.push({ autoResizeDimensions: { dimensions: dimensions(2, 0, 3) } });
    try {
      await this._sheetsRequest(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(created.spreadsheetId)}:batchUpdate`, options({ requests }));
    } catch (error) {
      throw new Error(`הגיליון נוצר אך עיצוב העמודות נכשל: ${error.message}. קישור: ${created.spreadsheetUrl}`);
    }
    return { url: created.spreadsheetUrl, spreadsheetUrl: created.spreadsheetUrl, title };
  },

  async teamRequest(body) {
    if (!this.isAdmin()) throw new Error('ניהול הצוות זמין למנהלים בלבד');
    const collection = this._firebase.db.collection('allowedUsers'), self = this.identity().email;
    const normalize = value => {
      const email = String(value || '').trim().toLowerCase();
      if (!/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(email)) throw new Error('כתובת דוא״ל אינה תקינה');
      return email;
    };
    if (body.action === 'addAllowedEmails') {
      const emails = [...new Set(String(body.emails || '').split(/[,\n;]+/).map(x => x.trim()).filter(Boolean).map(normalize))];
      if (!emails.length) throw new Error('יש להזין כתובת דוא״ל');
      for (const email of emails) {
        await this._firebase.db.runTransaction(async tx => {
          const ref = collection.doc(email), current = await tx.get(ref);
          if (!current.exists) tx.set(ref, { role: 'teacher', active: true });
          else if (current.data().active === false) tx.update(ref, { active: true });
        });
      }
    } else if (body.action === 'removeAllowedEmail') {
      const email = normalize(body.email);
      if (email === self) throw new Error('לא ניתן להסיר את החשבון המחובר');
      await collection.doc(email).delete();
    } else if (body.action === 'setAdmin') {
      const email = normalize(body.email);
      if (email === self && !body.isAdmin) throw new Error('לא ניתן להסיר את הרשאת המנהל של החשבון המחובר');
      await collection.doc(email).update({ role: body.isAdmin ? 'admin' : 'teacher' });
    } else if (body.action !== 'listAllowedEmails') throw new Error('פעולת צוות אינה נתמכת');
    const snapshot = await collection.get({ source: 'server' }), emails = [], admins = [];
    snapshot.forEach(doc => {
      if (doc.data().active === false) return;
      emails.push(doc.id);
      if (doc.data().role === 'admin') admins.push(doc.id);
      const name = String(doc.data().displayName || doc.data().name || '').trim();
      if (name) this._teamNames[doc.id.toLowerCase()] = name;
    });
    window.dispatchEvent(new CustomEvent('sd:homeroom-audit'));
    return { emails: emails.sort(), admins: admins.sort() };
  },
  async loadHomeroomSignoffs() {
    if (!this.configured()) throw new Error('יש להתחבר כדי לטעון אישורי כיתות');
    const snapshot = await this._firebase.db.collection('homeroomSignoffs').get({ source: 'server' });
    const result = {};
    snapshot.forEach(doc => { result[doc.id] = doc.data(); });
    return result;
  },
  async saveHomeroomSignoff(homeroomId, payload) {
    if (!this.configured()) throw new Error('יש להתחבר כדי לשמור אישור כיתה');
    const identity = this.identity();
    return this._enqueue(() => {
      const denied = Config.requireEdit();
      if (denied) throw new Error(denied.error);
      if (!this.configured()) throw new Error('יש להתחבר כדי לשמור אישור כיתה');
      if (identity !== this.identity()) throw new Error('החשבון השתנה במהלך השמירה');
      if (this._batchActive || this._engine.main.dirty || !this._ready || !this.homeroomAudit.ready ||
          this.homeroomAudit.rev > this._engine.main.rev || navigator.onLine === false)
        throw new Error('יש להשלים סנכרון לפני אישור מצבת');
      return this._transport.updateSignoff(homeroomId, payload, identity.email, this.currentUserDisplayName());
    });
  },
  async updateHomeroomOverride(studentId, patch) {
    const identity = this.identity();
    await this._enqueue(async () => {
      const denied = Config.requireEdit();
      if (denied) throw new Error(denied.error);
      if (!this.configured()) throw new Error('יש להתחבר כדי לשנות מצבת');
      if (identity !== this.identity()) throw new Error('החשבון השתנה במהלך השמירה');
      if (this._batchActive || this._engine.main.dirty || !this._ready)
        throw new Error('יש להשלים סנכרון של השינויים המקומיים לפני שינוי מצבת');
      if (navigator.onLine === false) throw new Error('שינוי מצבת דורש חיבור לרשת');
      await this._transport.updateHomeroom(Util.normId(studentId), patch, identity.email, this.currentUserDisplayName());
    });
    await this.checkCloudMeta();
  },
  _stopHomeroomAudit() {
    this._auditUnsubscribes.forEach(unsubscribe => unsubscribe());
    this._auditUnsubscribes = [];
    this.homeroomAudit = { signoffs: {}, overrides: {}, snapshotId: '', ready: false, error: '' };
    window.dispatchEvent(new CustomEvent('sd:homeroom-audit'));
  },
  _watchHomeroomAudit(generation) {
    const loaded = new Set(), state = this.homeroomAudit;
    const changed = () => {
      state.ready = loaded.size === 3 && !state.error;
      window.dispatchEvent(new CustomEvent('sd:homeroom-audit'));
    };
    const fail = error => {
      if (generation !== this._authGeneration) return;
      state.error = error.message || 'טעינת אישורי הכיתות נכשלה';
      changed();
      console.error('Homeroom audit subscription', error);
    };
    for (const name of ['homeroomSignoffs', 'overrides', 'meta']) {
      const ref = name === 'meta' ? this._firebase.db.collection('snapshots').doc('meta') : this._firebase.db.collection(name);
      this._auditUnsubscribes.push(ref.onSnapshot({ includeMetadataChanges: true }, snapshot => {
        if (generation !== this._authGeneration || snapshot.metadata?.fromCache || snapshot.metadata?.hasPendingWrites) return;
        if (name === 'meta') {
          state.snapshotId = snapshot.exists ? snapshot.data().rosterSnapshotId || snapshot.data().snapshotId : '';
          state.rev = snapshot.exists ? snapshot.data().rev : 0;
          if (this._ready && state.rev > this._engine.main.rev)
            this.checkCloudMeta().catch(error => this._recordFailure(error));
        } else {
          const values = Object.create(null);
          snapshot.forEach(doc => { values[doc.id] = doc.data(); });
          state[name === 'homeroomSignoffs' ? 'signoffs' : 'overrides'] = values;
        }
        loaded.add(name);
        changed();
      }, fail));
    }
  },
  async exportHomeroomAuditToSheet(headers, rows) {
    if (!rows.length || rows.length > 5000 || rows.some(row => row.length !== headers.length))
      throw new Error('אין פערים לייצוא או שמבנה הדוח אינו תקין');
    const title = `פערי מצבת למזכירה ${new Date().toISOString().slice(0, 10)}`;
    const created = await this._sheetsRequest('https://sheets.googleapis.com/v4/spreadsheets', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ properties: { title }, sheets: [{
        properties: { title: 'פערי_מצבת', rightToLeft: true, gridProperties: {
          frozenRowCount: 1, rowCount: Math.max(100, rows.length + 1), columnCount: headers.length } },
        data: [{ rowData: [headers, ...rows].map((row, i) => ({ values: row.map(value => ({
          userEnteredValue: { stringValue: String(value ?? '') },
          userEnteredFormat: { numberFormat: { type: 'TEXT' }, textFormat: { bold: i === 0 }, wrapStrategy: 'WRAP' }
        })) })) }]
      }] })
    });
    if (!created.spreadsheetId || !/^https:\/\/docs\.google\.com\/spreadsheets\/d\//.test(created.spreadsheetUrl || ''))
      throw new Error('תשובת יצירת הגיליון אינה תקינה');
    return created.spreadsheetUrl;
  },
  async recordSyncLog(action, status) {
    if (!this.configured()) throw new Error('יש להתחבר כדי לרשום ביומן הסנכרון');
    const started = Date.now();
    const ref = await this._firebase.db.collection('syncLog').add({
      action, status, at: this._firebase.serverTimestamp(), email: this.identity().email
    });
    const saved = await ref.get({ source: 'server' });
    const at = saved.exists && saved.data().at;
    if (!at || typeof at.toMillis !== 'function') throw new Error('שעת השרת ביומן הסנכרון אינה תקינה');
    this.skewMs = at.toMillis() - (started + Date.now()) / 2;
  },
  async loadSyncLog() {
    if (!this.configured()) throw new Error('יש להתחבר כדי לקרוא את יומן הסנכרון');
    const snapshot = await this._firebase.db.collection('syncLog').orderBy('at', 'desc').limit(20).get({ source: 'server' });
    return snapshot.docs.map(doc => {
      const entry = doc.data();
      if (!entry.at || typeof entry.at.toMillis !== 'function') throw new Error('שעת הרישום ביומן אינה תקינה');
      return { ...entry, at: entry.at.toMillis() };
    });
  },
  async exportBackup() {
    await Config.ready;
    if (this._wiping) throw new Error('לא ניתן לייצא בזמן מחיקת ההפעלה המקומית');
    const backup = { ...this.buildState(), tracking: Tracking.data, mappingProfiles: Config.mappingProfiles };
    const blob = new Blob([JSON.stringify(backup)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `school-dashboard-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  },
  init() {
    this._authGeneration = 0;
    this._migrationReady = Promise.resolve();
    this._engine = this._createEngine();
    if (typeof BroadcastChannel !== 'undefined') {
      this._channel = new BroadcastChannel('school-dashboard-firebase');
      this._channel.onmessage = event => {
        const data = event.data;
        if (!data || !this.configured() ||
            !(data.rev > this._engine.main.rev || data.trackingRev > this._engine.tracking.rev)) return;
        clearTimeout(this._metaTimer);
        this._metaTimer = setTimeout(() => {
          this.checkCloudMeta().catch(error => console.error('Firebase broadcast', error));
        }, 1000);
      };
    }
    try {
      this._firebase = window.__FIREBASE_ADAPTER__ || (() => {
        if (!window.firebase || !window.FIREBASE_CONFIG) throw new Error('טעינת Firebase נכשלה');
        const app = firebase.apps.length ? firebase.app() : firebase.initializeApp(window.FIREBASE_CONFIG);
        return { auth: app.auth(), db: app.firestore(), createGoogleProvider: () => new firebase.auth.GoogleAuthProvider(),
          serverTimestamp: () => firebase.firestore.FieldValue.serverTimestamp() };
      })();
      this._transport = new FirebaseTransport(this._firebase);
      this._firebase.auth.onAuthStateChanged(user => {
        this._acceptFirebaseUser(user).catch(error => console.error('Firebase auth state', error));
      }, error => {
        this._authError = error.message || 'אימות Google נכשל';
        this.emitStatus();
      });
      this._firebase.auth.getRedirectResult().catch(error => {
        this._authError = error.message || 'ההתחברות עם Google נכשלה';
        this.emitStatus();
      });
    } catch (error) {
      this._firebase = null;
      this._authError = error.message;
      console.error('Firebase initialization', error);
    }
    ['config-changed', 'dataset-changed', 'roster-changed', 'rules-changed', 'exceptions-changed'].forEach(name =>
      window.addEventListener(`sd:${name}`, event => {
        if (name !== 'config-changed' || !event.detail || !event.detail.localOnly) this.markDirty();
      }));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.configured())
        this.checkCloudMeta().catch(error => console.error('Firebase refresh', error));
    });
    window.addEventListener('offline', () => { this._offline = true; this.emitStatus(); });
    window.addEventListener('online', () => { this._offline = false; this.emitStatus(); this._retryNow(); });
    setInterval(() => {
      if (document.visibilityState === 'visible' && this.configured() && !this._wiping)
        this.checkCloudMeta().catch(error => console.error('Firebase polling', error));
    }, 60000);
    window.addEventListener('beforeunload', event => {
      const draft = [...document.querySelectorAll('[data-tracking-input]')].some(input => input.value.trim());
      if (!this._wiping && (this.hasUnpublished() || this._pushing || draft)) {
        event.preventDefault(); event.returnValue = '';
      }
    });
    this.emitStatus();
  }
};
CloudSync.init();