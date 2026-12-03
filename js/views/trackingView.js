(function () {
  'use strict';
  const E = Util.esc;
  const labels = { all: 'הכל', red: 'אדום', orange: 'כתום', green: 'ירוק', none: 'ללא סימון' };
  const date = value => new Date(value).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' });
  const natural = (a, b) => String(a).localeCompare(String(b), 'he', { numeric: true });
  const classOrder = (a, b) => natural(a.classKey, b.classKey) || natural(a.name, b.name);
  const roster = () => [...Store.trainees.values()].filter(t => t.inRoster === true);
  const option = (value, label, selected) => `<option value="${E(value)}"${value === selected ? ' selected' : ''}>${E(label)}</option>`;
  const placeholder = 'הוסף עדכון תפעולי (שיחה, תיאום, משימה) — ללא מידע רפואי או רגשי...';
  const input = tz => `<input class="tracking-input" data-tracking-input="${E(tz)}" maxlength="2000" aria-label="עדכון מעקב חדש" placeholder="${E(placeholder)}">`;
  const note = (n, tz) => `<article class="tracking-note"><p>${E(n.text)}</p><small>${E(date(n.createdAt))} · ${E(n.author)}</small>
    <button type="button" class="tracking-delete" data-tracking-delete="${E(n.id)}" data-tz="${E(tz)}" aria-label="מחיקת הערה">מחיקה</button></article>`;
  const history = (tz, notes) => notes.length ? notes.map(n => note(n, tz)).join('') : '<p class="tracking-muted">טרם נוספו עדכוני צוות.</p>';
  const traffic = tz => {
    const record = Tracking.get(tz);
    const tip = record.statusUpdatedAt ? `${date(record.statusUpdatedAt)} · ${record.statusUpdatedBy}` : 'ללא סימון ידני';
    return `<div class="tracking-lights" role="group" aria-label="רמזור ידני" title="${E(tip)}">${['red', 'orange', 'green'].map(color =>
      `<button type="button" class="tracking-light tracking-${color}" data-tracking-status="${color}" data-tz="${E(tz)}"
        aria-label="${labels[color]}${record.status === color ? ' — לחיצה לאיפוס' : ''}" aria-pressed="${record.status === color}"></button>`).join('')}</div>
      <span class="tracking-status-print">${E(labels[record.status || 'none'])}</span>`;
  };
  const notesCell = (tz, compact) => {
    const notes = Tracking.notes(tz), last = notes[notes.length - 1];
    if (compact) return `<details class="tracking-pop" data-tracking-details="pop:${E(tz)}">
      <summary title="${E(last ? `${last.text} · ${last.author} · ${date(last.createdAt)}` : 'הוספת עדכון')}">✎ <span>${notes.length}</span><span class="sr-only">הערות צוות</span></summary>
      <div class="tracking-pop-body">${history(tz, notes)}${input(tz)}</div></details>`;
    return `${last ? note(last, tz) : '<span class="tracking-muted">טרם נוספו עדכונים</span>'}
      ${notes.length > 1 ? `<details data-tracking-details="history:${E(tz)}"><summary>${notes.length - 1} עדכונים קודמים</summary>${history(tz, notes.slice(0, -1))}</details>` : ''}
      ${input(tz)}`;
  };
  // Keep unsent text and open histories stable when another record changes.
  function preserve(host, render) {
    if (!host) return render();
    const controlKey = el => {
      const surface = el.closest('[data-tracking-profile]') ? 'profile' : 'list';
      if (el.dataset.trackingInput) return `${surface}:input:${el.dataset.trackingInput}`;
      if (el.dataset.trackingField) return `field:${el.dataset.trackingField}`;
      if (el.dataset.trackingStatus) return `${surface}:status:${el.dataset.tz}:${el.dataset.trackingStatus}`;
      if (el.dataset.trackingFilter) return `filter:${el.dataset.trackingFilter}`;
      return '';
    };
    const drafts = new Map([...host.querySelectorAll('[data-tracking-input]')].map(el => [controlKey(el), el.value]));
    const opened = new Set([...host.querySelectorAll('[data-tracking-details][open]')].map(el => el.dataset.trackingDetails));
    const active = document.activeElement;
    const focus = active && host.contains(active) && controlKey(active) ? {
      key: controlKey(active),
      start: active.selectionStart, end: active.selectionEnd
    } : null;
    const scroll = host.querySelector('.tracking-scroll'), scrollLeft = scroll?.scrollLeft, scrollTop = scroll?.scrollTop;
    render();
    host.querySelectorAll('[data-tracking-input]').forEach(el => { if (drafts.has(controlKey(el))) el.value = drafts.get(controlKey(el)); });
    host.querySelectorAll('[data-tracking-details]').forEach(el => { el.open = opened.has(el.dataset.trackingDetails); });
    const next = focus && [...host.querySelectorAll('[data-tracking-input], [data-tracking-field], [data-tracking-status], [data-tracking-filter]')].find(el => controlKey(el) === focus.key);
    if (next) { next.focus({ preventScroll: true }); if (next.type === 'text' || next.type === 'search') next.setSelectionRange(focus.start, focus.end); }
    const nextScroll = host.querySelector('.tracking-scroll');
    if (nextScroll && scroll) { nextScroll.scrollLeft = scrollLeft; nextScroll.scrollTop = scrollTop; }
  }
  const replace = (host, html) => preserve(host, () => { host.innerHTML = html; });
  window.TrackingView = {
    traffic, notesCell, preserve,
    profileMarkup(t) {
      return `<section class="card tracking-profile" data-tracking-profile="${E(t.tz)}" aria-label="מעקב ורמזור">
        ${this.profileBody(t.tz)}</section>`;
    },
    profileBody(tz) {
      return `<header class="tracking-profile-head"><h3>מעקב ורמזור</h3>${traffic(tz)}</header>
        ${Tracking.error ? `<p role="alert">${E(Tracking.error)}</p>` : ''}
        <div class="tracking-journal">${history(tz, Tracking.notes(tz))}</div>${input(tz)}`;
    },
    model(app) {
      const st = app.state.tracking, filters = app.state.filters, all = roster();
      const scoped = all.filter(t => (filters.grade === 'all' || t.gradeKey === filters.grade) &&
        (filters.cls === 'all' || t.classKey === filters.cls) && (!st.query || t.name.toLocaleLowerCase().includes(st.query.trim().toLocaleLowerCase())));
      const counts = { all: scoped.length, red: 0, orange: 0, green: 0, none: 0 };
      scoped.forEach(t => counts[Tracking.get(t.tz).status || 'none']++);
      const rank = { red: 0, orange: 1, green: 2, none: 3 };
      const students = scoped.filter(t => st.status === 'all' || (Tracking.get(t.tz).status || 'none') === st.status).sort((a, b) =>
        (st.sort === 'status' ? rank[Tracking.get(a.tz).status || 'none'] - rank[Tracking.get(b.tz).status || 'none'] : 0) || classOrder(a, b));
      const grades = SadinView.trackingRows(scoped);
      const byId = new Map(grades.map(row => [row.t.tz, row]));
      const subjects = [...new Set(grades.flatMap(row => [...row.subjects].filter(([, s]) => s.avg != null).map(([name]) => name)))].sort(natural);
      const known = new Set(all.map(t => Tracking.idKey(t.tz)));
      const unmatched = Object.keys(Tracking.data).filter(id => !known.has(id) && (Tracking.get(id).status !== null || Tracking.notes(id).length));
      return { counts, students, byId, subjects, unmatched, all };
    },
    render(app) {
      const host = document.getElementById('trackingRoot');
      if (!host) return;
      const st = app.state.tracking, f = app.state.filters, m = this.model(app);
      const classes = [...new Set(m.all.filter(t => f.grade === 'all' || t.gradeKey === f.grade).map(t => t.classKey))].sort(natural);
      const sheet = st.sheet && m.subjects.length > 0;
      const body = m.students.map(t => {
        const row = m.byId.get(t.tz);
        return `<tr><td class="tracking-pin tracking-pin-light">${traffic(t.tz)}</td>
          <td class="tracking-pin tracking-pin-name"><button type="button" class="tracking-name" data-act="openProfile" data-tz="${E(t.tz)}">${E(t.name)}</button>
            <small>${E(Config.classLabel(t.classKey))}</small>${row?.failing ? `<span class="tracking-fail">${row.failing} נכשלים בשוטף</span>` : ''}</td>
          <td class="${sheet ? 'tracking-pin tracking-pin-notes' : 'tracking-notes-wide'}">${notesCell(t.tz, sheet)}</td>
          ${sheet ? m.subjects.map(name => `<td class="tracking-grade">${SadinView.subjectCell(row?.subjects.get(name), t)}</td>`).join('') : ''}</tr>`;
      }).join('');
      replace(host, `<header class="tracking-heading"><div><h2>מעקב ורמזור</h2><p class="tracking-muted">סימון צוות ידני בלבד · ציוני המשוב מוצגים לעזר ואינם משנים את הרמזור</p></div>
        <button type="button" class="btn btn-ghost" data-tracking-print>הדפסת רשימת מעקב</button></header>
        ${Tracking.error ? `<p role="alert">${E(Tracking.error)}</p>` : ''}
        <div class="tracking-controls">
          <label>שכבה<select data-tracking-field="grade">${option('all', 'כל השכבות', f.grade)}${Util.GRADE_KEYS.map(g => option(g, Util.gl(g), f.grade)).join('')}</select></label>
          <label>כיתת אם<select data-tracking-field="cls">${option('all', 'כל הכיתות', f.cls)}${classes.map(c => option(c, Config.classLabel(c), f.cls)).join('')}</select></label>
          <label class="tracking-search">חיפוש חניך<input type="search" data-tracking-field="query" value="${E(st.query)}" placeholder="חיפוש לפי שם חניך..."></label>
          <label>מיון<select data-tracking-field="sort">${option('class', 'כיתה ושם', st.sort)}${option('status', 'רמזור', st.sort)}</select></label>
          <label class="tracking-sheet-toggle"><input type="checkbox" data-tracking-field="sheet"${st.sheet ? ' checked' : ''}> שלוף סדין ציונים</label>
        </div>
        <div class="tracking-filters" role="group" aria-label="סינון רמזור">${Object.entries(labels).map(([key, label]) =>
          `<button type="button" data-tracking-filter="${key}" aria-pressed="${st.status === key}" class="tracking-filter tracking-${key}">${label} <span>${m.counts[key]}</span></button>`).join('')}</div>
        ${st.sheet && !sheet ? '<p class="tracking-muted" role="status">אין עדיין נתוני ציונים שוטפים לשכבה/כיתה שנבחרו. המעקב זמין כרגיל.</p>' : ''}
        <div class="tracking-scroll${sheet ? ' tracking-sheet-open' : ''}"><table class="tracking-table"><thead><tr>
          <th class="tracking-pin tracking-pin-light">רמזור</th><th class="tracking-pin tracking-pin-name">חניך וכיתה</th>
          <th class="${sheet ? 'tracking-pin tracking-pin-notes' : ''}">מעקב והערות</th>${sheet ? m.subjects.map(name => `<th>${E(name)}</th>`).join('') : ''}
          </tr></thead><tbody>${body || `<tr><td colspan="${3 + (sheet ? m.subjects.length : 0)}" class="tracking-muted">אין חניכים בסינון הנוכחי.</td></tr>`}</tbody></table></div>
        ${m.unmatched.length ? `<details class="tracking-unmatched"><summary>חניכים עם מעקב שאינם במצבת הנוכחית (${m.unmatched.length})</summary>
          ${m.unmatched.map(id => `<section><h3>ת״ז ${E(id)}</h3>${traffic(id)}${notesCell(id, false)}</section>`).join('')}</details>` : ''}`);
      this.positionPopovers();
    },
    refresh(app) {
      app.dirty.add('tracking'); app.dirty.add('profile');
      if (app.state.tab === 'tracking') { this.render(app); app.dirty.delete('tracking'); }
      document.querySelectorAll('[data-tracking-profile]').forEach(host => replace(host, this.profileBody(host.dataset.trackingProfile)));
    },
    positionPopovers() {
      document.querySelectorAll('.tracking-pop[open]').forEach(pop => {
        const anchor = pop.querySelector('summary').getBoundingClientRect(), body = pop.querySelector('.tracking-pop-body');
        const width = document.documentElement.clientWidth;
        body.style.right = `${Math.max(16, Math.min(width - body.offsetWidth - 16, width - anchor.right))}px`;
        body.style.top = `${Math.max(16, Math.min(window.innerHeight - body.offsetHeight - 16, anchor.bottom + 6))}px`;
      });
    },
    print(app) {
      const m = this.model(app), f = app.state.filters, old = document.getElementById('trackingPrint');
      if (old) old.remove();
      const host = document.createElement('div');
      host.id = 'trackingPrint'; host.dir = 'rtl';
      host.innerHTML = `<h1>מעקב ורמזור — ישיבת צוות</h1><p>${E(new Date().toLocaleDateString('he-IL'))} · שכבה: ${E(f.grade === 'all' ? 'הכל' : Util.gl(f.grade))} · כיתה: ${E(f.cls === 'all' ? 'הכל' : Config.classLabel(f.cls))} · ${E(labels[app.state.tracking.status])} · ${m.students.length} חניכים${app.state.tracking.query ? ` · חיפוש: ${E(app.state.tracking.query)}` : ''}</p>
        <table><thead><tr><th>רמזור</th><th>חניך וכיתה</th><th>עדכוני צוות</th></tr></thead><tbody>${m.students.map(t =>
          `<tr><td>${E(labels[Tracking.get(t.tz).status || 'none'])}</td><td>${E(t.name)} · ${E(Config.classLabel(t.classKey))}</td>
          <td>${Tracking.notes(t.tz).map(n => `<p>${E(n.text)}<br><small>${E(date(n.createdAt))} · ${E(n.author)}</small></p>`).join('')}</td></tr>`).join('')}</tbody></table>`;
      document.body.appendChild(host); document.body.classList.add('tracking-printing');
      window.addEventListener('afterprint', () => { document.body.classList.remove('tracking-printing'); host.remove(); }, { once: true });
      window.print();
    },
    bind(app) {
      window.addEventListener('sd:tracking', () => this.refresh(app));
      document.addEventListener('keydown', e => {
        if (e.key === 'Escape') document.querySelectorAll('.tracking-pop[open]').forEach(pop => { pop.open = false; pop.querySelector('summary').focus(); });
        if (e.key !== 'Enter' || e.isComposing || !e.target.matches('[data-tracking-input]')) return;
        e.preventDefault();
        const el = e.target, text = el.value;
        try {
          if (!app.requireEdit()) return;
          el.value = '';
          Tracking.addNote(el.dataset.trackingInput, text);
        } catch (error) {
          const current = [...document.querySelectorAll('[data-tracking-input]')].find(n => n.dataset.trackingInput === el.dataset.trackingInput);
          if (current) current.value = text;
          app.toast(error.message, 'error');
        }
      });
      document.addEventListener('click', e => {
        const el = e.target.closest('[data-tracking-status], [data-tracking-delete], [data-tracking-filter], [data-tracking-print]');
        if (!el) return;
        try {
          if (el.hasAttribute('data-tracking-filter')) { app.state.tracking.status = el.dataset.trackingFilter; this.render(app); }
          else if (el.hasAttribute('data-tracking-print')) this.print(app);
          else {
            if (!app.requireEdit()) return;
            if (el.dataset.trackingStatus) Tracking.setStatus(el.dataset.tz, Tracking.get(el.dataset.tz).status === el.dataset.trackingStatus ? null : el.dataset.trackingStatus);
            else if (confirm('למחוק את עדכון הצוות?')) Tracking.deleteNote(el.dataset.tz, el.dataset.trackingDelete);
          }
        } catch (error) { app.toast(error.message, 'error'); }
      });
      const filter = e => {
        const el = e.target, field = el.dataset.trackingField;
        if (!field || (e.type === 'input') !== (field === 'query')) return;
        if (field === 'grade' || field === 'cls') {
          app.state.filters[field] = el.value;
          if (field === 'grade') app.state.filters.cls = 'all';
          app.syncFilters(); app.invalidateAll();
        } else {
          app.state.tracking[field] = field === 'sheet' ? el.checked : el.value;
          this.render(app);
        }
      };
      document.addEventListener('input', filter); document.addEventListener('change', filter);
      document.addEventListener('toggle', e => { if (e.target.matches('.tracking-pop')) this.positionPopovers(); }, true);
      document.addEventListener('scroll', () => this.positionPopovers(), true);
      window.addEventListener('resize', () => this.positionPopovers());
    }
  };
})();
