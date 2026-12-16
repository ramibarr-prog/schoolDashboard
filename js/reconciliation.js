(function () {
  'use strict';
  const legacyKey = 'schoolDashboard.reconciliation.v1';
  const dismissedKey = 'schoolDashboard.reconciliation.dismissedTimestamp.v1';
  let dismissedTimestamp = null;
  let storageFailed = false;

  function rosterId(item) {
    if (!item || typeof item.id !== 'string') return null;
    let parts;
    try { parts = JSON.parse(item.id); } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return null;
    }
    if (!Array.isArray(parts)) return null;
    if (parts[0] === 'homeroom' && parts.length === 5 &&
        ['transfer', 'left_school', 'unassigned_inquiry'].includes(parts[1]) &&
        parts.slice(2).every(part => typeof part === 'string')) return parts;
    if (parts[0] === 'pending' && parts.length === 3 && Array.isArray(parts[1]) &&
        parts[1].length === 2 && ['id', 'name'].includes(parts[1][0]) &&
        typeof parts[1][1] === 'string' && typeof parts[2] === 'string') return parts;
    return null;
  }

  function diff(before, after) {
    if (!before) return null;
    const remaining = after.filter(rosterId);
    const counts = new Map();
    remaining.forEach(item => counts.set(item.id, (counts.get(item.id) || 0) + 1));
    const resolved = before.filter(rosterId).filter(item => {
      const count = counts.get(item.id) || 0;
      if (!count) return true;
      counts.set(item.id, count - 1);
      return false;
    });
    return { resolved, remaining };
  }

  function homeroomGaps(rows, signoffs) {
    const byId = new Map(rows.map(row => [Util.normId(row.tz), row]));
    const gaps = [];
    Object.entries(signoffs).forEach(([cls, signoff]) => {
      Object.entries(HomeroomAudit.decisionsOpen(cls, signoff.decisions || {}, rows)).forEach(([id, decision]) => {
        const row = byId.get(id);
        const name = row ? HomeroomAudit.name(row) : id;
        const origin = Config.getHomeroomDisplayName(cls);
        const description = decision.action === 'transfer'
          ? `עבר מ־${origin} ל־${Config.getHomeroomDisplayName(decision.targetClass)}`
          : HomeroomAudit.decisionLabel(decision.action);
        gaps.push({
          id: JSON.stringify(['homeroom', decision.action, id, cls, decision.targetClass || '']),
          label: `${name} · ${description}`, name, origin
        });
      });
      HomeroomAudit.pendingOpen(signoff.pendingStudents || [], rows).forEach(student => {
        const identity = student.tz ? ['id', Util.normId(student.tz)] : ['name', HomeroomAudit.normalizedName(student)];
        gaps.push({
          id: JSON.stringify(['pending', identity, cls]),
          label: `${HomeroomAudit.name(student)} · נקלט ב־${Config.getHomeroomDisplayName(cls)}`,
          name: HomeroomAudit.name(student)
        });
      });
    });
    return gaps;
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
    return {
      signoffs,
      gaps: signoffs ? homeroomGaps(Config.getRosterEntry().data, signoffs) : []
    };
  }

  function resolvedLabel(item, rows) {
    const parts = rosterId(item);
    if (parts[0] === 'homeroom' && parts[1] === 'transfer')
      return `${item.name} · עבר מ־${item.origin} ל־${Config.getHomeroomDisplayName(parts[4])}`;
    if (parts[0] === 'homeroom' && parts[1] === 'unassigned_inquiry') {
      const row = rows.find(row => Util.normId(row.tz) === parts[2]);
      return row
        ? `${item.name} · עבר מ־${item.origin} ל־${Config.getHomeroomDisplayName(row.homeroom)}`
        : `${item.name} · הוסר מהמצבת`;
    }
    if (parts[0] === 'pending') {
      const [kind, value] = parts[1];
      const row = rows.find(row => kind === 'id' ? Util.normId(row.tz) === value : HomeroomAudit.normalizedName(row) === value);
      return `${item.name} · נקלט ב־${Config.getHomeroomDisplayName(row ? row.homeroom : parts[2])}`;
    }
    return item.label;
  }

  function finish(before) {
    if (!before) return null;
    const roster = Config.getRosterEntry();
    if (!roster) throw new Error('מצבת החניכים אינה זמינה להשוואה');
    const rows = roster.data;
    const after = before.signoffs ? homeroomGaps(rows, before.signoffs) : [];
    const comparison = diff(before.gaps, after);
    const previous = Config.data.reconciliationDiff?.timestamp || 0;
    return {
      resolved: comparison.resolved.map(item => ({ id: item.id, label: resolvedLabel(item, rows) })),
      remaining: comparison.remaining.map(item => ({ id: item.id, label: item.label })),
      timestamp: Math.max(Date.now(), previous + 1), incomplete: false
    };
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
    const result = Config.data.reconciliationDiff;
    if (!result) return null;
    const rows = Config.getRosterEntry()?.data || [];
    const resolved = result.resolved.filter(rosterId).map(item => {
      const parts = rosterId(item), fields = item.label.split(' · ');
      if (!['העברת כיתה', 'עזב בית ספר', 'ממתין להסרה מהכיתה', 'לא אצלי — טעון בירור', 'לא אצלי — טעון ברור', 'חניך חדש'].includes(fields[0]) || !fields[1]) {
        const normalized = HomeroomAudit.normalizeLegacyLabel(item.label);
        return normalized === item.label ? item : { ...item, label: normalized };
      }
      const name = fields[1];
      if (parts[0] === 'pending') return { ...item, label: resolvedLabel({ ...item, name }, rows) };
      const origin = Config.getHomeroomDisplayName(parts[3]);
      if (parts[1] === 'transfer')
        return { ...item, label: `${name} · עבר מ־${origin} ל־${Config.getHomeroomDisplayName(parts[4])}` };
      if (parts[1] === 'left_school') return { ...item, label: `${name} · עזב בית ספר` };
      return { ...item, label: resolvedLabel({ ...item, name, origin }, rows) };
    });
    const remaining = result.remaining.filter(rosterId).map(item => {
      const normalized = HomeroomAudit.normalizeLegacyLabel(item.label);
      return normalized === item.label ? item : { ...item, label: normalized };
    });
    return { ...result, resolved, remaining };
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
      root.innerHTML = `<p class="reconcile-quiet">${m === 1 ? 'פער מצבת אחד עדיין ממתין' : `${m} פערי מצבת עדיין ממתינים`} לעדכון במשו״ב</p>`;
      return;
    }
    const updates = n === 1 ? 'עדכון מצבת אחד' : `${n} עדכוני מצבת`;
    const open = m === 0 ? 'כל הפערים נסגרו' : m === 1 ? 'נותר 1 פתוח' : `נותרו ${m} פתוחים`;
    const fixed = n === 1 ? 'כבר תוקן במשו״ב ונסגר' : 'כבר תוקנו במשו״ב ונסגרו';
    const text = `✓ ${updates} מהעדכון הקודם ${fixed} · ${open}`;
    root.innerHTML = `<div class="reconcile-banner" role="status"><div class="reconcile-heading"><strong>${text}</strong>
      <button type="button" class="reconcile-dismiss" data-act="dismissReconciliation" aria-label="סגירת סיכום הפערים">×</button></div>
      <details><summary>הצג מה תוקן</summary><ul>${result.resolved.map(item => `<li>${Util.esc(item.label)}</li>`).join('')}</ul></details></div>`;
  }

  window.Reconciliation = { diff, capture, finish, get, save, dismiss, render };
})();
