(function () {
  'use strict';
  const legacyKey = 'schoolDashboard.reconciliation.v1';
  const dismissedKey = 'schoolDashboard.reconciliation.dismissedTimestamp.v1';
  let dismissedTimestamp = null;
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
    const previous = Config.data.reconciliationDiff?.timestamp || 0;
    return { ...diff(before.gaps, unique(after)), timestamp: Math.max(Date.now(), previous + 1), incomplete: unverified.length > 0 };
  }

  function loadDismissed(app) {
    if (storageFailed) return;
    try {
      const raw = localStorage.getItem(dismissedKey);
      if (raw !== null) {
        const value = JSON.parse(raw);
        if (!Number.isSafeInteger(value) || value <= 0) throw new Error('סימון הסגירה אינו תקין');
        dismissedTimestamp = value;
      } else dismissedTimestamp = null;
      const legacy = localStorage.getItem(legacyKey);
      if (legacy !== null) {
        const old = JSON.parse(legacy);
        if (dismissedTimestamp === null && old?.dismissed === true && Number.isSafeInteger(old.timestamp) && old.timestamp > 0) {
          dismissedTimestamp = old.timestamp;
          localStorage.setItem(dismissedKey, JSON.stringify(dismissedTimestamp));
        }
        localStorage.removeItem(legacyKey);
      }
    } catch (error) {
      storageFailed = true;
      console.error('reconciliation dismissal load', error);
      app.toast('לא ניתן לטעון את סימון סגירת הסיכום במכשיר: ' + error.message, 'warn');
    }
  }

  function get() {
    return Config.data.reconciliationDiff ?? null;
  }

  function save(app, value) {
    const previous = Config.data.reconciliationDiff;
    Config.data.reconciliationDiff = value;
    const result = Config._write(Config.KEYS.config, Config.data);
    if (!result.ok) {
      Config.data.reconciliationDiff = previous;
      throw new Error(result.error);
    }
    Config.emit('config-changed');
  }

  function dismiss(app) {
    const result = get();
    if (!result) return;
    loadDismissed(app);
    dismissedTimestamp = result.timestamp;
    try {
      localStorage.setItem(dismissedKey, JSON.stringify(dismissedTimestamp));
      storageFailed = false;
    } catch (error) {
      storageFailed = true;
      console.error('reconciliation dismissal save', error);
      app.toast('סימון סגירת הסיכום לא נשמר במכשיר: ' + error.message, 'warn');
    }
  }

  function render(app, target, summary) {
    const root = document.getElementById(target);
    if (!root) return;
    loadDismissed(app);
    const result = get();
    if (!result || dismissedTimestamp === result.timestamp || (!result.resolved.length && (!summary || !result.remaining.length))) {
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

  window.Reconciliation = { diff, capture, finish, get, save, dismiss, render };
})();
