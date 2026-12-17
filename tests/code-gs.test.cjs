/* Apps Script simulation tests for cloud/Code.gs (sync protocol 2).
   Mocks PropertiesService, LockService, DriveApp, CacheService and UrlFetchApp; no network.
   Usage: node tests/code-gs.test.cjs [path-to-Code.gs]   (exit 0 = PASS) */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const crypto = require('crypto');

const codePath = process.argv[2] || path.join(__dirname, '..', 'cloud', 'Code.gs');
const code = fs.readFileSync(codePath, 'utf8');
const today = new Date().toISOString().slice(0, 10);
const dayOffset = days => new Date(Date.parse(today + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);
const env = data => ({ enc: 'aes2', iv: 'aXY=', salt: 'c2FsdA==', data });

function makeWorld() {
  const counters = {};
  const count = name => { counters[name] = (counters[name] || 0) + 1; };
  const logs = [];
  let props = {};
  const store = {
    getProperties() { count('getProperties'); return { ...props }; },
    getProperty(key) { count('getProperty'); return Object.prototype.hasOwnProperty.call(props, key) ? props[key] : null; },
    setProperty(key, value) { count('setProperty'); props[key] = String(value); return store; },
    setProperties(values) { count('setProperties'); Object.entries(values).forEach(([k, v]) => { props[k] = String(v); }); return store; }
  };
  const lockState = { heldByOther: false, held: false };
  const LockService = {
    getScriptLock() {
      return {
        tryLock() { count('tryLock'); if (lockState.heldByOther) return false; lockState.held = true; this._mine = true; return true; },
        waitLock() { count('waitLock'); if (lockState.heldByOther) throw new Error('Lock timeout'); lockState.held = true; this._mine = true; },
        hasLock() { return !!this._mine; },
        releaseLock() { if (this._mine) { this._mine = false; lockState.held = false; } }
      };
    }
  };
  let nextId = 1;
  const files = new Map();
  const iter = list => { let i = 0; return { hasNext: () => i < list.length, next: () => list[i++] }; };
  const folders = [];
  class Folder {
    constructor(name) { this.id = 'folder' + nextId++; this.name = name; folders.push(this); }
    getFiles() { return iter([...files.values()].filter(f => f.parent === this && !f.trashed)); }
    createFile(name, content) { count('createFile'); return new DFile(name, content, this); }
    addFile(file) { file.parent = this; }
  }
  class DFile {
    constructor(name, content, parent) { this.id = 'file' + nextId++; this.name = name; this.content = content; this.parent = parent; this.trashed = false; files.set(this.id, this); }
    getId() { return this.id; }
    getName() { return this.name; }
    isTrashed() { return this.trashed; }
    setTrashed(v) { this.trashed = v; }
    getParents() { return iter(this.parent ? [this.parent] : []); }
    moveTo(folder) { this.parent = folder; return this; }
    getBlob() { count('getBlob'); const c = this.content; return { getDataAsString: () => c }; }
    setContent(text) { count('setContent'); if (text.length > 10 * 1024 * 1024) throw new Error('content larger than 10MB'); this.content = text; return this; }
    makeCopy(name, folder) { count('makeCopy'); return new DFile(name, this.content, folder); }
    getLastUpdated() { return new Date(); }
  }
  const root = new Folder('root');
  const DriveApp = {
    getFileById(id) { const f = files.get(id); if (!f) throw new Error('No item with the given ID'); return f; },
    getFilesByName(name) { count('search'); return iter([...files.values()].filter(f => f.name === name)); },
    getFoldersByName(name) { return iter(folders.filter(f => f.name === name)); },
    getFolderById(id) { const f = folders.find(x => x.id === id); if (!f) throw new Error('No folder'); return f; },
    createFolder(name) { return new Folder(name); },
    createFile(name, content) { return new DFile(name, content, root); },
    getRootFolder() { return root; }
  };
  let cache = {};
  let aiFetch = null;
  let firestoreFetch = null;
  const ScriptApp = { getOAuthToken: () => 'fake-oauth-token' };
  const CacheService = { getScriptCache() { return {
    get(k) { count('cacheGet'); return Object.prototype.hasOwnProperty.call(cache, k) ? cache[k] : null; },
    put(k, v) { count('cachePut'); cache[k] = v; }
  }; } };
  const ContentService = { MimeType: { JSON: 'application/json' }, createTextOutput(text) { return { text, setMimeType() { return this; } }; } };
  const sentEmails = [];
  const MailApp = { sendEmail: opts => { sentEmails.push(opts); } };
  const Session = { getEffectiveUser: () => ({ getEmail: () => 'effective-admin@example.com' }) };
  const context = {
    PropertiesService: { getScriptProperties: () => store }, LockService, DriveApp, CacheService, ContentService,
    MailApp, Session, ScriptApp,
    Utilities: { getUuid: () => crypto.randomUUID(), formatDate: d => new Date(d).toISOString().slice(0, 16).replace('T', ' ') },
    MimeType: { PLAIN_TEXT: 'text/plain' },
    UrlFetchApp: { fetch(url, options) {
      count('urlFetch');
      if (url.startsWith('https://identitytoolkit.googleapis.com/v1/accounts:lookup')) {
        count('firebaseAuthFetch');
        const req = JSON.parse(options.payload || '{}');
        if (!req.idToken || req.idToken === 'bad-fb') return { getResponseCode: () => 400, getContentText: () => '{}' };
        const [email, displayName] = req.idToken.split('|');
        return { getResponseCode: () => 200, getContentText: () => JSON.stringify({
          users: [{ localId: 'uid-' + email, email, emailVerified: true, displayName: displayName || '' }]
        }) };
      }
      if (url.startsWith('https://firestore.googleapis.com/')) {
        count('firestoreFetch');
        return firestoreFetch ? firestoreFetch(url, options) : { getResponseCode: () => 200, getContentText: () => '{}' };
      }
      if (url.startsWith('https://generativelanguage.googleapis.com/')) {
        count('aiFetch');
        assert.ok(!lockState.held, 'Gemini called while lock held');
        return aiFetch ? aiFetch(url, options) : {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify({ candidates: [{ content: { parts: [{ text: 'תשובה' }] } }] })
        };
      }
      assert.ok(!lockState.held, 'Authentication called while lock held');
      const token = decodeURIComponent(url.split('id_token=')[1]);
      if (token === 'bad') return { getResponseCode: () => 400, getContentText: () => '{}' };
      const [email, sub] = token.split('|');
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify({
        iss: 'https://accounts.google.com', aud: context.DEFAULT_GOOGLE_CLIENT_ID, sub, email, email_verified: true,
        exp: String(Math.floor(Date.now() / 1000) + 3600) }) };
    } },
    SpreadsheetApp: {
      created: [],
      openById() { throw new Error('not used'); },
      flush() {},
      create(title) {
        const dfile = new DFile(title, '', root);
        const makeSheet = () => {
          const s = {
            name: 'Sheet1', rtl: false, values: null, widths: {},
            setName(n) { s.name = n; return s; },
            setRightToLeft(v) { s.rtl = v; return s; },
            setColumnWidth(c, w) { s.widths[c] = w; return s; },
            getRange() {
              const r = {
                setNumberFormat() { return r; },
                setValues(v) { s.values = v; return r; },
                setFontWeight() { return r; },
                setFontStyle() { return r; },
                setFontColor() { return r; },
                setBackground() { return r; },
                setBorder() { return r; }
              };
              return r;
            }
          };
          return s;
        };
        const ss = {
          id: dfile.id, title, url: 'https://docs.google.com/spreadsheets/d/' + dfile.id + '/edit',
          sheets: [makeSheet()], editors: [], file: dfile,
          getId() { return ss.id; },
          getUrl() { return ss.url; },
          getSheets() { return ss.sheets; },
          insertSheet() { const s = makeSheet(); ss.sheets.push(s); return s; },
          addEditor(e) { ss.editors.push(e); }
        };
        context.SpreadsheetApp.created.push(ss);
        return ss;
      }
    },
    console: { log: (...a) => logs.push(['log', a.join(' ')]), warn: (...a) => logs.push(['warn', a.join(' ')]), error: (...a) => logs.push(['error', a.join(' ')]) },
    Date, JSON, Math, Number, Object, Array, String, RegExp, Error, Set, Map
  };
  vm.createContext(context);
  vm.runInContext(code, context, { filename: 'Code.gs' });
  const call = (user, body) => {
    const out = context.doPost({ postData: { contents: JSON.stringify({ ...body, idToken: user }) } });
    return JSON.parse(out.text);
  };
  const folder = new Folder('school');
  const main = new DFile('school-dashboard-snapshot.json', '', folder);
  props = {
    ALLOWED_EMAILS: 'a@gmail.com\nb@gmail.com\nc@gmail.com', ADMIN_EMAILS: 'a@gmail.com',
    ALLOWED_SUBS: JSON.stringify({ 'a@gmail.com': 'sa', 'b@gmail.com': 'sb' }), FILE_ID: main.id
  };
  return { context, counters, logs, sentEmails, store, lockState, files, folder, main, root, call, DFile, Folder,
    props: () => props, setProps: p => { props = p; }, cache: () => cache, clearCache: () => { cache = {}; },
    setAiFetch: fn => { aiFetch = fn; }, setFirestoreFetch: fn => { firestoreFetch = fn; },
    reset: () => { Object.keys(counters).forEach(k => delete counters[k]); logs.length = 0; } };
}

const A = 'a@gmail.com|sa', B = 'b@gmail.com|sb', C = 'c@gmail.com|sc';
const passed = [];
const check = (name, fn) => { fn(); passed.push(name); };

check('AI authorization, unlocked fetch and no secret or prompt logging', () => {
  const w = makeWorld(), question = 'PRIVATE_QUESTION', secret = 'SECRET_KEY';
  w.props().GEMINI_API_KEY = secret;
  assert.strictEqual(w.call('bad', { action: 'aiAsk', question, context: '' }).error, 'unauthorized');
  assert.strictEqual(w.call('outsider@gmail.com|sx', { action: 'aiAsk', question, context: '' }).error, 'forbidden');
  assert.strictEqual(w.call('b@gmail.com|wrong', { action: 'aiAsk', question, context: '' }).error, 'forbidden');
  assert.strictEqual(w.counters.aiFetch, undefined);
  w.setAiFetch((url, options) => {
    assert.strictEqual(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent');
    const payload = JSON.parse(options.payload);
    assert.ok(!('thinkingConfig' in payload.generationConfig));
    return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ candidates: [{ content: { parts: [{ text: 'תשובה' }] } }] }) };
  });
  w.reset();
  const result = w.call(C, { action: 'aiAsk', question, context: 'PRIVATE_CONTEXT' });
  assert.strictEqual(result.answer, 'תשובה');
  assert.strictEqual(w.counters.getProperties, 2);
  assert.ok(!JSON.stringify(result).includes(secret));
  assert.ok(!JSON.stringify(w.logs).includes(secret) && !JSON.stringify(w.logs).includes(question));
  assert.strictEqual(w.lockState.held, false);
});

