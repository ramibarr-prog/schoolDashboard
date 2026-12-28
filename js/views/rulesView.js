(function () {
  'use strict';
  const E = UI.esc;
  const SHOW_EXAM_PLAN = false;
  const SHOW_HOMEROOM_ORG_TAB = false;
  const SHOW_ACCOMMODATION_CLUSTERS_IN_RULES = false;
  const clampPct = v => Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
  const round1 = v => Math.round((Number(v) || 0) * 10) / 10;
  const fmtPct = v => {
    const n = round1(v);
    return Number.isInteger(n) ? String(n) : n.toFixed(1);
  };
  const magenSplitMeta = (magenVal, compWeight) => {
    const m = clampPct(magenVal);
    const exam = 100 - m;
    const w = Math.max(0, Math.min(100, Number(compWeight) || 0));
    const effMagen = Math.round(w * m) / 100;
    const effExam = Math.round((w - effMagen) * 100) / 100;
    return {
      magen: m,
      exam,
      weight: w,
      effMagen,
      effExam,
      title: `בתוך השאלון: ${m}% מגן + ${exam}% בחינה • מהציון הסופי: מגן ${fmtPct(effMagen)}% + בחינה ${fmtPct(effExam)}%`
    };
  };
  const segText = (shortLabel, val, widthPct) => {
    if (val <= 0 || widthPct < 7) return '';
    if (widthPct < 15) return `${fmtPct(val)}%`;
    return `${shortLabel} ${fmtPct(val)}%`;
  };
  const computeWeightBreakdown = (items, defaultMagen) => {
    let exam = 0, magen = 0, internal = 0;
    (items || []).forEach(it => {
      if (!it || it.enabled === false || it.optional === true) return;
      const w = Math.max(0, Number(it.weight) || 0);
      if (it.internal) { internal += w; return; }
      const rawM = it.magenWeight;
      const mPct = (rawM === null || rawM === undefined || String(rawM).trim() === '') ? clampPct(defaultMagen) : clampPct(rawM);
      const mShare = Math.round(w * mPct) / 100;
      const eShare = Math.round((w - mShare) * 100) / 100;
      magen += mShare;
      exam += eShare;
    });
    exam = round1(exam);
    magen = round1(magen);
    internal = round1(internal);
    const sum = round1(exam + magen + internal);
    const scale = sum > 100 ? (100 / sum) : 1;
    const examWidth = round1(exam * scale);
    const magenWidth = round1(magen * scale);
    const internalWidth = round1(internal * scale);
    const parts = [
      { key: 'exam', label: 'בחינה', value: exam },
      { key: 'magen', label: 'מגן', value: magen },
      { key: 'internal', label: 'פנימית', value: internal }
    ].filter(p => p.value > 0);
    const text = parts.map(p => `${p.label} ${fmtPct(p.value)}%`).join(' • ') || 'אין רכיבים פעילים';
    const isOk = Math.round(sum) === 100;
    return {
      exam,
      magen,
      internal,
      sum,
      examWidth,
      magenWidth,
      internalWidth,
      examText: segText('בחינה', exam, examWidth),
      magenText: segText('מגן', magen, magenWidth),
      internalText: segText('פנימית', internal, internalWidth),
      examTitle: exam > 0 ? `בחינה ${fmtPct(exam)}%` : '',
      magenTitle: magen > 0 ? `מגן ${fmtPct(magen)}%` : '',
      internalTitle: internal > 0 ? `פנימית ${fmtPct(internal)}%` : '',
      ariaLabel: text,
      text,
      isOk,
      totalText: `סה"כ ${fmtPct(sum)}% ${isOk ? '✓' : '— סכום המשקלים אינו 100%'}`
    };
  };
  const pendingCompPatches = new Map();
  let compSaveTimer = null;
  let savedBadgeTimer = null;
  let draftRules = null;
  let draftCohortId = null;
  let draftDirty = false;
  let draftBaseRev = null;
  const cloneObj = o => (o == null ? o : JSON.parse(JSON.stringify(o)));
  const activeCohortKey = () => (typeof Config !== 'undefined' && typeof Config.getActiveCohortId === 'function' ? Config.getActiveCohortId() : 'default');
  const currentConfigRev = () => (typeof Config !== 'undefined' && typeof Config.rev === 'number' ? Config.rev : 0);
  const ensureDraft = () => {
    const cid = activeCohortKey();
    const rev = currentConfigRev();
    if (!draftDirty && (!draftRules || draftCohortId !== cid || draftBaseRev !== rev)) {
      draftRules = cloneObj(Config.editRules());
      draftCohortId = cid;
      draftBaseRev = rev;
    }
    return draftRules;
  };
  const draftClauseList = (r, kind) => {
    if (!r) return [];
    return ({ core: r.coreSubjects, major: r.majors, internal: r.internals })[kind] || [];
  };
  const draftCompList = (r, kind, id, level) => {
    const s = draftClauseList(r, kind).find(x => x && x.id === id);
    if (!s) return null;
    if (kind === 'major') {
      if (!Array.isArray(s.components)) s.components = [];
      return s.components;
    }
    if (s.variableUnits) {
      s.levels = s.levels || {};
      s.levels[level] = s.levels[level] || [];
      return s.levels[level];
    }
    if (!Array.isArray(s.components)) s.components = [];
    return s.components;
  };
  const syncDraftMajorCodes = major => {
    if (!major) return;
    const seen = new Set();
    const codes = [];
    (major.components || []).forEach(c => {
      (Array.isArray(c.codes) ? c.codes : []).forEach(code => {
        const clean = String(code || '').trim();
        if (clean && !seen.has(clean)) { seen.add(clean); codes.push(clean); }
      });
    });
    major.codes = codes;
  };
  const getDraftWeightWarnings = r => {
    if (!r) return [];
    const bad = [];
    const checkSum = (label, comps) => {
      const sum = (comps || [])
        .filter(c => c && c.enabled !== false && c.optional !== true)
        .reduce((acc, c) => acc + (Number(c.weight) || 0), 0);
      if (Math.round(sum) !== 100) bad.push(label);
    };
    (r.coreSubjects || []).forEach(s => {
      if (!s || s.enabled === false) return;
      if (s.variableUnits) {
        Object.entries(s.levels || {}).forEach(([lv, comps]) => checkSum(`${s.name} ${lv}`, comps));
      } else {
        checkSum(s.name, s.components || []);
      }
    });
    (r.majors || []).forEach(m => {
      if (!m || m.enabled === false) return;
      checkSum(m.name, m.components || []);
    });
    return bad;
  };
  const renderDraftActionBar = () => {
    const bar = typeof document !== 'undefined' && document.getElementById ? document.getElementById('rulesDraftBar') : null;
    if (!bar) return;
    bar.hidden = !draftDirty;
    if (!draftDirty) return;
    const warnEl = typeof document !== 'undefined' && document.getElementById ? document.getElementById('rulesDraftWarn') : null;
    if (!warnEl) return;
    const bad = getDraftWeightWarnings(draftRules);
    if (bad.length) {
      warnEl.hidden = false;
      warnEl.textContent = bad.length === 1
        ? `סכום משקלים לא 100% ב-${bad[0]}`
        : `סכום משקלים לא 100% ב-${bad.length} מקצועות (${bad.slice(0, 2).join(', ')}${bad.length > 2 ? '…' : ''})`;
    } else {
      warnEl.hidden = true;
      warnEl.textContent = '';
    }
  };
  const markDraftDirty = () => {
    draftDirty = true;
    renderDraftActionBar();
  };
  const resetDraft = () => {
    draftDirty = false;
    draftRules = cloneObj(Config.editRules());
    draftCohortId = activeCohortKey();
    draftBaseRev = currentConfigRev();
    renderDraftActionBar();
  };
  const syncDraftFromConfig = () => {
    if (draftDirty) return false;
    draftRules = cloneObj(Config.editRules());
    draftCohortId = activeCohortKey();
    draftBaseRev = currentConfigRev();
    renderDraftActionBar();
    return true;
  };
  const syncDraftExpectedGrade = (r, codes, grade) => {
    if (!r || !r.questionnaires || !grade) return;
    (codes || []).forEach(code => {
      const k = String(code || '').trim();
      if (!k) return;
      if (!r.questionnaires[k]) r.questionnaires[k] = { name: '', expectedGrade: grade };
      else r.questionnaires[k].expectedGrade = grade;
    });
  };
  const syncDraftMagen = (r, codes, mw) => {
    if (!r || !r.questionnaires) return;
    (codes || []).forEach(code => {
      const k = String(code || '').trim();
      if (!k || !r.questionnaires[k]) return;
      if (mw === undefined || mw === null) delete r.questionnaires[k].magenWeight;
      else r.questionnaires[k].magenWeight = mw;
    });
  };
  const normDraftGrade = v => (typeof Util !== 'undefined' && typeof Util.normGrade === 'function')
    ? Util.normGrade(v)
    : (['י', 'יא', 'יב'].includes(v) ? v : '');
  const normDraftCode = v => (typeof Util !== 'undefined' && typeof Util.normQuestionnaireCode === 'function')
    ? Util.normQuestionnaireCode(v)
    : String(v || '').trim();
  const makeDraftUid = prefix => (typeof Util !== 'undefined' && typeof Util.uid === 'function')
    ? Util.uid(prefix)
    : `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const mutateDraftComp = (el, patch) => {
    if (!el || !el.dataset) return null;
    const { kind, id, level } = el.dataset;
    const i = +el.dataset.i;
    const r = ensureDraft();
    const list = draftCompList(r, kind, id, level);
    if (!list || !list[i]) return null;
    const prev = list[i];
    const item = { enabled: true, ...prev, ...patch };
    if ('codes' in patch) {
      item.codes = (patch.codes || []).map(c => String(c).trim()).filter(Boolean);
    }
    if ('weight' in patch) {
      item.weight = Number(patch.weight);
    }
    if ('name' in patch) {
      const cleanName = String(patch.name ?? '').trim();
      if (cleanName) item.name = cleanName; else delete item.name;
    }
    if ('internal' in patch && patch.internal !== undefined) item.internal = Boolean(patch.internal);
    if ('optional' in patch || item.optional === true) {
      if (item.optional === true) {
        item.optional = true;
        const rawExtra = 'extraUnits' in patch ? patch.extraUnits : item.extraUnits;
        item.extraUnits = (rawExtra !== undefined && rawExtra !== null && String(rawExtra).trim() !== '') ? Number(rawExtra) : 5;
        if (!isFinite(item.weight)) item.weight = 0;
      } else {
        delete item.optional;
        delete item.extraUnits;
      }
    }
    const hasMagen = 'magenWeight' in patch;
    if (hasMagen) {
      if (patch.magenWeight === null || patch.magenWeight === undefined || String(patch.magenWeight).trim() === '') delete item.magenWeight;
      else item.magenWeight = Math.max(0, Math.min(100, Math.round(Number(patch.magenWeight))));
    }
    if ('expectedGrade' in patch) {
      const g = normDraftGrade(patch.expectedGrade);
      if (g) item.expectedGrade = g; else delete item.expectedGrade;
      if (g) syncDraftExpectedGrade(r, item.codes, g);
    }
    list[i] = item;
    if (kind === 'major') {
      const major = draftClauseList(r, 'major').find(x => x && x.id === id);
      syncDraftMajorCodes(major);
    }
    if (hasMagen) syncDraftMagen(r, item.codes, item.magenWeight);
    markDraftDirty();
    return item;
  };
  let deferredDiagTimer = null;
  const $ = id => document.getElementById(id);
  const setHtml = (id, html) => { const el = $(id); if (el) el.innerHTML = html; return el; };
  const setText = (id, text) => { const el = $(id); if (el) el.textContent = text; };
  const setVal = (id, value) => { const el = $(id); if (el) el.value = value; };
  const setChecked = (id, value) => { const el = $(id); if (el) el.checked = !!value; };
  const on = (id, event, fn) => { const el = $(id); if (el) el.addEventListener(event, fn); };
  const natural = (a, b) => String(a).localeCompare(String(b), 'he', { numeric: true });
  const traineeCount = count => count === 1 ? 'חניך אחד' : `${count} חניכים`;
  const qualityRecords = () => {
    const records = [];
    if (typeof Store === 'undefined' || !Store.loaded || !Store.loaded.bagrut || typeof BagrutFacts === 'undefined') return records;
    Store.traineeList().forEach(t => {
      Config.withRulesForGrade(t.gradeKey, () => {
        const ctx = BagrutFacts.buildCtx(t, { fullMode: true, useCurrent: false, ignoreInternals: false });
        BagrutFacts.detectForeignCodes(t.tz, ctx).filter(code => code.reason === 'unlisted-code').forEach(code => {
          const name = `שאלון לא ממופה בתוכנית ההיבחנות: ${code.code}`;
          records.push({ key: `code:${code.code}`, name,
            detail: `${name}${code.subject ? ` · ${code.subject}` : ''}`, signal: { tz: t.tz } });
        });
      });
    });
    return records;
  };
  const cloudLogActions = { pull: 'משיכה מהענן', sync: 'סנכרון לענן', force: 'דחיפה כפויה', import: 'שחזור גיבוי' };
  const cloudLogStatuses = { ok: 'הושלם', conflict: 'נשמר מקומית — התנגשות', error: 'נכשל' };
  const renderCloudLog = cloud => {
    const host = $('syncLogList');
    if (!host) return;
    const entries = cloud && cloud._syncLog || [];
    host.innerHTML = entries.length ? `<ul class="space-y-2">${entries.map(entry =>
      `<li class="flex flex-wrap justify-between gap-2 border-b border-slate-100 pb-2"><span>${E(cloudLogActions[entry.action] || entry.action)} · ${E(cloudLogStatuses[entry.status] || entry.status)} · ${E(entry.email || '')}</span><time class="text-xs text-slate-500">${E(new Date(entry.at).toLocaleString('he-IL'))}</time></li>`).join('')}</ul>`
      : '<p class="text-xs text-slate-500">אין פעולות סנכרון ביומן הענן.</p>';
  };
  const renderCloudSummary = cloud => {
    const badge = $('cloudConnectionStatus'), last = $('cloudLastSync');
    if (!badge && !last) return;
    const configured = cloud.configured(), meta = cloud.meta();
    if (badge) {
      badge.textContent = !cloud.url() ? 'מקומי' : configured ? 'מחובר' : 'נדרשת התחברות';
      badge.className = `badge ${configured ? 'fresh-emerald' : cloud.url() ? 'fresh-amber' : 'fresh-slate'}`;
    }
    if (last) {
      const when = meta.syncedAt && Number.isFinite(new Date(meta.syncedAt).getTime())
        ? new Date(meta.syncedAt).toLocaleString('he-IL') : '';
      last.textContent = `${when ? `סנכרון אחרון: ${when}` : 'טרם בוצע סנכרון'}${meta.rev ? ` · rev ${meta.rev}` : ''}`;
    }
  };
  const renderTeamList = (host, result, identity) => {
    host.innerHTML = `<div class="space-y-3">
      <label class="flex flex-col gap-1" for="cloudTeamEmails">הוספת כתובות דוא״ל (מופרדות בפסיק או בשורה חדשה)
        <textarea id="cloudTeamEmails" class="inp" dir="ltr" rows="2"></textarea></label>
      <button type="button" class="btn btn-primary btn-sm" data-act="cloudTeamAdd">הוספת משתמשים</button>
      <ul class="space-y-2">${result.emails.map(email => {
        const admin = result.admins.includes(email), self = email.toLowerCase() === identity.email.trim().toLowerCase();
        return `<li class="flex flex-wrap items-center gap-2 border-b border-slate-100 pb-2">
          <bdi dir="ltr">${E(email)}</bdi><span class="badge">${admin ? 'מנהל' : 'משתמש'}</span>
          ${self ? '<span class="text-xs text-slate-500">החשבון שלך</span>' : `
          <button type="button" class="btn btn-ghost btn-sm" data-act="cloudTeamRole" data-email="${E(email)}" data-admin="${admin ? 'false' : 'true'}">${admin ? 'ביטול הרשאת מנהל' : 'הפיכה למנהל'}</button>
          <button type="button" class="btn btn-danger btn-sm" data-act="cloudTeamRemove" data-email="${E(email)}">הסרה</button>`}
        </li>`;
      }).join('')}</ul>
      <button type="button" class="btn btn-ghost btn-sm" data-act="cloudTeamLoad">רענון רשימה</button>
    </div>`;
  };
  const runTeamAction = async (app, body) => {
    const cloud = app.cloudService(), host = $('cloudTeamContent'), identity = cloud.identity(), settingsRevision = cloud._settingsRevision;
    if (!host || !identity || !cloud.isAdmin() || host.dataset.busy) return;
    host.dataset.busy = 'true';
    host.querySelectorAll('button, textarea').forEach(el => { el.disabled = true; });
    try {
      const result = await cloud.teamRequest(body);
      if (host === $('cloudTeamContent') && identity === cloud.identity() && cloud.isAdmin()) {
        renderTeamList(host, result, identity);
        if (body.action !== 'listAllowedEmails') app.toast('רשימת הצוות עודכנה', 'ok');
      }
    } catch (e) {
      if (identity === cloud.identity() && settingsRevision === cloud._settingsRevision) app.toast(e.message || 'ניהול הצוות נכשל', 'error');
    } finally {
      delete host.dataset.busy;
      host.querySelectorAll('button, textarea').forEach(el => { el.disabled = false; });
    }
  };

  window.RulesView = {
  getDraftRules: () => ensureDraft(),
  isDraftDirty: () => draftDirty,
  resetDraft,
  syncDraftFromConfig,
  renderDraftActionBar,
  applyRule(res) {
    if (res && res.ok === false) { this.toast(res.error || 'השינוי נדחה', 'error'); this.renderRulesDrawer(); }
  },

  /** שיוך שכבות למחזורי לימוד + בורר המחזור הנערך עם כפתורי העתקה והוספה */
  renderCohortUi() {
    const cohorts = Object.values(Config.getCohortProfiles()), map = Config.getGradeCohortMap();
    const active = Config.getActiveCohortId();
    const GRADES = [['12', 'יב'], ['11', 'יא'], ['10', 'י']];
    setHtml('cohortAssign', `<div class="cohort-card">
      <div class="flex flex-wrap items-baseline gap-x-3"><span class="font-bold text-[#355747]">שיוך שכבות למחזורי לימוד</span>
        <span class="text-xs text-slate-500">כל חניך נבדק לפי כללי הבגרות של המחזור המשויך לשכבתו</span></div>
      <div class="flex flex-wrap items-center gap-x-6 gap-y-2 mt-2">${GRADES.map(([n, key]) => `
        <label class="flex items-center gap-2 text-sm font-semibold text-[#355747]">שכבת ${E(Util.gl(key))}:
          <select class="inp" data-chg="gradeCohort" data-grade="${n}" aria-label="${E(`מחזור לשכבת ${Util.gl(key)}`)}">${cohorts.map(c => `<option value="${E(c.id)}" ${map[n] === c.id ? 'selected' : ''}>${E(c.name)}</option>`).join('')}</select></label>`).join('')}
      </div></div>`);
    const gradesOf = id => GRADES.filter(([n]) => map[n] === id).map(([, key]) => `שכבת ${Util.gl(key)}`).join(', ');
    setHtml('cohortBarList', `<div><div class="text-xs font-semibold text-[#75977D] mb-1">בחירת מחזור לעריכת חוקי בגרות ושאלונים</div>
        <div class="flex flex-wrap gap-1.5" role="tablist" aria-label="מחזורים">${cohorts.map(c => {
          const g = gradesOf(c.id);
          return `<button type="button" role="tab" class="chip cohort-tab" data-act="cohortEdit" data-id="${E(c.id)}" aria-selected="${c.id === active}" aria-pressed="${c.id === active}">${E(c.name)}${g ? ` <span class="text-[11px] opacity-80">[${E(g)}]</span>` : ''}</button>`;
        }).join('')}</div></div>`);
  },

  cohortName(id) { const c = Config.getCohortProfiles()[id]; return c ? c.name : ''; },

  renderRulesDrawer() {
    this.renderCohortUi();
    const accomHost = $('accomClusterSettings');
    const accomCard = accomHost && accomHost.closest ? accomHost.closest('details.cohort-card') : null;
    if (accomCard) accomCard.hidden = !SHOW_ACCOMMODATION_CLUSTERS_IN_RULES;
    if (SHOW_ACCOMMODATION_CLUSTERS_IN_RULES) {
      const configured = Config.data.accommodationClusters || {};
      const groupSubjects = Store.groups instanceof Map ? [...Store.groups.values()].filter(g => g.inFile && g.subject).map(g => g.subject) : [];
      const schoolSubjects = [...new Set([...groupSubjects, ...Object.keys(configured)])].sort(natural);
      setHtml('accomClusterSettings', schoolSubjects.map(subject => `<label>${E(subject)}
        <select class="inp" data-chg="accomClusterSetting" data-subject="${E(subject)}" aria-label="${E(`אשכול התאמות משה"ח: ${subject}`)}">
        ${[['', 'ללא שיוך'], ...Config.ACCOMMODATION_CLUSTERS.map(cluster => [cluster, cluster])].map(([value, label]) =>
          `<option value="${E(value)}"${Accommodations.resolveAccommodationCluster(subject) === value ? ' selected' : ''}>${E(label)}</option>`).join('')}</select></label>`).join('') ||
        '<p class="text-sm text-slate-500">יש לטעון שיבוצי משו"ב כדי להציג מקצועות לשיוך.</p>');
    }
    const r = ensureDraft();
    if (!r.coreSubjects.some(s => s.id === this.state.selectedCoreSubjectId))
      this.state.selectedCoreSubjectId = r.coreSubjects.length ? r.coreSubjects[0].id : '';
    const warnings = Config.rulesWarnings(r);
    setHtml('rulesWarnings', warnings.map(w => `<div>${E(w)}</div>`).join(''));
    setChecked('ruleCompEnabled', r.allowCompensationRule !== false);
    setChecked('ruleCompPoints', Config.pointsCompensation(r).enabled);
    setVal('ruleCompMin', r.compensationMin);
    setVal('ruleCompMax', r.compensationMax);
    setVal('ruleCompCount', r.maxCompensations);
    setVal('ruleCompExcluded', (r.compensationExcludedSubjects || []).join(', '));
    setVal('ruleParamPass', r.passGrade);
    setVal('ruleParamBorderline', r.borderlineMin);
    setVal('ruleParamMagen', Config.magenWeight(null, r));

    const gates = r.gates || {};
    setHtml('rulesGates', ['core', 'major', 'internal'].map(g => `
      <label class="flex items-center gap-2"><input type="checkbox" class="w-4 h-4" data-chg="gateToggle" data-gate="${g}" ${gates[g] && gates[g].enabled === false ? '' : 'checked'}>${E(g === 'internal' ? Config.INTERNAL_GATE_LABEL : (gates[g] && gates[g].label) || g)}</label>`).join('') +
      `<label class="flex items-center gap-2 text-xs">יח"ל מינימום במגמה<input type="number" min="1" max="5" class="inp w-16" data-chg="gateUnits" value="${(gates.major && gates.major.requiredUnits) || 5}"></label>`);

    const attrs = (kind, id, level, i) => `data-kind="${kind}" data-id="${E(id)}" data-level="${E(level)}" data-i="${i}"`;
    const GRADE_OPTS = ['י', 'יא', 'יב'];
    const compRow = (s, level, c, i) => {
      const q = r.questionnaires[c.codes[0]];
      const grade = c.expectedGrade || (q ? q.expectedGrade : 'יב');
      const comps = (s.variableUnits ? (s.levels || {})[level] : s.components) || [c];
      const isInternal = BagrutFacts.isInternalComp(c, comps);
      const defaultMagen = Config.magenWeight(null, r);
      const effectiveMagen = c.magenWeight ?? defaultMagen;
      const split = magenSplitMeta(effectiveMagen, c.weight);
      const magen = isInternal
        ? `<div class="q-magen-slot-empty" aria-hidden="true"></div>`
        : `<div class="q-magen-group" data-magen-group data-default-magen="${E(defaultMagen)}" data-comp-weight="${E(c.weight)}" title="${E(split.title)}">
            <label class="q-magen-label"><span>מגן</span><input type="number" min="0" max="100" step="1" class="inp q-num q-magen" dir="ltr" placeholder="${E(defaultMagen)}" value="${E(c.magenWeight ?? '')}" data-chg="compMagen" ${attrs('core', s.id, level, i)}><span>%</span></label>
          </div>`;
      return `<div class="q-row ${c.enabled === false ? 'opacity-50' : ''}" data-internal="${isInternal ? '1' : '0'}">
        <input type="checkbox" class="w-4 h-4 shrink-0" aria-label="פעיל" data-chg="compEnabled" ${attrs('core', s.id, level, i)} ${c.enabled === false ? '' : 'checked'}>
        <input type="text" class="inp q-name" aria-label="שם השאלון" placeholder="שם השאלון" title="שם השאלון בקטלוג" value="${E(q ? q.name : '')}" data-chg="qName" data-code="${E(c.codes[0])}">
        <input type="text" class="inp q-codes" dir="ltr" aria-label="סמלי שאלון" value="${E(c.codes.join(', '))}" data-chg="compCodes" ${attrs('core', s.id, level, i)}>
        <label class="q-weight-label"><span>משקל</span><input type="number" min="0" max="100" step="1" class="inp q-num q-weight" dir="ltr" value="${E(c.weight)}" data-chg="compWeight" ${attrs('core', s.id, level, i)}><span>%</span></label>
        ${magen}
        <select class="inp q-grade" aria-label="נדרש עד שכבה" title="נדרש עד שכבה" data-chg="compGrade" ${attrs('core', s.id, level, i)}>${GRADE_OPTS.map(g => `<option value="${g}" ${grade === g ? 'selected' : ''}>${Util.gl(g)}</option>`).join('')}</select>
        <button type="button" class="btn btn-danger btn-sm shrink-0" aria-label="הסרת שאלון" data-act="compRemove" ${attrs('core', s.id, level, i)}>✕</button></div>`;
    };
    const compBlock = (s, level, label, comps) => {
      const defaultMagen = Config.magenWeight(null, r);
      const active = comps.filter(c => c.enabled !== false);
      const breakdown = computeWeightBreakdown(active.map(c => ({
        enabled: true,
        weight: c.weight,
        magenWeight: c.magenWeight,
        internal: BagrutFacts.isInternalComp(c, comps)
      })), defaultMagen);
      return `<div class="mt-3 space-y-2" data-comp-block data-level="${E(level)}" data-default-magen="${E(defaultMagen)}">${label ? `<div class="text-sm font-semibold">${E(label)}</div>` : ''}
        <div class="sd-weight-bar" data-weight-bar aria-label="${E(breakdown.ariaLabel)}">
          <div class="sd-weight-external" data-seg="exam" style="width:${breakdown.examWidth}%" title="${E(breakdown.examTitle)}">${E(breakdown.examText)}</div>
          <div class="sd-weight-magen" data-seg="magen" style="width:${breakdown.magenWidth}%" title="${E(breakdown.magenTitle)}">${E(breakdown.magenText)}</div>
          <div class="sd-weight-internal" data-seg="internal" style="width:${breakdown.internalWidth}%" title="${E(breakdown.internalTitle)}">${E(breakdown.internalText)}</div>
        </div>
        <div class="sd-weight-status">
          <div class="text-xs ${breakdown.isOk ? 'sd-weight-ok' : 'sd-weight-warning'}" data-weight-total>${E(breakdown.totalText)}</div>
          <span class="sd-saved-badge" data-saved-badge aria-live="polite">✓ נשמר</span>
        </div>
        ${comps.map((c, i) => compRow(s, level, c, i)).join('')}
        <button type="button" class="btn btn-ghost btn-sm" data-act="compAdd" ${attrs('core', s.id, level, '')}>+ שאלון</button></div>`;
    };
    /* שאלונים בקטלוג שאין להם שימוש בשום מקצוע, יחידה או מגמה: ניתנים להסרה */
    const used = new Set([
      ...r.coreSubjects.flatMap(s => (s.variableUnits ? Object.values(s.levels || {}) : [s.components || []]).flat().flatMap(c => c.codes || [])),
      ...r.internals.flatMap(i => i.codes || []), ...r.majors.flatMap(m => m.codes || [])
    ].map(String));
    const orphans = Object.keys(r.questionnaires || {}).filter(code => !used.has(code));
    const orphanHtml = orphans.length ? `<details class="border border-dashed border-slate-300 rounded-lg p-2 bg-white text-xs ui-disclosure">
      <summary class="font-medium text-slate-600 mb-1 cursor-pointer">שאלונים בקטלוג ללא שימוש (${orphans.length})</summary>
      ${orphans.map(code => `<div class="flex items-center gap-2 py-0.5"><span class="tz-col">${E(code)}</span><span class="text-slate-500 truncate">${E(r.questionnaires[code].name || '')}</span>
        <button type="button" class="btn btn-danger btn-sm mr-auto" aria-label="הסרת שאלון ${E(code)} מהקטלוג" data-act="qRemove" data-code="${E(code)}">הסרה</button></div>`).join('')}</details>` : '';
    const selected = r.coreSubjects.find(s => s.id === this.state.selectedCoreSubjectId);
    setHtml('rulesCore', (selected ? (s => `
      <div class="border border-slate-200 rounded-lg p-2 bg-white ${s.enabled === false ? 'opacity-60' : ''}">
        <div class="flex items-center gap-2">
          <label class="flex items-center gap-2 font-medium"><input type="checkbox" class="w-4 h-4" data-chg="ruleToggle" data-kind="core" data-id="${E(s.id)}" ${s.enabled === false ? '' : 'checked'}>${E(s.name)}</label>
          <span class="text-xs text-slate-400">${s.variableUnits ? 'יח"ל משתנה' : `${E(s.units)} יח"ל`}</span>
          <button type="button" class="btn btn-danger btn-sm mr-auto" data-act="ruleRemove" data-kind="core" data-id="${E(s.id)}">הסרת מקצוע</button>
        </div>
        ${s.variableUnits ? Object.keys(s.levels || {}).sort().map(l => compBlock(s, l, `${l} יח"ל`, s.levels[l])).join('') : compBlock(s, '', '', s.components || [])}
      </div>`)(selected) : '<p class="text-sm text-slate-500">אין מקצועות ליבה. אפשר להוסיף מקצוע בסרגל הצד.</p>') + orphanHtml);

    const editable = typeof this.canEdit === 'function' ? this.canEdit() : true;
    const dis = editable ? '' : ' disabled';
    const majorCompRow = (m, c, i, comps) => {
      const codes = Array.isArray(c.codes) ? c.codes : [];
      const q = r.questionnaires && codes[0] ? r.questionnaires[codes[0]] : null;
      const compName = c.name || c.label || (q ? q.name : '') || '';
      const grade = c.expectedGrade || m.expectedGrade || (q ? q.expectedGrade : 'יב');
      const isInternal = BagrutFacts.isInternalComp(c, comps);
      const isOptional = c.optional === true;
      const extraUnits = Number(c.extraUnits) || 5;
      const defaultMagen = Config.magenWeight(null, r);
      const effectiveMagen = c.magenWeight ?? defaultMagen;
      const split = magenSplitMeta(effectiveMagen, isOptional ? 100 : c.weight);
      const a = attrs('major', m.id, '', i);
      const magen = isInternal
        ? `<div class="q-magen-slot-empty" aria-hidden="true"></div>`
        : `<div class="q-magen-group" data-magen-group data-default-magen="${E(defaultMagen)}" data-comp-weight="${E(isOptional ? 100 : c.weight)}" title="${E(split.title)}">
            <label class="q-magen-label"><span>מגן</span><input type="number" min="0" max="100" step="1" class="inp q-num q-magen" dir="ltr" placeholder="${E(defaultMagen)}" value="${E(c.magenWeight ?? '')}" data-chg="compMagen" ${a}${dis}><span>%</span></label>
          </div>`;
      const weightSlot = isOptional
        ? `<span class="sd-opt-badge" data-opt-badge title="רכיב הרחבה אופציונלי – אינו נכנס למכנה ה-100% של מגמת הבסיס">+${E(extraUnits)} יח"ל מעל בסיס שלם</span>`
        : `<label class="q-weight-label"><span>משקל</span><input type="number" min="0" max="100" step="1" class="inp q-num q-weight" dir="ltr" value="${E(c.weight)}" data-chg="compWeight" ${a}${dis}><span>%</span></label>`;
      return `<div class="q-row sd-major-q-row ${c.enabled === false ? 'opacity-50' : ''} ${isOptional ? 'is-optional' : ''}" data-internal="${isInternal ? '1' : '0'}" data-optional="${isOptional ? '1' : '0'}">
        <input type="checkbox" class="w-4 h-4 shrink-0" aria-label="פעיל" data-chg="compEnabled" ${a} ${c.enabled === false ? '' : 'checked'}${dis}>
        <input type="text" class="inp q-name" aria-label="שם הרכיב" placeholder="שם הרכיב" value="${E(compName)}" data-chg="compName" ${a}${dis}>
        <input type="text" class="inp q-codes" dir="ltr" aria-label="סמלי שאלון" placeholder="סמלים" value="${E(codes.join(', '))}" data-chg="compCodes" ${a}${dis}>
        ${weightSlot}
        <select class="inp q-kind" aria-label="פנימי או חיצוני" title="סוג הרכיב: פנימי או חיצוני" data-chg="compInternal" ${a}${dis}>
          <option value="0" ${!isInternal ? 'selected' : ''}>חיצוני</option>
          <option value="1" ${isInternal ? 'selected' : ''}>פנימי</option>
        </select>
        ${magen}
        <select class="inp q-grade" aria-label="שכבת יעד" title="שכבת יעד" data-chg="compGrade" ${a}${dis}>${GRADE_OPTS.map(g => `<option value="${g}" ${grade === g ? 'selected' : ''}>${Util.gl(g)}</option>`).join('')}</select>
        <button type="button" class="btn btn-danger btn-sm shrink-0" aria-label="הסרת רכיב" data-act="compRemove" ${a}${dis}>✕</button>
        <div class="sd-major-opt-bar">
          <label class="sd-opt-toggle"><input type="checkbox" class="w-3.5 h-3.5" data-chg="compOptional" ${a} ${isOptional ? 'checked' : ''}${dis}><span>הרחבה (+יח"ל)</span></label>
          ${isOptional ? `<label class="sd-opt-units-label"><span>יח"ל נוספות</span><input type="number" min="1" max="10" step="1" class="inp sd-major-units" dir="ltr" value="${E(extraUnits)}" data-chg="compExtraUnits" ${a} aria-label="יח&quot;ל נוספות לרכיב הרחבה"${dis}></label>` : ''}
        </div>
      </div>`;
    };
    const majorCard = m => {
      const comps = Array.isArray(m.components) ? m.components : [];
      const defaultMagen = Config.magenWeight(null, r);
      const breakdown = computeWeightBreakdown(comps.map(c => ({
        enabled: c.enabled !== false,
        optional: c.optional === true,
        weight: c.weight,
        magenWeight: c.magenWeight,
        internal: BagrutFacts.isInternalComp(c, comps)
      })), defaultMagen);
      const unitsVal = Number(m.units) || 5;
      return `<div class="sd-major-card border border-slate-200 rounded-lg p-3 bg-white space-y-2 ${m.enabled === false ? 'opacity-60' : ''}" data-comp-block data-kind="major" data-id="${E(m.id)}" data-level="" data-default-magen="${E(defaultMagen)}">
        <div class="sd-major-head">
          <label class="sd-major-title"><input type="checkbox" class="w-4 h-4 shrink-0" data-chg="ruleToggle" data-kind="major" data-id="${E(m.id)}" ${m.enabled === false ? '' : 'checked'}${dis}><span>${E(m.name)}</span>${m.science ? '<span class="sd-major-science-badge">מדעית</span>' : ''}</label>
          <label class="sd-major-units-label"><span>יח"ל בסיס</span><input type="number" min="1" max="10" step="1" class="inp sd-major-units" dir="ltr" value="${E(unitsVal)}" data-chg="clauseUnits" data-kind="major" data-id="${E(m.id)}" aria-label="${E(`יח"ל בסיס: ${m.name}`)}"${dis}></label>
          <label class="sd-major-grade-label"><span>שכבת יעד</span><select class="inp q-grade" data-chg="clauseGrade" data-kind="major" data-id="${E(m.id)}" aria-label="${E(`שכבת יעד: ${m.name}`)}"${dis}>${GRADE_OPTS.map(g => `<option value="${g}" ${m.expectedGrade === g ? 'selected' : ''}>${Util.gl(g)}</option>`).join('')}</select></label>
          <button type="button" class="btn btn-danger btn-sm mr-auto" data-act="ruleRemove" data-kind="major" data-id="${E(m.id)}"${dis}>הסרה</button>
        </div>
        <div class="sd-weight-bar" data-weight-bar aria-label="${E(breakdown.ariaLabel)}">
          <div class="sd-weight-external" data-seg="exam" style="width:${breakdown.examWidth}%" title="${E(breakdown.examTitle)}">${E(breakdown.examText)}</div>
          <div class="sd-weight-magen" data-seg="magen" style="width:${breakdown.magenWidth}%" title="${E(breakdown.magenTitle)}">${E(breakdown.magenText)}</div>
          <div class="sd-weight-internal" data-seg="internal" style="width:${breakdown.internalWidth}%" title="${E(breakdown.internalTitle)}">${E(breakdown.internalText)}</div>
        </div>
        <div class="sd-weight-status">
          <div class="text-xs ${breakdown.isOk ? 'sd-weight-ok' : 'sd-weight-warning'}" data-weight-total>${E(breakdown.totalText)}</div>
          <span class="sd-saved-badge" data-saved-badge aria-live="polite">✓ נשמר</span>
        </div>
        <div class="space-y-1.5">
          ${comps.length ? comps.map((c, i) => majorCompRow(m, c, i, comps)).join('') : '<p class="text-xs text-slate-400">אין רכיבים מוגדרים במגמה זו.</p>'}
        </div>
        <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
          <button type="button" class="btn btn-ghost btn-sm" data-act="compAdd" ${attrs('major', m.id, '', '')}${dis}>+ הוסף רכיב</button>
        </div>
        <details class="ui-disclosure sd-major-meta">
          <summary class="text-xs font-medium text-slate-600 cursor-pointer">התאמת שמות קבוצות ומילות מפתח</summary>
          <div class="sd-major-meta-grid">
            <label class="flex flex-col gap-1 text-xs"><span>מילות מפתח לזיהוי קבוצה (מופרדות בפסיקים)</span><input type="text" class="inp" value="${E((m.keywords || []).join(', '))}" data-chg="clauseKeywords" data-kind="major" data-id="${E(m.id)}"${dis}></label>
            <label class="flex flex-col gap-1 text-xs"><span>שמות חלופיים למגמה (מופרדים בפסיקים)</span><input type="text" class="inp" value="${E((m.majorNames || []).join(', '))}" data-chg="clauseMajorNames" data-kind="major" data-id="${E(m.id)}"${dis}></label>
          </div>
        </details>
      </div>`;
    };
    setHtml('rulesMajor', r.majors.length ? r.majors.map(majorCard).join('') : '<p class="text-sm text-slate-500">אין מגמות מוגדרות. אפשר להוסיף מגמה חדשה למטה.</p>');

    setHtml('rulesInternal', r.internals.map(it => `
      <div class="flex flex-wrap items-center gap-2 border border-slate-200 rounded-lg p-2 bg-white text-sm ${it.enabled === false ? 'opacity-60' : ''}">
        <label class="flex items-center gap-2 font-medium min-w-[160px]"><input type="checkbox" class="w-4 h-4" data-chg="ruleToggle" data-kind="internal" data-id="${E(it.id)}" ${it.enabled === false ? '' : 'checked'}>${E(it.name)}</label>
        <label class="flex items-center gap-1 text-xs">סמלים<input type="text" class="inp w-32" value="${E(it.codes.join(', '))}" data-chg="clauseCodes" data-kind="internal" data-id="${E(it.id)}"></label>
        <label class="flex items-center gap-1 text-xs">נדרש עד שכבה
          <select class="inp" data-chg="internalGrade" data-id="${E(it.id)}">${['י', 'יא', 'יב'].map(g => `<option value="${g}" ${it.expectedGrade === g ? 'selected' : ''}>${Util.gl(g)}</option>`).join('')}</select></label>
        <button type="button" class="btn btn-danger btn-sm mr-auto" data-act="ruleRemove" data-kind="internal" data-id="${E(it.id)}">הסרה</button></div>`).join(''));

    const plan = [];
    r.coreSubjects.filter(s => s.enabled !== false).forEach(s => {
      const lists = s.variableUnits ? Object.entries(s.levels || {}) : [['', s.components || []]];
      lists.forEach(([level, comps]) => comps.forEach((c, i) => {
        if (c.enabled !== false) plan.push({ c, label: s.name + (level ? ` ${level} יח"ל` : '') + ` · ${c.weight}%`, handler: 'compGrade', attrs: attrs('core', s.id, level, i) });
      }));
    });
    ['major', 'internal'].forEach(kind => {
      const list = kind === 'major' ? r.majors : r.internals;
      list.filter(c => c.enabled !== false).forEach(c => plan.push({
        c, label: `${c.name} · ${kind === 'major' ? 'מגמה' : 'פנימי'}`, handler: 'clauseGrade', attrs: `data-kind="${kind}" data-id="${E(c.id)}"`
      }));
    });
    setHtml('rulesPlan', GRADE_OPTS.map(g => {
      const rows = plan.filter(row => Config.withRules(r, () => BagrutFacts.compOrd(row.c)) === Util.ord(g));
      return `<section class="border border-slate-200 rounded-lg p-3 bg-white">
        <h3 class="font-semibold mb-2">שכבת ${Util.gl(g)}</h3>
        ${rows.length ? rows.map(row => `<div class="flex flex-wrap items-center gap-2 py-1 text-sm">
          <span>${E(row.label)}</span><span class="tz-col text-xs text-slate-500" dir="ltr">${E((row.c.codes || []).join(', '))}</span>
          <select class="inp mr-auto" aria-label="${E(`נדרש עד שכבה: ${row.label}`)}" data-chg="${row.handler}" ${row.attrs}>${GRADE_OPTS.map(opt => `<option value="${opt}" ${opt === g ? 'selected' : ''}>${Util.gl(opt)}</option>`).join('')}</select>
        </div>`).join('') : '<p class="text-xs text-slate-400">אין רכיבים לשכבה זו</p>'}</section>`;
    }).join(''));

    const RULE_TABS = [['major', 'שער 2 – מגמות'], ['internal', Config.INTERNAL_GATE_LABEL], ['params', 'קיזוז ופרמטרים'],
      ...(SHOW_EXAM_PLAN ? [['plan', 'תוכנית היבחנות']] : [])];
    const tab = this.state.rulesTab === 'core' || RULE_TABS.some(x => x[0] === this.state.rulesTab) ? this.state.rulesTab : 'core';
    const coreButtons = r.coreSubjects.map(s => {
      const lists = s.variableUnits ? Object.values(s.levels || {}) : [s.components || []];
      const bad = lists.some(comps => Math.round(comps.filter(c => c.enabled !== false).reduce((sum, c) => sum + (Number(c.weight) || 0), 0)) !== 100);
      const status = [s.enabled === false ? 'כבוי' : '', bad ? 'משקלים לבדיקה' : ''].filter(Boolean).join(' · ');
      return `<button type="button" role="tab" data-core-select="${E(s.id)}" aria-selected="${tab === 'core' && selected === s}"><span>${E(s.name)}</span>${status ? `<span class="text-xs">${E(status)}</span>` : ''}</button>`;
    }).join('');
    setHtml('rulesTabs', `<button type="button" class="font-semibold" data-act="rulesTab" data-sub="core">שער 1 – ליבה</button>
      ${coreButtons}<button type="button" class="btn btn-ghost btn-sm mt-2" data-rule-add="core">+ הוספת מקצוע ליבה</button>
      <div class="sd-rules-divider"></div>${RULE_TABS.map(([id, label]) => `<button type="button" role="tab" data-act="rulesTab" data-sub="${id}" aria-selected="${tab === id}" aria-pressed="${tab === id}">${E(label)}</button>`).join('')}`);
    document.querySelectorAll('[data-rules-pane]').forEach(p => { p.hidden = p.dataset.rulesPane !== tab; });
    renderDraftActionBar();
  },

  ruleAdd(kind) {
    const split = v => String(v || '').split(',').map(x => x.trim()).filter(Boolean);
    const gradeOpts = ['י', 'יא', 'יב'].map(g => ({ value: g, label: Util.gl(g) }));
    const addDraftClause = clause => {
      const r = ensureDraft();
      const list = draftClauseList(r, kind);
      const c = { enabled: true, keywords: [], ...clause, id: clause.id || makeDraftUid(kind) };
      if (!c.name) return { ok: false, error: 'נדרש שם לסעיף' };
      if (kind === 'internal') c.codes = c.codes || [];
      else if (kind === 'core') { c.units = c.units || 2; c.variableUnits = !!c.variableUnits; c.components = c.components || []; if (c.variableUnits) c.levels = c.levels || { 3: [], 4: [], 5: [] }; }
      else {
        c.units = Number(c.units) || 5;
        c.codes = c.codes || [];
        if (!Array.isArray(c.components) || !c.components.length) {
          c.components = [{ id: 'main', name: c.name, codes: c.codes.slice(), weight: 100, internal: false, enabled: true, expectedGrade: c.expectedGrade || 'יב' }];
        }
        syncDraftMajorCodes(c);
      }
      list.push(c);
      if (kind === 'core') this.state.selectedCoreSubjectId = c.id;
      markDraftDirty();
      this.renderRulesDrawer();
      return { ok: true };
    };
    if (kind === 'core') {
      this.formModal('הוספת מקצוע ליבה', [
        { key: 'name', label: 'שם המקצוע' }, { key: 'units', label: 'יח"ל', type: 'number', value: 2 },
        { key: 'keywords', label: 'מילות מפתח לזיהוי קבוצה (מופרדות בפסיקים)' },
        { key: 'code', label: 'סמל שאלון ראשון (אופציונלי)' }, { key: 'weight', label: 'משקל השאלון (%)', type: 'number', value: 100 },
        { key: 'grade', label: 'נדרש עד שכבה', type: 'select', value: 'יב', options: gradeOpts }
      ], v => addDraftClause({
        name: v.name.trim(), units: Number(v.units) || 2, keywords: split(v.keywords).length ? split(v.keywords) : [v.name.trim()],
        components: v.code.trim() ? [{ codes: split(v.code), weight: Number(v.weight), expectedGrade: v.grade, enabled: true }] : []
      }));
    } else if (kind === 'major') {
      this.formModal('הוספת מגמה', [
        { key: 'name', label: 'שם המגמה' },
        { key: 'units', label: 'יח"ל בסיס (1–10)', type: 'number', value: 5 },
        { key: 'keywords', label: 'מילות מפתח לזיהוי קבוצה (מופרדות בפסיקים)' },
        { key: 'codes', label: 'סמלי שאלון (מופרדים בפסיקים)' },
        { key: 'grade', label: 'נדרש עד שכבה', type: 'select', value: 'יב', options: gradeOpts }
      ], v => addDraftClause({ name: v.name.trim(), units: Number(v.units) || 5, keywords: split(v.keywords).length ? split(v.keywords) : [v.name.trim()], codes: split(v.codes), expectedGrade: v.grade }));
    } else {
      this.formModal('הוספת יחידה פנימית', [
        { key: 'name', label: 'שם היחידה' }, { key: 'codes', label: 'סמלי שאלון (מופרדים בפסיקים)' },
        { key: 'grade', label: 'נדרש עד שכבה', type: 'select', value: 'יב', options: gradeOpts }
      ], v => addDraftClause({ name: v.name.trim(), codes: split(v.codes), expectedGrade: v.grade }));
    }
  },

  /** עדכון רכיב שאלון (קודים / משקל / פנימי / הרחבה / פעיל) בזיכרון בלבד על draftRules */
  patchComp(el, patch) {
    mutateDraftComp(el, patch);
  },

  renderSettingsNav(opts) {
    const admin = this.cloudService().isAdmin();
    const overridesTab = document.querySelector('#settingsTabs [data-view="overrides"]');
    if (overridesTab) overridesTab.hidden = !SHOW_HOMEROOM_ORG_TAB;
    const adminTab = document.querySelector('#settingsTabs [data-view="system"]');
    if (adminTab) adminTab.hidden = !admin;
    const allowedViews = [
      ...(SHOW_HOMEROOM_ORG_TAB ? ['overrides'] : []),
      'rules',
      ...(admin ? ['system'] : [])
    ];
    const view = allowedViews.includes(this.state.settingsView) ? this.state.settingsView : allowedViews[0];
    this.state.settingsView = view;
    document.querySelectorAll('[data-settings-pane]').forEach(p => { p.hidden = p.dataset.settingsPane !== view; });
    document.querySelectorAll('#settingsTabs [data-view]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.view === view)));
    const badge = (id, n, title) => { const el = $(id); if (el) { el.classList.toggle('hidden', !n); el.textContent = n; el.title = title; } };
    badge('setBadgeOverrides', 0, '');
    badge('ovLogBadge', 0, '');
    const unmapped = this.unrecognizedCodes().length;
    badge('setBadgeRules', unmapped, `${unmapped} שאלונים שטרם שויכו`);
    if (!opts || !opts.skipDataStatus) RulesView.renderDataStatus.call(this);
  },

  renderDataStatus(records) {
    if (!$('setBadgeData') && !$('staleSourcesPill')) return;
    const stale = Config.DATASET_KEYS.map(key => ({ key, info: Config.getFreshnessInfo(key) }))
      .filter(source => ['aging', 'stale'].includes(source.info.status));
    const quality = records || qualityRecords();
    this._qualityCount = quality.length;
    const badge = $('setBadgeData'), stalePill = $('staleSourcesPill');
    const total = stale.length + (quality.length ? 1 : 0);
    if (badge) {
      badge.classList.toggle('hidden', !total);
      badge.textContent = total;
      const sources = stale.map(({ key, info }) => `${info.fileName || key}: ${info.ageDays} ימים`).join(' · ');
      badge.title = `${stale.length} מקורות דורשים עדכון${sources ? ` (${sources})` : ''} · ${quality.length} רשומות איכות לבדיקה`;
    }
    if (stalePill) {
      stalePill.classList.toggle('hidden', !stale.length);
      stalePill.textContent = `${stale.length} מקורות דורשים עדכון`;
    }
    RulesView.renderDiagnosticsHeader.call(this);
  },

  renderQualityCard() {
    const host = $('qualityDetails');
    if (!host) return;
    const records = qualityRecords();
    this._qualityCount = records.length;
    RulesView.renderDataStatus.call(this, records);
    const groups = new Map();
    records.forEach(record => {
      if (!groups.has(record.key)) groups.set(record.key, []);
      if (!groups.get(record.key).some(row => row.signal.tz === record.signal.tz)) groups.get(record.key).push(record);
    });
    this._qualityGroups = [...groups.values()].map(rows => [rows[0].name, rows])
      .sort((a, b) => b[1].length - a[1].length || natural(a[0], b[0]));
    const visible = this.state.qualityExpanded ? this._qualityGroups : this._qualityGroups.slice(0, 5);
    host.innerHTML = `<div class="flex flex-wrap items-baseline justify-between gap-2">
        <h4 class="font-semibold text-sm text-[#355747]">איכות הקליטה · ${records.length} רשומות לבדיקה</h4>
        <span class="text-xs text-slate-500">שאלונים לא ממופים מקובצים לפי סמל; חניך עשוי להופיע ביותר מקבוצה אחת.</span>
      </div>
      ${visible.length ? `<div class="space-y-1.5">${visible.map(([name, rows], i) => `<div class="sd-quality-row flex flex-wrap items-center justify-between gap-2 text-sm"><span><strong>${E(name)}</strong> (${traineeCount(rows.length)})</span><button type="button" class="btn btn-ghost btn-sm" data-quality-open="${i}">פתח</button></div>`).join('')}</div>`
        : '<p class="text-sm text-slate-500">לא נמצאו שאלונים לא ממופים.</p>'}
      ${!this.state.qualityExpanded && this._qualityGroups.length > 5 ? `<button type="button" class="btn btn-ghost btn-sm" data-quality-more>עוד ${this._qualityGroups.length - 5} קבוצות</button>` : ''}`;
  },

  renderDiagnosticsHeader() {
    const accordion = $('diagnosticsAccordion'), body = $('diagnosticsBody'), toggle = $('diagnosticsToggle'), badges = $('diagnosticsBadges');
    if (!accordion && !body && !toggle && !badges) return;
    const open = !!this.state.diagnosticsOpen;
    const qCount = Number(this._qualityCount) || 0;
    const quarantineCount = Number(this._quarantineCount) || 0;
    const consistencyIssues = Number(this._consistencyIssues) || 0;
    const importWarnings = Object.values(this._importWarnings || {}).reduce((count, entry) => count + entry.warnings.length, 0);
    const hasFault = quarantineCount > 0 || consistencyIssues > 0;
    if (badges) {
      const pills = [];
      if (qCount > 0) pills.push(`<span class="sd-diag-pill is-note">${qCount} ממצאי קליטה</span>`);
      if (quarantineCount > 0) pills.push(`<span class="sd-diag-pill is-warn">הסגר: ${quarantineCount}</span>`);
      if (importWarnings > 0) pills.push(`<span class="sd-diag-pill is-warn">הערות קליטה: ${importWarnings}</span>`);
      pills.push(consistencyIssues > 0
        ? `<span class="sd-diag-pill is-bad">סתירת עקביות (${consistencyIssues})</span>`
        : '<span class="sd-diag-pill is-ok">עקביות תקינה</span>');
      badges.innerHTML = pills.join('');
    }
    if (body) body.hidden = !open;
    if (toggle) {
      toggle.setAttribute('aria-expanded', String(open));
      toggle.textContent = open ? 'הסתר פירוט ▴' : 'הצג פירוט ▾';
    }
    if (accordion) {
      accordion.classList.toggle('is-open', open);
      accordion.classList.toggle('has-fault', hasFault);
    }
  },

  toggleDiagnostics() {
    this.state.diagnosticsOpen = !this.state.diagnosticsOpen;
    RulesView.renderDiagnosticsHeader.call(this);
  },

  renderSettingsPanel() {
    this.renderFreshnessBar('roster');
    const roster = Config.getRoster();
    const activeGhosts = Config.activeGhostClasses();
    let html;
    if (!roster.length) {
      html = '<div class="text-slate-500">טרם נטענה מצבת. יש לטעון קובץ אקסל במסך יבוא נתונים.</div>';
    } else {
      const classes = Config.allHomeroomClasses();
      const rep = this.rosterReport;
      html = `<div class="font-medium mb-1">${roster.length} חניכים פעילים · ${classes.length} כיתות אם</div>
        ${rep ? `<div class="text-xs text-slate-500">נקלטו ${rep.sheets.length} גיליונות${rep.skipped ? ` · ${rep.skipped} שורות דולגו` : ''}${rep.duplicates ? ` · ${rep.duplicates} כפילויות אוחדו` : ''}${rep.ignored ? ` · ${rep.ignored} חניכי ז'-ט' לא נקלטו` : ''}</div>
          ${rep.reconciliation ? `<div class="text-xs text-slate-500">${E(rep.reconciliation)}</div>` : ''}
          ${rep.warnings.map(w => `<div class="text-xs text-amber-700 mt-1">${E(w)}</div>`).join('')}` : ''}`;
    }
    setHtml('rosterSummary', html);
    const deleteRoster = $('deleteRosterBtn');
    if (deleteRoster) deleteRoster.disabled = !Config.getRosterEntry();

    setText('configSummary', `${Object.keys(Config.data.traineeExceptions).length} רשומות חריג/מסלול שמורות`);
    RulesView.renderHomeroomWorkspace.call(this);
    this.renderRosterOverrides();
    this.renderDataTools();
    this.renderCloudCard();
    this.renderCalibration();
    this.renderRulesDrawer();
    this.renderSettingsNav({ skipDataStatus: true });
    this.renderQualityCard();
    if (this.state.settingsView === 'system') {
      RulesView.renderQuarantineReports.call(this);
    } else {
      if (deferredDiagTimer) { clearTimeout(deferredDiagTimer); deferredDiagTimer = null; }
      if (typeof setTimeout === 'function') {
        deferredDiagTimer = setTimeout(() => {
          deferredDiagTimer = null;
          if (this.state.tab === 'settings') RulesView.renderQuarantineReports.call(this);
        }, 0);
      }
    }
  },

  renderOutsideRosterNotice() {
    const host = $('outsideRosterNotice'), quarantine = window.ImportQuarantine;
    if (!host) return;
    const unmatched = GroupAnalyzer.unmatchedIds();
    const byId = new Map(unmatched.map(row => [row.tz, row]));
    const latest = quarantine && quarantine.latestImport();
    const items = quarantine ? quarantine.list() : [];
    const current = new Map();
    if (latest) items.forEach(item => {
      if (item.batchId === latest.batchId && item.reason === quarantine.REASONS.outside && byId.has(item.key) && !current.has(item.key))
        current.set(item.key, item.studentName || byId.get(item.key).name || item.key);
    });
    host.hidden = !unmatched.length;
    if (host.hidden) { host.innerHTML = ''; return; }
    const names = [...current.values()];
    const message = names.length
      ? `${names.length} חניכים מ-"${latest.fileName}" אינם במצבת ולא יוצגו בלוח: ${names.slice(0, 4).join(', ')}${names.length > 4 ? ` +${names.length - 4} נוספים` : ''}`
      : `${unmatched.length} חניכים מקבצי הקבוצות/ציונים אינם במצבת ולא יוצגו בחישובים`;
    host.innerHTML = `<span>${E(message)}</span>${items.length ? '<div class="sd-outside-actions"><button type="button" class="sd-outside-link" data-act="openQuarantine">לפירוט ההסגר</button></div>' : ''}`;
  },

  renderQuarantineReports() {
    let host = $('quarantineReports');
    if (!host) {
      const pane = document.querySelector('[data-settings-pane="system"]');
      if (!pane) return;
      host = document.createElement('section');
      host.id = 'quarantineReports';
      host.className = 'card p-4 space-y-3 xl:col-span-2';
      pane.appendChild(host);
    }
    const quarantine = window.ImportQuarantine;
    if (!quarantine) {
      host.innerHTML = '<div class="text-slate-600">דוח הסגר הקליטה אינו זמין.</div>';
      return;
    }
    const items = quarantine.list(), summary = quarantine.summarize(items);
    const audit = quarantine.auditConsistency(this);
    this._quarantineCount = items.length;
    this._consistencyIssues = audit.ok ? 0 : audit.issues.length;
    const faultKey = (items.length > 0 || !audit.ok) ? `${items.length}:${audit.ok ? 0 : audit.issues.length}` : '';
    if (faultKey) {
      if (this._diagnosticsFaultKey !== faultKey) {
        this._diagnosticsFaultKey = faultKey;
        this.state.diagnosticsOpen = true;
      }
    } else {
      this._diagnosticsFaultKey = '';
    }
    RulesView.renderOutsideRosterNotice.call(this);
    const fileKey = item => JSON.stringify([item.fileType, item.fileName]);
    const files = new Map();
    items.forEach(item => { const key = fileKey(item); if (!files.has(key)) files.set(key, { name: item.fileName || item.fileType, count: 0 }); files.get(key).count++; });
    const latest = quarantine.latestImport();
    const latestKey = latest && fileKey(latest);
    const selectedFile = files.has(this.state.quarantineFile) ? this.state.quarantineFile : '';
    const selectedReason = summary.reasons.some(([reason]) => reason === this.state.quarantineReason) ? this.state.quarantineReason : '';
    this.state.quarantineFile = selectedFile;
    this.state.quarantineReason = selectedReason;
    const outside = items.filter(item => item.reason === quarantine.REASONS.outside);
    const people = new Set(outside.map(item => item.key));
    const breakdown = values => values.map(([label, count]) => label === quarantine.REASONS.outside
      ? `${E(label)}: ${people.size} חניכים (${count} שורות)` : `${E(label)}: ${count}`).join(' · ');
    const grouped = [], outsideGroups = new Map();
    items.filter(item => (!selectedFile || fileKey(item) === selectedFile) && (!selectedReason || item.reason === selectedReason)).forEach(item => {
      if (item.reason !== quarantine.REASONS.outside || !item.key) { grouped.push({ item, details: [] }); return; }
      const key = JSON.stringify([fileKey(item), item.key]);
      let group = outsideGroups.get(key);
      if (!group) { group = { item, details: [], name: item.studentName }; outsideGroups.set(key, group); grouped.push(group); }
      if (!group.name && item.studentName) group.name = item.studentName;
      if (item.detail && !group.details.includes(item.detail)) group.details.push(item.detail);
    });
    const rows = grouped.slice(-100).reverse().map(({ item, details, name }) => {
      const isOutside = item.reason === quarantine.REASONS.outside;
      const identity = isOutside
        ? name ? `<strong>${E(name)}</strong><small class="sd-quarantine-id" dir="ltr">${E(item.key)}</small>`
          : `ללא שם בקובץ · <small class="sd-quarantine-id is-inline" dir="ltr">${E(item.key)}</small>`
        : E(item.key || '—');
      const detail = isOutside && details.length
        ? `${details.length} קבוצות/מקצועות: ${details.slice(0, 3).join(', ')}${details.length > 3 ? ` +${details.length - 3}` : ''}`
        : item.detail || item.label || '—';
      return `<tr><td>${E(item.fileName || item.fileType)}</td><td>${E(item.gradeScope ? Util.gl(item.gradeScope) : 'לא ידועה')}</td>
        <td>${E(item.reason)}</td><td>${identity}</td><td title="${E(details.length ? details.join(', ') : detail)}">${E(detail)}</td></tr>`;
    }).join('');
    const details = value => typeof value === 'string' ? value : JSON.stringify(value);
    const quarantineBlock = summary.total
      ? `<div class="space-y-2">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h4 class="font-semibold text-sm text-[#355747]">דוח הסגר קליטה</h4>
            <button type="button" class="btn btn-ghost btn-sm" data-act="quarantineClear">נקה דוח הסגר</button>
          </div>
          <p class="text-xs text-slate-500">הממצאים הם תמונת מצב בזמן הקליטה בלבד, נשמרים בזיכרון ונמחקים ברענון הדף. הם אינם משנים את הנתונים שנקלטו.</p>
          <div class="text-sm">${summary.total} פריטים · ${breakdown(summary.reasons)}</div>
          <div class="text-xs text-slate-600">לפי שכבה: ${breakdown(summary.gradeScopes)}</div>
          <div class="sd-quarantine-filters" role="group" aria-label="סינון לפי קובץ">
            <button type="button" class="hr-pill" data-act="quarantineFilter" data-filter-kind="file" data-value="" aria-pressed="${String(!selectedFile)}">כל הקבצים (${items.length})</button>
            ${[...files].map(([key, file]) => `<button type="button" class="hr-pill" data-act="quarantineFilter" data-filter-kind="file" data-value="${E(key)}" aria-pressed="${String(selectedFile === key)}">${E(file.name)} (${file.count})${key === latestKey ? ' <span class="sd-latest-file">נטען אחרון</span>' : ''}</button>`).join('')}
          </div>
          <div class="sd-quarantine-filters" role="group" aria-label="סינון לפי סיבה">
            <button type="button" class="hr-pill" data-act="quarantineFilter" data-filter-kind="reason" data-value="" aria-pressed="${String(!selectedReason)}">הכול</button>
            ${summary.reasons.map(([reason]) => `<button type="button" class="hr-pill" data-act="quarantineFilter" data-filter-kind="reason" data-value="${E(reason)}" aria-pressed="${String(selectedReason === reason)}">${E(reason)}</button>`).join('')}
          </div>
          <div class="tbl-wrap"><table class="grid w-full text-sm"><thead><tr><th>קובץ</th><th>שכבה</th><th>סיבה</th><th>חניך / מזהה</th><th>פירוט</th></tr></thead><tbody>${rows || '<tr><td colspan="5">אין פריטים בסינון הנבחר.</td></tr>'}</tbody></table></div>
          ${grouped.length > 100 ? '<p class="text-xs text-slate-500">מוצגים 100 הפריטים האחרונים.</p>' : ''}
          <p class="text-xs text-slate-500">כאשר המפענח מחזיר רק מספר שורות שדולגו, פרטי השורות מוצגים כלא זמינים.</p>
        </div>`
      : `<div class="sd-diag-compact-row">
          <div class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm">
            <h4 class="font-semibold text-[#355747]">דוח הסגר קליטה</h4>
            <span class="text-xs text-slate-500">אין פריטים בהסגר.</span>
          </div>
          <button type="button" class="btn btn-ghost btn-sm" data-act="quarantineClear" disabled>נקה דוח הסגר</button>
        </div>`;
    const consistencyBlock = audit.ok
      ? `<div class="sd-diag-compact-row">
          <div class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm">
            <h4 class="font-semibold text-[#355747]">דוח עקביות מערכת</h4>
            <span class="text-xs text-emerald-700">לא נמצאו סתירות במדדים שנבדקו (${audit.summary.total} חניכים באוכלוסיית הייחוס).</span>
          </div>
          <button type="button" class="btn btn-ghost btn-sm" data-act="quarantineAudit">בדוק שוב</button>
        </div>`
      : `<div class="space-y-1.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h4 class="font-semibold text-sm text-[#355747]">דוח עקביות מערכת</h4>
            <button type="button" class="btn btn-ghost btn-sm" data-act="quarantineAudit">בדוק שוב</button>
          </div>
          <p class="text-sm text-amber-800">נמצאו ${audit.issues.length} בעיות או בדיקות שלא הושלמו:</p>
          <ul class="text-sm text-amber-800">${audit.issues.map(issue => `<li>${E(issue.message)} ${E(details(issue.details))}</li>`).join('')}</ul>
        </div>`;
    const warnings = Object.values(this._importWarnings || {}).flatMap(entry => entry.warnings.map(w => `<li>${E(entry.fileName)}: ${E(w)}</li>`));
    host.innerHTML = `${warnings.length ? `<div class="text-xs text-amber-700"><strong>הערות קליטה</strong><ul>${warnings.join('')}</ul></div>` : ''}${quarantineBlock}<div class="sd-diag-subblock">${consistencyBlock}</div>`;
    RulesView.renderDiagnosticsHeader.call(this);
  },

  quarantineClear() {
    if (!window.ImportQuarantine || !this.confirmAction('לנקות את דוח הסגר הקליטה שבזיכרון? הנתונים שנקלטו לא יימחקו.')) return;
    window.ImportQuarantine.clear();
    RulesView.renderQuarantineReports.call(this);
  },

  quarantineAudit() { RulesView.renderQuarantineReports.call(this); },
  quarantineFilter(el) {
    this.state[el.dataset.filterKind === 'file' ? 'quarantineFile' : 'quarantineReason'] = el.dataset.value;
    RulesView.renderQuarantineReports.call(this);
  },
  openQuarantine() {
    if (!this.cloudService().isAdmin()) {
      this.toast('אבחון נתונים זמין למנהלי מערכת בלבד', 'warn');
      return;
    }
    this.state.diagnosticsOpen = true;
    this.state.quarantineFile = '';
    this.state.quarantineReason = '';
    RulesView.renderQuarantineReports.call(this);
    const host = $('quarantineReports');
    if (host && host.scrollIntoView) host.scrollIntoView({ block: 'start' });
  },

  /* ---------- דריסת שיוך שכבה וכיתת אם ---------- */
  rawLabel(r) { return r.added ? '— (לא במצבת)' : `${r.rawHomeroom}${r.rawClassName ? ` • ${r.rawClassName}` : ''}`; },
  effLabel(r) { return `${r.homeroom}${r.className ? ` • ${r.className}` : ''}`; },

  /** כל החניכים שאפשר לדרוס: המצבת (כולל מוסתרים) + ת.ז מקובצי המשוב שאינן במצבת */
  ovCandidates() {
    const out = Config.getRosterAll().map(r => ({ tz: r.tz, name: `${r.firstName} ${r.lastName}`.trim() || r.tz, rec: r }));
    const known = new Set(out.map(c => c.tz));
    GroupAnalyzer.unmatchedIds().forEach(u => {
      if (!known.has(u.tz)) { out.push({ tz: u.tz, name: u.name || u.tz, rec: null }); known.add(u.tz); }
    });
    Object.values(Config.getRosterOverrides()).forEach(o => {
      if (!known.has(o.tz)) out.push({ tz: o.tz, name: o.name || o.tz, rec: null });
    });
    return out;
  },

  ovSearchResults() {
    const input = $('overrideTraineeSearch'), results = $('ovResults');
    const q = this.ovTz ? '' : Util.norm(input.value).toLocaleLowerCase();
    const matches = (this._ovCands || []).filter(c => Util.norm(c.name).toLocaleLowerCase().includes(q) || c.tz.toLocaleLowerCase().includes(q));
    results.innerHTML = matches.map(c => `<button type="button" class="block w-full text-right px-3 py-2 border-b border-slate-100 hover:bg-indigo-50 focus:bg-indigo-50" data-act="ovPick" data-tz="${E(c.tz)}">
      <span class="font-bold">${E(c.name)}</span> <span class="font-mono text-xs">${E(c.tz)}</span>
      <span class="block text-xs text-slate-700">כיתה נוכחית במצבת: ${E(c.rec ? this.effLabel(c.rec) : 'לא במצבת')}${c.rec && c.rec.hidden ? ' · מוסתר' : ''}</span></button>`).join('') ||
      '<div class="p-3 text-sm text-slate-700">לא נמצא חניך מתאים</div>';
    results.classList.remove('hidden');
    input.setAttribute('aria-expanded', 'true');
  },

  ovCloseResults() {
    $('ovResults').classList.add('hidden');
    $('overrideTraineeSearch').setAttribute('aria-expanded', 'false');
  },

  ovSetHomeroom(value) {
    const select = $('ovHomeroom'), other = $('ovOtherHomeroom');
    const known = [...select.options].some(o => o.value === value && value !== 'other');
    select.value = known ? value : 'other';
    other.value = known ? '' : value;
    other.classList.toggle('hidden', select.value !== 'other');
  },

  ovSyncGrade(value) {
    const grade = Util.parseClass('', value).gradeKey;
    if (Util.GRADE_KEYS.includes(grade)) setVal('ovGrade', grade);
  },

  ovSyncDefaultTrack(home) {
    const c = (this._ovCands || []).find(x => x.tz === this.ovTz);
    const o = Config.getRosterOverrides()[this.ovTz];
    if (!c || !c.rec || this.ovTrackEdited || (o && o.track)) return;
    const base = c.rec.rawTrack || c.rec.track;
    setVal('ovTrack', Config.defaultTrack(base, home || c.rec.rawHomeroom || c.rec.homeroom));
  },

  renderRosterOverrides() {
    RulesView.renderHomeroomModeBar.call(this);
    if (!$('ovTable')) return;
    this._ovCands = this.ovCandidates();
    const classes = Config.allHomeroomClasses();
    setHtml('ovHomeroom', '<option value="">ללא שינוי</option>' + Util.GRADE_KEYS.map(g => {
      const rooms = classes.filter(c => Util.parseClass('', c).gradeKey === g);
      return rooms.length ? `<optgroup label="שכבה ${E(Util.gl(g))}">${rooms.map(c => `<option value="${E(c)}">${E(Config.classFullLabel(c))}</option>`).join('')}</optgroup>` : '';
    }).join('') + '<option value="other">אחר (הקלד כיתה חדשה)...</option>');
    const track = $('ovTrack');
    if (track && track.options.length < 2) track.innerHTML += Config.TRACKS.map(t => `<option value="${E(t)}">${E(t)}</option>`).join('');
    const exceptions = Object.keys(Config.data.traineeExceptions).length;
    setText('ovExceptionsHint', `כאן מנוהלים שינויים ידניים בשיוך, בכיתה, במסלול ובהסתרת חניכים. חריגי בגרות אישיים נערכים בכרטיס החניך${exceptions ? ` (${exceptions} רשומות חריג)` : ''}.`);
    setVal('ovTableSearch', this.state.ovSearch || '');
    setVal('ovTableFilter', this.state.ovFilter || 'all');
    RulesView.setOvPanelOpen.call(this, this.state.ovDrawerOpen !== false);
    RulesView.renderOverridesTable.call(this);
    this.ovSelect(this.ovTz);
  },

  setOvPanelOpen(open) {
    this.state.ovDrawerOpen = open;
    const panel = $('ovSidePanel'), card = $('ovTableCard');
    if (panel) panel.hidden = !open;
    if (card) {
      card.classList.toggle('xl:col-span-8', open);
      card.classList.toggle('xl:col-span-12', !open);
    }
  },

  renderOverridesTable() {
    if (!$('ovTable')) return;
    const byTz = new Map(Config.getRosterAll().map(r => [r.tz, r]));
    const entry = Config.getRosterEntry();
    const rawIds = new Set((entry ? entry.data : []).filter(r => !Util.isJunior(r.grade)).map(r => r.tz));
    const ovs = Object.values(Config.getRosterOverrides()).sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
    setText('ovCount', `(${ovs.length})`);
    setText('ovClearAll', `🧹 בטל את כל השינויים הידניים (${ovs.length})`);
    const clear = $('ovClearAll');
    if (clear) clear.disabled = !ovs.length;
    const q = Util.norm(this.state.ovSearch || '').toLocaleLowerCase();
    const filter = this.state.ovFilter || 'all';
    const matches = ovs.filter(o => {
      const r = byTz.get(o.tz);
      const name = r ? `${r.firstName} ${r.lastName}`.trim() : (o.name || o.tz);
      const searchable = [name, o.tz, o.note].some(value => Util.norm(value).toLocaleLowerCase().includes(q));
      const category = filter === 'all' || (filter === 'placement' && (o.grade || o.homeroom)) ||
        (filter === 'track' && o.track) || (filter === 'hidden' && o.hidden) ||
        (filter === 'added' && !rawIds.has(o.tz));
      return searchable && category;
    });
    const limited = !q && filter === 'all' && ovs.length > 15;
    const shown = limited && !this.state.ovShowAll ? matches.slice(0, 15) : matches;
    const rows = shown.map(o => {
      const r = byTz.get(o.tz);
      const name = (r ? `${r.firstName} ${r.lastName}`.trim() : o.name) || o.tz;
      const original = r ? this.rawLabel(r) : '— (לא במצבת)';
      const changed = o.homeroom ? (r ? this.effLabel(r) : o.homeroom) : o.grade ? `שכבה ${Util.gl(o.grade)}` : '';
      const placement = `${E(original)}${changed ? ` ← ${E(changed)}` : o.hidden ? '' : ' ← ללא שינוי'}${o.hidden ? ' ← מוסתר' : ''}`;
      const track = r ? Config.trackFor(o.tz, r.rawTrack || r.track, r.homeroom) : o.track || '—';
      const tone = o.hidden ? 'is-hidden' : track !== 'רגילה' && track !== '—' ? 'is-adjusted' : '';
      const status = o.hidden ? 'עזב / מוסתר' : track;
      return `<tr><td class="text-right"><button type="button" class="sd-ov-edit" data-ov-edit="${E(o.tz)}"><strong>${E(name)}</strong><span class="block font-mono text-xs" dir="ltr">${E(o.tz)}</span></button></td>
        <td class="text-right">${placement}</td><td class="text-right"><span class="sd-ov-badge ${tone}">${E(status)}</span></td>
        <td class="text-right">${E(o.note || '—')}</td><td class="text-right"><button type="button" class="btn btn-ghost btn-sm" data-act="ovRemove" data-tz="${E(o.tz)}">בטל שינוי ידני</button></td></tr>`;
    }).join('');
    setHtml('ovTable', `<table class="grid w-full"><thead><tr><th class="text-right">חניך</th><th class="text-right">שיוך מקורי ← שיוך חדש</th><th class="text-right">מסלול</th><th class="text-right">הערה</th><th class="text-right">פעולה</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="5" class="text-center text-slate-400 py-6">אין שינויים ידניים להצגה</td></tr>'}</tbody></table>`);
    setHtml('ovTableFooter', `<span>מציג ${shown.length} מתוך ${ovs.length}${q || filter !== 'all' ? ` · ${matches.length} תוצאות תואמות` : ''}</span>
      ${limited ? `<button type="button" class="btn btn-ghost btn-sm" data-ov-show-all>${this.state.ovShowAll ? 'צמצום' : 'הצגת כולן'}</button>` : ''}
      <span>ביטול כל השינויים הידניים נמצא רק בתפריט ⋯ ומבקש אישור</span>`);
  },

  /** בחירת חניך בטופס: מציג את השיוך המקורי ומטעין דריסה קיימת */
  ovSelect(tz) {
    const search = $('overrideTraineeSearch');
    if (!search) return;
    const c = (this._ovCands || []).find(x => x.tz === tz);
    this.ovTz = c ? tz : '';
    const o = c && Config.getRosterOverrides()[tz];
    setText('ovFormTitle', !c ? 'שינוי ידני חדש' : o ? 'עריכת שינוי ידני' : 'שינוי ידני לחניך נבחר');
    const info = $('ovInfo'), nameWrap = $('ovNameWrap');
    ['rounded-lg', 'border', 'border-indigo-300', 'bg-indigo-50', 'text-indigo-900', 'px-3', 'py-2', 'font-semibold'].forEach(cls => info.classList.toggle(cls, !!c));
    if (nameWrap) nameWrap.classList.add('hidden');
    if (!c) {
      info.textContent = 'בחרו חניך כדי לראות את השיוך המקורי בקובץ.';
      ['ovGrade', 'ovHomeroom', 'ovOtherHomeroom', 'ovTrack', 'ovNote', 'ovName'].forEach(id => setVal(id, ''));
      $('ovOtherHomeroom').classList.add('hidden');
      setChecked('ovHidden', false);
      return;
    }
    this.ovTrackEdited = false;
    search.value = `${c.name} • ${c.tz}`;
    if (c && c.rec && !c.rec.added) {
      info.textContent = `נבחר: ${c.name} (מקור בקובץ: ${this.rawLabel(c.rec)})${o && o.hidden ? ' · מוסתר כרגע' : ''}`;
    } else {
      info.textContent = `נבחר: ${c.name} (מקור בקובץ: לא במצבת) – יש להזין שכבה וכיתת אם כדי להוסיף אותו.`;
      if (nameWrap) nameWrap.classList.remove('hidden');
      setVal('ovName', (o && o.name) || (c && c.name) || '');
    }
    setVal('ovGrade', c.rec ? c.rec.grade : (o && o.grade) || '');
    this.ovSetHomeroom(c.rec ? c.rec.homeroom : (o && o.homeroom) || '');
    setVal('ovTrack', c.rec ? ((o && o.track) || Config.defaultTrack(c.rec.rawTrack || c.rec.track, c.rec.homeroom)) : (o && o.track) || '');
    setChecked('ovHidden', o && o.hidden);
    setVal('ovNote', (o && o.note) || '');
  },

  /** חלון שיוך מהיר: חניכי כיתת אם אחת, עם שינוי כיתה / מסלול מיידי */
  openClassRoster(classKey) {
    const members = Config.getRoster().filter(r => r.homeroom === classKey)
      .sort((a, b) => `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`, 'he'));
    const prev = document.querySelector('#modal-root [data-act="modalBackdrop"]');
    const scroll = prev ? prev.scrollTop : 0;
    if (!members.length) return this.closeModal();
    const classes = Config.allHomeroomClasses();
    const homeOptions = current => Util.GRADE_KEYS.map(g => {
      const rooms = classes.filter(c => Util.parseClass('', c).gradeKey === g);
      return rooms.length ? `<optgroup label="שכבה ${E(Util.gl(g))}">${rooms.map(c => `<option value="${E(c)}" ${c === current ? 'selected' : ''}>${E(Config.classFullLabel(c))}</option>`).join('')}</optgroup>` : '';
    }).join('') + '<option value="other">אחר (הקלד כיתה חדשה)...</option>';
    const rows = members.map(r => {
      const name = `${r.firstName} ${r.lastName}`.trim() || r.tz;
      const track = Config.trackFor(r.tz, r.track, r.homeroom);
      return `<tr><td class="tz-col">${E(r.tz)}</td><td class="font-medium">${E(name)}${this.overrideBadge(r.tz)}</td>
        <td><select class="flat-sel" data-chg="classTrack" data-tz="${E(r.tz)}" data-class="${E(classKey)}" aria-label="${E(`מסלול של ${name}`)}">${Config.TRACKS.map(t => `<option value="${E(t)}" ${t === track ? 'selected' : ''}>${E(t)}</option>`).join('')}</select></td>
        <td><select class="flat-sel" data-chg="classMove" data-tz="${E(r.tz)}" data-class="${E(classKey)}" aria-label="${E(`כיתת אם של ${name}`)}">${homeOptions(r.homeroom)}</select></td></tr>`;
    }).join('');
    this.openModal(`
      <div class="flex items-center justify-between gap-2 mb-1"><h3 class="text-lg font-semibold">כיתה <bdi dir="rtl">${E(Config.classFullLabel(classKey))}</bdi> · ${members.length} חניכים</h3>
        <button type="button" class="btn btn-sm bg-slate-100 text-slate-800 hover:bg-indigo-100" data-act="closeModal">סגירה</button></div>
      <p class="text-xs text-slate-500 mb-3">שינוי כיתה או מסלול נשמר מיד כשינוי ידני (קובץ המצבת אינו משתנה) וניתן לביטול בטבלת השינויים הידניים.</p>
      <div class="max-h-[60vh] overflow-auto rounded-lg"><table class="grid flat-tbl w-full"><thead><tr><th class="tz-col">ת.ז</th><th>שם חניך</th><th>מסלול</th><th>כיתת אם</th></tr></thead><tbody>${rows}</tbody></table></div>`, true);
    const dialog = document.querySelector('#modal-root [role="dialog"]');
    if (dialog) dialog.classList.add('flat-modal');
    const backdrop = document.querySelector('#modal-root [data-act="modalBackdrop"]');
    if (backdrop) backdrop.scrollTop = scroll;
  },

  /** שמירת שינוי שיוך מהחלון המהיר ורענון הרשימה (חניך שעבר כיתה נעלם מהרשימה) */
  classRosterApply(tz, classKey, patch, message) {
    const res = Config.setRosterOverride(tz, patch);
    if (res.ok === false) this.toast(res.error || 'שמירת השינוי נכשלה', 'error');
    else { this.toast(message, 'ok'); this.afterDataChange(); }
    this.openClassRoster(classKey);
  },

  afterClassSettingChange() {
    Store.refresh();
    this.syncFilters();
    this.invalidateAll();
  },

  /* ==================================================================
     ארגון כיתות אם – מרחב אורגני לשכבות, כיתות רפאים ובנק חניכים
     ================================================================== */
  hrSelectedSet() {
    if (!(this._hrSelected instanceof Set)) this._hrSelected = new Set();
    return this._hrSelected;
  },
  hrPulledSet() {
    if (!(this._hrPulled instanceof Set)) this._hrPulled = new Set();
    return this._hrPulled;
  },

  renderHomeroomModeBar() {
    const mode = this.state.ovMode === 'log' ? 'log' : 'organize';
    this.state.ovMode = mode;
    document.querySelectorAll('#overridesModeTabs [data-mode]').forEach(btn => {
      btn.setAttribute('aria-selected', String(btn.dataset.mode === mode));
    });
    const ws = $('homeroomWorkspace'), logCard = $('rosterOverridesCard');
    if (ws) ws.hidden = mode !== 'organize';
    if (logCard) logCard.hidden = mode !== 'log';
    if (mode !== 'organize' && this.state.hrOpenClass) RulesView.closeHomeroomClassPopover.call(this, false);
  },

  ovMode(el) {
    this.state.ovMode = el.dataset.mode === 'log' ? 'log' : 'organize';
    RulesView.renderHomeroomModeBar.call(this);
    if (this.state.ovMode === 'organize') RulesView.renderHomeroomWorkspace.call(this);
  },

  openHomeroomOrganize(el) {
    this.closeModal();
    this.state.settingsView = SHOW_HOMEROOM_ORG_TAB ? 'overrides' : 'rules';
    this.state.ovMode = (el && el.dataset.ovMode) === 'log' ? 'log' : 'organize';
    if (el && el.dataset.bankFilter) {
      this.state.hrBankFilter = el.dataset.bankFilter;
      this.state.hrBankSearch = '';
      this.state.hrBankShowAll = false;
    }
    this.dirty.add('settings');
    this.showTab('settings');
    this.renderSettingsNav();
    RulesView.renderHomeroomModeBar.call(this);
    RulesView.renderHomeroomWorkspace.call(this);
    const target = this.state.ovMode === 'log' ? $('ovTableSection') : $('homeroomWorkspace');
    if (target && target.scrollIntoView) target.scrollIntoView({ block: 'start' });
  },

  /** מצבת אפקטיבית ומוסתרים לניהול שיוכים ידניים */
  hrBankModel() {
    const rosterAll = Config.getRosterAll();
    const known = new Set();
    const pulled = RulesView.hrPulledSet.call(this);
    const rows = [];
    const classDisplayName = classKey => Config.getHomeroomDisplayName(classKey || '');
    rosterAll.forEach(r => {
      known.add(r.tz);
      const name = `${r.firstName} ${r.lastName}`.trim() || r.tz;
      const isManual = !!(r.manual || r.added);
      const isMoved = !isManual && !r.hidden && !!(r.override && (r.override.homeroom || r.override.grade || r.override.track));
      const kind = r.hidden ? 'hidden' : isManual ? 'manual' : isMoved ? 'overridden' : 'regular';
      const grade = r.hidden ? (r.grade || r.rawGrade || '') : r.grade;
      const homeroom = r.hidden ? (r.homeroom || r.rawHomeroom || '') : r.homeroom;
      const isPulled = !r.hidden && pulled.has(r.tz);
      const manualPlacement = !r.hidden && !!(r.override && (r.override.homeroom || r.override.grade));
      let rosterText = classDisplayName(homeroom || r.rawHomeroom) || '—', rosterTone = '', rosterTitle = '';
      if (r.hidden) {
        rosterText = `מוסתר${r.rawHomeroom ? ` (${classDisplayName(r.rawHomeroom)})` : ''}`;
        rosterTitle = r.rawHomeroom || '';
        rosterTone = 'is-hidden';
      } else if (manualPlacement) {
        rosterTitle = r.homeroom || r.rawHomeroom || '';
        rosterTone = 'is-moved';
      } else {
        rosterTitle = homeroom || r.rawHomeroom || '';
      }
      rows.push({
        tz: r.tz, name, grade, homeroom, rawHomeroom: r.rawHomeroom || '', kind, isPulled,
        rosterText, rosterTone, rosterTitle, manualPlacement, rec: r
      });
    });
    const activeIds = new Set(rows.filter(r => r.kind !== 'hidden').map(r => r.tz));
    [...pulled].forEach(tz => { if (!activeIds.has(tz)) pulled.delete(tz); });
    Object.values(Config.getRosterOverrides()).forEach(o => {
      if (known.has(o.tz) || !o.hidden) return;
      known.add(o.tz);
      rows.push({
        tz: o.tz, name: o.name || o.tz, grade: o.grade || '', homeroom: o.homeroom || '', rawHomeroom: '',
        kind: 'hidden', isPulled: false, rosterText: 'מוסתר', rosterTone: 'is-hidden', rec: null
      });
    });
    const counts = {
      staging: rows.filter(r => r.isPulled).length,
      all: rows.filter(r => r.kind !== 'hidden').length,
      overridden: rows.filter(r => r.manualPlacement).length,
      hidden: rows.filter(r => r.kind === 'hidden').length
    };
    return { rows, counts, byTz: new Map(rows.map(r => [r.tz, r])) };
  },

  hrFilteredBankRows(model) {
    const filter = ['staging', 'all', 'overridden', 'hidden'].includes(this.state.hrBankFilter) ? this.state.hrBankFilter : 'staging';
    this.state.hrBankFilter = filter;
    const q = Util.norm(this.state.hrBankSearch || '').toLocaleLowerCase();
    const list = model.rows.filter(r => {
      if (filter === 'staging' && (r.kind === 'hidden' || (!q && !r.isPulled))) return false;
      if (filter === 'all' && r.kind === 'hidden') return false;
      if (filter === 'overridden' && !r.manualPlacement) return false;
      if (filter === 'hidden' && r.kind !== 'hidden') return false;
      if (!q) return true;
      return [r.name, r.tz, r.homeroom, r.rawHomeroom, r.rosterText].some(v => Util.norm(v).toLocaleLowerCase().includes(q));
    });
    const sort = this.state.hrBankSort || { col: 'name', dir: 1 };
    const dir = sort.dir === -1 ? -1 : 1;
    const kindRank = { manual: 1, overridden: 2, regular: 3, hidden: 4 };
    list.sort((a, b) => {
      if (sort.col === 'grade') {
        const oa = a.grade ? Util.ord(a.grade) : 99, ob = b.grade ? Util.ord(b.grade) : 99;
        return dir * (oa - ob || natural(a.homeroom, b.homeroom) || natural(a.name, b.name));
      }
      if (sort.col === 'roster') {
        return dir * ((kindRank[a.kind] - kindRank[b.kind]) || natural(a.rosterText, b.rosterText) || natural(a.name, b.name));
      }
      return dir * (natural(a.name, b.name) || a.tz.localeCompare(b.tz));
    });
    return list;
  },

  renderHomeroomWorkspace() {
    RulesView.renderHomeroomModeBar.call(this);
    const host = $('homeroomWorkspace');
    if (!host) return;
    host.style.gridTemplateColumns = 'minmax(0, 1fr)';
    if (!$('hrLanesHost')) {
      host.innerHTML = `<div id="hrLanesHost" class="hr-lanes" aria-label="שכבות וכיתות אם"></div>`;
    }
    RulesView.renderHomeroomLanes.call(this);
    RulesView.closeHomeroomClassPopover.call(this, false);
  },

  renderHomeroomLanes() {
    const lanesHost = $('hrLanesHost');
    if (!lanesHost) return;
    const roster = Config.getRoster();
    const byClass = new Map();
    roster.forEach(r => {
      if (!byClass.has(r.homeroom)) byClass.set(r.homeroom, []);
      byClass.get(r.homeroom).push(r);
    });
    const allClasses = Config.allHomeroomClasses();
    /* סדר שכבות אנכי קבוע: י' למעלה (טורקיז-אקליפטוס), י"א באמצע (דבש-חול חמים), י"ב למטה (ירוק מרווה) */
    const extraGrades = [...new Set(allClasses.map(c => Util.parseClass('', c).gradeKey).filter(g => g && !Util.GRADE_KEYS.includes(g)))];
    const gradeOrder = [...Util.GRADE_KEYS, ...extraGrades];
    const poolTone = g => ({ 'י': 'hr-pool-10', 'יא': 'hr-pool-11', 'יב': 'hr-pool-12' }[g] || 'hr-pool-other');

    lanesHost.innerHTML = gradeOrder.map(grade => {
      const classes = allClasses.filter(c => Util.parseClass('', c).gradeKey === grade);
      const totalStudents = classes.reduce((sum, c) => sum + (byClass.get(c) || []).length, 0);
      const pebbles = classes.map(c => {
        const members = byClass.get(c) || [];
        const isSpec = Config.isSpecialEdClass(c);
        const displayName = Config.getHomeroomDisplayName(c);
        const nick = Util.norm(displayName) === Util.norm(c) ? '' : displayName;
        return `<div class="hr-pebble" data-class="${E(c)}">
          <div class="hr-pebble-top">
            <div>
              <div class="hr-pebble-name">${E(c)}</div>
              ${nick ? `<span class="hr-pebble-sub">${E(nick)}</span>` : ''}
            </div>
            <span class="hr-pebble-tools"><label class="hr-spec-toggle${isSpec ? ' is-active' : ''}" title="סימון חנ״מ קובע את מסלול הכיתה, אלא אם הוגדר לחניך מסלול ידני">
              <input type="checkbox" data-chg="specialEd" data-class="${E(c)}" aria-label="${E(`כיתת חנ״מ ${c}`)}" ${isSpec ? 'checked' : ''}>חנ"מ</label></span>
          </div>
          <div class="hr-pebble-bottom">
            <span class="hr-pebble-count">${members.length ? `${members.length} חניכים` : 'ריקה'}</span>
          </div>
        </div>`;
      }).join('');
      return `<section class="hr-pool ${poolTone(grade)}" data-grade-lane="${E(grade)}" aria-label="${E(`שכבה ${Util.gl(grade)}`)}">
        <div class="hr-pool-head">
          <div class="hr-pool-title">
            <h3>שכבה ${E(Util.gl(grade))}</h3>
            <span class="hr-pool-meta">${classes.length} כיתות · ${totalStudents} חניכים</span>
          </div>
        </div>
        <div class="hr-pebbles">${pebbles || '<div class="hr-empty-lane">אין כיתות בשכבה זו כרגע</div>'}</div>
      </section>`;
    }).join('');
  },

  renderHomeroomBankControls(model = this._hrBankCache || RulesView.hrBankModel.call(this)) {
    const modeHost = $('hrBankModeToggle'), pillsHost = $('hrBankPills'), batchBar = $('hrBatchBar'), hideZone = $('hrHideZone');
    if (!pillsHost) return;
    const filter = this.state.hrBankFilter || 'staging';
    if (modeHost) {
      modeHost.innerHTML = `
        <button type="button" data-act="hrBankFilter" data-filter="staging" aria-pressed="${String(filter === 'staging')}">בנק זמני (${model.counts.staging})</button>`;
    }
    const pills = [
      ['overridden', `דריסות פעילות (${model.counts.overridden})`],
      ['all', `כל החניכים (${model.counts.all})`],
      ['hidden', `מוסתרים (${model.counts.hidden})`]
    ];
    pillsHost.innerHTML = pills.map(([key, label]) =>
      `<button type="button" class="hr-pill" data-act="hrBankFilter" data-filter="${E(key)}" aria-pressed="${String(filter === key)}">${E(label)}</button>`
    ).join('');

    const sel = RulesView.hrSelectedSet.call(this);
    if (batchBar) {
      batchBar.classList.toggle('hidden', !sel.size);
      if (sel.size) {
        const classes = Config.allHomeroomClasses({ includeDormant: true });
        const opts = Util.GRADE_KEYS.map(g => {
          const rooms = classes.filter(c => Util.parseClass('', c).gradeKey === g);
          return rooms.length ? `<optgroup label="שכבה ${E(Util.gl(g))}">${rooms.map(c => `<option value="${E(c)}">${E(Config.classFullLabel(c))}</option>`).join('')}</optgroup>` : '';
        }).join('');
        batchBar.innerHTML = `
          <strong class="text-[#355747]">${sel.size} נבחרו:</strong>
          <select id="hrBatchTarget" class="inp flex-1 text-xs py-1" aria-label="כיתת יעד לשיוך קבוצתי">
            <option value="">בחרו כיתה או פעולה...</option>
            ${opts}
            <option value="__hide__">עזב / מוסתר מהמערכת</option>
          </select>
          <button type="button" class="btn btn-primary btn-sm" data-act="hrBatchApply">שייך</button>
          <button type="button" class="btn btn-ghost btn-sm" data-act="hrClearSelection">נקה</button>`;
      } else batchBar.innerHTML = '';
    }

    if (hideZone) {
      hideZone.innerHTML = `
        <strong>עזב / מוסתר מהמערכת</strong>
        <span>גררו לכאן חניך להסתרה מהמערכת</span>
        <div class="flex flex-wrap items-center justify-center gap-2 mt-2">
          ${sel.size ? `<button type="button" class="btn btn-danger btn-sm" data-act="hrHideSelected">הסתר ${sel.size} נבחרים</button>` : ''}
          ${model.counts.hidden ? `<button type="button" class="btn btn-ghost btn-sm" data-act="hrBankFilter" data-filter="hidden">צפייה במוסתרים (${model.counts.hidden})</button>` : ''}
        </div>`;
    }
  },

  renderHomeroomBankTable(model = this._hrBankCache || RulesView.hrBankModel.call(this)) {
    const wrap = $('hrBankTableWrap'), footer = $('hrBankFooter');
    if (!wrap) return;
    const matches = RulesView.hrFilteredBankRows.call(this, model);
    this._hrVisibleBankTzs = matches.map(r => r.tz);
    const limited = matches.length > 120 && !this.state.hrBankShowAll;
    const shown = limited ? matches.slice(0, 120) : matches;
    const sel = RulesView.hrSelectedSet.call(this);
    const sort = this.state.hrBankSort || { col: 'name', dir: 1 };
    const sortTh = (col, label) => {
      const active = sort.col === col;
      const arrow = active ? (sort.dir === -1 ? ' ↓' : ' ↑') : '';
      const aria = active ? (sort.dir === -1 ? 'descending' : 'ascending') : 'none';
      return `<th data-act="hrBankSort" data-col="${col}" aria-sort="${aria}">${label}${arrow}</th>`;
    };
    const allChecked = shown.length > 0 && shown.every(r => sel.has(r.tz));
    const rowsHtml = shown.map(r => {
      const checked = sel.has(r.tz);
      const restoreBtn = r.kind === 'hidden'
        ? ` <button type="button" class="underline text-xs text-[#355747] mr-1" data-act="hrRestoreStudent" data-tz="${E(r.tz)}">שחזר</button>`
        : r.manualPlacement && this.state.hrBankFilter === 'overridden'
          ? ` <button type="button" class="underline text-xs text-[#355747] mr-1" data-act="${r.rec && r.rec.added ? 'ovRemove' : 'hrResetPlacement'}" data-tz="${E(r.tz)}">${r.rec && r.rec.added ? 'הסרת חניך ידני' : 'החזרה לשיוך המקורי'}</button>` : '';
      const rosterTag = `<span class="hr-roster-tag ${E(r.rosterTone)}"${r.rosterTitle ? ` title="${E(r.rosterTitle)}"` : ''}>${E(r.rosterText)}${r.manualPlacement ? '<small class="block text-slate-500 font-normal">שויך ידנית</small>' : ''}</span>`;
      return `<tr draggable="true" data-drag-tz="${E(r.tz)}" class="${checked ? 'is-checked' : ''}">
        <td class="hr-chk-col"><input type="checkbox" data-hr-check="${E(r.tz)}" ${checked ? 'checked' : ''} aria-label="${E(`בחירת ${r.name}`)}"></td>
        <td><span class="hr-stu-name">${E(r.name)}</span><span class="hr-stu-sub" dir="ltr">${E(r.tz)}</span></td>
        <td>${E(r.grade ? Util.gl(r.grade) : '—')}</td>
        <td>${rosterTag}${restoreBtn}</td>
      </tr>`;
    }).join('');
    const emptyMsg = this.state.hrBankFilter === 'staging' && !(this.state.hrBankSearch || '').trim()
      ? '<tr><td colspan="4" class="text-center text-slate-500 py-6">הבנק ריק — גררו לכאן חניכים מכיתה לצורך העברה זמנית, או חפשו שם כדי להעביר ישירות</td></tr>'
      : '<tr><td colspan="4" class="text-center text-slate-400 py-6">אין חניכים להצגה בסינון זה</td></tr>';
    wrap.innerHTML = `<table class="hr-bank-tbl">
      <thead><tr>
        <th class="hr-chk-col"><input type="checkbox" id="hrSelectAll" ${allChecked ? 'checked' : ''} aria-label="בחירת כל החניכים המוצגים"></th>
        ${sortTh('name', 'שם')}${sortTh('grade', 'שכבה')}${sortTh('roster', 'מצב שיוך')}
      </tr></thead>
      <tbody>${rowsHtml || emptyMsg}</tbody>
    </table>`;
    if (footer) {
      footer.innerHTML = `<span>מציג ${shown.length} מתוך ${matches.length} · אפשר לסמן ולגרור יחד אל כיתה</span>
        ${matches.length > 120 ? `<button type="button" class="underline text-[#355747]" data-act="hrToggleBankAll">${this.state.hrBankShowAll ? 'צמצם' : 'הצג הכול'}</button>` : ''}`;
    }
  },

  renderHomeroomClassPopover(anchorEl) {
    const pop = $('hrClassPopover');
    const classKey = this.state.hrOpenClass;
    if (!pop || !classKey) { if (pop) pop.classList.add('hidden'); return; }
    const allClasses = Config.allHomeroomClasses({ includeDormant: true });
    if (!allClasses.includes(classKey)) {
      this.state.hrOpenClass = null;
      pop.classList.add('hidden');
      return;
    }
    const members = Config.getRoster().filter(r => r.homeroom === classKey)
      .sort((a, b) => natural(`${a.firstName} ${a.lastName}`.trim(), `${b.firstName} ${b.lastName}`.trim()));
    const isGhost = Config.isGhostClass(classKey);
    const isSpec = Config.isSpecialEdClass(classKey);
    const rawName = Config.rosterClassNames()[classKey] || '';
    const extraName = rawName && Util.parseClass('', rawName).classKey !== classKey ? rawName : '';
    const sel = RulesView.hrSelectedSet.call(this);
    const q = Util.norm(this.state.hrPopSearch || '').toLocaleLowerCase();
    const filtered = q ? members.filter(r => Util.norm(`${r.firstName} ${r.lastName} ${r.tz}`).toLocaleLowerCase().includes(q)) : members;

    pop.innerHTML = `
      <div class="sm-head">
        <div class="sm-title">
          <h2>כיתה ${E(Config.classFullLabel(classKey))}</h2>
          <p>${members.length} חניכים פעילים${isGhost ? ' · כיתת רפאים' : ''}</p>
        </div>
        <button type="button" class="sm-close" data-act="hrCloseClass" aria-label="סגירת חלונית כיתה">✕</button>
      </div>
      <div class="grid gap-2 text-xs bg-[#FAF7EF] p-2.5 rounded-xl border border-[#E6ECE6]">
        <p class="text-slate-600">שם כיתה במצבת משו״ב: ${extraName ? E(extraName) : 'ללא שם נוסף במצבת'}</p>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <label class="inline-flex items-center gap-1.5 cursor-pointer font-medium text-[#355747]">
            <input type="checkbox" data-chg="specialEd" data-class="${E(classKey)}" ${isSpec ? 'checked' : ''}>כיתת חנ"מ
          </label>
          ${isGhost && members.length === 0 ? `<button type="button" class="btn btn-danger btn-sm" data-act="hrDeleteGhostClass" data-class="${E(classKey)}">מחק כיתה ריקה</button>` : ''}
        </div>
        ${sel.size ? `<button type="button" class="btn btn-primary btn-sm w-full justify-center" data-act="hrAssignSelectedToClass" data-class="${E(classKey)}">+ שבץ ${sel.size} נבחרים לכיתה זו</button>` : ''}
      </div>
      ${members.length > 6 ? `<input id="hrPopSearch" class="inp w-full py-1 text-xs" value="${E(this.state.hrPopSearch || '')}" placeholder="סינון חניכים בכיתה..." aria-label="סינון חניכים בכיתה">` : ''}
      <div class="text-[11px] text-slate-500">גררו חניך אל כיתה אחרת, אל הבנק הזמני או אל אזור "עזב / מוסתר"</div>
      <ul id="hrPopList" class="hr-pop-list">${RulesView.hrClassPopoverRowsHtml.call(this, filtered)}</ul>`;

    pop.classList.remove('hidden');
    if (anchorEl && anchorEl.getBoundingClientRect) {
      const r = anchorEl.getBoundingClientRect();
      if (r.width > 0 && window.innerWidth >= 900) {
        const pw = Math.min(376, window.innerWidth - 24);
        const preferredLeft = r.left - pw - 12 >= 16 ? r.left - pw - 12 : Math.max(16, Math.min(r.left, window.innerWidth - pw - 270));
        const preferredTop = Math.max(84, Math.min(r.top, window.innerHeight - 440));
        pop.style.left = `${Math.round(preferredLeft)}px`;
        pop.style.top = `${Math.round(preferredTop)}px`;
      }
    }
  },

  hrClassPopoverRowsHtml(list) {
    if (!list.length) return '<li class="p-4 text-center text-xs text-slate-400">אין חניכים בכיתה זו כרגע</li>';
    return list.map(r => {
      const name = `${r.firstName} ${r.lastName}`.trim() || r.tz;
      const moved = !r.added && r.rawHomeroom && r.rawHomeroom !== r.homeroom;
      const badge = r.manual || r.added
        ? '<span class="hr-status is-ghost">רפאים</span>'
        : moved ? `<span class="hr-status is-warn" title="${E(`במצבת המקורית: ${r.rawHomeroom}`)}">מ-${E(r.rawHomeroom)}</span>` : '';
      const undo = (r.override && (r.override.homeroom || r.override.grade || r.manual || r.added))
        ? `<button type="button" class="text-xs text-slate-500 hover:text-[#355747] px-1" data-act="ovRemove" data-tz="${E(r.tz)}" title="${r.manual || r.added ? 'הסרת חניך ידני' : 'החזרה לכיתה שבמצבת'}">↩</button>`
        : '';
      return `<li class="hr-pop-row" draggable="true" data-drag-tz="${E(r.tz)}">
        <div class="flex items-center gap-2 min-w-0">
          <span class="hr-grip" aria-hidden="true">⋮⋮</span>
          <div class="min-w-0">
            <button type="button" class="font-semibold text-[#355747] hover:underline text-right truncate block" data-act="openProfile" data-tz="${E(r.tz)}">${E(name)}</button>
            <span class="text-[11px] text-slate-500 font-mono" dir="ltr">${E(r.tz)}</span>
          </div>
        </div>
        <div class="flex items-center gap-1 shrink-0">
          ${badge}${undo}
          <button type="button" class="text-xs text-slate-400 hover:text-[#C86432] px-1" data-act="hrHideStudent" data-tz="${E(r.tz)}" title="הסתר חניך מהמערכת">הסתר חניך</button>
        </div>
      </li>`;
    }).join('');
  },

  closeHomeroomClassPopover(restoreFocus = false) {
    const prev = this.state.hrOpenClass;
    this.state.hrOpenClass = null;
    this.state.hrPopSearch = '';
    const pop = $('hrClassPopover');
    if (pop) pop.classList.add('hidden');
    document.querySelectorAll('#hrLanesHost .hr-pebble.is-selected').forEach(el => {
      el.classList.remove('is-selected');
      el.setAttribute('aria-expanded', 'false');
    });
    if (restoreFocus && prev) {
      const btn = [...document.querySelectorAll('#hrLanesHost .hr-pebble')].find(p => p.dataset.class === prev);
      if (btn) btn.focus();
    }
  },

  hrOpenClass(el, event) {
    if (event && event.target && event.target.closest('[data-act="hrDeleteGhostClass"]')) return;
    const c = el.dataset.class;
    if (!c) return;
    if (this.state.hrOpenClass === c) {
      RulesView.closeHomeroomClassPopover.call(this, false);
      return;
    }
    this.state.hrOpenClass = c;
    this.state.hrPopSearch = '';
    RulesView.renderHomeroomLanes.call(this);
    const currentPebble = [...document.querySelectorAll('#hrLanesHost .hr-pebble')].find(p => p.dataset.class === c) || el;
    RulesView.renderHomeroomClassPopover.call(this, currentPebble);
    const pop = $('hrClassPopover');
    if (pop) pop.focus({ preventScroll: true });
  },

  hrCloseClass() { RulesView.closeHomeroomClassPopover.call(this, true); },

  hrAddClass(el) {
    const grade = el.dataset.grade || 'י';
    this.formModal(`הוספת כיתת רפאים · שכבה ${Util.gl(grade)}`, [
      { key: 'code', label: `מספר או קוד כיתה בשכבה ${Util.gl(grade)}`, placeholder: `למשל 5 או ${grade}5` }
    ], v => {
      const res = Config.upsertGhostClass(grade, v.code);
      if (res.ok) {
        this.state.hrOpenClass = res.classKey;
        this.afterDataChange();
        RulesView.publishHomeroomNames.call(this, `נוצרה כיתת רפאים ${Config.classFullLabel(res.classKey)}`);
      }
      return res;
    }, 'יצירת כיתה');
  },

  hrDeleteGhostClass(el) {
    const classKey = el.dataset.class;
    if (!classKey) return;
    if (!this.confirmAction(`למחוק את כיתת הרפאים הריקה "${Config.classFullLabel(classKey)}"?`)) return;
    const res = Config.removeGhostClass(classKey);
    if (res.ok === false) return this.toast(res.error || 'מחיקת הכיתה נכשלה', 'error');
    if (this.state.hrOpenClass === classKey) this.state.hrOpenClass = null;
    this.afterDataChange();
    this.toast(`כיתת הרפאים ${classKey} נמחקה`, 'ok');
  },

  hrAddStudent() {
    const classes = Config.allHomeroomClasses({ includeDormant: true });
    if (!classes.length) return this.toast('יש ליצור תחילה כיתה (או לטעון מצבת) לפני הוספת חניך.', 'warn');
    const defaultClass = this.state.hrOpenClass && classes.includes(this.state.hrOpenClass) ? this.state.hrOpenClass : classes[0];
    this.formModal('הוספת חניך חדש (רפאים / ידני)', [
      { key: 'tz', label: 'תעודת זהות', placeholder: '9 ספרות' },
      { key: 'name', label: 'שם מלא', placeholder: 'שם פרטי ושם משפחה' },
      { key: 'homeroom', label: 'כיתת אם', type: 'select', value: defaultClass, options: classes.map(c => ({ value: c, label: Config.classFullLabel(c) })) },
      { key: 'track', label: 'מסלול', type: 'select', value: 'רגילה', options: Config.TRACKS.map(t => ({ value: t, label: t })) }
    ], v => {
      const name = String(v.name || '').trim();
      if (!name) return { ok: false, error: 'יש להזין שם לחניך החדש' };
      const parsed = Util.parseClass('', v.homeroom);
      const res = Config.setRosterOverride(v.tz, {
        grade: parsed.gradeKey, homeroom: parsed.classKey,
        track: v.track === 'רגילה' ? '' : v.track,
        name, hidden: false, manual: true
      });
      if (res.ok) {
        this.afterDataChange();
        this.toast(`נוסף החניך ${name} לכיתה ${Config.classFullLabel(parsed.classKey)}`, 'ok');
      }
      return res;
    }, 'הוספת חניך');
  },

  /** בונה פריטי עדכון קבוצתי לשיוך לכיתה או להסתרה, תוך שימור אוטומטי של שם ודגל manual לחניכי רפאים */
  hrBuildBatchItems(tzs, target) {
    const model = this._hrBankCache || RulesView.hrBankModel.call(this);
    const hide = target === '__hide__';
    const parsed = hide ? null : Util.parseClass('', target);
    if (!hide && (!parsed || !parsed.classKey)) return [];
    return [...new Set(tzs.map(tz => Util.normId(tz)).filter(Boolean))].map(tz => {
      const info = model.byTz.get(tz);
      const existingOv = Config.getRosterOverrides()[tz];
      const isGhost = !info || info.kind === 'manual' || (info.rec && info.rec.added);
      if (hide) {
        const patch = { hidden: true };
        if (isGhost) {
          patch.name = (existingOv && existingOv.name) || (info && info.name !== tz ? info.name : '');
          if (existingOv && existingOv.manual) patch.manual = true;
        }
        return { tz, patch };
      }
      const patch = { grade: parsed.gradeKey, homeroom: parsed.classKey, hidden: false };
      if (isGhost) {
        patch.name = (existingOv && existingOv.name) || (info && info.name !== tz ? info.name : '');
        patch.manual = true;
      }
      return { tz, patch };
    });
  },

  hrApplyBatchAssign(tzs, target) {
    if (!this.requireEdit()) return false;
    const items = RulesView.hrBuildBatchItems.call(this, tzs, target);
    if (!items.length) return false;
    const res = Config.setRosterOverridesBatch(items);
    if (!res || res.ok === false) {
      this.toast((res && res.error) || 'שמירת השיוך נכשלה', 'error');
      return false;
    }
    if (!res.applied && res.failed) {
      this.toast(res.error || 'לא ניתן היה לעדכן את החניכים שנבחרו', 'warn');
      return false;
    }
    RulesView.hrSelectedSet.call(this).clear();
    const pulled = RulesView.hrPulledSet.call(this);
    items.forEach(item => pulled.delete(item.tz));
    if (target !== '__hide__') {
      this._hrFlashClass = target;
      clearTimeout(this._hrFlashTimer);
      this._hrFlashTimer = setTimeout(() => {
        this._hrFlashClass = null;
        document.querySelectorAll('#hrLanesHost .hr-pebble.is-just-updated').forEach(el => el.classList.remove('is-just-updated'));
      }, 1200);
    }
    this.afterDataChange();
    const label = target === '__hide__' ? 'הועברו למוסתרים' : `שויכו לכיתה ${Config.classFullLabel(target)}`;
    this.toast(`${res.applied} חניכים ${label}`, 'ok');
    return true;
  },

  hrBatchApply() {
    const sel = [...RulesView.hrSelectedSet.call(this)];
    const target = $('hrBatchTarget') ? $('hrBatchTarget').value : '';
    if (!sel.length) return this.toast('לא נבחרו חניכים בבנק', 'warn');
    if (!target) return this.toast('יש לבחור כיתת יעד או פעולה', 'warn');
    RulesView.hrApplyBatchAssign.call(this, sel, target);
  },

  hrAssignSelectedToClass(el) {
    const sel = [...RulesView.hrSelectedSet.call(this)];
    if (!sel.length || !el.dataset.class) return;
    RulesView.hrApplyBatchAssign.call(this, sel, el.dataset.class);
  },

  hrHideSelected() {
    const sel = [...RulesView.hrSelectedSet.call(this)];
    if (!sel.length) return;
    RulesView.hrApplyBatchAssign.call(this, sel, '__hide__');
  },

  hrClearSelection() {
    RulesView.hrSelectedSet.call(this).clear();
    RulesView.renderHomeroomBankControls.call(this);
    RulesView.renderHomeroomBankTable.call(this);
    if (this.state.hrOpenClass) RulesView.renderHomeroomClassPopover.call(this);
  },

  hrHideStudent(el) {
    if (!el.dataset.tz) return;
    RulesView.hrApplyBatchAssign.call(this, [el.dataset.tz], '__hide__');
  },

  hrResetPlacement(el) {
    const res = Config.setRosterOverride(el.dataset.tz, { grade: '', homeroom: '' });
    if (res.ok === false) return this.toast(res.error || 'ביטול השיוך הידני נכשל', 'error');
    this.afterDataChange();
    this.toast('החניך חזר לשיוך המקורי', 'ok');
  },

  hrRestoreStudent(el) {
    const tz = Util.normId(el.dataset.tz);
    if (!tz) return;
    const rawRow = (Config.getRosterEntry()?.data || []).find(r => r.tz === tz && !Util.isJunior(r.grade));
    const ov = Config.getRosterOverrides()[tz];
    if (rawRow || (ov && ov.grade && ov.homeroom)) {
      const res = Config.setRosterOverride(tz, { hidden: false });
      if (res.ok === false) return this.toast(res.error || 'שחזור החניך נכשל', 'error');
      this.afterDataChange();
      this.toast('החניך שוחזר למערכת', 'ok');
      return;
    }
    const classes = Config.allHomeroomClasses({ includeDormant: true });
    if (!classes.length) {
      const res = Config.removeRosterOverride(tz);
      if (res.ok === false) return this.toast(res.error, 'error');
      this.afterDataChange();
      this.toast('החניך הוסר מרשימת המוסתרים', 'ok');
      return;
    }
    this.formModal('שחזור חניך לכיתת אם', [
      { key: 'homeroom', label: 'בחרו כיתת אם לשחזור', type: 'select', value: classes[0], options: classes.map(c => ({ value: c, label: Config.classFullLabel(c) })) }
    ], v => {
      const p = Util.parseClass('', v.homeroom);
      const res = Config.setRosterOverride(tz, { grade: p.gradeKey, homeroom: p.classKey, hidden: false, manual: true, name: (ov && ov.name) || '' });
      if (res.ok) { this.afterDataChange(); this.toast(`החניך שוחזר לכיתה ${Config.classFullLabel(p.classKey)}`, 'ok'); }
      return res;
    }, 'שחזור');
  },

  hrBankFilter(el) {
    this.state.hrBankFilter = el.dataset.filter || 'all';
    this.state.hrBankShowAll = false;
    RulesView.renderHomeroomBankControls.call(this);
    RulesView.renderHomeroomBankTable.call(this);
  },

  hrBankSort(el) {
    const col = el.dataset.col || 'name';
    const cur = this.state.hrBankSort || { col: 'name', dir: 1 };
    this.state.hrBankSort = { col, dir: cur.col === col ? (cur.dir === 1 ? -1 : 1) : 1 };
    RulesView.renderHomeroomBankTable.call(this);
  },

  hrToggleBankAll() {
    this.state.hrBankShowAll = !this.state.hrBankShowAll;
    RulesView.renderHomeroomBankTable.call(this);
  },

  async publishHomeroomNames(message) {
    const cloud = this.cloudService();
    this.toast(`${message} — שומר בענן…`, 'info');
    try {
      const result = await cloud.syncHomeroomNames();
      if (result === 'deferred' || result === 'kept-local' || cloud.hasUnpublished())
        this.toast(`${message} — נשמר מקומית וממתין לסנכרון`, 'warn');
      else this.toast(message, 'ok');
    } catch (error) {
      console.error('Homeroom names sync', error);
      this.toast(`הכיתה נשמרה מקומית; השמירה בענן נכשלה: ${error.message}`, 'error');
    }
  },

  hrClassReview(el) {
    const res = Config.setClassReview(el.dataset.class, el.checked);
    if (res.ok === false) { this.afterClassSettingChange(); return this.toast(res.error || 'שמירת הסימון נכשלה', 'error'); }
    this.afterClassSettingChange();
    this.toast(el.checked ? `כיתה ${el.dataset.class} סומנה לבדיקה` : `הוסר סימון הבדיקה מכיתה ${el.dataset.class}`, 'ok');
  },

  /* ==================================================================
     סנכרון ענן
     ================================================================== */
  renderSync() {
    renderCloudLog(this.cloudService());
    renderCloudSummary(this.cloudService());
    const el = $('syncStatus');
    const s = this.cloudService().status, url = this.cloudService().url();
    const conflict = $('cloudConflict');
    if (conflict) conflict.hidden = s.kind !== 'conflict';
    const refresh = $('cloudRefreshButton');
    if (refresh) refresh.hidden = s.kind !== 'idle' || this.cloudService().hasUnpublished();
    let t;
    if (!url) t = '💾 נתונים מקומיים (ללא סנכרון ענן)';
    else if (s.kind === 'auth') t = '☁️ נדרשת התחברות מחדש';
    else if (s.kind === 'offline') t = '☁️ אין חיבור לענן';
    else if (s.kind === 'fatal') t = '☁️ השמירה נכשלה — נדרשת פעולה';
    else if (!this.cloudService().configured() && s.kind !== 'conflict') t = '☁️ נדרשת התחברות עם Google · הנתונים נשמרו מקומית';
    else if (s.kind === 'saving' || s.kind === 'pending') t = '☁️ שומר...';
    else if (s.kind === 'error' || s.kind === 'conflict') t = s.text || s.error ||
      (s.kind === 'error' ? '☁️ הסנכרון נכשל' : '☁️ נדרשת החלטה על התנגשות');
    else if (this.cloudService().hasUnpublished()) t = '☁️ שינויים מקומיים טרם סונכרנו';
    else if (s.kind === 'idle') t = '☁️ מסונכרן';
    else t = s.text || ((s.updatedAt || this.cloudService().meta().syncedAt) ? '☁️ מסונכרן' : '☁️ טרם סונכרן');
    if (el) {
      el.textContent = t;
      el.title = s.kind === 'error' ? s.error || t : '';
    }
    setText('ovSyncPill', t);
  },

  renderCloudCard() {
    const body = $('cloudBody');
    if (!body) return;
    const cloud = this.cloudService();
    body.innerHTML = `
      <section class="card p-4 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2"><h3 class="font-semibold">חיבור ענן</h3><span id="cloudConnectionStatus" class="badge"></span></div>
        <p id="cloudLastSync" class="text-xs text-slate-500"></p>
        <div class="flex flex-wrap gap-2">
          <button id="cloudRefreshButton" type="button" class="btn btn-ghost btn-sm" data-act="cloudPull"${cloud.status.kind === 'idle' && !cloud.hasUnpublished() ? '' : ' hidden'}>רענן מהענן</button>
        </div>
      </section>`;
    this.renderCloudAuth();
    RulesView.renderCloudTeam.call(this);
    renderCloudSummary(cloud);
    renderCloudLog(cloud);
    if (cloud.isAdmin()) cloud.loadSyncLog().then(entries => {
      if (cloud.isAdmin()) { cloud._syncLog = entries; renderCloudLog(cloud); }
    }).catch(error => { console.error('sync log', error); setText('syncLogList', `טעינת יומן הסנכרון נכשלה: ${error.message}`); });
  },

  renderCloudTeam() {
    const host = $('cloudTeam'), permHost = $('cloudTeamPermissions'), isAdmin = this.cloudService().isAdmin();
    if (!host) return;
    host.innerHTML = isAdmin ? `<section class="card p-4 space-y-3">
      <h3 class="font-semibold">מייל המזכירה</h3>
      <label class="flex flex-col gap-1" for="cloudSecretaryEmail">מייל המזכירה
        <input id="cloudSecretaryEmail" class="inp" type="email" dir="ltr" autocomplete="off" disabled></label>
      <p class="text-xs text-slate-500">כתובת זו משמשת לשליחת עדכוני כיתות האם וכן לריכוז הבוקר היומי של מעברי הקבוצות.</p>
      <button type="button" class="btn btn-primary btn-sm" data-act="cloudSecretarySave">שמירת מייל</button>
      <p id="cloudSecretaryStatus" class="text-xs text-slate-500" role="status">טוען הגדרה...</p>
    </section>` : '';
    if (permHost) {
      permHost.innerHTML = isAdmin ? `<section class="card p-4 space-y-3">
        <h3 class="font-semibold">ניהול הרשאות צוות</h3>
        <p class="text-xs text-slate-500">מנהלים יכולים להוסיף ולהסיר משתמשים ולשנות הרשאות מנהל. הסרה חוסמת גישה עתידית לענן, אך אינה מוחקת נתונים שכבר נשמרו במכשיר המשתמש.</p>
        <div id="cloudTeamContent"><button type="button" class="btn btn-ghost btn-sm" data-act="cloudTeamLoad">הצגת רשימת הצוות</button></div>
      </section>` : '';
    }
    const newYearHost = $('newYearZone');
    if (newYearHost) {
      newYearHost.innerHTML = this.cloudService().isAdmin() ? `<section class="card p-4 space-y-3" style="border:1px solid #ecc6b8;background:#fdf6f2;" dir="rtl">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 class="font-semibold text-[#8b1e24]">אזור פעולות שנה חדשה</h3>
            <p class="text-xs text-slate-600 mt-1">איפוס שנתי מלא של נתוני התלמידים, הקבוצות, הציונים ואישורי הכיתות — תוך שמירה על הרשאות הצוות וכללי הבגרות.</p>
          </div>
          <button type="button" class="btn btn-danger btn-sm" data-act="newYearOpen">פתיחת שנה חדשה (איפוס נתונים)</button>
        </div>
      </section>` : '';
    }
    if (typeof DocShareAdmin !== 'undefined' && typeof DocShareAdmin.render === 'function') {
      DocShareAdmin.render(this.cloudService());
    }
    const cloud = this.cloudService(), identity = cloud.identity();
    const secretaryInput = $('cloudSecretaryEmail');
    if (secretaryInput) cloud.getSecretaryEmail().then(email => {
      if (secretaryInput === $('cloudSecretaryEmail') && identity === cloud.identity()) {
        secretaryInput.value = email;
        secretaryInput.disabled = false;
        setText('cloudSecretaryStatus', '');
      }
    }).catch(error => {
      if (secretaryInput === $('cloudSecretaryEmail')) setText('cloudSecretaryStatus', `טעינת ההגדרה נכשלה: ${error.message}`);
    });
  },

  async cloudSecretarySave(el) {
    const input = $('cloudSecretaryEmail'), cloud = this.cloudService();
    if (!input || input.disabled) return;
    try {
      input.disabled = true;
      input.value = await cloud.setSecretaryEmail(input.value);
      setText('cloudSecretaryStatus', 'ההגדרה נשמרה');
      if (el && typeof UiMicro !== 'undefined') UiMicro.flashSent(el, 'נשמר ✓');
    } catch (error) { setText('cloudSecretaryStatus', `שמירת ההגדרה נכשלה: ${error.message}`); }
    finally { input.disabled = false; }
  },
  cloudTeamLoad() { return runTeamAction(this, { action: 'listAllowedEmails' }); },
  cloudTeamAdd() {
    const input = $('cloudTeamEmails');
    if (input) return runTeamAction(this, { action: 'addAllowedEmails', emails: input.value });
  },
  cloudTeamRemove(el) {
    if (this.confirmAction(`להסיר את ${el.dataset.email} מרשימת המורשים?`))
      return runTeamAction(this, { action: 'removeAllowedEmail', email: el.dataset.email });
  },
  cloudTeamRole(el) {
    const isAdmin = el.dataset.admin === 'true';
    if (this.confirmAction(isAdmin ? `להעניק ל-${el.dataset.email} הרשאת מנהל לניהול הצוות?` : `לבטל את הרשאת המנהל של ${el.dataset.email}?`))
      return runTeamAction(this, { action: 'setAdmin', email: el.dataset.email, isAdmin });
  },

  renderCloudAuth() {
    const container = $('cloudGoogleAuth');
    if (!container) return;
    const cloud = this.cloudService(), identity = cloud.identity();
    container.innerHTML = identity ? `<div class="google-account">
      <div class="google-account-identity">
        <span class="google-account-avatar" aria-hidden="true">${E(Array.from(identity.email)[0].toUpperCase())}</span>
        <div class="google-account-details"><bdi class="google-account-email">${E(identity.email)}</bdi><span class="google-account-status">מחובר באמצעות Google</span></div>
      </div>
      <button type="button" class="google-account-signout" data-act="cloudGoogleSignOut">התנתקות מחשבון Google</button>
    </div>` : `<div class="google-account-prompt">
      <span>נדרשת התחברות עם Google כדי לסנכרן</span>
      <div class="google-button-area">
        <div class="google-button-fallback" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24"><use href="#google-mark"></use></svg><span>המשך באמצעות Google</span></div>
        <div id="googleSignIn" class="google-button-mount"></div>
      </div></div>
      ${!identity && !cloud.url() ? '<p class="text-xs text-slate-500">כפתור Google יופיע כשהשירות יהיה זמין.</p>' : ''}`;
    if (!identity) cloud.renderGoogleButton($('googleSignIn'));
  },

  /** מחילה תמונת מצב חדשה על כל התצוגות */
  async cloudRefresh(fn, { cloudAccess = false, action } = {}) {
    const cloud = this.cloudService(), identity = cloud.identity(), settingsRevision = cloud._settingsRevision;
    let r;
    try {
      r = await fn();
    } catch (e) {
      console.warn('cloud sync', e);
      this.renderSync();
      this.renderCloudAccess();
      this.toast(e.message || 'הפעולה נכשלה', 'error');
      return null;
    }
    if (cloudAccess && identity === cloud.identity() && settingsRevision === cloud._settingsRevision) this.completeCloudAccess(r);
    try {
      this.rosterReport = null;
      if (r === 'applied') TrackingView.preserve($('mainContent'), () => this.afterDataChange());
      this.renderCloudCard();
    } catch (e) {
      console.error('cloud view refresh', e);
      this.toast(`רענון התצוגה נכשל: ${e.message}`, 'error');
    }
    this.renderSync();
    this.renderCloudAccess();
    return r;
  },

  /* ==================================================================
     כיול סמלי שאלונים
     ================================================================== */
  calibModel(r = Config.editRules()) {
    const cat = r.questionnaires || {}, rows = [];
    const ordOf = name => { const i = this.CALIB_ORDER.findIndex(n => Util.norm(name).includes(Util.norm(n))); return i < 0 ? 50 : i; };
    const nameOf = code => {
      if (cat[code] && cat[code].name) return cat[code].name;
      const ref = typeof Config.lookupReferenceQuestionnaire === 'function' ? Config.lookupReferenceQuestionnaire(code) : null;
      return (ref && ref.name) || '';
    };
    const subjects = [...r.coreSubjects].sort((a, b) => ordOf(a.name) - ordOf(b.name));
    subjects.forEach(s => {
      const lists = s.variableUnits ? Object.entries(s.levels || {}).sort((a, b) => a[0] - b[0]).map(([l, comps]) => [l, comps]) : [['', s.components || []]];
      lists.forEach(([level, comps]) => {
        const group = `${s.name}${s.variableUnits ? ` ${level} יח'` : ` (${s.units || 2} יח')`}`;
        comps.forEach((c, ci) => {
          const internal = BagrutEngine.isInternalComp(c, comps);
          (c.codes || []).forEach((code, k) => rows.push({
            code: String(code), name: nameOf(code) || c.label || '', group, order: ordOf(s.name),
            kind: internal ? `הערכה פנימית ${Number(c.weight) || 0}%` : 'בחינה חיצונית', weight: Number(c.weight) || 0,
            sub: k > 0 ? String(c.codes[0]) : '', off: c.enabled === false || s.enabled === false,
            loc: { t: 'core', id: s.id, level, ci }, targetKey: `core:${s.id}:${level}`, internal
          }));
        });
      });
    });
    r.majors.forEach(m => m.codes.forEach(code => rows.push({
      code: String(code), name: nameOf(code) || m.name, group: 'מגמות 5 יח\'', order: 60, kind: 'בחינה חיצונית',
      weight: m.weights && m.weights[code] != null ? Number(m.weights[code]) : null, sub: '', off: m.enabled === false,
      loc: { t: 'major', id: m.id }, targetKey: `major:${m.id}`
    })));
    r.internals.forEach(i => i.codes.forEach(code => rows.push({
      code: String(code), name: nameOf(code) || i.name, group: 'יחידות פנימיות', order: 70, kind: 'הערכה פנימית', weight: null, sub: '', off: i.enabled === false,
      loc: { t: 'internal', id: i.id }, targetKey: `internal:${i.id}`
    })));
    ((r.exceptionDetection && r.exceptionDetection.immigrantCodes) || []).forEach(code => rows.push({
      code: String(code), name: nameOf(code) || 'שאלון עולים / מותאם', group: 'שאלוני עולים / מותאם', order: 80, kind: 'בחינה חיצונית', weight: null,
      sub: 'שאלון רגיל', off: false, loc: { t: 'immigrant' }, targetKey: 'immigrant'
    }));
    return rows;
  },

  /** קודי שאלון בקובץ הבגרויות שאינם משויכים לשום מקצוע / מגמה / יחידה / שאלון עולים */
  unrecognizedCodes(rows = this.calibModel()) {
    const known = new Set(rows.map(r => r.code));
    const found = new Map();
    Config.getRows('bagrutData').forEach(r => {
      const code = String(r.code ?? '').trim();
      if (!code || code === 'פנימי' || known.has(code)) return;
      const f = found.get(code) || { code, count: 0, subject: '' };
      f.count++; if (!f.subject && r.subject) f.subject = String(r.subject);
      found.set(code, f);
    });
    return [...found.values()].sort((a, b) => b.count - a.count);
  },

  renderReferenceCatalogBar() {
    const meta = $('refCatalogMeta');
    const uploadBtn = $('refCatalogUploadBtn');
    const resetBtn = $('refCatalogResetBtn');
    if (!meta && !uploadBtn && !resetBtn) return;
    const ref = typeof Config.getReferenceCatalog === 'function' ? Config.getReferenceCatalog() : null;
    if (!ref) return;
    const editable = typeof this.canEdit === 'function' ? this.canEdit() : true;
    if (meta) {
      if (ref.source === 'custom') {
        const when = ref.uploadedAt ? Util.formatDate(ref.uploadedAt) : '';
        meta.textContent = `מילון ייחוס: ${ref.fileName || 'קובץ מותאם'}${when ? ` · ${when}` : ''} · ${ref.count} שאלונים`;
      } else {
        meta.textContent = `מילון ייחוס: ברירת מחדל (${ref.count} שאלונים)`;
      }
    }
    if (uploadBtn) uploadBtn.disabled = !editable;
    if (resetBtn) {
      resetBtn.hidden = ref.source !== 'custom';
      resetBtn.disabled = !editable;
    }
  },

  renderCalibration() {
    RulesView.renderReferenceCatalogBar.call(this);
    const host = $('qCalib');
    if (!host) return;
    const rows = this.calibModel();
    this._calibRows = rows;
    const body = $('qCalibBody'), toggle = $('qCalibToggle'), open = !!this.state.calibOpen;
    if (body) body.hidden = !open;
    if (toggle) {
      toggle.setAttribute('aria-expanded', String(open));
      toggle.textContent = `קטלוג שאלונים (${rows.length}) – חיפוש ועריכה לפי סמל ${open ? '▴' : '▾'}`;
    }
    const unk = this.unrecognizedCodes(rows);
    this._calibUnk = unk;
    const banner = unk.length ? `<div class="sd-unmapped" role="alert">
      <div class="font-semibold">זוהו ${unk.length} שאלונים בקובץ הבגרויות שטרם שויכו למקצוע</div>
      <div class="flex flex-wrap gap-2 mt-2">${unk.map((u, i) => `<span class="inline-flex items-center gap-1 rounded border border-amber-300 bg-white px-2 py-1 text-xs">
        <span class="font-mono font-bold">${E(u.code)}</span><span class="text-slate-500">${E(u.subject)} · ${u.count} רשומות</span>
        <button type="button" class="btn btn-primary btn-sm" data-act="calibAssign" data-i="${i}">+ שייך כעת</button></span>`).join('')}</div></div>` : '';
    setHtml('qUnmapped', banner);
    const search = $('qCalibSearch');
    if (search && search.value !== (this.state.calibSearch || '')) search.value = this.state.calibSearch || '';
    RulesView.renderCalibrationTable.call(this);
  },

  renderCalibrationTable() {
    const host = $('qCalib');
    if (!host) return;
    const rows = this._calibRows || [];
    const query = String(this.state.calibSearch || '').trim().toLocaleLowerCase();
    const filtered = rows.map((row, idx) => ({ row, idx })).filter(({ row }) =>
      [row.code, row.name, row.group].some(value => String(value || '').toLocaleLowerCase().includes(query)));
    setText('qCalibCount', `${filtered.length} מתוך ${rows.length} שאלונים`);
    let last = null;
    const body = filtered.map(({ row: r, idx }) => {
      const head = r.group !== last ? `<tr class="sd-calib-group"><td colspan="7">${E(r.group)}</td></tr>` : '';
      last = r.group;
      return `${head}<tr class="${r.off ? 'opacity-50' : ''}">
        <td class="font-mono font-bold">${E(r.code)}</td><td>${E(r.name || '—')}</td><td>${E(r.group)}</td><td>${E(r.kind)}</td>
        <td>${r.weight == null ? '—' : `${r.weight}%`}</td><td>${r.sub ? `<span class="badge fresh-slate border">תחליף ל-${E(r.sub)}</span>` : '—'}</td>
        <td class="whitespace-nowrap"><button type="button" class="btn btn-ghost btn-sm" data-act="calibEdit" data-i="${idx}" title="עריכה">עריכה</button>
          <button type="button" class="btn btn-ghost btn-sm" data-act="calibDelete" data-i="${idx}" title="מחיקה">מחיקה</button></td></tr>`;
    }).join('');
    host.innerHTML = `
      <div class="tbl-wrap" style="max-height:480px"><table class="w-full text-sm sd-calib-table">
        <thead><tr><th>סמל שאלון</th><th>שם שאלון</th><th>מקצוע ורמה</th><th>רכיב</th><th>משקל (%)</th><th>תחליף לשאלון (עולים/מותאם)</th><th>פעולות</th></tr></thead>
        <tbody>${body || '<tr><td colspan="7">לא נמצאו שאלונים.</td></tr>'}</tbody></table></div>`;
  },

  /** טופס הוספה / עריכה. row = שורה קיימת לעריכה, preset = ערכים התחלתיים להוספה */
  openCalibModal(row, preset = {}) {
    const cohortId = preset.grade ? Config.getCohortIdForGrade(preset.grade) : Config.getActiveCohortId();
    const profile = Config.getCohortProfiles()[cohortId];
    if (!profile) return this.toast('מחזור הלימודים של החניך אינו זמין.', 'error');
    const r = profile.rules;
    const targets = [];
    [...r.coreSubjects].forEach(s => {
      if (s.variableUnits) Object.keys(s.levels || {}).sort().forEach(l => targets.push({ v: `core:${s.id}:${l}`, l: `${s.name} ${l} יח'` }));
      else targets.push({ v: `core:${s.id}:`, l: `${s.name} (${s.units || 2} יח')` });
    });
    r.majors.forEach(m => targets.push({ v: `major:${m.id}`, l: `מגמה: ${m.name}` }));
    r.internals.forEach(i => targets.push({ v: `internal:${i.id}`, l: `יחידה פנימית: ${i.name}` }));
    targets.push({ v: 'immigrant', l: 'שאלון עולים / מותאם' });
    const subs = this.calibModel(r).filter(x => x.loc.t === 'core' && !x.sub);
    const lookupRef = code => (typeof Config.lookupReferenceQuestionnaire === 'function' ? Config.lookupReferenceQuestionnaire(code) : null);
    const presetRef = !row && preset.code ? lookupRef(preset.code) : null;
    const rowQ = row && r.questionnaires ? r.questionnaires[row.code] : null;
    const rowComp = row && row.loc && row.loc.t === 'core'
      ? ((r.coreSubjects.find(x => x.id === row.loc.id) || {})[row.loc.level ? 'levels' : 'components'])
      : null;
    const rowCompObj = rowComp ? (row.loc.level ? (rowComp[row.loc.level] || [])[row.loc.ci] : rowComp[row.loc.ci]) : null;
    const rowMagen = (rowCompObj && rowCompObj.magenWeight != null) ? rowCompObj.magenWeight : (rowQ && rowQ.magenWeight != null ? rowQ.magenWeight : '');
    const cur = row
      ? { code: row.code, name: row.name, target: row.targetKey, weight: row.weight, internal: row.internal ? '1' : '', magenWeight: rowMagen, sub: row.sub ? `${row.loc.id}|${row.loc.level}|${row.loc.ci}` : '' }
      : {
          code: preset.code || '',
          name: (presetRef && presetRef.name) || preset.name || '',
          target: preset.grade ? '' : (presetRef && presetRef.immigrant ? 'immigrant' : targets[0].v),
          weight: presetRef && presetRef.weight != null ? presetRef.weight : 100,
          internal: presetRef && presetRef.internal === true ? '1' : '',
          magenWeight: presetRef && presetRef.magenWeight != null ? presetRef.magenWeight : '',
          sub: ''
        };
    const formatRefHint = ref => {
      if (!ref) return '';
      const src = ref.source === 'custom' ? 'קטלוג שהועלה' : 'ברירת מחדל';
      const parts = [
        ref.name,
        ref.weight != null ? `משקל ${ref.weight}%` : '',
        ref.internal === true ? 'פנימי' : ref.internal === false ? 'חיצוני' : '',
        ref.magenWeight != null ? `מגן ${ref.magenWeight}%` : '',
        ref.immigrant ? 'עולים/מותאם' : '',
        ref.replaces && ref.replaces.length ? `מחליף את ${ref.replaces.join(', ')}` : ''
      ].filter(Boolean);
      return `✓ נמצא במילון הייחוס (${src}): ${parts.join(' · ')}`;
    };
    const initialRef = row ? lookupRef(row.code) : presetRef;
    const sel = (key, opts, val) => `<select class="inp" data-f="${key}">${opts.map(o => `<option value="${E(o.v)}" ${o.v === val ? 'selected' : ''}>${E(o.l)}</option>`).join('')}</select>`;
    this.formCtx = { onSubmit: values => {
      if (!Config.getCohortProfiles()[cohortId] || (preset.grade && Config.getCohortIdForGrade(preset.grade) !== cohortId))
        return { ok: false, error: 'מחזור השכבה השתנה. יש לסגור את החלון ולפתוח אותו מחדש.' };
      const previous = Config.getActiveCohortId();
      Config.setActiveCohort(cohortId);
      try { return this.calibSave(values, row); } finally { Config.setActiveCohort(previous); }
    } };
    this.openModal(`
      <h3 class="text-lg font-semibold mb-3">${row ? `עריכת שאלון ${E(row.code)}` : 'הוספת סמל שאלון'}</h3>
      ${preset.grade ? `<p class="text-sm text-slate-600 mb-3">השיוך יישמר במחזור ${E(profile.name)} (שכבת ${E(Util.gl(preset.grade))}).</p>` : ''}
      <div class="grid gap-3 text-sm">
        <label class="flex flex-col gap-1">סמל שאלון<input class="inp font-mono" data-f="code" value="${E(cur.code)}" ${row ? 'readonly' : ''}></label>
        <div id="calibRefHint" class="text-xs text-[#355747]"${initialRef ? '' : ' hidden'}>${E(formatRefHint(initialRef))}</div>
        <label class="flex flex-col gap-1">שם שאלון<input class="inp" data-f="name" value="${E(cur.name)}"></label>
        <label class="flex flex-col gap-1">מקצוע ורמה${sel('target', preset.grade ? [{ v: '', l: 'בחרו מקצוע ורמה' }, ...targets] : targets, cur.target)}</label>
        <label class="flex flex-col gap-1">תחליף לשאלון (עולים / מותאם) – אם נבחר, גובר על המקצוע שלמעלה${sel('sub', [{ v: '', l: '— שאלון עצמאי (לא תחליף) —' }, ...subs.map(s => ({ v: `${s.loc.id}|${s.loc.level}|${s.loc.ci}`, l: `${s.code} · ${s.group}` }))], cur.sub)}</label>
        <div class="grid grid-cols-3 gap-3">
          <label class="flex flex-col gap-1">משקל (%)<input class="inp" type="number" min="0" max="100" data-f="weight" value="${cur.weight ?? ''}"></label>
          <label class="flex flex-col gap-1">משקל מגן (%)<input class="inp" type="number" min="0" max="100" placeholder="${E(Config.magenWeight(null, r))}" data-f="magenWeight" value="${cur.magenWeight ?? ''}"></label>
          <label class="flex flex-col gap-1">רכיב${sel('internal', [{ v: '', l: 'בחינה חיצונית' }, { v: '1', l: 'הערכה פנימית (בית-ספרי)' }], cur.internal)}</label>
        </div>
        <p class="text-xs text-slate-500">משקל ורכיב חלים על שאלונים בליבה; מגמות, יחידות פנימיות ושאלוני עולים נקבעים לפי הקבוצה.</p>
      </div>
      <div id="formErr" class="text-sm text-red-600 mt-2" role="alert"></div>
      <div class="flex gap-2 mt-4"><button type="button" class="btn btn-primary" data-act="formSubmit">שמירה</button><button type="button" class="btn btn-ghost" data-act="closeModal">ביטול</button></div>`);
    if (!row && typeof document !== 'undefined' && document.querySelector) {
      const modal = $('modalBody') || document;
      const codeEl = modal.querySelector('[data-f="code"]');
      const nameEl = modal.querySelector('[data-f="name"]');
      const weightEl = modal.querySelector('[data-f="weight"]');
      const magenEl = modal.querySelector('[data-f="magenWeight"]');
      const intEl = modal.querySelector('[data-f="internal"]');
      const targetEl = modal.querySelector('[data-f="target"]');
      const hintEl = $('calibRefHint');
      const touched = { name: false, weight: false, magen: false, internal: false, target: false };
      if (nameEl) nameEl.addEventListener('input', () => { touched.name = true; });
      if (weightEl) weightEl.addEventListener('input', () => { touched.weight = true; });
      if (magenEl) magenEl.addEventListener('input', () => { touched.magen = true; });
      if (intEl) intEl.addEventListener('change', () => { touched.internal = true; });
      if (targetEl) targetEl.addEventListener('change', () => { touched.target = true; });
      if (codeEl) {
        const applyRef = () => {
          const ref = lookupRef(codeEl.value);
          if (hintEl) {
            hintEl.textContent = formatRefHint(ref);
            hintEl.hidden = !ref;
          }
          if (!ref) return;
          if (nameEl && !touched.name && ref.name) nameEl.value = ref.name;
          if (weightEl && !touched.weight && ref.weight != null) weightEl.value = String(ref.weight);
          if (magenEl && !touched.magen && ref.magenWeight != null) magenEl.value = String(ref.magenWeight);
          if (intEl && !touched.internal && ref.internal !== null) intEl.value = ref.internal ? '1' : '';
          if (targetEl && !touched.target && ref.immigrant) targetEl.value = 'immigrant';
        };
        codeEl.addEventListener('input', applyRef);
        codeEl.addEventListener('change', applyRef);
      }
    }
  },

  calibDetach(r, code) {
    const strip = list => { for (let i = list.length - 1; i >= 0; i--) { list[i].codes = (list[i].codes || []).filter(c => String(c) !== code); if (!list[i].codes.length) list.splice(i, 1); } };
    r.coreSubjects.forEach(s => { if (s.variableUnits) Object.values(s.levels || {}).forEach(strip); else strip(s.components || (s.components = [])); });
    r.majors.forEach(m => {
      m.codes = m.codes.filter(c => String(c) !== code);
      if (m.weights) delete m.weights[code];
      if (Array.isArray(m.components)) m.components.forEach(comp => { comp.codes = (comp.codes || []).filter(c => String(c) !== code); });
    });
    r.internals.forEach(i => { i.codes = i.codes.filter(c => String(c) !== code); });
    if (r.exceptionDetection && r.exceptionDetection.immigrantCodes) r.exceptionDetection.immigrantCodes = r.exceptionDetection.immigrantCodes.filter(c => String(c) !== code);
  },

  calibSave(v, row) {
    const code = String(v.code || '').trim(), name = String(v.name || '').trim();
    if (!code) return { ok: false, error: 'יש להזין סמל שאלון' };
    if (!/^[\w\u0590-\u05FF-]+$/.test(code)) return { ok: false, error: 'סמל שאלון יכול להכיל אותיות, ספרות ומקף בלבד' };
    if (!v.target && !v.sub) return { ok: false, error: 'יש לבחור מקצוע ורמה או שאלון חלופי' };
    const weight = Number(v.weight);
    const isCore = v.target.startsWith('core:') || v.sub;
    if (isCore && !(weight >= 0 && weight <= 100)) return { ok: false, error: 'משקל חייב להיות בין 0 ל-100' };
    if (!row && this.calibModel().some(x => x.code === code)) return { ok: false, error: `הסמל ${code} כבר קיים בטבלה – ערכו אותו במקום להוסיף` };
    const hasMagen = v.magenWeight !== undefined && String(v.magenWeight).trim() !== '';
    const magenWeight = hasMagen ? Number(v.magenWeight) : undefined;
    if (hasMagen && !(Number.isFinite(magenWeight) && magenWeight >= 0 && magenWeight <= 100)) {
      return { ok: false, error: 'משקל המגן חייב להיות בין 0 ל-100' };
    }
    const res = Config.updateRules(r => {
      const sameSpot = row && row.targetKey === v.target && !!row.sub === !!v.sub;
      const findList = (id, level) => {
        const s = r.coreSubjects.find(x => x.id === id);
        if (!s) throw new Error('מקצוע לא נמצא');
        return s.variableUnits ? (s.levels[level] || (s.levels[level] = [])) : (s.components || (s.components = []));
      };
      if (sameSpot && row.loc.t === 'core') {
        const comp = findList(row.loc.id, row.loc.level)[row.loc.ci];
        if (comp) {
          comp.weight = weight;
          comp.internal = !!v.internal;
          if (hasMagen) comp.magenWeight = magenWeight;
          else if ('magenWeight' in v) delete comp.magenWeight;
        }
      } else {
        if (row) this.calibDetach(r, row.code);
        if (v.sub) {
          const [id, level, ci] = v.sub.split('|');
          const comp = findList(id, level)[Number(ci)];
          if (!comp) throw new Error('השאלון הראשי לא נמצא');
          comp.codes.push(code);
        } else if (v.target.startsWith('core:')) {
          const [, id, level] = v.target.split(':');
          const comp = { enabled: true, codes: [code], weight, internal: !!v.internal, ...(hasMagen ? { magenWeight } : {}) };
          findList(id, level).push(comp);
        } else if (v.target.startsWith('major:')) {
          const m = r.majors.find(x => x.id === v.target.slice(6));
          m.codes.push(code);
          if (Array.isArray(m.components) && m.components.length && !m.components.some(comp => (comp.codes || []).includes(code))) {
            m.components[0].codes.push(code);
          }
        } else if (v.target.startsWith('internal:')) {
          r.internals.find(x => x.id === v.target.slice(9)).codes.push(code);
        } else {
          r.exceptionDetection = r.exceptionDetection || {};
          r.exceptionDetection.immigrantCodes = [...(r.exceptionDetection.immigrantCodes || []), code];
        }
      }
      r.questionnaires = r.questionnaires || {};
      const old = r.questionnaires[code] || {};
      const nextQ = { ...old, name: name || old.name || '', expectedGrade: old.expectedGrade || 'יב' };
      if (hasMagen) nextQ.magenWeight = magenWeight;
      else if ('magenWeight' in v) delete nextQ.magenWeight;
      r.questionnaires[code] = nextQ;
    });
    if (res.ok === false) return res;
    this.afterRulesEdit(res);
    return { ok: true };
  },

  afterRulesEdit(res) {
    this.toast(res.warnings && res.warnings.length ? `נשמר. ${res.warnings[0]}` : 'השאלון נשמר והזכאות חושבה מחדש', res.warnings && res.warnings.length ? 'warn' : 'ok');
    this.dirty.add('settings');
    this.schedule(() => { this.invalidateAll(); this.renderCalibration(); });
  },

  async cloudSave() {
    await this.syncCloudAccess();
  },
  async cloudPull() {
    if (!this.cloudService().url()) return this.toast('לא הוגדרה כתובת סנכרון ענן', 'warn');
    if (this.cloudService().status.kind !== 'idle' || this.cloudService().hasUnpublished()) return;
    const r = await this.cloudRefresh(() => this.cloudService().pullCloudState(), { cloudAccess: true, action: 'pull' });
    if (r === 'kept-local') this.toast('בוצעו שינויים בזמן המשיכה; הם נשמרו. יש לפתור את ההתנגשות לפני סנכרון.', 'warn');
    else if (r) this.toast(r === 'applied' ? 'הנתונים נטענו מהענן' : 'אין עדיין נתונים בענן', r === 'applied' ? 'ok' : 'info');
  },
  async _resolveCloudConflict(el, { fn, action, busyLabel, successMessage }) {
    const dialog = $('cloudConflict');
    const buttons = dialog ? [...dialog.querySelectorAll('[data-act="cloudResolveRemote"], [data-act="cloudResolveLocal"]')] : [];
    const target = el || buttons.find(b => b.dataset.act === (action === 'pull' ? 'cloudResolveRemote' : 'cloudResolveLocal'));
    const originalText = target ? target.textContent : '';
    const prevDisabled = buttons.map(b => b.disabled);
    buttons.forEach(b => { b.disabled = true; });
    if (target) target.textContent = busyLabel;
    try {
      const r = await this.cloudRefresh(fn, { cloudAccess: true, action });
      if (r === 'kept-local') {
        const validation = this.cloudService().status?.validation;
        this.toast(validation || 'הענן התעדכן שוב בינתיים — יש לבחור מחדש אם לטעון מהענן או לשמור את השינוי שלך.', 'warn');
      } else if (r) {
        if (dialog) dialog.hidden = true;
        this.toast(successMessage, 'ok');
      }
    } finally {
      buttons.forEach((b, i) => { b.disabled = prevDisabled[i]; });
      if (target) target.textContent = originalText;
    }
  },
  async cloudResolveRemote(el) {
    return RulesView._resolveCloudConflict.call(this, el, {
      fn: () => this.cloudService().pullCloudState({ force: true }),
      action: 'pull',
      busyLabel: 'טוען מהענן...',
      successMessage: 'הנתונים נטענו מהענן'
    });
  },
  async cloudResolveLocal(el) {
    return RulesView._resolveCloudConflict.call(this, el, {
      fn: () => this.cloudService().pushCloudState({ force: true }),
      action: 'force',
      busyLabel: 'שומר...',
      successMessage: 'השינויים נשמרו בענן'
    });
  },
  async cloudJoinLink(el) {
    try {
      await navigator.clipboard.writeText(this.cloudService().teamJoinLink());
      if (el && typeof UiMicro !== 'undefined') UiMicro.flashSent(el, 'הועתק ✓');
      this.toast('קישור המערכת הועתק.', 'ok');
    } catch (e) { this.toast(`העתקת הקישור נכשלה: ${e.message}`, 'error'); }
  },
  async backupExport() {
    try { await this.cloudService().exportBackup(); }
    catch (e) { this.toast(`ייצוא הגיבוי נכשל: ${e.message}`, 'error'); }
  },
  async cloudGoogleSignOut() {
    try { await this.cloudService().signOutGoogle(); }
    catch (error) { this.toast(`ההתנתקות נכשלה: ${error.message}`, 'error'); }
    this.renderSync();
    this.renderCloudCard();
  },
  async cloudWipeLocal() {
    if (!this.confirmAction('פעולה זו מנתקת את המחשב הזה בלבד ומוחקת ממנו את הנתונים, כדי שמשתמשים אחרים במחשב המשותף לא יוכלו לראות פרטי תלמידים.\n\nהנתונים של בית הספר בענן לא יימחקו ויישארו שמורים.\n\nשינויים שעדיין לא נשמרו בענן יאבדו, והדף ייטען מחדש. להמשיך?')) return;
    try { await this.cloudService().wipeLocalSession(); }
    catch (e) { this.toast(`מחיקת הנתונים המקומיים נכשלה: ${e.message}. הסנכרון נשאר חסום; יש לנסות למחוק שוב.`, 'error'); }
  },
  newYearOpen() {
    const cloud = this.cloudService();
    if (!cloud.isAdmin()) return this.toast('פעולה זו מותרת למנהל מערכת בלבד', 'error');
    this.openModal(`<div class="space-y-4" dir="rtl">
      <div class="flex items-center justify-between gap-2">
        <h3 class="text-lg font-bold text-[#8b1e24]">פתיחת שנה חדשה — איפוס נתונים שנתי</h3>
        <button type="button" class="btn btn-ghost btn-sm" data-act="closeModal" aria-label="סגירה">✕</button>
      </div>
      <div class="rounded-lg bg-[#fdf6f2] p-3 text-sm space-y-2 border border-[#ecc6b8]">
        <p class="font-semibold text-[#8b1e24]">מה יימחק:</p>
        <p class="text-xs text-slate-700">מצבת התלמידים, קבוצות הלימוד, ציונים וסדינים, התאמות, חריגי בגרות והערות מעקב, אישורי כיתות אם ודיווחי מחנכים, מעברי קבוצות, חריגי שיבוץ מאושרים ונדחים, והקרנות הנייד.</p>
        <p class="font-semibold text-[#355747] pt-1">מה יישמר:</p>
        <p class="text-xs text-slate-700">הרשאות המשתמשים (allowedUsers), כללי הבגרות וספר השאלונים (קונפיגורציה מערכתית).</p>
      </div>
      <label class="flex items-center gap-2 text-sm cursor-pointer">
        <input type="checkbox" id="newYearBackupCheck" checked>
        <span>הורד גיבוי מלא (JSON) למחשב לפני האיפוס</span>
      </label>
      <label class="block text-sm space-y-1">
        <span class="font-medium">לאישור סופי הקלידו בדיוק: <strong>שנה חדשה</strong></span>
        <input type="text" id="newYearConfirmInput" class="inp w-full" autocomplete="off" placeholder="שנה חדשה">
      </label>
      <div class="flex flex-wrap items-center gap-2 justify-end pt-2">
        <button type="button" class="btn btn-ghost btn-sm" data-act="closeModal">ביטול</button>
        <button type="button" id="newYearConfirmBtn" class="btn btn-danger btn-sm" data-act="newYearConfirm" disabled>אפס ופתח שנה חדשה</button>
      </div>
    </div>`, true);
    const input = $('newYearConfirmInput'), btn = $('newYearConfirmBtn');
    if (input && btn) {
      input.addEventListener('input', () => { btn.disabled = input.value.trim() !== 'שנה חדשה'; });
      input.focus();
    }
  },
  async newYearConfirm() {
    const cloud = this.cloudService(), input = $('newYearConfirmInput'), btn = $('newYearConfirmBtn');
    if (!cloud.isAdmin()) return this.toast('פעולה זו מותרת למנהל מערכת בלבד', 'error');
    if (!input || input.value.trim() !== 'שנה חדשה') return this.toast('יש להקליד "שנה חדשה" לאישור', 'warn');
    const wantBackup = Boolean($('newYearBackupCheck')?.checked);
    if (btn) { btn.disabled = true; btn.textContent = 'מגבה ומאפס...'; }
    try {
      if (wantBackup) {
        await cloud.exportBackup(`schoolDashboard-backup-${new Date().toISOString().slice(0, 10)}.json`);
      }
      // TODO(DocShare): לאחר איפוס שנה חדשה וטעינת מצבת השנה החדשה, יש להחליט במפורש אם לארכב מטלות ישנות ב-docShareAssignments ולסנכרן מחדש את docShareMeta/roster (לא מופעל אוטומטית בלי אישור).
      await cloud.resetForNewYear();
      this.closeModal();
      this.afterDataChange();
      this.toast('המערכת אופסה בהצלחה ומוכנה לייבוא מצבת השנה החדשה.', 'ok');
    } catch (e) {
      this.toast(`איפוס השנה החדשה נכשל: ${e.message}`, 'error');
      if (btn) { btn.disabled = input.value.trim() !== 'שנה חדשה'; btn.textContent = 'אפס ופתח שנה חדשה'; }
    }
  },
  calibAdd() { this.openCalibModal(null); },
  refCatalogUpload() {
    if (typeof this.requireEdit === 'function' && !this.requireEdit()) return;
    const input = $('refCatalogFileInput');
    if (input) input.click();
  },
  async handleReferenceCatalogFile(file) {
    if (!file) return;
    if (typeof this.requireEdit === 'function' && !this.requireEdit()) return;
    const parsed = await Parser.parseReferenceCatalogFile(file);
    if (!parsed || !parsed.ok) {
      this.toast((parsed && parsed.error) || 'קריאת קובץ הקטלוג נכשלה', 'error');
      return;
    }
    const current = Config.getReferenceCatalog();
    const hasCustom = current && current.source === 'custom';
    const dupNote = parsed.duplicates ? ` (${parsed.duplicates} כפילויות אוחדו)` : '';
    const label = parsed.fileName || file.name || 'הקובץ החדש';
    const msg = hasCustom
      ? `נמצאו ${parsed.count} שאלונים בקובץ "${label}"${dupNote}. להחליף את קטלוג הייחוס הקיים? חוקי המחזור ושכבות היעד לא ישתנו.`
      : `נמצאו ${parsed.count} שאלונים בקובץ "${label}"${dupNote}. לשמור כקטלוג ייחוס חדש? חוקי המחזור ושכבות היעד לא ישתנו.`;
    if (!this.confirmAction(msg)) return;
    const res = Config.setReferenceCatalog(parsed);
    if (!res || res.ok === false) {
      this.toast((res && res.error) || 'שמירת קטלוג הייחוס נכשלה', 'error');
      return;
    }
    this.renderCalibration();
    if (typeof UiMicro !== 'undefined' && typeof UiMicro.flashSent === 'function') {
      UiMicro.flashSent($('refCatalogUploadBtn'), 'הקטלוג עודכן ✓', 1800);
    }
    this.toast(`קטלוג הייחוס עודכן (${res.catalog.count} שאלונים)`, 'ok');
  },
  refCatalogReset() {
    if (typeof this.requireEdit === 'function' && !this.requireEdit()) return;
    if (!this.confirmAction('למחוק את קובץ הקטלוג שהועלה ולשחזר למילון הייחוס המובנה?')) return;
    const res = Config.resetReferenceCatalog();
    if (!res || res.ok === false) {
      this.toast((res && res.error) || 'שחזור הקטלוג נכשל', 'error');
      return;
    }
    this.renderCalibration();
    this.toast('קטלוג הייחוס שוחזר לברירת המחדל', 'ok');
  },
  calibAssign(el) { const u = this._calibUnk[Number(el.dataset.i)]; if (u) this.openCalibModal(null, { code: u.code, name: u.subject }); },
  calibEdit(el) { const r = this._calibRows[Number(el.dataset.i)]; if (r) this.openCalibModal(r); },
  calibDelete(el) {
    const row = this._calibRows[Number(el.dataset.i)];
    if (!row || !this.confirmAction(`למחוק את הסמל ${row.code} מ-${row.group}?`)) return;
    const res = Config.updateRules(r => {
      this.calibDetach(r, row.code);
      if (r.questionnaires) delete r.questionnaires[row.code];
    });
    if (res.ok === false) return this.toast(res.error, 'error');
    this.afterRulesEdit(res);
  },
  settingsView(el) { this.state.settingsView = el.dataset.view; this.renderSettingsNav(); },
  ovPick(el) { this.ovSelect(el.dataset.tz); this.ovCloseResults(); },
  ovSave() {
    const tz = this.ovTz;
    if (!tz) return this.toast('יש לבחור חניך מהרשימה', 'warn');
    const home = $('ovHomeroom').value === 'other' ? $('ovOtherHomeroom').value.trim() : $('ovHomeroom').value;
    if ($('ovHomeroom').value === 'other' && !home) return this.toast('יש להזין כיתת אם חדשה', 'warn');
    const res = Config.setRosterOverride(tz, {
      grade: $('ovGrade').value, homeroom: home, track: $('ovTrack').value,
      hidden: $('ovHidden').checked, note: $('ovNote').value, name: $('ovName').value
    });
    if (res.ok === false) return this.toast(res.error || 'שמירת השינוי הידני נכשלה', 'error');
    ['overrideTraineeSearch', 'ovGrade', 'ovHomeroom', 'ovOtherHomeroom', 'ovTrack', 'ovNote', 'ovName'].forEach(id => setVal(id, ''));
    $('ovOtherHomeroom').classList.add('hidden');
    setChecked('ovHidden', false);
    this.ovTz = '';
    this.toast(res.removed ? 'השינוי הידני זהה לשיוך שבקובץ ולכן לא נשמר' : 'השינוי הידני נשמר והופעל בכל המסכים', res.removed ? 'info' : 'ok');
    this.afterDataChange();
  },
  classRoster(el) { this.openClassRoster(el.dataset.class); },
  ovRemove(el) {
    const res = Config.removeRosterOverride(el.dataset.tz);
    if (res.ok === false) return this.toast(res.error || 'ביטול השינוי הידני נכשל', 'error');
    this.toast('השינוי הידני בוטל – חזר השיוך שבקובץ', 'ok');
    this.afterDataChange();
  },
  ovClearAll() {
    const count = Object.keys(Config.getRosterOverrides()).length;
    if (!count || !this.confirmAction(`לבטל את כל ${count} שינויי השיוך הידניים הפעילים?`)) return;
    const res = Config.clearRosterOverrides();
    if (res.ok === false) return this.toast(res.error || 'ביטול השינויים הידניים נכשל', 'error');
    this.toast('כל השינויים הידניים בוטלו – חזרו השיוכים שבקובץ', 'ok');
    this.afterDataChange();
  },
  rulesTab(el) { this.state.rulesTab = el.dataset.sub; this.renderRulesDrawer(); },
  cohortEdit(el) {
    const nextId = el.dataset.id;
    if (draftDirty && nextId !== draftCohortId) {
      if (typeof this.toast === 'function') this.toast('יש שינויים שלא נשמרו — שמור והחל או בטל שינויים לפני מעבר מחזור', 'warn');
      return;
    }
    Config.setActiveCohort(nextId);
    resetDraft();
    ['settings'].forEach(t => this.dirty.add(t));
    this.renderTab('settings');
  },
  rulesDraftSave() {
    if (typeof this.requireEdit === 'function' && !this.requireEdit()) return;
    if (!draftRules) return;
    const res = Config.setRules(draftRules);
    if (res && res.ok === false) {
      if (typeof this.toast === 'function') this.toast(res.error || 'שמירת החוקים נכשלה', 'error');
      return res;
    }
    resetDraft();
    if (typeof this.toast === 'function') this.toast('חוקי הבגרות נשמרו והוחלו', 'ok');
    if (typeof this.renderRulesDrawer === 'function') this.renderRulesDrawer();
    return res;
  },
  rulesDraftDiscard() {
    resetDraft();
    if (typeof this.renderRulesDrawer === 'function') this.renderRulesDrawer();
    if (typeof this.toast === 'function') this.toast('השינויים בוטלו', 'info');
  },
  cohortCopy() {
    const to = Config.getActiveCohortId();
    const others = Object.values(Config.getCohortProfiles()).filter(c => c.id !== to);
    if (!others.length) return this.toast('אין מחזור אחר להעתיק ממנו', 'warn');
    this.formModal(`העתקת חוקים אל ${this.cohortName(to)}`, [
      { key: 'from', label: 'העתק חוקים ממחזור', type: 'select', value: others[0].id, options: others.map(c => ({ value: c.id, label: c.name })) }
    ], v => {
      if (!this.confirmAction(`כל חוקי הבגרות והשאלונים של ${this.cohortName(to)} יוחלפו בעותק של ${this.cohortName(v.from)}. להמשיך?`)) return { ok: false, error: 'ההעתקה בוטלה' };
      const res = Config.copyCohortRules(v.from, to);
      if (res.ok !== false) this.toast(`החוקים הועתקו מ-${this.cohortName(v.from)}`, 'ok');
      return res;
    }, 'העתקה');
  },
  cohortAdd() {
    const from = Config.getActiveCohortId();
    this.formModal('הוספת מחזור חדש', [
      { key: 'name', label: 'שם המחזור', placeholder: 'מחזור ח\' (תש"צ)' }
    ], v => {
      const res = Config.addCohort(v.name, from);
      if (res.ok) {
        Config.setActiveCohort(res.id);
        this.toast(`נוסף ${v.name.trim()} כעותק של ${this.cohortName(from)}. אפשר לשייך אליו שכבה בראש המסך.`, 'ok');
      }
      return res;
    }, 'הוספה');
  },
  ruleRemove(el) {
    const r = ensureDraft();
    const list = draftClauseList(r, el.dataset.kind);
    const i = list.findIndex(x => x.id === el.dataset.id);
    const c = i >= 0 ? list[i] : null;
    if (c && this.confirmAction(`להסיר את "${c.name}" מכללי הזכאות?`)) {
      list.splice(i, 1);
      markDraftDirty();
      this.renderRulesDrawer();
    }
  },
  compAdd(el) {
    if (typeof this.requireEdit === 'function' && !this.requireEdit()) return;
    const { kind, id, level } = el.dataset;
    const isMajor = kind === 'major';
    const r = ensureDraft();
    const lookupRef = code => (typeof Config.lookupReferenceQuestionnaire === 'function' ? Config.lookupReferenceQuestionnaire(code) : null);
    const formatRefHint = ref => {
      if (!ref) return '';
      const src = ref.source === 'custom' ? 'קטלוג שהועלה' : 'ברירת מחדל';
      const parts = [
        ref.name,
        ref.weight != null ? `משקל ${ref.weight}%` : '',
        ref.internal === true ? 'פנימי' : ref.internal === false ? 'חיצוני' : '',
        ref.magenWeight != null ? `מגן ${ref.magenWeight}%` : ''
      ].filter(Boolean);
      return `✓ נמצא במילון הייחוס (${src}): ${parts.join(' · ')}`;
    };
    const appendDraftComp = payload => {
      const dr = ensureDraft();
      const list = draftCompList(dr, kind, id, level);
      if (!list) return { ok: false, error: 'סעיף לא נמצא' };
      const item = { enabled: true, ...payload };
      if (item.expectedGrade) {
        const g = normDraftGrade(item.expectedGrade);
        if (g) { item.expectedGrade = g; syncDraftExpectedGrade(dr, item.codes, g); }
        else delete item.expectedGrade;
      }
      list.push(item);
      if (kind === 'major') {
        const major = draftClauseList(dr, 'major').find(x => x && x.id === id);
        syncDraftMajorCodes(major);
      }
      if ('magenWeight' in payload) syncDraftMagen(dr, item.codes, item.magenWeight);
      markDraftDirty();
      if (typeof this.renderRulesDrawer === 'function') this.renderRulesDrawer();
      return { ok: true };
    };
    if (!isMajor) {
      this.formModal('הוספת שאלון', [
        { key: 'codes', label: 'סמלי שאלון (חלופיים, מופרדים בפסיקים)' },
        { key: 'weight', label: 'משקל (%)', type: 'number', value: 0 },
        { key: 'internal', label: 'רכיב', type: 'select', value: '', options: [{ value: '', label: 'בחינה חיצונית' }, { value: '1', label: 'הערכה פנימית' }] },
        { key: 'label', label: 'תיאור (אופציונלי)' }
      ], v => {
        const codes = String(v.codes || '').split(',').map(x => x.trim()).filter(Boolean);
        if (!codes.length) return { ok: false, error: 'נדרש סמל שאלון' };
        return appendDraftComp({ codes, weight: Number(v.weight), internal: v.internal === '1', label: String(v.label || '').trim() });
      });
      if (typeof document !== 'undefined' && document.querySelector) {
        const modal = $('modalBody') || document;
        const codesEl = modal.querySelector('[data-f="codes"]');
        const weightEl = modal.querySelector('[data-f="weight"]');
        const intEl = modal.querySelector('[data-f="internal"]');
        const labelEl = modal.querySelector('[data-f="label"]');
        const touched = { label: false, weight: false, internal: false };
        if (labelEl) labelEl.addEventListener('input', () => { touched.label = true; });
        if (weightEl) weightEl.addEventListener('input', () => { touched.weight = true; });
        if (intEl) intEl.addEventListener('change', () => { touched.internal = true; });
        if (codesEl) {
          const applyRef = () => {
            const first = String(codesEl.value || '').split(',')[0].trim();
            const ref = first ? lookupRef(first) : null;
            if (!ref) return;
            if (labelEl && !touched.label && ref.name) labelEl.value = ref.name;
            if (weightEl && !touched.weight && ref.weight != null) weightEl.value = String(ref.weight);
            if (intEl && !touched.internal && ref.internal !== null) intEl.value = ref.internal ? '1' : '';
          };
          codesEl.addEventListener('input', applyRef);
          codesEl.addEventListener('change', applyRef);
        }
      }
      return;
    }
    const clause = (r.majors || []).find(x => x.id === id);
    const existing = clause ? (clause.components || []) : [];
    const curSum = existing.filter(c => c && c.enabled !== false && c.optional !== true).reduce((sum, c) => sum + (Number(c.weight) || 0), 0);
    const defaultWeight = Math.max(0, Math.min(100, Math.round(100 - curSum)));
    const defaultGrade = (clause && clause.expectedGrade) || 'יב';
    const defaultMagen = Config.magenWeight(null, r);
    const GRADE_OPTS = ['י', 'יא', 'יב'];
    this.formCtx = {
      onSubmit: v => {
        const codes = String(v.codes || '').split(',').map(x => x.trim()).filter(Boolean);
        if (!codes.length) return { ok: false, error: 'יש להזין סמל שאלון אחד לפחות' };
        const optional = v.optional === true || v.optional === '1';
        const extraUnits = optional ? Number(v.extraUnits) : undefined;
        if (optional && !(isFinite(extraUnits) && extraUnits >= 1 && extraUnits <= 10)) {
          return { ok: false, error: 'יח"ל נוספות להרחבה חייבות להיות בין 1 ל-10' };
        }
        const weight = optional ? 0 : Number(v.weight);
        if (!optional && !(isFinite(weight) && weight >= 0 && weight <= 100)) {
          return { ok: false, error: 'משקל הרכיב חייב להיות בין 0 ל-100' };
        }
        const internal = v.internal === '1';
        const rawMagen = String(v.magenWeight ?? '').trim();
        const magenVal = internal || rawMagen === '' ? null : Number(rawMagen);
        if (magenVal !== null && !(isFinite(magenVal) && magenVal >= 0 && magenVal <= 100)) {
          return { ok: false, error: 'משקל המגן חייב להיות בין 0 ל-100' };
        }
        const label = String(v.name || '').trim();
        const payload = {
          codes,
          weight,
          internal,
          expectedGrade: v.expectedGrade || defaultGrade,
          name: label || codes[0],
          ...(magenVal !== null ? { magenWeight: magenVal } : {}),
          ...(optional ? { optional: true, extraUnits } : {})
        };
        const res = appendDraftComp(payload);
        if (res && res.ok !== false && label) {
          const dr = ensureDraft();
          dr.questionnaires = dr.questionnaires || {};
          codes.forEach(code => {
            if (!dr.questionnaires[code] || !dr.questionnaires[code].name) {
              dr.questionnaires[code] = { ...(dr.questionnaires[code] || { expectedGrade: payload.expectedGrade }), name: label };
            }
          });
        }
        return res;
      }
    };
    this.openModal(`
      <h3 class="text-lg font-semibold mb-3">הוספת רכיב למגמה: ${E(clause ? clause.name : '')}</h3>
      <div class="grid gap-3 text-sm">
        <label class="flex flex-col gap-1">סמלי שאלון (חלופיים, מופרדים בפסיקים)<input class="inp font-mono" dir="ltr" data-f="codes" placeholder="למשל 36361"></label>
        <div id="compAddRefHint" class="text-xs text-[#355747]" hidden></div>
        <label class="flex flex-col gap-1">שם הרכיב<input class="inp" data-f="name" placeholder="למשל בחינה חיצונית / פרויקט"></label>
        <div class="grid grid-cols-3 gap-3">
          <label class="flex flex-col gap-1" id="compAddWeightWrap">משקל (%)<input class="inp" type="number" min="0" max="100" dir="ltr" data-f="weight" value="${E(defaultWeight)}"></label>
          <label class="flex flex-col gap-1">סוג רכיב<select class="inp" data-f="internal"><option value="">בחינה חיצונית</option><option value="1">הערכה פנימית</option></select></label>
          <label class="flex flex-col gap-1" id="compAddMagenWrap">משקל מגן (%)<input class="inp" type="number" min="0" max="100" dir="ltr" placeholder="${E(defaultMagen)}" data-f="magenWeight" value=""></label>
        </div>
        <label class="flex flex-col gap-1">שכבת יעד<select class="inp" data-f="expectedGrade">${GRADE_OPTS.map(g => `<option value="${g}" ${defaultGrade === g ? 'selected' : ''}>${Util.gl(g)}</option>`).join('')}</select></label>
        <div class="rounded-lg border border-slate-200 bg-slate-50 p-2.5 space-y-2">
          <label class="flex items-center gap-2 text-xs font-medium cursor-pointer"><input type="checkbox" class="w-4 h-4" data-f="optional" id="compAddOptional">הרחבה אופציונלית (+יח"ל מעל בסיס שלם)</label>
          <div id="compAddExtraWrap" class="flex items-center gap-2 text-xs" hidden>
            <label class="flex items-center gap-2">יח"ל נוספות<input class="inp sd-major-units" type="number" min="1" max="10" dir="ltr" data-f="extraUnits" value="5"></label>
            <span class="text-slate-500">אינו נכנס למכנה ה-100% של מגמת הבסיס</span>
          </div>
        </div>
      </div>
      <div id="formErr" class="text-sm text-red-600 mt-2" role="alert"></div>
      <div class="flex gap-2 mt-4"><button type="button" class="btn btn-primary" data-act="formSubmit">הוספה</button><button type="button" class="btn btn-ghost" data-act="closeModal">ביטול</button></div>`);
    if (typeof document !== 'undefined' && document.querySelector) {
      const modal = $('modalBody') || document;
      const codesEl = modal.querySelector('[data-f="codes"]');
      const nameEl = modal.querySelector('[data-f="name"]');
      const weightEl = modal.querySelector('[data-f="weight"]');
      const magenEl = modal.querySelector('[data-f="magenWeight"]');
      const intEl = modal.querySelector('[data-f="internal"]');
      const optEl = modal.querySelector('[data-f="optional"]');
      const extraWrap = $('compAddExtraWrap');
      const weightWrap = $('compAddWeightWrap');
      const magenWrap = $('compAddMagenWrap');
      const hintEl = $('compAddRefHint');
      const touched = { name: false, weight: false, magen: false, internal: false };
      if (nameEl) nameEl.addEventListener('input', () => { touched.name = true; });
      if (weightEl) weightEl.addEventListener('input', () => { touched.weight = true; });
      if (magenEl) magenEl.addEventListener('input', () => { touched.magen = true; });
      const syncMagenState = () => {
        const isInt = intEl && intEl.value === '1';
        if (magenEl) magenEl.disabled = !!isInt;
        if (magenWrap) magenWrap.classList.toggle('opacity-50', !!isInt);
      };
      if (intEl) intEl.addEventListener('change', () => { touched.internal = true; syncMagenState(); });
      if (optEl) optEl.addEventListener('change', () => {
        const on = !!optEl.checked;
        if (extraWrap) extraWrap.hidden = !on;
        if (weightEl) weightEl.disabled = on;
        if (weightWrap) weightWrap.classList.toggle('opacity-50', on);
      });
      if (codesEl) {
        const applyRef = () => {
          const first = String(codesEl.value || '').split(',')[0].trim();
          const ref = first ? lookupRef(first) : null;
          if (hintEl) {
            hintEl.textContent = formatRefHint(ref);
            hintEl.hidden = !ref;
          }
          if (!ref) return;
          if (nameEl && !touched.name && ref.name) nameEl.value = ref.name;
          if (weightEl && !touched.weight && !(optEl && optEl.checked) && ref.weight != null) weightEl.value = String(ref.weight);
          if (magenEl && !touched.magen && ref.magenWeight != null) magenEl.value = String(ref.magenWeight);
          if (intEl && !touched.internal && ref.internal !== null) {
            intEl.value = ref.internal ? '1' : '';
            syncMagenState();
          }
        };
        codesEl.addEventListener('input', applyRef);
        codesEl.addEventListener('change', applyRef);
        if (codesEl.focus) codesEl.focus();
      }
    }
  },
  compRemove(el) {
    const { kind, id, level } = el.dataset;
    const r = ensureDraft();
    const list = draftCompList(r, kind, id, level);
    if (list) list.splice(+el.dataset.i, 1);
    if (kind === 'major') {
      syncDraftMajorCodes(draftClauseList(r, 'major').find(x => x && x.id === id));
    }
    markDraftDirty();
    if (typeof this.renderRulesDrawer === 'function') this.renderRulesDrawer();
  },
  qRemove(el) {
    const r = ensureDraft();
    if (r.questionnaires && el.dataset.code in r.questionnaires) {
      delete r.questionnaires[el.dataset.code];
      markDraftDirty();
      if (typeof this.renderRulesDrawer === 'function') this.renderRulesDrawer();
    }
  },
  deleteRoster() {
    if (!this.confirmAction('למחוק את מצבת החניכים? כל הפאנלים יתרוקנו עד לטעינת מצבת חדשה.')) return;
    const res = Config.clearRoster();
    if (res && res.ok === false) return this.toast(res.error, 'error');
    Config.setRosterCleared(true);
    this.rosterReport = null;
    this.afterDataChange();
  },
  gradeCohort(el) {
    const res = Config.setGradeCohort(el.dataset.grade, el.value);
    if (res.ok === false) this.toast(res.error, 'error');
    else this.toast(`שכבת ${Util.gl(Util.GRADE_KEYS.find(k => String(Util.ord(k)) === el.dataset.grade))} נבדקת כעת לפי ${this.cohortName(el.value)}`, 'ok');
    this.renderRulesDrawer();
  },
  showSavedBadge(el) {
    const scope = (el && el.closest && el.closest('[data-comp-block]')) || (typeof document !== 'undefined' && document.getElementById ? document.getElementById('rulesCore') : null);
    const badge = scope && scope.querySelector ? scope.querySelector('[data-saved-badge]') : null;
    if (!badge || !badge.classList) return;
    badge.classList.add('is-visible');
    if (savedBadgeTimer) { clearTimeout(savedBadgeTimer); savedBadgeTimer = null; }
    if (typeof setTimeout === 'function') {
      savedBadgeTimer = setTimeout(() => {
        savedBadgeTimer = null;
        if (badge.classList) badge.classList.remove('is-visible');
      }, 1800);
    }
  },
  compEnabled(el) {
    mutateDraftComp(el, { enabled: el.checked });
    const row = el.closest && el.closest('.q-row');
    if (row && row.classList) row.classList.toggle('opacity-50', !el.checked);
    RulesView.updateCompBlockBar.call(this, el);
  },
  compCodes(el) {
    mutateDraftComp(el, { codes: el.value.split(',').map(x => x.trim()).filter(Boolean) });
  },
  magenSplitMeta,
  computeWeightBreakdown,
  updateCompBlockBar(el) {
    if (!el || !el.closest) return null;
    const block = el.closest('[data-comp-block]');
    if (!block) return null;
    const defaultMagen = block.dataset.defaultMagen ?? '30';
    const rows = block.querySelectorAll ? [...block.querySelectorAll('.q-row')] : [];
    const items = rows.map(row => {
      const enabledEl = row.querySelector('[data-chg="compEnabled"]');
      const optEl = row.querySelector('[data-chg="compOptional"]');
      const intEl = row.querySelector('[data-chg="compInternal"]');
      const weightEl = row.querySelector('[data-chg="compWeight"]');
      const magenEl = row.querySelector('[data-chg="compMagen"]');
      const isOptional = optEl ? !!optEl.checked : (row.dataset && row.dataset.optional === '1');
      const isInternal = intEl ? (intEl.value === '1' || intEl.checked === true) : (row.dataset && row.dataset.internal === '1');
      return {
        enabled: enabledEl ? enabledEl.checked !== false : true,
        optional: isOptional,
        weight: weightEl ? weightEl.value : 0,
        magenWeight: magenEl ? magenEl.value : null,
        internal: isInternal
      };
    });
    const breakdown = computeWeightBreakdown(items, defaultMagen);
    const bar = block.querySelector('[data-weight-bar]');
    if (bar) {
      if (bar.setAttribute) bar.setAttribute('aria-label', breakdown.ariaLabel);
      const setSeg = (seg, w, text, title) => {
        const node = bar.querySelector(`[data-seg="${seg}"]`);
        if (!node) return;
        if (node.style) node.style.width = `${w}%`;
        node.textContent = text;
        node.title = title;
      };
      setSeg('exam', breakdown.examWidth, breakdown.examText, breakdown.examTitle);
      setSeg('magen', breakdown.magenWidth, breakdown.magenText, breakdown.magenTitle);
      setSeg('internal', breakdown.internalWidth, breakdown.internalText, breakdown.internalTitle);
    }
    const totalEl = block.querySelector('[data-weight-total]');
    if (totalEl) {
      totalEl.textContent = breakdown.totalText;
      totalEl.className = `text-xs ${breakdown.isOk ? 'sd-weight-ok' : 'sd-weight-warning'}`;
    }
    return breakdown;
  },
  updateMagenComplement(el) {
    if (!el || !el.closest) return;
    const row = el.closest('.q-row');
    if (row) {
      const group = row.querySelector('[data-magen-group]');
      if (group) {
        const magenInput = group.querySelector('[data-chg="compMagen"]');
        const weightInput = row.querySelector('[data-chg="compWeight"]');
        const rawMagen = magenInput ? String(magenInput.value ?? '').trim() : '';
        const defaultMagen = group.dataset.defaultMagen ?? '30';
        const magenVal = rawMagen === '' ? defaultMagen : rawMagen;
        const compWeight = weightInput ? weightInput.value : (group.dataset.compWeight ?? '0');
        const split = magenSplitMeta(magenVal, compWeight);
        group.dataset.compWeight = String(split.weight);
        group.title = split.title;
      }
    }
    RulesView.updateCompBlockBar.call(this, el);
  },
  scheduleCompCommit(el, patch, delayMs = 350) {
    if (!el || !el.dataset) return;
    const key = `${el.dataset.kind || ''}|${el.dataset.id || ''}|${el.dataset.level || ''}|${el.dataset.i || ''}`;
    const prev = pendingCompPatches.get(key);
    pendingCompPatches.set(key, {
      el,
      ctx: this,
      patch: { ...(prev ? prev.patch : {}), ...patch }
    });
    if (compSaveTimer) { clearTimeout(compSaveTimer); compSaveTimer = null; }
    compSaveTimer = setTimeout(() => {
      compSaveTimer = null;
      RulesView.flushPendingCompSaves.call(this);
    }, delayMs);
  },
  flushPendingCompSaves() {
    if (compSaveTimer) { clearTimeout(compSaveTimer); compSaveTimer = null; }
    if (!pendingCompPatches.size) return;
    const entries = [...pendingCompPatches.values()];
    pendingCompPatches.clear();
    entries.forEach(({ el, ctx, patch }) => {
      const target = ctx && typeof ctx.patchComp === 'function' ? ctx : this;
      if (target && typeof target.patchComp === 'function') {
        target.patchComp(el, patch);
        RulesView.showSavedBadge(el);
      }
    });
  },
  handleCompNumInput(el) {
    if (!el || !el.dataset) return;
    RulesView.updateMagenComplement.call(this, el);
    if (el.dataset.chg === 'compWeight') {
      const v = String(el.value ?? '').trim();
      const n = Number(v);
      if (v !== '' && isFinite(n) && n >= 0 && n <= 100) mutateDraftComp(el, { weight: n });
    } else if (el.dataset.chg === 'compMagen') {
      const v = String(el.value ?? '').trim();
      const n = Number(v);
      if (v === '') mutateDraftComp(el, { magenWeight: null });
      else if (isFinite(n) && n >= 0 && n <= 100) mutateDraftComp(el, { magenWeight: n });
    }
  },
  compWeight(el) {
    RulesView.handleCompNumInput.call(this, el);
  },
  compGrade(el) {
    mutateDraftComp(el, { expectedGrade: el.value });
    if (typeof this.renderRulesDrawer === 'function') this.renderRulesDrawer();
  },
  compName(el) {
    mutateDraftComp(el, { name: String(el.value || '').trim() });
  },
  compInternal(el) {
    const isInternal = el.value === '1' || el.checked === true;
    mutateDraftComp(el, { internal: isInternal });
    if (typeof this.renderRulesDrawer === 'function') this.renderRulesDrawer();
  },
  compOptional(el) {
    const { id, i } = (el && el.dataset) || {};
    const isOptional = !!el.checked;
    const m = (ensureDraft().majors || []).find(x => x.id === id);
    const cur = m && Array.isArray(m.components) ? m.components[+i] : null;
    const patch = isOptional
      ? { optional: true, extraUnits: (cur && Number(cur.extraUnits) >= 1) ? Number(cur.extraUnits) : 5, weight: 0 }
      : { optional: false };
    mutateDraftComp(el, patch);
    if (typeof this.renderRulesDrawer === 'function') this.renderRulesDrawer();
  },
  compExtraUnits(el) {
    const n = Number(String(el.value ?? '').trim());
    if (!(isFinite(n) && n >= 1 && n <= 10)) {
      if (typeof this.toast === 'function') this.toast('יח"ל נוספות חייבות להיות בין 1 ל-10', 'error');
      return;
    }
    mutateDraftComp(el, { optional: true, extraUnits: Math.round(n) });
    const row = el.closest && el.closest('.q-row');
    const badge = row && row.querySelector && row.querySelector('[data-opt-badge]');
    if (badge) badge.textContent = `+${Math.round(n)} יח"ל מעל בסיס שלם`;
  },
  clauseUnits(el) {
    const n = Number(String(el.value ?? '').trim());
    if (!(isFinite(n) && n >= 1 && n <= 10)) {
      if (typeof this.toast === 'function') this.toast('יח"ל בסיס חייבות להיות בין 1 ל-10', 'error');
      return;
    }
    const c = draftClauseList(ensureDraft(), el.dataset.kind).find(x => x && x.id === el.dataset.id);
    if (c) { c.units = Math.round(n); markDraftDirty(); }
  },
  clauseMajorNames(el) {
    const c = draftClauseList(ensureDraft(), el.dataset.kind).find(x => x && x.id === el.dataset.id);
    if (c) { c.majorNames = el.value.split(',').map(x => x.trim()).filter(Boolean); markDraftDirty(); }
  },
  /* ריק = מחיקת הדריסה וירושת ברירת המחדל של המחזור; נשמר בטיוטה בזיכרון בלבד עד "שמור והחל" */
  compMagen(el) {
    const v = String(el.value ?? '').trim(), n = Number(v);
    if (v !== '' && !(isFinite(n) && n >= 0 && n <= 100)) { if (typeof this.toast === 'function') this.toast('משקל המגן חייב להיות בין 0 ל-100', 'error'); return; }
    RulesView.handleCompNumInput.call(this, el);
  },
  ruleToggle(el) {
    const c = draftClauseList(ensureDraft(), el.dataset.kind).find(x => x && x.id === el.dataset.id);
    if (c) {
      c.enabled = c.enabled === false;
      const card = el.closest && el.closest('.sd-major-card, .border');
      if (card && card.classList) card.classList.toggle('opacity-60', c.enabled === false);
      markDraftDirty();
    }
  },
  clauseCodes(el) {
    const c = draftClauseList(ensureDraft(), el.dataset.kind).find(x => x && x.id === el.dataset.id);
    if (c) {
      c.codes = String(el.value || '').split(',').map(x => normDraftCode(x)).filter(Boolean);
      markDraftDirty();
    }
  },
  clauseKeywords(el) {
    const c = draftClauseList(ensureDraft(), el.dataset.kind).find(x => x && x.id === el.dataset.id);
    if (c) { c.keywords = el.value.split(',').map(x => x.trim()).filter(Boolean); markDraftDirty(); }
  },
  internalGrade(el) {
    const c = draftClauseList(ensureDraft(), 'internal').find(x => x && x.id === el.dataset.id);
    if (c) { c.expectedGrade = el.value; markDraftDirty(); }
  },
  clauseGrade(el) {
    const { kind, id } = (el && el.dataset) || {};
    const c = draftClauseList(ensureDraft(), kind).find(x => x && x.id === id);
    if (c) {
      c.expectedGrade = el.value;
      markDraftDirty();
      if (typeof this.renderRulesDrawer === 'function') this.renderRulesDrawer();
    }
  },
  gateToggle(el) {
    const r = ensureDraft();
    r.gates = r.gates || {};
    if (r.gates[el.dataset.gate]) { r.gates[el.dataset.gate].enabled = !!el.checked; markDraftDirty(); }
  },
  gateUnits(el) {
    const r = ensureDraft();
    r.gates = r.gates || {};
    r.gates.major = r.gates.major || {};
    r.gates.major.requiredUnits = Math.max(1, Math.min(5, Number(el.value) || 5));
    markDraftDirty();
  },
  qName(el) {
    const r = ensureDraft();
    r.questionnaires = r.questionnaires || {};
    const code = el.dataset.code;
    if (code) {
      r.questionnaires[code] = { ...(r.questionnaires[code] || { expectedGrade: 'יב' }), name: el.value.trim() };
      markDraftDirty();
    }
  },
  qGrade(el) {
    const r = ensureDraft();
    r.questionnaires = r.questionnaires || {};
    el.dataset.code.split(',').filter(Boolean).forEach(code => {
      r.questionnaires[code] = { ...(r.questionnaires[code] || { name: '' }), expectedGrade: el.value };
    });
    markDraftDirty();
  },
  specialEd(el) {
    const res = Config.setSpecialEdClass(el.dataset.class, el.checked);
    if (res.ok === false) { this.afterClassSettingChange(); return this.toast(res.error || 'שמירת ההגדרה נכשלה', 'error'); }
    this.afterClassSettingChange();
    this.toast(el.checked ? `כיתה ${el.dataset.class}: חניכיה במסלול חנ"מ` : `כיתה ${el.dataset.class}: הוסרה ממסלול חנ"מ`, 'ok');
  },
  classMove(el) {
    let home = el.value;
    if (home === 'other') home = (this.promptAction('הקלידו כיתת אם חדשה (למשל יא3)') || '').trim();
    if (!home) return this.openClassRoster(el.dataset.class);
    const patch = { grade: Util.parseClass('', home).gradeKey, homeroom: home };
    this.classRosterApply(el.dataset.tz, el.dataset.class, patch, `החניך הועבר לכיתה ${home}`);
  },
  classTrack(el) {
    this.classRosterApply(el.dataset.tz, el.dataset.class, { track: el.value }, `המסלול עודכן: ${el.value}`);
  },
  renderDataTools(DATASETS) {
    const sadinGrades = new Map(), roster = Config.rosterMap();
    Config.getRows('sadinData').forEach(r => {
      const grade = r.gradeKey || (roster.get(r.tz) || {}).grade;
      if (!Util.GRADE_KEYS.includes(grade)) return;
      if (!sadinGrades.has(grade)) sadinGrades.set(grade, new Set());
      if (r.tz) sadinGrades.get(grade).add(r.tz);
    });
    const card = key => {
      const dataset = Config.getDataset(key), loaded = !!dataset;
      const files = dataset && dataset.files ? dataset.files.length : loaded && dataset.fileName ? 1 : 0;
      const perGrade = key === 'sadinData'
        ? Util.GRADE_KEYS.filter(g => sadinGrades.has(g)).map(g =>
          `<button type="button" class="btn btn-ghost btn-sm w-full justify-between" data-act="clearSadinGrade" data-grade="${E(g)}" title="הסרת שורות סדין של שכבה ${E(Util.gl(g))}">הסרת שכבה ${E(Util.gl(g))} (${sadinGrades.get(g).size}) ×</button>`).join('')
        : '';
      return `<section class="card p-4 sd-source-card">
        <div class="flex items-center justify-between gap-2"><h3 class="font-semibold">${E(DATASETS[key].title)}</h3>
          <details class="sd-kebab"><summary class="btn btn-ghost btn-sm" aria-label="${E(`פעולות ${DATASETS[key].title}`)}">⋯</summary>
            <div class="sd-kebab-menu">
              <button type="button" class="btn btn-ghost btn-sm w-full" data-act="remap" data-key="${E(key)}">מיפוי עמודות</button>
              ${perGrade}
              <button type="button" class="btn btn-danger btn-sm w-full" data-act="clearPanel" data-key="${E(key)}" ${loaded ? '' : 'disabled'}>ניקוי נתונים</button>
            </div>
          </details>
        </div>
        <div data-fresh-bar="${key}" role="status"></div>
        <div class="text-xs text-slate-500">${loaded ? `${Config.getRows(key).length} שורות · ${files} קבצים` : 'טרם נטענו נתונים'}</div>
        <div class="flex flex-wrap gap-1">${this.coverageHtml(key)}</div>
      </section>`;
    };
    setHtml('dataTools', Object.keys(DATASETS).map(card).join(''));
    Object.keys(DATASETS).forEach(key => {
      document.querySelectorAll(`#dataTools [data-fresh-bar="${key}"]`).forEach(el => { el.innerHTML = this.freshBarHtml(key); });
    });
  },

  async clearPanel(el, DATASETS) {
    const key = el.dataset.key, ds = DATASETS[key];
    if (!ds || !this.confirmAction(`למחוק את כל נתוני "${ds.title}" (כל השכבות)? המצבת וההגדרות יישמרו.`)) return;
    try { await Config.clearDataset(key); }
    catch (err) { return this.toast(`מחיקת הנתונים נכשלה: ${err.message}`, 'error'); }
    this.afterDataChange();
    this.toast(`נתוני "${ds.title}" נוקו`, 'ok');
  },
  async clearSadinGrade(el) {
    const grade = el.dataset.grade;
    if (!this.confirmAction(`למחוק את שורות הסדין של שכבה ${Util.gl(grade)}? שורות ללא שכבה מזוהה יישארו.`)) return;
    try {
      const res = await Config.clearSadinGrade(grade);
      if (!res.ok) return this.toast(res.error, 'error');
      this.afterDataChange();
      this.toast(`נתוני סדין של שכבה ${Util.gl(grade)} הוסרו`, 'ok');
    } catch (err) { this.toast(`מחיקת הנתונים נכשלה: ${err.message}`, 'error'); }
  },
  remap(el) { this.remapColumns(el.dataset.key); },
  bindRulesEvents() {
    on('homeroomWorkspace', 'click', e => {
      if (e.target.closest && e.target.closest('.hr-spec-toggle')) e.stopPropagation();
    });
    on('rulesDrawer', 'click', e => {
      const button = e.target.closest('[data-core-select]');
      if (!button) return;
      RulesView.flushPendingCompSaves.call(this);
      this.state.rulesTab = 'core';
      this.state.selectedCoreSubjectId = button.dataset.coreSelect;
      this.renderRulesDrawer();
    });
    on('qCalibSearch', 'input', e => {
      this.state.calibSearch = e.target.value;
      RulesView.renderCalibrationTable.call(this);
    });
    on('qCalibToggle', 'click', () => {
      this.state.calibOpen = !this.state.calibOpen;
      this.renderCalibration();
    });
    on('refCatalogFileInput', 'change', async e => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (file) await RulesView.handleReferenceCatalogFile.call(this, file);
    });
    document.addEventListener('click', e => {
      const target = e.target.closest && e.target.closest('details.sd-kebab');
      document.querySelectorAll('#panel-settings details.sd-kebab[open]').forEach(menu => {
        if (menu !== target || e.target.closest('[data-act]')) menu.open = false;
      });
    }, true);
    on('qualityDetails', 'click', e => {
      if (e.target.closest('[data-quality-more]')) {
        this.state.qualityExpanded = true;
        this.renderQualityCard();
        return;
      }
      const button = e.target.closest('[data-quality-open]');
      const group = button && this._qualityGroups && this._qualityGroups[Number(button.dataset.qualityOpen)];
      if (!group) return;
      const rows = group[1].map(({ signal, detail }) => {
        const trainee = Store.trainees.get(signal.tz);
        return `<li><button type="button" class="underline" data-act="openProfile" data-tz="${E(signal.tz)}">${E(trainee ? trainee.name : signal.tz)}</button><ul><li>${E(detail)}</li></ul></li>`;
      }).join('');
      this.openModal(`<div class="flex items-center justify-between gap-2"><h3 class="text-lg font-semibold">${E(group[0])} · ${traineeCount(group[1].length)}</h3><button type="button" class="btn btn-ghost btn-sm" data-act="closeModal">סגירה</button></div><ul class="text-sm space-y-3 mt-3">${rows}</ul>`, true);
    });
    const numDraft = (id, fn) => {
      const apply = e => {
        if (e.target.value === '') return;
        const n = Number(e.target.value);
        if (!isFinite(n)) return;
        fn(ensureDraft(), n);
        markDraftDirty();
      };
      on(id, 'input', apply);
      on(id, 'change', apply);
    };
    on('ruleCompEnabled', 'change', e => { ensureDraft().allowCompensationRule = !!e.target.checked; markDraftDirty(); });
    on('ruleCompPoints', 'change', e => {
      const r = ensureDraft();
      r.pointsCompensation = { ...(typeof Config.pointsCompensation === 'function' ? Config.pointsCompensation(r) : (r.pointsCompensation || {})), enabled: !!e.target.checked };
      markDraftDirty();
    });
    numDraft('ruleCompMin', (r, v) => { r.compensationMin = v; });
    numDraft('ruleCompMax', (r, v) => { r.compensationMax = v; });
    numDraft('ruleCompCount', (r, v) => { r.maxCompensations = v; });
    const updateExcluded = e => { ensureDraft().compensationExcludedSubjects = e.target.value.split(',').map(s => s.trim()).filter(Boolean); markDraftDirty(); };
    on('ruleCompExcluded', 'input', updateExcluded);
    on('ruleCompExcluded', 'change', updateExcluded);
    numDraft('ruleParamPass', (r, v) => { r.passGrade = v; });
    numDraft('ruleParamBorderline', (r, v) => { r.borderlineMin = v; });
    numDraft('ruleParamMagen', (r, v) => { r.magenWeight = v; });
    on('rulesReset', 'click', () => {
      if (!this.confirmAction(`לשחזר את כללי הזכאות והמשקלים של ${this.cohortName(Config.getActiveCohortId())} לברירת המחדל?`)) return;
      if (typeof defaultBagrutRules === 'function') {
        draftRules = cloneObj(defaultBagrutRules());
        markDraftDirty();
        this.renderRulesDrawer();
        if (typeof this.toast === 'function') this.toast('נטענו ברירות מחדל לטיוטה — לחץ שמור והחל כדי לשמור', 'info');
      } else {
        this.applyRule(Config.resetRules());
        resetDraft();
      }
    });

    on('ovTableSearch', 'input', e => {
      this.state.ovSearch = e.target.value;
      RulesView.renderOverridesTable.call(this);
    });
    on('ovTableFilter', 'change', e => {
      this.state.ovFilter = e.target.value;
      RulesView.renderOverridesTable.call(this);
    });
    on('ovNewBtn', 'click', () => {
      RulesView.setOvPanelOpen.call(this, true);
      setVal('overrideTraineeSearch', '');
      this.ovSelect('');
      const search = $('overrideTraineeSearch');
      if (search) search.focus();
    });
    on('ovClosePanel', 'click', () => RulesView.setOvPanelOpen.call(this, false));
    on('ovTableSection', 'click', e => {
      const edit = e.target.closest('[data-ov-edit]');
      if (edit) {
        RulesView.setOvPanelOpen.call(this, true);
        this.ovSelect(edit.dataset.ovEdit);
        this.ovCloseResults();
      } else if (e.target.closest('[data-ov-show-all]')) {
        this.state.ovShowAll = !this.state.ovShowAll;
        RulesView.renderOverridesTable.call(this);
      }
    });
    on('overrideTraineeSearch', 'focus', () => this.ovSearchResults());
    on('overrideTraineeSearch', 'input', () => { this.ovSelect(''); this.ovSearchResults(); });
    on('overrideTraineeSearch', 'keydown', e => {
      if (e.key === 'ArrowDown') {
        const first = $('ovResults').querySelector('button');
        if (first) { e.preventDefault(); first.focus(); }
      } else if (e.key === 'Enter' && !$('ovResults').classList.contains('hidden')) {
        const first = $('ovResults').querySelector('button');
        e.preventDefault();
        if (first) first.click();
      } else if (e.key === 'Escape') this.ovCloseResults();
    });
    on('ovSearchWrap', 'focusout', e => {
      if (!e.currentTarget.contains(e.relatedTarget)) this.ovCloseResults();
    });
    on('ovResults', 'keydown', e => {
      if (e.key === 'Escape') {
        e.preventDefault();
        $('overrideTraineeSearch').focus();
        this.ovCloseResults();
      }
    });
    on('ovHomeroom', 'change', e => {
      $('ovOtherHomeroom').classList.toggle('hidden', e.target.value !== 'other');
      if (e.target.value === '') setVal('ovGrade', '');
      else if (e.target.value === 'other') this.ovSyncGrade($('ovOtherHomeroom').value);
      else this.ovSyncGrade(e.target.value);
      this.ovSyncDefaultTrack(e.target.value === 'other' ? $('ovOtherHomeroom').value : e.target.value);
    });
    on('ovOtherHomeroom', 'input', e => { this.ovSyncGrade(e.target.value); this.ovSyncDefaultTrack(e.target.value); });
    on('ovTrack', 'change', () => { this.ovTrackEdited = true; });
    on('ovForm', 'submit', e => { e.preventDefault(); this.acts.ovSave.call(this); });
    on('btnClearData', 'click', async () => {
      if (!this.confirmAction('למחוק את קובצי הבגרות, הקבוצות והציונים השוטפים? המצבת וההגדרות יישמרו.')) return;
      try {
        await Config.clearAllData();
        this.afterDataChange();
        this.toast('קובצי המשנה נוקו', 'ok');
      } catch (err) {
        this.afterDataChange();
        this.toast(`מחיקת הנתונים נכשלה: ${err.message}`, 'error');
      }
    });
    on('btnResetConfig', 'click', () => {
      if (!this.confirmAction('האיפוס ימחק את כל כללי הזכאות, החריגים, פרופילי המיפוי ושינויי השיוך הידניים. המצבת תישאר. המחיקות יסונכרנו גם לענן אם הוגדר וישפיעו על כל הצוות. להמשיך?')) return;
      const res = Config.reset({ silent: true });
      if (res && res.ok === false) return this.toast(res.error, 'error');
      this.afterDataChange();
      this.toast('ההגדרות אופסו', 'ok');
    });

    /* אינטראקציות מרחב "ארגון כיתות אם": חיפוש חי, בחירה מרובה וגרירה אל כיתה / אזור הסתרה */
    document.addEventListener('input', e => {
      if (e.target.id === 'hrBankSearch') {
        this.state.hrBankSearch = e.target.value;
        RulesView.renderHomeroomBankTable.call(this);
      } else if (e.target.id === 'hrPopSearch') {
        this.state.hrPopSearch = e.target.value;
        const c = this.state.hrOpenClass;
        const q = Util.norm(this.state.hrPopSearch || '').toLocaleLowerCase();
        const members = Config.getRoster().filter(r => r.homeroom === c)
          .sort((a, b) => natural(`${a.firstName} ${a.lastName}`.trim(), `${b.firstName} ${b.lastName}`.trim()));
        const filtered = q ? members.filter(r => Util.norm(`${r.firstName} ${r.lastName} ${r.tz}`).toLocaleLowerCase().includes(q)) : members;
        setHtml('hrPopList', RulesView.hrClassPopoverRowsHtml.call(this, filtered));
      } else if (e.target.dataset && (e.target.dataset.chg === 'compMagen' || e.target.dataset.chg === 'compWeight')) {
        RulesView.handleCompNumInput.call(this, e.target);
      } else if (e.target.dataset && e.target.dataset.chg === 'compName') {
        RulesView.compName.call(this, e.target);
      } else if (e.target.dataset && e.target.dataset.chg === 'compCodes') {
        RulesView.compCodes.call(this, e.target);
      } else if (e.target.dataset && e.target.dataset.chg === 'qName') {
        RulesView.qName.call(this, e.target);
      } else if (e.target.dataset && e.target.dataset.chg === 'clauseCodes') {
        RulesView.clauseCodes.call(this, e.target);
      } else if (e.target.dataset && e.target.dataset.chg === 'clauseKeywords') {
        RulesView.clauseKeywords.call(this, e.target);
      } else if (e.target.dataset && e.target.dataset.chg === 'clauseMajorNames') {
        RulesView.clauseMajorNames.call(this, e.target);
      } else if (e.target.dataset && e.target.dataset.chg === 'clauseUnits') {
        const n = Number(String(e.target.value ?? '').trim());
        if (e.target.value !== '' && isFinite(n) && n >= 1 && n <= 10) RulesView.clauseUnits.call(this, e.target);
      } else if (e.target.dataset && e.target.dataset.chg === 'compExtraUnits') {
        const n = Number(String(e.target.value ?? '').trim());
        if (e.target.value !== '' && isFinite(n) && n >= 1 && n <= 10) RulesView.compExtraUnits.call(this, e.target);
      } else if (e.target.dataset && e.target.dataset.chg === 'gateUnits') {
        RulesView.gateUnits.call(this, e.target);
      }
    });
    document.addEventListener('keydown', e => {
      const target = e.target;
      if (!target || !target.dataset || !e.shiftKey) return;
      if (target.dataset.chg !== 'compMagen' && target.dataset.chg !== 'compWeight') return;
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      const row = target.closest && target.closest('.q-row');
      const group = row && row.querySelector('[data-magen-group]');
      const raw = String(target.value ?? '').trim();
      const base = raw !== '' ? (Number(raw) || 0) : (target.dataset.chg === 'compMagen' && group ? (Number(group.dataset.defaultMagen) || 0) : 0);
      const next = Math.max(0, Math.min(100, base + (e.key === 'ArrowUp' ? 5 : -5)));
      target.value = String(next);
      RulesView.handleCompNumInput.call(this, target);
    });
    document.addEventListener('focusout', () => {});
    if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('beforeunload', () => {});
    }
    document.addEventListener('change', e => {
      const chk = e.target.dataset && e.target.dataset.hrCheck;
      if (chk) {
        const sel = RulesView.hrSelectedSet.call(this);
        if (e.target.checked) sel.add(chk); else sel.delete(chk);
        const tr = e.target.closest('tr');
        if (tr) tr.classList.toggle('is-checked', e.target.checked);
        RulesView.renderHomeroomBankControls.call(this);
        if (this.state.hrOpenClass) RulesView.renderHomeroomClassPopover.call(this);
        return;
      }
      if (e.target.id === 'hrSelectAll') {
        const sel = RulesView.hrSelectedSet.call(this);
        const visible = this._hrVisibleBankTzs || [];
        visible.forEach(tz => { if (e.target.checked) sel.add(tz); else sel.delete(tz); });
        RulesView.renderHomeroomBankControls.call(this);
        RulesView.renderHomeroomBankTable.call(this);
        if (this.state.hrOpenClass) RulesView.renderHomeroomClassPopover.call(this);
      }
    });
    document.addEventListener('keydown', e => {
      const pebble = e.target.closest && e.target.closest('.hr-pebble[data-act="hrOpenClass"]');
      if (pebble && e.target === pebble && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        RulesView.hrOpenClass.call(this, pebble, e);
      }
    });
    const clearDragHighlights = () => {
      document.querySelectorAll('.hr-pebble.is-dragover, .hr-hide-zone.is-dragover, .hr-bank.is-dragover').forEach(el => el.classList.remove('is-dragover'));
    };
    document.addEventListener('dragstart', e => {
      const row = e.target.closest && e.target.closest('[data-drag-tz]');
      if (!row) return;
      const tz = row.dataset.dragTz;
      const sel = RulesView.hrSelectedSet.call(this);
      const inBank = !!row.closest('#hrBankCard');
      const batch = inBank && sel.has(tz) && sel.size > 1 ? [...sel] : [tz];
      this._hrDragTzs = batch;
      this._hrDragFromBank = inBank;
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        try { e.dataTransfer.setData('text/plain', JSON.stringify(batch)); } catch (err) { /* noop */ }
      }
    });
    document.addEventListener('dragover', e => {
      const target = e.target.closest && e.target.closest('[data-drop-class], [data-drop-hide], [data-drop-bank]');
      if (!target || !this._hrDragTzs) return;
      if (target.dataset.dropBank && this._hrDragFromBank) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      clearDragHighlights();
      target.classList.add('is-dragover');
    });
    document.addEventListener('dragleave', e => {
      const target = e.target.closest && e.target.closest('[data-drop-class], [data-drop-hide], [data-drop-bank]');
      if (target && !target.contains(e.relatedTarget)) target.classList.remove('is-dragover');
    });
    document.addEventListener('drop', e => {
      const target = e.target.closest && e.target.closest('[data-drop-class], [data-drop-hide], [data-drop-bank]');
      if (!target) return;
      if (target.dataset.dropBank && this._hrDragFromBank) return;
      e.preventDefault();
      clearDragHighlights();
      let tzs = this._hrDragTzs;
      this._hrDragTzs = null;
      this._hrDragFromBank = false;
      if ((!tzs || !tzs.length) && e.dataTransfer) {
        try { tzs = JSON.parse(e.dataTransfer.getData('text/plain')); } catch (err) { tzs = []; }
      }
      if (!Array.isArray(tzs) || !tzs.length) return;
      if (target.dataset.dropBank) {
        const pulled = RulesView.hrPulledSet.call(this);
        tzs.forEach(tz => { const id = Util.normId(tz); if (id) pulled.add(id); });
        this.state.hrBankFilter = 'staging';
        this.state.hrBankSearch = '';
        this.state.hrBankShowAll = false;
        const search = $('hrBankSearch');
        if (search) search.value = '';
        RulesView.renderHomeroomWorkspace.call(this);
        this.toast(`${tzs.length} חניכים הועברו לבנק הזמני`, 'info');
        return;
      }
      const dest = target.dataset.dropHide ? '__hide__' : target.dataset.dropClass;
      if (dest) RulesView.hrApplyBatchAssign.call(this, tzs, dest);
    });
    document.addEventListener('dragend', () => {
      this._hrDragTzs = null;
      this._hrDragFromBank = false;
      clearDragHighlights();
    });
  },

  };
})();
