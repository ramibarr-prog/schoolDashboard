/* =====================================================================
   combinedSheet.js – שכבת תצוגה בלבד (אפס חישובים מקומיים) עבור
   תת-טאב "סדין ציונים" ב"סדין שכבתי":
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
  const HEB_LETTERS = ["א'", "ב'", "ג'", "ד'", "ה'", "ו'", "ז'", "ח'"];
  const MANUAL_LIGHT_CYCLE = ['', 'green', 'orange', 'red'];
  const MANUAL_LIGHT_LABEL = { green: 'ירוק', orange: 'כתום', red: 'אדום' };
  const ZOOM_ICON_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>';
  const HIDE_COL_ICON_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line></svg>';

  function normQCode(code) {
    if (typeof Util !== 'undefined' && typeof Util.normQuestionnaireCode === 'function') {
      return Util.normQuestionnaireCode(code);
    }
    const s = String(code ?? '').trim();
    return /^\d+$/.test(s) ? s.replace(/^0+(?=\d)/, '') : s;
  }

  /** מקור אמת דינמי לשם שאלון מתכנית ההיבחנות במסך ההגדרות (Config.rules().questionnaires) */
  function getQuestionnaireName(code, rulesOpt) {
    const raw = String(code ?? '').trim();
    if (!raw) return '';
    const norm = normQCode(raw);
    const cat = (rulesOpt && rulesOpt.questionnaires && typeof rulesOpt.questionnaires === 'object')
      ? rulesOpt.questionnaires
      : (typeof Config !== 'undefined' && typeof Config.rules === 'function' ? (Config.rules()?.questionnaires || null) : null);
    if (!cat || typeof cat !== 'object') return '';
    const entry = cat[norm] || cat[raw] || null;
    return entry && entry.name ? String(entry.name).trim() : '';
  }

  /** קיצור שם שאלון לכותרת עמודה צרה: מסיר קידומת שם מקצוע חוזרת וסוגרי משקל בסוף */
  function shortQuestionnaireLabel(fullName, subjectName) {
    let text = String(fullName || '').trim();
    if (!text) return '';
    const sepMatch = text.match(/^(.+?)\s+[–—-]\s+(.+)$/);
    if (sepMatch) {
      const prefix = sepMatch[1].trim();
      const rest = sepMatch[2].trim();
      const subjParts = String(subjectName || '').split('/').map(p => normText(p)).filter(Boolean);
      const normPrefix = normText(prefix);
      if (rest && subjParts.some(sp => normPrefix.startsWith(sp))) {
        text = rest;
      }
    }
    text = text.replace(/\s*\(\s*\d{1,3}%\s*\)\s*$/, '').trim();
    return text;
  }

  function nextManualLight(current) {
    const idx = MANUAL_LIGHT_CYCLE.indexOf(String(current || ''));
    return MANUAL_LIGHT_CYCLE[(idx + 1) % MANUAL_LIGHT_CYCLE.length];
  }

  function setManualLight(lightsMap, tz, subjectKey, nextColor) {
    const out = {};
    if (lightsMap && typeof lightsMap === 'object' && !Array.isArray(lightsMap)) {
      Object.entries(lightsMap).forEach(([k, m]) => {
        if (m && typeof m === 'object' && !Array.isArray(m)) out[k] = { ...m };
      });
    }
    const cleanTz = String(tz || '').trim();
    const cleanSubj = String(subjectKey || '').trim();
    if (!cleanTz || !cleanSubj) return out;
    const valid = nextColor === 'green' || nextColor === 'orange' || nextColor === 'red' ? nextColor : '';
    if (valid) {
      if (!out[cleanTz]) out[cleanTz] = {};
      out[cleanTz][cleanSubj] = valid;
    } else if (out[cleanTz]) {
      delete out[cleanTz][cleanSubj];
      if (!Object.keys(out[cleanTz]).length) delete out[cleanTz];
    }
    return out;
  }

  function cycleManualLight(lightsMap, tz, subjectKey) {
    const cur = (lightsMap && lightsMap[tz] && lightsMap[tz][subjectKey]) || '';
    const color = nextManualLight(cur);
    return { color, lights: setManualLight(lightsMap, tz, subjectKey, color) };
  }

  function manualLightFor(model, tz, subjectKey) {
    const c = model && model.manualLights && model.manualLights[tz] && model.manualLights[tz][subjectKey];
    return c === 'green' || c === 'orange' || c === 'red' ? c : '';
  }

  function trackValueOfCell(cell, focusMeta) {
    if (!cell || !focusMeta) return '';
    if (focusMeta.kind === 'major') return String(cell.subLabel || cell.majorFullName || '').trim();
    if (focusMeta.variableUnits) return String(cell.unitsLabel || '').trim();
    return '';
  }

  /** מיון דטרמיניסטי של שאלוני התלמיד (לפי סמל שאלון עולה) עם שמירת אינדקס מקורי לטולטיפ */
  function orderedCompEntries(cell) {
    const details = (cell && cell.breakdown && Array.isArray(cell.breakdown.compDetails))
      ? cell.breakdown.compDetails : [];
    return details
      .map((cd, origIdx) => ({ cd, origIdx }))
      .sort((a, b) => String(a.cd.code || '').localeCompare(String(b.cd.code || ''), 'en', { numeric: true }));
  }

  function compSortValue(cd) {
    if (!cd) return null;
    if (cd.valStr === 'חסם') return -3;
    if (cd.valStr === 'נכשל') return -1;
    if (cd.numVal != null && Number.isFinite(cd.numVal)) return cd.numVal;
    if (cd.valStr === 'עבר' || cd.valStr === 'פטור') return 101;
    return null;
  }

  function buildFocusSubCols(focusMeta, bagCellsList, rules) {
    if (focusMeta.kind === 'core' && !focusMeta.variableUnits) {
      return [
        { subKey: 'int30', label: '30%', width: 58 },
        { subKey: 'submission', label: 'הגשה', width: 58 },
        { subKey: 'exam', label: 'בחינה', width: 58 },
        { subKey: 'extFinal', label: 'סופי שאלון', width: 74 },
        { subKey: 'final', label: 'סופי מקצוע', width: 78 }
      ];
    }
    const perRow = bagCellsList.map(orderedCompEntries);
    const maxCols = Math.max(1, perRow.reduce((n, arr) => Math.max(n, arr.length), 0));
    const cols = [];
    if (focusMeta.kind === 'major') {
      cols.push({ subKey: 'track', label: 'מגמה', width: 120, sortKey: 'focusTrack' });
    } else {
      cols.push({ subKey: 'track', label: 'יח"ל', width: 58, sortKey: 'focusTrack' });
    }
    let subjForShort = focusMeta.label || '';
    if (focusMeta.kind === 'major') {
      const majorNames = [...new Set(bagCellsList.map(c => String(c && (c.majorFullName || c.subLabel) || '').trim()).filter(Boolean))];
      if (majorNames.length === 1) subjForShort = majorNames[0];
    }
    for (let i = 0; i < maxCols; i++) {
      const slotItems = perRow.map(arr => arr[i]?.cd).filter(Boolean);
      const first = slotItems[0] || null;
      const unified = !!(first && slotItems.every(cd => cd.code === first.code && Number(cd.weight || 0) === Number(first.weight || 0)));
      const fullName = unified ? getQuestionnaireName(first.code, rules) : '';
      const sharedName = unified && fullName ? shortQuestionnaireLabel(fullName, subjForShort) : '';
      cols.push({
        subKey: `q${i}`,
        qIndex: i,
        unified,
        sharedCode: unified ? first.code : '',
        sharedWeight: unified ? (Number(first.weight) || 0) : 0,
        sharedName,
        sharedFullName: fullName,
        label: unified ? (sharedName || first.code) : (HEB_LETTERS[i] || String(i + 1)),
        width: unified ? (sharedName ? 96 : 78) : 88,
        sortKey: `focusQ:${i}`
      });
    }
    cols.push({ subKey: 'final', label: 'סופי מקצוע', width: 78, sortKey: `bag:${focusMeta.key}` });
    return cols;
  }
  const COL_WIDTH_BOUNDS = { min: 52, max: 260, nameMin: 110, nameMax: 300, nameDefault: 176 };
  const SPLIT_BOUNDS = { min: 140, max: 1200, minBag: 240 };
  const CUR_SCALE_BOUNDS = { min: 46, max: 180, minBag: 240 };

  /** סקיילינג פרופורציונלי של כל עמודות השוטף יחד בגבולות 46..180px לעמודה ולפחות 240px לבגרויות */
  function scaleCurrentWidths(curCols, startWidths, targetTotal, maxTotal) {
    const cols = Array.isArray(curCols) ? curCols : [];
    if (!cols.length) return { widths: {}, total: 0 };
    const minW = CUR_SCALE_BOUNDS.min;
    const maxW = CUR_SCALE_BOUNDS.max;
    const base = cols.map(c => {
      const raw = startWidths && startWidths[c.key] != null ? Number(startWidths[c.key]) : Number(c.width);
      return Number.isFinite(raw) && raw > 0 ? raw : 76;
    });
    const baseSum = base.reduce((a, b) => a + b, 0) || cols.length * 76;
    const hardMin = cols.length * minW;
    const capByMaxTotal = Number.isFinite(maxTotal) && maxTotal > 0 ? Math.max(hardMin, Math.floor(maxTotal)) : cols.length * maxW;
    const hardMax = Math.min(cols.length * maxW, capByMaxTotal);
    const desired = Math.max(hardMin, Math.min(hardMax, Number(targetTotal) || baseSum));
    const ratio = baseSum > 0 ? desired / baseSum : 1;

    const scaled = desired <= hardMin
      ? cols.map(() => minW)
      : (desired >= cols.length * maxW ? cols.map(() => maxW) : base.map(w => Math.round(Math.max(minW, Math.min(maxW, w * ratio)))));
    let diff = Math.round(desired) - scaled.reduce((a, b) => a + b, 0);
    let guard = Math.abs(diff) + cols.length * 2;
    while (diff !== 0 && guard-- > 0) {
      const step = diff > 0 ? 1 : -1;
      let changed = false;
      for (let i = 0; i < scaled.length && diff !== 0; i++) {
        const next = scaled[i] + step;
        if (next >= minW && next <= maxW) {
          scaled[i] = next;
          diff -= step;
          changed = true;
        }
      }
      if (!changed) break;
    }

    const widths = {};
    let total = 0;
    cols.forEach((c, i) => {
      widths[c.key] = scaled[i];
      total += scaled[i];
    });
    return { widths, total };
  }

  function normalizeColWidths(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const [k, v] of Object.entries(raw)) {
      const key = typeof k === 'string' ? k.trim() : '';
      const num = Number(v);
      if (!key || !Number.isFinite(num)) continue;
      const minW = key === '__name' ? COL_WIDTH_BOUNDS.nameMin : COL_WIDTH_BOUNDS.min;
      const maxW = key === '__name' ? COL_WIDTH_BOUNDS.nameMax : COL_WIDTH_BOUNDS.max;
      out[key] = Math.round(Math.min(maxW, Math.max(minW, num)));
    }
    return out;
  }

  function normalizeSplitPx(raw) {
    if (raw == null || raw === '') return null;
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return null;
    return Math.round(Math.min(SPLIT_BOUNDS.max, Math.max(SPLIT_BOUNDS.min, n)));
  }

  function widthFor(colKey, defaultWidth, colWidths) {
    return colWidths && colWidths[colKey] != null ? colWidths[colKey] : defaultWidth;
  }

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
        return `<li class="cs-tip-row"><span class="cs-tip-ev"><span class="cs-tip-ev-name">${E(ex.eventName)}</span>${dt}</span><span class="cs-tip-val ${valCls}">${E(ex.text)}</span></li>`;
      }).join('')}</ul>`
      : '<div class="cs-tip-empty">טרם הוזנו מבחנים בקבוצה</div>';
    const dupHtml = tip.otherGroups && tip.otherGroups.length
      ? `<div class="cs-tip-dup">קבוצות נוספות: ${E(tip.otherGroups.join(' · '))}</div>`
      : '';
    return `<div class="cs-tip-head">${E(title)}</div>${rowsHtml}${dupHtml}`;
  }

  function renderBagCompValSpan(cd) {
    if (cd.valStr === 'חסם' || cd.valStr === 'נכשל') return `<span class="cs-tip-val cs-tip-zero">${E(cd.valStr)}</span>`;
    if (cd.valStr === '—') return `<span class="cs-tip-val cs-tip-miss">—</span>`;
    return `<span class="cs-tip-val cs-tip-num">${E(cd.valStr)}</span>`;
  }

  function renderBagCompRowHtml(cd, rulesOpt) {
    const codeSpan = `<span class="cs-tip-code" dir="ltr">${E(cd.code || 'שאלון')}</span>`;
    const wtSpan = cd.weight ? `<span class="cs-tip-wt">${E(cd.weight)}%</span>` : '';
    const badges = [];
    if (cd.fromVault30) badges.push('<span class="cs-tip-tag">כספת 30%</span>');
    else if (cd.simulated) badges.push('<span class="cs-tip-tag">100 סימולציה</span>');
    else if (cd.internal) badges.push('<span class="cs-tip-tag">רכיב פנימי</span>');
    const qName = getQuestionnaireName(cd.code, rulesOpt) || cd.name || '';
    const qNameLine = qName ? `<div class="cs-tip-qname">${E(qName)}</div>` : '';
    const subParts = [];
    if (cd.submission && cd.submission !== '—') subParts.push(`הגשה ${cd.submission}`);
    if (cd.exam && cd.exam !== '—') subParts.push(`בחינה ${cd.exam}`);
    const subLine = subParts.length ? `<div class="cs-tip-sub">${E(subParts.join(' · '))}</div>` : '';
    return `<li class="cs-tip-row cs-tip-row-bag"><div class="cs-tip-ev-wrap"><div class="cs-tip-ev">${codeSpan}${wtSpan}${badges.join('')}</div>${qNameLine}${subLine}</div>${renderBagCompValSpan(cd)}</li>`;
  }

  /** טולטיפ כהה ומעוצב לעמודת בגרות (עובדות ישירות מהמנוע בלבד) */
  function renderBagrutTooltipHtml(cell, subjectLabel, rulesOpt, manualLight) {
    if (!cell) return '';
    const headParts = [];
    if (subjectLabel) headParts.push(subjectLabel);
    if (cell.majorFullName && (!subjectLabel || normText(cell.majorFullName) !== normText(subjectLabel))) {
      headParts.push(cell.majorFullName);
    } else if (cell.unitsLabel) {
      headParts.push(`${cell.unitsLabel} יח"ל`);
    }
    const header = headParts.join(' · ') || cell.subLabel || 'בגרות';
    const defaultTag = cell.unitsIsDefault ? ' <span class="cs-tip-tag">ברירת מחדל</span>' : '';
    const comps = (cell.breakdown && Array.isArray(cell.breakdown.compDetails)) ? cell.breakdown.compDetails : [];
    const rowsHtml = comps.length
      ? `<ul class="cs-tip-list">${comps.map(cd => renderBagCompRowHtml(cd, rulesOpt)).join('')}</ul>`
      : '<div class="cs-tip-empty">טרם דווחו ציוני בגרות</div>';
    const manualHtml = cell.tier === 'empty' && manualLight && MANUAL_LIGHT_LABEL[manualLight]
      ? `<div class="cs-tip-dup">סימון ידני: ${E(MANUAL_LIGHT_LABEL[manualLight])} · לחיצה להחלפה</div>`
      : '';
    return `<div class="cs-tip-head">${E(header)}${defaultTag}</div>${rowsHtml}${manualHtml}`;
  }

  function renderSingleCompTooltipHtml(cd, subjectLabel, rulesOpt) {
    if (!cd) return '';
    const head = [subjectLabel || '', cd.code ? `שאלון ${cd.code}` : ''].filter(Boolean).join(' · ') || 'שאלון';
    return `<div class="cs-tip-head">${E(head)}</div><ul class="cs-tip-list">${renderBagCompRowHtml(cd, rulesOpt)}</ul>`;
  }

  function renderInternalsTooltipHtml(it) {
    if (!it) return '';
    const items = Array.isArray(it.items) ? it.items : [];
    if (!items.length) {
      return `<div class="cs-tip-head">פנימיים</div><div class="cs-tip-empty">אין רכיבים פנימיים נדרשים לשכבה</div>`;
    }
    const rows = items.map(x => {
      const cls = x.kind === 'fail' || x.kind === 'missing' ? 'cs-tip-miss' : x.kind === 'done' ? 'cs-tip-num' : 'cs-tip-muted';
      return `<li class="cs-tip-row"><span class="cs-tip-ev">${E(x.name)}</span><span class="cs-tip-val ${cls}">${E(x.status)}</span></li>`;
    }).join('');
    return `<div class="cs-tip-head">פנימיים</div><ul class="cs-tip-list">${rows}</ul>`;
  }

  function renderForeignTooltipHtml(f) {
    if (!f || !Array.isArray(f.items) || !f.items.length) return '';
    const rows = f.items.map(x => {
      const lbl = x.subject ? `${x.subject}` : 'קוד לא משויך';
      const valCls = x.grade != null ? 'cs-tip-num' : 'cs-tip-miss';
      const valText = x.grade != null ? String(Math.round(x.grade)) : '—';
      return `<li class="cs-tip-row"><span class="cs-tip-ev"><span class="cs-tip-code" dir="ltr">${E(x.code)}</span><span>${E(lbl)}</span></span><span class="cs-tip-val ${valCls}">${E(valText)}</span></li>`;
    }).join('');
    return `<div class="cs-tip-head">חריגים</div><ul class="cs-tip-list">${rows}</ul><div class="cs-tip-dup">ניתן לשייך ב'הגדרות' כדי להעביר לעמודת הליבה</div>`;
  }

  function getTooltipHtml(model, tz, kind, key, subKey) {
    if (!model || !model.rowsByTz) return '';
    const r = model.rowsByTz.get(tz);
    if (!r) return '';
    if (kind === 'current') {
      return renderCurrentTooltipHtml(getCurrentCellForTooltip(model, tz, key));
    }
    if (kind === 'bagrut') {
      const col = model.columns.find(c => c.subjectKey === key) || model.bagColumns?.find(c => c.subjectKey === key) || null;
      return renderBagrutTooltipHtml(r.bagCells.get(key), col ? col.label : (model.focusMeta?.label || ''), model.rules, manualLightFor(model, tz, key));
    }
    if (kind === 'comp') {
      const cell = r.bagCells.get(key);
      const cd = cell && cell.breakdown && cell.breakdown.compDetails && cell.breakdown.compDetails[Number(subKey)];
      return renderSingleCompTooltipHtml(cd, model.focusMeta?.label || '', model.rules);
    }
    if (kind === 'internals') return renderInternalsTooltipHtml(r.internals);
    if (kind === 'foreign') return renderForeignTooltipHtml(r.foreign);
    if (kind === 'sub') {
      const cell = r.bagCells.get(key);
      if (!cell) return '';
      const bd = cell.breakdown || {};
      const subjectLabel = model.focusMeta?.label || '';
      if (subKey === 'final') return renderBagrutTooltipHtml(cell, subjectLabel, model.rules, manualLightFor(model, tz, key));
      if (subKey === 'majorName') {
        const name = cell.majorFullName || cell.subLabel || '';
        return name ? `<div class="cs-tip-head">${E(subjectLabel || 'מגמה')}</div><div class="cs-tip-empty">${E(name)}</div>` : '';
      }
      if (subKey === 'int30') {
        const tag = bd.int30FromVault ? '<span class="cs-tip-tag">כספת 30%</span>' : bd.int30Simulated ? '<span class="cs-tip-tag">100 סימולציה</span>' : '';
        const valCls = bd.int30Display === '—' ? 'cs-tip-miss' : 'cs-tip-num';
        return `<div class="cs-tip-head">${E(`${subjectLabel} · 30%`)}</div><ul class="cs-tip-list"><li class="cs-tip-row"><span class="cs-tip-ev"><span>רכיב פנימי</span>${tag}</span><span class="cs-tip-val ${valCls}">${E(bd.int30Display)}</span></li></ul>`;
      }
      if (subKey === 'submission') {
        const valCls = bd.submission === '—' ? 'cs-tip-miss' : 'cs-tip-num';
        return `<div class="cs-tip-head">${E(`${subjectLabel} · הגשה`)}</div><ul class="cs-tip-list"><li class="cs-tip-row"><span class="cs-tip-ev">ציון הגשה</span><span class="cs-tip-val ${valCls}">${E(bd.submission)}</span></li></ul>`;
      }
      if (subKey === 'exam') {
        const valCls = bd.exam === '—' ? 'cs-tip-miss' : 'cs-tip-num';
        return `<div class="cs-tip-head">${E(`${subjectLabel} · בחינה`)}</div><ul class="cs-tip-list"><li class="cs-tip-row"><span class="cs-tip-ev">ציון בחינה</span><span class="cs-tip-val ${valCls}">${E(bd.exam)}</span></li></ul>`;
      }
      if (subKey === 'extFinal') {
        const cd = (bd.compDetails || []).find(c => !c.internal) || null;
        return cd ? renderSingleCompTooltipHtml(cd, subjectLabel, model.rules) : '';
      }
    }
    return '';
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
    const levelSource = opts.levelSource || (ev && (ev.levelSource || ev.unitsSource)) || '';
    const unitsIsDefault = !!(unitsLabel && levelSource === 'default');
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
      const qName = getQuestionnaireName(code, opts.rules);
      const tipParts = [`שאלון ${code}`];
      if (qName) tipParts.push(qName);
      if (weight) tipParts.push(`משקל ${weight}%`);
      if (c.internal) tipParts.push(c.fromVault30 ? 'כספת 30%' : (c.simulated ? 'הדמיית 100' : 'רכיב פנימי'));
      if (subStr) tipParts.push(`הגשה: ${subStr}`);
      if (exStr) tipParts.push(`בחינה: ${exStr}`);
      tipParts.push(`סופי: ${valStr}`);
      return {
        code,
        name: qName,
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
      unitsIsDefault,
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
    const items = list.filter(Boolean).map(it => {
      const kind = it.exempt ? 'exempt' : it.ignored ? 'ignored' : it.explicitFail ? 'fail' : it.done ? 'done' : it.required ? 'missing' : 'pending';
      const status = it.exempt ? 'פטור' : it.ignored ? 'הוחרג' : it.explicitFail ? 'נכשל' : it.done ? '✓ הושלם' : it.required ? 'חסר' : 'בתהליך';
      return { name: it.name, kind, status };
    });
    const tipLines = items.map(x => `${x.name}: ${x.status}`);

    if (!active.length) {
      return {
        state: 'none', text: '—', missingCount: 0, sortVal: 0, items,
        tooltip: tipLines.length ? tipLines.join(' · ') : 'אין רכיבים פנימיים נדרשים לשכבה'
      };
    }
    const checkPool = required.length ? required : active;
    const missing = checkPool.filter(it => !it.done || it.explicitFail);
    if (!missing.length) {
      return { state: 'ok', text: '✓', missingCount: 0, sortVal: 100, items, tooltip: tipLines.join(' · ') };
    }
    const text = missing.length === 1 ? `חסר: ${shortInternalName(missing[0].name)}` : `חסרים ${missing.length}`;
    return { state: 'missing', text, missingCount: missing.length, sortVal: -missing.length, items, tooltip: tipLines.join(' · ') };
  }

  /** תא "חריגים" מתוך ev.manualReview.foreignCodes */
  function resolveForeignCell(ev) {
    const codes = ev && ev.manualReview && Array.isArray(ev.manualReview.foreignCodes)
      ? ev.manualReview.foreignCodes : [];
    if (!codes.length) return { count: 0, text: '', sortVal: 0, items: [], tooltip: '' };
    const items = codes.map(f => ({ code: f.code, grade: f.grade, subject: f.subject || '' }));
    const list = codes.map(f => `${f.code}${f.grade != null ? `: ${Math.round(f.grade)}` : ''}${f.subject ? ` (${f.subject})` : ''}`).join(' · ');
    return {
      count: codes.length, text: String(codes.length), sortVal: codes.length, items,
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

  /* remove old buildFocusSubCols placeholder */

  /** בניית מודל מלא לטבלת הסדין המשולב עבור השכבה המסוננת */
  function buildModel(students, gradeKey, st = {}, deps = {}) {
    const engine = deps.BagrutEngine || (typeof BagrutEngine !== 'undefined' ? BagrutEngine : null);
    const factsObj = deps.BagrutFacts || (typeof BagrutFacts !== 'undefined' ? BagrutFacts : null);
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
        let levelSource = (sEv && (sEv.levelSource || sEv.unitsSource)) || '';
        if (!levelSource && def.variableUnits && def.levels && factsObj && typeof factsObj.levelChoice === 'function') {
          try { levelSource = factsObj.levelChoice(t.tz, def)?.source || ''; } catch (_) { levelSource = ''; }
        }
        bagCells.set(`core:${def.id}`, resolveBagrutCell(sEv, { passGrade, isMajor: false, attempts, rules, levelSource }));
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
        return resolveBagrutCell({ ...cand, comps }, { passGrade, isMajor: true, attempts, rules });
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

    const colWidths = normalizeColWidths(st.combinedColWidths);
    const hasCustomWidths = Object.keys(colWidths).length > 0;
    const splitPx = normalizeSplitPx(st.combinedSplitPx);
    const hasCustomSplit = splitPx != null;
    const nameWidth = widthFor('__name', COL_WIDTH_BOUNDS.nameDefault, colWidths);

    const allCols = new Map();
    curNames.forEach(name => {
      const key = `cur:${name}`;
      allCols.set(key, {
        key, group: 'cur', kind: 'current', name, label: name, focusKey: focusKeyForCurrent(name),
        defaultWidth: 76, width: widthFor(key, 76, colWidths)
      });
    });
    coreCols.forEach(c => {
      const key = `bag:core:${c.id}`;
      allCols.set(key, {
        key, group: 'bag', kind: 'core', subjectKey: `core:${c.id}`, label: c.name, focusKey: `core:${c.id}`,
        defaultWidth: 84, width: widthFor(key, 84, colWidths)
      });
    });
    allCols.set('bag:major1', {
      key: 'bag:major1', group: 'bag', kind: 'major', subjectKey: 'major1', label: 'מגמה א\'', focusKey: 'major1',
      defaultWidth: 104, width: widthFor('bag:major1', 104, colWidths)
    });
    if (hasMajor2) {
      allCols.set('bag:major2', {
        key: 'bag:major2', group: 'bag', kind: 'major', subjectKey: 'major2', label: 'מגמה ב\'', focusKey: 'major2',
        defaultWidth: 104, width: widthFor('bag:major2', 104, colWidths)
      });
    }
    if (hasInternals) {
      allCols.set('bag:internals', {
        key: 'bag:internals', group: 'bag', kind: 'internals', label: 'פנימיים', focusKey: '',
        defaultWidth: 88, width: widthFor('bag:internals', 88, colWidths)
      });
    }
    if (hasForeign) {
      allCols.set('bag:foreign', {
        key: 'bag:foreign', group: 'bag', kind: 'foreign', label: 'חריגים', focusKey: '',
        defaultWidth: 78, width: widthFor('bag:foreign', 78, colWidths)
      });
    }

    const defaultCurOrder = [...allCols.keys()].filter(k => k.startsWith('cur:'));
    const defaultBagOrder = [...allCols.keys()].filter(k => k.startsWith('bag:'));
    const defaultOrder = [...defaultCurOrder, ...defaultBagOrder];
    const savedOrder = Array.isArray(st.combinedOrder) ? st.combinedOrder : [];
    const curOrderKeys = applyOrder(defaultCurOrder, savedOrder.filter(k => k.startsWith('cur:')));
    const bagOrderKeys = applyOrder(defaultBagOrder, savedOrder.filter(k => k.startsWith('bag:')));
    const orderKeys = [...curOrderKeys, ...bagOrderKeys];
    const hiddenCurrentRaw = Array.isArray(st.combinedHiddenCurrent) ? st.combinedHiddenCurrent : [];
    const hiddenCurrentSet = new Set(hiddenCurrentRaw.filter(k => typeof k === 'string' && k.startsWith('cur:') && allCols.has(k)));
    const hiddenCurColumns = curOrderKeys.filter(k => hiddenCurrentSet.has(k)).map(k => allCols.get(k));
    const hiddenCurKeys = hiddenCurColumns.map(c => c.key);
    const orderChanged = orderKeys.some((k, i) => k !== defaultOrder[i]);
    const layoutChanged = orderChanged || hasCustomWidths || hasCustomSplit || hiddenCurColumns.length > 0;

    const curColumns = curOrderKeys.filter(k => !hiddenCurrentSet.has(k)).map(k => allCols.get(k));
    const bagColumns = bagOrderKeys.map(k => allCols.get(k));
    const curTotalWidth = curColumns.reduce((sum, c) => sum + c.width, 0);
    const bagTotalWidth = bagColumns.reduce((sum, c) => sum + c.width, 0);

    let columns;
    let focusSubCols = [];
    let focusCurCol = null;
    let focusBagCol = null;
    let focusTrackOptions = [];
    let focusTrack = '';
    const isMultiTrackFocus = !!(focusMeta && (focusMeta.kind === 'major' || focusMeta.variableUnits));
    let displayList = list;
    if (focusMeta) {
      if (isMultiTrackFocus) {
        const seenTracks = new Set();
        list.forEach(t => {
          const tv = trackValueOfCell(rowsByTz.get(t.tz)?.bagCells.get(focusKey), focusMeta);
          if (tv) seenTracks.add(tv);
        });
        focusTrackOptions = [...seenTracks]
          .sort((a, b) => focusMeta.kind === 'major' ? a.localeCompare(b, 'he') : (Number(a) - Number(b)))
          .map(v => ({ value: v, label: focusMeta.kind === 'major' ? v : `${v} יח"ל` }));
        const reqTrack = typeof st.combinedFocusTrack === 'string' ? st.combinedFocusTrack : '';
        focusTrack = focusTrackOptions.some(o => o.value === reqTrack) ? reqTrack : '';
        if (focusTrack) {
          displayList = list.filter(t => trackValueOfCell(rowsByTz.get(t.tz)?.bagCells.get(focusKey), focusMeta) === focusTrack);
        }
      }
      const cellsList = displayList.map(t => rowsByTz.get(t.tz).bagCells.get(focusKey)).filter(Boolean);
      focusSubCols = buildFocusSubCols(focusMeta, cellsList, rules).map(sc => {
        const wKey = `focus:${focusKey}:${sc.subKey}`;
        return { ...sc, widthKey: wKey, defaultWidth: sc.width, width: widthFor(wKey, sc.width, colWidths) };
      });
      focusCurCol = {
        key: CUR_FOCUS_KEY, group: 'cur', kind: 'current', name: '__focus', label: 'שוטף', focusKey: '',
        defaultWidth: 92, width: widthFor(CUR_FOCUS_KEY, 92, colWidths), runEnd: true
      };
      focusBagCol = { key: `bag:${focusKey}`, group: 'bag', kind: focusMeta.kind, subjectKey: focusKey, label: focusMeta.label, focusKey, width: focusSubCols.reduce((s, c) => s + c.width, 0) };
      columns = [focusCurCol, focusBagCol];
    } else {
      columns = [...curColumns, ...bagColumns];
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
        if (colKey === 'focusTrack' && focusMeta) {
          const tv = trackValueOfCell(r.bagCells.get(focusKey), focusMeta);
          if (!tv) return null;
          return focusMeta.kind === 'major' ? tv : Number(tv);
        }
        if (colKey.startsWith('focusQ:') && focusMeta) {
          const idx = Number(colKey.slice(7));
          const entry = orderedCompEntries(r.bagCells.get(focusKey))[idx];
          return entry ? compSortValue(entry.cd) : null;
        }
        if (colKey === 'bag:internals') return r.internals.sortVal;
        if (colKey === 'bag:foreign') return r.foreign.sortVal || null;
        if (colKey.startsWith('bag:')) return r.bagCells.get(colKey.slice(4))?.numericScore ?? null;
        return null;
      };
      displayList.sort((a, b) => {
        const av = getVal(a.tz), bv = getVal(b.tz);
        if (av == null || bv == null) return av == null ? (bv == null ? 0 : 1) : -1;
        if (typeof av === 'string' && typeof bv === 'string') return sign * av.localeCompare(bv, 'he');
        return sign * (av - bv);
      });
    }

    const downSet = new Set(Array.isArray(st.combinedManualDown) ? st.combinedManualDown : []);
    const upSet = new Set(Array.isArray(st.combinedManualUp) ? st.combinedManualUp : []);
    const rowInfo = new Map();
    const mainStudents = [];
    const demotedStudents = [];
    displayList.forEach(t => {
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

    const manualLights = (st && st.combinedSubjectLights && typeof st.combinedSubjectLights === 'object' && !Array.isArray(st.combinedSubjectLights))
      ? st.combinedSubjectLights : {};

    return {
      columns, curColumns, bagColumns, hiddenCurColumns, hiddenCurKeys, runs, focusKey, focusMeta, focusOptions, focusSubCols, focusCurCol, focusBagCol,
      hasFocus: !!focusMeta, isMultiTrackFocus, focusTrackOptions, focusTrack,
      headerRowCount: focusMeta ? 3 : 2,
      defaultOrder, defaultCurOrder, defaultBagOrder, curOrderKeys, bagOrderKeys, orderKeys,
      orderChanged, colWidths, hasCustomWidths, splitPx, hasCustomSplit, layoutChanged,
      nameWidth, curTotalWidth, bagTotalWidth,
      totalColCount,
      rowsByTz, rowInfo, mainStudents, demotedStudents,
      demotedOpen: st.combinedDemotedOpen !== false,
      curCollapsed: !!(st && st.combinedCurCollapsed),
      visibleStudents: [...mainStudents, ...demotedStudents],
      hasMajor2, hasInternals, hasForeign, passGrade, useVault30, sim100, totalWidth,
      rules, manualLights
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
      ? ` data-cs-cur-tip="1" data-cs-tip-kind="current" data-cs-tip-tz="${E(tz)}" data-cs-tip-key="${E(col.key)}" data-cs-tip-col="${E(col.key)}"`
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

  function renderBagrutCell(cell, col, tz, manualLight) {
    const edge = col.runEnd ? ' cs-run-end' : '';
    const subLineText = cell.subLabel || (cell.unitsLabel ? `${cell.unitsLabel} יח"ל` : '');
    const subLine = subLineText ? `<span class="cs-sub-name">${E(subLineText)}</span>` : '';
    const tl = cell.tier === 'bagrut' && cell.trafficTier ? ` cs-src-bagrut cs-tl-${cell.trafficTier}` : '';
    const eligible = cell.tier === 'empty' && !!col.subjectKey;
    const ml = eligible && manualLight ? manualLight : '';
    const mlCls = eligible ? ` cs-manual-eligible${ml ? ` cs-manual-light cs-ml-${ml}` : ''}` : '';
    const mlAttrs = eligible ? ` data-cs-manual-light="${E(col.subjectKey)}" data-cs-manual-tz="${E(tz)}"${ml ? ` data-cs-light-val="${E(ml)}"` : ''}` : '';
    const vault = cell.fromVault30 ? ' <span class="vault30-mark"></span>' : '';
    const val = cell.tier === 'empty'
      ? '<span class="cs-empty">—</span>'
      : `<span class="cs-score cs-score-bagrut${cell.blocked ? ' cs-blocked' : ''}">${E(cell.displayText)}</span>${vault}`;
    const tipAttrs = ` data-cs-tip-kind="bagrut" data-cs-tip-tz="${E(tz)}" data-cs-tip-key="${E(col.subjectKey)}"`;
    return `<td class="tracking-grade cs-cell cs-g-bag cs-tier-${E(cell.tier)}${tl}${mlCls}${edge}" data-cs-col="${E(col.key)}"${tipAttrs}${mlAttrs}><div class="cs-cell-inner"><span class="cs-val-box">${val}</span>${subLine}</div></td>`;
  }

  /** תגית שאלון מבודדת כיווניות RTL: סמל (משקל%) ← ציון */
  function renderQuestTag(cd, idx, tz, subjectKey) {
    const wt = cd.weight ? `<span class="cs-q-wt">(${E(cd.weight)}%)</span>` : '';
    const cls = `cs-q-tag${cd.fail ? ' cs-q-fail' : ''}${cd.fromVault30 ? ' vault30-mark' : ''}`;
    const tipAttrs = ` data-cs-tip-kind="comp" data-cs-tip-tz="${E(tz)}" data-cs-tip-key="${E(subjectKey)}" data-cs-tip-sub="${E(idx)}"`;
    return `<span class="${cls}" dir="rtl"${tipAttrs}>` +
      `<span class="cs-q-code" dir="ltr">${E(cd.code)}</span>` +
      `${wt}` +
      `<span class="cs-q-arrow" aria-hidden="true">←</span>` +
      `<b class="cs-q-val">${E(cd.valStr)}</b>` +
      `</span>`;
  }

  function renderFocusBagCells(cell, col, subCols, tz, focusMeta, manualLight) {
    const bd = cell.breakdown;
    const sKey = col.subjectKey || '';
    const ordered = orderedCompEntries(cell);
    return subCols.map((sc, idx) => {
      const edge = `${idx === 0 ? ' cs-exp-start' : ''}${idx === subCols.length - 1 ? ' cs-exp-end' : ''}`;
      const base = `tracking-grade cs-cell cs-g-bag cs-exp-cell${edge}`;
      const attr = `data-cs-sub="${E(col.key)}:${E(sc.subKey)}"`;
      const tipAttrs = ` data-cs-tip-kind="sub" data-cs-tip-tz="${E(tz)}" data-cs-tip-key="${E(sKey)}" data-cs-tip-sub="${E(sc.subKey)}"`;
      if (sc.subKey === 'track') {
        const tv = trackValueOfCell(cell, focusMeta);
        if (focusMeta && focusMeta.kind === 'major') {
          return `<td class="${base} cs-major-name-cell" ${attr}${cell.majorFullName ? ` data-cs-tip-kind="sub" data-cs-tip-tz="${E(tz)}" data-cs-tip-key="${E(sKey)}" data-cs-tip-sub="majorName"` : ''}>${tv ? `<span class="cs-major-name">${E(tv)}</span>` : '<span class="cs-empty">—</span>'}</td>`;
        }
        return `<td class="${base} cs-track-units-cell" ${attr}>${tv ? `<span class="cs-units-pill">${E(tv)}</span>` : '<span class="cs-empty">—</span>'}</td>`;
      }
      if (sc.qIndex != null) {
        const entry = ordered[sc.qIndex] || null;
        if (!entry) {
          return `<td class="${base} cs-q-empty-cell" ${attr}><span class="cs-empty">—</span></td>`;
        }
        const { cd, origIdx } = entry;
        const compTip = ` data-cs-tip-kind="comp" data-cs-tip-tz="${E(tz)}" data-cs-tip-key="${E(sKey)}" data-cs-tip-sub="${E(origIdx)}"`;
        const isBlocked = cd.valStr === 'חסם';
        const hasScore = cd.numVal != null && Number.isFinite(cd.numVal);
        const tlTier = isBlocked || cd.valStr === 'נכשל' ? 'low' : (hasScore ? trafficTierForScore(cd.numVal, 55) : '');
        const tlCls = tlTier ? ` cs-q-tl-${tlTier}` : '';
        const vaultCls = cd.fromVault30 ? ' vault30-mark' : '';
        const scoreCls = `cs-score cs-q-score${isBlocked ? ' cs-blocked' : ''}${cd.valStr === '—' ? ' cs-empty' : ''}${vaultCls}`;
        const metaLine = sc.unified ? '' : `<span class="cs-q-meta" dir="ltr">${E(cd.code)}${cd.weight ? ` · ${E(cd.weight)}%` : ''}</span>`;
        return `<td class="${base} cs-q-col-cell${tlCls}" ${attr}${compTip}><div class="cs-cell-inner"><span class="${scoreCls}">${E(cd.valStr)}</span>${metaLine}</div></td>`;
      }
      if (sc.subKey === 'int30') {
        const cls = bd.int30FromVault ? 'cs-sub-val vault30-mark' : bd.int30Simulated ? 'cs-sub-val cs-sim-val' : 'cs-sub-val';
        return `<td class="${base}" ${attr}${tipAttrs}><span class="${cls}">${E(bd.int30Display)}</span></td>`;
      }
      if (sc.subKey === 'submission') return `<td class="${base}" ${attr}${tipAttrs}><span class="cs-sub-val">${E(bd.submission)}</span></td>`;
      if (sc.subKey === 'exam') return `<td class="${base}" ${attr}${tipAttrs}><span class="cs-sub-val">${E(bd.exam)}</span></td>`;
      if (sc.subKey === 'extFinal') {
        const code = bd.extCode ? `<span class="cs-sub-name" dir="ltr">${E(bd.extCode)}</span>` : '';
        return `<td class="${base}" ${attr}${tipAttrs}><div class="cs-cell-inner"><span class="cs-sub-val cs-sub-ext${bd.extFinalDisplay === 'חסם' ? ' cs-sub-fail' : ''}">${E(bd.extFinalDisplay)}</span>${code}</div></td>`;
      }
      if (sc.subKey === 'final') {
        const tl = cell.tier === 'bagrut' && cell.trafficTier ? ` cs-src-bagrut cs-tl-${cell.trafficTier}` : '';
        const eligible = cell.tier === 'empty' && !!sKey;
        const ml = eligible && manualLight ? manualLight : '';
        const mlCls = eligible ? ` cs-manual-eligible${ml ? ` cs-manual-light cs-ml-${ml}` : ''}` : '';
        const mlAttrs = eligible ? ` data-cs-manual-light="${E(sKey)}" data-cs-manual-tz="${E(tz)}"${ml ? ` data-cs-light-val="${E(ml)}"` : ''}` : '';
        const val = cell.tier === 'empty' ? '<span class="cs-empty">—</span>' : `<span class="cs-score cs-score-bagrut${cell.blocked ? ' cs-blocked' : ''}">${E(cell.displayText)}</span>`;
        return `<td class="${base} cs-exp-final${tl}${mlCls}" ${attr}${tipAttrs}${mlAttrs}><div class="cs-cell-inner"><span class="cs-val-box">${val}</span></div></td>`;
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

  function sortArrowHtml(st, key) {
    const sk = String(key).startsWith('combined:') || ['status', 'notes', 'class'].includes(key) ? key : `combined:${key}`;
    if (!st || st.sort !== sk) return '';
    return `<span class="cs-sort-arrow" aria-hidden="true">${st.sortDir === 'desc' ? '▼' : '▲'}</span>`;
  }

  function pinSortButton(st, key, label) {
    return `<button type="button" class="tracking-sort cs-pin-sort-btn" data-tracking-sort="${E(key)}">${E(label)}${sortArrowHtml(st, key)}</button>`;
  }

  function pinLightSortButton(st) {
    const lbl = st && st.sort === 'status' ? (st.sortDir === 'desc' ? 'מיון לפי רמזור (יורד)' : 'מיון לפי רמזור (עולה)') : 'מיון לפי רמזור';
    const arrow = sortArrowHtml(st, 'status');
    return `<button type="button" class="tracking-sort tracking-light-sort cs-pin-sort-btn" data-tracking-sort="status" aria-label="${lbl}" title="${lbl}">${arrow || '<span class="cs-light-dot" aria-hidden="true">●</span>'}</button>`;
  }

  function ariaSortOf(st, key) {
    const sk = String(key).startsWith('combined:') || ['status', 'notes', 'class'].includes(key) ? key : `combined:${key}`;
    return st.sort === sk ? (st.sortDir === 'desc' ? 'descending' : 'ascending') : 'none';
  }

  function renderColResizer(colKey, defaultWidth) {
    return `<span class="cs-col-resizer" data-cs-col-resize="${E(colKey)}" data-cs-col-default="${E(defaultWidth)}" title="גרור לשינוי רוחב · לחיצה כפולה לאיפוס" aria-hidden="true"></span>`;
  }

  function renderColumnTh(model, st, c, opts = {}) {
    const sortKey = opts.sortKey || c.key;
    const sk = `combined:${sortKey}`;
    const drag = opts.noDrag ? '' : `<button type="button" draggable="true" class="tracking-column-drag cs-drag" data-tracking-drag="${E(c.key)}" data-cs-pane-group="${E(c.group)}" aria-label="${E(`סידור עמודת ${c.label}`)}" title="גרור לסידור עמודות · Alt + חץ ימינה/שמאלה">⠿</button>`;
    const arrow = sortArrowHtml(st, sk);
    const label = `<span class="cs-label-text">${E(c.label)}${arrow}</span>`;
    const canZoom = !model.hasFocus && c.group === 'bag' && !!c.focusKey;
    const zoomBtn = canZoom
      ? `<button type="button" class="cs-zoom-btn" data-combined-act="focus" data-combined-val="${E(c.focusKey)}" aria-label="${E(`מיקוד מקצוע: ${c.label}`)}" title="${E(`מיקוד מקצוע: ${c.label}`)}">${ZOOM_ICON_SVG}</button>`
      : '';
    const canHide = !model.hasFocus && c.group === 'cur' && !opts.noHide;
    const hideBtn = canHide
      ? `<button type="button" class="cs-hide-col-btn" data-combined-act="hideCurCol" data-combined-val="${E(c.key)}" aria-label="${E(`הסתר עמודה: ${c.label}`)}" title="הסתר עמודה">${HIDE_COL_ICON_SVG}</button>`
      : '';
    const span = opts.colspan ? ` colspan="${opts.colspan}"` : '';
    const rowspan = opts.rowspan ? ` rowspan="${opts.rowspan}"` : '';
    const edge = c.runEnd ? ' cs-run-end' : '';
    const colKey = opts.noDrag ? '' : ` data-tracking-column="${E(c.key)}" data-cs-pane-group="${E(c.group)}"`;
    const resizer = opts.noResize ? '' : renderColResizer(c.key, c.defaultWidth || c.width);
    return `<th class="cs-th cs-th-col cs-th-sortable cs-g-${E(c.group)}${canZoom ? ' cs-th-focusable' : ''}${canHide ? ' cs-th-hideable' : ''}${edge}"${colKey}${span}${rowspan} data-cs-col-th="${E(c.key)}" data-tracking-sort="${E(sk)}" aria-sort="${ariaSortOf(st, sk)}">` +
      `<div class="cs-th-head">${drag}<span class="cs-th-stack">${label}</span></div>${zoomBtn}${hideBtn}${resizer}</th>`;
  }

  function renderHeaderRow2(model, st) {
    if (model.hasFocus) {
      const cur = renderColumnTh(model, st, model.focusCurCol, { noDrag: true, rowspan: 2, sortKey: CUR_FOCUS_KEY });
      const bagCol = model.focusBagCol;
      const bagSk = `combined:bag:${bagCol.subjectKey}`;
      const bag = `<th class="cs-th cs-th-col cs-th-sortable cs-g-bag cs-exp-start cs-exp-end" colspan="${model.focusSubCols.length}" data-tracking-sort="${E(bagSk)}" aria-sort="${ariaSortOf(st, bagSk)}">` +
        `<div class="cs-th-head cs-th-focus-head">` +
          `<span class="cs-th-stack"><span class="cs-label-text">${E(bagCol.label)}${sortArrowHtml(st, bagSk)}</span></span>` +
        `</div></th>`;
      const sub = model.focusSubCols.map((sc, idx) => {
        const edge = `${idx === 0 ? ' cs-exp-start' : ''}${idx === model.focusSubCols.length - 1 ? ' cs-exp-end' : ''}`;
        const sortAttr = sc.sortKey ? ` data-tracking-sort="combined:${E(sc.sortKey)}" aria-sort="${ariaSortOf(st, `combined:${sc.sortKey}`)}"` : '';
        const sortCls = sc.sortKey ? ' cs-th-sortable' : '';
        const arrow = sc.sortKey ? sortArrowHtml(st, `combined:${sc.sortKey}`) : '';
        let inner;
        if (sc.unified && sc.sharedCode) {
          if (sc.sharedName) {
            const meta = `${sc.sharedCode}${sc.sharedWeight ? ` · ${sc.sharedWeight}%` : ''}`;
            inner = `<div class="cs-subth-stack"><span class="cs-subth-name" title="${E(sc.sharedFullName || sc.sharedName)}">${E(sc.sharedName)}${arrow}</span><span class="cs-subth-meta" dir="ltr">${E(meta)}</span></div>`;
          } else {
            inner = `<div class="cs-subth-stack"><span class="cs-subth-code" dir="ltr">${E(sc.sharedCode)}${arrow}</span>${sc.sharedWeight ? `<span class="cs-subth-wt" dir="ltr">${E(sc.sharedWeight)}%</span>` : ''}</div>`;
          }
        } else {
          inner = `<span class="cs-subth-label">${E(sc.label)}${arrow}</span>`;
        }
        return `<th class="cs-th cs-subth${sortCls}${edge}" data-cs-col-th="${E(sc.widthKey)}"${sortAttr}>${inner}${renderColResizer(sc.widthKey, sc.defaultWidth || sc.width)}</th>`;
      }).join('');
      return `<tr>${cur}${bag}</tr><tr>${sub}</tr>`;
    }
    return `<tr>${model.columns.map(c => renderColumnTh(model, st, c, { sortKey: c.key })).join('')}</tr>`;
  }

  function renderSingleColCell(model, c, t) {
    const r = model.rowsByTz.get(t.tz);
    if (!r) return '<td class="tracking-grade cs-cell"><span class="cs-empty">—</span></td>';
    if (c.kind === 'current') return renderCurrentCell(r.curCells.get(c.name) || resolveCurrentCell(null, c.name), c, t.tz);
    if (c.kind === 'core' || c.kind === 'major') return renderBagrutCell(r.bagCells.get(c.subjectKey), c, t.tz, manualLightFor(model, t.tz, c.subjectKey));
    if (c.kind === 'internals') {
      const it = r.internals;
      return `<td class="tracking-grade cs-cell cs-g-bag cs-int-cell${c.runEnd ? ' cs-run-end' : ''}" data-cs-col="internals" data-cs-tip-kind="internals" data-cs-tip-tz="${E(t.tz)}"><span class="cs-int cs-int-${E(it.state)}">${E(it.text)}</span></td>`;
    }
    if (c.kind === 'foreign') {
      const f = r.foreign;
      const tipAttrs = f.count > 0 ? ` data-cs-tip-kind="foreign" data-cs-tip-tz="${E(t.tz)}"` : '';
      return `<td class="tracking-grade cs-cell cs-g-bag cs-foreign-cell${c.runEnd ? ' cs-run-end' : ''}" data-cs-col="foreign"${tipAttrs}>${f.count > 0 ? `<span class="cs-foreign-badge">${E(f.text)}</span>` : '<span class="cs-empty">—</span>'}</td>`;
    }
    return '<td class="tracking-grade cs-cell"></td>';
  }

  function renderRowCells(model, t) {
    const r = model.rowsByTz.get(t.tz);
    if (!r) return Array(model.totalColCount).fill('<td class="tracking-grade cs-cell"><span class="cs-empty">—</span></td>').join('');
    if (model.hasFocus) {
      const cur = renderCurrentCell(r.curFocus || resolveCurrentCell(null), model.focusCurCol, t.tz, { focus: true });
      const cell = r.bagCells.get(model.focusKey);
      return cur + renderFocusBagCells(cell, model.focusBagCol, model.focusSubCols, t.tz, model.focusMeta, manualLightFor(model, t.tz, model.focusKey));
    }
    return model.columns.map(c => renderSingleColCell(model, c, t)).join('');
  }

  /** תא שם חניך מוגן דו-שורתי: ימין = שם, שמאל = חץ ↓/↑ + אייקון עיפרון הערות, שורה 2 (באוטומטי בלבד) = תגית שקטה */
  function renderNameCellInner(model, t, nameTip, notesHtml = '') {
    const info = model.rowInfo.get(t.tz);
    const btn = !info ? '' : info.demoted
      ? `<button type="button" class="cs-demote-btn" data-combined-act="promote" data-combined-val="${E(t.tz)}" aria-label="החזר למעלה" title="החזר למעלה">↑</button>`
      : `<button type="button" class="cs-demote-btn" data-combined-act="demote" data-combined-val="${E(t.tz)}" aria-label="הורד למטה" title="הורד למטה">↓</button>`;
    const actions = (btn || notesHtml) ? `<span class="cs-person-actions">${btn}${notesHtml}</span>` : '';
    const sub = info && info.autoLabel
      ? `<div class="cs-person-sub"><span class="cs-auto-badge" title="זוהה אוטומטית — ניתן להחזיר למעלה">${E(info.autoLabel)}</span></div>`
      : '';
    return `<div class="cs-person-wrap">` +
      `<div class="cs-person-main"><button type="button" class="tracking-name" data-act="openProfile" data-tz="${E(t.tz)}" title="${E(nameTip)}">${E(t.name)}</button>${actions}</div>` +
      `${sub}</div>`;
  }

  function renderDemotedDivider(model, colspan) {
    const n = model.demotedStudents.length;
    return `<tr class="cs-demoted-head"><td colspan="${colspan}"><button type="button" class="cs-demoted-toggle" data-combined-act="toggleDemoted" aria-expanded="${String(model.demotedOpen)}">` +
      `<span aria-hidden="true">${model.demotedOpen ? '▾' : '▸'}</span> חריגים / הורדו למטה (${n})</button></td></tr>`;
  }

  function renderSplitPane(model, st, ctx) {
    const lightW = ctx.lightWidth || 44;
    const nameW = model.nameWidth || COL_WIDTH_BOUNDS.nameDefault;
    const pinnedTotal = lightW + nameW;
    const curCols = model.curColumns;
    const bagCols = model.bagColumns;
    const hasEmpty = model.visibleStudents.length === 0;
    const activeTz = st && st.combinedActiveTz ? String(st.combinedActiveTz) : '';

    const rowClsFor = tz => {
      const cls = [];
      if (activeTz === tz) cls.push('cs-row-active');
      if (model.rowInfo.get(tz)?.demoted) cls.push('cs-row-demoted');
      return cls.length ? ` class="${cls.join(' ')}"` : '';
    };

    const dividerBtn = (pane, colspan) => {
      const n = model.demotedStudents.length;
      if (!n) return '';
      const label = pane === 'pinned'
        ? `<span aria-hidden="true">${model.demotedOpen ? '▾' : '▸'}</span> חריגים / הורדו למטה (${n})`
        : `<span class="cs-demoted-spacer" aria-hidden="true">&nbsp;</span>`;
      return `<tr class="cs-demoted-head" data-cs-divider="1"><td colspan="${colspan}"><button type="button" class="cs-demoted-toggle" data-combined-act="toggleDemoted" aria-expanded="${String(model.demotedOpen)}">${label}</button></td></tr>`;
    };

    const buildBody = (pane, renderCells, colspan) => {
      if (hasEmpty) {
        return pane === 'pinned'
          ? `<tr class="tracking-empty-row"><td colspan="${colspan}" class="tracking-empty-cell"><span class="tracking-empty-msg">אין חניכים בסינון הנוכחי.</span></td></tr>`
          : `<tr class="tracking-empty-row"><td colspan="${colspan}" class="tracking-empty-cell"><span class="cs-empty-spacer">&nbsp;</span></td></tr>`;
      }
      const mainRows = model.mainStudents.map(t => `<tr data-cs-row="${E(t.tz)}" data-tz="${E(t.tz)}"${rowClsFor(t.tz)}>${renderCells(t)}</tr>`).join('');
      const div = dividerBtn(pane, colspan);
      const demRows = model.demotedOpen
        ? model.demotedStudents.map(t => `<tr data-cs-row="${E(t.tz)}" data-tz="${E(t.tz)}"${rowClsFor(t.tz)}>${renderCells(t)}</tr>`).join('')
        : '';
      return mainRows + div + demRows;
    };

    const pinnedBody = buildBody('pinned', t => ctx.renderPinnedCells(t, model), 2);
    const curBody = buildBody('current', t => curCols.length ? curCols.map(c => renderSingleColCell(model, { ...c, runEnd: false }, t)).join('') : '<td class="tracking-grade cs-cell cs-g-cur cs-cur-all-hidden-cell"><span class="cs-empty">—</span></td>', Math.max(1, curCols.length));
    const bagBody = buildBody('bagrut', t => bagCols.map(c => renderSingleColCell(model, { ...c, runEnd: false }, t)).join(''), Math.max(1, bagCols.length));

    const hiddenCols = Array.isArray(model.hiddenCurColumns) ? model.hiddenCurColumns : [];
    const curEmptyMinW = hiddenCols.length ? 224 : 96;
    const curW = curCols.length
      ? Math.max(curCols.length * CUR_SCALE_BOUNDS.min, model.curTotalWidth)
      : (model.splitPx != null ? Math.max(curEmptyMinW, model.splitPx) : curEmptyMinW);

    const pinnedColGroup = `<colgroup><col class="tracking-col-light" style="width:${lightW}px"><col class="tracking-col-name" data-cs-col-col="__name" style="width:${nameW}px"></colgroup>`;
    const curColGroup = `<colgroup>${curCols.length ? curCols.map(c => `<col class="cs-col cs-col-cur" data-cs-col-col="${E(c.key)}" style="width:${c.width}px">`).join('') : `<col class="cs-col cs-col-cur" style="width:${curW}px">`}</colgroup>`;
    const bagColGroup = `<colgroup>${bagCols.map(c => `<col class="cs-col cs-col-bag" data-cs-col-col="${E(c.key)}" style="width:${c.width}px">`).join('')}</colgroup>`;

    const pinnedHead = `<thead><tr class="cs-super-row"><th class="cs-th cs-th-super cs-g-pin" colspan="2">&nbsp;</th></tr>` +
      `<tr class="cs-col-row">` +
        `<th class="cs-th cs-pin-th cs-th-sortable cs-pin-light-th" data-tracking-sort="status" aria-sort="${ariaSortOf(st, 'status')}">${pinLightSortButton(st)}</th>` +
        `<th class="cs-th cs-pin-th cs-th-sortable cs-pin-name-th" data-cs-col-th="__name" data-tracking-sort="class" aria-sort="${ariaSortOf(st, 'class')}">${pinSortButton(st, 'class', 'חניך')}${renderColResizer('__name', COL_WIDTH_BOUNDS.nameDefault)}</th>` +
      `</tr></thead>`;

    const hiddenMenuHtml = hiddenCols.length
      ? `<details class="tracking-pop cs-hidden-cur-pop" data-tracking-details="cs-hidden-cur">` +
          `<summary class="cs-hidden-cur-pill cs-hidden-cols-btn" title="הצגת עמודות מוסתרות">מוסתרות (${hiddenCols.length})</summary>` +
          `<div class="tracking-pop-body cs-hidden-cur-body">` +
            `<div class="cs-hidden-cur-head"><span>עמודות מוסתרות</span><button type="button" class="tracking-pop-close" data-tracking-pop-close aria-label="סגור" title="סגור">×</button></div>` +
            `<div class="cs-hidden-cur-list">${hiddenCols.map(c => `<button type="button" class="cs-hidden-cur-item" data-combined-act="unhideCurCol" data-combined-val="${E(c.key)}">${E(c.label)}</button>`).join('')}</div>` +
            `<button type="button" class="cs-hidden-cur-all" data-combined-act="unhideAllCurCols">הצג הכול</button>` +
          `</div>` +
        `</details>`
      : '';

    const curHead = `<thead><tr class="cs-super-row"><th class="cs-th cs-th-super cs-g-cur" colspan="${Math.max(1, curCols.length)}"><div class="cs-cur-super-inner"><span>${E(GROUP_TITLE.cur)}</span><div class="cs-cur-super-actions">${hiddenMenuHtml}<button type="button" class="cs-cur-collapse-btn" data-combined-act="toggleCurrentCollapse" aria-label="קפל ציונים שוטפים" title="קפל ציונים שוטפים">« קפל</button></div></div></th></tr>` +
      `<tr class="cs-col-row">${curCols.length ? curCols.map(c => renderColumnTh(model, st, { ...c, runEnd: false }, { sortKey: c.key })).join('') : '<th class="cs-th cs-th-col cs-g-cur cs-cur-all-hidden-th"><span class="cs-empty">—</span></th>'}</tr></thead>`;

    const bagHead = `<thead><tr class="cs-super-row"><th class="cs-th cs-th-super cs-g-bag" colspan="${Math.max(1, bagCols.length)}">${E(GROUP_TITLE.bag)}</th></tr>` +
      `<tr class="cs-col-row">${bagCols.length ? bagCols.map(c => renderColumnTh(model, st, { ...c, runEnd: false }, { sortKey: c.key })).join('') : '<th class="cs-th cs-th-col cs-g-bag"><span class="cs-empty">—</span></th>'}</tr></thead>`;

    const shellStyle = `--cs-pinned-w:${pinnedTotal}px;--cs-cur-w:${model.curCollapsed ? 32 : curW}px;`;
    const curPaneHtml = model.curCollapsed
      ? `<div class="cs-pane cs-pane-cur-collapsed" data-cs-pane="current-collapsed"><button type="button" class="cs-cur-expand-strip" data-combined-act="toggleCurrentCollapse" aria-label="פתח ציונים שוטפים" title="פתח ציונים שוטפים"><span class="cs-cur-expand-icon" aria-hidden="true">»</span><span class="cs-cur-expand-label">${E(GROUP_TITLE.cur)}</span></button></div>`
      : `<div class="cs-pane cs-pane-cur" data-cs-pane="current" style="width:${curW}px">` +
          `<table class="tracking-table cs-table cs-table-cur" style="width:${curW}px">${curColGroup}${curHead}<tbody>${curBody}</tbody></table>` +
        `</div>` +
        `<div class="cs-split-handle" data-cs-split-handle role="separator" aria-orientation="vertical" aria-label="שינוי רוחב עמודות ציונים שוטפים" title="גרור לשינוי רוחב עמודות שוטף · לחיצה כפולה לאיפוס"><span class="cs-split-dots" aria-hidden="true"><i></i><i></i><i></i></span></div>`;

    return `<div class="tracking-scroll tracking-scroll-grade tracking-sheet-open tracking-combined-open cs-split-shell${model.curCollapsed ? ' is-cur-collapsed' : ''}" data-tracking-surface="grade" data-cs-split-shell tabindex="0" role="region" aria-label="טבלת סדין משולב" style="${shellStyle}">` +
      `<div class="cs-pane cs-pane-pinned" data-cs-pane="pinned">` +
        `<table class="tracking-table cs-table cs-table-pinned" style="width:${pinnedTotal}px">${pinnedColGroup}${pinnedHead}<tbody>${pinnedBody}</tbody></table>` +
      `</div>` +
      curPaneHtml +
      `<div class="cs-pane cs-pane-bag" data-cs-pane="bagrut">` +
        `<table class="tracking-table cs-table cs-table-bag" style="width:${Math.max(1, model.bagTotalWidth)}px">${bagColGroup}${bagHead}<tbody>${bagBody}</tbody></table>` +
      `</div>` +
    `</div>`;
  }

  /** שכבת "הסדין המלא מציץ ברקע" משמאל לטבלת מיקוד מקצוע — מטושטשת וחלבית, קליק בכל נקודה מחזיר ל"הכול" */
  function renderFocusBackdrop(model) {
    const otherCols = (model && Array.isArray(model.bagColumns) ? model.bagColumns : [])
      .filter(c => c && c.subjectKey !== model.focusKey && c.key !== `bag:${model.focusKey}`);
    let tableHtml = '';
    if (otherCols.length) {
      const totalW = otherCols.reduce((sum, c) => sum + (Number(c.width) || 84), 0);
      const colGroup = `<colgroup>${otherCols.map(c => `<col style="width:${Number(c.width) || 84}px">`).join('')}</colgroup>`;
      const thead = `<thead>` +
        `<tr class="cs-super-row"><th class="cs-th cs-th-super cs-g-bag" colspan="${otherCols.length}">${E(GROUP_TITLE.bag)}</th></tr>` +
        `<tr class="cs-col-row">${otherCols.map(c => `<th class="cs-th cs-th-col cs-g-bag"><div class="cs-th-head"><span class="cs-label-text">${E(c.label)}</span></div></th>`).join('')}</tr>` +
        `<tr class="cs-backdrop-subrow">${otherCols.map(() => '<th class="cs-th cs-subth">&nbsp;</th>').join('')}</tr>` +
        `</thead>`;
      const rowHtml = t => {
        const cls = model.rowInfo.get(t.tz)?.demoted ? ' class="cs-row-demoted"' : '';
        return `<tr${cls}>${otherCols.map(c => renderSingleColCell(model, { ...c, runEnd: false }, t)).join('')}</tr>`;
      };
      const mainRows = (model.mainStudents || []).map(rowHtml).join('');
      const div = (model.demotedStudents && model.demotedStudents.length)
        ? `<tr class="cs-demoted-head"><td colspan="${otherCols.length}"><span class="cs-demoted-spacer">&nbsp;</span></td></tr>`
        : '';
      const demRows = model.demotedOpen ? (model.demotedStudents || []).map(rowHtml).join('') : '';
      tableHtml = `<table class="tracking-table cs-table cs-backdrop-table" aria-hidden="true" style="width:${totalW}px">${colGroup}${thead}<tbody>${mainRows}${div}${demRows}</tbody></table>`;
    }
    return `<div class="cs-focus-backdrop" data-combined-act="focusClear" role="button" tabindex="0" aria-label="לחצו לחזרה לטבלה המלאה">` +
      `<div class="cs-backdrop-scroll" data-cs-backdrop-scroll aria-hidden="true">${tableHtml}</div>` +
      `<div class="cs-backdrop-veil" aria-hidden="true"></div>` +
      `<div class="cs-backdrop-cta" aria-hidden="true"><div class="cs-backdrop-cue"><span class="cs-backdrop-cue-main">לחצו לחזרה לטבלה המלאה</span><span class="cs-backdrop-cue-sub">בכל מקום על הרקע</span></div></div>` +
    `</div>`;
  }

  function renderFocusBackBtn(model) {
    return renderFocusBackdrop(model);
  }

  function render30Toggles(st, vaultAvailable, vaultActive) {
    const active100 = !!(st && st.combinedSim100);
    const vaultBtn = vaultAvailable
      ? `<button type="button" class="cs-30-toggle-btn" data-combined-act="toggleVault30" aria-pressed="${String(!!vaultActive)}">כולל ציוני כספת</button>`
      : '';
    const sim100Btn = `<button type="button" class="cs-30-toggle-btn" data-combined-sim100 aria-pressed="${String(active100)}" title="הוסף ציון 100 ברכיב 30% שטרם דווח (זהה לזכאות לבגרות)">הוסף ציון 100 ב-30%</button>`;
    return `<div class="cs-30-toggles" role="group" aria-label="אפשרויות 30%">${vaultBtn}${sim100Btn}</div>`;
  }

  function renderSim100Toggle(st) {
    const active = !!(st && st.combinedSim100);
    return `<button type="button" class="cs-30-toggle-btn" data-combined-sim100 aria-pressed="${String(active)}" title="הוסף ציון 100 ברכיב 30% שטרם דווח (זהה לזכאות לבגרות)">הוסף ציון 100 ב-30%</button>`;
  }

  function renderToolbar(model) {
    let trackFilter = '';
    if (model.hasFocus && model.isMultiTrackFocus && Array.isArray(model.focusTrackOptions) && model.focusTrackOptions.length > 0) {
      const pills = [
        `<button type="button" class="cs-track-pill" data-combined-act="focusTrack" data-combined-val="" aria-pressed="${String(!model.focusTrack)}">הכול</button>`,
        ...model.focusTrackOptions.map(o => `<button type="button" class="cs-track-pill" data-combined-act="focusTrack" data-combined-val="${E(o.value)}" aria-pressed="${String(model.focusTrack === o.value)}">${E(o.label)}</button>`)
      ].join('');
      const ctxLabel = model.focusMeta && model.focusMeta.label
        ? `<span class="cs-focus-track-title">${E(model.focusMeta.label)}:</span>` : '';
      trackFilter = `<div class="cs-track-filter" role="group" aria-label="סינון מסלול">${ctxLabel}${pills}</div>`;
    }
    return trackFilter +
      (!model.hasFocus && model.layoutChanged ? '<button type="button" class="cs-reset-layout" data-combined-act="resetLayout" title="איפוס סדר עמודות, רוחב עמודות ורוחב המחיצה">איפוס פריסה</button>' : '');
  }

  const CombinedSheet = {
    CORE_ORDER,
    CUR_FOCUS_KEY,
    MANUAL_LIGHT_CYCLE,
    MANUAL_LIGHT_LABEL,
    COL_WIDTH_BOUNDS,
    SPLIT_BOUNDS,
    CUR_SCALE_BOUNDS,
    getQuestionnaireName,
    shortQuestionnaireLabel,
    nextManualLight,
    setManualLight,
    cycleManualLight,
    manualLightFor,
    scaleCurrentWidths,
    normalizeColWidths,
    normalizeSplitPx,
    trafficTierForScore,
    parseEventDate,
    formatShortDate,
    indexGroupEvents,
    pickCurrentGrade,
    bestRawAttempt,
    resolveCurrentCell,
    renderCurrentTooltipHtml,
    renderBagrutTooltipHtml,
    renderSingleCompTooltipHtml,
    renderInternalsTooltipHtml,
    renderForeignTooltipHtml,
    getTooltipHtml,
    pinSortButton,
    pinLightSortButton,
    ariaSortOf,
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
    renderColResizer,
    renderHeaderRow1,
    renderHeaderRow2,
    renderRowCells,
    renderSplitPane,
    renderFocusBackdrop,
    renderFocusBackBtn,
    renderNameCellInner,
    renderDemotedDivider,
    renderToolbar,
    render30Toggles,
    renderSim100Toggle
  };

  if (typeof global !== 'undefined') global.CombinedSheet = CombinedSheet;
  if (typeof module !== 'undefined' && module.exports) module.exports = CombinedSheet;
})(typeof window !== 'undefined' ? window : globalThis);
