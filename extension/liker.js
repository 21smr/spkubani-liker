// Запускается во вкладке spkubani.club (с куками вошедшего пользователя).
// Поддерживает новости организаторов (/orgNews, type=1) и отзывы (/responses, type=0).
// Выбор дат (с бинарным поиском), частота (все / каждый N-й / случайно ~N-й),
// автоповтор при сетевых сбоях и пауза/продолжение сессии.
(async () => {
  if (window.__spkLikerRunning) return;
  window.__spkLikerRunning = true;

  const store = chrome.storage.local;
  const get = (keys) => new Promise((r) => store.get(keys, r));
  const set = (obj) => new Promise((r) => store.set(obj, r));
  const report = (text, running = true) => set({ state: { text, running } });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const isStopped = async () => Boolean((await get('stop')).stop);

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
          if (await isStopped()) throw e;
          await sleep(3000 * i);
        }
      }
    }
    throw lastErr || new Error('Failed to fetch');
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

  const cfg = await get([
    'mode', 'dateMode', 'daysCount', 'singleDate', 'dateFrom', 'dateTo',
    'stopStreak', 'freqMode', 'freqN', 'delay', 'resumeMode', 'session',
  ]);

  let sess;
  if (cfg.resumeMode && cfg.session && cfg.session.active) {
    sess = { ...cfg.session };
  } else {
    const mode = cfg.mode || 'news';
    const dateMode = cfg.dateMode || 'today';
    let filterFrom = null;
    let filterTo = null;
    if (dateMode === 'today') {
      filterFrom = moscowDateStr(0);
      filterTo = filterFrom;
    } else if (dateMode === 'today_yesterday') {
      filterFrom = moscowDateStr(-1);
      filterTo = moscowDateStr(0);
    } else if (dateMode === 'days') {
      const n = Math.max(1, cfg.daysCount || 3);
      filterFrom = moscowDateStr(-(n - 1));
      filterTo = moscowDateStr(0);
    } else if (dateMode === 'single') {
      filterFrom = cfg.singleDate || moscowDateStr(0);
      filterTo = filterFrom;
    } else if (dateMode === 'range') {
      let a = cfg.dateFrom || moscowDateStr(0);
      let b = cfg.dateTo || moscowDateStr(0);
      if (a > b) [a, b] = [b, a];
      filterFrom = a;
      filterTo = b;
    }

    const modeTitle = mode === 'both' ? 'Новости + Отзывы' : (mode === 'responses' ? 'Отзывы' : 'Новости');
    const periodTitle = filterFrom
      ? (filterFrom === filterTo ? formatRuDate(filterFrom) : `${formatRuDate(filterFrom)} - ${formatRuDate(filterTo)}`)
      : 'До уже лайкнутых';

    const freqMode = cfg.freqMode || 'all';
    const freqN = cfg.freqN || 3;

    sess = {
      active: true,
      queue: mode === 'both' ? ['news', 'responses'] : [mode],
      secIdx: 0,
      page: 0, // 0 = ещё не искали стартовую страницу раздела
      totalPages: 0,
      lastItemId: null,
      dateMode,
      filterFrom,
      filterTo,
      stopStreak: cfg.stopStreak || 5,
      likedStreak: 0,
      freqMode,
      freqN,
      countdown: freqMode === 'random' ? Math.floor(Math.random() * Math.max(1, freqN)) + 1 : 1,
      delay: cfg.delay || 2.5,
      totalLiked: 0,
      totalSkipped: 0,
      totalFreqSkipped: 0,
      label: `${modeTitle} (${periodTitle})`,
    };
  }

  const saveSession = () => set({ session: sess });

  function statsLine() {
    const f = sess.totalFreqSkipped ? `, по шагу: ${sess.totalFreqSkipped}` : '';
    return `Поставлено: ${sess.totalLiked}, уже были: ${sess.totalSkipped}${f}`;
  }

  try {
    await saveSession();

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

      // Если начинаем раздел с нуля (не резюме на конкретной странице)
      if (!sess.page) {
        report(`${sec.title}: открываю стр. 1...\n${statsLine()}`);
        const page1 = await loadPage(1);

        if (!page1.items.length) {
          await saveSession();
          report(`Сайт не отдал список (${sec.title}, стр. 1). Обновите страницу (F5) и нажмите «Продолжить».\n${statsLine()}`, false);
          return;
        }
        if (!page1.isAuth) {
          await set({ session: null });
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
            if (await isStopped()) {
              sess.page = 0; // при продолжении найдёт дату заново
              await saveSession();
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
        await saveSession();
      }

      let stopSection = false;

      for (; sess.page <= (sess.totalPages || 9999) && !stopSection; sess.page++) {
        if (await isStopped()) {
          await saveSession();
          report(`На паузе (${sec.title}, стр. ${sess.page}).\n${statsLine()}`, false);
          return;
        }

        const data = await loadPage(sess.page);
        if (!data.items.length) {
          await saveSession();
          report(`Сайт не отдал список (${sec.title}, стр. ${sess.page}). Обновите страницу (F5) и нажмите «Продолжить».\n${statsLine()}`, false);
          return;
        }
        if (!data.isAuth) {
          await saveSession();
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

          if (await isStopped()) {
            await saveSession();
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

          // Проверка частоты (все / строго каждый N-й / случайно ~N-й)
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
            await saveSession();
            report(`Ошибка сервера (${r.status}). Можно обновить страницу и нажать «Продолжить».\n${statsLine()}`, false);
            return;
          }

          // Проверка, не подсунул ли Anubis HTML-страницу проверки со статусом 200
          const ct = (r.headers.get('content-type') || '').toLowerCase();
          if (ct.includes('text/html')) {
            const body = await r.text();
            if (/anubis|proof-of-work|making sure you/i.test(body)) {
              await saveSession();
              report(`Сработала защита сайта (Anubis). Обновите вкладку (F5) и нажмите «Продолжить».\n${statsLine()}`, false);
              return;
            }
          }

          sess.totalLiked++;
          sess.lastItemId = item.id;
          await saveSession();

          const curDate = item.dateStr ? ` (${formatRuDate(item.dateStr)})` : dateLabel;
          report(`${sec.title}: стр. ${sess.page}${curDate}\n${statsLine()}`);
          await sleep(sess.delay * 1000 * (0.8 + Math.random() * 0.4));
        }

        sess.lastItemId = null;
        await saveSession();

        if (!stopSection && sess.page < sess.totalPages) {
          await sleep(900 + Math.random() * 500);
        }
      }

      // Сброс состояния раздела перед переходом к следующему (для режима «Новости + Отзывы»)
      sess.page = 0;
      sess.totalPages = 0;
      sess.lastItemId = null;
      sess.likedStreak = 0;
      await saveSession();
    }

    await set({ session: null });
    report(`Готово! ✔\n${statsLine()}`, false);
  } catch (e) {
    await saveSession();
    report(`Ошибка сети: ${e.message}\nНажмите «Продолжить» (или обновите страницу F5 и продолжите).\n${statsLine()}`, false);
  } finally {
    window.__spkLikerRunning = false;
  }
})();
