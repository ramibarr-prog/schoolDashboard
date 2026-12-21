/* =====================================================================
   combinedSheet.js – מודול עצמאי טהור וטסטבילי עבור תת-טאב "משולב · ניסוי"
   ב"סדין שכבתי":
   - מריץ BagrutEngine.evaluate(tz, { useCurrent: false, sim100, useVault30 })
     ונשען על תוצאות המנוע בלבד (ללא המצאת "סופי חלקי" כששאלון חיצוני חסר).
   - מילוי חלק = בגרות · מילוי עם פסים אלכסוניים = שוטף.
   - תגיות "הוחמץ" ו"ללא ציון" מוצגות בעמודת "שוטף" הפתוחה בלבד (וב-tooltip).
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
  const INTERNAL_CODE_RE = /הערכה חלופית|בית[\s\-־]?ספרי|פנימי|ביוחקר/;

  const escHtml = s => {
    if (typeof Util !== 'undefined' && typeof Util.esc === 'function') return Util.esc(s);
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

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

  const shortInternalName = name => {
    const raw = String(name || '').trim();
    return INTERNAL_SHORT[raw] || raw;
  };

  const formatMissedText = count => (count === 1 ? '1 הוחמץ' : count > 1 ? `${count} הוחמצו` : '');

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

  /**
   * שליפת ציון שוטף + החמצות נקייה ושקופה מתוך רשומות פעילות (Store.activeCurrentOf(tz)):
   * - ללא מיצוע בין קבוצות; בכפילות בוחר קבוצה אחת לפי תאריך אירוע אחרון (או מספר אירועים).
   * - משמר מידע החמצות ל-tooltip ולעמודת "שוטף" הפתוחה.
   */
  function pickCurrentGrade(entries, keywords, groupsMap, missedOpts = {}) {
    const entryList = Array.isArray(entries) ? entries : [];
    const missedByGroup = missedOpts && missedOpts.byGroup instanceof Map ? missedOpts.byGroup : null;
    const missedList = missedOpts && Array.isArray(missedOpts.list) ? missedOpts.list : [];
    if (!Array.isArray(keywords) || !keywords.length) return null;

    const candidates = [];
    for (const e of entryList) {
      if (!e || !matchKeywords(e.subject, keywords)) continue;
      const events = Array.isArray(e.events) ? e.events : [];
      const graded = events.filter(ev => ev && ev.score != null && Number.isFinite(Number(ev.score)));
      const hasNumAvg = e.avg != null && Number.isFinite(Number(e.avg));

      let missedCount = 0;
      if (typeof e.missedCount === 'number' && e.missedCount > 0) missedCount = e.missedCount;
      else if (typeof e.missed === 'number' && e.missed > 0) missedCount = e.missed;
      else if (e.missed && typeof e.missed.size === 'number') missedCount = e.missed.size;
      else if (missedByGroup && e.groupId) missedCount = missedByGroup.get(String(e.groupId)) || 0;

      if (hasNumAvg && graded.length === 1 && Number(graded[0].score) === 0 && missedCount === 0) continue;
      if (!hasNumAvg && missedCount === 0) continue;

      let latestDateTs = -Infinity;
      let latestDateRaw = '';
      for (const ev of events) {
        if (!ev || !ev.date) continue;
        const ts = parseEventDate(ev.date);
        if (ts > latestDateTs) {
          latestDateTs = ts;
          latestDateRaw = String(ev.date);
        }
      }
      const eventCount = (graded.length > 0 ? graded.length : (Number(e.n) || events.length || 0)) + missedCount;
      const grpObj = groupsMap && e.groupId && typeof groupsMap.get === 'function' ? groupsMap.get(e.groupId) : null;
      const groupName = (grpObj && grpObj.name)
        || (e.groupName)
        || (e.teacher ? `${e.subject || ''} · ${e.teacher}`.trim() : String(e.subject || '').trim())
        || 'קבוצה';

      candidates.push({
        avg: hasNumAvg ? Number(e.avg) : null,
        rounded: hasNumAvg ? Math.round(Number(e.avg)) : null,
        missedCount,
        groupId: e.groupId || '',
        groupName,
        subject: e.subject || '',
        teacher: e.teacher || '',
        latestDateTs,
        latestDate: latestDateRaw,
        eventCount
      });
    }

    if (!candidates.length && missedList.length) {
      const matchedMissed = missedList.filter(m => {
        const g = groupsMap && m.groupId && typeof groupsMap.get === 'function' ? groupsMap.get(m.groupId) : null;
        return matchKeywords((g && g.subject) || m.subject || '', keywords);
      });
      if (matchedMissed.length) {
        const g = groupsMap && matchedMissed[0].groupId && typeof groupsMap.get === 'function'
          ? groupsMap.get(matchedMissed[0].groupId) : null;
        candidates.push({
          avg: null,
          rounded: null,
          missedCount: matchedMissed.length,
          groupId: matchedMissed[0].groupId || '',
          groupName: (g && g.name) || matchedMissed[0].subject || 'קבוצה',
          subject: (g && g.subject) || matchedMissed[0].subject || '',
          teacher: (g && g.teacher) || '',
          latestDateTs: -Infinity,
          latestDate: '',
          eventCount: matchedMissed.length
        });
      }
    }

    if (!candidates.length) return null;

    candidates.sort((a, b) => {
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
      latestDate: chosen.latestDate,
      eventCount: chosen.eventCount,
      duplicate: candidates.length >= 2,
      count: candidates.length,
      groups: candidates.map(c => ({
        groupName: c.groupName,
        avg: c.avg,
        rounded: c.rounded,
        missedCount: c.missedCount,
        latestDate: c.latestDate,
        eventCount: c.eventCount
      }))
    };
  }

  function formatCurrentTooltip(curInfo) {
    if (!curInfo) return '';
    const missStr = curInfo.missedCount > 0 ? ` · ${formatMissedText(curInfo.missedCount)}` : '';
    if (curInfo.duplicate) {
      const list = curInfo.groups.map(g => {
        const v = g.rounded != null ? String(g.rounded) : 'ללא ציון';
        const m = g.missedCount > 0 ? ` (${formatMissedText(g.missedCount)})` : '';
        return `${g.groupName}: ${v}${m}`;
      }).join(' | ');
      return `רשום ל-${curInfo.count} קבוצות במקצוע (ייתכן שלא הוסר מקבוצה קודמת) — מוצגת הקבוצה העדכנית: ${list}`;
    }
    const scoreStr = curInfo.rounded != null ? String(curInfo.rounded) : 'ללא ציון';
    return `שוטף: ${scoreStr}${missStr} (${curInfo.groupName})`;
  }

  /** מאתר את ניסיון הבגרות הטוב ביותר מתוך Store.attemptsOf(tz) עבור סמלי רכיב */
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

  function formatScoreStr(v) {
    if (v == null || v === '') return '—';
    const n = Number(v);
    if (Number.isFinite(n)) return String(Math.round(n));
    return String(v).trim() || '—';
  }

  /**
   * חישוב מצב תא מקצוע + נתוני פירוט להרחבה — בהיצמדות מלאה ל-BagrutEngine:
   * - אם חסר לפחות רכיב חיצוני נדרש אחד ← אין סופי בגרות (בפתוח '—', בסגור שוטף).
   * - אם יש incompleteAttempt במקצוע עם שוטף פעיל ← בתא הסגור מוצג השוטף (ורק ללא שוטף: 'לא ניגש').
   * - כשכל הרכיבים החיצוניים הושלמו:
   *   * blocked -> 'חסם' (גם ב-sim100)
   *   * sub.final של BagrutEngine (כולל sim100: true / כספת / משו"ב)
   *   * רק אם חסר אך ורק 30% פנימי ב-sim100: false -> משוקלל לפי משקלי המנוע עם 0 ל-30%.
   * - במצב סגור לעולם לא מציגים "הוחמץ" או "ללא ציון" (הם עוברים לעמודת "שוטף" הפתוחה ול-tooltip).
   */
  function resolveCellState(subjectEv, curInfo, opts = {}) {
    const passGrade = Number(opts.passGrade) || 55;
    const isMajor = !!opts.isMajor;
    const sim100 = !!opts.sim100;
    const attempts = Array.isArray(opts.attempts) ? opts.attempts : [];
    const unitsLabel = (!isMajor && subjectEv && subjectEv.variableUnits && subjectEv.units) ? String(subjectEv.units) : '';
    const subLabel = isMajor && subjectEv && subjectEv.name ? shortMajorName(subjectEv.name) : '';

    const comps = subjectEv && Array.isArray(subjectEv.comps) ? subjectEv.comps : [];
    const externalComps = comps.filter(c => !c.internal);
    const internalComps = comps.filter(c => !!c.internal);

    const isCleanDone = c => c && (c.state === 'num' || c.state === 'pass' || c.state === 'exempt');
    const isMissingExt = c => c && !isCleanDone(c) && !c.blocked && !c.failed && !c.incompleteAttempt;

    const missingExternals = externalComps.filter(isMissingExt);
    const externalReported = externalComps.filter(c => isCleanDone(c) || c.blocked || c.failed || c.incompleteAttempt);
    const internalReported = internalComps.filter(c => isCleanDone(c));

    const isExempt = !!(subjectEv && subjectEv.exempt);
    const hasBlocked = comps.some(c => c.blocked) || !!(subjectEv && subjectEv.blocked);
    const hasIncompleteAttempt = comps.some(c => c.incompleteAttempt) || !!(subjectEv && subjectEv.incompleteAttempt);
    const hasExplicitFail = comps.some(c => c.failed && c.state !== 'num') || !!(subjectEv && subjectEv.failed && subjectEv.bagrut == null);
    const hasMajorComplete = isMajor && !comps.length && subjectEv && (subjectEv.complete || subjectEv.blocked || subjectEv.failed || subjectEv.exempt);

    const hasNumericCurrent = !!(curInfo && curInfo.rounded != null);
    const hasAnyCurrent = !!(curInfo && (curInfo.rounded != null || curInfo.missedCount > 0));
    const curTip = formatCurrentTooltip(curInfo);

    // Extract breakdown fields
    const primaryIntComp = internalComps[0] || null;
    const primaryExtComp = externalReported[0] || externalComps[0] || null;
    const extRaw = primaryExtComp ? bestRawAttempt(attempts, primaryExtComp.codes || (primaryExtComp.code ? [primaryExtComp.code] : [])) : null;

    let int30Display = '—';
    let int30Num = null;
    let int30FromVault = false;
    let int30Simulated = false;
    if (primaryIntComp) {
      if (primaryIntComp.state === 'num' && Number.isFinite(Number(primaryIntComp.num))) {
        int30Num = Math.round(Number(primaryIntComp.num));
        int30Display = String(int30Num);
        int30FromVault = !!primaryIntComp.fromVault30;
        int30Simulated = !!primaryIntComp.simulated;
      } else if (primaryIntComp.state === 'pass') {
        int30Display = 'עבר';
      } else if (primaryIntComp.state === 'exempt') {
        int30Display = 'פטור';
      } else if (sim100) {
        int30Num = 100;
        int30Display = '100';
        int30Simulated = true;
      }
    }

    const extSubmission = extRaw && extRaw.submission ? formatScoreStr(extRaw.submission) : '—';
    const extExam = extRaw && extRaw.exam ? formatScoreStr(extRaw.exam) : '—';
    let extFinalDisplay = '—';
    let extFinalNum = null;
    if (primaryExtComp) {
      if (primaryExtComp.blocked) extFinalDisplay = 'חסם';
      else if (primaryExtComp.incompleteAttempt) extFinalDisplay = 'לא ניגש';
      else if (primaryExtComp.state === 'num' && Number.isFinite(Number(primaryExtComp.num))) {
        extFinalNum = Math.round(Number(primaryExtComp.num));
        extFinalDisplay = String(extFinalNum);
      } else if (extRaw && extRaw.final) extFinalDisplay = formatScoreStr(extRaw.final);
      else if (primaryExtComp.state === 'pass') extFinalDisplay = 'עבר';
      else if (primaryExtComp.failed) extFinalDisplay = 'נכשל';
    } else if (hasMajorComplete && subjectEv.bagrut != null) {
      extFinalNum = Math.round(Number(subjectEv.bagrut));
      extFinalDisplay = String(extFinalNum);
    }

    const compDetails = comps.map(c => {
      const raw = bestRawAttempt(attempts, c.codes || (c.code ? [c.code] : []));
      const subStr = raw && raw.submission ? formatScoreStr(raw.submission) : '';
      const exStr = raw && raw.exam ? formatScoreStr(raw.exam) : '';
      let valStr = '—';
      let numVal = null;
      if (c.blocked) valStr = 'חסם';
      else if (c.incompleteAttempt) valStr = 'לא ניגש';
      else if (c.state === 'num' && Number.isFinite(Number(c.num))) {
        numVal = Math.round(Number(c.num));
        valStr = String(numVal);
      } else if (c.state === 'pass') valStr = 'עבר';
      else if (c.state === 'exempt') valStr = 'פטור';
      else if (c.failed) valStr = 'נכשל';
      const tipParts = [`שאלון ${c.code || (c.codes && c.codes[0]) || ''}`];
      if (subStr) tipParts.push(`הגשה: ${subStr}`);
      if (exStr) tipParts.push(`בחינה: ${exStr}`);
      if (valStr !== '—') tipParts.push(`סופי: ${valStr}`);
      return {
        code: c.code || (c.codes && c.codes[0]) || '',
        internal: !!c.internal,
        weight: Number(c.weight) || 0,
        valStr,
        numVal,
        fromVault30: !!c.fromVault30,
        fail: !!(c.blocked || c.incompleteAttempt || c.failed || (numVal != null && numVal < passGrade)),
        pass: !!(numVal != null && numVal >= passGrade) || c.state === 'pass' || c.state === 'exempt',
        submission: subStr || '—',
        exam: exStr || '—',
        tooltip: tipParts.join(' · ')
      };
    });

    const breakdown = {
      int30Display,
      int30Num,
      int30FromVault,
      int30Simulated,
      submission: extSubmission,
      exam: extExam,
      extFinalDisplay,
      extFinalNum,
      extCode: (primaryExtComp && (primaryExtComp.code || (primaryExtComp.codes && primaryExtComp.codes[0]))) || '',
      compDetails,
      currentDisplay: hasNumericCurrent ? String(curInfo.rounded) : (curInfo && curInfo.missedCount > 0 ? 'ללא ציון' : '—'),
      currentMissed: curInfo ? (curInfo.missedCount || 0) : 0,
      currentFail: !!(curInfo && (curInfo.rounded == null ? curInfo.missedCount > 0 : curInfo.rounded < 60)),
      currentTooltip: curTip
    };

    const buildCurrentOrEmpty = extraTip => {
      if (hasNumericCurrent) {
        const trafficTier = trafficTierForScore(curInfo.rounded, 60);
        const fail = trafficTier === 'low';
        const tipParts = [];
        if (subjectEv && subjectEv.name) tipParts.push(`${subjectEv.name}${unitsLabel ? ` (${unitsLabel} יח"ל)` : ''}`);
        tipParts.push(curTip);
        if (extraTip) tipParts.push(extraTip);
        if (internalReported.length > 0 && int30Display !== '—') {
          tipParts.push(`${int30FromVault ? 'כספת 30%' : 'פנימי 30%'}: ${int30Display}`);
        }
        return {
          tier: 'current',
          bagrutFlag: '',
          trafficTier,
          displayText: String(curInfo.rounded),
          missedCount: curInfo.missedCount || 0,
          numericScore: curInfo.rounded,
          pass: !fail,
          fail,
          fromVault30: false,
          unitsLabel,
          subLabel,
          duplicateWarning: !!curInfo.duplicate,
          breakdown,
          tooltip: tipParts.join(' | ')
        };
      }
      const emptyTipParts = [];
      if (subjectEv && subjectEv.name) emptyTipParts.push(`${subjectEv.name}${unitsLabel ? ` (${unitsLabel} יח"ל)` : ''}`);
      else if (subLabel) emptyTipParts.push(subLabel);
      if (hasAnyCurrent && curTip) emptyTipParts.push(curTip);
      if (extraTip) emptyTipParts.push(extraTip);
      if (internalReported.length > 0 && int30Display !== '—') {
        emptyTipParts.push(`${int30FromVault ? 'כספת 30%' : 'פנימי 30%'}: ${int30Display}`);
      }
      if (!emptyTipParts.length || (emptyTipParts.length === 1 && !hasAnyCurrent && !extraTip)) {
        emptyTipParts.push('טרם דווחו ציונים');
      }
      return {
        tier: 'empty',
        bagrutFlag: '',
        trafficTier: '',
        displayText: '—',
        missedCount: curInfo ? (curInfo.missedCount || 0) : 0,
        numericScore: null,
        pass: false,
        fail: false,
        fromVault30: false,
        unitsLabel,
        subLabel,
        duplicateWarning: false,
        breakdown,
        tooltip: emptyTipParts.join(' | ')
      };
    };

    // 1. אם חסר לפחות רכיב חיצוני נדרש אחד -> לא ניתן לקבוע סופי בגרות!
    //    (סופי מקצוע בפתוח = '—', בתא הסגור = שוטף)
    if (externalComps.length > 0 && missingExternals.length > 0) {
      const doneNote = externalReported.length > 0
        ? `הושלמו ${externalReported.length}/${externalComps.length} שאלונים חיצוניים`
        : '';
      return buildCurrentOrEmpty(doneNote);
    }

    // 2. אם יש incompleteAttempt (הגשה ללא בחינה):
    //    אם קיים שוטף פעיל -> הצג שוטף בתא הסגור (ורק ללא שוטף כלל -> 'לא ניגש').
    if (hasIncompleteAttempt) {
      if (hasNumericCurrent) {
        return buildCurrentOrEmpty(`הגשה ללא בחינה (${extSubmission})`);
      }
      const tipParts = [];
      if (subjectEv && subjectEv.name) tipParts.push(`${subjectEv.name}${unitsLabel ? ` (${unitsLabel} יח"ל)` : ''}`);
      tipParts.push(`לא ניגש לבחינה — הגשה בלבד (${extSubmission}), חסר ציון בחינה`);
      if (curTip) tipParts.push(curTip);
      return {
        tier: 'bagrut',
        bagrutFlag: 'noshow',
        trafficTier: 'low',
        displayText: 'לא ניגש',
        missedCount: 0,
        numericScore: -2,
        pass: false,
        fail: true,
        fromVault30: false,
        unitsLabel,
        subLabel,
        duplicateWarning: false,
        breakdown,
        tooltip: tipParts.join(' | ')
      };
    }

    // 3. כל הרכיבים החיצוניים הושלמו (או מגמה סגורה) -> תוצאת BagrutEngine
    const allExternalsComplete = (externalComps.length > 0 && missingExternals.length === 0) || hasMajorComplete || isExempt || hasBlocked || hasExplicitFail;
    if (allExternalsComplete) {
      let score = null;
      let displayText = '—';
      let bagrutFlag = '';

      if (hasBlocked) {
        displayText = 'חסם';
        bagrutFlag = 'blocked';
      } else if (hasExplicitFail) {
        displayText = 'נכשל';
        bagrutFlag = 'fail';
      } else if (isExempt) {
        displayText = 'פטור';
        bagrutFlag = 'exempt';
      } else {
        const missingInternalOnly = internalComps.length > 0 && internalComps.some(c => c.state === 'missing');
        if (!missingInternalOnly && subjectEv && subjectEv.final != null && Number.isFinite(Number(subjectEv.final))) {
          // קח ישירות את sub.final של BagrutEngine (כולל sim100: true / כספת / משו"ב)
          score = Math.round(Number(subjectEv.final));
          displayText = String(score);
        } else if (!missingInternalOnly && hasMajorComplete && subjectEv.bagrut != null && Number.isFinite(Number(subjectEv.bagrut))) {
          score = Math.round(Number(subjectEv.bagrut));
          displayText = String(score);
        } else if (missingInternalOnly && comps.length > 0) {
          // המקרה היחיד שבו מחשבים סופי כשחסר 30% פנימי בלבד (אם המנוע לא מילא אותו)
          let sum = 0;
          let wSum = 0;
          for (const c of comps) {
            const w = Number(c.weight) || 0;
            if (w <= 0) continue;
            if (c.state === 'num' && Number.isFinite(Number(c.num))) {
              sum += Number(c.num) * w;
              wSum += w;
            } else if (c.internal) {
              sum += (sim100 ? 100 : 0) * w;
              wSum += w;
            }
          }
          if (wSum > 0) {
            score = Math.round(sum / wSum);
            displayText = String(score);
          } else {
            displayText = 'עבר';
          }
        } else if (comps.length > 0 && comps.every(isCleanDone)) {
          const numComps = comps.filter(c => c.state === 'num' && Number.isFinite(Number(c.num)));
          const wSum = numComps.reduce((a, c) => a + (Number(c.weight) || 1), 0);
          if (numComps.length && wSum > 0) {
            score = Math.round(numComps.reduce((a, c) => a + Number(c.num) * (Number(c.weight) || 1), 0) / wSum);
            displayText = String(score);
          } else {
            displayText = 'עבר';
          }
        } else {
          displayText = 'עבר';
        }
      }

      const fail = !!(hasBlocked || hasExplicitFail || (score != null && score < passGrade));
      const pass = !fail && (score != null || isExempt || displayText === 'עבר');
      const trafficTier = fail ? 'low' : (score != null ? trafficTierForScore(score, passGrade) : 'high');
      const fromVault30 = !fail && internalReported.some(c => c.fromVault30);

      const tipParts = [];
      if (subjectEv && subjectEv.name) tipParts.push(`${subjectEv.name}${unitsLabel ? ` (${unitsLabel} יח"ל)` : ''}`);
      if (hasBlocked) {
        const extra = [extSubmission !== '—' ? `הגשה ${extSubmission}` : '', extExam !== '—' ? `בחינה ${extExam}` : ''].filter(Boolean).join(', ');
        tipParts.push(`חסם בחינה (ציון בחינה 5 ומטה)${extra ? ` · ${extra}` : ''}`);
      } else if (hasExplicitFail) {
        tipParts.push('נכשל רשמי בבגרות');
      } else {
        if (extFinalDisplay !== '—') {
          const extExtra = [extSubmission !== '—' ? `הגשה ${extSubmission}` : '', extExam !== '—' ? `בחינה ${extExam}` : ''].filter(Boolean).join(', ');
          tipParts.push(`חיצוני: ${extFinalDisplay}${extExtra ? ` (${extExtra})` : ''}`);
        }
        if (primaryIntComp) {
          if (int30Simulated) tipParts.push('30%: 100 (הדמיה)');
          else if (int30Display !== '—') tipParts.push(`${int30FromVault ? 'כספת 30%' : '30%'}: ${int30Display}`);
          else tipParts.push('30%: חסר (מחושב כ-0)');
        }
        if (score != null) tipParts.push(`סופי מקצוע: ${score}`);
      }
      if (curTip) tipParts.push(curTip);

      return {
        tier: 'bagrut',
        bagrutFlag,
        trafficTier,
        displayText,
        missedCount: 0,
        numericScore: score != null ? score : (hasBlocked ? -3 : fail ? -1 : pass ? 101 : null),
        pass,
        fail,
        fromVault30,
        unitsLabel,
        subLabel,
        duplicateWarning: false,
        breakdown,
        tooltip: tipParts.join(' | ')
      };
    }

    // 4. טרם בוצע אף רכיב חיצוני -> שוטף או ריק
    return buildCurrentOrEmpty('');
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
        state: 'none',
        text: '—',
        missingCount: 0,
        sortVal: 0,
        tooltip: tipLines.length ? tipLines.join(' · ') : 'אין רכיבים פנימיים נדרשים לשכבה'
      };
    }
    const checkPool = required.length ? required : active;
    const missing = checkPool.filter(it => !it.done || it.explicitFail);
    if (!missing.length) {
      return {
        state: 'ok',
        text: '✓',
        missingCount: 0,
        sortVal: 100,
        tooltip: tipLines.join(' · ')
      };
    }
    const text = missing.length === 1
      ? `חסר: ${shortInternalName(missing[0].name)}`
      : `חסרים ${missing.length}`;
    return {
      state: 'missing',
      text,
      missingCount: missing.length,
      sortVal: -missing.length,
      tooltip: tipLines.join(' · ')
    };
  }

  /** תא "חריגים" מתוך ev.manualReview.foreignCodes */
  function resolveForeignCell(ev) {
    const codes = ev && ev.manualReview && Array.isArray(ev.manualReview.foreignCodes)
      ? ev.manualReview.foreignCodes : [];
    if (!codes.length) return { count: 0, text: '', sortVal: 0, tooltip: '' };
    const list = codes.map(f => `${f.code}${f.grade != null ? `: ${Math.round(f.grade)}` : ''}${f.subject ? ` (${f.subject})` : ''}`).join(' · ');
    return {
      count: codes.length,
      text: String(codes.length),
      sortVal: codes.length,
      tooltip: `${list} — ניתן לשייך ב'הגדרות' כדי להעביר לעמודת הליבה`
    };
  }

  /** בונה רשימת רכיבים למגמה מתוך הגדרות הכללים ותוצאות הבגרות */
  function buildMajorComps(tz, majorCand, majorDef, rules, storeObj) {
    if (Array.isArray(majorCand.comps) && majorCand.comps.length) return majorCand.comps;
    if (!majorDef || !Array.isArray(majorDef.codes) || !majorDef.codes.length || !storeObj || typeof storeObj.bagrutBest !== 'function') {
      return [];
    }
    const qMap = (rules && rules.questionnaires) || {};
    const codeGroups = majorDef.codeMode === 'any' ? [majorDef.codes] : majorDef.codes.map(c => [c]);
    const built = codeGroups.map(codes => {
      const normCodes = codes.map(normCode).filter(Boolean);
      const firstCode = normCodes[0] || '';
      const q = qMap[firstCode];
      const w = Number(majorDef.weights && majorDef.weights[firstCode]) || 0;
      const isInt = !!(q && INTERNAL_CODE_RE.test(q.name || '')) || (codeGroups.length > 1 && w > 0 && w <= 30);
      const b = storeObj.bagrutBest(tz, normCodes);
      const base = { code: firstCode, codes: normCodes, weight: w || (isInt ? 30 : 70), internal: isInt };
      if (!b || b.kind === 'none') {
        return { ...base, state: 'missing', failed: false, blocked: false, incompleteAttempt: !!(b && b.incomplete) };
      }
      if (b.kind === 'num') return { ...base, state: 'num', num: b.num };
      if (b.kind === 'pass') return { ...base, state: b.exempt ? 'exempt' : 'pass' };
      if (b.kind === 'fail') return { ...base, state: 'missing', failed: true, blocked: !!b.block };
      return { ...base, state: 'missing', failed: false, blocked: false };
    });
    return built.some(c => c.state !== 'missing' || c.failed || c.blocked || c.incompleteAttempt) ? built : [];
  }

  /** בונה את תתי-העמודות עבור עמודה פתוחה (עמודת "שוטף" בסוף הבלוק לכל סוגי המקצועות) */
  function buildExpandedSubCols(col, rowsByTz, students) {
    if (!col) return [];
    if (col.kind === 'core' && col.variableUnits) {
      let maxQ = 1;
      for (const t of students) {
        const cell = rowsByTz.get(t.tz)?.coreCells.get(col.subjectId);
        if (!cell) continue;
        const cnt = (cell.breakdown.compDetails || []).length;
        if (cnt > maxQ) maxQ = cnt;
      }
      const subs = [];
      for (let i = 0; i < maxQ; i++) {
        subs.push({ subKey: `q${i}`, label: `שאלון ${i + 1}`, width: 64, qIndex: i });
      }
      subs.push({ subKey: 'final', label: 'סופי מקצוע', width: 78 });
      subs.push({ subKey: 'current', label: 'שוטף', width: 88 });
      return subs;
    }
    if (col.kind === 'core') {
      return [
        { subKey: 'int30', label: '30%', width: 58 },
        { subKey: 'submission', label: 'הגשה', width: 58 },
        { subKey: 'exam', label: 'בחינה', width: 58 },
        { subKey: 'extFinal', label: 'סופי שאלון', width: 74 },
        { subKey: 'final', label: 'סופי מקצוע', width: 78 },
        { subKey: 'current', label: 'שוטף', width: 88 }
      ];
    }
    if (col.kind === 'major') {
      return [
        { subKey: 'int30', label: 'פנימי (30%)', width: 74 },
        { subKey: 'extFinal', label: 'חיצוני (70%)', width: 76 },
        { subKey: 'final', label: 'סופי מקצוע', width: 78 },
        { subKey: 'current', label: 'שוטף', width: 88 }
      ];
    }
    return [];
  }

  /** בניית מודל מלא לטבלת הסדין המשולב עבור השכבה המסוננת */
  function buildModel(students, gradeKey, st = {}, deps = {}) {
    const engine = deps.BagrutEngine || (typeof BagrutEngine !== 'undefined' ? BagrutEngine : null);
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

    const list = Array.isArray(students) ? students.slice() : [];
    const rowsByTz = new Map();
    let hasMajor2 = false;
    let hasInternals = false;
    let hasForeign = false;

    for (const t of list) {
      const ev = engine && typeof engine.evaluate === 'function'
        ? engine.evaluate(t.tz, { useCurrent: false, sim100, useVault30 })
        : null;
      const activeCurrent = storeObj && typeof storeObj.activeCurrentOf === 'function'
        ? storeObj.activeCurrentOf(t.tz) : [];
      const attempts = storeObj && typeof storeObj.attemptsOf === 'function'
        ? storeObj.attemptsOf(t.tz) : [];
      const missedOpts = {
        byGroup: missedIdx.byTzGroup.get(t.tz) || null,
        list: missedIdx.byTzList.get(t.tz) || []
      };

      const subjEvById = new Map(((ev && ev.subjects) || []).map(s => [s.id, s]));
      const coreCells = new Map();
      for (const def of coreCols) {
        const sEv = subjEvById.get(def.id) || { id: def.id, name: def.name, variableUnits: !!def.variableUnits, comps: [] };
        const curInfo = pickCurrentGrade(activeCurrent, def.keywords || [def.name], groupsMap, missedOpts);
        coreCells.set(def.id, resolveCellState(sEv, curInfo, { passGrade, isMajor: false, sim100, attempts }));
      }

      const rawMajors = ((ev && ev.major && Array.isArray(ev.major.cands)) ? ev.major.cands : [])
        .filter(c => c && !c.coreId);
      if (rawMajors.length >= 2) hasMajor2 = true;

      const buildMajorCell = cand => {
        if (!cand) return resolveCellState(null, null, { passGrade, isMajor: true, sim100, attempts });
        const mDef = majorById.get(cand.id) || null;
        const keywords = (mDef && Array.isArray(mDef.keywords) && mDef.keywords.length) ? mDef.keywords : [cand.name];
        const curInfo = pickCurrentGrade(activeCurrent, keywords, groupsMap, missedOpts);
        const enriched = { ...cand, comps: buildMajorComps(t.tz, cand, mDef, rules, storeObj) };
        return resolveCellState(enriched, curInfo, { passGrade, isMajor: true, sim100, attempts });
      };

      const major1 = buildMajorCell(rawMajors[0] || null);
      const major2 = buildMajorCell(rawMajors[1] || null);
      const internals = resolveInternalsCell(ev && ev.internals);
      if (internals.state !== 'none') hasInternals = true;
      const foreign = resolveForeignCell(ev);
      if (foreign.count > 0) hasForeign = true;

      rowsByTz.set(t.tz, {
        tz: t.tz,
        ev,
        coreCells,
        major1,
        major2,
        internals,
        foreign
      });
    }

    const columns = [
      ...coreCols.map(c => ({
        key: `core:${c.id}`,
        subjectId: c.id,
        label: c.name,
        kind: 'core',
        variableUnits: !!c.variableUnits,
        expandable: true,
        width: 84
      })),
      { key: 'major1', label: 'מגמה א\'', kind: 'major', expandable: true, width: 112 },
      ...(hasMajor2 ? [{ key: 'major2', label: 'מגמה ב\'', kind: 'major', expandable: true, width: 112 }] : []),
      ...(hasInternals ? [{ key: 'internals', label: 'פנימיים', kind: 'internals', expandable: false, width: 92 }] : []),
      ...(hasForeign ? [{ key: 'foreign', label: 'חריגים', kind: 'foreign', expandable: false, width: 68 }] : [])
    ];

    const requestedExp = typeof st.combinedExpanded === 'string' ? st.combinedExpanded : '';
    const expandedCol = columns.find(c => c.expandable && c.key === requestedExp) || null;
    const expandedKey = expandedCol ? expandedCol.key : '';
    const expandedSubCols = expandedCol ? buildExpandedSubCols(expandedCol, rowsByTz, list) : [];

    const sortKey = String(st.sort || '');
    if (sortKey.startsWith('combined:')) {
      const colKey = sortKey.slice(9);
      const sign = st.sortDir === 'desc' ? -1 : 1;
      const getVal = tz => {
        const r = rowsByTz.get(tz);
        if (!r) return null;
        if (colKey.startsWith('core:')) return r.coreCells.get(colKey.slice(5))?.numericScore ?? null;
        if (colKey === 'major1') return r.major1.numericScore;
        if (colKey === 'major2') return r.major2.numericScore;
        if (colKey === 'internals') return r.internals.sortVal;
        if (colKey === 'foreign') return r.foreign.sortVal || null;
        return null;
      };
      list.sort((a, b) => {
        const av = getVal(a.tz), bv = getVal(b.tz);
        if (av == null || bv == null) return av == null ? (bv == null ? 0 : 1) : -1;
        return sign * (av - bv);
      });
    }

    const totalColCount = columns.reduce((n, c) => n + (c.key === expandedKey ? expandedSubCols.length : 1), 0);
    const totalWidth = columns.reduce((sum, c) => sum + (c.key === expandedKey
      ? expandedSubCols.reduce((s, sc) => s + sc.width, 0) : c.width), 0);

    return {
      columns,
      expandedKey,
      expandedSubCols,
      hasExpanded: expandedSubCols.length > 0,
      totalColCount,
      rowsByTz,
      visibleStudents: list,
      hasMajor2,
      hasInternals,
      hasForeign,
      passGrade,
      useVault30,
      sim100,
      totalWidth
    };
  }

  function renderCollapsedSubjectCell(cell, colKey) {
    const E = escHtml;
    const dupDot = cell.duplicateWarning
      ? '<span class="cs-dup-dot" aria-label="כפילות קבוצות במשו&quot;ב"></span>'
      : '';
    const subLineText = cell.subLabel || (cell.unitsLabel ? `${cell.unitsLabel} יח"ל` : '');
    const subLine = subLineText ? `<span class="cs-sub-name">${E(subLineText)}</span>` : '';

    let tdExtraCls = '';
    let valHtml = '';

    if (cell.tier === 'bagrut') {
      tdExtraCls = ` cs-src-bagrut${cell.trafficTier ? ` cs-tl-${cell.trafficTier}` : ''}`;
      valHtml = `<span class="cs-val-box"><span class="cs-score cs-score-bagrut">${E(cell.displayText)}</span></span>`;
    } else if (cell.tier === 'current') {
      tdExtraCls = ` cs-src-current${cell.trafficTier ? ` cs-tl-${cell.trafficTier}` : ''}`;
      valHtml = `<span class="cs-val-box"><span class="cs-score cs-score-curr">${E(cell.displayText)}</span>${dupDot}</span>`;
    } else {
      valHtml = `<span class="cs-val-box"><span class="cs-empty">—</span></span>`;
    }

    return `<td class="tracking-grade cs-cell cs-tier-${E(cell.tier)}${tdExtraCls}" data-cs-col="${E(colKey)}" title="${E(cell.tooltip)}"><div class="cs-cell-inner">${valHtml}${subLine}</div></td>`;
  }

  function renderExpandedSubjectCells(cell, col, subCols) {
    const E = escHtml;
    const bd = cell.breakdown;
    return subCols.map((sc, idx) => {
      const edgeCls = `${idx === 0 ? ' cs-exp-start' : ''}${idx === subCols.length - 1 ? ' cs-exp-end' : ''}`;
      if (sc.subKey === 'int30') {
        const cls = bd.int30FromVault ? 'cs-sub-val vault30-mark' : bd.int30Simulated ? 'cs-sub-val cs-sim-val' : 'cs-sub-val';
        const tip = bd.int30FromVault ? `כספת 30%: ${bd.int30Display}` : bd.int30Simulated ? 'הדמיית 100 ל-30%' : `30%: ${bd.int30Display}`;
        return `<td class="tracking-grade cs-cell cs-exp-cell${edgeCls}" data-cs-sub="${E(col.key)}:int30" title="${E(tip)}"><span class="${cls}">${E(bd.int30Display)}</span></td>`;
      }
      if (sc.subKey === 'submission') {
        return `<td class="tracking-grade cs-cell cs-exp-cell${edgeCls}" data-cs-sub="${E(col.key)}:submission" title="${E(`הגשה: ${bd.submission}`)}"><span class="cs-sub-val">${E(bd.submission)}</span></td>`;
      }
      if (sc.subKey === 'exam') {
        return `<td class="tracking-grade cs-cell cs-exp-cell${edgeCls}" data-cs-sub="${E(col.key)}:exam" title="${E(`בחינה: ${bd.exam}`)}"><span class="cs-sub-val">${E(bd.exam)}</span></td>`;
      }
      if (sc.subKey === 'extFinal') {
        const tipParts = [bd.extCode ? `שאלון ${bd.extCode}` : 'שאלון חיצוני'];
        if (bd.submission !== '—') tipParts.push(`הגשה: ${bd.submission}`);
        if (bd.exam !== '—') tipParts.push(`בחינה: ${bd.exam}`);
        tipParts.push(`סופי: ${bd.extFinalDisplay}`);
        return `<td class="tracking-grade cs-cell cs-exp-cell${edgeCls}" data-cs-sub="${E(col.key)}:extFinal" title="${E(tipParts.join(' · '))}"><span class="cs-sub-val cs-sub-ext">${E(bd.extFinalDisplay)}</span></td>`;
      }
      if (sc.subKey === 'final') {
        if (cell.tier === 'bagrut') {
          const tlCls = cell.trafficTier ? ` cs-src-bagrut cs-tl-${cell.trafficTier}` : '';
          return `<td class="tracking-grade cs-cell cs-exp-cell cs-exp-final${tlCls}${edgeCls}" data-cs-sub="${E(col.key)}:final" title="${E(cell.tooltip)}"><span class="cs-val-box"><span class="cs-score cs-score-bagrut">${E(cell.displayText)}</span></span></td>`;
        }
        return `<td class="tracking-grade cs-cell cs-exp-cell cs-exp-final${edgeCls}" data-cs-sub="${E(col.key)}:final" title="${E(cell.tooltip)}"><span class="cs-empty">—</span></td>`;
      }
      if (sc.subKey === 'current') {
        const missBadge = bd.currentMissed > 0 ? `<span class="miss-grade cs-miss-badge">${E(formatMissedText(bd.currentMissed))}</span>` : '';
        const hasVal = bd.currentDisplay !== '—';
        const isNoGrade = bd.currentDisplay === 'ללא ציון';
        return `<td class="tracking-grade cs-cell cs-exp-cell${edgeCls}" data-cs-sub="${E(col.key)}:current" title="${E(bd.currentTooltip || 'אין ציון שוטף')}">${hasVal ? `<div class="cs-cell-inner"><span class="cs-sub-val${bd.currentFail ? ' cs-sub-fail' : ''}${isNoGrade ? ' cs-no-grade' : ''}">${E(bd.currentDisplay)}</span>${missBadge}</div>` : '<span class="cs-empty">—</span>'}</td>`;
      }
      if (sc.qIndex != null) {
        const cd = (bd.compDetails || [])[sc.qIndex] || null;
        if (!cd || cd.valStr === '—') {
          return `<td class="tracking-grade cs-cell cs-exp-cell${edgeCls}" data-cs-sub="${E(col.key)}:q${sc.qIndex}"><span class="cs-empty">—</span></td>`;
        }
        return `<td class="tracking-grade cs-cell cs-exp-cell${edgeCls}" data-cs-sub="${E(col.key)}:q${sc.qIndex}" title="${E(cd.tooltip)}"><span class="cs-sub-val${cd.fail ? ' cs-sub-fail' : ''}">${E(cd.valStr)}</span></td>`;
      }
      return `<td class="tracking-grade cs-cell cs-exp-cell${edgeCls}"></td>`;
    }).join('');
  }

  function renderColGroup(model) {
    return (model.columns || []).flatMap(c => {
      if (c.key === model.expandedKey) {
        return model.expandedSubCols.map(sc => `<col class="cs-col cs-col-exp" style="width:${sc.width}px">`);
      }
      return [`<col class="cs-col cs-col-${escHtml(c.kind)}" style="width:${c.width}px">`];
    }).join('');
  }

  function renderHeaderRow1(model, st, sortState, sortButton) {
    const E = escHtml;
    const rowSpan = model.hasExpanded ? ' rowspan="2"' : '';
    return (model.columns || []).map(c => {
      const sk = `combined:${c.key}`;
      const ariaSort = st.sort === sk ? (st.sortDir === 'desc' ? 'descending' : 'ascending') : 'none';
      const arrow = st.sort === sk ? (st.sortDir === 'desc' ? '▼' : '▲') : '⇅';
      if (c.key === model.expandedKey) {
        return `<th class="cs-th cs-th-exp-super cs-exp-start cs-exp-end" colspan="${model.expandedSubCols.length}" aria-sort="${ariaSort}">` +
          `<div class="cs-th-head">` +
            `<button type="button" class="cs-exp-toggle is-open" data-combined-expand="${E(c.key)}" aria-expanded="true" title="סגור פירוט ${E(c.label)}">${E(c.label)} <span class="cs-exp-caret" aria-hidden="true">▾</span></button>` +
            `<button type="button" class="cs-sort-icon" data-tracking-sort="${E(sk)}" aria-label="מיון לפי ${E(c.label)}" title="מיון לפי ${E(c.label)}">${arrow}</button>` +
          `</div></th>`;
      }
      if (c.expandable) {
        return `<th class="cs-th cs-th-${E(c.kind)}"${rowSpan} aria-sort="${ariaSort}">` +
          `<div class="cs-th-head">` +
            `<button type="button" class="cs-exp-toggle" data-combined-expand="${E(c.key)}" aria-expanded="false" title="פתח פירוט ${E(c.label)}">${E(c.label)}<span class="cs-exp-caret" aria-hidden="true">▸</span></button>` +
            `<button type="button" class="cs-sort-icon" data-tracking-sort="${E(sk)}" aria-label="מיון לפי ${E(c.label)}" title="מיון לפי ${E(c.label)}">${arrow}</button>` +
          `</div></th>`;
      }
      return `<th class="cs-th cs-th-${E(c.kind)}"${rowSpan} ${sortState(sk)}>${sortButton(sk, c.label)}</th>`;
    }).join('');
  }

  function renderHeaderRow2(model) {
    if (!model.hasExpanded) return '';
    const E = escHtml;
    return `<tr>${model.expandedSubCols.map((sc, idx) => {
      const edgeCls = `${idx === 0 ? ' cs-exp-start' : ''}${idx === model.expandedSubCols.length - 1 ? ' cs-exp-end' : ''}`;
      return `<th class="cs-th cs-subth${edgeCls}">${E(sc.label)}</th>`;
    }).join('')}</tr>`;
  }

  function renderRowCells(model, t) {
    const r = model.rowsByTz.get(t.tz);
    if (!r) return Array(model.totalColCount).fill('<td class="tracking-grade cs-cell"><span class="cs-empty">—</span></td>').join('');
    const E = escHtml;
    return model.columns.map(c => {
      if (c.kind === 'core') {
        const cell = r.coreCells.get(c.subjectId);
        return c.key === model.expandedKey
          ? renderExpandedSubjectCells(cell, c, model.expandedSubCols)
          : renderCollapsedSubjectCell(cell, c.key);
      }
      if (c.key === 'major1' || c.key === 'major2') {
        const cell = c.key === 'major1' ? r.major1 : r.major2;
        return c.key === model.expandedKey
          ? renderExpandedSubjectCells(cell, c, model.expandedSubCols)
          : renderCollapsedSubjectCell(cell, c.key);
      }
      if (c.kind === 'internals') {
        const it = r.internals;
        return `<td class="tracking-grade cs-cell cs-int-cell" data-cs-col="internals" title="${E(it.tooltip)}"><span class="cs-int cs-int-${E(it.state)}">${E(it.text)}</span></td>`;
      }
      if (c.kind === 'foreign') {
        const f = r.foreign;
        return `<td class="tracking-grade cs-cell cs-foreign-cell" data-cs-col="foreign" title="${E(f.tooltip)}">${f.count > 0 ? `<span class="cs-foreign-badge">${E(f.text)}</span>` : '<span class="cs-empty">—</span>'}</td>`;
      }
      return '<td class="tracking-grade cs-cell"></td>';
    }).join('');
  }

  function renderLegend() {
    return `<div class="cs-legend" aria-label="מקרא סדין משולב">` +
      `<span class="cs-legend-item"><span class="cs-legend-swatch cs-legend-bagrut" aria-hidden="true"></span>בגרות</span>` +
      `<span class="cs-legend-sep" aria-hidden="true">·</span>` +
      `<span class="cs-legend-item"><span class="cs-legend-swatch cs-legend-curr" aria-hidden="true"></span>שוטף</span>` +
      `</div>`;
  }

  function renderSim100Toggle(st) {
    const active = !!(st && st.combinedSim100);
    return `<button type="button" class="cs-sim100-btn" data-combined-sim100 aria-pressed="${String(active)}" title="הדמיית ציון 100 ברכיב 30% חסר">הדמיית 100 ל-30%</button>`;
  }

  const CombinedSheet = {
    CORE_ORDER,
    trafficTierForScore,
    parseEventDate,
    pickCurrentGrade,
    bestRawAttempt,
    resolveCellState,
    resolveInternalsCell,
    resolveForeignCell,
    buildModel,
    renderColGroup,
    renderHeaderRow1,
    renderHeaderRow2,
    renderRowCells,
    renderLegend,
    renderSim100Toggle
  };

  if (typeof global !== 'undefined') global.CombinedSheet = CombinedSheet;
  if (typeof module !== 'undefined' && module.exports) module.exports = CombinedSheet;
})(typeof window !== 'undefined' ? window : globalThis);
