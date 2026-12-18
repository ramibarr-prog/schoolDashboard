(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.AccommodationsEngine = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const OFFICIAL_CATEGORIES = ['רבי מלל', 'דלי מלל', 'אנגלית', 'מתמטיקה', 'עברית'];
  const CLUSTERS = OFFICIAL_CATEGORIES;

  const EXCEL_COLUMNS = [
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
  const CATEGORIES = EXCEL_COLUMNS;
  const EXTRA_COLUMN_TITLE = 'התאמות נוספות';

  const CATEGORY_MAP = new Map([
    ['תוספת זמן של 25%', EXCEL_COLUMNS[0]],
    ['תוספת זמן 25%', EXCEL_COLUMNS[0]],
    ['תוספת זמן (25%)', EXCEL_COLUMNS[0]],
    ['כיתה מצומצמת - באישור בית ספרי', EXCEL_COLUMNS[1]],
    ['חדר שקט / כיתה מצומצמת', EXCEL_COLUMNS[1]],
    ['חדר שקט', EXCEL_COLUMNS[1]],
    ['כיתה מצומצמת', EXCEL_COLUMNS[1]],
    ['הקראת / השמעת שאלון', EXCEL_COLUMNS[2]],
    ['הקראת שאלון', EXCEL_COLUMNS[2]],
    ['השמעת שאלון', EXCEL_COLUMNS[2]],
    ['הקראת שאלון ע"י גורם אנושי (עד 20% מחנ"מ)', EXCEL_COLUMNS[2]],
    ['הקלדה ב itest', EXCEL_COLUMNS[3]],
    ['הקלדה ב-itest', EXCEL_COLUMNS[3]],
    ['הקלדה ב-iTest', EXCEL_COLUMNS[3]],
    ['הקלדה במחשב', EXCEL_COLUMNS[3]],
    ['בחינה בע"פ (חנ"מ)', EXCEL_COLUMNS[4]],
    ['בחינה בע"פ (במחשב)', EXCEL_COLUMNS[5]],
    ['שאלון מותאם', EXCEL_COLUMNS[6]],
    ['הגדלת שאלון הבחינה', EXCEL_COLUMNS[7]],
    ['הגדלת שאלון', EXCEL_COLUMNS[7]],
    ['דף נוסחאות מורחב', EXCEL_COLUMNS[8]],
    ['התעלמות משגיאות כתיב', EXCEL_COLUMNS[9]],
    ['E - שימוש במילונית לאנגלית', EXCEL_COLUMNS[10]],
    ['מילונית לאנגלית', EXCEL_COLUMNS[10]],
    ['שימוש במילונית לאנגלית', EXCEL_COLUMNS[10]],
    ['מילונית', EXCEL_COLUMNS[10]],
    ['מתוקשב', EXCEL_COLUMNS[11]],
    ['בוחן אנושי / ליווי', EXCEL_COLUMNS[12]],
    ['בוחן אנושי לשאלון בשפה דבורה', EXCEL_COLUMNS[12]],
    ['מלווה לכבדי שמיעה וחרשים', EXCEL_COLUMNS[12]]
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

  function isSpecialEdSource(sourceValue, tags) {
    if (Array.isArray(tags) && tags.includes('חנ"מ')) return true;
    return /חינוך מיוחד|חנמ/.test(stripQuotes(sourceValue));
  }

  function resolveDefaultCluster(subject) {
    const name = norm(subject);
    if (!name) return '';
    if (name === 'כל המקצועות') return 'כל המקצועות';
    if (name === 'רבי מלל') return 'רבי מלל';
    if (name === 'דלי מלל') return 'דלי מלל';
    if (name === 'אנגלית') return 'אנגלית';
    if (name === 'מתמטיקה') return 'מתמטיקה';
    if (name === 'עברית') return 'עברית';
    if (/אנטומיה|פסיכולוגיה|פיזיולוגיה של המאמץ|תורת כושר גופני/.test(name)) return 'רבי מלל';
    if (/חינוך|מפגש בוקר|פרטני|חנג מעשי|גוף ונפש/.test(name)) return '';
    if (/עברית|לשון|הבנה|הבעה/.test(name)) return 'עברית';
    if (/אנגלית|שפה דבורה|שפה זרה|שפות זרות|ערבית|צרפתית|ספרדית|רוסית|גרמנית|איטלקית|פורטוגזית|סינית|יפנית|אמהרית/.test(name)) return 'אנגלית';
    if (/מתמטיקה/.test(name)) return 'מתמטיקה';
    if (/(?:^|[^א-ת])(?:פיזיקה|כימיה|ביולוגיה|מדעי המחשב|הנדסת תוכנה|יסודות תורת המחשב|אלקטרוניקה ומחשבים|מערכות אלקטרוניות|ניתוח מערכות)(?=$|[^א-ת])/.test(name)) return 'דלי מלל';
    if (/רובוטיקה/.test(name)) return 'רבי מלל';
    if (/תנך|מקרא|ספרות|היסטוריה|אזרחות|פילוסופיה|גיאוגרפיה|גאוגרפיה|מגדר|כלכלה חברתית|מדעי החברה|תקשורת|סוציולוגיה|מחשבת ישראל|תושבע|אומנות|אמנות|מוזיקה|מוסיקה|הרמוניה|תאוריה|תיאוריה|פיתוח שמיעה|הפקה|סדנה|הרכב|בקרת מכונות|מכטרוניקה/.test(name)) return 'רבי מלל';
    return '';
  }

  function resolveCluster(subject, configuredMap) {
    const key = text(subject);
    if (!key) return '';
    if (configuredMap && Object.prototype.hasOwnProperty.call(configuredMap, key)) {
      const override = text(configuredMap[key]);
      return OFFICIAL_CATEGORIES.includes(override) ? override : '';
    }
    const resolved = resolveDefaultCluster(key);
    return OFFICIAL_CATEGORIES.includes(resolved) ? resolved : '';
  }

  function buildCategoryBySubject(subjects, configuredMap) {
    const result = {};
    const list = Array.isArray(subjects) ? subjects : [];
    for (const raw of list) {
      const subject = text(raw);
      if (!subject) continue;
      const cat = resolveCluster(subject, configuredMap);
      if (cat) result[subject] = cat;
    }
    if (configuredMap && typeof configuredMap === 'object') {
      for (const [subject, cat] of Object.entries(configuredMap)) {
        const cleanSubj = text(subject);
        const cleanCat = text(cat);
        if (!cleanSubj) continue;
        if (OFFICIAL_CATEGORIES.includes(cleanCat)) result[cleanSubj] = cleanCat;
        else delete result[cleanSubj];
      }
    }
    return result;
  }

  function mapToExcelColumn(accommodationText, sourceText, tags) {
    const clean = text(accommodationText);
    const n = norm(clean);
    if (!clean) return '';
    // Oral exam split: חנ"מ vs מחשב
    if (n === norm('בחינה בעל פה') || n === norm('בחינה בע"פ') || n === norm('בחינה בע״פ')) {
      return isSpecialEdSource(sourceText, tags) ? EXCEL_COLUMNS[4] : EXCEL_COLUMNS[5];
    }
    if (n === norm('בחינה בע"פ (חנ"מ)') || (n.includes('בעל פה') && isSpecialEdSource(sourceText, tags))) {
      return EXCEL_COLUMNS[4];
    }
    if (n === norm('בחינה בע"פ (במחשב)')) {
      return EXCEL_COLUMNS[5];
    }
    if (CATEGORY_MAP.has(clean)) return CATEGORY_MAP.get(clean);
    for (const [key, col] of CATEGORY_MAP.entries()) {
      if (norm(key) === n) return col;
    }
    // Pattern-based resilience for minor phrasing variations
    if (/תוספת זמן/.test(n)) return EXCEL_COLUMNS[0];
    if (/חדר שקט|כיתה מצומצמת/.test(n)) return EXCEL_COLUMNS[1];
    if (/הקראת|השמעת/.test(n)) return EXCEL_COLUMNS[2];
    if (/הקלדה|itest/.test(n)) return EXCEL_COLUMNS[3];
    if (/שאלון מותאם/.test(n)) return EXCEL_COLUMNS[6];
    if (/הגדלת שאלון/.test(n)) return EXCEL_COLUMNS[7];
    if (/דף נוסחאות/.test(n)) return EXCEL_COLUMNS[8];
    if (/שגיאות כתיב/.test(n)) return EXCEL_COLUMNS[9];
    if (/מילונית/.test(n)) return EXCEL_COLUMNS[10];
    if (/מתוקשב/.test(n)) return EXCEL_COLUMNS[11];
    if (/בוחן אנושי|מלווה לכבדי שמיעה/.test(n)) return EXCEL_COLUMNS[12];
    return clean;
  }

  function normalizeAccommodation(row) {
    const source = text(row?.source);
    const tags = Array.isArray(row?.tags) ? row.tags.map(text).filter(Boolean) : tagsOf(source);
    const rawAccommodation = text(row?.type || row?.accommodation);
    const subjects = splitSubjects(row?.subjects);
    const mapped = mapToExcelColumn(rawAccommodation, source, tags);
    const oral = norm(rawAccommodation) === norm('בחינה בעל פה') || norm(rawAccommodation) === norm('בחינה בע"פ');
    const type = oral ? mapped : (rawAccommodation || mapped);
    const category = EXCEL_COLUMNS.includes(mapped) ? mapped : (text(row?.category) || mapped || 'התאמה ללא שם');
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

  function matchesCategory(accommodation, selectedCategory, configuredMap) {
    if (!accommodation) return false;
    const selected = text(selectedCategory);
    if (!selected || selected === 'all' || norm(selected) === 'כל המקצועות' || norm(selected) === 'כל הקטגוריות') {
      return true;
    }
    if (accommodation.appliesToAllSubjects) return true;
    const subjects = Array.isArray(accommodation.subjects) ? accommodation.subjects : splitSubjects(accommodation.subjects);
    if (subjects.some(s => norm(s) === 'כל המקצועות')) return true;

    const selectedNorm = norm(selected);
    const targetCluster = OFFICIAL_CATEGORIES.find(c => norm(c) === selectedNorm) || resolveCluster(selected, configuredMap);
    const targetNorm = norm(targetCluster || selected);

    // Spoken-language examiner / English dictionary accommodations belong to אנגלית
    if (targetNorm === norm('אנגלית')) {
      const typeNorm = norm(accommodation.type || accommodation.category);
      if (/שפה דבורה|מילונית לאנגלית/.test(typeNorm)) return true;
    }

    return subjects.some(rawSubj => {
      const s = text(rawSubj);
      if (!s) return false;
      const sNorm = norm(s);
      if (sNorm === 'כל המקצועות') return true;
      if (sNorm === targetNorm || sNorm.startsWith(targetNorm + ':')) return true;
      if (targetNorm === norm('עברית') && /עברית|לשון|הבעה|הבנה/.test(sNorm)) return true;
      if (targetNorm === norm('אנגלית') && /אנגלית|שפה דבורה/.test(sNorm)) return true;
      if (targetNorm === norm('מתמטיקה') && /מתמטיקה/.test(sNorm)) return true;
      const resolved = resolveCluster(s, configuredMap);
      if (resolved && norm(resolved) === targetNorm) return true;
      return false;
    });
  }

  // Backward-compatible alias
  function matchesSubject(accommodation, selectedSubject, configuredMap) {
    return matchesCategory(accommodation, selectedSubject, configuredMap);
  }

  function stripBracketedId(value) {
    return text(value).replace(/\s*\[\s*\d+\s*\]\s*/g, ' ').replace(/\s+/g, ' ').trim();
  }

  const LOOSE_CLASS_CODE_RE = /(^|[^\u0590-\u05FFA-Za-z0-9])(?:י(?:["״'׳”“’‘`]*[אב])?|ט)["״'׳”“’‘`]*\s*-?\s*\d+(?:\s*[-–—]\s*(?:(?:י(?:["״'׳”“’‘`]*[אב])?|ט)["״'׳”“’‘`]*\s*-?\s*\d+|\d+))?(?=$|[^\u0590-\u05FFA-Za-z0-9])/gu;

  function stripRawClassCodes(value) {
    return stripBracketedId(value)
      .replace(LOOSE_CLASS_CODE_RE, '$1')
      .replace(/[-–—]{1,}/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[\s·•,;]+|[\s·•,;]+$/g, '')
      .trim();
  }

  function summarizeGroupComposition(members) {
    if (!Array.isArray(members) || !members.length) return null;
    const byClass = new Map();
    const byGrade = new Map();
    let total = 0;
    for (const m of members) {
      if (!m) continue;
      total++;
      const classKey = text(m.homeroom || m.classKey || m.homeroomLabel) || 'ללא כיתה';
      const label = text(m.homeroomLabel || m.classLabel) || classKey;
      const gKey = normGrade(m.grade || m.gradeKey || classKey);
      const entry = byClass.get(classKey) || { classKey, label, gradeKey: gKey, count: 0 };
      entry.count++;
      if (!entry.gradeKey && gKey) entry.gradeKey = gKey;
      byClass.set(classKey, entry);
      if (gKey) byGrade.set(gKey, (byGrade.get(gKey) || 0) + 1);
    }
    if (!total) return null;

    const classCounts = [...byClass.values()].sort((a, b) =>
      b.count - a.count || naturalSort(a.label, b.label));
    const gradeCounts = [...byGrade.entries()]
      .map(([gradeKey, count]) => ({ gradeKey, label: gradeLabel(gradeKey) || gradeKey, count }))
      .sort((a, b) => b.count - a.count || gradeOrd(a.gradeKey) - gradeOrd(b.gradeKey));
    const dominantGradeKey = gradeCounts[0]?.gradeKey || '';
    const grades = [...byGrade.keys()].sort((a, b) => gradeOrd(a) - gradeOrd(b));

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

    return { total, classCounts, gradeCounts, dominantGradeKey, grades, summary };
  }

  function parseGroupMeta(row) {
    const rawName = stripBracketedId(row?.displayName || row?.groupName || row?.name || row?.rawGroupName);
    const subject = text(row?.subject);
    const teacher = text(row?.teacherName || row?.teacher);
    const id = text(row?.groupId || row?.id || `${subject}|${teacher}|${rawName}`);
    const grade = normGrade(row?.gradeKey || row?.grade);
    const displayName = rawName || subject;
    return { id, name: displayName, displayName, subject, teacher, grade };
  }

  function formatGroupLabel(g, { omitSubject = false } = {}) {
    if (!g || typeof g !== 'object') return '';
    const subject = text(g.subject);
    const teacher = text(g.teacher);
    const comp = text(g.composition);
    let base = comp || stripRawClassCodes(g.displayName || g.name || '');

    if (omitSubject) {
      // Teacher · Animal composition (e.g. "רמי בר · למור (14)")
      if (!comp && subject && base) {
        const subjNorm = norm(subject);
        const baseNorm = norm(base);
        if (baseNorm === subjNorm) {
          base = '';
        } else if (baseNorm.startsWith(subjNorm)) {
          const stripped = base.slice(subject.length).replace(/^[\s\-–—·•:]+/, '').trim();
          base = stripped;
        }
      }
      const parts = [];
      if (teacher) parts.push(teacher);
      if (base && (!teacher || !norm(base).includes(norm(teacher)))) {
        parts.push(base);
      }
      if (!parts.length) parts.push(subject || 'קבוצת לימוד');
      return parts.join(' · ');
    }

    const parts = [];
    if (subject) parts.push(subject);
    if (teacher && (!base || !norm(base).includes(norm(teacher)))) parts.push(teacher);
    if (base && norm(base) !== norm(subject)) parts.push(base);
    return parts.join(' · ');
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

    // 1. Lean allow-listed student records only
    for (const row of rosterRows) {
      if (!row || typeof row !== 'object') continue;
      const id = idKey(row.tz || row.id);
      if (!id || studentsById.has(id)) continue;
      const name = text(row.name || row.studentName) ||
        [text(row.firstName), text(row.lastName)].filter(Boolean).join(' ');
      const homeroom = text(row.homeroom || row.classKey);
      const grade = normGrade(row.gradeKey || row.grade || homeroom);
      const resolvedLabel = typeof classLabelFn === 'function' ? text(classLabelFn(homeroom)) : '';
      const homeroomLabel = (resolvedLabel && resolvedLabel !== 'ללא כיתה' ? resolvedLabel : '') ||
        text(row.className) ||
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
          name: meta.name,
          displayName: meta.displayName,
          _studentIds: new Set()
        });
      } else {
        const existing = groupsById.get(meta.id);
        if (!existing.subject && meta.subject) existing.subject = meta.subject;
        if (!existing.teacher && meta.teacher) existing.teacher = meta.teacher;
        if (!existing.name && meta.name) existing.name = meta.name;
        if (!existing.displayName && meta.displayName) existing.displayName = meta.displayName;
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

    const cleanOverrides = configuredClusters && typeof configuredClusters === 'object'
      ? Object.fromEntries(Object.entries(configuredClusters)
          .map(([k, v]) => [text(k), text(v)])
          .filter(([k, v]) => k && (v === '' || OFFICIAL_CATEGORIES.includes(v))))
      : {};

    const allSubjects = new Set();
    const enrichedGroups = [];
    for (const g of groupsById.values()) {
      if (!g.teacher && teacherByGroupId.has(g.id)) g.teacher = teacherByGroupId.get(g.id);
      if (g.subject) allSubjects.add(g.subject);
      const members = [...g._studentIds].map(sid => studentsById.get(sid)).filter(Boolean);
      const comp = summarizeGroupComposition(members);
      const grades = comp && comp.grades.length
        ? comp.grades
        : (g.grade ? [normGrade(g.grade)] : []);
      const primaryGrade = comp?.dominantGradeKey || grades[0] || normGrade(g.grade);
      const composition = comp?.summary || '';
      const displayName = composition || stripRawClassCodes(g.displayName || g.name || '') || g.subject;
      const category = resolveCluster(g.subject || g.name, cleanOverrides);

      const enriched = {
        id: g.id,
        grade: primaryGrade,
        grades,
        subject: g.subject,
        category,
        teacher: g.teacher,
        name: displayName,
        displayName,
        composition,
        studentCount: members.length
      };
      enriched.label = formatGroupLabel(enriched, { omitSubject: true });
      enrichedGroups.push(enriched);

      const compact = {
        id: enriched.id,
        subject: enriched.subject,
        category: enriched.category,
        teacher: enriched.teacher,
        name: enriched.displayName,
        displayName: enriched.displayName,
        composition: enriched.composition
      };
      for (const student of members) {
        if (!student.groups.some(x => x.id === enriched.id)) {
          student.groups.push(compact);
        }
      }
    }

    // 3. Link accommodations by ID with safe unique-name fallback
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
          existing.category === acc.category &&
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
          existing.category === acc.category &&
          existing.source === acc.source &&
          existing.subjects.join('|') === acc.subjects.join('|')
        );
        if (!dup) ghost.accommodations.push(acc);
      }
    }

    const allStudents = [...studentsById.values(), ...unmatchedByKey.values()].map(s => {
      s.groups.sort((a, b) => naturalSort(a.subject || a.name, b.subject || b.name) || naturalSort(a.teacher, b.teacher));
      s.accommodations.sort((a, b) => {
        const ia = EXCEL_COLUMNS.indexOf(a.category);
        const ib = EXCEL_COLUMNS.indexOf(b.category);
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

    const groups = enrichedGroups
      .filter(g => g.subject || g.displayName)
      .sort((a, b) =>
        naturalSort(a.subject || a.displayName, b.subject || b.displayName) ||
        naturalSort(a.teacher || 'תתת', b.teacher || 'תתת') ||
        naturalSort(a.composition || a.displayName, b.composition || b.displayName));

    const categoryBySubject = buildCategoryBySubject([...allSubjects], cleanOverrides);

    return {
      updatedAt: Number.isFinite(updatedAt) ? updatedAt : Date.now(),
      students: allStudents,
      groups,
      unmatchedCount,
      configuredClusters: cleanOverrides,
      categoryBySubject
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
      if (FORBIDDEN_FIELDS.has(k)) {
        const isGroupGradeLevels = k === 'grades' && /^groups\[\d+\]\.grades$/.test(nextPath) &&
          Array.isArray(v) && v.every(item => typeof item === 'string' && Object.prototype.hasOwnProperty.call(GRADE_ORDER, item));
        if (!isGroupGradeLevels) found.push(nextPath);
      }
      if (v && typeof v === 'object') found.push(...hasForbiddenFields(v, nextPath));
    }
    return found;
  }

  function groupHasGrade(g, gradeFilter) {
    if (!gradeFilter || gradeFilter === 'all') return true;
    const wanted = normGrade(gradeFilter);
    if (Array.isArray(g.grades) && g.grades.length) {
      return g.grades.some(gr => normGrade(gr) === wanted);
    }
    return normGrade(g.grade) === wanted;
  }

  function groupsForCategory(snapshot, { grade = 'all', category = '' } = {}) {
    const gFilter = grade && grade !== 'all' ? normGrade(grade) : '';
    const catNorm = norm(category);
    const configured = snapshot?.configuredClusters || {};
    return (snapshot?.groups || []).filter(g => {
      if (gFilter && !groupHasGrade(g, gFilter)) return false;
      if (!catNorm || catNorm === 'all' || catNorm === norm('כל הקטגוריות')) return true;
      const gCat = g.category || resolveCluster(g.subject || g.name, configured);
      return norm(gCat) === catNorm;
    });
  }

  function subjectsForCategory(snapshot, { grade = 'all', category = '' } = {}) {
    const groups = groupsForCategory(snapshot, { grade, category });
    const set = new Set();
    for (const g of groups) {
      const subj = text(g.subject);
      if (subj) set.add(subj);
    }
    return [...set].sort(naturalSort);
  }

  function groupsForSubject(snapshot, { grade = 'all', category = '', subject = '' } = {}) {
    const subjNorm = norm(subject);
    if (!subjNorm) return [];
    return groupsForCategory(snapshot, { grade, category })
      .filter(g => norm(g.subject) === subjNorm)
      .sort((a, b) =>
        naturalSort(a.teacher || 'תתת', b.teacher || 'תתת') ||
        naturalSort(a.composition || a.displayName || a.name, b.composition || b.displayName || b.name)
      );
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
    category = null,
    categories = null,
    homeroom = 'all',
    mashovSubject = 'all',
    groupId = 'all',
    showAllAccommodations = false
  } = {}) {
    const students = Array.isArray(snapshot?.students) ? snapshot.students : [];
    const configured = snapshot?.configuredClusters || {};
    const selectedCategory = category || subject || 'all';
    const gFilter = grade && grade !== 'all' ? normGrade(grade) : '';
    const catSet = Array.isArray(categories) && categories.length ? new Set(categories) : null;
    const hFilter = homeroom && homeroom !== 'all' ? text(homeroom) : '';
    const subjFilter = mashovSubject && mashovSubject !== 'all' ? norm(mashovSubject) : '';
    const grpFilter = groupId && groupId !== 'all' ? text(groupId) : '';

    const result = [];
    for (const s of students) {
      if (!Array.isArray(s.accommodations) || !s.accommodations.length) continue;
      if (gFilter && normGrade(s.grade) !== gFilter) continue;
      if (hFilter && s.homeroom !== hFilter && s.homeroomLabel !== hFilter) continue;
      if (subjFilter && !(s.groups || []).some(g => norm(g.subject) === subjFilter)) continue;
      if (grpFilter && !(s.groups || []).some(g => g.id === grpFilter)) continue;

      const relevant = s.accommodations.filter(acc => {
        if (!showAllAccommodations && !matchesCategory(acc, selectedCategory, configured)) return false;
        if (catSet && !catSet.has(acc.category) && !catSet.has(acc.type)) return false;
        return true;
      });
      if (!relevant.length) continue;
      result.push({ student: s, accommodations: relevant });
    }
    return result;
  }

  /**
   * Builds the fixed 13-column (+ optional 14th "התאמות נוספות" column) Office Excel matrix.
   * Accepts either a `snapshot` (with filter options) or an already-filtered array of `{ student, accommodations }` records.
   */
  function buildExcelMatrix(recordsOrSnapshot, options = {}) {
    const records = Array.isArray(recordsOrSnapshot)
      ? recordsOrSnapshot
      : filterStudentsWithAccommodations(recordsOrSnapshot, options);

    const hideEmpty = options.hideEmpty === true;
    const colMaps = new Map(EXCEL_COLUMNS.map(title => [title, new Map()]));
    const extraMap = new Map();
    const eligibleIds = new Set();

    for (const entry of records) {
      const student = entry?.student;
      const accs = Array.isArray(entry?.accommodations) ? entry.accommodations : [];
      if (!student || !accs.length) continue;
      const sid = student.id || student.name;
      eligibleIds.add(sid);

      for (const rawAcc of accs) {
        const acc = rawAcc.category ? rawAcc : normalizeAccommodation(rawAcc);
        const mapped = mapToExcelColumn(acc.type || acc.category, acc.source, acc.tags);
        const targetMap = colMaps.has(mapped) ? colMaps.get(mapped) : extraMap;
        if (!targetMap.has(sid)) {
          targetMap.set(sid, { student, accommodations: [] });
        }
        targetMap.get(sid).accommodations.push(acc);
      }
    }

    const sortCells = map => [...map.values()].sort((a, b) =>
      naturalSort(a.student.name, b.student.name) ||
      naturalSort(a.student.homeroomLabel, b.student.homeroomLabel)
    );

    const columns = EXCEL_COLUMNS.map((title, index) => ({
      index: index + 1,
      key: title,
      title,
      isExtra: false,
      cells: sortCells(colMaps.get(title))
    }));

    const extraCells = sortCells(extraMap);
    const hasExtraColumn = extraCells.length > 0;
    if (hasExtraColumn) {
      columns.push({
        index: EXCEL_COLUMNS.length + 1,
        key: EXTRA_COLUMN_TITLE,
        title: EXTRA_COLUMN_TITLE,
        isExtra: true,
        cells: extraCells
      });
    }

    const visibleColumns = hideEmpty ? columns.filter(c => c.cells.length > 0) : columns;
    const rowCount = visibleColumns.reduce((max, c) => Math.max(max, c.cells.length), 0);
    const totalAllocationsCount = visibleColumns.reduce((sum, c) => sum + c.cells.length, 0);

    return {
      columns: visibleColumns,
      allColumnsCount: columns.length,
      rowCount,
      eligibleStudentsCount: eligibleIds.size,
      totalAllocationsCount,
      hasExtraColumn
    };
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
      const ia = EXCEL_COLUMNS.indexOf(a.category);
      const ib = EXCEL_COLUMNS.indexOf(b.category);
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
    const selectedCategory = text(filters.category || filters.subject);
    const isAllCategories = !selectedCategory || selectedCategory === 'all' || norm(selectedCategory) === 'כל המקצועות' || norm(selectedCategory) === 'כל הקטגוריות';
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
          if (isAllCategories) return true;
          const gCat = g.category || resolveCluster(g.subject || g.name, configured);
          const targetCat = OFFICIAL_CATEGORIES.find(c => norm(c) === norm(selectedCategory)) || resolveCluster(selectedCategory, configured);
          if (gCat && targetCat && norm(gCat) === norm(targetCat)) return true;
          return norm(g.subject || g.name) === norm(selectedCategory);
        });

        if (candidateGroups.length === 0) {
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
    OFFICIAL_CATEGORIES,
    CLUSTERS,
    EXCEL_COLUMNS,
    CATEGORIES,
    EXTRA_COLUMN_TITLE,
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
    buildCategoryBySubject,
    mapToExcelColumn,
    normalizeAccommodation,
    matchesCategory,
    matchesSubject,
    summarizeGroupComposition,
    stripRawClassCodes,
    formatGroupLabel,
    groupHasGrade,
    groupsForCategory,
    subjectsForCategory,
    groupsForSubject,
    buildSnapshot,
    hasForbiddenFields,
    searchStudents,
    filterStudentsWithAccommodations,
    buildExcelMatrix,
    groupByType,
    groupByStudyGroup
  };
});
