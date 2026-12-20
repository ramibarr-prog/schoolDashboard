/* =====================================================================
   combinedSheet.js – מודול עצמאי טהור וטסטבילי עבור תת-טאב "משולב · ניסוי"
   ב"סדין שכבתי": מציג לכל חניך תמונת בגרות + שוטף לפי מדרג קשיח,
   מבוסס על BagrutEngine (useCurrent: false, sim100: false) וללא מגירות.

   מבודד לחלוטין מתתי-הטאבים המוקפאים (current / bagrut / none) ומ-bagrutPrep.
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

  /** מפרסר תאריך אירוע הערכה ל-UTC ms (תומך ב-ISO, DD/MM/YYYY, DD.MM.YYYY, DD-MM-YYYY) */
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

  /**
   * שליפת ציון שוטף נקייה ושקופה מתוך רשומות פעילות (Store.activeCurrentOf(tz)):
   * - ללא סינון "תגבור" מומצא וללא מיצוע בין קבוצות.
   * - מונע פירוש של אירוע בודד בציון 0 ככישלון במקצוע.
   * - ב-2 קבוצות תואמות ומעלה: בוחר קבוצה אחת בלבד לפי תאריך האירוע האחרון העדכני ביותר
   *   (ואם אין תאריכים / שוויון — לפי מספר האירועים הגדול יותר), ומסמן duplicate=true.
   */
  function pickCurrentGrade(entries, keywords, groupsMap) {
    if (!Array.isArray(entries) || !entries.length || !Array.isArray(keywords) || !keywords.length) return null;
    const candidates = [];
    for (const e of entries) {
      if (!e || e.avg == null || !Number.isFinite(Number(e.avg))) continue;
      if (!matchKeywords(e.subject, keywords)) continue;
      const events = Array.isArray(e.events) ? e.events : [];
      const graded = events.filter(ev => ev && ev.score != null && Number.isFinite(Number(ev.score)));
      if (graded.length === 1 && Number(graded[0].score) === 0) continue;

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
      const eventCount = graded.length > 0 ? graded.length : (Number(e.n) || events.length || 0);
      const grpObj = groupsMap && e.groupId && typeof groupsMap.get === 'function' ? groupsMap.get(e.groupId) : null;
      const groupName = (grpObj && grpObj.name)
        || (e.groupName)
        || (e.teacher ? `${e.subject || ''} · ${e.teacher}`.trim() : String(e.subject || '').trim())
        || 'קבוצה';

      candidates.push({
        avg: Number(e.avg),
        rounded: Math.round(Number(e.avg)),
        groupId: e.groupId || '',
        groupName,
        subject: e.subject || '',
        teacher: e.teacher || '',
        latestDateTs,
        latestDate: latestDateRaw,
        eventCount
      });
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
        latestDate: c.latestDate,
        eventCount: c.eventCount
      }))
    };
  }

  function formatCurrentTooltip(curInfo) {
    if (!curInfo) return '';
    if (curInfo.duplicate) {
      const list = curInfo.groups.map(g => `${g.groupName}: ${g.rounded}`).join(' | ');
      return `רשום ל-${curInfo.count} קבוצות במקצוע (ייתכן שלא הוסר מקבוצה קודמת) — מוצגת הקבוצה העדכנית: ${list}`;
    }
    return `שוטף: ${curInfo.rounded} (${curInfo.groupName})`;
  }

  function formatCompSummary(c) {
    const role = c.internal ? (c.fromVault30 ? 'כספת 30%' : `פנימי ${c.weight || 30}%`) : `חיצוני ${c.weight || ''}%`.trim();
    const codeStr = c.code ? ` (${c.code})` : '';
    if (c.state === 'num') return `${role}${codeStr}: ${Math.round(c.num)}`;
    if (c.state === 'pass') return `${role}${codeStr}: עבר`;
    if (c.state === 'exempt') return `${role}${codeStr}: פטור`;
    if (c.blocked) return `${role}${codeStr}: חסם`;
    if (c.failed) return `${role}${codeStr}: נכשל`;
    return `${role}${codeStr}: חסר`;
  }

  /**
   * מדרג התצוגה הקשיח בכל תא מקצוע (ליבה או מגמה):
   * 1. בגרות מלאה (עוברת או נכשלת / חסימה / פטור) ← גלולה מלאה ("חתום").
   * 2. בגרות חלקית עם רכיב חיצוני מדווח (70% וכו') ← גלולה חלקית (קודמת לשוטף!).
   * 3. בגרות חלקית עם 30% פנימי בלבד ← השוטף קודם ל-30% (+ חיווי שקט ל-30%); ללא שוטף ← מוצג ה-30%.
   * 4. טרם נבחן כלל ← שוטף נקי, או '—'.
   */
  function resolveCellState(subjectEv, curInfo, opts = {}) {
    const passGrade = Number(opts.passGrade) || 55;
    const isMajor = !!opts.isMajor;
    const unitsLabel = (!isMajor && subjectEv && subjectEv.variableUnits && subjectEv.units) ? String(subjectEv.units) : '';
    const subLabel = isMajor && subjectEv && subjectEv.name ? shortMajorName(subjectEv.name) : '';

    const comps = subjectEv && Array.isArray(subjectEv.comps) ? subjectEv.comps : [];
    const isReported = c => c && (c.state === 'num' || c.state === 'pass' || c.state === 'exempt' || c.failed || c.blocked);
    const externalReported = comps.filter(c => !c.internal && isReported(c));
    const internalReported = comps.filter(c => !!c.internal && isReported(c));
    const allCompsResolved = comps.length > 0 && comps.every(c => c.state === 'num' || c.state === 'pass' || c.state === 'exempt');
    const hasBlockedOrFailed = comps.some(c => c.blocked || c.failed) || !!(subjectEv && (subjectEv.blocked || subjectEv.failed));
    const isExempt = !!(subjectEv && subjectEv.exempt);

    const hasMajorBagrutOnly = isMajor && !comps.length && subjectEv && (subjectEv.bagrut != null || subjectEv.bagrutPass);
    const isMajorFull = isMajor && subjectEv && (subjectEv.complete || subjectEv.blocked || subjectEv.failed || subjectEv.exempt || (subjectEv.bagrut != null && (!subjectEv.missing || !subjectEv.missing.length)));

    const isFull = !!(subjectEv && (isExempt || hasBlockedOrFailed || allCompsResolved || isMajorFull));
    const curTip = formatCurrentTooltip(curInfo);

    // 1. בגרות מלאה (עוברת או נכשלת)
    if (isFull) {
      let score = null;
      let displayText = '—';
      if (subjectEv.final != null && Number.isFinite(Number(subjectEv.final))) {
        score = Number(subjectEv.final);
        displayText = String(Math.round(score));
      } else if (isMajor && subjectEv.grade != null && Number.isFinite(Number(subjectEv.grade)) && subjectEv.source === 'bagrut') {
        score = Number(subjectEv.grade);
        displayText = String(Math.round(score));
      } else if (isMajor && subjectEv.bagrut != null && Number.isFinite(Number(subjectEv.bagrut))) {
        score = Number(subjectEv.bagrut);
        displayText = String(Math.round(score));
      } else {
        const numComps = comps.filter(c => c.state === 'num' && Number.isFinite(Number(c.num)));
        const sumW = numComps.reduce((a, c) => a + (Number(c.weight) || 1), 0);
        if (numComps.length && sumW > 0) {
          score = numComps.reduce((a, c) => a + Number(c.num) * (Number(c.weight) || 1), 0) / sumW;
          displayText = String(Math.round(score));
        } else if (isExempt) {
          displayText = 'פטור';
        } else if (comps.some(c => c.blocked) || subjectEv.blocked) {
          displayText = 'חסם';
        } else if (comps.some(c => c.failed) || subjectEv.failed) {
          displayText = 'נכשל';
        } else if (subjectEv.allPass || subjectEv.bagrutPass || subjectEv.status === 'pass') {
          displayText = 'עבר';
        }
      }

      const fail = !!(hasBlockedOrFailed || (score != null && Math.round(score) < passGrade));
      const pass = !fail && (score != null || isExempt || displayText === 'עבר' || subjectEv.status === 'pass');
      const fromVault30 = comps.some(c => c.fromVault30);

      const tipParts = [];
      if (subjectEv.name) tipParts.push(`${subjectEv.name}${unitsLabel ? ` (${unitsLabel} יח"ל)` : ''}`);
      if (comps.length) tipParts.push(comps.map(formatCompSummary).join(' · '));
      else tipParts.push(`בגרות סופית: ${displayText}`);
      if (score != null) tipParts.push(`סופי: ${Math.round(score)}`);
      if (fromVault30) tipParts.push('כולל ציון 30% מהכספת');
      if (curTip) tipParts.push(curTip);

      return {
        tier: 'full',
        displayText,
        numericScore: score != null ? Math.round(score) : (fail ? -1 : pass ? 101 : null),
        pass,
        fail,
        fromVault30,
        partialTag: '',
        hasInternal30: false,
        internal30FromVault: false,
        unitsLabel,
        subLabel,
        duplicateWarning: false,
        tooltip: tipParts.join(' | ')
      };
    }

    // 2. בגרות חלקית עם רכיב חיצוני קיים (70% קודם לשוטף!) — מספר אחד בלבד, האחוז ב-tooltip
    if (externalReported.length > 0 || hasMajorBagrutOnly) {
      let score = null;
      let displayText = '—';
      let partialPct = '';
      const numExt = externalReported.filter(c => c.state === 'num' && Number.isFinite(Number(c.num)));
      if (numExt.length) {
        const wSum = numExt.reduce((a, c) => a + (Number(c.weight) || 1), 0);
        score = numExt.reduce((a, c) => a + Number(c.num) * (Number(c.weight) || 1), 0) / wSum;
        displayText = String(Math.round(score));
        const totalW = comps.reduce((a, c) => a + (Number(c.weight) || 0), 0);
        const repW = externalReported.reduce((a, c) => a + (Number(c.weight) || 0), 0);
        if (totalW > 0 && repW > 0) {
          const pct = Math.round((repW / totalW) * 100);
          if (pct > 0 && pct < 100) partialPct = `${pct}%`;
        }
      } else if (hasMajorBagrutOnly && subjectEv.bagrut != null) {
        score = Number(subjectEv.bagrut);
        displayText = String(Math.round(score));
      } else {
        displayText = 'עבר';
      }

      const fail = score != null && Math.round(score) < passGrade;
      const pass = !fail && (score != null || displayText === 'עבר');
      const missingComps = comps.filter(c => !isReported(c));
      const missingDesc = missingComps.length
        ? `חסר: ${missingComps.map(c => (c.internal ? `30% (${c.code || 'פנימי'})` : `${c.weight ? `${c.weight}% ` : ''}(${c.code || 'חיצוני'})`)).join(', ')}`
        : (subjectEv && Array.isArray(subjectEv.missing) && subjectEv.missing.length ? `חסר שאלון: ${subjectEv.missing.join(', ')}` : 'חסר רכיב נוסף');

      const tipParts = [];
      if (subjectEv && subjectEv.name) tipParts.push(`${subjectEv.name}${unitsLabel ? ` (${unitsLabel} יח"ל)` : ''}`);
      if (externalReported.length) tipParts.push(`בגרות חלקית${partialPct ? ` (${partialPct})` : ''}: ${externalReported.map(formatCompSummary).join(' · ')}`);
      else tipParts.push(`בגרות חלקית: ${displayText}`);
      tipParts.push(missingDesc);
      if (curTip) tipParts.push(curTip);

      return {
        tier: 'partial_external',
        displayText,
        numericScore: score != null ? Math.round(score) : null,
        pass,
        fail,
        fromVault30: false,
        partialTag: partialPct,
        hasInternal30: false,
        internal30FromVault: false,
        unitsLabel,
        subLabel,
        duplicateWarning: false,
        tooltip: tipParts.join(' | ')
      };
    }

    // 3. בגרות חלקית עם 30% פנימי בלבד (טרם דווח אף רכיב חיצוני) — השוטף קודם ל-30%!
    if (internalReported.length > 0) {
      const numInt = internalReported.filter(c => c.state === 'num' && Number.isFinite(Number(c.num)));
      let intScore = null;
      let intText = 'עבר';
      if (numInt.length) {
        const wSum = numInt.reduce((a, c) => a + (Number(c.weight) || 1), 0);
        intScore = numInt.reduce((a, c) => a + Number(c.num) * (Number(c.weight) || 1), 0) / wSum;
        intText = String(Math.round(intScore));
      }
      const fromVault30 = internalReported.some(c => c.fromVault30);
      const intWeight = internalReported.reduce((a, c) => a + (Number(c.weight) || 0), 0);
      const intPctLabel = intWeight > 0 && intWeight < 100 ? `${Math.round(intWeight)}%` : '30%';
      const intSource = fromVault30 ? 'כספת 30%' : 'משו"ב';
      const intTip = `פנימי ${intPctLabel}: ${intText} · ${intSource}`;

      if (curInfo && curInfo.avg != null) {
        const fail = curInfo.rounded < passGrade;
        const tipParts = [];
        if (subjectEv && subjectEv.name) tipParts.push(`${subjectEv.name}${unitsLabel ? ` (${unitsLabel} יח"ל)` : ''}`);
        tipParts.push(curTip);
        tipParts.push(intTip);
        tipParts.push('טרם דווח רכיב חיצוני');
        return {
          tier: 'internal_only_with_current',
          displayText: String(curInfo.rounded),
          numericScore: curInfo.rounded,
          pass: !fail,
          fail,
          fromVault30: false,
          partialTag: '',
          hasInternal30: true,
          internal30FromVault: fromVault30,
          unitsLabel,
          subLabel,
          duplicateWarning: !!curInfo.duplicate,
          tooltip: tipParts.join(' | ')
        };
      }

      const fail = intScore != null && Math.round(intScore) < passGrade;
      const tipParts = [];
      if (subjectEv && subjectEv.name) tipParts.push(`${subjectEv.name}${unitsLabel ? ` (${unitsLabel} יח"ל)` : ''}`);
      tipParts.push(intTip);
      tipParts.push('אין ציון שוטף וטרם דווח רכיב חיצוני');
      return {
        tier: 'internal_only_no_current',
        displayText: intText,
        numericScore: intScore != null ? Math.round(intScore) : null,
        pass: !fail,
        fail,
        fromVault30,
        partialTag: intPctLabel,
        hasInternal30: true,
        internal30FromVault: fromVault30,
        unitsLabel,
        subLabel,
        duplicateWarning: false,
        tooltip: tipParts.join(' | ')
      };
    }

    // 4. טרם נבחן כלל
    if (curInfo && curInfo.avg != null) {
      const fail = curInfo.rounded < passGrade;
      const tipParts = [];
      if (subjectEv && subjectEv.name) tipParts.push(`${subjectEv.name}${unitsLabel ? ` (${unitsLabel} יח"ל)` : ''}`);
      tipParts.push(curTip);
      return {
        tier: 'current_only',
        displayText: String(curInfo.rounded),
        numericScore: curInfo.rounded,
        pass: !fail,
        fail,
        fromVault30: false,
        partialTag: '',
        hasInternal30: false,
        internal30FromVault: false,
        unitsLabel,
        subLabel,
        duplicateWarning: !!curInfo.duplicate,
        tooltip: tipParts.join(' | ')
      };
    }

    return {
      tier: 'empty',
      displayText: '—',
      numericScore: null,
      pass: false,
      fail: false,
      fromVault30: false,
      partialTag: '',
      hasInternal30: false,
      internal30FromVault: false,
      unitsLabel,
      subLabel,
      duplicateWarning: false,
      tooltip: subLabel ? `${subLabel} — טרם דווחו ציונים` : 'טרם דווחו ציונים'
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

  /** גלולת "זכאות" קצרה מתוך ev */
  function resolveEligibilityCell(ev) {
    if (!ev) return { state: 'muted', text: '—', sortVal: 99, tooltip: '' };
    const tipParts = [ev.tierText || ''];
    if (ev.paceInfo && !ev.paceInfo.isSenior && !ev.manual && ev.paceText) tipParts[0] = ev.paceText;
    if (ev.diagnostic && ev.diagnostic !== tipParts[0]) tipParts.push(ev.diagnostic);
    if (ev.paceInfo && ev.paceInfo.isSenior && ev.totalUnits != null) tipParts.push(`יח"ל: ${ev.totalUnits}`);
    const tooltip = tipParts.filter(Boolean).join(' · ');

    if (ev.paceInfo && !ev.paceInfo.isSenior && !ev.manual) {
      if (ev.paceStatus === 'on_track') return { state: 'pass', text: 'זכאי', sortVal: 1, tooltip };
      if (ev.paceStatus === 'pace_warning') return { state: 'warn', text: 'בסיכון', sortVal: 2, tooltip };
      if (ev.paceStatus === 'pace_lag') return { state: 'fail', text: 'חסר', sortVal: 3, tooltip };
      if (ev.paceStatus === 'not_started') return { state: 'muted', text: 'טרם', sortVal: 4, tooltip };
      return { state: 'muted', text: '—', sortVal: 5, tooltip };
    }
    if (ev.tier === 1 || ev.tier === 2) return { state: 'pass', text: 'זכאי', sortVal: ev.tier, tooltip };
    if (ev.tier === 3) return { state: 'warn', text: 'בסיכון', sortVal: 3, tooltip };
    if (ev.tier === 4) return { state: 'fail', text: 'חסר', sortVal: 4, tooltip };
    if (ev.tier === 5) return { state: 'muted', text: '12 שנ"ל', sortVal: 5, tooltip };
    return { state: 'muted', text: '—', sortVal: 6, tooltip };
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

  /** בונה רשימת רכיבים משוערת למגמה מתוך הגדרות הכללים ותוצאות הבגרות (לזיהוי חיצוני מול 30% פנימי) */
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
      if (!b || b.kind === 'none') return { ...base, state: 'missing', failed: false, blocked: false };
      if (b.kind === 'num') return { ...base, state: 'num', num: b.num };
      if (b.kind === 'pass') return { ...base, state: b.exempt ? 'exempt' : 'pass' };
      if (b.kind === 'fail') return { ...base, state: 'missing', failed: true, blocked: !!b.block };
      return { ...base, state: 'missing', failed: false, blocked: false };
    });
    return built.some(c => c.state !== 'missing' || c.failed || c.blocked) ? built : [];
  }

  /**
   * בניית מודל מלא לטבלת הסדין המשולב עבור השכבה המסוננת.
   * מקבל deps אופציונלי לטסטים יחידניים ב-Node.
   */
  function buildModel(students, gradeKey, st = {}, deps = {}) {
    const engine = deps.BagrutEngine || (typeof BagrutEngine !== 'undefined' ? BagrutEngine : null);
    const storeObj = deps.Store || (typeof Store !== 'undefined' ? Store : null);
    const configObj = deps.Config || (typeof Config !== 'undefined' ? Config : null);
    const vaultObj = deps.Vault30 || (typeof Vault30 !== 'undefined' ? Vault30 : null);

    const rules = configObj && typeof configObj.rulesForGrade === 'function'
      ? configObj.rulesForGrade(gradeKey || 'יב')
      : (configObj && typeof configObj.rules === 'function' ? configObj.rules() : { coreSubjects: [], majors: [], passGrade: 55 });
    const passGrade = Number(rules.passGrade) || 55;
    const useVault30 = !!(vaultObj && typeof vaultObj.isActive === 'function' && vaultObj.isActive());

    const activeCore = (rules.coreSubjects || []).filter(s => s && s.enabled !== false);
    const coreCols = [
      ...CORE_ORDER.map(id => activeCore.find(s => s.id === id)).filter(Boolean),
      ...activeCore.filter(s => !CORE_ORDER.includes(s.id))
    ];
    const coreById = new Map(activeCore.map(s => [s.id, s]));
    const majorById = new Map((rules.majors || []).map(m => [m.id, m]));
    const groupsMap = storeObj && storeObj.groups ? storeObj.groups : null;

    const list = Array.isArray(students) ? students.slice() : [];
    const rowsByTz = new Map();
    let hasMajor2 = false;
    let hasInternals = false;
    let hasForeign = false;

    for (const t of list) {
      const ev = engine && typeof engine.evaluate === 'function'
        ? engine.evaluate(t.tz, { useCurrent: false, sim100: false, useVault30 })
        : null;
      const activeCurrent = storeObj && typeof storeObj.activeCurrentOf === 'function'
        ? storeObj.activeCurrentOf(t.tz) : [];

      const subjEvById = new Map(((ev && ev.subjects) || []).map(s => [s.id, s]));
      const coreCells = new Map();
      for (const def of coreCols) {
        const sEv = subjEvById.get(def.id) || { id: def.id, name: def.name, comps: [] };
        const curInfo = pickCurrentGrade(activeCurrent, def.keywords || [def.name], groupsMap);
        coreCells.set(def.id, resolveCellState(sEv, curInfo, { passGrade, isMajor: false }));
      }

      const rawMajors = ((ev && ev.major && Array.isArray(ev.major.cands)) ? ev.major.cands : [])
        .filter(c => c && !c.coreId);
      if (rawMajors.length >= 2) hasMajor2 = true;

      const buildMajorCell = cand => {
        if (!cand) return resolveCellState(null, null, { passGrade, isMajor: true });
        const mDef = majorById.get(cand.id) || null;
        const keywords = (mDef && Array.isArray(mDef.keywords) && mDef.keywords.length) ? mDef.keywords : [cand.name];
        const curInfo = pickCurrentGrade(activeCurrent, keywords, groupsMap);
        const enriched = { ...cand, comps: buildMajorComps(t.tz, cand, mDef, rules, storeObj) };
        return resolveCellState(enriched, curInfo, { passGrade, isMajor: true });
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
      ...coreCols.map(c => ({ key: `core:${c.id}`, subjectId: c.id, label: c.name, kind: 'core', width: 76 })),
      { key: 'major1', label: 'מגמה א\'', kind: 'major', width: 108 },
      ...(hasMajor2 ? [{ key: 'major2', label: 'מגמה ב\'', kind: 'major', width: 108 }] : []),
      ...(hasInternals ? [{ key: 'internals', label: 'פנימיים', kind: 'internals', width: 92 }] : []),
      ...(hasForeign ? [{ key: 'foreign', label: 'חריגים', kind: 'foreign', width: 68 }] : [])
    ];

    // Optional sorting by combined column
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

    return {
      columns,
      rowsByTz,
      visibleStudents: list,
      hasMajor2,
      hasInternals,
      hasForeign,
      passGrade,
      useVault30,
      totalWidth: columns.reduce((sum, c) => sum + c.width, 0)
    };
  }

  function renderSubjectCellHtml(cell, colKey) {
    const E = escHtml;
    const dupDot = cell.duplicateWarning
      ? '<span class="cs-dup-dot" aria-label="כפילות קבוצות במשו&quot;ב"></span>'
      : '';
    const subLineText = cell.subLabel || (cell.unitsLabel ? `${cell.unitsLabel} יח"ל` : '');
    const subLine = subLineText ? `<span class="cs-sub-name">${E(subLineText)}</span>` : '';

    let inner = '';
    if (cell.tier === 'full') {
      const toneCls = cell.fail ? 'cs-pill-fail' : cell.pass ? 'cs-pill-pass' : 'cs-pill-neutral';
      const vaultCls = cell.fromVault30 ? ' vault30-mark' : '';
      const vaultDot = cell.fromVault30 ? '<span class="cs-vault-dot" aria-hidden="true"></span>' : '';
      inner = `<span class="cs-pill ${toneCls}${vaultCls}">${E(cell.displayText)}${vaultDot}</span>${subLine}`;
    } else if (cell.tier === 'partial_external') {
      const toneCls = cell.fail ? 'cs-partial-fail' : 'cs-partial-ok';
      inner = `<span class="cs-partial ${toneCls}">${E(cell.displayText)}</span>${subLine}`;
    } else if (cell.tier === 'internal_only_with_current') {
      const curCls = cell.fail ? 'cs-curr-fail' : 'cs-curr-ok';
      const intDot = cell.internal30FromVault
        ? '<span class="cs-int-dot cs-int-dot-vault vault30-mark" aria-hidden="true"></span>'
        : '<span class="cs-int-dot cs-int-dot-mashov" aria-hidden="true"></span>';
      inner = `<span class="cs-curr ${curCls}">${E(cell.displayText)}${intDot}${dupDot}</span>${subLine}`;
    } else if (cell.tier === 'internal_only_no_current') {
      const vaultCls = cell.fromVault30 ? ' vault30-mark' : '';
      inner = `<span class="cs-partial cs-partial-int${vaultCls}">${E(cell.displayText)}</span>${subLine}`;
    } else if (cell.tier === 'current_only') {
      const curCls = cell.fail ? 'cs-curr-fail' : 'cs-curr-ok';
      inner = `<span class="cs-curr ${curCls}">${E(cell.displayText)}${dupDot}</span>${subLine}`;
    } else {
      inner = `<span class="cs-empty">—</span>${subLine}`;
    }

    return `<td class="tracking-grade cs-cell cs-tier-${E(cell.tier)}" data-cs-col="${E(colKey)}" title="${E(cell.tooltip)}"><div class="cs-cell-inner">${inner}</div></td>`;
  }

  function renderColGroup(model) {
    return (model.columns || []).map(c => `<col class="cs-col cs-col-${escHtml(c.kind)}" style="width:${c.width}px">`).join('');
  }

  function renderHeaderCells(model, st, sortState, sortButton) {
    return (model.columns || []).map(c => {
      const sk = `combined:${c.key}`;
      return `<th class="cs-th cs-th-${escHtml(c.kind)}" ${sortState(sk)}>${sortButton(sk, c.label)}</th>`;
    }).join('');
  }

  function renderRowCells(model, t) {
    const r = model.rowsByTz.get(t.tz);
    if (!r) return (model.columns || []).map(() => '<td class="tracking-grade cs-cell"><span class="cs-empty">—</span></td>').join('');
    const E = escHtml;
    return model.columns.map(c => {
      if (c.kind === 'core') {
        return renderSubjectCellHtml(r.coreCells.get(c.subjectId), c.key);
      }
      if (c.key === 'major1') return renderSubjectCellHtml(r.major1, 'major1');
      if (c.key === 'major2') return renderSubjectCellHtml(r.major2, 'major2');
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
      `<span class="cs-legend-item"><span class="cs-legend-swatch cs-legend-full" aria-hidden="true"></span>בגרות סגורה</span>` +
      `<span class="cs-legend-sep" aria-hidden="true">·</span>` +
      `<span class="cs-legend-item"><span class="cs-legend-swatch cs-legend-partial" aria-hidden="true"></span>בגרות חלקית</span>` +
      `<span class="cs-legend-sep" aria-hidden="true">·</span>` +
      `<span class="cs-legend-item"><span class="cs-legend-swatch cs-legend-curr" aria-hidden="true"></span>שוטף</span>` +
      `<span class="cs-legend-sep" aria-hidden="true">·</span>` +
      `<span class="cs-legend-item"><span class="cs-legend-swatch cs-legend-vault" aria-hidden="true"></span>כספת 30%</span>` +
      `</div>`;
  }

  const CombinedSheet = {
    CORE_ORDER,
    parseEventDate,
    pickCurrentGrade,
    resolveCellState,
    resolveInternalsCell,
    resolveEligibilityCell,
    resolveForeignCell,
    buildModel,
    renderColGroup,
    renderHeaderCells,
    renderRowCells,
    renderLegend
  };

  if (typeof global !== 'undefined') global.CombinedSheet = CombinedSheet;
  if (typeof module !== 'undefined' && module.exports) module.exports = CombinedSheet;
})(typeof window !== 'undefined' ? window : globalThis);
