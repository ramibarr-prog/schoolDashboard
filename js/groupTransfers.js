/* Transfer data is derived only from raw Mashov roster/groups, never management overrides. */
const GroupTransfers = (() => {
  const text = value => String(value ?? '').trim();
  const subjectKey = value => Util.norm(value).toLocaleLowerCase()
    .replace(/\s+[1-5]\s*(?:יחל|יחידות)(?=\s|$)|\s+רמה\s*[1-5](?=\s|$)/g, '').trim();
  function sid(tz) {
    const value = Util.normId(tz);
    if (!value) throw new Error('חסר מזהה חניך');
    let a = 0x811c9dc5, b = 0x9e3779b9;
    for (let i = 0; i < value.length; i++) {
      a = Math.imul(a ^ value.charCodeAt(i), 0x01000193);
      b = Math.imul(b ^ value.charCodeAt(i), 0x01000193);
    }
    return 's' + (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
  }
  function mobile(search = location.search, width = window.innerWidth) {
    const mode = new URLSearchParams(search).get('mode');
    return mode !== 'full' && (mode === 'transfer' || width <= 768);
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
  function buildPortal(roster, rows, updatedAt = Date.now()) {
    const tzMap = {}, students = [], byTz = new Map(), groups = new Map();
    const classNames = new Map(roster.filter(r => r.className).map(r => [r.homeroom, text(r.className)]));
    for (const r of roster) {
      const tz = Util.normId(r.tz);
      if (!tz || byTz.has(tz)) continue;
      const id = sid(tz);
      if (tzMap[id] && tzMap[id] !== tz) throw new Error('התנגשות מזהי חניכים באינדקס המעברים');
      tzMap[id] = tz;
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
        group = { key, groupNum: '', name: '', subject: '', teacher: '', grade: '', displayLabel: '' };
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
    }
    for (const group of groups.values()) {
      group.groupNum = resolveGroupNumber(group);
      group.name ||= `קבוצה ${group.key}`;
      group.displayLabel = formatGroupHumanLabel(group, {
        className: key => classNames.get(key) || key
      });
    }
    students.sort((a, b) => a.name.localeCompare(b.name, 'he'));
    return { index: { updatedAt, students, groups: [...groups.values()] }, privateMap: { updatedAt, tzMap } };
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
  function verify(request, tzMap, rows) {
    if (!['pending', 'partial'].includes(request.status)) return null;
    if (!Object.prototype.hasOwnProperty.call(tzMap, request.sid)) return null;
    const tz = tzMap[request.sid];
    if (typeof tz !== 'string' || !tz) return null;
    const keys = new Set(rows.filter(r => !r.isTeacher && Util.normId(r.tz) === tz).map(r => text(r.groupId)));
    const from = keys.has(request.fromGroupKey), to = keys.has(request.toGroupKey);
    let status = 'pending';
    if (['swap', 'add'].includes(request.action) && to) status = 'applied';
    else if (request.action === 'remove' && !from) status = 'applied';
    return status === request.status ? null : status;
  }
  return { sid, mobile, subjectKey, formatClassLabels, formatGroupHumanLabel, buildGroupDisplayLabel, extractGroupNumber, buildPortal, normalize, verify };
})();
