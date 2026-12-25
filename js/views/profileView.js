(function () {
  'use strict';
  const E = Util.esc;
  const $ = id => document.getElementById(id);
  const setHtml = (id, html) => { const el = $(id); if (el) el.innerHTML = html; return el; };
  const setText = (id, text) => { const el = $(id); if (el) el.textContent = text; };
  const RECENT_KEY = 'sd.profile.recent.v1';
  const RECENT_MAX = 6;
  const MAIN_TABS = ['current', 'bagrut', 'groups', 'accommodations'];
  const passingScore = (score, subject) => SignalEngine.isPassingScore(score, { social: Util.norm(subject) === Util.norm('מעורבות חברתית') });
  function formatDisplayDate(raw) {
    const s = String(raw == null ? '' : raw).trim();
    if (!s) return '—';
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|T)/);
    return m ? `${m[3]}.${m[2]}.${m[1]}` : s;
  }
  function dateMarkup(raw) {
    const formatted = formatDisplayDate(raw);
    return formatted === '—' ? '—' : `<span class="p360-date" dir="ltr">${E(formatted)}</span>`;
  }
  const detailKey = el => el.dataset.p360Sec ? `section:${el.dataset.p360Sec}` :
    el.dataset.p360Detail ? `detail:${el.dataset.p360Detail}` :
      el.dataset.trackingDetails ? `tracking:${el.dataset.trackingDetails}` : '';

  function readRecentTzs() {
    try {
      const raw = localStorage.getItem(RECENT_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter(x => typeof x === 'string' && x.trim()) : [];
    } catch { return []; }
  }

  function recordRecentTz(tz) {
    if (!tz || typeof Store === 'undefined' || !Store.trainees || !Store.trainees.has(tz)) return;
    try {
      const next = [tz, ...readRecentTzs().filter(x => x !== tz)].slice(0, RECENT_MAX);
      localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {}
  }

  function rememberProfileSections(state, body) {
    const sheet = body && body.querySelector('[data-profile-tz]');
    if (!sheet || sheet.dataset.profileTz !== state.profile.sectionsTz) return;
    body.querySelectorAll('details').forEach(el => {
      const key = detailKey(el);
      if (key) state.profile.openSections[key] = el.open;
    });
  }

  function selectProfileTab(scope, id) {
    const body = $('profBody');
    if (!body) return;
    body.querySelectorAll(`[data-profile-tabs="${scope}"] [role="tab"]`).forEach(el => {
      const selected = el.dataset.sub === id;
      el.setAttribute('aria-selected', String(selected));
      el.setAttribute('aria-pressed', String(selected));
    });
    body.querySelectorAll(`[data-profile-panel="${scope}"]`).forEach(el => { el.hidden = el.dataset.sub !== id; });
  }

  function matchStudent(t, query, classFilter) {
    if (classFilter && classFilter !== 'all' && t.classKey !== classFilter) return false;
    const q = Util.norm(query || '');
    if (!q) return true;
    const name = Util.norm(t.name || '');
    const tz = String(t.tz || '');
    const cls = Util.norm(Config.classLabel(t.classKey) || t.classKey || '');
    return name.includes(q) || tz.includes(q) || cls.includes(q);
  }

  function bindQuickSwitcher(app) {
    const input = $('profQuickInput'), listEl = $('profQuickList');
    if (!input || !listEl || input._p360Bound) return;
    input._p360Bound = true;
    let activeIdx = -1;
    let matches = [];

    const close = () => {
      listEl.hidden = true;
      listEl.innerHTML = '';
      input.setAttribute('aria-expanded', 'false');
      activeIdx = -1;
      matches = [];
    };

    const highlight = idx => {
      const items = [...listEl.querySelectorAll('[role="option"]')];
      if (!items.length) { activeIdx = -1; return; }
      activeIdx = ((idx % items.length) + items.length) % items.length;
      items.forEach((btn, i) => {
        const on = i === activeIdx;
        btn.classList.toggle('is-active', on);
        btn.setAttribute('aria-selected', String(on));
        if (on && typeof btn.scrollIntoView === 'function') btn.scrollIntoView({ block: 'nearest' });
      });
    };

    const renderList = () => {
      const q = (input.value || '').trim();
      const all = app.sortTrainees(Store.traineeList());
      matches = q ? all.filter(t => matchStudent(t, q, 'all')).slice(0, 12) : all.slice(0, 12);
      if (!matches.length) {
        listEl.innerHTML = '<div class="p360-quick-empty">לא נמצאו חניכים מתאימים</div>';
        listEl.hidden = false;
        input.setAttribute('aria-expanded', 'true');
        activeIdx = -1;
        return;
      }
      listEl.innerHTML = matches.map((t, i) => `
        <button type="button" class="p360-quick-item${t.tz === app.state.profileTz ? ' is-current' : ''}" role="option" aria-selected="${i === 0}" data-quick-tz="${E(t.tz)}">
          <span class="p360-quick-name">${E(t.name)}</span>
          <span class="p360-quick-meta">${E(Config.classLabel(t.classKey))} · ${E(t.tz)}</span>
        </button>`).join('');
      listEl.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      activeIdx = 0;
      highlight(0);
    };

    const choose = tz => {
      if (!tz) return;
      input.value = '';
      close();
      app.setProfile(tz);
    };

    input.addEventListener('input', () => {
      if (!input.value.trim()) { close(); return; }
      renderList();
    });
    input.addEventListener('focus', () => {
      if (input.value.trim()) renderList();
    });
    input.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (listEl.hidden) renderList();
        else highlight(activeIdx + 1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (!listEl.hidden) highlight(activeIdx - 1);
      } else if (e.key === 'Enter') {
        if (!listEl.hidden && matches.length) {
          e.preventDefault();
          const chosen = matches[activeIdx >= 0 ? activeIdx : 0];
          if (chosen) choose(chosen.tz);
        }
      } else if (e.key === 'Escape') {
        if (!listEl.hidden) { e.stopPropagation(); close(); }
      }
    });
    listEl.addEventListener('mousedown', e => {
      const btn = e.target.closest('[data-quick-tz]');
      if (!btn) return;
      e.preventDefault();
      choose(btn.dataset.quickTz);
    });
    input.addEventListener('blur', () => { setTimeout(close, 120); });
  }

  window.ProfileView = {
  subjectDisplayCell(ev, id) {
    const cell = ev.cells[id], s = ev.subjects.find(s => s.id === id);
    if (!cell || !s) return cell;
    if (s.exempt) return { ...cell, text: 'פטור', sub: 'נדרשת החלטת רכזת', state: 'exempt', cls: 'text-amber-700 font-semibold',
      tip: `${s.name}: פטור — נדרשת החלטת רכזת | ${s.comps.map(c => BagrutAdvisor.compTip(ev.tz, c)).join(' | ')}` };
    if (s.incomplete) return { ...cell, text: s.earnedScore != null ? `${s.earnedScore} (חסר ${s.missingPct}%)` : `חסר ${s.missingPct}%`, state: 'missing', cls: 'score-alert',
      tip: `${cell.tip} | ${s.earnedScore != null ? `ציון נצבר: ${s.earnedScore} · ` : ''}חסר ${s.missingPct}% — המקצוע טרם הושלם` };
    return cell;
  },

  openExceptionModal(tz) {
    const t = Store.trainees.get(tz);
    if (!t) return;
    const ex = Config.getException(tz), ev = this.getEval(tz);
    const active = !!ex.isException;
    const dim = active ? '' : ' opacity-50';
    this.openModal(`
      <h3 class="text-lg font-semibold mb-1">מצב חריג – ${E(t.name)}</h3>
      <p class="text-xs text-slate-500 mb-3">ת.ז ${E(t.tz)} · ${E(Config.classLabel(t.classKey))}</p>
      ${ev.isPotentialException ? `<div class="text-sm bg-violet-50 text-violet-800 rounded-lg p-2 mb-3">חשד לחריג: ${E(ev.potentialExceptionReason)}</div>` : ''}
      ${ev.manualReview && ev.manualReview.required ? `<div class="text-sm bg-violet-50 text-violet-800 rounded-lg p-2 mb-3">נדרשת החלטת רכזת:<br>${this.manualReviewLines(ev).map(l => E(l)).join('<br>')}</div>` : ''}
      <label class="flex items-center gap-2 text-sm mb-3"><input type="checkbox" id="xmIs" class="w-4 h-4" ${active ? 'checked' : ''}>הכרעה ידנית (עוקפת חישוב אוטומטי)</label>
      <label class="flex flex-col gap-1 text-sm mb-3${dim}" data-xm-field>סטטוס מוכרע
        <select id="xmStatus" class="inp" ${active ? '' : 'disabled'}>${Config.OVERRIDE_STATUSES.map(s => `<option value="${s.value}" ${(ex.overrideStatus || 'atrisk') === s.value ? 'selected' : ''}>${E(s.label)}</option>`).join('')}</select></label>
      <label class="flex flex-col gap-1 text-sm${dim}" data-xm-field>סיבת החריג
        <input id="xmReason" class="inp" maxlength="200" value="${E(ex.reason)}" placeholder="למשל: עולה חדש – הקלות שפה / המרת שאלון מבי&quot;ס קודם" ${active ? '' : 'disabled'}></label>
      <div class="flex gap-2 mt-4">
        <button type="button" class="btn btn-primary" data-act="excModalSave" data-tz="${E(t.tz)}">שמירה</button>
        <button type="button" class="btn btn-ghost" data-act="excModalClear" data-tz="${E(t.tz)}">הסרת חריג</button>
        <button type="button" class="btn btn-ghost mr-auto" data-act="closeModal">סגירה</button>
      </div>`);
    const xmIs = $('xmIs');
    const syncFields = () => {
      const on = !!(xmIs && xmIs.checked);
      ['xmStatus', 'xmReason'].forEach(id => {
        const field = $(id);
        if (!field) return;
        field.disabled = !on;
        const wrap = field.closest('[data-xm-field]');
        if (wrap) wrap.classList.toggle('opacity-50', !on);
      });
    };
    syncFields();
    if (xmIs) xmIs.addEventListener('change', syncFields);
  },

  saveProfileException(el) {
    const tz = el.dataset.tz;
    const prev = !!Config.getException(tz).isException;
    const is = $('xmIs') ? $('xmIs').checked : false;
    const res = Config.setException(tz, {
      isException: is,
      overrideStatus: is && $('xmStatus') ? $('xmStatus').value : '',
      reason: is && $('xmReason') ? $('xmReason').value.trim() : ''
    });
    this.closeModal();
    if (res.ok === false) {
      this.toast(res.error, 'error');
    } else if (is) {
      this.toast('החריג נשמר', 'ok');
    } else if (prev) {
      this.toast('ההכרעה הידנית הוסרה — חזר לחישוב אוטומטי', 'info');
    } else {
      this.toast('לא הופעלה הכרעה ידנית — נשאר חישוב אוטומטי', 'info');
    }
  },

  clearProfileException(el) {
    const res = Config.setException(el.dataset.tz, { isException: false, overrideStatus: '', reason: '' });
    this.closeModal();
    this.toast(res.ok === false ? res.error : 'החריג הוסר', res.ok === false ? 'error' : 'ok');
  },

  selectMainTab(tabId) {
    const next = MAIN_TABS.includes(tabId) ? tabId : 'current';
    this.state.profile.activeTab = next;
    this.state.profileSection = next === 'accommodations' ? 'accommodations' : 'overview';
    const body = $('profBody');
    if (!body || !body.querySelector('[data-p360-tabs]')) {
      this.dirty.add('profile');
      this.renderTab('profile');
      return;
    }
    body.querySelectorAll('[data-p360-tabs] [role="tab"]').forEach(el => {
      const selected = el.dataset.profileTab === next;
      el.setAttribute('aria-selected', String(selected));
      el.classList.toggle('is-active', selected);
    });
    body.querySelectorAll('[data-p360-panel]').forEach(el => {
      el.hidden = el.dataset.p360Panel !== next;
    });
  },

  openFinder() {
    this.state.navOrigin = null;
    this._histPushed = false;
    this.state.profileTz = null;
    this.state.profile.searchQuery = '';
    this.state.profile.searchClass = 'all';
    this.dirty.add('profile');
    this.renderTab('profile');
    this.scrollToTop();
  },

  pickStudent(tz) {
    if (!tz || !Store.trainees.has(tz)) return;
    recordRecentTz(tz);
    this.state.profileTz = tz;
    this.dirty.add('profile');
    this.renderTab('profile');
    this.scrollToTop();
  },

  profTab(id) {
    this.state.profTab = id;
    selectProfileTab('source', id);
  },

  profileSadinTab(id) {
    this.state.profile.sadinTab = id;
    selectProfileTab('sadin', id);
  },

  profileSubjectUnits(tz, s, def) {
    if (!def || !Number(s.units)) return null;
    const groups = Store.groupsOf(tz);
    const matching = groups.filter(g => !g.reinforcement && Util.matchKeywords(g.subject, def.keywords));
    const recorded = s.comps.filter(c => c.state === 'num' || c.state === 'pass');
    if (!matching.length && !recorded.length && Store.currentGrade(tz, def.keywords) == null) return null;
    if (s.variableUnits && !matching.some(g => String(g.units) === String(s.units))) {
      const otherCodes = new Set(Object.entries(def.levels || {}).filter(([level]) => level !== String(s.units)).flatMap(([, comps]) => comps.flatMap(c => c.codes)));
      if (!recorded.some(c => !otherCodes.has(c.code))) return null;
    }
    return Number(s.units);
  },

  unitsBadge(ev) {
    const strict = ev.mode === 'full' && !ev.adaptive;
    const short = strict && ev.totalUnits < 21 && ev.tier !== 0;
    const tip = strict
      ? `צבר ${ev.totalUnits} יח"ל (מינימום לזכאות: 21 יח"ל); סך היחידות במסלול: ${ev.expectedUnits}`
      : `יחידות שנצברו עד כה במקצועות שהושלמו; סך היחידות במסלול: ${ev.expectedUnits}`;
    return `<span class="badge ${short ? 'tier-4' : 'fresh-slate'} whitespace-nowrap" title="${E(tip)}">${ev.totalUnits} יח"ל</span>`;
  },

  profileComponents(comps, variable) {
    const detail = comps.map((c, i) => {
      const q = Config.rules().questionnaires[c.code];
      const match = q && (q.name || '').match(/שאלון\s+([א-ת])(?:$|[\s"'׳״–-])/);
      const label = variable && comps.length > 1 ? `שאלון ${match ? `${match[1]}׳` : i + 1}: ` : '';
      const future = c.future && c.state === 'missing' && !c.failed && !c.blocked;
      const value = c.state === 'num' ? Util.fmt(c.reportedNum ?? c.num, 1) : c.state === 'exempt' ? 'פטור — נדרשת החלטת רכזת' : c.state === 'pass' ? 'עבר' : c.failed ? 'לא עבר' : future ? `עתידי ל${Util.gl(Util.GRADE_KEYS.find(g => Util.ord(g) === c.targetRank))}` : '—';
      return `${label}${value} (שאלון ${c.code}${c.weight ? ` · ${c.weight}%` : ''})`;
    }).join(' | ');
    const nums = comps.filter(c => c.state === 'num');
    const weight = nums.reduce((sum, c) => sum + c.weight, 0);
    const score = weight ? nums.reduce((sum, c) => sum + (c.reportedNum ?? c.num) * c.weight, 0) / weight :
      nums.length ? nums.reduce((sum, c) => sum + (c.reportedNum ?? c.num), 0) / nums.length : null;
    const allFuture = comps.length > 0 && comps.every(c => c.future && c.state === 'missing' && !c.failed && !c.blocked);
    const exempt = comps.some(c => c.state === 'exempt');
    const value = exempt ? 'פטור' : score != null ? Util.fmt(score, 0) : comps.some(c => c.failed) ? 'לא עבר' : comps.some(c => c.state === 'pass') ? 'עבר' : allFuture ? '–' : '—';
    const vaultComp = nums.find(c => c.fromVault30);
    const vaultTip = vaultComp && typeof Vault30 !== 'undefined' ? Vault30.tooltip(vaultComp.vaultNote) : '';
    const fullDetail = vaultTip ? (detail ? `${vaultTip} | ${detail}` : vaultTip) : detail;
    const cls = exempt ? 'text-amber-700 font-semibold' : score != null && score < Config.rules().passGrade || value === 'לא עבר' ? 'score-alert' : allFuture && score == null ? 'future-cell' : value === '—' ? 'text-slate-400' : 'text-slate-800 font-normal';
    const vCls = vaultComp ? ' vault30-mark' : '';
    const valCls = score != null ? ' p360-val-num' : (value === '—' || value === '–') ? ' p360-val-empty' : '';
    return `<span class="whitespace-nowrap ${cls}${vCls}${valCls}" title="${E(fullDetail)}">${E(value)}</span>`;
  },

  profileSubjectStatus(s) {
    const badge = (cls, text) => `<span class="badge ${cls} whitespace-nowrap">${E(text)}</span>`;
    const plain = (cls, text) => `<span class="${cls} whitespace-nowrap">${E(text)}</span>`;
    if (s.exempt) return badge('tier-3', 'פטור — נדרשת החלטת רכזת');
    if (s.incomplete) return badge('tier-4', `חסר ${s.missingPct}% — המקצוע טרם הושלם`);
    if (s.comps.some(c => c.failed)) return badge('tier-4', 'לא עבר');
    if (s.noShow && s.unresolved.some(c => !c.internal)) return badge('tier-4', 'לא ניגש');
    if (s.enrolled === false) return plain('text-slate-500', 'לא משובץ');
    if (s.comps.length && s.comps.every(c => c.future && c.state === 'missing')) return plain('future-cell', s.group ? 'לומד' : 'עתידי');
    if (s.learning || s.pending.length || s.unresolved.length) return plain('text-slate-500', s.group ? 'לומד' : 'ממתין לדיווח');
    if ((s.forecast || s.filled.length) && s.status === 'pass') return plain('text-slate-500', 'לומד');
    if (s.compApplied) return badge('tier-3', `${s.forecast || s.source === 'current' ? 'תחזית ' : ''}${s.compApplied === 'points' ? 'קומפנסציה' : 'קיזוז'} (${Util.fmt(s.adj, 0)})`);
    if (s.status === 'pass') return plain('text-emerald-700 font-semibold', '✓ עובר');
    if (s.status === 'comp') return badge('tier-4', `קיזוז לא זמין (${Util.fmt(s.adj, 0)})`);
    if (s.status === 'fail' || s.status === 'severe') return badge('tier-4', 'נכשל');
    return plain('text-slate-500', s.group ? 'לומד' : 'אין נתון');
  },

  profileFocus(ev) {
    const items = [];
    ev.reverse.forEach(r => {
      const subject = ev.subjects.find(s => s.name === r.subject);
      const external = subject ? subject.comps.filter(c => !c.internal && c.state === 'num') : [];
      const weight = external.reduce((sum, c) => sum + c.weight, 0);
      const examScore = weight ? external.reduce((sum, c) => sum + (c.reportedNum ?? c.num) * c.weight, 0) / weight : r.externalScore;
      if (examScore >= Config.rules().passGrade || r.required30 <= 0) return;
      const prefix = `${r.subject} (${subject && subject.comps.some(c => c.magenForecast) ? 'בחינה ומגן משוער' : 'בחינה'} ${Util.fmt(r.externalScore, 0)})`;
      if (r.required30 > 100) {
        items.push(`${prefix}: עובר ב-${r.pct}% אינו אפשרי${r.level !== 'red' && r.requiredFor45 <= 100 ? `; לקיזוז נדרש ${r.requiredFor45}+` : ' – נדרש מועד נוסף'}`);
      } else items.push(`${prefix}: נדרש ${Math.max(1, r.required30)}+ ב-${r.pct}% לעובר`);
    });
    ev.subjects.filter(s => s.compApplied).forEach(s => {
      const low = s.comps.find(c => c.state === 'num' && c.num < Config.rules().passGrade);
      items.push(`${s.name}${s.variableUnits && s.units ? ` ${s.units} יח"ל` : ''}: ציון ${Util.fmt(s.adj, 0)}${low ? ` בשאלון ${low.code}` : ''} (${s.forecast || s.source === 'current' ? 'תחזית ' : 'מופעל '}${s.compApplied === 'points' ? 'קומפנסציה' : 'קיזוז'})`);
    });
    const failedCodes = new Set();
    ev.subjects.forEach(s => {
      const failed = s.comps.filter(c => c.failed);
      if (failed.length) items.push(`${s.name}: דווח לא עבר בשאלון`);
      failed.forEach(c => failedCodes.add(c.code));
    });
    ev.major.cands.filter(c => c.failed && !c.blocked).forEach(c => items.push(`${c.name}: דווח לא עבר בשאלון`));
    ev.blockers.filter(b => !b.info && b.k !== 'exempt-review' && b.k !== 'reverse30' && b.k !== 'reverse-pending' && !(b.inner && ev.reverse.length)).forEach(b => {
      if ((b.k === 'questionnaire' || b.k === 'noshow') && [...failedCodes].some(code => b.text.includes(`שאלון ${code}`))) return;
      const text = b.k === 'questionnaire' ? b.text.replace(/^שאלון [\d/]+ ב/, 'חסר שאלון ב') : b.text.replace(/\s*\(שאלון [\d/]+\)/g, '');
      items.push(text);
    });
    const suspect = ev.manualReview.required ? ev.suspectExtra : ev.suspect;
    suspect.filter(s => !s.startsWith('ציון חיצוני ללא רכיב בית-ספרי')).forEach(s => items.push(`לבדיקה: ${s}`));
    ev.subjects.forEach(s => {
      const low = s.comps.find(c => !c.internal && c.state === 'num' && (c.reportedNum ?? c.num) < Config.rules().passGrade);
      if (low && !items.some(text => text.includes(s.name))) items.push(`${s.name}: ציון ${Util.fmt(low.reportedNum ?? low.num, 0)} בבחינה`);
    });
    ev.internals.filter(i => i.explicitFail).forEach(i => {
      if (!items.some(text => text.includes(i.name))) items.push(`${i.name}: לא עבר`);
    });
    return [...new Set(items)];
  },

  /** בכניסה ממסך אחר נשמר סדר הניווט של טבלת המקור; בכניסה ישירה פתוח לכל המצבת */
  profileList() {
    const o = this.state.navOrigin;
    const ordered = o && o.orderedTzList ? o.orderedTzList.map(tz => Store.trainees.get(tz)).filter(Boolean) : [];
    if (ordered.length) return ordered;
    return this.sortTrainees(Store.traineeList());
  },

  renderTrainee360Panel() {
    if ($('panel-profile') && !$('weakness-styles')) {
      const link = document.createElement('link');
      link.id = 'weakness-styles'; link.rel = 'stylesheet'; link.href = 'css/style.css';
      document.head.appendChild(link);
    }
    this.renderTrainee360Inner();
  },

  renderProfileFinder() {
    const panel = $('panel-profile'), nav = $('profNav'), header = $('profHeader');
    if (panel) panel.classList.add('is-finder');
    if (nav) nav.hidden = true;
    if (header) header.hidden = true;

    const all = this.sortTrainees(Store.traineeList());
    if (!Store.hasData() || !all.length) {
      setHtml('profBody', `
        <div class="p360-finder" data-prof-finder>
          <div class="p360-finder-card">
            <h1 class="p360-finder-title">תיק חניך</h1>
            <p class="p360-finder-sub">טרם נטענה מצבת חניכים. לאחר טעינת הנתונים ניתן לאתר כאן כל חניך.</p>
          </div>
        </div>`);
      return;
    }

    const classes = [...new Set(all.map(t => t.classKey).filter(Boolean))].sort((a, b) => natural(a, b));
    const q = this.state.profile.searchQuery || '';
    const cls = this.state.profile.searchClass || 'all';
    const recent = readRecentTzs().map(tz => Store.trainees.get(tz)).filter(Boolean).slice(0, RECENT_MAX);

    const resultsMarkup = (query, classKey) => {
      const hasFilter = !!(query && query.trim()) || (classKey && classKey !== 'all');
      if (!hasFilter) return '';
      const hits = all.filter(t => matchStudent(t, query, classKey)).slice(0, 24);
      if (!hits.length) return '<p class="p360-finder-empty">לא נמצאו חניכים תואמים לחיפוש.</p>';
      return `<div class="p360-finder-list" role="listbox" aria-label="תוצאות איתור חניך">${hits.map((t, i) => `
        <button type="button" class="p360-finder-row${i === 0 ? ' is-active' : ''}" role="option" aria-selected="${i === 0}" data-act="profPickStudent" data-tz="${E(t.tz)}">
          <span class="p360-finder-name">${E(t.name)}</span>
          <span class="p360-finder-meta">${E(Config.classLabel(t.classKey))} · שכבה ${E(Util.gl(t.gradeKey))} · ${E(t.tz)}</span>
        </button>`).join('')}</div>`;
    };

    setHtml('profBody', `
      <div class="p360-finder" data-prof-finder>
        <div class="p360-finder-card">
          <div class="p360-finder-head">
            <h1 class="p360-finder-title">תיק חניך</h1>
            <p class="p360-finder-sub">איתור חניך לפי שם, תעודת זהות או כיתה</p>
          </div>
          <div class="p360-finder-controls">
            <input type="search" id="profFinderInput" class="p360-finder-input" value="${E(q)}" placeholder="חיפוש לפי שם פרטי, משפחה או ת״ז..." autocomplete="off" aria-label="חיפוש חניך">
            <select id="profFinderClass" class="p360-finder-class" aria-label="סינון לפי כיתה">
              <option value="all">כל הכיתות</option>
              ${classes.map(c => `<option value="${E(c)}"${c === cls ? ' selected' : ''}>${E(Config.classLabel(c))}</option>`).join('')}
            </select>
          </div>
          <div id="profFinderResults" class="p360-finder-results">${resultsMarkup(q, cls)}</div>
          ${recent.length ? `
            <div class="p360-finder-recent" aria-label="חניכים שנפתחו לאחרונה">
              <div class="p360-finder-recent-label">נפתחו לאחרונה</div>
              <div class="p360-finder-recent-grid">${recent.map(t => `
                <button type="button" class="p360-recent-btn" data-act="profPickStudent" data-tz="${E(t.tz)}">
                  <span class="p360-recent-name">${E(t.name)}</span>
                  <span class="p360-recent-cls">${E(Config.classLabel(t.classKey))}</span>
                </button>`).join('')}
              </div>
            </div>` : ''}
        </div>
      </div>`);

    const input = $('profFinderInput'), classSel = $('profFinderClass'), resHost = $('profFinderResults');
    let activeIdx = 0;
    const syncHighlight = idx => {
      const items = resHost ? [...resHost.querySelectorAll('[role="option"]')] : [];
      if (!items.length) { activeIdx = -1; return; }
      activeIdx = ((idx % items.length) + items.length) % items.length;
      items.forEach((btn, i) => {
        const on = i === activeIdx;
        btn.classList.toggle('is-active', on);
        btn.setAttribute('aria-selected', String(on));
        if (on && typeof btn.scrollIntoView === 'function') btn.scrollIntoView({ block: 'nearest' });
      });
    };
    const updateResults = () => {
      this.state.profile.searchQuery = input ? input.value : '';
      this.state.profile.searchClass = classSel ? classSel.value : 'all';
      if (resHost) resHost.innerHTML = resultsMarkup(this.state.profile.searchQuery, this.state.profile.searchClass);
      activeIdx = 0;
    };
    if (input) {
      input.addEventListener('input', updateResults);
      input.addEventListener('keydown', e => {
        if (e.key === 'ArrowDown') { e.preventDefault(); syncHighlight(activeIdx + 1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); syncHighlight(activeIdx - 1); }
        else if (e.key === 'Enter') {
          const items = resHost ? [...resHost.querySelectorAll('[role="option"]')] : [];
          const chosen = items[activeIdx >= 0 ? activeIdx : 0];
          if (chosen && chosen.dataset.tz) { e.preventDefault(); ProfileView.pickStudent.call(this, chosen.dataset.tz); }
        }
      });
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => { if ($('profFinderInput') === input) input.focus({ preventScroll: true }); });
      }
    }
    if (classSel) classSel.addEventListener('change', updateResults);
  },

  renderTrainee360Inner() {
    const body = $('profBody');
    rememberProfileSections(this.state, body);
    if (body && this._profileDetailsHost !== body) {
      this._profileDetailsHost = body;
      body.addEventListener('toggle', e => {
        if (body.contains(e.target) && e.target.matches('details')) rememberProfileSections(this.state, body);
      }, true);
    }

    /* כניסה ישירה דרך הסיידבר ללא חניך נבחר ← מסך איתור שקט */
    if (this.state.tab === 'profile' && !this.state.profileTz && !this.state.navOrigin) {
      return ProfileView.renderProfileFinder.call(this);
    }

    const panel = $('panel-profile'), nav = $('profNav'), header = $('profHeader');
    if (panel) panel.classList.remove('is-finder');
    if (nav) nav.hidden = false;
    if (header) header.hidden = false;

    const list = this.profileList();
    const sel = $('profSelect');
    if (!Store.hasData() || !list.length) {
      if (sel) sel.innerHTML = '';
      setText('profName', Store.hasData() ? 'אין חניכים בסינון הנוכחי' : 'טרם נטענה מצבת חניכים');
      ['profMeta', 'profBadges', 'profBody', 'profTraffic'].forEach(id => setHtml(id, ''));
      if ($('excOpen')) $('excOpen').disabled = true;
      this.renderProfileNav(0, 0);
      return;
    }
    let idx = list.findIndex(t => t.tz === this.state.profileTz);
    if (idx < 0) idx = 0;
    const t = list[idx];
    if (this.state.profile.sectionsTz !== t.tz) {
      this.state.profile.sectionsTz = t.tz;
      this.state.profile.openSections = {};
    }
    return Config.withRulesForGrade(t.gradeKey, () => {
    this.state.profileTz = t.tz;
    const ev = this.getEval(t.tz), ex = Config.getException(t.tz), rules = Config.rules();
    const signal = SignalEngine.computeForTrainee(t.tz, this.state.sim);
    const bagrutUnknown = signal.pedagogical.some(f => f.id === 'bagrut.unknown');
    const breakdown = UI.buildBagrutBreakdown(t, ev, { noData: bagrutUnknown, className: Config.classLabel(t.classKey) });
    if ($('excOpen')) $('excOpen').disabled = false;

    if (sel) sel.innerHTML = list.map(x => `<option value="${E(x.tz)}" ${x.tz === t.tz ? 'selected' : ''}>${E(Config.classLabel(x.classKey))} · ${E(x.name)}</option>`).join('');
    bindQuickSwitcher(this);
    this.renderProfileNav(idx + 1, list.length);

    /* כרטיס זהות נקי: רמזור ליד השם, שורת מטא שקטה אחת, תגיות מערכת אוטומטיות לקריאה בלבד */
    const trafficHost = $('profTraffic');
    if (trafficHost) {
      trafficHost.dataset.trackingTraffic = t.tz;
      trafficHost.innerHTML = typeof TrackingView !== 'undefined' && typeof TrackingView.trafficMarkup === 'function'
        ? TrackingView.trafficMarkup(t.tz) : '';
    }
    setText('profName', t.name);
    const track = this.trackOf(t);
    const autoTags = typeof Config !== 'undefined' && typeof Config.autoTagsForTrainee === 'function' ? Config.autoTagsForTrainee(t) : [];
    const metaParts = [
      `שכבה ${E(Util.gl(t.gradeKey))}`,
      `${E(Config.classLabel(t.classKey))}${this.overrideBadge(t.tz)}`,
      `ת״ז ${E(t.tz)}`
    ];
    if (track && track !== 'רגילה') metaParts.push(`מסלול ${E(track)}`);
    const autoTagsHtml = autoTags.length
      ? ` <span class="p360-meta-tags">${autoTags.map(tag => `<span class="p360-sys-tag" title="זוהה אוטומטית מהכיתה / מסלול">${E(tag)}</span>`).join('')}</span>`
      : '';
    setHtml('profMeta', `${metaParts.join(' · ')}${autoTagsHtml}`);

    const mainStatusBadge = bagrutUnknown ? UI.signalBadge('bagrut.unknown').replace('class="badge', 'class="badge prof-status') :
      ev.manualReview.required ? `<span class="badge tier-3 prof-status" title="${E(`חישוב אוטומטי: ${ev.tierText} | ${this.manualReviewLines(ev).join(' | ')}`)}">נדרשת החלטת רכזת</span>` :
      breakdown.isTrack12 ? `<span class="badge tier-5 prof-status" title="${E(ev.diagnostic)}">מסלול 12 שנות לימוד</span>` :
      ev.manual && this.tierBased(ev) ? `<span class="badge tier-${ev.tier} prof-status" title="${E(ev.diagnostic)}">${E(ev.tierText)}</span>` : '';
    setHtml('profBadges', mainStatusBadge);

    const cur = this.profileCurrentModel(t, ev, rules);
    const mapModel = signal.prereqs.hasGroups ? this.studentMapModel(t.tz) : null;

    /* ממוצע שוטף מול ממוצע כיתה — שורת הקשר שקטה אחת בראש לשונית "ציונים שוטפים" */
    const classmates = Store.traineeList().filter(x => x.classKey === t.classKey);
    const classSheet = Store.loaded.grades ? GroupAnalyzer.sadinSheet(classmates, {}) : [];
    const mineRow = classSheet.find(r => r.t.tz === t.tz);
    const classScores = classSheet.filter(r => r.overall != null).map(r => r.overall);
    const classAvg = classScores.length ? classScores.reduce((a, b) => a + b, 0) / classScores.length : null;
    const ownAvg = mineRow ? mineRow.overall : null;
    const currentContextHtml = `<div class="p360-current-context" aria-label="סיכום ממוצע שוטף">
      <span>ממוצע שוטף <strong>${ownAvg == null ? '—' : E(Util.fmt(ownAvg, 1))}</strong></span>
      <span class="p360-dot" aria-hidden="true">·</span>
      <span>ממוצע ${E(Config.classLabel(t.classKey))} <strong>${classAvg == null ? '—' : E(Util.fmt(classAvg, 1))}</strong></span>
    </div>`;

    const groupsFor = keywords => Store.groupsOf(t.tz).filter(g => !g.reinforcement && Util.matchKeywords(g.subject, keywords));
    const groupText = groups => {
      if (!groups.length) return '<span class="text-slate-500">—</span>';
      return `<span class="flex max-w-[11rem] items-center gap-1" title="${E(groups.map(g => `${g.teacher || 'ללא מורה'} [${g.groupId}]`).join(' · '))}"><span class="truncate min-w-0">${E(groups[0].teacher || 'ללא מורה')}</span>${groups.length > 1 ? `<span class="shrink-0">(+${groups.length - 1})</span>` : ''}</span>`;
    };
    const scoreText = (value, detail = '', compensated = false) => value == null ? '<span class="text-slate-400 p360-val-empty">—</span>' :
      `<span class="${compensated ? 'text-amber-700 font-semibold' : Math.round(value) < rules.passGrade ? 'score-alert' : 'text-slate-800 font-normal'} p360-val-num"${detail ? ` title="${E(detail)}"` : ''}>${E(Util.fmt(value, 0))}</span>`;
    const examProgress = (comps, subject) => comps.length ? `<span class="profile-360-exam-count">${comps.filter(c => !c.failed && !c.blocked && (c.state === 'pass' || c.state === 'num' && passingScore(c.reportedNum ?? c.num, subject))).length} מתוך ${comps.length}</span>` : '';
    const detailsToggle = key => `<details class="profile-360-details" data-p360-detail="${E(key)}"><summary aria-label="פתיחת פירוט שאלונים"><span class="p360-chevron" aria-hidden="true">⌄</span></summary></details>`;
    const detailsRow = (comps, reverse, key) => `<tr class="room-divider p360-detail-row" data-p360-detail-row="${E(key)}"><td colspan="6"><div class="profile-360-detail-content">${comps.length ? comps.map(c => {
      const value = c.state === 'num' ? Util.fmt(c.reportedNum ?? c.num, 0) : c.state === 'pass' ? 'עבר' : c.state === 'exempt' ? 'פטור' : c.failed || c.blocked ? 'לא עבר' : 'טרם דווח';
      const bad = c.failed || c.blocked || (c.state === 'num' && !passingScore(c.reportedNum ?? c.num, ''));
      const vCls = c.fromVault30 ? ' vault30-mark' : '';
      const vTip = c.fromVault30 && typeof Vault30 !== 'undefined' ? ` title="${E(Vault30.tooltip(c.vaultNote))}"` : '';
      return `<div class="p360-detail-item"><strong>שאלון ${E(c.code)}</strong>${c.alternative ? ' (חלופה)' : ''} · <span class="${bad ? 'score-alert' : ''}${vCls}"${vTip}>${E(value)}</span>${c.internal == null ? '' : ` · ${c.internal ? 'פנימי' : 'חיצוני'}`}${c.weight ? ` ${E(c.weight)}%` : ''}${c.magenForecast ? ' · מגן משוער' : ''}</div>`;
    }).join('') : '<div class="p360-detail-item p360-detail-empty">אין שאלונים זמינים</div>'}${reverse ? `<div class="p360-detail-item p360-detail-reverse">${E(BagrutPolicies.reverseNeed(reverse))}</div>` : ''}</div></td></tr>`;

    /* בגרות — חלוקה ל-4 אזורים עובדתיים: חובה וליבה, אנגלית ומתמטיקה, מגמות, פנימיים */
    const renderSubjectStatusPill = s => {
      if (breakdown.isTrack12) return '<span class="p360-pill p360-pill-slate">מסלול 12 שנות לימוד</span>';
      if (s.exempt) return '<span class="p360-pill p360-pill-amber">פטור — נדרשת החלטת רכזת</span>';
      if (s.incomplete && !s.comps.some(c => c.failed || c.blocked)) return '<span class="p360-pill p360-pill-amber">נצברו</span>';
      if (s.incomplete) return `<span class="p360-pill p360-pill-terra">${E(`חסר ${s.missingPct}%`)}</span>`;
      if (s.comps.some(c => c.failed)) return '<span class="p360-pill p360-pill-terra">לא עבר</span>';
      if (s.noShow && s.unresolved.some(c => !c.internal)) {
        const noShowCodes = s.unresolved.filter(c => !c.internal && c.code).map(c => c.code);
        return `<div class="p360-status-stack"><span class="p360-pill p360-pill-terra">לא ניגש</span>${noShowCodes.length ? `<span class="p360-status-sub">שאלון ${E(noShowCodes.join(', '))}</span>` : ''}</div>`;
      }
      if (s.enrolled === false) return '<span class="p360-pill p360-pill-slate">לא משובץ</span>';
      if (s.comps.length && s.comps.every(c => c.future && c.state === 'missing')) return `<span class="p360-pill p360-pill-slate">${s.group ? 'לומד' : 'עתידי'}</span>`;
      if (s.learning || s.pending.length || s.unresolved.length) {
        return s.group
          ? '<span class="p360-pill p360-pill-slate">לומד</span>'
          : '<span class="p360-pill p360-pill-sage">ממתין לדיווח</span>';
      }
      if ((s.forecast || s.filled.length) && s.status === 'pass') return '<span class="p360-pill p360-pill-slate">לומד</span>';
      if (s.compApplied) return `<span class="p360-pill p360-pill-amber">${E(`${s.forecast || s.source === 'current' ? 'תחזית ' : ''}${s.compApplied === 'points' ? 'קומפנסציה' : 'קיזוז'} (${Util.fmt(s.adj, 0)})`)}</span>`;
      if (s.status === 'pass') return '<span class="p360-pill p360-pill-pass">✓ עובר</span>';
      if (s.status === 'comp') return `<span class="p360-pill p360-pill-terra">${E(`קיזוז לא זמין (${Util.fmt(s.adj, 0)})`)}</span>`;
      if (s.status === 'fail' || s.status === 'severe') return '<span class="p360-pill p360-pill-terra">נכשל</span>';
      return `<span class="p360-pill p360-pill-slate">${s.group ? 'לומד' : 'אין נתון'}</span>`;
    };

    const renderExternalCell = (external, s) => {
      if (!external.length) return '<span class="p360-val-empty">—</span>';
      const passed = external.filter(c => !c.failed && !c.blocked && (c.state === 'pass' || (c.state === 'num' && passingScore(c.reportedNum ?? c.num, s.name)))).length;
      const hasReported = external.some(c => c.state === 'num' || c.state === 'pass' || c.state === 'exempt' || c.failed);
      const compMarkup = this.profileComponents(external, false);
      if (hasReported) {
        return `<span class="p360-ext-cell">${compMarkup} <span class="p360-ext-count">(${passed} מתוך ${external.length})</span></span>`;
      }
      return `<span class="p360-ext-cell"><span class="p360-ext-count">${passed} מתוך ${external.length}</span> <span class="p360-ext-empty">(${compMarkup})</span></span>`;
    };

    const renderFinalCell = (s, value, suffix) => {
      if (s.exempt) return '<span class="p360-val-exempt">פטור</span>';
      if (s.incomplete) {
        const missingComps = s.comps.filter(c => c.state === 'missing' && !c.failed && !c.blocked);
        const missingDesc = missingComps.length && missingComps.every(c => c.internal)
          ? `חסר ${s.missingPct}% הערכה פנימית`
          : missingComps.length && missingComps.every(c => !c.internal)
            ? `חסר ${s.missingPct}% בחינה חיצונית`
            : `חסר ${s.missingPct}%`;
        return `<div class="p360-final-stack">
          ${s.earnedScore != null ? `<span class="p360-val-num is-partial" dir="ltr">${E(Util.fmt(s.earnedScore, 0))}</span>` : '<span class="p360-val-empty">—</span>'}
          <span class="p360-final-sub">${E(missingDesc)}</span>
        </div>`;
      }
      if (value != null) return scoreText(value, `${Util.fmt(value, 1)}${suffix}`, !!s.compApplied);
      if (s.allPass) return '<span class="p360-val-pass">עבר</span>';
      return '<span class="p360-val-empty">—</span>';
    };

    const coreFixedSubjects = ev.subjects.filter(s => !s.variableUnits);
    const coreModularSubjects = ev.subjects.filter(s => s.variableUnits);

    /* אזור א': מקצועות חובה וליבה */
    const g1 = coreFixedSubjects.map(s => {
      const def = rules.coreSubjects.find(x => x.id === s.id);
      const subjectUnits = this.profileSubjectUnits(t.tz, s, def);
      const external = s.comps.filter(c => !c.internal), internal = s.comps.filter(c => c.internal);
      const partial = s.pending.length || s.unresolved.length;
      const value = partial && s.reportedScore != null ? s.reportedScore : s.adj;
      const suffix = partial && s.reportedScore != null ? ` (${s.reportedPct}%)` : s.forecast ? ' (תחזית)' : s.source === 'current' ? ' (שוטף)' : '';
      return `<tr data-act="profileSubjectToggle" data-p360-subject="${E(s.id)}"><td class="p360-col-subj"><strong>${E(s.name)}</strong>${subjectUnits ? ` <span class="p360-units">· ${E(subjectUnits)} יח״ל</span>` : ''}</td>
        <td class="p360-col-ext">${renderExternalCell(external, s)}</td><td class="p360-col-int">${this.profileComponents(internal, false)}</td>
        <td class="p360-col-final">${renderFinalCell(s, value, suffix)}</td><td class="p360-col-status">${renderSubjectStatusPill(s)}</td><td class="p360-col-toggle">${detailsToggle(`core:${s.id}`)}</td></tr>${detailsRow(s.comps, s.reverse, `core:${s.id}`)}`;
    }).join('');

    /* אזור ב': אנגלית ומתמטיקה — כרטיסי מודולים של שאלונים זה לצד זה */
    const modularCardsHtml = coreModularSubjects.map(s => {
      const def = rules.coreSubjects.find(x => x.id === s.id);
      const subjectUnits = this.profileSubjectUnits(t.tz, s, def);
      const partial = s.pending.length || s.unresolved.length;
      const value = partial && s.reportedScore != null ? s.reportedScore : s.adj;
      const totalComps = s.comps.length;
      const doneComps = s.comps.filter(c => !c.failed && !c.blocked && (c.state === 'pass' || (c.state === 'num' && passingScore(c.reportedNum ?? c.num, s.name)))).length;
      const ratioHtml = totalComps ? ` <span class="p360-mod-ratio">(${doneComps} מתוך ${totalComps} שאלונים)</span>` : '';
      const summaryHtml = s.exempt
        ? `<span class="p360-mod-summary"><span class="p360-val-exempt">פטור</span>${ratioHtml}</span>`
        : s.incomplete && s.earnedScore != null
          ? `<span class="p360-mod-summary">מצטבר: <strong dir="ltr">${E(Util.fmt(s.earnedScore, 0))}</strong> <span class="p360-mod-ratio">(חסר ${E(s.missingPct)}%)</span></span>`
          : value != null
            ? `<span class="p360-mod-summary">מצטבר: <strong dir="ltr">${E(Util.fmt(value, 0))}</strong>${ratioHtml}</span>`
            : s.allPass
              ? `<span class="p360-mod-summary"><strong>עבר</strong>${ratioHtml}</span>`
              : `<span class="p360-mod-summary"><span class="p360-mod-ratio">${totalComps ? `${doneComps} מתוך ${totalComps} שאלונים` : 'טרם דווח'}</span></span>`;

      const tilesHtml = s.comps.map(c => {
        const qMeta = (rules.questionnaires || {})[c.code] || {};
        const isOral = /בעל\s*פה|בע["״׳']פ/.test(qMeta.name || '');
        const typeLabel = isOral ? 'בע״פ' : c.internal ? 'פנימי' : 'חיצוני';
        const isFail = c.failed || c.blocked || (c.state === 'num' && !passingScore(c.reportedNum ?? c.num, s.name));
        const isPass = !isFail && (c.state === 'num' || c.state === 'pass');
        const isExempt = c.state === 'exempt';
        const toneCls = isPass ? 'is-pass' : isFail ? 'is-fail' : isExempt ? 'is-warn' : 'is-pending';
        const vCls = c.fromVault30 ? ' vault30-mark' : '';
        const tip = typeof BagrutAdvisor !== 'undefined' && typeof BagrutAdvisor.compTip === 'function' ? BagrutAdvisor.compTip(ev.tz, c) : '';
        const valHtml = c.state === 'num'
          ? `<span class="p360-q-val">ציון: <strong class="${isFail ? 'score-alert' : ''}${vCls}" dir="ltr">${E(Util.fmt(c.reportedNum ?? c.num, 0))}</strong>${c.magenForecast ? ' <span class="p360-q-note">(מגן משוער)</span>' : ''}</span>`
          : c.state === 'pass'
            ? '<span class="p360-q-val"><strong>עבר</strong></span>'
            : c.state === 'exempt'
              ? '<span class="p360-q-val p360-val-exempt">פטור</span>'
              : c.failed || c.blocked
                ? '<span class="p360-q-val score-alert">לא עבר</span>'
                : '<span class="p360-q-val is-muted">טרם דווח</span>';
        return `<div class="p360-q-tile ${toneCls}"${tip ? ` title="${E(tip)}"` : ''}>
          <div class="p360-q-top">
            <span class="p360-q-dot" aria-hidden="true"></span>
            <span class="p360-q-code">שאלון ${E(c.code)}</span>
            <span class="p360-q-meta">(${E(typeLabel)})${c.weight ? ` · ${E(c.weight)}%` : ''}</span>
          </div>
          <div class="p360-q-bottom">${valHtml}</div>
        </div>`;
      }).join('');

      return `<article class="p360-mod-card" data-p360-subject="${E(s.id)}">
        <header class="p360-mod-head">
          <div class="p360-mod-title-row">
            <h4 class="p360-mod-title"><strong>${E(s.name)}</strong>${subjectUnits ? ` <span class="p360-units">· ${E(subjectUnits)} יח״ל</span>` : ''}</h4>
            ${renderSubjectStatusPill(s)}
          </div>
          ${summaryHtml}
        </header>
        <div class="p360-mod-tiles">${tilesHtml || '<div class="p360-q-empty">אין שאלונים זמינים</div>'}</div>
      </article>`;
    }).join('');

    /* אזור ג': מגמות ומקצועות בחירה (5 יח״ל) */
    const majors = ev.major.cands.filter(c => !c.coreId);
    const majorRows = majors.map(c => {
      const def = rules.majors.find(m => m.id === c.id);
      const groups = def ? groupsFor(def.keywords) : [];
      const units = groups.find(g => Number(g.units) === Number(c.units)) || groups.find(g => g.units);
      const codes = def ? def.codes.filter(code => Store.bagrutBest(t.tz, [code])) : [];
      const requiredUnits = (rules.gates && rules.gates.major && rules.gates.major.requiredUnits) || 5;
      const status = breakdown.isTrack12 ? '<span class="p360-pill p360-pill-slate">מסלול 12 שנות לימוד</span>'
        : c.units < requiredUnits ? '<span class="p360-pill p360-pill-slate">לא מגמה מורחבת</span>'
        : c.exempt ? '<span class="p360-pill p360-pill-amber">פטור — נדרשת החלטת רכזת</span>'
        : c.blocked || c.failed ? '<span class="p360-pill p360-pill-terra">לא עבר</span>'
        : c.status === 'fail' ? '<span class="p360-pill p360-pill-terra">נכשל</span>'
        : c.status === 'pass' && c.source === 'bagrut' && c.complete && !c.forecast ? '<span class="p360-pill p360-pill-pass">✓ עובר</span>'
        : !c.complete && c.bagrut != null ? '<span class="p360-pill p360-pill-amber">נצברו</span>'
        : c.enrolled ? '<span class="p360-pill p360-pill-slate">לומד</span>'
        : '<span class="p360-pill p360-pill-sage">ממתין לדיווח</span>';
      const value = c.adj != null ? c.adj : c.bagrut;
      const detail = c.adj != null ? (c.forecast ? 'תחזית' : c.source === 'current' ? 'שוטף' : '') : c.bagrut != null ? 'חלקי' : c.missing.length ? 'חלקי' : '';
      const comps = (def ? def.codes : []).map(code => {
        const best = Store.bagrutBest(t.tz, [code]);
        return { code, state: best ? best.kind : 'missing', num: best && best.num, failed: best && best.kind === 'fail', blocked: best && best.block, weight: def.weights && def.weights[code], alternative: def.codeMode === 'any' };
      });
      return `<tr data-act="profileSubjectToggle"><td class="p360-col-subj"><strong>${E(c.name)}</strong>${units ? ` <span class="p360-units">· ${E(units.units)} יח״ל</span>` : ''}</td>
        <td class="p360-col-ext" title="${E(codes.length ? `שאלונים: ${codes.join(', ')}` : '')}">${c.bagrut != null ? scoreText(c.bagrut) : c.exempt ? '<span class="p360-val-exempt">פטור</span>' : c.bagrutPass ? '<span class="p360-val-pass">עבר</span>' : '<span class="p360-val-empty">—</span>'}</td><td class="p360-col-int"><span class="p360-val-empty">—</span></td><td class="p360-col-final">${c.exempt ? '<span class="p360-val-exempt">פטור</span>' : value != null ? `${scoreText(value, detail)}${!c.complete ? ' <span class="p360-partial-note">· ציון חלקי</span>' : ''}` : c.bagrutPass ? `<span class="p360-val-pass" title="${E(detail)}">עבר</span>` : '<span class="p360-val-empty">—</span>'}</td><td class="p360-col-status">${status}</td><td class="p360-col-toggle">${detailsToggle(`major:${c.id}`)}</td></tr>${detailsRow(comps, null, `major:${c.id}`)}`;
    });
    const hasMissingMajor = !breakdown.isTrack12 && !bagrutUnknown && (signal.prereqs.hasGroups || ev.mode === 'full' && !ev.adaptive) && ev.blockers.some(b => b.k === 'major-none');
    const missingMajorBanner = hasMissingMajor
      ? `<div class="p360-major-banner is-missing" role="note"><svg class="p360-major-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg><span>ללא מגמה — חסר מקצוע מורחב 5 יח״ל</span></div>`
      : '';
    const majorsZoneHtml = `${missingMajorBanner}${majorRows.length
      ? `<div class="tbl-wrap"><table class="grid w-full" aria-label="מגמות ומקצועות בחירה"><thead><tr><th class="p360-col-subj">מקצוע ויח״ל</th><th class="p360-col-ext">בחינה חיצונית</th><th class="p360-col-int">הערכה פנימית</th><th class="p360-col-final">סופי / מצטבר</th><th class="p360-col-status">סטטוס</th><th class="p360-col-toggle" aria-label="פירוט שאלונים"></th></tr></thead><tbody>${majorRows.join('')}</tbody></table></div>`
      : (!hasMissingMajor ? `<div class="p360-major-banner is-neutral">${E(ev.major.chosen && ev.major.chosen.coreId ? 'מקצוע מורחב נכלל במקצועות הליבה' : 'לא נמצאה מגמת בחירה')}</div>` : '')}`;

    /* אזור ד': מקצועות פנימיים — שורת 4 אריחים אופקיים קומפקטיים */
    const g3 = ev.internals.map(i => {
      const label = i.id === 'pe' ? 'חינוך גופני' : i.name;
      const tone = i.explicitFail ? 'is-fail' : i.done || i.exempt ? 'is-pass' : 'is-pending';
      const text = i.explicitFail ? 'לא עבר' : i.exempt ? '✓ פטור' : i.done ? '✓ עבר' : i.ignored ? 'הוזנח בסימולציה' : typeof i.value === 'number' ? `ציון ${i.value}` : 'בתהליך';
      return `<li class="p360-internal-tile ${tone}"><span class="p360-internal-name">${E(label)}:</span> <span class="p360-internal-val">${E(text)}</span></li>`;
    }).join('');

    const groupsRows = Store.groupsOf(t.tz).map(g => {
      const e = Store.activeCurrentOf(t.tz).find(x => x.groupId === g.groupId);
      return `<tr><td>[${E(g.groupId)}]</td><td class="font-medium">${E(g.subject)}</td><td>${E(g.teacher || '—')}</td><td class="${e && e.avg != null && !passingScore(e.avg, e.subject) ? 'text-red-600 font-semibold' : ''}">${e ? Util.fmt(e.avg, 1) : '—'}</td></tr>`;
    }).join('');
    const inactive = Store.inactiveCurrentOf(t.tz);
    const inactiveRows = inactive.map(e => {
      const g = Store.groups.get(e.groupId);
      return `<li>${E(e.subject || 'ללא מקצוע')} · [${E(e.groupId)}] · ${E((g && g.teacher) || e.teacher || 'ללא מורה')} · ממוצע ${E(Util.fmt(e.avg, 1))}${e.enrollmentStatus === 'unassigned' ? ' · ללא שיבוץ' : ''}</li>`;
    }).join('');
    const events = Store.currentOf(t.tz).flatMap(e => e.events.map(x => ({ ...x, subj: e.subject, enrollmentStatus: e.enrollmentStatus })));
    const eventId = e => JSON.stringify([e.groupId || '', e.eventName || '', e.date || '', e.weight]);
    const missedEvents = new Map();
    if (cur.sheet) cur.sheet.subjects.forEach(subject => {
      subject.missed.forEach(m => {
        const group = Store.groups.get(m.groupId);
        const confirmed = signal.prereqs.hasGroups && group && group.inFile && group.members.has(t.tz);
        missedEvents.set(eventId(m), !!confirmed);
        if (subject.events.some(e => e.key === m.key)) return;
        events.push({ ...m, subj: subject.name, enrollmentStatus: 'active', inferred: true, confirmed });
      });
    });
    events.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    const eventsRows = events.map(x => {
      const active = x.enrollmentStatus === 'active', missed = active && missedEvents.get(eventId(x));
      const value = x.inferred ? (x.confirmed ? 'חסר (הוסק משיבוץ)' : 'לא ניתן לאמת שיבוץ') :
        x.score != null ? `${x.score}${x.score === 0 && missed ? ' · הוחמץ' : ''}` :
          x.scoreRaw || (!active || missed ? 'חסר' : missedEvents.has(eventId(x)) ? 'לא ניתן לאמת שיבוץ' : '—');
      return `<tr><td>${dateMarkup(x.date)}</td><td>${E(x.subj)}${!active ? ` <span class="text-slate-500 text-xs">${x.enrollmentStatus === 'moved' ? 'קבוצה קודמת' : 'ללא שיבוץ'}</span>` : ''}</td><td>${E(x.eventName)}</td><td>${E(x.weight)}</td>
        <td class="${!active || (x.inferred && !x.confirmed) ? 'text-slate-500' : x.score == null || x.score === 0 ? 'text-amber-600' : !passingScore(x.score, x.subj) ? 'text-red-600 font-semibold' : ''}">${E(value)}</td></tr>`;
    }).join('');
    const attRows = Store.attemptsOf(t.tz).sort((a, b) => natural(a.code, b.code) || natural(a.moed, b.moed)).map(a => {
      const exempt = a.cls.exempt || Parser.classify(a.shown || a.final || a.scoreRaw).exempt;
      const internalDef = rules.internals.find(i => i.codes.includes(a.code)), internal = !!internalDef;
      const social = internalDef ? internalDef.scale === '1-4' || internalDef.id === 'social' : String(a.code) === '86083' || /מעורבות חברתית/.test(a.subject || '');
      const cls = exempt ? (internal ? ['text-emerald-700 font-semibold', '✓ פטור'] : ['badge tier-3', 'פטור — נדרשת החלטת רכזת']) :
        a.partial ? ['text-slate-500', 'ניסיון חלקי'] :
        a.cls.kind === 'num' ? (SignalEngine.isPassingScore(a.cls.num, { social }) ? ['text-emerald-700 font-semibold', '✓ עבר'] : social && a.cls.num <= 1 ? ['badge tier-4', 'לא עבר'] : ['badge tier-4', 'נכשל']) : a.cls.kind === 'pass' ? ['text-emerald-700 font-semibold', '✓ עבר'] : a.cls.kind === 'fail' ? ['badge tier-4', 'לא עבר'] : ['text-slate-500', '—'];
      return `<tr><td>${E(a.code)}</td><td class="text-xs">${E((rules.questionnaires[a.code] || {}).name || '')}</td><td>${E(a.subject)}</td>
        <td>${E(a.submission || '—')}</td><td>${E(a.exam || '—')}</td><td class="font-medium">${E(a.final || '—')}</td><td>${E(a.moed || '—')}</td><td><span class="${cls[0]}">${cls[1]}</span></td></tr>`;
    }).join('');

    const emptyRow = (cols, text) => `<tr><td colspan="${cols}" class="text-slate-400">${text}</td></tr>`;
    const PROFILE_TABS = [['bagrut', 'שאלוני בגרות'], ['groups', 'קבוצות לימוד ומורים']];
    const counts = { bagrut: Store.attemptsOf(t.tz).length, groups: Store.groupsOf(t.tz).length };
    const profTab = this.state.profTab && PROFILE_TABS.some(x => x[0] === this.state.profTab) ? this.state.profTab : 'bagrut';
    const sadinTab = this.state.profile.sadinTab === 'summary' ? 'summary' : 'events';
    const tabTables = {
      bagrut: `<table class="grid w-full"><thead><tr><th class="text-right">סמל</th><th class="text-right">שאלון</th><th class="text-right">מקצוע</th><th class="text-right">הגשה</th><th class="text-right">בחינה</th><th class="text-right">סופי</th><th class="text-right">מועד</th><th class="text-right">סטטוס</th></tr></thead><tbody>${attRows || emptyRow(8, 'אין ציוני בגרות')}</tbody></table>`,
      events: `<table class="grid w-full"><thead><tr><th class="text-right">תאריך</th><th class="text-right">מקצוע</th><th class="text-right">אירוע</th><th class="text-right">משקל</th><th class="text-right">ציון</th></tr></thead><tbody>${eventsRows || emptyRow(5, 'אין אירועים')}</tbody></table>`,
      groups: `<table class="grid w-full"><thead><tr><th class="text-right">קבוצה</th><th class="text-right">מקצוע</th><th class="text-right">מורה</th><th class="text-right">ממוצע</th></tr></thead><tbody>${groupsRows || emptyRow(4, 'אין שיבוצים')}</tbody></table>`
    };

    const reviewReasons = ev.blockers.filter(b => b.k === 'exempt-review').map(b => b.text);

    /* קבוצות ומורים — רשימה רגועה וצפויה ללא באנר חריגות בראש המקטע */
    const placementMapRows = mapModel ? mapModel.tiles.map(tile => {
      const isIssue = tile.status !== 'ok';
      const noteCls = tile.status === 'missing' ? 'p360-row-gap is-missing' : 'p360-row-gap';
      const noteTxt = tile.status === 'ok' ? '<span class="p360-row-ok">משובץ</span>' :
        `<span class="${noteCls}">${E(tile.status === 'missing' ? `ללא שיבוץ (${tile.sub})` : tile.sub)}</span>`;
      const groupCol = tile.status === 'missing' ? '<span class="text-slate-500">—</span>' : E(tile.teacher || 'ללא מורה');
      const actionCol = isIssue ? `<button type="button" class="profile-360-fix" data-act="inspectGroups" data-tz="${E(t.tz)}" data-subject="${E(tile.subject)}">השוואת קבוצות</button>` : '';
      return `<tr><td><strong>${E(tile.label)}</strong></td><td>${groupCol}</td><td>${noteTxt}${actionCol ? ` ${actionCol}` : ''}</td></tr>`;
    }).join('') : '';
    const signalList = flags => flags.map(f => `<div class="flex flex-wrap items-center gap-1.5">${UI.signalBadge(f)}${f.detail ? `<span class="text-xs text-slate-600">${E(f.detail)}</span>` : ''}</div>`).join('');
    const reviewLines = [...new Set([...reviewReasons, ...(ev.manualReview.required ? this.manualReviewLines(ev) : []), ...(ev.manualReview.required ? ev.suspectExtra : ev.suspect)])];
    const qualityHtml = signal.dataQuality.length || reviewLines.length
      ? `<div id="profile-quality" class="p360-quality-note" data-tz="${E(t.tz)}"><strong>הערות איכות נתונים ובדיקת רכזת</strong>${signalList(signal.dataQuality)}${reviewLines.map(line => `<div>${E(line)}</div>`).join('')}</div>`
      : '';

    /* ציונים שוטפים */
    const currentEntries = [
      ...ev.subjects.map(s => {
        const def = rules.coreSubjects.find(x => x.id === s.id);
        return { name: s.name, groups: def ? groupsFor(def.keywords) : [], cur: cur.core.get(s.id) };
      }),
      ...majors.map(c => {
        const def = rules.majors.find(m => m.id === c.id);
        return { name: c.name, groups: def ? groupsFor(def.keywords) : [], cur: cur.majors.get(c.id) };
      }),
      ...cur.extras.map(x => ({ name: x.name, groups: x.groups, cur: x }))
    ].filter(x => x.cur && x.cur.state !== 'none' || x.groups.length);
    const sadinRows = currentEntries.map(x => {
      const mCount = (x.cur && x.cur.missed) || 0;
      return `<tr><td><strong>${E(x.name)}</strong></td><td>${x.groups.length ? groupText(x.groups) : '<span class="text-slate-500">ללא שיבוץ</span>'}</td><td>${this.currentCell(x.cur)}</td><td>${mCount ? `<span class="miss-grade">${mCount}</span>` : '<span class="text-slate-400">—</span>'}</td></tr>`;
    }).join('');

    /* קביעת הלשונית הפעילה (עם שמירה ב-state.profile.activeTab ותאימות ל-profileSection) */
    if (this.state.profileSection === 'accommodations') {
      this.state.profile.activeTab = 'accommodations';
    }
    const activeTab = MAIN_TABS.includes(this.state.profile.activeTab) ? this.state.profile.activeTab : 'current';
    const accomCount = typeof Accommodations !== 'undefined' ? Accommodations.forTrainee(t.tz).length : 0;

    setHtml('profBody', `
      <div class="p360-sheet p360-layout" data-profile-tz="${E(t.tz)}">
        <div class="p360-main">
          <div class="p360-tabs" role="tablist" aria-label="לשוניות תיק חניך" data-p360-tabs>
            <button type="button" class="p360-tab${activeTab === 'current' ? ' is-active' : ''}" role="tab" data-act="profileMainTab" data-profile-tab="current" aria-controls="p360-panel-current" aria-selected="${activeTab === 'current'}">ציונים שוטפים</button>
            <button type="button" class="p360-tab${activeTab === 'bagrut' ? ' is-active' : ''}" role="tab" data-act="profileMainTab" data-profile-tab="bagrut" aria-controls="p360-panel-bagrut" aria-selected="${activeTab === 'bagrut'}">בגרות ופנימיים</button>
            <button type="button" class="p360-tab${activeTab === 'groups' ? ' is-active' : ''}" role="tab" data-act="profileMainTab" data-profile-tab="groups" aria-controls="p360-panel-groups" aria-selected="${activeTab === 'groups'}">קבוצות ומורים</button>
            <button type="button" class="p360-tab${activeTab === 'accommodations' ? ' is-active' : ''}" role="tab" data-act="profileMainTab" data-profile-tab="accommodations" aria-controls="p360-panel-accommodations" aria-selected="${activeTab === 'accommodations'}">התאמות${accomCount ? ` <span class="p360-tab-count">${accomCount}</span>` : ''}</button>
          </div>

          <section id="p360-panel-current" class="card p360-surface" role="tabpanel" data-p360-panel="current" ${activeTab === 'current' ? '' : 'hidden'}>
            ${currentContextHtml}
            ${!signal.prereqs.hasSadin ? `<p class="text-slate-500 text-xs">${UI.signalBadge('sadin.unknown')}</p>` : ''}
            <div class="flex flex-wrap gap-2" role="tablist" aria-label="תצוגת ציונים שוטפים" data-profile-tabs="sadin">${[['events', `ציר אירועי הערכה (${events.length})`], ['summary', 'סיכום לפי מקצוע וקבוצה']].map(([id, label]) => `
              <button type="button" role="tab" class="chip" data-act="profileSadinTab" data-sub="${id}" aria-controls="profile-sadin-${id}" aria-selected="${sadinTab === id}" aria-pressed="${sadinTab === id}">${label}</button>`).join('')}</div>
            <div id="profile-sadin-events" role="tabpanel" data-profile-panel="sadin" data-sub="events" ${sadinTab === 'events' ? '' : 'hidden'}><div class="tbl-wrap">${tabTables.events}</div></div>
            <div id="profile-sadin-summary" role="tabpanel" data-profile-panel="sadin" data-sub="summary" ${sadinTab === 'summary' ? '' : 'hidden'}>
              ${!signal.prereqs.hasSadin ? '' :
                `<div class="tbl-wrap"><table class="grid w-full" aria-label="ציונים שוטפים לחניך"><thead><tr><th>מקצוע</th><th>קבוצה ומורה</th><th>ציון שוטף</th><th>הוחמצו</th></tr></thead><tbody>${sadinRows || emptyRow(4, 'אין ציונים שוטפים להצגה')}</tbody></table></div>`}
              ${inactiveRows ? `<div class="text-slate-500 text-xs mt-2"><strong>ציונים מקבוצה קודמת (לא נכללים בממוצע)</strong><ul class="mt-1 space-y-1">${inactiveRows}</ul></div>` : ''}
            </div>
          </section>

          <section id="p360-panel-bagrut" class="card p360-surface" role="tabpanel" data-p360-panel="bagrut" ${activeTab === 'bagrut' ? '' : 'hidden'}>
            <header class="p360-bagrut-head">
              <h2 class="p360-bagrut-title">בגרות ופנימיים — תמונת מצב</h2>
            </header>
            <section id="profile-academic" class="profile-360-academic">
              <div class="p360-zone" data-p360-zone="core">
                <h3 class="p360-subhead">מקצועות חובה וליבה</h3>
                <div class="tbl-wrap"><table class="grid w-full" aria-label="מקצועות חובה וליבה"><thead><tr><th class="p360-col-subj">מקצוע ויח״ל</th><th class="p360-col-ext">בחינה חיצונית</th><th class="p360-col-int">הערכה פנימית</th><th class="p360-col-final">סופי / מצטבר</th><th class="p360-col-status">סטטוס</th><th class="p360-col-toggle" aria-label="פירוט שאלונים"></th></tr></thead><tbody>
                  ${g1 || '<tr><td colspan="6" class="text-slate-500">אין מקצועות פעילים</td></tr>'}
                </tbody></table></div>
              </div>
              ${modularCardsHtml ? `<div class="p360-zone" data-p360-zone="modular">
                <h3 class="p360-subhead">אנגלית ומתמטיקה</h3>
                <div class="p360-mod-grid">${modularCardsHtml}</div>
              </div>` : ''}
              <div class="p360-zone" data-p360-zone="majors">
                <h3 class="p360-subhead">מגמות ומקצועות בחירה (5 יח״ל)</h3>
                ${majorsZoneHtml}
              </div>
            </section>
            <div class="p360-zone p360-internals-block" data-p360-internals>
              <h3 class="p360-subhead">מקצועות פנימיים</h3>
              <ul class="p360-internals-grid">${g3}</ul>
            </div>
            <details id="profile-more" class="p360-sub-details ui-disclosure" data-p360-detail="source">
              <summary class="profile-360-more">נתוני מקור: שאלונים וקבוצות</summary>
              <div class="flex flex-wrap gap-2 my-2" role="tablist" aria-label="נתוני חניך" data-profile-tabs="source">${PROFILE_TABS.map(([id, label]) => `
                <button type="button" role="tab" class="chip" data-act="profTab" data-sub="${id}" aria-controls="profile-source-${id}" aria-selected="${profTab === id}" aria-pressed="${profTab === id}">${label} (${counts[id]})</button>`).join('')}</div>
              ${PROFILE_TABS.map(([id]) => `<div id="profile-source-${id}" role="tabpanel" data-profile-panel="source" data-sub="${id}" ${profTab === id ? '' : 'hidden'}><div class="tbl-wrap">${tabTables[id]}</div></div>`).join('')}
            </details>
          </section>

          <section id="p360-panel-groups" class="card p360-surface" role="tabpanel" data-p360-panel="groups" ${activeTab === 'groups' ? '' : 'hidden'}>
            ${!signal.prereqs.hasGroups ? `<p class="text-slate-500 text-xs">${UI.signalBadge('placement.unknown')}</p>` :
              `<div class="tbl-wrap"><table class="grid w-full" aria-label="קבוצות לימוד ומורים"><thead><tr><th>מקצוע</th><th>מורה וקבוצה</th><th>מצב שיבוץ</th></tr></thead><tbody>${placementMapRows || emptyRow(3, 'לא נמצאו קבוצות לימוד לחניך זה')}</tbody></table></div>`}
            ${qualityHtml}
          </section>

          <section id="p360-panel-accommodations" class="card p360-surface" role="tabpanel" data-p360-panel="accommodations" ${activeTab === 'accommodations' ? '' : 'hidden'}>
            ${typeof AccommodationsView !== 'undefined' ? AccommodationsView.profileMarkup(t) : ''}
          </section>
        </div>

        <aside class="p360-side" aria-label="מעקב וצוות">
          ${typeof TrackingView !== 'undefined' ? TrackingView.profileMarkup(t) : ''}
        </aside>
      </div>`);

    if (body) body.querySelectorAll('details').forEach(el => {
      const key = detailKey(el);
      if (key && this.state.profile.openSections[key]) el.open = true;
    });

    const openBtn = $('excOpen');
    if (openBtn) {
      openBtn.dataset.tz = t.tz;
      openBtn.classList.toggle('btn-primary', !!ex.isException);
      openBtn.classList.toggle('btn-ghost', !ex.isException);
      openBtn.textContent = ex.isException ? 'מצב חריג פעיל' : 'הגדר מצב חריג';
    }
    });
  },

  profileCurrentModel(t, ev, rules) {
    const prereqs = SignalEngine.prerequisitesFor(t.gradeKey), gradesOn = prereqs.hasSadin;
    const sheet = gradesOn ? GroupAnalyzer.sadinSheet([t], {})[0] : null;
    const sheetSubjects = sheet ? [...sheet.subjects.values()] : [];
    const groupsFor = kw => Store.groupsOf(t.tz).filter(g => !g.reinforcement && Util.matchKeywords(g.subject, kw));
    const classifyCurrent = (avg, subjects, subject) => {
      const events = subjects.flatMap(s => s.events);
      const scored = events.filter(e => e.score != null);
      const counted = scored.some(e => e.weight > 0) ? scored.filter(e => e.weight > 0) : scored;
      const missed = subjects.flatMap(s => [...s.missed.values()]);
      const confirmed = m => {
        const group = Store.groups.get(m.groupId);
        return prereqs.hasGroups && group && group.inFile && group.members.has(t.tz);
      };
      const onlyMissedZeros = avg === 0 && counted.length && counted.every(e =>
        e.score === 0 && subjects.some(s => s.missed.has(e.key)));
      const confirmedMissed = missed.filter(confirmed).length;
      const hasActualFail = counted.some(e => Number(e.score) !== 0 && !passingScore(e.score, subject) &&
        !(e.score === 0 && missed.some(m => m.key === e.key)));
      if (onlyMissedZeros) return { state: counted.every(e => missed.some(m => m.key === e.key && confirmed(m))) ? 'missed' : 'unverified', value: null, missed: confirmedMissed };
      if (avg != null) return { state: passingScore(avg, subject) ? 'ok' : 'fail', value: avg, missed: confirmedMissed, hasActualFail };
      if (missed.length) return { state: confirmedMissed ? 'missed' : 'unverified', value: null, missed: confirmedMissed };
      return null;
    };
    const status = (keywords, groups, subject) => {
      const entries = Store.activeCurrentOf(t.tz).filter(e => Util.matchKeywords(e.subject, keywords));
      const avg = Store.weightedAverage(entries.flatMap(e => e.events)).avg;
      const result = classifyCurrent(avg, sheetSubjects.filter(s => Util.matchKeywords(s.name, keywords)), subject);
      if (result) return result;
      return { state: gradesOn && (entries.length || groups.length) ? 'missing' : 'none', value: null };
    };
    const core = new Map(), majors = new Map(), claimed = [...rules.coreSubjects.map(d => d.keywords)];
    ev.subjects.forEach(s => {
      const def = rules.coreSubjects.find(x => x.id === s.id);
      core.set(s.id, { name: s.name, ...(def ? status(def.keywords, groupsFor(def.keywords), s.name) : { state: 'none', value: null }) });
    });
    ev.major.cands.filter(c => !c.coreId).forEach(c => {
      const def = rules.majors.find(m => m.id === c.id);
      if (def) claimed.push(def.keywords);
      majors.set(c.id, { name: c.name, ...(def ? status(def.keywords, groupsFor(def.keywords), c.name) : { state: 'none', value: null }) });
    });
    const extraMap = new Map();
    const extraOf = name => {
      const key = Util.norm(name);
      if (!key || claimed.some(kw => Util.matchKeywords(name, kw))) return null;
      if (!extraMap.has(key)) extraMap.set(key, { name: String(name).trim(), groups: [], events: [], entries: 0 });
      return extraMap.get(key);
    };
    Store.groupsOf(t.tz).filter(g => !g.reinforcement).forEach(g => { const x = extraOf(g.subject); if (x) x.groups.push(g); });
    Store.activeCurrentOf(t.tz).forEach(e => { const x = extraOf(e.subject); if (x) { x.entries++; x.events.push(...e.events); } });
    const extras = [...extraMap.values()].map(x => {
      const avg = Store.weightedAverage(x.events).avg;
      const result = classifyCurrent(avg, sheetSubjects.filter(s => Util.norm(s.name) === Util.norm(x.name)), x.name);
      return { ...x, ...(result || { value: null, state: gradesOn && (x.entries || x.groups.length) ? 'missing' : 'none' }) };
    })
      .filter(x => x.state !== 'none' && !(x.state === 'missing' && isRoutineDuplicateSubject(x.name)))
      .sort((a, b) => natural(a.name, b.name));
    const rows = [...core.values(), ...majors.values(), ...extras];
    return { core, majors, extras, sheet, failing: rows.filter(r => r.state === 'fail'), missing: rows.filter(r => r.state === 'missing'), any: gradesOn && Store.activeCurrentOf(t.tz).length > 0 };
  },

  currentCell(c) {
    if (!c || c.state === 'none') return '<span class="text-slate-400">–</span>';
    if (c.state === 'missing') return '<span class="miss-grade" title="רשום בקבוצה / יש רשומה בסדין ציונים, אך אין ציון שוטף">חסר ציון</span>';
    if (c.state === 'missed') return '<span class="text-slate-400">—</span>';
    if (c.state === 'unverified') return '<span class="text-slate-500" title="לא ניתן לאמת החמצה ללא שיבוץ מאומת">לא ניתן לאמת</span>';
    const text = E(Util.fmt(c.value, 0));
    return c.state === 'fail'
      ? `<span class="score-alert font-bold">${text} • נכשל</span>`
      : `<span class="text-slate-800 font-normal">${text}</span>`;
  },

  navScrollTarget(tab) {
    if (tab === 'tracking' || tab === 'bagrutPrep') return document.querySelector('#trackingRoot .tracking-scroll');
    if (tab === 'bagrut') return $('bagrut-table');
    if (tab === 'sadin') return document.querySelector('#sadin-table .sticky-scroll') || $('sadin-table');
    if (tab === 'groups') return document.querySelector(this.state.groupsViewMode === 'explorer' ? '#groups-detail .sticky-scroll' : '#groups-table .sticky-scroll');
    return null;
  },

  captureNavOrigin(tz, el) {
    const st = this.state, tab = st.tab;
    const root = (el && el.closest && el.closest('table')) || $(`panel-${tab}`);
    const SEL = '[data-act="openProfile"][data-tz], [data-act="openBoardProfile"][data-tz]';
    let list = [...new Set([...(root ? root.querySelectorAll(SEL) : [])].map(n => n.dataset.tz))];
    if (list.length < 2 || !list.includes(tz)) {
      list = this.filtered(false).map(t => t.tz);
      if (!list.includes(tz)) list = [tz];
    }
    const scroller = this.navScrollTarget(tab), master = $('groups-master'), main = $('mainContent');
    st.navOrigin = {
      tab, tz, orderedTzList: list,
      subView: tab === 'groups' ? st.groupsViewMode : tab === 'sadin' ? st.sadin.view : tab === 'bagrut' ? st.bagrut.drill : '',
      ...(tab === 'sadin' && st.sadin.mode !== 'full' ? { careLens: st.sadin.careLens || SadinView.defaultCareLensId } : {}),
      label: tab === 'sadin' && st.sadin.mode !== 'full' ? 'סימני דאגה' : this.NAV_LABELS[tab] || 'מסך קודם',
      scrollTop: main ? main.scrollTop : 0, windowScrollTop: window.scrollY,
      containerScrollTop: scroller ? scroller.scrollTop : 0, masterScrollTop: tab === 'groups' && master ? master.scrollTop : 0
    };
    try { history.pushState({ sdProfile: true }, ''); this._histPushed = true; } catch (e) { this._histPushed = false; }
  },

  openProfile(tz, el) {
    const o = this.state.navOrigin;
    if (this.state.tab !== 'profile') {
      if (!(this.state.tab === 'tracking' && this.state.tracking.origin)) this.rememberScreenFilters();
      const targetTab = el && el.dataset.section === 'accommodations' ? 'accommodations' : (this.state.profile.activeTab || 'current');
      this.state.profile.activeTab = MAIN_TABS.includes(targetTab) ? targetTab : 'current';
      this.state.profileSection = this.state.profile.activeTab === 'accommodations' ? 'accommodations' : 'overview';
      this.captureNavOrigin(tz, el);
    } else if (o) {
      o.tz = tz;
      if (o.orderedTzList && !o.orderedTzList.includes(tz)) o.orderedTzList = null;
    }
    recordRecentTz(tz);
    this.state.profileTz = tz;
    this.dirty.add('profile');
    this.closeModal();
    this.showTab('profile');
    this.scrollToTop();
  },

  setProfile(tz) {
    recordRecentTz(tz);
    this.state.profileTz = tz;
    if (this.state.navOrigin) this.state.navOrigin.tz = tz;
    this.dirty.add('profile');
    this.renderTab('profile');
    this.scrollToTop();
  },

  profileStep(d) {
    const list = this.profileList();
    const i = list.findIndex(t => t.tz === this.state.profileTz) + d;
    if (list[i]) this.setProfile(list[i].tz);
  },

  renderProfileNav(pos, total) {
    const o = this.state.navOrigin, back = $('profBack'), findBtn = $('profFindBtn'), stepper = $('profStepper');
    const prev = $('profPrev'), next = $('profNext');
    if (back) {
      back.classList.toggle('hidden', !o);
      if (o) back.innerHTML = `<span class="ui-back-arrow" aria-hidden="true">→</span> חזרה ל${E(o.label)}`;
    }
    if (findBtn) findBtn.classList.toggle('hidden', !!o);
    if (stepper) stepper.classList.toggle('hidden', !(o && total > 1));
    if (prev) prev.disabled = pos <= 1;
    if (next) next.disabled = pos >= total;
    setText('profPos', total ? `${pos} מתוך ${total}` : '');
  },

  profBack() {
    if (!this.state.navOrigin) return;
    if (this._histPushed) {
      history.back();
      setTimeout(() => { if (this.state.tab === 'profile' && this.state.navOrigin) this.returnToOrigin(); }, 400);
    } else this.returnToOrigin();
  },

  returnToOrigin() {
    const o = this.state.navOrigin;
    if (!o) return;
    this.state.navOrigin = null;
    this._histPushed = false;
    this.dirty.add('profile');
    if (o.tab === 'sadin' && o.careLens) this.state.sadin.careLens = o.careLens;
    this.showTab(o.tab);
    const main = $('mainContent');
    const apply = () => {
      if (main) main.scrollTop = o.scrollTop;
      window.scrollTo(0, o.windowScrollTop);
      const scroller = this.navScrollTarget(o.tab);
      if (scroller) scroller.scrollTop = o.containerScrollTop;
      const master = $('groups-master');
      if (master && o.tab === 'groups') master.scrollTop = o.masterScrollTop;
    };
    apply();
    setTimeout(() => {
      apply();
      const panel = $(`panel-${o.tab}`);
      const hit = panel && [...panel.querySelectorAll('[data-tz]')].find(n => n.dataset.tz === o.tz && /^(openProfile|openBoardProfile)$/.test(n.dataset.act));
      const row = hit && (hit.closest('tr') || hit);
      if (!row) return;
      const box = (this.navScrollTarget(o.tab) || main).getBoundingClientRect(), r = row.getBoundingClientRect();
      if (r.top < box.top + 40 || r.bottom > box.bottom) row.scrollIntoView({ block: 'center' });
      row.classList.add('nav-flash');
      setTimeout(() => row.classList.remove('nav-flash'), 2600);
    }, 30);
  },

  scrollToTop() {
    const main = $('mainContent');
    if (main) main.scrollTop = 0;
    window.scrollTo({ top: 0 });
  },

  saveProfileField(patch) {
    const tz = this.state.profileTz;
    if (!tz) return;
    const res = Config.setException(tz, patch);
    if (Object.prototype.hasOwnProperty.call(patch, 'note')) setText('profile-note-status', res.ok === false ? 'השמירה נכשלה' : 'ההערה נשמרה');
    this.toast(res.ok === false ? res.error : 'נשמר', res.ok === false ? 'error' : 'ok');
  }
  };
})();
