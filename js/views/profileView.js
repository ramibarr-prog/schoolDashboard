(function () {
  'use strict';
  const E = Util.esc;
  const $ = id => document.getElementById(id);
  const setHtml = (id, html) => { const el = $(id); if (el) el.innerHTML = html; return el; };
  const setText = (id, text) => { const el = $(id); if (el) el.textContent = text; };
  const RECENT_KEY = 'sd.profile.recent.v1';
  const RECENT_MAX = 6;
  const MAIN_TABS = ['current', 'bagrut', 'groups', 'accommodations'];
  const passingScore = (score, subject) => SignalEngine.isPassingScore(score, { social: Util.norm(subject) === Util.norm('מעורבות חברתית') });
  function formatDisplayDate(raw) {
    const s = String(raw == null ? '' : raw).trim();
    if (!s) return '—';
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|T)/);
    return m ? `${m[3]}.${m[2]}.${m[1]}` : s;
  }
  function dateMarkup(raw) {
    const formatted = formatDisplayDate(raw);
    return formatted === '—' ? '—' : `<span class="p360-date" dir="ltr">${E(formatted)}</span>`;
  }
  const detailKey = el => el.dataset.p360Sec ? `section:${el.dataset.p360Sec}` :
    el.dataset.p360Detail ? `detail:${el.dataset.p360Detail}` :
      el.dataset.trackingDetails ? `tracking:${el.dataset.trackingDetails}` : '';

  function readRecentTzs() {
    try {
      const raw = localStorage.getItem(RECENT_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter(x => typeof x === 'string' && x.trim()) : [];
    } catch { return []; }
  }

  function recordRecentTz(tz) {
    if (!tz || typeof Store === 'undefined' || !Store.trainees || !Store.trainees.has(tz)) return;
    try {
      const next = [tz, ...readRecentTzs().filter(x => x !== tz)].slice(0, RECENT_MAX);
      localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {}
  }

  function rememberProfileSections(state, body) {
    const sheet = body && body.querySelector('[data-profile-tz]');
    if (!sheet || sheet.dataset.profileTz !== state.profile.sectionsTz) return;
    body.querySelectorAll('details').forEach(el => {
      const key = detailKey(el);
      if (key) state.profile.openSections[key] = el.open;
    });
  }

  function selectProfileTab(scope, id) {
    const body = $('profBody');
    if (!body) return;
    body.querySelectorAll(`[data-profile-tabs="${scope}"] [role="tab"]`).forEach(el => {
      const selected = el.dataset.sub === id;
      el.setAttribute('aria-selected', String(selected));
      el.setAttribute('aria-pressed', String(selected));
    });
    body.querySelectorAll(`[data-profile-panel="${scope}"]`).forEach(el => { el.hidden = el.dataset.sub !== id; });
  }

  function matchStudent(t, query, classFilter) {
    if (classFilter && classFilter !== 'all' && t.classKey !== classFilter) return false;
    const q = Util.norm(query || '');
    if (!q) return true;
    const name = Util.norm(t.name || '');
    const tz = String(t.tz || '');
    const cls = Util.norm(Config.classLabel(t.classKey) || t.classKey || '');
    return name.includes(q) || tz.includes(q) || cls.includes(q);
  }

  /** תא תיאור עובדתי לשאלון בודד מתוך רשומות משו״ב / כספת 30% בלבד (ללא מנוע זכאות) */
  function factualCompTip(tz, c, rules) {
    const q = (rules.questionnaires || {})[c.code];
    const title = `שאלון ${c.code}${q && q.name ? ` – ${q.name}` : ''}${c.weight ? ` (${c.weight}%)` : ''}`;
    if (c.fromVault30 && typeof Vault30 !== 'undefined') return `${title} | ${Vault30.tooltip(c.vaultNote)}`;
    const attempts = Store.attemptsOf(tz).filter(a => String(a.code) === String(c.code));
    if (!attempts.length) return `${title} | טרם דווח`;
    const best = BagrutFacts.pickBestAttempt(attempts) || attempts[0];
    const parts = [];
    if (best.submission) parts.push(`הגשה ${best.submission}`);
    if (best.exam) parts.push(`בחינה ${best.exam}`);
    if (best.final) parts.push(`סופי ${best.final}`);
    if (best.moed) parts.push(best.moed);
    return `${title}${parts.length ? ` | ${parts.join(' · ')}` : ''}`;
  }

  /** איסוף עובדות בגרות גולמיות בלבד לתיק חניך — מ-BagrutFacts, Store ו-Vault30, ללא מנוע זכאות */
  function buildProfileBagrutFacts(t, rules) {
    const useVault30 = typeof Vault30 !== 'undefined' && typeof Vault30.isActive === 'function' ? Vault30.isActive() : false;
    const ctx = BagrutFacts.buildCtx(t, { fullMode: true, useCurrent: false, ignoreInternals: false, sim100: false, useVault30 });
    const requiredUnits = (rules.gates && rules.gates.major && rules.gates.major.requiredUnits) || 5;
    const activeCore = BagrutFacts.activeOnly(rules.coreSubjects);

    const subjects = activeCore.map(def => {
      let units = Number(def.units) || 0;
      let level = null;
      let levelSource = '';
      if (def.variableUnits) {
        const choice = BagrutFacts.levelChoice(t.tz, def);
        level = choice && choice.level ? String(choice.level) : null;
        levelSource = choice && choice.source ? choice.source : '';
        units = level ? Number(level) : 0;
      }
      const rawComps = def.variableUnits ? (level ? BagrutFacts.activeOnly((def.levels || {})[level] || []) : []) : BagrutFacts.activeOnly(def.components || []);
      const comps = rawComps.map(c => BagrutFacts.resolveComp(t.tz, c, rawComps, ctx));
      const nums = comps.filter(c => c.state === 'num');
      const numWeight = nums.reduce((sum, c) => sum + (Number(c.weight) || 0), 0);
      const totalWeight = comps.reduce((sum, c) => sum + (Number(c.weight) || 0), 0);
      const reportedAvg = numWeight > 0
        ? nums.reduce((sum, c) => sum + (c.reportedNum ?? c.num) * (Number(c.weight) || 0), 0) / numWeight
        : (nums.length ? nums.reduce((sum, c) => sum + (c.reportedNum ?? c.num), 0) / nums.length : null);
      const reportedCount = comps.filter(c => c.state !== 'missing' || c.failed || c.blocked).length;
      const groups = Store.groupsOf(t.tz).filter(g => !g.reinforcement && Util.matchKeywords(g.subject, def.keywords));
      return {
        id: def.id, name: def.name, variableUnits: !!def.variableUnits, def,
        units, level, levelSource, comps, nums, numWeight, totalWeight, reportedAvg, reportedCount, groups
      };
    });

    const majors = BagrutFacts.activeOnly(rules.majors).filter(m => m.id !== 'english').map(m => {
      const codes = BagrutFacts.majorCodesOf(m);
      const groups = Store.groupsOf(t.tz).filter(g => !g.reinforcement && Util.matchKeywords(g.subject, m.keywords));
      const enrolled = BagrutFacts.enrolledInMajor(t.tz, m, requiredUnits);
      const mComps = BagrutFacts.majorComponentsOf(m).map(comp => {
        const res = BagrutFacts.bestResult(t.tz, comp.codes || []);
        let state = 'missing', num = null, code = (comp.codes || [])[0] || '', fromVault30 = false, vaultNote = '';
        let failed = false, blocked = false;
        if (res && res.kind !== 'none') {
          code = res.code || code;
          state = res.exempt ? 'exempt' : res.kind;
          num = res.kind === 'num' ? res.num : null;
          failed = res.kind === 'fail';
          blocked = !!res.block;
        } else if (useVault30 && typeof Vault30 !== 'undefined' && typeof Vault30.lookup === 'function') {
          for (const candidate of (comp.codes || [])) {
            const hit = Vault30.lookup(t.tz, candidate);
            if (hit) { code = candidate; state = 'num'; num = hit.score; fromVault30 = true; vaultNote = hit.note || ''; break; }
          }
        }
        return {
          code, codes: comp.codes || [], name: comp.name || '', weight: Number(comp.weight) || 0,
          internal: !!comp.internal, optional: !!comp.optional, extraUnits: Number(comp.extraUnits) || 0,
          state, num, reportedNum: num, failed, blocked, fromVault30, vaultNote
        };
      });
      const hasAnyAttempt = mComps.some(c => c.state !== 'missing' || c.failed || c.blocked);
      if (!enrolled && !hasAnyAttempt && !groups.length) return null;
      const mandatory = mComps.filter(c => !c.optional);
      const nums = mandatory.filter(c => c.state === 'num');
      const numW = nums.reduce((sum, c) => sum + (Number(c.weight) || 0), 0);
      const reportedAvg = numW > 0
        ? nums.reduce((sum, c) => sum + c.num * (Number(c.weight) || 0), 0) / numW
        : (nums.length ? nums.reduce((sum, c) => sum + c.num, 0) / nums.length : null);
      return { id: m.id, name: m.name, def: m, units: Number(m.units) || 5, codes, groups, comps: mComps, reportedAvg, hasAnyAttempt };
    }).filter(Boolean);

    const internals = BagrutFacts.activeOnly(rules.internals).map(it => {
      const res = BagrutFacts.bestResult(t.tz, it.codes || [], { numericBlock: false });
      const social = it.scale === '1-4' || it.id === 'social';
      let state = 'missing', value = null;
      if (res && res.kind !== 'none') {
        if (res.exempt) state = 'exempt';
        else if (res.kind === 'pass') state = 'pass';
        else if (res.kind === 'fail' || res.block) state = 'fail';
        else if (res.kind === 'num') {
          value = res.num;
          state = SignalEngine.isPassingScore(res.num, { social }, rules) ? 'num-pass' : 'num-fail';
        }
      }
      return { id: it.id, name: it.name, codes: it.codes || [], state, value };
    });

    const foreignCodes = BagrutFacts.detectForeignCodes(t.tz, ctx).filter(f => !f.informational && f.code && f.code !== 'פנימי');
    return { subjects, majors, internals, foreignCodes };
  }

  /**
   * פונקציה טהורה לחלוקת מקצועות הבגרות והפנימיים של חניך לשלוש קבוצות עובדתיות:
   * 1. passed (סיים בהצלחה)
   * 2. open (פתוח להשלמה)
   * 3. failed (נכשל / חסום / לבדיקה)
   * מכבדת את מתג כספת 30% הפעיל ואינה משנה שום מצב ב-Store/Config/Tracking.
   */
  function classifyBagrutBuckets(t, evInput, rulesOrOpts) {
    const opts = rulesOrOpts && !Array.isArray(rulesOrOpts.coreSubjects) ? rulesOrOpts : {};
    const rules = rulesOrOpts && Array.isArray(rulesOrOpts.coreSubjects)
      ? rulesOrOpts
      : (opts.rules || (t && typeof Config !== 'undefined' && typeof Config.rulesForGrade === 'function'
        ? Config.rulesForGrade(t.gradeKey)
        : Config.rules()));
    const useVault30 = opts.useVault30 !== undefined
      ? !!opts.useVault30
      : (typeof Vault30 !== 'undefined' && typeof Vault30.isActive === 'function' ? Vault30.isActive() : false);

    let ev = evInput;
    if (!ev && t && typeof BagrutFacts !== 'undefined' && typeof BagrutPolicies !== 'undefined') {
      ev = Config.withRulesForGrade(t.gradeKey, () => {
        const facts = BagrutFacts.buildStudentFacts(t.tz, t, {
          fullMode: true, useCurrent: false, ignoreInternals: false, sim100: false, useVault30
        });
        return BagrutPolicies.evalFinalDiploma(facts).ev;
      });
    }
    const safeEv = ev || { subjects: [], major: { cands: [] }, internals: [], manualReview: {}, totalUnits: 0 };
    const passGrade = Number(rules && rules.passGrade) || 55;
    const compMin = Number(rules && rules.compensationMin) || 45;
    const pc = typeof Config !== 'undefined' && typeof Config.pointsCompensation === 'function'
      ? Config.pointsCompensation()
      : { enabled: true, minScore: 5 };
    const pcMin = Number(pc && pc.minScore) || 5;
    const requiredMajorUnits = (rules && rules.gates && rules.gates.major && rules.gates.major.requiredUnits) || 5;
    const minUnits = Number(rules && rules.minUnits) || 21;

    const mr = safeEv.manualReview || {};
    const activeForeign = (mr.foreignCodes || []).filter(f => f && !f.informational);
    const vaultConflictIds = new Set((mr.vaultConflicts || []).map(v => v.subjectId).filter(Boolean));
    const groupConflictIds = new Set((mr.groupLevelConflicts || []).map(g => g.subjectId).filter(Boolean));
    const otherLevelBySubj = new Map();
    activeForeign.filter(f => f.reason === 'other-level' && f.subjectId).forEach(f => {
      const list = otherLevelBySubj.get(f.subjectId) || [];
      list.push(f);
      otherLevelBySubj.set(f.subjectId, list);
    });
    const mixedIds = new Set(
      t && typeof BagrutFacts !== 'undefined' && typeof BagrutFacts.detectMixedLevels === 'function'
        ? BagrutFacts.detectMixedLevels(t.tz, rules).map(m => m.subjectId)
        : []
    );

    const passed = [];
    const open = [];
    const failed = [];

    const numericFailTag = (rounded, isCritical) => {
      if (isCritical || rounded === 0 || (rounded != null && rounded >= 1 && rounded <= 4)) {
        return { tag: 'חובה — ללא פיצוי', tagKind: 'no-comp', reason: isCritical ? 'critical' : rounded === 0 ? 'zero' : 'block' };
      }
      if (rounded != null && rounded >= pcMin && rounded < compMin) {
        return { tag: 'בטווח פיצוי (5–44)', tagKind: 'comp-range', reason: 'comp-range' };
      }
      return { tag: 'נכשל (45–54)', tagKind: 'comp-45-54', reason: 'comp-45-54' };
    };

    /* 1. מקצועות חובה וליבה + אנגלית ומתמטיקה */
    (safeEv.subjects || []).forEach(s => {
      const comps = Array.isArray(s.comps) ? s.comps : [];
      const usedVault30 = comps.some(c => c.fromVault30);
      const hasVaultConflict = vaultConflictIds.has(s.id) || comps.some(c => c.fromVault30 && c.vaultConflict);
      const hasMixedLevel = !!(s.variableUnits && (mixedIds.has(s.id) || otherLevelBySubj.has(s.id) || groupConflictIds.has(s.id)));
      const isExemptReview = !!s.exempt || comps.some(c => c.state === 'exempt');
      const hasBlock = comps.some(c => c.blocked);
      const hasExplicitFail = comps.some(c => c.failed && !c.blocked);
      const reportedNums = comps.filter(c => c.state === 'num');
      const reportedCount = comps.filter(c => c.state !== 'missing' || c.failed || c.blocked).length;
      const allResolved = comps.length > 0 && comps.every(c => c.state === 'num' || c.state === 'pass');
      const weightedScore = s.final != null ? s.final : (s.reportedScore != null ? s.reportedScore : null);
      const roundedScore = weightedScore != null ? Math.round(weightedScore) : null;
      const isCritical = !!(s.critical || s.id === 'hebrew');
      const extraComps = hasMixedLevel && otherLevelBySubj.has(s.id)
        ? otherLevelBySubj.get(s.id).map(f => ({
            code: f.code,
            state: f.grade != null ? 'num' : f.status === 'pass' ? 'pass' : 'missing',
            num: f.grade,
            reportedNum: f.grade,
            failed: f.status === 'fail',
            blocked: false,
            internal: null,
            weight: 0,
            alternative: true
          }))
        : [];
      const detailComps = extraComps.length ? [...comps, ...extraComps] : comps;

      const baseItem = {
        id: `core:${s.id}`,
        subjectId: s.id,
        name: s.name,
        kind: s.variableUnits ? 'modular' : 'core',
        kindLabel: 'ליבה',
        units: Number(s.units) || 0,
        comps: detailComps,
        score: weightedScore,
        allPass: !!s.allPass,
        exempt: isExemptReview,
        autoExempt: false,
        usedVault30,
        hasBlock
      };

      if (isExemptReview || hasVaultConflict || hasMixedLevel) {
        const reason = isExemptReview ? 'exempt-review' : hasVaultConflict ? 'vault-conflict' : 'mixed-levels';
        failed.push({ ...baseItem, tag: 'לבדיקת רכזת', tagKind: 'review', reason, statusText: 'לבדיקת רכזת' });
        return;
      }
      if (hasBlock) {
        failed.push({ ...baseItem, tag: 'חובה — ללא פיצוי', tagKind: 'no-comp', reason: 'block', statusText: 'חובה — ללא פיצוי' });
        return;
      }
      if (hasExplicitFail) {
        failed.push({ ...baseItem, tag: 'חובה — ללא פיצוי', tagKind: 'no-comp', reason: 'fail', statusText: 'חובה — ללא פיצוי' });
        return;
      }
      if (allResolved) {
        if (s.allPass || (roundedScore != null && roundedScore >= passGrade)) {
          passed.push({ ...baseItem, statusText: 'עבר' });
        } else {
          const info = numericFailTag(roundedScore, isCritical);
          failed.push({ ...baseItem, ...info, statusText: info.tag });
        }
        return;
      }
      if (reportedCount > 0) {
        const hasZeroComp = reportedNums.some(c => Math.round(c.reportedNum ?? c.num) === 0);
        const failingComps = reportedNums.filter(c => Math.round(c.reportedNum ?? c.num) < passGrade);
        if (hasZeroComp) {
          failed.push({ ...baseItem, tag: 'חובה — ללא פיצוי', tagKind: 'no-comp', reason: 'zero', statusText: 'חובה — ללא פיצוי' });
          return;
        }
        if (failingComps.length > 0) {
          const rep = roundedScore != null ? roundedScore : Math.round(failingComps[0].reportedNum ?? failingComps[0].num);
          const info = numericFailTag(rep, isCritical);
          failed.push({ ...baseItem, ...info, statusText: info.tag });
          return;
        }
        open.push({
          ...baseItem,
          statusText: comps.length ? `דווחו ${reportedCount} מתוך ${comps.length}` : 'דווח חלקית'
        });
        return;
      }
      open.push({ ...baseItem, statusText: s.group ? 'משובץ · טרם דווח' : 'טרם דווח' });
    });

    /* 2. מגמות ומקצועות בחירה (ללא כפילות של מתמטיקה 5 יח״ל) */
    const realMajors = ((safeEv.major && safeEv.major.cands) || []).filter(c => c && !c.coreId);
    if (!realMajors.length) {
      open.push({
        id: 'major:missing',
        subjectId: 'major',
        name: `מגמה (${requiredMajorUnits} יח״ל)`,
        kind: 'major',
        kindLabel: 'מגמה',
        units: requiredMajorUnits,
        comps: [],
        score: null,
        allPass: false,
        exempt: false,
        autoExempt: false,
        usedVault30: false,
        hasBlock: false,
        placeholder: true,
        statusText: 'טרם דווח'
      });
    } else {
      realMajors.forEach(m => {
        const comps = Array.isArray(m.components) ? m.components : [];
        const mandatory = comps.filter(c => !c.optional);
        const reportedCount = mandatory.filter(c => c.state !== 'missing' || c.failed || c.blocked).length;
        const hasBlock = !!m.blocked || mandatory.some(c => c.blocked);
        const hasFail = !!m.failed || m.status === 'fail' || mandatory.some(c => c.failed || (c.state === 'num' && Math.round(c.num) < passGrade));
        const score = m.grade != null ? m.grade : (m.bagrut != null ? m.bagrut : null);
        const usedVault30 = comps.some(c => c.fromVault30);
        const baseItem = {
          id: `major:${m.id}`,
          subjectId: m.id,
          name: m.name,
          kind: 'major',
          kindLabel: 'מגמה',
          units: Number(m.units) || requiredMajorUnits,
          comps,
          score,
          allPass: !!(m.bagrutPass && score == null),
          exempt: !!m.exempt,
          autoExempt: false,
          usedVault30,
          hasBlock
        };
        if (m.exempt) {
          failed.push({ ...baseItem, tag: 'לבדיקת רכזת', tagKind: 'review', reason: 'exempt-review', statusText: 'לבדיקת רכזת' });
        } else if (hasBlock || hasFail) {
          failed.push({ ...baseItem, tag: 'חובה — ללא פיצוי', tagKind: 'no-comp', reason: hasBlock ? 'block' : 'major-fail', statusText: 'חובה — ללא פיצוי' });
        } else if (m.complete && m.status === 'pass') {
          passed.push({ ...baseItem, statusText: 'עבר' });
        } else {
          open.push({
            ...baseItem,
            statusText: reportedCount > 0 && mandatory.length
              ? `דווחו ${reportedCount} מתוך ${mandatory.length}`
              : (m.enrolled ? 'משובץ · טרם דווח' : 'טרם דווח')
          });
        }
      });
    }

    /* 3. מקצועות שער 3 (פנימיים) */
    (safeEv.internals || []).forEach(it => {
      const def = ((rules && rules.internals) || []).find(x => x.id === it.id);
      const label = it.id === 'pe' ? 'חינוך גופני' : it.name;
      const code = (def && def.codes && def.codes[0]) || '';
      const isNum = typeof it.value === 'number';
      const social = !!(def && (def.scale === '1-4' || def.id === 'social')) || it.id === 'social';
      const compState = it.done && it.exempt ? 'exempt'
        : isNum ? 'num'
        : it.value === 'pass' ? 'pass'
        : it.exempt ? 'exempt'
        : 'missing';
      const comps = code ? [{
        code,
        internal: true,
        weight: 0,
        state: compState,
        num: isNum ? it.value : null,
        reportedNum: isNum ? it.value : null,
        failed: !!it.explicitFail,
        blocked: false,
        social
      }] : [];
      const baseItem = {
        id: `internal:${it.id}`,
        subjectId: it.id,
        name: label,
        kind: 'internal',
        kindLabel: 'פנימי',
        units: 0,
        comps,
        score: isNum ? it.value : null,
        allPass: !!(it.done && !isNum && !it.exempt),
        exempt: !!it.exempt,
        autoExempt: !!(it.done && it.exempt),
        usedVault30: false,
        hasBlock: false,
        social
      };
      if (it.done) {
        passed.push({ ...baseItem, statusText: it.exempt ? 'פטור אוטומטי (2 מדעיות)' : 'עבר' });
      } else if (it.exempt) {
        failed.push({ ...baseItem, tag: 'לבדיקת רכזת', tagKind: 'review', reason: 'exempt-review', statusText: 'לבדיקת רכזת' });
      } else if (it.explicitFail || it.value === 'fail' || isNum) {
        failed.push({ ...baseItem, tag: 'חובה — ללא פיצוי', tagKind: 'no-comp', reason: 'internal-fail', statusText: 'חובה — ללא פיצוי' });
      } else {
        open.push({ ...baseItem, statusText: it.inGroup ? 'משובץ · טרם דווח' : 'טרם דווח' });
      }
    });

    /* 4. שאלונים זרים (שאינם other-level, שכבר שויכו למקצוע הרב-רמתי) */
    activeForeign.filter(f => f.reason !== 'other-level').forEach(f => {
      const comp = {
        code: f.code,
        internal: null,
        weight: 0,
        state: f.grade != null ? 'num' : f.status === 'pass' ? 'pass' : 'missing',
        num: f.grade,
        reportedNum: f.grade,
        failed: f.status === 'fail',
        blocked: false
      };
      failed.push({
        id: `foreign:${f.code}`,
        subjectId: f.subjectId || f.code,
        name: f.subject ? `${f.subject} (שאלון ${f.code})` : `שאלון ${f.code}`,
        kind: 'foreign',
        kindLabel: 'שאלון זר',
        units: 0,
        comps: [comp],
        score: f.grade != null ? f.grade : null,
        allPass: f.status === 'pass',
        exempt: false,
        autoExempt: false,
        usedVault30: false,
        hasBlock: false,
        tag: 'לבדיקת רכזת',
        tagKind: 'review',
        reason: 'foreign-code',
        statusText: 'לבדיקת רכזת'
      });
    });

    return {
      order: ['passed', 'open', 'failed'],
      passed,
      open,
      failed,
      counts: {
        passed: passed.length,
        open: open.length,
        failed: failed.length,
        earnedUnits: Number(safeEv.totalUnits) || 0,
        minUnits
      }
    };
  }

  window.ProfileView = {
  classifyBagrutBuckets,

  setBagrutMode(mode) {
    const next = mode === 'buckets' ? 'buckets' : 'subjects';
    if (!this.state.profile) this.state.profile = {};
    if ((this.state.profile.bagrutMode || 'subjects') === next) return;
    this.state.profile.bagrutMode = next;
    this.dirty.add('profile');
    this.renderTab('profile');
  },

  jumpToBucket(bucketKey) {
    const key = ['passed', 'open', 'failed'].includes(bucketKey) ? bucketKey : '';
    if (!key || typeof document === 'undefined') return;
    const target = document.querySelector(`#panel-profile [data-p360-bucket="${key}"]`);
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  },
  selectMainTab(tabId) {
    const next = MAIN_TABS.includes(tabId) ? tabId : 'current';
    this.state.profile.activeTab = next;
    this.state.profileSection = next === 'accommodations' ? 'accommodations' : 'overview';
    const body = $('profBody');
    if (!body || !body.querySelector('[data-p360-tabs]')) {
      this.dirty.add('profile');
      this.renderTab('profile');
      return;
    }
    body.querySelectorAll('[data-p360-tabs] [role="tab"]').forEach(el => {
      const selected = el.dataset.profileTab === next;
      el.setAttribute('aria-selected', String(selected));
      el.classList.toggle('is-active', selected);
    });
    body.querySelectorAll('[data-p360-panel]').forEach(el => {
      el.hidden = el.dataset.p360Panel !== next;
    });
  },

  openFinder() {
    this.state.navOrigin = null;
    this._histPushed = false;
    this.state.profileTz = null;
    this.state.profile.searchQuery = '';
    this.state.profile.searchClass = 'all';
    this.dirty.add('profile');
    this.renderTab('profile');
    this.scrollToTop();
  },

  pickStudent(tz) {
    if (!tz || !Store.trainees.has(tz)) return;
    recordRecentTz(tz);
    this.state.profileTz = tz;
    this.dirty.add('profile');
    this.renderTab('profile');
    this.scrollToTop();
  },

  profTab(id) {
    this.state.profTab = id;
    selectProfileTab('source', id);
  },

  profileSadinTab(id) {
    this.state.profile.sadinTab = id;
    selectProfileTab('sadin', id);
  },

  profileSubjectUnits(tz, s, def) {
    if (!def || !Number(s.units)) return null;
    const groups = Store.groupsOf(tz);
    const matching = groups.filter(g => !g.reinforcement && Util.matchKeywords(g.subject, def.keywords));
    const recorded = s.comps.filter(c => c.state === 'num' || c.state === 'pass');
    if (!matching.length && !recorded.length && Store.currentGrade(tz, def.keywords) == null) return null;
    if (s.variableUnits && !matching.some(g => String(g.units) === String(s.units))) {
      const otherCodes = new Set(Object.entries(def.levels || {}).filter(([level]) => level !== String(s.units)).flatMap(([, comps]) => comps.flatMap(c => c.codes)));
      if (!recorded.some(c => !otherCodes.has(c.code))) return null;
    }
    return Number(s.units);
  },

  profileComponents(comps, variable) {
    const detail = comps.map((c, i) => {
      const q = Config.rules().questionnaires[c.code];
      const match = q && (q.name || '').match(/שאלון\s+([א-ת])(?:$|[\s"'׳״–-])/);
      const label = variable && comps.length > 1 ? `שאלון ${match ? `${match[1]}׳` : i + 1}: ` : '';
      const value = c.state === 'num' ? Util.fmt(c.reportedNum ?? c.num, 1) : c.state === 'exempt' ? 'פטור' : c.state === 'pass' ? 'עבר' : c.failed || c.blocked ? 'לא עבר' : '—';
      return `${label}${value} (שאלון ${c.code}${c.weight ? ` · ${c.weight}%` : ''})`;
    }).join(' | ');
    const nums = comps.filter(c => c.state === 'num');
    const weight = nums.reduce((sum, c) => sum + (Number(c.weight) || 0), 0);
    const score = weight ? nums.reduce((sum, c) => sum + (c.reportedNum ?? c.num) * (Number(c.weight) || 0), 0) / weight :
      nums.length ? nums.reduce((sum, c) => sum + (c.reportedNum ?? c.num), 0) / nums.length : null;
    const exempt = comps.some(c => c.state === 'exempt');
    const value = exempt ? 'פטור' : score != null ? Util.fmt(score, 0) : comps.some(c => c.failed || c.blocked) ? 'לא עבר' : comps.some(c => c.state === 'pass') ? 'עבר' : '—';
    const vaultComp = nums.find(c => c.fromVault30);
    const vaultTip = vaultComp && typeof Vault30 !== 'undefined' ? Vault30.tooltip(vaultComp.vaultNote) : '';
    const fullDetail = vaultTip ? (detail ? `${vaultTip} | ${detail}` : vaultTip) : detail;
    const cls = exempt ? 'text-amber-700 font-semibold' : score != null && score < Config.rules().passGrade || value === 'לא עבר' ? 'score-alert' : value === '—' ? 'p360-val-empty' : 'p360-comp-num';
    const vCls = vaultComp ? ' vault30-mark' : '';
    const valCls = value === '—' ? '' : '';
    return `<span class="whitespace-nowrap ${cls}${vCls}${valCls}" title="${E(fullDetail)}">${E(value)}</span>`;
  },

  /** בכניסה ממסך אחר נשמר סדר הניווט של טבלת המקור; בכניסה ישירה פתוח לכל המצבת */
  profileList() {
    const o = this.state.navOrigin;
    const ordered = o && o.orderedTzList ? o.orderedTzList.map(tz => Store.trainees.get(tz)).filter(Boolean) : [];
    if (ordered.length) return ordered;
    return this.sortTrainees(Store.traineeList());
  },

  renderTrainee360Panel() {
    if ($('panel-profile') && !$('weakness-styles')) {
      const link = document.createElement('link');
      link.id = 'weakness-styles'; link.rel = 'stylesheet'; link.href = 'css/style.css';
      document.head.appendChild(link);
    }
    this.renderTrainee360Inner();
  },

  renderProfileFinder() {
    const panel = $('panel-profile'), nav = $('profNav'), header = $('profHeader');
    if (panel) panel.classList.add('is-finder');
    if (nav) nav.hidden = true;
    if (header) header.hidden = true;

    const all = this.sortTrainees(Store.traineeList());
    if (!Store.hasData() || !all.length) {
      setHtml('profBody', `
        <div class="p360-finder" data-prof-finder>
          <div class="p360-finder-card">
            <h1 class="p360-finder-title">תיק חניך</h1>
            <p class="p360-finder-sub">טרם נטענה מצבת חניכים. לאחר טעינת הנתונים ניתן לאתר כאן כל חניך.</p>
          </div>
        </div>`);
      return;
    }

    const classes = [...new Set(all.map(t => t.classKey).filter(Boolean))].sort((a, b) => natural(a, b));
    const q = this.state.profile.searchQuery || '';
    const cls = this.state.profile.searchClass || 'all';
    const recent = readRecentTzs().map(tz => Store.trainees.get(tz)).filter(Boolean).slice(0, RECENT_MAX);

    const resultsMarkup = (query, classKey) => {
      const hasFilter = !!(query && query.trim()) || (classKey && classKey !== 'all');
      if (!hasFilter) return '';
      const hits = all.filter(t => matchStudent(t, query, classKey)).slice(0, 24);
      if (!hits.length) return '<p class="p360-finder-empty">לא נמצאו חניכים תואמים לחיפוש.</p>';
      return `<div class="p360-finder-list" role="listbox" aria-label="תוצאות איתור חניך">${hits.map((t, i) => `
        <button type="button" class="p360-finder-row${i === 0 ? ' is-active' : ''}" role="option" aria-selected="${i === 0}" data-act="profPickStudent" data-tz="${E(t.tz)}">
          <span class="p360-finder-name">${E(t.name)}</span>
          <span class="p360-finder-meta">${E(Config.classLabel(t.classKey))} · שכבה ${E(Util.gl(t.gradeKey))} · ${E(t.tz)}</span>
        </button>`).join('')}</div>`;
    };

    setHtml('profBody', `
      <div class="p360-finder" data-prof-finder>
        <div class="p360-finder-card">
          <div class="p360-finder-head">
            <h1 class="p360-finder-title">תיק חניך</h1>
            <p class="p360-finder-sub">איתור חניך לפי שם, תעודת זהות או כיתה</p>
          </div>
          <div class="p360-finder-controls">
            <input type="search" id="profFinderInput" class="p360-finder-input" value="${E(q)}" placeholder="חיפוש לפי שם פרטי, משפחה או ת״ז..." autocomplete="off" aria-label="חיפוש חניך">
            <select id="profFinderClass" class="p360-finder-class" aria-label="סינון לפי כיתה">
              <option value="all">כל הכיתות</option>
              ${classes.map(c => `<option value="${E(c)}"${c === cls ? ' selected' : ''}>${E(Config.classLabel(c))}</option>`).join('')}
            </select>
          </div>
          <div id="profFinderResults" class="p360-finder-results">${resultsMarkup(q, cls)}</div>
          ${recent.length ? `
            <div class="p360-finder-recent" aria-label="חניכים שנפתחו לאחרונה">
              <div class="p360-finder-recent-label">נפתחו לאחרונה</div>
              <div class="p360-finder-recent-grid">${recent.map(t => `
                <button type="button" class="p360-recent-btn" data-act="profPickStudent" data-tz="${E(t.tz)}">
                  <span class="p360-recent-name">${E(t.name)}</span>
                  <span class="p360-recent-cls">${E(Config.classLabel(t.classKey))}</span>
                </button>`).join('')}
              </div>
            </div>` : ''}
        </div>
      </div>`);

    const input = $('profFinderInput'), classSel = $('profFinderClass'), resHost = $('profFinderResults');
    let activeIdx = 0;
    const syncHighlight = idx => {
      const items = resHost ? [...resHost.querySelectorAll('[role="option"]')] : [];
      if (!items.length) { activeIdx = -1; return; }
      activeIdx = ((idx % items.length) + items.length) % items.length;
      items.forEach((btn, i) => {
        const on = i === activeIdx;
        btn.classList.toggle('is-active', on);
        btn.setAttribute('aria-selected', String(on));
        if (on && typeof btn.scrollIntoView === 'function') btn.scrollIntoView({ block: 'nearest' });
      });
    };
    const updateResults = () => {
      this.state.profile.searchQuery = input ? input.value : '';
      this.state.profile.searchClass = classSel ? classSel.value : 'all';
      if (resHost) resHost.innerHTML = resultsMarkup(this.state.profile.searchQuery, this.state.profile.searchClass);
      activeIdx = 0;
    };
    if (input) {
      input.addEventListener('input', updateResults);
      input.addEventListener('keydown', e => {
        if (e.key === 'ArrowDown') { e.preventDefault(); syncHighlight(activeIdx + 1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); syncHighlight(activeIdx - 1); }
        else if (e.key === 'Enter') {
          const items = resHost ? [...resHost.querySelectorAll('[role="option"]')] : [];
          const chosen = items[activeIdx >= 0 ? activeIdx : 0];
          if (chosen && chosen.dataset.tz) { e.preventDefault(); ProfileView.pickStudent.call(this, chosen.dataset.tz); }
        }
      });
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => { if ($('profFinderInput') === input) input.focus({ preventScroll: true }); });
      }
    }
    if (classSel) classSel.addEventListener('change', updateResults);
  },

  renderTrainee360Inner() {
    const body = $('profBody');
    rememberProfileSections(this.state, body);
    if (body && this._profileDetailsHost !== body) {
      this._profileDetailsHost = body;
      body.addEventListener('toggle', e => {
        if (body.contains(e.target) && e.target.matches('details')) rememberProfileSections(this.state, body);
      }, true);
    }

    /* כניסה ישירה דרך הסיידבר ללא חניך נבחר ← מסך איתור שקט */
    if (this.state.tab === 'profile' && !this.state.profileTz && !this.state.navOrigin) {
      return ProfileView.renderProfileFinder.call(this);
    }

    const panel = $('panel-profile'), nav = $('profNav'), header = $('profHeader');
    if (panel) panel.classList.remove('is-finder');
    if (nav) nav.hidden = false;
    if (header) header.hidden = false;

    const list = this.profileList();
    const sel = $('profSelect');
    if (!Store.hasData() || !list.length) {
      if (sel) sel.innerHTML = '';
      setText('profName', Store.hasData() ? 'אין חניכים בסינון הנוכחי' : 'טרם נטענה מצבת חניכים');
      ['profMeta', 'profBadges', 'profBody', 'profTraffic'].forEach(id => setHtml(id, ''));
      if ($('excOpen')) $('excOpen').hidden = true;
      const nav12 = $('profGoBagrut12');
      if (nav12) nav12.remove();
      this.renderProfileNav(0, 0);
      return;
    }
    let idx = list.findIndex(t => t.tz === this.state.profileTz);
    if (idx < 0) idx = 0;
    const t = list[idx];
    if (this.state.profile.sectionsTz !== t.tz) {
      this.state.profile.sectionsTz = t.tz;
      this.state.profile.openSections = {};
    }
    return Config.withRulesForGrade(t.gradeKey, () => {
    this.state.profileTz = t.tz;
    const rules = Config.rules();
    const prereqs = SignalEngine.prerequisitesFor(t.gradeKey);
    const bagrutFacts = buildProfileBagrutFacts(t, rules);

    if (sel) sel.innerHTML = list.map(x => `<option value="${E(x.tz)}" ${x.tz === t.tz ? 'selected' : ''}>${E(Config.classLabel(x.classKey))} · ${E(x.name)}</option>`).join('');
    this.renderProfileNav(idx + 1, list.length);

    /* כרטיס זהות נקי: רמזור ליד השם, שורת מטא שקטה אחת, תגיות מערכת אוטומטיות לקריאה בלבד — ללא תגי זכאות */
    const trafficHost = $('profTraffic');
    if (trafficHost) {
      trafficHost.dataset.trackingTraffic = t.tz;
      trafficHost.innerHTML = typeof TrackingView !== 'undefined' && typeof TrackingView.trafficMarkup === 'function'
        ? TrackingView.trafficMarkup(t.tz) : '';
    }
    setText('profName', t.name);
    const track = this.trackOf(t);
    const autoTags = typeof Config !== 'undefined' && typeof Config.autoTagsForTrainee === 'function' ? Config.autoTagsForTrainee(t) : [];
    const metaParts = [
      `שכבה ${E(Util.gl(t.gradeKey))}`,
      `${E(Config.classLabel(t.classKey))}${this.overrideBadge(t.tz)}`,
      `ת״ז ${E(t.tz)}`
    ];
    if (track && track !== 'רגילה') metaParts.push(`מסלול ${E(track)}`);
    const autoTagsHtml = autoTags.length
      ? ` <span class="p360-meta-tags">${autoTags.map(tag => `<span class="p360-sys-tag" title="זוהה אוטומטית מהכיתה / מסלול">${E(tag)}</span>`).join('')}</span>`
      : '';
    setHtml('profMeta', `${metaParts.join(' · ')}${autoTagsHtml}`);

    /* תיק חניך מציג עובדות בלבד בכל השכבות כולל י״ב — לעולם ללא תג זכאות או החלטה */
    setHtml('profBadges', '');

    /* כפתור ניווט ניטרלי בלבד לתלמידי י״ב אל בירור זכאות י״ב (בלי להריץ חישוב זכאות בתיק החניך) */
    const openBtn = $('excOpen');
    if (openBtn) openBtn.hidden = true;
    const existingNav = $('profGoBagrut12');
    if (existingNav) existingNav.remove();
    const actionsBox = (header && header.querySelector && header.querySelector('.profile-360-actions')) || (openBtn && openBtn.parentElement) || null;
    if (actionsBox && t.gradeKey === 'יב') {
      actionsBox.insertAdjacentHTML('beforeend',
        `<button type="button" id="profGoBagrut12" class="btn btn-ghost btn-sm" data-act="openBagrutGrade12" data-tz="${E(t.tz)}">פתח בבירור זכאות י״ב</button>`);
    }

    const cur = this.profileCurrentModel(t, rules);
    const mapModel = prereqs.hasGroups ? this.studentMapModel(t.tz) : null;

    /* ממוצע שוטף מול ממוצע כיתה — שורת הקשר שקטה אחת בראש לשונית "ציונים שוטפים" */
    const classmates = Store.traineeList().filter(x => x.classKey === t.classKey);
    const classSheet = Store.loaded.grades ? GroupAnalyzer.sadinSheet(classmates, {}) : [];
    const mineRow = classSheet.find(r => r.t.tz === t.tz);
    const classScores = classSheet.filter(r => r.overall != null).map(r => r.overall);
    const classAvg = classScores.length ? classScores.reduce((a, b) => a + b, 0) / classScores.length : null;
    const ownAvg = mineRow ? mineRow.overall : null;
    const currentContextHtml = `<div class="p360-current-context" aria-label="סיכום ממוצע שוטף">
      <span>ממוצע שוטף <strong>${ownAvg == null ? '—' : E(Util.fmt(ownAvg, 1))}</strong></span>
      <span class="p360-dot" aria-hidden="true">·</span>
      <span>ממוצע ${E(Config.classLabel(t.classKey))} <strong>${classAvg == null ? '—' : E(Util.fmt(classAvg, 1))}</strong></span>
    </div>`;

    const groupsFor = keywords => Store.groupsOf(t.tz).filter(g => !g.reinforcement && Util.matchKeywords(g.subject, keywords));
    const groupText = groups => {
      if (!groups.length) return '<span class="text-slate-500">—</span>';
      return `<span class="flex max-w-[11rem] items-center gap-1" title="${E(groups.map(g => `${g.teacher || 'ללא מורה'} [${g.groupId}]`).join(' · '))}"><span class="truncate min-w-0">${E(groups[0].teacher || 'ללא מורה')}</span>${groups.length > 1 ? `<span class="shrink-0">(+${groups.length - 1})</span>` : ''}</span>`;
    };
    const finalToneCls = (value, opts = {}) => {
      if (value == null || !Number.isFinite(Number(value))) return '';
      if (opts.social) {
        return SignalEngine.isPassingScore(value, { social: true }, rules) ? 'is-high' : 'is-low';
      }
      const r = Math.round(Number(value));
      if (r < rules.passGrade) return 'is-low';
      if (r < 70) return 'is-mid';
      return 'is-high';
    };
    const scoreText = (value, detail = '', opts = {}) => value == null ? '<span class="p360-val-empty">—</span>' :
      `<span class="p360-final-pill ${finalToneCls(value, opts)}${opts.extraCls || ''}"${detail ? ` title="${E(detail)}"` : ''}>${E(Util.fmt(value, 0))}</span>`;
    const rowStateCls = (comps, opts = {}) => {
      const list = comps || [];
      if (opts.exempt || list.some(c => c.state === 'exempt')) return 'is-row-review';
      if (opts.hasBlock || list.some(c => c.blocked || c.failed)) return 'is-row-fail';
      const reported = list.filter(c => c.state !== 'missing' || c.failed || c.blocked).length;
      if (reported === 0) return 'is-row-empty';
      if (opts.score != null && Math.round(Number(opts.score)) < rules.passGrade) return 'is-row-fail';
      if (list.length > 0 && reported < list.length) return 'is-row-partial';
      return 'is-row-pass';
    };
    const detailsToggle = key => `<details class="profile-360-details" data-p360-detail="${E(key)}"><summary aria-label="פתיחת פירוט שאלונים"><span class="p360-chevron" aria-hidden="true">⌄</span></summary></details>`;
    const detailsRow = (comps, key) => `<tr class="room-divider p360-detail-row" data-p360-detail-row="${E(key)}"><td colspan="6"><div class="profile-360-detail-content">${comps.length ? comps.map(c => {
      const value = c.state === 'num' ? Util.fmt(c.reportedNum ?? c.num, 0) : c.state === 'pass' ? 'עבר' : c.state === 'exempt' ? 'פטור' : c.blocked && c.blockScore != null ? `חסם (${Util.fmt(c.blockScore, 0)})` : c.failed || c.blocked ? 'לא עבר' : 'טרם דווח';
      const bad = c.failed || c.blocked || (c.state === 'num' && !passingScore(c.reportedNum ?? c.num, c.social ? 'מעורבות חברתית' : ''));
      const vCls = c.fromVault30 ? ' vault30-mark' : '';
      const vTip = c.fromVault30 && typeof Vault30 !== 'undefined' ? ` title="${E(Vault30.tooltip(c.vaultNote))}"` : '';
      return `<div class="p360-detail-item"><strong>שאלון ${E(c.code)}</strong>${c.alternative ? ' (חלופה)' : ''}${c.optional ? ` (הרחבה +${E(c.extraUnits)} יח״ל)` : ''} · <span class="${bad ? 'score-alert' : ''}${vCls}"${vTip}>${E(value)}</span>${c.internal == null ? '' : ` · ${c.internal ? 'פנימי' : 'חיצוני'}`}${c.weight ? ` ${E(c.weight)}%` : ''}${c.magenForecast ? ' · מגן משוער' : ''}</div>`;
    }).join('') : '<div class="p360-detail-item p360-detail-empty">אין שאלונים זמינים</div>'}</div></td></tr>`;

    /* תגית דיווח עובדתית בלבד (מספר שאלונים שדווחו — ללא פסק דין זכאות/חסם/קיזוז) */
    const renderFactualReportPill = (comps, groups) => {
      const total = comps.length;
      const reported = comps.filter(c => c.state !== 'missing' || c.failed || c.blocked).length;
      if (reported === 0) return `<span class="p360-pill p360-pill-slate">${groups && groups.length ? 'משובץ · טרם דווח' : 'טרם דווח'}</span>`;
      if (total > 0 && reported >= total) return `<span class="p360-pill p360-pill-sage">דווחו ${reported}/${total}</span>`;
      return `<span class="p360-pill p360-pill-slate">דווחו ${reported} מתוך ${total}</span>`;
    };

    const renderExternalCell = (external) => {
      if (!external.length) return '<span class="p360-val-empty">—</span>';
      const reported = external.filter(c => c.state === 'num' || c.state === 'pass' || c.state === 'exempt' || c.failed || c.blocked).length;
      const compMarkup = this.profileComponents(external, false);
      if (reported > 0) {
        return `<span class="p360-ext-cell">${compMarkup} <span class="p360-ext-count" dir="ltr">${reported}/${external.length}</span></span>`;
      }
      return `<span class="p360-ext-cell"><span class="p360-val-empty">—</span></span>`;
    };

    const renderReportedAvgCell = s => {
      if (s.comps.some(c => c.state === 'exempt')) return '<span class="p360-val-exempt">פטור</span>';
      if (s.reportedAvg != null) {
        const partialSuffix = s.totalWeight > 0 && s.numWeight < s.totalWeight ? ` (${Math.round(s.numWeight)}% דווחו)` : '';
        return scoreText(s.reportedAvg, `${Util.fmt(s.reportedAvg, 1)}${partialSuffix}`);
      }
      if (s.comps.some(c => c.state === 'pass')) return '<span class="p360-val-pass">עבר</span>';
      if (s.comps.some(c => c.failed || c.blocked)) return '<span class="score-alert">לא עבר</span>';
      return '<span class="p360-val-empty">—</span>';
    };

    const coreFixedSubjects = bagrutFacts.subjects.filter(s => !s.variableUnits);
    const coreModularSubjects = bagrutFacts.subjects.filter(s => s.variableUnits);

    /* אזור א': מקצועות חובה וליבה — עובדות מדווחות בלבד */
    const g1 = coreFixedSubjects.map(s => {
      const subjectUnits = this.profileSubjectUnits(t.tz, s, s.def);
      const external = s.comps.filter(c => !c.internal), internal = s.comps.filter(c => c.internal);
      const rCls = rowStateCls(s.comps, { score: s.reportedAvg });
      return `<tr class="${rCls}" data-act="profileSubjectToggle" data-p360-subject="${E(s.id)}"><td class="p360-col-subj"><strong>${E(s.name)}</strong>${subjectUnits ? ` <span class="p360-units">· ${E(subjectUnits)} יח״ל</span>` : ''}</td>
        <td class="p360-col-ext">${renderExternalCell(external)}</td><td class="p360-col-int">${this.profileComponents(internal, false)}</td>
        <td class="p360-col-final">${renderReportedAvgCell(s)}</td><td class="p360-col-status">${renderFactualReportPill(s.comps, s.groups)}</td><td class="p360-col-toggle">${detailsToggle(`core:${s.id}`)}</td></tr>${detailsRow(s.comps, `core:${s.id}`)}`;
    }).join('');

    /* אזור ב': אנגלית ומתמטיקה — כרטיסי שאלונים מדווחים לפי רמה */
    const modularCardsHtml = coreModularSubjects.map(s => {
      const subjectUnits = this.profileSubjectUnits(t.tz, s, s.def);
      const totalComps = s.comps.length;
      const reportedComps = s.comps.filter(c => c.state !== 'missing' || c.failed || c.blocked).length;
      const avgPillHtml = s.reportedAvg != null
        ? scoreText(s.reportedAvg, `ציון משוקלל: ${Util.fmt(s.reportedAvg, 1)}`)
        : '';
      const ratioHtml = totalComps
        ? `<span class="p360-mod-ratio" dir="ltr">${reportedComps}/${totalComps}</span> <span class="p360-mod-ratio-lbl">דווחו</span>`
        : '<span class="p360-mod-ratio-lbl">טרם דווח</span>';

      const tilesHtml = s.comps.map(c => {
        const qMeta = (rules.questionnaires || {})[c.code] || {};
        const isOral = /בעל\s*פה|בע["״׳']פ/.test(qMeta.name || '');
        const typeLabel = isOral ? 'בע״פ' : c.internal ? 'פנימי' : 'חיצוני';
        const numVal = c.state === 'num' ? (c.reportedNum ?? c.num) : null;
        const isFail = c.failed || c.blocked || (numVal != null && !passingScore(numVal, s.name));
        const isMid = !isFail && numVal != null && Math.round(numVal) < 70;
        const isPass = !isFail && (c.state === 'num' || c.state === 'pass');
        const isExempt = c.state === 'exempt';
        const toneCls = isFail ? 'is-fail' : isExempt ? 'is-warn' : isMid ? 'is-mid' : isPass ? 'is-pass' : 'is-pending';
        const vCls = c.fromVault30 ? ' vault30-mark' : '';
        const tip = factualCompTip(t.tz, c, rules);
        const valHtml = c.state === 'num'
          ? `<span class="p360-q-val"><strong class="p360-q-score ${isFail ? 'is-low' : isMid ? 'is-mid' : 'is-high'}${vCls}" dir="ltr">${E(Util.fmt(numVal, 0))}</strong>${c.magenForecast ? ' <span class="p360-q-note">(מגן משוער)</span>' : ''}</span>`
          : c.state === 'pass'
            ? '<span class="p360-q-val p360-val-pass"><strong>עבר</strong></span>'
            : c.state === 'exempt'
              ? '<span class="p360-q-val p360-val-exempt">פטור</span>'
              : c.failed || c.blocked
                ? '<span class="p360-q-val score-alert">לא עבר</span>'
                : '<span class="p360-q-val is-muted">טרם דווח</span>';
        return `<div class="p360-q-tile ${toneCls}" title="${E(tip)}">
          <div class="p360-q-top">
            <span class="p360-q-code">שאלון ${E(c.code)}</span>
            <span class="p360-q-meta">${E(typeLabel)}${c.weight ? ` · ${E(c.weight)}%` : ''}</span>
          </div>
          <div class="p360-q-bottom">${valHtml}</div>
        </div>`;
      }).join('');

      return `<article class="p360-mod-card" data-p360-subject="${E(s.id)}">
        <header class="p360-mod-head">
          <div class="p360-mod-title-row">
            <h4 class="p360-mod-title"><strong>${E(s.name)}</strong>${subjectUnits ? ` <span class="p360-units">· ${E(subjectUnits)} יח״ל</span>` : ''}</h4>
            <div class="p360-mod-head-end">
              ${avgPillHtml}
              <span class="p360-mod-ratio-wrap">${ratioHtml}</span>
            </div>
          </div>
        </header>
        <div class="p360-mod-tiles">${tilesHtml || '<div class="p360-q-empty">אין שאלונים זמינים</div>'}</div>
      </article>`;
    }).join('');

    /* אזור ג': מגמות ומקצועות בחירה — עובדות בלבד */
    const majors = bagrutFacts.majors;
    const majorRows = majors.map(m => {
      const external = m.comps.filter(c => !c.internal), internal = m.comps.filter(c => c.internal);
      const units = m.groups.find(g => Number(g.units) > 0)?.units || m.units;
      const rCls = rowStateCls(m.comps, { score: m.reportedAvg });
      return `<tr class="${rCls}" data-act="profileSubjectToggle" data-p360-major="${E(m.id)}"><td class="p360-col-subj"><strong>${E(m.name)}</strong>${units ? ` <span class="p360-units">· ${E(units)} יח״ל</span>` : ''}</td>
        <td class="p360-col-ext">${renderExternalCell(external)}</td><td class="p360-col-int">${this.profileComponents(internal, false)}</td>
        <td class="p360-col-final">${m.reportedAvg != null ? scoreText(m.reportedAvg) : m.comps.some(c => c.state === 'pass') ? '<span class="p360-val-pass">עבר</span>' : m.comps.some(c => c.state === 'exempt') ? '<span class="p360-val-exempt">פטור</span>' : '<span class="p360-val-empty">—</span>'}</td>
        <td class="p360-col-status">${renderFactualReportPill(m.comps, m.groups)}</td><td class="p360-col-toggle">${detailsToggle(`major:${m.id}`)}</td></tr>${detailsRow(m.comps, `major:${m.id}`)}`;
    });
    const majorsZoneHtml = majorRows.length
      ? `<div class="tbl-wrap"><table class="grid w-full" aria-label="מגמות ומקצועות בחירה"><thead><tr><th class="p360-col-subj">מקצוע ויח״ל</th><th class="p360-col-ext">בחינה חיצונית</th><th class="p360-col-int">הערכה פנימית</th><th class="p360-col-final">ציון משוקלל</th><th class="p360-col-status">דיווח</th><th class="p360-col-toggle" aria-label="פירוט שאלונים"></th></tr></thead><tbody>${majorRows.join('')}</tbody></table></div>`
      : '<div class="p360-major-banner is-neutral">לא רשומה מגמת בחירה לחניך זה</div>';

    /* אזור ד': מקצועות פנימיים — עובדות דיווח בלבד */
    const g3 = bagrutFacts.internals.map(i => {
      const label = i.id === 'pe' ? 'חינוך גופני' : i.name;
      const tone = i.state === 'fail' || i.state === 'num-fail' ? 'is-fail'
        : i.state === 'exempt' ? 'is-warn'
        : i.state === 'pass' || i.state === 'num-pass' ? 'is-pass' : 'is-pending';
      const text = i.state === 'fail' ? 'לא עבר'
        : i.state === 'exempt' ? 'פטור'
        : i.state === 'pass' ? 'עבר'
        : typeof i.value === 'number' ? `ציון ${Util.fmt(i.value, 0)}` : 'טרם דווח';
      return `<li class="p360-internal-tile ${tone}"><span class="p360-internal-name">${E(label)}:</span> <span class="p360-internal-val">${E(text)}</span></li>`;
    }).join('');

    /* שאלונים שדווחו ואינם ממופים למקצוע במסלול — עובדה גולמית מ-BagrutFacts.detectForeignCodes */
    const unmappedZoneHtml = bagrutFacts.foreignCodes.length
      ? `<div class="p360-zone" data-p360-unmapped>
          <h3 class="p360-subhead">שאלונים שדווחו ואינם ממופים למקצוע</h3>
          <ul class="text-xs text-slate-600 space-y-1">${bagrutFacts.foreignCodes.map(f => {
            const val = f.grade != null ? `ציון ${Math.round(f.grade)}` : f.status === 'pass' ? 'עבר' : f.status === 'fail' ? 'לא עבר' : 'ללא ציון';
            return `<li><strong dir="ltr">${E(f.code)}</strong>${f.subject ? ` · ${E(f.subject)}` : ''} · ${E(val)}</li>`;
          }).join('')}</ul>
        </div>` : '';

    const groupsRows = Store.groupsOf(t.tz).map(g => {
      const e = Store.activeCurrentOf(t.tz).find(x => x.groupId === g.groupId);
      return `<tr><td>[${E(g.groupId)}]</td><td class="font-medium">${E(g.subject)}</td><td>${E(g.teacher || '—')}</td><td class="${e && e.avg != null && !passingScore(e.avg, e.subject) ? 'text-red-600 font-semibold' : ''}">${e ? Util.fmt(e.avg, 1) : '—'}</td></tr>`;
    }).join('');
    const inactive = Store.inactiveCurrentOf(t.tz);
    const inactiveRows = inactive.map(e => {
      const g = Store.groups.get(e.groupId);
      return `<li>${E(e.subject || 'ללא מקצוע')} · [${E(e.groupId)}] · ${E((g && g.teacher) || e.teacher || 'ללא מורה')} · ממוצע ${E(Util.fmt(e.avg, 1))}${e.enrollmentStatus === 'unassigned' ? ' · ללא שיבוץ' : ''}</li>`;
    }).join('');
    const events = Store.currentOf(t.tz).flatMap(e => e.events.map(x => ({ ...x, subj: e.subject, enrollmentStatus: e.enrollmentStatus })));
    const eventId = e => JSON.stringify([e.groupId || '', e.eventName || '', e.date || '', e.weight]);
    const missedEvents = new Map();
    if (cur.sheet) cur.sheet.subjects.forEach(subject => {
      subject.missed.forEach(m => {
        const group = Store.groups.get(m.groupId);
        const confirmed = prereqs.hasGroups && group && group.inFile && group.members.has(t.tz);
        missedEvents.set(eventId(m), !!confirmed);
        if (subject.events.some(e => e.key === m.key)) return;
        events.push({ ...m, subj: subject.name, enrollmentStatus: 'active', inferred: true, confirmed });
      });
    });
    events.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    const eventsRows = events.map(x => {
      const active = x.enrollmentStatus === 'active', missed = active && missedEvents.get(eventId(x));
      const value = x.inferred ? (x.confirmed ? 'חסר (הוסק משיבוץ)' : 'לא ניתן לאמת שיבוץ') :
        x.score != null ? `${x.score}${x.score === 0 && missed ? ' · הוחמץ' : ''}` :
          x.scoreRaw || (!active || missed ? 'חסר' : missedEvents.has(eventId(x)) ? 'לא ניתן לאמת שיבוץ' : '—');
      return `<tr><td>${dateMarkup(x.date)}</td><td>${E(x.subj)}${!active ? ` <span class="text-slate-500 text-xs">${x.enrollmentStatus === 'moved' ? 'קבוצה קודמת' : 'ללא שיבוץ'}</span>` : ''}</td><td>${E(x.eventName)}</td><td>${E(x.weight)}</td>
        <td class="${!active || (x.inferred && !x.confirmed) ? 'text-slate-500' : x.score == null || x.score === 0 ? 'text-amber-600' : !passingScore(x.score, x.subj) ? 'text-red-600 font-semibold' : ''}">${E(value)}</td></tr>`;
    }).join('');
    const attRows = Store.attemptsOf(t.tz).sort((a, b) => natural(a.code, b.code) || natural(a.moed, b.moed)).map(a => {
      const exempt = a.cls.exempt || Parser.classify(a.shown || a.final || a.scoreRaw).exempt;
      const internalDef = rules.internals.find(i => i.codes.includes(a.code));
      const social = internalDef ? internalDef.scale === '1-4' || internalDef.id === 'social' : String(a.code) === '86083' || /מעורבות חברתית/.test(a.subject || '');
      const cls = exempt ? ['text-amber-700 font-semibold', 'פטור'] :
        a.partial ? ['text-slate-500', 'ניסיון חלקי'] :
        a.cls.kind === 'num' ? (SignalEngine.isPassingScore(a.cls.num, { social }) ? ['text-emerald-700 font-semibold', '✓ עבר'] : social && a.cls.num <= 1 ? ['score-alert', 'לא עבר'] : ['score-alert', 'נכשל']) :
        a.cls.kind === 'pass' ? ['text-emerald-700 font-semibold', '✓ עבר'] :
        a.cls.kind === 'fail' ? ['score-alert', 'לא עבר'] : ['text-slate-500', '—'];
      return `<tr><td>${E(a.code)}</td><td class="text-xs">${E((rules.questionnaires[a.code] || {}).name || '')}</td><td>${E(a.subject)}</td>
        <td>${E(a.submission || '—')}</td><td>${E(a.exam || '—')}</td><td class="font-medium">${E(a.final || '—')}</td><td>${E(a.moed || '—')}</td><td><span class="${cls[0]}">${cls[1]}</span></td></tr>`;
    }).join('');

    const emptyRow = (cols, text) => `<tr><td colspan="${cols}" class="text-slate-400">${text}</td></tr>`;
    const PROFILE_TABS = [['bagrut', 'שאלוני בגרות'], ['groups', 'קבוצות לימוד ומורים']];
    const counts = { bagrut: Store.attemptsOf(t.tz).length, groups: Store.groupsOf(t.tz).length };
    const profTab = this.state.profTab && PROFILE_TABS.some(x => x[0] === this.state.profTab) ? this.state.profTab : 'bagrut';
    const sadinTab = this.state.profile.sadinTab === 'summary' ? 'summary' : 'events';
    const tabTables = {
      bagrut: `<table class="grid w-full"><thead><tr><th class="text-right">סמל</th><th class="text-right">שאלון</th><th class="text-right">מקצוע</th><th class="text-right">הגשה</th><th class="text-right">בחינה</th><th class="text-right">סופי</th><th class="text-right">מועד</th><th class="text-right">דיווח</th></tr></thead><tbody>${attRows || emptyRow(8, 'אין ציוני בגרות')}</tbody></table>`,
      events: `<table class="grid w-full"><thead><tr><th class="text-right">תאריך</th><th class="text-right">מקצוע</th><th class="text-right">אירוע</th><th class="text-right">משקל</th><th class="text-right">ציון</th></tr></thead><tbody>${eventsRows || emptyRow(5, 'אין אירועים')}</tbody></table>`,
      groups: `<table class="grid w-full"><thead><tr><th class="text-right">קבוצה</th><th class="text-right">מקצוע</th><th class="text-right">מורה</th><th class="text-right">ממוצע</th></tr></thead><tbody>${groupsRows || emptyRow(4, 'אין שיבוצים')}</tbody></table>`
    };

    /* קבוצות ומורים — עובדות שיבוץ ואיכות נתוני שוטף בלבד */
    const placementMapRows = mapModel ? mapModel.tiles.map(tile => {
      const isIssue = tile.status !== 'ok';
      const noteCls = tile.status === 'missing' ? 'p360-row-gap is-missing' : 'p360-row-gap';
      const noteTxt = tile.status === 'ok' ? '<span class="p360-row-ok">משובץ</span>' :
        `<span class="${noteCls}">${E(tile.status === 'missing' ? `ללא שיבוץ (${tile.sub})` : tile.sub)}</span>`;
      const groupCol = tile.status === 'missing' ? '<span class="text-slate-500">—</span>' : E(tile.teacher || 'ללא מורה');
      const actionCol = isIssue ? `<button type="button" class="profile-360-fix" data-act="inspectGroups" data-tz="${E(t.tz)}" data-subject="${E(tile.subject)}">השוואת קבוצות</button>` : '';
      return `<tr><td><strong>${E(tile.label)}</strong></td><td>${groupCol}</td><td>${noteTxt}${actionCol ? ` ${actionCol}` : ''}</td></tr>`;
    }).join('') : '';
    const unassignedSadin = prereqs.hasGroups
      ? Store.currentOf(t.tz).filter(entry => entry.enrollmentStatus === 'unassigned')
      : [];
    const qualityHtml = unassignedSadin.length
      ? `<div id="profile-quality" class="p360-quality-note" data-tz="${E(t.tz)}"><strong>ציונים שוטפים ללא שיבוץ תואם</strong>${unassignedSadin.map(entry => `<div class="text-xs text-slate-600">${E(`${entry.subject || 'מקצוע'} [${entry.groupId}]`)}</div>`).join('')}</div>`
      : '';

    /* ציונים שוטפים */
    const currentEntries = [
      ...bagrutFacts.subjects.map(s => ({ name: s.name, groups: s.groups, cur: cur.core.get(s.id) })),
      ...majors.map(m => ({ name: m.name, groups: m.groups, cur: cur.majors.get(m.id) })),
      ...cur.extras.map(x => ({ name: x.name, groups: x.groups, cur: x }))
    ].filter(x => x.cur && x.cur.state !== 'none' || x.groups.length);
    const sadinRows = currentEntries.map(x => {
      const mCount = (x.cur && x.cur.missed) || 0;
      return `<tr><td><strong>${E(x.name)}</strong></td><td>${x.groups.length ? groupText(x.groups) : '<span class="text-slate-500">ללא שיבוץ</span>'}</td><td>${this.currentCell(x.cur)}</td><td>${mCount ? `<span class="miss-grade">${mCount}</span>` : '<span class="text-slate-400">—</span>'}</td></tr>`;
    }).join('');

    /* קביעת הלשונית הפעילה (עם שמירה ב-state.profile.activeTab ותאימות ל-profileSection) */
    if (this.state.profileSection === 'accommodations') {
      this.state.profile.activeTab = 'accommodations';
    }
    const activeTab = MAIN_TABS.includes(this.state.profile.activeTab) ? this.state.profile.activeTab : 'current';
    const bagrutMode = this.state.profile.bagrutMode === 'buckets' ? 'buckets' : 'subjects';
    const accomCount = typeof Accommodations !== 'undefined' ? Accommodations.forTrainee(t.tz).length : 0;

    /* תצוגת "סיים · פתוח · נכשל" (מופעלת רק כשנבחרה — התצוגה המקורית "לפי מקצועות" נותרת זהה לחלוטין) */
    let bagrutBodyHtml = '';
    if (bagrutMode === 'buckets') {
      const buckets = classifyBagrutBuckets(t, null, rules);
      const renderBucketScoreCell = item => {
        const vCls = item.usedVault30 ? ' vault30-mark' : '';
        const vaultComp = (item.comps || []).find(c => c.fromVault30);
        const vTip = vaultComp && typeof Vault30 !== 'undefined' ? ` title="${E(Vault30.tooltip(vaultComp.vaultNote))}"` : '';
        if (item.autoExempt) return '<span class="p360-val-pass">פטור</span>';
        if (item.exempt) return '<span class="p360-val-exempt">פטור</span>';
        if (item.hasBlock) return `<span class="p360-final-pill is-low${vCls}"${vTip}>חסם</span>`;
        if (item.score != null) {
          const tone = finalToneCls(item.score, { social: !!item.social });
          return `<span class="p360-final-pill ${tone}${vCls}"${vTip}>${E(Util.fmt(item.score, 0))}</span>`;
        }
        if (item.allPass) return '<span class="p360-val-pass">עבר</span>';
        if ((item.comps || []).some(c => c.failed || c.blocked)) return `<span class="p360-final-pill is-low${vCls}"${vTip}>לא עבר</span>`;
        return '<span class="p360-val-empty">—</span>';
      };
      const renderBucketInternalCell = item => {
        const internals = (item.comps || []).filter(c => c.internal === true);
        if (!internals.length) return '<span class="p360-val-empty">—</span>';
        if (item.kind === 'internal') {
          if (item.autoExempt) return '<span class="p360-val-pass">פטור</span>';
          if (item.exempt) return '<span class="p360-val-exempt">פטור</span>';
          if (item.score != null) {
            const isPass = item.social ? SignalEngine.isPassingScore(item.score, { social: true }, rules) : Math.round(item.score) >= rules.passGrade;
            return `<span class="${isPass ? 'p360-comp-num' : 'score-alert'}">${E(Util.fmt(item.score, 0))}</span>`;
          }
          if (item.allPass) return '<span class="p360-val-pass">עבר</span>';
          if ((item.comps || []).some(c => c.failed || c.blocked)) return '<span class="score-alert">לא עבר</span>';
          return '<span class="p360-val-empty">—</span>';
        }
        const blockedVault = internals.find(c => c.blocked && c.fromVault30);
        if (blockedVault) {
          const tip = typeof Vault30 !== 'undefined' ? ` title="${E(Vault30.tooltip(blockedVault.vaultNote))}"` : '';
          return `<span class="whitespace-nowrap score-alert vault30-mark"${tip}>לא עבר</span>`;
        }
        return this.profileComponents(internals, false);
      };
      const renderBucketStatusPill = (bucketKey, item) => {
        if (bucketKey === 'passed') {
          return `<span class="p360-pill p360-pill-pass">${E(item.statusText || 'עבר')}</span>`;
        }
        if (bucketKey === 'open') {
          return `<span class="p360-pill p360-pill-slate">${E(item.statusText || 'טרם דווח')}</span>`;
        }
        const pillCls = item.tagKind === 'no-comp' ? 'p360-pill-terra' : 'p360-pill-amber';
        return `<span class="p360-pill ${pillCls}">${E(item.tag || item.statusText || 'לבדיקת רכזת')}</span>`;
      };
      const bucketDefs = [
        { key: 'passed', title: 'סיים בהצלחה', tone: 'is-passed', empty: 'טרם נסגרו מקצועות', items: buckets.passed },
        { key: 'open', title: 'פתוח להשלמה', tone: 'is-open', empty: 'אין מקצועות פתוחים להשלמה', items: buckets.open },
        { key: 'failed', title: 'נכשל / חסום / לבדיקה', tone: 'is-failed', empty: 'אין נכשלים או חסמים שדווחו', items: buckets.failed }
      ];
      const groupsHtml = bucketDefs.map(group => {
        const rowsHtml = group.items.map(item => {
          const comps = item.comps || [];
          const external = comps.filter(c => c.internal === false);
          const hasDetails = comps.length > 0;
          const detailKeyId = `bucket:${item.id}`;
          const rowTone = group.key === 'passed' ? 'is-row-pass'
            : group.key === 'failed' ? (item.tagKind === 'review' ? 'is-row-review' : 'is-row-fail')
            : (comps.some(c => c.state !== 'missing' || c.failed || c.blocked) ? 'is-row-partial' : 'is-row-empty');
          return `<tr class="${rowTone}"${hasDetails ? ` data-act="profileSubjectToggle" data-p360-bucket-item="${E(item.id)}"` : ''}>
            <td class="p360-col-subj"><strong>${E(item.name)}</strong>${item.units && !item.placeholder ? ` <span class="p360-units">· ${E(item.units)} יח״ל</span>` : ''} <span class="p360-kind-tag">${E(item.kindLabel)}</span></td>
            <td class="p360-col-ext">${renderExternalCell(external)}</td>
            <td class="p360-col-int">${renderBucketInternalCell(item)}</td>
            <td class="p360-col-final">${renderBucketScoreCell(item)}</td>
            <td class="p360-col-status">${renderBucketStatusPill(group.key, item)}</td>
            <td class="p360-col-toggle">${hasDetails ? detailsToggle(detailKeyId) : ''}</td>
          </tr>${hasDetails ? detailsRow(comps, detailKeyId) : ''}`;
        }).join('');
        return `<div class="p360-zone p360-bucket-group ${group.tone}" data-p360-bucket="${E(group.key)}">
          <div class="p360-bucket-head">
            <h3 class="p360-subhead">${E(group.title)}</h3>
            <span class="p360-bucket-count">${group.items.length}</span>
          </div>
          ${group.items.length
            ? `<div class="tbl-wrap"><table class="grid w-full" aria-label="${E(group.title)}"><thead><tr><th class="p360-col-subj">מקצוע ויח״ל</th><th class="p360-col-ext">בחינה חיצונית</th><th class="p360-col-int">הערכה פנימית</th><th class="p360-col-final">ציון משוקלל</th><th class="p360-col-status">סטטוס / דיווח</th><th class="p360-col-toggle" aria-label="פירוט שאלונים"></th></tr></thead><tbody>${rowsHtml}</tbody></table></div>`
            : `<div class="p360-bucket-empty">${E(group.empty)}</div>`}
        </div>`;
      }).join('');
      bagrutBodyHtml = `
        <div class="p360-buckets-bar" aria-label="סיכום מצב מקצועות" data-p360-buckets-summary>
          <button type="button" class="p360-bbar-pill is-passed" data-act="profileBagrutJump" data-bucket="passed">סיים: <strong>${buckets.counts.passed}</strong></button>
          <button type="button" class="p360-bbar-pill is-open" data-act="profileBagrutJump" data-bucket="open">פתוח: <strong>${buckets.counts.open}</strong></button>
          <button type="button" class="p360-bbar-pill is-failed" data-act="profileBagrutJump" data-bucket="failed">נכשל / חסום: <strong>${buckets.counts.failed}</strong></button>
          <span class="p360-bbar-item is-units">יח״ל שנסגרו: <strong class="p360-units-ltr" dir="ltr">${buckets.counts.earnedUnits} / ${buckets.counts.minUnits}</strong></span>
        </div>
        <section id="profile-academic" class="profile-360-academic p360-buckets-view" data-p360-buckets>
          ${groupsHtml}
        </section>`;
    } else {
      bagrutBodyHtml = `
        <section id="profile-academic" class="profile-360-academic">
          <div class="p360-zone" data-p360-zone="core">
            <h3 class="p360-subhead">מקצועות חובה וליבה</h3>
            <div class="tbl-wrap"><table class="grid w-full" aria-label="מקצועות חובה וליבה"><thead><tr><th class="p360-col-subj">מקצוע ויח״ל</th><th class="p360-col-ext">בחינה חיצונית</th><th class="p360-col-int">הערכה פנימית</th><th class="p360-col-final">ציון משוקלל</th><th class="p360-col-status">דיווח</th><th class="p360-col-toggle" aria-label="פירוט שאלונים"></th></tr></thead><tbody>
              ${g1 || '<tr><td colspan="6" class="text-slate-500">אין מקצועות פעילים</td></tr>'}
            </tbody></table></div>
          </div>
          ${modularCardsHtml ? `<div class="p360-zone" data-p360-zone="modular">
            <h3 class="p360-subhead">אנגלית ומתמטיקה</h3>
            <div class="p360-mod-grid">${modularCardsHtml}</div>
          </div>` : ''}
          <div class="p360-zone" data-p360-zone="majors">
            <h3 class="p360-subhead">מגמות ומקצועות בחירה</h3>
            ${majorsZoneHtml}
          </div>
        </section>
        <div class="p360-zone p360-internals-block" data-p360-internals>
          <h3 class="p360-subhead">מקצועות פנימיים</h3>
          <ul class="p360-internals-grid">${g3}</ul>
        </div>
        ${unmappedZoneHtml}`;
    }

    setHtml('profBody', `
      <div class="p360-sheet p360-layout" data-profile-tz="${E(t.tz)}">
        <div class="p360-main">
          <div class="p360-tabs" role="tablist" aria-label="לשוניות תיק חניך" data-p360-tabs>
            <button type="button" class="p360-tab${activeTab === 'current' ? ' is-active' : ''}" role="tab" data-act="profileMainTab" data-profile-tab="current" aria-controls="p360-panel-current" aria-selected="${activeTab === 'current'}">ציונים שוטפים</button>
            <button type="button" class="p360-tab${activeTab === 'bagrut' ? ' is-active' : ''}" role="tab" data-act="profileMainTab" data-profile-tab="bagrut" aria-controls="p360-panel-bagrut" aria-selected="${activeTab === 'bagrut'}">בגרות ופנימיים</button>
            <button type="button" class="p360-tab${activeTab === 'groups' ? ' is-active' : ''}" role="tab" data-act="profileMainTab" data-profile-tab="groups" aria-controls="p360-panel-groups" aria-selected="${activeTab === 'groups'}">קבוצות ומורים</button>
            <button type="button" class="p360-tab${activeTab === 'accommodations' ? ' is-active' : ''}" role="tab" data-act="profileMainTab" data-profile-tab="accommodations" aria-controls="p360-panel-accommodations" aria-selected="${activeTab === 'accommodations'}">התאמות${accomCount ? ` <span class="p360-tab-count">${accomCount}</span>` : ''}</button>
          </div>

          <section id="p360-panel-current" class="card p360-surface" role="tabpanel" data-p360-panel="current" ${activeTab === 'current' ? '' : 'hidden'}>
            ${currentContextHtml}
            ${!prereqs.hasSadin ? `<p class="text-slate-500 text-xs">${UI.signalBadge('sadin.unknown')}</p>` : ''}
            <div class="flex flex-wrap gap-2" role="tablist" aria-label="תצוגת ציונים שוטפים" data-profile-tabs="sadin">${[['events', `ציר אירועי הערכה (${events.length})`], ['summary', 'סיכום לפי מקצוע וקבוצה']].map(([id, label]) => `
              <button type="button" role="tab" class="chip" data-act="profileSadinTab" data-sub="${id}" aria-controls="profile-sadin-${id}" aria-selected="${sadinTab === id}" aria-pressed="${sadinTab === id}">${label}</button>`).join('')}</div>
            <div id="profile-sadin-events" role="tabpanel" data-profile-panel="sadin" data-sub="events" ${sadinTab === 'events' ? '' : 'hidden'}><div class="tbl-wrap">${tabTables.events}</div></div>
            <div id="profile-sadin-summary" role="tabpanel" data-profile-panel="sadin" data-sub="summary" ${sadinTab === 'summary' ? '' : 'hidden'}>
              ${!prereqs.hasSadin ? '' :
                `<div class="tbl-wrap"><table class="grid w-full" aria-label="ציונים שוטפים לחניך"><thead><tr><th>מקצוע</th><th>קבוצה ומורה</th><th>ציון שוטף</th><th>הוחמצו</th></tr></thead><tbody>${sadinRows || emptyRow(4, 'אין ציונים שוטפים להצגה')}</tbody></table></div>`}
              ${inactiveRows ? `<div class="text-slate-500 text-xs mt-2"><strong>ציונים מקבוצה קודמת (לא נכללים בממוצע)</strong><ul class="mt-1 space-y-1">${inactiveRows}</ul></div>` : ''}
            </div>
          </section>

          <section id="p360-panel-bagrut" class="card p360-surface" role="tabpanel" data-p360-panel="bagrut" ${activeTab === 'bagrut' ? '' : 'hidden'}>
            <header class="p360-bagrut-head">
              <h2 class="p360-bagrut-title">בגרות ופנימיים — נתונים שדווחו</h2>
              <div class="p360-bagrut-mode-switch" role="group" aria-label="אופן ארגון מקצועות הבגרות" data-p360-bagrut-mode>
                <button type="button" class="p360-mode-btn" data-act="profileBagrutMode" data-mode="subjects" aria-pressed="${bagrutMode === 'subjects'}">לפי מקצועות</button>
                <button type="button" class="p360-mode-btn" data-act="profileBagrutMode" data-mode="buckets" aria-pressed="${bagrutMode === 'buckets'}">סיים · פתוח · נכשל</button>
              </div>
            </header>
            ${bagrutBodyHtml}
            <details id="profile-more" class="p360-sub-details ui-disclosure" data-p360-detail="source">
              <summary class="profile-360-more">נתוני מקור: שאלונים וקבוצות</summary>
              <div class="flex flex-wrap gap-2 my-2" role="tablist" aria-label="נתוני חניך" data-profile-tabs="source">${PROFILE_TABS.map(([id, label]) => `
                <button type="button" role="tab" class="chip" data-act="profTab" data-sub="${id}" aria-controls="profile-source-${id}" aria-selected="${profTab === id}" aria-pressed="${profTab === id}">${label} (${counts[id]})</button>`).join('')}</div>
              ${PROFILE_TABS.map(([id]) => `<div id="profile-source-${id}" role="tabpanel" data-profile-panel="source" data-sub="${id}" ${profTab === id ? '' : 'hidden'}><div class="tbl-wrap">${tabTables[id]}</div></div>`).join('')}
            </details>
          </section>

          <section id="p360-panel-groups" class="card p360-surface" role="tabpanel" data-p360-panel="groups" ${activeTab === 'groups' ? '' : 'hidden'}>
            ${!prereqs.hasGroups ? `<p class="text-slate-500 text-xs">${UI.signalBadge('placement.unknown')}</p>` :
              `<div class="tbl-wrap"><table class="grid w-full" aria-label="קבוצות לימוד ומורים"><thead><tr><th>מקצוע</th><th>מורה וקבוצה</th><th>מצב שיבוץ</th></tr></thead><tbody>${placementMapRows || emptyRow(3, 'לא נמצאו קבוצות לימוד לחניך זה')}</tbody></table></div>`}
            ${qualityHtml}
          </section>

          <section id="p360-panel-accommodations" class="card p360-surface" role="tabpanel" data-p360-panel="accommodations" ${activeTab === 'accommodations' ? '' : 'hidden'}>
            ${typeof AccommodationsView !== 'undefined' ? AccommodationsView.profileMarkup(t) : ''}
          </section>
        </div>

        <aside class="p360-side" aria-label="מעקב וצוות">
          ${typeof TrackingView !== 'undefined' ? TrackingView.profileMarkup(t) : ''}
        </aside>
      </div>`);

    if (body) body.querySelectorAll('details').forEach(el => {
      const key = detailKey(el);
      if (key && this.state.profile.openSections[key]) el.open = true;
    });
    });
  },

  profileCurrentModel(t, rulesOrEv, maybeRules) {
    const rules = maybeRules || (rulesOrEv && Array.isArray(rulesOrEv.coreSubjects) ? rulesOrEv : Config.rulesForGrade(t.gradeKey));
    const prereqs = SignalEngine.prerequisitesFor(t.gradeKey), gradesOn = prereqs.hasSadin;
    const sheet = gradesOn ? GroupAnalyzer.sadinSheet([t], {})[0] : null;
    const sheetSubjects = sheet ? [...sheet.subjects.values()] : [];
    const groupsFor = kw => Store.groupsOf(t.tz).filter(g => !g.reinforcement && Util.matchKeywords(g.subject, kw));
    const classifyCurrent = (avg, subjects, subject) => {
      const events = subjects.flatMap(s => s.events);
      const scored = events.filter(e => e.score != null);
      const counted = scored.some(e => e.weight > 0) ? scored.filter(e => e.weight > 0) : scored;
      const missed = subjects.flatMap(s => [...s.missed.values()]);
      const confirmed = m => {
        const group = Store.groups.get(m.groupId);
        return prereqs.hasGroups && group && group.inFile && group.members.has(t.tz);
      };
      const onlyMissedZeros = avg === 0 && counted.length && counted.every(e =>
        e.score === 0 && subjects.some(s => s.missed.has(e.key)));
      const confirmedMissed = missed.filter(confirmed).length;
      const hasActualFail = counted.some(e => Number(e.score) !== 0 && !passingScore(e.score, subject) &&
        !(e.score === 0 && missed.some(m => m.key === e.key)));
      if (onlyMissedZeros) return { state: counted.every(e => missed.some(m => m.key === e.key && confirmed(m))) ? 'missed' : 'unverified', value: null, missed: confirmedMissed };
      if (avg != null) return { state: passingScore(avg, subject) ? 'ok' : 'fail', value: avg, missed: confirmedMissed, hasActualFail };
      if (missed.length) return { state: confirmedMissed ? 'missed' : 'unverified', value: null, missed: confirmedMissed };
      return null;
    };
    const status = (keywords, groups, subject) => {
      const entries = Store.activeCurrentOf(t.tz).filter(e => Util.matchKeywords(e.subject, keywords));
      const avg = Store.weightedAverage(entries.flatMap(e => e.events)).avg;
      const result = classifyCurrent(avg, sheetSubjects.filter(s => Util.matchKeywords(s.name, keywords)), subject);
      if (result) return result;
      return { state: gradesOn && (entries.length || groups.length) ? 'missing' : 'none', value: null };
    };
    const activeOf = list => (typeof BagrutFacts !== 'undefined' ? BagrutFacts.activeOnly(list) : (list || []).filter(x => x && x.enabled !== false));
    const core = new Map(), majors = new Map(), claimed = [...rules.coreSubjects.map(d => d.keywords)];
    activeOf(rules.coreSubjects).forEach(def => {
      core.set(def.id, { name: def.name, ...status(def.keywords, groupsFor(def.keywords), def.name) });
    });
    activeOf(rules.majors).filter(m => m.id !== 'english').forEach(def => {
      const grps = groupsFor(def.keywords);
      if (!grps.length && !Store.activeCurrentOf(t.tz).some(e => Util.matchKeywords(e.subject, def.keywords))) return;
      claimed.push(def.keywords);
      majors.set(def.id, { name: def.name, ...status(def.keywords, grps, def.name) });
    });
    const extraMap = new Map();
    const extraOf = name => {
      const key = Util.norm(name);
      if (!key || claimed.some(kw => Util.matchKeywords(name, kw))) return null;
      if (!extraMap.has(key)) extraMap.set(key, { name: String(name).trim(), groups: [], events: [], entries: 0 });
      return extraMap.get(key);
    };
    Store.groupsOf(t.tz).filter(g => !g.reinforcement).forEach(g => { const x = extraOf(g.subject); if (x) x.groups.push(g); });
    Store.activeCurrentOf(t.tz).forEach(e => { const x = extraOf(e.subject); if (x) { x.entries++; x.events.push(...e.events); } });
    const extras = [...extraMap.values()].map(x => {
      const avg = Store.weightedAverage(x.events).avg;
      const result = classifyCurrent(avg, sheetSubjects.filter(s => Util.norm(s.name) === Util.norm(x.name)), x.name);
      return { ...x, ...(result || { value: null, state: gradesOn && (x.entries || x.groups.length) ? 'missing' : 'none' }) };
    })
      .filter(x => x.state !== 'none' && !(x.state === 'missing' && isRoutineDuplicateSubject(x.name)))
      .sort((a, b) => natural(a.name, b.name));
    const rows = [...core.values(), ...majors.values(), ...extras];
    return { core, majors, extras, sheet, failing: rows.filter(r => r.state === 'fail'), missing: rows.filter(r => r.state === 'missing'), any: gradesOn && Store.activeCurrentOf(t.tz).length > 0 };
  },

  currentCell(c) {
    if (!c || c.state === 'none') return '<span class="text-slate-400">–</span>';
    if (c.state === 'missing') return '<span class="miss-grade" title="רשום בקבוצה / יש רשומה בסדין ציונים, אך אין ציון שוטף">חסר ציון</span>';
    if (c.state === 'missed') return '<span class="text-slate-400">—</span>';
    if (c.state === 'unverified') return '<span class="text-slate-500" title="לא ניתן לאמת החמצה ללא שיבוץ מאומת">לא ניתן לאמת</span>';
    const text = E(Util.fmt(c.value, 0));
    return c.state === 'fail'
      ? `<span class="score-alert font-bold">${text} • נכשל</span>`
      : `<span class="text-slate-800 font-normal">${text}</span>`;
  },

  navScrollTarget(tab) {
    if (tab === 'tracking' || tab === 'bagrutPrep') return document.querySelector('#trackingRoot .tracking-scroll');
    if (tab === 'bagrut') return $('bagrut-table');
    if (tab === 'sadin') return document.querySelector('#sadin-table .sticky-scroll') || $('sadin-table');
    if (tab === 'groups') return document.querySelector(this.state.groupsViewMode === 'explorer' ? '#groups-detail .sticky-scroll' : '#groups-table .sticky-scroll');
    return null;
  },

  captureNavOrigin(tz, el) {
    const st = this.state, tab = st.tab;
    const root = (el && el.closest && el.closest('table')) || $(`panel-${tab}`);
    const SEL = '[data-act="openProfile"][data-tz], [data-act="openBoardProfile"][data-tz]';
    let list = [...new Set([...(root ? root.querySelectorAll(SEL) : [])].map(n => n.dataset.tz))];
    if (list.length < 2 || !list.includes(tz)) {
      list = this.filtered(false).map(t => t.tz);
      if (!list.includes(tz)) list = [tz];
    }
    const scroller = this.navScrollTarget(tab), master = $('groups-master'), main = $('mainContent');
    st.navOrigin = {
      tab, tz, orderedTzList: list,
      subView: tab === 'groups' ? st.groupsViewMode : tab === 'sadin' ? st.sadin.view : tab === 'bagrut' ? st.bagrut.drill : '',
      ...(tab === 'sadin' && st.sadin.mode !== 'full' ? { careLens: st.sadin.careLens || SadinView.defaultCareLensId } : {}),
      label: tab === 'sadin' && st.sadin.mode !== 'full' ? 'סימני דאגה' : this.NAV_LABELS[tab] || 'מסך קודם',
      scrollTop: main ? main.scrollTop : 0, windowScrollTop: window.scrollY,
      containerScrollTop: scroller ? scroller.scrollTop : 0, masterScrollTop: tab === 'groups' && master ? master.scrollTop : 0
    };
    try { history.pushState({ sdProfile: true }, ''); this._histPushed = true; } catch (e) { this._histPushed = false; }
  },

  openProfile(tz, el) {
    const o = this.state.navOrigin;
    if (this.state.tab !== 'profile') {
      if (!(this.state.tab === 'tracking' && this.state.tracking.origin)) this.rememberScreenFilters();
      const fromCareSignals = this.state.tab === 'sadin' && this.state.sadin && this.state.sadin.mode !== 'full';
      if (fromCareSignals) {
        this.state.profile.activeTab = 'current';
        this.state.profile.sadinTab = 'summary';
        this.state.profileSection = 'overview';
      } else {
        const targetTab = el && el.dataset.section === 'accommodations' ? 'accommodations' : (this.state.profile.activeTab || 'current');
        this.state.profile.activeTab = MAIN_TABS.includes(targetTab) ? targetTab : 'current';
        this.state.profileSection = this.state.profile.activeTab === 'accommodations' ? 'accommodations' : 'overview';
      }
      this.captureNavOrigin(tz, el);
    } else if (o) {
      o.tz = tz;
      if (o.orderedTzList && !o.orderedTzList.includes(tz)) o.orderedTzList = null;
    }
    recordRecentTz(tz);
    this.state.profileTz = tz;
    this.dirty.add('profile');
    this.closeModal();
    this.showTab('profile');
    this.scrollToTop();
  },

  setProfile(tz) {
    recordRecentTz(tz);
    this.state.profileTz = tz;
    if (this.state.navOrigin) this.state.navOrigin.tz = tz;
    this.dirty.add('profile');
    this.renderTab('profile');
    this.scrollToTop();
  },

  profileStep(d) {
    const list = this.profileList();
    const i = list.findIndex(t => t.tz === this.state.profileTz) + d;
    if (list[i]) this.setProfile(list[i].tz);
  },

  renderProfileNav(pos, total) {
    const o = this.state.navOrigin, back = $('profBack'), findBtn = $('profFindBtn'), stepper = $('profStepper');
    const prev = $('profPrev'), next = $('profNext');
    if (back) {
      back.classList.toggle('hidden', !o);
      if (o) back.innerHTML = `<span class="ui-back-arrow" aria-hidden="true">→</span> חזרה ל${E(o.label)}`;
    }
    if (findBtn) findBtn.classList.toggle('hidden', !!o);
    if (stepper) stepper.classList.toggle('hidden', !(o && total > 1));
    if (prev) prev.disabled = pos <= 1;
    if (next) next.disabled = pos >= total;
    setText('profPos', total ? `${pos} מתוך ${total}` : '');
  },

  profBack() {
    if (!this.state.navOrigin) return;
    if (this._histPushed) {
      history.back();
      setTimeout(() => { if (this.state.tab === 'profile' && this.state.navOrigin) this.returnToOrigin(); }, 400);
    } else this.returnToOrigin();
  },

  returnToOrigin() {
    const o = this.state.navOrigin;
    if (!o) return;
    this.state.navOrigin = null;
    this._histPushed = false;
    this.dirty.add('profile');
    if (o.tab === 'sadin' && o.careLens) this.state.sadin.careLens = o.careLens;
    this.showTab(o.tab);
    const main = $('mainContent');
    const apply = () => {
      if (main) main.scrollTop = o.scrollTop;
      window.scrollTo(0, o.windowScrollTop);
      const scroller = this.navScrollTarget(o.tab);
      if (scroller) scroller.scrollTop = o.containerScrollTop;
      const master = $('groups-master');
      if (master && o.tab === 'groups') master.scrollTop = o.masterScrollTop;
    };
    apply();
    setTimeout(() => {
      apply();
      const panel = $(`panel-${o.tab}`);
      const hit = panel && [...panel.querySelectorAll('[data-tz]')].find(n => n.dataset.tz === o.tz && /^(openProfile|openBoardProfile)$/.test(n.dataset.act));
      const row = hit && (hit.closest('tr') || hit);
      if (!row) return;
      const box = (this.navScrollTarget(o.tab) || main).getBoundingClientRect(), r = row.getBoundingClientRect();
      if (r.top < box.top + 40 || r.bottom > box.bottom) row.scrollIntoView({ block: 'center' });
      row.classList.add('nav-flash');
      setTimeout(() => row.classList.remove('nav-flash'), 2600);
    }, 30);
  },

  scrollToTop() {
    const main = $('mainContent');
    if (main) main.scrollTop = 0;
    window.scrollTo({ top: 0 });
  },

  saveProfileField(patch) {
    const tz = this.state.profileTz;
    if (!tz) return;
    const res = Config.setException(tz, patch);
    if (Object.prototype.hasOwnProperty.call(patch, 'note')) setText('profile-note-status', res.ok === false ? 'השמירה נכשלה' : 'ההערה נשמרה');
    this.toast(res.ok === false ? res.error : 'נשמר', res.ok === false ? 'error' : 'ok');
  }
  };
})();
