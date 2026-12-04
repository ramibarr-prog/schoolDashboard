/* =====================================================================
   storage.js – סנכרון ענן אוטומטי (Google Apps Script), עם הגנות אבטחה
   ומונע דריסות עיוורות באמצעות גרסאות שרת.
   ===================================================================== */
const CLOUD_DECRYPT_ERROR = 'לא ניתן לפענח את הנתונים. ייתכן שהם פגומים או שהוצפנו במפתח אחר';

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

const LEGACY_KEYS = ['sd.config.v2', 'sd.masterRoster.v2', 'sd.groupsData.v2', 'sd.sadinData.v2',
  'sd.bagrutData.v2', 'sd.tracking.v1', 'sd.ignoredIds.v1', 'sd.rosterClearedByUser.v1',
  'sd.cloud.meta', 'sd.cloud.passcode', 'sd.accommodations.cache.v1',
  'schoolDashboard.bagrut.pins.v1', 'sd.bagrut.deferred.v1'];
const LOCAL_PREF_KEYS = new Set(['sd.cloud.url', 'sd.cloud.clientId', 'sd.cloud.log',
  'sd.tracking.columns.v1', 'schoolDashboard.groupDesk.v1', 'schoolDashboard.hotspots.riskRules.v2',
  'schoolDashboard.bagrut.colWidths.v1', 'schoolDashboard.bagrut.workSplit.v1',
  'sd.prefs.mappingProfiles.v1', 'sd.migration.v1']);

