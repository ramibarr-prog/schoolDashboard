(function () {
  'use strict';
  const E = Util.esc;
  const $ = id => document.getElementById(id);
  const setHtml = (id, html) => { const el = $(id); if (el) el.innerHTML = html; return el; };
  const prerequisites = list => new Map([...new Set(list.map(t => t.gradeKey))]
    .map(grade => [grade, SignalEngine.prerequisitesFor(grade)]));

  const studentCountText = n => n === 1 ? 'חניך אחד' : `${n} חניכים`;
  const anomalyCountText = n => n === 1 ? 'חריגה אחת' : `${n} חריגות`;

  function buildGroupHotspots(rows, limit = 3) {
    const validCats = ['missing', 'missing_major', 'duplicate'];
    const byPair = new Map();
    (Array.isArray(rows) ? rows : []).forEach(r => {
      if (!r || r.isRoutineDuplicate || !validCats.includes(r.category)) return;
      const subject = r.subject || '';
      const key = `${r.category}::${subject}`;
      let e = byPair.get(key);
      if (!e) { e = { category: r.category, subject, tzs: new Set(), rowsCount: 0 }; byPair.set(key, e); }
      e.tzs.add(r.tz);
      e.rowsCount++;
    });
    const all = [...byPair.values()]
      .map(e => ({ category: e.category, subject: e.subject, students: e.tzs.size, count: e.tzs.size, studentsCount: e.tzs.size, rowsCount: e.rowsCount, tzs: [...e.tzs].sort() }))
      .sort((a, b) => b.students - a.students || b.rowsCount - a.rowsCount || natural(a.subject, b.subject) || natural(a.category, b.category));
    return { total: all.length, items: all.slice(0, limit), all };
  }

  function defaultAnomaliesModel(am) {
    if (!am || !Array.isArray(am.rows)) return am;
    const rows = am.rows.filter(r => !r.isRoutineDuplicate);
    if (rows.length === am.rows.length) return am;
    const byCategory = { missing: 0, duplicate: 0, suspect: 0 }, byTrainee = new Map();
    rows.forEach(r => {
      byCategory[r.category === 'missing_major' ? 'missing' : r.category]++;
      if (!byTrainee.has(r.tz)) byTrainee.set(r.tz, { tz: r.tz, items: [], severe: false, text: '' });
      const a = byTrainee.get(r.tz);
      a.items.push(r);
      if (r.kind !== 'nomajor') a.severe = true;
    });
    byTrainee.forEach(a => {
      a.text = a.items.map(r => `${GroupAnalyzer.ANOMALY_LABEL[r.kind] || r.kindLabel}: ${r.subject}`).join(' • ');
    });
    return { ...am, rows, total: rows.length, studentsCount: byTrainee.size, byCategory, byTrainee };
  }

  document.addEventListener('click', event => {
    const target = event.target.closest && event.target.closest('[data-act="bagrutPin"], [data-act="weaknessRiskApply"]');
    if (target && window.App) window.App.dirty.add('overview');
  }, true);

  window.OverviewView = {
  overviewList(ignoreClass = false) {
    const f = this.state.filters;
    return this.sortTrainees(Store.traineeList().filter(t =>
      (f.grade === 'all' || t.gradeKey === f.grade) && (ignoreClass || f.cls === 'all' || t.classKey === f.cls)));
  },

  attentionModel(list = this.filtered(), rows, sheet, signalByTz) {
    const coverage = prerequisites(list);
    if (Store.loaded.bagrut && !signalByTz) signalByTz = SignalEngine.computeAll(this.state.sim).byTz;
    const bagrutRisk = Store.loaded.bagrut ? (rows || list.map(t => ({ t, ev: this.getEval(t.tz) })))
      .filter(r => {
        if (!(r.ev.manual || coverage.get(r.t.gradeKey)?.hasBagrut) || !r.ev.atRisk) return false;
        if (!r.ev.manualReview?.required) return true;
        const signal = signalByTz.get(r.t.tz);
        return signal && signal.pedagogical.some(f => f.family === 'bagrut' && (f.severity === 'risk' || f.severity === 'watch'));
      }) : [];
    const multi = Store.loaded.grades ? (sheet || GroupAnalyzer.sadinSheet(list, {}))
      .filter(r => coverage.get(r.t.gradeKey)?.hasSadin && GroupAnalyzer.riskSubjects(r).length >= 2) : [];
    const riskTzs = new Set(bagrutRisk.map(r => r.t.tz));
    const both = new Set(multi.map(r => r.t.tz).filter(tz => riskTzs.has(tz))).size;
    return { bagrutRisk, multi, both, tzSet: new Set([...riskTzs, ...multi.map(r => r.t.tz)]) };
  },

  attentionBreakdownText(att, multiLabel = '2+ שליליים/חסרים בשוטף') {
    return `${att.bagrutRisk.length} בסיכון בבגרות · ${att.multi.length} עם ${multiLabel}${att.both > 0 ? ` (${att.both} בשניהם)` : ''}`;
  },

  overviewReadinessModel(m) {
    if (!Store.loaded.grades) return { items: [], unreportedItems: [], message: 'טען ציונים שוטפים להצגת מוכנות לבגרויות השנה.' };
    const scheduled = new Map(), benchTrainees = m.bench.rows.map(r => r.t);
    [...m.bench.grades].forEach(grade => Config.withRulesForGrade(grade, () => {
      const rules = Config.rules();
      if (Store.loaded.groups) {
        // כשקובץ הקבוצות טעון: כל מקצוע בגרות פעיל שיש לו חניך משובץ בפועל באוכלוסיית הייחוס, גם אם שאלון ה-30% שלו בכספת י"ב.
        const groups = benchTrainees.filter(t => t.gradeKey === grade).flatMap(t => Store.groupsOf(t.tz)).filter(g => g.inFile && !g.reinforcement);
        GroupAnalyzer.coreSubjects().filter(s => s.enabled !== false).forEach(s => {
          if (groups.some(g => (GroupAnalyzer.coreOf(g.subject) || {}).id === s.id || Util.matchKeywords(g.subject, s.keywords))) scheduled.set(`core:${s.id}`, s.name);
        });
        rules.majors.filter(s => s.enabled !== false && groups.some(g => Util.matchKeywords(g.subject, s.keywords))).forEach(s => scheduled.set(`major:${s.id}`, s.name));
        return;
      }
      const due = c => c.enabled !== false && Util.normGrade(c.expectedGrade || (rules.questionnaires[String((c.codes || [])[0])] || {}).expectedGrade) === grade;
      rules.coreSubjects.filter(s => s.enabled !== false).forEach(s => {
        const comps = s.variableUnits ? Object.values(s.levels || {}).flat() : s.components || [];
        if (comps.some(due)) scheduled.set(`core:${s.id}`, s.name);
      });
      rules.majors.filter(s => s.enabled !== false && due(s)).forEach(s => scheduled.set(`major:${s.id}`, s.name));
    }));
    const models = [...scheduled].map(([sel, name]) => ({ ...this.subjectReadinessModel(sel, benchTrainees, true), name })).filter(r => r.total > 0);
    const active = r => r.graded >= 3 || (r.total > 0 && r.coveragePct >= 25);
    const items = models.filter(active)
      .sort((a, b) => (b.fail + b.borderline) - (a.fail + a.borderline) || b.offTrack - a.offTrack || b.offTrackPct - a.offTrackPct || natural(a.name, b.name));
    const unreportedItems = models.filter(r => !active(r)).sort((a, b) => natural(a.name, b.name));
    return { items, unreportedItems, message: models.length ? '' : 'אין שאלוני בגרות מתוכננים לשנה זו באוכלוסיית הייחוס.' };
  },

  defaultAnomaliesModel,

  overviewModel() {
    const list = this.overviewList();
    const rows = list.map(t => ({ t, ev: this.getEval(t.tz) }));
    const bench = this.bagrutBenchmark(rows);
    const benchEvals = bench.rows.map(r => r.ev);
    const stats = bench.pace ? BagrutAdvisor.summarizePace(benchEvals) : BagrutAdvisor.summarize(benchEvals);
    const sheet = Store.loaded.grades ? GroupAnalyzer.sadinSheet(list, {}) : [];
    const benchSheet = !Store.loaded.grades ? [] : bench.rows.length === rows.length ? sheet : GroupAnalyzer.sadinSheet(bench.rows.map(r => r.t), {});
    const anomaliesModel = defaultAnomaliesModel(this.placementAnomaliesModel(list));
    const missingStudents = new Set(anomaliesModel && Array.isArray(anomaliesModel.rows) ? anomaliesModel.rows.filter(r => r.category === 'missing').map(r => r.tz) : []).size;
    const noMajorStudents = new Set(anomaliesModel && Array.isArray(anomaliesModel.rows) ? anomaliesModel.rows.filter(r => r.category === 'missing_major').map(r => r.tz) : []).size;
    const dupStudents = new Set(anomaliesModel && Array.isArray(anomaliesModel.rows) ? anomaliesModel.rows.filter(r => r.category === 'duplicate').map(r => r.tz) : []).size;
    const uniqueStudents = new Set(anomaliesModel && Array.isArray(anomaliesModel.rows) ? anomaliesModel.rows.filter(r => r.category !== 'suspect').map(r => r.tz) : []).size;
    const signals = SignalEngine.computeAll(this.state.sim);
    const att = this.attentionModel(list, rows, sheet, signals.byTz);
    const { bagrutRisk, multi, tzSet } = att;
    const summary = this.sadinSummary(sheet);
    const graded = sheet.filter(r => r.overall != null);
    const coverage = prerequisites(list);
    return {
      list, rows, bench, stats, sheet, benchSheet, anomaliesModel, att, bagrutRisk, multi, graded,
      missingStudents, noMajorStudents, dupStudents, uniqueStudents,
      coverage, signals: list.map(t => signals.byTz.get(t.tz)),
      bagrutOn: Store.loaded.bagrut && stats.counted > 0 && [...bench.grades].every(g => coverage.get(g).hasBagrut),
      attention: tzSet,
      avg: summary.avg,
      clean: summary.cleanCount
    };
  },

  bagrutBenchmark(rows) {
    const explicit = this.state.filters.grade !== 'all';
    const byRank = rank => rows.filter(r => r.ev.rank === rank);
    const cohort = explicit ? rows : byRank(12).length ? byRank(12) : byRank(11).length ? byRank(11) : rows;
    const grades = Util.GRADE_KEYS.filter(g => cohort.some(r => r.t.gradeKey === g));
    return {
      rows: cohort,
      pace: cohort.length > 0 && cohort.every(r => r.ev.rank < 12),
      grades: new Set(grades),
      scope: grades.length === 1 ? String(Util.ord(grades[0])) : 'all',
      label: grades.length ? `שכבת ${grades.map(g => Util.gl(g)).join(', ')}` : 'שכבת י"ב'
    };
  },

  overviewBlockers(m, BAGRUT_CORE) {
    if (m.bench.pace && m.bagrutOn) {
      const bySubject = new Map();
      m.bench.rows.forEach(r => r.ev.paceInfo.subjects.forEach(name => {
        const e = bySubject.get(name) || { name, enrolled: 0, bad: 0 };
        e.enrolled++;
        if ([...r.ev.paceInfo.failedList, ...r.ev.paceInfo.missingDueList].some(item => item.subject === name)) e.bad++;
        bySubject.set(name, e);
      }));
      const items = [...bySubject.values()].filter(x => x.bad > 0).map(x => ({ ...x, pct: Math.round((x.bad / x.enrolled) * 100) }))
        .sort((a, b) => b.bad - a.bad || b.pct - a.pct).slice(0, 5);
      return { source: 'pace', items };
    }
    if (m.benchSheet.length) return { source: 'sadin', items: GroupAnalyzer.blockingSubjects(m.benchSheet, 5) };
    if (!m.bagrutOn) return { source: 'bagrut', items: [] };
    const failing = ['fail', 'lost', 'missing', 'noshow'];
    const items = BAGRUT_CORE.map(([id, name]) => {
      const cells = m.bench.rows.map(r => this.subjectDisplayCell(r.ev, id)).filter(c => c && c.state !== 'noenroll' && c.state !== 'exempt');
      const bad = cells.filter(c => failing.includes(c.state)).length;
      return { name, enrolled: cells.length, bad, pct: cells.length ? Math.round((bad / cells.length) * 100) : 0 };
    }).filter(x => x.bad > 0).sort((a, b) => b.bad - a.bad || b.pct - a.pct).slice(0, 5);
    return { source: 'bagrut', items };
  },

  overviewIssues(m) {
    const issues = new Map();
    const entry = (t, rank) => issues.get(t.tz) || { t, rank, parts: [] };
    m.anomaliesModel.byTrainee.forEach(a => {
      const t = Store.trainees.get(a.tz);
      const items = a.items.filter(item => item.kind !== 'sadin');
      const severe = items.some(item => item.kind !== 'nomajor');
      const text = items.map(item => `${GroupAnalyzer.ANOMALY_LABEL[item.kind] || item.kindLabel}: ${item.subject}`).join(' • ');
      if (t && items.length && m.coverage.get(t.gradeKey)?.hasGroups)
        issues.set(a.tz, { t, rank: severe ? 0 : 1, parts: [{ text, severe }] });
    });
    const multiTz = new Set(m.multi.map(r => r.t.tz));
    m.rows.forEach(({ t, ev }) => {
      const parts = [];
      if ((m.coverage.get(t.gradeKey)?.hasBagrut || ev.manual) && (ev.rank >= 12 || ev.manual)) {
        const real = ev.blockers.filter(b => !b.info && b.k !== 'exempt-review');
        if (ev.singleBlocker && real.length) parts.push({ text: `חסם יחיד לזכאות: ${real[0].text}`, severe: false });
      } else if (m.coverage.get(t.gradeKey)?.hasBagrut) {
        const pi = ev.paceInfo;
        const focus = pi.focus.filter(x => !x.text.startsWith('פטור ב'));
        focus.slice(0, 2).forEach(x => parts.push({ text: `חסם בגרות לשכבה: ${x.text}`, severe: x.hard }));
        if (focus.length > 2) parts.push({ text: `ועוד ${focus.length - 2} חסמי בגרות לשכבה`, severe: false });
      }
      if (ev.rank < 12 && !ev.manual && multiTz.has(t.tz)) parts.push({ text: 'ציונים שוטפים: 2+ מקצועות בסיכון', severe: false });
      if (!parts.length) return;
      const e = entry(t, parts.some(p => p.severe) ? 1 : 2);
      e.parts.push(...parts);
      issues.set(t.tz, e);
    });
    return [...issues.values()].sort((a, b) => a.rank - b.rank || b.parts.length - a.parts.length || natural(a.t.name, b.t.name));
  },

  overviewParityModel(m) {
    const weakness = SadinView.overviewWeaknessModel.call(this, m.list);
    const categories = ['missing', 'missing_major', 'duplicate', 'suspect'].map(category => {
      const rows = GroupsView.anomalyCategoryRows.call(this, m.anomaliesModel, category);
      const tzs = [...new Set(rows.map(r => r.tz))].sort();
      return { category, count: rows.length, studentsCount: tzs.length, rows, tzs };
    });
    const confirmedCategories = categories.filter(c => c.category !== 'suspect');
    const confirmedRows = confirmedCategories.flatMap(c => c.rows);
    const confirmedCount = confirmedCategories.reduce((sum, c) => sum + c.count, 0);
    const confirmedTzs = [...new Set(confirmedCategories.flatMap(c => c.tzs))].sort();
    const byCat = Object.fromEntries(confirmedCategories.map(c => [c.category, c]));
    const missingStudents = byCat.missing ? byCat.missing.studentsCount : 0;
    const noMajorStudents = byCat.missing_major ? byCat.missing_major.studentsCount : 0;
    const dupStudents = byCat.duplicate ? byCat.duplicate.studentsCount : 0;
    const uniqueStudents = confirmedTzs.length;
    const suspectTzs = (categories.find(c => c.category === 'suspect') || { tzs: [] }).tzs;
    const seniorRows = m.rows.filter(r => r.t.gradeKey === 'יב');
    const eligibility = BagrutView.eligibilitySummary.call(this, seniorRows);
    return {
      weakness, categories, confirmedCategories, confirmedRows, confirmedCount, confirmedTzs,
      missingStudents, noMajorStudents, dupStudents, uniqueStudents, suspectTzs, eligibility
    };
  },

  renderOverviewPanel() {
    if ($('panel-overview') && !$('weakness-styles')) {
      const link = document.createElement('link');
      link.id = 'weakness-styles'; link.rel = 'stylesheet'; link.href = 'css/style.css';
      document.head.appendChild(link);
    }
    if (!Store.hasData()) return this.noRoster([], 'overview-body');
    const m = this.overviewModel(), f = this.state.filters, am = m.anomaliesModel;
    const parity = this.overviewParityModel(m);
    const grades = f.grade === 'all' ? [...m.coverage.keys()] : [f.grade];
    const covered = (loaded, key) => loaded && grades.every(g => SignalEngine.prerequisitesFor(g)[key]);
    const groupsOn = covered(Store.loaded.groups, 'hasGroups');
    const grade12Rows = m.rows.filter(r => r.t.gradeKey === 'יב');
    const seniorScope = f.grade === 'יב' || (f.grade === 'all' && grade12Rows.length > 0);
    const bagrutTileReady = seniorScope && Store.loaded.bagrut && SignalEngine.prerequisitesFor('יב').hasBagrut;
    const sadinOn = Store.loaded.grades;
    const weakness = parity.weakness;
    const riskCaption = SadinView.riskRuleCaption(weakness.rules);
    const riskCaptionMarkup = riskCaption.replace(/^(\d+\+)/, '<bdi dir="ltr">$1</bdi>');

    // 1. דופק היום (Hero) — מותאם דינמית להיקף הסינון הנבחר בשפה עניינית
    const homeroomCount = new Set(m.list.map(t => t.classKey).filter(Boolean)).size;
    const pulseTitle = f.cls !== 'all'
      ? `${Config.classLabel(f.cls)} · ${m.list.length} חניכים`
      : homeroomCount === 1
        ? `${m.list.length} חניכים בכיתת אם אחת`
        : `${m.list.length} חניכים ב-${homeroomCount} כיתות אם`;
    const pulseDetail = sadinOn
      ? `${E(`${weakness.edgeStudents.length} חניכים עם סימני דאגה · `)}${riskCaptionMarkup}`
      : 'יש לטעון ציונים שוטפים להצגת דופק הכיתות בהיקף זה.';

    const vaultActiveInOverview = bagrutTileReady && typeof Vault30 !== 'undefined' && typeof Vault30.isActive === 'function' && Vault30.isActive();
    const bagrutLabel = vaultActiveInOverview
      ? 'סגירת שנה · שכבת י״ב <span class="vault30-ov-tag">כולל כספת 30%</span>'
      : 'סגירת שנה · שכבת י״ב';
    const bagrutSummary = parity.eligibility;
    const eligibleTzs = bagrutSummary.known.filter(r => bagrutSummary.eligible(r.ev)).map(r => r.t.tz).sort();
    const bagrutCardAttrs = `data-go="bagrut" data-chip="all" data-scope="12" data-sids="${E(JSON.stringify(eligibleTzs))}"`;
    const bagrutValue = `${bagrutSummary.eligibleCount} מתוך ${bagrutSummary.totalCount}`;
    const bagrutDetail = bagrutTileReady
      ? 'עומדים היום בתנאי סוף י״ב · ללא חנ״מ ומסלול 12 שנות לימוד'
      : seniorScope ? 'לא ניתן לקבוע — חסר קובץ בגרות לשכבת י״ב' : 'המדד זמין לשכבת י״ב בלבד';

    const catLabel = { missing: 'חוסר', missing_major: 'ללא מגמה', duplicate: 'כפילות' };
    const groupHotspots = groupsOn
      ? buildGroupHotspots(parity.confirmedRows, 3)
      : { total: 0, items: [] };
    const groupAnomalyList = groupHotspots.items.map(item =>
      `<li><button type="button" class="ov-domain-pill ov-pill-groups" data-act="ovGo" data-go="groups" data-view="anomalies" data-cat="${E(item.category)}" data-subject="${E(item.subject)}" data-sids="${E(JSON.stringify(item.tzs || []))}" title="${E(`${studentCountText(item.students)} • ${anomalyCountText(item.rowsCount)}`)}"><span class="ov-pill-main">${E(item.subject || catLabel[item.category])}<small class="ov-pill-sub">${catLabel[item.category]}</small></span><strong class="ov-pill-badge">${studentCountText(item.students)}</strong></button></li>`
    ).join('');

    const careHomerooms = sadinOn
      ? (weakness.homerooms || []).filter(c => c.concernCount > 0)
        .sort((a, b) => b.concernCount - a.concernCount || natural(Config.classLabel(a.key), Config.classLabel(b.key)))
      : [];
    const hotspotList = careHomerooms.slice(0, 3).map(c =>
      `<li><button type="button" class="ov-hotspot is-hot" data-act="ovGo" data-go="sadin" data-strip="all" data-class="${E(c.key)}" data-sids="${E(JSON.stringify((c.concernTzs || []).slice().sort()))}"><span class="ov-hotspot-name">${E(Config.classLabel(c.key))}</span><strong class="ov-hotspot-pill">${studentCountText(c.concernCount)}</strong></button></li>`
    ).join('');
    const disconnectedCount = sadinOn && Array.isArray(weakness.disconnectedStudents) ? weakness.disconnectedStudents.length : 0;
    const disconnectedRow = disconnectedCount > 0
      ? `<button type="button" class="ov-suspect-row" data-act="ovGo" data-go="sadin" data-strip="all"><span>ללא ציונים / אפסים בלבד: <strong>${studentCountText(disconnectedCount)}</strong></span><span aria-hidden="true">←</span></button>`
      : '';
    const weaknessDetail = sadinOn
      ? riskCaptionMarkup
      : 'לא ניתן לקבוע — חסר קובץ ציונים שוטפים לשכבה';
    const weakClassBadge = `${careHomerooms.length} ${careHomerooms.length === 1 ? 'כיתה' : 'כיתות'}`;
    const categoryLabels = { missing: 'היעדר ליבה', missing_major: 'ללא מגמה', duplicate: 'כפילות' };
    const categoryButtons = parity.confirmedCategories.map(({ category, count, studentsCount, tzs }) =>
      `<button type="button" class="ov-category ov-category-${category}" data-act="ovGo" data-go="groups" data-view="anomalies" data-cat="${category}" data-sids="${E(JSON.stringify(tzs))}" title="${E(`${studentCountText(studentsCount)} • ${anomalyCountText(count)}`)}">${categoryLabels[category]} <strong>${studentsCount}</strong></button>`
    ).join('');
    const suspectLabel = parity.suspectTzs.length === 1
      ? '<strong>חניך אחד</strong>'
      : `<strong>${parity.suspectTzs.length}</strong> חניכים`;
    const suspectRow = groupsOn && parity.suspectTzs.length > 0
      ? `<button type="button" class="ov-suspect-row" data-act="ovGo" data-go="groups" data-view="anomalies" data-cat="suspect" data-sids="${E(JSON.stringify(parity.suspectTzs))}"><span>לבדיקה: ${suspectLabel} (חשד לשיבוץ שגוי)</span><span aria-hidden="true">←</span></button>`
      : '';
    const card = (attrs, domain, label, title, value, detail, ready, body, action) => `<section class="card ov-task ${domain}">
      <button type="button" class="ov-card" data-act="ovGo" ${attrs}>
        <div class="ov-card-top">
          <span class="ov-label">${label}</span>
        </div>
        <strong class="ov-task-title">${title}</strong>
        ${ready ? `<span class="ov-value">${value}</span>` : ''}
        <span class="ov-sub">${detail}</span>
      </button>
      <div class="ov-task-body">${body}</div>
      <button type="button" class="btn ov-task-action" data-act="ovGo" ${attrs}><span>${action}</span><span class="ov-action-arrow" aria-hidden="true">←</span></button>
    </section>`;
    const quality = [];
    if (m.signals.some(s => s.ev && s.ev.manualReview.foreignCodes.some(code => code.reason === 'unlisted-code')))
      quality.push('שאלונים לא ממופים');
    if (Object.values(Store.unknown).some(ids => ids.length)) quality.push('חניכים מחוץ למצבת');
    if (window.ImportQuarantine && window.ImportQuarantine.list().length) quality.push('פריטים בהסגר קליטה');
    const scope = f.cls !== 'all' ? `כיתה ${Config.classLabel(f.cls)}` : f.grade !== 'all' ? `שכבת ${Util.gl(f.grade)}` : 'כלל בית הספר';
    setHtml('overview-body', `
      <div class="ov-dashboard">
        <header class="ov-dashboard-head">
          <div class="ov-head-start">
            <h2>היום</h2>
            ${quality.length ? `<button type="button" class="ov-dashboard-quality" data-act="openDataQuality" title="${E(quality.join(' · '))}" aria-label="${E(`איכות נתונים: ${quality.join(' · ')}`)}">${quality.length} לבדיקה</button>` : ''}
            <span class="ov-dashboard-scope">משימות לטיפול · ${E(scope)}</span>
          </div>
        </header>
        <section class="ov-opportunity" aria-label="דופק היום">
          <div class="ov-opportunity-top">
            <div class="ov-opportunity-copy">
              <div class="ov-opportunity-tags">
                <span class="ov-opportunity-label">דופק היום</span>
              </div>
              <h3>${E(pulseTitle)}</h3>
              <p class="ov-pulse-detail" data-sids="${E(JSON.stringify(weakness.edgeStudents.map(s => s.t.tz).sort()))}">${pulseDetail}</p>
            </div>
            <div class="ov-opportunity-actions">
              <button type="button" class="btn ov-opportunity-primary" data-act="ovGo" data-go="sadin" data-strip="all">לסימני דאגה ←</button>
              <button type="button" class="btn ov-opportunity-secondary" data-act="ovGo" data-go="groupDesk">לשולחן קבוצות</button>
            </div>
          </div>
        </section>
        <div class="ov-task-grid">
          ${card(`data-go="groups" data-view="anomalies" data-sids="${E(JSON.stringify(parity.confirmedTzs))}"`, 'ov-domain-groups', 'שיבוצים', 'שיבוצים לתיקון', studentCountText(parity.uniqueStudents),
            groupsOn ? (parity.confirmedCount === 1 ? 'חריגת שיבוץ פעילה אחת' : `${parity.confirmedCount} חריגות שיבוץ פעילות`) : 'לא ניתן לקבוע — חסר קובץ קבוצות לשכבה', groupsOn,
            `${groupsOn ? `<div class="ov-task-chips">${categoryButtons}</div>${suspectRow}` : ''}<div class="ov-pond-box"><div class="ov-pond-head"><h4>מוקדי שיבוץ בולטים</h4></div><ul class="ov-task-list">${groupAnomalyList || `<li class="ov-empty-pill">${groupsOn ? 'לא נמצאו חריגות שיבוץ בסינון הנוכחי' : 'אין נתוני קבוצות זמינים'}</li>`}</ul></div>`, 'לתיקון שיבוצים')}
          ${card(`data-go="sadin" data-strip="all" data-sids="${E(JSON.stringify(weakness.edgeStudents.map(s => s.t.tz).sort()))}"`, 'ov-domain-weakness', 'מבט אישי', 'סימני דאגה', `${weakness.edgeStudents.length} חניכים`,
            weaknessDetail, sadinOn,
            `${disconnectedRow}<div class="ov-pond-box"><div class="ov-pond-head"><h4>כיתות אם עם סימני דאגה</h4>${sadinOn && careHomerooms.length ? `<span class="ov-pond-count">${weakClassBadge}</span>` : ''}</div><ul class="ov-task-list">${hotspotList || `<li class="ov-empty-pill">${sadinOn ? 'אין חניכים העומדים בסף הנוכחי' : 'אין נתוני ציונים שוטפים זמינים'}</li>`}</ul></div>`, 'לסימני דאגה')}
          ${card(bagrutCardAttrs, 'ov-domain-bagrut', bagrutLabel, 'זכאות לבגרות', bagrutValue,
            bagrutDetail, bagrutTileReady,
            '', 'למעקב הזכאות')}
        </div>
      </div>`);
  },

  animateOverviewBars() {
    const fills = document.querySelectorAll('#overview-body .ov-fill[data-w]');
    fills.forEach(el => { el.style.transition = 'none'; el.style.width = '0%'; });
    void document.body.offsetWidth;
    fills.forEach(el => { el.style.transition = ''; el.style.width = `${el.dataset.w}%`; });
  },
  };
})();
