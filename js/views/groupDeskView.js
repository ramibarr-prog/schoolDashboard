/* =====================================================================
   groupDeskView.js – מסך "שולחן קבוצות": שולחן עבודה אינטראקטיבי חופשי
   בסגנון Borderless Soft UI + מצב תכנון חי (Sandbox) הרמטי לקראת מתכונות
   וימים מרוכזים: שכבת רמזור לקריאה בלבד מ-Tracking, מברשת צבע זמנית עם
   מקרא בר-עריכה, קבוצות זמניות, גרירת חניכים ושמירת/טעינת שולחנות מקומית.
   ===================================================================== */
(function () {
  'use strict';
  const E = Util.esc;
  const $ = id => document.getElementById(id);
  const natural = (a, b) => String(a).localeCompare(String(b), 'he', { numeric: true });
  const STORAGE_KEY = 'schoolDashboard.groupDesk.v1';
  const SAVED_BOARDS_KEY = 'schoolDashboard.groupDesk.saved.v1';
  const DEFAULT_W = 286;
  const DEFAULT_H = 340;
  const MIN_W = 228;
  const MIN_H = 190;
  const GAP = 18;
  const PAD = 18;

  const BRUSH_KEYS = ['b1', 'b2', 'b3', 'b4'];
  const DEFAULT_BRUSH_LABELS = {
    b1: 'חיזוק בסיסי',
    b2: 'דחיפה לעובר',
    b3: 'עצמאי',
    b4: 'מיקוד מיוחד'
  };
  const TRAFFIC_LABELS = {
    red: 'אדום',
    orange: 'כתום',
    green: 'ירוק'
  };

  /* מידע זמני על גרירת חניך פעילה (dataTransfer לא קריא ב-dragover בדפדפנים) */
  let activeStudentDrag = null;

  function cloneBrushLabels(labels) {
    const out = {};
    BRUSH_KEYS.forEach(k => {
      const v = labels && typeof labels[k] === 'string' ? labels[k].trim().slice(0, 28) : DEFAULT_BRUSH_LABELS[k];
      out[k] = v;
    });
    return out;
  }

  function moveKeyOf(origGroupId, tz) {
    return `${String(origGroupId)}::${String(tz)}`;
  }

  function safeClassLabel(classKey) {
    if (!classKey) return '';
    if (typeof Config !== 'undefined' && typeof Config.classLabel === 'function') return Config.classLabel(classKey);
    return String(classKey);
  }

  function getTrackingStatus(tz) {
    if (typeof Tracking === 'undefined' || typeof Tracking.get !== 'function') return null;
    const rec = Tracking.get(tz);
    const s = rec && rec.status;
    return s === 'red' || s === 'orange' || s === 'green' ? s : null;
  }

  function ensureSandboxFields(st) {
    if (typeof st.showTraffic !== 'boolean') st.showTraffic = false;
    if (st.activeBrush !== null && st.activeBrush !== 'clear' && !BRUSH_KEYS.includes(st.activeBrush)) st.activeBrush = null;
    if (!st.brushMarks || typeof st.brushMarks !== 'object') st.brushMarks = {};
    if (!st.brushLabels || typeof st.brushLabels !== 'object') st.brushLabels = cloneBrushLabels(null);
    else st.brushLabels = cloneBrushLabels(st.brushLabels);
    if (!st.tempGroups || typeof st.tempGroups !== 'object') st.tempGroups = {};
    if (!st.moves || typeof st.moves !== 'object') st.moves = {};
    if (typeof st.activeBoardId !== 'string') st.activeBoardId = null;
    if (typeof st.missingStudentsCount !== 'number') st.missingStudentsCount = 0;
    if (typeof st.inlineForm !== 'string') st.inlineForm = null; // null | 'tempGroup' | 'saveBoard'
    if (typeof st.editingBrush !== 'string') st.editingBrush = null;
    if (!Array.isArray(st.items)) st.items = [];
    if (typeof st.nextZ !== 'number') st.nextZ = 10;
    return st;
  }

  /* ===================================================================
     Sandbox – שכבה טהורה והרמטית (אפס מוטציה ל-Store / Tracking / Config)
     =================================================================== */
  const Sandbox = {
    BRUSH_KEYS,
    DEFAULT_BRUSH_LABELS,
    SAVED_BOARDS_KEY,

    createState() {
      return ensureSandboxFields({
        subject: 'all',
        teacher: 'all',
        sort: 'class',
        trayOpen: true,
        items: [],
        nextZ: 10,
        hlTz: null,
        hlClass: null,
        loaded: true
      });
    },

    moveKeyOf,

    createTempGroup(st, title, pos) {
      ensureSandboxFields(st);
      const cleaned = String(title || '').trim().slice(0, 60);
      if (!cleaned) return null;
      const id = `temp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      st.tempGroups[id] = { id, title: cleaned };
      const spot = pos || findFreeSpot(st.items);
      const item = { id, x: spot.x, y: spot.y, w: DEFAULT_W, h: DEFAULT_H, z: ++st.nextZ, isTemp: true };
      st.items.push(item);
      return { id, title: cleaned, item };
    },

    removeGroupFromDesk(st, groupId) {
      ensureSandboxFields(st);
      st.items = st.items.filter(it => it.id !== groupId);
      if (st.tempGroups[groupId]) delete st.tempGroups[groupId];
      /* חניכים שהוזזו *לתוך* הקבוצה שנסגרה חוזרים אוטומטית לקבוצת המקור */
      Object.keys(st.moves).forEach(k => {
        if (st.moves[k] && st.moves[k].toGroupId === groupId) {
          delete st.moves[k];
        }
      });
    },

    moveStudent(st, tz, origGroupId, toGroupId, fromLabel, realGroupsById) {
      ensureSandboxFields(st);
      const sTz = String(tz || '');
      const sOrig = String(origGroupId || '');
      const sTo = String(toGroupId || '');
      if (!sTz || !sOrig || !sTo) return false;

      const key = moveKeyOf(sOrig, sTz);
      const existingMove = st.moves[key];
      const currentCardId = existingMove ? existingMove.toGroupId : sOrig;
      if (currentCardId === sTo) return false;

      /* חזרה לקבוצת המקור מוחקת את ההזזה הזמנית */
      if (sTo === sOrig) {
        if (st.moves[key]) {
          delete st.moves[key];
          return true;
        }
        return false;
      }

      /* מניעת כפילות: אם החניך כבר נמצא בקבוצת היעד (כחבר מקורי או מהזזה אחרת), אל תשכפל */
      const alreadyMovedIntoTarget = Object.values(st.moves).some(m => m && m.tz === sTz && m.toGroupId === sTo);
      if (alreadyMovedIntoTarget) return false;
      const targetReal = realGroupsById && realGroupsById.get(sTo);
      if (targetReal) {
        const isOrigMemberNotMovedOut = targetReal.members.some(m => m.t && String(m.t.tz) === sTz)
          && !st.moves[moveKeyOf(sTo, sTz)];
        if (isOrigMemberNotMovedOut) return false;
      }

      const label = String(fromLabel || (existingMove && existingMove.fromLabel) || sOrig).trim().slice(0, 40);
      st.moves[key] = { tz: sTz, fromGroupId: sOrig, toGroupId: sTo, fromLabel: label };
      return true;
    },

    returnStudent(st, tz, origGroupId) {
      ensureSandboxFields(st);
      const key = moveKeyOf(origGroupId, tz);
      if (!st.moves[key]) return false;
      delete st.moves[key];
      return true;
    },

    paintStudent(st, tz, brushKey) {
      ensureSandboxFields(st);
      const sTz = String(tz || '');
      if (!sTz) return false;
      if (brushKey === 'clear' || !brushKey) {
        if (st.brushMarks[sTz]) {
          delete st.brushMarks[sTz];
          return true;
        }
        return false;
      }
      if (!BRUSH_KEYS.includes(brushKey)) return false;
      if (st.brushMarks[sTz] === brushKey) {
        delete st.brushMarks[sTz];
      } else {
        st.brushMarks[sTz] = brushKey;
      }
      return true;
    },

    setBrushLabel(st, brushKey, label) {
      ensureSandboxFields(st);
      if (!BRUSH_KEYS.includes(brushKey)) return false;
      st.brushLabels[brushKey] = String(label ?? '').trim().slice(0, 28);
      return true;
    },

    resetSandbox(st) {
      ensureSandboxFields(st);
      st.moves = {};
      st.tempGroups = {};
      st.brushMarks = {};
      st.activeBrush = null;
      st.activeBoardId = null;
      st.missingStudentsCount = 0;
      st.inlineForm = null;
      st.editingBrush = null;
      st.items = st.items.filter(it => !it.isTemp);
    },

    resolveCardMembers(cardId, st, realGroupsById, traineesByTz) {
      ensureSandboxFields(st);
      const members = [];
      const seen = new Set();
      let missingCount = 0;

      const realGroup = realGroupsById && realGroupsById.get(cardId);
      if (realGroup && Array.isArray(realGroup.members)) {
        realGroup.members.forEach(m => {
          if (!m || !m.t) return;
          const tz = String(m.t.tz);
          const key = moveKeyOf(cardId, tz);
          if (st.moves[key]) return; // הוזז לקבוצה אחרת על השולחן
          if (seen.has(tz)) return;
          seen.add(tz);
          members.push({ t: m.t, origGroupId: cardId, moved: false, fromLabel: '' });
        });
      }

      Object.values(st.moves).forEach(mv => {
        if (!mv || mv.toGroupId !== cardId) return;
        const tz = String(mv.tz);
        if (seen.has(tz)) return;
        const t = traineesByTz && traineesByTz.get(tz);
        if (!t) {
          missingCount++;
          return;
        }
        seen.add(tz);
        members.push({
          t,
          origGroupId: mv.fromGroupId,
          moved: mv.fromGroupId !== cardId,
          fromLabel: mv.fromLabel || mv.fromGroupId
        });
      });

      const classCounts = new Map();
      const trafficCounts = { red: 0, orange: 0, green: 0 };
      const brushCounts = { b1: 0, b2: 0, b3: 0, b4: 0 };

      members.forEach(m => {
        const ck = m.t.classKey || '';
        if (ck) classCounts.set(ck, (classCounts.get(ck) || 0) + 1);
        const status = getTrackingStatus(m.t.tz);
        if (status && trafficCounts[status] !== undefined) trafficCounts[status]++;
        const b = st.brushMarks[String(m.t.tz)];
        if (b && brushCounts[b] !== undefined) brushCounts[b]++;
      });

      const classes = [...classCounts.entries()]
        .map(([classKey, n]) => ({ classKey, n }))
        .sort((a, b) => natural(safeClassLabel(a.classKey), safeClassLabel(b.classKey)));

      return {
        members,
        total: members.length,
        classes,
        missingCount,
        trafficCounts,
        brushCounts
      };
    },

    buildSnapshot(st, name, existingId) {
      ensureSandboxFields(st);
      const cleanedName = String(name || '').trim().slice(0, 60);
      if (!cleanedName) return null;
      const id = existingId || `board_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      return {
        v: 1,
        id,
        name: cleanedName,
        savedAt: new Date().toISOString(),
        sort: st.sort === 'alpha' ? 'alpha' : 'class',
        showTraffic: !!st.showTraffic,
        items: st.items.map(it => ({
          id: String(it.id),
          x: Math.round(Number(it.x) || PAD),
          y: Math.round(Number(it.y) || PAD),
          w: Math.round(Number(it.w) || DEFAULT_W),
          h: Math.round(Number(it.h) || DEFAULT_H),
          z: Math.round(Number(it.z) || 10),
          isTemp: !!it.isTemp
        })),
        tempGroups: Object.fromEntries(
          Object.entries(st.tempGroups).map(([k, v]) => [k, { id: String(v.id || k), title: String(v.title || '').slice(0, 60) }])
        ),
        moves: Object.fromEntries(
          Object.entries(st.moves).map(([k, mv]) => [k, {
            tz: String(mv.tz),
            fromGroupId: String(mv.fromGroupId),
            toGroupId: String(mv.toGroupId),
            fromLabel: String(mv.fromLabel || '').slice(0, 40)
          }])
        ),
        brushMarks: Object.fromEntries(
          Object.entries(st.brushMarks).filter(([, b]) => BRUSH_KEYS.includes(b))
        ),
        brushLabels: cloneBrushLabels(st.brushLabels)
      };
    },

    applySnapshot(st, snapshot, realGroupsById, traineesByTz) {
      ensureSandboxFields(st);
      if (!snapshot || typeof snapshot !== 'object') return { missingStudents: 0, missingGroups: 0 };

      const nextTemp = {};
      if (snapshot.tempGroups && typeof snapshot.tempGroups === 'object') {
        Object.entries(snapshot.tempGroups).forEach(([k, v]) => {
          if (v && typeof v.title === 'string' && v.title.trim()) {
            nextTemp[k] = { id: String(v.id || k), title: v.title.trim().slice(0, 60) };
          }
        });
      }

      let missingGroups = 0;
      const validItemIds = new Set();
      const nextItems = [];
      (Array.isArray(snapshot.items) ? snapshot.items : []).forEach((it, idx) => {
        if (!it || typeof it.id !== 'string') return;
        const isTemp = !!it.isTemp || !!nextTemp[it.id];
        if (!isTemp && realGroupsById && !realGroupsById.has(it.id)) {
          missingGroups++;
          return;
        }
        if (isTemp && !nextTemp[it.id]) return;
        if (validItemIds.has(it.id)) return;
        validItemIds.add(it.id);
        nextItems.push({
          id: it.id,
          x: Math.round(Number(it.x) || PAD),
          y: Math.round(Number(it.y) || PAD),
          w: Math.max(MIN_W, Math.round(Number(it.w) || DEFAULT_W)),
          h: Math.max(MIN_H, Math.round(Number(it.h) || DEFAULT_H)),
          z: Math.round(Number(it.z) || (idx + 2)),
          isTemp
        });
      });

      const missingTzSet = new Set();
      const nextMoves = {};
      if (snapshot.moves && typeof snapshot.moves === 'object') {
        Object.entries(snapshot.moves).forEach(([k, mv]) => {
          if (!mv || !mv.tz || !mv.fromGroupId || !mv.toGroupId) return;
          const tz = String(mv.tz);
          if (traineesByTz && !traineesByTz.has(tz)) {
            missingTzSet.add(tz);
            return;
          }
          if (!validItemIds.has(mv.toGroupId)) return;
          nextMoves[k] = {
            tz,
            fromGroupId: String(mv.fromGroupId),
            toGroupId: String(mv.toGroupId),
            fromLabel: String(mv.fromLabel || mv.fromGroupId).slice(0, 40)
          };
        });
      }

      const nextBrushMarks = {};
      if (snapshot.brushMarks && typeof snapshot.brushMarks === 'object') {
        Object.entries(snapshot.brushMarks).forEach(([tz, b]) => {
          if (!BRUSH_KEYS.includes(b)) return;
          const sTz = String(tz);
          if (traineesByTz && !traineesByTz.has(sTz)) {
            missingTzSet.add(sTz);
            return;
          }
          nextBrushMarks[sTz] = b;
        });
      }

      st.tempGroups = nextTemp;
      st.items = nextItems;
      st.nextZ = Math.max(10, ...nextItems.map(it => it.z + 1));
      st.moves = nextMoves;
      st.brushMarks = nextBrushMarks;
      st.brushLabels = cloneBrushLabels(snapshot.brushLabels);
      st.sort = snapshot.sort === 'alpha' ? 'alpha' : 'class';
      if (typeof snapshot.showTraffic === 'boolean') st.showTraffic = snapshot.showTraffic;
      st.activeBrush = null;
      st.hlTz = null;
      st.hlClass = null;
      st.activeBoardId = typeof snapshot.id === 'string' ? snapshot.id : null;
      st.missingStudentsCount = missingTzSet.size;
      st.inlineForm = null;
      st.editingBrush = null;

      return { missingStudents: missingTzSet.size, missingGroups };
    },

    loadSavedBoards(storage) {
      try {
        const store = storage || window.localStorage;
        const raw = store && store.getItem(SAVED_BOARDS_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.filter(b => b && typeof b.id === 'string' && typeof b.name === 'string');
      } catch (e) {
        return [];
      }
    },

    saveBoard(storage, st, name, existingId) {
      const store = storage || window.localStorage;
      const snap = Sandbox.buildSnapshot(st, name, existingId);
      if (!snap) return null;
      const boards = Sandbox.loadSavedBoards(store);
      const idx = boards.findIndex(b => b.id === snap.id);
      if (idx >= 0) boards[idx] = snap;
      else boards.unshift(snap);
      try {
        store.setItem(SAVED_BOARDS_KEY, JSON.stringify(boards));
      } catch (e) {
        return null;
      }
      st.activeBoardId = snap.id;
      return snap;
    },

    deleteSavedBoard(storage, boardId) {
      const store = storage || window.localStorage;
      const boards = Sandbox.loadSavedBoards(store);
      const next = boards.filter(b => b.id !== boardId);
      if (next.length === boards.length) return false;
      try {
        store.setItem(SAVED_BOARDS_KEY, JSON.stringify(next));
      } catch (e) {
        return false;
      }
      return true;
    },

    formatCopyLists(st, realGroupsById, traineesByTz) {
      ensureSandboxFields(st);
      if (!st.items.length) return '';
      const lines = [];
      st.items.forEach(it => {
        const isTemp = !!it.isTemp || !!st.tempGroups[it.id];
        const temp = st.tempGroups[it.id];
        const g = realGroupsById && realGroupsById.get(it.id);
        const title = isTemp
          ? `${(temp && temp.title) || 'קבוצה זמנית'} (זמנית)`
          : g ? `${g.subject} · ${g.teacher || 'ללא מורה'} [${g.groupId}]` : it.id;
        const resolved = Sandbox.resolveCardMembers(it.id, st, realGroupsById, traineesByTz);
        const sorted = sortMembers(resolved.members, st.sort);
        lines.push(`${title} (${resolved.total}):`);
        if (!sorted.length) {
          lines.push('  (ללא חניכים)');
        } else {
          sorted.forEach((m, i) => {
            const cls = safeClassLabel(m.t.classKey);
            const brushKey = st.brushMarks[String(m.t.tz)];
            const brushTag = brushKey && st.brushLabels[brushKey] ? ` · ${st.brushLabels[brushKey]}` : '';
            const movedTag = m.moved ? ` (מ־${m.fromLabel})` : '';
            lines.push(`  ${i + 1}. ${m.t.name}${cls ? ` (${cls})` : ''}${brushTag}${movedTag}`);
          });
        }
        lines.push('');
      });
      return lines.join('\n').trim();
    }
  };

  function sortMembers(members, sortMode) {
    return sortMode === 'alpha'
      ? [...members].sort((a, b) => a.t.name.localeCompare(b.t.name, 'he'))
      : [...members].sort((a, b) =>
          Util.ord(a.t.gradeKey) - Util.ord(b.t.gradeKey) ||
          natural(safeClassLabel(a.t.classKey), safeClassLabel(b.t.classKey)) ||
          a.t.name.localeCompare(b.t.name, 'he')
        );
  }

  function buildTraineesMap(allGroups) {
    const map = new Map();
    if (typeof Store !== 'undefined' && Store.trainees && typeof Store.trainees.forEach === 'function') {
      Store.trainees.forEach(t => {
        if (t && t.tz && t.inRoster !== false) map.set(String(t.tz), t);
      });
    }
    (allGroups || []).forEach(g => {
      (g.members || []).forEach(m => {
        if (m && m.t && m.t.tz && !map.has(String(m.t.tz))) {
          map.set(String(m.t.tz), m.t);
        }
      });
    });
    return map;
  }

  function loadPersisted() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      return {
        sort: parsed.sort === 'alpha' ? 'alpha' : 'class',
        trayOpen: parsed.trayOpen !== false,
        showTraffic: parsed.showTraffic === true,
        brushLabels: parsed.brushLabels ? cloneBrushLabels(parsed.brushLabels) : null
      };
    } catch (e) {
      return null;
    }
  }

  function savePersisted(st) {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
        sort: st.sort,
        trayOpen: st.trayOpen,
        showTraffic: !!st.showTraffic,
        brushLabels: cloneBrushLabels(st.brushLabels)
      }));
    } catch (e) { /* שמירה מקומית שקטה בלבד */ }
  }

  function ensureLoaded(app) {
    const st = ensureSandboxFields(app.state.groupDesk);
    if (st.loaded) return st;
    st.loaded = true;
    /* ברירת מחדל בטעינת מערכת: שולחן ריק (הקופסאות נשמרות בזיכרון הסשן הנוכחי בלבד עד שמירה יזומה) */
    const saved = loadPersisted();
    if (saved) {
      st.sort = saved.sort;
      st.trayOpen = saved.trayOpen;
      st.showTraffic = saved.showTraffic;
      if (saved.brushLabels) st.brushLabels = saved.brushLabels;
    }
    return st;
  }

  function canvasWidth() {
    const canvas = document.querySelector('#groupDeskRoot .gd-canvas');
    return canvas && canvas.clientWidth > 260 ? canvas.clientWidth : 940;
  }

  /** מוצא משבצת פנויה נקייה על השולחן ללא חפיפה לקופסאות קיימות */
  function findFreeSpot(items, w = DEFAULT_W, h = DEFAULT_H) {
    const cw = canvasWidth();
    const cols = Math.max(1, Math.floor((cw - PAD) / (w + GAP)));
    const overlaps = (x, y) => items.some(it =>
      x < it.x + it.w + 8 && x + w + 8 > it.x && y < it.y + it.h + 8 && y + h + 8 > it.y
    );
    for (let row = 0; row < 40; row++) {
      for (let col = 0; col < cols; col++) {
        /* פריסה מימין לשמאל ב-RTL */
        const x = Math.max(PAD, cw - PAD - w - col * (w + GAP));
        const y = PAD + row * (h + GAP);
        if (!overlaps(x, y)) return { x: Math.round(x), y: Math.round(y) };
      }
    }
    return { x: PAD, y: PAD + items.length * 28 };
  }

  /** סידור נקי של כל הקופסאות על השולחן ברשת אחידה ללא חפיפה (RTL: ימין לשמאל) */
  function tidyItems(items) {
    if (!items.length) return;
    const cw = canvasWidth();
    const w = DEFAULT_W, h = DEFAULT_H;
    const cols = Math.max(1, Math.floor((cw - PAD) / (w + GAP)));
    items.forEach((it, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      it.w = w;
      it.h = h;
      it.x = Math.round(Math.max(PAD, cw - PAD - w - col * (w + GAP)));
      it.y = Math.round(PAD + row * (h + GAP));
      it.z = idx + 2;
    });
  }

  function applyLiveHighlights(root, st, hoverTz = null) {
    if (!root) return;
    const activeTz = hoverTz || st.hlTz || '';
    const activeCls = st.hlClass || '';
    root.querySelectorAll('.gd-stu-row').forEach(row => {
      const matchStu = !!activeTz && row.dataset.tz === activeTz;
      const matchCls = !!activeCls && row.dataset.class === activeCls;
      row.classList.toggle('is-hl-student', matchStu);
      row.classList.toggle('is-hl-class', !matchStu && matchCls);
    });
    root.querySelectorAll('.gd-cls-pill').forEach(pill => {
      const on = !!activeCls && pill.dataset.class === activeCls;
      pill.setAttribute('aria-pressed', String(on));
      pill.classList.toggle('is-active', on);
    });
  }

  function clearCardDropHighlights(root) {
    if (!root) return;
    root.querySelectorAll('.gd-card.is-stu-drop-over').forEach(c => c.classList.remove('is-stu-drop-over'));
  }

  function bindCanvasInteractions(app, root) {
    if (!root || root._gdBound) return;
    root._gdBound = true;

    /* הארה צולבת עדינה בריחוף על חניך ללא רינדור מחדש */
    root.addEventListener('pointerover', e => {
      const row = e.target.closest && e.target.closest('.gd-stu-row');
      if (!row || !root.contains(row)) return;
      applyLiveHighlights(root, app.state.groupDesk, row.dataset.tz);
    });
    root.addEventListener('pointerout', e => {
      const row = e.target.closest && e.target.closest('.gd-stu-row');
      if (!row) return;
      const next = e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('.gd-stu-row');
      if (next && next.dataset.tz === row.dataset.tz) return;
      applyLiveHighlights(root, app.state.groupDesk, next ? next.dataset.tz : null);
    });

    /* דאבל-קליק על שורת חניך פותח כרטיס 360° (כשהמברשת כבויה) */
    root.addEventListener('dblclick', e => {
      const st = app.state.groupDesk;
      if (st && st.activeBrush) return;
      const row = e.target.closest && e.target.closest('.gd-stu-row');
      if (row && row.dataset.tz) app.openProfile(row.dataset.tz, row);
    });

    /* טיפול בשמירת עריכת תווית מקרא או טפסים מקוונים ב-Enter / Escape / blur */
    root.addEventListener('keydown', e => {
      const brushInp = e.target.closest && e.target.closest('.gd-brush-edit-inp');
      if (brushInp) {
        if (e.key === 'Enter') {
          e.preventDefault();
          GroupDeskView.gdCommitBrushLabel.call(app, brushInp.dataset.brush, brushInp.value);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          const st = ensureLoaded(app);
          st.editingBrush = null;
          GroupDeskView.renderGroupDeskPanel.call(app);
        }
        return;
      }
      const inlineInp = e.target.closest && e.target.closest('.gd-inline-inp');
      if (inlineInp) {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (inlineInp.dataset.inlineKind === 'tempGroup') GroupDeskView.gdCreateTempGroup.call(app);
          else if (inlineInp.dataset.inlineKind === 'saveBoard') GroupDeskView.gdSaveBoard.call(app);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          GroupDeskView.gdCancelInlineForm.call(app);
        }
      }
    });

    root.addEventListener('focusout', e => {
      const brushInp = e.target.closest && e.target.closest('.gd-brush-edit-inp');
      if (brushInp) {
        GroupDeskView.gdCommitBrushLabel.call(app, brushInp.dataset.brush, brushInp.value);
      }
    });

    /* גרירה ישירה: חניך בין קבוצות או קבוצה מהסל אל השולחן */
    root.addEventListener('dragstart', e => {
      const stuRow = e.target.closest && e.target.closest('.gd-stu-row[data-tz]');
      if (stuRow && e.dataTransfer) {
        const card = stuRow.closest('.gd-card[data-group-id]');
        if (!card) return;
        const fromCardId = card.dataset.groupId;
        const origGroupId = stuRow.dataset.origGroupId || fromCardId;
        const fromLabel = stuRow.dataset.origLabel || fromCardId;
        activeStudentDrag = { tz: stuRow.dataset.tz, fromCardId, origGroupId, fromLabel };
        e.dataTransfer.setData('application/x-gd-student', JSON.stringify(activeStudentDrag));
        e.dataTransfer.setData('text/plain', `stu:${stuRow.dataset.tz}`);
        e.dataTransfer.effectAllowed = 'move';
        stuRow.classList.add('is-stu-dragging');
        return;
      }
      const item = e.target.closest && e.target.closest('.gd-tray-item[data-group-id]');
      if (!item || !e.dataTransfer) return;
      activeStudentDrag = null;
      e.dataTransfer.setData('text/plain', item.dataset.groupId);
      e.dataTransfer.effectAllowed = 'copyMove';
      item.classList.add('is-dragging');
    });

    root.addEventListener('dragend', e => {
      const stuRow = e.target.closest && e.target.closest('.gd-stu-row');
      if (stuRow) stuRow.classList.remove('is-stu-dragging');
      const item = e.target.closest && e.target.closest('.gd-tray-item');
      if (item) item.classList.remove('is-dragging');
      activeStudentDrag = null;
      clearCardDropHighlights(root);
      const canvas = root.querySelector('.gd-canvas');
      if (canvas) canvas.classList.remove('is-drop-over');
    });

    root.addEventListener('dragover', e => {
      if (activeStudentDrag) {
        const card = e.target.closest && e.target.closest('.gd-card[data-group-id]');
        clearCardDropHighlights(root);
        if (card && card.dataset.groupId !== activeStudentDrag.fromCardId) {
          e.preventDefault();
          if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
          card.classList.add('is-stu-drop-over');
        }
        return;
      }
      const canvas = e.target.closest && e.target.closest('.gd-canvas');
      if (!canvas) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      canvas.classList.add('is-drop-over');
    });

    root.addEventListener('dragleave', e => {
      const card = e.target.closest && e.target.closest('.gd-card[data-group-id]');
      if (card && (!e.relatedTarget || !card.contains(e.relatedTarget))) {
        card.classList.remove('is-stu-drop-over');
      }
      const canvas = e.target.closest && e.target.closest('.gd-canvas');
      if (canvas && (!e.relatedTarget || !canvas.contains(e.relatedTarget))) canvas.classList.remove('is-drop-over');
    });

    root.addEventListener('drop', e => {
      if (activeStudentDrag) {
        const card = e.target.closest && e.target.closest('.gd-card[data-group-id]');
        clearCardDropHighlights(root);
        const payload = activeStudentDrag;
        activeStudentDrag = null;
        if (!card || card.dataset.groupId === payload.fromCardId) return;
        e.preventDefault();
        e.stopPropagation();
        GroupDeskView.moveStudentToCard.call(app, payload.tz, payload.origGroupId, card.dataset.groupId, payload.fromLabel);
        return;
      }
      const canvas = e.target.closest && e.target.closest('.gd-canvas');
      if (!canvas || !e.dataTransfer) return;
      e.preventDefault();
      canvas.classList.remove('is-drop-over');
      const gid = e.dataTransfer.getData('text/plain');
      if (!gid || gid.startsWith('stu:')) return;
      const rect = canvas.getBoundingClientRect();
      const x = Math.max(PAD, Math.round(e.clientX - rect.left + canvas.scrollLeft - DEFAULT_W / 2));
      const y = Math.max(PAD, Math.round(e.clientY - rect.top + canvas.scrollTop - 24));
      GroupDeskView.placeGroupAt.call(app, gid, x, y);
    });

    /* גרירה חופשית של קופסאות ושינוי גודל מהפינה השמאלית-תחתונה (RTL) */
    root.addEventListener('pointerdown', e => {
      const card = e.target.closest && e.target.closest('.gd-card[data-group-id]');
      if (!card) return;
      const st = app.state.groupDesk;
      const item = st.items.find(it => it.id === card.dataset.groupId);
      if (!item) return;

      /* העלאה לקדמה בכל נגיעה בכרטיס */
      item.z = ++st.nextZ;
      card.style.zIndex = String(item.z);

      const resizeHandle = e.target.closest('.gd-resize-handle');
      const dragHeader = e.target.closest('.gd-card-head');
      if (!resizeHandle && (!dragHeader || e.target.closest('button'))) return;

      e.preventDefault();
      const startX = e.clientX, startY = e.clientY;
      const origX = item.x, origY = item.y, origW = item.w, origH = item.h;
      const stage = root.querySelector('.gd-stage');
      const mode = resizeHandle ? 'resize' : 'drag';
      card.classList.add(mode === 'resize' ? 'is-resizing' : 'is-dragging');

      const onMove = ev => {
        if (mode === 'drag') {
          item.x = Math.max(8, Math.round(origX + (ev.clientX - startX)));
          item.y = Math.max(8, Math.round(origY + (ev.clientY - startY)));
          card.style.left = `${item.x}px`;
          card.style.top = `${item.y}px`;
        } else {
          /* משיכת הפינה השמאלית-תחתונה שמאלה מרחיבה את הקופסה תוך עיגון הצלע הימנית ב-RTL */
          const deltaLeft = startX - ev.clientX;
          const maxGrowLeft = origX - 8;
          const clampedGrow = Math.min(deltaLeft, maxGrowLeft);
          const nextW = Math.max(MIN_W, Math.round(origW + clampedGrow));
          const actualGrow = nextW - origW;
          item.w = nextW;
          item.x = Math.max(8, Math.round(origX - actualGrow));
          item.h = Math.max(MIN_H, Math.round(origH + (ev.clientY - startY)));
          card.style.left = `${item.x}px`;
          card.style.width = `${item.w}px`;
          card.style.height = `${item.h}px`;
        }
        if (stage) {
          const maxRight = Math.max(0, ...st.items.map(it => it.x + it.w + PAD));
          const maxBottom = Math.max(520, ...st.items.map(it => it.y + it.h + PAD));
          stage.style.minWidth = `${maxRight}px`;
          stage.style.minHeight = `${maxBottom}px`;
        }
      };
      const onUp = () => {
        card.classList.remove('is-dragging', 'is-resizing');
        document.removeEventListener('pointermove', onMove);
        document.removeEventListener('pointerup', onUp);
        savePersisted(st);
      };
      document.addEventListener('pointermove', onMove);
      document.addEventListener('pointerup', onUp);
    });
  }

  function renderHeaderColorStats(resolved, showTraffic) {
    const parts = [];
    if (showTraffic) {
      const tc = resolved.trafficCounts;
      const tItems = ['red', 'orange', 'green']
        .filter(c => tc[c] > 0)
        .map(c => `<span class="gd-stat-chip" title="רמזור ${TRAFFIC_LABELS[c]}: ${tc[c]}"><i class="gd-tdot gd-tdot-${c}" aria-hidden="true"></i>${tc[c]}</span>`)
        .join('');
      if (tItems) parts.push(`<span class="gd-stat-group" aria-label="סיכום רמזור">${tItems}</span>`);
    }
    const bc = resolved.brushCounts;
    const bItems = BRUSH_KEYS
      .filter(k => bc[k] > 0)
      .map(k => `<span class="gd-stat-chip" title="מברשת: ${bc[k]}"><i class="gd-bdot gd-bdot-${k}" aria-hidden="true"></i>${bc[k]}</span>`)
      .join('');
    if (bItems) parts.push(`<span class="gd-stat-group" aria-label="סיכום מברשת">${bItems}</span>`);
    return parts.length ? `<span class="gd-card-stats">${parts.join('')}</span>` : '';
  }

  window.GroupDeskView = {
    Sandbox,

    placeGroupAt(groupId, x, y) {
      const st = ensureLoaded(this);
      const existing = st.items.find(it => it.id === groupId);
      if (existing) {
        existing.x = x; existing.y = y; existing.z = ++st.nextZ;
      } else {
        st.items.push({ id: groupId, x, y, w: DEFAULT_W, h: DEFAULT_H, z: ++st.nextZ, isTemp: false });
      }
      savePersisted(st);
      GroupDeskView.renderGroupDeskPanel.call(this);
    },

    openGroupOnDesk(groupId) {
      const st = ensureLoaded(this);
      const existing = st.items.find(it => it.id === groupId);
      if (existing) {
        existing.z = ++st.nextZ;
      } else {
        const pos = findFreeSpot(st.items);
        st.items.push({ id: groupId, x: pos.x, y: pos.y, w: DEFAULT_W, h: DEFAULT_H, z: ++st.nextZ, isTemp: false });
      }
      savePersisted(st);
      this.dirty.add('groupDesk');
      this.showTab('groupDesk');
    },

    moveStudentToCard(tz, origGroupId, toGroupId, fromLabel) {
      const st = ensureLoaded(this);
      const allGroups = GroupAnalyzer.explorerModel().groups;
      const byId = new Map(allGroups.map(g => [g.groupId, g]));
      const changed = Sandbox.moveStudent(st, tz, origGroupId, toGroupId, fromLabel, byId);
      if (changed) GroupDeskView.renderGroupDeskPanel.call(this);
    },

    gdReturnStudent(el) {
      const st = ensureLoaded(this);
      const tz = el.dataset.tz || '';
      const orig = el.dataset.origGroupId || '';
      if (Sandbox.returnStudent(st, tz, orig)) {
        GroupDeskView.renderGroupDeskPanel.call(this);
      }
    },

    gdToggleTraffic() {
      const st = ensureLoaded(this);
      st.showTraffic = !st.showTraffic;
      savePersisted(st);
      GroupDeskView.renderGroupDeskPanel.call(this);
    },

    gdSelectBrush(el) {
      const st = ensureLoaded(this);
      const key = el.dataset.brush || '';
      if (key === 'off') st.activeBrush = null;
      else st.activeBrush = st.activeBrush === key ? null : key;
      st.editingBrush = null;
      GroupDeskView.renderGroupDeskPanel.call(this);
    },

    gdEditBrushLabel(el) {
      const st = ensureLoaded(this);
      const key = el.dataset.brush || '';
      if (!BRUSH_KEYS.includes(key)) return;
      st.editingBrush = key;
      GroupDeskView.renderGroupDeskPanel.call(this);
      const inp = document.querySelector(`#groupDeskRoot .gd-brush-edit-inp[data-brush="${key}"]`);
      if (inp) { inp.focus(); inp.select(); }
    },

    gdCommitBrushLabel(brushKey, value) {
      const st = ensureLoaded(this);
      if (st.editingBrush !== brushKey) return;
      Sandbox.setBrushLabel(st, brushKey, value);
      st.editingBrush = null;
      savePersisted(st);
      GroupDeskView.renderGroupDeskPanel.call(this);
    },

    gdOpenTempGroupForm() {
      const st = ensureLoaded(this);
      st.inlineForm = st.inlineForm === 'tempGroup' ? null : 'tempGroup';
      GroupDeskView.renderGroupDeskPanel.call(this);
      if (st.inlineForm === 'tempGroup') {
        const inp = document.querySelector('#groupDeskRoot .gd-inline-inp[data-inline-kind="tempGroup"]');
        if (inp) inp.focus();
      }
    },

    gdCreateTempGroup() {
      const st = ensureLoaded(this);
      const inp = document.querySelector('#groupDeskRoot .gd-inline-inp[data-inline-kind="tempGroup"]');
      const title = inp ? inp.value.trim() : '';
      if (!title) {
        if (this.toast) this.toast('נא להזין שם לקבוצה הזמנית', 'warn');
        if (inp) inp.focus();
        return;
      }
      Sandbox.createTempGroup(st, title);
      st.inlineForm = null;
      GroupDeskView.renderGroupDeskPanel.call(this);
      if (this.toast) this.toast(`נפתחה קבוצה זמנית: ${title}`, 'ok');
    },

    gdOpenSaveBoardForm() {
      const st = ensureLoaded(this);
      st.inlineForm = st.inlineForm === 'saveBoard' ? null : 'saveBoard';
      GroupDeskView.renderGroupDeskPanel.call(this);
      if (st.inlineForm === 'saveBoard') {
        const inp = document.querySelector('#groupDeskRoot .gd-inline-inp[data-inline-kind="saveBoard"]');
        if (inp) { inp.focus(); inp.select(); }
      }
    },

    gdSaveBoard() {
      const st = ensureLoaded(this);
      const inp = document.querySelector('#groupDeskRoot .gd-inline-inp[data-inline-kind="saveBoard"]');
      const name = inp ? inp.value.trim() : '';
      if (!name) {
        if (this.toast) this.toast('נא להזין שם לשולחן', 'warn');
        if (inp) inp.focus();
        return;
      }
      const boards = Sandbox.loadSavedBoards();
      const active = boards.find(b => b.id === st.activeBoardId);
      const updateId = active && active.name === name ? active.id : null;
      const saved = Sandbox.saveBoard(window.localStorage, st, name, updateId);
      st.inlineForm = null;
      GroupDeskView.renderGroupDeskPanel.call(this);
      if (this.toast) this.toast(saved ? `השולחן "${saved.name}" נשמר מקומית` : 'שמירת השולחן נכשלה', saved ? 'ok' : 'error');
    },

    gdLoadSavedBoard(boardId) {
      const st = ensureLoaded(this);
      if (!boardId) {
        st.activeBoardId = null;
        GroupDeskView.renderGroupDeskPanel.call(this);
        return;
      }
      const boards = Sandbox.loadSavedBoards();
      const target = boards.find(b => b.id === boardId);
      if (!target) return;
      const allGroups = GroupAnalyzer.explorerModel().groups;
      const byId = new Map(allGroups.map(g => [g.groupId, g]));
      const traineesByTz = buildTraineesMap(allGroups);
      const res = Sandbox.applySnapshot(st, target, byId, traineesByTz);
      savePersisted(st);
      GroupDeskView.renderGroupDeskPanel.call(this);
      if (this.toast) {
        const extra = res.missingStudents ? ` (${res.missingStudents} חניכים אינם במצבת הנוכחית)` : '';
        this.toast(`נטען השולחן "${target.name}"${extra}`, 'ok');
      }
    },

    gdDeleteSavedBoard() {
      const st = ensureLoaded(this);
      if (!st.activeBoardId) return;
      const boards = Sandbox.loadSavedBoards();
      const target = boards.find(b => b.id === st.activeBoardId);
      if (!target) return;
      if (typeof window.confirm === 'function' && !window.confirm(`למחוק את השולחן השמור "${target.name}"?`)) return;
      Sandbox.deleteSavedBoard(window.localStorage, target.id);
      st.activeBoardId = null;
      GroupDeskView.renderGroupDeskPanel.call(this);
      if (this.toast) this.toast(`השולחן "${target.name}" נמחק`, 'info');
    },

    gdResetSandbox() {
      const st = ensureLoaded(this);
      Sandbox.resetSandbox(st);
      GroupDeskView.renderGroupDeskPanel.call(this);
      if (this.toast) this.toast('השולחן אופס למצב הנקי מנתוני המצבת', 'info');
    },

    gdCancelInlineForm() {
      const st = ensureLoaded(this);
      st.inlineForm = null;
      GroupDeskView.renderGroupDeskPanel.call(this);
    },

    gdCopyLists() {
      const st = ensureLoaded(this);
      if (!st.items.length) return;
      const allGroups = GroupAnalyzer.explorerModel().groups;
      const byId = new Map(allGroups.map(g => [g.groupId, g]));
      const traineesByTz = buildTraineesMap(allGroups);
      const text = Sandbox.formatCopyLists(st, byId, traineesByTz);
      if (!text) return;
      if (typeof this.copyText === 'function') {
        this.copyText(text).then(ok => {
          if (this.toast) this.toast(ok ? `הועתקו רשימות של ${st.items.length} קבוצות ללוח` : 'ההעתקה ללוח נכשלה', ok ? 'ok' : 'error');
        });
      }
    },

    gdSubjectChange(value) {
      const st = ensureLoaded(this);
      st.subject = value || 'all';
      st.teacher = 'all';
      GroupDeskView.renderGroupDeskPanel.call(this);
    },

    gdTeacherChange(value) {
      const st = ensureLoaded(this);
      st.teacher = value || 'all';
      GroupDeskView.renderGroupDeskPanel.call(this);
    },

    gdSort(el) {
      const st = ensureLoaded(this);
      st.sort = el.dataset.sort === 'alpha' ? 'alpha' : 'class';
      savePersisted(st);
      GroupDeskView.renderGroupDeskPanel.call(this);
    },

    gdTidy() {
      const st = ensureLoaded(this);
      tidyItems(st.items);
      st.nextZ = Math.max(10, st.items.length + 3);
      savePersisted(st);
      GroupDeskView.renderGroupDeskPanel.call(this);
    },

    gdClear() {
      const st = ensureLoaded(this);
      st.items = [];
      st.tempGroups = {};
      st.moves = {};
      st.hlTz = null;
      st.hlClass = null;
      st.activeBoardId = null;
      st.missingStudentsCount = 0;
      savePersisted(st);
      GroupDeskView.renderGroupDeskPanel.call(this);
    },

    gdToggleTray() {
      const st = ensureLoaded(this);
      st.trayOpen = !st.trayOpen;
      savePersisted(st);
      GroupDeskView.renderGroupDeskPanel.call(this);
    },

    gdDeployAll() {
      const st = ensureLoaded(this);
      const filtered = GroupDeskView._filteredGroups.call(this);
      const onDesk = new Set(st.items.map(it => it.id));
      filtered.forEach(g => {
        if (!onDesk.has(g.groupId)) {
          st.items.push({ id: g.groupId, x: PAD, y: PAD, w: DEFAULT_W, h: DEFAULT_H, z: ++st.nextZ, isTemp: false });
          onDesk.add(g.groupId);
        }
      });
      tidyItems(st.items);
      st.nextZ = Math.max(10, st.items.length + 3);
      savePersisted(st);
      GroupDeskView.renderGroupDeskPanel.call(this);
    },

    gdTrayClick(el) {
      const gid = el.dataset.groupId;
      if (!gid) return;
      const st = ensureLoaded(this);
      const existing = st.items.find(it => it.id === gid);
      if (existing) {
        existing.z = ++st.nextZ;
        savePersisted(st);
        GroupDeskView.renderGroupDeskPanel.call(this);
        const card = document.querySelector(`#groupDeskRoot .gd-card[data-group-id="${CSS.escape(gid)}"]`);
        if (card && card.scrollIntoView) card.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
        return;
      }
      const pos = findFreeSpot(st.items);
      st.items.push({ id: gid, x: pos.x, y: pos.y, w: DEFAULT_W, h: DEFAULT_H, z: ++st.nextZ, isTemp: false });
      savePersisted(st);
      GroupDeskView.renderGroupDeskPanel.call(this);
    },

    gdRemoveCard(el) {
      const gid = el.dataset.groupId;
      const st = ensureLoaded(this);
      Sandbox.removeGroupFromDesk(st, gid);
      savePersisted(st);
      GroupDeskView.renderGroupDeskPanel.call(this);
    },

    gdToggleClassHl(el) {
      const cls = el.dataset.class || '';
      const st = ensureLoaded(this);
      st.hlClass = st.hlClass === cls ? null : cls;
      applyLiveHighlights($('groupDeskRoot'), st);
    },

    gdPickStudent(el) {
      const tz = el.dataset.tz || '';
      const st = ensureLoaded(this);
      if (st.activeBrush) {
        Sandbox.paintStudent(st, tz, st.activeBrush);
        GroupDeskView.renderGroupDeskPanel.call(this);
        return;
      }
      st.hlTz = st.hlTz === tz ? null : tz;
      applyLiveHighlights($('groupDeskRoot'), st);
    },

    _filteredGroups() {
      const st = ensureLoaded(this);
      const grade = this.state.filters.grade;
      const all = GroupAnalyzer.explorerModel().groups;
      return all.filter(g => {
        if (grade !== 'all' && !g.members.some(m => m.t.gradeKey === grade)) return false;
        if (st.subject !== 'all' && g.subject !== st.subject) return false;
        if (st.teacher !== 'all' && (g.teacher || 'ללא מורה') !== st.teacher) return false;
        return true;
      }).sort((a, b) => natural(a.subject, b.subject) || natural(a.teacher || '', b.teacher || '') || natural(a.groupId, b.groupId));
    },

    renderGroupDeskPanel() {
      const root = $('groupDeskRoot');
      if (!root) return;
      if ($('panel-groupDesk') && !$('weakness-styles')) {
        const link = document.createElement('link');
        link.id = 'weakness-styles'; link.rel = 'stylesheet'; link.href = 'css/style.css';
        document.head.appendChild(link);
      }
      if (!Store.hasData()) {
        root.innerHTML = '<div class="card weak-card p-8 text-center text-slate-500">טרם נטענה מצבת חניכים.</div>';
        return;
      }
      if (!Store.loaded.groups) {
        root.innerHTML = '<div class="card weak-card p-8 text-center text-slate-500">טרם נטען קובץ קבוצות לימוד. אפשר לטעון אותו בכפתור טעינת הנתונים.</div>';
        return;
      }

      const st = ensureLoaded(this);
      const allGroups = GroupAnalyzer.explorerModel().groups;
      const byId = new Map(allGroups.map(g => [g.groupId, g]));
      const traineesByTz = buildTraineesMap(allGroups);

      /* ניקוי שקט של קבוצות אמיתיות שכבר אינן קיימות בקובץ הקבוצות הנוכחי (משאיר קבוצות זמניות) */
      const validItems = st.items.filter(it => (it.isTemp && st.tempGroups[it.id]) || byId.has(it.id));
      if (validItems.length !== st.items.length) {
        st.items = validItems;
        savePersisted(st);
      }

      const grade = this.state.filters.grade;
      const grades = Store.gradeKeys();
      const gradeGroups = allGroups.filter(g => grade === 'all' || g.members.some(m => m.t.gradeKey === grade));
      const subjects = [...new Set(gradeGroups.map(g => g.subject).filter(Boolean))].sort(natural);
      if (st.subject !== 'all' && !subjects.includes(st.subject)) st.subject = 'all';

      const subjGroups = gradeGroups.filter(g => st.subject === 'all' || g.subject === st.subject);
      const teachers = [...new Set(subjGroups.map(g => g.teacher || 'ללא מורה'))].sort(natural);
      if (st.teacher !== 'all' && !teachers.includes(st.teacher)) st.teacher = 'all';

      const filtered = subjGroups.filter(g => st.teacher === 'all' || (g.teacher || 'ללא מורה') === st.teacher)
        .sort((a, b) => natural(a.subject, b.subject) || natural(a.teacher || '', b.teacher || '') || natural(a.groupId, b.groupId));

      const opt = (v, label, cur) => `<option value="${E(v)}" ${v === cur ? 'selected' : ''}>${E(label)}</option>`;
      const onDeskIds = new Set(st.items.map(it => it.id));
      const savedBoards = Sandbox.loadSavedBoards();
      const activeBoard = savedBoards.find(b => b.id === st.activeBoardId) || null;
      const hasSandboxChanges = Object.keys(st.moves).length > 0
        || Object.keys(st.tempGroups).length > 0
        || Object.keys(st.brushMarks).length > 0
        || !!st.activeBoardId;

      const trayItemsHtml = filtered.map(g => {
        const active = onDeskIds.has(g.groupId);
        return `<button type="button" class="gd-tray-item${active ? ' is-on-desk' : ''}" draggable="true" data-act="gdTrayClick" data-group-id="${E(g.groupId)}" title="לחיצה להוספה/מיקוד או גרירה ישירה לשולחן">
          <div class="gd-tray-item-top">
            <strong class="gd-tray-teacher">${E(g.teacher || 'ללא מורה')}</strong>
            <span class="gd-tray-count">${active ? '✓ ' : ''}${g.total}</span>
          </div>
          <span class="gd-tray-sub">${E(g.subject)} · [${E(g.groupId)}]</span>
        </button>`;
      }).join('');

      const renderCard = it => {
        const isTemp = !!it.isTemp || !!st.tempGroups[it.id];
        const temp = st.tempGroups[it.id];
        const g = byId.get(it.id);
        if (!isTemp && !g) return '';
        const cardTitle = isTemp
          ? (temp ? temp.title : 'קבוצה זמנית')
          : `${g.subject} · ${g.teacher || 'ללא מורה'}`;
        const cardSub = isTemp ? 'קבוצה זמנית · Sandbox' : `קבוצה [${g.groupId}]`;
        const shortOriginLabel = isTemp
          ? cardTitle
          : (g.teacher ? `${g.teacher} [${g.groupId}]` : `קבוצה ${g.groupId}`);

        const resolved = Sandbox.resolveCardMembers(it.id, st, byId, traineesByTz);
        const classPills = resolved.classes.map(c => {
          const active = st.hlClass === c.classKey;
          return `<button type="button" class="gd-cls-pill${active ? ' is-active' : ''}" data-act="gdToggleClassHl" data-class="${E(c.classKey)}" aria-pressed="${String(active)}">${E(safeClassLabel(c.classKey))} <strong>${c.n}</strong></button>`;
        }).join('');

        const members = sortMembers(resolved.members, st.sort);
        const listHtml = members.map(m => {
          const tz = String(m.t.tz);
          const brush = st.brushMarks[tz] || '';
          const traffic = st.showTraffic ? getTrackingStatus(tz) : null;
          const trafficHtml = st.showTraffic
            ? `<span class="gd-tdot gd-tdot-${traffic || 'none'}" title="${traffic ? `רמזור מהסדין: ${TRAFFIC_LABELS[traffic]}` : 'ללא רמזור בסדין'}" aria-hidden="true"></span>`
            : '';
          const origLabel = m.moved ? m.fromLabel : shortOriginLabel;
          const movedBadge = m.moved
            ? `<span class="gd-stu-origin" title="קבוצת מקור: ${E(m.fromLabel)}">מ־${E(m.fromLabel)}</span><button type="button" class="gd-stu-return" data-act="gdReturnStudent" data-tz="${E(tz)}" data-orig-group-id="${E(m.origGroupId)}" title="החזר לקבוצת המקור" aria-label="החזר את ${E(m.t.name)} לקבוצת המקור">↩</button>`
            : '';
          const brushClass = brush ? ` is-brush-${brush}` : '';
          const movedClass = m.moved ? ' is-moved' : '';
          return `<li class="gd-stu-row${brushClass}${movedClass}" draggable="true" data-tz="${E(tz)}" data-class="${E(m.t.classKey || '')}" data-orig-group-id="${E(m.origGroupId)}" data-orig-label="${E(origLabel)}">
              ${trafficHtml}
              <button type="button" class="gd-stu-name" data-act="gdPickStudent" data-tz="${E(tz)}" title="${E(m.t.name)}${brush && st.brushLabels[brush] ? ` · ${E(st.brushLabels[brush])}` : ''}">${E(m.t.name)}</button>
              ${movedBadge}
              <button type="button" class="gd-stu-360" data-act="openProfile" data-tz="${E(tz)}" title="פתח כרטיס 360°" aria-label="פתח כרטיס 360° של ${E(m.t.name)}">↗</button>
            </li>`;
        }).join('');

        const colorStatsHtml = renderHeaderColorStats(resolved, st.showTraffic);

        return `<article class="gd-card${isTemp ? ' is-temp-card' : ''}" data-group-id="${E(it.id)}" style="left:${it.x}px;top:${it.y}px;width:${it.w}px;height:${it.h}px;z-index:${it.z};">
          <header class="gd-card-head" title="גרירה להזזת הקופסה">
            <div class="gd-card-head-main">
              <div class="gd-card-title-row">
                <strong class="gd-card-title">${E(cardTitle)}</strong>
                <span class="gd-card-count">${resolved.total}</span>
                ${colorStatsHtml}
              </div>
              <span class="gd-card-sub">${E(cardSub)}</span>
            </div>
            <button type="button" class="gd-card-close" data-act="gdRemoveCard" data-group-id="${E(it.id)}" aria-label="הסר קבוצה מהשולחן" title="הסר מהשולחן">×</button>
          </header>
          ${classPills ? `<div class="gd-card-classes" role="group" aria-label="התפלגות כיתות אם">${classPills}</div>` : ''}
          <ul class="gd-card-body">${listHtml || `<li class="gd-empty-row">${isTemp ? 'גררו לכאן חניכים מקבוצות אחרות' : 'אין חניכים בקבוצה'}</li>`}</ul>
          <span class="gd-resize-handle" aria-hidden="true" title="גרירה לשינוי גודל"></span>
        </article>`;
      };

      const brushBarHtml = BRUSH_KEYS.map(k => {
        const active = st.activeBrush === k;
        const label = st.brushLabels[k];
        const isEditing = st.editingBrush === k;
        return `<div class="gd-brush-chip gd-brush-chip-${k}${active ? ' is-active' : ''}">
          <button type="button" class="gd-brush-swatch" data-act="gdSelectBrush" data-brush="${k}" aria-pressed="${String(active)}" title="בחר מברשת ${E(label || 'צבע')}"><i class="gd-bdot gd-bdot-${k}" aria-hidden="true"></i></button>
          ${isEditing
            ? `<input type="text" class="gd-brush-edit-inp" data-brush="${k}" value="${E(label)}" maxlength="28" placeholder="תווית..." aria-label="עריכת תווית צבע">`
            : `<button type="button" class="gd-brush-label" data-act="gdEditBrushLabel" data-brush="${k}" title="לחיצה לעריכת תווית המקרא">${label ? E(label) : '<span class="gd-brush-empty-lbl">צבע בלבד</span>'}</button>`}
        </div>`;
      }).join('');

      const suggestedSaveName = activeBoard
        ? activeBoard.name
        : `תכנון ${st.subject !== 'all' ? st.subject : 'קבוצות'}${grade !== 'all' ? ` · ${Util.gl(grade)}` : ''}`;

      const inlineFormHtml = st.inlineForm === 'tempGroup'
        ? `<div class="gd-inline-bar" role="region" aria-label="פתיחת קבוצה זמנית">
            <span class="gd-inline-title">קבוצה זמנית חדשה:</span>
            <input type="text" class="gd-inline-inp" data-inline-kind="tempGroup" maxlength="60" placeholder="למשל: תגבור אנסינים · חדר 203" aria-label="שם הקבוצה הזמנית">
            <button type="button" class="gd-pill-btn is-accent" data-act="gdCreateTempGroup">צור קבוצה</button>
            <button type="button" class="gd-pill-btn" data-act="gdCancelInlineForm">ביטול</button>
          </div>`
        : st.inlineForm === 'saveBoard'
          ? `<div class="gd-inline-bar" role="region" aria-label="שמירת שולחן">
              <span class="gd-inline-title">שם השולחן לשמירה:</span>
              <input type="text" class="gd-inline-inp" data-inline-kind="saveBoard" maxlength="60" value="${E(suggestedSaveName)}" placeholder="למשל: מרתון מתכונת · אנגלית י״ב" aria-label="שם השולחן">
              <button type="button" class="gd-pill-btn is-accent" data-act="gdSaveBoard">שמור</button>
              <button type="button" class="gd-pill-btn" data-act="gdCancelInlineForm">ביטול</button>
            </div>`
          : '';

      const savedOptionsHtml = `<option value="">שולחנות שמורים (${savedBoards.length})</option>` +
        savedBoards.map(b => `<option value="${E(b.id)}" ${b.id === st.activeBoardId ? 'selected' : ''}>${E(b.name)}</option>`).join('');

      const maxRight = Math.max(0, ...st.items.map(it => it.x + it.w + PAD));
      const maxBottom = Math.max(520, ...st.items.map(it => it.y + it.h + PAD));
      const deployCount = filtered.length;

      root.classList.toggle('is-brush-active', !!st.activeBrush);
      root.innerHTML = `
        <header class="gd-topbar">
          <div class="gd-topbar-filters">
            <label class="gd-sel-wrap"><span>שכבה</span>
              <select class="inp" data-chg="gdGrade" aria-label="שכבה" title="שכבה">${opt('all', 'כל השכבות', grade)}${grades.map(g => opt(g, Util.gl(g), grade)).join('')}</select>
            </label>
            <label class="gd-sel-wrap"><span>מקצוע</span>
              <select class="inp" data-chg="gdSubject" aria-label="מקצוע" title="מקצוע">${opt('all', 'כל המקצועות', st.subject)}${subjects.map(s => opt(s, s, st.subject)).join('')}</select>
            </label>
            <label class="gd-sel-wrap"><span>מורה</span>
              <select class="inp" data-chg="gdTeacher" aria-label="מורה" title="מורה">${opt('all', 'כל המורים', st.teacher)}${teachers.map(t => opt(t, t, st.teacher)).join('')}</select>
            </label>
          </div>
          <div class="gd-topbar-actions">
            <div class="gd-sort-seg" role="group" aria-label="מיון חניכים בקופסאות">
              <button type="button" class="gd-sort-btn" data-act="gdSort" data-sort="class" aria-pressed="${String(st.sort === 'class')}">לפי כיתה</button>
              <button type="button" class="gd-sort-btn" data-act="gdSort" data-sort="alpha" aria-pressed="${String(st.sort === 'alpha')}">א-ב</button>
            </div>
            <button type="button" class="gd-pill-btn" data-act="gdTidy" ${st.items.length ? '' : 'disabled'}>סדר יפה</button>
            <button type="button" class="gd-pill-btn" data-act="gdClear" ${st.items.length ? '' : 'disabled'}>נקה שולחן</button>
            <button type="button" class="gd-pill-btn is-accent" data-act="gdToggleTray" aria-expanded="${String(st.trayOpen)}">${st.trayOpen ? 'הסתר סל' : 'סל קבוצות'}</button>
          </div>
        </header>

        <section class="gd-sandbox-bar" aria-label="כלי תכנון חי (Sandbox)">
          <div class="gd-sandbox-group">
            <button type="button" class="gd-pill-btn gd-traffic-btn${st.showTraffic ? ' is-on' : ''}" data-act="gdToggleTraffic" aria-pressed="${String(st.showTraffic)}" title="הצגת צבעי הרמזור הידניים מהסדין לקריאה בלבד">
              <span class="gd-traffic-mini" aria-hidden="true"><i class="gd-tdot gd-tdot-red"></i><i class="gd-tdot gd-tdot-orange"></i><i class="gd-tdot gd-tdot-green"></i></span>
              הצג רמזור מהסדין
            </button>
            <button type="button" class="gd-pill-btn is-accent" data-act="gdOpenTempGroupForm" title="פתיחת קבוצה זמנית חדשה על השולחן">+ קבוצה זמנית</button>
          </div>

          <div class="gd-brush-bar" role="group" aria-label="מברשת צבע זמנית">
            <span class="gd-brush-title">מברשת:</span>
            ${brushBarHtml}
            <button type="button" class="gd-brush-util${st.activeBrush === 'clear' ? ' is-active' : ''}" data-act="gdSelectBrush" data-brush="clear" aria-pressed="${String(st.activeBrush === 'clear')}" title="לחיצה על חניך תנקה את צבע המברשת">נקה צבע</button>
            ${st.activeBrush ? `<button type="button" class="gd-brush-util is-off" data-act="gdSelectBrush" data-brush="off" title="כיבוי המברשת">כבוי</button>` : ''}
          </div>

          <div class="gd-sandbox-group gd-board-controls">
            <button type="button" class="gd-pill-btn" data-act="gdOpenSaveBoardForm" ${st.items.length ? '' : 'disabled'} title="שמירת תמונת מצב של השולחן">שמור שולחן</button>
            <select class="inp gd-saved-sel" data-chg="gdLoadSavedBoard" aria-label="שולחנות שמורים" title="טעינת שולחן שמור">${savedOptionsHtml}</select>
            ${activeBoard ? `<button type="button" class="gd-pill-btn is-danger-soft" data-act="gdDeleteSavedBoard" title="מחק את השולחן השמור הנבחר">מחק שמור</button>` : ''}
            <button type="button" class="gd-pill-btn" data-act="gdResetSandbox" ${hasSandboxChanges ? '' : 'disabled'} title="איפוס הזזות, קבוצות זמניות וצביעה למצב המצבת">איפוס שולחן</button>
            <button type="button" class="gd-pill-btn" data-act="gdCopyLists" ${st.items.length ? '' : 'disabled'} title="העתקת רשימות החניכים לפי קבוצות השולחן ללוח">העתק רשימות</button>
          </div>
        </section>

        ${inlineFormHtml}
        ${st.missingStudentsCount > 0 ? `<div class="gd-missing-notice" role="status">${st.missingStudentsCount} חניכים מהשולחן השמור אינם מופיעים במצבת הנוכחית והושמטו בשקט.</div>` : ''}

        <div class="gd-workspace${st.trayOpen ? '' : ' is-tray-closed'}">
          ${st.trayOpen ? `<aside class="gd-tray" aria-label="סל קבוצות">
            <div class="gd-tray-head">
              <h2>סל קבוצות</h2>
              <span class="weak-muted">${deployCount} קבוצות בסינון</span>
            </div>
            <button type="button" class="gd-deploy-btn" data-act="gdDeployAll" ${deployCount ? '' : 'disabled'}>פרוס ${deployCount} קבוצות</button>
            <div class="gd-tray-list">${trayItemsHtml || '<p class="weak-muted text-center py-4">אין קבוצות בסינון הנוכחי.</p>'}</div>
          </aside>` : ''}
          <section class="gd-canvas" aria-label="שולחן העבודה">
            ${st.items.length
              ? `<div class="gd-stage" style="min-width:${maxRight}px;min-height:${maxBottom}px;">${st.items.map(renderCard).join('')}</div>`
              : `<div class="gd-empty">
                  <div class="gd-empty-card">
                    <strong>השולחן פנוי</strong>
                    <p>בחרי מקצוע ופרסי את כל הקבוצות בלחיצה אחת, גררי קבוצות מהסל, או פתחי קבוצה זמנית לתכנון מתכונת ויום מרוכז</p>
                  </div>
                </div>`}
          </section>
        </div>`;

      bindCanvasInteractions(this, root);
      applyLiveHighlights(root, st);
    }
  };
})();
