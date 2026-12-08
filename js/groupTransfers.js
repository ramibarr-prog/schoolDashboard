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
  function buildGroupDisplayLabel(group) {
    const name = text(group.name) || `קבוצה ${group.key}`;
    const normalizedName = Util.norm(name).toLocaleLowerCase();
    const subject = text(group.subject), teacher = text(group.teacher);
    return [
      subject && !normalizedName.includes(Util.norm(subject).toLocaleLowerCase()) ? subject : '',
      name,
      teacher && !normalizedName.includes(Util.norm(teacher).toLocaleLowerCase()) ? teacher : ''
    ].filter(Boolean).join(' · ');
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
        group = { key, name: '', subject: '', teacher: '', grade: '', displayLabel: '' };
        groups.set(key, group);
      }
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
      group.name ||= `קבוצה ${group.key}`;
      group.displayLabel = buildGroupDisplayLabel(group);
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
    if (request.action === 'swap') status = to ? (from ? 'partial' : 'applied') : 'pending';
    else if (request.action === 'add' && to) status = 'applied';
    else if (request.action === 'remove' && !from) status = 'applied';
    return status === request.status ? null : status;
  }
  return { sid, mobile, subjectKey, buildGroupDisplayLabel, buildPortal, normalize, verify };
})();
