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
    const qr = qrcode(0, 'L');
    qr.addData(String(text ?? ''), 'Byte');
    qr.make();
    return qr;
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

  let onKeyDown = null;

  function closeModal() {
    const existing = document.getElementById('qrShareModal');
    if (existing) existing.remove();
    if (onKeyDown) {
      document.removeEventListener('keydown', onKeyDown);
      onKeyDown = null;
    }
  }

  function openModal({ title, message, url }) {
    closeModal();
    const svg = renderSvg(buildWhatsAppUrl(message, url));

    const backdrop = document.createElement('div');
    backdrop.id = 'qrShareModal';
    backdrop.className = 'qr-modal-backdrop';
    backdrop.setAttribute('dir', 'rtl');
    backdrop.innerHTML = `<section class="qr-modal-card" role="dialog" aria-modal="true" aria-labelledby="qrModalTitle">
      <header class="qr-modal-head">
        <h3 id="qrModalTitle">${esc(title || 'שיתוף בוואטסאפ')}</h3>
        <button type="button" class="qr-modal-close" data-qr-close aria-label="סגירה">×</button>
      </header>
      <div class="qr-code-frame">${svg}</div>
      <p class="qr-modal-hint">סרקו מהטלפון לשליחה בוואטסאפ</p>
    </section>`;

    backdrop.addEventListener('click', event => {
      if (event.target === backdrop || event.target.closest('[data-qr-close]')) closeModal();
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
