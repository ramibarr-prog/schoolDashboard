(function () {
  'use strict';
  const KEY = 'sd.tracking.v1';
  const idKey = value => String(value ?? '').replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  const colors = ['green', 'orange', 'red'];
  const empty = () => ({ status: null, statusUpdatedAt: null, statusUpdatedBy: '', notes: [], tags: [], tagsUpdatedAt: null, ignoredCodes: [], ignoredCodesUpdatedAt: null });
  const object = value => value && typeof value === 'object' && !Array.isArray(value);
  const normCode = value => {
    const code = String(value ?? '').trim();
    return /^\d+$/.test(code) ? code.replace(/^0+(?=\d)/, '') : code;
  };
  const normTags = value => {
    if (value === undefined) return [];
    if (!Array.isArray(value)) throw new Error('תגיות מעקב אינן תקינות');
    const out = [], seen = new Set();
    for (const item of value) {
      if (typeof item !== 'string') throw new Error('תגיות מעקב אינן תקינות');
      const cleaned = item.trim().slice(0, 30);
      if (cleaned && !seen.has(cleaned)) { seen.add(cleaned); out.push(cleaned); }
    }
    return out;
  };
  const normIgnoredCodes = value => {
    if (value === undefined) return [];
    if (!Array.isArray(value)) throw new Error('שאלונים לא רלוונטיים אינם תקינים');
    const out = [], seen = new Set();
    for (const item of value) {
      if (typeof item !== 'string' && typeof item !== 'number') throw new Error('שאלונים לא רלוונטיים אינם תקינים');
      const code = normCode(item);
      if (code && !seen.has(code)) { seen.add(code); out.push(code); }
    }
    return out.sort(order);
  };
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
    const tagsA = { tags: Array.isArray(a.tags) ? a.tags : [], tagsUpdatedAt: a.tagsUpdatedAt || null };
    const tagsB = { tags: Array.isArray(b.tags) ? b.tags : [], tagsUpdatedAt: b.tagsUpdatedAt || null };
    const tagsWin = (tagsA.tagsUpdatedAt || '') === (tagsB.tagsUpdatedAt || '') ? winner(tagsA, tagsB) :
      (tagsA.tagsUpdatedAt || '') > (tagsB.tagsUpdatedAt || '') ? tagsA : tagsB;
    const ignA = { ignoredCodes: Array.isArray(a.ignoredCodes) ? a.ignoredCodes : [], ignoredCodesUpdatedAt: a.ignoredCodesUpdatedAt || null };
    const ignB = { ignoredCodes: Array.isArray(b.ignoredCodes) ? b.ignoredCodes : [], ignoredCodesUpdatedAt: b.ignoredCodesUpdatedAt || null };
    const ignWin = (ignA.ignoredCodesUpdatedAt || '') === (ignB.ignoredCodesUpdatedAt || '') ? winner(ignA, ignB) :
      (ignA.ignoredCodesUpdatedAt || '') > (ignB.ignoredCodesUpdatedAt || '') ? ignA : ignB;
    const out = { status: status.status, statusUpdatedAt: status.statusUpdatedAt, statusUpdatedBy: status.statusUpdatedBy,
      notes: [...notes.values()].sort((x, y) => order(x.createdAt || '', y.createdAt || '') || order(x.id, y.id)) };
    if (tagsWin.tags.length || tagsWin.tagsUpdatedAt) {
      out.tags = tagsWin.tags;
      out.tagsUpdatedAt = tagsWin.tagsUpdatedAt;
    }
    if (ignWin.ignoredCodes.length || ignWin.ignoredCodesUpdatedAt) {
      out.ignoredCodes = ignWin.ignoredCodes;
      out.ignoredCodesUpdatedAt = ignWin.ignoredCodesUpdatedAt;
    }
    return out;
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
      const tags = normTags(record.tags);
      const tagsUpdatedAt = record.tagsUpdatedAt === undefined || record.tagsUpdatedAt === null ? null : time(record.tagsUpdatedAt);
      const ignoredCodes = normIgnoredCodes(record.ignoredCodes);
      const ignoredCodesUpdatedAt = record.ignoredCodesUpdatedAt === undefined || record.ignoredCodesUpdatedAt === null ? null : time(record.ignoredCodesUpdatedAt);
      const next = { status: record.status, statusUpdatedAt, statusUpdatedBy: record.statusUpdatedBy, notes,
        tags, tagsUpdatedAt, ignoredCodes, ignoredCodesUpdatedAt };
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
      this.data = {};
      this.error = '';
    },
    get(tz) { return { ...empty(), ...(this.data[idKey(tz)] || {}) }; },
    tags(tz) {
      const list = this.get(tz).tags;
      return Array.isArray(list) ? list.slice() : [];
    },
    ignoredCodes(tz) {
      const list = this.get(tz).ignoredCodes;
      return Array.isArray(list) ? list.slice() : [];
    },
    isCodeIgnored(tz, code) {
      const c = normCode(code);
      return !!c && this.ignoredCodes(tz).includes(c);
    },
    notes(tz) {
      return this.get(tz).notes
        .filter(note => !note.deletedAt)
        .map((note, index) => ({ note, index }))
        .sort((a, b) => (Date.parse(a.note.createdAt) - Date.parse(b.note.createdAt)) || (a.index - b.index))
        .map(item => item.note);
    },
    accept(data) {
      if (this.error) throw new Error(this.error);
      const next = mergeTracking(this.data, data);
      if (JSON.stringify(next) === JSON.stringify(this.data)) return;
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
    },
    addTag(tz, tag) {
      if (typeof tag !== 'string' || !tag.trim() || tag.trim().length > 30) throw new Error('יש להזין תגית באורך 1–30 תווים');
      const cleaned = tag.trim();
      if (this.tags(tz).includes(cleaned)) return;
      this.update(tz, record => {
        const cur = Array.isArray(record.tags) ? record.tags : [];
        if (cur.includes(cleaned)) return record;
        return {
          ...record,
          tags: [...cur, cleaned],
          tagsUpdatedAt: new Date(Math.max(now(), (Date.parse(record.tagsUpdatedAt) || 0) + 1)).toISOString()
        };
      });
    },
    removeTag(tz, tag) {
      const cleaned = String(tag ?? '').trim();
      if (!cleaned || !this.tags(tz).includes(cleaned)) return;
      this.update(tz, record => {
        const cur = Array.isArray(record.tags) ? record.tags : [];
        if (!cur.includes(cleaned)) return record;
        return {
          ...record,
          tags: cur.filter(t => t !== cleaned),
          tagsUpdatedAt: new Date(Math.max(now(), (Date.parse(record.tagsUpdatedAt) || 0) + 1)).toISOString()
        };
      });
    },
    toggleIgnoredCode(tz, code) {
      const norm = normCode(code);
      if (!norm) throw new Error('סמל שאלון לא תקין');
      this.update(tz, record => {
        const cur = Array.isArray(record.ignoredCodes) ? record.ignoredCodes : [];
        const next = cur.includes(norm) ? cur.filter(c => c !== norm) : [...cur, norm].sort(order);
        return {
          ...record,
          ignoredCodes: next,
          ignoredCodesUpdatedAt: new Date(Math.max(now(), (Date.parse(record.ignoredCodesUpdatedAt) || 0) + 1)).toISOString()
        };
      });
    },
    tagsForGrade(trainees, getAutoTagsFn) {
      const stats = new Map();
      const bump = (tag, isAuto) => {
        const cleaned = String(tag ?? '').trim();
        if (!cleaned) return;
        const entry = stats.get(cleaned) || { tag: cleaned, count: 0, autoCount: 0, manualCount: 0 };
        entry.count++;
        if (isAuto) entry.autoCount++;
        else entry.manualCount++;
        stats.set(cleaned, entry);
      };
      (Array.isArray(trainees) ? trainees : []).forEach(t => {
        if (!t) return;
        const tz = typeof t === 'string' ? t : t.tz;
        const auto = typeof getAutoTagsFn === 'function' ? (getAutoTagsFn(t) || []) : [];
        const seen = new Set();
        auto.forEach(tag => {
          const cleaned = String(tag ?? '').trim();
          if (cleaned && !seen.has(cleaned)) { seen.add(cleaned); bump(cleaned, true); }
        });
        this.tags(tz).forEach(tag => {
          const cleaned = String(tag ?? '').trim();
          if (cleaned && !seen.has(cleaned)) { seen.add(cleaned); bump(cleaned, false); }
        });
      });
      const pinned = ['חנ"מ', '12 שנות לימוד'];
      return [...stats.values()].sort((a, b) => {
        const pa = pinned.indexOf(a.tag), pb = pinned.indexOf(b.tag);
        if (pa >= 0 || pb >= 0) return (pa >= 0 ? pa : 99) - (pb >= 0 ? pb : 99);
        return b.count - a.count || a.tag.localeCompare(b.tag, 'he');
      });
    }
  };
  try { Tracking.load(); }
  catch (error) {
    Tracking.error = 'טעינת המעקב המקומי נכשלה. אין לערוך עד לשחזור הנתונים.';
    console.error('tracking load', error);
  }
})();
