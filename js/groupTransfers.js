/* Transfer data is derived only from raw Mashov roster/groups, never management overrides. */
const GroupTransfers = (() => {
  const text = value => String(value ?? '').trim();
  const DEFAULT_DIGEST = Object.freeze({
    deliveryMode: 'sheet_realtime',
    autoEmailEnabled: true,
    remindersEnabled: true,
    reminderWorkdays: 3,
    maxReminders: 3,
    requireNewerMashovImport: true
  });
  function normalizeDigest(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const clamp = (val, min, max, fallback) => {
      const n = Number(val);
      return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
    };
    const deliveryMode = src.deliveryMode === 'daily_email' ? 'daily_email' : 'sheet_realtime';
    return {
      deliveryMode,
      autoEmailEnabled: src.autoEmailEnabled !== false,
      remindersEnabled: src.remindersEnabled !== false,
      reminderWorkdays: clamp(src.reminderWorkdays, 1, 10, DEFAULT_DIGEST.reminderWorkdays),
      maxReminders: clamp(src.maxReminders, 1, 5, DEFAULT_DIGEST.maxReminders),
      requireNewerMashovImport: src.requireNewerMashovImport !== false
    };
  }
  function normalizeRequest(raw, id = '') {
    const base = raw && typeof raw === 'object' ? raw : {};
    const count = Number(base.reminderCount);
    return {
      ...base,
      ...(id ? { id } : {}),
      reminderCount: Number.isFinite(count) && count > 0 ? Math.floor(count) : 0,
      lastRemindedAt: base.lastRemindedAt ?? null
    };
  }
  function toIsoOrNull(value) {
    if (!value) return null;
    if (typeof value === 'string') {
      const parsed = Date.parse(value);
      return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
    }
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
      return new Date(value).toISOString();
    }
    if (typeof value?.toDate === 'function') {
      const d = value.toDate();
      return d instanceof Date && Number.isFinite(d.getTime()) ? d.toISOString() : null;
    }
    return null;
  }
  const subjectKey = value => Util.norm(value).toLocaleLowerCase()
    .replace(/\s+[1-5]\s*(?:יחל|יחידות)(?=\s|$)|\s+רמה\s*[1-5](?=\s|$)/g, '').trim();
  const OPAQUE_SID_RE = /^s[0-9a-f]{16}$/;
  const _tzToSid = new Map();
  const _sidToTz = new Map();

  function isOpaqueSid(value) {
    return typeof value === 'string' && OPAQUE_SID_RE.test(value);
  }

  // Legacy FNV-1a hash — used ONLY to decode/match pre-migration open requests, NEVER emitted to public portals.
  function legacyFnvSid(tz) {
    const value = Util.normId(tz);
    if (!value) return '';
    let a = 0x811c9dc5, b = 0x9e3779b9;
    for (let i = 0; i < value.length; i++) {
      a = Math.imul(a ^ value.charCodeAt(i), 0x01000193);
      b = Math.imul(b ^ value.charCodeAt(i), 0x01000193);
    }
    return 's' + (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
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
      } catch {}
    }
    let out = '';
    for (let i = 0; i < 16; i++) out += Math.floor(Math.random() * 16).toString(16);
    return out;
  }

  function generateOpaqueSid(usedKeys = null, forbiddenKey = '') {
    const blocked = usedKeys instanceof Set ? usedKeys : null;
    for (let attempt = 0; attempt < 200; attempt++) {
      const candidate = 's' + randomHex16();
      if (candidate === forbiddenKey) continue;
      if (!blocked || !blocked.has(candidate)) {
        if (blocked) blocked.add(candidate);
        return candidate;
      }
    }
    const fallback = 's' + randomHex16();
    if (blocked) blocked.add(fallback);
    return fallback;
  }

  function setTzMap(tzMap) {
    if (!tzMap || typeof tzMap !== 'object') return;
    for (const [k, rawTz] of Object.entries(tzMap)) {
      const tz = Util.normId(rawTz);
      if (!tz || !isOpaqueSid(k)) continue;
      _sidToTz.set(k, tz);
      // Prefer non-FNV-1a opaque keys as the active sid for a student
      if (k !== legacyFnvSid(tz)) {
        _tzToSid.set(tz, k);
      }
    }
  }

  function sid(tz) {
    const value = Util.normId(tz);
    if (!value) throw new Error('חסר מזהה חניך');
    const existing = _tzToSid.get(value);
    if (existing && isOpaqueSid(existing)) return existing;
    const allocated = generateOpaqueSid(new Set(_sidToTz.keys()), legacyFnvSid(value));
    _tzToSid.set(value, allocated);
    _sidToTz.set(allocated, value);
    return allocated;
  }
  function mobile(search = location.search, width = window.innerWidth) {
    const mode = new URLSearchParams(search).get('mode');
    return mode !== 'full' && mode !== 'homeroom' && (mode === 'transfer' || width <= 768);
  }
  const classCode = 'י(?:["״\'׳”“’‘`]*[אב])?["״\'׳”“’‘`]*\\s*-?\\s*\\d+';
  const classPattern = () => new RegExp(`(^|[^\\p{L}\\p{N}])(${classCode})(?:\\s*[-–—]\\s*(${classCode}|\\d+))?(?=$|[^\\p{L}\\p{N}])`, 'gu');
  const normalizeClassQuotes = value => text(value).replace(classPattern(), (match, prefix) =>
    prefix + Util.stripQuotes(match.slice(prefix.length)));
  const classNameFromRoster = key => typeof Config.getHomeroomDisplayName === 'function' ?
    Config.getHomeroomDisplayName(key) : key;
  function formatClassLabels(value, className = classNameFromRoster) {
    return normalizeClassQuotes(value).replace(classPattern(), (_, prefix, from, to) => {
      const source = Util.parseClass('', from);
      const target = to ? Util.parseClass(source.gradeKey, to) : null;
      const label = key => text(className(key)) || key;
      return prefix + label(source.classKey) + (target ? `–${label(target.classKey)}` : '');
    });
  }
  function removeLabelPart(value, part) {
    if (!Util.norm(part)) return value;
    const escape = character => character.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const phrase = Util.norm(part).split(' ').map(word =>
      [...word].map(escape).join('["\'״׳”“’‘`]*')).join('\\s+');
    return value.replace(new RegExp(`(^|[^\\p{L}\\p{N}])${phrase}(?=$|[^\\p{L}\\p{N}])`, 'giu'), '$1');
  }
  function formatGroupHumanLabel(group, { className = classNameFromRoster, includeTeacher = true } = {}) {
    const data = typeof group === 'string' ? { name: group } : group;
    const name = normalizeClassQuotes(data.displayLabel || data.name) || `קבוצה ${data.key}`;
    const segments = name.split(/[·•]/);
    const raw = segments.find(part => classPattern().test(part) || /\[\d+\]\s*$/.test(part));
    const parsed = raw ? Parser.parseGroupString(formatClassLabels(raw, key => key), { useConfiguredSubjects: false }) : {};
    const subject = text(data.subject || parsed.subject), teacher = text(data.teacher || parsed.teacher);
    const parts = [subject, ...segments.map(part => {
      const clean = part.replace(/\s*\[\d+\]\s*$/, '');
      return formatClassLabels(removeLabelPart(removeLabelPart(clean, subject), teacher), className)
        .replace(/\s+/g, ' ').replace(/^[\s·•,;]+|[\s·•,;]+$/g, '');
    }), includeTeacher ? teacher : ''];
    const seen = new Set();
    return parts.filter(part => {
      const key = Util.norm(part).toLocaleLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    }).join(' · ');
  }
  function buildGroupDisplayLabel(group) {
    return formatGroupHumanLabel(group);
  }
  const looseClassPattern = () => /(^|[^\p{L}\p{N}])(?:י(?:["״'׳”“’‘`]*[אב])?|ט)["״'׳”“’‘`]*\s*-?\s*\d+(?:\s*[-–—]\s*(?:(?:י(?:["״'׳”“’‘`]*[אב])?|ט)["״'׳”“’‘`]*\s*-?\s*\d+|\d+))?(?=$|[^\p{L}\p{N}])/gu;
  function extractGroupDescriptor(group, subject, teacher) {
    const raw = normalizeClassQuotes(group?.rawGroupName || group?.name || '')
      .replace(/\s*\[\d+\]\s*/g, ' ')
      .replace(/\(\s*\d+\s*[^)]*\)\s*$/g, ' ');
    let rest = removeLabelPart(removeLabelPart(raw, subject), teacher)
      .replace(looseClassPattern(), '$1')
      .replace(/[-–—]{1,}/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[\s·•,;]+|[\s·•,;]+$/g, '');
    const parts = [];
    if (rest && !Util.norm(subject).includes(Util.norm(rest))) parts.push(rest);
    const units = Number(group?.units);
    if (Number.isFinite(units) && units > 0 && !/יח["״'׳]?ל/.test(`${subject} ${rest}`)) {
      parts.push(`${units} יח"ל`);
    }
    return parts.join(' · ');
  }
  function summarizeGroupComposition(members) {
    if (!Array.isArray(members) || !members.length) return null;
    const byClass = new Map();
    const byGrade = new Map();
    let total = 0;
    for (const m of members) {
      if (!m) continue;
      total++;
      const classKey = text(m.classKey || m.homeroom || m.homeroomLabel || m.classLabel) || 'ללא כיתה';
      const label = text(m.classLabel || m.homeroomLabel) ||
        (m.classKey ? text(classNameFromRoster(m.classKey)) : '') || classKey;
      const gradeKey = text(m.gradeKey || m.grade) ||
        (m.classKey ? Util.parseClass('', m.classKey).gradeKey : '');
      const entry = byClass.get(classKey) || { classKey, label, gradeKey, count: 0 };
      entry.count++;
      if (!entry.gradeKey && gradeKey) entry.gradeKey = gradeKey;
      byClass.set(classKey, entry);
      if (gradeKey) byGrade.set(gradeKey, (byGrade.get(gradeKey) || 0) + 1);
    }
    if (!total) return null;
    const classCounts = [...byClass.values()].sort((a, b) =>
      b.count - a.count || a.label.localeCompare(b.label, 'he'));
    const gradeCounts = [...byGrade.entries()]
      .map(([gradeKey, count]) => ({ gradeKey, label: Util.gl(gradeKey) || gradeKey, count }))
      .sort((a, b) => b.count - a.count || a.gradeKey.localeCompare(b.gradeKey, 'he'));
    const dominantGradeKey = gradeCounts[0]?.gradeKey || '';
    const fullBreakdown = classCounts.map(c => `${c.label}: ${c.count}`).join(', ');
    let summary = '';
    if (classCounts.length === 1) {
      summary = `${classCounts[0].label} (${classCounts[0].count})`;
    } else if (classCounts[0].count / total >= 0.7) {
      summary = `${classCounts[0].label} (${classCounts[0].count}) +${total - classCounts[0].count}`;
    } else if (classCounts.length <= 3) {
      if (classCounts.length === 3 && classCounts[2].count <= 2 && classCounts[2].count / total < 0.12) {
        summary = `${classCounts[0].label} (${classCounts[0].count}), ${classCounts[1].label} (${classCounts[1].count}) +${classCounts[2].count}`;
      } else {
        summary = classCounts.map(c => `${c.label} (${c.count})`).join(', ');
      }
    } else if (dominantGradeKey) {
      const domGrade = gradeCounts[0];
      const domClasses = classCounts.filter(c => c.gradeKey === dominantGradeKey);
      const leadNames = domClasses.slice(0, 3).map(c => c.label).join(', ');
      const ellipsis = domClasses.length > 3 ? '…' : '';
      const otherGradeCount = total - domGrade.count;
      summary = `שכבת ${domGrade.label} (${domGrade.count}: ${leadNames}${ellipsis})${otherGradeCount > 0 ? ` +${otherGradeCount}` : ''}`;
    } else {
      const lead = classCounts.slice(0, 3);
      const rest = total - lead.reduce((sum, c) => sum + c.count, 0);
      summary = `${lead.map(c => `${c.label} (${c.count})`).join(', ')}${rest > 0 ? ` +${rest}` : ''}`;
    }
    return { total, classCounts, gradeCounts, dominantGradeKey, summary, fullBreakdown };
  }
  function formatGroupCompositionLabel(group, members, { includeTeacher = true, includeGroupNum = false } = {}) {
    const comp = summarizeGroupComposition(members);
    const num = includeGroupNum ? extractGroupNumber(group) : '';
    if (!comp) {
      const fallback = formatGroupHumanLabel(group, { includeTeacher });
      return num ? `${fallback} · קבוצה ${num}` : fallback;
    }
    const raw = normalizeClassQuotes(group?.rawGroupName || group?.name || group?.displayLabel || '');
    const parsed = raw ? Parser.parseGroupString(formatClassLabels(raw, key => key), { useConfiguredSubjects: false }) : {};
    const subject = text(group?.subject || parsed.subject);
    const teacher = text(group?.teacher || parsed.teacher);
    const descriptor = extractGroupDescriptor(group, subject, teacher);
    const parts = [
      subject,
      descriptor,
      comp.summary,
      includeTeacher ? teacher : '',
      num ? `קבוצה ${num}` : ''
    ];
    const seen = new Set();
    return parts.filter(part => {
      const key = Util.norm(part).toLocaleLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    }).join(' · ');
  }
  function numberFromGroupId(value) {
    if (typeof value !== 'string' && typeof value !== 'number') return '';
    const id = text(value);
    if (/^\d+$/.test(id)) return id;
    if (Util.parseClass('', id).classKey) return '';
    return id.match(/^\S+[_-](\d+)$/)?.[1] || '';
  }
  function explicitGroupNumber(group) {
    for (const value of [group?.groupNum, group?.num, group?.groupNumber, group?.code, group?.groupCode]) {
      if (typeof value !== 'string' && typeof value !== 'number') continue;
      const number = numberFromGroupId(value) || text(value).match(/\[(\d+)\]/)?.[1];
      if (number) return number;
    }
    for (const name of [group?.rawGroupName, group?.groupName, group?.name]) {
      const match = text(name).match(/\[(\d+)\]/);
      if (match) return match[1];
    }
    return '';
  }
  function extractGroupNumber(rawGroup) {
    const group = typeof rawGroup === 'string' ? { rawGroupName: rawGroup } : rawGroup;
    return explicitGroupNumber(group) || numberFromGroupId(group?.groupId) ||
      numberFromGroupId(group?.id) || numberFromGroupId(group?.key);
  }
  function resolveGroupNumber(group) {
    if (!group) return '';
    const key = text(group.key || group.groupId || group.id);
    const local = typeof Store === 'undefined' ? null : Store.groups?.get(key);
    return explicitGroupNumber(group) || extractGroupNumber(local) || extractGroupNumber(group);
  }
  function buildPortal(roster, rows, updatedAt = Date.now(), lastMashovImportAt = null, syncUrl = '', existingTzMap = null) {
    const tzMap = {}, existingTzToSid = new Map(), usedKeys = new Set();
    if (existingTzMap && typeof existingTzMap === 'object') {
      for (const [k, rawTz] of Object.entries(existingTzMap)) {
        const tz = Util.normId(rawTz);
        if (!tz || !isOpaqueSid(k)) continue;
        tzMap[k] = tz;
        usedKeys.add(k);
        // Reuse existing random opaque keys; never reuse legacy FNV-1a keys in the public portal
        if (k !== legacyFnvSid(tz) && !existingTzToSid.has(tz)) {
          existingTzToSid.set(tz, k);
        }
      }
    }
    const students = [], byTz = new Map(), groups = new Map();
    const classNames = new Map(roster.filter(r => r.className).map(r => [r.homeroom, text(r.className)]));
    for (const r of roster) {
      const tz = Util.normId(r.tz);
      if (!tz || byTz.has(tz)) continue;
      let id = existingTzToSid.get(tz) || _tzToSid.get(tz) || '';
      if (!isOpaqueSid(id) || id === legacyFnvSid(tz) || (tzMap[id] && tzMap[id] !== tz)) {
        id = generateOpaqueSid(usedKeys, legacyFnvSid(tz));
      } else {
        usedKeys.add(id);
      }
      tzMap[id] = tz;
      _tzToSid.set(tz, id);
      _sidToTz.set(id, tz);
      const grade = Util.normGrade(r.grade);
      const label = classNames.get(r.homeroom) || text(r.homeroom);
      const duplicate = [...classNames].some(([key, name]) => name === label &&
        Util.parseClass('', key).gradeKey !== grade);
      const student = { sid: id, name: text(r.name || r.studentName) ||
        [text(r.firstName), text(r.lastName)].filter(Boolean).join(' '),
      homeroomLabel: duplicate ? `${label} (${Util.gl(grade)})` : label, grade, groupKeys: [] };
      students.push(student);
      byTz.set(tz, student);
    }
    for (const r of rows) {
      const key = text(r.groupId);
      if (!key) continue;
      const parsed = Parser.parseGroupString(r.groupName || r.rawGroupName || '', { useConfiguredSubjects: false });
      let group = groups.get(key);
      if (!group) {
        group = { key, groupNum: '', name: '', subject: '', teacher: '', grade: '', displayLabel: '', studentSids: [] };
        groups.set(key, group);
      }
      group.groupNum ||= explicitGroupNumber(r);
      group.name ||= text(r.groupName || r.rawGroupName);
      group.subject ||= text(r.subject || parsed.subject);
      group.teacher ||= text(r.teacherName || r.teacher || parsed.teacher);
      if (r.isTeacher) group.teacher ||= [text(r.firstName), text(r.lastName)].filter(Boolean).join(' ');
      const student = r.isTeacher ? null : byTz.get(Util.normId(r.tz));
      group.grade ||= Util.normGrade(r.gradeKey || r.grade) || student?.grade ||
        Util.parseClass('', parsed.targetClasses.split(/[-,]/)[0]).gradeKey;
      if (student && !student.groupKeys.includes(key)) student.groupKeys.push(key);
      if (student && !group.studentSids.includes(student.sid)) group.studentSids.push(student.sid);
    }
    for (const group of groups.values()) {
      group.groupNum = resolveGroupNumber(group);
      group.name ||= `קבוצה ${group.key}`;
      group.displayLabel = formatGroupHumanLabel(group, {
        className: key => classNames.get(key) || key
      });
    }
    students.sort((a, b) => a.name.localeCompare(b.name, 'he'));
    const cleanSyncUrl = /^https:\/\/script\.google\.com\//.test(text(syncUrl)) ? text(syncUrl) : '';
    return {
      index: { updatedAt, students, groups: [...groups.values()], ...(cleanSyncUrl ? { syncUrl: cleanSyncUrl } : {}) },
      privateMap: { updatedAt, tzMap, lastMashovImportAt: toIsoOrNull(lastMashovImportAt) }
    };
  }
  function normalize(student, fromKeys, toKeys, groups, teacherName, uid, createdAt = Date.now()) {
    if (!text(teacherName) || !text(uid)) throw new Error('נדרשים שם מורה וחיבור לשליחה');
    const byKey = new Map(groups.map(g => [g.key, g]));
    const select = keys => [...new Set(keys)].map(key => {
      const group = byKey.get(key);
      if (!group) throw new Error('הקבוצה אינה קיימת באינדקס. יש לבחור מחדש');
      return group;
    });
    const from = select(fromKeys), to = select(toKeys);
    if (!from.length && !to.length) throw new Error('יש לבחור לפחות קבוצה אחת להוצאה או להוספה');
    if (from.some(g => !student.groupKeys.includes(g.key)) ||
        to.some(g => student.groupKeys.includes(g.key)))
      throw new Error('השיבוצים השתנו. יש לבחור את הקבוצות מחדש');
    const pairs = [], remaining = [...to];
    for (const source of from) {
      const index = remaining.findIndex(target => (from.length === 1 && to.length === 1) ||
        (subjectKey(source.subject) && subjectKey(source.subject) === subjectKey(target.subject)));
      pairs.push([source, index < 0 ? null : remaining.splice(index, 1)[0]]);
    }
    pairs.push(...remaining.map(target => [null, target]));
    return pairs.map(([source, target]) => ({
      sid: student.sid, studentName: student.name, homeroomLabel: student.homeroomLabel,
      action: source && target ? 'swap' : source ? 'remove' : 'add',
      fromGroupKey: source?.key || '', fromGroupName: source ? buildGroupDisplayLabel(source) : '',
      toGroupKey: target?.key || '', toGroupName: target ? buildGroupDisplayLabel(target) : '',
      fromGroupNum: resolveGroupNumber(source), toGroupNum: resolveGroupNumber(target),
      teacherName: text(teacherName), createdByUid: uid, createdAt,
      emailed: false, emailedAt: null, status: 'pending', appliedAt: null
    }));
  }
  let openRequests = [], requestsUid = '';
  const sending = new Map();
  function findOpenRequestFor(studentSid, subject, groupId = '', action = '') {
    if (requestsUid !== CloudSync._firebase?.auth.currentUser?.uid) return null;
    const key = text(groupId), wanted = subjectKey(subject);
    return openRequests.find(request => request.sid === studentSid && request.status === 'pending' && (!action || request.action === action) &&
      (key ? [request.fromGroupKey, request.toGroupKey].includes(key) :
        ['from', 'to'].some(side => {
          const local = typeof Store === 'undefined' ? null : Store.groups.get(request[`${side}GroupKey`]);
          const name = local?.subject || Parser.parseGroupString((request[`${side}GroupName`] || '').split(/[·•]/)[0],
            { useConfiguredSubjects: false }).subject;
          return wanted && subjectKey(name) === wanted;
        }))) || null;
  }
  function watchOpenRequests(onChange, onError) {
    const user = CloudSync._firebase?.auth.currentUser;
    if (!user) throw new Error('אין חיבור לשירות המעברים');
    requestsUid = user.uid; openRequests = [];
    let active = true;
    const unsubscribe = CloudSync._firebase.db.collection('groupTransfers').where('status', '==', 'pending')
      .onSnapshot({ includeMetadataChanges: true }, snapshot => {
        if (!active || CloudSync._firebase?.auth.currentUser?.uid !== user.uid) return;
        openRequests = snapshot.docs.map(doc => normalizeRequest(doc.data(), doc.id));
        onChange(!snapshot.metadata?.fromCache);
      }, error => { if (active) onError(error); });
    return () => { active = false; unsubscribe(); };
  }
  function watchTransferRequests(db, onChange, onError) {
    let active = true, failed = false, open = null, recent = null;
    const unsubscribes = [];
    const stop = () => {
      if (!active) return;
      active = false; unsubscribes.forEach(unsubscribe => unsubscribe());
    };
    const fail = error => {
      if (!active || failed) return;
      failed = true; stop(); onError(error);
    };
    const publish = () => {
      if (!active || failed || !open || !recent) return;
      const openIds = new Set(open.map(request => request.id));
      const merged = new Map(recent.filter(request => !openIds.has(request.id) && !['pending', 'partial'].includes(request.status))
        .slice(0, 50).map(request => [request.id, request]));
      open.forEach(request => merged.set(request.id, request));
      onChange([...merged.values()].sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0)));
    };
    const read = snapshot => snapshot.docs.map(doc => normalizeRequest(doc.data(), doc.id));
    const attach = (query, next) => {
      const unsubscribe = query.onSnapshot(next, fail);
      if (active) unsubscribes.push(unsubscribe); else unsubscribe();
    };
    try {
      const collection = db.collection('groupTransfers');
      attach(collection.where('status', 'in', ['pending', 'partial']), snapshot => {
        open = read(snapshot); publish();
      });
      if (active) attach(collection.orderBy('createdAt', 'desc').limit(120), snapshot => {
        recent = read(snapshot); publish();
      });
    } catch (error) { stop(); throw error; }
    return stop;
  }
  function prepareAnomaly({ sid: studentSid, studentName, homeroomLabel, action, fromGroup, toGroup }, user) {
    if (!/^s[0-9a-f]{16}$/.test(studentSid) || !text(studentName) ||
        !['add', 'remove', 'swap'].includes(action)) throw new Error('פרטי בקשת המעבר אינם תקינים');
    const group = value => {
      if (!value) return null;
      const key = text(typeof value === 'string' ? value : value.key || value.groupId || value.id);
      const local = typeof Store === 'undefined' ? null : Store.groups.get(key);
      if (!key || (!local && typeof value === 'string')) throw new Error('הקבוצה אינה קיימת. יש לרענן נתונים');
      return { ...local, ...(typeof value === 'object' ? value : {}), key };
    };
    const from = group(fromGroup), to = group(toGroup);
    if ((action !== 'add') !== !!from || (action !== 'remove') !== !!to || (from && from.key === to?.key))
      throw new Error('יש לבחור קבוצות מתאימות לפעולה');
    const reporterName = (typeof CloudSync !== 'undefined' && typeof CloudSync.currentUserDisplayName === 'function'
      ? text(CloudSync.currentUserDisplayName()) : '') ||
      text(user.displayName) || text(user.email) || 'בקרת שיבוצים';
    return normalize({ sid: studentSid, name: text(studentName), homeroomLabel: text(homeroomLabel),
      groupKeys: from ? [from.key] : [] }, from ? [from.key] : [], to ? [to.key] : [],
    [from, to].filter(Boolean), reporterName, user.uid)[0];
  }
  const prepareBatch = Symbol('prepare anomaly batch');
  const groupKey = value => text(typeof value === 'string' ? value : value?.key || value?.groupId || value?.id);
  function createFromAnomaly(input, mode) {
    const user = CloudSync._firebase?.auth.currentUser;
    if (!user) return Promise.reject(new Error('אין חיבור לשירות המעברים'));
    if (mode === prepareBatch) return Promise.resolve().then(() => prepareAnomaly(input, user));
    const { sid: studentSid, subject } = input;
    const lock = JSON.stringify([user.uid, studentSid]);
    const signature = JSON.stringify([input.action, subjectKey(subject), groupKey(input.fromGroup), groupKey(input.toGroup)]);
    const ongoing = sending.get(lock);
    if (ongoing) return ongoing.kind === 'single' && ongoing.signature === signature ? ongoing.work :
      ongoing.work.then(() => {
        if (CloudSync._firebase?.auth.currentUser?.uid !== user.uid) throw new Error('החיבור השתנה. יש לנסות שוב');
        return createFromAnomaly(input);
      });
    const work = (async () => {
      if (navigator.onLine === false) throw new Error('נדרש חיבור לרשת לשליחת בקשה');
      const request = prepareAnomaly(input, user);
      const snapshot = await CloudSync._firebase.db.collection('groupTransfers')
        .where('status', '==', 'pending').get({ source: 'server' });
      if (CloudSync._firebase?.auth.currentUser?.uid !== user.uid) throw new Error('החיבור השתנה. יש לנסות שוב');
      requestsUid = user.uid;
      openRequests = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id }));
      const existing = (request.fromGroupKey && findOpenRequestFor(studentSid, subject, request.fromGroupKey)) ||
        (request.toGroupKey && findOpenRequestFor(studentSid, subject, request.toGroupKey)) ||
        (!request.fromGroupKey && findOpenRequestFor(studentSid, subject));
      if (existing) return existing;
      await CloudSync.submitTransfers([request]);
      if (!findOpenRequestFor(studentSid, subject, request.fromGroupKey || request.toGroupKey))
        openRequests.push({ ...request, sheetSyncStatus: 'pending' });
      return request;
    })().finally(() => sending.delete(lock));
    sending.set(lock, { kind: 'single', signature, work });
    return work;
  }
  function createFromAnomalyBatch(items, blockingGroupIds) {
    const user = CloudSync._firebase?.auth.currentUser;
    if (!user) return Promise.reject(new Error('אין חיבור לשירות המעברים'));
    if (!Array.isArray(items) || !items.length || !Array.isArray(blockingGroupIds))
      return Promise.reject(new Error('פרטי בקשת המעבר אינם תקינים'));
    const { sid: studentSid, subject } = items[0];
    const lock = JSON.stringify([user.uid, studentSid]);
    const signature = JSON.stringify([items.map(item => JSON.stringify([item.sid, item.studentName, item.homeroomLabel,
      item.action, subjectKey(item.subject), groupKey(item.fromGroup), groupKey(item.toGroup)])).sort(),
      [...blockingGroupIds].sort()]);
    const ongoing = sending.get(lock);
    if (ongoing) return ongoing.kind === 'batch' && ongoing.signature === signature ? ongoing.work :
      ongoing.work.then(() => {
        if (CloudSync._firebase?.auth.currentUser?.uid !== user.uid) throw new Error('החיבור השתנה. יש לנסות שוב');
        return createFromAnomalyBatch(items, blockingGroupIds);
      });
    const work = (async () => {
      if (navigator.onLine === false) throw new Error('נדרש חיבור לרשת לשליחת בקשה');
      if (items.some(item => item.sid !== studentSid || item.action !== 'add' || !subjectKey(item.subject)))
        throw new Error('פרטי בקשת המעבר אינם תקינים');
      const requests = await Promise.all(items.map(item => createFromAnomaly(item, prepareBatch)));
      const keys = requests.map(request => request.toGroupKey);
      if (new Set(keys).size !== keys.length || keys.some(key => !blockingGroupIds.includes(key)))
        throw new Error('הקבוצות שנבחרו אינן תקינות');
      const snapshot = await CloudSync._firebase.db.collection('groupTransfers')
        .where('status', '==', 'pending').get({ source: 'server' });
      if (CloudSync._firebase?.auth.currentUser?.uid !== user.uid) throw new Error('החיבור השתנה. יש לנסות שוב');
      requestsUid = user.uid;
      openRequests = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id }));
      const existing = blockingGroupIds.find(key => findOpenRequestFor(studentSid, subject, key, 'add'));
      if (existing) return false;
      await CloudSync.submitTransfers(requests);
      requests.forEach(request => {
        if (!findOpenRequestFor(studentSid, subject, request.toGroupKey, 'add'))
          openRequests.push({ ...request, sheetSyncStatus: 'pending' });
      });
      return true;
    })().finally(() => sending.delete(lock));
    sending.set(lock, { kind: 'batch', signature, work });
    return work;
  }
  function verify(request, tzMap, rows) {
    if (!['pending', 'partial'].includes(request.status)) return null;
    let tz = tzMap && Object.prototype.hasOwnProperty.call(tzMap, request.sid) ? tzMap[request.sid] : '';
    if (!tz && Array.isArray(rows) && isOpaqueSid(request.sid)) {
      const matchedRow = rows.find(r => !r.isTeacher && Util.normId(r.tz) && legacyFnvSid(r.tz) === request.sid);
      if (matchedRow) tz = Util.normId(matchedRow.tz);
    }
    if (!tz) return null;
    if (typeof tz !== 'string' || !tz) return null;
    const keys = new Set(rows.filter(r => !r.isTeacher && Util.normId(r.tz) === tz).map(r => text(r.groupId)));
    const from = keys.has(request.fromGroupKey), to = keys.has(request.toGroupKey);
    let status = 'pending';
    if (['swap', 'add'].includes(request.action) && to) status = 'applied';
    else if (request.action === 'remove' && !from) status = 'applied';
    return status === request.status ? null : status;
  }
  return { sid, generateOpaqueSid, legacyFnvSid, isOpaqueSid, setTzMap, mobile, subjectKey,
    formatClassLabels, formatGroupHumanLabel, buildGroupDisplayLabel, extractGroupNumber,
    summarizeGroupComposition, formatGroupCompositionLabel,
    DEFAULT_DIGEST, normalizeDigest, normalizeRequest,
    buildPortal, normalize, verify, createFromAnomaly, createFromAnomalyBatch, findOpenRequestFor, watchOpenRequests,
    watchTransferRequests };
})();
