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
  result.lastMashovImportAt = typeof s.lastMashovImportAt === 'number' && Number.isFinite(s.lastMashovImportAt) && s.lastMashovImportAt > 0 ? s.lastMashovImportAt : 0;
  if (s.reconciliationDiff == null) result.reconciliationDiff = null;
  else {
    const diff = s.reconciliationDiff;
    const validItems = items => Array.isArray(items) && items.every(item => obj(item) &&
      typeof item.id === 'string' && typeof item.label === 'string' &&
      (item.grade === undefined || typeof item.grade === 'string'));
    if (!obj(diff) || !Number.isSafeInteger(diff.timestamp) || diff.timestamp <= 0 ||
        !validItems(diff.resolved) || !validItems(diff.remaining) ||
        (diff.incomplete !== undefined && typeof diff.incomplete !== 'boolean'))
      throw new Error('סיכום סגירת הפערים אינו תקין');
    const items = list => list.map(item => ({
      id: item.id, label: item.label, ...(item.grade === undefined ? {} : { grade: item.grade })
    }));
    result.reconciliationDiff = {
      resolved: items(diff.resolved), remaining: items(diff.remaining),
      timestamp: diff.timestamp, incomplete: diff.incomplete === true
    };
  }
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
  if (s.dismissedGroupAnomalies !== undefined)
    result.dismissedGroupAnomalies = Config.normalizeDismissedGroupAnomalies(s.dismissedGroupAnomalies);
  if (s.readinessDoneSubjects !== undefined)
    result.readinessDoneSubjects = Config.normalizeReadinessDoneSubjects(s.readinessDoneSubjects);
  if (s.readinessAutoHidePct !== undefined)
    result.readinessAutoHidePct = Config.normalizeReadinessAutoHidePct(s.readinessAutoHidePct);
  if (s.referenceCatalog !== undefined)
    result.referenceCatalog = Config.normalizeReferenceCatalog(s.referenceCatalog);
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
        const validation = choice === 'remote' ? '' : this.adapter.validateMain(result.merged, base);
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
    const signoffIds = [...new Set([...(auditDocs ? auditDocs.docs.map(doc => doc.id) : []),
      ...(reconcileRoster ? [...(this.rosterData?.data || []), ...data.rosterData.data].map(row => row.homeroom) : []),
      ...(reconcileRoster ? Object.keys(payload.ghostClasses || {}) : [])])];
    const ids = changed;
    const result = await this.db.runTransaction(async tx => {
      const doc = await tx.get(metaRef);
      const current = doc.exists ? doc.data() : { rev: 0, chunkCount: 0 };
      if (current.rev !== baseRev) return { conflict: true };
      const records = await Promise.all(ids.map(id => tx.get(this.ref('overrides', id))));
      const signoffs = await Promise.all(signoffIds.map(id => tx.get(this.ref('homeroomSignoffs', id))));
      const overrideWrites = [];
      ids.forEach((id, i) => {
        const old = records[i].exists ? records[i].data() : {};
        const next = { ...old, value: nextOverrides[id], updatedAt, updatedBy: email,
          updatedByName: displayName || (old.updatedBy === email ? old.updatedByName || '' : '') };
        overrideWrites.push({ id, next: Object.prototype.hasOwnProperty.call(nextOverrides, id) ? next : null });
      });
      const rows = data.rosterData?.data || [];
      const evaluated = [];
      const openIncomingTargets = new Set();
      const closedIncomingTargets = new Set();
      let closedRequests = 0;
      signoffs.forEach((doc, i) => {
        if (!doc.exists) return;
        const id = signoffIds[i], old = doc.data();
        const oldDecisions = old.decisions || {}, oldPending = old.pendingStudents || [];
        const pendingStudents = HomeroomAudit.pendingOpen(oldPending, rows);
        const decisions = HomeroomAudit.decisionsOpen(id, oldDecisions, rows);
        const closedInClass = Object.keys(oldDecisions).length - Object.keys(decisions).length +
          oldPending.length - pendingStudents.length;
        closedRequests += closedInClass;
        Object.entries(oldDecisions).forEach(([studentId, dec]) => {
          if (dec?.action === 'transfer' && dec.targetClass) {
            const targetKey = HomeroomAudit.normalizeClassKey(dec.targetClass);
            if (decisions[studentId]) openIncomingTargets.add(targetKey);
            else closedIncomingTargets.add(targetKey);
          }
        });
        evaluated.push({ id, old, oldDecisions, oldPending, pendingStudents, decisions, closedInClass });
      });
      const signoffWrites = [];
      evaluated.forEach(({ id, old, oldDecisions, oldPending, pendingStudents, decisions, closedInClass }) => {
        const ownChanged = SyncMerge.canon(decisions) !== SyncMerge.canon(oldDecisions) ||
          pendingStudents.length !== oldPending.length;
        const normId = HomeroomAudit.normalizeClassKey(id);
        const noOwnOpen = !Object.keys(decisions).length && !pendingStudents.length;
        const hasIncomingTransfer = openIncomingTargets.has(normId);
        const unlockedByIncoming = old.status !== 'approved' && (old.decisionRev || 0) > 0 && closedIncomingTargets.has(normId);
        const allResolved = old.status !== 'approved' && noOwnOpen && !hasIncomingTransfer && (closedInClass > 0 || unlockedByIncoming);
        const rosterDiff = old.status === 'approved' ? HomeroomAudit.rosterChange(id, old, rows) : null;
        const approvalResetByRoster = !!(rosterDiff && (rosterDiff.added > 0 || rosterDiff.removed > 0));
        if (ownChanged || allResolved || approvalResetByRoster) {
          const prevApprovedAt = old.lastApprovedAt || (typeof old.approvedAt === 'number' ? old.approvedAt : 0);
          signoffWrites.push({
            id, pendingStudents, decisions, decisionRev: (old.decisionRev || 0) + 1,
            updatedByName: displayName || (old.updatedBy === email ? old.updatedByName || '' : ''),
            ...(allResolved ? {
              status: 'resolved',
              resolvedAt: updatedAt,
              snapshotId
            } : {}),
            ...(approvalResetByRoster ? {
              status: 'pending',
              ...(prevApprovedAt ? { lastApprovedAt: prevApprovedAt } : {}),
              approvalResetReason: 'roster_changed',
              approvalResetAdded: rosterDiff.added || 0,
              approvalResetRemoved: rosterDiff.removed || 0,
              snapshotId
            } : {})
          });
        }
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
        signoffWrites.forEach(({ id, pendingStudents, decisions, decisionRev, updatedByName, ...resolved }) => {
          tx.update(this.ref('homeroomSignoffs', id), {
            pendingStudents, decisions, decisionRev, updatedAt, updatedBy: email, updatedByName, ...resolved
          });
        });
      }
      tx.set(metaRef, { snapshotId, chunkCount: chunks.length, rev: baseRev + 1, updatedAt,
        ...(!tracking ? {
          rosterSnapshotId: rosterChanged ? snapshotId : (current.rosterSnapshotId || current.snapshotId || snapshotId),
          ...(reconcileRoster ? { homeroomReconciliation: { at: updatedAt, closed: closedRequests } } :
            !rosterChanged && current.homeroomReconciliation ? { homeroomReconciliation: current.homeroomReconciliation } : {})
        } : {}) });
      return { rev: baseRev + 1, updatedAt };
    });
    if (!tracking && !result.conflict) this.rosterData = data.rosterData;
    return result;
  }
  async updateSignoff(homeroomId, payload, email, displayName = '', reportId = '') {
    const parsed = Util.parseClass('', homeroomId);
    if (parsed.classKey !== homeroomId || !Util.GRADE_KEYS.includes(parsed.gradeKey) ||
        !payload || typeof payload !== 'object' || Array.isArray(payload))
      throw new Error('פרטי אישור הכיתה אינם תקינים');
    if (reportId) return this.applyHomeroomReport(homeroomId, reportId, email);
    if (payload.pendingStudent && (typeof payload.pendingStudent.name !== 'string' ||
        !payload.pendingStudent.name.trim() || payload.pendingStudent.name.length > 150 ||
        String(payload.pendingStudent.note || '').length > 200 ||
        (payload.pendingStudent.tz && !Util.normId(payload.pendingStudent.tz))))
      throw new Error('פרטי החניך החסר אינם תקינים');
    const removePendingId = payload.removePendingStudentId;
    if (removePendingId !== undefined && (typeof removePendingId !== 'string' ||
        !removePendingId.trim() || removePendingId.trim() !== removePendingId || removePendingId.length > 150))
      throw new Error('מזהה החניך החסר אינו תקין');
    const decision = payload.decision;
    if (decision && (Util.normId(decision.studentId) !== decision.studentId ||
        !/^[A-Z0-9]+$/.test(decision.studentId) ||
        ![null, 'transfer', 'unassigned_inquiry', 'left_school'].includes(decision.action) ||
        (decision.note !== undefined && (typeof decision.note !== 'string' || decision.note.length > 200))))
      throw new Error('החלטת המחנך אינה תקינה');
    if (decision?.action === 'transfer') {
      const target = Util.parseClass('', decision.targetClass);
      if (target.classKey !== decision.targetClass || target.classKey === homeroomId ||
          !Util.GRADE_KEYS.includes(target.gradeKey)) throw new Error('כיתת היעד אינה תקינה');
    }
    if (payload.expectedTransferTarget !== undefined &&
        (decision?.action !== null || !decision.studentId || typeof payload.expectedTransferTarget !== 'string'))
      throw new Error('פרטי ביטול השיוך אינם תקינים');
    const approvalRoster = payload.status === 'approved' ? await this.readStream() : null;
    if (approvalRoster && !Array.isArray(approvalRoster.payload?.rosterData?.data))
      throw new Error('יש לסנכרן מצבת לפני אישור כיתה');
    return this.db.runTransaction(async tx => {
      const ref = this.ref('homeroomSignoffs', homeroomId);
      const [doc, meta] = await Promise.all([tx.get(ref), tx.get(this.ref('snapshots', 'meta'))]);
      if (!meta.exists) throw new Error('יש לסנכרן מצבת לפני אישור כיתה');
      const old = doc.exists ? doc.data() : {};
      const snapshotId = meta.data().rosterSnapshotId || meta.data().snapshotId;
      if (approvalRoster && approvalRoster.rev !== meta.data().rev)
        throw new Error('המצבת השתנתה. יש לבדוק את הכיתה מחדש');
      if ((payload.status === 'approved' || payload.pendingStudent || removePendingId !== undefined || decision) && payload.snapshotId !== snapshotId)
        throw new Error('מצבת המשו״ב השתנתה. יש לבדוק את הכיתה מחדש');
      if (payload.expectedRev !== undefined && payload.expectedRev !== meta.data().rev)
        throw new Error('שיוכי המצבת השתנו. יש לבדוק את הכיתה מחדש');
      if (payload.expectedDecisionRev !== undefined && payload.expectedDecisionRev !== (old.decisionRev || 0))
        throw new Error('החלטות המחנכים בכיתה השתנו. יש לבדוק את הכיתה מחדש');
      if (payload.expectedTransferTarget !== undefined &&
          (old.decisions?.[decision.studentId]?.action !== 'transfer' ||
           old.decisions[decision.studentId].targetClass !== payload.expectedTransferTarget))
        throw new Error('השיוך השתנה או בוטל. יש לבדוק את הכיתה מחדש');
      if (decision?.action && !this.rosterData?.data?.some(row =>
        Util.normId(row.tz) === decision.studentId && row.homeroom === homeroomId))
        throw new Error('החניך אינו בכיתה זו במצבת המשו״ב הנוכחית');
      let next = { ...old, ...payload, updatedAt: Date.now(), updatedBy: email,
        updatedByName: displayName || (old.updatedBy === email ? old.updatedByName || '' : '') };
      delete next.expectedRev;
      delete next.expectedDecisionRev;
      delete next.expectedTransferTarget;
      delete next.decision;
      delete next.removePendingStudentId;
      if (decision) {
        next.decisions = { ...(old.decisions || {}) };
        if (decision.action === null) delete next.decisions[decision.studentId];
        else next.decisions[decision.studentId] = {
          action: decision.action, targetClass: decision.action === 'transfer' ? decision.targetClass : '',
          ...(decision.note ? { note: decision.note.trim() } : {}),
          updatedAt: next.updatedAt, updatedBy: email,
          updatedByName: displayName || (old.decisions?.[decision.studentId]?.updatedBy === email ?
            old.decisions[decision.studentId].updatedByName || '' : '')
        };
        next.status = 'pending';
      }
      if (payload.pendingStudent) {
        next.pendingStudents = [...(old.pendingStudents || []), {
          ...payload.pendingStudent, reportedBy: email, addedByName: displayName || payload.pendingStudent.addedByName || ''
        }];
        delete next.pendingStudent;
        next.status = 'pending';
      }
      if (removePendingId !== undefined) {
        if (!(old.pendingStudents || []).some(student => student.id === removePendingId))
          throw new Error('החניך החסר כבר הוסר או שהדיווח השתנה. יש לרענן את הכיתה.');
        next.pendingStudents = (next.pendingStudents || []).filter(student => student.id !== removePendingId);
        next.status = 'pending';
      }
      if (decision || payload.pendingStudent || removePendingId !== undefined) next.decisionRev = (old.decisionRev || 0) + 1;
      if (payload.status === 'approved') {
        const approvedAt = Date.now();
        next.approvedBy = email;
        next.approvedAt = approvedAt;
        next.lastApprovedAt = approvedAt;
        next.approvalResetReason = '';
        next.approvalResetAdded = 0;
        next.approvalResetRemoved = 0;
        next.approvedIds = HomeroomAudit.rosterIds(homeroomId, approvalRoster.payload.rosterData.data);
      } else if (next.status === 'pending') {
        const prevApprovedAt = old.lastApprovedAt || (typeof old.approvedAt === 'number' ? old.approvedAt : 0);
        if (prevApprovedAt && !next.lastApprovedAt) next.lastApprovedAt = prevApprovedAt;
        const manualReopen = payload.status === 'pending' && old.status === 'approved' &&
          !decision && !payload.pendingStudent && removePendingId === undefined;
        next.approvalResetReason = manualReopen ? 'reopened' : '';
        next.approvalResetAdded = 0;
        next.approvalResetRemoved = 0;
      }
      tx.set(ref, next);
      return next;
    });
  }
  async applyHomeroomReport(homeroomId, reportId, email) {
    const stream = await this.readStream();
    const rows = stream.payload?.rosterData?.data;
    if (!Array.isArray(rows)) throw new Error('יש לסנכרן מצבת לפני קליטת דיווחי מחנכים');
    const byId = new Map(rows.map(row => [Util.normId(row.tz), row]));
    return this.db.runTransaction(async tx => {
      const reportRef = this.ref('homeroomReports', reportId);
      const ref = this.ref('homeroomSignoffs', homeroomId);
      const [reportDoc, doc, meta, tzMapDoc] = await Promise.all([
        tx.get(reportRef), tx.get(ref), tx.get(this.ref('snapshots', 'meta')),
        tx.get(this.ref('homeroomPrivate', 'tzMap'))
      ]);
      const map = { ...(tzMapDoc && tzMapDoc.exists && tzMapDoc.data()?.tzMap ? tzMapDoc.data().tzMap : {}) };
      if (typeof GroupTransfers !== 'undefined' && typeof GroupTransfers.legacyFnvSid === 'function') {
        for (const r of rows) {
          const tz = Util.normId(r.tz);
          if (!tz) continue;
          const legacy = GroupTransfers.legacyFnvSid(tz);
          if (legacy && !Object.prototype.hasOwnProperty.call(map, legacy)) map[legacy] = tz;
        }
      }
      if (!reportDoc.exists || reportDoc.data().status !== 'open') return { status: 'already-processed' };
      if (!meta.exists || meta.data().rev !== stream.rev)
        throw new Error('המצבת השתנתה בזמן קליטת דיווח; יש לנסות שוב');
      const report = reportDoc.data(), old = doc.exists ? doc.data() : {};
      if (report.homeroomId !== homeroomId ||
          !rows.some(row => row.homeroom === homeroomId) ||
          !['approve', 'changes'].includes(report.kind) || !Array.isArray(report.decisions) ||
          !Array.isArray(report.pendingStudents) || report.decisions.length > 50 || report.pendingStudents.length > 30 ||
          typeof report.reporterName !== 'string' || report.reporterName.trim().length < 2 ||
          report.reporterName.length > 80 || !Number.isSafeInteger(report.createdAt) ||
          !Number.isSafeInteger(report.decisionRev) || report.decisionRev < 0 ||
          (report.kind === 'approve' && (report.decisions.length || report.pendingStudents.length)) ||
          (report.kind === 'changes' && !report.decisions.length && !report.pendingStudents.length))
        throw new Error('דיווח המחנך אינו תקין');
      const snapshotId = meta.data().rosterSnapshotId || meta.data().snapshotId;
      const appliedAt = Date.now();
      if (report.kind === 'approve' &&
          (report.decisionRev !== (old.decisionRev || 0) || report.snapshotId !== snapshotId)) {
        tx.update(reportRef, { status: 'stale', appliedAt, appliedBy: email });
        return { status: 'stale' };
      }
      const reporter = report.reporterName.trim();
      const next = { ...old, snapshotId, updatedAt: appliedAt, updatedBy: email, updatedByName: reporter };
      if (report.kind === 'approve') {
        next.status = 'approved';
        next.approvedBy = email;
        next.approvedName = reporter;
        next.approvedAt = report.createdAt;
        next.lastApprovedAt = report.createdAt;
        next.approvalResetReason = '';
        next.approvalResetAdded = 0;
        next.approvalResetRemoved = 0;
        next.approvedIds = HomeroomAudit.rosterIds(homeroomId, rows);
      } else {
        const decisions = { ...(old.decisions || {}) }, used = new Set();
        for (const decision of report.decisions) {
          const id = map[decision.sid], row = byId.get(id);
          const target = Util.parseClass('', decision.targetClass);
          if (!id || !row || row.homeroom !== homeroomId || used.has(id) ||
              !['transfer', 'unassigned_inquiry', 'left_school'].includes(decision.action) ||
              typeof decision.note !== 'string' || decision.note.length > 200 ||
              typeof decision.targetClass !== 'string' ||
              (decision.action === 'transfer' && (target.classKey !== decision.targetClass ||
                target.classKey === homeroomId || !rows.some(r => r.homeroom === target.classKey))) ||
              (decision.action !== 'transfer' && decision.targetClass !== ''))
            throw new Error('דיווח על חניך אינו תואם למצבת הנוכחית');
          used.add(id);
          decisions[id] = { action: decision.action, targetClass: decision.targetClass,
            ...(decision.note.trim() ? { note: decision.note.trim() } : {}),
            updatedAt: report.createdAt, updatedBy: email, updatedByName: reporter };
        }
        const pending = report.pendingStudents.map((student, i) => {
          if (typeof student.name !== 'string' || !student.name.trim() || student.name.length > 150 ||
              typeof student.note !== 'string' || student.note.length > 200)
            throw new Error('פרטי החניך החסר אינם תקינים');
          return { id: `${reportId}-${i}`, name: student.name.trim(), tz: '', note: student.note.trim(),
            reportedBy: email, addedByName: reporter, reportedAt: report.createdAt };
        });
        next.decisions = decisions;
        next.pendingStudents = [...(old.pendingStudents || []), ...pending];
        next.status = 'pending';
        next.decisionRev = (old.decisionRev || 0) + 1;
        const prevApprovedAt = old.lastApprovedAt || (typeof old.approvedAt === 'number' ? old.approvedAt : 0);
        if (prevApprovedAt && !next.lastApprovedAt) next.lastApprovedAt = prevApprovedAt;
        next.approvalResetReason = '';
        next.approvalResetAdded = 0;
        next.approvalResetRemoved = 0;
      }
      tx.set(ref, next);
      tx.update(reportRef, { status: 'applied', appliedAt, appliedBy: email });
      return { status: 'applied', signoff: next };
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
  rosterIds(classKey, rows) {
    return [...new Set(rows.filter(row => row.homeroom === classKey).map(row => Util.normId(row.tz)).filter(Boolean))].sort();
  },
  rosterChange(classKey, signoff, rows) {
    if (!Array.isArray(signoff?.approvedIds)) return null;
    const approved = new Set(signoff.approvedIds), current = new Set(this.rosterIds(classKey, rows));
    return { added: [...current].filter(id => !approved.has(id)).length,
      removed: [...approved].filter(id => !current.has(id)).length };
  },
  normalizeClassKey(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    const direct = Util.parseClass('', raw);
    if (direct.classKey) return direct.classKey;
    const prefix = Util.stripQuotes(raw).replace(/\s+/g, '').match(/^(י[אב]?|ט|ח|ז)[-\/]?(\d+)/);
    return prefix ? (Util.normGrade(prefix[1]) + prefix[2]) : raw;
  },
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
  decisionsOpen(classKey, decisions, rows) {
    const incoming = new Map(rows.map(row => [Util.normId(row.tz), row]));
    const normClass = value => Util.parseClass('', value).classKey || Util.stripQuotes(value).replace(/\s+/g, '');
    const originClass = normClass(classKey);
    return Object.fromEntries(Object.entries(decisions).filter(([id, decision]) => {
      const row = incoming.get(id);
      if (decision.action === 'transfer') return !row || row.homeroom !== this.normalizeClassKey(decision.targetClass);
      if (decision.action === 'left_school') return !!row && normClass(row.homeroom) === originClass;
      if (decision.action === 'unassigned_inquiry') return !!row && normClass(row.homeroom) === originClass;
      throw new Error('החלטת מחנך לא מוכרת באישור הכיתה');
    }));
  },
  classOpenCounts(classKey, signoff, rows) {
    const decisions = Object.keys(this.decisionsOpen(classKey, signoff?.decisions || {}, rows)).length;
    const pending = this.pendingOpen(signoff?.pendingStudents || [], rows).length;
    return { decisions, pending, total: decisions + pending };
  },
  openSummary(rows, signoffs) {
    const byClass = {};
    let totalOpenChanges = 0;
    let affectedClassesCount = 0;
    Object.entries(signoffs || {}).forEach(([cls, signoff]) => {
      if (!Util.GRADE_KEYS.includes(Util.parseClass('', cls).gradeKey)) return;
      const counts = this.classOpenCounts(cls, signoff, rows);
      if (counts.total > 0) {
        byClass[cls] = counts;
        totalOpenChanges += counts.total;
        affectedClassesCount++;
      }
    });
    return { byClass, totalOpenChanges, affectedClassesCount };
  },
  trueRoster(rows, signoffs) {
    const groups = new Map(Util.GRADE_KEYS.map(grade => [grade, []]));
    const decisions = new Map();
    Object.entries(signoffs).forEach(([cls, signoff]) => {
      Object.entries(this.decisionsOpen(cls, signoff.decisions || {}, rows)).forEach(([id, decision]) =>
        decisions.set(`${cls}\0${id}`, decision));
    });
    const add = (cls, name) => {
      const grade = Util.parseClass('', cls).gradeKey;
      if (!groups.has(grade)) throw new Error('כיתת חניך ברשימת האמת אינה תקינה');
      const approved = signoffs[cls]?.status === 'approved';
      groups.get(grade).push([this.reportClassLabel(cls), name, approved ? 'אושר' : 'טרם אושר']);
    };
    rows.forEach(row => {
      if (!Util.GRADE_KEYS.includes(Util.parseClass('', row.homeroom).gradeKey)) return;
      const decision = decisions.get(`${row.homeroom}\0${Util.normId(row.tz)}`);
      if (decision && decision.action !== 'transfer') return;
      add(decision ? decision.targetClass : row.homeroom, this.name(row));
    });
    Object.entries(signoffs).forEach(([cls, signoff]) => {
      if (!Util.GRADE_KEYS.includes(Util.parseClass('', cls).gradeKey)) return;
      this.pendingOpen(signoff.pendingStudents || [], rows).forEach(student => add(cls, student.name));
    });
    return [...groups].map(([grade, entries]) => ({
      title: `שכבה ${grade}`,
      rows: entries.sort((a, b) => a[0].localeCompare(b[0], 'he', { numeric: true }) ||
        a[1].localeCompare(b[1], 'he'))
    })).filter(group => group.rows.length);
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
  UNASSIGNED_LABEL: 'ממתין להסרה מהכיתה',
  decisionLabel(action) {
    if (action === 'transfer') return 'העברת כיתה';
    if (action === 'left_school') return 'עזב בית ספר';
    return this.UNASSIGNED_LABEL;
  },
  normalizeLegacyLabel(text) {
    const value = String(text || '');
    if (!value) return value;
    if (/לא אצלי\s*[—–-]\s*טעון בי?רור|לא ידוע\s*[—–-]\s*טעון בי?רור|טעון בי?רור/.test(value)) {
      return value
        .replace(/לא אצלי\s*[—–-]\s*טעון בי?רור/g, this.UNASSIGNED_LABEL)
        .replace(/לא ידוע\s*[—–-]\s*טעון בי?רור/g, this.UNASSIGNED_LABEL)
        .replace(/טעון בי?רור/g, this.UNASSIGNED_LABEL);
    }
    if (/·\s*לא אצלי ב־.+/.test(value)) {
      return value.replace(/·\s*לא אצלי ב־.+$/, `· ${this.UNASSIGNED_LABEL}`);
    }
    return value;
  },
  report(rows, signoffs, teamNames = {}) {
    const result = [];
    const names = { ...teamNames };
    const remember = (email, name) => {
      const key = String(email || '').trim().toLowerCase();
      if (key && name && !names[key]) names[key] = name;
    };
    Object.values(signoffs).forEach(signoff => {
      remember(signoff.updatedBy, signoff.updatedByName);
      Object.values(signoff.decisions || {}).forEach(decision => remember(decision.updatedBy, decision.updatedByName));
      (signoff.pendingStudents || []).forEach(student =>
        remember(student.reportedBy || student.addedBy, student.addedByName || student.reportedByName));
    });
    const byId = new Map(rows.map(row => [Util.normId(row.tz), row]));
    Object.entries(signoffs).forEach(([cls, signoff]) => {
      Object.entries(this.decisionsOpen(cls, signoff.decisions || {}, rows)).forEach(([id, decision]) => {
        const row = byId.get(id) || { tz: id, name: id, homeroom: cls };
        const type = this.decisionLabel(decision.action);
        const actual = decision.action === 'transfer' ? this.reportClassLabel(decision.targetClass) :
          this.decisionLabel(decision.action);
        result.push([type, this.name(row), row.tz, this.reportClassLabel(row.homeroom), actual, decision.note || '',
          this.reporterName(decision.updatedBy, decision.updatedByName, names)]);
      });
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
  _accommodationsSheet: null,
  _accommodationsSheetUnsubscribe: null,
  _vault30Sheet: null,
  _extensionHealth: null,
  _extensionHealthUnsubscribe: null,
  _trackingLayout: null,
  _trackingLayoutUnsubscribe: null,
  _trackingLayoutTimers: {},
  _extensionTelemetryUrl: '',
  _secretaryEmail: null,
  _transferDigest: null,
  homeroomAudit: { signoffs: {}, snapshotId: '', ready: false, error: '' },
  _auditUnsubscribes: [],
  transferRequests: [],
  _transferWatchStop: null,
  _teamNames: {},
  _transferImport: false,
  _transferGroupsChanged: false,
  _transferRosterSource: null,
  _transferGroupsSource: null,
  _homeroomWorkScheduled: false,
  _homeroomPortalEnsuredSnapshot: '',
  async ensureHomeroomPortal() {
    if (typeof HomeroomMobile === 'undefined' || !this.configured() || !this._ready ||
        this._batchActive || this._engine.main.dirty || navigator.onLine === false) return;
    if (!(Config.getRosterEntry()?.data?.length)) return;
    const expectedSnapshot = this.homeroomAudit.snapshotId || '';
    if (expectedSnapshot && this._homeroomPortalEnsuredSnapshot === expectedSnapshot) return;
    const doc = await this._firebase.db.collection('homeroomPortal').doc('index').get({ source: 'server' });
    if (!doc.exists || (expectedSnapshot && doc.data().snapshotId !== expectedSnapshot)) {
      await this.refreshHomeroomPortal();
    }
    this._homeroomPortalEnsuredSnapshot = expectedSnapshot || doc.data()?.snapshotId || 'ok';
  },
  async refreshHomeroomPortal() {
    if (!this.configured()) throw new Error('נדרשת התחברות לרענון אישורי הכיתות');
    const stream = await this._transport.readStream();
    const rows = stream.payload?.rosterData?.data;
    if (!Array.isArray(rows)) return;
    const ids = [...new Set(rows.map(row => row.homeroom).filter(id => {
      const parsed = Util.parseClass('', id);
      return parsed.classKey === id && Util.GRADE_KEYS.includes(parsed.gradeKey);
    }))];
    const db = this._firebase.db;
    await db.runTransaction(async tx => {
      const [meta, existingTzMapDoc, ...docs] = await Promise.all([
        tx.get(db.collection('snapshots').doc('meta')),
        tx.get(db.collection('homeroomPrivate').doc('tzMap')),
        ...ids.map(id => tx.get(db.collection('homeroomSignoffs').doc(id)))
      ]);
      if (!meta.exists || meta.data().rev !== stream.rev)
        throw new Error('המצבת השתנתה בזמן רענון אישורי הכיתות');
      const signoffs = {};
      docs.forEach((doc, i) => { if (doc.exists) signoffs[ids[i]] = doc.data(); });
      const snapshotId = meta.data().rosterSnapshotId || meta.data().snapshotId;
      const existingTzMap = existingTzMapDoc && existingTzMapDoc.exists ? existingTzMapDoc.data()?.tzMap : null;
      const portal = HomeroomMobile.buildPortal(rows, signoffs, snapshotId, Date.now(), existingTzMap);
      tx.set(db.collection('homeroomPortal').doc('index'), portal.index);
      tx.set(db.collection('homeroomPrivate').doc('tzMap'), portal.privateMap);
    });
  },
  async submitHomeroomReport(data) {
    const user = this._firebase?.auth.currentUser;
    if (!user) throw new Error('אין חיבור לשירות אישור הכיתות');
    return this._firebase.db.collection('homeroomReports').add(HomeroomMobile.report(data, user.uid));
  },
  async flushHomeroomReports() {
    if (!this.configured() || !this._ready || this._batchActive || this._engine.main.dirty) return;
    const identity = this.identity();
    const snapshot = await this._firebase.db.collection('homeroomReports').where('status', '==', 'open').get({ source: 'server' });
    for (const doc of snapshot.docs) {
      if (identity !== this.identity()) throw new Error('החשבון השתנה בזמן קליטת דיווחי המחנכים');
      try {
        await this._transport.updateSignoff(doc.data().homeroomId, {}, identity.email, '', doc.id);
      } catch (error) {
        console.error('Homeroom report ingestion', doc.id, error);
        window.dispatchEvent(new CustomEvent('sd:cloud-auto-error',
          { detail: { error: `קליטת דיווח מחנך נכשלה: ${error.message}` } }));
      }
    }
  },
  _queueHomeroomWork() {
    if (typeof HomeroomMobile === 'undefined') return;
    if (this._homeroomWorkScheduled) { this._homeroomWorkAgain = true; return; }
    this._homeroomWorkScheduled = true;
    setTimeout(() => {
      this._enqueue(async () => {
        if (!this.configured() || !this._ready || this._batchActive || this._engine.main.dirty ||
            navigator.onLine === false) return;
        await this.flushHomeroomReports();
        await this.refreshHomeroomPortal();
      }).catch(error => {
        console.error('Homeroom mobile synchronization', error);
        window.dispatchEvent(new CustomEvent('sd:cloud-auto-error',
          { detail: { error: `סנכרון אישורי כיתות נכשל: ${error.message}` } }));
      }).finally(() => {
        this._homeroomWorkScheduled = false;
        if (this._homeroomWorkAgain) {
          this._homeroomWorkAgain = false;
          this._queueHomeroomWork();
        }
      });
    }, 0);
  },
  async refreshTransferPortal({ verify = false } = {}) {
    if (!this.configured()) throw new Error('נדרשת כניסה מורשית לרענון אינדקס המעברים');
    const roster = Config.getRosterEntry()?.data;
    if (!roster?.length) throw new Error('יש לייבא מצבת לפני רענון אינדקס המעברים');
    const groups = Config.getRows('groupsData');
    const db = this._firebase.db;
    let lastImport = typeof Config.getLastImportAt === 'function' ? Config.getLastImportAt() : 0;
    const tzMapRef = db.collection('transferPrivate').doc('tzMap');
    const saved = typeof tzMapRef.get === 'function' ? await tzMapRef.get().catch(() => null) : null;
    const existingTzMap = saved?.exists ? saved.data()?.tzMap : null;
    if (!(lastImport > 0) && saved?.exists) {
      lastImport = saved.data()?.lastMashovImportAt || null;
    }
    const syncUrl = typeof this.extensionTelemetryUrl === 'function' ? this.extensionTelemetryUrl() : '';
    const portal = GroupTransfers.buildPortal(roster, groups, Date.now(), lastImport || null, syncUrl, existingTzMap);
    if (typeof GroupTransfers.setTzMap === 'function') GroupTransfers.setTzMap(portal.privateMap.tzMap);
    const batch = db.batch();
    batch.set(db.collection('transferPortal').doc('index'), portal.index);
    batch.set(db.collection('transferPrivate').doc('tzMap'), portal.privateMap);
    await batch.commit();
    if (verify && Config.getDataset('groupsData')) {
      const snapshot = await db.collection('groupTransfers').where('status', 'in', ['pending', 'partial']).get({ source: 'server' });
      for (const doc of snapshot.docs) {
        await db.runTransaction(async transaction => {
          const latest = await transaction.get(doc.ref);
          if (!latest.exists) return;
          const status = GroupTransfers.verify(latest.data(), portal.privateMap.tzMap, groups);
          if (status) transaction.update(doc.ref, {
            status, appliedAt: status === 'applied' ? this._firebase.serverTimestamp() : null
          });
        });
      }
    }
    return portal.index;
  },
  async flushTransferImports() {
    if (!this._transferImport) return;
    const verify = this._transferGroupsChanged;
    this._transferImport = false;
    this._transferGroupsChanged = false;
    try { await this.refreshTransferPortal({ verify }); }
    catch (error) {
      this._transferImport = true;
      this._transferGroupsChanged ||= verify;
      console.error('Transfer import refresh', error);
      window.dispatchEvent(new CustomEvent('sd:transfer-error', { detail: { message: error.message } }));
      throw error;
    }
    this._queueAccommodationsPortal();
  },
  _accomPortalTimer: null,
  _queueAccommodationsPortal() {
    if (typeof AccommodationsEngine === 'undefined' || !this.configured() || !this._ready || navigator.onLine === false) return;
    clearTimeout(this._accomPortalTimer);
    this._accomPortalTimer = setTimeout(() => {
      this.refreshAccommodationsPortal().catch(err =>
        console.warn('Accommodations portal snapshot refresh', err));
    }, 600);
  },
  async refreshAccommodationsPortal({ explicit = false } = {}) {
    if (typeof AccommodationsEngine === 'undefined' || !this.configured()) return null;
    if (typeof Accommodations !== 'undefined') {
      if (!Accommodations.state?.configured || !Accommodations.state?.rows?.length) {
        if (typeof Accommodations.restore === 'function') {
          try { Accommodations.restore(this); } catch (err) { console.warn('Accommodations restore before publish', err); }
        }
        const sheetId = typeof this.accommodationsSheetSettings === 'function'
          ? this.accommodationsSheetSettings()?.id
          : '';
        if (!Accommodations.state?.rows?.length && sheetId && typeof Accommodations.refresh === 'function') {
          try { await Accommodations.refresh(this); }
          catch (err) { console.warn('Accommodations live refresh before publish failed', err); }
        }
      }
      const hasRows = Array.isArray(Accommodations.state?.rows) && Accommodations.state.rows.length > 0;
      const freshEmptyAllowed = explicit && Accommodations.state?.configured === true &&
        !Accommodations.state?.stale && !Accommodations.state?.error;
      if (!Accommodations.state?.configured || (!hasRows && !freshEmptyAllowed)) {
        console.warn('Skipped accommodationsPortal/index publish: accommodations not loaded or empty');
        return null;
      }
    }
    const activeRoster = typeof Config.getRoster === 'function' ? Config.getRoster() : null;
    const roster = Array.isArray(activeRoster) && activeRoster.length
      ? activeRoster
      : Config.getRosterEntry()?.data;
    if (!Array.isArray(roster) || !roster.length) return null;
    const rawGroups = typeof Config.getRows === 'function' ? Config.getRows('groupsData') : [];
    const storeGroups = typeof Store !== 'undefined' && Store.groups instanceof Map ? Store.groups : null;
    const groups = rawGroups.map(r => {
      if (!r || typeof r !== 'object') return r;
      const gid = String(r.groupId || '').trim();
      const sg = gid && storeGroups ? storeGroups.get(gid) : null;
      const rawGroupName = String(sg?.rawGroupName || sg?.name || r.rawGroupName || r.groupName || '').trim();
      const parsed = !sg && typeof Parser !== 'undefined' && typeof Parser.parseGroupString === 'function'
        ? Parser.parseGroupString(rawGroupName, { useConfiguredSubjects: false })
        : null;
      const subject = String(sg?.subject || r.subject || parsed?.subject || '').trim();
      const teacher = String(sg?.teacher || r.teacherName || r.teacher || parsed?.teacher || '').trim();
      const units = Number.isFinite(Number(sg?.units)) ? Number(sg.units)
        : (Number.isFinite(Number(r.units)) ? Number(r.units) : undefined);
      return {
        groupId: gid,
        rawGroupName,
        subject,
        teacher,
        ...(units ? { units } : {}),
        grade: String(r.gradeKey || r.grade || sg?.gradeKey || '').trim(),
        tz: r.tz,
        isTeacher: r.isTeacher === true,
        ...(r.isTeacher ? { firstName: r.firstName, lastName: r.lastName } : {})
      };
    });
    const accomRows = typeof Accommodations !== 'undefined' && Array.isArray(Accommodations.state?.rows)
      ? Accommodations.state.rows : [];
    const updatedAt = Date.now();
    const configuredClusters = Config.data?.accommodationClusters || {};
    const classLabelFn = typeof Config.classLabel === 'function'
      ? key => {
        const cleanKey = String(key || '').trim();
        if (!cleanKey) return '';
        const parsed = typeof Util !== 'undefined' && typeof Util.parseClass === 'function'
          ? Util.parseClass('', cleanKey)
          : null;
        return Config.classLabel(parsed?.classKey || cleanKey);
      }
      : null;
    const snapshot = AccommodationsEngine.buildSnapshot({
      rosterRows: roster,
      groupRows: groups,
      accommodationRows: accomRows,
      updatedAt,
      configuredClusters,
      classLabelFn
    });
    const forbidden = AccommodationsEngine.hasForbiddenFields(snapshot);
    if (forbidden.length) throw new Error(`נחסם פרסום שדות רגישים בתמצית התאמות: ${forbidden.join(', ')}`);
    const serialized = JSON.stringify(snapshot);
    const bytes = typeof TextEncoder !== 'undefined'
      ? new TextEncoder().encode(serialized).length
      : serialized.length * 2;
    if (bytes > 950 * 1024) {
      throw new Error(`גודל תמצית ההתאמות (${Math.round(bytes / 1024)}KB) חורג ממגבלת הענן (950KB)`);
    }
    const db = this._firebase?.db;
    if (!db) return snapshot;
    await db.collection('accommodationsPortal').doc('index').set(snapshot);
    return snapshot;
  },
  _triggerTransferSheetSync(batchId, requestIds, explicitEndpoint = '') {
    const endpoint = String(explicitEndpoint || (typeof this.extensionTelemetryUrl === 'function' ? this.extensionTelemetryUrl() : '') || '').trim();
    if (!/^https:\/\/script\.google\.com\//.test(endpoint) || typeof fetch !== 'function') return;
    try {
      fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'syncTransferToSheet',
          batchId: String(batchId || ''),
          requestIds: Array.isArray(requestIds) ? requestIds : []
        }),
        keepalive: true
      }).catch(() => {});
    } catch (_) {}
  },
  async submitTransfers(items, options = {}) {
    const user = this._firebase?.auth.currentUser;
    if (!user) throw new Error('אין חיבור לשירות המעברים');
    if (!items.length || items.length > 450) throw new Error('יש לשלוח בין 1 ל־450 מעברים בכל שליחה');
    const batchId = `tb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const requestIds = [];
    const batch = this._firebase.db.batch();
    for (const item of items) {
      const ref = this._firebase.db.collection('groupTransfers').doc();
      requestIds.push(ref.id);
      batch.set(ref, {
        ...item,
        id: ref.id,
        batchId,
        sheetSyncStatus: 'pending',
        sheetSyncedAt: null,
        createdByUid: user.uid,
        createdAt: this._firebase.serverTimestamp()
      });
    }
    await batch.commit();
    this._triggerTransferSheetSync(batchId, requestIds, options?.syncUrl || '');
    return { batchId, requestIds };
  },
  async cancelTransfer(id, options = {}) {
    const user = this._firebase?.auth.currentUser;
    if (!user) throw new Error('אין חיבור לשירות המעברים');
    const ref = this._firebase.db.collection('groupTransfers').doc(id);
    let cancelledDoc = null;
    await this._firebase.db.runTransaction(async transaction => {
      const doc = await transaction.get(ref);
      if (!doc.exists || !['pending', 'partial'].includes(doc.data().status))
        throw new Error('הבקשה כבר נסגרה');
      if (!this.configured() && doc.data().createdByUid !== user.uid) throw new Error('אין הרשאה לבטל בקשה זו');
      cancelledDoc = doc.data();
      transaction.update(ref, { status: 'cancelled' });
    });
    if (cancelledDoc?.sheetSyncStatus !== 'synced') {
      return { cancelled: true, sheetSync: 'not_needed' };
    }
    const endpoint = String(options?.syncUrl || (typeof this.extensionTelemetryUrl === 'function' ? this.extensionTelemetryUrl() : '') || '').trim();
    if (!/^https:\/\/script\.google\.com\//.test(endpoint) || typeof fetch !== 'function') {
      return { cancelled: true, sheetSync: 'failed', reason: 'missing_sync_url' };
    }
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'markTransferCancelledInSheet',
          requestId: String(id || ''),
          batchId: String(cancelledDoc.batchId || ''),
          studentName: String(cancelledDoc.studentName || '')
        }),
        keepalive: true
      });
      if (!res.ok) return { cancelled: true, sheetSync: 'failed', reason: `http_${res.status}` };
      const data = await res.json().catch(() => null);
      if (!data || data.ok !== true) return { cancelled: true, sheetSync: 'failed', reason: data?.error || 'invalid_response' };
      if (data.skipped) return { cancelled: true, sheetSync: 'skipped' };
      return { cancelled: true, sheetSync: 'marked', partial: !!data.partial };
    } catch (err) {
      return { cancelled: true, sheetSync: 'failed', reason: err?.message || 'network_error' };
    }
  },
  serverNow() { return Date.now() + this.skewMs; },
  currentUserDisplayName() {
    return String(this._firebase?.auth.currentUser?.displayName || this._teamNames[this.identity()?.email] || '').trim();
  },
  /** מתאם מבודד לחלוטין לאוסף groupDesks ב-Firestore – אינו נוגע ב-Store, Tracking, groupTransfers או במנוע הסנכרון הראשי */
  groupDesksAdapter() {
    const self = this;
    return {
      isConnected() {
        return !!(self.configured() && self._firebase?.db && !self._offline &&
          (typeof navigator === 'undefined' || navigator.onLine !== false));
      },
      currentUser() {
        const display = self.currentUserDisplayName();
        if (display) return display;
        const email = String(self.identity()?.email || self._firebase?.auth?.currentUser?.email || '').trim();
        if (email.includes('@')) return email.split('@')[0];
        return 'צוות';
      },
      async list() {
        if (!this.isConnected()) throw new Error('offline');
        const snap = await self._firebase.db.collection('groupDesks').get();
        return snap.docs.map(doc => ({ ...doc.data(), id: doc.id }));
      },
      async save(doc) {
        if (!this.isConnected()) throw new Error('offline');
        await self._firebase.db.collection('groupDesks').doc(doc.id).set(doc);
      },
      async remove(id) {
        if (!this.isConnected()) throw new Error('offline');
        await self._firebase.db.collection('groupDesks').doc(id).delete();
      }
    };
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
    try {
      if (!this.hasUnpublished()) return 'current';
      if (!this.configured() || this._wiping || this._failure?.fatal) return 'deferred';
      const result = await this.pushCloudState({ auto: true });
      await this.recordSyncLog('import', result === 'kept-local' ? 'conflict' : 'ok');
      return result;
    } finally {
      await this.flushTransferImports();
    }
  },
  async flushPendingSync() {
    this._clearPushTimers();
    this._clearRetry();
    await this._queue;
    if (this._transferImport) await this._enqueue(() => this.flushTransferImports());
    if (this.hasUnpublished()) {
      const res = await this.pushCloudState({ auto: true });
      if (res === 'deferred' || res === 'kept-local') {
        throw new Error('הסנכרון לענן טרם הושלם');
      }
    }
    await this._queue;
    if (this.hasUnpublished() || this._pushing || this._transferImport) {
      throw new Error('נותרו נתונים הממתינים לשמירה בענן');
    }
    this.emitStatus();
    return true;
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
    this._conflictValidation = remote?.validation || '';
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
      dismissedGroupAnomalies: Config.data.dismissedGroupAnomalies,
      readinessDoneSubjects: Config.data.readinessDoneSubjects || {},
      readinessAutoHidePct: Config.normalizeReadinessAutoHidePct(Config.data.readinessAutoHidePct),
      referenceCatalog: Config.data.referenceCatalog || null,
      reconciliationDiff: Config.data.reconciliationDiff ?? null,
      lastMashovImportAt: Config.data.lastMashovImportAt || 0,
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
        Config.retireClassNicknames(d);
        if (s.accommodationClusters !== undefined) d.accommodationClusters = s.accommodationClusters;
        if (s.rosterMismatchDismissed !== undefined) d.rosterMismatchDismissed = s.rosterMismatchDismissed;
        if (s.dismissedGroupAnomalies !== undefined) d.dismissedGroupAnomalies = s.dismissedGroupAnomalies;
        if (s.readinessDoneSubjects !== undefined) d.readinessDoneSubjects = s.readinessDoneSubjects;
        if (s.readinessAutoHidePct !== undefined) d.readinessAutoHidePct = Config.normalizeReadinessAutoHidePct(s.readinessAutoHidePct);
        if (s.referenceCatalog !== undefined) d.referenceCatalog = Config.normalizeReferenceCatalog(s.referenceCatalog);
        d.reconciliationDiff = s.reconciliationDiff;
        if (s.lastMashovImportAt !== undefined) d.lastMashovImportAt = s.lastMashovImportAt || 0;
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
      this._queueHomeroomWork();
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
    if (!conflict) this._conflictValidation = '';
    const failure = this._failure;
    this.status = {
      kind: this._wiping || !this._firebase ? 'locked' : !this._identity ? 'auth' :
        this._offline || navigator.onLine === false ? 'offline' : failure?.fatal ? 'fatal' :
        conflict ? 'conflict' : failure ? 'error' : this._saving ? 'saving' :
        !this._ready ? 'locked' : this.hasUnpublished() ? 'pending' : 'idle',
      text: failure?.message || '', error: failure?.message || this._authError || '',
      validation: conflict ? (this._conflictValidation || '') : '',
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
  async signInTransfer() {
    if (!this._firebase) throw new Error('שירות המעברים אינו זמין');
    if (this._firebase.auth.currentUser) return;
    if (!this._transferSigningIn) {
      this._transferSigningIn = this._firebase.auth.signInAnonymously().catch(error => {
        this._transferAuthError = error.message || 'ההתחברות לשירות המעברים נכשלה';
        window.dispatchEvent(new CustomEvent('sd:transfer-error', { detail: { message: this._transferAuthError } }));
        throw error;
      }).finally(() => { this._transferSigningIn = null; });
    }
    return this._transferSigningIn;
  },
  async _acceptFirebaseUser(user) {
    const generation = ++this._authGeneration;
    if (this._accommodationsSheetUnsubscribe) { this._accommodationsSheetUnsubscribe(); this._accommodationsSheetUnsubscribe = null; }
    if (this._extensionHealthUnsubscribe) { this._extensionHealthUnsubscribe(); this._extensionHealthUnsubscribe = null; }
    if (this._trackingLayoutUnsubscribe) { this._trackingLayoutUnsubscribe(); this._trackingLayoutUnsubscribe = null; }
    this._clearTrackingLayoutTimers();
    this._extensionHealth = null;
    this._trackingLayout = null;
    this._extensionTelemetryUrl = '';
    this._accommodationsSheet = null;
    this._secretaryEmail = null;
    this._transferDigest = null;
    if (this._authUnsubscribe) { this._authUnsubscribe(); this._authUnsubscribe = null; }
    this._stopHomeroomAudit();
    this._stopGroupTransfers();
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
    if (user.isAnonymous === true) {
      this._authError = '';
      this._transferAuthError = '';
      this.emitStatus();
      window.dispatchEvent(new CustomEvent('sd:transfer-auth'));
      return;
    }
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
      this._watchGroupTransfers(generation);
      this._watchAccommodationsSheet(generation);
      this._watchExtensionHealth(generation);
      this._watchTrackingLayout(generation);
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
      window.dispatchEvent(new CustomEvent('sd:transfer-auth'));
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
    if (this._accommodationsSheetUnsubscribe) { this._accommodationsSheetUnsubscribe(); this._accommodationsSheetUnsubscribe = null; }
    if (this._extensionHealthUnsubscribe) { this._extensionHealthUnsubscribe(); this._extensionHealthUnsubscribe = null; }
    if (this._trackingLayoutUnsubscribe) { this._trackingLayoutUnsubscribe(); this._trackingLayoutUnsubscribe = null; }
    this._clearTrackingLayoutTimers();
    this._extensionHealth = null;
    this._trackingLayout = null;
    this._extensionTelemetryUrl = '';
    this._secretaryEmail = null;
    this._transferDigest = null;
    if (this._authUnsubscribe) { this._authUnsubscribe(); this._authUnsubscribe = null; }
    this._stopHomeroomAudit();
    this._stopGroupTransfers();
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
  _sheetsWarning(message, error) {
    console.warn(message, error);
    window.dispatchEvent(new CustomEvent('sd:sheets-warning', { detail: { message: `${message}: ${error.message}` } }));
  },
  async _postAppsScript(action, extraPayload = {}, customMessages = {}) {
    const identity = this.identity(), revision = this._settingsRevision;
    if (!this.configured()) throw new Error('יש להתחבר מחדש כדי להמשיך');
    const endpoint = String(this.extensionTelemetryUrl() || '').trim();
    if (!/^https:\/\/script\.google\.com\//.test(endpoint))
      throw new Error('כתובת שירות הענן (Apps Script) אינה מוגדרת בהגדרות המערכת');
    const user = this._firebase?.auth?.currentUser;
    if (!user || typeof user.getIdToken !== 'function')
      throw new Error('יש להתחבר מחדש כדי להמשיך');
    const firebaseIdToken = await user.getIdToken();
    if (identity !== this.identity() || revision !== this._settingsRevision || this._wiping)
      throw new Error('החיבור השתנה במהלך הפעולה');
    let response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action, firebaseIdToken, ...extraPayload })
      });
    } catch (error) {
      throw new Error('לא ניתן להתחבר לשירות הענן. יש לבדוק את החיבור לאינטרנט ולנסות שוב.');
    }
    if (identity !== this.identity() || revision !== this._settingsRevision || this._wiping)
      throw new Error('החיבור השתנה במהלך הפעולה');
    let data;
    try { data = await response.json(); } catch (_) { data = null; }
    if (!response.ok || !data || !data.ok) {
      const code = data?.error || '';
      const messages = {
        unauthorized: 'פג תוקף ההתחברות. יש לרענן את הדף ולנסות שוב.',
        forbidden: 'למשתמש הנוכחי אין הרשאה לבצע פעולה זו.',
        invalid_email: 'כתובת המייל אינה תקינה.',
        invalid_export: 'אין נתונים לייצוא או שמבנה הדוח אינו תקין.',
        auth_unavailable: 'שירות אימות המשתמשים אינו זמין כרגע. יש לנסות שוב בעוד רגע.',
        ...customMessages
      };
      throw new Error(messages[code] || `הפעולה מול שירות הענן נכשלה (${code || `HTTP ${response.status}`})`);
    }
    return data;
  },
  _normalizeAccommodationsSheet(id, sheetName) {
    if (typeof id !== 'string' || (id && !/^[a-zA-Z0-9_-]+$/.test(id)) ||
        (sheetName !== undefined && typeof sheetName !== 'string'))
      throw new Error('הגדרת גיליון ההתאמות אינה תקינה');
    return { id, sheetName: String(sheetName || 'יבוא נתוני משרד החינוך').trim() || 'יבוא נתוני משרד החינוך' };
  },
  accommodationsSheetSettings() {
    if (!this._accommodationsSheet) {
      try {
        const saved = localStorage.getItem(Config.KEYS.accommodationsSheet);
        const value = saved ? JSON.parse(saved) : { id: '' };
        this._accommodationsSheet = this._normalizeAccommodationsSheet(value.id, value.sheetName);
      } catch (error) {
        this._sheetsWarning('שחזור הגדרת גיליון ההתאמות נכשל', error);
        this._accommodationsSheet = this._normalizeAccommodationsSheet('');
      }
    }
    return this._accommodationsSheet;
  },
  _applyAccommodationsSheet(settings) {
    const previous = this.accommodationsSheetSettings();
    this._accommodationsSheet = settings;
    try { localStorage.setItem(Config.KEYS.accommodationsSheet, JSON.stringify(settings)); }
    catch (error) { this._sheetsWarning('שמירת גיבוי הגדרת גיליון ההתאמות נכשלה', error); }
    if (settings.id !== previous.id || settings.sheetName !== previous.sheetName)
      window.dispatchEvent(new CustomEvent('sd:accommodations-sheet'));
    return settings;
  },
  _normalizeVault30Sheet(raw) {
    if (!raw || typeof raw !== 'object') return { id: '', url: '', tabs: [], updatedAt: null };
    let id = String(raw.id || '').trim();
    const url = String(raw.url || '').trim();
    if (!id && url && /^https?:/i.test(url)) {
      try {
        const parsed = new URL(url);
        const m = parsed.hostname === 'docs.google.com' && /^\/spreadsheets\/d\/([a-zA-Z0-9_-]+)(?:\/|$)/.exec(parsed.pathname);
        if (m && parsed.protocol === 'https:') id = m[1];
      } catch (e) { /* יתוקן בבדיקת התקינות מטה */ }
    }
    if (id && !/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('מזהה גיליון כספת 30% אינו תקין');
    const tabs = [];
    const seen = new Set();
    if (Array.isArray(raw.tabs)) {
      raw.tabs.forEach(t => {
        if (!t || typeof t !== 'object') return;
        const subject = String(t.subject || '').trim();
        const sheetId = Number(t.sheetId);
        if (!subject || !Number.isFinite(sheetId)) return;
        const key = `${subject}|${sheetId}`;
        if (seen.has(key)) return;
        seen.add(key);
        tabs.push({ subject, sheetId });
      });
    }
    const updatedAt = Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : null;
    return { id, url: url || (id ? `https://docs.google.com/spreadsheets/d/${id}/edit` : ''), tabs, updatedAt };
  },
  vault30SheetSettings() {
    if (!this._vault30Sheet) {
      try {
        const saved = localStorage.getItem(Config.KEYS.vault30Sheet);
        this._vault30Sheet = this._normalizeVault30Sheet(saved ? JSON.parse(saved) : null);
      } catch (error) {
        this._vault30Sheet = this._normalizeVault30Sheet(null);
      }
    }
    return this._vault30Sheet;
  },
  _applyVault30Sheet(settings) {
    const previous = this.vault30SheetSettings();
    const normalized = this._normalizeVault30Sheet(settings);
    this._vault30Sheet = normalized;
    try { localStorage.setItem(Config.KEYS.vault30Sheet, JSON.stringify(normalized)); }
    catch (error) { console.warn('Vault30 settings local backup failed', error); }
    if (JSON.stringify(normalized) !== JSON.stringify(previous)) {
      window.dispatchEvent(new CustomEvent('sd:vault30-sheet', { detail: normalized }));
    }
    return normalized;
  },
  _applySecretaryEmail(email) {
    if (this._secretaryEmail !== email) {
      this._secretaryEmail = email;
      window.dispatchEvent(new CustomEvent('sd:secretary-email'));
    }
  },
  _applyTransferDigest(digest) {
    const normalized = typeof GroupTransfers !== 'undefined' ? GroupTransfers.normalizeDigest(digest) : digest;
    if (JSON.stringify(this._transferDigest) !== JSON.stringify(normalized)) {
      this._transferDigest = normalized;
      window.dispatchEvent(new CustomEvent('sd:transfer-digest'));
    }
  },
  _watchAccommodationsSheet(generation) {
    this._accommodationsSheetUnsubscribe = this._firebase.db.collection('config').doc('rules').onSnapshot(
      { includeMetadataChanges: true }, snapshot => {
        if (generation !== this._authGeneration || this._wiping || snapshot.metadata?.fromCache) return;
        const data = snapshot.exists ? snapshot.data() : {};
        if (!snapshot.metadata?.hasPendingWrites) {
          try { this._applySecretaryEmail(this._normalizeSecretaryEmail(data.secretaryEmail === undefined ? '' : data.secretaryEmail)); }
          catch (error) {
            this._applySecretaryEmail(null);
            this._sheetsWarning('קריאת מייל המזכירה נכשלה', error);
          }
          if (typeof GroupTransfers !== 'undefined') this._applyTransferDigest(data.transferDigest);
          const nextTelemetryUrl = typeof data.extensionTelemetryUrl === 'string' ? data.extensionTelemetryUrl.trim() : '';
          this._extensionTelemetryUrl = nextTelemetryUrl;
          window.dispatchEvent(new CustomEvent('sd:extension-config'));
          try { this._applyVault30Sheet(data.vault30Sheet || null); }
          catch (error) { this._sheetsWarning('קריאת הגדרת כספת 30% נכשלה', error); }
        }
        let settings;
        try { settings = this._normalizeAccommodationsSheet(data.accommodationsSheetId ?? '', data.accommodationsSheetName); }
        catch (error) { this._sheetsWarning('קריאת הגדרת גיליון ההתאמות נכשלה', error); return; }
        this._applyAccommodationsSheet(settings);
      }, error => {
        this._applySecretaryEmail(null);
        this._sheetsWarning('סנכרון הגדרות הענן נכשל', error);
      });
  },
  _normalizeSecretaryEmail(value) {
    if (typeof value !== 'string') throw new Error('מייל המזכירה אינו תקין');
    const email = value.trim();
    if (email.length > 254 || (email && !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email)))
      throw new Error('מייל המזכירה אינו תקין');
    return email;
  },
  secretaryEmail() {
    if (this._secretaryEmail === null) throw new Error('מייל המזכירה טרם נטען מהענן; יש לבדוק את החיבור ולנסות שוב');
    return this._secretaryEmail;
  },
  async getSecretaryEmail() {
    if (!this.configured()) throw new Error('יש להתחבר כדי לקרוא את מייל המזכירה');
    const identity = this.identity(), revision = this._settingsRevision;
    let doc;
    try { doc = await this._firebase.db.collection('config').doc('rules').get({ source: 'server' }); }
    catch (error) {
      if (identity === this.identity() && revision === this._settingsRevision) this._applySecretaryEmail(null);
      throw error;
    }
    if (identity !== this.identity() || revision !== this._settingsRevision || this._wiping)
      throw new Error('החיבור השתנה במהלך קריאת מייל המזכירה');
    const value = doc.exists ? doc.data().secretaryEmail : undefined;
    try { this._applySecretaryEmail(this._normalizeSecretaryEmail(value === undefined ? '' : value)); }
    catch (error) { this._applySecretaryEmail(null); throw error; }
    return this._secretaryEmail;
  },
  async setSecretaryEmail(value) {
    if (!this.isAdmin()) throw new Error('הגדרת מייל המזכירה זמינה למנהלים בלבד');
    const email = this._normalizeSecretaryEmail(value);
    const identity = this.identity(), revision = this._settingsRevision;
    await this._firebase.db.collection('config').doc('rules').set({ secretaryEmail: email }, { merge: true });
    if (identity !== this.identity() || revision !== this._settingsRevision || this._wiping)
      throw new Error('החיבור השתנה במהלך שמירת מייל המזכירה');
    this._applySecretaryEmail(email);
    return email;
  },
  transferDigest() {
    if (typeof GroupTransfers === 'undefined') return null;
    return GroupTransfers.normalizeDigest(this._transferDigest || {});
  },
  async getTransferDigest() {
    if (!this.configured()) throw new Error('יש להתחבר כדי לקרוא את הגדרות המייל האוטומטי');
    const doc = await this._firebase.db.collection('config').doc('rules').get({ source: 'server' });
    const digest = GroupTransfers.normalizeDigest(doc.exists ? doc.data().transferDigest : {});
    this._applyTransferDigest(digest);
    return digest;
  },
  async setTransferDigest(patch) {
    if (!this.configured()) throw new Error('נדרשת כניסה מורשית לעדכון הגדרות המייל האוטומטי');
    const current = this.transferDigest();
    const next = GroupTransfers.normalizeDigest({ ...current, ...(patch || {}) });
    const identity = this.identity(), revision = this._settingsRevision;
    await this._firebase.db.collection('config').doc('rules').set({ transferDigest: next }, { merge: true });
    if (identity !== this.identity() || revision !== this._settingsRevision || this._wiping)
      throw new Error('החיבור השתנה במהלך שמירת הגדרות המייל האוטומטי');
    this._applyTransferDigest(next);
    return next;
  },
  extensionHealth() {
    return this._extensionHealth || null;
  },
  extensionTelemetryUrl() {
    if (this._extensionTelemetryUrl) return this._extensionTelemetryUrl;
    try { return localStorage.getItem('sd.extensionTelemetryUrl') || ''; } catch (e) { return ''; }
  },
  _watchExtensionHealth(generation) {
    if (this._extensionHealthUnsubscribe) { this._extensionHealthUnsubscribe(); this._extensionHealthUnsubscribe = null; }
    const db = this._firebase?.db;
    if (!db) return;
    this._extensionHealthUnsubscribe = db.collection('config').doc('extensionHealth').onSnapshot(snapshot => {
      if (generation !== this._authGeneration || this._wiping) return;
      this._extensionHealth = snapshot.exists ? (snapshot.data() || null) : null;
      window.dispatchEvent(new CustomEvent('sd:extension-health'));
    }, error => {
      if (generation !== this._authGeneration) return;
      console.warn('Extension health subscription', error);
    });
  },
  _clearTrackingLayoutTimers() {
    Object.values(this._trackingLayoutTimers || {}).forEach(id => clearTimeout(id));
    this._trackingLayoutTimers = {};
  },
  _normalizeTrackingGradeLayout(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const columnOrder = [...new Set((Array.isArray(src.columnOrder) ? src.columnOrder : [])
      .filter(k => typeof k === 'string' && (k === 'avg' || k.startsWith('subj:'))))];
    const hiddenCols = [...new Set((Array.isArray(src.hiddenCols) ? src.hiddenCols : [])
      .filter(k => typeof k === 'string' && k.startsWith('subj:')))];
    const sortRaw = typeof src.sort === 'string' ? src.sort.trim() : '';
    const validSort = ['class', 'status', 'notes', 'avg'].includes(sortRaw) ||
      sortRaw.startsWith('subj:') || sortRaw.startsWith('bagrut:') || sortRaw.startsWith('bagrutSub:') || sortRaw.startsWith('currEvt:');
    const colWidths = {};
    if (src.colWidths && typeof src.colWidths === 'object' && !Array.isArray(src.colWidths)) {
      let count = 0;
      for (const [k, v] of Object.entries(src.colWidths)) {
        if (count >= 120) break;
        const key = typeof k === 'string' ? k.trim() : '';
        const num = Number(v);
        if (!key || !Number.isFinite(num)) continue;
        colWidths[key] = Math.round(Math.min(400, Math.max(56, num)));
        count++;
      }
    }
    const out = {
      columnOrder,
      hiddenCols,
      sort: validSort ? sortRaw : 'class',
      sortDir: src.sortDir === 'desc' ? 'desc' : 'asc',
      showSparseCurrent: !!src.showSparseCurrent,
      colWidths
    };
    /* שדות תוספתיים בלבד לתת-טאב "סדין ציונים" — מבודדים מ-"זכאות לבגרות" (שם "הורד למטה" נשמר ב-work.deferred). */
    if (Array.isArray(src.combinedOrder)) {
      out.combinedOrder = [...new Set(src.combinedOrder.filter(k => typeof k === 'string' && /^(cur|bag):.{1,120}$/.test(k)))].slice(0, 80);
    }
    if (Array.isArray(src.combinedHiddenCurrent)) {
      out.combinedHiddenCurrent = [...new Set(src.combinedHiddenCurrent.filter(k => typeof k === 'string' && /^cur:.{1,120}$/.test(k)))].slice(0, 80);
    }
    ['combinedManualDown', 'combinedManualUp'].forEach(field => {
      if (!Array.isArray(src[field])) return;
      out[field] = [...new Set(src[field].filter(v => typeof v === 'string' && v.length > 0 && v.length <= 40))].slice(0, 3000);
    });
    if (src.combinedColWidths && typeof src.combinedColWidths === 'object' && !Array.isArray(src.combinedColWidths)) {
      const ccw = {};
      let count = 0;
      for (const [k, v] of Object.entries(src.combinedColWidths)) {
        if (count >= 120) break;
        const key = typeof k === 'string' ? k.trim() : '';
        const num = Number(v);
        if (!key || key.length > 128 || !Number.isFinite(num)) continue;
        ccw[key] = Math.round(Math.min(320, Math.max(44, num)));
        count++;
      }
      out.combinedColWidths = ccw;
    }
    if (src.combinedSplitPx === null) {
      out.combinedSplitPx = null;
    } else if (src.combinedSplitPx !== undefined) {
      const sp = Number(src.combinedSplitPx);
      if (Number.isFinite(sp) && sp > 0) {
        out.combinedSplitPx = Math.round(Math.min(1200, Math.max(140, sp)));
      }
    }
    if (src.combinedSubjectLights && typeof src.combinedSubjectLights === 'object' && !Array.isArray(src.combinedSubjectLights)) {
      const csl = {};
      const VALID_LIGHTS = { green: true, orange: true, red: true };
      let studentCount = 0;
      for (const [rawTz, rawMap] of Object.entries(src.combinedSubjectLights)) {
        if (studentCount >= 1500) break;
        const tz = typeof rawTz === 'string' ? rawTz.trim() : '';
        if (!tz || tz.length > 40 || !rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) continue;
        const cleanMap = {};
        let subjCount = 0;
        for (const [rawSubj, rawColor] of Object.entries(rawMap)) {
          if (subjCount >= 40) break;
          const subjKey = typeof rawSubj === 'string' ? rawSubj.trim() : '';
          const color = typeof rawColor === 'string' ? rawColor.trim() : '';
          if (!subjKey || subjKey.length > 64 || !VALID_LIGHTS[color]) continue;
          cleanMap[subjKey] = color;
          subjCount++;
        }
        if (Object.keys(cleanMap).length) {
          csl[tz] = cleanMap;
          studentCount++;
        }
      }
      out.combinedSubjectLights = csl;
    }
    return out;
  },
  _normalizeTrackingPinnedWidth(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const nw = Number(raw.nameWidth), ntw = Number(raw.notesWidth);
    if (!Number.isFinite(nw) || !Number.isFinite(ntw)) return null;
    return {
      nameWidth: Math.max(120, Math.min(340, Math.round(nw))),
      notesWidth: Math.max(68, Math.min(360, Math.round(ntw)))
    };
  },
  _normalizeTrackingLayout(raw) {
    const out = { grades: {}, pinnedWidth: null, updatedAt: 0, updatedBy: '' };
    if (!raw || typeof raw !== 'object') return out;
    const validGrades = (typeof Util !== 'undefined' && Array.isArray(Util.GRADE_KEYS)) ? Util.GRADE_KEYS : ['י', 'יא', 'יב'];
    if (raw.grades && typeof raw.grades === 'object') {
      validGrades.forEach(g => {
        if (raw.grades[g] && typeof raw.grades[g] === 'object') {
          out.grades[g] = this._normalizeTrackingGradeLayout(raw.grades[g]);
        }
      });
    }
    out.pinnedWidth = this._normalizeTrackingPinnedWidth(raw.pinnedWidth);
    out.updatedAt = Number(raw.updatedAt) || 0;
    out.updatedBy = typeof raw.updatedBy === 'string' ? raw.updatedBy : '';
    return out;
  },
  _readTrackingLayoutCache() {
    try {
      if (typeof Config !== 'undefined' && typeof Config._read === 'function') {
        return Config._read('sd.tracking.layout.v1');
      }
      const raw = localStorage.getItem('sd.tracking.layout.v1');
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  },
  _writeTrackingLayoutCache(layout) {
    try {
      if (typeof Config !== 'undefined' && typeof Config._write === 'function') {
        Config._write('sd.tracking.layout.v1', layout);
      } else {
        localStorage.setItem('sd.tracking.layout.v1', JSON.stringify(layout));
      }
    } catch (e) { /* noop */ }
  },
  trackingLayout() {
    if (this._trackingLayout) return this._trackingLayout;
    const normalized = this._normalizeTrackingLayout(this._readTrackingLayoutCache());
    this._trackingLayout = normalized;
    return normalized;
  },
  _watchTrackingLayout(generation) {
    if (this._trackingLayoutUnsubscribe) { this._trackingLayoutUnsubscribe(); this._trackingLayoutUnsubscribe = null; }
    const db = this._firebase?.db;
    if (!db) return;
    this._trackingLayoutUnsubscribe = db.collection('config').doc('trackingLayout').onSnapshot(
      { includeMetadataChanges: true }, snapshot => {
        if (generation !== this._authGeneration || this._wiping) return;
        if (snapshot.metadata && (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites)) return;
        const normalized = this._normalizeTrackingLayout(snapshot.exists ? (snapshot.data() || null) : null);
        this._trackingLayout = normalized;
        this._writeTrackingLayoutCache(normalized);
        window.dispatchEvent(new CustomEvent('sd:tracking-layout', { detail: normalized }));
      }, error => {
        if (generation !== this._authGeneration) return;
        console.warn('Tracking layout subscription', error);
      });
  },
  saveTrackingGradeLayout(grade, layout, opts = {}) {
    const validGrades = (typeof Util !== 'undefined' && Array.isArray(Util.GRADE_KEYS)) ? Util.GRADE_KEYS : ['י', 'יא', 'יב'];
    if (!validGrades.includes(grade)) return false;
    const normalizedGrade = this._normalizeTrackingGradeLayout(layout);
    const current = this._normalizeTrackingLayout(this.trackingLayout());
    const email = this.identity()?.email || '';
    const now = Date.now();
    /* שדות combined* תוספתיים: שמירה של פריסה שלא כוללת אותם לא מוחקת את הקיים (מקומית; בענן merge לא נוגע). */
    const prevGrade = current.grades[grade] || {};
    const cloudGrade = { ...normalizedGrade };
    ['combinedOrder', 'combinedHiddenCurrent', 'combinedManualDown', 'combinedManualUp'].forEach(field => {
      if (!(field in normalizedGrade) && Array.isArray(prevGrade[field])) normalizedGrade[field] = prevGrade[field].slice();
    });
    if (!('combinedColWidths' in normalizedGrade) && prevGrade.combinedColWidths && typeof prevGrade.combinedColWidths === 'object') {
      normalizedGrade.combinedColWidths = { ...prevGrade.combinedColWidths };
    }
    if (!('combinedSplitPx' in normalizedGrade) && ('combinedSplitPx' in prevGrade)) {
      normalizedGrade.combinedSplitPx = prevGrade.combinedSplitPx;
    }
    if (!('combinedSubjectLights' in normalizedGrade) && prevGrade.combinedSubjectLights && typeof prevGrade.combinedSubjectLights === 'object') {
      const keptLights = {};
      Object.entries(prevGrade.combinedSubjectLights).forEach(([tz, m]) => {
        if (m && typeof m === 'object') keptLights[tz] = { ...m };
      });
      normalizedGrade.combinedSubjectLights = keptLights;
    } else if ('combinedSubjectLights' in normalizedGrade) {
      const del = (typeof firebase !== 'undefined' && firebase && firebase.firestore && firebase.firestore.FieldValue && typeof firebase.firestore.FieldValue.delete === 'function')
        ? () => firebase.firestore.FieldValue.delete() : null;
      const cloudLights = {};
      Object.entries(normalizedGrade.combinedSubjectLights).forEach(([tz, m]) => {
        if (m && typeof m === 'object') cloudLights[tz] = { ...m };
      });
      if (del && prevGrade.combinedSubjectLights && typeof prevGrade.combinedSubjectLights === 'object') {
        Object.entries(prevGrade.combinedSubjectLights).forEach(([tz, prevMap]) => {
          if (!prevMap || typeof prevMap !== 'object') return;
          if (!cloudLights[tz]) {
            cloudLights[tz] = del();
            return;
          }
          Object.keys(prevMap).forEach(subjKey => {
            if (!(subjKey in cloudLights[tz])) cloudLights[tz][subjKey] = del();
          });
        });
      }
      cloudGrade.combinedSubjectLights = cloudLights;
    }
    current.grades[grade] = normalizedGrade;
    current.updatedAt = now;
    current.updatedBy = email;
    this._trackingLayout = current;
    this._writeTrackingLayoutCache(current);

    const timerKey = `grade:${grade}`;
    if (this._trackingLayoutTimers[timerKey]) {
      clearTimeout(this._trackingLayoutTimers[timerKey]);
      delete this._trackingLayoutTimers[timerKey];
    }
    const commit = () => {
      delete this._trackingLayoutTimers[timerKey];
      const db = this._firebase?.db;
      const id = this.identity();
      if (!db || !id || !id.email || this._wiping) return;
      const payload = {
        grades: { [grade]: cloudGrade },
        updatedAt: Date.now(),
        updatedBy: id.email
      };
      db.collection('config').doc('trackingLayout').set(payload, { merge: true }).catch(error => {
        console.warn('Tracking grade layout cloud save failed', error);
      });
    };
    if (opts && opts.immediate) commit();
    else this._trackingLayoutTimers[timerKey] = setTimeout(commit, 350);
    return true;
  },
  saveTrackingPinnedWidth(pinnedWidth, opts = {}) {
    const normalized = this._normalizeTrackingPinnedWidth(pinnedWidth) || { nameWidth: 220, notesWidth: 136 };
    const current = this._normalizeTrackingLayout(this.trackingLayout());
    const email = this.identity()?.email || '';
    const now = Date.now();
    current.pinnedWidth = normalized;
    current.updatedAt = now;
    current.updatedBy = email;
    this._trackingLayout = current;
    this._writeTrackingLayoutCache(current);

    const timerKey = 'pinnedWidth';
    if (this._trackingLayoutTimers[timerKey]) {
      clearTimeout(this._trackingLayoutTimers[timerKey]);
      delete this._trackingLayoutTimers[timerKey];
    }
    const commit = () => {
      delete this._trackingLayoutTimers[timerKey];
      const db = this._firebase?.db;
      const id = this.identity();
      if (!db || !id || !id.email || this._wiping) return;
      const payload = {
        pinnedWidth: normalized,
        updatedAt: Date.now(),
        updatedBy: id.email
      };
      db.collection('config').doc('trackingLayout').set(payload, { merge: true }).catch(error => {
        console.warn('Tracking pinned width cloud save failed', error);
      });
    };
    if (opts && opts.immediate) commit();
    else this._trackingLayoutTimers[timerKey] = setTimeout(commit, 350);
    return true;
  },
  async getAccommodationsSheetSettings() {
    const identity = this.identity(), revision = this._settingsRevision;
    if (!this.configured()) throw new Error('יש להתחבר כדי לקרוא את הגדרת גיליון ההתאמות');
    let doc;
    try { doc = await this._firebase.db.collection('config').doc('rules').get({ source: 'server' }); }
    catch (error) {
      if (!['unavailable', 'deadline-exceeded'].includes(error.code)) throw error;
      const saved = this.accommodationsSheetSettings();
      if (!saved.id) throw error;
      if (identity !== this.identity() || revision !== this._settingsRevision || this._wiping)
        throw new Error('החיבור השתנה במהלך קריאת הגדרת הגיליון');
      this._sheetsWarning('הגדרת הגיליון בענן אינה זמינה; נעשה שימוש בגיבוי המקומי', error);
      return saved;
    }
    if (identity !== this.identity() || revision !== this._settingsRevision || this._wiping)
      throw new Error('החיבור השתנה במהלך קריאת הגדרת הגיליון');
    const data = doc.exists ? doc.data() : {};
    return this._applyAccommodationsSheet(this._normalizeAccommodationsSheet(data.accommodationsSheetId ?? '', data.accommodationsSheetName));
  },
  async getAccommodationsSheetId() {
    return (await this.getAccommodationsSheetSettings()).id;
  },
  async setAccommodationsSheetId(value, sheetName) {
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
    const identity = this.identity(), revision = this._settingsRevision;
    const settings = this._normalizeAccommodationsSheet(id, sheetName ?? this.accommodationsSheetSettings().sheetName);
    await this._firebase.db.collection('config').doc('rules').set({
      accommodationsSheetId: id, accommodationsSheetName: settings.sheetName
    }, { merge: true });
    if (identity !== this.identity() || revision !== this._settingsRevision || this._wiping)
      throw new Error('החיבור השתנה במהלך שמירת הגדרת הגיליון');
    this._applyAccommodationsSheet(settings);
    return id;
  },
  async fetchAccommodations() {
    const data = await this._postAppsScript('getAccommodations', {}, {
      accommodations_sheet_missing: 'לשונית ההתאמות לא נמצאה בגיליון.',
      accommodations_unavailable: 'לא ניתן לקרוא את גיליון ההתאמות מהשרת.'
    });
    if (!data.configured)
      throw new Error('גיליון ההתאמות לא הוגדר. יש לפנות למנהל המערכת להגדרת הגיליון.');
    if (!Array.isArray(data.rows)) throw new Error('נתוני גיליון ההתאמות אינם תקינים');
    const settings = this.accommodationsSheetSettings();
    return {
      configured: true,
      rows: data.rows,
      sheetId: data.sheetId || settings.id || '',
      sheetName: data.sheetName || settings.sheetName || '',
      lastSyncedAt: Date.now(),
      updatedAt: data.updatedAt || null
    };
  },
  async saveVault30Settings(rawSettings) {
    if (!this.configured()) throw new Error('יש להתחבר כדי לשמור את הגדרת כספת 30%');
    const identity = this.identity(), revision = this._settingsRevision;
    const normalized = this._normalizeVault30Sheet({ ...(rawSettings || {}), updatedAt: Date.now() });
    await this._firebase.db.collection('config').doc('rules').set({
      vault30Sheet: normalized
    }, { merge: true });
    if (identity !== this.identity() || revision !== this._settingsRevision || this._wiping)
      throw new Error('החיבור השתנה במהלך שמירת הגדרת כספת 30%');
    return this._applyVault30Sheet(normalized);
  },
  async ensureVault30Tabs({ spreadsheetId, url, subjects, existingTabs, save = true } = {}) {
    const current = this.vault30SheetSettings();
    let id = String(spreadsheetId || '').trim();
    if (!id && url) id = this._normalizeVault30Sheet({ url }).id;
    if (!id) id = current.id;
    if (!id) throw new Error('יש להזין מזהה או קישור תקין לגיליון כספת 30%');
    const subjList = Array.isArray(subjects) && subjects.length
      ? subjects
      : (typeof Vault30 !== 'undefined' ? Vault30.defaultVault30Subjects() : []);
    if (!subjList.length) throw new Error('לא נמצאו מקצועות כשירים להקמת לשוניות בכספת 30%');
    const data = await this._postAppsScript('ensureVault30Tabs', {
      spreadsheetId: id,
      subjects: subjList,
      existingTabs: Array.isArray(existingTabs) ? existingTabs : current.tabs
    }, {
      vault30_not_configured: 'גיליון כספת 30% אינו מוגדר.',
      vault30_invalid_id: 'מזהה גיליון כספת 30% אינו תקין.',
      vault30_no_subjects: 'לא נבחרו מקצועות להקמה.',
      vault30_unavailable: 'לא ניתן לגשת לגיליון כספת 30% ב-Google Sheets.'
    });
    if (!Array.isArray(data.tabs)) throw new Error('תגובת הקמת לשוניות כספת 30% אינה תקינה');
    const nextTabs = data.tabs.map(t => ({ subject: t.subject, sheetId: Number(t.sheetId) }));
    if (save) {
      await this.saveVault30Settings({
        id: data.spreadsheetId || id,
        url: url || (current.id === id ? current.url : ''),
        tabs: nextTabs
      });
    }
    return {
      spreadsheetId: data.spreadsheetId || id,
      tabs: data.tabs
    };
  },
  async fetchVault30({ spreadsheetId, tabs } = {}) {
    const settings = this.vault30SheetSettings();
    const id = String(spreadsheetId || settings.id || '').trim();
    const tabList = Array.isArray(tabs) ? tabs : settings.tabs;
    if (!id) throw new Error('גיליון כספת 30% אינו מוגדר.');
    const data = await this._postAppsScript('getVault30', {
      spreadsheetId: id,
      tabs: tabList
    }, {
      vault30_invalid_id: 'מזהה גיליון כספת 30% אינו תקין.',
      vault30_unavailable: 'לא ניתן לקרוא את גיליון כספת 30% מהשרת.'
    });
    if (!data.configured) throw new Error('גיליון כספת 30% אינו מוגדר.');
    if (!Array.isArray(data.rows)) throw new Error('נתוני כספת 30% אינם תקינים');
    const payload = {
      configured: true,
      spreadsheetId: data.spreadsheetId || id,
      rows: data.rows,
      missingSheetIds: Array.isArray(data.missingSheetIds) ? data.missingSheetIds : [],
      unmappedTabsWithData: Array.isArray(data.unmappedTabsWithData) ? data.unmappedTabsWithData : [],
      lastSyncedAt: Date.now(),
      updatedAt: data.updatedAt || null
    };
    if (typeof Vault30 !== 'undefined' && typeof Vault30.applyRaw === 'function') {
      Vault30.applyRaw(payload);
    }
    return payload;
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
  async markHomeroomSent(homeroomIds, sentAt = new Date().toISOString()) {
    if (!this.configured()) throw new Error('יש להתחבר כדי לעדכן את מועד השליחה למזכירה');
    const ids = [...new Set((homeroomIds || []).filter(Boolean))];
    if (!ids.length) return sentAt;
    if (this._firebase?.db) {
      const db = this._firebase.db;
      const batch = db.batch();
      for (const id of ids) {
        batch.set(db.collection('homeroomSignoffs').doc(id), { sentToSecretaryAt: sentAt }, { merge: true });
      }
      await batch.commit();
    }
    if (this.homeroomAudit?.signoffs) {
      for (const id of ids) {
        this.homeroomAudit.signoffs[id] = { ...(this.homeroomAudit.signoffs[id] || {}), sentToSecretaryAt: sentAt };
      }
      window.dispatchEvent(new CustomEvent('sd:homeroom-audit'));
    }
    return sentAt;
  },
  async resetHomeroomGradeRound(gradeKey) {
    if (!Util.GRADE_KEYS.includes(gradeKey)) throw new Error('שכבה לא תקינה לאיפוס');
    if (!this.configured()) throw new Error('יש להתחבר כדי לאפס סבב אישורים');
    const identity = this.identity();
    return this._enqueue(async () => {
      const denied = Config.requireEdit();
      if (denied) throw new Error(denied.error);
      if (!this.configured() || identity !== this.identity()) throw new Error('החשבון השתנה במהלך האיפוס');
      if (this._batchActive || this._engine.main.dirty || !this._ready || !this.homeroomAudit.ready ||
          this.homeroomAudit.rev > this._engine.main.rev || navigator.onLine === false)
        throw new Error('יש להשלים סנכרון לפני איפוס סבב האישורים');
      const db = this._firebase.db;
      const snapshot = await db.collection('homeroomSignoffs').get({ source: 'server' });
      const targets = snapshot.docs.filter(doc => Util.parseClass('', doc.id).gradeKey === gradeKey);
      const now = Date.now();
      const updatedByName = this.currentUserDisplayName();
      const nextByClass = new Map();
      if (targets.length) {
        const batch = db.batch();
        targets.forEach(doc => {
          const data = doc.data() || {};
          const prevApprovedAt = data.lastApprovedAt || (typeof data.approvedAt === 'number' ? data.approvedAt : 0);
          if (prevApprovedAt > 0) {
            const resetDoc = {
              status: 'pending',
              decisions: {},
              pendingStudents: [],
              decisionRev: (data.decisionRev || 0) + 1,
              lastApprovedAt: prevApprovedAt,
              approvalResetReason: 'new_round',
              approvalResetAdded: 0,
              approvalResetRemoved: 0,
              updatedAt: now,
              updatedBy: identity.email,
              updatedByName
            };
            batch.set(doc.ref, resetDoc);
            nextByClass.set(doc.id, resetDoc);
          } else {
            batch.delete(doc.ref);
            nextByClass.set(doc.id, null);
          }
        });
        await batch.commit();
      }
      if (this.homeroomAudit?.signoffs) {
        for (const key of Object.keys(this.homeroomAudit.signoffs)) {
          if (Util.parseClass('', key).gradeKey !== gradeKey) continue;
          const next = nextByClass.get(key);
          if (next) this.homeroomAudit.signoffs[key] = next;
          else delete this.homeroomAudit.signoffs[key];
        }
        for (const [key, next] of nextByClass.entries()) {
          if (next) this.homeroomAudit.signoffs[key] = next;
        }
        window.dispatchEvent(new CustomEvent('sd:homeroom-audit'));
      }
      await this.refreshHomeroomPortal().catch(err => console.warn('Homeroom portal refresh after round reset', err));
      return { resetCount: targets.length };
    });
  },
  waitForAuthReady() {
    const auth = this._firebase?.auth;
    if (auth && typeof auth.authStateReady === 'function') {
      return auth.authStateReady();
    }
    return this._authInitializedPromise || Promise.resolve();
  },
  _stopGroupTransfers() {
    if (this._transferWatchStop) { this._transferWatchStop(); this._transferWatchStop = null; }
    this.transferRequests = [];
    window.dispatchEvent(new CustomEvent('sd:group-transfers'));
  },
  _watchGroupTransfers(generation) {
    this._stopGroupTransfers();
    if ((typeof GroupTransfers !== 'undefined' && GroupTransfers.mobile?.()) ||
        (typeof HomeroomMobile !== 'undefined' && HomeroomMobile.mobile?.())) return;
    const db = this._firebase?.db;
    if (!db || typeof GroupTransfers === 'undefined' || !GroupTransfers.watchTransferRequests) return;
    if (typeof GroupTransfers.setTzMap === 'function') {
      const tzRef = db.collection('transferPrivate').doc('tzMap');
      if (typeof tzRef.get === 'function') {
        tzRef.get().then(doc => {
          if (generation === this._authGeneration && doc && doc.exists) {
            GroupTransfers.setTzMap(doc.data()?.tzMap);
          }
        }).catch(() => {});
      }
    }
    this._transferWatchStop = GroupTransfers.watchTransferRequests(db, requests => {
      if (generation !== this._authGeneration) return;
      this.transferRequests = Array.isArray(requests) ? requests : [];
      window.dispatchEvent(new CustomEvent('sd:group-transfers'));
    }, error => {
      if (generation !== this._authGeneration) return;
      console.error('Group transfers subscription', error);
    });
  },
  _stopHomeroomAudit() {
    this._auditUnsubscribes.forEach(unsubscribe => unsubscribe());
    this._auditUnsubscribes = [];
    this._homeroomPortalEnsuredSnapshot = '';
    this.homeroomAudit = { signoffs: {}, snapshotId: '', ready: false, error: '' };
    window.dispatchEvent(new CustomEvent('sd:homeroom-audit'));
  },
  _watchHomeroomAudit(generation) {
    const loaded = new Set(), state = this.homeroomAudit;
    const changed = () => {
      state.ready = loaded.size === 2 && !state.error;
      window.dispatchEvent(new CustomEvent('sd:homeroom-audit'));
      this._queueHomeroomWork();
    };
    const fail = error => {
      if (generation !== this._authGeneration) return;
      state.error = error.message || 'טעינת אישורי הכיתות נכשלה';
      changed();
      console.error('Homeroom audit subscription', error);
    };
    for (const name of ['homeroomSignoffs', 'meta']) {
      const ref = name === 'meta' ? this._firebase.db.collection('snapshots').doc('meta') : this._firebase.db.collection(name);
      this._auditUnsubscribes.push(ref.onSnapshot({ includeMetadataChanges: true }, snapshot => {
        if (generation !== this._authGeneration || snapshot.metadata?.fromCache || snapshot.metadata?.hasPendingWrites) return;
        if (name === 'meta') {
          state.snapshotId = snapshot.exists ? snapshot.data().rosterSnapshotId || snapshot.data().snapshotId : '';
          state.rev = snapshot.exists ? snapshot.data().rev : 0;
          state.reconciliation = snapshot.exists ? snapshot.data().homeroomReconciliation || null : null;
          if (this._ready && state.rev > this._engine.main.rev)
            this.checkCloudMeta().catch(error => this._recordFailure(error));
        } else {
          const values = Object.create(null);
          snapshot.forEach(doc => { values[doc.id] = doc.data(); });
          state.signoffs = values;
        }
        loaded.add(name);
        changed();
      }, fail));
    }
    if (typeof HomeroomMobile !== 'undefined') {
      const reports = this._firebase.db.collection('homeroomReports').where('status', '==', 'open');
      this._auditUnsubscribes.push(reports.onSnapshot(snapshot => {
        if (generation === this._authGeneration && !snapshot.metadata?.fromCache && !snapshot.metadata?.hasPendingWrites)
          this._queueHomeroomWork();
      }, error => {
        console.error('Homeroom reports subscription', error);
        window.dispatchEvent(new CustomEvent('sd:cloud-auto-error',
          { detail: { error: `טעינת דיווחי מחנכים נכשלה: ${error.message}` } }));
      }));
    }
  },
  async sendHomeroomAuditViaAppsScript({ sheets, title = '', secretaryEmail, message = '', scopeLabel = '' } = {}) {
    if (!Array.isArray(sheets) || !sheets.length || sheets.some(sheet =>
      !sheet || typeof sheet.title !== 'string' || !sheet.title || !Array.isArray(sheet.rows) ||
      sheet.rows.length < 4 || sheet.rows.some((row, i) => !Array.isArray(row) ||
        (i === 0 ? row.length !== 1 : i === 1 ? row.length !== 0 : row.length !== 8) ||
        row.some(value => typeof value !== 'string' && (typeof value !== 'number' || !Number.isFinite(value)))) ||
      sheet.rows.slice(3).some(row => typeof row[1] !== 'string')) ||
      new Set(sheets.map(sheet => sheet.title.toLowerCase())).size !== sheets.length)
      throw new Error('אין פערים לייצוא או שמבנה הדוח אינו תקין');
    const address = this._normalizeSecretaryEmail(secretaryEmail);
    if (!address) throw new Error('יש להגדיר את מייל המזכירה בהגדרות המערכת לפני השליחה');
    const data = await this._postAppsScript('sendHomeroomAuditToSecretary', {
      sheets,
      title: typeof title === 'string' && title.trim() ? title.trim() : `פערי מצבת לאתי המלכה ${new Date().toISOString().slice(0, 10)}`,
      secretaryEmail: address,
      message: typeof message === 'string' ? message.trim() : '',
      scopeLabel: typeof scopeLabel === 'string' ? scopeLabel.trim() : '',
      senderName: typeof this.currentUserDisplayName === 'function' ? this.currentUserDisplayName() : ''
    }, {
      forbidden: 'למשתמש הנוכחי אין הרשאה לשלוח דוחות למזכירה.',
      invalid_email: 'כתובת מייל המזכירה אינה תקינה.',
      invalid_export: 'אין פערים לייצוא או שמבנה הדוח אינו תקין.'
    });
    const sheetUrl = data.sheetUrl || data.url || '';
    const fileId = data.fileId || data.spreadsheetId || '';
    if (!fileId || !/^https:\/\/docs\.google\.com\/spreadsheets\/d\//.test(sheetUrl))
      throw new Error('תשובת שירות השליחה אינה תקינה');
    return { fileId, spreadsheetId: fileId, sheetUrl, url: sheetUrl };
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
  async exportBackup(filename) {
    await Config.ready;
    if (this._wiping) throw new Error('לא ניתן לייצא בזמן מחיקת ההפעלה המקומית');
    const backup = { ...this.buildState(), tracking: Tracking.data, mappingProfiles: Config.mappingProfiles };
    const blob = new Blob([JSON.stringify(backup)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename || `school-dashboard-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  },
  async _deleteCollectionInBatches(db, collectionName) {
    const snap = await db.collection(collectionName).get({ source: 'server' });
    for (let i = 0; i < snap.docs.length; i += 450) {
      const batch = db.batch();
      snap.docs.slice(i, i + 450).forEach(doc => batch.delete(doc.ref));
      await batch.commit();
    }
  },
  async resetForNewYear() {
    if (!this.configured() || !this.isAdmin()) throw new Error('פעולה זו מותרת למנהל מערכת בלבד');
    if (this._wiping || this._batchActive) throw new Error('לא ניתן לאפס בזמן פעולה פעילה');
    return this._enqueue(async () => {
      if (!this.configured() || !this.isAdmin()) throw new Error('פעולה זו מותרת למנהל מערכת בלבד');
      await Config.ready;
      const db = this._firebase.db, email = this.identity().email;
      for (const col of ['homeroomSignoffs', 'homeroomReports', 'groupTransfers', 'homeroomPrivate', 'transferPrivate', 'overrides']) {
        await this._deleteCollectionInBatches(db, col);
      }
      await db.collection('homeroomPortal').doc('index').delete().catch(() => {});
      await db.collection('transferPortal').doc('index').delete().catch(() => {});
      const cleanState = {
        app: 'schoolDashboard', version: 1, schema: 2, updatedAt: Date.now(),
        rosterData: null, bagrutData: null, groupsData: null, sadinData: null,
        rosterOverrides: {}, ghostClasses: {}, classReviews: {}, studentMeta: {},
        customQuestionnaires: Config.rulesForGrade('12'),
        cohortProfiles: Config.data.cohortProfiles,
        gradeCohortMap: Config.data.gradeCohortMap,
        classNicknames: Config.data.classNicknames,
        specialEdClasses: Config.data.specialEdClasses,
        accommodationClusters: Config.data.accommodationClusters,
        rosterMismatchDismissed: {}, dismissedGroupAnomalies: {},
        readinessDoneSubjects: {},
        readinessAutoHidePct: Config.normalizeReadinessAutoHidePct(Config.data.readinessAutoHidePct),
        referenceCatalog: Config.data.referenceCatalog || null,
        reconciliationDiff: null,
        lastMashovImportAt: 0,
        fileTimestamps: { masterRoster: null, groupsData: null, sadinData: null, bagrutData: null }
      };
      const [mainMeta, trackMeta] = await Promise.all([
        db.collection('snapshots').doc('meta').get({ source: 'server' }),
        db.collection('snapshots').doc('tracking_meta').get({ source: 'server' })
      ]);
      const mainRev = mainMeta.exists ? (mainMeta.data().rev || 0) : (this._engine.main.rev || 0);
      const trackRev = trackMeta.exists ? (trackMeta.data().rev || 0) : (this._engine.tracking.rev || 0);
      const emptyTracking = { app: 'schoolDashboardTracking', v: 1, tracking: {}, work: {} };
      const mainRes = await this._transport.writeStream(cleanState, mainRev, email, false);
      const trackRes = await this._transport.writeStream(emptyTracking, trackRev, email, true);
      if (mainRes?.conflict || trackRes?.conflict) throw new Error('זוהתה התנגשות סנכרון בזמן האיפוס; יש לנסות שוב');
      this._transport.overrides = {};
      this._transport.rosterData = null;
      this._engine.main.rev = mainRes.rev;
      this._engine.main.base = cleanState;
      this._engine.main.dirty = false;
      this._engine.tracking.rev = trackRes.rev;
      this._engine.tracking.base = emptyTracking;
      this._engine.tracking.dirty = false;
      this._tabRev = mainRes.rev;
      this._persistDirty();
      for (const key of ['masterRoster', 'groupsData', 'sadinData', 'bagrutData', 'accommodationsCache', 'rosterCleared', 'ignoredIds']) {
        const storageKey = Config.KEYS[key];
        if (!storageKey) continue;
        delete Config._memory[storageKey];
        if (Config._cache) delete Config._cache[storageKey];
        try { localStorage.removeItem(storageKey); } catch (e) {}
      }
      for (const annualKey of ['sd.homeroom.reporterName', 'sd.transfer.teacherName', 'sd.homeroom.deferred']) {
        try { localStorage.removeItem(annualKey); } catch (e) {}
      }
      if (Config._idb && typeof Config._idbClearDatasets === 'function') {
        try { await Config._idbClearDatasets(); } catch (e) {}
      }
      Config.data.rosterOverrides = {};
      Config.data.ghostClasses = {};
      Config.data.classReviews = {};
      Config.data.traineeExceptions = {};
      Config.data.rosterMismatchDismissed = {};
      Config.data.dismissedGroupAnomalies = {};
      Config.data.readinessDoneSubjects = {};
      Config.data.reconciliationDiff = null;
      Config.data.lastMashovImportAt = 0;
      Config._ignoredCache = null;
      Config._invalidateRoster();
      if (typeof Config._save === 'function') Config._save();
      Tracking.data = {};
      this._work = {};
      if (typeof Accommodations !== 'undefined') Accommodations.clear();
      this.homeroomAudit = { signoffs: {}, snapshotId: '', ready: true, error: '', rev: mainRes.rev };
      this._homeroomPortalEnsuredSnapshot = '';
      this._setMeta({ rev: mainRes.rev, syncedAt: this.serverNow() });
      try { await this.recordSyncLog('import', 'ok'); } catch (e) {}
      this.emitStatus();
      window.dispatchEvent(new CustomEvent('sd:homeroom-audit'));
      this._suppress++;
      try {
        window.dispatchEvent(new CustomEvent('sd:roster-changed'));
      } finally { this._suppress--; }
      window.dispatchEvent(new CustomEvent('sd:cloud-rebased'));
    });
  },
  init() {
    this._authGeneration = 0;
    this._migrationReady = Promise.resolve();
    this._authInitialized = false;
    this._authInitializedPromise = new Promise(resolve => { this._authInitializedResolve = resolve; });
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
        const auth = app.auth();
        if (firebase.auth?.Auth?.Persistence?.LOCAL && typeof auth.setPersistence === 'function') {
          auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL).catch(() => {});
        }
        return { auth, db: app.firestore(), createGoogleProvider: () => new firebase.auth.GoogleAuthProvider(),
          serverTimestamp: () => firebase.firestore.FieldValue.serverTimestamp() };
      })();
      this._transport = new FirebaseTransport(this._firebase);
      this._firebase.auth.onAuthStateChanged(user => {
        if (!this._authInitialized) {
          this._authInitialized = true;
          this._authInitializedResolve?.(user || null);
        }
        this._acceptFirebaseUser(user).catch(error => console.error('Firebase auth state', error));
        if (!user && ((typeof GroupTransfers !== 'undefined' && GroupTransfers.mobile()) ||
            (typeof HomeroomMobile !== 'undefined' && HomeroomMobile.mobile())))
          this.signInTransfer().catch(error => console.error('Transfer anonymous authentication', error));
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
    const transferImport = event => {
      if (typeof GroupTransfers === 'undefined' || this._suppress || !this.configured()) return;
      if (event.type === 'sd:dataset-changed' && !['groupsData', 'all'].includes(event.detail?.key)) return;
      const roster = Config.getRosterEntry()?.data, groups = Config.getDataset('groupsData')?.data;
      if (roster === this._transferRosterSource && groups === this._transferGroupsSource) return;
      const changedGroups = event.type === 'sd:dataset-changed' && groups !== this._transferGroupsSource;
      this._transferRosterSource = roster;
      this._transferGroupsSource = groups;
      this._transferImport = true;
      this._transferGroupsChanged ||= changedGroups && !!groups;
      if (!this._batchActive) this._enqueue(() => this.flushTransferImports()).catch(error => console.error('Transfer refresh', error));
    };
    window.addEventListener('sd:roster-changed', transferImport);
    window.addEventListener('sd:dataset-changed', transferImport);
    window.addEventListener('sd:accommodations', () => {
      if (typeof Accommodations !== 'undefined' && Accommodations.state?.configured &&
          !Accommodations.state.loading && !Accommodations.state.stale) {
        this._queueAccommodationsPortal();
      }
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.configured()) {
        this.checkCloudMeta().catch(error => console.error('Firebase refresh', error));
        this._queueHomeroomWork();
      }
    });
    window.addEventListener('offline', () => { this._offline = true; this.emitStatus(); });
    window.addEventListener('online', () => {
      this._offline = false; this.emitStatus(); this._retryNow(); this._queueHomeroomWork();
    });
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