check('AI omits thought parts and rejects thought-only responses', () => {
  const w = makeWorld(), req = { action: 'aiAsk', question: 'שאלה', context: '' };
  w.props().GEMINI_API_KEY = 'SECRET_KEY';
  w.props().GEMINI_MODEL = 'custom-model';
  let parts = [{ text: 'PRIVATE_THOUGHT', thought: true }, { text: 'תשובה ' }, { text: 'נוספת', thought: false }];
  w.setAiFetch((url, options) => {
    assert.strictEqual(url, 'https://generativelanguage.googleapis.com/v1beta/models/custom-model:generateContent');
    assert.ok(!('thinkingConfig' in JSON.parse(options.payload).generationConfig));
    return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ candidates: [{ content: { parts } }] }) };
  });
  assert.strictEqual(w.call(B, req).answer, 'תשובה נוספת');
  parts = [{ text: 'PRIVATE_THOUGHT', thought: true }];
  const result = w.call(B, req);
  assert.strictEqual(result.error, 'AI_ERROR');
  assert.ok(!JSON.stringify(result).includes('PRIVATE_THOUGHT') && !JSON.stringify(w.logs).includes('PRIVATE_THOUGHT'));
});

check('AI limits and clean failures', () => {
  const w = makeWorld(), req = { action: 'aiAsk', question: 'שאלה', context: '' };
  assert.strictEqual(w.call(B, req).error, 'AI_NOT_CONFIGURED');
  w.props().GEMINI_API_KEY = 'SECRET_KEY';
  assert.strictEqual(w.call(B, { ...req, question: 'x'.repeat(2001) }).error, 'AI_ERROR');
  for (let i = 0; i < 10; i++) assert.strictEqual(w.call(B, req).ok, true);
  assert.strictEqual(w.call(B, req).error, 'AI_QUOTA');
  assert.strictEqual(w.counters.aiFetch, 10);
  w.clearCache();
  w.cache()['sd.ai.window.' + Math.floor(Date.now() / 21600000)] = '100';
  assert.strictEqual(w.call(B, req).error, 'AI_QUOTA');
  assert.strictEqual(w.counters.aiFetch, 10);
  w.clearCache();
  w.setAiFetch(() => ({ getResponseCode: () => 200, getContentText: () => JSON.stringify({ promptFeedback: { blockReason: 'SAFETY' } }) }));
  assert.strictEqual(w.call(B, req).error, 'AI_BLOCKED');
  w.setAiFetch(() => ({ getResponseCode: () => 500, getContentText: () => 'SECRET_KEY' }));
  const httpFailure = w.call(B, req);
  assert.strictEqual(httpFailure.error, 'AI_ERROR');
  assert.strictEqual(httpFailure.httpStatus, 500);
  w.setAiFetch(() => { throw new Error('SECRET_KEY PRIVATE_QUESTION'); });
  const result = w.call(B, req);
  assert.strictEqual(result.error, 'AI_ERROR');
  assert.ok(!JSON.stringify(result).includes('SECRET_KEY') && !JSON.stringify(w.logs).includes('SECRET_KEY'));
  w.context.LockService.getScriptLock = () => { throw new Error('SECRET_KEY PRIVATE_QUESTION'); };
  const lockFailure = w.call(B, req);
  assert.strictEqual(lockFailure.reason, 'server');
  assert.ok(!JSON.stringify(lockFailure).includes('SECRET_KEY') && !JSON.stringify(w.logs).includes('SECRET_KEY'));
});

check('Every response carries serverTime and proto 2 (ok, errors, doGet)', () => {
  const w = makeWorld();
  const before = Date.now();
  for (const r of [w.call(A, { action: 'meta' }), w.call('bad', { action: 'meta' }), w.call(A, { action: 'nope' }),
    JSON.parse(w.context.doGet({}).text), JSON.parse(w.context.doPost({ postData: { contents: 'not json' } }).text)]) {
    assert.strictEqual(r.proto, 2);
    assert.ok(Number.isFinite(r.serverTime) && r.serverTime >= before);
  }
  assert.strictEqual(w.call('bad', { action: 'meta' }).error, 'unauthorized');
  assert.strictEqual(w.call(A, { action: 'nope' }).error, 'unknown_action');
});

check('Team key is created once under lock and returned only to authorized users', () => {
  const w = makeWorld();
  for (const token of ['bad', 'z@gmail.com|sz', 'a@gmail.com|other']) {
    const response = w.call(token, { action: 'meta' });
    assert.ok(!('teamKey' in response) && !w.props().TEAM_CRYPTO_KEY);
  }
  w.lockState.heldByOther = true;
  assert.strictEqual(w.call(A, { action: 'meta' }).error, 'busy');
  assert.ok(!w.props().TEAM_CRYPTO_KEY);
  w.lockState.heldByOther = false;
  const key = w.call(A, { action: 'meta' }).teamKey;
  assert.match(key, /^[0-9a-f]{64}$/);
  assert.strictEqual(w.props().TEAM_CRYPTO_KEY, key);
  for (const token of ['bad', 'z@gmail.com|sz', 'a@gmail.com|other'])
    assert.ok(!('teamKey' in w.call(token, { action: 'meta' })), 'Unauthorized response exposed team key');
  for (const action of ['meta', 'pull', 'pullTracking'])
    assert.strictEqual(w.call(B, { action }).teamKey, key);
  w.reset();
  assert.strictEqual(w.context.teamKey_({ getProperty: () => null }, w.store), key);
  assert.ok(!w.counters.setProperty, 'Double-check under lock replaced the existing key');
  assert.ok(!w.lockState.held);
});

check('Old-client protocol shape: pull / push / conflict / meta unchanged', () => {
  const w = makeWorld();
  let r = w.call(A, { action: 'pull' });
  assert.deepStrictEqual([r.ok, r.rev, r.payload, r.isAdmin], [true, 0, null, true]);
  r = w.call(A, { action: 'push', baseRev: 0, payload: env('one') });
  assert.deepStrictEqual([r.ok, r.rev], [true, 1]);
  assert.ok(r.updatedAt > 0 && !('trackingRev' in r));
  r = w.call(B, { action: 'push', baseRev: 0, payload: env('stale') });
  assert.deepStrictEqual([r.ok, r.error, r.conflict, r.rev], [false, 'conflict', true, 1]);
  r = w.call(B, { action: 'pull' });
  assert.deepStrictEqual([r.rev, r.payload.data, r.isAdmin], [1, 'one', false]);
  r = w.call(B, { action: 'meta' });
  assert.deepStrictEqual([r.ok, r.rev, r.trackingRev, r.isAdmin], [true, 1, 0, false]);
});

check('rev/updatedAt come from the file content, not Script Properties', () => {
  const w = makeWorld();
  w.main.content = JSON.stringify({ rev: 7, updatedAt: 1234, payload: env('file') });
  w.setProps({ ...w.props(), REV: '99', UPDATED_AT: '5555' });
  let r = w.call(A, { action: 'pull' });
  assert.deepStrictEqual([r.rev, r.updatedAt, r.payload.data], [7, 1234, 'file']);
  w.clearCache();
  r = w.call(A, { action: 'meta' });
  assert.deepStrictEqual([r.rev, r.updatedAt], [7, 1234]);
  assert.strictEqual(w.call(A, { action: 'push', baseRev: 99, payload: env('x') }).error, 'conflict');
  r = w.call(A, { action: 'push', baseRev: 7, payload: env('x') });
  assert.deepStrictEqual([r.ok, r.rev], [true, 8]);
  assert.strictEqual(JSON.parse(w.main.content).rev, 8);
  assert.strictEqual(w.props().REV, '99', 'push must not rewrite REV in Properties');
});

check('Reads take no lock; writes use tryLock and return busy with retryAfterMs when locked', () => {
  const w = makeWorld();
  w.call(A, { action: 'push', baseRev: 0, payload: env('one') });
  w.call(A, { action: 'meta' });
  w.reset();
  for (const action of ['meta', 'pull', 'pullTracking', 'getAccommodations']) assert.strictEqual(w.call(B, { action }).ok, true, action);
  assert.ok(!w.counters.tryLock && !w.counters.waitLock, 'read actions locked');
  w.lockState.heldByOther = true;
  assert.strictEqual(w.call(B, { action: 'pull' }).ok, true, 'pull blocked by a held lock');
  for (const body of [{ action: 'push', baseRev: 1, payload: env('two') }, { action: 'pushTracking', baseTrackingRev: 0, payload: env('t') },
    { action: 'listAllowedEmails' }]) {
    const r = w.call(A, body);
    assert.strictEqual(r.error, 'busy', body.action);
    assert.ok(r.retryAfterMs >= 1500 && r.retryAfterMs <= 3000);
  }
  assert.strictEqual(JSON.parse(w.main.content).payload.data, 'one', 'busy push wrote');
  w.lockState.heldByOther = false;
  assert.strictEqual(w.call(A, { action: 'push', baseRev: 1, payload: env('two') }).rev, 2);
});

check('First sign-in binds the Google sub under the lock; read actions then release it', () => {
  const w = makeWorld();
  w.lockState.heldByOther = true;
  assert.strictEqual(w.call(C, { action: 'meta' }).error, 'busy');
  assert.ok(!JSON.parse(w.props().ALLOWED_SUBS)['c@gmail.com']);
  w.lockState.heldByOther = false;
  assert.strictEqual(w.call(C, { action: 'meta' }).ok, true);
  assert.strictEqual(JSON.parse(w.props().ALLOWED_SUBS)['c@gmail.com'], 'sc');
  assert.ok(!w.lockState.held, 'lock leaked after read');
  assert.strictEqual(w.call('c@gmail.com|other', { action: 'meta' }).error, 'forbidden');
  assert.strictEqual(w.call('z@gmail.com|sz', { action: 'meta' }).error, 'forbidden');
});

