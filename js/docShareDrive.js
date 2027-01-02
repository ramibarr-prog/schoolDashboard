(function (root) {
  'use strict';

  const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';
  const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
  const FOLDER_MIME = 'application/vnd.google-apps.folder';
  const GOOGLE_DOC_MIME = 'application/vnd.google-apps.document';

  let cachedToken = null;

  /**
   * Extracts a Google Drive / Google Docs fileId from any Docs/Drive URL or raw ID.
   * Returns '' if the input is invalid.
   */
  function extractFileId(input) {
    if (typeof input !== 'string') return '';
    const trimmed = input.trim();
    if (!trimmed) return '';

    // Match /document/d/<ID>, /file/d/<ID>, /spreadsheets/d/<ID>, /presentation/d/<ID>, /d/<ID>
    const pathMatch = trimmed.match(/\/(?:document|file|spreadsheets|presentation|forms|drawings)\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{10,120})(?:[/?#]|$)/i)
      || trimmed.match(/\/d\/([A-Za-z0-9_-]{10,120})(?:[/?#]|$)/i);
    if (pathMatch) return pathMatch[1];

    // Match ?id=<ID> or &id=<ID>
    const queryMatch = trimmed.match(/[?&]id=([A-Za-z0-9_-]{10,120})(?:[&#]|$)/i);
    if (queryMatch) return queryMatch[1];

    // Reject anything that looks like a URL without a recognized ID
    if (/^https?:\/\//i.test(trimmed) || /[/?&#\s]/.test(trimmed)) return '';

    // Raw Drive file ID (typically 25-60 chars; accept 15-120 safe chars)
    if (/^[A-Za-z0-9_-]{15,120}$/.test(trimmed)) return trimmed;

    return '';
  }

  function clearDriveToken() {
    cachedToken = null;
  }

  function hasValidDriveToken(oauthClientId, emailHint) {
    if (!cachedToken || !cachedToken.accessToken) return false;
    if (oauthClientId && cachedToken.clientId !== oauthClientId) return false;
    if (emailHint && cachedToken.emailHint && cachedToken.emailHint.toLowerCase() !== emailHint.toLowerCase()) return false;
    return Date.now() < cachedToken.expiresAt - 60000;
  }

  /**
   * Requests a Google Drive OAuth access token via Google Identity Services (GIS).
   * Keeps the token in memory for the current session only.
   */
  function requestDriveToken(oauthClientId, emailHint = '', { forcePrompt = false } = {}) {
    if (!oauthClientId || typeof oauthClientId !== 'string') {
      return Promise.reject(new Error('מזהה הלקוח (OAuth Client ID) של Google Drive עדיין לא הוגדר במערכת.'));
    }
    if (!forcePrompt && hasValidDriveToken(oauthClientId, emailHint)) {
      return Promise.resolve(cachedToken.accessToken);
    }

    return new Promise((resolve, reject) => {
      const oauth2 = root?.google?.accounts?.oauth2;
      if (!oauth2 || typeof oauth2.initTokenClient !== 'function') {
        reject(new Error('שירות ההתחברות של Google Drive לא נטען. נסו לרענן את הדף.'));
        return;
      }

      let settled = false;
      const client = oauth2.initTokenClient({
        client_id: oauthClientId.trim(),
        scope: DRIVE_SCOPE,
        hint: emailHint ? emailHint.trim() : undefined,
        callback: resp => {
          if (settled) return;
          settled = true;
          if (!resp || resp.error || !resp.access_token) {
            const msg = resp?.error === 'access_denied'
              ? 'הגישה ל-Google Drive בוטלה. יש לאשר גישה כדי להפיץ או לנעול קבצים.'
              : 'לא הצלחנו לקבל הרשאה ל-Google Drive. נסו שוב.';
            reject(new Error(msg));
            return;
          }
          const expiresInSec = Number(resp.expires_in) || 3500;
          cachedToken = {
            accessToken: resp.access_token,
            expiresAt: Date.now() + expiresInSec * 1000,
            clientId: oauthClientId,
            emailHint: emailHint || ''
          };
          resolve(resp.access_token);
        },
        error_callback: err => {
          if (settled) return;
          settled = true;
          const type = err?.type || '';
          const msg = type === 'popup_closed'
            ? 'חלון ההתחברות ל-Google Drive נסגר לפני האישור.'
            : type === 'popup_failed_to_open'
              ? 'הדפדפן חסם את חלון האישור של Google Drive. אפשרו חלונות קופצים ונסו שוב.'
              : 'שגיאה בחיבור ל-Google Drive.';
          reject(new Error(msg));
        }
      });

      client.requestAccessToken({ prompt: forcePrompt ? 'consent' : '' });
    });
  }

  function escapeDriveQueryString(value) {
    return String(value ?? '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  }

  function escapeDriveQuery(value) {
    return escapeDriveQueryString(value);
  }

  async function driveRequest(token, path, options = {}, { fetchImpl } = {}) {
    const fn = fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!fn) throw new Error('fetch אינו זמין בסביבה זו');

    const headers = Object.assign(
      { Authorization: `Bearer ${token}` },
      options.body ? { 'Content-Type': 'application/json' } : {},
      options.headers || {}
    );

    const url = path.startsWith('http') ? path : `${DRIVE_API_BASE}${path}`;
    const res = await fn(url, Object.assign({}, options, { headers }));
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }

    if (!res.ok) {
      const apiMsg = data?.error?.message || res.statusText || `HTTP ${res.status}`;
      const err = new Error(apiMsg);
      err.status = res.status;
      err.data = data;
      if (res.status === 401) clearDriveToken();
      throw err;
    }
    return data;
  }

  /**
   * Idempotently locates or creates nested folders inside a Shared Drive.
   * Example segments: [subject, targetLabel, `${title} (${DD.MM.YY})`]
   */
  async function ensureFolderPath(token, sharedDriveId, segments, { fetchImpl } = {}) {
    if (!sharedDriveId) throw new Error('מזהה התיקייה המשותפת (Shared Drive) חסר בהגדרות.');
    const cleanSegments = (Array.isArray(segments) ? segments : [])
      .map(s => String(s ?? '').trim().replace(/[\\/]+/g, ' - '))
      .filter(Boolean);

    let parentId = String(sharedDriveId).trim();
    let folderUrl = `https://drive.google.com/drive/folders/${parentId}`;

    for (const seg of cleanSegments) {
      const q = `name = '${escapeDriveQuery(seg)}' and mimeType = '${FOLDER_MIME}' and '${escapeDriveQuery(parentId)}' in parents and trashed = false`;
      const searchUrl = `/files?corpora=drive&driveId=${encodeURIComponent(sharedDriveId)}`
        + `&includeItemsFromAllDrives=true&supportsAllDrives=true`
        + `&fields=files(id)&pageSize=5&q=${encodeURIComponent(q)}`;

      const found = await driveRequest(token, searchUrl, { method: 'GET' }, { fetchImpl });
      if (found && Array.isArray(found.files) && found.files.length > 0) {
        parentId = found.files[0].id;
        folderUrl = `https://drive.google.com/drive/folders/${parentId}`;
      } else {
        const created = await driveRequest(
          token,
          '/files?supportsAllDrives=true&fields=id',
          {
            method: 'POST',
            body: JSON.stringify({
              name: seg,
              mimeType: FOLDER_MIME,
              parents: [parentId]
            })
          },
          { fetchImpl }
        );
        parentId = created.id;
        folderUrl = `https://drive.google.com/drive/folders/${parentId}`;
      }
    }

    return { folderId: parentId, folderUrl };
  }

  /**
   * Copies a template Google Doc into `parentFolderId` and grants anyone-with-link writer permission.
   */
  async function copyAndShareForStudent(token, templateId, parentFolderId, fileName, { fetchImpl } = {}) {
    const cleanTemplateId = extractFileId(templateId) || String(templateId || '').trim();
    if (!cleanTemplateId) throw new Error('מזהה מסמך התבנית אינו תקין.');

    const copied = await driveRequest(
      token,
      `/files/${encodeURIComponent(cleanTemplateId)}/copy?supportsAllDrives=true&fields=id,webViewLink,modifiedTime`,
      {
        method: 'POST',
        body: JSON.stringify({
          name: String(fileName || '').trim() || 'מסמך מטלה',
          parents: [parentFolderId]
        })
      },
      { fetchImpl }
    );

    const docId = copied.id;
    const perm = await driveRequest(
      token,
      `/files/${encodeURIComponent(docId)}/permissions?supportsAllDrives=true&fields=id`,
      {
        method: 'POST',
        body: JSON.stringify({
          type: 'anyone',
          role: 'writer'
        })
      },
      { fetchImpl }
    );

    return {
      docId,
      docUrl: copied.webViewLink || `https://docs.google.com/document/d/${docId}/edit`,
      permissionId: perm.id,
      modifiedTime: copied.modifiedTime || ''
    };
  }

  function isRetryableError(err) {
    const status = Number(err?.status);
    if (status === 429 || (status >= 500 && status < 600)) return true;
    if (status === 403) {
      const reason = String(err?.data?.error?.errors?.[0]?.reason || err?.reason || '');
      const msg = String(err?.message || '');
      return /rateLimitExceeded|userRateLimitExceeded/i.test(reason) || /rateLimitExceeded|userRateLimitExceeded/i.test(msg);
    }
    return false;
  }

  function defaultSleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * Sliding Worker Pool: executes `worker(item, index)` over `items` with `concurrency`
   * continuous workers pulling the next item immediately upon completion (zero batch pauses).
   * Retries HTTP 429, 5xx, and 403 rateLimitExceeded with exponential backoff + jitter.
   */
  async function runBatched(items, worker, options = {}) {
    const list = Array.isArray(items) ? items : [];
    const concurrency = Math.max(1, Math.min(Number(options.concurrency) || 7, list.length || 1));
    const maxRetries = Number.isInteger(options.maxRetries) ? options.maxRetries : 4;
    const baseDelayMs = Number.isFinite(options.baseDelayMs) ? options.baseDelayMs : 400;
    const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;
    const hasCustomSleep = typeof options.sleepImpl === 'function';
    const sleep = hasCustomSleep ? options.sleepImpl : defaultSleep;

    const succeeded = [];
    const failed = [];
    let cursor = 0;
    let completed = 0;

    async function runOne(item, index) {
      let attempt = 0;
      while (true) {
        try {
          const result = await worker(item, index);
          return { ok: true, item, index, result };
        } catch (error) {
          if (attempt < maxRetries && isRetryableError(error)) {
            const jitter = hasCustomSleep ? 0 : Math.floor(Math.random() * 140);
            const delay = baseDelayMs * Math.pow(2, attempt) + jitter;
            attempt++;
            await sleep(delay);
            continue;
          }
          return { ok: false, item, index, error };
        }
      }
    }

    async function lane() {
      while (cursor < list.length) {
        const index = cursor++;
        const item = list[index];
        const outcome = await runOne(item, index);
        completed++;
        if (outcome.ok) succeeded.push(outcome);
        else failed.push(outcome);
        if (onProgress) {
          try {
            onProgress({
              completed,
              total: list.length,
              succeeded: succeeded.length,
              failed: failed.length,
              item,
              index,
              ok: outcome.ok,
              error: outcome.ok ? null : outcome.error
            });
          } catch {
            // Never let UI progress callback break the batch
          }
        }
      }
    }

    const lanes = [];
    for (let i = 0; i < concurrency; i++) lanes.push(lane());
    await Promise.all(lanes);

    succeeded.sort((a, b) => a.index - b.index);
    failed.sort((a, b) => a.index - b.index);

    return { succeeded, failed, total: list.length };
  }

  /**
   * Batch-updates permissions of all student copies to 'reader' (locked) or 'writer' (open).
   */
  async function setAssignmentLock(token, copies, lock, options = {}) {
    const entries = Array.isArray(copies)
      ? copies
      : Object.entries(copies || {}).map(([dsKey, copy]) => Object.assign({ dsKey }, copy));

    const validEntries = entries.filter(e => e && e.docId && e.permissionId);
    const targetRole = lock ? 'reader' : 'writer';

    return runBatched(
      validEntries,
      async entry => {
        await driveRequest(
          token,
          `/files/${encodeURIComponent(entry.docId)}/permissions/${encodeURIComponent(entry.permissionId)}?supportsAllDrives=true&fields=id`,
          {
            method: 'PATCH',
            body: JSON.stringify({ role: targetRole })
          },
          { fetchImpl: options.fetchImpl }
        );
        return { dsKey: entry.dsKey || entry.sid || '', docId: entry.docId, role: targetRole };
      },
      {
        concurrency: options.concurrency || 10,
        maxRetries: options.maxRetries,
        baseDelayMs: options.baseDelayMs,
        onProgress: options.onProgress,
        sleepImpl: options.sleepImpl
      }
    );
  }

  /**
   * Moves an assignment folder (and all student copies inside it) to Google Drive Trash
   * via PATCH { trashed: true } (never permanent DELETE).
   * - HTTP 404 is treated as alreadyGone: true so orphaned Firestore records can be cleaned up.
   * - HTTP 403 throws a friendly Hebrew error so Firestore is NOT deleted silently.
   */
  async function trashFolder(token, folderId, { fetchImpl } = {}) {
    const cleanId = String(folderId ?? '').trim();
    if (!cleanId) return { trashed: false, alreadyGone: true };
    try {
      await driveRequest(
        token,
        `/files/${encodeURIComponent(cleanId)}?supportsAllDrives=true`,
        {
          method: 'PATCH',
          body: JSON.stringify({ trashed: true })
        },
        { fetchImpl }
      );
      return { trashed: true, alreadyGone: false };
    } catch (err) {
      if (Number(err?.status) === 404) {
        return { trashed: false, alreadyGone: true };
      }
      if (Number(err?.status) === 403) {
        const forbidden = new Error('אין לך הרשאה להעביר את תיקיית המטלה לאשפה ב-Google Drive. המטלה לא נמחקה כדי שלא תישאר תיקייה יתומה בדרייב.');
        forbidden.status = 403;
        throw forbidden;
      }
      throw err;
    }
  }

  /**
   * Lists non-trashed files inside an assignment folder in a single Drive API request
   * (paginating only if the folder exceeds 200 items).
   */
  async function listFolderFiles(token, folderId, { fetchImpl } = {}) {
    const cleanId = String(folderId ?? '').trim();
    if (!cleanId) return [];

    const q = `'${escapeDriveQuery(cleanId)}' in parents and trashed = false`;
    const allFiles = [];
    let pageToken = '';

    do {
      const url = `/files?supportsAllDrives=true&includeItemsFromAllDrives=true`
        + `&pageSize=200`
        + `&fields=${encodeURIComponent('nextPageToken,files(id,name,createdTime,modifiedTime,webViewLink)')}`
        + `&q=${encodeURIComponent(q)}`
        + (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '');
      const data = await driveRequest(token, url, { method: 'GET' }, { fetchImpl });
      if (data && Array.isArray(data.files)) {
        for (const f of data.files) allFiles.push(f);
      }
      pageToken = data && data.nextPageToken ? String(data.nextPageToken) : '';
    } while (pageToken);

    return allFiles;
  }

  /**
   * Fetches basic metadata (id, name, mimeType) for a Google Drive file.
   */
  async function fetchDocMetadata(token, docId, { fetchImpl } = {}) {
    const cleanId = extractFileId(docId) || String(docId ?? '').trim();
    if (!cleanId) {
      const err = new Error('מזהה המסמך אינו תקין.');
      err.status = 400;
      throw err;
    }
    const url = `/files/${encodeURIComponent(cleanId)}?fields=id,name,mimeType&supportsAllDrives=true`;
    const data = await driveRequest(token, url, { method: 'GET' }, { fetchImpl });
    return {
      id: data?.id || cleanId,
      name: data?.name || '',
      mimeType: data?.mimeType || ''
    };
  }

  /**
   * Lists the teacher's most recently modified Google Docs (with optional name search).
   */
  async function listRecentGoogleDocs(token, { query = '', pageSize = 15, fetchImpl } = {}) {
    const safePageSize = Math.max(1, Math.min(50, Number(pageSize) || 15));
    const trimmed = String(query ?? '').trim();
    let q = `mimeType = '${GOOGLE_DOC_MIME}' and trashed = false`;
    if (trimmed) {
      q += ` and name contains '${escapeDriveQueryString(trimmed)}'`;
    }
    const url = `/files?supportsAllDrives=true&includeItemsFromAllDrives=true`
      + `&orderBy=${encodeURIComponent('modifiedTime desc')}`
      + `&pageSize=${safePageSize}`
      + `&fields=${encodeURIComponent('files(id,name,modifiedTime,webViewLink)')}`
      + `&q=${encodeURIComponent(q)}`;
    const data = await driveRequest(token, url, { method: 'GET' }, { fetchImpl });
    return Array.isArray(data?.files) ? data.files : [];
  }

  function formatDriveErrorMessage(err, fallback = 'אירעה שגיאה בתקשורת עם Google Drive. נסו שוב.') {
    const status = Number(err?.status);
    if (status === 401) {
      return 'פג תוקף החיבור ל-Google Drive. לחצו על "חיבור לדרייב" ונסו שוב.';
    }
    if (status === 404 || (status === 403 && !isRetryableError(err))) {
      return "אין גישה למסמך — אם הוא בדרייב הפרטי, שנו בו את השיתוף ל'כל מי שקיבל את הקישור' ולחצו 'בדוק שוב'";
    }
    return (err && err.message) ? err.message : fallback;
  }

  const api = {
    DRIVE_SCOPE,
    GOOGLE_DOC_MIME,
    extractFileId,
    escapeDriveQueryString,
    requestDriveToken,
    clearDriveToken,
    hasValidDriveToken,
    ensureFolderPath,
    copyAndShareForStudent,
    fetchDocMetadata,
    listRecentGoogleDocs,
    listFolderFiles,
    formatDriveErrorMessage,
    runBatched,
    setAssignmentLock,
    trashFolder
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.DocShareDrive = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
