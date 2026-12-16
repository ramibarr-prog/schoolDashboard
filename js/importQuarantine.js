(function () {
  'use strict';

  const REASONS = Object.freeze({
    invalidId: 'ת"ז חסרה או לא תקינה',
    skipped: 'שורה דולגה — פרטי השורה אינם זמינים בדוח המפענח',
    missingGroup: 'קבוצה ללא מזהה תקין',
    missingCode: 'שאלון ללא סמל תקין',
    missingClass: 'שכבה או כיתת אם חסרה או לא תקינה',
    junior: 'חניך משכבה שאינה נכללת במצבת התיכון',
    duplicate: 'רשומה כפולה אוחדה במצבת',
    outside: 'חניך אינו במצבת',
    subject: 'קבוצה ללא מקצוע ממופה',
    questionnaire: 'שאלון לא מוכר / דורש בדיקה'
  });
  let records = [], sequence = 0, batches = 0, latestImport = null;
  const typeNames = { masterRoster: 'מצבת', groupsData: 'קבוצות', sadinData: 'סדין', bagrutData: 'בגרות' };
  const grades = row => Util.normGrade(row.gradeKey || row.grade || '');
  const rosterGrade = (row, roster) => (roster.get(row.tz) || {}).grade || grades(row);

  function knownCodes(rules) {
    const codes = new Set();
    const add = list => (list || []).forEach(code => codes.add(String(code)));
    rules.coreSubjects.forEach(subject => {
      const lists = subject.variableUnits ? Object.values(subject.levels || {}) : [subject.components || []];
      lists.forEach(list => list.forEach(component => add(component.codes)));
    });
    rules.majors.forEach(subject => add(subject.codes));
    rules.internals.forEach(subject => add(subject.codes));
    add((rules.exceptionDetection || {}).immigrantCodes);
    return codes;
  }

  function inferredReason(type, row, mapping) {
    const value = key => mapping[key] ? row[mapping[key]] : '';
    const id = Parser.normalizeTz(value('tz'));
    if (!id) {
      const withGroup = type === 'groups' && mapping.groupId
        ? { ...row, [mapping.groupId]: '123456' } : row;
      if (type !== 'groups' || Parser.normalize(type, [withGroup], mapping).skipped)
        return REASONS.invalidId;
    }
    if (type === 'groups') return REASONS.missingGroup;
    if (type === 'bagrut') return REASONS.missingCode;
    return REASONS.skipped;
  }

  async function skippedRows(file, result, fileType) {
    const count = Number(result.skipped) || 0, found = [];
    let warning = '';
    if (count && file && typeof file.arrayBuffer === 'function' && (result.mapping || fileType === 'masterRoster')) {
      const previousWarningCount = Util.idWarn.sci;
      try {
        const table = await Parser.readFile(file);
        const roster = fileType === 'masterRoster';
        const mapping = roster ? Parser.autoMap('roster', table.headers, table.rows) : result.mapping;
        if ((!roster || (result.sheets || []).includes(table.sheetName)) && mapping && mapping.tz) {
          for (const row of table.rows) {
            if (found.length >= count) break;
            const missing = roster ? !Parser.normalizeTz(row[mapping.tz])
              : Parser.normalize(result.type, [row], mapping).skipped > 0;
            if (!missing) continue;
            const reason = roster ? REASONS.invalidId : inferredReason(result.type, row, mapping);
            const value = key => mapping[key] ? row[mapping[key]] : '';
            const studentName = String(value('studentName') || value('name') || value('fullName') ||
              `${value('firstName') || ''} ${value('lastName') || ''}`).trim();
            const detail = String(value('subject') || value('groupName') || value('group') ||
              value('groupId') || value('questionnaireCode') || '').trim();
            found.push({ entityType: 'row', reason, key: '', label: table.sheetName, raw: row,
              studentName, detail, gradeScope: mapping.grade ? Util.normGrade(row[mapping.grade]) : '' });
          }
        }
      } catch (error) {
        warning = `לא ניתן לקרוא מחדש את פרטי השורות שדולגו: ${error.message}`;
      } finally {
        Util.idWarn.sci = previousWarningCount;
      }
    }
    while (found.length < count) found.push({ entityType: 'row', reason: REASONS.skipped, key: '', label: '', raw: null, gradeScope: '' });
    return { found, warning };
  }

  async function recordImport(fileType, file, result, options = {}) {
    if (!typeNames[fileType]) throw new Error('סוג קובץ לא מוכר להסגר: ' + fileType);
    const roster = Config.rosterMap(), hidden = Config.hiddenIds(), ignored = Config.ignoredIds();
    const rows = result.rows || [], scopes = options.grades || [];
    const { found, warning } = await skippedRows(file, result, fileType);
    const drafts = found;
    const names = new Map();
    const nameOf = row => String(row.studentName || row.name || `${row.firstName || ''} ${row.lastName || ''}`).trim();
    roster.forEach(row => { const name = nameOf(row); if (name) names.set(row.tz, name); });
    ['groupsData', 'sadinData', 'bagrutData'].forEach(type => Config.getRows(type).forEach(row => {
      const name = nameOf(row);
      if (row.tz && name && !names.has(row.tz)) names.set(row.tz, name);
    }));
    rows.forEach(row => { const name = nameOf(row); if (row.tz && name) names.set(row.tz, name); });
    const add = (row, entityType, reason, key, label) => drafts.push({
      entityType, reason, key: String(key || ''), label: String(label || ''),
      studentName: nameOf(row) || names.get(row.tz) || '',
      detail: String(row.subject || (row.groupName && Parser.parseGroupString(row.groupName).subject) || row.groupName || row.groupId || row.code || label || ''),
      gradeScope: rosterGrade(row, roster), raw: row
    });

    const ignoredCount = fileType === 'masterRoster' ? (result.ignoredIds || []).length : Number(result.ignored) || 0;
    for (let i = 0; i < ignoredCount; i++) {
      const id = fileType === 'masterRoster' ? result.ignoredIds[i] : '';
      drafts.push({ entityType: 'row', reason: REASONS.junior, key: id, label: '', gradeScope: '', raw: null });
    }
    for (let i = 0; i < (Number(result.duplicates) || 0); i++)
      drafts.push({ entityType: 'row', reason: REASONS.duplicate, key: '', label: '', gradeScope: '', raw: null });

    const groups = Config.getRows('groupsData');
    const subjects = new Map();
    groups.forEach(r => {
      const name = r.groupName || '';
      const subject = Parser.parseGroupString(name).subject;
      if (subject) subjects.set(String(r.groupId), subject);
    });
    const codeCache = new Map();
    const codesFor = grade => {
      const key = grade || '*';
      if (!codeCache.has(key)) {
        const profiles = grade ? [Config.rulesForGrade(grade)] : Object.values(Config.getCohortProfiles()).map(p => p.rules);
        codeCache.set(key, new Set(profiles.flatMap(rules => [...knownCodes(rules)])));
      }
      return codeCache.get(key);
    };

    rows.forEach(row => {
      const grade = rosterGrade(row, roster);
      if (fileType !== 'masterRoster' && Config.getRosterEntry() && row.tz && !row.isTeacher && !roster.has(row.tz) && !hidden.has(row.tz) && !ignored.has(row.tz))
        add(row, 'trainee', REASONS.outside, row.tz, row.name || `${row.firstName || ''} ${row.lastName || ''}`.trim());
      if (fileType === 'groupsData' && row.groupId && !subjects.has(String(row.groupId)))
        add(row, 'group', REASONS.subject, row.groupId, row.groupName);
      if (fileType === 'bagrutData' && row.code && !codesFor(grade).has(String(row.code)))
        add(row, 'questionnaire', REASONS.questionnaire, row.code, row.subject);
      if (fileType === 'sadinData' && !row.groupId)
        add(row, 'group', REASONS.missingGroup, '', row.subject);
    });

    const fileName = file && file.name ? file.name : '';
    const batchId = `batch-${++batches}`;
    latestImport = { batchId, fileType, fileName };
    if (options.replaceAll) records = records.filter(r => r.fileType !== fileType);
    else if (!options.append) {
      const replaced = new Set(scopes);
      const incoming = new Set(rows.map(r => `${r.tz || ''}|${r.code || ''}|${r.moedCode || r.moed || ''}`));
      records = records.filter(r => {
        if (r.fileType !== fileType) return true;
        if (fileType === 'bagrutData' && r.raw && r.raw.code)
          return !incoming.has(`${r.raw.tz || ''}|${r.raw.code || ''}|${r.raw.moedCode || r.raw.moed || ''}`);
        if (r.fileName === fileName && fileName && (!scopes.length || !r.gradeScope || replaced.has(r.gradeScope))) return false;
        if ((fileType === 'groupsData' || fileType === 'sadinData' || fileType === 'masterRoster') && replaced.has(r.gradeScope)) return false;
        return true;
      });
    }
    const added = drafts.map(d => ({ id: `q-${++sequence}`, batchId, fileType, fileName,
      gradeScope: d.gradeScope, entityType: d.entityType, reason: d.reason,
      key: d.key, label: d.label, raw: d.raw,
      studentName: d.studentName || (d.raw && names.get(d.raw.tz)) || '', detail: d.detail || '' }));
    records.push(...added);
    return { batchId, records: added, warning };
  }

  function recordFailure(fileType, file, error) {
    if (!typeNames[fileType]) throw new Error('סוג קובץ לא מוכר להסגר: ' + fileType);
    const item = {
      id: `q-${++sequence}`, batchId: `batch-${++batches}`, fileType,
      fileName: file && file.name ? file.name : '', gradeScope: '', entityType: 'file',
      reason: 'קריאת הקובץ נכשלה', key: '', label: error.message || String(error), raw: null
    };
    records.push(item);
    return item;
  }

  function clear(options = {}) {
    records = records.filter(r => {
      if (options.fileType && r.fileType !== options.fileType) return true;
      if (options.gradeScope && r.gradeScope !== options.gradeScope) return true;
      return false;
    });
  }

  function list() { return records.slice(); }

  function summarize(items = records) {
    const reasons = new Map(), gradeScopes = new Map();
    items.forEach(item => {
      reasons.set(item.reason, (reasons.get(item.reason) || 0) + 1);
      const grade = item.gradeScope || 'לא ידועה';
      gradeScopes.set(grade, (gradeScopes.get(grade) || 0) + 1);
    });
    return { total: items.length, reasons: [...reasons], gradeScopes: [...gradeScopes] };
  }

  function auditConsistency(app = window.App) {
    const issues = [], summary = { total: 0, counts: {}, overview: 0, placement: 0 };
    const issue = (code, message, details) => issues.push({ code, severity: 'warning', message, details });
    if (!app || typeof app.overviewModel !== 'function' || typeof app.filterByChip !== 'function') {
      issue('app-unavailable', 'לא ניתן לבדוק עקביות ללא מודלי התצוגות של האפליקציה.', '');
      return { ok: false, issues, summary };
    }
    try {
      const model = app.overviewModel(), sim = app.state.sim;
      const all = SignalEngine.computeAll(sim);
      const signals = new Map(model.rows.map(({ t }) => [t.tz, all.byTz.get(t.tz)]));
      const counts = { ok: 0, watch: 0, risk: 0, unknown: 0, twelve: 0 };
      summary.total = model.list.length;
      summary.overview = model.rows.length;
      model.list.forEach(t => {
        const signal = signals.get(t.tz);
        if (!signal || !Object.prototype.hasOwnProperty.call(counts, signal.overall)) {
          issue('invalid-status', 'חסר סטטוס תקין לחניך.', t.tz);
          return;
        }
        counts[signal.overall]++;
        const prereqs = SignalEngine.prerequisitesFor(t.gradeKey);
        const flags = signal.pedagogical;
        const missingBagrut = !signal.ev.manual && !prereqs.hasBagrut && !(sim.useCurrent && prereqs.hasSadin);
        const unknown = flags.some(f => f.id === 'bagrut.unknown');
        if (missingBagrut !== unknown || (!prereqs.hasGroups && flags.some(f => f.family === 'placement' && f.severity !== 'unknown'))) {
          issue('prerequisite-conflict', 'סטטוס פעיל סותר נתונים חסרים לשכבה.', t.tz);
        }
        if (unknown && ['tier4', 'tier3', 'eligible', 'pace:pace_lag', 'pace:pace_warning', 'pace:on_track'].some(chip =>
          app.filterByChip([{ t, ev: app.getEval(t.tz) }], chip, signals).length))
          issue('unknown-active', 'חניך ללא נתוני בגרות מופיע בפילוח פעיל.', t.tz);
      });
      summary.counts = counts;
      const globalTotal = ['ok', 'watch', 'risk', 'unknown', 'twelve'].reduce((n, key) => n + all.counts[key], 0);
      if (Object.values(counts).reduce((a, b) => a + b, 0) !== model.list.length || model.rows.length !== model.list.length ||
          globalTotal !== all.counts.total || all.counts.total !== all.list.length)
        issue('status-total', 'סכום סטטוסי החניכים אינו תואם לאוכלוסייה.', { counts, total: model.list.length, rows: model.rows.length });

      model.rows.forEach(row => {
        const ev = app.getEval(row.t.tz);
        if (!ev || ['tier', 'paceStatus', 'atRisk', 'manual'].some(key => row.ev[key] !== ev[key]))
          issue('bagrut-status', 'מצב הבגרות בחדר הבקרה שונה ממסך הבגרות.', row.t.tz);
      });
      const benchmarkEvals = model.bench.rows.map(row => app.getEval(row.t.tz));
      const expectedStats = model.bench.pace
        ? BagrutAdvisor.summarizePace(benchmarkEvals) : BagrutAdvisor.summarize(benchmarkEvals);
      const mismatchedStats = Object.keys(expectedStats).filter(key => model.stats[key] !== expectedStats[key]);
      if (mismatchedStats.length)
        issue('overview-stats', 'מדדי הבגרות בחדר הבקרה אינם תואמים לנתוני מסך הבגרות.', mismatchedStats);
      const special = Config.SPECIAL_ED;
      const expectedCounted = model.bench.rows.filter(row => {
        const ev = app.getEval(row.t.tz);
        if (!ev || ev.tier === 5 || (typeof app.trackOf === 'function' && app.trackOf(row.t) === special)) return false;
        return model.bench.pace ? !['no_data', 'twelve_years'].includes(ev.paceStatus) : ev.tier !== 0;
      }).length;
      if (model.stats.counted !== expectedCounted)
        issue('overview-counted', 'מכנה הזכאות בחדר הבקרה אינו תואם להחרגת חנ"מ ומסלול 12 שנות לימוד.', { expected: expectedCounted, actual: model.stats.counted });
      const chips = ['eligible', 'tier3', 'tier4', 'tier5', 'tier0', 'pace:on_track', 'pace:not_started', 'pace:pace_warning', 'pace:pace_lag'];
      chips.forEach(chip => {
        const expected = model.rows.filter(row => {
          const signal = signals.get(row.t.tz), ev = row.ev;
          if (!signal) return false;
          if (signal.pedagogical.some(f => f.id === 'bagrut.unknown')) return chip === 'tier0';
          if (chip === 'eligible') return app.tierBased(ev) && (ev.tier === 1 || ev.tier === 2);
          if (chip.startsWith('tier')) return app.tierBased(ev) && ev.tier === Number(chip.slice(4));
          return !app.tierBased(ev) && ev.paceStatus === chip.slice(5);
        }).map(row => row.t.tz).sort();
        const actual = app.filterByChip(model.rows, chip, signals).map(row => row.t.tz).sort();
        if (JSON.stringify(expected) !== JSON.stringify(actual))
          issue('bagrut-filter', 'פילוח סטטוס הבגרות אינו תואם לחדר הבקרה.', { chip, expected, actual });
      });
      const overviewAttention = model.att.tzSet;
      const bagrutAttention = new Set(app.filterByChip(model.rows, 'attention', signals).map(row => row.t.tz));
      const delta = [...new Set([...overviewAttention, ...bagrutAttention])].filter(tz => overviewAttention.has(tz) !== bagrutAttention.has(tz));
      if (delta.length) issue('attention-count', 'פילוח המעקב בבגרות אינו תואם לחדר הבקרה.', delta);
      const overview = app.overviewParityModel(model);
      const ids = list => [...new Set(list)].sort();
      const sameIds = (a, b) => JSON.stringify(ids(a)) === JSON.stringify(ids(b));
      const weakness = SadinView.getHotspotsSummary.call(app, model.list,
        { ...app.state.sadin, subject: 'all', teacher: 'all' });
      if (!sameIds(overview.weakness.edgeStudents.map(s => s.t.tz), weakness.riskStudentTzs))
        issue('weakness-population', 'אוכלוסיית החניכים למעקב אינה תואמת למוקדי חולשה.', {
          overview: overview.weakness.edgeStudents.map(s => s.t.tz), target: weakness.riskStudentTzs
        });
      const rawPlacement = Store.loaded.groups || Store.loaded.grades
        ? GroupAnalyzer.placementAnomalies(model.list).rows : [];
      const excluded = GroupsView.duplicateSubjectExclusions.call(app);
      const activePlacement = rawPlacement.filter(r => !Config.data.dismissedGroupAnomalies?.[GroupAnalyzer.anomalyKey(r)] &&
        (app.state.showRoutineDuplicates || !r.isRoutineDuplicate));
      summary.placement = activePlacement.length;
      const categoryTargets = {}, categoryCounts = {};
      ['missing', 'missing_major', 'duplicate', 'suspect'].forEach(category => {
        const source = overview.categories.find(item => item.category === category);
        const tzs = source ? source.tzs : [];
        const rowsForCat = activePlacement.filter(r => r.category === category &&
          (category !== 'duplicate' || !excluded.has(r.subject)));
        const target = rowsForCat.map(r => r.tz);
        categoryTargets[category] = ids(target);
        categoryCounts[category] = rowsForCat.length;
        if (!source || !sameIds(tzs, target) || source.count !== rowsForCat.length)
          issue('placement-category', 'קטגוריית השיבוץ אינה תואמת לחדר הבקרה.', {
            category, overview: tzs, target: categoryTargets[category],
            overviewCount: source?.count, targetCount: rowsForCat.length
          });
      });
      const expectedConfirmed = ids(['missing', 'missing_major', 'duplicate'].flatMap(cat => categoryTargets[cat] || []));
      const expectedConfirmedCount = (categoryCounts.missing || 0) + (categoryCounts.missing_major || 0) + (categoryCounts.duplicate || 0);
      if (!sameIds(overview.confirmedTzs || [], expectedConfirmed) || overview.confirmedCount !== expectedConfirmedCount)
        issue('placement-confirmed-total', 'הסכום הראשי של חריגות השיבוץ אינו תואם לחיבור שלוש הקטגוריות הוודאיות.', {
          overviewCount: overview.confirmedCount, targetCount: expectedConfirmedCount,
          overview: overview.confirmedTzs || [], target: expectedConfirmed
        });
      if (!sameIds(overview.suspectTzs || [], categoryTargets.suspect || []))
        issue('placement-suspect-total', 'מונה החשודים בחדר הבקרה אינו תואם למסך השיבוצים.', {
          overview: overview.suspectTzs || [], target: categoryTargets.suspect || []
        });
      const hotspots = typeof GroupsView.topAnomalyHotspots === 'function'
        ? GroupsView.topAnomalyHotspots.call(app, model.anomaliesModel, 3).items : [];
      const hotspotSums = {};
      hotspots.forEach(item => {
        const pillCount = categoryCounts[item.category] || 0;
        hotspotSums[item.category] = (hotspotSums[item.category] || 0) + item.rowsCount;
        if (item.category === 'suspect' || item.rowsCount > pillCount || hotspotSums[item.category] > pillCount)
          issue('placement-hotspot-bound', 'מוקד שיבוץ בולט חורג מהגלולה המקבילה או כולל חשודים.', {
            category: item.category, subject: item.subject, hotspotCount: item.rowsCount, pillCount
          });
      });
      const final = SignalEngine.computeAll({ fullMode: true, useCurrent: false, ignoreInternals: false }).byTz;
      const senior = model.list.filter(t => t.gradeKey === 'יב');
      const known = senior.filter(t => {
        const signal = final.get(t.tz), ev = signal.ev;
        return signal.prereqs.hasBagrut && ev.tier !== 0 && ev.tier !== 5 && app.trackOf(t) !== Config.SPECIAL_ED;
      });
      const eligible = known.filter(t => overview.eligibility.eligible(final.get(t.tz).ev)).map(t => t.tz);
      const overviewKnown = overview.eligibility.known.map(r => r.t.tz);
      const overviewEligible = overview.eligibility.known.filter(r => overview.eligibility.eligible(r.ev)).map(r => r.t.tz);
      if (!sameIds(known.map(t => t.tz), overviewKnown) || !sameIds(eligible, overviewEligible) ||
          overview.eligibility.totalCount !== known.length || overview.eligibility.eligibleCount !== eligible.length)
        issue('eligibility-population', 'אוכלוסיית הזכאים אינה תואמת לבדיקת סוף י״ב.', {
          overview: overviewEligible, target: eligible
        });
    } catch (error) {
      issue('audit-error', 'בדיקת העקביות לא הושלמה.', error.message);
    }
    return { ok: issues.length === 0, issues, summary };
  }

  window.ImportQuarantine = Object.freeze({ REASONS, recordImport, recordFailure, clear, list, summarize, auditConsistency, latestImport: () => latestImport });
})();
