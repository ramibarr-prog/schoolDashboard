/* Pure merge functions for the two cloud documents. */
const SyncMerge = (() => {
  'use strict';
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const safe = key => !['__proto__', 'prototype', 'constructor'].includes(key);
  const idKey = value => String(value ?? '').replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  const canonical = value => {
    if (Array.isArray(value)) return value.map(canonical);
    if (object(value)) return Object.fromEntries(Object.keys(value).filter(safe).sort()
      .filter(key => value[key] !== undefined).map(key => [key, canonical(value[key])]));
    return value;
  };
  const canon = value => JSON.stringify(canonical(value));
  const winner = (a, b) => compare(canon(a), canon(b)) >= 0 ? a : b;
  const stamp = value => {
    if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw new Error('תאריך מעקב לא תקין');
    return new Date(value).toISOString();
  };
  const empty = () => ({ status: null, statusUpdatedAt: null, statusUpdatedBy: '', notes: [], tags: [], tagsUpdatedAt: null, ignoredCodes: [], ignoredCodesUpdatedAt: null });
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
    return out.sort(compare);
  };
  const note = value => {
    if (!object(value) || typeof value.id !== 'string' || !value.id) throw new Error('הערת מעקב אינה תקינה');
    if (value.deletedAt) return { id: value.id, deletedAt: stamp(value.deletedAt) };
    if (typeof value.text !== 'string' || !value.text.trim() || value.text.length > 2000 ||
        typeof value.author !== 'string' || !value.author) throw new Error('הערת מעקב אינה תקינה');
    return { id: value.id, text: value.text, author: value.author, createdAt: stamp(value.createdAt) };
  };
  const mergeRecord = (a, b) => {
    const statusA = { status: a.status, statusUpdatedAt: a.statusUpdatedAt, statusUpdatedBy: a.statusUpdatedBy };
    const statusB = { status: b.status, statusUpdatedAt: b.statusUpdatedAt, statusUpdatedBy: b.statusUpdatedBy };
    const status = (statusA.statusUpdatedAt || '') === (statusB.statusUpdatedAt || '') ? winner(statusA, statusB) :
      (statusA.statusUpdatedAt || '') > (statusB.statusUpdatedAt || '') ? statusA : statusB;
    const notes = new Map();
    for (const item of [...a.notes, ...b.notes]) {
      const previous = notes.get(item.id);
      if (!previous) notes.set(item.id, item);
      else if (previous.deletedAt || item.deletedAt) {
        notes.set(item.id, { id: item.id, deletedAt: [previous.deletedAt, item.deletedAt].filter(Boolean).sort().pop() });
      } else notes.set(item.id, winner(previous, item));
    }
    const tagsA = { tags: Array.isArray(a.tags) ? a.tags : [], tagsUpdatedAt: a.tagsUpdatedAt || null };
    const tagsB = { tags: Array.isArray(b.tags) ? b.tags : [], tagsUpdatedAt: b.tagsUpdatedAt || null };
    const tagsWin = (tagsA.tagsUpdatedAt || '') === (tagsB.tagsUpdatedAt || '') ? winner(tagsA, tagsB) :
      (tagsA.tagsUpdatedAt || '') > (tagsB.tagsUpdatedAt || '') ? tagsA : tagsB;
    const ignA = { ignoredCodes: Array.isArray(a.ignoredCodes) ? a.ignoredCodes : [], ignoredCodesUpdatedAt: a.ignoredCodesUpdatedAt || null };
    const ignB = { ignoredCodes: Array.isArray(b.ignoredCodes) ? b.ignoredCodes : [], ignoredCodesUpdatedAt: b.ignoredCodesUpdatedAt || null };
    const ignWin = (ignA.ignoredCodesUpdatedAt || '') === (ignB.ignoredCodesUpdatedAt || '') ? winner(ignA, ignB) :
      (ignA.ignoredCodesUpdatedAt || '') > (ignB.ignoredCodesUpdatedAt || '') ? ignA : ignB;
    const out = { ...status, notes: [...notes.values()].sort((x, y) => compare(x.createdAt || '', y.createdAt || '') || compare(x.id, y.id)) };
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
  function normalizeTracking(value) {
    if (!object(value)) throw new Error('מבנה נתוני המעקב אינו תקין');
    const records = new Map();
    for (const [key, record] of Object.entries(value)) {
      const id = idKey(key);
      if (!id || !object(record) || ![null, 'green', 'orange', 'red'].includes(record.status) ||
          !Array.isArray(record.notes) || typeof record.statusUpdatedBy !== 'string') throw new Error('רשומת מעקב אינה תקינה');
      const statusUpdatedAt = record.statusUpdatedAt === null ? null : stamp(record.statusUpdatedAt);
      if (!statusUpdatedAt && (record.status !== null || record.statusUpdatedBy)) throw new Error('חסרים פרטי עדכון הרמזור');
      const tags = normTags(record.tags);
      const tagsUpdatedAt = record.tagsUpdatedAt === undefined || record.tagsUpdatedAt === null ? null : stamp(record.tagsUpdatedAt);
      const ignoredCodes = normIgnoredCodes(record.ignoredCodes);
      const ignoredCodesUpdatedAt = record.ignoredCodesUpdatedAt === undefined || record.ignoredCodesUpdatedAt === null ? null : stamp(record.ignoredCodesUpdatedAt);
      const next = { status: record.status, statusUpdatedAt, statusUpdatedBy: record.statusUpdatedBy, notes: record.notes.map(note),
        tags, tagsUpdatedAt, ignoredCodes, ignoredCodesUpdatedAt };
      records.set(id, mergeRecord(records.get(id) || empty(), next));
    }
    return Object.fromEntries([...records].sort(([a], [b]) => compare(a, b)));
  }
  function mergeTracking(a, b) {
    a = normalizeTracking(a); b = normalizeTracking(b);
    return Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].sort()
      .map(id => [id, mergeRecord(a[id] || empty(), b[id] || empty())]));
  }
  function normalizeWork(value) {
    if (!object(value)) throw new Error('מבנה נתוני העבודה אינו תקין');
    const out = {};
    for (const [email, user] of Object.entries(value).sort(([a], [b]) => compare(a, b))) {
      if (!safe(email) || !email || !object(user)) throw new Error('משתמש בנתוני העבודה אינו תקין');
      const fields = {};
      for (const field of ['pins', 'deferred']) {
        const source = user[field] === undefined ? {} : user[field];
        if (!object(source)) throw new Error('רשימת עבודה אינה תקינה');
        const entries = {};
        for (const [rawId, entry] of Object.entries(source)) {
          const id = idKey(rawId);
          if (!id || !object(entry) || typeof entry.on !== 'boolean' || !Number.isFinite(entry.at) || entry.at < 0)
            throw new Error('פריט עבודה אינו תקין');
          const next = { on: entry.on, at: entry.at }, prev = entries[id];
          entries[id] = !prev || next.at > prev.at ? next : next.at < prev.at ? prev : winner(prev, next);
        }
        fields[field] = Object.fromEntries(Object.entries(entries).sort(([a], [b]) => compare(a, b)));
      }
      out[email] = fields;
    }
    return out;
  }
  function normalizeTrackingDoc(doc) {
    if (object(doc) && !Object.keys(doc).length)
      return { app: 'schoolDashboardTracking', v: 1, tracking: {}, work: {} };
    if (!object(doc) || doc.app !== 'schoolDashboardTracking' || doc.v !== 1)
      throw new Error('קובץ המעקב אינו תקין');
    return { app: 'schoolDashboardTracking', v: 1, tracking: normalizeTracking(doc.tracking), work: normalizeWork(doc.work) };
  }
  function mergeTrackingDoc(left, right) {
    const a = normalizeTrackingDoc(left), b = normalizeTrackingDoc(right), work = {};
    for (const email of [...new Set([...Object.keys(a.work), ...Object.keys(b.work)])].sort()) {
      const result = {};
      for (const field of ['pins', 'deferred']) {
        const x = a.work[email]?.[field] || {}, y = b.work[email]?.[field] || {};
        result[field] = Object.fromEntries([...new Set([...Object.keys(x), ...Object.keys(y)])].sort().map(id => {
          const p = x[id], q = y[id];
          return [id, !p ? q : !q ? p : p.at > q.at ? p : q.at > p.at ? q : winner(p, q)];
        }));
      }
      work[email] = result;
    }
    return { app: 'schoolDashboardTracking', v: 1, tracking: mergeTracking(a.tracking, b.tracking), work };
  }
  const maps = ['rosterOverrides', 'studentMeta', 'rosterMismatchDismissed', 'classNicknames',
    'specialEdClasses', 'classReviews', 'ghostClasses', 'accommodationClusters', 'cohortProfiles', 'gradeCohortMap',
    'dismissedGroupAnomalies', 'readinessDoneSubjects'];
  const files = ['rosterData', 'groupsData', 'sadinData', 'bagrutData', 'reconciliationDiff', 'lastMashovImportAt', 'readinessAutoHidePct', 'referenceCatalog'];
  const units = (a, b) => [
    ...maps.flatMap(field => [...new Set([...Object.keys(a[field] || {}), ...Object.keys(b[field] || {})])]
      .filter(safe).sort().map(key => ({ field, key }))),
    ...files.map(field => ({ field }))
  ];
  const get = (state, unit) => unit.field === 'reconciliationDiff' ? (state.reconciliationDiff ?? null) :
    unit.field === 'lastMashovImportAt' ? (state.lastMashovImportAt || 0) :
    unit.field === 'readinessAutoHidePct' ? (typeof state.readinessAutoHidePct === 'number' && Number.isFinite(state.readinessAutoHidePct) ? state.readinessAutoHidePct : 30) :
    unit.field === 'referenceCatalog' ? (state.referenceCatalog ?? null) :
    unit.key === undefined ? state[unit.field] : (state[unit.field] || {})[unit.key];
  const changedUnits = (base, state) => units(base, state).filter(unit => canon(get(base, unit)) !== canon(get(state, unit)));
  function mergeMain(base, local, remote, choice) {
    const merged = canonical(remote), X = [];
    for (const unit of units(base, local)) {
      const before = get(base, unit), ours = get(local, unit), theirs = get(remote, unit);
      if (canon(ours) === canon(before)) continue;
      const conflict = canon(theirs) !== canon(before) && canon(ours) !== canon(theirs);
      if (conflict) X.push(unit);
      if (conflict && choice !== 'local') continue;
      if (unit.key === undefined) {
        if (ours === undefined) delete merged[unit.field]; else merged[unit.field] = canonical(ours);
      } else {
        if (!object(merged[unit.field])) merged[unit.field] = {};
        if (ours === undefined) delete merged[unit.field][unit.key];
        else merged[unit.field][unit.key] = canonical(ours);
      }
    }
    return { merged, X };
  }
  return { canon, changedUnits, mergeMain, normalizeTracking, mergeTracking, mergeRecord, normalizeWork, normalizeTrackingDoc, mergeTrackingDoc };
})();