check('Properties: one batched read per read request, two per write, no per-push writes', () => {
  const w = makeWorld();
  w.call(A, { action: 'push', baseRev: 0, payload: env('one') });
  w.call(A, { action: 'push', baseRev: 1, payload: env('two') });
  w.call(A, { action: 'meta' });
  w.reset();
  w.call(B, { action: 'meta' });
  assert.deepStrictEqual([w.counters.getProperties, w.counters.getProperty || 0, w.counters.setProperty || 0], [1, 0, 0]);
  w.reset();
  w.call(B, { action: 'pull' });
  assert.deepStrictEqual([w.counters.getProperties, w.counters.getProperty || 0], [1, 0]);
  w.reset();
  w.call(A, { action: 'push', baseRev: 2, payload: env('three') });
  assert.deepStrictEqual([w.counters.getProperties, w.counters.getProperty || 0, w.counters.setProperty || 0, w.counters.setProperties || 0], [2, 0, 0, 0]);
});

check('meta is served from CacheService after writes and repopulated after a cache miss', () => {
  const w = makeWorld();
  w.call(A, { action: 'push', baseRev: 0, payload: env('one') });
  w.call(A, { action: 'pushTracking', baseTrackingRev: 0, payload: env('t1') });
  w.reset();
  let r = w.call(B, { action: 'meta' });
  assert.deepStrictEqual([r.rev, r.trackingRev], [1, 1]);
  assert.ok(!w.counters.getBlob && !w.counters.search, 'cached meta touched Drive');
  w.clearCache();
  w.reset();
  r = w.call(B, { action: 'meta' });
  assert.deepStrictEqual([r.rev, r.trackingRev], [1, 1]);
  assert.strictEqual(w.counters.getBlob, 2);
  w.reset();
  w.call(B, { action: 'meta' });
  assert.ok(!w.counters.getBlob, 'cache not repopulated');
});

check('Stale cache writes never lower a cached revision', () => {
  const w = makeWorld();
  w.call(A, { action: 'push', baseRev: 0, payload: env('one') });
  w.call(A, { action: 'push', baseRev: 1, payload: env('two') });
  w.context.rememberMeta_('main', 1, 1);
  assert.strictEqual(w.call(B, { action: 'meta' }).rev, 2);
});

check('Tracking file: pull before creation, auto-create next to snapshot, CAS, independent revision', () => {
  const w = makeWorld();
  let r = w.call(B, { action: 'pullTracking' });
  assert.deepStrictEqual([r.ok, r.trackingRev, r.payload], [true, 0, null]);
  assert.ok(!('rev' in r));
  r = w.call(B, { action: 'pushTracking', baseTrackingRev: 0, payload: { ...env('t1'), z: 'gzip' } });
  assert.deepStrictEqual([r.ok, r.trackingRev], [true, 1]);
  const tracking = [...w.files.values()].find(f => f.name === 'school-dashboard-tracking.json');
  assert.ok(tracking && tracking.parent === w.folder && w.props().TRACKING_FILE_ID === tracking.id);
  r = w.call(C, { action: 'pullTracking' });
  assert.deepStrictEqual([r.trackingRev, r.payload.data, r.payload.z], [1, 't1', 'gzip']);
  r = w.call(C, { action: 'pushTracking', baseTrackingRev: 0, payload: env('stale') });
  assert.deepStrictEqual([r.error, r.conflict, r.trackingRev], ['conflict', true, 1]);
  r = w.call(C, { action: 'pushTracking', baseTrackingRev: 0, force: true, payload: env('forced') });
  assert.strictEqual(r.error, 'conflict', 'force must not bypass tracking CAS');
  assert.strictEqual(w.call(A, { action: 'pull' }).rev, 0, 'tracking push changed the main revision');
  assert.strictEqual(w.call(A, { action: 'push', baseRev: 0, payload: env('m') }).rev, 1);
  assert.strictEqual(w.call(A, { action: 'pullTracking' }).trackingRev, 1);
  assert.strictEqual([...w.files.values()].filter(f => f.name === 'school-dashboard-tracking.json').length, 1);
});

check('Main force flag still accepted for compatibility', () => {
  const w = makeWorld();
  w.call(A, { action: 'push', baseRev: 0, payload: env('one') });
  const r = w.call(B, { action: 'push', baseRev: 0, force: true, payload: env('forced') });
  assert.deepStrictEqual([r.ok, r.rev], [true, 2]);
});

check('Envelope validation: aes2 + iv/salt/data strings, optional z must be gzip', () => {
  const w = makeWorld();
  for (const [action, base] of [['push', 'baseRev'], ['pushTracking', 'baseTrackingRev']]) {
    for (const payload of [null, { ...env('x'), enc: 'aes1' }, { ...env('x'), enc: 'none' }, { enc: 'aes2', iv: 'a', salt: 'b' },
      { ...env('x'), iv: ' ' }, { ...env('x'), z: 'deflate' }, [1]]) {
      assert.strictEqual(w.call(A, { action, [base]: 0, payload }).error, 'invalid_envelope', action + ' ' + JSON.stringify(payload));
    }
  }
  assert.strictEqual(w.main.content, '');
  assert.strictEqual(w.call(A, { action: 'push', baseRev: 0, payload: { ...env('x'), z: 'gzip' } }).ok, true);
});

check('payload_too_large above 9.5MB: nothing written, size logged without content', () => {
  const w = makeWorld();
  w.call(A, { action: 'push', baseRev: 0, payload: env('small') });
  w.reset();
  const big = 'Q'.repeat(9600000);
  for (const [action, base] of [['push', 'baseRev'], ['pushTracking', 'baseTrackingRev']]) {
    const r = w.call(A, { action, [base]: action === 'push' ? 1 : 0, payload: env(big) });
    assert.strictEqual(r.error, 'payload_too_large', action);
  }
  assert.ok(!w.counters.setContent && !w.counters.makeCopy);
  assert.strictEqual(JSON.parse(w.main.content).payload.data, 'small');
  assert.ok(w.logs.some(([, line]) => /^main push: rev 2, \d+ chars$/.test(line)));
  assert.ok(w.logs.every(([, line]) => line.length < 200 && !line.includes('QQQQ')), 'payload content leaked to logs');
  const ok = w.call(A, { action: 'push', baseRev: 1, payload: env('Q'.repeat(9000000)) });
  assert.strictEqual(ok.rev, 2, 'payload under the limit rejected');
});

check('Daily backups for both files, once a day, 14-day retention per prefix', () => {
  const w = makeWorld();
  const old = new w.DFile(`school-dashboard-backup-${dayOffset(-20)}.json`, 'x', w.folder);
  const recent = new w.DFile(`school-dashboard-backup-${dayOffset(-3)}.json`, 'x', w.folder);
  const oldTracking = new w.DFile(`school-dashboard-tracking-backup-${dayOffset(-20)}.json`, 'x', w.folder);
  const unrelated = new w.DFile('notes.json', 'x', w.folder);
  w.call(A, { action: 'push', baseRev: 0, payload: env('one') });
  assert.ok(!w.props().LAST_BACKUP_DAY, 'empty file backed up');
  w.call(A, { action: 'push', baseRev: 1, payload: env('two') });
  const backup = [...w.files.values()].find(f => f.name === `school-dashboard-backup-${today}.json`);
  assert.ok(backup && JSON.parse(backup.content).payload.data === 'one' && backup.parent === w.folder);
  assert.ok(old.trashed && !recent.trashed && !oldTracking.trashed && !unrelated.trashed);
  assert.strictEqual(w.props().LAST_BACKUP_DAY, today);
  w.call(A, { action: 'push', baseRev: 2, payload: env('three') });
  assert.strictEqual([...w.files.values()].filter(f => f.name === `school-dashboard-backup-${today}.json`).length, 1);
  w.call(A, { action: 'pushTracking', baseTrackingRev: 0, payload: env('t1') });
  w.call(A, { action: 'pushTracking', baseTrackingRev: 1, payload: env('t2') });
  const tBackup = [...w.files.values()].find(f => f.name === `school-dashboard-tracking-backup-${today}.json`);
  assert.ok(tBackup && JSON.parse(tBackup.content).payload.data === 't1');
  assert.ok(oldTracking.trashed && !recent.trashed && !unrelated.trashed);
  assert.strictEqual(w.props().LAST_TRACKING_BACKUP_DAY, today);
});

check('Corrupted cloud file is never overwritten', () => {
  const w = makeWorld();
  w.main.content = '{not json';
  assert.strictEqual(w.call(A, { action: 'push', baseRev: 0, payload: env('x') }).error, 'internal_error');
  assert.strictEqual(w.call(A, { action: 'pull' }).error, 'internal_error');
  assert.strictEqual(w.main.content, '{not json');
  assert.ok(!w.lockState.held, 'lock leaked after error');
});

check('File discovery: adopt by name, multiple_files, file_id_missing, initCloudFile', () => {
  let w = makeWorld();
  w.setProps({ ...w.props(), FILE_ID: '' });
  delete w.props().FILE_ID;
  assert.strictEqual(w.call(A, { action: 'pull' }).ok, true);
  assert.strictEqual(w.props().FILE_ID, w.main.id);
  w = makeWorld();
  const p = w.props(); delete p.FILE_ID; w.setProps(p);
  new w.DFile('school-dashboard-snapshot.json', '', w.root);
  assert.strictEqual(w.call(A, { action: 'pull' }).error, 'multiple_files');
  w = makeWorld();
  const q = w.props(); delete q.FILE_ID; w.setProps(q);
  w.main.trashed = true;
  assert.strictEqual(w.call(A, { action: 'pull' }).error, 'file_id_missing');
  assert.strictEqual(w.call(A, { action: 'pushTracking', baseTrackingRev: 0, payload: env('t') }).error, 'file_id_missing');
  const id = w.context.initCloudFile();
  assert.strictEqual(w.props().FILE_ID, id);
  assert.strictEqual(w.context.initCloudFile(), id);
  const n = [...w.files.values()].filter(f => f.name === 'school-dashboard-tracking.json').length;
  w.call(A, { action: 'pushTracking', baseTrackingRev: 0, payload: env('t') });
  assert.strictEqual([...w.files.values()].filter(f => f.name === 'school-dashboard-tracking.json').length, n + 1);
  assert.strictEqual(w.files.get(w.props().TRACKING_FILE_ID).parent, w.root);
});

