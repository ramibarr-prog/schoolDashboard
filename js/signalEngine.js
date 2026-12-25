(function () {
  'use strict';

  const styles = {
    ok: 'tier-1', watch: 'tier-3', risk: 'tier-4',
    unknown: 'bg-slate-100 text-slate-600', info: 'bg-sky-100 text-sky-800'
  };
  const definitions = [
    ['bagrut.eligible', 'ok', 'זכאות / צבירה תקינה', ['bagrut']],
    ['bagrut.watch', 'watch', 'נדרש מעקב בבגרויות', ['bagrut']],
    ['bagrut.risk', 'risk', 'סיכון בבגרויות', ['bagrut']],
    ['bagrut.twelve', 'info', 'מסלול 12 שנות לימוד', []],
    ['bagrut.unknown', 'unknown', 'לא ניתן לקבוע מצב בגרויות', ['bagrut']],
    ['bagrut.noshow', 'risk', 'לא ניגש לבחינה', ['bagrut']],
    ['bagrut.missing_enroll', 'risk', 'חסר שיבוץ לבגרות', ['bagrut', 'groups']],
    ['placement.missing_core', 'risk', 'היעדר מקצוע ליבה', ['groups']],
    ['placement.duplicate', 'watch', 'כפילות קבוצות', ['groups']],
    ['placement.wrong_grade', 'watch', 'חריג שכבה בקבוצה', ['groups']],
    ['placement.no_major', 'watch', 'ללא שיבוץ מגמה', ['groups']],
    ['placement.unknown', 'unknown', 'לא ניתן לקבוע — חסר קובץ קבוצות לשכבה', ['groups']],
    ['sadin.fail', 'risk', 'נכשל בציון שוטף', ['sadin']],
    ['sadin.borderline', 'watch', 'ציון שוטף גבולי', ['sadin']],
    ['sadin.missed_event', 'watch', 'אירוע הערכה שהוחמץ', ['sadin']],
    ['sadin.unknown', 'unknown', 'לא ניתן לקבוע — חסר סדין לשכבה', ['sadin']],
    ['data.manual_review', 'info', 'נדרשת בדיקת נתונים', ['bagrut']],
    ['data.sadin_not_enrolled', 'info', 'ציון בסדין ללא שיבוץ לקבוצה', ['groups', 'sadin']],
    ['data.not_in_roster', 'info', 'חניך אינו במצבת', []]
  ];
  const CATALOG = Object.freeze(Object.fromEntries(definitions.map(([id, severity, label, requires]) => [
    id, Object.freeze({ id, family: id.split('.')[0], severity, label, badgeClass: styles[severity], requires: Object.freeze(requires) })
  ])));

  let cachedKey = null, sequence = 0;
  const cachedResults = new Map();
  const flag = (id, detail = '') => {
    const { family, severity, label } = CATALOG[id];
    return { id, family, severity, label, detail };
  };
  const groupByTz = rows => {
    const result = new Map();
    rows.forEach(row => {
      if (!result.has(row.tz)) result.set(row.tz, []);
      result.get(row.tz).push(row);
    });
    return result;
  };
  const prereqsFrom = (gradeKey, sets) => ({
    hasBagrut: sets.bagrut.has(gradeKey),
    hasGroups: sets.groups.has(gradeKey),
    hasSadin: sets.sadin.has(gradeKey)
  });
  function prerequisitesFor(gradeKey) {
    return prereqsFrom(Util.normGrade(gradeKey), Store.prerequisiteSets);
  }
  function isPassingScore(score, opts = {}, rules = Config.rules()) {
    if (score == null || (typeof score === 'string' && !score.trim())) return false;
    const n = Number(score), pass = Number(rules.passGrade);
    if (!Number.isFinite(n) || !Number.isFinite(pass)) return false;
    return (opts.social === true && n >= 2 && n <= 4) || n >= pass;
  }
  function isConfirmedMissed(event, hasGroups, tz) {
    if (!hasGroups) return false;
    const group = Store.groups.get(event.groupId);
    return !!group && group.inFile && !!tz && group.members.has(tz);
  }
  function subjectState(subject, gradeKey, hasGroups) {
    const rules = Config.rulesForGrade(gradeKey);
    const scored = subject.events.filter(e => e.score != null);
    const counted = scored.some(e => e.weight > 0) ? scored.filter(e => e.weight > 0) : scored;
    const onlyMissedZeros = subject.avg === 0 && counted.length > 0 &&
      counted.every(e => e.score === 0 && subject.missed.has(e.key));
    const social = Util.norm(subject.name) === Util.norm('מעורבות חברתית');
    const fail = subject.avg != null && Number(subject.avg) !== 0 && !onlyMissedZeros && !isPassingScore(subject.avg, { social }, rules);
    const borderline = fail && Number.isFinite(Number(rules.borderlineMin)) &&
      Number.isFinite(Number(rules.passGrade)) && subject.avg >= Number(rules.borderlineMin) && subject.avg < Number(rules.passGrade);
    const missed = [...subject.missed.values()].filter(m => isConfirmedMissed(m, hasGroups, subject.tz)).length;
    return { fail, borderline, missed };
  }
  const useCurrent = opts => !!(opts.useCurrent !== undefined ? opts.useCurrent : opts.useCurrentGradesAsForecast);

  function bagrutStatus(ev, gradeKey) {
    if (!ev || gradeKey !== 'יב') return 'unknown';
    let tier = ev.tier;
    if (!ev.manual && ev.manualReview && ev.manualReview.required && ev.autoTier < tier) tier = ev.autoTier;
    if (!ev.manual && ev.manualReview && ev.manualReview.required &&
        ev.blockers.every(b => b.info || b.k === 'exempt-review')) tier = 1;
    return tier === 5 ? 'twelve' : tier === 4 ? 'risk' : tier === 3 ? 'watch' : tier === 1 || tier === 2 ? 'ok' : 'unknown';
  }
  function buildContext(roster) {
    const sets = Store.prerequisiteSets;
    const anomalies = Store.loaded.groups ? GroupAnalyzer.placementAnomalies(roster).rows : [];
    const sadin = Store.loaded.grades ? GroupAnalyzer.sadinSheet(roster) : [];
    return { sets, anomalies: groupByTz(anomalies), sadin: new Map(sadin.map(row => [row.t.tz, row])) };
  }
  function compute(tz, opts, context) {
    const t = Store.trainees.get(tz);
    if (!t) return {
      tz, gradeKey: '', classKey: '', overall: 'unknown', pedagogical: [flag('bagrut.unknown')],
      dataQuality: [flag('data.not_in_roster')], prereqs: { hasBagrut: false, hasGroups: false, hasSadin: false }, ev: null
    };
    const prereqs = prereqsFrom(t.gradeKey, context.sets);
    const pedagogical = [], dataQuality = [];
    const isGrade12 = t.gradeKey === 'יב';
    let ev = null;
    let status = null;
    let bagrutUnknown = false;
    if (isGrade12) {
      const g12Opts = { ...opts, fullMode: true };
      ev = BagrutEngine.evaluate(tz, g12Opts);
      if (!ev) throw new Error('BagrutEngine did not evaluate a roster student: ' + tz);
      bagrutUnknown = !ev.manual && !prereqs.hasBagrut && (!useCurrent(g12Opts) || !prereqs.hasSadin);
      status = bagrutUnknown ? 'unknown' : bagrutStatus(ev, t.gradeKey);
      const statusDetail = bagrutUnknown ? 'לא נטענו נתוני בגרות לשכבה' : (ev.tierText || '');
      pedagogical.push(flag('bagrut.' + ({ ok: 'eligible', watch: 'watch', risk: 'risk', unknown: 'unknown', twelve: 'twelve' })[status], statusDetail));
      if (!ev.manual && !bagrutUnknown) {
        if (prereqs.hasBagrut) ev.blockers.filter(b => b.k === 'noshow').forEach(b => pedagogical.push(flag('bagrut.noshow', b.text)));
        if (prereqs.hasGroups) ev.blockers.filter(b => b.k === 'enroll').forEach(b => pedagogical.push(flag('bagrut.missing_enroll', b.text)));
      }
      if (ev.manualReview && (ev.manualReview.required || ev.manualReview.foreignCodes.length)) {
        const details = [...ev.manualReview.reasons, ...ev.manualReview.foreignCodes.map(c => `שאלון ${c.code}`)];
        dataQuality.push(flag('data.manual_review', details.join(' · ')));
      }
    } else if (Store.loaded.bagrut && typeof BagrutFacts !== 'undefined') {
      /* לשכבות י'–י"א: אין הפעלה של מנוע הזכאות ואין אותות זכאות; נאסף רק דגל איכות נתונים לשאלונים זרים */
      const foreign = Config.withRulesForGrade(t.gradeKey, () => {
        const ctx = BagrutFacts.buildCtx(t, { fullMode: true, useCurrent: false, ignoreInternals: false });
        return BagrutFacts.detectForeignCodes(tz, ctx).filter(f => !f.informational);
      });
      if (foreign.length) {
        dataQuality.push(flag('data.manual_review', foreign.map(c => `שאלון ${c.code}`).join(' · ')));
      }
    }
    if (!prereqs.hasGroups) pedagogical.push(flag('placement.unknown'));
    else (context.anomalies.get(tz) || []).forEach(row => {
      const id = { none: 'placement.missing_core', dup: 'placement.duplicate', grade: 'placement.wrong_grade', nomajor: 'placement.no_major' }[row.kind];
      if (id) pedagogical.push(flag(id, row.subject));
    });
    if (!prereqs.hasSadin) pedagogical.push(flag('sadin.unknown'));
    else {
      const sheet = context.sadin.get(tz);
      if (sheet) {
        let missed = 0;
        sheet.subjects.forEach(subject => {
          const state = subjectState(subject, t.gradeKey, prereqs.hasGroups);
          if (state.fail) {
            const detail = `${subject.name}: ${Util.fmt(subject.avg, 1)}`;
            pedagogical.push(flag('sadin.fail', detail));
            if (state.borderline) pedagogical.push(flag('sadin.borderline', detail));
          }
          missed += state.missed;
        });
        if (missed) pedagogical.push(flag('sadin.missed_event', String(missed)));
      }
      if (prereqs.hasGroups) {
        Store.currentOf(tz).forEach(entry => {
          if (entry.enrollmentStatus === 'unassigned')
            dataQuality.push(flag('data.sadin_not_enrolled', `${entry.subject || ''} [${entry.groupId}]`));
        });
      }
    }
    const overall = status === 'twelve' ? 'twelve' : bagrutUnknown ? 'unknown' :
      pedagogical.some(f => f.severity === 'risk') ? 'risk' :
        pedagogical.some(f => f.severity === 'watch') ? 'watch' :
          pedagogical.some(f => f.severity === 'unknown') ? 'unknown' : 'ok';
    return { tz, gradeKey: t.gradeKey, classKey: t.classKey, overall, pedagogical, dataQuality, prereqs, ev };
  }
  function computeForTrainee(tz, opts = {}) {
    const t = Store.trainees.get(tz);
    return compute(tz, opts, buildContext(t ? [t] : []));
  }
  function computeAll(opts = {}) {
    const key = `${Store.version}|${Config.rev}|${BagrutEngine.decoratorVersion}`;
    if (cachedKey !== key) { cachedKey = key; cachedResults.clear(); }
    const optionsKey = JSON.stringify(opts), rules = Config.rules();
    const cached = cachedResults.get(optionsKey);
    if (cached && cached.rules === rules) {
      cachedResults.delete(optionsKey); cachedResults.set(optionsKey, cached);
      return cached.result;
    }
    const roster = Store.traineeList();
    const context = buildContext(roster), list = roster.map(t => compute(t.tz, opts, context));
    const counts = { total: list.length, ok: 0, watch: 0, risk: 0, unknown: 0, twelve: 0, dataQuality: 0 };
    list.forEach(result => {
      counts[result.overall]++;
      if (result.dataQuality.length) counts.dataQuality++;
    });
    const result = { version: ++sequence, byTz: new Map(list.map(result => [result.tz, result])), list, counts };
    cachedResults.delete(optionsKey);
    if (cachedResults.size >= 4) cachedResults.delete(cachedResults.keys().next().value);
    cachedResults.set(optionsKey, { rules, result });
    return result;
  }
  const excludedCareSubject = s => [s.name, ...(s.entries || []).map(e => e.displaySubject || e.subject)]
    .some(name => {
      const text = Util.norm(name);
      return text === 'חינוך' || /^(?:מגדר|חנג|חינוך גופני)(?:$|[\s(/-])/.test(text);
    });

  function computeCareSignals(roster, rawRules = {}) {
    rawRules = rawRules || {};
    const list = Array.isArray(roster) ? roster : [];
    const gradeThreshold = [50, 55, 60, 65, 70].includes(rawRules.gradeThreshold) ? rawRules.gradeThreshold : 55;
    const minFailingSubjects = Number.isInteger(rawRules.minFailingSubjects) && rawRules.minFailingSubjects >= 0
      ? rawRules.minFailingSubjects
      : Number.isInteger(rawRules.minFails) && rawRules.minFails >= 0 ? rawRules.minFails : 1;
    const inclusive = rawRules.inclusive === true;
    const rules = { gradeThreshold, minFailingSubjects, inclusive };
    const natural = (a, b) => String(a || '').localeCompare(String(b || ''), 'he', { numeric: true });
    const meanNum = values => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
    const prereqs = new Map([...new Set(list.map(t => t.gradeKey))].map(g => [g, prerequisitesFor(g)]));
    const sheetRows = Store.loaded.grades ? GroupAnalyzer.sadinSheet(list, {}) : [];
    const rowByTz = new Map(sheetRows.map(r => [r.t.tz, r]));
    const edgeStudents = [];
    const disconnectedStudents = [];
    const classMap = new Map();
    let globalUncertain = false;

    list.forEach(t => {
      if (!classMap.has(t.classKey)) {
        classMap.set(t.classKey, {
          key: t.classKey, grade: t.gradeKey, total: 0,
          concernCount: 0, disconnectedCount: 0,
          concernTzs: [], disconnectedTzs: []
        });
      }
      classMap.get(t.classKey).total++;
    });

    list.forEach(t => {
      const row = rowByTz.get(t.tz) || { t, subjects: new Map() };
      Config.withRulesForGrade(t.gradeKey, () => {
        const p = prereqs.get(t.gradeKey) || { hasGroups: false, hasSadin: false };
        const hasGroups = p.hasGroups;
        const cls = classMap.get(t.classKey);
        const numericScores = [];
        const studentScores = [];
        const failedSubjects = [];
        const concernSubjects = [];
        const missedSubjects = [];
        const failTeacherSet = new Set();
        let missedForStudent = 0;

        row.subjects.forEach(s => {
          if (excludedCareSubject(s)) return;
          const events = s.events || [];
          events.forEach(ev => {
            if (ev && ev.score != null && Number.isFinite(Number(ev.score))) {
              numericScores.push(Number(ev.score));
            }
          });
          if (!events.length && s.avg != null && Number.isFinite(Number(s.avg))) {
            numericScores.push(Number(s.avg));
          }
          const state = subjectState(s, t.gradeKey, hasGroups);
          const missed = state.missed;
          const unverifiedMissed = s.missed.size > missed;
          if (unverifiedMissed) globalUncertain = true;
          missedForStudent += missed;
          if (missed > 0) missedSubjects.push({ name: s.name, count: missed });

          const scored = events.filter(e => e.score != null);
          const counted = scored.some(e => e.weight > 0) ? scored.filter(e => e.weight > 0) : scored;
          const onlyMissedZeros = s.avg === 0 && counted.length > 0 &&
            counted.every(e => e.score === 0 && s.missed.has(e.key));
          const hasValidAvg = s.avg != null && Number.isFinite(Number(s.avg)) && Number(s.avg) > 0 && !onlyMissedZeros;
          if (!hasValidAvg) return;

          studentScores.push(s.avg);
          const social = Util.norm(s.name) === Util.norm('מעורבות חברתית');
          const validSocialScore = !social || !(s.avg >= 2 && s.avg <= 4);
          const actualFail = validSocialScore && s.avg < 55;
          const concern = validSocialScore && (inclusive ? s.avg <= gradeThreshold : s.avg < gradeThreshold);
          const subjTeachers = new Set();
          const subjectInfo = {
            name: s.name,
            avg: s.avg,
            actualFail,
            teachers: [],
            teachersCount: 0
          };
          if (actualFail) {
            (s.entries || []).forEach(e => {
              const gObj = e.groupId ? Store.groups.get(String(e.groupId)) : null;
              const tch = (gObj && gObj.teacher) || e.teacher || '';
              if (tch && tch !== 'ללא מורה') subjTeachers.add(tch);
            });
            events.forEach(ev => {
              const gObj = ev.groupId ? Store.groups.get(String(ev.groupId)) : null;
              const tch = (gObj && gObj.teacher) || ev.teacher || '';
              if (tch && tch !== 'ללא מורה') subjTeachers.add(tch);
            });
            subjTeachers.forEach(tch => failTeacherSet.add(tch));
            subjectInfo.teachers = [...subjTeachers].sort(natural);
            subjectInfo.teachersCount = subjTeachers.size;
            failedSubjects.push(subjectInfo);
          }
          if (concern) concernSubjects.push(subjectInfo);
        });

        const hasPositiveScore = numericScores.some(v => v > 0);
        if (!hasPositiveScore) {
          const reason = numericScores.length === 0 ? 'no_grades' : 'zeros_only';
          const reasonLabel = reason === 'no_grades' ? 'ללא ציונים' : 'אפסים בלבד';
          disconnectedStudents.push({
            t, classKey: t.classKey, reason, reasonLabel,
            missedCount: missedForStudent, missedSubjectsCount: missedSubjects.length
          });
          if (cls) {
            cls.disconnectedCount++;
            cls.disconnectedTzs.push(t.tz);
          }
          return;
        }

        const studentMean = meanNum(studentScores);
        const failingSubjectsCount = concernSubjects.length;
        const actualFailCount = failedSubjects.length;
        if (failingSubjectsCount >= rules.minFailingSubjects) {
          edgeStudents.push({
            t,
            overallAvg: studentMean,
            failingSubjectsCount,
            actualFailCount,
            fails: failingSubjectsCount,
            missedCount: missedForStudent,
            missedSubjectsCount: missedSubjects.length,
            failedSubjects: failedSubjects.sort((a, b) => (a.avg ?? 999) - (b.avg ?? 999) || natural(a.name, b.name)),
            concernSubjects: concernSubjects.sort((a, b) => (a.avg ?? 999) - (b.avg ?? 999) || natural(a.name, b.name)),
            missedSubjects: missedSubjects.sort((a, b) => b.count - a.count || natural(a.name, b.name)),
            distinctFailTeachers: failTeacherSet.size
          });
          if (cls) {
            cls.concernCount++;
            cls.concernTzs.push(t.tz);
          }
        }
      });
    });

    edgeStudents.sort((a, b) =>
      (b.actualFailCount - a.actualFailCount) ||
      (b.failingSubjectsCount - a.failingSubjectsCount) ||
      ((a.overallAvg ?? 999) - (b.overallAvg ?? 999)) ||
      (b.missedSubjectsCount - a.missedSubjectsCount) ||
      (b.missedCount - a.missedCount) ||
      natural(a.t.name, b.t.name)
    );
    disconnectedStudents.sort((a, b) => natural(a.classKey, b.classKey) || natural(a.t.name, b.t.name));

    const homerooms = [...classMap.values()].sort((a, b) =>
      Util.ord(a.grade) - Util.ord(b.grade) || natural(Config.classLabel(a.key), Config.classLabel(b.key))
    );

    return {
      rules,
      edgeStudents,
      disconnectedStudents,
      noGradesStudents: disconnectedStudents,
      homerooms,
      prereqs,
      globalUncertain
    };
  }

  function invalidate() { cachedKey = null; cachedResults.clear(); }
  window.SignalEngine = Object.freeze({ CATALOG, prerequisitesFor, isPassingScore, isConfirmedMissed, subjectState, computeForTrainee, computeAll, computeCareSignals, invalidate });
})();
