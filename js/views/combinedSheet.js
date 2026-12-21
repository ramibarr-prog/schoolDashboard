/* =====================================================================
   combinedSheet.js – שכבת תצוגה בלבד (אפס חישובים מקומיים) עבור
   תת-טאב "משולב · ניסוי" ב"סדין שכבתי":
   - עמודות בגרות: מקור אמת יחיד 1:1 מול BagrutEngine.evaluate ו-BagrutView.
   - עמודות שוטף: מקור אמת יחיד מול SadinView / GroupAnalyzer + טולטיפ עשיר
     המציג את רשימת כל המבחנים בקבוצה (כולל 0 ו-חסר), ללא חישובים.
   - סדר עמודות (combinedOrder) ורשימות הורד-למטה / החזר-למעלה נשמרים
     תחת trackingGradeLayout (config/trackingLayout) — מבודדים מ"זכאות לבגרות".
   ===================================================================== */
(function (global) {
  'use strict';

  const CORE_ORDER = ['hebrew', 'english', 'math', 'history', 'literature', 'civics', 'tanach'];
  const INTERNAL_SHORT = {
    'חינוך גופני': 'חנ"ג',
    'מעורבות חברתית': 'מעורבות',
    'מבוא למדעים': 'מדעים',
    'השכלה כללית': 'השכלה'
  };
  const GROUP_LABEL = { cur: 'שוטף', bag: 'בגרות' };
  const GROUP_TITLE = { cur: 'ציונים שוטפים', bag: 'ציוני בגרות' };
  const AUTO_REASON = { nodata: 'אוטומטי · ללא נתונים', program: 'אוטומטי · תוכנית שונה' };
  const CUR_FOCUS_KEY = 'cur:__focus';

  const escHtml = s => {
    if (typeof Util !== 'undefined' && typeof Util.esc === 'function') return Util.esc(s);
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };
  const E = escHtml;

  const normText = s => {
    if (typeof Util !== 'undefined' && typeof Util.norm === 'function') return Util.norm(s);
    return String(s ?? '').replace(/["'״׳”“’‘`]/g, '').replace(/\s+/g, ' ').trim();
  };

  const normCode = c => {
    if (typeof Util !== 'undefined' && typeof Util.normQuestionnaireCode === 'function') {
      return Util.normQuestionnaireCode(c);
    }
    return String(c ?? '').trim().replace(/^0+(?=\d)/, '');
  };

  const matchKeywords = (text, keywords) => {
    if (typeof Util !== 'undefined' && typeof Util.matchKeywords === 'function') {
      return Util.matchKeywords(text, keywords);
    }
    const t = normText(text).toLowerCase();
    if (!t || !Array.isArray(keywords) || !keywords.length) return false;
    return keywords.some(k => {
      const nk = normText(k).toLowerCase();
      return nk && t.includes(nk);
    });
  };

  const shortMajorName = name => {
    if (typeof BagrutFacts !== 'undefined' && typeof BagrutFacts.shortMajorName === 'function') {
      return BagrutFacts.shortMajorName(name);
    }
    return String(name || '').split('/')[0].trim();
  };

  const shortInternalName = name => INTERNAL_SHORT[String(name || '').trim()] || String(name || '').trim();
  const formatMissedText = count => (count === 1 ? '1 הוחמץ' : count > 1 ? `${count} הוחמצו` : '');
  const numOrNull = v => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
  const codeOfComp = c => (c && (c.code || (Array.isArray(c.codes) && c.codes[0]))) || '';

  function formatScoreStr(v) {
    if (v == null || v === '') return '—';
    const n = Number(v);
    if (Number.isFinite(n)) return String(Math.round(n));
    return String(v).trim() || '—';
  }

  /** מדרגת צבע רמזור: low=אדום, mid=כתום, high=ירוק */
  function trafficTierForScore(score, lowCutoff) {
    if (score == null || !Number.isFinite(Number(score))) return '';
    const r = Math.round(Number(score));
    if (r < lowCutoff) return 'low';
    if (r <= 69) return 'mid';
    return 'high';
  }

  /** מפרסר תאריך אירוע הערכה ל-UTC ms */
  function parseEventDate(raw) {
    const s = String(raw || '').trim();
    if (!s) return -Infinity;
    const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (iso) {
      const ts = Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
      return Number.isFinite(ts) ? ts : -Infinity;
    }
    const dmy = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/);
    if (dmy) {
      const yr = dmy[3].length === 2 ? 2000 + Number(dmy[3]) : Number(dmy[3]);
      const ts = Date.UTC(yr, Number(dmy[2]) - 1, Number(dmy[1]));
      return Number.isFinite(ts) ? ts : -Infinity;
    }
    const ts = Date.parse(s);
    return Number.isFinite(ts) ? ts : -Infinity;
  }

  /** תאריך קצר לתצוגה בטולטיפ (DD.MM) */
  function formatShortDate(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (iso) return `${iso[3].padStart(2, '0')}.${iso[2].padStart(2, '0')}`;
    const dmy = s.match(/^(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2,4}))?$/);
    if (dmy) return `${dmy[1].padStart(2, '0')}.${dmy[2].padStart(2, '0')}`;
    return s;
  }

  function eventIdentityKey(ev) {
    return `${normText(ev && (ev.eventName || ev.name) || '')}|${String((ev && ev.date) || '').trim()}`;
  }

  /** אינדקס כל אירועי ההערכה/מבחנים שהתקיימו בכל קבוצה בשכבה (מכל חניכי השכבה + missed) */
  function indexGroupEvents(roster, storeObj) {
    const byGroup = new Map();
    const addEvent = (groupId, ev) => {
      if (!groupId || !ev) return;
      const gid = String(groupId);
      const name = String(ev.eventName || ev.name || '').trim();
      const date = String(ev.date || '').trim();
      if (!name && !date) return;
      if (!byGroup.has(gid)) byGroup.set(gid, new Map());
      const map = byGroup.get(gid);
      const key = `${normText(name)}|${date}`;
      if (!map.has(key)) {
        map.set(key, { key, eventName: name || 'אירוע הערכה', date, dateTs: parseEventDate(date) });
      }
    };
    const activeCurrentOf = tz => (storeObj && typeof storeObj.activeCurrentOf === 'function' ? storeObj.activeCurrentOf(tz) : []) || [];
    (roster || []).forEach(t => {
      if (!t || !t.tz) return;
      activeCurrentOf(t.tz).forEach(e => {
        if (!e || !e.groupId) return;
        (Array.isArray(e.events) ? e.events : []).forEach(ev => addEvent(e.groupId, ev));
      });
    });
    const missed = storeObj && Array.isArray(storeObj.missed) ? storeObj.missed : [];
    missed.forEach(m => {
      if (!m || !m.groupId) return;
      if (typeof storeObj.isActiveMissed === 'function' && !storeObj.isActiveMissed(m)) return;
      addEvent(m.groupId, m);
    });
    const out = new Map();
    byGroup.forEach((map, gid) => {
      const arr = [...map.values()].sort((a, b) => (a.dateTs - b.dateTs) || a.eventName.localeCompare(b.eventName, 'he'));
      out.set(gid, arr);
    });
    return out;
  }

  /** ממפה החמצות מאושרות לפי (tz -> Map<groupId, count>) ולפי (tz -> list) מתוך Store.missed */
  function indexActiveMissed(storeObj, signalObj) {
    const byTzGroup = new Map();
    const byTzList = new Map();
    const list = storeObj && Array.isArray(storeObj.missed) ? storeObj.missed : [];
    for (const m of list) {
      if (!m || !m.tz) continue;
      if (typeof storeObj.isActiveMissed === 'function' && !storeObj.isActiveMissed(m)) continue;
      if (signalObj && typeof signalObj.prerequisitesFor === 'function' && typeof signalObj.isConfirmedMissed === 'function') {
        const t = storeObj.trainees && typeof storeObj.trainees.get === 'function' ? storeObj.trainees.get(m.tz) : null;
        const hasGroups = signalObj.prerequisitesFor(t && t.gradeKey).hasGroups;
        if (!signalObj.isConfirmedMissed(m, hasGroups, m.tz)) continue;
      }
      if (!byTzList.has(m.tz)) byTzList.set(m.tz, []);
      byTzList.get(m.tz).push(m);
      if (m.groupId) {
        if (!byTzGroup.has(m.tz)) byTzGroup.set(m.tz, new Map());
        const gm = byTzGroup.get(m.tz);
        const gid = String(m.groupId);
        gm.set(gid, (gm.get(gid) || 0) + 1);
      }
    }
    return { byTzGroup, byTzList };
  }

  function groupDisplayName(e, groupsMap) {
    const grpObj = groupsMap && e && e.groupId && typeof groupsMap.get === 'function' ? groupsMap.get(e.groupId) : null;
    if (grpObj && grpObj.name) return grpObj.name;
    const subj = (grpObj && grpObj.subject) || (e && (e.displaySubject || e.subject)) || '';
    const teacher = (grpObj && grpObj.teacher) || (e && e.teacher) || '';
    return teacher ? `${subj} · ${teacher}`.trim() : (String(subj).trim() || 'קבוצה');
  }

  /** בונה רשימת מבחנים גולמית לקבוצה (עובדות בלבד: ציון מספרי כולל 0, או "חסר" — ללא ממוצעים וחישובים) */
  function buildGroupExamRows(groupId, studentEvents, groupEventsIndex, studentMissed) {
    const catalog = new Map();
    const pushMeta = ev => {
      if (!ev) return;
      const key = eventIdentityKey(ev);
      if (!key || key === '|') return;
      if (!catalog.has(key)) {
        catalog.set(key, {
          key,
          eventName: String(ev.eventName || ev.name || 'אירוע הערכה').trim(),
          date: String(ev.date || '').trim(),
          dateTs: parseEventDate(ev.date)
        });
      }
    };
    const gid = groupId ? String(groupId) : '';
    const groupCatalog = (gid && groupEventsIndex && groupEventsIndex.get(gid)) || [];
    groupCatalog.forEach(pushMeta);
    (Array.isArray(studentEvents) ? studentEvents : []).forEach(pushMeta);
    (Array.isArray(studentMissed) ? studentMissed : []).forEach(m => {
      if (!gid || !m.groupId || String(m.groupId) === gid) pushMeta(m);
    });

    const studentByKey = new Map();
    (Array.isArray(studentEvents) ? studentEvents : []).forEach(ev => {
      if (!ev) return;
      const key = eventIdentityKey(ev);
      if (!key || key === '|') return;
      studentByKey.set(key, ev);
    });

    const sorted = [...catalog.values()].sort((a, b) => (a.dateTs - b.dateTs) || a.eventName.localeCompare(b.eventName, 'he'));
    return sorted.map(meta => {
      const ev = studentByKey.get(meta.key) || null;
      const num = ev ? numOrNull(ev.score) : null;
      if (num != null) {
        const rounded = Math.round(num);
        return {
          eventName: meta.eventName,
          shortDate: formatShortDate(meta.date),
          kind: rounded === 0 ? 'zero' : 'num',
          text: String(rounded)
        };
      }
      const raw = ev && ev.scoreRaw != null ? String(ev.scoreRaw).trim() : '';
      if (raw) {
        return { eventName: meta.eventName, shortDate: formatShortDate(meta.date), kind: 'raw', text: raw };
      }
      return { eventName: meta.eventName, shortDate: formatShortDate(meta.date), kind: 'missing', text: 'חסר' };
    });
  }

  /**
   * שליפת ציון שוטף ישירות מרשומות המקור (Store.activeCurrentOf / SadinView) — אפס חישובי ממוצע מקומיים.
   * בכפילות קבוצות בוחר קבוצה אחת לפי תאריך אירוע אחרון (או מספר אירועים) ושומר שמות קבוצות נוספות לטולטיפ.
   */
  function pickCurrentGrade(entries, keywords, groupsMap, missedOpts = {}, extraOpts = {}) {
    const entryList = Array.isArray(entries) ? entries : [];
    const missedByGroup = missedOpts && missedOpts.byGroup instanceof Map ? missedOpts.byGroup : null;
    const missedList = missedOpts && Array.isArray(missedOpts.list) ? missedOpts.list : [];
    const groupEventsIndex = extraOpts.groupEventsIndex || null;
    const enrolledGroups = Array.isArray(extraOpts.enrolledGroups) ? extraOpts.enrolledGroups : [];
    if (!Array.isArray(keywords) || !keywords.length) return null;

    const candidates = [];
    const seenGroupIds = new Set();

    for (const e of entryList) {
      if (!e || !matchKeywords(e.displaySubject || e.subject, keywords)) continue;
      const events = Array.isArray(e.events) ? e.events : [];
      const hasNumAvg = e.avg != null && Number.isFinite(Number(e.avg));
      if (e.groupId) seenGroupIds.add(String(e.groupId));

      let missedCount = 0;
      if (typeof e.missedCount === 'number' && e.missedCount > 0) missedCount = e.missedCount;
      else if (typeof e.missed === 'number' && e.missed > 0) missedCount = e.missed;
      else if (e.missed && typeof e.missed.size === 'number') missedCount = e.missed.size;
      else if (missedByGroup && e.groupId) missedCount = missedByGroup.get(String(e.groupId)) || 0;

      const exams = buildGroupExamRows(e.groupId, events, groupEventsIndex, missedList);
      if (!hasNumAvg && missedCount === 0 && exams.length === 0) continue;

      let latestDateTs = -Infinity;
      for (const ev of events) {
        if (!ev || !ev.date) continue;
        const ts = parseEventDate(ev.date);
        if (ts > latestDateTs) latestDateTs = ts;
      }
      const eventCount = (events.length || Number(e.n) || 0) + missedCount;
      candidates.push({
        avg: hasNumAvg ? Number(e.avg) : null,
        rounded: hasNumAvg ? Math.round(Number(e.avg)) : null,
        missedCount,
        groupId: e.groupId ? String(e.groupId) : '',
        groupName: groupDisplayName(e, groupsMap),
        subjectName: String(e.subject || keywords[0] || '').trim(),
        latestDateTs,
        eventCount,
        exams
      });
    }

    // קבוצות שהחניך משובץ אליהן אך טרם קיבל בהן ציון (עדיין נציג את מבחני הקבוצה כ-"חסר" בטולטיפ)
    for (const g of enrolledGroups) {
      if (!g || g.reinforcement || !g.groupId) continue;
      const gid = String(g.groupId);
      if (seenGroupIds.has(gid)) continue;
      if (!matchKeywords(g.subject, keywords)) continue;
      const exams = buildGroupExamRows(gid, [], groupEventsIndex, missedList);
      const missedCount = missedByGroup ? (missedByGroup.get(gid) || 0) : 0;
      if (!exams.length && missedCount === 0) continue;
      seenGroupIds.add(gid);
      candidates.push({
        avg: null,
        rounded: null,
        missedCount,
        groupId: gid,
        groupName: groupDisplayName(g, groupsMap),
        subjectName: String(g.subject || keywords[0] || '').trim(),
        latestDateTs: -Infinity,
        eventCount: missedCount,
        exams
      });
    }

    if (!candidates.length && missedList.length) {
      const matchedMissed = missedList.filter(m => {
        const g = groupsMap && m.groupId && typeof groupsMap.get === 'function' ? groupsMap.get(m.groupId) : null;
        return matchKeywords((g && g.subject) || m.subject || '', keywords);
      });
      if (matchedMissed.length) {
        const first = matchedMissed[0];
        const gid = first.groupId ? String(first.groupId) : '';
        const g = groupsMap && gid && typeof groupsMap.get === 'function' ? groupsMap.get(gid) : null;
        candidates.push({
          avg: null,
          rounded: null,
          missedCount: matchedMissed.length,
          groupId: gid,
          groupName: groupDisplayName(g || first, groupsMap),
          subjectName: String((g && g.subject) || first.subject || keywords[0] || '').trim(),
          latestDateTs: -Infinity,
          eventCount: matchedMissed.length,
          exams: buildGroupExamRows(gid, [], groupEventsIndex, matchedMissed)
        });
      }
    }

    if (!candidates.length) return null;

    candidates.sort((a, b) => {
      if ((a.rounded != null) !== (b.rounded != null)) return a.rounded != null ? -1 : 1;
      if (a.latestDateTs !== b.latestDateTs) return b.latestDateTs - a.latestDateTs;
      return b.eventCount - a.eventCount;
    });

    const chosen = candidates[0];
    return {
      avg: chosen.avg,
      rounded: chosen.rounded,
      missedCount: chosen.missedCount,
      groupId: chosen.groupId,
      groupName: chosen.groupName,
      subjectName: chosen.subjectName,
      exams: chosen.exams,
      duplicate: candidates.length >= 2,
      otherGroups: candidates.slice(1).map(c => c.groupName).filter(Boolean)
    };
  }

  /** מאתר את ניסיון הבגרות הטוב ביותר מתוך Store.attemptsOf(tz) עבור סמלי רכיב (לשליפת הגשה/בחינה בלבד) */
  function bestRawAttempt(attempts, codes) {
    if (!Array.isArray(attempts) || !attempts.length || !Array.isArray(codes) || !codes.length) return null;
    const codeSet = new Set(codes.map(normCode).filter(Boolean));
    const hits = attempts.filter(a => a && codeSet.has(normCode(a.code)));
    if (!hits.length) return null;
    const rankOf = a => {
      const k = a.cls && a.cls.kind;
      if (k === 'num' && !a.partial) return 4;
      if (k === 'pass' && !a.partial) return 3;
      if (k === 'fail') return 2;
      if (a.final || a.exam || a.submission) return 1;
      return 0;
    };
    hits.sort((a, b) => {
      const ra = rankOf(a), rb = rankOf(b);
      if (ra !== rb) return rb - ra;
      const na = a.cls && Number.isFinite(a.cls.num) ? a.cls.num : -1;
      const nb = b.cls && Number.isFinite(b.cls.num) ? b.cls.num : -1;
      return nb - na;
    });
    return hits[0];
  }

  /** תא שוטף — תצוגה בלבד + נתונים גולמיים לטולטיפ המעוצב */
  function resolveCurrentCell(curInfo, subjectLabel = '') {
    const rounded = curInfo && curInfo.rounded != null ? curInfo.rounded : null;
    const missed = curInfo ? (curInfo.missedCount || 0) : 0;
    const exams = curInfo && Array.isArray(curInfo.exams) ? curInfo.exams : [];
    const hasNum = rounded != null;
    const hasAny = hasNum || missed > 0;
    const trafficTier = hasNum ? trafficTierForScore(rounded, 60) : (missed > 0 ? 'low' : '');
    return {
      tier: hasAny ? 'current' : 'empty',
      trafficTier,
      displayText: hasNum ? String(rounded) : '—',
      numericScore: hasNum ? rounded : (missed > 0 ? -1 : null),
      missedCount: missed,
      noGrade: !hasNum && missed > 0,
      duplicateWarning: !!(curInfo && curInfo.duplicate),
      fail: trafficTier === 'low',
      tipData: curInfo && (exams.length > 0 || curInfo.groupName) ? {
        subjectLabel: subjectLabel || curInfo.subjectName || '',
        groupName: curInfo.groupName || '',
        exams,
        otherGroups: curInfo.otherGroups || []
      } : null
    };
  }

  /** רינדור HTML של הטולטיפ הצף לציונים שוטפים — עובדות גולמיות בלבד, אפס חישובים */
  function renderCurrentTooltipHtml(cell) {
    const tip = cell && cell.tipData;
    if (!tip) return '';
    const title = tip.subjectLabel && tip.groupName && normText(tip.groupName) !== normText(tip.subjectLabel)
      ? `${tip.subjectLabel} · ${tip.groupName}`
      : (tip.groupName || tip.subjectLabel);
    const rowsHtml = tip.exams.length
      ? `<ul class="cs-tip-list">${tip.exams.map(ex => {
        const valCls = ex.kind === 'zero' ? 'cs-tip-zero' : ex.kind === 'missing' ? 'cs-tip-miss' : 'cs-tip-num';
        const dt = ex.shortDate ? `<span class="cs-tip-date">${E(ex.shortDate)}</span>` : '';
        return `<li class="cs-tip-row"><span class="cs-tip-ev">${E(ex.eventName)}${dt}</span><span class="cs-tip-val ${valCls}">${E(ex.text)}</span></li>`;
      }).join('')}</ul>`
      : '<div class="cs-tip-empty">טרם הוזנו מבחנים בקבוצה</div>';
    const dupHtml = tip.otherGroups && tip.otherGroups.length
      ? `<div class="cs-tip-dup">קבוצות נוספות: ${E(tip.otherGroups.join(' · '))}</div>`
      : '';
    return `<div class="cs-tip-head">${E(title)}</div>${rowsHtml}${dupHtml}`;
  }

  /**
   * תא בגרות — שכבת תצוגה בלבד 1:1 מול BagrutEngine.evaluate ו-BagrutView (אפס חישובים מקומיים!):
   * - חסם: רק כש-c.blocked === true (או cand.blocked).
   * - מקצוע ליבה: קורא ישירות s.adj / s.final מהמנוע (כשלא חלקי/incomplete).
   * - מגמה: קורא ישירות cand.adj / cand.grade / cand.final + רשימת שאלונים מ-BagrutView.majorExamsFor.
   * - אין שיקלול מקומי, אין נוסחת 0 ל-30%, ואין תווית אי-הגעה.
   */
  function resolveBagrutCell(subjectEv, opts = {}) {
    const passGrade = Number(opts.passGrade) || 55;
    const isMajor = !!opts.isMajor;
    const attempts = Array.isArray(opts.attempts) ? opts.attempts : [];
    const ev = subjectEv || null;
    const unitsLabel = (!isMajor && ev && ev.variableUnits && ev.units) ? String(ev.units) : '';
    const subLabel = isMajor && ev && ev.name ? shortMajorName(ev.name) : '';
    const majorFullName = isMajor && ev && ev.name ? String(ev.name).trim() : '';

    const comps = ev && Array.isArray(ev.comps) ? ev.comps.filter(Boolean) : [];
    const internalComps = comps.filter(c => !!c.internal);
    const externalComps = comps.filter(c => !c.internal);
    const primaryIntComp = internalComps[0] || null;
    const primaryExtComp = externalComps.find(c => c.state !== 'missing' || c.blocked || c.failed) || externalComps[0] || null;
    const extRaw = primaryExtComp ? bestRawAttempt(attempts, primaryExtComp.codes || (primaryExtComp.code ? [primaryExtComp.code] : [])) : null;

    let int30Display = '—';
    let int30FromVault = false;
    let int30Simulated = false;
    if (primaryIntComp) {
      const n = numOrNull(primaryIntComp.reportedNum ?? primaryIntComp.num);
      if (primaryIntComp.state === 'num' && n != null) {
        int30Display = String(Math.round(n));
        int30FromVault = !!primaryIntComp.fromVault30;
        int30Simulated = !!primaryIntComp.simulated;
      } else if (primaryIntComp.state === 'pass') int30Display = 'עבר';
      else if (primaryIntComp.state === 'exempt') int30Display = 'פטור';
    }
    const extSubmission = extRaw && extRaw.submission ? formatScoreStr(extRaw.submission) : '—';
    const extExam = extRaw && extRaw.exam ? formatScoreStr(extRaw.exam) : '—';
    let extFinalDisplay = '—';
    if (primaryExtComp) {
      const n = numOrNull(primaryExtComp.reportedNum ?? primaryExtComp.num);
      if (primaryExtComp.blocked === true) extFinalDisplay = 'חסם';
      else if (primaryExtComp.state === 'num' && n != null) extFinalDisplay = String(Math.round(n));
      else if (primaryExtComp.state === 'pass') extFinalDisplay = 'עבר';
      else if (primaryExtComp.failed && !primaryExtComp.incompleteAttempt) extFinalDisplay = 'נכשל';
    }

    const compDetails = comps.map(c => {
      const raw = bestRawAttempt(attempts, c.codes || (c.code ? [c.code] : []));
      const subStr = raw && raw.submission ? formatScoreStr(raw.submission) : '';
      const exStr = raw && raw.exam ? formatScoreStr(raw.exam) : '';
      let valStr = '—';
      let numVal = null;
      const n = numOrNull(c.reportedNum ?? c.num);
      if (c.blocked === true) valStr = 'חסם';
      else if (c.state === 'num' && n != null) {
        numVal = Math.round(n);
        valStr = String(numVal);
      } else if (c.state === 'pass') valStr = 'עבר';
      else if (c.state === 'exempt') valStr = 'פטור';
      else if (c.failed && !c.incompleteAttempt) valStr = 'נכשל';
      const code = codeOfComp(c);
      const weight = Number(c.weight) || 0;
      const tipParts = [`שאלון ${code}`];
      if (weight) tipParts.push(`משקל ${weight}%`);
      if (c.internal) tipParts.push(c.fromVault30 ? 'כספת 30%' : (c.simulated ? 'הדמיית 100' : 'רכיב פנימי'));
      if (subStr) tipParts.push(`הגשה: ${subStr}`);
      if (exStr) tipParts.push(`בחינה: ${exStr}`);
      tipParts.push(`סופי: ${valStr}`);
      return {
        code,
        internal: !!c.internal,
        weight,
        valStr,
        numVal,
        fromVault30: !!c.fromVault30,
        simulated: !!c.simulated,
        fail: !!(c.blocked === true || (c.failed && !c.incompleteAttempt) || (numVal != null && numVal < passGrade)),
        submission: subStr || '—',
        exam: exStr || '—',
        tooltip: tipParts.join(' · ')
      };
    });

    const hasBlocked = comps.some(c => c.blocked === true) || !!(ev && ev.blocked);
    const isExempt = !!(ev && ev.exempt);
    const hasExplicitFail = comps.some(c => c.failed && !c.incompleteAttempt && c.state !== 'num') ||
      !!(ev && (ev.failed || ev.status === 'fail') && numOrNull(ev.adj ?? ev.grade ?? ev.final) == null);

    let tier = 'empty';
    let displayText = '—';
    let bagrutFlag = '';
    let score = null;

    if (hasBlocked) {
      tier = 'bagrut'; displayText = 'חסם'; bagrutFlag = 'blocked';
    } else if (isExempt) {
      tier = 'bagrut'; displayText = 'פטור'; bagrutFlag = 'exempt';
    } else if (ev) {
      if (isMajor) {
        const majorScore = ev.complete !== false ? numOrNull(ev.adj ?? ev.grade ?? ev.final) : null;
        if (majorScore != null) {
          score = Math.round(majorScore);
          tier = 'bagrut';
          displayText = String(score);
        } else if (ev.complete && (ev.status === 'pass' || ev.bagrutPass)) {
          tier = 'bagrut'; displayText = 'עבר'; bagrutFlag = 'pass';
        } else if (hasExplicitFail) {
          tier = 'bagrut'; displayText = 'נכשל'; bagrutFlag = 'fail';
        }
      } else {
        const isPartial = !!(ev.incomplete || ev.partial);
        const coreScore = !isPartial ? numOrNull(ev.adj ?? ev.final) : null;
        if (coreScore != null) {
          score = Math.round(coreScore);
          tier = 'bagrut';
          displayText = String(score);
        } else if (!isPartial && (ev.allPass || ev.status === 'pass')) {
          tier = 'bagrut'; displayText = 'עבר'; bagrutFlag = 'pass';
        } else if (hasExplicitFail) {
          tier = 'bagrut'; displayText = 'נכשל'; bagrutFlag = 'fail';
        }
      }
    }

    const blocked = bagrutFlag === 'blocked';
    const fail = blocked || bagrutFlag === 'fail' || (score != null && score < passGrade);
    const trafficTier = tier !== 'bagrut' ? '' : (fail ? 'low' : (score != null ? trafficTierForScore(score, passGrade) : 'high'));
    const fromVault30 = tier === 'bagrut' && !fail && internalComps.some(c => c.fromVault30 && c.state === 'num');

    const tipParts = [];
    if (ev && ev.name) tipParts.push(`${ev.name}${unitsLabel ? ` (${unitsLabel} יח"ל)` : ''}`);
    else if (subLabel) tipParts.push(subLabel);
    compDetails.forEach(cd => tipParts.push(cd.tooltip));
    if (blocked) tipParts.push('חסם בחינה (ציון בחינה 5 ומטה)');
    if (score != null) tipParts.push(`סופי מקצוע: ${score}`);
    if (!tipParts.length) tipParts.push('טרם דווחו ציוני בגרות');

    return {
      tier,
      bagrutFlag,
      trafficTier,
      displayText,
      numericScore: score != null ? score : (blocked ? -3 : fail ? -1 : tier === 'bagrut' ? 101 : null),
      blocked,
      pass: tier === 'bagrut' && !fail,
      fail,
      fromVault30,
      unitsLabel,
      subLabel,
      majorFullName,
      breakdown: {
        int30Display, int30FromVault, int30Simulated,
        submission: extSubmission, exam: extExam, extFinalDisplay,
        extCode: primaryExtComp ? codeOfComp(primaryExtComp) : '',
        compDetails
      },
      tooltip: tipParts.join(' | ')
    };
  }

  /** סיכום עמודת "פנימיים" מתוך ev.internals */
  function resolveInternalsCell(internals) {
    const list = Array.isArray(internals) ? internals : [];
    const active = list.filter(it => it && !it.ignored && !it.exempt && (it.required || it.done || it.explicitFail));
    const required = list.filter(it => it && it.required && !it.ignored && !it.exempt);
    const tipLines = list.map(it => {
      if (!it) return '';
      const st = it.exempt ? 'פטור' : it.ignored ? 'הוחרג' : it.explicitFail ? 'נכשל' : it.done ? '✓ הושלם' : it.required ? 'חסר' : 'בתהליך';
      return `${it.name}: ${st}`;
    }).filter(Boolean);

    if (!active.length) {
      return {
        state: 'none', text: '—', missingCount: 0, sortVal: 0,
        tooltip: tipLines.length ? tipLines.join(' · ') : 'אין רכיבים פנימיים נדרשים לשכבה'
      };
    }
    const checkPool = required.length ? required : active;
    const missing = checkPool.filter(it => !it.done || it.explicitFail);
    if (!missing.length) {
      return { state: 'ok', text: '✓', missingCount: 0, sortVal: 100, tooltip: tipLines.join(' · ') };
    }
    const text = missing.length === 1 ? `חסר: ${shortInternalName(missing[0].name)}` : `חסרים ${missing.length}`;
    return { state: 'missing', text, missingCount: missing.length, sortVal: -missing.length, tooltip: tipLines.join(' · ') };
  }

  /** תא "חריגים" מתוך ev.manualReview.foreignCodes */
  function resolveForeignCell(ev) {
    const codes = ev && ev.manualReview && Array.isArray(ev.manualReview.foreignCodes)
      ? ev.manualReview.foreignCodes : [];
    if (!codes.length) return { count: 0, text: '', sortVal: 0, tooltip: '' };
    const list = codes.map(f => `${f.code}${f.grade != null ? `: ${Math.round(f.grade)}` : ''}${f.subject ? ` (${f.subject})` : ''}`).join(' · ');
    return {
      count: codes.length, text: String(codes.length), sortVal: codes.length,
      tooltip: `${list} — ניתן לשייך ב'הגדרות' כדי להעביר לעמודת הליבה`
    };
  }

  /* ---------------------------- סדר עמודות ---------------------------- */
  function applyOrder(defaultKeys, saved) {
    const avail = new Set(defaultKeys);
    const seen = new Set();
    const out = [];
    (Array.isArray(saved) ? saved : []).forEach(k => {
      if (avail.has(k) && !seen.has(k)) { seen.add(k); out.push(k); }
    });
    defaultKeys.forEach(k => { if (!seen.has(k)) out.push(k); });
    return out;
  }

  function moveColumn(keys, from, to, side) {
    const start = keys.indexOf(from);
    const end = keys.indexOf(to);
    if (start < 0 || end < 0 || start === end) return keys.slice();
    const next = keys.slice();
    next.splice(start, 1);
    next.splice(side ? next.indexOf(to) + (side === 'after' ? 1 : 0) : end, 0, from);
    return next;
  }

  /* ------------------------ הורד למטה / החזר למעלה ------------------------ */
  function toggleDemote(lists, tz, dir) {
    const down = new Set((lists && lists.down) || []);
    const up = new Set((lists && lists.up) || []);
    if (dir === 'down') { down.add(tz); up.delete(tz); } else { up.add(tz); down.delete(tz); }
    return { down: [...down], up: [...up] };
  }

  function isDemoted(tz, auto, downSet, upSet) {
    if (downSet.has(tz)) return true;
    if (upSet.has(tz)) return false;
    return !!auto;
  }

  function buildFocusSubCols(focusMeta, bagCellsList) {
    if (focusMeta.kind === 'core' && !focusMeta.variableUnits) {
      return [
        { subKey: 'int30', label: '30%', width: 58 },
        { subKey: 'submission', label: 'הגשה', width: 58 },
        { subKey: 'exam', label: 'בחינה', width: 58 },
        { subKey: 'extFinal', label: 'סופי שאלון', width: 74 },
        { subKey: 'final', label: 'סופי מקצוע', width: 78 }
      ];
    }
    const maxQ = bagCellsList.reduce((n, c) => Math.max(n, (c.breakdown.compDetails || []).length), 1);
    const questsWidth = Math.min(440, Math.max(160, 128 * maxQ));
    if (focusMeta.kind === 'major') {
      return [
        { subKey: 'majorName', label: 'מגמה', width: 124 },
        { subKey: 'quests', label: 'שאלונים', width: questsWidth },
        { subKey: 'final', label: 'סופי מקצוע', width: 78 }
      ];
    }
    return [
      { subKey: 'quests', label: 'שאלונים', width: questsWidth },
      { subKey: 'final', label: 'סופי מקצוע', width: 78 }
    ];
  }

  /** בניית מודל מלא לטבלת הסדין המשולב עבור השכבה המסוננת */
  function buildModel(students, gradeKey, st = {}, deps = {}) {
    const engine = deps.BagrutEngine || (typeof BagrutEngine !== 'undefined' ? BagrutEngine : null);
    const bagrutView = deps.BagrutView || (typeof BagrutView !== 'undefined' ? BagrutView : null);
    const storeObj = deps.Store || (typeof Store !== 'undefined' ? Store : null);
    const configObj = deps.Config || (typeof Config !== 'undefined' ? Config : null);
    const vaultObj = deps.Vault30 || (typeof Vault30 !== 'undefined' ? Vault30 : null);
    const signalObj = deps.SignalEngine || (typeof SignalEngine !== 'undefined' ? SignalEngine : null);

    const rules = configObj && typeof configObj.rulesForGrade === 'function'
      ? configObj.rulesForGrade(gradeKey || 'יב')
      : (configObj && typeof configObj.rules === 'function' ? configObj.rules() : { coreSubjects: [], majors: [], passGrade: 55 });
    const passGrade = Number(rules.passGrade) || 55;
    const useVault30 = !!(vaultObj && typeof vaultObj.isActive === 'function' && vaultObj.isActive());
    const sim100 = !!st.combinedSim100;

    const activeCore = (rules.coreSubjects || []).filter(s => s && s.enabled !== false);
    const coreCols = [
      ...CORE_ORDER.map(id => activeCore.find(s => s.id === id)).filter(Boolean),
      ...activeCore.filter(s => !CORE_ORDER.includes(s.id))
    ];
    const majorById = new Map((rules.majors || []).map(m => [m.id, m]));
    const groupsMap = storeObj && storeObj.groups ? storeObj.groups : null;
    const missedIdx = indexActiveMissed(storeObj, signalObj);
    const activeCurrentOf = tz => (storeObj && typeof storeObj.activeCurrentOf === 'function' ? storeObj.activeCurrentOf(tz) : []) || [];
    const groupsOf = tz => (storeObj && typeof storeObj.groupsOf === 'function' ? storeObj.groupsOf(tz) : []) || [];
    const subjectsOf = typeof deps.subjectsOf === 'function' ? deps.subjectsOf : null;

    const list = Array.isArray(students) ? students.slice() : [];
    const rosterForEvents = Array.isArray(deps.gradeRoster) && deps.gradeRoster.length ? deps.gradeRoster : list;
    const groupEventsIndex = indexGroupEvents(rosterForEvents, storeObj);

    let curNames = Array.isArray(deps.currentSubjects) ? deps.currentSubjects.filter(Boolean) : null;
    if (!curNames) {
      const seen = new Set();
      curNames = [];
      list.forEach(t => activeCurrentOf(t.tz).forEach(e => {
        const name = e && String(e.subject || '').trim();
        if (name && !seen.has(name) && (e.avg != null || (e.events && e.events.length))) { seen.add(name); curNames.push(name); }
      }));
    }

    const focusKeyForCurrent = name => {
      const def = coreCols.find(c => normText(c.name) === normText(name) || matchKeywords(name, c.keywords || [c.name]));
      return def ? `core:${def.id}` : '';
    };

    const rowsByTz = new Map();
    let hasMajor2 = false;
    let hasInternals = false;
    let hasForeign = false;
    const requestedFocus = typeof st.combinedFocus === 'string' ? st.combinedFocus : '';
    const focusCoreDef = requestedFocus.startsWith('core:') ? coreCols.find(c => `core:${c.id}` === requestedFocus) : null;
    const focusIsMajor = requestedFocus === 'major1' || requestedFocus === 'major2';

    for (const t of list) {
      const ev = engine && typeof engine.evaluate === 'function'
        ? engine.evaluate(t.tz, { fullMode: true, useCurrent: false, ignoreInternals: false, sim100, useVault30 })
        : null;
      const activeCurrent = activeCurrentOf(t.tz);
      const enrolledGroups = groupsOf(t.tz);
      const attempts = storeObj && typeof storeObj.attemptsOf === 'function' ? storeObj.attemptsOf(t.tz) : [];
      const missedOpts = {
        byGroup: missedIdx.byTzGroup.get(t.tz) || null,
        list: missedIdx.byTzList.get(t.tz) || []
      };
      const extraOpts = { groupEventsIndex, enrolledGroups };
      const subjMap = subjectsOf ? subjectsOf(t.tz) : null;

      const subjEvById = new Map(((ev && ev.subjects) || []).map(s => [s.id, s]));
      const bagCells = new Map();
      for (const def of coreCols) {
        const sEv = subjEvById.get(def.id) || { id: def.id, name: def.name, variableUnits: !!def.variableUnits, comps: [] };
        bagCells.set(`core:${def.id}`, resolveBagrutCell(sEv, { passGrade, isMajor: false, attempts }));
      }

      const rawMajors = ((ev && ev.major && Array.isArray(ev.major.cands)) ? ev.major.cands : []).filter(c => c && !c.coreId);
      if (rawMajors.length >= 2) hasMajor2 = true;
      const majorKeywords = [];
      const buildMajorCell = (cand, slot) => {
        if (!cand) { majorKeywords[slot] = null; return resolveBagrutCell(null, { passGrade, isMajor: true, attempts }); }
        const mDef = majorById.get(cand.id) || null;
        majorKeywords[slot] = (mDef && Array.isArray(mDef.keywords) && mDef.keywords.length) ? mDef.keywords : [cand.name];
        const sharedExams = bagrutView && typeof bagrutView.majorExamsFor === 'function'
          ? bagrutView.majorExamsFor(t.tz, cand, rules)
          : [];
        const comps = (Array.isArray(cand.comps) && cand.comps.length) ? cand.comps : sharedExams;
        return resolveBagrutCell({ ...cand, comps }, { passGrade, isMajor: true, attempts });
      };
      bagCells.set('major1', buildMajorCell(rawMajors[0] || null, 0));
      bagCells.set('major2', buildMajorCell(rawMajors[1] || null, 1));

      const internals = resolveInternalsCell(ev && ev.internals);
      if (internals.state !== 'none') hasInternals = true;
      const foreign = resolveForeignCell(ev);
      if (foreign.count > 0) hasForeign = true;

      const curCells = new Map();
      for (const name of curNames) {
        const sub = subjMap && typeof subjMap.get === 'function' ? subjMap.get(name) : null;
        const entries = sub && Array.isArray(sub.entries) && sub.entries.length ? sub.entries : activeCurrent;
        curCells.set(name, resolveCurrentCell(pickCurrentGrade(entries, [name], groupsMap, missedOpts, extraOpts), name));
      }

      let curFocus = null;
      if (focusCoreDef) {
        curFocus = resolveCurrentCell(pickCurrentGrade(activeCurrent, focusCoreDef.keywords || [focusCoreDef.name], groupsMap, missedOpts, extraOpts), focusCoreDef.name);
      } else if (focusIsMajor) {
        const slot = requestedFocus === 'major1' ? 0 : 1;
        const kw = majorKeywords[slot];
        const mName = (rawMajors[slot] && shortMajorName(rawMajors[slot].name)) || '';
        curFocus = kw
          ? resolveCurrentCell(pickCurrentGrade(activeCurrent, kw, groupsMap, missedOpts, extraOpts), mName)
          : resolveCurrentCell(null);
      }

      const hasCurrentData = activeCurrent.some(e => e && (e.avg != null || (e.events && e.events.length))) || missedOpts.list.length > 0;
      const bagEmpty = [...bagCells.values()].every(c => c.tier === 'empty');
      const hasBagrutData = (Array.isArray(attempts) && attempts.length > 0) || !bagEmpty || internals.state !== 'none' || foreign.count > 0;
      let auto = '';
      if (!hasCurrentData && !hasBagrutData) auto = 'nodata';
      else if (ev && (ev.manual === true || (foreign.count > 0 && bagEmpty))) auto = 'program';

      rowsByTz.set(t.tz, { tz: t.tz, ev, curCells, curFocus, bagCells, internals, foreign, auto });
    }

    const focusOptions = [
      ...coreCols.map(c => ({ key: `core:${c.id}`, label: c.name, kind: 'core', variableUnits: !!c.variableUnits })),
      { key: 'major1', label: 'מגמה א\'', kind: 'major', variableUnits: true },
      ...(hasMajor2 ? [{ key: 'major2', label: 'מגמה ב\'', kind: 'major', variableUnits: true }] : [])
    ];
    const focusMeta = focusOptions.find(o => o.key === requestedFocus) || null;
    const focusKey = focusMeta ? focusMeta.key : '';

    const allCols = new Map();
    curNames.forEach(name => allCols.set(`cur:${name}`, {
      key: `cur:${name}`, group: 'cur', kind: 'current', name, label: name, focusKey: focusKeyForCurrent(name), width: 76
    }));
    coreCols.forEach(c => allCols.set(`bag:core:${c.id}`, {
      key: `bag:core:${c.id}`, group: 'bag', kind: 'core', subjectKey: `core:${c.id}`, label: c.name, focusKey: `core:${c.id}`, width: 84
    }));
    allCols.set('bag:major1', { key: 'bag:major1', group: 'bag', kind: 'major', subjectKey: 'major1', label: 'מגמה א\'', focusKey: 'major1', width: 104 });
    if (hasMajor2) allCols.set('bag:major2', { key: 'bag:major2', group: 'bag', kind: 'major', subjectKey: 'major2', label: 'מגמה ב\'', focusKey: 'major2', width: 104 });
    if (hasInternals) allCols.set('bag:internals', { key: 'bag:internals', group: 'bag', kind: 'internals', label: 'פנימיים', focusKey: '', width: 88 });
    if (hasForeign) allCols.set('bag:foreign', { key: 'bag:foreign', group: 'bag', kind: 'foreign', label: 'חריגים', focusKey: '', width: 78 });

    const defaultOrder = [...allCols.keys()];
    const savedOrder = Array.isArray(st.combinedOrder) ? st.combinedOrder : [];
    const orderKeys = applyOrder(defaultOrder, savedOrder);
    const orderChanged = orderKeys.some((k, i) => k !== defaultOrder[i]);

    let columns;
    let focusSubCols = [];
    let focusCurCol = null;
    let focusBagCol = null;
    if (focusMeta) {
      const cellsList = list.map(t => rowsByTz.get(t.tz).bagCells.get(focusKey)).filter(Boolean);
      focusSubCols = buildFocusSubCols(focusMeta, cellsList);
      focusCurCol = { key: CUR_FOCUS_KEY, group: 'cur', kind: 'current', name: '__focus', label: 'שוטף', focusKey: '', width: 92, runEnd: true };
      focusBagCol = { key: `bag:${focusKey}`, group: 'bag', kind: focusMeta.kind, subjectKey: focusKey, label: focusMeta.label, focusKey, width: focusSubCols.reduce((s, c) => s + c.width, 0) };
      columns = [focusCurCol, focusBagCol];
    } else {
      columns = orderKeys.map(k => allCols.get(k));
      columns.forEach((c, i) => { c.runEnd = !!columns[i + 1] && columns[i + 1].group !== c.group; });
    }

    const sortKey = String(st.sort || '');
    if (sortKey.startsWith('combined:')) {
      const colKey = sortKey.slice(9);
      const sign = st.sortDir === 'desc' ? -1 : 1;
      const getVal = tz => {
        const r = rowsByTz.get(tz);
        if (!r) return null;
        if (colKey === CUR_FOCUS_KEY) return r.curFocus ? r.curFocus.numericScore : null;
        if (colKey.startsWith('cur:')) return r.curCells.get(colKey.slice(4))?.numericScore ?? null;
        if (colKey === 'bag:internals') return r.internals.sortVal;
        if (colKey === 'bag:foreign') return r.foreign.sortVal || null;
        if (colKey.startsWith('bag:')) return r.bagCells.get(colKey.slice(4))?.numericScore ?? null;
        return null;
      };
      list.sort((a, b) => {
        const av = getVal(a.tz), bv = getVal(b.tz);
        if (av == null || bv == null) return av == null ? (bv == null ? 0 : 1) : -1;
        return sign * (av - bv);
      });
    }

    const downSet = new Set(Array.isArray(st.combinedManualDown) ? st.combinedManualDown : []);
    const upSet = new Set(Array.isArray(st.combinedManualUp) ? st.combinedManualUp : []);
    const rowInfo = new Map();
    const mainStudents = [];
    const demotedStudents = [];
    list.forEach(t => {
      const r = rowsByTz.get(t.tz);
      const manual = downSet.has(t.tz) ? 'down' : (upSet.has(t.tz) ? 'up' : '');
      const demoted = isDemoted(t.tz, r.auto, downSet, upSet);
      rowInfo.set(t.tz, { demoted, auto: r.auto, manual, autoLabel: !manual && demoted && r.auto ? AUTO_REASON[r.auto] : '' });
      (demoted ? demotedStudents : mainStudents).push(t);
    });

    const totalColCount = focusMeta ? 1 + focusSubCols.length : columns.length;
    const totalWidth = focusMeta
      ? focusCurCol.width + focusSubCols.reduce((s, c) => s + c.width, 0)
      : columns.reduce((sum, c) => sum + c.width, 0);
    const runs = [];
    if (focusMeta) {
      runs.push({ group: 'cur', span: 1 }, { group: 'bag', span: focusSubCols.length });
    } else {
      columns.forEach(c => {
        const last = runs[runs.length - 1];
        if (last && last.group === c.group) last.span += 1; else runs.push({ group: c.group, span: 1 });
      });
    }

    return {
      columns, runs, focusKey, focusMeta, focusOptions, focusSubCols, focusCurCol, focusBagCol,
      hasFocus: !!focusMeta,
      headerRowCount: focusMeta ? 3 : 2,
      defaultOrder, orderKeys, orderChanged, totalColCount,
      rowsByTz, rowInfo, mainStudents, demotedStudents,
      demotedOpen: st.combinedDemotedOpen !== false,
      visibleStudents: [...mainStudents, ...demotedStudents],
      hasMajor2, hasInternals, hasForeign, passGrade, useVault30, sim100, totalWidth
    };
  }

  /** שליפת תא שוטף לצורך הצגת טולטיפ צף ע"י trackingView */
  function getCurrentCellForTooltip(model, tz, colKey) {
    if (!model || !model.rowsByTz) return null;
    const r = model.rowsByTz.get(tz);
    if (!r) return null;
    if (colKey === CUR_FOCUS_KEY) return r.curFocus || null;
    if (String(colKey || '').startsWith('cur:')) return r.curCells.get(colKey.slice(4)) || null;
    return null;
  }

  /* ------------------------------ רינדור ------------------------------ */
  function renderDupDot(cell) {
    return cell.duplicateWarning ? '<span class="cs-dup-dot" aria-label="כפילות קבוצות במקצוע"></span>' : '';
  }

  function renderCurrentCell(cell, col, tz, opts = {}) {
    const edge = col.runEnd ? ' cs-run-end' : '';
    const tl = cell.trafficTier ? ` cs-tl-${cell.trafficTier}` : '';
    const tipAttrs = cell.tipData
      ? ` data-cs-cur-tip="1" data-cs-tip-tz="${E(tz)}" data-cs-tip-col="${E(col.key)}"`
      : '';
    if (opts.focus) {
      const tags = [];
      if (cell.missedCount > 0) tags.push(`<span class="miss-grade cs-miss-badge">${E(formatMissedText(cell.missedCount))}</span>`);
      if (cell.noGrade) tags.push('<span class="cs-no-grade">ללא ציון</span>');
      return `<td class="tracking-grade cs-cell cs-g-cur cs-focus-cur cs-src-current${tl}${edge}" data-cs-col="${E(col.key)}"${tipAttrs}>` +
        `<div class="cs-cell-inner"><span class="cs-val-box"><span class="cs-score cs-score-curr">${E(cell.displayText)}</span>${renderDupDot(cell)}</span>${tags.join('')}</div></td>`;
    }
    const inner = cell.tier === 'empty'
      ? '<span class="cs-val-box"><span class="cs-empty">—</span></span>'
      : `<span class="cs-val-box"><span class="cs-score cs-score-curr">${E(cell.displayText)}</span>${renderDupDot(cell)}</span>`;
    return `<td class="tracking-grade cs-cell cs-g-cur cs-src-current${tl}${edge}" data-cs-col="${E(col.key)}"${tipAttrs}><div class="cs-cell-inner">${inner}</div></td>`;
  }

  function renderBagrutCell(cell, col) {
    const edge = col.runEnd ? ' cs-run-end' : '';
    const subLineText = cell.subLabel || (cell.unitsLabel ? `${cell.unitsLabel} יח"ל` : '');
    const subLine = subLineText ? `<span class="cs-sub-name">${E(subLineText)}</span>` : '';
    const tl = cell.tier === 'bagrut' && cell.trafficTier ? ` cs-src-bagrut cs-tl-${cell.trafficTier}` : '';
    const vault = cell.fromVault30 ? ' <span class="vault30-mark" title="רכיב 30% מהכספת"></span>' : '';
    const val = cell.tier === 'empty'
      ? '<span class="cs-empty">—</span>'
      : `<span class="cs-score cs-score-bagrut${cell.blocked ? ' cs-blocked' : ''}">${E(cell.displayText)}</span>${vault}`;
    return `<td class="tracking-grade cs-cell cs-g-bag cs-tier-${E(cell.tier)}${tl}${edge}" data-cs-col="${E(col.key)}" title="${E(cell.tooltip)}"><div class="cs-cell-inner"><span class="cs-val-box">${val}</span>${subLine}</div></td>`;
  }

  /** תגית שאלון מבודדת כיווניות RTL: סמל (משקל%) ← ציון */
  function renderQuestTag(cd) {
    const wt = cd.weight ? `<span class="cs-q-wt">(${E(cd.weight)}%)</span>` : '';
    const cls = `cs-q-tag${cd.fail ? ' cs-q-fail' : ''}${cd.fromVault30 ? ' vault30-mark' : ''}`;
    return `<span class="${cls}" dir="rtl" title="${E(cd.tooltip)}">` +
      `<span class="cs-q-code" dir="ltr">${E(cd.code)}</span>` +
      `${wt}` +
      `<span class="cs-q-arrow" aria-hidden="true">←</span>` +
      `<b class="cs-q-val">${E(cd.valStr)}</b>` +
      `</span>`;
  }

  function renderFocusBagCells(cell, col, subCols) {
    const bd = cell.breakdown;
    return subCols.map((sc, idx) => {
      const edge = `${idx === 0 ? ' cs-exp-start' : ''}${idx === subCols.length - 1 ? ' cs-exp-end' : ''}`;
      const base = `tracking-grade cs-cell cs-g-bag cs-exp-cell${edge}`;
      const attr = `data-cs-sub="${E(col.key)}:${E(sc.subKey)}"`;
      if (sc.subKey === 'majorName') {
        const name = cell.subLabel || cell.majorFullName || '';
        return `<td class="${base} cs-major-name-cell" ${attr}${cell.majorFullName ? ` title="${E(cell.majorFullName)}"` : ''}>${name ? `<span class="cs-major-name">${E(name)}</span>` : '<span class="cs-empty">—</span>'}</td>`;
      }
      if (sc.subKey === 'int30') {
        const cls = bd.int30FromVault ? 'cs-sub-val vault30-mark' : bd.int30Simulated ? 'cs-sub-val cs-sim-val' : 'cs-sub-val';
        const tip = bd.int30FromVault ? `כספת 30%: ${bd.int30Display}` : bd.int30Simulated ? '100 (סימולציה)' : `30%: ${bd.int30Display}`;
        return `<td class="${base}" ${attr} title="${E(tip)}"><span class="${cls}">${E(bd.int30Display)}</span></td>`;
      }
      if (sc.subKey === 'submission') return `<td class="${base}" ${attr} title="${E(`הגשה: ${bd.submission}`)}"><span class="cs-sub-val">${E(bd.submission)}</span></td>`;
      if (sc.subKey === 'exam') return `<td class="${base}" ${attr} title="${E(`בחינה: ${bd.exam}`)}"><span class="cs-sub-val">${E(bd.exam)}</span></td>`;
      if (sc.subKey === 'extFinal') {
        const tip = [bd.extCode ? `שאלון ${bd.extCode}` : 'שאלון חיצוני', bd.submission !== '—' ? `הגשה: ${bd.submission}` : '', bd.exam !== '—' ? `בחינה: ${bd.exam}` : '', `סופי: ${bd.extFinalDisplay}`].filter(Boolean).join(' · ');
        const code = bd.extCode ? `<span class="cs-sub-name" dir="ltr">${E(bd.extCode)}</span>` : '';
        return `<td class="${base}" ${attr} title="${E(tip)}"><div class="cs-cell-inner"><span class="cs-sub-val cs-sub-ext${bd.extFinalDisplay === 'חסם' ? ' cs-sub-fail' : ''}">${E(bd.extFinalDisplay)}</span>${code}</div></td>`;
      }
      if (sc.subKey === 'quests') {
        const tags = (bd.compDetails || []).map(renderQuestTag).join('');
        return `<td class="${base} cs-quests-cell" ${attr}>${tags ? `<div class="cs-quests-wrap">${tags}</div>` : '<span class="cs-empty">—</span>'}</td>`;
      }
      if (sc.subKey === 'final') {
        const tl = cell.tier === 'bagrut' && cell.trafficTier ? ` cs-src-bagrut cs-tl-${cell.trafficTier}` : '';
        const val = cell.tier === 'empty' ? '<span class="cs-empty">—</span>' : `<span class="cs-score cs-score-bagrut${cell.blocked ? ' cs-blocked' : ''}">${E(cell.displayText)}</span>`;
        return `<td class="${base} cs-exp-final${tl}" ${attr} title="${E(cell.tooltip)}"><span class="cs-val-box">${val}</span></td>`;
      }
      return `<td class="${base}"></td>`;
    }).join('');
  }

  function renderColGroup(model) {
    if (model.hasFocus) {
      return `<col class="cs-col cs-col-cur" style="width:${model.focusCurCol.width}px">` +
        model.focusSubCols.map(sc => `<col class="cs-col cs-col-exp" style="width:${sc.width}px">`).join('');
    }
    return model.columns.map(c => `<col class="cs-col cs-col-${E(c.group)}" style="width:${c.width}px">`).join('');
  }

  function renderHeaderRow1(model) {
    return model.runs.map((r, i) => `<th class="cs-th cs-th-super cs-g-${E(r.group)}${i < model.runs.length - 1 ? ' cs-run-end' : ''}" colspan="${r.span}">${E(GROUP_TITLE[r.group])}</th>`).join('');
  }

  function sortIcon(model, st, key, label) {
    const sk = `combined:${key}`;
    const arrow = st.sort === sk ? (st.sortDir === 'desc' ? '▼' : '▲') : '⇅';
    return `<button type="button" class="cs-sort-icon" data-tracking-sort="${E(sk)}" aria-label="מיון לפי ${E(label)}" title="מיון לפי ${E(label)}">${arrow}</button>`;
  }

  function ariaSortOf(st, key) {
    const sk = `combined:${key}`;
    return st.sort === sk ? (st.sortDir === 'desc' ? 'descending' : 'ascending') : 'none';
  }

  function renderColumnTh(model, st, c, opts = {}) {
    const tag = `<span class="cs-tag cs-tag-${E(c.group)}">${E(GROUP_LABEL[c.group])}</span>`;
    const drag = opts.noDrag ? '' : `<button type="button" draggable="true" class="tracking-column-drag cs-drag" data-tracking-drag="${E(c.key)}" aria-label="${E(`סידור עמודת ${c.label}`)}" title="גרור לסידור עמודות · Alt + חץ ימינה/שמאלה">⠿</button>`;
    const label = c.focusKey && !opts.noFocus
      ? `<button type="button" class="cs-label-btn" data-combined-act="focus" data-combined-val="${E(c.focusKey)}" title="${E(`מיקוד מקצוע: ${c.label}`)}">${E(c.label)}</button>`
      : `<span class="cs-label-text">${E(c.label)}</span>`;
    const span = opts.colspan ? ` colspan="${opts.colspan}"` : '';
    const rowspan = opts.rowspan ? ` rowspan="${opts.rowspan}"` : '';
    const edge = c.runEnd ? ' cs-run-end' : '';
    const colKey = opts.noDrag ? '' : ` data-tracking-column="${E(c.key)}"`;
    return `<th class="cs-th cs-th-col cs-g-${E(c.group)}${edge}"${colKey}${span}${rowspan} aria-sort="${ariaSortOf(st, opts.sortKey || c.key)}">` +
      `<div class="cs-th-head">${drag}<span class="cs-th-stack">${tag}${label}</span>${sortIcon(model, st, opts.sortKey || c.key, c.label)}</div></th>`;
  }

  function renderHeaderRow2(model, st) {
    if (model.hasFocus) {
      const cur = renderColumnTh(model, st, model.focusCurCol, { noDrag: true, rowspan: 2, sortKey: CUR_FOCUS_KEY });
      const bagCol = model.focusBagCol;
      const bag = `<th class="cs-th cs-th-col cs-g-bag cs-exp-start cs-exp-end" colspan="${model.focusSubCols.length}" aria-sort="${ariaSortOf(st, `bag:${bagCol.subjectKey}`)}">` +
        `<div class="cs-th-head cs-th-focus-head">` +
          `<span class="cs-th-stack"><span class="cs-tag cs-tag-bag">בגרות</span>` +
          `<button type="button" class="cs-label-btn cs-label-btn-open" data-combined-act="focusClear" title="חזרה לכל המקצועות">${E(bagCol.label)}</button></span>` +
          `${sortIcon(model, st, `bag:${bagCol.subjectKey}`, bagCol.label)}` +
          `<button type="button" class="cs-focus-close-btn" data-combined-act="focusClear" aria-label="חזרה לכל המקצועות">✕ חזרה לכל המקצועות</button>` +
        `</div></th>`;
      const sub = model.focusSubCols.map((sc, idx) => {
        const edge = `${idx === 0 ? ' cs-exp-start' : ''}${idx === model.focusSubCols.length - 1 ? ' cs-exp-end' : ''}`;
        return `<th class="cs-th cs-subth${edge}">${E(sc.label)}</th>`;
      }).join('');
      return `<tr>${cur}${bag}</tr><tr>${sub}</tr>`;
    }
    return `<tr>${model.columns.map(c => renderColumnTh(model, st, c, { sortKey: c.key })).join('')}</tr>`;
  }

  function renderRowCells(model, t) {
    const r = model.rowsByTz.get(t.tz);
    if (!r) return Array(model.totalColCount).fill('<td class="tracking-grade cs-cell"><span class="cs-empty">—</span></td>').join('');
    if (model.hasFocus) {
      const cur = renderCurrentCell(r.curFocus || resolveCurrentCell(null), model.focusCurCol, t.tz, { focus: true });
      const cell = r.bagCells.get(model.focusKey);
      return cur + renderFocusBagCells(cell, model.focusBagCol, model.focusSubCols);
    }
    return model.columns.map(c => {
      if (c.kind === 'current') return renderCurrentCell(r.curCells.get(c.name) || resolveCurrentCell(null, c.name), c, t.tz);
      if (c.kind === 'core' || c.kind === 'major') return renderBagrutCell(r.bagCells.get(c.subjectKey), c);
      if (c.kind === 'internals') {
        const it = r.internals;
        return `<td class="tracking-grade cs-cell cs-g-bag cs-int-cell${c.runEnd ? ' cs-run-end' : ''}" data-cs-col="internals" title="${E(it.tooltip)}"><span class="cs-int cs-int-${E(it.state)}">${E(it.text)}</span></td>`;
      }
      if (c.kind === 'foreign') {
        const f = r.foreign;
        return `<td class="tracking-grade cs-cell cs-g-bag cs-foreign-cell${c.runEnd ? ' cs-run-end' : ''}" data-cs-col="foreign" title="${E(f.tooltip)}">${f.count > 0 ? `<span class="cs-foreign-badge">${E(f.text)}</span>` : '<span class="cs-empty">—</span>'}</td>`;
      }
      return '<td class="tracking-grade cs-cell"></td>';
    }).join('');
  }

  /** תא שם חניך מוגן דו-שורתי: שורה 1 = שם + כפתור ↓/↑, שורה 2 (באוטומטי בלבד) = תגית שקטה */
  function renderNameCellInner(model, t, nameTip) {
    const info = model.rowInfo.get(t.tz);
    const btn = !info ? '' : info.demoted
      ? `<button type="button" class="cs-demote-btn" data-combined-act="promote" data-combined-val="${E(t.tz)}" aria-label="החזר למעלה" title="החזר למעלה">↑</button>`
      : `<button type="button" class="cs-demote-btn" data-combined-act="demote" data-combined-val="${E(t.tz)}" aria-label="הורד למטה" title="הורד למטה">↓</button>`;
    const sub = info && info.autoLabel
      ? `<div class="cs-person-sub"><span class="cs-auto-badge" title="זוהה אוטומטית — ניתן להחזיר למעלה">${E(info.autoLabel)}</span></div>`
      : '';
    return `<div class="cs-person-wrap">` +
      `<div class="cs-person-main"><button type="button" class="tracking-name" data-act="openProfile" data-tz="${E(t.tz)}" title="${E(nameTip)}">${E(t.name)}</button>${btn}</div>` +
      `${sub}</div>`;
  }

  function renderDemotedDivider(model, colspan) {
    const n = model.demotedStudents.length;
    return `<tr class="cs-demoted-head"><td colspan="${colspan}"><button type="button" class="cs-demoted-toggle" data-combined-act="toggleDemoted" aria-expanded="${String(model.demotedOpen)}">` +
      `<span aria-hidden="true">${model.demotedOpen ? '▾' : '▸'}</span> חריגים / הורדו למטה (${n})</button></td></tr>`;
  }

  function renderLegend() {
    return `<div class="cs-legend" aria-label="מקרא סדין משולב">` +
      `<span class="cs-legend-item"><span class="cs-legend-swatch cs-legend-curr" aria-hidden="true"></span>שוטף</span>` +
      `<span class="cs-legend-sep" aria-hidden="true">·</span>` +
      `<span class="cs-legend-item"><span class="cs-legend-swatch cs-legend-bagrut" aria-hidden="true"></span>בגרות</span>` +
      `</div>`;
  }

  function renderSim100Toggle(st) {
    const active = !!(st && st.combinedSim100);
    return `<button type="button" class="cs-sim100-btn" data-combined-sim100 aria-pressed="${String(active)}" title="הוסף ציון 100 ברכיב 30% שטרם דווח (זהה לזכאות לבגרות)">הוסף ציון 100 ב-30%</button>`;
  }

  function renderToolbar(model) {
    const opts = model.focusOptions.map(o => `<option value="${E(o.key)}"${o.key === model.focusKey ? ' selected' : ''}>${E(o.label)}</option>`).join('');
    return `<label class="cs-focus-label">מיקוד מקצוע: <select class="cs-focus-select" data-combined-focus aria-label="מיקוד מקצוע"><option value="">הכול</option>${opts}</select></label>` +
      (model.hasFocus ? '<button type="button" class="cs-back-btn" data-combined-act="focusClear">← חזרה לכל המקצועות</button>' : '') +
      (!model.hasFocus && model.orderChanged ? '<button type="button" class="cs-reset-order" data-combined-act="resetOrder" title="החזרת סדר ברירת המחדל: שוטף ואז בגרויות">איפוס סדר</button>' : '');
  }

  const CombinedSheet = {
    CORE_ORDER,
    CUR_FOCUS_KEY,
    trafficTierForScore,
    parseEventDate,
    formatShortDate,
    indexGroupEvents,
    pickCurrentGrade,
    bestRawAttempt,
    resolveCurrentCell,
    renderCurrentTooltipHtml,
    resolveBagrutCell,
    resolveInternalsCell,
    resolveForeignCell,
    applyOrder,
    moveColumn,
    toggleDemote,
    isDemoted,
    buildModel,
    getCurrentCellForTooltip,
    renderColGroup,
    renderHeaderRow1,
    renderHeaderRow2,
    renderRowCells,
    renderNameCellInner,
    renderDemotedDivider,
    renderToolbar,
    renderLegend,
    renderSim100Toggle
  };

  if (typeof global !== 'undefined') global.CombinedSheet = CombinedSheet;
  if (typeof module !== 'undefined' && module.exports) module.exports = CombinedSheet;
})(typeof window !== 'undefined' ? window : globalThis);
