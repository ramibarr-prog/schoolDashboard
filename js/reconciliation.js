(function () {
  'use strict';
  const key = 'schoolDashboard.reconciliation.v1';
  let latest = null;
  let storageFailed = false;

  function diff(before, after) {
    if (!before) return null;
    const remainingKeys = new Set(after.map(item => item.id));
    return {
      resolved: before.filter(item => !remainingKeys.has(item.id)),
      remaining: before.filter(item => remainingKeys.has(item.id))
    };
  }

  function homeroomGaps(rows, signoffs) {
    const byId = new Map(rows.map(row => [Util.normId(row.tz), row]));
    const gaps = [];
    Object.entries(signoffs).forEach(([cls, signoff]) => {
      Object.entries(HomeroomAudit.decisionsOpen(cls, signoff.decisions || {}, rows)).forEach(([id, decision]) => {
        const row = byId.get(id);
        const type = { transfer: 'העברת כיתה', left_school: 'עזב בית ספר', unassigned_inquiry: 'לא אצלי — טעון בירור' }[decision.action];
        gaps.push({
          id: JSON.stringify(['homeroom', decision.action, id, cls, decision.targetClass || '']),
          label: `${type} · ${row ? HomeroomAudit.name(row) : id} · ${HomeroomAudit.reportClassLabel(cls)}${decision.targetClass ? ` ← ${HomeroomAudit.reportClassLabel(decision.targetClass)}` : ''}`
        });
      });
      HomeroomAudit.pendingOpen(signoff.pendingStudents || [], rows).forEach(student => {
        const identity = student.tz ? ['id', Util.normId(student.tz)] : ['name', HomeroomAudit.normalizedName(student)];
        gaps.push({
          id: JSON.stringify(['pending', identity, cls]),
          label: `חניך חדש · ${student.name} · ${HomeroomAudit.reportClassLabel(cls)}`
        });
      });
    });
    return gaps;
  }

  function placementGaps(showRoutine) {
    if (!Store.loaded.groups && !Store.loaded.grades) return [];
    const rows = GroupAnalyzer.placementAnomalies([...Store.trainees.values()]).rows;
    const gaps = rows.filter(row => showRoutine || !row.isRoutineDuplicate).map(row => {
      const groups = row.sourceGroupId ? [row.sourceGroupId] : (row.groups || []).map(group => group.groupId);
      return {
        id: JSON.stringify(['placement', row.kind, row.tz, row.subject, row.sourceGroupId || '', row.kind === 'sadin' ? row.sadinGroups.map(g => g.groupId).sort() : '']),
        label: `${row.kindLabel} · ${row.t.name} · ${row.subject}${row.t.classKey ? ` · ${row.t.classKey}` : ''}${groups.length ? ` · קבוצה ${groups.join(', ')}` : ''}`,
        grade: row.t.gradeKey
      };
    });
    if (Store.loaded.groups && Store.loaded.grades) {
      Store.trainees.forEach(t => {
        const prerequisites = SignalEngine.prerequisitesFor(t.gradeKey);
        if (!prerequisites.hasGroups || !prerequisites.hasSadin) return;
        Store.currentOf(t.tz).filter(entry => entry.enrollmentStatus === 'unassigned').forEach(entry => {
          gaps.push({
            id: JSON.stringify(['placement', 'sadin-not-enrolled', t.tz, entry.groupId]),
            label: `ציון ללא שיבוץ · ${t.name} · ${entry.subject || ''} [${entry.groupId}]`,
            grade: t.gradeKey
          });
        });
      });
    }
    return gaps;
  }

  function unique(items) {
    return [...new Map(items.map(item => [item.id, item])).values()];
  }

  function capture(app) {
    if (!Config.getRosterEntry()) return null;
    const audit = typeof CloudSync !== 'undefined' && CloudSync.homeroomAudit;
    const auditCurrent = audit && audit.ready &&
      (!CloudSync._engine || audit.rev <= CloudSync._engine.main.rev);
    const signoffs = auditCurrent
      ? JSON.parse(JSON.stringify(typeof HomeroomAuditView !== 'undefined' ? HomeroomAuditView.currentSignoffs() : audit.signoffs))
      : null;
    if (!signoffs && audit) app.toast('לא ניתן להשוות פערי כיתות אם: אישורי הכיתות טרם נטענו או אינם מעודכנים.', 'warn');
    const showRoutine = !!app.state.showRoutineDuplicates;
    return {
      signoffs, showRoutine,
      loaded: { groups: Store.loaded.groups, grades: Store.loaded.grades },
      coverage: { groups: [...Store.prerequisiteSets.groups], grades: [...Store.prerequisiteSets.sadin] },
      gaps: unique([...(signoffs ? homeroomGaps(Config.getRosterEntry().data, signoffs) : []), ...placementGaps(showRoutine)])
    };
  }

  function finish(before) {
    if (!before) return null;
    const placementAvailable = (!before.loaded.groups || Store.loaded.groups) &&
      (!before.loaded.grades || Store.loaded.grades);
    const unverified = before.gaps.filter(item => JSON.parse(item.id)[0] === 'placement' && (!placementAvailable ||
      (before.coverage.groups.includes(item.grade) && !Store.prerequisiteSets.groups.has(item.grade)) ||
      (before.coverage.grades.includes(item.grade) && !Store.prerequisiteSets.sadin.has(item.grade))));
    const after = [
      ...(before.signoffs ? homeroomGaps(Config.getRosterEntry()?.data || [], before.signoffs) : []),
      ...(placementAvailable ? placementGaps(before.showRoutine) : []),
      ...unverified
    ];
    return { ...diff(before.gaps, unique(after)), timestamp: Date.now(), dismissed: false, incomplete: unverified.length > 0 };
  }

  function get(app) {
    if (storageFailed) return latest;
    try {
      const raw = localStorage.getItem(key);
      latest = raw ? JSON.parse(raw) : null;
      if (latest && (!Array.isArray(latest.resolved) || !Array.isArray(latest.remaining))) throw new Error('מבנה הסיכום אינו תקין');
    } catch (error) {
      console.error('reconciliation load', error);
      app.toast('לא ניתן לטעון את סיכום סגירת הפערים: ' + error.message, 'warn');
      storageFailed = true;
      latest = null;
    }
    return latest;
  }

  function save(app, value) {
    latest = value;
    try {
      if (value) localStorage.setItem(key, JSON.stringify(value));
      else localStorage.removeItem(key);
      storageFailed = false;
    } catch (error) {
      storageFailed = true;
      console.error('reconciliation save', error);
      app.toast('סיכום סגירת הפערים לא נשמר במכשיר: ' + error.message, 'warn');
    }
  }

  function render(app, target, summary) {
    const root = document.getElementById(target);
    if (!root) return;
    const result = get(app);
    if (!result || result.dismissed || (!result.resolved.length && (!summary || !result.remaining.length))) {
      root.innerHTML = '';
      return;
    }
    const n = result.resolved.length, m = result.remaining.length;
    if (!n) {
      root.innerHTML = `<p class="reconcile-quiet">כל ${m} הפערים מהעדכון הקודם עדיין ממתינים לעדכון במשו״ב</p>`;
      return;
    }
    const text = m ? `✓ ${n} פערים מהעדכון הקודם כבר תוקנו במשו״ב ונסגרו · נותרו ${m} פתוחים` :
      `✓ כל ${n} הפערים מהעדכון הקודם תוקנו במשו״ב ונסגרו`;
    root.innerHTML = `<div class="reconcile-banner" role="status"><div class="reconcile-heading"><strong>${text}</strong>
      <button type="button" class="reconcile-dismiss" data-act="dismissReconciliation" aria-label="סגירת סיכום הפערים">×</button></div>
      <details><summary>הצג מה תוקן</summary><ul>${result.resolved.map(item => `<li>${Util.esc(item.label)}</li>`).join('')}</ul></details></div>`;
  }

  window.Reconciliation = { diff, capture, finish, get, save, render };
})();
