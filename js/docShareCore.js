(function (root) {
  'use strict';

  const ORG_DOMAIN = 'edu-haifa.org.il';
  const heCollator = typeof Intl !== 'undefined' && Intl.Collator
    ? new Intl.Collator('he', { numeric: true, sensitivity: 'base' })
    : null;

  function naturalCompare(a, b) {
    const sa = String(a ?? '');
    const sb = String(b ?? '');
    if (heCollator) return heCollator.compare(sa, sb);
    return sa.localeCompare(sb);
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function isOrgEmail(email) {
    if (typeof email !== 'string') return false;
    const trimmed = email.trim().toLowerCase();
    return trimmed.length > ORG_DOMAIN.length + 1 && trimmed.endsWith('@' + ORG_DOMAIN);
  }

  const SEQUENTIAL_PINS = new Set([
    '0123', '1234', '2345', '3456', '4567', '5678', '6789',
    '9876', '8765', '7654', '6543', '5432', '4321', '3210'
  ]);

  function isTrivialPin(pin) {
    if (typeof pin !== 'string' || !/^\d{4}$/.test(pin)) return true;
    // All 4 digits identical (e.g. 0000, 1111)
    if (pin[0] === pin[1] && pin[1] === pin[2] && pin[2] === pin[3]) return true;
    // Ascending / descending straight sequence (e.g. 1234, 4321)
    if (SEQUENTIAL_PINS.has(pin)) return true;
    // Repeated pair (e.g. 1212, 0101)
    if (pin.slice(0, 2) === pin.slice(2, 4)) return true;
    return false;
  }

  function defaultRandomInt(maxExclusive) {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      return buf[0] % maxExclusive;
    }
    return Math.floor(Math.random() * maxExclusive);
  }

  function generateStudentPin(randomFn) {
    for (let attempt = 0; attempt < 200; attempt++) {
      const n = typeof randomFn === 'function'
        ? Math.floor(Math.abs(Number(randomFn())) * 10000) % 10000
        : defaultRandomInt(10000);
      const pin = String(n).padStart(4, '0');
      if (!isTrivialPin(pin)) return pin;
    }
    return '4829';
  }

  function toIterableList(source) {
    if (!source) return [];
    if (source instanceof Map) return [...source.values()];
    if (Array.isArray(source)) return source;
    if (typeof source[Symbol.iterator] === 'function') return [...source];
    if (typeof source === 'object') return Object.values(source);
    return [];
  }

  /**
   * Builds the lean `docShareMeta/roster` document and the append-only `docShareMeta/pins` registry.
   * - Preserves existing 4-digit PINs permanently in `pinsPayload.pins` (never deletes departed IDs).
   * - Generates a non-trivial random 4-digit PIN for newly added student IDs.
   * - Refreshes active students, homeroom class (`cls`), grade, and study groups in `payload`.
   */
  function buildRosterSyncPayload({ trainees, groups, classNicknames = null, existingRoster = null, existingPins = null, now = Date.now(), randomFn } = {}) {
    const existingStudents = (existingRoster && existingRoster.students && typeof existingRoster.students === 'object')
      ? existingRoster.students
      : {};

    // Seed append-only PIN map from existingPins (docShareMeta/pins) and backfill from existingRoster
    const nextPins = {};
    const rawPinMap = (existingPins && existingPins.pins && typeof existingPins.pins === 'object')
      ? existingPins.pins
      : (existingPins && typeof existingPins === 'object' && !Array.isArray(existingPins) ? existingPins : {});
    for (const [sid, pin] of Object.entries(rawPinMap)) {
      if (typeof pin === 'string' && /^\d{4}$/.test(pin)) nextPins[sid] = pin;
    }
    for (const [sid, stu] of Object.entries(existingStudents)) {
      if (!nextPins[sid] && stu && typeof stu.pin === 'string' && /^\d{4}$/.test(stu.pin)) {
        nextPins[sid] = stu.pin;
      }
    }

    const traineeList = toIterableList(trainees);
    const groupList = toIterableList(groups);

    const groupsBySid = new Map();
    const allGroupsSet = new Set();

    for (const g of groupList) {
      if (!g) continue;
      const label = String(g.name || g.subject || g.groupId || '').trim();
      if (!label) continue;
      const memberSource = g.inFile === false ? (g.gradeMembers || g.members) : (g.members || g.gradeMembers);
      const members = toIterableList(memberSource);
      let hasActiveMember = false;
      for (const rawSid of members) {
        const sid = String(rawSid ?? '').trim();
        if (!sid) continue;
        hasActiveMember = true;
        if (!groupsBySid.has(sid)) groupsBySid.set(sid, new Set());
        groupsBySid.get(sid).add(label);
      }
      if (hasActiveMember) allGroupsSet.add(label);
    }

    const students = {};
    const activeGroupsSet = new Set();
    let preservedPins = 0;
    let generatedPins = 0;

    for (const t of traineeList) {
      if (!t) continue;
      const sid = String(t.sid || t.tz || '').trim();
      if (!sid) continue;

      let pin;
      if (nextPins[sid] && /^\d{4}$/.test(nextPins[sid])) {
        pin = nextPins[sid];
        preservedPins++;
      } else {
        pin = generateStudentPin(randomFn);
        nextPins[sid] = pin;
        generatedPins++;
      }

      const studentGroups = groupsBySid.has(sid)
        ? [...groupsBySid.get(sid)].sort(naturalCompare)
        : [];
      for (const grpName of studentGroups) activeGroupsSet.add(grpName);

      let firstName = String(t.firstName || '').trim();
      let lastName = String(t.lastName || '').trim();
      if (!firstName && !lastName && t.name) {
        const parts = String(t.name).trim().split(/\s+/);
        firstName = parts[0] || '';
        lastName = parts.slice(1).join(' ');
      }

      students[sid] = {
        firstName,
        lastName,
        cls: String(t.cls || t.classKey || t.homeroom || '').trim(),
        grade: String(t.grade || t.gradeKey || '').trim(),
        groups: studentGroups,
        pin
      };
    }

    const sortedGroups = [...activeGroupsSet].sort(naturalCompare);

    const activeClassesSet = new Set();
    for (const s of Object.values(students)) {
      if (s.cls) activeClassesSet.add(s.cls);
    }
    const cleanNicknames = {};
    const rawNicknames = (classNicknames && typeof classNicknames === 'object' && !Array.isArray(classNicknames))
      ? classNicknames
      : {};
    for (const cls of activeClassesSet) {
      const nick = String(rawNicknames[cls] || '').trim();
      if (nick && nick !== cls) cleanNicknames[cls] = nick;
    }

    return {
      payload: {
        updatedAt: now,
        students,
        groups: sortedGroups,
        classNicknames: cleanNicknames
      },
      pinsPayload: {
        updatedAt: now,
        pins: nextPins
      },
      stats: {
        totalStudents: Object.keys(students).length,
        totalGroups: sortedGroups.length,
        totalStoredPins: Object.keys(nextPins).length,
        preservedPins,
        generatedPins
      }
    };
  }

  function formatClassLabel(cls, classNicknames) {
    const raw = String(cls ?? '').trim();
    if (!raw) return '';
    const nick = (classNicknames && typeof classNicknames === 'object')
      ? String(classNicknames[raw] || '').trim()
      : '';
    return nick && nick !== raw ? nick : raw;
  }

  const GRADE_ORDER = { 'ז': 7, 'ח': 8, 'ט': 9, 'י': 10, 'יא': 11, 'יב': 12 };

  function classSortRank(cls) {
    const clean = String(cls ?? '').replace(/["״׳']/g, '').trim();
    const m = clean.match(/^(יב|יא|[זחטי])\s*(\d+)?/);
    if (!m) return { g: 99, n: 999, raw: clean };
    return { g: GRADE_ORDER[m[1]] || 99, n: m[2] ? Number(m[2]) : 0, raw: clean };
  }

  function compareClasses(a, b) {
    const ra = classSortRank(a);
    const rb = classSortRank(b);
    if (ra.g !== rb.g) return ra.g - rb.g;
    if (ra.n !== rb.n) return ra.n - rb.n;
    return naturalCompare(a, b);
  }

  /**
   * Formats a Mashov study group name with EVERY participating homeroom class's
   * animal nickname (never abbreviating to first-last) and strips Mashov class
   * ranges (e.g. "י1-י3", "ט' ט1-יב4") and trailing bracketed IDs ("[9]", "[2521]").
   */
  function formatGroupLabelWithAnimals(groupName, rosterStudents, classNicknames) {
    const raw = String(groupName ?? '').trim();
    if (!raw) return '';

    // 1. Collect all participating homeroom classes from rosterStudents
    const studentList = toIterableList(rosterStudents);
    const classSet = new Set();
    for (const s of studentList) {
      if (!s || !Array.isArray(s.groups)) continue;
      if (s.groups.includes(raw) && s.cls) {
        classSet.add(String(s.cls).trim());
      }
    }
    const sortedClasses = [...classSet].sort(compareClasses);
    const classLabels = sortedClasses.map(cls => formatClassLabel(cls, classNicknames));

    // 2. Strip trailing Mashov ID/count like [6] or [2521]
    const noId = raw.replace(/\s*\[\s*\d+\s*\]\s*$/, '').trim();

    // 3. Locate and remove Mashov class-range token (e.g. "י1-י3", "י 1", "ט' ט1-יב4", "יא1-יא3")
    const rangeRe = /(?:^|\s)(?:(?:י["״׳']?[אב]|[זחטי]["״׳']?)\s+)?(?:י["״׳']?[אב]|[זחטי])\s*\d{1,2}(?:\s*[-–—]\s*(?:י["״׳']?[אב]|[זחטי])\s*\d{1,2})*(?=\s|$)/;
    const match = noId.match(rangeRe);
    let subjectPart = noId;
    let teacherPart = '';
    if (match && typeof match.index === 'number') {
      subjectPart = noId.slice(0, match.index).trim().replace(/[-–—·]+$/, '').trim();
      teacherPart = noId.slice(match.index + match[0].length).trim().replace(/^[-–—·]+/, '').trim();
    }

    const parts = [];
    if (subjectPart) parts.push(subjectPart);
    if (classLabels.length) parts.push(classLabels.join(', '));
    if (teacherPart) parts.push(teacherPart);

    return parts.join(' · ') || noId || raw;
  }

  function normalizeSearchText(value) {
    return String(value ?? '')
      .toLowerCase()
      .replace(/["'״׳`]/g, '')
      .replace(/[-–—·/,()[\]]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Filters group options ({ value, label, searchText }) by space-separated tokens
   * in any order, forgiving Hebrew quotes/dashes and extra spaces.
   */
  function filterGroupOptions(options, query) {
    const list = Array.isArray(options) ? [...options] : [];
    const sorted = list.sort((a, b) => naturalCompare(a?.label || a?.value || '', b?.label || b?.value || ''));
    const normQuery = normalizeSearchText(query);
    if (!normQuery) return sorted;
    const tokens = normQuery.split(' ').filter(Boolean);
    return sorted.filter(opt => {
      const hay = normalizeSearchText(opt?.searchText || `${opt?.label || ''} ${opt?.value || ''}`);
      return tokens.every(tok => hay.includes(tok));
    });
  }

  /**
   * Deterministic canonical fingerprint of a `docShareMeta/roster` payload
   * (ignores `updatedAt` so identical roster/groups/nicknames/PINs skip redundant writes).
   */
  function computeRosterFingerprint(rosterPayload) {
    if (!rosterPayload || typeof rosterPayload !== 'object') return '';
    const studentsObj = rosterPayload.students && typeof rosterPayload.students === 'object'
      ? rosterPayload.students
      : {};
    const sortedStudents = Object.keys(studentsObj).sort().map(sid => {
      const s = studentsObj[sid] || {};
      const groups = Array.isArray(s.groups) ? [...s.groups].sort(naturalCompare) : [];
      return [
        sid,
        String(s.firstName || ''),
        String(s.lastName || ''),
        String(s.cls || ''),
        String(s.grade || ''),
        String(s.pin || ''),
        groups
      ];
    });
    const sortedGroups = Array.isArray(rosterPayload.groups)
      ? [...rosterPayload.groups].sort(naturalCompare)
      : [];
    const nickObj = rosterPayload.classNicknames && typeof rosterPayload.classNicknames === 'object'
      ? rosterPayload.classNicknames
      : {};
    const sortedNicks = Object.keys(nickObj).sort().map(k => [k, String(nickObj[k] || '')]);
    return JSON.stringify({ students: sortedStudents, groups: sortedGroups, classNicknames: sortedNicks });
  }

  /**
   * Pure gatekeeper for automatic quiet DocShare roster sync after Mashov imports.
   * Enforces: authorized user, non-empty roster, >30% Anti-Wipe drop guard, and real-change fingerprint check.
   */
  function evaluateDocShareAutoSync({
    authorized = false,
    studentCount = 0,
    existingRoster = null,
    nextPayload = null,
    antiWipeThreshold = 0.30
  } = {}) {
    const existingCount = existingRoster && existingRoster.students && typeof existingRoster.students === 'object'
      ? Object.keys(existingRoster.students).length
      : 0;
    const nextCount = Number.isFinite(Number(studentCount)) ? Number(studentCount) : 0;

    if (!authorized) {
      return { action: 'skip', reason: 'unauthorized', existingCount, nextCount, dropRatio: 0 };
    }
    if (nextCount <= 0) {
      return { action: 'skip', reason: 'empty_roster', existingCount, nextCount, dropRatio: 0 };
    }
    if (existingCount > 0 && nextCount < existingCount) {
      const dropRatio = (existingCount - nextCount) / existingCount;
      if (dropRatio > antiWipeThreshold) {
        return { action: 'anti_wipe', reason: 'anti_wipe_drop', existingCount, nextCount, dropRatio };
      }
    }
    if (existingRoster && nextPayload && computeRosterFingerprint(existingRoster) === computeRosterFingerprint(nextPayload)) {
      return { action: 'skip', reason: 'unchanged', existingCount, nextCount, dropRatio: 0 };
    }
    return {
      action: 'sync',
      reason: 'changed',
      existingCount,
      nextCount,
      dropRatio: existingCount > 0 && nextCount < existingCount ? (existingCount - nextCount) / existingCount : 0
    };
  }

  /**
   * Pure gatekeeper for automatic quiet Accommodations Portal sync after Mashov imports.
   * Never overwrites when accommodations are unloaded/empty, when roster is empty, or during resetForNewYear.
   */
  function evaluateAccommodationsAutoSync({
    authorized = false,
    isReset = false,
    studentCount = 0,
    accommodationsState = null
  } = {}) {
    if (isReset) return { shouldSync: false, reason: 'new_year_reset' };
    if (!authorized) return { shouldSync: false, reason: 'unauthorized' };
    if (!Number.isFinite(Number(studentCount)) || Number(studentCount) <= 0) {
      return { shouldSync: false, reason: 'empty_roster' };
    }
    if (!accommodationsState || accommodationsState.configured !== true) {
      return { shouldSync: false, reason: 'accommodations_not_configured' };
    }
    if (!Array.isArray(accommodationsState.rows) || accommodationsState.rows.length === 0) {
      return { shouldSync: false, reason: 'accommodations_empty' };
    }
    return { shouldSync: true, reason: 'ok' };
  }

  function formatDateDDMMYY(ts) {
    const n = Number(ts);
    const d = Number.isFinite(n) && n > 0 ? new Date(n) : new Date();
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yy = String(d.getFullYear()).slice(-2);
    return `${dd}.${mm}.${yy}`;
  }

  function formatDateTime(ts) {
    const n = Number(ts);
    if (!Number.isFinite(n) || n <= 0) return '';
    const d = new Date(n);
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yy = String(d.getFullYear()).slice(-2);
    const hh = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    return `${dd}.${mm}.${yy} ${hh}:${min}`;
  }

  function studentDisplayName(student, lastFirst = false) {
    if (!student) return '';
    const first = String(student.firstName || '').trim();
    const last = String(student.lastName || '').trim();
    if (lastFirst) return `${last} ${first}`.trim();
    return `${first} ${last}`.trim();
  }

  const api = {
    ORG_DOMAIN,
    naturalCompare,
    escapeHtml,
    isOrgEmail,
    isTrivialPin,
    generateStudentPin,
    buildRosterSyncPayload,
    formatClassLabel,
    formatGroupLabelWithAnimals,
    filterGroupOptions,
    computeRosterFingerprint,
    evaluateDocShareAutoSync,
    evaluateAccommodationsAutoSync,
    formatDateDDMMYY,
    formatDateTime,
    studentDisplayName
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.DocShareCore = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
