(function () {
  'use strict';
  const text = value => String(value ?? '').replace(/\s+/g, ' ').trim();
  const idKey = value => String(value ?? '').replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  const tagsOf = value => {
    const source = Util.stripQuotes(value);
    return [
      /חינוך מיוחד|חנמ/.test(source) && 'חנ"מ',
      /מלל/.test(source) && 'מל"ל',
      /עולה חדש|תושב חוזר/.test(source) && 'עולים',
      /מבר/.test(source) && 'מב"ר'
    ].filter(Boolean);
  };
  const splitSubjects = value => {
    const original = text(value), protectedText = original.replace(/עברית\s*:\s*הבעה\s*,\s*הבנה ולשון/g, 'עברית: הבעה\u0000 הבנה ולשון');
    return protectedText.split(',').map(part => text(part.replace(/\u0000/g, ','))).filter(Boolean);
  };
  const resolveDefaultAccommodationCluster = subject => {
    const name = Util.norm(subject);
    if (/אנטומיה|פסיכולוגיה|פיזיולוגיה של המאמץ|תורת כושר גופני/.test(name)) return 'רבי מלל';
    if (/חינוך|מפגש בוקר|פרטני|חנג מעשי|גוף ונפש/.test(name)) return '';
    if (/עברית|לשון|הבנה|הבעה/.test(name)) return 'עברית';
    if (/אנגלית|שפה זרה|שפות זרות|ערבית|צרפתית|ספרדית|רוסית|גרמנית|איטלקית|פורטוגזית|סינית|יפנית|אמהרית/.test(name)) return 'אנגלית';
    if (/מתמטיקה/.test(name)) return 'מתמטיקה';
    if (/(?:^|[^א-ת])(?:פיזיקה|כימיה|מדעי המחשב|יסודות תורת המחשב|אלקטרוניקה ומחשבים|מערכות אלקטרוניות|ניתוח מערכות)(?=$|[^א-ת])/.test(name)) return 'דלי מלל';
    // TODO: לאמת עתידית מול רכזת הבחינות האם רובוטיקה מדווחת במשה"ח תחת מערכות אלקטרוניות = דלי מלל או כרב-מלל.
    if (/רובוטיקה/.test(name)) return 'רבי מלל';
    if (/תנך|מקרא|ספרות|היסטוריה|אזרחות|ביולוגיה|פילוסופיה|גיאוגרפיה|גאוגרפיה|מגדר|כלכלה חברתית|מדעי החברה|סוציולוגיה|מחשבת ישראל|תושבע|אומנות|אמנות|מוזיקה|מוסיקה|הרמוניה|תאוריה|תיאוריה|פיתוח שמיעה|הפקה|סדנה|הרכב|בקרת מכונות|מכטרוניקה/.test(name)) return 'רבי מלל';
    return '';
  };
  const categories = ['תוספת זמן (25%)', 'חדר שקט / כיתה מצומצמת', 'הקראת / השמעת שאלון',
    'הקלדה ב-iTest', 'בחינה בע"פ (חנ"מ)', 'בחינה בע"פ (במחשב)', 'שאלון מותאם',
    'הגדלת שאלון', 'דף נוסחאות מורחב', 'התעלמות משגיאות כתיב', 'מילונית לאנגלית',
    'מתוקשב', 'בוחן אנושי / ליווי'];
  const categoryMap = new Map([
    ['תוספת זמן של 25%', categories[0]], ['כיתה מצומצמת - באישור בית ספרי', categories[1]],
    ['הקראת / השמעת שאלון', categories[2]], ['הקלדה ב itest', categories[3]],
    ['שאלון מותאם', categories[6]], ['הגדלת שאלון הבחינה', categories[7]],
    ['דף נוסחאות מורחב', categories[8]], ['התעלמות משגיאות כתיב', categories[9]],
    ['E - שימוש במילונית לאנגלית', categories[10]], ['מתוקשב', categories[11]],
    ['בוחן אנושי לשאלון בשפה דבורה', categories[12]], ['מלווה לכבדי שמיעה וחרשים', categories[12]],
    ['הקראת שאלון ע"י גורם אנושי (עד 20% מחנ"מ)', categories[12]]
  ]);
  const normalize = row => {
    const source = text(row.source), tags = tagsOf(source), accommodation = text(row.accommodation);
    const subjects = splitSubjects(row.subjects);
    const oral = Util.norm(accommodation) === Util.norm('בחינה בעל פה');
    const type = oral ? categories[tags.includes('חנ"מ') ? 4 : 5] : accommodation;
    return {
      id: idKey(row.id), name: text(row.name), accommodation, type, category: oral ? type : (categoryMap.get(accommodation) || accommodation || 'התאמה ללא שם'), source, tags, subjects,
      appliesToAllSubjects: subjects.some(subject => Util.norm(subject) === 'כל המקצועות')
    };
  };

  window.Accommodations = {
    state: { configured: false, rows: [], updatedAt: null, lastSyncedAt: null, error: '', stale: false, loading: false },
    _generation: 0,
    _pending: null,
    _restored: false,
    _source: '',
    normalize, idKey, splitSubjects, categories, resolveDefaultAccommodationCluster,
    resolveAccommodationCluster(subject) {
      const configured = Config.data.accommodationClusters || {};
      return Object.prototype.hasOwnProperty.call(configured, subject) ?
        configured[subject] : resolveDefaultAccommodationCluster(subject);
    },
    subjectLabel(subject) {
      return /^(?:\d{6,}|\d+(?:\.\d+)?e[+-]?\d+)$/i.test(subject) ? 'שאלונים ייעודיים' : subject;
    },
    matched(store) {
      const roster = new Map([...store.trainees.values()].filter(trainee => trainee.inRoster === true && idKey(trainee.tz))
        .map(trainee => [idKey(trainee.tz), trainee]));
      const matched = [], unmatched = [];
      this.state.rows.forEach(row => {
        const trainee = roster.get(row.id);
        if (trainee) matched.push({ ...row, trainee });
        else unmatched.push(row);
      });
      return { matched, unmatched };
    },
    forTrainee(tz) { return this.state.rows.filter(row => row.id && row.id === idKey(tz)); },
    notify() { window.dispatchEvent(new CustomEvent('sd:accommodations')); },
    restore(cloud = CloudSync) {
      if (this._restored || this.state.configured ||
          typeof cloud.accommodationsSheetSettings !== 'function' || !cloud.identity()) return;
      const settings = cloud.accommodationsSheetSettings();
      if (!settings.id) return;
      this._restored = true;
      this._source = JSON.stringify([settings.id, settings.sheetName]);
      try {
        const saved = localStorage.getItem(Config.KEYS.accommodationsCache);
        if (!saved) return;
        const cache = JSON.parse(saved);
        if (!cache || !Array.isArray(cache.rows) || !Number.isFinite(cache.lastSyncedAt) ||
            cache.lastSyncedAt <= 0 || typeof cache.sheetId !== 'string' || typeof cache.sheetName !== 'string')
          throw new Error('מבנה מטמון ההתאמות אינו תקין');
        if (cache.sheetId !== settings.id || cache.sheetName !== settings.sheetName) return;
        this.state = { configured: true, rows: cache.rows.map(normalize).filter(row => row.id),
          updatedAt: null, lastSyncedAt: cache.lastSyncedAt, error: '', stale: true, loading: this.state.loading };
        return true;
      } catch (error) {
        console.error('Accommodations cache restore', error);
        this.state.error = `שחזור מטמון ההתאמות נכשל: ${error.message}`;
      }
    },
    settingsChanged(cloud = CloudSync) {
      const settings = cloud.accommodationsSheetSettings();
      const source = JSON.stringify([settings.id, settings.sheetName]);
      if (this._source && this._source !== source) this.clear();
      this._restored = false;
      this.restore(cloud);
      this.notify();
    },
    clear() {
      this._generation++;
      this._pending = null;
      this._restored = false;
      this._source = '';
      this.state = { configured: false, rows: [], updatedAt: null, lastSyncedAt: null, error: '', stale: false, loading: false };
      this.notify();
    },
    refresh(cloud = CloudSync) {
      if (this._pending) return this._pending;
      const identity = cloud.identity(), revision = cloud._settingsRevision, generation = this._generation;
      if (!identity || !cloud.url()) {
        this.state.error = 'יש להתחבר עם Google כדי לטעון התאמות.';
        this.notify();
        return Promise.resolve();
      }
      this.restore(cloud);
      const same = () => generation === this._generation && identity === cloud.identity() && revision === cloud._settingsRevision;
      this.state.loading = true;
      this.notify();
      const operation = (async () => {
        try {
          const result = await cloud.fetchAccommodations();
          if (!same()) return;
          if (!result.configured || !Array.isArray(result.rows)) throw new Error('נתוני ההתאמות אינם תקינים');
          const settings = cloud.accommodationsSheetSettings();
          const sheetId = result.sheetId || settings.id, sheetName = result.sheetName || settings.sheetName;
          const lastSyncedAt = result.lastSyncedAt || Date.now();
          this.state = { configured: result.configured, rows: result.rows.map(normalize).filter(row => row.id),
            updatedAt: result.updatedAt, lastSyncedAt, error: '', stale: false, loading: false };
          this._source = JSON.stringify([sheetId, sheetName]);
          this._restored = true;
          try {
            localStorage.setItem(Config.KEYS.accommodationsCache, JSON.stringify({
              sheetId, sheetName, rows: result.rows, lastSyncedAt
            }));
          } catch (error) {
            console.error('Accommodations cache save', error);
            this.state.error = `שמירת מטמון ההתאמות נכשלה; הנתונים זמינים עד הרענון בלבד: ${error.message}`;
          }
        } catch (e) {
          if (!same()) return;
          console.warn('Accommodations refresh', e);
          this.state = { ...this.state, error: e.message || 'טעינת ההתאמות נכשלה',
            stale: this.state.configured, loading: false };
        } finally {
          if (same()) this.notify();
        }
      })();
      this._pending = operation;
      operation.finally(() => { if (this._pending === operation) this._pending = null; });
      return operation;
    }
  };
})();
