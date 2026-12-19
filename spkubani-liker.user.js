// ==UserScript==
// @name         СПКубани - лайки
// @namespace    https://github.com/21smr/spkubani-liker
// @version      2.2.0
// @description  Ставит «Нравится» на новости организаторов и отзывы на spkubani.club с выбором дат, частоты и паузой
// @author       21smr
// @match        https://spkubani.club/*
// @icon         https://raw.githubusercontent.com/21smr/spkubani-liker/main/extension/icon.png
// @updateURL    https://raw.githubusercontent.com/21smr/spkubani-liker/main/spkubani-liker.user.js
// @downloadURL  https://raw.githubusercontent.com/21smr/spkubani-liker/main/spkubani-liker.user.js
// @grant        GM_getValue
// @grant        GM_setValue
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  if (window.top !== window.self) return;
  if (document.getElementById('spk-liker-host')) return;

  // Хранилище: GM_* (переживает F5 и сохраняется между вкладками), с запасным localStorage
  const STORE_PREFIX = 'spk_liker_v2_';
  function storeGet(key, defVal = null) {
    try {
      if (typeof GM_getValue === 'function') return GM_getValue(key, defVal);
    } catch (_) {}
    try {
      const raw = localStorage.getItem(STORE_PREFIX + key);
      return raw === null ? defVal : JSON.parse(raw);
    } catch (_) {
      return defVal;
    }
  }
  function storeSet(key, val) {
    try {
      if (typeof GM_setValue === 'function') {
        GM_setValue(key, val);
        return;
      }
    } catch (_) {}
    try {
      localStorage.setItem(STORE_PREFIX + key, JSON.stringify(val));
    } catch (_) {}
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const MONTHS = {
    'янв': 1, 'фев': 2, 'мар': 3, 'апр': 4, 'май': 5, 'мая': 5,
    'июн': 6, 'июл': 7, 'авг': 8, 'сен': 9, 'окт': 10, 'ноя': 11, 'дек': 12,
  };

  function moscowDateStr(offsetDays = 0) {
    const msk = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Moscow' }).format(new Date());
    if (!offsetDays) return msk;
    const [y, m, d] = msk.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + offsetDays)).toISOString().slice(0, 10);
  }

  function formatRuDate(iso) {
    if (!iso) return '';
    const [y, m, d] = iso.split('-');
    return `${d}.${m}.${y}`;
  }

  function parseSiteDate(rawText) {
    const t = (rawText || '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (!t) return null;
    if (t.includes('сегодня')) return moscowDateStr(0);
    if (t.includes('вчера')) return moscowDateStr(-1);

    const mWord = t.match(/(\d{1,2})\s+([а-яё]{3})[а-яё]*(?:\s+(\d{4}))?/);
    if (mWord) {
      const month = MONTHS[mWord[2]];
      if (month) {
        const day = String(Number(mWord[1])).padStart(2, '0');
        const year = mWord[3] || moscowDateStr(0).slice(0, 4);
        return `${year}-${String(month).padStart(2, '0')}-${day}`;
      }
    }

    const mNum = t.match(/(\d{2})\.(\d{2})\.(\d{4})/);
    if (mNum) return `${mNum[3]}-${mNum[2]}-${mNum[1]}`;

    return null;
  }

  function nextStep(freqMode, freqN) {
    if (freqMode === 'every_n') return Math.max(2, freqN);
    if (freqMode === 'random') {
      const n = Math.max(2, freqN);
      const lo = Math.max(1, Math.floor(n * 0.6));
      const hi = Math.ceil(n * 1.4);
      return lo + Math.floor(Math.random() * (hi - lo + 1));
    }
    return 1;
  }

  const SECTIONS = {
    news: {
      title: 'Новости',
      url: (p) => `/orgNews?page=${p}`,
      itemSel: '#orgNewsListBelt > .org-news-list-belt__i.jsNewsItem',
      dateSel: '.org-news-list-belt__utitle-date',
    },
    responses: {
      title: 'Отзывы',
      url: (p) => `/responses?page=${p}`,
      itemSel: '.response-list > .response-list__i',
      dateSel: '.response-meta__date',
    },
  };

  const INIT_RE = /componentLike\(\{\s*objectID:\s*(\d+),\s*objectType:\s*(\d+),\s*isSet:\s*JSON\.parse\("(\w+)"[\s\S]*?isAuth:\s*JSON\.parse\("(\w+)"/g;

  function parsePage(html, sec) {
    const doc = new DOMParser().parseFromString(html, 'text/html');

    const scriptMap = new Map();
    let isAuthFromScript = null;
    for (const m of html.matchAll(INIT_RE)) {
      const id = m[1];
      const type = m[2];
      const isSet = m[3].toLowerCase() === 'true';
      const isAuth = m[4].toLowerCase() === 'true';
      if (isAuthFromScript === null) isAuthFromScript = isAuth;
      scriptMap.set(`${type}_${id}`, { isSet, isAuth });
    }

    const cards = [...doc.querySelectorAll(sec.itemSel)];
    const items = [];
    for (const card of cards) {
      const likeEl = card.querySelector('.jsLikeBtn[id^="componentLikeWrapper"]');
      if (!likeEl) continue;
      const mId = likeEl.id.match(/^componentLikeWrapper(\d+)_(\d+)$/);
      if (!mId) continue;
      const type = mId[1];
      const id = mId[2];
      const domSet = likeEl.classList.contains('component-like-wrapper_set');
      const fromScript = scriptMap.get(`${type}_${id}`);
      const isSet = domSet || Boolean(fromScript && fromScript.isSet);
      const dateEl = card.querySelector(sec.dateSel);
      const dateStr = parseSiteDate(dateEl ? dateEl.textContent : '');
      items.push({ id, type, isSet, dateStr });
    }

    let maxPage = 1;
    for (const a of doc.querySelectorAll('.pager a[href*="page="]')) {
      const m = (a.getAttribute('href') || '').match(/[?&]page=(\d+)/);
      if (m) maxPage = Math.max(maxPage, Number(m[1]));
    }

    const dates = items.map((x) => x.dateStr).filter(Boolean);
    const firstDate = dates[0] || null;
    const lastDate = dates[dates.length - 1] || null;

    const isAuth = isAuthFromScript !== null
      ? isAuthFromScript
      : Boolean(doc.querySelector('a[href*="/user/logout"], a[href*="/user/bookmarks"]'));

    return { items, isAuth, maxPage, firstDate, lastDate };
  }

  // === UI в Shadow DOM (стили сайта не ломают панель) ===
  const host = document.createElement('div');
  host.id = 'spk-liker-host';
  host.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:2147483647;';
  document.body.appendChild(host);

  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
    <style>
      * { box-sizing: border-box; font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; }
      #fab {
        display: flex; align-items: center; gap: 7px;
        background: #e53935; color: #fff; border: 0; border-radius: 999px;
        padding: 10px 16px; font-size: 14px; font-weight: 700; cursor: pointer;
        box-shadow: 0 6px 20px rgba(229, 57, 53, 0.42);
        transition: transform 0.12s ease, background 0.15s ease;
      }
      #fab:hover { background: #d32f2f; transform: translateY(-1px); }
      #fab.running { background: #f59e0b; box-shadow: 0 6px 20px rgba(245, 158, 11, 0.45); }
      #fab.paused { background: #2e7d32; box-shadow: 0 6px 20px rgba(46, 125, 50, 0.45); }
      #panel {
        width: 340px; max-height: calc(100vh - 80px); overflow-y: auto;
        background: #fff; color: #222; border: 1px solid #d1d5db; border-radius: 14px;
        padding: 14px; box-shadow: 0 12px 36px rgba(15, 23, 42, 0.22);
        margin-bottom: 10px; font-size: 14px; line-height: 1.4;
      }
      .hidden { display: none !important; }
      .header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; }
      .header h1 { font-size: 16px; margin: 0; }
      .close-btn {
        background: transparent; border: 0; font-size: 18px; line-height: 1;
        color: #666; cursor: pointer; padding: 2px 6px; border-radius: 6px;
      }
      .close-btn:hover { background: #f1f5f9; color: #111; }
      .row { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin: 8px 0; }
      .row label { flex: 1; font-size: 13.5px; }
      select, input[type="number"], input[type="date"] {
        font-size: 13px; padding: 4px 6px; border: 1px solid #ccc; border-radius: 6px; background: #fff; color: #111;
      }
      select { width: 182px; }
      input[type="number"] { width: 76px; }
      input[type="date"] { width: 134px; }
      .sub { background: #f8f8f8; border: 1px solid #e6e6e6; border-radius: 8px; padding: 8px 10px; margin: 6px 0; }
      .sub .row { margin: 4px 0; }
      .hint { font-size: 12px; color: #666; margin: 4px 0 0; }
      .action-btn {
        width: 100%; font-size: 15px; font-weight: 600; padding: 10px; margin-top: 8px;
        border: 0; border-radius: 8px; cursor: pointer;
      }
      #start { background: #e53935; color: #fff; }
      #start:hover { background: #d32f2f; }
      #stop { background: #f59e0b; color: #fff; }
      #stop:hover { background: #d97706; }
      #resume { background: #2e7d32; color: #fff; }
      #resume:hover { background: #1b5e20; }
      #finish { background: #e0e0e0; color: #222; font-size: 14px; padding: 8px; }
      #finish:hover { background: #d0d0d0; }
      #sessionBox {
        background: #fff8e1; border: 1px solid #ffe082; border-radius: 8px;
        padding: 8px 10px; margin-top: 8px; font-size: 12px; color: #5d4037;
      }
      #status {
        margin-top: 10px; padding: 8px 10px; background: #f4f4f4; border-radius: 6px;
        min-height: 44px; font-size: 13px; white-space: pre-line;
      }
      .disabled { opacity: 0.55; pointer-events: none; }
    </style>

    <div id="panel" class="hidden">
      <div class="header">
        <h1>❤ Лайки на СПКубани <span style="font-size:11px;color:#888;font-weight:400;">v2.2</span></h1>
        <button class="close-btn" id="closePanel" title="Свернуть">✕</button>
      </div>

      <div id="settingsWrap">
        <div class="row">
          <label for="mode">Что лайкать</label>
          <select id="mode">
            <option value="news">Новости организаторов</option>
            <option value="responses">Отзывы</option>
            <option value="both">Новости + Отзывы</option>
          </select>
        </div>

        <div class="row">
          <label for="dateMode">Период</label>
          <select id="dateMode">
            <option value="today">Только сегодня</option>
            <option value="today_yesterday">Сегодня и вчера</option>
            <option value="days">Последние N дней</option>
            <option value="single">Конкретная дата</option>
            <option value="range">Диапазон дат</option>
            <option value="until_liked">До уже лайкнутых</option>
          </select>
        </div>

        <div id="daysBox" class="sub hidden">
          <div class="row">
            <label for="daysCount">За сколько дней (вкл. сегодня)</label>
            <input id="daysCount" type="number" min="1" max="365" value="3">
          </div>
        </div>

        <div id="singleBox" class="sub hidden">
          <div class="row">
            <label for="singleDate">Дата</label>
            <input id="singleDate" type="date">
          </div>
        </div>

        <div id="rangeBox" class="sub hidden">
          <div class="row">
            <label for="dateFrom">С даты</label>
            <input id="dateFrom" type="date">
          </div>
          <div class="row">
            <label for="dateTo">По дату</label>
            <input id="dateTo" type="date">
          </div>
        </div>

        <div id="untilBox" class="sub hidden">
          <div class="row">
            <label for="stopStreak">Стоп после лайкнутых подряд</label>
            <input id="stopStreak" type="number" min="1" max="50" value="5">
          </div>
          <div class="hint">Идёт с 1-й страницы и сам останавливается на уже лайкнутых.</div>
        </div>

        <div class="row">
          <label for="freqMode">Частота</label>
          <select id="freqMode">
            <option value="all">Все подряд</option>
            <option value="random">Случайно (~каждый N-й)</option>
            <option value="every_n">Строго каждый N-й</option>
          </select>
        </div>

        <div id="freqBox" class="sub hidden">
          <div class="row">
            <label for="freqN">Каждый какой пост (N)</label>
            <input id="freqN" type="number" min="2" max="50" value="3">
          </div>
          <div class="hint" id="freqHint"></div>
        </div>

        <div class="row">
          <label for="delay">Пауза между лайками, сек</label>
          <input id="delay" type="number" min="0.5" max="60" step="0.5" value="2.5">
        </div>
      </div>

      <div id="sessionBox" class="hidden"></div>

      <button id="start" class="action-btn">Поставить лайки</button>
      <button id="stop" class="action-btn hidden">Пауза</button>
      <button id="resume" class="action-btn hidden">▶ Продолжить</button>
      <button id="finish" class="action-btn hidden">✕ Завершить сессию</button>

      <div id="status">Войдите в аккаунт на сайте и нажмите «Поставить лайки».</div>
    </div>

    <div style="display:flex;justify-content:flex-end;">
      <button id="fab" title="Открыть СПКубани - лайки">❤ Лайки</button>
    </div>
  `;

  const $ = (id) => shadow.getElementById(id);

  let isRunning = false;
  let stopRequested = false;
  let currentSession = storeGet('session', null);
  let currentStatusText = storeGet('statusText', 'Войдите в аккаунт на сайте и нажмите «Поставить лайки».');

  // Восстановление настроек
  const savedCfg = storeGet('cfg', {});
  const today = moscowDateStr(0);
  $('mode').value = savedCfg.mode || 'news';
  $('dateMode').value = savedCfg.dateMode || 'today';
  $('daysCount').value = savedCfg.daysCount || 3;
  $('singleDate').value = savedCfg.singleDate || today;
  $('dateFrom').value = savedCfg.dateFrom || today;
  $('dateTo').value = savedCfg.dateTo || today;
  $('stopStreak').value = savedCfg.stopStreak || 5;
  $('freqMode').value = savedCfg.freqMode || 'all';
  $('freqN').value = savedCfg.freqN || 3;
  $('delay').value = savedCfg.delay || 2.5;

  function updateVisibility() {
    const dm = $('dateMode').value;
    $('daysBox').classList.toggle('hidden', dm !== 'days');
    $('singleBox').classList.toggle('hidden', dm !== 'single');
    $('rangeBox').classList.toggle('hidden', dm !== 'range');
    $('untilBox').classList.toggle('hidden', dm !== 'until_liked');

    const fm = $('freqMode').value;
    $('freqBox').classList.toggle('hidden', fm === 'all');
    const n = Math.max(2, parseInt($('freqN').value, 10) || 3);
    if (fm === 'random') {
      const lo = Math.max(1, Math.floor(n * 0.6));
      const hi = Math.ceil(n * 1.4);
      $('freqHint').textContent = `Случайный шаг от ${lo} до ${hi} постов (в среднем каждый ${n}-й).`;
    } else if (fm === 'every_n') {
      $('freqHint').textContent = `Ставит лайк ровно на каждый ${n}-й нелайкнутый пост.`;
    }
  }

  function renderUI() {
    const paused = !isRunning && Boolean(currentSession && currentSession.active);
    $('status').textContent = currentStatusText;

    $('settingsWrap').classList.toggle('disabled', isRunning || paused);
    $('start').classList.toggle('hidden', isRunning || paused);
    $('stop').classList.toggle('hidden', !isRunning);
    $('resume').classList.toggle('hidden', !paused);
    $('finish').classList.toggle('hidden', !paused);

    const fab = $('fab');
    fab.classList.toggle('running', isRunning);
    fab.classList.toggle('paused', paused);
    if (isRunning && currentSession) {
      fab.textContent = `❤ ${currentSession.totalLiked}...`;
    } else if (paused && currentSession) {
      fab.textContent = `⏸ Пауза (${currentSession.totalLiked})`;
    } else {
      fab.textContent = '❤ Лайки';
    }

    if (paused && currentSession) {
      $('sessionBox').textContent = `Сессия на паузе: ${currentSession.label} (стр. ${currentSession.page}, поставлено: ${currentSession.totalLiked}). Можно продолжить или завершить.`;
      $('sessionBox').classList.remove('hidden');
    } else {
      $('sessionBox').classList.add('hidden');
    }
  }

  function report(text, running = true) {
    currentStatusText = text;
    isRunning = running;
    storeSet('statusText', text);
    renderUI();
  }

  function saveSession(sess) {
    currentSession = sess;
    storeSet('session', sess);
    renderUI();
  }

  async function fetchWithRetry(url, attempts = 3) {
    let lastErr = null;
    for (let i = 1; i <= attempts; i++) {
      try {
        const r = await fetch(url, { credentials: 'include' });
        if (r.ok) return r;
        if (r.status >= 500 && i < attempts) {
          await sleep(2500 * i);
          continue;
        }
        return r;
      } catch (e) {
        lastErr = e;
        if (i < attempts) {
          if (stopRequested) throw e;
          await sleep(3000 * i);
        }
      }
    }
    throw lastErr || new Error('Failed to fetch');
  }

  async function runLiker(resume) {
    if (isRunning) return;
    isRunning = true;
    stopRequested = false;

    let sess;
    if (resume && currentSession && currentSession.active) {
      sess = { ...currentSession };
    } else {
      const mode = $('mode').value;
      const dateMode = $('dateMode').value;
      const daysCount = Math.max(1, Math.min(365, parseInt($('daysCount').value, 10) || 3));
      const singleDate = $('singleDate').value || moscowDateStr(0);
      let dateFrom = $('dateFrom').value || moscowDateStr(0);
      let dateTo = $('dateTo').value || moscowDateStr(0);
      if (dateMode === 'range' && dateFrom > dateTo) {
        [dateFrom, dateTo] = [dateTo, dateFrom];
        $('dateFrom').value = dateFrom;
        $('dateTo').value = dateTo;
      }
      const stopStreak = Math.max(1, Math.min(50, parseInt($('stopStreak').value, 10) || 5));
      const freqMode = $('freqMode').value;
      const freqN = Math.max(2, Math.min(50, parseInt($('freqN').value, 10) || 3));
      const rawDelay = parseFloat(String($('delay').value).replace(',', '.'));
      const delay = Math.max(0.5, Math.min(60, Number.isFinite(rawDelay) ? rawDelay : 2.5));

      storeSet('cfg', {
        mode, dateMode, daysCount, singleDate, dateFrom, dateTo, stopStreak, freqMode, freqN, delay,
      });

      let filterFrom = null;
      let filterTo = null;
      if (dateMode === 'today') {
        filterFrom = moscowDateStr(0);
        filterTo = filterFrom;
      } else if (dateMode === 'today_yesterday') {
        filterFrom = moscowDateStr(-1);
        filterTo = moscowDateStr(0);
      } else if (dateMode === 'days') {
        filterFrom = moscowDateStr(-(daysCount - 1));
        filterTo = moscowDateStr(0);
      } else if (dateMode === 'single') {
        filterFrom = singleDate;
        filterTo = singleDate;
      } else if (dateMode === 'range') {
        filterFrom = dateFrom;
        filterTo = dateTo;
      }

      const modeTitle = mode === 'both' ? 'Новости + Отзывы' : (mode === 'responses' ? 'Отзывы' : 'Новости');
      const periodTitle = filterFrom
        ? (filterFrom === filterTo ? formatRuDate(filterFrom) : `${formatRuDate(filterFrom)} - ${formatRuDate(filterTo)}`)
        : 'До уже лайкнутых';

      sess = {
        active: true,
        queue: mode === 'both' ? ['news', 'responses'] : [mode],
        secIdx: 0,
        page: 0,
        totalPages: 0,
        lastItemId: null,
        dateMode,
        filterFrom,
        filterTo,
        stopStreak,
        likedStreak: 0,
        freqMode,
        freqN,
        countdown: freqMode === 'random' ? Math.floor(Math.random() * Math.max(1, freqN)) + 1 : 1,
        delay,
        totalLiked: 0,
        totalSkipped: 0,
        totalFreqSkipped: 0,
        label: `${modeTitle} (${periodTitle})`,
      };
    }

    function statsLine() {
      const f = sess.totalFreqSkipped ? `, по шагу: ${sess.totalFreqSkipped}` : '';
      return `Поставлено: ${sess.totalLiked}, уже были: ${sess.totalSkipped}${f}`;
    }

    try {
      saveSession(sess);

      for (; sess.secIdx < sess.queue.length; sess.secIdx++) {
        const secKey = sess.queue[sess.secIdx];
        const sec = SECTIONS[secKey];
        const cache = new Map();

        async function loadPage(p) {
          if (cache.has(p)) return cache.get(p);
          const resp = await fetchWithRetry(sec.url(p));
          if (!resp.ok) throw new Error(`HTTP ${resp.status} (${sec.title}, стр. ${p})`);
          const html = await resp.text();
          const parsed = parsePage(html, sec);
          cache.set(p, parsed);
          return parsed;
        }

        if (!sess.page) {
          report(`${sec.title}: открываю стр. 1...\n${statsLine()}`);
          const page1 = await loadPage(1);

          if (!page1.items.length) {
            saveSession(sess);
            report(`Сайт не отдал список (${sec.title}, стр. 1). Обновите страницу (F5) и нажмите «Продолжить».\n${statsLine()}`, false);
            return;
          }
          if (!page1.isAuth) {
            saveSession(null);
            report('Вы не вошли в аккаунт. Нажмите «Войти» на сайте, затем снова запустите.', false);
            return;
          }

          sess.totalPages = page1.maxPage || 1;
          sess.page = 1;

          if (sess.filterTo && page1.lastDate && page1.lastDate > sess.filterTo && sess.totalPages > 1) {
            let lo = 2;
            let hi = sess.totalPages;
            let ans = sess.totalPages;
            while (lo <= hi) {
              if (stopRequested) {
                sess.page = 0;
                saveSession(sess);
                report(`На паузе.\n${statsLine()}`, false);
                return;
              }
              const mid = Math.floor((lo + hi) / 2);
              report(`${sec.title}: ищу ${formatRuDate(sess.filterTo)} (стр. ${mid} из ${sess.totalPages})...\n${statsLine()}`);
              await sleep(700 + Math.random() * 400);
              const data = await loadPage(mid);
              if (!data.items.length) {
                hi = mid - 1;
                continue;
              }
              if (data.lastDate && data.lastDate <= sess.filterTo) {
                ans = mid;
                hi = mid - 1;
              } else {
                lo = mid + 1;
              }
            }
            sess.page = ans;
          }
          saveSession(sess);
        }

        let stopSection = false;

        for (; sess.page <= (sess.totalPages || 9999) && !stopSection; sess.page++) {
          if (stopRequested) {
            saveSession(sess);
            report(`На паузе (${sec.title}, стр. ${sess.page}).\n${statsLine()}`, false);
            return;
          }

          const data = await loadPage(sess.page);
          if (!data.items.length) {
            saveSession(sess);
            report(`Сайт не отдал список (${sec.title}, стр. ${sess.page}). Обновите страницу (F5) и нажмите «Продолжить».\n${statsLine()}`, false);
            return;
          }
          if (!data.isAuth) {
            saveSession(sess);
            report(`Сессия входа прервалась. Войдите на сайте и нажмите «Продолжить».\n${statsLine()}`, false);
            return;
          }
          if (data.maxPage > sess.totalPages) sess.totalPages = data.maxPage;

          const dateLabel = data.firstDate ? ` (${formatRuDate(data.firstDate)})` : '';
          report(`${sec.title}: стр. ${sess.page}${dateLabel}...\n${statsLine()}`);

          let startIdx = 0;
          if (sess.lastItemId) {
            const found = data.items.findIndex((x) => x.id === sess.lastItemId);
            if (found >= 0) startIdx = found + 1;
          }

          for (let i = startIdx; i < data.items.length; i++) {
            const item = data.items[i];

            if (stopRequested) {
              saveSession(sess);
              report(`На паузе (${sec.title}, стр. ${sess.page}).\n${statsLine()}`, false);
              return;
            }

            if (sess.filterFrom && item.dateStr) {
              if (item.dateStr < sess.filterFrom) {
                stopSection = true;
                break;
              }
              if (sess.filterTo && item.dateStr > sess.filterTo) {
                sess.lastItemId = item.id;
                continue;
              }
            }

            if (item.isSet) {
              sess.totalSkipped++;
              sess.likedStreak++;
              sess.lastItemId = item.id;
              if (sess.dateMode === 'until_liked' && sess.likedStreak >= sess.stopStreak) {
                stopSection = true;
                break;
              }
              continue;
            }

            sess.likedStreak = 0;

            if (sess.freqMode !== 'all') {
              sess.countdown--;
              if (sess.countdown > 0) {
                sess.totalFreqSkipped++;
                sess.lastItemId = item.id;
                continue;
              }
              sess.countdown = nextStep(sess.freqMode, sess.freqN);
            }

            const r = await fetchWithRetry(`/like/set?type=${item.type}&id=${item.id}`);
            if (!r.ok) {
              saveSession(sess);
              report(`Ошибка сервера (${r.status}). Можно обновить страницу и нажать «Продолжить».\n${statsLine()}`, false);
              return;
            }

            const ct = (r.headers.get('content-type') || '').toLowerCase();
            if (ct.includes('text/html')) {
              const body = await r.text();
              if (/anubis|proof-of-work|making sure you/i.test(body)) {
                saveSession(sess);
                report(`Сработала защита сайта (Anubis). Обновите вкладку (F5) и нажмите «Продолжить».\n${statsLine()}`, false);
                return;
              }
            }

            sess.totalLiked++;
            sess.lastItemId = item.id;
            saveSession(sess);

            const curDate = item.dateStr ? ` (${formatRuDate(item.dateStr)})` : dateLabel;
            report(`${sec.title}: стр. ${sess.page}${curDate}\n${statsLine()}`);
            await sleep(sess.delay * 1000 * (0.8 + Math.random() * 0.4));
          }

          sess.lastItemId = null;
          saveSession(sess);

          if (!stopSection && sess.page < sess.totalPages) {
            await sleep(900 + Math.random() * 500);
          }
        }

        sess.page = 0;
        sess.totalPages = 0;
        sess.lastItemId = null;
        sess.likedStreak = 0;
        saveSession(sess);
      }

      saveSession(null);
      report(`Готово! ✔\n${statsLine()}`, false);
    } catch (e) {
      saveSession(sess);
      report(`Ошибка сети: ${e.message}\nНажмите «Продолжить» (или обновите страницу F5 и продолжите).\n${statsLine()}`, false);
    } finally {
      isRunning = false;
      renderUI();
    }
  }

  // События UI
  $('fab').addEventListener('click', () => $('panel').classList.toggle('hidden'));
  $('closePanel').addEventListener('click', () => $('panel').classList.add('hidden'));
  $('dateMode').addEventListener('change', updateVisibility);
  $('freqMode').addEventListener('change', updateVisibility);
  $('freqN').addEventListener('input', updateVisibility);

  $('start').addEventListener('click', () => runLiker(false));
  $('stop').addEventListener('click', () => { stopRequested = true; });
  $('resume').addEventListener('click', () => runLiker(true));
  $('finish').addEventListener('click', () => {
    const prev = currentSession;
    const summary = prev
      ? `Сессия завершена.\nПоставлено: ${prev.totalLiked}, уже были: ${prev.totalSkipped}` + (prev.totalFreqSkipped ? `, по шагу: ${prev.totalFreqSkipped}` : '')
      : 'Сессия завершена.';
    saveSession(null);
    report(summary, false);
  });

  updateVisibility();
  renderUI();
})();
