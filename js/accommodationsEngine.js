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
    'tracking', 'phone', 'email', 'address', 'birthDate',
    'source', 'tags'
  ]);

  const text = value => String(value ?? '').replace(/\s+/g, ' ').trim();
  const idKey = value => String(value ?? '').replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  const OPAQUE_ID_RE = /^ac_[0-9a-f]{16}$/i;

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

  function generateOpaqueStudentKey(usedKeys = null) {
    const blocked = usedKeys instanceof Set ? usedKeys : null;
    for (let attempt = 0; attempt < 200; attempt++) {
      const candidate = 'ac_' + randomHex16();
      if (!blocked || !blocked.has(candidate)) {
        if (blocked) blocked.add(candidate);
        return candidate;
      }
    }
    const fallback = 'ac_' + randomHex16();
    if (blocked) blocked.add(fallback);
    return fallback;
  }
  const stripQuotes = value => String(value ?? '').replace(/["״׳'`’‘”]/g, '');
  const norm = value => stripQuotes(value).replace(/\s+/g, ' ').trim().toLocaleLowerCase('he');
  const normName = value => norm(value).replace(/[-–—]/g, ' ').replace(/\s+/g, ' ').trim();
  const naturalSort = (a, b) => String(a ?? '').localeCompare(String(b ?? ''), 'he', { numeric: true });

  const GRADE_ORDER = { 'ט': 9, 'י': 10, 'יא': 11, 'יב': 12 };
  const GRADE_LABELS = { 'ט': "ט'", 'י': "י'", 'יא': 'י"א', 'יב': 'י"ב' };

  /**
   * Strict grade normalizer matching Util.normGrade (high school + ט only).
   * Always returns one of: 'י' | 'יא' | 'יב' | 'ט' | '' — never returns raw text.
   */
  const normGrade = value => {
    const s = stripQuotes(value).replace(/שכבה|שכבת|כיתה|כיתת|\s|\.|-|\//g, '');
    if (!s) return '';
    if (/^(?:12|יב)\d*$/.test(s)) return 'יב';
    if (/^(?:11|יא)\d*$/.test(s)) return 'יא';
    if (/^(?:10|י)\d*$/.test(s)) return 'י';
    if (/^(?:9|ט)\d*$/.test(s)) return 'ט';
    return '';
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
    const rawSource = text(row?.source);
    const rawTags = Array.isArray(row?.tags) ? row.tags.map(text).filter(Boolean) : tagsOf(rawSource);
    const rawAccommodation = text(row?.type || row?.accommodation);
    const subjects = splitSubjects(row?.subjects);
    const mapped = mapToExcelColumn(rawAccommodation, rawSource, rawTags);
    const oral = norm(rawAccommodation) === norm('בחינה בעל פה') || norm(rawAccommodation) === norm('בחינה בע"פ');
    const type = oral ? mapped : (rawAccommodation || mapped);
    const category = EXCEL_COLUMNS.includes(mapped) ? mapped : (text(row?.category) || mapped || 'התאמה ללא שם');
    const appliesToAllSubjects = Boolean(row?.appliesToAllSubjects) ||
      subjects.some(s => norm(s) === 'כל המקצועות');
    return {
      type: type || category,
      category,
      subjects,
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

  function removeLabelPart(value, part) {
    const cleanPart = norm(part);
    if (!cleanPart) return value;
    const escRe = ch => ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const phrase = cleanPart.split(' ').map(word =>
      [...word].map(escRe).join('["\'״׳”“’‘`]*')).join('\\s+');
    return String(value ?? '').replace(
      new RegExp(`(^|[^\\u0590-\\u05FFA-Za-z0-9])${phrase}(?=$|[^\\u0590-\\u05FFA-Za-z0-9])`, 'giu'),
      '$1'
    );
  }

  /**
   * Mirrors GroupTransfers.extractGroupDescriptor: pulls clean descriptors like
   * "5 יח\"ל", "4 יח\"ל", "מגמה" without raw class codes (י1-י3) or [groupId].
   */
  function extractGroupDescriptor(rawName, subject, teacher, units) {
    const cleaned = text(rawName)
      .replace(/\s*\[\d+\]\s*/g, ' ')
      .replace(/\(\s*\d+\s*[^)]*\)\s*$/g, ' ');
    let rest = removeLabelPart(removeLabelPart(cleaned, subject), teacher)
      .replace(LOOSE_CLASS_CODE_RE, '$1')
      .replace(/[-–—]{1,}/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[\s·•,;]+|[\s·•,;]+$/g, '')
      .trim();
    // Ignore standalone grade tokens like "י", "יא", "יב"
    if (normGrade(rest) && stripQuotes(rest).replace(/שכבה|כיתה|\s|\./g, '').length <= 3) rest = '';
    const parts = [];
    if (rest && !norm(subject).includes(norm(rest))) parts.push(rest);
    const numUnits = Number(units);
    if (Number.isFinite(numUnits) && numUnits > 0 && !/יח["״'׳]?ל/.test(`${subject} ${rest}`)) {
      parts.push(`${numUnits} יח"ל`);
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
    const gradeKeys = [...byGrade.keys()].filter(Boolean).sort((a, b) => gradeOrd(a) - gradeOrd(b));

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

    const gradeCountsMap = Object.fromEntries(
      gradeKeys.map(gk => [gk, byGrade.get(gk) || 0])
    );

    return { total, classCounts, gradeCounts, gradeCountsMap, dominantGradeKey, gradeKeys, summary };
  }

  function parseGroupMeta(row) {
    const rawName = text(row?.rawGroupName || row?.groupName || row?.displayName || row?.name);
    const subject = text(row?.subject);
    const teacher = text(row?.teacherName || row?.teacher);
    const id = text(row?.groupId || row?.id || `${subject}|${teacher}|${stripBracketedId(rawName)}`);
    const grade = normGrade(row?.gradeKey || row?.grade);
    const units = row?.units;
    const descriptor = text(row?.descriptor) || extractGroupDescriptor(rawName, subject, teacher, units);
    return { id, rawName, subject, teacher, grade, descriptor };
  }

  function isTeacherOnlyGroupSubject(subject) {
    const n = norm(subject);
    return /^אנגלית(?:\b|$)/.test(n) || /^מתמטיקה(?:\b|$)/.test(n);
  }

  /**
   * Builds display labels for study group chips/print/copy.
   * For English & Math (all grades): teacher name only (no classes, no inferred units);
   * if the same teacher has 2+ groups in the list, disambiguates deterministically
   * by studentCount desc then id asc: "דן מלול", "דן מלול #2", "דן מלול #3".
   * For all other subjects: preserves full school animal-name composition.
   */
  function buildGroupChipLabels(groups, subject) {
    const list = Array.isArray(groups) ? groups : [];
    const labels = new Map();
    if (!isTeacherOnlyGroupSubject(subject)) {
      for (const g of list) {
        if (!g || !g.id) continue;
        labels.set(g.id, formatGroupLabel(g, { omitSubject: true }));
      }
      return labels;
    }

    const byTeacher = new Map();
    for (const g of list) {
      if (!g || !g.id) continue;
      const teacher = text(g.teacher);
      if (!teacher) {
        labels.set(g.id, formatGroupLabel(g, { omitSubject: true }));
        continue;
      }
      const key = norm(teacher);
      if (!byTeacher.has(key)) byTeacher.set(key, { teacher, items: [] });
      byTeacher.get(key).items.push(g);
    }

    for (const { teacher, items } of byTeacher.values()) {
      const sorted = [...items].sort((a, b) =>
        (Number(b.studentCount) || 0) - (Number(a.studentCount) || 0) ||
        naturalSort(a.id, b.id)
      );
      sorted.forEach((g, idx) => {
        labels.set(g.id, idx === 0 ? teacher : `${teacher} #${idx + 1}`);
      });
    }
    return labels;
  }

  function formatGroupLabel(g, { omitSubject = false } = {}) {
    if (!g || typeof g !== 'object') return '';
    const subject = text(g.subject);
    const teacher = text(g.teacher);
    const descriptor = text(g.descriptor);
    const comp = text(g.composition);
    const fallback = !comp ? stripRawClassCodes(g.displayName || g.name || '') : '';
    const body = comp || (fallback && norm(fallback) !== norm(subject) ? fallback : '');

    const rawParts = omitSubject
      ? [teacher, descriptor, body]
      : [subject, teacher, descriptor, body];

    const seen = new Set();
    const parts = rawParts.filter(part => {
      const k = norm(part);
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    if (!parts.length) return subject || 'קבוצת לימוד';
    return parts.join(' · ');
  }

  /**
   * Returns a student's group IDs from lean `groupIds` or legacy `groups`.
   */
  function studentGroupIds(student) {
    if (!student || typeof student !== 'object') return [];
    if (Array.isArray(student.groupIds)) return student.groupIds.map(text).filter(Boolean);
    if (Array.isArray(student.groups)) {
      return student.groups.map(g => text(typeof g === 'string' ? g : g?.id)).filter(Boolean);
    }
    return [];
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

    // 1. Lean allow-listed student records only (groupIds array — NO duplicated group objects!)
    for (const row of rosterRows) {
      if (!row || typeof row !== 'object') continue;
      if (row.hidden === true) continue;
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
        groupIds: [],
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
          descriptor: meta.descriptor,
          _studentIds: new Set()
        });
      } else {
        const existing = groupsById.get(meta.id);
        if (!existing.subject && meta.subject) existing.subject = meta.subject;
        if (!existing.teacher && meta.teacher) existing.teacher = meta.teacher;
        if (!existing.descriptor && meta.descriptor) existing.descriptor = meta.descriptor;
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
      const fallbackGrade = normGrade(g.grade);
      const gradeKeys = comp && comp.gradeKeys.length
        ? comp.gradeKeys
        : (fallbackGrade ? [fallbackGrade] : []);
      const primaryGrade = comp?.dominantGradeKey || gradeKeys[0] || fallbackGrade;
      const composition = comp?.summary || '';
      const category = resolveCluster(g.subject, cleanOverrides);

      // Lean group entry (stored once in snapshot.groups, zero redundant label/name/displayName bloat)
      const leanGroup = {
        id: g.id,
        grade: primaryGrade,
        gradeKeys,
        gradeCounts: comp?.gradeCountsMap || {},
        subject: g.subject,
        category,
        teacher: g.teacher,
        composition,
        descriptor: g.descriptor || '',
        studentCount: members.length
      };
      enrichedGroups.push(leanGroup);

      for (const student of members) {
        if (!student.groupIds.includes(leanGroup.id)) {
          student.groupIds.push(leanGroup.id);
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
          existing.subjects.join('|') === acc.subjects.join('|')
        );
        if (!dup) student.accommodations.push(acc);
      } else {
        unmatchedCount++;
        const fallbackKey = rowId || `name:${normName(rowName)}`;
        if (!fallbackKey || fallbackKey === 'name:') continue;
        if (!unmatchedByKey.has(fallbackKey)) {
          unmatchedByKey.set(fallbackKey, {
            id: fallbackKey,
            name: rowName || 'ללא שם',
            grade: '',
            homeroom: '',
            homeroomLabel: 'לא שויך',
            groupIds: [],
            accommodations: [],
            unmatched: true
          });
        }
        const ghost = unmatchedByKey.get(fallbackKey);
        const dup = ghost.accommodations.some(existing =>
          existing.type === acc.type &&
          existing.category === acc.category &&
          existing.subjects.join('|') === acc.subjects.join('|')
        );
        if (!dup) ghost.accommodations.push(acc);
      }
    }

    // Replace internal linking IDs (tz) with fresh random opaque keys so zero student ID numbers ever enter the snapshot
    const usedOpaqueIds = new Set();
    const allStudents = [...studentsById.values(), ...unmatchedByKey.values()].map(s => {
      s.accommodations.sort((a, b) => {
        const ia = EXCEL_COLUMNS.indexOf(a.category);
        const ib = EXCEL_COLUMNS.indexOf(b.category);
        if (ia !== -1 && ib !== -1) return ia - ib;
        if (ia !== -1) return -1;
        if (ib !== -1) return 1;
        return naturalSort(a.category, b.category);
      });
      if (!s.unmatched && s.accommodations.length > 0 && s.groupIds.length === 0) {
        s.noGroup = true;
      }
      return {
        ...s,
        id: OPAQUE_ID_RE.test(s.id) && !usedOpaqueIds.has(s.id)
          ? (usedOpaqueIds.add(s.id), s.id)
          : generateOpaqueStudentKey(usedOpaqueIds)
      };
    }).sort((a, b) => gradeOrd(a.grade) - gradeOrd(b.grade) ||
      naturalSort(a.homeroomLabel, b.homeroomLabel) ||
      naturalSort(a.name, b.name));

    const groups = enrichedGroups
      .filter(g => g.subject || g.composition || g.descriptor)
      .sort((a, b) =>
        naturalSort(a.subject || a.composition, b.subject || b.composition) ||
        naturalSort(a.teacher || 'תתת', b.teacher || 'תתת') ||
        naturalSort(a.descriptor, b.descriptor) ||
        naturalSort(a.composition, b.composition));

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

  /**
   * Client-side resilience layer: fills missing `composition`, `gradeKeys`, and `descriptor`
   * directly from `snapshot.students` so even older/partial Firestore snapshots display animal names
   * and multi-grade groups properly.
   */
  function hydrateSnapshot(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return snapshot;
    const students = Array.isArray(snapshot.students) ? snapshot.students : [];
    const rawGroups = Array.isArray(snapshot.groups) ? snapshot.groups : [];
    const configured = snapshot.configuredClusters || {};

    const membersByGroupId = new Map();
    for (const s of students) {
      for (const gid of studentGroupIds(s)) {
        if (!membersByGroupId.has(gid)) membersByGroupId.set(gid, []);
        membersByGroupId.get(gid).push(s);
      }
    }

    const groups = rawGroups.map(g => {
      if (!g || typeof g !== 'object') return g;
      const members = membersByGroupId.get(g.id) || [];
      const comp = members.length ? summarizeGroupComposition(members) : null;

      let gradeKeys = [];
      if (Array.isArray(g.gradeKeys) && g.gradeKeys.length) {
        gradeKeys = [...new Set(g.gradeKeys.map(normGrade).filter(Boolean))].sort((a, b) => gradeOrd(a) - gradeOrd(b));
      } else if (comp && comp.gradeKeys.length) {
        gradeKeys = comp.gradeKeys;
      } else if (Array.isArray(g.grades) && g.grades.length) {
        gradeKeys = [...new Set(g.grades.map(normGrade).filter(Boolean))].sort((a, b) => gradeOrd(a) - gradeOrd(b));
      } else {
        const single = normGrade(g.grade);
        if (single) gradeKeys = [single];
      }

      const composition = text(g.composition) || comp?.summary || '';
      const descriptor = text(g.descriptor) ||
        (!composition ? extractGroupDescriptor(g.displayName || g.name || '', g.subject, g.teacher) : '');
      const grade = normGrade(g.grade) || comp?.dominantGradeKey || gradeKeys[0] || '';
      const category = text(g.category) || resolveCluster(g.subject || g.name, configured);
      const studentCount = Number.isFinite(g.studentCount) ? g.studentCount : members.length;
      const gradeCounts = g.gradeCounts && typeof g.gradeCounts === 'object' && Object.keys(g.gradeCounts).length
        ? g.gradeCounts
        : (comp?.gradeCountsMap || {});

      return {
        id: g.id,
        grade,
        gradeKeys,
        gradeCounts,
        subject: text(g.subject),
        category,
        teacher: text(g.teacher),
        composition,
        descriptor,
        studentCount
      };
    });

    const cleanStudents = students.map(s => {
      if (!s || typeof s !== 'object' || !Array.isArray(s.accommodations)) return s;
      const cleanedAccs = s.accommodations.map(a => ({
        type: text(a?.type || a?.category),
        category: text(a?.category || a?.type),
        subjects: Array.isArray(a?.subjects) ? a.subjects : splitSubjects(a?.subjects),
        appliesToAllSubjects: Boolean(a?.appliesToAllSubjects)
      }));
      return { ...s, accommodations: cleanedAccs };
    });

    return { ...snapshot, students: cleanStudents, groups };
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

  function groupHasGrade(g, gradeFilter) {
    if (!gradeFilter || gradeFilter === 'all') return true;
    const wanted = normGrade(gradeFilter);
    if (!wanted) return false;
    const list = Array.isArray(g.gradeKeys) && g.gradeKeys.length
      ? g.gradeKeys
      : (Array.isArray(g.grades) && g.grades.length ? g.grades : null);
    if (list) return list.some(gr => normGrade(gr) === wanted);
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
        naturalSort(a.descriptor, b.descriptor) ||
        naturalSort(a.composition || a.displayName || a.name, b.composition || b.displayName || b.name)
      );
  }

  function searchStudents(snapshot, query, grade = 'all') {
    const students = Array.isArray(snapshot?.students) ? snapshot.students : [];
    const q = normName(query);
    const gFilter = grade && grade !== 'all' ? normGrade(grade) : '';

    return students.filter(s => {
      if (gFilter && normGrade(s.grade) !== gFilter) return false;
      if (!q) return false;
      const words = q.split(' ').filter(Boolean);
      const target = normName(s.name);
      return words.length > 0 && words.every(w => target.includes(w));
    }).sort((a, b) => naturalSort(a.name, b.name) || naturalSort(a.homeroomLabel, b.homeroomLabel));
  }

  function buildGroupLookup(snapshot) {
    const map = new Map();
    for (const g of snapshot?.groups || []) {
      if (g && g.id) map.set(g.id, g);
    }
    return map;
  }

  function studentGroupsResolved(student, groupLookup) {
    const out = [];
    if (Array.isArray(student.groupIds)) {
      for (const gid of student.groupIds) {
        const g = groupLookup.get(gid);
        if (g) out.push(g);
      }
      return out;
    }
    if (Array.isArray(student.groups)) {
      for (const g of student.groups) {
        if (!g) continue;
        const resolved = (typeof g === 'string' ? groupLookup.get(g) : groupLookup.get(g.id)) || (typeof g === 'object' ? g : null);
        if (resolved) out.push(resolved);
      }
    }
    return out;
  }

  const CORE_SUBJECT_ORDER = [
    { key: 'אנגלית', test: n => /^אנגלית(?:\b|$)/.test(n) },
    { key: 'מתמטיקה', test: n => /^מתמטיקה(?:\b|$)/.test(n) },
    { key: 'עברית', test: n => /^(?:עברית|לשון|הבעה|הבנה)(?:\b|:|$)/.test(n) },
    { key: 'היסטוריה', test: n => /^היסטוריה(?:\b|$)/.test(n) },
    { key: 'אזרחות', test: n => /^אזרחות(?:\b|$)/.test(n) },
    { key: 'ספרות', test: n => /^ספרות(?:\b|$)/.test(n) },
    { key: 'תנ״ך', test: n => /^(?:תנך|מקרא)(?:\b|$)/.test(n) }
  ];

  function isNonExamSubject(subject, configuredClusters) {
    const key = text(subject);
    if (!key) return true;
    if (configuredClusters && Object.prototype.hasOwnProperty.call(configuredClusters, key)) {
      const override = text(configuredClusters[key]);
      if (OFFICIAL_CATEGORIES.includes(override)) return false;
    }
    const n = norm(key);
    return /חינוך|מפגש בוקר|גוף ונפש|חנג מעשי|פרטני/.test(n);
  }

  function partitionGroupsForGrade(groups, grade) {
    const list = Array.isArray(groups) ? groups : [];
    const selectedGrade = grade && grade !== 'all' ? normGrade(grade) : '';
    if (!selectedGrade) return { primary: [...list], extra: [] };

    const primary = [];
    const extra = [];
    for (const g of list) {
      const counts = g?.gradeCounts && typeof g.gradeCounts === 'object' ? g.gradeCounts : {};
      const values = Object.values(counts).map(v => Number(v) || 0);
      const totalFromCounts = values.reduce((sum, n) => sum + n, 0);
      const total = totalFromCounts > 0 ? totalFromCounts : (Number(g?.studentCount) || 0);
      const countInGrade = Number(counts[selectedGrade]) || 0;

      const isPrimary =
        (countInGrade >= 4 && total > 0 && (countInGrade / total) >= 0.25) ||
        (countInGrade > 0 && total > 0 && (countInGrade / total) >= 0.5) ||
        (total === 0 && normGrade(g?.grade) === selectedGrade);

      if (isPrimary) primary.push(g);
      else extra.push(g);
    }
    return { primary, extra };
  }

  function catalogSubjectsForGrade(snapshot, grade = 'all') {
    const groups = groupsForCategory(snapshot, { grade, category: 'all' });
    const configured = snapshot?.configuredClusters || {};
    const bySubject = new Map();
    for (const g of groups) {
      const subj = text(g.subject);
      if (!subj || isNonExamSubject(subj, configured)) continue;
      if (!bySubject.has(subj)) {
        const cluster = g.category || snapshot?.categoryBySubject?.[subj] || resolveCluster(subj, configured);
        bySubject.set(subj, { subject: subj, cluster });
      }
    }
    const all = [...bySubject.values()];
    const core = [];
    const coreSet = new Set();
    for (const spec of CORE_SUBJECT_ORDER) {
      const matches = all
        .filter(item => !coreSet.has(item.subject) && spec.test(norm(item.subject)))
        .sort((a, b) => naturalSort(a.subject, b.subject));
      for (const item of matches) {
        core.push(item);
        coreSet.add(item.subject);
      }
    }
    const rest = all.filter(item => !coreSet.has(item.subject)).sort((a, b) => naturalSort(a.subject, b.subject));
    const ravMelalMajors = rest.filter(item => item.cluster === 'רבי מלל');
    const dalMelalMajors = rest.filter(item => item.cluster === 'דלי מלל');
    const otherSubjects = rest.filter(item => item.cluster !== 'רבי מלל' && item.cluster !== 'דלי מלל');
    return { core, ravMelalMajors, dalMelalMajors, otherSubjects, all };
  }

  function orderColumns(columns, columnOrder) {
    if (!Array.isArray(columnOrder) || !columnOrder.length) return columns;
    const rank = new Map(columnOrder.map((key, idx) => [key, idx]));
    return [...columns].sort((a, b) => {
      const ka = a.key || a.title;
      const kb = b.key || b.title;
      const ra = rank.has(ka) ? rank.get(ka) : Number.MAX_SAFE_INTEGER;
      const rb = rank.has(kb) ? rank.get(kb) : Number.MAX_SAFE_INTEGER;
      if (ra !== rb) return ra - rb;
      return 0;
    });
  }

  function filterStudentsWithAccommodations(snapshot, {
    grade = 'all',
    subject = 'all',
    category = null,
    categories = null,
    homeroom = 'all',
    mashovSubject = 'all',
    groupId = 'all',
    groupIds = null,
    showAllAccommodations = false
  } = {}) {
    const students = Array.isArray(snapshot?.students) ? snapshot.students : [];
    const groupLookup = buildGroupLookup(snapshot);
    const configured = snapshot?.configuredClusters || {};
    const selectedCategory = category || subject || 'all';
    const gFilter = grade && grade !== 'all' ? normGrade(grade) : '';
    const catSet = Array.isArray(categories) && categories.length ? new Set(categories) : null;
    const hFilter = homeroom && homeroom !== 'all' ? text(homeroom) : '';
    const subjFilter = mashovSubject && mashovSubject !== 'all' ? norm(mashovSubject) : '';
    const grpIdsSet = Array.isArray(groupIds) && groupIds.length
      ? new Set(groupIds.map(text).filter(Boolean))
      : (groupId && groupId !== 'all' ? new Set([text(groupId)]) : null);

    const result = [];
    for (const s of students) {
      if (!Array.isArray(s.accommodations) || !s.accommodations.length) continue;
      if (gFilter && normGrade(s.grade) !== gFilter) continue;
      if (hFilter && s.homeroom !== hFilter && s.homeroomLabel !== hFilter) continue;
      if (grpIdsSet && !studentGroupIds(s).some(gid => grpIdsSet.has(gid))) continue;
      if (subjFilter) {
        const sGroups = studentGroupsResolved(s, groupLookup);
        if (!sGroups.some(g => norm(g.subject) === subjFilter)) continue;
      }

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

    const ordered = orderColumns(columns, options.columnOrder).map((col, idx) => ({ ...col, index: idx + 1 }));
    const visibleColumns = hideEmpty ? ordered.filter(c => c.cells.length > 0) : ordered;
    const rowCount = visibleColumns.reduce((max, c) => Math.max(max, c.cells.length), 0);
    const totalAllocationsCount = visibleColumns.reduce((sum, c) => sum + c.cells.length, 0);

    return {
      columns: visibleColumns,
      allColumnsCount: ordered.length,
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
    const groupLookup = buildGroupLookup(snapshot);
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
            unmatched: Boolean(entry.student.unmatched),
            students: []
          });
        }
        bucketMap.get(key).students.push(entry);
      }
    } else {
      const selectedGroupId = filters.groupId && filters.groupId !== 'all' ? text(filters.groupId) : '';
      for (const entry of items) {
        const sGroups = studentGroupsResolved(entry.student, groupLookup);
        const candidateGroups = sGroups.filter(g => {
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
                grade: g.grade || entry.student.grade,
                subject: g.subject,
                teacher: g.teacher,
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
    extractGroupDescriptor,
    summarizeGroupComposition,
    stripRawClassCodes,
    isTeacherOnlyGroupSubject,
    buildGroupChipLabels,
    formatGroupLabel,
    studentGroupIds,
    groupHasGrade,
    groupsForCategory,
    subjectsForCategory,
    groupsForSubject,
    isNonExamSubject,
    partitionGroupsForGrade,
    catalogSubjectsForGrade,
    orderColumns,
    buildSnapshot,
    hydrateSnapshot,
    hasForbiddenFields,
    searchStudents,
    filterStudentsWithAccommodations,
    buildExcelMatrix,
    groupByType,
    groupByStudyGroup
  };
});