const CloudSync = {
  LS: { url: 'sd.cloud.url', clientId: 'sd.cloud.clientId' },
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
  _authTimer: null,
  _refreshTimer: null,
  _onboarding: false,
  _engine: null,
  _work: {},
  _samples: [],
  skewMs: 0,
  _channel: null,
  _metaTimer: null,
  _operationSettings: null,
  _failure: null,
  _offline: navigator.onLine === false,
  _networkFailures: 0,
  _retryAttempt: 0,
  _retryTimer: null,
  _retryAt: 0,
  _saving: false,
  _pushing: false,
  _lastSavedAt: 0,
  keyCache: new Map(),
  _keyPending: new Map(),
  sealSalt: null,
  _keyEpoch: 0,
  _keyContext: null,
  _migrationReady: null,
  _legacy: null,
  _migrationRunning: false,
  _teamKey: '',
  serverNow() { return Date.now() + this.skewMs; },

  /* ---------- הגדרות ---------- */
  _clearKeys() {
    this._keyEpoch++;
    this.keyCache.clear();
    this._keyPending.clear();
    this.sealSalt = null;
    this._keyContext = null;
  },
  _clearTeamKey() {
    this._teamKey = '';
    this._clearKeys();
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
    const fatal = ['forbidden', 'invalid_envelope', 'payload_too_large', 'file_id_missing',
      'multiple_files', 'unknown_action', 'protocol'].includes(error.code);
    this._failure = { message: error.message, code: error.code || '', fatal };
    if (['busy', 'server', 'internal_error', 'timeout', 'network'].includes(error.code)) this._scheduleRetry();
    this.emitStatus();
  },
  _ensureKeyContext(pass) {
    const url = this.url();
    if (pass !== this.passcode()) throw new Error('מפתח הצוות השתנה במהלך ההצפנה');
    if (!this._keyContext || this._keyContext.pass !== pass || this._keyContext.url !== url) {
      this._clearKeys();
      this._keyContext = { pass, url };
    }
  },
  _get(k) { try { return localStorage.getItem(this.LS[k]) || ''; } catch (e) { return ''; } },
  _set(k, v) { if (v) localStorage.setItem(this.LS[k], v); else localStorage.removeItem(this.LS[k]); },
  url() { return (this._get('url') || '').trim(); },
  clientId() { return this._get('clientId') || Config.GOOGLE_CLIENT_ID; },
  passcode() { return this._teamKey; },
  identity() {
    if (this._identity && this._identity.exp * 1000 <= Date.now()) this._expireGoogle();
    return this._identity;
  },
  isAdmin() { return !!this.identity() && this._isAdmin; },
  _setAdmin(value) {
    if (this._isAdmin === value) return;
    this._isAdmin = value;
    window.dispatchEvent(new CustomEvent('sd:cloud-admin'));
  },
  configured() { return !!(this.url() && this.identity()); },
  saveSettings({ url, clientId }) {
    const previousUrl = this.url(), previousClientId = this.clientId();
    if (url && new URL(String(url).trim()).protocol !== 'https:') throw new Error('כתובת הענן חייבת להשתמש ב-HTTPS');
    if (url !== undefined) this._set('url', String(url).trim());
    if (clientId !== undefined) this._set('clientId', String(clientId).trim());
    if (this.clientId() !== previousClientId) {
      const wasSignedIn = !!this._identity;
      this.signOutGoogle();
      if (!wasSignedIn) window.dispatchEvent(new CustomEvent('sd:google-ready'));
    }
    if (this.url() !== previousUrl || this.clientId() !== previousClientId) {
      this._clearTeamKey();
      this._setAdmin(false);
      this._clearPushTimers();
      this._clearRetry();
      if (this._requestController) this._requestController.abort();
      this._failure = null;
      this._retryAttempt = 0;
      this._lastSavedAt = 0;
      this._revision++;
      this._settingsRevision++;
      this._ready = false;
      this._tabRev = 0;
      if (this._engine) {
        this._engine.main.base = null;
        this._engine.main.rev = 0;
        this._engine.tracking.rev = 0;
        this._engine.legacyTracking = null;
      }
      this._samples = [];
      this.skewMs = 0;
      this._setMeta({ syncedAt: 0, rev: 0 });
      this.emitStatus({ kind: 'none', text: '', updatedAt: 0 });
    }
  },
  acceptGoogleCredential(token) {
    if (this._wiping) throw new Error('לא ניתן להתחבר בזמן מחיקת הנתונים המקומיים');
    let claims;
    try {
      const parts = token.split('.');
      if (parts.length !== 3) throw new Error('invalid token');
      claims = JSON.parse(new TextDecoder().decode(this._unb64(parts[1].replace(/-/g, '+').replace(/_/g, '/'))));
    } catch (e) { throw new Error('לא התקבלו פרטי התחברות תקינים מ-Google'); }
    if (!claims || typeof claims.email !== 'string' || !claims.email || claims.aud !== this.clientId() ||
        !Number.isFinite(Number(claims.exp)) || Number(claims.exp) * 1000 <= Date.now()) {
      throw new Error('פרטי ההתחברות פגי תוקף או אינם תקינים. יש להתחבר מחדש עם Google');
    }
    this._clearTeamKey();
    this._setAdmin(false);
    this._identity = { token, email: claims.email, exp: Number(claims.exp) };
    this._failure = null;
    this._revision++;
    this._settingsRevision++;
    this._ready = false;
    clearTimeout(this._authTimer);
    clearTimeout(this._refreshTimer);
    this._authTimer = setTimeout(() => this._expireGoogle(), Math.min(2147483647, Math.max(0, claims.exp * 1000 - Date.now())));
    const identity = this._identity;
    this._refreshTimer = setTimeout(() => {
      const id = window.google && window.google.accounts && window.google.accounts.id;
      if (!id || typeof id.prompt !== 'function') { this._expireGoogle(); return; }
      try {
        id.prompt(notification => {
          if (this._identity === identity && (notification.isNotDisplayed() || notification.isSkippedMoment() || notification.isDismissedMoment()))
            this._expireGoogle();
        });
      } catch (error) {
        console.error('google credential refresh', error);
        if (this._identity === identity) this._expireGoogle();
      }
    }, Math.max(0, claims.exp * 1000 - Date.now() - 300000));
    this.emitStatus({ kind: this.status.kind === 'conflict' ? 'conflict' : 'none', text: this.status.kind === 'conflict' ? this.status.text : '' });
    window.dispatchEvent(new CustomEvent('sd:cloud-auth'));
  },
  _expireGoogle() { this.signOutGoogle({ expired: true }); },
  signOutGoogle({ expired = false } = {}) {
    clearTimeout(this._authTimer);
    clearTimeout(this._refreshTimer);
    this._clearPushTimers();
    this._clearRetry();
    this._clearTeamKey();
    const googleId = window.google && window.google.accounts && window.google.accounts.id;
    if (!expired) {
      if (googleId && typeof googleId.disableAutoSelect === 'function') googleId.disableAutoSelect();
    }
    if (!this._identity) return;
    this._identity = null;
    this._setAdmin(false);
    this._revision++;
    this._settingsRevision++;
    this._ready = false;
    if (this._requestController) this._requestController.abort();
    window.dispatchEvent(new CustomEvent('sd:cloud-signedout'));
    if (this.status.kind !== 'conflict') this.emitStatus({ kind: 'error', text: 'נדרשת התחברות מחדש עם Google. הנתונים נשמרו מקומית.', error: '' });
  },
  renderGoogleButton(element) {
    const id = window.google && window.google.accounts && window.google.accounts.id;
    if (!element || !id) return;
    id.initialize({ client_id: this.clientId(), callback: response => {
      try { this.acceptGoogleCredential(response.credential); }
      catch (e) { this.emitStatus({ kind: 'error', text: e.message, error: e.message }); }
    } });
    id.renderButton(element, { theme: 'outline', size: 'large', shape: 'pill', text: 'continue_with', locale: 'he', width: 320 });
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
    return this.pushCloudState({ auto: true });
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
  emitStatus(patch) {
    if (patch) this.status = { ...this.status, ...patch };
    const conflict = this._engine && this._engine.conflictRev !== null;
    const failure = this._failure;
    const locked = this._wiping || !this.url();
    const auth = !this._identity;
    this.status.kind = locked ? 'locked' : auth ? 'auth' : failure?.fatal ? 'fatal' :
      this._offline || navigator.onLine === false ? 'offline' : conflict ? 'conflict' :
      failure ? 'error' : !this.passcode() || (!this._ready && !this._saving) ? 'locked' :
      this._saving ? 'saving' : this.hasUnpublished() ? 'pending' : 'idle';
    this.status.error = failure?.message || '';
    this.status.updatedAt = this._lastSavedAt;
    this.status.retryAt = this._retryAt;
    window.dispatchEvent(new CustomEvent('sd:cloud-status', { detail: this.status }));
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
      if (this._legacy) return;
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
  teamJoinLink() {
    if (!this.url()) throw new Error('יש להגדיר כתובת ענן לפני שיתוף');
    const json = JSON.stringify({ url: this.url(), ...(this.clientId() !== Config.GOOGLE_CLIENT_ID ? { clientId: this.clientId() } : {}) });
    const hash = this._b64(new TextEncoder().encode(json)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return `${location.origin}${location.pathname}${location.search}#cloud=${hash}`;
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

  /* ---------- הצפנה במפתח הצוות - מבוססת AES-GCM בלבד ---------- */
  _b64(buf) {
    const bytes = new Uint8Array(buf), chunks = [];
    for (let i = 0; i < bytes.length; i += 32768) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 32768)));
    return btoa(chunks.join(''));
  },
  _unb64(str) {
    const binary = atob(str), bytes = new Uint8Array(binary.length);
    for (let start = 0; start < binary.length; start += 32768) {
      const end = Math.min(start + 32768, binary.length);
      for (let i = start; i < end; i++) bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  },
  async _key(pass, salt, iterations = 600000) {
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  },
  async _cachedKey(pass, salt, iterations = 600000) {
    this._ensureKeyContext(pass);
    const id = `${iterations}:${this._b64(salt)}`, epoch = this._keyEpoch;
    if (this.keyCache.has(id)) return this.keyCache.get(id);
    if (this._keyPending.has(id)) return this._keyPending.get(id);
    const pending = this._key(pass, salt, iterations).then(key => {
      if (epoch !== this._keyEpoch || pass !== this.passcode() || this._keyContext.url !== this.url())
        throw new Error('החיבור השתנה במהלך ההצפנה');
      this.keyCache.set(id, key);
      return key;
    }).finally(() => {
      if (this._keyPending.get(id) === pending) this._keyPending.delete(id);
    });
    this._keyPending.set(id, pending);
    return pending;
  },
  async seal(obj, { compress = false } = {}) {
    const text = JSON.stringify(obj), pass = this.passcode();
    if (!pass) throw new Error('מפתח ההצפנה אינו זמין. יש להתחבר ולסנכרן עם הענן');
    if (!(window.crypto && crypto.subtle)) throw new Error('הדפדפן אינו תומך בהצפנה מאובטחת');
    this._ensureKeyContext(pass);
    const keyEpoch = this._keyEpoch;
    let bytes = new TextEncoder().encode(text), z;
    if (compress && typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined') {
      try {
        bytes = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
        z = 'gzip';
      } catch (e) { console.warn('tracking compression unavailable', e); bytes = new TextEncoder().encode(text); }
    }
    if (keyEpoch !== this._keyEpoch) throw new Error('החיבור השתנה במהלך ההצפנה');
    this._ensureKeyContext(pass);
    const salt = this.sealSalt || (this.sealSalt = crypto.getRandomValues(new Uint8Array(16)));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await this._cachedKey(pass, salt), bytes);
    const envelope = { enc: 'aes2', salt: this._b64(salt), iv: this._b64(iv), data: this._b64(ct), ...(z ? { z } : {}) };
    if (new TextEncoder().encode(JSON.stringify(envelope)).length > 7000000) {
      console.warn('cloud payload exceeds 7 MB');
      window.dispatchEvent(new CustomEvent('sd:cloud-size-warning'));
    }
    return envelope;
  },
  async open(env) {
    if (!env || typeof env !== 'object') throw new Error('תמונת מצב ריקה בענן');
    if (env.enc === 'none') {
      throw new Error('הנתונים בענן אינם מוצפנים. יש להשתמש בתמונת מצב מוצפנת');
    }
    const pass = this.passcode();
    if (!pass) throw new Error('מפתח ההצפנה אינו זמין. יש להתחבר ולסנכרן עם הענן');
    if (env.enc !== 'aes1' && env.enc !== 'aes2') throw new Error('פורמט הצפנה לא מוכר או שאינו נתמך מסיבות אבטחה');
    if (!(window.crypto && crypto.subtle)) throw new Error('הדפדפן אינו תומך בפענוח');
    if (env.z !== undefined && (env.z !== 'gzip' || typeof DecompressionStream === 'undefined'))
      throw new Error('דחיסת קובץ הענן אינה נתמכת בדפדפן זה');
    const key = await this._cachedKey(pass, this._unb64(env.salt), env.enc === 'aes1' ? 100000 : 600000);
    let pt;
    try {
      pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: this._unb64(env.iv) }, key, this._unb64(env.data));
    } catch (e) { throw new Error(CLOUD_DECRYPT_ERROR); }
    if (env.z === 'gzip') {
      try { pt = await new Response(new Blob([pt]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(); }
      catch (e) { throw new Error('קובץ הענן הדחוס פגום'); }
    }
    try {
      return JSON.parse(new TextDecoder().decode(pt));
    }
    catch (e) { throw new Error('נתוני קובץ הענן אינם תקינים'); }
  },

  /** שגיאת רשת / ביטול בקשה → הודעה ברורה בעברית; שגיאות אחרות (כבר בעברית או לא קשורות לרשת) עוברות כמות שהן */
  _networkError(e) {
    const text = String((e && e.message) || '');
    if (e && e.name === 'AbortError') {
      const error = new Error('החיבור לענן פג (זמן תגובה ארוך מדי). הנתונים נשמרו מקומית.');
      error.code = 'timeout';
      return error;
    }
    if (navigator.onLine === false || (e && e.name === 'TypeError') || /Failed to fetch|Load failed|NetworkError|Network request failed/i.test(text)) {
      const error = new Error('אין חיבור לרשת או ששרת הענן אינו זמין. הנתונים נשמרו מקומית; אפשר לנסות לסנכרן שוב.');
      error.code = 'network';
      this._networkFailures++;
      if (!this._offline && (navigator.onLine === false || this._networkFailures >= 2)) {
        this._offline = true;
        this.emitStatus();
      }
      return error;
    }
    return e;
  },

  /* ---------- תקשורת ---------- */
  async _busyWait(delay) {
    const controller = new AbortController();
    this._requestController = controller;
    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, delay);
        controller.signal.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(new Error('החיבור השתנה במהלך הסנכרון'));
        }, { once: true });
      });
    } finally {
      if (this._requestController === controller) this._requestController = null;
    }
  },
  async askAi(payload, { signal } = {}) {
    if (this._wiping) throw new Error('החיבור אינו זמין בזמן מחיקת הנתונים');
    const url = this.url(), identity = this.identity(), revision = this._settingsRevision;
    if (!url || new URL(url).protocol !== 'https:' || !identity) throw new Error('נדרשת התחברות לענן');
    const controller = new AbortController();
    let timedOut = false;
    const failures = new WeakSet();
    const failure = (message, reason) => {
      const error = Object.assign(new Error(message), { reason });
      failures.add(error);
      return error;
    };
    const abort = () => controller.abort();
    if (signal) {
      if (signal.aborted) abort();
      else signal.addEventListener('abort', abort, { once: true });
    }
    const timer = setTimeout(() => { timedOut = true; abort(); }, 35000);
    try {
      const response = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'aiAsk', question: payload.question, context: payload.context, idToken: identity.token }),
        signal: controller.signal
      });
      if (!response.ok) throw failure('לא ניתן לקבל תשובה כרגע', `http_${Number(response.status) || 0}`);
      let result;
      try { result = await response.json(); }
      catch (error) {
        if (controller.signal.aborted) throw error;
        throw failure('שרת הענן החזיר תשובה לא תקינה', 'protocol');
      }
      if (this._wiping || this.identity() !== identity || this._settingsRevision !== revision)
        throw failure('החיבור השתנה במהלך הבקשה', 'session_changed');
      if (!result || result.proto !== 2) throw failure('שרת הענן לא עודכן', 'protocol');
      if (!result.ok) {
        const messages = {
          AI_NOT_CONFIGURED: 'שירות ה-AI עדיין לא הוגדר',
          AI_QUOTA: 'מכסת השאלות נוצלה זמנית. נסו שוב מאוחר יותר',
          AI_BLOCKED: 'לא ניתן להשיב על השאלה הזאת',
          AI_ERROR: 'לא ניתן לקבל תשובה כרגע',
          unauthorized: 'נדרשת התחברות מחדש', token_expired: 'נדרשת התחברות מחדש',
          forbidden: 'החשבון אינו מורשה', auth_unavailable: 'לא ניתן לאמת את החשבון כרגע'
        };
        const status = Number(result.httpStatus);
        const reasons = ['not_configured', 'gemini_failure', 'server'];
        const reason = Number.isInteger(status) && status >= 100 && status <= 599 ? `http_${status}` :
          reasons.includes(result.reason) ? result.reason :
          Object.prototype.hasOwnProperty.call(messages, result.error) ? result.error : 'server';
        throw failure(messages[result.error] || 'לא ניתן לקבל תשובה כרגע', reason);
      }
      if (typeof result.answer !== 'string' || !result.answer) throw failure('לא התקבלה תשובה', 'protocol');
      return result.answer;
    } catch (error) {
      const known = error && typeof error === 'object' && failures.has(error);
      const reason = controller.signal.aborted ? (timedOut ? 'timeout' : 'abort') : known ? error.reason : 'network';
      console.warn('AI request failed:', reason);
      if (controller.signal.aborted) throw failure(timedOut ? 'הזמן להמתנה הסתיים.' : 'הבקשה בוטלה.', reason);
      if (known) throw error;
      throw failure('לא ניתן להתחבר לשירות כרגע', reason);
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', abort);
    }
  },
  async _post(body) {
    if (this._wiping) throw new Error('הסנכרון חסום בזמן מחיקת הנתונים המקומיים');
    const url = this.url();
    if (!url) throw new Error('לא הוגדרה כתובת סנכרון ענן');
    if (new URL(url).protocol !== 'https:') throw new Error('כתובת הענן חייבת להשתמש ב-HTTPS');
    const identity = this.identity();
    const settingsRevision = this._settingsRevision;
    if (!identity) throw new Error('נדרשת התחברות מחדש עם Google. הנתונים נשמרו מקומית.');
    const delays = [0, 2000, 5000, 15000, 30000];
    for (let attempt = 0; attempt < delays.length; attempt++) {
      if (this._wiping || this.identity() !== identity || settingsRevision !== this._settingsRevision)
        throw new Error('החיבור השתנה במהלך הסנכרון');
      const controller = new AbortController();
      this._requestController = controller;
      const started = Date.now();
      const timeout = setTimeout(() => controller.abort(), 30000);
      let json;
      try {
      let res;
      try {
        res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ ...body, idToken: identity.token }), signal: controller.signal });
        this._networkFailures = 0;
        if (!res.ok) {
          const error = new Error(`שגיאת שרת ${res.status}`);
          error.code = res.status >= 500 ? 'server' : 'http';
          throw error;
        }
        json = await res.json();
      } catch (e) { throw this._networkError(e); }
      } finally {
        clearTimeout(timeout);
        if (this._requestController === controller) this._requestController = null;
      }
      const received = Date.now();
      if (!json || json.proto !== 2) {
        const error = new Error('שרת הענן לא עודכן לגרסה הנדרשת');
        error.code = 'protocol';
        throw error;
      }
      if (typeof json.serverTime !== 'number' || !Number.isFinite(json.serverTime)) throw new Error('זמן השרת אינו תקין');
      this._samples.push(json.serverTime + (received - started) / 2 - received);
      if (this._samples.length > 5) this._samples.shift();
      const sorted = [...this._samples].sort((a, b) => a - b);
      const middle = Math.floor(sorted.length / 2);
      this.skewMs = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
      if (this._identity !== identity || this._settingsRevision !== settingsRevision)
        throw new Error('החיבור השתנה במהלך הסנכרון');
      if (json.error === 'busy') {
        if (attempt === delays.length - 1) {
          const error = new Error('שרת הענן עסוק. השינויים נשמרו מקומית; יש לנסות שוב.');
          error.code = 'busy';
          throw error;
        }
        const retryAfter = Number(json.retryAfterMs);
        if (!Number.isFinite(retryAfter) || retryAfter < 0) throw new Error('זמן ההמתנה מהשרת אינו תקין');
        if (attempt >= 2) {
          this._failure = { message: 'שרת הענן עסוק', code: 'busy', fatal: false };
          this.emitStatus();
        }
        await this._busyWait(Math.max(retryAfter, Math.round(delays[attempt + 1] * (0.8 + Math.random() * 0.4))));
        continue;
      }
      if (!json.ok && !json.conflict) {
        if (json.error === 'unauthorized' || json.error === 'token_expired') {
          if (this._identity === identity) this._expireGoogle();
          throw new Error('ההתחברות פגה או נדחתה. יש להתחבר מחדש עם Google; הנתונים נשמרו מקומית.');
        }
        const messages = {
          forbidden: 'חשבון Google אינו מורשה לגשת לנתוני בית הספר',
          auth_unavailable: 'לא ניתן לאמת את חשבון Google כרגע',
          file_id_missing: 'לא הוגדר קובץ ענן. יש לפנות למנהל המערכת',
          multiple_files: 'נמצאו כמה קובצי ענן. יש לפנות למנהל המערכת',
          invalid_envelope: 'מעטפת ההצפנה אינה תקינה',
          payload_too_large: 'קובץ הענן גדול מדי לשמירה',
          internal_error: 'שגיאה פנימית בשרת הענן',
          admin_required: 'ייצוא ל-Google Sheets זמין למנהלי המערכת בלבד',
          invalid_export: 'נתוני הייצוא אינם תקינים או גדולים מדי',
          accommodations_sheet_missing: 'לא נמצאה לשונית יבוא נתוני משרד החינוך בגיליון ההתאמות',
          accommodations_unavailable: 'לא ניתן לקרוא את גיליון ההתאמות. יש לבדוק הרשאות וגישה לגיליון',
          invalid_email: 'כתובת דוא״ל אינה תקינה',
          invalid_role: 'תפקיד המשתמש אינו תקין',
          user_not_found: 'המשתמש אינו ברשימת המורשים; יש לרענן את הרשימה',
          self_removal: 'לא ניתן להסיר את החשבון המחובר',
          self_demotion: 'לא ניתן להסיר את הרשאת המנהל של החשבון המחובר',
          last_allowed_email: 'לא ניתן להסיר את המשתמש המורשה האחרון'
        };
        if (json.error === 'forbidden' && this._identity === identity && this._settingsRevision === settingsRevision) this._setAdmin(false);
        const error = new Error(messages[json.error] || 'שרת הענן דחה את הבקשה');
        error.code = json.error;
        throw error;
      }
      if (json.ok && typeof json.isAdmin === 'boolean' && this._identity === identity && this._settingsRevision === settingsRevision)
        this._setAdmin(json.isAdmin);
      if (json.ok && ['meta', 'pull', 'pullTracking'].includes(body.action)) {
        if (typeof json.teamKey !== 'string' || !/^[0-9a-f]{64}$/.test(json.teamKey)) {
          const error = new Error('נדרש עדכון של שרת הענן');
          error.code = 'protocol';
          throw error;
        }
        if (this._teamKey && this._teamKey !== json.teamKey) {
          const error = new Error('מפתח ההצפנה בענן השתנה. יש לפנות למנהל המערכת');
          error.code = 'protocol';
          throw error;
        }
        this._teamKey = json.teamKey;
      }
      this._networkFailures = 0;
      this._offline = false;
      if (this._failure?.code === 'busy') {
        this._failure = null;
        this.emitStatus();
      }
      return json;
    }
  },

  fetchAccommodations() {
    const identity = this.identity(), settingsRevision = this._settingsRevision;
    return this._enqueue(async () => {
      if (!identity || identity !== this.identity() || settingsRevision !== this._settingsRevision)
        throw new Error('החיבור השתנה. יש להתחבר מחדש');
      const result = await this._post({ action: 'getAccommodations' });
      if (identity !== this.identity() || settingsRevision !== this._settingsRevision)
        throw new Error('החיבור השתנה בזמן טעינת ההתאמות');
      if (typeof result.configured !== 'boolean' || !Array.isArray(result.rows) ||
          !(result.updatedAt === null || typeof result.updatedAt === 'string') ||
          (!result.configured && (result.rows.length || result.updatedAt !== null)) ||
          result.rows.some(row => !row || typeof row !== 'object' ||
            ['id', 'name', 'accommodation', 'subjects', 'source'].some(key => typeof row[key] !== 'string')))
        throw new Error('שרת הענן החזיר נתוני התאמות לא תקינים');
      return {
        configured: result.configured, updatedAt: result.updatedAt,
        rows: result.rows.map(({ id, name, accommodation, subjects, source }) => ({ id, name, accommodation, subjects, source }))
      };
    });
  },

  teamRequest(body) {
    const identity = this.identity(), settingsRevision = this._settingsRevision;
    return this._enqueue(async () => {
      if (!identity || identity !== this.identity() || settingsRevision !== this._settingsRevision)
        throw new Error('החיבור השתנה. יש להתחבר מחדש ולנסות שוב');
      const result = await this._post(body);
      if (identity !== this.identity() || settingsRevision !== this._settingsRevision)
        throw new Error('החיבור השתנה במהלך הפעולה. יש לרענן את הרשימה');
      if (!Array.isArray(result.emails) || !Array.isArray(result.admins) ||
          !result.emails.every(email => typeof email === 'string') || !result.admins.every(email => typeof email === 'string'))
        throw new Error('שרת הענן החזיר רשימת צוות לא תקינה');
      return result;
    });
  },

  /** יוצר בענן גיליון Google Sheets פרטי משורות "שיבוצים לתיקון"; מחזיר { url, title } או זורק שגיאה בעברית */
  async exportAnomaliesToSheet(payload) {
    const r = await this._post({ ...payload, action: 'exportToSheet' });
    if (!r.url) throw new Error('שרת הענן לא החזיר קישור לגיליון');
    return { url: r.url, title: r.title || payload.title };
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
    if (this._legacy) throw new Error('יש להשלים את מעבר הנתונים המקומיים לפני הסנכרון.');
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
      return result === 'pending' ? 'current' : result;
    } catch (e) {
      this._saving = false;
      this._pushing = false;
      if (settings === this._settingsRevision) this._recordFailure(e);
      if (!this._wiping) this._persistDirty();
      throw e;
    } finally {
      this._operationSettings = null;
    }
  },

  /* ---------- גיבוי לקובץ ---------- */
  async exportBackup() {
    await Config.ready;
    if (this._wiping) throw new Error('לא ניתן לייצא בזמן מחיקת ההפעלה המקומית');
    if (!this.passcode()) throw new Error('יש להתחבר ולסנכרן לפני הורדת גיבוי מוצפן');
    const backupObj = { ...this.buildState(), ...(typeof Tracking !== 'undefined' ? { tracking: Tracking.data } : {}), mappingProfiles: Config.mappingProfiles };
    const backup = await this.seal(backupObj);
    if (this._wiping) throw new Error('הייצוא בוטל בזמן מחיקת ההפעלה המקומית');
    const blob = new Blob([JSON.stringify(backup)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `school-dashboard-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  },
  async _keepaliveTracking() {
    if (this._wiping || !this.configured() || !this.passcode() || this._engine.main.dirty ||
        !this._engine.tracking.dirty) return;
    const identity = this.identity(), settings = this._settingsRevision;
    const gen = this._engine.tracking.gen, rev = this._engine.tracking.rev;
    const snapshot = this._engine.snapshot({ app: 'schoolDashboardTracking', v: 1, tracking: Tracking.data, work: this._work });
    const payload = await this.seal(snapshot, { compress: true });
    if (this._wiping || identity !== this.identity() || settings !== this._settingsRevision ||
        gen !== this._engine.tracking.gen || rev !== this._engine.tracking.rev || this._engine.main.dirty) return;
    const body = JSON.stringify({ action: 'pushTracking', baseTrackingRev: rev, payload, idToken: identity.token });
    if (new TextEncoder().encode(body).length >= 60000) return;
    const response = await fetch(this.url(), {
      method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body, keepalive: true
    });
    if (!response.ok) throw new Error(`שליחת מעקב ביציאה נכשלה (${response.status})`);
    const result = await response.json();
    if (!result || result.proto !== 2 || (!result.ok && !result.conflict))
      throw new Error('שליחת המעקב ביציאה לא אושרה');
  },
  importBackup(text) {
    if (this._batchActive) return Promise.reject(new Error('לא ניתן לשחזר גיבוי בזמן קליטת אצווה'));
    return this._enqueue(() => this._importBackup(text));
  },
  async _importBackup(text) {
    await Config.ready;
    let s;
    try { s = JSON.parse(text); } catch (e) { throw new Error('קובץ JSON לא תקין'); }
    if (s && (s.enc === 'aes2' || s.enc === 'aes1')) {
      s = await this.open(s);
    }
    const denied = Config.requireEdit(); if (denied) throw new Error(denied.error);
    if (this._wiping) throw new Error('השחזור בוטל בזמן מחיקת ההפעלה המקומית');
    const LEGACY_KEYS = ['masterRoster', 'bagrutRules', 'cohortProfiles', 'classNicknames', 'specialEdClasses', 'rosterOverrides', 'traineeExceptions', 'mappingProfiles'];
    const isFull = s && typeof s === 'object' && !Array.isArray(s) && ('fileTimestamps' in s || 'studentMeta' in s || 'rosterData' in s);
    if (s && typeof s === 'object' && !Array.isArray(s) && !isFull && LEGACY_KEYS.some(k => k in s)) {
      await Config.importJSON(JSON.stringify(s), { silent: true });
      this.markDirty();
      return 'legacy';
    }
    if (await this.applyState(s, { userEdit: true }) === 'kept-local') throw new Error('בוצעו שינויים בזמן השחזור. הנתונים המקומיים נשמרו; יש לנסות שוב.');
    this.markDirty();
    if (s.mappingProfiles && typeof s.mappingProfiles === 'object' && !Array.isArray(s.mappingProfiles)) {
      const denied = Config.requireEdit(); if (denied) throw new Error(denied.error);
      const saved = Config._write(Config.MAPPING_KEY, s.mappingProfiles);
      if (!saved.ok) throw new Error(saved.error);
      Config.mappingProfiles = s.mappingProfiles;
    }
    return 'full';
  },

  async wipeLocalSession() {
    this._suppress++;
    this._clearPushTimers();
    this._wiping = true;
    window.dispatchEvent(new CustomEvent('sd:cloud-wipe'));
    Config._sessionClosing = true;
    this.signOutGoogle();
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
    this._legacy = null;
    this._clearTeamKey();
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
  async _readLegacyDatabase() {
    if (typeof indexedDB === 'undefined') return { exists: false, datasets: {} };
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('schoolDashboard');
      let created = false, settled = false;
      const fail = error => { if (!settled) { settled = true; reject(error); } };
      request.onupgradeneeded = () => { created = true; request.transaction.abort(); };
      request.onblocked = () => fail(new Error('סגרו לשוניות אחרות ונסו שוב'));
      request.onerror = () => {
        if (created) { if (!settled) { settled = true; resolve({ exists: false, datasets: {} }); } }
        else fail(new Error('קריאת מסד הנתונים המקומי נכשלה'));
      };
      request.onsuccess = () => {
        const db = request.result;
        if (settled) { db.close(); return; }
        if (!db.objectStoreNames.contains('datasets')) {
          db.close(); settled = true; resolve({ exists: true, datasets: {} }); return;
        }
        const datasets = Object.create(null), tx = db.transaction('datasets', 'readonly'), store = tx.objectStore('datasets');
        const cursor = store.openCursor();
        cursor.onsuccess = () => {
          const item = cursor.result;
          if (item) { datasets[item.key] = item.value; item.continue(); }
        };
        tx.oncomplete = () => { db.close(); if (!settled) { settled = true; resolve({ exists: true, datasets }); } };
        tx.onerror = tx.onabort = () => { db.close(); fail(new Error('קריאת קובצי הנתונים המקומיים נכשלה')); };
      };
    });
  },
  _cleanLocalPreferences() {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key && (key.startsWith('sd.') || key.startsWith('schoolDashboard.')) && !LOCAL_PREF_KEYS.has(key))
        localStorage.removeItem(key);
    }
  },
  async _loadLegacy() {
    const raw = {};
    const database = await this._readLegacyDatabase();
    for (const key of LEGACY_KEYS) {
      const value = localStorage.getItem(key);
      if (value !== null) raw[key] = value;
    }
    if (Object.keys(raw).length || database.exists) {
      this._legacy = { raw, datasets: database.datasets, database: database.exists, conflictRev: null };
    } else {
      this._cleanLocalPreferences();
    }
  },
  _legacyJSON(key, fallback) {
    const raw = this._legacy.raw[key];
    if (raw === undefined) return fallback;
    try { return JSON.parse(raw); }
    catch (error) { throw new Error(`לא ניתן לקרוא נתונים מקומיים ישנים (${key})`); }
  },
  _legacyMain() {
    const bundle = this._legacy, config = this._legacyJSON('sd.config.v2', Config.defaults());
    if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('ההגדרות המקומיות הישנות אינן תקינות');
    const profiles = Array.isArray(config.cohortProfiles) ? config.cohortProfiles : Object.values(config.cohortProfiles || {});
    if (profiles.some(profile => !profile || !profile.id || !profile.rules || Config.validateRules(profile.rules)) ||
        (config.bagrutRules && Config.validateRules(config.bagrutRules)))
      throw new Error('כללי הזכאות המקומיים אינם תקינים');
    const cohorts = Config.normalizeCohorts(config.cohortProfiles, config.gradeCohortMap, config.bagrutRules);
    let roster = this._legacyJSON('sd.masterRoster.v2', null);
    const ignored = this._legacyJSON('sd.ignoredIds.v1', []);
    if (!Array.isArray(ignored)) throw new Error('רשימת ההתעלמות המקומית אינה תקינה');
    if (!roster && ignored.length) roster = { data: [], ignoredIds: [], fileName: '', uploadedAt: 0 };
    if (roster && roster.ignoredIds !== undefined && !Array.isArray(roster.ignoredIds))
      throw new Error('רשימת ההתעלמות במצבת המקומית אינה תקינה');
    if (roster && Array.isArray(roster.data)) roster.ignoredIds = [...new Set([...(roster.ignoredIds || []), ...ignored])];
    const datasets = {};
    for (const key of Config.DATASET_KEYS) {
      datasets[key] = Object.prototype.hasOwnProperty.call(bundle.datasets, key)
        ? bundle.datasets[key] : this._legacyJSON(Config.KEYS[key], null);
    }
    return sanitizeState({
      app: 'schoolDashboard', version: 1, schema: 2, rosterData: roster, ...datasets,
      rosterOverrides: config.rosterOverrides || {}, ghostClasses: config.ghostClasses || {},
      classReviews: config.classReviews || {}, studentMeta: config.traineeExceptions || {},
      cohortProfiles: cohorts.profiles, gradeCohortMap: cohorts.map,
      customQuestionnaires: cohorts.profiles[cohorts.map['12']].rules,
      classNicknames: config.classNicknames || {}, specialEdClasses: config.specialEdClasses || {},
      accommodationClusters: config.accommodationClusters || {}, rosterMismatchDismissed: config.rosterMismatchDismissed || {}
    });
  },
  _legacyTracking(email) {
    const tracking = this._legacyJSON('sd.tracking.v1', {});
    const user = { pins: {}, deferred: {} };
    for (const [field, key] of [['pins', 'schoolDashboard.bagrut.pins.v1'], ['deferred', 'sd.bagrut.deferred.v1']]) {
      const ids = this._legacyJSON(key, []);
      if (!Array.isArray(ids)) throw new Error('רשימת העבודה המקומית אינה תקינה');
      for (const value of ids) {
        const id = Tracking.idKey(value);
        if (!id) throw new Error('מזהה ברשימת העבודה המקומית אינו תקין');
        user[field][id] = { on: true, at: 0 };
      }
    }
    return SyncMerge.normalizeTrackingDoc({ app: 'schoolDashboardTracking', v: 1, tracking, work: { [email]: user } });
  },
  async _migrationPull() {
    const main = await this._post({ action: 'pull' });
    const tracking = await this._post({ action: 'pullTracking' });
    if (!Number.isSafeInteger(main.rev) || main.rev < 0 ||
        !Number.isSafeInteger(tracking.trackingRev) || tracking.trackingRev < 0)
      throw new Error('גרסת הענן אינה תקינה');
    if (!main.payload && main.rev !== 0 || !tracking.payload && tracking.trackingRev !== 0)
      throw new Error('קובץ ענן חסר');
    const state = main.payload ? sanitizeState(await this.open(main.payload)) : null;
    const doc = tracking.payload ? SyncMerge.normalizeTrackingDoc(await this.open(tracking.payload)) :
      { app: 'schoolDashboardTracking', v: 1, tracking: {}, work: {} };
    if (!tracking.payload && state?.tracking) doc.tracking = Tracking.mergeTracking(doc.tracking, state.tracking);
    if (state) delete state.tracking;
    return { main, tracking, state, doc };
  },
  async prepareMigration() {
    await this._migrationReady;
    if (!this._legacy) return 'done';
    const identity = this.identity();
    if (!identity) throw new Error('יש להתחבר לפני המעבר');
    await this._enqueue(() => this._migrationPull());
    const meta = this._legacyJSON('sd.cloud.meta', {});
    if (meta && meta.dirty === true) return 'needs-choice';
    return this.migrateLegacy();
  },
  async exportLegacyBackup() {
    await this._migrationReady;
    if (!this._legacy || !this.passcode()) throw new Error('יש להתחבר ולסנכרן לפני הורדת גיבוי');
    const raw = { ...this._legacy.raw };
    delete raw['sd.cloud.passcode'];
    const backup = await this.seal({ app: 'schoolDashboardLegacyBundle', version: 1,
      raw, datasets: this._legacy.datasets });
    const blob = new Blob([JSON.stringify(backup)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `school-dashboard-local-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  },
  migrateLegacy(choice) {
    if (this._migrationRunning) return Promise.reject(new Error('המעבר כבר מתבצע'));
    this._migrationRunning = true;
    return this._enqueue(async () => {
      await this._migrationReady;
      if (!this._legacy) return 'done';
      const bundle = this._legacy, identity = this.identity(), revision = this._settingsRevision;
      if (!identity) throw new Error('יש להתחבר לפני המעבר');
      const assertCurrent = () => {
        if (this._wiping || this._legacy !== bundle || this.identity() !== identity || this._settingsRevision !== revision)
          throw new Error('החיבור השתנה במהלך המעבר');
      };
      const meta = this._legacyJSON('sd.cloud.meta', {}), dirty = !!meta && meta.dirty === true;
      const localMain = dirty && meta.trackingOnly !== true ? this._legacyMain() : null;
      const localTracking = this._legacyTracking(identity.email.toLowerCase());
      let completed = null;
      for (let attempt = 0; attempt < 5; attempt++) {
        const remote = await this._migrationPull();
        assertCurrent();
        let main = remote.state;
        if (dirty) {
          const ours = localMain || main || this._legacyMain();
          const differs = !main || SyncMerge.changedUnits(main, ours).length > 0;
          if (differs && remote.main.rev !== (Number.isSafeInteger(meta.rev) ? meta.rev : 0) &&
              (!choice || bundle.conflictRev !== remote.main.rev)) {
            bundle.conflictRev = remote.main.rev;
            return 'conflict';
          }
          main = choice === 'remote' && remote.state ? remote.state : ours;
          const pushed = await this._post({ action: 'push', baseRev: remote.main.rev, payload: await this.seal(main) });
          assertCurrent();
          if (pushed.conflict) { choice = undefined; continue; }
          if (!Number.isSafeInteger(pushed.rev) || pushed.rev <= remote.main.rev)
            throw new Error('שמירת הקובץ הראשי לא אושרה');
          remote.main.rev = pushed.rev;
        }
        const merged = SyncMerge.mergeTrackingDoc(remote.doc, localTracking);
        const needsTracking = dirty || SyncMerge.canon(merged) !== SyncMerge.canon(remote.doc);
        if (needsTracking) {
          const pushed = await this._post({ action: 'pushTracking', baseTrackingRev: remote.tracking.trackingRev,
            payload: await this.seal(merged, { compress: true }) });
          assertCurrent();
          if (pushed.conflict) { choice = undefined; continue; }
          if (!Number.isSafeInteger(pushed.trackingRev) || pushed.trackingRev <= remote.tracking.trackingRev)
            throw new Error('שמירת המעקב לא אושרה');
          remote.tracking.trackingRev = pushed.trackingRev;
        }
        const verified = await this._migrationPull();
        assertCurrent();
        if (verified.main.rev < remote.main.rev || verified.tracking.trackingRev < remote.tracking.trackingRev ||
            (dirty && (!verified.state || SyncMerge.canon(verified.state) !== SyncMerge.canon(main))) ||
            SyncMerge.canon(SyncMerge.mergeTrackingDoc(verified.doc, merged)) !== SyncMerge.canon(verified.doc))
          throw new Error('אימות הנתונים בענן נכשל');
        completed = verified;
        break;
      }
      if (!completed) throw new Error('הנתונים בענן השתנו שוב ושוב במהלך המעבר');
      const config = this._legacyJSON('sd.config.v2', {});
      if (config?.mappingProfiles && typeof config.mappingProfiles === 'object' && !Array.isArray(config.mappingProfiles)) {
        const profiles = { ...config.mappingProfiles, ...Config.mappingProfiles };
        const result = Config._write(Config.MAPPING_KEY, profiles);
        if (!result.ok) throw new Error(result.error);
        Config.mappingProfiles = profiles;
      }
      assertCurrent();
      for (const key of LEGACY_KEYS) {
        if (localStorage.getItem(key) !== (bundle.raw[key] ?? null))
          throw new Error('הנתונים המקומיים השתנו במהלך המעבר. יש לרענן ולנסות שוב.');
      }
      if (bundle.database) {
        const current = await this._readLegacyDatabase();
        assertCurrent();
        if (!current.exists || SyncMerge.canon(current.datasets) !== SyncMerge.canon(bundle.datasets))
          throw new Error('קובצי הנתונים המקומיים השתנו במהלך המעבר. יש לרענן ולנסות שוב.');
      }
      if (bundle.database && typeof indexedDB !== 'undefined') {
        await new Promise((resolve, reject) => {
          let settled = false;
          const request = indexedDB.deleteDatabase('schoolDashboard');
          const fail = () => {
            if (!settled) {
              settled = true;
              reject(new Error('סגרו לשוניות פתוחות אחרות של המערכת ונסו שוב'));
            }
          };
          request.onblocked = fail;
          request.onerror = fail;
          request.onsuccess = () => {
            bundle.database = false;
            if (!settled) { settled = true; resolve(); }
          };
        });
      }
      if (config?.mappingProfiles && typeof config.mappingProfiles === 'object' && !Array.isArray(config.mappingProfiles)) {
        const result = Config._write(Config.MAPPING_KEY, Config.mappingProfiles);
        if (!result.ok) throw new Error(result.error);
      }
      if (!this._teamKey) throw new Error('מפתח ההצפנה אינו זמין להשלמת המעבר');
      for (const key of LEGACY_KEYS) localStorage.removeItem(key);
      localStorage.setItem('sd.migration.v1', JSON.stringify({
        doneAt: Date.now(), rev: completed.main.rev, trackingRev: completed.tracking.trackingRev
      }));
      this._cleanLocalPreferences();
      this._legacy = null;
      this._engine.main.base = null;
      this._engine.main.rev = 0;
      this._engine.tracking.rev = 0;
      this._ready = false;
      return 'done';
    }).finally(() => { this._migrationRunning = false; });
  },
  init() {
    sessionStorage.removeItem('sd.session.passcode');
    this._migrationReady = this._loadLegacy();
    this._migrationReady.catch(error => console.error('cloud migration', error));
    this._tabRev = this.meta().rev || 0;
    this._engine = this._createEngine();
    if (typeof BroadcastChannel !== 'undefined') {
      this._channel = new BroadcastChannel('school-dashboard-cloud-v2');
      this._channel.onmessage = event => {
        const data = event.data;
        if (!data || !this.configured() ||
            !(data.rev > this._engine.main.rev || data.trackingRev > this._engine.tracking.rev)) return;
        clearTimeout(this._metaTimer);
        this._metaTimer = setTimeout(() => {
          this._metaTimer = null;
          this.checkCloudMeta().catch(error => console.error('cloud broadcast', error));
        }, 1000);
      };
    }
    if (location.hash.startsWith('#cloud=')) {
      const hash = location.hash.slice(7);
      history.replaceState(null, '', location.pathname + location.search);
      try {
        const settings = JSON.parse(new TextDecoder().decode(this._unb64(hash.replace(/-/g, '+').replace(/_/g, '/'))));
        if (!settings || typeof settings.url !== 'string' || !settings.url ||
            (settings.clientId !== undefined && typeof settings.clientId !== 'string')) throw new Error('פרטי הצטרפות חסרים');
        if (!this.url() || window.confirm('כבר מוגדרת כתובת ענן במחשב זה. להחליף את הגדרות החיבור באמצעות קישור ההצטרפות?')) {
          this.saveSettings({ url: settings.url, clientId: settings.clientId || '' });
          this._onboarding = true;
        }
      } catch (e) {
        console.error('cloud onboarding', e);
        this.emitStatus({ kind: 'error', text: 'קישור ההצטרפות לענן אינו תקין', error: e.message });
      }
    }
    const googleScript = document.getElementById('googleIdentityScript');
    if (googleScript) googleScript.addEventListener('load', () => window.dispatchEvent(new CustomEvent('sd:google-ready')));
    window.addEventListener('storage', event => {
      if (event.key !== this.LS.url && event.key !== this.LS.clientId && event.key !== null) return;
      if (event.key === this.LS.clientId || event.key === null) this.signOutGoogle();
      this._clearTeamKey();
      this._clearPushTimers();
      this._clearRetry();
      if (this._requestController) this._requestController.abort();
      this._revision++;
      this._settingsRevision++;
      this._ready = false;
      this._failure = null;
      this._retryAttempt = 0;
      this._lastSavedAt = 0;
      this._engine.main.base = null;
      this._engine.main.rev = 0;
      this._engine.tracking.rev = 0;
      this._engine.legacyTracking = null;
      this._samples = [];
      this.skewMs = 0;
      this.emitStatus();
      window.dispatchEvent(new CustomEvent('sd:cloud-settings'));
    });
    ['config-changed', 'dataset-changed', 'roster-changed', 'rules-changed', 'exceptions-changed'].forEach(n => window.addEventListener(`sd:${n}`, e => {
      if (n !== 'config-changed' || !e.detail || !e.detail.localOnly) this.markDirty();
    }));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.configured()) this.checkCloudMeta().catch(e => console.error('cloud meta', e));
      else if (document.visibilityState === 'hidden' && this.hasUnpublished() && this.configured())
        this.pushCloudState({ auto: true }).catch(e => console.error('cloud background push', e));
    });
    window.addEventListener('offline', () => {
      this._offline = true;
      this.emitStatus();
    });
    window.addEventListener('online', () => {
      if (this.configured()) this._retryNow();
      else { this._offline = false; this.emitStatus(); }
    });
    setInterval(() => {
      if (this._offline && this.configured() && !this._wiping) this._retryNow();
    }, 30000);
    setInterval(() => {
      if (document.visibilityState === 'visible' && this.configured() && !this._wiping)
        this.checkCloudMeta().catch(e => console.error('cloud polling', e));
    }, 60000);
    window.addEventListener('beforeunload', e => {
      const draft = [...document.querySelectorAll('[data-tracking-input]')].some(input => input.value.trim());
      if (!this._wiping && (this.hasUnpublished() || this._pushing || draft)) { e.preventDefault(); e.returnValue = ''; }
    });
    window.addEventListener('pagehide', () => {
      this._keepaliveTracking().catch(error => console.warn('cloud pagehide', error));
    });
  }
};
CloudSync.init();