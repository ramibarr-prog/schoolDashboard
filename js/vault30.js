/* =====================================================================
   vault30.js – שכבת "כספת 30%": נרמול, סינון, אינדוקס, מטמון מקומי ומתג
   שימוש עבור ציוני הערכה פנימית בית-ספרית (30%) מ-Google Sheets.
   מודול טהור וטסטבילי ב-Node ללא תלות ב-DOM.
   ===================================================================== */
(function () {
  'use strict';

  const DEFAULT_SUBJECT_NAMES = ['היסטוריה', 'ספרות', 'אזרחות', 'תנ"ך', 'עברית'];
  const DEFAULT_SUBJECT_ALIASES = {
    history: ['היסטוריה'],
    literature: ['ספרות'],
    civics: ['אזרחות'],
    tanach: ['תנך', 'תנ"ך', 'מקרא'],
    bible: ['תנך', 'תנ"ך', 'מקרא'],
    hebrew: ['עברית', 'הבעה', 'לשון']
  };
  const CACHE_KEY = (typeof Config !== 'undefined' && Config.KEYS && Config.KEYS.vault30Cache) || 'sd.vault30.cache.v1';
  const PREF_KEY = (typeof Config !== 'undefined' && Config.KEYS && Config.KEYS.vault30Pref) || 'sd.vault30.use.v1';

  const normText = s => (typeof Util !== 'undefined' && typeof Util.norm === 'function')
    ? Util.norm(s)
    : String(s ?? '').replace(/["'״׳”“’‘`]/g, '').replace(/\s+/g, ' ').trim();

  const normId = v => (typeof Util !== 'undefined' && typeof Util.normId === 'function')
    ? Util.normId(v)
    : String(v ?? '').replace(/\D/g, '').padStart(9, '0');

  const normCode = v => (typeof Util !== 'undefined' && typeof Util.normQuestionnaireCode === 'function')
    ? Util.normQuestionnaireCode(v)
    : String(v ?? '').trim().replace(/^0+(?=\d)/, '');

  const activeOnly = list => (list || []).filter(c => c && c.enabled !== false);

  /** זיהוי רכיב פנימי (30%) בתואם מלא ל-BagrutFacts.isInternalComp */
  function isInternalComp(comp, siblings, rules) {
    if (!comp) return false;
    if (typeof BagrutFacts !== 'undefined' && typeof BagrutFacts.isInternalComp === 'function') {
      if (rules && typeof Config !== 'undefined' && typeof Config.withRules === 'function') {
        return Config.withRules(rules, () => BagrutFacts.isInternalComp(comp, siblings));
      }
      if (!rules) return BagrutFacts.isInternalComp(comp, siblings);
    }
    if (typeof comp.internal === 'boolean') return comp.internal;
    const re = /בית[\s\-־]?ספרי|פנימי|הערכה\s*חלופית|תלקיט/;
    if (re.test(comp.label || '')) return true;
    const cat = (rules && rules.questionnaires) || (typeof Config !== 'undefined' && typeof Config.rules === 'function' ? (Config.rules().questionnaires || {}) : {});
    return (comp.codes || []).some(code => {
      const q = cat[normCode(code)];
      return !!q && re.test(q.name || '');
    });
  }

  /**
   * כל מקצועות הליבה החד-רמתיים (ללא פיצול רמות) שיש להם בדיוק רכיב פנימי פעיל אחד.
   * מתמטיקה, אנגלית ומגמות אינם נכנסים אוטומטית; מקצוע ליבה עתידי מתאים נכלל דינמית.
   */
  function eligibleVault30Subjects(rules) {
    const r = rules || (typeof Config !== 'undefined' && typeof Config.rules === 'function' ? Config.rules() : null);
    if (!r || !Array.isArray(r.coreSubjects)) return [];
    const out = [];
    activeOnly(r.coreSubjects).forEach(subj => {
      if (subj.variableUnits || subj.levels) return;
      const comps = activeOnly(subj.components);
      const internals = comps.filter(c => isInternalComp(c, comps, r));
      if (internals.length !== 1) return;
      out.push({
        id: subj.id,
        name: subj.name,
        units: subj.units,
        keywords: Array.isArray(subj.keywords) ? subj.keywords.slice() : [],
        internalComp: internals[0]
      });
    });
    return out;
  }

  /**
   * שיוך שורת כספת למקצוע ליבה זכאי לפי סדר עדיפות:
   * 1. subjectId מפורש (עמיד לשינוי שם המקצוע בכללים)
   * 2. שם מנורמל מדויק של המקצוע בכללים
   * 3. זיהוי לפי מזהה המקצוע או מילות מפתח/כינויי ברירת מחדל (כששם המקצוע שונה קוסמטית בכללים)
   */
  function resolveEligibleSubject(row, eligible) {
    if (!row || !Array.isArray(eligible) || !eligible.length) return null;
    const rawId = String(row.subjectId ?? '').trim();
    if (rawId) {
      const byId = eligible.find(s => String(s.id || '').trim() === rawId);
      if (byId) return byId;
    }
    const rawSubject = String(row.subject ?? '').trim();
    const subjNorm = normText(rawSubject);
    if (!subjNorm) return null;
    const byName = eligible.find(s => normText(s.name) === subjNorm);
    if (byName) return byName;
    const byIdText = eligible.find(s => normText(s.id) === subjNorm);
    if (byIdText) return byIdText;
    const byKeyword = eligible.find(s => {
      const kws = [...(s.keywords || []), ...(DEFAULT_SUBJECT_ALIASES[s.id] || [])];
      return kws.some(k => {
        const kn = normText(k);
        return kn && (kn === subjNorm || subjNorm.includes(kn));
      });
    });
    return byKeyword || null;
  }

  /** 5 מקצועות ברירת המחדל בהתאמה לשמות המדויקים ב-config.js */
  function defaultVault30Subjects(rules) {
    const eligible = eligibleVault30Subjects(rules);
    const byNorm = new Map(eligible.map(s => [normText(s.name), s.name]));
    return DEFAULT_SUBJECT_NAMES
      .map(name => byNorm.get(normText(name)))
      .filter(Boolean);
  }

  /** אימות ציון כספת: מספר תקין בטווח 0–100 (מעוגל לשלם) */
  function parseVaultScore(raw) {
    if (raw === '' || raw == null) return null;
    let n = null;
    if (typeof raw === 'number') {
      n = Number.isFinite(raw) ? raw : null;
    } else {
      const s = String(raw).trim().replace(',', '.');
      if (!s || !/^-?\d+(?:\.\d+)?$/.test(s)) return null;
      n = parseFloat(s);
    }
    if (n == null || !Number.isFinite(n) || n < 0 || n > 100) return null;
    return Math.round(n);
  }

  function makeKey(tz, subjectName) {
    const id = normId(tz);
    const subj = normText(subjectName);
    return id && subj ? `${id}|${subj}` : '';
  }

  function makeIdKey(tz, subjectId) {
    const id = normId(tz);
    const sid = String(subjectId ?? '').trim();
    return id && sid ? `${id}|${sid}` : '';
  }

  function buildActiveTzSet(trainees) {
    if (!trainees) return null;
    const set = new Set();
    const add = t => {
      if (!t || !t.tz || t.inRoster === false) return;
      const id = normId(t.tz);
      if (id) set.add(id);
    };
    if (typeof trainees.forEach === 'function') trainees.forEach(add);
    else if (Array.isArray(trainees)) trainees.forEach(add);
    return set;
  }

  /**
   * פונקציה טהורה: נרמול, סינון ואינדוקס של שורות כספת 30% גולמיות.
   * שיוך ראשי לפי subj.id (עם fallback לשם/מילות מפתח).
   * כפילות באותו ציון מאוחדת בשקט; כפילות בציונים שונים — השורה האחרונה מנצחת + issue + קונפליקט מפורש.
   */
  function normalizeRows(rawRows, opts = {}) {
    const rules = opts.rules || (typeof Config !== 'undefined' && typeof Config.rules === 'function' ? Config.rules() : null);
    const eligible = eligibleVault30Subjects(rules);
    const activeTzSet = opts.trainees !== undefined
      ? buildActiveTzSet(opts.trainees)
      : (typeof Store !== 'undefined' && Store.trainees ? buildActiveTzSet(Store.trainees) : null);

    const byTzSubject = new Map();
    const byTzSubjectId = new Map();
    const conflictsByKey = new Map();
    const issues = [];
    const list = Array.isArray(rawRows) ? rawRows : [];

    for (let i = 0; i < list.length; i++) {
      const row = list[i];
      if (!row || typeof row !== 'object') continue;
      const rawSubject = String(row.subject ?? '').trim();
      const matched = resolveEligibleSubject(row, eligible);
      const canonicalSubject = matched ? matched.name : '';
      const subjectId = matched ? String(matched.id || '').trim() : '';
      if (!matched || !canonicalSubject) {
        issues.push({
          reason: 'subject_not_eligible',
          subject: rawSubject,
          sheetId: row.sheetId ?? null,
          rowNum: row.rowNum ?? null,
          tzRaw: String(row.tzRaw ?? '').trim(),
          name: String(row.name ?? '').trim()
        });
        continue;
      }

      const tzRaw = String(row.tzRaw ?? '').trim();
      const tz = normId(tzRaw);
      if (!tz || (activeTzSet && !activeTzSet.has(tz))) {
        issues.push({
          reason: 'unknown_tz',
          subjectId,
          subject: canonicalSubject,
          sheetId: row.sheetId ?? null,
          rowNum: row.rowNum ?? null,
          tzRaw,
          tz,
          name: String(row.name ?? '').trim()
        });
        continue;
      }

      const score = parseVaultScore(row.scoreRaw);
      if (score === null) {
        issues.push({
          reason: 'invalid_score',
          subjectId,
          subject: canonicalSubject,
          sheetId: row.sheetId ?? null,
          rowNum: row.rowNum ?? null,
          tz,
          name: String(row.name ?? '').trim(),
          scoreRaw: row.scoreRaw == null ? '' : String(row.scoreRaw).trim()
        });
        continue;
      }

      const key = `${tz}|${normText(canonicalSubject)}`;
      const idKey = subjectId ? `${tz}|${subjectId}` : '';
      const entry = {
        tz,
        subjectId,
        subject: canonicalSubject,
        score,
        note: String(row.note ?? '').trim(),
        cohort: String(row.cohort ?? '').trim(),
        name: String(row.name ?? '').trim(),
        sheetId: row.sheetId ?? null,
        rowNum: row.rowNum ?? null
      };

      const prev = (idKey && byTzSubjectId.get(idKey)) || byTzSubject.get(key);
      if (prev) {
        if (prev.score === score) {
          /* אותו ציון פעמיים ← איחוד שקט (שומר הערה אם נוספה, ושומר קונפליקט אם כבר נרשם קודם) */
          if (!prev.note && entry.note) prev.note = entry.note;
          if (prev.hasConflict) {
            const c = conflictsByKey.get(idKey || key);
            if (c && entry.rowNum != null && !c.rows.includes(entry.rowNum)) c.rows.push(entry.rowNum);
          }
          continue;
        }
        /* שני ציונים שונים ← השורה האחרונה מנצחת + הערת duplicate_diff + קונפליקט מפורש */
        const prevScores = Array.isArray(prev.conflictScores) ? prev.conflictScores : [prev.score];
        const conflictScores = prevScores.includes(score) ? prevScores.slice() : [...prevScores, score];
        const prevRows = Array.isArray(prev.conflictRows) ? prev.conflictRows : (prev.rowNum != null ? [prev.rowNum] : []);
        const conflictRows = entry.rowNum != null && !prevRows.includes(entry.rowNum) ? [...prevRows, entry.rowNum] : prevRows.slice();
        entry.hasConflict = true;
        entry.conflictScores = conflictScores;
        entry.conflictRows = conflictRows;
        byTzSubject.set(key, entry);
        if (idKey) byTzSubjectId.set(idKey, entry);
        conflictsByKey.set(idKey || key, {
          tz,
          subjectId,
          subject: canonicalSubject,
          sheetId: entry.sheetId,
          scores: conflictScores.slice(),
          chosenScore: entry.score,
          rows: conflictRows.slice()
        });
        issues.push({
          reason: 'duplicate_diff',
          subjectId,
          subject: canonicalSubject,
          sheetId: entry.sheetId,
          rowNum: entry.rowNum,
          prevRowNum: prev.rowNum,
          tz,
          name: entry.name || prev.name,
          prevScore: prev.score,
          score: entry.score
        });
        continue;
      }

      byTzSubject.set(key, entry);
      if (idKey) byTzSubjectId.set(idKey, entry);
    }

    const bySubject = {};
    const bySubjectId = {};
    byTzSubject.forEach(entry => {
      bySubject[entry.subject] = (bySubject[entry.subject] || 0) + 1;
      if (entry.subjectId) bySubjectId[entry.subjectId] = (bySubjectId[entry.subjectId] || 0) + 1;
    });

    const duplicateConflicts = [...conflictsByKey.values()];

    const unmappedTabsWithData = Array.isArray(opts.unmappedTabsWithData)
      ? opts.unmappedTabsWithData.map(x => String(x || '').trim()).filter(Boolean)
      : [];
    const missingSheetIds = Array.isArray(opts.missingSheetIds)
      ? opts.missingSheetIds.map(Number).filter(Number.isFinite)
      : [];

    return {
      configured: opts.configured !== false,
      spreadsheetId: String(opts.spreadsheetId || '').trim(),
      byTzSubject,
      byTzSubjectId,
      entries: [...byTzSubject.values()],
      totalValid: byTzSubject.size,
      bySubject,
      bySubjectId,
      issues,
      duplicateConflicts,
      conflicts: duplicateConflicts,
      missingSheetIds,
      unmappedTabsWithData,
      lastSyncedAt: opts.lastSyncedAt ?? null,
      updatedAt: opts.updatedAt ?? null
    };
  }

  function readPref() {
    try {
      if (typeof localStorage === 'undefined') return true;
      const v = localStorage.getItem(PREF_KEY);
      if (v === 'false' || v === '0') return false;
      return true;
    } catch (e) {
      return true;
    }
  }

  function writePref(flag) {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(PREF_KEY, flag ? 'true' : 'false');
    } catch (e) { /* שמירה מקומית שקטה */ }
  }

  function emptyState() {
    return {
      configured: false,
      spreadsheetId: '',
      rawRows: [],
      byTzSubject: new Map(),
      byTzSubjectId: new Map(),
      entries: [],
      totalValid: 0,
      bySubject: {},
      bySubjectId: {},
      issues: [],
      duplicateConflicts: [],
      conflicts: [],
      missingSheetIds: [],
      unmappedTabsWithData: [],
      lastSyncedAt: null,
      updatedAt: null,
      stale: false,
      loading: false,
      error: ''
    };
  }

  function bumpStoreVersion() {
    if (typeof Store !== 'undefined') {
      if (typeof Store.version === 'number') Store.version++;
      if (Store._cohortCache && typeof Store._cohortCache.clear === 'function') Store._cohortCache.clear();
    }
  }

  function emitChange() {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      window.dispatchEvent(new CustomEvent('sd:vault30'));
    }
  }

  let _useVault30 = readPref();

  const Vault30 = {
    DEFAULT_SUBJECT_NAMES,
    state: emptyState(),
    _restored: false,
    _source: '',

    isInternalComp,
    eligibleVault30Subjects,
    defaultVault30Subjects,
    parseVaultScore,
    normalizeRows,

    get useVault30() { return _useVault30; },
    set useVault30(val) {
      const next = !!val;
      if (_useVault30 === next) return;
      _useVault30 = next;
      writePref(next);
      bumpStoreVersion();
      emitChange();
    },

    setUseVault30(val) {
      this.useVault30 = !!val;
      return this.useVault30;
    },

    hasData() {
      return !!(this.state && this.state.totalValid > 0);
    },

    isActive() {
      return _useVault30 && this.hasData();
    },

    isAvailable(cloud) {
      if (this.hasData()) return true;
      const svc = cloud || (typeof CloudSync !== 'undefined' ? CloudSync : null);
      const settings = svc && typeof svc.vault30SheetSettings === 'function' ? svc.vault30SheetSettings() : null;
      return !!(settings && settings.id);
    },

    tooltip(note) {
      const base = 'מכספת 30% — טרם דווח למשו״ב';
      const clean = String(note || '').trim();
      return clean ? `${base} · ${clean}` : base;
    },

    syncTimeLabel() {
      const ts = Number(this.state && this.state.lastSyncedAt);
      if (!Number.isFinite(ts) || ts <= 0) return '';
      const d = new Date(ts);
      return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    },

    get(tz, subjectOrId, fallbackName) {
      if (!this.state) return null;
      let subjectId = '';
      let subjectName = '';
      if (subjectOrId && typeof subjectOrId === 'object') {
        subjectId = String(subjectOrId.id ?? '').trim();
        subjectName = String(subjectOrId.name ?? '').trim();
      } else {
        const first = String(subjectOrId ?? '').trim();
        const second = String(fallbackName ?? '').trim();
        if (second) {
          subjectId = first;
          subjectName = second;
        } else {
          subjectId = first;
          subjectName = first;
        }
      }
      if (subjectId && this.state.byTzSubjectId) {
        const idKey = makeIdKey(tz, subjectId);
        if (idKey && this.state.byTzSubjectId.has(idKey)) return this.state.byTzSubjectId.get(idKey);
      }
      const key = makeKey(tz, subjectName);
      return (key && this.state.byTzSubject) ? (this.state.byTzSubject.get(key) || null) : null;
    },

    summary() {
      const s = this.state || emptyState();
      const duplicateConflicts = Array.isArray(s.duplicateConflicts) ? s.duplicateConflicts.map(c => ({ ...c, scores: (c.scores || []).slice(), rows: (c.rows || []).slice() })) : [];
      return {
        configured: s.configured,
        spreadsheetId: s.spreadsheetId,
        totalValid: s.totalValid,
        bySubject: { ...s.bySubject },
        bySubjectId: { ...(s.bySubjectId || {}) },
        issues: s.issues.slice(),
        duplicateConflicts,
        conflicts: duplicateConflicts.slice(),
        missingSheetIds: s.missingSheetIds.slice(),
        unmappedTabsWithData: s.unmappedTabsWithData.slice(),
        lastSyncedAt: s.lastSyncedAt,
        updatedAt: s.updatedAt,
        stale: s.stale,
        useVault30: _useVault30
      };
    },

    applyRaw(payload, { store, rules, persist = true, stale = false } = {}) {
      const rawRows = Array.isArray(payload && payload.rows) ? payload.rows : [];
      const trainees = store ? store.trainees : (typeof Store !== 'undefined' ? Store.trainees : undefined);
      const norm = normalizeRows(rawRows, {
        trainees,
        rules,
        configured: payload ? payload.configured !== false : false,
        spreadsheetId: payload && payload.spreadsheetId,
        missingSheetIds: payload && payload.missingSheetIds,
        unmappedTabsWithData: payload && payload.unmappedTabsWithData,
        lastSyncedAt: (payload && payload.lastSyncedAt) || Date.now(),
        updatedAt: (payload && payload.updatedAt) || null
      });
      this.state = {
        ...norm,
        rawRows: rawRows.slice(),
        stale: !!stale,
        loading: false,
        error: ''
      };
      if (persist) {
        try {
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem(CACHE_KEY, JSON.stringify({
              spreadsheetId: this.state.spreadsheetId,
              rows: rawRows,
              missingSheetIds: this.state.missingSheetIds,
              unmappedTabsWithData: this.state.unmappedTabsWithData,
              lastSyncedAt: this.state.lastSyncedAt,
              updatedAt: this.state.updatedAt
            }));
          }
        } catch (e) { /* שמירת מטמון מקומי שקטה */ }
      }
      bumpStoreVersion();
      emitChange();
      return this.state;
    },

    reindex({ store, rules } = {}) {
      if (!this.state || !this.state.configured) return this.state;
      return this.applyRaw({
        configured: this.state.configured,
        spreadsheetId: this.state.spreadsheetId,
        rows: this.state.rawRows,
        missingSheetIds: this.state.missingSheetIds,
        unmappedTabsWithData: this.state.unmappedTabsWithData,
        lastSyncedAt: this.state.lastSyncedAt,
        updatedAt: this.state.updatedAt
      }, { store, rules, persist: false, stale: this.state.stale });
    },

    restore(cloud, { store, rules } = {}) {
      const svc = cloud || (typeof CloudSync !== 'undefined' ? CloudSync : null);
      if (this._restored || this.state.configured) return false;
      const settings = svc && typeof svc.vault30SheetSettings === 'function' ? svc.vault30SheetSettings() : null;
      const expectedId = settings && settings.id ? settings.id : '';
      if (!expectedId) return false;
      this._restored = true;
      this._source = expectedId;
      try {
        if (typeof localStorage === 'undefined') return false;
        const saved = localStorage.getItem(CACHE_KEY);
        if (!saved) return false;
        const cache = JSON.parse(saved);
        if (!cache || !Array.isArray(cache.rows) || cache.spreadsheetId !== expectedId) return false;
        this.applyRaw({
          configured: true,
          spreadsheetId: cache.spreadsheetId,
          rows: cache.rows,
          missingSheetIds: cache.missingSheetIds || [],
          unmappedTabsWithData: cache.unmappedTabsWithData || [],
          lastSyncedAt: cache.lastSyncedAt || null,
          updatedAt: cache.updatedAt || null
        }, { store, rules, persist: false, stale: true });
        return true;
      } catch (e) {
        return false;
      }
    },

    clear({ removeCache = false } = {}) {
      this._restored = false;
      this._source = '';
      this.state = emptyState();
      if (removeCache) {
        try {
          if (typeof localStorage !== 'undefined') localStorage.removeItem(CACHE_KEY);
        } catch (e) { /* שקט */ }
      }
      bumpStoreVersion();
      emitChange();
    }
  };

  if (typeof window !== 'undefined') window.Vault30 = Vault30;
  if (typeof globalThis !== 'undefined') globalThis.Vault30 = Vault30;
  if (typeof module !== 'undefined' && module.exports) module.exports = Vault30;
})();