check('Team management and admin-only actions unchanged (locked writes, same errors)', () => {
  const w = makeWorld();
  w.reset();
  let r = w.call(A, { action: 'listAllowedEmails' });
  assert.deepStrictEqual(r.emails, ['a@gmail.com', 'b@gmail.com', 'c@gmail.com']);
  assert.strictEqual(w.counters.tryLock, 1);
  assert.strictEqual(w.call(B, { action: 'listAllowedEmails' }).error, 'forbidden');
  r = w.call(A, { action: 'addAllowedEmails', emails: 'D@gmail.com' });
  assert.ok(r.emails.includes('d@gmail.com'));
  assert.ok(w.props().ALLOWED_EMAILS.includes('d@gmail.com'));
  assert.strictEqual(w.call(A, { action: 'addAllowedEmails', emails: 'not-an-email' }).error, 'invalid_email');
  assert.strictEqual(w.call(A, { action: 'removeAllowedEmail', email: 'a@gmail.com' }).error, 'self_removal');
  r = w.call(A, { action: 'setAdmin', email: 'b@gmail.com', isAdmin: true });
  assert.deepStrictEqual(r.admins, ['a@gmail.com', 'b@gmail.com']);
  assert.strictEqual(w.call(A, { action: 'setAdmin', email: 'a@gmail.com', isAdmin: false }).error, 'self_demotion');
  assert.strictEqual(w.call(A, { action: 'setAdmin', email: 'x@gmail.com', isAdmin: true }).error, 'user_not_found');
  r = w.call(A, { action: 'removeAllowedEmail', email: 'b@gmail.com' });
  assert.ok(!r.emails.includes('b@gmail.com') && !r.admins.includes('b@gmail.com'));
  assert.ok(!JSON.parse(w.props().ALLOWED_SUBS)['b@gmail.com']);
  assert.strictEqual(w.call(B, { action: 'pull' }).error, 'forbidden');
  assert.strictEqual(w.call(C, { action: 'exportToSheet' }).error, 'admin_required');
  w.reset();
  assert.strictEqual(w.call(A, { action: 'exportToSheet', headers: [], rows: [] }).error, 'invalid_export');
  assert.ok(!w.counters.tryLock, 'export should not hold the script lock');
  r = w.call(C, { action: 'getAccommodations' });
  assert.deepStrictEqual([r.ok, r.configured, r.rows.length], [true, false, 0]);
});

check('Extension telemetry whitelist, 24h error throttling, and 7-day watchdog', () => {
  const w = makeWorld();
  const bad = JSON.parse(w.context.doPost({ postData: { contents: JSON.stringify({ action: 'extensionHealth', event: 'BAD_EVENT' }) } }).text);
  assert.strictEqual(bad.ok, false);
  assert.strictEqual(bad.error, 'invalid_event');

  // HEARTBEAT does not send email and surfaces firestoreOk
  const hb = JSON.parse(w.context.doPost({ postData: { contents: JSON.stringify({
    action: 'extensionHealth', event: 'HEARTBEAT', version: '1.3.0', installId: 'install-12345678'
  }) } }).text);
  assert.strictEqual(hb.ok, true);
  assert.strictEqual(hb.firestoreOk, true);
  assert.strictEqual(w.sentEmails.length, 0);

  // Firestore HTTP error is surfaced via firestoreOk=false and firestoreErr (never swallowed)
  w.setFirestoreFetch(() => ({ getResponseCode: () => 403, getContentText: () => 'Missing datastore scope' }));
  const hbFail = JSON.parse(w.context.doPost({ postData: { contents: JSON.stringify({
    action: 'extensionHealth', event: 'HEARTBEAT', version: '1.3.0', installId: 'install-12345678'
  }) } }).text);
  assert.strictEqual(hbFail.ok, true);
  assert.strictEqual(hbFail.firestoreOk, false);
  assert.ok(hbFail.firestoreErr.includes('403'));
  w.setFirestoreFetch(null);

  // SCRAPE_FAILED sends email to effective user fallback, throttled for 24h
  const err1 = JSON.parse(w.context.doPost({ postData: { contents: JSON.stringify({
    action: 'extensionHealth', event: 'SCRAPE_FAILED', version: '1.3.0', installId: 'install-12345678',
    step: '<b>3/7</b> סדין', error: '<script>x</script>timeout'
  }) } }).text);
  assert.strictEqual(err1.ok, true);
  assert.strictEqual(w.sentEmails.length, 1);
  assert.strictEqual(w.sentEmails[0].to, 'effective-admin@example.com');
  assert.ok(w.sentEmails[0].subject.includes('SCRAPE_FAILED'));
  assert.ok(!w.sentEmails[0].body.includes('<script>'));

  // Second SCRAPE_FAILED within 24h is throttled
  w.context.doPost({ postData: { contents: JSON.stringify({
    action: 'extensionHealth', event: 'SCRAPE_FAILED', version: '1.3.0', installId: 'install-12345678', error: 'again'
  }) } });
  assert.strictEqual(w.sentEmails.length, 1);

  // ADMIN_ALERT_EMAIL overrides fallback + 7-day watchdog
  const staleProps = w.props();
  staleProps.ADMIN_ALERT_EMAIL = 'admin-alert@example.com';
  const eightDaysAgo = Date.now() - (8 * 24 * 60 * 60 * 1000);
  staleProps.EXTENSION_HEALTH_STATE = JSON.stringify({
    lastEvent: 'DEFERRED_TOMORROW',
    lastSuccessAt: eightDaysAgo,
    lastHeartbeatAt: Date.now() - 3600000
  });
  w.setProps(staleProps);
  const wd1 = w.context.checkMashovSyncHealth_();
  assert.strictEqual(wd1.stale, true);
  assert.strictEqual(wd1.alerted, true);
  assert.strictEqual(w.sentEmails.length, 2);
  assert.strictEqual(w.sentEmails[1].to, 'admin-alert@example.com');
  assert.ok(w.sentEmails[1].body.includes('DEFERRED_TOMORROW'));

  // Second watchdog call within 7 days is throttled
  const wd2 = w.context.checkMashovSyncHealth_();
  assert.strictEqual(wd2.throttled, true);
  assert.strictEqual(w.sentEmails.length, 2);
});

check('Homeroom audit send via Apps Script: Firebase auth, RTL sheet, sender line, sharing, email & log', () => {
  const w = makeWorld();
  const sampleSheets = [{
    title: 'יב1 — רמי בר',
    rows: [
      ['עדכון כיתת אם — יב1'],
      [],
      ['סוג', 'ת.ז', 'שם', 'משפחה', 'שכבה', 'כיתה', 'הערה', 'בקשה'],
      ['העברה', '012345678', 'דנה', 'לוי', 'יב', 'יב1', '', 'להעביר ליב2']
    ]
  }];
  // Unauthorized Firebase token is rejected
  const badRes = JSON.parse(w.context.doPost({ postData: { contents: JSON.stringify({
    action: 'sendHomeroomAuditToSecretary', firebaseIdToken: 'bad-fb', sheets: sampleSheets,
    secretaryEmail: 'sec@school.org.il', title: 'עדכון כיתת אם — יב1'
  }) } }).text);
  assert.strictEqual(badRes.ok, false);
  assert.strictEqual(badRes.error, 'unauthorized');

  // Authorized Firebase user via Firestore allowedUsers creates RTL sheet, shares, emails and logs
  w.setFirestoreFetch(url => {
    if (url.includes('/allowedUsers/coord%40school.org.il')) {
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ fields: { active: { booleanValue: true } } }) };
    }
    return { getResponseCode: () => 404, getContentText: () => '{}' };
  });
  const okRes = JSON.parse(w.context.doPost({ postData: { contents: JSON.stringify({
    action: 'sendHomeroomAuditToSecretary',
    firebaseIdToken: 'coord@school.org.il|רותם רכזת',
    sheets: sampleSheets,
    secretaryEmail: 'sec@school.org.il',
    title: 'עדכון כיתת אם — יב1 (16/12)',
    scopeLabel: 'יב1 — רמי בר',
    message: 'שלום אתי, מצורף דוח עדכון כיתת אם.'
  }) } }).text);
  assert.strictEqual(okRes.ok, true);
  assert.ok(okRes.sheetUrl.startsWith('https://docs.google.com/spreadsheets/d/'));
  assert.ok(okRes.fileId);
  assert.strictEqual(w.context.SpreadsheetApp.created.length, 1);
  const ss = w.context.SpreadsheetApp.created[0];
  assert.strictEqual(ss.sheets[0].rtl, true);
  assert.strictEqual(ss.sheets[0].name, 'יב1 — רמי בר');
  assert.ok(ss.sheets[0].values[1][0].includes('רותם רכזת'));
  assert.ok(ss.sheets[0].values[1][0].includes('coord@school.org.il'));
  assert.strictEqual(ss.file.parent.name, 'לוח בקרה פדגוגי — קבצי מערכת');
  assert.ok(ss.editors.includes('sec@school.org.il'));
  assert.ok(ss.editors.includes('coord@school.org.il'));
  assert.strictEqual(w.sentEmails.length, 1);
  assert.strictEqual(w.sentEmails[0].to, 'sec@school.org.il');
  assert.strictEqual(w.sentEmails[0].replyTo, 'coord@school.org.il');
  assert.ok(w.sentEmails[0].htmlBody.includes(okRes.sheetUrl));
  assert.ok(w.logs.some(([lvl, msg]) => lvl === 'log' && msg.includes('[sendHomeroomAuditToSecretary]') && msg.includes('coord@school.org.il') && msg.includes(okRes.fileId)));
});

