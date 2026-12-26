(function () {
  'use strict';
  const E = Util.esc;
  const labels = { all: 'הכל', red: 'אדום', orange: 'כתום', green: 'ירוק', none: 'ללא סימון' };
  const STATUS_KEYS = ['red', 'orange', 'green', 'none'];
  const TRAFFIC_CYCLE = [null, 'green', 'orange', 'red'];
  const nextTrafficStatus = cur => {
    const idx = TRAFFIC_CYCLE.indexOf(cur || null);
    return TRAFFIC_CYCLE[(idx + 1) % TRAFFIC_CYCLE.length];
  };
  const fsElement = () => (typeof document !== 'undefined'
    ? (document.fullscreenElement || document.webkitFullscreenElement || null) : null);
  const requestFs = () => {
    if (typeof document === 'undefined' || document.fullscreenEnabled === false || fsElement()) return null;
    try {
      const el = document.documentElement;
      const fn = el && (el.requestFullscreen || el.webkitRequestFullscreen);
      if (typeof fn !== 'function') return null;
      const res = fn.call(el);
      if (res && typeof res.catch === 'function') res.catch(() => {});
      return res;
    } catch (e) { return null; }
  };
  const exitFs = () => {
    if (!fsElement()) return false;
    try {
      const fn = document.exitFullscreen || document.webkitExitFullscreen;
      if (typeof fn === 'function') {
        const res = fn.call(document);
        if (res && typeof res.catch === 'function') res.catch(() => {});
        return true;
      }
    } catch (e) { /* noop */ }
    return false;
  };
  const WS_FS_POST_CHANGE_MS = 220;
  const WS_FS_SETTLE_MS = 320;
  const afterFullscreenSettle = (fsPromise, cb) => {
    if (!fsPromise || typeof document === 'undefined' || typeof setTimeout !== 'function' || typeof document.addEventListener !== 'function') {
      cb();
      return () => {};
    }
    let done = false;
    let fallbackTimer = null;
    let postTimer = null;
    const cleanup = () => {
      if (fallbackTimer && typeof clearTimeout === 'function') { clearTimeout(fallbackTimer); fallbackTimer = null; }
      if (postTimer && typeof clearTimeout === 'function') { clearTimeout(postTimer); postTimer = null; }
      if (typeof document.removeEventListener === 'function') {
        document.removeEventListener('fullscreenchange', onFsChange);
        document.removeEventListener('webkitfullscreenchange', onFsChange);
      }
    };
    const finishNow = () => {
      if (done) return;
      done = true;
      cleanup();
      cb();
    };
    const onFsChange = () => {
      if (done) return;
      if (fallbackTimer && typeof clearTimeout === 'function') { clearTimeout(fallbackTimer); fallbackTimer = null; }
      if (typeof document.removeEventListener === 'function') {
        document.removeEventListener('fullscreenchange', onFsChange);
        document.removeEventListener('webkitfullscreenchange', onFsChange);
      }
      postTimer = setTimeout(finishNow, WS_FS_POST_CHANGE_MS);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    if (typeof fsPromise.then === 'function') fsPromise.then(() => {}, finishNow);
    fallbackTimer = setTimeout(finishNow, WS_FS_SETTLE_MS);
    return () => { done = true; cleanup(); };
  };
  const nextFrames = (n, cb) => {
    if (typeof requestAnimationFrame !== 'function') { cb(); return () => {}; }
    let cancelled = false;
    let rafId = null;
    const step = k => {
      if (cancelled) return;
      if (k <= 0) { cb(); return; }
      rafId = requestAnimationFrame(() => { rafId = null; step(k - 1); });
    };
    step(n);
    return () => {
      cancelled = true;
      if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
    };
  };
  const activeStatusFilters = st => {
    if (!st || typeof st !== 'object') return [];
    if (Array.isArray(st.statusFilters) && st.statusFilters.length > 0) {
      const clean = [...new Set(st.statusFilters.filter(k => STATUS_KEYS.includes(k)))];
      if (clean.length === 1 && st.status === 'all' && st._statusSyncKey === clean[0]) return [];
      return clean;
    }
    const legacy = st.statusFilter || st.status;
    if (typeof legacy === 'string' && STATUS_KEYS.includes(legacy)) return [legacy];
    return [];
  };
  const date = value => new Date(value).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' });
  const natural = (a, b) => String(a).localeCompare(String(b), 'he', { numeric: true });
  const subjectOrder = (a, b) => {
    const core = typeof GroupAnalyzer !== 'undefined' && typeof GroupAnalyzer.coreSubjects === 'function'
      ? GroupAnalyzer.coreSubjects() : [];
    const generalCore = core.filter(s => s.id !== 'english' && s.id !== 'math');
    const english = core.find(s => s.id === 'english');
    const math = core.find(s => s.id === 'math');
    const ordered = [...generalCore, ...(english ? [english] : []), ...(math ? [math] : [])];
    const rank = name => {
      let i = ordered.findIndex(s => s.name === name);
      if (i < 0 && typeof GroupAnalyzer !== 'undefined' && typeof GroupAnalyzer.coreOf === 'function') {
        const hit = GroupAnalyzer.coreOf(name);
        if (hit) i = ordered.findIndex(s => s.id === hit.id);
      }
      return i >= 0 ? i : ordered.length;
    };
    return rank(a) - rank(b) || natural(a, b);
  };
  const classOrder = (a, b) => natural(a.classKey, b.classKey) || natural(a.name, b.name);
  const roster = () => [...Store.trainees.values()].filter(t => t.inRoster === true);
  const QUICK_TAGS = [];
  const GRADE_FALLBACK_ORDER = ['יב', 'יא', 'י'];
  const PREP_CORE_ORDER = ['english', 'math', 'hebrew', 'history', 'civics', 'literature', 'tanach'];
  const PREP_FILTER_KEYS = ['low', 'mid', 'high', 'noGrade', 'unmarked'];
  const PREP_FILTER_ALIASES = { below60: 'low', mid60: 'mid', high70: 'high', above70: 'high' };
  const PREP_FILTER_LABELS = { all: 'הכל', low: 'מתחת ל-60', mid: '60–69', high: '70+', noGrade: 'ללא ציון שוטף', unmarked: 'ללא רמזור' };
  const normalizePrepFilterKey = key => {
    const s = String(key || '').trim();
    const mapped = PREP_FILTER_ALIASES[s] || s;
    return PREP_FILTER_KEYS.includes(mapped) ? mapped : '';
  };
  const activePrepFilters = st => {
    if (!st || typeof st !== 'object') return [];
    if (Array.isArray(st.prepFilters) && st.prepFilters.length > 0) {
      const clean = [...new Set(st.prepFilters.map(normalizePrepFilterKey).filter(Boolean))];
      if (clean.length === 1 && st.prepFilter === 'all' && st._prepSyncKey === clean[0]) return [];
      return clean;
    }
    if (typeof st.prepFilter === 'string' && st.prepFilter !== 'all') {
      const mapped = normalizePrepFilterKey(st.prepFilter);
      if (mapped) return [mapped];
    }
    return [];
  };
  const resolveGrade = (grade, allRoster) => {
    if (Util.GRADE_KEYS.includes(grade)) return grade;
    const list = Array.isArray(allRoster) ? allRoster : roster();
    const present = new Set(list.map(t => t.gradeKey).filter(Boolean));
    return GRADE_FALLBACK_ORDER.find(g => present.has(g)) || 'יב';
  };
  const autoTagsOf = t => (typeof Config !== 'undefined' && typeof Config.autoTagsForTrainee === 'function' ? Config.autoTagsForTrainee(t) : []);
  const manualTagsOf = tz => (typeof Tracking.tags === 'function' ? Tracking.tags(tz) : (Array.isArray(Tracking.get(tz).tags) ? Tracking.get(tz).tags : []));
  const traineeTags = t => {
    const auto = autoTagsOf(t);
    const autoSet = new Set(auto);
    const manual = manualTagsOf(t.tz).filter(tag => !autoSet.has(tag));
    return { auto, manual, all: [...auto, ...manual] };
  };
  const isCodeIgnored = (tz, code) => {
    const norm = Util.normQuestionnaireCode(code);
    if (!norm) return false;
    if (typeof Tracking.isCodeIgnored === 'function') return Tracking.isCodeIgnored(tz, norm);
    const list = Tracking.get(tz).ignoredCodes;
    return Array.isArray(list) && list.includes(norm);
  };
  const isColIgnored = (tz, colCode, item) => isCodeIgnored(tz, colCode) || !!(item && item.code && item.code !== colCode && isCodeIgnored(tz, item.code));
  const toggleColIgnored = (tz, colCode, altCode = '') => {
    const normCol = Util.normQuestionnaireCode(colCode);
    const normAlt = Util.normQuestionnaireCode(altCode);
    const colIgn = normCol ? isCodeIgnored(tz, normCol) : false;
    const altIgn = normAlt && normAlt !== normCol ? isCodeIgnored(tz, normAlt) : false;
    if (colIgn || altIgn) {
      if (colIgn) Tracking.toggleIgnoredCode(tz, normCol);
      if (altIgn) Tracking.toggleIgnoredCode(tz, normAlt);
    } else if (normCol) {
      Tracking.toggleIgnoredCode(tz, normCol);
    }
  };
  const tagsSummary = list => {
    if (typeof Tracking.tagsForGrade === 'function') return Tracking.tagsForGrade(list, autoTagsOf);
    const stats = new Map();
    (list || []).forEach(t => {
      const { auto, manual } = traineeTags(t);
      auto.forEach(tag => {
        const entry = stats.get(tag) || { tag, count: 0, autoCount: 0, manualCount: 0 };
        entry.count++; entry.autoCount++; stats.set(tag, entry);
      });
      manual.forEach(tag => {
        const entry = stats.get(tag) || { tag, count: 0, autoCount: 0, manualCount: 0 };
        entry.count++; entry.manualCount++; stats.set(tag, entry);
      });
    });
    return [...stats.values()].sort((a, b) => {
      const pa = QUICK_TAGS.indexOf(a.tag), pb = QUICK_TAGS.indexOf(b.tag);
      if (pa >= 0 || pb >= 0) return (pa >= 0 ? pa : 99) - (pb >= 0 ? pb : 99);
      return b.count - a.count || a.tag.localeCompare(b.tag, 'he');
    });
  };
  const option = (value, label, selected) => `<option value="${E(value)}"${value === selected ? ' selected' : ''}>${E(label)}</option>`;
  const placeholder = 'הוסף עדכון תפעולי (ללא מידע רפואי או רגשי)...';
  const input = tz => `<input class="tracking-input" data-tracking-input="${E(tz)}" maxlength="2000" aria-label="עדכון מעקב חדש" placeholder="${E(placeholder)}">`;
  const note = (n, tz) => `<article class="tracking-note"><p>${E(n.text)}</p><small>${E(date(n.createdAt))} · ${E(n.author)}</small>
    <button type="button" class="tracking-delete" data-tracking-delete="${E(n.id)}" data-tz="${E(tz)}" aria-label="מחיקת הערה">מחיקה</button></article>`;
  const history = (tz, notes) => notes.length ? notes.map(n => note(n, tz)).join('') : '<p class="tracking-muted">טרם נוספו עדכוני צוות.</p>';
  const tagEditor = (t, gradeFreeTags, scope) => {
    const { auto, manual, all } = traineeTags(t);
    const hasSet = new Set(all);
    const quick = QUICK_TAGS.filter(tag => !hasSet.has(tag));
    const existingFree = (gradeFreeTags || []).filter(tag => !hasSet.has(tag) && !QUICK_TAGS.includes(tag));
    const currentHtml = auto.length || manual.length
      ? `${auto.map(tag => `<span class="tracking-tag-chip tracking-tag-chip-assigned tracking-tag-chip-auto" title="זוהה אוטומטית מהכיתה / מסלול"><span class="tracking-tag-auto-mark" aria-hidden="true">✦</span>${E(tag)}</span>`).join('')}` +
        `${manual.map(tag => `<span class="tracking-tag-chip tracking-tag-chip-assigned tracking-tag-chip-manual">${E(tag)}<button type="button" class="tracking-tag-rm" data-tracking-tag-remove="${E(tag)}" data-tz="${E(t.tz)}" aria-label="${E(`הסרת תגית ${tag}`)}" title="הסר תגית">×</button></span>`).join('')}`
      : '<span class="tracking-tag-empty">אין תגיות משויכות כרגע</span>';
    const picks = [...quick, ...existingFree];
    const quickSection = picks.length ? `<hr class="tracking-tag-divider">
      <div class="tracking-tag-section" data-tracking-tag-section="quick">
        <div class="tracking-tag-section-label">הוספה מהירה</div>
        <div class="tracking-tag-picks">${picks.map(tag =>
          `<button type="button" class="tracking-tag-pick" data-tracking-tag-add="${E(tag)}" data-tz="${E(t.tz)}">+ ${E(tag)}</button>`).join('')}</div>
      </div>` : '';
    const title = t && t.name ? `תגיות · ${t.name}` : 'תגיות חניך';
    return `<div class="tracking-tag-editor" data-tracking-tag-editor="${E(scope)}:${E(t.tz)}">
      <div class="tracking-tag-editor-head">
        <span class="tracking-tag-editor-title">${E(title)}</span>
        <button type="button" class="tracking-pop-close" data-tracking-pop-close aria-label="סגור" title="סגור">×</button>
      </div>
      <div class="tracking-tag-section" data-tracking-tag-section="assigned">
        <div class="tracking-tag-section-label">משויכות לחניך</div>
        <div class="tracking-tag-current">${currentHtml}</div>
      </div>
      ${quickSection}
      <div class="tracking-tag-add-row">
        <input type="text" class="tracking-tag-input" data-tracking-tag-input="${E(t.tz)}" data-tracking-tag-scope="${E(scope)}" maxlength="30" placeholder="הוסף תגית חדשה..." aria-label="הוסף תגית חדשה">
        <button type="button" class="tracking-tag-add-btn" data-tracking-tag-submit="${E(t.tz)}" data-tracking-tag-scope="${E(scope)}">הוסף</button>
      </div>
    </div>`;
  };
  const tagPopover = (t, gradeFreeTags) => `<details class="tracking-pop tracking-tag-pop" data-tracking-details="tags:${E(t.tz)}">
    <summary class="tracking-tag-trigger" title="ניהול תגיות לחניך" aria-label="${E(`הוספת תגית ל${t.name}`)}">+</summary>
    <div class="tracking-pop-body tracking-tag-pop-body">${tagEditor(t, gradeFreeTags, 'pop')}</div>
  </details>`;
  const inlineTags = t => {
    const { auto, manual } = traineeTags(t);
    if (!auto.length && !manual.length) return '';
    return `<span class="tracking-tags-inline">${auto.map(tag =>
      `<span class="tracking-tag-pill tracking-tag-auto" title="זוהה אוטומטית מהכיתה / מסלול">${E(tag)}</span>`).join('')}${manual.map(tag =>
      `<span class="tracking-tag-pill tracking-tag-manual">${E(tag)}</span>`).join('')}</span>`;
  };
  const traffic = (tz, isPrep = false) => {
    const record = Tracking.get(tz);
    const cur = record.status || null;
    const next = nextTrafficStatus(cur);
    const lightNoun = isPrep ? 'רמזור שכבתי' : 'רמזור';
    const curText = cur ? `${lightNoun}: ${labels[cur]}` : `ללא ${lightNoun}`;
    const nextText = next ? (cur ? `לחץ למעבר ל${labels[next]}` : `לחץ לסימון ${labels[next]}`) : 'לחץ לאיפוס';
    const actionLabel = `${curText} · ${nextText}`;
    const tip = record.statusUpdatedAt
      ? `${actionLabel} · ${date(record.statusUpdatedAt)} · ${record.statusUpdatedBy}`
      : actionLabel;
    return `<div class="tracking-lights" role="group" aria-label="${isPrep ? 'רמזור שכבתי ידני' : 'רמזור ידני'}"><button type="button" class="tracking-light tracking-light-cycle tracking-${cur || 'none'}" data-tracking-status-cycle data-tracking-status="${cur || 'none'}" data-tz="${E(tz)}" aria-label="${E(actionLabel)}" title="${E(tip)}"></button></div>
      <span class="tracking-status-print">${E(labels[cur || 'none'])}</span>`;
  };
  const notesPopover = (tz, notes, summary, editable, key, extraHtml = '', opts = {}) => {
    const last = notes[notes.length - 1];
    const tip = opts.title || (last ? `${last.text} · ${last.author} · ${date(last.createdAt)}` : 'הוספת עדכון');
    const cls = opts.cls ? ` ${opts.cls}` : '';
    const aria = opts.ariaLabel ? ` aria-label="${E(opts.ariaLabel)}"` : '';
    return `<details class="tracking-pop${cls}" data-tracking-details="${key}:${E(tz)}">
      <summary${aria} title="${E(tip)}">${summary}</summary>
      <div class="tracking-pop-body">${extraHtml}${history(tz, notes)}${editable ? input(tz) : ''}</div></details>`;
  };
  const notesCell = (tz, compact, trainee = null, gradeFreeTags = []) => {
    const notes = Tracking.notes(tz), last = notes[notes.length - 1];
    if (compact) {
      const countLabel = `${notes.length} הערות צוות`;
      const tip = last ? `${countLabel} · ${last.text} · ${last.author} · ${date(last.createdAt)}` : countLabel;
      return notesPopover(
        tz, notes,
        `<span class="tracking-notes-icon" aria-hidden="true">✎</span><span class="tracking-notes-num">${notes.length}</span>`,
        true, 'pop', trainee ? tagEditor(trainee, gradeFreeTags, 'notes') : '',
        { cls: notes.length > 0 ? 'tracking-notes-has' : 'tracking-notes-zero', title: tip, ariaLabel: countLabel }
      );
    }
    return `${notes.length > 1 ? `<details class="tracking-history" data-tracking-details="history:${E(tz)}"><summary>${notes.length - 1} עדכונים קודמים</summary>${history(tz, notes.slice(0, -1))}</details>` : ''}
      ${last ? note(last, tz) : '<span class="tracking-muted">טרם נוספו עדכונים</span>'}
      ${input(tz)}`;
  };
  /** אייקון עיפרון הערות מוטמע בתא חניך של סדין ציונים (ללא ספרת 0 כשאין הערות) */
  const combinedNotesCell = (tz, trainee = null, gradeFreeTags = []) => {
    const notes = Tracking.notes(tz), last = notes[notes.length - 1];
    const countLabel = notes.length > 0 ? `${notes.length} הערות צוות` : 'הוספת הערת צוות';
    const tip = last ? `${countLabel} · ${last.text} · ${last.author} · ${date(last.createdAt)}` : countLabel;
    const summaryHtml = notes.length > 0
      ? `<span class="cs-notes-pencil" aria-hidden="true">✎</span><span class="cs-notes-count">${notes.length}</span>`
      : `<span class="cs-notes-pencil" aria-hidden="true">✎</span>`;
    return notesPopover(
      tz, notes, summaryHtml, true, 'pop', trainee ? tagEditor(trainee, gradeFreeTags, 'notes') : '',
      { cls: `cs-notes-pop ${notes.length > 0 ? 'cs-notes-has' : 'cs-notes-zero'}`, title: tip, ariaLabel: countLabel }
    );
  };
  const rowNotes = (tz, trainee = null, gradeFreeTags = []) => {
    const notes = Tracking.notes(tz), last = notes[notes.length - 1];
    const summary = `<span aria-hidden="true">✎</span><span class="tracking-last-note">${E(last ? last.text : 'טרם נוספו עדכונים')}</span><span class="tracking-note-count" aria-label="${E(`${notes.length} ${notes.length === 1 ? 'עדכון' : 'עדכונים'}`)}">${notes.length}</span>`;
    return `<div class="tracking-notes-line">${notesPopover(tz, notes, summary, false, 'row-history', trainee ? tagEditor(trainee, gradeFreeTags, 'row-notes') : '')}${input(tz)}</div>`;
  };
  const viewModeOf = st => {
    if (!st) return 'grade';
    if (st.mode === 'prep') return 'subjectPrep';
    if (st.viewMode === 'subjectPrep') return 'subjectPrep';
    return 'grade';
  };
  const modeOf = st => (st && (st.sheetMode === 'current' || st.sheetMode === 'bagrut' || st.sheetMode === 'combined' || st.sheetMode === 'none'))
    ? st.sheetMode : (typeof CombinedSheet !== 'undefined' ? 'combined' : (st && st.sheet ? 'current' : 'none'));
  const subjectMissedCount = (subj, t) => {
    if (!subj) return 0;
    if (typeof SignalEngine !== 'undefined' && typeof SignalEngine.prerequisitesFor === 'function' && typeof SignalEngine.subjectState === 'function') {
      const gradeKey = subj.gradeKey || t?.gradeKey;
      const hasGroups = SignalEngine.prerequisitesFor(gradeKey).hasGroups;
      return SignalEngine.subjectState(subj, gradeKey, hasGroups).missed || 0;
    }
    return subj.missed ? subj.missed.size : 0;
  };
  const getCurrentGradeSortKey = (grade, missedCount) => {
    if (grade != null && grade !== '') {
      const n = Number(grade);
      if (Number.isFinite(n)) return n;
    }
    const missed = Number(missedCount) || 0;
    if (missed > 0) return -missed;
    return null;
  };
  const compareCurrentGradeRows = (a, b, dir = 'asc', tieBreaker = null) => {
    const ak = getCurrentGradeSortKey(a?.grade, a?.missedCount);
    const bk = getCurrentGradeSortKey(b?.grade, b?.missedCount);
    if (ak == null || bk == null) {
      if (ak == null && bk == null) return tieBreaker ? tieBreaker(a, b) : 0;
      return ak == null ? 1 : -1;
    }
    const sign = dir === 'desc' || dir === -1 ? -1 : 1;
    const diff = sign * (ak - bk);
    return diff || (tieBreaker ? tieBreaker(a, b) : 0);
  };
  const scoreTier = scoreVal => {
    if (scoreVal == null || scoreVal === '') return '';
    const n = Number(scoreVal);
    if (!Number.isFinite(n)) return '';
    const rounded = Math.round(n);
    if (rounded < 60) return 'low';
    if (rounded <= 69) return 'mid';
    return 'high';
  };
  const isConfirmedMiss = (miss, t) => {
    if (!miss) return false;
    if (typeof SignalEngine !== 'undefined' && typeof SignalEngine.prerequisitesFor === 'function' && typeof SignalEngine.isConfirmedMissed === 'function') {
      const hasGroups = SignalEngine.prerequisitesFor(t?.gradeKey).hasGroups;
      return !!SignalEngine.isConfirmedMissed(miss, hasGroups, t?.tz);
    }
    return true;
  };
  const eventDateOrder = d => {
    const s = String(d || '').trim();
    if (!s) return Number.MAX_SAFE_INTEGER;
    const dm = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/);
    if (dm) {
      const yr = dm[3].length === 2 ? 2000 + Number(dm[3]) : Number(dm[3]);
      return Date.UTC(yr, Number(dm[2]) - 1, Number(dm[1]));
    }
    const ts = Date.parse(s);
    return Number.isFinite(ts) ? ts : Number.MAX_SAFE_INTEGER;
  };
  const collectSubjectEvents = (students, subjOf, singleGroupMode = false, filterGroupId = '') => {
    const colsMap = new Map();
    const normName = name => (typeof Util !== 'undefined' && typeof Util.norm === 'function'
      ? Util.norm(name || '') : String(name || '').trim().toLowerCase());
    (students || []).forEach(t => {
      const subj = subjOf(t);
      if (!subj) return;
      const rawMap = new Map();
      (subj.events || []).forEach(ev => {
        if (!ev || !ev.key) return;
        if (filterGroupId && ev.groupId && String(ev.groupId) !== String(filterGroupId)) return;
        const hasNum = ev.score != null && ev.score !== '' && Number.isFinite(Number(ev.score));
        if (!hasNum) return;
        rawMap.set(ev.key, {
          key: ev.key,
          eventName: ev.eventName || ev.name || ev.key,
          date: ev.date || '',
          weight: ev.weight,
          score: Number(ev.score),
          confirmedMissed: false
        });
      });
      if (subj.missed && typeof subj.missed.forEach === 'function') {
        subj.missed.forEach((miss, key) => {
          if (!miss) return;
          if (filterGroupId && miss.groupId && String(miss.groupId) !== String(filterGroupId)) return;
          if (!isConfirmedMiss(miss, t)) return;
          const prev = rawMap.get(key);
          if (prev) {
            prev.confirmedMissed = true;
          } else {
            rawMap.set(key, {
              key,
              eventName: miss.eventName || miss.name || key,
              date: miss.date || '',
              weight: miss.weight,
              score: null,
              confirmedMissed: true
            });
          }
        });
      }
      const seenBase = new Map();
      const orderedItems = [...rawMap.values()].sort((a, b) => eventDateOrder(a.date) - eventDateOrder(b.date) || natural(a.eventName, b.eventName) || natural(a.key, b.key));
      orderedItems.forEach(item => {
        let colId = item.key;
        if (!singleGroupMode) {
          const base = normName(item.eventName) || item.key;
          const n = (seenBase.get(base) || 0) + 1;
          seenBase.set(base, n);
          colId = n === 1 ? base : `${base}#${n}`;
        }
        let col = colsMap.get(colId);
        if (!col) {
          const fullName = String(item.eventName || item.key).trim();
          const shortName = fullName.length > 18 ? `${fullName.slice(0, 17).trim()}…` : fullName;
          col = { id: colId, name: fullName, shortName, date: item.date || '', weight: item.weight, byTz: new Map() };
          colsMap.set(colId, col);
        } else {
          if (!col.date && item.date) col.date = item.date;
          if (col.weight == null && item.weight != null) col.weight = item.weight;
        }
        col.byTz.set(t.tz, item);
      });
    });
    return [...colsMap.values()].sort((a, b) => eventDateOrder(a.date) - eventDateOrder(b.date) || natural(a.name, b.name));
  };
  const COL_WIDTH_LIMITS = { min: 56, max: 400 };
  const COL_WIDTH_DEFAULTS = {
    current: 160,
    bagrutMain: 108,
    bagrutSub: 74,
    event: 96,
    prepGroup: 130,
    prepCurrent: 136,
    bagrutExtra: 140,
    bagrutPeek: 160
  };
  const normalizeColWidths = raw => {
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    let count = 0;
    for (const [k, v] of Object.entries(raw)) {
      if (count >= 120) break;
      const key = typeof k === 'string' ? k.trim() : '';
      const num = Number(v);
      if (!key || !Number.isFinite(num)) continue;
      out[key] = Math.round(Math.min(COL_WIDTH_LIMITS.max, Math.max(COL_WIDTH_LIMITS.min, num)));
      count++;
    }
    return out;
  };
  const colWidthOf = (colKey, defaultPx, colWidths) => {
    const raw = colWidths && typeof colWidths === 'object' ? colWidths[colKey] : undefined;
    if (raw != null && raw !== '') {
      const n = Number(raw);
      if (Number.isFinite(n)) return Math.round(Math.min(COL_WIDTH_LIMITS.max, Math.max(COL_WIDTH_LIMITS.min, n)));
    }
    return defaultPx;
  };
  const colResizerHtml = (colKey, defaultPx) =>
    `<span class="tracking-col-resizer" data-tracking-col-resize="${E(colKey)}" data-tracking-col-default="${Number(defaultPx)}" role="separator" aria-orientation="vertical" aria-label="שינוי רוחב עמודה" title="גרור לשינוי רוחב עמודה · לחיצה כפולה לאיפוס"></span>`;
  const buildScrollCols = (defs, colWidths) => {
    let total = 0;
    const html = defs.map(({ key, defPx, cls }) => {
      const w = colWidthOf(key, defPx, colWidths);
      total += w;
      return `<col${cls ? ` class="${cls}"` : ''} data-tracking-col-key="${E(key)}" style="width:${w}px">`;
    }).join('');
    return { html, total };
  };
  const renderEventSubHeader = (ev, sortKey, st, sortState, colKey = '', extraCls = '') => {
    const arrow = st.sort === sortKey ? (st.sortDir === 'desc' ? '▼' : '▲') : '⇅';
    const meta = ev.weight != null && ev.weight !== '' ? `${ev.weight}%` : (ev.date || '');
    const tipParts = [ev.name];
    if (ev.weight != null && ev.weight !== '') tipParts.push(`משקל: ${ev.weight}%`);
    if (ev.date) tipParts.push(`תאריך: ${ev.date}`);
    return `<th class="tracking-event-subth${extraCls ? ` ${extraCls}` : ''}" ${sortState(sortKey)} title="${E(tipParts.join(' · '))}">
      <button type="button" class="tracking-sort tracking-event-subsort" data-tracking-sort="${E(sortKey)}">
        <span class="tracking-event-subname">${E(ev.shortName)}</span>
        ${meta ? `<small class="tracking-event-submeta">${E(meta)}</small>` : ''}
        <span class="tracking-bagrut-sort-arrow" aria-hidden="true">${arrow}</span>
      </button>${colKey ? colResizerHtml(colKey, COL_WIDTH_DEFAULTS.event) : ''}</th>`;
  };
  const renderEventCell = (ev, t, extraCls = '') => {
    const clsSuffix = extraCls ? ` ${extraCls}` : '';
    const item = ev.byTz.get(t.tz);
    if (!item) return `<td class="tracking-grade tracking-event-cell${clsSuffix}"></td>`;
    const tipParts = [ev.name];
    if (item.weight != null && item.weight !== '') tipParts.push(`משקל: ${item.weight}%`);
    if (item.date) tipParts.push(item.date);
    if (item.score != null && Number.isFinite(Number(item.score))) {
      const rounded = Math.round(Number(item.score));
      const tier = scoreTier(item.score);
      const missBadge = rounded === 0 && item.confirmedMissed ? ' <span class="miss-grade">הוחמץ</span>' : '';
      tipParts.push(`ציון: ${rounded}${item.confirmedMissed ? ' · הוחמץ' : ''}`);
      return `<td class="tracking-grade tracking-event-cell${tier ? ` tracking-grade-${tier}` : ''}${clsSuffix}" data-tracking-event-cell="${E(ev.id)}" title="${E(tipParts.join(' · '))}"><span class="sadin-cell-val"><span class="sadin-score">${rounded}</span>${missBadge}</span></td>`;
    }
    if (item.confirmedMissed) {
      tipParts.push('הוחמץ');
      return `<td class="tracking-grade tracking-event-cell tracking-grade-low${clsSuffix}" data-tracking-event-cell="${E(ev.id)}" title="${E(tipParts.join(' · '))}"><span class="miss-grade">הוחמץ</span></td>`;
    }
    return `<td class="tracking-grade tracking-event-cell${clsSuffix}"></td>`;
  };
  const currentGradeTier = (col, row, t) => {
    const subj = col.key === 'avg' ? null : row?.subjects?.get(col.subject);
    const scoreVal = col.key === 'avg' ? row?.overall : subj?.avg;
    const tier = scoreTier(scoreVal);
    if (tier) return tier;
    if (col.key !== 'avg' && scoreVal == null && subjectMissedCount(subj, t) > 0) return 'low';
    return '';
  };
  const subjCurrentTier = (subj, t) => {
    const tier = scoreTier(subj?.avg);
    if (tier) return tier;
    if (subj && subj.avg == null && subjectMissedCount(subj, t) > 0) return 'low';
    return '';
  };
  const bagrutRawFinal = (item, passGrade) => {
    if (!item || item.derived) return { text: '—', fail: false, pass: false, empty: true };
    const raw = String(item.final || '').trim();
    if (!raw) return { text: '—', fail: false, pass: false, empty: true };
    const num = Util.parseScore(raw);
    if (num != null) {
      const fail = Math.round(num) < passGrade;
      return { text: String(Math.round(num)), score: num, fail, pass: !fail, empty: false };
    }
    const c = item.cls || { kind: 'none' };
    if (c.kind === 'pass') return { text: c.exempt ? 'פטור' : 'עבר', fail: false, pass: true, empty: false };
    if (c.kind === 'fail') return { text: c.block ? 'חסם' : 'נכשל', fail: true, pass: false, empty: false };
    return { text: raw, fail: false, pass: false, empty: false };
  };
  const bagrutScoreDisplay = (item, passGrade) => {
    if (!item) return { text: '—', fail: false, pass: false, partialTag: '', empty: true };
    const fin = bagrutRawFinal(item, passGrade);
    if (!fin.empty) return { text: fin.text, score: fin.score, fail: fin.fail, pass: fin.pass, partialTag: '', empty: false };
    const rawExam = String(item.exam || '').trim();
    if (rawExam) {
      const num = Util.parseScore(rawExam);
      const fail = num != null ? Math.round(num) < passGrade : !!(item.cls && item.cls.kind === 'fail');
      const pass = !fail && (num != null || !!(item.cls && item.cls.kind === 'pass'));
      return { text: num != null ? String(Math.round(num)) : rawExam, score: num, fail, pass, partialTag: 'בחינה', empty: false };
    }
    const rawSub = String(item.submission || '').trim();
    if (rawSub) {
      const num = Util.parseScore(rawSub);
      const fail = num != null ? Math.round(num) < passGrade : !!(item.cls && item.cls.kind === 'fail');
      const pass = !fail && (num != null || !!(item.cls && item.cls.kind === 'pass'));
      return { text: num != null ? String(Math.round(num)) : rawSub, score: num, fail, pass, partialTag: 'הגשה', empty: false };
    }
    return { text: '—', fail: false, pass: false, partialTag: '', empty: true };
  };
  const bagrutSortValue = (tz, colCode, item, passGrade, subField = '') => {
    if (!item || isColIgnored(tz, colCode, item)) return null;
    if (subField === 'submission' || subField === 'exam') {
      const raw = String(item[subField] || '').trim();
      if (!raw) return null;
      const num = Util.parseScore(raw);
      return num != null ? num : null;
    }
    const d = subField === 'final' ? bagrutRawFinal(item, passGrade) : bagrutScoreDisplay(item, passGrade);
    if (d.empty) return null;
    if (d.score != null) return d.score;
    if (d.fail) return -1;
    if (d.pass) return 101;
    return null;
  };
  const bagrutTip = item => {
    if (!item) return '';
    const parts = [item.fullName ? `${item.fullName} (${item.code})` : (item.shortLabel || `שאלון ${item.code}`)];
    if (item.submission) parts.push(`הגשה: ${item.submission}`);
    if (item.exam) parts.push(`בחינה: ${item.exam}`);
    if (!item.derived && item.final) parts.push(`סופי: ${item.final}`);
    if (item.moed) parts.push(`מועד: ${item.moed}`);
    return parts.join(' · ');
  };
  const IGNORED_TIP = 'סומן כלא רלוונטי למסלול · לחץ להחזרה';
  const bagrutChip = (item, passGrade, tz = '', interactive = false) => {
    const d = bagrutScoreDisplay(item, passGrade);
    const val = d.partialTag ? `${d.text} (${d.partialTag})` : d.text;
    const ignored = tz ? isCodeIgnored(tz, item.code) : false;
    const stateCls = ignored ? ' tracking-bagrut-chip-ignored'
      : d.fail ? ' tracking-bagrut-chip-fail'
      : (!d.partialTag && d.pass ? ' tracking-bagrut-chip-pass' : '');
    const cls = `tracking-bagrut-chip${stateCls}`;
    const tip = ignored ? IGNORED_TIP : (interactive ? `${bagrutTip(item)} · לחץ לסימון כלא רלוונטי למסלול` : bagrutTip(item));
    if (interactive && tz) {
      return `<button type="button" class="${cls}" data-tracking-ignore-code="${E(item.code)}" data-tz="${E(tz)}" aria-pressed="${ignored}" title="${E(tip)}">${E(item.code)} · ${E(val)}</button>`;
    }
    return `<span class="${cls}" title="${E(tip)}">${E(item.code)} · ${E(val)}</span>`;
  };
  const renderBagrutMainColHeader = (col, expandedSet, hasExpandedAny, st, sortState) => {
    const isExp = expandedSet.has(col.code);
    const spanAttr = isExp ? ' colspan="3"' : (hasExpandedAny ? ' rowspan="2"' : '');
    const grpCls = ` tracking-bagrut-grp-${(col.groupIndex || 0) % 2}`;
    const lvlStartCls = col.levelStart ? ' tracking-level-start' : '';
    const subjStartCls = col.subjectStart ? ' tracking-subject-start' : '';
    const blkStartCls = col.blockStart ? ' tracking-block-start' : '';
    const altNote = col.altCodes && col.altCodes.length ? ` · כולל חלופיים: ${col.altCodes.join(', ')}` : '';
    const sortKey = `bagrut:${col.code}`;
    const arrow = st.sort === sortKey ? (st.sortDir === 'desc' ? '▼' : '▲') : '⇅';
    const sortTip = `${col.fullName || col.shortLabel} (${col.code})${altNote} · לחיצה למיון`;
    const expandTip = `${isExp ? 'קיפול' : 'פירוט הגשה / בחינה / סופי'} (${col.code})`;
    const levelChipHtml = col.levelBadge ? `<span class="tracking-level-chip tracking-col-level-chip">${E(col.levelBadge)}</span>` : '';
    return `<th class="tracking-bagrut-th${grpCls}${lvlStartCls}${subjStartCls}${blkStartCls}${isExp ? ' tracking-bagrut-th-expanded' : ''}"${spanAttr} data-tracking-bagrut-col="${E(col.code)}" ${sortState(sortKey)}>
      <div class="tracking-bagrut-col-head">
        ${levelChipHtml}
        <button type="button" class="tracking-bagrut-sort-btn" data-tracking-sort="${E(sortKey)}" title="${E(sortTip)}">
          <span class="tracking-bagrut-col-title">${E(col.code)}${col.roleLabel ? ` <span class="tracking-bagrut-role${col.isInternal30 ? ' tracking-bagrut-30' : ''}">${E(col.roleLabel)}</span>` : ''}</span>
          <span class="tracking-bagrut-sort-arrow" aria-hidden="true">${arrow}</span>
        </button>
        <div class="tracking-bagrut-col-meta">
          <span class="tracking-bagrut-count">${col.count}/${col.relevantTotal}</span>
          <button type="button" class="tracking-bagrut-expand-btn" data-tracking-bagrut-expand="${E(col.code)}" aria-expanded="${isExp}" aria-label="${E(expandTip)}" title="${E(expandTip)}">${isExp ? '▾' : '▸'}</button>
        </div>
      </div>${isExp ? '' : colResizerHtml(`bagrut:${col.code}`, COL_WIDTH_DEFAULTS.bagrutMain)}</th>`;
  };
  const renderBagrutSubHeaders = (cols, expandedSet, st, sortState) => {
    const subBtn = (code, field, label) => {
      const key = `bagrutSub:${code}:${field}`;
      const arrow = st.sort === key ? (st.sortDir === 'desc' ? '▼' : '▲') : '⇅';
      return `<button type="button" class="tracking-sort tracking-bagrut-subsort" data-tracking-sort="${E(key)}">${label} <span aria-hidden="true">${arrow}</span></button>`;
    };
    return `<tr>${cols.filter(col => expandedSet.has(col.code)).map(col => {
      const grpCls = ` tracking-bagrut-grp-${(col.groupIndex || 0) % 2}`;
      const lvlStartCls = col.levelStart ? ' tracking-level-start' : '';
      const subjStartCls = col.subjectStart ? ' tracking-subject-start' : '';
      const blkStartCls = col.blockStart ? ' tracking-block-start' : '';
      return `<th class="tracking-bagrut-subth${grpCls}${lvlStartCls}${subjStartCls}${blkStartCls}" ${sortState(`bagrutSub:${col.code}:submission`)}>${subBtn(col.code, 'submission', 'הגשה')}${colResizerHtml(`bagrutSub:${col.code}:submission`, COL_WIDTH_DEFAULTS.bagrutSub)}</th>` +
        `<th class="tracking-bagrut-subth${grpCls}" ${sortState(`bagrutSub:${col.code}:exam`)}>${subBtn(col.code, 'exam', 'בחינה')}${colResizerHtml(`bagrutSub:${col.code}:exam`, COL_WIDTH_DEFAULTS.bagrutSub)}</th>` +
        `<th class="tracking-bagrut-subth${grpCls}" ${sortState(`bagrutSub:${col.code}:final`)}>${subBtn(col.code, 'final', 'סופי')}${colResizerHtml(`bagrutSub:${col.code}:final`, COL_WIDTH_DEFAULTS.bagrutSub)}</th>`;
    }).join('')}</tr>`;
  };
  const renderBagrutMainColCell = (col, item, t, expandedSet, passGrade) => {
    const d = bagrutScoreDisplay(item, passGrade);
    const rawFin = bagrutRawFinal(item, passGrade);
    const ignored = isColIgnored(t.tz, col.code, item);
    const grpCls = ` tracking-bagrut-grp-${(col.groupIndex || 0) % 2}`;
    const lvlStartCls = col.levelStart ? ' tracking-level-start' : '';
    const subjStartCls = col.subjectStart ? ' tracking-subject-start' : '';
    const blkStartCls = col.blockStart ? ' tracking-block-start' : '';
    const emptyIgnored = ignored && d.empty;
    const ignCls = ignored ? ` tracking-bagrut-ignored${emptyIgnored ? ' tracking-bagrut-ignored-empty-cell' : ''}` : '';
    const isAlt = !!(item && item.code && item.code !== col.code);
    const altAttr = isAlt ? ` data-tracking-alt-code="${E(item.code)}"` : '';
    const altTag = isAlt ? ` <small class="tracking-bagrut-alt">${E(item.altLabel || item.code)}</small>` : '';
    const isVault = !!(item && item.fromVault30);
    const vaultCls = !ignored && isVault ? ' vault30-mark' : '';
    const vaultTip = isVault && typeof Vault30 !== 'undefined' ? Vault30.tooltip(item.vaultNote) : '';
    const tip = ignored ? IGNORED_TIP
      : isVault ? `${vaultTip} · לחץ לסימון כלא רלוונטי למסלול`
      : (!item || d.empty) ? 'אין ציון · לחץ לסימון כלא רלוונטי למסלול'
      : `${bagrutTip(item)} · לחץ לסימון כלא רלוונטי למסלול`;
    const wrapBtn = (content, extraCls = '') => `<button type="button" class="tracking-bagrut-score-btn${ignored ? ' is-ignored' : ''}${extraCls ? ` ${extraCls}` : ''}" data-tracking-ignore-code="${E(col.code)}"${altAttr} data-tz="${E(t.tz)}" aria-pressed="${ignored}" title="${E(tip)}">${content}</button>`;
    if (expandedSet.has(col.code)) {
      const subNum = item && item.submission ? Util.parseScore(item.submission) : null;
      const exmNum = item && item.exam ? Util.parseScore(item.exam) : null;
      const subFailCls = !ignored && subNum != null && Math.round(subNum) < passGrade ? ' tracking-bagrut-fail' : '';
      const exmFailCls = !ignored && exmNum != null && Math.round(exmNum) < passGrade ? ' tracking-bagrut-fail' : '';
      const sub = item && item.submission ? E(item.submission) : '';
      const exm = item && item.exam ? E(item.exam) : '';
      const finText = rawFin.empty
        ? (emptyIgnored ? '<span class="tracking-bagrut-ignored-empty">לא רלוונטי</span>' : '')
        : `${E(rawFin.text)}${altTag}`;
      const moed = item && item.moed ? `<small class="tracking-bagrut-moed">${E(item.moed)}</small>` : '';
      const finStateCls = ignored ? '' : isVault ? vaultCls : rawFin.fail ? ' tracking-bagrut-fail' : rawFin.pass ? ' tracking-bagrut-pass' : '';
      return `<td class="tracking-grade tracking-bagrut-sub${grpCls}${lvlStartCls}${subjStartCls}${blkStartCls}${ignCls}${subFailCls}" title="${E(tip)}">${wrapBtn(sub, !item ? 'is-empty' : '')}</td>` +
        `<td class="tracking-grade tracking-bagrut-sub${grpCls}${ignCls}${exmFailCls}" title="${E(tip)}">${wrapBtn(exm, !item ? 'is-empty' : '')}</td>` +
        `<td class="tracking-grade tracking-bagrut-sub tracking-bagrut-sub-final${grpCls}${ignCls}${finStateCls}" title="${E(tip)}">${wrapBtn(`${finText}${moed}`, emptyIgnored ? 'is-ignored-empty' : !item ? 'is-empty' : '')}</td>`;
    }
    const cellText = d.empty
      ? wrapBtn(ignored ? '<span class="tracking-bagrut-ignored-empty">לא רלוונטי</span>' : '', ignored ? 'is-ignored-empty' : 'is-empty')
      : wrapBtn(`${E(d.text)}${d.partialTag ? ` <small class="tracking-bagrut-subtag">${E(d.partialTag)}</small>` : ''}${altTag}`);
    const stateCls = ignored ? '' : isVault ? vaultCls : d.fail ? ' tracking-bagrut-fail' : (!d.partialTag && d.pass ? ' tracking-bagrut-pass' : '');
    return `<td class="tracking-grade tracking-bagrut-cell${grpCls}${lvlStartCls}${subjStartCls}${blkStartCls}${ignCls}${stateCls}" data-tracking-bagrut-cell="${E(col.code)}" title="${E(tip)}">${cellText}</td>`;
  };
  const resolveGroupLevel = (group, members, subjDef, snapshot) => {
    if (!subjDef || !subjDef.variableUnits) return '';
    const valid = ['3', '4', '5'];
    if (group && group.units && valid.includes(String(group.units).trim())) return String(group.units).trim();
    const text = `${group?.subject || ''} ${group?.groupName || ''} ${group?.name || ''}`;
    const mUnits = text.match(/([345])\s*יח["״׳']?ל?/) || text.match(/רמה\s*([345])/);
    if (mUnits && valid.includes(mUnits[1])) return mUnits[1];
    // Infer from majority of group members' Bagrut scores (level-unique codes or levelChoice)
    const codeLevels = new Map();
    Object.entries(subjDef.levels || {}).forEach(([lv, comps]) => {
      const active = (comps || []).filter(c => c && c.enabled !== false);
      active.forEach(c => (c.codes || []).forEach(raw => {
        const code = Util.normQuestionnaireCode(raw);
        if (!code) return;
        if (!codeLevels.has(code)) codeLevels.set(code, new Set());
        codeLevels.get(code).add(String(lv));
      }));
    });
    const uniqueCodeToLevel = new Map();
    codeLevels.forEach((lvSet, code) => {
      if (lvSet.size === 1) uniqueCodeToLevel.set(code, [...lvSet][0]);
    });
    const votes = new Map();
    let totalVotes = 0;
    (members || []).forEach(tz => {
      let lv = '';
      const rec = snapshot && snapshot.trainees ? snapshot.trainees.get(tz) : null;
      if (rec && rec.byCode) {
        const hitLevels = new Set();
        rec.byCode.forEach((_, code) => {
          if (uniqueCodeToLevel.has(code)) hitLevels.add(uniqueCodeToLevel.get(code));
        });
        if (hitLevels.size === 1) lv = [...hitLevels][0];
        else if (hitLevels.size > 1) lv = [...hitLevels].sort((a, b) => Number(b) - Number(a))[0];
      }
      if (!lv && typeof BagrutFacts !== 'undefined' && typeof BagrutFacts.levelChoice === 'function') {
        const choice = BagrutFacts.levelChoice(tz, subjDef);
        if (choice && (choice.source === 'questionnaires' || choice.source === 'manual') && valid.includes(String(choice.level))) {
          lv = String(choice.level);
        }
      }
      if (lv && valid.includes(lv)) {
        votes.set(lv, (votes.get(lv) || 0) + 1);
        totalVotes++;
      }
    });
    if (totalVotes > 0) {
      const sorted = [...votes.entries()].sort((a, b) => b[1] - a[1] || Number(a[0]) - Number(b[0]));
      if (sorted[0][1] > totalVotes / 2) return sorted[0][0];
    }
    return '';
  };
  // Keep unsent text and open histories stable when another record changes.
  function preserve(host, render) {
    if (!host) return render();
    const controlKey = el => {
      const surface = el.closest('[data-tracking-profile]') ? 'profile' : 'list';
      if (el.dataset.trackingInput) return `${surface}:input:${el.dataset.trackingInput}`;
      if (el.dataset.trackingTagInput) return `${surface}:tag-input:${el.dataset.trackingTagScope || ''}:${el.dataset.trackingTagInput}`;
      if (el.dataset.trackingField) return `field:${el.dataset.trackingField}`;
      if (el.hasAttribute('data-tracking-status-cycle')) return `${surface}:status:${el.dataset.tz}`;
      if (el.dataset.trackingStatus) return `${surface}:status:${el.dataset.tz}:${el.dataset.trackingStatus}`;
      if (el.dataset.trackingFilter) return `filter:${el.dataset.trackingFilter}`;
      if (el.dataset.trackingTagFilter !== undefined) return `tagfilter:${el.dataset.trackingTagFilter}`;
      if (el.dataset.trackingBack !== undefined) return 'back';
      if (el.dataset.trackingFullscreen !== undefined) return 'fullscreen';
      if (el.dataset.trackingViewMode) return `vmode:${el.dataset.trackingViewMode}`;
      if (el.dataset.trackingPrepSubject) return `psubj:${el.dataset.trackingPrepSubject}`;
      if (el.dataset.trackingPrepLevel) return `plevel:${el.dataset.trackingPrepLevel}`;
      if (el.dataset.trackingPrepMajor !== undefined) return 'pmajor';
      if (el.dataset.trackingPrepGroup) return `pgrp:${el.dataset.trackingPrepGroup}`;
      if (el.dataset.trackingPrepGroupSelect !== undefined) return 'pgrpsel';
      if (el.dataset.trackingPrepGroupStep) return `pgrpstep:${el.dataset.trackingPrepGroupStep}`;
      if (el.dataset.trackingPrepFilter) return `pfilt:${el.dataset.trackingPrepFilter}`;
      if (el.dataset.trackingPrepCurrent !== undefined) return 'pcurr';
      if (el.dataset.trackingPrepCurrentExpand !== undefined) return 'pcurrexp';
      if (el.dataset.trackingCurrentExpand) return `cexp:${el.dataset.trackingCurrentExpand}`;
      if (el.dataset.trackingToggleSparse !== undefined) return 'sparse';
      if (el.dataset.trackingHideCol) return `hidecol:${el.dataset.trackingHideCol}`;
      if (el.dataset.trackingUnhideCol) return `unhidecol:${el.dataset.trackingUnhideCol}`;
      if (el.dataset.trackingUnhideAll !== undefined) return 'unhideall';
      if (el.dataset.trackingResetWidths !== undefined) return 'resetwidths';
      if (el.dataset.trackingSort) return `sort:${el.dataset.trackingSort}`;
      if (el.dataset.trackingMode) return `mode:${el.dataset.trackingMode}`;
      if (el.dataset.trackingBagrutLens) return `blens:${el.dataset.trackingBagrutLens}`;
      if (el.dataset.trackingBagrutLevel) return `blevel:${el.dataset.trackingBagrutLevel}`;
      if (el.dataset.trackingBagrutMajor !== undefined) return 'bmajor';
      if (el.dataset.trackingBagrutExpand) return `bexp:${el.dataset.trackingBagrutExpand}`;
      if (el.dataset.trackingIgnoreCode) return `ign:${el.dataset.tz}:${el.dataset.trackingIgnoreCode}`;
      return '';
    };
    const drafts = new Map([...host.querySelectorAll('[data-tracking-input], [data-tracking-tag-input]')].map(el => [controlKey(el), el.value]));
    const opened = new Set([...host.querySelectorAll('[data-tracking-details][open]')].map(el => el.dataset.trackingDetails));
    const active = document.activeElement;
    const focus = active && host.contains(active) && controlKey(active) ? {
      key: controlKey(active),
      start: active.selectionStart, end: active.selectionEnd
    } : null;
    const scroll = host.querySelector('.tracking-scroll'), scrollLeft = scroll?.scrollLeft, scrollTop = scroll?.scrollTop;
    render();
    host.querySelectorAll('[data-tracking-input], [data-tracking-tag-input]').forEach(el => { if (drafts.has(controlKey(el))) el.value = drafts.get(controlKey(el)); });
    host.querySelectorAll('[data-tracking-details]').forEach(el => { el.open = opened.has(el.dataset.trackingDetails); });
    const next = focus && [...host.querySelectorAll('[data-tracking-input], [data-tracking-tag-input], [data-tracking-field], [data-tracking-status], [data-tracking-filter], [data-tracking-tag-filter], [data-tracking-back], [data-tracking-fullscreen], [data-tracking-view-mode], [data-tracking-prep-subject], [data-tracking-prep-level], [data-tracking-prep-major], [data-tracking-prep-group], [data-tracking-prep-group-select], [data-tracking-prep-group-step], [data-tracking-prep-filter], [data-tracking-prep-current], [data-tracking-prep-current-expand], [data-tracking-current-expand], [data-tracking-toggle-sparse], [data-tracking-hide-col], [data-tracking-unhide-col], [data-tracking-unhide-all], [data-tracking-reset-widths], [data-tracking-sort], [data-tracking-mode], [data-tracking-bagrut-lens], [data-tracking-bagrut-level], [data-tracking-bagrut-major], [data-tracking-bagrut-expand], [data-tracking-ignore-code]')].find(el => controlKey(el) === focus.key);
    if (next) { next.focus({ preventScroll: true }); if (next.type === 'text' || next.type === 'search') next.setSelectionRange(focus.start, focus.end); }
    const nextScroll = host.querySelector('.tracking-scroll');
    if (nextScroll && scroll) { nextScroll.scrollLeft = scrollLeft; nextScroll.scrollTop = scrollTop; }
  }
  const replace = (host, html, beforeRestore) => preserve(host, () => {
    host.innerHTML = html;
    if (beforeRestore) beforeRestore();
  });
  const columnOrderKey = 'sd.tracking.columns.v1';
  const pinnedWidthKey = 'sd.tracking.pinnedWidth.v1';
  const layoutCacheKey = 'sd.tracking.layout.v1';
  const readLayoutStore = () => {
    if (typeof CloudSync !== 'undefined' && typeof CloudSync.trackingLayout === 'function') {
      return CloudSync.trackingLayout() || { grades: {}, pinnedWidth: null };
    }
    try {
      const cached = typeof Config !== 'undefined' && typeof Config._read === 'function'
        ? Config._read(layoutCacheKey)
        : JSON.parse(localStorage.getItem(layoutCacheKey) || 'null');
      if (cached && typeof cached === 'object') return { grades: cached.grades || {}, pinnedWidth: cached.pinnedWidth || null };
    } catch (e) { /* noop */ }
    return { grades: {}, pinnedWidth: null };
  };
  const writeLocalLayoutGrade = (grade, gradeLayout) => {
    if (typeof CloudSync !== 'undefined' && typeof CloudSync.saveTrackingGradeLayout === 'function') {
      return CloudSync.saveTrackingGradeLayout(grade, gradeLayout);
    }
    const store = readLayoutStore();
    const next = { grades: { ...(store.grades || {}), [grade]: gradeLayout }, pinnedWidth: store.pinnedWidth || null, updatedAt: Date.now() };
    if (typeof Config !== 'undefined' && typeof Config._write === 'function') Config._write(layoutCacheKey, next);
    else { try { localStorage.setItem(layoutCacheKey, JSON.stringify(next)); } catch (e) { /* noop */ } }
    return true;
  };
  const PIN_DEFAULTS = { nameWidth: 168, minName: 120, notesWidth: 78, minNotes: 68, maxNotes: 340 };
  const PIN_LIMITS = { minName: 120, maxName: 340, minNotes: 68, maxNotes: 360 };
  let lastResizeEnd = 0;
  const computePinnedWidths = (startName, startNotes, delta) => {
    const anchorName = startName > PIN_DEFAULTS.nameWidth ? Math.min(PIN_LIMITS.maxName, startName) : PIN_DEFAULTS.nameWidth;
    const minTotal = PIN_DEFAULTS.minName + PIN_DEFAULTS.minNotes;
    const maxTotal = anchorName + PIN_DEFAULTS.maxNotes;
    const total = Math.max(minTotal, Math.min(maxTotal, Math.round(startName + startNotes + delta)));
    if (total >= anchorName + PIN_DEFAULTS.minNotes) {
      return { nameWidth: anchorName, notesWidth: total - anchorName };
    }
    return { nameWidth: total - PIN_DEFAULTS.minNotes, notesWidth: PIN_DEFAULTS.minNotes };
  };
  const pinResizerHtml = '<span class="tracking-pin-resizer" data-tracking-pin-resize role="separator" aria-orientation="vertical" aria-label="שינוי רוחב הפאנל הימני" title="גרור לשינוי רוחב הפאנל הימני · לחיצה כפולה לאיפוס"></span>';
  const pinNameResizerHtml = '<span class="tracking-pin-resizer tracking-pin-name-resizer" data-tracking-pin-name-resize role="separator" aria-orientation="vertical" aria-label="שינוי רוחב עמודת חניך" title="גרור לשינוי רוחב עמודת חניך · לחיצה כפולה לאיפוס"></span>';
  const clearDropIndicators = () => document.querySelectorAll('#trackingRoot .tracking-drop-before, #trackingRoot .tracking-drop-after')
    .forEach(el => el.classList.remove('tracking-drop-before', 'tracking-drop-after'));
  window.TrackingView = {
    traffic, nextTrafficStatus, TRAFFIC_CYCLE, notesCell, preserve, resolveGrade, traineeTags, isCodeIgnored, computePinnedWidths, resolveGroupLevel, colWidthOf, activeStatusFilters, getCurrentGradeSortKey, compareCurrentGradeRows, PIN_DEFAULTS, PIN_LIMITS, COL_WIDTH_DEFAULTS, COL_WIDTH_LIMITS,
    loadPinnedWidth(app, force = false) {
      if (!force && app._trackingPinnedLoaded) return app._trackingPinnedWidth || { nameWidth: PIN_DEFAULTS.nameWidth, notesWidth: PIN_DEFAULTS.notesWidth };
      app._trackingPinnedLoaded = true;
      app._trackingPinnedWidth = { nameWidth: PIN_DEFAULTS.nameWidth, notesWidth: PIN_DEFAULTS.notesWidth };
      try {
        const store = readLayoutStore();
        const fromLayout = store && store.pinnedWidth;
        if (fromLayout && typeof fromLayout === 'object' && Number.isFinite(Number(fromLayout.nameWidth)) && Number.isFinite(Number(fromLayout.notesWidth))) {
          app._trackingPinnedWidth = {
            nameWidth: Math.max(PIN_LIMITS.minName, Math.min(PIN_LIMITS.maxName, Math.round(Number(fromLayout.nameWidth)))),
            notesWidth: Math.max(PIN_LIMITS.minNotes, Math.min(PIN_LIMITS.maxNotes, Math.round(Number(fromLayout.notesWidth))))
          };
          return app._trackingPinnedWidth;
        }
        const raw = localStorage.getItem(pinnedWidthKey);
        if (!raw) return app._trackingPinnedWidth;
        const parsed = JSON.parse(raw);
        if (parsed == null) return app._trackingPinnedWidth;
        if (typeof parsed !== 'object') throw new Error('רוחב הפאנל השמור אינו תקין.');
        const nw = Number(parsed.nameWidth), ntw = Number(parsed.notesWidth);
        if (!Number.isFinite(nw) || !Number.isFinite(ntw)) throw new Error('ערכי רוחב הפאנל השמורים אינם תקינים.');
        app._trackingPinnedWidth = {
          nameWidth: Math.max(PIN_LIMITS.minName, Math.min(PIN_LIMITS.maxName, Math.round(nw))),
          notesWidth: Math.max(PIN_LIMITS.minNotes, Math.min(PIN_LIMITS.maxNotes, Math.round(ntw)))
        };
      } catch (error) {
        console.warn('tracking pinned width', error);
      }
      return app._trackingPinnedWidth;
    },
    savePinnedWidth(app, widths, opts = {}) {
      const clean = {
        nameWidth: Math.max(PIN_LIMITS.minName, Math.min(PIN_LIMITS.maxName, Math.round(widths.nameWidth))),
        notesWidth: Math.max(PIN_LIMITS.minNotes, Math.min(PIN_LIMITS.maxNotes, Math.round(widths.notesWidth)))
      };
      const isDefault = clean.nameWidth === PIN_DEFAULTS.nameWidth && clean.notesWidth === PIN_DEFAULTS.notesWidth;
      const saved = Config._write(pinnedWidthKey, isDefault ? null : clean);
      if (!saved.ok) { app.toast(saved.error, 'error'); return false; }
      app._trackingPinnedLoaded = true;
      app._trackingPinnedWidth = clean;
      if (typeof CloudSync !== 'undefined' && typeof CloudSync.saveTrackingPinnedWidth === 'function') {
        CloudSync.saveTrackingPinnedWidth(clean, opts);
      } else {
        const store = readLayoutStore();
        const next = { grades: { ...(store.grades || {}) }, pinnedWidth: clean, updatedAt: Date.now() };
        Config._write(layoutCacheKey, next);
      }
      return true;
    },
    applyPinnedWidth(app) {
      const scroll = document.querySelector('#trackingRoot .tracking-scroll');
      if (!scroll) return;
      const w = this.loadPinnedWidth(app);
      if (w.nameWidth !== PIN_DEFAULTS.nameWidth) scroll.style.setProperty('--tracking-name-width', `${w.nameWidth}px`);
      else scroll.style.removeProperty('--tracking-name-width');
      if (w.notesWidth !== PIN_DEFAULTS.notesWidth) scroll.style.setProperty('--tracking-notes-width', `${w.notesWidth}px`);
      else scroll.style.removeProperty('--tracking-notes-width');
    },
    loadGradeLayout(app, grade, force = false) {
      const st = app.state.tracking;
      if (!st || st.origin === 'weakness') return;
      const switchedGrade = !!(app._trackingLoadedGrade && app._trackingLoadedGrade !== grade);
      if (!force && app._trackingLoadedGrade === grade) return;
      const store = readLayoutStore();
      const savedGrade = store && store.grades && store.grades[grade];
      if (savedGrade && typeof savedGrade === 'object') {
        const colOrder = [...new Set((Array.isArray(savedGrade.columnOrder) ? savedGrade.columnOrder : [])
          .filter(k => typeof k === 'string' && (k === 'avg' || k.startsWith('subj:'))))];
        const hidden = [...new Set((Array.isArray(savedGrade.hiddenCols) ? savedGrade.hiddenCols : [])
          .filter(k => typeof k === 'string' && k.startsWith('subj:')))];
        st.columnOrder = colOrder.slice();
        st.hiddenCols = hidden.slice();
        if (viewModeOf(st) !== 'subjectPrep' && modeOf(st) !== 'combined') {
          st.sort = typeof savedGrade.sort === 'string' && savedGrade.sort ? savedGrade.sort : 'class';
          st.sortDir = savedGrade.sortDir === 'desc' ? 'desc' : 'asc';
        }
        st.showSparseCurrent = !!savedGrade.showSparseCurrent;
        st.combinedOrder = Array.isArray(savedGrade.combinedOrder) ? savedGrade.combinedOrder.slice() : [];
        st.combinedHiddenCurrent = Array.isArray(savedGrade.combinedHiddenCurrent) ? savedGrade.combinedHiddenCurrent.slice() : [];
        st.combinedManualDown = Array.isArray(savedGrade.combinedManualDown) ? savedGrade.combinedManualDown.slice() : [];
        st.combinedManualUp = Array.isArray(savedGrade.combinedManualUp) ? savedGrade.combinedManualUp.slice() : [];
        st.combinedColWidths = (savedGrade.combinedColWidths && typeof savedGrade.combinedColWidths === 'object' && !Array.isArray(savedGrade.combinedColWidths)) ? { ...savedGrade.combinedColWidths } : {};
        st.combinedSplitPx = (typeof savedGrade.combinedSplitPx === 'number' && Number.isFinite(savedGrade.combinedSplitPx) && savedGrade.combinedSplitPx > 0) ? savedGrade.combinedSplitPx : null;
        st.combinedSubjectLights = {};
        if (savedGrade.combinedSubjectLights && typeof savedGrade.combinedSubjectLights === 'object' && !Array.isArray(savedGrade.combinedSubjectLights)) {
          Object.entries(savedGrade.combinedSubjectLights).forEach(([tz, m]) => {
            if (m && typeof m === 'object' && !Array.isArray(m)) st.combinedSubjectLights[tz] = { ...m };
          });
        }
        st.colWidths = normalizeColWidths(savedGrade.colWidths);
        app._trackingSavedColumns = colOrder.slice();
        app._trackingColumnsLoaded = true;
      } else if (force || switchedGrade) {
        st.columnOrder = [];
        st.hiddenCols = [];
        if (viewModeOf(st) !== 'subjectPrep' && modeOf(st) !== 'combined') {
          st.sort = 'class';
          st.sortDir = 'asc';
        }
        st.showSparseCurrent = false;
        st.combinedOrder = [];
        st.combinedHiddenCurrent = [];
        st.combinedManualDown = [];
        st.combinedManualUp = [];
        st.combinedColWidths = {};
        st.combinedSplitPx = null;
        st.combinedSubjectLights = {};
        st.colWidths = {};
        app._trackingSavedColumns = [];
        app._trackingColumnsLoaded = true;
      } else {
        this.loadColumnOrder(app);
        if (!Array.isArray(st.hiddenCols)) st.hiddenCols = [];
        if (!st.colWidths || typeof st.colWidths !== 'object' || Array.isArray(st.colWidths)) st.colWidths = {};
      }
      app._trackingLoadedGrade = grade;
    },
    saveGradeLayout(app, grade, opts = {}) {
      const st = app.state.tracking;
      if (!st || st.origin === 'weakness' || !Util.GRADE_KEYS.includes(grade)) return false;
      const layout = {
        columnOrder: [...new Set((st.columnOrder || []).filter(k => typeof k === 'string' && (k === 'avg' || k.startsWith('subj:'))))],
        hiddenCols: [...new Set((st.hiddenCols || []).filter(k => typeof k === 'string' && k.startsWith('subj:')))],
        sort: (viewModeOf(st) === 'subjectPrep' || modeOf(st) === 'combined') ? (readLayoutStore().grades?.[grade]?.sort || 'class') : (st.sort || 'class'),
        sortDir: (viewModeOf(st) === 'subjectPrep' || modeOf(st) === 'combined') ? (readLayoutStore().grades?.[grade]?.sortDir || 'asc') : (st.sortDir === 'desc' ? 'desc' : 'asc'),
        showSparseCurrent: !!st.showSparseCurrent,
        colWidths: normalizeColWidths(st.colWidths),
        ...(Array.isArray(st.combinedOrder) ? { combinedOrder: st.combinedOrder.slice() } : {}),
        ...(Array.isArray(st.combinedHiddenCurrent) ? { combinedHiddenCurrent: st.combinedHiddenCurrent.slice() } : {}),
        ...(Array.isArray(st.combinedManualDown) ? { combinedManualDown: st.combinedManualDown.slice() } : {}),
        ...(Array.isArray(st.combinedManualUp) ? { combinedManualUp: st.combinedManualUp.slice() } : {}),
        ...(st.combinedColWidths && typeof st.combinedColWidths === 'object' ? { combinedColWidths: { ...st.combinedColWidths } } : {}),
        ...('combinedSplitPx' in st ? { combinedSplitPx: st.combinedSplitPx } : {}),
        ...(st.combinedSubjectLights && typeof st.combinedSubjectLights === 'object' && !Array.isArray(st.combinedSubjectLights) ? { combinedSubjectLights: st.combinedSubjectLights } : {})
      };
      if (typeof CloudSync !== 'undefined' && typeof CloudSync.saveTrackingGradeLayout === 'function') {
        CloudSync.saveTrackingGradeLayout(grade, layout, opts);
      } else {
        writeLocalLayoutGrade(grade, layout);
      }
      return true;
    },
    setColWidth(app, colKey, widthPx, opts = {}) {
      const st = app.state.tracking;
      const key = typeof colKey === 'string' ? colKey.trim() : '';
      const num = Number(widthPx);
      if (!st || !key || !Number.isFinite(num)) return false;
      const clamped = Math.round(Math.min(COL_WIDTH_LIMITS.max, Math.max(COL_WIDTH_LIMITS.min, num)));
      st.colWidths = normalizeColWidths({ ...(st.colWidths || {}), [key]: clamped });
      if (st.origin !== 'weakness') {
        const grade = resolveGrade(app.state.filters?.grade, roster());
        this.saveGradeLayout(app, grade, opts);
      }
      return true;
    },
    resetColWidth(app, colKey, opts = { immediate: true }) {
      const st = app.state.tracking;
      const key = typeof colKey === 'string' ? colKey.trim() : '';
      if (!st || !key || !st.colWidths || !(key in st.colWidths)) return false;
      const next = { ...st.colWidths };
      delete next[key];
      st.colWidths = next;
      if (st.origin !== 'weakness') {
        const grade = resolveGrade(app.state.filters?.grade, roster());
        this.saveGradeLayout(app, grade, opts);
      }
      return true;
    },
    resetColWidths(app, opts = { immediate: true }) {
      const st = app.state.tracking;
      if (!st) return false;
      st.colWidths = {};
      if (st.origin !== 'weakness') {
        const grade = resolveGrade(app.state.filters?.grade, roster());
        this.saveGradeLayout(app, grade, opts);
      }
      return true;
    },
    loadColumnOrder(app) {
      if (app._trackingColumnsLoaded) return;
      app._trackingColumnsLoaded = true;
      app._trackingSavedColumns = [];
      try {
        const raw = localStorage.getItem(columnOrderKey), saved = raw ? JSON.parse(raw) : [];
        if (!Array.isArray(saved) || saved.some(key => typeof key !== 'string' || (key !== 'avg' && !key.startsWith('subj:')))) {
          throw new Error('סדר העמודות השמור אינו תקין.');
        }
        app._trackingSavedColumns = [...new Set(saved)];
        if (saved.length) app.state.tracking.columnOrder = app._trackingSavedColumns.slice();
      } catch (error) {
        console.warn('tracking column order', error);
        app.toast(`לא ניתן לטעון את סדר העמודות: ${error.message}`, 'warn');
      }
    },
    saveColumnOrder(app, keys, opts = {}) {
      const saved = Config._write(columnOrderKey, keys);
      if (!saved.ok) { app.toast(saved.error, 'error'); return false; }
      app._trackingSavedColumns = keys.slice();
      app.state.tracking.columnOrder = keys.slice();
      const grade = resolveGrade(app.state.filters?.grade, roster());
      this.saveGradeLayout(app, grade, opts);
      return true;
    },
    hideCol(app, key) {
      const st = app.state.tracking;
      if (!key || key === 'avg' || !String(key).startsWith('subj:')) return false;
      const subject = String(key).slice(5);
      if (subject && subject === st.focusSubject) return false;
      const next = [...new Set([...(st.hiddenCols || []), key])];
      st.hiddenCols = next;
      if (st.sort === key || String(st.sort || '').startsWith(`currEvt:${subject}:`)) {
        st.sort = 'class'; st.sortDir = 'asc';
      }
      if (Array.isArray(st.currentExpanded) && st.currentExpanded.includes(subject)) {
        st.currentExpanded = st.currentExpanded.filter(x => x !== subject);
      }
      const grade = resolveGrade(app.state.filters?.grade, roster());
      this.saveGradeLayout(app, grade);
      return true;
    },
    unhideCol(app, key) {
      const st = app.state.tracking;
      if (!key || !Array.isArray(st.hiddenCols)) return false;
      st.hiddenCols = st.hiddenCols.filter(k => k !== key);
      const grade = resolveGrade(app.state.filters?.grade, roster());
      this.saveGradeLayout(app, grade);
      return true;
    },
    unhideAll(app) {
      const st = app.state.tracking;
      st.hiddenCols = [];
      const grade = resolveGrade(app.state.filters?.grade, roster());
      this.saveGradeLayout(app, grade);
      return true;
    },
    resetGradeLayout(app) {
      const saved = Config._write(columnOrderKey, []);
      if (!saved.ok) { app.toast(saved.error, 'error'); return false; }
      const st = app.state.tracking;
      app._trackingSavedColumns = [];
      st.columnOrder = [];
      st.hiddenCols = [];
      st.sort = 'class';
      st.sortDir = 'asc';
      st.showSparseCurrent = false;
      st.colWidths = {};
      const grade = resolveGrade(app.state.filters?.grade, roster());
      this.saveGradeLayout(app, grade, { immediate: true });
      return true;
    },
    trafficMarkup(tz) {
      return traffic(tz);
    },
    profileMarkup(t) {
      return `<section class="card tracking-profile" data-tracking-profile="${E(t.tz)}" aria-label="מעקב וצוות">
        ${this.profileBody(t.tz)}</section>`;
    },
    profileBody(tz) {
      const trainee = Store.trainees.get(tz) || { tz };
      const { auto, manual } = traineeTags(trainee);
      const tagsHtml = `<div class="tracking-profile-col tracking-profile-col-tags" aria-label="מעקב ותגיות">
        <h4 class="tracking-profile-col-title">מעקב ותגיות</h4>
        <div class="tracking-profile-tags">
          <div class="tracking-tag-current">${auto.length || manual.length
            ? `${auto.map(tag => `<span class="tracking-tag-chip tracking-tag-chip-assigned tracking-tag-chip-auto" title="זוהה אוטומטית מהכיתה / מסלול"><span class="tracking-tag-auto-mark" aria-hidden="true">✦</span>${E(tag)}</span>`).join('')}` +
              `${manual.map(tag => `<span class="tracking-tag-chip tracking-tag-chip-assigned tracking-tag-chip-manual">${E(tag)}<button type="button" class="tracking-tag-rm" data-tracking-tag-remove="${E(tag)}" data-tz="${E(tz)}" aria-label="${E(`הסרת תגית ${tag}`)}" title="הסר תגית">×</button></span>`).join('')}`
            : '<span class="tracking-tag-empty">אין תגיות משויכות</span>'}</div>
          <div class="tracking-tag-add-row">
            <input type="text" class="tracking-tag-input" data-tracking-tag-input="${E(tz)}" data-tracking-tag-scope="profile" maxlength="30" placeholder="שם תגית..." aria-label="הוספת תגית לחניך">
            <button type="button" class="tracking-tag-add-btn" data-tracking-tag-submit="${E(tz)}" data-tracking-tag-scope="profile">+ הוסף תגית</button>
          </div>
        </div>
      </div>`;
      const notesHtml = `<div class="tracking-profile-col tracking-profile-col-notes" aria-label="עדכוני צוות">
        <h4 class="tracking-profile-col-title">עדכוני צוות</h4>
        ${Tracking.error ? `<p role="alert">${E(Tracking.error)}</p>` : ''}
        <div class="tracking-journal">${history(tz, Tracking.notes(tz))}</div>
        <div class="tracking-note-add-row">${input(tz)}<button type="button" class="tracking-note-add-btn" data-tracking-note-submit="${E(tz)}">+ הוסף</button></div>
      </div>`;
      return `<span class="tracking-profile-legacy-light">${traffic(tz)}</span>
        <div class="tracking-profile-grid">${tagsHtml}${notesHtml}</div>`;
    },
    buildBagrutModel(students, gradeKey, st = {}, gradeRoster = null) {
      const snapshot = typeof BagrutFacts !== 'undefined' && typeof BagrutFacts.trackingBagrutSnapshot === 'function'
        ? BagrutFacts.trackingBagrutSnapshot(gradeKey, students)
        : { gradeKey: gradeKey || 'יב', hasAnyBagrut: false, trainees: new Map(), availableMathLevels: [], availableEnglishLevels: [], availableMajors: [] };
      const rules = Config.rulesForGrade(snapshot.gradeKey);
      const activeOnly = list => (typeof BagrutFacts !== 'undefined' && typeof BagrutFacts.activeOnly === 'function'
        ? BagrutFacts.activeOnly(list) : (list || []).filter(x => x && x.enabled !== false));
      const pickBest = arr => (arr.length === 1 ? arr[0] : (typeof BagrutFacts !== 'undefined' && typeof BagrutFacts.pickBestAttempt === 'function' ? BagrutFacts.pickBestAttempt(arr) : arr[0]));
      const catalog = typeof BagrutFacts !== 'undefined' && typeof BagrutFacts.buildTrackingCatalog === 'function'
        ? BagrutFacts.buildTrackingCatalog(rules) : new Map();
      const shortRole = (code, meta) => (typeof BagrutFacts !== 'undefined' && typeof BagrutFacts.shortCodeRole === 'function'
        ? BagrutFacts.shortCodeRole(code, meta, rules) : '');
      const shortLbl = code => (typeof BagrutFacts !== 'undefined' && typeof BagrutFacts.shortCodeLabel === 'function'
        ? BagrutFacts.shortCodeLabel(code, rules) : `שאלון ${code}`);
      const shortMaj = name => (typeof BagrutFacts !== 'undefined' && typeof BagrutFacts.shortMajorName === 'function'
        ? BagrutFacts.shortMajorName(name) : String(name || '').split('/')[0].trim());

      // Unified full Bagrut sheet: ignores legacy bagrutLens/bagrutLevel/bagrutMajor and shows all students
      const visibleStudents = (students || []).slice();
      const mainItemsByTz = new Map();
      const extrasByTz = new Map();
      const blockCodeStats = {
        core: new Map(),
        math: new Map(),
        english: new Map(),
        majors: new Map()
      };

      const coreDefs = activeOnly(rules.coreSubjects);
      const generalCoreDefs = coreDefs.filter(s => s.id !== 'math' && s.id !== 'english');
      const mathDef = coreDefs.find(s => s.id === 'math');
      const engDef = coreDefs.find(s => s.id === 'english');
      const majorDefs = activeOnly(rules.majors).filter(m => m.id !== 'english');

      const seedExpectedCol = (blockKey, codeRaw, info) => {
        const colKey = Util.normQuestionnaireCode(codeRaw);
        if (!colKey) return;
        const map = blockCodeStats[blockKey];
        if (map.has(colKey)) return;
        map.set(colKey, {
          code: colKey,
          block: blockKey,
          subjectId: info.subjectId || '',
          subjectShort: info.subjectShort || 'אחר',
          shortLabel: info.shortLabel || `שאלון ${colKey}`,
          roleLabel: info.roleLabel || '',
          fullName: info.fullName || '',
          isInternal30: !!info.isInternal30,
          altCodesSet: new Set(),
          count: 0,
          totalCount: 0
        });
      };

      // 1. Always seed expected primary questionnaires for every active core subject (even at 0/N)
      generalCoreDefs.forEach(s => {
        const comps = activeOnly(s.components);
        comps.forEach(c => {
          const codes = [...new Set((c.codes || []).map(Util.normQuestionnaireCode).filter(Boolean))];
          if (!codes.length) return;
          const pCode = codes[0];
          const isInt = typeof BagrutFacts !== 'undefined' && typeof BagrutFacts.isInternalComp === 'function'
            ? BagrutFacts.isInternalComp(c, comps) : !!c.internal;
          const meta = catalog.get(pCode) || { subjectShort: s.name, isInternal30: isInt };
          const qEntry = (rules.questionnaires || {})[pCode];
          seedExpectedCol('core', pCode, {
            subjectId: s.id,
            subjectShort: s.name,
            shortLabel: shortLbl(pCode),
            roleLabel: shortRole(pCode, meta),
            fullName: (qEntry && qEntry.name) || shortLbl(pCode),
            isInternal30: !!(isInt || meta.isInternal30)
          });
        });
      });

      // 2. Always seed expected primary questionnaires for math & english in fixed 3 -> 4 -> 5 order (even at 0/N)
      [['math', mathDef], ['english', engDef]].forEach(([blockKey, def]) => {
        if (!def) return;
        const specs = typeof BagrutFacts !== 'undefined' && typeof BagrutFacts.orderedLevelSpecs === 'function'
          ? BagrutFacts.orderedLevelSpecs(def, rules, 'all') : [];
        specs.forEach(sp => {
          const pCode = sp.primaryCode;
          const meta = catalog.get(pCode) || { subjectShort: def.name, isInternal30: !!sp.isInternal30 };
          const qEntry = (rules.questionnaires || {})[pCode];
          seedExpectedCol(blockKey, pCode, {
            subjectId: def.id,
            subjectShort: def.name,
            shortLabel: shortLbl(pCode),
            roleLabel: shortRole(pCode, meta),
            fullName: (qEntry && qEntry.name) || shortLbl(pCode),
            isInternal30: !!(sp.isInternal30 || meta.isInternal30)
          });
        });
      });

      // 3. Seed all expected questionnaires for majors active in this grade (enrolled in a group OR at least 1 score)
      const activeMajorIds = new Set();
      (snapshot.availableMajors || []).forEach(am => {
        if (am && am.id && (am.count > 0 || am.scoredCount > 0)) activeMajorIds.add(am.id);
      });
      if (Array.isArray(gradeRoster) && gradeRoster.length > 0 && gradeRoster !== students &&
        typeof BagrutFacts !== 'undefined' && typeof BagrutFacts.trackingBagrutSnapshot === 'function') {
        const gradeSnap = BagrutFacts.trackingBagrutSnapshot(gradeKey, gradeRoster);
        (gradeSnap.availableMajors || []).forEach(am => {
          if (am && am.id && (am.count > 0 || am.scoredCount > 0)) activeMajorIds.add(am.id);
        });
      }
      majorDefs.forEach(m => {
        if (!activeMajorIds.has(m.id)) return;
        const mShort = shortMaj(m.name);
        [...new Set((m.codes || []).map(Util.normQuestionnaireCode).filter(Boolean))].forEach(code => {
          const meta = catalog.get(code) || { subjectShort: mShort, majorId: m.id, majorName: mShort };
          const qEntry = (rules.questionnaires || {})[code];
          const isInt = !!(meta.isInternal30 || (qEntry && /הערכה חלופית|בית[\s\-־]?ספרי|פנימי|ביוחקר/.test(qEntry.name || '')));
          seedExpectedCol('majors', code, {
            subjectId: m.id,
            subjectShort: mShort,
            shortLabel: shortLbl(code),
            roleLabel: shortRole(code, meta),
            fullName: (qEntry && qEntry.name) || shortLbl(code),
            isInternal30: isInt
          });
        });
      });

      const recordItem = (blockKey, colKey, item, tz, byCode) => {
        if (!item) return;
        const map = blockCodeStats[blockKey];
        if (!byCode.has(colKey)) byCode.set(colKey, item);
        else byCode.set(colKey, pickBest([byCode.get(colKey), item]));
        const stat = map.get(colKey) || {
          code: colKey, block: blockKey,
          subjectId: item.subjectId || '', subjectShort: item.subjectShort || item.majorName || 'אחר',
          shortLabel: item.primaryShortLabel || item.shortLabel || `שאלון ${colKey}`,
          roleLabel: item.primaryRoleLabel != null ? item.primaryRoleLabel : (item.roleLabel || ''),
          fullName: item.primaryFullName || item.fullName || '',
          isInternal30: !!item.isInternal30, altCodesSet: new Set(), count: 0, totalCount: 0
        };
        if (item.code && item.code !== colKey) stat.altCodesSet.add(item.code);
        stat.totalCount++;
        if (!isColIgnored(tz, colKey, item)) stat.count++;
        map.set(colKey, stat);
      };

      visibleStudents.forEach(t => {
        const rec = snapshot.trainees.get(t.tz);
        const byCode = new Map();
        const extras = [];
        if (rec) {
          const groupAndRecord = (blockKey, list, consolidate) => {
            const grouped = new Map();
            (list || []).forEach(item => {
              const colKey = consolidate ? (item.primaryCode || item.code) : item.code;
              if (!colKey) return;
              if (!grouped.has(colKey)) grouped.set(colKey, []);
              grouped.get(colKey).push(item);
            });
            grouped.forEach((items, colKey) => {
              const best = pickBest(items);
              if (best) recordItem(blockKey, colKey, best, t.tz, byCode);
            });
          };
          groupAndRecord('core', rec.core, true);
          groupAndRecord('math', rec.math, true);
          groupAndRecord('english', rec.english, true);
          groupAndRecord('majors', rec.majors, false);
          if (Array.isArray(rec.extra) && rec.extra.length) extras.push(...rec.extra);
        }
        if (typeof Vault30 !== 'undefined' && typeof Vault30.isActive === 'function' && Vault30.isActive()) {
          Vault30.eligibleVault30Subjects(rules).forEach(elig => {
            const codes = (elig.internalComp && elig.internalComp.codes || []).map(Util.normQuestionnaireCode).filter(Boolean);
            const pCode = codes[0];
            if (!pCode || byCode.has(pCode)) return;
            const v = Vault30.get(t.tz, elig.name);
            if (!v || !Number.isFinite(v.score)) return;
            recordItem('core', pCode, {
              code: pCode, primaryCode: pCode,
              final: String(v.score), finalNum: v.score,
              fromVault30: true, vaultNote: v.note || '',
              subjectId: elig.id, subjectShort: elig.name, isInternal30: true
            }, t.tz, byCode);
          });
        }
        mainItemsByTz.set(t.tz, byCode);
        extrasByTz.set(t.tz, extras);
      });

      const coreSubjRank = id => {
        const i = generalCoreDefs.findIndex(s => s.id === id);
        return i >= 0 ? i : generalCoreDefs.length;
      };
      const coreCompOrderMap = new Map();
      generalCoreDefs.forEach(s => {
        const order = new Map();
        activeOnly(s.components).forEach((c, idx) => {
          const codes = (c.codes || []).map(Util.normQuestionnaireCode).filter(Boolean);
          if (codes[0] && !order.has(codes[0])) order.set(codes[0], idx);
        });
        coreCompOrderMap.set(s.id, order);
      });
      const majorRank = id => {
        const i = majorDefs.findIndex(m => m.id === id);
        return i >= 0 ? i : majorDefs.length;
      };
      const majorCodeOrderMap = new Map();
      majorDefs.forEach(m => {
        const order = new Map();
        (m.codes || []).map(Util.normQuestionnaireCode).filter(Boolean).forEach((c, idx) => {
          if (!order.has(c)) order.set(c, idx);
        });
        majorCodeOrderMap.set(m.id, order);
      });

      const buildLevelSpecMap = def => {
        const map = new Map();
        if (def && typeof BagrutFacts !== 'undefined' && typeof BagrutFacts.orderedLevelSpecs === 'function') {
          BagrutFacts.orderedLevelSpecs(def, rules, 'all').forEach(sp => map.set(sp.primaryCode, sp));
        }
        return map;
      };
      const mathSpecMap = buildLevelSpecMap(mathDef);
      const engSpecMap = buildLevelSpecMap(engDef);

      const finalizeBlockGroups = (blockKey, statsMap) => {
        const stats = [...statsMap.values()].map(s => {
          s.altCodes = [...s.altCodesSet].sort(natural);
          return s;
        });
        if (!stats.length) return [];
        const gMap = new Map();
        stats.forEach(col => {
          const gKey = col.subjectId || col.subjectShort || col.code;
          const gLabel = col.subjectShort || 'אחר';
          const grp = gMap.get(gKey) || { key: `${blockKey}:${gKey}`, subjectId: col.subjectId || '', block: blockKey, label: gLabel, cols: [] };
          grp.cols.push(col);
          gMap.set(gKey, grp);
        });
        const groups = [...gMap.values()];
        if (blockKey === 'core') {
          groups.sort((a, b) => coreSubjRank(a.subjectId) - coreSubjRank(b.subjectId) || natural(a.label, b.label));
          groups.forEach(grp => {
            const ord = coreCompOrderMap.get(grp.subjectId);
            grp.cols.sort((a, b) => {
              const oa = ord && ord.has(a.code) ? ord.get(a.code) : 999;
              const ob = ord && ord.has(b.code) ? ord.get(b.code) : 999;
              return oa - ob || b.count - a.count || natural(a.code, b.code);
            });
          });
        } else if (blockKey === 'math' || blockKey === 'english') {
          const specMap = blockKey === 'math' ? mathSpecMap : engSpecMap;
          groups.forEach(grp => {
            grp.cols.sort((a, b) => {
              const sa = specMap.get(a.code), sb = specMap.get(b.code);
              const oa = sa ? sa.orderIndex : 999, ob = sb ? sb.orderIndex : 999;
              return oa - ob || b.count - a.count || natural(a.code, b.code);
            });
            let prevFirstLv = '';
            grp.cols.forEach((c, idx) => {
              const sp = specMap.get(c.code);
              c.levelBadge = sp ? sp.levelBadge : '';
              const flv = sp ? sp.firstLevel : '';
              c.levelStart = idx > 0 && !!flv && flv !== prevFirstLv;
              if (flv) prevFirstLv = flv;
            });
          });
        } else if (blockKey === 'majors') {
          groups.sort((a, b) => majorRank(a.subjectId) - majorRank(b.subjectId) || natural(a.label, b.label));
          groups.forEach(grp => {
            const ord = majorCodeOrderMap.get(grp.subjectId);
            grp.cols.sort((a, b) => {
              const oa = ord && ord.has(a.code) ? ord.get(a.code) : 999;
              const ob = ord && ord.has(b.code) ? ord.get(b.code) : 999;
              return oa - ob || natural(a.code, b.code);
            });
          });
        }
        return groups;
      };

      const orderedBlocks = ['core', 'math', 'english', 'majors'];
      const subjectGroups = [];
      let prevBlockSeen = false;
      orderedBlocks.forEach(blockKey => {
        const blockGroups = finalizeBlockGroups(blockKey, blockCodeStats[blockKey]);
        if (!blockGroups.length) return;
        if (prevBlockSeen) {
          blockGroups[0].blockStart = true;
          if (blockGroups[0].cols.length) blockGroups[0].cols[0].blockStart = true;
        }
        prevBlockSeen = true;
        blockGroups.forEach(grp => {
          const groupIndex = subjectGroups.length;
          grp.groupIndex = groupIndex;
          grp.subjectStart = groupIndex > 0;
          grp.cols.forEach((c, cIdx) => {
            c.groupIndex = groupIndex;
            c.subjectStart = groupIndex > 0 && cIdx === 0;
          });
          subjectGroups.push(grp);
        });
      });

      const mainCols = subjectGroups.flatMap(grp => grp.cols).map(col => {
        let relevantTotal = 0;
        visibleStudents.forEach(t => {
          const item = mainItemsByTz.get(t.tz)?.get(col.code);
          if (!isColIgnored(t.tz, col.code, item)) relevantTotal++;
        });
        col.relevantTotal = relevantTotal;
        return col;
      });

      const hasMajorPeek = false;
      const hasExtras = visibleStudents.some(t => (extrasByTz.get(t.tz) || []).length > 0);
      const hasAnyData = mainCols.length > 0 || hasExtras;
      const expanded = new Set((st.bagrutExpanded || []).filter(code => mainCols.some(c => c.code === code)));
      const passGrade = Number(rules.passGrade) || 55;

      const sortKey = String(st.sort || '');
      if (sortKey.startsWith('bagrut:') || sortKey.startsWith('bagrutSub:')) {
        const sign = st.sortDir === 'desc' ? -1 : 1;
        let targetCode = '', subField = '';
        if (sortKey.startsWith('bagrut:')) targetCode = sortKey.slice(7);
        else {
          const parts = sortKey.slice(10).split(':');
          targetCode = parts[0] || '';
          subField = parts[1] || '';
        }
        const sortVals = new Map(visibleStudents.map(t => [
          t.tz,
          bagrutSortValue(t.tz, targetCode, mainItemsByTz.get(t.tz)?.get(targetCode), passGrade, subField)
        ]));
        visibleStudents.sort((a, b) => {
          const av = sortVals.get(a.tz), bv = sortVals.get(b.tz);
          if (av == null || bv == null) return av == null ? (bv == null ? classOrder(a, b) : 1) : -1;
          return sign * (av - bv) || classOrder(a, b);
        });
      }

      const emptyMessage = !hasAnyData
        ? (gradeKey && gradeKey !== 'all' ? `טרם נקלטו ציוני בגרות לשכבת ${Util.gl(gradeKey)}` : 'טרם נקלטו ציוני בגרות לשכבה זו')
        : '';
      return {
        snapshot, lens: 'all', level: 'all', levelsAvailable: [], selectedMajor: 'all', selectedMajorObj: null, majorsAvailable: snapshot.availableMajors || [],
        visibleStudents, subjectGroups, mainCols, mainItemsByTz, extrasByTz,
        hasMajorPeek, hasExtras, hasAnyData, emptyMessage, expanded, passGrade, totalVisible: visibleStudents.length
      };
    },
    buildSubjectPrepModel(grade, gradeRoster, st, opts = null) {
      const isPulseOnly = !!(opts && opts.pulseOnly);
      const rules = Config.rulesForGrade(grade);
      const passGrade = Number(rules.passGrade) || 55;
      const activeOnly = list => (typeof BagrutFacts !== 'undefined' && typeof BagrutFacts.activeOnly === 'function'
        ? BagrutFacts.activeOnly(list) : (list || []).filter(x => x && x.enabled !== false));
      const shortMaj = name => (typeof BagrutFacts !== 'undefined' && typeof BagrutFacts.shortMajorName === 'function'
        ? BagrutFacts.shortMajorName(name) : String(name || '').split('/')[0].trim());
      const pickBest = arr => (arr.length === 1 ? arr[0] : (typeof BagrutFacts !== 'undefined' && typeof BagrutFacts.pickBestAttempt === 'function' ? BagrutFacts.pickBestAttempt(arr) : arr[0]));
      const catalog = !isPulseOnly && typeof BagrutFacts !== 'undefined' && typeof BagrutFacts.buildTrackingCatalog === 'function'
        ? BagrutFacts.buildTrackingCatalog(rules) : new Map();
      const shortRole = (code, meta) => (!isPulseOnly && typeof BagrutFacts !== 'undefined' && typeof BagrutFacts.shortCodeRole === 'function'
        ? BagrutFacts.shortCodeRole(code, meta, rules) : '');
      const shortLbl = code => (!isPulseOnly && typeof BagrutFacts !== 'undefined' && typeof BagrutFacts.shortCodeLabel === 'function'
        ? BagrutFacts.shortCodeLabel(code, rules) : `שאלון ${code}`);

      const coreDefs = activeOnly(rules.coreSubjects);
      const coreSorted = [
        ...PREP_CORE_ORDER.map(id => coreDefs.find(s => s.id === id)).filter(Boolean),
        ...coreDefs.filter(s => !PREP_CORE_ORDER.includes(s.id))
      ].map(s => ({ key: `core:${s.id}`, kind: 'core', id: s.id, name: s.name, def: s }));

      const requiredUnits = (rules.gates && rules.gates.major && rules.gates.major.requiredUnits) || 5;
      const majorDefs = isPulseOnly ? [] : activeOnly(rules.majors).filter(m => m.id !== 'english')
        .map(m => ({ key: `major:${m.id}`, kind: 'major', id: m.id, name: shortMaj(m.name), fullName: m.name, def: m }));

      const groupMatchesSubject = (g, subjDef) => {
        if (!g || g.inFile !== true || g.reinforcement) return false;
        if (subjDef.kind === 'core') {
          if (typeof GroupAnalyzer !== 'undefined' && typeof GroupAnalyzer.coreOf === 'function') {
            const hit = GroupAnalyzer.coreOf(g.subject);
            if (hit) return hit.id === subjDef.id;
          }
          return Util.matchKeywords(g.subject, subjDef.def.keywords);
        }
        if (typeof GroupAnalyzer !== 'undefined' && typeof GroupAnalyzer.majorOf === 'function') {
          const hit = GroupAnalyzer.majorOf(g);
          if (hit) return hit.id === subjDef.id;
        }
        return Util.matchKeywords(g.subject, subjDef.def.keywords) && !(g.units && +g.units < requiredUnits);
      };

      const groupsBySubjKey = (opts && opts.groupsBySubjKey) ? opts.groupsBySubjKey : new Map();
      const allDefs = [...coreSorted, ...majorDefs];
      if (!(opts && opts.groupsBySubjKey)) {
        allDefs.forEach(sd => groupsBySubjKey.set(sd.key, new Map()));
        gradeRoster.forEach(t => {
          const gs = Store.groupsOf(t.tz).filter(g => g && g.inFile === true && !g.reinforcement);
          gs.forEach(g => {
            allDefs.forEach(sd => {
              if (!groupMatchesSubject(g, sd)) return;
              const gMap = groupsBySubjKey.get(sd.key);
              const gid = String(g.groupId || `${g.teacher || ''}|${g.subject || ''}`);
              let entry = gMap.get(gid);
              if (!entry) {
                entry = {
                  groupId: gid,
                  teacher: String(g.teacher || '').trim() || 'ללא מורה',
                  subject: g.subject || sd.name,
                  groupName: g.groupName || g.name || '',
                  units: g.units ? String(g.units) : '',
                  membersSet: new Set(),
                  classCounts: new Map()
                };
                gMap.set(gid, entry);
              }
              if (!entry.membersSet.has(t.tz)) {
                entry.membersSet.add(t.tz);
                entry.classCounts.set(t.classKey, (entry.classCounts.get(t.classKey) || 0) + 1);
              }
            });
          });
        });
      }

      const snapshot = (opts && opts.snapshot) ? opts.snapshot
        : (typeof BagrutFacts !== 'undefined' && typeof BagrutFacts.trackingBagrutSnapshot === 'function'
          ? BagrutFacts.trackingBagrutSnapshot(grade, gradeRoster)
          : { gradeKey: grade || 'יב', hasAnyBagrut: false, trainees: new Map(), availableMathLevels: [], availableEnglishLevels: [], availableMajors: [] });

      const activeMajors = majorDefs.filter(md => {
        const gMap = groupsBySubjKey.get(md.key);
        if (gMap && gMap.size > 0) return true;
        return snapshot.availableMajors.some(am => am.id === md.id);
      });

      const selectable = [...coreSorted, ...activeMajors];
      let subject = selectable.find(s => s.key === st.prepSubject);
      if (!subject) {
        subject = coreSorted.find(s => (groupsBySubjKey.get(s.key)?.size || 0) > 0) || coreSorted[0] || selectable[0] || null;
      }
      if (subject && st.prepSubject !== subject.key) st.prepSubject = subject.key;

      const grades = (opts && opts.grades) ? opts.grades : SadinView.trackingRows(gradeRoster);
      const rosterByTz = (opts && opts.rosterByTz) ? opts.rosterByTz : new Map(gradeRoster.map(t => [t.tz, t]));
      const rowByTz = (opts && opts.rowByTz) ? opts.rowByTz : new Map(grades.map(r => [r.t.tz, r]));
      const extractCurrentSubj = (row, sd) => {
        if (!row || !row.subjects || !sd) return null;
        if (sd.kind === 'core') {
          if (row.subjects.has(sd.name)) return row.subjects.get(sd.name);
          for (const [name, s] of row.subjects) {
            if ((typeof GroupAnalyzer !== 'undefined' && typeof GroupAnalyzer.coreOf === 'function' && GroupAnalyzer.coreOf(name)?.id === sd.id) ||
              Util.matchKeywords(name, sd.def.keywords)) return s;
          }
          return null;
        }
        const matched = [];
        for (const [name, s] of row.subjects) {
          if (Util.matchKeywords(name, sd.def.keywords)) matched.push(s);
        }
        if (!matched.length) return null;
        if (matched.length === 1) return matched[0];
        const events = matched.flatMap(s => s.events || []);
        const entries = matched.flatMap(s => s.entries || []);
        const missed = new Map();
        matched.forEach(s => (s.missed || new Map()).forEach((v, k) => missed.set(k, v)));
        const avg = events.length && typeof Store.weightedAverage === 'function'
          ? Store.weightedAverage(events).avg
          : (matched.find(s => s.avg != null)?.avg ?? null);
        return { ...matched[0], name: sd.name, avg, events, entries, missed };
      };

      const subjByTz = new Map();
      gradeRoster.forEach(t => {
        subjByTz.set(t.tz, extractCurrentSubj(rowByTz.get(t.tz), subject));
      });

      const isVarUnits = !!(subject && subject.kind === 'core' && subject.def.variableUnits);
      const rawGroupMap = subject ? (groupsBySubjKey.get(subject.key) || new Map()) : new Map();
      const levelSortRank = lv => (lv === '3' ? 0 : lv === '4' ? 1 : lv === '5' ? 2 : 9);
      const rawGroups = [...rawGroupMap.values()].map(g => {
        const members = [...g.membersSet];
        const level = isVarUnits ? resolveGroupLevel(g, members, subject.def, snapshot) : '';
        const sortedClasses = [...g.classCounts.entries()].sort((a, b) => b[1] - a[1] || natural(a[0], b[0])).map(([c]) => Config.classLabel(c));
        const classSummary = sortedClasses.length <= 2 ? sortedClasses.join(', ') : `${sortedClasses.slice(0, 2).join(', ')} +${sortedClasses.length - 2}`;
        const label = isVarUnits
          ? `${g.teacher}${level ? ` · ${level} יח״ל` : ''}`
          : `${g.teacher}${classSummary ? ` · ${classSummary}` : ''}`;
        let lowCount = 0, hasAnyCurrent = false;
        members.forEach(tz => {
          const s = subjByTz.get(tz);
          const tObj = rosterByTz.get(tz);
          if (s) {
            if (s.avg != null || (s.events && s.events.length > 0) || subjectMissedCount(s, tObj) > 0) hasAnyCurrent = true;
            if (s.avg != null && Math.round(Number(s.avg)) < 60) lowCount++;
          }
        });
        return { ...g, level, members, classSummary, label, lowCount, hasAnyCurrent };
      });
      const teacherKeyCount = new Map();
      rawGroups.forEach(g => {
        const tk = `${g.level}|${g.teacher}`;
        teacherKeyCount.set(tk, (teacherKeyCount.get(tk) || 0) + 1);
      });
      const groups = rawGroups.map(g => {
        const tk = `${g.level}|${g.teacher}`;
        const dupTeacher = (teacherKeyCount.get(tk) || 0) > 1;
        const pillLabel = dupTeacher && g.classSummary ? `${g.teacher} · ${g.classSummary}` : g.teacher;
        const tipParts = [g.teacher];
        if (g.level) tipParts.push(`${g.level} יח"ל`);
        if (g.classSummary) tipParts.push(`כיתות: ${g.classSummary}`);
        tipParts.push(`${g.members.length} חניכים`);
        if (g.lowCount > 0) tipParts.push(`${g.lowCount} מתחת ל-60`);
        if (!g.hasAnyCurrent) tipParts.push('טרם דווחו ציונים שוטפים');
        if (g.groupId) tipParts.push(`[${g.groupId}]`);
        return { ...g, pillLabel, pillTitle: tipParts.join(' · ') };
      }).sort((a, b) => (isVarUnits ? (levelSortRank(a.level) - levelSortRank(b.level)) : 0) || natural(a.teacher, b.teacher) || (b.members.length - a.members.length) || natural(a.pillLabel, b.pillLabel));

      const availableLevels = isVarUnits
        ? ['3', '4', '5'].filter(lv => groups.some(g => g.level === lv))
        : [];
      const levelCounts = { all: new Set(groups.flatMap(g => g.members)).size };
      availableLevels.forEach(lv => {
        levelCounts[lv] = new Set(groups.filter(g => g.level === lv).flatMap(g => g.members)).size;
      });
      const selectedLevel = isVarUnits && st.prepLevel && st.prepLevel !== 'all' && availableLevels.includes(String(st.prepLevel))
        ? String(st.prepLevel) : 'all';
      if (st.prepLevel !== selectedLevel) st.prepLevel = selectedLevel;
      const visibleGroups = isVarUnits && selectedLevel !== 'all'
        ? groups.filter(g => g.level === selectedLevel)
        : groups;

      const selectedGroupId = st.prepGroupId && st.prepGroupId !== 'all' && visibleGroups.some(g => g.groupId === st.prepGroupId)
        ? st.prepGroupId : 'all';
      if (st.prepGroupId !== selectedGroupId) st.prepGroupId = selectedGroupId;
      const selectedGroup = selectedGroupId !== 'all' ? visibleGroups.find(g => g.groupId === selectedGroupId) : null;

      const allAssignedTzSet = new Set();
      const visibleLevelTzSet = new Set();
      const groupLabelsByTz = new Map();
      groups.forEach(g => {
        g.members.forEach(tz => {
          allAssignedTzSet.add(tz);
          if (!groupLabelsByTz.has(tz)) groupLabelsByTz.set(tz, []);
          groupLabelsByTz.get(tz).push(g.label);
        });
      });
      visibleGroups.forEach(g => g.members.forEach(tz => visibleLevelTzSet.add(tz)));

      if (st.query) st.query = '';
      if (st.search) st.search = '';
      const assignedPool = gradeRoster.filter(t => {
        if (selectedGroup) return selectedGroup.membersSet.has(t.tz);
        if (isVarUnits && selectedLevel !== 'all') return visibleLevelTzSet.has(t.tz);
        return allAssignedTzSet.has(t.tz);
      });

      const filterCounts = { all: assignedPool.length, low: 0, mid: 0, high: 0, noGrade: 0, unmarked: 0 };
      const filterBuckets = { low: [], mid: [], high: [], noGrade: [] };
      const classifyFilter = t => {
        const s = subjByTz.get(t.tz);
        if (!s || s.avg == null || !Number.isFinite(Number(s.avg))) return 'noGrade';
        const r = Math.round(Number(s.avg));
        if (r < 60) return 'low';
        if (r <= 69) return 'mid';
        return 'high';
      };
      assignedPool.forEach(t => {
        const bucket = classifyFilter(t);
        filterCounts[bucket]++;
        filterBuckets[bucket].push(t.tz);
        if (!Tracking.get(t.tz).status) filterCounts.unmarked++;
      });

      const selectedPrepFilters = activePrepFilters(st);
      const prepFilter = selectedPrepFilters.length === 1 ? selectedPrepFilters[0] : 'all';

      const visibleStudents = selectedPrepFilters.length
        ? assignedPool.filter(t => selectedPrepFilters.some(k =>
          k === 'unmarked' ? !Tracking.get(t.tz).status : classifyFilter(t) === k))
        : assignedPool.slice();

      if (opts && opts.pulseOnly) {
        return {
          grade, passGrade, coreSubjects: coreSorted, activeMajors, subject, isVarUnits,
          groups, visibleGroups, availableLevels, levelCounts, selectedLevel,
          selectedGroupId, selectedGroup, groupLabelsByTz,
          subjByTz, filterCounts, filterBuckets, prepFilter, activePrepFilters: selectedPrepFilters,
          showCurrent: false, prepEvents: [], currentExpanded: false,
          visibleStudents, mainCols: [], mainItemsByTz: new Map(), expanded: new Set(),
          unassigned: { total: 0, all: [], passed: [], notPassed: [] }
        };
      }

      const showCurrent = st.prepShowCurrent !== false;
      const prepEvents = showCurrent
        ? collectSubjectEvents(visibleStudents, t => subjByTz.get(t.tz), !!selectedGroup, selectedGroup ? selectedGroup.groupId : '')
        : [];
      const currentExpanded = !!(st.prepCurrentExpanded && showCurrent && prepEvents.length > 0);

      // Build consolidated Bagrut questionnaire columns for the selected subject (even if 0 scores yet)
      const colSpecs = new Map();
      const addColSpec = (primaryCode, altCodes, isInternal30, extra = {}) => {
        const pCode = Util.normQuestionnaireCode(primaryCode);
        if (!pCode) return;
        const normAlts = [...new Set((altCodes && altCodes.length ? altCodes : [pCode]).map(Util.normQuestionnaireCode).filter(Boolean))];
        const existing = colSpecs.get(pCode);
        if (existing) {
          normAlts.forEach(c => { if (!existing.allKnownCodes.includes(c)) existing.allKnownCodes.push(c); });
          if (isInternal30) existing.isInternal30 = true;
          return;
        }
        const meta = catalog.get(pCode) || { subjectShort: subject.name, isInternal30: !!isInternal30 };
        const qEntry = (rules.questionnaires || {})[pCode];
        colSpecs.set(pCode, {
          code: pCode,
          subjectId: subject.id,
          subjectShort: subject.name,
          shortLabel: shortLbl(pCode),
          roleLabel: shortRole(pCode, meta),
          fullName: (qEntry && qEntry.name) || shortLbl(pCode),
          isInternal30: !!(isInternal30 || meta.isInternal30),
          levelBadge: extra.levelBadge || '',
          levelStart: !!extra.levelStart,
          allKnownCodes: normAlts,
          altCodesSet: new Set(),
          altCodes: [],
          groupIndex: 0,
          count: 0,
          relevantTotal: 0
        });
      };

      if (subject) {
        if (subject.kind === 'core') {
          if (subject.def.variableUnits) {
            const effectiveLevel = (selectedGroup && selectedGroup.level) ? selectedGroup.level
              : (selectedLevel !== 'all' ? selectedLevel : 'all');
            const specs = typeof BagrutFacts !== 'undefined' && typeof BagrutFacts.orderedLevelSpecs === 'function'
              ? BagrutFacts.orderedLevelSpecs(subject.def, rules, effectiveLevel) : [];
            specs.forEach(sp => {
              addColSpec(sp.primaryCode, sp.altCodes, sp.isInternal30, {
                levelBadge: effectiveLevel === 'all' ? sp.levelBadge : '',
                levelStart: effectiveLevel === 'all' ? sp.levelStart : false
              });
            });
          } else {
            const comps = activeOnly(subject.def.components);
            comps.forEach(c => {
              const isInt = typeof BagrutFacts !== 'undefined' && typeof BagrutFacts.isInternalComp === 'function'
                ? BagrutFacts.isInternalComp(c, comps) : !!c.internal;
              const codes = [...new Set((c.codes || []).map(Util.normQuestionnaireCode).filter(Boolean))];
              if (codes.length) addColSpec(codes[0], codes, isInt);
            });
          }
        } else {
          (subject.def.codes || []).forEach(raw => {
            const code = Util.normQuestionnaireCode(raw);
            if (!code) return;
            const q = (rules.questionnaires || {})[code];
            const isInt = !!(q && /הערכה חלופית|בית[\s\-־]?ספרי|פנימי|ביוחקר/.test(q.name || ''));
            addColSpec(code, [code], isInt);
          });
        }
      }

      const mainCols = [...colSpecs.values()];
      const mainItemsByTz = new Map();
      visibleStudents.forEach(t => {
        const rec = snapshot.trainees.get(t.tz);
        const byCol = new Map();
        mainCols.forEach(col => {
          const candidates = [];
          if (rec && rec.byCode) {
            col.allKnownCodes.forEach(c => {
              if (rec.byCode.has(c)) candidates.push(rec.byCode.get(c));
            });
          }
          let best = candidates.length ? pickBest(candidates) : null;
          if (!best && col.isInternal30 && subject && subject.kind === 'core' && !subject.def.variableUnits && !subject.def.levels &&
              typeof Vault30 !== 'undefined' && typeof Vault30.isActive === 'function' && Vault30.isActive()) {
            const elig = Vault30.eligibleVault30Subjects(rules).find(e => e.id === subject.id);
            if (elig) {
              const v = Vault30.get(t.tz, elig.name);
              if (v && Number.isFinite(v.score)) {
                best = {
                  code: col.code, primaryCode: col.code,
                  final: String(v.score), finalNum: v.score,
                  fromVault30: true, vaultNote: v.note || '',
                  subjectId: elig.id, subjectShort: elig.name, isInternal30: true
                };
              }
            }
          }
          if (best) {
            byCol.set(col.code, best);
            if (best.code && best.code !== col.code) col.altCodesSet.add(best.code);
            if (!isColIgnored(t.tz, col.code, best)) col.count++;
          }
          if (!isColIgnored(t.tz, col.code, best)) col.relevantTotal++;
        });
        mainItemsByTz.set(t.tz, byCol);
      });
      mainCols.forEach(col => { col.altCodes = [...col.altCodesSet].sort(natural); });
      const expanded = new Set((st.bagrutExpanded || []).filter(code => mainCols.some(c => c.code === code)));

      // Sorting in subjectPrep mode
      const sortKey = String(st.sort || 'prepCurrent');
      const sign = st.sortDir === 'desc' ? -1 : 1;
      const statusRank = { red: 0, orange: 1, green: 2 };
      const sortVals = new Map(visibleStudents.map(t => {
        if (sortKey === 'class') return [t.tz, null];
        if (sortKey === 'status') return [t.tz, statusRank[Tracking.get(t.tz).status] ?? null];
        if (sortKey === 'notes') {
          const ns = Tracking.notes(t.tz);
          return [t.tz, ns.length ? Date.parse(ns[ns.length - 1].createdAt) : null];
        }
        if (sortKey === 'prepGroup') return [t.tz, (groupLabelsByTz.get(t.tz) || []).join(', ') || null];
        if (sortKey === 'prepCurrent') {
          const s = subjByTz.get(t.tz);
          return [t.tz, getCurrentGradeSortKey(s?.avg, subjectMissedCount(s, t))];
        }
        if (sortKey.startsWith('prepEvt:')) {
          const evId = sortKey.slice(8);
          const ev = prepEvents.find(x => x.id === evId);
          const item = ev ? ev.byTz.get(t.tz) : null;
          return [t.tz, item && item.score != null && Number.isFinite(Number(item.score)) ? Number(item.score) : null];
        }
        if (sortKey.startsWith('bagrut:') || sortKey.startsWith('bagrutSub:')) {
          const isSub = sortKey.startsWith('bagrutSub:');
          const parts = isSub ? sortKey.slice(10).split(':') : [sortKey.slice(7), ''];
          return [t.tz, bagrutSortValue(t.tz, parts[0], mainItemsByTz.get(t.tz)?.get(parts[0]), passGrade, parts[1])];
        }
        const s = subjByTz.get(t.tz);
        return [t.tz, getCurrentGradeSortKey(s?.avg, subjectMissedCount(s, t))];
      }));
      visibleStudents.sort((a, b) => {
        if (sortKey === 'class') return sign * classOrder(a, b);
        const av = sortVals.get(a.tz), bv = sortVals.get(b.tz);
        if (av == null || bv == null) return av == null ? (bv == null ? classOrder(a, b) : 1) : -1;
        if (typeof av === 'string' && typeof bv === 'string') return sign * natural(av, bv) || classOrder(a, b);
        return sign * (av - bv) || classOrder(a, b);
      });

      // Safety net: grade students NOT assigned to any active group for this subject
      const unassignedPassed = [], unassignedNotPassed = [];
      const evalUnassigned = t => {
        const rec = snapshot.trainees.get(t.tz);
        const byCode = rec ? rec.byCode : new Map();
        const checkCompList = comps => {
          const active = activeOnly(comps);
          if (!active.length) return false;
          return active.every(c => {
            const codes = [...new Set((c.codes || []).map(Util.normQuestionnaireCode).filter(Boolean))];
            const hits = codes.map(code => byCode.get(code)).filter(Boolean);
            if (!hits.length) return false;
            const best = pickBest(hits);
            return bagrutRawFinal(best, passGrade).pass;
          });
        };
        let passedAll = false;
        const relevantAttempts = [];
        if (subject) {
          if (subject.kind === 'core') {
            if (subject.def.variableUnits) {
              const levels = Object.values(subject.def.levels || {});
              passedAll = levels.some(comps => checkCompList(comps));
              const allCodes = new Set(levels.flatMap(comps => activeOnly(comps).flatMap(c => (c.codes || []).map(Util.normQuestionnaireCode))));
              allCodes.forEach(c => { if (byCode.has(c)) relevantAttempts.push(byCode.get(c)); });
            } else {
              passedAll = checkCompList(subject.def.components);
              const allCodes = new Set(activeOnly(subject.def.components).flatMap(c => (c.codes || []).map(Util.normQuestionnaireCode)));
              allCodes.forEach(c => { if (byCode.has(c)) relevantAttempts.push(byCode.get(c)); });
            }
          } else {
            const mComps = Array.isArray(subject.def.components) && subject.def.components.length
              ? activeOnly(subject.def.components).filter(c => !c.optional)
              : null;
            const codes = [...new Set((mComps ? mComps.flatMap(c => c.codes || []) : (subject.def.codes || [])).map(Util.normQuestionnaireCode).filter(Boolean))];
            codes.forEach(c => { if (byCode.has(c)) relevantAttempts.push(byCode.get(c)); });
            if (codes.length) {
              const passedCode = c => byCode.has(c) && bagrutRawFinal(byCode.get(c), passGrade).pass;
              passedAll = mComps
                ? mComps.every(comp => (comp.codes || []).map(Util.normQuestionnaireCode).some(passedCode))
                : (subject.def.codeMode === 'any' ? codes.some(passedCode) : codes.every(passedCode));
            }
          }
        }
        let statusText = '';
        let detailTitle = '';
        if (relevantAttempts.length) {
          const shortParts = [];
          const fullParts = [];
          relevantAttempts.forEach(a => {
            const d = bagrutScoreDisplay(a, passGrade);
            if (d.empty) return;
            shortParts.push(`${a.code}: ${d.text}${d.partialTag ? ` (${d.partialTag})` : ''}`);
            const tag = d.fail ? 'נכשל ' : d.pass && !d.partialTag ? 'עבר ' : '';
            fullParts.push(`${a.code}: ${tag}${d.text}${d.partialTag ? ` (${d.partialTag})` : ''}`);
          });
          statusText = shortParts.join(' · ');
          detailTitle = fullParts.join(' · ');
        }
        return { t, passedAll, statusText, detailTitle };
      };
      const unassignedAll = [];
      gradeRoster.filter(t => !allAssignedTzSet.has(t.tz)).sort((a, b) => natural(a.name, b.name)).forEach(t => {
        const res = evalUnassigned(t);
        unassignedAll.push(res);
        if (res.passedAll) unassignedPassed.push(res);
        else unassignedNotPassed.push(res);
      });

      return {
        grade, passGrade, coreSubjects: coreSorted, activeMajors, subject, isVarUnits,
        groups, visibleGroups, availableLevels, levelCounts, selectedLevel,
        selectedGroupId, selectedGroup, groupLabelsByTz,
        subjByTz, filterCounts, filterBuckets, prepFilter, activePrepFilters: selectedPrepFilters, showCurrent, prepEvents, currentExpanded,
        visibleStudents, mainCols, mainItemsByTz, expanded,
        unassigned: { total: unassignedAll.length, all: unassignedAll, passed: unassignedPassed, notPassed: unassignedNotPassed }
      };
    },
    buildBagrutPulseSummary(rosterList, opts) {
      const list = Array.isArray(rosterList) ? rosterList : roster();
      const hasGroups = !!Store.loaded.groups;
      const hasGrades = !!Store.loaded.grades;
      const showAutoHide = typeof Config !== 'undefined' && Config.SHOW_PULSE_AUTO_HIDE === true;
      const hasExplicitAutoHide = !!(opts && opts.autoHidePct !== undefined && opts.autoHidePct !== null && Number.isFinite(Number(opts.autoHidePct)));
      const autoHidePct = hasExplicitAutoHide
        ? Math.max(0, Math.min(100, Math.round(Number(opts.autoHidePct))))
        : (!showAutoHide
          ? 0
          : (typeof Config.readinessAutoHidePct === 'function'
            ? Config.readinessAutoHidePct()
            : (Config.data && Number.isFinite(Number(Config.data.readinessAutoHidePct))
              ? Math.max(0, Math.min(100, Math.round(Number(Config.data.readinessAutoHidePct)))) : 0)));
      const activeOnly = arr => (typeof BagrutFacts !== 'undefined' && typeof BagrutFacts.activeOnly === 'function'
        ? BagrutFacts.activeOnly(arr) : (arr || []).filter(x => x && x.enabled !== false));
      const isCompInternal = (c, siblings) => (typeof BagrutFacts !== 'undefined' && typeof BagrutFacts.isInternalComp === 'function'
        ? BagrutFacts.isInternalComp(c, siblings) : !!c.internal);
      const pickBest = arr => (arr.length === 1 ? arr[0]
        : (typeof BagrutFacts !== 'undefined' && typeof BagrutFacts.pickBestAttempt === 'function'
          ? BagrutFacts.pickBestAttempt(arr) : arr[0]));
      const hasOfficialExternalScore = (item, passGrade) => {
        if (!item || item.fromVault30) return false;
        const fin = bagrutRawFinal(item, passGrade);
        if (!fin.empty) return true;
        return Boolean(String(item.exam || '').trim());
      };

      const rosterByGrade = new Map();
      list.forEach(t => {
        if (!t || !t.gradeKey) return;
        let arr = rosterByGrade.get(t.gradeKey);
        if (!arr) { arr = []; rosterByGrade.set(t.gradeKey, arr); }
        arr.push(t);
      });
      const presentGrades = Util.GRADE_KEYS.filter(g => rosterByGrade.has(g));
      const allSubjects = [];

      presentGrades.forEach(grade => {
        const gradeRoster = rosterByGrade.get(grade);
        if (!gradeRoster || !gradeRoster.length) return;
        const rules = Config.rulesForGrade(grade);
        const passGrade = Number(rules.passGrade) || 55;
        const coreDefs = activeOnly(rules.coreSubjects);
        const coreSorted = [
          ...PREP_CORE_ORDER.map(id => coreDefs.find(s => s.id === id)).filter(Boolean),
          ...coreDefs.filter(s => !PREP_CORE_ORDER.includes(s.id))
        ];
        const gradesData = hasGrades ? SadinView.trackingRows(gradeRoster) : [];
        const rosterByTz = new Map(gradeRoster.map(t => [t.tz, t]));
        const rowByTz = new Map(gradesData.map(r => [r.t.tz, r]));
        const snapshot = typeof BagrutFacts !== 'undefined' && typeof BagrutFacts.trackingBagrutSnapshot === 'function'
          ? BagrutFacts.trackingBagrutSnapshot(grade, gradeRoster)
          : { gradeKey: grade, hasAnyBagrut: false, trainees: new Map(), availableMathLevels: [], availableEnglishLevels: [], availableMajors: [] };

        // Pre-index groups per core subject once per grade (avoids O(subjects * students * groups * allDefs))
        const coreDefsWrapped = coreSorted.map(s => ({ key: `core:${s.id}`, kind: 'core', id: s.id, name: s.name, def: s }));
        const groupsBySubjKey = new Map();
        coreDefsWrapped.forEach(sd => groupsBySubjKey.set(sd.key, new Map()));
        const hasCoreOf = typeof GroupAnalyzer !== 'undefined' && typeof GroupAnalyzer.coreOf === 'function';
        const coreDefById = new Map(coreDefsWrapped.map(sd => [sd.id, sd]));
        const coreOfCache = new Map();
        const matchCoreOf = subjStr => {
          const k = subjStr || '';
          if (coreOfCache.has(k)) return coreOfCache.get(k);
          const hit = hasCoreOf ? GroupAnalyzer.coreOf(k) : null;
          const res = hit
            ? (coreDefById.has(hit.id) ? [coreDefById.get(hit.id)] : [])
            : coreDefsWrapped.filter(sd => Util.matchKeywords(k, sd.def.keywords));
          coreOfCache.set(k, res);
          return res;
        };
        gradeRoster.forEach(t => {
          const gs = Store.groupsOf(t.tz);
          for (let gi = 0; gi < gs.length; gi++) {
            const g = gs[gi];
            if (!g || g.inFile !== true || g.reinforcement) continue;
            const matched = matchCoreOf(g.subject);
            for (let mi = 0; mi < matched.length; mi++) {
              const sd = matched[mi];
              const gMap = groupsBySubjKey.get(sd.key);
              const gid = String(g.groupId || `${g.teacher || ''}|${g.subject || ''}`);
              let entry = gMap.get(gid);
              if (!entry) {
                entry = {
                  groupId: gid,
                  teacher: String(g.teacher || '').trim() || 'ללא מורה',
                  subject: g.subject || sd.name,
                  groupName: g.groupName || g.name || '',
                  units: g.units ? String(g.units) : '',
                  membersSet: new Set(),
                  classCounts: new Map()
                };
                gMap.set(gid, entry);
              }
              if (!entry.membersSet.has(t.tz)) {
                entry.membersSet.add(t.tz);
                entry.classCounts.set(t.classKey, (entry.classCounts.get(t.classKey) || 0) + 1);
              }
            }
          }
        });

        coreSorted.forEach(s => {
          const subjectKey = `core:${s.id}`;
          const plannedComps = [];
          if (s.variableUnits) {
            Object.keys(s.levels || {}).sort().forEach(lv => {
              const siblings = activeOnly((s.levels || {})[lv]);
              siblings.forEach(c => {
                if (Util.normGrade(c.expectedGrade) !== grade) return;
                if (isCompInternal(c, siblings)) return;
                const codes = [...new Set((c.codes || []).map(Util.normQuestionnaireCode).filter(Boolean))];
                if (codes.length) plannedComps.push({ level: String(lv), codes });
              });
            });
          } else {
            const siblings = activeOnly(s.components);
            siblings.forEach(c => {
              if (Util.normGrade(c.expectedGrade) !== grade) return;
              if (isCompInternal(c, siblings)) return;
              const codes = [...new Set((c.codes || []).map(Util.normQuestionnaireCode).filter(Boolean))];
              if (codes.length) plannedComps.push({ level: '', codes });
            });
          }
          if (!plannedComps.length) return;

          const manualDone = typeof Config.isReadinessDone === 'function' && Config.isReadinessDone(grade, subjectKey);
          const tempState = {
            prepSubject: subjectKey, prepLevel: 'all', prepGroupId: 'all',
            prepFilters: [], prepFilter: 'all', prepShowCurrent: false, bagrutExpanded: []
          };
          const prep = this.buildSubjectPrepModel(grade, gradeRoster, tempState, {
            grades: gradesData, snapshot, rowByTz, rosterByTz, groupsBySubjKey, pulseOnly: true
          });
          const assignedStudents = prep.visibleStudents || [];
          const hasLeveledGroups = !!(s.variableUnits && (prep.groups || []).some(g => g.level));
          const levelPoolCache = hasLeveledGroups ? new Map() : null;

          const evaluatedComps = [];
          plannedComps.forEach(comp => {
            let compPool = assignedStudents;
            if (s.variableUnits && comp.level && hasLeveledGroups) {
              compPool = levelPoolCache.get(comp.level);
              if (!compPool) {
                const levelTzSet = new Set();
                (prep.groups || []).forEach(g => {
                  if (g.level === comp.level) g.members.forEach(tz => levelTzSet.add(tz));
                });
                compPool = assignedStudents.filter(t => levelTzSet.has(t.tz));
                levelPoolCache.set(comp.level, compPool);
              }
            }
            if (!compPool.length) return;
            const primaryCode = comp.codes[0];
            let relevantTotal = 0, officialCount = 0;
            compPool.forEach(t => {
              const rec = snapshot.trainees.get(t.tz);
              const candidates = [];
              if (rec && rec.byCode) {
                comp.codes.forEach(c => {
                  const item = rec.byCode.get(c);
                  if (item && !item.fromVault30) candidates.push(item);
                });
              }
              const best = candidates.length ? pickBest(candidates) : null;
              if (isColIgnored(t.tz, primaryCode, best)) return;
              relevantTotal++;
              if (best && hasOfficialExternalScore(best, passGrade)) officialCount++;
            });
            if (relevantTotal > 0) {
              const pct = Math.round((officialCount / relevantTotal) * 100);
              const rawPct = (officialCount / relevantTotal) * 100;
              evaluatedComps.push({
                level: comp.level,
                primaryCode,
                officialCount,
                relevantTotal,
                pct,
                done: autoHidePct > 0 && officialCount >= 3 && rawPct >= autoHidePct
              });
            }
          });

          if (!assignedStudents.length && !manualDone) return;
          if (s.variableUnits && hasLeveledGroups && !evaluatedComps.length && !manualDone) return;

          const autoDone = !manualDone && autoHidePct > 0 && evaluatedComps.length > 0 && evaluatedComps.every(c => c.done);
          const doneReason = manualDone ? 'manual' : autoDone ? 'auto' : null;
          const bottleneck = evaluatedComps.length
            ? evaluatedComps.reduce((min, cur) => (cur.pct < min.pct ? cur : min), evaluatedComps[0])
            : { officialCount: 0, relevantTotal: assignedStudents.length, pct: 0 };

          const lowSids = [...new Set(prep.filterBuckets.low)].sort();
          const midSids = [...new Set(prep.filterBuckets.mid)].sort();
          const noGradeSids = [...new Set(prep.filterBuckets.noGrade)].sort();
          const gapSids = [...new Set([...lowSids, ...midSids, ...noGradeSids])].sort();

          allSubjects.push({
            key: `${grade}::${subjectKey}`,
            grade,
            gradeLabel: Util.gl(grade),
            subjectKey,
            subjectId: s.id,
            subjectName: s.name,
            assignedCount: assignedStudents.length,
            lowCount: lowSids.length,
            midCount: midSids.length,
            highCount: prep.filterCounts.high || 0,
            noGradeCount: noGradeSids.length,
            gapCount: gapSids.length,
            lowSids,
            midSids,
            noGradeSids,
            gapSids,
            done: !!doneReason,
            doneReason,
            officialCount: bottleneck.officialCount,
            relevantTotal: bottleneck.relevantTotal,
            officialPct: bottleneck.pct
          });
        });
      });

      const bySubjectOrder = (a, b) => Util.ord(b.grade) - Util.ord(a.grade) ||
        (PREP_CORE_ORDER.indexOf(a.subjectId) - PREP_CORE_ORDER.indexOf(b.subjectId)) ||
        natural(a.subjectName, b.subjectName);

      const activeSubjects = allSubjects.filter(item => !item.done).sort(bySubjectOrder);
      const doneSubjects = allSubjects.filter(item => item.done).sort(bySubjectOrder);

      const uniqueGapSet = new Set(), lowSet = new Set(), midSet = new Set(), noGradeSet = new Set();
      activeSubjects.forEach(item => {
        item.gapSids.forEach(tz => uniqueGapSet.add(tz));
        item.lowSids.forEach(tz => lowSet.add(tz));
        item.midSids.forEach(tz => midSet.add(tz));
        item.noGradeSids.forEach(tz => noGradeSet.add(tz));
      });

      const topSubjects = activeSubjects
        .filter(item => item.lowCount > 0)
        .sort((a, b) => {
          const bPct = b.assignedCount > 0 ? b.lowCount / b.assignedCount : 0;
          const aPct = a.assignedCount > 0 ? a.lowCount / a.assignedCount : 0;
          return ((b.assignedCount >= 3 ? 1 : 0) - (a.assignedCount >= 3 ? 1 : 0)) ||
            (b.lowCount - a.lowCount) ||
            (bPct - aPct) ||
            (Util.ord(b.grade) - Util.ord(a.grade)) ||
            natural(a.subjectName, b.subjectName);
        })
        .slice(0, 3);

      return {
        ready: hasGroups && hasGrades,
        hasGroups,
        hasGrades,
        autoHidePct,
        uniqueGapSids: [...uniqueGapSet].sort(),
        lowSids: [...lowSet].sort(),
        midSids: [...midSet].sort(),
        noGradeSids: [...noGradeSet].sort(),
        topSubjects,
        activeSubjects,
        doneSubjects,
        activeCount: activeSubjects.length,
        doneCount: doneSubjects.length,
        allSubjects
      };
    },
    bagrutRawFinal,
    bagrutScoreDisplay,
    model(app) {
      const st = app.state.tracking, filters = app.state.filters, all = roster();
      const grade = resolveGrade(filters.grade, all);
      if (filters.grade !== grade) {
        filters.grade = grade;
        if (filters.cls !== 'all' && !all.some(t => t.gradeKey === grade && t.classKey === filters.cls)) filters.cls = 'all';
      }
      this.loadGradeLayout(app, grade);
      const viewMode = viewModeOf(st);
      const mode = modeOf(st);
      const gradeRoster = all.filter(t => t.gradeKey === grade);
      const gradeFreeTags = [...new Set(gradeRoster.flatMap(t => manualTagsOf(t.tz)).filter(tag => !QUICK_TAGS.includes(tag)))].sort(natural);
      const known = new Set(all.map(t => Tracking.idKey(t.tz)));
      const unmatched = Object.keys(Tracking.data).filter(id => {
        if (known.has(id)) return false;
        const r = Tracking.get(id);
        return r.status !== null || Tracking.notes(id).length || (r.tags || []).length || (r.ignoredCodes || []).length;
      });
      if (viewMode === 'subjectPrep') {
        const prep = this.buildSubjectPrepModel(grade, gradeRoster, st);
        return {
          viewMode, grade, mode, gradeFreeTags, prep,
          students: prep.visibleStudents, allFilteredStudents: prep.visibleStudents,
          counts: { all: 0, red: 0, orange: 0, green: 0, none: 0 },
          tagSummary: [], activeTag: '', byId: new Map(), subjects: [], hiddenSubjects: [], sparseSubjects: [], columns: [], bagrut: null, unmatched, all
        };
      }
      if (st.query) st.query = '';
      if (st.search) st.search = '';
      const classScoped = gradeRoster.filter(t => filters.cls === 'all' || t.classKey === filters.cls);
      const scoped = classScoped;
      const tagSummary = tagsSummary(scoped);
      const activeTag = typeof st.tag === 'string' ? st.tag.trim() : '';
      const baseTotal = activeTag ? classScoped.filter(t => traineeTags(t).all.includes(activeTag)).length : classScoped.length;
      const tagScoped = activeTag ? scoped.filter(t => traineeTags(t).all.includes(activeTag)) : scoped;
      const counts = { all: tagScoped.length, red: 0, orange: 0, green: 0, none: 0 };
      tagScoped.forEach(t => counts[Tracking.get(t.tz).status || 'none']++);
      const rank = { red: 0, orange: 1, green: 2 };
      const activeStatuses = activeStatusFilters(st);
      const students = activeStatuses.length
        ? tagScoped.filter(t => activeStatuses.includes(Tracking.get(t.tz).status || 'none'))
        : tagScoped.slice();
      const grades = SadinView.trackingRows(tagScoped);
      const byId = new Map(grades.map(row => [row.t.tz, row]));
      const subjects = [...new Set(grades.flatMap(row => [...row.subjects]
        .filter(([, s]) => s.avg != null || s.events.length || s.missed.size).map(([name]) => name)))].sort(subjectOrder);
      const hiddenKeySet = new Set((st.hiddenCols || []).filter(k => typeof k === 'string' && k.startsWith('subj:') && k !== `subj:${st.focusSubject}`));
      const hiddenSubjects = subjects.filter(name => hiddenKeySet.has(`subj:${name}`));
      const sparseSubjects = [];
      const sparseSet = new Set();
      if (gradeRoster.length >= 10 && subjects.length) {
        const gradeRows = tagScoped.length === gradeRoster.length ? grades : SadinView.trackingRows(gradeRoster);
        const totalGrade = gradeRoster.length;
        subjects.forEach(name => {
          if (name === st.focusSubject || hiddenKeySet.has(`subj:${name}`)) return;
          let count = 0;
          gradeRows.forEach(row => {
            const s = row.subjects.get(name);
            if (s && (s.avg != null || (s.events && s.events.length > 0) || subjectMissedCount(s, row.t) > 0)) count++;
          });
          if (count / totalGrade < 0.15) {
            sparseSet.add(name);
            sparseSubjects.push({ name, count, total: totalGrade });
          }
        });
      }
      const visibleSubjects = subjects.filter(name => !hiddenKeySet.has(`subj:${name}`) && (st.showSparseCurrent || !sparseSet.has(name)));
      const currentEventsBySubj = new Map();
      visibleSubjects.forEach(name => {
        const evs = collectSubjectEvents(students, t => byId.get(t.tz)?.subjects?.get(name), false);
        if (evs.length) currentEventsBySubj.set(name, evs);
      });
      const currentExpanded = new Set((st.currentExpanded || []).filter(name => currentEventsBySubj.has(name)));
      const available = new Map([['avg', { key: 'avg', label: 'ממוצע כללי' }],
        ...visibleSubjects.map(name => [`subj:${name}`, { key: `subj:${name}`, label: name, subject: name }])]);
      const keys = [...new Set([...(st.columnOrder || []), ...available.keys()])].filter(key => available.has(key));
      const columns = keys.map(key => available.get(key));

      let effectiveSort = st.sort || 'class';
      let effectiveDir = st.sortDir === 'desc' ? 'desc' : 'asc';
      if (effectiveSort.startsWith('subj:') && !available.has(effectiveSort)) {
        effectiveSort = 'class'; effectiveDir = 'asc';
      } else if (effectiveSort.startsWith('currEvt:')) {
        const rest = effectiveSort.slice(8), sep = rest.indexOf(':');
        const sName = sep > 0 ? rest.slice(0, sep) : '';
        if (!sName || !currentEventsBySubj.has(sName)) {
          effectiveSort = 'class'; effectiveDir = 'asc';
        }
      }

      const values = new Map(students.map(t => {
        const row = byId.get(t.tz);
        const notes = effectiveSort === 'notes' ? Tracking.notes(t.tz) : [];
        let value = null;
        if (effectiveSort === 'status') value = rank[Tracking.get(t.tz).status] ?? null;
        else if (effectiveSort === 'notes') value = notes.length ? Date.parse(notes[notes.length - 1].createdAt) : null;
        else if (effectiveSort === 'avg') value = row.overall;
        else if (effectiveSort.startsWith('subj:')) value = row.subjects.get(effectiveSort.slice(5))?.avg ?? null;
        else if (effectiveSort.startsWith('currEvt:')) {
          const rest = effectiveSort.slice(8), sep = rest.indexOf(':');
          if (sep > 0) {
            const sName = rest.slice(0, sep), evId = rest.slice(sep + 1);
            const ev = (currentEventsBySubj.get(sName) || []).find(x => x.id === evId);
            const item = ev ? ev.byTz.get(t.tz) : null;
            value = item && item.score != null && Number.isFinite(Number(item.score)) ? Number(item.score) : null;
          }
        }
        return [t.tz, value];
      }));
      const sign = effectiveDir === 'desc' ? -1 : 1;
      students.sort((a, b) => {
        if (effectiveSort === 'class') return sign * classOrder(a, b);
        const av = values.get(a.tz), bv = values.get(b.tz);
        if (av == null || bv == null) return av == null ? bv == null ? classOrder(a, b) : 1 : -1;
        return sign * (av - bv) || classOrder(a, b);
      });
      const bagrut = mode === 'bagrut' ? this.buildBagrutModel(students, grade, st, gradeRoster) : null;
      const combined = mode === 'combined' && typeof CombinedSheet !== 'undefined'
        ? CombinedSheet.buildModel(students, grade, st, { currentSubjects: visibleSubjects, subjectsOf: tz => byId.get(tz)?.subjects, gradeRoster }) : null;
      return { viewMode, grade, mode, counts, activeStatuses, baseTotal, tagSummary, activeTag, gradeFreeTags, prep: null, students: bagrut ? bagrut.visibleStudents : combined ? combined.visibleStudents : students, allFilteredStudents: students, byId, subjects, visibleSubjects, hiddenSubjects, sparseSubjects, columns, currentEventsBySubj, currentExpanded, bagrut, combined, unmatched, all };
    },
    render(app) {
      const host = document.getElementById('trackingRoot');
      if (!host) return;
      const st = app.state.tracking, f = app.state.filters, m = this.model(app);
      const viewMode = m.viewMode;
      const mode = m.mode, bagrut = m.bagrut, combined = m.combined;
      const sortState = key => `data-tracking-sort="${E(key)}" aria-sort="${st.sort === key ? st.sortDir === 'desc' ? 'descending' : 'ascending' : 'none'}"`;
      const sortButton = (key, label) => `<button type="button" class="tracking-sort" data-tracking-sort="${E(key)}">${E(label)} <span aria-hidden="true">${st.sort === key ? st.sortDir === 'desc' ? '▼' : '▲' : '⇅'}</span></button>`;
      const lightSortButton = (isPrep = false) => {
        const lbl = isPrep ? 'מיון לפי רמזור שכבתי' : 'מיון לפי רמזור';
        return `<button type="button" class="tracking-sort tracking-light-sort" data-tracking-sort="status" aria-label="${lbl}" title="${lbl}"><span aria-hidden="true">${st.sort === 'status' ? st.sortDir === 'desc' ? '▼' : '▲' : '⇅'}</span></button>`;
      };
      const screenTitle = viewMode === 'subjectPrep' ? 'מיפוי מקצוע לבגרות' : 'סדין שכבתי';
      const canFs = typeof document === 'undefined' || document.fullscreenEnabled !== false;
      const isFs = typeof document !== 'undefined' && !!document.fullscreenElement;
      const fsLabel = isFs ? 'יציאה ממסך מלא' : 'מסך מלא';
      const fsBtnHtml = canFs
        ? `<button type="button" class="tracking-fs-btn" data-tracking-fullscreen data-fs="${isFs ? 'on' : 'off'}" aria-pressed="${isFs}" aria-label="${fsLabel}" title="${fsLabel}"><svg class="tracking-fs-ico-enter" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg><svg class="tracking-fs-ico-exit" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3"/></svg></button>`
        : '';
      const backBtnHtml = st.origin === 'weakness'
        ? '<button type="button" class="tracking-back-btn" data-tracking-back data-act="trackingBack" title="חזרה לסימני דאגה"><span class="ui-back-arrow" aria-hidden="true">→</span> חזרה לסימני דאגה</button>'
        : '<button type="button" class="tracking-back-btn" data-tracking-back title="חזרה לדשבורד"><span class="ui-back-arrow" aria-hidden="true">→</span> חזרה לדשבורד</button>';
      const cloudStatusEl = typeof document !== 'undefined' && typeof document.getElementById === 'function'
        ? document.getElementById('headerCloudStatus') : null;
      const cloudStatusText = cloudStatusEl && cloudStatusEl.textContent ? cloudStatusEl.textContent.trim() : '';
      const cloudChipHtml = cloudStatusText
        ? `<span class="tracking-topbar-sync" title="${E(cloudStatusText)}">${E(cloudStatusText)}</span>`
        : '';
      const topBarHtml = `<header class="tracking-heading tracking-topbar">
        <div class="tracking-topbar-start">
          ${backBtnHtml}
          ${fsBtnHtml}
          <h2>${screenTitle}</h2>
        </div>
        <div class="tracking-topbar-end tracking-actions">
          ${cloudChipHtml}
          <button type="button" class="btn btn-ghost tracking-topbar-action" data-act="trackingAlerts">🔔 שליחת התראות</button>
          <button type="button" class="btn btn-ghost tracking-topbar-action" data-tracking-print>הדפסת רשימת מעקב</button>
        </div>
      </header>`;

      if (viewMode === 'subjectPrep') {
        const prep = m.prep;
        const showGroupCol = prep.selectedGroupId === 'all';
        const showCurrentCol = prep.showCurrent;
        const prepCurrentExp = showCurrentCol && prep.currentExpanded;
        const hasExpanded = prep.expanded.size > 0 || prepCurrentExp;
        const pinRowSpan = hasExpanded ? ' rowspan="2"' : '';
        const currentSpan = showCurrentCol ? (prepCurrentExp ? 1 + prep.prepEvents.length : 1) : 0;
        const bagrutColCount = prep.mainCols.reduce((n, col) => n + (prep.expanded.has(col.code) ? 3 : 1), 0);
        const totalExtraCols = (showGroupCol ? 1 : 0) + currentSpan + bagrutColCount;

        const coreTabs = prep.coreSubjects.map(s =>
          `<button type="button" class="tracking-context-tab tracking-prep-subj-btn" data-tracking-prep-subject="${E(s.key)}" aria-pressed="${prep.subject?.key === s.key}">${E(s.name)}</button>`
        ).join('');
        const majorSelected = prep.subject?.kind === 'major' ? prep.subject.key : '';
        const majorSelect = prep.activeMajors.length
          ? `<select class="tracking-prep-major-select${majorSelected ? ' is-active' : ''}" data-tracking-prep-major aria-label="בחירת מגמה">
              <option value=""${!majorSelected ? ' selected' : ''}>מגמות</option>
              ${prep.activeMajors.map(mj => `<option value="${E(mj.key)}"${mj.key === majorSelected ? ' selected' : ''}>${E(mj.name)}</option>`).join('')}
            </select>`
          : '';

        const levelSegHtml = prep.isVarUnits && prep.availableLevels.length > 0
          ? `<div class="tracking-prep-levels" role="group" aria-label="סינון לפי רמת יח״ל">
              <button type="button" class="tracking-prep-level-btn" data-tracking-prep-level="all" aria-pressed="${prep.selectedLevel === 'all'}">כל הרמות <span class="tracking-prep-grp-count">(${prep.levelCounts.all})</span></button>
              ${prep.availableLevels.map(lv =>
                `<button type="button" class="tracking-prep-level-btn" data-tracking-prep-level="${E(lv)}" aria-pressed="${prep.selectedLevel === lv}">${E(lv)} יח״ל <span class="tracking-prep-grp-count">(${prep.levelCounts[lv] || 0})</span></button>`
              ).join('')}
            </div>`
          : '';

        const totalVisibleAssigned = new Set(prep.visibleGroups.flatMap(g => g.members)).size;
        const renderGroupOption = grp =>
          `<option value="${E(grp.groupId)}"${prep.selectedGroupId === grp.groupId ? ' selected' : ''} title="${E(grp.pillTitle)}">${E(grp.pillLabel)} (${grp.members.length})</option>`;
        let groupPickerHtml = '';
        if (prep.visibleGroups.length) {
          let optionsHtml = `<option value="all"${prep.selectedGroupId === 'all' ? ' selected' : ''}>כל הקבוצות (${totalVisibleAssigned})</option>`;
          if (prep.isVarUnits && prep.selectedLevel === 'all') {
            const byLv = new Map();
            prep.visibleGroups.forEach(grp => {
              const lvKey = grp.level || '';
              if (!byLv.has(lvKey)) byLv.set(lvKey, []);
              byLv.get(lvKey).push(grp);
            });
            const lvOrder = ['3', '4', '5', ''];
            lvOrder.forEach(lvKey => {
              const list = byLv.get(lvKey);
              if (!list || !list.length) return;
              const lbl = lvKey ? `${lvKey} יח"ל` : 'ללא רמה';
              optionsHtml += `<optgroup label="${E(lbl)}">${list.map(renderGroupOption).join('')}</optgroup>`;
            });
          } else {
            optionsHtml += prep.visibleGroups.map(renderGroupOption).join('');
          }
          const cycle = ['all', ...prep.visibleGroups.map(g => g.groupId)];
          const curIdx = Math.max(0, cycle.indexOf(prep.selectedGroupId));
          const prevId = cycle[(curIdx - 1 + cycle.length) % cycle.length];
          const nextId = cycle[(curIdx + 1) % cycle.length];
          const targetLabel = gid => {
            if (gid === 'all') return `כל הקבוצות (${totalVisibleAssigned})`;
            const g = prep.visibleGroups.find(x => x.groupId === gid);
            return g ? `${g.pillLabel} (${g.members.length})` : '';
          };
          const selectTitle = prep.selectedGroup ? prep.selectedGroup.pillTitle : `כל הקבוצות (${totalVisibleAssigned} חניכים)`;
          groupPickerHtml = `<div class="tracking-prep-group-picker">
            <select class="tracking-prep-group-select" data-tracking-prep-group-select aria-label="קבוצת לימוד" title="${E(selectTitle)}">${optionsHtml}</select>
            <div class="tracking-prep-group-stepper" role="group" aria-label="מעבר מהיר בין קבוצות">
              <button type="button" class="tracking-prep-step-btn" data-tracking-prep-group-step="-1" aria-label="קבוצה קודמת" title="${E(`קבוצה קודמת: ${targetLabel(prevId)}`)}">›</button>
              <button type="button" class="tracking-prep-step-btn" data-tracking-prep-group-step="1" aria-label="קבוצה הבאה" title="${E(`קבוצה הבאה: ${targetLabel(nextId)}`)}">‹</button>
            </div>
          </div>`;
        } else {
          groupPickerHtml = `<span class="tracking-muted">אין קבוצות לימוד פעילות ב${E(prep.subject?.name || 'מקצוע זה')} לשכבת ${E(Util.gl(m.grade))}.</span>`;
        }

        const filterDefs = [
          ['low', 'מתחת ל-60', 'is-low'],
          ['mid', '60–69', 'is-mid'],
          ['high', '70+', 'is-high'],
          ['noGrade', 'ללא ציון שוטף', 'is-nograde'],
          ['unmarked', 'ללא רמזור', 'is-unmarked']
        ];
        const filterPills = filterDefs.map(([k, lbl, cls]) =>
          `<button type="button" class="tracking-prep-filter-btn${cls ? ` ${cls}` : ''}" data-tracking-prep-filter="${k}" aria-pressed="${prep.activePrepFilters.includes(k)}">${lbl} <span>${prep.filterCounts[k]}</span></button>`
        ).join('');
        const prepFilterCountHtml = prep.activePrepFilters.length > 0
          ? `<span class="tracking-filter-count">מוצגים ${prep.visibleStudents.length} מתוך ${prep.filterCounts.all}</span>`
          : '';

        const prepSubjKey = prep.subject?.name || prep.subject?.id || 'prep';
        const prepColDefs = [
          ...(showGroupCol ? [{ key: 'prep:group', defPx: COL_WIDTH_DEFAULTS.prepGroup, cls: 'tracking-prep-col-group' }] : []),
          ...(showCurrentCol ? [
            { key: 'prep:current', defPx: COL_WIDTH_DEFAULTS.prepCurrent, cls: 'tracking-prep-col-current' },
            ...(prepCurrentExp ? prep.prepEvents.map(ev => ({ key: `evt:${prepSubjKey}:${ev.id}`, defPx: COL_WIDTH_DEFAULTS.event, cls: 'tracking-event-col' })) : [])
          ] : []),
          ...prep.mainCols.flatMap(col => prep.expanded.has(col.code)
            ? [
              { key: `bagrutSub:${col.code}:submission`, defPx: COL_WIDTH_DEFAULTS.bagrutSub, cls: 'tracking-bagrut-col-sub' },
              { key: `bagrutSub:${col.code}:exam`, defPx: COL_WIDTH_DEFAULTS.bagrutSub, cls: 'tracking-bagrut-col-sub' },
              { key: `bagrutSub:${col.code}:final`, defPx: COL_WIDTH_DEFAULTS.bagrutSub, cls: 'tracking-bagrut-col-sub' }
            ]
            : [{ key: `bagrut:${col.code}`, defPx: COL_WIDTH_DEFAULTS.bagrutMain, cls: 'tracking-bagrut-col-main' }])
        ];
        const prepBuiltCols = buildScrollCols(prepColDefs, st.colWidths);
        const prepColsHtml = prepBuiltCols.html;
        const prepHasCustomWidths = !!(st.colWidths && prepColDefs.some(d => st.colWidths[d.key] != null));
        const anyGradeColWidths = Object.keys(st.colWidths || {}).length > 0;

        const canExpandPrepCurrent = showCurrentCol && prep.prepEvents.length > 0;
        const prepCurrentHeadCell = !showCurrentCol ? '' : prepCurrentExp
          ? `<th class="tracking-prep-th-current tracking-prep-th-current-group" colspan="${1 + prep.prepEvents.length}">
              <div class="tracking-current-super-head"><span>ציונים שוטפים</span>
              <button type="button" class="tracking-bagrut-expand-btn tracking-current-expand-btn" data-tracking-prep-current-expand aria-expanded="true" aria-label="קיפול אירועי הערכה" title="קיפול אירועי הערכה">▾</button></div></th>`
          : `<th class="tracking-prep-th-current"${pinRowSpan} ${sortState('prepCurrent')}>
              <div class="tracking-column-head">${sortButton('prepCurrent', 'שוטף')}${canExpandPrepCurrent ? `<button type="button" class="tracking-bagrut-expand-btn tracking-current-expand-btn" data-tracking-prep-current-expand aria-expanded="false" aria-label="פתיחת אירועי הערכה בשוטף" title="פתיחת אירועי הערכה בשוטף (${prep.prepEvents.length})">▸</button>` : ''}</div>${colResizerHtml('prep:current', COL_WIDTH_DEFAULTS.prepCurrent)}</th>`;

        const prepHeadRow1 = [
          ...(showGroupCol ? [`<th class="tracking-prep-th-group"${pinRowSpan} ${sortState('prepGroup')}>${sortButton('prepGroup', 'קבוצה / מורה')}${colResizerHtml('prep:group', COL_WIDTH_DEFAULTS.prepGroup)}</th>`] : []),
          ...(prepCurrentHeadCell ? [prepCurrentHeadCell] : []),
          ...prep.mainCols.map(col => renderBagrutMainColHeader(col, prep.expanded, hasExpanded, st, sortState))
        ].join('');

        const prepCurrentSubRow = prepCurrentExp
          ? `<th class="tracking-event-subth tracking-event-subth-avg" ${sortState('prepCurrent')}>${sortButton('prepCurrent', 'ממוצע')}${colResizerHtml('prep:current', COL_WIDTH_DEFAULTS.prepCurrent)}</th>` +
            prep.prepEvents.map(ev => renderEventSubHeader(ev, `prepEvt:${ev.id}`, st, sortState, `evt:${prepSubjKey}:${ev.id}`)).join('')
          : '';
        const prepBagrutSubCells = prep.expanded.size > 0
          ? renderBagrutSubHeaders(prep.mainCols, prep.expanded, st, sortState).replace(/^<tr>|<\/tr>$/g, '')
          : '';
        const prepHeadRow2 = hasExpanded ? `<tr>${prepCurrentSubRow}${prepBagrutSubCells}</tr>` : '';

        const prepBody = prep.visibleStudents.map(t => {
          const status = Tracking.get(t.tz).status, tint = status ? ` tracking-tint tracking-${status}` : '';
          const subj = prep.subjByTz.get(t.tz);
          const curTier = subjCurrentTier(subj, t);
          const curMissed = subjectMissedCount(subj, t);
          const hasCurrContent = !!(subj && (subj.avg != null || curMissed > 0));
          const curNoGradeTitle = subj && subj.avg == null && curMissed > 0
            ? `אין ציון שוטף — ${curMissed === 1 ? 'החמצה אחת' : `${curMissed} החמצות`}`
            : '';
          const groupLabel = (prep.groupLabelsByTz.get(t.tz) || []).join(' · ');
          const byCol = prep.mainItemsByTz.get(t.tz) || new Map();
          const bagrutCells = prep.mainCols.map(col => renderBagrutMainColCell(col, byCol.get(col.code) || null, t, prep.expanded, prep.passGrade)).join('');
          const eventCells = prepCurrentExp ? prep.prepEvents.map(ev => renderEventCell(ev, t)).join('') : '';
          const nameTip = `${t.name} · ${Config.classLabel(t.classKey)}`;
          return `<tr><td class="tracking-pin tracking-pin-light${tint}">${traffic(t.tz, true)}</td>
            <td class="tracking-pin tracking-pin-name${tint}"><div class="tracking-person"><button type="button" class="tracking-name" data-act="openProfile" data-tz="${E(t.tz)}" title="${E(nameTip)}">${E(t.name)}</button></div></td>
            <td class="tracking-pin tracking-pin-notes">${notesCell(t.tz, true, t, m.gradeFreeTags)}</td>
            ${showGroupCol ? `<td class="tracking-prep-group-cell" title="${E(groupLabel)}">${E(groupLabel)}</td>` : ''}
            ${showCurrentCol ? `<td class="tracking-grade tracking-prep-current-cell${curTier ? ` tracking-grade-${curTier}` : ''}" data-tracking-cell="prepCurrent"${curNoGradeTitle ? ` title="${E(curNoGradeTitle)}"` : ''}>${hasCurrContent ? SadinView.subjectCell(subj, t) : ''}</td>${eventCells}` : ''}
            ${bagrutCells}</tr>`;
        }).join('');

        const renderUnassignedItem = entry => {
          const status = Tracking.get(entry.t.tz).status;
          const dotCls = status ? ` tracking-prep-dot-${status}` : '';
          const tip = `${entry.t.name} · ${Config.classLabel(entry.t.classKey)}${entry.detailTitle ? ` · ${entry.detailTitle}` : ''}`;
          return `<li title="${E(tip)}"><span class="tracking-prep-dot${dotCls}" aria-hidden="true"></span>
            <button type="button" class="tracking-name" data-act="openProfile" data-tz="${E(entry.t.tz)}" title="${E(tip)}">${E(entry.t.name)}</button>${entry.statusText ? `<span class="tracking-prep-unassigned-status"> · ${E(entry.statusText)}</span>` : ''}</li>`;
        };
        const unassignedHtml = prep.unassigned.total > 0
          ? `<details class="tracking-prep-unassigned ui-disclosure" data-tracking-details="prep-unassigned">
              <summary>חניכי שכבת ${E(Util.gl(m.grade))} שאינם משובצים לקבוצה ב${E(prep.subject?.name || '')} (${prep.unassigned.total})</summary>
              <div class="tracking-prep-unassigned-body">
                <ul class="tracking-prep-unassigned-list">${prep.unassigned.all.map(renderUnassignedItem).join('')}</ul>
              </div>
            </details>`
          : '';

        const hasActivePrepFilters = prep.activePrepFilters.length > 0;
        replace(host, `${topBarHtml}
          ${Tracking.error ? `<p role="alert">${E(Tracking.error)}</p>` : ''}
          <section class="tracking-prep-card" data-tracking-surface="prep" aria-label="מיפוי מקצוע לבגרות">
            <div class="tracking-context-bar tracking-prep-context">
              <div class="tracking-prep-row-start">
                <div class="tracking-context-selects">
                  <label><span class="tracking-filter-label">שכבה</span><select data-tracking-field="grade" aria-label="שכבה" title="שכבה">${Util.GRADE_KEYS.map(g => option(g, Util.gl(g), m.grade)).join('')}</select></label>
                </div>
                <div class="tracking-context-tabs tracking-prep-subjects" role="group" aria-label="בחירת מקצוע">${coreTabs}${majorSelect}</div>
              </div>
              <div class="tracking-toolbar-tools tracking-prep-tools">
                ${typeof Vault30 !== 'undefined' && typeof Vault30.isAvailable === 'function' && Vault30.isAvailable()
                  ? `<span class="vault30-toggle-wrap"><button type="button" class="vault30-toggle-btn" data-act="vault30Toggle" aria-pressed="${String(Vault30.useVault30)}">כולל ציוני כספת</button><button type="button" class="vault30-jump-btn" data-act="vault30OpenImport" title="ניהול ורענון כספת 30% ביבוא נתונים">${E(Vault30.syncTimeLabel() || 'כספת ↗')}</button></span>`
                  : ''}
                <label class="tracking-prep-current-toggle"><input type="checkbox" data-tracking-prep-current${prep.showCurrent ? ' checked' : ''}> שלב שוטף</label>
                <button type="button" class="btn btn-ghost tracking-prep-copy" data-tracking-prep-copy>📋 העתק רשימת חיזוק</button>
                ${anyGradeColWidths ? '<button type="button" class="tracking-reset tracking-reset-widths" data-tracking-reset-widths>איפוס רוחב עמודות</button>' : ''}
              </div>
            </div>
            <div class="tracking-prep-focus-bar" role="region" aria-label="מיקוד רמה, קבוצת לימוד וסינון">
              <div class="tracking-prep-focus-start">
                ${levelSegHtml}
                ${groupPickerHtml}
              </div>
              <div class="tracking-toolbar-filters tracking-prep-filters${hasActivePrepFilters ? ' has-active-filters' : ''}" role="group" aria-label="סינון מהיר">${prepFilterCountHtml}${filterPills}</div>
            </div>
          </section>
          <div class="tracking-scroll tracking-scroll-prep tracking-sheet-open tracking-bagrut-open tracking-prep-open" data-tracking-surface="prep" tabindex="0" role="region" aria-label="טבלת מיפוי מקצוע לבגרות"><table id="trackingSheetTable" class="tracking-table${prepHasCustomWidths ? ' tracking-has-col-widths' : ''}" style="--tracking-grade-count:${totalExtraCols};--tracking-cols-width:${prepBuiltCols.total}px">
            <colgroup><col class="tracking-col-light"><col class="tracking-col-name"><col class="tracking-col-notes">${prepColsHtml}</colgroup>
            <thead><tr>
              <th class="tracking-pin tracking-pin-light"${pinRowSpan} ${sortState('status')}>${lightSortButton(true)}</th>
              <th class="tracking-pin tracking-pin-name"${pinRowSpan} ${sortState('class')}>${sortButton('class', 'חניך')}${pinNameResizerHtml}</th>
              <th class="tracking-pin tracking-pin-notes"${pinRowSpan} ${sortState('notes')}><div class="tracking-notes-head">${sortButton('notes', 'הערות')}</div>${pinResizerHtml}</th>
              ${prepHeadRow1}
            </tr>${prepHeadRow2}</thead>
            <tbody>${prepBody || `<tr class="tracking-empty-row"><td colspan="${3 + totalExtraCols}" class="tracking-empty-cell"><span class="tracking-empty-msg">אין חניכים בסינון הנוכחי.</span></td></tr>`}</tbody>
          </table></div>
          ${unassignedHtml}`, () => { this.applyPinnedWidth(app); this.fitViewport(); });
        this.positionPopovers();
        return;
      }

      const classes = [...new Set(m.all.filter(t => t.gradeKey === m.grade).map(t => t.classKey))].sort(natural);
      const currentOpen = (mode === 'current' || (app._trackingClosing && app._trackingLastMode === 'current')) && m.subjects.length > 0;
      const bagrutMode = mode === 'bagrut' && !!bagrut;
      const bagrutOpen = bagrutMode && (bagrut.mainCols.length > 0 || bagrut.hasExtras);
      const bagrutEmpty = bagrutMode && !bagrutOpen;
      const combinedOpen = mode === 'combined' && !!combined;
      app._combinedModel = combinedOpen ? combined : null;
      const oldCsTip = typeof document !== 'undefined' && typeof document.getElementById === 'function' ? document.getElementById('csCurrentTooltip') : null;
      if (oldCsTip) oldCsTip.hidden = true;
      const sheet = currentOpen || bagrutMode || combinedOpen;
      const inWsIntro = !!(typeof document !== 'undefined' && document.body &&
        (document.body.classList.contains('tracking-workspace-prep') || document.body.classList.contains('tracking-workspace-entering')));
      const opening = sheet && !inWsIntro && !app._trackingClosing && (!host.querySelector('.tracking-sheet-open') || app._trackingReopening);

      const renderBagrutCells = t => {
        const byCode = bagrut.mainItemsByTz.get(t.tz) || new Map();
        const extras = bagrut.extrasByTz.get(t.tz) || [];
        const parts = bagrut.mainCols.map(col => renderBagrutMainColCell(col, byCode.get(col.code) || null, t, bagrut.expanded, bagrut.passGrade));
        if (bagrut.hasExtras) {
          const chips = extras.map(item => bagrutChip(item, bagrut.passGrade, t.tz, true)).join('');
          const extraBlkCls = bagrut.mainCols.length > 0 ? ' tracking-subject-start tracking-block-start' : '';
          parts.push(`<td class="tracking-grade tracking-bagrut-extra-cell${extraBlkCls}">${chips ? `<div class="tracking-bagrut-chips">${chips}</div>` : ''}</td>`);
        }
        return parts.join('');
      };

      const hasExpandedCurrent = currentOpen && m.currentExpanded && m.currentExpanded.size > 0;
      const currentSubColCount = currentOpen
        ? m.columns.reduce((n, col) => n + (col.subject && m.currentExpanded.has(col.subject) ? 1 + (m.currentEventsBySubj.get(col.subject) || []).length : 1), 0)
        : 0;
      const bagrutSubColCount = bagrutOpen
        ? bagrut.mainCols.reduce((n, col) => n + (bagrut.expanded.has(col.code) ? 3 : 1), 0) + (bagrut.hasExtras ? 1 : 0)
        : bagrutEmpty ? 1 : 0;
      const gradeColCount = currentOpen ? currentSubColCount : bagrutMode ? bagrutSubColCount : combinedOpen ? combined.totalColCount : 0;

      const bodyRows = m.students.map((t, rowIdx) => {
        const row = m.byId.get(t.tz);
        const status = Tracking.get(t.tz).status, tint = status ? ` tracking-tint tracking-${status}` : '';
        const nameTip = `${t.name} · ${Config.classLabel(t.classKey)}`;
        const emptyCell = bagrutEmpty && rowIdx === 0
          ? `<td class="tracking-bagrut-empty-td" rowspan="${m.students.length}" role="status"><div class="tracking-bagrut-empty-box">${E(bagrut.emptyMessage)}</div></td>`
          : '';
        const csRowClasses = combinedOpen ? [st.combinedActiveTz === t.tz ? 'cs-row-active' : '', combined.rowInfo.get(t.tz)?.demoted ? 'cs-row-demoted' : ''].filter(Boolean).join(' ') : '';
        const activeRowCls = csRowClasses ? ` class="${csRowClasses}"` : '';
        const rowAttr = combinedOpen ? ` data-cs-row="${E(t.tz)}"${activeRowCls}` : '';
        const pinLightTd = `<td class="tracking-pin tracking-pin-light${tint}">${traffic(t.tz)}</td>`;
        const pinNameTd = `<td class="tracking-pin tracking-pin-name${tint}"><div class="tracking-person"><button type="button" class="tracking-name" data-act="openProfile" data-tz="${E(t.tz)}" title="${E(nameTip)}">${E(t.name)}</button></div></td>`;
        const pinNotesTd = `<td class="${sheet ? 'tracking-pin tracking-pin-notes' : 'tracking-notes-wide'}">${sheet ? notesCell(t.tz, true, t, m.gradeFreeTags) : rowNotes(t.tz, t, m.gradeFreeTags)}</td>`;
        const pinNameTdCombined = combinedOpen ? `<td class="tracking-pin tracking-pin-name${tint}">${CombinedSheet.renderNameCellInner(combined, t, nameTip, combinedNotesCell(t.tz, t, m.gradeFreeTags))}</td>` : pinNameTd;
        const pinnedTds = combinedOpen ? `${pinLightTd}${pinNameTdCombined}` : `${pinLightTd}${pinNameTd}${pinNotesTd}`;
        return `<tr${rowAttr}>${pinnedTds}
          ${currentOpen ? m.columns.map(col => {
            const overall = col.key === 'avg' ? SadinView.overallCell(row) : null;
            const subj = col.key === 'avg' ? null : row?.subjects?.get(col.subject);
            const tier = currentGradeTier(col, row, t);
            const isExp = !!(col.subject && m.currentExpanded.has(col.subject));
            const evs = isExp ? (m.currentEventsBySubj.get(col.subject) || []) : [];
            const expAvgCls = isExp ? ` tracking-current-exp-start${evs.length === 0 ? ' tracking-current-exp-end' : ''}` : '';
            const cellInner = col.key === 'avg'
              ? (row?.overall != null ? overall.html : '')
              : (subj && (subj.avg != null || subjectMissedCount(subj, t) > 0) ? SadinView.subjectCell(subj, t) : '');
            const avgCell = `<td class="tracking-grade${col.subject && col.subject === st.focusSubject ? ' tracking-column-focus' : ''}${tier ? ` tracking-grade-${tier}` : ''}${expAvgCls}" data-tracking-cell="${E(col.key)}"${overall && row?.overall != null ? ` title="${E(overall.title)}"` : ''}>${cellInner}</td>`;
            if (isExp) {
              return avgCell + evs.map((ev, evIdx) => renderEventCell(ev, t, evIdx === evs.length - 1 ? 'tracking-current-exp-end' : '')).join('');
            }
            return avgCell;
          }).join('') : bagrutOpen ? renderBagrutCells(t) : combinedOpen ? CombinedSheet.renderRowCells(combined, t) : emptyCell}</tr>`;
      });
      const body = (combinedOpen && combined.demotedStudents.length)
        ? bodyRows.slice(0, combined.mainStudents.length).join('') + CombinedSheet.renderDemotedDivider(combined, 2 + combined.totalColCount) +
          (combined.demotedOpen ? bodyRows.slice(combined.mainStudents.length).join('') : '')
        : bodyRows.join('');

      const hasSubjectSuperRow = bagrutOpen && bagrut.subjectGroups.length > 0;
      const hasExpandedBagrut = bagrutOpen && bagrut.expanded.size > 0;
      const hasExpandedCombined = combinedOpen && combined.hasExpanded;
      const headerRowCount = combinedOpen ? combined.headerRowCount : hasSubjectSuperRow ? (hasExpandedBagrut ? 3 : 2) : ((hasExpandedCurrent || hasExpandedCombined) ? 2 : 1);
      const pinRowSpan = headerRowCount > 1 ? ` rowspan="${headerRowCount}"` : '';

      const currentColDefs = currentOpen ? m.columns.flatMap(col =>
        col.subject && m.currentExpanded.has(col.subject)
          ? [
            { key: col.key, defPx: COL_WIDTH_DEFAULTS.current, cls: '' },
            ...(m.currentEventsBySubj.get(col.subject) || []).map(ev => ({ key: `evt:${col.subject}:${ev.id}`, defPx: COL_WIDTH_DEFAULTS.event, cls: 'tracking-event-col' }))
          ]
          : [{ key: col.key, defPx: COL_WIDTH_DEFAULTS.current, cls: '' }]) : [];
      const currentBuiltCols = buildScrollCols(currentColDefs, st.colWidths);
      const currentColsHtml = currentBuiltCols.html;

      const currentHeadRow1 = currentOpen ? m.columns.map(col => {
        const evs = col.subject ? (m.currentEventsBySubj.get(col.subject) || []) : [];
        const isExp = !!(col.subject && m.currentExpanded.has(col.subject));
        const focusCls = col.subject === st.focusSubject ? ' tracking-column-focus' : '';
        const expandBtn = evs.length
          ? `<button type="button" class="tracking-bagrut-expand-btn tracking-current-expand-btn" data-tracking-current-expand="${E(col.subject)}" aria-expanded="${isExp}" aria-label="${E(`${isExp ? 'קיפול' : 'פתיחת'} אירועי הערכה ב${col.label}`)}" title="${E(`${isExp ? 'קיפול' : 'פתיחת'} אירועי הערכה (${evs.length})`)}">${isExp ? '▾' : '▸'}</button>`
          : '';
        const hideBtn = col.subject && col.subject !== st.focusSubject
          ? `<button type="button" class="tracking-col-hide-btn" data-tracking-hide-col="${E(col.key)}" aria-label="${E(`הסתר עמודת ${col.label} בשכבה זו`)}" title="${E(`הסתר עמודת ${col.label} בשכבה זו`)}">×</button>`
          : '';
        if (isExp) {
          return `<th class="tracking-current-super-th tracking-current-exp-start tracking-current-exp-end${focusCls}" colspan="${1 + evs.length}" data-tracking-column="${E(col.key)}">
            <div class="tracking-column-head"><button type="button" draggable="true" class="tracking-column-drag" data-tracking-drag="${E(col.key)}" aria-label="${E(`סידור עמודת ${col.label}`)}" title="גרור לסידור עמודות · Alt + חץ ימינה/שמאלה">⠿</button>
            <span class="tracking-current-super-label">${E(col.label)}</span>${expandBtn}${hideBtn}</div></th>`;
        }
        return `<th data-tracking-column="${E(col.key)}"${focusCls ? ` class="${focusCls.trim()}"` : ''}${hasExpandedCurrent ? ' rowspan="2"' : ''} ${sortState(col.key)}>
          <div class="tracking-column-head"><button type="button" draggable="true" class="tracking-column-drag" data-tracking-drag="${E(col.key)}" aria-label="${E(`סידור עמודת ${col.label}`)}" title="גרור לסידור עמודות · Alt + חץ ימינה/שמאלה">⠿</button>
          ${sortButton(col.key, col.label)}${expandBtn}${hideBtn}</div>${colResizerHtml(col.key, COL_WIDTH_DEFAULTS.current)}</th>`;
      }).join('') : '';

      const currentHeadRow2 = hasExpandedCurrent
        ? `<tr>${m.columns.filter(col => col.subject && m.currentExpanded.has(col.subject)).map(col => {
          const evs = m.currentEventsBySubj.get(col.subject) || [];
          return `<th class="tracking-event-subth tracking-event-subth-avg tracking-current-exp-start${evs.length === 0 ? ' tracking-current-exp-end' : ''}" ${sortState(col.key)}>${sortButton(col.key, 'ממוצע')}${colResizerHtml(col.key, COL_WIDTH_DEFAULTS.current)}</th>` +
            evs.map((ev, evIdx) => renderEventSubHeader(ev, `currEvt:${col.subject}:${ev.id}`, st, sortState, `evt:${col.subject}:${ev.id}`, evIdx === evs.length - 1 ? 'tracking-current-exp-end' : '')).join('');
        }).join('')}</tr>`
        : '';

      const bagrutHeadRow1 = bagrutOpen ? (hasSubjectSuperRow ? [
        ...bagrut.subjectGroups.map(grp => {
          const span = grp.cols.reduce((n, col) => n + (bagrut.expanded.has(col.code) ? 3 : 1), 0);
          return `<th class="tracking-bagrut-subj-th tracking-bagrut-grp-${grp.groupIndex % 2}${grp.subjectStart ? ' tracking-subject-start' : ''}${grp.blockStart ? ' tracking-block-start' : ''}" colspan="${span}" data-tracking-bagrut-subj="${E(grp.key)}">${E(grp.label)}</th>`;
        }),
        ...(bagrut.hasExtras ? [`<th class="tracking-bagrut-th tracking-bagrut-th-extra${bagrut.mainCols.length > 0 ? ' tracking-subject-start tracking-block-start' : ''}"${pinRowSpan}>נוספים${colResizerHtml('__extra', COL_WIDTH_DEFAULTS.bagrutExtra)}</th>`] : [])
      ].join('') : [
        ...(bagrut.hasExtras ? [`<th class="tracking-bagrut-th tracking-bagrut-th-extra">נוספים${colResizerHtml('__extra', COL_WIDTH_DEFAULTS.bagrutExtra)}</th>`] : [])
      ].join('')) : bagrutEmpty ? '<th class="tracking-bagrut-empty-th">ציוני בגרות</th>' : '';

      const bagrutHeadRow2 = hasSubjectSuperRow
        ? `<tr>${bagrut.mainCols.map(col => renderBagrutMainColHeader(col, bagrut.expanded, hasExpandedBagrut, st, sortState)).join('')}</tr>`
        : '';

      const bagrutHeadRow3 = hasExpandedBagrut
        ? renderBagrutSubHeaders(bagrut.mainCols, bagrut.expanded, st, sortState)
        : '';

      const bagrutColDefs = bagrutOpen ? [
        ...bagrut.mainCols.flatMap(col => bagrut.expanded.has(col.code)
          ? [
            { key: `bagrutSub:${col.code}:submission`, defPx: COL_WIDTH_DEFAULTS.bagrutSub, cls: 'tracking-bagrut-col-sub' },
            { key: `bagrutSub:${col.code}:exam`, defPx: COL_WIDTH_DEFAULTS.bagrutSub, cls: 'tracking-bagrut-col-sub' },
            { key: `bagrutSub:${col.code}:final`, defPx: COL_WIDTH_DEFAULTS.bagrutSub, cls: 'tracking-bagrut-col-sub' }
          ]
          : [{ key: `bagrut:${col.code}`, defPx: COL_WIDTH_DEFAULTS.bagrutMain, cls: 'tracking-bagrut-col-main' }]),
        ...(bagrut.hasExtras ? [{ key: '__extra', defPx: COL_WIDTH_DEFAULTS.bagrutExtra, cls: 'tracking-bagrut-col-extra' }] : [])
      ] : [];
      const bagrutBuiltCols = buildScrollCols(bagrutColDefs, st.colWidths);
      const bagrutColsHtml = bagrutOpen ? bagrutBuiltCols.html : bagrutEmpty ? '<col class="tracking-bagrut-col-empty">' : '';
      const activeColDefs = currentOpen ? currentColDefs : bagrutOpen ? bagrutColDefs : [];
      const colsTotalPx = currentOpen ? currentBuiltCols.total : bagrutOpen ? bagrutBuiltCols.total : combinedOpen ? combined.totalWidth : 0;
      const hasCustomColWidths = !!(st.colWidths && activeColDefs.some(d => st.colWidths[d.key] != null));
      const anyGradeColWidths = Object.keys(st.colWidths || {}).length > 0;

      const SHOW_LEGACY_SHEET_TABS = false;
      const modeButtons = [
        ...(typeof CombinedSheet !== 'undefined' ? [['combined', 'סדין ציונים']] : []),
        ...(SHOW_LEGACY_SHEET_TABS ? [['current', 'ציונים שוטפים'], ['bagrut', 'ציוני בגרות']] : []),
        ['none', 'הערות מעקב']
      ].map(([k, lbl]) => `<button type="button" class="tracking-context-tab tracking-mode-btn${mode === k ? ' active' : ''}" data-tracking-mode="${k}" aria-pressed="${mode === k}">${lbl}</button>`).join('');

      const hiddenControls = mode === 'current' && m.hiddenSubjects && m.hiddenSubjects.length > 0 ? (() => {
        const n = m.hiddenSubjects.length;
        const label = n === 1 ? 'מוסתר מקצוע אחד ▾' : `מוסתרים ${n} מקצועות ▾`;
        return `<details class="tracking-pop tracking-hidden-menu" data-tracking-details="hidden-cols" data-tracking-hidden-menu>
          <summary class="tracking-hidden-trigger">${E(label)}</summary>
          <div class="tracking-pop-body tracking-hidden-pop-body">
            <div class="tracking-hidden-head"><span>עמודות מוסתרות ב${E(Util.gl(m.grade))}</span><button type="button" class="tracking-pop-close" data-tracking-pop-close aria-label="סגור" title="סגור">×</button></div>
            <div class="tracking-hidden-list">${m.hiddenSubjects.map(name =>
              `<button type="button" class="tracking-hidden-item" data-tracking-unhide-col="subj:${E(name)}">+ ${E(name)}</button>`).join('')}</div>
            <button type="button" class="tracking-hidden-all" data-tracking-unhide-all>הצג את כל המוסתרים</button>
          </div></details>`;
      })() : '';

      const sparseControls = mode === 'current' && m.sparseSubjects && m.sparseSubjects.length > 0 ? (() => {
        const n = m.sparseSubjects.length;
        const unit = n === 1 ? 'מקצוע דליל אחד' : `${n} מקצועות דלילים`;
        const lbl = st.showSparseCurrent ? `הסתר ${unit}` : `+ הצג ${unit}`;
        const tip = m.sparseSubjects.map(x => `${x.name} (${x.count}/${x.total})`).join(', ');
        return `<button type="button" class="tracking-sparse-btn" data-tracking-toggle-sparse aria-pressed="${!!st.showSparseCurrent}" title="${E(tip)}">${E(lbl)}</button>`;
      })() : '';

      const resetControls = mode === 'current' && (app._trackingSavedColumns.length || (st.hiddenCols && st.hiddenCols.length) || anyGradeColWidths)
        ? '<button type="button" class="tracking-reset" data-tracking-reset>איפוס סדר עמודות</button>'
        : mode === 'bagrut' && anyGradeColWidths
          ? '<button type="button" class="tracking-reset tracking-reset-widths" data-tracking-reset-widths>איפוס רוחב עמודות</button>'
          : '';

      const tagChipsList = m.activeTag && !m.tagSummary.some(x => x.tag === m.activeTag)
        ? [...m.tagSummary, { tag: m.activeTag, count: 0 }]
        : m.tagSummary;
      const tagChipsHtml = tagChipsList.length
        ? `<span class="tracking-filter-sep" aria-hidden="true"></span><div class="tracking-tag-filters" role="group" aria-label="סינון לפי תגית">${tagChipsList.map(item =>
          `<button type="button" class="tracking-tag-filter" data-tracking-tag-filter="${E(item.tag)}" aria-pressed="${m.activeTag === item.tag}">${E(item.tag)} <span>${item.count}</span></button>`).join('')}</div>`
        : '';

      const hasActiveStatusFilter = m.activeStatuses.length > 0;
      const hasActiveFilter = hasActiveStatusFilter || Boolean(m.activeTag);
      const filterCountHtml = hasActiveFilter
        ? `<span class="tracking-filter-count">מוצגים ${m.students.length} מתוך ${m.baseTotal}</span>`
        : '';

      const vaultAvailable = typeof Vault30 !== 'undefined' && typeof Vault30.isAvailable === 'function' && Vault30.isAvailable();
      const combinedSplitHtml = combinedOpen && !combined.hasFocus
        ? CombinedSheet.renderSplitPane(combined, st, {
          lightWidth: 44,
          sortState,
          sortButton,
          lightSortButton,
          renderPinnedCells: (t, cm) => {
            const status = Tracking.get(t.tz).status, tint = status ? ` tracking-tint tracking-${status}` : '';
            const nameTip = `${t.name} · ${Config.classLabel(t.classKey)}`;
            return `<td class="tracking-pin tracking-pin-light${tint}">${traffic(t.tz)}</td>` +
              `<td class="tracking-pin tracking-pin-name${tint}">${CombinedSheet.renderNameCellInner(cm, t, nameTip, combinedNotesCell(t.tz, t, m.gradeFreeTags))}</td>`;
          }
        })
        : '';
      const combinedFocusTableHtml = combinedOpen && combined.hasFocus
        ? `<div class="cs-focus-layout">
            <div class="tracking-scroll tracking-scroll-grade tracking-sheet-open tracking-combined-open cs-focus-scroll" data-tracking-surface="grade" tabindex="0" role="region" aria-label="טבלת מיקוד מקצוע" style="--tracking-name-width:${combined.nameWidth}px"><table id="trackingSheetTable" class="tracking-table" style="width:${44 + combined.nameWidth + combined.totalWidth}px">
              <colgroup><col class="tracking-col-light" style="width:44px"><col class="tracking-col-name" data-cs-col-col="__name" style="width:${combined.nameWidth}px">${CombinedSheet.renderColGroup(combined)}</colgroup><thead><tr>
              <th class="tracking-pin tracking-pin-light cs-th-sortable"${pinRowSpan} data-tracking-sort="status" aria-sort="${CombinedSheet.ariaSortOf(st, 'status')}">${CombinedSheet.pinLightSortButton(st)}</th><th class="tracking-pin tracking-pin-name cs-th-sortable"${pinRowSpan} data-cs-col-th="__name" data-tracking-sort="class" aria-sort="${CombinedSheet.ariaSortOf(st, 'class')}">${CombinedSheet.pinSortButton(st, 'class', 'חניך')}${CombinedSheet.renderColResizer('__name', CombinedSheet.COL_WIDTH_BOUNDS.nameDefault)}</th>${CombinedSheet.renderHeaderRow1(combined)}
              </tr>${CombinedSheet.renderHeaderRow2(combined, st)}</thead><tbody>${body || `<tr class="tracking-empty-row"><td colspan="${2 + gradeColCount}" class="tracking-empty-cell"><span class="tracking-empty-msg">אין חניכים בסינון הנוכחי.</span></td></tr>`}</tbody></table></div>
            ${CombinedSheet.renderFocusBackdrop(combined)}
          </div>`
        : '';
      const mainTableHtml = combinedOpen
        ? (combined.hasFocus ? combinedFocusTableHtml : combinedSplitHtml)
        : `<div class="tracking-scroll tracking-scroll-grade${sheet ? ' tracking-sheet-open' : ''}${bagrutOpen ? ' tracking-bagrut-open' : ''}${bagrutEmpty ? ' tracking-bagrut-empty-mode' : ''}${app._trackingClosing ? ' tracking-sheet-closing' : opening ? ' tracking-sheet-opening' : ''}" data-tracking-surface="grade" tabindex="0" role="region" aria-label="טבלת סדין שכבתי"><table id="trackingSheetTable" class="tracking-table${hasCustomColWidths ? ' tracking-has-col-widths' : ''}" style="--tracking-grade-count:${gradeColCount};--tracking-cols-width:${colsTotalPx}px">
          <colgroup><col class="tracking-col-light"><col class="tracking-col-name"><col class="tracking-col-notes">${currentOpen ? currentColsHtml : bagrutOpen || bagrutEmpty ? bagrutColsHtml : ''}</colgroup><thead><tr>
          <th class="tracking-pin tracking-pin-light"${pinRowSpan} ${sortState('status')}>${lightSortButton()}</th><th class="tracking-pin tracking-pin-name"${pinRowSpan} ${sortState('class')}>${sortButton('class', 'חניך')}${pinNameResizerHtml}</th><th class="${sheet ? 'tracking-pin tracking-pin-notes' : ''}"${pinRowSpan} ${sortState('notes')}><div class="tracking-notes-head">${sortButton('notes', 'הערות')}</div>${sheet ? pinResizerHtml : ''}</th>${currentOpen ? currentHeadRow1 : bagrutOpen || bagrutEmpty ? bagrutHeadRow1 : ''}
          </tr>${currentOpen ? currentHeadRow2 : `${bagrutHeadRow2}${bagrutHeadRow3}`}</thead><tbody>${body || `<tr class="tracking-empty-row"><td colspan="${3 + gradeColCount}" class="tracking-empty-cell"><span class="tracking-empty-msg">${E(bagrutEmpty ? bagrut.emptyMessage : 'אין חניכים בסינון הנוכחי.')}</span></td></tr>`}</tbody></table></div>`;

      replace(host, `${topBarHtml}
        ${Tracking.error ? `<p role="alert">${E(Tracking.error)}</p>` : ''}
        <div class="tracking-table-toolbar tracking-toolbar-grade tracking-grade-unified-bar tracking-filters${hasActiveStatusFilter ? ' has-active-filters' : ''}${combinedOpen ? ' is-combined-mode' : ''}" data-tracking-surface="grade" role="region" aria-label="הקשר, סינון ופעולות טבלה">
          <div class="tracking-toolbar-start">
            <div class="tracking-context-selects tracking-controls">
              <label><span class="tracking-filter-label">שכבה</span><select data-tracking-field="grade" aria-label="שכבה" title="שכבה">${Util.GRADE_KEYS.map(g => option(g, Util.gl(g), m.grade)).join('')}</select></label>
              <label><span class="tracking-filter-label">כיתת אם</span><select data-tracking-field="cls" aria-label="כיתת אם" title="כיתת אם">${option('all', 'כל הכיתות', f.cls)}${classes.map(c => option(c, Config.classLabel(c), f.cls)).join('')}</select></label>
            </div>
            <div class="tracking-context-tabs tracking-mode-switch" role="group" aria-label="מצב הצגת ציונים">${modeButtons}</div>
            <span class="tracking-bar-sep" aria-hidden="true"></span>
            <div class="tracking-toolbar-filters${hasActiveStatusFilter ? ' has-active-filters' : ''}" role="group" aria-label="סינון רמזור ותגיות">${STATUS_KEYS.map(key =>
              `<button type="button" data-tracking-filter="${key}" aria-pressed="${m.activeStatuses.includes(key)}" class="tracking-filter tracking-${key}">${labels[key]} <span>${m.counts[key]}</span></button>`).join('')}${tagChipsHtml}${filterCountHtml}</div>
          </div>
          <div class="tracking-toolbar-tools">${combinedOpen ? CombinedSheet.renderToolbar(combined) : ''}${combinedOpen ? CombinedSheet.render30Toggles(st, vaultAvailable, vaultAvailable && Vault30.useVault30) : ''}${mode === 'bagrut' && vaultAvailable
            ? `<span class="vault30-toggle-wrap"><button type="button" class="vault30-toggle-btn" data-act="vault30Toggle" aria-pressed="${String(Vault30.useVault30)}">כולל ציוני כספת</button><button type="button" class="vault30-jump-btn" data-act="vault30OpenImport" title="ניהול ורענון כספת 30% ביבוא נתונים">${E(Vault30.syncTimeLabel() || 'כספת ↗')}</button></span>`
            : ''}${hiddenControls}${sparseControls}${resetControls}</div>
        </div>
        ${mainTableHtml}
        ${mode === 'current' && !currentOpen ? '<p class="tracking-muted" role="status">אין עדיין נתוני ציונים שוטפים לשכבה/כיתה שנבחרו. המעקב זמין כרגיל.</p>' : ''}
        ${m.unmatched.length ? `<details class="tracking-unmatched ui-disclosure"><summary>חניכים עם מעקב שאינם במצבת הנוכחית (${m.unmatched.length})</summary>
          ${m.unmatched.map(id => `<section><h3>ת״ז ${E(id)}</h3>${traffic(id)}${notesCell(id, false)}</section>`).join('')}</details>` : ''}`, () => { this.applyPinnedWidth(app); this.fitViewport(); this.syncCombinedSplit(); });
      this.closeCsHiddenPortal();
      this.positionPopovers(app);
    },
    fitViewport() {
      const inWorkspace = !!(typeof document !== 'undefined' && document.body && document.body.classList.contains('tracking-workspace'));
      const scroll = document.querySelector(inWorkspace ? '#trackingRoot .tracking-scroll' : '#trackingRoot .tracking-sheet-open');
      if (!scroll) return;
      if (typeof scroll.getClientRects === 'function' && !scroll.getClientRects().length) return;
      const main = document.getElementById('mainContent'), viewport = window.visualViewport;
      const top = viewport ? viewport.offsetTop : 0;
      const vpHeight = viewport ? viewport.height : window.innerHeight;
      const mainScrollable = !!(main && typeof getComputedStyle === 'function' && /^(auto|scroll|hidden|clip)$/.test(getComputedStyle(main).overflowY));
      const scrollTop = mainScrollable ? main.scrollTop : (window.scrollY || 0);
      const baseTop = mainScrollable && typeof main.getBoundingClientRect === 'function' ? main.getBoundingClientRect().top : top;
      const rectTop = typeof scroll.getBoundingClientRect === 'function' ? scroll.getBoundingClientRect().top : 0;
      // Neutralize any transform: translateY(...) on #trackingRoot during workspace prep/entering so table height never jumps mid-animation
      const root = inWorkspace && typeof document.getElementById === 'function' ? document.getElementById('trackingRoot') : null;
      let effectiveTop = rectTop;
      if (root && typeof root.getBoundingClientRect === 'function' && root.parentElement && typeof root.parentElement.getBoundingClientRect === 'function') {
        effectiveTop = root.parentElement.getBoundingClientRect().top + (rectTop - root.getBoundingClientRect().top);
      }
      const unscrolledOffset = Math.max(0, (effectiveTop - baseTop) + scrollTop);
      const containerH = mainScrollable ? main.clientHeight : vpHeight;
      const hasBelow = !!document.querySelector('#trackingRoot .tracking-prep-unassigned, #trackingRoot .tracking-unmatched');
      const isCombined = !!(scroll.classList && scroll.classList.contains('tracking-combined-open'));
      const reserveBottom = hasBelow ? (inWorkspace ? 52 : 56) : (inWorkspace && isCombined ? 20 : 16);
      let rawAvail = Math.floor(containerH - unscrolledOffset - reserveBottom);
      const inIntro = !!(document.body && (document.body.classList.contains('tracking-workspace-prep') || document.body.classList.contains('tracking-workspace-entering')));
      if (inWorkspace && isCombined && !inIntro && rectTop > 0) {
        rawAvail = Math.min(rawAvail, Math.floor(vpHeight - rectTop - (hasBelow ? 52 : 16)));
      }
      const available = inWorkspace
        ? Math.max(280, rawAvail)
        : Math.max(260, Math.min(Math.floor(vpHeight * 0.78), rawAvail));
      const height = `${available}px`;
      if (scroll.style && typeof scroll.style.setProperty === 'function' && scroll.style.getPropertyValue('--tracking-available-height') !== height) {
        scroll.style.setProperty('--tracking-available-height', height);
      }
      if (scroll.style) {
        if (inWorkspace) {
          scroll.style.height = height;
          scroll.style.maxHeight = height;
        } else {
          if (scroll.style.height) scroll.style.height = '';
          if (scroll.style.maxHeight) scroll.style.maxHeight = '';
        }
      }
    },
    syncWorkspaceMode(app, active, opts = {}) {
      if (typeof document === 'undefined' || !document.body) return false;
      const hasShell = !!(typeof document.getElementById === 'function' && (document.getElementById('sidebar') || document.getElementById('appShell')));
      const cancelEnterPending = () => {
        if (!app) return;
        if (typeof app._trackingCancelFsSettle === 'function') { app._trackingCancelFsSettle(); app._trackingCancelFsSettle = null; }
        if (typeof app._trackingCancelFrames === 'function') { app._trackingCancelFrames(); app._trackingCancelFrames = null; }
        if (app._trackingEnterRaf && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(app._trackingEnterRaf); app._trackingEnterRaf = null; }
        if (app._trackingEnterTimer && typeof clearTimeout === 'function') { clearTimeout(app._trackingEnterTimer); app._trackingEnterTimer = null; }
      };
      if (!hasShell) {
        if (!active) document.body.classList.remove('tracking-workspace', 'tracking-workspace-prep', 'tracking-workspace-entering', 'tracking-workspace-leaving');
        return false;
      }
      if (active) {
        const wasActive = document.body.classList.contains('tracking-workspace');
        if (app && app._trackingExitTimer) {
          if (typeof clearTimeout === 'function') clearTimeout(app._trackingExitTimer);
          app._trackingExitTimer = null;
        }
        if (app) app._trackingExiting = false;
        document.body.classList.remove('tracking-workspace-leaving');
        document.body.classList.add('tracking-workspace');
        if (!wasActive) {
          cancelEnterPending();
          // Hold initial hidden state synchronously BEFORE first paint (mirrors groupDesk gd-studio-prep)
          document.body.classList.remove('tracking-workspace-entering');
          document.body.classList.add('tracking-workspace-prep');
          let fsPromise = null;
          if (opts.autoFullscreen !== false && !(app && app._trackingFsRequested)) {
            if (app) app._trackingFsRequested = true;
            fsPromise = requestFs();
          }
          const revealNow = () => {
            if (typeof document === 'undefined' || !document.body || !document.body.classList.contains('tracking-workspace')) return;
            this.fitViewport();
            document.body.classList.remove('tracking-workspace-prep');
            document.body.classList.add('tracking-workspace-entering');
            if (typeof setTimeout === 'function') {
              if (app && app._trackingEnterTimer && typeof clearTimeout === 'function') clearTimeout(app._trackingEnterTimer);
              const timer = setTimeout(() => {
                if (typeof document !== 'undefined' && document.body) document.body.classList.remove('tracking-workspace-entering');
                if (app) app._trackingEnterTimer = null;
              }, 960);
              if (app) app._trackingEnterTimer = timer;
            }
          };
          // In real browsers (requestAnimationFrame present): wait for fullscreen settle (180ms after fullscreenchange / 260ms max) + 2 rAFs before reveal
          if (typeof requestAnimationFrame === 'function') {
            const cancelSettle = afterFullscreenSettle(fsPromise, () => {
              if (app) app._trackingCancelFsSettle = null;
              const cancelFrames = nextFrames(2, () => {
                if (app) app._trackingCancelFrames = null;
                revealNow();
              });
              if (app) app._trackingCancelFrames = cancelFrames;
            });
            if (app) app._trackingCancelFsSettle = cancelSettle;
          } else {
            revealNow();
          }
        }
        return true;
      }
      cancelEnterPending();
      if (app && app._trackingExitTimer) { if (typeof clearTimeout === 'function') clearTimeout(app._trackingExitTimer); app._trackingExitTimer = null; }
      if (app) { app._trackingExiting = false; app._trackingFsRequested = false; }
      document.body.classList.remove('tracking-workspace', 'tracking-workspace-prep', 'tracking-workspace-entering', 'tracking-workspace-leaving');
      exitFs();
      return false;
    },
    exitWorkspace(app) {
      if (app && app._trackingExiting) return;
      const finishExit = () => {
        if (app) {
          app._trackingExiting = false;
          app._trackingFsRequested = false;
          if (typeof app._trackingCancelFsSettle === 'function') { app._trackingCancelFsSettle(); app._trackingCancelFsSettle = null; }
          if (typeof app._trackingCancelFrames === 'function') { app._trackingCancelFrames(); app._trackingCancelFrames = null; }
          if (app._trackingEnterRaf) { if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(app._trackingEnterRaf); app._trackingEnterRaf = null; }
          if (app._trackingEnterTimer) { if (typeof clearTimeout === 'function') clearTimeout(app._trackingEnterTimer); app._trackingEnterTimer = null; }
          if (app._trackingExitTimer) { if (typeof clearTimeout === 'function') clearTimeout(app._trackingExitTimer); app._trackingExitTimer = null; }
        }
        exitFs();
        if (typeof document !== 'undefined' && document.body) {
          document.body.classList.remove('tracking-workspace', 'tracking-workspace-prep', 'tracking-workspace-entering', 'tracking-workspace-leaving');
        }
        if (app.state.tracking.origin === 'weakness' && app.state.tracking.weaknessState) {
          this.returnToWeakness(app);
          return;
        }
        const target = (app._trackingReturnTab && app._trackingReturnTab !== 'tracking' && app._trackingReturnTab !== 'bagrutPrep' && app._trackingReturnTab !== 'profile')
          ? app._trackingReturnTab : 'overview';
        if (typeof app.showTab === 'function') app.showTab(target);
      };
      const canAnimate = typeof window !== 'undefined' &&
        typeof window.requestAnimationFrame === 'function' &&
        !(app && app._trackingInstantExit) &&
        typeof document !== 'undefined' &&
        document.body &&
        document.body.classList.contains('tracking-workspace');
      if (canAnimate && typeof setTimeout === 'function') {
        if (app) app._trackingExiting = true;
        document.body.classList.remove('tracking-workspace-prep', 'tracking-workspace-entering');
        document.body.classList.add('tracking-workspace-leaving');
        const timer = setTimeout(finishExit, 480);
        if (app) app._trackingExitTimer = timer;
      } else {
        finishExit();
      }
    },
    toggleFullscreen() {
      if (typeof document === 'undefined' || document.fullscreenEnabled === false) return false;
      if (fsElement()) return exitFs();
      return requestFs() !== null || !!fsElement();
    },
    syncFullscreenButton() {
      if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return;
      const isFs = !!fsElement();
      const lbl = isFs ? 'יציאה ממסך מלא' : 'מסך מלא';
      document.querySelectorAll('#trackingRoot [data-tracking-fullscreen]').forEach(btn => {
        btn.dataset.fs = isFs ? 'on' : 'off';
        btn.setAttribute('aria-pressed', String(isFs));
        btn.setAttribute('aria-label', lbl);
        btn.setAttribute('title', lbl);
      });
    },
    toggleStatusFilter(app, key) {
      const st = app.state.tracking;
      if (!st || !STATUS_KEYS.includes(key)) return false;
      const cur = activeStatusFilters(st);
      const next = cur.includes(key) ? cur.filter(k => k !== key) : [...cur, key];
      st.statusFilters = next;
      st.statusFilter = next.length === 1 ? next[0] : 'all';
      st.status = next.length === 1 ? next[0] : 'all';
      st._statusSyncKey = next.length === 1 ? next[0] : '';
      return true;
    },
    togglePrepFilter(app, key) {
      const st = app.state.tracking;
      const mapped = normalizePrepFilterKey(key);
      if (!st || !mapped) return false;
      const cur = activePrepFilters(st);
      const next = cur.includes(mapped) ? cur.filter(k => k !== mapped) : [...cur, mapped];
      st.prepFilters = next;
      st.prepFilter = next.length === 1 ? next[0] : 'all';
      st._prepSyncKey = next.length === 1 ? next[0] : '';
      return true;
    },
    stepPrepGroup(app, delta = 1) {
      const m = this.model(app);
      if (m.viewMode !== 'subjectPrep' || !m.prep || !m.prep.visibleGroups.length) return false;
      const cycle = ['all', ...m.prep.visibleGroups.map(g => g.groupId)];
      const curIdx = Math.max(0, cycle.indexOf(m.prep.selectedGroupId));
      const step = delta < 0 ? -1 : 1;
      const nextIdx = (curIdx + step + cycle.length) % cycle.length;
      app.state.tracking.prepGroupId = cycle[nextIdx];
      app.state.tracking.bagrutExpanded = [];
      return true;
    },
    setSheetMode(app, nextMode) {
      if (!['current', 'bagrut', 'combined', 'none'].includes(nextMode)) return;
      const st = app.state.tracking;
      const prevMode = modeOf(st);
      if (typeof clearTimeout === 'function') clearTimeout(app._trackingSheetTimer);
      const wasClosing = app._trackingClosing;
      const visible = !!document.querySelector('#trackingRoot .tracking-sheet-open');
      app._trackingLastMode = prevMode;
      st.sheetMode = nextMode;
      st.sheet = nextMode !== 'none';
      if (nextMode !== 'current' && (st.sort === 'avg' || String(st.sort || '').startsWith('subj:') || String(st.sort || '').startsWith('currEvt:'))) {
        st.sort = 'class'; st.sortDir = 'asc';
      }
      if (nextMode !== 'bagrut' && (String(st.sort || '').startsWith('bagrut:') || String(st.sort || '').startsWith('bagrutSub:'))) {
        st.sort = 'class'; st.sortDir = 'asc';
      }
      if (nextMode !== 'combined' && String(st.sort || '').startsWith('combined:')) {
        st.sort = 'class'; st.sortDir = 'asc';
      }
      if (nextMode === 'combined' && st.sort === 'notes') {
        st.sort = 'class'; st.sortDir = 'asc';
      }
      app._trackingClosing = nextMode === 'none' && visible && prevMode === 'current' &&
        !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      app._trackingReopening = nextMode !== 'none' && wasClosing;
      this.render(app);
      app._trackingReopening = false;
      if (app._trackingClosing) app._trackingSheetTimer = setTimeout(() => {
        app._trackingClosing = false;
        if (app.state.tab === 'tracking' || app.state.tab === 'bagrutPrep') this.render(app);
        else { app.dirty.add('tracking'); app.dirty.add('bagrutPrep'); }
      }, 240);
    },
    setSheet(app, checked) {
      this.setSheetMode(app, checked ? (typeof CombinedSheet !== 'undefined' ? 'combined' : 'current') : 'none');
    },
    syncCombinedSplit() {
      if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return;
      const shell = document.querySelector('#trackingRoot [data-cs-split-shell]');
      if (!shell) {
        const focusScroll = document.querySelector('#trackingRoot .cs-focus-scroll');
        const backdropScroll = document.querySelector('#trackingRoot [data-cs-backdrop-scroll]');
        if (focusScroll && backdropScroll) {
          const syncBackdropTop = () => {
            if (backdropScroll.scrollTop !== focusScroll.scrollTop) backdropScroll.scrollTop = focusScroll.scrollTop;
          };
          if (!focusScroll._csBackdropBound) {
            focusScroll._csBackdropBound = true;
            focusScroll.addEventListener('scroll', syncBackdropTop, { passive: true });
            const backdrop = backdropScroll.closest && backdropScroll.closest('.cs-focus-backdrop');
            if (backdrop) {
              backdrop.addEventListener('wheel', e => {
                if (e.deltaY !== 0) {
                  focusScroll.scrollTop += e.deltaY;
                  syncBackdropTop();
                  e.preventDefault();
                }
              }, { passive: false });
            }
          }
          syncBackdropTop();
        }
        return;
      }
      const pinned = shell.querySelector('[data-cs-pane="pinned"]');
      const cur = shell.querySelector('[data-cs-pane="current"]');
      const bag = shell.querySelector('[data-cs-pane="bagrut"]');
      if (!pinned || !bag) return;
      const syncHeightsAndPad = () => {
        const hScroll = Math.max(0, (bag.offsetHeight || 0) - (bag.clientHeight || 0));
        pinned.style.paddingBottom = hScroll ? `${hScroll}px` : '';
        if (cur) cur.style.paddingBottom = hScroll ? `${hScroll}px` : '';
        bag.style.paddingBottom = '';
      };
      const syncTop = () => {
        const st = bag.scrollTop;
        if (pinned.scrollTop !== st) pinned.scrollTop = st;
        if (cur && cur.scrollTop !== st) cur.scrollTop = st;
      };
      if (!bag._csBound) {
        bag._csBound = true;
        bag.addEventListener('scroll', () => { syncTop(); }, { passive: true });
        [pinned, cur].filter(Boolean).forEach(p => {
          p.addEventListener('wheel', e => {
            if (Math.abs(e.deltaY) >= Math.abs(e.deltaX) && e.deltaY !== 0) {
              bag.scrollTop += e.deltaY;
              syncTop();
              e.preventDefault();
            }
          }, { passive: false });
        });
      }
      syncHeightsAndPad();
      syncTop();
    },
    combinedGrade(app) { return resolveGrade(app.state.filters?.grade, roster()); },
    combinedPersist(app, opts) {
      if (app.state.tracking.origin === 'weakness') return false;
      return this.saveGradeLayout(app, this.combinedGrade(app), opts);
    },
    combinedAction(app, el) {
      const st = app.state.tracking, act = el.dataset.combinedAct, val = el.dataset.combinedVal || '';
      if (act === 'focus') {
        if (st.combinedFocus !== val) st.combinedFocusTrack = '';
        st.combinedFocus = val;
      } else if (act === 'focusClear') {
        st.combinedFocus = '';
        st.combinedFocusTrack = '';
      } else if (act === 'focusTrack') {
        st.combinedFocusTrack = val || '';
      }
      else if (act === 'toggleDemoted') st.combinedDemotedOpen = st.combinedDemotedOpen === false;
      else if (act === 'toggleCurrentCollapse') {
        st.combinedCurCollapsed = !st.combinedCurCollapsed;
      }
      else if (act === 'toggleVault30') {
        if (typeof Vault30 !== 'undefined') {
          if (typeof Vault30.setUseVault30 === 'function') Vault30.setUseVault30(!Vault30.useVault30);
          else Vault30.useVault30 = !Vault30.useVault30;
        }
      } else if (act === 'hideCurCol' && val && val.startsWith('cur:')) {
        const cur = Array.isArray(st.combinedHiddenCurrent) ? st.combinedHiddenCurrent.slice() : [];
        if (!cur.includes(val)) cur.push(val);
        st.combinedHiddenCurrent = cur;
        if (st.sort === `combined:${val}`) { st.sort = 'class'; st.sortDir = 'asc'; }
        this.combinedPersist(app, { immediate: true });
      } else if (act === 'unhideCurCol' && val) {
        st.combinedHiddenCurrent = (Array.isArray(st.combinedHiddenCurrent) ? st.combinedHiddenCurrent : []).filter(k => k !== val);
        this.combinedPersist(app, { immediate: true });
      } else if (act === 'unhideAllCurCols') {
        st.combinedHiddenCurrent = [];
        this.combinedPersist(app, { immediate: true });
      } else if (act === 'resetLayout') {
        st.combinedOrder = [];
        st.combinedHiddenCurrent = [];
        st.combinedColWidths = {};
        st.combinedSplitPx = null;
        this.combinedPersist(app, { immediate: true });
      } else if (act === 'resetOrder') {
        st.combinedOrder = [];
        this.combinedPersist(app, { immediate: true });
      } else if ((act === 'demote' || act === 'promote') && val) {
        const lists = CombinedSheet.toggleDemote({ down: st.combinedManualDown, up: st.combinedManualUp }, val, act === 'demote' ? 'down' : 'up');
        st.combinedManualDown = lists.down;
        st.combinedManualUp = lists.up;
        this.combinedPersist(app, { immediate: true });
      } else return;
      this.render(app);
    },
    reorderColumn(app, from, to, side) {
      if (modeOf(app.state.tracking) === 'combined' && /^(cur|bag):/.test(String(from))) {
        const fromGroup = String(from).startsWith('cur:') ? 'cur' : 'bag';
        const toGroup = String(to).startsWith('cur:') ? 'cur' : (String(to).startsWith('bag:') ? 'bag' : '');
        if (!toGroup || fromGroup !== toGroup) return;
        const cm = this.model(app).combined;
        if (!cm || cm.hasFocus) return;
        const curNext = fromGroup === 'cur' ? CombinedSheet.moveColumn(cm.curOrderKeys, from, to, side) : cm.curOrderKeys;
        const bagNext = fromGroup === 'bag' ? CombinedSheet.moveColumn(cm.bagOrderKeys, from, to, side) : cm.bagOrderKeys;
        const next = [...curNext, ...bagNext];
        if (next.every((key, i) => key === cm.orderKeys[i])) return;
        app.state.tracking.combinedOrder = next.every((key, i) => key === cm.defaultOrder[i]) ? [] : next;
        this.combinedPersist(app, { immediate: true });
        this.render(app);
        const h = [...document.querySelectorAll('[data-tracking-drag]')].find(n => n.dataset.trackingDrag === from);
        if (h) h.focus({ preventScroll: true });
        return;
      }
      const keys = this.model(app).columns.map(col => col.key), start = keys.indexOf(from), end = keys.indexOf(to);
      if (start < 0 || end < 0 || start === end) return;
      const previous = keys.slice();
      keys.splice(start, 1);
      keys.splice(side ? keys.indexOf(to) + (side === 'after' ? 1 : 0) : end, 0, from);
      if (keys.every((key, i) => key === previous[i])) return;
      const visible = new Set(keys);
      let index = 0;
      const next = [...new Set([...(app.state.tracking.columnOrder || []), ...keys])].map(key => visible.has(key) ? keys[index++] : key);
      const canonical = [...next].sort((a, b) => a === 'avg' ? -1 : b === 'avg' ? 1 : subjectOrder(a.slice(5), b.slice(5)));
      if (!this.saveColumnOrder(app, next.every((key, i) => key === canonical[i]) ? [] : next)) return;
      this.render(app);
      const handle = [...document.querySelectorAll('[data-tracking-drag]')].find(el => el.dataset.trackingDrag === from);
      if (handle) handle.focus({ preventScroll: true });
    },
    clearOrigin(app) {
      const st = app.state.tracking;
      if (!st.origin) return;
      st.origin = null; st.weaknessState = null; st.focusSubject = '';
      app.dirty.add('tracking');
    },
    openFromWeakness(app, el) {
      this.loadColumnOrder(app);
      const cls = el.dataset.homeroom || el.dataset.class;
      const member = roster().find(t => t.classKey === cls);
      if (!member) { app.toast('כיתת האם אינה זמינה במצבת הנוכחית.', 'warn'); return; }
      const panel = document.getElementById('panel-sadin') || document.getElementById('sadin-table');
      const main = document.getElementById('mainContent'), pane = panel?.querySelector('.weak-detail-pane');
      const snapshot = {
        filters: Util.clone(app.state.filters), sadin: Util.clone(app.state.sadin),
        selectedSearchTz: app.state.selectedSearchTz, mainScroll: main?.scrollTop || 0, windowScroll: window.scrollY,
        paneScroll: pane?.scrollTop || 0, details: [...(panel?.querySelectorAll('details') || [])].map(detail => detail.open)
      };
      app.rememberScreenFilters();
      app.resetOverviewDrillFilters();
      app.state.filters = { grade: member.gradeKey, cls, track: 'all', q: '' };
      app.state.selectedSearchTz = null;
      const subject = el.dataset.subject && el.dataset.subject !== 'all' ? el.dataset.subject : '';
      const st = app.state.tracking;
      Object.assign(st, { viewMode: 'grade', mode: 'current', origin: 'weakness', weaknessState: snapshot, query: '', status: 'all', statusFilters: [], statusFilter: 'all', _statusSyncKey: '', tag: '', sort: 'class', sortDir: 'asc', sheet: !!subject, sheetMode: subject ? 'current' : 'none', focusSubject: subject });
      if (subject) st.columnOrder = [...new Set([`subj:${subject}`, 'avg', ...(st.columnOrder || [])])];
      if (typeof clearTimeout === 'function') clearTimeout(app._trackingSheetTimer); app._trackingClosing = false;
      app.closeModal();
      app.onFilterChange(); app.dirty.add('tracking'); app.showTab('tracking');
    },
    returnToWeakness(app) {
      const snapshot = app.state.tracking.weaknessState;
      if (app.state.tracking.origin !== 'weakness' || !snapshot) return;
      this.clearOrigin(app);
      app.state.filters = Util.clone(snapshot.filters);
      app.state.sadin = Util.clone(snapshot.sadin);
      app.state.selectedSearchTz = snapshot.selectedSearchTz;
      app.dirty.add('sadin'); app.showTab('sadin');
      const restore = () => {
        if (app.state.tab !== 'sadin' || app.state.sadin.mode === 'full') return;
        const panel = document.getElementById('panel-sadin') || document.getElementById('sadin-table');
        panel?.querySelectorAll('details').forEach((detail, i) => { detail.open = !!snapshot.details[i]; });
        const pane = panel?.querySelector('.weak-detail-pane'), main = document.getElementById('mainContent');
        if (pane) pane.scrollTop = snapshot.paneScroll;
        if (main) main.scrollTop = snapshot.mainScroll;
        window.scrollTo(0, snapshot.windowScroll);
      };
      restore(); requestAnimationFrame(restore);
    },
    refresh(app) {
      app.dirty.add('tracking'); app.dirty.add('bagrutPrep'); app.dirty.add('profile');
      if (app.state.tab === 'tracking' || app.state.tab === 'bagrutPrep') {
        this.render(app);
        app.dirty.delete('tracking'); app.dirty.delete('bagrutPrep');
      }
      document.querySelectorAll('[data-tracking-profile]').forEach(host => replace(host, this.profileBody(host.dataset.trackingProfile)));
      document.querySelectorAll('[data-tracking-traffic]').forEach(host => replace(host, this.trafficMarkup(host.dataset.trackingTraffic)));
    },
    closeCsHiddenPortal(opts = {}) {
      if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return;
      const portal = document.querySelector('[data-cs-hidden-portal="1"]');
      if (portal && typeof portal.remove === 'function') portal.remove();
      if (opts.keepDetailsOpen) return;
      if (typeof document.querySelectorAll === 'function') {
        document.querySelectorAll('.cs-hidden-cur-pop[open]').forEach(pop => {
          pop.open = false;
          if (opts.focus) pop.querySelector?.('summary')?.focus?.();
        });
      }
    },
    positionCsHiddenPortal(app, pop) {
      if (typeof document === 'undefined' || !document.body || typeof document.body.appendChild !== 'function') return;
      if (!pop || !pop.open) { this.closeCsHiddenPortal({ keepDetailsOpen: true }); return; }
      const summary = pop.querySelector && pop.querySelector('summary');
      const sourceBody = pop.querySelector && pop.querySelector('.cs-hidden-cur-body');
      if (!summary || !sourceBody) return;
      let portal = document.querySelector('[data-cs-hidden-portal="1"]');
      if (!portal || portal._csSourcePop !== pop) {
        this.closeCsHiddenPortal({ keepDetailsOpen: true });
        portal = sourceBody.cloneNode(true);
        portal.setAttribute('data-cs-hidden-portal', '1');
        portal._csSourcePop = pop;
        portal.style.position = 'fixed';
        portal.style.zIndex = '960';
        portal.style.background = '#ffffff';
        portal.style.color = '#0f172a';
        portal.style.display = 'block';
        portal.addEventListener('click', ev => {
          const closeBtn = ev.target && ev.target.closest ? ev.target.closest('[data-tracking-pop-close]') : null;
          if (closeBtn) {
            ev.stopPropagation();
            this.closeCsHiddenPortal({ focus: true });
            return;
          }
          const actBtn = ev.target && ev.target.closest ? ev.target.closest('[data-combined-act]') : null;
          if (actBtn) {
            ev.stopPropagation();
            this.closeCsHiddenPortal();
            this.combinedAction(app, actBtn);
          }
        });
        document.body.appendChild(portal);
      }
      const anchor = summary.getBoundingClientRect();
      const vw = document.documentElement.clientWidth || window.innerWidth || 1200;
      const vh = window.innerHeight || 800;
      const popW = portal.offsetWidth || 190;
      const popH = portal.offsetHeight || 160;
      const left = Math.max(8, Math.min(vw - popW - 8, anchor.left));
      const top = Math.max(8, Math.min(vh - popH - 8, anchor.bottom + 6));
      portal.style.right = 'auto';
      portal.style.left = `${Math.round(left)}px`;
      portal.style.top = `${Math.round(top)}px`;
    },
    positionPopovers(app) {
      document.querySelectorAll('.tracking-pop[open]').forEach(pop => {
        if (pop.classList && pop.classList.contains('cs-hidden-cur-pop')) {
          if (app) this.positionCsHiddenPortal(app, pop);
          return;
        }
        const anchor = pop.querySelector('summary').getBoundingClientRect(), body = pop.querySelector('.tracking-pop-body');
        const width = document.documentElement.clientWidth;
        body.style.right = `${Math.max(16, Math.min(width - body.offsetWidth - 16, width - anchor.right))}px`;
        body.style.top = `${Math.max(16, Math.min(window.innerHeight - body.offsetHeight - 16, anchor.bottom + 6))}px`;
      });
    },
    copyPrepList(app, triggerBtn) {
      const m = this.model(app);
      if (m.viewMode !== 'subjectPrep' || !m.prep) return;
      const prep = m.prep;
      const grpText = prep.selectedGroup ? `קבוצה: ${prep.selectedGroup.label}` : 'כל הקבוצות';
      const filterText = prep.activePrepFilters && prep.activePrepFilters.length
        ? prep.activePrepFilters.map(k => PREP_FILTER_LABELS[k] || k).join(', ')
        : 'הכל';
      const header = `מיפוי ${prep.subject?.name || ''} — שכבת ${Util.gl(m.grade)} · ${grpText}`;
      const sub = `סינון: ${filterText} (${prep.visibleStudents.length} חניכים)`;
      const lines = prep.visibleStudents.map(t => {
        const subj = prep.subjByTz.get(t.tz);
        const avgText = subj && subj.avg != null && Number.isFinite(Number(subj.avg)) ? String(Math.round(Number(subj.avg))) : 'ללא ציון';
        const missed = subjectMissedCount(subj, t);
        const missedText = missed === 1 ? '1 הוחמץ' : missed > 1 ? `${missed} הוחמצו` : '';
        const byCol = prep.mainItemsByTz.get(t.tz) || new Map();
        const bagrutParts = prep.mainCols.map(col => {
          const item = byCol.get(col.code);
          if (!item || isColIgnored(t.tz, col.code, item)) return '';
          const d = bagrutScoreDisplay(item, prep.passGrade);
          if (d.empty) return '';
          return `${col.code}: ${d.text}${d.partialTag ? ` (${d.partialTag})` : ''}`;
        }).filter(Boolean);
        return `• ${t.name} (${Config.classLabel(t.classKey)}) — שוטף: ${avgText}${missedText ? ` (${missedText})` : ''}${bagrutParts.length ? ` | בגרות: ${bagrutParts.join(', ')}` : ''}`;
      });
      const text = [header, sub, ...lines].join('\n');
      const done = () => {
        if (triggerBtn && typeof UiMicro !== 'undefined') UiMicro.flashSent(triggerBtn, 'הועתק ✓');
        app.toast('רשימת החיזוק הועתקה ללוח', 'ok');
      };
      if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(text).then(done).catch(() => {
          app.toast('לא ניתן להעתיק ללוח באופן אוטומטי', 'warn');
        });
      } else {
        done();
      }
      return text;
    },
    print(app) {
      const m = this.model(app), f = app.state.filters, st = app.state.tracking;
      const old = document.getElementById('trackingPrint');
      if (old) old.remove();
      const host = document.createElement('div');
      host.id = 'trackingPrint'; host.dir = 'rtl';

      if (m.viewMode === 'subjectPrep' && m.prep) {
        const prep = m.prep;
        const showGroupCol = prep.selectedGroupId === 'all';
        const showCurrentCol = prep.showCurrent;
        const printCols = [
          ...(showGroupCol ? [{ key: '__group', label: 'קבוצה / מורה' }] : []),
          ...(showCurrentCol ? [{ key: '__current', label: 'שוטף' }] : []),
          ...prep.mainCols.map(c => ({ key: c.code, label: `${c.shortLabel} (${c.count}/${c.relevantTotal})` }))
        ];
        host.className = printCols.length ? 'tracking-print-sheet-open' : '';
        const gradeColumns = printCols.length ? printCols.map(() =>
          `<col class="tracking-print-col-grade" style="width:${(50 / printCols.length).toFixed(3)}%">`).join('') : '';
        const rows = prep.visibleStudents.map(t => {
          const status = Tracking.get(t.tz).status || 'none';
          const notes = Tracking.notes(t.tz).map(n =>
            `<span class="tracking-print-note">${E(n.text)} <small>(${E(date(n.createdAt))} · ${E(n.author)})</small></span>`).join('<span class="tracking-print-separator"> · </span>');
          const subj = prep.subjByTz.get(t.tz);
          const byCol = prep.mainItemsByTz.get(t.tz) || new Map();
          const cells = printCols.map(col => {
            if (col.key === '__group') return `<td class="tracking-print-grade">${E((prep.groupLabelsByTz.get(t.tz) || []).join(' · ') || '—')}</td>`;
            if (col.key === '__current') {
              const tier = subjCurrentTier(subj, t);
              const val = SadinView.subjectCell(subj, t).replace(/<button\b[^>]*>/g, '').replace(/<\/button>/g, '');
              return `<td class="tracking-print-grade${tier ? ` tracking-print-grade-${tier}` : ''}">${val}</td>`;
            }
            const item = byCol.get(col.key);
            const d = bagrutScoreDisplay(item, prep.passGrade);
            const ign = isColIgnored(t.tz, col.key, item);
            const cls = ign ? '' : d.fail ? ' tracking-print-bagrut-fail' : (!d.partialTag && d.pass ? ' tracking-print-bagrut-pass' : '');
            return `<td class="tracking-print-grade${cls}">${E(d.empty ? (ign ? 'לא רלוונטי' : '—') : ign ? `${d.text} (לא רלוונטי)` : `${d.text}${d.partialTag ? ` (${d.partialTag})` : ''}`)}</td>`;
          }).join('');
          return `<tr><td><span class="tracking-print-status tracking-print-status-${status}"><span class="tracking-print-status-mark" aria-hidden="true"></span>${E(labels[status])}</span></td>
            <td class="tracking-print-name">${E(t.name)} <small>${E(Config.classLabel(t.classKey))}</small></td>
            <td class="tracking-print-notes">${notes || '<span class="tracking-print-empty">—</span>'}</td>${cells}</tr>`;
        }).join('');
        const colspan = 3 + printCols.length;
        const grpLabel = prep.selectedGroup ? prep.selectedGroup.label : 'כל הקבוצות';
        const prepFilterPrintLabel = prep.activePrepFilters && prep.activePrepFilters.length
          ? prep.activePrepFilters.map(k => PREP_FILTER_LABELS[k] || k).join(', ')
          : 'הכל';
        host.innerHTML = `<h1>מיפוי מקצוע לבגרות — ${E(prep.subject?.name || '')}</h1>
          <p class="tracking-print-meta">${E(new Date().toLocaleDateString('he-IL'))} · שכבה: ${E(Util.gl(m.grade))} · קבוצה: ${E(grpLabel)} · סינון: ${E(prepFilterPrintLabel)} · ${prep.visibleStudents.length} חניכים</p>
          <table class="tracking-print-table"><colgroup><col class="tracking-print-col-status"><col class="tracking-print-col-name"><col class="tracking-print-col-notes">${gradeColumns}</colgroup>
            <thead><tr><th>רמזור</th><th>חניך וכיתה</th><th>עדכוני צוות</th>${printCols.map(col => `<th>${E(col.label)}</th>`).join('')}</tr></thead>
            <tbody>${rows || `<tr><td class="tracking-print-empty-row" colspan="${colspan}">אין חניכים התואמים לסינון הנוכחי.</td></tr>`}</tbody></table>`;
        document.body.appendChild(host); document.body.classList.add('tracking-printing');
        window.addEventListener('afterprint', () => { document.body.classList.remove('tracking-printing'); host.remove(); }, { once: true });
        window.print();
        return;
      }

      const mode = m.mode, bagrut = m.bagrut, combined = m.combined;
      const currentOpen = mode === 'current' && m.subjects.length > 0;
      const bagrutOpen = mode === 'bagrut' && bagrut && (bagrut.mainCols.length > 0 || bagrut.hasMajorPeek || bagrut.hasExtras);
      const sheet = currentOpen || bagrutOpen;
      host.className = sheet ? 'tracking-print-sheet-open' : '';
      const bagrutCols = bagrutOpen ? [
        ...bagrut.mainCols.map(c => ({ key: c.code, label: `${c.shortLabel} (${c.count}/${c.relevantTotal ?? bagrut.totalVisible})` })),
        ...(bagrut.hasMajorPeek ? [{ key: '__peek', label: 'מגמה' }] : []),
        ...(bagrut.hasExtras ? [{ key: '__extra', label: 'נוספים' }] : [])
      ] : [];
      const printCols = currentOpen ? m.columns : bagrutCols;
      const gradeColumns = sheet ? printCols.map(() =>
        `<col class="tracking-print-col-grade" style="width:${(50 / printCols.length).toFixed(3)}%">`).join('') : '';
      const rows = m.students.map(t => {
        const status = Tracking.get(t.tz).status || 'none';
        const notes = Tracking.notes(t.tz).map(n =>
          `<span class="tracking-print-note">${E(n.text)} <small>(${E(date(n.createdAt))} · ${E(n.author)})</small></span>`).join('<span class="tracking-print-separator"> · </span>');
        const row = m.byId.get(t.tz);
        const grades = currentOpen ? m.columns.map(col => {
          const subj = col.key === 'avg' ? null : row?.subjects?.get(col.subject);
          const tier = currentGradeTier(col, row, t);
          const value = col.key === 'avg' ? SadinView.overallCell(row).html
            : SadinView.subjectCell(subj, t).replace(/<button\b[^>]*>/g, '').replace(/<\/button>/g, '');
          return `<td class="tracking-print-grade${tier ? ` tracking-print-grade-${tier}` : ''}">${value}</td>`;
        }).join('') : bagrutOpen ? bagrutCols.map(col => {
          const rec = bagrut.snapshot.trainees.get(t.tz);
          if (col.key === '__peek') {
            const names = (rec?.activeMajors || []).map(x => x.shortName).join(', ');
            const chips = (rec?.majors || []).map(item => `${item.code}:${bagrutScoreDisplay(item, bagrut.passGrade).text}`).join(' · ');
            return `<td class="tracking-print-grade">${E([names, chips].filter(Boolean).join(' — ') || '—')}</td>`;
          }
          if (col.key === '__extra') {
            const chips = (bagrut.extrasByTz.get(t.tz) || []).map(item => `${item.code}:${bagrutScoreDisplay(item, bagrut.passGrade).text}${isCodeIgnored(t.tz, item.code) ? ' (לא רלוונטי)' : ''}`).join(' · ');
            return `<td class="tracking-print-grade">${E(chips || '—')}</td>`;
          }
          const item = (bagrut.mainItemsByTz.get(t.tz) || new Map()).get(col.key);
          const d = bagrutScoreDisplay(item, bagrut.passGrade);
          const ign = isColIgnored(t.tz, col.key, item);
          const stateCls = ign ? '' : d.fail ? ' tracking-print-bagrut-fail' : (!d.partialTag && d.pass ? ' tracking-print-bagrut-pass' : '');
          return `<td class="tracking-print-grade${stateCls}">${E(d.empty ? (ign ? 'לא רלוונטי' : '—') : ign ? `${d.text} (לא רלוונטי)` : d.text)}</td>`;
        }).join('') : '';
        return `<tr><td><span class="tracking-print-status tracking-print-status-${status}"><span class="tracking-print-status-mark" aria-hidden="true"></span>${E(labels[status])}</span></td>
          <td class="tracking-print-name">${E(t.name)} <small>${E(Config.classLabel(t.classKey))}</small></td>
          <td class="tracking-print-notes">${notes || '<span class="tracking-print-empty">—</span>'}</td>${grades}</tr>`;
      }).join('');
      const colspan = 3 + (sheet ? printCols.length : 0);
      const modeLabel = mode === 'bagrut' ? 'ציוני בגרות' : currentOpen ? 'ציונים שוטפים' : 'הערות מעקב';
      const statusPrintLabel = m.activeStatuses && m.activeStatuses.length ? m.activeStatuses.map(k => labels[k]).join(', ') : labels.all;
      host.innerHTML = `<h1>סדין שכבתי — ישיבת צוות</h1>
        <p class="tracking-print-meta">${E(new Date().toLocaleDateString('he-IL'))} · שכבה: ${E(Util.gl(m.grade))} · כיתה: ${E(f.cls === 'all' ? 'הכל' : Config.classLabel(f.cls))} · רמזור: ${E(statusPrintLabel)}${m.activeTag ? ` · תגית: ${E(m.activeTag)}` : ''} · תצוגת ציונים: ${modeLabel} · ${m.students.length} חניכים</p>
        <table class="tracking-print-table"><colgroup><col class="tracking-print-col-status"><col class="tracking-print-col-name"><col class="tracking-print-col-notes">${gradeColumns}</colgroup>
          <thead><tr><th>רמזור</th><th>חניך וכיתה</th><th>עדכוני צוות</th>${sheet ? printCols.map(col => `<th>${E(col.label)}</th>`).join('') : ''}</tr></thead>
          <tbody>${rows || `<tr><td class="tracking-print-empty-row" colspan="${colspan}">אין חניכים התואמים לסינון הנוכחי.</td></tr>`}</tbody></table>`;
      document.body.appendChild(host); document.body.classList.add('tracking-printing');
      window.addEventListener('afterprint', () => { document.body.classList.remove('tracking-printing'); host.remove(); }, { once: true });
      window.print();
    },
    bind(app, target = document) {
      window.addEventListener('sd:tracking', () => this.refresh(app));
      window.addEventListener('sd:tracking-layout', () => {
        const scroll = document.querySelector('#trackingRoot .tracking-scroll');
        if (scroll && scroll.classList.contains('is-resizing')) return;
        const grade = resolveGrade(app.state.filters?.grade, roster());
        this.loadGradeLayout(app, grade, true);
        this.loadPinnedWidth(app, true);
        if (app.state.tab === 'tracking' || app.state.tab === 'bagrutPrep') this.render(app);
        else { app.dirty.add('tracking'); app.dirty.add('bagrutPrep'); }
      });
      target.addEventListener('keydown', e => {
        if (e.altKey && ['ArrowLeft', 'ArrowRight'].includes(e.key) && e.target.dataset.trackingDrag) {
          e.preventDefault();
          const mm = this.model(app), columns = modeOf(app.state.tracking) === 'combined' ? ((mm.combined && !mm.combined.hasFocus) ? mm.combined.columns : []) : mm.columns, index = columns.findIndex(col => col.key === e.target.dataset.trackingDrag);
          const next = columns[index + (e.key === 'ArrowLeft' ? 1 : -1)];
          if (next) this.reorderColumn(app, e.target.dataset.trackingDrag, next.key);
          return;
        }
        if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.altKey && !e.ctrlKey && !e.metaKey &&
          modeOf(app.state.tracking) === 'combined' && viewModeOf(app.state.tracking) !== 'subjectPrep' &&
          !e.target.matches('input, textarea, select')) {
          const allRows = [...document.querySelectorAll('#trackingRoot .tracking-combined-open tbody tr[data-cs-row]')];
          const uniqueTzs = [...new Set(allRows.map(r => r.dataset.csRow).filter(Boolean))];
          if (uniqueTzs.length) {
            e.preventDefault();
            const curTz = app.state.tracking.combinedActiveTz || '';
            let idx = uniqueTzs.indexOf(curTz);
            if (idx < 0) idx = e.key === 'ArrowDown' ? 0 : uniqueTzs.length - 1;
            else idx = Math.max(0, Math.min(uniqueTzs.length - 1, idx + (e.key === 'ArrowDown' ? 1 : -1)));
            const nextTz = uniqueTzs[idx];
            app.state.tracking.combinedActiveTz = nextTz;
            allRows.forEach(r => r.classList.toggle('cs-row-active', r.dataset.csRow === nextTz));
            const masterRow = document.querySelector(`#trackingRoot [data-cs-pane="bagrut"] tr[data-cs-row="${nextTz}"]`)
              || allRows.find(r => r.dataset.csRow === nextTz);
            if (masterRow && typeof masterRow.scrollIntoView === 'function') masterRow.scrollIntoView({ block: 'nearest' });
            return;
          }
        }
        if ((e.key === 'Enter' || e.key === ' ') && e.target && e.target.closest) {
          const backdropEl = e.target.closest('.cs-focus-backdrop[data-combined-act="focusClear"]');
          if (backdropEl) {
            e.preventDefault();
            this.combinedAction(app, backdropEl);
            return;
          }
        }
        if (e.key === 'Escape') {
          const tip = typeof document !== 'undefined' && typeof document.getElementById === 'function' ? document.getElementById('csCurrentTooltip') : null;
          if (tip) tip.hidden = true;
          this.closeCsHiddenPortal();
          const openPops = [...document.querySelectorAll('.tracking-pop[open]')];
          if (openPops.length) {
            openPops.forEach(pop => { pop.open = false; pop.querySelector('summary').focus(); });
          }
        }
        if (e.key === 'Enter' && !e.isComposing && e.target.matches('[data-tracking-tag-input]')) {
          e.preventDefault();
          const el = e.target, text = el.value;
          if (!text.trim()) return;
          try {
            if (!app.requireEdit()) return;
            el.value = '';
            Tracking.addTag(el.dataset.trackingTagInput, text);
          } catch (error) {
            const current = [...document.querySelectorAll('[data-tracking-tag-input]')].find(n =>
              n.dataset.trackingTagInput === el.dataset.trackingTagInput && n.dataset.trackingTagScope === el.dataset.trackingTagScope);
            if (current) current.value = text;
            app.toast(error.message, 'error');
          }
          return;
        }
        if (e.key !== 'Enter' || e.isComposing || !e.target.matches('[data-tracking-input]')) return;
        e.preventDefault();
        const el = e.target, text = el.value;
        try {
          if (!app.requireEdit()) return;
          el.value = '';
          Tracking.addNote(el.dataset.trackingInput, text);
        } catch (error) {
          const current = [...document.querySelectorAll('[data-tracking-input]')].find(n => n.dataset.trackingInput === el.dataset.trackingInput);
          if (current) current.value = text;
          app.toast(error.message, 'error');
        }
      });
      target.addEventListener('click', e => {
        const closeBtn = e.target.closest('[data-tracking-pop-close]');
        if (closeBtn) {
          this.closeCsHiddenPortal();
          const pop = closeBtn.closest('.tracking-pop');
          if (pop) { pop.open = false; pop.querySelector('summary')?.focus(); }
          return;
        }
        const activePortal = typeof document.querySelector === 'function' ? document.querySelector('[data-cs-hidden-portal="1"]') : null;
        if (activePortal && !activePortal.contains(e.target) && !e.target.closest('.cs-hidden-cur-pop')) {
          this.closeCsHiddenPortal();
        }
        document.querySelectorAll('.tracking-pop[open]').forEach(pop => {
          if (!pop.contains(e.target)) pop.open = false;
        });
        if (e.target.closest('.tracking-sheet-toggle')) { e.stopPropagation(); this.setSheet(app, !app.state.tracking.sheet); return; }
        if (e.target.closest('[data-tracking-drag], [data-tracking-pin-resize], [data-tracking-pin-name-resize], [data-tracking-col-resize], [data-cs-col-resize], [data-cs-split-handle]')) { e.stopPropagation(); return; }
        const el = e.target.closest('[data-tracking-back], [data-tracking-fullscreen], [data-tracking-view-mode], [data-tracking-prep-subject], [data-tracking-prep-level], [data-tracking-prep-group], [data-tracking-prep-group-step], [data-tracking-prep-filter], [data-tracking-prep-copy], [data-tracking-prep-current-expand], [data-tracking-current-expand], [data-tracking-toggle-sparse], [data-tracking-hide-col], [data-tracking-unhide-col], [data-tracking-unhide-all], [data-tracking-reset-widths], [data-tracking-status], [data-tracking-delete], [data-tracking-filter], [data-tracking-tag-filter], [data-tracking-tag-add], [data-tracking-tag-remove], [data-tracking-tag-submit], [data-tracking-note-submit], [data-tracking-ignore-code], [data-tracking-print], [data-tracking-sort], [data-tracking-reset], [data-tracking-mode], [data-tracking-bagrut-lens], [data-tracking-bagrut-level], [data-tracking-bagrut-expand], [data-combined-expand], [data-combined-sim100], [data-combined-act], [data-cs-manual-light]');
        if (!el) {
          const csRow = e.target.closest && e.target.closest('#trackingRoot .tracking-combined-open tbody tr[data-cs-row]');
          if (csRow && !e.target.closest('button, a, input, select, textarea, summary, details')) {
            const nextTz = app.state.tracking.combinedActiveTz === csRow.dataset.csRow ? '' : csRow.dataset.csRow;
            app.state.tracking.combinedActiveTz = nextTz;
            document.querySelectorAll('#trackingRoot .tracking-combined-open tbody tr[data-cs-row]')
              .forEach(r => r.classList.toggle('cs-row-active', r.dataset.csRow === nextTz));
          }
          return;
        }
        try {
          if (el.hasAttribute('data-tracking-back')) {
            e.stopPropagation();
            this.exitWorkspace(app);
          }
          else if (el.hasAttribute('data-tracking-fullscreen')) {
            this.toggleFullscreen();
            this.syncFullscreenButton();
          }
          else if (el.dataset.trackingViewMode) {
            const nextView = el.dataset.trackingViewMode === 'subjectPrep' ? 'subjectPrep' : 'grade';
            const st = app.state.tracking;
            if (viewModeOf(st) !== nextView) {
              st.viewMode = nextView;
              st.bagrutExpanded = [];
              if (nextView === 'subjectPrep') {
                st.sort = 'prepCurrent'; st.sortDir = 'asc';
                if (st.prepShowCurrent === undefined) st.prepShowCurrent = true;
              } else if (st.sort === 'prepCurrent' || st.sort === 'prepGroup' || String(st.sort || '').startsWith('prepEvt:') || String(st.sort || '').startsWith('bagrut')) {
                st.sort = 'class'; st.sortDir = 'asc';
              }
              this.render(app);
            }
          }
          else if (el.dataset.trackingPrepSubject) {
            const st = app.state.tracking;
            st.prepSubject = el.dataset.trackingPrepSubject;
            st.prepLevel = 'all';
            st.prepGroupId = 'all';
            st.prepFilters = [];
            st.prepFilter = 'all';
            st._prepSyncKey = '';
            st.prepCurrentExpanded = false;
            st.bagrutExpanded = [];
            st.sort = 'prepCurrent'; st.sortDir = 'asc';
            this.render(app);
          }
          else if (el.dataset.trackingPrepLevel) {
            const st = app.state.tracking;
            st.prepLevel = el.dataset.trackingPrepLevel;
            st.prepGroupId = 'all';
            st.bagrutExpanded = [];
            this.render(app);
          }
          else if (el.dataset.trackingPrepGroup) {
            const st = app.state.tracking;
            const gid = el.dataset.trackingPrepGroup;
            st.prepGroupId = gid !== 'all' && st.prepGroupId === gid ? 'all' : gid;
            st.bagrutExpanded = [];
            this.render(app);
          }
          else if (el.dataset.trackingPrepGroupStep) {
            if (this.stepPrepGroup(app, Number(el.dataset.trackingPrepGroupStep))) this.render(app);
          }
          else if (el.dataset.trackingPrepFilter) {
            if (this.togglePrepFilter(app, el.dataset.trackingPrepFilter)) this.render(app);
          }
          else if (el.hasAttribute('data-tracking-prep-current-expand')) {
            app.state.tracking.prepCurrentExpanded = !app.state.tracking.prepCurrentExpanded;
            if (!app.state.tracking.prepCurrentExpanded && String(app.state.tracking.sort || '').startsWith('prepEvt:')) {
              app.state.tracking.sort = 'prepCurrent'; app.state.tracking.sortDir = 'asc';
            }
            this.render(app);
          }
          else if (el.dataset.trackingCurrentExpand) {
            const subj = el.dataset.trackingCurrentExpand;
            const list = Array.isArray(app.state.tracking.currentExpanded) ? app.state.tracking.currentExpanded.slice() : [];
            const idx = list.indexOf(subj);
            if (idx >= 0) {
              list.splice(idx, 1);
              if (String(app.state.tracking.sort || '').startsWith(`currEvt:${subj}:`)) {
                app.state.tracking.sort = `subj:${subj}`; app.state.tracking.sortDir = 'asc';
              }
            } else {
              list.push(subj);
            }
            app.state.tracking.currentExpanded = list;
            this.render(app);
          }
          else if (el.hasAttribute('data-tracking-toggle-sparse')) {
            app.state.tracking.showSparseCurrent = !app.state.tracking.showSparseCurrent;
            const grade = resolveGrade(app.state.filters?.grade, roster());
            this.saveGradeLayout(app, grade);
            this.render(app);
          }
          else if (el.dataset.trackingHideCol) {
            if (this.hideCol(app, el.dataset.trackingHideCol)) this.render(app);
          }
          else if (el.dataset.trackingUnhideCol) {
            if (this.unhideCol(app, el.dataset.trackingUnhideCol)) this.render(app);
          }
          else if (el.hasAttribute('data-tracking-unhide-all')) {
            if (this.unhideAll(app)) this.render(app);
          }
          else if (el.hasAttribute('data-tracking-prep-copy')) {
            this.copyPrepList(app, el);
          }
          else if (el.dataset.trackingMode) { this.setSheetMode(app, el.dataset.trackingMode); }
          else if (el.dataset.trackingBagrutLens) {
            const st = app.state.tracking;
            st.bagrutLens = el.dataset.trackingBagrutLens;
            st.bagrutLevel = 'all';
            st.bagrutExpanded = [];
            this.render(app);
          }
          else if (el.dataset.trackingBagrutLevel) {
            app.state.tracking.bagrutLevel = el.dataset.trackingBagrutLevel;
            app.state.tracking.bagrutExpanded = [];
            this.render(app);
          }
          else if (el.dataset.trackingBagrutExpand) {
            const code = el.dataset.trackingBagrutExpand;
            const list = Array.isArray(app.state.tracking.bagrutExpanded) ? app.state.tracking.bagrutExpanded.slice() : [];
            const idx = list.indexOf(code);
            if (idx >= 0) list.splice(idx, 1); else list.push(code);
            app.state.tracking.bagrutExpanded = list;
            this.render(app);
          }
          else if (el.hasAttribute('data-tracking-filter')) {
            if (this.toggleStatusFilter(app, el.dataset.trackingFilter)) this.render(app);
          }
          else if (el.hasAttribute('data-tracking-tag-filter')) {
            const tag = el.dataset.trackingTagFilter;
            app.state.tracking.tag = app.state.tracking.tag === tag ? '' : tag;
            this.render(app);
          }
          else if (el.hasAttribute('data-tracking-print')) this.print(app);
          else if (el.hasAttribute('data-tracking-reset')) { if (this.resetGradeLayout(app)) this.render(app); }
          else if (el.hasAttribute('data-tracking-reset-widths')) { if (this.resetColWidths(app)) this.render(app); }
          else if (el.dataset.csManualLight && el.dataset.csManualTz) {
            e.stopPropagation();
            if (typeof CombinedSheet !== 'undefined' && typeof CombinedSheet.cycleManualLight === 'function') {
              const next = CombinedSheet.cycleManualLight(app.state.tracking.combinedSubjectLights, el.dataset.csManualTz, el.dataset.csManualLight);
              app.state.tracking.combinedSubjectLights = next.lights;
              this.combinedPersist(app);
              this.render(app);
            }
          }
          else if (el.dataset.combinedAct) {
            e.stopPropagation();
            this.combinedAction(app, el);
          }
          else if (el.dataset.combinedExpand) {
            const key = el.dataset.combinedExpand;
            app.state.tracking.combinedExpanded = app.state.tracking.combinedExpanded === key ? '' : key;
            this.render(app);
          }
          else if (el.hasAttribute('data-combined-sim100')) {
            app.state.tracking.combinedSim100 = !app.state.tracking.combinedSim100;
            this.render(app);
          }
          else if (el.dataset.trackingSort) {
            if (Date.now() - lastResizeEnd < 250) return;
            e.stopPropagation();
            const st = app.state.tracking;
            st.sortDir = st.sort === el.dataset.trackingSort && st.sortDir !== 'desc' ? 'desc' : 'asc'; st.sort = el.dataset.trackingSort;
            if (viewModeOf(st) !== 'subjectPrep' && modeOf(st) !== 'combined') {
              const grade = resolveGrade(app.state.filters?.grade, roster());
              this.saveGradeLayout(app, grade);
            }
            this.render(app);
            [...document.querySelectorAll('button[data-tracking-sort]')].find(button => button.dataset.trackingSort === st.sort)?.focus({ preventScroll: true });
          }
          else {
            if (!app.requireEdit()) return;
            if (el.hasAttribute('data-tracking-status-cycle')) Tracking.setStatus(el.dataset.tz, nextTrafficStatus(Tracking.get(el.dataset.tz).status));
            else if (el.dataset.trackingStatus) Tracking.setStatus(el.dataset.tz, Tracking.get(el.dataset.tz).status === el.dataset.trackingStatus ? null : el.dataset.trackingStatus);
            else if (el.hasAttribute('data-tracking-tag-add')) Tracking.addTag(el.dataset.tz, el.dataset.trackingTagAdd);
            else if (el.hasAttribute('data-tracking-tag-remove')) Tracking.removeTag(el.dataset.tz, el.dataset.trackingTagRemove);
            else if (el.hasAttribute('data-tracking-tag-submit')) {
              const tz = el.dataset.trackingTagSubmit, scope = el.dataset.trackingTagScope || '';
              const box = el.closest('.tracking-tag-add-row')?.querySelector('[data-tracking-tag-input]') ||
                [...document.querySelectorAll('[data-tracking-tag-input]')].find(n => n.dataset.trackingTagInput === tz && n.dataset.trackingTagScope === scope);
              const val = box ? box.value : '';
              if (!val.trim()) return;
              if (box) box.value = '';
              try { Tracking.addTag(tz, val); } catch (err) { if (box) box.value = val; throw err; }
            }
            else if (el.hasAttribute('data-tracking-note-submit')) {
              const tz = el.dataset.trackingNoteSubmit;
              const box = el.closest('.tracking-note-add-row')?.querySelector('[data-tracking-input]') ||
                [...document.querySelectorAll('[data-tracking-input]')].find(n => n.dataset.trackingInput === tz);
              const val = box ? box.value : '';
              if (!val.trim()) return;
              if (box) box.value = '';
              try { Tracking.addNote(tz, val); } catch (err) { if (box) box.value = val; throw err; }
            }
            else if (el.hasAttribute('data-tracking-ignore-code')) toggleColIgnored(el.dataset.tz, el.dataset.trackingIgnoreCode, el.dataset.trackingAltCode || '');
            else if (confirm('למחוק את עדכון הצוות?')) Tracking.deleteNote(el.dataset.tz, el.dataset.trackingDelete);
          }
        } catch (error) { app.toast(error.message, 'error'); }
      });
      const filter = e => {
        const el = e.target;
        if (e.type === 'change' && el.hasAttribute('data-combined-focus')) {
          if (app.state.tracking.combinedFocus !== (el.value || '')) app.state.tracking.combinedFocusTrack = '';
          app.state.tracking.combinedFocus = el.value || '';
          this.render(app);
          return;
        }
        if (e.type === 'change' && el.hasAttribute('data-tracking-prep-major')) {
          if (el.value) {
            const st = app.state.tracking;
            st.prepSubject = el.value;
            st.prepLevel = 'all';
            st.prepGroupId = 'all';
            st.prepFilters = [];
            st.prepFilter = 'all';
            st._prepSyncKey = '';
            st.prepCurrentExpanded = false;
            st.bagrutExpanded = [];
            st.sort = 'prepCurrent'; st.sortDir = 'asc';
            this.render(app);
          }
          return;
        }
        if (e.type === 'change' && el.hasAttribute('data-tracking-prep-group-select')) {
          app.state.tracking.prepGroupId = el.value || 'all';
          app.state.tracking.bagrutExpanded = [];
          this.render(app);
          return;
        }
        if (e.type === 'change' && el.hasAttribute('data-tracking-prep-current')) {
          app.state.tracking.prepShowCurrent = !!el.checked;
          if (!el.checked) {
            app.state.tracking.prepCurrentExpanded = false;
            if (app.state.tracking.sort === 'prepCurrent' || String(app.state.tracking.sort || '').startsWith('prepEvt:')) {
              app.state.tracking.sort = 'class'; app.state.tracking.sortDir = 'asc';
            }
          }
          this.render(app);
          return;
        }
        if (e.type === 'change' && el.hasAttribute('data-tracking-bagrut-major')) {
          app.state.tracking.bagrutMajor = el.value;
          app.state.tracking.bagrutExpanded = [];
          this.render(app);
          return;
        }
        const field = el.dataset.trackingField;
        if (!field || field === 'sheet' || field === 'query' || e.type === 'input') return;
        if (field === 'grade' || field === 'cls') {
          app.state.filters[field] = el.value;
          if (field === 'grade') {
            app.state.filters.cls = 'all';
            app.state.tracking.tag = '';
            app.state.tracking.prepLevel = 'all';
            app.state.tracking.prepGroupId = 'all';
            app.state.tracking.prepFilters = [];
            app.state.tracking.prepFilter = 'all';
            app.state.tracking._prepSyncKey = '';
            app.state.tracking.prepCurrentExpanded = false;
            app.state.tracking.currentExpanded = [];
            app.state.tracking.bagrutExpanded = [];
            this.loadGradeLayout(app, el.value, true);
          }
          app.syncFilters(); app.invalidateAll();
        } else {
          app.state.tracking[field] = el.value;
          this.render(app);
        }
      };
      target.addEventListener('input', filter); target.addEventListener('change', filter);
      target.addEventListener('dragstart', e => {
        if (e.target.closest('[data-tracking-col-resize], [data-tracking-pin-resize], [data-tracking-pin-name-resize], [data-cs-col-resize], [data-cs-split-handle]')) {
          e.preventDefault();
          return;
        }
        const handle = e.target.closest('[data-tracking-drag]');
        if (!handle || !e.dataTransfer) return;
        app._trackingDrag = handle.dataset.trackingDrag;
        e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', app._trackingDrag);
      });
      target.addEventListener('dragover', e => {
        if (!app._trackingDrag) return;
        clearDropIndicators();
        const column = e.target.closest('[data-tracking-column]');
        if (!column) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        if (column.dataset.trackingColumn !== app._trackingDrag) {
          const fromStr = String(app._trackingDrag || '');
          const toStr = String(column.dataset.trackingColumn || '');
          if (/^(cur|bag):/.test(fromStr) && fromStr.slice(0, 4) !== toStr.slice(0, 4)) return;
          const rect = column.getBoundingClientRect();
          column.classList.add(e.clientX >= rect.left + rect.width / 2 ? 'tracking-drop-before' : 'tracking-drop-after');
        }
      });
      target.addEventListener('dragleave', e => {
        const column = e.target.closest('[data-tracking-column]');
        if (column && (!e.relatedTarget || !column.contains(e.relatedTarget))) column.classList.remove('tracking-drop-before', 'tracking-drop-after');
      });
      target.addEventListener('drop', e => {
        const column = e.target.closest('[data-tracking-column]');
        if (!app._trackingDrag || !column) return;
        e.preventDefault();
        const from = app._trackingDrag, rect = column.getBoundingClientRect();
        app._trackingDrag = null; clearDropIndicators();
        this.reorderColumn(app, from, column.dataset.trackingColumn, e.clientX >= rect.left + rect.width / 2 ? 'before' : 'after');
      });
      target.addEventListener('dragend', () => { app._trackingDrag = null; clearDropIndicators(); lastResizeEnd = Date.now(); });
      const hideCsTip = () => {
        const tip = typeof document !== 'undefined' && typeof document.getElementById === 'function' ? document.getElementById('csCurrentTooltip') : null;
        if (tip) tip.hidden = true;
      };
      const showCsTip = el => {
        if (!el || !app._combinedModel || typeof CombinedSheet === 'undefined' || typeof document === 'undefined' || !document.body) return;
        const kind = el.dataset.csTipKind || 'current';
        const key = el.dataset.csTipKey || el.dataset.csTipCol || '';
        const html = typeof CombinedSheet.getTooltipHtml === 'function'
          ? CombinedSheet.getTooltipHtml(app._combinedModel, el.dataset.csTipTz, kind, key, el.dataset.csTipSub)
          : CombinedSheet.renderCurrentTooltipHtml(CombinedSheet.getCurrentCellForTooltip(app._combinedModel, el.dataset.csTipTz, key));
        if (!html) { hideCsTip(); return; }
        let tip = document.getElementById('csCurrentTooltip');
        if (!tip) {
          tip = document.createElement('div');
          tip.id = 'csCurrentTooltip';
          tip.className = 'cs-cur-tooltip';
          tip.setAttribute('role', 'tooltip');
          document.body.appendChild(tip);
        }
        tip.innerHTML = html;
        tip.hidden = false;
        const r = el.getBoundingClientRect();
        const tw = tip.offsetWidth || 240;
        const th = tip.offsetHeight || 120;
        const vw = window.innerWidth || 1200;
        const vh = window.innerHeight || 800;
        let left = r.right - tw;
        if (left < 10) left = Math.max(10, Math.min(r.left, vw - tw - 10));
        if (left + tw > vw - 10) left = Math.max(10, vw - tw - 10);
        let top = r.bottom + 6;
        if (top + th > vh - 10) top = Math.max(10, r.top - th - 6);
        tip.style.left = `${Math.round(left)}px`;
        tip.style.top = `${Math.round(top)}px`;
      };
      target.addEventListener('pointerover', e => {
        if (!app._combinedModel) return;
        const row = e.target && e.target.closest ? e.target.closest('#trackingRoot .tracking-combined-open tbody tr[data-tz]') : null;
        if (row) {
          const tz = row.dataset.tz;
          document.querySelectorAll('#trackingRoot .tracking-combined-open tbody tr.cs-row-hover').forEach(r => { if (r.dataset.tz !== tz) r.classList.remove('cs-row-hover'); });
          document.querySelectorAll(`#trackingRoot .tracking-combined-open tbody tr[data-tz="${tz}"]`).forEach(r => r.classList.add('cs-row-hover'));
        }
        const tipEl = e.target && e.target.closest ? e.target.closest('#trackingRoot .tracking-combined-open [data-cs-tip-kind]') : null;
        if (tipEl) showCsTip(tipEl);
      });
      target.addEventListener('pointerout', e => {
        if (!app._combinedModel) return;
        const row = e.target && e.target.closest ? e.target.closest('#trackingRoot .tracking-combined-open tbody tr[data-tz]') : null;
        if (row && (!e.relatedTarget || !e.relatedTarget.closest || !e.relatedTarget.closest(`[data-tz="${row.dataset.tz}"]`))) {
          document.querySelectorAll(`#trackingRoot .tracking-combined-open tbody tr[data-tz="${row.dataset.tz}"]`).forEach(r => r.classList.remove('cs-row-hover'));
        }
        const tipEl = e.target && e.target.closest ? e.target.closest('#trackingRoot .tracking-combined-open [data-cs-tip-kind]') : null;
        if (!tipEl) return;
        if (!e.relatedTarget || !tipEl.contains(e.relatedTarget)) hideCsTip();
      });
      target.addEventListener('pointerdown', e => {
        if (e.button !== 0 || modeOf(app.state.tracking) !== 'combined') return;
        const splitHandle = e.target && e.target.closest ? e.target.closest('[data-cs-split-handle]') : null;
        if (splitHandle) {
          const shell = splitHandle.closest('[data-cs-split-shell]');
          const curPane = shell && shell.querySelector('[data-cs-pane="current"]');
          const bagPane = shell && shell.querySelector('[data-cs-pane="bagrut"]');
          const cm = app._combinedModel;
          if (!shell || !curPane || !bagPane || !cm) return;
          e.preventDefault();
          e.stopPropagation();
          const curCols = Array.isArray(cm.curColumns) ? cm.curColumns : [];
          const curTable = curPane.querySelector('table');
          const startX = e.clientX;
          const pinnedW = (shell.querySelector('[data-cs-pane="pinned"]')?.getBoundingClientRect().width) || 298;
          const minBag = CombinedSheet.CUR_SCALE_BOUNDS.minBag || 240;

          if (!curCols.length) {
            const hasHidden = Array.isArray(cm.hiddenCurColumns) && cm.hiddenCurColumns.length > 0;
            const minEmpty = hasHidden ? 210 : (CombinedSheet.SPLIT_BOUNDS?.min || 140);
            const maxEmpty = Math.max(
              minEmpty,
              Math.min(CombinedSheet.SPLIT_BOUNDS?.max || 1200, Math.floor((shell.clientWidth || 1000) - pinnedW - minBag - 8))
            );
            const rectW = curPane.getBoundingClientRect ? curPane.getBoundingClientRect().width : 0;
            const startEmptyW = Math.round(rectW || parseFloat(curPane.style.width) || (curTable && parseFloat(curTable.style.width)) || (hasHidden ? 224 : 96));
            const emptyColEl = curTable ? curTable.querySelector('col') : null;
            let liveEmptyW = startEmptyW;
            let finished = false;
            shell.classList.add('is-cs-splitting');
            if (typeof splitHandle.setPointerCapture === 'function' && e.pointerId != null) {
              try { splitHandle.setPointerCapture(e.pointerId); } catch (_) {}
            }
            const onMove = ev => {
              if (finished) return;
              const dx = startX - ev.clientX;
              liveEmptyW = Math.round(Math.max(minEmpty, Math.min(maxEmpty, startEmptyW + dx)));
              curPane.style.width = `${liveEmptyW}px`;
              if (curTable) curTable.style.width = `${liveEmptyW}px`;
              if (emptyColEl) emptyColEl.style.width = `${liveEmptyW}px`;
              shell.style.setProperty('--cs-cur-w', `${liveEmptyW}px`);
            };
            const onUp = ev => {
              if (finished) return;
              finished = true;
              document.removeEventListener('pointermove', onMove);
              document.removeEventListener('pointerup', onUp);
              document.removeEventListener('pointercancel', onUp);
              if (typeof splitHandle.releasePointerCapture === 'function' && ev && ev.pointerId != null) {
                try { splitHandle.releasePointerCapture(ev.pointerId); } catch (_) {}
              }
              shell.classList.remove('is-cs-splitting');
              lastResizeEnd = Date.now();
              app.state.tracking.combinedSplitPx = liveEmptyW;
              this.combinedPersist(app, { immediate: true });
              this.syncCombinedSplit();
            };
            document.addEventListener('pointermove', onMove);
            document.addEventListener('pointerup', onUp);
            document.addEventListener('pointercancel', onUp);
            return;
          }

          const findColEl = key => (curTable ? [...curTable.querySelectorAll('col[data-cs-col-col]')].find(el => el.dataset.csColCol === key) : null);
          const colEls = new Map();
          const startWidths = {};
          let startTotal = 0;
          curCols.forEach(c => {
            const colEl = findColEl(c.key);
            colEls.set(c.key, colEl);
            const w = Math.round((colEl && parseFloat(colEl.style.width)) || c.width || 76);
            startWidths[c.key] = w;
            startTotal += w;
          });
          const maxTotal = Math.max(
            curCols.length * CombinedSheet.CUR_SCALE_BOUNDS.min,
            Math.floor((shell.clientWidth || 1000) - pinnedW - minBag - 8)
          );
          let lastScaled = { widths: { ...startWidths }, total: startTotal };
          let finished = false;
          shell.classList.add('is-cs-splitting');
          if (typeof splitHandle.setPointerCapture === 'function' && e.pointerId != null) {
            try { splitHandle.setPointerCapture(e.pointerId); } catch (_) {}
          }
          const onMove = ev => {
            if (finished) return;
            // RTL: dragging left (negative dx) scales current columns up, dragging right scales them down
            const dx = startX - ev.clientX;
            lastScaled = CombinedSheet.scaleCurrentWidths(curCols, startWidths, startTotal + dx, maxTotal);
            curCols.forEach(c => {
              const colEl = colEls.get(c.key);
              if (colEl) colEl.style.width = `${lastScaled.widths[c.key]}px`;
            });
            curPane.style.width = `${lastScaled.total}px`;
            if (curTable) curTable.style.width = `${lastScaled.total}px`;
            shell.style.setProperty('--cs-cur-w', `${lastScaled.total}px`);
          };
          const onUp = ev => {
            if (finished) return;
            finished = true;
            document.removeEventListener('pointermove', onMove);
            document.removeEventListener('pointerup', onUp);
            document.removeEventListener('pointercancel', onUp);
            if (typeof splitHandle.releasePointerCapture === 'function' && ev && ev.pointerId != null) {
              try { splitHandle.releasePointerCapture(ev.pointerId); } catch (_) {}
            }
            shell.classList.remove('is-cs-splitting');
            lastResizeEnd = Date.now();
            const nextWidths = { ...(app.state.tracking.combinedColWidths || {}) };
            Object.entries(lastScaled.widths).forEach(([k, v]) => { nextWidths[k] = v; });
            app.state.tracking.combinedColWidths = nextWidths;
            app.state.tracking.combinedSplitPx = null;
            this.combinedPersist(app, { immediate: true });
            this.syncCombinedSplit();
          };
          document.addEventListener('pointermove', onMove);
          document.addEventListener('pointerup', onUp);
          document.addEventListener('pointercancel', onUp);
          return;
        }
        const csResizer = e.target && e.target.closest ? e.target.closest('[data-cs-col-resize]') : null;
        if (csResizer) {
          e.preventDefault();
          e.stopPropagation();
          const colKey = csResizer.dataset.csColResize;
          const isName = colKey === '__name';
          const isCurCol = colKey.startsWith('cur:');
          const bounds = typeof CombinedSheet !== 'undefined' ? CombinedSheet.COL_WIDTH_BOUNDS : { min: 52, max: 260, nameMin: 110, nameMax: 300 };
          const curScaleBounds = typeof CombinedSheet !== 'undefined' && CombinedSheet.CUR_SCALE_BOUNDS ? CombinedSheet.CUR_SCALE_BOUNDS : { min: 46, max: 180, minBag: 240 };
          const minW = isName ? bounds.nameMin : isCurCol ? curScaleBounds.min : bounds.min;
          let maxW = isName ? bounds.nameMax : isCurCol ? curScaleBounds.max : bounds.max;
          const th = csResizer.closest('th');
          const startW = Math.round((th && th.getBoundingClientRect().width) || Number(csResizer.dataset.csColDefault) || 84);
          const startX = e.clientX;
          const table = csResizer.closest('table');
          const colEl = table ? [...table.querySelectorAll('col[data-cs-col-col]')].find(el => el.dataset.csColCol === colKey) : null;
          const startTableW = table ? Math.round(table.getBoundingClientRect().width) : 0;
          const shell = csResizer.closest('[data-cs-split-shell], .cs-focus-scroll');
          const curPane = isCurCol && shell ? shell.querySelector('[data-cs-pane="current"]') : null;
          if (curPane && shell) {
            const pinnedW = (shell.querySelector('[data-cs-pane="pinned"]')?.getBoundingClientRect().width) || 298;
            const availForCur = Math.floor((shell.clientWidth || 1000) - pinnedW - curScaleBounds.minBag - 8);
            const maxByBag = startW + (availForCur - startTableW);
            maxW = Math.max(minW, Math.min(maxW, maxByBag));
          }
          let liveW = startW;
          if (shell) shell.classList.add('is-resizing');
          const onMove = ev => {
            // RTL: dragging left (negative dx) widens the column
            const dx = startX - ev.clientX;
            liveW = Math.round(Math.min(maxW, Math.max(minW, startW + dx)));
            const nextTableW = startTableW + (liveW - startW);
            if (colEl) colEl.style.width = `${liveW}px`;
            if (table && startTableW > 0) table.style.width = `${nextTableW}px`;
            if (curPane && shell && startTableW > 0) {
              curPane.style.width = `${nextTableW}px`;
              shell.style.setProperty('--cs-cur-w', `${nextTableW}px`);
            }
          };
          const onUp = () => {
            document.removeEventListener('pointermove', onMove);
            document.removeEventListener('pointerup', onUp);
            if (shell) shell.classList.remove('is-resizing');
            lastResizeEnd = Date.now();
            const next = { ...(app.state.tracking.combinedColWidths || {}), [colKey]: liveW };
            app.state.tracking.combinedColWidths = next;
            this.combinedPersist(app, { immediate: true });
            this.syncCombinedSplit();
          };
          document.addEventListener('pointermove', onMove);
          document.addEventListener('pointerup', onUp);
          return;
        }
      });
      target.addEventListener('dblclick', e => {
        if (modeOf(app.state.tracking) !== 'combined') return;
        const splitHandle = e.target && e.target.closest ? e.target.closest('[data-cs-split-handle]') : null;
        if (splitHandle) {
          e.preventDefault();
          e.stopPropagation();
          const next = { ...(app.state.tracking.combinedColWidths || {}) };
          Object.keys(next).forEach(k => { if (k.startsWith('cur:')) delete next[k]; });
          app.state.tracking.combinedColWidths = next;
          app.state.tracking.combinedSplitPx = null;
          this.combinedPersist(app, { immediate: true });
          this.render(app);
          return;
        }
        const csResizer = e.target && e.target.closest ? e.target.closest('[data-cs-col-resize]') : null;
        if (csResizer) {
          e.preventDefault();
          e.stopPropagation();
          const colKey = csResizer.dataset.csColResize;
          const next = { ...(app.state.tracking.combinedColWidths || {}) };
          delete next[colKey];
          app.state.tracking.combinedColWidths = next;
          this.combinedPersist(app, { immediate: true });
          this.render(app);
          return;
        }
      });
      target.addEventListener('scroll', hideCsTip, true);
      target.addEventListener('mousedown', e => {
        if (e.button !== 0) return;
        const colResizer = e.target.closest('[data-tracking-col-resize]');
        if (colResizer) {
          e.preventDefault();
          e.stopPropagation();
          const scroll = document.querySelector('#trackingRoot .tracking-scroll');
          const table = document.getElementById('trackingSheetTable');
          if (!scroll || !table) return;
          const colKey = colResizer.dataset.trackingColResize;
          const defaultPx = Number(colResizer.dataset.trackingColDefault) || COL_WIDTH_DEFAULTS.current;
          const allCols = [...table.querySelectorAll('col[data-tracking-col-key]')];
          const colEl = allCols.find(c => c.dataset.trackingColKey === colKey);
          const thRectW = colResizer.closest('th')?.getBoundingClientRect().width;
          const startW = Math.round(thRectW && thRectW > 0 ? thRectW : (parseFloat(colEl?.style.width) || colWidthOf(colKey, defaultPx, app.state.tracking.colWidths)));
          const startX = e.clientX;
          let currentW = Math.round(Math.min(COL_WIDTH_LIMITS.max, Math.max(COL_WIDTH_LIMITS.min, startW)));
          let moved = false;
          const hadCustomClass = table.classList.contains('tracking-has-col-widths');
          scroll.classList.add('is-resizing');
          colResizer.classList.add('is-active');
          table.classList.add('tracking-has-col-widths');
          const updateColsTotal = () => {
            const sum = allCols.reduce((acc, c) => acc + (parseFloat(c.style.width) || 0), 0);
            table.style.setProperty('--tracking-cols-width', `${Math.round(sum)}px`);
          };
          const onMove = ev => {
            const delta = startX - ev.clientX;
            if (Math.abs(delta) > 1) moved = true;
            currentW = Math.round(Math.min(COL_WIDTH_LIMITS.max, Math.max(COL_WIDTH_LIMITS.min, startW + delta)));
            if (colEl) colEl.style.width = `${currentW}px`;
            updateColsTotal();
          };
          const onUp = () => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
            scroll.classList.remove('is-resizing');
            colResizer.classList.remove('is-active');
            lastResizeEnd = Date.now();
            if (moved) {
              this.setColWidth(app, colKey, currentW);
              if (!hadCustomClass) this.render(app);
            } else if (!hadCustomClass) {
              table.classList.remove('tracking-has-col-widths');
            }
            this.positionPopovers();
          };
          window.addEventListener('mousemove', onMove);
          window.addEventListener('mouseup', onUp);
          return;
        }
        const nameResizer = e.target.closest('[data-tracking-pin-name-resize]');
        if (nameResizer) {
          e.preventDefault();
          e.stopPropagation();
          const scroll = document.querySelector('#trackingRoot .tracking-scroll');
          if (!scroll) return;
          const start = this.loadPinnedWidth(app);
          const startX = e.clientX;
          let currentName = start.nameWidth;
          let moved = false;
          scroll.classList.add('is-resizing');
          nameResizer.classList.add('is-active');
          const onMove = ev => {
            const delta = startX - ev.clientX;
            if (Math.abs(delta) > 1) moved = true;
            currentName = Math.max(PIN_LIMITS.minName, Math.min(PIN_LIMITS.maxName, Math.round(start.nameWidth + delta)));
            scroll.style.setProperty('--tracking-name-width', `${currentName}px`);
          };
          const onUp = () => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
            scroll.classList.remove('is-resizing');
            nameResizer.classList.remove('is-active');
            lastResizeEnd = Date.now();
            if (moved) this.savePinnedWidth(app, { nameWidth: currentName, notesWidth: start.notesWidth });
            this.positionPopovers();
          };
          window.addEventListener('mousemove', onMove);
          window.addEventListener('mouseup', onUp);
          return;
        }
        const resizer = e.target.closest('[data-tracking-pin-resize]');
        if (!resizer) return;
        e.preventDefault();
        e.stopPropagation();
        const scroll = document.querySelector('#trackingRoot .tracking-scroll');
        if (!scroll) return;
        const start = this.loadPinnedWidth(app);
        const startX = e.clientX;
        let current = { ...start };
        scroll.classList.add('is-resizing');
        resizer.classList.add('is-active');
        const onMove = ev => {
          current = computePinnedWidths(start.nameWidth, start.notesWidth, startX - ev.clientX);
          scroll.style.setProperty('--tracking-name-width', `${current.nameWidth}px`);
          scroll.style.setProperty('--tracking-notes-width', `${current.notesWidth}px`);
        };
        const onUp = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          scroll.classList.remove('is-resizing');
          resizer.classList.remove('is-active');
          lastResizeEnd = Date.now();
          this.savePinnedWidth(app, current);
          this.positionPopovers();
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });
      target.addEventListener('dblclick', e => {
        const colResizer = e.target.closest('[data-tracking-col-resize]');
        if (colResizer) {
          e.preventDefault();
          e.stopPropagation();
          const colKey = colResizer.dataset.trackingColResize;
          lastResizeEnd = Date.now();
          if (this.resetColWidth(app, colKey, { immediate: true })) this.render(app);
          this.positionPopovers();
          return;
        }
        const nameResizer = e.target.closest('[data-tracking-pin-name-resize]');
        if (nameResizer) {
          e.preventDefault();
          e.stopPropagation();
          lastResizeEnd = Date.now();
          const cur = this.loadPinnedWidth(app);
          this.savePinnedWidth(app, { nameWidth: PIN_DEFAULTS.nameWidth, notesWidth: cur.notesWidth }, { immediate: true });
          this.applyPinnedWidth(app);
          this.positionPopovers();
          return;
        }
        const resizer = e.target.closest('[data-tracking-pin-resize]');
        if (!resizer) return;
        e.preventDefault();
        e.stopPropagation();
        lastResizeEnd = Date.now();
        const def = { nameWidth: PIN_DEFAULTS.nameWidth, notesWidth: PIN_DEFAULTS.notesWidth };
        this.savePinnedWidth(app, def, { immediate: true });
        this.applyPinnedWidth(app);
        this.positionPopovers();
      });
      target.addEventListener('toggle', e => {
        if (!e.target.matches('.tracking-pop')) return;
        if (e.target.classList && e.target.classList.contains('cs-hidden-cur-pop')) {
          if (e.target.open) this.positionCsHiddenPortal(app, e.target);
          else this.closeCsHiddenPortal({ keepDetailsOpen: true });
          return;
        }
        this.positionPopovers(app);
      }, true);
      target.addEventListener('scroll', () => {
        this.closeCsHiddenPortal();
        this.positionPopovers(app);
      }, true);
      const resize = () => { this.fitViewport(); this.closeCsHiddenPortal(); this.positionPopovers(app); };
      window.addEventListener('resize', resize);
      window.visualViewport?.addEventListener('resize', resize);
      window.visualViewport?.addEventListener('scroll', () => { this.closeCsHiddenPortal(); this.positionPopovers(app); });
      if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        const onFsChange = () => {
          this.syncFullscreenButton();
          this.fitViewport();
          this.positionPopovers();
        };
        document.addEventListener('fullscreenchange', onFsChange);
        document.addEventListener('webkitfullscreenchange', onFsChange);
      }
      const main = document.getElementById('mainContent');
      if (main && window.ResizeObserver) new ResizeObserver(() => this.fitViewport()).observe(main);
    }
  };
})();
