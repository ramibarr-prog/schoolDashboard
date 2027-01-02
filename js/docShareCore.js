(function (root) {
  'use strict';

  const ORG_DOMAIN = 'edu-haifa.org.il';
  const ROSTER_SCHEMA_VERSION = 2;
  const DS_KEY_RE = /^ds_[0-9a-z]{8,32}$/i;
  const heCollator = typeof Intl !== 'undefined' && Intl.Collator
    ? new Intl.Collator('he', { numeric: true, sensitivity: 'base' })
    : null;

  function isDocShareKey(key) {
    return typeof key === 'string' && DS_KEY_RE.test(key);
  }

  function randomHex16() {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(8);
      crypto.getRandomValues(bytes);
      let out = '';
      for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
      return out;
    }
    if (typeof require === 'function') {
      try {
        return require('crypto').randomBytes(8).toString('hex');
      } catch {
        // Fallback below
      }
    }
    let out = '';
    for (let i = 0; i < 16; i++) out += Math.floor(Math.random() * 16).toString(16);
    return out;
  }

  function generateDocShareKey(usedKeys = null, keyGenFn = null) {
    const blocked = usedKeys instanceof Set ? usedKeys : null;
    for (let attempt = 0; attempt < 200; attempt++) {
      const candidate = typeof keyGenFn === 'function'
        ? String(keyGenFn(blocked) || '').trim()
        : ('ds_' + randomHex16());
      if (isDocShareKey(candidate) && (!blocked || !blocked.has(candidate))) {
        return candidate;
      }
    }
    return 'ds_' + randomHex16() + randomHex16().slice(0, 4);
  }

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

  function generateStudentPin(randomFn, forbiddenPins = null) {
    const blocked = forbiddenPins instanceof Set ? forbiddenPins : null;
    for (let attempt = 0; attempt < 400; attempt++) {
      const n = typeof randomFn === 'function'
        ? Math.floor(Math.abs(Number(randomFn())) * 10000) % 10000
        : defaultRandomInt(10000);
      const pin = String(n).padStart(4, '0');
      if (!isTrivialPin(pin) && (!blocked || !blocked.has(pin))) return pin;
    }
    for (let fallback = 1024; fallback < 9999; fallback++) {
      const pin = String(fallback).padStart(4, '0');
      if (!isTrivialPin(pin) && (!blocked || !blocked.has(pin))) return pin;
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
   * Builds the lean `docShareMeta/roster` document (schemaVersion 2), the append-only
   * `docShareMeta/pins` registry, and the admin-only `docShareMeta/idMap` mapping.
   * - Every external document (`roster`, `pins`) is keyed ONLY by opaque random `dsKey`
   *   (`ds_<16 hex>`), never exposing student ID numbers (`sid`/`tz`).
   * - Preserves existing 4-digit PINs permanently (including transparent 1:1 migration
   *   from legacy `sid`-keyed `pins`/`roster` documents).
   * - Generates a non-trivial random 4-digit PIN for newly added students.
   */
  function buildRosterSyncPayload({ trainees, groups, classNicknames = null, existingRoster = null, existingPins = null, existingIdMap = null, now = Date.now(), randomFn, keyGenFn } = {}) {
    const existingStudents = (existingRoster && existingRoster.students && typeof existingRoster.students === 'object')
      ? existingRoster.students
      : {};

    // Seed sid -> dsKey mapping from docShareMeta/idMap
    const nextSidToKey = {};
    const usedKeys = new Set();
    const rawIdMap = (existingIdMap && existingIdMap.sidToKey && typeof existingIdMap.sidToKey === 'object')
      ? existingIdMap.sidToKey
      : (existingIdMap && typeof existingIdMap === 'object' && !Array.isArray(existingIdMap) && !existingIdMap.updatedAt
        ? existingIdMap
        : {});
    for (const [rawSid, rawKey] of Object.entries(rawIdMap)) {
      const sid = String(rawSid ?? '').trim();
      const key = String(rawKey ?? '').trim();
      if (!sid || !isDocShareKey(key)) continue;
      nextSidToKey[sid] = key;
      usedKeys.add(key);
    }

    const ensureKeyForSid = sid => {
      if (nextSidToKey[sid] && isDocShareKey(nextSidToKey[sid])) return nextSidToKey[sid];
      const key = generateDocShareKey(usedKeys, keyGenFn);
      usedKeys.add(key);
      nextSidToKey[sid] = key;
      return key;
    };

    // Seed append-only PIN map keyed ONLY by dsKey.
    // Pass 1: already-migrated dsKey entries take precedence.
    // Pass 2: one-time migration fallback from legacy sid keys in pins / roster.
    const nextPins = {};
    const rawPinMap = (existingPins && existingPins.pins && typeof existingPins.pins === 'object')
      ? existingPins.pins
      : (existingPins && typeof existingPins === 'object' && !Array.isArray(existingPins) ? existingPins : {});

    for (const [k, pin] of Object.entries(rawPinMap)) {
      if (isDocShareKey(k) && typeof pin === 'string' && /^\d{4}$/.test(pin)) {
        nextPins[k] = pin;
        usedKeys.add(k);
      }
    }
    for (const [k, pin] of Object.entries(rawPinMap)) {
      if (isDocShareKey(k)) continue;
      const sid = String(k ?? '').trim();
      if (!sid || typeof pin !== 'string' || !/^\d{4}$/.test(pin)) continue;
      const dsKey = ensureKeyForSid(sid);
      if (!nextPins[dsKey]) nextPins[dsKey] = pin;
    }

    for (const [k, stu] of Object.entries(existingStudents)) {
      if (!isDocShareKey(k) || !stu || typeof stu.pin !== 'string' || !/^\d{4}$/.test(stu.pin)) continue;
      if (!nextPins[k]) nextPins[k] = stu.pin;
      usedKeys.add(k);
    }
    for (const [k, stu] of Object.entries(existingStudents)) {
      if (isDocShareKey(k) || !stu || typeof stu.pin !== 'string' || !/^\d{4}$/.test(stu.pin)) continue;
      const sid = String(k ?? '').trim();
      if (!sid) continue;
      const dsKey = ensureKeyForSid(sid);
      if (!nextPins[dsKey]) nextPins[dsKey] = stu.pin;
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

    // Pre-collect active trainees and seed used PINs by class & full name from preserved PINs
    const prepared = [];
    const pinsByClass = new Map();
    const pinsByName = new Map();
    const recordPin = (cls, nameKey, pin) => {
      if (cls) {
        if (!pinsByClass.has(cls)) pinsByClass.set(cls, new Set());
        pinsByClass.get(cls).add(pin);
      }
      if (nameKey) {
        if (!pinsByName.has(nameKey)) pinsByName.set(nameKey, new Set());
        pinsByName.get(nameKey).add(pin);
      }
    };

    for (const t of traineeList) {
      if (!t) continue;
      const sid = String(t.sid || t.tz || '').trim();
      if (!sid) continue;

      const dsKey = ensureKeyForSid(sid);

      let firstName = String(t.firstName || '').trim();
      let lastName = String(t.lastName || '').trim();
      if (!firstName && !lastName && t.name) {
        const parts = String(t.name).trim().split(/\s+/);
        firstName = parts[0] || '';
        lastName = parts.slice(1).join(' ');
      }
      const cls = String(t.cls || t.classKey || t.homeroom || '').trim();
      const grade = String(t.grade || t.gradeKey || '').trim();
      const nameKey = normalizeSearchText(`${firstName} ${lastName}`);
      const existingPin = nextPins[dsKey] && /^\d{4}$/.test(nextPins[dsKey]) ? nextPins[dsKey] : '';
      if (existingPin) recordPin(cls, nameKey, existingPin);
      prepared.push({ sid, dsKey, firstName, lastName, cls, grade, nameKey, existingPin });
    }

    for (const p of prepared) {
      let pin = p.existingPin;
      if (pin) {
        preservedPins++;
      } else {
        const forbidden = new Set();
        const clsPins = pinsByClass.get(p.cls);
        if (clsPins) for (const v of clsPins) forbidden.add(v);
        const namePins = pinsByName.get(p.nameKey);
        if (namePins) for (const v of namePins) forbidden.add(v);
        pin = generateStudentPin(randomFn, forbidden);
        nextPins[p.dsKey] = pin;
        recordPin(p.cls, p.nameKey, pin);
        generatedPins++;
      }

      const studentGroups = groupsBySid.has(p.sid)
        ? [...groupsBySid.get(p.sid)].sort(naturalCompare)
        : [];
      for (const grpName of studentGroups) activeGroupsSet.add(grpName);

      students[p.dsKey] = {
        firstName: p.firstName,
        lastName: p.lastName,
        cls: p.cls,
        grade: p.grade,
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
        schemaVersion: ROSTER_SCHEMA_VERSION,
        updatedAt: now,
        students,
        groups: sortedGroups,
        classNicknames: cleanNicknames
      },
      pinsPayload: {
        updatedAt: now,
        pins: nextPins
      },
      idMapPayload: {
        updatedAt: now,
        sidToKey: nextSidToKey
      },
      stats: {
        totalStudents: Object.keys(students).length,
        totalGroups: sortedGroups.length,
        totalStoredPins: Object.keys(nextPins).length,
        totalMappedIds: Object.keys(nextSidToKey).length,
        preservedPins,
        generatedPins
      }
    };
  }

  /**
   * Idempotently migrates an assignment's `copies` map from legacy `sid` keys to opaque `dsKey` keys.
   */
  function migrateAssignmentCopies(copies, sidToKey) {
    if (!copies || typeof copies !== 'object' || Array.isArray(copies)) {
      return { changed: false, copies: {} };
    }
    const map = (sidToKey && typeof sidToKey === 'object') ? sidToKey : {};
    const nextCopies = {};
    let changed = false;

    for (const [k, val] of Object.entries(copies)) {
      if (!val || typeof val !== 'object') continue;
      if (isDocShareKey(k)) nextCopies[k] = val;
    }
    for (const [k, val] of Object.entries(copies)) {
      if (!val || typeof val !== 'object' || isDocShareKey(k)) continue;
      const mapped = map[k];
      if (mapped && isDocShareKey(mapped)) {
        changed = true;
        if (!nextCopies[mapped]) nextCopies[mapped] = val;
      } else {
        nextCopies[k] = val;
      }
    }
    return { changed, copies: nextCopies };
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
  const classRankCache = new Map();

  function classSortRank(cls) {
    const key = String(cls ?? '');
    let cached = classRankCache.get(key);
    if (cached) return cached;
    const clean = key.replace(/["״׳']/g, '').trim();
    const m = clean.match(/^(יב|יא|[זחטי])\s*(\d+)?/);
    cached = m
      ? { g: GRADE_ORDER[m[1]] || 99, n: m[2] ? Number(m[2]) : 0, raw: clean }
      : { g: 99, n: 999, raw: clean };
    if (classRankCache.size < 500) classRankCache.set(key, cached);
    return cached;
  }

  function compareClasses(a, b) {
    const ra = classSortRank(a);
    const rb = classSortRank(b);
    if (ra.g !== rb.g) return ra.g - rb.g;
    if (ra.n !== rb.n) return ra.n - rb.n;
    return naturalCompare(a, b);
  }

  const MASHOV_RANGE_RE = /(?:^|\s)(?:(?:י["״׳']?[אב]|[זחטי]["״׳']?)\s+)?(?:י["״׳']?[אב]|[זחטי])\s*\d{1,2}(?:\s*[-–—]\s*(?:י["״׳']?[אב]|[זחטי])\s*\d{1,2})*(?=\s|$)/;
  const TRAILING_ID_RE = /\s*\[\s*\d+\s*\]\s*$/;
  const TRIM_END_DASH_RE = /[-–—·]+$/;
  const TRIM_START_DASH_RE = /^[-–—·]+/;
  const NORM_QUOTES_RE = /["'״׳`]/g;
  const NORM_PUNCT_RE = /[-–—·/,()[\].;:!?]+/g;
  const NORM_WS_RE = /\s+/g;

  function parseGroupMeta(groupName) {
    const raw = String(groupName ?? '').trim();
    if (!raw) return { subject: '', teacher: '', cleanName: '' };
    const noId = raw.replace(TRAILING_ID_RE, '').trim();
    const match = noId.match(MASHOV_RANGE_RE);
    let subject = noId;
    let teacher = '';
    if (match && typeof match.index === 'number') {
      subject = noId.slice(0, match.index).trim().replace(TRIM_END_DASH_RE, '').trim();
      teacher = noId.slice(match.index + match[0].length).trim().replace(TRIM_START_DASH_RE, '').trim();
    }
    return { subject, teacher, cleanName: noId };
  }

  function extractGroupSubject(groupName) {
    return parseGroupMeta(groupName).subject;
  }

  function resolveGroupSubject(groupName) {
    return extractGroupSubject(groupName) || 'כללי';
  }

  function extractGroupTeacher(groupName) {
    return parseGroupMeta(groupName).teacher;
  }

  function formatGroupLabelFromClasses(groupName, classList, classNicknames) {
    const raw = String(groupName ?? '').trim();
    if (!raw) return '';

    let classLabelsStr = '';
    if (Array.isArray(classList) && classList.length) {
      const sortedClasses = classList.length > 1 ? [...classList].sort(compareClasses) : classList;
      classLabelsStr = sortedClasses.map(cls => formatClassLabel(cls, classNicknames)).join(', ');
    }

    const noId = raw.replace(TRAILING_ID_RE, '').trim();
    const match = noId.match(MASHOV_RANGE_RE);
    let subjectPart = noId;
    let teacherPart = '';
    if (match && typeof match.index === 'number') {
      subjectPart = noId.slice(0, match.index).trim().replace(TRIM_END_DASH_RE, '').trim();
      teacherPart = noId.slice(match.index + match[0].length).trim().replace(TRIM_START_DASH_RE, '').trim();
    }

    const parts = [];
    if (subjectPart) parts.push(subjectPart);
    if (classLabelsStr) parts.push(classLabelsStr);
    if (teacherPart) parts.push(teacherPart);

    return parts.join(' · ') || noId || raw;
  }

  /**
   * Formats a Mashov study group name with EVERY participating homeroom class's
   * animal nickname (never abbreviating to first-last) and strips Mashov class
   * ranges (e.g. "י1-י3", "ט' ט1-יב4") and trailing bracketed IDs ("[9]", "[2521]").
   */
  function formatGroupLabelWithAnimals(groupName, rosterStudents, classNicknames) {
    const raw = String(groupName ?? '').trim();
    if (!raw) return '';

    const studentList = toIterableList(rosterStudents);
    const classSet = new Set();
    for (const s of studentList) {
      if (!s || !Array.isArray(s.groups)) continue;
      if (s.groups.includes(raw) && s.cls) {
        classSet.add(String(s.cls).trim());
      }
    }
    return formatGroupLabelFromClasses(raw, [...classSet], classNicknames);
  }

  function normalizeSearchText(value) {
    return String(value ?? '')
      .toLowerCase()
      .replace(NORM_QUOTES_RE, '')
      .replace(NORM_PUNCT_RE, ' ')
      .replace(NORM_WS_RE, ' ')
      .trim();
  }

  function normalizeTeacherNameTokens(name) {
    const norm = normalizeSearchText(name);
    return norm ? norm.split(' ').filter(Boolean) : [];
  }

  /**
   * Order-independent Hebrew/Latin teacher name comparison
   * (e.g. "רמי בר" matches "בר רמי", ignoring extra spaces/punctuation).
   */
  function teacherNamesMatch(teacherName, candidateText) {
    const tTokens = normalizeTeacherNameTokens(teacherName);
    const cTokens = normalizeTeacherNameTokens(candidateText);
    if (!tTokens.length || !cTokens.length) return false;
    const cSet = new Set(cTokens);
    const tSet = new Set(tTokens);
    if (tTokens.length === 1) {
      return cTokens.length === 1 && cTokens[0] === tTokens[0];
    }
    if (tTokens.every(tok => cSet.has(tok))) return true;
    if (cTokens.length >= 2 && cTokens.every(tok => tSet.has(tok))) return true;
    return false;
  }

  /**
   * Filters study group options to "my groups" for the signed-in teacher
   * using (1) order-independent displayName match against group teacher metadata,
   * and (2) groups previously distributed to (Firestore assignments + localStorage).
   * Falls back to all groups when no match is found so the teacher is never stuck.
   */
  function filterTeacherGroups({ groupOptions = [], teacherName = '', pastTargets = [], savedGroups = [] } = {}) {
    const list = Array.isArray(groupOptions) ? groupOptions : [];
    const knownRaw = new Set();
    const knownNorm = new Set();
    for (const src of [pastTargets, savedGroups]) {
      for (const item of toIterableList(src)) {
        const s = String(item ?? '').trim();
        if (!s) continue;
        knownRaw.add(s);
        const norm = normalizeSearchText(s);
        if (norm) knownNorm.add(norm);
      }
    }

    const teacherTokens = normalizeTeacherNameTokens(teacherName);
    const matched = [];

    for (let i = 0; i < list.length; i++) {
      const opt = list[i];
      if (!opt) continue;
      const val = String(opt.value || '').trim();
      const lbl = String(opt.label || '').trim();
      const valNorm = normalizeSearchText(val);
      const lblNorm = typeof opt.labelNorm === 'string' ? opt.labelNorm : normalizeSearchText(lbl);

      const isKnown = (val && knownRaw.has(val))
        || (lbl && knownRaw.has(lbl))
        || (valNorm && knownNorm.has(valNorm))
        || (lblNorm && knownNorm.has(lblNorm));

      let isNameMatch = false;
      if (!isKnown && teacherTokens.length > 0) {
        const explicitTeacher = String(opt.teacher || extractGroupTeacher(val) || '').trim();
        if (explicitTeacher) {
          isNameMatch = teacherNamesMatch(teacherName, explicitTeacher);
        } else if (teacherTokens.length >= 2) {
          const hayTokens = new Set(normalizeTeacherNameTokens(`${val} ${lbl}`));
          isNameMatch = teacherTokens.every(tok => hayTokens.has(tok));
        }
      }

      if (isKnown || isNameMatch) {
        matched.push(opt);
      }
    }

    return {
      matched,
      hasMatches: matched.length > 0,
      visible: matched.length > 0 ? matched : list
    };
  }

  function formatDrawerCount(count) {
    const n = Math.max(0, Number(count) || 0);
    return n === 1 ? 'מגירה אחת' : `${n} מגירות`;
  }

  function formatStudentCount(count) {
    const n = Math.max(0, Number(count) || 0);
    return n === 1 ? 'חניך אחד' : `${n} חניכים`;
  }

  function formatCopyCount(count) {
    const n = Math.max(0, Number(count) || 0);
    return n === 1 ? 'עותק אחד' : `${n} עותקים`;
  }

  function formatSelectedStudentsLabel(selectedCount, totalCount) {
    const sel = Math.max(0, Number(selectedCount) || 0);
    const tot = Math.max(0, Number(totalCount) || 0);
    if (tot > 0 && sel >= tot) return `כל הקבוצה (${tot})`;
    if (sel === 1) return `חניך אחד מתוך ${tot}`;
    return `נבחרו ${sel} מתוך ${tot}`;
  }

  function formatDistributionSuccessToast(title, count) {
    const cleanTitle = String(title || '').trim();
    const n = Math.max(0, Number(count) || 0);
    if (n === 1) return `הדף "${cleanTitle}" הונח במגירה אחת`;
    return `הדף "${cleanTitle}" הונח ב-${n} מגירות`;
  }

  function parseTimestampMs(value) {
    if (value == null || value === '') return NaN;
    if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : NaN;
    const ms = Date.parse(String(value));
    return Number.isFinite(ms) ? ms : NaN;
  }

  /**
   * Determines whether a student's Drive copy was edited after creation/distribution.
   * A file is considered edited when `modifiedTime` is strictly more than 15 seconds
   * after `baselineModifiedTime` (if stored at distribution) or `createdTime`.
   */
  function detectCopyEditStatus(fileMeta, baselineModifiedTime = null, thresholdMs = 15000) {
    const modMs = parseTimestampMs(fileMeta && fileMeta.modifiedTime);
    if (!Number.isFinite(modMs)) {
      return { edited: false, modifiedAt: null, statusLabel: 'לא בוצעה עריכה' };
    }
    const baseOverride = parseTimestampMs(baselineModifiedTime);
    const baseMs = Number.isFinite(baseOverride)
      ? baseOverride
      : parseTimestampMs(fileMeta && fileMeta.createdTime);
    if (!Number.isFinite(baseMs)) {
      return { edited: false, modifiedAt: modMs, statusLabel: 'לא בוצעה עריכה' };
    }
    const edited = (modMs - baseMs) > thresholdMs;
    return {
      edited,
      modifiedAt: modMs,
      statusLabel: edited ? 'בוצעה עריכה' : 'לא בוצעה עריכה'
    };
  }

  function formatTimeHHMM(ts) {
    const ms = parseTimestampMs(ts);
    if (!Number.isFinite(ms)) return '';
    const d = new Date(ms);
    const hh = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    return `${hh}:${min}`;
  }

  /**
   * One-time O(S) indexing of `docShareMeta/roster` for instant O(1) lookups
   * and <5ms search even at 1,000+ students and 700+ groups.
   */
  function buildDocShareIndexes(roster) {
    const studentsMap = (roster && roster.students && typeof roster.students === 'object') ? roster.students : {};
    const classNicknames = (roster && roster.classNicknames && typeof roster.classNicknames === 'object') ? roster.classNicknames : {};
    const declaredGroups = Array.isArray(roster?.groups) ? roster.groups : [];

    const studentsByGroup = new Map();
    const studentsByClass = new Map();
    const classesByGroup = new Map();
    const allStudents = [];
    const pinSearchItems = [];

    for (const g of declaredGroups) {
      const name = String(g ?? '').trim();
      if (!name) continue;
      if (!studentsByGroup.has(name)) studentsByGroup.set(name, []);
      if (!classesByGroup.has(name)) classesByGroup.set(name, new Set());
    }

    for (const [dsKey, rawStudent] of Object.entries(studentsMap)) {
      if (!rawStudent || typeof rawStudent !== 'object') continue;
      const student = Object.assign({ dsKey }, rawStudent);
      allStudents.push(student);

      const cls = String(student.cls || '').trim();
      const clsLabel = cls ? formatClassLabel(cls, classNicknames) : '';
      if (cls) {
        if (!studentsByClass.has(cls)) studentsByClass.set(cls, []);
        studentsByClass.get(cls).push(student);
      }

      if (Array.isArray(student.groups)) {
        for (const rawGrp of student.groups) {
          const grp = String(rawGrp ?? '').trim();
          if (!grp) continue;
          if (!studentsByGroup.has(grp)) studentsByGroup.set(grp, []);
          studentsByGroup.get(grp).push(student);
          if (cls) {
            if (!classesByGroup.has(grp)) classesByGroup.set(grp, new Set());
            classesByGroup.get(grp).add(cls);
          }
        }
      }

      const displayName = studentDisplayName(student);
      const revName = studentDisplayName(student, true);
      pinSearchItems.push({
        dsKey,
        firstName: student.firstName || '',
        lastName: student.lastName || '',
        cls,
        clsLabel,
        displayName,
        pin: student.pin || '',
        searchNorm: normalizeSearchText(`${displayName} ${revName} ${cls} ${clsLabel}`)
      });
    }

    const dupNames = duplicateFullNamesSet(allStudents);
    for (const item of pinSearchItems) {
      item.displayName = studentTeacherLabel(item, dupNames);
    }

    const cmpStudent = (a, b) => naturalCompare(a.firstName, b.firstName) || naturalCompare(a.lastName, b.lastName);
    for (const list of studentsByClass.values()) list.sort(cmpStudent);
    for (const list of studentsByGroup.values()) list.sort(cmpStudent);
    allStudents.sort((a, b) => compareClasses(a.cls, b.cls) || naturalCompare(a.lastName, b.lastName) || naturalCompare(a.firstName, b.firstName));
    pinSearchItems.sort((a, b) => compareClasses(a.cls, b.cls) || naturalCompare(a.lastName, b.lastName) || naturalCompare(a.firstName, b.firstName));

    const classes = [...studentsByClass.keys()].sort(compareClasses);
    const groupLabelByName = new Map();
    const groupOptions = [];

    for (const [grpName, members] of studentsByGroup.entries()) {
      const clsSet = classesByGroup.get(grpName);
      const label = formatGroupLabelFromClasses(grpName, clsSet ? [...clsSet] : [], classNicknames);
      groupLabelByName.set(grpName, label);
      const labelNorm = normalizeSearchText(label);
      const rawNorm = normalizeSearchText(grpName);
      groupOptions.push({
        value: grpName,
        label,
        count: members.length,
        labelNorm,
        searchNorm: rawNorm && rawNorm !== labelNorm ? `${labelNorm} ${rawNorm}` : labelNorm
      });
    }

    groupOptions.sort((a, b) => naturalCompare(a.label, b.label));

    return {
      classNicknames,
      classes,
      allStudents,
      duplicateNames: dupNames,
      studentsByGroup,
      studentsByClass,
      groupLabelByName,
      groupOptions,
      pinSearchItems
    };
  }

  /**
   * Fast filter for group options ({ value, label, searchNorm?, labelNorm?, searchText? }).
   * Uses pre-normalized `searchNorm` when available and ranks prefix matches first.
   */
  function filterGroupOptions(options, query) {
    const list = Array.isArray(options) ? options : [];
    const normQuery = normalizeSearchText(query);
    if (!normQuery) {
      // If options came from buildDocShareIndexes they are already sorted; otherwise preserve/sort cleanly
      if (list.length > 1 && !Object.prototype.hasOwnProperty.call(list[0] || {}, 'searchNorm')) {
        return [...list].sort((a, b) => naturalCompare(a?.label || a?.value || '', b?.label || b?.value || ''));
      }
      return list;
    }

    const tokens = normQuery.split(' ').filter(Boolean);
    const firstTok = tokens[0];
    const prefixMatches = [];
    const otherMatches = [];

    for (let i = 0; i < list.length; i++) {
      const opt = list[i];
      if (!opt) continue;
      const hay = typeof opt.searchNorm === 'string'
        ? opt.searchNorm
        : normalizeSearchText(opt.searchText || `${opt.label || ''} ${opt.value || ''}`);
      let allMatch = true;
      for (let t = 0; t < tokens.length; t++) {
        if (!hay.includes(tokens[t])) {
          allMatch = false;
          break;
        }
      }
      if (!allMatch) continue;
      const lblNorm = typeof opt.labelNorm === 'string' ? opt.labelNorm : hay;
      if (lblNorm.startsWith(normQuery) || lblNorm.startsWith(firstTok)) {
        prefixMatches.push(opt);
      } else {
        otherMatches.push(opt);
      }
    }

    return prefixMatches.length && otherMatches.length
      ? prefixMatches.concat(otherMatches)
      : (prefixMatches.length ? prefixMatches : otherMatches);
  }

  /**
   * Deterministic canonical fingerprint of a `docShareMeta/roster` payload
   * (ignores `updatedAt` so identical roster/groups/nicknames/PINs skip redundant writes).
   */
  function computeRosterFingerprint(rosterPayload) {
    if (!rosterPayload || typeof rosterPayload !== 'object') return '';
    const schemaVersion = Number(rosterPayload.schemaVersion) || 1;
    const studentsObj = rosterPayload.students && typeof rosterPayload.students === 'object'
      ? rosterPayload.students
      : {};
    const sortedStudents = Object.keys(studentsObj).sort().map(key => {
      const s = studentsObj[key] || {};
      const groups = Array.isArray(s.groups) ? [...s.groups].sort(naturalCompare) : [];
      return [
        key,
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
    return JSON.stringify({ schemaVersion, students: sortedStudents, groups: sortedGroups, classNicknames: sortedNicks });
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
    const ms = parseTimestampMs(ts);
    const d = Number.isFinite(ms) && ms > 0 ? new Date(ms) : new Date();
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

  function duplicateFullNamesSet(students) {
    const counts = new Map();
    for (const s of toIterableList(students)) {
      if (!s) continue;
      const key = normalizeSearchText(studentDisplayName(s));
      if (!key) continue;
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    const dups = new Set();
    for (const [k, count] of counts.entries()) {
      if (count > 1) dups.add(k);
    }
    return dups;
  }

  /**
   * Teacher-only display name: appends a short opaque suffix in parentheses ONLY when
   * another active student shares the exact same full name (never exposes ID numbers).
   */
  function studentTeacherLabel(student, dupNamesSet) {
    const base = studentDisplayName(student);
    if (!base) return '';
    if (dupNamesSet instanceof Set && dupNamesSet.has(normalizeSearchText(base))) {
      const rawKey = String(student?.dsKey || student?.key || '').trim();
      if (rawKey) {
        const suffix = rawKey.slice(-4).toUpperCase();
        if (suffix) return `${base} (${suffix})`;
      }
    }
    return base;
  }

  /**
   * Builds an alphabetically sorted (א-ב) list of group students with their 4-digit PINs
   * resolved by opaque `dsKey` (preferring `docShareMeta/pins`, falling back to student.pin,
   * and displaying '—' when missing). Never exposes student ID numbers (`sid`/`tz`).
   */
  function buildGroupPinsList(students, pinsMap = null, dupNamesSet = null) {
    const list = toIterableList(students);
    const pinLookup = (pinsMap && pinsMap.pins && typeof pinsMap.pins === 'object')
      ? pinsMap.pins
      : (pinsMap && typeof pinsMap === 'object' && !Array.isArray(pinsMap) ? pinsMap : {});
    const dups = dupNamesSet instanceof Set ? dupNamesSet : duplicateFullNamesSet(list);

    const rows = [];
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (!s || typeof s !== 'object') continue;
      const dsKey = String(s.dsKey || s.key || '').trim();
      const displayName = studentTeacherLabel(s, dups) || dsKey;
      const rawPin = (dsKey && typeof pinLookup[dsKey] === 'string' && /^\d{4}$/.test(pinLookup[dsKey]))
        ? pinLookup[dsKey]
        : (typeof s.pin === 'string' && /^\d{4}$/.test(s.pin) ? s.pin : '');
      rows.push({
        dsKey,
        displayName,
        pin: rawPin || '—'
      });
    }

    rows.sort((a, b) => naturalCompare(a.displayName, b.displayName));
    return rows;
  }

  const api = {
    ORG_DOMAIN,
    ROSTER_SCHEMA_VERSION,
    naturalCompare,
    escapeHtml,
    isOrgEmail,
    isDocShareKey,
    generateDocShareKey,
    isTrivialPin,
    generateStudentPin,
    buildRosterSyncPayload,
    migrateAssignmentCopies,
    formatClassLabel,
    formatGroupLabelWithAnimals,
    parseGroupMeta,
    extractGroupSubject,
    resolveGroupSubject,
    extractGroupTeacher,
    buildGroupPinsList,
    buildDocShareIndexes,
    normalizeSearchText,
    normalizeTeacherNameTokens,
    teacherNamesMatch,
    filterTeacherGroups,
    filterGroupOptions,
    formatDrawerCount,
    formatStudentCount,
    formatCopyCount,
    formatSelectedStudentsLabel,
    formatDistributionSuccessToast,
    detectCopyEditStatus,
    formatTimeHHMM,
    computeRosterFingerprint,
    evaluateDocShareAutoSync,
    evaluateAccommodationsAutoSync,
    formatDateDDMMYY,
    formatDateTime,
    studentDisplayName,
    duplicateFullNamesSet,
    studentTeacherLabel
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.DocShareCore = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
