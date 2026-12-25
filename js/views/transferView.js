const TransferView = (() => {
  const E = Util.esc;
  const TEACHER_KEY = 'sd.transfer.teacherName';
  const state = {
    index: null, requests: [], requestsReady: false, requestsError: '',
    step: 1, teacher: '', busy: false, error: '', message: '', wizard: false,
    done: false, transitioning: false, choosingTeacher: false,
    teacherQuery: '', groupKey: '', removals: new Set(), additions: [],
    addOpen: false, addQuery: '', addAllGrades: false, lastSummary: null,
    digestExpanded: false, digestSaved: false, digestBusy: false
  };
  let root, mobile = false, unsubscribes = [], generation = 0, portalRefreshStarted = false, leaveTimer = null, digestSavedTimer = null, mobileToastEl = null, mobileToastTimer = null, mobileToastFadeTimer = null;
  const button = (action, label, primary = false, disabled = false) => `<button type="button" data-transfer="${action}" class="btn ${primary ? 'btn-primary' : 'btn-ghost'}"${state.busy || disabled ? ' disabled' : ''}>${label}</button>`;
  const groupMap = () => new Map((state.index?.groups || []).map(g => [g.key, g]));
  const studentMap = () => new Map((state.index?.students || []).map(s => [s.sid, s]));
  const open = request => ['pending', 'partial'].includes(request.status);

  function catalogTeachers() {
    const names = new Set();
    for (const group of state.index?.groups || []) {
      const name = String(group.teacher || '').trim();
      if (name) names.add(name);
    }
    return [...names].sort((a, b) => a.localeCompare(b, 'he'));
  }

  function groupStudents(group) {
    if (!group) return [];
    const sids = Array.isArray(group.studentSids) ? new Set(group.studentSids) : null;
    return (state.index?.students || [])
      .filter(s => (sids ? sids.has(s.sid) : s.groupKeys.includes(group.key)))
      .sort((a, b) => a.name.localeCompare(b.name, 'he') || a.sid.localeCompare(b.sid));
  }

  function groupMeta(group, count) {
    const countText = count === 1 ? 'חניך אחד' : `${count} חניכים`;
    return [
      group.groupNum ? `קבוצה ${group.groupNum}` : '',
      group.grade ? `שכבת ${Util.gl(group.grade)}` : '',
      countText
    ].filter(Boolean).join(' · ');
  }

  function fail(error) {
    console.error('Group transfers', error);
    clearTimeout(leaveTimer);
    state.transitioning = false;
    const message = error.message || 'שירות המעברים אינו זמין';
    state.error = mobile ? message.replace(/באינדקס/g, 'ברשימת החניכים והקבוצות') : message;
    render();
  }

  function resetGroupSelection() {
    state.groupKey = '';
    state.removals = new Set();
    state.additions = [];
    state.addOpen = false;
    state.addQuery = '';
    state.addAllGrades = false;
  }

  function initialWizardStep() {
    return state.teacher && catalogTeachers().includes(state.teacher) ? 2 : 1;
  }

  function teacherListHtml() {
    const teachers = catalogTeachers();
    if (!teachers.length) return '<p class="transfer-empty-msg">עדיין אין קבוצות לימוד עם מורה משויך בקטלוג.</p>';
    const normQuery = Util.norm(state.teacherQuery).toLocaleLowerCase('he');
    const filtered = normQuery.length >= 2
      ? teachers.filter(name => Util.norm(name).toLocaleLowerCase('he').includes(normQuery))
      : teachers;
    if (!filtered.length) return '<p class="transfer-empty-msg">לא נמצאו מורים התואמים לחיפוש.</p>';
    const counts = new Map();
    for (const group of state.index?.groups || []) {
      const t = String(group.teacher || '').trim();
      if (t) counts.set(t, (counts.get(t) || 0) + 1);
    }
    return filtered.map(name => {
      const count = counts.get(name) || 0;
      const countText = count === 1 ? 'קבוצה אחת' : `${count} קבוצות`;
      return `<button type="button" class="transfer-teacher-card" data-teacher="${E(name)}"${state.busy ? ' disabled' : ''}><strong>${E(name)}</strong><span>${countText}</span></button>`;
    }).join('');
  }

  function addSuggestionsHtml(group) {
    if (!group) return '';
    const enrolled = new Set(groupStudents(group).map(s => s.sid));
    const added = new Set(state.additions);
    const q = Util.norm(state.addQuery).toLocaleLowerCase('he');
    const matches = (state.index?.students || []).filter(s => {
      if (enrolled.has(s.sid) || added.has(s.sid)) return false;
      if (!state.addAllGrades && group.grade && s.grade !== group.grade) return false;
      if (!q) return true;
      return Util.norm(`${s.name} ${s.homeroomLabel}`).toLocaleLowerCase('he').includes(q);
    });
    if (q) {
      matches.sort((a, b) => {
        const aStarts = Util.norm(a.name).toLocaleLowerCase('he').startsWith(q);
        const bStarts = Util.norm(b.name).toLocaleLowerCase('he').startsWith(q);
        if (aStarts !== bStarts) return aStarts ? -1 : 1;
        return a.name.localeCompare(b.name, 'he') || a.sid.localeCompare(b.sid);
      });
    }
    if (!matches.length) return '<p class="transfer-sheet-empty">לא נמצאו חניכים זמינים להוספה.</p>';
    return matches.slice(0, 40).map(s => {
      const detail = [s.homeroomLabel, state.addAllGrades && s.grade ? `שכבת ${Util.gl(s.grade)}` : ''].filter(Boolean).join(' · ');
      return `<button type="button" class="transfer-suggest-item" role="option" data-pick-add="${E(s.sid)}"${state.busy ? ' disabled' : ''}><strong>${E(s.name)}</strong><span>${E(detail)}</span></button>`;
    }).join('');
  }

  function formatFreshness(value) {
    if (!value) return '';
    const date = typeof value?.toDate === 'function' ? value.toDate() : new Date(value);
    if (!(date instanceof Date) || !Number.isFinite(date.getTime()) || date.getTime() <= 0) return '';
    const pad = n => String(n).padStart(2, '0');
    return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}, ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function dismissMobileToast(immediate = false) {
    clearTimeout(mobileToastTimer);
    clearTimeout(mobileToastFadeTimer);
    mobileToastTimer = null;
    mobileToastFadeTimer = null;
    if (!mobileToastEl) return;
    const el = mobileToastEl;
    if (immediate) {
      mobileToastEl = null;
      el.remove();
      return;
    }
    el.classList.add('is-leaving');
    mobileToastFadeTimer = setTimeout(() => {
      if (mobileToastEl === el) mobileToastEl = null;
      el.remove();
    }, 260);
  }

  function showMobileReceiptToast() {
    if (!mobile || typeof document === 'undefined' || !document.body) return;
    dismissMobileToast(true);
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'transfer-mobile-toast';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.setAttribute('aria-label', 'הבקשה נקלטה, לחצו לסגירה');
    el.innerHTML = '<span class="transfer-mobile-toast-icon" aria-hidden="true">✓</span><span>הבקשה נקלטה ✓</span>';
    el.addEventListener('click', () => dismissMobileToast(false));
    document.body.appendChild(el);
    mobileToastEl = el;
    void el.offsetWidth;
    el.classList.add('is-visible');
    mobileToastTimer = setTimeout(() => dismissMobileToast(false), 5500);
  }

  function mobileBrandHeader() {
    const logo = document.querySelector('#brandBanner .brand-logo')?.outerHTML || '';
    const freshness = formatFreshness(state.index?.lastMashovImportAt || state.index?.updatedAt);
    const metaHtml = freshness
      ? `נתוני משו״ב מעודכנים ל־<bdi dir="ltr">${E(freshness)}</bdi> · בקשות עוברות לטיפול ומתעדכנות לאחר הסנכרון הבא.`
      : 'בקשות עוברות לטיפול ומתעדכנות לאחר הסנכרון הבא.';
    return `<header class="transfer-brand">
      <div class="transfer-brand-main">${logo}<div class="transfer-brand-copy"><h1>תיכון אתגרי העתיד</h1><p>דיווח מעברי קבוצות</p></div></div>
      <p class="transfer-freshness">${metaHtml}</p>
    </header>`;
  }

  function mobileStageBody(group) {
    if (!state.index) {
      return `<section class="transfer-step-card"><p>טוען את רשימת החניכים והקבוצות...</p>${button('retry', 'נסה שוב')}</section>`;
    }
    if (state.done) {
      const { groupLabel = '', removed = 0, added = 0 } = state.lastSummary || {};
      const parts = [];
      if (removed) parts.push(removed === 1 ? 'הוסר חניך אחד' : `הוסרו ${removed} חניכים`);
      if (added) parts.push(added === 1 ? 'נוסף חניך אחד' : `נוספו ${added} חניכים`);
      return `<section class="transfer-done">
        <div class="transfer-done-icon" aria-hidden="true">✓</div>
        <h2>${mobile ? 'העדכון נשלח למזכירה' : 'הדיווח נשמר'}</h2>
        ${groupLabel ? `<p class="transfer-done-group">${E(groupLabel)}</p>` : ''}
        <p class="transfer-done-counts">${E(parts.join(' · ') || 'הבקשות נקלטו')}</p>
        <button type="button" class="transfer-primary transfer-done-btn" data-transfer="another-group"${state.busy ? ' disabled' : ''}>עדכון לקבוצה נוספת</button>
      </section>`;
    }
    if (state.step === 1) {
      return `<header class="transfer-heading">
          <h2>מי מדווח/ת?</h2>
          <p>בחרו את שמכם מהרשימה כדי לראות את הקבוצות שלכם.</p>
        </header>
        <label class="transfer-search-field"><input type="search" data-transfer-teacher-search value="${E(state.teacherQuery)}" placeholder="סינון מהיר לפי שם מורה..." autocomplete="off"></label>
        <div class="transfer-teacher-list">${teacherListHtml()}</div>`;
    }
    if (state.step === 2) {
      const myGroups = (state.index.groups || [])
        .filter(g => String(g.teacher || '').trim() === state.teacher)
        .sort((a, b) => a.displayLabel.localeCompare(b.displayLabel, 'he'));
      return `<header class="transfer-heading">
          <div class="transfer-heading-top">
            <h2>הקבוצות שלי</h2>
            <button type="button" class="transfer-quiet" data-transfer="change-teacher"${state.busy ? ' disabled' : ''}>החלף מורה</button>
          </div>
          <div class="transfer-heading-meta"><span class="transfer-reporter-pill">מורה: ${E(state.teacher)}</span></div>
        </header>
        <div class="transfer-group-list">${myGroups.map(g => {
          const students = groupStudents(g);
          const title = GroupTransfers.formatGroupCompositionLabel(g, students, { includeTeacher: false });
          return `<button type="button" class="transfer-group-card" data-pick-group="${E(g.key)}"${state.busy ? ' disabled' : ''}><strong>${E(title)}</strong><span>${E(groupMeta(g, students.length))}</span></button>`;
        }).join('') || '<p class="transfer-empty-msg">לא נמצאו קבוצות לימוד המשויכות למורה זה.</p>'}</div>`;
    }
    if (!group) {
      return `<button type="button" class="transfer-back" data-transfer="back-groups"><span class="ui-back-arrow" aria-hidden="true">→</span> חזרה לקבוצות שלי</button><p class="transfer-empty-msg">הקבוצה שנבחרה אינה זמינה.</p>`;
    }
    const students = groupStudents(group);
    const title = GroupTransfers.formatGroupCompositionLabel(group, students, { includeTeacher: false });
    const studentsBySid = studentMap();
    return `<button type="button" class="transfer-back" data-transfer="back-groups"${state.busy ? ' disabled' : ''}><span class="ui-back-arrow" aria-hidden="true">→</span> חזרה לקבוצות שלי</button>
      <header class="transfer-heading">
        <h2>${E(title)}</h2>
        <p>${E(groupMeta(group, students.length))}</p>
      </header>
      <div class="transfer-students">${students.map((s, idx) => {
        const marked = state.removals.has(s.sid);
        return `<article class="transfer-student${marked ? ' is-removing' : ''}">
          <span class="transfer-student-name"><span class="transfer-idx">${idx + 1}</span><span class="transfer-student-copy"><strong>${E(s.name)}</strong><small>${E(s.homeroomLabel)}</small></span></span>
          <button type="button" class="${marked ? 'transfer-undo-btn' : 'transfer-remove-btn'}" data-toggle-remove="${E(s.sid)}"${state.busy ? ' disabled' : ''}>${marked ? 'בטל' : 'הסר'}</button>
        </article>`;
      }).join('') || '<p class="transfer-empty-msg">אין חניכים רשומים בקבוצה זו.</p>'}</div>
      ${state.additions.length ? `<section class="transfer-pending-section" aria-label="חניכים שסומנו להוספה">
        <h3 class="transfer-pending-heading">יתווספו לקבוצה (${state.additions.length})</h3>
        <div class="transfer-pending-list">${state.additions.map(sid => {
          const s = studentsBySid.get(sid);
          if (!s) return '';
          return `<article class="transfer-pending-card">
            <span class="transfer-pending-main">
              <span class="transfer-add-badge" aria-hidden="true">+</span>
              <span class="transfer-student-copy"><strong>${E(s.name)}</strong><small>${E(s.homeroomLabel)}</small></span>
            </span>
            <span class="transfer-pending-actions">
              <span class="transfer-status transfer-pending-tag">להוספה לקבוצה</span>
              <button type="button" class="transfer-undo-x" data-remove-add="${E(s.sid)}" aria-label="הסרת ${E(s.name)}"${state.busy ? ' disabled' : ''}>×</button>
            </span>
          </article>`;
        }).join('')}</div>
      </section>` : ''}
      <section class="transfer-add-wrap">
        <button type="button" class="transfer-add-btn" data-transfer="open-add"${state.busy ? ' disabled' : ''}>+ הוספת חניך</button>
      </section>`;
  }

  function mobileBarHtml(group) {
    if (!state.index || state.step !== 3 || state.done || !group) return '';
    const count = state.removals.size + state.additions.length;
    const actionWord = mobile ? 'שלח עדכון' : 'שמור דיווח';
    const busyWord = mobile ? 'שולח...' : 'שומר...';
    const label = !count
      ? (mobile ? 'בחרו שינויים לשליחה' : 'בחרו שינויים לשמירה')
      : count === 1
        ? `${actionWord} (שינוי 1)`
        : `${actionWord} (${count} שינויים)`;
    return `<div class="transfer-bar"><button type="button" class="transfer-primary transfer-send-full" data-transfer="send-group"${state.busy || !count ? ' disabled' : ''}>${state.busy ? busyWord : label}</button></div>`;
  }

  function mobileAddModalHtml(group) {
    if (!state.addOpen || state.step !== 3 || state.done || !group) return '';
    const title = GroupTransfers.formatGroupCompositionLabel(group, groupStudents(group), { includeTeacher: false });
    return `<div class="transfer-sheet-backdrop transfer-modal-backdrop" data-transfer="close-add">
      <section class="transfer-modal" role="dialog" aria-modal="true" aria-labelledby="transferAddTitle">
        <div class="transfer-sheet-head">
          <div><span class="transfer-sheet-kicker">${E(title)}</span><h3 id="transferAddTitle">הוספת חניך לקבוצה</h3></div>
          <button type="button" class="transfer-sheet-close" data-transfer="close-add" aria-label="סגירה">×</button>
        </div>
        <label class="transfer-modal-field">חיפוש חניך
          <input type="search" data-transfer-add-search value="${E(state.addQuery)}" placeholder="הקלידו שם חניך..." autocomplete="off">
        </label>
        <label class="transfer-cross"><input type="checkbox" data-transfer-add-all-grades${state.addAllGrades ? ' checked' : ''}>חפש בכל השכבות</label>
        <div class="transfer-suggest-list" role="listbox" aria-label="רשימת חניכים">${addSuggestionsHtml(group)}</div>
        <div class="transfer-modal-actions">
          <button type="button" class="transfer-secondary" data-transfer="close-add">ביטול</button>
        </div>
      </section>
    </div>`;
  }

  function mobileWizard(extraStageClass = '') {
    const group = state.step === 3 && !state.done ? groupMap().get(state.groupKey) : null;
    const stageClass = extraStageClass ? `transfer-stage ${extraStageClass}` : 'transfer-stage';
    return `<div class="transfer-content" dir="rtl">
      ${mobileBrandHeader()}
      <p class="transfer-error" role="alert">${E(state.error)}</p>
      <div class="${stageClass}">${mobileStageBody(group)}</div>
    </div>${mobileBarHtml(group)}${mobileAddModalHtml(group)}`;
  }

  function desktopWizard(extraStageClass = '') {
    const group = state.step === 3 && !state.done ? groupMap().get(state.groupKey) : null;
    const stageClass = extraStageClass ? `transfer-stage ${extraStageClass}` : 'transfer-stage';
    return `<div class="transfer-wizard transfer-flow" dir="rtl">
      <div class="transfer-wizard-topbar">
        <span class="transfer-wizard-kicker">דיווח מעברי קבוצות</span>
        <button type="button" class="transfer-quiet" data-transfer="close-wizard"${state.busy ? ' disabled' : ''}>סגירת האשף</button>
      </div>
      <p class="transfer-error" role="alert">${E(state.error)}</p>
      <div class="${stageClass}">${mobileStageBody(group)}</div>
      ${mobileBarHtml(group)}
      ${mobileAddModalHtml(group)}
    </div>`;
  }

  function timestamp(value) {
    const date = value?.toDate?.();
    return date ? `<bdi dir="ltr">${E(`${date.toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' })}, ${date.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', hour12: false })}`)}</bdi>` : '—';
  }

  function formatDateOnly(value) {
    if (!value) return '';
    const date = typeof value?.toDate === 'function' ? value.toDate() : new Date(value);
    if (!(date instanceof Date) || !Number.isFinite(date.getTime())) return '';
    return date.toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' });
  }

  function requestRow(request) {
    const normalized = GroupTransfers.normalizeRequest(request);
    const status = normalized.status === 'partial' ? 'pending' : normalized.status;
    const labels = { pending: 'ממתין לקליטה', applied: 'נקלט במשו"ב', cancelled: 'בוטל' };
    const actions = { swap: 'החלפה', add: 'הוספה', remove: 'הסרה' };
    const group = (key, name) => {
      const label = key ? GroupTransfers.formatGroupHumanLabel(name) : '—';
      return `<td class="transfer-group-cell" title="${E(label)}">${E(label)}</td>`;
    };
    const digest = CloudSync.transferDigest?.() || GroupTransfers.DEFAULT_DIGEST;
    const isRealtime = digest.deliveryMode !== 'daily_email';
    const maxReminders = digest.maxReminders ?? GroupTransfers.DEFAULT_DIGEST.maxReminders;
    const reminderCount = normalized.reminderCount;
    const lastReminded = formatDateOnly(normalized.lastRemindedAt);
    const reminderTip = lastReminded ? `תזכורת אחרונה: ${lastReminded}` : '';
    let secondaryBadge = '';
    if (open(normalized)) {
      if (isRealtime) {
        if (normalized.sheetSyncStatus === 'synced') {
          secondaryBadge = '<span class="transfer-sync-meta is-synced" title="הבקשה הועברה לגיליון העבודה">בגיליון לטיפול</span>';
        } else if (normalized.sheetSyncStatus === 'pending') {
          secondaryBadge = '<span class="transfer-sync-meta is-pending" title="ממתין להשלמת סנכרון לגיליון">בדרך לגיליון…</span>';
        } else if (normalized.emailed === true || normalized.emailedAt) {
          secondaryBadge = '<span class="transfer-sync-meta is-legacy" title="בקשה פתוחה שנשלחה במייל יומי לפני המעבר לגיליון">נשלח במייל (לפני המעבר)</span>';
        } else {
          secondaryBadge = '<span class="transfer-sync-meta is-legacy" title="בקשה פתוחה שנוצרה לפני המעבר לגיליון">טרום מעבר לגיליון</span>';
        }
      } else if (reminderCount >= maxReminders) {
        secondaryBadge = `<span class="transfer-reminder-pill is-due" title="${E(reminderTip || `נשלחו ${reminderCount} תזכורות`)}">ממתין לבדיקה · ${reminderCount} תזכורות</span>`;
      } else if (reminderCount >= 1) {
        secondaryBadge = `<span class="transfer-reminder-meta" title="${E(reminderTip)}">${reminderCount === 1 ? 'תזכורת 1' : `${reminderCount} תזכורות`}${lastReminded ? ` · ${E(lastReminded)}` : ''}</span>`;
      }
    }
    return `<tr class="transfer-row" data-transfer-id="${E(normalized.id)}">
      <td><div class="transfer-student"><strong title="${E(normalized.studentName)}">${E(normalized.studentName)}</strong><span class="transfer-homeroom">${E(GroupTransfers.formatClassLabels(normalized.homeroomLabel))}</span></div></td>
      <td><span class="transfer-route-tag transfer-route-${actions[normalized.action] ? normalized.action : 'unknown'}">${E(actions[normalized.action] || normalized.action)}</span></td>
      ${group(normalized.fromGroupKey, normalized.fromGroupName)}${group(normalized.toGroupKey, normalized.toGroupName)}
      <td class="transfer-report" title="${E(normalized.teacherName)}">${E(normalized.teacherName)} · ${timestamp(normalized.createdAt)}</td>
      <td class="transfer-status-td"><div class="transfer-status-cell"><span class="transfer-status transfer-status-${E(status)}" title="${E(labels[status] || status)}" aria-label="${E(labels[status] || status)}">${E(labels[status] || status)}</span>${secondaryBadge}</div></td>
      <td>${open(normalized) ? `<button type="button" class="transfer-cancel" data-cancel="${E(normalized.id)}" aria-label="ביטול בקשה עבור ${E(normalized.studentName)}">ביטול</button>` : timestamp(normalized.appliedAt)}</td>
    </tr>`;
  }

  function requestTable(requests, label, empty) {
    return `<div class="transfer-table-wrap" role="region" aria-label="${E(label)}" tabindex="0">
      <table class="grid transfer-table" aria-label="${E(label)}"><colgroup><col class="transfer-col-student"><col class="transfer-col-action"><col class="transfer-col-group"><col class="transfer-col-group"><col class="transfer-col-report"><col class="transfer-col-status"><col class="transfer-col-update"></colgroup>
        <thead><tr>${['חניך/ה', 'סוג פעולה', 'יוצא/ת מ', 'נכנס/ת ל', 'דיווח', 'סטטוס', 'פעולה / עדכון'].map(label => `<th scope="col">${label}</th>`).join('')}</tr></thead>
        <tbody>${requests.map(requestRow).join('') || `<tr><td class="transfer-empty" colspan="7">${empty}</td></tr>`}</tbody>
      </table></div>`;
  }

  function renderTracking() {
    const target = root?.querySelector('[data-transfer-tracking]');
    if (!target) return;
    const sorted = [...state.requests].sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
    target.innerHTML = `<p class="transfer-error" role="alert">${E(state.requestsError || state.error)}</p><p role="status">${E(state.message)}</p>
      ${state.requestsError ? button('retry', 'טעינה מחדש') : !state.requestsReady ? '<p role="status">טוען בקשות...</p>' : `
      <h2>בקשות פתוחות</h2>${requestTable(sorted.filter(open), 'בקשות פתוחות', 'אין בקשות פתוחות כרגע')}
      <details class="ui-disclosure"><summary>יומן ביצוע (${sorted.filter(r => !open(r)).length})</summary>${requestTable(sorted.filter(r => !open(r)), 'יומן ביצוע', 'אין רשומות ביומן הביצוע')}</details>`}`;
  }

  function digestBarHtml() {
    const digest = CloudSync.transferDigest?.() || GroupTransfers.DEFAULT_DIGEST;
    if (digest.deliveryMode !== 'daily_email') {
      return `<section class="transfer-digest-bar" aria-label="סטטוס העברת בקשות לגיליון">
        <div class="transfer-digest-row">
          <span class="transfer-digest-status is-active">
            <span class="transfer-digest-dot" aria-hidden="true"></span>
            <strong>סנכרון מיידי לגיליון פעיל</strong>
          </span>
          <span class="transfer-digest-summary">הבקשות עוברות מידית לאתי</span>
        </div>
      </section>`;
    }
    const email = CloudSync._secretaryEmail || '';
    const disabled = state.digestBusy || !CloudSync.configured?.();
    let summaryText = 'השליחה היומית למזכירה מושהית';
    if (digest.autoEmailEnabled) {
      summaryText = digest.requireNewerMashovImport
        ? 'דף יומי של כל הבקשות הפתוחות · רק לאחר סנכרון משו״ב חדש'
        : 'דף יומי של כל הבקשות הפתוחות · בכל יום';
    }
    const emailHtml = email
      ? `<span class="transfer-digest-email">אל: <bdi dir="ltr">${E(email)}</bdi></span>`
      : '<span class="transfer-digest-email is-missing">לא הוגדרה כתובת מזכירה</span>';
    const drawerHtml = state.digestExpanded ? `<div class="transfer-digest-drawer">
      <label class="transfer-digest-opt"><input type="checkbox" data-digest-toggle="requireNewerMashovImport"${digest.requireNewerMashovImport ? ' checked' : ''}${disabled || !digest.autoEmailEnabled ? ' disabled' : ''}><span>שליחה רק לאחר סנכרון משו״ב חדש</span></label>
    </div>` : '';
    return `<section class="transfer-digest-bar" aria-label="שליטה במייל האוטומטי">
      <div class="transfer-digest-row">
        <span class="transfer-digest-status ${digest.autoEmailEnabled ? 'is-active' : 'is-paused'}">
          <span class="transfer-digest-dot" aria-hidden="true"></span>
          <strong>${digest.autoEmailEnabled ? 'מייל אוטומטי פעיל' : 'מייל אוטומטי מושהה'}</strong>
        </span>
        <span class="transfer-digest-summary">${E(summaryText)}</span>
        ${emailHtml}
        <div class="transfer-digest-controls">
          ${state.digestSaved ? '<span class="transfer-digest-saved" role="status">נשמר</span>' : ''}
          <label class="transfer-switch" title="הפעלה או השהיה של המייל האוטומטי">
            <input type="checkbox" data-digest-toggle="autoEmailEnabled"${digest.autoEmailEnabled ? ' checked' : ''}${disabled ? ' disabled' : ''}>
            <span class="transfer-switch-track" aria-hidden="true"></span>
          </label>
          <button type="button" class="transfer-digest-tune" data-transfer="toggle-digest" aria-expanded="${state.digestExpanded ? 'true' : 'false'}">התאמה</button>
        </div>
      </div>
      ${drawerHtml}
    </section>`;
  }

  function renderDigestBar() {
    const target = root?.querySelector('[data-transfer-digest]');
    if (target) target.innerHTML = digestBarHtml();
  }

  async function updateDigest(patch) {
    if (state.digestBusy) return;
    state.digestBusy = true;
    state.error = '';
    renderDigestBar();
    try {
      await CloudSync.setTransferDigest(patch);
      state.digestSaved = true;
      clearTimeout(digestSavedTimer);
      digestSavedTimer = setTimeout(() => {
        state.digestSaved = false;
        renderDigestBar();
      }, 2000);
    } finally {
      state.digestBusy = false;
      renderDigestBar();
      renderTracking();
    }
  }

  function render(extraStageClass = '') {
    if (!root) return;
    if (mobile) root.innerHTML = mobileWizard(extraStageClass);
    else {
      if (!root.querySelector('[data-transfer-tracking]')) root.innerHTML = `<div class="transfer-desktop" dir="rtl">
        <div data-transfer-digest></div>
        <h1>מעברי קבוצות</h1><div class="transfer-actions">
          <div class="sd-share-pill" role="group" aria-label="שיתוף קישור למורים">
            <button type="button" data-transfer="copy" title="העתקת קישור לדיווח מעברי קבוצות"><span aria-hidden="true">🔗</span> קישור למורים</button>
            <span class="sd-share-pill-sep" aria-hidden="true"></span>
            <button type="button" data-transfer="qr" title="קוד QR לשיתוף בוואטסאפ"><span aria-hidden="true">⊞</span> QR</button>
          </div>
          ${button('new', 'דיווח מעבר חדש', true)}
        </div>
        <div data-transfer-wizard></div><div data-transfer-tracking></div></div>`;
      renderDigestBar();
      root.querySelector('[data-transfer-wizard]').innerHTML = state.wizard ? desktopWizard(extraStageClass) : '';
      renderTracking();
    }
  }

  function transitionTo(applyChange) {
    if (state.transitioning) return;
    clearTimeout(leaveTimer);
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const stage = root?.querySelector('.transfer-stage');
    if (!mobile || reduced || !stage) {
      applyChange();
      if (root) root.scrollTop = 0;
      render();
      return;
    }
    state.transitioning = true;
    stage.classList.add('is-leaving');
    leaveTimer = setTimeout(() => {
      applyChange();
      state.transitioning = false;
      if (root) root.scrollTop = 0;
      render('is-entering');
      const nextStage = root?.querySelector('.transfer-stage');
      if (nextStage) {
        void nextStage.offsetWidth;
        nextStage.classList.remove('is-entering');
      }
    }, 140);
  }

  function refreshTeacherList() {
    const target = root?.querySelector('.transfer-teacher-list');
    if (target) target.innerHTML = teacherListHtml();
  }

  function refreshAddSuggestions() {
    const target = root?.querySelector('.transfer-suggest-list');
    if (target) target.innerHTML = addSuggestionsHtml(groupMap().get(state.groupKey));
  }

  function needsPortalRefresh(index) {
    return !mobile && CloudSync.configured() && (!index ? CloudSync.isAdmin() :
      typeof Store !== 'undefined' && Store.groups?.size > 0 && Config.getRows('groupsData').length > 0 &&
      index.groups.some(group => typeof group.groupNum !== 'string' || !Array.isArray(group.studentSids)));
  }

  function refreshPortalIfNeeded() {
    if (portalRefreshStarted || !needsPortalRefresh(state.index)) return;
    portalRefreshStarted = true;
    const current = generation;
    CloudSync._firebase.db.collection('transferPortal').doc('index').get({ source: 'server' }).then(async saved => {
      if (current !== generation || !needsPortalRefresh(saved.exists ? saved.data() : null)) return;
      await CloudSync.refreshTransferPortal();
    }).catch(error => { if (current === generation) fail(error); });
  }

  async function subscribe() {
    const current = ++generation;
    unsubscribes.forEach(fn => fn()); unsubscribes = [];
    portalRefreshStarted = false;
    state.index = null; state.requests = []; state.requestsReady = false; state.requestsError = '';
    render();
    const cloud = CloudSync, user = cloud._firebase?.auth.currentUser;
    if (!user) { render(); return; }
    const db = cloud._firebase.db;
    const error = e => { if (current === generation) fail(e); };
    unsubscribes.push(db.collection('transferPortal').doc('index').onSnapshot(doc => {
      if (current !== generation) return;
      state.index = doc.exists ? doc.data() : null;
      state.error = doc.exists || (!mobile && cloud.isAdmin()) ? '' : 'רשימת החניכים והקבוצות טרם נוצרה. יש לבקש מההנהלה לייבא נתונים.';
      if (state.index && !state.choosingTeacher && !state.groupKey && !state.done && (mobile || state.wizard)) {
        state.step = initialWizardStep();
      }
      if (document.activeElement &&
          (document.activeElement.hasAttribute('data-transfer-teacher-search') ||
           document.activeElement.hasAttribute('data-transfer-add-search'))) {
        return;
      }
      render();
      refreshPortalIfNeeded();
    }, error));
    if (mobile) return;
    unsubscribes.push(GroupTransfers.watchTransferRequests(db, requests => {
      if (current !== generation) return;
      state.requests = requests;
      if (typeof CloudSync !== 'undefined' && !CloudSync._transferWatchStop) CloudSync.transferRequests = requests;
      if (typeof App !== 'undefined' && typeof App.renderTransfersBadge === 'function') App.renderTransfersBadge();
      state.requestsReady = true; state.requestsError = '';
      renderTracking();
    }, e => {
      if (current !== generation) return;
      state.requestsReady = true;
      state.requestsError = 'לא ניתן לטעון את הבקשות כרגע. יש לנסות שוב.';
      error(e);
    }));
  }

  async function action(name, triggerEl) {
    if (state.busy || state.transitioning) return;
    state.error = ''; state.message = '';
    if (name === 'change-teacher') {
      return transitionTo(() => {
        state.choosingTeacher = true;
        state.teacherQuery = '';
        resetGroupSelection();
        state.step = 1;
      });
    } else if (name === 'back-groups') {
      return transitionTo(() => { resetGroupSelection(); state.step = 2; });
    } else if (name === 'open-add') {
      state.addOpen = true; state.addQuery = ''; state.addAllGrades = false;
      render();
      root?.querySelector('[data-transfer-add-search]')?.focus();
      return;
    } else if (name === 'close-add') {
      state.addOpen = false; state.addQuery = '';
    } else if (name === 'another-group') {
      return transitionTo(() => { state.done = false; resetGroupSelection(); state.step = 2; });
    } else if (name === 'send-group') {
      if (!state.removals.size && !state.additions.length) throw new Error('יש לבחור לפחות שינוי אחד לשליחה');
      state.busy = true; render();
      let summaryInfo = null;
      try {
        const doc = await CloudSync._firebase.db.collection('transferPortal').doc('index').get({ source: 'server' });
        if (!doc.exists) throw new Error('רשימת החניכים והקבוצות אינה זמינה');
        const index = doc.data(), uid = CloudSync._firebase.auth.currentUser?.uid;
        const freshGroup = (index.groups || []).find(g => g.key === state.groupKey);
        if (!freshGroup) throw new Error('הקבוצה שנבחרה אינה זמינה');
        const bySid = new Map((index.students || []).map(s => [s.sid, s]));
        const items = [];
        for (const sid of state.removals) {
          const student = bySid.get(sid);
          if (!student) throw new Error('חניך הוסר מהמצבת. יש לדווח מחדש');
          items.push(...GroupTransfers.normalize(student, [state.groupKey], [], index.groups, state.teacher, uid));
        }
        for (const sid of state.additions) {
          const student = bySid.get(sid);
          if (!student) throw new Error('חניך הוסר מהמצבת. יש לדווח מחדש');
          items.push(...GroupTransfers.normalize(student, [], [state.groupKey], index.groups, state.teacher, uid));
        }
        await CloudSync.submitTransfers(items, { syncUrl: index.syncUrl || '' });
        summaryInfo = {
          groupLabel: GroupTransfers.formatGroupHumanLabel(freshGroup, { includeTeacher: false }),
          removed: state.removals.size,
          added: state.additions.length
        };
      } finally { state.busy = false; }
      if (mobile) showMobileReceiptToast();
      return transitionTo(() => {
        state.lastSummary = summaryInfo;
        resetGroupSelection();
        state.done = true;
      });
    } else if (name === 'toggle-digest') {
      state.digestExpanded = !state.digestExpanded;
      renderDigestBar();
      return;
    } else if (name === 'new') {
      state.wizard = true;
      state.done = false;
      state.choosingTeacher = false;
      state.teacherQuery = '';
      resetGroupSelection();
      state.step = initialWizardStep();
    } else if (name === 'close-wizard') {
      state.wizard = false;
      state.done = false;
      resetGroupSelection();
    } else if (name === 'retry') {
      await CloudSync.signInTransfer();
      return subscribe();
    } else if (name === 'copy') {
      const url = new URL(location.href); url.search = '?mode=transfer'; url.hash = '';
      await navigator.clipboard.writeText(url.href);
      if (triggerEl && typeof UiMicro !== 'undefined') UiMicro.flashSent(triggerEl, 'הועתק ✓');
      state.message = 'הקישור למורים הועתק';
    } else if (name === 'qr') {
      const url = new URL(location.href); url.search = '?mode=transfer'; url.hash = '';
      window.QrShare?.openModal({
        title: 'מעברי קבוצות',
        message: 'קישור לדיווח על מעבר קבוצת לימוד:',
        url: url.href
      });
      return;
    }
    render();
  }

  async function handleCancelRequest(cancelBtn) {
    const id = cancelBtn.dataset.cancel;
    if (!id) return;
    const req = state.requests.find(r => r.id === id);
    const isSynced = req?.sheetSyncStatus === 'synced';
    const prompt = isSynced
      ? 'לבטל את בקשת המעבר? הבקשה כבר הועברה לטאב "בקשות לטיפול" בגיליון — הביטול יוסיף לה הערת ביטול בגיליון (בלי למחוק את השורה).'
      : 'לבטל את בקשת המעבר? אם הבקשה טרם הועברה לגיליון, הביטול ימנע את שליחתה.';
    if (!window.confirm(prompt)) return;
    cancelBtn.disabled = true;
    state.error = ''; state.message = '';
    try {
      const result = await CloudSync.cancelTransfer(id, { syncUrl: state.index?.syncUrl || '' });
      const notify = (msg, kind) => {
        if (typeof App !== 'undefined' && typeof App.toast === 'function') App.toast(msg, kind);
        else { state.message = msg; renderTracking(); }
      };
      if (result?.sheetSync === 'marked') {
        notify('הבקשה בוטלה וסומנה גם בגיליון של אתי');
      } else if (result?.sheetSync === 'skipped') {
        notify('הבקשה בוטלה (השורה לא נמצאה או שכבר נוקתה בגיליון)');
      } else if (result?.sheetSync === 'failed') {
        const warnMsg = 'הבקשה בוטלה בתוכנה, אך לא הצלחנו לסמן את השורה בגיליון. יש למחוק או לסמן אותה ידנית בטאב "בקשות לטיפול" או לעדכן את אתי.';
        state.error = warnMsg;
        renderTracking();
        if (typeof App !== 'undefined' && typeof App.toast === 'function') App.toast(warnMsg, 'warn');
      }
    } catch (err) {
      fail(err);
    } finally {
      if (cancelBtn.isConnected) cancelBtn.disabled = false;
    }
  }

  function bind() {
    root.addEventListener('click', event => {
      const cancel = event.target.closest('[data-cancel]');
      if (cancel) {
        if (!cancel.disabled) handleCancelRequest(cancel);
        return;
      }
      if (state.busy || state.transitioning) return;

      const pickedTeacher = event.target.closest('[data-teacher]');
      if (pickedTeacher) {
        const name = pickedTeacher.dataset.teacher;
        try { localStorage.setItem(TEACHER_KEY, name); } catch (e) {}
        transitionTo(() => {
          state.teacher = name;
          state.teacherQuery = '';
          state.choosingTeacher = false;
          resetGroupSelection();
          state.step = 2;
        });
        return;
      }
      const pickedGroup = event.target.closest('[data-pick-group]');
      if (pickedGroup) {
        const key = pickedGroup.dataset.pickGroup;
        transitionTo(() => {
          resetGroupSelection();
          state.groupKey = key;
          state.step = 3;
        });
        return;
      }
      const toggleRemove = event.target.closest('[data-toggle-remove]');
      if (toggleRemove) {
        const sid = toggleRemove.dataset.toggleRemove;
        if (state.removals.has(sid)) state.removals.delete(sid);
        else state.removals.add(sid);
        render();
        return;
      }
      const removeAdd = event.target.closest('[data-remove-add]');
      if (removeAdd) {
        const sid = removeAdd.dataset.removeAdd;
        state.additions = state.additions.filter(id => id !== sid);
        render();
        return;
      }
      const pickAdd = event.target.closest('[data-pick-add]');
      if (pickAdd) {
        const sid = pickAdd.dataset.pickAdd;
        if (!state.additions.includes(sid)) state.additions.push(sid);
        state.addOpen = false;
        state.addQuery = '';
        render();
        return;
      }

      const target = event.target.closest('[data-transfer]');
      if (target) {
        if (target.dataset.transfer === 'close-add' &&
            target.classList.contains('transfer-modal-backdrop') &&
            event.target !== target) return;
        action(target.dataset.transfer, target).catch(fail);
      }
    });
    root.addEventListener('input', event => {
      if (event.target.matches('[data-transfer-teacher-search]')) { state.teacherQuery = event.target.value; refreshTeacherList(); }
      if (event.target.matches('[data-transfer-add-search]')) { state.addQuery = event.target.value; refreshAddSuggestions(); }
    });
    root.addEventListener('change', event => {
      if (event.target.matches('[data-transfer-add-all-grades]')) { state.addAllGrades = event.target.checked; refreshAddSuggestions(); }
      if (event.target.matches('[data-digest-toggle]')) {
        updateDigest({ [event.target.dataset.digestToggle]: event.target.checked }).catch(fail);
      }
    });
    root.addEventListener('keydown', event => {
      if (event.key === 'Escape' && state.addOpen) {
        state.addOpen = false; state.addQuery = ''; render();
      }
    });
  }

  function initialize(element, isMobile) {
    root = element; mobile = isMobile;
    try { state.teacher = localStorage.getItem(TEACHER_KEY) || ''; }
    catch (error) { fail(error); }
    if (CloudSync._transferAuthError) state.error = CloudSync._transferAuthError;
    bind(); render();
    window.addEventListener('sd:transfer-auth', () => { subscribe().catch(fail); });
    window.addEventListener('sd:cloud-signedout', () => {
      clearTimeout(leaveTimer); state.transitioning = false;
      unsubscribes.forEach(fn => fn()); unsubscribes = []; generation++;
      state.index = null; state.requests = []; state.requestsReady = false; state.requestsError = '';
      state.choosingTeacher = false; state.done = false; state.step = 1;
      resetGroupSelection(); render();
    });
    window.addEventListener('sd:transfer-error', event => fail(new Error(event.detail.message)));
    if (!mobile) {
      window.addEventListener('sd:transfer-digest', () => { renderDigestBar(); renderTracking(); });
      window.addEventListener('sd:secretary-email', () => { renderDigestBar(); });
    }
    subscribe().catch(fail);
  }

  function initMobile() {
    document.documentElement.classList.add('transfer-mode');
    document.body.classList.remove('lg:h-screen', 'lg:overflow-hidden');
    const element = document.createElement('main');
    element.id = 'transferMobile'; document.body.appendChild(element);
    initialize(element, true);
  }

  function renderDesktop() {
    const element = document.getElementById('panel-transfers');
    if (root !== element) initialize(element, false);
    else { render(); if (state.index) refreshPortalIfNeeded(); }
  }

  return { initMobile, renderDesktop };
})();
