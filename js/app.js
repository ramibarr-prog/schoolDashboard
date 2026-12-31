/* =====================================================================
   app.js – אתחול, סינון גלובלי, חמשת הפאנלים, ייבוא מבוזר עם רמזור עדכניות,
   מגירת כללי זכאות ומשקלים ומנגנון חריגים.

   הקוד מוגן: כל גישה ל-DOM מתבצעת דרך עזרים שמתעלמים מאלמנט חסר, והאפליקציה
   תופסת בעצמה את מעברי הטאבים, כפתורי ההעלאה והמגירה, כך שאינה תלויה בסקריפט מעטפת.
   המצבת העליונה היא מקור האמת: קובצי המשנה אינם משנים שכבה, כיתת אם או מי חניך פעיל.
   ===================================================================== */

const E = Util.esc;
const $ = id => document.getElementById(id);
const setHtml = (id, html) => { const el = $(id); if (el) el.innerHTML = html; return el; };
const setText = (id, text) => { const el = $(id); if (el) el.textContent = text; };
const setVal = (id, v) => { const el = $(id); if (el) el.value = v; };
const on = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };

const TABS = ['overview', 'bagrut', 'groups', 'groupDesk', 'tracking', 'bagrutPrep', 'sadin', 'profile', 'settings', 'aiPrivacy', 'accommodations', 'transfers', 'homerooms', 'docShare'];
const SCREEN_FILTER_KEYS = ['bagrut', 'groups', 'groupDesk', 'tracking', 'bagrutPrep', 'sheet', 'weakness', 'settings', 'aiPrivacy', 'accommodations'];
/* לשוניות שתוכנן תלוי בסינון הגלובלי ובהערכות הזכאות */
const FILTERED_TABS = ['overview', 'bagrut', 'groups', 'groupDesk', 'tracking', 'bagrutPrep', 'sadin', 'profile', 'accommodations'];
const BAGRUT_CORE = [['hebrew', 'עברית'], ['history', 'היסטוריה'], ['civics', 'אזרחות'], ['tanach', 'תנ"ך'], ['literature', 'ספרות'], ['english', 'אנגלית'], ['math', 'מתמטיקה']];

/* סוג קובץ בממשק ← מפתח אחסון */
const DATASETS = {
  bagrutData: { type: 'bagrut', panel: 'bagrut', title: 'ציוני בגרות ושאלונים' },
  groupsData: { type: 'groups', panel: 'groups', title: 'קבוצות ושיבוצים' },
  sadinData: { type: 'sadin', panel: 'sadin', title: 'ציונים שוטפים' }
};
const PANEL_KEY = { bagrut: 'bagrutData', groups: 'groupsData', sadin: 'sadinData', roster: 'masterRoster' };
const BATCH_TYPES = { roster: 'מצבת תלמידים', groups: 'קבוצות לימוד', grades: 'ציונים שוטפים', bagrut: 'בגרות' };
const BATCH_KEYS = { roster: 'masterRoster', groups: 'groupsData', grades: 'sadinData', bagrut: 'bagrutData' };
const WA_URL_MAX = 2000;
const MAIL_URL_MAX = 1900;

