// ==UserScript==
// @name         Useful Tweaks
// @namespace    kolesa-useful-tweaks
// @version      1.7.5
// @updateURL    https://mymoneybird.github.io/useful-tweaks/useful-tweaks.meta.js
// @downloadURL  https://mymoneybird.github.io/useful-tweaks/useful-tweaks.user.js
// @description  Доработки Jira, Confluence, A/B-платформы и Firebase Crashlytics: пулл-реквесты в панели "GitHub Development", дашборд на всю ширину, кнопка «+ чеклист», столбец «Ключ» в списке экспериментов, кнопки «Создать тикет» и «Спросить ИИ» в Crashlytics. Каждая включается отдельно: шестерёнка (Administration) в Jira → Useful Tweaks
// @match        https://jira.kolesa-team.org/*
// @match        https://confluence.kolesa-team.org/*
// @match        https://ab-platform-ui-main-cmn-kube.kolesa-team.org/*
// @match        https://experiments.moder.site/*
// @match        https://console.firebase.google.com/*
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==

(function () {
  'use strict';

  if (window.top !== window.self || window.__prxLoaded) return;
  window.__prxLoaded = true;

  // ---------- журнал ----------
  // ошибки и важные действия за 7 дней; у каждого сайта (Jira, Confluence, A/B) свой журнал в его localStorage

  var SCRIPT_VERSION = '1.7.5';
  var LOG_KEY = 'usefulTweaks.log';
  var LOG_TTL = 7 * 24 * 3600 * 1000;
  var LOG_MAX = 500;
  var LOG_HASH = '#useful-tweaks-log';
  var LOG_LEVELS = { info: 'INFO', warn: 'WARN', error: 'ERROR' };
  var LOG_SITES = {
    'jira.kolesa-team.org': 'Jira',
    'confluence.kolesa-team.org': 'Confluence',
    'ab-platform-ui-main-cmn-kube.kolesa-team.org': 'A/B тест',
    'experiments.moder.site': 'A/B ПРОД',
    'console.firebase.google.com': 'Firebase'
  };
  var JIRA_ORIGIN = 'https://jira.kolesa-team.org';
  var MODER_ORIGIN = 'https://experiments.moder.site';
  var FB_ORIGIN = 'https://console.firebase.google.com';
  // Jira, в которой Crashlytics заводит тикеты
  var CRASH_JIRA = 'https://jira.kolesa-team.org';
  // приложение Crashlytics -> проект Jira
  var CRASH_APPS = {
    'android:kz.krisha': 'KRMA',
    'ios:kz.krisha.advapp': 'KRIA',
    'android:kz.kolesa': 'KLMA',
    'ios:kz.kolesa.advapp': 'KLIA',
    'android:uz.avtoelon': 'UZKLMA',
    'ios:uz.kolesa.advapp': 'UZKLIA'
  };
  var CRASH_LABELS = {
    KRMA: 'Крыша Android', KRIA: 'Крыша iOS',
    KLMA: 'Колёса Android', KLIA: 'Колёса iOS',
    UZKLMA: 'Автоэлон Android', UZKLIA: 'Автоэлон iOS'
  };
  // проекты одного приложения (Android и iOS) настраиваются вместе
  var CRASH_GROUPS = [
    { id: 'KR', title: 'Крыша', projects: ['KRMA', 'KRIA'] },
    { id: 'KL', title: 'Колёса', projects: ['KLMA', 'KLIA'] },
    { id: 'UZ', title: 'Автоэлон', projects: ['UZKLMA', 'UZKLIA'] }
  ];
  // Product и согласующие по проектам: задаются в настройках основной Jira и приезжают в Jira с тикетами через cookie на kolesa-team.org
  var CRASH_COOKIE = 'usefulTweaks_crash';
  var CRASH_AUTO_KEY = 'usefulTweaks.crashAuto';
  var FB_SYNC_HASH = '#useful-tweaks-fb=';
  var FB_CONF_KEY = 'usefulTweaks.fbSettings'; // настройки Firebase в его localStorage (объявлено до раннего запуска firebaseMain)
  // «Спросить ИИ»: текст запроса (к нему добавляется ссылка на падение) и начало ссылок — меняются в настройках
  var AI_DEFAULTS = { p: 'Разбери падение', uc: 'claude://code/new?q=', ux: 'codex://new?prompt=' };
  var FB_LOCAL_KEY = 'usefulTweaks.fbCrashTicket';
  var CRASH_HASH = '#ut-crash=';
  var CRASH_KEY = 'usefulTweaks.crashJob';
  var CRASH_TTL = 2 * 3600 * 1000; // сколько ждём, пока тикет создадут из открытой формы
  // значения полей ищутся по названию; номера — запасной вариант, если найти не удалось
  var CRASH_FIELDS = [
    { name: 'Found environment', value: 'Production', id: 'customfield_12201', option: '10701' },
    { name: 'Bug type', value: 'Functional', id: 'customfield_12204', option: '10710' },
    { name: 'Priority', value: 'Minor', id: 'priority', option: '4' }
  ];

  // ошибки с Confluence и тестовой A/B-платформы сами приезжают в общий журнал Jira через cookie на kolesa-team.org
  var LOG_BOX_COOKIE = 'usefulTweaks_logbox';
  var LOG_BOX_MAX = 1500; // байт: cookie уходит с каждым запросом на *.kolesa-team.org, большая ломает запросы (400 «header is too large»)
  var LOG_SEND_HASH = '#useful-tweaks-log-send'; // ПРОД A/B: отдать журнал открывшему окну Jira
  var IS_JIRA = !LOG_SITES[location.hostname] || location.hostname === 'jira.kolesa-team.org';

  function logRead() {
    var list = [];
    try { list = JSON.parse(localStorage.getItem(LOG_KEY) || '[]'); } catch (e) { list = []; }
    var since = Date.now() - LOG_TTL;
    return Array.isArray(list) ? list.filter(function (r) { return r && r.t >= since; }) : [];
  }

  function log(level, area, message, err) {
    var text = String(message);
    if (err) text += ': ' + (err && err.message ? err.message : String(err));
    var entry = { t: Date.now(), l: level, a: area, m: text.slice(0, 1000), u: (location.pathname + location.search).slice(0, 200), h: location.hostname };
    if (err && err.stack) entry.s = String(err.stack).split('\n').slice(0, 4).join('\n').slice(0, 800);
    try {
      var list = logRead();
      list.push(entry);
      if (list.length > LOG_MAX) list = list.slice(list.length - LOG_MAX);
      localStorage.setItem(LOG_KEY, JSON.stringify(list));
    } catch (e) { /* хранилище недоступно — остаётся консоль */ }
    if (!IS_JIRA && level !== 'info') logBoxPush(entry);
    if (level !== 'info') console[level === 'error' ? 'error' : 'warn']('[Useful Tweaks] [' + area + '] ' + text, err || '');
  }

  // ---- доставка записей в общий журнал Jira ----

  function logCookieDomain() {
    return /(^|\.)kolesa-team\.org$/.test(location.hostname) ? '; domain=kolesa-team.org' : '';
  }

  function logBoxRead() {
    var m = document.cookie.match(/(?:^|;\s*)usefulTweaks_logbox=([^;]*)/);
    if (!m) return [];
    try { var list = JSON.parse(decodeURIComponent(m[1])); return Array.isArray(list) ? list : []; } catch (e) { return []; }
  }

  function logBoxWrite(list) {
    var value = list.length ? encodeURIComponent(JSON.stringify(list)) : '';
    document.cookie = LOG_BOX_COOKIE + '=' + value + logCookieDomain() + '; path=/; max-age=' + (list.length ? LOG_TTL / 1000 : 0) +
      '; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : '');
  }

  // Confluence / тестовая A/B: кладём ошибку в «почтовый ящик», Jira заберёт её при следующем открытии
  function logBoxPush(entry) {
    if (!logCookieDomain() && location.protocol === 'https:') return; // ПРОД A/B: другой домен, cookie до Jira не дойдёт
    try {
      var list = logBoxRead();
      list.push({ t: entry.t, l: entry.l, a: entry.a, m: entry.m.slice(0, 200), u: entry.u.slice(0, 80), h: entry.h });
      // не влезает — сначала выбрасываем старые обычные действия, потом старые ошибки
      while (list.length && encodeURIComponent(JSON.stringify(list)).length > LOG_BOX_MAX) {
        var idx = -1;
        for (var i = 0; i < list.length - 1; i++) if (list[i].l === 'info') { idx = i; break; }
        list.splice(idx === -1 ? 0 : idx, 1);
      }
      logBoxWrite(list);
    } catch (e) { /* ignore */ }
  }

  // добавляет записи других сайтов в журнал Jira; одинаковые записи не дублируются
  function logMerge(entries) {
    if (!Array.isArray(entries) || !entries.length) return 0;
    var list = logRead();
    var seen = {};
    list.forEach(function (r) { seen[r.t + '|' + r.h + '|' + r.m] = true; });
    var since = Date.now() - LOG_TTL;
    var cleared = logClearedAt();
    var added = 0;
    entries.slice(-LOG_MAX).forEach(function (r) {
      if (!r || typeof r.t !== 'number' || r.t < since || r.t <= cleared || !LOG_LEVELS[r.l]) return;
      var clean = { t: r.t, l: r.l, a: String(r.a || '').slice(0, 40), m: String(r.m || '').slice(0, 1000), u: String(r.u || '').slice(0, 200), h: String(r.h || '').slice(0, 80) };
      if (r.s) clean.s = String(r.s).slice(0, 800);
      var id = clean.t + '|' + clean.h + '|' + clean.m;
      if (seen[id]) return;
      seen[id] = true;
      list.push(clean);
      added++;
    });
    if (!added) return 0;
    list.sort(function (a, b) { return a.t - b.t; });
    if (list.length > LOG_MAX) list = list.slice(list.length - LOG_MAX);
    try { localStorage.setItem(LOG_KEY, JSON.stringify(list)); } catch (e) { /* ignore */ }
    document.dispatchEvent(new CustomEvent('useful-tweaks-log'));
    return added;
  }

  // Jira: забирает ошибки, которые оставили Confluence и тестовая A/B-платформа
  function logBoxDrain() {
    var list = logBoxRead();
    if (!list.length) return;
    logBoxWrite([]);
    logMerge(list);
  }

  // ПРОД A/B: отправляет журнал окну Jira, которое открыло этот сайт
  function logSendToOpener() {
    try {
      if (window.opener) window.opener.postMessage({ type: 'useful-tweaks-log', entries: logUnsent() }, JIRA_ORIGIN);
    } catch (e) { /* ignore */ }
  }

  var LOG_CLEARED_KEY = 'usefulTweaks.logClearedAt';
  var LOG_SENT_KEY = 'usefulTweaks.logSentAt';

  // когда журнал очищали: записи других сайтов старше этого момента обратно не принимаем
  function logClearedAt() {
    try { return +localStorage.getItem(LOG_CLEARED_KEY) || 0; } catch (e) { return 0; }
  }

  function logClear() {
    try {
      localStorage.removeItem(LOG_KEY);
      localStorage.setItem(LOG_CLEARED_KEY, String(Date.now()));
    } catch (e) { /* ignore */ }
  }

  // записи этого сайта, которые ещё не отправляли в общий журнал Jira; после вызова они считаются отправленными
  function logUnsent(filter) {
    var since = 0;
    try { since = +localStorage.getItem(LOG_SENT_KEY) || 0; } catch (e) { since = 0; }
    var list = logRead().filter(function (r) { return r.t > since && (!filter || filter(r)); });
    try { localStorage.setItem(LOG_SENT_KEY, String(Date.now())); } catch (e) { /* ignore */ }
    return list;
  }

  function logTime(t) {
    var d = new Date(t);
    var p2 = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds());
  }

  function logLine(r) {
    var site = LOG_SITES[r.h] || r.h || LOG_SITES[location.hostname] || location.hostname;
    return logTime(r.t) + ' [' + (LOG_LEVELS[r.l] || r.l) + '] [' + site + '] [' + r.a + '] ' + r.m + (r.u ? '  (' + r.u + ')' : '') +
      (r.s ? '\n    ' + r.s.replace(/\n/g, '\n    ') : '');
  }

  function logText(list) {
    return 'Useful Tweaks ' + SCRIPT_VERSION + ' — ' + (IS_JIRA ? 'общий журнал' : 'журнал ' + location.hostname) + '\n' +
      'Выгружен: ' + logTime(Date.now()) + '\n' +
      'Браузер: ' + navigator.userAgent + '\n' +
      'Записей за 7 дней: ' + list.length + '\n\n' +
      (list.length ? list.map(logLine).join('\n') : 'Записей нет.') + '\n';
  }

  // запускает fn и записывает в журнал всё, что из неё вылетело
  function guard(area, fn) {
    try {
      var r = fn();
      if (r && typeof r.catch === 'function') r.catch(function (e) { log('error', area, 'необработанная ошибка', e); });
    } catch (e) {
      log('error', area, 'необработанная ошибка', e);
    }
  }

  // блок журнала: список записей и кнопки «Скопировать», «Скачать», «Очистить»
  function logPanel(extra) {
    var box = document.createElement('div');
    box.className = 'ut-log';
    var css = document.createElement('style');
    css.textContent =
      '.ut-log { font: 13px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #172b4d; }' +
      '.ut-log-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 8px 0; }' +
      '.ut-log-bar button { padding: 4px 10px; border: 1px solid #c1c7d0; border-radius: 3px; background: #f4f5f7; color: #172b4d; font: inherit; cursor: pointer; }' +
      '.ut-log-bar button:hover { background: #ebecf0; }' +
      '.ut-log-status { color: #6b778c; font-size: 12px; }' +
      '.ut-log pre { box-sizing: border-box; max-height: 320px; margin: 0; padding: 8px; overflow: auto; background: #f4f5f7; border: 1px solid #dfe1e6; border-radius: 3px; ' +
      'font: 12px/1.45 SFMono-Regular, Menlo, Consolas, monospace; white-space: pre-wrap; word-break: break-word; }';
    box.appendChild(css);
    var bar = document.createElement('div');
    bar.className = 'ut-log-bar';
    var status = document.createElement('span');
    status.className = 'ut-log-status';
    var pre = document.createElement('pre');

    var fill = function () {
      var list = logRead().slice().reverse(); // новые сверху
      pre.textContent = list.length ? list.map(logLine).join('\n') : 'Записей за 7 дней нет.';
      status.textContent = 'Записей: ' + list.length + (IS_JIRA ? '' : ' (' + location.hostname + ')');
    };
    document.addEventListener('useful-tweaks-log', function () { if (box.isConnected) fill(); });
    var button = function (label, onClick) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.addEventListener('click', onClick);
      bar.appendChild(b);
      return b;
    };

    button('Скопировать', function () {
      var text = logText(logRead());
      var done = function () { status.textContent = 'Скопировано — можно вставить в сообщение'; };
      var fallback = function () {
        var area = document.createElement('textarea');
        area.value = text;
        area.style.cssText = 'position:fixed;left:-9999px;top:0;';
        document.body.appendChild(area);
        area.select();
        try { document.execCommand('copy'); done(); } catch (e) { status.textContent = 'Не получилось скопировать — воспользуйтесь «Скачать»'; }
        area.remove();
      };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback);
      else fallback();
    });
    button('Скачать .txt', function () {
      var blob = new Blob([logText(logRead())], { type: 'text/plain;charset=utf-8' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'useful-tweaks-log-' + location.hostname + '-' + logTime(Date.now()).slice(0, 10) + '.txt';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    });
    button('Обновить', function () { if (IS_JIRA) logBoxDrain(); fill(); });
    if (extra) extra(button, status);
    button('Очистить', function () {
      if (!window.confirm('Удалить все записи журнала на ' + location.hostname + '?')) return;
      logClear();
      fill();
    });
    bar.appendChild(status);
    box.appendChild(bar);
    box.appendChild(pre);
    fill();
    return box;
  }

  // на Confluence и A/B-платформах журнал открывается по адресу с #useful-tweaks-log
  function showLogOverlay() {
    var old = document.getElementById('ut-log-overlay');
    if (old) old.remove();
    var wrap = document.createElement('div');
    wrap.id = 'ut-log-overlay';
    wrap.style.cssText = 'position:fixed;inset:0;z-index:2147483000;background:rgba(9,30,66,.54);display:flex;align-items:flex-start;justify-content:center;padding:48px 16px;box-sizing:border-box;overflow:auto;';
    var card = document.createElement('div');
    card.style.cssText = 'box-sizing:border-box;width:900px;max-width:100%;padding:16px 20px;background:#fff;border-radius:4px;box-shadow:0 8px 24px rgba(9,30,66,.3);';
    var head = document.createElement('div');
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:12px;font:600 18px/1.3 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:#172b4d;';
    head.textContent = 'Useful Tweaks — журнал ' + location.hostname;
    var close = document.createElement('button');
    close.type = 'button';
    close.textContent = 'Закрыть';
    close.style.cssText = 'padding:4px 10px;border:1px solid #c1c7d0;border-radius:3px;background:#f4f5f7;font:14px sans-serif;cursor:pointer;';
    var onKey = function (e) { if (e.key === 'Escape') shut(); };
    var shut = function () { wrap.remove(); document.removeEventListener('keydown', onKey, true); };
    close.addEventListener('click', shut);
    wrap.addEventListener('click', function (e) { if (e.target === wrap) shut(); });
    document.addEventListener('keydown', onKey, true);
    head.appendChild(close);
    card.appendChild(head);
    card.appendChild(logPanel());
    wrap.appendChild(card);
    document.body.appendChild(wrap);
  }

  function checkLogHash() {
    if (location.hash !== LOG_HASH) return;
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* ignore */ }
    showLogOverlay();
  }

  // из консоли браузера на любом из сайтов: usefulTweaksLog()
  window.usefulTweaksLog = showLogOverlay;

  // ---------- тикет проверки: общие настройки ----------

  var CONFLUENCE = 'https://confluence.kolesa-team.org';
  var JIRA = 'https://jira.kolesa-team.org';
  // значения по умолчанию; меняются на странице настроек Useful Tweaks
  var CHECK_DEFAULTS = {
    // проект Jira -> страница-родитель в Confluence и название шаблона
    confluence: [
      { project: 'KR', parent: '38636111', template: 'Бэкендные задачки' },
      { project: 'AAS', parent: '96011306', template: 'Общебиблиотечные задачки AAS, ICL' },
      { project: 'ICL', parent: '96011306', template: 'Общебиблиотечные задачки AAS, ICL' }
    ],
    // мобильные проекты: вместо страницы в Confluence — тикет-чеклист в Jira
    skipTypes: 'Release, Documentation, Epic, Test Case, Chaos, Research', // типы задач, в которых кнопка не нужна; через запятую
    mcProject: 'MC', // Mobile Checklist
    mcType: 'Checklist',
    mcLink: 'relates to',
    // поле Description обязательное; это та же заготовка, которую Jira подставляет в форме создания
    mcDescription: '||Проверка||Ожидаемый результат||Проверено||\n' +
      '|\u00a0|\u00a0|\u00a0|\n|\u00a0|\u00a0|\u00a0|\n|\u00a0|\u00a0|\u00a0|\n|\u00a0|\u00a0|\u00a0|\n|\u00a0|\u00a0|\u00a0|\n',
    mobile: [
      { project: 'KRIA', component: 'Krisha iOS' },
      { project: 'KRMA', component: 'Krisha Android' },
      { project: 'KLIA', component: 'Kolesa iOS' },
      { project: 'KLMA', component: 'Kolesa Android' },
      { project: 'UZKLIA', component: 'Avtoelon iOS' },
      { project: 'UZKLMA', component: 'Avtoelon Android' }
    ]
  };
  var CHECK_REV = 3; // растёт, когда в значениях по умолчанию появляются новые проекты или типы задач
  var CHECK_ROW_ISSUE = 'Задача'; // строки таблицы шаблона, которые заполняем
  var CHECK_ROW_QA = 'Ответственный QA';
  var CHECK_HASH = '#jt-check=';
  var CHECK_KEY = 'jiraTweaks.checkTicket';
  var CHECK_TTL = 10 * 60 * 1000;
  var NOTICE_KEY = 'jiraTweaks.notice'; // «открыто существующее» — показываем на странице, куда перешли
  var NOTICE_TTL = 60 * 1000;

  // A/B-платформа: включение задаётся на странице настроек в Jira и приходит сюда через cookie
  var AB_HOSTS = ['ab-platform-ui-main-cmn-kube.kolesa-team.org', 'experiments.moder.site'];
  var AB_COOKIE = 'usefulTweaks_abKeyColumn';
  var AB_LOCAL_KEY = 'usefulTweaks.abKeyColumn'; // experiments.moder.site: свой localStorage
  var AB_SYNC_HASH = '#useful-tweaks-ab=';
  if (AB_HOSTS.indexOf(location.hostname) !== -1) {
    checkLogHash();
    if (location.hostname === 'experiments.moder.site') {
      // другой домен — cookie из Jira сюда не доходит; настройку привозит маленькое окно, открытое со страницы настроек
      if (location.hash === LOG_SEND_HASH) {
        logSendToOpener();
        try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* ignore */ }
        window.close();
      }
      if (location.hash.indexOf(AB_SYNC_HASH) === 0) {
        var abOn = location.hash.slice(AB_SYNC_HASH.length) !== '0';
        try { localStorage.setItem(AB_LOCAL_KEY, abOn ? '1' : '0'); } catch (e) { log('error', 'A/B', 'не удалось сохранить настройку', e); }
        log('info', 'A/B', 'получена настройка из Jira: столбец «Ключ» ' + (abOn ? 'включён' : 'выключен'));
        logSendToOpener(); // заодно отдаём журнал — он попадёт в общий журнал Jira
        try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* ignore */ }
        window.close(); // окно открыто скриптом — закроется; если открыли руками, просто работаем дальше
      }
      var moderOff = false;
      try { moderOff = localStorage.getItem(AB_LOCAL_KEY) === '0'; } catch (e) { /* ignore */ }
      if (!moderOff) guard('A/B', abKeyColumnMain);
    } else if (!/(?:^|;\s*)usefulTweaks_abKeyColumn=0(?:;|$)/.test(document.cookie)) {
      guard('A/B', abKeyColumnMain);
    }
    return;
  }

  // Firebase Crashlytics: кнопка «Создать тикет»
  if (location.origin === FB_ORIGIN) {
    checkLogHash();
    guard('Firebase', firebaseMain);
    return;
  }

  // Jira, в которой Crashlytics заводит тикеты: если это не основная Jira, больше там ничего не делаем

  // в Confluence скрипт только создаёт и заполняет страницу, всё остальное — для Jira
  if (location.hostname === 'confluence.kolesa-team.org') {
    checkLogHash();
    guard('Confluence', confluenceMain);
    return;
  }

  var CACHE_TTL = 5 * 60 * 1000; // сколько держим данные, чтобы не дёргать окно при каждой перерисовке панели
  var DIALOG_TIMEOUT = 10000; // сколько ждём появления данных в окне
  var MAX_ATTEMPTS = 3;
  var HIDE_CLASS = 'prx-scraping';
  var DIALOG_SEL = '.jira-dialog .devstatus-dialog-content';

  var cache = new Map(); // issueKey -> { time, prs }
  var queue = Promise.resolve();

  // ---------- настройки ----------

  var STORAGE_KEY = 'jiraTweaks.settings';
  // разделы страницы настроек: у каждого сайта (продукта) свой; новые функции для нового сайта — в новый раздел
  var SECTIONS = [
    { id: 'jira', title: 'Jira' },
    { id: 'ab', title: 'A/B-платформа' },
    { id: 'firebase', title: 'Firebase Crashlytics' },
    { id: 'common', title: 'Общее' }
  ];

  var FEATURES = [
    {
      id: 'prInline',
      section: 'jira',
      title: 'Пулл-реквесты в панели задачи',
      description:
        'В блоке «GitHub Development» вместо строки «N pull requests» сразу показывает каждый пулл-реквест:\n' +
        '- значок сервиса, номер ПР с ссылкой, статус, целевую ветку и время обновления\n' +
        'Блок поднимается наверх панели.'
    },
    {
      id: 'wideDashboard',
      section: 'jira',
      title: 'Дашборд на всю ширину',
      description:
        'Скрывает левую панель со списком дашбордов (на "jira.kolesa-team.org/secure/Dashboard"), чтобы гаджеты занимали всю ширину страницы.\n' +
        'Переключаться между дашбордами можно через меню «Dashboards» в шапке страницы.'
    },
    {
      id: 'checkTicket',
      section: 'jira',
      title: 'Кнопка «+ чеклист»',
      description:
        'Добавляет на панель действий задачи зелёную кнопку «+ чеклист».\n' +
        '- для проектов из списка «Страница в Confluence» — открывает в новой вкладке Confluence, создаёт страницу по шаблону и сразу сохраняет её:\n' +
        '  - заголовок — ключ и название задачи, в «Ответственный QA» — вы; если страница для задачи уже есть, открывает её, не создаёт новую\n' +
        '- для проектов из списка «Чеклист в Jira» — сразу создаёт тикет с названием задачи, вами в Assignee и связью с задачей и открывает его в новой вкладке;\n' +
        '  - если чеклист для задачи уже есть, новый не заводится\n' +
        'Списки проектов и параметры — в «Настройки» ниже.'
    },
    {
      id: 'fixVersionLink',
      section: 'jira',
      title: 'Fix Version/s вместе с AAS / ICL',
      description:
        'В задаче ссылка в поле Fix Version/s открывает фильтр релиза сразу с общебиблиотечными задачами.\n' +
        '- для KRMA, KLMA, UZKLMA добавляется проект AAS\n' +
        '- для KRIA, KLIA, UZKLIA добавляется проект ICL\n' +
        'В задачах AAS и ICL наоборот — добавляется проект приложения по названию версии (например, Krisha_iOS → KRIA)'
    },
    {
      id: 'abKeyColumn',
      section: 'ab',
      title: 'Столбец «Ключ»',
      description:
        'В списке экспериментов A/B-платформы добавляет столбец с ключом ремоут конфига после столбца «Слой».\n' +
        '- для слоёв «Монетизация» ключа нет — там сразу прочерк\n' +
        'Для какого сайта включать — в «Настройки» ниже.'
    },
    {
      id: 'fbCrashTicket',
      section: 'firebase',
      title: 'Кнопка «Создать тикет»',
      description:
        'На странице падения в Crashlytics добавляет кнопку «Создать тикет». При клике открывается новая вкладка создание Bug:\n' +
        '- Summary — «Падение» и название падения\n' +
        '- Description — в шаблон дописываются лог падения, «Приложение не падает» и ссылка на падение\n' +
        '- Found environment — Production, Bug type — Functional, Priority — Minor\n' +
        '- Reporter и Assignee — вы\n' +
        'Product и согласующих можно задать в «Настройки» ниже: если у выбранного Product заданы оба согласующих, тикет создаётся сразу, без формы.\n' +
        'После создания в заметки падения в Crashlytics добавляется ссылка на тикет.'
    },
    {
      id: 'fbAskAi',
      section: 'firebase',
      title: 'Кнопка «Спросить ИИ»',
      description:
        'На странице падения в Crashlytics добавляет кнопку, которая открывает Claude или Codex с запросом и ссылкой на падение.\n' +
        'Текст запроса и начало ссылок Claude и Codex можно поменять ниже.\n' +
        'Можно выбрать, что открывать по умолчанию: тогда кнопка сразу открывает Claude или Codex.\n' +
        'Без выбора кнопка «Спросить ИИ» при наведении предлагает оба варианта.'
    }
  ];

  // что показывать в строке пулл-реквеста; по умолчанию всё включено
  var PR_OPTIONS = [
    { id: 'repo', title: 'Значок сервиса', hint: 'цветная метка с названием репозитория (mono, api…), по клику открывает пулл-реквест' },
    { id: 'state', title: 'Статус', hint: 'OPEN, MERGED, DECLINED' },
    { id: 'branch', title: 'Целевая ветка', hint: 'ветка, в которую вливается пулл-реквест' },
    { id: 'shortBranch', title: 'Сокращать название ветки', hint: 'feature/KRMA-10108-add-base → KRMA-10108; полное название остаётся в подсказке' },
    { id: 'updated', title: 'Время обновления', hint: 'Updated 12 November 2026 14:22' },
    { id: 'top', title: 'Пулл-реквесты первыми', hint: 'блок поднимается наверх панели, перед branches, commits и builds' }
  ];

  var FB_DEFAULT_SIG = JSON.stringify({ c: 1, a: 1, d: '' });
  var settings = { prInline: true, wideDashboard: true, checkTicket: true, fixVersionLink: true, abKeyColumn: true, abKolesa: true, abModer: true, abModerSynced: true, fbCrashTicket: true, fbAskAi: true, fbAiDefault: '', fbAiPrompt: AI_DEFAULTS.p, fbAiClaudeUrl: AI_DEFAULTS.uc, fbAiCodexUrl: AI_DEFAULTS.ux, fbSig: FB_DEFAULT_SIG, crash: {}, check: cleanCheck(null), pr: {} };
  PR_OPTIONS.forEach(function (o) { settings.pr[o.id] = true; });
  try {
    var saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    FEATURES.forEach(function (f) {
      if (typeof saved[f.id] === 'boolean') settings[f.id] = saved[f.id];
    });
    if (saved.crash && typeof saved.crash === 'object') settings.crash = cleanCrash(saved.crash);
    ['fbAiPrompt', 'fbAiClaudeUrl', 'fbAiCodexUrl'].forEach(function (k) {
      if (typeof saved[k] === 'string' && saved[k].trim()) settings[k] = saved[k].trim();
    });
    if (saved.fbAiDefault === 'claude' || saved.fbAiDefault === 'codex' || saved.fbAiDefault === '') settings.fbAiDefault = saved.fbAiDefault;
    // что уже передано в Firebase; до этой версии туда передавался только переключатель «Создать тикет»
    settings.fbSig = typeof saved.fbSig === 'string' ? saved.fbSig : JSON.stringify({ c: saved.fbSynced === false ? 0 : 1, a: 1, d: '' });
    ['abKolesa', 'abModer', 'abModerSynced'].forEach(function (k) {
      if (typeof saved[k] === 'boolean') settings[k] = saved[k];
    });
    if (saved.pr && typeof saved.pr === 'object') {
      PR_OPTIONS.forEach(function (o) {
        if (typeof saved.pr[o.id] === 'boolean') settings.pr[o.id] = saved.pr[o.id];
      });
    }
    if (saved.check) {
      settings.check = cleanCheck(saved.check);
      // настройки сохранены старой версией скрипта — добавляем проекты, которых тогда ещё не было
      if ((saved.checkRev || 1) < 2) {
        CHECK_DEFAULTS.confluence.forEach(function (r) {
          if (!checkConf(r.project)) settings.check.confluence.push({ project: r.project, parent: r.parent, template: r.template });
        });
      }
      if ((saved.checkRev || 1) < 3) {
        // новые типы-исключения дописываем к сохранённому списку, ничего из него не убирая
        var types = settings.check.skipTypes.split(',').map(function (t) { return t.trim(); }).filter(Boolean);
        var lower = types.map(function (t) { return t.toLowerCase(); });
        CHECK_DEFAULTS.skipTypes.split(',').forEach(function (t) {
          t = t.trim();
          if (t && lower.indexOf(t.toLowerCase()) === -1) types.push(t);
        });
        settings.check.skipTypes = types.join(', ');
      }
    }
  } catch (e) { /* настройки по умолчанию */ }

  // приводит параметры тикета проверки к правильному виду; чего нет — берёт из значений по умолчанию
  function cleanCheck(raw) {
    var d = CHECK_DEFAULTS;
    var str = function (v, def) { return typeof v === 'string' && v.trim() ? v.trim() : def; };
    var rows = function (list, def, make) {
      if (!Array.isArray(list)) list = def;
      var out = [];
      list.forEach(function (r) {
        if (!r || typeof r !== 'object') return;
        var project = String(r.project || '').trim().toUpperCase();
        var row = /^[A-Z][A-Z0-9]*$/.test(project) ? make(r) : null;
        if (row) { row.project = project; out.push(row); }
      });
      return out;
    };
    raw = raw && typeof raw === 'object' ? raw : {};
    return {
      confluence: rows(raw.confluence, d.confluence, function (r) {
        // можно вставить и адрес страницы целиком — возьмём из него номер
        var v = String(r.parent || '');
        var m = v.match(/pageId=(\d+)/) || v.match(/(\d+)/);
        var template = String(r.template || '').trim();
        return m && template ? { parent: m[1], template: template } : null;
      }),
      // пустая строка допустима: кнопка тогда показывается во всех типах задач
      skipTypes: typeof raw.skipTypes === 'string' ? raw.skipTypes.trim() : d.skipTypes,
      mcProject: str(raw.mcProject, d.mcProject).toUpperCase(),
      mcType: str(raw.mcType, d.mcType),
      mcLink: str(raw.mcLink, d.mcLink),
      mcDescription: typeof raw.mcDescription === 'string' && raw.mcDescription.trim() ? raw.mcDescription : d.mcDescription,
      mobile: rows(raw.mobile, d.mobile, function (r) {
        var component = String(r.component || '').trim();
        return component ? { component: component } : null;
      })
    };
  }

  // что делать с задачей проекта: { parent, template } — страница в Confluence, { component } — чеклист в Jira
  function checkConf(project) {
    var find = function (list) {
      for (var i = 0; i < list.length; i++) if (list[i].project === project) return list[i];
      return null;
    };
    return find(settings.check.confluence) || find(settings.check.mobile);
  }

  function saveSettings() {
    settings.checkRev = CHECK_REV;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)); } catch (e) { /* ignore */ }
    syncAbCookie();
  }

  // localStorage у каждого сайта свой, а cookie на kolesa-team.org видна и A/B-платформе
  // Product / Approval manager / Approval teamlead по проектам; пустые значения не храним
  // { KR: [[product, manager, teamlead], ...], ... }; принимает и старый формат «проект -> одно значение»
  function cleanCrash(raw) {
    var out = {};
    var str = function (v) { return typeof v === 'string' ? v.trim().slice(0, 100) : ''; };
    raw = raw && typeof raw === 'object' ? raw : {};
    CRASH_GROUPS.forEach(function (g) {
      var rows = [];
      var add = function (r) {
        var row = Array.isArray(r) ? [str(r[0]), str(r[1]), str(r[2])] : [str(r && r.product), str(r && r.manager), str(r && r.teamlead)];
        if (!row[0] && !row[1] && !row[2]) return;
        // 4-й элемент — «по умолчанию»: 1 — да (только у одной строки), 0 — снято вручную, нет — не задано
        var flag = Array.isArray(r) ? r[3] : r && r.def;
        if ((flag === 1 || flag === true) && !rows.some(function (x) { return x[3] === 1; })) row.push(1);
        else if (flag === 0 || flag === false) row.push(0);
        var key = row[0].toLowerCase();
        if (row[0] && rows.some(function (x) { return x[0].toLowerCase() === key; })) return; // один Product — одна строка
        rows.push(row);
      };
      (Array.isArray(raw[g.id]) ? raw[g.id] : []).forEach(add);
      g.projects.forEach(function (project) { if (raw[project] && typeof raw[project] === 'object') add(raw[project]); });
      if (rows.length) out[g.id] = rows.slice(0, 20);
    });
    return out;
  }

  function crashGroup(project) {
    return CRASH_GROUPS.filter(function (g) { return g.projects.indexOf(project) !== -1; })[0] || null;
  }

  // настройки тикетов из Crashlytics хранятся только в cookie на kolesa-team.org — её читают и меняют обе Jira
  function crashSettingsRead() {
    var m = document.cookie.match(/(?:^|;\s*)usefulTweaks_crash=([^;]*)/);
    if (!m) return null;
    try { return cleanCrash(JSON.parse(decodeURIComponent(m[1])) || {}); } catch (e) { return {}; }
  }

  function crashSettingsWrite(value) {
    settings.crash = cleanCrash(value);
    syncCrashCookie();
  }

  function syncCrashCookie() {
    var value = Object.keys(settings.crash).length ? encodeURIComponent(JSON.stringify(settings.crash)) : '';
    var domain = /(^|\.)kolesa-team\.org$/.test(location.hostname) ? '; domain=kolesa-team.org' : '';
    document.cookie = CRASH_COOKIE + '=' + value + domain + '; path=/; max-age=' +
      (value ? 10 * 365 * 24 * 3600 : 0) + '; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : '');
  }

  function syncAbCookie() {
    if (!/(^|\.)kolesa-team\.org$/.test(location.hostname)) return;
    document.cookie = AB_COOKIE + '=' + (settings.abKeyColumn && settings.abKolesa ? '1' : '0') +
      '; domain=kolesa-team.org; path=/; max-age=' + 10 * 365 * 24 * 3600 + '; SameSite=Lax; Secure';
  }
  syncAbCookie();
  // значения из cookie главнее; если cookie ещё нет — переносим туда сохранённые в этом браузере
  (function () {
    var fromCookie = crashSettingsRead();
    if (fromCookie) settings.crash = fromCookie;
    else if (Object.keys(settings.crash).length) syncCrashCookie();
  })();

  // experiments.moder.site — другой домен: открываем на секунду маленькое окно сайта, скрипт там сохранит настройку и закроет его.
  // Вызывается только из обработчиков кликов, иначе браузер заблокирует окно.
  // Firebase — другой домен: та же схема, что и для A/B ПРОД
  function syncFirebase() {
    var conf = { c: settings.fbCrashTicket ? 1 : 0, a: settings.fbAskAi ? 1 : 0, d: settings.fbAiDefault || '' };
    // текст и ссылки передаём, только если они отличаются от исходных, — так окно открывается реже
    if (settings.fbAiPrompt !== AI_DEFAULTS.p) conf.p = settings.fbAiPrompt;
    if (settings.fbAiClaudeUrl !== AI_DEFAULTS.uc) conf.uc = settings.fbAiClaudeUrl;
    if (settings.fbAiCodexUrl !== AI_DEFAULTS.ux) conf.ux = settings.fbAiCodexUrl;
    var sig = JSON.stringify(conf);
    if (sig === settings.fbSig) return;
    var win = null;
    try {
      win = window.open(FB_ORIGIN + '/' + FB_SYNC_HASH + encodeURIComponent(sig), 'usefulTweaksFbSync', 'width=360,height=200,left=40,top=40');
    } catch (e) { win = null; }
    if (!win) {
      showNote('браузер не дал открыть окно Firebase — разрешите всплывающие окна для Jira и измените настройку ещё раз.');
      return;
    }
    log('info', 'Firebase', 'настройки отправлены в Firebase: ' + sig);
    settings.fbSig = sig;
    saveSettings();
  }

  function syncAbModer() {
    var on = settings.abKeyColumn && settings.abModer;
    if (on === settings.abModerSynced) return;
    var win = null;
    try {
      win = window.open('https://experiments.moder.site/' + AB_SYNC_HASH + (on ? '1' : '0'), 'usefulTweaksAbSync',
        'width=360,height=200,left=40,top=40');
    } catch (e) { win = null; }
    if (!win) {
      showNote('браузер не дал открыть окно experiments.moder.site — разрешите всплывающие окна для Jira и переключите настройку ещё раз.');
      return;
    }
    log('info', 'A/B', 'настройка для experiments.moder.site отправлена: ' + (on ? 'включено' : 'выключено'));
    settings.abModerSynced = on;
    saveSettings();
  }

  // ---------- стили ----------

  var css = [
    // дашборд: прячем левую панель со списком дашбордов, содержимое — на всю ширину
    'html.jt-wide-dashboard #dashboard > .dashboard-tabs.vertical { display: none !important; }',
    'html.jt-wide-dashboard #dashboard > .dashboard-tabs.vertical + .dashboard-content { margin-left: 0 !important; }',

    // пока скрипт сам открывает окно, оно невидимо
    'html.' + HIDE_CLASS + ' .jira-dialog,',
    'html.' + HIDE_CLASS + ' .aui-blanket { opacity: 0 !important; visibility: hidden !important; pointer-events: none !important; transition: none !important; }',

    '.github-pull-request-summary.prx-on .pullrequest-info { width: 100%; }',
    // после успешной загрузки штатная строка «N pull request(s) + статус» скрывается
    '.pullrequest-info.prx-ok > :not(.prx-list) { display: none !important; }',
    '.pullrequest-info.prx-ok > .prx-list { margin: 0; }',
    '.pullrequest-info.prx-ok ~ .updated-date { display: none !important; }',
    '.prx-list { flex: 0 0 100%; width: 100%; margin: 4px 0 6px; min-width: 0; }',
    // как у штатных строк commits/builds: слева 55%, дата следом; не помещается — дата уходит вниз и встаёт слева
    '.prx-item { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 0; padding: 3px 0; min-width: 0; white-space: nowrap; }',
    '.prx-main { display: flex; align-items: center; gap: 6px; flex: 0 0 auto; box-sizing: border-box; min-width: 55%; max-width: 100%; padding-right: 6px; }',
    '.prx-id { font-weight: 600; flex: none; }',
    '.prx-state { flex: none; }',
    '.prx-arrow { flex: none; }',
    '.prx-branch { flex: 0 1 auto; min-width: 0; max-width: 100%; overflow: hidden; text-overflow: ellipsis; text-transform: none; }',
    '.prx-repo { flex: none; padding: 1px 5px; border-radius: 3px; font-size: 11px; font-weight: 700; line-height: 1.4; text-decoration: none; cursor: pointer; }',
    '.prx-repo:hover, .prx-repo:focus { text-decoration: none; filter: brightness(0.94); }',
    '.prx-arrow, .prx-note { color: #6b778c; }',
    '.prx-updated { flex: 0 0 auto; color: #707070; }',
    '@media (max-width: 1038px) { .prx-main { min-width: 100%; } }',
    '.prx-note { padding: 4px 0; }',
    '.prx-refresh { cursor: pointer; color: #6b778c; background: none; border: 0; padding: 0 2px; font: inherit; line-height: 1; }',
    '.prx-refresh:hover { color: #0052cc; }',

    // страница настроек
    '#jt-page { position: fixed; left: 0; right: 0; bottom: 0; top: 0; z-index: 2500; overflow: auto; overscroll-behavior: contain; background: #f4f5f7; color: #172b4d; }',
    // пока открыты настройки, сама страница Jira под ними не прокручивается
    'html.jt-page-open, html.jt-page-open body { overflow: hidden !important; }',
    '.jt-page-inner { max-width: 1120px; margin: 0 auto; padding: 0 20px 40px; }',
    // шапка страницы настроек остаётся наверху при прокрутке
    '.jt-page-top { position: sticky; top: 0; z-index: 2; margin: 0 -20px 20px; padding: 24px 20px 12px; background: #f4f5f7; ' +
    'box-shadow: 0 1px 0 #dfe1e6; }',
    '.jt-page-head { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 4px; }',
    '.jt-page-head h1 { margin: 0; font-size: 24px; font-weight: 500; }',
    '.jt-page-version { margin-left: 10px; color: #6b778c; font-size: 14px; font-weight: 400; vertical-align: middle; }',
    '.jt-page-tools { display: flex; align-items: center; gap: 8px; }',
    '.jt-update-status { color: #6b778c; font-size: 13px; }',
    '.jt-page-lead { margin: 0 0 20px; color: #6b778c; }',
    '.jt-page-top .jt-page-lead { margin: 0; }',
    '.jt-update { box-sizing: border-box; display: flex; align-items: center; gap: 12px; margin: 10px 0 0; padding: 8px 12px; ' +
    'background: #deebff; border: 1px solid #b3d4ff; border-radius: 3px; color: #172b4d; font-size: 14px; line-height: 1.4; }',
    '#jt-update-note { margin: 8px 0; }',
    '.jt-update-float { position: fixed; top: 64px; left: 50%; transform: translateX(-50%); z-index: 10000; width: 560px; max-width: calc(100% - 32px); ' +
    'box-shadow: 0 4px 12px rgba(9,30,66,.2); }',
    '.jt-update-text { flex: 1 1 auto; min-width: 0; }',
    '.jt-update .jt-update-btn, .jt-update .jt-update-later { flex: none; }',
    // кнопки обновления — синие, не зависят от темы Jira
    '.jt-update a.jt-update-btn, .jt-update a.jt-update-btn:visited { background: #0052cc !important; border-color: #0052cc !important; color: #fff !important; text-decoration: none !important; }',
    '.jt-update a.jt-update-btn:hover, .jt-update a.jt-update-btn:focus { background: #0065ff !important; border-color: #0065ff !important; color: #fff !important; }',
    '#jt-page button.jt-check-update { background: #deebff !important; border-color: #b3d4ff !important; color: #0747a6 !important; }',
    '#jt-page button.jt-check-update:hover { background: #b3d4ff !important; }',
    '#jt-page button.jt-check-update[disabled] { opacity: .7; cursor: progress; }',
    '.jt-feature { display: flex; align-items: flex-start; gap: 12px; margin: 0 0 12px; padding: 16px; background: #fff; border: 1px solid #dfe1e6; border-radius: 3px; cursor: pointer; }',
    '.jt-feature input { flex: none; width: 16px; height: 16px; margin: 3px 0 0; cursor: pointer; }',
    '.jt-feature-title { display: block; font-size: 16px; font-weight: 600; margin-bottom: 4px; }',
    '.jt-feature-desc { display: block; color: #42526e; line-height: 1.5; }',
    '.jt-desc-p { display: block; }',
    '.jt-desc-list { margin: 2px 0 4px; padding-left: 20px; list-style: disc; }',
    '.jt-desc-list .jt-desc-list { margin: 2px 0; list-style: circle; }',
    '.jt-desc-list li { margin: 1px 0; }',
    '.jt-feature-state { flex: none; margin-left: auto; }',
    '.jt-options > summary { padding: 8px 0; color: #0052cc; cursor: pointer; user-select: none; }',
    '.jt-options[open] > summary { padding-bottom: 0; }',
    '.jt-options[open] { padding-bottom: 16px; }',
    '.jt-options { margin: -13px 0 12px; padding: 2px 16px 2px 44px; background: #fff; border: 1px solid #dfe1e6; border-top: 1px solid #ebecf0; border-radius: 0 0 3px 3px; }',
    '.command-bar a#jt-check-btn.aui-button, .command-bar a#jt-check-btn.aui-button:visited { background: #00875a; border-color: #00875a; color: #fff; }',
    '.command-bar a#jt-check-btn.aui-button:hover, .command-bar a#jt-check-btn.aui-button:focus { background: #006644; border-color: #006644; color: #fff; }',
    '.command-bar a#jt-check-btn.aui-button[aria-disabled="true"] { background: #57d9a3; border-color: #57d9a3; cursor: default; }',
    '.jt-log-card { cursor: default; }',
    '.jt-section { margin: 24px 0 10px; font-size: 18px; font-weight: 600; color: #172b4d; }',
    '.jt-page-lead + .jt-section { margin-top: 8px; }',
    '.jt-log-links { margin: 8px 0 0; color: #6b778c; font-size: 12px; }',
    '.jt-row .jt-def, .jt-row-head .jt-def { flex: 0 0 64px; text-align: center; }',
    '.jt-row .jt-def input { flex: none; width: auto; height: auto; margin: 0; padding: 0; border: 0; cursor: pointer; }',
    '.jt-check { display: flex; align-items: flex-start; gap: 8px; margin: 8px 0 0; cursor: pointer; }',
    '.jt-check input { flex: none; margin: 3px 0 0; cursor: pointer; }',
    '.jt-check-title { display: block; }',
    '.jt-check-hint { display: block; color: #6b778c; font-size: 12px; line-height: 1.4; }',
    '.jt-options h3 { margin: 14px 0 4px; font-size: 14px; font-weight: 600; }',
    '.jt-options p { white-space: pre-line; }',
    '.jt-options p { margin: 0 0 8px; color: #6b778c; font-size: 12px; line-height: 1.4; }',
    '.jt-row { display: flex; align-items: center; gap: 8px; margin: 0 0 6px; }',
    '.jt-row input, .jt-field input, .jt-field textarea { box-sizing: border-box; min-width: 0; height: 30px; padding: 4px 6px; border: 1px solid #c1c7d0; border-radius: 3px; background: #fff; color: #172b4d; font: inherit; }',
    '.jt-row input { flex: 1 1 0; }',
    '.jt-row input.jt-short { flex: 0 0 110px; }',
    '.jt-row-head { color: #6b778c; font-size: 12px; margin-bottom: 2px; }',
    '.jt-row-head span { flex: 1 1 0; }',
    '.jt-row-head span.jt-short { flex: 0 0 110px; }',
    '.jt-row-head span.jt-del, .jt-row button.jt-del { flex: 0 0 28px; }',
    '.jt-row button.jt-del { height: 30px; padding: 0; border: 0; background: none; color: #6b778c; font-size: 18px; line-height: 1; cursor: pointer; }',
    '.jt-row button.jt-del:hover { color: #de350b; }',
    '.jt-field { display: flex; align-items: flex-start; gap: 8px; margin: 0 0 6px; }',
    '.jt-field > span { flex: 0 0 110px; padding-top: 6px; color: #6b778c; font-size: 12px; }',
    '.jt-field input, .jt-field textarea { flex: 1 1 0; margin-right: 36px; }',
    '.jt-field textarea { height: 120px; font-family: monospace; font-size: 12px; white-space: pre; resize: vertical; }',
    '.jt-options-foot { display: flex; align-items: center; gap: 12px; margin-top: 14px; }',
    '.jt-saved { color: #6b778c; font-size: 12px; }',
    '.jt-page-foot { margin-top: 16px; color: #6b778c; font-size: 12px; }'
  ].join('\n');

  var style = document.createElement('style');
  style.textContent = css;
  (document.head || document.documentElement).appendChild(style);

  function applyWideDashboard() {
    document.documentElement.classList.toggle('jt-wide-dashboard', settings.wideDashboard);
    // гаджеты дашборда уже посчитали ширину — просим их пересчитать
    if (document.querySelector('#dashboard > .dashboard-tabs.vertical')) {
      setTimeout(function () { window.dispatchEvent(new Event('resize')); }, 0);
    }
  }
  applyWideDashboard();

  // ---------- утилиты ----------

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function txt(node) {
    return node ? node.textContent.replace(/\s+/g, ' ').trim() : '';
  }

  // tipsy в Jira переносит title в original-title
  function tip(node) {
    if (!node) return '';
    return (
      node.getAttribute('original-title') ||
      node.getAttribute('data-original-title') ||
      node.getAttribute('title') ||
      node.getAttribute('alt') ||
      ''
    ).trim();
  }

  function sleep(ms) {
    return new Promise(function (r) { setTimeout(r, ms); });
  }

  function waitFor(test, timeout) {
    return new Promise(function (resolve) {
      var first = test();
      if (first) return resolve(first);
      var mo = new MutationObserver(function () {
        var r = test();
        if (r) done(r);
      });
      var timer = setTimeout(function () { done(null); }, timeout);
      function done(v) {
        mo.disconnect();
        clearTimeout(timer);
        resolve(v);
      }
      mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    });
  }

  function userIsBusy() {
    // чужое окно уже открыто — не мешаем
    if (document.querySelector('.jira-dialog-open, .aui-dialog2[aria-hidden="false"]')) return true;
    var a = document.activeElement;
    if (!a || a === document.body) return false;
    return /^(INPUT|TEXTAREA|SELECT|IFRAME)$/.test(a.tagName) || a.isContentEditable;
  }

  // ---------- получение данных из всплывающего окна ----------

  function parseRow(tr) {
    var idLink = tr.querySelector('td.pullrequest-id a');
    var titleLink = tr.querySelector('td.title a');
    var stateEl = tr.querySelector('td.state .pullrequest-state, td.state .aui-lozenge');
    var authorImg = tr.querySelector('td.author img');
    var time = tr.querySelector('td.last-updated time');
    var branchEl = tr.querySelector('td.destination .branch-name') || tr.querySelector('td.destination');

    var reviewers = [];
    var extra = '';
    var box = tr.querySelector('td.reviewer .reviewer-container');
    if (box) {
      Array.prototype.forEach.call(box.children, function (child) {
        if (child.classList.contains('vcs-user')) {
          var img = child.querySelector('img');
          reviewers.push({
            name: tip(child.querySelector('.extra-content-in-title')) || tip(img),
            avatar: img ? img.src : '',
            approved: child.classList.contains('approved') || !!child.querySelector('.approved')
          });
        } else if (txt(child)) {
          extra += (extra ? ' ' : '') + txt(child); // например «+2», если ревьюеров много
        }
      });
    }

    return {
      id: txt(idLink),
      url: (idLink || titleLink || {}).href || '',
      title: tip(titleLink) || txt(titleLink),
      branch: tip(branchEl) || txt(branchEl),
      state: txt(stateEl),
      stateClass: stateEl ? stateEl.className : 'aui-lozenge aui-lozenge-subtle',
      author: { name: tip(authorImg), avatar: authorImg ? authorImg.src : '' },
      reviewers: reviewers,
      reviewersExtra: extra,
      comments: txt(tr.querySelector('td.comment .count')),
      updated: time ? txt(time) : txt(tr.querySelector('td.last-updated')),
      updatedIso: time ? time.getAttribute('datetime') || '' : '',
      updatedFull: time ? time.getAttribute('title') || time.getAttribute('datetime') || '' : ''
    };
  }

  function dialogPane() {
    var content = document.querySelector(DIALOG_SEL);
    if (!content) return null;
    var pane = content.querySelector('.tabs-pane.active-pane') || content.querySelector('.tabs-pane');
    if (!pane || pane.classList.contains('loading')) return null;
    if (pane.querySelector('.pullrequest-row, .authentication-problem, .connection-problem')) return pane;
    return pane.classList.contains('ready') ? pane : null;
  }

  async function closeDialog() {
    var content = document.querySelector(DIALOG_SEL);
    if (!content) return;
    var dialog = content.closest('.jira-dialog') || content;
    var btn = dialog.querySelector('#aui-dialog-close, .buttons .cancel, .cancel');
    if (btn) btn.click();
    var gone = function () { return !document.querySelector(DIALOG_SEL) || null; };
    if (!(await waitFor(function () { return gone() ? true : null; }, 1500))) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, which: 27, bubbles: true }));
      await waitFor(function () { return gone() ? true : null; }, 1500);
    }
  }

  // Открывает штатное окно невидимым, читает таблицу и закрывает окно
  async function scrape(link) {
    while (userIsBusy()) await sleep(1500);
    if (!link.isConnected) throw new Error('detached');

    var root = document.documentElement;
    var prevFocus = document.activeElement;
    var scrollX = window.scrollX;
    var scrollY = window.scrollY;
    var stopDefault = function (e) { e.preventDefault(); }; // чтобы href="#" не прокручивал страницу

    root.classList.add(HIDE_CLASS);
    link.addEventListener('click', stopDefault, true);
    try {
      link.click();
      var pane = await waitFor(dialogPane, DIALOG_TIMEOUT);
      if (!pane) throw new Error('timeout');
      await sleep(60); // даём дорисоваться ревьюерам
      if (pane.querySelector('.authentication-problem, .connection-problem')) throw new Error('problem');
      return Array.prototype.map.call(pane.querySelectorAll('tr.pullrequest-row'), parseRow);
    } finally {
      link.removeEventListener('click', stopDefault, true);
      await closeDialog();
      await sleep(50);
      root.classList.remove(HIDE_CLASS);
      window.scrollTo(scrollX, scrollY);
      if (prevFocus && prevFocus !== document.body && prevFocus.isConnected && typeof prevFocus.focus === 'function') {
        try { prevFocus.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
      }
    }
  }

  function enqueue(job) {
    var p = queue.then(job, job);
    queue = p.catch(function () {});
    return p;
  }

  // ---------- отрисовка ----------

  // имя репозитория из ссылки вида https://host/owner/repo/pull/123
  function repoOf(url) {
    var m = /^https?:\/\/[^/]+\/([^/]+)\/([^/]+)\/pull\/\d+/.exec(url || '');
    return m ? { owner: m[1], name: m[2] } : null;
  }

  // сокращение владельца: первые две согласные (core -> cr, frontend -> fr)
  function shortOwner(owner) {
    var consonants = owner.toLowerCase().replace(/[^a-z]/g, '').replace(/[aeiouy]/g, '');
    return consonants.length >= 2 ? consonants.slice(0, 2) : owner.slice(0, 2).toLowerCase();
  }

  // подписи значков: если одно имя встречается у разных владельцев — «cr/messages», «fr/messages»
  function repoLabels(prs) {
    var repos = prs.map(function (pr) { return repoOf(pr.url); });
    var owners = {};
    repos.forEach(function (r) {
      if (!r) return;
      owners[r.name] = owners[r.name] || {};
      owners[r.name][r.owner] = true;
    });
    return repos.map(function (r) {
      if (!r) return '';
      return Object.keys(owners[r.name]).length > 1 ? shortOwner(r.owner) + '/' + r.name : r.name;
    });
  }

  // заметно разные цвета значков: [фон, текст]
  var PALETTE = [
    ['#ffd6d1', '#8a1f11'], // красный
    ['#cfe4ff', '#0b4a8f'], // синий
    ['#d3f1c8', '#1f5c12'], // зелёный
    ['#ffe2bd', '#7a4100'], // оранжевый
    ['#e3d7ff', '#4a2a9c'], // фиолетовый
    ['#c5f0ea', '#0b5a50'], // бирюзовый
    ['#ffd3ec', '#8a1560']  // розовый
  ];

  function hashOf(text) {
    var h = 2166136261; // FNV-1a
    for (var i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h;
  }

  // Цвет зависит от имени сервиса, но в пределах одной задачи у разных сервисов цвета не совпадают:
  // если «свой» цвет уже занят, берётся следующий свободный.
  function repoColors(labels) {
    var taken = {};
    var byLabel = {};
    labels.filter(function (l, i) { return l && labels.indexOf(l) === i; }).sort().forEach(function (label) {
      var idx = hashOf(label) % PALETTE.length;
      for (var n = 0; n < PALETTE.length && taken[idx]; n++) idx = (idx + 1) % PALETTE.length;
      taken[idx] = true;
      byLabel[label] = PALETTE[idx];
    });
    return labels.map(function (l) { return byLabel[l] || PALETTE[PALETTE.length - 1]; });
  }

  // как в штатной строке Jira: «13 November 2026 09:41»
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function longDate(iso) {
    var d = iso ? new Date(iso) : null;
    if (!d || isNaN(d.getTime())) return '';
    var p2 = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear() + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes());
  }

  // feature/KRMA-10108-add-base-transformation -> KRMA-10108; release/hotfix -> hotfix; main -> main
  function shortBranch(branch) {
    var name = branch.slice(branch.lastIndexOf('/') + 1) || branch;
    var key = /^[A-Za-z][A-Za-z0-9]*-\d+/.exec(name);
    return key ? key[0] : name;
  }

  // одна строка: значок репозитория, ID, статус, целевая ветка, дата обновления
  function prNode(pr, label, color) {
    var item = el('div', 'prx-item');
    var main = el('span', 'prx-main');
    item.appendChild(main);

    var repo = repoOf(pr.url);
    if (repo && settings.pr.repo) {
      var badge = el('a', 'prx-repo', label || repo.name);
      badge.href = pr.url;
      badge.target = '_blank';
      badge.rel = 'noopener';
      badge.style.backgroundColor = color[0];
      badge.style.color = color[1];
      badge.title = repo.owner + '/' + repo.name;
      main.appendChild(badge);
    }

    var id = el('a', 'prx-id', pr.id || 'PR');
    id.href = pr.url;
    id.target = '_blank';
    id.rel = 'noopener';
    if (pr.title) id.title = pr.title;
    main.appendChild(id);

    if (pr.state && settings.pr.state) main.appendChild(el('span', pr.stateClass + ' prx-state', pr.state));

    if (pr.branch && settings.pr.branch) {
      main.appendChild(el('span', 'prx-arrow', '→'));
      var branch = el('span', 'aui-lozenge aui-lozenge-subtle prx-branch', settings.pr.shortBranch ? shortBranch(pr.branch) : pr.branch);
      branch.title = 'Target branch: ' + pr.branch;
      main.appendChild(branch);
    }

    var full = longDate(pr.updatedIso);
    var when = full ? 'Updated ' + full : pr.updated;
    if (when && settings.pr.updated) {
      var updated = el('span', 'prx-updated', when);
      item.appendChild(updated);
    }

    return item;
  }

  function getList(info) {
    var list = info.querySelector(':scope > .prx-list');
    if (!list) {
      list = el('div', 'prx-list');
      info.appendChild(list);
      var summary = info.closest('.github-pull-request-summary');
      if (summary) summary.classList.add('prx-on');
    }
    list.textContent = '';
    info.classList.remove('prx-ok');
    return list;
  }

  function renderNote(info, text, onRetry) {
    var list = getList(info);
    var note = el('div', 'prx-note', text);
    if (onRetry) note.appendChild(refreshButton(onRetry));
    list.appendChild(note);
  }

  function refreshButton(onClick) {
    var btn = el('button', 'prx-refresh', '↻');
    btn.type = 'button';
    btn.title = 'Обновить данные о пулл-реквестах';
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      onClick();
    });
    return btn;
  }

  function renderPrs(info, prs, onRefresh) {
    var list = getList(info);
    if (!prs.length) {
      renderNote(info, 'Пулл-реквесты не найдены ', onRefresh);
      return;
    }
    var labels = repoLabels(prs);
    var colors = repoColors(labels);
    prs.forEach(function (pr, i) { list.appendChild(prNode(pr, labels[i], colors[i])); });
    info.classList.add('prx-ok');

    // блок пулл-реквестов — первым, перед branches / commits / builds
    var summary = info.closest('.github-pull-request-summary');
    var parent = summary && summary.parentNode;
    if (settings.pr.top && parent && parent.firstElementChild !== summary) {
      summary.__jtNext = summary.nextElementSibling; // чтобы вернуть на место при отключении
      parent.insertBefore(summary, parent.firstElementChild);
    }
  }

  // ---------- основной цикл ----------

  function issueKeyOf(info) {
    var mod = info.closest('[data-issue-key]');
    if (mod) return mod.getAttribute('data-issue-key');
    var m = /\/browse\/([A-Z][A-Z0-9_]*-\d+)/.exec(location.pathname) || /selectedIssue=([A-Z][A-Z0-9_]*-\d+)/.exec(location.search);
    return m ? m[1] : location.pathname + location.search;
  }

  function load(info, force) {
    if (!settings.prInline) return;
    var link = info.querySelector('.pullrequest-summary-link');
    if (!link) return;
    var count = parseInt(txt(link.querySelector('.count')), 10);
    if (count === 0) return;

    var key = issueKeyOf(info);
    var reload = function () { load(info, true); };
    var cached = cache.get(key);
    if (!force && cached && Date.now() - cached.time < CACHE_TTL) {
      renderPrs(info, cached.prs, reload);
      return;
    }

    renderNote(info, 'Загрузка пулл-реквестов…');
    enqueue(async function () {
      var lastError;
      for (var attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        if (!info.isConnected || !settings.prInline) return; // панель перерисована или функция отключена
        try {
          var prs = await scrape(link);
          cache.set(key, { time: Date.now(), prs: prs });
          if (info.isConnected && settings.prInline) renderPrs(info, prs, reload);
          return;
        } catch (e) {
          lastError = e;
          log('warn', 'PR', key + ': попытка ' + attempt + ' из ' + MAX_ATTEMPTS + ' не удалась', e);
          if (e && e.message === 'problem') break;
          await sleep(1500 * attempt); // обработчик клика мог ещё не навеситься
        }
      }
      log('error', 'PR', key + ': не удалось загрузить пулл-реквесты за ' + MAX_ATTEMPTS + ' попытки', lastError);
      if (info.isConnected && settings.prInline) {
        renderNote(
          info,
          lastError && lastError.message === 'problem'
            ? 'Нет доступа к данным GitHub — откройте окно вручную '
            : 'Не удалось загрузить пулл-реквесты ',
          reload
        );
      }
    });
  }

  // ---------- Fix Version/s: фильтр релиза вместе с проектом библиотеки ----------

  var FIX_VERSION_LIBS = { KRMA: 'AAS', KLMA: 'AAS', UZKLMA: 'AAS', KRIA: 'ICL', KLIA: 'ICL', UZKLIA: 'ICL' };
  // обратный случай — задача библиотеки (AAS, ICL): проект приложения берём из названия версии («Avtoelon_iOS - 26.11.20»)
  var FIX_VERSION_APPS = {
    krisha_android: 'KRMA', krisha_ios: 'KRIA',
    kolesa_android: 'KLMA', kolesa_ios: 'KLIA',
    avtoelon_android: 'UZKLMA', avtoelon_ios: 'UZKLIA'
  };

  function fixVersionPartner(project, jql) {
    if (FIX_VERSION_LIBS[project]) return FIX_VERSION_LIBS[project];
    if (project !== 'AAS' && project !== 'ICL') return null;
    var v = /\bfixVersion\s*=\s*"([^"]+)"/i.exec(jql) || /\bfixVersion\s*=\s*'([^']+)'/i.exec(jql);
    if (!v) return null;
    var app = v[1].split(' - ')[0].trim().toLowerCase().replace(/[\s_-]+/g, '_');
    return FIX_VERSION_APPS[app] || null;
  }

  // project = KRMA AND fixVersion = "…"  ->  /browse/<задача>?jql=project in (KRMA, AAS) AND fixVersion = "…"
  function fixVersionLinks() {
    var links = document.querySelectorAll('#fixfor-val a[href*="jql="], #fixVersions-field a[href*="jql="]');
    Array.prototype.forEach.call(links, function (a) {
      var orig = a.getAttribute('data-jt-orig');
      if (!settings.fixVersionLink) {
        if (orig) { a.setAttribute('href', orig); a.removeAttribute('data-jt-orig'); } // вернуть как было
        return;
      }
      if (orig) return; // уже переписана
      var href = a.getAttribute('href');
      var url;
      try { url = new URL(href, location.origin); } catch (e) { return; }
      var jql = url.searchParams.get('jql') || '';
      var m = /\bproject\s*=\s*"?([A-Z][A-Z0-9]*)"?/i.exec(jql);
      var project = m && m[1].toUpperCase();
      var lib = project && fixVersionPartner(project, jql);
      if (!lib) return;
      var newJql = jql.slice(0, m.index) + 'project in (' + project + ', ' + lib + ')' + jql.slice(m.index + m[0].length);
      // как в штатных фильтрах из задачи: /browse/<ключ задачи>?jql=…
      var keyEl = document.getElementById('key-val');
      var key = keyEl ? (keyEl.getAttribute('data-issue-key') || txt(keyEl)) : '';
      var base = /^[A-Z][A-Z0-9]*-\d+$/.test(key) ? '/browse/' + key : url.pathname;
      a.setAttribute('data-jt-orig', href);
      a.setAttribute('href', base + '?jql=' + encodeURIComponent(newJql));
    });
  }

  function scan() {
    addMenuItem();
    addCheckButton();
    fixVersionLinks();
    if (!settings.prInline) return;
    var nodes = document.querySelectorAll('.pullrequest-info:not([data-prx])');
    Array.prototype.forEach.call(nodes, function (info) {
      info.setAttribute('data-prx', '1');
      load(info, false);
    });
  }

  // возвращает панель задачи в штатный вид
  function removePrInline() {
    Array.prototype.forEach.call(document.querySelectorAll('.pullrequest-info[data-prx]'), function (info) {
      info.removeAttribute('data-prx');
      info.classList.remove('prx-ok');
      var list = info.querySelector(':scope > .prx-list');
      if (list) list.remove();
      var summary = info.closest('.github-pull-request-summary');
      if (!summary) return;
      summary.classList.remove('prx-on');
      var next = summary.__jtNext;
      if (next && next.parentNode === summary.parentNode) next.parentNode.insertBefore(summary, next);
      summary.__jtNext = null;
    });
  }

  function applyFeature(id) {
    if (id === 'wideDashboard') applyWideDashboard();
    if (id === 'prInline') {
      if (settings.prInline) scan();
      else removePrInline();
    }
    if (id === 'checkTicket') addCheckButton();
    if (id === 'fixVersionLink') fixVersionLinks();
  }

  // ---------- тикет проверки: кнопка в Jira ----------

  function addCheckButton() {
    var old = document.getElementById('jt-check-container');
    var bar = document.querySelector('.command-bar .aui-toolbar2-primary');
    var keyEl = document.getElementById('key-val');
    var key = keyEl ? (keyEl.getAttribute('data-issue-key') || txt(keyEl)) : '';
    var cfg = /^[A-Z][A-Z0-9]*-\d+$/.test(key) ? checkConf(key.split('-')[0]) : null;
    // в некоторых типах задач (например, Release) чеклист не нужен
    var type = txt(document.getElementById('type-val')).toLowerCase();
    var skip = settings.check.skipTypes.split(',').some(function (t) { return t.trim() && t.trim().toLowerCase() === type; });
    if (!settings.checkTicket || !bar || !cfg || skip) {
      if (old) old.remove();
      return;
    }
    if (old) {
      if (bar.contains(old)) return;
      old.remove();
    }
    var box = el('div', 'aui-buttons pluggable-ops');
    box.id = 'jt-check-container';
    var btn = el('a', 'aui-button', '+ чеклист');
    btn.id = 'jt-check-btn';
    btn.href = '#';
    btn.title = cfg.component
      ? 'Создать в Jira чеклист (проект ' + settings.check.mcProject + ', компонент «' + cfg.component + '»)'
      : 'Создать в Confluence страницу проверки по шаблону «' + cfg.template + '»';
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      // ключ и название читаем в момент клика: Jira меняет их без перезагрузки страницы
      var k = document.getElementById('key-val');
      var issueKey = k ? (k.getAttribute('data-issue-key') || txt(k)) : key;
      var conf = checkConf(issueKey.split('-')[0]) || cfg;
      var summary = txt(document.getElementById('summary-val'));
      if (conf.component) {
        if (btn.getAttribute('aria-disabled') === 'true') return; // уже создаём
        // вкладку открываем сразу по клику, иначе браузер заблокирует её как всплывающее окно
        var tab = null;
        try { tab = window.open('about:blank', '_blank'); } catch (err) { tab = null; }
        createChecklist(btn, issueKey, summary, conf.component, tab);
        return;
      }
      var job = { key: issueKey, title: (issueKey + ' ' + summary).trim(), parent: conf.parent, template: conf.template };
      window.open(
        CONFLUENCE + '/pages/viewpage.action?pageId=' + conf.parent + CHECK_HASH + encodeURIComponent(JSON.stringify(job)),
        '_blank',
        'noopener'
      );
    });
    box.appendChild(btn);
    bar.appendChild(box);
  }

  // ---------- тикет проверки: чеклист в Jira ----------

  async function jiraApi(method, path, body) {
    var res = await fetch('/rest/api/2/' + path, {
      method: method,
      credentials: 'same-origin',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Atlassian-Token': 'no-check' },
      body: body ? JSON.stringify(body) : undefined
    });
    var data = null;
    try { data = await res.json(); } catch (e) { /* пустой ответ */ }
    if (!res.ok) {
      var parts = ((data && data.errorMessages) || []).slice();
      Object.keys((data && data.errors) || {}).forEach(function (k) { parts.push(k + ': ' + data.errors[k]); });
      throw new Error(parts.join('; ') || 'HTTP ' + res.status);
    }
    return data;
  }

  // сообщение на светло-жёлтом фоне под заголовком страницы; autoHide — само исчезает через 5 секунд
  function showNote(text, link, autoHide, level) {
    // сообщения, которые сами не исчезают, — это ошибки, если не сказано иное
    log(level || (autoHide ? 'info' : 'error'), 'сообщение', text + (link ? ' ' + link : ''));
    var note = document.getElementById('jt-note');
    if (note) note.remove();
    note = el('div');
    note.id = 'jt-note';
    note.setAttribute('role', 'status');
    var base = 'box-sizing:border-box;display:flex;align-items:flex-start;gap:12px;padding:8px 12px;background:#fffae6;' +
      'border:1px solid #ffe380;border-radius:3px;color:#172b4d;font-size:14px;font-weight:400;line-height:1.4;text-align:left;';
    var body = el('span', null, 'Useful Tweaks: ' + text + ' ');
    body.style.cssText = 'flex:1 1 auto;min-width:0;';
    if (link) {
      var a = el('a', null, link);
      a.href = '/browse/' + link;
      a.target = '_blank';
      a.rel = 'noopener';
      a.style.cssText = 'font-weight:600;';
      body.appendChild(a);
    }
    note.appendChild(body);
    var close = el('span', null, '×');
    close.title = 'Скрыть';
    close.style.cssText = 'flex:none;cursor:pointer;font-weight:600;color:#6b778c;';
    close.addEventListener('click', function () { note.remove(); });
    note.appendChild(close);

    // заголовок задачи в Jira или страницы в Confluence
    var title = document.getElementById('summary-val') || document.getElementById('title-text');
    var anchor = title && (title.closest('.aui-page-header') || title);
    if (anchor && anchor.parentNode) {
      note.style.cssText = base + 'margin:8px 0;';
      anchor.parentNode.insertBefore(note, anchor.nextSibling);
    } else {
      // заголовка на странице нет (например, редактор) — показываем сверху по центру
      note.style.cssText = base + 'position:fixed;top:64px;left:50%;transform:translateX(-50%);z-index:10000;' +
        'width:560px;max-width:calc(100% - 32px);box-shadow:0 4px 12px rgba(9,30,66,.2);';
      document.body.appendChild(note);
    }
    if (autoHide) setTimeout(function () { note.remove(); }, 5000);
  }

  function jiraNote(text, link, autoHide) {
    showNote(text, link, autoHide);
  }

  // ключ уже существующего чеклиста: связанного с задачей или с тем же названием; null, если такого нет
  async function findChecklist(issueKey, summary) {
    var project = settings.check.mcProject;
    var search = async function (jql) {
      var data = await jiraApi('GET', 'search?maxResults=20&fields=summary&jql=' + encodeURIComponent(jql));
      return (data && data.issues) || [];
    };
    try {
      var linked = await search('project = "' + project + '" AND issue in linkedIssues("' + issueKey + '") ORDER BY created DESC');
      if (linked.length) return linked[0].key;
    } catch (e) { /* ищем по названию */ }
    try {
      // поиск по тексту неточный, поэтому сверяем название целиком
      var quoted = summary.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      var same = await search('project = "' + project + '" AND summary ~ "\\"' + quoted + '\\"" ORDER BY created DESC');
      for (var i = 0; i < same.length; i++) {
        if (same[i].fields && String(same[i].fields.summary).trim() === summary) return same[i].key;
      }
    } catch (e) { /* не нашли — создаём новый */ }
    return null;
  }

  async function createChecklist(btn, issueKey, summary, component, tab) {
    var label = btn.textContent;
    btn.setAttribute('aria-disabled', 'true');
    btn.textContent = 'создаю…';
    var created = null;
    try {
      // чеклист для этой задачи уже есть — открываем его, а не заводим второй
      var existing = await findChecklist(issueKey, summary);
      if (existing) {
        log('info', 'чеклист', issueKey + ': чеклист уже есть — ' + existing);
        if (tab && !tab.closed) {
          // сообщение покажет новая вкладка, когда откроет тикет
          try { localStorage.setItem(NOTICE_KEY, JSON.stringify({ id: existing, time: Date.now() })); } catch (e) { /* ignore */ }
          tab.opener = null;
          tab.location.href = location.origin + '/browse/' + existing;
        } else {
          jiraNote('чеклист для этой задачи уже есть, новый не создавался:', existing, true);
        }
        btn.removeAttribute('aria-disabled');
        btn.textContent = label;
        return;
      }
      var fields = {
        project: { key: settings.check.mcProject },
        issuetype: { name: settings.check.mcType },
        summary: summary,
        description: settings.check.mcDescription,
        components: [{ name: component }]
      };
      var user = meta('ajs-remote-user');
      if (user) fields.assignee = { name: user };
      created = (await jiraApi('POST', 'issue', { fields: fields })).key;
      log('info', 'чеклист', issueKey + ': создан чеклист ' + created);

      // связь ставим отдельным запросом: так она не зависит от настроек экрана создания
      var types = ((await jiraApi('GET', 'issueLinkType')).issueLinkTypes) || [];
      var type = null, outward = true;
      types.forEach(function (t) {
        if (type) return;
        if (t.outward === settings.check.mcLink) { type = t; outward = true; }
        else if (t.inward === settings.check.mcLink) { type = t; outward = false; }
      });
      if (!type) throw new Error('не нашёл тип связи «' + settings.check.mcLink + '»');
      // «чеклист relates to задача»
      await jiraApi('POST', 'issueLink', {
        type: { name: type.name },
        inwardIssue: { key: outward ? created : issueKey },
        outwardIssue: { key: outward ? issueKey : created }
      });
      // тикет откроется во вкладке; сообщение нужно, только если браузер её не открыл
      if (!tab || tab.closed) jiraNote('создан чеклист', created, true);
      // просим Jira перерисовать задачу, чтобы связь появилась в «Issue Links»
      try {
        var J = window.JIRA;
        if (J && J.trigger && J.Events && J.Issue) {
          J.trigger(J.Events.REFRESH_ISSUE_PAGE, [J.Issue.getIssueId()]);
        }
      } catch (e) { /* связь появится после перезагрузки страницы */ }
    } catch (e) {
      if (created) jiraNote('чеклист создан, но связать его с ' + issueKey + ' не получилось (' + e.message + ').', created);
      else jiraNote('не получилось создать чеклист: ' + e.message);
    }
    // новый тикет — в заранее открытой вкладке; если ничего не создалось, вкладку закрываем
    try {
      if (tab && !tab.closed) {
        if (created) { tab.opener = null; tab.location.href = location.origin + '/browse/' + created; }
        else tab.close();
      }
    } catch (e) { /* ссылка есть в сообщении */ }
    btn.removeAttribute('aria-disabled');
    btn.textContent = label;
  }

  // ---------- тикет проверки: страница в Confluence ----------

  function meta(name) {
    var m = document.querySelector('meta[name="' + name + '"]');
    return m ? m.getAttribute('content') || '' : '';
  }

  function readJob() {
    var job = null;
    if (location.hash.indexOf(CHECK_HASH) === 0) {
      try { job = JSON.parse(decodeURIComponent(location.hash.slice(CHECK_HASH.length))); } catch (e) { job = null; }
      try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* ignore */ }
      // данные пришли из адреса — берём только то, что похоже на правду
      if (!job || !/^[A-Z][A-Z0-9]*-\d+$/.test(job.key) || !/^\d+$/.test(job.parent) ||
          typeof job.title !== 'string' || typeof job.template !== 'string') return null;
      job = { key: job.key, title: job.title.slice(0, 255), parent: job.parent, template: job.template.slice(0, 255), time: Date.now(), stage: 'new' };
      saveJob(job);
      return job;
    }
    try { job = JSON.parse(sessionStorage.getItem(CHECK_KEY) || 'null'); } catch (e) { job = null; }
    if (job && Date.now() - job.time > CHECK_TTL) { saveJob(null); job = null; }
    return job;
  }

  function saveJob(job) {
    try {
      if (job) sessionStorage.setItem(CHECK_KEY, JSON.stringify(job));
      else sessionStorage.removeItem(CHECK_KEY);
    } catch (e) { /* ignore */ }
  }

  function confluenceNote(text, autoHide) {
    showNote(text, null, autoHide);
  }

  async function findTemplateId(ctx, spaceKey, name) {
    var urls = [
      '/rest/create-dialog/1.0/blueprints/web-items?spaceKey=',
      '/rest/experimental/template/page?limit=200&spaceKey=',
      '/rest/api/template/page?limit=200&spaceKey='
    ];
    for (var i = 0; i < urls.length; i++) {
      try {
        var res = await fetch(ctx + urls[i] + encodeURIComponent(spaceKey), { credentials: 'same-origin', headers: { Accept: 'application/json' } });
        if (!res.ok) continue;
        var data = await res.json();
        var list = Array.isArray(data) ? data : (data && data.results) || [];
        for (var j = 0; j < list.length; j++) {
          var item = list[j] || {};
          var id = String(item.templateId || '');
          if (/^\d+$/.test(id) && id !== '0' && String(item.name || item.title || '').trim() === name) return id;
        }
      } catch (e) { /* пробуем следующий адрес */ }
    }
    return null;
  }

  function xml(text) {
    return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // текст шаблона в формате хранения Confluence; null, если получить не удалось
  async function templateStorage(ctx, id) {
    var urls = ['/rest/api/template/', '/rest/experimental/template/'];
    for (var i = 0; i < urls.length; i++) {
      try {
        var res = await fetch(ctx + urls[i] + id + '?expand=body', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
        if (!res.ok) continue;
        var data = await res.json();
        var value = data && data.body && data.body.storage && data.body.storage.value;
        if (typeof value === 'string') return value;
      } catch (e) { /* пробуем следующий адрес */ }
    }
    return null;
  }

  // макрос «задача Jira» — карточка с ключом, названием и статусом
  async function jiraMacro(ctx, key) {
    var params = '';
    try {
      // к какому серверу Jira привязан Confluence; без этого макрос берёт основной
      var res = await fetch(ctx + '/rest/jiraanywhere/1.0/servers', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
      var list = res.ok ? await res.json() : [];
      var server = null;
      (Array.isArray(list) ? list : []).forEach(function (srv) {
        if (srv && srv.id && srv.name && (!server || srv.selected)) server = srv;
      });
      if (server) {
        params = '<ac:parameter ac:name="server">' + xml(server.name) + '</ac:parameter>' +
          '<ac:parameter ac:name="serverId">' + xml(server.id) + '</ac:parameter>';
      }
    } catch (e) { /* обойдёмся без сервера */ }
    return '<ac:structured-macro ac:name="jira" ac:schema-version="1">' + params +
      '<ac:parameter ac:name="key">' + xml(key) + '</ac:parameter></ac:structured-macro>';
  }

  // подставляет в текст шаблона карточку задачи и ответственного QA
  async function fillStorage(ctx, storage, job) {
    var macro = await jiraMacro(ctx, job.key);
    var holder = /<ac:placeholder[^>]*ac:type="jira"[^>]*>[\s\S]*?<\/ac:placeholder>|<ac:placeholder[^>]*ac:type="jira"[^>]*\/>/;
    var emptyTop = /^\s*<p>(?:\s|&nbsp;|<br\s*\/?>)*<\/p>/;
    if (holder.test(storage)) storage = storage.replace(holder, function () { return macro; }); // место для задачи есть в шаблоне
    else if (emptyTop.test(storage)) storage = storage.replace(emptyTop, function () { return '<p>' + macro + '</p>'; });
    else storage = '<p>' + macro + '</p>' + storage; // первой строкой, под заголовком

    var userKey = meta('ajs-remote-user-key');
    var user = meta('ajs-remote-user');
    if (userKey || user) {
      var mention = '<ac:link><ri:user ' + (userKey ? 'ri:userkey="' + xml(userKey) + '"' : 'ri:username="' + xml(user) + '"') + ' /></ac:link>';
      var row = new RegExp('(<th[^>]*>(?:\\s|<[^>]+>)*' + CHECK_ROW_QA + '(?:\\s|&nbsp;|<[^>]+>)*<\\/th>\\s*<td[^>]*>)([\\s\\S]*?)(<\\/td>)');
      storage = storage.replace(row, function (all, before, inner, after) {
        // не трогаем ячейку, если в шаблоне там уже что-то осмысленное
        var text = inner.replace(/<ac:placeholder[\s\S]*?<\/ac:placeholder>/g, '').replace(/<[^>]+>|&nbsp;|\s/g, '');
        return text ? all : before + mention + after;
      });
    }
    return storage;
  }

  // номер уже существующей страницы с таким заголовком; null, если её нет
  async function findPage(ctx, spaceKey, title) {
    try {
      var res = await fetch(ctx + '/rest/api/content?type=page&limit=1&spaceKey=' + encodeURIComponent(spaceKey) +
        '&title=' + encodeURIComponent(title), { credentials: 'same-origin', headers: { Accept: 'application/json' } });
      var data = res.ok ? await res.json() : null;
      var page = data && data.results && data.results[0];
      return page && /^\d+$/.test(String(page.id)) ? String(page.id) : null;
    } catch (e) {
      return null;
    }
  }

  async function createPage(ctx, spaceKey, job, storage) {
    var res = await fetch(ctx + '/rest/api/content', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Atlassian-Token': 'no-check' },
      body: JSON.stringify({
        type: 'page',
        title: job.title,
        space: { key: spaceKey },
        ancestors: [{ id: job.parent }],
        body: { storage: { value: storage, representation: 'storage' } }
      })
    });
    var data = null;
    try { data = await res.json(); } catch (e) { /* пустой ответ */ }
    if (!res.ok || !data || !data.id) throw new Error((data && data.message) || 'HTTP ' + res.status);
    return data.id;
  }

  async function startCreate(job) {
    var ctx = meta('ajs-context-path');
    var spaceKey = meta('ajs-space-key');
    job.stage = 'manual'; // если вернёмся на эту страницу, второй раз создавать не будем
    saveJob(job);
    var id = spaceKey ? await findTemplateId(ctx, spaceKey, job.template) : null;
    if (!id) {
      confluenceNote('не нашёл шаблон «' + job.template + '». Создайте страницу из этого шаблона вручную (кнопка «…» рядом с «Создать») — ' +
        'заголовок, задача и ответственный QA подставятся сами.');
      return;
    }
    // страница для этой задачи уже есть — открываем её, а не создаём вторую
    var existing = await findPage(ctx, spaceKey, job.title);
    if (existing) {
      saveJob(null);
      try { sessionStorage.setItem(NOTICE_KEY, JSON.stringify({ id: existing, time: Date.now() })); } catch (e) { /* ignore */ }
      log('info', 'Confluence', job.key + ': страница уже есть — ' + existing);
      location.href = ctx + '/pages/viewpage.action?pageId=' + existing;
      return;
    }
    // основной путь: собираем страницу из шаблона и сразу сохраняем её
    var storage = await templateStorage(ctx, id);
    if (storage != null) {
      try {
        var pageId = await createPage(ctx, spaceKey, job, await fillStorage(ctx, storage, job));
        saveJob(null);
        log('info', 'Confluence', job.key + ': создана страница ' + pageId);
        location.href = ctx + '/pages/viewpage.action?pageId=' + pageId;
      } catch (e) {
        saveJob(null);
        confluenceNote('не получилось сохранить страницу «' + job.title + '»: ' + e.message);
      }
      return;
    }
    // запасной путь: текст шаблона получить не удалось — открываем редактор и заполняем его там
    job.fallback = true;
    saveJob(job);
    location.href = ctx + '/pages/createpage-entervariables.action?templateId=' + id +
      '&spaceKey=' + encodeURIComponent(spaceKey) + '&newSpaceKey=' + encodeURIComponent(spaceKey) +
      '&fromPageId=' + job.parent + '&title=' + encodeURIComponent(job.title) +
      // без токена Confluence отвечает «Сессия закончена»
      (meta('atlassian-token') ? '&atl_token=' + encodeURIComponent(meta('atlassian-token')) : '');
  }

  function editorBody() {
    var frames = document.querySelectorAll('iframe');
    for (var i = 0; i < frames.length; i++) {
      try {
        var body = frames[i].contentDocument && frames[i].contentDocument.body;
        if (body && body.id === 'tinymce') return body;
      } catch (e) { /* чужой фрейм */ }
    }
    return null;
  }

  // ячейка таблицы шаблона по названию строки; null, если строки нет или она уже заполнена руками
  function templateCell(body, rowName) {
    var ths = body.querySelectorAll('th');
    for (var i = 0; i < ths.length; i++) {
      if (txt(ths[i]) !== rowName) continue;
      var td = ths[i].parentNode.querySelector('td');
      if (!td) return null;
      if (td.querySelector('.jt-filled')) return null;
      return td.querySelector('.text-placeholder') || !txt(td) ? td : null;
    }
    return null;
  }

  function fillCell(td, node) {
    while (td.firstChild) td.removeChild(td.firstChild);
    node.classList.add('jt-filled');
    td.appendChild(node);
  }

  function fillTemplate(job) {
    var body = editorBody();
    if (!body) return false;
    var doc = body.ownerDocument;
    var done = false;

    var title = document.getElementById('content-title');
    if (title && !title.value) {
      title.value = job.title;
      title.dispatchEvent(new Event('input', { bubbles: true }));
      title.dispatchEvent(new Event('change', { bubbles: true }));
    }

    // ссылка на тикет: в строку «Задача», если она есть в шаблоне, иначе — первой строкой страницы, под заголовком
    var url = JIRA + '/browse/' + job.key;
    var hasLink = Array.prototype.some.call(body.querySelectorAll('a'), function (a) { return a.getAttribute('href') === url; });
    if (!hasLink) {
      var link = doc.createElement('a');
      link.href = url;
      link.textContent = url;
      var issueCell = templateCell(body, CHECK_ROW_ISSUE);
      var holder = body.querySelector('.text-placeholder[data-placeholder-type="jira"]');
      var first = body.firstElementChild;
      if (issueCell) {
        fillCell(issueCell, link);
      } else if (holder) {
        link.classList.add('jt-filled');
        holder.parentNode.replaceChild(link, holder);
      } else if (first && first.tagName === 'P' && !txt(first) && !first.querySelector('img, a')) {
        fillCell(first, link); // шаблон начинается с пустой строки — занимаем её
      } else {
        var para = doc.createElement('p');
        link.classList.add('jt-filled');
        para.appendChild(link);
        body.insertBefore(para, body.firstChild);
      }
      done = true;
    }

    var user = meta('ajs-remote-user');
    var qaCell = user ? templateCell(body, CHECK_ROW_QA) : null;
    if (qaCell) {
      var mention = doc.createElement('a');
      mention.className = 'confluence-userlink user-mention';
      mention.setAttribute('data-username', user);
      mention.setAttribute('username', user);
      if (meta('ajs-remote-user-key')) mention.setAttribute('userkey', meta('ajs-remote-user-key'));
      mention.setAttribute('data-linked-resource-type', 'userinfo');
      mention.setAttribute('data-base-url', meta('ajs-base-url') || CONFLUENCE);
      mention.href = meta('ajs-context-path') + '/display/~' + encodeURIComponent(user);
      mention.textContent = meta('ajs-current-user-fullname') || user;
      fillCell(qaCell, mention);
      done = true;
    }

    if (done) {
      // сообщаем редактору об изменении, если он доступен из скрипта
      try {
        var ed = window.tinymce && window.tinymce.activeEditor;
        if (ed) { ed.undoManager.add(); ed.nodeChanged(); }
      } catch (e) { /* ignore */ }
    }
    return done;
  }

  async function fillEditor(job) {
    var start = Date.now();
    var filled = false;
    var quiet = 0; // сколько проверок подряд заполнять было нечего
    // редактор грузится и синхронизируется не сразу и может вернуть шаблон обратно — проверяем несколько раз
    while (Date.now() - start < 60000) {
      var body = editorBody();
      if (body && body.querySelector('th')) {
        if (fillTemplate(job)) { filled = true; quiet = 0; }
        else if (filled && ++quiet >= 6) break;
      }
      await sleep(500);
    }
    saveJob(null);
    if (filled && job.fallback) {
      confluenceNote('текст шаблона получить не удалось, поэтому страница открыта в редакторе: ссылка на задачу вставлена обычным адресом, сохраните страницу сами.');
    }
    if (!filled) confluenceNote('не получилось заполнить шаблон: редактор не загрузился или в нём нет таблицы шаблона.');
  }

  // сообщение, оставленное перед переходом на уже существующую страницу или тикет
  function takeNotice(storage, matches) {
    try {
      var notice = JSON.parse(storage.getItem(NOTICE_KEY) || 'null');
      if (!notice) return false;
      if (Date.now() - notice.time > NOTICE_TTL) { storage.removeItem(NOTICE_KEY); return false; }
      if (!matches(String(notice.id))) return false;
      storage.removeItem(NOTICE_KEY);
      return true;
    } catch (e) {
      return false;
    }
  }

  function confluenceMain() {
    if (takeNotice(sessionStorage, function (id) { return meta('ajs-page-id') === id; })) {
      confluenceNote('страница для этой задачи уже есть — открыта существующая, новая не создавалась.', true);
    }
    var job = readJob();
    if (!job) return;
    var isEditor = !!document.getElementById('content-title');
    if (isEditor) {
      if (meta('ajs-new-page') === 'true' && meta('ajs-parent-page-id') === job.parent) fillEditor(job);
    } else if (job.stage === 'new' && meta('ajs-page-id') === job.parent) {
      startCreate(job);
    }
  }

  // описание из строк: «- » — пункт списка, «  - » — вложенный пункт, остальное — обычный абзац
  function descNode(text) {
    var box = el('span', 'jt-feature-desc');
    var list = null, sub = null;
    String(text).split('\n').forEach(function (line) {
      var m = /^(\s*)- (.*)$/.exec(line);
      if (!m) {
        list = sub = null;
        box.appendChild(el('span', 'jt-desc-p', line));
        return;
      }
      if (m[1].length && list) {
        if (!sub) { sub = el('ul', 'jt-desc-list'); (list.lastElementChild || list).appendChild(sub); }
        sub.appendChild(el('li', '', m[2]));
        return;
      }
      sub = null;
      if (!list) { list = el('ul', 'jt-desc-list'); box.appendChild(list); }
      list.appendChild(el('li', '', m[2]));
    });
    return box;
  }

  // ---------- пункт меню и страница настроек ----------

  function addMenuItem() {
    var menu = document.getElementById('system-admin-menu-content');
    if (!menu || document.getElementById('jt-menu-link')) return;
    var section = el('div', 'aui-dropdown2-section');
    section.id = 'jt-menu-section';
    section.appendChild(el('strong', '', 'Userscript'));
    var ul = el('ul', 'aui-list-truncate');
    var li = el('li');
    var link = el('a', 'aui-nav-link', 'Useful Tweaks');
    link.id = 'jt-menu-link';
    link.href = '#jira-tweaks';
    link.addEventListener('click', function (e) {
      e.preventDefault();
      openPage();
    });
    li.appendChild(link);
    ul.appendChild(li);
    section.appendChild(ul);
    menu.appendChild(section);
  }

  function closePage() {
    var page = document.getElementById('jt-page');
    if (page) page.remove();
    document.documentElement.classList.remove('jt-page-open');
    document.removeEventListener('keydown', onPageKey, true);
  }

  function onPageKey(e) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      closePage();
    }
  }

  // карточка «Журнал» на странице настроек
  function logCard() {
    logBoxDrain();
    var card = el('div', 'jt-feature jt-log-card');
    var text = el('span');
    text.appendChild(el('span', 'jt-feature-title', 'Журнал'));
    text.appendChild(descNode(
      'Общий журнал ошибок и важных действий скрипта за последние 7 дней — чтобы посмотреть, что пошло не так, и при необходимости поделиться.\n' +
      '- ошибки с Confluence и тестовой A/B-платформы приходят сюда сами\n' +
      '- журнал A/B-платформы ПРОД — другой домен, его подтягивает кнопка «Подтянуть A/B ПРОД» (на секунду откроется маленькое окно) и каждая смена настройки для ПРОД\n' +
      'Журнал хранится только в этом браузере.'));
    card.appendChild(text);
    var count = logRead().filter(function (r) { return r.l === 'error'; }).length;
    var state = el('span', 'jt-feature-state aui-lozenge ' + (count ? 'aui-lozenge-error' : 'aui-lozenge-subtle'), count ? 'Ошибок: ' + count : 'Ошибок нет');
    card.appendChild(state);

    var spoiler = el('details', 'jt-options');
    spoiler.id = 'jt-log-spoiler';
    spoiler.appendChild(el('summary', '', 'Показать журнал'));
    spoiler.appendChild(logPanel(function (button, status) {
      button('Подтянуть A/B ПРОД', function () {
        var win = null;
        try { win = window.open(MODER_ORIGIN + '/' + LOG_SEND_HASH, 'usefulTweaksLog', 'width=360,height=200,left=40,top=40'); } catch (e) { win = null; }
        if (!win) { status.textContent = 'Браузер не дал открыть окно — разрешите всплывающие окна для Jira'; return; }
        status.textContent = 'Жду журнал A/B ПРОД…';
        var timer = setTimeout(function () {
          document.removeEventListener('useful-tweaks-log-moder', onGot);
          status.textContent = 'A/B ПРОД не ответила — откройте experiments.moder.site и проверьте, что скрипт там включён';
        }, 15000);
        var onGot = function (e) {
          clearTimeout(timer);
          document.removeEventListener('useful-tweaks-log-moder', onGot);
          status.textContent = 'A/B ПРОД: новых записей ' + e.detail;
        };
        document.addEventListener('useful-tweaks-log-moder', onGot);
      });
    }));

    var wrap = el('div');
    wrap.appendChild(card);
    wrap.appendChild(spoiler);
    return wrap;
  }

  // что открывает «Спросить ИИ» по умолчанию
  function aiOptions() {
    var spoiler = el('details', 'jt-options');
    spoiler.id = 'jt-ai-spoiler';
    spoiler.appendChild(el('summary', '', 'Настройки'));
    var box = el('div');
    box.id = 'jt-ai-options';
    [['', 'Спрашивать каждый раз', 'кнопка «Спросить ИИ», при наведении — Claude и Codex'],
     ['claude', 'Claude', 'кнопка сразу открывает Claude'],
     ['codex', 'Codex', 'кнопка сразу открывает Codex']].forEach(function (o) {
      var row = el('label', 'jt-check');
      var input = el('input');
      input.type = 'radio';
      input.name = 'jt-ai-default';
      input.id = 'jt-ai-default-' + (o[0] || 'ask');
      input.checked = (settings.fbAiDefault || '') === o[0];
      input.addEventListener('change', function () {
        if (!input.checked) return;
        settings.fbAiDefault = o[0];
        saveSettings();
        syncFirebase();
      });
      row.appendChild(input);
      var text = el('span');
      text.appendChild(el('span', 'jt-check-title', o[1]));
      text.appendChild(el('span', 'jt-check-hint', o[2]));
      row.appendChild(text);
      box.appendChild(row);
    });
    box.appendChild(el('h3', '', 'Запрос и ссылки'));
    box.appendChild(el('p', '', 'К тексту запроса с новой строки добавляется ссылка на падение; всё вместе дописывается в конец ссылки Claude или Codex.\n' +
      'Изменения уходят в Firebase, когда вы выходите из поля (на секунду откроется маленькое окно Firebase).\n' +
      'Пустое поле — исходное значение.'));
    [['fbAiPrompt', 'Текст запроса', 'p'], ['fbAiClaudeUrl', 'Ссылка Claude', 'uc'], ['fbAiCodexUrl', 'Ссылка Codex', 'ux']].forEach(function (f) {
      var row = el('label', 'jt-field');
      row.appendChild(el('span', '', f[1]));
      var input = el('input');
      input.type = 'text';
      input.id = 'jt-ai-' + f[2];
      input.placeholder = AI_DEFAULTS[f[2]];
      input.value = settings[f[0]];
      input.addEventListener('input', function () {
        settings[f[0]] = input.value.trim() || AI_DEFAULTS[f[2]];
        saveSettings();
      });
      input.addEventListener('change', function () {
        if (!input.value.trim()) input.value = AI_DEFAULTS[f[2]];
        syncFirebase();
      });
      row.appendChild(input);
      box.appendChild(row);
    });
    spoiler.appendChild(box);
    return spoiler;
  }

  // Product и согласующие для тикетов из Crashlytics
  function crashOptions() {
    var spoiler = el('details', 'jt-options');
    spoiler.id = 'jt-crash-spoiler';
    spoiler.appendChild(el('summary', '', 'Настройки'));
    var box = el('div');
    box.id = 'jt-crash-options';
    box.appendChild(el('p', '', 'Product — как в списке Jira (например, Core), согласующие — логин в Jira (например, ivanov).\n' +
      'Единственный Product отмечается «По умолч.» автоматически; сними отметку — и он не будет подставляться.\n' +
      'Если Product несколько — подставляется отмеченный, а если не отмечен ни один, при создании нужно будет выбирать Product из списка.\n' +
      'Если у выбранного Product заданы оба согласующих — тикет создаётся сразу, без формы, иначе заданные поля подставляются в форму.'));


    var current = function () { return crashSettingsRead() || settings.crash; };
    var store = function () {
      var all = {};
      CRASH_GROUPS.forEach(function (g) {
        all[g.id] = Array.prototype.map.call(box.querySelectorAll('#jt-crash-' + g.id + ' .jt-data-row'), function (row) {
          var v = Array.prototype.map.call(row.querySelectorAll('input[type="text"]'), function (i) { return i.value; });
          v.push(row.querySelector('input.jt-crash-def:checked') ? 1 : 0);
          return v;
        });
      });
      crashSettingsWrite(all);
    };

    CRASH_GROUPS.forEach(function (g) {
      var wrap = el('div');
      wrap.id = 'jt-crash-' + g.id;
      wrap.appendChild(el('h3', '', g.title + ' — ' + g.projects.join(', ')));
      var head = el('div', 'jt-row jt-row-head');
      ['Product', 'Approval manager', 'Approval teamlead'].forEach(function (t) { head.appendChild(el('span', '', t)); });
      var defHead = el('span', 'jt-def', 'По умолч.');
      defHead.title = 'Product, который подставляется, если строк несколько. Не отмечен — спрашивать при создании';
      head.appendChild(defHead);
      head.appendChild(el('span', 'jt-del'));
      wrap.appendChild(head);
      var list = el('div');
      wrap.appendChild(list);
      var addRow = function (values) {
        var row = el('div', 'jt-row jt-data-row');
        [['Product', 'Product'], ['логин', 'Approval manager'], ['логин', 'Approval teamlead']].forEach(function (c, n) {
          var input = el('input');
          input.type = 'text';
          input.placeholder = c[0];
          input.setAttribute('aria-label', g.title + ': ' + c[1]);
          input.value = (values && values[n]) || '';
          row.appendChild(input);
        });
        // «по умолчанию»: одна на группу; повторный клик снимает отметку — тогда при создании спросим
        var defWrap = el('label', 'jt-def');
        var def = el('input');
        def.type = 'radio';
        def.name = 'jt-crash-def-' + g.id;
        def.className = 'jt-crash-def';
        def.title = 'Подставлять этот Product по умолчанию';
        // единственная строка отмечена автоматически, пока отметку не сняли вручную
        def.checked = values && values.length > 3 ? values[3] === 1 : list.querySelectorAll('.jt-data-row').length === 0 && single;
        var wasChecked = false;
        def.addEventListener('mousedown', function () { wasChecked = def.checked; });
        def.addEventListener('click', function () {
          if (wasChecked) def.checked = false;
          wasChecked = false;
          store();
        });
        defWrap.appendChild(def);
        row.appendChild(defWrap);
        var del = el('button', 'jt-del', '×');
        del.type = 'button';
        del.title = 'Удалить строку';
        del.addEventListener('click', function () { row.remove(); store(); });
        row.appendChild(del);
        list.appendChild(row);
        return row;
      };
      var rows = current()[g.id] || [];
      var single = rows.length <= 1;
      (rows.length ? rows : [null]).forEach(addRow);
      var add = el('button', 'aui-button', '+ Product');
      add.type = 'button';
      add.addEventListener('click', function () { addRow(null).querySelector('input').focus(); });
      wrap.appendChild(add);
      box.appendChild(wrap);
    });
    box.addEventListener('input', store);
    spoiler.appendChild(box);
    return spoiler;
  }

  // для каких сайтов A/B-платформы включён столбец «Ключ»
  function abOptions() {
    var spoiler = el('details', 'jt-options');
    spoiler.id = 'jt-ab-spoiler';
    spoiler.appendChild(el('summary', '', 'Настройки'));
    var box = el('div');
    box.id = 'jt-ab-options';
    [
      { id: 'abKolesa', title: 'ab-platform-ui-main-cmn-kube.kolesa-team.org', hint: 'Тестовая A/B-платформа' },
      { id: 'abModer', title: 'experiments.moder.site', hint: 'A/B-платформа ПРОД' }
    ].forEach(function (o) {
      var row = el('label', 'jt-check');
      var input = el('input');
      input.type = 'checkbox';
      input.id = 'jt-' + o.id;
      input.checked = !!settings[o.id];
      input.addEventListener('change', function () {
        settings[o.id] = input.checked;
        saveSettings();
        if (o.id === 'abModer') syncAbModer();
      });
      row.appendChild(input);
      var text = el('span');
      text.appendChild(el('span', 'jt-check-title', o.title));
      text.appendChild(el('span', 'jt-check-hint', o.hint));
      row.appendChild(text);
      box.appendChild(row);
    });
    spoiler.appendChild(box);
    return spoiler;
  }

  // параметры строки пулл-реквеста на странице настроек
  function prOptions() {
    var spoiler = el('details', 'jt-options');
    spoiler.id = 'jt-pr-spoiler';
    spoiler.appendChild(el('summary', '', 'Настройки'));
    var box = el('div');
    box.id = 'jt-pr-options';
    PR_OPTIONS.forEach(function (o) {
      var row = el('label', 'jt-check');
      var input = el('input');
      input.type = 'checkbox';
      input.id = 'jt-pr-' + o.id;
      input.checked = !!settings.pr[o.id];
      input.addEventListener('change', function () {
        settings.pr[o.id] = input.checked;
        saveSettings();
        // перерисовываем уже показанные пулл-реквесты; данные берутся из памяти
        if (settings.prInline) { removePrInline(); scan(); }
      });
      row.appendChild(input);
      var text = el('span');
      text.appendChild(el('span', 'jt-check-title', o.title));
      text.appendChild(el('span', 'jt-check-hint', o.hint));
      row.appendChild(text);
      box.appendChild(row);
    });
    spoiler.appendChild(box);
    return spoiler;
  }

  // параметры кнопки «+ чеклист» на странице настроек
  function checkOptions() {
    var box = el('div');
    box.id = 'jt-check-options';
    var saved = el('span', 'jt-saved');

    var input = function (value, placeholder, cls) {
      var i = el('input', cls || '');
      i.type = 'text';
      i.value = value || '';
      i.placeholder = placeholder;
      i.setAttribute('aria-label', placeholder);
      return i;
    };

    // список строк «проект -> значения»; cols: [{ key, title, short }]
    var table = function (id, cols, rows, addLabel) {
      var wrap = el('div');
      wrap.id = id;
      var head = el('div', 'jt-row jt-row-head');
      cols.forEach(function (c) { head.appendChild(el('span', c.short ? 'jt-short' : '', c.title)); });
      head.appendChild(el('span', 'jt-del'));
      wrap.appendChild(head);
      var list = el('div');
      wrap.appendChild(list);
      var addRow = function (r) {
        var row = el('div', 'jt-row jt-data-row');
        cols.forEach(function (c) {
          var i = input(r[c.key], c.title, c.short ? 'jt-short' : '');
          i.setAttribute('data-key', c.key);
          row.appendChild(i);
        });
        var del = el('button', 'jt-del', '×');
        del.type = 'button';
        del.title = 'Удалить строку';
        del.addEventListener('click', function () { row.remove(); store(); });
        row.appendChild(del);
        list.appendChild(row);
        return row;
      };
      rows.forEach(addRow);
      var add = el('button', 'aui-button', addLabel);
      add.type = 'button';
      add.addEventListener('click', function () { addRow({}).querySelector('input').focus(); });
      wrap.appendChild(add);
      return wrap;
    };

    var field = function (id, title, value, multiline) {
      var row = el('label', 'jt-field');
      row.appendChild(el('span', '', title));
      var i = multiline ? el('textarea') : input(value, title);
      if (multiline) i.value = value;
      i.id = id;
      row.appendChild(i);
      return row;
    };

    var readRows = function (id) {
      return Array.prototype.map.call(box.querySelectorAll('#' + id + ' .jt-data-row'), function (row) {
        var r = {};
        Array.prototype.forEach.call(row.querySelectorAll('input'), function (i) { r[i.getAttribute('data-key')] = i.value; });
        return r;
      });
    };

    // сохраняем при каждом изменении; незаполненные строки в настройки не попадают
    function store() {
      var val = function (id) { return box.querySelector('#' + id).value; };
      settings.check = cleanCheck({
        confluence: readRows('jt-check-confluence'),
        skipTypes: val('jt-skip-types'),
        mcProject: val('jt-mc-project'),
        mcType: val('jt-mc-type'),
        mcLink: val('jt-mc-link'),
        mcDescription: val('jt-mc-description'),
        mobile: readRows('jt-check-mobile')
      });
      saveSettings();
      saved.textContent = 'Сохранено';
      var old = document.getElementById('jt-check-container');
      if (old) old.remove(); // у кнопки могли поменяться проект и подсказка
      addCheckButton();
    }

    function build() {
      var c = settings.check;
      while (box.firstChild) box.removeChild(box.firstChild);

      box.appendChild(el('h3', '', 'Где кнопки нет'));
      box.appendChild(el('p', '', 'Типы задач (Type), в которых кнопка не показывается. Несколько — через запятую.'));
      box.appendChild(field('jt-skip-types', 'Типы задач', c.skipTypes));

      box.appendChild(el('h3', '', 'Страница в Confluence'));
      box.appendChild(el('p', '', 'В задачах этих проектов кнопка создаёт страницу под указанной страницей-родителем.\n' +
        'В поле «Страница-родитель» — её номер (pageId) или адрес целиком.'));
      box.appendChild(table('jt-check-confluence', [
        { key: 'project', title: 'Проект Jira', short: true },
        { key: 'parent', title: 'Страница-родитель' },
        { key: 'template', title: 'Название шаблона' }
      ], c.confluence, '+ проект'));

      box.appendChild(el('h3', '', 'Чеклист в Jira'));
      box.appendChild(el('p', '', 'В задачах этих проектов кнопка создаёт тикет с указанным компонентом.'));
      box.appendChild(table('jt-check-mobile', [
        { key: 'project', title: 'Проект Jira', short: true },
        { key: 'component', title: 'Component' }
      ], c.mobile, '+ проект'));
      box.appendChild(el('p', '', ''));
      box.appendChild(field('jt-mc-project', 'Ключ проекта', c.mcProject));
      box.appendChild(field('jt-mc-type', 'Issue Type', c.mcType));
      box.appendChild(field('jt-mc-link', 'Связь с задачей', c.mcLink));
      box.appendChild(field('jt-mc-description', 'Description', c.mcDescription, true));

      var foot = el('div', 'jt-options-foot');
      var reset = el('button', 'aui-button', 'Вернуть исходные');
      reset.type = 'button';
      reset.addEventListener('click', function () {
        settings.check = cleanCheck(null);
        saveSettings();
        build();
        saved.textContent = 'Возвращены исходные значения';
        var old = document.getElementById('jt-check-container');
        if (old) old.remove();
        addCheckButton();
      });
      foot.appendChild(reset);
      saved.textContent = '';
      foot.appendChild(saved);
      box.appendChild(foot);
    }

    box.addEventListener('input', store);
    build();
    // параметры спрятаны под спойлер, чтобы не занимать страницу
    var spoiler = el('details', 'jt-options');
    spoiler.id = 'jt-check-spoiler';
    spoiler.appendChild(el('summary', '', 'Настройки'));
    spoiler.appendChild(box);
    return spoiler;
  }

  function openPage() {
    closePage();
    var page = el('div');
    page.id = 'jt-page';
    // под шапкой Jira, чтобы навигация оставалась доступной
    var header = document.getElementById('header');
    document.documentElement.classList.add('jt-page-open');
    if (header) page.style.top = Math.max(0, Math.round(header.getBoundingClientRect().bottom)) + 'px';

    var inner = el('div', 'jt-page-inner');
    var head = el('div', 'jt-page-head');
    var h1 = el('h1', '', 'Useful Tweaks');
    h1.appendChild(el('span', 'jt-page-version', 'версия ' + SCRIPT_VERSION));
    head.appendChild(h1);
    var tools = el('div', 'jt-page-tools');
    var status = el('span', 'jt-update-status');
    status.setAttribute('role', 'status');
    tools.appendChild(status);
    var checkBtn = el('button', 'aui-button jt-check-update', 'Проверить обновления');
    checkBtn.type = 'button';
    tools.appendChild(checkBtn);
    var close = el('button', 'aui-button', 'Закрыть');
    close.type = 'button';
    close.addEventListener('click', closePage);
    tools.appendChild(close);
    head.appendChild(tools);
    var top = el('div', 'jt-page-top');
    top.appendChild(head);
    top.appendChild(el('p', 'jt-page-lead', 'Доработки Jira, Confluence и A/B-платформы. Изменения применяются сразу и сохраняются в этом браузере.'));
    var upd = updateBanner(true);
    if (upd) top.appendChild(upd);
    inner.appendChild(top);
    // показывает плашку «Доступна версия …», если её ещё нет
    var showFresh = function () {
      if (!top.isConnected || top.querySelector('.jt-update')) return !!top.querySelector('.jt-update');
      var fresh = updateBanner(true);
      if (fresh) top.appendChild(fresh);
      return !!fresh;
    };
    checkBtn.addEventListener('click', function () {
      checkBtn.disabled = true;
      status.textContent = 'Проверяю…';
      updateCheck(true).then(function (latest) {
        checkBtn.disabled = false;
        if (showFresh()) status.textContent = 'Есть новая версия ' + latest;
        else if (latest) status.textContent = 'Установлена последняя версия';
        else status.textContent = 'Не удалось проверить — подробности в журнале';
      });
    });
    // в настройках проверяем свежее — вдруг версия вышла после утренней проверки
    updateCheck(true).then(showFresh);

    var section = null;
    var ordered = FEATURES.slice().sort(function (a, b) {
      var ia = SECTIONS.findIndex(function (x) { return x.id === a.section; });
      var ib = SECTIONS.findIndex(function (x) { return x.id === b.section; });
      return ia - ib;
    });
    ordered.forEach(function (f) {
      if (f.section !== section) {
        section = f.section;
        var meta = SECTIONS.find(function (x) { return x.id === section; });
        inner.appendChild(el('h2', 'jt-section', meta ? meta.title : section));
      }
      var row = el('label', 'jt-feature');
      var box = el('input');
      box.type = 'checkbox';
      box.id = 'jt-feature-' + f.id;
      box.checked = !!settings[f.id];
      var text = el('span');
      text.appendChild(el('span', 'jt-feature-title', f.title));
      text.appendChild(descNode(f.description));
      var state = el('span', 'jt-feature-state aui-lozenge');
      var showState = function () {
        state.textContent = settings[f.id] ? 'Включено' : 'Выключено';
        state.className = 'jt-feature-state aui-lozenge ' + (settings[f.id] ? 'aui-lozenge-success' : 'aui-lozenge-subtle');
      };
      showState();
      box.addEventListener('change', function () {
        settings[f.id] = box.checked;
        saveSettings();
        showState();
        applyFeature(f.id);
        if (f.id === 'abKeyColumn') syncAbModer();
        if (f.id === 'fbCrashTicket' || f.id === 'fbAskAi') syncFirebase();
      });
      row.appendChild(box);
      row.appendChild(text);
      row.appendChild(state);
      inner.appendChild(row);
      if (f.id === 'checkTicket') inner.appendChild(checkOptions());
      if (f.id === 'prInline') inner.appendChild(prOptions());
      if (f.id === 'abKeyColumn') inner.appendChild(abOptions());
      if (f.id === 'fbCrashTicket') inner.appendChild(crashOptions());
      if (f.id === 'fbAskAi') inner.appendChild(aiOptions());
    });

    inner.appendChild(el('h2', 'jt-section', SECTIONS.find(function (x) { return x.id === 'common'; }).title));
    inner.appendChild(logCard());

    inner.appendChild(el('p', 'jt-page-foot', 'Открыть эту страницу: шестерёнка (Administration) в шапке Jira → Useful Tweaks. Закрыть — кнопка «Закрыть» или Esc.'));
    page.appendChild(inner);
    document.body.appendChild(page);
    document.addEventListener('keydown', onPageKey, true);
  }

  var scanTimer = null;
  function scheduleScan() {
    if (scanTimer) return;
    scanTimer = setTimeout(function () {
      scanTimer = null;
      guard('Jira', scan);
    }, 200);
  }

  if (takeNotice(localStorage, function (id) { return location.pathname.replace(/\/+$/, '').slice(-('/browse/' + id).length) === '/browse/' + id; })) {
    jiraNote('чеклист для этой задачи уже есть — открыт существующий, новый не создавался.', null, true);
  }

  // ---------- Firebase Crashlytics: кнопка «Создать тикет» ----------

  // что дописываем в шаблон Description, который подставляет Jira: заголовок раздела -> текст под ним
  function crashParts(exception, crashUrl) {
    return [
      // text — для режима «Text» (вики-разметка), остальные поля — чтобы собрать то же самое в визуальном редакторе
      { heading: 'ФАКТИЧЕСКИЙ РЕЗУЛЬТАТ', text: 'Приложение падает' + (exception ? ':\n{noformat}\n' + exception + '\n{noformat}' : ''),
        line: 'Приложение падает' + (exception ? ':' : ''), pre: exception || '' },
      { heading: 'ОЖИДАЕМЫЙ РЕЗУЛЬТАТ', text: 'Приложение не падает', line: 'Приложение не падает' },
      { heading: 'ДОПОЛНИТЕЛЬНАЯ ИНФОРМАЦИЯ', text: crashUrl ? '[Падение в Crashlytics|' + crashUrl + ']' : '',
        link: crashUrl || '', linkText: 'Падение в Crashlytics' }
    ].filter(function (part) { return part.text; });
  }

  // запасной шаблон — если Jira свой не подставила
  var CRASH_TEMPLATE = 'h2. ВХОДНЫЕ ДАННЫЕ ИЛИ УСЛОВИЯ (если требуются):\n\n\n' +
    'h2. ШАГИ ДЛЯ ВОСПРОИЗВЕДЕНИЯ:\n # Открыть\n#\n\n' +
    'h2. ФАКТИЧЕСКИЙ РЕЗУЛЬТАТ\n' +
    'h2. ОЖИДАЕМЫЙ РЕЗУЛЬТАТ\n' +
    'h2. ДОПОЛНИТЕЛЬНАЯ ИНФОРМАЦИЯ (если требуется):\n\n' +
    'h2. РЕКОМЕНДАЦИИ К ТЕСТИРОВАНИЮ:\n';

  // дописывает части под нужные заголовки шаблона; уже дописанное повторно не добавляет
  function crashMerge(template, parts) {
    var text = template && template.trim() && template.trim() !== '-' ? template : CRASH_TEMPLATE;
    parts.forEach(function (part) {
      if (text.indexOf(part.text) !== -1) return;
      var re = new RegExp('^h\\d\\.\\s*' + part.heading + '[^\\n]*$', 'mi');
      var m = re.exec(text);
      if (m) {
        var at = m.index + m[0].length;
        text = text.slice(0, at) + '\n' + part.text + text.slice(at);
      } else {
        text = text.replace(/\s*$/, '') + '\n\nh2. ' + part.heading + '\n' + part.text + '\n';
      }
    });
    return text;
  }

  // приложение и номер падения из адреса .../crashlytics/app/<приложение>/issues/<номер>
  function crashPage() {
    var m = location.pathname.match(/\/crashlytics\/app\/([^/]+)\/issues\/([^/?#]+)/);
    if (!m) return null;
    var app = decodeURIComponent(m[1]);
    return CRASH_APPS[app] ? { app: app, project: CRASH_APPS[app], issueId: m[2] } : null;
  }

  // настройки Firebase: c — «Создать тикет», a — «Спросить ИИ», d — что открывать по умолчанию
  function fbConf() {
    var conf = { c: true, a: true, d: '', p: AI_DEFAULTS.p, uc: AI_DEFAULTS.uc, ux: AI_DEFAULTS.ux };
    try {
      var saved = JSON.parse(localStorage.getItem(FB_CONF_KEY) || 'null');
      if (saved && typeof saved === 'object') {
        conf.c = saved.c !== false;
        conf.a = saved.a !== false;
        if (saved.d === 'claude' || saved.d === 'codex') conf.d = saved.d;
        ['p', 'uc', 'ux'].forEach(function (k) { if (typeof saved[k] === 'string' && saved[k].trim()) conf[k] = saved[k]; });
      } else if (localStorage.getItem(FB_LOCAL_KEY) === '0') {
        conf.c = false; // настройка из прошлых версий
      }
    } catch (e) { /* по умолчанию */ }
    return conf;
  }

  function firebaseMain() {
    // настройка приходит из Jira в маленьком окне
    if (location.hash.indexOf(FB_SYNC_HASH) === 0) {
      var raw = location.hash.slice(FB_SYNC_HASH.length);
      var got = null;
      if (raw === '0' || raw === '1') got = { c: raw === '1' ? 1 : 0 }; // старый формат — только «Создать тикет»
      else { try { got = JSON.parse(decodeURIComponent(raw)); } catch (e) { got = null; } }
      if (got && typeof got === 'object') {
        var next = fbConf();
        if ('c' in got) next.c = !!got.c;
        if ('a' in got) next.a = !!got.a;
        if (got.d === 'claude' || got.d === 'codex' || got.d === '') next.d = got.d;
        // не передано — значит исходное значение
        ['p', 'uc', 'ux'].forEach(function (k) {
          next[k] = typeof got[k] === 'string' && got[k].trim() ? got[k].trim().slice(0, 500) : AI_DEFAULTS[k];
        });
        try { localStorage.setItem(FB_CONF_KEY, JSON.stringify(next)); } catch (e) { log('error', 'Firebase', 'не удалось сохранить настройку', e); }
        log('info', 'Firebase', 'получены настройки из Jira: ' + JSON.stringify(next));
      }
      logSendToOpener();
      try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* ignore */ }
      window.close();
    }
    var fb = fbConf();
    if (!fb.c && !fb.a) return;

    var jobs = {}; // id -> Promise(job), пока Jira не забрала данные

    window.addEventListener('message', function (e) {
      if (e.origin !== CRASH_JIRA || !e.data || typeof e.data.id !== 'string' || !jobs[e.data.id]) return;
      var source = e.source;
      if (e.data.type === 'ut-crash-ready') {
        jobs[e.data.id].then(function (job) {
          source.postMessage({ type: 'ut-crash-job', id: e.data.id, job: job }, CRASH_JIRA);
        });
      } else if (e.data.type === 'ut-crash-created' && /^[A-Z][A-Z0-9]*-\d+$/.test(e.data.key)) {
        delete jobs[e.data.id];
        addCrashNote(CRASH_JIRA + '/browse/' + e.data.key);
      }
    });

    var addButton = function () {
      var page = crashPage();
      var actions = document.querySelector('fire-feature-bar-actions'); // там «Close» и «N notes»
      var oldAi = document.getElementById('ut-ai-wrap');
      if (!page || !actions || !fb.a) { if (oldAi) oldAi.remove(); }
      ensureCrashButton(page, actions);
      if (page && actions && fb.a) addAiButton(actions);
    };

    var ensureCrashButton = function (page, actions) {
      var old = document.getElementById('ut-crash-btn');
      if (!page || !actions || !fb.c) { if (old) old.remove(); return; }
      if (old && old.parentNode === actions && actions.firstElementChild === old) return;
      if (old) old.remove();
      // те же классы, что у «Close» и «notes», — чтобы выглядела так же; цвет свой
      var btn = el('button', 'mdc-button mat-mdc-button-base mdc-button--raised mat-mdc-raised-button mat-primary');
      btn.id = 'ut-crash-btn';
      btn.type = 'button';
      btn.setAttribute('mat-raised-button', '');
      btn.appendChild(el('span', 'mat-mdc-button-persistent-ripple mdc-button__ripple'));
      btn.appendChild(el('span', 'mdc-button__label', 'Создать тикет'));
      btn.appendChild(el('span', 'mat-focus-indicator'));
      btn.title = 'Создать Bug в ' + page.project + ' (' + CRASH_JIRA.replace('https://', '') + ')';
      if (!document.getElementById('ut-crash-style')) {
        var st = document.createElement('style');
        st.id = 'ut-crash-style';
        st.textContent =
          '#ut-crash-btn { --mdc-protected-button-container-color: #0747a6; --mdc-protected-button-label-text-color: #fff; ' +
          'background-color: #0747a6 !important; color: #fff !important; margin-right: 8px; }' +
          '#ut-crash-btn:hover { background-color: #1a5fc2 !important; }' +
          '#ut-crash-btn[aria-busy="true"] { background-color: #1a5fc2 !important; cursor: progress; }' +
          '#ut-crash-btn .ut-spin { display: inline-block; width: 14px; height: 14px; margin-right: 8px; vertical-align: -2px; ' +
          'border: 2px solid rgba(255,255,255,.4); border-top-color: #fff; border-radius: 50%; animation: ut-spin .8s linear infinite; }' +
          '@keyframes ut-spin { to { transform: rotate(360deg); } }';
        document.head.appendChild(st);
      }
      var label = btn.querySelector('.mdc-button__label');
      btn.addEventListener('click', async function () {
        var current = crashPage();
        if (!current || btn.getAttribute('aria-busy') === 'true') return;
        // сначала собираем данные (с лоадером), и только потом открываем Jira
        btn.setAttribute('aria-busy', 'true');
        label.textContent = '';
        label.appendChild(el('span', 'ut-spin'));
        label.appendChild(document.createTextNode('Создать тикет'));
        showNote('получаю данные падения из Crashlytics…', null, false, 'info');
        var job = null;
        try {
          var exTitle = txt(document.querySelector('.stack-trace-title'));
          var exText = [exTitle, txt(document.querySelector('.stack-trace-subtitle'))].filter(Boolean).join('\n');
          var summary = ('Падение ' + txt(document.querySelector('h2.fire-feature-bar-title'))).trim();
          var crashUrl = location.origin + location.pathname;
          log('info', 'Firebase', current.project + ': создаю тикет «' + summary + '»');
          job = {
            project: current.project,
            summary: summary.slice(0, 250),
            parts: crashParts(exText, crashUrl),
            logs: logUnsent(function (r) { return r.l !== 'info'; }).slice(-20)
          };
        } catch (e) {
          log('error', 'Firebase', 'не удалось собрать данные падения', e);
        }
        btn.removeAttribute('aria-busy');
        label.textContent = 'Создать тикет';
        var note = document.getElementById('jt-note');
        if (note) note.remove();
        if (!job) {
          showNote('не получилось собрать данные падения — подробности в журнале Useful Tweaks.');
          return;
        }
        var id = Math.random().toString(36).slice(2) + Date.now().toString(36);
        jobs[id] = Promise.resolve(job);
        var win = window.open(CRASH_JIRA + '/secure/CreateIssue.jspa' + CRASH_HASH + id, '_blank');
        if (!win) {
          delete jobs[id];
          showNote('браузер не дал открыть Jira — разрешите всплывающие окна для console.firebase.google.com и нажмите «Создать тикет» ещё раз.');
        }
      });
      actions.insertBefore(btn, actions.firstChild);
    };

    // «Спросить ИИ»: Claude или Codex с запросом «Разбери падение» и ссылкой на это падение
    var AI = {
      claude: { name: 'Claude', bg: '#D97757', hover: '#C15F3C', fg: '#fff' },
      codex: { name: 'Codex', bg: '#0D0D0D', hover: '#333333', fg: '#fff' }
    };
    var aiUrl = function (kind) {
      var prompt = encodeURIComponent(fb.p + '\n' + location.origin + location.pathname + location.search);
      return (kind === 'claude' ? fb.uc : fb.ux) + prompt;
    };
    // значки в духе логотипов: «искра» Claude и терминал Codex
    var aiIcon = function (kind) {
      var NS = 'http://www.w3.org/2000/svg';
      var svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('width', '18');
      svg.setAttribute('height', '18');
      svg.setAttribute('aria-hidden', 'true');
      svg.style.cssText = 'flex:none;margin-right:8px;';
      var add = function (tag, attrs) {
        var n = document.createElementNS(NS, tag);
        Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
        svg.appendChild(n);
      };
      if (kind === 'claude') {
        for (var k = 0; k < 12; k++) {
          var a = k * Math.PI / 6 + 0.13;
          var len = k % 2 ? 7 : 9.5;
          add('line', { x1: (12 + Math.cos(a) * 1.6).toFixed(2), y1: (12 + Math.sin(a) * 1.6).toFixed(2),
            x2: (12 + Math.cos(a) * len).toFixed(2), y2: (12 + Math.sin(a) * len).toFixed(2),
            stroke: 'currentColor', 'stroke-width': '2.3', 'stroke-linecap': 'round' });
        }
      } else {
        add('rect', { x: '2.5', y: '3.5', width: '19', height: '17', rx: '5', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8' });
        add('path', { d: 'M7.5 9.5l3 2.5-3 2.5', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
        add('path', { d: 'M12.5 15h4', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round' });
      }
      return svg;
    };

    var addAiButton = function (actions) {
      var mode = fb.d || 'menu';
      var crash = document.getElementById('ut-crash-btn');
      var wrap = document.getElementById('ut-ai-wrap');
      var placed = wrap && wrap.parentNode === actions &&
        (crash ? wrap.previousElementSibling === crash : actions.firstElementChild === wrap);
      if (placed && wrap.getAttribute('data-mode') === mode) return;
      if (wrap) wrap.remove();
      if (!document.getElementById('ut-ai-style')) {
        var st = document.createElement('style');
        st.id = 'ut-ai-style';
        st.textContent =
          '#ut-ai-wrap { position: relative; display: inline-flex; margin-right: 8px; }' +
          '#ut-ai-wrap .ut-ai-btn { display: inline-flex; align-items: center; text-decoration: none !important; }' +
          '#ut-ai-wrap[data-mode="menu"] .ut-ai-btn { --mdc-protected-button-container-color: #0747a6; background-color: #0747a6 !important; color: #fff !important; }' +
          '#ut-ai-wrap[data-mode="menu"]:hover .ut-ai-btn, #ut-ai-wrap.open .ut-ai-btn { background-color: #1a5fc2 !important; }' +
          '#ut-ai-wrap[data-mode="claude"] .ut-ai-btn { background-color: #D97757 !important; color: #fff !important; }' +
          '#ut-ai-wrap[data-mode="claude"] .ut-ai-btn:hover { background-color: #C15F3C !important; }' +
          // чёрный Codex на тёмной теме Firebase сливается с фоном — тонкая светлая рамка
          '#ut-ai-wrap[data-mode="codex"] .ut-ai-btn { background-color: #0D0D0D !important; color: #fff !important; box-shadow: inset 0 0 0 1px rgba(255,255,255,.28) !important; }' +
          '#ut-ai-wrap[data-mode="codex"] .ut-ai-btn:hover { background-color: #333 !important; }' +
          // без подложки: пункты — такие же «таблетки», как кнопки, под кнопкой «Спросить ИИ» (подходит и для тёмной, и для светлой темы)
          '#ut-ai-menu { display: none; position: absolute; top: 100%; left: 0; z-index: 1000; min-width: 100%; padding-top: 6px; ' +
          'flex-direction: column; gap: 6px; }' +
          '#ut-ai-wrap:hover #ut-ai-menu, #ut-ai-wrap.open #ut-ai-menu { display: flex; }' +
          '.ut-ai-item { box-sizing: border-box; display: flex; align-items: center; justify-content: center; height: 36px; padding: 0 20px; ' +
          'border-radius: 18px; font: 500 14px/36px "Google Sans", Roboto, Arial, sans-serif; letter-spacing: .1px; ' +
          'text-decoration: none !important; cursor: pointer; white-space: nowrap; box-shadow: 0 1px 3px rgba(0,0,0,.35); }' +
          '.ut-ai-item.claude { background: #D97757; color: #fff !important; } .ut-ai-item.claude:hover { background: #C15F3C; }' +
          '.ut-ai-item.codex { background: #0D0D0D; color: #fff !important; border: 1px solid rgba(255,255,255,.28); } .ut-ai-item.codex:hover { background: #333; }';
        document.head.appendChild(st);
      }
      wrap = el('span');
      wrap.id = 'ut-ai-wrap';
      wrap.setAttribute('data-mode', mode);
      var classes = 'ut-ai-btn mdc-button mat-mdc-button-base mdc-button--raised mat-mdc-raised-button mat-primary';
      var label = function (node, text, kind) {
        node.appendChild(el('span', 'mat-mdc-button-persistent-ripple mdc-button__ripple'));
        var l = el('span', 'mdc-button__label');
        l.style.cssText = 'display:inline-flex;align-items:center;';
        if (kind) l.appendChild(aiIcon(kind));
        l.appendChild(document.createTextNode(text));
        node.appendChild(l);
        node.appendChild(el('span', 'mat-focus-indicator'));
      };
      var go = function (a, kind) {
        // адрес страницы меняется без перезагрузки — ссылку собираем в последний момент
        a.addEventListener('mouseenter', function () { a.href = aiUrl(kind); });
        a.addEventListener('focus', function () { a.href = aiUrl(kind); });
        a.addEventListener('click', function () {
          a.href = aiUrl(kind);
          log('info', 'Firebase', 'спросить ИИ: ' + AI[kind].name);
          wrap.classList.remove('open');
        });
        a.href = aiUrl(kind);
      };

      if (mode !== 'menu') {
        // выбран вариант по умолчанию — кнопка сразу открывает его
        var direct = el('a', classes);
        direct.id = 'ut-ai-btn';
        label(direct, 'Спросить ' + AI[mode].name, mode);
        direct.title = 'Открыть ' + AI[mode].name + ' с запросом «' + fb.p + '»';
        go(direct, mode);
        wrap.appendChild(direct);
      } else {
        var btn = el('button', classes);
        btn.id = 'ut-ai-btn';
        btn.type = 'button';
        btn.setAttribute('aria-haspopup', 'menu');
        label(btn, 'Спросить ИИ');
        var menu = el('div');
        menu.id = 'ut-ai-menu';
        menu.setAttribute('role', 'menu');
        ['claude', 'codex'].forEach(function (kind) {
          var item = el('a', 'ut-ai-item ' + kind);
          item.setAttribute('role', 'menuitem');
          item.appendChild(aiIcon(kind));
          item.appendChild(document.createTextNode(AI[kind].name));
          go(item, kind);
          menu.appendChild(item);
        });
        btn.addEventListener('click', function () { wrap.classList.toggle('open'); });
        document.addEventListener('click', function (e) { if (!wrap.contains(e.target)) wrap.classList.remove('open'); }, true);
        wrap.appendChild(btn);
        wrap.appendChild(menu);
      }
      if (crash && crash.parentNode === actions) crash.insertAdjacentElement('afterend', wrap);
      else actions.insertBefore(wrap, actions.firstChild);
    };

    var timer = null;
    new MutationObserver(function () {
      if (timer) return;
      timer = setTimeout(function () { timer = null; guard('Firebase', addButton); }, 300);
    }).observe(document.documentElement, { childList: true, subtree: true });
    addButton();
  }

  // добавляет ссылку на тикет в заметки падения
  async function addCrashNote(url) {
    var area = document.querySelector('textarea.c9s-notes-textarea');
    if (!area) {
      // заметки — во всплывающей панели у кнопки «N notes»
      var notesBtn = document.querySelector('button.c9s-extension-notes-button');
      if (notesBtn) notesBtn.click();
    }
    for (var i = 0; i < 40 && !area; i++) {
      area = document.querySelector('textarea.c9s-notes-textarea');
      if (!area) await sleep(250);
    }
    if (!area) {
      log('error', 'Firebase', 'не нашёл поле заметок — ссылка на тикет не добавлена: ' + url);
      showNote('тикет создан, но поле заметок не найдено — добавьте ссылку вручную: ' + url);
      return;
    }
    var setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    area.focus();
    setter.call(area, url);
    area.dispatchEvent(new Event('input', { bubbles: true }));
    area.dispatchEvent(new Event('change', { bubbles: true }));
    await sleep(300);
    var add = area.closest('c9s-notes, mat-card, form, div') && document.querySelector('button.create-note-btn');
    if (add && !add.disabled) {
      add.click();
      log('info', 'Firebase', 'в заметки добавлена ссылка ' + url);
      showNote('ссылка на тикет добавлена в заметки: ' + url, null, true);
    } else {
      log('warn', 'Firebase', 'кнопка «Add note» недоступна — ссылка оставлена в поле заметки');
      showNote('ссылка на тикет вписана в поле заметки — нажмите «Add note».');
    }
  }

  // ---- сторона Jira ----

  function crashJobRead() {
    try {
      var job = JSON.parse(sessionStorage.getItem(CRASH_KEY) || 'null');
      if (job && Date.now() - job.time < CRASH_TTL) return job;
    } catch (e) { /* ignore */ }
    crashJobSave(null);
    return null;
  }

  function crashJobSave(job) {
    try {
      if (job) sessionStorage.setItem(CRASH_KEY, JSON.stringify(job));
      else sessionStorage.removeItem(CRASH_KEY);
    } catch (e) { log('error', 'Crashlytics', 'не удалось сохранить данные падения', e); }
  }

  // ждёт данные от вкладки Crashlytics, которая открыла эту
  function crashReceive(id) {
    return new Promise(function (resolve) {
      var done = false;
      var onMsg = function (e) {
        if (e.origin !== FB_ORIGIN || !e.data || e.data.type !== 'ut-crash-job' || e.data.id !== id) return;
        finish(e.data.job);
      };
      var finish = function (v) {
        if (done) return;
        done = true;
        window.removeEventListener('message', onMsg);
        clearInterval(ping);
        resolve(v);
      };
      window.addEventListener('message', onMsg);
      var send = function () {
        try { window.opener.postMessage({ type: 'ut-crash-ready', id: id }, FB_ORIGIN); } catch (e) { /* ignore */ }
      };
      send();
      var ping = setInterval(send, 1000); // вдруг Crashlytics ещё не готова
      setTimeout(function () { finish(null); }, 30000);
    });
  }

  // id проекта, типа Bug и значений полей по названиям — через createmeta
  async function crashMeta(project) {
    var data = await jiraApi('GET', 'issue/createmeta?projectKeys=' + encodeURIComponent(project) +
      '&issuetypeNames=Bug&expand=projects.issuetypes.fields');
    var proj = data && data.projects && data.projects[0];
    var type = proj && (proj.issuetypes || []).filter(function (t) { return t.name === 'Bug'; })[0];
    if (!proj || !type) throw new Error('в проекте ' + project + ' нет типа Bug или нет прав на создание');
    var params = {};
    CRASH_FIELDS.forEach(function (f) {
      var id = f.id, option = f.option;
      Object.keys(type.fields || {}).forEach(function (key) {
        var field = type.fields[key];
        if (field.name !== f.name) return;
        id = key;
        (field.allowedValues || []).forEach(function (v) { if (v.value === f.value || v.name === f.value) option = v.id; });
      });
      params[id] = option;
    });
    return { pid: proj.id, issuetype: type.id, fields: params, all: type.fields || {} };
  }

  // настройки Product / согласующих, которые основная Jira оставила в cookie
  // строки настроек для приложения этого проекта: [{ product, manager, teamlead }]
  function crashRows(project) {
    var g = crashGroup(project);
    var m = document.cookie.match(/(?:^|;\s*)usefulTweaks_crash=([^;]*)/);
    if (!g || !m) return [];
    var all = {};
    try { all = cleanCrash(JSON.parse(decodeURIComponent(m[1])) || {}); } catch (e) { all = {}; }
    return (all[g.id] || []).map(function (r) { return { product: r[0], manager: r[1], teamlead: r[2], def: r[3] === 1 ? true : r[3] === 0 ? false : null }; });
  }

  // несколько подходящих Product — спрашиваем, какой нужен; null — заполнить форму вручную
  function crashChoose(rows, job) {
    return new Promise(function (resolve) {
      var wrap = el('div');
      wrap.id = 'ut-crash-choose';
      var note = document.getElementById('jt-note');
      if (note) note.remove(); // «открываю форму…» здесь не к месту
      wrap.style.cssText = 'position:fixed;inset:0;z-index:3000;background:rgba(9,30,66,.54);display:flex;align-items:flex-start;justify-content:center;padding:80px 16px;box-sizing:border-box;';
      var card = el('div');
      card.style.cssText = 'box-sizing:border-box;width:520px;max-width:100%;padding:20px 24px;background:#fff;border-radius:4px;box-shadow:0 8px 24px rgba(9,30,66,.3);color:#172b4d;';
      card.appendChild(el('h2', '', 'Какой Product у тикета?'));
      card.firstChild.style.cssText = 'margin:0 0 6px;font-size:20px;font-weight:500;';
      var sub = el('p', '', job.project + ': ' + job.summary);
      sub.style.cssText = 'margin:0 0 16px;color:#6b778c;word-break:break-word;';
      card.appendChild(sub);
      var done = function (v) { wrap.remove(); resolve(v); };
      rows.forEach(function (r) {
        var b = el('button', 'aui-button');
        b.type = 'button';
        b.style.cssText = 'display:block;width:100%;margin:0 0 8px;text-align:left;height:auto;padding:8px 12px;line-height:1.4;';
        var t = el('strong', '', r.product);
        b.appendChild(t);
        b.appendChild(el('span', '', r.manager && r.teamlead ? ' — ' + r.manager + ' / ' + r.teamlead : ' — согласующих заполню в форме'));
        b.addEventListener('click', function () { done(r); });
        card.appendChild(b);
      });
      var manual = el('button', 'aui-button aui-button-link', 'Заполнить форму вручную');
      manual.type = 'button';
      manual.style.marginTop = '4px';
      manual.addEventListener('click', function () { done(null); });
      card.appendChild(manual);
      wrap.appendChild(card);
      document.body.appendChild(wrap);
    });
  }

  // Product и согласующие из настроек -> значения для адреса формы и для создания через API
  function crashExtraFields(meta2, conf) {
    var res = { params: {}, rest: {}, problems: [], complete: !!(conf.product && conf.manager && conf.teamlead) };
    var byName = function (name) {
      var key = null;
      Object.keys(meta2.all).forEach(function (k) { if (!key && meta2.all[k].name === name) key = k; });
      return key;
    };
    if (conf.product) {
      var pk = byName('Product');
      var opt = pk && (meta2.all[pk].allowedValues || []).filter(function (v) {
        return String(v.value || v.name || '').trim().toLowerCase() === conf.product.toLowerCase();
      })[0];
      if (pk && opt) { res.params[pk] = opt.id; res.rest[pk] = { id: opt.id }; }
      else res.problems.push(pk ? 'Product «' + conf.product + '» нет в этом проекте' : 'в проекте нет поля Product');
    }
    [['manager', 'Approval manager'], ['teamlead', 'Approval teamlead']].forEach(function (c) {
      if (!conf[c[0]]) return;
      var k = byName(c[1]);
      if (k) { res.params[k] = conf[c[0]]; res.rest[k] = { name: conf[c[0]] }; }
      else res.problems.push('в проекте нет поля ' + c[1]);
    });
    return res;
  }

  // шаблон Description, который Jira подставляет в форму этого проекта
  async function crashTemplate(meta2) {
    try {
      var res = await fetch('/secure/CreateIssueDetails!init.jspa?pid=' + meta2.pid + '&issuetype=' + meta2.issuetype, { credentials: 'same-origin' });
      var doc = new DOMParser().parseFromString(await res.text(), 'text/html');
      var area = doc.querySelector('textarea#description');
      if (area && area.value.trim()) return area.value;
    } catch (e) { log('warn', 'Crashlytics', 'не удалось получить шаблон Description', e); }
    return CRASH_TEMPLATE;
  }

  // все поля заданы — создаём тикет сразу через API, без формы
  async function crashCreateDirect(job, meta2, extra) {
    var user = meta('ajs-remote-user');
    var fields = {
      project: { id: meta2.pid },
      issuetype: { id: meta2.issuetype },
      summary: job.summary,
      description: crashMerge(await crashTemplate(meta2), job.parts || [])
    };
    if (user) { fields.assignee = { name: user }; fields.reporter = { name: user }; }
    Object.keys(meta2.fields).forEach(function (k) { if (meta2.fields[k]) fields[k] = { id: meta2.fields[k] }; });
    Object.keys(extra.rest).forEach(function (k) { fields[k] = extra.rest[k]; });
    return (await jiraApi('POST', 'issue', { fields: fields })).key;
  }

  async function crashOpenForm(id) {
    if (!window.opener) {
      showNote('открыто не из Crashlytics — данных о падении нет. Нажмите «Создать тикет» на странице падения ещё раз.');
      return;
    }
    showNote('открываю форму создания тикета…', null, true);
    var job = await crashReceive(id);
    if (!job || !/^[A-Z][A-Z0-9]*$/.test(job.project)) {
      showNote('Crashlytics не передала данные падения — нажмите «Создать тикет» ещё раз.');
      log('error', 'Crashlytics', 'данные падения не получены');
      return;
    }
    if (Array.isArray(job.logs) && job.logs.length) {
      if (IS_JIRA) logMerge(job.logs);
      else job.logs.forEach(function (r) { logBoxPush(r); }); // ошибки Firebase — в общий журнал
    }
    var meta2 = await crashMeta(job.project);
    job.id = id;
    job.time = Date.now();
    job.stage = 'form';
    delete job.logs;
    crashJobSave(job);
    var q = {
      pid: meta2.pid,
      issuetype: meta2.issuetype,
      summary: job.summary,
      assignee: meta('ajs-remote-user'),
      reporter: meta('ajs-remote-user'),
      // Description обязательное: без него Jira сразу показывает «Description is required». Настоящее описание вписывается в форму
      description: '-'
    };
    Object.keys(meta2.fields).forEach(function (k) { q[k] = meta2.fields[k]; });

    // какой Product: единственный — сразу; несколько — тот, что «по умолчанию», иначе спрашиваем
    var rows = crashRows(job.project).filter(function (r) { return r.product; });
    var row = null;
    if (rows.length === 1) row = rows[0].def === false ? null : rows[0]; // единственный — по умолчанию, если отметку не сняли
    else if (rows.length > 1) row = rows.filter(function (r) { return r.def; })[0] || await crashChoose(rows, job);
    var extra = row ? crashExtraFields(meta2, row) : { params: {}, rest: {}, problems: [] };
    if (extra.problems.length) log('warn', 'Crashlytics', job.project + ': ' + extra.problems.join('; '));
    // Product и оба согласующих есть — создаём сразу, иначе подставляем, что есть, в форму
    var pick = row && extra.complete && !extra.problems.length ? { row: row, extra: extra } : null;
    if (pick) {
      showNote('создаю тикет…', null, false, 'info');
      try {
        var key = await crashCreateDirect(job, meta2, extra);
        log('info', 'Crashlytics', job.project + ': тикет ' + key + ' создан сразу (Product «' + pick.row.product + '» и согласующие из настроек)');
        crashJobSave(null);
        try { window.opener.postMessage({ type: 'ut-crash-created', id: id, key: key }, FB_ORIGIN); } catch (e) { /* ignore */ }
        try { sessionStorage.setItem(CRASH_AUTO_KEY, key); } catch (e) { /* ignore */ }
        location.replace('/browse/' + key);
        return;
      } catch (e) {
        log('error', 'Crashlytics', job.project + ': не удалось создать тикет сразу — открываю форму', e);
        job.autoError = e.message;
        crashJobSave(job);
      }
    }
    Object.keys(extra.params).forEach(function (k) { q[k] = extra.params[k]; });
    var query = Object.keys(q).filter(function (k) { return q[k]; }).map(function (k) {
      return encodeURIComponent(k) + '=' + encodeURIComponent(q[k]);
    }).join('&');
    log('info', 'Crashlytics', job.project + ': открыта форма создания «' + job.summary + '»');
    location.replace('/secure/CreateIssueDetails!init.jspa?' + query);
  }

  // тикет создан — сообщаем Crashlytics ссылку для заметки
  async function crashFinish(job, key) {
    job.stage = 'done';
    crashJobSave(null);
    log('info', 'Crashlytics', 'создан ' + key + ' из Crashlytics');
    var told = false;
    try {
      if (window.opener) { window.opener.postMessage({ type: 'ut-crash-created', id: job.id, key: key }, FB_ORIGIN); told = true; }
    } catch (e) { told = false; }
    if (told) {
      showNote('ссылка на тикет добавлена в заметки Crashlytics.', null, true);
    } else {
      log('warn', 'Crashlytics', key + ': вкладки Crashlytics нет, заметка не добавлена');
      showNote('тикет создан, но вкладка Crashlytics закрыта — добавьте ссылку в заметки вручную.');
    }
  }

  // Jira подставляет в Description свой шаблон и не берёт его из адреса — вписываем сами
  // тело визуального редактора Description (TinyMCE во фрейме)
  function crashEditorBody(group) {
    var frame = group.querySelector('.rte-container iframe, iframe[id^="mce_"]');
    try {
      var body = frame && frame.contentDocument && frame.contentDocument.body;
      if (body && body.isContentEditable) return body;
    } catch (e) { /* чужой фрейм */ }
    return null;
  }

  // дописывает части под заголовки прямо в визуальном редакторе; уже дописанное повторно не добавляет
  function crashMergeVisual(body, parts) {
    var doc = body.ownerDocument;
    var changed = false;
    var headings = function () { return Array.prototype.slice.call(body.querySelectorAll('h1, h2, h3, h4, h5, h6')); };
    parts.forEach(function (part) {
      var present = part.link
        ? !!body.querySelector('a[href="' + part.link.replace(/"/g, '\\"') + '"]')
        : body.textContent.indexOf(part.pre || part.line) !== -1;
      if (present) return;
      var nodes = [];
      if (part.link) {
        var p = doc.createElement('p');
        var a = doc.createElement('a');
        a.href = part.link;
        a.textContent = part.linkText;
        p.appendChild(a);
        nodes.push(p);
      } else {
        var line = doc.createElement('p');
        line.textContent = part.line;
        nodes.push(line);
        if (part.pre) {
          // так Jira показывает {noformat} в визуальном редакторе — при сохранении он снова станет {noformat}
          var panel = doc.createElement('div');
          panel.className = 'preformatted panel';
          panel.style.borderWidth = '1px';
          var inner = doc.createElement('div');
          inner.className = 'preformattedContent panelContent';
          var pre = doc.createElement('pre');
          pre.textContent = part.pre;
          inner.appendChild(pre);
          panel.appendChild(inner);
          nodes.push(panel);
        }
      }
      var h = headings().filter(function (x) { return txt(x).toUpperCase().indexOf(part.heading) === 0; })[0];
      if (h) {
        var after = h;
        nodes.forEach(function (n) { after.parentNode.insertBefore(n, after.nextSibling); after = n; });
      } else {
        var nh = doc.createElement('h2');
        nh.textContent = part.heading;
        body.appendChild(nh);
        nodes.forEach(function (n) { body.appendChild(n); });
      }
      changed = true;
    });
    if (changed) {
      // сообщаем редактору об изменении, если он доступен из скрипта
      try {
        var ed = window.tinymce && (window.tinymce.activeEditor || (window.tinymce.editors || [])[0]);
        if (ed) { ed.undoManager.add(); ed.setDirty(true); ed.fire('change'); }
      } catch (e) { /* ignore */ }
      body.dispatchEvent(new Event('input', { bubbles: true }));
    }
    return changed;
  }

  async function crashFillDescription(job) {
    var area = null;
    for (var i = 0; i < 150 && !area; i++) {
      area = document.querySelector('#issue-create textarea#description, textarea#description');
      if (!area) await sleep(100);
    }
    if (!area) {
      log('error', 'Crashlytics', 'на форме нет поля Description');
      showNote('не нашёл поле Description — вставьте описание вручную.');
      return;
    }
    var touched = false;
    area.addEventListener('input', function (e) { if (e.isTrusted) touched = true; });
    var group = area.closest('.field-group') || document;
    var tab = function (mode) { return group.querySelector('.editor-toggle-tabs li[data-mode="' + mode + '"]'); };
    var isMode = function (mode) { var t = tab(mode); return !!(t && t.classList.contains('aui-nav-selected')); };
    var press = function (mode) {
      var b = tab(mode) && tab(mode).querySelector('button');
      if (!b) return false;
      b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      b.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      b.click();
      return true;
    };
    // если открыт визуальный редактор — дописываем прямо в него, без переключений
    var fillVisual = function () {
      if (!isMode('wysiwyg')) return false;
      var body = crashEditorBody(group);
      if (!body || !body.querySelector('h1, h2, h3, h4, h5, h6, p')) return false;
      crashMergeVisual(body, job.parts || []);
      return true;
    };
    var setText = async function () {
      if (fillVisual()) return;
      // в визуальном режиме отправляется содержимое редактора, поэтому дописываем в режиме «Text»;
      // переключение не мгновенное — ждём, пока в поле окажется текст шаблона
      if (tab('source') && !isMode('source')) {
        press('source');
        for (var w = 0; w < 30 && !isMode('source'); w++) await sleep(100);
        await sleep(150);
      }
      area.value = crashMerge(area.value, job.parts || []);
      area.dispatchEvent(new Event('input', { bubbles: true }));
      area.dispatchEvent(new Event('change', { bubbles: true }));
    };
    // Jira сама подставляет шаблон Description, когда дорисует форму (и показывает плашку «These fields have default values»).
    // Ждём, пока редактор инициализируется и значение перестанет меняться, и только потом вписываем своё
    var waitStart = Date.now(), lastValue = area.value, stableSince = Date.now();
    while (Date.now() - waitStart < 8000) {
      await sleep(100);
      if (area.value !== lastValue) { lastValue = area.value; stableSince = Date.now(); }
      var ready = area.classList.contains('wiki-editor-initialised') || group.querySelector('rich-editor, .rte-container');
      if (ready && Date.now() - stableSince > 600) break;
    }
    if (touched) return;
    await setText();
    var closeDefaultsFlag = function () {
      var found = false;
      Array.prototype.forEach.call(document.querySelectorAll('.aui-flag, [role="alert"]'), function (f) {
        if (!/These fields have default values|значения по умолчанию/i.test(f.textContent)) return;
        found = true;
        var x = f.querySelector('.aui-close-button, .icon-close, [aria-label="Close"], button');
        if (x) x.click(); else f.remove();
      });
      return found;
    };
    for (var k = 0; k < 10 && !touched; k++) {
      await sleep(150);
      var flagged = closeDefaultsFlag();
      var body = isMode('wysiwyg') ? crashEditorBody(group) : null;
      var missing = body ? crashMergeVisual(body, job.parts || []) : area.value !== crashMerge(area.value, job.parts || []);
      if (flagged || (!body && missing)) await setText();
    }
    // плашку «Description is required» больше не показываем — описание уже есть
    Array.prototype.forEach.call(document.querySelectorAll('.aui-message-error, .aui-message.error'), function (m) {
      if (/^\s*(description:\s*)?Description is required\.?\s*$/i.test(m.textContent)) m.remove();
    });
    // показать описание в визуальном виде; Jira переключает не сразу — проверяем и при необходимости жмём ещё раз
    if (!touched && tab('wysiwyg') && !isMode('wysiwyg')) {
      var start = Date.now(), lastPress = 0;
      while (!isMode('wysiwyg') && Date.now() - start < 4000) {
        if (Date.now() - lastPress > 800) { press('wysiwyg'); lastPress = Date.now(); }
        await sleep(100);
      }
      if (isMode('wysiwyg')) log('info', 'Crashlytics', 'описание переключено в Visual за ' + (Date.now() - start) + ' мс');
      else log('warn', 'Crashlytics', 'не удалось переключить описание в Visual');
    }
    // если Jira всё же вернёт шаблон позже — вписываем снова (пока вы сами не начали печатать)
    var watchEnd = Date.now() + 8000;
    (async function () {
      while (Date.now() < watchEnd && !touched) {
        await sleep(300);
        if (closeDefaultsFlag()) {
          log('info', 'Crashlytics', 'Jira вернула шаблон Description — вписываю описание снова');
          await setText();
          await sleep(300);
          if (tab('wysiwyg') && !isMode('wysiwyg')) press('wysiwyg');
        }
      }
    })();
    job.descFilled = true;
    crashJobSave(job);
    log('info', 'Crashlytics', job.project + ': описание вписано в форму');
  }

  // после Create Jira открывает созданную задачу: узнаём её по проекту, времени создания и автору
  async function crashDetectCreated(job) {
    var keyEl = null;
    for (var i = 0; i < 20 && !keyEl; i++) {
      keyEl = document.getElementById('key-val');
      if (!keyEl) await sleep(500);
    }
    if (!keyEl) return;
    var key = keyEl.getAttribute('data-issue-key') || txt(keyEl);
    if (key.split('-')[0] !== job.project) return;
    try {
      var issue = await jiraApi('GET', 'issue/' + encodeURIComponent(key) + '?fields=created,reporter,summary');
      var created = Date.parse(issue.fields.created);
      var reporter = issue.fields.reporter && issue.fields.reporter.name;
      if (created < job.time - 60000 || (reporter && reporter !== meta('ajs-remote-user'))) {
        log('info', 'Crashlytics', key + ' — не тот тикет (создан раньше формы или другим автором), жду созданный из Crashlytics');
        return;
      }
    } catch (e) {
      // проверить не получилось — сверяем хотя бы название
      if (txt(document.getElementById('summary-val')) !== job.summary) {
        log('warn', 'Crashlytics', key + ': не удалось проверить, что тикет создан из Crashlytics', e);
        return;
      }
    }
    return crashFinish(job, key);
  }

  function crashJiraMain() {
    var auto = null;
    try { auto = sessionStorage.getItem(CRASH_AUTO_KEY); } catch (e) { /* ignore */ }
    if (auto) {
      try { sessionStorage.removeItem(CRASH_AUTO_KEY); } catch (e) { /* ignore */ }
      showNote('тикет создан сразу по настройкам, ссылка добавлена в заметки Crashlytics.', null, true);
      return;
    }
    if (location.hash.indexOf(CRASH_HASH) === 0) {
      var id = location.hash.slice(CRASH_HASH.length);
      try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* ignore */ }
      if (/^[a-z0-9]{6,40}$/.test(id)) return crashOpenForm(id);
    }
    var job = crashJobRead();
    if (!job || job.stage !== 'form') return;
    // форма создания: описание вписываем один раз — при повторном показе (ошибка в полях) там уже ваш текст
    if (/CreateIssueDetails/.test(location.pathname)) {
      if (job.autoError) {
        showNote('не получилось создать тикет сразу (' + job.autoError + ') — проверьте поля и нажмите Create.');
        delete job.autoError;
        crashJobSave(job);
      }
      if (!job.descFilled) return crashFillDescription(job);
      return;
    }
    return crashDetectCreated(job);
  }

  // ---------- A/B-платформа: столбец «Ключ» в списке экспериментов ----------

  // Добавляет в таблицу экспериментов столбец «Ключ» (<dt aria-label="Ключ ремоут конфига"> → <dd>).
  // Ключ есть только на странице эксперимента, поэтому она открывается в скрытом iframe (SPA, fetch HTML не поможет).
  function abKeyColumnMain() {
    if (window.__keyColumnInstalled) return; // вдруг ещё установлен отдельный скрипт
    window.__keyColumnInstalled = true;

    const COLUMN_TITLE = 'Ключ';
    const DT_LABEL = 'Ключ ремоут конфига';
    const EXTRA_COL = 'minmax(170px, 1.5fr)';
    const SKIP_LAYERS = new Set(['монетизация', 'монетизационный']); // слои без ключа (в нижнем регистре)
    const INSERT_AFTER = 3; // после 3-й колонки («Название», «Статус», «Слой»)
    const PAGE_SIDE_PADDING_PX = 16; // боковые отступы страницы после расширения таблицы
    const CONCURRENCY = 4;
    const TIMEOUT_MS = 15000;

    const cache = new Map(); // href -> ключ (чтобы не грузить повторно при перерисовке списка)
    const pending = new Set(); // href, которые уже в очереди
    const queue = [];
    let active = 0;

    const isListPage = () => /\/experiments\/?$/.test(location.pathname);
    const EXP_LINK = /\/experiments\/[^/?#]+/;
    const rowHref = (row) => {
      if (row.tagName === 'A' && EXP_LINK.test(row.href)) return row.href;
      const a = row.querySelector('a[href*="/experiments/"]');
      return a && EXP_LINK.test(a.href) ? a.href : '';
    };
    // поле «Ключ ремоут конфига»: по aria-label, а если его нет — по тексту <dt>
    const findKeyDd = (doc) => {
      let dt = doc.querySelector(`dt[aria-label="${DT_LABEL}"]`);
      if (!dt) dt = [...doc.querySelectorAll('dt')].find((d) => d.textContent.trim() === DT_LABEL);
      if (!dt) return null;
      return dt.parentElement.querySelector('dd') || (dt.nextElementSibling && dt.nextElementSibling.tagName === 'DD' ? dt.nextElementSibling : null);
    };

    const getKey = (url) => new Promise((resolve) => {
      const iframe = document.createElement('iframe');
      iframe.style.cssText = 'position:fixed;left:-99999px;width:1200px;height:800px;visibility:hidden';
      iframe.src = url;
      let done = false;
      const finish = (val) => {
        if (done) return;
        done = true;
        clearInterval(timer);
        iframe.remove();
        resolve(val);
      };
      const started = Date.now();
      const timer = setInterval(() => {
        try {
          const doc = iframe.contentDocument;
          const dd = doc && findKeyDd(doc);
          if (dd && dd.textContent.trim()) return finish(dd.textContent.trim());
        } catch (e) {
          log('error', 'A/B', url + ': нет доступа к странице эксперимента', e);
          return finish('(ошибка доступа)');
        }
        if (Date.now() - started > TIMEOUT_MS) {
          log('warn', 'A/B', url + ': ключ не найден за ' + TIMEOUT_MS / 1000 + ' с');
          finish('—');
        }
      }, 200);
      document.body.appendChild(iframe);
    });

    const pump = () => {
      while (active < CONCURRENCY && queue.length) {
        const href = queue.shift();
        active++;
        getKey(href).then((key) => {
          cache.set(href, key);
          pending.delete(href);
          active--;
          render();
          pump();
        });
      }
    };

    // Расширяет таблицу: снимает ограничения max-width у всех контейнеров-предков и
    // уменьшает боковые отступы страницы. Шапку сайта не трогаем.
    function widenTable(table) {
      for (let node = table.parentElement; node && node !== document.body; node = node.parentElement) {
        if (node.tagName === 'HEADER') continue;
        const cs = getComputedStyle(node);
        if (cs.maxWidth !== 'none') node.style.maxWidth = 'none';
        // блочные контейнеры тянем на всю ширину окна
        if (cs.display === 'block' || cs.display === 'flex' || cs.display === 'grid') {
          node.style.width = '100%';
          node.style.boxSizing = 'border-box';
        }
      }
      // боковые отступы оставляем только у самого внешнего контейнера страницы
      const page = table.closest('[class*="container"]');
      if (page) page.style.paddingLeft = page.style.paddingRight = PAGE_SIDE_PADDING_PX + 'px';
    }

    // Приводит таблицу в нужное состояние; безопасно вызывать сколько угодно раз
    function render() {
      try { renderUnsafe(); } catch (e) { log('error', 'A/B', 'ошибка при отрисовке столбца', e); }
    }

    function renderUnsafe() {
      if (!isListPage()) return;
      const table = document.querySelector('[role="table"]');
      const headCell = table && table.querySelector('[role="columnheader"]');
      if (!headCell) return;
      const headerRow = headCell.parentElement;
      // строка — либо сама ссылка <a role="row">, либо <div role="row"> со ссылкой на эксперимент внутри
      const rows = [...table.querySelectorAll('[role="row"]')].filter((r) => rowHref(r));
      if (!rows.length) return;

      widenTable(table);

      // Колонки: берём оригинальный шаблон из CSS-переменной таблицы (fr-единицы → ширина остаётся
      // в пределах контейнера), раскрываем repeat() и вставляем новую колонку после «Слой».
      let cols = table.dataset.keyCols;
      if (!cols) {
        const tpl = table.style.getPropertyValue('--template-columns').trim();
        let tracks;
        if (tpl) {
          const expanded = tpl.replace(/repeat\((\d+),\s*((?:[^()]|\([^()]*\))*)\)/g, (_, n, x) => Array(+n).fill(x).join(' '));
          tracks = []; let depth = 0, cur = '';
          for (const ch of expanded) {
            if (ch === '(') depth++;
            if (ch === ')') depth--;
            if (ch === ' ' && depth === 0) { if (cur) tracks.push(cur); cur = ''; } else cur += ch;
          }
          if (cur) tracks.push(cur);
        } else {
          tracks = getComputedStyle(headerRow).gridTemplateColumns.split(' ');
        }
        tracks.splice(INSERT_AFTER, 0, EXTRA_COL);
        cols = tracks.join(' ');
        table.dataset.keyCols = cols;
      }

      if (!headerRow.querySelector('[data-key-col]')) {
        const h = headCell.cloneNode(false);
        h.dataset.keyCol = '1';
        h.textContent = COLUMN_TITLE;
        const after = headerRow.querySelectorAll('[role="columnheader"]')[INSERT_AFTER - 1];
        headerRow.insertBefore(h, after.nextSibling);
      }
      if (headerRow.style.gridTemplateColumns !== cols) headerRow.style.gridTemplateColumns = cols;

      const proto = rows[0].querySelector('[role="cell"]:not([data-key-col])');
      for (const row of rows) {
        let c = row.querySelector('[data-key-col]');
        if (!c) {
          c = proto.cloneNode(false);
          c.dataset.keyCol = '1';
          // длинный ключ переносится на следующую строку, а не обрезается многоточием
          c.style.cssText = 'white-space:normal;overflow:visible;text-overflow:clip;overflow-wrap:anywhere;word-break:break-all;';
          const after = row.querySelectorAll('[role="cell"]')[INSERT_AFTER - 1];
          row.insertBefore(c, after.nextSibling);
        }
        if (row.style.gridTemplateColumns !== cols) row.style.gridTemplateColumns = cols;
        const href = rowHref(row);
        // у экспериментов из этих слоёв ключа нет — сразу прочерк, страницу не открываем
        const layer = row.querySelectorAll('[role="cell"]')[INSERT_AFTER - 1].textContent.trim().toLowerCase();
        if (SKIP_LAYERS.has(layer)) cache.set(href, '—');
        const val = cache.get(href) ?? '…';
        if (c.textContent !== val) c.textContent = val;
        if (!cache.has(href) && !pending.has(href)) {
          pending.add(href);
          queue.push(href);
        }
      }
      pump();
    }

    // Таблица рисуется позже и перерисовывается при фильтрах/навигации → следим за DOM
    let t;
    new MutationObserver(() => { clearTimeout(t); t = setTimeout(render, 150); })
      .observe(document.documentElement, { childList: true, subtree: true });
    render();
  }

  // Jira подгружает и перерисовывает панель без перезагрузки страницы
  new MutationObserver(scheduleScan).observe(document.body, { childList: true, subtree: true });
  // общий журнал: забираем ошибки других сайтов и принимаем журнал ПРОД A/B-платформы (только основная Jira)
  logBoxDrain();
  window.addEventListener('message', function (e) {
    if ((e.origin !== MODER_ORIGIN && e.origin !== FB_ORIGIN) || !e.data || e.data.type !== 'useful-tweaks-log') return;
    var added = logMerge(e.data.entries);
    document.dispatchEvent(new CustomEvent('useful-tweaks-log-moder', { detail: added }));
  });

  // ---------- уведомление о новой версии ----------
  // раз в сутки смотрим версию на GitHub Pages (там же, откуда Tampermonkey берёт обновления)

  var UPDATE_META_URL = 'https://mymoneybird.github.io/useful-tweaks/useful-tweaks.meta.js';
  var UPDATE_INSTALL_URL = 'https://mymoneybird.github.io/useful-tweaks/useful-tweaks.user.js';
  var UPDATE_KEY = 'usefulTweaks.update'; // { checked, latest, dismissed }
  var UPDATE_EVERY = 24 * 3600 * 1000;

  function versionNewer(a, b) { // a > b ?
    var pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
    for (var i = 0; i < Math.max(pa.length, pb.length); i++) {
      var x = pa[i] || 0, y = pb[i] || 0;
      if (x !== y) return x > y;
    }
    return false;
  }

  function updateState() {
    try { return JSON.parse(localStorage.getItem(UPDATE_KEY) || '{}') || {}; } catch (e) { return {}; }
  }

  function updateSave(st) {
    try { localStorage.setItem(UPDATE_KEY, JSON.stringify(st)); } catch (e) { /* ignore */ }
  }

  // новая версия, если она есть; null — актуальная
  function updateAvailable() {
    var latest = updateState().latest;
    return latest && versionNewer(latest, SCRIPT_VERSION) ? latest : null;
  }

  async function updateCheck(force) {
    var st = updateState();
    if (!force && st.checked && Date.now() - st.checked < UPDATE_EVERY) return st.latest || null;
    try {
      var res = await fetch(UPDATE_META_URL + '?t=' + Date.now(), { cache: 'no-store', credentials: 'omit' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      var m = /@version\s+([0-9][0-9.]*)/.exec(await res.text());
      if (!m) throw new Error('в файле нет @version');
      st.latest = m[1];
      st.checked = Date.now();
      updateSave(st);
      if (versionNewer(st.latest, SCRIPT_VERSION)) log('info', 'обновление', 'доступна версия ' + st.latest + ' (сейчас ' + SCRIPT_VERSION + ')');
    } catch (e) {
      st.checked = Date.now(); // не долбим сайт при ошибке — попробуем завтра
      updateSave(st);
      log('warn', 'обновление', 'не удалось проверить новую версию', e);
    }
    return st.latest || null;
  }

  // плашка «Доступна версия …»: в шапке страницы настроек — всегда, на страницах Jira — один раз на версию
  function updateBanner(inSettings) {
    var latest = updateAvailable();
    if (!latest) return null;
    var bar = el('div', 'jt-update');
    bar.appendChild(el('span', 'jt-update-text', 'Доступна новая версия Useful Tweaks ' + latest + ' (у вас ' + SCRIPT_VERSION + ').'));
    var a = el('a', 'aui-button aui-button-primary jt-update-btn', 'Обновить');
    a.href = UPDATE_INSTALL_URL;
    a.target = '_blank';
    a.rel = 'noopener';
    a.title = 'Откроется установка в менеджере скриптов';
    a.addEventListener('click', function () { log('info', 'обновление', 'открыта установка версии ' + latest); });
    bar.appendChild(a);
    if (!inSettings) {
      var later = el('button', 'aui-button aui-button-link jt-update-later', 'Позже');
      later.type = 'button';
      later.addEventListener('click', function () {
        var st = updateState();
        st.dismissed = latest; // до следующей версии не показываем
        updateSave(st);
        bar.remove();
      });
      bar.appendChild(later);
    }
    return bar;
  }

  function updateNotify() {
    var latest = updateAvailable();
    if (!latest || updateState().dismissed === latest || document.getElementById('jt-update-note')) return;
    var bar = updateBanner(false);
    bar.id = 'jt-update-note';
    // под заголовком страницы, как остальные сообщения; если заголовка нет — сверху по центру
    var title = document.getElementById('summary-val');
    var anchor = title && (title.closest('.aui-page-header') || title);
    if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(bar, anchor.nextSibling);
    else { bar.classList.add('jt-update-float'); document.body.appendChild(bar); }
  }

  updateCheck(false).then(updateNotify, function () { /* ignore */ });

  guard('Crashlytics', crashJiraMain); // если тикеты из Crashlytics когда-нибудь пойдут в основную Jira
  guard('Jira', scan);
})();
