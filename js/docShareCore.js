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