const App = {
  state: {
    tab: 'overview',
    lastNonDeskTab: 'overview',
    filters: { grade: 'all', cls: 'all', track: 'all', q: '' },
    sim: { ignoreInternals: false, useCurrent: false, fullMode: true },
    bagrut: { chip: 'all', sort: 'tier', dir: -1, drill: 'all', mxSort: 'class', mxDir: 1, targetSort: 'subject', targetDir: 1, onlyPending: false, readinessClass: '', readinessFilter: 'all', sim100: false, workSort: { key: null, dir: 'asc' } },
    /* היקף השכבות בלשונית הבגרות כשסינון השכבה הגלובלי הוא "הכל": '12' (ברירת מחדל) / '11' / '10' / 'all' */
    bagrutScope: '12',
    bagrutScopeSet: false,
    groups: { subject: 'all', teacher: 'all', subjectKey: 'all', strip: 'all', groupId: '', missingSelected: false, rosterSort: 'room', anomSort: '', anomDir: 1 },
    groupDesk: { subject: 'all', teacher: 'all', sort: 'alpha', trayOpen: true, items: [], nextZ: 10, hlTz: null, hlClass: null, loaded: false, indicatorMode: 'traffic', showTraffic: true, trafficFilter: [], gradeFilter: [], activeBrush: null, brushMarks: {}, brushLabels: null, tempGroups: {}, moves: {}, activeBoardId: null, missingStudentsCount: 0, inlineForm: null, legendOpen: false },
    /* בקרת קבוצות: 'anomalies' (מוקד חריגי שיבוץ, ברירת מחדל) / 'explorer' (סייר קבוצות ובדיקת תפוסה) */
    groupsViewMode: 'anomalies',
    /* קטגוריית חריגים במוקד: 'all' / 'missing' / 'duplicate' / 'suspect', וסינון מקצוע (תווית מקצוע או 'all') */
    anomalyCategoryFilter: 'all',
    anomalyExport: { cat: 'duplicate', excluded: [], open: false, busy: false, result: null, error: '' },
    anomalySubject: 'all',
    accommodations: { query: '', selectedTz: '', active: -1, open: false },
    accomReport: { mode: 'search', subject: '', scope: 'all', hideEmpty: true },
    tracking: { viewMode: 'grade', mode: 'current', prepSubject: '', prepLevel: 'all', prepGroupId: 'all', prepShowCurrent: true, prepCurrentExpanded: false, prepFilter: 'all', prepFilters: [], currentExpanded: [], showSparseCurrent: false, hiddenCols: [], colWidths: {}, status: 'all', statusFilters: [], tag: '', query: '', sort: 'class', sortDir: 'asc', sheet: true, sheetMode: 'combined', bagrutLens: 'core', bagrutLevel: 'all', bagrutMajor: 'all', bagrutExpanded: [], columnOrder: [], focusSubject: '', origin: null, weaknessState: null },
    /* חריגות כפילות במקצועות שגרתיים (חינוך / מגדר / מפגש בוקר) מוסתרות כברירת מחדל */
    showRoutineDuplicates: false,
    /* מיון סדין הציונים השוטפים: class_name = כיתה ואז שם (ברירת מחדל) */
    sadinSort: { key: 'class_name', dir: 'asc' },
    /* רוחבי עמודות שהמשתמש גרר בסדין (לפי מפתח עמודה: name / homeroom / avg / negatives / subj:... / evt:...) */
    sadinColWidths: {},
    sadin: { subject: 'all', teacher: 'all', view: 'sheet', mode: 'early', strip: 'all', alertBy: 'teacher', initials: false, weakLens: 'students', careLens: 'breadth-failures', weakClassKey: '', weakSubjectKey: '', weakGroupKey: null, weakSubjectKind: 'all', weakStudentFilter: 'all', weakStudentTz: null, weakDisconnectedOpen: false, weakInfoOpen: false, weakShowAll: false },
    profileTz: null,
    profile: { sectionsTz: null, openSections: {}, sadinTab: 'events', activeTab: 'current', bagrutMode: 'bySubject', searchQuery: '', searchClass: 'all' },
    selectedSearchTz: null,
    /* חניך שחלונית "מפת שיבוצים" הצפה פתוחה עבורו במסך שיבוצים לתיקון (null = סגורה) */
    studentMapTz: null,
    settingsView: 'overrides',
    diagnosticsOpen: false,
    calibOpen: false,
    ovMode: 'organize',
    hrOpenClass: null,
    hrBankFilter: 'staging',
    hrBankSearch: '',
    hrBankSort: { col: 'name', dir: 1 },
    hrBankShowAll: false,
    hrPopSearch: ''
  },
  evals: new Map(),
  lastFiles: {},
  dirty: new Set(TABS),
  alertOut: [],
  formCtx: null,
  rosterReport: null,
  busy: false,
  _timer: null,
  _cloudWriteReady: false,

  canEdit() {
    const cloud = this.cloudService();
    return !!(this._cloudWriteReady && !cloud._wiping && cloud.configured() &&
      !['locked', 'auth', 'fatal', 'offline'].includes(cloud.status.kind) &&
      this._cloudAccessSettingsRevision === cloud._settingsRevision);
  },

  requireEdit() {
    if (this.canEdit()) return true;
    this.renderCloudAccess();
    const kind = this.cloudService().status.kind;
    if (kind === 'offline') this.toast('מצב צפייה בלבד — אין חיבור לענן', 'warn');
    else if (kind === 'fatal') this.openCloudFatal();
    else if (kind === 'conflict') this.openCloudConflict();
    else this.openCloudAccess();
    return false;
  },

  renderCloudAccess() {
    const cloud = this.cloudService(), identity = cloud.identity();
    const startupOffline = !cloud._ready && (cloud._offline || navigator.onLine === false);
    const title = $('cloudAccessTitle');
    if (title) title.textContent = startupOffline ? 'אין חיבור לענן' : 'כניסה ללוח הבקרה הפדגוגי';
    const overlay = $('signInOverlay');
    if (overlay) overlay.classList.toggle('startup-offline', startupOffline);
    const status = $('headerCloudStatus');
    if (status) {
      const kind = cloud.status.kind, pending = cloud.hasUnpublished();
      const time = cloud.status.updatedAt ? new Date(cloud.status.updatedAt).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', hour12: false }) : '';
      const labels = {
        locked: 'נדרשת כניסה לענן',
        auth: 'נדרשת התחברות מחדש — השינויים ממתינים',
        fatal: 'השמירה נכשלה — נדרשת פעולה',
        conflict: 'נדרשת החלטה — משתמשת אחרת עדכנה את הנתונים',
        offline: pending ? 'אין חיבור — השינויים ממתינים' : 'אין חיבור',
        error: 'שגיאת שמירה — נסה שוב',
        pending: 'שומר...', saving: 'שומר...',
        idle: time ? `נשמר בענן · ${time}` : 'נשמר בענן'
      };
      status.textContent = labels[kind] || labels.locked;
      status.dataset.kind = kind;
      status.disabled = !['locked', 'auth', 'fatal', 'conflict', 'offline', 'error'].includes(kind);
      const seconds = cloud.status.retryAt ? Math.max(0, Math.ceil((cloud.status.retryAt - Date.now()) / 1000)) : 0;
      status.title = kind === 'error' ? [cloud.status.error, seconds ? `ניסיון נוסף בעוד ${seconds} שניות` : ''].filter(Boolean).join(' · ') : '';
    }
    const banner = $('cloudReadOnly');
    if (banner) {
      banner.hidden = !['offline', 'auth', 'fatal'].includes(cloud.status.kind);
      banner.textContent = cloud.status.kind === 'offline' ? 'מצב צפייה בלבד — אין חיבור לענן' :
        cloud.status.kind === 'auth' ? 'מצב צפייה בלבד — נדרשת התחברות מחדש' : 'מצב צפייה בלבד — נדרשת פעולה לשמירה';
    }
    const message = $('cloudAccessMessage');
    if (message) message.textContent = startupOffline ? 'בדקו את החיבור ונסו שוב.' : !identity ? (cloud.status.error || 'יש להתחבר עם Google כדי לערוך ולסנכרן.') :
      cloud.status.kind === 'conflict' ? 'יש לפתור את ההתנגשות בהגדרות הענן לפני עריכה.' :
      !cloud.url() ? 'שירות Firebase אינו זמין. יש לבדוק את החיבור.' :
      cloud.status.kind === 'error' ? (cloud.status.error || cloud.status.text) :
      cloud.status.kind === 'fatal' ? (cloud.status.error || cloud.status.text) :
      cloud.status.kind === 'offline' ? 'אין חיבור לענן. אפשר לנסות שוב כשהחיבור יחזור.' :
      cloud.status.kind === 'saving' ? 'מסנכרן את הנתונים...' : '';
    const account = $('cloudAccessAccount');
    if (account) {
      account.hidden = !identity;
      account.innerHTML = identity ? `מחובר עם <bdi dir="ltr">${E(identity.email)}</bdi>` : '';
    }
    const retry = $('cloudAccessRetry');
    if (retry) retry.hidden = false;
    const settings = $('cloudAccessSettings');
    if (settings) settings.hidden = !cloud.isAdmin();
    const button = $('cloudAccessGoogle'), dialog = $('cloudAccessDialog');
    if (button && dialog && !dialog.hidden) {
      const area = button.closest('.google-button-area');
      if (area) area.hidden = !!identity;
      button.innerHTML = '';
      if (!identity) cloud.renderGoogleButton(button);
    }
    this.renderMashovReminder();
  },

  openCloudAccess() {
    const dialog = $('cloudAccessDialog');
    if (dialog) {
      dialog.hidden = false;
      this.renderCloudAccess();
      $('signInOverlay').focus();
    }
  },
  openCloudConflict() {
    const dialog = $('cloudConflict');
    if (dialog) { dialog.hidden = false; dialog.querySelector('[role="dialog"]').focus(); }
  },
  openCloudFatal() {
    const dialog = $('cloudFatal');
    if (dialog) {
      $('cloudFatalDetails').textContent = this.cloudService().status.error || 'יש לבדוק את הגדרות הענן.';
      dialog.hidden = false;
      dialog.querySelector('[role="dialog"]').focus();
    }
  },

  completeCloudAccess(result) {
    const cloud = this.cloudService();
    if (!result || result === 'kept-local' || !cloud.configured() ||
      !cloud._ready || ['auth', 'fatal', 'offline', 'conflict', 'error'].includes(cloud.status.kind)) return false;
    this._cloudWriteReady = true;
    this._cloudAccessSettingsRevision = cloud._settingsRevision;
    const dialog = $('cloudAccessDialog');
    if (dialog) dialog.hidden = true;
    this.renderSync();
    this.renderCloudAccess();
    return true;
  },

  async syncCloudAccess({ push = false } = {}) {
    const cloud = this.cloudService();
    this.renderCloudAccess();
    if (!cloud.identity() || !cloud.url()) { this.openCloudAccess(); return; }
    if (cloud.status.kind === 'conflict') {
      this.openCloudConflict();
      return 'kept-local';
    }
    const dirty = cloud.hasUnpublished();
    let result = await this.cloudRefresh(() => dirty ? cloud.pushCloudState() : cloud.pullCloudState(),
      { cloudAccess: true, action: dirty ? 'sync' : 'pull' });
    if (result && result !== 'kept-local' && push && !dirty) {
      result = await this.cloudRefresh(() => cloud.pushCloudState(), { cloudAccess: true, action: 'sync' });
    }
    if (!result || result === 'kept-local') {
      if (result === 'kept-local') this.openCloudConflict();
      else if (!this._cloudWriteReady || ['auth', 'locked'].includes(cloud.status.kind)) this.openCloudAccess();
    }
    this.renderCloudAccess();
    return result;
  },

  /* ------------------------------------------------------------------
     אתחול
     ------------------------------------------------------------------ */
  /** מסך הפתיחה: מוצג לפחות SPLASH_MIN_MS ונסגר רק אחרי סיום האתחול והרינדור הראשוני של "היום"; SPLASH_MAX_MS הוא חסם בטיחות קשיח (למשל כשהענן/הרשת איטיים) */
  SPLASH_MIN_MS: 2350,
  SPLASH_MAX_MS: 8000,
  startSplash() {
    const t0 = window.__splashT0 || Date.now();
    this._splashT0 = t0;
    clearTimeout(this._splashFailsafe);
    this._splashFailsafe = setTimeout(() => this.hideSplash(), Math.max(0, this.SPLASH_MAX_MS - (Date.now() - t0)));
  },
  finishSplash() {
    clearTimeout(this._splashMin);
    let done = false;
    const schedule = () => {
      if (done) return;
      done = true;
      this._splashMin = setTimeout(() => this.hideSplash(), Math.max(0, this.SPLASH_MIN_MS - (Date.now() - (this._splashT0 || Date.now()))));
    };
    /* ממתינים לציור הראשון של הפאנל שעבר רינדור; אם הלשונית מוסתרת ואין פריים, מגבה טיימר קצר */
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(schedule));
    setTimeout(schedule, 250);
  },
  hideSplash() {
    clearTimeout(this._splashFailsafe); clearTimeout(this._splashMin);
    const s = $('appSplash');
    if (!s || s.classList.contains('splash-hidden')) return;
    s.classList.add('splash-hidden');
    setTimeout(() => s.remove(), 700);
  },

  async init() {
    this.startSplash();
    try { await this.initCore(); } finally { this.finishSplash(); }
  },

  async initCore() {
    if (typeof HomeroomMobile !== 'undefined' && HomeroomMobile.mobile()) {
      HomeroomMobileView.init();
      return;
    }
    if (typeof GroupTransfers !== 'undefined' && GroupTransfers.mobile()) {
      TransferView.initMobile();
      return;
    }
    try { await Config.ready; } catch (e) { console.warn('config storage', e); }
    if (typeof Accommodations !== 'undefined') Accommodations.restore(this.cloudService());
    this.renderSync();
    window.addEventListener('sd:cloud-status', () => {
      const cloud = this.cloudService();
      if (typeof Accommodations !== 'undefined' && typeof cloud.fetchAccommodations === 'function') {
        if (this._accommodationsRevision !== cloud._settingsRevision) {
          this._accommodationsRevision = cloud._settingsRevision;
          Accommodations.clear();
          if (Accommodations.restore(cloud)) Accommodations.notify();
        }
      }
      if (['idle', 'pending'].includes(this.cloudService().status.kind)) this.completeCloudAccess('current');
      this.renderSync(); this.renderCloudAccess();
    });
    window.addEventListener('sd:accommodations', () => {
      this.dirty.add('accommodations'); this.dirty.add('profile');
      if (this.state.tab === 'accommodations' || this.state.tab === 'profile') this.renderTab(this.state.tab);
    });
    window.addEventListener('sd:vault30', () => {
      ['overview', 'bagrut', 'profile', 'tracking', 'bagrutPrep'].forEach(t => this.dirty.add(t));
      if (['overview', 'bagrut', 'profile', 'tracking', 'bagrutPrep'].includes(this.state.tab)) {
        this.renderTab(this.state.tab);
      }
    });
    window.addEventListener('sd:vault30-sheet', () => {
      if (typeof Vault30 !== 'undefined') Vault30.restore(this.cloudService());
      ['overview', 'bagrut', 'profile', 'tracking', 'bagrutPrep'].forEach(t => this.dirty.add(t));
      if (['overview', 'bagrut', 'profile', 'tracking', 'bagrutPrep'].includes(this.state.tab)) {
        this.renderTab(this.state.tab);
      }
    });
    window.addEventListener('sd:tracking', () => {
      this.dirty.add('groupDesk');
      if (this.state.tab === 'groupDesk' && this.state.groupDesk && this.state.groupDesk.indicatorMode !== 'grades') this.renderTab('groupDesk');
    });
    window.addEventListener('sd:accommodations-sheet', () => {
      if (typeof Accommodations !== 'undefined') Accommodations.settingsChanged(this.cloudService());
    });
    window.addEventListener('sd:sheets-warning', event => this.toast(event.detail.message, 'warn'));
    window.addEventListener('sd:cloud-rebased', () => {
      if (this._batchRunning) return;
      TrackingView.preserve($('mainContent'), () => this.afterDataChange());
    });
    window.addEventListener('sd:cloud-work', () => {
      this.dirty.add('bagrut');
      if (this.state.tab === 'bagrut') this.renderTab('bagrut');
    });
    window.addEventListener('sd:cloud-auth', async () => {
      this.renderSync();
      this.renderCloudAuth();
      await this.syncCloudAccess();
    });
    window.addEventListener('sd:cloud-signedout', () => {
      this._cloudWriteReady = false;
      if (typeof Accommodations !== 'undefined') Accommodations.clear();
      if (typeof Vault30 !== 'undefined') Vault30.clear();
      GroupsView.anomalyRetry.call(this);
      this.renderCloudAuth(); this.renderCloudAccess();
      this.renderHomeroomsBadge();
      this.renderTransfersBadge();
    });
    window.addEventListener('sd:homeroom-audit', () => {
      this.renderHomeroomsBadge();
      if (this.state.tab === 'homerooms' && typeof HomeroomAuditView !== 'undefined') HomeroomAuditView.render(this);
    });
    window.addEventListener('sd:group-transfers', () => {
      this.renderTransfersBadge();
    });
    window.addEventListener('sd:roster-changed', () => {
      this.renderHomeroomsBadge();
      this.renderTransfersBadge();
    });
    window.addEventListener('sd:transfer-auth', () => {
      GroupsView.anomalyRetry.call(this);
    });
    window.addEventListener('sd:cloud-settings', () => {
      this._cloudWriteReady = false;
      this.syncCloudAccess().catch(error => console.error('cloud settings', error));
    });
    window.addEventListener('sd:cloud-admin', () => {
      RulesView.renderCloudTeam.call(this);
      this.renderSettingsNav();
      this.renderCloudAccess();
    });
    window.addEventListener('sd:google-ready', () => { this.renderCloudAuth(); this.renderCloudAccess(); });
    window.addEventListener('sd:cloud-auto-error', e => {
      const message = `נשמר מקומית בלבד — ${(e.detail && e.detail.error) || 'הסנכרון לענן נכשל'}`, now = Date.now();
      if (this._autoErrorToast && this._autoErrorToast.message === message && now - this._autoErrorToast.at < 60000) return;
      this._autoErrorToast = { message, at: now };
      this.toast(message, 'warn');
    });
    window.addEventListener('sd:cloud-conflict', () => {
      this.renderCloudAccess();
      this.openCloudConflict();
    });
    window.addEventListener('online', () => {
      if (!this.cloudService()._ready) this.syncCloudAccess().catch(error => console.error('cloud reconnect', error));
    });
    Store.refresh();
    SignalEngine.invalidate();
    this.bindEvents();
    this.syncFilters();
    this.showTab(this.state.tab);
    if (typeof ImportView !== 'undefined') ImportView.init(this);
    await this.syncCloudAccess();
    if ((Config.rules().version || 0) < RULES_VERSION) {
      this.toast('קטלוג השאלונים והמגמות עודכן לקודי משוב של בית הספר. כדי לקבל אותו: הגדרות ואיכות נתונים ← חוקי בגרות ← שחזור ברירות מחדל.', 'info');
    }
  },

  icons() { try { if (window.lucide) window.lucide.createIcons(); } catch (e) { /* noop */ } },

  toast(msg, kind = 'info') {
    const root = $('toast-root');
    if (!root) { console.log(msg); return; }
    const colors = { info: 'bg-slate-800', ok: 'bg-emerald-600', warn: 'bg-amber-600', error: 'bg-red-600' };
    const el = document.createElement('div');
    el.className = `${colors[kind] || colors.info} text-white text-sm px-4 py-2 rounded-lg shadow-lg max-w-sm`;
    el.textContent = msg;
    root.appendChild(el);
    setTimeout(() => el.remove(), kind === 'error' || kind === 'warn' ? 9000 : 4500);
  },

  openModal(html, wide = false) {
    let root = $('modal-root');
    if (!root) { root = document.createElement('div'); root.id = 'modal-root'; document.body.appendChild(root); }
    root.innerHTML = `
      <div class="fixed inset-0 bg-slate-900/60 z-50 flex items-start justify-center overflow-auto p-4" data-act="modalBackdrop">
        <div class="card w-full ${wide ? 'max-w-5xl' : 'max-w-xl'} mt-8 p-5" role="dialog" aria-modal="true">${html}</div>
      </div>`;
    this.icons();
  },
  closeModal() {
    setHtml('modal-root', '');
    this.formCtx = null;
  },

  /** חלון טופס כללי: fields = [{ key, label, type, value, options, placeholder }] */
  formModal(title, fields, onSubmit, submitLabel = 'שמירה') {
    this.formCtx = { onSubmit };
    const input = f => f.type === 'select'
      ? `<select class="inp" data-f="${f.key}">${f.options.map(o => `<option value="${E(o.value)}" ${o.value === f.value ? 'selected' : ''}>${E(o.label)}</option>`).join('')}</select>`
      : `<input class="inp" data-f="${f.key}" type="${f.type || 'text'}" value="${E(f.value ?? '')}" placeholder="${E(f.placeholder || '')}">`;
    this.openModal(`
      <h3 class="text-lg font-semibold mb-3">${E(title)}</h3>
      <div class="grid gap-3">${fields.map(f => `<label class="flex flex-col gap-1 text-sm">${E(f.label)}${input(f)}</label>`).join('')}</div>
      <div id="formErr" class="text-sm text-red-600 mt-2" role="alert"></div>
      <div class="flex gap-2 mt-4"><button type="button" class="btn btn-primary" data-act="formSubmit">${E(submitLabel)}</button><button type="button" class="btn btn-ghost" data-act="closeModal">ביטול</button></div>`);
    const first = document.querySelector('#modal-root [data-f]');
    if (first) first.focus();
  },

  /** הודעה ארוכה מדי לקישור wa.me / mailto: ההודעה מועתקת ללוח, והאפליקציה נפתחת ריקה להדבקה */
  async sendViaClipboard(text, open) {
    const copied = await this.copyText(text);
    this.toast(copied ? 'ההודעה ארוכה מדי לקישור ישיר – הועתקה ללוח. יש להדביק אותה בחלון שנפתח.' : 'ההודעה ארוכה מדי לקישור ישיר וההעתקה ללוח נכשלה – יש להעתיק ידנית מהכרטיס.', copied ? 'info' : 'warn');
    if (copied) open();
  },

  async copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; }
    catch (e) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return ok;
      } catch (err) { return false; }
    }
  },

  /* ------------------------------------------------------------------
     חישוב, מטמון ורינדור
     ------------------------------------------------------------------ */
  getEval(tz) {
    const opts = { ...this.state.sim, fullMode: true };
    const key = JSON.stringify([Store.version, Config.rev, opts, BagrutEngine.decoratorVersion]);
    if (this._evalsKey !== key) { this._evalsKey = key; this.evals.clear(); }
    let e = this.evals.get(tz);
    if (!e) {
      e = BagrutEngine.evaluate(tz, opts);
      this.evals.set(tz, e);
    }
    return e;
  },

  invalidateAll() {
    SignalEngine.invalidate();
    this.evals.clear();
    TABS.forEach(t => this.dirty.add(t));
    this.renderChrome();
    this.renderTab(this.state.tab);
    const drawer = $('rulesDrawer');
    if (this.state.tab !== 'settings' && drawer && !drawer.classList.contains('hidden')) this.renderRulesDrawer();
  },

  schedule(fn) { clearTimeout(this._timer); this._timer = setTimeout(fn, 0); },

  schedulePostImportSync(importedKeys) {
    const keys = Array.isArray(importedKeys) ? importedKeys : [];
    if (!keys.some(k => k === 'masterRoster' || k === 'groupsData')) return;
    if (typeof clearTimeout === 'function') clearTimeout(this._postImportSyncTimer);
    this._postImportSyncTimer = setTimeout(() => {
      this._postImportSyncTimer = null;
      const cloud = this.cloudService();
      if (!cloud || !cloud.configured() || !cloud.identity() || cloud._suppress || cloud._wiping) return;
      const studentCount = typeof Store !== 'undefined' && Store.trainees ? Store.trainees.size : 0;
      if (studentCount <= 0) return;

      // 1. Quiet DocShare roster sync (with Anti-Wipe & fingerprint guards)
      if (typeof DocShareAdmin !== 'undefined' && typeof DocShareAdmin.runAutoSync === 'function') {
        DocShareAdmin.runAutoSync(cloud).catch(err => console.warn('DocShare post-import sync', err));
      }

      // 2. Quiet Accommodations Portal sync (with strict overwrite guard)
      const accomGuard = typeof DocShareCore !== 'undefined' && typeof DocShareCore.evaluateAccommodationsAutoSync === 'function'
        ? DocShareCore.evaluateAccommodationsAutoSync({
          authorized: true,
          isReset: false,
          studentCount,
          accommodationsState: typeof Accommodations !== 'undefined' ? Accommodations.state : null
        })
        : { shouldSync: false };
      if (accomGuard.shouldSync && typeof cloud.refreshAccommodationsPortal === 'function') {
        cloud.refreshAccommodationsPortal({ explicit: false }).catch(err =>
          console.warn('Accommodations portal post-import sync', err)
        );
      }
    }, 1200);
  },

  afterDataChange() {
    Store.refresh();
    if (typeof Vault30 !== 'undefined') {
      if (Vault30.state && Vault30.state.configured) Vault30.reindex();
      else Vault30.restore(this.cloudService());
    }
    this.syncFilters();
    this.alertOut = [];
    this.invalidateAll();
  },

  renderTab(tab) {
    if (!this.dirty.has(tab)) return;
    this.dirty.delete(tab);
    const fn = {
      overview: this.renderOverviewPanel, bagrut: this.renderBagrutPanel, groups: this.renderGroupsPanel, groupDesk: this.renderGroupDeskPanel, sadin: this.renderSadinPanel,
      profile: this.renderTrainee360Panel, settings: this.renderSettingsPanel, aiPrivacy: this.renderAiPrivacyPanel,
      accommodations: this.renderAccommodations, tracking() { TrackingView.render(this); }, bagrutPrep() { TrackingView.render(this); },
      transfers() { TransferView.renderDesktop(); },
      homerooms() { if (typeof HomeroomAuditView !== 'undefined') HomeroomAuditView.render(this); },
      docShare() { if (typeof DocShareAdmin !== 'undefined' && typeof DocShareAdmin.renderPanel === 'function') DocShareAdmin.renderPanel(this.cloudService()); }
    }[tab];
    try { fn.call(this); } catch (e) { console.error(e); this.toast(`שגיאה בהצגת הפאנל: ${e.message}`, 'error'); }
    this.icons();
    this.fitTables();
  },

  /**
   * טבלאות גדולות (בגרות, סדין, פירוט) ממלאות את גובה האזור הראשי עד שולי המסך, במקום תקרה קבועה שמשאירה מקום ריק למטה.
   * נמדד לפי מיקום הטבלה בפועל, כך שהוא מתעדכן כשסרגל הסינון נהיה גבוה יותר (שורה נוספת) או כשנוספים רכיבים מעליה.
   */
  fitTables() {
    if (this._fitFrame != null) return;
    this._fitFrame = window.requestAnimationFrame(() => {
      this._fitFrame = null;
      const main = $('mainContent');
      if (!main || window.innerWidth < 1024) return;
      const mr = main.getBoundingClientRect(), pad = parseFloat(getComputedStyle(main).paddingBottom) || 16;
      const sadin = $('sadin-table');
      if (sadin && !sadin.classList.contains('sticky-scroll')) sadin.style.maxHeight = '';
      document.querySelectorAll('#bagrut-table, #sadin-table.sticky-scroll, #sadin-table .sticky-scroll').forEach(el => {
        if (el.offsetParent === null) return;
        el.style.maxHeight = 'none';
        const top = el.getBoundingClientRect().top - mr.top + main.scrollTop;
        el.style.maxHeight = `${Math.max(240, Math.floor(main.clientHeight - top - pad - 4))}px`;
      });
    });
  },

  showTab(name, opts) {
    if (!TABS.includes(name)) return;
    const tabOpts = opts && typeof opts === 'object' && !opts.target ? opts : {};
    /* שולחן קבוצות: כניסה/יציאה קולנועית ומסך מלא נשלטות ע"י בקר הסטודיו (פנימי: tabOpts.internal עוקף את היירוט) */
    if (typeof GroupDeskView !== 'undefined' && GroupDeskView.Studio &&
        GroupDeskView.Studio.interceptShowTab.call(this, name, tabOpts)) return;
    if (name !== 'tracking' && name !== 'profile' && this.state.tracking.origin) TrackingView.clearOrigin(this);
    if (name !== 'sadin' || this.state.sadin.mode !== 'full') SadinView.closeColumnFilter.call(this);
    if (name !== 'sadin' || this.state.sadin.mode === 'full') {
      this.state.sadin.weakInfoOpen = false;
      this.state.sadin.weakDisconnectedOpen = false;
    }
    /* חלונית "מפת שיבוצים" שייכת למסך השיבוצים בלבד */
    if (name !== 'groups' && this.state.studentMapTz) GroupsView.closeStudentMap.call(this, false);
    /* יציאה מהכרטיס בדרך אחרת מהחזרה (למשל מהתפריט הצדדי) מבטלת את הקשר המקור */
    if (name !== 'profile' && this.state.navOrigin) { this.state.navOrigin = null; this._histPushed = false; this.dirty.add('profile'); }
    const changed = this.state.tab !== name;
    if (name === 'groupDesk' && this.state.tab && this.state.tab !== 'groupDesk') {
      this.state.lastNonDeskTab = this.state.tab;
    }
    const isTrackingTab = name === 'tracking' || name === 'bagrutPrep';
    const prevTab = this.state.tab;
    if (isTrackingTab && prevTab && prevTab !== 'tracking' && prevTab !== 'bagrutPrep' && prevTab !== 'profile') {
      this._trackingReturnTab = prevTab;
    }
    if (name === 'tracking') {
      const st = this.state.tracking;
      st.viewMode = 'grade';
      st.mode = 'current';
      st.bagrutExpanded = [];
      if (st.sort === 'prepCurrent' || st.sort === 'prepGroup' || String(st.sort || '').startsWith('prepEvt:')) {
        st.sort = 'class'; st.sortDir = 'asc';
      }
    } else if (name === 'bagrutPrep') {
      const st = this.state.tracking;
      st.viewMode = 'subjectPrep';
      st.mode = 'prep';
      st.bagrutExpanded = [];
      if (st.prepShowCurrent === undefined) st.prepShowCurrent = true;
      if (!st.sort || st.sort === 'class' || st.sort === 'avg' || String(st.sort).startsWith('subj:') || String(st.sort).startsWith('currEvt:')) {
        st.sort = 'prepCurrent'; st.sortDir = 'asc';
      }
    }
    this.state.tab = name;
    const activePanelName = name === 'bagrutPrep' ? 'tracking' : name;
    const controls = $('localControls'), panel = $(`panel-${activePanelName}`);
    if (controls && panel) {
      const backBar = name === 'sadin' && this.state.sadin.mode === 'full' ? $('sadin-mode') : null;
      panel.insertBefore(controls, backBar && backBar.parentElement === panel ? backBar.nextSibling : panel.firstChild);
      controls.classList.toggle('hidden', !['groups', 'bagrut', 'sadin'].includes(name));
    }
    const wasTrackingTab = prevTab === 'tracking' || prevTab === 'bagrutPrep';
    document.body.classList.toggle('sadin-active', name === 'sadin');
    if (typeof TrackingView !== 'undefined' && typeof TrackingView.syncWorkspaceMode === 'function') {
      TrackingView.syncWorkspaceMode(this, isTrackingTab, { autoFullscreen: isTrackingTab && !wasTrackingTab });
    } else if (document.getElementById('sidebar') || document.getElementById('appShell')) {
      document.body.classList.toggle('tracking-workspace', isTrackingTab);
    }
    if (!isTrackingTab && document.fullscreenElement && typeof document.exitFullscreen === 'function') {
      Promise.resolve(document.exitFullscreen()).catch(() => {});
    }
    const toggle = (selector, on) => document.querySelectorAll(selector).forEach(el => el.classList.toggle('hidden', !on));
    toggle('[data-groups-only]', name === 'groups');
    toggle('[data-sadin-only]', name === 'sadin');
    toggle('[data-bagrut-only]', name === 'bagrut');
    toggle('[data-profile-only]', name === 'profile');
    toggle('[data-profile-exclude]', name !== 'profile');
    document.querySelectorAll('[data-hide-overview]').forEach(el => el.classList.toggle('hidden', !['groups', 'bagrut', 'sadin'].includes(name)));
    [['groupActions', 'groups'], ['sadinActions', 'sadin'], ['bagrutActions', 'bagrut']].forEach(([id, tab]) => {
      const el = $(id);
      if (el) el.classList.toggle('flex', name === tab);
    });
    this.syncGroupLayout();
    if (changed && $('mainContent')) $('mainContent').scrollTop = 0;
    document.body.classList.remove('nav-open');
    this.hideSuggestions();
    this.renderSearchChrome();
    if ($('navScrim')) $('navScrim').classList.add('hidden');
    document.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-selected', String(
      b.dataset.tab === name && (!b.dataset.sadinMode || b.dataset.sadinMode === this.state.sadin.mode)
    )));
    TABS.forEach(t => { const p = $(`panel-${t}`); if (p) p.hidden = t !== activePanelName && t !== tabOpts.keep; });
    const trackingPanel = $('panel-tracking');
    if (trackingPanel) trackingPanel.setAttribute('aria-labelledby', name === 'bagrutPrep' ? 'tab-bagrutPrep' : 'tab-tracking');
    const sadinPanel = $('panel-sadin');
    if (sadinPanel) sadinPanel.setAttribute('aria-labelledby', this.state.sadin.mode === 'full' ? 'tab-sadin' : 'tab-weakness');
    this.syncFilters();
    this.renderChrome();
    this.renderTab(name);
    if (typeof AiAssistantView !== 'undefined') AiAssistantView.choices();
    this.fitTables();
    if (name === 'overview' && changed) this.animateOverviewBars();
  },

  syncGroupLayout() {
    document.body.classList.toggle('group-explorer', this.state.tab === 'groups' && this.state.groupsViewMode === 'explorer' && Store.hasData() && Store.loaded.groups);
  },

  /* ------------------------------------------------------------------
     סינון גלובלי
     ------------------------------------------------------------------ */
  trackOf(t) { return Config.trackFor(t.tz, t.track, t.classKey); },

  sortTrainees(list) {
    return list.sort((a, b) => Util.ord(a.gradeKey) - Util.ord(b.gradeKey) || natural(a.classKey, b.classKey) || a.name.localeCompare(b.name, 'he'));
  },

  passesFilters(t, ignoreClass = false) {
    const f = this.state.filters;
    if (f.grade !== 'all' && t.gradeKey !== f.grade) return false;
    if (!ignoreClass && f.cls !== 'all' && t.classKey !== f.cls) return false;
    return ['groups', 'bagrut', 'sadin'].includes(this.state.tab) || f.track === 'all' || this.trackOf(t) === f.track;
  },

  /** חיפוש חניך גלובלי הוסר; מחרוזת החיפוש והנעילה תמיד מאופסות ואינן מסננות אף תצוגה */
  searchQuery() { return ''; },
  LIVE_SEARCH_TABS: ['bagrut', 'sadin'],

  lockedTrainee() { return null; },

  /** התאמת חניך לטקסט: השם והשאילתה מנורמלים (גרשיים וגרשיים כפולים), בלי תלות בסדר שם פרטי/משפחה; ת.ז לפי ספרות */
  matchTrainee(t, query, normalized = false) {
    const q = normalized ? query : Util.norm(query).toLocaleLowerCase();
    if (!q) return true;
    const digits = q.replace(/\D/g, '');
    if (digits.length >= 3 && t.tz.includes(digits)) return true;
    const name = t.nameKey !== undefined ? t.nameKey : Util.norm(t.name).toLocaleLowerCase();
    return q.split(' ').every(token => name.includes(token));
  },

  filtered(includeSearch = true, ignoreClass = false) {
    return Store.sortedTrainees().filter(t => this.passesFilters(t, ignoreClass));
  },

  /** אוכלוסיית חדר הבקרה: שכבה וכיתת אם בלבד, ללא מסלול, חיפוש או חניך נעול */
  overviewList(...args) { return OverviewView.overviewList.call(this, ...args); },

  /** מעבר מחדר הבקרה ללשונית יעד: מאפס מסלול וחיפוש כדי שהיעד יציג את אותה אוכלוסייה שנספרה בכרטיס */
  resetOverviewDrillFilters() {
    const st = this.state;
    clearTimeout(this._searchTimer);
    st.filters.track = 'all';
    st.filters.q = '';
    st.selectedSearchTz = null;
    setVal('fTrack', 'all');
    setVal('globalSearch', '');
    FILTERED_TABS.forEach(tab => this.dirty.add(tab));
    this.renderSearchChrome();
    this.renderHomeroomsBadge();
    this.renderTransfersBadge();
  },

  renderHomeroomsBadge() {
    const badge = $('homeroomsBadge');
    if (!badge) return;
    if (typeof HomeroomAudit === 'undefined' || typeof CloudSync === 'undefined') {
      badge.textContent = ''; badge.title = ''; badge.removeAttribute('aria-label'); badge.hidden = true; return;
    }
    const rows = Config.getRosterEntry()?.data || [];
    const signoffs = (typeof HomeroomAuditView !== 'undefined' && HomeroomAuditView.currentSignoffs)
      ? HomeroomAuditView.currentSignoffs()
      : (CloudSync.homeroomAudit?.signoffs || {});
    const { totalOpenChanges, affectedClassesCount } = HomeroomAudit.openSummary(rows, signoffs);
    if (totalOpenChanges > 0) {
      const changesText = totalOpenChanges === 1 ? 'שינוי פתוח אחד' : `${totalOpenChanges} שינויים פתוחים`;
      const classesText = affectedClassesCount === 1 ? 'בכיתה אחת' : `ב־${affectedClassesCount} כיתות`;
      const title = `${changesText} ${classesText}`;
      badge.textContent = String(totalOpenChanges);
      badge.title = title;
      badge.setAttribute('aria-label', title);
      badge.hidden = false;
    } else {
      badge.textContent = '';
      badge.title = '';
      badge.removeAttribute('aria-label');
      badge.hidden = true;
    }
  },

  renderTransfersBadge() {
    const badge = $('transfersBadge');
    if (!badge) return;
    const requests = (typeof CloudSync !== 'undefined' && Array.isArray(CloudSync.transferRequests))
      ? CloudSync.transferRequests
      : [];
    const count = requests.filter(r => r && (r.status === 'pending' || r.status === 'partial')).length;
    badge.textContent = count > 0 ? String(count) : '';
    badge.hidden = count <= 0;
  },

  /** בונה את רשימות הסינון הגלובלי; שם כיתת האם מגיע מהמצבת בלבד */
  syncFilters() {
    const f = this.state.filters;
    const grades = Store.gradeKeys();
    if (f.grade !== 'all' && !grades.includes(f.grade)) f.grade = 'all';
    const classes = Store.classes().filter(c => f.grade === 'all' || Util.parseClass('', c).gradeKey === f.grade);
    if (f.cls !== 'all' && !classes.includes(f.cls)) f.cls = 'all';
    const opt = (v, label, cur) => `<option value="${E(v)}" ${v === cur ? 'selected' : ''}>${E(label)}</option>`;
    setHtml('fGrade', opt('all', 'כל השכבות', f.grade) + grades.map(g => opt(g, Util.gl(g), f.grade)).join(''));
    setHtml('fHomeroom', opt('all', 'כל הכיתות', f.cls) + classes.map(c => opt(c, Config.classLabel(c), f.cls)).join(''));
    document.querySelectorAll('[data-scope-controls]').forEach(box => {
      box.innerHTML = `<label><span class="screen-scope-label">שכבה</span> <select class="inp" data-chg="screenScope" data-field="grade" aria-label="שכבה" title="שכבה">${opt('all', 'כל השכבות', f.grade)}${grades.map(g => opt(g, Util.gl(g), f.grade)).join('')}</select></label>
        <label><span class="screen-scope-label">כיתת אם</span> <select class="inp" data-chg="screenScope" data-field="cls" aria-label="כיתת אם" title="כיתת אם">${opt('all', 'כל הכיתות', f.cls)}${classes.map(c => opt(c, Config.classLabel(c), f.cls)).join('')}</select></label>`;
    });
    setVal('fTrack', f.track);
    this.state.selectedSearchTz = null;
    f.q = '';
    this.renderSearchChrome();
    this.renderHomeroomsBadge();
    this.renderTransfersBadge();
  },

  /* ------------------------------------------------------------------
     חיפוש חכם: חלון השלמה אוטומטית, בחירת חניך נעולה (selectedSearchTz) וקפיצה לקבוצה
     ------------------------------------------------------------------ */
  _sg: { items: [], active: -1 },

  /** מדגיש בטקסט את האותיות התואמות לשאילתה (גרשיים בשם אינם מפריעים להתאמה) */
  highlightMatch(text, query) {
    const raw = String(text ?? '');
    const quote = '[\'"״׳”“’‘`]*';
    const ranges = [];
    Util.norm(query).toLocaleLowerCase().replace(/[\[\]]/g, '').split(' ').filter(Boolean).forEach(token => {
      const re = new RegExp([...token].map(c => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join(quote), 'gi');
      let m;
      while ((m = re.exec(raw)) && m[0]) ranges.push([m.index, m.index + m[0].length]);
    });
    ranges.sort((a, b) => a[0] - b[0]);
    const merged = [];
    ranges.forEach(r => { const last = merged[merged.length - 1]; if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]); else merged.push([...r]); });
    let out = '', pos = 0;
    merged.forEach(([s, e]) => { out += E(raw.slice(pos, s)) + `<b class="sg-hit">${E(raw.slice(s, e))}</b>`; pos = e; });
    return out + E(raw.slice(pos));
  },

  /** קבוצות (קוד, מקצוע או מורה) התואמות לטקסט שהוקלד; כל מילה בשאילתה חייבת להופיע */
  matchGroups(raw) {
    const tokens = Util.norm(raw).toLocaleLowerCase().replace(/[\[\]]/g, '').split(' ').filter(Boolean);
    if (!tokens.length) return [];
    return GroupAnalyzer.explorerModel().groups.filter(g => {
      const hay = Util.norm(`${g.subject} ${g.teacher || ''} ${g.groupId}`).toLocaleLowerCase();
      return tokens.every(token => hay.includes(token));
    }).sort((a, b) => (tokens.includes(String(b.groupId).toLocaleLowerCase()) ? 1 : 0) - (tokens.includes(String(a.groupId).toLocaleLowerCase()) ? 1 : 0));
  },

  hideSuggestions() {
    clearTimeout(this._suggestTimer);
    this._suggestTimer = null;
    const pop = $('searchSuggestPopup');
    if (pop) { pop.classList.add('hidden'); pop.innerHTML = ''; }
    const input = $('globalSearch');
    if (input) { input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); }
    this._sg = { items: [], active: -1 };
  },

  showSuggestions() {
    clearTimeout(this._suggestTimer);
    this._suggestTimer = null;
    const input = $('globalSearch'), pop = $('searchSuggestPopup');
    if (!input || !pop) return;
    const raw = input.value;
    if (this.state.selectedSearchTz || !Util.norm(raw) || !Store.hasData()) return this.hideSuggestions();
    const query = Util.norm(raw).toLocaleLowerCase(), first = query.split(' ')[0];
    const rank = t => { const n = t.nameKey; return n.startsWith(first) ? 0 : n.split(' ').some(w => w.startsWith(first)) ? 1 : 2; };
    const candidates = this.state.tab === 'profile' ? Store.traineeList() : this.filtered(false);
    const students = candidates.filter(t => this.matchTrainee(t, query, true)).sort((a, b) => rank(a) - rank(b));
    let groups = [];
    if (this.state.tab === 'groups' && Store.loaded.groups) groups = this.matchGroups(raw).slice(0, 5);
    const SHOWN = 8, shown = students.slice(0, SHOWN);
    const items = [...shown.map(t => ({ kind: 's', tz: t.tz })), ...groups.map(g => ({ kind: 'g', id: g.groupId }))];
    let i = 0;
    const row = (inner, kind) => `<div id="sg-${i}" class="sg-item" role="option" aria-selected="false" data-act="sgPick" data-i="${i++}" data-kind="${kind}">${inner}</div>`;
    const studentRows = shown.map(t => row(`<span class="sg-name">${this.highlightMatch(t.name, raw)}</span>
      <span class="sg-badge">${E(Config.classLabel(t.classKey))}</span><span class="sg-tz" dir="ltr">${E(t.tz)}</span>`, 's')).join('');
    const groupRows = groups.map(g => row(`<span class="sg-name">${this.highlightMatch(`${g.subject} • ${g.teacher || 'ללא מורה'}`, raw)}</span>
      <span class="sg-tz" dir="ltr">[${E(g.groupId)}]</span>`, 'g')).join('');
    pop.innerHTML = `<div class="sg-head">חניכים${students.length ? ` (${students.length})` : ''}</div>${studentRows || '<div class="sg-empty">לא נמצאו חניכים תואמים</div>'}
      ${students.length > SHOWN ? `<div class="sg-empty">ועוד ${students.length - SHOWN} – המשיכו להקליד לצמצום</div>` : ''}
      ${groups.length ? `<div class="sg-head">קבוצות ומורים תואמים</div>${groupRows}` : ''}`;
    pop.classList.remove('hidden');
    input.setAttribute('aria-expanded', 'true');
    this._sg = { items, active: -1 };
  },

  moveSuggestion(delta) {
    const n = this._sg.items.length;
    if (!n) return;
    const a = this._sg.active;
    this._sg.active = a < 0 ? (delta > 0 ? 0 : n - 1) : (a + delta + n) % n;
    document.querySelectorAll('#searchSuggestPopup .sg-item').forEach((el, i) => {
      const on = i === this._sg.active;
      el.classList.toggle('active', on);
      el.setAttribute('aria-selected', String(on));
      if (on) { el.scrollIntoView({ block: 'nearest' }); const gs = $('globalSearch'); if (gs) gs.setAttribute('aria-activedescendant', el.id); }
    });
  },

  pickSuggestion(i) {
    const item = this._sg.items[i];
    if (!item) return;
    this.hideSuggestions();
    if (item.kind === 's') this.selectStudent(item.tz); else this.selectGroup(item.id);
  },

  /** בזכאות ובסדין בחירה מסננת לחניך; בשאר המסכים נפתח כרטיס 360°. */
  selectStudent(tz) {
    const t = Store.trainees.get(tz);
    if (!t) return;
    clearTimeout(this._searchTimer);
    this.state.selectedSearchTz = null;
    this.state.filters.q = '';
    this.openProfile(tz);
  },

  screenKey(tab = this.state.tab, mode = this.state.sadin.mode) {
    return tab === 'sadin' ? (mode === 'full' ? 'sheet' : 'weakness') : tab;
  },

  rememberScreenFilters() {
    const current = this.screenKey();
    if (!this._screenFilters) this._screenFilters = {};
    if (SCREEN_FILTER_KEYS.includes(current)) {
      this._screenFilters[current] = {
        filters: { ...this.state.filters, q: '' }, selectedSearchTz: null,
        subject: this.state.sadin.subject, teacher: this.state.sadin.teacher, strip: this.state.sadin.strip,
        groupId: this.state.sadin.groupId || '', columnFilters: JSON.parse(JSON.stringify(this.state.sadin.columnFilters || {})),
        averageFilter: this.state.sadin.averageFilter || 'all',
        ...(current === 'tracking' || current === 'bagrutPrep' ? { tracking: {
          viewMode: this.state.tracking.viewMode || 'grade',
          mode: this.state.tracking.mode || (this.state.tracking.viewMode === 'subjectPrep' ? 'prep' : 'current'),
          prepSubject: this.state.tracking.prepSubject || '',
          prepLevel: this.state.tracking.prepLevel || 'all',
          prepGroupId: this.state.tracking.prepGroupId || 'all',
          prepShowCurrent: this.state.tracking.prepShowCurrent !== false,
          prepCurrentExpanded: !!this.state.tracking.prepCurrentExpanded,
          prepFilter: this.state.tracking.prepFilter || 'all',
          prepFilters: [...(this.state.tracking.prepFilters || [])],
          currentExpanded: [...(this.state.tracking.currentExpanded || [])],
          showSparseCurrent: !!this.state.tracking.showSparseCurrent,
          hiddenCols: [...(this.state.tracking.hiddenCols || [])],
          colWidths: { ...(this.state.tracking.colWidths || {}) },
          query: '', status: this.state.tracking.status, statusFilters: [...(this.state.tracking.statusFilters || [])], tag: this.state.tracking.tag || '', sort: this.state.tracking.sort,
          sortDir: this.state.tracking.sortDir, sheet: this.state.tracking.sheet,
          sheetMode: this.state.tracking.sheetMode || (this.state.tracking.sheet ? (typeof CombinedSheet !== 'undefined' ? 'combined' : 'current') : 'none'),
          bagrutLens: this.state.tracking.bagrutLens || 'core',
          bagrutLevel: this.state.tracking.bagrutLevel || 'all',
          bagrutMajor: this.state.tracking.bagrutMajor || '',
          bagrutExpanded: [...(this.state.tracking.bagrutExpanded || [])],
          columnOrder: [...this.state.tracking.columnOrder], focusSubject: this.state.tracking.focusSubject
        } } : {})
      };
    }
  },

  switchScreenFilters(key, discardCurrent = false) {
    if (this.screenKey() === key && !discardCurrent) return;
    if (!discardCurrent) this.rememberScreenFilters();
    const saved = this._screenFilters && this._screenFilters[key];
    const defaultTrackingGrade = typeof TrackingView !== 'undefined' && typeof TrackingView.resolveGrade === 'function'
      ? TrackingView.resolveGrade('all') : 'יב';
    const isTrackingKey = key === 'tracking' || key === 'bagrutPrep';
    this.state.filters = saved ? { ...saved.filters, q: '' } : { grade: key === 'bagrut' ? 'יב' : isTrackingKey ? defaultTrackingGrade : 'all', cls: 'all', track: 'all', q: '' };
    if (isTrackingKey && typeof TrackingView !== 'undefined' && typeof TrackingView.resolveGrade === 'function') {
      const normalizedGrade = TrackingView.resolveGrade(this.state.filters.grade);
      if (this.state.filters.grade !== normalizedGrade) {
        this.state.filters.grade = normalizedGrade;
        this.state.filters.cls = 'all';
      }
    }
    this.state.selectedSearchTz = null;
    if (key === 'sheet' || key === 'weakness') {
      Object.assign(this.state.sadin, { subject: saved ? saved.subject : 'all', teacher: saved ? saved.teacher : 'all', strip: saved ? saved.strip : 'all',
        groupId: saved ? saved.groupId || '' : '', columnFilters: saved ? saved.columnFilters || {} : {}, averageFilter: saved ? saved.averageFilter || 'all' : 'all' });
    }
    if (isTrackingKey) {
      const defaultView = key === 'bagrutPrep' ? 'subjectPrep' : 'grade';
      const defaultMode = key === 'bagrutPrep' ? 'prep' : 'current';
      const defaultSort = key === 'bagrutPrep' ? 'prepCurrent' : 'class';
      const savedTracking = saved && saved.tracking ? { ...saved.tracking } : null;
      if (savedTracking && typeof CombinedSheet !== 'undefined' && (savedTracking.sheetMode === 'current' || savedTracking.sheetMode === 'bagrut')) {
        savedTracking.sheetMode = 'combined';
      }
      Object.assign(this.state.tracking, savedTracking ? { ...savedTracking, viewMode: defaultView, mode: defaultMode, query: '', colWidths: { ...(savedTracking.colWidths || {}) }, statusFilters: [...(savedTracking.statusFilters || [])], prepFilters: [...(savedTracking.prepFilters || [])] } :
        { viewMode: defaultView, mode: defaultMode, prepSubject: '', prepLevel: 'all', prepGroupId: 'all', prepShowCurrent: true, prepCurrentExpanded: false, prepFilter: 'all', prepFilters: [], currentExpanded: [], showSparseCurrent: false, hiddenCols: [], colWidths: {}, query: '', status: 'all', statusFilters: [], tag: '', sort: defaultSort, sortDir: 'asc', sheet: true, sheetMode: typeof CombinedSheet !== 'undefined' ? 'combined' : 'current', bagrutLens: 'core', bagrutLevel: 'all', bagrutMajor: 'all', bagrutExpanded: [], columnOrder: [...(this._trackingSavedColumns || [])], focusSubject: '' });
    }
    this.state.bagrutScope = this.scopeOfGrade(this.state.filters.grade);
    this.state.bagrutScopeSet = true;
    this.alertOut = [];
    FILTERED_TABS.forEach(tab => this.dirty.add(tab));
  },

  selectGroup(groupId) {
    this.state.selectedSearchTz = null;
    this.state.filters.q = '';
    setVal('globalSearch', '');
    FILTERED_TABS.forEach(tab => this.dirty.add(tab));
    this.renderSearchChrome();
    if (typeof GroupDeskView !== 'undefined') {
      GroupDeskView.openGroupOnDesk.call(this, groupId);
      return;
    }
    Object.assign(this.state.groups, { subject: 'all', teacher: 'all', subjectKey: 'all', strip: 'all', groupId, missingSelected: false });
    this.groupsRerender();
  },

  clearSearch() {
    clearTimeout(this._searchTimer);
    const st = this.state, had = st.selectedSearchTz || st.filters.q;
    st.selectedSearchTz = null;
    st.filters.q = '';
    setVal('globalSearch', '');
    this.hideSuggestions();
    this.renderSearchChrome();
    if (had) { FILTERED_TABS.forEach(tab => this.dirty.add(tab)); this.renderTab(st.tab); }
    const input = $('globalSearch');
    if (input) input.focus();
  },

  /** כפתור ה-× בתיבת החיפוש (מוצג כשיש טקסט או חניך נעול) */
  renderSearchChrome() {
    const input = $('globalSearch'), st = this.state;
    const clear = $('searchClear');
    if (clear) clear.classList.toggle('hidden', !(input && input.value) && !st.selectedSearchTz);
  },

  onFilterChange() {
    /* סינון חדש מחליף את רשימת הניווט שנשמרה מהטבלה ברשימת החניכים שבסינון הנוכחי */
    if (this.state.navOrigin) this.state.navOrigin.orderedTzList = null;
    if (this.state.sadin) {
      this.state.sadin.weakInfoOpen = false;
      this.state.sadin.weakDisconnectedOpen = false;
    }
    this.syncFilters();
    FILTERED_TABS.forEach(t => this.dirty.add(t));
    this.alertOut = [];
    this.renderTab(this.state.tab);
  },

  /** שינוי שכבה בסינון העליון (#fGrade): בורר השכבות בלשונית הבגרות עובר לאותה שכבה */
  changeGradeFilter(grade) {
    const st = this.state;
    if (st.filters.grade !== grade) st.accomReport.scope = 'all';
    st.filters.grade = grade;
    st.filters.cls = 'all';
    st.bagrutScope = this.scopeOfGrade(grade);
    st.bagrutScopeSet = true;
    this.onFilterChange();
  },

  /** "נקה": שכבה עליונה ובורר השכבות חוזרים יחד ל"הכל" / "כל השכבות" */
  resetFilters(keepGrade12 = false) {
    clearTimeout(this._searchTimer);
    this.state.selectedSearchTz = null;
    this.state.filters = { grade: keepGrade12 ? 'יב' : 'all', cls: 'all', track: 'all', q: '' };
    if (this.state.tab === 'sadin') Object.assign(this.state.sadin, { subject: 'all', teacher: 'all', strip: 'all', groupId: '', columnFilters: {}, averageFilter: 'all' });
    this.state.bagrutScope = keepGrade12 ? '12' : 'all';
    this.state.bagrutScopeSet = true;
    this.hideSuggestions();
    this.onFilterChange();
  },

  /* ------------------------------------------------------------------
     רמזור עדכניות + העלאה מבוזרת
     ------------------------------------------------------------------ */
  renderChrome() {
    const ex = Config.exceptionCount();
    setText('statusLine', `${Store.trainees.size} חניכים במצבת · ${Store.groups.size} קבוצות${ex ? ` · ⚡ ${ex} במסלול חריג` : ''}`);
    this._rosterByTz = new Map(Config.getRosterAll().map(r => [r.tz, r]));
    ['bagrut', 'groups', 'sadin', 'roster'].forEach(p => this.renderFreshnessBar(p));
    RulesView.renderDataStatus.call(this);
    if (this.state.tab === 'settings') RulesView.renderQualityCard.call(this);
    this.renderMashovReminder();
  },

  localDateKey(ts = Date.now()) {
    const d = new Date(ts);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  },

  _readReminderDismissedDate() {
    try { return localStorage.getItem('sd.mashovReminderDismissedDate.v1') || this._mashovReminderDismissedDate || ''; }
    catch (e) { return this._mashovReminderDismissedDate || ''; }
  },

  dismissMashovReminder(now = Date.now()) {
    const today = this.localDateKey(now);
    this._mashovReminderDismissedDate = today;
    try { localStorage.setItem('sd.mashovReminderDismissedDate.v1', today); } catch (e) {}
    this.renderMashovReminder(now);
  },

  mashovWeekdayHoursSince(lastAt, now = Date.now()) {
    if (!Number.isFinite(lastAt) || lastAt <= 0 || now <= lastAt) return 0;
    let cursor = lastAt;
    let weekdayMs = 0;
    while (cursor < now) {
      const d = new Date(cursor);
      const nextMidnight = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
      const end = Math.min(now, nextMidnight);
      const day = d.getDay();
      if (day !== 5 && day !== 6) weekdayMs += (end - cursor);
      cursor = nextMidnight;
    }
    return weekdayMs / 3600000;
  },

  mashovReminderState(now = Date.now()) {
    if (!this.canEdit()) return { visible: false };
    if ((typeof HomeroomMobile !== 'undefined' && HomeroomMobile.mobile()) ||
        (typeof GroupTransfers !== 'undefined' && GroupTransfers.mobile())) return { visible: false };
    if (this.state.tab === 'aiPrivacy') return { visible: false };
    if (typeof Store === 'undefined' || !Store.hasData()) return { visible: false };
    const today = this.localDateKey(now);
    const lastAt = typeof Config !== 'undefined' && typeof Config.getLastImportAt === 'function' ? Config.getLastImportAt() : 0;
    if (lastAt > 0 && this.localDateKey(lastAt) === today) return { visible: false };
    const weekdayHours = lastAt > 0 ? this.mashovWeekdayHoursSince(lastAt, now) : 0;
    const stale = weekdayHours >= 36;
    if (!stale && this._readReminderDismissedDate() === today) return { visible: false };
    let label = 'טרם בוצע עדכון מהמשו״ב היום';
    if (stale) {
      const hoursLabel = weekdayHours >= 48 ? '48' : '36';
      label = `עברו מעל ${hoursLabel} שעות (בימי חול) ללא סנכרון מוצלח מהמשו״ב`;
    } else if (lastAt > 0) {
      const startDay = ts => { const d = new Date(ts); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
      const days = Math.round((startDay(now) - startDay(lastAt)) / 86400000);
      const d = new Date(lastAt);
      const ddmm = `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}`;
      label = days === 1 ? 'עדכון אחרון מהמשו״ב: אתמול' : `עדכון אחרון מהמשו״ב: ${ddmm}`;
    }
    const hasExtension = !!(typeof ImportView !== 'undefined' && ImportView.hasExtension && ImportView.hasExtension());
    return {
      visible: true,
      stale,
      label,
      hasExtension,
      actionLabel: hasExtension ? 'עדכון מהמשו״ב' : 'לייבוא נתונים'
    };
  },

  renderMashovReminder(now = Date.now()) {
    const el = $('mashovDailyReminder');
    if (!el) return;
    const state = this.mashovReminderState(now);
    el.hidden = !state.visible;
    if (!state.visible) { el.innerHTML = ''; return; }
    el.innerHTML = `<span class="mashov-reminder-text">${E(state.label)}</span>` +
      `<button type="button" class="mashov-reminder-action" data-act="mashovReminderAction">${E(state.actionLabel)}</button>` +
      `<button type="button" class="mashov-reminder-close" data-act="mashovReminderDismiss" aria-label="הסתר להיום" title="הסתר להיום">×</button>`;
  },

  /** כלים טכניים בלשונית ההגדרות: מיפוי עמודות וניקוי נתונים לכל קובץ משנה (כולל הסרת סדין לפי שכבה) */
  renderDataTools() { return RulesView.renderDataTools.call(this, DATASETS); },
  renderQualityCard() { return RulesView.renderQualityCard.call(this); },

  overrideBadge(tz) {
    const r = this._rosterByTz && this._rosterByTz.get(tz), o = r && r.override;
    if (!o || !(o.grade || o.homeroom || o.track)) return '';
    const current = `${Config.classLabel(r.homeroom)} · שכבה ${Util.gl(r.grade)} · מסלול ${Config.trackFor(r.tz, r.track, r.homeroom)}`;
    const original = r.added ? 'לא במצבת' : `${Config.classLabel(r.rawHomeroom)} · שכבה ${Util.gl(r.rawGrade)} · מסלול ${r.rawTrack}`;
    return ` <span class="badge badge-exc whitespace-nowrap" title="${E(`שיוך ששונה ידנית: ${current} (בקובץ המצבת המקורי: ${original})`)}">🔀 שינוי ידני</span>`;
  },

  freshBarHtml(key) {
    const info = Config.getFreshnessInfo(key);
    if (key === 'masterRoster') {
      const empty = info.status === 'empty';
      return `<div class="fresh-bar ${empty ? 'fresh-slate' : 'fresh-emerald'}"><span class="font-medium">${empty ? 'טרם נטענה מצבת' : `נטענה: ${E(info.dateTime)} (${E(info.fileName)}) – נשמרת עד לטעינת מצבת חדשה`}</span></div>`;
    }
    /* פס הסטטוס מציג מידע בלבד – כפתור הטעינה היחיד נמצא בכותרת הפאנל */
    /* בציונים שוטפים מוצג גם תאריך האירוע האחרון בקובץ: קובץ ישן שהועלה היום אינו "עדכני" באמת */
    const eventHint = key === 'sadinData' && Store.latestEventDate ? ` · אירוע אחרון בקובץ: ${E(Store.latestEventDate.split('-').reverse().join('/'))}` : '';
    if (info.status === 'fresh') {
      return `<div class="fresh-bar fresh-emerald"><span class="font-medium">🟢 מעודכן: ${E(info.dateTime)} (${E(info.fileName)})${eventHint}</span></div>`;
    }
    if (info.status === 'aging') {
      return `<div class="fresh-bar fresh-amber"><span class="font-medium">🟠 שים לב: הנתונים מלפני ${info.ageDays} ימים – מומלץ לטעון קובץ עדכני${eventHint}</span></div>`;
    }
    if (info.status === 'stale') {
      return `<div class="fresh-bar fresh-red"><span class="font-medium">🔴 הנתונים מלפני ${info.ageDays} ימים (${E(info.date)}) – מומלץ לטעון קובץ עדכני${eventHint}</span></div>`;
    }
    return `<div class="fresh-bar fresh-slate"><span class="font-medium">⚪ טרם נטען קובץ</span></div>`;
  },

  /** כיסוי לפי שכבה (חניכים ייחודיים בקובץ לכל שכבה); ריק כשלא נטען קובץ. ניקוי הנתונים נמצא בהגדרות */
  coverageHtml(key) {
    if (!Config.getDataset(key)) return '';
    let badges = '';
    if (key === 'groupsData' || key === 'sadinData') {
      const roster = Config.rosterMap(), byGrade = new Map();
      Config.getRows(key).forEach(r => {
        if (r.isTeacher || !r.tz) return;
        const g = r.gradeKey || (roster.get(r.tz) || {}).grade;
        if (!g) return;
        if (!byGrade.has(g)) byGrade.set(g, new Set());
        byGrade.get(g).add(r.tz);
      });
      badges = [...byGrade.entries()].sort((a, b) => Util.ord(a[0]) - Util.ord(b[0]))
        .map(([g, set]) => `<span class="badge fresh-slate border" title="חניכים ייחודיים בקובץ">${E(Util.gl(g))}: ${set.size} חניכים</span>`).join('');
    }
    return badges;
  },

  renderFreshnessBar(panelType) {
    const key = PANEL_KEY[panelType];
    if (!key) return;
    document.querySelectorAll(`[data-fresh-bar="${key}"]`).forEach(el => { el.innerHTML = this.freshBarHtml(key); });
    document.querySelectorAll(`[data-coverage="${key}"]`).forEach(el => { el.innerHTML = this.coverageHtml(key); });
    if (key === 'masterRoster') return;

    const info = Config.getFreshnessInfo(key);
    const overlay = $(`stale-${key}`);
    if (overlay) {
      const show = info.status === 'stale' && !Config.isStaleDismissed(key);
      overlay.classList.toggle('hidden', !show);
      overlay.innerHTML = show ? `
        <div class="font-semibold mb-1">הנתונים מלפני ${info.ageDays} ימים (${E(info.date)})</div>
        <p class="text-sm text-slate-500 mb-3">הנתונים ישנים מ-${Config.STALE_DAYS} ימים. מומלץ לטעון קובץ עדכני לפני קבלת החלטות.</p>
        <div class="flex flex-wrap justify-center gap-2">
          <button type="button" class="btn btn-primary" data-upload="${key}">טען קובץ עדכני עכשיו</button>
          <button type="button" class="btn btn-ghost" data-act="dismissStale" data-key="${key}">המשך לצפייה בנתונים הישנים</button>
        </div>` : '';
    }
    const badges = $(`unknown-${key}`);
    if (badges) {
      const rc = info.status === 'empty' || !Store.hasData() ? { unknown: [], missing: [] } : Config.reconcile(key);
      const any = rc.unknown.length || rc.missing.length;
      badges.className = any ? 'flex flex-wrap gap-2' : 'hidden';
      badges.innerHTML =
        (rc.unknown.length ? `<button type="button" class="badge gate-warn" data-act="showUnknown" data-key="${key}">לא נמצאו במצבת (${rc.unknown.length})</button>` : '') +
        (rc.missing.length && key !== 'sadinData' ? `<button type="button" class="badge tier-4" data-act="showMissing" data-key="${key}">חסרים בקובץ (${rc.missing.length})</button>` : '');
    }
  },

  /** פותח בחירת קובץ עבור פאנל/מפתח; יוצר שדה קובץ נסתר אם חסר */
  pickFile(key) {
    let inp = $(`file-${key}`);
    if (!inp) {
      inp = document.createElement('input');
      inp.type = 'file'; inp.id = `file-${key}`; inp.className = 'hidden'; inp.dataset.fileInput = key;
      inp.multiple = key !== 'masterRoster';
      inp.accept = key === 'masterRoster' ? '.xlsx,.xls,.csv' :
        key === 'batch' ? '.xlsx,.xls,.csv,.txt,.sdpack' : '.xlsx,.xls,.csv,.txt';
      document.body.appendChild(inp);
    }
    inp.click();
  },

  /** מסמך → parseExcelFile → חלון מיפוי (אם נדרש, או תמיד עם opts.confirmMapping) → שמירה ב-Config → רינדור מחדש */
  handleFile(key, file, opts = {}) { return this.handleFiles(key, file ? [file] : [], opts); },

  /**
   * ייבוא כמה קבצים ברצף (בחירה מרובה). קובצי קבוצות/סדין/בגרות ממוזגים בצורה מצטברת (Config.upsertDataset),
   * כך שקובץ של שכבה אחת אינו מוחק את שאר השכבות; הרינדור מחדש מתבצע פעם אחת בסוף.
   */
  async handleFiles(key, files, opts = {}) {
    if (key === 'batch') {
      if (this.busy) { this.toast('כבר מתבצע עדכון או זיהוי קבצים. נסו שוב בסיום.', 'warn'); return; }
      if (!this.requireEdit()) return;
      try {
        this.busy = true;
        let expanded;
        try {
          this.renderBatchSummary();
          expanded = typeof ImportView !== 'undefined' ? await ImportView.expandFiles(files || []) : files;
        } finally {
          this.busy = false;
          this.renderBatchSummary();
        }
        this._batchAutoStarting = !!opts.autoStart;
        try {
          await this.prepareBatch(expanded, { append: !opts.replaceBatch });
          if (opts.autoStart && !this.busy && (this._batchItems || []).some(item => BATCH_KEYS[item.type])) {
            await this.startBatch({ skipOverlapConfirm: true });
          }
        } finally {
          this._batchAutoStarting = false;
        }
        return;
      } catch (error) {
        console.error('batch preparation', error);
        this.toast('הכנת הקבצים נכשלה: ' + error.message, 'error');
        return;
      }
    }
    const list = [...(files || [])].filter(Boolean);
    if (!list.length || this.busy) return;
    if (!this.requireEdit()) return;
    this.busy = true;
    this._batchRunning = true;
    this._reconciliationImport = null;
    let begun = false, importedAny = false, imported = 0;
    try {
      await this.cloudService().beginBatch();
      begun = true;
      if (key === 'masterRoster') {
        if (await this.importRoster(list[0], { ...opts, deferRefresh: true })) { this.lastFiles[key] = list[0]; imported = 1; importedAny = true; }
      } else if (DATASETS[key]) {
        for (const file of list) {
          try {
            if (await this.importDataset(key, file, opts)) { imported++; importedAny = true; this.lastFiles[key] = file; }
          } catch (err) {
            console.error(err);
            this.toast(`${file.name}: ${err.message || 'שגיאה בקריאת הקובץ'}`, 'error');
          }
        }
        if (list.length > 1 && imported !== list.length) this.toast(`יובאו ${imported} מתוך ${list.length} קבצים`, 'warn');
      }
    } catch (err) {
      console.error(err);
      this.toast(err.message || 'שגיאה בקריאת הקובץ', 'error');
    } finally {
      if (begun) {
        const allImported = importedAny && (!Array.isArray(files) || imported === files.length);
        if (allImported && typeof Config.setLastMashovImportAt === 'function') Config.setLastMashovImportAt(Date.now());
        this.finishImportReconciliation();
        try {
          const result = await this.cloudService().endBatch();
          if (result === 'deferred') this.toast('הנתונים נשמרו מקומית וממתינים לסנכרון הענן.', 'warn');
        } catch (error) {
          console.error('import sync', error);
          this.toast(`הנתונים נשמרו מקומית; הסנכרון לענן נכשל: ${error.message}`, 'error');
        }
      }
      this._batchRunning = false;
      this.busy = false;
      if (begun) {
        this.afterDataChange();
        if (importedAny) this.schedulePostImportSync([key]);
      }
    }
  },

  captureImportReconciliation() {
    if (this._reconciliationImport?.changed) return;
    try {
      this._reconciliationImport = { before: Reconciliation.capture(this), changed: false };
    } catch (error) {
      console.error('reconciliation snapshot', error);
      this.toast('לא ניתן לצלם את הפערים לפני הייבוא: ' + error.message, 'warn');
      this._reconciliationImport = { before: null, changed: false };
    }
  },

  finishImportReconciliation() {
    const operation = this._reconciliationImport;
    this._reconciliationImport = null;
    if (!operation?.changed) return;
    try {
      Store.refresh();
      const result = Reconciliation.finish(operation.before);
      Reconciliation.save(this, result);
    } catch (error) {
      console.error('reconciliation diff', error);
      this.toast('לא ניתן להשוות פערים לאחר הייבוא: ' + error.message, 'warn');
      try { Reconciliation.save(this, null); }
      catch (saveError) {
        console.error('reconciliation clear', saveError);
        this.toast('לא ניתן לשמור את סיכום סגירת הפערים: ' + saveError.message, 'warn');
      }
    }
    if ($('import-reconciliation')) Reconciliation.render(this, 'import-reconciliation', true);
    Reconciliation.render(this, 'groups-reconciliation', false);
  },

  async prepareBatch(files, { append = false } = {}) {
    const list = [...(files || [])].filter(Boolean);
    if (!list.length || this.busy || !this.requireEdit()) return;
    this.busy = true;
    const newItems = list.map(file => ({ file, type: 'unknown', confidence: 0, grades: [], gradesComplete: false, status: '' }));
    this._batchItems = [...(append && !this._batchFinished ? this._batchItems || [] : []), ...newItems];
    this._batchFinished = false;
    this.renderBatchSummary();
    try {
      for (const item of newItems) {
        let detection;
        try {
          detection = Parser.detectFileType(Parser.readWorkbook(await item.file.arrayBuffer(), item.file.name));
        } catch (error) {
          console.error('batch detection', error);
          detection = { type: 'unknown', confidence: 0, grades: [], gradesComplete: false, detectionError: `לא ניתן לקרוא את הקובץ: ${error.message}` };
        }
        Object.assign(item, detection);
      }
    } finally {
      this.busy = false;
      this.renderBatchSummary();
    }
  },

  renderBatchSummary() {
    const items = this._batchItems || [];
    const pending = items.length > 0 && !this._batchFinished;
    const drop = document.querySelector('[data-drop="batch"]');
    if (drop) {
      drop.classList.toggle('is-compact', pending);
      const upload = drop.querySelector('[data-upload="batch"]');
      if (upload) {
        upload.textContent = pending ? '+ הוסף קבצים נוספים' : 'בחירת קבצים';
        upload.disabled = !!this.busy;
      }
    }
    if (!items.length) { setHtml('batchSummary', ''); return; }
    const options = [['skip', 'דילוג'], ...Object.entries(BATCH_TYPES)];
    const count = items.filter(item => BATCH_KEYS[item.type]).length;
    const countText = count === 1 ? 'קובץ אחד' : `${count} קבצים`;
    const buttonText = this._batchRunning ? 'מעדכן נתונים...' : this.busy ? 'מזהה קבצים...' : `עדכן את הנתונים (${countText})`;
    const previousList = $('batchSummary')?.querySelector('.import-summary-list');
    const scrollTop = previousList ? previousList.scrollTop : 0;
    setHtml('batchSummary', `<div class="import-summary-heading">
        <h4 class="font-semibold text-sm">${this._batchFinished ? 'תוצאות העדכון' : 'קבצים מוכנים לעדכון'}</h4>
        ${pending ? `<div class="import-summary-actions">
          <button type="button" class="btn btn-primary" data-act="startBatch" ${this.busy || !count ? 'disabled' : ''}>${buttonText}</button>
          <button type="button" class="import-cancel" data-act="cancelBatch" ${this.busy ? 'disabled' : ''}>ביטול</button>
        </div>` : ''}
      </div>
      <div class="import-summary-list">${items.map((item, index) => `<div class="import-summary-item">
        <strong class="import-file-name" title="${E(item.file.name)}">${E(item.file.name)}</strong>
        ${BATCH_TYPES[item.type] ? `<span class="import-file-type">${E(BATCH_TYPES[item.type])}${item.grades.length ? ` · ${item.grades.map(g => E(Util.gl(g))).join(', ')}` : ''}</span>` :
          `<span class="import-file-note">${item.type === 'skip' ? 'דילוג' : (this.busy || this._batchAutoStarting) ? 'מזהה את סוג הקובץ…' : 'לא זוהה סוג הקובץ — בחרו ידנית'}</span>`}
        ${item.status || item.detectionError ? `<span class="import-file-status">${E(item.status || item.detectionError)}</span>` : ''}
        ${item.confidence === 0 && pending && !this.busy && !this._batchAutoStarting ? `<select class="inp" data-batch-type="${index}" aria-label="סוג הקובץ ${E(item.file.name)}" ${this.busy ? 'disabled' : ''}>
            ${options.map(([value, label]) => `<option value="${value}" ${item.type === value || (item.type === 'unknown' && value === 'skip') ? 'selected' : ''}>${E(label)}</option>`).join('')}
          </select>` : ''}
        ${pending ? `<button type="button" class="import-remove" data-act="removeBatchFile" data-index="${index}" aria-label="הסרת ${E(item.file.name)}" title="הסרת הקובץ" ${this.busy ? 'disabled' : ''}>×</button>` : ''}
      </div>`).join('')}</div>`);
    const list = $('batchSummary')?.querySelector('.import-summary-list');
    if (list) list.scrollTop = scrollTop;
  },

  batchGradesFromFilename(fileName) {
    const base = String(fileName || '').replace(/\.[^.]+$/, '');
    const found = [];
    const re = /(?:^|[^א-ת])(י["״']?ב|י["״']?א|י['׳]?|ט['׳]?|ח['׳]?|ז['׳]?)(?=[^א-ת]|$)/g;
    let match;
    while ((match = re.exec(base)) !== null) {
      const norm = Util.normGrade(match[1].replace(/['"׳״]/g, ''));
      if (norm && !found.includes(norm)) found.push(norm);
    }
    return found;
  },

  batchItemGrades(item) {
    const contentGrades = [...new Set((item.grades || []).map(g => Util.normGrade(g)).filter(Boolean))];
    if (contentGrades.length && item.gradesComplete !== false) return contentGrades;
    const nameGrades = this.batchGradesFromFilename(item.file && item.file.name);
    if (nameGrades.length) return nameGrades;
    return contentGrades;
  },

  batchOverlapWarnings(items) {
    const warnings = [];
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i], b = items[j];
        if (a.type !== b.type || !BATCH_TYPES[a.type] || a.type === 'roster') continue;
        const gradesA = this.batchItemGrades(a), gradesB = this.batchItemGrades(b);
        if (gradesA.length && gradesB.length) {
          const shared = gradesA.filter(grade => gradesB.includes(grade));
          if (shared.length) {
            warnings.push(`${a.file.name} / ${b.file.name}: ${BATCH_TYPES[a.type]}, ${shared.map(Util.gl).join(', ')}`);
          }
        } else {
          warnings.push(`${a.file.name} / ${b.file.name}: ${BATCH_TYPES[a.type]}, ייתכן שהשכבות חופפות`);
        }
      }
    }
    return warnings;
  },

  async startBatch(opts = {}) {
    if (this.busy || !this.requireEdit()) return;
    const items = Parser.sortImportBatch(this._batchItems || []);
    const active = items.filter(item => BATCH_KEYS[item.type]);
    if (!active.length) { this.toast('לא נבחרו קבצים לקליטה', 'warn'); return; }
    if (!opts.skipOverlapConfirm) {
      const warnings = this.batchOverlapWarnings(active);
      if (active.filter(item => item.type === 'roster').length > 1)
        warnings.push('יש כמה קובצי מצבת: בהחלפה מלאה, מצבת מאוחרת תחליף מצבת קודמת.');
      if (warnings.length && !this.confirmAction(`קבצים באצווה עלולים להחליף נתונים קודמים:\n${warnings.join('\n')}\n\nלהמשיך?`)) return;
    }
    this.busy = true;
    this._batchRunning = true;
    this._reconciliationImport = null;
    this._batchFinished = false;
    this._lastBatchSucceeded = false;
    const skippedUnknown = items.filter(item => item.type === 'unknown');
    this._skippedUnknownFiles = skippedUnknown.map(item => item.file && item.file.name).filter(Boolean);
    items.filter(item => !BATCH_KEYS[item.type]).forEach(item => { item.status = 'דולג'; });
    this.renderBatchSummary();
    let begun = false, importedAny = false;
    try {
      await this.cloudService().beginBatch();
      begun = true;
      for (let i = 0; i < active.length; i++) {
        const item = active[i], key = BATCH_KEYS[item.type];
        item.status = 'בקליטה…';
        this.renderBatchSummary();
        try {
          const ok = item.type === 'roster'
            ? await this.importRoster(item.file, { deferRefresh: true })
            : await this.importDataset(key, item.file);
          item.status = ok ? 'נקלט בהצלחה' : 'לא נקלט או בוטל';
          if (ok) { this.lastFiles[key] = item.file; importedAny = true; }
          if (!ok && item.type === 'roster' && i + 1 < active.length &&
              !this.confirmAction('המצבת לא נקלטה. להמשיך עם שאר הקבצים מול המצבת הקיימת?')) {
            active.slice(i + 1).forEach(next => { next.status = 'בוטל בעקבות אי-קליטת המצבת'; });
            break;
          }
        } catch (error) {
          console.error('batch import', error);
          item.status = `שגיאה: ${error.message}`;
          if (item.type === 'roster' && i + 1 < active.length &&
              !this.confirmAction('קליטת המצבת נכשלה. להמשיך עם שאר הקבצים מול המצבת הקיימת?')) {
            active.slice(i + 1).forEach(next => { next.status = 'בוטל בעקבות אי-קליטת המצבת'; });
            break;
          }
        }
      }
    } catch (error) {
      console.error('batch', error);
      this.toast(`קליטת האצווה נכשלה: ${error.message}`, 'error');
    } finally {
      if (begun) {
        const skippedUnknownCount = skippedUnknown.length;
        const allActiveSucceeded = importedAny && active.length > 0 && active.every(item => item.status === 'נקלט בהצלחה');
        const allBatchSucceeded = allActiveSucceeded && skippedUnknownCount === 0;
        if (allActiveSucceeded && typeof Config.setLastMashovImportAt === 'function') Config.setLastMashovImportAt(Date.now());
        this.finishImportReconciliation();
        try {
          const result = await this.cloudService().endBatch();
          if (result === 'deferred') {
            this.toast('הנתונים נשמרו מקומית וממתינים לסנכרון הענן.', 'warn');
          } else if (allBatchSucceeded && result !== 'kept-local') {
            this._lastBatchSucceeded = true;
          }
        }
        catch (error) {
          console.error('batch sync', error);
          this.toast(`הנתונים נשמרו מקומית; הסנכרון לענן נכשל: ${error.message}`, 'error');
        }
        if (skippedUnknownCount > 0 && opts.skipOverlapConfirm) {
          this.toast(`הסנכרון הושלם חלקית: ${skippedUnknownCount} קבצים לא זוהו ודולגו (${this._skippedUnknownFiles.join(', ')}).`, 'warn');
        }
      }
      this._batchRunning = false;
      this.busy = false;
      this._batchFinished = true;
      if (begun) {
        this.afterDataChange();
        if (importedAny) {
          const succeededKeys = active.filter(item => item.status === 'נקלט בהצלחה').map(item => BATCH_KEYS[item.type]);
          this.schedulePostImportSync(succeededKeys);
        }
      }
      this.renderBatchSummary();
    }
  },

  /** מיפוי עמודות ידני מחדש: על הקובץ האחרון שנטען בהפעלה זו, ואם אין כזה – אחרי בחירת קובץ */
  remapColumns(key) {
    const last = this.lastFiles[key];
    if (last) { this.handleFile(key, last, { confirmMapping: true }); return; }
    const inp = document.createElement('input');
    inp.type = 'file'; inp.className = 'hidden'; inp.multiple = key !== 'masterRoster';
    inp.accept = key === 'masterRoster' ? '.xlsx,.xls,.csv' : '.xlsx,.xls,.csv,.txt';
    inp.addEventListener('change', () => {
      const files = [...(inp.files || [])];
      inp.remove();
      if (files.length) this.handleFiles(key, files, { confirmMapping: true });
    });
    document.body.appendChild(inp);
    inp.click();
  },

  async reportImportQuarantine(key, file, result, options) {
    if (!window.ImportQuarantine) {
      this.toast('דוח הסגר הקליטה אינו זמין.', 'warn');
      return;
    }
    try {
      const batch = await window.ImportQuarantine.recordImport(key, file, result, options);
      this.dirty.add('settings');
      if (batch.warning) this.toast(batch.warning, 'warn');
    } catch (error) {
      console.error('import quarantine', error);
      this.toast(`דוח הסגר הקליטה לא הושלם: ${error.message}`, 'error');
    }
  },

  async importRoster(file, opts = {}) {
    if (!this.requireEdit()) return false;
    let res;
    try { res = await parseExcelFile(file, 'roster', opts); }
    catch (error) {
      if (window.ImportQuarantine) window.ImportQuarantine.recordFailure('masterRoster', file, error);
      this.dirty.add('settings');
      throw error;
    }
    if (!res) { this.toast('הייבוא בוטל', 'info'); return false; }
    const previous = Config.getRosterEntry();
    const diff = Config.rosterDiff(res.rows);
    if (!diff.incoming.length) {
      await this.reportImportQuarantine('masterRoster', file, res, { append: true });
      this.toast('לא נמצאו חניכים תקינים בקובץ. המצבת לא הוחלפה.', 'error');
      return false;
    }
    const rows = diff.incoming;
    this.captureImportReconciliation();
    const saved = Config.setRoster(rows, file.name, res.ignoredIds);
    if (!saved.ok) { this.toast(saved.error, 'error'); return false; }
    this._reconciliationImport.changed = true;
    await Config.scrubDatasets(true);
    /* מעבר מנתוני דמו למצבת אמיתית: מנקים את נתוני הדמו כדי שלא יוצגו כ"לא במצבת" */
    const removedDemo = previous && previous.fileName === 'נתוני דמו';
    if (removedDemo) {
      await Config.clearAllData();
      if (!this.requireEdit()) return false;
      Config.data.traineeExceptions = {};
      Config.save();
    }
    this.rosterReport = { warnings: res.warnings, skipped: res.skipped, duplicates: res.duplicates, sheets: res.sheets, ignored: saved.ignored };
    if (removedDemo) this.rosterReport.warnings.push('נתוני הדמו הוסרו. יש לטעון את קובצי הקבוצות, הסדין והבגרות.');
    this.toast(`נטענו ${res.rows.length} שורות מ-"${file.name}"`, 'ok');
    const rec = saved.reconciled || {};
    if (rec.mergedManual || rec.cleanedOverrides || rec.mergedGhostClasses || rec.convertedManual) {
      const summary = [
        rec.mergedManual ? `${rec.mergedManual} חניכי רפאים התמזגו למצבת` : '',
        rec.convertedManual ? `${rec.convertedManual} חניכי רפאים נשמרו בשינוי כיתה ידני` : '',
        rec.mergedGhostClasses ? `${rec.mergedGhostClasses} כיתות רפאים התמזגו` : '',
        rec.cleanedOverrides ? `${rec.cleanedOverrides} שינויים ידניים תואמים נוקו` : ''
      ].filter(Boolean).join(' · ');
      this.rosterReport.reconciliation = summary;
    }
    const overrides = Object.keys(Config.getRosterOverrides()).length;
    if (overrides) this.rosterReport.warnings.push(`${overrides} התאמות שיוך ידניות ממשיכות לחול על הקובץ החדש.`);
    await this.reportImportQuarantine('masterRoster', file, res, {
      replaceAll: true, grades: [...new Set(diff.incoming.map(r => r.grade).filter(Boolean))]
    });
    if (!opts.deferRefresh) this.afterDataChange();
    return true;
  },

  async importDataset(key, file, opts = {}) {
    if (!this.requireEdit()) return false;
    const ds = DATASETS[key];
    let res;
    try { res = await parseExcelFile(file, ds.type, opts); }
    catch (error) {
      if (window.ImportQuarantine) window.ImportQuarantine.recordFailure(key, file, error);
      this.dirty.add('settings');
      throw error;
    }
    if (!res) { this.toast('הייבוא בוטל', 'info'); return false; }
    if (!res.rows.length) {
      await this.reportImportQuarantine(key, file, res, { append: true });
      this.toast(`${file.name}: לא נקלטו שורות תקינות מהקובץ. הנתונים הקיימים לא הוחלפו.`, 'warn');
      return false;
    }
    this.captureImportReconciliation();
    const saved = await Config.upsertDataset(key, Parser.slimRows(res.type, res.rows), { fileName: file.name, grades: res.grades });
    if (!saved.ok) { this.toast(saved.error, 'error'); return false; }
    this._reconciliationImport.changed = true;
    this.toast(`נטענו ${res.rows.length} שורות מ-"${file.name}"`, 'ok');
    if (!this._importWarnings) this._importWarnings = {};
    this._importWarnings[key] = { fileName: file.name, warnings: res.warnings };
    await this.reportImportQuarantine(key, file, res, { grades: saved.grades, replaceAll: key !== 'bagrutData' && !saved.grades.length });
    return true;
  },

  /* ------------------------------------------------------------------
     עזרי טבלה
     ------------------------------------------------------------------ */
  noRoster(clearIds, mainId) {
    clearIds.forEach(id => setHtml(id, ''));
    setHtml(mainId, `
      <div class="p-10 text-center">
        <h3 class="text-lg font-semibold mb-1">טרם נטענה מצבת חניכים</h3>
        <p class="text-slate-500 text-sm mb-4">המצבת העליונה קובעת מי החניכים הפעילים, באיזו שכבה ובאיזו כיתת אם. לטעינת מצבת יש לעבור למסך "יבוא נתונים".</p>
        <div class="flex gap-2 justify-center">
          <button type="button" class="btn btn-primary" data-act="goSettings">הגדרות ואיכות נתונים</button>
        </div>
      </div>`);
  },

  /* ==================================================================
     חדר בקרה פדגוגי – תמונת מצב (לשונית ברירת המחדל)
     ================================================================== */
  /** חריגות שיבוץ לכל התצוגות; חוסר כולל גם היעדר מגמה, וכפילויות שגרתיות כפופות למתג הגלובלי. */
  placementAnomaliesModel(...args) { return GroupsView.placementAnomaliesModel.apply(this, args); },

  /** ממוצע שווה-משקל לחניכים עם ציון; תקינים הם בעלי ציון וללא מקצוע בסיכון. */
  sadinSummary(...args) { return SadinView.sadinSummary.apply(this, args); },

  /** התאמת מקצוע וסדין בכללי המחזור של כל חניך, ללא שימוש בתחזית הבגרות. */
  subjectReadinessModel(...args) { return BagrutView.subjectReadinessModel.apply(this, args); },

  readinessBreakdown(...args) { return BagrutView.readinessBreakdown.apply(this, args); },
  readinessCompact(...args) { return BagrutView.readinessCompact.apply(this, args); },
  readinessAverage(...args) { return BagrutView.readinessAverage.apply(this, args); },

  overviewModel(...args) { return OverviewView.overviewModel.call(this, ...args); },
  overviewParityModel(...args) { return OverviewView.overviewParityModel.call(this, ...args); },

  renderOverview() { return this.renderOverviewPanel(); },
  renderOverviewPanel(...args) { return OverviewView.renderOverviewPanel.call(this, ...args, DATASETS); },

  /** פסי ההתקדמות בחדר הבקרה מתחילים מאפס וגולשים למקומם (המעבר מוגדר ב-CSS על .ov-fill) */
  animateOverviewBars(...args) { return OverviewView.animateOverviewBars.call(this, ...args); },

  /* ==================================================================
     פאנל 1 – צפי זכאות לבגרות
     ================================================================== */
  dashRows(...args) { return BagrutView.dashRows.apply(this, args); },
  tierBased(...args) { return BagrutView.tierBased.apply(this, args); },
  BAGRUT_SCOPE_OF: { 'יב': '12', 'יא': '11', 'י': '10', all: 'all' },
  scopeOfGrade(...args) { return BagrutView.scopeOfGrade.apply(this, args); },
  gradeOfScope(...args) { return BagrutView.gradeOfScope.apply(this, args); },
  bagrutScopeCounts(...args) { return BagrutView.bagrutScopeCounts.apply(this, args); },
  applyBagrutScope(scope) { return BagrutView.applyBagrutScope.call(this, scope, FILTERED_TABS); },
  syncBagrutScope(...args) { return BagrutView.syncBagrutScope.apply(this, args); },
  bagrutScopeInfo(...args) { return BagrutView.bagrutScopeInfo.apply(this, args); },
  renderBagrutScope(...args) { return BagrutView.renderBagrutScope.apply(this, args); },
  attentionTzs(...args) { return BagrutView.attentionTzs.apply(this, args); },
  filterByChip(...args) { return BagrutView.filterByChip.apply(this, args); },
  chipMatch(...args) { return BagrutView.chipMatch.apply(this, args); },
  manualReviewLines(...args) { return BagrutView.manualReviewLines.apply(this, args); },
  manualReviewBadge(...args) { return BagrutView.manualReviewBadge.apply(this, args); },
  subjectDisplayCell(...args) { return BagrutView.subjectDisplayCell.apply(this, args); },
  majorDisplayCell(...args) { return BagrutView.majorDisplayCell.apply(this, args); },
  reverseBadges(...args) { return BagrutView.reverseBadges.apply(this, args); },
  renderBagrutPanel(...args) {
    const result = BagrutView.renderBagrutPanel.apply(this, args);
    const reset = $('bagrutRiskReset');
    if (reset) reset.hidden = this.state.bagrut.targets || this.state.bagrut.chip !== 'notok';
    return result;
  },
  renderBagrutKpis(...args) { return BagrutView.renderBagrutKpis.apply(this, args); },
  subjectDrillModel(...args) { return BagrutView.subjectDrillModel.apply(this, args); },
  readinessMatch(...args) { return BagrutView.readinessMatch.apply(this, args); },
  subjectReadinessKpis(...args) { return BagrutView.subjectReadinessKpis.apply(this, args); },
  bagrutSubjectMatrix(...args) { return BagrutView.bagrutSubjectMatrix.apply(this, args); },
  renderCohortInfo(...args) { return BagrutView.renderCohortInfo.apply(this, args); },
  bagrutList(...args) { return BagrutView.bagrutList.apply(this, args); },
  homeroomRows(...args) { return BagrutView.homeroomRows.apply(this, args); },
  advisoryHtml(...args) { return BagrutView.advisoryHtml.apply(this, args); },
  diagBadges(...args) { return BagrutView.diagBadges.apply(this, args); },
  bagrutTable(list, signals) { return BagrutView.bagrutTable.call(this, list, BAGRUT_CORE, signals); },
  showMxPop(...args) { return BagrutView.showMxPop.apply(this, args); },
  hideMxPop(...args) { return BagrutView.hideMxPop.apply(this, args); },

  /* ---------- כללי זכאות ומשקלים (בתת-הלשונית "חוקי בגרות ושאלונים" בהגדרות) ---------- */
  applyRule(...args) { return RulesView.applyRule.apply(this, args); },
  renderCohortUi(...args) { return RulesView.renderCohortUi.apply(this, args); },
  cohortName(...args) { return RulesView.cohortName.apply(this, args); },
  renderRulesDrawer(...args) { return RulesView.renderRulesDrawer.apply(this, args); },
  ruleAdd(...args) { return RulesView.ruleAdd.apply(this, args); },
  patchComp(...args) { return RulesView.patchComp.apply(this, args); },

  openExceptionModal(...args) { return BagrutView.openExceptionModal.apply(this, args); },
  saveProfileException(...args) { return BagrutView.saveProfileException.apply(this, args); },
  clearProfileException(...args) { return BagrutView.clearProfileException.apply(this, args); },
  profTab(...args) { return ProfileView.profTab.apply(this, args); },

  /* ==================================================================
     פאנל 2 – בקרת קבוצות ושיבוצים
     ================================================================== */
  renderGroupsPanel(...args) { return GroupsView.renderGroupsPanel.apply(this, args); },
  renderGroupDeskPanel(...args) { return typeof GroupDeskView !== 'undefined' ? GroupDeskView.renderGroupDeskPanel.apply(this, args) : undefined; },
  renderAiPrivacyPanel() {
    const labels = { masterRoster: 'מצבת', groupsData: 'קבוצות', sadinData: 'ציונים שוטפים', bagrutData: 'בגרות' };
    setHtml('batchFreshness', Object.entries(labels).map(([key, label]) => {
      const info = Config.getFreshnessInfo(key);
      return `<span><strong>${E(label)}</strong><br>${E(info.dateTime || 'טרם נטען')}</span>`;
    }).join(''));
    this.renderBatchSummary();
    if ($('import-reconciliation')) Reconciliation.render(this, 'import-reconciliation', true);
    return AiPrivacyView.render.call(this);
  },
  visibleGroupCount(...args) { return GroupsView.visibleGroupCount.apply(this, args); },
  renderGroupsModeBar(...args) { return GroupsView.renderGroupsModeBar.apply(this, args); },
  renderAnomalyWorkspace(...args) { return GroupsView.renderAnomalyWorkspace.apply(this, args); },
  anomalyExportModel(...args) { return GroupsView.anomalyExportModel.apply(this, args); },
  sortAnomalyRows(...args) { return GroupsView.sortAnomalyRows.apply(this, args); },
  syncGroupsHeadHeight(...args) { return GroupsView.syncGroupsHeadHeight.apply(this, args); },
  openTargetGroupInspector(...args) { return GroupsView.openTargetGroupInspector.apply(this, args); },
  renderStudentMapPopover(...args) { return GroupsView.renderStudentMapPopover.apply(this, args); },
  studentMapModel(...args) { return GroupsView.studentMapModel.apply(this, args); },
  groupsRerender(...args) { return GroupsView.groupsRerender.apply(this, args); },
  scrollActiveGroup(...args) { return GroupsView.scrollActiveGroup.apply(this, args); },
  renderGroupsExplorer(...args) { return GroupsView.renderGroupsExplorer.apply(this, args); },
  renderGroupsStrip(...args) { return GroupsView.renderGroupsStrip.apply(this, args); },
  compositionText(...args) { return GroupsView.compositionText.apply(this, args); },
  groupListItem(...args) { return GroupsView.groupListItem.apply(this, args); },
  renderGroupDetail(...args) { return GroupsView.renderGroupDetail.apply(this, args); },
  flatNote(...args) { return GroupsView.flatNote.apply(this, args); },

  /* ==================================================================
     פאנל 3 – מוניטור ציונים שוטפים
     ================================================================== */
  renderSadinPanel(...args) { return SadinView.renderSadinPanel.apply(this, args); },
  sadinScore(...args) { return SadinView.sadinScore.apply(this, args); },
  sadinTip(...args) { return SadinView.sadinTip.apply(this, args); },
  renderSadinSheet(...args) { return SadinView.renderSadinSheet.apply(this, args); },
  setSadinColWidth(...args) { return SadinView.setSadinColWidth.apply(this, args); },
  bindSadinColResize(...args) { return SadinView.bindSadinColResize.apply(this, args); },
  sadinSortRows(...args) { return SadinView.sadinSortRows.apply(this, args); },
  renderSadinFlat(...args) { return SadinView.renderSadinFlat.apply(this, args); },
  renderAlerts(...args) { return SadinView.renderAlerts.apply(this, args); },
  openSadinAlerts(...args) { return SadinView.openSadinAlerts.apply(this, args); },
  showSadinPop(...args) { return SadinView.showSadinPop.apply(this, args); },
  hideSadinPop(...args) { return SadinView.hideSadinPop.apply(this, args); },
  generateAlerts(...args) { return SadinView.generateAlerts.apply(this, args); },
  showMissed(...args) { return SadinView.showMissed.apply(this, args); },

  /* ==================================================================
     פאנל 4 – כרטיס חניך 360°
     ================================================================== */
  profileSubjectUnits(...args) { return ProfileView.profileSubjectUnits.apply(this, args); },
  profileComponents(...args) { return ProfileView.profileComponents.apply(this, args); },
  profileList(...args) { return ProfileView.profileList.apply(this, args); },
  renderTrainee360Panel(...args) { return ProfileView.renderTrainee360Panel.apply(this, args); },
  renderProfileFinder(...args) { return ProfileView.renderProfileFinder.apply(this, args); },
  profileModeBadge(...args) { return ProfileView.profileModeBadge.apply(this, args); },
  renderTrainee360Inner(...args) { return ProfileView.renderTrainee360Inner.apply(this, args); },
  profileCurrentModel(...args) { return ProfileView.profileCurrentModel.apply(this, args); },
  currentCell(...args) { return ProfileView.currentCell.apply(this, args); },
  renderProfileKpis(...args) { return ProfileView.renderProfileKpis.apply(this, args); },
  navScrollTarget(...args) { return ProfileView.navScrollTarget.apply(this, args); },
  captureNavOrigin(...args) { return ProfileView.captureNavOrigin.apply(this, args); },
  openProfile(...args) { return ProfileView.openProfile.apply(this, args); },
  setProfile(...args) { return ProfileView.setProfile.apply(this, args); },
  profileStep(...args) { return ProfileView.profileStep.apply(this, args); },
  renderProfileNav(...args) { return ProfileView.renderProfileNav.apply(this, args); },
  profBack(...args) { return ProfileView.profBack.apply(this, args); },
  returnToOrigin(...args) { return ProfileView.returnToOrigin.apply(this, args); },
  scrollToTop(...args) { return ProfileView.scrollToTop.apply(this, args); },
  saveProfileField(...args) { return ProfileView.saveProfileField.apply(this, args); },
  renderProfile(...args) { return this.renderTrainee360Panel(...args); },

  NAV_LABELS: { overview: 'היום', bagrut: 'זכאות לבגרות', groups: 'שיבוצים לתיקון', groupDesk: 'שולחן קבוצות', tracking: 'סדין שכבתי', bagrutPrep: 'מיפוי מקצוע לבגרות', sadin: 'סדין ציונים שוטפים', profile: 'תיק חניך', settings: 'הגדרות ואיכות נתונים', aiPrivacy: 'יבוא נתונים', accommodations: 'התאמות' },

  /* ==================================================================
     פאנל 5 – הגדרות ומצבת חניכים
     ================================================================== */
  /** תתי-לשוניות ההגדרות: מציג חלונית אחת ומעדכן את מוני התגיות (דריסות שיוך, שאלונים שטרם שויכו) */
  renderSettingsNav(...args) { return RulesView.renderSettingsNav.apply(this, args); },
  renderSettingsPanel(...args) { return RulesView.renderSettingsPanel.apply(this, args); },
  rawLabel(...args) { return RulesView.rawLabel.apply(this, args); },
  effLabel(...args) { return RulesView.effLabel.apply(this, args); },
  ovCandidates(...args) { return RulesView.ovCandidates.apply(this, args); },
  ovSearchResults(...args) { return RulesView.ovSearchResults.apply(this, args); },
  ovCloseResults(...args) { return RulesView.ovCloseResults.apply(this, args); },
  ovSetHomeroom(...args) { return RulesView.ovSetHomeroom.apply(this, args); },
  ovSyncGrade(...args) { return RulesView.ovSyncGrade.apply(this, args); },
  ovSyncDefaultTrack(...args) { return RulesView.ovSyncDefaultTrack.apply(this, args); },
  renderRosterOverrides(...args) { return RulesView.renderRosterOverrides.apply(this, args); },
  renderHomeroomWorkspace(...args) { return RulesView.renderHomeroomWorkspace.apply(this, args); },
  ovSelect(...args) { return RulesView.ovSelect.apply(this, args); },
  openClassRoster(...args) { return RulesView.openClassRoster.apply(this, args); },
  classRosterApply(...args) { return RulesView.classRosterApply.apply(this, args); },

  bindRulesEvents(...args) { return RulesView.bindRulesEvents.apply(this, args); },

  bindEvents() {
    if (typeof AiAssistantView !== 'undefined') AiAssistantView.init(this);
    if (typeof TrackingView !== 'undefined') TrackingView.bind(this, document);
    on('headerCloudStatus', 'click', () => {
      const cloud = this.cloudService(), kind = cloud.status.kind;
      if (kind === 'fatal') this.openCloudFatal();
      else if (kind === 'conflict') this.openCloudConflict();
      else if (kind === 'auth' || kind === 'locked') this.openCloudAccess();
      else if (kind === 'offline' || kind === 'error') cloud._retryNow();
    });
    on('headerCloudStatus', 'mouseenter', () => this.renderCloudAccess());
    on('cloudFatalClose', 'click', () => { $('cloudFatal').hidden = true; });
    on('cloudAccessRetry', 'click', () => this.syncCloudAccess());
    on('cloudAccessSettings', 'click', () => {
      if (!this.cloudService().isAdmin()) return;
      $('cloudAccessDialog').hidden = true;
      this.state.settingsView = 'system';
      this.dirty.add('settings');
      this.showTab('settings');
    });
    const editActions = new Set(['ovSave', 'ovRemove', 'ovClearAll', 'excModalSave', 'excModalClear',
      'ruleRemove', 'compAdd', 'compRemove', 'qRemove', 'rulesDraftSave', 'rulesDraftDiscard', 'calibDelete', 'refCatalogUpload', 'refCatalogReset', 'formSubmit', 'deleteRoster',
      'clearPanel', 'clearSadinGrade', 'quarantineClear', 'bagrutPin', 'accomClustersReset',
      'hrAddClass', 'hrDeleteGhostClass', 'hrAddStudent', 'hrBatchApply', 'hrAssignSelectedToClass',
      'hrHideSelected', 'hrHideStudent', 'hrRestoreStudent', 'anomalyTransfer', 'anomalyDismiss',
      'ovPulseToggleDone']);
    const editChanges = new Set(['backupImport', 'gradeCohort', 'compEnabled', 'compName', 'compCodes', 'compWeight',
      'compInternal', 'compOptional', 'compExtraUnits', 'compGrade', 'compMagen', 'ruleToggle', 'clauseUnits', 'clauseCodes',
      'clauseKeywords', 'clauseMajorNames', 'internalGrade',
      'clauseGrade', 'gateToggle', 'gateUnits', 'qName', 'qGrade', 'specialEd', 'classMove', 'classTrack',
      'hrClassReview', 'accomClusterSetting', 'ovPulseAutoHide']);
    const editIds = new Set(['ruleCompEnabled', 'ruleCompPoints', 'ruleCompMin',
      'ruleCompMax', 'ruleCompCount', 'ruleCompExcluded', 'ruleParamPass', 'ruleParamBorderline',
      'ruleParamMagen']);
    const originalControls = new WeakMap();
    const isEditControl = el => el && (editIds.has(el.id) || editChanges.has(el.dataset.chg));
    const rememberControl = e => {
      const el = e.target;
      if (isEditControl(el)) originalControls.set(el, { value: el.value, checked: el.checked });
    };
    document.addEventListener('focusin', rememberControl, true);
    document.addEventListener('pointerdown', rememberControl, true);
    document.addEventListener('change', e => {
      const el = e.target;
      if (!isEditControl(el)) return;
      if (this.requireEdit()) {
        originalControls.set(el, { value: el.value, checked: el.checked });
        return;
      }
      const original = originalControls.get(el);
      if (original) { el.value = original.value; el.checked = original.checked; }
      else if (el.closest('#rulesDrawer')) this.renderRulesDrawer();
      e.preventDefault(); e.stopImmediatePropagation();
    }, true);
    document.addEventListener('submit', e => {
      if (e.target.id === 'ovForm' && !this.requireEdit()) { e.preventDefault(); e.stopImmediatePropagation(); }
    }, true);
    document.addEventListener('click', e => {
      const el = e.target.closest && e.target.closest('[data-act], [data-upload], [data-rule-add], #rulesReset, #btnClearData, #btnResetConfig');
      if (!el) return;
      if (!(el.dataset.upload || el.dataset.ruleAdd || editActions.has(el.dataset.act) ||
        ['rulesReset', 'btnClearData', 'btnResetConfig'].includes(el.id))) return;
      if (!this.requireEdit()) { e.preventDefault(); e.stopImmediatePropagation(); }
    }, true);
    /* תפיסה בשלב ה-capture: האפליקציה שולטת בטאבים, בהעלאה ובמגירה ואינה תלויה בסקריפט מעטפת */
    document.addEventListener('click', e => {
      if (this.state.bagrut.export30Open && !(e.target.closest && e.target.closest('.bagrut-export-control'))) {
        BagrutView.exportTargets30Close.call(this);
      }
      /* לחיצה מחוץ לחלונית "מפת שיבוצים" סוגרת אותה; לחיצה בתוך מודאל (השוואת קבוצות) או על כפתור הפתיחה אינה סוגרת */
      if (this.state.studentMapTz && !(e.target.closest && e.target.closest('.student-map-popover, #modal-root, #mappingModal, [data-act="studentMap"], [data-act="studentMapReview"]'))) {
        GroupsView.closeStudentMap.call(this, false);
      }
      if (this.state.hrOpenClass && !(e.target.closest && e.target.closest('#hrClassPopover, #modal-root, #mappingModal, [data-act="hrOpenClass"], #hrBankCard'))) {
        RulesView.closeHomeroomClassPopover.call(this, false);
      }
      const tab = e.target.closest('[data-tab]');
      if (tab) {
        e.stopPropagation();
        const fromTrackingDrill = this.state.tracking.origin === 'weakness';
        if (typeof TrackingView !== 'undefined') TrackingView.clearOrigin(this);
        const key = this.screenKey(tab.dataset.tab, tab.dataset.sadinMode);
        if (key === 'overview') this.rememberScreenFilters();
        else if (SCREEN_FILTER_KEYS.includes(key)) this.switchScreenFilters(key, fromTrackingDrill);
        if (tab.dataset.sadinMode) return SadinView.sadinMode.call(this, { dataset: { mode: tab.dataset.sadinMode } }, true);
        if (tab.dataset.tab === 'bagrut') {
          Object.assign(this.state.bagrut, { drill: 'all', targets: false, chip: 'all', overviewEntry: false, whatifEntry: false });
          this.dirty.add('bagrut');
        }
        if (tab.dataset.tab === 'settings') {
          this.state.settingsView = 'overrides';
          this.dirty.add('settings');
        }
        if (tab.dataset.tab === 'profile') {
          this.state.navOrigin = null;
          this._histPushed = false;
          this.state.profileTz = null;
          this.state.profile.searchQuery = '';
          this.state.profile.searchClass = 'all';
          this.dirty.add('profile');
        }
        this.showTab(tab.dataset.tab);
        return;
      }
      const up = e.target.closest('[data-upload]');
      if (up) { e.stopPropagation(); e.preventDefault(); this.pickFile(up.dataset.upload); return; }
    }, true);
    document.addEventListener('change', e => {
      const inp = e.target.closest && e.target.closest('[data-file-input]');
      if (!inp) return;
      e.stopPropagation();
      /* העתקת הרשימה לפני איפוס השדה: איפוס ה-value מרוקן את ה-FileList */
      const files = [...(inp.files || [])];
      const key = inp.dataset.fileInput;
      inp.value = '';
      this.handleFiles(key, files);
    }, true);
    window.addEventListener('sd:file-selected', e => this.handleFiles(e.detail.key, e.detail.files || [e.detail.file]));
    window.addEventListener('sd:rules-changed', () => {
      if (this._batchRunning) return;
      if (typeof RulesView !== 'undefined' && typeof RulesView.syncDraftFromConfig === 'function') RulesView.syncDraftFromConfig();
      Store.refresh();
      SignalEngine.invalidate();
      this.evals.clear();
      TABS.forEach(t => this.dirty.add(t));
      if (this.state.tab === 'settings') {
        this.schedule(() => {
          this.renderChrome();
          if (typeof this.renderRulesDrawer === 'function') this.renderRulesDrawer();
        });
      } else {
        this.schedule(() => this.invalidateAll());
      }
    });
    on('batchSummary', 'change', e => {
      const index = e.target.dataset.batchType;
      if (index === undefined || !this._batchItems || !this._batchItems[index]) return;
      this._batchItems[index].type = e.target.value;
      this.renderBatchSummary();
      const select = document.querySelector(`[data-batch-type="${index}"]`);
      if (select) select.focus();
    });
    window.addEventListener('resize', () => { this.syncGroupsHeadHeight(); this.fitTables(); });
    if (window.ResizeObserver) {
      const ro = new ResizeObserver(() => this.fitTables());
      ['globalFilterBar', 'brandBanner'].forEach(id => { const el = $(id); if (el) ro.observe(el); });
    }
    window.addEventListener('sd:exceptions-changed', () => { SignalEngine.invalidate(); this.schedule(() => this.invalidateAll()); });
    this.bindSadinColResize();

    /* סינון גלובלי */
    on('fGrade', 'change', e => this.changeGradeFilter(e.target.value));
    on('fHomeroom', 'change', e => { this.state.filters.cls = e.target.value; this.onFilterChange(); });
    on('fTrack', 'change', e => { this.state.filters.track = e.target.value; this.onFilterChange(); });
    on('fClear', 'click', () => this.resetFilters(this.state.tab === 'bagrut'));
    on('bagrutSubjectDrillSelect', 'change', e => BagrutView.bagrutSubjectChange.call(this, e.target.value));
    on('sadinFilterSelect', 'change', e => {
      this.state.sadin.strip = e.target.value;
      this.dirty.add('sadin'); this.renderTab('sadin');
    });

    this.bindRulesEvents();

    /* קבוצות */
    on('groupSubjectSelect', 'change', e => GroupsView.groupSubjectChange.call(this, e.target.value));
    on('groupTeacherSelect', 'change', e => GroupsView.groupTeacherChange.call(this, e.target.value));
    /* ציונים שוטפים */
    on('sadinSubjectSelect', 'change', e => SadinView.sadinSubjectChange.call(this, e.target.value));
    on('sadinTeacherSelect', 'change', e => SadinView.sadinTeacherChange.call(this, e.target.value));

    /* כרטיס חניך */
    on('profSelect', 'change', e => this.setProfile(e.target.value));

    /* דפדוף חצים ב-RTL במפת השיבוצים (חץ שמאלה = הבא, חץ ימינה = הקודם) ו-Esc לסגירה */
    document.addEventListener('keydown', e => {
      if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && this.state.studentMapTz) {
        if (e.target.closest?.('dialog[open]')) return;
        const mapping = $('mappingModal');
        const modalOpen = !!($('modal-root') && $('modal-root').children.length) || !!(mapping && !mapping.classList.contains('hidden'));
        if (modalOpen) return;
        const tag = e.target?.tagName;
        if (/^(INPUT|SELECT|TEXTAREA)$/.test(tag) || e.target?.isContentEditable) return;
        e.preventDefault();
        GroupsView.studentMapStep.call(this, e.key === 'ArrowLeft' ? 1 : -1);
        return;
      }
      if (e.key !== 'Escape') return;
      if (e.target.closest?.('dialog[open]')) return;
      if (typeof GroupDeskView !== 'undefined' && GroupDeskView.Dialog && GroupDeskView.Dialog.isOpen()) return;
      if (this.state.bagrut.export30Open) {
        BagrutView.exportTargets30Close.call(this, true);
        e.preventDefault(); e.stopPropagation();
        return;
      }
      const mapping = $('mappingModal');
      const modalOpen = !!($('modal-root') && $('modal-root').children.length) || !!(mapping && !mapping.classList.contains('hidden'));
      /* Esc סוגר קודם מודאל פתוח (למשל השוואת קבוצות מעל המפה), ורק אחריו את חלונית "מפת שיבוצים" או חלונית כיתת אם */
      if (this.state.studentMapTz && !modalOpen) {
        GroupsView.closeStudentMap.call(this, true);
        e.preventDefault(); e.stopPropagation();
        return;
      }
      if (this.state.hrOpenClass && !modalOpen) {
        RulesView.closeHomeroomClassPopover.call(this, true);
        e.preventDefault(); e.stopPropagation();
        return;
      }
      if (this.state.bagrut.drawerTz && !modalOpen) {
        BagrutView.bagrutDrawerClose.call(this, true);
        e.preventDefault(); e.stopPropagation();
        return;
      }
      if (this.state.tab === 'sadin' && this.state.sadin.mode !== 'full' && !modalOpen &&
          (this.state.sadin.weakStudentTz || this.state.sadin.weakDisconnectedOpen || this.state.sadin.weakInfoOpen)) {
        SadinView.weakCloseOverlays.call(this);
        e.preventDefault(); e.stopPropagation();
        return;
      }
      const active = document.activeElement;
      const typing = !!active && (/^(INPUT|SELECT|TEXTAREA)$/.test(active.tagName) || active.isContentEditable);
      this.closeModal(); this.hideMxPop(); this.hideSadinPop();
      if (this.state.tab === 'profile' && this.state.navOrigin && !modalOpen && !typing) this.profBack();
    }, true);
    window.addEventListener('popstate', () => { if (this.state.tab === 'profile' && this.state.navOrigin) this.returnToOrigin(); });
    /* חלון הפירוט של גיליון השליטה: ריחוף / מיקוד מקלדת זמניים, לחיצה מקבעת */
    const mxEl = e => e.target.closest && e.target.closest('[data-act="mxPop"]');
    document.addEventListener('mouseover', e => { const el = mxEl(e); if (el && !el.contains(e.relatedTarget) && !this._mxPinned) this.showMxPop(el, false); });
    document.addEventListener('mouseout', e => {
      const el = mxEl(e);
      if (el && !el.contains(e.relatedTarget) && !this._mxPinned && this._mxTrigger === el && !el.contains(document.activeElement)) {
        const focused = document.activeElement && document.activeElement.closest('[data-act="mxPop"]');
        if (focused) this.showMxPop(focused, false); else this.hideMxPop();
      }
    });
    document.addEventListener('focusin', e => { const el = mxEl(e); if (el && !this._mxPinned) this.showMxPop(el, false); });
    document.addEventListener('focusout', e => {
      const el = mxEl(e);
      if (el && !el.contains(e.relatedTarget) && !this._mxPinned && this._mxTrigger === el && !el.matches(':hover')) this.hideMxPop();
    });
    document.addEventListener('keydown', e => {
      const el = mxEl(e);
      if (el && e.target === el && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault(); this.acts.mxPop.call(this, el);
      }
    });
    document.addEventListener('click', e => { const pop = $('mxPop'); if (!mxEl(e) && (!pop || !pop.contains(e.target))) this.hideMxPop(); });
    document.addEventListener('scroll', e => { const pop = $('mxPop'); if (!pop || !pop.contains(e.target)) this.hideMxPop(); }, true);
    window.addEventListener('resize', () => this.hideMxPop());
    const sadinEl = e => e.target.closest && e.target.closest('[data-act="sadinPop"]');
    document.addEventListener('mouseover', e => { const el = sadinEl(e); if (el && !this._sadinPinned) this.showSadinPop(el, false); });
    document.addEventListener('mouseout', e => { const el = sadinEl(e); if (el && !el.contains(e.relatedTarget) && !this._sadinPinned) this.hideSadinPop(); });
    document.addEventListener('focusin', e => { const el = sadinEl(e); if (el && !this._sadinPinned) this.showSadinPop(el, false); });
    document.addEventListener('focusout', e => { if (sadinEl(e) && !this._sadinPinned) this.hideSadinPop(); });
    document.addEventListener('click', e => { const pop = $('sadinPop'); if (!sadinEl(e) && (!pop || !pop.contains(e.target))) this.hideSadinPop(); });
    document.addEventListener('scroll', e => { const pop = $('sadinPop'); if (!pop || !pop.contains(e.target)) this.hideSadinPop(); }, true);
    document.addEventListener('click', e => {
      const add = e.target.closest('[data-rule-add]');
      if (add) return this.ruleAdd(add.dataset.ruleAdd);
      const sv = e.target.closest('[data-sview]');
      if (sv) {
        this.state.sadin.view = sv.dataset.sview;
        this.dirty.add('sadin');
        return this.renderTab('sadin');
      }
      const el = e.target.closest('[data-act]');
      const fn = el && this.acts[el.dataset.act];
      if (fn) fn.call(this, el, e);
    });
    document.addEventListener('change', e => {
      if (e.target.id === 'alertBy' || e.target.id === 'alertInitials') {
        if (e.target.id === 'alertBy') this.state.sadin.alertBy = e.target.value;
        else this.state.sadin.initials = e.target.checked;
        this.alertOut = [];
        this.renderAlerts();
      }
      const el = e.target.closest && e.target.closest('[data-chg]');
      const fn = el && this.chgs[el.dataset.chg];
      if (fn) fn.call(this, el, e);
    });
    document.addEventListener('input', e => {
      if (e.target.id !== 'accomSearch') return;
      Object.assign(this.state.accommodations, { query: e.target.value, selectedTz: '', active: -1, open: true });
      this.renderAccommodationsResults();
    });
    document.addEventListener('keydown', e => {
      if (e.target.id === 'accomSearch') AccommodationsView.searchKeydown.call(this, e);
    });
  },

  /** הגדרת חנ"מ של כיתה משפיעה על מסלולים וחישובי הזכאות */
  afterClassSettingChange(...args) { return RulesView.afterClassSettingChange.apply(this, args); },

  cloudService() { return CloudSync; },
  confirmAction(message) { return confirm(message); },
  promptAction(message) { return prompt(message); },
  renderSync(...args) { return RulesView.renderSync.apply(this, args); },
  renderCloudCard(...args) { return RulesView.renderCloudCard.apply(this, args); },
  renderCloudAuth(...args) { return RulesView.renderCloudAuth.apply(this, args); },
  cloudRefresh(...args) { return RulesView.cloudRefresh.apply(this, args); },
  renderAccommodations(...args) { return AccommodationsView.render.apply(this, args); },
  renderAccommodationsResults(...args) { return AccommodationsView.renderResults.apply(this, args); },

  CALIB_ORDER: ['עברית', 'היסטוריה', 'אזרחות', 'תנ"ך', 'ספרות', 'אנגלית', 'מתמטיקה'],

  calibModel(...args) { return RulesView.calibModel.apply(this, args); },
  unrecognizedCodes(...args) { return RulesView.unrecognizedCodes.apply(this, args); },
  renderCalibration(...args) { return RulesView.renderCalibration.apply(this, args); },
  openCalibModal(...args) { return RulesView.openCalibModal.apply(this, args); },
  calibDetach(...args) { return RulesView.calibDetach.apply(this, args); },
  calibSave(...args) { return RulesView.calibSave.apply(this, args); },
  afterRulesEdit(...args) { return RulesView.afterRulesEdit.apply(this, args); },

  acts: {
    dismissReconciliation() {
      Reconciliation.dismiss(this);
      Reconciliation.render(this, 'import-reconciliation', true);
      Reconciliation.render(this, 'groups-reconciliation', false);
    },
    accomClustersReset(el, event) {
      event.preventDefault();
      if (!Object.keys(Config.data.accommodationClusters).length ||
          !this.confirmAction('לבטל את כל השיוכים הידניים ולחזור לברירות המחדל?')) return;
      const result = Config.resetAccommodationClusters();
      if (!result.ok) this.toast(result.error, 'error');
      this.renderRulesDrawer();
      this.dirty.add('accommodations');
      if (this.state.tab === 'accommodations') this.renderAccommodations();
      if (typeof CloudSync !== 'undefined' && typeof CloudSync._queueAccommodationsPortal === 'function') {
        CloudSync._queueAccommodationsPortal();
      }
    },
    startBatch() { return this.startBatch(); },
    cancelBatch() {
      if (this.busy) return;
      this._batchItems = [];
      this._batchFinished = false;
      this.renderBatchSummary();
      document.querySelector('[data-upload="batch"]')?.focus();
    },
    removeBatchFile(el) {
      if (this.busy || this._batchFinished) return;
      const index = Number(el.dataset.index);
      if (!Number.isInteger(index) || index < 0 || index >= (this._batchItems || []).length) return;
      this._batchItems.splice(index, 1);
      this.renderBatchSummary();
      const next = Math.min(index, this._batchItems.length - 1);
      (document.querySelector(`[data-act="removeBatchFile"][data-index="${next}"]`) ||
        document.querySelector('[data-upload="batch"]'))?.focus();
    },
    aipColumn(el) { return AiPrivacyView.toggleColumn.call(this, el); },
    aipDownload() { return AiPrivacyView.download.call(this); },
    aipPrompt() { return AiPrivacyView.copyPrompt.call(this); },
    aipCopy() { return AiPrivacyView.copyNames.call(this); },
    aipClear() { return AiPrivacyView.clear.call(this); },
    cloudSave(...args) { return RulesView.cloudSave.apply(this, args); },
    cloudPull(...args) { return RulesView.cloudPull.apply(this, args); },
    cloudResolveRemote(...args) { return RulesView.cloudResolveRemote.apply(this, args); },
    cloudResolveLocal(...args) { return RulesView.cloudResolveLocal.apply(this, args); },
    cloudJoinLink(...args) { return RulesView.cloudJoinLink.apply(this, args); },
    cloudTeamLoad(...args) { return RulesView.cloudTeamLoad.apply(this, args); },
    cloudTeamAdd(...args) { return RulesView.cloudTeamAdd.apply(this, args); },
    cloudTeamRemove(...args) { return RulesView.cloudTeamRemove.apply(this, args); },
    cloudTeamRole(...args) { return RulesView.cloudTeamRole.apply(this, args); },
    cloudAccommodationsSave(...args) { return AccommodationsView.cloudAccommodationsSave.apply(this, args); },
    accomToggleSource() { return AccommodationsView.toggleSource.call(this); },
    vault30Toggle() {
      if (typeof Vault30 === 'undefined') return;
      Vault30.useVault30 = !Vault30.useVault30;
    },
    vault30OpenImport() {
      this.showTab('aiPrivacy');
      const card = $('vault30ImportCard');
      if (card && typeof card.scrollIntoView === 'function') {
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    },
    cloudSecretarySave(...args) { return RulesView.cloudSecretarySave.apply(this, args); },
    accomSearchPick(el) { AccommodationsView.selectTrainee.call(this, el.dataset.tz); },
    accomSearchClear() {
      Object.assign(this.state.accommodations, { query: '', selectedTz: '', active: -1, open: false });
      const input = $('accomSearch');
      if (input) { input.value = ''; input.focus(); }
      this.renderAccommodationsResults();
    },
    accomMode(el) { this.state.accomReport.mode = el.dataset.value; this.renderAccommodations(); },
    accomRefresh() {
      const cloud = this.cloudService();
      Accommodations.refresh(cloud)
        .then(async () => {
          if (Accommodations.state.error || !Accommodations.state.configured) return;
          if (cloud && typeof cloud.refreshAccommodationsPortal === 'function') {
            try {
              await cloud.refreshAccommodationsPortal({ explicit: true });
            } catch (err) {
              console.error('Accommodations portal refresh after sheet sync failed:', err);
              this.toast('ההתאמות נטענו, אך עדכון דף ההתאמות לצוות נכשל: ' + (err?.message || err), 'error');
              return;
            }
          }
          this.toast('ההתאמות עודכנו — גם בדף לצוות', 'ok');
        })
        .catch(e => this.toast(e.message, 'error'));
    },
    accomCopyPortalLink(el) {
      const url = new URL('accommodations.html', location.href).href;
      const copyDone = navigator.clipboard && navigator.clipboard.writeText
        ? navigator.clipboard.writeText(url).then(() => true).catch(() => false)
        : Promise.resolve(true);
      copyDone.then(ok => {
        if (ok && el && typeof UiMicro !== 'undefined') UiMicro.flashSent(el, 'הועתק ✓');
      });
      if (typeof CloudSync !== 'undefined' && typeof CloudSync.refreshAccommodationsPortal === 'function') {
        copyDone.then(() => CloudSync.refreshAccommodationsPortal({ explicit: true }))
          .then(snap => {
            if (snap) this.toast('קישור דף ההתאמות לצוות הועתק והנתונים עודכנו בענן', 'ok');
            else this.toast('קישור דף ההתאמות לצוות הועתק', 'ok');
          })
          .catch(err => {
            console.error('Accommodations portal refresh failed:', err);
            this.toast('קישור דף ההתאמות לצוות הועתק, אך עדכון הענן נכשל: ' + (err?.message || err), 'error');
          });
      } else {
        copyDone.then(() => this.toast('קישור דף ההתאמות לצוות הועתק', 'ok'));
      }
    },
    accomPrintReport() { AccommodationsView.printReport.call(this); },
    accomPrintProfile(el) { AccommodationsView.printProfile.call(this, el); },
    profileSection(el) {
      const next = el.dataset.profileTab || el.dataset.tab || (el.dataset.section === 'accommodations' ? 'accommodations' : 'current');
      ProfileView.selectMainTab.call(this, next);
    },
    profileMainTab(el) { ProfileView.selectMainTab.call(this, el.dataset.profileTab); },
    profileBagrutMode(el) { ProfileView.setBagrutMode.call(this, el.dataset.mode); },
    profFindAnother() { ProfileView.openFinder.call(this); },
    profPickStudent(el) { ProfileView.pickStudent.call(this, el.dataset.tz); },
    profPrev() { this.profileStep(-1); },
    profNext() { this.profileStep(1); },
    cloudGoogleSignOut(...args) { return RulesView.cloudGoogleSignOut.apply(this, args); },
    backupExport(...args) { return RulesView.backupExport.apply(this, args); },
    cloudWipeLocal(...args) { return RulesView.cloudWipeLocal.apply(this, args); },
    newYearOpen(...args) { return RulesView.newYearOpen.apply(this, args); },
    newYearConfirm(...args) { return RulesView.newYearConfirm.apply(this, args); },
    calibAdd(...args) { return RulesView.calibAdd.apply(this, args); },
    refCatalogUpload(...args) { return RulesView.refCatalogUpload.apply(this, args); },
    refCatalogReset(...args) { return RulesView.refCatalogReset.apply(this, args); },
    calibAssign(...args) { return RulesView.calibAssign.apply(this, args); },
    bagrutAssignQuestionnaire(el) {
      const t = Store.trainees.get(el.dataset.tz), code = el.dataset.code;
      const attempt = t && Store.attemptsOf(t.tz).find(a => String(a.code) === code && !BagrutFacts.isNonBagrut(a));
      if (!attempt || this.calibModel(Config.rulesForGrade(t.gradeKey)).some(row => row.code === code))
        return this.toast('השאלון אינו זמין לשיוך. יש לרענן את התצוגה.', 'warn');
      this.openCalibModal(null, { code, name: attempt.subject || '', grade: t.gradeKey });
    },
    calibEdit(...args) { return RulesView.calibEdit.apply(this, args); },
    calibDelete(...args) { return RulesView.calibDelete.apply(this, args); },

    modalBackdrop(el, e) { if (e.target === el) this.closeModal(); },
    mxPop(el) { return BagrutView.mxPop.call(this, el); },
    openBagrutGrade12(el) { return BagrutView.openBagrutGrade12.call(this, el); },
    bagrutWorkSort(el) { return BagrutView.workSort.call(this, el); },
    bagrutWorkSelect(el) { return BagrutView.workSelect.call(this, el); },
    bagrutWorkStep(el) { return BagrutView.workStep.call(this, el); },
    bagrutWorkGrade12() { return BagrutView.workGrade12.call(this); },
    closeModal() { this.closeModal(); },
    sadinAlerts() { this.openSadinAlerts(); },
    trackingAlerts() {
      this.alertOut = [];
      this.openSadinAlerts(null, TrackingView.model(this).students);
    },
    weaknessTracking(el) { TrackingView.openFromWeakness(this, el); },
    trackingBack() { TrackingView.returnToWeakness(this); },
    sadinMode(el) { return SadinView.sadinMode.call(this, el); },
    weakSetCareLens(el) { return SadinView.weakSetCareLens.call(this, el); },
    weakPickClass(el) { return SadinView.weakPickClass.call(this, el); },
    weakStudentFilter(el) { return SadinView.weakStudentFilter.call(this, el); },
    weakPickStudent(el) { return SadinView.weakPickStudent.call(this, el); },
    weakCloseDetail() { return SadinView.weakCloseDetail.call(this); },
    weakToggleShowAll() { return SadinView.weakToggleShowAll.call(this); },
    weakToggleDisconnected() { return SadinView.weakToggleDisconnected.call(this); },
    weakToggleInfo() { return SadinView.weakToggleInfo.call(this); },
    sadinSelectCell(el) { return SadinView.selectWeakness.call(this, el); },
    sadinCellEligibility(el) { return SadinView.openWeaknessEligibility.call(this, el); },
    sadinCellSheet(el) { return SadinView.openWeaknessSheet.call(this, el); },
    sadinColumnFilter(el, e) { return SadinView.openColumnFilter.call(this, el, e); },
    sadinRemoveFilter(el) { return SadinView.removeSheetFilter.call(this, el); },
    sadinClearAll() { return SadinView.clearSheetFilters.call(this); },
    sadinFlagFilter(el) { return SadinView.flagFilter.call(this, el); },
    sadinCellAlerts(el) { return SadinView.openWeaknessAlerts.call(this, el); },
    generateAlerts() { this.generateAlerts(); },
    sadinPop(el) {
      if (this._sadinPinned === el) this.hideSadinPop();
      else this.showSadinPop(el, true);
    },
    goSettings() { this.state.settingsView = 'overrides'; this.dirty.add('settings'); this.showTab('settings'); },
    openDataTools() {
      this.showTab('aiPrivacy');
    },
    openDataQuality() {
      if (!this.cloudService().isAdmin()) {
        this.toast('אבחון נתונים זמין למנהלי מערכת בלבד', 'warn');
        return;
      }
      this.state.settingsView = 'system';
      this.state.diagnosticsOpen = true;
      this.dirty.add('settings');
      this.showTab('settings');
      RulesView.renderDiagnosticsHeader.call(this);
      const report = $('diagnosticsAccordion') || $('qualityDetails');
      if (report && report.scrollIntoView) report.scrollIntoView({ block: 'start' });
    },
    toggleDiagnostics(...args) { return RulesView.toggleDiagnostics.apply(this, args); },
    settingsView(...args) { return RulesView.settingsView.apply(this, args); },
    quarantineClear(...args) { return RulesView.quarantineClear.apply(this, args); },
    quarantineAudit(...args) { return RulesView.quarantineAudit.apply(this, args); },
    quarantineFilter(...args) { return RulesView.quarantineFilter.apply(this, args); },
    openQuarantine(...args) { return RulesView.openQuarantine.apply(this, args); },

    sgPick(el) { this.pickSuggestion(+el.dataset.i); },
    searchClear() { this.clearSearch(); },
    sgOpenGroup(el) { this.selectGroup(el.dataset.id); },
    /** ניווט מכרטיסי חדר הבקרה ללשונית מסוננת מראש */
    ovGo(el) {
      const { go, chip, strip, view, scope, grade, subject, prepFilter } = el.dataset;
      this._ovPulsePopoverOpen = false;
      this.rememberScreenFilters();
      this.resetOverviewDrillFilters();
      if (go === 'bagrutPrep') {
        const targetGrade = grade || (typeof TrackingView !== 'undefined' && typeof TrackingView.resolveGrade === 'function'
          ? TrackingView.resolveGrade('all') : 'יב');
        this.state.filters.grade = targetGrade;
        this.state.filters.cls = 'all';
        this.syncFilters();
        const nextFilters = prepFilter && prepFilter !== 'all' ? [prepFilter] : [];
        Object.assign(this.state.tracking, {
          viewMode: 'subjectPrep',
          mode: 'prep',
          prepSubject: subject || '',
          prepLevel: 'all',
          prepGroupId: 'all',
          prepFilters: nextFilters,
          prepFilter: nextFilters.length === 1 ? nextFilters[0] : 'all',
          _prepSyncKey: '',
          prepCurrentExpanded: false,
          bagrutExpanded: [],
          sort: 'prepCurrent',
          sortDir: 'asc'
        });
        this._trackingReturnTab = 'overview';
        this.dirty.add('bagrutPrep');
      }
      if (go === 'bagrut') {
        Object.assign(this.state.bagrut, { chip: chip || 'all', drill: 'all', targets: false, overviewEntry: true, whatifEntry: false,
          sim100: false, ignoreInternals: false, drillSim: null, onlyPending: false, readinessClass: '', readinessFilter: 'all' }); this.dirty.add('bagrut');
        if (chip === 'attention') {
          this.state.bagrutScope = this.scopeOfGrade(this.state.filters.grade);
          this.state.bagrutScopeSet = true;
        }
        /* "כל השכבות" מכרטיס כללי אינו מבטל שכבה שנבחרה במפורש בסינון העליון */
        if (chip !== 'attention' && scope && (scope !== 'all' || this.state.filters.grade === 'all')) { this.applyBagrutScope(scope); this.alertOut = []; }
      }
      if (go === 'sadin') {
        SadinView.resetCareLens.call(this);
        if (el.dataset.class) {
          this.state.filters.cls = el.dataset.class;
          const parsedGrade = Util.parseClass('', el.dataset.class).gradeKey;
          this.state.filters.grade = parsedGrade || 'all';
        } else {
          this.state.filters.grade = 'all';
          this.state.filters.cls = 'all';
        }
        this.syncFilters();
        Object.assign(this.state.sadin, {
          strip: strip || 'all', mode: !strip || strip === 'all' ? 'early' : 'full', groupId: '', columnFilters: {}, averageFilter: 'all',
          subject: 'all', teacher: 'all', weakLens: 'students', weakClassKey: el.dataset.class || '', weakSubjectKey: '',
          weakSubjectKind: 'all', weakStudentFilter: 'all', weakStudentTz: null
        });
        this.alertOut = []; this.dirty.add('sadin');
      }
      if (go === 'groups') {
        this.state.filters.grade = 'all';
        this.state.filters.cls = 'all';
        this.syncFilters();
        Object.assign(this.state.groups, { subject: 'all', teacher: 'all' });
        Object.assign(this.state, {
          groupsViewMode: view === 'explorer' ? 'explorer' : 'anomalies',
          anomalyCategoryFilter: el.dataset.cat || 'all',
          anomalySubject: el.dataset.subject || 'all',
          overviewAllAnomalies: !el.dataset.cat
        });
        this.dirty.add('groups');
      }
      this.showTab(go);
      if (go === 'bagrutPrep') this._trackingReturnTab = 'overview';
    },
    ovPulseTogglePopover() {
      this._ovPulsePopoverOpen = !this._ovPulsePopoverOpen;
      this.renderOverviewPanel();
    },
    ovPulseClosePopover() {
      this._ovPulsePopoverOpen = false;
      this.renderOverviewPanel();
    },
    ovPulseToggleDone(el) {
      const { grade, subject } = el.dataset;
      if (!grade || !subject) return;
      const res = Config.toggleReadinessDone(grade, subject);
      if (res && !res.ok && res.error) { this.toast(res.error, 'error'); return; }
      this._ovPulsePopoverOpen = true;
      this.renderOverviewPanel();
    },
    ovCompletion(el) {
      this.rememberScreenFilters();
      this.resetOverviewDrillFilters();
      if (this.state.filters.grade === 'all') this.applyBagrutScope(el.dataset.scope);
      Object.assign(this.state.bagrut, { chip: 'completion', drill: 'all', targets: false, readinessClass: '', readinessFilter: 'all', overviewEntry: true, whatifEntry: el.dataset.simulation === 'true', drillSim: { fullMode: true, ignoreInternals: false, useCurrent: false } });
      this.dirty.add('bagrut');
      this.showTab('bagrut');
      if (el.dataset.simulation === 'true') {
        const simulation = $('bagrutSimulation');
        if (simulation) simulation.open = true;
      }
    },
    ovHotspot(el) {
      this.rememberScreenFilters();
      this.resetOverviewDrillFilters();
      SadinView.resetCareLens.call(this);
      if (el.dataset.class) {
        this.state.filters.cls = el.dataset.class;
        this.syncFilters();
      }
      Object.assign(this.state.sadin, {
        mode: 'early', strip: 'all', subject: 'all', teacher: 'all',
        weakLens: 'students',
        weakClassKey: el.dataset.class || '',
        weakSubjectKey: '',
        weakGroupKey: '',
        weakSubjectKind: 'all', weakStudentFilter: 'all', weakStudentTz: null,
        cell: { cls: el.dataset.class, subject: el.dataset.subject }
      });
      this.alertOut = [];
      this.dirty.add('sadin');
      this.showTab('sadin');
    },
    ovReadiness(el) {
      this.rememberScreenFilters();
      this.resetOverviewDrillFilters();
      if (this.state.filters.grade === 'all') this.applyBagrutScope(el.dataset.scope);
      Object.assign(this.state.bagrut, { drill: el.dataset.sel, chip: 'all', targets: false, onlyPending: true, readinessClass: '', readinessFilter: 'all', mxSort: 'current', mxDir: 1, overviewEntry: true, whatifEntry: false, drillSim: { fullMode: true, ignoreInternals: false, useCurrent: true } });
      this.dirty.add('bagrut');
      this.showTab('bagrut');
    },
    ovClass(el) {
      const f = this.state.filters, key = el.dataset.class;
      f.cls = f.cls === key ? 'all' : key;
      this.onFilterChange();
    },
    /** איפוס מהתג הפעיל בחדר הבקרה: מכיתה חזרה לכל השכבה, או משכבה לכל השכבות */
    ovScopeReset(el) {
      const f = this.state.filters;
      if (el.dataset.reset === 'grade') f.grade = 'all';
      f.cls = 'all';
      this.onFilterChange();
    },
    ovPick(...args) { return RulesView.ovPick.apply(this, args); },
    ovSave(...args) { return RulesView.ovSave.apply(this, args); },
    classRoster(...args) { return RulesView.classRoster.apply(this, args); },
    ovRemove(...args) { return RulesView.ovRemove.apply(this, args); },
    ovClearAll(...args) { return RulesView.ovClearAll.apply(this, args); },
    ovMode(...args) { return RulesView.ovMode.apply(this, args); },
    openHomeroomOrganize(...args) { return RulesView.openHomeroomOrganize.apply(this, args); },
    hrOpenClass(...args) { return RulesView.hrOpenClass.apply(this, args); },
    hrCloseClass(...args) { return RulesView.hrCloseClass.apply(this, args); },
    hrAddClass(...args) { return RulesView.hrAddClass.apply(this, args); },
    hrDeleteGhostClass(...args) { return RulesView.hrDeleteGhostClass.apply(this, args); },
    hrAddStudent(...args) { return RulesView.hrAddStudent.apply(this, args); },
    hrBatchApply(...args) { return RulesView.hrBatchApply.apply(this, args); },
    hrAssignSelectedToClass(...args) { return RulesView.hrAssignSelectedToClass.apply(this, args); },
    hrHideSelected(...args) { return RulesView.hrHideSelected.apply(this, args); },
    hrClearSelection(...args) { return RulesView.hrClearSelection.apply(this, args); },
    hrHideStudent(...args) { return RulesView.hrHideStudent.apply(this, args); },
    hrRestoreStudent(...args) { return RulesView.hrRestoreStudent.apply(this, args); },
    hrBankFilter(...args) { return RulesView.hrBankFilter.apply(this, args); },
    hrResetPlacement(...args) { return RulesView.hrResetPlacement.apply(this, args); },
    hrCancelPull(...args) { return RulesView.hrCancelPull.apply(this, args); },
    hrBankSort(...args) { return RulesView.hrBankSort.apply(this, args); },
    hrToggleBankAll(...args) { return RulesView.hrToggleBankAll.apply(this, args); },

    clearPanel(el) { return RulesView.clearPanel.call(this, el, DATASETS); },
    clearSadinGrade(...args) { return RulesView.clearSadinGrade.apply(this, args); },
    remap(...args) { return RulesView.remap.apply(this, args); },
    openProfile(el) { this.openProfile(el.dataset.tz, el); },
    profBack() { this.profBack(); },
    bagrutSort(el) { return BagrutView.bagrutSort.call(this, el); },
    bagrutPin(el) {
      BagrutView.bagrutPin.call(this, el);
    },
    profileSubjectToggle(el, event) {
      if (event.target.closest('summary, button, a, input, select')) return;
      const details = el.querySelector('details');
      if (details) details.open = !details.open;
    },
    bagrutDrawerOpen(el) { return BagrutView.bagrutDrawerOpen.call(this, el); },
    bagrutDrawerClose() { return BagrutView.bagrutDrawerClose.call(this, true); },
    bagrutDrill(el) { return BagrutView.bagrutDrill.call(this, el); },
    readinessFilter(el) { return BagrutView.readinessFilter.call(this, el); },
    bagrutReadinessClass(el) { return BagrutView.bagrutReadinessClass.call(this, el); },
    bagrutDrillBack() { return BagrutView.bagrutDrillBack.call(this); },
    bagrutMxSort(el) { return BagrutView.bagrutMxSort.call(this, el); },
    bagrutChip(el) { return BagrutView.bagrutChip.call(this, el); },
    bagrutTargets() { return BagrutView.bagrutTargets.call(this); },
    bagrutTargetSort(el) { return BagrutView.bagrutTargetSort.call(this, el); },
    exportTargets30() { return BagrutView.exportTargets30Toggle.call(this); },
    exportTargets30SelectAll() { return BagrutView.exportTargets30SelectAll.call(this); },
    exportTargets30Clear() { return BagrutView.exportTargets30Clear.call(this); },
    exportTargets30Confirm() { return BagrutView.exportTargets30.call(this); },
    exportTargets30Close() { return BagrutView.exportTargets30Close.call(this, true); },
    bagrutScope(el) { return BagrutView.bagrutScope.call(this, el); },
    excModal(el) { this.openExceptionModal(el.dataset.tz); },
    excModalSave(el) { this.saveProfileException(el); },
    excModalClear(el) { this.clearProfileException(el); },
    profTab(el) { this.profTab(el.dataset.sub); },
    profileSadinTab(el) { ProfileView.profileSadinTab.call(this, el.dataset.sub); },
    rulesTab(...args) { return RulesView.rulesTab.apply(this, args); },
    cohortEdit(...args) { return RulesView.cohortEdit.apply(this, args); },
    cohortCopy(...args) { return RulesView.cohortCopy.apply(this, args); },
    cohortAdd(...args) { return RulesView.cohortAdd.apply(this, args); },

    dismissStale(el) { Config.dismissStale(el.dataset.key); this.renderChrome(); },
    mashovReminderAction() {
      const state = this.mashovReminderState();
      this.showTab('aiPrivacy');
      if (state.hasExtension && typeof ImportView !== 'undefined' && typeof ImportView.startSync === 'function') {
        ImportView.startSync();
      }
    },
    mashovReminderDismiss() { this.dismissMashovReminder(); },
    showUnknown(el) {
      const rc = Config.reconcile(el.dataset.key);
      this.openModal(`
        <div class="flex items-center justify-between gap-2 mb-2"><h3 class="text-lg font-semibold">לא נמצאו במצבת (${rc.unknown.length})</h3>
          <div class="flex items-center gap-2">
            <button type="button" class="btn btn-ghost btn-sm" data-act="closeModal">סגירה</button>
          </div>
        </div>
        <p class="text-sm text-slate-500 mb-3">ת.ז אלה מופיעות ב"${E(DATASETS[el.dataset.key].title)}" אך אינן במצבת העליונה, ולכן הוחרגו מכל המדדים.</p>
        <div class="flex flex-wrap gap-1 text-xs max-h-72 overflow-auto">${rc.unknown.slice(0, 500).map(tz => `<span class="badge fresh-slate border">${E(tz)}</span>`).join('')}</div>`);
    },
    showMissing(el) {
      const rc = Config.reconcile(el.dataset.key);
      const rows = this.sortTrainees(rc.missing.map(r => Store.trainees.get(r.tz)).filter(Boolean)).slice(0, 500).map(t =>
        `<tr class="cursor-pointer" data-act="openProfile" data-tz="${E(t.tz)}"><td class="tz-col">${E(t.tz)}</td><td class="font-medium">${E(t.name)}</td><td>${E(Config.classLabel(t.classKey))}</td></tr>`).join('');
      this.openModal(`
        <div class="flex items-center justify-between mb-2"><h3 class="text-lg font-semibold">חסרים בקובץ (${rc.missing.length})</h3><button type="button" class="btn btn-ghost" data-act="closeModal">סגירה</button></div>
        <p class="text-sm text-slate-500 mb-3">חניכים פעילים במצבת שאינם מופיעים ב"${E(DATASETS[el.dataset.key].title)}".</p>
        <div class="tbl-wrap" style="max-height:380px"><table class="grid"><thead><tr><th class="tz-col">ת.ז</th><th>שם</th><th>כיתה</th></tr></thead><tbody>${rows}</tbody></table></div>`, true);
    },
    ruleRemove(...args) { return RulesView.ruleRemove.apply(this, args); },
    compAdd(...args) { return RulesView.compAdd.apply(this, args); },
    compRemove(...args) { return RulesView.compRemove.apply(this, args); },
    qRemove(...args) { return RulesView.qRemove.apply(this, args); },
    rulesDraftSave(...args) { return RulesView.rulesDraftSave.apply(this, args); },
    rulesDraftDiscard(...args) { return RulesView.rulesDraftDiscard.apply(this, args); },

    groupsMode(el) { return GroupsView.groupsMode.call(this, el); },
    gdSort(el) { return GroupDeskView.gdSort.call(this, el); },
    gdTidy() { return GroupDeskView.gdTidy.call(this); },
    gdClear() { return GroupDeskView.gdClear.call(this); },
    gdToggleTray() { return GroupDeskView.gdToggleTray.call(this); },
    gdDeployAll() { return GroupDeskView.gdDeployAll.call(this); },
    gdTrayClick(el) { return GroupDeskView.gdTrayClick.call(this, el); },
    gdRemoveCard(el) { return GroupDeskView.gdRemoveCard.call(this, el); },
    gdToggleClassHl(el) { return GroupDeskView.gdToggleClassHl.call(this, el); },
    gdPickStudent(el) { return GroupDeskView.gdPickStudent.call(this, el); },
    gdSetIndicatorMode(el) { return GroupDeskView.gdSetIndicatorMode.call(this, el); },
    gdClickGradesPill(el) { return GroupDeskView.gdClickGradesPill.call(this, el); },
    gdSetGradeMetric(el) { return GroupDeskView.gdSetGradeMetric.call(this, el); },
    gdToggleGradeFilter(el) { return GroupDeskView.gdToggleGradeFilter.call(this, el); },
    gdToggleTraffic() { return GroupDeskView.gdToggleTraffic.call(this); },
    gdToggleTrafficFilter(el) { return GroupDeskView.gdToggleTrafficFilter.call(this, el); },
    gdExitStudio() { return GroupDeskView.gdExitStudio.call(this); },
    gdToggleFullscreen() { return GroupDeskView.gdToggleFullscreen.call(this); },
    gdSelectBrush(el) { return GroupDeskView.gdSelectBrush.call(this, el); },
    gdToggleLegend() { return GroupDeskView.gdToggleLegend.call(this); },
    gdSaveLegend() { return GroupDeskView.gdSaveLegend.call(this); },
    gdEditBrushLabel(el) { return GroupDeskView.gdEditBrushLabel.call(this, el); },
    gdOpenTempGroupForm() { return GroupDeskView.gdOpenTempGroupForm.call(this); },
    gdCreateTempGroup() { return GroupDeskView.gdCreateTempGroup.call(this); },
    gdDeleteTempGroup(el) { return GroupDeskView.gdDeleteTempGroup.call(this, el); },
    gdOpenSaveBoardForm() { return GroupDeskView.gdOpenSaveBoardForm.call(this); },
    gdSaveBoard() { return GroupDeskView.gdSaveBoard.call(this); },
    gdStartNewDesk() { return GroupDeskView.gdStartNewDesk.call(this); },
    gdToggleSavedMenu() { return GroupDeskView.gdToggleSavedMenu.call(this); },
    gdLoadSavedBoard(el) { return GroupDeskView.gdLoadSavedBoard.call(this, el); },
    gdDeleteSavedBoard(el) { return GroupDeskView.gdDeleteSavedBoard.call(this, el); },
    gdResetSandbox() { return GroupDeskView.gdResetSandbox.call(this); },
    gdCancelInlineForm() { return GroupDeskView.gdCancelInlineForm.call(this); },
    gdReturnStudent(el) { return GroupDeskView.gdReturnStudent.call(this, el); },
    gdCopyLists(el) { return GroupDeskView.gdCopyLists.call(this, el); },
    anCat(el) { return GroupsView.anCat.call(this, el); },
    anomalyTransfer(el) { return GroupsView.anomalyTransfer.call(this, el); },
    anomalyDismiss(el) { return GroupsView.anomalyDismiss.call(this, el); },
    anomalyRetry() { return GroupsView.anomalyRetry.call(this); },
    grpAnomSort(el) { return GroupsView.grpAnomSort.call(this, el); },
    inspectGroups(el) { return GroupsView.inspectGroups.call(this, el); },
    sadinSort(el) { return SadinView.sadinSort.call(this, el); },
    toggleRoutine() { return GroupsView.toggleRoutine.call(this); },
    inspectOpenGroup(el) { return GroupsView.inspectOpenGroup.call(this, el); },
    studentMap(el) { return GroupsView.studentMap.call(this, el); },
    studentMapReview(el) { return GroupsView.studentMapReview.call(this, el); },
    studentMapNav(el) { return GroupsView.studentMapNav.call(this, el); },
    studentMapScope(el) { return GroupsView.studentMapScope.call(this, el); },
    studentMapTile(el) { return GroupsView.studentMapTile.call(this, el); },
    studentMapClose() { return GroupsView.closeStudentMap.call(this, true); },
    studentMapProfile(el) { GroupsView.closeStudentMap.call(this, false); this.openProfile(el.dataset.tz, el); },
    rosterSort(el) { return GroupsView.rosterSort.call(this, el); },
    gStrip(el) { return GroupsView.gStrip.call(this, el); },
    gPick(el) { return GroupsView.gPick.call(this, el); },
    gMissing() { return GroupsView.gMissing.call(this); },
    openBoardProfile(el) { return GroupsView.openBoardProfile.call(this, el, FILTERED_TABS); },
    showMissed() { this.showMissed(); },
    copyAlert(el) {
      const a = this.alertOut[+el.dataset.i];
      if (a) this.copyText(a.text).then(ok => {
        if (ok && el && typeof UiMicro !== 'undefined') UiMicro.flashSent(el, 'הועתק ✓');
        this.toast(ok ? 'הועתק ללוח' : 'ההעתקה נכשלה', ok ? 'ok' : 'error');
      });
    },
    async waAlert(el) {
      const a = this.alertOut[+el.dataset.i];
      if (!a) return;
      const isMobile = /Android|iPhone|iPad|iPod/i.test((navigator && navigator.userAgent) || '');
      const base = isMobile ? 'https://wa.me/' : 'https://web.whatsapp.com/';
      const url = `${base}${isMobile ? '' : 'send/'}?text=${encodeURIComponent(a.text)}`;
      if (url.length > WA_URL_MAX) return this.sendViaClipboard(a.text, () => window.open(base, '_blank', 'noopener,noreferrer'));
      window.open(url, '_blank', 'noopener,noreferrer');
    },
    async mailAlert(el) {
      const a = this.alertOut[+el.dataset.i];
      if (!a) return;
      const base = `https://mail.google.com/mail/?view=cm&fs=1&su=${encodeURIComponent(a.title)}`;
      const url = `${base}&body=${encodeURIComponent(a.text)}`;
      if (url.length > MAIL_URL_MAX) return this.sendViaClipboard(a.text, () => window.open(base, '_blank', 'noopener,noreferrer'));
      window.open(url, '_blank', 'noopener,noreferrer');
    },
    deleteRoster(...args) { return RulesView.deleteRoster.apply(this, args); },

    formSubmit() {
      const ctx = this.formCtx;
      if (!ctx) return;
      const values = {};
      document.querySelectorAll('#modal-root [data-f]').forEach(el => {
        values[el.dataset.f] = el.type === 'checkbox' ? el.checked : el.value;
      });
      const res = ctx.onSubmit(values);
      if (res && res.ok === false) { setText('formErr', res.error || 'הערכים שהוזנו אינם תקינים'); return; }
      this.closeModal();
    }
  },

  chgs: {
    accomClusterSetting(el) {
      const result = Config.setAccommodationCluster(el.dataset.subject, el.value);
      if (!result.ok) this.toast(result.error, 'error');
      this.renderRulesDrawer();
      this.dirty.add('accommodations');
      if (this.state.tab === 'accommodations') this.renderAccommodations();
      if (typeof CloudSync !== 'undefined' && typeof CloudSync._queueAccommodationsPortal === 'function') {
        CloudSync._queueAccommodationsPortal();
      }
    },
    accomReportSubject(el) { this.state.accomReport.subject = el.value; this.state.accomReport.scope = 'all'; this.renderAccommodations(); },
    accomReportScope(el) { this.state.accomReport.scope = el.value; this.renderAccommodations(); },
    accomReportHideEmpty(el) { this.state.accomReport.hideEmpty = el.checked; this.renderAccommodations(); },
    accomGrade(el) { this.changeGradeFilter(el.value); },
    screenScope(el) {
      if (el.dataset.field === 'grade') this.changeGradeFilter(el.value);
      else if (el.dataset.field === 'cls') { this.state.filters.cls = el.value; this.onFilterChange(); }
    },
    ovPulseAutoHide(el) {
      const res = Config.setReadinessAutoHidePct(Number(el.value));
      if (res && !res.ok && res.error) this.toast(res.error, 'error');
      this.renderOverviewPanel();
    },
    gdGrade(el) { this.changeGradeFilter(el.value); },
    gdSubject(el) { return GroupDeskView.gdSubjectChange.call(this, el.value); },
    gdTeacher(el) { return GroupDeskView.gdTeacherChange.call(this, el.value); },
    gdLoadSavedBoard(el) { return GroupDeskView.gdLoadSavedBoard.call(this, el.value); },
    bagrutWorkOption(el) {
      if (!['ignoreInternals', 'sim100'].includes(el.dataset.key)) throw new Error('אפשרות זכאות לא מוכרת');
      this.state.bagrut[el.dataset.key] = el.checked;
      this.dirty.add('bagrut'); this.renderTab('bagrut');
    },
    bagrutSubjectLevel(el) {
      const { tz, subject } = el.dataset;
      const result = Config.setSubjectLevel(tz, subject, el.value);
      if (!result.ok) {
        this.toast(result.error || 'לא ניתן לשמור את רמת היח״ל', 'warn');
        this.dirty.add('bagrut'); this.renderTab('bagrut');
        return;
      }
      this.dirty.add('bagrut'); this.renderTab('bagrut');
      setTimeout(() => {
        if (this.state.bagrut.workTz !== tz) return;
        const row = [...document.querySelectorAll('#bagrut-table tr[data-subject]')].find(item => item.dataset.subject === subject);
        const button = row && row.querySelector('[data-bagrut-subject-details]');
        const details = button && document.getElementById(button.getAttribute('aria-controls'));
        if (details) { details.hidden = false; button.setAttribute('aria-expanded', 'true'); }
      }, 0);
    },
    exportTargets30Subject(el) { return BagrutView.exportTargets30Subject.call(this, el); },
    submittedQuestionnaire(el) { return SadinView.submittedQuestionnaireChange.call(this, el); },
    async backupImport(el) {
      const f = el.files[0];
      el.value = '';
      if (!f || !confirm('ייבוא גיבוי או config.json יחליף נתונים והגדרות קיימים בתוכן הקובץ. ההחלפה תסונכרן גם לענן אם הוגדר ותשפיע על כל הצוות. מומלץ לייצא גיבוי קודם. להמשיך?')) return;
      await this.cloudRefresh(async () => {
        const kind = await CloudSync.importBackup(await f.text());
        this.toast(kind === 'legacy' ? 'קובץ config.json ישן נקלט: שוחזרו המצבת וההגדרות (קובצי בגרות, קבוצות וסדין אינם כלולים בו)' : 'הגיבוי נטען בהצלחה', kind === 'legacy' ? 'warn' : 'ok');
        return 'applied';
      });
    },
    sim(el) {
      const st = this.state.bagrut;
      if (st.targets) { el.checked = !!(st.drillSim || this.state.sim)[el.dataset.key]; return; }
      const base = { fullMode: true, ignoreInternals: !!st.ignoreInternals, useCurrent: false };
      if (el.dataset.key === 'ignoreInternals') st.ignoreInternals = el.checked;
      st.drillSim = { ...base, ...st.drillSim, [el.dataset.key]: el.checked, fullMode: true };
      this.dirty.add('bagrut'); this.renderTab('bagrut');
    },
    bagrutOnlyPending(el) { return BagrutView.bagrutOnlyPending.call(this, el); },
    anSubject(el) { this.state.anomalySubject = el.value; this.dirty.add('groups'); this.renderTab('groups'); },
    gradeCohort(...args) { return RulesView.gradeCohort.apply(this, args); },
    compEnabled(...args) { return RulesView.compEnabled.apply(this, args); },
    compName(...args) { return RulesView.compName.apply(this, args); },
    compCodes(...args) { return RulesView.compCodes.apply(this, args); },
    compWeight(...args) { return RulesView.compWeight.apply(this, args); },
    compInternal(...args) { return RulesView.compInternal.apply(this, args); },
    compOptional(...args) { return RulesView.compOptional.apply(this, args); },
    compExtraUnits(...args) { return RulesView.compExtraUnits.apply(this, args); },
    compGrade(...args) { return RulesView.compGrade.apply(this, args); },
    compMagen(...args) { return RulesView.compMagen.apply(this, args); },
    ruleToggle(...args) { return RulesView.ruleToggle.apply(this, args); },
    clauseUnits(...args) { return RulesView.clauseUnits.apply(this, args); },
    clauseCodes(...args) { return RulesView.clauseCodes.apply(this, args); },
    clauseKeywords(...args) { return RulesView.clauseKeywords.apply(this, args); },
    clauseMajorNames(...args) { return RulesView.clauseMajorNames.apply(this, args); },
    internalGrade(...args) { return RulesView.internalGrade.apply(this, args); },
    clauseGrade(...args) { return RulesView.clauseGrade.apply(this, args); },
    gateToggle(...args) { return RulesView.gateToggle.apply(this, args); },
    gateUnits(...args) { return RulesView.gateUnits.apply(this, args); },
    qName(...args) { return RulesView.qName.apply(this, args); },
    qGrade(...args) { return RulesView.qGrade.apply(this, args); },
    specialEd(...args) { return RulesView.specialEd.apply(this, args); },
    hrClassReview(...args) { return RulesView.hrClassReview.apply(this, args); },
    classMove(...args) { return RulesView.classMove.apply(this, args); },
    classTrack(...args) { return RulesView.classTrack.apply(this, args); },

  }
};

window.App = App;

/* אתחול בטעינת המסמך (או מיד אם כבר נטען) */
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => App.init());
else App.init();
