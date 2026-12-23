/*
 * הסדין אינו מסך עצמאי בתפריט הראשי: הוא נפתח כפאנל ממוקדי חולשה,
 * ורכיביו משולבים במעקב ורמזור. אין למחוק את ה-ID-ים ההיסטוריים
 * שב-index.html, המשמשים עדיין את בדיקות הרגרסיה.
 */
(function () {
  'use strict';
  const E = Util.esc;
  const $ = id => document.getElementById(id);
  const setHtml = (id, html) => { const el = $(id); if (el) el.innerHTML = html; return el; };
  const natural = (a, b) => String(a).localeCompare(String(b), 'he', { numeric: true });
  const teachersForSubject = (roster, subject) => {
    const teachers = new Set();
    roster.forEach(t => {
      Store.groupsOf(t.tz).forEach(g => {
        if (g.subject && GroupAnalyzer.sadinSubject(g.subject) === subject && g.teacher) teachers.add(g.teacher);
      });
      Store.activeCurrentOf(t.tz).forEach(e => {
        const teacher = (Store.groups.get(e.groupId) || {}).teacher || e.teacher;
        if (e.subject && GroupAnalyzer.sadinSubject(e.subject) === subject && teacher) teachers.add(teacher);
      });
    });
    return [...teachers].sort(natural);
  };
  const confirmedEvent = (event, hasGroups, tz) => SignalEngine.isConfirmedMissed(event, hasGroups, tz);
  const confirmedMissed = (subject, hasGroups) => SignalEngine.subjectState(subject, subject.gradeKey, hasGroups).missed;
  const formatMissedCount = count => count === 1 ? '1 הוחמץ' : count > 1 ? `${count} הוחמצו` : '';
  const missedLabel = count => count ? `<span class="miss-grade">${formatMissedCount(count)}</span>` : '';
  const prerequisitesByGrade = roster => new Map([...new Set(roster.map(t => t.gradeKey))]
    .map(grade => [grade, SignalEngine.prerequisitesFor(grade)]));
  const isSocial = name => Util.norm(name) === Util.norm('מעורבות חברתית');
  const failingSubject = s => SignalEngine.subjectState(s, s.gradeKey, false).fail;
  const hasEventData = ev => ev && (ev.score != null || String(ev.scoreRaw || '').trim() !== '');
  const stripLabels = { fail: 'נכשל', missed: 'החמצות', borderline: 'גבולי', clean: 'תקין', multiple: '2+ מקצועות בסיכון' };
  const subjectStatusLabels = { fail: 'נכשלים במקצוע', missed: 'החמצות במקצוע', borderline: 'גבולי במקצוע', passing: 'עוברים', ungraded: 'ללא ציון' };
  const averageLabels = { threshold: 'מתחת לסף השכבה', below55: 'מתחת ל-55', passing55: 'עוברים (55+)', ungraded: 'ללא ציון' };
  const subjectName = (name, grade) => Config.withRulesForGrade(grade, () => GroupAnalyzer.sadinSubject(name));
  function subjectGroups(roster, subject) {
    const groups = new Map();
    const add = (t, id, teacher, name) => {
      const groupId = String(id || ''), groupTeacher = teacher || '';
      const key = JSON.stringify([groupId, groupTeacher]);
      if (!groups.has(key)) groups.set(key, { groupId, teacher: groupTeacher, name: name || '', students: new Set() });
      groups.get(key).students.add(t.tz);
    };
    roster.forEach(t => {
      Store.groupsOf(t.tz).forEach(g => {
        if (g.inFile && g.subject && subjectName(g.subject, t.gradeKey) === subject)
          add(t, g.groupId, g.teacher, g.name);
      });
      Store.activeCurrentOf(t.tz).forEach(e => {
        if (e.subject && subjectName(e.subject, t.gradeKey) === subject) {
          const g = Store.groups.get(e.groupId);
          add(t, e.groupId, (g && g.teacher) || e.teacher, g && g.name);
        }
      });
    });
    return [...groups.values()].sort((a, b) => natural(a.teacher, b.teacher) || natural(a.groupId, b.groupId));
  }
  function matchesSubjectStatus(row, name, status, enrolled) {
    const subject = row.subjects.get(name);
    if (!subject) return status === 'ungraded' && enrolled;
    const state = SignalEngine.subjectState(subject, row.t.gradeKey, SignalEngine.prerequisitesFor(row.t.gradeKey).hasGroups);
    if (status === 'fail') return state.fail;
    if (status === 'missed') return state.missed > 0;
    if (status === 'borderline') return state.borderline;
    if (status === 'passing') return subject.avg != null && !state.fail &&
      SignalEngine.isPassingScore(subject.avg, { social: isSocial(name) }, Config.rulesForGrade(row.t.gradeKey));
    if (status === 'ungraded') return subject.avg == null;
    return true;
  }
  function matchesAverage(row, filter) {
    if (!filter || filter === 'all') return true;
    if (filter === 'ungraded') return row.overall == null;
    if (row.overall == null) return false;
    if (filter === 'threshold') return row.overall < Number(Config.rulesForGrade(row.t.gradeKey).passGrade);
    if (filter === 'below55') return row.overall < 55;
    return filter === 'passing55' && row.overall >= 55;
  }
  function narrowSubject(row, name, filter) {
    const subject = row.subjects.get(name);
    if (!subject || !(filter.teacher || filter.groupId)) return row;
    const matches = item => (!filter.groupId || String(item.groupId || '') === filter.groupId) &&
      (!filter.teacher || (item.teacher || '') === filter.teacher);
    const entries = subject.entries.filter(matches), events = subject.events.filter(matches);
    const missed = new Map([...subject.missed].filter(([, item]) => matches(item)));
    const subjects = new Map(row.subjects);
    subjects.set(name, { ...subject, entries, events, missed, avg: Store.weightedAverage(events).avg });
    return normalizeRow({ ...row, subjects }, false);
  }
  function filterButton(kind, subject, active, label) {
    return `<button type="button" class="sd-column-filter${active ? ' is-active' : ''}" data-act="sadinColumnFilter" data-filter-kind="${kind}" data-subject="${E(subject || '')}" aria-label="${E(`סינון ${label}`)}" aria-haspopup="dialog" aria-expanded="false">▾</button>`;
  }
  function preserveSheetScroll(callback) {
    const scrollbox = () => document.querySelector('#sadin-table .sticky-scroll') ||
      ($('sadin-table') && $('sadin-table').classList.contains('sticky-scroll') ? $('sadin-table') : null);
    const before = scrollbox(), top = before ? before.scrollTop : 0, left = before ? before.scrollLeft : 0;
    callback();
    const after = scrollbox();
    if (after) { after.scrollTop = top; after.scrollLeft = left; }
  }
  const RISK_RULES_KEY = 'schoolDashboard.careSignals.riskRules.v3';
  const CARE_GRADE_THRESHOLD_KEY = 'schoolDashboard.careSignals.gradeThreshold.v1';
  const DEFAULT_RISK_RULES = { minFails: 2, minMissed: 0 };
  const CARE_GRADE_THRESHOLDS = Object.freeze([50, 55, 60, 65, 70]);
  const ALL_CAP = 18;
  const STONE_SHAPES = [
    'M 22,12 C 44,4 92,6 112,18 C 128,28 130,52 114,66 C 94,80 40,78 18,66 C 4,56 4,24 22,12 Z',
    'M 30,8 C 60,4 102,12 120,28 C 132,40 124,64 100,72 C 74,80 28,76 14,60 C 2,44 8,14 30,8 Z',
    'M 18,22 C 36,6 84,4 108,16 C 128,26 128,58 106,68 C 82,78 36,78 16,66 C 2,56 4,34 18,22 Z',
    'M 26,10 C 56,6 98,8 118,24 C 130,36 126,62 110,70 C 86,78 32,76 14,68 C 2,60 4,18 26,10 Z',
    'M 24,14 C 48,4 94,10 116,20 C 130,28 128,54 112,68 C 92,80 44,74 20,66 C 4,58 6,24 24,14 Z',
    'M 34,8 C 66,4 106,10 122,26 C 132,38 122,66 96,74 C 66,80 24,74 12,56 C 4,40 12,14 34,8 Z',
    'M 18,16 C 42,6 88,4 114,18 C 130,28 128,54 110,66 C 88,78 40,80 18,64 C 2,50 4,24 18,16 Z',
    'M 28,12 C 58,4 98,10 118,22 C 132,32 126,60 104,70 C 78,80 34,76 14,62 C 2,50 8,20 28,12 Z',
    'M 22,18 C 46,6 90,6 114,16 C 130,24 128,56 108,68 C 84,78 38,78 16,64 C 2,52 6,28 22,18 Z',
    'M 32,10 C 62,4 100,10 118,24 C 130,36 126,62 104,72 C 78,80 30,76 14,60 C 2,46 10,16 32,10 Z'
  ];
  const STONE_TIERS = [
    { top: '#f6f2e6', bottom: '#e4dcc6', rim: '#b2a88e', text: '#1f3324', bubbleBg: '#ece5d2', bubbleInk: '#1f3324' },
    { top: '#f0d8ab', bottom: '#dcba7b', rim: '#a6854a', text: '#232e1e', bubbleBg: '#e8cc97', bubbleInk: '#232e1e' },
    { top: '#e6ac82', bottom: '#cf875a', rim: '#965834', text: '#231b15', bubbleBg: '#df9e72', bubbleInk: '#231b15' },
    { top: '#cc745c', bottom: '#b0533d', rim: '#783222', text: '#fdf8f2', bubbleBg: '#bd614a', bubbleInk: '#fdf8f2' }
  ];
  function hashTz(str) {
    let h = 2166136261;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }
  function stoneTierIndex(s) {
    const count = s.failingSubjectsCount ?? s.fails ?? 0;
    const avg = s.overallAvg;
    const bScore = count >= 4 ? 2.2 : count === 3 ? 1.3 : count === 2 ? 0.5 : 0;
    const aScore = avg == null ? 0.5 : avg < 40 ? 1.8 : avg < 48 ? 1.3 : avg < 55 ? 0.9 : avg < 65 ? 0.45 : 0;
    const total = bScore + aScore;
    if (total >= 2.25) return 3;
    if (total >= 1.55) return 2;
    if (total >= 0.85) return 1;
    return 0;
  }
  function stoneScale(count) {
    if (count >= 4) return 1.13;
    if (count === 3) return 1.06;
    return 0.98;
  }
  function buildBreadthZones() {
    const defs = [[1, false], [2, false], [3, false], [4, true]];
    const n = defs.length;
    return defs.map(([val, isPlus], idx) => {
      const count = val === 1 ? 'מקצוע אחד' : val === 4 ? '<bdi dir="ltr">4</bdi> ומעלה' : `<bdi dir="ltr">${val}</bdi> מקצועות`;
      // RTL: idx 0 is rightmost (~0.80), last idx is leftmost (~0.15)
      const xFrac = n === 1 ? 0.5 : 0.80 - (idx / (n - 1)) * 0.65;
      return { val, isPlus, label: count, xFrac };
    });
  }
  function zoneIndexForCount(count, zones) {
    for (let i = zones.length - 1; i >= 0; i--) {
      if (count >= zones[i].val) return i;
    }
    return 0;
  }
  function careAverageRange(stones, gradeThreshold) {
    const avgs = stones.map(s => s.overallAvg).filter(v => v != null && Number.isFinite(v));
    let minAvg = avgs.length ? Math.min(...avgs) : 35;
    let maxAvg = avgs.length ? Math.max(...avgs) : 75;
    minAvg = Math.min(minAvg, 40);
    maxAvg = Math.max(maxAvg, gradeThreshold);
    if (maxAvg - minAvg < 18) {
      const mid = (minAvg + maxAvg) / 2;
      minAvg = mid - 9;
      maxAvg = mid + 9;
    }
    return { minAvg, maxAvg };
  }
  function careZoneBounds(zones) {
    const byX = zones.map((zone, idx) => ({ idx, x: zone.xFrac })).sort((a, b) => a.x - b.x);
    const edges = [0.04, ...byX.slice(1).map((zone, i) => (byX[i].x + zone.x) / 2), 0.96];
    return byX.map((zone, i) => ({ idx: zone.idx, min: edges[i], max: edges[i + 1] }));
  }
  function meadowBgSvg() {
    return `<svg class="care-meadow-bg" viewBox="0 0 1440 820" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <radialGradient id="careSunGlow" cx="84%" cy="10%" r="45%">
          <stop offset="0%" stop-color="#fff8dc" stop-opacity="0.45"/>
          <stop offset="55%" stop-color="#d4e4a8" stop-opacity="0.16"/>
          <stop offset="100%" stop-color="#8dae74" stop-opacity="0"/>
        </radialGradient>
        <radialGradient id="careDappleA" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#f7f2d4" stop-opacity="0.22"/>
          <stop offset="100%" stop-color="#f7f2d4" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <rect width="1440" height="820" fill="url(#careSunGlow)"/>
      <ellipse cx="1180" cy="145" rx="220" ry="130" fill="url(#careDappleA)"/>
      <ellipse cx="760" cy="290" rx="190" ry="110" fill="url(#careDappleA)"/>
      <ellipse cx="320" cy="540" rx="210" ry="120" fill="url(#careDappleA)"/>
      <path d="M -60,260 C 260,210 540,320 860,240 C 1120,175 1310,120 1500,150" fill="none" stroke="rgba(255,252,240,0.13)" stroke-width="1.4"/>
      <path d="M -60,470 C 290,410 610,510 960,395 C 1190,320 1340,265 1500,295" fill="none" stroke="rgba(255,252,240,0.11)" stroke-width="1.3"/>
      <path d="M -60,655 C 240,595 570,675 930,575 C 1180,505 1340,465 1500,490" fill="none" stroke="rgba(255,252,240,0.1)" stroke-width="1.2"/>
      <path d="M 120,840 C 390,740 730,775 1070,695 C 1260,650 1380,625 1500,645" fill="none" stroke="rgba(255,252,240,0.09)" stroke-width="1.1"/>
      <g opacity="0.26" stroke="#355138" fill="rgba(235,242,216,0.34)" stroke-width="1.2" stroke-linecap="round">
        <path d="M 1455,115 C 1390,98 1340,72 1288,36" fill="none"/>
        <ellipse cx="1398" cy="84" rx="18" ry="7" transform="rotate(-26 1398 84)"/>
        <ellipse cx="1352" cy="64" rx="17" ry="6.5" transform="rotate(-32 1352 64)"/>
        <ellipse cx="1312" cy="48" rx="15" ry="6" transform="rotate(-38 1312 48)"/>
      </g>
      <g opacity="0.22" stroke="#2c452f" fill="rgba(194,218,176,0.28)" stroke-width="1.2" stroke-linecap="round">
        <path d="M -10,725 C 48,708 98,678 142,642" fill="none"/>
        <ellipse cx="44" cy="696" rx="18" ry="7" transform="rotate(-28 44 696)"/>
        <ellipse cx="92" cy="672" rx="16" ry="6.5" transform="rotate(-34 92 672)"/>
      </g>
    </svg>`;
  }
  function layoutCareStones(stageEl, stones, zones, gradeThreshold) {
    if (!stageEl) return;
    const W = Math.max(360, stageEl.clientWidth || 1100);
    const H = Math.max(360, stageEl.clientHeight || 580);
    const padTop = 112, padBottom = 92, padLeft = 78, padRight = 92;
    const usableH = Math.max(140, H - padTop - padBottom);
    const { minAvg, maxAvg } = careAverageRange(stones, gradeThreshold);
    const zoneBounds = careZoneBounds(zones);
    const boundsByIdx = new Map(zoneBounds.map(bound => [bound.idx, bound]));
    const nodes = stones.map((s, idx) => {
      const h = hashTz(s.t.tz);
      const count = s.failingSubjectsCount ?? s.fails ?? 0;
      const zIdx = zoneIndexForCount(count, zones);
      const zone = zones[zIdx];
      const bounds = boundsByIdx.get(zIdx);
      const laneWidth = W * (bounds.max - bounds.min);
      const scale = Math.min(stoneScale(count), Math.max(0.5, (laneWidth - 16) / 126));
      const jitterX = ((((h >>> 11) % 100) / 100) - 0.5) * Math.min(54, W * 0.05);
      const jitterY = ((((h >>> 18) % 100) / 100) - 0.5) * 16;
      const rx = (126 * scale) / 2;
      const minX = Math.max(padLeft + rx, W * bounds.min + rx);
      const maxX = Math.min(W - padRight - rx, W * bounds.max - rx);
      const tx = minX > maxX ? W * zone.xFrac : Math.max(minX, Math.min(maxX, W * zone.xFrac + jitterX));
      const avg = s.overallAvg != null && Number.isFinite(s.overallAvg) ? s.overallAvg : (minAvg + maxAvg) / 2;
      const normY = Math.max(0, Math.min(1, (maxAvg - avg) / (maxAvg - minAvg)));
      const ty = Math.max(padTop, Math.min(H - padBottom, padTop + normY * usableH + jitterY));
      return {
        idx,
        tz: s.t.tz,
        zone: zIdx,
        scale,
        x: tx,
        y: ty,
        tx,
        ty,
        minX,
        maxX,
        rx,
        ry: (76 * scale) / 2
      };
    });
    const gap = 12;
    const iterations = 64;
    for (let iter = 0; iter < iterations; iter++) {
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j];
          if (a.zone !== b.zone) continue;
          let dx = b.x - a.x;
          let dy = b.y - a.y;
          const minX = a.rx + b.rx + gap;
          const minY = a.ry + b.ry + gap;
          const nx = dx / minX;
          const ny = dy / minY;
          const dist2 = nx * nx + ny * ny;
          if (dist2 < 1) {
            if (dist2 < 1e-6) {
              const angle = ((i * 2.39996 + j) % 6.28318);
              dx = Math.cos(angle) * 2;
              dy = Math.sin(angle) * 2;
            }
            const dist = Math.sqrt(Math.max(dist2, 1e-4));
            const overlap = (1 - dist) * 0.52;
            const pushX = (dx / Math.max(Math.abs(dx) + Math.abs(dy), 1)) * minX * overlap;
            const pushY = (dy / Math.max(Math.abs(dx) + Math.abs(dy), 1)) * minY * overlap;
            a.x -= pushX;
            a.y -= pushY;
            b.x += pushX;
            b.y += pushY;
          }
        }
      }
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        n.x += (n.tx - n.x) * 0.055;
        n.y += (n.ty - n.y) * 0.055;
        n.x = Math.max(n.minX, Math.min(n.maxX, n.x));
        n.y = Math.max(padTop + n.ry * 0.35, Math.min(H - padBottom - n.ry * 0.35, n.y));
      }
    }
    const btns = stageEl.querySelectorAll('.care-stone[data-tz]');
    const byTz = new Map(nodes.map(n => [n.tz, n]));
    btns.forEach(btn => {
      const pos = byTz.get(btn.dataset.tz);
      if (!pos) return;
      btn.style.left = `${Math.round(pos.x)}px`;
      btn.style.top = `${Math.round(pos.y)}px`;
      btn.style.width = `${Math.round(126 * pos.scale)}px`;
      btn.style.height = `${Math.round(76 * pos.scale)}px`;
    });
    const { minAvg: yMin, maxAvg: yMax } = careAverageRange(stones, gradeThreshold);
    stageEl.querySelectorAll('.care-y-guide[data-value]').forEach(guide => {
      const value = Number(guide.dataset.value);
      const normY = Math.max(0, Math.min(1, (yMax - value) / (yMax - yMin)));
      guide.style.top = `${Math.round(padTop + normY * usableH)}px`;
      guide.classList.toggle('is-hidden', value === 40 && Math.abs(gradeThreshold - 40) < 12);
    });
    const passGuide = stageEl.querySelector(`.care-y-guide[data-value="${gradeThreshold}"]`);
    const passShade = stageEl.querySelector('.care-pass-shade');
    if (passGuide && passShade) passShade.style.top = passGuide.style.top;
    stageEl.querySelectorAll('.care-depth-lane[data-zone]').forEach(lane => {
      const bound = zoneBounds.find(item => item.idx === Number(lane.dataset.zone));
      if (!bound) return;
      lane.style.left = `${bound.min * 100}%`;
      lane.style.width = `${(bound.max - bound.min) * 100}%`;
    });
  }
  function careGradeThreshold(app) {
    const st = app.state.sadin;
    if (CARE_GRADE_THRESHOLDS.includes(st.gradeThreshold)) return st.gradeThreshold;
    let raw = null;
    try { raw = window.localStorage.getItem(CARE_GRADE_THRESHOLD_KEY); }
    catch (error) {
      console.warn('care grade threshold storage', error);
      app.toast('לא ניתן לקרוא את סף המקצוע מהאחסון; ברירת המחדל תקפה לסשן הנוכחי בלבד.', 'warn');
    }
    const saved = raw == null ? 55 : Number(raw);
    if (raw != null && !CARE_GRADE_THRESHOLDS.includes(saved))
      app.toast('סף המקצוע השמור אינו תקין; נעשה שימוש בברירת המחדל.', 'warn');
    st.gradeThreshold = CARE_GRADE_THRESHOLDS.includes(saved) ? saved : 55;
    return st.gradeThreshold;
  }
  function saveCareGradeThreshold(app, value) {
    const threshold = Number(value);
    if (!CARE_GRADE_THRESHOLDS.includes(threshold)) {
      app.toast('יש לבחור סף מקצוע מתוך האפשרויות המוצגות.', 'warn');
      return false;
    }
    app.state.sadin.gradeThreshold = threshold;
    app.dirty.add('overview');
    try { window.localStorage.setItem(CARE_GRADE_THRESHOLD_KEY, String(threshold)); }
    catch (error) {
      console.warn('care grade threshold storage', error);
      app.toast('לא ניתן לשמור את סף המקצוע באחסון; הוא תקף לסשן הנוכחי בלבד.', 'warn');
    }
    return true;
  }
  function careDetailContents(student, gradeThreshold) {
    const tier = STONE_TIERS[stoneTierIndex(student)];
    const avgTxt = student.overallAvg == null ? '—' : Util.fmt(student.overallAvg, 1);
    const count = student.failingSubjectsCount ?? student.fails ?? 0;
    const failCountText = count === 1 ? 'מקצוע אחד' : `${count} מקצועות`;
    const failChips = student.failedSubjects.map(f =>
      `<span class="weak-reason-chip is-fail">${E(f.name)} ${Util.fmt(f.avg, 1)}</span>`
    ).join('');
    const missChip = student.missedCount > 0
      ? `<span class="weak-reason-chip is-miss">${student.missedCount} החמצות</span>` : '';
    const calmChip = !failChips && !missChip
      ? '<span class="weak-reason-chip is-calm">תמונת מצב תקינה</span>' : '';
    const metaParts = [
      `${failCountText} מתחת ל־${gradeThreshold}`,
      student.missedCount > 0 ? `${student.missedCount} החמצות` : ''
    ].filter(Boolean).join(' · ');
    let meaning;
    if (count > 0 && student.missedCount > 0)
      meaning = `${count === 1 ? 'קושי במקצוע אחד' : `קושי ב־${count} מקצועות`} לצד ${student.missedCount} החמצות — כדאי ליזום שיחה אישית ועיטוף.`;
    else if (student.missedCount > 0)
      meaning = 'צבירת החמצות — כדאי לברר חסמים, נוכחות והגשה.';
    else if (count >= 2)
      meaning = `קושי ב־${count} מקצועות במקביל — כדאי לתאם עיטוף מערכתי.`;
    else if (count === 1)
      meaning = 'קושי ממוקד במקצוע אחד — כדאי לתאם חיזוק אישי.';
    else meaning = `ללא מקצועות מתחת ל־${gradeThreshold} או החמצות בשוטף — תמונת מצב תקינה.`;
    return `<div class="care-detail-head">
        <div class="care-detail-who">
          <h2 class="weak-spotlight-name">${E(student.t.name)}</h2>
          <span class="weak-spotlight-cls">${E(Util.gl(student.t.gradeKey))} · ${E(Config.classLabel(student.t.classKey))}</span>
        </div>
        <button type="button" class="care-detail-close" data-act="weakCloseDetail" aria-label="סגירת פירוט">×</button>
      </div>
      <div class="care-detail-metric">
        <div class="care-detail-circle" style="background:${tier.bubbleBg};color:${tier.bubbleInk};">
          <strong>${avgTxt}</strong>
          <span>ממוצע</span>
        </div>
        <p class="care-detail-summary">${E(metaParts || 'תמונת מצב בשוטף')}</p>
      </div>
      <div class="weak-radar-tags care-detail-tags">${failChips}${missChip}${calmChip}</div>
      <div class="weak-spotlight-meaning">${E(meaning)}</div>
      <button type="button" class="btn btn-primary weak-spotlight-cta" data-act="openProfile" data-tz="${E(student.t.tz)}">פתח תיק חניך</button>`;
  }
  function careStoneFor(meadow, tz) {
    return meadow && [...meadow.querySelectorAll('.care-stone[data-tz]')].find(stone => stone.dataset.tz === tz);
  }
  function animateCareCard(card, stone, closing = false, pulse = false) {
    if (!card || typeof card.animate !== 'function') return null;
    const duration = closing ? 200 : pulse ? 180 : 300;
    const cardRect = card.getBoundingClientRect();
    const stoneRect = stone && stone.getBoundingClientRect();
    const dx = stoneRect ? stoneRect.left + stoneRect.width / 2 - cardRect.left - cardRect.width / 2 : 0;
    const dy = stoneRect ? stoneRect.top + stoneRect.height / 2 - cardRect.top - cardRect.height / 2 : 0;
    const from = pulse
      ? { transform: `translate(${dx * 0.08}px, ${dy * 0.08}px) scale(.98)`, opacity: 0.86 }
      : { transform: `translate(${dx}px, ${dy}px) scale(.18)`, opacity: 0 };
    const to = { transform: 'translate(0, 0) scale(1)', opacity: 1 };
    if (typeof card.getAnimations === 'function') card.getAnimations().forEach(animation => animation.cancel());
    return card.animate(closing ? [to, from] : [from, to], {
      duration,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      fill: 'both'
    });
  }
  function clearCareSelection(meadow) {
    if (!meadow) return;
    const layer = meadow.querySelector('.care-stones-layer');
    if (layer) layer.classList.remove('has-selection');
    meadow.querySelectorAll('.care-stone.is-selected').forEach(stone => {
      stone.classList.remove('is-selected');
      stone.setAttribute('aria-pressed', 'false');
    });
    meadow.querySelectorAll('.care-depth-lane.is-active').forEach(lane => lane.classList.remove('is-active'));
  }
  function closeCareDetail(app, restoreFocus = true) {
    const tz = app.state.sadin.weakStudentTz;
    const meadow = document.querySelector('#sadin-table .care-meadow');
    const card = meadow && meadow.querySelector('.care-detail-card');
    const stone = careStoneFor(meadow, tz);
    app.state.sadin.weakStudentTz = null;
    clearCareSelection(meadow);
    if (!card) return false;
    card.classList.add('is-closing');
    const animation = animateCareCard(card, stone, true);
    const finish = () => {
      card.remove();
      if (restoreFocus && stone && stone.isConnected) stone.focus();
    };
    if (animation) animation.onfinish = finish;
    else finish();
    return true;
  }
  const validRiskRules = rules => rules && Number.isInteger(rules.minFails) && rules.minFails >= 0 && rules.minFails <= 5 &&
    Number.isInteger(rules.minMissed) && rules.minMissed >= 0 && rules.minMissed <= 5;
  function riskRuleCaption(rules) {
    const count = rules.minFailingSubjects;
    const threshold = rules.gradeThreshold;
    return count === 1
      ? `מקצוע אחד ומעלה מתחת ל־${threshold}`
      : `${count}+ מקצועות מתחת ל־${threshold}`;
  }
  function weaknessRiskRules(app) {
    return { gradeThreshold: careGradeThreshold(app), minFailingSubjects: 1 };
  }

  function saveWeaknessRiskRules(app, rules) {
    app.state.sadin.weakRiskRules = { ...rules };
    app.dirty.add('overview');
    try { window.localStorage.setItem(RISK_RULES_KEY, JSON.stringify(app.state.sadin.weakRiskRules)); }
    catch (error) {
      console.warn('weakness risk rules storage', error);
      app.toast('לא ניתן לשמור את הגדרת הסיכון באחסון; היא תקפה לסשן הנוכחי בלבד.', 'warn');
    }
  }

  function riskPopover() {
    const stepper = (key, label, suffix) => `<div class="weak-risk-row"><span>${label}</span>
      <div class="weak-risk-stepper"><button type="button" data-act="weaknessRiskAdjust" data-key="${key}" data-step="-1" aria-label="הפחתת ${suffix}">−</button>
      <span class="weak-risk-value" data-key="${key}"></span>
      <button type="button" data-act="weaknessRiskAdjust" data-key="${key}" data-step="1" aria-label="הגדלת ${suffix}">+</button></div><span>${suffix}</span></div>`;
    return `<div id="weak-risk-popover" class="card weak-risk-popover" role="dialog" aria-labelledby="weak-risk-heading" tabindex="-1">
      <h2 id="weak-risk-heading">מתי חניך נחשב בסיכון?</h2>
      ${stepper('minFails', 'נכשל לפחות ב-', 'מקצועות')}
      ${stepper('minMissed', 'הוחמצו לו לפחות', 'הערכות')}
      <p class="weak-risk-help">שני התנאים חייבים להתקיים יחד (וגם). ההגדרה חלה על כל המסך.</p>
      <div class="weak-risk-preview" role="status" aria-live="polite"></div>
      <div class="weak-risk-actions"><button type="button" class="btn btn-primary btn-sm" data-act="weaknessRiskApply">החל</button>
      <button type="button" class="weak-risk-reset" data-act="weaknessRiskReset">איפוס לברירת מחדל</button></div></div>`;
  }

  function updateRiskPopover(app) {
    const pop = $('weak-risk-popover'), rules = app.state.sadin.weakRiskDraft;
    if (!pop || !rules) return;
    pop.style.transform = '';
    const rect = pop.getBoundingClientRect();
    const shift = rect.left < 8 ? 8 - rect.left : rect.right > window.innerWidth - 8 ? window.innerWidth - 8 - rect.right : 0;
    if (shift) pop.style.transform = `translateX(${shift}px)`;
    pop.querySelectorAll('.weak-risk-value').forEach(el => {
      const value = rules[el.dataset.key];
      el.textContent = `${value}+`;
    });
    pop.querySelectorAll('[data-act="weaknessRiskAdjust"]').forEach(el => {
      const key = el.dataset.key, step = Number(el.dataset.step);
      el.disabled = !validRiskRules({ ...rules, [key]: rules[key] + step });
    });
    const preview = pop.querySelector('.weak-risk-preview'), roster = app.filtered();
    if (!Store.loaded.grades && roster.length) {
      preview.textContent = 'לא ניתן לקבוע ללא נתוני ציונים שוטפים.';
      return;
    }
    const model = SignalEngine.computeCareSignals(roster, rules);
    const riskyClasses = model.homerooms.filter(c => c.concernCount > 0).length;
    const incomplete = [...prerequisitesByGrade(roster).values()].some(p => !p.hasSadin || (rules.minMissed > 0 && !p.hasGroups));
    preview.textContent = `בהגדרה הזו: ${riskyClasses} מתוך ${model.homerooms.length} כיתות · ${model.edgeStudents.length} חניכים עם סימני דאגה בסינון${incomplete || (rules.minMissed > 0 && model.globalUncertain) ? ' · הנתונים עשויים להיות חלקיים' : ''}`;
  }

  function relevantSubject(s) {
    const rules = Config.rules();
    const names = [s.name, ...s.entries.map(e => e.displaySubject || e.subject)];
    const defs = [...rules.coreSubjects, ...rules.majors, ...rules.internals].filter(d => d.enabled !== false);
    return defs.some(d => names.some(name =>
      Util.matchKeywords(name, [...(d.keywords || []), ...(d.groupKeywords || []), d.name]))) ||
      s.entries.some(e => {
        const group = Store.groups.get(e.groupId);
        return group && GroupAnalyzer.isMajorGroup(group);
      });
  }

  function normalizeRow(row, early) {
    return Config.withRulesForGrade(row.t.gradeKey, () => {
      const subjects = early ? new Map([...row.subjects].filter(([, s]) => relevantSubject(s))) : row.subjects;
      return { ...row, subjects, failing: [...subjects.values()].filter(failingSubject).length,
        missed: [...subjects.values()].reduce((n, s) => n + s.missed.size, 0) };
    });
  }

  function signalSummary(roster, rows, opts, strip) {
    const prereqs = prerequisitesByGrade(roster);
    const missing = [...prereqs].flatMap(([grade, p]) => {
      return [
        !p.hasSadin ? UI.signalBadge('sadin.unknown', `לא ניתן לקבוע — חסר קובץ סדין לשכבה ${Util.gl(grade)}`) : '',
        !p.hasGroups ? UI.signalBadge('placement.unknown', `לא ניתן לקבוע שיבוץ — חסר קובץ קבוצות לשכבה ${Util.gl(grade)}`) : ''
      ].filter(Boolean);
    });
    const all = SignalEngine.computeAll(opts), pedagogical = new Map(), quality = new Map();
    const add = (map, id, tz) => {
      if (!map.has(id)) map.set(id, new Set());
      map.get(id).add(tz);
    };
    rows.forEach(row => {
      const signal = all.byTz.get(row.t.tz);
      row.subjects.forEach(subject => {
        const state = SignalEngine.subjectState(subject, row.t.gradeKey, signal.prereqs.hasGroups);
        if (state.fail) add(pedagogical, 'sadin.fail', row.t.tz);
        if (state.borderline) add(pedagogical, 'sadin.borderline', row.t.tz);
        if (state.missed) add(pedagogical, 'sadin.missed_event', row.t.tz);
      });
      signal.dataQuality.filter(f => f.id === 'data.sadin_not_enrolled').forEach(f => add(quality, f.id, row.t.tz));
    });
    const unmatched = GroupAnalyzer.unmatchedIds().filter(item => item.sources.includes('סדין ציונים'));
    unmatched.forEach(item => add(quality, 'data.not_in_roster', item.tz));
    const flags = { 'sadin.fail': 'fail', 'sadin.borderline': 'borderline', 'sadin.missed_event': 'missed' };
    const badges = map => [...map].map(([id, ids]) => {
      const badge = UI.signalBadge(id, `${SignalEngine.CATALOG[id].label}: ${ids.size} חניכים`);
      if (flags[id]) return `<button type="button" class="sd-signal-button" data-act="sadinFlagFilter" data-filter="${flags[id]}" aria-pressed="${String(strip === flags[id])}">${badge}</button>`;
      if (id === 'data.not_in_roster') return `<button type="button" class="sd-signal-button" data-act="showUnknown" data-key="sadinData">${badge}</button>`;
      return badge;
    }).join(' ');
    const incompleteGroups = [...prereqs.values()].some(p => !p.hasGroups);
    return `<div class="w-full space-y-2 mt-2" aria-label="דגלי ציונים ואיכות נתונים">
      ${missing.length ? `<div class="flex flex-wrap gap-1">${missing.join(' ')}</div>` : ''}
      ${incompleteGroups ? '<p class="text-xs text-slate-500">החמצות דורשות אימות שיבוץ; אירועים שטרם אומתו מוצגים לבדיקה בלבד.</p>' : ''}
      <div class="grid md:grid-cols-2 gap-2">
        <section aria-label="דגלים פדגוגיים"><strong>דגלים פדגוגיים:</strong> ${badges(pedagogical) || '<span class="text-slate-500">לא אותרו בנתונים הזמינים</span>'}
          <div class="text-xs text-slate-500">הדגלים, הציונים והמסננים לפי הכללים הפעילים.</div></section>
        <section aria-label="איכות נתונים"><strong>איכות נתונים:</strong> ${badges(quality) || '<span class="text-slate-500">לא אותרו בנתונים הזמינים</span>'}
          <div class="text-xs text-slate-500">שיבוצים לפי חניכים מוצגים וכל מקצועותיהם; חניכים שאינם במצבת לפי כלל קובץ הסדין.</div></section>
      </div></div>`;
  }

  function buildWeaknessLensesModel(roster, rules) {
    return SignalEngine.computeCareSignals(roster, rules);
  }

  function weaknessStudents(data, st, rules) {
    const all = data.edgeStudents;
    const fails = all.filter(s => (s.failingSubjectsCount ?? s.fails) >= (rules.minFails > 0 ? rules.minFails : 1));
    const missed = all.filter(s => s.missedCount >= (rules.minMissed > 0 ? rules.minMissed : 1));
    return { all, fails, missed, shown: all };
  }

  function filteredSheetModel(app, roster, st) {
    let all = GroupAnalyzer.sadinSheet(roster, st);
    if (st.view === 'sheet' && (st.subject !== 'all' || st.teacher !== 'all')) {
      const included = new Set(all.map(r => r.t.tz));
      GroupAnalyzer.sadinSheet(roster.filter(t => !included.has(t.tz))).forEach(r => {
        all.push({ ...r, subjects: new Map(), failing: 0, missed: 0 });
      });
    }
    all = all.map(r => {
      let row = normalizeRow(r, false);
      if (st.groupId && st.subject !== 'all') row = narrowSubject(row, st.subject, { groupId: st.groupId });
      Object.entries(st.columnFilters || {}).forEach(([name, filter]) => { row = narrowSubject(row, name, filter); });
      return row;
    });
    const prereqs = prerequisitesByGrade(roster);
    const missed = r => [...r.subjects.values()].reduce((n, s) => n + confirmedMissed(s, prereqs.get(r.t.gradeKey).hasGroups, r.t.tz), 0);
    const risks = r => GroupAnalyzer.riskSubjects(r);
    const borderline = r => [...r.subjects.values()].some(s => SignalEngine.subjectState(s, r.t.gradeKey, prereqs.get(r.t.gradeKey).hasGroups).borderline);
    const clean = r => prereqs.get(r.t.gradeKey).hasSadin && [...r.subjects.values()].some(s => s.avg != null) &&
      !r.failing && !r.missed;
    const filters = [
      ['all', 'כל החניכים', all.length],
      ['fail', 'עם נכשל שוטף', all.filter(r => r.failing > 0).length],
      ['multiple', '2+ מקצועות בסיכון (שלילי/חסר)', all.filter(r => risks(r).length >= 2).length],
      ['missed', 'אירועים שהוחמצו', all.filter(r => missed(r) > 0).length],
      ['borderline', 'גבולי', all.filter(borderline).length],
      ['clean', 'ללא חריגות', all.filter(clean).length]
    ];
    const selectedFilter = filters.find(([key]) => key === st.strip);
    const membership = new Map(), groupsBySubject = new Map();
    const enrolled = (tz, name, filter = {}) => {
      if (!groupsBySubject.has(name)) groupsBySubject.set(name, subjectGroups(roster, name));
      const key = JSON.stringify([name, filter.groupId || '', filter.teacher || '']);
      if (!membership.has(key)) {
        const ids = new Set();
        groupsBySubject.get(name).filter(g => (!filter.groupId || g.groupId === filter.groupId) &&
          (!filter.teacher || g.teacher === filter.teacher)).forEach(g => g.students.forEach(id => ids.add(id)));
        membership.set(key, ids);
      }
      return membership.get(key).has(tz);
    };
    const rows = all.filter(r => {
      if (st.subject !== 'all' && (st.groupId || st.teacher !== 'all') &&
        !enrolled(r.t.tz, st.subject, { groupId: st.groupId, teacher: st.teacher === 'all' ? '' : st.teacher })) return false;
      if (!matchesAverage(r, st.averageFilter)) return false;
      if (!Object.entries(st.columnFilters || {}).every(([name, filter]) =>
        (!(filter.teacher || filter.groupId) || enrolled(r.t.tz, name, filter)) &&
        (!filter.status || filter.status === 'all' || matchesSubjectStatus(r, name, filter.status,
          filter.status === 'ungraded' && enrolled(r.t.tz, name))))) return false;
      return st.strip === 'all' || (st.strip === 'fail' && r.failing > 0) ||
        (st.strip === 'multiple' && risks(r).length >= 2) || (st.strip === 'missed' && missed(r) > 0) ||
        (st.strip === 'borderline' && borderline(r)) || (st.strip === 'clean' && clean(r));
    });
    return { rows, filters, selectedFilter };
  }

  window.SadinView = {
  ALL_CAP,
  filteredSheetModel,
  weaknessStudents,
  riskRuleCaption,
  overviewWeaknessModel(roster) {
    const rules = { gradeThreshold: 55, minFailingSubjects: 3 };
    return { ...buildWeaknessLensesModel(roster, rules), rules };
  },
  weaknessActiveRules() { return weaknessRiskRules(this); },
  weaknessLensesModel(roster, st) {
    const rules = SadinView.weaknessActiveRules.call(this, st);
    return buildWeaknessLensesModel(roster, rules);
  },
  getHotspotsSummary(roster, rules = weaknessRiskRules(this)) {
    const model = SignalEngine.computeCareSignals(roster, rules);
    const riskStudentTzs = model.edgeStudents.map(s => s.t.tz);
    const riskClassesCount = model.homerooms.filter(c => c.concernCount > 0).length;
    return {
      model,
      riskStudentsCount: riskStudentTzs.length,
      riskStudentTzs,
      riskClassesCount,
      totalClassesCount: model.homerooms.length,
      disconnectedCount: model.disconnectedStudents.length,
      homerooms: model.homerooms
    };
  },
  setCareGradeThreshold(value) { return saveCareGradeThreshold(this, value); },

  earlyWarningRows(roster, filters = {}) {
    return GroupAnalyzer.sadinSheet(roster, filters).map(r => normalizeRow(r, true)).filter(r => {
      const ex = Config.getException(r.t.tz);
      return !(ex.isException && ex.overrideStatus === 'twelve') &&
        GroupAnalyzer.riskSubjects(r).length > 0;
    });
  },

  sadinMode(el, preserveFilter = false) {
    if (el.dataset.mode === 'full') SadinView.weaknessRiskClose.call(this);
    if (el.dataset.mode === 'early' && el.dataset.backWeakness && this._weaknessBackState) {
      const prev = this._weaknessBackState;
      this._weaknessBackState = null;
      this.state.filters.grade = prev.grade;
      this.state.filters.cls = prev.cls;
      this.state.filters.track = prev.track;
      this.state.filters.q = prev.q;
      this.state.selectedSearchTz = prev.selectedSearchTz;
      Object.assign(this.state.sadin, {
        mode: 'early', strip: 'all', subject: 'all', teacher: 'all', groupId: '', columnFilters: {}, averageFilter: 'all',
        weakLens: prev.weakLens || 'classes',
        weakClassKey: prev.weakClassKey || '',
        weakSubjectKey: prev.weakSubjectKey || '',
        weakGroupKey: prev.weakGroupKey || null
      });
      this.syncFilters();
      this.onFilterChange();
      this.showTab('sadin');
      return;
    }
    if (el.dataset.mode === 'early') {
      this._weaknessBackState = null;
      this.state.sadin.subject = 'all';
      this.state.sadin.teacher = 'all';
      this.state.sadin.groupId = '';
    }
    this.state.sadin.mode = el.dataset.mode;
    if (el.dataset.mode === 'full') this.state.sadin.view = 'sheet';
    if (!preserveFilter) this.state.sadin.strip = 'all';
    this.dirty.add('sadin'); this.showTab('sadin');
  },

  weakPickClass(el) {
    const target = el.dataset.class || 'all';
    const nextCls = target === 'all' || this.state.filters.cls === target ? 'all' : target;
    this.state.filters.cls = nextCls;
    this.state.sadin.weakClassKey = nextCls === 'all' ? '' : nextCls;
    this.syncFilters();
    this.onFilterChange();
    const btn = [...document.querySelectorAll('#sadin-table [data-act="weakPickClass"]')].find(b => b.dataset.class === nextCls);
    if (btn) btn.focus();
  },

  weakPickStudent(el) {
    const tz = el.dataset.tz || null;
    const meadow = document.querySelector('#sadin-table .care-meadow');
    const selected = (this._careMeadowShown || []).find(student => student.t.tz === tz);
    const stone = careStoneFor(meadow, tz);
    if (!meadow || !selected || !stone) {
      this.state.sadin.weakStudentTz = tz;
      this.state.sadin.weakDisconnectedOpen = false;
      return SadinView.renderWeakness.call(this, this.filtered(), this.state.sadin);
    }
    this.state.sadin.weakStudentTz = tz;
    this.state.sadin.weakDisconnectedOpen = false;
    const stoneLayer = meadow.querySelector('.care-stones-layer');
    if (stoneLayer) stoneLayer.classList.add('has-selection');
    meadow.querySelectorAll('.care-stone[data-tz]').forEach(button => {
      const isSelected = button.dataset.tz === tz;
      button.classList.toggle('is-selected', isSelected);
      button.setAttribute('aria-pressed', String(isSelected));
    });
    const zoneIdx = zoneIndexForCount(selected.failingSubjectsCount ?? selected.fails ?? 0, this._careMeadowZones || []);
    meadow.querySelectorAll('.care-depth-lane[data-zone]').forEach(lane =>
      lane.classList.toggle('is-active', Number(lane.dataset.zone) === zoneIdx));
    const popover = meadow.querySelector('.care-disconnected-popover');
    if (popover) popover.remove();
    const existing = meadow.querySelector('.care-detail-card');
    if (existing) {
      existing.innerHTML = careDetailContents(selected, careGradeThreshold(this));
      existing.classList.remove('is-closing');
      animateCareCard(existing, stone, false, true);
    } else {
      meadow.insertAdjacentHTML('beforeend', `<aside class="care-detail-card weak-spotlight-card" role="dialog" aria-label="פירוט חניך" tabindex="-1">${careDetailContents(selected, careGradeThreshold(this))}</aside>`);
      animateCareCard(meadow.querySelector('.care-detail-card'), stone);
    }
    const lane = meadow.querySelector(`.care-depth-lane[data-zone="${zoneIdx}"]`);
    if (lane) lane.classList.add('is-active');
    stone.focus();
  },

  weakCloseDetail() {
    if (!closeCareDetail(this, true)) {
      this.state.sadin.weakStudentTz = null;
      SadinView.renderWeakness.call(this, this.filtered(), this.state.sadin);
    }
  },

  weakToggleShowAll() {
    this.state.sadin.weakShowAll = !this.state.sadin.weakShowAll;
    SadinView.renderWeakness.call(this, this.filtered(), this.state.sadin);
  },

  weakSetGradeThreshold(el) {
    if (!saveCareGradeThreshold(this, el.dataset.threshold)) return;
    this.state.sadin.weakRiskDraft = null;
    SadinView.renderWeakness.call(this, this.filtered(), this.state.sadin);
  },

  weakToggleDisconnected() {
    this.state.sadin.weakDisconnectedOpen = !this.state.sadin.weakDisconnectedOpen;
    if (this.state.sadin.weakDisconnectedOpen) this.state.sadin.weakStudentTz = null;
    SadinView.renderWeakness.call(this, this.filtered(), this.state.sadin);
  },

  weakCloseOverlays() {
    if (!this.state.sadin.weakStudentTz && !this.state.sadin.weakDisconnectedOpen) return false;
    if (this.state.sadin.weakStudentTz) closeCareDetail(this, false);
    this.state.sadin.weakDisconnectedOpen = false;
    const headerStatus = document.querySelector('#sadin-mode .care-header-status');
    const disconnected = headerStatus && headerStatus.querySelector('.care-disconnected-popover');
    if (disconnected) disconnected.remove();
    const disconnectedButton = headerStatus && headerStatus.querySelector('[data-act="weakToggleDisconnected"]');
    if (disconnectedButton) {
      disconnectedButton.classList.remove('is-open');
      disconnectedButton.setAttribute('aria-expanded', 'false');
    }
    return true;
  },

  weakStudentFilter(el) {
    this.state.sadin.weakStudentFilter = el.dataset.filter || 'all';
    SadinView.renderWeakness.call(this, this.filtered(), this.state.sadin);
  },

  weaknessRiskToggle() {
    const st = this.state.sadin;
    if (st.weakRiskDraft && $('weak-risk-popover')) return SadinView.weaknessRiskClose.call(this, true);
    const control = document.querySelector('#sadin-mode .weak-risk-control, #sadin-table .weak-risk-control');
    if (!control) return;
    st.weakRiskDraft = { ...(st.weakRiskDraft || weaknessRiskRules(this)) };
    if (!$('weak-risk-popover')) control.insertAdjacentHTML('beforeend', riskPopover());
    const trigger = control.querySelector('[data-act="weaknessRiskToggle"]');
    if (trigger) trigger.setAttribute('aria-expanded', 'true');
    updateRiskPopover(this);
    const pop = $('weak-risk-popover');
    if (pop) pop.focus();
  },

  weaknessRiskClose(restoreFocus = false) {
    const hadDraft = !!this.state.sadin.weakRiskDraft;
    this.state.sadin.weakRiskDraft = null;
    const pop = $('weak-risk-popover');
    if (pop) pop.remove();
    const button = document.querySelector('#sadin-mode [data-act="weaknessRiskToggle"], #sadin-table [data-act="weaknessRiskToggle"]');
    if (button) {
      button.setAttribute('aria-expanded', 'false');
      if (restoreFocus) button.focus();
    }
    if (hadDraft && this.state.sadin.mode !== 'full' && Store.loaded.grades) {
      SadinView.renderWeakness.call(this, this.filtered(), this.state.sadin);
    }
  },

  weaknessRiskAdjust(el) {
    const st = this.state.sadin, key = el.dataset.key, step = Number(el.dataset.step);
    if (!['minFails', 'minMissed'].includes(key) || ![-1, 1].includes(step)) return;
    const inPopover = !!(el.closest && el.closest('#weak-risk-popover'));
    if (inPopover) {
      const draft = st.weakRiskDraft || (st.weakRiskDraft = { ...weaknessRiskRules(this) });
      const next = { ...draft, [key]: draft[key] + step };
      if (!validRiskRules(next)) return;
      draft[key] = next[key];
      updateRiskPopover(this);
      return;
    }
    const current = weaknessRiskRules(this);
    const next = { ...current, [key]: current[key] + step };
    if (!validRiskRules(next)) return;
    st.weakRiskDraft = null;
    saveWeaknessRiskRules(this, next);
    if (st.mode !== 'full' && Store.loaded.grades) {
      SadinView.renderWeakness.call(this, this.filtered(), st);
    }
  },

  weaknessRiskReset() {
    const st = this.state.sadin;
    if ($('weak-risk-popover')) {
      st.weakRiskDraft = { ...DEFAULT_RISK_RULES };
      updateRiskPopover(this);
      return;
    }
    st.weakRiskDraft = null;
    saveWeaknessRiskRules(this, { ...DEFAULT_RISK_RULES });
    if (st.mode !== 'full' && Store.loaded.grades) {
      SadinView.renderWeakness.call(this, this.filtered(), st);
    }
  },

  weaknessRiskApply() {
    const draft = this.state.sadin.weakRiskDraft;
    if (!validRiskRules(draft)) {
      this.toast('הגדרת הסיכון שנבחרה אינה תקינה.', 'warn');
      return;
    }
    saveWeaknessRiskRules(this, draft);
    SadinView.weaknessRiskClose.call(this);
    this.dirty.add('sadin'); this.renderTab('sadin');
    const button = document.querySelector('#sadin-mode [data-act="weaknessRiskToggle"]');
    if (button) button.focus();
  },

  weaknessRiskChange(el) {
    const key = el.dataset.key, value = Number(el.value), current = weaknessRiskRules(this);
    if (!['minFails', 'minMissed'].includes(key) || !validRiskRules({ ...current, [key]: value })) {
      this.toast('הגדרת הסיכון שנבחרה אינה תקינה.', 'warn');
      this.dirty.add('sadin'); this.renderTab('sadin');
      return;
    }
    saveWeaknessRiskRules(this, { ...current, [key]: value });
    this.dirty.add('sadin'); this.renderTab('sadin');
    const next = document.querySelector(`[data-chg="weaknessRiskRules"][data-key="${key}"]`);
    if (next) next.focus();
  },

  selectWeakness(el) {
    const scroll = document.querySelector('#sadin-table .weak-scroll');
    const left = scroll ? scroll.scrollLeft : 0;
    this.state.sadin.cell = { cls: el.dataset.class, subject: el.dataset.subject };
    this.dirty.add('sadin'); this.renderTab('sadin');
    const next = document.querySelector('#sadin-table .weak-scroll');
    if (next) next.scrollLeft = left;
    const button = [...document.querySelectorAll('#sadin-table .weak-heat')].find(b =>
      b.dataset.class === el.dataset.class && b.dataset.subject === el.dataset.subject);
    if (button) button.focus();
  },

  openWeaknessEligibility(el) {
    this.rememberScreenFilters();
    this.resetOverviewDrillFilters();
    this.state.filters.cls = el.dataset.class;
    this.state.bagrutScopeSet = true;
    Object.assign(this.state.bagrut, { chip: 'all', drill: 'all', onlyPending: false, readinessClass: '', readinessFilter: 'all', targets: false });
    this.onFilterChange();
    this.showTab('bagrut');
  },

  openWeaknessSheet(el) {
    this._weaknessBackState = {
      grade: this.state.filters.grade, cls: this.state.filters.cls, track: this.state.filters.track,
      q: this.state.filters.q, selectedSearchTz: this.state.selectedSearchTz,
      subject: 'all', teacher: 'all',
      weakLens: this.state.sadin.weakLens || 'classes',
      weakClassKey: this.state.sadin.weakClassKey || '',
      weakSubjectKey: this.state.sadin.weakSubjectKey || '',
      weakGroupKey: this.state.sadin.weakGroupKey || null
    };
    let teachers = [];
    try { teachers = el.dataset.teachers ? JSON.parse(el.dataset.teachers) : []; } catch (e) { teachers = []; }
    const explicitTeacher = el.dataset.teacher;
    const teacher = explicitTeacher !== undefined
      ? (explicitTeacher || 'all')
      : (this.state.sadin.teacher && this.state.sadin.teacher !== 'all' ? this.state.sadin.teacher : teachers.length === 1 ? teachers[0] : 'all');
    const targetCls = el.dataset.homeroom || el.dataset.class || 'all';
    const targetSubject = el.dataset.subject || 'all';
    this.rememberScreenFilters();
    this.resetOverviewDrillFilters();
    if (el.dataset.grade) this.state.filters.grade = Util.normGrade(el.dataset.grade) || el.dataset.grade;
    else if (targetCls !== 'all') this.state.filters.grade = Util.parseClass('', targetCls).gradeKey || this.state.filters.grade;
    this.state.filters.cls = targetCls;
    Object.assign(this.state.sadin, { mode: 'full', view: 'sheet', strip: 'all', subject: targetSubject, teacher,
      groupId: el.dataset.groupId || '', columnFilters: {}, averageFilter: 'all' });
    this.syncFilters();
    this.onFilterChange();
    this.showTab('sadin');
  },

  openWeaknessAlerts(el) {
    const subject = el.dataset.subject;
    if (!subject) return;
    let teachers = [];
    try { teachers = el.dataset.teachers ? JSON.parse(el.dataset.teachers) : []; } catch (e) { teachers = []; }
    this.alertOut = [];
    SadinView.openSadinAlerts.call(this, {
      cls: el.dataset.class || 'all',
      subject,
      teachers,
      groupId: el.dataset.groupId || '',
      groupLabel: el.dataset.groupLabel || ''
    });
  },

  sadinSubjectChange(value) {
    const st = this.state.sadin;
    st.subject = value;
    st.groupId = '';
    if (st.subject !== 'all' && st.teacher !== 'all' && !teachersForSubject(this.filtered(false), st.subject).includes(st.teacher)) st.teacher = 'all';
    this.alertOut = [];
    this.dirty.add('sadin'); this.renderTab('sadin');
  },

  sadinTeacherChange(value) {
    const st = this.state.sadin;
    st.teacher = value;
    st.groupId = '';
    if (st.teacher !== 'all' && st.subject !== 'all' && !teachersForSubject(this.filtered(false), st.subject).includes(st.teacher)) st.subject = 'all';
    this.alertOut = [];
    this.dirty.add('sadin'); this.renderTab('sadin');
  },

  closeColumnFilter() {
    const pop = this._sadinColumnPopover;
    if (!pop) return;
    document.removeEventListener('pointerdown', pop.outside, true);
    document.removeEventListener('click', pop.outside, true);
    document.removeEventListener('keydown', pop.keydown, true);
    document.removeEventListener('scroll', pop.scroll, true);
    window.removeEventListener('resize', pop.scroll);
    pop.node.remove();
    if (pop.anchor.isConnected) pop.anchor.setAttribute('aria-expanded', 'false');
    this._sadinColumnPopover = null;
  },

  openColumnFilter(el, event) {
    if (event) event.stopPropagation();
    if (this._sadinColumnPopover && this._sadinColumnPopover.anchor === el) return SadinView.closeColumnFilter.call(this);
    SadinView.closeColumnFilter.call(this);
    const st = this.state.sadin, kind = el.dataset.filterKind, subject = el.dataset.subject || '';
    const roster = this.filtered(false), column = (st.columnFilters || {})[subject] || {};
    const button = (label, action, value, active, extra = '') =>
      `<button type="button" class="sd-column-option${active ? ' is-selected' : ''}" data-choice="${E(action)}" data-value="${E(value)}" ${extra} aria-pressed="${String(!!active)}">${E(label)}</button>`;
    let html = '';
    if (kind === 'subject') {
      const selectedTeacher = column.teacher || (st.subject === subject && st.teacher !== 'all' ? st.teacher : '');
      const selectedGroup = column.groupId || (st.subject === subject ? st.groupId || '' : '');
      html = `<strong>מורה / קבוצה</strong>${button('כל המורים במקצוע', 'group', '', !selectedTeacher && !selectedGroup)}
        ${subjectGroups(roster, subject).map(g => button(`${g.teacher || 'ללא מורה'}${g.groupId ? ` [${g.groupId}]` : ''} · ${g.students.size} חניכים`,
          'group', g.groupId, selectedGroup === g.groupId && selectedTeacher === g.teacher,
          `data-teacher="${E(g.teacher)}"`)).join('')}
        <strong>מצב במקצוע</strong>${button('הכול', 'status', 'all', !column.status || column.status === 'all')}
        ${Object.entries(subjectStatusLabels).map(([key, label]) => button(label, 'status', key, column.status === key)).join('')}
        ${(selectedTeacher || selectedGroup || (column.status && column.status !== 'all') || st.subject === subject)
          ? button('נקה סינון עמודה', 'clear', '', false) : ''}`;
    } else if (kind === 'negatives') {
      html = button('הכול', 'strip', 'all', st.strip === 'all') + [
        ['fail', 'עם נכשלים'], ['missed', 'עם החמצות'], ['borderline', 'גבולי'], ['clean', 'ללא חריגות (תקין)']
      ].map(([key, label]) => button(label, 'strip', key, st.strip === key)).join('');
    } else if (kind === 'avg') {
      html = button('הכול', 'average', 'all', !st.averageFilter || st.averageFilter === 'all') +
        Object.entries(averageLabels).map(([key, label]) => button(label, 'average', key, st.averageFilter === key)).join('');
    } else {
      const select = $(kind === 'flatSubject' ? 'sadinSubjectSelect' : 'sadinTeacherSelect');
      const selected = kind === 'flatSubject' ? st.subject : st.teacher;
      html = [...select.options].map(option => button(option.textContent, kind, option.value, selected === option.value)).join('');
    }
    const node = document.createElement('div');
    node.className = 'sd-column-popover';
    node.setAttribute('role', 'dialog');
    node.setAttribute('aria-label', el.getAttribute('aria-label'));
    node.dir = 'rtl';
    node.innerHTML = html;
    document.body.appendChild(node);
    const rect = el.getBoundingClientRect(), width = node.offsetWidth, height = node.offsetHeight;
    node.style.left = `${Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))}px`;
    node.style.top = `${Math.max(8, rect.bottom + height + 6 <= window.innerHeight - 8 ? rect.bottom + 6 : Math.min(rect.top - height - 6, window.innerHeight - height - 8))}px`;
    el.setAttribute('aria-expanded', 'true');
    const close = () => SadinView.closeColumnFilter.call(this);
    const outside = e => { if (!node.contains(e.target) && !el.contains(e.target)) close(); };
    const keydown = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); if (el.isConnected) el.focus(); } };
    const scroll = e => { if (!e || !node.contains(e.target)) close(); };
    this._sadinColumnPopover = { node, anchor: el, outside, keydown, scroll };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('click', outside, true);
    document.addEventListener('keydown', keydown, true);
    document.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', scroll);
    node.addEventListener('click', e => {
      const choice = e.target.closest('[data-choice]');
      if (!choice) return;
      e.stopPropagation();
      const action = choice.dataset.choice, value = choice.dataset.value;
      close();
      if (action === 'flatSubject') return SadinView.sadinSubjectChange.call(this, value);
      if (action === 'flatTeacher') return SadinView.sadinTeacherChange.call(this, value);
      if (action === 'strip') st.strip = value;
      if (action === 'average') st.averageFilter = value;
      if (action === 'group' || action === 'status' || action === 'clear') {
        if (!st.columnFilters) st.columnFilters = {};
        const current = st.columnFilters[subject] || {};
        if (action === 'group') {
          current.teacher = choice.dataset.teacher || '';
          current.groupId = value;
          if (st.subject === subject) { st.teacher = 'all'; st.groupId = ''; }
        } else if (action === 'status') current.status = value;
        else {
          delete st.columnFilters[subject];
          if (st.subject === subject) { st.subject = 'all'; st.teacher = 'all'; st.groupId = ''; }
        }
        if (action !== 'clear') st.columnFilters[subject] = current;
      }
      this.alertOut = [];
      preserveSheetScroll(() => { this.dirty.add('sadin'); this.renderTab('sadin'); });
    });
    const first = node.querySelector('button');
    if (first) first.focus();
  },

  flagFilter(el) {
    this.state.sadin.strip = this.state.sadin.strip === el.dataset.filter ? 'all' : el.dataset.filter;
    preserveSheetScroll(() => { this.dirty.add('sadin'); this.renderTab('sadin'); });
  },

  clearSheetFilters() {
    SadinView.closeColumnFilter.call(this);
    this.resetFilters(false);
  },

  removeSheetFilter(el) {
    const st = this.state.sadin, key = el.dataset.filter, subject = el.dataset.subject;
    if (key === 'grade') { this.state.filters.grade = 'all'; this.state.filters.cls = 'all'; }
    else if (key === 'class') this.state.filters.cls = 'all';
    else if (key === 'search') { this.state.filters.q = ''; this.state.selectedSearchTz = null; }
    else if (key === 'legacy') { st.subject = 'all'; st.teacher = 'all'; st.groupId = ''; }
    else if (key === 'strip') st.strip = 'all';
    else if (key === 'average') st.averageFilter = 'all';
    else if (key === 'track') this.state.filters.track = 'all';
    else if (key === 'columnGroup' || key === 'columnStatus') {
      const filter = st.columnFilters[subject];
      if (filter) {
        if (key === 'columnGroup') { delete filter.teacher; delete filter.groupId; }
        else delete filter.status;
        if (!filter.teacher && !filter.groupId && (!filter.status || filter.status === 'all')) delete st.columnFilters[subject];
      }
    }
    preserveSheetScroll(() => this.onFilterChange());
  },

  renderSheetFilters() {
    const st = this.state.sadin, f = this.state.filters, anchor = $('sadin-summary');
    if (!anchor) return;
    let host = $('sadinActiveFilters');
    if (!host) { host = document.createElement('div'); host.id = 'sadinActiveFilters'; anchor.insertAdjacentElement('beforebegin', host); }
    const chips = [];
    const add = (key, label, subject = '') => chips.push(`<button type="button" class="sd-active-chip" data-act="sadinRemoveFilter" data-filter="${key}" data-subject="${E(subject)}" aria-label="${E(`הסר סינון ${label}`)}">${E(label)} <span aria-hidden="true">×</span></button>`);
    if (f.grade !== 'all') add('grade', `שכבה: ${Util.gl(f.grade)}`);
    if (f.cls !== 'all') add('class', `כיתת אם: ${Config.classLabel(f.cls)}`);
    if (f.track !== 'all') add('track', `מסלול: ${f.track}`);
    if (f.q || this.state.selectedSearchTz) add('search', `חניך: ${this.state.selectedSearchTz ? (Store.trainees.get(this.state.selectedSearchTz) || {}).name || this.state.selectedSearchTz : f.q}`);
    if (st.subject !== 'all' || st.teacher !== 'all' || st.groupId)
      add('legacy', `${st.subject !== 'all' ? st.subject : 'מקצוע'}: ${st.teacher !== 'all' ? st.teacher : 'כל המורים'}${st.groupId ? ` [${st.groupId}]` : ''}`);
    if (st.strip && st.strip !== 'all') add('strip', `נכשלים / חסרים: ${stripLabels[st.strip] || st.strip}`);
    if (st.averageFilter && st.averageFilter !== 'all') add('average', `ממוצע כללי: ${averageLabels[st.averageFilter]}`);
    Object.entries(st.columnFilters || {}).forEach(([subject, filter]) => {
      if (filter.teacher || filter.groupId) add('columnGroup', `${subject}: ${filter.teacher || 'ללא מורה'}${filter.groupId ? ` [${filter.groupId}]` : ''}`, subject);
      if (filter.status && filter.status !== 'all') add('columnStatus', `${subject}: ${subjectStatusLabels[filter.status]}`, subject);
    });
    host.className = 'sd-active-filters';
    host.hidden = st.mode !== 'full' || !chips.length;
    host.innerHTML = chips.join('') + (chips.length ? '<button type="button" class="sd-clear-filters" data-act="sadinClearAll">נקה הכול</button>' : '');
    const clear = $('fClear');
    if (clear && st.mode === 'full') clear.classList.toggle('hidden', !chips.length);
  },

  sadinSort(el) {
    const cur = this.state.sadinSort, key = el.dataset.key;
    const sameKey = (cur.key === 'class_name' ? 'homeroom' : cur.key) === key;
    this.state.sadinSort = { key, dir: sameKey && cur.dir === 'asc' ? 'desc' : 'asc' };
    this.dirty.add('sadin');
    const box = document.querySelector('#sadin-table .sticky-scroll') || ($('sadin-table').classList.contains('sticky-scroll') ? $('sadin-table') : null), top = box ? box.scrollTop : 0, left = box ? box.scrollLeft : 0;
    this.renderTab('sadin');
    const next = document.querySelector('#sadin-table .sticky-scroll') || ($('sadin-table').classList.contains('sticky-scroll') ? $('sadin-table') : null);
    if (next) { next.scrollTop = top; next.scrollLeft = left; }
    const btn = [...document.querySelectorAll('#sadin-table [data-act="sadinSort"]')].find(b => b.dataset.key === key);
    if (btn) btn.focus();
  },

  sadinSummary(sheet) {
    const graded = sheet.filter(r => r.overall != null);
    return {
      avg: graded.length ? graded.reduce((sum, r) => sum + r.overall, 0) / graded.length : null,
      gradedCount: graded.length,
      cleanCount: graded.filter(r => !GroupAnalyzer.riskSubjects(r).length).length,
      totalCount: sheet.length
    };
  },

  submittedQuestionnaireChange(el) {
    const st = this.state.sadin;
    if (el.dataset.field === 'threshold') {
      const value = Number(el.value);
      if (el.value === '' || !Number.isFinite(value) || value < 0 || value > 100) {
        el.value = st.questionnaireThreshold == null ? 60 : st.questionnaireThreshold;
        this.toast('יש לבחור רף ציון בין 0 ל־100', 'warn');
        return;
      }
      st.questionnaireThreshold = value;
    } else st.questionnaireCode = el.value;
    SadinView.renderSubmittedQuestionnaires.call(this, this.filtered(), st);
    const control = document.querySelector(`#weak-questionnaires [data-field="${el.dataset.field}"]`);
    if (control) control.focus();
  },

  renderSubmittedQuestionnaires(roster, st) {
    const box = $('weak-questionnaires');
    if (!box) return;
    const population = st.subject !== 'all' || st.teacher !== 'all'
      ? GroupAnalyzer.sadinSheet(roster, st).map(row => row.t) : roster;
    const options = new Map(), scores = new Map();
    population.forEach(t => {
      const attempts = Store.attemptsOf(t.tz), byCode = new Map();
      [...new Set(attempts.map(a => String(a.code)))].forEach(code => {
        const best = Store.bagrutBest(t.tz, [code]);
        if (!best || best.kind !== 'num' || !Number.isFinite(best.num)) return;
        byCode.set(code, best.num);
        if (!options.has(code)) {
          const catalog = Config.rulesForGrade(t.gradeKey).questionnaires || {};
          const attempt = attempts.find(a => String(a.code) === code && a.subject);
          options.set(code, (catalog[code] || {}).name || (attempt && attempt.subject) || 'שאלון ללא שם');
        }
      });
      scores.set(t.tz, byCode);
    });
    const codes = [...options.keys()].sort((a, b) => natural(options.get(a), options.get(b)) || natural(a, b));
    if (!codes.includes(st.questionnaireCode)) st.questionnaireCode = codes[0] || '';
    const threshold = st.questionnaireThreshold == null ? 60 : st.questionnaireThreshold;
    const results = population.filter(t => scores.get(t.tz).has(st.questionnaireCode) && scores.get(t.tz).get(st.questionnaireCode) < threshold)
      .sort((a, b) => natural(a.name, b.name));
    const list = results.map(t => {
      const grades = scores.get(t.tz), low = [...grades.values()].filter(n => n < threshold).length;
      return `<li><button type="button" class="weak-name" data-act="openProfile" data-tz="${E(t.tz)}">${E(t.name)}</button>
        <span>ציון ${E(grades.get(st.questionnaireCode))} · ${low} מתוך ${grades.size} שאלונים מתחת לרף ${threshold}</span></li>`;
    }).join('');
    box.innerHTML = `<h2>שאלונים שכבר הוגשו</h2><p class="weak-muted">הציון הקובע לפי הנתונים שנקלטו, גם אם דווח ציון חלקי בלבד. ציון מתחת לרף אינו בהכרח חסם לזכאות.</p>
      <div class="weak-questionnaire-controls"><label>שאלון
        <select class="inp" data-chg="submittedQuestionnaire" data-field="code" ${codes.length ? '' : 'disabled'}>
          ${codes.length ? codes.map(code => `<option value="${E(code)}" ${code === st.questionnaireCode ? 'selected' : ''}>${E(options.get(code))} · ${E(code)}</option>`).join('') : '<option>אין שאלונים עם ציון מספרי</option>'}
        </select></label>
        <label>ציונים מתחת ל־ <input class="inp" type="number" min="0" max="100" step="any" value="${threshold}" data-chg="submittedQuestionnaire" data-field="threshold"></label></div>
      <ul class="weak-students">${list}</ul>${codes.length ? (results.length ? '' : '<p class="weak-muted">אין חניכים עם ציון מתחת לרף.</p>') : '<p class="weak-muted">אין שאלונים עם ציון מספרי באוכלוסייה שנבחרה.</p>'}`;
  },

  renderSadinPanel() {
    SadinView.closeColumnFilter.call(this);
    this.renderFreshnessBar('sadin');
    const st = this.state.sadin;
    const early = st.mode !== 'full';
    const weaknessScope = document.querySelector('[data-scope-controls="weakness"]');
    if (weaknessScope) weaknessScope.classList.toggle('hidden', !early);
    const panel = $('panel-sadin');
    if (panel && !$('weakness-styles')) {
      const link = document.createElement('link');
      link.id = 'weakness-styles'; link.rel = 'stylesheet'; link.href = 'css/style.css';
      document.head.appendChild(link);
    }
    document.body.classList.toggle('sadin-weak-active', early);
    const stickyHost = $('weakStickyHeader');
    if (stickyHost) stickyHost.classList.toggle('is-sticky-weak', early);
    let modeBox = $('sadin-mode');
    if (!modeBox) {
      modeBox = document.createElement('div');
      modeBox.id = 'sadin-mode';
      modeBox.className = 'flex flex-wrap gap-2 mb-2';
    }
    const anchor = $('sadin-summary') || $('sadin-table');
    if (stickyHost && early) {
      if (modeBox.parentElement !== stickyHost) stickyHost.appendChild(modeBox);
    } else if (panel && $('localControls') && $('localControls').parentElement === panel) {
      panel.insertBefore(modeBox, $('localControls'));
    } else if (modeBox.parentElement !== anchor.parentElement) {
      anchor.insertAdjacentElement('beforebegin', modeBox);
    }
    const subjectSelect = $('sadinSubjectSelect'), teacherSelect = $('sadinTeacherSelect');
    const alertButton = document.querySelector('#sadinActions [data-act="sadinAlerts"]');
    if (!this._sadinControlHome && panel && subjectSelect && teacherSelect && alertButton) {
      this._sadinControlHome = { parent: subjectSelect.parentElement, actions: alertButton.parentElement, alertButton };
    }
    const home = this._sadinControlHome;
    if (home) {
      home.parent.insertBefore(subjectSelect, $('sadinFilterSelect'));
      home.parent.insertBefore(teacherSelect, $('sadinFilterSelect'));
      home.actions.insertBefore(home.alertButton, $('unknown-sadinData'));
    }
    modeBox.className = early ? 'weak-toolbar' : 'flex flex-wrap gap-2 mb-2';
    modeBox.innerHTML = early
      ? `<div class="weak-toolbar-head">
          <div class="weak-title"><h1>סימני דאגה</h1></div>
        </div>`
      : `<button type="button" class="nav-back" data-act="sadinMode" data-mode="early" data-back-weakness="1">→ חזרה לסימני דאגה</button>`;
    if (home) home.alertButton.textContent = '🔔 התראות';
    let summaryBox = $('sadin-summary');
    if (!summaryBox) {
      summaryBox = document.createElement('div');
      summaryBox.id = 'sadin-summary';
      summaryBox.className = 'card px-4 py-2.5 mb-3 flex flex-wrap gap-x-6 gap-y-1 text-sm';
      summaryBox.setAttribute('role', 'status');
      summaryBox.addEventListener('click', ev => {
        const subj = ev.target.closest('[data-sadin-focus-subject]'), cls = ev.target.closest('[data-sadin-focus-class]');
        if (subj) {
          const same = this.state.sadin.subject === subj.dataset.sadinFocusSubject;
          SadinView.sadinSubjectChange.call(this, same ? 'all' : subj.dataset.sadinFocusSubject);
        } else if (cls) {
          const sel = $('fHomeroom');
          if (!sel || ![...sel.options].some(o => o.value === cls.dataset.sadinFocusClass)) return;
          sel.value = cls.dataset.sadinFocusClass;
          sel.dispatchEvent(new Event('change'));
        }
      });
      $('sadin-table').insertAdjacentElement('beforebegin', summaryBox);
    }
    summaryBox.innerHTML = '';
    summaryBox.classList.add('hidden');
    SadinView.renderSheetFilters.call(this);
    let questionnaires = $('weak-questionnaires');
    if (!questionnaires) {
      questionnaires = document.createElement('section');
      questionnaires.id = 'weak-questionnaires';
      questionnaires.className = 'card weak-card';
      $('sadin-table').insertAdjacentElement('afterend', questionnaires);
    }
    questionnaires.hidden = !early;
    $('sadin-table').className = early ? 'weakness-screen' : st.view === 'sheet' ? 'card overflow-hidden min-w-0' : 'tbl-wrap sticky-scroll';
    document.querySelectorAll('[data-sview]').forEach(b => {
      b.classList.toggle('hidden', early);
      b.setAttribute('aria-pressed', String(!early && b.dataset.sview === st.view));
    });
    const entries = Store.traineeList().flatMap(t => Store.activeCurrentOf(t.tz));
    const rawUnknown = Store.raw.grades.filter(r => !Store.trainees.has(r.tz));
    const subjects = [...new Set(entries.map(e => e.subject).concat(rawUnknown.map(r => r.subject)).filter(Boolean).map(s => GroupAnalyzer.sadinSubject(s)))].sort(natural);
    if (st.subject !== 'all' && !subjects.includes(st.subject)) st.subject = 'all';
    const teachers = st.subject === 'all'
      ? [...new Set(entries.map(e => (Store.groups.get(e.groupId) || {}).teacher || e.teacher).concat(rawUnknown.map(r => r.teacher)).filter(Boolean))].sort(natural)
      : teachersForSubject(this.filtered(false), st.subject);
    if (st.teacher !== 'all' && !teachers.includes(st.teacher)) st.teacher = 'all';
    const option = (v, label, selected) => `<option value="${E(v)}" ${v === selected ? 'selected' : ''}>${E(label)}</option>`;
    setHtml('sadinSubjectSelect', option('all', 'כל המקצועות', st.subject) + subjects.map(s => option(s, s, st.subject)).join(''));
    setHtml('sadinTeacherSelect', option('all', 'כל המורים', st.teacher) + teachers.map(t => option(t, t, st.teacher)).join(''));
    if (early) SadinView.renderSubmittedQuestionnaires.call(this, this.filtered(), st);
    if (early && st.weakRiskDraft) updateRiskPopover(this);
    if (!Store.hasData()) {
      setHtml('sadinFilterSelect', option('all', 'כל החניכים (0)', 'all'));
      return this.noRoster([], 'sadin-table');
    }
    if (!Store.loaded.grades) {
      st.strip = 'all';
      setHtml('sadinFilterSelect', option('all', 'כל החניכים (0)', 'all'));
      setHtml('sadin-table', `<div class="p-8 text-center text-slate-500">${UI.signalBadge('sadin.unknown')}<p>לא נטען קובץ ציונים שוטפים. אפשר לטעון אותו בכפתור טעינת הנתונים.</p></div>`);
      return;
    }
    const roster = this.filtered();
    if (early) {
      st.strip = 'all';
      return SadinView.renderWeakness.call(this, roster, st);
    }
    const { rows, filters, selectedFilter } = filteredSheetModel(this, roster, st);
    setHtml('sadinFilterSelect', filters.map(([key, label, count]) => option(key, `${label} (${count})`, st.strip)).join(''));
    const summary = this.sadinSummary(rows);
    $('sadinFilterSelect').title = `${selectedFilter ? `${selectedFilter[1]} (${selectedFilter[2]}) · ` : ''}ממוצע כללי בסינון: ${Util.fmt(summary.avg, 1)}`;
    summaryBox.classList.remove('hidden');
    summaryBox.innerHTML = `<span><strong>ממוצע כללי בסינון:</strong> ${Util.fmt(summary.avg, 1)}</span>
      <span><strong>100% ציונים עוברים:</strong> ${summary.cleanCount} מתוך ${summary.gradedCount} עם ציונים</span>
      <span>מוצגים ${summary.totalCount} מתוך ${roster.length} חניכים בחיתוך</span>
      ${early ? '<p class="w-full text-xs text-slate-500">מקצועות בגרות ויחידות פנימיות לפי כללי השכבה; מסלול 12 שנות לימוד בהכרעה ידנית אינו נכלל. ממצאים לא מאומתים מוצגים לבדיקה.</p>' : ''}
      ${signalSummary(roster, rows, this.state.sim, st.strip)}`;
    SadinView.renderSheetFilters.call(this);
    if (early) return SadinView.renderEarlyWarning.call(this, rows);
    if (st.view === 'flat') this.renderSadinFlat(rows);
    else this.renderSadinSheet(rows, st.subject !== 'all' || st.teacher !== 'all');
  },

  renderWeakness(roster, st) {
    st.weakRiskDraft = null;
    const activeRules = weaknessRiskRules(this);
    const data = SignalEngine.computeCareSignals(roster, activeRules);
    return SadinView.renderWeaknessStudentsLens.call(this, data, st, activeRules);
  },

  /** מסך סימני דאגה — מרחב בוטני של אבני מדרך על מפת עומק ורוחב ("אחו אביבי") */
  renderWeaknessStudentsLens(data, st, activeRules) {
    const gradeThreshold = activeRules.gradeThreshold;
    const allEdge = data.edgeStudents || [];
    const activeCls = this.state.filters.cls || 'all';
    const isAllClasses = activeCls === 'all';
    const canCap = isAllClasses && allEdge.length > ALL_CAP;
    if (!canCap) st.weakShowAll = false;
    const shown = canCap && !st.weakShowAll ? allEdge.slice(0, ALL_CAP) : allEdge;

    /* כרטיס הפירוט סגור כברירת מחדל ונפתח רק בלחיצה על אבן */
    const selected = st.weakStudentTz ? (shown.find(s => s.t.tz === st.weakStudentTz) || null) : null;
    if (st.weakStudentTz && !selected) st.weakStudentTz = null;

    const zones = buildBreadthZones();
    this._careMeadowShown = shown;
    this._careMeadowZones = zones;

    const stonesHtml = shown.map(s => {
      const isSel = selected && s.t.tz === selected.t.tz;
      const h = hashTz(s.t.tz);
      const shapePath = STONE_SHAPES[h % STONE_SHAPES.length];
      const tierIdx = stoneTierIndex(s);
      const tier = STONE_TIERS[tierIdx];
      const count = s.failingSubjectsCount ?? s.fails ?? 0;
      const scale = stoneScale(count);
      const tilt = ((h >>> 4) % 17) - 8;
      const flip = ((h >>> 9) & 1) ? -1 : 1;
      const gradId = `stoneGrad_${E(s.t.tz)}`;
      const avgTxt = s.overallAvg == null ? 'ללא ממוצע' : `ממוצע ${Util.fmt(s.overallAvg, 1)}`;
      const breadth = count === 1 ? `מקצוע אחד מתחת ל־${gradeThreshold}` : `${count} מקצועות מתחת ל־${gradeThreshold}`;
      const aria = `${s.t.name}, ${Config.classLabel(s.t.classKey)}, ${breadth}, ${avgTxt}`;
      const tooltip = breadth;
      const w = Math.round(126 * scale);
      const hPx = Math.round(76 * scale);
      return `<button type="button" class="care-stone is-tier-${tierIdx}${isSel ? ' is-selected' : ''}" data-act="weakPickStudent" data-tz="${E(s.t.tz)}" aria-pressed="${String(!!isSel)}" aria-label="${E(aria)}" style="width:${w}px;height:${hPx}px;--stone-ink:${tier.text};">
        <svg class="care-stone-svg" viewBox="0 0 132 84" aria-hidden="true" style="transform:rotate(${tilt}deg) scaleX(${flip});">
          <defs>
            <linearGradient id="${gradId}" x1="15%" y1="5%" x2="85%" y2="95%">
              <stop offset="0%" stop-color="${tier.top}"/>
              <stop offset="100%" stop-color="${tier.bottom}"/>
            </linearGradient>
          </defs>
          <path class="care-stone-halo" d="${shapePath}" fill="none"/>
          <path d="${shapePath}" transform="translate(0, 5.5)" fill="${tier.rim}"/>
          <path d="${shapePath}" fill="url(#${gradId})"/>
          <path d="M 32,20 C 52,13 84,13 102,22" fill="none" stroke="rgba(255,255,255,0.34)" stroke-width="3.2" stroke-linecap="round"/>
          <circle cx="38" cy="54" r="1.4" fill="rgba(35,30,22,0.12)"/>
          <circle cx="88" cy="28" r="1.1" fill="rgba(35,30,22,0.11)"/>
          <circle cx="96" cy="52" r="1.5" fill="rgba(255,255,255,0.18)"/>
        </svg>
        <span class="care-stone-name">${E(s.t.name)}</span>
        <span class="care-stone-tooltip" aria-hidden="true">${E(tooltip)}</span>
      </button>`;
    }).join('');

    let detailCardHtml = '';
    if (selected) {
      detailCardHtml = `<aside class="care-detail-card weak-spotlight-card" role="dialog" aria-label="פירוט חניך" tabindex="-1">${careDetailContents(selected, gradeThreshold)}</aside>`;
    }

    const disconnected = data.disconnectedStudents || data.noGradesStudents || [];
    if (!disconnected.length) st.weakDisconnectedOpen = false;
    const disconnectedOpen = !!st.weakDisconnectedOpen && disconnected.length > 0;
    const disconnectedPopoverHtml = disconnectedOpen ? `
      <div class="care-disconnected-popover" role="dialog" aria-label="חניכים ללא ציונים או אפסים בלבד">
        <div class="care-disconnected-head">
          <strong>ללא ציונים / אפסים בלבד (${disconnected.length})</strong>
          <button type="button" class="care-detail-close" data-act="weakToggleDisconnected" aria-label="סגירת רשימה">×</button>
        </div>
        <ul class="care-disconnected-list">
          ${disconnected.map(item => `<li>
            <button type="button" class="weak-name" data-act="openProfile" data-tz="${E(item.t.tz)}">${E(item.t.name)}</button>
            <span class="care-disconnected-meta">${isAllClasses ? `<span class="weak-muted">${E(Config.classLabel(item.classKey))}</span>` : ''}<span class="weak-noise-reason is-${E(item.reason || 'no_grades')}">${E(item.reasonLabel || 'ללא ציונים')}</span></span>
          </li>`).join('')}
        </ul>
      </div>` : '';

    const countHtml = canCap
      ? (!st.weakShowAll
        ? `<span class="care-status-count">מוצגים <strong>${ALL_CAP}</strong> הבולטים מתוך <strong>${allEdge.length}</strong></span>
           <button type="button" class="care-status-btn" data-act="weakToggleShowAll">הצג את כל ${allEdge.length}</button>`
        : `<span class="care-status-count">מוצגים כל <strong>${allEdge.length}</strong> החניכים</span>
           <button type="button" class="care-status-btn" data-act="weakToggleShowAll">צמצם ל־${ALL_CAP} בולטים</button>`)
      : `<span class="care-status-count">מוצגים <strong>${shown.length}</strong> חניכים</span>`;

    const disconnectedBtnHtml = disconnected.length
      ? `<button type="button" class="care-status-btn is-disconnected${disconnectedOpen ? ' is-open' : ''}" data-act="weakToggleDisconnected" aria-expanded="${String(disconnectedOpen)}">ללא ציונים / אפסים (${disconnected.length})</button>`
      : '';

    const captionText = riskRuleCaption(activeRules);
    const gradeThresholdButtons = CARE_GRADE_THRESHOLDS.map(value =>
      `<button type="button" class="care-grade-threshold${value === gradeThreshold ? ' is-active' : ''}" data-act="weakSetGradeThreshold" data-threshold="${value}" aria-pressed="${String(value === gradeThreshold)}">${value}</button>`
    ).join('');
    const header = document.querySelector('#sadin-mode .weak-toolbar-head');
    if (header) {
      let status = header.querySelector('.care-header-status');
      if (!status) {
        header.insertAdjacentHTML('beforeend', '<div class="care-header-status"></div>');
        status = header.querySelector('.care-header-status');
      }
      status.innerHTML = `<div class="care-status-row">${countHtml}</div>${disconnectedBtnHtml ? `<div class="care-status-row">${disconnectedBtnHtml}</div>` : ''}${disconnectedPopoverHtml}`;
    }
    const zoneBounds = careZoneBounds(zones);
    const zoneLabelsHtml = zoneBounds.map(bound => {
      const zone = zones[bound.idx];
      const occupied = shown.some(student => zoneIndexForCount(student.failingSubjectsCount ?? student.fails ?? 0, zones) === bound.idx);
      return `<div class="care-depth-lane${occupied ? '' : ' is-empty'}${selected && zoneIndexForCount(selected.failingSubjectsCount ?? selected.fails ?? 0, zones) === bound.idx ? ' is-active' : ''}" data-zone="${bound.idx}" style="left:${bound.min * 100}%;width:${(bound.max - bound.min) * 100}%">
        <span class="care-zone-label">${zone.label}</span>
      </div>`;
    }).join('');

    setHtml('sadin-table', `<div class="weak-students-lens" data-weak-lens="students">
      <div class="care-meadow weak-care-field" aria-label="סימני דאגה">
        ${meadowBgSvg()}
        <div class="weak-inline-risk">
          <div class="weak-inline-risk-controls">
            <span class="weak-inline-lbl">סף מקצוע:</span>
            <div class="care-grade-thresholds" role="group" aria-label="בחירת סף מקצוע">${gradeThresholdButtons}</div>
          </div>
        </div>
        <p class="weak-risk-caption sr-only" role="status" aria-live="polite">${E(captionText)}</p>
        <span class="care-axis-hint is-top" aria-hidden="true">ממוצע גבוה יותר</span>
        <span class="care-axis-hint is-bottom" aria-hidden="true">ממוצע נמוך יותר</span>
        <div class="care-pass-shade" aria-hidden="true"></div>
        <div class="care-y-guide is-primary" data-value="${gradeThreshold}" aria-hidden="true"><svg viewBox="0 0 1440 20" preserveAspectRatio="none"><path d="M 0,10 C 180,4 320,16 510,10 S 850,4 1030,10 S 1260,16 1440,9"/></svg><span dir="ltr">${gradeThreshold}</span></div>
        <div class="care-y-guide" data-value="40" aria-hidden="true"><svg viewBox="0 0 1440 20" preserveAspectRatio="none"><path d="M 0,10 C 180,4 320,16 510,10 S 850,4 1030,10 S 1260,16 1440,9"/></svg><span dir="ltr">40</span></div>
        ${shown.length
          ? `<div class="care-stones-layer${selected ? ' has-selection' : ''}">${stonesHtml}</div>`
          : `<div class="care-empty-meadow"><p class="weak-calm-banner">אין חניכים פעילים העוברים את הסף שנבחר.</p></div>`}
        <div class="care-depth-lanes" aria-hidden="true">${zoneLabelsHtml}</div>
        ${detailCardHtml}
      </div>
    </div>`);

    const meadowEl = $('sadin-table') && $('sadin-table').querySelector('.care-meadow');
    if (meadowEl) {
      layoutCareStones(meadowEl, shown, zones, gradeThreshold);
      meadowEl.querySelectorAll('.care-stone[data-tz]').forEach(stone => {
        const setLane = active => {
          const student = shown.find(item => item.t.tz === stone.dataset.tz);
          if (!student) return;
          const idx = zoneIndexForCount(student.failingSubjectsCount ?? student.fails ?? 0, zones);
          const lane = meadowEl.querySelector(`.care-depth-lane[data-zone="${idx}"]`);
          if (lane && (active || !stone.classList.contains('is-selected'))) lane.classList.toggle('is-active', active);
        };
        stone.addEventListener('mouseenter', () => setLane(true));
        stone.addEventListener('mouseleave', () => setLane(false));
        stone.addEventListener('focus', () => setLane(true));
        stone.addEventListener('blur', () => setLane(false));
      });
      meadowEl.addEventListener('keydown', ev => {
        if (ev.key !== 'Escape' || !this.state.sadin.weakStudentTz) return;
        ev.preventDefault();
        ev.stopPropagation();
        SadinView.weakCloseDetail.call(this);
      });
      if (this._careMeadowObserver) {
        this._careMeadowObserver.disconnect();
        this._careMeadowObserver = null;
      }
      if (typeof ResizeObserver === 'function') {
        let timer = null;
        this._careMeadowObserver = new ResizeObserver(() => {
          if (typeof clearTimeout === 'function' && timer) clearTimeout(timer);
          if (typeof setTimeout === 'function') {
            timer = setTimeout(() => layoutCareStones(meadowEl, shown, zones, gradeThreshold), 100);
          } else {
            layoutCareStones(meadowEl, shown, zones, gradeThreshold);
          }
        });
        this._careMeadowObserver.observe(meadowEl);
      }
      meadowEl.addEventListener('click', ev => {
        if (!this.state.sadin.weakStudentTz && !this.state.sadin.weakDisconnectedOpen) return;
        const target = ev.target;
        if (target && target.closest && target.closest('.care-stone, .care-detail-card, .weak-inline-risk')) return;
        SadinView.weakCloseOverlays.call(this);
      });
    }
  },

  /** ציון כטקסט שטוח בשורה אחת, בלי רקע או מסגרת: אדום כהה לנכשל/חסר/מסומן, אפור-כהה לעובר */
  sadinScore(value, missed = false, social = false, fail = null) {
    const text = value == null ? (missed ? 'חסר' : '—') : Util.fmt(value, 0);
    const alert = missed || (fail == null ? value != null && !SignalEngine.isPassingScore(value, { social }) : fail);
    return `<span class="sadin-score ${alert ? 'is-bad' : value == null ? 'is-empty' : ''}">${text}</span>`;
  },

  sadinTip(subject, hasGroups = true, tz) {
    const exact = v => v == null ? '—' : String(v);
    const eventCount = new Set([...subject.events.map(e => e.key), ...subject.missed.keys()]).size;
    const eventId = e => JSON.stringify([e.groupId || '', e.eventName || '', e.date || '', e.weight]);
    const eventsById = new Map(subject.events.map(e => [eventId(e), e]));
    const lines = [`${subject.name} · ממוצע מקצוע ${exact(subject.avg)} · ${eventCount} אירועים`];
    subject.entries.forEach(e => {
      lines.push(`${e.displaySubject || e.subject} • ${e.teacher || 'ללא מורה'}${e.groupId ? ` [${e.groupId}]` : ''} · ממוצע ${exact(e.avg)}`);
      e.events.forEach(ev => {
        const item = eventsById.get(eventId({ ...ev, groupId: e.groupId }));
        const missing = item && subject.missed.get(item.key);
        const confirmed = missing && confirmedEvent(missing, hasGroups, tz);
        const value = ev.score != null ? `${exact(ev.score)}${ev.score === 0 && confirmed ? ' · הוחמץ' : ''}` :
          ev.scoreRaw || (confirmed ? 'חסר' : missing ? 'לא ניתן לקבוע ללא שיבוץ מאומת' : '—');
        lines.push(`${ev.eventName || 'אירוע'}${ev.date ? ` · ${ev.date}` : ''}: ${value} (משקל ${ev.weight})`);
      });
    });
    subject.missed.forEach(m => {
      if (!subject.events.some(e => e.key === m.key)) lines.push(`${m.eventName || 'אירוע'}${m.date ? ` · ${m.date}` : ''}: ${confirmedEvent(m, hasGroups, tz) ? 'חסר' : 'לא ניתן לקבוע ללא שיבוץ מאומת'} (משקל ${m.weight})`);
    });
    return lines.join('\n');
  },

  renderEarlyWarning(rows) {
    const prereqs = prerequisitesByGrade(rows.map(r => r.t));
    const signals = SignalEngine.computeAll(this.state.sim).byTz;
    const body = rows.map(r => {
      const p = prereqs.get(r.t.gradeKey);
      const findings = GroupAnalyzer.riskSubjects(r).map(s => {
        const missed = confirmedMissed(s, p.hasGroups, r.t.tz), uncertain = s.missed.size - missed;
        const parts = [];
        if (failingSubject(s)) parts.push(`ממוצע שוטף ${Util.fmt(s.avg, 1)} — נכשל`);
        if (missed) parts.push(`${missed} אירועי הערכה שהוחמצו`);
        if (uncertain) parts.push(`${uncertain} אירועים לא ניתנים לאימות ללא שיבוץ מאומת`);
        return `<div><strong>${E(s.name)}:</strong> ${E(parts.join(' · '))}</div>`;
      }).join('');
      const quality = signals.get(r.t.tz).dataQuality.some(f => f.id === 'data.sadin_not_enrolled')
        ? '<div class="text-slate-500">איכות נתונים: ציונים ללא שיבוץ — לבדיקה</div>' : '';
      return `<tr><td><button type="button" class="font-bold text-indigo-700 hover:underline" data-act="openProfile" data-tz="${E(r.t.tz)}" title="${E(r.t.name)} · ת.ז ${E(r.t.tz)}">${E(r.t.name)}</button></td>
        <td>${E(Config.classLabel(r.t.classKey))}${this.overrideBadge(r.t.tz)}</td><td>${findings}</td><td>${quality || '—'}</td></tr>`;
    }).join('');
    setHtml('sadin-table', `<table class="grid w-full text-right"><thead><tr><th>חניך</th><th>כיתה</th><th>ממצאים בשוטף</th><th>איכות נתונים</th></tr></thead>
      <tbody>${body || '<tr><td colspan="4" class="text-center text-slate-500 py-8">אין ממצאים להצגה בנתונים הזמינים</td></tr>'}</tbody></table>`);
  },

  trackingRows(roster) {
    return GroupAnalyzer.sadinSheet(roster).map(row => normalizeRow(row, false));
  },

  overallCell(row) {
    const hasSocial = Store.activeCurrentOf(row.t.tz).some(e => e.avg != null && isSocial(e.subject));
    return {
      html: hasSocial && row.overall != null
        ? `<span class="sadin-score">${Util.fmt(row.overall, 0)}</span>`
        : Config.withRulesForGrade(row.t.gradeKey, () => SadinView.sadinScore(row.overall, false, false)),
      title: `ממוצע שווה-משקל של ממוצעי המקצועות: ${row.overall == null ? '—' : String(row.overall)}${hasSocial ? ' · כולל מעורבות חברתית בסולם שונה' : ''}`
    };
  },

  formatMissedCount,

  subjectCell(subject, trainee) {
    if (!subject) return '<span class="text-slate-300">—</span>';
    const hasGroups = SignalEngine.prerequisitesFor(trainee.gradeKey).hasGroups;
    const missed = confirmedMissed(subject, hasGroups, trainee.tz);
    const score = subject.avg == null && missed > 0
      ? '<span class="sadin-score sadin-score-none">ללא ציון</span>'
      : Config.withRulesForGrade(trainee.gradeKey, () =>
      SadinView.sadinScore(subject.avg, missed > 0, isSocial(subject.name), failingSubject(subject)));
    const missedText = formatMissedCount(missed);
    return `<button type="button" class="w-full text-center" data-act="sadinPop" data-tip="${E(SadinView.sadinTip(subject, hasGroups, trainee.tz))}" aria-label="${E(`${subject.name}: ${subject.avg == null ? 'ללא ציון' : `ממוצע ${Util.fmt(subject.avg, 1)}`}. ${missedText ? `${missedText}. ` : ''}הצגת פירוט`)}"><span class="sadin-cell-val${subject.avg != null ? ' has-num' : ''}${missed ? ' has-missed' : ''}">${score}${missedLabel(missed)}</span></button>`;
  },

  renderSadinSheet(rows, eventsMode) {
    const prereqs = prerequisitesByGrade(rows.map(r => r.t));
    const coreOrder = GroupAnalyzer.coreSubjects().map(s => s.name);
    const rank = s => { const i = coreOrder.indexOf(s); return i < 0 ? coreOrder.length : i; };
    /* עמודות קבועות: כל מקצועות הסדין של השכבה (ללא תלות בחיפוש, בכיתה או בסינון השורות) */
    const all = GroupAnalyzer.sadinSheet(this.filtered(false, true), this.state.sadin);
    const columnPrereqs = prerequisitesByGrade(all.map(r => r.t));
    const hasMissing = (s, r, key) => {
      const m = s.missed.get(key);
      return !!m && confirmedEvent(m, columnPrereqs.get(r.t.gradeKey).hasGroups, r.t.tz);
    };
    const names = [...new Set(all.flatMap(r => [...r.subjects.keys()]))]
      .filter(name => all.some(r => {
        const s = r.subjects.get(name);
        return s && (s.avg != null || s.events.some(hasEventData) || [...s.missed.keys()].some(key => hasMissing(s, r, key)));
      }))
      .sort((a, b) => rank(a) - rank(b) || natural(a, b));
    const columns = [];
    names.forEach(name => {
      if (eventsMode) {
        const events = new Map();
        all.forEach(r => {
          const s = r.subjects.get(name);
          if (!s) return;
          s.events.forEach(e => events.set(e.key, e));
          s.missed.forEach(e => { if (!events.has(e.key)) events.set(e.key, e); });
        });
        [...events.values()].sort((a, b) => (a.date || '').localeCompare(b.date || '') || natural(a.eventName, b.eventName) || natural(a.groupId, b.groupId)).forEach(e => {
          if (!all.some(r => {
            const s = r.subjects.get(name);
            return s && (s.events.some(ev => ev.key === e.key && hasEventData(ev)) || hasMissing(s, r, e.key));
          })) return;
          const header = `${names.length > 1 ? `${name} · ` : ''}${e.eventName || 'אירוע'}${e.date ? ` · ${e.date}` : ''} (משקל ${e.weight})${e.teacher ? ` · ${e.teacher}` : ''}${e.groupId ? ` [${e.groupId}]` : ''}`;
          columns.push({ kind: 'event', name, event: e, header });
        });
      }
      columns.push({ kind: 'subject', name, header: eventsMode ? (names.length > 1 ? `ממוצע ${name}` : 'ממוצע מקצוע') : name });
    });
    const rowsSorted = this.sadinSortRows(rows, columns);
    const colKey = c => (c.kind === 'event' ? `evt:${c.name}|${c.event.key}` : `subj:${c.name}`);
    /* רוחב עמודה: ערך שהמשתמש גרר (נשמר ב-state.sadinColWidths) או ברירת המחדל */
    const DEFAULT_W = { number: 44, name: 155, homeroom: 105, avg: 120, negatives: 145 };
    const columnWidths = new Map(columns.map(c => [colKey(c), Math.min(240, Math.max(130, [...c.header].length * 8 + 32))]));
    const widthOf = key => this.state.sadinColWidths[key] || DEFAULT_W[key] || columnWidths.get(key) || 130;
    const wStyle = key => `width:${widthOf(key)}px;min-width:${widthOf(key)}px`;
    const body = rowsSorted.map((r, index) => {
      const readiness = prereqs.get(r.t.gradeKey);
      const score = (value, missed, social, fail) => Config.withRulesForGrade(r.t.gradeKey, () => this.sadinScore(value, missed, social, fail));
      const overall = SadinView.overallCell(r);
      const cells = columns.map(col => {
        const s = r.subjects.get(col.name);
        const sty = wStyle(colKey(col));
        if (!s) return `<td class="sx-s text-slate-300" style="${sty}">—</td>`;
        if (col.kind === 'event') {
          const ev = s.events.find(x => x.key === col.event.key), missing = s.missed.get(col.event.key);
          const uncertain = missing && !confirmedEvent(missing, readiness.hasGroups, r.t.tz);
          const missed = !!missing && !uncertain;
          const val = ev && ev.score != null ? ev.score : null;
          const text = ev && ev.score == null && ev.scoreRaw ? String(ev.scoreRaw) : '';
          const eventTip = `${col.name} · ${col.event.eventName || 'אירוע'}${col.event.date ? ` · ${col.event.date}` : ''} · משקל ${col.event.weight} · ${val != null ? String(val) : text || (missed ? 'חסר' : uncertain ? 'לא ניתן לקבוע ללא שיבוץ מאומת' : '—')}${missed && val === 0 ? ' · הוחמץ' : ''}`;
          return `<td class="sx-s" style="${sty}" title="${E(eventTip)}">${val != null || missed ? score(val, missed, isSocial(col.name)) : text ? E(text) : '<span class="text-slate-300">—</span>'}${missed && val === 0 ? ' <span class="miss-grade">הוחמץ</span>' : ''}</td>`;
        }
        return `<td class="sx-s" style="${sty}">${SadinView.subjectCell(s, r.t)}</td>`;
      }).join('');
      /* נכשלים וחסרים בתגים נפרדים, כדי שלא יתבלבלו זה בזה */
      const missed = [...r.subjects.values()].reduce((n, s) => n + confirmedMissed(s, readiness.hasGroups, r.t.tz), 0);
      const uncertain = r.missed - missed;
      const hasGrade = [...r.subjects.values()].some(s => s.avg != null);
      const negBadges = !readiness.hasSadin || (!hasGrade && !r.failing && !missed && !uncertain)
        ? '<span class="text-slate-500">לא ניתן לקבוע</span>'
        : r.failing || missed || uncertain
          ? `<span class="neg-cell">${r.failing ? `<span class="neg-badge neg-fail">${r.failing} נכשל</span>` : ''}${missed ? `<span class="neg-badge neg-miss">${missed} חסר</span>` : ''}${uncertain ? `<span class="text-slate-500" title="לא ניתן לאמת ללא שיבוץ מאומת">${uncertain} לבדיקה</span>` : ''}</span>`
          : '<span class="neg-ok">✓ תקין</span>';
      return `<tr><td class="sx-number">${index + 1}</td><td class="sx-name" style="${wStyle('name')}"><button type="button" class="font-bold text-indigo-700 hover:text-indigo-900 hover:underline cursor-pointer" data-act="openProfile" data-tz="${E(r.t.tz)}" title="${E(r.t.name)} · ת.ז ${E(r.t.tz)}">${E(r.t.name)}</button></td>
        <td class="sx-room" style="${wStyle('homeroom')}">${E(Config.classLabel(r.t.classKey))}${this.overrideBadge(r.t.tz)}</td>
        <td class="sx-avg font-bold" style="${wStyle('avg')}" title="${E(overall.title)}">${overall.html}</td>
        <td class="sx-neg" style="${wStyle('negatives')}" title="${E(`${r.failing} נכשלים · ${missed} חסרים${uncertain ? ` · ${uncertain} ללא שיבוץ מאומת` : ''}`)}">${negBadges}</td>${cells}</tr>`;
    }).join('');
    const sort = this.state.sadinSort, sortKey = sort.key === 'class_name' ? 'homeroom' : sort.key;
    const th = (key, label, cls = '', title = '', filterKind = '', subject = '') => {
      const active = sortKey === key;
      const st = this.state.sadin, filter = (st.columnFilters || {})[subject] || {};
      const filtered = filterKind === 'subject' ? st.subject === subject || !!(filter.teacher || filter.groupId || (filter.status && filter.status !== 'all'))
        : filterKind === 'avg' ? !!st.averageFilter && st.averageFilter !== 'all'
        : filterKind === 'negatives' && st.strip !== 'all';
      return `<th class="${cls}" style="${wStyle(key)}" data-ck="${E(key)}" aria-sort="${active ? (sort.dir === 'desc' ? 'descending' : 'ascending') : 'none'}"><div class="sd-column-heading"><button type="button" class="sx-sort${active ? ' is-active' : ''}" data-act="sadinSort" data-key="${E(key)}" title="${E(title || `מיון לפי ${label}`)}"><span class="sx-label">${E(label)}</span><span class="sx-ind" aria-hidden="true">${active ? (sort.dir === 'desc' ? '▼' : '▲') : '⇅'}</span></button>${filterKind ? filterButton(filterKind, subject, filtered, label) : ''}</div><span class="col-resizer" aria-hidden="true" title="גרור לשינוי רוחב עמודה (לחיצה כפולה להתאמה אוטומטית)"></span></th>`;
    };
    const keys = ['number', 'name', 'homeroom', 'avg', 'negatives', ...columns.map(colKey)];
    const width = keys.reduce((sum, k) => sum + widthOf(k), 0);
    setHtml('sadin-table', `<div class="sticky-scroll overscroll-contain"><table class="grid sadin-sheet" style="width:${width}px;min-width:100%"><colgroup>${keys.map(k => `<col style="width:${widthOf(k)}px">`).join('')}</colgroup>
      <thead><tr><th class="sx-number" scope="col">#</th>${th('name', 'חניך', 'sx-name')}${th('homeroom', 'כיתה', 'sx-room')}${th('avg', 'ממוצע כללי', 'sx-avg', '', 'avg')}${th('negatives', 'נכשלים / חסרים', 'sx-neg', 'מיון לפי מספר הנכשלים והחסרים', 'negatives')}${columns.map(c => th(colKey(c), c.header, 'sx-s', c.header, c.kind === 'subject' ? 'subject' : '', c.name)).join('')}</tr></thead>
      <tbody>${body || `<tr><td colspan="${columns.length + 5}" class="text-center text-slate-700 py-8">אין חניכים בסינון הנוכחי</td></tr>`}</tbody></table></div>`);
    const table = $('sadin-table').querySelector('table.sadin-sheet'), number = table.querySelector('th.sx-number');
    const updateOffset = () => {
      const actual = number.getBoundingClientRect().width;
      if (actual) table.style.setProperty('--sadin-number-width', `${actual}px`);
    };
    if (this._sadinNumberObserver) this._sadinNumberObserver.disconnect();
    if (window.ResizeObserver) {
      this._sadinNumberObserver = new ResizeObserver(updateOffset);
      this._sadinNumberObserver.observe(number);
    }
    updateOffset();
  },

  /** מציב רוחב לעמודה בסדין (56–360px) ב-col וב-th/td שלה, ושומר ב-state.sadinColWidths */
  setSadinColWidth(table, idx, key, width) {
    const w = Math.max(56, Math.min(360, Math.round(width)));
    const cols = table.querySelectorAll('colgroup col');
    if (cols[idx]) cols[idx].style.width = `${w}px`;
    table.querySelectorAll(`tr > :nth-child(${idx + 1})`).forEach(c => { if (c.colSpan <= 1) { c.style.width = c.style.minWidth = c.style.maxWidth = `${w}px`; } });
    table.style.width = `${[...cols].reduce((sum, c) => sum + parseFloat(c.style.width), 0)}px`;
    this.state.sadinColWidths[key] = w;
    return w;
  },

  /** גרירה (RTL: שמאלה מרחיבה) והתאמה אוטומטית בלחיצה כפולה על ידית העמודה; אף אחד מהם אינו מפעיל מיון */
  bindSadinColResize() {
    const handle = e => (e.target.closest ? e.target.closest('#sadin-table .col-resizer') : null);
    document.addEventListener('mousedown', e => {
      const h = handle(e);
      if (!h || e.button !== 0) return;
      e.stopPropagation(); e.preventDefault();
      const th = h.closest('th'), table = th.closest('table'), key = th.dataset.ck, idx = th.cellIndex;
      const startX = e.clientX, startW = th.getBoundingClientRect().width;
      document.body.classList.add('col-resizing');
      const move = ev => this.setSadinColWidth(table, idx, key, startW + (startX - ev.clientX));
      const up = () => { document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); document.body.classList.remove('col-resizing'); };
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
    }, true);
    document.addEventListener('click', e => { if (handle(e)) { e.stopPropagation(); e.preventDefault(); } }, true);
    document.addEventListener('dblclick', e => {
      const h = handle(e);
      if (!h) return;
      e.stopPropagation(); e.preventDefault();
      const th = h.closest('th'), label = th.querySelector('.sx-label'), ind = th.querySelector('.sx-ind');
      this.setSadinColWidth(th.closest('table'), th.cellIndex, th.dataset.ck, (label ? label.scrollWidth : th.scrollWidth) + (ind ? ind.offsetWidth : 0) + 24);
    }, true);
  },

  /** מיון הסדין: שם / כיתה+שם (ברירת מחדל) / ממוצע / שליליים / מקצוע או אירוע. חניכים ללא ערך (לא לומדים את המקצוע, ללא ממוצע) תמיד בתחתית */
  sadinSortRows(rows, columns) {
    const { key, dir } = this.state.sadinSort, sign = dir === 'desc' ? -1 : 1;
    const nameCmp = (a, b) => a.t.name.localeCompare(b.t.name, 'he');
    const roomCmp = (a, b) => Util.ord(a.t.gradeKey) - Util.ord(b.t.gradeKey) || natural(a.t.classKey, b.t.classKey);
    const col = columns.find(c => (c.kind === 'event' ? `evt:${c.name}|${c.event.key}` : `subj:${c.name}`) === key);
    /* ערך מספרי; חסר ציון = -1 (עולה ראשון בסדר עולה); null = אינו לומד את המקצוע */
    const valueOf = r => {
      if (key === 'avg') return r.overall;
      if (!col) return null;
      const s = r.subjects.get(col.name);
      if (!s || !(s.entries.length || s.events.length || s.missed.size)) return null;
      if (col.kind === 'event') {
        const ev = s.events.find(x => x.key === col.event.key);
        if (ev && ev.score != null) return ev.score;
        return ev || s.missed.has(col.event.key) ? -1 : null;
      }
      return s.avg == null ? -1 : s.avg;
    };
    return [...rows].sort((a, b) => {
      if (key === 'name') return sign * nameCmp(a, b);
      if (key === 'class_name' || key === 'homeroom') return sign * (roomCmp(a, b) || nameCmp(a, b));
      if (key === 'negatives') return sign * ((a.failing + a.missed) - (b.failing + b.missed) || a.failing - b.failing) || roomCmp(a, b) || nameCmp(a, b);
      const va = valueOf(a), vb = valueOf(b);
      if (va == null && vb == null) return roomCmp(a, b) || nameCmp(a, b);
      if (va == null) return 1;
      if (vb == null) return -1;
      return sign * (va - vb) || roomCmp(a, b) || nameCmp(a, b);
    });
  },

  renderSadinFlat(rows) {
    const prereqs = prerequisitesByGrade(rows.map(r => r.t));
    const sort = this.state.sadinSort, flatSort = ['flatSubject', 'flatTeacher', 'flatEvents', 'flatAvg'].includes(sort.key);
    const teacherOf = s => [...new Set(s.entries.map(e => e.teacher).filter(Boolean))].join(', ');
    /* חניך וכיתה מוצגים פעם אחת לכל חניך (rowspan על כל מקצועותיו); השורה האחרונה של כל חניך נושאת קו תחתון חזק לסימון הקבוצה */
    const groups = flatSort
      ? rows.flatMap(r => [...r.subjects.values()].map(s => ({ r, subjects: [s] }))).sort((a, b) => {
        const sa = a.subjects[0], sb = b.subjects[0];
        const value = s => sort.key === 'flatSubject' ? s.name : sort.key === 'flatTeacher' ? teacherOf(s)
          : sort.key === 'flatEvents' ? Store.weightedAverage(s.events).n : s.avg;
        const va = value(sa), vb = value(sb);
        if (va == null || vb == null) return va == null ? (vb == null ? natural(a.r.t.name, b.r.t.name) : 1) : -1;
        return (sort.dir === 'desc' ? -1 : 1) * (typeof va === 'number' ? va - vb : natural(va, vb)) || natural(a.r.t.name, b.r.t.name);
      })
      : this.sadinSortRows(rows, []).filter(r => r.subjects.size).map(r => ({ r, subjects: [...r.subjects.values()] }));
    const body = groups.map(({ r, subjects }) => subjects.map((s, i, all) => {
        const hasGroups = prereqs.get(r.t.gradeKey).hasGroups;
        const teacher = teacherOf(s);
        const n = Store.weightedAverage(s.events).n;
        const missed = confirmedMissed(s, hasGroups, r.t.tz);
        const last = i === all.length - 1;
        const end = last ? ' student-end' : '';
        const who = i === 0
          ? `<td rowspan="${all.length}" class="fx-name student-end"><button type="button" class="font-semibold text-indigo-700 hover:text-indigo-900 hover:underline cursor-pointer" data-act="openProfile" data-tz="${E(r.t.tz)}" title="ת.ז ${E(r.t.tz)}">${E(r.t.name)}</button></td><td rowspan="${all.length}" class="fx-room student-end">${E(Config.classLabel(r.t.classKey))}${this.overrideBadge(r.t.tz)}</td>`
          : '';
        return `<tr>${who}
          <td class="fx-subj${end}">${E(s.name)}</td><td class="fx-teacher${end}" title="${E(teacher)}">${E(teacher || '—')}</td><td class="fx-n${end}">${n}</td><td class="fx-avg${end}"><button type="button" data-act="sadinPop" data-tip="${E(this.sadinTip(s, hasGroups, r.t.tz))}" aria-label="${E(`${s.name}: ${missed ? `${missed} אירועים שהוחמצו. ` : ''}הצגת פירוט הציונים`)}">${Config.withRulesForGrade(r.t.gradeKey, () => this.sadinScore(s.avg, missed > 0, isSocial(s.name), failingSubject(s)))}${missedLabel(missed)}</button></td></tr>`;
    }).join('')).join('');
    const head = (key, label, filterKind = '') => {
      const active = sort.key === key || (key === 'homeroom' && sort.key === 'class_name');
      const filtered = filterKind === 'flatSubject' ? this.state.sadin.subject !== 'all'
        : filterKind === 'flatTeacher' && this.state.sadin.teacher !== 'all';
      return `<th aria-sort="${active ? (sort.dir === 'desc' ? 'descending' : 'ascending') : 'none'}"><div class="sd-column-heading">
        <button type="button" class="sx-sort${active ? ' is-active' : ''}" data-act="sadinSort" data-key="${key}"><span class="sx-label">${E(label)}</span><span class="sx-ind" aria-hidden="true">${active ? (sort.dir === 'desc' ? '▼' : '▲') : '⇅'}</span></button>
        ${filterKind ? filterButton(filterKind, '', filtered, label) : ''}</div></th>`;
    };
    setHtml('sadin-table', `<table class="grid sadin-flat" style="width:745px"><colgroup><col style="width:165px"><col style="width:115px"><col style="width:135px"><col style="width:140px"><col style="width:80px"><col style="width:110px"></colgroup>
      <thead><tr>${head('name', 'חניך')}${head('homeroom', 'כיתה')}${head('flatSubject', 'מקצוע', 'flatSubject')}${head('flatTeacher', 'מורה', 'flatTeacher')}${head('flatEvents', 'אירועים')}${head('flatAvg', 'ממוצע משוקלל')}</tr></thead><tbody>${body || '<tr><td colspan="6" class="text-center py-8">אין נתונים בסינון הנוכחי</td></tr>'}</tbody></table>`);
  },

  renderAlerts() {
    setHtml('alertOut', this.alertOut.map((a, i) => `
      <div class="card p-3">
        <div class="flex items-center justify-between mb-2"><b>${E(a.title)}</b><span class="text-xs text-slate-400">${a.count} פריטים</span></div>
        <textarea class="inp w-full text-xs" rows="6" readonly aria-label="${E(a.title)}">${E(a.text)}</textarea>
        <div class="flex gap-2 mt-2">
          <button type="button" class="btn btn-ghost btn-sm" data-act="copyAlert" data-i="${i}">העתקה</button>
          <button type="button" class="btn btn-primary btn-sm" data-act="waAlert" data-i="${i}">וואטסאפ</button>
          <button type="button" class="btn btn-ghost btn-sm" data-act="mailAlert" data-i="${i}">מייל</button>
        </div></div>`).join(''));
  },

  openSadinAlerts(context = null, rosterScope = null) {
    const st = this.state.sadin;
    this._weakAlertContext = context;
    this._sadinAlertTzs = rosterScope === null ? null : rosterScope.map(t => t.tz);
    if (context) st.alertBy = 'teacher';
    const scopeTitle = context
      ? `${E(context.subject)}${context.cls && context.cls !== 'all' ? ` · ${E(Config.classLabel(context.cls))}` : context.groupLabel ? ` · ${E(context.groupLabel)}` : ''}`
      : '';
    const singleTeacher = context && context.teachers && context.teachers.length === 1 ? context.teachers[0] : '';
    this.openModal(`<div class="flex items-center justify-between gap-2 mb-3"><h3 class="text-lg font-semibold">🔔 התראות ציונים שוטפים</h3><button type="button" class="btn btn-ghost btn-sm" data-act="closeModal">סגירה</button></div>
      <div class="flex flex-wrap items-center gap-3 mb-3">
        ${context ? `<span>${scopeTitle}</span><select id="weakAlertTeacher" class="inp" aria-label="מורה להתראה">${singleTeacher ? '' : '<option value="all">כל מורי הקבוצה</option>'}${context.teachers.map(t => `<option value="${E(t)}" ${t === singleTeacher ? 'selected' : ''}>${E(t)}</option>`).join('')}</select>` :
          `<select id="alertBy" class="inp" aria-label="קיבוץ התראות לפי"><option value="class" ${st.alertBy === 'class' ? 'selected' : ''}>לפי כיתה</option><option value="teacher" ${st.alertBy === 'teacher' ? 'selected' : ''}>לפי מורה</option></select>`}
        <label class="flex items-center gap-1 text-sm"><input type="checkbox" id="alertInitials" ${st.initials ? 'checked' : ''}>ראשי תיבות בלבד</label>
        <button type="button" class="btn btn-primary btn-sm" data-act="generateAlerts">הפק רשימת התראות</button>
      </div><p class="text-xs text-slate-500 mb-3">לטיפול מיידי: ממוצע מתחת לסף הקיזוז של השכבה או שתי החמצות מאומתות באותו מקצוע ואצל אותו מורה. רק שיבוצים מאומתים ומקצועות הרלוונטיים לבגרות נכללים.</p>
      <div id="alertOut" class="grid md:grid-cols-2 gap-3" aria-live="polite"></div>`, true);
    this.renderAlerts();
  },

  showSadinPop(el, pin) {
    const pop = $('sadinPop');
    if (!el.dataset.tip) return;
    pop.textContent = el.dataset.tip;
    pop.style.pointerEvents = pin ? 'auto' : 'none';
    pop.tabIndex = pin ? 0 : -1;
    pop.classList.remove('hidden');
    const r = el.getBoundingClientRect();
    pop.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - pop.offsetWidth - 8))}px`;
    let top = r.bottom + 6;
    if (top + pop.offsetHeight > window.innerHeight - 8) top = Math.max(8, r.top - pop.offsetHeight - 6);
    pop.style.top = `${top}px`;
    this._sadinPinned = pin ? el : null;
  },
  hideSadinPop() { $('sadinPop').classList.add('hidden'); this._sadinPinned = null; },

  async generateAlerts() {
    const context = this._weakAlertContext;
    const by = context ? 'teacher' : this.state.sadin.alertBy === 'class' ? 'homeroom' : this.state.sadin.alertBy;
    const scoped = this._sadinAlertTzs === null || this._sadinAlertTzs === undefined ? null
      : this._sadinAlertTzs.map(tz => Store.trainees.get(tz)).filter(t => t && t.inRoster === true);
    const roster = (scoped || this.filtered()).filter(t => !context || !context.cls || context.cls === 'all' || t.classKey === context.cls);
    const prereqs = prerequisitesByGrade(roster);
    const ready = roster.filter(t => {
      const p = prereqs.get(t.gradeKey);
      return p.hasSadin && p.hasGroups;
    });
    const skipped = roster.length - ready.length;
    if (skipped && !ready.length) {
      this.alertOut = [];
      this.renderAlerts();
      return this.toast('לא ניתן להפיק התראות: חסר קובץ סדין או קבוצות לשכבות שבסינון', 'warn');
    }
    const groups = new Map(), st = this.state.sadin;
    const teacherFilter = context && $('weakAlertTeacher') ? $('weakAlertTeacher').value : st.teacher;
    const sheet = GroupAnalyzer.sadinSheet(ready, context ? { subject: context.subject, teacher: teacherFilter } : scoped ? {} : st).map(r => normalizeRow(r, true));
    sheet.forEach(r => Config.withRulesForGrade(r.t.gradeKey, () => {
      const ex = Config.getException(r.t.tz);
      if (ex.isException && ex.overrideStatus === 'twelve') return;
      const enrolled = new Set(Store.groupsOf(r.t.tz).filter(g => g.inFile).map(g => String(g.groupId)));
      const threshold = Math.min(Number(Config.rules().passGrade), Number(Config.rules().compensationMin));
      r.subjects.forEach(s => {
        const teachers = new Map();
        const bucket = teacher => {
          if (!teachers.has(teacher)) teachers.set(teacher, { events: [], missed: new Map() });
          return teachers.get(teacher);
        };
        s.entries.forEach(e => {
          if (!enrolled.has(String(e.groupId))) return;
          if (context && context.groupId && String(e.groupId) !== String(context.groupId)) return;
          const teacher = (Store.groups.get(e.groupId) || {}).teacher || e.teacher || 'ללא מורה';
          bucket(teacher).events.push(...e.events);
        });
        s.missed.forEach(m => {
          if (!enrolled.has(String(m.groupId))) return;
          if (context && context.groupId && String(m.groupId) !== String(context.groupId)) return;
          const teacher = (Store.groups.get(m.groupId) || {}).teacher || m.teacher || 'ללא מורה';
          bucket(teacher).missed.set(m.key, m);
        });
        teachers.forEach((items, teacher) => {
          if (context && !context.teachers.includes(teacher)) return;
          const avg = Store.weightedAverage(items.events).avg;
          const teacherEvents = s.events.filter(e => (e.teacher || 'ללא מורה') === teacher && enrolled.has(String(e.groupId)));
          const severe = avg != null && Number.isFinite(threshold) && avg < threshold &&
            failingSubject({ ...s, avg, events: teacherEvents, missed: items.missed });
          if (!severe && items.missed.size < 2) return;
          const parts = [];
          if (severe) parts.push(`ממוצע ${Util.fmt(avg, 1)} (מתחת לסף ${threshold})`);
          if (items.missed.size >= 2) parts.push(`${items.missed.size} אירועים שהוחמצו`);
          const name = st.initials && r.t.lastName ? `${r.t.firstName} ${r.t.lastName[0]}.` : r.t.name;
          const title = by === 'teacher' ? `מורה: ${teacher}` : `כיתה: ${Config.classLabel(r.t.classKey)}`;
          if (!groups.has(title)) groups.set(title, []);
          groups.get(title).push(`• ${name} (${Config.classLabel(r.t.classKey)}) – ${s.name}: ${parts.join(' · ')}${by === 'teacher' ? '' : ` | מורה: ${teacher}`}`);
        });
      });
    }));
    this.alertOut = [...groups].sort((a, b) => natural(a[0], b[0])).map(([title, lines]) =>
      ({ title, count: lines.length, text: `*${title}*\n${lines.join('\n')}` }));
    this.renderAlerts();
    const note = skipped ? `; דולגו ${skipped} חניכים ללא סדין או קבוצות לשכבתם` : '';
    if (!this.alertOut.length) return this.toast(`לא נמצאו פריטים קריטיים להתראה בנתונים הזמינים${note}`, skipped ? 'warn' : 'ok');
    const total = this.alertOut.reduce((n, section) => n + section.count, 0);
    const text = `*התראות ציונים שוטפים לטיפול מיידי – ${new Date().toLocaleDateString('he-IL')}*\n\n${this.alertOut.map(s => s.text).join('\n\n')}\n\nנא לטפל / לעדכן. תודה.`;
    const copied = await this.copyText(text);
    this.toast((copied ? `הופקו ${this.alertOut.length} רשימות (${total} פריטים) והועתקו ללוח` : 'הרשימות הופקו, אך ההעתקה ללוח נכשלה – אפשר להעתיק מכל כרטיס') + note, copied && !skipped ? 'ok' : 'warn');
  },

  showMissed() {
    const roster = this.filtered(), prereqs = prerequisitesByGrade(roster);
    const res = GroupAnalyzer.analyzeCurrentGrades(roster, { subject: this.state.sadin.subject });
    const confirmedCount = res.missed.filter(m => {
      const t = Store.trainees.get(m.tz);
      return t && confirmedEvent(m, prereqs.get(t.gradeKey).hasGroups, t.tz);
    }).length;
    const KIND = { 'no-row': 'אין שורה', empty: 'ללא ציון', zero: 'ציון 0' };
    const rows = res.missed.slice(0, 1000).map(m => {
      const t = Store.trainees.get(m.tz);
      const uncertain = !confirmedEvent(m, prereqs.get(t.gradeKey).hasGroups, t.tz);
      return `<tr class="cursor-pointer" data-act="openProfile" data-tz="${E(m.tz)}"><td class="font-medium whitespace-nowrap">${E(t.name)}</td><td>${E(Config.classLabel(t.classKey))}${this.overrideBadge(t.tz)}</td>
        <td>${E(m.subject)}</td><td>${E(m.teacher)}</td><td>${E(m.eventName)} (${m.weight})</td><td>${E(m.date || '—')}</td><td>${uncertain ? UI.signalBadge('placement.unknown', 'לא ניתן לקבוע ללא שיבוץ מאומת') : `<span class="badge tier-3">${KIND[m.kind]}</span>`}</td></tr>`;
    }).join('');
    const incomplete = [...prereqs].filter(([, p]) => !p.hasSadin || !p.hasGroups).map(([grade]) => grade);
    this.openModal(`
      <div class="flex items-center justify-between mb-2"><h3 class="text-lg font-semibold">אירועי הערכה שהוחמצו (${confirmedCount} מאומתים)</h3><button type="button" class="btn btn-ghost" data-act="closeModal">סגירה</button></div>
      <p class="text-xs text-slate-400 mb-3">חניכים עם ציון חסר או 0 באירוע שרוב חברי הקבוצה שלהם קיבלו בו ציון.</p>
      ${incomplete.length ? `<p class="text-sm text-slate-500 mb-3">לא ניתן לקבוע תמונה מלאה ללא סדין וקבוצות לשכבות ${E(incomplete.map(Util.gl).join(', '))}.</p>` : ''}
      <div class="tbl-wrap" style="max-height:480px"><table class="grid"><thead><tr><th>חניך</th><th>כיתה</th><th>מקצוע</th><th>מורה</th><th>אירוע (משקל)</th><th>תאריך</th><th>ממצא</th></tr></thead>
      <tbody>${rows || `<tr><td colspan="7" class="text-center ${incomplete.length ? 'text-slate-500' : 'text-emerald-600'} py-6">${incomplete.length ? 'אין ממצאים בנתונים הזמינים' : 'לא זוהו אירועים שהוחמצו 🎉'}</td></tr>`}</tbody></table></div>`, true);
  },
  };
})();