check('Accommodations via Apps Script: Firebase auth, private Sheet reading via Script Property or Firestore config', () => {
  const w = makeWorld();
  const accomFile = new w.DFile('accommodations', '', w.root);
  const rowsData = [
    ['משרד החינוך', '', 'מתמטיקה', 'תוספת זמן', '', 'דנה לוי', '012345678'],
    ['כותרת', '', 'מקצוע', 'התאמה', '', 'שם', 'תז']
  ];
  w.context.SpreadsheetApp.openById = id => {
    assert.strictEqual(id, accomFile.id);
    return {
      getSheetByName: name => {
        if (name !== 'יבוא נתוני משרד החינוך') return null;
        return {
          getLastRow: () => rowsData.length,
          getRange: (r, c, nr, nc) => ({
            getDisplayValues: () => rowsData.slice(r - 1, r - 1 + nr).map(row => row.slice(c - 1, c - 1 + nc))
          })
        };
      }
    };
  };
  const badAuth = JSON.parse(w.context.doPost({ postData: { contents: JSON.stringify({
    action: 'getAccommodations', firebaseIdToken: 'bad-fb'
  }) } }).text);
  assert.strictEqual(badAuth.error, 'unauthorized');

  w.setFirestoreFetch(url => {
    if (url.includes('/allowedUsers/teacher%40school.org.il')) {
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ fields: { active: { booleanValue: true } } }) };
    }
    if (url.includes('/config/rules')) {
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify({
        fields: { accommodationsSheetId: { stringValue: accomFile.id } }
      }) };
    }
    return { getResponseCode: () => 404, getContentText: () => '{}' };
  });
  const okRes = JSON.parse(w.context.doPost({ postData: { contents: JSON.stringify({
    action: 'getAccommodations', firebaseIdToken: 'teacher@school.org.il|מורה'
  }) } }).text);
  assert.strictEqual(okRes.ok, true);
  assert.strictEqual(okRes.configured, true);
  assert.strictEqual(okRes.sheetId, accomFile.id);
  assert.strictEqual(okRes.rows.length, 1);
  assert.deepStrictEqual(okRes.rows[0], {
    id: '012345678', name: 'דנה לוי', accommodation: 'תוספת זמן', subjects: 'מתמטיקה', source: 'משרד החינוך'
  });
});

// Helper: full in-memory spreadsheet grid mock for transfer sheet tests
function makeGridSpreadsheet(id) {
  const sheets = [];
  let nextGid = 1001;
  const makeGridSheet = (name, initialRows = []) => {
    const grid = initialRows.map(r => [...r]);
    const sheet = {
      gid: nextGid++,
      name,
      rtl: false,
      frozenRows: 0,
      hiddenCols: [],
      condRules: [],
      backgrounds: [],
      fontLines: [],
      grid,
      getSheetId: () => sheet.gid,
      getName: () => sheet.name,
      setName(n) { sheet.name = n; return sheet; },
      setRightToLeft(v) { sheet.rtl = v; return sheet; },
      setFrozenRows(n) { sheet.frozenRows = n; return sheet; },
      hideColumns(c) { sheet.hiddenCols.push(c); return sheet; },
      setColumnWidth() { return sheet; },
      setConditionalFormatRules(rules) { sheet.condRules = rules; return sheet; },
      getLastRow() {
        for (let r = grid.length - 1; r >= 0; r--) {
          if (grid[r] && grid[r].some(v => v !== '' && v !== null && v !== undefined)) return r + 1;
        }
        return 0;
      },
      getLastColumn() {
        return grid.reduce((max, r) => Math.max(max, r ? r.length : 0), 0);
      },
      getRange(r, c, nr = 1, nc = 1) {
        if (typeof r === 'string') return { a1: r };
        const range = {
          setNumberFormat() { return range; },
          setFontWeight() { return range; },
          setBackground(color) { sheet.backgrounds.push({ r, c, nr, nc, color }); return range; },
          setFontLine(line) { sheet.fontLines.push({ r, c, nr, nc, line }); return range; },
          getValues() {
            const out = [];
            for (let i = 0; i < nr; i++) {
              const row = grid[r - 1 + i] || [];
              const slice = [];
              for (let j = 0; j < nc; j++) slice.push(row[c - 1 + j] ?? '');
              out.push(slice);
            }
            return out;
          },
          setValues(vals) {
            for (let i = 0; i < vals.length; i++) {
              while (grid.length < r - 1 + i + 1) grid.push([]);
              const row = grid[r - 1 + i];
              for (let j = 0; j < vals[i].length; j++) {
                while (row.length < c - 1 + j + 1) row.push('');
                row[c - 1 + j] = vals[i][j];
              }
            }
            return range;
          }
        };
        return range;
      }
    };
    sheets.push(sheet);
    return sheet;
  };
  return {
    id,
    sheets,
    makeGridSheet,
    getSheets: () => sheets,
    getSheetByName: name => sheets.find(s => s.name === name) || null,
    insertSheet: name => makeGridSheet(name, [])
  };
}

check('syncTransferToSheet: single, swap, batch merge, idempotency, safe row placement (col L & manual B/E), GID rename', () => {
  const w = makeWorld();
  const ss = makeGridSpreadsheet('work-sheet-1');
  const rawSheet = ss.makeGridSheet('תגובות לטופס 1', [
    ['חותמת זמן', 'שם המורה', 'פעולה', 'מספר קבוצה', 'שמות החניכים', 'שאלה חדשה', 'פעולה', 'מספר קבוצה', 'שמות החניכים', 'הערות'],
    ['01/01/2026 08:00', 'היסטורי', 'גריעה', '100', 'ישן', '', '', '', '', '']
  ]);
  w.context.SpreadsheetApp.openById = id => { assert.strictEqual(id, 'work-sheet-1'); return ss; };
  w.context.SpreadsheetApp.newConditionalFormatRule = () => {
    const b = { whenTextEqualTo: () => b, setBackground: () => b, setFontColor: () => b, setRanges: () => b, build: () => ({ rule: true }) };
    return b;
  };
  const installedTriggers = [];
  w.context.ScriptApp.getProjectTriggers = () => installedTriggers.map(fn => ({ getHandlerFunction: () => fn }));
  w.context.ScriptApp.newTrigger = fn => ({
    forSpreadsheet: () => ({ onFormSubmit: () => ({ create: () => { installedTriggers.push(fn); } }) }),
    timeBased: () => ({ everyMinutes: () => ({ create: () => { installedTriggers.push(fn); } }) })
  });

  w.props().TRANSFER_WORK_SHEET_ID = 'work-sheet-1';
  const setup1 = w.context.setupTransferSheetTriggers();
  const setup2 = w.context.setupTransferSheetTriggers();
  assert.strictEqual(setup1.ok, true);
  assert.strictEqual(setup2.ok, true);
  assert.deepStrictEqual(installedTriggers, ['onTransferFormSubmit', 'reconcileTransferSheet'], 'Triggers must be idempotent');
  assert.strictEqual(w.props().TRANSFER_FORM_START_ROW, '3', 'Start row skips historical rows');
  assert.strictEqual(w.props().TRANSFER_FORM_LAST_ROW, '2');
  const workSheet = ss.getSheetByName('בקשות לטיפול');
  assert.ok(workSheet && workSheet.rtl && workSheet.frozenRows === 1 && workSheet.hiddenCols.includes(11));
  assert.strictEqual(w.props().TRANSFER_WORK_TAB_GID, String(workSheet.gid));

  // Secretary adds a stray note in column M (col 13) on row 20, and a manual row on row 2 with empty col A
  workSheet.getRange(20, 13, 1, 1).setValues([['הערה אישית בעמודה M']]);
  workSheet.getRange(2, 2, 1, 4).setValues([['מורה ידני', 'גריעה', '999', 'חניך ידני']]);

  // Firestore mock holding app transfer docs
  const fsDocs = {
    req1: {
      name: '.../groupTransfers/req1',
      fields: {
        id: { stringValue: 'req1' }, batchId: { stringValue: 'batchA' }, sid: { stringValue: 's1' },
        studentName: { stringValue: 'דנה לוי' }, action: { stringValue: 'remove' },
        fromGroupNum: { stringValue: '8201' }, teacherName: { stringValue: 'מיכל' },
        createdAt: { timestampValue: '2026-12-17T08:00:00Z' }, status: { stringValue: 'pending' },
        sheetSyncStatus: { stringValue: 'pending' }
      }
    },
    req2: {
      name: '.../groupTransfers/req2',
      fields: {
        id: { stringValue: 'req2' }, batchId: { stringValue: 'batchA' }, sid: { stringValue: 's2' },
        studentName: { stringValue: 'נועם כהן' }, action: { stringValue: 'remove' },
        fromGroupNum: { stringValue: '8201' }, teacherName: { stringValue: 'מיכל' },
        createdAt: { timestampValue: '2026-12-17T08:00:00Z' }, status: { stringValue: 'pending' },
        sheetSyncStatus: { stringValue: 'pending' }
      }
    },
    req3: {
      name: '.../groupTransfers/req3',
      fields: {
        id: { stringValue: 'req3' }, batchId: { stringValue: 'batchSwap' }, sid: { stringValue: 's3' },
        studentName: { stringValue: 'אורי שחר' }, action: { stringValue: 'swap' },
        fromGroupNum: { stringValue: '8101' }, toGroupNum: { stringValue: '8102' },
        teacherName: { stringValue: 'דוד' }, createdAt: { timestampValue: '2026-12-17T08:05:00Z' },
        status: { stringValue: 'pending' }, sheetSyncStatus: { stringValue: 'pending' }
      }
    }
  };
  const patchedIds = [];
  w.setFirestoreFetch((url, opts) => {
    if (url.includes(':runQuery')) {
      const pending = Object.values(fsDocs).filter(d => d.fields.sheetSyncStatus.stringValue === 'pending').map(d => ({ document: d }));
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify(pending) };
    }
    const m = /\/groupTransfers\/([^?]+)/.exec(url);
    if (m) {
      const id = decodeURIComponent(m[1]);
      if ((opts.method || 'get').toLowerCase() === 'patch') {
        patchedIds.push(id);
        if (fsDocs[id]) fsDocs[id].fields.sheetSyncStatus = { stringValue: 'synced' };
        return { getResponseCode: () => 200, getContentText: () => '{}' };
      }
      return fsDocs[id]
        ? { getResponseCode: () => 200, getContentText: () => JSON.stringify(fsDocs[id]) }
        : { getResponseCode: () => 404, getContentText: () => '{}' };
    }
    return { getResponseCode: () => 404, getContentText: () => '{}' };
  });

  // 1. Multi-student remove batch -> merged into row 3 (below manual row 2, ignoring col L row 20)
  const res1 = JSON.parse(w.context.doPost({ postData: { contents: JSON.stringify({
    action: 'syncTransferToSheet', batchId: 'batchA', requestIds: ['req1', 'req2']
  }) } }).text);
  assert.strictEqual(res1.ok, true);
  assert.strictEqual(res1.written, 1);
  assert.strictEqual(res1.syncedDocs, 2);
  assert.strictEqual(workSheet.grid[1][1], 'מורה ידני', 'Manual row 2 must never be overwritten');
  assert.strictEqual(workSheet.grid[2][2], 'גריעה');
  assert.strictEqual(workSheet.grid[2][3], '8201');
  assert.strictEqual(workSheet.grid[2][4], 'דנה לוי\nנועם כהן');
  assert.strictEqual(workSheet.grid[2][9], 'תוכנה של רמי');
  assert.strictEqual(workSheet.grid[2][10], 'app:batchA');

  // 2. Idempotency: re-running same batch writes 0 rows
  fsDocs.req1.fields.sheetSyncStatus = { stringValue: 'pending' };
  const resDup = JSON.parse(w.context.doPost({ postData: { contents: JSON.stringify({
    action: 'syncTransferToSheet', batchId: 'batchA', requestIds: ['req1']
  }) } }).text);
  assert.strictEqual(resDup.written, 0, 'Duplicate _syncKey must be skipped');

  // 3. Secretary renames tab -> GID lookup still finds it and writes swap row to row 4
  workSheet.setName('רשימת אתי — פעיל');
  const resSwap = JSON.parse(w.context.doPost({ postData: { contents: JSON.stringify({
    action: 'syncTransferToSheet', batchId: 'batchSwap', requestIds: ['req3']
  }) } }).text);
  assert.strictEqual(resSwap.ok, true);
  assert.strictEqual(resSwap.written, 1);
  assert.strictEqual(workSheet.grid[3][2], 'גריעה');
  assert.strictEqual(workSheet.grid[3][3], '8101');
  assert.strictEqual(workSheet.grid[3][5], 'הוספה');
  assert.strictEqual(workSheet.grid[3][6], '8102');
  assert.strictEqual(workSheet.grid[3][7], 'אורי שחר');
  assert.strictEqual(workSheet.grid[3][9], 'תוכנה של רמי');
});

