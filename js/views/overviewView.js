(function () {
  'use strict';
  const E = Util.esc;
  const $ = id => document.getElementById(id);
  const setHtml = (id, html) => { const el = $(id); if (el) el.innerHTML = html; return el; };
  const prerequisites = list => new Map([...new Set(list.map(t => t.gradeKey))]
    .map(grade => [grade, SignalEngine.prerequisitesFor(grade)]));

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

  overviewModel() {
    const list = this.overviewList();
    const rows = list.map(t => ({ t, ev: this.getEval(t.tz) }));
    const bench = this.bagrutBenchmark(rows);
    const benchEvals = bench.rows.map(r => r.ev);
    const stats = bench.pace ? BagrutAdvisor.summarizePace(benchEvals) : BagrutAdvisor.summarize(benchEvals);
    const sheet = Store.loaded.grades ? GroupAnalyzer.sadinSheet(list, {}) : [];
    const benchSheet = !Store.loaded.grades ? [] : bench.rows.length === rows.length ? sheet : GroupAnalyzer.sadinSheet(bench.rows.map(r => r.t), {});
    const anomaliesModel = this.placementAnomaliesModel(list);
    const signals = SignalEngine.computeAll(this.state.sim);
    const att = this.attentionModel(list, rows, sheet, signals.byTz);
    const { bagrutRisk, multi, tzSet } = att;
    const summary = this.sadinSummary(sheet);
    const graded = sheet.filter(r => r.overall != null);
    const coverage = prerequisites(list);
    return {
      list, rows, bench, stats, sheet, benchSheet, anomaliesModel, att, bagrutRisk, multi, graded,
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

  recentWeaknessSummary(list) {
    const isExcluded = name => {
      const text = Util.norm(name);
      return text === 'חינוך' || /^(?:מגדר|חנג|חינוך גופני)(?:$|[\s(/-])/.test(text);
    };
    const parseIsoMs = d => {
      if (!d) return null;
      const m = String(d).match(/^(\d{4})-(\d{2})-(\d{2})/);
      return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
    };
    let maxDateMs = null;
    Store.traineeList().forEach(t => {
      Store.activeCurrentOf(t.tz).forEach(entry => {
        (entry.events || []).forEach(ev => {
          const ms = parseIsoMs(ev.date);
          if (ms != null && (maxDateMs == null || ms > maxDateMs)) maxDateMs = ms;
        });
      });
    });
    const cutoffMs = maxDateMs != null ? maxDateMs - 60 * 86400000 : null;
    const studentTzs = [];
    const subjectMap = new Map();
    (list || []).forEach(t => {
      const rules = Config.rulesForGrade(t.gradeKey);
      const failingEvents = [];
      Store.activeCurrentOf(t.tz).forEach(entry => {
        const subj = GroupAnalyzer.sadinSubject(entry.subject);
        if (!subj || isExcluded(subj) || isExcluded(entry.subject)) return;
        const social = Util.norm(subj) === Util.norm('מעורבות חברתית');
        (entry.events || []).forEach(ev => {
          if (ev.score == null || !Number.isFinite(Number(ev.score))) return;
          if (cutoffMs != null) {
            const ms = parseIsoMs(ev.date);
            if (ms == null || ms < cutoffMs || ms > maxDateMs) return;
          }
          if (!SignalEngine.isPassingScore(ev.score, { social }, rules)) {
            failingEvents.push(subj);
          }
        });
      });
      if (failingEvents.length >= 2) {
        studentTzs.push(t.tz);
        failingEvents.forEach(subj => {
          let b = subjectMap.get(subj);
          if (!b) { b = { subject: subj, students: new Set(), failsCount: 0 }; subjectMap.set(subj, b); }
          b.students.add(t.tz);
          b.failsCount++;
        });
      }
    });
    const subjects = [...subjectMap.values()]
      .map(b => ({ subject: b.subject, studentsCount: b.students.size, failsCount: b.failsCount }))
      .sort((a, b) => b.studentsCount - a.studentsCount || b.failsCount - a.failsCount || natural(a.subject, b.subject));
    return {
      studentsCount: studentTzs.length,
      studentTzs,
      subjects,
      topSubjects: subjects.slice(0, 3),
      windowDays: 60,
      maxDateMs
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
    const grades = f.grade === 'all' ? [...m.coverage.keys()] : [f.grade];
    const covered = (loaded, key) => loaded && grades.every(g => SignalEngine.prerequisitesFor(g)[key]);
    const groupsOn = covered(Store.loaded.groups, 'hasGroups');
    const bagrutOn = covered(Store.loaded.bagrut, 'hasBagrut');
    const grade12Rows = m.rows.filter(r => r.t.gradeKey === 'יב');
    const bagrutFallback12 = !bagrutOn && f.grade === 'all' && f.cls === 'all' &&
      Store.loaded.bagrut && SignalEngine.prerequisitesFor('יב').hasBagrut && grade12Rows.length > 0;
    const bagrutTileReady = bagrutOn || bagrutFallback12;
    const bagrutTileRows = bagrutFallback12 ? grade12Rows : m.rows;
    const sadinOn = Store.loaded.grades;
    const recentWeak = sadinOn ? OverviewView.recentWeaknessSummary.call(this, m.list) : null;

    // 1. דופק היום (Hero) — מותאם דינמית להיקף הסינון הנבחר בשפה עניינית
    const homeroomCount = new Set(m.list.map(t => t.classKey).filter(Boolean)).size;
    const pulseTitle = f.cls !== 'all'
      ? `${Config.classLabel(f.cls)} · ${m.list.length} חניכים`
      : homeroomCount === 1
        ? `${m.list.length} חניכים בכיתת אם אחת`
        : `${m.list.length} חניכים ב-${homeroomCount} כיתות אם`;
    const topWeakSubj = recentWeak && recentWeak.topSubjects[0];
    const pulseDetail = recentWeak && recentWeak.studentsCount > 0
      ? `בחודשיים האחרונים: ${recentWeak.studentsCount} ${recentWeak.studentsCount === 1 ? 'חניך' : 'חניכים'} עם 2+ נכשלים${topWeakSubj ? ` · מקצוע בולט: ${topWeakSubj.subject} (${topWeakSubj.studentsCount} ${topWeakSubj.studentsCount === 1 ? 'חניך' : 'חניכים'})` : ''}`
      : sadinOn
        ? 'בחודשיים האחרונים לא אותרו חניכים עם 2+ נכשלים בהיקף זה.'
        : 'יש לטעון ציונים שוטפים להצגת דופק הכיתות בהיקף זה.';

    // 2. אריח זכאות לבגרות (סגירת שנה) — עקבי ב-100% עם מסך זכאות לבגרות + שאלוני ליבה חיצוניים בלבד שטרם הוגשו
    const bagrutCardAttrs = `data-go="bagrut" data-chip="notok" data-scope="${bagrutFallback12 ? '12' : 'all'}"`;
    const bagrutLabel = bagrutFallback12 ? 'סגירת שנה · שכבת י״ב' : 'סגירת שנה';
    const bagrutSummary = bagrutTileReady && window.BagrutView && BagrutView.eligibilitySummary
      ? BagrutView.eligibilitySummary.call(this, bagrutTileRows)
      : { known: [], eligibleCount: 0, totalCount: 0 };
    const bagrutValue = `${bagrutSummary.eligibleCount} מתוך ${bagrutSummary.totalCount}`;
    const bagrutDetail = bagrutTileReady
      ? `${bagrutFallback12 ? 'שכבת י״ב · ' : ''}סומנו כזכאים`
      : 'לא ניתן לקבוע — חסר קובץ בגרות לשכבה';

    const questMap = new Map();
    if (bagrutTileReady) {
      bagrutSummary.known.forEach(({ ev }) => {
        (ev.subjects || []).forEach(s => {
          if (s.exempt || s.enrolled === false) return;
          (s.comps || []).forEach(c => {
            const code = (c.codes || [])[0];
            if (!code || code === 'פנימי') return;
            const is30OrInternal = !!(c.internal || c.is30 || c.weight === 30 || /30%|פנימי|הערכה חלופית/.test(c.label || ''));
            if (is30OrInternal) return;
            const key = `${s.id}::${code}`;
            let entry = questMap.get(key);
            if (!entry) {
              const label = s.variableUnits ? `${s.name} (${code})` : `${s.name} · חיצוני (${code})`;
              entry = { key, label, total: 0, submitted: 0 };
              questMap.set(key, entry);
            }
            entry.total++;
            if (c.state === 'num' || c.state === 'pass') entry.submitted++;
          });
        });
      });
    }
    const pendingQuests = [...questMap.values()]
      .map(q => ({ ...q, pct: q.total ? Math.round((q.submitted / q.total) * 100) : 100, missing: q.total - q.submitted }))
      .filter(q => q.total > 0 && q.missing > 0)
      .sort((a, b) => a.pct - b.pct || b.missing - a.missing || natural(a.label, b.label));
    const bagrutQuestList = pendingQuests.slice(0, 3).map(q =>
      `<li class="ov-quest-pill"><span class="ov-quest-name" title="${E(q.label)}">${E(q.label)}</span><strong class="ov-quest-pct">${q.pct}% ניגשו</strong></li>`
    ).join('');
    const bagrutPondEmpty = !bagrutTileReady ? 'אין נתוני בגרות זמינים' : 'כל השאלונים החיצוניים בליבה הוגשו';

    const anomalyBySubject = new Map();
    if (groupsOn) {
      am.rows.forEach(r => {
        const key = r.subject || GroupAnalyzer.ANOMALY_LABEL[r.kind] || 'חריגת שיבוץ';
        const e = anomalyBySubject.get(key) || { subject: key, tzs: new Set(), cats: { missing: 0, missing_major: 0, duplicate: 0, suspect: 0 } };
        e.tzs.add(r.tz);
        if (e.cats[r.category] != null) e.cats[r.category]++;
        anomalyBySubject.set(key, e);
      });
    }
    const catLabel = { missing: 'חוסר', missing_major: 'מגמה', duplicate: 'כפילות', suspect: 'חשודים' };
    const topGroupAnomalies = [...anomalyBySubject.values()]
      .map(e => {
        const topCat = Object.entries(e.cats).sort((a, b) => b[1] - a[1])[0][0];
        return { subject: e.subject, count: e.tzs.size, topCat };
      })
      .sort((a, b) => b.count - a.count || natural(a.subject, b.subject))
      .slice(0, 3);
    const groupAnomalyBadge = `${anomalyBySubject.size} ${anomalyBySubject.size === 1 ? 'מוקד' : 'מוקדים'}`;
    const groupAnomalyList = topGroupAnomalies.map(item =>
      `<li><button type="button" class="ov-domain-pill ov-pill-groups" data-act="ovGo" data-go="groups" data-view="anomalies" data-cat="${E(item.topCat)}" data-subject="${E(item.subject)}"><span class="ov-pill-main">${E(item.subject)}<small class="ov-pill-sub">${catLabel[item.topCat]}</small></span><strong class="ov-pill-badge">${item.count} ${item.count === 1 ? 'חניך' : 'חניכים'}</strong></button></li>`
    ).join('');

    const hotspotList = (recentWeak ? recentWeak.topSubjects : []).map(s =>
      `<li><button type="button" class="ov-hotspot is-hot" data-act="ovHotspot" data-subject="${E(s.subject)}"><span class="ov-hotspot-name">${E(s.subject)}</span><strong class="ov-hotspot-pill">${s.studentsCount} ${s.studentsCount === 1 ? 'חניך' : 'חניכים'}</strong></button></li>`
    ).join('');
    const weaknessDetail = sadinOn
      ? 'עם 2+ נכשלים בחודשיים האחרונים'
      : 'לא ניתן לקבוע — חסר קובץ ציונים שוטפים לשכבה';
    const weakSubjCount = recentWeak ? recentWeak.subjects.length : 0;
    const weakSubjBadge = `${weakSubjCount} ${weakSubjCount === 1 ? 'מקצוע' : 'מקצועות'}`;
    const bagrutQuestBadge = `${pendingQuests.length} ${pendingQuests.length === 1 ? 'שאלון' : 'שאלונים'}`;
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
    if (m.signals.some(s => s.dataQuality.some(flag => flag.id === 'data.manual_review'))) quality.push('שאלונים זרים או פטורים');
    if (m.signals.some(s => s.dataQuality.some(flag => flag.id === 'data.sadin_not_enrolled'))) quality.push('ציונים ללא שיבוץ');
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
              <p>${E(pulseDetail)}</p>
            </div>
            <div class="ov-opportunity-actions">
              <button type="button" class="btn ov-opportunity-primary" data-act="ovGo" data-go="sadin" data-strip="all">למוקדי חולשה ←</button>
              <button type="button" class="btn ov-opportunity-secondary" data-act="ovGo" data-go="groupDesk">לשולחן קבוצות</button>
            </div>
          </div>
        </section>
        <div class="ov-task-grid">
          ${card('data-go="groups" data-view="anomalies"', 'ov-domain-groups', 'שיבוצים', 'שיבוצים לתיקון', `${am.studentsCount} חניכים`,
            groupsOn ? `<span class="ov-task-chips"><span>חוסר ${am.byCategory.missing}</span><span>כפילות ${am.byCategory.duplicate}</span><span>חשודים ${am.byCategory.suspect}</span></span>` : 'לא ניתן לקבוע — חסר קובץ קבוצות לשכבה', groupsOn,
            `<div class="ov-pond-box"><div class="ov-pond-head"><h4>מוקדי שיבוץ בולטים</h4><span class="ov-pond-count">${groupAnomalyBadge}</span></div><ul class="ov-task-list">${groupAnomalyList || `<li class="ov-empty-pill">${groupsOn ? 'לא נמצאו חריגות שיבוץ בסינון הנוכחי' : 'אין נתוני קבוצות זמינים'}</li>`}</ul></div>`, 'לתיקון שיבוצים')}
          ${card('data-go="sadin" data-strip="all"', 'ov-domain-weakness', 'מבט שכבתי', 'מוקדי חולשה', `${recentWeak ? recentWeak.studentsCount : 0} חניכים`,
            weaknessDetail, sadinOn,
            `<div class="ov-pond-box"><div class="ov-pond-head"><h4>מקצועות בולטים</h4><span class="ov-pond-count">${weakSubjBadge}</span></div><ul class="ov-task-list">${hotspotList || `<li class="ov-empty-pill">${sadinOn ? 'לא אותרו חניכים עם 2+ נכשלים בחודשיים האחרונים' : 'אין נתוני ציונים שוטפים זמינים'}</li>`}</ul></div>`, 'למבט השכבתי')}
          ${card(bagrutCardAttrs, 'ov-domain-bagrut', bagrutLabel, 'זכאות לבגרות', bagrutValue,
            bagrutDetail, bagrutTileReady,
            `<div class="ov-pond-box"><div class="ov-pond-head"><h4>שאלונים שטרם הוגשו</h4><span class="ov-pond-count">${bagrutQuestBadge}</span></div><ul class="ov-task-list">${bagrutQuestList || `<li class="ov-empty-pill">${bagrutPondEmpty}</li>`}</ul></div>`, 'למעקב הזכאות')}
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
