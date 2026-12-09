window.QrShare = (() => {
  'use strict';

  const esc = value => String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  function buildWhatsAppUrl(message, url) {
    const cleanMessage = String(message ?? '').trim();
    const cleanUrl = String(url ?? '').trim();
    const text = cleanMessage && cleanUrl ? `${cleanMessage}\n${cleanUrl}` : (cleanMessage || cleanUrl);
    return `https://wa.me/?text=${encodeURIComponent(text)}`;
  }

  function makeQr(text) {
    if (typeof qrcode !== 'function') throw new Error('ספריית QR אינה זמינה');
    if (qrcode.stringToBytesFuncs && qrcode.stringToBytesFuncs['UTF-8']) {
      qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
    }
    for (const ecc of ['M', 'L']) {
      try {
        const qr = qrcode(0, ecc);
        qr.addData(String(text ?? ''), 'Byte');
        qr.make();
        return qr;
      } catch (err) {
        if (ecc === 'L') throw err;
      }
    }
  }

  function renderSvg(text) {
    const qr = makeQr(text);
    const count = qr.getModuleCount();
    const margin = 4;
    const size = count + margin * 2;
    const paths = [];
    for (let row = 0; row < count; row++) {
      let col = 0;
      while (col < count) {
        if (!qr.isDark(row, col)) { col++; continue; }
        let run = 1;
        while (col + run < count && qr.isDark(row, col + run)) run++;
        paths.push(`M${col + margin},${row + margin}h${run}v1h-${run}z`);
        col += run;
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="קוד QR לשיתוף בוואטסאפ"><rect width="${size}" height="${size}" fill="#ffffff"/><path d="${paths.join('')}" fill="#000000"/></svg>`;
  }

  function closeModal() {
    const existing = document.getElementById('qrShareModal');
    if (existing) existing.remove();
    if (onKeyDown) {
      document.removeEventListener('keydown', onKeyDown);
      onKeyDown = null;
    }
  }

  let onKeyDown = null;

  function openModal({ title, subtitle = '', message, url }) {
    closeModal();
    const fullText = `${String(message ?? '').trim()}\n${String(url ?? '').trim()}`.trim();
    const waUrl = buildWhatsAppUrl(message, url);
    const svg = renderSvg(waUrl);

    const backdrop = document.createElement('div');
    backdrop.id = 'qrShareModal';
    backdrop.className = 'qr-modal-backdrop';
    backdrop.setAttribute('dir', 'rtl');
    backdrop.innerHTML = `<section class="qr-modal-card" role="dialog" aria-modal="true" aria-labelledby="qrModalTitle">
      <header class="qr-modal-head">
        <div>
          <h3 id="qrModalTitle">${esc(title || 'שיתוף בוואטסאפ')}</h3>
          ${subtitle ? `<p class="qr-modal-sub">${esc(subtitle)}</p>` : ''}
        </div>
        <button type="button" class="qr-modal-close" data-qr-close aria-label="סגירה">×</button>
      </header>
      <div class="qr-code-frame">${svg}</div>
      <p class="qr-modal-hint">סרקו עם מצלמת הטלפון — הוואטסאפ ייפתח עם ההודעה והקישור מוכנים לשליחה</p>
      <div class="qr-modal-preview" aria-label="תצוגה מקדימה של ההודעה">${esc(fullText)}</div>
      <p class="qr-modal-status" role="status" aria-live="polite"></p>
      <footer class="qr-modal-actions">
        <button type="button" class="qr-btn-secondary" data-qr-copy>העתק הודעה + קישור</button>
        <a class="qr-btn-secondary" href="${esc(waUrl)}" target="_blank" rel="noopener noreferrer">פתח בוואטסאפ במחשב</a>
      </footer>
    </section>`;

    backdrop.addEventListener('click', event => {
      if (event.target === backdrop || event.target.closest('[data-qr-close]')) {
        closeModal();
        return;
      }
      if (event.target.closest('[data-qr-copy]')) {
        navigator.clipboard?.writeText(fullText).then(() => {
          const status = backdrop.querySelector('.qr-modal-status');
          if (status) status.textContent = 'ההודעה והקישור הועתקו ללוח';
          if (typeof App !== 'undefined' && typeof App.toast === 'function') {
            App.toast('ההודעה והקישור הועתקו ללוח', 'ok');
          }
        }).catch(() => {
          const status = backdrop.querySelector('.qr-modal-status');
          if (status) status.textContent = 'לא ניתן להעתיק ללוח';
        });
      }
    });

    onKeyDown = event => {
      if (event.key === 'Escape') closeModal();
    };
    document.addEventListener('keydown', onKeyDown);
    document.body.appendChild(backdrop);
    backdrop.querySelector('[data-qr-close]')?.focus();
  }

  return { buildWhatsAppUrl, renderSvg, openModal, closeModal };
})();
