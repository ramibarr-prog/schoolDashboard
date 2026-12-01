(function () {
  'use strict';
  const E = UI.esc;
  const $ = id => document.getElementById(id);
  const setHtml = (id, html) => { const el = $(id); if (el) el.innerHTML = html; return el; };
  const setText = (id, text) => { const el = $(id); if (el) el.textContent = text; };
  const setVal = (id, value) => { const el = $(id); if (el) el.value = value; };
  const setChecked = (id, value) => { const el = $(id); if (el) el.checked = !!value; };
  const on = (id, event, fn) => { const el = $(id); if (el) el.addEventListener(event, fn); };
  const cloudPassPlaceholder = cloud => cloud.passcode() ? 'קוד שמור — השאירו ריק כדי לשמור אותו' : 'הזינו קוד בית-ספר';
  const saveCloudForm = cloud => {
    const input = $('cloudPass');
    cloud.saveSettings({ url: $('cloudUrl').value, clientId: $('cloudClientId').value, passcode: input.value || undefined });
    input.value = '';
    input.placeholder = cloudPassPlaceholder(cloud);
  };
  const natural = (a, b) => String(a).localeCompare(String(b), 'he', { numeric: true });
  const qualityRecords = signals => {
    const records = [];
    signals.forEach(signal => signal.dataQuality.forEach(flag => {
      const add = (type, name) => records.push({ type, name, signal, flag });
      if (flag.id === 'data.sadin_not_enrolled') {
        const entry = Store.currentOf(signal.tz).find(e => `${e.subject || ''} [${e.groupId}]` === flag.detail);
        add('groups', entry && entry.subject ? entry.subject : flag.detail || 'קבוצה ללא מקצוע');
      } else if (flag.id === 'data.manual_review') {
        const ev = signal.ev, review = ev && ev.manualReview;
        const codes = review ? review.foreignCodes : [], reasons = review ? review.reasons : [];
        codes.forEach(code => add('questionnaires', code.subject || `שאלון ${code.code}`));
        reasons.forEach(reason => {
          const core = (ev.subjects || []).find(s => s.exempt && reason === `פטור במקצוע חובה (${s.name}) — דורש החלטת רכזת`);
          const major = ((ev.major && ev.major.cands) || []).find(s => s.exempt && reason === `פטור במגמה (${s.name}) — דורש החלטת רכזת`);
          add('questionnaires', core ? core.name : major ? major.name : 'בדיקת שאלונים ופטורים');
        });
        if (!codes.length && !reasons.length) add('questionnaires', 'בדיקת שאלונים ופטורים');
      } else add('other', flag.label || 'איכות נתונים');
    }));
    return records;
  };
  const cloudLogActions = { pull: 'משיכה מהענן', sync: 'סנכרון לענן', force: 'דחיפה כפויה' };
  const cloudLogStatuses = { ok: 'הושלם', conflict: 'נשמר מקומית — התנגשות', error: 'נכשל' };
  const readCloudLog = () => {
    try {
      const entries = JSON.parse(localStorage.getItem('sd.cloud.log') || '[]');
      if (!Array.isArray(entries)) throw new Error('Invalid sync log');
      return entries.filter(e => e && Object.prototype.hasOwnProperty.call(cloudLogActions, e.action) &&
        Object.prototype.hasOwnProperty.call(cloudLogStatuses, e.status) &&
        Number.isFinite(e.at) && Number.isFinite(new Date(e.at).getTime()) &&
        Number.isSafeInteger(e.rev) && e.rev >= 0)
        .slice(-8).map(({ at, action, status, rev }) => ({ at, action, status, rev }));
    } catch (e) {
      console.warn('קריאת יומן הסנכרון המקומי נכשלה');
      return [];
    }
  };
  const renderCloudLog = () => {
    const host = $('syncLogList');
    if (!host) return;
    const entries = readCloudLog().reverse();
    host.innerHTML = entries.length ? `<ul class="space-y-2">${entries.map(entry =>
      `<li class="flex flex-wrap justify-between gap-2 border-b border-slate-100 pb-2"><span>${E(cloudLogActions[entry.action])} · ${E(cloudLogStatuses[entry.status])}${entry.rev ? ` · rev ${entry.rev}` : ''}</span><time class="text-xs text-slate-500">${E(new Date(entry.at).toLocaleString('he-IL'))}</time></li>`).join('')}</ul>`
      : '<p class="text-xs text-slate-500">אין פעולות סנכרון ביומן המקומי.</p>';
  };
  const recordCloudLog = (cloud, action, status, rev = cloud.meta().rev) => {
    if (cloud._wiping) return;
    try {
      const entries = readCloudLog();
      entries.push({ at: Date.now(), action, status, rev: Number.isSafeInteger(rev) && rev >= 0 ? rev : 0 });
      localStorage.setItem('sd.cloud.log', JSON.stringify(entries.slice(-8)));
    } catch (e) {
      console.warn('שמירת יומן הסנכרון המקומי נכשלה');
    }
    renderCloudLog();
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

  window.RulesView = {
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
    const r = Config.editRules();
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
    setVal('ruleParamBonus', r.borderlineBonus);
    setVal('ruleParamMagen', Config.magenWeight(null, r));

    const gates = r.gates || {};
    setHtml('rulesGates', ['core', 'major', 'internal'].map(g => `
      <label class="flex items-center gap-2"><input type="checkbox" class="w-4 h-4" data-chg="gateToggle" data-gate="${g}" ${gates[g] && gates[g].enabled === false ? '' : 'checked'}>${E(g === 'internal' ? 'מקצועות פנימיים' : (gates[g] && gates[g].label) || g)}</label>`).join('') +
      `<label class="flex items-center gap-2 text-xs">יח"ל מינימום במגמה<input type="number" min="1" max="5" class="inp w-16" data-chg="gateUnits" value="${(gates.major && gates.major.requiredUnits) || 5}"></label>`);

    const attrs = (kind, id, level, i) => `data-kind="${kind}" data-id="${E(id)}" data-level="${E(level)}" data-i="${i}"`;
    const GRADE_OPTS = ['י', 'יא', 'יב'];
    const compRow = (s, level, c, i) => {
      const q = r.questionnaires[c.codes[0]];
      const grade = c.expectedGrade || (q ? q.expectedGrade : 'יב');
      const comps = (s.variableUnits ? (s.levels || {})[level] : s.components) || [c];
      const magen = BagrutFacts.isInternalComp(c, comps) ? ''
        : `<label class="flex items-center gap-1 whitespace-nowrap">מגן<input type="number" min="0" max="100" class="inp w-14" placeholder="${Config.magenWeight(null, r)}" value="${c.magenWeight ?? ''}" title="משקל ציון הגשה/מגן לשאלון (ריק = ברירת מחדל של המחזור)" data-chg="compMagen" ${attrs('core', s.id, level, i)}>%</label>`;
      return `<div class="q-row ${c.enabled === false ? 'opacity-50' : ''}">
        <input type="checkbox" class="w-4 h-4" aria-label="פעיל" data-chg="compEnabled" ${attrs('core', s.id, level, i)} ${c.enabled === false ? '' : 'checked'}>
        <input type="text" class="inp q-codes" dir="ltr" aria-label="סמלי שאלון" value="${E(c.codes.join(', '))}" data-chg="compCodes" ${attrs('core', s.id, level, i)}>
        <label class="flex items-center gap-1 whitespace-nowrap">משקל<input type="number" min="0" max="100" class="inp q-weight" value="${c.weight}" data-chg="compWeight" ${attrs('core', s.id, level, i)}>%</label>
        ${magen}
        <select class="inp q-grade" aria-label="נדרש עד שכבה" title="נדרש עד שכבה" data-chg="compGrade" ${attrs('core', s.id, level, i)}>${GRADE_OPTS.map(g => `<option value="${g}" ${grade === g ? 'selected' : ''}>${Util.gl(g)}</option>`).join('')}</select>
        <input type="text" class="inp q-name" aria-label="שם השאלון" placeholder="שם השאלון" title="שם השאלון בקטלוג" value="${E(q ? q.name : '')}" data-chg="qName" data-code="${E(c.codes[0])}">
        <button type="button" class="btn btn-danger btn-sm" aria-label="הסרת שאלון" data-act="compRemove" ${attrs('core', s.id, level, i)}>✕</button></div>`;
    };
    const compBlock = (s, level, label, comps) => {
      const active = comps.filter(c => c.enabled !== false);
      const internal = active.filter(c => BagrutFacts.isInternalComp(c, comps)).reduce((a, c) => a + (Number(c.weight) || 0), 0);
      const external = active.filter(c => !BagrutFacts.isInternalComp(c, comps)).reduce((a, c) => a + (Number(c.weight) || 0), 0);
      const sum = internal + external;
      const grades = [...new Set(active.map(c => c.expectedGrade || ((r.questionnaires[c.codes[0]] || {}).expectedGrade) || 'יב'))];
      return `<div class="mt-3 space-y-2">${label ? `<div class="text-sm font-semibold">${E(label)}</div>` : ''}
        <div class="sd-weight-bar" aria-label="${E(`בחינה חיצונית ${external}% · הערכה פנימית ${internal}%`)}">
          ${external > 0 ? `<div class="sd-weight-external" style="flex:${external}"></div>` : ''}
          ${internal > 0 ? `<div class="sd-weight-internal" style="flex:${internal}"></div>` : ''}
        </div>
        <div class="sd-weight-key">בחינה חיצונית ${E(external)}% · הערכה פנימית ${E(internal)}%</div>
        <div class="text-xs ${Math.round(sum) === 100 ? 'sd-weight-ok' : 'sd-weight-warning'}">סה"כ ${E(Math.round(sum))}% ${Math.round(sum) === 100 ? '✓' : '— סכום המשקלים אינו 100%'}</div>
        <div class="text-xs text-slate-500">שכבות יעד: ${grades.length ? grades.map(g => E(Util.gl(g))).join(', ') : 'אין רכיבים פעילים'}</div>
        ${comps.map((c, i) => compRow(s, level, c, i)).join('')}
        <button type="button" class="btn btn-ghost btn-sm" data-act="compAdd" ${attrs('core', s.id, level, '')}>+ שאלון</button></div>`;
    };
    /* שאלונים בקטלוג שאין להם שימוש בשום מקצוע, יחידה או מגמה: ניתנים להסרה */
    const used = new Set([
      ...r.coreSubjects.flatMap(s => (s.variableUnits ? Object.values(s.levels || {}) : [s.components || []]).flat().flatMap(c => c.codes || [])),
      ...r.internals.flatMap(i => i.codes || []), ...r.majors.flatMap(m => m.codes || [])
    ].map(String));
    const orphans = Object.keys(r.questionnaires || {}).filter(code => !used.has(code));
    const orphanHtml = orphans.length ? `<details class="border border-dashed border-slate-300 rounded-lg p-2 bg-white text-xs">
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

    setHtml('rulesMajor', r.majors.map(m => `
      <div class="flex flex-wrap items-center gap-2 border border-slate-200 rounded-lg p-2 bg-white text-sm ${m.enabled === false ? 'opacity-60' : ''}">
        <label class="flex items-center gap-2 font-medium min-w-[180px]"><input type="checkbox" class="w-4 h-4" data-chg="ruleToggle" data-kind="major" data-id="${E(m.id)}" ${m.enabled === false ? '' : 'checked'}>${E(m.name)}</label>
        <label class="flex items-center gap-1 text-xs">סמלים<input type="text" class="inp w-40" value="${E(m.codes.join(', '))}" data-chg="clauseCodes" data-kind="major" data-id="${E(m.id)}"></label>
        <label class="flex items-center gap-1 text-xs">נדרש עד שכבה
          <select class="inp" data-chg="clauseGrade" data-kind="major" data-id="${E(m.id)}">${GRADE_OPTS.map(g => `<option value="${g}" ${m.expectedGrade === g ? 'selected' : ''}>${Util.gl(g)}</option>`).join('')}</select></label>
        <label class="flex items-center gap-1 text-xs">מילות מפתח<input type="text" class="inp w-44" value="${E((m.keywords || []).join(', '))}" data-chg="clauseKeywords" data-kind="major" data-id="${E(m.id)}"></label>
        <button type="button" class="btn btn-danger btn-sm mr-auto" data-act="ruleRemove" data-kind="major" data-id="${E(m.id)}">הסרה</button></div>`).join(''));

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

    const RULE_TABS = [['major', 'שער 2 – מגמות'], ['internal', 'מקצועות פנימיים'], ['params', 'קיזוז ופרמטרים'], ['plan', 'תוכנית היבחנות']];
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
  },

  ruleAdd(kind) {
    const split = v => String(v || '').split(',').map(x => x.trim()).filter(Boolean);
    const gradeOpts = ['י', 'יא', 'יב'].map(g => ({ value: g, label: Util.gl(g) }));
    if (kind === 'core') {
      this.formModal('הוספת מקצוע ליבה', [
        { key: 'name', label: 'שם המקצוע' }, { key: 'units', label: 'יח"ל', type: 'number', value: 2 },
        { key: 'keywords', label: 'מילות מפתח לזיהוי קבוצה (מופרדות בפסיקים)' },
        { key: 'code', label: 'סמל שאלון ראשון (אופציונלי)' }, { key: 'weight', label: 'משקל השאלון (%)', type: 'number', value: 100 },
        { key: 'grade', label: 'נדרש עד שכבה', type: 'select', value: 'יב', options: gradeOpts }
      ], v => Config.addClause('core', {
        name: v.name.trim(), units: Number(v.units) || 2, keywords: split(v.keywords).length ? split(v.keywords) : [v.name.trim()],
        components: v.code.trim() ? [{ codes: split(v.code), weight: Number(v.weight), expectedGrade: v.grade, enabled: true }] : []
      }));
    } else if (kind === 'major') {
      this.formModal('הוספת מגמה', [
        { key: 'name', label: 'שם המגמה' }, { key: 'keywords', label: 'מילות מפתח לזיהוי קבוצה (מופרדות בפסיקים)' },
        { key: 'codes', label: 'סמלי שאלון (מופרדים בפסיקים)' },
        { key: 'grade', label: 'נדרש עד שכבה', type: 'select', value: 'יב', options: gradeOpts }
      ], v => Config.addClause('major', { name: v.name.trim(), keywords: split(v.keywords).length ? split(v.keywords) : [v.name.trim()], codes: split(v.codes), expectedGrade: v.grade }));
    } else {
      this.formModal('הוספת יחידה פנימית', [
        { key: 'name', label: 'שם היחידה' }, { key: 'codes', label: 'סמלי שאלון (מופרדים בפסיקים)' },
        { key: 'grade', label: 'נדרש עד שכבה', type: 'select', value: 'יב', options: gradeOpts }
      ], v => Config.addClause('internal', { name: v.name.trim(), codes: split(v.codes), expectedGrade: v.grade }));
    }
  },

  /** עדכון רכיב שאלון (קודים / משקל / פעיל) מתוך שורת העורך */
  patchComp(el, patch) {
    const { kind, id, level } = el.dataset, i = +el.dataset.i;
    const s = Config.editRules().coreSubjects.find(x => x.id === id);
    const c = s && (s.variableUnits ? s.levels[level] : s.components)[i];
    if (c) this.applyRule(Config.upsertComponent(kind, id, level, i, { ...c, ...patch }));
  },

  renderSettingsNav() {
    const view = ['roster', 'overrides', 'rules', 'system'].includes(this.state.settingsView) ? this.state.settingsView : 'roster';
    this.state.settingsView = view;
    document.querySelectorAll('[data-settings-pane]').forEach(p => { p.hidden = p.dataset.settingsPane !== view; });
    document.querySelectorAll('#settingsTabs [data-view]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.view === view)));
    const badge = (id, n, title) => { const el = $(id); if (el) { el.classList.toggle('hidden', !n); el.textContent = n; el.title = title; } };
    const overrides = Object.keys(Config.getRosterOverrides()).length;
    const ghostCount = Config.activeGhostClasses().length;
    const totalChanges = overrides + ghostCount;
    badge('setBadgeOverrides', totalChanges, `${overrides} דריסות שיוך${ghostCount ? ` · ${ghostCount} כיתות רפאים` : ''}`);
    badge('ovLogBadge', overrides, `${overrides} דריסות שיוך פעילות`);
    const unmapped = this.unrecognizedCodes().length;
    badge('setBadgeRules', unmapped, `${unmapped} שאלונים שטרם שויכו`);
    RulesView.renderDataStatus.call(this);
  },

  renderDataStatus(records) {
    if (!$('setBadgeData') && !$('staleSourcesPill')) return;
    const stale = Config.DATASET_KEYS.map(key => ({ key, info: Config.getFreshnessInfo(key) }))
      .filter(source => ['aging', 'stale'].includes(source.info.status));
    const quality = records || qualityRecords(SignalEngine.computeAll(this.state.sim).list);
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
    const records = qualityRecords(SignalEngine.computeAll(this.state.sim).list);
    this._qualityCount = records.length;
    RulesView.renderDataStatus.call(this, records);
    const filter = ['all', 'groups', 'questionnaires'].includes(this.state.qualityFilter) ? this.state.qualityFilter : 'all';
    this.state.qualityFilter = filter;
    const groups = new Map();
    records.filter(record => filter === 'all' || record.type === filter).forEach(record => {
      if (!groups.has(record.name)) groups.set(record.name, []);
      groups.get(record.name).push(record);
    });
    this._qualityGroups = [...groups.entries()].sort((a, b) => b[1].length - a[1].length || natural(a[0], b[0]));
    const visible = this.state.qualityExpanded ? this._qualityGroups : this._qualityGroups.slice(0, 5);
    const filters = [['all', 'הכול', records.length], ['groups', 'קבוצות', records.filter(r => r.type === 'groups').length],
      ['questionnaires', 'שאלונים', records.filter(r => r.type === 'questionnaires').length]];
    host.innerHTML = `<div class="flex flex-wrap items-baseline justify-between gap-2">
        <h4 class="font-semibold text-sm text-[#355747]">איכות הקליטה · ${records.length} רשומות לבדיקה</h4>
        <span class="text-xs text-slate-500">קיבוץ ממצאי איכות לפי מקצוע או שאלון; חניך עשוי להופיע ביותר מקבוצה אחת.</span>
      </div>
      <div class="flex flex-wrap gap-2">${filters.map(([key, label, count]) =>
        `<button type="button" class="btn btn-ghost btn-sm sd-quality-filter" data-quality-filter="${E(key)}" aria-pressed="${String(filter === key)}">${E(label)} (${count})</button>`).join('')}</div>
      ${visible.length ? `<div class="space-y-1.5">${visible.map(([name, rows], i) => `<div class="sd-quality-row flex flex-wrap items-center justify-between gap-2 text-sm"><span><strong>${E(name)}</strong> · ${rows.length} רשומות</span><button type="button" class="btn btn-ghost btn-sm" data-quality-open="${i}">פתח</button></div>`).join('')}</div>`
        : '<p class="text-sm text-slate-500">לא נמצאו רשומות לבדיקה בסינון הנבחר.</p>'}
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
    const unmatchedCount = Store.hasData() || Config.getRosterEntry() ? GroupAnalyzer.unmatchedIds().length : 0;
    const mismatchCount = Store.hasData() || Config.getRosterEntry() ? Config.detectRosterMismatches().length : 0;
    let html;
    if (!roster.length && !activeGhosts.length) {
      html = `<div class="text-slate-500">טרם נטענה מצבת. אפשר לטעון קובץ אקסל או לבנות כיתות רפאים מראש.</div>
        <div class="mt-2"><button type="button" class="btn btn-ghost btn-sm" data-act="openHomeroomOrganize">פתיחת ארגון כיתות אם</button></div>`;
    } else {
      const classes = Config.allHomeroomClasses();
      const rep = this.rosterReport;
      const organizeLabel = unmatchedCount
        ? `ארגון כיתות אם · ${unmatchedCount} חניכי רפאים לבדיקה`
        : mismatchCount ? `ארגון כיתות אם · ${mismatchCount} פערי קבצים` : 'ארגון כיתות אם';
      html = `<div class="font-medium mb-1">${roster.length} חניכים פעילים · ${classes.length} כיתות אם${activeGhosts.length ? ` (${activeGhosts.length} רפאים)` : ''}</div>
        ${rep ? `<div class="text-xs text-slate-500">נקלטו ${rep.sheets.length} גיליונות${rep.skipped ? ` · ${rep.skipped} שורות דולגו` : ''}${rep.duplicates ? ` · ${rep.duplicates} כפילויות אוחדו` : ''}${rep.ignored ? ` · ${rep.ignored} חניכי ז'-ט' לא נקלטו` : ''}</div>
          ${rep.reconciliation ? `<div class="text-xs text-slate-500">${E(rep.reconciliation)}</div>` : ''}
          ${rep.warnings.map(w => `<div class="text-xs text-amber-700 mt-1">${E(w)}</div>`).join('')}` : ''}
        <div class="mt-2"><button type="button" class="btn btn-ghost btn-sm" data-act="openHomeroomOrganize" data-bank-filter="${unmatchedCount ? 'ghosts' : 'all'}">${E(organizeLabel)}</button></div>`;
    }
    setHtml('rosterSummary', html);
    const deleteRoster = $('deleteRosterBtn');
    if (deleteRoster) deleteRoster.disabled = !Config.getRosterEntry();

    setText('configSummary', `${Object.keys(Config.data.traineeExceptions).length} רשומות חריג/מסלול שמורות · ${Object.keys(Config.getRosterOverrides()).length} דריסות שיוך`);
    RulesView.renderHomeroomWorkspace.call(this);
    this.renderRosterOverrides();
    this.renderDataTools();
    this.renderCloudCard();
    this.renderCalibration();
    this.renderRulesDrawer();
    this.renderSettingsNav();
    this.renderQualityCard();
    RulesView.renderQuarantineReports.call(this);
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
    host.innerHTML = `<span>${E(message)}</span><div class="sd-outside-actions">
      <button type="button" class="btn btn-primary btn-sm" data-act="openHomeroomOrganize" data-bank-filter="ghosts">לשיוך ב"כיתות והתאמות ידניות" ←</button>
      ${items.length ? '<button type="button" class="sd-outside-link" data-act="openQuarantine">לפירוט ההסגר</button>' : ''}
    </div>`;
  },

  renderQuarantineReports() {
    let host = $('quarantineReports');
    if (!host) {
      const pane = document.querySelector('[data-settings-pane="roster"]') || document.querySelector('[data-settings-pane="system"]');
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
    setText('ovExceptionsHint', `כאן מנוהלות דריסות שיוך, כיתה, מסלול והסתרת חניכים. חריגי בגרות אישיים נערכים בכרטיס החניך${exceptions ? ` (${exceptions} רשומות חריג)` : ''}.`);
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
    setText('ovClearAll', `🧹 בטל את כל הדריסות (${ovs.length})`);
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
      const placement = o.unassigned && !o.hidden ? 'לא במצבת · ממתין לשיוך בבנק' : `${E(original)}${changed ? ` ← ${E(changed)}` : o.hidden ? '' : ' ← ללא שינוי'}${o.hidden ? ' ← מוסתר' : ''}`;
      const track = r ? Config.trackFor(o.tz, r.rawTrack || r.track, r.homeroom) : o.track || '—';
      const tone = o.hidden ? 'is-hidden' : track !== 'רגילה' && track !== '—' ? 'is-adjusted' : '';
      const status = o.hidden ? 'עזב / מוסתר' : track;
      return `<tr><td class="text-right"><button type="button" class="sd-ov-edit" data-ov-edit="${E(o.tz)}"><strong>${E(name)}</strong><span class="block font-mono text-xs" dir="ltr">${E(o.tz)}</span></button></td>
        <td class="text-right">${placement}</td><td class="text-right"><span class="sd-ov-badge ${tone}">${E(status)}</span></td>
        <td class="text-right">${E(o.note || '—')}</td><td class="text-right"><button type="button" class="btn btn-ghost btn-sm" data-act="ovRemove" data-tz="${E(o.tz)}">${o.unassigned ? 'מחק מהבנק' : 'בטל דריסה'}</button></td></tr>`;
    }).join('');
    setHtml('ovTable', `<table class="grid w-full"><thead><tr><th class="text-right">חניך</th><th class="text-right">שיוך מקורי ← שיוך חדש</th><th class="text-right">מסלול</th><th class="text-right">הערה</th><th class="text-right">פעולה</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="5" class="text-center text-slate-400 py-6">אין דריסות להצגה</td></tr>'}</tbody></table>`);
    setHtml('ovTableFooter', `<span>מציג ${shown.length} מתוך ${ovs.length}${q || filter !== 'all' ? ` · ${matches.length} תוצאות תואמות` : ''}</span>
      ${limited ? `<button type="button" class="btn btn-ghost btn-sm" data-ov-show-all>${this.state.ovShowAll ? 'צמצום' : 'הצגת כולן'}</button>` : ''}
      <span>בטל את כל הדריסות נמצא רק בתפריט ⋯ ומבקש אישור</span>`);
  },

  /** בחירת חניך בטופס: מציג את השיוך המקורי ומטעין דריסה קיימת */
  ovSelect(tz) {
    const search = $('overrideTraineeSearch');
    if (!search) return;
    const c = (this._ovCands || []).find(x => x.tz === tz);
    this.ovTz = c ? tz : '';
    const o = c && Config.getRosterOverrides()[tz];
    setText('ovFormTitle', !c ? 'דריסה חדשה' : o ? 'עריכת דריסה' : 'דריסה לחניך נבחר');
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
      <p class="text-xs text-slate-500 mb-3">שינוי כיתה או מסלול נשמר מיד כדריסה (קובץ המצבת אינו משתנה)       וניתן לביטול בטבלת הדריסות.</p>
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
    this.state.settingsView = 'overrides';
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

  /** בונה תמונת מצב אחידה לבנק החניכים: מצבת מלאה (כולל מוסתרים וידניים) + חניכי רפאים שאותרו בקובצי המשנה */
  hrBankModel() {
    const rosterAll = Config.getRosterAll();
    const known = new Set();
    const mismatchByTz = new Map(Config.detectRosterMismatches().map(m => [m.tz, m]));
    const pulled = RulesView.hrPulledSet.call(this);
    const gradeHintByTz = new Map();
    ['groupsData', 'sadinData', 'bagrutData'].forEach(key => {
      Config.getRows(key).forEach(r => {
        if (r.isTeacher || !r.tz || gradeHintByTz.has(r.tz)) return;
        const g = Util.normGrade(r.gradeKey || r.grade || '');
        if (Util.GRADE_KEYS.includes(g)) gradeHintByTz.set(r.tz, g);
      });
    });
    const rows = [];
    rosterAll.forEach(r => {
      known.add(r.tz);
      const name = `${r.firstName} ${r.lastName}`.trim() || r.tz;
      const isManual = !!(r.manual || r.added);
      const isMoved = !isManual && !r.hidden && !!(r.override && (r.override.homeroom || r.override.grade || r.override.track));
      const kind = r.hidden ? 'hidden' : isManual ? 'manual' : isMoved ? 'overridden' : 'regular';
      const grade = r.hidden ? (r.grade || r.rawGrade || '') : r.grade;
      const homeroom = r.hidden ? (r.homeroom || r.rawHomeroom || '') : r.homeroom;
      const hasMismatch = !r.hidden && mismatchByTz.has(r.tz);
      const isPulled = !r.hidden && pulled.has(r.tz);
      const pending = isPulled;
      let rosterText = r.rawHomeroom || r.homeroom || '—', rosterTone = '';
      if (r.hidden) { rosterText = `מוסתר${r.rawHomeroom ? ` (${r.rawHomeroom})` : ''}`; rosterTone = 'is-hidden'; }
      else if (isPulled) { rosterText = `נשלף מ-${r.homeroom}`; rosterTone = 'is-ghost'; }
      else if (isManual) { rosterText = `שיוך ידני · ${Config.classFullLabel(r.homeroom)}`; rosterTone = 'is-moved'; }
      else if (r.rawHomeroom && r.homeroom !== r.rawHomeroom) { rosterText = `${r.rawHomeroom} ← ${r.homeroom}`; rosterTone = 'is-moved'; }
      else if (r.override && r.override.track) { rosterText = `${r.homeroom} · ${r.track}`; rosterTone = 'is-moved'; }
      rows.push({ tz: r.tz, name, grade, homeroom, rawHomeroom: r.rawHomeroom || '', kind, pending, isPulled, mismatch: hasMismatch ? mismatchByTz.get(r.tz) : null, rosterText, rosterTone, sources: [], rec: r });
    });
    const unmatched = GroupAnalyzer.unmatchedIds();
    unmatched.forEach(u => {
      if (known.has(u.tz)) return;
      known.add(u.tz);
      const ov = Config.getRosterOverrides()[u.tz];
      rows.push({
        tz: u.tz, name: (ov && ov.name) || u.name || u.tz, grade: gradeHintByTz.get(u.tz) || '', homeroom: '', rawHomeroom: '',
        kind: 'unmatched', pending: true, rosterText: 'לא במצבת', rosterTone: 'is-ghost', sources: u.sources || [], rec: null
      });
    });
    Object.values(Config.getRosterOverrides()).forEach(o => {
      if (known.has(o.tz)) return;
      known.add(o.tz);
      const unassigned = o.unassigned && !o.hidden;
      rows.push({
        tz: o.tz, name: o.name || o.tz, grade: o.grade || gradeHintByTz.get(o.tz) || '', homeroom: o.homeroom || '', rawHomeroom: '',
        kind: o.hidden ? 'hidden' : unassigned ? 'unmatched' : 'manual', pending: !!unassigned, rosterText: o.hidden ? 'מוסתר' : unassigned ? 'לא במצבת' : (o.homeroom || 'ידני'),
        rosterTone: o.hidden ? 'is-hidden' : 'is-ghost', sources: [], rec: null
      });
    });
    const counts = {
      pending: rows.filter(r => r.pending).length,
      all: rows.filter(r => r.kind !== 'hidden').length,
      ghosts: rows.filter(r => r.kind === 'unmatched').length,
      unmatched: rows.filter(r => r.kind === 'unmatched').length,
      mismatches: rows.filter(r => r.mismatch).length,
      overridden: rows.filter(r => r.kind === 'overridden' || r.kind === 'manual').length,
      hidden: rows.filter(r => r.kind === 'hidden').length
    };
    return { rows, counts, byTz: new Map(rows.map(r => [r.tz, r])) };
  },

  hrFilteredBankRows(model) {
    const filter = ['pending', 'all', 'ghosts', 'mismatches', 'overridden', 'hidden'].includes(this.state.hrBankFilter) ? this.state.hrBankFilter : 'pending';
    this.state.hrBankFilter = filter;
    const q = Util.norm(this.state.hrBankSearch || '').toLocaleLowerCase();
    const list = model.rows.filter(r => {
      if (filter === 'pending' && !r.pending) return false;
      if (filter === 'all' && r.kind === 'hidden') return false;
      if (filter === 'ghosts' && r.kind !== 'unmatched') return false;
      if (filter === 'mismatches' && !r.mismatch) return false;
      if (filter === 'overridden' && r.kind !== 'overridden' && r.kind !== 'manual') return false;
      if (filter === 'hidden' && r.kind !== 'hidden') return false;
      if (!q) return true;
      return [r.name, r.tz, r.homeroom, r.rawHomeroom, r.rosterText].some(v => Util.norm(v).toLocaleLowerCase().includes(q));
    });
    const sort = this.state.hrBankSort || { col: 'name', dir: 1 };
    const dir = sort.dir === -1 ? -1 : 1;
    const kindRank = { unmatched: 0, manual: 1, overridden: 2, regular: 3, hidden: 4 };
    list.sort((a, b) => {
      if (sort.col === 'grade') {
        const oa = a.grade ? Util.ord(a.grade) : 99, ob = b.grade ? Util.ord(b.grade) : 99;
        return dir * (oa - ob || natural(a.homeroom, b.homeroom) || natural(a.name, b.name));
      }
      if (sort.col === 'roster') {
        return dir * ((kindRank[a.kind] - kindRank[b.kind]) || natural(a.rosterText, b.rosterText) || natural(a.name, b.name));
      }
      if ((filter === 'ghosts' || filter === 'pending') && a.kind !== b.kind) return (a.kind === 'unmatched' ? -1 : b.kind === 'unmatched' ? 1 : 0);
      return dir * (natural(a.name, b.name) || a.tz.localeCompare(b.tz));
    });
    return list;
  },

  renderHomeroomWorkspace() {
    RulesView.renderHomeroomModeBar.call(this);
    const host = $('homeroomWorkspace');
    if (!host) return;
    if (!$('hrLanesHost')) {
      /* ב-RTL: העמודה הראשונה היא הצד הימני (בנק חניכים) והשנייה היא הצד השמאלי (שכבות וכיתות אם) */
      host.innerHTML = `
        <aside id="hrBankCard" class="card hr-bank" data-drop-bank="1" aria-label="בנק חניכים">
          <div class="hr-bank-head">
            <h3>בנק חניכים</h3>
            <button type="button" class="btn btn-ghost btn-sm" data-act="hrAddStudent">+ הוספת חניך חדש</button>
          </div>
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div id="hrBankModeToggle" class="hr-bank-mode" role="group" aria-label="מצב תצוגת בנק חניכים"></div>
            <div id="hrBankPills" class="hr-bank-pills" role="group" aria-label="סינון משני"></div>
          </div>
          <input id="hrBankSearch" class="inp w-full" placeholder="חיפוש לפי שם, ת.ז או כיתה..." aria-label="חיפוש בבנק חניכים" autocomplete="off">
          <div id="hrBatchBar" class="hr-batch-bar hidden"></div>
          <div id="hrBankTableWrap" class="hr-bank-wrap"></div>
          <div id="hrBankFooter" class="text-xs text-slate-500 flex items-center justify-between gap-2"></div>
          <div id="hrHideZone" class="hr-hide-zone" data-drop-hide="1"></div>
        </aside>
        <div id="hrLanesHost" class="hr-lanes" aria-label="שכבות וכיתות אם"></div>`;
    }
    const search = $('hrBankSearch');
    if (search && document.activeElement !== search) search.value = this.state.hrBankSearch || '';
    const model = RulesView.hrBankModel.call(this);
    this._hrBankCache = model;
    /* ניקוי ת.ז שנבחרו אך כבר אינן קיימות במודל */
    const sel = RulesView.hrSelectedSet.call(this);
    [...sel].forEach(tz => { if (!model.byTz.has(tz)) sel.delete(tz); });
    RulesView.renderHomeroomLanes.call(this);
    RulesView.renderHomeroomBankControls.call(this, model);
    RulesView.renderHomeroomBankTable.call(this, model);
    if (this.state.hrOpenClass) RulesView.renderHomeroomClassPopover.call(this);
    else RulesView.closeHomeroomClassPopover.call(this, false);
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
    const allClasses = Config.allHomeroomClasses({ includeDormant: true });
    /* סדר שכבות אנכי קבוע: י' למעלה (טורקיז-אקליפטוס), י"א באמצע (דבש-חול חמים), י"ב למטה (ירוק מרווה) */
    const extraGrades = [...new Set(allClasses.map(c => Util.parseClass('', c).gradeKey).filter(g => g && !Util.GRADE_KEYS.includes(g)))];
    const gradeOrder = [...Util.GRADE_KEYS, ...extraGrades];
    const poolTone = g => ({ 'י': 'hr-pool-10', 'יא': 'hr-pool-11', 'יב': 'hr-pool-12' }[g] || 'hr-pool-other');
    const rawClassNames = Config.rosterClassNames();

    lanesHost.innerHTML = gradeOrder.map(grade => {
      const classes = allClasses.filter(c => Util.parseClass('', c).gradeKey === grade);
      const totalStudents = classes.reduce((sum, c) => sum + (byClass.get(c) || []).length, 0);
      const pebbles = classes.map(c => {
        const members = byClass.get(c) || [];
        const isGhost = Config.isGhostClass(c);
        const isDormant = Config.isDormantGhostClass(c);
        const isReview = Config.isClassReview(c);
        const isSpec = Config.isSpecialEdClass(c);
        const nick = rawClassNames[c] || Config.nickname(c);
        const selected = this.state.hrOpenClass === c;
        const flashed = this._hrFlashClass === c;
        const statusHtml = isGhost
          ? `<span class="hr-status is-ghost">${isDormant ? 'כיתת רפאים · ריקה' : 'כיתת רפאים'}</span>${isReview ? '<span class="hr-status is-warn">לתיקון</span>' : ''}`
          : isReview ? '<span class="hr-status is-warn">לתיקון</span>' : '<span class="hr-status is-ok">תקין</span>';
        const delBtn = isGhost && members.length === 0
          ? `<button type="button" class="hr-pebble-del" data-act="hrDeleteGhostClass" data-class="${E(c)}" title="מחיקת כיתת רפאים ריקה" aria-label="${E(`מחיקת כיתת רפאים ${c}`)}">✕</button>`
          : '';
        return `<div class="hr-pebble${isGhost ? ' is-ghost' : ''}${isDormant ? ' is-dormant' : ''}${isReview ? ' is-review' : ''}${selected ? ' is-selected' : ''}${flashed ? ' is-just-updated' : ''}"
          role="button" tabindex="0" data-act="hrOpenClass" data-class="${E(c)}" data-drop-class="${E(c)}" aria-expanded="${String(selected)}">
          <div class="hr-pebble-top">
            <div>
              <div class="hr-pebble-name">${E(c)}</div>
              ${nick ? `<span class="hr-pebble-sub">${E(nick)}</span>` : ''}
            </div>
            <span class="hr-pebble-tools"><label class="hr-spec-toggle${isSpec ? ' is-active' : ''}" title="סימון חנ״מ קובע את מסלול הכיתה, אלא אם הוגדר לחניך מסלול ידני">
              <input type="checkbox" data-chg="specialEd" data-class="${E(c)}" aria-label="${E(`כיתת חנ״מ ${c}`)}" ${isSpec ? 'checked' : ''}>חנ"מ</label>${delBtn}</span>
          </div>
          <div class="hr-pebble-bottom">
            <span class="hr-pebble-count">${members.length ? `${members.length} חניכים` : 'ריקה'}</span>
            <span class="flex flex-wrap items-center gap-1">${statusHtml}</span>
          </div>
        </div>`;
      }).join('');
      return `<section class="hr-pool ${poolTone(grade)}" data-grade-lane="${E(grade)}" aria-label="${E(`שכבה ${Util.gl(grade)}`)}">
        <div class="hr-pool-head">
          <div class="hr-pool-title">
            <h3>שכבה ${E(Util.gl(grade))}</h3>
            <span class="hr-pool-meta">${classes.length} כיתות · ${totalStudents} חניכים</span>
          </div>
          <button type="button" class="hr-add-class-btn" data-act="hrAddClass" data-grade="${E(grade)}">+ הוספת כיתה</button>
        </div>
        <div class="hr-pebbles">${pebbles || '<div class="hr-empty-lane">אין כיתות בשכבה זו כרגע · לחצו "+ הוספת כיתה" ליצירת כיתת רפאים</div>'}</div>
      </section>`;
    }).join('');
  },

  renderHomeroomBankControls(model = this._hrBankCache || RulesView.hrBankModel.call(this)) {
    const modeHost = $('hrBankModeToggle'), pillsHost = $('hrBankPills'), batchBar = $('hrBatchBar'), hideZone = $('hrHideZone');
    if (!pillsHost) return;
    const filter = this.state.hrBankFilter || 'pending';
    if (modeHost) {
      modeHost.innerHTML = `
        <button type="button" data-act="hrBankFilter" data-filter="pending" aria-pressed="${String(filter === 'pending')}">לטיפול (${model.counts.pending})</button>
        <button type="button" data-act="hrBankFilter" data-filter="all" aria-pressed="${String(filter === 'all')}">כל החניכים (${model.counts.all})</button>`;
    }
    const pills = [
      ['ghosts', `לא במצבת (${model.counts.ghosts})`, model.counts.unmatched > 0],
      ...(model.counts.mismatches ? [['mismatches', `פערי קבצים (${model.counts.mismatches})`, false]] : []),
      ['overridden', `התאמות (${model.counts.overridden})`, false],
      ['hidden', `מוסתרים (${model.counts.hidden})`, false]
    ];
    pillsHost.innerHTML = pills.map(([key, label, alert]) =>
      `<button type="button" class="hr-pill${alert ? ' has-alert' : ''}" data-act="hrBankFilter" data-filter="${E(key)}" aria-pressed="${String(filter === key)}">${E(label)}</button>`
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
      const subParts = [r.tz];
      if (r.sources && r.sources.length) subParts.push(r.sources.join(', '));
      const mismatchDetails = this.state.hrBankFilter === 'mismatches' && r.mismatch
        ? `<span class="hr-stu-sub" dir="rtl">${E(r.mismatch.sources.map(s => `${s.source === 'groups' ? 'קבוצות' : 'בגרות'}: ${s.homeroom || `שכבה ${Util.gl(s.grade)}`}`).join(' · '))}</span>` : '';
      const restoreBtn = r.kind === 'hidden'
        ? ` <button type="button" class="underline text-xs text-[#355747] mr-1" data-act="hrRestoreStudent" data-tz="${E(r.tz)}">שחזר</button>`
        : '';
      const pulledTitle = r.isPulled ? ' title="נשלף זמנית להעברה; החניך עדיין משויך לכיתתו עד להעברה"' : '';
      const cancelPull = r.isPulled
        ? ` <button type="button" class="hr-cancel-pull" data-act="hrCancelPull" data-tz="${E(r.tz)}" aria-label="${E(`ביטול שליפת ${r.name}`)}">בטל</button>` : '';
      return `<tr draggable="true" data-drag-tz="${E(r.tz)}" class="${checked ? 'is-checked' : ''}">
        <td class="hr-chk-col"><input type="checkbox" data-hr-check="${E(r.tz)}" ${checked ? 'checked' : ''} aria-label="${E(`בחירת ${r.name}`)}"></td>
        <td><span class="hr-stu-name">${E(r.name)}</span><span class="hr-stu-sub" dir="ltr">${E(subParts.join(' · '))}</span>${mismatchDetails}</td>
        <td>${E(r.grade ? Util.gl(r.grade) : '—')}</td>
        <td><span class="hr-roster-tag ${r.rosterTone}"${pulledTitle}>${E(r.rosterText)}</span>${cancelPull}${restoreBtn}</td>
      </tr>`;
    }).join('');
    const emptyMsg = this.state.hrBankFilter === 'pending' && !(this.state.hrBankSearch || '').trim()
      ? '<tr><td colspan="4" class="text-center text-slate-500 py-6"><div>אין חניכים הממתינים לטיפול · כל החניכים משובצים</div><button type="button" class="underline text-xs text-[#355747] mt-1.5" data-act="hrBankFilter" data-filter="all">הצגת כל החניכים</button></td></tr>'
      : '<tr><td colspan="4" class="text-center text-slate-400 py-6">אין חניכים להצגה בסינון זה</td></tr>';
    wrap.innerHTML = `<table class="hr-bank-tbl">
      <thead><tr>
        <th class="hr-chk-col"><input type="checkbox" id="hrSelectAll" ${allChecked ? 'checked' : ''} aria-label="בחירת כל החניכים המוצגים"></th>
        ${sortTh('name', 'שם')}${sortTh('grade', 'שכבה')}${sortTh('roster', 'במצבת')}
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
    const isReview = Config.isClassReview(classKey);
    const isSpec = Config.isSpecialEdClass(classKey);
    const rawName = Config.rosterClassNames()[classKey] || '';
    const nick = Config.nickname(classKey);
    const sel = RulesView.hrSelectedSet.call(this);
    const q = Util.norm(this.state.hrPopSearch || '').toLocaleLowerCase();
    const filtered = q ? members.filter(r => Util.norm(`${r.firstName} ${r.lastName} ${r.tz}`).toLocaleLowerCase().includes(q)) : members;

    pop.innerHTML = `
      <div class="sm-head">
        <div class="sm-title">
          <h2>כיתה ${E(Config.classFullLabel(classKey))}</h2>
          <p>${members.length} חניכים פעילים${isGhost ? ' · כיתת רפאים' : ''}${rawName ? ` · שם במצבת: ${E(rawName)}` : ''}</p>
        </div>
        <button type="button" class="sm-close" data-act="hrCloseClass" aria-label="סגירת חלונית כיתה">✕</button>
      </div>
      <div class="grid gap-2 text-xs bg-[#FAF7EF] p-2.5 rounded-xl border border-[#E6ECE6]">
        <label class="flex items-center gap-2">
          <span class="text-slate-600 whitespace-nowrap">כינוי / שם:</span>
          <input class="inp flex-1 py-1 text-xs" data-chg="hrClassNickname" data-class="${E(classKey)}" value="${E(nick)}" placeholder="${E(rawName || 'למשל: מדעית / מרחב')}">
        </label>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <label class="inline-flex items-center gap-1.5 cursor-pointer font-medium text-[#355747]">
            <input type="checkbox" data-chg="hrClassReview" data-class="${E(classKey)}" ${isReview ? 'checked' : ''}>סמן לבדיקה
          </label>
          <label class="inline-flex items-center gap-1.5 cursor-pointer font-medium text-[#355747]">
            <input type="checkbox" data-chg="specialEd" data-class="${E(classKey)}" ${isSpec ? 'checked' : ''}>כיתת חנ"מ
          </label>
          ${isGhost && members.length === 0 ? `<button type="button" class="btn btn-danger btn-sm" data-act="hrDeleteGhostClass" data-class="${E(classKey)}">מחק כיתה ריקה</button>` : ''}
        </div>
        ${sel.size ? `<button type="button" class="btn btn-primary btn-sm w-full justify-center" data-act="hrAssignSelectedToClass" data-class="${E(classKey)}">+ שבץ ${sel.size} נבחרים לכיתה זו</button>` : ''}
      </div>
      ${members.length > 6 ? `<input id="hrPopSearch" class="inp w-full py-1 text-xs" value="${E(this.state.hrPopSearch || '')}" placeholder="סינון חניכים בכיתה..." aria-label="סינון חניכים בכיתה">` : ''}
      <div class="text-[11px] text-slate-500">גררו חניך החוצה אל כיתה אחרת או אל אזור "עזב / מוסתר"</div>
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
        ? r.manual || r.added
          ? `<button type="button" class="hr-pop-action" data-act="ovRemove" data-return-bank="1" data-tz="${E(r.tz)}" aria-label="${E(`הסר שיוך של ${name} והחזר לבנק`)}">הסר שיוך</button>`
          : `<button type="button" class="hr-pop-action" data-act="ovRemove" data-tz="${E(r.tz)}" title="החזרה לכיתה שבמצבת" aria-label="${E(`החזר את ${name} לכיתה שבמצבת`)}">↩</button>`
        : '';
      return `<li class="hr-pop-row" draggable="true" data-drag-tz="${E(r.tz)}">
        <div class="flex items-center gap-2 min-w-0">
          <span class="hr-grip" aria-hidden="true">⋮⋮</span>
          <div class="min-w-0">
            <button type="button" class="font-semibold text-[#355747] hover:underline text-right truncate block" data-act="openProfile" data-tz="${E(r.tz)}">${E(name)}</button>
            <span class="text-[11px] text-slate-500 font-mono" dir="ltr">${E(r.tz)}</span>
          </div>
        </div>
        <div class="flex flex-wrap items-center justify-end gap-1">
          ${badge}${undo}
          <button type="button" class="hr-pop-action" data-act="hrHideStudent" data-tz="${E(r.tz)}" aria-label="${E(`העבר את ${name} לעזב / מוסתר`)}">עזב / מוסתר</button>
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
      { key: 'code', label: `מספר או קוד כיתה בשכבה ${Util.gl(grade)}`, placeholder: `למשל 5 או ${grade}5` },
      { key: 'nickname', label: 'שם / כינוי כיתה (אופציונלי)', placeholder: 'למשל מדעית / מרחב' }
    ], v => {
      const res = Config.upsertGhostClass(grade, v.code, { nickname: v.nickname });
      if (res.ok) {
        this.state.hrOpenClass = res.classKey;
        this.afterDataChange();
        this.toast(`נוצרה כיתת רפאים ${Config.classFullLabel(res.classKey)}`, 'ok');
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
      const isGhost = !info || info.kind === 'unmatched' || info.kind === 'manual' || (info.rec && info.rec.added);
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

  hrRestoreStudent(el) {
    const tz = Util.normId(el.dataset.tz);
    if (!tz) return;
    const rawRow = (Config.getRosterEntry()?.data || []).find(r => r.tz === tz && !Util.isJunior(r.grade));
    const ov = Config.getRosterOverrides()[tz];
    if (rawRow || (ov && ((ov.grade && ov.homeroom) || ov.unassigned))) {
      const res = Config.setRosterOverride(tz, { hidden: false });
      if (res.ok === false) return this.toast(res.error || 'שחזור החניך נכשל', 'error');
      this.afterDataChange();
      this.toast(ov && ov.unassigned ? 'החניך שוחזר לבנק כלא במצבת' : 'החניך שוחזר למערכת', 'ok');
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

  hrCancelPull(el) {
    const tz = Util.normId(el.dataset.tz);
    RulesView.hrPulledSet.call(this).delete(tz);
    RulesView.hrSelectedSet.call(this).delete(tz);
    RulesView.renderHomeroomWorkspace.call(this);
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

  hrClassNickname(el) {
    const res = Config.setNickname(el.dataset.class, el.value);
    if (res.ok === false) { this.afterClassSettingChange(); return this.toast(res.error || 'שמירת הכינוי נכשלה', 'error'); }
    this.afterClassSettingChange();
    this.toast(el.value.trim() ? `עודכן שם הכיתה: ${Config.classFullLabel(el.dataset.class)}` : `הוסר הכינוי של ${el.dataset.class}`, 'ok');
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
    renderCloudLog();
    renderCloudSummary(this.cloudService());
    const el = $('syncStatus');
    const s = this.cloudService().status, url = this.cloudService().url();
    const conflict = $('cloudConflict');
    if (conflict) conflict.hidden = s.kind !== 'conflict';
    let t;
    if (!url) t = '💾 נתונים מקומיים (ללא סנכרון ענן)';
    else if (!this.cloudService().configured() && s.kind !== 'conflict') t = '☁️ נדרשת התחברות עם Google · הנתונים נשמרו מקומית';
    else if (s.kind === 'busy') t = '☁️ מסנכרן...';
    else if (s.kind === 'error' || s.kind === 'conflict') t = s.text || s.error ||
      (s.kind === 'error' ? '☁️ הסנכרון נכשל' : '☁️ נדרשת החלטה על התנגשות');
    else if (this.cloudService().hasUnpublished()) t = '☁️ שינויים מקומיים טרם סונכרנו';
    else if (s.kind === 'ok') t = '☁️ מסונכרן';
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
          <button type="button" class="btn btn-primary btn-sm" data-act="cloudSync">סנכרן לענן כעת</button>
          <button type="button" class="btn btn-ghost btn-sm" data-act="cloudPull">משיכה מהענן</button>
        </div>
        <div id="cloudGoogleAuth"></div>
        ${cloud._onboarding ? '<p class="text-xs text-amber-700">כדי להצטרף יש להתחבר עם Google ולהזין ולשמור את קוד ההצפנה של בית הספר.</p>' : ''}
        <details ${!cloud.configured() || cloud._onboarding ? 'open' : ''}>
          <summary class="cursor-pointer font-medium">הגדרות חיבור</summary>
          <div class="grid gap-3 mt-3">
            <label class="flex flex-col gap-1">כתובת Web App של Google Apps Script
              <input id="cloudUrl" class="inp" dir="ltr" placeholder="https://script.google.com/macros/s/…/exec" value="${E(cloud.url())}"></label>
            <label class="flex flex-col gap-1">Google Client ID
              <input id="cloudClientId" class="inp" dir="ltr" value="${E(cloud.clientId())}"></label>
            <label class="flex flex-col gap-1" for="cloudPass">קוד בית-ספר (חובה להצפנה בענן)</label>
            <div class="flex gap-2"><input id="cloudPass" class="inp flex-1" type="password" autocomplete="off" placeholder="${E(cloudPassPlaceholder(cloud))}">
              <button type="button" class="btn btn-ghost btn-sm" data-toggle-pass aria-controls="cloudPass" aria-pressed="false">הצג</button></div>
            <div><button type="button" class="btn btn-ghost btn-sm" data-act="cloudSave">שמירת הגדרות</button></div>
          </div>
        </details>
      </section>
      <section class="card p-4 space-y-3">
        <h3 class="font-semibold">שיתוף עם הצוות</h3>
        <p class="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800">הקישור מכיל את כתובת השרת בלבד ללא סודות, ומזהה לקוח Google אם הוגדר מזהה שונה מברירת המחדל. הוא תומך רק בכתובות Google Apps Script ודורש אישור מפורש של הכתובת לפני שמירתה. ודאו עם מנהל המערכת שהכתובת נכונה; עצם היותה ב-Google אינו מעיד שהיא מהימנה. להצטרפות נדרשים חשבון Google מורשה ברשימת הצוות וקוד בית-הספר בנפרד.</p>
        <button type="button" class="btn btn-ghost btn-sm" data-act="cloudJoinLink">העתקת קישור הצטרפות לצוות</button>
        <p id="cloudAdminUpgrade" class="text-xs text-amber-700" hidden>שרת הענן אינו תומך בניהול צוות מהדשבורד. יש לעדכן את פריסת Apps Script.</p>
        <div id="cloudTeamAdmin"></div>
      </section>`;
    this.renderCloudAuth();
    RulesView.renderCloudTeam.call(this);
    renderCloudSummary(cloud);
    renderCloudLog();
  },

  renderCloudTeam() {
    const host = $('cloudTeamAdmin'), notice = $('cloudAdminUpgrade'), cloud = this.cloudService();
    if (notice) notice.hidden = !cloud.configured() || cloud._adminCapability !== false;
    if (!host) return;
    if (!cloud.isCloudAdmin()) { host.replaceChildren(); delete host.dataset.revision; return; }
    if (host.dataset.revision === String(cloud._settingsRevision)) return;
    host.dataset.revision = String(cloud._settingsRevision);
    host.innerHTML = `<section class="cloud-team">
      <h4 class="font-semibold">ניהול צוות מורשה</h4>
      <label for="cloudTeamInput">הוספת כתובות אימייל (מופרדות בפסיק או בשורה חדשה)</label>
      <div class="cloud-team-add"><textarea id="cloudTeamInput" class="inp" dir="ltr" rows="2"></textarea>
        <button type="button" class="btn btn-primary btn-sm" data-team-add>הוסף לרשימה</button></div>
      <p class="cloud-team-message" role="status" aria-live="polite"></p>
      <div class="cloud-team-list"></div>
    </section>`;
    const message = host.querySelector('.cloud-team-message'), list = host.querySelector('.cloud-team-list');
    const input = host.querySelector('#cloudTeamInput'), addButton = host.querySelector('[data-team-add]');
    const identity = cloud.identity(), settingsRevision = cloud._settingsRevision;
    const current = () => host.isConnected && host.contains(list) && cloud.isCloudAdmin() &&
      cloud.identity() === identity && cloud._settingsRevision === settingsRevision;
    const renderList = result => {
      const emails = [...result.emails].sort(), admins = new Set(result.admins);
      list.innerHTML = `<div class="cloud-team-count">${emails.length} מורשים</div><ul>${emails.map(email =>
        `<li><span><bdi>${E(email)}</bdi>${admins.has(email) ? ' <span class="cloud-team-admin-badge">מנהל</span>' : ''}</span>
        <button type="button" class="btn btn-ghost btn-sm" data-team-remove="${E(email)}" ${email === identity.email.trim().toLowerCase() ? 'disabled title="לא ניתן להסיר את החשבון המחובר"' : ''}>הסר</button></li>`).join('')}</ul>`;
    };
    const run = async (operation, success) => {
      addButton.disabled = true;
      list.querySelectorAll('button').forEach(button => { button.disabled = true; });
      message.textContent = 'טוען...';
      try {
        const result = await operation();
        if (!current()) return;
        renderList(result);
        if (success) success();
        message.textContent = '';
      } catch (e) {
        if (current()) message.textContent = e.message || 'ניהול הצוות נכשל';
        else if (host.isConnected && !cloud.isCloudAdmin() && cloud.identity() === identity && cloud._settingsRevision === settingsRevision)
          this.toast(e.message || 'ניהול הצוות נכשל', 'error');
      } finally {
        if (current()) {
          addButton.disabled = false;
          list.querySelectorAll('[data-team-remove]').forEach(button => {
            button.disabled = button.dataset.teamRemove === identity.email.trim().toLowerCase();
          });
        }
      }
    };
    addButton.addEventListener('click', () => run(() => cloud.addAllowedEmails(input.value), () => { input.value = ''; }));
    list.addEventListener('click', e => {
      const button = e.target.closest('[data-team-remove]');
      if (!button || button.disabled || !this.confirmAction(`להסיר את ${button.dataset.teamRemove} מרשימת הצוות?`)) return;
      run(() => cloud.removeAllowedEmail(button.dataset.teamRemove));
    });
    if (this.state.settingsView === 'system') run(() => cloud.listAllowedEmails());
    else delete host.dataset.revision;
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
      ${!identity && !(window.google && window.google.accounts && window.google.accounts.id) ? '<p class="text-xs text-slate-500">כפתור Google יופיע כשהשירות יהיה זמין; ניתן להמשיך במצב קריאה בלבד.</p>' : ''}`;
    const details = container.closest('.card')?.querySelector('details');
    if (details && (!cloud.configured() || cloud._onboarding)) details.open = true;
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
      if (action) recordCloudLog(cloud, action, 'error');
      this.renderSync();
      this.renderCloudAccess();
      this.toast(e.message || 'הפעולה נכשלה', 'error');
      return null;
    }
    if (action) recordCloudLog(cloud, action, !r ? 'error' : r === 'kept-local' ? 'conflict' : 'ok',
      r && typeof r === 'object' ? r.rev : cloud.meta().rev);
    if (cloudAccess && identity === cloud.identity() && settingsRevision === cloud._settingsRevision) this.completeCloudAccess(r);
    try {
      this.rosterReport = null;
      if (r === 'applied') this.afterDataChange();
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
  calibModel() {
    const r = Config.editRules(), cat = r.questionnaires || {}, rows = [];
    const ordOf = name => { const i = this.CALIB_ORDER.findIndex(n => Util.norm(name).includes(Util.norm(n))); return i < 0 ? 50 : i; };
    const nameOf = code => (cat[code] && cat[code].name) || '';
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

  renderCalibration() {
    const host = $('qCalib');
    if (!host) return;
    const rows = this.calibModel();
    this._calibRows = rows;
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
    const r = Config.editRules();
    const targets = [];
    [...r.coreSubjects].forEach(s => {
      if (s.variableUnits) Object.keys(s.levels || {}).sort().forEach(l => targets.push({ v: `core:${s.id}:${l}`, l: `${s.name} ${l} יח'` }));
      else targets.push({ v: `core:${s.id}:`, l: `${s.name} (${s.units || 2} יח')` });
    });
    r.majors.forEach(m => targets.push({ v: `major:${m.id}`, l: `מגמה: ${m.name}` }));
    r.internals.forEach(i => targets.push({ v: `internal:${i.id}`, l: `יחידה פנימית: ${i.name}` }));
    targets.push({ v: 'immigrant', l: 'שאלון עולים / מותאם' });
    const subs = this.calibModel().filter(x => x.loc.t === 'core' && !x.sub);
    const cur = row ? { code: row.code, name: row.name, target: row.targetKey, weight: row.weight, internal: row.internal ? '1' : '', sub: row.sub ? `${row.loc.id}|${row.loc.level}|${row.loc.ci}` : '' }
      : { code: preset.code || '', name: preset.name || '', target: targets[0].v, weight: 100, internal: '', sub: '' };
    const sel = (key, opts, val) => `<select class="inp" data-f="${key}">${opts.map(o => `<option value="${E(o.v)}" ${o.v === val ? 'selected' : ''}>${E(o.l)}</option>`).join('')}</select>`;
    this.formCtx = { onSubmit: values => this.calibSave(values, row) };
    this.openModal(`
      <h3 class="text-lg font-semibold mb-3">${row ? `עריכת שאלון ${E(row.code)}` : 'הוספת סמל שאלון'}</h3>
      <div class="grid gap-3 text-sm">
        <label class="flex flex-col gap-1">סמל שאלון<input class="inp font-mono" data-f="code" value="${E(cur.code)}" ${row ? 'readonly' : ''}></label>
        <label class="flex flex-col gap-1">שם שאלון<input class="inp" data-f="name" value="${E(cur.name)}"></label>
        <label class="flex flex-col gap-1">מקצוע ורמה${sel('target', targets, cur.target)}</label>
        <label class="flex flex-col gap-1">תחליף לשאלון (עולים / מותאם) – אם נבחר, גובר על המקצוע שלמעלה${sel('sub', [{ v: '', l: '— שאלון עצמאי (לא תחליף) —' }, ...subs.map(s => ({ v: `${s.loc.id}|${s.loc.level}|${s.loc.ci}`, l: `${s.code} · ${s.group}` }))], cur.sub)}</label>
        <div class="grid grid-cols-2 gap-3">
          <label class="flex flex-col gap-1">משקל (%)<input class="inp" type="number" min="0" max="100" data-f="weight" value="${cur.weight ?? ''}"></label>
          <label class="flex flex-col gap-1">רכיב${sel('internal', [{ v: '', l: 'בחינה חיצונית' }, { v: '1', l: 'הערכה פנימית (בית-ספרי)' }], cur.internal)}</label>
        </div>
        <p class="text-xs text-slate-500">משקל ורכיב חלים על שאלונים בליבה; מגמות, יחידות פנימיות ושאלוני עולים נקבעים לפי הקבוצה.</p>
      </div>
      <div id="formErr" class="text-sm text-red-600 mt-2" role="alert"></div>
      <div class="flex gap-2 mt-4"><button type="button" class="btn btn-primary" data-act="formSubmit">שמירה</button><button type="button" class="btn btn-ghost" data-act="closeModal">ביטול</button></div>`);
  },

  calibDetach(r, code) {
    const strip = list => { for (let i = list.length - 1; i >= 0; i--) { list[i].codes = (list[i].codes || []).filter(c => String(c) !== code); if (!list[i].codes.length) list.splice(i, 1); } };
    r.coreSubjects.forEach(s => { if (s.variableUnits) Object.values(s.levels || {}).forEach(strip); else strip(s.components || (s.components = [])); });
    r.majors.forEach(m => { m.codes = m.codes.filter(c => String(c) !== code); if (m.weights) delete m.weights[code]; });
    r.internals.forEach(i => { i.codes = i.codes.filter(c => String(c) !== code); });
    if (r.exceptionDetection && r.exceptionDetection.immigrantCodes) r.exceptionDetection.immigrantCodes = r.exceptionDetection.immigrantCodes.filter(c => String(c) !== code);
  },

  calibSave(v, row) {
    const code = String(v.code || '').trim(), name = String(v.name || '').trim();
    if (!code) return { ok: false, error: 'יש להזין סמל שאלון' };
    if (!/^[\w\u0590-\u05FF-]+$/.test(code)) return { ok: false, error: 'סמל שאלון יכול להכיל אותיות, ספרות ומקף בלבד' };
    const weight = Number(v.weight);
    const isCore = v.target.startsWith('core:') || v.sub;
    if (isCore && !(weight >= 0 && weight <= 100)) return { ok: false, error: 'משקל חייב להיות בין 0 ל-100' };
    if (!row && this.calibModel().some(x => x.code === code)) return { ok: false, error: `הסמל ${code} כבר קיים בטבלה – ערכו אותו במקום להוסיף` };
    const res = Config.updateRules(r => {
      const sameSpot = row && row.targetKey === v.target && !!row.sub === !!v.sub;
      const findList = (id, level) => {
        const s = r.coreSubjects.find(x => x.id === id);
        if (!s) throw new Error('מקצוע לא נמצא');
        return s.variableUnits ? (s.levels[level] || (s.levels[level] = [])) : (s.components || (s.components = []));
      };
      if (sameSpot && row.loc.t === 'core') {
        const comp = findList(row.loc.id, row.loc.level)[row.loc.ci];
        if (comp) { comp.weight = weight; comp.internal = !!v.internal; }
      } else {
        if (row) this.calibDetach(r, row.code);
        if (v.sub) {
          const [id, level, ci] = v.sub.split('|');
          const comp = findList(id, level)[Number(ci)];
          if (!comp) throw new Error('השאלון הראשי לא נמצא');
          comp.codes.push(code);
        } else if (v.target.startsWith('core:')) {
          const [, id, level] = v.target.split(':');
          const comp = { enabled: true, codes: [code], weight };
          if (v.internal) comp.internal = true;
          findList(id, level).push(comp);
        } else if (v.target.startsWith('major:')) {
          const m = r.majors.find(x => x.id === v.target.slice(6));
          m.codes.push(code);
        } else if (v.target.startsWith('internal:')) {
          r.internals.find(x => x.id === v.target.slice(9)).codes.push(code);
        } else {
          r.exceptionDetection = r.exceptionDetection || {};
          r.exceptionDetection.immigrantCodes = [...(r.exceptionDetection.immigrantCodes || []), code];
        }
      }
      r.questionnaires = r.questionnaires || {};
      const old = r.questionnaires[code] || {};
      r.questionnaires[code] = { ...old, name: name || old.name || '', expectedGrade: old.expectedGrade || 'יב' };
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
    try {
      saveCloudForm(this.cloudService());
      this.renderSync();
      this.toast('הגדרות הענן נשמרו', 'ok');
      await this.syncCloudAccess();
    } catch (e) { this.toast(`שמירת הגדרות הענן נכשלה: ${e.message}`, 'error'); }
  },
  async cloudPull() {
    if (!this.cloudService().url()) return this.toast('לא הוגדרה כתובת סנכרון ענן', 'warn');
    if (this.cloudService().hasUnpublished() && !this.confirmAction('יש שינויים שלא סונכרנו. משיכה מהענן תדרוס אותם. להמשיך?')) return;
    const r = await this.cloudRefresh(() => this.cloudService().pullCloudState({ force: true }), { cloudAccess: true, action: 'pull' });
    if (r === 'kept-local') this.toast('בוצעו שינויים בזמן המשיכה; הם נשמרו. יש לפתור את ההתנגשות לפני סנכרון.', 'warn');
    else if (r) this.toast(r === 'applied' ? 'הנתונים נטענו מהענן' : 'אין עדיין נתונים בענן', r === 'applied' ? 'ok' : 'info');
  },
  async cloudSync() {
    try {
      saveCloudForm(this.cloudService());
      if (!this.cloudService().url()) return this.toast('יש להגדיר כתובת סנכרון ענן בהגדרות', 'warn');
      const r = await this.syncCloudAccess({ push: true });
      if (!r) return;
      if (r === 'kept-local') return;
      this.toast('הנתונים סונכרנו לענן', 'ok');
    } catch (e) { this.toast(`הסנכרון נכשל: ${e.message}`, 'error'); }
    finally {
      this.renderSync();
    }
  },
  async cloudForcePush() {
    if (!this.confirmAction('דחיפה כפויה תחליף את נתוני הענן בנתונים המקומיים ותשפיע על כל הצוות. מומלץ לייצא גיבוי מקומי קודם. להמשיך?')) return;
    const r = await this.cloudRefresh(() => this.cloudService().pushCloudState({ force: true }), { cloudAccess: true, action: 'force' });
    if (r && r !== 'kept-local') this.toast('הנתונים המקומיים נשלחו לענן', 'ok');
  },
  async cloudJoinLink() {
    try {
      saveCloudForm(this.cloudService());
      await navigator.clipboard.writeText(this.cloudService().teamJoinLink());
      this.toast('קישור ההצטרפות הועתק. יש לשתף רק בערוץ פרטי עם הצוות.', 'ok');
    } catch (e) { this.toast(`העתקת הקישור נכשלה: ${e.message}`, 'error'); }
  },
  async backupExport() {
    try { await this.cloudService().exportBackup(); }
    catch (e) { this.toast(`ייצוא הגיבוי נכשל: ${e.message}`, 'error'); }
  },
  cloudGoogleSignOut() {
    this.cloudService().signOutGoogle();
    this.renderSync();
    this.renderCloudCard();
  },
  async cloudWipeLocal() {
    if (!this.confirmAction('פעולה זו מנתקת את המחשב הזה בלבד ומוחקת ממנו את הנתונים ואת קוד הגישה, כדי שמשתמשים אחרים במחשב המשותף לא יוכלו לראות פרטי תלמידים.\n\nהנתונים של בית הספר בענן לא יימחקו ויישארו שמורים.\n\nשינויים שעדיין לא נשמרו בענן יאבדו, והדף ייטען מחדש. להמשיך?')) return;
    try { await this.cloudService().wipeLocalSession(); }
    catch (e) { this.toast(`מחיקת הנתונים המקומיים נכשלה: ${e.message}. הסנכרון נשאר חסום; יש לנסות למחוק שוב.`, 'error'); }
  },
  calibAdd() { this.openCalibModal(null); },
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
  settingsView(el) {
    const previous = this.state.settingsView;
    this.state.settingsView = el.dataset.view;
    this.renderSettingsNav();
    if (el.dataset.view === 'system') {
      const host = $('cloudTeamAdmin');
      if (host && previous !== 'system') delete host.dataset.revision;
      RulesView.renderCloudTeam.call(this);
    }
  },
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
    if (res.ok === false) return this.toast(res.error || 'שמירת הדריסה נכשלה', 'error');
    ['overrideTraineeSearch', 'ovGrade', 'ovHomeroom', 'ovOtherHomeroom', 'ovTrack', 'ovNote', 'ovName'].forEach(id => setVal(id, ''));
    $('ovOtherHomeroom').classList.add('hidden');
    setChecked('ovHidden', false);
    this.ovTz = '';
    this.toast(res.removed ? 'הדריסה זהה לשיוך שבקובץ ולכן לא נשמרה' : 'הדריסה נשמרה והופעלה בכל הפאנלים', res.removed ? 'info' : 'ok');
    this.afterDataChange();
  },
  classRoster(el) { this.openClassRoster(el.dataset.class); },
  ovRemove(el) {
    const ov = Config.getRosterOverrides()[el.dataset.tz];
    const returnToBank = el.dataset.returnBank === '1' || !!(ov && ov.manual && ov.homeroom);
    if (ov && ov.unassigned && !this.confirmAction('למחוק את החניך מהבנק? אם אינו מופיע בקובץ מקור, לא ניתן יהיה לשחזרו.')) return;
    const res = returnToBank
      ? Config.setRosterOverride(el.dataset.tz, { grade: '', homeroom: '', hidden: false, manual: true, unassigned: true })
      : Config.removeRosterOverride(el.dataset.tz);
    if (res.ok === false) return this.toast(res.error || 'ביטול הדריסה נכשל', 'error');
    RulesView.hrPulledSet.call(this).delete(Util.normId(el.dataset.tz));
    this.toast(returnToBank ? 'השיוך הוסר והחניך חזר לבנק כלא במצבת' : ov && ov.unassigned ? 'החניך הוסר מהבנק' : 'הדריסה בוטלה – חזר השיוך שבקובץ', 'ok');
    this.afterDataChange();
  },
  ovClearAll() {
    const count = Object.keys(Config.getRosterOverrides()).length;
    if (!count || !this.confirmAction(`לבטל את כל ${count} דריסות השיוך הפעילות? חניכים ידניים ללא כיתה וללא קובץ מקור יימחקו גם מהבנק.`)) return;
    const res = Config.clearRosterOverrides();
    if (res.ok === false) return this.toast(res.error || 'ביטול הדריסות נכשל', 'error');
    this.toast('כל הדריסות בוטלו – חזרו השיוכים שבקובץ', 'ok');
    this.afterDataChange();
  },
  rulesTab(el) { this.state.rulesTab = el.dataset.sub; this.renderRulesDrawer(); },
  cohortEdit(el) {
    Config.setActiveCohort(el.dataset.id);
    ['settings'].forEach(t => this.dirty.add(t));
    this.renderTab('settings');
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
    const list = Config.editRules()[{ core: 'coreSubjects', major: 'majors', internal: 'internals' }[el.dataset.kind]] || [];
    const c = list.find(x => x.id === el.dataset.id);
    if (c && this.confirmAction(`להסיר את "${c.name}" מכללי הזכאות?`)) this.applyRule(Config.removeClause(el.dataset.kind, el.dataset.id));
  },
  compAdd(el) {
    const { kind, id, level } = el.dataset;
    this.formModal('הוספת שאלון', [
      { key: 'codes', label: 'סמלי שאלון (חלופיים, מופרדים בפסיקים)' },
      { key: 'weight', label: 'משקל (%)', type: 'number', value: 0 },
      { key: 'label', label: 'תיאור (אופציונלי)' }
    ], v => Config.upsertComponent(kind, id, level, null, { codes: v.codes.split(',').map(x => x.trim()).filter(Boolean), weight: Number(v.weight), label: v.label.trim() }));
  },
  compRemove(el) { this.applyRule(Config.removeComponent(el.dataset.kind, el.dataset.id, el.dataset.level, +el.dataset.i)); },
  qRemove(el) { this.applyRule(Config.removeQuestionnaire(el.dataset.code)); },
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
  compEnabled(el) { this.patchComp(el, { enabled: el.checked }); },
  compCodes(el) { this.patchComp(el, { codes: el.value.split(',').map(x => x.trim()).filter(Boolean) }); },
  compWeight(el) { this.patchComp(el, { weight: Number(el.value) }); },
  compGrade(el) { this.patchComp(el, { expectedGrade: el.value }); this.renderRulesDrawer(); },
  /* ריק = מחיקת הדריסה וירושת ברירת המחדל של המחזור; ציונים נגזרים מחושבים מחדש מיד */
  compMagen(el) {
    const v = el.value.trim(), n = Number(v);
    if (v !== '' && !(isFinite(n) && n >= 0 && n <= 100)) { this.toast('משקל המגן חייב להיות בין 0 ל-100', 'error'); this.renderRulesDrawer(); return; }
    this.patchComp(el, { magenWeight: v === '' ? null : n });
    this.renderRulesDrawer();
  },
  ruleToggle(el) { this.applyRule(Config.toggleClause(el.dataset.kind, el.dataset.id)); },
  clauseCodes(el) { this.applyRule(Config.setClauseCodes(el.dataset.kind, el.dataset.id, el.value)); },
  clauseKeywords(el) { this.applyRule(Config.patchClause(el.dataset.kind, el.dataset.id, { keywords: el.value.split(',').map(x => x.trim()).filter(Boolean) })); },
  internalGrade(el) { this.applyRule(Config.patchClause('internal', el.dataset.id, { expectedGrade: el.value })); },
  clauseGrade(el) { this.applyRule(Config.patchClause(el.dataset.kind, el.dataset.id, { expectedGrade: el.value })); this.renderRulesDrawer(); },
  gateToggle(el) { this.applyRule(Config.setGateEnabled(el.dataset.gate, el.checked)); },
  gateUnits(el) { this.applyRule(Config.updateRules(r => { r.gates.major.requiredUnits = Math.max(1, Math.min(5, Number(el.value) || 5)); })); },
  qName(el) { this.applyRule(Config.setQuestionnaire(el.dataset.code, { name: el.value.trim() })); },
  qGrade(el) {
    let res;
    el.dataset.code.split(',').filter(Boolean).forEach(code => { res = Config.setQuestionnaire(code, { expectedGrade: el.value }); });
    this.applyRule(res);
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
      return `<section class="card p-4 sd-source-card" data-drop="${E(key)}">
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
        <button type="button" class="btn btn-primary w-full sd-source-upload" data-upload="${E(key)}">טעינת קובץ</button>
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
      this.state.rulesTab = 'core';
      this.state.selectedCoreSubjectId = button.dataset.coreSelect;
      this.renderRulesDrawer();
    });
    on('qCalibSearch', 'input', e => {
      this.state.calibSearch = e.target.value;
      RulesView.renderCalibrationTable.call(this);
    });
    document.addEventListener('click', e => {
      const target = e.target.closest && e.target.closest('details.sd-kebab');
      document.querySelectorAll('#panel-settings details.sd-kebab[open]').forEach(menu => {
        if (menu !== target || e.target.closest('[data-act]')) menu.open = false;
      });
    }, true);
    on('qualityDetails', 'click', e => {
      const filter = e.target.closest('[data-quality-filter]');
      if (filter) {
        this.state.qualityFilter = filter.dataset.qualityFilter;
        this.state.qualityExpanded = false;
        this.renderQualityCard();
        return;
      }
      if (e.target.closest('[data-quality-more]')) {
        this.state.qualityExpanded = true;
        this.renderQualityCard();
        return;
      }
      const button = e.target.closest('[data-quality-open]');
      const group = button && this._qualityGroups && this._qualityGroups[Number(button.dataset.qualityOpen)];
      if (!group) return;
      const students = new Map();
      group[1].forEach(({ signal }) => students.set(signal.tz, signal));
      const rows = [...students.values()].map(signal => {
        const trainee = Store.trainees.get(signal.tz);
        return `<li><button type="button" class="underline" data-act="openProfile" data-tz="${E(signal.tz)}">${E(trainee ? trainee.name : signal.tz)}</button><ul>${signal.dataQuality.map(flag => `<li>${E(flag.label)}${flag.detail ? `: ${E(flag.detail)}` : ''}</li>`).join('')}</ul></li>`;
      }).join('');
      this.openModal(`<div class="flex items-center justify-between gap-2"><h3 class="text-lg font-semibold">${E(group[0])} · ${group[1].length} רשומות</h3><button type="button" class="btn btn-ghost btn-sm" data-act="closeModal">סגירה</button></div><ul class="text-sm space-y-3 mt-3">${rows}</ul>`, true);
    });
    on('cloudBody', 'click', e => {
      const button = e.target.closest('[data-toggle-pass]');
      const input = $('cloudPass');
      if (!button || !input) return;
      const visible = input.type === 'password';
      input.type = visible ? 'text' : 'password';
      button.textContent = visible ? 'הסתר' : 'הצג';
      button.setAttribute('aria-pressed', String(visible));
    });
    const num = (id, fn) => on(id, 'change', e => (e.target.value === '' ? this.renderRulesDrawer() : this.applyRule(fn(Number(e.target.value)))));
    on('ruleCompEnabled', 'change', e => this.applyRule(Config.setCompensation({ enabled: e.target.checked })));
    on('ruleCompPoints', 'change', e => this.applyRule(Config.setCompensation({ pointsEnabled: e.target.checked })));
    num('ruleCompMin', v => Config.setCompensation({ min: v }));
    num('ruleCompMax', v => Config.setCompensation({ max: v }));
    num('ruleCompCount', v => Config.setCompensation({ maxCount: v }));
    on('ruleCompExcluded', 'change', e => this.applyRule(Config.setCompensation({ excludedSubjects: e.target.value.split(',') })));
    num('ruleParamPass', v => Config.setRuleParam('passGrade', v));
    num('ruleParamBorderline', v => Config.setRuleParam('borderlineMin', v));
    num('ruleParamBonus', v => Config.setRuleParam('borderlineBonus', v));
    num('ruleParamMagen', v => Config.setRuleParam('magenWeight', v));
    on('rulesReset', 'click', () => {
      if (!this.confirmAction(`לשחזר את כללי הזכאות והמשקלים של ${this.cohortName(Config.getActiveCohortId())} לברירת המחדל?`)) return;
      this.applyRule(Config.resetRules());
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
      if (!this.confirmAction('האיפוס ימחק את כל כללי הזכאות, החריגים, הכינויים, פרופילי המיפוי ודריסות שיוך (rosterOverrides). המצבת תישאר. המחיקות יסונכרנו גם לענן אם הוגדר וישפיעו על כל הצוות. להמשיך?')) return;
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
      }
    });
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
        this.state.hrBankFilter = 'pending';
        RulesView.renderHomeroomWorkspace.call(this);
        this.toast(`${tzs.length} חניכים נשלפו לבנק לטיפול`, 'info');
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
