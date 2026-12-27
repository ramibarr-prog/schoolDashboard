/* =====================================================================
   config.js – כלי עזר כלליים + שכבת שמירה (localStorage):
   מצבת חניכים עליונה, קובצי משנה עם חותמת עדכניות, כללי זכאות
   וחריגים לפי ת.ז.
   ===================================================================== */

const Util = {
  /* המערכת מיועדת לתיכון (י-יב). שכבות ז-ט מוכרות רק כדי לסנן אותן החוצה */
  GRADE_KEYS: ['י', 'יא', 'יב'],
  JUNIOR_KEYS: ['ז', 'ח', 'ט'],
  GRADE_LABEL: { 'ז': "ז'", 'ח': "ח'", 'ט': "ט'", 'י': "י'", 'יא': 'י"א', 'יב': 'י"ב' },
  ORD: { 'ז': 7, 'ח': 8, 'ט': 9, 'י': 10, 'יא': 11, 'יב': 12 },

  isJunior(key) { return Util.JUNIOR_KEYS.includes(key); },
  gl(key) { return Util.GRADE_LABEL[key] || key || '—'; },
  ord(key) { return Util.ORD[key] || 0; },

  stripQuotes(s) { return String(s ?? '').replace(/["'״׳”“’‘`]/g, ''); },
  norm(s) { return Util.stripQuotes(s).replace(/\s+/g, ' ').trim(); },

  normQuestionnaireCode(value) {
    const code = String(value ?? '').trim();
    return /^\d+$/.test(code) ? code.replace(/^0+(?=\d)/, '') : code;
  },

  esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  },

  uid(prefix = 'id') { return `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`; },

  matchKeywords(text, keywords) {
    const t = Util.norm(text);
    if (!t) return false;
    return (keywords || []).some(k => { const n = Util.norm(k); return n && t.includes(n); });
  },

  /** מזהה שכבה מנורמל: ח / ט / י / יא / יב (או מחרוזת ריקה) */
  normGrade(v) {
    const s = Util.stripQuotes(v).replace(/שכבה|כיתה|\s|\./g, '');
    if (!s) return '';
    if (/^(?:12|יב)\d*$/.test(s)) return 'יב';
    if (/^(?:11|יא)\d*$/.test(s)) return 'יא';
    if (/^(?:10|י)\d*$/.test(s)) return 'י';
    if (/^(?:9|ט)\d*$/.test(s)) return 'ט';
    if (/^(?:8|ח)\d*$/.test(s)) return 'ח';
    if (/^(?:7|ז)\d*$/.test(s)) return 'ז';
    return '';
  },

  /** מפרק שכבה + כיתה גולמיים ל- {gradeKey, num, classKey} – לדוגמה יב4 */
  parseClass(gradeRaw, classRaw) {
    const c = Util.stripQuotes(classRaw).replace(/\s+/g, '');
    let gk = Util.normGrade(gradeRaw), num = '';
    const m = c.match(/^(י[אב]?|ט|ח|ז)[-\/]?(\d+)$/);
    if (m) { gk = Util.normGrade(m[1]); num = m[2]; }
    else {
      const d = c.match(/(\d+)$/);
      num = d ? d[1] : '';
      if (!gk && /^[א-ת]/.test(c)) gk = Util.normGrade(c);
    }
    return { gradeKey: gk, num, classKey: gk && num ? gk + num : '' };
  },

  /**
   * מזהה חניך: ספרות בלבד מרופדות באפסים עד 9 ספרות. מזהה עם אותיות לטיניות (דרכון) נשמר אלפאנומרי ללא ריפוד,
   * כך שאינו מתנגש במזהה מספרי. כתב מדעי מ-CSV (1.23457E+08) אינו ניתן לשחזור: מוחזר ריק והאזהרה נספרת ב-Util.idWarn.
   */
  idWarn: { sci: 0 },
  normId(v) {
    if (typeof v === 'number') return Number.isSafeInteger(v) && v >= 0 ? String(v).padStart(9, '0') : '';
    let s = String(v ?? '').trim();
    if (!s) return '';
    if (/^\d(?:\.\d+)?e\+?\d+$/i.test(s)) { Util.idWarn.sci++; return ''; }
    s = s.replace(/^(\d+)\.0+$/, '$1');
    if (/[A-Za-z]/.test(s)) return s.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    const d = s.replace(/\D/g, '');
    return d ? d.padStart(9, '0') : '';
  },

  /**
   * ציון מספרי בטווח 0..100 (ערך מחוץ לטווח אינו ציון תקין ומוחזר כ-null). מקבל גם "85%" ו-"85 - טוב מאוד", אך לא "9 - לא עבר" (טקסט שלילי נשאר ערך מילולי).
   */
  parseScore(v) {
    const inRange = n => (n >= 0 && n <= 100 ? n : null);
    if (typeof v === 'number') return isFinite(v) ? inRange(v) : null;
    const s = String(v ?? '').trim().replace(',', '.');
    if (/^-?\d+(\.\d+)?$/.test(s)) return inRange(parseFloat(s));
    const m = s.match(/^(-?\d+(?:\.\d+)?)\s*(?:%|(?:%?\s*[-–:]\s*(.+)))$/);
    if (!m) return null;
    return m[2] && /לא|חסם|נכשל|ח\.?\s?ד/.test(m[2]) ? null : inRange(parseFloat(m[1]));
  },

  /** מחזיר תאריך בפורמט YYYY-MM-DD (או מחרוזת ריקה). תומך ב-Date, מספר סידורי של Excel, dd/mm/yyyy ו-ISO */
  parseDate(v) {
    if (v === '' || v == null) return '';
    const iso = d => (isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10));
    if (v instanceof Date) return iso(new Date(Date.UTC(v.getFullYear(), v.getMonth(), v.getDate())));
    if (typeof v === 'number') {
      if (v > 20000 && v < 80000) return iso(new Date(Math.round((v - 25569) * 86400000)));
      return '';
    }
    const s = String(v).trim();
    let m = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})/);
    if (m) {
      const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
      return iso(new Date(Date.UTC(y, +m[2] - 1, +m[1])));
    }
    m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[1]}-${m[2]}-${m[3]}` : '';
  },

  /** מסלול מנורמל: רגילה / אתגר / מב"ר / חנ"מ */
  normTrack(v) {
    const s = Util.stripQuotes(v).replace(/[\s\-]/g, '');
    if (s === 'אתגר') return 'אתגר';
    if (s === 'מבר') return 'מב"ר';
    if (s === 'חנמ') return 'חנ"מ';
    return 'רגילה';
  },

  clone(o) { return JSON.parse(JSON.stringify(o)); },

  fmt(n, d = 0) { return n == null || isNaN(n) ? '—' : Number(n).toFixed(d).replace(/\.0+$/, ''); },
  pct(a, b) { return b ? Math.round((a / b) * 100) : 0; },

  formatDateTime(ts) {
    return new Date(ts).toLocaleString('he-IL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  },
  formatDate(ts) {
    return new Date(ts).toLocaleDateString('he-IL', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }
};

/* =====================================================================
   כללי זכאות ברירת מחדל.
   שערים: 1 – מקצועות ליבה · 2 – מגמה 5 יח"ל · 3 – יחידות פנימיות.
   סמלי השאלונים והמשקלים ניתנים לעריכה במגירת "כללי זכאות ומשקלים".
   ===================================================================== */
/** גרסת קטלוג ברירות המחדל: שמורה בכללים כדי לזהות קטלוג ישן ולהציע "שחזור ברירות מחדל" */
const RULES_VERSION = 5;

/* מחזורי לימוד ברירת מחדל ושיוך שכבות אליהם (מפתח השכבה: 12 / 11 / 10) */
const COHORT_SEED = [
  { id: 'mahzor_5', name: "מחזור ה' (תשפ\"ז)", grade: '12' },
  { id: 'mahzor_6', name: "מחזור ו' (תשפ\"ח)", grade: '11' },
  { id: 'mahzor_7', name: "מחזור ז' (תשפ\"ט)", grade: '10' }
];
function defaultGradeCohortMap() {
  return Object.fromEntries(COHORT_SEED.map(c => [c.grade, c.id]));
}
/** שלושת המחזורים ההתחלתיים, כל אחד עם עותק עמוק של אותו תבנית כללים */
function defaultCohortProfiles(rules) {
  return Object.fromEntries(COHORT_SEED.map(c => [c.id, { id: c.id, name: c.name, rules: Util.clone(rules) }]));
}

const INTERNAL_GATE_LABEL = 'שער 3 – מקצועות פנימיים';

function defaultBagrutRules() {
  const q = (name, expectedGrade) => ({ name, expectedGrade });
  const on = list => list.map(c => ({ enabled: true, ...c }));
  return {
    version: RULES_VERSION,
    englishOral16586Migrated: true,
    internalFlagsMigrated: true,
    magenWeightsMigrated: true,
    majorComponentsMigrated: true,
    passGrade: 55,
    compensationMin: 45,
    compensationMax: 54,
    maxCompensations: 1,
    allowCompensationRule: true,
    compensationExcludedSubjects: ['עברית', 'מעורבות חברתית'],
    /* חוזר מנכ"ל: מקצוע אחד בציון 5–44 (לא עברית) מפוצה בשני מקצועות של 3+ יח"ל שסכום ציוניהם עומד בסקאלה לפי סכום היחידות */
    pointsCompensation: { enabled: true, minScore: 5, minUnits: 3, table: { 6: 150, 7: 148, 8: 146, 9: 144, 10: 140 } },
    borderlineMin: 50,
    minUnits: 21,
    /* חוברת משרד החינוך: מגן 30% כברירת מחדל מחזורית; מתמטיקה ופיזיקה מגדירות משקל לפי שאלון */
    magenWeight: 30,
    gates: {
      core: { enabled: true, label: 'שער 1 – מקצועות ליבה' },
      major: { enabled: true, label: 'שער 2 – מגמה 5 יח"ל', requiredUnits: 5 },
      internal: { enabled: true, label: INTERNAL_GATE_LABEL }
    },
    coreSubjects: [
      { id: 'history', name: 'היסטוריה', units: 2, keywords: ['היסטוריה'], enabled: true,
        components: on([{ codes: ['22283'], weight: 30, expectedGrade: 'יב', internal: true }, { codes: ['22261', '22264'], weight: 70, expectedGrade: 'יב', internal: false }]) },
      { id: 'civics', name: 'אזרחות', units: 2, keywords: ['אזרחות'], enabled: true,
        components: on([{ codes: ['34263', '34283', '34273', '34221', '34224'], weight: 30, expectedGrade: 'יב', internal: true }, { codes: ['34271', '34274', '34281', '34284', '34225'], weight: 70, expectedGrade: 'יב', internal: false }]) },
      { id: 'literature', name: 'ספרות', units: 2, keywords: ['ספרות'], enabled: true,
        components: on([{ codes: ['8283'], weight: 30, expectedGrade: 'יב', internal: true }, { codes: ['8281', '8284'], weight: 70, expectedGrade: 'יב', internal: false }]) },
      { id: 'tanach', name: 'תנ"ך', units: 2, keywords: ['תנך', 'תנ"ך', 'מקרא'], enabled: true,
        components: on([{ codes: ['1263'], weight: 30, expectedGrade: 'יב', internal: true }, { codes: ['1264', '1261'], weight: 70, expectedGrade: 'יב', internal: false }]) },
      { id: 'hebrew', name: 'עברית', units: 2, keywords: ['עברית', 'הבעה', 'לשון'], enabled: true,
        components: on([{ codes: ['11283'], weight: 30, expectedGrade: 'יב', internal: true }, { codes: ['11281', '11241', '11247', '11267', '11284'], weight: 70, expectedGrade: 'יב', internal: false }]) },
      { id: 'english', name: 'אנגלית', variableUnits: true, defaultLevel: '4', keywords: ['אנגלית'], enabled: true,
        components: [],
        levels: {
          '3': on([{ codes: ['16381'], weight: 27, expectedGrade: 'י', internal: false }, { codes: ['16382'], weight: 27, expectedGrade: 'יא', internal: false },
            { codes: ['16383', '16384'], weight: 26, expectedGrade: 'יב', internal: true }, { codes: ['16387', '16385'], weight: 20, expectedGrade: 'יב', internal: false }]),
          '4': on([{ codes: ['16382'], weight: 27, expectedGrade: 'יא', internal: false }, { codes: ['16471', '16481'], weight: 27, expectedGrade: 'יב', internal: false },
            { codes: ['16483', '16484'], weight: 26, expectedGrade: 'יב', internal: true }, { codes: ['16486', '16487', '16485'], weight: 20, expectedGrade: 'יב', internal: false }]),
          '5': on([{ codes: ['16471', '16481'], weight: 27, expectedGrade: 'יא', internal: false }, { codes: ['16582'], weight: 27, expectedGrade: 'יב', internal: false },
            { codes: ['16583', '16584'], weight: 26, expectedGrade: 'יב', internal: true }, { codes: ['16586', '16587', '16585'], weight: 20, expectedGrade: 'יב', internal: false }])
        } },
      { id: 'math', name: 'מתמטיקה', variableUnits: true, majorEligible: false, defaultLevel: '4', keywords: ['מתמטיקה', 'חשבון'], enabled: true,
        components: [],
        levels: {
          '3': on([{ codes: ['35173', '35183', '35172'], weight: 25, expectedGrade: 'יב', internal: true }, { codes: ['35371', '35381'], weight: 35, expectedGrade: 'יא', magenWeight: 50, internal: false }, { codes: ['35372'], weight: 40, expectedGrade: 'יב', magenWeight: 50, internal: false }]),
          '4': on([{ codes: ['35471', '35481'], weight: 65, expectedGrade: 'יא', magenWeight: 50, internal: false }, { codes: ['35472', '35482'], weight: 35, expectedGrade: 'יב', magenWeight: 50, internal: false }]),
          '5': on([{ codes: ['35571', '35581'], weight: 60, expectedGrade: 'יא', magenWeight: 50, internal: false }, { codes: ['35572', '35582'], weight: 40, expectedGrade: 'יב', magenWeight: 50, internal: false }])
        } }
    ],
    /* מגמות: מבנה רכיבים ומשקלים מפורש (זהה למקצועות חובה) + units (1..10) + תמיכה בהרחבה אופציונלית (optional, extraUnits).
       m.codes נשמר מסונכרן מתוך components לשמירת תאימות זמנית מול מסכים קיימים. */
    majors: on([
      { id: 'cs', name: 'מדעי המחשב / הנדסת תוכנה', units: 5, science: true, keywords: ['מדעי המחשב', 'הנדסת תוכנה', 'מחשבים'], majorNames: ['מדעי המחשב', 'הנדסת תוכנה'], codes: ['899371', '899271'],
        components: on([{ id: 'main', name: 'בחינה', codes: ['899371', '899271'], weight: 100, internal: false, expectedGrade: 'יב' }]) },
      { id: 'robotics', name: 'מכטרוניקה / בקרת מכונות / רובוטיקה', units: 5, keywords: ['מכטרוניקה', 'רובוטיקה', 'בקרת מכונות', 'בקרה'], majorNames: ['מכטרוניקה', 'רובוטיקה', 'בקרת מכונות'], codes: ['819579', '805589', '841387'],
        components: on([{ id: 'project', name: 'פרויקט / עבודת גמר', codes: ['819579', '805589', '841387'], weight: 100, internal: false, magenWeight: 50, expectedGrade: 'יב' }]) },
      { id: 'business', name: 'ניהול עסקי / מינהל וכלכלה', units: 5, keywords: ['ניהול עסקי', 'מינהל וכלכלה', 'מנהל וכלכלה'], majorNames: ['ניהול עסקי', 'מינהל וכלכלה', 'מנהל וכלכלה'], codes: ['839381', '839283', '839282'],
        components: on([
          { id: 'exam', name: 'בחינה (70%)', codes: ['839381'], weight: 70, internal: false, magenWeight: 30, expectedGrade: 'יב' },
          { id: 'internal', name: 'הערכה חלופית / משלים (30%)', codes: ['839283', '839282'], weight: 30, internal: true, magenWeight: 0, expectedGrade: 'יב' }
        ]) },
      { id: 'physics', name: 'פיזיקה', units: 5, science: true, keywords: ['פיזיקה'], majorNames: ['פיזיקה'], codes: ['36361', '36371'],
        components: on([
          { id: 'mechanics', name: 'מכניקה (30%)', codes: ['36361'], weight: 30, internal: false, magenWeight: 30, expectedGrade: 'יב' },
          { id: 'electricity', name: 'חשמל (25%)', codes: ['36371'], weight: 25, internal: false, magenWeight: 30, expectedGrade: 'יב' }
        ]) },
      { id: 'biology', name: 'ביולוגיה', units: 5, science: true, keywords: ['ביולוגיה'], majorNames: ['ביולוגיה'], codes: ['43381', '43379', '43283', '43279'],
        components: on([
          { id: 'exam', name: 'בחינה / עבודה בכתב (55%)', codes: ['43381', '43379'], weight: 55, internal: false, expectedGrade: 'יב' },
          { id: 'bioheker', name: 'ביוחקר והערכה חלופית (30%)', codes: ['43283', '43279'], weight: 30, internal: true, magenWeight: 0, expectedGrade: 'יב' }
        ]) },
      { id: 'chemistry', name: 'כימיה', units: 5, science: true, keywords: ['כימיה'], majorNames: ['כימיה'], codes: ['37381'],
        components: on([{ id: 'exam', name: 'בחינה חיצונית', codes: ['37381'], weight: 100, internal: false, magenWeight: 30, expectedGrade: 'יב' }]) },
      { id: 'art', name: 'אמנות חזותית / שימושית', units: 5, keywords: ['אומנות', 'אמנות'], majorNames: ['אמנות חזותית', 'אמנות שימושית', 'אומנות חזותית'], codes: ['50386', '50283', '816183'],
        components: on([
          { id: 'exam', name: 'בחינה מתוקשבת (50%)', codes: ['50386'], weight: 50, internal: false, magenWeight: 30, expectedGrade: 'יב' },
          { id: 'internal', name: 'הערכה חלופית / פנימי (50%)', codes: ['50283', '816183'], weight: 50, internal: true, magenWeight: 0, expectedGrade: 'יב' }
        ]) },
      { id: 'russian', name: 'רוסית', units: 5, keywords: ['רוסית'], majorNames: ['רוסית'], codes: ['585282'],
        components: on([{ id: 'main', name: 'בחינה', codes: ['585282'], weight: 100, internal: false, expectedGrade: 'יב' }]) },
      { id: 'geography', name: 'גיאוגרפיה', units: 5, keywords: ['גיאוגרפיה'], majorNames: ['גיאוגרפיה'], codes: ['57381', '57283', '57288', '57282', '57387', '57379', '57279'],
        components: on([
          { id: 'exam', name: 'בחינה חיצונית / עבודה בכתב (60%)', codes: ['57381', '57387', '57379'], weight: 60, internal: false, expectedGrade: 'יב' },
          { id: 'internal', name: 'הערכה חלופית / גיאוטופ (40%)', codes: ['57283', '57288', '57282', '57279'], weight: 40, internal: true, magenWeight: 0, expectedGrade: 'יב' }
        ]) },
      { id: 'philosophy', name: 'פילוסופיה', units: 5, keywords: ['פילוסופיה'], majorNames: ['פילוסופיה'], codes: ['40371', '40373'],
        components: on([
          { id: 'exam', name: 'בחינה (40%)', codes: ['40371'], weight: 40, internal: false, magenWeight: 30, expectedGrade: 'יב' },
          { id: 'internal', name: 'הערכה חלופית (60%)', codes: ['40373'], weight: 60, internal: true, magenWeight: 0, expectedGrade: 'יב' }
        ]) },
      { id: 'music', name: 'מוזיקה', units: 5, keywords: ['מוזיקה', 'מוסיקה'], majorNames: ['מוזיקה', 'מוסיקה', 'אומנות המוסיקה והמחול'], codes: ['48282', '48283'],
        components: on([
          { id: 'exam', name: 'בחינה (50%)', codes: ['48282'], weight: 50, internal: false, magenWeight: 0, expectedGrade: 'יב' },
          { id: 'internal', name: 'הערכה חלופית (50%)', codes: ['48283'], weight: 50, internal: true, magenWeight: 0, expectedGrade: 'יב' }
        ]) },
      { id: 'pe', name: 'חנ"ג מוגבר', units: 5, keywords: ['חנג מוגבר', 'חינוך גופני מוגבר', 'חנג מורחב'], majorNames: ['חינוך גופני'], codes: ['41381'],
        components: on([{ id: 'exam', name: 'בחינה', codes: ['41381'], weight: 100, internal: false, magenWeight: 30, expectedGrade: 'יב' }]) },
      { id: 'portuguese', name: 'פורטוגזית', units: 5, keywords: ['פורטוגזית'], majorNames: ['פורטוגזית'], codes: ['581282', '581283', '581382', '581385', '581589'],
        components: on([
          { id: 'exam', name: 'בחינה / בעל-פה (60%)', codes: ['581382', '581385', '581589'], weight: 60, internal: false, expectedGrade: 'יב' },
          { id: 'internal', name: 'הערכה חלופית / משלים (40%)', codes: ['581282', '581283'], weight: 40, internal: true, magenWeight: 0, expectedGrade: 'יב' }
        ]) }
    ]),
    /* groupKeywords: שם קבוצת הלימוד המקבילה ביחידה (חניך המשובץ אליה נחשב "בלימוד", גם כשהציון טרם הוזן) */
    internals: on([
      { id: 'social', name: 'מעורבות חברתית', codes: ['86083'], expectedGrade: 'י' },
      { id: 'pe', name: 'חנ"ג פנימי', codes: ['41083'], expectedGrade: 'יא', groupKeywords: ['חינוך גופני'] },
      { id: 'science', name: 'מבוא למדעים', codes: ['43183', '704183'], expectedGrade: 'י', exemptWithScienceMajors: true, groupKeywords: ['מבוא למדעים', 'מדעים'] },
      { id: 'general', name: 'השכלה כללית', codes: ['82083', '84073', '84083'], expectedGrade: 'יב', groupKeywords: ['מגדר'] }
    ]),
    questionnaires: (() => {
      const cat = {};
      const qs = (codes, name, expectedGrade, magenWeight) => codes.forEach(c => { cat[c] = { ...q(name, expectedGrade), ...(magenWeight != null ? { magenWeight } : {}) }; });
      qs(['22283'], 'היסטוריה – ציון בית-ספרי', 'יב'); qs(['22261', '22264'], 'היסטוריה – בחינה', 'יב');
      qs(['34263', '34283', '34273', '34221', '34224'], 'אזרחות – הערכה חלופית בית-ספרית (30%)', 'יב');
      qs(['34271', '34274', '34281', '34284', '34225'], 'אזרחות – בחינה חיצונית (70%)', 'יב');
      qs(['8283'], 'ספרות – ציון בית-ספרי', 'יב'); qs(['8281', '8284'], 'ספרות – בחינה', 'יב');
      qs(['1263'], 'תנ"ך – ציון בית-ספרי', 'יב'); qs(['1264', '1261'], 'תנ"ך – בחינה', 'יב');
      qs(['11283'], 'עברית – ציון בית-ספרי', 'יב'); qs(['11281', '11241', '11247', '11267', '11284'], 'עברית – בחינה', 'יב');
      qs(['16381'], 'אנגלית 3 יח"ל – שאלון א', 'י'); qs(['16382'], 'אנגלית – שאלון ב', 'יא');
      qs(['16471', '16481'], 'אנגלית 4/5 יח"ל – בחינה בכתב', 'יב');
      qs(['16582'], 'אנגלית 5 יח"ל – בחינה בכתב', 'יב');
      qs(['16383', '16384'], 'אנגלית 3 יח"ל – תלקיט פנימי (26%)', 'יב');
      qs(['16387', '16385'], 'אנגלית 3 יח"ל – בחינה חיצונית בעל פה (20%)', 'יב');
      qs(['16483', '16484'], 'אנגלית 4 יח"ל – תלקיט פנימי (26%)', 'יב');
      qs(['16486', '16487', '16485'], 'אנגלית 4 יח"ל – בחינה חיצונית בעל פה (20%)', 'יב');
      qs(['16583', '16584'], 'אנגלית 5 יח"ל – תלקיט פנימי (26%)', 'יב');
      qs(['16586', '16587', '16585'], 'אנגלית 5 יח"ל – בחינה חיצונית בעל פה (20%)', 'יב');
      qs(['35173', '35183', '35172'], 'מתמטיקה 3 יח"ל – הערכה חלופית בית-ספרית (25%)', 'יב'); qs(['35371', '35381'], 'מתמטיקה 3 יח"ל – שאלון א', 'יא', 50);
      qs(['35372'], 'מתמטיקה 3 יח"ל – שאלון ג', 'יב', 50);
      qs(['35471', '35481'], 'מתמטיקה 4 יח"ל – שאלון א', 'יא', 50); qs(['35472', '35482'], 'מתמטיקה 4 יח"ל – שאלון ב', 'יב', 50);
      qs(['35571', '35581'], 'מתמטיקה 5 יח"ל – שאלון א', 'יא', 50); qs(['35572', '35582'], 'מתמטיקה 5 יח"ל – שאלון ב', 'יב', 50);
      qs(['36361'], 'פיזיקה 5 יח"ל – מכניקה (30%)', 'יב', 30);
      qs(['36371'], 'פיזיקה 5 יח"ל – חשמל (25%)', 'יב', 30);
      qs(['37381'], 'כימיה – בחינה חיצונית (55%)', 'יב', 30);
      qs(['43283'], 'ביולוגיה – ביוחקר והערכה חלופית (30%)', 'יב', 0);
      qs(['43381'], 'ביולוגיה – בחינה (55%)', 'יב', 30);
      qs(['43279'], 'ביולוגיה – עבודת גמר, פרזנטציה (14%)', 'יב', 0);
      qs(['43379'], 'ביולוגיה – עבודת גמר, עבודה בכתב (86%)', 'יב', 35);
      qs(['839381'], 'מינהל וכלכלה – בחינה (70%)', 'יב', 30);
      qs(['839282'], 'מינהל וכלכלה – בחינה (30%)', 'יב', 0);
      qs(['839283'], 'מינהל וכלכלה – הערכה חלופית (30%)', 'יב', 0);
      qs(['48282'], 'מוסיקה – בחינה (50%)', 'יב', 0);
      qs(['48283'], 'מוסיקה – הערכה חלופית (50%)', 'יב', 0);
      qs(['816183'], 'אומנות שימושית – דרישת מינימום פנימי', 'יב', 0);
      qs(['50386'], 'אמנות חזותית – בחינה מתוקשבת (50%)', 'יב', 30);
      qs(['50283'], 'אמנות חזותית – הערכה חלופית (50%)', 'יב', 0);
      qs(['40371'], 'פילוסופיה – בחינה (40%)', 'יב', 30);
      qs(['40373'], 'פילוסופיה – הערכה חלופית (60%)', 'יב', 0);
      qs(['41381'], 'חינוך גופני מוגבר – בחינה (60%)', 'יב', 30);
      qs(['819579'], 'בקרת מכונות – פרויקט רובוטיקה', 'יב', 50);
      qs(['805589'], 'מערכות מכטרוניקה – עבודת גמר', 'יב', 50);
      qs(['841387'], 'מערכות אלקטרוניות – פרויקט גמר', 'יב', 50);
      qs(['57381', '57387'], 'גיאוגרפיה – בחינה חיצונית (60%)', 'יב', 30);
      qs(['57282'], 'גיאוגרפיה – בחינה (40%)', 'יב', 0);
      qs(['57283', '57288'], 'גיאוגרפיה – הערכה חלופית או גיאוטופ (40%)', 'יב', 0);
      qs(['57379'], 'גיאוגרפיה – עבודת גמר, עבודה בכתב (86%)', 'יב', 35);
      qs(['57279'], 'גיאוגרפיה – עבודת גמר, פרזנטציה (14%)', 'יב', 0);
      qs(['581282'], 'פורטוגזית – בחינה (40%)', 'יב', 0);
      qs(['581283'], 'פורטוגזית – הערכה חלופית (40%)', 'יב', 0);
      qs(['581382'], 'פורטוגזית – בחינה (60%)', 'יב', 0);
      qs(['581385'], 'פורטוגזית – בחינה בעל-פה (60%)', 'יב', 30);
      qs(['581589'], 'פורטוגזית – עבודת גמר (100%)', 'יב', 50);
      return cat;
    })(),
    exceptionDetection: {
      immigrantCodes: ['5384'],
      flagMixedLevels: true,
      flagMissingInternal: true
    }
  };
}

/* סמלי שאלון שנטענו במפורש לקטלוג ברירת המחדל: שכבת היעד שלהם מאומתת. כל סמל אחר שנוסף לרכיב ללא שכבה מפורשת מקבל י"ב כברירת מחדל לא מאומתת */
const KNOWN_VERIFIED_CODES = new Set(Object.keys(defaultBagrutRules().questionnaires));

/* =====================================================================
   מנהל הגדרות ונתונים
   ===================================================================== */
const SHOW_PULSE_AUTO_HIDE = false;

const Config = {
  SHOW_PULSE_AUTO_HIDE,
  INTERNAL_GATE_LABEL,
  TRACKS: ['רגילה', 'אתגר', 'מב"ר', 'חנ"מ'],
  SPECIAL_ED: 'חנ"מ',
  /* מקור יחיד להכרעה ידנית: label – בחירה בטופס, short – תווית בטבלה, tier – הצפי שנקבע */
  OVERRIDE_STATUSES: [
    { value: 'eligible', label: 'זכאי - אישור חריג', short: 'זכאי - חריג', tier: 1 },
    { value: 'atrisk', label: 'בסיכון - חריג', short: 'בסיכון - חריג', tier: 3 },
    { value: 'noteligible', label: 'לא זכאי - חריג', short: 'לא זכאי - חריג', tier: 4 },
    { value: 'twelve', label: 'מסלול 12 שנות לימוד', short: 'מסלול 12 שנות לימוד', tier: 5 }
  ],
  DATASET_KEYS: ['groupsData', 'sadinData', 'bagrutData'],
  FRESH_DAYS: 3,
  STALE_DAYS: 10,
  GOOGLE_CLIENT_ID: '567539420558-c7ciqfeis5vr320bjhsh47o2af0ltntb.apps.googleusercontent.com',
  KEYS: {
    config: 'sd.config.v2',
    masterRoster: 'sd.masterRoster.v2',
    groupsData: 'sd.groupsData.v2',
    sadinData: 'sd.sadinData.v2',
    bagrutData: 'sd.bagrutData.v2',
    accommodationsCache: 'sd.accommodations.cache.v1',
    accommodationsSheet: 'sd.accommodations.sheet.v1',
    vault30Cache: 'sd.vault30.cache.v1',
    vault30Sheet: 'sd.vault30.sheet.v1',
    vault30Pref: 'sd.vault30.use.v1',
    rosterCleared: 'sd.rosterClearedByUser.v1',
    ignoredIds: 'sd.ignoredIds.v1'
  },

  data: null,
  rev: 0,
  _sessionClosing: false,
  _cache: {},
  _staleDismissed: {},
  _memory: {},
  mappingProfiles: {},
  MAPPING_KEY: 'sd.prefs.mappingProfiles.v1',

  /* ---------- אחסון בטוח ---------- */
  _read(key) {
    try {
      if (key === this.MAPPING_KEY || key === 'sd.tracking.columns.v1' || key === 'sd.tracking.pinnedWidth.v1' || key === 'sd.tracking.layout.v1') {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : null;
      }
      return this._memory[key] ?? null;
    } catch (e) { return null; }
  },
  _write(key, value) {
    if (this._sessionClosing) return { ok: false, error: 'ההפעלה המקומית נסגרת; לא ניתן לשמור נתונים.' };
    try {
      if (key === this.MAPPING_KEY || key === 'sd.tracking.columns.v1' || key === 'sd.tracking.pinnedWidth.v1' || key === 'sd.tracking.layout.v1') localStorage.setItem(key, JSON.stringify(value));
      else this._memory[key] = value;
      return { ok: true };
    }
    catch (e) {
      const quota = e && (e.name === 'QuotaExceededError' || e.code === 22);
      return { ok: false, error: quota ? 'נפח האחסון בדפדפן מלא. יש לנקות נתונים ישנים או לטעון קובץ קטן יותר.' : `שמירה נכשלה: ${e.message}` };
    }
  },
  emit(name, detail) { this.rev++; window.dispatchEvent(new CustomEvent(`sd:${name}`, { detail })); },
  requireEdit() {
    if (!window.App || window.App.requireEdit()) return null;
    return { ok: false, error: 'העריכה בוטלה. יש להתחבר ולסנכרן לפני ביצוע שינויים.' };
  },

  /* ---------- טעינה ושמירה ---------- */
  defaults() {
    return {
      version: 2, classNicknames: {}, specialEdClasses: {}, accommodationClusters: {},
      cohortProfiles: defaultCohortProfiles(defaultBagrutRules()), gradeCohortMap: defaultGradeCohortMap(),
      traineeExceptions: {}, rosterOverrides: {}, rosterMismatchDismissed: {}, dismissedGroupAnomalies: {},
      readinessDoneSubjects: {}, readinessAutoHidePct: 0,
      referenceCatalog: null,
      ghostClasses: {}, classReviews: {}, reconciliationDiff: null, lastMashovImportAt: 0
    };
  },

  /**
   * מנרמל מחזורי כללים ושיוך שכבות. תאימות לאחור: הגדרות ישנות (כללים בודדים ב-bagrutRules) הופכות לעותק בכל המחזורים;
   * מחזור פגום נזרק, ושכבה ששויכה למחזור שאינו קיים חוזרת לברירת המחדל שלה.
   */
  normalizeCohorts(profiles, map, legacyRules) {
    const out = {};
    const list = Array.isArray(profiles) ? profiles : profiles && typeof profiles === 'object' ? Object.values(profiles) : [];
    list.forEach(p => {
      if (!p || typeof p !== 'object' || !p.id || this.validateRules(p.rules)) return;
      const id = String(p.id);
      this._backfillExpectedGrades(p.rules);
      out[id] = { id, name: String(p.name || '').trim() || id, rules: p.rules };
    });
    if (!Object.keys(out).length) {
      Object.assign(out, defaultCohortProfiles(legacyRules && !this.validateRules(legacyRules) ? legacyRules : defaultBagrutRules()));
    }
    Object.values(out).forEach(({ rules }) => {
      if (rules.internalFlagsMigrated !== true) {
        this._backfillInternalFlags(rules);
        rules.internalFlagsMigrated = true;
      }
      if (rules.majorComponentsMigrated !== true) {
        this._migrateMajorComponents(rules);
        rules.majorComponentsMigrated = true;
      }
      if (rules.englishOral16586Migrated === true) return;
      const english = rules.coreSubjects.find(s => s.id === 'english' && s.variableUnits);
      const components = english && (english.levels || {})['5'] || [];
      const oral = components.find(c => c.codes.some(code => Util.normQuestionnaireCode(code) === '16587'));
      if (oral && !components.some(c => c.codes.some(code => Util.normQuestionnaireCode(code) === '16586')))
        oral.codes.unshift('16586');
      rules.englishOral16586Migrated = true;
    });
    const fallback = defaultGradeCohortMap(), ids = Object.keys(out), result = {};
    ['12', '11', '10'].forEach(g => {
      const want = map && typeof map === 'object' ? map[g] : '';
      result[g] = out[want] ? want : out[fallback[g]] ? fallback[g] : ids[0];
    });
    return { profiles: out, map: result };
  },

  load() {
    const stored = this._read(this.KEYS.config);
    const d = this.defaults();
    if (stored && typeof stored === 'object') {
      d.classNicknames = stored.classNicknames && typeof stored.classNicknames === 'object' ? stored.classNicknames : {};
      d.specialEdClasses = stored.specialEdClasses && typeof stored.specialEdClasses === 'object' ? stored.specialEdClasses : {};
      d.accommodationClusters = this.normalizeAccommodationClusters(stored.accommodationClusters);
      d.traineeExceptions = stored.traineeExceptions && typeof stored.traineeExceptions === 'object' ? stored.traineeExceptions : {};
      d.rosterOverrides = stored.rosterOverrides && typeof stored.rosterOverrides === 'object' ? stored.rosterOverrides : {};
      d.rosterMismatchDismissed = stored.rosterMismatchDismissed && typeof stored.rosterMismatchDismissed === 'object' ? stored.rosterMismatchDismissed : {};
      d.dismissedGroupAnomalies = this.normalizeDismissedGroupAnomalies(stored.dismissedGroupAnomalies);
      d.readinessDoneSubjects = this.normalizeReadinessDoneSubjects(stored.readinessDoneSubjects);
      d.readinessAutoHidePct = this.normalizeReadinessAutoHidePct(stored.readinessAutoHidePct);
      d.referenceCatalog = this.normalizeReferenceCatalog(stored.referenceCatalog);
      d.ghostClasses = this._normalizeGhostClasses(stored.ghostClasses);
      d.classReviews = stored.classReviews && typeof stored.classReviews === 'object'
        ? Object.fromEntries(Object.entries(stored.classReviews).filter(([k, v]) => k && typeof v === 'boolean')) : {};
      d.reconciliationDiff = stored.reconciliationDiff ?? null;
      d.lastMashovImportAt = Number.isFinite(stored.lastMashovImportAt) && stored.lastMashovImportAt > 0 ? stored.lastMashovImportAt : 0;
      const cohorts = this.normalizeCohorts(stored.cohortProfiles, stored.gradeCohortMap, stored.bagrutRules);
      d.cohortProfiles = cohorts.profiles;
      d.gradeCohortMap = cohorts.map;
    }
    this.retireClassNicknames(d);
    this.data = d;
    this.mappingProfiles = this._read(this.MAPPING_KEY) || {};
    this._activeCohort = d.gradeCohortMap['12'];
    this._rulesOverride = null;
    this._syncQuestionnaires();
    this._cache = {};
    this._ignoredCache = null;
    this._invalidateRoster();
    this.scrubRoster();
    this.rev++;
    return this;
  },

  save({ localOnly = false } = {}) {
    const denied = this.requireEdit(); if (denied) return denied;
    this.rev++;
    const result = this._write(this.KEYS.config, this.data);
    if (result.ok) this.emit('config-changed', localOnly ? { localOnly: true } : undefined);
    return result;
  },

  normalizeDismissedGroupAnomalies(value) {
    return Object.fromEntries(Object.entries(value && typeof value === 'object' && !Array.isArray(value) ? value : {})
      .filter(([key, on]) => key.startsWith('[') && on === true));
  },

  setGroupAnomalyDismissed(key, on) {
    const denied = this.requireEdit(); if (denied) return denied;
    const previous = this.data.dismissedGroupAnomalies;
    const next = { ...previous };
    if (on) next[key] = true; else delete next[key];
    this.data.dismissedGroupAnomalies = next;
    const result = this.save();
    if (!result.ok) this.data.dismissedGroupAnomalies = previous;
    return result;
  },

  normalizeReadinessDoneSubjects(value) {
    return Object.fromEntries(Object.entries(value && typeof value === 'object' && !Array.isArray(value) ? value : {})
      .filter(([key, on]) => !['__proto__', 'prototype', 'constructor'].includes(key) &&
        /^(?:י|יא|יב)::(?:core|major):[a-zA-Z0-9_-]+$/.test(key) && on === true));
  },

  normalizeReadinessAutoHidePct(value) {
    if (value === undefined || value === null || value === '') return 0;
    const n = Math.round(Number(value));
    if (!Number.isFinite(n)) return 0;
    return Math.max(0, Math.min(100, n));
  },

  _readinessKey(grade, subjectKey) {
    const g = Util.normGrade(grade) || String(grade || '').trim();
    const s = String(subjectKey || '').trim();
    if (!Util.GRADE_KEYS.includes(g) || !/^(?:core|major):[a-zA-Z0-9_-]+$/.test(s)) return '';
    return `${g}::${s}`;
  },

  isReadinessDone(grade, subjectKey) {
    const key = this._readinessKey(grade, subjectKey);
    return !!(key && this.data && this.data.readinessDoneSubjects && this.data.readinessDoneSubjects[key] === true);
  },

  toggleReadinessDone(grade, subjectKey, forceValue) {
    const denied = this.requireEdit(); if (denied) return denied;
    const key = this._readinessKey(grade, subjectKey);
    if (!key) return { ok: false, error: 'מפתח שכבה או מקצוע אינו תקין.' };
    const previous = this.data.readinessDoneSubjects || {};
    const nextVal = typeof forceValue === 'boolean' ? forceValue : previous[key] !== true;
    const next = { ...previous };
    if (nextVal) next[key] = true; else delete next[key];
    this.data.readinessDoneSubjects = next;
    const result = this.save();
    if (!result.ok) this.data.readinessDoneSubjects = previous;
    return result;
  },

  readinessAutoHidePct() {
    return this.normalizeReadinessAutoHidePct(this.data && this.data.readinessAutoHidePct);
  },

  setReadinessAutoHidePct(pct) {
    const denied = this.requireEdit(); if (denied) return denied;
    const previous = this.data.readinessAutoHidePct;
    const next = this.normalizeReadinessAutoHidePct(pct);
    this.data.readinessAutoHidePct = next;
    const result = this.save();
    if (!result.ok) this.data.readinessAutoHidePct = previous;
    return result;
  },

  /* ---------- קטלוג ייחוס של משרד החינוך (מילון בלבד, ללא דריסת חוקי המחזור) ---------- */
  REFERENCE_CATALOG_MAX_BYTES: 450000,

  normalizeReferenceCatalog(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const srcItems = raw.items && typeof raw.items === 'object' && !Array.isArray(raw.items) ? raw.items : null;
    if (!srcItems) return null;
    const items = {};
    const numPct = v => {
      if (v === undefined || v === null || v === '') return undefined;
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 10) / 10 : undefined;
    };
    Object.entries(srcItems).forEach(([rawCode, val]) => {
      if (['__proto__', 'prototype', 'constructor'].includes(rawCode) || !val || typeof val !== 'object') return;
      const code = Util.normQuestionnaireCode(rawCode);
      const name = String(val.n ?? val.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
      if (!code || !/^\d+$/.test(code) || !name) return;
      const clean = { n: name };
      const w = numPct(val.w ?? val.weight);
      if (w !== undefined) clean.w = w;
      if (val.i === 1 || val.i === true || val.internal === true) clean.i = 1;
      else if (val.i === 0 || val.i === false || val.internal === false) clean.i = 0;
      const m = numPct(val.m ?? val.magenWeight);
      if (m !== undefined) clean.m = m;
      if (val.im === 1 || val.im === true || val.immigrant === true) clean.im = 1;
      const rep = String(val.r ?? val.replaces ?? '').trim();
      if (rep) {
        const repCodes = [...new Set((rep.match(/\d{3,}/g) || []).map(Util.normQuestionnaireCode).filter(c => c && c !== code))];
        if (repCodes.length) clean.r = repCodes.slice(0, 4).join(',');
      }
      items[code] = clean;
    });
    const count = Object.keys(items).length;
    if (!count) return null;
    return {
      fileName: String(raw.fileName || '').trim().slice(0, 160),
      uploadedAt: Number.isFinite(Number(raw.uploadedAt)) && Number(raw.uploadedAt) > 0 ? Number(raw.uploadedAt) : Date.now(),
      count,
      items
    };
  },

  _defaultReferenceCatalogItems() {
    const def = defaultBagrutRules();
    const qMap = def.questionnaires || {};
    const items = {};
    Object.entries(qMap).forEach(([rawCode, q]) => {
      const code = Util.normQuestionnaireCode(rawCode);
      if (!code || !q || !q.name) return;
      const entry = { n: String(q.name).trim() };
      if (q.magenWeight !== undefined && Number.isFinite(Number(q.magenWeight))) entry.m = Number(q.magenWeight);
      items[code] = entry;
    });
    return items;
  },

  getReferenceCatalog() {
    const custom = this.data && this.data.referenceCatalog;
    if (custom && custom.items && custom.count > 0) {
      return { source: 'custom', ...custom };
    }
    const items = this._defaultReferenceCatalogItems();
    return { source: 'default', fileName: '', uploadedAt: 0, count: Object.keys(items).length, items };
  },

  lookupReferenceQuestionnaire(codeRaw) {
    const code = Util.normQuestionnaireCode(codeRaw);
    if (!code) return null;
    const expand = (raw, source) => ({
      code,
      name: raw.n,
      weight: raw.w !== undefined ? raw.w : null,
      internal: raw.i === 1 ? true : raw.i === 0 ? false : null,
      magenWeight: raw.m !== undefined ? raw.m : null,
      immigrant: raw.im === 1,
      replaces: raw.r ? raw.r.split(',') : [],
      source
    });
    const custom = this.data && this.data.referenceCatalog && this.data.referenceCatalog.items;
    if (custom && custom[code]) return expand(custom[code], 'custom');
    const defaults = this._defaultReferenceCatalogItems();
    if (defaults[code]) return expand(defaults[code], 'default');
    return null;
  },

  setReferenceCatalog(catalog) {
    const denied = this.requireEdit(); if (denied) return denied;
    const next = this.normalizeReferenceCatalog(catalog);
    if (!next) return { ok: false, error: 'קטלוג הייחוס אינו תקין או ריק.' };
    const json = JSON.stringify(next);
    const bytes = typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(json).length : json.length * 2;
    if (bytes > this.REFERENCE_CATALOG_MAX_BYTES) {
      return { ok: false, error: 'קובץ הקטלוג גדול מדי לשמירה בענן (חרג ממגבלת הגודל). יש לסנן עמודות או שורות מיותרות.' };
    }
    const previous = this.data.referenceCatalog;
    this.data.referenceCatalog = next;
    const result = this.save();
    if (!result.ok) { this.data.referenceCatalog = previous; return result; }
    return { ok: true, catalog: next, bytes };
  },

  resetReferenceCatalog() {
    const denied = this.requireEdit(); if (denied) return denied;
    const previous = this.data.referenceCatalog;
    this.data.referenceCatalog = null;
    const result = this.save();
    if (!result.ok) { this.data.referenceCatalog = previous; return result; }
    return { ok: true };
  },

  reset(opts = {}) {
    const denied = this.requireEdit(); if (denied) return denied;
    const reconciliationDiff = this.data.reconciliationDiff;
    this.data = this.defaults();
    this.data.reconciliationDiff = reconciliationDiff;
    this._activeCohort = this.data.gradeCohortMap['12'];
    this._invalidateRoster();
    this._syncQuestionnaires();
    this.save();
    this.setRosterCleared(false);
    /* איפוס מלא: גם רשימת ההתעלמות המצטברת מחניכי חטיבה מתאפסת */
    this._ignoredCache = new Set();
    delete this._memory[this.KEYS.ignoredIds];
    const e = this.getRosterEntry();
    if (e) { e.ignoredIds = []; this._write(this.KEYS.masterRoster, e); }
    if (opts.silent) return;
    this.emit('rules-changed');
    this.emit('exceptions-changed');
  },

  /** המשתמש מחק את המצבת במכוון: לא טוענים נתוני דמו אוטומטית עד לטעינת מצבת חדשה או איפוס */
  isRosterCleared() { return this._memory[this.KEYS.rosterCleared] === true; },
  setRosterCleared(v) {
    const denied = this.requireEdit(); if (denied) return denied;
    this._memory[this.KEYS.rosterCleared] = !!v;
  },

  /* ---------- מצבת חניכים עליונה (מקור אמת) ---------- */
  normalizeRosterRows(rows) {
    const out = [], seen = new Map(), ignored = new Set();
    let skipped = 0, duplicates = 0;
    (rows || []).forEach(r => {
      const tz = Util.normId(r.tz);
      const grade = Util.normGrade(r.grade);
      const parsed = Util.parseClass(grade, r.homeroom);
      const gradeKey = grade || parsed.gradeKey;
      /* חניכי ז-ט אינם נשמרים כחניכים; ה-ת.ז שלהם נשמרת רק כדי להתעלם מהם בקובצי המשנה */
      if (tz && Util.isJunior(gradeKey)) { ignored.add(tz); return; }
      const homeroom = parsed.classKey || (gradeKey && r.homeroom ? gradeKey + Util.stripQuotes(r.homeroom).replace(/\s+/g, '') : '');
      if (!tz || !gradeKey || !homeroom) { skipped++; return; }
      if (seen.has(tz)) { duplicates++; return; }
      const rec = {
        tz, firstName: String(r.firstName ?? '').trim(), lastName: String(r.lastName ?? '').trim(),
        grade: gradeKey, homeroom, track: Util.normTrack(r.track), className: String(r.className ?? '').trim()
      };
      seen.set(tz, rec);
      out.push(rec);
    });
    return { rows: out, skipped, duplicates, ignoredIds: [...ignored].filter(tz => !seen.has(tz)) };
  },

  rosterDiff(rows) {
    const incoming = this.normalizeRosterRows(rows).rows;
    const current = this.getRosterEntry()?.data || [];
    const oldById = new Map(current.map(r => [r.tz, r]));
    const newById = new Map(incoming.map(r => [r.tz, r]));
    const grades = Util.GRADE_KEYS.map(grade => ({
      grade,
      current: current.filter(r => r.grade === grade).length,
      incoming: incoming.filter(r => r.grade === grade).length
    }));
    return {
      incoming, grades,
      added: incoming.filter(r => !oldById.has(r.tz)).length,
      removed: current.filter(r => !newById.has(r.tz)).length,
      changed: incoming.filter(r => {
        const old = oldById.get(r.tz);
        return old && (old.grade !== r.grade || old.homeroom !== r.homeroom);
      }).length,
      missingGrades: grades.filter(g => g.current && !g.incoming).map(g => g.grade)
    };
  },

  mergeRosterGrades(rows) {
    const incoming = this.normalizeRosterRows(rows).rows;
    if (!incoming.length) return [];
    const grades = new Set(incoming.map(r => r.grade)), ids = new Set(incoming.map(r => r.tz));
    const preserved = (this.getRosterEntry()?.data || []).filter(r => !grades.has(r.grade) && !ids.has(r.tz));
    return [...preserved, ...incoming];
  },

  setRoster(rows, fileName, extraIgnoredIds = []) {
    const denied = this.requireEdit(); if (denied) return denied;
    const norm = this.normalizeRosterRows(rows);
    if (!norm.rows.length) return { ok: false, error: 'לא נמצאו חניכים תקינים במצבת (נדרשים ת.ז, שכבה וכיתת אם בשכבות י-יב).' };
    const ignoredIds = this._mergeIgnored([...norm.ignoredIds, ...extraIgnoredIds], norm.rows);
    const entry = { data: norm.rows, ignoredIds, fileName: fileName || '', uploadedAt: Date.now() };
    const res = this._write(this.KEYS.masterRoster, entry);
    if (!res.ok) return res;
    this._cache.masterRoster = entry;
    this.setRosterCleared(false);
    const reconciled = this.reconcileAfterRosterImport(norm.rows);
    this._invalidateRoster();
    this.emit('roster-changed');
    return { ok: true, count: norm.rows.length, skipped: norm.skipped, duplicates: norm.duplicates, ignored: ignoredIds.length, reconciled };
  },

  /**
   * התמזגות וניקוי חכם בעת קליטת מצבת חדשה:
   * 1. דריסת כיתה/שכבה או מסלול שכבר תואמת בפועל למצבת החדשה מנוקה אוטומטית (דריסה שונה אינה נוגעת כלל).
   * 2. חניך רפאים (manual: true) שהופיע במצבת החדשה: באותה כיתה – מתמזג לחניך מצבת רגיל; בכיתה שונה – מומר לדריסת כיתה רגילה.
   * 3. כיתת רפאים: אם במצבת החדשה שובצו אליה חניכים – מתמזגת ללא כפילות; אם נותרה ריקה לחלוטין – מסומנת כרדומה (מוסתרת ממסכי העבודה וזמינה למחיקה נקייה).
   */
  reconcileAfterRosterImport(incomingRows) {
    // Placement overrides contain canonical IDs; class names always come from the new raw roster.
    const rows = Array.isArray(incomingRows) ? incomingRows : [];
    const byTz = new Map(rows.map(r => [r.tz, r]));
    const nextOv = { ...(this.data.rosterOverrides || {}) };
    const clearedPlacements = new Set();
    let ovChanged = false, cleanedOverrides = 0, mergedManual = 0, convertedManual = 0;

    Object.entries(nextOv).forEach(([tz, o]) => {
      const rawRow = byTz.get(tz);
      if (!rawRow || !o) return;
      if (o.manual) {
        const sameClass = (!o.homeroom || o.homeroom === rawRow.homeroom) && (!o.grade || o.grade === rawRow.grade);
        const effHomeroom = sameClass ? rawRow.homeroom : (o.homeroom || rawRow.homeroom);
        const nextTrack = o.track && o.track !== this.defaultTrack(rawRow.track, effHomeroom) ? o.track : '';
        const note = String(o.note || '').trim().slice(0, 200);
        if (sameClass) {
          clearedPlacements.add(tz);
          if (!nextTrack && !o.hidden && !note) delete nextOv[tz];
          else nextOv[tz] = { tz, grade: '', homeroom: '', track: nextTrack, hidden: !!o.hidden, note, updatedAt: Date.now() };
          mergedManual++;
        } else {
          const grade = o.grade || Util.parseClass('', o.homeroom).gradeKey || rawRow.grade;
          nextOv[tz] = { tz, grade, homeroom: o.homeroom, track: nextTrack, hidden: !!o.hidden, note, updatedAt: Date.now() };
          convertedManual++;
        }
        ovChanged = true;
        return;
      }
      const hadPlacement = !!(o.grade || o.homeroom);
      const matchesPlacement = hadPlacement && (!o.homeroom || o.homeroom === rawRow.homeroom) && (!o.grade || o.grade === rawRow.grade);
      const effHomeroom = matchesPlacement ? rawRow.homeroom : (o.homeroom || rawRow.homeroom);
      const matchesTrack = !!o.track && o.track === this.defaultTrack(rawRow.track, effHomeroom);
      const hadName = !!o.name;
      if (!matchesPlacement && !matchesTrack && !hadName) return;
      if (matchesPlacement && hadPlacement) clearedPlacements.add(tz);
      const grade = matchesPlacement ? '' : (o.grade || '');
      const homeroom = matchesPlacement ? '' : (o.homeroom || '');
      const track = matchesTrack ? '' : (o.track || '');
      const note = String(o.note || '').trim().slice(0, 200);
      if (!grade && !homeroom && !track && !o.hidden && !note) delete nextOv[tz];
      else nextOv[tz] = { tz, grade, homeroom, track, hidden: !!o.hidden, note, updatedAt: Date.now() };
      cleanedOverrides++;
      ovChanged = true;
    });

    const rawClasses = new Set(rows.map(r => r.homeroom).filter(Boolean));
    const activeClasses = new Set();
    rows.forEach(r => {
      const o = nextOv[r.tz];
      if (o && o.hidden) return;
      activeClasses.add((o && o.homeroom) || r.homeroom);
    });
    Object.values(nextOv).forEach(o => {
      if (!byTz.has(o.tz) && !o.hidden && o.grade && o.homeroom) activeClasses.add(o.homeroom);
    });

    const nextGhost = { ...(this.data.ghostClasses || {}) };
    let ghostChanged = false, mergedGhostClasses = 0, dormantGhostClasses = 0;
    Object.entries(nextGhost).forEach(([classKey, g]) => {
      if (rawClasses.has(classKey)) {
        delete nextGhost[classKey];
        mergedGhostClasses++;
        ghostChanged = true;
      } else {
        const shouldBeDormant = !activeClasses.has(classKey);
        if (!!g.dormant !== shouldBeDormant) {
          nextGhost[classKey] = { ...g, dormant: shouldBeDormant, updatedAt: Date.now() };
          if (shouldBeDormant) dormantGhostClasses++;
          ghostChanged = true;
        }
      }
    });

    if (ovChanged || ghostChanged) {
      this.data.rosterOverrides = nextOv;
      this.data.ghostClasses = nextGhost;
      if (clearedPlacements.size) {
        this.data.rosterMismatchDismissed = { ...this.data.rosterMismatchDismissed };
        clearedPlacements.forEach(tz => { delete this.data.rosterMismatchDismissed[tz]; });
      }
      this.rev++;
      const saved = this._write(this.KEYS.config, this.data);
      if (saved.ok) this.emit('config-changed');
    }
    return { cleanedOverrides, mergedManual, convertedManual, mergedGhostClasses, dormantGhostClasses };
  },

  /**
   * רשימת ההתעלמות מחניכי ז-ט מצטברת: מצבת תיכון בלבד שתיטען בהמשך לא תשכח חניכי חטיבה שנצפו בעבר,
   * ולכן קובצי 6-שנתיים לא יציפו התראות "לא במצבת". היא מתאפסת רק באיפוס מלא (reset).
   * ת.ז שהופיעה כעת במצבת כחניך תיכון מוסרת מהרשימה.
   */
  _mergeIgnored(newIds, rosterRows) {
    const inRoster = new Set(rosterRows.map(r => r.tz));
    const merged = new Set([...this._storedIgnored(), ...newIds]);
    inRoster.forEach(tz => merged.delete(tz));
    this._ignoredCache = merged;
    this._write(this.KEYS.ignoredIds, [...merged]);
    return [...merged];
  },
  _storedIgnored() {
    if (!this._ignoredCache) {
      const v = this._read(this.KEYS.ignoredIds);
      this._ignoredCache = new Set(Array.isArray(v) ? v : []);
    }
    return this._ignoredCache;
  },

  getRosterEntry() {
    if (!this._cache.masterRoster) {
      const e = this._read(this.KEYS.masterRoster);
      this._cache.masterRoster = e && Array.isArray(e.data) ? e : null;
    }
    return this._cache.masterRoster;
  },
  /**
   * מצבת עם דריסות שיוך מונחות מעל הנתונים הגולמיים (הקובץ שנטען לא משתנה לעולם).
   * כל רשומה כוללת rawGrade / rawHomeroom / rawTrack / rawClassName מהקובץ, override (אם יש) ו-hidden.
   * חניך שאינו בקובץ אך קיבל דריסה עם שכבה וכיתה נוסף כרשומה עם added: true.
   * מוחזרים גם חניכים מוסתרים (hidden) – לרשימת הניהול בלבד.
   */
  getRosterAll() {
    const e = this.getRosterEntry();
    const ov = this.data.rosterOverrides || {};
    if (!e && (this.isRosterCleared() || !Object.values(ov).some(o => o && o.grade && o.homeroom))) return [];
    const src = e ? e.data : null;
    if (this._rosterAll && this._rosterAll.src === src) return this._rosterAll.rows;
    const raw = (e ? e.data : []).filter(r => !Util.isJunior(r.grade));
    const classNames = {};
    raw.forEach(r => { if (r.className && !classNames[r.homeroom]) classNames[r.homeroom] = r.className; });
    const inRaw = new Set();
    const rows = raw.map(r => {
      inRaw.add(r.tz);
      const o = ov[r.tz] || null;
      const rec = { ...r, rawGrade: r.grade, rawHomeroom: r.homeroom, rawTrack: r.track, rawClassName: r.className, override: o, hidden: false, manual: false };
      if (o) {
        if (o.homeroom) {
          rec.homeroom = o.homeroom;
          rec.grade = o.grade || Util.parseClass('', o.homeroom).gradeKey || rec.grade;
          if (o.homeroom !== r.homeroom) rec.className = classNames[o.homeroom] || '';
        } else if (o.grade) rec.grade = o.grade;
        if (o.track) rec.track = o.track;
        rec.hidden = !!o.hidden;
      }
      return rec;
    });
    Object.values(ov).forEach(o => {
      if (inRaw.has(o.tz) || !o.grade || !o.homeroom) return;
      rows.push({
        tz: o.tz, firstName: o.name || o.tz, lastName: '', grade: o.grade, homeroom: o.homeroom, track: o.track || 'רגילה',
        className: classNames[o.homeroom] || '', rawGrade: '', rawHomeroom: '', rawTrack: '', rawClassName: '',
        override: o, hidden: !!o.hidden, added: true, manual: !!o.manual
      });
    });
    this._rosterAll = { src, rows };
    return rows;
  },
  /** חניכים פעילים בלבד: ללא ז-ט וללא מוסתרים, עם הדריסות מוחלות */
  getRoster() {
    const e = this.getRosterEntry();
    const ov = this.data.rosterOverrides || {};
    if (!e && (this.isRosterCleared() || !Object.values(ov).some(o => o && !o.hidden && o.grade && o.homeroom))) return [];
    const src = e ? e.data : null;
    if (!this._rosterView || this._rosterView.src !== src) this._rosterView = { src, rows: this.getRosterAll().filter(r => !r.hidden) };
    return this._rosterView.rows;
  },
  /** ת.ז של חניכים שהוסתרו ידנית (עזב / לא פעיל): אינם "לא במצבת", והנתונים שלהם נשמרים לשחזור */
  hiddenIds() {
    return new Set(Object.values(this.data.rosterOverrides || {}).filter(o => o.hidden).map(o => o.tz));
  },
  _invalidateRoster() { this._rosterView = null; this._rosterAll = null; },

  /* ---------- דריסת שיוך שכבה וכיתת אם ---------- */
  getRosterOverrides() { return this.data.rosterOverrides || {}; },

  _updateRosterMismatchDismissals(clearIds, acknowledgeIds = []) {
    clearIds.forEach(id => { delete this.data.rosterMismatchDismissed[id]; });
    if (!acknowledgeIds.length) return;
    const mismatches = new Map(this.detectRosterMismatches().map(m => [m.tz, m]));
    acknowledgeIds.forEach(id => {
      const mismatch = mismatches.get(id);
      if (mismatch) this.data.rosterMismatchDismissed[id] = mismatch.signature;
    });
  },

  /**
   * יוצר / מעדכן דריסה לחניך. patch: { grade, homeroom, track, hidden, note, name }. ערך ריק = ללא שינוי לשדה.
   * דריסה שזהה למקור (או ריקה לגמרי) נמחקת. חניך שאינו בקובץ המצבת דורש שכבה וכיתה (ושם).
   */
  setRosterOverride(tz, patch) {
    const denied = this.requireEdit(); if (denied) return denied;
    const c = this._composeOverride(tz, patch);
    if (!c.ok) return c;
    const { id, entry, empty } = c;
    const previous = this.data.rosterOverrides[id], dismissed = this.data.rosterMismatchDismissed[id];
    const prevGhost = this.data.ghostClasses;
    if (empty) delete this.data.rosterOverrides[id]; else this.data.rosterOverrides[id] = entry;
    if (!empty && !entry.hidden && entry.homeroom && this.data.ghostClasses[entry.homeroom]?.dormant) {
      this.data.ghostClasses = { ...prevGhost, [entry.homeroom]: { ...prevGhost[entry.homeroom], dormant: false, updatedAt: Date.now() } };
    }
    this._invalidateRoster();
    const placementChange = Object.prototype.hasOwnProperty.call(patch, 'homeroom') ||
      Object.prototype.hasOwnProperty.call(patch, 'grade');
    const visibilityChange = typeof patch.hidden === 'boolean';
    const clearDismissal = placementChange || visibilityChange;
    this._updateRosterMismatchDismissals(
      clearDismissal ? [id] : [],
      placementChange && !entry.hidden ? [id] : []
    );
    const res = this.save();
    if (res.ok === false) {
      if (previous) this.data.rosterOverrides[id] = previous; else delete this.data.rosterOverrides[id];
      if (dismissed !== undefined) this.data.rosterMismatchDismissed[id] = dismissed;
      else delete this.data.rosterMismatchDismissed[id];
      this.data.ghostClasses = prevGhost;
      this._invalidateRoster();
      return res;
    }
    this.emit('roster-changed');
    return { ok: true, removed: empty };
  },

  /**
   * עדכון קבוצתי של דריסות בשמירה אחת: items = [{ tz, patch }]. פריט לא תקין מדולג ונספר ב-failed (עם הודעת השגיאה הראשונה),
   * וכישלון שמירה מחזיר את כל הדריסות למצבן הקודם.
   */
  setRosterOverridesBatch(items) {
    const denied = this.requireEdit(); if (denied) return denied;
    const prevOv = this.data.rosterOverrides, prevDismissed = this.data.rosterMismatchDismissed, prevGhost = this.data.ghostClasses;
    this.data.rosterOverrides = { ...prevOv };
    this.data.rosterMismatchDismissed = { ...prevDismissed };
    this.data.ghostClasses = { ...prevGhost };
    const dismissalActions = new Map();
    let applied = 0, failed = 0, error = '';
    items.forEach(({ tz, patch }) => {
      const c = this._composeOverride(tz, patch);
      if (!c.ok) { failed++; error = error || c.error; return; }
      if (c.empty) delete this.data.rosterOverrides[c.id];
      else {
        this.data.rosterOverrides[c.id] = c.entry;
        if (!c.entry.hidden && c.entry.homeroom && this.data.ghostClasses[c.entry.homeroom]?.dormant) {
          this.data.ghostClasses[c.entry.homeroom] = { ...this.data.ghostClasses[c.entry.homeroom], dormant: false, updatedAt: Date.now() };
        }
      }
      const placementChange = Object.prototype.hasOwnProperty.call(patch, 'homeroom') ||
        Object.prototype.hasOwnProperty.call(patch, 'grade');
      if (placementChange || typeof patch.hidden === 'boolean')
        dismissalActions.set(c.id, placementChange && !c.entry.hidden);
      applied++;
      this._invalidateRoster();
    });
    if (!applied) {
      this.data.rosterOverrides = prevOv; this.data.rosterMismatchDismissed = prevDismissed; this.data.ghostClasses = prevGhost;
      this._invalidateRoster();
      return { ok: true, applied, failed, error };
    }
    this._updateRosterMismatchDismissals(
      [...dismissalActions.keys()],
      [...dismissalActions].filter(([, acknowledge]) => acknowledge).map(([id]) => id)
    );
    const res = this.save();
    if (res.ok === false) {
      this.data.rosterOverrides = prevOv; this.data.rosterMismatchDismissed = prevDismissed; this.data.ghostClasses = prevGhost;
      this._invalidateRoster();
      return res;
    }
    this.emit('roster-changed');
    return { ok: true, applied, failed, error };
  },

  _composeOverride(tz, patch) {
    const id = Util.normId(tz);
    if (!id) return { ok: false, error: 'ת.ז לא תקינה' };
    const rawRow = (this.getRosterEntry() ? this.getRosterEntry().data : []).find(r => r.tz === id && !Util.isJunior(r.grade)) || null;
    const next = { ...(this.data.rosterOverrides[id] || {}), ...patch };
    let grade = next.grade || '', homeroom = String(next.homeroom || '').trim();
    if (grade && !Util.GRADE_KEYS.includes(grade)) return { ok: false, error: 'שכבה לא תקינה (י / י"א / י"ב)' };
    if (homeroom) {
      const p = Util.parseClass(grade, homeroom);
      if (!p.classKey) return { ok: false, error: 'כיתת אם לא תקינה. יש להזין למשל יא3' };
      if (grade && p.gradeKey !== grade) return { ok: false, error: `כיתת האם ${p.classKey} אינה בשכבה שנבחרה` };
      if (!Util.GRADE_KEYS.includes(p.gradeKey)) return { ok: false, error: 'הכיתה חייבת להיות בשכבות י-יב' };
      grade = p.gradeKey; homeroom = p.classKey;
    } else if (grade && (!rawRow || grade !== rawRow.grade)) {
      return { ok: false, error: 'בשינוי שכבה יש להזין גם כיתת אם חדשה' };
    } else grade = '';
    if (rawRow && grade === rawRow.grade && homeroom === rawRow.homeroom) { grade = ''; homeroom = ''; }
    if (!rawRow && !(grade && homeroom) && !next.hidden) return { ok: false, error: 'חניך שאינו במצבת דורש שכבה וכיתת אם' };
    let track = next.track && this.TRACKS.includes(next.track) ? next.track : '';
    if (next.track && !track) return { ok: false, error: 'מסלול לא תקין' };
    if (rawRow && track === this.defaultTrack(rawRow.track, homeroom || rawRow.homeroom)) track = '';
    const entry = { tz: id, grade, homeroom, track, hidden: !!next.hidden, note: String(next.note || '').trim().slice(0, 200), updatedAt: Date.now() };
    if (!rawRow) {
      entry.name = String(next.name || '').trim();
      const isManual = next.manual !== undefined ? !!next.manual : !!(grade && homeroom);
      if (isManual) entry.manual = true;
    }
    const empty = !entry.grade && !entry.homeroom && !entry.track && !entry.hidden && !entry.note;
    return { ok: true, id, entry, empty };
  },
  removeRosterOverride(tz) {
    const denied = this.requireEdit(); if (denied) return denied;
    const id = Util.normId(tz);
    const previous = this.data.rosterOverrides[id], dismissed = this.data.rosterMismatchDismissed[id];
    delete this.data.rosterOverrides[id];
    delete this.data.rosterMismatchDismissed[id];
    this._invalidateRoster();
    const res = this.save();
    if (res.ok === false) {
      if (previous) this.data.rosterOverrides[id] = previous;
      if (dismissed !== undefined) this.data.rosterMismatchDismissed[id] = dismissed;
      this._invalidateRoster();
      return res;
    }
    this.emit('roster-changed');
    return res;
  },
  clearRosterOverrides() {
    const denied = this.requireEdit(); if (denied) return denied;
    const previous = this.data.rosterOverrides, previousDismissed = this.data.rosterMismatchDismissed;
    this.data.rosterOverrides = {};
    this.data.rosterMismatchDismissed = {};
    this._invalidateRoster();
    const res = this.save();
    if (res.ok === false) {
      this.data.rosterOverrides = previous;
      this.data.rosterMismatchDismissed = previousDismissed;
      this._invalidateRoster();
    }
    return res;
  },
  /** "השאר לפי מצבת": הסתירה לא תוצג שוב, אלא אם השיוך במשוב ישתנה (החתימה שונה) */
  dismissRosterMismatch(tz, signature) {
    const denied = this.requireEdit(); if (denied) return denied;
    this.data.rosterMismatchDismissed[Util.normId(tz)] = signature;
    return this.save();
  },

  /**
   * סתירות שיוך: חניכים פעילים שהשכבה / כיתת האם שלהם בקובץ הקבוצות או בציונים השוטפים
   * שונות מהשיוך הפעיל במצבת (אחרי דריסות). דריסה שאימצה את שיוך המשוב פותרת את הסתירה.
   * מוחזר: [{ tz, name, grade, homeroom, rawGrade, rawHomeroom, sources: [{ source, grade, homeroom }], adopt, signature }]
   */
  detectRosterMismatches() {
    const roster = this.getRosterAll();
    const rosterById = new Map(roster.map(t => [t.tz, t]));
    const placementsById = key => {
      const m = new Map();
      this.getRows(key).forEach(r => {
        const t = rosterById.get(r.tz);
        if (r.isTeacher || !t || t.hidden || m.has(r.tz) || !Util.GRADE_KEYS.includes(r.gradeKey)) return;
        const placement = { grade: r.gradeKey, homeroom: r.classKey || '' };
        if (placement.grade !== t.grade || (placement.homeroom && placement.homeroom !== t.homeroom)) m.set(r.tz, placement);
      });
      return m;
    };
    const sourcesOf = [['groups', placementsById('groupsData')], ['grades', placementsById('sadinData')]];
    const out = [];
    roster.forEach(t => {
      if (t.hidden) return;
      const srcs = [];
      sourcesOf.forEach(([source, map]) => {
        const s = map.get(t.tz);
        if (s) srcs.push({ source, ...s });
      });
      if (!srcs.length) return;
      const signature = srcs.map(s => `${s.source}:${s.grade}:${s.homeroom}`).join('|');
      if (this.data.rosterMismatchDismissed[t.tz] === signature) return;
      const adopt = srcs.find(s => s.homeroom) || null;
      out.push({
        tz: t.tz, name: `${t.firstName} ${t.lastName}`.trim() || t.tz, grade: t.grade, homeroom: t.homeroom,
        rawGrade: t.rawGrade, rawHomeroom: t.rawHomeroom, sources: srcs, adopt, signature
      });
    });
    return out;
  },
  /** ת.ז של חניכי ז-ט שיש להתעלם מהם בכל הקובצים */
  ignoredIds() {
    const e = this.getRosterEntry();
    const set = new Set([...this._storedIgnored(), ...(e && Array.isArray(e.ignoredIds) ? e.ignoredIds : [])]);
    if (e) e.data.forEach(r => { if (Util.isJunior(r.grade)) set.add(r.tz); });
    return set;
  },
  rosterMap() { return new Map(this.getRoster().map(r => [r.tz, r])); },

  /** חניך חטיבה (ז-ט) לפי שכבה או כיתת אם, גם בנתונים שנשמרו לפני הוספת הסינון */
  isJuniorRecord(r) {
    const grade = String(r.grade ?? '').trim(), home = String(r.homeroom ?? '').trim();
    return Util.isJunior(Util.normGrade(grade)) || /^[זחט](['׳״"]|\d|\s|$)/.test(grade) || /^[זחט](['׳״"]|\d|\s|$)/.test(home);
  },

  /** מסיר חניכי ז-ט מהמצבת השמורה ורושם את ת.ז שלהם ב-ignoredIds */
  scrubRoster() {
    const e = this.getRosterEntry();
    if (!e) return 0;
    const keep = [], ignored = new Set(Array.isArray(e.ignoredIds) ? e.ignoredIds : []);
    let removed = 0;
    e.data.forEach(r => { if (this.isJuniorRecord(r)) { ignored.add(r.tz); removed++; } else keep.push(r); });
    if (!removed) return 0;
    const entry = { ...e, data: keep, ignoredIds: [...ignored] };
    if (this._write(this.KEYS.masterRoster, entry).ok) { this._cache.masterRoster = entry; this._invalidateRoster(); }
    return removed;
  },

  /**
   * מסיר שורות של חניכי ז-ט: ת.ז שהמצבת מסמנת כחטיבה, או שכבה ז-ט בשורה (כשהחניך אינו חניך תיכון במצבת).
   * בקובץ קבוצות נמחקות גם שורות המורה של קבוצה שנשארה בלי חניכי תיכון.
   */
  filterJuniorRows(type, rows) {
    const roster = this.rosterMap(), ignoredIds = this.ignoredIds();
    const isJunior = r => !r.isTeacher && !roster.has(r.tz) && (ignoredIds.has(r.tz) || Util.isJunior(r.gradeKey));
    const kept = rows.filter(r => !isJunior(r));
    if (type === 'groups') {
      const removedGroups = new Set(rows.filter(isJunior).map(r => r.groupId));
      const liveGroups = new Set(kept.filter(r => !r.isTeacher).map(r => r.groupId));
      const result = kept.filter(r => !(r.isTeacher && removedGroups.has(r.groupId) && !liveGroups.has(r.groupId)));
      return { rows: result, ignored: rows.length - result.length };
    }
    return { rows: kept, ignored: rows.length - kept.length };
  },

  /** מנקה את קובצי הקבוצות / הציונים / הבגרות השמורים משורות של חניכי ז-ט */
  async scrubDatasets(userEdit = false) {
    const types = { groupsData: 'groups', sadinData: 'grades', bagrutData: 'bagrut' };
    for (const key of this.DATASET_KEYS) {
      const e = this._cache[key];
      if (!e) continue;
      const { rows, ignored } = this.filterJuniorRows(types[key], e.data);
      if (!ignored) continue;
      const entry = { ...e, data: rows };
      const result = await this._storePut(key, entry, userEdit);
      if (result.ok) this._cache[key] = entry;
      else if (userEdit) throw new Error(result.error);
    }
  },
  clearRoster() {
    const denied = this.requireEdit(); if (denied) return denied;
    delete this._memory[this.KEYS.masterRoster];
    delete this._cache.masterRoster;
    this.emit('roster-changed');
  },

  /* ---------- קובצי משנה + עדכניות בזיכרון ---------- */
  _idb: null,
  ready: null,

  _openIdb() {
    return new Promise(resolve => {
      let settled = false;
      const finish = db => {
        if (settled) { if (db) db.close(); return; }
        settled = true;
        resolve(db);
      };
      try {
        const req = indexedDB.open('schoolDashboard', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('datasets');
        req.onsuccess = () => finish(req.result);
        req.onerror = () => finish(null);
        req.onblocked = () => finish(null);
      } catch (e) { finish(null); }
    });
  },

  _idbRun(mode, fn, userEdit = false) {
    return new Promise((resolve, reject) => {
      const tx = this._idb.transaction('datasets', mode);
      const req = fn(tx.objectStore('datasets'));
      const cancel = () => {
        if (window.App && !window.App.canEdit()) {
          try { tx.abort(); } catch (e) { if (e.name !== 'InvalidStateError') throw e; }
        }
      };
      const cleanup = () => {
        if (userEdit) ['sd:cloud-status', 'sd:cloud-signedout', 'sd:cloud-conflict'].forEach(name => window.removeEventListener(name, cancel));
      };
      if (userEdit) ['sd:cloud-status', 'sd:cloud-signedout', 'sd:cloud-conflict'].forEach(name => window.addEventListener(name, cancel));
      tx.oncomplete = () => { cleanup(); resolve(req ? req.result : undefined); };
      tx.onerror = () => { cleanup(); reject(tx.error); };
      tx.onabort = () => { cleanup(); reject(tx.error || new Error('העריכה בוטלה עקב שינוי במצב ההתחברות.')); };
    });
  },

  async _storeGet(key) {
    return this._read(this.KEYS[key]);
  },
  async _storePut(key, entry, userEdit = false) {
    if (this._sessionClosing) return { ok: false, error: 'ההפעלה המקומית נסגרת; לא ניתן לשמור נתונים.' };
    if (userEdit) { const denied = this.requireEdit(); if (denied) return denied; }
    return this._write(this.KEYS[key], entry);
  },
  async _storeDelete(key, userEdit = false) {
    if (userEdit) { const denied = this.requireEdit(); if (denied) throw new Error(denied.error); }
    delete this._memory[this.KEYS[key]];
  },

  /** הסרת עותקים ישנים (לפני המעבר ל-IndexedDB) מ-localStorage, כדי שלא יצרכו את מכסת ה-5MB */
  _purgeLegacyCopy(key) {
    try { localStorage.removeItem(this.KEYS[key]); } catch (e) { /* noop */ }
  },

  /** טוען את קובצי המשנה השמורים לזיכרון. יש להמתין ל-Config.ready לפני קריאה ראשונה */
  async initStorage() {
    return this;
  },

  async setDataset(key, data, fileName) {
    const denied = this.requireEdit(); if (denied) return denied;
    if (!this.DATASET_KEYS.includes(key)) return { ok: false, error: `מפתח נתונים לא מוכר: ${key}` };
    if (!Array.isArray(data)) return { ok: false, error: 'פורמט נתונים לא תקין.' };
    const entry = { data, fileName: fileName || '', uploadedAt: Date.now() };
    const res = await this._storePut(key, entry, true);
    if (!res.ok) return res;
    this._cache[key] = entry;
    delete this._staleDismissed[key];
    this.emit('dataset-changed', { key });
    return { ok: true, count: data.length };
  },

  getDataset(key) { return this.DATASET_KEYS.includes(key) ? (this._cache[key] || null) : null; },

  /**
   * מיזוג מצטבר של קובץ משנה: משוב מייצא קבוצות, סדין ובגרות לכל שכבה בנפרד, ולכן טעינת י"ב אינה מוחקת את י' ו-י"א.
   *  groups / sadin: מוחלפות רק שורות השכבות (וחניכים) שמופיעים בשורות החדשות; שורות שכבות אחרות נשמרות.
   *    שכבת שורה = gradeKey, ובהיעדרו שכבת החניך במצבת. כשאין שכבה כלל (קובץ שטוח ישן) – החלפה מלאה.
   *  bagrut: החלפה נקייה לפי השכבות שהקובץ מכסה (משו"ב כמקור אמת יחיד לכל שכבה, כולל הסרת רשומות ישנות/מחוקות
   *    ומועדים ישנים). כשאין שכבה מזוהה כלל (קובץ שטוח חריג) – fallback בטיחותי ל-upsert ממוקד לפי ת.ז + שאלון + מועד.
   * meta: { fileName, grades }. מחזיר { ok, count, total, grades }.
   */
  async upsertDataset(key, newRows, meta = {}) {
    const denied = this.requireEdit(); if (denied) return denied;
    if (!this.DATASET_KEYS.includes(key)) return { ok: false, error: `מפתח נתונים לא מוכר: ${key}` };
    if (!Array.isArray(newRows)) return { ok: false, error: 'פורמט נתונים לא תקין.' };
    const roster = this.rosterMap();
    const incomingGradesMap = new Map();
    newRows.forEach(r => { if (r.tz && r.gradeKey) incomingGradesMap.set(r.tz, r.gradeKey); });
    const gradeOf = r => r.gradeKey || (roster.get(r.tz) || {}).grade || incomingGradesMap.get(r.tz) || '';
    const old = this.getRows(key);
    const metaGrades = Array.isArray(meta.grades) ? meta.grades.map(Util.normGrade).filter(g => g && !Util.isJunior(g)) : [];
    const grades = [...new Set([...metaGrades, ...newRows.map(gradeOf)].filter(Boolean))];
    let kept;
    if (key === 'bagrutData') {
      if (grades.length) {
        const scope = new Set(grades);
        kept = old.filter(r => !scope.has(gradeOf(r)));
      } else {
        const keyOf = r => `${r.tz}|${r.code}|${r.moedCode || r.moed || ''}`;
        const incoming = new Set(newRows.map(keyOf));
        kept = old.filter(r => !incoming.has(keyOf(r)));
      }
    } else if (!grades.length) {
      kept = [];
    } else {
      const scope = new Set(grades);
      const tzs = new Set(newRows.filter(r => r.tz && !r.isTeacher).map(r => r.tz));
      const teacherGroups = new Set(newRows.filter(r => r.isTeacher).map(r => r.groupId));
      kept = old.filter(r => !(scope.has(gradeOf(r)) || (r.tz && !r.isTeacher && tzs.has(r.tz)) || (r.isTeacher && teacherGroups.has(r.groupId))));
    }
    const prev = this._cache[key];
    const name = meta.fileName || '';
    const replaceAll = key !== 'bagrutData' && !grades.length;
    const prevFiles = replaceAll ? [] : ((prev && prev.files) || (prev && prev.fileName ? [{ name: prev.fileName }] : []));
    const files = [...prevFiles.filter(f => f.name !== name), ...(name ? [{ name, uploadedAt: Date.now(), grades }] : [])].slice(-12);
    const entry = {
      data: [...kept, ...newRows], uploadedAt: Date.now(), files,
      fileName: files.length > 1 ? `${files.length} קבצים` : (files[0] ? files[0].name : name)
    };
    const res = await this._storePut(key, entry, true);
    if (!res.ok) return res;
    this._cache[key] = entry;
    delete this._staleDismissed[key];
    this.emit('dataset-changed', { key });
    return { ok: true, count: newRows.length, total: entry.data.length, grades };
  },
  getRows(key) { const e = this.getDataset(key); return e ? e.data : []; },

  async clearDataset(key) {
    const denied = this.requireEdit(); if (denied) throw new Error(denied.error);
    if (!this.DATASET_KEYS.includes(key)) throw new Error('מפתח נתונים לא מוכר');
    await this._storeDelete(key, true);
    this._cache[key] = null;
    this.emit('dataset-changed', { key });
  },

  async clearSadinGrade(grade) {
    const denied = this.requireEdit(); if (denied) return denied;
    if (!Util.GRADE_KEYS.includes(grade)) return { ok: false, error: 'שכבה לא תקינה' };
    const entry = this.getDataset('sadinData');
    if (!entry) return { ok: false, error: 'לא נטען קובץ ציונים שוטפים' };
    const roster = this.rosterMap();
    const gradeOf = row => row.gradeKey || (roster.get(row.tz) || {}).grade || '';
    const data = entry.data.filter(row => gradeOf(row) !== grade);
    if (data.length === entry.data.length) return { ok: false, error: 'אין נתונים לשכבה שנבחרה' };
    if (!data.length) {
      await this.clearDataset('sadinData');
    } else {
      const files = (entry.files || []).map(f => ({
        ...f, ...(Array.isArray(f.grades) ? { grades: f.grades.filter(g => g !== grade) } : {})
      })).filter(f => !Array.isArray(f.grades) || f.grades.length);
      const next = { ...entry, data, files, fileName: files.length > 1 ? `${files.length} קבצים` : (files[0] ? files[0].name : entry.fileName) };
      const res = await this._storePut('sadinData', next, true);
      if (!res.ok) return res;
      this._cache.sadinData = next;
      this.emit('dataset-changed', { key: 'sadinData' });
    }
    return { ok: true, removed: entry.data.length - data.length };
  },

  async clearAllData() {
    const denied = this.requireEdit(); if (denied) throw new Error(denied.error);
    let changed = false;
    try {
      for (const k of this.DATASET_KEYS) { await this._storeDelete(k, true); this._cache[k] = null; changed = true; }
    } finally {
      if (changed) { this._staleDismissed = {}; this.emit('dataset-changed', { key: 'all' }); }
    }
  },

  /** 'fresh' (<3 ימים) | 'aging' (3–10) | 'stale' (>10) | 'empty' */
  getFreshnessStatus(key) {
    const e = key === 'masterRoster' ? this.getRosterEntry() : this.getDataset(key);
    if (!e || !e.uploadedAt) return 'empty';
    const days = (Date.now() - e.uploadedAt) / 86400000;
    if (days < this.FRESH_DAYS) return 'fresh';
    if (days <= this.STALE_DAYS) return 'aging';
    return 'stale';
  },

  getFreshnessInfo(key) {
    const status = this.getFreshnessStatus(key);
    const e = key === 'masterRoster' ? this.getRosterEntry() : this.getDataset(key);
    if (status === 'empty') {
      return { status, tone: 'slate', message: 'טרם נטען קובץ', primaryAction: 'טען קובץ', secondaryAction: '', fileName: '', uploadedAt: 0, ageDays: 0 };
    }
    const ageDays = Math.floor((Date.now() - e.uploadedAt) / 86400000);
    const dateTime = Util.formatDateTime(e.uploadedAt), date = Util.formatDate(e.uploadedAt);
    const base = { status, fileName: e.fileName, uploadedAt: e.uploadedAt, ageDays, dateTime, date };
    if (status === 'fresh') {
      return { ...base, tone: 'emerald', message: `מעודכן: ${dateTime} (${e.fileName})`, primaryAction: 'החלף קובץ', secondaryAction: '' };
    }
    if (status === 'aging') {
      return { ...base, tone: 'amber', message: `שים לב: הנתונים מלפני ${ageDays} ימים (${date})`, primaryAction: 'טען קובץ עדכני', secondaryAction: '' };
    }
    return {
      ...base, tone: 'red', message: `הנתונים מלפני ${ageDays} ימים (${date})`,
      primaryAction: 'טען קובץ עדכני עכשיו', secondaryAction: `המשך לצפייה בנתונים מ-${date}`
    };
  },

  dismissStale(key) { this._staleDismissed[key] = true; },
  isStaleDismissed(key) { return !!this._staleDismissed[key]; },

  setLastMashovImportAt(ts = Date.now()) {
    const denied = this.requireEdit(); if (denied) return denied;
    this.data.lastMashovImportAt = Number.isFinite(ts) && ts > 0 ? ts : Date.now();
    return this.save();
  },

  getLastImportAt() {
    const stored = this.data && Number.isFinite(this.data.lastMashovImportAt) ? this.data.lastMashovImportAt : 0;
    const files = ['masterRoster', ...this.DATASET_KEYS].map(k => {
      const e = k === 'masterRoster' ? this.getRosterEntry() : this.getDataset(k);
      return e && Number.isFinite(e.uploadedAt) ? e.uploadedAt : 0;
    });
    return Math.max(stored, ...files);
  },

  /**
   * התאמת קובץ משנה מול המצבת: המצבת קובעת מי פעיל.
   * missing – חניכים במצבת שחסרים בקובץ; unknown – ת.ז בקובץ שאינן במצבת (מוחרגות מה-KPI).
   */
  reconcile(key) {
    const roster = this.rosterMap(), ignored = new Set([...this.ignoredIds(), ...this.hiddenIds()]);
    const rows = this.getRows(key);
    const inFile = new Set(), unknown = new Set();
    rows.forEach(r => {
      if (r.isTeacher) return;
      const tz = Util.normId(r.tz);
      if (!tz || ignored.has(tz)) return;
      if (roster.has(tz)) inFile.add(tz); else unknown.add(tz);
    });
    const missing = [...roster.values()].filter(t => !inFile.has(t.tz));
    return { missing, unknown: [...unknown], matched: inFile.size };
  },

  /* ---------- פרופילי מיפוי עמודות ---------- */
  getMapping(type) { return this.mappingProfiles[type] || null; },
  setMapping(type, mapping) {
    const next = { ...this.mappingProfiles, [type]: mapping };
    const result = this._write(this.MAPPING_KEY, next);
    if (result.ok) this.mappingProfiles = next;
    return result;
  },

  /* ---------- כיתות רפאים וסימון בדיקה ---------- */
  _normalizeGhostClasses(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out = {};
    Object.entries(raw).forEach(([k, v]) => {
      if (!v || typeof v !== 'object') return;
      const p = Util.parseClass(v.grade || '', v.classKey || k);
      if (!p.classKey || !Util.GRADE_KEYS.includes(p.gradeKey)) return;
      out[p.classKey] = { classKey: p.classKey, grade: p.gradeKey, dormant: !!v.dormant, updatedAt: Number(v.updatedAt) || 0 };
    });
    return out;
  },
  getGhostClasses() { return this.data.ghostClasses || {}; },
  isGhostClass(classKey) { return !!(this.data.ghostClasses && this.data.ghostClasses[classKey]); },
  isDormantGhostClass(classKey) { return !!(this.data.ghostClasses && this.data.ghostClasses[classKey] && this.data.ghostClasses[classKey].dormant); },
  /** כיתות רפאים פעילות להזרקה למאגר ולכל סינוני המסכים (כיתות רדומות שנותרו ריקות אחרי קליטת מצבת מוסתרות ממסכי העבודה) */
  activeGhostClasses() {
    return Object.values(this.getGhostClasses()).filter(g => !g.dormant).map(g => g.classKey);
  },
  allHomeroomClasses({ includeDormant = false } = {}) {
    const raw = (this.getRosterEntry()?.data || []).filter(r => !Util.isJunior(r.grade)).map(r => r.homeroom);
    const active = this.getRoster().map(r => r.homeroom);
    const ghosts = Object.values(this.getGhostClasses()).filter(g => includeDormant || !g.dormant).map(g => g.classKey);
    return [...new Set([...raw, ...active, ...ghosts].filter(Boolean))]
      .sort((a, b) => Util.ord(Util.parseClass('', a).gradeKey) - Util.ord(Util.parseClass('', b).gradeKey) || a.localeCompare(b, 'he', { numeric: true }));
  },
  upsertGhostClass(gradeRaw, classRaw, opts = {}) {
    const denied = this.requireEdit(); if (denied) return denied;
    const gradeHint = Util.normGrade(gradeRaw);
    const p = Util.parseClass(gradeHint, String(classRaw ?? '').trim());
    if (!p.classKey || !Util.GRADE_KEYS.includes(p.gradeKey)) {
      return { ok: false, error: 'יש להזין מספר או קוד כיתה תקין בשכבות י-יב (למשל 5 או יא5).' };
    }
    if (gradeHint && p.gradeKey !== gradeHint) {
      return { ok: false, error: `הכיתה ${p.classKey} שייכת לשכבה ${Util.gl(p.gradeKey)} ולא לשכבה ${Util.gl(gradeHint)}.` };
    }
    const inRaw = (this.getRosterEntry()?.data || []).some(r => r.homeroom === p.classKey);
    if (inRaw) return { ok: false, error: `הכיתה ${p.classKey} כבר קיימת בקובץ המצבת.` };
    const prevGhost = this.data.ghostClasses, prevRev = this.data.classReviews;
    this.data.ghostClasses = { ...prevGhost, [p.classKey]: { classKey: p.classKey, grade: p.gradeKey, dormant: false, updatedAt: Date.now() } };
    if (opts.review !== undefined) {
      this.data.classReviews = { ...prevRev };
      if (opts.review) this.data.classReviews[p.classKey] = true; else delete this.data.classReviews[p.classKey];
    }
    const res = this.save();
    if (res.ok === false) {
      this.data.ghostClasses = prevGhost; this.data.classReviews = prevRev;
      return res;
    }
    this._invalidateRoster();
    this.emit('roster-changed');
    return { ok: true, classKey: p.classKey, grade: p.gradeKey };
  },
  removeGhostClass(classKey) {
    const denied = this.requireEdit(); if (denied) return denied;
    if (!this.isGhostClass(classKey)) return { ok: false, error: 'ניתן למחוק רק כיתת רפאים שנוצרה ידנית.' };
    const activeCount = this.getRoster().filter(r => r.homeroom === classKey).length;
    if (activeCount > 0) return { ok: false, error: `בכיתה ${classKey} עדיין משובצים ${activeCount} חניכים פעילים. יש להעבירם או להסתירם תחילה.` };
    const prevGhost = this.data.ghostClasses, prevSpec = this.data.specialEdClasses, prevRev = this.data.classReviews, prevOv = this.data.rosterOverrides;
    this.data.ghostClasses = { ...prevGhost }; delete this.data.ghostClasses[classKey];
    this.data.specialEdClasses = { ...prevSpec }; delete this.data.specialEdClasses[classKey];
    this.data.classReviews = { ...prevRev }; delete this.data.classReviews[classKey];
    /* ניקוי הפניה לכיתה שנמחקה מרשומות מוסתרות בלבד אם נותרו כאלה */
    const nextOv = { ...prevOv };
    Object.entries(nextOv).forEach(([tz, o]) => {
      if (o && o.hidden && o.homeroom === classKey) nextOv[tz] = { ...o, grade: '', homeroom: '', updatedAt: Date.now() };
    });
    this.data.rosterOverrides = nextOv;
    this._invalidateRoster();
    const res = this.save();
    if (res.ok === false) {
      this.data.ghostClasses = prevGhost; this.data.specialEdClasses = prevSpec; this.data.classReviews = prevRev; this.data.rosterOverrides = prevOv;
      this._invalidateRoster();
      return res;
    }
    this.emit('roster-changed');
    return { ok: true };
  },
  isClassReview(classKey) { return !!(this.data.classReviews && this.data.classReviews[classKey]); },
  setClassReview(classKey, value) {
    const denied = this.requireEdit(); if (denied) return denied;
    const prev = this.data.classReviews;
    this.data.classReviews = { ...(prev || {}) };
    if (value) this.data.classReviews[classKey] = true; else delete this.data.classReviews[classKey];
    const res = this.save();
    if (res.ok === false) this.data.classReviews = prev;
    return res;
  },
  retireClassNicknames(data) {
    // Preserve legacy name-derived special-ed choices once, without retaining a second source of class names.
    const special = { ...(data.specialEdClasses || {}) };
    Object.entries(data.classNicknames || {}).forEach(([classKey, name]) => {
      if (Util.stripQuotes(name).trim() && typeof special[classKey] !== 'boolean')
        special[classKey] = /חנמ|מרחב/.test(Util.stripQuotes(name));
    });
    data.specialEdClasses = special;
    data.classNicknames = {};
  },
  /** שם כיתה מהמצבת (עמודת "שם כיתה") לפי כיתת אם */
  rosterClassNames() {
    const entry = this.getRosterEntry();
    const rows = entry ? entry.data : null;
    if (this._classNames && this._classNames.src === rows) return this._classNames.map;
    const out = {};
    (rows || []).forEach(r => { if (r.className && !out[r.homeroom]) out[r.homeroom] = r.className; });
    this._classNames = { src: rows, map: out };
    return out;
  },
  getHomeroomDisplayName(classKey) {
    if (!classKey) return 'ללא כיתה';
    const original = String(this.rosterClassNames()[classKey] || '').trim();
    if (original && Util.parseClass('', original).classKey !== classKey) return original;
    const parsed = Util.parseClass('', classKey);
    return parsed.classKey ? `${Util.gl(parsed.gradeKey)}${parsed.num}` : classKey;
  },
  /** תווית מלאה (רשמי + בית-ספרי) לשימוש בהגדרות, ארגון כיתות אם ודוחות איכות נתונים בלבד */
  classFullLabel(classKey) {
    if (!classKey) return 'ללא כיתה';
    const n = this.getHomeroomDisplayName(classKey);
    return Util.norm(n) === Util.norm(classKey) ? classKey : `${classKey} • ${n}`;
  },
  /** שם כיתה לתצוגה במסכי העבודה: שם בית-ספרי נקי בלבד (עם שכבה בסוגריים רק בעת כפילות בין שכבות, ו-fallback לשם הרשמי) */
  classLabel(classKey) {
    if (!classKey) return 'ללא כיתה';
    const n = this.getHomeroomDisplayName(classKey);
    if (Util.norm(n) === Util.norm(classKey)) return classKey;
    const normName = Util.norm(n);
    const myGrade = Util.parseClass('', classKey).gradeKey;
    const allKeys = new Set([
      ...Object.keys(this.rosterClassNames() || {}),
      ...Object.keys(this.data.ghostClasses || {})
    ]);
    if (typeof Store !== 'undefined' && Store.classes) Store.classes().forEach(k => allKeys.add(k));
    for (const k of allKeys) {
      if (k === classKey) continue;
      const otherName = this.getHomeroomDisplayName(k);
      if (otherName && Util.norm(otherName) === normName && Util.parseClass('', k).gradeKey !== myGrade) {
        return myGrade ? `${n} (${Util.gl(myGrade)})` : n;
      }
    }
    return n;
  },

  /* ---------- כיתות חנ"מ ---------- */
  ACCOMMODATION_CLUSTERS: ['רבי מלל', 'דלי מלל', 'אנגלית', 'עברית', 'מתמטיקה'],
  normalizeAccommodationClusters(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([subject, cluster]) =>
      subject.trim() && !['__proto__', 'prototype', 'constructor'].includes(subject) &&
      (cluster === '' || this.ACCOMMODATION_CLUSTERS.includes(cluster))));
  },
  setAccommodationCluster(subject, cluster) {
    const denied = this.requireEdit(); if (denied) return denied;
    if (typeof subject !== 'string' || !subject.trim() || ['__proto__', 'prototype', 'constructor'].includes(subject) ||
        (cluster !== '' && !this.ACCOMMODATION_CLUSTERS.includes(cluster))) return { ok: false, error: 'מקצוע או אשכול לא תקין' };
    const previous = this.data.accommodationClusters;
    this.data.accommodationClusters = { ...previous };
    this.data.accommodationClusters[subject] = cluster;
    const result = this.save();
    if (!result.ok) this.data.accommodationClusters = previous;
    return result;
  },
  resetAccommodationClusters() {
    const denied = this.requireEdit(); if (denied) return denied;
    const previous = this.data.accommodationClusters;
    this.data.accommodationClusters = {};
    const result = this.save();
    if (!result.ok) this.data.accommodationClusters = previous;
    return result;
  },
  /** ברירת מחדל: שם כיתה מהמצבת שמכיל "חנמ" / "מרחב" */
  autoSpecialEdClass(classKey) {
    const text = Util.stripQuotes(this.rosterClassNames()[classKey]);
    return /חנמ|מרחב/.test(text);
  },
  isSpecialEdClass(classKey) {
    const explicit = this.data.specialEdClasses[classKey];
    return typeof explicit === 'boolean' ? explicit : this.autoSpecialEdClass(classKey);
  },
  setSpecialEdClass(classKey, value) {
    const denied = this.requireEdit(); if (denied) return denied;
    const previous = this.data.specialEdClasses[classKey];
    if (!!value === this.autoSpecialEdClass(classKey)) delete this.data.specialEdClasses[classKey];
    else this.data.specialEdClasses[classKey] = !!value;
    const res = this.save();
    if (res.ok === false) {
      if (previous === undefined) delete this.data.specialEdClasses[classKey];
      else this.data.specialEdClasses[classKey] = previous;
    }
    return res;
  },
  /** מסלול ברירת מחדל: כיתת חנ"מ קובעת חנ"מ, אחרת המסלול מהמצבת */
  defaultTrack(rosterTrack, classKey) {
    return (classKey && this.isSpecialEdClass(classKey)) ? this.SPECIAL_ED : (rosterTrack || 'רגילה');
  },
  /** המסלול בפועל: שינוי בכרטיס גובר על דריסת מצבת, ושניהם גוברים על ברירת המחדל של הכיתה */
  trackFor(tz, rosterTrack, classKey) {
    const rosterOverride = this.getRosterOverrides()[tz];
    return this.getException(tz).trackOverride || (rosterOverride && rosterOverride.track) || this.defaultTrack(rosterTrack, classKey);
  },
  /** תגיות מערכת אוטומטיות (קריאה בלבד) לפי זיהוי קיים של חנ"מ ו-12 שנות לימוד */
  autoTagsForTrainee(t) {
    if (!t) return [];
    const tags = [];
    const track = this.trackFor(t.tz, t.track, t.classKey);
    if (track === this.SPECIAL_ED) tags.push(this.SPECIAL_ED);
    const ex = this.getException(t.tz);
    if (ex.isException) {
      const rawOverride = ex.overrideStatus || '';
      const ovEntry = this.OVERRIDE_STATUSES.find(s => s.value === rawOverride || s.short === rawOverride || s.label === rawOverride);
      if ((ovEntry && (ovEntry.value === 'twelve' || ovEntry.tier === 5)) || rawOverride === 'twelve') {
        tags.push('12 שנות לימוד');
      }
    }
    return tags;
  },

  /* ---------- חריגים לפי ת.ז ---------- */
  emptyException() { return { isException: false, overrideStatus: '', reason: '', trackOverride: '', note: '' }; },

  getException(tz) {
    return { ...this.emptyException(), ...(this.data.traineeExceptions[Util.normId(tz)] || {}) };
  },
  isException(tz) { return !!this.getException(tz).isException; },

  setException(tz, patch) {
    const denied = this.requireEdit(); if (denied) return denied;
    const id = Util.normId(tz);
    if (!id) return { ok: false, error: 'ת.ז לא תקינה' };
    const next = { ...this.getException(id), ...patch };
    if (next.isException && !next.overrideStatus) next.overrideStatus = this.OVERRIDE_STATUSES[1].value;
    if (next.overrideStatus && !this.OVERRIDE_STATUSES.some(s => s.value === next.overrideStatus)) next.overrideStatus = '';
    if (next.trackOverride && !this.TRACKS.includes(next.trackOverride)) next.trackOverride = '';
    const empty = !next.isException && !next.reason && !next.trackOverride && !next.note &&
      !Object.keys(next.subjectLevels || {}).length;
    if (empty) delete this.data.traineeExceptions[id]; else this.data.traineeExceptions[id] = next;
    const res = this.save();
    /* עריכת הערה בלבד אינה משנה שום חישוב: אין צורך בהערכה מחדש של כל החניכים */
    if (!Object.keys(patch).every(k => k === 'note')) this.emit('exceptions-changed', { tz: id });
    return res;
  },
  setSubjectLevel(tz, subjectId, level) {
    const id = Util.normId(tz), trainee = this.rosterMap().get(id);
    if (!trainee) return { ok: false, error: 'החניך אינו במצבת' };
    const subject = this.rulesForGrade(trainee.grade).coreSubjects.find(s => s.id === subjectId && s.variableUnits);
    if (!subject || Object.keys(subject.levels || {}).length < 2)
      return { ok: false, error: 'המקצוע אינו רב־רמתי' };
    const value = String(level || '');
    if (value && !Object.prototype.hasOwnProperty.call(subject.levels, value))
      return { ok: false, error: 'רמת היח״ל אינה מוגדרת במקצוע' };
    const levels = { ...(this.getException(id).subjectLevels || {}) };
    if (value) levels[subjectId] = value; else delete levels[subjectId];
    return this.setException(id, { subjectLevels: levels });
  },
  exceptionCount() { return Object.values(this.data.traineeExceptions).filter(e => e && e.isException).length; },

  /* ---------- כללי זכאות ---------- */
  /**
   * כללי הזכאות הפעילים: בזמן הערכת חניך (withRulesForGrade) – כללי המחזור של שכבתו;
   * אחרת – כללי המחזור המשויך לשכבת י"ב, ללא תלות במחזור הנערך בהגדרות.
   */
  rules() { return this._rulesOverride || this.rulesForGrade('יב'); },
  editRules() { return this._editProfile().rules; },

  /* ---------- מחזורי לימוד ושיוך שכבות ---------- */
  getCohortProfiles() { return this.data.cohortProfiles; },

  /** מקבל אובייקט (id ← מחזור) או מערך; מחזורים פגומים נזרקים ושיוך שכבות מתוקן בהתאם */
  saveCohortProfiles(profiles) {
    const denied = this.requireEdit(); if (denied) return denied;
    const n = this.normalizeCohorts(profiles, this.data.gradeCohortMap, null);
    const provided = Array.isArray(profiles) ? profiles : Object.values(profiles || {});
    if (!provided.length) return { ok: false, error: 'נדרש לפחות מחזור אחד' };
    this.data.cohortProfiles = n.profiles;
    this.data.gradeCohortMap = n.map;
    if (!n.profiles[this._activeCohort]) this._activeCohort = n.map['12'];
    return this._afterCohortChange();
  },

  getGradeCohortMap() { return { ...this.data.gradeCohortMap }; },

  /** מפתח שכבה מספרי ('12' / '11' / '10') מכל כתיבה: י"ב / יב / י' / 11. שכבה לא מוכרת – מחרוזת ריקה */
  gradeNum(gradeStr) {
    const k = Util.normGrade(gradeStr);
    return k && Util.ord(k) >= 10 ? String(Util.ord(k)) : '';
  },

  setGradeCohort(gradeKey, cohortId) {
    const denied = this.requireEdit(); if (denied) return denied;
    const g = this.gradeNum(gradeKey);
    if (!g) return { ok: false, error: 'שכבה לא תקינה' };
    if (!this.data.cohortProfiles[cohortId]) return { ok: false, error: 'מחזור לא קיים' };
    this.data.gradeCohortMap[g] = cohortId;
    return this._afterCohortChange();
  },

  _afterCohortChange() {
    this._syncQuestionnaires();
    const res = this.save();
    this.emit('rules-changed');
    return res;
  },

  _cohortOfGrade(gradeStr) {
    const d = this.data, map = d.gradeCohortMap;
    const id = map[this.gradeNum(gradeStr) || '12'] || map['12'];
    return d.cohortProfiles[id] || Object.values(d.cohortProfiles)[0];
  },

  /** כללי המחזור המשויך לשכבה; שכבה לא מוכרת נופלת למחזור י"ב */
  rulesForGrade(gradeStr) { return this._cohortOfGrade(gradeStr).rules; },
  getCohortNameForGrade(gradeStr) { return this._cohortOfGrade(gradeStr).name; },
  getCohortIdForGrade(gradeStr) { return this._cohortOfGrade(gradeStr).id; },

  /** מריץ פונקציה כשכל הקריאות ל-Config.rules() מחזירות את כללי המחזור של השכבה (תומך בקריאות מקוננות) */
  withRulesForGrade(gradeStr, fn) {
    const restore = this.pushRulesForGrade(gradeStr);
    try { return fn(); } finally { restore(); }
  },
  /** מריץ פונקציה כשכל הקריאות ל-Config.rules() מחזירות את אובייקט הכללים שנמסר (לבדיקה מול מחזור אחר) */
  withRules(rules, fn) {
    const prev = this._rulesOverride;
    this._rulesOverride = rules;
    try { return fn(); } finally { this._rulesOverride = prev; }
  },
  pushRulesForGrade(gradeStr) {
    const prev = this._rulesOverride;
    this._rulesOverride = this.rulesForGrade(gradeStr);
    return () => { this._rulesOverride = prev; };
  },

  /* המחזור הנערך בהגדרות (בזיכרון בלבד; אינו מסונכרן לענן) */
  _editProfile() {
    const d = this.data;
    return d.cohortProfiles[this._activeCohort] || d.cohortProfiles[d.gradeCohortMap['12']] || Object.values(d.cohortProfiles)[0];
  },
  getActiveCohortId() { return this._editProfile().id; },
  setActiveCohort(id) { if (this.data.cohortProfiles[id]) this._activeCohort = id; },

  /** מעתיק את כללי מחזור המקור אל מחזור היעד (דורס אותם) */
  copyCohortRules(fromId, toId) {
    const denied = this.requireEdit(); if (denied) return denied;
    const from = this.data.cohortProfiles[fromId], to = this.data.cohortProfiles[toId];
    if (!from || !to || fromId === toId) return { ok: false, error: 'מחזור מקור או יעד לא תקין' };
    to.rules = Util.clone(from.rules);
    return this._afterCohortChange();
  },

  /** מוסיף מחזור חדש כעותק של כללי מחזור קיים (ברירת מחדל: הנערך כעת). מחזיר { ok, id } */
  addCohort(name, fromId) {
    const denied = this.requireEdit(); if (denied) return denied;
    const label = String(name || '').trim();
    if (!label) return { ok: false, error: 'נדרש שם למחזור' };
    if (Object.values(this.data.cohortProfiles).some(c => c.name === label)) return { ok: false, error: 'כבר קיים מחזור בשם זה' };
    const from = this.data.cohortProfiles[fromId] || this._editProfile();
    const id = Util.uid('mahzor');
    this.data.cohortProfiles[id] = { id, name: label, rules: Util.clone(from.rules) };
    const res = this._afterCohortChange();
    return res.ok ? { ok: true, id } : res;
  },

  /** חוזר מנכ"ל: פיצוי נקודות למקצוע בציון 5–44. מתמזג עם ברירות המחדל, כך שכללים ישנים שנשמרו ממשיכים לעבוד */
  pointsCompensation(rules = this.rules()) {
    const d = defaultBagrutRules().pointsCompensation, p = rules.pointsCompensation || {};
    return { ...d, ...p, table: { ...d.table, ...(p.table || {}) } };
  },

  /**
   * משקל ציון המגן (ההגשה) באחוזים + מקור הקביעה ({ weight, isDefault, source: 'cohort' | 'reference' | 'default' }).
   * קדימות: דריסה ברכיב ליבה פעיל ← דריסה בקטלוג המחזור ← מילון הייחוס ← ברירת המחדל של המחזור (30).
   */
  magenWeightInfo(code, rules) {
    const r = rules || this.rules();
    const valid = v => v !== undefined && v !== null && v !== '' && isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= 100;
    if (code != null && code !== '') {
      const norm = Util.normQuestionnaireCode(code);
      const comp = (r.coreSubjects || []).filter(s => s && s.enabled !== false)
        .flatMap(s => s.variableUnits ? Object.values(s.levels || {}).flat() : (s.components || []))
        .find(c => c && c.enabled !== false && valid(c.magenWeight) && (c.codes || []).some(x => Util.normQuestionnaireCode(x) === norm));
      if (comp) return { weight: Number(comp.magenWeight), isDefault: false, source: 'cohort' };
      const q = (r.questionnaires || {})[norm];
      if (q && valid(q.magenWeight)) return { weight: Number(q.magenWeight), isDefault: false, source: 'cohort' };
      const customRef = this.data && this.data.referenceCatalog && this.data.referenceCatalog.items && this.data.referenceCatalog.items[norm];
      if (customRef && valid(customRef.m)) return { weight: Number(customRef.m), isDefault: false, source: 'reference' };
      if (!q) {
        const ref = this.lookupReferenceQuestionnaire(norm);
        if (ref && valid(ref.magenWeight)) return { weight: Number(ref.magenWeight), isDefault: false, source: 'reference' };
      }
    }
    return { weight: valid(r.magenWeight) ? Number(r.magenWeight) : 30, isDefault: true, source: 'default' };
  },

  /**
   * משקל ציון המגן (ההגשה) באחוזים בחישוב ציון שאלון מהגשה ובחינה; הבחינה מקבלת את השאר.
   */
  magenWeight(code, rules) {
    return this.magenWeightInfo(code, rules).weight;
  },

  /** ערך ריק מסיר את הדריסה (undefined); אחרת מספר 0..100 */
  _normMagen(v) {
    if (v === undefined || v === null || String(v).trim() === '') return undefined;
    const n = Number(v);
    if (!isFinite(n) || n < 0 || n > 100) throw new Error('משקל המגן חייב להיות בין 0 ל-100');
    return n;
  },

  /** דריסת מגן משותפת לרכיבי הליבה, המגמות ולרשומות הקטלוג של אותם סמלים, במחזור הנערך בלבד */
  _syncMagenWeight(r, codes, value) {
    const affected = new Set((codes || []).map(Util.normQuestionnaireCode));
    const items = [
      ...r.coreSubjects.flatMap(s => s.variableUnits ? Object.values(s.levels || {}).flat() : (s.components || [])),
      ...(r.majors || []).flatMap(m => Array.isArray(m.components) ? m.components : [])
    ];
    const apply = obj => { if (value === undefined) delete obj.magenWeight; else obj.magenWeight = value; };
    let size;
    do {
      size = affected.size;
      items.forEach(item => {
        if (!(item.codes || []).some(code => affected.has(Util.normQuestionnaireCode(code)))) return;
        apply(item);
        item.codes.forEach(code => affected.add(Util.normQuestionnaireCode(code)));
      });
    } while (affected.size !== size);
    affected.forEach(code => { if (r.questionnaires && r.questionnaires[code]) apply(r.questionnaires[code]); });
  },

  /** בודק מבנה ותקינות. מחזיר מחרוזת שגיאה או '' */
  validateRules(r) {
    if (!r || typeof r !== 'object') return 'אובייקט כללים לא תקין';
    if (!Array.isArray(r.coreSubjects) || !Array.isArray(r.majors) || !Array.isArray(r.internals)) return 'חסרים coreSubjects / majors / internals';
    const num = (v, lo, hi) => typeof v === 'number' && isFinite(v) && v >= lo && v <= hi;
    if (!num(r.passGrade, 0, 100)) return 'ציון עובר חייב להיות בין 0 ל-100';
    if (!num(r.compensationMin, 0, 100) || !num(r.compensationMax, 0, 100) || r.compensationMin > r.compensationMax) return 'טווח הקיזוז לא תקין';
    if (!num(r.maxCompensations, 0, 20)) return 'מכסת קיזוזים לא תקינה';
    if (r.borderlineMin !== undefined && !num(Number(r.borderlineMin), 0, 100)) return 'תחילת גבולי חייבת להיות בין 0 ל-100';
    if (r.minUnits !== undefined && !num(Number(r.minUnits), 1, 50)) return 'מינימום יח"ל לזכאות חייב להיות בין 1 ל-50';
    if (r.magenWeight !== undefined && !num(Number(r.magenWeight), 0, 100)) return 'משקל ציון המגן חייב להיות בין 0 ל-100';
    const optMagen = v => v === undefined || v === null || v === '' || num(Number(v), 0, 100);
    const badList = list => (list || []).some(c => !c || !Array.isArray(c.codes) || !num(Number(c.weight), 0, 100));
    const badMagen = list => (list || []).some(c => c && !optMagen(c.magenWeight));
    for (const s of r.coreSubjects) {
      if (!s || !s.id || !s.name) return 'מקצוע ליבה ללא שם או מזהה';
      if (s.variableUnits) {
        if (!s.levels || typeof s.levels !== 'object') return `למקצוע ${s.name} חסרות רמות יח"ל`;
        if (Object.values(s.levels).some(badList)) return `משקל או סמל שאלון לא תקין במקצוע ${s.name}`;
        if (Object.values(s.levels).some(badMagen)) return `משקל מגן לא תקין במקצוע ${s.name} (0–100 או ריק)`;
      } else if (!Array.isArray(s.components) || badList(s.components)) return `משקל או סמל שאלון לא תקין במקצוע ${s.name}`;
      else if (badMagen(s.components)) return `משקל מגן לא תקין במקצוע ${s.name} (0–100 או ריק)`;
    }
    const badQ = Object.entries(r.questionnaires || {}).find(([, q]) => q && !optMagen(q.magenWeight));
    if (badQ) return `משקל מגן לא תקין בשאלון ${badQ[0]} (0–100 או ריק)`;
    if (r.internals.some(i => !i || !i.id || !i.name || !Array.isArray(i.codes))) return 'יחידה פנימית לא תקינה';
    for (const m of r.majors) {
      if (!m || !m.id || !m.name || !Array.isArray(m.codes)) return 'מגמה לא תקינה (נדרשים שם וסמלי שאלון)';
      if (m.units !== undefined && !num(Number(m.units), 1, 10)) return `מספר יח"ל לא תקין במגמה ${m.name} (1–10)`;
      if (m.components !== undefined) {
        if (!Array.isArray(m.components) || badList(m.components)) return `משקל או סמל שאלון לא תקין במגמה ${m.name}`;
        if (badMagen(m.components)) return `משקל מגן לא תקין במגמה ${m.name} (0–100 או ריק)`;
        if (m.components.some(c => c && c.extraUnits !== undefined && !num(Number(c.extraUnits), 0, 10))) return `יחידות הרחבה לא תקינות במגמה ${m.name} (0–10)`;
      }
    }
    return '';
  },

  /** אזהרות לא חוסמות: סכום משקלים שאינו 100 במקצוע פעיל, ושכבות יעד לא מאומתות / סותרות ברכיבי ליבה */
  rulesWarnings(r = this.rules()) {
    const out = [];
    const sum = list => (list || []).filter(c => c.enabled !== false).reduce((a, c) => a + (Number(c.weight) || 0), 0);
    const validRank = g => { const n = Util.ord(Util.normGrade(g)); return n >= 10 ? n : 0; };
    const cat = r.questionnaires || {};
    const unverified = code => {
      const q = cat[code];
      return !q || q.unverifiedGrade === true || (!KNOWN_VERIFIED_CODES.has(code) && q.verifiedGrade !== true);
    };
    const seen = new Set();
    const push = msg => { if (!seen.has(msg)) { seen.add(msg); out.push(msg); } };
    (r.coreSubjects || []).filter(s => s.enabled !== false).forEach(s => {
      const lists = s.variableUnits ? Object.entries(s.levels || {}).map(([l, v]) => [`${s.name} (${l} יח"ל)`, v]) : [[s.name, s.components]];
      lists.forEach(([name, list]) => {
        if (list && list.length && Math.round(sum(list)) !== 100) out.push(`${name}: סכום המשקלים ${Math.round(sum(list))}% (צפוי 100%)`);
        (list || []).filter(c => c.enabled !== false).forEach(c => {
          if (validRank(c.expectedGrade)) return;
          const codes = (c.codes || []).map(String);
          codes.filter(unverified).forEach(code => push(`${s.name}: לשאלון ${code} לא הוגדרה שכבת יעד מאומתת (נקבעה ברירת מחדל י"ב)`));
          const ranks = new Set(codes.map(code => validRank((cat[code] || {}).expectedGrade)).filter(Boolean));
          if (ranks.size > 1) push(`${s.name}: סמלי שאלון חלופיים באותו רכיב (${codes.join('/')}) מוגדרים לשכבות יעד שונות`);
        });
      });
    });
    return out;
  },

  _syncQuestionnaires() {
    Object.values(this.data.cohortProfiles).forEach(p => this._syncQuestionnairesOf(p.rules));
  },

  /**
   * מילוי expectedGrade ברכיבי ליבה של פרופילים שמורים שנוצרו לפני שהשדה נוסף: התאמה לרכיב ברירת המחדל באותו
   * (מקצוע, רמה) לפי מפתח סמלים זהה, ובהיעדרו לפי סמל משותף. שכבה קיימת בקטלוג נשמרת בעדיפות;
   * רכיב שכבר יש לו שכבה מפורשת לא משתנה.
   */
  _backfillExpectedGrades(r) {
    if (!r || !Array.isArray(r.coreSubjects)) return;
    const defaults = defaultBagrutRules().coreSubjects;
    const catalog = r.questionnaires || {};
    const keyOf = c => (c.codes || []).map(String).sort().join(',');
    r.coreSubjects.forEach(s => {
      /* מתמטיקה 5 יח"ל אינה מחליפה מגמה בשער 2 – גם בפרופילים שמורים */
      if (s.id === 'math') s.majorEligible = false;
      const ds = defaults.find(d => d.id === s.id);
      if (!ds) return;
      const pairs = s.variableUnits
        ? Object.entries(s.levels || {}).map(([lv, list]) => [list, (ds.levels || {})[lv]])
        : [[s.components, ds.components]];
      pairs.forEach(([list, defList]) => (list || []).forEach(c => {
        if (!defList || !c || !Array.isArray(c.codes) || Util.ord(Util.normGrade(c.expectedGrade)) >= 10) return;
        const codes = c.codes.map(String);
        const grades = new Set(codes.map(code => Util.normGrade((catalog[code] || {}).expectedGrade)).filter(g => Util.ord(g) >= 10));
        if (grades.size === 1) { c.expectedGrade = [...grades][0]; return; }
        const match = defList.find(d => keyOf(d) === keyOf(c)) || defList.find(d => (d.codes || []).some(x => codes.includes(String(x))));
        if (match && match.expectedGrade) c.expectedGrade = match.expectedGrade;
      }));
    });
  },

  /**
   * מילוי internal (true/false מפורש) ברכיבי ליבה של פרופילים שמורים מ-Firestore לפני המעבר לשדה מפורש.
   * סדר עדיפויות דטרמיניסטי (ללא שום יוריסטיקת משקל):
   * (1) דגל internal בוליאני קיים;
   * (2) התאמה לפי סמל שאלון לרכיב ב-defaultBagrutRules();
   * (3) התאמה מול מילון הייחוס (Config.lookupReferenceQuestionnaire) אם קיים שדה פנימי/חיצוני;
   * (4) תבנית שם מפורשת לפנימי (/בית[\s\-־]?ספרי|פנימי|הערכה\s*חלופית|תלקיט/);
   * (5) ברירת מחדל: false (חיצוני).
   */
  _backfillInternalFlags(r) {
    if (!r || !Array.isArray(r.coreSubjects)) return;
    const defaults = defaultBagrutRules().coreSubjects;
    const defaultCodeInternal = new Map();
    defaults.forEach(ds => {
      const defLists = ds.variableUnits ? Object.values(ds.levels || {}) : [ds.components || []];
      defLists.flat().forEach(dc => {
        if (typeof dc.internal !== 'boolean') return;
        (dc.codes || []).forEach(code => {
          const norm = Util.normQuestionnaireCode(code);
          if (norm && !defaultCodeInternal.has(norm)) defaultCodeInternal.set(norm, dc.internal);
        });
      });
    });
    const catalog = r.questionnaires || {};
    const re = /בית[\s\-־]?ספרי|פנימי|הערכה\s*חלופית|תלקיט/;
    const normCodes = c => (c && Array.isArray(c.codes) ? c.codes : []).map(Util.normQuestionnaireCode).filter(Boolean);
    const keyOf = c => normCodes(c).sort().join(',');
    r.coreSubjects.forEach(s => {
      const ds = defaults.find(d => d.id === s.id);
      const pairs = s.variableUnits
        ? Object.entries(s.levels || {}).map(([lv, list]) => [list, ds && ds.levels ? ds.levels[lv] : null])
        : [[s.components, ds ? ds.components : null]];
      pairs.forEach(([list, defList]) => {
        const all = list || [];
        all.forEach(c => {
          if (!c || !Array.isArray(c.codes) || typeof c.internal === 'boolean') return;
          const codes = normCodes(c);
          if (defList) {
            const match = defList.find(d => keyOf(d) === keyOf(c))
              || defList.find(d => normCodes(d).some(x => codes.includes(x)));
            if (match && typeof match.internal === 'boolean') { c.internal = match.internal; return; }
          }
          const byAnyCode = codes.find(code => defaultCodeInternal.has(code));
          if (byAnyCode !== undefined) { c.internal = defaultCodeInternal.get(byAnyCode); return; }
          for (const code of codes) {
            const ref = this.lookupReferenceQuestionnaire(code);
            if (ref && typeof ref.internal === 'boolean') { c.internal = ref.internal; return; }
          }
          if (re.test(c.label || '')) { c.internal = true; return; }
          if ((c.codes || []).some(raw => {
            const q = catalog[Util.normQuestionnaireCode(raw)] || catalog[String(raw)];
            return !!q && re.test(q.name || '');
          })) { c.internal = true; return; }
          c.internal = false;
        });
      });
    });
  },

  /**
   * מיגרציה חד-פעמית לא-דורסנית של מגמות בפרופילים שמורים למבנה units + components מפורש.
   * משמרת enabled, expectedGrade, keywords, majorNames וכל סמל מותאם שהרכזת הוסיפה ידנית.
   */
  _migrateMajorComponents(r) {
    if (!r || !Array.isArray(r.majors)) return;
    const defMajors = defaultBagrutRules().majors;
    const normCodes = codes => [...new Set((codes || []).map(Util.normQuestionnaireCode).filter(Boolean))];
    r.majors.forEach(m => {
      if (!m || typeof m !== 'object') return;
      const def = defMajors.find(d => d.id === m.id);
      if (!(Number(m.units) >= 1 && Number(m.units) <= 10)) {
        m.units = (def && Number(def.units)) || 5;
      }
      const savedCodes = normCodes(m.codes);
      if (!Array.isArray(m.components) || !m.components.length) {
        const grade = Util.normGrade(m.expectedGrade) || 'יב';
        if (def && Array.isArray(def.components) && def.components.length) {
          const comps = Util.clone(def.components).map(c => ({ ...c, expectedGrade: grade }));
          const defSet = new Set(comps.flatMap(c => normCodes(c.codes)));
          const extras = savedCodes.filter(c => !defSet.has(c));
          if (extras.length) {
            if (m.codeMode === 'all') {
              extras.forEach(code => comps.push({
                id: `custom_${code}`,
                name: ((r.questionnaires || {})[code] && r.questionnaires[code].name) || m.name,
                codes: [code],
                weight: Number(m.weights && m.weights[code]) || 0,
                internal: false,
                enabled: true,
                expectedGrade: grade
              }));
            } else {
              comps[0].codes = normCodes([...comps[0].codes, ...extras]);
            }
          }
          m.components = comps;
        } else if (m.codeMode === 'all' && savedCodes.length > 1) {
          const eq = Math.round(100 / savedCodes.length);
          m.components = savedCodes.map((code, idx) => ({
            id: `part_${idx + 1}`,
            name: ((r.questionnaires || {})[code] && r.questionnaires[code].name) || m.name,
            codes: [code],
            weight: Number(m.weights && m.weights[code]) || eq,
            internal: false,
            enabled: true,
            expectedGrade: grade
          }));
        } else {
          m.components = [{
            id: 'main',
            name: m.name,
            codes: savedCodes,
            weight: 100,
            internal: false,
            enabled: true,
            expectedGrade: grade
          }];
        }
        delete m.codeMode;
      }
      this._syncMajorCodes(m);
    });
  },

  _syncMajorCodes(m) {
    if (!m || !Array.isArray(m.components)) return;
    if (!m.components.length) { m.codes = []; return; }
    const normCodes = codes => [...new Set((codes || []).map(Util.normQuestionnaireCode).filter(Boolean))];
    m.components.forEach((c, idx) => {
      if (!c) return;
      c.codes = normCodes(c.codes);
      if (typeof c.internal !== 'boolean') c.internal = Boolean(c.internal);
      if (!c.id) c.id = `part_${idx + 1}`;
    });
    const compCodes = normCodes(m.components.flatMap(c => (c && c.codes) || []));
    const compSet = new Set(compCodes);
    const prevOrder = normCodes(m.codes).filter(c => compSet.has(c));
    m.codes = normCodes([...prevOrder, ...compCodes]);
  },

  _syncQuestionnairesOf(r) {
    const normalizeCodes = codes => [...new Set((codes || []).map(Util.normQuestionnaireCode).filter(Boolean))];
    const items = [
      ...r.coreSubjects.flatMap(s => s.variableUnits ? Object.values(s.levels || {}).flat() : (s.components || [])),
      ...r.majors, ...r.internals
    ];
    items.forEach(item => {
      item.codes = normalizeCodes(item.codes);
      if (item.weights) item.weights = Object.fromEntries(Object.entries(item.weights).map(([code, weight]) => [Util.normQuestionnaireCode(code), weight]));
    });
    if (r.majorComponentsMigrated !== true) {
      this._migrateMajorComponents(r);
      r.majorComponentsMigrated = true;
    }
    r.majors.forEach(m => {
      if (!(Number(m.units) >= 1 && Number(m.units) <= 10)) m.units = 5;
      if (Array.isArray(m.components) && m.components.length) this._syncMajorCodes(m);
    });
    const catalog = r.questionnaires || {};
    r.questionnaires = Object.fromEntries(Object.entries(catalog).map(([code, entry]) => {
      const normalized = Util.normQuestionnaireCode(code);
      return [normalized, catalog[normalized] || entry];
    }));
    if (r.exceptionDetection && Array.isArray(r.exceptionDetection.immigrantCodes)) {
      r.exceptionDetection.immigrantCodes = normalizeCodes(r.exceptionDetection.immigrantCodes);
    }
    if (r.minUnits === undefined) r.minUnits = defaultBagrutRules().minUnits;
    this._backfillExpectedGrades(r);
    /* קטלוג חדש אינו מחליף רכיבים, משקלים או מטא-דאטה שכבר נשמרו במחזור; סמל חסר נוסף יחד עם משקל המגן הרשמי שלו */
    const defaultQuestionnaires = defaultBagrutRules().questionnaires;
    Object.entries(defaultQuestionnaires).forEach(([code, entry]) => {
      if (r.questionnaires[code]) return;
      r.questionnaires[code] = Util.clone(entry);
    });
    if (r.magenWeightsMigrated !== true) {
      Object.entries(r.questionnaires).forEach(([code, q]) => {
        if (!q || q.magenWeight !== undefined) return;
        const defEntry = defaultQuestionnaires[code];
        if (defEntry && defEntry.magenWeight !== undefined) { q.magenWeight = defEntry.magenWeight; return; }
        const ref = this.lookupReferenceQuestionnaire(code);
        if (ref && ref.magenWeight != null) q.magenWeight = ref.magenWeight;
      });
      r.magenWeightsMigrated = true;
    }
    if (r.internalFlagsMigrated !== true) {
      this._backfillInternalFlags(r);
      r.internalFlagsMigrated = true;
    }
    const add = (code, name, expectedGrade) => {
      if (!code || code === 'פנימי') return;
      if (!r.questionnaires[code]) r.questionnaires[code] = { name: name || '', expectedGrade: expectedGrade || 'יב' };
    };
    r.coreSubjects.forEach(s => {
      const lists = s.variableUnits ? Object.values(s.levels || {}) : [s.components || []];
      lists.flat().forEach(c => (c.codes || []).forEach(raw => {
        const code = String(raw);
        if (!code || code === 'פנימי') return;
        const auto = c.label || s.name;
        const explicit = c.expectedGrade ? Util.normGrade(c.expectedGrade) : '';
        const q = r.questionnaires[code];
        if (!q) {
          r.questionnaires[code] = { name: auto || '', expectedGrade: explicit || 'יב' };
          if (!explicit && !KNOWN_VERIFIED_CODES.has(code)) r.questionnaires[code].unverifiedGrade = true;
        } else if (q.expectedGrade === 'יב' && !KNOWN_VERIFIED_CODES.has(code) && q.verifiedGrade !== true && (!explicit || q.name === auto)) {
          /* רשומת קטלוג ישנה שקיבלה י"ב כברירת מחדל ולא אושרה מעולם */
          q.unverifiedGrade = true;
        }
      }));
    });
    r.majors.forEach(m => {
      m.expectedGrade = Util.normGrade(m.expectedGrade) || 'יב';
      m.codes.forEach(code => add(code, m.name, m.expectedGrade));
    });
    r.internals.forEach(i => i.codes.forEach(code => add(code, i.name, i.expectedGrade)));
  },

  /** מחיל שינוי על כללי המחזור הנערך, שומר מיידית ומשדר 'sd:rules-changed' לחישוב מחדש */
  updateRules(mutator) {
    const denied = this.requireEdit(); if (denied) return denied;
    const profile = this._editProfile();
    const backup = Util.clone(profile.rules);
    try {
      mutator(profile.rules);
      const err = this.validateRules(profile.rules);
      if (err) throw new Error(err);
    } catch (e) {
      profile.rules = backup;
      return { ok: false, error: e.message };
    }
    this._syncQuestionnaires();
    const res = this.save();
    this.emit('rules-changed');
    return res.ok ? { ok: true, warnings: this.rulesWarnings(profile.rules) } : res;
  },

  setRules(obj) {
    const err = this.validateRules(obj);
    if (err) return { ok: false, error: err };
    return this.updateRules(r => { Object.keys(r).forEach(k => delete r[k]); Object.assign(r, Util.clone(obj)); });
  },
  resetRules() { return this.updateRules(r => { Object.keys(r).forEach(k => delete r[k]); Object.assign(r, defaultBagrutRules()); }); },

  setRuleParam(key, value) {
    const v = Number(value);
    if (!isFinite(v)) return { ok: false, error: 'ערך מספרי נדרש' };
    return this.updateRules(r => { r[key] = v; });
  },

  /** חוק קיזוז: { enabled, min, max, maxCount, excludedSubjects } */
  setCompensation(p) {
    return this.updateRules(r => {
      if ('enabled' in p) r.allowCompensationRule = !!p.enabled;
      if ('min' in p) r.compensationMin = Number(p.min);
      if ('max' in p) r.compensationMax = Number(p.max);
      if ('maxCount' in p) r.maxCompensations = Number(p.maxCount);
      if ('excludedSubjects' in p) r.compensationExcludedSubjects = p.excludedSubjects.map(s => String(s).trim()).filter(Boolean);
      if ('pointsEnabled' in p) r.pointsCompensation = { ...this.pointsCompensation(r), enabled: !!p.pointsEnabled };
    });
  },

  setGateEnabled(gate, enabled) {
    return this.updateRules(r => { if (r.gates[gate]) r.gates[gate].enabled = !!enabled; });
  },

  _clauseList(r, kind) {
    return { core: r.coreSubjects, major: r.majors, internal: r.internals }[kind];
  },

  toggleClause(kind, id) {
    return this.updateRules(r => {
      const c = this._clauseList(r, kind).find(x => x.id === id);
      if (!c) throw new Error('סעיף לא נמצא');
      c.enabled = c.enabled === false;
    });
  },

  addClause(kind, clause) {
    return this.updateRules(r => {
      const list = this._clauseList(r, kind);
      const c = { enabled: true, keywords: [], ...clause, id: clause.id || Util.uid(kind) };
      if (!c.name) throw new Error('נדרש שם לסעיף');
      if (list.some(x => x.id === c.id)) throw new Error('מזהה סעיף כבר קיים');
      if (kind === 'internal') c.codes = c.codes || [];
      else if (kind === 'core') { c.units = c.units || 2; c.variableUnits = !!c.variableUnits; c.components = c.components || []; if (c.variableUnits) c.levels = c.levels || { 3: [], 4: [], 5: [] }; }
      else {
        c.units = Number(c.units) || 5;
        c.codes = c.codes || [];
        if (!Array.isArray(c.components) || !c.components.length) {
          c.components = [{ id: 'main', name: c.name, codes: c.codes.slice(), weight: 100, internal: false, enabled: true, expectedGrade: c.expectedGrade || 'יב' }];
        }
        this._syncMajorCodes(c);
      }
      list.push(c);
      const items = kind === 'core' ? [...c.components, ...Object.values(c.levels || {}).flat()] : kind === 'major' ? c.components : [c];
      if (kind === 'core' || kind === 'major') items.forEach(item => { if (item && typeof item.internal !== 'boolean') item.internal = Boolean(item.internal); });
      items.filter(item => item.expectedGrade).forEach(item => this._syncExpectedGrade(r, item.codes, item.expectedGrade));
    });
  },

  removeClause(kind, id) {
    return this.updateRules(r => {
      const list = this._clauseList(r, kind);
      const i = list.findIndex(x => x.id === id);
      if (i < 0) throw new Error('סעיף לא נמצא');
      list.splice(i, 1);
    });
  },

  _components(r, kind, id, level) {
    const s = this._clauseList(r, kind).find(x => x.id === id);
    if (!s) throw new Error('סעיף לא נמצא');
    if (s.variableUnits) { s.levels[level] = s.levels[level] || []; return s.levels[level]; }
    s.components = s.components || [];
    return s.components;
  },

  /** מוסיף שאלון (או מעדכן לפי אינדקס) – { codes: ['22283'], weight: 30, label } */
  upsertComponent(kind, id, level, index, comp) {
    return this.updateRules(r => {
      const list = this._components(r, kind, id, level);
      const codes = (comp.codes || []).map(c => String(c).trim()).filter(Boolean);
      if (!codes.length) throw new Error('נדרש סמל שאלון');
      const prev = list[index] || {};
      const item = { enabled: true, ...prev, ...comp, codes, weight: Number(comp.weight ?? prev.weight ?? 0) };
      if ('name' in comp) {
        const cleanName = String(comp.name ?? '').trim();
        if (cleanName) item.name = cleanName; else delete item.name;
      }
      if ('internal' in comp && comp.internal !== undefined) item.internal = Boolean(comp.internal);
      else if (typeof item.internal !== 'boolean') item.internal = false;
      if ('optional' in comp || item.optional === true) {
        if (item.optional === true) {
          item.optional = true;
          const rawExtra = 'extraUnits' in comp ? comp.extraUnits : item.extraUnits;
          item.extraUnits = (rawExtra !== undefined && rawExtra !== null && String(rawExtra).trim() !== '')
            ? Number(rawExtra)
            : 5;
          if (!isFinite(item.weight)) item.weight = 0;
        } else {
          delete item.optional;
          delete item.extraUnits;
        }
      }
      const hasMagen = 'magenWeight' in comp;
      if (hasMagen) {
        const mw = this._normMagen(comp.magenWeight);
        if (mw === undefined) delete item.magenWeight; else item.magenWeight = mw;
      }
      /* שכבת יעד מפורשת לרכיב נשמרת מנורמלת (י / יא / יב); ערך לא תקין או ריק מסיר אותה */
      const grade = Util.normGrade(item.expectedGrade);
      if (grade) item.expectedGrade = grade; else delete item.expectedGrade;
      if (index == null || index < 0 || index >= list.length) list.push(item); else list[index] = item;
      if (kind === 'major') {
        const major = this._clauseList(r, 'major').find(x => x.id === id);
        if (major) this._syncMajorCodes(major);
      }
      if (grade) this._syncExpectedGrade(r, codes, grade);
      if (hasMagen) this._syncMagenWeight(r, codes, item.magenWeight);
    });
  },

  removeComponent(kind, id, level, index) {
    return this.updateRules(r => {
      this._components(r, kind, id, level).splice(index, 1);
      if (kind === 'major') {
        const major = this._clauseList(r, 'major').find(x => x.id === id);
        if (major) this._syncMajorCodes(major);
      }
    });
  },

  /** מעדכן סמלי שאלון של מגמה או יחידה פנימית (רשימה מופרדת בפסיקים) */
  setClauseCodes(kind, id, codes) {
    const list = (Array.isArray(codes) ? codes : String(codes).split(',')).map(c => Util.normQuestionnaireCode(c)).filter(Boolean);
    return this.updateRules(r => {
      const c = this._clauseList(r, kind).find(x => x.id === id);
      if (!c) throw new Error('סעיף לא נמצא');
      c.codes = list;
      if (kind === 'major' && Array.isArray(c.components) && c.components.length) {
        if (c.components.length === 1) {
          c.components[0].codes = list.slice();
        } else {
          const wanted = new Set(list);
          c.components.forEach(comp => { comp.codes = (comp.codes || []).filter(code => wanted.has(Util.normQuestionnaireCode(code))); });
          const existing = new Set(c.components.flatMap(comp => comp.codes || []));
          const added = list.filter(code => !existing.has(code));
          if (added.length) c.components[0].codes = [...c.components[0].codes, ...added];
        }
        this._syncMajorCodes(c);
      }
      if (c.expectedGrade) this._syncExpectedGrade(r, list, c.expectedGrade);
    });
  },

  /** עדכון שדה פשוט בסעיף (שם, שכבה צפויה, יח"ל, שמות חלופיים, ignorable וכו') */
  patchClause(kind, id, patch) {
    return this.updateRules(r => {
      const c = this._clauseList(r, kind).find(x => x.id === id);
      if (!c) throw new Error('סעיף לא נמצא');
      if ('name' in patch && !String(patch.name).trim()) throw new Error('נדרש שם לסעיף');
      Object.assign(c, patch);
      if ('units' in patch) c.units = Number(patch.units);
      if ('majorNames' in patch) {
        const list = (Array.isArray(patch.majorNames) ? patch.majorNames : String(patch.majorNames || '').split(','))
          .map(x => String(x).trim()).filter(Boolean);
        if (list.length) c.majorNames = list; else delete c.majorNames;
      }
      if ('expectedGrade' in patch) {
        const grade = Util.normGrade(patch.expectedGrade);
        if (!grade) throw new Error('שכבה לא תקינה');
        c.expectedGrade = grade;
        this._syncExpectedGrade(r, c.codes || [], grade);
      }
    });
  },

  /** קודים חלופיים ורכיבים החולקים סמל נשארים באותה שכבת יעד, במחזור הנערך בלבד. */
  _syncExpectedGrade(r, codes, expectedGrade) {
    const grade = Util.normGrade(expectedGrade);
    const affected = new Set((codes || []).map(Util.normQuestionnaireCode));
    const items = [
      ...r.coreSubjects.flatMap(s => s.variableUnits ? Object.values(s.levels || {}).flat() : (s.components || [])),
      ...r.majors.flatMap(m => (Array.isArray(m.components) && m.components.length) ? m.components : [m]),
      ...r.internals
    ];
    let size;
    do {
      size = affected.size;
      items.forEach(item => {
        if (!(item.codes || []).some(code => affected.has(Util.normQuestionnaireCode(code)))) return;
        item.expectedGrade = grade;
        item.codes.forEach(code => affected.add(Util.normQuestionnaireCode(code)));
      });
    } while (affected.size !== size);
    affected.forEach(code => {
      if (!code || code === 'פנימי') return;
      r.questionnaires[code] = { name: '', ...(r.questionnaires[code] || {}), expectedGrade: grade, verifiedGrade: true, unverifiedGrade: false };
    });
  },

  /** רק עדכון מפורש של שכבת היעד מאמת אותה; עריכת שם בלבד אינה משנה את סטטוס האימות */
  setQuestionnaire(code, patch) {
    code = Util.normQuestionnaireCode(code);
    const verifies = !!(patch && 'expectedGrade' in patch && Util.normGrade(patch.expectedGrade));
    return this.updateRules(r => {
      if (patch && 'expectedGrade' in patch && !verifies) throw new Error('שכבה לא תקינה');
      const hasMagen = !!patch && 'magenWeight' in patch;
      const magen = hasMagen ? this._normMagen(patch.magenWeight) : undefined;
      r.questionnaires[code] = { name: '', expectedGrade: 'יב', ...(r.questionnaires[code] || {}), ...patch, ...(verifies ? { verifiedGrade: true, unverifiedGrade: false } : {}) };
      if (verifies) this._syncExpectedGrade(r, [code], patch.expectedGrade);
      if (hasMagen) this._syncMagenWeight(r, [code], magen);
    });
  },
  removeQuestionnaire(code) {
    code = Util.normQuestionnaireCode(code);
    return this.updateRules(r => { delete r.questionnaires[code]; });
  },

  /**
   * משחזר מחזורים משחזור / סנכרון ענן. גיבוי ישן (כללים בודדים בלבד) הופך לעותק בכל המחזורים;
   * ללא אף אחד מהשדות – ההגדרות הקיימות נשמרות כפי שהן.
   */
  applyCohortState(profiles, map, legacyRules) {
    if (!profiles && !legacyRules) return;
    const n = this.normalizeCohorts(profiles, map, legacyRules);
    this.data.cohortProfiles = n.profiles;
    this.data.gradeCohortMap = n.map;
    if (!n.profiles[this._activeCohort]) this._activeCohort = n.map['12'];
  },

  /* ---------- גיבוי ושחזור ---------- */
  exportObject() {
    return {
      app: 'schoolDashboard', version: 2, exportedAt: new Date().toISOString(),
      classNicknames: this.data.classNicknames, specialEdClasses: this.data.specialEdClasses, mappingProfiles: this.mappingProfiles,
      accommodationClusters: this.data.accommodationClusters,
      cohortProfiles: this.data.cohortProfiles, gradeCohortMap: this.data.gradeCohortMap,
      /* שדה תאימות לגרסאות קודמות: כללי מחזור י"ב */
      bagrutRules: this.rulesForGrade('12'), traineeExceptions: this.data.traineeExceptions,
      rosterOverrides: this.data.rosterOverrides, rosterMismatchDismissed: this.data.rosterMismatchDismissed,
      dismissedGroupAnomalies: this.data.dismissedGroupAnomalies,
      readinessDoneSubjects: this.data.readinessDoneSubjects,
      readinessAutoHidePct: this.normalizeReadinessAutoHidePct(this.data.readinessAutoHidePct),
      referenceCatalog: this.data.referenceCatalog || null,
      ghostClasses: this.data.ghostClasses, classReviews: this.data.classReviews,
      masterRoster: this.getRosterEntry()
    };
  },

  exportJSON() {
    const blob = new Blob([JSON.stringify(this.exportObject(), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `config-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  },

  async importJSON(text, opts = {}) {
    const denied = this.requireEdit(); if (denied) throw new Error(denied.error);
    let obj;
    try { obj = JSON.parse(text); } catch (e) { throw new Error('קובץ JSON לא תקין'); }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('מבנה הגיבוי לא תקין');
    if (obj.bagrutRules) {
      const err = this.validateRules(obj.bagrutRules);
      if (err) throw new Error(`כללי הזכאות בגיבוי לא תקינים: ${err}`);
    }
    if (obj.cohortProfiles) {
      const list = Array.isArray(obj.cohortProfiles) ? obj.cohortProfiles : Object.values(obj.cohortProfiles || {});
      const bad = list.find(p => p && p.rules && this.validateRules(p.rules));
      if (bad) throw new Error(`כללי המחזור "${bad.name || bad.id}" בגיבוי לא תקינים: ${this.validateRules(bad.rules)}`);
    }
    if (obj.masterRoster && !(Array.isArray(obj.masterRoster.data))) throw new Error('מצבת החניכים בגיבוי לא תקינה');
    const d = this.data;
    if (obj.classNicknames && typeof obj.classNicknames === 'object') d.classNicknames = obj.classNicknames;
    if (obj.specialEdClasses && typeof obj.specialEdClasses === 'object') d.specialEdClasses = obj.specialEdClasses;
    this.retireClassNicknames(d);
    if (obj.accommodationClusters !== undefined) d.accommodationClusters = this.normalizeAccommodationClusters(obj.accommodationClusters);
    if (obj.mappingProfiles && typeof obj.mappingProfiles === 'object') {
      const saved = this._write(this.MAPPING_KEY, obj.mappingProfiles);
      if (!saved.ok) throw new Error(saved.error);
      this.mappingProfiles = obj.mappingProfiles;
    }
    if (obj.traineeExceptions && typeof obj.traineeExceptions === 'object') {
      /* מפתחות החריגים מנורמלים (ריפוד ל-9 ספרות), גם אם הקובץ נערך ידנית */
      const exceptions = {};
      Object.entries(obj.traineeExceptions).forEach(([tz, ex]) => {
        const id = Util.normId(tz);
        if (id && ex && typeof ex === 'object') exceptions[id] = { ...(exceptions[id] || {}), ...ex };
      });
      d.traineeExceptions = exceptions;
    }
    this.applyCohortState(obj.cohortProfiles, obj.gradeCohortMap, obj.bagrutRules);
    if (obj.rosterOverrides && typeof obj.rosterOverrides === 'object') {
      /* מפתחות מנורמלים; שכבה / כיתה / מסלול לא תקינים מנוקים, ודריסה ריקה נזרקת */
      const overrides = {};
      Object.entries(obj.rosterOverrides).forEach(([tz, o]) => {
        const id = Util.normId(tz);
        if (!id || !o || typeof o !== 'object') return;
        const p = o.homeroom ? Util.parseClass(o.grade || '', o.homeroom) : { gradeKey: '', classKey: '' };
        const homeroom = Util.GRADE_KEYS.includes(p.gradeKey) ? p.classKey : '';
        const grade = homeroom ? p.gradeKey : (Util.GRADE_KEYS.includes(o.grade) ? o.grade : '');
        const track = this.TRACKS.includes(o.track) ? o.track : '';
        const entry = { tz: id, grade, homeroom, track, hidden: !!o.hidden, note: String(o.note || '').slice(0, 200), updatedAt: Number(o.updatedAt) || Date.now() };
        if (o.name) entry.name = String(o.name).trim();
        if (o.manual) entry.manual = true;
        if (entry.grade || entry.homeroom || entry.track || entry.hidden || entry.note) overrides[id] = entry;
      });
      d.rosterOverrides = overrides;
    }
    if (obj.ghostClasses && typeof obj.ghostClasses === 'object') d.ghostClasses = this._normalizeGhostClasses(obj.ghostClasses);
    if (obj.classReviews && typeof obj.classReviews === 'object') {
      d.classReviews = Object.fromEntries(Object.entries(obj.classReviews).filter(([k, v]) => k && typeof v === 'boolean'));
    }
    if (obj.rosterMismatchDismissed && typeof obj.rosterMismatchDismissed === 'object') {
      d.rosterMismatchDismissed = Object.fromEntries(Object.entries(obj.rosterMismatchDismissed).map(([tz, s]) => [Util.normId(tz), String(s)]).filter(([tz]) => tz));
    }
    if (obj.dismissedGroupAnomalies !== undefined)
      d.dismissedGroupAnomalies = this.normalizeDismissedGroupAnomalies(obj.dismissedGroupAnomalies);
    if (obj.readinessDoneSubjects !== undefined)
      d.readinessDoneSubjects = this.normalizeReadinessDoneSubjects(obj.readinessDoneSubjects);
    if (obj.readinessAutoHidePct !== undefined)
      d.readinessAutoHidePct = this.normalizeReadinessAutoHidePct(obj.readinessAutoHidePct);
    if (obj.referenceCatalog !== undefined)
      d.referenceCatalog = this.normalizeReferenceCatalog(obj.referenceCatalog);
    this._invalidateRoster();
    this._syncQuestionnaires();
    const res = this.save();
    if (!res.ok) throw new Error(res.error);
    if (obj.masterRoster) {
      const norm = this.normalizeRosterRows(obj.masterRoster.data);
      if (norm.rows.length) {
        const extra = Array.isArray(obj.masterRoster.ignoredIds) ? obj.masterRoster.ignoredIds.map(Util.normId).filter(Boolean) : [];
        const ignoredIds = this._mergeIgnored([...norm.ignoredIds, ...extra], norm.rows);
        const entry = { data: norm.rows, ignoredIds, fileName: obj.masterRoster.fileName || '', uploadedAt: obj.masterRoster.uploadedAt || Date.now() };
        const w = this._write(this.KEYS.masterRoster, entry);
        if (!w.ok) throw new Error(w.error);
        this._cache.masterRoster = entry;
        this._invalidateRoster();
        this.setRosterCleared(false);
      }
    }
    /* ניקוי מיידי של חניכי ז-ט מהמצבת וקובצי המשנה, בלי לחכות לרענון */
    this.scrubRoster();
    await this.scrubDatasets(true);
    if (opts.silent) return;
    this.emit('roster-changed');
    this.emit('rules-changed');
    this.emit('exceptions-changed');
  }
};

Config.load();
Config.ready = Config.initStorage();
