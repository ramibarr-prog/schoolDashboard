/* =====================================================================
   bagrutFacts.js – שכבת העובדות של מנוע הבגרות: קריאה טהורה ודטרמיניסטית של המציאות
   (מצבת, קובצי בגרות / קבוצות / סדין וכללי המחזור) ללא שום החלטת מדיניות.

   כאן אין tier, אין blockers, אין paceStatus ואין diagnostic – רק עובדות:
   תזמון רכיבים מול השכבה, ציונים ורמות יח"ל, שיבוצים, יחידות נצברות,
   וגילוי אובייקטיבי של שאלונים זרים / חשד למצב חריג.

   נצרך ע"י מנועי המדיניות (bagrutPolicies.js) דרך BagrutEngine (המעטפת).
   ===================================================================== */

const BagrutFacts = (() => {
  const DEFAULT_OPTS = { ignoreInternals: false, useCurrent: false, fullMode: false };

  /* סף דיווח שכבתי: רכיב ליבה (שער 1) נחשב "נבחן בשכבה" כשלפחות 35% מהאוכלוסייה הרלוונטית כבר קיבלו בו ציון.
     למגמות (שער 2) הסף נמוך יותר (15%) ונמדד מתוך הלומדים את המגמה הספציפית */
  const COHORT_MIN_PCT = 35;
  const COHORT_MAJOR_PCT = 15;

  /* שאלוני עולים / התאמות שמסמנים חשד למצב חריג, בנוסף לרשימה שבכללים */
  const IMMIGRANT_CODES = ['5384', '585580', '581580'];

  /* שאלונים מוכרים שאינם חלק מדרישות הזכאות לבגרות (חינוך תעבורתי): אינם סמל זר ואינם דורשים החלטת רכזת */
  const NON_BAGRUT_CODES = new Set(['700181']);
  const NON_BAGRUT_SUBJECT = /חינוך תעבורתי|תעבורה|זה["״]ב/;
  const isNonBagrut = a => NON_BAGRUT_CODES.has(Util.normQuestionnaireCode(a.code)) || NON_BAGRUT_SUBJECT.test(String(a.subject || ''));

  /** דרגת שכבה מספרית (10 / 11 / 12) מכל כתיבה: י' / י / י"א / יא / י"ב / 12. שכבה חסרה או לא מוכרת נחשבת י"ב */
  function gradeRank(g) {
    const k = Util.normGrade(g);
    return k ? Util.ord(k) : 12;
  }

  const activeOnly = list => (list || []).filter(c => c.enabled !== false);

  /* ---------- שכבת יעד וסמל מייצג של רכיב (מקור יחיד לכל הצרכנים) ---------- */
  const validRank = g => { const n = Util.ord(Util.normGrade(g)); return n >= 10 ? n : 0; };

  /** הסמל המייצג של הרכב: סמל הניסיון הטוב ביותר שדווח, ובהיעדרו הסמל הראשון */
  function codeOfComp(comp, b) {
    if (b && (b.kind !== 'none' || b.incomplete) && b.code) return Util.normQuestionnaireCode(b.code);
    return Util.normQuestionnaireCode(comp && comp.codes && comp.codes[0]);
  }

  /**
   * שכבת היעד המספרית (10 / 11 / 12) של רכיב, לפי סדר עדיפות:
   * 1. expectedGrade מפורש ברכיב; 2. שכבת הסמל של הניסיון שדווח; 3. הקטלוג לכל סמלי הרכיב (עדיפות לסמלים מאומתים,
   * ובמקרה של פער – השכבה המאוחרת); 4. י"ב.
   */
  function compOrd(comp, b) {
    const explicit = validRank(comp && comp.expectedGrade);
    if (explicit) return explicit;
    const cat = Config.rules().questionnaires || {};
    if (b && (b.kind !== 'none' || b.incomplete) && b.code) {
      const r = validRank((cat[Util.normQuestionnaireCode(b.code)] || {}).expectedGrade);
      if (r) return r;
    }
    const entries = ((comp && comp.codes) || []).map(code => cat[Util.normQuestionnaireCode(code)]).filter(q => q && validRank(q.expectedGrade));
    const verified = entries.filter(q => !q.unverifiedGrade);
    const ranks = (verified.length ? verified : entries).map(q => validRank(q.expectedGrade));
    return ranks.length ? Math.max(...ranks) : 12;
  }

  /**
   * תזמון רכיב מול שכבת החניך – אותה הגדרה בשער 1, בשער 2, בתקינות הצבירה ובמטריצת השאלונים.
   * עתידי: שכבת היעד גבוהה משל החניך וטרם דווח בו כלום. נדרש: דווח בו משהו (גם כישלון / חסם), או שהגיע מועדו
   * בשכבה קודמת תמיד; בשכבה הנוכחית במצב תעודה סופית או לאחר שהשכבה נבחנה בו.
   */
  function resolveTiming({ ord, rank, strict, cohTaken, hasAttempt }) {
    const has = !!hasAttempt;
    const pastGrade = ord < rank;
    const due = has || (ord <= rank && (!!strict || pastGrade || !!cohTaken));
    return {
      ord, rank, hasAttempt: has, future: ord > rank && !has, expDue: ord <= rank || has, due,
      pending: !due, pendingCohort: ord === rank && !has && !strict && !cohTaken, missing: due && !has
    };
  }

  /**
   * שם קנוני לתזמון עובדתי של רכיב:
   *   past_grade        – מיועד לשכבה קודמת, עם ניסיון או בלעדיו;
   *   current_tested    – רכיב נדרש בשכבה הנוכחית, או ניסיון מוקדם בשכבה עתידית;
   *   current_upcoming  – מיועד לשכבה הנוכחית אך עדיין אינו נדרש ("בתהליך השנה");
   *   future_grade      – שכבת היעד מאוחרת משכבת החניך וטרם דווח בו דבר.
   */
  function timingClass(t) {
    if (t.ord > t.rank && !t.hasAttempt) return 'future_grade';
    if (t.ord < t.rank) return 'past_grade';
    if (t.hasAttempt) return 'current_tested';
    return t.due ? 'current_tested' : 'current_upcoming';
  }

  /**
   * מידע שכבתי על רכיב (קבוצת סמלי שאלון חלופיים): כמה מהאוכלוסייה הרלוונטית בשכבה כבר קיבלו בו ציון.
   * scope מצמצם את האוכלוסייה (רמת יח"ל באנגלית/מתמטיקה, או לומדי מגמה מסוימת) ויכול לקבוע סף משלו.
   * takenByCohort = הכיסוי הגיע לסף; אחרת pendingCohort ("טרם דווח לשכבה / בתהליך").
   */
  function cohortOf(gradeKey, codes, scope) {
    const key = `${gradeKey}|${scope ? scope.key : ''}|${codes.join(',')}`;
    let e = Store._cohortCache.get(key);
    if (!e) {
      let total = 0, have = 0;
      Store.trainees.forEach(t => {
        if (t.gradeKey !== gradeKey || (scope && !scope.test(t.tz))) return;
        total++;
        const b = Store.bagrutBest(t.tz, codes);
        if (b && b.kind !== 'none') have++;
      });
      e = { total, have };
      Store._cohortCache.set(key, e);
    }
    const pct = e.total ? (e.have / e.total) * 100 : 0;
    const min = scope && scope.min != null ? scope.min : (Number(Config.rules().cohortMinPct) || COHORT_MIN_PCT);
    return { ...e, pct, min, taken: e.total > 0 && pct >= min };
  }

  const levelScope = (subj, level) => (subj.variableUnits ? { key: `${subj.id}@${level}`, test: tz => String(detectLevel(tz, subj)) === String(level) } : null);

  function enrolledInMajor(tz, m, requiredUnits) {
    const traineeMajor = Util.norm((Store.trainees.get(tz) || {}).majorName || '');
    const byName = !!traineeMajor && (m.majorNames || []).some(n => { const k = Util.norm(n); return k && traineeMajor.includes(k); });
    return byName || Store.groupsOf(tz).some(g => !g.reinforcement && Util.matchKeywords(g.subject, m.keywords) && !(g.units && +g.units < requiredUnits));
  }

  /** כל הרכיבים הידועים בכללים (ליבה/פנימיות) והאם נבחנו בשכבה: activeCohortQuestionnaires לשכבה */
  function activeCohortQuestionnaires(gradeKey) {
    return Config.withRulesForGrade(gradeKey, () => activeCohortQuestionnairesOf(gradeKey));
  }

  function activeCohortQuestionnairesOf(gradeKey) {
    const rules = Config.rules(), out = [];
    const add = (subject, label, codes, weight, scope, comp) => {
      if (!codes || !codes.length) return;
      const c = cohortOf(gradeKey, codes, scope);
      const rank = compOrd(comp || { codes });
      out.push({ subject, label, codes, weight, variable: !!scope, pct: Math.round(c.pct), have: c.have, total: c.total, takenByCohort: c.taken, pendingCohort: !c.taken,
        expectedGrade: Util.GRADE_KEYS.find(k => Util.ord(k) === rank) || 'יב' });
    };
    activeOnly(rules.coreSubjects).forEach(s => {
      const lists = s.variableUnits ? Object.entries(s.levels || {}).map(([lv, list]) => [lv, list]) : [['', s.components]];
      lists.forEach(([lv, list]) => activeOnly(list).forEach(c => add(s.name + (lv ? ` ${lv} יח"ל` : ''), `${c.weight}%`, c.codes, Number(c.weight) || 0, levelScope(s, lv), c)));
    });
    activeOnly(rules.internals).forEach(i => add(i.name, 'פנימי', i.codes, 0, null, i));
    return out;
  }

  /* ---------- רכיבי מקצוע ורמת יח"ל ---------- */
  function levelChoice(tz, subj) {
    const levels = Object.keys(subj.levels || {}).sort();
    if (!levels.length) return { level: null, source: 'default' };
    const manual = (Config.getException(tz).subjectLevels || {})[subj.id];
    if (manual && levels.includes(manual)) return { level: manual, source: 'manual' };
    const attempts = new Set(Store.attemptsOf(tz).map(a => String(a.code)));
    const codeLevels = new Map();
    levels.forEach(level => activeOnly(subj.levels[level]).forEach(comp => comp.codes.forEach(code => {
      const key = String(code);
      if (!codeLevels.has(key)) codeLevels.set(key, new Set());
      codeLevels.get(key).add(level);
    })));
    const reported = [...attempts].filter(code => codeLevels.has(code));
    const compatible = reported.length ? levels.filter(level => reported.every(code => codeLevels.get(code).has(level))) : [];
    if (compatible.length === 1) return { level: compatible[0], source: 'questionnaires' };
    const candidates = compatible.length ? compatible : levels;
    const matchingGroups = Store.groupsOf(tz).filter(x => !x.reinforcement && Util.matchKeywords(x.subject, subj.keywords));
    const groupLevels = [...new Set(matchingGroups.map(x => (x.units ? String(x.units) : '')).filter(u => u && candidates.includes(u)))].sort();
    if (groupLevels.length === 1) return { level: groupLevels[0], source: 'group' };
    const groupLevelConflict = groupLevels.length > 1 ? groupLevels : null;
    let best = null, bestScore = 0, partialBest = null, partialScore = 0;
    candidates.forEach(l => {
      const comps = activeOnly(subj.levels[l]);
      const results = comps.map(c => Store.bagrutBest(tz, c.codes));
      const matched = results.filter(b => b && b.kind !== 'none').length;
      const partial = results.filter(b => b && b.incomplete).length;
      const score = comps.length ? (matched / comps.length) * 100 + matched : 0;
      const incompleteScore = comps.length ? (partial / comps.length) * 100 + partial : 0;
      if (score > bestScore || (score > 0 && score === bestScore && l === String(subj.defaultLevel))) { best = l; bestScore = score; }
      if (incompleteScore > partialScore || (incompleteScore > 0 && incompleteScore === partialScore && l === String(subj.defaultLevel))) { partialBest = l; partialScore = incompleteScore; }
    });
    return {
      level: String(best || partialBest || (candidates.includes(String(subj.defaultLevel)) ? subj.defaultLevel : candidates[0])),
      source: best || partialBest ? 'questionnaires' : 'default',
      ...(groupLevelConflict ? { groupLevelConflict } : {})
    };
  }
  function detectLevel(tz, subj) { return levelChoice(tz, subj).level; }

  /** קונפליקטים של שיבוץ ל-2+ קבוצות ברמות יח"ל שונות במקצוע רב-רמתי ללא הכרעה ידנית או שאלוני בגרות חד-משמעיים */
  function detectGroupLevelConflicts(tz, rules = Config.rules()) {
    const out = [];
    activeOnly((rules && rules.coreSubjects) || []).filter(s => s.variableUnits).forEach(s => {
      const lc = levelChoice(tz, s);
      if (lc.groupLevelConflict) {
        out.push({
          subjectId: s.id,
          subject: s.name,
          levels: lc.groupLevelConflict,
          text: `שיבוץ לקבוצות ברמות יח"ל שונות ב${s.name} (${lc.groupLevelConflict.join('/')}) — דורש החלטת רכזת`
        });
      }
    });
    return out;
  }

  /** מחזיר רשימת רכיבים פעילים של מגמה (חובה + הרחבות אופציונליות) או null אם מוגדרת בפורמט הישן */
  function majorComponentsOf(m) {
    if (!m || !Array.isArray(m.components) || !m.components.length) return null;
    return activeOnly(m.components);
  }

  /** כל סמלי השאלון הפעילים של מגמה (כולל רכיבי חובה והרחבות אופציונליות) – למניעת false positives */
  function majorCodesOf(m) {
    const comps = majorComponentsOf(m);
    const raw = comps ? comps.flatMap(c => c.codes || []) : (m && m.codes) || [];
    return [...new Set(raw.map(c => Util.normQuestionnaireCode(c)).filter(Boolean))];
  }

  function componentsOf(tz, subj) {
    if (subj.variableUnits) {
      const level = detectLevel(tz, subj);
      return { level, comps: activeOnly(subj.levels && subj.levels[level]) };
    }
    return { level: subj.units, comps: activeOnly(subj.components) };
  }

  /** רכיב בית-ספרי (30%/20%), לפי סדר עדיפות: internal מפורש (true / false) ← תווית הרכיב ← שמות השאלונים בקטלוג (ללא תלות במשקל) */
  function isInternalComp(comp, siblings) {
    if (!comp) return false;
    if (typeof comp.internal === 'boolean') return comp.internal;
    const re = /בית[\s\-־]?ספרי|פנימי|הערכה\s*חלופית|תלקיט/;
    if (re.test(comp.label || '')) return true;
    const cat = Config.rules().questionnaires || {};
    return (comp.codes || []).some(code => { const q = cat[Util.normQuestionnaireCode(code)]; return !!q && re.test(q.name || ''); });
  }

  function bestResult(tz, codes) {
    return Store.bagrutBest(tz, codes);
  }

  /** מאתר רשומת כספת 30% עבור רכיב פנימי יחיד של מקצוע ליבה חד-רמתי בלבד */
  function vault30EntryForComp(tz, comp, ctx, scope, subj) {
    if (!ctx || !ctx.useVault30 || scope || typeof Vault30 === 'undefined' || typeof Vault30.get !== 'function') return null;
    const rules = ctx.rules || Config.rules();
    let targetSubj = subj || null;
    if (!targetSubj && rules && Array.isArray(rules.coreSubjects)) {
      const compCodes = new Set((comp && comp.codes || []).map(Util.normQuestionnaireCode).filter(Boolean));
      targetSubj = activeOnly(rules.coreSubjects).find(s => {
        if (s.variableUnits || s.levels) return false;
        const comps = activeOnly(s.components);
        if (comps.includes(comp)) return true;
        if (!compCodes.size) return false;
        return comps.some(c => (c.codes || []).some(code => compCodes.has(Util.normQuestionnaireCode(code))));
      }) || null;
    }
    if (!targetSubj || targetSubj.variableUnits || targetSubj.levels || targetSubj.enabled === false) return null;
    const activeComps = activeOnly(targetSubj.components);
    const internals = activeComps.filter(c => isInternalComp(c, activeComps));
    if (internals.length !== 1) return null;
    const entry = Vault30.get(tz, targetSubj.name);
    return entry && Number.isFinite(entry.score) ? entry : null;
  }

  /**
   * ציון הרכיב הגבוה ביותר מבין כל הניסיונות ושאלונים חלופיים (Store.bagrutBest).
   * ציון בחינה ללא ציון הגשה (מגן): בתחזית משוטף משלימים את המגן מהציון השוטף, לפי משקל המגן של השאלון במחזור.
   * קדימות קשיחה: משו"ב רשמי > כספת 30% (לרכיב פנימי יחיד במקצוע ליבה חד-רמתי) > sim100.
   */
  function resolveComp(tz, comp, ctx, siblings, cur, scope, subj) {
    const b = bestResult(tz, comp.codes);
    const partials = b && b.kind === 'none' && b.incomplete ? Store.attemptsOf(tz).filter(a =>
      comp.codes.includes(a.code) && (a.partial === 'exam' || a.partial === 'magen' || a.partial === 'submission') &&
      Util.parseScore(a.partial === 'exam' ? a.exam : a.submission) != null && !a.cls.exempt)
      .sort((a, b) => a.code.localeCompare(b.code) || a.partial.localeCompare(b.partial)) : [];
    const code = partials.length ? partials[0].code : codeOfComp(comp, b);
    const ord = compOrd(comp, b);
    const internal = isInternalComp(comp, siblings || [comp]);
    const coh = cohortOf(ctx.gradeKey, comp.codes, scope);
    /* צפי מותאם: רק רכיב של השכבה הנוכחית שטרם נבחנה בו נשאר "בתהליך השנה". */
    const timing = resolveTiming({ ord, rank: ctx.rank, strict: ctx.strict, cohTaken: coh.taken, hasAttempt: !!(b && (b.kind !== 'none' || b.incomplete)) });
    const base = {
      codes: comp.codes, code, weight: Number(comp.weight) || 0, targetRank: ord,
      due: timing.due, pending: timing.pending, pendingCohort: timing.pendingCohort, future: timing.future, hasAttempt: timing.hasAttempt,
      takenByCohort: coh.taken, cohortPct: Math.round(coh.pct), internal
    };
    if (b && b.kind === 'num') {
      return { ...base, state: 'num', num: b.num };
    }
    if (b && b.kind === 'pass') return { ...base, state: b.exempt ? 'exempt' : 'pass' };
    if (b && b.incomplete) {
      const forecast = ctx.useCurrent && cur != null ? partials.map(a => {
        const score = Util.parseScore(a.partial === 'exam' ? a.exam : a.submission);
        const info = typeof Config.magenWeightInfo === 'function'
          ? Config.magenWeightInfo(a.code, ctx.rules)
          : { weight: Config.magenWeight(a.code, ctx.rules), isDefault: false };
        const weight = info.weight / 100;
        return { a, score, magenFallback: !!info.isDefault, num: a.partial === 'exam' ? Parser.roundWeightedScore(cur, score, weight) : Parser.roundWeightedScore(score, cur, weight) };
      }).sort((x, y) => y.num - x.num || x.a.code.localeCompare(y.a.code) || x.a.partial.localeCompare(y.a.partial) || y.score - x.score)[0] : null;
      if (forecast && !ctx.strict) return { ...base, code: forecast.a.code, state: 'num', num: forecast.num, reportedNum: forecast.score, magenForecast: true, ...(forecast.magenFallback ? { magenFallback: true } : {}), incompleteAttempt: true };
      return { ...base, state: 'missing', incompleteAttempt: true, ...(forecast ? { forecastNum: forecast.num, magenForecast: true, ...(forecast.magenFallback ? { magenFallback: true } : {}) } : {}) };
    }
    if ((!b || b.kind === 'none') && !(b && (b.block || b.incomplete))) {
      if (internal) {
        const vaultEntry = vault30EntryForComp(tz, comp, ctx, scope, subj);
        if (vaultEntry) {
          return { ...base, state: 'num', num: vaultEntry.score, fromVault30: true, vaultNote: vaultEntry.note || '' };
        }
        if (ctx.sim100) {
          return { ...base, state: 'num', num: 100, simulated: true };
        }
      }
    }
    return { ...base, state: 'missing', failed: !!(b && b.kind === 'fail'), blocked: !!(b && b.block) };
  }

  /**
   * ציון שוטף למקצוע (ממוצע משוקלל מהסדין). אירוע בודד בציון 0 הוא כנראה בוחן שהוחמץ ולא ציון המקצוע:
   * הוא אינו נחשב לתחזית ומוצג כאזהרה בלבד. עם כמה אירועים מוערכים – הממוצע שלהם קובע.
   */
  function currentInfo(tz, keywords) {
    const e = Store.activeCurrentOf(tz).find(x => x.avg != null && Util.matchKeywords(x.subject, keywords));
    if (!e) return { value: null, warn: '', events: 0 };
    const graded = (e.events || []).filter(ev => ev.score != null);
    if (graded.length === 1 && graded[0].score === 0) {
      return { value: null, warn: `אירוע בודד בציון 0 (${graded[0].eventName || 'בוחן'}) – נחשב כבוחן שהוחמץ ולא ככישלון במקצוע`, events: 1 };
    }
    const zeros = graded.filter(ev => ev.score === 0).length;
    return { value: e.avg, warn: zeros ? `${zeros} אירועים בציון 0 בסדין (ייתכן בוחנים שהוחמצו)` : '', events: graded.length };
  }

  /** האם נטענו קבוצות כלשהן במקצוע (לפי מילות מפתח) בשכבה של החניך – רק אז ניתן לטעון ל"חסר שיבוץ" */
  function groupsLoadedFor(keywords, gradeKey, minUnits) {
    return Store.groupsLoaded(keywords, gradeKey, minUnits);
  }

  /* שני מקצועות מדעיים מורחבים (פיזיקה, ביולוגיה, כימיה, מדעי המחשב) פוטרים ממבוא למדעים */
  const SCIENCE_IDS = ['physics', 'biology', 'chemistry', 'cs'];
  function scienceMajorCount(rules, majorCands, adaptive = false) {
    const isScience = id => { const m = rules.majors.find(x => x.id === id); return !!(m && (m.science ?? SCIENCE_IDS.includes(id))); };
    return (majorCands || []).filter(c => isScience(c.id) && !c.failed && !c.blocked && !c.exempt &&
      (c.status === 'pass' || (adaptive && c.status === 'pending'))).length;
  }

  /** יחידות לימוד נצברות מול צפויות, מתוך תוצאות המקצועות והמגמות (עובדה טהורה בנתוני הקלט) */
  function countUnits(subjects, major) {
    const earned = new Map(), expected = new Map();
    subjects.forEach(s => {
      const units = Number(s.units) || 0;
      expected.set(s.id, units);
      if ((s.status === 'pass' || s.compApplied) && !s.exempt && !s.forecast && s.source === 'bagrut' && !s.comps.some(c => c.incompleteAttempt) &&
          s.comps.length && s.comps.every(c => c.state === 'num' || c.state === 'pass')) earned.set(s.id, units);
    });
    major.cands.forEach(c => {
      const id = c.coreId || c.unitSubjectId || c.id, units = Number(c.units) || 0;
      expected.set(id, Math.max(expected.get(id) || 0, units));
      if (c.status === 'pass' && c.complete && !c.exempt && !c.forecast && c.source === 'bagrut') {
        earned.set(id, Math.max(earned.get(id) || 0, units));
      }
    });
    const sum = map => [...map.values()].reduce((a, b) => a + b, 0);
    return { totalUnits: sum(earned), expectedUnits: sum(expected) };
  }

  /** סמלי שאלון עולים / התאמות: הרשימה הקבועה + הרשימה שבכללי הפרופיל (מקור יחיד לזיהוי חשד לחריג ולסמלים זרים) */
  const immigrantCodeSet = rules => new Set([...IMMIGRANT_CODES, ...(((rules && rules.exceptionDetection) || {}).immigrantCodes || [])].map(String));
  const immigrantReason = code => `שאלון עולים / מותאם (${code})`;

  /** רכיבי מקצוע עובדתיים בלבד (ללא שיפוט סטטוס) – שווה-ערך ל-res.comps שמחשב מנוע המדיניות ב-evalSubject */
  function subjectComps(tz, subj, ctx) {
    const { level, comps } = componentsOf(tz, subj);
    const cur = currentInfo(tz, subj.keywords).value;
    const scope = levelScope(subj, level);
    return { comps: comps.map(c => resolveComp(tz, c, ctx, comps, cur, scope, subj)) };
  }

  /**
   * חשד למצב חריג: שאלוני עולים (5384 / 585580 / 581580 ועוד מהכללים), רמות יח"ל מעורבות
   * באנגלית/מתמטיקה, או ציון חיצוני ללא רכיב הערכה בית-ספרי (עד 30%).
   * מקבל אובייקט חניך או ת.ז. מחזיר { isPotentialException, reason, reasons }.
   */
  function detectPotentialException(trainee, ctx, subjects) {
    const tz = typeof trainee === 'string' ? Util.normId(trainee) : trainee && trainee.tz;
    const t = Store.trainees.get(tz);
    if (!t) return { isPotentialException: false, reason: '', reasons: [] };
    const rules = Config.rules();
    const det = rules.exceptionDetection || {};
    const reasons = [];

    const codes = immigrantCodeSet(rules);
    const hit = Store.attemptsOf(tz).find(a => codes.has(String(a.code)));
    if (hit) reasons.push(immigrantReason(hit.code));

    if (det.flagMixedLevels !== false) {
      rules.coreSubjects.filter(s => s.enabled !== false && s.variableUnits).forEach(s => {
        const lv = Object.keys(s.levels || {});
        if (lv.includes((Config.getException(tz).subjectLevels || {})[s.id])) return;
        const hits = lv.filter(l => {
          const others = new Set(lv.filter(x => x !== l).flatMap(x => (s.levels[x] || []).flatMap(c => c.codes)));
          const unique = (s.levels[l] || []).flatMap(c => c.codes).filter(code => !others.has(code));
          return unique.some(code => Store.bagrutBest(tz, [code]));
        });
        if (hits.length > 1) reasons.push(`רמות יח"ל מעורבות ב${s.name} (${hits.join('/')})`);
        const lc = levelChoice(tz, s);
        if (lc.groupLevelConflict) reasons.push(`שיבוץ לקבוצות ברמות יח"ל שונות ב${s.name} (${lc.groupLevelConflict.join('/')})`);
      });
    }

    if (det.flagMissingInternal !== false) {
      const c = ctx || buildCtx(t, DEFAULT_OPTS);
      const subs = subjects || rules.coreSubjects.filter(s => s.enabled !== false).map(s => subjectComps(tz, s, c));
      subs.forEach(s => {
        const external = s.comps.some(x => x.state === 'num');
        const missingInternal = s.comps.some(x => x.state === 'missing' && x.due && x.internal);
        if (external && missingInternal) reasons.push(`ציון חיצוני ללא רכיב בית-ספרי ב${s.name}`);
      });
    }
    return { isPotentialException: reasons.length > 0, reason: reasons.join(' · '), reasons };
  }

  /**
   * סמלי שאלון זרים: ניסיונות בגרות שדווחו לחניך ואינם מוגדרים בפרופיל השכבה שלו ברמת היח"ל שלו.
   * סיבות: immigrant (שאלון עולים / מותאם), other-level (סמל של רמת יח"ל אחרת באותו מקצוע),
   * other-cohort (סמל שמוגדר רק בפרופיל של מחזור אחר), unlisted-code (סמל שאינו מוכר בכללים או בקטלוג).
   * שאלונים שאינם חלק מדרישות הזכאות (חינוך תעבורתי, 700181) אינם נחשבים זרים.
   * פונקציה טהורה: קוראת בלבד, אינה משנה את הצפי.
   */
  function detectForeignCodes(tz, ctx) {
    const attempts = Store.attemptsOf(tz);
    if (!attempts.length) return [];
    const rules = ctx.rules;
    const codesOf = list => activeOnly(list).flatMap(c => (c.codes || []).map(String));
    const core = activeOnly(rules.coreSubjects);
    const expected = new Set();
    const otherLevel = new Map();
    core.forEach(s => {
      if (!s.variableUnits) { codesOf(s.components).forEach(c => expected.add(c)); return; }
      const own = String(detectLevel(tz, s));
      codesOf(s.levels && s.levels[own]).forEach(c => expected.add(c));
      Object.keys(s.levels || {}).filter(l => l !== own).forEach(l => codesOf(s.levels[l]).forEach(c => {
        const e = otherLevel.get(c) || { s, levels: [] };
        e.levels.push(l);
        otherLevel.set(c, e);
      }));
    });
    activeOnly(rules.majors).forEach(m => majorCodesOf(m).forEach(c => expected.add(c)));
    activeOnly(rules.internals).forEach(i => (i.codes || []).forEach(c => expected.add(String(c))));

    const ownCohort = Config.getCohortIdForGrade(ctx.gradeKey);
    const otherCohort = new Map();
    Object.values(Config.getCohortProfiles()).filter(p => p.id !== ownCohort).forEach(p => {
      const add = (codes, item) => codes.forEach(c => { if (!otherCohort.has(c)) otherCohort.set(c, { subjectId: item.id, subject: item.name, cohort: p.name }); });
      activeOnly(p.rules.coreSubjects).forEach(s => [...(s.components || []), ...Object.values(s.levels || {}).flat()].forEach(c => add((c.codes || []).map(String), s)));
      activeOnly(p.rules.majors).forEach(m => add(majorCodesOf(m), m));
      activeOnly(p.rules.internals).forEach(i => add((i.codes || []).map(String), i));
    });
    const immigrant = immigrantCodeSet(rules);

    const found = new Map();
    attempts.forEach(a => {
      const code = String(a.code);
      if (expected.has(code) || isNonBagrut(a)) return;
      const bySubject = core.find(s => Util.matchKeywords(a.subject, s.keywords));
      let hit = null;
      if (immigrant.has(code)) hit = { reason: 'immigrant', subjectId: bySubject ? bySubject.id : '', subject: bySubject ? bySubject.name : '' };
      else if (otherLevel.has(code)) { const e = otherLevel.get(code); hit = { reason: 'other-level', subjectId: e.s.id, subject: e.s.name, level: e.levels.join('/') }; }
      else if (otherCohort.has(code)) { const e = otherCohort.get(code); hit = { reason: 'other-cohort', subjectId: e.subjectId, subject: e.subject, cohort: e.cohort }; }
      else if (!(rules.questionnaires || {})[code]) hit = { reason: 'unlisted-code', subjectId: bySubject ? bySubject.id : '', subject: bySubject ? bySubject.name : a.subject || '' };
      else hit = { reason: 'disabled-or-unmapped', subjectId: bySubject ? bySubject.id : '', subject: bySubject ? bySubject.name : ((rules.questionnaires || {})[code].name || a.subject || '') };
      if (!hit) return;
      const kind = (a.cls && a.cls.kind) || 'none', num = kind === 'num' ? a.cls.num : null;
      const prev = found.get(code);
      if (!prev) found.set(code, { code, ...hit, grade: num, status: kind, moed: a.moed || '' });
      else if (num != null && (prev.grade == null || num > prev.grade)) Object.assign(prev, { grade: num, status: kind, moed: a.moed || '' });
    });
    return [...found.values()].sort((x, y) => x.code.localeCompare(y.code));
  }

  /** חתימת מבנה המקצוע: רכיבים, סמלי שאלון ומשקלים – זהה בין שני מחזורים אינו מצדיק הערה מייעצת */
  function subjectSignature(tz, subj, rules) {
    return Config.withRules(rules, () => {
      const { comps } = componentsOf(tz, subj);
      return comps.map(c => (c.codes || []).map(String).sort().join('/') + ':' + Number(c.weight)).join('|');
    });
  }

  /**
   * הערה מייעצת בלבד: מקצוע ליבה שהחניך נכשל / חסר בו לפי מחזור שכבתו, אך ציוניו בפועל עומדים בדרישות לפי מחזור אחר
   * (ציון >= ציון עובר וכל שאלוני המקצוע במחזור האחר קיימים). אינה משנה את סטטוס הזכאות – ההכרעה נשארת למרכזת.
   */
  function advisoryHints(tz, ctx, subjects) {
    const own = Config.getCohortIdForGrade(ctx.gradeKey);
    const weak = subjects.filter(s => ['fail', 'severe', 'missing', 'await'].includes(s.status));
    const out = [];
    weak.forEach(s => Object.values(Config.getCohortProfiles()).forEach(p => {
      if (p.id === own) return;
      const subj = (p.rules.coreSubjects || []).find(x => x.id === s.id && x.enabled !== false);
      if (!subj) return;
      const ownSubj = (ctx.rules.coreSubjects || []).find(x => x.id === s.id);
      if (ownSubj && subjectSignature(tz, ownSubj, ctx.rules) === subjectSignature(tz, subj, p.rules)) return;
      if (!passesUnder(tz, subj, p.rules)) return;
      out.push({ subject: s.name, subjectId: s.id, cohortId: p.id, cohortName: p.name, text: `לבדיקה: עומד בדרישות ${s.name} לפי ${p.name}` });
    }));
    return out;
  }

  /**
   * האם המקצוע עומד בדרישות לפי כללי מחזור אחר. מחמיר: כל רכיב חייב ציון / "עובר" תקף, בלי ניסיון כושל או חסם;
   * רכיב מספרי דורש משקל חיובי; רכיב "עובר" דורש משקל תקין (משקל 0 מותר רק ברכיב פנימי או במקצוע בן רכיב יחיד).
   */
  function passesUnder(tz, subj, rules) {
    return Config.withRules(rules, () => {
      const { comps } = componentsOf(tz, subj);
      if (!comps.length) return false;
      let numSum = 0, numW = 0, nPass = 0;
      for (const c of comps) {
        const b = bestResult(tz, c.codes), weight = Number(c.weight);
        if (!b || b.kind === 'none' || b.block || b.kind === 'fail' || b.exempt) return false;
        if (b.kind === 'num') {
          if (!Number.isFinite(weight) || weight <= 0 || !Number.isFinite(b.num)) return false;
          numSum += b.num * weight; numW += weight;
        } else if (b.kind === 'pass') {
          if (!Number.isFinite(weight) || weight < 0) return false;
          if (weight === 0 && !isInternalComp(c, comps) && comps.length > 1) return false;
          nPass++;
        } else return false;
      }
      if (numW > 0) return Math.round(numSum / numW) >= (Number(rules.passGrade) || 55);
      return nPass === comps.length;
    });
  }

  /** הקשר עובדתי להערכה: כללי המחזור, דרגת השכבה ודגלי הקלט (מצב תעודה סופית / צפי מותאם, סימולטור) */
  function buildCtx(t, opts) {
    const rules = Config.rules();
    const mode = t.gradeKey === 'יב' || opts.fullMode ? 'full' : 'ontrack';
    const rank = gradeRank(t.gradeKey);
    return {
      mode, rules, ord: rank, rank, gradeKey: t.gradeKey, useCurrent: opts.useCurrent,
      ignoreInternals: opts.ignoreInternals, hasGroups: Store.loaded.groups || Store.loaded.grades,
      sim100: t.gradeKey === 'יב' && !!opts.fullMode && !!opts.sim100,
      useVault30: !!opts.useVault30,
      /* fullMode = "מצב תעודה סופית": כל השאלונים נדרשים; אחרת צפי מותאם לשלב בשנה לפי מה שהשכבה כבר נבחנה בו */
      strict: !!opts.fullMode, adaptive: !opts.fullMode
    };
  }

  /**
   * ריכוז עובדות החניך לשימוש משותף של כל מנועי המדיניות (bagrutPolicies.js):
   * הקשר עובדתי, ההכרעה הידנית הרשומה, ומאחזרי גילוי אובייקטיבי בהקשר החניך.
   * המאחזרים עצלניים כדי לשמר אחד-לאחד את סדר ותנאי החישוב של המנוע המקורי.
   * חייב להיקרא בתוך Config.withRulesForGrade של שכבת החניך (באחריות BagrutEngine).
   */
  function buildStudentFacts(tz, t, opts) {
    const ctx = buildCtx(t, opts);
    return {
      tz, trainee: t, opts, ctx,
      /* עובדות רישום */
      exception: Config.getException(tz),
      bagrutLoaded: Store.loaded.bagrut,
      /* גילוי אובייקטיבי בהקשר החניך */
      foreignCodes: () => detectForeignCodes(tz, ctx),
      potentialException: subjects => detectPotentialException(tz, ctx, subjects),
      advisoryHints: subjects => advisoryHints(tz, ctx, subjects),
      countUnits: (subjects, major) => countUnits(subjects, major)
    };
  }

  /**
   * שם מגמה קצר לתצוגה בטבלאות: החלק הראשון לפני לוכסן.
   */
  function shortMajorName(name) {
    return String(name || '').split('/')[0].trim();
  }

  /**
   * בניית אינדקס סמלי שאלונים לפי עדשות (core / math / english / majors) מתוך כללי המחזור.
   */
  function buildTrackingCatalog(rules) {
    const byCode = new Map();
    const coreList = activeOnly(rules.coreSubjects);
    const register = (codeRaw, info) => {
      const code = Util.normQuestionnaireCode(codeRaw);
      if (!code) return;
      const primaryCode = Util.normQuestionnaireCode(info.primaryCode || code) || code;
      const altCodes = [...new Set((info.altCodes && info.altCodes.length ? info.altCodes : [code]).map(Util.normQuestionnaireCode).filter(Boolean))];
      const prev = byCode.get(code);
      if (!prev) {
        byCode.set(code, {
          ...info,
          primaryCode,
          altCodes,
          isAlternative: code !== primaryCode,
          levels: info.level ? [info.level] : []
        });
        return;
      }
      if (info.level && !prev.levels.includes(info.level)) prev.levels.push(info.level);
      if (info.isInternal30) prev.isInternal30 = true;
      altCodes.forEach(c => { if (!prev.altCodes.includes(c)) prev.altCodes.push(c); });
    };

    coreList.forEach(s => {
      const lens = s.id === 'math' ? 'math' : s.id === 'english' ? 'english' : 'core';
      if (s.variableUnits) {
        const levelKeys = Object.keys(s.levels || {}).sort((a, b) => Number(a) - Number(b));
        let orderIdx = 0;
        const primaryOrder = new Map();
        levelKeys.forEach(lv => {
          const active = activeOnly(s.levels[lv]);
          active.forEach(c => {
            const internal = isInternalComp(c, active);
            const normCodes = [...new Set((c.codes || []).map(Util.normQuestionnaireCode).filter(Boolean))];
            const primaryCode = normCodes[0] || '';
            if (primaryCode && !primaryOrder.has(primaryCode)) {
              primaryOrder.set(primaryCode, { orderIndex: orderIdx++, firstLevel: String(lv) });
            }
            const ord = primaryOrder.get(primaryCode) || { orderIndex: orderIdx, firstLevel: String(lv) };
            normCodes.forEach(code => register(code, {
              lens, subjectId: s.id, subjectShort: s.name, level: String(lv), isInternal30: internal,
              primaryCode, altCodes: normCodes, orderIndex: ord.orderIndex, firstLevel: ord.firstLevel
            }));
          });
        });
      } else {
        const active = activeOnly(s.components);
        active.forEach(c => {
          const internal = isInternalComp(c, active);
          const normCodes = [...new Set((c.codes || []).map(Util.normQuestionnaireCode).filter(Boolean))];
          const primaryCode = normCodes[0] || '';
          normCodes.forEach(code => register(code, {
            lens, subjectId: s.id, subjectShort: s.name, level: null, isInternal30: internal,
            primaryCode, altCodes: normCodes
          }));
        });
      }
    });

    activeOnly(rules.majors).filter(m => m.id !== 'english').forEach(m => {
      const shortName = shortMajorName(m.name);
      const comps = majorComponentsOf(m);
      if (comps) {
        comps.forEach(comp => {
          const isInt = isInternalComp(comp, comps);
          (comp.codes || []).forEach(codeRaw => {
            const code = Util.normQuestionnaireCode(codeRaw);
            if (!code) return;
            const q = (rules.questionnaires || {})[code];
            const internal = typeof comp.internal === 'boolean' ? comp.internal
              : (isInt || !!(q && /הערכה חלופית|בית[\s\-־]?ספרי|פנימי|ביוחקר/.test(q.name || '')));
            register(code, {
              lens: 'majors', subjectId: m.id, subjectShort: shortName,
              majorId: m.id, majorName: shortName, level: null, isInternal30: internal,
              primaryCode: code, altCodes: [code]
            });
          });
        });
        return;
      }
      (m.codes || []).forEach(codeRaw => {
        const code = Util.normQuestionnaireCode(codeRaw);
        const q = (rules.questionnaires || {})[code];
        const internal = !!(q && /הערכה חלופית|בית[\s\-־]?ספרי|פנימי|ביוחקר/.test(q.name || ''));
        register(code, {
          lens: 'majors', subjectId: m.id, subjectShort: shortName,
          majorId: m.id, majorName: shortName, level: null, isInternal30: internal,
          primaryCode: code, altCodes: [code]
        });
      });
    });

    return byCode;
  }

  function formatLevelBadge(levels) {
    const sorted = [...new Set((levels || []).map(String).filter(Boolean))].sort((a, b) => Number(a) - Number(b));
    if (!sorted.length) return '';
    if (sorted.length === 1) return `${sorted[0]} יח׳`;
    return `${sorted[0]}–${sorted[sorted.length - 1]} יח׳`;
  }

  /**
   * רשימת שאלונים מסודרת ודטרמיניסטית למקצוע מרובה-יח"ל (אנגלית / מתמטיקה) לפי סדר 3 ← 4 ← 5 בכללי המחזור.
   */
  function orderedLevelSpecs(subjectDef, rules, targetLevel = 'all') {
    if (!subjectDef || !subjectDef.variableUnits || !subjectDef.levels) return [];
    const levelsMap = subjectDef.levels;
    const allLevelKeys = Object.keys(levelsMap).sort((a, b) => Number(a) - Number(b));
    const levelsByPrimary = new Map();
    const firstLevelByPrimary = new Map();
    const allOrdered = [];
    const seenAll = new Set();

    allLevelKeys.forEach(lv => {
      const active = activeOnly(levelsMap[lv]);
      active.forEach(c => {
        const codes = [...new Set((c.codes || []).map(Util.normQuestionnaireCode).filter(Boolean))];
        if (!codes.length) return;
        const primary = codes[0];
        const isInt = isInternalComp(c, active);
        if (!levelsByPrimary.has(primary)) levelsByPrimary.set(primary, []);
        const lvs = levelsByPrimary.get(primary);
        if (!lvs.includes(String(lv))) lvs.push(String(lv));
        if (!firstLevelByPrimary.has(primary)) firstLevelByPrimary.set(primary, String(lv));
        if (!seenAll.has(primary)) {
          seenAll.add(primary);
          allOrdered.push({ primaryCode: primary, altCodes: codes.slice(), isInternal30: isInt });
        } else {
          const prev = allOrdered.find(x => x.primaryCode === primary);
          if (prev) {
            codes.forEach(code => { if (!prev.altCodes.includes(code)) prev.altCodes.push(code); });
            if (isInt) prev.isInternal30 = true;
          }
        }
      });
    });

    if (targetLevel && targetLevel !== 'all' && levelsMap[String(targetLevel)]) {
      const lv = String(targetLevel);
      const active = activeOnly(levelsMap[lv]);
      const out = [];
      const seen = new Set();
      active.forEach((c, idx) => {
        const codes = [...new Set((c.codes || []).map(Util.normQuestionnaireCode).filter(Boolean))];
        if (!codes.length) return;
        const primary = codes[0];
        if (seen.has(primary)) return;
        seen.add(primary);
        const lvs = levelsByPrimary.get(primary) || [lv];
        out.push({
          primaryCode: primary,
          altCodes: codes,
          isInternal30: isInternalComp(c, active),
          levels: lvs.slice(),
          firstLevel: lv,
          levelBadge: '',
          levelStart: false,
          orderIndex: idx
        });
      });
      return out;
    }

    let prevFirstLevel = '';
    return allOrdered.map((entry, idx) => {
      const lvs = levelsByPrimary.get(entry.primaryCode) || [];
      const firstLevel = firstLevelByPrimary.get(entry.primaryCode) || '';
      const levelStart = idx > 0 && !!firstLevel && firstLevel !== prevFirstLevel;
      prevFirstLevel = firstLevel;
      return {
        ...entry,
        levels: lvs.slice(),
        firstLevel,
        levelBadge: formatLevelBadge(lvs),
        levelStart,
        orderIndex: idx
      };
    });
  }

  function formatCodeLabel(code, meta, rules, fallbackSubject = '') {
    let subject = meta ? meta.subjectShort : '';
    let isInternal30 = meta ? !!meta.isInternal30 : false;
    if (!subject) {
      const q = (rules.questionnaires || {})[code];
      if (q && q.name) {
        subject = String(q.name).split(/\s*[–—-]\s*/)[0].replace(/\s*\d+\s*יח["״׳']?ל.*$/, '').trim();
        isInternal30 = /הערכה חלופית|בית[\s\-־]?ספרי|פנימי/.test(q.name);
      }
    }
    if (!subject && fallbackSubject) {
      subject = shortMajorName(fallbackSubject).replace(/\s*\([^)]*\)\s*$/, '').trim();
    }
    const base = subject ? `${subject} ${code}` : `שאלון ${code}`;
    return isInternal30 ? `${base} 30%` : base;
  }

  /**
   * פורמטר עקבי לשם שאלון קצר: שם מקצוע קצר + סמל שאלון + תגית 30% אם פנימי.
   */
  function shortCodeLabel(codeRaw, rules = Config.rules(), fallbackSubject = '') {
    const code = Util.normQuestionnaireCode(codeRaw);
    if (!code) return '';
    const r = rules || Config.rules();
    return formatCodeLabel(code, buildTrackingCatalog(r).get(code), r, fallbackSubject);
  }

  /**
   * תיאור תפקיד קצר לשאלון (להצגה מתחת לכותרת המקצוע בלי לחזור על שם המקצוע).
   */
  function shortCodeRole(codeRaw, meta, rules) {
    const code = Util.normQuestionnaireCode(codeRaw);
    if (!code) return '';
    const r = rules || Config.rules();
    if (immigrantCodeSet(r).has(code)) return 'עולים';
    const q = (r.questionnaires || {})[code];
    const qName = q && q.name ? String(q.name) : '';
    const isInt = meta ? !!meta.isInternal30 : /הערכה חלופית|בית[\s\-־]?ספרי|פנימי/.test(qName);
    if (isInt) {
      if (/תלקיט/.test(qName)) return 'תלקיט';
      if (/ביוחקר/.test(qName)) return 'ביוחקר 30%';
      return '30%';
    }
    if (!qName) return '';
    const dash = qName.split(/\s*[–—-]\s*/);
    const tail = dash.length > 1 ? dash.slice(1).join(' – ').trim() : '';
    if (!tail) return '';
    const sh = tail.match(/שאלון\s+([א-ת])(?![א-ת])/);
    if (sh) return `שאלון ${sh[1]}׳`;
    if (/בעל[\s-]?פה/.test(tail)) return 'בעל פה';
    if (/בכתב/.test(tail) && !/עבודת גמר/.test(tail)) return 'בכתב';
    if (/עבודת גמר/.test(tail)) return /פרזנטציה/.test(tail) ? 'פרזנטציה' : 'עבודת גמר';
    if (/פרויקט/.test(tail)) return 'פרויקט';
    if (/מתוקשבת/.test(tail)) return 'מתוקשבת';
    const cleaned = tail.replace(/\s*\(\d+%\)\s*/g, '').replace(/^בחינה(?:\s+חיצונית)?\s*$/, '').trim();
    return cleaned.length > 16 ? cleaned.slice(0, 15).trim() + '…' : cleaned;
  }

  /**
   * בחירת הניסיון המיטבי עבור סמל שאלון יחיד (תוך העדפת ציון סופי גולמי ממשו״ב על פני ניסיון חלקי/מחושב),
   * ושמירת פרטי הגשה / בחינה / סופי / מועד הגולמיים להצגה ישירה ללא חישובים.
   */
  function pickBestAttempt(attempts) {
    const rankOf = a => {
      if (!a) return -1;
      const hasRawFinal = !a.derived && String(a.final || '').trim() !== '';
      const c = a.cls || { kind: 'none' };
      if (hasRawFinal) {
        if (c.exempt) return 5;
        if (c.kind === 'num') return 7;
        if (c.kind === 'pass') return 6;
        if (c.kind === 'fail') return 4;
      }
      if (a.derived && c.kind === 'num') return 3;
      if (a.partial) return 2;
      if (c.kind === 'fail') return 1;
      return 0;
    };
    const scoreOf = a => {
      if (!a) return -1;
      const fin = !a.derived ? Util.parseScore(a.final) : null;
      if (fin != null) return fin;
      const ex = Util.parseScore(a.exam);
      if (ex != null) return ex;
      const sub = Util.parseScore(a.submission);
      return sub != null ? sub : -1;
    };
    let best = null, bestRank = -1, bestNum = -1;
    (attempts || []).forEach(a => {
      const r = rankOf(a);
      const n = scoreOf(a);
      if (!best || r > bestRank || (r === bestRank && n > bestNum)) {
        best = a; bestRank = r; bestNum = n;
      }
    });
    return best;
  }

  /**
   * אוסף נתוני בגרות טהור למסך "מעקב ורמזור" לפי עדשות (ליבה / מתמטיקה / אנגלית / מגמות / נוספים),
   * ללא הרצת BagrutEngine.evaluate או BagrutPolicies וללא נפילה לברירת מחדל של 4 יח"ל.
   */
  function trackingBagrutSnapshot(gradeKey, trainees) {
    const list = Array.isArray(trainees) ? trainees : [];
    const effectiveGrade = gradeKey && gradeKey !== 'all' ? gradeKey
      : (list.length && new Set(list.map(t => t.gradeKey).filter(Boolean)).size === 1 ? list[0].gradeKey : 'יב');
    const catalogCache = new Map();
    const catalogFor = (gKey, rules) => {
      if (!catalogCache.has(gKey)) catalogCache.set(gKey, buildTrackingCatalog(rules));
      return catalogCache.get(gKey);
    };

    const byTz = new Map();
    const mathLevelsSet = new Set();
    const englishLevelsSet = new Set();
    const majorCounts = new Map();
    let hasAnyBagrut = false;

    const processTrainee = t => {
      const tGrade = t.gradeKey || effectiveGrade;
      Config.withRulesForGrade(tGrade, () => {
        const rules = Config.rules();
        const cat = catalogFor(tGrade, rules);
        const coreList = activeOnly(rules.coreSubjects);
        const mathDef = coreList.find(s => s.id === 'math');
        const engDef = coreList.find(s => s.id === 'english');
        const majorsList = activeOnly(rules.majors).filter(m => m.id !== 'english');
        const requiredUnits = (rules.gates && rules.gates.major && rules.gates.major.requiredUnits) || 5;

        const activeGroups = Store.groupsOf(t.tz).filter(g => g && g.inFile === true);
        const mathGroups = mathDef ? activeGroups.filter(g => Util.matchKeywords(g.subject, mathDef.keywords)) : [];
        const englishGroups = engDef ? activeGroups.filter(g => Util.matchKeywords(g.subject, engDef.keywords)) : [];
        const mathLevels = [...new Set(mathGroups.map(g => (g.units ? String(g.units) : '')).filter(Boolean))].sort();
        const englishLevels = [...new Set(englishGroups.map(g => (g.units ? String(g.units) : '')).filter(Boolean))].sort();
        mathLevels.forEach(lv => mathLevelsSet.add(lv));
        englishLevels.forEach(lv => englishLevelsSet.add(lv));

        const activeMajorMap = new Map();
        const addMajor = (m, g) => {
          const shortName = shortMajorName(m.name);
          const entry = activeMajorMap.get(m.id) || { id: m.id, name: m.name, shortName, groupIds: [], teachers: [] };
          if (g && g.groupId && !entry.groupIds.includes(g.groupId)) entry.groupIds.push(g.groupId);
          if (g && g.teacher && !entry.teachers.includes(g.teacher)) entry.teachers.push(g.teacher);
          activeMajorMap.set(m.id, entry);
        };
        activeGroups.forEach(g => {
          const m = typeof GroupAnalyzer !== 'undefined' && typeof GroupAnalyzer.majorOf === 'function'
            ? GroupAnalyzer.majorOf(g)
            : majorsList.find(x => Util.matchKeywords(g.subject, x.keywords) && !(g.units && +g.units < requiredUnits));
          if (m && m.id !== 'english') addMajor(m, g);
        });
        majorsList.forEach(m => {
          if (!activeMajorMap.has(m.id) && enrolledInMajor(t.tz, m, requiredUnits)) addMajor(m, null);
        });
        const activeMajors = [...activeMajorMap.values()];
        activeMajors.forEach(m => {
          const prev = majorCounts.get(m.id) || { id: m.id, name: m.name, shortName: m.shortName, count: 0, scoredCount: 0 };
          prev.count++;
          majorCounts.set(m.id, prev);
        });

        const groupedAttempts = new Map();
        Store.attemptsOf(t.tz).forEach(a => {
          if (isNonBagrut(a)) return;
          const code = Util.normQuestionnaireCode(a.code);
          if (!code) return;
          if (!groupedAttempts.has(code)) groupedAttempts.set(code, []);
          groupedAttempts.get(code).push(a);
        });

        const core = [], math = [], english = [], majors = [], extra = [];
        const byCode = new Map();
        const majorAttemptsByMajor = new Map();
        const immSet = immigrantCodeSet(rules);

        groupedAttempts.forEach((attempts, code) => {
          const best = pickBestAttempt(attempts);
          if (!best) return;
          const cls = best.cls || { kind: 'none' };
          const hasValue = cls.kind !== 'none' || !!best.partial;
          if (!hasValue) return;
          hasAnyBagrut = true;
          const meta = cat.get(code);
          const primaryCode = meta && meta.primaryCode ? meta.primaryCode : code;
          const primaryMeta = cat.get(primaryCode) || meta;
          const isAlternative = primaryCode !== code;
          const subjectShort = meta ? meta.subjectShort
            : (best.subject ? shortMajorName(best.subject).replace(/\s*\([^)]*\)\s*$/, '').trim() : '');
          const isInternal30 = meta ? !!meta.isInternal30 : false;
          const qEntry = (rules.questionnaires || {})[code];
          const primaryQEntry = (rules.questionnaires || {})[primaryCode];
          const qName = (qEntry && qEntry.name) || best.subject || '';
          const altLabel = isAlternative
            ? (immSet.has(code) ? 'עולים' : /מותאם/.test(qName) ? 'מותאם' : code)
            : '';
          const rawFinal = best.derived ? '' : String(best.final || '').trim();
          const rawSub = String(best.submission || '').trim();
          const rawExam = String(best.exam || '').trim();
          const item = {
            code,
            primaryCode,
            altCodes: meta && meta.altCodes ? meta.altCodes.slice() : [code],
            isAlternative,
            altLabel,
            subjectShort,
            shortLabel: formatCodeLabel(code, meta, rules, best.subject),
            primaryShortLabel: formatCodeLabel(primaryCode, primaryMeta, rules, best.subject),
            roleLabel: shortCodeRole(code, meta, rules),
            primaryRoleLabel: shortCodeRole(primaryCode, primaryMeta, rules),
            fullName: qName,
            primaryFullName: (primaryQEntry && primaryQEntry.name) || qName,
            isInternal30,
            final: rawFinal,
            submission: rawSub,
            exam: rawExam,
            moed: best.moed || '',
            cls,
            shown: rawFinal || rawExam || rawSub || '',
            partial: best.partial || '',
            derived: !!best.derived,
            lens: meta ? meta.lens : 'extra',
            subjectId: meta ? meta.subjectId : null,
            majorId: meta && meta.majorId ? meta.majorId : null,
            majorName: meta && meta.majorName ? meta.majorName : null,
            levels: meta && meta.levels ? meta.levels.slice() : []
          };
          byCode.set(code, item);
          if (item.lens === 'core') core.push(item);
          else if (item.lens === 'math') math.push(item);
          else if (item.lens === 'english') english.push(item);
          else if (item.lens === 'majors') {
            majors.push(item);
            if (item.majorId) {
              const firstForStudent = !majorAttemptsByMajor.has(item.majorId);
              if (firstForStudent) majorAttemptsByMajor.set(item.majorId, []);
              majorAttemptsByMajor.get(item.majorId).push(item);
              const mc = majorCounts.get(item.majorId) || { id: item.majorId, name: item.majorName, shortName: item.majorName, count: 0, scoredCount: 0 };
              if (firstForStudent) mc.scoredCount++;
              majorCounts.set(item.majorId, mc);
            }
          } else {
            extra.push(item);
          }
        });

        const consolidateByPrimary = items => {
          const grouped = new Map();
          items.forEach(item => {
            const key = item.primaryCode || item.code;
            if (!grouped.has(key)) grouped.set(key, []);
            grouped.get(key).push(item);
          });
          return [...grouped.values()].map(arr => arr.length === 1 ? arr[0] : pickBestAttempt(arr)).filter(Boolean);
        };

        byTz.set(t.tz, {
          tz: t.tz,
          core: consolidateByPrimary(core),
          math: consolidateByPrimary(math),
          english: consolidateByPrimary(english),
          majors, extra, byCode,
          mathGroups: mathGroups.map(g => ({ groupId: g.groupId, subject: g.subject, teacher: g.teacher || '', units: g.units ? String(g.units) : '' })),
          englishGroups: englishGroups.map(g => ({ groupId: g.groupId, subject: g.subject, teacher: g.teacher || '', units: g.units ? String(g.units) : '' })),
          mathLevel: mathLevels.length === 1 ? mathLevels[0] : null,
          mathLevels,
          englishLevel: englishLevels.length === 1 ? englishLevels[0] : null,
          englishLevels,
          dupMath: mathGroups.length >= 2 ? mathGroups.length : 0,
          dupEnglish: englishGroups.length >= 2 ? englishGroups.length : 0,
          activeMajors,
          majorAttemptsByMajor
        });
      });
    };

    list.forEach(processTrainee);

    return {
      gradeKey: effectiveGrade,
      hasAnyBagrut,
      trainees: byTz,
      availableMathLevels: [...mathLevelsSet].sort((a, b) => Number(a) - Number(b)),
      availableEnglishLevels: [...englishLevelsSet].sort((a, b) => Number(a) - Number(b)),
      availableMajors: [...majorCounts.values()].sort((a, b) => b.count - a.count || a.shortName.localeCompare(b.shortName, 'he'))
    };
  }

  return {
    DEFAULT_OPTS, COHORT_MIN_PCT, COHORT_MAJOR_PCT,
    activeOnly, validRank, gradeRank, codeOfComp, compOrd, resolveTiming, timingClass,
    cohortOf, levelScope, enrolledInMajor, activeCohortQuestionnaires,
    detectLevel, levelChoice, detectGroupLevelConflicts, majorComponentsOf, majorCodesOf, componentsOf, isInternalComp, bestResult, resolveComp, currentInfo,
    groupsLoadedFor, scienceMajorCount, countUnits, immigrantCodeSet, immigrantReason, isNonBagrut,
    detectPotentialException, detectForeignCodes, subjectSignature, advisoryHints, passesUnder,
    buildCtx, buildStudentFacts,
    buildTrackingCatalog, orderedLevelSpecs, formatLevelBadge, pickBestAttempt, shortMajorName, shortCodeLabel, shortCodeRole, trackingBagrutSnapshot
  };
})();
