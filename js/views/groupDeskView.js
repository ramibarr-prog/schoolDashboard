/* =====================================================================
   groupDeskView.js – מסך "שולחן קבוצות": שולחן עבודה אינטראקטיבי חופשי
   בסגנון Borderless Soft UI + מצב תכנון חי (Sandbox) הרמטי לקראת מתכונות
   וימים מרוכזים: סרגל עליון אחיד בשורה אחת, סל מתקפל, שכבת רמזור לקריאה
   בלבד מ-Tracking, מברשת צבע בולטת עם סמן מברשת/מחק ומקרא בר-עריכה,
   קבוצות זמניות, גרירת חניכים, גלולה צפה בתחתית ושמירה מקומית.
   ===================================================================== */
(function () {
  'use strict';
  const E = Util.esc;
  const $ = id => document.getElementById(id);
  const natural = (a, b) => String(a).localeCompare(String(b), 'he', { numeric: true });
  const STORAGE_KEY = 'schoolDashboard.groupDesk.v1';
  const SAVED_BOARDS_KEY = 'schoolDashboard.groupDesk.saved.v1';
  const SAVED_MIGRATED_KEY = 'schoolDashboard.groupDesk.migrated.v1';
  const DEFAULT_W = 286;
  const DEFAULT_H = 340;
  const MIN_W = 228;
  const MIN_H = 190;
  const GAP = 18;
  const PAD = 18;

  const BRUSH_KEYS = ['b1', 'b2', 'b3', 'b4'];
  const DEFAULT_BRUSH_LABELS = {
    b1: 'חיזוק בסיסי',
    b2: 'דחיפה לעובר',
    b3: 'עצמאי',
    b4: 'מיקוד מיוחד'
  };
  const TRAFFIC_FILTER_KEYS = ['red', 'orange', 'green', 'none'];
  const TRAFFIC_LABELS = {
    red: 'אדום',
    orange: 'כתום',
    green: 'ירוק',
    none: 'ללא רמזור'
  };
  const MAJORS_SUBJECT_KEY = '__majors__';
  const MAJORS_SUBJECT_LABEL = 'מגמות';
  const INDICATOR_MODES = ['traffic', 'grades'];
  const GRADE_METRICS = ['avg', 'lastEvent'];
  const GRADE_FILTER_KEYS = ['low', 'mid', 'high', 'none'];
  const GRADE_LABELS = {
    low: '0–59',
    mid: '60–69',
    high: '70+',
    none: 'ללא ציון'
  };
  const GRADE_SHORT_LABELS = {
    low: '0–59',
    mid: '60–69',
    high: '70+',
    none: 'ללא ציון'
  };
  const RESET_CONFIRM_MSG = 'לאפס את השולחן למצב המצבת המקורי?\nכל צבעי המברשת, גרירות החניכים והקבוצות הזמניות שלא נשמרו יימחקו.';

  /* מידע זמני על גרירת חניך פעילה (dataTransfer לא קריא ב-dragover בדפדפנים) */
  let activeStudentDrag = null;
  let globalEscBound = false;

  function cloneBrushLabels(labels) {
    const out = {};
    BRUSH_KEYS.forEach(k => {
      const v = labels && typeof labels[k] === 'string' ? labels[k].trim().slice(0, 28) : DEFAULT_BRUSH_LABELS[k];
      out[k] = v;
    });
    return out;
  }

  function moveKeyOf(origGroupId, tz) {
    return `${String(origGroupId)}::${String(tz)}`;
  }

  function safeClassLabel(classKey) {
    if (!classKey) return '';
    if (typeof Config !== 'undefined' && typeof Config.classLabel === 'function') return Config.classLabel(classKey);
    return String(classKey);
  }

  function getTrackingStatus(tz) {
    if (typeof Tracking === 'undefined' || typeof Tracking.get !== 'function') return null;
    const rec = Tracking.get(tz);
    const s = rec && rec.status;
    return s === 'red' || s === 'orange' || s === 'green' ? s : null;
  }

  function normSubjectName(name) {
    if (!name) return '';
    const base = (typeof GroupAnalyzer !== 'undefined' && typeof GroupAnalyzer.sadinSubject === 'function')
      ? GroupAnalyzer.sadinSubject(name)
      : String(name);
    if (typeof Util !== 'undefined' && typeof Util.norm === 'function') return Util.norm(base);
    return String(base).trim().toLowerCase();
  }

  function hasMajorPrefix(value) {
    return /^(?:מג['׳]|מגמת)/.test(String(value || '').trim());
  }

  function normKey(value) {
    if (!value) return '';
    if (typeof Util !== 'undefined' && typeof Util.norm === 'function') return Util.norm(value);
    return String(value).trim().toLowerCase();
  }

  function matchAnyKeyword(text, keywords) {
    if (!text || !Array.isArray(keywords) || !keywords.length) return false;
    if (typeof Util !== 'undefined' && typeof Util.matchKeywords === 'function') {
      return !!Util.matchKeywords(text, keywords);
    }
    const t = normKey(text);
    if (!t) return false;
    return keywords.some(k => {
      const n = normKey(k);
      return n && t.includes(n);
    });
  }

  function getConfigRulesSafe() {
    if (typeof Config === 'undefined' || typeof Config.rules !== 'function') return null;
    try { return Config.rules() || null; } catch (_) { return null; }
  }

  function isCoreSubjectText(subjectText, rules) {
    if (!subjectText || !rules || !Array.isArray(rules.coreSubjects)) return false;
    const normSubj = normKey(subjectText);
    return rules.coreSubjects.some(s => s && s.enabled !== false && (
      matchAnyKeyword(subjectText, s.keywords) || (s.name && normSubj === normKey(s.name))
    ));
  }

  /**
   * רשימה לבנה של מקצועות עצמאיים שאינם מגמות (כל השאר מתאחד תחת "מגמות"):
   * 1. מקצועות הליבה/החובה מתוך Config.rules().coreSubjects
   * 2. חינוך גופני הרגיל בלבד (ללא מילות המשך כגון "חנ"ג אנטומיה" / "חנ"ג מעשי כ"ג")
   * 3. קבוצות מסגרת שאינן מגמה: חינוך, מפגש בוקר, מעורבות חברתית, מגדר, גוף ונפש, אולפן (כולל "אולפן ...")
   */
  function isStandaloneNonMajorSubject(subjectName) {
    const raw = String(subjectName || '').trim();
    if (!raw) return false;
    if (hasMajorPrefix(raw)) return false;
    const norm = normKey(raw);
    if (!norm) return false;

    const peNames = ['חינוך גופני', 'חנ"ג', 'חנג', 'חנ״ג'];
    if (peNames.some(p => normKey(p) === norm)) return true;

    const frameworkNames = ['חינוך', 'מפגש בוקר', 'מעורבות חברתית', 'מגדר', 'גוף ונפש', 'אולפן'];
    if (frameworkNames.some(f => normKey(f) === norm)) return true;
    const ulpanNorm = normKey('אולפן');
    if (ulpanNorm && norm.startsWith(`${ulpanNorm} `)) return true;

    const rules = getConfigRulesSafe();
    if (isCoreSubjectText(raw, rules)) return true;

    // Fallback בסיסי למקרה ש-Config.rules אינו זמין בסביבת בדיקה מצומצמת
    if (!rules || !Array.isArray(rules.coreSubjects)) {
      const defaultCore = ['אזרחות', 'אנגלית', 'היסטוריה', 'מתמטיקה', 'ספרות', 'עברית', 'לשון', 'הבעה', 'תנ"ך', 'תנך', 'מקרא'];
      if (matchAnyKeyword(raw, defaultCore)) return true;
    }
    return false;
  }

  function isMajorGroup(group) {
    if (!group || typeof group !== 'object') return false;
    const subj = group.subject || '';
    const name = group.name || '';
    if (group.major === true || hasMajorPrefix(subj) || hasMajorPrefix(name)) return true;
    if (!String(subj).trim()) return false;
    return !isStandaloneNonMajorSubject(subj);
  }

  function collectMajorSubjectKeys(groups) {
    const majorKeys = new Set();
    const list = Array.isArray(groups) ? groups : [];
    list.forEach(g => {
      if (!g || !g.subject) return;
      if (isMajorGroup(g)) majorKeys.add(normKey(g.subject));
    });
    return majorKeys;
  }

  function buildSubjectOptions(groups) {
    const list = Array.isArray(groups) ? groups : [];
    const majorKeys = collectMajorSubjectKeys(list);
    const regular = new Set();
    const majorSubjects = new Set();
    let hasMajors = false;
    list.forEach(g => {
      if (!g || !g.subject) return;
      if (majorKeys.has(normKey(g.subject)) || isMajorGroup(g)) {
        hasMajors = true;
        majorSubjects.add(g.subject);
      } else {
        regular.add(g.subject);
      }
    });
    const options = [...regular].sort(natural).map(s => ({ value: s, label: s }));
    if (hasMajors) options.push({ value: MAJORS_SUBJECT_KEY, label: MAJORS_SUBJECT_LABEL });
    return { options, hasMajors, majorSubjects, majorKeys };
  }

  function normalizeSubjectSelection(subject, groups) {
    const cur = typeof subject === 'string' && subject ? subject : 'all';
    if (cur === 'all') return 'all';
    const { options, hasMajors, majorKeys } = buildSubjectOptions(groups);
    if (cur === MAJORS_SUBJECT_KEY) return hasMajors ? MAJORS_SUBJECT_KEY : 'all';
    if (majorKeys.has(normKey(cur))) return hasMajors ? MAJORS_SUBJECT_KEY : 'all';
    if (options.some(o => o.value === cur)) return cur;
    return 'all';
  }

  function groupMatchesSubject(group, subject, majorKeys) {
    if (!subject || subject === 'all') return true;
    if (!group) return false;
    if (subject === MAJORS_SUBJECT_KEY) {
      if (majorKeys instanceof Set && majorKeys.has(normKey(group.subject))) return true;
      return isMajorGroup(group);
    }
    return group.subject === subject;
  }

  function parseEventDateIso(raw) {
    if (raw == null || raw === '') return '';
    if (typeof Util !== 'undefined' && typeof Util.parseDate === 'function') {
      const parsed = Util.parseDate(raw);
      if (parsed) return parsed;
    }
    const s = String(raw).trim();
    const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
    const dmy = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})/);
    if (dmy) {
      const y = dmy[3].length === 2 ? 2000 + Number(dmy[3]) : Number(dmy[3]);
      const m = String(Number(dmy[2])).padStart(2, '0');
      const d = String(Number(dmy[1])).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
    return '';
  }

  function formatIsoShortDate(iso) {
    if (!iso) return '';
    const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return '';
    return `${Number(m[3])}.${Number(m[2])}`;
  }

  function findStudentGroupEntry(tz, sourceGroupId, realGroupsById) {
    const sTz = String(tz);
    const sGid = sourceGroupId != null ? String(sourceGroupId) : '';
    const sourceGroup = realGroupsById && sGid ? realGroupsById.get(sGid) : null;
    const sourceSubject = sourceGroup && sourceGroup.subject ? String(sourceGroup.subject) : '';
    const sourceSubjNorm = normSubjectName(sourceSubject);

    const entries = (typeof Store !== 'undefined' && typeof Store.currentOf === 'function')
      ? (Store.currentOf(sTz) || [])
      : [];

    let entry = sGid ? entries.find(e => e && String(e.groupId) === sGid) : null;
    if (!entry && sourceSubjNorm) {
      const candidates = entries.filter(e => e && normSubjectName(e.subject) === sourceSubjNorm);
      entry = candidates.find(e => e.enrollmentStatus === 'active' && e.avg != null)
        || candidates.find(e => e.avg != null)
        || candidates.find(e => e.enrollmentStatus === 'active')
        || candidates[0]
        || null;
    }
    return { entry, sourceGroup, sourceSubject, sourceSubjNorm };
  }

  /** מאתר את אירוע ההערכה האחרון של קבוצה – בעל התאריך המאוחר ביותר מבין אירועי החניכים בקבוצה */
  function getGroupLatestEvent(sourceGroupId, realGroupsById) {
    const sGid = sourceGroupId != null ? String(sourceGroupId) : '';
    const sourceGroup = realGroupsById && sGid ? realGroupsById.get(sGid) : null;
    if (!sourceGroup || !Array.isArray(sourceGroup.members) || !sourceGroup.members.length) return null;

    let best = null;
    for (let i = 0; i < sourceGroup.members.length; i++) {
      const m = sourceGroup.members[i];
      if (!m || !m.t || !m.t.tz) continue;
      const { entry } = findStudentGroupEntry(m.t.tz, sGid, realGroupsById);
      const evs = entry && Array.isArray(entry.events) ? entry.events : null;
      if (!evs || !evs.length) continue;
      for (let j = 0; j < evs.length; j++) {
        const ev = evs[j];
        if (!ev) continue;
        const iso = parseEventDateIso(ev.date || ev.eventDate);
        if (!iso) continue;
        if (!best || iso > best.date) {
          best = {
            date: iso,
            dateShort: formatIsoShortDate(iso),
            eventName: String(ev.eventName || '').trim()
          };
        }
      }
    }
    return best;
  }

  /** קריאה בלבד מ-Store: ציון חניך באירוע ההערכה האחרון של קבוצת המקור (0 נשמר כ-0 אדום; חסר ← ללא ציון) */
  function getStudentGroupLastEventGrade(tz, sourceGroupId, realGroupsById, latestEventCache) {
    const sGid = sourceGroupId != null ? String(sourceGroupId) : '';
    const { entry, sourceSubject } = findStudentGroupEntry(tz, sGid, realGroupsById);
    const subject = (entry && entry.subject) || sourceSubject || '';

    let latest = null;
    if (latestEventCache instanceof Map && latestEventCache.has(sGid)) {
      latest = latestEventCache.get(sGid);
    } else {
      latest = getGroupLatestEvent(sGid, realGroupsById);
      if (latestEventCache instanceof Map) latestEventCache.set(sGid, latest);
    }

    if (!latest) {
      return {
        metric: 'lastEvent',
        score: null,
        avg: null,
        rounded: null,
        bucket: 'none',
        eventName: '',
        eventDate: '',
        eventDateShort: '',
        subject
      };
    }

    const evs = entry && Array.isArray(entry.events) ? entry.events : [];
    const targetNameNorm = normKey(latest.eventName);
    let matched = null;
    if (targetNameNorm) {
      matched = evs.find(ev => ev && parseEventDateIso(ev.date || ev.eventDate) === latest.date && normKey(ev.eventName) === targetNameNorm) || null;
    }
    if (!matched) {
      matched = evs.find(ev => ev && parseEventDateIso(ev.date || ev.eventDate) === latest.date) || null;
    }

    let score = null;
    if (matched && matched.score != null && matched.score !== '' && Number.isFinite(Number(matched.score))) {
      score = Number(matched.score);
    }

    let bucket = 'none';
    if (score != null) {
      if (score < 60) bucket = 'low';
      else if (score < 70) bucket = 'mid';
      else bucket = 'high';
    }

    return {
      metric: 'lastEvent',
      score,
      avg: score,
      rounded: score != null ? Math.round(score) : null,
      bucket,
      eventName: latest.eventName,
      eventDate: latest.date,
      eventDateShort: latest.dateShort,
      subject
    };
  }

  /** קריאה בלבד מ-Store: ממוצע שוטף והחמצות פעילות של חניך לפי קבוצת המקור (או fallback לפי מקצוע מנורמל) */
  function getStudentGroupGrade(tz, sourceGroupId, realGroupsById) {
    const sTz = String(tz);
    const sGid = sourceGroupId != null ? String(sourceGroupId) : '';
    const { entry, sourceSubject, sourceSubjNorm } = findStudentGroupEntry(sTz, sGid, realGroupsById);

    let avg = null;
    let eventsCount = 0;
    if (entry) {
      const evs = Array.isArray(entry.events) ? entry.events : null;
      eventsCount = evs ? evs.length : (Number.isFinite(Number(entry.eventsCount)) ? Number(entry.eventsCount) : 0);
      if (entry.avg != null && Number.isFinite(Number(entry.avg))) {
        avg = Number(entry.avg);
      } else if (evs && evs.length && typeof Store !== 'undefined' && typeof Store.weightedAverage === 'function') {
        const wa = Store.weightedAverage(evs);
        if (wa && wa.avg != null && Number.isFinite(Number(wa.avg))) avg = Number(wa.avg);
      }
    }

    let missedCount = 0;
    if (typeof Store !== 'undefined' && Array.isArray(Store.missed)) {
      const entryGid = entry && entry.groupId != null ? String(entry.groupId) : '';
      for (let i = 0; i < Store.missed.length; i++) {
        const m = Store.missed[i];
        if (!m || String(m.tz) !== sTz) continue;
        if (typeof Store.isActiveMissed === 'function' && !Store.isActiveMissed(m)) continue;
        const mGid = m.groupId != null ? String(m.groupId) : '';
        const matchByGid = (sGid && mGid === sGid) || (entryGid && mGid === entryGid);
        const matchBySubj = !matchByGid && !entry && sourceSubjNorm && normSubjectName(m.subject) === sourceSubjNorm;
        if (matchByGid || matchBySubj) missedCount++;
      }
    }

    let bucket = 'none';
    if (avg != null) {
      if (avg < 60) bucket = 'low';
      else if (avg < 70) bucket = 'mid';
      else bucket = 'high';
    } else if (missedCount > 0) {
      bucket = 'low';
    }

    return {
      avg,
      rounded: avg != null ? Math.round(avg) : null,
      eventsCount,
      missedCount,
      bucket,
      subject: (entry && entry.subject) || sourceSubject || ''
    };
  }

  function ensureSandboxFields(st) {
    if (!INDICATOR_MODES.includes(st.indicatorMode)) st.indicatorMode = 'traffic';
    if (!GRADE_METRICS.includes(st.gradeMetric)) st.gradeMetric = 'avg';
    if (typeof st.showTraffic !== 'boolean') st.showTraffic = false;
    if (!Array.isArray(st.trafficFilter)) st.trafficFilter = [];
    else st.trafficFilter = TRAFFIC_FILTER_KEYS.filter(k => st.trafficFilter.includes(k));
    if (!st.showTraffic || st.trafficFilter.length >= TRAFFIC_FILTER_KEYS.length) st.trafficFilter = [];
    if (!Array.isArray(st.gradeFilter)) st.gradeFilter = [];
    else st.gradeFilter = GRADE_FILTER_KEYS.filter(k => st.gradeFilter.includes(k));
    if (st.indicatorMode !== 'grades' || st.gradeFilter.length >= GRADE_FILTER_KEYS.length) st.gradeFilter = [];
    if (st.activeBrush !== null && st.activeBrush !== 'clear' && !BRUSH_KEYS.includes(st.activeBrush)) st.activeBrush = null;
    if (!st.brushMarks || typeof st.brushMarks !== 'object') st.brushMarks = {};
    if (!st.brushLabels || typeof st.brushLabels !== 'object') st.brushLabels = cloneBrushLabels(null);
    else st.brushLabels = cloneBrushLabels(st.brushLabels);
    if (!st.tempGroups || typeof st.tempGroups !== 'object') st.tempGroups = {};
    if (!st.moves || typeof st.moves !== 'object') st.moves = {};
    if (typeof st.activeBoardId !== 'string') st.activeBoardId = null;
    if (typeof st.activeBoardName !== 'string') st.activeBoardName = '';
    if (typeof st.savedFingerprint !== 'string') st.savedFingerprint = null;
    if (typeof st.missingStudentsCount !== 'number') st.missingStudentsCount = 0;
    if (typeof st.inlineForm !== 'string') st.inlineForm = null; // null | 'tempGroup'
    if (typeof st.legendOpen !== 'boolean') st.legendOpen = false;
    if (typeof st.savedMenuOpen !== 'boolean') st.savedMenuOpen = false;
    if (typeof st.cloudSynced !== 'boolean') st.cloudSynced = false;
    if (!Array.isArray(st.items)) st.items = [];
    if (typeof st.nextZ !== 'number') st.nextZ = 10;
    st.sort = 'alpha';
    return st;
  }

  /* ===================================================================
     Sandbox – שכבה טהורה והרמטית (אפס מוטציה ל-Store / Tracking / Config)
     =================================================================== */
  const Sandbox = {
    BRUSH_KEYS,
    DEFAULT_BRUSH_LABELS,
    TRAFFIC_FILTER_KEYS,
    INDICATOR_MODES,
    GRADE_METRICS,
    GRADE_FILTER_KEYS,
    MAJORS_SUBJECT_KEY,
    MAJORS_SUBJECT_LABEL,
    SAVED_BOARDS_KEY,
    RESET_CONFIRM_MSG,
    getStudentGroupGrade,
    getGroupLatestEvent,
    getStudentGroupLastEventGrade,
    isStandaloneNonMajorSubject,
    isMajorGroup,
    buildSubjectOptions,
    normalizeSubjectSelection,
    groupMatchesSubject,

    enterStudio(appState, fromTab) {
      if (!appState || typeof appState !== 'object') return 'overview';
      const prev = fromTab || appState.tab;
      if (prev && prev !== 'groupDesk') appState.lastNonDeskTab = prev;
      appState.tab = 'groupDesk';
      return appState.lastNonDeskTab || 'overview';
    },

    exitStudioTarget(appState) {
      if (!appState || typeof appState !== 'object') return 'overview';
      const target = appState.lastNonDeskTab && appState.lastNonDeskTab !== 'groupDesk'
        ? appState.lastNonDeskTab
        : 'overview';
      return target;
    },

    toggleTraffic(st) {
      ensureSandboxFields(st);
      st.showTraffic = !st.showTraffic;
      if (!st.showTraffic) st.trafficFilter = [];
      return st.showTraffic;
    },

    toggleTrafficFilter(st, colorKey) {
      ensureSandboxFields(st);
      if (!st.showTraffic) {
        st.showTraffic = true;
        st.trafficFilter = [];
        return st.trafficFilter;
      }
      if (!TRAFFIC_FILTER_KEYS.includes(colorKey)) return st.trafficFilter;
      const set = new Set(st.trafficFilter);
      if (set.size === 0) set.add(colorKey);
      else if (set.has(colorKey)) set.delete(colorKey);
      else set.add(colorKey);
      st.trafficFilter = (set.size === 0 || set.size >= TRAFFIC_FILTER_KEYS.length)
        ? []
        : TRAFFIC_FILTER_KEYS.filter(k => set.has(k));
      return st.trafficFilter;
    },

    isTrafficFilterActive(st) {
      ensureSandboxFields(st);
      return st.showTraffic && st.trafficFilter.length > 0 && st.trafficFilter.length < TRAFFIC_FILTER_KEYS.length;
    },

    setIndicatorMode(st, mode) {
      ensureSandboxFields(st);
      if (!INDICATOR_MODES.includes(mode)) return st.indicatorMode;
      st.indicatorMode = mode;
      st.showTraffic = (mode === 'traffic');
      st.trafficFilter = [];
      st.gradeFilter = [];
      return st.indicatorMode;
    },

    setGradeMetric(st, metric) {
      ensureSandboxFields(st);
      if (!GRADE_METRICS.includes(metric)) return st.gradeMetric;
      const wasGrades = st.indicatorMode === 'grades';
      st.gradeMetric = metric;
      if (!wasGrades) {
        st.indicatorMode = 'grades';
        st.showTraffic = false;
        st.trafficFilter = [];
        st.gradeFilter = [];
      }
      return st.gradeMetric;
    },

    clickGradesPill(st) {
      ensureSandboxFields(st);
      if (st.indicatorMode === 'grades') {
        st.gradeMetric = st.gradeMetric === 'lastEvent' ? 'avg' : 'lastEvent';
        return { indicatorMode: st.indicatorMode, gradeMetric: st.gradeMetric };
      }
      Sandbox.setIndicatorMode(st, 'grades');
      return { indicatorMode: st.indicatorMode, gradeMetric: st.gradeMetric };
    },

    toggleGradeFilter(st, bucket) {
      ensureSandboxFields(st);
      if (st.indicatorMode !== 'grades') {
        st.indicatorMode = 'grades';
        st.showTraffic = false;
        st.trafficFilter = [];
        st.gradeFilter = [];
      }
      if (!GRADE_FILTER_KEYS.includes(bucket)) return st.gradeFilter;
      const set = new Set(st.gradeFilter);
      if (set.size === 0) set.add(bucket);
      else if (set.has(bucket)) set.delete(bucket);
      else set.add(bucket);
      st.gradeFilter = (set.size === 0 || set.size >= GRADE_FILTER_KEYS.length)
        ? []
        : GRADE_FILTER_KEYS.filter(k => set.has(k));
      return st.gradeFilter;
    },

    isGradeFilterActive(st) {
      ensureSandboxFields(st);
      return st.indicatorMode === 'grades' && st.gradeFilter.length > 0 && st.gradeFilter.length < GRADE_FILTER_KEYS.length;
    },

    matchesGradeFilter(member, cardId, st, realGroupsById) {
      if (!Sandbox.isGradeFilterActive(st)) return true;
      const g = (member && member.grade)
        ? member.grade
        : (st.gradeMetric === 'lastEvent'
          ? getStudentGroupLastEventGrade(member && member.t ? member.t.tz : member, (member && member.origGroupId) || cardId, realGroupsById)
          : getStudentGroupGrade(member && member.t ? member.t.tz : member, (member && member.origGroupId) || cardId, realGroupsById));
      return st.gradeFilter.includes(g.bucket);
    },

    matchesTrafficFilter(tz, st) {
      if (!Sandbox.isTrafficFilterActive(st)) return true;
      const status = getTrackingStatus(tz) || 'none';
      return st.trafficFilter.includes(status);
    },

    createState() {
      return ensureSandboxFields({
        subject: 'all',
        teacher: 'all',
        sort: 'alpha',
        trayOpen: true,
        items: [],
        nextZ: 10,
        hlTz: null,
        hlClass: null,
        loaded: true
      });
    },

    moveKeyOf,

    createTempGroup(st, title, pos) {
      ensureSandboxFields(st);
      const cleaned = String(title || '').trim().slice(0, 60);
      if (!cleaned) return null;
      const id = `temp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      st.tempGroups[id] = { id, title: cleaned };
      const spot = pos || findFreeSpot(st.items);
      const item = { id, x: spot.x, y: spot.y, w: DEFAULT_W, h: DEFAULT_H, z: ++st.nextZ, isTemp: true };
      st.items.push(item);
      return { id, title: cleaned, item };
    },

    /** פעולת תצוגה בלבד: מחזירה קבוצה בודדת לסל בלי למחוק גרירות, צבעים או קבוצה זמנית */
    returnGroupToTray(st, groupId) {
      ensureSandboxFields(st);
      st.items = st.items.filter(it => it.id !== groupId);
    },

    /** תאימות לאחור – מפנה לפעולת ההחזרה לסל (תצוגה בלבד) */
    removeGroupFromDesk(st, groupId) {
      Sandbox.returnGroupToTray(st, groupId);
    },

    /** פעולת תצוגה בלבד: מחזירה את כל הקבוצות לסל ושומרת על גרירות, צבעים וקבוצות זמניות */
    returnAllGroupsToTray(st) {
      ensureSandboxFields(st);
      st.items = [];
      st.hlTz = null;
      st.hlClass = null;
    },

    /** מחיקה יזומה של קבוצה זמנית: מסירה מהסל ומהשולחן ומחזירה את החניכים שנגררו אליה למקור */
    deleteTempGroup(st, groupId) {
      ensureSandboxFields(st);
      if (!st.tempGroups[groupId]) return false;
      delete st.tempGroups[groupId];
      st.items = st.items.filter(it => it.id !== groupId);
      Object.keys(st.moves).forEach(k => {
        if (st.moves[k] && st.moves[k].toGroupId === groupId) {
          delete st.moves[k];
        }
      });
      return true;
    },

    groupHasSandboxChanges(groupId, st) {
      ensureSandboxFields(st);
      return Object.values(st.moves).some(mv => mv && (mv.fromGroupId === groupId || mv.toGroupId === groupId));
    },

    moveStudent(st, tz, origGroupId, toGroupId, fromLabel, realGroupsById) {
      ensureSandboxFields(st);
      const sTz = String(tz || '');
      const sOrig = String(origGroupId || '');
      const sTo = String(toGroupId || '');
      if (!sTz || !sOrig || !sTo) return false;

      const key = moveKeyOf(sOrig, sTz);
      const existingMove = st.moves[key];
      const currentCardId = existingMove ? existingMove.toGroupId : sOrig;
      if (currentCardId === sTo) return false;

      /* חזרה לקבוצת המקור מוחקת את ההזזה הזמנית */
      if (sTo === sOrig) {
        if (st.moves[key]) {
          delete st.moves[key];
          return true;
        }
        return false;
      }

      /* מניעת כפילות: אם החניך כבר נמצא בקבוצת היעד (כחבר מקורי או מהזזה אחרת), אל תשכפל */
      const alreadyMovedIntoTarget = Object.values(st.moves).some(m => m && m.tz === sTz && m.toGroupId === sTo);
      if (alreadyMovedIntoTarget) return false;
      const targetReal = realGroupsById && realGroupsById.get(sTo);
      if (targetReal) {
        const isOrigMemberNotMovedOut = targetReal.members.some(m => m.t && String(m.t.tz) === sTz)
          && !st.moves[moveKeyOf(sTo, sTz)];
        if (isOrigMemberNotMovedOut) return false;
      }

      const label = String(fromLabel || (existingMove && existingMove.fromLabel) || sOrig).trim().slice(0, 40);
      st.moves[key] = { tz: sTz, fromGroupId: sOrig, toGroupId: sTo, fromLabel: label };
      return true;
    },

    returnStudent(st, tz, origGroupId) {
      ensureSandboxFields(st);
      const key = moveKeyOf(origGroupId, tz);
      if (!st.moves[key]) return false;
      delete st.moves[key];
      return true;
    },

    paintStudent(st, tz, brushKey) {
      ensureSandboxFields(st);
      const sTz = String(tz || '');
      if (!sTz) return false;
      if (brushKey === 'clear' || !brushKey) {
        if (st.brushMarks[sTz]) {
          delete st.brushMarks[sTz];
          return true;
        }
        return false;
      }
      if (!BRUSH_KEYS.includes(brushKey)) return false;
      if (st.brushMarks[sTz] === brushKey) {
        delete st.brushMarks[sTz];
      } else {
        st.brushMarks[sTz] = brushKey;
      }
      return true;
    },

    setBrushLabel(st, brushKey, label) {
      ensureSandboxFields(st);
      if (!BRUSH_KEYS.includes(brushKey)) return false;
      st.brushLabels[brushKey] = String(label ?? '').trim().slice(0, 28);
      return true;
    },

    /** איפוס מלא למצב המצבת – דורש אישור מפורש כשמועברת פונקציית confirmFn */
    resetSandbox(st, confirmFn) {
      ensureSandboxFields(st);
      if (typeof confirmFn === 'function') {
        if (!confirmFn(RESET_CONFIRM_MSG)) return false;
      } else if (confirmFn === false) {
        return false;
      }
      st.moves = {};
      st.tempGroups = {};
      st.brushMarks = {};
      st.activeBrush = null;
      st.trafficFilter = [];
      st.gradeFilter = [];
      st.activeBoardId = null;
      st.activeBoardName = '';
      st.missingStudentsCount = 0;
      st.inlineForm = null;
      st.legendOpen = false;
      st.savedMenuOpen = false;
      st.items = st.items.filter(it => !it.isTemp);
      st.savedFingerprint = Sandbox.snapshotFingerprint(st);
      return true;
    },

    /** טביעת אצבע דטרמיניסטית של מצב העריכה הנוכחי על השולחן לזיהוי שינויים שלא נשמרו */
    snapshotFingerprint(st) {
      ensureSandboxFields(st);
      const items = st.items.map(it => ({
        id: String(it.id),
        x: Math.round(Number(it.x) || 0),
        y: Math.round(Number(it.y) || 0),
        w: Math.round(Number(it.w) || DEFAULT_W),
        h: Math.round(Number(it.h) || DEFAULT_H),
        isTemp: !!it.isTemp
      })).sort((a, b) => a.id.localeCompare(b.id));
      const tempGroups = Object.keys(st.tempGroups).sort().map(k => [k, String(st.tempGroups[k]?.title || '')]);
      const moves = Object.keys(st.moves).sort().map(k => {
        const mv = st.moves[k];
        return [k, String(mv?.tz || ''), String(mv?.fromGroupId || ''), String(mv?.toGroupId || '')];
      });
      const brushMarks = Object.keys(st.brushMarks).sort().map(k => [k, String(st.brushMarks[k] || '')]);
      const brushLabels = BRUSH_KEYS.map(k => [k, String(st.brushLabels[k] ?? '')]);
      return JSON.stringify({ items, tempGroups, moves, brushMarks, brushLabels });
    },

    markClean(st) {
      ensureSandboxFields(st);
      st.savedFingerprint = Sandbox.snapshotFingerprint(st);
      return st.savedFingerprint;
    },

    isDirty(st) {
      ensureSandboxFields(st);
      const current = Sandbox.snapshotFingerprint(st);
      if (typeof st.savedFingerprint === 'string') return current !== st.savedFingerprint;
      const cleanBlank = JSON.stringify({
        items: [],
        tempGroups: [],
        moves: [],
        brushMarks: [],
        brushLabels: BRUSH_KEYS.map(k => [k, DEFAULT_BRUSH_LABELS[k]])
      });
      return current !== cleanBlank;
    },

    /** פתיחת שולחן חדש ונקי – מנתקת את השולחן השמור הקודם (בלי למחוק אותו) ומשאירה את סינון הסל */
    startNewDesk(st) {
      ensureSandboxFields(st);
      st.activeBoardId = null;
      st.activeBoardName = '';
      st.items = [];
      st.tempGroups = {};
      st.moves = {};
      st.brushMarks = {};
      st.brushLabels = cloneBrushLabels(null);
      st.activeBrush = null;
      st.trafficFilter = [];
      st.gradeFilter = [];
      st.hlTz = null;
      st.hlClass = null;
      st.missingStudentsCount = 0;
      st.inlineForm = null;
      st.legendOpen = false;
      st.savedMenuOpen = false;
      st.savedFingerprint = Sandbox.snapshotFingerprint(st);
      return true;
    },

    /** בקשה לפתיחת שולחן חדש: ללא אישור אם נקי; עם דיאלוג אישור אם יש שינויים שלא נשמרו */
    async requestNewDesk(st, confirmFn) {
      ensureSandboxFields(st);
      if (!Sandbox.isDirty(st)) {
        Sandbox.startNewDesk(st);
        return { started: true, prompted: false };
      }
      const ok = typeof confirmFn === 'function' ? await confirmFn() : false;
      if (!ok) return { started: false, prompted: true };
      Sandbox.startNewDesk(st);
      return { started: true, prompted: true };
    },

    resolveCardMembers(cardId, st, realGroupsById, traineesByTz) {
      ensureSandboxFields(st);
      const members = [];
      const seen = new Set();
      let missingCount = 0;

      const realGroup = realGroupsById && realGroupsById.get(cardId);
      if (realGroup && Array.isArray(realGroup.members)) {
        realGroup.members.forEach(m => {
          if (!m || !m.t) return;
          const tz = String(m.t.tz);
          const key = moveKeyOf(cardId, tz);
          if (st.moves[key]) return; // הוזז לקבוצה אחרת על השולחן
          if (seen.has(tz)) return;
          seen.add(tz);
          members.push({ t: m.t, origGroupId: cardId, moved: false, fromLabel: '' });
        });
      }

      Object.values(st.moves).forEach(mv => {
        if (!mv || mv.toGroupId !== cardId) return;
        const tz = String(mv.tz);
        if (seen.has(tz)) return;
        const t = traineesByTz && traineesByTz.get(tz);
        if (!t) {
          missingCount++;
          return;
        }
        seen.add(tz);
        members.push({
          t,
          origGroupId: mv.fromGroupId,
          moved: mv.fromGroupId !== cardId,
          fromLabel: mv.fromLabel || mv.fromGroupId
        });
      });

      const classCounts = new Map();
      const trafficCounts = { red: 0, orange: 0, green: 0 };
      const gradeCounts = { low: 0, mid: 0, high: 0, none: 0 };
      const brushCounts = { b1: 0, b2: 0, b3: 0, b4: 0 };

      const useLastEvent = st.indicatorMode === 'grades' && st.gradeMetric === 'lastEvent';
      const latestEventCache = useLastEvent ? new Map() : null;

      members.forEach(m => {
        const ck = m.t.classKey || '';
        if (ck) classCounts.set(ck, (classCounts.get(ck) || 0) + 1);
        const status = getTrackingStatus(m.t.tz);
        if (status && trafficCounts[status] !== undefined) trafficCounts[status]++;
        const grade = useLastEvent
          ? getStudentGroupLastEventGrade(m.t.tz, m.origGroupId || cardId, realGroupsById, latestEventCache)
          : getStudentGroupGrade(m.t.tz, m.origGroupId || cardId, realGroupsById);
        m.grade = grade;
        if (gradeCounts[grade.bucket] !== undefined) gradeCounts[grade.bucket]++;
        const b = st.brushMarks[String(m.t.tz)];
        if (b && brushCounts[b] !== undefined) brushCounts[b]++;
      });

      const classes = [...classCounts.entries()]
        .map(([classKey, n]) => ({ classKey, n }))
        .sort((a, b) => natural(safeClassLabel(a.classKey), safeClassLabel(b.classKey)));

      const activeMode = st.indicatorMode === 'grades' ? 'grades' : 'traffic';
      const filterActive = activeMode === 'grades'
        ? Sandbox.isGradeFilterActive(st)
        : Sandbox.isTrafficFilterActive(st);
      const filterMode = filterActive ? activeMode : null;
      const visibleMembers = filterActive
        ? (activeMode === 'grades'
          ? members.filter(m => Sandbox.matchesGradeFilter(m, cardId, st, realGroupsById))
          : members.filter(m => Sandbox.matchesTrafficFilter(m.t.tz, st)))
        : members;
      const visibleTotal = visibleMembers.length;
      const countLabel = filterActive ? `${visibleTotal}/${members.length}` : String(members.length);

      return {
        members,
        visibleMembers,
        total: members.length,
        visibleTotal,
        filterActive,
        filterMode,
        countLabel,
        classes,
        missingCount,
        trafficCounts,
        gradeCounts,
        brushCounts
      };
    },

    buildSnapshot(st, name, existingId, meta) {
      ensureSandboxFields(st);
      const cleanedName = String(name || '').trim().slice(0, 60);
      if (!cleanedName) return null;
      const id = existingId || `board_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const updatedAt = (meta && Number.isFinite(meta.updatedAt)) ? meta.updatedAt : Date.now();
      const updatedBy = String((meta && meta.updatedBy) || 'צוות').trim().slice(0, 50) || 'צוות';
      return {
        id,
        name: cleanedName,
        version: 1,
        updatedAt,
        updatedBy,
        snapshot: {
          subject: st.subject || 'all',
          teacher: st.teacher || 'all',
          sort: 'alpha',
          indicatorMode: st.indicatorMode === 'grades' ? 'grades' : 'traffic',
          showTraffic: !!st.showTraffic,
          items: st.items.map(it => ({
            id: String(it.id),
            x: Math.round(Number(it.x) || PAD),
            y: Math.round(Number(it.y) || PAD),
            w: Math.round(Number(it.w) || DEFAULT_W),
            h: Math.round(Number(it.h) || DEFAULT_H),
            z: Math.round(Number(it.z) || 10),
            isTemp: !!it.isTemp
          })),
          tempGroups: Object.fromEntries(
            Object.entries(st.tempGroups).map(([k, v]) => [k, { id: String(v.id || k), title: String(v.title || '').slice(0, 60) }])
          ),
          moves: Object.fromEntries(
            Object.entries(st.moves).map(([k, mv]) => [k, {
              tz: String(mv.tz),
              fromGroupId: String(mv.fromGroupId),
              toGroupId: String(mv.toGroupId),
              fromLabel: String(mv.fromLabel || '').slice(0, 40)
            }])
          ),
          brushMarks: Object.fromEntries(
            Object.entries(st.brushMarks).filter(([, b]) => BRUSH_KEYS.includes(b))
          ),
          brushLabels: cloneBrushLabels(st.brushLabels)
        }
      };
    },

    applySnapshot(st, boardOrSnap, realGroupsById, traineesByTz) {
      ensureSandboxFields(st);
      if (!boardOrSnap || typeof boardOrSnap !== 'object') return { missingStudents: 0, missingGroups: 0 };
      const snapshot = (boardOrSnap.snapshot && typeof boardOrSnap.snapshot === 'object') ? boardOrSnap.snapshot : boardOrSnap;
      const boardId = typeof boardOrSnap.id === 'string' ? boardOrSnap.id : (typeof snapshot.id === 'string' ? snapshot.id : null);

      const nextTemp = {};
      if (snapshot.tempGroups && typeof snapshot.tempGroups === 'object') {
        Object.entries(snapshot.tempGroups).forEach(([k, v]) => {
          if (v && typeof v.title === 'string' && v.title.trim()) {
            nextTemp[k] = { id: String(v.id || k), title: v.title.trim().slice(0, 60) };
          }
        });
      }

      let missingGroups = 0;
      const validItemIds = new Set();
      const nextItems = [];
      (Array.isArray(snapshot.items) ? snapshot.items : []).forEach((it, idx) => {
        if (!it || typeof it.id !== 'string') return;
        const isTemp = !!it.isTemp || !!nextTemp[it.id];
        if (!isTemp && realGroupsById && !realGroupsById.has(it.id)) {
          missingGroups++;
          return;
        }
        if (isTemp && !nextTemp[it.id]) return;
        if (validItemIds.has(it.id)) return;
        validItemIds.add(it.id);
        nextItems.push({
          id: it.id,
          x: Math.round(Number(it.x) || PAD),
          y: Math.round(Number(it.y) || PAD),
          w: Math.max(MIN_W, Math.round(Number(it.w) || DEFAULT_W)),
          h: Math.max(MIN_H, Math.round(Number(it.h) || DEFAULT_H)),
          z: Math.round(Number(it.z) || (idx + 2)),
          isTemp
        });
      });

      const missingTzSet = new Set();
      const nextMoves = {};
      if (snapshot.moves && typeof snapshot.moves === 'object') {
        Object.entries(snapshot.moves).forEach(([k, mv]) => {
          if (!mv || !mv.tz || !mv.fromGroupId || !mv.toGroupId) return;
          const tz = String(mv.tz);
          if (traineesByTz && !traineesByTz.has(tz)) {
            missingTzSet.add(tz);
            return;
          }
          /* שמור הזזה כל עוד קבוצת היעד קיימת (על השולחן או בסל – אמיתית או זמנית) */
          const targetExists = validItemIds.has(mv.toGroupId)
            || !!nextTemp[mv.toGroupId]
            || !!(realGroupsById && realGroupsById.has(mv.toGroupId));
          if (!targetExists) return;
          nextMoves[k] = {
            tz,
            fromGroupId: String(mv.fromGroupId),
            toGroupId: String(mv.toGroupId),
            fromLabel: String(mv.fromLabel || mv.fromGroupId).slice(0, 40)
          };
        });
      }

      const nextBrushMarks = {};
      if (snapshot.brushMarks && typeof snapshot.brushMarks === 'object') {
        Object.entries(snapshot.brushMarks).forEach(([tz, b]) => {
          if (!BRUSH_KEYS.includes(b)) return;
          const sTz = String(tz);
          if (traineesByTz && !traineesByTz.has(sTz)) {
            missingTzSet.add(sTz);
            return;
          }
          nextBrushMarks[sTz] = b;
        });
      }

      st.tempGroups = nextTemp;
      st.items = nextItems;
      st.nextZ = Math.max(10, ...nextItems.map(it => it.z + 1));
      st.moves = nextMoves;
      st.brushMarks = nextBrushMarks;
      st.brushLabels = cloneBrushLabels(snapshot.brushLabels);
      st.sort = 'alpha';
      if (typeof snapshot.subject === 'string' && snapshot.subject) st.subject = snapshot.subject;
      if (typeof snapshot.teacher === 'string' && snapshot.teacher) st.teacher = snapshot.teacher;
      if (INDICATOR_MODES.includes(snapshot.indicatorMode)) {
        st.indicatorMode = snapshot.indicatorMode;
        st.showTraffic = typeof snapshot.showTraffic === 'boolean'
          ? snapshot.showTraffic
          : (st.indicatorMode === 'traffic');
      } else {
        st.indicatorMode = 'traffic';
        if (typeof snapshot.showTraffic === 'boolean') st.showTraffic = snapshot.showTraffic;
      }
      st.activeBrush = null;
      st.trafficFilter = [];
      st.gradeFilter = [];
      st.hlTz = null;
      st.hlClass = null;
      st.activeBoardId = boardId;
      st.activeBoardName = typeof boardOrSnap.name === 'string' ? boardOrSnap.name.trim() : '';
      st.missingStudentsCount = missingTzSet.size;
      st.inlineForm = null;
      st.legendOpen = false;
      st.savedMenuOpen = false;
      st.savedFingerprint = Sandbox.snapshotFingerprint(st);

      return { missingStudents: missingTzSet.size, missingGroups };
    },

    normalizeBoardRecord(raw) {
      if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || typeof raw.name !== 'string') return null;
      const name = raw.name.trim().slice(0, 60);
      if (!name) return null;
      let updatedAt = 0;
      if (typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt)) updatedAt = raw.updatedAt;
      else if (typeof raw.updatedAt === 'string' && Number.isFinite(Date.parse(raw.updatedAt))) updatedAt = Date.parse(raw.updatedAt);
      else if (typeof raw.savedAt === 'string' && Number.isFinite(Date.parse(raw.savedAt))) updatedAt = Date.parse(raw.savedAt);
      const updatedBy = String(raw.updatedBy || 'צוות').trim().slice(0, 50) || 'צוות';
      const src = (raw.snapshot && typeof raw.snapshot === 'object') ? raw.snapshot : raw;
      const snapshot = {
        subject: typeof src.subject === 'string' ? src.subject : 'all',
        teacher: typeof src.teacher === 'string' ? src.teacher : 'all',
        sort: 'alpha',
        indicatorMode: src.indicatorMode === 'grades' ? 'grades' : 'traffic',
        showTraffic: !!src.showTraffic,
        items: Array.isArray(src.items) ? src.items.map(it => ({
          id: String(it.id),
          x: Math.round(Number(it.x) || PAD),
          y: Math.round(Number(it.y) || PAD),
          w: Math.round(Number(it.w) || DEFAULT_W),
          h: Math.round(Number(it.h) || DEFAULT_H),
          z: Math.round(Number(it.z) || 10),
          isTemp: !!it.isTemp
        })) : [],
        tempGroups: src.tempGroups && typeof src.tempGroups === 'object' ? src.tempGroups : {},
        moves: src.moves && typeof src.moves === 'object' ? src.moves : {},
        brushMarks: src.brushMarks && typeof src.brushMarks === 'object' ? src.brushMarks : {},
        brushLabels: cloneBrushLabels(src.brushLabels)
      };
      const rec = { id: raw.id, name, version: 1, updatedAt, updatedBy, snapshot };
      if (raw._localOnly) rec._localOnly = true;
      return rec;
    },

    loadSavedBoards(storage) {
      try {
        const store = storage || window.localStorage;
        const raw = store && store.getItem(SAVED_BOARDS_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed
          .map(Sandbox.normalizeBoardRecord)
          .filter(Boolean)
          .sort((a, b) => (b.updatedAt - a.updatedAt) || natural(a.name, b.name));
      } catch (e) {
        return [];
      }
    },

    saveBoard(storage, st, name, existingId, meta) {
      const store = storage || window.localStorage;
      const doc = Sandbox.buildSnapshot(st, name, existingId, meta);
      if (!doc) return null;
      const boards = Sandbox.loadSavedBoards(store);
      const idx = boards.findIndex(b => b.id === doc.id);
      if (idx >= 0) boards[idx] = doc;
      else boards.unshift(doc);
      boards.sort((a, b) => (b.updatedAt - a.updatedAt) || natural(a.name, b.name));
      try {
        store.setItem(SAVED_BOARDS_KEY, JSON.stringify(boards));
      } catch (e) {
        return null;
      }
      st.activeBoardId = doc.id;
      st.activeBoardName = doc.name;
      st.savedFingerprint = Sandbox.snapshotFingerprint(st);
      return doc;
    },

    deleteSavedBoard(storage, boardId) {
      const store = storage || window.localStorage;
      const boards = Sandbox.loadSavedBoards(store);
      const next = boards.filter(b => b.id !== boardId);
      if (next.length === boards.length) return false;
      try {
        store.setItem(SAVED_BOARDS_KEY, JSON.stringify(next));
      } catch (e) {
        return false;
      }
      return true;
    },

    formatCopyLists(st, realGroupsById, traineesByTz) {
      ensureSandboxFields(st);
      if (!st.items.length) return '';
      const lines = [];
      st.items.forEach(it => {
        const isTemp = !!it.isTemp || !!st.tempGroups[it.id];
        const temp = st.tempGroups[it.id];
        const g = realGroupsById && realGroupsById.get(it.id);
        const title = isTemp
          ? `${(temp && temp.title) || 'קבוצה זמנית'} (זמנית)`
          : g ? `${g.subject} · ${g.teacher || 'ללא מורה'} [${g.groupId}]` : it.id;
        const resolved = Sandbox.resolveCardMembers(it.id, st, realGroupsById, traineesByTz);
        const sorted = sortMembersAlpha(resolved.visibleMembers);
        lines.push(`${title} (${resolved.countLabel}):`);
        if (!sorted.length) {
          const emptyFiltered = resolved.filterMode === 'grades'
            ? '  (אין חניכים בטווחי הציון שנבחרו)'
            : '  (אין חניכים בצבעי הרמזור שנבחרו)';
          lines.push(resolved.filterActive ? emptyFiltered : '  (ללא חניכים)');
        } else {
          sorted.forEach((m, i) => {
            const cls = safeClassLabel(m.t.classKey);
            const brushKey = st.brushMarks[String(m.t.tz)];
            const brushTag = brushKey && st.brushLabels[brushKey] ? ` · ${st.brushLabels[brushKey]}` : '';
            const movedTag = m.moved ? ` (מ־${m.fromLabel})` : '';
            lines.push(`  ${i + 1}. ${m.t.name}${cls ? ` (${cls})` : ''}${brushTag}${movedTag}`);
          });
        }
        lines.push('');
      });
      return lines.join('\n').trim();
    }
  };

  function sortMembersAlpha(members) {
    return [...members].sort((a, b) => a.t.name.localeCompare(b.t.name, 'he'));
  }

  function buildTraineesMap(allGroups) {
    const map = new Map();
    if (typeof Store !== 'undefined' && Store.trainees && typeof Store.trainees.forEach === 'function') {
      Store.trainees.forEach(t => {
        if (t && t.tz && t.inRoster !== false) map.set(String(t.tz), t);
      });
    }
    (allGroups || []).forEach(g => {
      (g.members || []).forEach(m => {
        if (m && m.t && m.t.tz && !map.has(String(m.t.tz))) {
          map.set(String(m.t.tz), m.t);
        }
      });
    });
    return map;
  }

  function loadPersisted() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      return {
        trayOpen: parsed.trayOpen !== false,
        indicatorMode: parsed.indicatorMode === 'grades' ? 'grades' : 'traffic',
        showTraffic: parsed.showTraffic === true,
        brushLabels: parsed.brushLabels ? cloneBrushLabels(parsed.brushLabels) : null
      };
    } catch (e) {
      return null;
    }
  }

  function savePersisted(st) {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
        trayOpen: st.trayOpen,
        indicatorMode: st.indicatorMode === 'grades' ? 'grades' : 'traffic',
        showTraffic: !!st.showTraffic,
        brushLabels: cloneBrushLabels(st.brushLabels)
      }));
    } catch (e) { /* שמירה מקומית שקטה בלבד */ }
  }

  function ensureLoaded(app) {
    const st = ensureSandboxFields(app.state.groupDesk);
    if (st.loaded) return st;
    st.loaded = true;
    const saved = loadPersisted();
    if (saved) {
      st.trayOpen = saved.trayOpen;
      st.indicatorMode = saved.indicatorMode;
      if (saved.brushLabels) st.brushLabels = saved.brushLabels;
    }
    st.showTraffic = (st.indicatorMode !== 'grades');
    return st;
  }

  function canvasWidth() {
    const canvas = document.querySelector('#groupDeskRoot .gd-canvas');
    return canvas && canvas.clientWidth > 260 ? canvas.clientWidth : 940;
  }

  /** מוצא משבצת פנויה נקייה על השולחן ללא חפיפה לקופסאות קיימות */
  function findFreeSpot(items, w = DEFAULT_W, h = DEFAULT_H) {
    const cw = canvasWidth();
    const cols = Math.max(1, Math.floor((cw - PAD) / (w + GAP)));
    const overlaps = (x, y) => items.some(it =>
      x < it.x + it.w + 8 && x + w + 8 > it.x && y < it.y + it.h + 8 && y + h + 8 > it.y
    );
    for (let row = 0; row < 40; row++) {
      for (let col = 0; col < cols; col++) {
        /* פריסה מימין לשמאל ב-RTL */
        const x = Math.max(PAD, cw - PAD - w - col * (w + GAP));
        const y = PAD + row * (h + GAP);
        if (!overlaps(x, y)) return { x: Math.round(x), y: Math.round(y) };
      }
    }
    return { x: PAD, y: PAD + items.length * 28 };
  }

  /** סידור נקי של כל הקופסאות על השולחן ברשת אחידה ללא חפיפה (RTL: ימין לשמאל) */
  function tidyItems(items) {
    if (!items.length) return;
    const cw = canvasWidth();
    const w = DEFAULT_W, h = DEFAULT_H;
    const cols = Math.max(1, Math.floor((cw - PAD) / (w + GAP)));
    items.forEach((it, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      it.w = w;
      it.h = h;
      it.x = Math.round(Math.max(PAD, cw - PAD - w - col * (w + GAP)));
      it.y = Math.round(PAD + row * (h + GAP));
      it.z = idx + 2;
    });
  }

  function applyLiveHighlights(root, st, hoverTz = null) {
    if (!root) return;
    const activeTz = hoverTz || st.hlTz || '';
    const activeCls = st.hlClass || '';
    root.querySelectorAll('.gd-stu-row').forEach(row => {
      const matchStu = !!activeTz && row.dataset.tz === activeTz;
      const matchCls = !!activeCls && row.dataset.class === activeCls;
      row.classList.toggle('is-hl-student', matchStu);
      row.classList.toggle('is-hl-class', !matchStu && matchCls);
    });
    root.querySelectorAll('.gd-cls-pill').forEach(pill => {
      const on = !!activeCls && pill.dataset.class === activeCls;
      pill.setAttribute('aria-pressed', String(on));
      pill.classList.toggle('is-active', on);
    });
  }

  function clearCardDropHighlights(root) {
    if (!root) return;
    root.querySelectorAll('.gd-card.is-stu-drop-over').forEach(c => c.classList.remove('is-stu-drop-over'));
  }

  /* ===================================================================
     Fullscreen API – עטיפות בטוחות (ללא חריגות בסביבות חסומות / Node)
     =================================================================== */
  const hasDoc = () => typeof document !== 'undefined' && !!document.documentElement;

  function fsElement() {
    if (!hasDoc()) return null;
    return document.fullscreenElement || document.webkitFullscreenElement || null;
  }

  /** מבקש מסך מלא של הדפדפן. חייב להיקרא סינכרונית בתוך אירוע משתמש. מחזיר Promise (תמיד בלי דחייה חופשית) או null. */
  function requestFs() {
    if (!hasDoc() || fsElement()) return null;
    try {
      const el = document.documentElement;
      const fn = el.requestFullscreen || el.webkitRequestFullscreen;
      if (typeof fn !== 'function') return null;
      const res = fn.call(el);
      if (res && typeof res.then === 'function') {
        res.then(() => {}, () => {});
        return res;
      }
      return Promise.resolve(res);
    } catch (e) {
      return null;
    }
  }

  function exitFs() {
    if (!fsElement()) return;
    try {
      const fn = document.exitFullscreen || document.webkitExitFullscreen;
      if (typeof fn === 'function') {
        const res = fn.call(document);
        if (res && typeof res.catch === 'function') res.catch(() => {});
      }
    } catch (e) { /* הסביבה חוסמת – הסטודיו ממשיך לעבוד בחלון הרגיל */ }
  }

  /** מעדכן את כפתור [⛶] לפי מצב המסך המלא הנוכחי (בלי רינדור מחדש) */
  function syncFsButtons() {
    if (!hasDoc() || typeof document.querySelectorAll !== 'function') return;
    const on = !!fsElement();
    const label = on ? 'יציאה ממסך מלא' : 'מסך מלא';
    document.querySelectorAll('[data-act="gdToggleFullscreen"]').forEach(btn => {
      btn.dataset.fs = on ? 'on' : 'off';
      btn.title = label;
      btn.setAttribute('aria-label', label);
      btn.setAttribute('aria-pressed', String(on));
    });
  }

  /** חלון הסתדרות לאחר בקשת מסך מלא: 180ms לאחר fullscreenchange (או fallback מקסימלי 260ms) למניעת הבהוב Firefox */
  function afterFullscreenSettle(fsPromise, cb) {
    if (!fsPromise || !hasDoc()) { cb(); return; }
    let done = false;
    let fallbackTimer = null;
    let postTimer = null;
    const cleanup = () => {
      if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = null; }
      if (postTimer) { clearTimeout(postTimer); postTimer = null; }
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
    };
    const finishNow = () => {
      if (done) return;
      done = true;
      cleanup();
      cb();
    };
    const onFsChange = () => {
      if (done) return;
      if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = null; }
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
      postTimer = setTimeout(finishNow, STUDIO_TIMING.FS_POST_CHANGE_MS);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    fsPromise.then(() => {}, finishNow);
    fallbackTimer = setTimeout(finishNow, STUDIO_TIMING.FS_SETTLE_MS);
  }

  function nextFrames(n, cb) {
    const raf = typeof window !== 'undefined' && window.requestAnimationFrame
      ? window.requestAnimationFrame.bind(window)
      : f => setTimeout(f, 16);
    const step = k => (k <= 0 ? cb() : raf(() => step(k - 1)));
    step(n);
  }

  /** מעביר את שכבת השולחן לילד ישיר של body – שומר על שכבת position:fixed מהדשבורד שנעשה עליו transform/filter */
  function mountPanelLayer() {
    if (!hasDoc() || !document.body) return;
    const panel = document.getElementById('panel-groupDesk');
    if (panel && panel.parentNode !== document.body) document.body.appendChild(panel);
  }

  function mountEdge() {
    if (!hasDoc() || !document.body || document.querySelector('.gd-unroll-edge')) return;
    const edge = document.createElement('div');
    edge.className = 'gd-unroll-edge';
    edge.setAttribute('aria-hidden', 'true');
    document.body.appendChild(edge);
  }

  function unmountEdge() {
    if (!hasDoc()) return;
    const edge = document.querySelector('.gd-unroll-edge');
    if (edge && edge.parentNode) edge.parentNode.removeChild(edge);
  }

  /* ===================================================================
     Studio – בקר מעברים (כניסה/יציאה קולנועית + Fullscreen).
     מחלקה טהורה המקבלת סביבה (env) – ניתנת לבדיקה ב-Node ללא DOM.
     =================================================================== */
  const STUDIO_TIMING = { ENTER_MS: 820, ENTER_TAIL_MS: 1120, EXIT_MS: 620, FS_POST_CHANGE_MS: 180, FS_SETTLE_MS: 260 };
  const STUDIO_CLASSES = [
    'group-desk-studio', 'gd-studio-prep', 'gd-studio-retreat',
    'gd-studio-entering', 'gd-studio-hidden-bg', 'group-desk-exiting'
  ];

  function createStudioController(env) {
    const T = STUDIO_TIMING;
    const ctl = {
      phase: 'idle', // idle | prep | entering | active | exiting
      busy: false,   // isTransitioning guard
      prevTab: 'overview',
      prevScroll: 0,
      timers: [],
      gen: 0
    };
    const safe = (fn, fallback) => { try { return fn(); } catch (e) { return fallback; } };
    const later = (fn, ms) => { const id = env.setTimeout(fn, ms); ctl.timers.push(id); return id; };
    const clearTimers = () => { ctl.timers.splice(0).forEach(id => env.clearTimeout(id)); };

    function finishEnterInstant() {
      env.classes.remove('gd-studio-prep');
      env.classes.add('gd-studio-retreat', 'gd-studio-hidden-bg');
      env.hidePanel(ctl.prevTab);
      ctl.phase = 'active';
      ctl.busy = false;
    }

    function startEntering(gen) {
      if (ctl.gen !== gen || ctl.phase !== 'prep') return;
      env.mountEdge();
      env.classes.remove('gd-studio-prep');
      env.classes.add('gd-studio-retreat', 'gd-studio-entering');
      ctl.phase = 'entering';
      later(() => {
        if (ctl.gen !== gen || ctl.phase !== 'entering') return;
        ctl.phase = 'active';
        ctl.busy = false;
        env.hidePanel(ctl.prevTab);
        env.classes.add('gd-studio-hidden-bg');
        env.unmountEdge();
      }, T.ENTER_MS);
      later(() => {
        if (ctl.gen !== gen) return;
        env.classes.remove('gd-studio-entering');
      }, T.ENTER_TAIL_MS);
    }

    function finishExit() {
      clearTimers();
      ctl.gen++;
      env.classes.remove(...STUDIO_CLASSES);
      env.hidePanel('groupDesk');
      env.unmountEdge();
      ctl.phase = 'idle';
      ctl.busy = false;
      /* רק בסוף האנימציה – כך ששינוי החלון של כרום לא יקפיץ במהלך הקיפול */
      if (safe(() => env.fullscreenElement(), null)) safe(() => env.exitFullscreen());
    }

    ctl.enter = function () {
      if (ctl.busy || ctl.phase !== 'idle') return false;
      const st = env.state;
      const prev = st.tab && st.tab !== 'groupDesk'
        ? st.tab
        : (st.lastNonDeskTab && st.lastNonDeskTab !== 'groupDesk' ? st.lastNonDeskTab : 'overview');
      st.lastNonDeskTab = prev;
      ctl.prevTab = prev;
      ctl.busy = true;
      ctl.phase = 'prep';
      const gen = ++ctl.gen;
      /* 1. מסך מלא – סינכרונית בתוך האירוע הישיר של המשתמש (בלי await לפניו) */
      const fsPromise = safe(() => env.requestFullscreen(), null);
      ctl.prevScroll = safe(() => env.getScroll(), 0);
      safe(() => env.prepare && env.prepare());
      env.classes.add('group-desk-studio', 'gd-studio-prep');
      try {
        env.showTab('groupDesk', { internal: true, keep: prev });
      } catch (err) {
        ctl.teardownImmediate();
        throw err;
      }
      safe(() => env.setScroll(ctl.prevScroll));
      /* 2. חלון הסתדרות (180ms אחרי fullscreenchange / fallback 260ms) + שני requestAnimationFrame – רץ תמיד ללא תלות ב-reduced-motion */
      env.afterFullscreenSettle(fsPromise, () => env.nextFrames(2, () => startEntering(gen)));
      return true;
    };

    ctl.exit = function () {
      if (ctl.busy) return false;
      const target = Sandbox.exitStudioTarget(env.state);
      if (ctl.phase === 'idle') {
        env.showTab(target, { internal: true });
        return false;
      }
      ctl.busy = true;
      ctl.phase = 'exiting';
      clearTimers();
      ctl.gen++;
      /* הדשבורד נחשף מתחתיו לפני הקיפול; הפאנל הירוק נשאר גלוי (keep) עד סוף האנימציה */
      env.showTab(target, { internal: true, keep: 'groupDesk' });
      safe(() => env.setScroll(ctl.prevScroll));
      env.classes.remove('gd-studio-prep', 'gd-studio-entering', 'gd-studio-hidden-bg', 'gd-studio-retreat');
      env.classes.add('group-desk-exiting');
      env.mountEdge();
      later(finishExit, T.EXIT_MS);
      return true;
    };

    /** יציאה מיידית ללא אנימציה (ניווט ללשונית אחרת דרך שינוי אחר מהכפתור חזרה) */
    ctl.teardownImmediate = function () {
      clearTimers();
      ctl.gen++;
      env.classes.remove(...STUDIO_CLASSES);
      safe(() => env.unmountEdge());
      safe(() => env.hidePanel('groupDesk'));
      ctl.phase = 'idle';
      ctl.busy = false;
      if (safe(() => env.fullscreenElement(), null)) safe(() => env.exitFullscreen());
    };

    return ctl;
  }

  function createBrowserEnv(app) {
    const body = document.body;
    const main = () => document.getElementById('mainContent');
    return {
      state: app.state,
      classes: {
        add: (...names) => body.classList.add(...names),
        remove: (...names) => body.classList.remove(...names)
      },
      prepare: mountPanelLayer,
      requestFullscreen: requestFs,
      afterFullscreenSettle,
      nextFrames,
      exitFullscreen: exitFs,
      fullscreenElement: fsElement,
      showTab: (name, opts) => app.showTab(name, opts),
      hidePanel: id => { const p = document.getElementById(`panel-${id}`); if (p) p.hidden = true; },
      getScroll: () => (main() ? main().scrollTop : 0),
      setScroll: v => { if (main()) main().scrollTop = v; },
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: id => clearTimeout(id),
      reducedMotion: () => !!(typeof window !== 'undefined' && window.matchMedia &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches),
      mountEdge,
      unmountEdge
    };
  }

  const Studio = {
    TIMING: STUDIO_TIMING,
    CLASSES: STUDIO_CLASSES,
    createController: createStudioController,

    get(app) {
      if (!app._gdStudioCtl) {
        app._gdStudioCtl = createStudioController(createBrowserEnv(app));
        /* Esc במסך מלא יוצא רק מה-Fullscreen של הדפדפן – הסטודיו נשאר; רק מעדכנים את כפתור [⛶] */
        document.addEventListener('fullscreenchange', syncFsButtons);
        document.addEventListener('webkitfullscreenchange', syncFsButtons);
      }
      return app._gdStudioCtl;
    },

    /** מופעל מ-App.showTab (this = App). true = הקריאה טופלה ע"י הסטודיו */
    interceptShowTab(name, opts) {
      if (opts && opts.internal) return false;
      if (!hasDoc() || !document.body) return false;
      const ctl = Studio.get(this);
      if (name === 'groupDesk') {
        if (ctl.phase === 'idle') { ctl.enter(); return true; }
        return ctl.busy; /* במעבר – מתעלמים; בסטודיו פעיל – רענון רגיל */
      }
      if (ctl.phase !== 'idle') ctl.teardownImmediate();
      return false;
    }
  };

  /* ===================================================================
     Dialog – דיאלוג אישור מעוצב בתוך ה-DOM (window.confirm/prompt זורקים את כרום ממסך מלא).
     Enter = אישור, Escape = ביטול (בלי לסגור את השולחן). בלי DOM (Node) – מחזיר opts.fallback (ברירת מחדל false).
     =================================================================== */
  const Dialog = {
    _active: null,

    isOpen() { return !!Dialog._active; },

    close(result) { if (Dialog._active) Dialog._active.close(!!result); },

    confirm(opts) {
      const o = opts || {};
      const fallback = typeof o.fallback === 'boolean' ? o.fallback : false;
      if (typeof document === 'undefined' || !document.body || typeof document.createElement !== 'function') {
        return Promise.resolve(fallback);
      }
      if (Dialog._active) Dialog._active.close(false);
      return new Promise(resolve => {
        const host = document.getElementById('panel-groupDesk') || document.body;
        const prevFocus = document.activeElement;
        const openedAt = Date.now();
        const el = (tag, cls, text) => {
          const n = document.createElement(tag);
          if (cls) n.className = cls;
          if (text !== undefined) n.textContent = text;
          return n;
        };
        const scrim = el('div', 'gd-dialog-scrim');
        const box = el('div', `gd-dialog${o.danger ? ' is-danger' : ''}`);
        box.setAttribute('role', 'alertdialog');
        box.setAttribute('aria-modal', 'true');
        box.setAttribute('aria-labelledby', 'gdDlgTitle');
        box.setAttribute('aria-describedby', 'gdDlgMsg');
        const title = el('h3', 'gd-dialog-title', o.title || 'אישור פעולה');
        title.id = 'gdDlgTitle';
        const msg = el('p', 'gd-dialog-msg', o.message || '');
        msg.id = 'gdDlgMsg';
        const actions = el('div', 'gd-dialog-actions');
        const cancel = el('button', 'gd-pill-btn gd-dialog-cancel', o.cancelLabel || 'ביטול');
        cancel.type = 'button';
        const ok = el('button', `gd-pill-btn gd-dialog-ok${o.danger ? ' is-danger' : ' is-accent'}`, o.confirmLabel || 'אישור');
        ok.type = 'button';
        actions.appendChild(cancel);
        actions.appendChild(ok);
        box.appendChild(title);
        box.appendChild(msg);
        box.appendChild(actions);
        scrim.appendChild(box);

        let closed = false;
        const onKey = e => {
          if (e.key === 'Escape') {
            e.preventDefault(); e.stopPropagation();
            close(false);
            return;
          }
          if (e.key === 'Enter') {
            const t = e.target;
            if (t && t.tagName === 'BUTTON' && box.contains(t)) return; /* הפעלה ידידותית של הכפתור הממוקד */
            e.preventDefault(); e.stopPropagation();
            close(true);
            return;
          }
          if (e.key === 'Tab') {
            const order = [cancel, ok];
            const idx = order.indexOf(document.activeElement);
            const next = e.shiftKey ? (idx <= 0 ? order.length - 1 : idx - 1) : (idx === order.length - 1 ? 0 : idx + 1);
            e.preventDefault();
            order[next].focus();
          }
        };
        function close(result) {
          if (closed) return;
          closed = true;
          document.removeEventListener('keydown', onKey, true);
          if (scrim.parentNode) scrim.parentNode.removeChild(scrim);
          Dialog._active = null;
          if (prevFocus && typeof prevFocus.focus === 'function' && document.contains(prevFocus)) {
            try { prevFocus.focus(); } catch (err) { /* noop */ }
          }
          resolve(result);
        }
        cancel.addEventListener('click', () => close(false));
        ok.addEventListener('click', e => {
          /* מניעת אישור מקרי מרובע keyup של הקש שפתח את הדיאלוג */
          if (e.detail === 0 && Date.now() - openedAt < 200) return;
          close(true);
        });
        scrim.addEventListener('mousedown', e => { if (e.target === scrim) close(false); });
        document.addEventListener('keydown', onKey, true);
        host.appendChild(scrim);
        Dialog._active = { close };
        (o.focus === 'cancel' ? cancel : ok).focus();
      });
    },

    /** דיאלוג הזנת טקסט מעוצב בתוך ה-DOM (במקום window.prompt ששובר מסך מלא) */
    prompt(opts) {
      const o = opts || {};
      const fallback = typeof o.fallback === 'string' ? o.fallback : null;
      if (typeof document === 'undefined' || !document.body || typeof document.createElement !== 'function') {
        return Promise.resolve(fallback);
      }
      if (Dialog._active) Dialog._active.close(null);
      return new Promise(resolve => {
        const host = document.getElementById('panel-groupDesk') || document.body;
        const prevFocus = document.activeElement;
        const el = (tag, cls, text) => {
          const n = document.createElement(tag);
          if (cls) n.className = cls;
          if (text !== undefined) n.textContent = text;
          return n;
        };
        const scrim = el('div', 'gd-dialog-scrim');
        const box = el('div', 'gd-dialog');
        box.setAttribute('role', 'dialog');
        box.setAttribute('aria-modal', 'true');
        box.setAttribute('aria-labelledby', 'gdPromptTitle');
        const title = el('h3', 'gd-dialog-title', o.title || 'שמירת שולחן');
        title.id = 'gdPromptTitle';
        box.appendChild(title);
        if (o.message) {
          const msg = el('p', 'gd-dialog-msg', o.message);
          box.appendChild(msg);
        }
        const inp = el('input', 'gd-dialog-inp');
        inp.type = 'text';
        inp.maxLength = o.maxLength || 60;
        inp.value = String(o.defaultValue || '');
        inp.placeholder = String(o.placeholder || '');
        inp.setAttribute('aria-label', o.title || 'שם השולחן');
        const errEl = el('p', 'gd-dialog-err', '');
        const actions = el('div', 'gd-dialog-actions');
        const cancel = el('button', 'gd-pill-btn gd-dialog-cancel', o.cancelLabel || 'ביטול');
        cancel.type = 'button';
        const ok = el('button', 'gd-pill-btn gd-dialog-ok is-accent', o.confirmLabel || 'שמור');
        ok.type = 'button';
        actions.appendChild(cancel);
        actions.appendChild(ok);
        box.appendChild(inp);
        box.appendChild(errEl);
        box.appendChild(actions);
        scrim.appendChild(box);

        let closed = false;
        const submit = () => {
          const val = inp.value.trim();
          if (!val) {
            errEl.textContent = o.emptyError || 'נא להזין שם';
            inp.focus();
            return;
          }
          close(val);
        };
        const onKey = e => {
          if (e.key === 'Escape') {
            e.preventDefault(); e.stopPropagation();
            close(null);
            return;
          }
          if (e.key === 'Enter') {
            if (e.target === cancel) return;
            e.preventDefault(); e.stopPropagation();
            submit();
            return;
          }
          if (e.key === 'Tab') {
            const order = [inp, cancel, ok];
            const idx = order.indexOf(document.activeElement);
            const next = e.shiftKey ? (idx <= 0 ? order.length - 1 : idx - 1) : (idx === order.length - 1 ? 0 : idx + 1);
            e.preventDefault();
            order[next].focus();
          }
        };
        function close(result) {
          if (closed) return;
          closed = true;
          document.removeEventListener('keydown', onKey, true);
          if (scrim.parentNode) scrim.parentNode.removeChild(scrim);
          Dialog._active = null;
          if (prevFocus && typeof prevFocus.focus === 'function' && document.contains(prevFocus)) {
            try { prevFocus.focus(); } catch (err) { /* noop */ }
          }
          resolve(result);
        }
        cancel.addEventListener('click', () => close(null));
        ok.addEventListener('click', submit);
        scrim.addEventListener('mousedown', e => { if (e.target === scrim) close(null); });
        document.addEventListener('keydown', onKey, true);
        host.appendChild(scrim);
        Dialog._active = { close };
        inp.focus();
        inp.select();
      });
    }
  };

  /* ===================================================================
     DeskStore – שכבת שמירה וסנכרון מבודדת (Firestore groupDesks + localStorage fallback)
     ניתנת להזרקת adapter מדומה בבדיקות Node ללא Firebase אמיתי.
     =================================================================== */
  function toCloudDoc(record) {
    return {
      id: String(record.id),
      name: String(record.name),
      version: 1,
      updatedAt: Number.isFinite(record.updatedAt) ? record.updatedAt : Date.now(),
      updatedBy: String(record.updatedBy || 'צוות').trim() || 'צוות',
      snapshot: record.snapshot
    };
  }

  function formatShortDate(ts) {
    if (!ts || !Number.isFinite(ts)) return '';
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return '';
    return `${d.getDate()}.${d.getMonth() + 1}`;
  }

  function createDeskStore(opts) {
    const o = opts || {};
    const getStorage = () => o.storage || (typeof window !== 'undefined' ? window.localStorage : null);
    const getCloud = () => {
      if (o.cloud !== undefined) return o.cloud;
      if (typeof CloudSync !== 'undefined' && typeof CloudSync.groupDesksAdapter === 'function') {
        return CloudSync.groupDesksAdapter();
      }
      return null;
    };

    const listLocal = () => Sandbox.loadSavedBoards(getStorage());

    const writeLocal = boards => {
      const store = getStorage();
      if (!store) return;
      const sorted = [...boards]
        .map(Sandbox.normalizeBoardRecord)
        .filter(Boolean)
        .sort((a, b) => (b.updatedAt - a.updatedAt) || natural(a.name, b.name));
      try { store.setItem(SAVED_BOARDS_KEY, JSON.stringify(sorted)); } catch (e) { /* noop */ }
    };

    const isCloudConnected = () => {
      const cloud = getCloud();
      return !!(cloud && typeof cloud.isConnected === 'function' && cloud.isConnected());
    };

    return {
      listLocal,
      writeLocal,
      isCloudConnected,

      async syncFromCloud() {
        const localBoards = listLocal();
        const cloud = getCloud();
        if (!cloud || !cloud.isConnected()) {
          return { boards: localBoards, synced: false, migratedCount: 0 };
        }
        try {
          const remoteRaw = await cloud.list();
          const remoteMap = new Map();
          (Array.isArray(remoteRaw) ? remoteRaw : []).forEach(r => {
            const norm = Sandbox.normalizeBoardRecord(r);
            if (norm) {
              delete norm._localOnly;
              remoteMap.set(norm.id, norm);
            }
          });

          const store = getStorage();
          let alreadyMigrated = false;
          try { alreadyMigrated = !!(store && store.getItem(SAVED_MIGRATED_KEY) === '1'); } catch (e) { /* noop */ }

          let migratedCount = 0;
          let anyUploadFailed = false;
          for (const lb of localBoards) {
            if (remoteMap.has(lb.id)) continue;
            if (!alreadyMigrated || lb._localOnly) {
              const doc = toCloudDoc(lb);
              try {
                await cloud.save(doc);
                remoteMap.set(doc.id, doc);
                migratedCount++;
              } catch (e) {
                /* שמור מקומית כדי לא לאבד שולחן */
                anyUploadFailed = true;
                remoteMap.set(lb.id, { ...doc, _localOnly: true });
              }
            }
          }
          if (!anyUploadFailed && store) {
            try { store.setItem(SAVED_MIGRATED_KEY, '1'); } catch (e) { /* noop */ }
          }

          const merged = [...remoteMap.values()]
            .sort((a, b) => (b.updatedAt - a.updatedAt) || natural(a.name, b.name));
          writeLocal(merged);
          return { boards: merged, synced: true, migratedCount };
        } catch (error) {
          return { boards: localBoards, synced: false, migratedCount: 0, error };
        }
      },

      async saveBoard(st, name, existingId) {
        const cloud = getCloud();
        const updatedBy = (cloud && typeof cloud.currentUser === 'function' && cloud.currentUser()) || 'צוות';
        const doc = Sandbox.buildSnapshot(st, name, existingId, { updatedBy, updatedAt: Date.now() });
        if (!doc) return { board: null, synced: false };

        /* שמירה מיידית למטמון המקומי – לעולם לא מאבדים עבודה */
        const localCopy = { ...doc, _localOnly: true };
        const boards = listLocal();
        const idx = boards.findIndex(b => b.id === doc.id);
        if (idx >= 0) boards[idx] = localCopy;
        else boards.unshift(localCopy);
        writeLocal(boards);
        st.activeBoardId = doc.id;
        st.activeBoardName = doc.name;
        st.savedFingerprint = Sandbox.snapshotFingerprint(st);

        if (!cloud || !cloud.isConnected()) {
          return { board: localCopy, synced: false };
        }
        try {
          const clean = toCloudDoc(doc);
          await cloud.save(clean);
          const refreshed = listLocal().map(b => (b.id === clean.id ? clean : b));
          writeLocal(refreshed);
          return { board: clean, synced: true };
        } catch (error) {
          return { board: localCopy, synced: false, error };
        }
      },

      async deleteBoard(boardId) {
        const store = getStorage();
        const before = listLocal();
        const next = before.filter(b => b.id !== boardId);
        if (store) writeLocal(next);

        const cloud = getCloud();
        if (!cloud || !cloud.isConnected()) {
          return { ok: true, synced: false };
        }
        try {
          await cloud.remove(boardId);
          return { ok: true, synced: true };
        } catch (error) {
          return { ok: true, synced: false, error };
        }
      }
    };
  }

  let _defaultDeskStore = null;
  let _cloudSyncInFlight = null;

  const DeskStore = {
    SAVED_BOARDS_KEY,
    SAVED_MIGRATED_KEY,
    create: createDeskStore,
    toCloudDoc,
    formatShortDate,
    getDefault() {
      if (!_defaultDeskStore) _defaultDeskStore = createDeskStore();
      return _defaultDeskStore;
    },
    triggerBackgroundSync(app) {
      if (_cloudSyncInFlight) return _cloudSyncInFlight;
      const store = DeskStore.getDefault();
      _cloudSyncInFlight = store.syncFromCloud().then(res => {
        _cloudSyncInFlight = null;
        if (!app || !app.state || !app.state.groupDesk) return res;
        const st = app.state.groupDesk;
        const prevSynced = st.cloudSynced;
        st.cloudSynced = !!res.synced;
        if (app.state.tab === 'groupDesk' && (res.synced !== prevSynced || res.synced)) {
          GroupDeskView.renderGroupDeskPanel.call(app);
        }
        return res;
      }).catch(() => {
        _cloudSyncInFlight = null;
        return null;
      });
      return _cloudSyncInFlight;
    }
  };

  function bindGlobalEsc(app) {
    if (globalEscBound || typeof document === 'undefined' || !document.addEventListener) return;
    globalEscBound = true;
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      if (Dialog.isOpen()) return;
      if (app.state.tab !== 'groupDesk') return;
      const st = app.state.groupDesk;
      if (!st) return;
      if (st.activeBrush || st.legendOpen || st.inlineForm || st.savedMenuOpen) {
        st.activeBrush = null;
        st.legendOpen = false;
        st.inlineForm = null;
        st.savedMenuOpen = false;
        GroupDeskView.renderGroupDeskPanel.call(app);
      }
    });
    document.addEventListener('mousedown', e => {
      if (app.state.tab !== 'groupDesk') return;
      const st = app.state.groupDesk;
      if (!st || (!st.savedMenuOpen && !st.legendOpen)) return;
      if (st.savedMenuOpen && !(e.target.closest && e.target.closest('.gd-saved-wrap'))) {
        st.savedMenuOpen = false;
        GroupDeskView.renderGroupDeskPanel.call(app);
      }
    });
    window.addEventListener('sd:cloud-auth', () => {
      if (app.state.tab === 'groupDesk') DeskStore.triggerBackgroundSync(app);
    });
    window.addEventListener('sd:cloud-signedout', () => {
      if (app.state.groupDesk) app.state.groupDesk.cloudSynced = false;
      if (app.state.tab === 'groupDesk') GroupDeskView.renderGroupDeskPanel.call(app);
    });
  }

  function bindCanvasInteractions(app, root) {
    bindGlobalEsc(app);
    if (!root || root._gdBound) return;
    root._gdBound = true;

    /* הארה צולבת עדינה בריחוף על חניך ללא רינדור מחדש */
    root.addEventListener('pointerover', e => {
      const row = e.target.closest && e.target.closest('.gd-stu-row');
      if (!row || !root.contains(row)) return;
      applyLiveHighlights(root, app.state.groupDesk, row.dataset.tz);
    });
    root.addEventListener('pointerout', e => {
      const row = e.target.closest && e.target.closest('.gd-stu-row');
      if (!row) return;
      const next = e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('.gd-stu-row');
      if (next && next.dataset.tz === row.dataset.tz) return;
      applyLiveHighlights(root, app.state.groupDesk, next ? next.dataset.tz : null);
    });

    /* דאבל-קליק על שורת חניך פותח כרטיס 360° (כשהמברשת כבויה) */
    root.addEventListener('dblclick', e => {
      const st = app.state.groupDesk;
      if (st && st.activeBrush) return;
      const row = e.target.closest && e.target.closest('.gd-stu-row');
      if (row && row.dataset.tz) app.openProfile(row.dataset.tz, row);
    });

    /* טיפול בשמירת טפסים מקוונים ופופאובר מקרא ב-Enter / Escape */
    root.addEventListener('keydown', e => {
      const legendInp = e.target.closest && e.target.closest('.gd-legend-inp');
      if (legendInp) {
        if (e.key === 'Enter') {
          e.preventDefault();
          GroupDeskView.gdSaveLegend.call(app);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          const st = ensureLoaded(app);
          st.legendOpen = false;
          GroupDeskView.renderGroupDeskPanel.call(app);
        }
        return;
      }
      const inlineInp = e.target.closest && e.target.closest('.gd-inline-inp');
      if (inlineInp) {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (inlineInp.dataset.inlineKind === 'tempGroup') GroupDeskView.gdCreateTempGroup.call(app);
          else if (inlineInp.dataset.inlineKind === 'saveBoard') GroupDeskView.gdSaveBoard.call(app);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          GroupDeskView.gdCancelInlineForm.call(app);
        }
      }
    });

    /* גרירה ישירה: חניך בין קבוצות או קבוצה מהסל אל השולחן */
    root.addEventListener('dragstart', e => {
      const stuRow = e.target.closest && e.target.closest('.gd-stu-row[data-tz]');
      if (stuRow && e.dataTransfer) {
        const card = stuRow.closest('.gd-card[data-group-id]');
        if (!card) return;
        const fromCardId = card.dataset.groupId;
        const origGroupId = stuRow.dataset.origGroupId || fromCardId;
        const fromLabel = stuRow.dataset.origLabel || fromCardId;
        activeStudentDrag = { tz: stuRow.dataset.tz, fromCardId, origGroupId, fromLabel };
        e.dataTransfer.setData('application/x-gd-student', JSON.stringify(activeStudentDrag));
        e.dataTransfer.setData('text/plain', `stu:${stuRow.dataset.tz}`);
        e.dataTransfer.effectAllowed = 'move';
        stuRow.classList.add('is-stu-dragging');
        return;
      }
      const item = e.target.closest && e.target.closest('.gd-tray-item[data-group-id]');
      if (!item || !e.dataTransfer) return;
      activeStudentDrag = null;
      e.dataTransfer.setData('text/plain', item.dataset.groupId);
      e.dataTransfer.effectAllowed = 'copyMove';
      item.classList.add('is-dragging');
    });

    root.addEventListener('dragend', e => {
      const stuRow = e.target.closest && e.target.closest('.gd-stu-row');
      if (stuRow) stuRow.classList.remove('is-stu-dragging');
      const item = e.target.closest && e.target.closest('.gd-tray-item');
      if (item) item.classList.remove('is-dragging');
      activeStudentDrag = null;
      clearCardDropHighlights(root);
      const canvas = root.querySelector('.gd-canvas');
      if (canvas) canvas.classList.remove('is-drop-over');
    });

    root.addEventListener('dragover', e => {
      if (activeStudentDrag) {
        const card = e.target.closest && e.target.closest('.gd-card[data-group-id]');
        clearCardDropHighlights(root);
        if (card && card.dataset.groupId !== activeStudentDrag.fromCardId) {
          e.preventDefault();
          if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
          card.classList.add('is-stu-drop-over');
        }
        return;
      }
      const canvas = e.target.closest && e.target.closest('.gd-canvas');
      if (!canvas) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      canvas.classList.add('is-drop-over');
    });

    root.addEventListener('dragleave', e => {
      const card = e.target.closest && e.target.closest('.gd-card[data-group-id]');
      if (card && (!e.relatedTarget || !card.contains(e.relatedTarget))) {
        card.classList.remove('is-stu-drop-over');
      }
      const canvas = e.target.closest && e.target.closest('.gd-canvas');
      if (canvas && (!e.relatedTarget || !canvas.contains(e.relatedTarget))) canvas.classList.remove('is-drop-over');
    });

    root.addEventListener('drop', e => {
      if (activeStudentDrag) {
        const card = e.target.closest && e.target.closest('.gd-card[data-group-id]');
        clearCardDropHighlights(root);
        const payload = activeStudentDrag;
        activeStudentDrag = null;
        if (!card || card.dataset.groupId === payload.fromCardId) return;
        e.preventDefault();
        e.stopPropagation();
        GroupDeskView.moveStudentToCard.call(app, payload.tz, payload.origGroupId, card.dataset.groupId, payload.fromLabel);
        return;
      }
      const canvas = e.target.closest && e.target.closest('.gd-canvas');
      if (!canvas || !e.dataTransfer) return;
      e.preventDefault();
      canvas.classList.remove('is-drop-over');
      const gid = e.dataTransfer.getData('text/plain');
      if (!gid || gid.startsWith('stu:')) return;
      const rect = canvas.getBoundingClientRect();
      const x = Math.max(PAD, Math.round(e.clientX - rect.left + canvas.scrollLeft - DEFAULT_W / 2));
      const y = Math.max(PAD, Math.round(e.clientY - rect.top + canvas.scrollTop - 24));
      GroupDeskView.placeGroupAt.call(app, gid, x, y);
    });

    /* גרירה חופשית של קופסאות ושינוי גודל מהפינה השמאלית-תחתונה (RTL) */
    root.addEventListener('pointerdown', e => {
      const card = e.target.closest && e.target.closest('.gd-card[data-group-id]');
      if (!card) return;
      const st = app.state.groupDesk;
      const item = st.items.find(it => it.id === card.dataset.groupId);
      if (!item) return;

      item.z = ++st.nextZ;
      card.style.zIndex = String(item.z);

      const resizeHandle = e.target.closest('.gd-resize-handle');
      const dragHeader = e.target.closest('.gd-card-head');
      if (!resizeHandle && (!dragHeader || e.target.closest('button'))) return;

      e.preventDefault();
      const startX = e.clientX, startY = e.clientY;
      const origX = item.x, origY = item.y, origW = item.w, origH = item.h;
      const stage = root.querySelector('.gd-stage');
      const mode = resizeHandle ? 'resize' : 'drag';
      card.classList.add(mode === 'resize' ? 'is-resizing' : 'is-dragging');

      const onMove = ev => {
        if (mode === 'drag') {
          item.x = Math.max(8, Math.round(origX + (ev.clientX - startX)));
          item.y = Math.max(8, Math.round(origY + (ev.clientY - startY)));
          card.style.left = `${item.x}px`;
          card.style.top = `${item.y}px`;
        } else {
          const deltaLeft = startX - ev.clientX;
          const maxGrowLeft = origX - 8;
          const clampedGrow = Math.min(deltaLeft, maxGrowLeft);
          const nextW = Math.max(MIN_W, Math.round(origW + clampedGrow));
          const actualGrow = nextW - origW;
          item.w = nextW;
          item.x = Math.max(8, Math.round(origX - actualGrow));
          item.h = Math.max(MIN_H, Math.round(origH + (ev.clientY - startY)));
          card.style.left = `${item.x}px`;
          card.style.width = `${item.w}px`;
          card.style.height = `${item.h}px`;
        }
        if (stage) {
          const maxRight = Math.max(0, ...st.items.map(it => it.x + it.w + PAD));
          const maxBottom = Math.max(540, ...st.items.map(it => it.y + it.h + PAD + 64));
          stage.style.minWidth = `${maxRight}px`;
          stage.style.minHeight = `${maxBottom}px`;
        }
      };
      const onUp = () => {
        card.classList.remove('is-dragging', 'is-resizing');
        document.removeEventListener('pointermove', onMove);
        document.removeEventListener('pointerup', onUp);
        savePersisted(st);
      };
      document.addEventListener('pointermove', onMove);
      document.addEventListener('pointerup', onUp);
    });
  }

  function formatGradeTooltip(grade) {
    if (!grade) return 'אין ציונים שוטפים במקצוע';
    if (grade.metric === 'lastEvent') {
      const name = grade.eventName || '';
      const dt = grade.eventDateShort || '';
      if (grade.rounded != null) {
        if (name && dt) return `${name} · ${dt}`;
        if (name) return name;
        if (dt) return `הערכה אחרונה · ${dt}`;
        return 'הערכה אחרונה';
      }
      if (name && dt) return `ללא ציון · ${name} (${dt})`;
      if (name) return `ללא ציון · ${name}`;
      if (dt) return `ללא ציון · ${dt}`;
      return 'אין אירועי הערכה בקבוצה';
    }
    const subjPrefix = grade.subject ? `${grade.subject}: ` : '';
    if (grade.avg != null) {
      const evPart = grade.eventsCount ? ` · ${grade.eventsCount} אירועים` : '';
      const missPart = grade.missedCount ? ` · ${grade.missedCount} החמצות` : '';
      return `${subjPrefix}ממוצע ${grade.rounded}${evPart}${missPart}`;
    }
    if (grade.missedCount > 0) {
      return `${subjPrefix}ללא ציון · ${grade.missedCount} החמצות`;
    }
    return `${subjPrefix}אין ציונים שוטפים במקצוע`;
  }

  function renderHeaderColorStats(resolved, st) {
    const parts = [];
    if (st.indicatorMode === 'grades') {
      const gc = resolved.gradeCounts || { low: 0, mid: 0, high: 0, none: 0 };
      const filterActive = resolved.filterActive && resolved.filterMode === 'grades';
      const gItems = ['low', 'mid', 'high']
        .filter(b => gc[b] > 0)
        .map(b => {
          const dimmed = filterActive && !st.gradeFilter.includes(b);
          return `<span class="gd-stat-chip gd-stat-grade-${b}${dimmed ? ' is-dimmed' : ''}" title="${GRADE_LABELS[b]}: ${gc[b]}"><i class="gd-gdot gd-gdot-${b}" aria-hidden="true"></i>${gc[b]}</span>`;
        })
        .join('');
      const metricAria = st.gradeMetric === 'lastEvent' ? 'סיכום הערכה אחרונה' : 'סיכום ציונים שוטפים';
      if (gItems) parts.push(`<span class="gd-stat-group" aria-label="${metricAria}">${gItems}</span>`);
    } else {
      const tc = resolved.trafficCounts;
      const filterActive = resolved.filterActive && resolved.filterMode === 'traffic';
      const tItems = ['red', 'orange', 'green']
        .filter(c => tc[c] > 0)
        .map(c => {
          const dimmed = filterActive && !st.trafficFilter.includes(c);
          return `<span class="gd-stat-chip${dimmed ? ' is-dimmed' : ''}" title="רמזור ${TRAFFIC_LABELS[c]}: ${tc[c]}"><i class="gd-tdot gd-tdot-${c}" aria-hidden="true"></i>${tc[c]}</span>`;
        })
        .join('');
      if (tItems) parts.push(`<span class="gd-stat-group" aria-label="סיכום רמזור">${tItems}</span>`);
    }
    const bc = resolved.brushCounts;
    const bItems = BRUSH_KEYS
      .filter(k => bc[k] > 0)
      .map(k => `<span class="gd-stat-chip" title="מברשת: ${bc[k]}"><i class="gd-bdot gd-bdot-${k}" aria-hidden="true"></i>${bc[k]}</span>`)
      .join('');
    if (bItems) parts.push(`<span class="gd-stat-group" aria-label="סיכום מברשת">${bItems}</span>`);
    return parts.length ? `<span class="gd-card-stats">${parts.join('')}</span>` : '';
  }

  window.GroupDeskView = {
    Sandbox,
    Studio,
    Dialog,
    DeskStore,

    placeGroupAt(groupId, x, y) {
      const st = ensureLoaded(this);
      const isTemp = !!st.tempGroups[groupId];
      const existing = st.items.find(it => it.id === groupId);
      if (existing) {
        existing.x = x; existing.y = y; existing.z = ++st.nextZ;
      } else {
        st.items.push({ id: groupId, x, y, w: DEFAULT_W, h: DEFAULT_H, z: ++st.nextZ, isTemp });
      }
      savePersisted(st);
      GroupDeskView.renderGroupDeskPanel.call(this);
    },

    openGroupOnDesk(groupId) {
      const st = ensureLoaded(this);
      const isTemp = !!st.tempGroups[groupId];
      const existing = st.items.find(it => it.id === groupId);
      if (existing) {
        existing.z = ++st.nextZ;
      } else {
        const pos = findFreeSpot(st.items);
        st.items.push({ id: groupId, x: pos.x, y: pos.y, w: DEFAULT_W, h: DEFAULT_H, z: ++st.nextZ, isTemp });
      }
      savePersisted(st);
      this.dirty.add('groupDesk');
      this.showTab('groupDesk');
    },

    moveStudentToCard(tz, origGroupId, toGroupId, fromLabel) {
      const st = ensureLoaded(this);
      if (!this._gdCloudSyncedOnce) {
        this._gdCloudSyncedOnce = true;
        DeskStore.triggerBackgroundSync(this);
      }
      const allGroups = GroupAnalyzer.explorerModel().groups;
      const byId = new Map(allGroups.map(g => [g.groupId, g]));
      const changed = Sandbox.moveStudent(st, tz, origGroupId, toGroupId, fromLabel, byId);
      if (changed) GroupDeskView.renderGroupDeskPanel.call(this);
    },

    gdReturnStudent(el) {
      const st = ensureLoaded(this);
      const tz = el.dataset.tz || '';
      const orig = el.dataset.origGroupId || '';
      if (Sandbox.returnStudent(st, tz, orig)) {
        GroupDeskView.renderGroupDeskPanel.call(this);
      }
    },

    gdSetIndicatorMode(el) {
      const st = ensureLoaded(this);
      const mode = el && el.dataset ? el.dataset.mode : '';
      if (!INDICATOR_MODES.includes(mode)) return;
      Sandbox.setIndicatorMode(st, mode);
      savePersisted(st);
      GroupDeskView.renderGroupDeskPanel.call(this);
    },

    gdClickGradesPill() {
      const st = ensureLoaded(this);
      Sandbox.clickGradesPill(st);
      savePersisted(st);
      GroupDeskView.renderGroupDeskPanel.call(this);
    },

    gdSetGradeMetric(el) {
      const st = ensureLoaded(this);
      const metric = el && el.dataset ? el.dataset.metric : '';
      if (!GRADE_METRICS.includes(metric)) return;
      Sandbox.setGradeMetric(st, metric);
      savePersisted(st);
      GroupDeskView.renderGroupDeskPanel.call(this);
    },

    gdToggleGradeFilter(el) {
      const st = ensureLoaded(this);
      const bucket = el && el.dataset ? el.dataset.gradeBucket : '';
      Sandbox.toggleGradeFilter(st, bucket);
      savePersisted(st);
      GroupDeskView.renderGroupDeskPanel.call(this);
    },

    gdToggleTraffic() {
      const st = ensureLoaded(this);
      Sandbox.toggleTraffic(st);
      savePersisted(st);
      GroupDeskView.renderGroupDeskPanel.call(this);
    },

    gdToggleTrafficFilter(el) {
      const st = ensureLoaded(this);
      if (st.indicatorMode !== 'traffic') Sandbox.setIndicatorMode(st, 'traffic');
      else if (!st.showTraffic) st.showTraffic = true;
      const color = el && el.dataset ? el.dataset.trafficColor : '';
      Sandbox.toggleTrafficFilter(st, color);
      savePersisted(st);
      GroupDeskView.renderGroupDeskPanel.call(this);
    },

    gdExitStudio() {
      return Studio.get(this).exit();
    },

    gdToggleFullscreen() {
      if (fsElement()) exitFs();
      else requestFs();
      syncFsButtons();
    },

    gdSelectBrush(el) {
      const st = ensureLoaded(this);
      const key = el.dataset.brush || '';
      if (key === 'off') st.activeBrush = null;
      else st.activeBrush = st.activeBrush === key ? null : key;
      st.legendOpen = false;
      GroupDeskView.renderGroupDeskPanel.call(this);
    },

    gdToggleLegend() {
      const st = ensureLoaded(this);
      st.legendOpen = !st.legendOpen;
      st.inlineForm = null;
      GroupDeskView.renderGroupDeskPanel.call(this);
      if (st.legendOpen) {
        const firstInp = document.querySelector('#groupDeskRoot .gd-legend-inp');
        if (firstInp) firstInp.focus();
      }
    },

    gdSaveLegend() {
      const st = ensureLoaded(this);
      document.querySelectorAll('#groupDeskRoot .gd-legend-inp').forEach(inp => {
        if (inp.dataset.brush) Sandbox.setBrushLabel(st, inp.dataset.brush, inp.value);
      });
      st.legendOpen = false;
      savePersisted(st);
      GroupDeskView.renderGroupDeskPanel.call(this);
    },

    gdEditBrushLabel() {
      GroupDeskView.gdToggleLegend.call(this);
    },

    gdOpenTempGroupForm() {
      const st = ensureLoaded(this);
      st.legendOpen = false;
      st.inlineForm = st.inlineForm === 'tempGroup' ? null : 'tempGroup';
      GroupDeskView.renderGroupDeskPanel.call(this);
      if (st.inlineForm === 'tempGroup') {
        const inp = document.querySelector('#groupDeskRoot .gd-inline-inp[data-inline-kind="tempGroup"]');
        if (inp) inp.focus();
      }
    },

    gdCreateTempGroup() {
      const st = ensureLoaded(this);
      const inp = document.querySelector('#groupDeskRoot .gd-inline-inp[data-inline-kind="tempGroup"]');
      const title = inp ? inp.value.trim() : '';
      if (!title) {
        if (this.toast) this.toast('נא להזין שם לקבוצה הזמנית', 'warn');
        if (inp) inp.focus();
        return;
      }
      Sandbox.createTempGroup(st, title);
      st.inlineForm = null;
      GroupDeskView.renderGroupDeskPanel.call(this);
      if (this.toast) this.toast(`נפתחה קבוצה זמנית: ${title}`, 'ok');
    },

    gdDeleteTempGroup(el) {
      const gid = el.dataset.groupId;
      const st = ensureLoaded(this);
      const temp = st.tempGroups[gid];
      if (!temp) return;
      Dialog.confirm({
        title: 'מחיקת קבוצה זמנית',
        message: `למחוק את הקבוצה הזמנית "${temp.title}"?\nחניכים שנגררו אליה יוחזרו לקבוצת המקור שלהם.`,
        confirmLabel: 'מחק קבוצה',
        danger: true
      }).then(ok => {
        if (!ok || !st.tempGroups[gid]) return;
        Sandbox.deleteTempGroup(st, gid);
        GroupDeskView.renderGroupDeskPanel.call(this);
        if (this.toast) this.toast(`הקבוצה הזמנית "${temp.title}" נמחקה`, 'info');
      });
    },

    gdOpenSaveBoardForm() {
      const st = ensureLoaded(this);
      st.legendOpen = false;
      st.savedMenuOpen = false;
      const store = DeskStore.getDefault();
      const boards = store.listLocal();
      const active = boards.find(b => b.id === st.activeBoardId) || null;
      const defaultName = active ? active.name : '';
      Dialog.prompt({
        title: 'שמירת שולחן',
        message: active
          ? 'שמירה באותו שם תעדכן את השולחן הקיים; שם חדש ייצור שולחן נפרד.'
          : 'הזינו שם קצר לשולחן התכנון (למשל: מרתון מתכונת · אנגלית י״ב).',
        defaultValue: defaultName,
        placeholder: 'למשל: מרתון מתכונת · אנגלית י״ב',
        confirmLabel: 'שמור שולחן',
        emptyError: 'נא להזין שם לשולחן'
      }).then(name => {
        if (!name) return;
        const updateId = active && active.name === name ? active.id : null;
        return store.saveBoard(st, name, updateId).then(res => {
          if (!res || !res.board) {
            if (this.toast) this.toast('שמירת השולחן נכשלה', 'error');
            return;
          }
          st.cloudSynced = !!res.synced;
          GroupDeskView.renderGroupDeskPanel.call(this);
          if (this.toast) {
            this.toast(
              res.synced ? 'השולחן נשמר בענן' : 'נשמר מקומית בלבד (אין חיבור לענן)',
              res.synced ? 'ok' : 'warn'
            );
          }
        });
      });
    },

    gdStartNewDesk() {
      const st = ensureLoaded(this);
      st.savedMenuOpen = false;
      return Sandbox.requestNewDesk(st, () => Dialog.confirm({
        title: 'פתיחת שולחן חדש',
        message: 'יש שינויים שלא נשמרו בשולחן הנוכחי. לפתוח שולחן חדש ונקי?',
        confirmLabel: 'פתח שולחן חדש',
        cancelLabel: 'המשך עריכה',
        danger: false
      })).then(res => {
        if (!res || !res.started) {
          GroupDeskView.renderGroupDeskPanel.call(this);
          return res;
        }
        savePersisted(st);
        GroupDeskView.renderGroupDeskPanel.call(this);
        if (this.toast) this.toast('נפתח שולחן חדש ונקי', 'info');
        return res;
      });
    },

    gdSaveBoard() {
      GroupDeskView.gdOpenSaveBoardForm.call(this);
    },

    gdToggleSavedMenu() {
      const st = ensureLoaded(this);
      st.legendOpen = false;
      st.inlineForm = null;
      st.savedMenuOpen = !st.savedMenuOpen;
      GroupDeskView.renderGroupDeskPanel.call(this);
      if (st.savedMenuOpen) DeskStore.triggerBackgroundSync(this);
    },

    gdLoadSavedBoard(boardIdOrEl) {
      const st = ensureLoaded(this);
      const boardId = typeof boardIdOrEl === 'string'
        ? boardIdOrEl
        : (boardIdOrEl && boardIdOrEl.dataset ? boardIdOrEl.dataset.boardId : '');
      if (!boardId) {
        st.activeBoardId = null;
        st.savedMenuOpen = false;
        GroupDeskView.renderGroupDeskPanel.call(this);
        return;
      }
      const boards = DeskStore.getDefault().listLocal();
      const target = boards.find(b => b.id === boardId);
      if (!target) return;
      const allGroups = GroupAnalyzer.explorerModel().groups;
      const byId = new Map(allGroups.map(g => [g.groupId, g]));
      const traineesByTz = buildTraineesMap(allGroups);
      const res = Sandbox.applySnapshot(st, target, byId, traineesByTz);
      st.savedMenuOpen = false;
      savePersisted(st);
      GroupDeskView.renderGroupDeskPanel.call(this);
      if (this.toast) {
        const extra = res.missingStudents ? ` (${res.missingStudents} חניכים אינם במצבת הנוכחית)` : '';
        this.toast(`נטען השולחן "${target.name}"${extra}`, 'ok');
      }
    },

    gdDeleteSavedBoard(el) {
      const st = ensureLoaded(this);
      const boardId = (el && el.dataset && el.dataset.boardId) || st.activeBoardId;
      if (!boardId) return;
      const store = DeskStore.getDefault();
      const boards = store.listLocal();
      const target = boards.find(b => b.id === boardId);
      if (!target) return;
      const byText = target.updatedBy ? `\nשמור ע״י ${target.updatedBy}` : '';
      Dialog.confirm({
        title: 'מחיקת שולחן שמור',
        message: `למחוק את השולחן השמור "${target.name}"?${byText}`,
        confirmLabel: 'מחק שולחן',
        danger: true
      }).then(ok => {
        if (!ok) return;
        return store.deleteBoard(target.id).then(res => {
          if (st.activeBoardId === target.id) {
            st.activeBoardId = null;
            st.activeBoardName = '';
          }
          if (res) st.cloudSynced = !!res.synced;
          GroupDeskView.renderGroupDeskPanel.call(this);
          if (this.toast) this.toast(`השולחן "${target.name}" נמחק`, 'info');
        });
      });
    },

    gdResetSandbox() {
      const st = ensureLoaded(this);
      Dialog.confirm({
        title: 'איפוס שולחן',
        message: RESET_CONFIRM_MSG,
        confirmLabel: 'אפס שולחן',
        danger: true
      }).then(ok => {
        if (!ok) return;
        /* האישור התקבל בדיאלוג המעוצב – resetSandbox דורש פונקציית אישור מפורשת */
        if (!Sandbox.resetSandbox(st, () => true)) return;
        GroupDeskView.renderGroupDeskPanel.call(this);
        if (this.toast) this.toast('השולחן אופס למצב המצבת המקורי', 'info');
      });
    },

    gdCancelInlineForm() {
      const st = ensureLoaded(this);
      st.inlineForm = null;
      st.legendOpen = false;
      st.savedMenuOpen = false;
      GroupDeskView.renderGroupDeskPanel.call(this);
    },

    gdCopyLists(el) {
      const st = ensureLoaded(this);
      if (!st.items.length) return;
      const allGroups = GroupAnalyzer.explorerModel().groups;
      const byId = new Map(allGroups.map(g => [g.groupId, g]));
      const traineesByTz = buildTraineesMap(allGroups);
      const text = Sandbox.formatCopyLists(st, byId, traineesByTz);
      if (!text) return;
      const filterSuffix = Sandbox.isGradeFilterActive(st)
        ? ' (מסונן לפי ציונים)'
        : (Sandbox.isTrafficFilterActive(st) ? ' (מסונן לפי רמזור)' : '');
      if (typeof this.copyText === 'function') {
        this.copyText(text).then(ok => {
          if (ok && el && typeof UiMicro !== 'undefined') UiMicro.flashSent(el, 'הועתק ✓');
          if (this.toast) this.toast(ok ? `הועתקו רשימות של ${st.items.length} קבוצות ללוח${filterSuffix}` : 'ההעתקה ללוח נכשלה', ok ? 'ok' : 'error');
        });
      }
    },

    gdSubjectChange(value) {
      const st = ensureLoaded(this);
      const grade = this.state && this.state.filters ? this.state.filters.grade : 'all';
      const all = (typeof GroupAnalyzer !== 'undefined' && typeof GroupAnalyzer.explorerModel === 'function')
        ? GroupAnalyzer.explorerModel().groups
        : [];
      const gradeGroups = all.filter(g => grade === 'all' || g.members.some(m => m.t.gradeKey === grade));
      st.subject = normalizeSubjectSelection(value || 'all', gradeGroups);
      st.teacher = 'all';
      GroupDeskView.renderGroupDeskPanel.call(this);
    },

    gdTeacherChange(value) {
      const st = ensureLoaded(this);
      st.teacher = value || 'all';
      GroupDeskView.renderGroupDeskPanel.call(this);
    },

    gdSort() {
      /* מיון א-ב קבוע */
      const st = ensureLoaded(this);
      st.sort = 'alpha';
      GroupDeskView.renderGroupDeskPanel.call(this);
    },

    gdTidy() {
      const st = ensureLoaded(this);
      tidyItems(st.items);
      st.nextZ = Math.max(10, st.items.length + 3);
      savePersisted(st);
      GroupDeskView.renderGroupDeskPanel.call(this);
    },

    /** "החזר קבוצות לסל": פעולת תצוגה בלבד – שומרת על כל הגרירות, הצבעים והקבוצות הזמניות */
    gdClear() {
      const st = ensureLoaded(this);
      Sandbox.returnAllGroupsToTray(st);
      savePersisted(st);
      GroupDeskView.renderGroupDeskPanel.call(this);
    },

    gdToggleTray() {
      const st = ensureLoaded(this);
      st.trayOpen = !st.trayOpen;
      savePersisted(st);
      GroupDeskView.renderGroupDeskPanel.call(this);
    },

    gdDeployAll() {
      const st = ensureLoaded(this);
      const filtered = GroupDeskView._filteredGroups.call(this);
      const onDesk = new Set(st.items.map(it => it.id));
      /* פורס גם קבוצות זמניות שיושבות בסל */
      Object.values(st.tempGroups).forEach(temp => {
        if (!onDesk.has(temp.id)) {
          st.items.push({ id: temp.id, x: PAD, y: PAD, w: DEFAULT_W, h: DEFAULT_H, z: ++st.nextZ, isTemp: true });
          onDesk.add(temp.id);
        }
      });
      filtered.forEach(g => {
        if (!onDesk.has(g.groupId)) {
          st.items.push({ id: g.groupId, x: PAD, y: PAD, w: DEFAULT_W, h: DEFAULT_H, z: ++st.nextZ, isTemp: false });
          onDesk.add(g.groupId);
        }
      });
      tidyItems(st.items);
      st.nextZ = Math.max(10, st.items.length + 3);
      savePersisted(st);
      GroupDeskView.renderGroupDeskPanel.call(this);
    },

    gdTrayClick(el) {
      const gid = el.dataset.groupId;
      if (!gid) return;
      const st = ensureLoaded(this);
      const isTemp = !!st.tempGroups[gid];
      const existing = st.items.find(it => it.id === gid);
      if (existing) {
        existing.z = ++st.nextZ;
        savePersisted(st);
        GroupDeskView.renderGroupDeskPanel.call(this);
        const card = document.querySelector(`#groupDeskRoot .gd-card[data-group-id="${CSS.escape(gid)}"]`);
        if (card && card.scrollIntoView) card.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
        return;
      }
      const pos = findFreeSpot(st.items);
      st.items.push({ id: gid, x: pos.x, y: pos.y, w: DEFAULT_W, h: DEFAULT_H, z: ++st.nextZ, isTemp });
      savePersisted(st);
      GroupDeskView.renderGroupDeskPanel.call(this);
    },

    /** סגירת קבוצה בודדת (×) מחזירה אותה לסל בלי למחוק גרירות או צבעים */
    gdRemoveCard(el) {
      const gid = el.dataset.groupId;
      const st = ensureLoaded(this);
      Sandbox.returnGroupToTray(st, gid);
      savePersisted(st);
      GroupDeskView.renderGroupDeskPanel.call(this);
    },

    gdToggleClassHl(el) {
      const cls = el.dataset.class || '';
      const st = ensureLoaded(this);
      st.hlClass = st.hlClass === cls ? null : cls;
      applyLiveHighlights($('groupDeskRoot'), st);
    },

    gdPickStudent(el) {
      const tz = el.dataset.tz || '';
      const st = ensureLoaded(this);
      if (st.activeBrush) {
        Sandbox.paintStudent(st, tz, st.activeBrush);
        GroupDeskView.renderGroupDeskPanel.call(this);
        return;
      }
      st.hlTz = st.hlTz === tz ? null : tz;
      applyLiveHighlights($('groupDeskRoot'), st);
    },

    _filteredGroups() {
      const st = ensureLoaded(this);
      const grade = this.state.filters.grade;
      const all = GroupAnalyzer.explorerModel().groups;
      const gradeGroups = all.filter(g => grade === 'all' || g.members.some(m => m.t.gradeKey === grade));
      const { majorKeys } = buildSubjectOptions(gradeGroups);
      const activeSubject = normalizeSubjectSelection(st.subject, gradeGroups);
      return gradeGroups.filter(g => {
        if (!groupMatchesSubject(g, activeSubject, majorKeys)) return false;
        if (st.teacher !== 'all' && (g.teacher || 'ללא מורה') !== st.teacher) return false;
        return true;
      }).sort((a, b) => natural(a.subject, b.subject) || natural(a.teacher || '', b.teacher || '') || natural(a.groupId, b.groupId));
    },

    renderGroupDeskPanel() {
      const root = $('groupDeskRoot');
      if (!root) return;
      mountPanelLayer();
      if ($('panel-groupDesk') && !$('weakness-styles')) {
        const link = document.createElement('link');
        link.id = 'weakness-styles'; link.rel = 'stylesheet'; link.href = 'css/style.css';
        document.head.appendChild(link);
      }
      if (!Store.hasData()) {
        root.innerHTML = '<div class="card weak-card p-8 text-center text-slate-500">טרם נטענה מצבת חניכים.</div>';
        return;
      }
      if (!Store.loaded.groups) {
        root.innerHTML = '<div class="card weak-card p-8 text-center text-slate-500">טרם נטען קובץ קבוצות לימוד. אפשר לטעון אותו בכפתור טעינת הנתונים.</div>';
        return;
      }

      const st = ensureLoaded(this);
      if (!this._gdCloudSyncedOnce) {
        this._gdCloudSyncedOnce = true;
        DeskStore.triggerBackgroundSync(this);
      }
      const allGroups = GroupAnalyzer.explorerModel().groups;
      const byId = new Map(allGroups.map(g => [g.groupId, g]));
      const traineesByTz = buildTraineesMap(allGroups);

      /* ניקוי שקט של קבוצות אמיתיות שכבר אינן קיימות בקובץ הקבוצות הנוכחי (משאיר קבוצות זמניות) */
      const validItems = st.items.filter(it => (it.isTemp && st.tempGroups[it.id]) || byId.has(it.id));
      if (validItems.length !== st.items.length) {
        st.items = validItems;
        savePersisted(st);
      }

      const grade = this.state.filters.grade;
      const grades = Store.gradeKeys();
      const gradeGroups = allGroups.filter(g => grade === 'all' || g.members.some(m => m.t.gradeKey === grade));
      const { options: subjectOptions, majorKeys } = buildSubjectOptions(gradeGroups);
      st.subject = normalizeSubjectSelection(st.subject, gradeGroups);

      const subjGroups = gradeGroups.filter(g => groupMatchesSubject(g, st.subject, majorKeys));
      const teachers = [...new Set(subjGroups.map(g => g.teacher || 'ללא מורה'))].sort(natural);
      if (st.teacher !== 'all' && !teachers.includes(st.teacher)) st.teacher = 'all';

      const filtered = subjGroups.filter(g => st.teacher === 'all' || (g.teacher || 'ללא מורה') === st.teacher)
        .sort((a, b) => natural(a.subject, b.subject) || natural(a.teacher || '', b.teacher || '') || natural(a.groupId, b.groupId));

      const opt = (v, label, cur) => `<option value="${E(v)}" ${v === cur ? 'selected' : ''}>${E(label)}</option>`;
      const onDeskIds = new Set(st.items.map(it => it.id));
      const deskStore = DeskStore.getDefault();
      const savedBoards = deskStore.listLocal();
      const activeBoard = savedBoards.find(b => b.id === st.activeBoardId) || null;
      const activeBoardName = (activeBoard && activeBoard.name) || (st.activeBoardId ? st.activeBoardName : '');
      const isCloudOnline = st.cloudSynced || deskStore.isCloudConnected();
      const hasSandboxChanges = Object.keys(st.moves).length > 0
        || Object.keys(st.tempGroups).length > 0
        || Object.keys(st.brushMarks).length > 0
        || !!st.activeBoardId;

      /* קבוצות זמניות מופיעות בראש הסל עם תגית 'זמנית' וכפתור מחיקה יזום */
      const tempList = Object.values(st.tempGroups);
      const tempTrayHtml = tempList.map(temp => {
        const active = onDeskIds.has(temp.id);
        const resolved = Sandbox.resolveCardMembers(temp.id, st, byId, traineesByTz);
        return `<div class="gd-tray-temp-wrap">
          <button type="button" class="gd-tray-item is-temp-tray${active ? ' is-on-desk' : ''}" draggable="true" data-act="gdTrayClick" data-group-id="${E(temp.id)}" title="לחיצה לפתיחה/מיקוד או גרירה לשולחן">
            <div class="gd-tray-item-top">
              <strong class="gd-tray-teacher">${E(temp.title)}</strong>
              <span class="gd-tray-count">${active ? '✓ ' : ''}${resolved.total}</span>
            </div>
            <span class="gd-tray-sub"><span class="gd-temp-pill">זמנית</span>${resolved.total ? ` · ${resolved.total} חניכים` : ' · ריקה'}</span>
          </button>
          <button type="button" class="gd-tray-temp-del" data-act="gdDeleteTempGroup" data-group-id="${E(temp.id)}" title="מחק קבוצה זמנית והחזר חניכים למקור" aria-label="מחק קבוצה זמנית ${E(temp.title)}">🗑</button>
        </div>`;
      }).join('');

      const trayItemsHtml = tempTrayHtml + filtered.map(g => {
        const active = onDeskIds.has(g.groupId);
        const resolved = Sandbox.resolveCardMembers(g.groupId, st, byId, traineesByTz);
        const hasMod = Sandbox.groupHasSandboxChanges(g.groupId, st);
        const diffHint = hasMod ? ` title="יש שינוי זמני בקבוצה (במקור ${g.total})"` : '';
        return `<button type="button" class="gd-tray-item${active ? ' is-on-desk' : ''}${hasMod ? ' has-sandbox-mod' : ''}" draggable="true" data-act="gdTrayClick" data-group-id="${E(g.groupId)}" title="לחיצה להוספה/מיקוד או גרירה ישירה לשולחן">
          <div class="gd-tray-item-top">
            <strong class="gd-tray-teacher">${E(g.teacher || 'ללא מורה')}</strong>
            <span class="gd-tray-count"${diffHint}>${hasMod ? '<i class="gd-mod-dot" aria-hidden="true"></i>' : ''}${active ? '✓ ' : ''}${resolved.total}</span>
          </div>
          <span class="gd-tray-sub">${E(g.subject)} · [${E(g.groupId)}]</span>
        </button>`;
      }).join('');

      const renderCard = (it, cardIdx) => {
        const isTemp = !!it.isTemp || !!st.tempGroups[it.id];
        const temp = st.tempGroups[it.id];
        const g = byId.get(it.id);
        if (!isTemp && !g) return '';
        const cardTitle = isTemp
          ? (temp ? temp.title : 'קבוצה זמנית')
          : `${g.subject} · ${g.teacher || 'ללא מורה'}`;
        const cardSub = isTemp ? 'קבוצה זמנית · Sandbox' : `קבוצה [${g.groupId}]`;
        const shortOriginLabel = isTemp
          ? cardTitle
          : (g.teacher ? `${g.teacher} [${g.groupId}]` : `קבוצה ${g.groupId}`);

        const resolved = Sandbox.resolveCardMembers(it.id, st, byId, traineesByTz);
        const classPills = resolved.classes.map(c => {
          const active = st.hlClass === c.classKey;
          return `<button type="button" class="gd-cls-pill${active ? ' is-active' : ''}" data-act="gdToggleClassHl" data-class="${E(c.classKey)}" aria-pressed="${String(active)}">${E(safeClassLabel(c.classKey))} <strong>${c.n}</strong></button>`;
        }).join('');

        const members = sortMembersAlpha(resolved.visibleMembers);
        const isGradesMode = st.indicatorMode === 'grades';
        const listHtml = members.map(m => {
          const tz = String(m.t.tz);
          const brush = st.brushMarks[tz] || '';
          let indicatorHtml = '';
          if (isGradesMode) {
            const gInfo = m.grade || (st.gradeMetric === 'lastEvent'
              ? getStudentGroupLastEventGrade(tz, m.origGroupId || it.id, byId)
              : getStudentGroupGrade(tz, m.origGroupId || it.id, byId));
            const scoreText = gInfo.rounded != null ? String(gInfo.rounded) : '—';
            indicatorHtml = `<span class="gd-score-pill is-${gInfo.bucket}" title="${E(formatGradeTooltip(gInfo))}">${scoreText}</span>`;
          } else {
            const traffic = getTrackingStatus(tz);
            indicatorHtml = `<span class="gd-tdot gd-tdot-${traffic || 'none'}" title="${traffic ? `רמזור מהסדין: ${TRAFFIC_LABELS[traffic]}` : 'ללא רמזור בסדין'}" aria-hidden="true"></span>`;
          }
          const origLabel = m.moved ? m.fromLabel : shortOriginLabel;
          const movedBadge = m.moved
            ? `<span class="gd-stu-origin" title="קבוצת מקור: ${E(m.fromLabel)}">מ־${E(m.fromLabel)}</span><button type="button" class="gd-stu-return" data-act="gdReturnStudent" data-tz="${E(tz)}" data-orig-group-id="${E(m.origGroupId)}" title="החזר לקבוצת המקור" aria-label="החזר את ${E(m.t.name)} לקבוצת המקור">↩</button>`
            : '';
          const brushClass = brush ? ` is-brush-${brush}` : '';
          const movedClass = m.moved ? ' is-moved' : '';
          return `<li class="gd-stu-row${brushClass}${movedClass}" draggable="true" data-tz="${E(tz)}" data-class="${E(m.t.classKey || '')}" data-orig-group-id="${E(m.origGroupId)}" data-orig-label="${E(origLabel)}">
              ${indicatorHtml}
              <button type="button" class="gd-stu-name" data-act="gdPickStudent" data-tz="${E(tz)}" title="${E(m.t.name)}${brush && st.brushLabels[brush] ? ` · ${E(st.brushLabels[brush])}` : ''}">${E(m.t.name)}</button>
              ${movedBadge}
              <button type="button" class="gd-stu-360" data-act="openProfile" data-tz="${E(tz)}" title="פתח תיק חניך" aria-label="פתח תיק חניך של ${E(m.t.name)}">↗</button>
            </li>`;
        }).join('');

        const colorStatsHtml = renderHeaderColorStats(resolved, st);
        const emptyRowText = resolved.filterActive && (resolved.total > 0 || !isTemp)
          ? (isGradesMode ? 'אין חניכים בטווחי הציון שנבחרו' : 'אין חניכים בצבעי הרמזור שנבחרו')
          : (isTemp ? 'גררו לכאן חניכים מקבוצות אחרות' : 'אין חניכים בקבוצה');

        return `<article class="gd-card${isTemp ? ' is-temp-card' : ''}" data-group-id="${E(it.id)}" style="--gd-i:${Math.min(cardIdx || 0, 9)};left:${it.x}px;top:${it.y}px;width:${it.w}px;height:${it.h}px;z-index:${it.z};">
          <header class="gd-card-head" title="גרירה להזזת הקופסה">
            <div class="gd-card-head-main">
              <div class="gd-card-title-row">
                <strong class="gd-card-title">${E(cardTitle)}</strong>
                <span class="gd-card-count${resolved.filterActive ? ' is-filtered' : ''}" title="${resolved.filterActive ? `מוצגים ${resolved.visibleTotal} מתוך ${resolved.total} חניכים` : `${resolved.total} חניכים`}">${E(resolved.countLabel)}</span>
                ${colorStatsHtml}
              </div>
              <span class="gd-card-sub">${E(cardSub)}</span>
            </div>
            <button type="button" class="gd-card-close" data-act="gdRemoveCard" data-group-id="${E(it.id)}" aria-label="החזר קבוצה לסל" title="החזר לסל (שומר גרירות וצבעים)">×</button>
          </header>
          ${classPills ? `<div class="gd-card-classes" role="group" aria-label="התפלגות כיתות אם">${classPills}</div>` : ''}
          <ul class="gd-card-body">${listHtml || `<li class="gd-empty-row">${emptyRowText}</li>`}</ul>
          <span class="gd-resize-handle" aria-hidden="true" title="גרירה לשינוי גודל"></span>
        </article>`;
      };

      const brushDotsHtml = BRUSH_KEYS.map(k => {
        const active = st.activeBrush === k;
        const label = st.brushLabels[k];
        const tip = label ? `${label} (לחיצה חוזרת או Esc לכיבוי)` : 'מברשת צבע (לחיצה חוזרת או Esc לכיבוי)';
        return `<button type="button" class="gd-brush-circle gd-brush-circle-${k}${active ? ' is-active' : ''}" data-act="gdSelectBrush" data-brush="${k}" aria-pressed="${String(active)}" aria-label="${E(label || 'צבע מברשת')}" title="${E(tip)}"></button>`;
      }).join('');

      const legendPopoverHtml = st.legendOpen
        ? `<div class="gd-legend-popover" role="dialog" aria-label="עריכת שמות מקרא המברשת">
            <div class="gd-legend-pop-head">
              <strong>מקרא צבעי המברשת</strong>
              <button type="button" class="gd-legend-close" data-act="gdCancelInlineForm" aria-label="סגור">×</button>
            </div>
            <div class="gd-legend-rows">
              ${BRUSH_KEYS.map(k => `<label class="gd-legend-row">
                <i class="gd-bdot gd-bdot-${k}" aria-hidden="true"></i>
                <input type="text" class="gd-legend-inp" data-brush="${k}" value="${E(st.brushLabels[k])}" maxlength="28" placeholder="צבע בלבד">
              </label>`).join('')}
            </div>
            <div class="gd-legend-pop-foot">
              <button type="button" class="gd-pill-btn is-accent" data-act="gdSaveLegend">שמור מקרא</button>
              <button type="button" class="gd-pill-btn" data-act="gdCancelInlineForm">ביטול</button>
            </div>
          </div>`
        : '';

      const inlineFormHtml = st.inlineForm === 'tempGroup'
        ? `<div class="gd-inline-bar" role="region" aria-label="פתיחת קבוצה זמנית">
            <span class="gd-inline-title">קבוצה זמנית חדשה:</span>
            <input type="text" class="gd-inline-inp" data-inline-kind="tempGroup" maxlength="60" placeholder="למשל: תגבור אנסינים · חדר 203" aria-label="שם הקבוצה הזמנית">
            <button type="button" class="gd-pill-btn is-accent" data-act="gdCreateTempGroup">צור קבוצה</button>
            <button type="button" class="gd-pill-btn" data-act="gdCancelInlineForm">ביטול</button>
          </div>`
        : '';

      const savedPopoverHtml = st.savedMenuOpen
        ? `<div class="gd-saved-popover" role="dialog" aria-label="שולחנות שמורים">
            <div class="gd-saved-pop-head">
              <span class="gd-saved-sync-badge${isCloudOnline ? ' is-cloud' : ''}">${isCloudOnline ? '☁ מסונכרן לענן' : 'שמירה מקומית'}</span>
              <button type="button" class="gd-legend-close" data-act="gdCancelInlineForm" aria-label="סגור">×</button>
            </div>
            <button type="button" class="gd-new-desk-btn" data-act="gdStartNewDesk" title="פתיחת דף שולחן חדש ונקי (בלי למחוק שולחנות שמורים)">+ שולחן חדש</button>
            <div class="gd-saved-list">
              ${savedBoards.length
                ? savedBoards.map(b => {
                    const isCur = b.id === st.activeBoardId;
                    const dt = DeskStore.formatShortDate(b.updatedAt);
                    const metaLine = `שמור ע״י ${b.updatedBy || 'צוות'}${dt ? ` · ${dt}` : ''}`;
                    return `<div class="gd-saved-row${isCur ? ' is-active' : ''}">
                      <button type="button" class="gd-saved-row-main" data-act="gdLoadSavedBoard" data-board-id="${E(b.id)}" title="טען שולחן: ${E(b.name)}">
                        <span class="gd-saved-row-top">
                          <span class="gd-saved-row-name">${E(b.name)}</span>
                          ${isCur ? '<span class="gd-saved-active-tag">פתוח כעת</span>' : ''}
                        </span>
                        <span class="gd-saved-row-meta">${E(metaLine)}</span>
                      </button>
                      <button type="button" class="gd-saved-row-del" data-act="gdDeleteSavedBoard" data-board-id="${E(b.id)}" title="מחק שולחן שמור" aria-label="מחק את ${E(b.name)}">🗑</button>
                    </div>`;
                  }).join('')
                : '<p class="gd-saved-empty">אין עדיין שולחנות שמורים.</p>'}
            </div>
          </div>`
        : '';

      const maxRight = Math.max(0, ...st.items.map(it => it.x + it.w + PAD));
      const maxBottom = Math.max(540, ...st.items.map(it => it.y + it.h + PAD + 64));
      const deployCount = filtered.length + tempList.length;

      const isPaint = !!st.activeBrush && st.activeBrush !== 'clear';
      const isErase = st.activeBrush === 'clear';
      const fsOn = !!fsElement();
      root.classList.toggle('is-brush-active', !!st.activeBrush);
      root.classList.toggle('is-brush-paint', isPaint);
      root.classList.toggle('is-brush-erase', isErase);

      root.innerHTML = `
        <div class="gd-topbar-shell">
        <header class="gd-topbar gd-topbar-single" aria-label="סרגל שולחן קבוצות">
          <div class="gd-topbar-filters">
            <button type="button" class="gd-back-btn" data-act="gdExitStudio" title="חזרה לדשבורד (שומר את מצב השולחן בזיכרון)">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>
              חזרה לדשבורד
            </button>
            <button type="button" class="gd-fs-btn" data-act="gdToggleFullscreen" data-fs="${fsOn ? 'on' : 'off'}" aria-pressed="${String(fsOn)}" title="${fsOn ? 'יציאה ממסך מלא' : 'מסך מלא'}" aria-label="${fsOn ? 'יציאה ממסך מלא' : 'מסך מלא'}">
              <svg class="gd-fs-ico-enter" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/></svg>
              <svg class="gd-fs-ico-exit" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3v3a2 2 0 0 1-2 2H3"/><path d="M21 8h-3a2 2 0 0 1-2-2V3"/><path d="M3 16h3a2 2 0 0 1 2 2v3"/><path d="M16 21v-3a2 2 0 0 1 2-2h3"/></svg>
            </button>
            <span class="gd-top-sep" aria-hidden="true"></span>
            <select class="inp gd-sel-compact" data-chg="gdGrade" aria-label="שכבה" title="סינון לפי שכבה">${opt('all', 'כל השכבות', grade)}${grades.map(g => opt(g, Util.gl(g), grade)).join('')}</select>
            <select class="inp gd-sel-compact" data-chg="gdSubject" aria-label="מקצוע" title="סינון לפי מקצוע">${opt('all', 'כל המקצועות', st.subject)}${subjectOptions.map(o => opt(o.value, o.label, st.subject)).join('')}</select>
            <select class="inp gd-sel-compact" data-chg="gdTeacher" aria-label="מורה" title="סינון לפי מורה">${opt('all', 'כל המורים', st.teacher)}${teachers.map(t => opt(t, t, st.teacher)).join('')}</select>
          </div>

          <div class="gd-brush-compact" role="group" aria-label="מברשת צבע זמנית">
            ${brushDotsHtml}
            <button type="button" class="gd-brush-icon-btn${isErase ? ' is-active' : ''}" data-act="gdSelectBrush" data-brush="clear" aria-pressed="${String(isErase)}" title="מחק צבע (לחיצה על חניך תנקה צבע · Esc לכיבוי)" aria-label="נקה צבע">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/><path d="M22 21H7"/><path d="m5 11 9 9"/></svg>
            </button>
            <button type="button" class="gd-brush-icon-btn${st.legendOpen ? ' is-active' : ''}" data-act="gdToggleLegend" aria-expanded="${String(st.legendOpen)}" title="עריכת שמות מקרא המברשת" aria-label="עריכת מקרא">✎</button>
            ${legendPopoverHtml}
          </div>

          <div class="gd-topbar-actions">
            <button type="button" class="gd-pill-btn is-accent" data-act="gdOpenTempGroupForm" title="פתיחת קבוצה זמנית חדשה על השולחן">+ קבוצה זמנית</button>
            <button type="button" class="gd-pill-btn" data-act="gdOpenSaveBoardForm" ${st.items.length || tempList.length ? '' : 'disabled'} title="שמירת תמונת מצב של השולחן">שמור שולחן</button>
            <div class="gd-saved-wrap">
              <button type="button" class="gd-pill-btn gd-saved-trigger${st.savedMenuOpen ? ' is-open' : ''}${activeBoardName ? ' has-active-board' : ''}" data-act="gdToggleSavedMenu" aria-expanded="${String(st.savedMenuOpen)}" title="${activeBoardName ? `שולחן פתוח: ${E(activeBoardName)}` : 'רשימת השולחנות השמורים'}">שולחנות שמורים (${savedBoards.length}) ▾</button>
              ${savedPopoverHtml}
            </div>
            <button type="button" class="gd-pill-btn" data-act="gdCopyLists" ${st.items.length ? '' : 'disabled'} title="העתקת רשימות החניכים לפי קבוצות השולחן ללוח">העתק רשימות</button>
          </div>
        </header>
        </div>

        ${inlineFormHtml}
        ${st.missingStudentsCount > 0 ? `<div class="gd-missing-notice" role="status">${st.missingStudentsCount} חניכים מהשולחן השמור אינם מופיעים במצבת הנוכחית והושמטו בשקט.</div>` : ''}

        <div class="gd-workspace${st.trayOpen ? '' : ' is-tray-closed'}">
          ${st.trayOpen ? `<aside class="gd-tray" aria-label="סל קבוצות">
            <div class="gd-tray-head">
              <div class="gd-tray-head-text">
                <h2>סל קבוצות</h2>
                <span class="weak-muted">${filtered.length} קבוצות בסינון${tempList.length ? ` · ${tempList.length} זמניות` : ''}</span>
              </div>
              <button type="button" class="gd-tray-collapse-btn" data-act="gdToggleTray" aria-label="קפל סל קבוצות" title="קפל סל קבוצות להרחבת השולחן"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></button>
            </div>
            <button type="button" class="gd-deploy-btn" data-act="gdDeployAll" ${deployCount ? '' : 'disabled'}>פרוס ${deployCount} קבוצות</button>
            <div class="gd-tray-list">${trayItemsHtml || '<p class="weak-muted text-center py-4">אין קבוצות בסינון הנוכחי.</p>'}</div>
          </aside>` : `<button type="button" class="gd-tray-reopen-tab" data-act="gdToggleTray" aria-label="פתח סל קבוצות" title="פתח סל קבוצות">
            <span class="gd-tray-reopen-arrow" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6 6 6"/></svg></span>
            <span class="gd-tray-reopen-label">סל קבוצות</span>
          </button>`}
          <section class="gd-canvas group-desk-canvas${isPaint ? ' is-brush-paint' : ''}${isErase ? ' is-brush-erase' : ''}" aria-label="שולחן העבודה">
            ${st.items.length
              ? `<div class="gd-stage" style="min-width:${maxRight}px;min-height:${maxBottom}px;">${st.items.map(renderCard).join('')}</div>`
              : `<div class="gd-empty">
                  <div class="gd-empty-card">
                    <strong>השולחן פנוי</strong>
                    <p>בחרי מקצוע ופרסי את כל הקבוצות בלחיצה אחת, גררי קבוצות מהסל, או פתחי קבוצה זמנית לתכנון מתכונת ויום מרוכז</p>
                  </div>
                </div>`}
            <div class="gd-bottom-dock" role="toolbar" aria-label="פעולות שולחן">
              <div class="gd-bottom-pill">
                <div class="gd-dock-indicator-wrap">
                  ${st.indicatorMode === 'grades'
                    ? `<div class="gd-dock-filter-tray is-grades" role="group" aria-label="סינון לפי טווח ציון שוטף">${GRADE_FILTER_KEYS.map(b => {
                        const filterOn = Sandbox.isGradeFilterActive(st);
                        const selected = filterOn && st.gradeFilter.includes(b);
                        const dimmed = filterOn && !selected;
                        const labelHtml = b === 'none' ? GRADE_SHORT_LABELS[b] : `<bdi dir="ltr">${GRADE_SHORT_LABELS[b]}</bdi>`;
                        const tipLabel = b === 'none' ? GRADE_LABELS[b] : `\u2066${GRADE_LABELS[b]}\u2069`;
                        return `<button type="button" class="gd-gf-btn is-${b}${selected ? ' is-selected' : ''}${dimmed ? ' is-dimmed' : ''}" data-act="gdToggleGradeFilter" data-grade-bucket="${b}" aria-pressed="${String(selected)}" aria-label="סנן ציונים: ${tipLabel}" title="סנן: ${tipLabel}">${labelHtml}</button>`;
                      }).join('')}</div>`
                    : `<div class="gd-dock-filter-tray is-traffic" role="group" aria-label="סינון לפי צבע רמזור">${TRAFFIC_FILTER_KEYS.map(c => {
                        const filterOn = Sandbox.isTrafficFilterActive(st);
                        const selected = filterOn && st.trafficFilter.includes(c);
                        const dimmed = filterOn && !selected;
                        return `<button type="button" class="gd-tf-dot-btn${selected ? ' is-selected' : ''}${dimmed ? ' is-dimmed' : ''}" data-act="gdToggleTrafficFilter" data-traffic-color="${c}" aria-pressed="${String(selected)}" aria-label="סנן רמזור: ${TRAFFIC_LABELS[c]}" title="סנן: ${TRAFFIC_LABELS[c]}"><i class="gd-tdot gd-tdot-${c}" aria-hidden="true"></i></button>`;
                      }).join('')}</div>`}
                  <div class="gd-dock-seg" role="group" aria-label="מצב חיווי">
                    <button type="button" class="gd-dock-seg-btn${st.indicatorMode !== 'grades' ? ' is-active' : ''}" data-act="gdSetIndicatorMode" data-mode="traffic" aria-pressed="${String(st.indicatorMode !== 'grades')}" title="הצגת צבעי הרמזור הידניים מהסדין לקריאה בלבד">רמזור</button>
                    <div class="gd-grade-seg-wrap">
                      <button type="button" class="gd-dock-seg-btn gd-dock-seg-grades${st.indicatorMode === 'grades' ? ' is-active' : ''}" data-act="gdClickGradesPill" aria-pressed="${String(st.indicatorMode === 'grades')}" title="${st.gradeMetric === 'lastEvent' ? 'ציון אירוע ההערכה האחרון של הקבוצה (לחיצה נוספת להחלפה לציונים שוטפים)' : 'ממוצע ציונים שוטפים בקבוצה (לחיצה נוספת להחלפה להערכה אחרונה)'}">
                        <span class="gd-seg-label">${st.gradeMetric === 'lastEvent' ? 'הערכה אחרונה' : 'ציונים שוטפים'}</span>
                        <span class="gd-seg-caret" aria-hidden="true">▴</span>
                      </button>
                      <div class="gd-metric-pop" role="menu" aria-label="בחירת מדד ציונים">
                        <button type="button" class="gd-metric-chip" role="menuitem" data-act="gdSetGradeMetric" data-metric="${st.gradeMetric === 'lastEvent' ? 'avg' : 'lastEvent'}">
                          ${st.gradeMetric === 'lastEvent' ? 'ציונים שוטפים' : 'אירוע הערכה אחרון'}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
                <button type="button" class="gd-dock-btn" data-act="gdTidy" ${st.items.length ? '' : 'disabled'} title="סידור הקבוצות הפתוחות ברשת אחידה">✨ סדר יפה</button>
                <button type="button" class="gd-dock-btn" data-act="gdClear" ${st.items.length ? '' : 'disabled'} title="החזרת כל הקבוצות לסל (שומר גרירות, צבעים וקבוצות זמניות)">↩ החזר קבוצות לסל</button>
                <span class="gd-dock-sep" aria-hidden="true"></span>
                <button type="button" class="gd-dock-btn is-warn" data-act="gdResetSandbox" ${hasSandboxChanges ? '' : 'disabled'} title="איפוס מלא למצב המצבת המקורי (דורש אישור)">⚠ איפוס שולחן</button>
              </div>
            </div>
            <div class="gd-studio-watermark" aria-hidden="true">${activeBoardName ? `${E(activeBoardName)} · ` : ''}שולחן תכנון זמני · לא משנה נתונים במשו״ב</div>
          </section>
        </div>`;

      bindCanvasInteractions(this, root);
      applyLiveHighlights(root, st);
    }
  };
})();
