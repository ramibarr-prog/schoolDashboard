/* =====================================================================
   groupDeskView.js – מסך "שולחן קבוצות": שולחן עבודה אינטראקטיבי חופשי
   בסגנון Borderless Soft UI להשוואת קבוצות לימוד, פריסה בקליק, גרירה,
   שינוי גודל והארה צולבת שקטה של חניכים וכיתות אם.
   ===================================================================== */
(function () {
  'use strict';
  const E = Util.esc;
  const $ = id => document.getElementById(id);
  const natural = (a, b) => String(a).localeCompare(String(b), 'he', { numeric: true });
  const STORAGE_KEY = 'schoolDashboard.groupDesk.v1';
  const DEFAULT_W = 286;
  const DEFAULT_H = 340;
  const MIN_W = 228;
  const MIN_H = 190;
  const GAP = 18;
  const PAD = 18;

  function loadPersisted() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      const items = Array.isArray(parsed.items) ? parsed.items.filter(it =>
        it && typeof it.id === 'string' && Number.isFinite(it.x) && Number.isFinite(it.y) &&
        Number.isFinite(it.w) && Number.isFinite(it.h)
      ).map((it, idx) => ({
        id: it.id,
        x: Math.max(0, Math.round(it.x)),
        y: Math.max(0, Math.round(it.y)),
        w: Math.max(MIN_W, Math.round(it.w)),
        h: Math.max(MIN_H, Math.round(it.h)),
        z: Number.isFinite(it.z) ? Math.round(it.z) : idx + 2
      })) : [];
      return {
        items,
        sort: parsed.sort === 'alpha' ? 'alpha' : 'class',
        trayOpen: parsed.trayOpen !== false
      };
    } catch (e) {
      return null;
    }
  }

  function savePersisted(st) {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
        items: st.items.map(({ id, x, y, w, h, z }) => ({ id, x, y, w, h, z })),
        sort: st.sort,
        trayOpen: st.trayOpen
      }));
    } catch (e) { /* שמירה מקומית שקטה בלבד */ }
  }

  function ensureLoaded(app) {
    const st = app.state.groupDesk;
    if (st.loaded) return st;
    st.loaded = true;
    const saved = loadPersisted();
    if (saved) {
      st.items = saved.items;
      st.sort = saved.sort;
      st.trayOpen = saved.trayOpen;
      st.nextZ = Math.max(10, ...st.items.map(it => it.z || 1)) + 1;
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

    /* דאבל-קליק על שורת חניך פותח כרטיס 360° */
    root.addEventListener('dblclick', e => {
      const row = e.target.closest && e.target.closest('.gd-stu-row');
      if (row && row.dataset.tz) app.openProfile(row.dataset.tz, row);
    });

    /* גרירה ישירה מסל הקבוצות אל השולחן */
    root.addEventListener('dragstart', e => {
      const item = e.target.closest && e.target.closest('.gd-tray-item[data-group-id]');
      if (!item || !e.dataTransfer) return;
      e.dataTransfer.setData('text/plain', item.dataset.groupId);
      e.dataTransfer.effectAllowed = 'copyMove';
      item.classList.add('is-dragging');
    });
    root.addEventListener('dragend', e => {
      const item = e.target.closest && e.target.closest('.gd-tray-item');
      if (item) item.classList.remove('is-dragging');
      const canvas = root.querySelector('.gd-canvas');
      if (canvas) canvas.classList.remove('is-drop-over');
    });
    root.addEventListener('dragover', e => {
      const canvas = e.target.closest && e.target.closest('.gd-canvas');
      if (!canvas) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      canvas.classList.add('is-drop-over');
    });
    root.addEventListener('dragleave', e => {
      const canvas = e.target.closest && e.target.closest('.gd-canvas');
      if (canvas && (!e.relatedTarget || !canvas.contains(e.relatedTarget))) canvas.classList.remove('is-drop-over');
    });
    root.addEventListener('drop', e => {
      const canvas = e.target.closest && e.target.closest('.gd-canvas');
      if (!canvas || !e.dataTransfer) return;
      e.preventDefault();
      canvas.classList.remove('is-drop-over');
      const gid = e.dataTransfer.getData('text/plain');
      if (!gid) return;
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

  window.GroupDeskView = {
    placeGroupAt(groupId, x, y) {
      const st = ensureLoaded(this);
      const existing = st.items.find(it => it.id === groupId);
      if (existing) {
        existing.x = x; existing.y = y; existing.z = ++st.nextZ;
      } else {
        st.items.push({ id: groupId, x, y, w: DEFAULT_W, h: DEFAULT_H, z: ++st.nextZ });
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
        st.items.push({ id: groupId, x: pos.x, y: pos.y, w: DEFAULT_W, h: DEFAULT_H, z: ++st.nextZ });
      }
      savePersisted(st);
      this.dirty.add('groupDesk');
      this.showTab('groupDesk');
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
      st.hlTz = null;
      st.hlClass = null;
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
          st.items.push({ id: g.groupId, x: PAD, y: PAD, w: DEFAULT_W, h: DEFAULT_H, z: ++st.nextZ });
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
      st.items.push({ id: gid, x: pos.x, y: pos.y, w: DEFAULT_W, h: DEFAULT_H, z: ++st.nextZ });
      savePersisted(st);
      GroupDeskView.renderGroupDeskPanel.call(this);
    },

    gdRemoveCard(el) {
      const gid = el.dataset.groupId;
      const st = ensureLoaded(this);
      st.items = st.items.filter(it => it.id !== gid);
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
      /* ניקוי שקט של קבוצות שכבר אינן קיימות בקובץ הקבוצות הנוכחי */
      const validItems = st.items.filter(it => byId.has(it.id));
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
        const g = byId.get(it.id);
        if (!g) return '';
        const classPills = g.classes.map(c => {
          const active = st.hlClass === c.classKey;
          return `<button type="button" class="gd-cls-pill${active ? ' is-active' : ''}" data-act="gdToggleClassHl" data-class="${E(c.classKey)}" aria-pressed="${String(active)}">${E(Config.classLabel(c.classKey))} <strong>${c.n}</strong></button>`;
        }).join('');

        let listHtml = '';
        if (st.sort === 'alpha') {
          const members = [...g.members].sort((a, b) => a.t.name.localeCompare(b.t.name, 'he'));
          listHtml = members.map(m => {
            const clsLbl = Config.classLabel(m.t.classKey);
            return `<li class="gd-stu-row" data-tz="${E(m.t.tz)}" data-class="${E(m.t.classKey)}">
              <button type="button" class="gd-stu-name" data-act="gdPickStudent" data-tz="${E(m.t.tz)}">${E(m.t.name)}</button>
              <span class="gd-stu-end">
                <button type="button" class="gd-stu-cls" data-act="gdToggleClassHl" data-class="${E(m.t.classKey)}" title="האר את כל חניכי ${E(clsLbl)} בשולחן">${E(clsLbl)}</button>
                <button type="button" class="gd-stu-360" data-act="openProfile" data-tz="${E(m.t.tz)}" title="פתח כרטיס 360°" aria-label="פתח כרטיס 360° של ${E(m.t.name)}">↗</button>
              </span>
            </li>`;
          }).join('');
        } else {
          const rooms = new Map();
          [...g.members]
            .sort((a, b) => Util.ord(a.t.gradeKey) - Util.ord(b.t.gradeKey) || natural(Config.classLabel(a.t.classKey), Config.classLabel(b.t.classKey)) || a.t.name.localeCompare(b.t.name, 'he'))
            .forEach(m => {
              if (!rooms.has(m.t.classKey)) rooms.set(m.t.classKey, []);
              rooms.get(m.t.classKey).push(m);
            });
          listHtml = [...rooms.entries()].map(([clsKey, members]) => {
            const clsLbl = Config.classLabel(clsKey);
            const sep = rooms.size > 1 ? `<li class="gd-room-sep"><button type="button" class="gd-room-sep-btn" data-act="gdToggleClassHl" data-class="${E(clsKey)}">${E(clsLbl)} (${members.length})</button></li>` : '';
            const rows = members.map(m => `<li class="gd-stu-row" data-tz="${E(m.t.tz)}" data-class="${E(m.t.classKey)}">
              <button type="button" class="gd-stu-name" data-act="gdPickStudent" data-tz="${E(m.t.tz)}">${E(m.t.name)}</button>
              <span class="gd-stu-end">
                <button type="button" class="gd-stu-cls" data-act="gdToggleClassHl" data-class="${E(m.t.classKey)}" title="האר את כל חניכי ${E(clsLbl)} בשולחן">${E(clsLbl)}</button>
                <button type="button" class="gd-stu-360" data-act="openProfile" data-tz="${E(m.t.tz)}" title="פתח כרטיס 360°" aria-label="פתח כרטיס 360° של ${E(m.t.name)}">↗</button>
              </span>
            </li>`).join('');
            return sep + rows;
          }).join('');
        }

        return `<article class="gd-card" data-group-id="${E(g.groupId)}" style="left:${it.x}px;top:${it.y}px;width:${it.w}px;height:${it.h}px;z-index:${it.z};">
          <header class="gd-card-head" title="גרירה להזזת הקופסה">
            <div class="gd-card-head-main">
              <div class="gd-card-title-row">
                <strong class="gd-card-title">${E(g.subject)} · ${E(g.teacher || 'ללא מורה')}</strong>
                <span class="gd-card-count">${g.total}</span>
              </div>
              <span class="gd-card-sub">קבוצה [${E(g.groupId)}]</span>
            </div>
            <button type="button" class="gd-card-close" data-act="gdRemoveCard" data-group-id="${E(g.groupId)}" aria-label="הסר קבוצה מהשולחן" title="הסר מהשולחן">×</button>
          </header>
          ${classPills ? `<div class="gd-card-classes" role="group" aria-label="התפלגות כיתות אם">${classPills}</div>` : ''}
          <ul class="gd-card-body">${listHtml || '<li class="gd-empty-row">אין חניכים בקבוצה</li>'}</ul>
          <span class="gd-resize-handle" aria-hidden="true" title="גרירה לשינוי גודל"></span>
        </article>`;
      };

      const maxRight = Math.max(0, ...st.items.map(it => it.x + it.w + PAD));
      const maxBottom = Math.max(520, ...st.items.map(it => it.y + it.h + PAD));
      const deployCount = filtered.length;

      root.innerHTML = `
        <header class="gd-topbar">
          <div class="gd-topbar-filters">
            <label class="gd-sel-wrap"><span>שכבה</span>
              <select class="inp" data-chg="gdGrade" aria-label="שכבה">${opt('all', 'כל השכבות', grade)}${grades.map(g => opt(g, Util.gl(g), grade)).join('')}</select>
            </label>
            <label class="gd-sel-wrap"><span>מקצוע</span>
              <select class="inp" data-chg="gdSubject" aria-label="מקצוע">${opt('all', 'כל המקצועות', st.subject)}${subjects.map(s => opt(s, s, st.subject)).join('')}</select>
            </label>
            <label class="gd-sel-wrap"><span>מורה</span>
              <select class="inp" data-chg="gdTeacher" aria-label="מורה">${opt('all', 'כל המורים', st.teacher)}${teachers.map(t => opt(t, t, st.teacher)).join('')}</select>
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
                    <p>בחרי מקצוע ופרסי את כל הקבוצות בלחיצה אחת, או גררי קבוצות בודדות מהסל מימין</p>
                  </div>
                </div>`}
          </section>
        </div>`;

      bindCanvasInteractions(this, root);
      applyLiveHighlights(root, st);
    }
  };
})();