check('onTransferFormSubmit & reconcileTransferSheet: duplicate headers, pending catchup, and zero zombie rows', () => {
  const w = makeWorld();
  const ss = makeGridSpreadsheet('work-sheet-2');
  const rawSheet = ss.makeGridSheet('תגובות לטופס 1', [
    ['חותמת זמן', 'שם המורה', 'פעולה', 'מספר קבוצה', 'שמות החניכים', 'עמודה חדשה', 'פעולה', 'מספר קבוצה', 'שמות החניכים', 'הערות'],
    ['01/01/2026 08:00', 'ישן', 'גריעה', '100', 'ישן', '', '', '', '', ''],
    ['17/12/2026 09:10', 'רותם', 'גריעה', '501', 'תמר א\nיואב ב', 'טקסט ביניים', 'הוספה', '502', 'תמר א\nיואב ב', 'דחוף']
  ]);
  const workSheet = ss.makeGridSheet('בקשות לטיפול', [w.context.TRANSFER_WORK_HEADERS]);
  w.context.SpreadsheetApp.openById = () => ss;
  w.props().TRANSFER_WORK_SHEET_ID = 'work-sheet-2';
  w.props().TRANSFER_WORK_TAB_GID = String(workSheet.gid);
  w.props().TRANSFER_FORM_START_ROW = '3';
  w.props().TRANSFER_FORM_LAST_ROW = '2';

  // Form submit syncs row 3 with duplicate headers (action1 + action2) and advances pointer to 3
  const f1 = w.context.onTransferFormSubmit({});
  assert.strictEqual(f1.ok, true);
  assert.strictEqual(f1.written, 1);
  assert.strictEqual(w.props().TRANSFER_FORM_LAST_ROW, '3');
  assert.strictEqual(workSheet.grid[1][1], 'רותם');
  assert.strictEqual(workSheet.grid[1][2], 'גריעה');
  assert.strictEqual(workSheet.grid[1][3], '501');
  assert.strictEqual(workSheet.grid[1][5], 'הוספה');
  assert.strictEqual(workSheet.grid[1][6], '502');
  assert.strictEqual(workSheet.grid[1][8], 'דחוף');
  assert.strictEqual(workSheet.grid[1][9], 'טופס');

  // Secretary manually deletes row 2 from workSheet -> reconcile MUST NOT resurrect it (no zombie row!)
  workSheet.grid.splice(1, 1);
  // New missed form row 4 + missed pending Firestore app doc
  rawSheet.grid.push(['17/12/2026 09:20', 'עמית', 'הוספה', '601', 'ליאור ג', '', '', '', '', '']);
  const pendingDoc = {
    name: '.../groupTransfers/missed1',
    fields: {
      id: { stringValue: 'missed1' }, batchId: { stringValue: 'batchMissed' }, sid: { stringValue: 's9' },
      studentName: { stringValue: 'יעל ד' }, action: { stringValue: 'add' },
      toGroupNum: { stringValue: '701' }, teacherName: { stringValue: 'שירה' },
      createdAt: { timestampValue: '2026-12-17T09:25:00Z' }, status: { stringValue: 'pending' },
      sheetSyncStatus: { stringValue: 'pending' }
    }
  };
  w.setFirestoreFetch((url, opts) => {
    if (url.includes(':runQuery')) {
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify([{ document: pendingDoc }]) };
    }
    if ((opts.method || '').toLowerCase() === 'patch') {
      pendingDoc.fields.sheetSyncStatus = { stringValue: 'synced' };
      return { getResponseCode: () => 200, getContentText: () => '{}' };
    }
    return { getResponseCode: () => 404, getContentText: () => '{}' };
  });

  const rec = w.context.reconcileTransferSheet();
  assert.strictEqual(rec.ok, true);
  assert.strictEqual(rec.formWritten, 1, 'Only new form row 4 written, deleted row 3 NOT resurrected');
  assert.strictEqual(rec.appWritten, 1, 'Missed pending app doc written');
  assert.strictEqual(rec.syncedDocs, 1);
  assert.strictEqual(w.props().TRANSFER_FORM_LAST_ROW, '4');
  const allKeys = workSheet.grid.slice(1).map(r => r[10]);
  assert.ok(!allKeys.some(k => String(k).startsWith('form:3:')), 'Deleted row 3 became a zombie row!');
  assert.ok(allKeys.some(k => String(k).startsWith('form:4:')));
  assert.ok(allKeys.includes('app:batchMissed'));
});

check('TRANSFER_DELIVERY_MODE feature flag gates daily email in sheet_realtime and enables it in daily_email', () => {
  const w = makeWorld();
  const dailyMailCode = fs.readFileSync(path.join(__dirname, '..', 'cloud', 'studentGroupTransferDailyMail.gs'), 'utf8');
  w.context.Logger = { log: () => {} };
  vm.runInContext(dailyMailCode, w.context, { filename: 'studentGroupTransferDailyMail.gs' });

  w.setFirestoreFetch(url => {
    if (url.includes('/config/rules')) {
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify({
        fields: {
          secretaryEmail: { stringValue: 'sec@school.org.il' },
          transferDigest: { mapValue: { fields: {
            autoEmailEnabled: { booleanValue: true },
            requireNewerMashovImport: { booleanValue: false }
          } } }
        }
      }) };
    }
    if (url.includes('/transferPrivate/tzMap')) {
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ fields: { tzMap: { mapValue: { fields: {} } } } }) };
    }
    if (url.includes(':runQuery')) {
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify([{
        document: {
          name: '.../groupTransfers/open1',
          fields: {
            id: { stringValue: 'open1' }, sid: { stringValue: 's1' }, studentName: { stringValue: 'דנה' },
            homeroomLabel: { stringValue: 'י1' }, action: { stringValue: 'add' },
            toGroupNum: { stringValue: '801' }, toGroupName: { stringValue: 'מתמטיקה [801]' },
            teacherName: { stringValue: 'מיכל' }, status: { stringValue: 'pending' },
            emailed: { booleanValue: false }
          }
        }
      }]) };
    }
    return { getResponseCode: () => 200, getContentText: () => '{}' };
  });

  // Default sheet_realtime: daily mail exits early without sending
  w.props().TRANSFER_DELIVERY_MODE = 'sheet_realtime';
  w.context.sendDailyGroupTransfersDigest();
  assert.strictEqual(w.sentEmails.length, 0, 'Daily email must be silenced in sheet_realtime mode');

  // Switch to daily_email: syncTransferToSheet skips and daily mail sends normally
  w.props().TRANSFER_DELIVERY_MODE = 'daily_email';
  const skipped = JSON.parse(w.context.doPost({ postData: { contents: JSON.stringify({ action: 'syncTransferToSheet', batchId: 'b1' }) } }).text);
  assert.strictEqual(skipped.ok, true);
  assert.strictEqual(skipped.skipped, true);
  w.context.sendDailyGroupTransfersDigest();
  assert.strictEqual(w.sentEmails.length, 1, 'Daily email must work when TRANSFER_DELIVERY_MODE=daily_email');
  assert.strictEqual(w.sentEmails[0].to, 'sec@school.org.il');
});

