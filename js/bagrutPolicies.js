/* =====================================================================
   bagrutPolicies.js – מנוע המדיניות של זכאות סוף י"ב: מקבל עובדות (BagrutFacts)
   ומחזיר החלטת מדיניות מלאה (tier, blockers, diagnostic וכו').

   נקודת כניסה אחת ונקייה:
     evalFinalDiploma(facts)  – חוקת תעודה סופית לסוף י"ב: כל השאלונים נדרשים,
                                מקצוע חלקי הוא חוסר, ומינימום יח"ל (ברירת מחדל 21) נאכף.
     evalTechDiploma(facts)   – שקע עתידי לתעודה הטכנולוגית (עדיין לא ממומש).

   המעטפת (bagrutEngine.js) מפעילה decorators ושומרת על ה-API.
   ===================================================================== */

const BagrutPolicies = (() => {
  if (typeof BagrutFacts === 'undefined') {
    throw new Error('bagrutPolicies.js: BagrutFacts לא נטען – יש לכלול את js/bagrutFacts.js לפני js/bagrutPolicies.js');
  }
  const {
    componentsOf, currentInfo, resolveComp, levelScope, bestResult,
    compOrd, enrolledInMajor, scienceMajorCount, immigrantReason
  } = BagrutFacts;

  const TIER_TEXT = {
    full: { 1: 'זכאי מלא', 2: 'צפוי לזכאות', 3: 'בסיכון / במרחק נגיעה', 4: 'לא זכאי', 5: 'מסלול 12 שנות לימוד' }
  };

  /* הכרעה ידנית: צפי וכותרת לכל סטטוס (מקור יחיד: Config.OVERRIDE_STATUSES). ערך לא חוקי מחזיר null ואינו נופל בשקט ל-'atrisk' */
  const OVERRIDE = Object.fromEntries(Config.OVERRIDE_STATUSES.map(s => [s.value, { tier: s.tier, label: s.short }]));
  const OVERRIDE_BY_LABEL = Object.fromEntries(Object.entries(OVERRIDE).map(([k, v]) => [v.label, k]));
  const overrideKey = s => {
    if (s == null || s === '') return null;
    const raw = String(s).trim();
    if (!raw) return null;
    if (OVERRIDE[raw]) return raw;
    if (OVERRIDE_BY_LABEL[raw]) return OVERRIDE_BY_LABEL[raw];
    return null;
  };

  const NO_BAGRUT_TEXT = 'טרם נטען קובץ בגרויות';
  const GATE_KEY = { 1: 'core', 2: 'major', 3: 'internal' };

  const rnd = n => (n == null ? '—' : String(Math.round(n)));

  /**
   * "מחשבון הפוך": כשיש רכיב מספרי ורכיב חסר, מחשב את הציון המינימלי
   * הנדרש ברכיב החסר כדי שציון המקצוע יעמוד בסף (ציון עובר פחות חצי, כלומר 54.5):
   *   required = ceil((54.5 - externalScore × W_ext) / W_int)
   */
  function reverseCalc(res, ctx) {
    const missing = res.unresolved.concat(res.pending);
    if (!missing.length || !missing.every(u => !u.failed && !u.blocked)) return null;
    const resolved = res.comps.filter(c => c.state === 'num');
    if (!resolved.length || resolved.length + missing.length !== res.comps.length) return null;
    const pass = ctx.rules.passGrade;
    const total = res.comps.reduce((a, c) => a + (Number(c.weight) || 0), 0);
    const wExtAbs = resolved.reduce((a, c) => a + c.weight, 0);
    const wIntAbs = missing.reduce((a, c) => a + c.weight, 0);
    if (!total || !wExtAbs || !wIntAbs) return null;

    const externalScore = resolved.reduce((a, c) => a + c.num * c.weight, 0) / wExtAbs;
    const wExt = wExtAbs / total, wInt = wIntAbs / total;
    const requiredFor = floor => Math.ceil(+((floor - 0.5 - externalScore * wExt) / wInt).toFixed(6));
    const required30 = requiredFor(pass);
    const requiredFor45 = Math.max(1, requiredFor(ctx.rules.compensationMin));
    const max = Math.round(externalScore * wExt + 100 * wInt);
    const pct = Math.round(wInt * 100);
    let level, text;
    if (required30 <= pass) {
      level = 'info';
      text = `🎯 חסר ${pct}% — נדרש ציון חיובי (מינימום ${Math.max(1, required30)}) ב-${pct}% לעובר ${pass}`;
    } else if (required30 <= 100) {
      level = 'amber';
      text = `🎯 חסר ${pct}% — חייב לפחות ${required30} ב-${pct}%       כדי לעבור מקצוע (${pass})`;
    } else {
      level = 'red';
            text = `קריטי: גם 100 ב-${pct}% לא יספיק (מקסימום ${max}) — חייב מועד ב' בבחינה`;
    }
    return { subject: res.name, level, text, required30, requiredFor45, compMin: ctx.rules.compensationMin, pct, max, externalScore, wExt, wInt, internalCodes: missing.map(u => u.code), pendingCohort: !res.unresolved.length };
  }

  /**
   * הציון הנדרש ברכיב הפנימי כטקסט "X ב-Y%". כשעובר ב-55 אינו אפשרי (required30 > 100) וההצלה היא בקיזוז (רמה amber),
   * מוצג הציון לקיזוז ולא required30 הבלתי אפשרי.
   */
  function reverseNeed(r) {
    return r.required30 > 100 && r.level === 'amber' ? `${r.requiredFor45} ב-${r.pct}% (לקיזוז ${r.compMin})` : `${r.required30} ב-${r.pct}%`;
  }

  /** מוסיף למחשבון ההפוך את אפשרות הקיזוז, כשהמקצוע ניתן לקיזוז ומכסת הקיזוז של החניך לא מוצתה */
  function addCompensationTip(s, ctx, compUsed) {
    const r = s.reverse, rules = ctx.rules;
    if (!r || s.critical || !rules.allowCompensationRule || compUsed >= rules.maxCompensations) return;
    if (r.requiredFor45 > 100 || (r.level !== 'red' && r.requiredFor45 >= Math.max(1, r.required30))) return;
    r.compensationAvailable = true;
    if (r.level === 'red') {
      r.requiresCompensation = true;
      r.level = 'amber';
      r.text = `🎯 חסר ${r.pct}% — עובר ${rules.passGrade} אינו אפשרי (מקסימום ${r.max}), אך עם קיזוז מספיק ${r.requiredFor45} ב-${r.pct}%`;
    } else {
      r.text += ` (או ${r.requiredFor45} עם קיזוז)`;
    }
  }

  /* ---------- הערכת מקצוע חובה בודד: ממוצע משוקלל, עם תחזית משוטף כשמופעל ---------- */
  function evalSubject(tz, subj, ctx) {
    const rules = ctx.rules;
    const { level, comps } = componentsOf(tz, subj);
    const ci = currentInfo(tz, subj.keywords);
    const cur = ci.value;
    const res = {
      id: subj.id, name: subj.name, units: level, variableUnits: !!subj.variableUnits,
      critical: subj.id === 'hebrew' || !!subj.critical || (rules.compensationExcludedSubjects || []).includes(subj.name),
      comps: [], current: cur, currentWarn: ci.warn, final: null, adj: null, source: 'none', allPass: false,
      forecast: false, unresolved: [], pending: [], filled: [], enrolled: null, status: 'nodata',
      partial: null, incomplete: false, earnedScore: null, missingPct: 0, exempt: false, group: null, learning: false, noShow: false
    };
    const grp = Store.groupsOf(tz).find(g => !g.reinforcement && Util.matchKeywords(g.subject, subj.keywords));
    if (grp) res.group = { groupId: grp.groupId, subject: grp.subject, teacher: grp.teacher };
    const scope = levelScope(subj, level);
    let sum = 0, w = 0, nPass = 0;
    comps.forEach(c => {
      const r = resolveComp(tz, c, ctx, comps, cur, scope);
      res.comps.push(r);
      if (r.state === 'num') { sum += r.num * r.weight; w += r.weight; }
      else if (r.state === 'pass') nPass++;
      else if (r.state === 'exempt') res.exempt = true;
      else if (r.due) {
        /* כישלון או חסם שדווחו בפועל אינם מתמלאים בציון שוטף */
        if (ctx.useCurrent && cur != null && !r.failed && !r.blocked && !(ctx.strict && r.incompleteAttempt)) { sum += cur * r.weight; w += r.weight; res.filled.push(r); }
        else res.unresolved.push(r);
      } else res.pending.push(r);
    });

    const totalW = res.comps.reduce((a, c) => a + c.weight, 0);
    const reported = res.comps.filter(c => c.state === 'num');
    const reportedWeight = reported.reduce((a, c) => a + c.weight, 0);
    res.reportedScore = reportedWeight ? reported.reduce((a, c) => a + (c.reportedNum ?? c.num) * c.weight, 0) / reportedWeight : null;
    res.reportedPct = totalW ? Math.round(reportedWeight / totalW * 100) : 0;
    /* מצב תעודה סופית: כל רכיב שהגיע מועדו נדרש */
    const missingDue = res.unresolved.concat(res.pending.filter(c => c.targetRank <= ctx.rank));
    res.incomplete = (reported.length > 0 || nPass > 0 || res.comps.some(c => c.incompleteAttempt)) && missingDue.length > 0 && !res.exempt;
    if (res.incomplete && totalW > 0) {
      res.earnedScore = reported.length ? Math.round(sum / totalW) : null;
      res.missingPct = Math.round(missingDue.reduce((a, c) => a + c.weight, 0) / totalW * 100);
    }
    const hasPending = !res.unresolved.length && res.pending.length > 0;
    if (res.unresolved.length) res.final = null;
    else if (w > 0) {
      res.final = sum / w; res.source = res.filled.length ? 'current' : 'bagrut';
      if (hasPending) res.partial = { donePct: totalW ? Math.round((w / totalW) * 100) : 0 };
    }
    else if (nPass > 0) { res.allPass = true; res.source = 'bagrut'; if (hasPending) res.partial = { donePct: 0 }; }
    else if (ctx.useCurrent && cur != null) { res.final = cur; res.source = 'current'; }
    res.forecast = res.source === 'current' || res.comps.some(c => c.magenForecast);
    res.reverse = reverseCalc(res, ctx);

    const v = res.final;
    res.adj = v;
    /* ציון סופי מעוגל: 44.5–54.5 קיזוז, 4.5–44.5 ציון נמוך (פיצוי נקודות), ומ-54.5 עובר */
    const rv = v == null ? null : Math.round(v);
    const pc = Config.pointsCompensation();
    if (res.exempt) res.status = 'exempt';
    else if (res.unresolved.length) res.status = 'missing';
    else if (res.incomplete) res.status = 'await';
    else if (res.partial && res.final != null && res.source === 'bagrut') {
      /* חלק מהרכיבים טרם דווח: שופטים לפי מה שהושלם. ציון חלקי מ-54.5 מספיק; אחרת "ממתין", או נכשל כשגם 100 ברכיב החסר לא יציל */
      const maxPossible = totalW ? (sum + 100 * res.pending.reduce((a, c) => a + c.weight, 0)) / totalW : 100;
      if (rv >= rules.passGrade) res.status = 'pass';
      else if (!res.reverse && Math.round(maxPossible) < rules.compensationMin) res.status = 'fail';
      else res.status = 'await';
    }
    else if (v == null) res.status = res.allPass ? 'pass' : (res.pending.length ? 'pending' : 'nodata');
    else if (rv >= rules.passGrade) res.status = 'pass';
    else if (rv >= rules.compensationMin && rv <= (rules.compensationMax ?? rules.passGrade - 1)) res.status = 'comp';
    else if (pc.enabled && rv >= pc.minScore && rv < rules.compensationMin) res.status = 'severe';
    else res.status = 'fail';
    return res;
  }

  /* ---------- שער 1: מקצועות ליבה + חוק קיזוז ---------- */
  function gate1(tz, ctx, B, notes) {
    const rules = ctx.rules;
    const active = rules.coreSubjects.filter(s => s.enabled !== false);
    const subjects = active.map(s => evalSubject(tz, s, ctx));
    const comps = [];

    const compUsed = subjects.filter(s => s.status === 'comp' && !s.critical).length;
    const needsComp = s => s.reverse && s.reverse.level === 'red' && !s.critical && s.reverse.requiredFor45 <= 100;
    const reserved = subjects.filter(needsComp).length;
    subjects.forEach(s => addCompensationTip(s, ctx, compUsed + reserved - (needsComp(s) ? 1 : 0)));

    subjects.forEach(s => {
      const firstBlocker = B.length;
      if (s.exempt) B.push({ gate: 1, k: 'exempt-review', hard: true, text: `פטור במקצוע חובה (${s.name}) — דורש החלטת רכזת` });
      const redReverse = !!(s.reverse && s.reverse.level === 'red');
      s.unresolved.forEach(c => {
        if (c.blocked) { B.push({ gate: 1, k: 'bagrut-block', hard: true, text: `חסם בגרות – ${s.name} (שאלון ${c.code})` }); return; }
        /* מחשבון הפוך אדום מייצר חסם קשה אחד משלו, ולכן לא מוסיפים גם חסם "שאלון חסר" על אותו רכיב */
        if (redReverse && c.internal) return;
        B.push({ gate: 1, k: 'questionnaire', hard: true, miss: true, inner: !!(s.reverse && c.internal), text: `שאלון ${c.code} ב${s.name}` });
      });
      if (redReverse) B.push({ gate: 1, k: 'reverse30', hard: true, text: `${s.name}: ${s.reverse.text}` });
      else if (s.reverse && s.reverse.level === 'amber' && s.status === 'await') {
        B.push({ gate: 1, k: 'reverse-pending', hard: false, watch: true, inner: true, text: `${s.name}: נדרש ${reverseNeed(s.reverse)}` });
      }

      if (s.status === 'nodata') {
        B.push({ gate: 1, k: 'nodata', hard: true, miss: true, text: `ציון ${s.name}` });
      } else if (s.status === 'fail') {
        B.push({ gate: 1, k: 'fail', hard: true, grade: s.adj, text: `${s.source === 'current' ? 'נכשל שוטף ב' : 'נכשל ב'}${s.name} (${rnd(s.adj)})` });
      } else if (s.status === 'severe') {
        /* ציון 5–44: חסם קשה, אלא אם פיצוי הנקודות מתקיים (נבדק ב-applyPointsCompensation אחרי שער 2) */
        if (s.critical) B.push({ gate: 1, k: 'critical', hard: true, grade: s.adj, text: `${s.name} ${rnd(s.adj)} – נדרש ${rules.passGrade} ללא קומפנסציה` });
        else B.push({ gate: 1, k: 'severe', hard: true, grade: s.adj, subject: s.id, text: `${s.source === 'current' ? 'נכשל שוטף ב' : 'נכשל ב'}${s.name} (${rnd(s.adj)})` });
      } else if (s.status === 'comp') {
        if (s.critical) B.push({ gate: 1, k: 'critical', hard: true, grade: s.adj, text: `${s.name} ${rnd(s.adj)} – נדרש ${rules.passGrade} ללא קיזוז` });
        else if (!rules.allowCompensationRule) B.push({ gate: 1, k: 'fail', hard: true, grade: s.adj, text: `${s.name} ${rnd(s.adj)} – חוק הקיזוז כבוי` });
        else comps.push(s);
      }
      B.slice(firstBlocker).forEach(b => { b.unitSubject = s.id; });
    });

    /* חוק הקיזוז (45–54): מקצוע בודד בטווח, למעט עברית ומעורבות חברתית, מזכה ללא סכום נקודות. הנמוך ביותר מקוזז ראשון */
    comps.sort((a, b) => a.adj - b.adj);
    comps.forEach((s, i) => {
      if (i < rules.maxCompensations) {
        s.compApplied = 'range';
        notes.push(`קיזוז 45–54: ${s.name} ${rnd(s.adj)}`);
        ctx.compensation = { type: 'range', subject: s.name, grade: s.adj };
      }
      else B.push({ gate: 1, k: 'comp-over', hard: true, grade: s.adj, unitSubject: s.id, text: `${s.name} ${rnd(s.adj)} – מעבר למכסת הקיזוז` });
    });
    subjects.forEach(s => { if (s.comps.some(c => c.magenForecast)) notes.push(`מגן ב${s.name}: תחזית משוטף`); });
    return subjects;
  }

  /* ---------- שער 2: מקצוע מורחב 5 יח"ל (ציון עובר בתעודה סופית) ---------- */
  function gate2(tz, ctx, B, subjects) {
    const rules = ctx.rules;
    const requiredUnits = (rules.gates && rules.gates.major && rules.gates.major.requiredUnits) || 5;
    const cands = [];

    /* אנגלית 5 יח"ל נספרת ליחידות ולנקודות הפיצוי, אך אינה מגמה: מגמה היא מקצוע מורחב שאינו אנגלית */
    rules.majors.filter(m => m.enabled !== false && m.id !== 'english').forEach(m => {
      const enrolled = enrolledInMajor(tz, m, requiredUnits);

      /* הפרדה בין רכיבי חובה (צימוד הכול-או-כלום עם שקלול אמיתי) לבין רכיבי הרחבה אופציונליים (+3/+5 יח"ל) */
      const explicitComps = typeof BagrutFacts.majorComponentsOf === 'function' ? BagrutFacts.majorComponentsOf(m) : null;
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
        const hasAttempt = !!(b && (b.kind !== 'none' || b.incomplete));
        const ord = compOrd({ codes, expectedGrade: comp.expectedGrade || m.expectedGrade }, b);
        const due = hasAttempt || ord <= ctx.rank;
        const num = b && b.kind === 'num' ? b.num : null;
        const pass = !!(b && b.kind === 'pass' && !b.exempt);
        const exempt = !!(b && b.exempt);
        const fail = !!(b && b.kind === 'fail');
        const block = !!(b && b.block);
        const incomplete = !!(b && b.incomplete);
        const state = num != null ? 'num' : exempt ? 'exempt' : pass ? 'pass' : 'missing';
        return {
          id: comp.id || codes[0] || '',
          name: comp.name || '',
          codes,
          code: (b && b.code) || codes[0] || '',
          w: w > 0 ? w : 0,
          weight: w > 0 ? w : 0,
          internal: !!comp.internal,
          optional: !!isOptional,
          extraUnits: isOptional ? (Number(comp.extraUnits) || 0) : 0,
          num, pass, exempt, fail, block, incomplete, due, state,
          passed: pass || (num != null && Math.round(num) >= rules.passGrade)
        };
      };

      const parts = mandatoryDefs.map(comp => evalPart(comp, false));
      const extParts = optionalDefs.map(comp => evalPart(comp, true));

      const nums = parts.filter(p => p.num != null);
      const passes = parts.filter(p => p.num == null && p.pass);
      const exempt = parts.some(p => p.exempt);
      const blocked = parts.find(p => p.block && p.num == null && !p.pass);
      const missingDue = parts.filter(p => p.num == null && !p.pass && !p.exempt && p.due);
      const missingAny = parts.filter(p => p.num == null && !p.pass && !p.exempt);
      const hasAnyAttempt = parts.some(p => p.num != null || p.pass || p.exempt || p.fail || p.block || p.incomplete)
        || extParts.some(p => p.num != null || p.pass || p.exempt || p.fail || p.block || p.incomplete);
      if (!enrolled && !hasAnyAttempt) return;

      const sumW = list => list.reduce((a, p) => a + (p.w > 0 ? p.w : 1), 0);
      const cur = enrolled ? currentInfo(tz, m.keywords).value : null;
      const groups = Store.groupsOf(tz).filter(g => !g.reinforcement && Util.matchKeywords(g.subject, m.keywords));
      const group = groups.find(g => Number(g.units) >= requiredUnits);
      const belowThreshold = groups.length && !groups.some(g => !g.units || Number(g.units) >= requiredUnits);
      const baseUnits = belowThreshold
        ? Math.max(...groups.map(g => Number(g.units)))
        : (Number(m.units) || (group && Number(group.units)) || requiredUnits);
      /* כלל השלמה קשיח (הכול או כלום): מגמה שלמה רק כשכל רכיבי החובה קיבלו ציון/הכרעה */
      const complete = parts.length > 0 && parts.every(p => p.num != null || p.pass);
      const c = {
        id: m.id, unitSubjectId: m.coreId || m.id, name: m.name,
        baseUnits, extraUnits: 0, units: baseUnits,
        complete, exempt, enrolled, bagrut: null, bagrutPass: passes.length > 0,
        failed: parts.some(p => p.fail && p.num == null && !p.pass), current: cur,
        grade: null, source: 'none', status: 'nodata', forecast: false,
        missing: missingDue.map(p => p.codes.join('/')),
        missingComponents: missingAny.map(p => ({ id: p.id, name: p.name, codes: p.codes, weight: p.weight })),
        components: [...parts, ...extParts].map(p => ({
          id: p.id, name: p.name, codes: p.codes, code: p.code, weight: p.weight,
          internal: p.internal, optional: p.optional, extraUnits: p.extraUnits,
          state: p.state, num: p.num, failed: p.fail, blocked: p.block, due: p.due
        })),
        blocked: blocked ? blocked.codes[0] : ''
      };

      if (nums.length) {
        const wNums = sumW(nums);
        const numSum = nums.reduce((a, p) => a + p.num * (p.w > 0 ? p.w : 1), 0);
        c.bagrut = wNums > 0 ? numSum / wNums : null;
        if (complete) {
          c.grade = c.bagrut;
          c.source = 'bagrut';
        } else if (missingDue.length) {
          if (ctx.useCurrent && cur != null && !missingDue.some(p => p.incomplete || p.fail || p.block)) {
            const wMiss = sumW(missingDue);
            c.grade = (numSum + cur * wMiss) / (wNums + wMiss);
            c.source = 'bagrut';
            c.forecast = true;
          } else {
            c.status = 'missing';
          }
        } else {
          c.status = 'missing';
        }
      } else if (passes.length) {
        c.source = 'bagrut';
        c.status = complete ? 'pass' : 'missing';
      } else if (missingDue.some(p => p.incomplete)) {
        c.status = 'missing';
      } else if (cur != null && ctx.useCurrent) {
        c.grade = cur; c.source = 'current'; c.forecast = true;
      }

      if (c.grade != null) {
        const v = c.grade;
        c.adj = v;
        c.status = Math.round(v) >= rules.passGrade ? 'pass' : 'fail';
      }
      if (exempt) {
        c.status = 'exempt';
        B.push({ gate: 2, k: 'exempt-review', hard: true, unitSubject: c.coreId || c.unitSubjectId || c.id, text: `פטור במגמה (${m.name}) — דורש החלטת רכזת` });
      }

      /* הרחבה אופציונלית (+3 / +5 יח"ל): נזקפת אך ורק כשהמגמה הבסיסית שלמה ועברה, ורכיב ההרחבה עבר */
      if (c.complete && c.status === 'pass' && !c.exempt && !c.forecast && extParts.length) {
        c.extraUnits = extParts.filter(p => p.passed).reduce((sum, p) => sum + p.extraUnits, 0);
        c.units = c.baseUnits + c.extraUnits;
      }
      cands.push(c);
    });

    /* מתמטיקה ברמת 5 יח"ל (מקצוע ליבה) נחשבת מקצוע מורחב; אנגלית לעולם לא */
    (subjects || []).forEach(s => {
      const def = rules.coreSubjects.find(x => x.id === s.id);
      if (!def || s.id === 'english' || def.majorEligible !== true) return;
      if (!(Number(s.units) >= requiredUnits) || !['pass', 'comp', 'severe', 'fail'].includes(s.status)) return;
      cands.push({
        id: `core-${s.id}`, coreId: s.id, name: `${s.name} ${s.units} יח"ל`, units: Number(s.units), enrolled: true, bagrut: s.final, current: s.current,
        grade: s.adj, adj: s.adj, source: s.source, status: s.status === 'pass' ? 'pass' : 'fail', forecast: s.forecast, missing: [], blocked: ''
      });
    });

    const eligible = cands.filter(c => Number(c.units) >= requiredUnits);
    const passing = eligible.filter(c => c.status === 'pass');
    const ok = passing.length
      ? passing.reduce((best, cand) => {
          const bestGrade = best.adj != null ? best.adj : -1;
          const candGrade = cand.adj != null ? cand.adj : -1;
          return candGrade > bestGrade ? cand : best;
        })
      : null;
    if (ok) return { cands, chosen: ok };

    const blockedCand = eligible.find(c => c.blocked);
    const failing = eligible.find(c => c.status === 'fail');
    if (blockedCand) B.push({ gate: 2, k: 'bagrut-block', hard: true, unitSubject: blockedCand.coreId || blockedCand.unitSubjectId || blockedCand.id, text: `חסם בגרות – מגמה ${blockedCand.name} (שאלון ${blockedCand.blocked})` });
    else if (failing) {
      B.push({ gate: 2, k: 'major-fail', hard: true, grade: failing.adj, unitSubject: failing.coreId || failing.unitSubjectId || failing.id, text: `מגמה ${failing.name} ${failing.source === 'current' ? 'שוטף ' : ''}(${rnd(failing.adj)})` });
    }
    else if (eligible.some(c => c.exempt)) { /* הפטור כבר מסומן להכרעת רכזת */ }
    else if (eligible.length) {
      const first = eligible.find(c => c.missing.length) || eligible[0];
      B.push({ gate: 2, k: 'major-missing', hard: true, miss: true, unitSubject: first.coreId || first.unitSubjectId || first.id, text: first.missing.length ? `שאלון ${first.missing.join('/')} במגמה ${first.name}` : `ציון מגמה (${first.name})` });
    }
    else B.push({ gate: 2, k: 'major-none', hard: true, text: 'חסר מקצוע מורחב 5 יח"ל' });
    return { cands, chosen: null };
  }

  /* ---------- שער 3: יחידות פנימיות (ציון מספרי או "בוצע" / "עמד בדרישות" / "עבודה עיונית") ---------- */
  function gate3(tz, ctx, B, majorCands) {
    const rules = ctx.rules;
    const scienceMajors = scienceMajorCount(rules, majorCands);
    return rules.internals.filter(it => it.enabled !== false).map(it => {
      const b = bestResult(tz, it.codes, { numericBlock: false });
      const ord = Util.ord(it.expectedGrade) || 12;
      const required = ord <= ctx.ord;
      /* מעורבות חברתית מדווחת בסולם 1–4: 1 (או 0) לא עבר, 2–4 עבר; ציון 0–100 נשפט לפי ציון עובר */
      const social = it.scale === '1-4' || it.id === 'social';
      const autoScienceExempt = !!(it.exemptWithScienceMajors ?? it.id === 'science') && scienceMajors >= 2;
      const done = !!b && ((b.kind === 'pass' && !b.exempt) || (b.kind === 'num' && ((social && b.num >= 2 && b.num <= 4) || b.num >= rules.passGrade)));
      const explicitFail = !!b && (b.kind === 'fail' || (b.kind === 'num' && !done));
      const res = {
        id: it.id, name: it.name, required, pending: !required && !done, done, explicitFail,
        value: b ? (b.kind === 'num' ? b.num : b.exempt ? 'exempt' : b.kind) : null,
        ignored: false, exempt: !!(b && b.exempt),
        inGroup: !!(it.groupKeywords && it.groupKeywords.length && Store.groupsOf(tz).some(g => Util.matchKeywords(g.subject, it.groupKeywords)))
      };
      if (!required || done) return res;
      /* פטור אוטומטי חוקי ממבוא למדעים (2 מגמות מדעיות שלמות) — עומד תקנית גם אם הוזן "פטור" ב-43183 */
      if (autoScienceExempt) { res.exempt = true; res.done = true; res.pending = false; res.explicitFail = false; return res; }
      /* המתג בסימולטור מתעלם מכל יחידות שער 3, ללא תלות בהגדרה פרטנית */
      if (ctx.ignoreInternals) { res.ignored = true; return res; }
      /* "פטור" מילולי במשו"ב בשער 3 אינו מאושר אוטומטית — דורש החלטת רכזת (exempt-review) */
      if (res.exempt) {
        B.push({ gate: 3, k: 'exempt-review', hard: true, text: `פטור ביחידה פנימית (${it.name}) — דורש החלטת רכזת` });
        return res;
      }
      if (b && b.block) B.push({ gate: 3, k: 'bagrut-block', hard: true, text: `חסם נכשל – ${Config.INTERNAL_GATE_LABEL} – ${it.name}` });
      else B.push({ gate: 3, k: 'internal', hard: true, miss: !explicitFail, inGroup: res.inGroup, text: `${explicitFail ? 'חסם נכשל' : 'חסם חסר'} – ${Config.INTERNAL_GATE_LABEL} – ${it.name}${res.inGroup ? ' (בלימוד)' : ''}` });
      return res;
    });
  }

  /**
   * חוזר מנכ"ל – פיצוי נקודות: חניך עם מקצוע אחד בלבד בציון 5–44 (לא עברית) זכאי אם יש לו שני מקצועות עוברים
   * של 3 יח"ל ומעלה שסכום ציוניהם עומד בסקאלה לפי סכום היחידות שלהם (טבלה ב-Config.pointsCompensation().table).
   * רץ אחרי שער 2, כי המגמה שנבחרה נכללת ברשימת המקצועות המשתתפים. מסיר את חסם "ציון נמוך" כשהפיצוי מתקיים.
   */
  function applyPointsCompensation(B, subjects, major, ctx, notes) {
    const idx = B.findIndex(b => b.k === 'severe');
    if (idx < 0) return;
    const failing = subjects.filter(s => ['comp', 'severe', 'fail'].includes(s.status));
    if (failing.length !== 1 || B.some(b => b.k === 'major-fail')) return;
    const pc = Config.pointsCompensation();
    const requiredUnits = (ctx.rules.gates && ctx.rules.gates.major && ctx.rules.gates.major.requiredUnits) || 5;
    const seenIds = new Set();
    const pool = [];
    subjects.filter(s => s.status === 'pass' && s.adj != null && Number(s.units) >= pc.minUnits).forEach(s => {
      seenIds.add(s.id);
      pool.push({ name: s.name, units: Number(s.units), grade: Math.round(s.adj) });
    });
    (major.cands || []).forEach(c => {
      if (c.status !== 'pass' || !c.complete || c.adj == null || c.coreId) return;
      const id = c.unitSubjectId || c.id;
      if (seenIds.has(id)) return;
      const units = Number(c.units) || requiredUnits;
      if (units < pc.minUnits) return;
      seenIds.add(id);
      pool.push({ name: c.name, units, grade: Math.round(c.adj) });
    });

    const unitKeys = Object.keys(pc.table).map(Number);
    let best = null;
    for (let i = 0; i < pool.length; i++) {
      for (let j = i + 1; j < pool.length; j++) {
        const units = pool[i].units + pool[j].units;
        const req = pc.table[Math.min(Math.max(units, Math.min(...unitKeys)), Math.max(...unitKeys))];
        const sum = pool[i].grade + pool[j].grade;
        if (!best || sum - req > best.sum - best.req) best = { a: pool[i], b: pool[j], sum, req };
      }
    }
    const blocker = B[idx], s = failing[0];
    if (best && best.sum >= best.req) {
      B.splice(idx, 1);
      s.compApplied = 'points';
      notes.push(`קומפנסציה (חוזר מנכ"ל): ${s.name} ${rnd(s.adj)} מול ${best.a.name} ${best.a.grade} + ${best.b.name} ${best.b.grade} = ${best.sum} (נדרש ${best.req})`);
      ctx.compensation = { type: 'points', subject: s.name, grade: s.adj, sum: best.sum, required: best.req };
    } else {
      blocker.text += best ? ` – סכום הנקודות ${best.sum} נמוך מהנדרש לקומפנסציה (${best.req})` : ' – אין שני מקצועות של 3 יח"ל ומעלה שעברו לקומפנסציה';
    }
  }

  /* ---------- סיווג וטקסט אבחוני ---------- */
  function classify(B, hasComp, rules) {
    const hard = B.filter(b => b.hard), minor = B.filter(b => !b.hard && !b.info);
    if (!hard.length && !minor.length && !hasComp) return 1;
    if (!hard.length && !minor.some(b => b.watch) && minor.length <= 3) return 2;
    if (!hard.length) return 3;
    const rawBorder = rules && rules.borderlineMin;
    const borderMin = rawBorder !== undefined && rawBorder !== null && rawBorder !== '' && Number.isFinite(Number(rawBorder)) ? Number(rawBorder) : 50;
    const border = hard.filter(b => b.grade != null && b.grade >= borderMin).length;
    if (hard.length === 1 || (hard.length === 2 && border === 2)) return 3;
    return 4;
  }

  function diagnostic(tier, B, notes, usedForecast) {
    if (tier === 5) return 'מסלול 12 שנות לימוד / לא זכאי מראש';
    const miss = B.filter(b => b.miss).map(b => b.text);
    const other = B.filter(b => !b.miss).map(b => b.text);
    const parts = [];
    if (miss.length) parts.push('חסר: ' + miss.join(', '));
    parts.push(...other);
    if (!B.length) {
      const base = usedForecast ? 'צפוי זכאי' : 'זכאי';
      let text = notes.length ? `${base} (${notes.join('; ')})` : base;
      if (usedForecast) text += ' – תחזית על בסיס ציון שוטף';
      return text;
    }
    let text = parts.join(', ');
    if (notes.length) text += ` | ${notes.join('; ')}`;
    return text;
  }

  /* ---------- ליבה משותפת: הרצת שלושת השערים על עובדות החניך ---------- */
  function runGates(facts) {
    const { tz, ctx } = facts;
    const B = [], notes = [];
    const subjects = gate1(tz, ctx, B, notes);
    const major = gate2(tz, ctx, B, subjects);
    applyPointsCompensation(B, subjects, major, ctx, notes);
    const requiredUnits = (ctx.rules.gates && ctx.rules.gates.major && ctx.rules.gates.major.requiredUnits) || 5;
    const internals = gate3(tz, ctx, B, major.cands.filter(c => Number(c.units) >= requiredUnits));
    const units = facts.countUnits(subjects, major);
    return { B, notes, subjects, major, internals, units };
  }

  /* ---------- הרכבת החלטת המדיניות: סיווג, הכרעה ידנית, בדיקת רכזת ואבחון (תעודה סופית י״ב) ---------- */
  function decide(facts, state, tierTexts) {
    const { tz, ctx, opts } = facts, t = facts.trainee, rules = ctx.rules;
    const { B, notes, subjects, major, internals, units } = state;

    /* שער שכובה בכללים אינו מייצר חסמים */
    const gateOn = g => !(rules.gates && rules.gates[GATE_KEY[g]] && rules.gates[GATE_KEY[g]].enabled === false);
    const blockers = B.filter(b => b.k === 'units' || b.k === 'exempt-review' || gateOn(b.gate));
    /* בודקים אם פתרון החסמים הקיימים (כולל פטור הממתין להכרעת רכזת) משלים את סף היחידות, בלי לזקוף יחידות של תחזיות או מקצועות אחרים. */
    const recoverable = new Set(blockers.some(b => b.k === 'units')
      ? blockers.filter(b => b.hard && b.unitSubject).map(b => b.unitSubject) : []);
    const recoveredUnits = recoverable.size ? facts.countUnits(
      subjects.map(s => recoverable.has(s.id) ? { ...s, status: 'pass', exempt: false, forecast: false, source: 'bagrut', comps: s.comps.map(c => ({ ...c, state: 'num', incompleteAttempt: false })) } : s),
      { ...major, cands: major.cands.map(c => recoverable.has(c.coreId || c.unitSubjectId || c.id) ? { ...c, status: 'pass', complete: true, exempt: false, forecast: false, source: 'bagrut' } : c) }
    ).totalUnits : units.totalUnits;
    const minUnits = Number(rules.minUnits) || 21;
    const derivedUnits = recoveredUnits >= minUnits;
    /* חסם exempt-review נשאר ב-blockers וב-manualReview.reasons, אך מוחרג מ-autoTier כדי שפטור ללא חסם קשה עצמאי אחר ייעצר ב-reviewHold */
    const classificationBlockers = blockers.filter(b => (b.k !== 'units' || !derivedUnits) && b.k !== 'exempt-review');

    const usedForecast = subjects.some(s => s.forecast) || (major.chosen && major.chosen.forecast);
    const real = blockers.filter(b => !b.info);
    const autoTier = classify(classificationBlockers, !!ctx.compensation, rules);
    const autoDiag = diagnostic(autoTier, blockers, notes, usedForecast);

    const potential = facts.potentialException(subjects);
    const ex = facts.exception;
    const rawOverride = ex.overrideStatus != null ? String(ex.overrideStatus).trim() : '';
    const resolvedOverrideKey = overrideKey(rawOverride);
    const invalidOverrideStatus = !!ex.isException && !!rawOverride && !resolvedOverrideKey ? rawOverride : null;
    const manual = !!ex.isException && !!resolvedOverrideKey;
    const ov = manual ? OVERRIDE[resolvedOverrideKey] : null;
    /* אין קובץ בגרויות ואין תחזית משוטף: מצב ניטרלי במקום סימון כולם כנכשלים */
    const noBagrut = !manual && !facts.bagrutLoaded && !opts.useCurrent;

    /* בחירת רמה ידנית פותרת את אי ההתאמה, אך השאלונים הנוספים נשארים זמינים לידיעה. */
    const foreignCodes = !noBagrut ? facts.foreignCodes().map(f =>
      ((manual && f.reason !== 'other-level') ||
        (f.reason === 'other-level' && (ex.subjectLevels || {})[f.subjectId] === String((subjects.find(s => s.id === f.subjectId) || {}).units))
        ? { ...f, informational: true } : f)) : [];
    const reviewCodes = foreignCodes.filter(f => !f.informational);
    const groupConflicts = !noBagrut && typeof BagrutFacts.detectGroupLevelConflicts === 'function'
      ? BagrutFacts.detectGroupLevelConflicts(tz, rules) : [];
    const mixedLevels = !manual && !noBagrut && typeof BagrutFacts.detectMixedLevels === 'function'
      ? BagrutFacts.detectMixedLevels(tz, rules) : [];
    /* קונפליקט כפילות סותרת בכספת 30% — מופעל רק כשאין ציון רשמי ממשו"ב שגובר על הכספת */
    const vaultConflicts = !manual && !noBagrut
      ? subjects.flatMap(s => s.comps
          .filter(c => c.fromVault30 && c.vaultConflict)
          .map(c => ({
            subjectId: s.id,
            subject: s.name,
            code: c.code,
            scores: Array.isArray(c.vaultConflictScores) ? c.vaultConflictScores.slice() : [],
            chosenScore: c.blockScore ?? c.num,
            text: `כפילות ציונים סותרת בכספת 30% ב${s.name} (${(c.vaultConflictScores || []).join(' / ')}) — דורש בדיקת רכזת`
          })))
      : [];
    const invalidOverrideNote = invalidOverrideStatus
      ? `ערך הכרעה ידנית לא תקין ("${invalidOverrideStatus}") — המערכת חזרה לחישוב אוטומטי`
      : '';
    if (invalidOverrideNote) notes.push(invalidOverrideNote);
    const reviewReasons = !manual && !noBagrut
      ? [
          ...B.filter(b => b.k === 'exempt-review').map(b => b.text),
          ...groupConflicts.map(c => c.text),
          ...vaultConflicts.map(c => c.text),
          ...(invalidOverrideNote ? [invalidOverrideNote] : [])
        ]
      : (invalidOverrideNote ? [invalidOverrideNote] : []);
    const reviewRequired = reviewCodes.length > 0 || reviewReasons.length > 0;
    /* רמות מעורבות (שאלונים משתי רמות שונות ללא בחירת subjectLevels ידנית וללא הכרעה ידנית)
       מפעילות תמיד reviewHold — גם כש-autoTier הוא 3 או 4 */
    const hasMixedLevelHold = !manual && !noBagrut && (mixedLevels.length > 0 || reviewCodes.some(f => f.reason === 'other-level'));
    /* ממתין להחלטת רכזת: אינו נספר כזכאי (דרגות 1–2) לפני הכרעה ידנית, וברמות מעורבות ממתין גם מדרגה 3–4 */
    const reviewHold = !manual && !noBagrut && ((reviewRequired && autoTier <= 2) || hasMixedLevelHold);
    const tier = manual ? ov.tier : noBagrut ? 0 : reviewHold ? 3 : autoTier;

    /* מחשבון הפוך: פעולות נדרשות ב-30% החסר. "ניתן להציל" = אין חסם קשה מלבד ה-30% החסר, ושום מקצוע אינו אבוד גם עם 100 */
    const reverse = gateOn(1) ? subjects.filter(s => s.reverse).map(s => s.reverse) : [];
    const compUsed = subjects.filter(s => s.status === 'comp' && !s.critical).length;
    const savable = !manual && !reviewHold && tier >= 3 && reverse.length > 0 && reverse.every(r => r.level !== 'red') &&
      compUsed + reverse.filter(r => r.requiresCompensation).length <= rules.maxCompensations &&
      classificationBlockers.filter(b => b.hard).every(b => b.inner);

    const gateStatus = g => {
      if (!gateOn(g)) return 'off';
      if (noBagrut) return 'nodata';
      const list = real.filter(b => b.gate === g);
      return !list.length ? 'pass' : list.some(b => b.hard) ? 'fail' : 'partial';
    };

    /* סיבות חשד שאינן כבר מפורטות בבדיקת הרכזת (שאלון עולים שזוהה גם כסמל זר או קונפליקט רמות קבוצה שמוצג שם): התצוגה מציגה "חשד לחריג" לצד "נדרשת החלטת רכזת" רק בגינן */
    const suspectExtra = potential.reasons.filter(r =>
      !reviewCodes.some(f => f.reason === 'immigrant' && r === immigrantReason(f.code)) &&
      !groupConflicts.some(c => c.text.startsWith(r)));
    potential.reasons.push(...reviewReasons, ...reviewCodes.map(f => `שאלון ${f.code} אינו ממופה למסלול — דורש החלטת רכזת`));
    potential.isPotentialException = potential.reasons.length > 0;
    potential.reason = potential.reasons.join(' · ');
    const atRisk = tier === 4;

    const ev = {
      tz, mode: 'full', tier, autoTier, manual, reviewHold, exception: ex, ...units,
      rank: ctx.rank, atRisk,
      cohortId: Config.getCohortIdForGrade(t.gradeKey), cohortName: Config.getCohortNameForGrade(t.gradeKey),
      advisoryHints: noBagrut ? [] : facts.advisoryHints(subjects),
      overrideStatus: manual ? resolvedOverrideKey : '', exceptionReason: manual ? ex.reason : '',
      ...(invalidOverrideStatus ? { invalidOverrideStatus } : {}),
      isPotentialException: potential.isPotentialException, potentialExceptionReason: potential.reason, suspect: potential.reasons, suspectExtra,
      manualReview: {
        required: reviewRequired,
        foreignCodes,
        reasons: reviewReasons,
        ...(hasMixedLevelHold ? { mixedLevelHold: true } : {}),
        ...(groupConflicts.length ? { groupLevelConflicts: groupConflicts } : {}),
        ...(vaultConflicts.length ? { vaultConflicts } : {}),
        ...(invalidOverrideStatus ? { invalidOverrideStatus } : {})
      },
      tierText: manual ? ov.label : noBagrut ? NO_BAGRUT_TEXT : reviewHold ? `${tierTexts[autoTier]} — ממתין להחלטת רכזת` : tierTexts[tier],
      gates: { 1: gateStatus(1), 2: gateStatus(2), 3: gateStatus(3) },
      subjects, major, internals, blockers, notes, usedForecast, reverse, savable, compensation: classificationBlockers.some(b => !b.info) ? null : (ctx.compensation || null),
      reverseText: reverse.map(r => `${r.subject}: ${r.text}`).join(' | '),
      singleBlocker: !manual && !noBagrut && classificationBlockers.filter(b => !b.info).length === 1,
      diagnostic: manual
        ? `⚡ ${ov.label}${ex.reason ? ` – ${ex.reason}` : ''} | חישוב אוטומטי: ${autoDiag}`
        : noBagrut ? NO_BAGRUT_TEXT : reviewHold ? `🔎 ממתין להחלטת רכזת | חישוב אוטומטי: ${autoDiag}` : autoDiag
    };
    return { ev, ctx };
  }

  /**
   * מצב תעודה סופית לסוף י״ב: כל השאלונים נדרשים (rank = 12), מקצוע חלקי הוא חוסר,
   * ומינימום היח"ל (ברירת מחדל 21) נאכף. מחזיר { ev, ctx } להפעלת decorators במעטפת.
   */
  function evalFinalDiploma(facts) {
    if (!facts || !facts.ctx) throw new Error('BagrutPolicies.evalFinalDiploma: נדרשות עובדות חניך תקינות');
    const finalCtx = { ...facts.ctx, ord: 12, rank: 12 };
    const finalFacts = { ...facts, ctx: finalCtx };
    const state = runGates(finalFacts);
    const minUnits = Number(finalCtx.rules && finalCtx.rules.minUnits) || 21;
    if (state.units.totalUnits < minUnits) {
      state.B.push({ gate: 1, k: 'units', hard: true, text: `חסרות יח"ל לזכאות: ${state.units.totalUnits} מתוך ${minUnits}` });
    }
    return decide(finalFacts, state, TIER_TEXT.full);
  }

  /**
   * שקע עתידי: מנוע זכאות לתעודה טכנולוגית (מסלולי הנדסאים / טכנאים – שאלוני מה"ט וכו').
   * עדיין לא ממומש ואינו משתתף בניתוב של BagrutEngine.evaluate; קיים כדי שהוספת המסלול
   * לא תדרוש שינוי מבני נוסף: יקבל facts ויחזיר החלטת מדיניות באותו מבנה ev.
   */
  function evalTechDiploma() {
    return { implemented: false };
  }

  return { evalFinalDiploma, evalTechDiploma, TIER_TEXT, OVERRIDE, reverseNeed };
})();
