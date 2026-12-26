/* =====================================================================
   bagrutFacts.js – שכבת העובדות של מנוע הבגרות: קריאה טהורה ודטרמיניסטית של המציאות
   (מצבת, קובצי בגרות / קבוצות / סדין וכללי המחזור) ללא שום החלטת מדיניות.

   כאן אין tier, אין blockers ואין diagnostic – רק עובדות:
   תזמון רכיבים מול השכבה, ציונים ורמות יח"ל, שיבוצים, יחידות נצברות,
   וגילוי אובייקטיבי של שאלונים זרים / חשד למצב חריג.

   נצרך ע"י מנועי המדיניות (bagrutPolicies.js) דרך BagrutEngine (המעטפת).
   ===================================================================== */

const BagrutFacts = (() => {
  const DEFAULT_OPTS = { ignoreInternals: false, useCurrent: false, fullMode: true };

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

  const levelScope = (subj, level) => (subj.variableUnits ? { key: `${subj.id}@${level}`, test: tz => String(detectLevel(tz, subj)) === String(level) } : null);

  function enrolledInMajor(tz, m, requiredUnits) {
    const traineeMajor = Util.norm((Store.trainees.get(tz) || {}).majorName || '');
    const byName = !!traineeMajor && (m.majorNames || []).some(n => { const k = Util.norm(n); return k && traineeMajor.includes(k); });
    return byName || Store.groupsOf(tz).some(g => !g.reinforcement && Util.matchKeywords(g.subject, m.keywords) && !(g.units && +g.units < requiredUnits));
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

  /** ציון מספרי 1–4 בשאלון בגרות (שערים 1 ו-2) הוא ציון "חסם" לפי נוהל משרד החינוך */
  function isNumericBlockScore(num) {
    if (!Number.isFinite(num) || num <= 0) return false;
    const r = Math.round(num);
    return r >= 1 && r <= 4;
  }

  function bestResult(tz, codes, opts) {
    const b = Store.bagrutBest(tz, codes);
    if (!b) return null;
    if ((!opts || opts.numericBlock !== false) && b.kind === 'num' && isNumericBlockScore(b.num)) {
      return { kind: 'fail', block: true, code: b.code, blockScore: b.num };
    }
    return b;
  }

  /** זיהוי רמות יח"ל מעורבות במקצועות רב-רמתיים (שאלונים ייחודיים מ-2+ רמות שונות ללא בחירת רמה ידנית) */
  function detectMixedLevels(tz, rules = Config.rules()) {
    const out = [];
    const ex = Config.getException(tz);
    activeOnly((rules && rules.coreSubjects) || []).filter(s => s.variableUnits).forEach(s => {
      const lv = Object.keys(s.levels || {});
      if (lv.includes((ex.subjectLevels || {})[s.id])) return;
      const hits = lv.filter(l => {
        const others = new Set(lv.filter(x => x !== l).flatMap(x => (s.levels[x] || []).flatMap(c => c.codes)));
        const unique = (s.levels[l] || []).flatMap(c => c.codes).filter(code => !others.has(code));
        return unique.some(code => Store.bagrutBest(tz, [code]));
      });
      if (hits.length > 1) {
        out.push({
          subjectId: s.id,
          subject: s.name,
          levels: hits,
          text: `רמות יח"ל מעורבות ב${s.name} (${hits.join('/')})`
        });
      }
    });
    return out;
  }

  /** מאתר רשומת כספת 30% עבור רכיב פנימי יחיד של מקצוע ליבה חד-רמתי בלבד (לפי subj.id עם fallback לשם) */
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
    const entry = Vault30.get(tz, targetSubj) || Vault30.get(tz, targetSubj.name);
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
    const hasAttempt = !!(b && (b.kind !== 'none' || b.incomplete));
    const future = ord > ctx.rank && !hasAttempt;
    const due = hasAttempt || ord <= ctx.rank;
    const base = {
      codes: comp.codes, code, weight: Number(comp.weight) || 0, targetRank: ord,
      due, pending: !due, future, hasAttempt, internal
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
      return { ...base, state: 'missing', incompleteAttempt: true, ...(forecast ? { forecastNum: forecast.num, magenForecast: true, ...(forecast.magenFallback ? { magenFallback: true } : {}) } : {}) };
    }
    if ((!b || b.kind === 'none') && !(b && (b.block || b.incomplete))) {
      if (internal) {
        const vaultEntry = vault30EntryForComp(tz, comp, ctx, scope, subj);
        if (vaultEntry) {
          const conflictMeta = vaultEntry.hasConflict ? {
            vaultConflict: true,
            vaultConflictScores: Array.isArray(vaultEntry.conflictScores) ? vaultEntry.conflictScores.slice() : []
          } : {};
          if (isNumericBlockScore(vaultEntry.score)) {
            return {
              ...base,
              state: 'missing',
              failed: true,
              blocked: true,
              blockScore: vaultEntry.score,
              fromVault30: true,
              vaultNote: vaultEntry.note || '',
              ...conflictMeta
            };
          }
          return {
            ...base,
            state: 'num',
            num: vaultEntry.score,
            fromVault30: true,
            vaultNote: vaultEntry.note || '',
            ...conflictMeta
          };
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
  function scienceMajorCount(rules, majorCands) {
    const isScience = id => { const m = rules.majors.find(x => x.id === id); return !!(m && (m.science ?? SCIENCE_IDS.includes(id))); };
    return (majorCands || []).filter(c => isScience(c.id) && !c.failed && !c.blocked && !c.exempt && c.status === 'pass').length;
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
      detectMixedLevels(tz, rules).forEach(m => reasons.push(m.text));
      rules.coreSubjects.filter(s => s.enabled !== false && s.variableUnits).forEach(s => {
        const lv = Object.keys(s.levels || {});
        if (lv.includes((Config.getException(tz).subjectLevels || {})[s.id])) return;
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

  /** הקשר עובדתי להערכה: כללי המחזור, דרגת השכבה ודגלי הקלט (מצב תעודה סופית יחיד) */
  function buildCtx(t, opts = {}) {
    const rules = Config.rules();
    const rank = gradeRank(t.gradeKey);
    return {
      mode: 'full', rules, ord: rank, rank, gradeKey: t.gradeKey, useCurrent: !!opts.useCurrent,
      ignoreInternals: !!opts.ignoreInternals, hasGroups: Store.loaded.groups || Store.loaded.grades,
      sim100: t.gradeKey === 'יב' && !!opts.sim100,
      useVault30: !!opts.useVault30,
      strict: true
    };
  }

  /**
   * ריכוז עובדות החניך לשימוש משותף של מנוע התעודה הסופית (bagrutPolicies.js):
   * הקשר עובדתי, ההכרעה הידנית הרשומה, ומאחזרי גילוי אובייקטיבי בהקשר החניך.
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
   * תמונת מצב עובדתית של ציוני בגרות לסדין המשולב (combinedSheet.js) — ללא מנוע החלטות,
   * ללא tier, ללא blockers וללא חישוב זכאות.
   */
  function combinedSheetFacts(t, rulesArg, opts = {}) {
    if (!t || !t.tz) return null;
    const tz = t.tz;
    const targetRules = rulesArg || Config.rulesForGrade(t.gradeKey || 'יב');
    return Config.withRules(targetRules, () => {
      const rules = Config.rules();
      const passGrade = Number(rules.passGrade) || 55;
      const requiredUnits = (rules.gates && rules.gates.major && rules.gates.major.requiredUnits) || 5;
      const ctx = buildCtx(t, { useCurrent: false, ignoreInternals: false, sim100: !!opts.sim100, useVault30: !!opts.useVault30 });
      const ex = Config.getException(tz);

      const subjects = activeOnly(rules.coreSubjects).map(def => {
        const lc = def.variableUnits ? levelChoice(tz, def) : { level: def.units, source: '' };
        const rawComps = activeOnly(def.variableUnits ? (def.levels && def.levels[lc.level]) : def.components);
        const scope = levelScope(def, lc.level);
        const comps = rawComps.map(c => resolveComp(tz, c, ctx, rawComps, null, scope, def));
        let sum = 0, wSum = 0, nPass = 0, exempt = false, hasMissing = false, hasIncompleteAttempt = false, hasFailed = false;
        comps.forEach(r => {
          if (r.state === 'num') { sum += r.num * r.weight; wSum += r.weight; }
          else if (r.state === 'pass') nPass++;
          else if (r.state === 'exempt') exempt = true;
          else {
            hasMissing = true;
            if (r.incompleteAttempt) hasIncompleteAttempt = true;
            if (r.failed && !r.incompleteAttempt) hasFailed = true;
          }
        });
        const reported = comps.filter(c => c.state === 'num');
        const incomplete = (reported.length > 0 || nPass > 0 || hasIncompleteAttempt) && hasMissing && !exempt;
        const complete = comps.length > 0 && !hasMissing && !exempt;
        const final = complete && wSum > 0 ? sum / wSum : null;
        const allPass = complete && final == null && nPass > 0;
        return {
          id: def.id, name: def.name, variableUnits: !!def.variableUnits,
          units: lc.level, levelSource: lc.source || '',
          comps, final, adj: final, incomplete, allPass, exempt, failed: hasFailed
        };
      });

      const majors = [];
      activeOnly(rules.majors).filter(m => m.id !== 'english').forEach(m => {
        const enrolled = enrolledInMajor(tz, m, requiredUnits);
        const explicitComps = majorComponentsOf(m);
        const mandatoryDefs = explicitComps
          ? explicitComps.filter(comp => !comp.optional)
          : (m.codeMode === 'any' ? [m.codes] : (m.codes || []).map(code => [code])).map((codes, idx) => ({
              id: `part_${idx + 1}`, name: m.name, codes,
              weight: Number(m.weights && m.weights[codes[0]]) || 1,
              internal: false, expectedGrade: m.expectedGrade
            }));
        const optionalDefs = explicitComps
          ? explicitComps.filter(comp => comp.optional === true && Number(comp.extraUnits) > 0)
          : [];

        const evalPart = (comp, isOptional) => {
          const codes = (comp.codes || []).map(String).filter(Boolean);
          const b = bestResult(tz, codes);
          const w = Number(comp.weight);
          const num = b && b.kind === 'num' ? b.num : null;
          const pass = !!(b && b.kind === 'pass' && !b.exempt);
          const exempt = !!(b && b.exempt);
          const fail = !!(b && b.kind === 'fail');
          const block = !!(b && b.block);
          const incompleteAttempt = !!(b && b.incomplete);
          const state = num != null ? 'num' : exempt ? 'exempt' : pass ? 'pass' : 'missing';
          return {
            id: comp.id || codes[0] || '', name: comp.name || '', codes,
            code: (b && b.code) || codes[0] || '',
            w: w > 0 ? w : 0, weight: w > 0 ? w : 0,
            internal: !!comp.internal, optional: !!isOptional,
            extraUnits: isOptional ? (Number(comp.extraUnits) || 0) : 0,
            num, pass, exempt, failed: fail, blocked: block, incompleteAttempt, state,
            passed: pass || (num != null && Math.round(num) >= passGrade)
          };
        };

        const parts = mandatoryDefs.map(comp => evalPart(comp, false));
        const extParts = optionalDefs.map(comp => evalPart(comp, true));
        const hasAnyAttempt = parts.some(p => p.num != null || p.pass || p.exempt || p.failed || p.blocked || p.incompleteAttempt)
          || extParts.some(p => p.num != null || p.pass || p.exempt || p.failed || p.blocked || p.incompleteAttempt);
        if (!enrolled && !hasAnyAttempt) return;

        const nums = parts.filter(p => p.num != null);
        const passes = parts.filter(p => p.num == null && p.pass);
        const exempt = parts.some(p => p.exempt);
        const blocked = parts.find(p => p.blocked && p.num == null && !p.pass);
        const complete = parts.length > 0 && parts.every(p => p.num != null || p.pass);
        const sumW = list => list.reduce((a, p) => a + (p.w > 0 ? p.w : 1), 0);
        let final = null;
        if (complete && nums.length) {
          const wNums = sumW(nums);
          final = wNums > 0 ? nums.reduce((a, p) => a + p.num * (p.w > 0 ? p.w : 1), 0) / wNums : null;
        }
        const status = exempt ? 'exempt'
          : (final != null ? (Math.round(final) >= passGrade ? 'pass' : 'fail')
            : (complete && passes.length ? 'pass' : (parts.some(p => p.failed && p.num == null && !p.pass) ? 'fail' : 'nodata')));
        const baseUnits = Number(m.units) || requiredUnits;
        const extraUnits = (complete && status === 'pass' && !exempt && extParts.length)
          ? extParts.filter(p => p.passed).reduce((acc, p) => acc + p.extraUnits, 0) : 0;

        majors.push({
          id: m.id, name: m.name, baseUnits, extraUnits, units: baseUnits + extraUnits,
          complete, exempt, enrolled, bagrutPass: passes.length > 0,
          failed: parts.some(p => p.failed && p.num == null && !p.pass),
          blocked: blocked ? blocked.codes[0] : '',
          final, grade: final, adj: final, status,
          comps: [...parts, ...extParts].map(p => ({
            id: p.id, name: p.name, codes: p.codes, code: p.code, weight: p.weight,
            internal: p.internal, optional: p.optional, extraUnits: p.extraUnits,
            state: p.state, num: p.num, failed: p.failed, blocked: p.blocked, incompleteAttempt: p.incompleteAttempt
          }))
        });
      });

      const scienceMajors = scienceMajorCount(rules, majors.filter(c => Number(c.units) >= requiredUnits));
      const internals = activeOnly(rules.internals).map(it => {
        const b = bestResult(tz, it.codes, { numericBlock: false });
        const ord = Util.ord(it.expectedGrade) || 12;
        const required = ord <= ctx.ord;
        const social = it.scale === '1-4' || it.id === 'social';
        const autoScienceExempt = !!(it.exemptWithScienceMajors ?? it.id === 'science') && scienceMajors >= 2;
        let done = !!b && ((b.kind === 'pass' && !b.exempt) || (b.kind === 'num' && ((social && b.num >= 2 && b.num <= 4) || b.num >= passGrade)));
        let explicitFail = !!b && (b.kind === 'fail' || (b.kind === 'num' && !done));
        let exempt = !!(b && b.exempt);
        if (!done && autoScienceExempt) { exempt = true; done = true; explicitFail = false; }
        return {
          id: it.id, name: it.name, required, pending: !required && !done, done, explicitFail,
          value: b ? (b.kind === 'num' ? b.num : b.exempt ? 'exempt' : b.kind) : null, ignored: false, exempt
        };
      });

      const manual = !!ex.isException;
      const foreignCodes = Store.loaded.bagrut ? detectForeignCodes(tz, ctx).map(f =>
        ((manual && f.reason !== 'other-level') ||
          (f.reason === 'other-level' && (ex.subjectLevels || {})[f.subjectId] === String((subjects.find(s => s.id === f.subjectId) || {}).units))
          ? { ...f, informational: true } : f)) : [];

      return { tz, manual, subjects, majors, internals, foreignCodes };
    });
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
    DEFAULT_OPTS,
    activeOnly, validRank, gradeRank, codeOfComp, compOrd,
    levelScope, enrolledInMajor,
    detectLevel, levelChoice, detectMixedLevels, detectGroupLevelConflicts, majorComponentsOf, majorCodesOf, componentsOf, isInternalComp, bestResult, resolveComp, currentInfo,
    groupsLoadedFor, scienceMajorCount, countUnits, immigrantCodeSet, immigrantReason, isNonBagrut,
    detectPotentialException, detectForeignCodes, subjectSignature, advisoryHints, passesUnder,
    buildCtx, buildStudentFacts, combinedSheetFacts,
    buildTrackingCatalog, orderedLevelSpecs, formatLevelBadge, pickBestAttempt, shortMajorName, shortCodeLabel, shortCodeRole, trackingBagrutSnapshot
  };
})();
