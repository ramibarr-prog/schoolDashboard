(function () {
  'use strict';
  const E = Util.esc;
  const $ = id => document.getElementById(id);
  const PROMPT = 'הקובץ המצורף עבר הסוואת פרטים מזהים. בכל תשובה, רשימה או קובץ שתייצר במהלך השיחה הזו, שמור על קודי התלמידים במבנה [[S#########]] בדיוק כפי שהם — בלי לשנות ספרה, אות או סוגריים.';
  const { createEngine, engine, makeCleaner, newStats, translate } = AiPrivacy;
  let generation = 0;
  const state = { workbook: null, fileName: '', sheet: '', rows: [], columns: [], text: '', busy: false, status: null };
  function clearSession() {
    generation++;
    Object.assign(state, { workbook: null, fileName: '', sheet: '', rows: [], columns: [], text: '', busy: false, status: null });
    const root = document.getElementById('aiPrivacyRoot');
    if (root) root.textContent = '';
  }
  window.addEventListener('sd:cloud-signedout', clearSession);
  window.addEventListener('sd:cloud-wipe', clearSession);
  const nameKey = value => Util.norm(value).toLocaleLowerCase();
  const headerKey = value => nameKey(value).replace(/[\s."״'׳_-]/g, '');

  function headerRole(header) {
    const key = headerKey(header);
    if (/^(תז|תעודתזהות|זהות|מספרזהות|מספרתז)$/.test(key)) return 'tz';
    if (/^שםפרטי$/.test(key)) return 'first';
    if (/^שםמשפחה$/.test(key)) return 'last';
    if (/^(שם|שםמלא|שםתלמיד|שםחניך|שםהתלמיד|שםהחניך)$/.test(key)) return 'name';
    if (/(טלפון|נייד|מייל|דואל|הורה|הורים|כתובת)/.test(key) || /^(אב|אם|שםאב|שםאם|שםהאב|שםהאם)$/.test(key)) return 'private';
    return '';
  }

  function headerIndex(rows) {
    const isFilled = value => value != null && String(value).trim() !== '';
    const isKeyword = value => !!headerRole(value) || /^(כיתה|מקצוע|ממוצע)$/.test(headerKey(value));
    let bestIndex = 0, bestScore = -1;
    rows.slice(0, 15).forEach((row, index) => {
      const cells = row.filter(isFilled);
      if (!cells.length) return;
      const keywords = cells.filter(isKeyword).length;
      const next = (rows[index + 1] || []).filter(isFilled);
      const nextData = next.filter(value => !isKeyword(value)).length;
      const score = Math.min(cells.length, 12) + keywords * 6 +
        (next.length ? 5 * nextData / next.length : 0);
      if (score > bestScore) { bestScore = score; bestIndex = index; }
    });
    return bestIndex;
  }

  function detectColumns(rows, map = engine()) {
    const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
    return Array.from({ length: width }, (_, index) => {
      const title = String(rows[0]?.[index] ?? '').trim() || `עמודה ${index + 1}`;
      let role = headerRole(title);
      if (!role) {
        const values = rows.slice(1).map(row => row[index]).filter(v => v != null && String(v).trim());
        const ids = values.filter(v => (typeof v === 'number' || /^(?:[\d .-]+|[A-Za-z0-9]+)$/.test(String(v).trim())) &&
          map.tzToCode.has(Util.normId(v))).length;
        const names = values.filter(v => map.byName.has(nameKey(v))).length;
        if (values.length && ids > values.length / 2) role = 'tz';
        else if (values.length && names > values.length / 2) role = 'name';
      }
      const sample = rows.slice(1).map(row => row[index]).find(value => value != null && String(value).trim() !== '');
      return { title, role, masked: !!role, sample: sample ?? '' };
    });
  }

  function maskRows(rows, columns, map = engine()) {
    const indexOf = role => columns.findIndex(column => column.role === role);
    const tzCol = indexOf('tz'), nameCol = indexOf('name'), firstCol = indexOf('first'), lastCol = indexOf('last');
    const aliases = [];
    const records = rows.slice(1).map((row, index) => {
      if (!row.some(value => value != null && String(value).trim())) return null;
      const first = String(row[firstCol] ?? '').trim(), last = String(row[lastCol] ?? '').trim();
      const name = String(row[nameCol] ?? '').trim() || `${first} ${last}`.trim();
      const record = map.resolve(row[tzCol], name, first, last);
      if (!record) return null;
      [row[tzCol], name, first && last ? `${last} ${first}` : ''].forEach(value => {
        if (value != null && String(value).trim()) aliases.push([String(value), record.code]);
      });
      return record;
    });
    const clean = makeCleaner(map, aliases);
    const visible = columns.map((column, i) => column.masked ? -1 : i).filter(i => i >= 0);
    return [
      ['קוד חניך', ...visible.map(i => clean(columns[i].title))],
      ...rows.slice(1).map((row, i) => [records[i]?.code || '', ...visible.map(col => clean(row[col] ?? ''))])
    ];
  }

  function statusText(stats) {
    const lines = [];
    if (stats.count) lines.push(`תורגמו ${stats.count} מופעים (${stats.students.size} חניכים)`);
    if (!stats.valid) lines.push('לא נמצאו קודים במבנה [[S#########]] — ודאו שה-AI שמר עליהם בתשובה');
    if (stats.unknown.size) lines.push(`${stats.unknown.size} קודים לא זוהו ונשארו כפי שהם: ${[...stats.unknown].join(', ')}`);
    return lines.join('\n');
  }

  function translateWorkbook(workbook, map = engine()) {
    const output = XLSX.utils.book_new(), stats = newStats();
    // SheetJS serializes RTL from workbook views rather than worksheet !views.
    output.Workbook = { Views: [{ RTL: true }] };
    workbook.SheetNames.forEach(name => {
      const source = workbook.Sheets[name];
      const sheet = {};
      Object.keys(source).filter(key => /^[A-Z]+\d+$/.test(key)).forEach(key => {
        const cell = source[key];
        const value = typeof cell.v === 'string' ? translate(cell.v, map, stats).output : cell.v;
        if (value != null) sheet[key] = { t: typeof value === 'number' ? 'n' : typeof value === 'boolean' ? 'b' : 's', v: value };
      });
      if (source['!ref']) sheet['!ref'] = source['!ref'];
      sheet['!views'] = [{ rightToLeft: true }];
      XLSX.utils.book_append_sheet(output, sheet, name);
    });
    return { workbook: output, stats };
  }

  function updateText() {
    const result = translate(state.text);
    if ($('aipOutput')) $('aipOutput').textContent = result.output;
    state.status = state.text ? result.stats : null;
    updateStatus();
  }

  function updateStatus() {
    const el = $('aipStatus');
    if (!el) return;
    el.textContent = state.status ? statusText(state.status) : '';
    el.classList.toggle('aip-warning', !!state.status && (!!state.status.unknown.size || !state.status.valid));
  }

  function selectSheet(name) {
    state.sheet = name;
    const rows = XLSX.utils.sheet_to_json(state.workbook.Sheets[name], { header: 1, defval: '', raw: true });
    state.rows = rows.slice(headerIndex(rows));
    state.columns = detectColumns(state.rows);
  }

  function renderColumns() {
    const container = $('aipColumns');
    if (!container) return;
    const manualOpen = !!container.querySelector('details')?.open;
    const masked = state.columns.filter(column => column.masked).length;
    const pill = (col, i, summary) => {
      const sample = String(col.sample).trim();
      const shortSample = sample.length > 30 ? `${sample.slice(0, 30)}…` : sample;
      return `<button type="button" class="aip-pill" data-act="aipColumn" data-index="${i}" aria-pressed="${col.masked}" aria-label="${E(`${summary ? 'השארת' : 'שינוי מצב'} עמודת ${col.title}`)}">${E(col.title)}${summary && shortSample ? ` · &quot;${E(shortSample)}&quot;` : ''}${summary ? ' <span aria-hidden="true">×</span>' : ''}</button>`;
    };
    const preview = state.rows.length > 1 ? maskRows(state.rows, state.columns, engine().fork()).slice(1).find(row => row.some(value => value != null && String(value).trim())) : null;
    const previewText = preview ? preview.slice(0, 5).map(value => {
      const text = String(value ?? '');
      return text.length > 40 ? `${text.slice(0, 40)}…` : text;
    }).join(' · ') + (preview.length > 5 ? ' · …' : '') : 'אין שורת נתונים לתצוגה';
    container.innerHTML = `<p class="aip-column-title">עמודות שיזוהו ויוסרו (${masked})</p>
      <div class="aip-pills aip-selected">${state.columns.map((col, i) => col.masked ? pill(col, i, true) : '').join('') || '<span class="aip-hint">לא נבחרו עמודות להסרה</span>'}</div>
      <div class="aip-column-options"><span>שאר ${state.columns.length - masked} העמודות יישארו גלויות</span>
        <details class="aip-manual" ${manualOpen ? 'open' : ''}><summary>שינוי עמודות ידני (${state.columns.length})</summary>
          <div class="aip-pills">${state.columns.map((col, i) => pill(col, i, false)).join('')}</div>
        </details>
      </div>
      <div class="aip-preview"><span>תצוגה מקדימה של שורה ראשונה בקובץ המוסווה</span><p>${E(previewText)}</p></div>`;
    const sessionSummary = document.querySelector('.aip-session summary');
    if (sessionSummary) sessionSummary.textContent = `${AiPrivacy.sessionSize()} חניכים הוסוו זמנית בהפעלה זו`;
  }

  async function handleFile(app, mode, files) {
    if (state.busy) { app.toast('ממתינים לסיום קריאת הקובץ הנוכחי.', 'warn'); return; }
    if (!files.length) return;
    if (files.length !== 1) { app.toast('בחרו קובץ אחד בכל פעם.', 'warn'); return; }
    const file = files[0];
    if (!(mode === 'mask' ? /\.(xlsx|xls|csv)$/i : /\.(xlsx|csv)$/i).test(file.name)) {
      app.toast('סוג הקובץ אינו מתאים. בחרו קובץ Excel או CSV.', 'error'); return;
    }
    state.busy = true;
    const started = generation;
    render.call(app);
    try {
      const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      if (started !== generation) return;
      if (!workbook.SheetNames.length) throw new Error('לא נמצאו גיליונות בקובץ.');
      if (mode === 'mask') {
        state.workbook = workbook;
        state.fileName = file.name;
        selectSheet(workbook.SheetNames[0]);
      } else {
        const result = translateWorkbook(workbook);
        XLSX.writeFile(result.workbook, `${file.name.replace(/\.[^.]+$/, '')}_מתורגם.xlsx`);
        state.status = result.stats;
      }
    } catch (error) {
      if (started !== generation) return;
      console.error('AI privacy file', error);
      app.toast(`לא ניתן לעבד את הקובץ: ${error.message}`, 'error');
    } finally { if (started === generation) { state.busy = false; render.call(app); } }
  }

  function download(app) {
    try {
      if (state.rows.length < 2) throw new Error('הגיליון ריק או מכיל כותרת בלבד.');
      const rows = maskRows(state.rows, state.columns);
      const sheet = XLSX.utils.aoa_to_sheet(rows), workbook = XLSX.utils.book_new();
      workbook.Workbook = { Views: [{ RTL: true }] };
      sheet['!views'] = [{ rightToLeft: true }];
      XLSX.utils.book_append_sheet(workbook, sheet, 'מוסווה');
      XLSX.writeFile(workbook, `${state.fileName.replace(/\.[^.]+$/, '')}_מוסווה.xlsx`);
      render.call(app);
      app.toast('הקובץ המוסווה הורד. בדקו אותו לפני העלאה ל-AI.', 'ok');
    } catch (error) {
      console.error('AI privacy masking', error);
      app.toast(`ההסוואה לא הושלמה: ${error.message}`, 'error');
    }
  }

  function dropZone(mode, compact) {
    return `<div class="aip-drop${compact ? ' aip-drop-compact' : ''}" data-ai-drop="${mode}">
      <span>${compact ? 'גררו לכאן קובץ שחזר מה-AI' : 'גררו לכאן קובץ להכנה ל-AI'}</span>
      <label class="aip-file-label">בחירת קובץ<input class="aip-file" type="file" data-ai-file="${mode}" accept="${mode === 'mask' ? '.xlsx,.xls,.csv' : '.xlsx,.csv'}" ${state.busy ? 'disabled' : ''}></label>
      <small>${state.busy ? 'קוראים את הקובץ…' : compact ? 'Excel / CSV' : 'Excel / CSV · הקובץ נשאר במחשב'}</small>
    </div>`;
  }

  function render() {
    engine();
    const root = $('aiPrivacyRoot');
    if (!root) return;
    root.innerHTML = `<header class="aip-heading"><h2>🛡️ עבודה בטוחה עם AI</h2><p>מסווים כאן, עובדים עם AI, ומחזירים את השמות כאן. הכל מקומי, ללא שליחה או שמירה של הקבצים.</p></header>
      ${!Store.hasData() ? '<p class="aip-note">אפשר להתחיל גם בלי מצבת. טעינת המצבת והתחברות לענן בית הספר יאפשרו קודים קבועים בין קבצים ומחשבים.</p>' : ''}
      <div class="aip-grid" dir="rtl">
        <article class="aip-card"><h3>הכנה ל-AI</h3>${dropZone('mask', false)}
          ${state.workbook ? `<div class="aip-file-info"><span>${E(state.fileName)}</span>${state.workbook.SheetNames.length > 1 ? `<label>גיליון <select class="inp" data-ai-sheet aria-label="גיליון להסוואה">${state.workbook.SheetNames.map(name => `<option ${name === state.sheet ? 'selected' : ''}>${E(name)}</option>`).join('')}</select></label>` : ''}</div>
            <div id="aipColumns"></div>` : ''}
          <div class="aip-actions">${state.workbook ? `<button type="button" class="btn btn-primary" data-act="aipDownload" ${state.busy ? 'disabled' : ''}>הורדת קובץ מוסווה</button>` : ''}<button type="button" class="btn aip-soft" data-act="aipPrompt">העתק הנחיה ל-AI</button></div>
          <details class="aip-prompt"><summary>הצג את נוסח ההנחיה</summary><p>${E(PROMPT)}</p></details>
          <p class="aip-note">בדקו לפני שיתוף: אין להעלות אבחונים רפואיים או טקסט שמזהה תלמיד גם ללא שמו.</p>
          <details class="aip-session"><summary>${AiPrivacy.sessionSize()} חניכים הוסוו זמנית בהפעלה זו</summary><p>המיפוי הזמני נשמר רק בזיכרון. השאירו את הלשונית פתוחה עד להחזרת התשובה; רענון או סגירה ימחקו אותו.</p></details>
        </article>
        <article class="aip-card"><h3>החזרת שמות מה-AI</h3>
          <label class="aip-hint" for="aipInput">הדביקו תשובה — השמות יוחזרו מיד, בלי לשנות קודים לא מוכרים.</label>
          <textarea id="aipInput" class="aip-text" placeholder="תשובת ה-AI עם קודי החניכים…" spellcheck="false">${E(state.text)}</textarea>
          <div id="aipOutput" class="aip-output" role="region" aria-label="תשובה עם שמות אמיתיים">${E(translate(state.text).output)}</div>
          <div class="aip-actions"><button type="button" class="btn btn-primary" data-act="aipCopy">העתק עם שמות אמיתיים</button><button type="button" class="btn aip-soft" data-act="aipClear">נקה</button></div>
          ${dropZone('unmask', true)}
          <div id="aipStatus" class="aip-status" role="status" aria-live="polite"></div>
        </article>
      </div>`;
    renderColumns();
    root.oninput = event => {
      if (event.target.id !== 'aipInput') return;
      state.text = event.target.value;
      updateText();
    };
    root.onchange = event => {
      const input = event.target;
      if (input.hasAttribute('data-ai-sheet')) { selectSheet(input.value); render.call(this); }
      if (input.dataset.aiFile) {
        const files = [...input.files]; input.value = '';
        handleFile(this, input.dataset.aiFile, files);
      }
    };
    root.ondragover = event => {
      const zone = event.target.closest('[data-ai-drop]');
      if (!zone) return;
      event.preventDefault(); event.stopPropagation();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      zone.classList.add('aip-over');
    };
    root.ondragleave = event => {
      const zone = event.target.closest('[data-ai-drop]');
      if (zone && !zone.contains(event.relatedTarget)) zone.classList.remove('aip-over');
    };
    root.ondrop = event => {
      const zone = event.target.closest('[data-ai-drop]');
      if (!zone) return;
      event.preventDefault(); event.stopPropagation();
      zone.classList.remove('aip-over');
      handleFile(this, zone.dataset.aiDrop, [...(event.dataTransfer?.files || [])]);
    };
    updateStatus();
  }

  async function copy(app, text) {
    const ok = await app.copyText(text);
    app.toast(ok ? 'הועתק ללוח' : 'ההעתקה נכשלה', ok ? 'ok' : 'error');
  }

  window.AiPrivacyView = {
    render, createEngine, engine, detectColumns, maskRows, translate, translateWorkbook, statusText,
    toggleColumn(el) {
      const index = Number(el.dataset.index);
      const inManual = !!el.closest('.aip-manual');
      const column = state.columns[index];
      column.masked = !column.masked;
      renderColumns();
      const selector = inManual ? '.aip-manual' : '.aip-selected';
      document.querySelector(`${selector} [data-index="${index}"]`)?.focus();
    },
    download() { download(this); },
    copyPrompt() { return copy(this, PROMPT); },
    copyNames() { return copy(this, translate(state.text).output); },
    clear() {
      state.text = '';
      if ($('aipInput')) $('aipInput').value = '';
      updateText();
    }
  };
})();