check('backfillOpenTransfersToSheet: dryRun default, includeAlreadyEmailed filter, original metadata, no batchId safety, idempotency, manual-only isolation', () => {
  const w = makeWorld();
  const ss = makeGridSpreadsheet('work-sheet-bf');
  const workSheet = ss.makeGridSheet('בקשות לטיפול', [w.context.TRANSFER_WORK_HEADERS]);
  w.context.SpreadsheetApp.openById = id => { assert.strictEqual(id, 'work-sheet-bf'); return ss; };
  w.props().TRANSFER_WORK_SHEET_ID = 'work-sheet-bf';
  w.props().TRANSFER_WORK_TAB_GID = String(workSheet.gid);

  // Verify isolation: never wired to doPost, setupTransferSheetTriggers, or reconcileTransferSheet
  const codeText = fs.readFileSync(codePath, 'utf8');
  const doPostSlice = codeText.slice(codeText.indexOf('function doPost('));
  assert.ok(!doPostSlice.includes('backfillOpenTransfersToSheet'), 'backfillOpenTransfersToSheet must NOT be exposed in doPost');
  const setupSlice = codeText.slice(codeText.indexOf('function setupTransferSheetTriggers('), codeText.indexOf('function queryOpenTransferDocs_('));
  assert.ok(!setupSlice.includes('backfillOpenTransfersToSheet'), 'backfillOpenTransfersToSheet must NOT be wired in setupTransferSheetTriggers');
  const recSlice = codeText.slice(codeText.indexOf('function reconcileTransferSheet('), codeText.indexOf('function setupTransferSheetTriggers('));
  assert.ok(!recSlice.includes('backfillOpenTransfersToSheet'), 'backfillOpenTransfersToSheet must NOT be called by reconcileTransferSheet');

  // Fixture: 1 already synced (must be skipped), 2 legacy without batchId (1 emailed, 1 neverSent), 2 with shared batchId (neverSent)
  const fsDocs = {
    alreadySynced: {
      name: '.../groupTransfers/alreadySynced',
      fields: {
        id: { stringValue: 'alreadySynced' }, sid: { stringValue: 's0' }, studentName: { stringValue: 'כבר בגיליון' },
        action: { stringValue: 'add' }, toGroupNum: { stringValue: '101' }, teacherName: { stringValue: 'מורה0' },
        createdAt: { timestampValue: '2026-12-10T08:00:00Z' }, status: { stringValue: 'pending' },
        emailed: { booleanValue: false }, sheetSyncStatus: { stringValue: 'synced' }
      }
    },
    legacyEmailed: {
      name: '.../groupTransfers/legacyEmailed',
      fields: {
        id: { stringValue: 'legacyEmailed' }, sid: { stringValue: 's1' }, studentName: { stringValue: 'דנה ישנה' },
        action: { stringValue: 'remove' }, fromGroupNum: { stringValue: '201' }, teacherName: { stringValue: 'מורה א' },
        createdAt: { timestampValue: '2026-12-11T07:30:00Z' }, status: { stringValue: 'pending' },
        emailed: { booleanValue: true }, emailedAt: { stringValue: '2026-12-12T06:00:00Z' }
      }
    },
    legacyNeverSent: {
      name: '.../groupTransfers/legacyNeverSent',
      fields: {
        id: { stringValue: 'legacyNeverSent' }, sid: { stringValue: 's2' }, studentName: { stringValue: 'נועם טרי' },
        action: { stringValue: 'swap' }, fromGroupNum: { stringValue: '301' }, toGroupNum: { stringValue: '302' },
        teacherName: { stringValue: 'מורה ב' }, createdAt: { timestampValue: '2026-12-15T10:15:00Z' },
        status: { stringValue: 'pending' }, emailed: { booleanValue: false }
      }
    },
    batch1: {
      name: '.../groupTransfers/batch1',
      fields: {
        id: { stringValue: 'batch1' }, batchId: { stringValue: 'b99' }, sid: { stringValue: 's3' }, studentName: { stringValue: 'תמר א' },
        action: { stringValue: 'add' }, toGroupNum: { stringValue: '401' }, teacherName: { stringValue: 'מורה ג' },
        createdAt: { timestampValue: '2026-12-16T11:00:00Z' }, status: { stringValue: 'pending' },
        emailed: { booleanValue: false }
      }
    },
    batch2: {
      name: '.../groupTransfers/batch2',
      fields: {
        id: { stringValue: 'batch2' }, batchId: { stringValue: 'b99' }, sid: { stringValue: 's4' }, studentName: { stringValue: 'יואב ב' },
        action: { stringValue: 'add' }, toGroupNum: { stringValue: '401' }, teacherName: { stringValue: 'מורה ג' },
        createdAt: { timestampValue: '2026-12-16T11:00:00Z' }, status: { stringValue: 'pending' },
        emailed: { booleanValue: false }
      }
    }
  };
  const patched = [];
  w.setFirestoreFetch((url, opts) => {
    if (url.includes(':runQuery')) {
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify(Object.values(fsDocs).map(d => ({ document: d }))) };
    }
    if ((opts.method || '').toLowerCase() === 'patch') {
      const m = /\/groupTransfers\/([^?]+)/.exec(url);
      if (m) {
        const id = decodeURIComponent(m[1]);
        patched.push(id);
        if (fsDocs[id]) fsDocs[id].fields.sheetSyncStatus = { stringValue: 'synced' };
      }
      return { getResponseCode: () => 200, getContentText: () => '{}' };
    }
    return { getResponseCode: () => 404, getContentText: () => '{}' };
  });

  // 1. Default call (no args) -> dryRun=true, includeAlreadyEmailed=false: zero writes to Sheet or Firestore
  const dry = w.context.backfillOpenTransfersToSheet();
  assert.strictEqual(dry.ok, true);
  assert.strictEqual(dry.dryRun, true);
  assert.strictEqual(dry.includeAlreadyEmailed, false);
  assert.strictEqual(dry.totalOpenUnsynced, 4);
  assert.strictEqual(dry.alreadyEmailedCount, 1);
  assert.strictEqual(dry.neverSentCount, 3);
  assert.strictEqual(dry.selectedDocsCount, 3);
  assert.strictEqual(dry.wouldWriteRows, 2, 'legacyNeverSent (1 row) + b99 merged (1 row) = 2 rows');
  assert.strictEqual(workSheet.getLastRow(), 1, 'dryRun must not write to Sheet');
  assert.strictEqual(patched.length, 0, 'dryRun must not patch Firestore');

  // 2. Live run with includeAlreadyEmailed=false -> writes only the 3 neverSent docs (2 rows), preserves original teacher & timestamp
  const run1 = w.context.backfillOpenTransfersToSheet({ dryRun: false, includeAlreadyEmailed: false });
  assert.strictEqual(run1.ok, true);
  assert.strictEqual(run1.writtenRows, 2);
  assert.strictEqual(run1.syncedDocs, 3);
  assert.strictEqual(workSheet.getLastRow(), 3);
  assert.strictEqual(workSheet.grid[1][0], '2026-12-15 10:15', 'Must preserve original request timestamp');
  assert.strictEqual(workSheet.grid[1][1], 'מורה ב', 'Must preserve original teacher');
  assert.strictEqual(workSheet.grid[1][10], 'app:legacyNeverSent', 'Legacy doc without batchId uses doc.id');
  assert.strictEqual(workSheet.grid[2][4], 'תמר א\nיואב ב', 'Batch docs with batchId merge into 1 row');
  assert.strictEqual(workSheet.grid[2][10], 'app:b99');
  assert.ok(!patched.includes('legacyEmailed'), 'Already emailed doc must not be synced when includeAlreadyEmailed=false');

  // 3. Live run with includeAlreadyEmailed=true -> writes only legacyEmailed (skips already synced & no duplicate _syncKey)
  const run2 = w.context.backfillOpenTransfersToSheet({ dryRun: false, includeAlreadyEmailed: true });
  assert.strictEqual(run2.ok, true);
  assert.strictEqual(run2.writtenRows, 1);
  assert.strictEqual(run2.syncedDocs, 1);
  assert.strictEqual(workSheet.getLastRow(), 4);
  assert.strictEqual(workSheet.grid[3][0], '2026-12-11 07:30');
  assert.strictEqual(workSheet.grid[3][1], 'מורה א');
  assert.strictEqual(workSheet.grid[3][10], 'app:legacyEmailed');

  // 4. Re-running with includeAlreadyEmailed=true writes 0 rows (all synced + idempotent _syncKey)
  const run3 = w.context.backfillOpenTransfersToSheet({ dryRun: false, includeAlreadyEmailed: true });
  assert.strictEqual(run3.writtenRows, 0);
  assert.strictEqual(run3.totalOpenUnsynced, 0);
});

check('Real 10-column form headers (col E/F/G/J) and findNextTransferRow_ skipping hidden col K while preserving col L', () => {
  const w = makeWorld();
  const realHeaders = [
    'חותמת זמן',
    'שם מלא של המורה',
    'פעולה נדרשת',
    'מספר קבוצה',
    'שמות החניכים להוספה/גריעה לקבוצה',
    'פעולה נוספת עבור חניכים',
    'מספר קבוצה (ושם מורה מלא אם יש)',
    'שמות החניכים 2',
    'הערות',
    'פעולה נוספת (עמודה כפולה)'
  ];
  const colMap = w.context.mapFormHeaders_(realHeaders);
  assert.strictEqual(colMap.timestamp, 0);
  assert.strictEqual(colMap.teacher, 1, 'Must match "שם מלא של המורה" and NOT col G');
  assert.deepStrictEqual(Array.from(colMap.action), [2, 5, 9], 'Action priority must capture C, F, and J before students');
  assert.deepStrictEqual(Array.from(colMap.students), [4, 7], 'Students priority must capture E ("לקבוצה") before group');
  assert.deepStrictEqual(Array.from(colMap.group), [3, 6], 'Group must capture D and G ("שם מורה")');
  assert.strictEqual(colMap.notes, 8);

  // Scenario where col F (action[1]) is empty and action2 is written in col J (action[2])
  const sampleRow = [
    '17/12/2026 11:30', 'נועה מורה', 'גריעה', '501', 'דנה לוי',
    '', '502', 'דנה לוי', 'מעבר הקבצה', 'הוספה'
  ];
  const built = w.context.buildFormTransferRow_(sampleRow, 12, colMap);
  assert.strictEqual(built[1], 'נועה מורה');
  assert.strictEqual(built[2], 'גריעה');
  assert.strictEqual(built[3], '501');
  assert.strictEqual(built[4], 'דנה לוי');
  assert.strictEqual(built[5], 'הוספה', 'action2 must fall back to non-empty col J when col F is empty');
  assert.strictEqual(built[6], '502');
  assert.strictEqual(built[7], 'דנה לוי');
  assert.strictEqual(built[8], 'מעבר הקבצה');
  assert.strictEqual(built[9], 'טופס');

  // findNextTransferRow_: A2:J2 & L2 empty, only hidden K2 has old _syncKey -> returns 2
  const ss = makeGridSpreadsheet('work-sheet-nextrow');
  const ws = ss.makeGridSheet('בקשות לטיפול', [w.context.TRANSFER_WORK_HEADERS]);
  ws.getRange(2, 11, 1, 1).setValues([['app:oldDeletedRow']]);
  assert.strictEqual(w.context.findNextTransferRow_(ws), 2, 'Cleared A2:J2 + empty L2 with stale K2 must reuse row 2');

  // When L2 contains a secretary note -> must skip row 2 and return 3
  ws.getRange(2, 12, 1, 1).setValues([['הערת מזכירה בעמודה L']]);
  assert.strictEqual(w.context.findNextTransferRow_(ws), 3, 'Note in L2 must be protected and next row must be 3');
});

