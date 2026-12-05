(function () {
  'use strict';

  async function init(app) {
    const open = document.getElementById('mashovInstallOpen');
    const dialog = document.getElementById('mashovInstallDialog');
    const close = document.getElementById('mashovInstallClose');
    const link = document.getElementById('mashovBookmarklet');
    const copy = document.getElementById('mashovBookmarkletCopy');
    const status = document.getElementById('mashovBookmarkletStatus');
    if (!open || !dialog || !close || !link || !copy || !status) return;

    open.addEventListener('click', () => {
      dialog.showModal();
      open.setAttribute('aria-expanded', 'true');
    });
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', event => {
      if (event.target === dialog) dialog.close();
    });
    dialog.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        dialog.close();
      }
    });
    dialog.addEventListener('close', () => {
      if (dialog.open) return;
      open.setAttribute('aria-expanded', 'false');
      open.focus();
    });

    link.addEventListener('click', event => {
      event.preventDefault();
      app.toast('יש לגרור את הכפתור אל סרגל הסימניות למעלה, או להשתמש בכפתור ההעתקה שלידו', 'info');
    });

    try {
      const response = await fetch('js/mashovBookmarklet.js', { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const source = await response.text();
      if (!source.replace(/^\s*\/\/[^\r\n]*(?:\r?\n|$)/gm, '').trim()) {
        status.textContent = 'כלי הייצוא עדיין לא הוגדר. יש להוסיף את הסקריפט המקורי לפני ההתקנה.';
        return;
      }
      const url = 'javascript:' + encodeURIComponent(source);
      link.href = url;
      link.draggable = true;
      link.removeAttribute('aria-disabled');
      copy.disabled = false;
      status.textContent = '';
      copy.addEventListener('click', async () => {
        const ok = await app.copyText(url);
        status.textContent = ok
          ? 'קוד הסימנייה הועתק. אפשר להדביק אותו בשדה הכתובת של סימנייה חדשה.'
          : 'ההעתקה נכשלה. נסו לגרור את הכפתור לסרגל הסימניות.';
      });
    } catch (error) {
      console.error('Mashov bookmarklet loading', error);
      status.textContent = 'לא ניתן לטעון את כלי הייצוא. נסו לרענן את הדף.';
    }
  }

  window.MashovBookmarkletView = { init };
})();
