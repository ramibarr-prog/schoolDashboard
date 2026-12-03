(function () {
  'use strict';
  const KEY = 'sd.tracking.v1';
  const idKey = value => String(value ?? '').replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  const colors = ['green', 'orange', 'red'];
  const empty = () => ({ status: null, statusUpdatedAt: null, statusUpdatedBy: '', notes: [] });
  const object = value => value && typeof value === 'object' && !Array.isArray(value);
  const time = value => {
    if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw new Error('תאריך מעקב לא תקין');
    return new Date(value).toISOString();
  };
  const order = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  const stable = value => Array.isArray(value) ? value.map(stable) :
    object(value) ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
  const winner = (a, b) => order(JSON.stringify(stable(a)), JSON.stringify(stable(b))) >= 0 ? a : b;
  const mergeRecord = (a, b) => {
    const statusA = { status: a.status, statusUpdatedAt: a.statusUpdatedAt, statusUpdatedBy: a.statusUpdatedBy };
    const statusB = { status: b.status, statusUpdatedAt: b.statusUpdatedAt, statusUpdatedBy: b.statusUpdatedBy };
    const status = (a.statusUpdatedAt || '') === (b.statusUpdatedAt || '') ? winner(statusA, statusB) :
      (a.statusUpdatedAt || '') > (b.statusUpdatedAt || '') ? statusA : statusB;
    const notes = new Map();
    [...a.notes, ...b.notes].forEach(note => {
      const previous = notes.get(note.id);
      if (!previous) notes.set(note.id, { ...note });
      else {
        const deletedAt = [previous.deletedAt, note.deletedAt].filter(Boolean).sort().pop();
        notes.set(note.id, deletedAt ? { id: note.id, deletedAt } : winner(previous, note));
      }
    });
    return { status: status.status, statusUpdatedAt: status.statusUpdatedAt, statusUpdatedBy: status.statusUpdatedBy,
      notes: [...notes.values()].sort((x, y) => order(x.createdAt || '', y.createdAt || '') || order(x.id, y.id)) };
  };
  function normalize(value) {
    if (typeof SyncMerge !== 'undefined') return SyncMerge.normalizeTracking(value);
    if (!object(value)) throw new Error('מבנה נתוני המעקב אינו תקין');
    const records = new Map();
    Object.entries(value).forEach(([key, record]) => {
      const id = idKey(key);
      if (!id || !object(record) || ![null, ...colors].includes(record.status) ||
          !Array.isArray(record.notes) || typeof record.statusUpdatedBy !== 'string')
        throw new Error('רשומת מעקב אינה תקינה');
      const statusUpdatedAt = record.statusUpdatedAt === null ? null : time(record.statusUpdatedAt);
      if (!statusUpdatedAt && (record.status !== null || record.statusUpdatedBy)) throw new Error('חסרים פרטי עדכון הרמזור');
      const notes = record.notes.map(note => {
        if (!object(note) || typeof note.id !== 'string' || !note.id) throw new Error('הערת מעקב אינה תקינה');
        if (note.deletedAt) return { id: note.id, deletedAt: time(note.deletedAt) };
        if (typeof note.text !== 'string' ||
            !note.text.trim() || note.text.length > 2000 || typeof note.author !== 'string' || !note.author)
          throw new Error('הערת מעקב אינה תקינה');
        return { id: note.id, text: note.text, author: note.author, createdAt: time(note.createdAt) };
      });
      const next = { status: record.status, statusUpdatedAt, statusUpdatedBy: record.statusUpdatedBy, notes };
      records.set(id, mergeRecord(records.get(id) || empty(), next));
    });
    return Object.fromEntries([...records].sort(([a], [b]) => order(a, b)));
  }
  function mergeTracking(local, remote) {
    if (typeof SyncMerge !== 'undefined') return SyncMerge.mergeTracking(local, remote);
    const a = normalize(local), b = normalize(remote);
    return Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].sort().map(id =>
      [id, mergeRecord(a[id] || empty(), b[id] || empty())]));
  }
  const now = () => typeof CloudSync !== 'undefined' && typeof CloudSync.serverNow === 'function' ? CloudSync.serverNow() : Date.now();
  window.Tracking = {
    KEY, idKey, normalize, mergeTracking, data: {}, error: '',
    load() {
      const raw = localStorage.getItem(KEY);
      this.data = raw ? normalize(JSON.parse(raw)) : {};
      this.error = '';
    },
    get(tz) { return this.data[idKey(tz)] || empty(); },
    notes(tz) {
      return this.get(tz).notes
        .filter(note => !note.deletedAt)
        .map((note, index) => ({ note, index }))
        .sort((a, b) => (Date.parse(a.note.createdAt) - Date.parse(b.note.createdAt)) || (a.index - b.index))
        .map(item => item.note);
    },
    accept(data) {
      if (this.error) throw new Error(this.error);
      const saved = localStorage.getItem(KEY);
      const next = mergeTracking(data, saved ? normalize(JSON.parse(saved)) : {});
      if (JSON.stringify(next) === JSON.stringify(this.data)) return;
      const result = Config._write(KEY, next);
      if (!result.ok) throw new Error(result.error);
      this.data = next;
      window.dispatchEvent(new CustomEvent('sd:tracking'));
    },
    author() {
      const identity = CloudSync.identity();
      if (!identity) throw new Error('יש להתחבר עם Google כדי לעדכן מעקב');
      return identity.email;
    },
    update(tz, change) {
      const denied = Config.requireEdit();
      if (denied) throw new Error(denied.error);
      if (this.error) throw new Error(this.error);
      const id = idKey(tz);
      if (!id) throw new Error('חסר מזהה חניך למעקב');
      const saved = localStorage.getItem(KEY);
      this.data = mergeTracking(this.data, saved ? normalize(JSON.parse(saved)) : {});
      const next = change(Util.clone(this.get(id)), this.author());
      this.accept({ ...this.data, [id]: next });
      CloudSync.markDirty({ tracking: true });
    },
    setStatus(tz, status) {
      if (status !== null && !colors.includes(status)) throw new Error('צבע רמזור לא תקין');
      this.update(tz, (record, author) => ({ ...record, status,
        statusUpdatedAt: new Date(Math.max(now(), (Date.parse(record.statusUpdatedAt) || 0) + 1)).toISOString(), statusUpdatedBy: author }));
    },
    addNote(tz, text) {
      if (typeof text !== 'string' || !text.trim() || text.trim().length > 2000) throw new Error('יש להזין עדכון באורך 1–2000 תווים');
      this.update(tz, (record, author) => {
        const lastMs = record.notes.reduce((max, n) => Math.max(max, Date.parse(n.createdAt) || 0), 0);
        const createdAt = new Date(Math.max(now(), lastMs + 1)).toISOString();
        return { ...record, notes: [...record.notes,
          { id: crypto.randomUUID(), text: text.trim(), author, createdAt }] };
      });
    },
    deleteNote(tz, id) {
      this.update(tz, record => {
        if (!record.notes.some(note => note.id === id && !note.deletedAt)) throw new Error('ההערה אינה זמינה למחיקה');
        return { ...record, notes: record.notes.map(note => note.id === id
          ? { id, deletedAt: new Date(Math.max(now(), (Date.parse(note.createdAt) || 0) + 1)).toISOString() } : note) };
      });
    }
  };
  try { Tracking.load(); }
  catch (error) {
    Tracking.error = 'טעינת המעקב המקומי נכשלה. אין לערוך עד לשחזור הנתונים.';
    console.error('tracking load', error);
  }
  window.addEventListener('storage', event => {
    if (event.key !== KEY || event.newValue === null) return;
    try {
      Tracking.accept(mergeTracking(Tracking.data, normalize(JSON.parse(event.newValue))));
    } catch (error) {
      Tracking.error = 'עדכון המעקב מלשונית אחרת נכשל. יש לרענן ולבדוק את הנתונים לפני עריכה.';
      console.error('tracking storage', error);
      window.dispatchEvent(new CustomEvent('sd:tracking'));
    }
  });
})();
