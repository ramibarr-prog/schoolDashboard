(function () {
  'use strict';
  const E = Util.esc;
  const state = { open: false, choice: 'none', tab: null, history: [], controller: null, generation: 0, focus: null, app: null, sent: null, previewTimer: null, contexts: new Map() };
  const root = () => document.getElementById('ai-assistant-root');
  const blocked = () => !!document.querySelector('#modal-root [role="dialog"], #mappingModal:not(.hidden), .cloud-dialog:not([hidden]), #cloudAccessDialog:not([hidden]), .bg-drawer, #groups-student-map:not(.hidden), #hrClassPopover:not(.hidden)');
  function close(restore = true) {
    if (!state.open) return;
    state.open = false;
    root().querySelector('.aia-popup').hidden = true;
    root().querySelector('.aia-launch').setAttribute('aria-expanded', 'false');
    if (restore && state.focus && state.focus.isConnected) state.focus.focus();
  }
  function clear() {
    state.generation++;
    if (state.controller) state.controller.abort();
    state.controller = null;
    state.history = [];
    state.sent = null;
    state.choice = 'none';
    state.tab = null;
    clearTimeout(state.previewTimer);
    state.contexts.clear();
    const el = root();
    if (!el) return;
    close(false);
    el.querySelector('textarea').value = '';
    el.querySelector('.aia-answer').textContent = '';
    el.querySelector('.aia-actions').hidden = true;
    el.querySelector('.aia-error').textContent = '';
    el.querySelector('.aia-preview').textContent = '';
    el.querySelector('.aia-send').disabled = false;
  }
  function context() {
    if (state.choice === 'none') return '';
    const st = state.app.state;
    const key = JSON.stringify([st.tab, state.choice, Store.version, Config.rev, CloudSync.passcode(),
      typeof BagrutEngine === 'undefined' ? null : BagrutEngine.decoratorVersion,
      AiPrivacy.engine().codeToName.size, st.filters, st.sim, st.bagrut, st.bagrutScope, st.profileTz,
      st.anomalyCategoryFilter, st.anomalySubject, st.showRoutineDuplicates, st.sadin]);
    if (!state.contexts.has(key)) {
      if (state.contexts.size >= 12) state.contexts.delete(state.contexts.keys().next().value);
      state.contexts.set(key, AiContext.build(state.app, state.choice));
    }
    return state.contexts.get(key);
  }
  function preview() {
    const el = root();
    if (!el || !state.open || !el.querySelector('details').open) return;
    try {
      const question = AiPrivacy.maskFreeText(el.querySelector('textarea').value);
      el.querySelector('.aia-preview').textContent = `הקשר:\n${context() || 'ללא הקשר'}\n\nשאלה:\n${question}`;
    } catch (error) {
      el.querySelector('.aia-preview').textContent = 'לא ניתן להכין את ההקשר כרגע.';
    }
  }
  function choices() {
    if (!state.open) return;
    const tab = state.app.state.tab, options = AiContext.options(tab);
    if (state.tab !== tab) { state.tab = tab; state.choice = options[0]?.[0] || 'none'; }
    else if (state.choice !== 'none' && !options.some(item => item[0] === state.choice)) state.choice = options[0]?.[0] || 'none';
    root().querySelector('.aia-choices').innerHTML = [['none', 'ללא הקשר'], ...options]
      .map(([id, label]) => `<button type="button" data-choice="${E(id)}" aria-pressed="${state.choice === id}">${E(label)}</button>`).join('');
    if (root().querySelector('details').open) schedulePreview();
  }
  function schedulePreview() {
    clearTimeout(state.previewTimer);
    state.previewTimer = setTimeout(preview, 250);
  }
  function open() {
    if (blocked()) return;
    state.focus = document.activeElement;
    state.open = true;
    state.tab = null;
    const el = root();
    el.querySelector('.aia-popup').hidden = false;
    el.querySelector('.aia-launch').setAttribute('aria-expanded', 'true');
    choices();
    el.querySelector('textarea').focus();
  }
  function renderAnswer(text) {
    const translated = AiPrivacy.translateDisplay(text);
    return E(translated).replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>').replace(/\n/g, '<br>');
  }
  async function send() {
    const el = root(), input = el.querySelector('textarea');
    if (state.controller) return;
    const roster = Config.getRosterEntry();
    if (!CloudSync.passcode() || !Store.hasData() || !roster || !Array.isArray(roster.data) || !roster.data.length) {
      el.querySelector('.aia-error').textContent = 'יש להתחבר לענן ולטעון מצבת חניכים לפני השליחה.';
      return;
    }
    const raw = input.value.trim();
    if (!raw || raw.length > 2000) {
      el.querySelector('.aia-error').textContent = 'יש לכתוב שאלה באורך של עד 2,000 תווים.';
      return;
    }
    let question, ctx;
    try { question = AiPrivacy.maskFreeText(raw); ctx = context(); }
    catch (error) { el.querySelector('.aia-error').textContent = 'לא ניתן להכין את ההקשר. נסו שוב.'; return; }
    if (question.length > 2000 || ctx.length > 2500) {
      el.querySelector('.aia-error').textContent = 'השאלה או ההקשר ארוכים מדי לאחר ההסוואה.';
      return;
    }
    state.sent = { question, context: ctx };
    el.querySelector('.aia-preview').textContent = `הקשר:\n${ctx || 'ללא הקשר'}\n\nשאלה:\n${question}`;
    el.querySelector('.aia-error').textContent = '';
    el.querySelector('.aia-answer').textContent = 'חושבים על התשובה…';
    el.querySelector('.aia-actions').hidden = true;
    el.querySelector('.aia-send').disabled = true;
    const controller = new AbortController(), generation = state.generation;
    state.controller = controller;
    try {
      const answer = await CloudSync.askAi({ question, context: ctx }, { signal: controller.signal });
      if (generation !== state.generation) return;
      const maskedAnswer = AiPrivacy.maskFreeText(answer);
      state.history.push({ question, context: ctx, answer: maskedAnswer });
      el.querySelector('.aia-answer').innerHTML = renderAnswer(maskedAnswer);
      el.querySelector('.aia-actions').hidden = false;
    } catch (error) {
      if (generation !== state.generation) return;
      el.querySelector('.aia-answer').textContent = '';
      el.querySelector('.aia-error').textContent = error.name === 'AbortError' ? 'הבקשה בוטלה או שהזמן להמתנה הסתיים.' : error.message;
    } finally {
      if (generation === state.generation) { state.controller = null; el.querySelector('.aia-send').disabled = false; }
    }
  }
  async function copy(kind) {
    const last = state.history[state.history.length - 1];
    if (!last) return;
    const short = text => {
      if (text.length <= 1200) return text;
      let cut = text.slice(0, 1200);
      if (cut.lastIndexOf('[[') > cut.lastIndexOf(']]')) cut = cut.slice(0, cut.lastIndexOf('[['));
      return cut + '… [קוצר]';
    };
    const recent = state.history.slice(-3);
    const summary = `${state.history.length > recent.length ? 'השיחה קוצרה: מוצגות שלוש השאלות האחרונות.\n\n' : ''}` +
      recent.map(turn => `הקשר:\n${short(turn.context || 'ללא הקשר')}\nשאלה:\n${short(turn.question)}\nתשובה:\n${short(turn.answer)}`).join('\n\n');
    const text = kind === 'answer' ? AiPrivacy.translateDisplay(last.answer).trim() : AiPrivacy.maskFreeText(summary);
    const ok = await state.app.copyText(text);
    state.app.toast(ok ? 'הועתק ללוח' : 'ההעתקה נכשלה', ok ? 'ok' : 'error');
  }
  function init(app) {
    const el = root();
    if (!el) return;
    state.app = app;
    el.innerHTML = `<button type="button" class="aia-launch" aria-expanded="false" aria-controls="aia-popup">✦ שאל AI</button>
      <section id="aia-popup" class="aia-popup" role="dialog" aria-modal="false" aria-labelledby="aia-title" hidden>
        <header><h2 id="aia-title">שאל AI</h2><button type="button" class="aia-close" aria-label="סגירה">✕</button></header>
        <p class="aia-hint">נשלח מוסווה ללא שמות ות.ז מהמצבת. בדקו שאין פרטים מזהים אחרים או מידע רפואי.</p>
        <div class="aia-choices" role="group" aria-label="בחירת הקשר"></div>
        <details><summary>צפה במה שנשלח (מוסווה)</summary><pre class="aia-preview"></pre></details>
        <div class="aia-answer" role="status" aria-live="polite"></div><p class="aia-error" role="alert"></p>
        <div class="aia-actions" hidden><button type="button" data-copy="summary">סכם והעבר לצ'אט חיצוני (מוסווה)</button><button type="button" data-copy="answer">העתק תשובה</button></div>
        <form><label class="sr-only" for="aia-question">השאלה שלך</label><textarea id="aia-question" maxlength="2000" rows="2" placeholder="מה תרצי לשאול?"></textarea><button type="submit" class="aia-send">שליחה</button></form>
      </section>`;
    el.addEventListener('click', event => {
      const target = event.target.closest('button');
      if (!target) return;
      if (target.classList.contains('aia-launch')) state.open ? close() : open();
      else if (target.classList.contains('aia-close')) close();
      else if (target.dataset.choice) { state.choice = target.dataset.choice; choices(); }
      else if (target.dataset.copy) copy(target.dataset.copy);
    });
    el.querySelector('form').addEventListener('submit', event => { event.preventDefault(); send(); });
    el.querySelector('textarea').addEventListener('input', () => {
      if (el.querySelector('details').open) schedulePreview();
    });
    el.querySelector('details').addEventListener('toggle', () => {
      clearTimeout(state.previewTimer);
      if (el.querySelector('details').open) preview();
    });
    document.addEventListener('pointerdown', event => { if (state.open && !el.contains(event.target)) close(); }, true);
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && state.open) { event.preventDefault(); event.stopImmediatePropagation(); close(); return; }
      // FEATURE-HIDDEN (v1): כפתור וחלונית "שאל AI" מוסתרים זמנית מהתצוגה עד להבשלת הפיצ'ר — הקוד נשמר להפעלה עתידית.
      if (el.hidden || el.classList.contains('feature-hidden-ai')) return;
      const target = event.target;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' &&
          !/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) && !target.isContentEditable && !blocked()) {
        event.preventDefault(); state.open ? close() : open();
      }
    }, true);
    const observer = new MutationObserver(() => {
      const hide = blocked();
      el.classList.toggle('aia-obscured', hide);
      if (hide) close(false);
    });
    [document.body, document.getElementById('modal-root'), document.getElementById('panel-bagrut')]
      .filter(Boolean).forEach(node => observer.observe(node, { childList: true }));
    document.querySelectorAll('#mappingModal, .cloud-dialog, #cloudAccessDialog, #groups-student-map, #hrClassPopover')
      .forEach(node => observer.observe(node, { attributes: true, attributeFilter: ['hidden', 'class'] }));
    window.addEventListener('sd:cloud-signedout', clear);
    window.addEventListener('sd:cloud-wipe', clear);
    el.classList.toggle('aia-obscured', blocked());
  }
  window.AiAssistantView = { init, choices };
})();
