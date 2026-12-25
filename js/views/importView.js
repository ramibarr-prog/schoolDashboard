(function () {
  'use strict';

  // Bump this and manifest.json only when extension files change, independently of asset ?v= cache versions.
  const REQUIRED_EXTENSION_VERSION = '1.3.0';
  const mashovOrigin = 'https://web.mashov.info';
  const maxFileBytes = 50 * 1024 * 1024;
  let app = null, pending = null, pendingSource = '', received = false, starting = false, startTimer, requestId;
  let probeId, reloadRequired = false, extensionDetected = false;
  let pendingExtensionImport = null, pendingExtensionRequestId = '', autoSyncBusy = false;
  let vault30Busy = false, vault30StatusMsg = '', vault30StatusErr = false;

  const E = s => (typeof Util !== 'undefined' && typeof Util.esc === 'function')
    ? Util.esc(s)
    : String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function formatVault30Time(ts) {
    const n = Number(ts);
    if (!Number.isFinite(n) || n <= 0) return '';
    const d = new Date(n);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function downloadVault30Template() {
    const csv = '\uFEFF"ת""ז","שם חניך","מחזור","ציון","הערה"\r\n';
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'תבנית-כספת-30.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function vault30IssueText(issue) {
    if (!issue) return '';
    const loc = [issue.subject, issue.rowNum ? `שורה ${issue.rowNum}` : ''].filter(Boolean).join(' · ');
    const who = issue.name || issue.tzRaw || issue.tz || '';
    const prefix = [loc, who].filter(Boolean).join(' — ');
    let reason = 'שורה לא תקינה';
    if (issue.reason === 'invalid_score') reason = 'חסר ציון תקין בין 0 ל־100';
    else if (issue.reason === 'unknown_tz') reason = 'תעודת זהות לא נמצאה ברשימת התלמידים';
    else if (issue.reason === 'duplicate_diff') reason = `הוזנו שני ציונים שונים — נלקח האחרון (${issue.prevScore} → ${issue.score})`;
    else if (issue.reason === 'subject_not_eligible') reason = 'מקצוע לא מתאים לכספת 30%';
    return prefix ? `${prefix}: ${reason}` : reason;
  }

  function renderVault30Card() {
    const host = document.getElementById('vault30ImportCard');
    if (!host) return;
    if (typeof Vault30 === 'undefined' || typeof CloudSync === 'undefined' || typeof CloudSync.vault30SheetSettings !== 'function') {
      host.hidden = true;
      return;
    }
    host.hidden = false;
    const settings = CloudSync.vault30SheetSettings();
    const sum = Vault30.summary();
    const connected = !!(settings && settings.id);
    const connectedTabs = Array.isArray(settings.tabs) ? settings.tabs : [];
    const connectedNorms = new Set(connectedTabs.map(t => Util.norm(t.subject)));
    const rules = typeof Config !== 'undefined' && typeof Config.rules === 'function' ? Config.rules() : null;
    const eligible = Vault30.eligibleVault30Subjects(rules);
    const addable = eligible.filter(s => !connectedNorms.has(Util.norm(s.name)));
    const sheetUrl = settings.url || (settings.id ? `https://docs.google.com/spreadsheets/d/${settings.id}/edit` : '');
    const disabledAttr = vault30Busy ? ' disabled' : '';

    let bodyHtml = '';
    if (!connected) {
      bodyHtml = `<div class="vault30-connect-row">
        <input type="text" id="vault30SheetInput" class="inp vault30-sheet-inp" dir="ltr" autocomplete="off" placeholder="הדביקו קישור או מזהה של Google Sheet..."${disabledAttr}>
        <button type="button" class="btn btn-primary btn-sm" data-v30-act="connect"${disabledAttr}>${vault30Busy ? 'מחבר…' : 'חבר והקם לשוניות'}</button>
        <button type="button" class="btn btn-ghost btn-sm" data-v30-act="template">הורד תבנית ריקה</button>
      </div>`;
    } else {
      const subjCount = connectedTabs.length;
      const timeStr = formatVault30Time(sum.lastSyncedAt);
      const statusSummary = sum.lastSyncedAt
        ? `${sum.totalValid} ציונים מ-${subjCount} ${subjCount === 1 ? 'מקצוע' : 'מקצועות'}${timeStr ? ` · עודכן ב-${timeStr}` : ''}`
        : `מחובר ל-${subjCount} ${subjCount === 1 ? 'מקצוע' : 'מקצועות'} · טרם נמשכו ציונים`;

      const pillsHtml = connectedTabs.map(tab => {
        const cnt = (tab.subjectId && sum.bySubjectId && sum.bySubjectId[tab.subjectId]) || (sum.bySubject && sum.bySubject[tab.subject]) || 0;
        return `<span class="vault30-subj-pill">${E(tab.subject)} <strong>${cnt}</strong><button type="button" class="vault30-subj-detach" data-v30-act="detach" data-subject="${E(tab.subject)}" aria-label="${E(`נתק את ${tab.subject} מהכספת`)}" title="ניתוק מהכספת (הלשונית בגיליון אינה נמחקת)"${disabledAttr}>×</button></span>`;
      }).join('');

      const addSelectHtml = addable.length
        ? `<select class="inp vault30-add-select" data-v30-add-subject aria-label="הוספת מקצוע לכספת"${disabledAttr}>
            <option value="">+ הוסף מקצוע</option>
            ${addable.map(s => `<option value="${E(s.name)}">${E(s.name)}</option>`).join('')}
          </select>`
        : '';

      const conflicts = Array.isArray(sum.duplicateConflicts) ? sum.duplicateConflicts : [];
      let issuesHtml = '';
      if (sum.lastSyncedAt) {
        if (!sum.issues.length && !sum.unmappedTabsWithData.length && !conflicts.length) {
          issuesHtml = '<p class="vault30-ok">כל השורות תקינות.</p>';
        } else {
          if (conflicts.length) {
            const sample = conflicts.slice(0, 3).map(c => `${c.subject} (${(c.scores || []).join(' / ')})`).join(', ');
            const more = conflicts.length > 3 ? ` +${conflicts.length - 3} נוספות` : '';
            issuesHtml += `<p class="vault30-unmapped" data-vault30-conflicts="${conflicts.length}">אזהרה: נמצאו ${conflicts.length} כפילויות עם ציונים סותרים בכספת (${E(sample)}${more}) — נלקח הציון האחרון ונוספה התראה לבדיקת רכזת.</p>`;
          }
          if (sum.issues.length) {
            issuesHtml += `<details class="vault30-issues ui-disclosure"><summary>שורות שלא נכנסו לחישוב (${sum.issues.length})</summary><ul>${sum.issues.map(iss => `<li>${E(vault30IssueText(iss))}</li>`).join('')}</ul></details>`;
          }
          if (sum.unmappedTabsWithData.length) {
            issuesHtml += `<p class="vault30-unmapped">נמצאו לשוניות נוספות בגיליון שלא נקראות: ${E(sum.unmappedTabsWithData.join(', '))}</p>`;
          }
        }
      }

      bodyHtml = `<div class="vault30-connected-bar">
        <span class="vault30-summary-line">${E(statusSummary)}</span>
        <div class="vault30-actions">
          <button type="button" class="btn btn-primary btn-sm" data-v30-act="refresh"${disabledAttr}>${vault30Busy ? 'מרענן…' : 'רענן עכשיו'}</button>
          <a href="${E(sheetUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-sm">פתח בגוגל שיטס ↗</a>
          <button type="button" class="btn btn-ghost btn-sm" data-v30-act="template">הורד תבנית ריקה</button>
        </div>
      </div>
      <div class="vault30-subjects-row" aria-label="מקצועות מחוברים לכספת">
        ${pillsHtml}
        ${addSelectHtml}
      </div>
      ${issuesHtml}
      <details class="vault30-link-edit ui-disclosure">
        <summary>החלפת קישור גיליון</summary>
        <div class="vault30-connect-row">
          <input type="text" id="vault30SheetInput" class="inp vault30-sheet-inp" dir="ltr" autocomplete="off" value="${E(sheetUrl)}" placeholder="קישור או מזהה Google Sheet..."${disabledAttr}>
          <button type="button" class="btn btn-ghost btn-sm" data-v30-act="connect"${disabledAttr}>עדכן קישור והקם לשוניות</button>
        </div>
      </details>`;
    }

    host.innerHTML = `<div class="vault30-head">
      <div>
        <h3 id="vault30Title" class="font-semibold">כספת ציוני 30%</h3>
        <p class="vault30-sub">ציוני הערכה פנימית בית־ספרית מ־Google Sheets · נכנסים לחישוב רק כשאין דיווח רשמי במשו״ב.</p>
      </div>
    </div>
    ${bodyHtml}
    ${vault30StatusMsg ? `<p class="vault30-msg${vault30StatusErr ? ' is-error' : ''}" role="status" aria-live="polite">${E(vault30StatusMsg)}</p>` : ''}`;
  }

  async function runVault30Action(fn) {
    if (vault30Busy) return;
    vault30Busy = true;
    vault30StatusMsg = '';
    vault30StatusErr = false;
    renderVault30Card();
    try {
      await fn();
    } catch (err) {
      vault30StatusErr = true;
      vault30StatusMsg = (err && err.message) ? err.message : 'פעולת כספת 30% נכשלה';
    } finally {
      vault30Busy = false;
      renderVault30Card();
    }
  }

  function bindVault30Card() {
    const host = document.getElementById('vault30ImportCard');
    if (!host || host._v30Bound) return;
    host._v30Bound = true;

    host.addEventListener('click', e => {
      const btn = e.target.closest && e.target.closest('[data-v30-act]');
      if (!btn) return;
      const act = btn.dataset.v30Act;
      if (act === 'template') {
        downloadVault30Template();
        return;
      }
      if (act === 'connect') {
        const inp = document.getElementById('vault30SheetInput');
        const rawVal = inp ? inp.value.trim() : '';
        if (!rawVal) {
          vault30StatusErr = true;
          vault30StatusMsg = 'יש להדביק קישור או מזהה של Google Sheet.';
          renderVault30Card();
          return;
        }
        runVault30Action(async () => {
          const current = CloudSync.vault30SheetSettings();
          const isUrl = /^https?:/i.test(rawVal);
          const subjects = current.tabs && current.tabs.length
            ? current.tabs.map(t => t.subject)
            : Vault30.defaultVault30Subjects(Config.rules());
          await CloudSync.ensureVault30Tabs({
            spreadsheetId: isUrl ? '' : rawVal,
            url: isUrl ? rawVal : '',
            subjects,
            existingTabs: current.tabs,
            save: true
          });
          await CloudSync.fetchVault30();
          vault30StatusMsg = 'גיליון כספת 30% חובר והציונים נמשכו בהצלחה.';
        });
        return;
      }
      if (act === 'refresh') {
        runVault30Action(async () => {
          await CloudSync.fetchVault30();
          vault30StatusMsg = 'ציוני כספת 30% רועננו מהגיליון.';
        });
        return;
      }
      if (act === 'detach') {
        const subject = btn.dataset.subject || '';
        if (!subject) return;
        runVault30Action(async () => {
          const current = CloudSync.vault30SheetSettings();
          const nextTabs = (current.tabs || []).filter(t => Util.norm(t.subject) !== Util.norm(subject));
          await CloudSync.saveVault30Settings({ id: current.id, url: current.url, tabs: nextTabs });
          if (nextTabs.length) await CloudSync.fetchVault30({ spreadsheetId: current.id, tabs: nextTabs });
          else Vault30.applyRaw({ configured: true, spreadsheetId: current.id, rows: [], lastSyncedAt: Date.now() });
          vault30StatusMsg = `המקצוע "${subject}" נותק מהכספת (הלשונית בגיליון נשמרה).`;
        });
      }
    });

    host.addEventListener('change', e => {
      const sel = e.target.closest && e.target.closest('[data-v30-add-subject]');
      if (!sel || !sel.value) return;
      const newSubj = sel.value;
      sel.value = '';
      runVault30Action(async () => {
        const current = CloudSync.vault30SheetSettings();
        const subjects = [...(current.tabs || []).map(t => t.subject), newSubj];
        await CloudSync.ensureVault30Tabs({
          spreadsheetId: current.id,
          url: current.url,
          subjects,
          existingTabs: current.tabs,
          save: true
        });
        await CloudSync.fetchVault30();
        vault30StatusMsg = `המקצוע "${newSubj}" נוסף לכספת 30%.`;
      });
    });
  }

  function needsExtensionUpdate(version) {
    if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:\.\d+)?$/.test(version)) return true;
    const installed = version.split('.').map(Number);
    const required = REQUIRED_EXTENSION_VERSION.split('.').map(Number);
    for (let i = 0; i < Math.max(installed.length, required.length); i++) {
      const difference = (installed[i] || 0) - (required[i] || 0);
      if (difference) return difference < 0;
    }
    return false;
  }

  function showExtensionVersion(version) {
    const outdated = needsExtensionUpdate(version);
    const notice = document.getElementById('mashovExtensionUpdate');
    if (notice) notice.hidden = !outdated || reloadRequired;
    const versions = document.getElementById('mashovExtensionVersions');
    if (versions) versions.textContent = typeof version === 'string' && version
      ? '(מותקנת: ' + version + ' · נדרשת: ' + REQUIRED_EXTENSION_VERSION + ')' : '';
    return outdated;
  }

  function showExtensionReload() {
    reloadRequired = true;
    finishSync();
    setSyncStatus('');
    const update = document.getElementById('mashovExtensionUpdate');
    if (update) update.hidden = true;
    document.getElementById('mashovExtensionReload').hidden = false;
    document.getElementById('mashovSyncStart').disabled = true;
  }

  function formatHealthTime(ts) {
    const n = Number(ts);
    if (!Number.isFinite(n) || n <= 0) return 'טרם התקבל';
    const d = new Date(n);
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    return `${dd}.${mm} ${hh}:${min}`;
  }

  function renderExtensionHealth() {
    const el = document.getElementById('mashovExtensionHealthStatus');
    if (!el) return;
    const h = typeof CloudSync !== 'undefined' && typeof CloudSync.extensionHealth === 'function' ? CloudSync.extensionHealth() : null;
    if (!h || (!h.lastHeartbeatAt && !h.lastSuccessAt && !h.lastEvent)) {
      el.textContent = 'טרם התקבל דופק מהתוסף';
      return;
    }
    const parts = [
      `דופק אחרון מהתוסף: ${formatHealthTime(h.lastHeartbeatAt)}`,
      `גרסה: ${h.version || 'לא ידועה'}`,
      `אירוע אחרון: ${h.lastEvent || 'לא ידוע'}`
    ];
    if (h.lastSuccessAt) parts.push(`סנכרון אחרון: ${formatHealthTime(h.lastSuccessAt)}`);
    el.textContent = parts.join(' · ');
  }

  function syncExtensionConfig() {
    if (typeof CloudSync === 'undefined' || typeof CloudSync.extensionTelemetryUrl !== 'function') return;
    const telemetryUrl = CloudSync.extensionTelemetryUrl();
    if (!telemetryUrl) return;
    window.postMessage({ type: 'SD_EXTENSION_CONFIG', telemetryUrl }, location.origin);
  }

  function checkExtension() {
    probeId = 'version-' + Date.now() + '-' + Math.random().toString(36).slice(2);
    window.postMessage({ type: 'SD_MASHOV_HELLO', requestId: probeId }, location.origin);
  }

  function setSyncStatus(message, { success = false } = {}) {
    const el = document.getElementById('mashovSyncStatus');
    if (!el) return;
    el.classList.toggle('is-success', !!success);
    el.textContent = message;
  }

  function finishSync(message) {
    clearTimeout(startTimer);
    starting = false;
    document.getElementById('mashovSyncStart').disabled = false;
    if (message) setSyncStatus(message);
  }

  function armWatchdog(timeout) {
    clearTimeout(startTimer);
    startTimer = setTimeout(() => {
      const message = timeout === 4000
        ? 'התוסף לא ענה. התקינו או עדכנו אותו ורעננו את הדף.'
        : 'לא התקבל עדכון ממשו״ב במשך 60 שניות. הסנכרון בוטל; נסו שוב.';
      window.postMessage({ type: 'SD_MASHOV_CANCEL', requestId, message }, location.origin);
      finishSync(message);
    }, timeout);
  }

  function makeFiles(entries) {
    if (!Array.isArray(entries) || entries.length !== 7) throw new Error('חבילת הסנכרון חייבת להכיל 7 קבצים.');
    const seen = new Set();
    return entries.map(entry => {
      if (!entry || typeof entry.name !== 'string' || !/^[^\\/:*?"<>|]+\.xlsx$/i.test(entry.name) ||
          seen.has(entry.name) || !(entry.buffer instanceof ArrayBuffer) ||
          !entry.buffer.byteLength || entry.buffer.byteLength > maxFileBytes) {
        throw new Error('חבילת הסנכרון מכילה קובץ לא תקין.');
      }
      seen.add(entry.name);
      return new File([entry.buffer], entry.name, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    });
  }

  async function expandFiles(files) {
    const result = [];
    for (const file of files) {
      if (!/\.sdpack$/i.test(file.name)) { result.push(file); continue; }
      if (file.size > 7 * maxFileBytes * 1.4) throw new Error('חבילת הסנכרון גדולה מדי.');
      let pack;
      try { pack = JSON.parse(await file.text()); }
      catch (error) { throw new Error('לא ניתן לקרוא את חבילת הסנכרון: ' + error.message); }
      if (!pack || pack.format !== 'sdpack-v1' || !Array.isArray(pack.files) || pack.files.length !== 7)
        throw new Error('פורמט חבילת הסנכרון אינו תקין.');
      const entries = pack.files.map(entry => {
        if (!entry || typeof entry.data !== 'string' || !entry.data.length ||
            entry.data.length > Math.ceil(maxFileBytes / 3) * 4 ||
            !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(entry.data))
          throw new Error('קידוד הקובץ בחבילת הסנכרון אינו תקין.');
        const binary = atob(entry.data);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        return { name: entry.name, buffer: bytes.buffer };
      });
      result.push(...makeFiles(entries));
    }
    return result;
  }

  function showPending() {
    if (!app || !pending) return;
    const load = document.getElementById('mashovSyncLoad');
    setSyncStatus('התקבלו 7 קבצים ישירות ממשו״ב. לאחר ההתחברות לחצו להכנת הקליטה.');
    load.hidden = false;
    app.showTab('aiPrivacy');
    maybeLoadPending();
  }

  function showAutoSyncAuthBanner(show) {
    const el = document.getElementById('mashovAutoSyncAuthBanner');
    if (!el) return;
    el.hidden = !show;
    if (!show) { el.innerHTML = ''; return; }
    el.innerHTML = '<span class="mashov-reminder-text">נדרשת לחיצה חד־פעמית על התחברות לגוגל כדי להשלים את העברת הנתונים לצוות</span>' +
      '<button type="button" class="mashov-reminder-action" data-act="autoSyncSignIn">התחברות לגוגל</button>';
    const btn = el.querySelector('[data-act="autoSyncSignIn"]');
    if (btn) btn.addEventListener('click', () => {
      if (typeof CloudSync !== 'undefined' && typeof CloudSync.signInGoogle === 'function') {
        CloudSync.signInGoogle().catch(err => {
          console.error('Auto-sync sign-in', err);
          if (app) app.toast('ההתחברות נכשלה: ' + (err.message || ''), 'error');
        });
      }
    });
  }

  function postAutoSyncResult(status, reqId, message = '') {
    if (!reqId) return;
    window.postMessage({ type: 'SD_AUTO_SYNC_RESULT', status, requestId: reqId, message }, location.origin);
  }

  async function completeAutoSyncImport(files, reqId) {
    if (autoSyncBusy || !app || !files) return;
    autoSyncBusy = true;
    try {
      showAutoSyncAuthBanner(false);
      await app.handleFiles('batch', files, { replaceBatch: true, autoStart: true });
      if (app._lastBatchSucceeded) {
        if (typeof CloudSync !== 'undefined' && typeof CloudSync.flushPendingSync === 'function') {
          await CloudSync.flushPendingSync();
        }
        postAutoSyncResult('IMPORT_DONE', reqId);
      } else {
        const skipped = Array.isArray(app._skippedUnknownFiles) && app._skippedUnknownFiles.length
          ? `קבצים שלא זוהו ודולגו: ${app._skippedUnknownFiles.join(', ')}`
          : 'לא כל הקבצים נקלטו או סונכרנו בהצלחה.';
        postAutoSyncResult('IMPORT_FAILED', reqId, skipped);
      }
    } catch (error) {
      console.error('Auto-sync import failed', error);
      postAutoSyncResult('IMPORT_FAILED', reqId, error.message || 'הייבוא נכשל');
    } finally {
      autoSyncBusy = false;
    }
  }

  async function handleAutoSyncPayload(rawFiles, reqId) {
    let files;
    try {
      files = makeFiles(rawFiles);
    } catch (error) {
      postAutoSyncResult('IMPORT_FAILED', reqId, error.message);
      return;
    }
    try {
      if (typeof Config !== 'undefined' && Config.ready) await Config.ready;
      if (typeof CloudSync !== 'undefined' && typeof CloudSync.waitForAuthReady === 'function') {
        await CloudSync.waitForAuthReady();
      }
      if (typeof CloudSync !== 'undefined' && CloudSync.identity() && !CloudSync._ready && app && typeof app.syncCloudAccess === 'function') {
        await app.syncCloudAccess();
      }
      if (!app || !app.canEdit() || (typeof CloudSync !== 'undefined' && !CloudSync._ready)) {
        pendingExtensionImport = files;
        pendingExtensionRequestId = reqId;
        showAutoSyncAuthBanner(true);
        postAutoSyncResult('AUTH_REQUIRED', reqId);
        return;
      }
      await completeAutoSyncImport(files, reqId);
    } catch (error) {
      console.error('Auto-sync handshake failed', error);
      postAutoSyncResult('IMPORT_FAILED', reqId, error.message || 'שגיאה בקליטת הנתונים');
    }
  }

  function maybeLoadPending() {
    if (pendingExtensionImport && app && app.canEdit() && typeof CloudSync !== 'undefined' && CloudSync._ready && !app.busy && !autoSyncBusy) {
      const files = pendingExtensionImport;
      const reqId = pendingExtensionRequestId;
      pendingExtensionImport = null;
      pendingExtensionRequestId = '';
      completeAutoSyncImport(files, reqId);
      return;
    }
    if (pending && app && app.canEdit() && !app.busy &&
        (!app._batchItems || !app._batchItems.length || app._batchFinished))
      loadPending().catch(error => {
        console.error('Mashov sync import', error);
        app.toast('הכנת הקבצים ממשו״ב נכשלה: ' + error.message, 'error');
      });
  }

  async function loadPending() {
    if (!pending || !app || app.busy || !app.requireEdit()) return;
    if (app._batchItems && app._batchItems.length && !app._batchFinished &&
        !app.confirmAction('קיימת רשימת קבצים שטרם נקלטה. להחליף אותה בקבצים ממשו״ב?')) return;
    const files = pending;
    const autoStart = pendingSource === 'extension';
    pending = null;
    pendingSource = '';
    document.getElementById('mashovSyncLoad').hidden = true;
    setSyncStatus(autoStart
      ? 'הקבצים התקבלו ממשו״ב — קולט נתונים…'
      : 'הקבצים הגיעו ממשו"ב — בדקו את הרשימה למטה ולחצו "עדכן את הנתונים".');
    await app.handleFiles('batch', files, { replaceBatch: true, autoStart });
    if (autoStart && app._batchFinished) {
      const imported = (app._batchItems || []).filter(item => item.status === 'נקלט בהצלחה').length;
      const skippedUnknown = (app._batchItems || []).filter(item => item.type === 'unknown');
      if (skippedUnknown.length) {
        const names = skippedUnknown.map(item => item.file && item.file.name).filter(Boolean).join(', ');
        setSyncStatus(`⚠ העדכון מהמשו״ב הסתיים חלקית: ${imported} נקלטו, ${skippedUnknown.length} לא זוהו ודולגו (${names}).`);
      } else if (imported) {
        const trainees = typeof Store !== 'undefined' && Store.trainees ? Store.trainees.size : 0;
        const now = new Date();
        const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        setSyncStatus(`✓ העדכון מהמשו״ב נקלט בהצלחה · ${imported} קבצים · ${trainees} חניכים · ${hhmm}`, { success: true });
      } else {
        setSyncStatus('הקבצים ממשו״ב לא נקלטו — בדקו את הרשימה למטה.');
      }
    }
  }

  window.addEventListener('message', event => {
    if (event.source === window && event.origin === location.origin && event.data &&
        event.data.type === 'SD_SYNC_EXTENSION_PAYLOAD' && event.data.autoSync) {
      handleAutoSyncPayload(event.data.files, event.data.requestId);
      return;
    }
    if (event.source === window && event.origin === location.origin && event.data &&
        ((probeId && event.data.requestId === probeId) || (starting && event.data.requestId === requestId))) {
      const data = event.data;
      if (data.type === 'SD_MASHOV_ERROR' &&
          (data.code === 'EXTENSION_CONTEXT_INVALIDATED' || /Extension context invalidated/i.test(data.message || ''))) {
        showExtensionReload();
        return;
      }
      if (data.type === 'SD_MASHOV_HELLO_RESULT') {
        extensionDetected = true;
        syncExtensionConfig();
        if (app && typeof app.renderMashovReminder === 'function') app.renderMashovReminder();
        const outdated = showExtensionVersion(data.version);
        if (data.requestId === probeId) return;
        if (outdated) { finishSync(''); setSyncStatus(''); return; }
      }
    }
    if (event.source === window && event.origin === location.origin && event.data &&
        starting && event.data.requestId === requestId) {
      const data = event.data;
      if (data.type === 'SD_MASHOV_HELLO_RESULT' && data.protocol === 2) {
        setSyncStatus('מתחבר ללשונית משו״ב...');
        armWatchdog(60000);
        window.postMessage({ type: 'SD_MASHOV_START', requestId }, location.origin);
      } else if (data.type === 'SD_MASHOV_PROGRESS') {
        setSyncStatus(data.message);
        armWatchdog(60000);
      } else if (data.type === 'SD_MASHOV_ERROR') {
        finishSync(data.message || 'הסנכרון נכשל. נסו שוב.');
      } else if (data.type === 'SD_MASHOV_DONE') {
        finishSync();
      } else if (data.type === 'SD_SYNC_EXTENSION_PAYLOAD') {
        try {
          if (pending) throw new Error('קיימים קבצים ממתינים לקליטה. יש לטפל בהם לפני סנכרון נוסף.');
          pending = makeFiles(data.files);
          pendingSource = 'extension';
          showPending();
          window.postMessage({ type: 'SD_MASHOV_RECEIVED', requestId, ok: true }, location.origin);
        } catch (error) {
          console.error('Mashov extension payload', error);
          setSyncStatus(error.message || 'קבלת הקבצים ממשו״ב נכשלה.');
          window.postMessage({ type: 'SD_MASHOV_RECEIVED', requestId, ok: false, message: error.message }, location.origin);
        }
      }
      return;
    }
    if (location.hash !== '#mashov-sync' || !window.opener || event.source !== window.opener ||
        event.origin !== mashovOrigin || !event.data || event.data.type !== 'SD_SYNC_PAYLOAD' || received) return;
    try {
      pending = makeFiles(event.data.files);
      pendingSource = 'popup';
      received = true;
      event.source.postMessage({ type: 'SD_SYNC_RECEIVED' }, mashovOrigin);
      showPending();
    } catch (error) {
      console.error('Mashov sync payload', error);
      if (app) app.toast('קבלת הקבצים ממשו״ב נכשלה: ' + error.message, 'error');
    }
  });
  if (location.hash === '#mashov-sync' && window.opener)
    window.opener.postMessage({ type: 'SD_SYNC_READY' }, mashovOrigin);

  function startSync() {
    if (starting || reloadRequired) return;
    const start = document.getElementById('mashovSyncStart');
    starting = true;
    requestId = Date.now() + '-' + Math.random().toString(36).slice(2);
    if (start) start.disabled = true;
    setSyncStatus('מפעיל את תוסף כרום…');
    window.postMessage({ type: 'SD_MASHOV_HELLO', requestId }, location.origin);
    armWatchdog(4000);
  }

  function init(instance) {
    app = instance;
    const start = document.getElementById('mashovSyncStart');
    const load = document.getElementById('mashovSyncLoad');
    if (!start || !load) return;
    start.addEventListener('click', startSync);
    load.addEventListener('click', loadPending);
    for (const id of ['mashovCopyExtensions', 'mashovCopyUpdateExtensions']) {
      const copyAddress = document.getElementById(id);
      if (!copyAddress) continue;
      let copyTimer;
      copyAddress.addEventListener('click', async () => {
        const ok = await app.copyText('chrome://extensions');
        if (ok) {
          if (typeof UiMicro !== 'undefined') {
            UiMicro.flashSent(copyAddress, 'הועתק ✓', 1500);
          } else {
            clearTimeout(copyTimer);
            copyAddress.textContent = 'הועתק';
            copyTimer = setTimeout(() => { copyAddress.textContent = 'העתק'; }, 1000);
          }
        } else {
          app.toast('ההעתקה נכשלה – אפשר להעתיק את הכתובת ידנית.', 'error');
        }
      });
    }
    for (const id of ['mashovReloadDashboard', 'mashovReloadNow']) {
      const button = document.getElementById(id);
      if (button) button.addEventListener('click', () => location.reload());
    }
    window.addEventListener('sd:cloud-status', () => {
      syncExtensionConfig();
      maybeLoadPending();
    });
    window.addEventListener('sd:extension-health', renderExtensionHealth);
    window.addEventListener('sd:cloud-signedout', () => { renderExtensionHealth(); renderVault30Card(); });
    window.addEventListener('sd:cloud-auth', renderVault30Card);
    window.addEventListener('sd:vault30', renderVault30Card);
    window.addEventListener('sd:vault30-sheet', renderVault30Card);
    window.addEventListener('sd:extension-config', syncExtensionConfig);
    bindVault30Card();
    renderVault30Card();
    checkExtension();
    syncExtensionConfig();
    renderExtensionHealth();
    showPending();
  }

  window.ImportView = { init, expandFiles, hasExtension: () => extensionDetected, startSync, handleAutoSyncPayload, renderVault30Card };
})();
