const $ = (id) => document.getElementById(id);

function getMoscowToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Moscow' }).format(new Date());
}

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

let currentState = null;
let currentSession = null;

function renderUI() {
  const running = Boolean(currentState && currentState.running);
  const paused = !running && Boolean(currentSession && currentSession.active);

  if (currentState && currentState.text) {
    $('status').textContent = currentState.text;
  }

  $('settingsWrap').classList.toggle('disabled', running || paused);
  $('start').classList.toggle('hidden', running || paused);
  $('stop').classList.toggle('hidden', !running);
  $('resume').classList.toggle('hidden', !paused);
  $('finish').classList.toggle('hidden', !paused);

  if (paused && currentSession) {
    $('sessionBox').textContent = `Сессия на паузе: ${currentSession.label} (стр. ${currentSession.page}, поставлено: ${currentSession.totalLiked}). Можно продолжить или завершить.`;
    $('sessionBox').classList.remove('hidden');
  } else {
    $('sessionBox').classList.add('hidden');
  }
}

const today = getMoscowToday();
$('singleDate').value = today;
$('dateFrom').value = today;
$('dateTo').value = today;

const SETTING_KEYS = [
  'state', 'session', 'mode', 'dateMode', 'daysCount',
  'singleDate', 'dateFrom', 'dateTo', 'stopStreak',
  'freqMode', 'freqN', 'delay',
];

chrome.storage.local.get(SETTING_KEYS, (s) => {
  if (s.mode) $('mode').value = s.mode;
  if (s.dateMode) $('dateMode').value = s.dateMode;
  if (s.daysCount) $('daysCount').value = s.daysCount;
  if (s.singleDate) $('singleDate').value = s.singleDate;
  if (s.dateFrom) $('dateFrom').value = s.dateFrom;
  if (s.dateTo) $('dateTo').value = s.dateTo;
  if (s.stopStreak) $('stopStreak').value = s.stopStreak;
  if (s.freqMode) $('freqMode').value = s.freqMode;
  if (s.freqN) $('freqN').value = s.freqN;
  if (s.delay) $('delay').value = s.delay;
  currentState = s.state || null;
  currentSession = s.session || null;
  updateVisibility();
  renderUI();
});

$('dateMode').addEventListener('change', updateVisibility);
$('freqMode').addEventListener('change', updateVisibility);
$('freqN').addEventListener('input', updateVisibility);

chrome.storage.onChanged.addListener((ch) => {
  if (ch.state) currentState = ch.state.newValue;
  if (ch.session) currentSession = ch.session.newValue;
  renderUI();
});

async function runScript() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !/^https:\/\/spkubani\.club\//.test(tab.url || '')) {
    currentState = { text: 'Сначала откройте сайт spkubani.club в этой вкладке.', running: false };
    renderUI();
    return;
  }
  chrome.scripting.executeScript({
    target: { tabId: tab.id },
    files: ['liker.js'],
  });
}

$('start').onclick = async () => {
  const mode = $('mode').value;
  const dateMode = $('dateMode').value;
  const daysCount = Math.max(1, Math.min(365, parseInt($('daysCount').value, 10) || 3));
  const singleDate = $('singleDate').value || getMoscowToday();
  let dateFrom = $('dateFrom').value || getMoscowToday();
  let dateTo = $('dateTo').value || getMoscowToday();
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

  await chrome.storage.local.set({
    mode, dateMode, daysCount, singleDate, dateFrom, dateTo,
    stopStreak, freqMode, freqN, delay,
    stop: false,
    resumeMode: false,
    session: null,
  });

  await runScript();
};

$('stop').onclick = () => chrome.storage.local.set({ stop: true });

$('resume').onclick = async () => {
  await chrome.storage.local.set({ stop: false, resumeMode: true });
  await runScript();
};

$('finish').onclick = async () => {
  const prev = currentSession;
  const summary = prev
    ? `Сессия завершена.\nПоставлено: ${prev.totalLiked}, уже были: ${prev.totalSkipped}` + (prev.totalFreqSkipped ? `, пропущено по шагу: ${prev.totalFreqSkipped}` : '')
    : 'Сессия завершена.';
  await chrome.storage.local.set({
    stop: false,
    resumeMode: false,
    session: null,
    state: { text: summary, running: false },
  });
};
