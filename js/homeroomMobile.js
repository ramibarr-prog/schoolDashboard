const HomeroomMobile = (() => {
  const text = value => String(value ?? '').trim();
  const mobile = (search = location.search) => new URLSearchParams(search).get('mode') === 'homeroom';
  function buildPortal(rows, signoffs, snapshotId, updatedAt = Date.now(), existingTzMap = null) {
    const students = [], tzMap = {}, existingTzToSid = new Map(), usedKeys = new Set(), classes = new Map(), seen = new Set();
    const legacySidOf = tz => typeof GroupTransfers.legacyFnvSid === 'function' ? GroupTransfers.legacyFnvSid(tz) : '';
    const isValidSid = k => typeof GroupTransfers.isOpaqueSid === 'function' ? GroupTransfers.isOpaqueSid(k) : /^s[0-9a-f]{16}$/.test(String(k || ''));
    if (existingTzMap && typeof existingTzMap === 'object') {
      for (const [k, rawTz] of Object.entries(existingTzMap)) {
        const tz = Util.normId(rawTz);
        if (!tz || !isValidSid(k)) continue;
        tzMap[k] = tz;
        usedKeys.add(k);
        if (k !== legacySidOf(tz) && !existingTzToSid.has(tz)) {
          existingTzToSid.set(tz, k);
        }
      }
    }
    for (const row of rows) {
      const id = Util.normId(row.tz), parsed = Util.parseClass('', row.homeroom);
      if (!id || seen.has(id) || parsed.classKey !== row.homeroom || !Util.GRADE_KEYS.includes(parsed.gradeKey)) continue;
      let sid = existingTzToSid.get(id) || '';
      const legacy = legacySidOf(id);
      if (!isValidSid(sid) || sid === legacy || (tzMap[sid] && tzMap[sid] !== id)) {
        sid = typeof GroupTransfers.generateOpaqueSid === 'function'
          ? GroupTransfers.generateOpaqueSid(usedKeys, legacy)
          : GroupTransfers.sid(id);
      } else {
        usedKeys.add(sid);
      }
      tzMap[sid] = id;
      seen.add(id);
      students.push({ sid, name: text(row.name || row.studentName) ||
        [text(row.firstName), text(row.lastName)].filter(Boolean).join(' '),
      homeroomId: row.homeroom, grade: parsed.gradeKey });
      if (!classes.has(row.homeroom)) {
        const signoff = signoffs[row.homeroom] || {};
        classes.set(row.homeroom, { id: row.homeroom,
          label: text(row.className) || `${Util.gl(parsed.gradeKey)}${parsed.num}`,
          grade: parsed.gradeKey, studentCount: 0,
          status: signoff.status === 'approved' ? 'approved' : signoff.status === 'resolved' ? 'resolved' : 'pending',
          approvedName: text(signoff.approvedName || signoff.approvedBy),
          approvedAt: typeof signoff.approvedAt === 'number' ? signoff.approvedAt : 0,
          resolvedAt: typeof signoff.resolvedAt === 'number' ? signoff.resolvedAt : (signoff.status === 'resolved' && typeof signoff.updatedAt === 'number' ? signoff.updatedAt : 0),
          decisionRev: Number.isSafeInteger(signoff.decisionRev) ? signoff.decisionRev : 0 });
      }
      classes.get(row.homeroom).studentCount++;
    }
    students.sort((a, b) => a.name.localeCompare(b.name, 'he'));
    return { index: { updatedAt, snapshotId, classes: [...classes.values()], students },
      privateMap: { updatedAt, snapshotId, tzMap } };
  }
  function report({ homeroomId, snapshotId, decisionRev, reporterName, decisions, pendingStudents }, uid, createdAt = Date.now()) {
    const name = text(reporterName);
    if (name.length < 2 || name.length > 80 || !uid) throw new Error('יש להזין שם מחנך או מחנכת');
    if (!Array.isArray(decisions) || !Array.isArray(pendingStudents) ||
        decisions.length > 20 || pendingStudents.length > 10)
      throw new Error('ניתן לשלוח עד 20 שינויים ועד 10 חניכים חסרים');
    return {
      homeroomId, snapshotId, decisionRev, reporterName: name, createdAt, createdByUid: uid,
      kind: decisions.length || pendingStudents.length ? 'changes' : 'approve',
      decisions: decisions.map(({ sid, action, targetClass, note }) =>
        ({ sid, action, targetClass: text(targetClass), note: text(note) })),
      pendingStudents: pendingStudents.map(({ name, note }) => ({ name: text(name), note: text(note) })),
      status: 'open'
    };
  }
  return { mobile, buildPortal, report };
})();
