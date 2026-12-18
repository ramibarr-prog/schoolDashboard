(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.AccommodationsEngine = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const CLUSTERS = ['רבי מלל', 'דלי מלל', 'אנגלית', 'עברית', 'מתמטיקה'];

  const CATEGORIES = [
    'תוספת זמן (25%)',
    'חדר שקט / כיתה מצומצמת',
    'הקראת / השמעת שאלון',
    'הקלדה ב-iTest',
    'בחינה בע"פ (חנ"מ)',
    'בחינה בע"פ (במחשב)',
    'שאלון מותאם',
    'הגדלת שאלון',
    'דף נוסחאות מורחב',
    'התעלמות משגיאות כתיב',
    'מילונית לאנגלית',
    'מתוקשב',
    'בוחן אנושי / ליווי'
  ];

  const CATEGORY_MAP = new Map([
    ['תוספת זמן של 25%', CATEGORIES[0]],
    ['תוספת זמן 25%', CATEGORIES[0]],
    ['כיתה מצומצמת - באישור בית ספרי', CATEGORIES[1]],
    ['חדר שקט', CATEGORIES[1]],
    ['הקראת / השמעת שאלון', CATEGORIES[2]],
    ['הקראת שאלון', CATEGORIES[2]],
    ['הקלדה ב itest', CATEGORIES[3]],
    ['הקלדה במחשב', CATEGORIES[3]],
    ['שאלון מותאם', CATEGORIES[6]],
    ['הגדלת שאלון הבחינה', CATEGORIES[7]],
    ['דף נוסחאות מורחב', CATEGORIES[8]],
    ['התעלמות משגיאות כתיב', CATEGORIES[9]],
    ['E - שימוש במילונית לאנגלית', CATEGORIES[10]],
    ['מילונית', CATEGORIES[10]],
    ['מתוקשב', CATEGORIES[11]],
    ['בוחן אנושי לשאלון בשפה דבורה', CATEGORIES[12]],
    ['מלווה לכבדי שמיעה וחרשים', CATEGORIES[12]],
    ['הקראת שאלון ע"י גורם אנושי (עד 20% מחנ"מ)', CATEGORIES[12]]
  ]);

  const FORBIDDEN_FIELDS = new Set([
    'score', 'scores', 'scoreRaw', 'gradeAvg', 'grades', 'gradesData',
    'attempts', 'bagrut', 'bagrutStatus', 'bagrutScore', 'bagrutEligibility',
    'ramzor', 'trafficLight', 'signal', 'signals', 'weakness',
    'note', 'notes', 'reason', 'overrideStatus', 'studentMeta', 'rosterOverrides',
    'tracking', 'phone', 'email', 'address', 'birthDate'
  ]);

  const text = value => String(value ?? '').replace(/\s+/g, ' ').trim();
  const idKey = value => String(value ?? '').replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  const stripQuotes = value => String(value ?? '').replace(/["״׳'`’‘”]/g, '');
  const norm = value => stripQuotes(value).replace(/\s+/g, ' ').trim().toLocaleLowerCase('he');
  const normName = value => norm(value).replace(/[-–—]/g, ' ').replace(/\s+/g, ' ').trim();
  const naturalSort = (a, b) => String(a ?? '').localeCompare(String(b ?? ''), 'he', { numeric: true });

  const GRADE_ORDER = { 'ט': 9, 'י': 10, 'יא': 11, 'יב': 12 };
  const GRADE_LABELS = { 'ט': "ט'", 'י': "י'", 'יא': 'י"א', 'יב': 'י"ב' };
  const normGrade = value => {
    const clean = stripQuotes(value).replace(/\s+/g, '');
    if (/^יב/.test(clean)) return 'יב';
    if (/^יא/.test(clean)) return 'יא';
    if (/^י/.test(clean)) return 'י';
    if (/^ט/.test(clean)) return 'ט';
    return clean;
  };
  const gradeOrd = value => GRADE_ORDER[normGrade(value)] || 99;
  const gradeLabel = value => {
    const g = normGrade(value);
    return GRADE_LABELS[g] || text(value);
  };

  function cleanQuestionnaireCode(value) {
    const s = text(value);
    if (/^\d{4,}$/.test(s)) return s;
    return s;
  }

  function isQuestionnaireCode(value) {
    return /^\d{5,}$/.test(text(value));
  }

  function splitSubjects(value) {
    if (Array.isArray(value)) {
      return value.flatMap(item => splitSubjects(item)).filter(Boolean);
    }
    const original = text(value);
    if (!original) return [];
    const protectedText = original.replace(/עברית\s*:\s*הבעה\s*,\s*הבנה ולשון/g, 'עברית: הבעה\u0000 הבנה ולשון');
    return protectedText
      .split(',')
      .map(part => cleanQuestionnaireCode(part.replace(/\u0000/g, ',')))
      .filter(Boolean);
  }

  function tagsOf(sourceValue) {
    const source = stripQuotes(sourceValue);
    return [
      /חינוך מיוחד|חנמ/.test(source) && 'חנ"מ',
      /מלל/.test(source) && 'מל"ל',
      /עולה חדש|תושב חוזר/.test(source) && 'עולים',
      /מבר/.test(source) && 'מב"ר'
    ].filter(Boolean);
  }

  function resolveDefaultCluster(subject) {
    const name = norm(subject);
    if (!name) return '';
    if (name === 'כל המקצועות') return 'כל המקצועות';
    if (/אנטומיה|פסיכולוגיה|פיזיולוגיה של המאמץ|תורת כושר גופני/.test(name)) return 'רבי מלל';
    if (/חינוך|מפגש בוקר|פרטני|חנג מעשי|גוף ונפש/.test(name)) return '';
    if (/עברית|לשון|הבנה|הבעה/.test(name)) return 'עברית';
    if (/אנגלית|שפה זרה|שפות זרות|ערבית|צרפתית|ספרדית|רוסית|גרמנית|איטלקית|פורטוגזית|סינית|יפנית|אמהרית/.test(name)) return 'אנגלית';
    if (/מתמטיקה/.test(name)) return 'מתמטיקה';
    if (/(?:^|[^א-ת])(?:פיזיקה|כימיה|ביולוגיה|מדעי המחשב|הנדסת תוכנה|יסודות תורת המחשב|אלקטרוניקה ומחשבים|מערכות אלקטרוניות|ניתוח מערכות)(?=$|[^א-ת])/.test(name)) return 'דלי מלל';
    if (/רובוטיקה/.test(name)) return 'רבי מלל';
    if (/תנך|מקרא|ספרות|היסטוריה|אזרחות|פילוסופיה|גיאוגרפיה|גאוגרפיה|מגדר|כלכלה חברתית|מדעי החברה|תקשורת|סוציולוגיה|מחשבת ישראל|תושבע|אומנות|אמנות|מוזיקה|מוסיקה|הרמוניה|תאוריה|תיאוריה|פיתוח שמיעה|הפקה|סדנה|הרכב|בקרת מכונות|מכטרוניקה/.test(name)) return 'רבי מלל';
    return '';
  }

  function resolveCluster(subject, configuredMap) {
    const key = text(subject);
    if (configuredMap && Object.prototype.hasOwnProperty.call(configuredMap, key)) {
      return configuredMap[key];
    }
    return resolveDefaultCluster(key);
  }

  function normalizeAccommodation(row) {
    const source = text(row?.source);
    const tags = Array.isArray(row?.tags) ? row.tags.map(text).filter(Boolean) : tagsOf(source);
    const accommodation = text(row?.type || row?.accommodation);
    const subjects = splitSubjects(row?.subjects);
    const oral = norm(accommodation) === norm('בחינה בעל פה');
    const type = oral ? CATEGORIES[tags.includes('חנ"מ') ? 4 : 5] : accommodation;
    const category = text(row?.category) || (oral ? type : (CATEGORY_MAP.get(accommodation) || accommodation || 'התאמה ללא שם'));
    const appliesToAllSubjects = Boolean(row?.appliesToAllSubjects) ||
      subjects.some(s => norm(s) === 'כל המקצועות');
    return {
      type: type || category,
      category,
      subjects,
      source,
      appliesToAllSubjects
    };
  }

  function matchesSubject(accommodation, selectedSubject, configuredMap) {
    if (!accommodation) return false;
    const selected = text(selectedSubject);
    if (!selected || selected === 'all' || norm(selected) === 'כל המקצועות') return true;
    if (accommodation.appliesToAllSubjects) return true;
    const subjects = Array.isArray(accommodation.subjects) ? accommodation.subjects : splitSubjects(accommodation.subjects);
    if (subjects.some(s => norm(s) === 'כל המקצועות')) return true;

    const selectedNorm = norm(selected);
    const isSelectedCluster = CLUSTERS.some(c => norm(c) === selectedNorm);
    const targetCluster = isSelectedCluster ? selected : resolveCluster(selected, configuredMap);
    const targetClusterNorm = norm(targetCluster);

    return subjects.some(rawSubj => {
      const s = text(rawSubj);
      if (!s) return false;
      const sNorm = norm(s);
      if (sNorm === 'כל המקצועות') return true;
      // Direct match (or prefix like "עברית: הבעה, הבנה ולשון")
      if (sNorm === selectedNorm) return true;
      if (sNorm.startsWith(selectedNorm + ':') || selectedNorm.startsWith(sNorm + ':')) return true;
      if (selectedNorm.includes('עברית') && sNorm.includes('עברית')) return true;
      if (selectedNorm.includes('לשון') && /עברית|לשון|הבעה|הבנה/.test(sNorm)) return true;
      if (selectedNorm.includes('אנגלית') && sNorm.includes('אנגלית')) return true;
      if (selectedNorm.includes('מתמטיקה') && sNorm.includes('מתמטיקה')) return true;
      // Cluster match
      if (targetClusterNorm) {
        if (sNorm === targetClusterNorm || sNorm.startsWith(targetClusterNorm + ':')) return true;
        const sCluster = resolveCluster(s, configuredMap);
        if (sCluster && norm(sCluster) === targetClusterNorm) return true;
      }
      return false;
    });
  }

  function extractExplicitGroupNum(row) {
    const raw = text(row?.groupNum || row?.groupNumber);
    if (raw) return raw;
    const name = text(row?.groupName || row?.rawGroupName);
    const m = name.match(/(?:קבוצה|קבוצת|קב׳|קב')\s*(\d+)/);
    return m ? m[1] : '';
  }

  function parseGroupMeta(row) {
    const rawName = text(row?.groupName || row?.name || row?.rawGroupName);
    const subject = text(row?.subject);
    const teacher = text(row?.teacherName || row?.teacher);
    const groupNum = extractExplicitGroupNum(row);
    const id = text(row?.groupId || row?.id || `${subject}|${teacher}|${groupNum || rawName}`);
    const grade = normGrade(row?.gradeKey || row?.grade);
    return { id, name: rawName || subject, subject, teacher, groupNum, grade };
  }

  function formatGroupLabel(g) {
    const parts = [g.subject || g.name];
    if (g.groupNum) parts.push(`קבוצה ${g.groupNum}`);
    if (g.teacher) parts.push(g.teacher);
    return parts.filter(Boolean).join(' · ');
  }

  function buildSnapshot({
    rosterRows = [],
    groupRows = [],
    accommodationRows = [],
    updatedAt = Date.now(),
    configuredClusters = {},
    classLabelFn = null
  } = {}) {
    const studentsById = new Map();
    const nameIndex = new Map();

    // 1. Build lean student records strictly from allow-listed roster fields
    for (const row of rosterRows) {
      if (!row || typeof row !== 'object') continue;
      const id = idKey(row.tz || row.id);
      if (!id || studentsById.has(id)) continue;
      const name = text(row.name || row.studentName) ||
        [text(row.firstName), text(row.lastName)].filter(Boolean).join(' ');
      const homeroom = text(row.homeroom || row.classKey);
      const grade = normGrade(row.gradeKey || row.grade || homeroom);
      const homeroomLabel = text(row.className) ||
        (typeof classLabelFn === 'function' ? text(classLabelFn(homeroom)) : '') ||
        homeroom;

      const student = {
        id,
        name,
        grade,
        homeroom,
        homeroomLabel,
        groups: [],
        accommodations: [],
        unmatched: false
      };
      studentsById.set(id, student);

      const nKey = normName(name);
      if (nKey) {
        if (!nameIndex.has(nKey)) nameIndex.set(nKey, []);
        nameIndex.get(nKey).push(student);
      }
    }

    // 2. Attach active Mashov study groups
    const groupsById = new Map();
    const teacherByGroupId = new Map();
    for (const row of groupRows) {
      if (!row || typeof row !== 'object') continue;
      const meta = parseGroupMeta(row);
      if (!meta.id) continue;
      if (row.isTeacher) {
        const tName = text(row.teacherName || row.teacher) ||
          [text(row.firstName), text(row.lastName)].filter(Boolean).join(' ');
        if (tName) teacherByGroupId.set(meta.id, tName);
      }
      if (!groupsById.has(meta.id)) {
        groupsById.set(meta.id, {
          id: meta.id,
          grade: meta.grade,
          subject: meta.subject,
          teacher: meta.teacher,
          groupNum: meta.groupNum,
          name: meta.name,
          _studentIds: new Set()
        });
      } else {
        const existing = groupsById.get(meta.id);
        if (!existing.subject && meta.subject) existing.subject = meta.subject;
        if (!existing.teacher && meta.teacher) existing.teacher = meta.teacher;
        if (!existing.groupNum && meta.groupNum) existing.groupNum = meta.groupNum;
        if (!existing.grade && meta.grade) existing.grade = meta.grade;
      }
      if (row.isTeacher) continue;
      const studentId = idKey(row.tz || row.id);
      const student = studentId ? studentsById.get(studentId) : null;
      if (student) {
        const g = groupsById.get(meta.id);
        g._studentIds.add(student.id);
        if (!g.grade && student.grade) g.grade = student.grade;
      }
    }

    // Fill teacher names discovered from teacher rows and attach compact group summaries to students
    for (const g of groupsById.values()) {
      if (!g.teacher && teacherByGroupId.has(g.id)) g.teacher = teacherByGroupId.get(g.id);
      const compact = {
        id: g.id,
        subject: g.subject,
        teacher: g.teacher,
        groupNum: g.groupNum,
        name: g.name
      };
      for (const sid of g._studentIds) {
        const student = studentsById.get(sid);
        if (student && !student.groups.some(x => x.id === g.id)) {
          student.groups.push(compact);
        }
      }
    }

    // 3. Link accommodations by ID with safe unique-name fallback; keep unmatched silently
    let unmatchedCount = 0;
    const unmatchedByKey = new Map();

    for (const row of accommodationRows) {
      if (!row || typeof row !== 'object') continue;
      const rowId = idKey(row.id || row.tz);
      const rowName = text(row.name || row.studentName);
      const acc = normalizeAccommodation(row);
      if (!acc.type && !acc.category) continue;

      let student = rowId ? studentsById.get(rowId) : null;
      if (!student && rowName) {
        const candidates = nameIndex.get(normName(rowName)) || [];
        if (candidates.length === 1) student = candidates[0];
      }

      if (student) {
        const dup = student.accommodations.some(existing =>
          existing.type === acc.type &&
          existing.source === acc.source &&
          existing.subjects.join('|') === acc.subjects.join('|')
        );
        if (!dup) student.accommodations.push(acc);
      } else {
        unmatchedCount++;
        const fallbackKey = rowId || `name:${normName(rowName)}`;
        if (!fallbackKey || fallbackKey === 'name:') continue;
        if (!unmatchedByKey.has(fallbackKey)) {
          unmatchedByKey.set(fallbackKey, {
            id: rowId || fallbackKey,
            name: rowName || rowId || 'ללא שם',
            grade: '',
            homeroom: '',
            homeroomLabel: 'לא שויך',
            groups: [],
            accommodations: [],
            unmatched: true
          });
        }
        const ghost = unmatchedByKey.get(fallbackKey);
        const dup = ghost.accommodations.some(existing =>
          existing.type === acc.type &&
          existing.source === acc.source &&
          existing.subjects.join('|') === acc.subjects.join('|')
        );
        if (!dup) ghost.accommodations.push(acc);
      }
    }

    const allStudents = [...studentsById.values(), ...unmatchedByKey.values()].map(s => {
      s.groups.sort((a, b) => naturalSort(a.subject || a.name, b.subject || b.name) || naturalSort(a.teacher, b.teacher));
      s.accommodations.sort((a, b) => {
        const ia = CATEGORIES.indexOf(a.category);
        const ib = CATEGORIES.indexOf(b.category);
        if (ia !== -1 && ib !== -1) return ia - ib;
        if (ia !== -1) return -1;
        if (ib !== -1) return 1;
        return naturalSort(a.category, b.category);
      });
      if (!s.unmatched && s.accommodations.length > 0 && s.groups.length === 0) {
        s.noGroup = true;
      }
      return s;
    }).sort((a, b) => gradeOrd(a.grade) - gradeOrd(b.grade) ||
      naturalSort(a.homeroomLabel, b.homeroomLabel) ||
      naturalSort(a.name, b.name));

    const groups = [...groupsById.values()]
      .filter(g => g.subject || g.name)
      .map(g => ({
        id: g.id,
        grade: g.grade,
        subject: g.subject,
        teacher: g.teacher,
        groupNum: g.groupNum,
        name: g.name,
        label: formatGroupLabel(g),
        studentCount: g._studentIds.size
      }))
      .sort((a, b) => gradeOrd(a.grade) - gradeOrd(b.grade) ||
        naturalSort(a.subject || a.name, b.subject || b.name) ||
        naturalSort(a.groupNum, b.groupNum) ||
        naturalSort(a.teacher, b.teacher));

    return {
      updatedAt: Number.isFinite(updatedAt) ? updatedAt : Date.now(),
      students: allStudents,
      groups,
      unmatchedCount,
      configuredClusters: configuredClusters && typeof configuredClusters === 'object' ? { ...configuredClusters } : {}
    };
  }

  function hasForbiddenFields(obj, path = '') {
    if (!obj || typeof obj !== 'object') return [];
    const found = [];
    if (Array.isArray(obj)) {
      for (let i = 0; i < obj.length; i++) {
        found.push(...hasForbiddenFields(obj[i], `${path}[${i}]`));
      }
      return found;
    }
    for (const [k, v] of Object.entries(obj)) {
      const nextPath = path ? `${path}.${k}` : k;
      if (FORBIDDEN_FIELDS.has(k)) found.push(nextPath);
      if (v && typeof v === 'object') found.push(...hasForbiddenFields(v, nextPath));
    }
    return found;
  }

  function searchStudents(snapshot, query, grade = 'all') {
    const students = Array.isArray(snapshot?.students) ? snapshot.students : [];
    const q = normName(query);
    const qDigits = idKey(query);
    const gFilter = grade && grade !== 'all' ? normGrade(grade) : '';

    return students.filter(s => {
      if (gFilter && normGrade(s.grade) !== gFilter) return false;
      if (!q && !qDigits) return false;
      if (qDigits && qDigits.length >= 3 && idKey(s.id).includes(qDigits)) return true;
      const words = q.split(' ').filter(Boolean);
      const target = normName(s.name);
      return words.length > 0 && words.every(w => target.includes(w));
    }).sort((a, b) => naturalSort(a.name, b.name) || naturalSort(a.homeroomLabel, b.homeroomLabel));
  }

  function filterStudentsWithAccommodations(snapshot, {
    grade = 'all',
    subject = 'all',
    categories = null, // array of strings or null/empty for all
    homeroom = 'all',
    groupId = 'all',
    showAllAccommodations = false
  } = {}) {
    const students = Array.isArray(snapshot?.students) ? snapshot.students : [];
    const configured = snapshot?.configuredClusters || {};
    const gFilter = grade && grade !== 'all' ? normGrade(grade) : '';
    const catSet = Array.isArray(categories) && categories.length ? new Set(categories) : null;
    const hFilter = homeroom && homeroom !== 'all' ? text(homeroom) : '';
    const grpFilter = groupId && groupId !== 'all' ? text(groupId) : '';

    const result = [];
    for (const s of students) {
      if (!Array.isArray(s.accommodations) || !s.accommodations.length) continue;
      if (gFilter && normGrade(s.grade) !== gFilter) continue;
      if (hFilter && s.homeroom !== hFilter && s.homeroomLabel !== hFilter) continue;
      if (grpFilter && !s.groups.some(g => g.id === grpFilter)) continue;

      const relevant = s.accommodations.filter(acc => {
        if (!showAllAccommodations && !matchesSubject(acc, subject, configured)) return false;
        if (catSet && !catSet.has(acc.category) && !catSet.has(acc.type)) return false;
        return true;
      });
      if (!relevant.length) continue;
      result.push({ student: s, accommodations: relevant });
    }
    return result;
  }

  function groupByType(snapshot, filters = {}) {
    const items = filterStudentsWithAccommodations(snapshot, filters);
    const map = new Map();

    for (const { student, accommodations } of items) {
      for (const acc of accommodations) {
        const key = acc.category || acc.type || 'התאמה ללא שם';
        if (!map.has(key)) map.set(key, { category: key, students: [] });
        const bucket = map.get(key);
        const existing = bucket.students.find(x => x.student.id === student.id);
        if (existing) {
          existing.accommodations.push(acc);
        } else {
          bucket.students.push({ student, accommodations: [acc] });
        }
      }
    }

    const groups = [...map.values()].sort((a, b) => {
      const ia = CATEGORIES.indexOf(a.category);
      const ib = CATEGORIES.indexOf(b.category);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return naturalSort(a.category, b.category);
    });

    for (const grp of groups) {
      grp.students.sort((a, b) =>
        gradeOrd(a.student.grade) - gradeOrd(b.student.grade) ||
        naturalSort(a.student.homeroomLabel, b.student.homeroomLabel) ||
        naturalSort(a.student.name, b.student.name)
      );
    }

    return {
      groups,
      totalStudents: items.length,
      totalAssignments: groups.reduce((sum, g) => sum + g.students.length, 0)
    };
  }

  function groupByStudyGroup(snapshot, filters = {}) {
    const items = filterStudentsWithAccommodations(snapshot, filters);
    const mode = filters.groupMode === 'homeroom' ? 'homeroom' : 'study';
    const configured = snapshot?.configuredClusters || {};
    const selectedSubject = text(filters.subject);
    const isAllSubjects = !selectedSubject || selectedSubject === 'all' || norm(selectedSubject) === 'כל המקצועות';
    const bucketMap = new Map();

    if (mode === 'homeroom') {
      for (const entry of items) {
        const key = entry.student.homeroom || entry.student.homeroomLabel || 'unmatched';
        const label = entry.student.homeroomLabel || (entry.student.unmatched ? 'ללא שיוך לכיתת אם' : 'ללא כיתה');
        if (!bucketMap.has(key)) {
          bucketMap.set(key, {
            id: key,
            label,
            grade: entry.student.grade,
            subject: '',
            teacher: '',
            groupNum: '',
            unmatched: Boolean(entry.student.unmatched),
            students: []
          });
        }
        bucketMap.get(key).students.push(entry);
      }
    } else {
      const selectedGroupId = filters.groupId && filters.groupId !== 'all' ? text(filters.groupId) : '';
      for (const entry of items) {
        const candidateGroups = entry.student.groups.filter(g => {
          if (selectedGroupId && g.id !== selectedGroupId) return false;
          if (isAllSubjects) return true;
          const sNorm = norm(g.subject || g.name);
          const selNorm = norm(selectedSubject);
          if (sNorm === selNorm || sNorm.startsWith(selNorm) || selNorm.startsWith(sNorm)) return true;
          const gCluster = resolveCluster(g.subject || g.name, configured);
          const selCluster = CLUSTERS.some(c => norm(c) === selNorm) ? selectedSubject : resolveCluster(selectedSubject, configured);
          return Boolean(gCluster && selCluster && norm(gCluster) === norm(selCluster));
        });

        if (candidateGroups.length === 0) {
          // Keep silently under "unassigned to group" so no student ever vanishes
          const key = '__unassigned__';
          if (!bucketMap.has(key)) {
            bucketMap.set(key, {
              id: key,
              label: 'לא שויכו לקבוצת לימוד',
              grade: '',
              subject: '',
              teacher: '',
              groupNum: '',
              unmatched: true,
              students: []
            });
          }
          bucketMap.get(key).students.push(entry);
        } else {
          for (const g of candidateGroups) {
            if (!bucketMap.has(g.id)) {
              bucketMap.set(g.id, {
                id: g.id,
                label: formatGroupLabel(g),
                grade: entry.student.grade,
                subject: g.subject,
                teacher: g.teacher,
                groupNum: g.groupNum,
                unmatched: false,
                students: []
              });
            }
            bucketMap.get(g.id).students.push(entry);
          }
        }
      }
    }

    const groups = [...bucketMap.values()].sort((a, b) => {
      if (a.unmatched !== b.unmatched) return a.unmatched ? 1 : -1;
      return gradeOrd(a.grade) - gradeOrd(b.grade) ||
        naturalSort(a.subject || a.label, b.subject || b.label) ||
        naturalSort(a.groupNum, b.groupNum) ||
        naturalSort(a.teacher, b.teacher) ||
        naturalSort(a.label, b.label);
    });

    for (const grp of groups) {
      grp.students.sort((a, b) =>
        naturalSort(a.student.homeroomLabel, b.student.homeroomLabel) ||
        naturalSort(a.student.name, b.student.name)
      );
    }

    return {
      groups,
      totalStudents: items.length
    };
  }

  return {
    CLUSTERS,
    CATEGORIES,
    FORBIDDEN_FIELDS,
    text,
    idKey,
    norm,
    normName,
    normGrade,
    gradeOrd,
    gradeLabel,
    naturalSort,
    splitSubjects,
    cleanQuestionnaireCode,
    isQuestionnaireCode,
    resolveDefaultCluster,
    resolveCluster,
    normalizeAccommodation,
    matchesSubject,
    formatGroupLabel,
    buildSnapshot,
    hasForbiddenFields,
    searchStudents,
    filterStudentsWithAccommodations,
    groupByType,
    groupByStudyGroup
  };
});