check('markTransferCancelledInSheet: single cancel, partial batch cancel, cleared A:H skip, col L protection, idempotency', () => {
  const w = makeWorld();
  const ss = makeGridSpreadsheet('work-sheet-cancel');
  const workSheet = ss.makeGridSheet('בקשות לטיפול', [
    w.context.TRANSFER_WORK_HEADERS,
    ['17.12.2026 10:00', 'מורה א', 'הוספה', '501', 'דנה לוי', '', '', '', 'הערה קיימת', 'תוכנה של רמי', 'app:bSingle', 'הערה פרטית של אתי'],
    ['17.12.2026 10:05', 'מורה ב', 'הוספה', '502', 'נועם כהן\nתמר לוי', '', '', '', '', 'תוכנה של רמי', 'app:bMulti', 'לא לגעת'],
    ['', '', '', '', '', '', '', '', '', '', 'app:bCleared', '']
  ]);
  workSheet.deleteRow = () => { throw new Error('deleteRow must NEVER be called'); };
  w.context.SpreadsheetApp.openById = id => { assert.strictEqual(id, 'work-sheet-cancel'); return ss; };
  let flushCount = 0;
  w.context.SpreadsheetApp.flush = () => { flushCount++; };
  w.props().TRANSFER_WORK_SHEET_ID = 'work-sheet-cancel';
  w.props().TRANSFER_WORK_TAB_GID = String(workSheet.gid);

  const batchDocsByBatch = {
    bSingle: [
      { name: '.../groupTransfers/reqSingle', fields: { id: { stringValue: 'reqSingle' }, batchId: { stringValue: 'bSingle' }, status: { stringValue: 'cancelled' } } }
    ],
    bMulti: [
      { name: '.../groupTransfers/reqMulti1', fields: { id: { stringValue: 'reqMulti1' }, batchId: { stringValue: 'bMulti' }, status: { stringValue: 'cancelled' } } },
      { name: '.../groupTransfers/reqMulti2', fields: { id: { stringValue: 'reqMulti2' }, batchId: { stringValue: 'bMulti' }, status: { stringValue: 'pending' } } }
    ]
  };
  w.setFirestoreFetch((url, opts) => {
    if (url.includes(':runQuery')) {
      const q = JSON.parse(opts.payload || '{}');
      const bId = q?.structuredQuery?.where?.fieldFilter?.value?.stringValue || '';
      const docs = batchDocsByBatch[bId] || [];
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify(docs.map(d => ({ document: d }))) };
    }
    return { getResponseCode: () => 200, getContentText: () => '{}' };
  });

  const post = payload => JSON.parse(w.context.doPost({ postData: { contents: JSON.stringify(payload) } }).text);

  // 1. Single request cancel -> appends note without overwriting existing note, shades A:J + strikethrough, preserves col L
  const resSingle = post({ action: 'markTransferCancelledInSheet', requestId: 'reqSingle', batchId: 'bSingle', studentName: 'דנה לוי' });
  assert.strictEqual(resSingle.ok, true);
  assert.strictEqual(resSingle.marked, true);
  assert.strictEqual(resSingle.partial, false);
  assert.strictEqual(workSheet.grid[1][8], 'הערה קיימת · בוטל בתוכנה — לא לבצע');
  assert.strictEqual(workSheet.grid[1][11], 'הערה פרטית של אתי', 'Column L must remain untouched');
  assert.ok(workSheet.backgrounds.some(b => b.r === 2 && b.c === 1 && b.nr === 1 && b.nc === 10 && b.color === '#f1f3f4'));
  assert.ok(workSheet.fontLines.some(f => f.r === 2 && f.c === 1 && f.nr === 1 && f.nc === 10 && f.line === 'line-through'));
  assert.ok(flushCount >= 1);

  // 2. Idempotency on single cancel -> second call must NOT duplicate the note
  const resSingleDup = post({ action: 'markTransferCancelledInSheet', requestId: 'reqSingle', batchId: 'bSingle', studentName: 'דנה לוי' });
  assert.strictEqual(resSingleDup.ok, true);
  assert.strictEqual(workSheet.grid[1][8], 'הערה קיימת · בוטל בתוכנה — לא לבצע');

  // 3. Batch with another active student -> note mentions student, NO gray background or strikethrough on row 3
  const bgBeforeMulti = workSheet.backgrounds.length;
  const flBeforeMulti = workSheet.fontLines.length;
  const resMulti = post({ action: 'markTransferCancelledInSheet', requestId: 'reqMulti1', batchId: 'bMulti', studentName: 'נועם כהן' });
  assert.strictEqual(resMulti.ok, true);
  assert.strictEqual(resMulti.marked, true);
  assert.strictEqual(resMulti.partial, true);
  assert.strictEqual(workSheet.grid[2][8], 'בוטל בתוכנה: נועם כהן — לא לבצע עבורו');
  assert.strictEqual(workSheet.grid[2][11], 'לא לגעת', 'Column L must remain untouched');
  assert.strictEqual(workSheet.backgrounds.length, bgBeforeMulti, 'Partial batch cancel must NOT shade the row');
  assert.strictEqual(workSheet.fontLines.length, flBeforeMulti, 'Partial batch cancel must NOT strikethrough the row');

  // 4. Idempotency on partial batch cancel
  post({ action: 'markTransferCancelledInSheet', requestId: 'reqMulti1', batchId: 'bMulti', studentName: 'נועם כהן' });
  assert.strictEqual(workSheet.grid[2][8], 'בוטל בתוכנה: נועם כהן — לא לבצע עבורו');

  // 5. Cleared A:H row with stale K _syncKey -> skipped cleanly without writing or styling
  const resCleared = post({ action: 'markTransferCancelledInSheet', requestId: 'reqCleared', batchId: 'bCleared', studentName: 'ישן' });
  assert.strictEqual(resCleared.ok, true);
  assert.strictEqual(resCleared.skipped, true);
  assert.strictEqual(workSheet.grid[3][8], '', 'Cleared row must not receive a cancellation note');

  // 6. Missing row -> skipped cleanly
  const resMissing = post({ action: 'markTransferCancelledInSheet', requestId: 'reqMissing', batchId: 'bMissing', studentName: 'לא קיים' });
  assert.strictEqual(resMissing.ok, true);
  assert.strictEqual(resMissing.skipped, true);
});

check('writeTransferRowsLocked_ resets A:J background/strikethrough when reusing a cleared cancelled row without touching col L', () => {
  const w = makeWorld();
  const ss = makeGridSpreadsheet('work-sheet-reuse');
  const workSheet = ss.makeGridSheet('בקשות לטיפול', [
    w.context.TRANSFER_WORK_HEADERS,
    ['17.12.2026 09:00', 'מורה א', 'הוספה', '501', 'דנה לוי', '', '', '', '', 'תוכנה של רמי', 'app:bOldCancelled', '']
  ]);
  w.context.SpreadsheetApp.openById = id => { assert.strictEqual(id, 'work-sheet-reuse'); return ss; };
  w.props().TRANSFER_WORK_SHEET_ID = 'work-sheet-reuse';
  w.props().TRANSFER_WORK_TAB_GID = String(workSheet.gid);

  const fsDocs = {
    reqOld: { name: '.../groupTransfers/reqOld', fields: { id: { stringValue: 'reqOld' }, batchId: { stringValue: 'bOldCancelled' }, status: { stringValue: 'cancelled' } } },
    reqNew: {
      name: '.../groupTransfers/reqNew',
      fields: {
        id: { stringValue: 'reqNew' }, batchId: { stringValue: 'bFresh' }, sid: { stringValue: 's9' },
        studentName: { stringValue: 'רועי חדש' }, action: { stringValue: 'add' },
        toGroupNum: { stringValue: '601' }, teacherName: { stringValue: 'מורה ב' },
        createdAt: { timestampValue: '2026-12-17T12:00:00Z' }, status: { stringValue: 'pending' },
        sheetSyncStatus: { stringValue: 'pending' }
      }
    }
  };
  w.setFirestoreFetch((url, opts) => {
    if (url.includes(':runQuery')) {
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify([{ document: fsDocs.reqOld }]) };
    }
    if ((opts.method || '').toLowerCase() === 'get' && url.includes('/groupTransfers/reqNew')) {
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify(fsDocs.reqNew) };
    }
    return { getResponseCode: () => 200, getContentText: () => '{}' };
  });

  const post = payload => JSON.parse(w.context.doPost({ postData: { contents: JSON.stringify(payload) } }).text);

  // 1. Mark row 2 cancelled -> gets #f1f3f4 + line-through on A2:J2
  const cancelRes = post({ action: 'markTransferCancelledInSheet', requestId: 'reqOld', batchId: 'bOldCancelled', studentName: 'דנה לוי' });
  assert.strictEqual(cancelRes.ok, true);
  assert.strictEqual(cancelRes.marked, true);
  assert.strictEqual(workSheet.backgrounds.at(-1).color, '#f1f3f4');
  assert.strictEqual(workSheet.fontLines.at(-1).line, 'line-through');

  // 2. Secretary clears A2:J2 with Delete, leaving stale _syncKey in K2
  for (let c = 0; c < 10; c++) workSheet.grid[1][c] = '';
  assert.strictEqual(workSheet.grid[1][10], 'app:bOldCancelled');

  // 3. New transfer is written via syncTransferToSheet -> reuses row 2 and resets A2:J2 styling
  const syncRes = post({ action: 'syncTransferToSheet', batchId: 'bFresh', requestIds: ['reqNew'] });
  assert.strictEqual(syncRes.ok, true);
  assert.strictEqual(syncRes.written, 1);
  assert.strictEqual(workSheet.grid[1][4], 'רועי חדש');
  assert.strictEqual(workSheet.grid[1][9], 'תוכנה של רמי');
  assert.strictEqual(workSheet.grid[1][10], 'app:bFresh');
  assert.strictEqual(workSheet.grid[1][11], '', 'Column L must remain untouched');

  const lastBg = workSheet.backgrounds.at(-1);
  const lastFl = workSheet.fontLines.at(-1);
  assert.deepStrictEqual(lastBg, { r: 2, c: 1, nr: 1, nc: 10, color: null }, 'A2:J2 background must be reset to null');
  assert.deepStrictEqual(lastFl, { r: 2, c: 1, nr: 1, nc: 10, line: 'none' }, 'A2:J2 fontLine must be reset to none');
  assert.ok(workSheet.backgrounds.every(b => b.c + b.nc - 1 <= 10), 'Styling must never touch columns K or L');
  assert.ok(workSheet.fontLines.every(f => f.c + f.nc - 1 <= 10), 'Font line must never touch columns K or L');
});

console.log(passed.map((name, i) => `PASS ${i + 1}. ${name}`).join('\n'));
console.log(`\nALL ${passed.length} CHECKS PASSED`);
