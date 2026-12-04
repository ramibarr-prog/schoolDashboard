(function () {
  'use strict';
  const labels = {
    overview: [['summary', 'תמונת מצב'], ['focus', 'מוקדים']],
    bagrut: [['student', 'החניך הנבחר'], ['subjects', 'מקצועות החניך']],
    profile: [['student', 'זכאות וחסמים'], ['subjects', 'ציונים ושיבוצים']],
    groups: [['summary', 'סיכום חריגים'], ['rows', 'חריגים מסוננים']],
    sadin: [['summary', 'סיכום התצוגה'], ['rows', 'פירוט התצוגה']],
    settings: [['summary', 'כללי המחזור'], ['rows', 'כיול שאלונים']]
  };
  const safe = value => AiPrivacy.maskFreeText(String(value == null ? '' : value));
  const code = t => AiPrivacy.engine().tzToCode.get(Util.normId(t.tz)) || '[חניך מוסתר]';
  const num = n => Number.isFinite(n) ? Math.round(n * 10) / 10 : 'לא ידוע';
  const line = values => values.map(safe).join(' · ');
  function bounded(lines) {
    const output = [];
    for (let i = 0; i < lines.length; i++) {
      if ((output.join('\n').length + lines[i].length + 35) > 2400) {
        output.push(`הרשימה קוצרה: ${lines.length - i} שורות הושמטו.`);
        break;
      }
      output.push(lines[i]);
    }
    return output.join('\n');
  }
  function studentLines(app, tz, subjects, sim) {
    const t = Store.trainees.get(tz);
    if (!t) return ['לא נבחר חניך.'];
    const signal = SignalEngine.computeForTrainee(t.tz, sim), ev = signal.ev;
    const lines = [line([code(t), `שכבה ${t.gradeKey}`, `מצב ${ev.tier}`, `נתונים: בגרות ${SignalEngine.prerequisitesFor(t.gradeKey).hasBagrut ? 'זמינים' : 'חסרים'}`])];
    if (subjects) {
      (ev.subjects || []).forEach(s => lines.push(line([s.name, `מצב ${s.status || 'לא ידוע'}`, `ציון ${num(s.adj)}`])));
    } else {
      lines.push(line([`חסמים: ${(ev.blockers || []).filter(b => !b.info).length}`, `בדיקה ידנית: ${ev.manualReview && ev.manualReview.required ? 'נדרשת' : 'לא נדרשת'}`]));
    }
    return lines;
  }
  function build(app, choice) {
    if (choice === 'none') return '';
    const tab = app.state.tab, st = app.state, lines = [];
    if (!labels[tab] || !labels[tab].some(item => item[0] === choice)) throw new Error('חבילת ההקשר אינה זמינה במסך זה');
    lines.push(line([`מסך ${tab}`, `שכבה ${st.filters.grade}`, `כיתה ${st.filters.cls}`]));
    lines.push(line([`נתונים: בגרות ${Store.loaded.bagrut ? 'טעונים' : 'חסרים'}`, `קבוצות ${Store.loaded.groups ? 'טעונות' : 'חסרות'}`, `שוטף ${Store.loaded.grades ? 'טעון' : 'חסר'}`]));
    if (tab === 'overview') {
      const m = app.overviewModel();
      if (choice === 'summary') {
        lines.push(line([`חניכים ${m.list.length}`, `בסיכון בגרות ${m.bagrutRisk.length}`, `שני מקצועות בסיכון ${m.multi.length}`, `חריגי שיבוץ ${m.anomaliesModel.total}`, `ממוצע ${num(m.avg)}`]));
      } else {
        const hotspots = GroupsView.topAnomalyHotspots(m.anomaliesModel, 5);
        hotspots.items.forEach(x => lines.push(line([x.category, x.subject, `${x.count} חניכים`])));
        if (hotspots.total > hotspots.items.length) lines.push(`רשימת מוקדי השיבוץ קוצרה: ${hotspots.total - hotspots.items.length} הושמטו.`);
        const recent = OverviewView.recentWeaknessSummary.call(app, m.list);
        recent.topSubjects.forEach(x => lines.push(line([x.subject, `${x.studentsCount} חניכים עם נכשלים לאחרונה`])));
        if (recent.subjects.length > recent.topSubjects.length) lines.push(`רשימת המקצועות קוצרה: ${recent.subjects.length - recent.topSubjects.length} הושמטו.`);
      }
    } else if (tab === 'profile' || tab === 'bagrut') {
      const bag = st.bagrut;
      const work = tab === 'bagrut' && bag.drill === 'all' && !bag.targets && !(bag.overviewEntry && st.filters.grade !== 'יב');
      const sim = tab === 'profile' ? st.sim : work
        ? { fullMode: true, useCurrent: false, ignoreInternals: !!bag.ignoreInternals, plus5: false, sim100: !!bag.sim100 }
        : { ...st.sim, ...bag.drillSim, ...(bag.drill !== 'all' && st.filters.grade === 'יב' ? { fullMode: true, useCurrent: false, ignoreInternals: !!bag.ignoreInternals, plus5: false } : {}) };
      lines.push(line([`סימולציה: ${sim.sim100 ? '100 ב-30%' : 'ללא 100 ב-30%'}`, `תעודה סופית: ${!!sim.fullMode}`, `התעלמות מפנימיים: ${!!sim.ignoreInternals}`, `צפי משוטף: ${!!sim.useCurrent}`, `תוספת: ${!!sim.plus5}`]));
      const tz = tab === 'profile' ? st.profileTz : work ? bag.workTz : bag.drawerTz;
      lines.push(...studentLines(app, tz, choice === 'subjects', sim));
      if (tab === 'profile' && choice === 'subjects' && Store.trainees.has(tz)) {
        const t = Store.trainees.get(tz), ev = app.getEval(tz);
        const current = app.profileCurrentModel(t, ev, Config.rulesForGrade(t.gradeKey));
        [...current.core.values(), ...current.majors.values(), ...current.extras].forEach(s =>
          lines.push(line([s.name, `שוטף ${s.state}`, `ממוצע ${num(s.value)}`])));
      }
    } else if (tab === 'groups') {
      const m = app.placementAnomaliesModel(app.filtered());
      const rows = m.rows.filter(r => r.category === st.anomalyCategoryFilter &&
        (st.anomalySubject === 'all' || r.subject === st.anomalySubject));
      if (choice === 'summary') {
        lines.push(line([`חריגים ${m.total}`, `חניכים ${m.studentsCount}`, `קטגוריה נבחרת ${st.anomalyCategoryFilter}`, `חריגים בסינון ${rows.length}`]));
        const hotspots = GroupsView.topAnomalyHotspots(m, 5);
        hotspots.items.forEach(x => lines.push(line([x.category, x.subject, `${x.count} חניכים`])));
        if (hotspots.total > hotspots.items.length) lines.push(`רשימת המוקדים קוצרה: ${hotspots.total - hotspots.items.length} הושמטו.`);
      } else rows.forEach(r => lines.push(line([code(r.t), r.category, r.subject, `${r.groups.length} קבוצות`])));
    } else if (tab === 'sadin') {
      const roster = app.filtered(), ss = st.sadin;
      if (ss.mode !== 'full') {
        const m = SadinView.weaknessLensesModel.call(app, roster, ss);
        lines.push(line([`משקפת ${ss.weakLens}`, `נתונים חלקיים ${m.globalUncertain}`]));
        if (ss.weakLens === 'students') {
          const rules = SadinView.weaknessActiveRules.call(app, ss);
          const shown = SadinView.weaknessStudents(m, ss, rules).shown;
          const items = choice === 'rows' && ss.weakStudentTz ? shown.filter(x => x.t.tz === ss.weakStudentTz) : shown;
          items.forEach(x => lines.push(line([code(x.t), `נכשלים ${x.fails}`, `החמצות ${x.missedCount}`, `ממוצע ${num(x.overallAvg)}`])));
        } else if (ss.weakLens === 'subjects') {
          const filtered = m.subjects.filter(x => ss.weakSubjectKind === 'all' || (ss.weakSubjectKind === 'core' ? x.isCore : !x.isCore));
          const items = choice === 'rows' && ss.weakSubjectKey ? filtered.filter(x => x.name === ss.weakSubjectKey) : filtered;
          items.forEach(x => lines.push(line([x.name, `חניכים ${x.studentCount}`, `נכשלים ${x.failCount}`, `החמצות ${x.missedCount}`])));
          if (choice === 'rows' && items.length && ss.weakGroupKey) {
            const group = items[0].groups.find(g => (g.groupId || `${g.teacher}|${g.groupLabel}`) === ss.weakGroupKey);
            if (group) lines.push(line([`קבוצה נבחרת: ${group.studentCount} חניכים`, `נכשלים ${group.failCount}`, `החמצות ${group.missedCount}`, `ממוצע ${num(group.avg)}`]));
          }
        } else {
          const items = choice === 'rows' && ss.weakClassKey ? m.classes.filter(x => x.key === ss.weakClassKey) : m.classes;
          items.forEach(x => lines.push(line([x.key, `חניכים ${x.total}`, `נכשלים ${x.studentsWithFail}`, `ממוצע ${num(x.avg)}`])));
        }
      } else {
        const rows = SadinView.filteredSheetModel(app, roster, ss).rows, summary = app.sadinSummary(rows);
        lines.push(line([`חניכים ${summary.totalCount}`, `ממוצע ${num(summary.avg)}`, `תקינים ${summary.cleanCount}`]));
        if (choice === 'rows') rows.forEach(r => lines.push(line([code(r.t), `ממוצע ${num(r.overall)}`, `נכשלים ${r.failing}`, `החמצות ${r.missed}`])));
      }
    } else if (tab === 'settings') {
      const rules = Config.editRules();
      if (choice === 'summary') {
        lines.push(line([`סף מעבר ${rules.passGrade}`, `גבולי ${rules.borderlineMin}`, `תוספת ${rules.borderlineBonus}`, `משקל מגן ${Config.magenWeight(null, rules)}`]));
      } else app.calibModel().forEach(r => lines.push(line([`שאלון ${r.code}`, r.group, r.kind, `משקל ${num(r.weight)}`, r.off ? 'מושבת' : 'פעיל'])));
    }
    return bounded(lines);
  }
  window.AiContext = { options: tab => labels[tab] || [], build };
})();
