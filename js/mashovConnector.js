(function () {
  'use strict';

  if (location.origin !== 'https://web.mashov.info') return;
  if (window.__mshvBotRunning) {
    window.postMessage({ type: 'SD_MASHOV_CONNECTOR', kind: 'error', message: 'הסנכרון האוטומטי כבר רץ ברקע. המתינו לסיומו ונסו שוב.' }, location.origin);
    return;
  }
  window.__mshvBotRunning = true;
  var dashboard = 'https://ramibarr-prog.github.io/schoolDashboard/';
  var files = [];
  var names = ['סדין_י.xlsx', 'סדין_יא.xlsx', 'סדין_יב.xlsx', 'קבוצות_יב.xlsx', 'קבוצות_יא.xlsx', 'קבוצות_י.xlsx', 'מצבת_י_יא_יב.xlsx'];
  var stop = false;
  var box = document.createElement('div');
  box.dir = 'rtl';
  box.style.cssText = 'position:fixed;bottom:18px;left:18px;z-index:999999;background:rgb(20,83,45);color:white;padding:12px 16px;border-radius:12px;font-family:sans-serif;font-size:14px;box-shadow:0 8px 24px rgba(0,0,0,.28);display:flex;flex-direction:column;align-items:flex-start;gap:10px;max-width:380px';
  var title = document.createElement('strong');
  title.textContent = 'לוח הבקרה הפדגוגי · סנכרון מהמשו"ב';
  var lbl = document.createElement('span');
  lbl.textContent = 'מתחיל ייצוא 7 קבצים...';
  var btn = document.createElement('button');
  btn.textContent = 'עצור';
  btn.style.cssText = 'background:rgb(220,38,38);color:white;border:none;border-radius:8px;padding:4px 10px;cursor:pointer;font-weight:bold';
  btn.onclick = function () { stop = true; setStatus('עוצר...'); };
  box.appendChild(title); box.appendChild(lbl); box.appendChild(btn); document.body.appendChild(box);

  function report(kind, message, resultFiles) {
    window.postMessage({ type: 'SD_MASHOV_CONNECTOR', kind: kind, message: message, files: resultFiles }, location.origin);
  }
  function setStatus(message) {
    lbl.textContent = message;
    report('progress', message);
  }
  function onCancel(event) {
    if (event.source === window && event.origin === location.origin && event.data &&
        event.data.type === 'SD_MASHOV_CANCEL') stop = true;
  }
  window.addEventListener('message', onCancel);
  function cleanup(msg, isErr) {
    window.removeEventListener('message', onCancel);
    window.__mshvBotRunning = false;
    lbl.textContent = msg;
    if (isErr) box.style.background = 'rgb(153,27,27)';
    btn.textContent = 'סגור';
    btn.style.background = 'rgb(75,85,99)';
    btn.onclick = function () { box.remove(); };
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function curPath() { try { return decodeURIComponent(location.pathname); } catch (e) { return location.pathname; } }
  function norm(s) { return (s || '').replace(/\s+/g, ' ').trim(); }
  function txt(el) { if (!el) return ''; return norm(el.innerText) || norm(el.getAttribute('aria-label')) || norm(el.getAttribute('title')) || norm(el.textContent); }
  function isVis(el) { return !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length)); }
  function findEl(sel, target, root, exact) {
    var list = (root || document).querySelectorAll(sel);
    for (var i = 0; i < list.length; i++) {
      if (!isVis(list[i])) continue;
      var t = txt(list[i]);
      if (exact ? t === target : t.indexOf(target) !== -1) return list[i];
    }
    return null;
  }
  function fireClick(el) {
    if (!el) return;
    var target = el.querySelector('.mat-mdc-select-trigger') || el;
    try { window.focus(); } catch (e) {}
    try { target.focus(); } catch (e) {}
    ['mousedown', 'mouseup', 'click'].forEach(function (type) { target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window })); });
  }
  function waitFor(fn, msg, timeout) {
    timeout = timeout || 30000;
    report('progress', lbl.textContent);
    var start = Date.now();
    return new Promise(function (resolve, reject) {
      (function tick() {
        if (stop) return reject(new Error('התהליך נעצר ידנית'));
        var res;
        try { res = fn(); } catch (error) { return reject(error); }
        if (res) return resolve(res);
        if (Date.now() - start > timeout) return reject(new Error('פג הזמן: ' + msg));
        setTimeout(tick, 250);
      })();
    });
  }
  function clickUntil(triggerFn, checkFn, msg, timeout) {
    timeout = timeout || 30000;
    report('progress', lbl.textContent);
    var start = Date.now(), lastTry = 0;
    return new Promise(function (resolve, reject) {
      (function tick() {
        if (stop) return reject(new Error('התהליך נעצר ידנית'));
        var res;
        try { res = checkFn(); } catch (error) { return reject(error); }
        if (res) return resolve(res);
        var now = Date.now();
        if (now - start > timeout) return reject(new Error('פג הזמן: ' + msg));
        if (now - lastTry > 850) {
          lastTry = now;
          try { var el = triggerFn(); if (el) fireClick(el); } catch (error) { return reject(error); }
        }
        setTimeout(tick, 200);
      })();
    });
  }
  function waitReady() {
    return waitFor(function () {
      var spins = document.querySelectorAll('mat-spinner,mat-progress-bar,.mat-mdc-progress-spinner');
      for (var i = 0; i < spins.length; i++) if (isVis(spins[i])) return null;
      var b = findEl('button', 'ייצוא לאקסל', document, false);
      if (!b || b.disabled || b.getAttribute('aria-disabled') === 'true') return null;
      return b;
    }, 'הטבלה או כפתור הייצוא לא נטענו', 35000);
  }
  async function exportCurrent(stepText) {
    setStatus(stepText + ' (ממתין לטעינה...)');
    var b = await waitReady();
    await sleep(1300);
    if (stop) throw new Error('התהליך נעצר ידנית');
    setStatus(stepText + ' (קולט...)');
    var create = URL.createObjectURL, click = HTMLAnchorElement.prototype.click, dispatch = EventTarget.prototype.dispatchEvent;
    var captured = null, blocked = false, urls = new Set();
    try {
      URL.createObjectURL = function (blob) {
        var url = create.apply(this, arguments);
        if (blob instanceof Blob && blob.size > 0 && /spreadsheetml/i.test(blob.type)) {
          captured = blob;
          urls.add(url);
        }
        return url;
      };
      function isDownload(anchor) { return anchor && anchor.tagName === 'A' && anchor.hasAttribute('download'); }
      function blockDownload(anchor) {
        if (!isDownload(anchor)) return false;
        if (urls.has(anchor.href)) blocked = true;
        return true;
      }
      HTMLAnchorElement.prototype.click = function () {
        if (blockDownload(this)) return;
        return click.apply(this, arguments);
      };
      EventTarget.prototype.dispatchEvent = function (event) {
        if (event.type === 'click' && blockDownload(this)) return true;
        return dispatch.apply(this, arguments);
      };
      for (var attempt = 0; attempt < 2; attempt++) {
        b.click();
        var started = Date.now();
        while (!captured || !blocked) {
          if (stop) throw new Error('התהליך נעצר ידנית');
          if (Date.now() - started >= 40000) break;
          await sleep(250);
        }
        if (captured && blocked) break;
        if (captured) throw new Error(stepText + ': קובץ האקסל התקבל אך לא אותרה הורדה שניתן לחסום.');
        if (attempt === 0) setStatus(stepText + ' (לא התקבל קובץ, מנסה שוב...)');
        else throw new Error(stepText + ': לא התקבל קובץ אקסל לאחר שני ניסיונות. ייתכן ששרת משו״ב אינו זמין.');
      }
      var buffer, readError, readComplete = false;
      captured.arrayBuffer().then(function (value) { buffer = value; readComplete = true; }, function (error) { readError = error; readComplete = true; });
      await waitFor(function () { return readComplete; }, stepText + ': קריאת קובץ האקסל', 40000);
      if (readError) throw readError;
      files.push({ name: names[files.length], buffer: buffer });
    } finally {
      URL.createObjectURL = create;
      HTMLAnchorElement.prototype.click = click;
      EventTarget.prototype.dispatchEvent = dispatch;
      urls.forEach(function (url) { URL.revokeObjectURL(url); });
    }
  }
  async function selectAllClassInScope(scope) {
    var selects = scope.querySelectorAll('mat-select');
    var classSel = selects.length > 1 ? selects[1] : selects[0];
    if (classSel && txt(classSel).indexOf('כל השכבה') === -1) {
      var allOpt = await clickUntil(function () {
        var s = scope.querySelectorAll('mat-select'), c = s.length > 1 ? s[1] : s[0];
        return (c && c.getAttribute('aria-disabled') !== 'true') ? c : null;
      }, function () { return findEl('mat-option', 'כל השכבה', document, true); }, 'אפשרות כל השכבה');
      allOpt.click(); await sleep(350);
    }
    var radios = scope.querySelectorAll('input[type="radio"]');
    if (radios.length && !radios[0].checked) { radios[0].click(); await sleep(250); }
  }
  function findConfirmDialog() {
    var panes = document.querySelectorAll('mat-dialog-container,.cdk-overlay-pane');
    for (var i = 0; i < panes.length; i++) if (isVis(panes[i]) && findEl('button', 'אישור', panes[i], true)) return panes[i];
    return null;
  }
  async function switchGrade(grade) {
    setStatus('מחליף לשכבה ' + grade + '...');
    var dlg = findConfirmDialog();
    if (!dlg) dlg = await clickUntil(function () { return findEl('button', 'החלפה', document, true); }, findConfirmDialog, 'חלון החלפת שכבה');
    var gOpt = await clickUntil(function () {
      var d = findConfirmDialog(); if (!d) return null;
      var s = d.querySelectorAll('mat-select'); return s.length ? s[0] : null;
    }, function () { return findEl('mat-option', grade, document, true); }, 'בחירת שכבה ' + grade);
    gOpt.click(); await sleep(450);
    dlg = findConfirmDialog() || dlg;
    await selectAllClassInScope(dlg);
    var ok = await waitFor(function () {
      var d = findConfirmDialog(), b = d ? findEl('button', 'אישור', d, true) : null;
      return (b && !b.disabled && b.getAttribute('aria-disabled') !== 'true') ? b : null;
    }, 'כפתור אישור זמין');
    ok.click();
    await waitFor(function () { return curPath().indexOf('/motherClass/' + grade + '/') !== -1; }, 'מעבר לשכבה ' + grade);
    await sleep(800);
  }
  async function openMenuExact(menuText, itemText) {
    var item = findEl('a,button', itemText, document, true);
    if (!item) {
      var menu = await waitFor(function () { return findEl('a,button', menuText, document, true); }, 'תפריט ' + menuText);
      fireClick(menu);
      try { item = await waitFor(function () { return findEl('a,button', itemText, document, true); }, itemText, 4000); }
      catch (e) { fireClick(menu); item = await waitFor(function () { return findEl('a,button', itemText, document, true); }, itemText, 10000); }
    }
    fireClick(item);
  }
  function addResultButtons() {
    var send = document.createElement('button'), download = document.createElement('button');
    send.textContent = 'טען 7 קבצים ללוח הבקרה ←';
    download.textContent = 'הורד חבילת סנכרון (.sdpack)';
    [send, download].forEach(function (el) {
      el.style.cssText = 'background:white;color:#14532d;border:0;border-radius:8px;padding:7px 10px;cursor:pointer;font-weight:bold';
      box.appendChild(el);
    });
    send.onclick = function () {
      var target, timer;
      function onMessage(event) {
        if (event.origin !== 'https://ramibarr-prog.github.io' || event.source !== target || !event.data) return;
        if (event.data.type === 'SD_SYNC_READY') {
          target.postMessage({ type: 'SD_SYNC_PAYLOAD', files: files }, 'https://ramibarr-prog.github.io');
        } else if (event.data.type === 'SD_SYNC_RECEIVED') {
          clearTimeout(timer);
          window.removeEventListener('message', onMessage);
          lbl.textContent = 'הקבצים הועברו ללוח הבקרה. המשיכו בקליטה שם.';
        }
      }
      window.addEventListener('message', onMessage);
      target = window.open(dashboard + '#mashov-sync', '_blank');
      if (!target) {
        window.removeEventListener('message', onMessage);
        lbl.textContent = 'פתיחת לוח הבקרה נחסמה. אפשרו חלונות קופצים או הורידו חבילת סנכרון.';
        return;
      }
      lbl.textContent = 'ממתין לאישור מלוח הבקרה...';
      timer = setTimeout(function () {
        window.removeEventListener('message', onMessage);
        lbl.textContent = 'לא התקבל אישור מלוח הבקרה. נסו שוב או הורידו חבילת סנכרון.';
      }, 4000);
    };
    download.onclick = function () {
      try {
        var packed = files.map(function (file) {
          var bytes = new Uint8Array(file.buffer), chunks = [];
          for (var i = 0; i < bytes.length; i += 32768) chunks.push(String.fromCharCode.apply(null, bytes.subarray(i, i + 32768)));
          return { name: file.name, data: btoa(chunks.join('')) };
        });
        var url = URL.createObjectURL(new Blob([JSON.stringify({ format: 'sdpack-v1', files: packed })], { type: 'application/json' }));
        var a = document.createElement('a');
        a.href = url; a.download = 'mashov-sync.sdpack'; a.click();
        setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      } catch (error) {
        console.error('sdpack', error);
        lbl.textContent = 'יצירת חבילת הסנכרון נכשלה: ' + error.message;
      }
    };
  }
  (async function run() {
    try {
      if (curPath().indexOf('/motherClass/') === -1) {
        setStatus('נכנס ליומן מחנך...');
        var mc = await waitFor(function () { return findEl('a,button', 'יומן מחנך', document, true) || findEl('a,button', 'יומן מחנך', document, false); }, 'קישור ליומן מחנך');
        fireClick(mc);
        await waitFor(function () { return curPath().indexOf('/motherClass/') !== -1; }, 'מסך יומן מחנך');
        await sleep(600);
      }
      if (curPath().indexOf('/motherClass/selectClass') !== -1) {
        setStatus('בוחר שכבה י (כל השכבה)...');
        var optY = await clickUntil(function () { return document.querySelector('mat-select'); }, function () { return findEl('mat-option', 'י', document, true); }, 'בחירת שכבה י');
        optY.click(); await sleep(350); await selectAllClassInScope(document);
        var go = await waitFor(function () { var b = findEl('button', 'עבור ליומן המחנך', document, true); return (b && !b.disabled && b.getAttribute('aria-disabled') !== 'true') ? b : null; }, 'כפתור עבור ליומן המחנך');
        go.click();
        await waitFor(function () { return curPath().indexOf('/motherClass/י/') !== -1; }, 'כניסה לשכבה י');
        await sleep(600);
      }
      if (curPath().indexOf('/grades/gradesSheet') === -1) {
        setStatus('פותח ציונים שוטפים - סדין...');
        await openMenuExact('ציונים', 'ציונים שוטפים - סדין');
        await waitFor(function () { return curPath().indexOf('/grades/gradesSheet') !== -1; }, 'מסך סדין');
        await sleep(600);
      }
      if (curPath().indexOf('/motherClass/י/') === -1) await switchGrade('י');
      await exportCurrent('1/7: סדין שכבה י');
      await switchGrade('יא'); await exportCurrent('2/7: סדין שכבה יא');
      await switchGrade('יב'); await exportCurrent('3/7: סדין שכבה יב');
      setStatus('עובר לקבוצות לימוד...');
      await openMenuExact('מידע כללי', 'קבוצות לימוד');
      await waitFor(function () { return curPath().indexOf('/generalInformation/classGroups') !== -1; }, 'מסך קבוצות לימוד');
      await sleep(600);
      await exportCurrent('4/7: קבוצות שכבה יב');
      await switchGrade('יא'); await exportCurrent('5/7: קבוצות שכבה יא');
      await switchGrade('י'); await exportCurrent('6/7: קבוצות שכבה י');
      setStatus('עובר לרשימות שמיות (מצבת)...');
      await openMenuExact('כלים בית ספריים', 'רשימות שמיות');
      await waitFor(function () { return curPath().indexOf('/studentsList') !== -1; }, 'מסך רשימות שמיות');
      await sleep(800);
      var grades = ['שכבה י', 'שכבה יא', 'שכבה יב'];
      for (var i = 0; i < grades.length; i++) {
        setStatus('7/7: בוחר ' + grades[i] + ' למצבת...');
        var opt = await clickUntil(function () {
          var inp = document.querySelector('input.mat-mdc-chip-input,input[placeholder*="חיפוש רשימה"]');
          if (inp) { inp.dispatchEvent(new Event('focusin', { bubbles: true })); inp.dispatchEvent(new Event('input', { bubbles: true })); }
          return inp;
        }, function () { return findEl('mat-option', grades[i], document, true); }, grades[i]);
        opt.click(); await sleep(500);
      }
      await exportCurrent('7/7: מצבת (י + יא + יב)');
      cleanup('7 הקבצים מוכנים להעברה.', false);
      addResultButtons();
      report('complete', 'מעביר את שבעת הקבצים ללוח הבקרה...', files);
    } catch (err) {
      var message = 'נעצר: ' + (err && err.message ? err.message : err);
      cleanup(message, true);
      report('error', message);
    }
  })();
})();
