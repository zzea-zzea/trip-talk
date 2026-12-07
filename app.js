/* 오사카 회화 — 화면 로직
   데이터는 data.js (PHRASE_CATS · PHRASES), 스타일은 style.css, 음성은 audio/{id}.mp3 를 쓴다. */
(function () {
  'use strict';

  var LS = window.localStorage;
  var FAV_KEY = 'phrase_favs';
  var SPD_KEY = 'phrase_speed';
  /* 내 문장 — 문장마다 'phrase_mine:{id}' 키 하나에 JSON({jp,ko,rom,note,t})으로 저장한다.
     목록 전체를 한 키에 담지 않아서 기기끼리 겹쳐도 서로 덮어쓰지 않는다. */
  var MINE_PREFIX = 'phrase_mine:';

  var CATS = window.PHRASE_CATS || [];
  var LIST = window.PHRASES || [];
  var mine = [];
  var BY_ID = {};
  var ITEMS = [];

  function rebuildData() {
    BY_ID = {};
    ITEMS = LIST.slice();
    LIST.forEach(function (p) { BY_ID[p.id] = p; });
    mine.forEach(function (p) { BY_ID[p.id] = p; ITEMS.push(p); });
  }

  /* ---------- state ---------- */
  var state = { cat: 'all', q: '', favOnly: false, speed: 1 };
  var favs = loadFavs();

  function $(id) { return document.getElementById(id); }

  function loadFavs() {
    try {
      var raw = LS.getItem(FAV_KEY);
      var a = raw ? JSON.parse(raw) : [];
      return Array.isArray(a) ? a.filter(function (x) { return typeof x === 'string'; }) : [];
    } catch (e) { return []; }
  }
  function saveFavs() {
    try { LS.setItem(FAV_KEY, JSON.stringify(favs)); } catch (e) {}
  }
  function isFav(id) { return favs.indexOf(id) !== -1; }

  /* ---------- 테마 (라이트 · 다크) ----------
     head 인라인 스크립트가 첫 페인트 전에 data-theme을 정해 둔다(저장값 우선, 없으면 기기 설정).
     여기서는 버튼 표시를 맞추고, 누를 때마다 뒤집어 phrase_theme에 저장한다. */
  var THEME_KEY = 'phrase_theme';
  var THEME_COLOR = { light: '#F5F7FC', dark: '#0E131C' };

  function storedTheme() {
    try {
      var t = LS.getItem(THEME_KEY);
      return (t === 'dark' || t === 'light') ? t : null;
    } catch (e) { return null; }
  }
  function currentTheme() {
    return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  }
  function applyTheme(t, persist) {
    var dark = t === 'dark';
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    var b = $('thmT');
    if (b) {
      var label = dark ? '라이트 모드로 전환' : '다크 모드로 전환';
      b.setAttribute('aria-pressed', dark ? 'true' : 'false');
      b.setAttribute('aria-label', label);
      b.setAttribute('title', label);
    }
    var m = $('tc');
    if (m) m.setAttribute('content', dark ? THEME_COLOR.dark : THEME_COLOR.light);
    if (persist) { try { LS.setItem(THEME_KEY, dark ? 'dark' : 'light'); } catch (e) {} }
  }
  function toggleTheme() {
    /* 화면이 통째로 바뀌고 아이콘도 뒤집히니 따로 토스트는 띄우지 않는다. */
    applyTheme(currentTheme() === 'dark' ? 'light' : 'dark', true);
  }
  /* 아직 직접 고르지 않았으면 기기 설정이 바뀔 때 같이 따라간다. */
  function watchSystemTheme() {
    try {
      if (!window.matchMedia) return;
      var mq = window.matchMedia('(prefers-color-scheme: dark)');
      var on = function (e) { if (!storedTheme()) applyTheme(e.matches ? 'dark' : 'light', false); };
      if (mq.addEventListener) mq.addEventListener('change', on);
      else if (mq.addListener) mq.addListener(on);
    } catch (e) {}
  }

  /* ---------- 자동 번역 (한국어 → 일본어 + 한글 발음) ----------
     미니앱에서는 app.py 의 api/translate 를 쓰고, GitHub Pages 처럼 백엔드가 없는 곳에서는
     백엔드가 404라 구글 번역 엔드포인트를 직접 부른다(client=at, CORS 허용 확인됨). */
  var TR_MS = 9000;

  function fetchJSON(url, opts, ms) {
    var ctl = (typeof AbortController === 'function') ? new AbortController() : null;
    var o = { cache: 'no-store' }, k;
    if (opts) for (k in opts) o[k] = opts[k];
    if (ctl) o.signal = ctl.signal;
    var timer = setTimeout(function () { if (ctl) { try { ctl.abort(); } catch (e) {} } }, ms || TR_MS);
    return fetch(url, o).then(function (r) {
      clearTimeout(timer);
      if (!r.ok) throw new Error('http ' + r.status);
      return r.json();
    }, function (e) { clearTimeout(timer); throw e; });
  }

  function apiTranslate(ko) {
    return fetchJSON('api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ko: ko })
    }).then(function (d) {
      if (!d || !d.ok || !d.ja) throw new Error('api');
      return { ja: d.ja, rom: d.rom || romajiToHangul(d.romaji || '') };
    });
  }

  /* 구글 엔드포인트 두 곳 — 한쪽이 429로 막히면(cache=no-store라 금방 드러난다) 다음 것으로. */
  var GOOGLE = [
    'https://clients5.google.com/translate_a/single?client=dict-chrome-ex',
    'https://translate.googleapis.com/translate_a/single?client=at'
  ];

  function googleOnce(base, text, sl, tl, withRom) {
    var url = base + '&sl=' + sl + '&tl=' + tl + '&dt=t' +
              (withRom ? '&dt=rm' : '') + '&q=' + encodeURIComponent(text);
    return fetchJSON(url, null, 5000).then(function (d) {
      var chunks = (d && d[0]) || [], t = '', rm = '';
      for (var i = 0; i < chunks.length; i++) {
        var c = chunks[i];
        if (!c) continue;
        if (typeof c[0] === 'string') t += c[0];
        if (withRom && typeof c[3] === 'string' && c[3]) rm = c[3];
      }
      if (!t.trim()) throw new Error('empty');
      return { t: t.trim(), rom: rm.trim() };
    });
  }

  function googleTranslate(text, sl, tl, withRom) {
    var i = 0;
    function attempt() {
      if (i >= GOOGLE.length) return Promise.reject(new Error('google'));
      var base = GOOGLE[i++];
      return googleOnce(base, text, sl, tl, withRom).catch(attempt);
    }
    return attempt();
  }

  function mymemoryTranslate(text, sl, tl) {
    var url = 'https://api.mymemory.translated.net/get?q=' + encodeURIComponent(text) +
              '&langpair=' + sl + '%7C' + tl;
    return fetchJSON(url, null, 6000).then(function (d) {
      var t = (d && d.responseData && d.responseData.translatedText) || '';
      if (!t) throw new Error('empty');
      return t.trim();
    });
  }

  function webTranslate(ko) {
    return googleTranslate(ko, 'ko', 'ja', false).then(function (a) {
      return a.t;
    }, function () {
      return mymemoryTranslate(ko, 'ko', 'ja');
    }).then(function (ja) {
      /* 발음은 구글의 로마자 표기를 한글로 옮긴다. 그것까지 막히면 발음 없이 문장만 담는다. */
      return googleTranslate(ja, 'ja', 'en', true).then(function (b) {
        return { ja: ja, rom: romajiToHangul(b.rom) };
      }, function () { return { ja: ja, rom: '' }; });
    });
  }

  /* 미니앱 런타임은 첫 스크립트 전에 GET api/load 의 답을 window.initialData 로 넣어 준다.
     그것이 있으면 백엔드가 있는 미니앱이므로 api/translate 를 먼저 쓰고(정적 웹에서는 404 콘솔 소음이 남지 않는다),
     없으면 정적 웹이므로 브라우저에서 바로 번역한다. 그쪽이 막혔을 때만 백엔드를 마지막으로 한 번 더 시도한다. */
  function translateKo(ko) {
    if (typeof window.initialData === 'undefined') {
      return webTranslate(ko).catch(function () { return apiTranslate(ko); });
    }
    return apiTranslate(ko).catch(function () { return webTranslate(ko); });
  }

  /* ---------- 로마자 → 한글 음차 (app.py 의 romaji_to_hangul 과 같은 표·규칙) ---------- */
  var RV_CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
  var RV_JUNG = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ';
  var RV_JONG = ' ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ';
  var RV_MORA = {
    a: ['ㅇ', 'ㅏ'], i: ['ㅇ', 'ㅣ'], u: ['ㅇ', 'ㅜ'], e: ['ㅇ', 'ㅔ'], o: ['ㅇ', 'ㅗ'],
    ka: ['ㅋ', 'ㅏ'], ki: ['ㅋ', 'ㅣ'], ku: ['ㅋ', 'ㅜ'], ke: ['ㅋ', 'ㅔ'], ko: ['ㅋ', 'ㅗ'],
    kya: ['ㅋ', 'ㅑ'], kyu: ['ㅋ', 'ㅠ'], kyo: ['ㅋ', 'ㅛ'], kye: ['ㅋ', 'ㅖ'],
    ga: ['ㄱ', 'ㅏ'], gi: ['ㄱ', 'ㅣ'], gu: ['ㄱ', 'ㅜ'], ge: ['ㄱ', 'ㅔ'], go: ['ㄱ', 'ㅗ'],
    gya: ['ㄱ', 'ㅑ'], gyu: ['ㄱ', 'ㅠ'], gyo: ['ㄱ', 'ㅛ'],
    sa: ['ㅅ', 'ㅏ'], shi: ['ㅅ', 'ㅣ'], si: ['ㅅ', 'ㅣ'], su: ['ㅅ', 'ㅡ'],
    se: ['ㅅ', 'ㅔ'], so: ['ㅅ', 'ㅗ'],
    sha: ['ㅅ', 'ㅑ'], shu: ['ㅅ', 'ㅠ'], she: ['ㅅ', 'ㅖ'], sho: ['ㅅ', 'ㅛ'],
    sya: ['ㅅ', 'ㅑ'], syu: ['ㅅ', 'ㅠ'], syo: ['ㅅ', 'ㅛ'],
    za: ['ㅈ', 'ㅏ'], ji: ['ㅈ', 'ㅣ'], zi: ['ㅈ', 'ㅣ'], zu: ['ㅈ', 'ㅡ'],
    ze: ['ㅈ', 'ㅔ'], zo: ['ㅈ', 'ㅗ'],
    ja: ['ㅈ', 'ㅏ'], ju: ['ㅈ', 'ㅜ'], je: ['ㅈ', 'ㅔ'], jo: ['ㅈ', 'ㅗ'],
    jya: ['ㅈ', 'ㅑ'], jyu: ['ㅈ', 'ㅠ'], jyo: ['ㅈ', 'ㅛ'],
    ta: ['ㅌ', 'ㅏ'], chi: ['ㅊ', 'ㅣ'], ti: ['ㅊ', 'ㅣ'], tsu: ['ㅊ', 'ㅡ'],
    tu: ['ㅊ', 'ㅡ'], te: ['ㅌ', 'ㅔ'], to: ['ㅌ', 'ㅗ'],
    cha: ['ㅊ', 'ㅏ'], chu: ['ㅊ', 'ㅜ'], che: ['ㅊ', 'ㅔ'], cho: ['ㅊ', 'ㅗ'],
    tya: ['ㅊ', 'ㅑ'], tyu: ['ㅊ', 'ㅠ'], tyo: ['ㅊ', 'ㅛ'],
    da: ['ㄷ', 'ㅏ'], di: ['ㅈ', 'ㅣ'], du: ['ㅈ', 'ㅡ'], de: ['ㄷ', 'ㅔ'], do: ['ㄷ', 'ㅗ'],
    na: ['ㄴ', 'ㅏ'], ni: ['ㄴ', 'ㅣ'], nu: ['ㄴ', 'ㅜ'], ne: ['ㄴ', 'ㅔ'], no: ['ㄴ', 'ㅗ'],
    nya: ['ㄴ', 'ㅑ'], nyu: ['ㄴ', 'ㅠ'], nyo: ['ㄴ', 'ㅛ'],
    ha: ['ㅎ', 'ㅏ'], hi: ['ㅎ', 'ㅣ'], fu: ['ㅎ', 'ㅜ'], hu: ['ㅎ', 'ㅜ'],
    he: ['ㅎ', 'ㅔ'], ho: ['ㅎ', 'ㅗ'],
    hya: ['ㅎ', 'ㅑ'], hyu: ['ㅎ', 'ㅠ'], hyo: ['ㅎ', 'ㅛ'],
    ba: ['ㅂ', 'ㅏ'], bi: ['ㅂ', 'ㅣ'], bu: ['ㅂ', 'ㅜ'], be: ['ㅂ', 'ㅔ'], bo: ['ㅂ', 'ㅗ'],
    bya: ['ㅂ', 'ㅑ'], byu: ['ㅂ', 'ㅠ'], byo: ['ㅂ', 'ㅛ'],
    pa: ['ㅍ', 'ㅏ'], pi: ['ㅍ', 'ㅣ'], pu: ['ㅍ', 'ㅜ'], pe: ['ㅍ', 'ㅔ'], po: ['ㅍ', 'ㅗ'],
    pya: ['ㅍ', 'ㅑ'], pyu: ['ㅍ', 'ㅠ'], pyo: ['ㅍ', 'ㅛ'],
    ma: ['ㅁ', 'ㅏ'], mi: ['ㅁ', 'ㅣ'], mu: ['ㅁ', 'ㅜ'], me: ['ㅁ', 'ㅔ'], mo: ['ㅁ', 'ㅗ'],
    mya: ['ㅁ', 'ㅑ'], myu: ['ㅁ', 'ㅠ'], myo: ['ㅁ', 'ㅛ'],
    ya: ['ㅇ', 'ㅑ'], yu: ['ㅇ', 'ㅠ'], yo: ['ㅇ', 'ㅛ'], ye: ['ㅇ', 'ㅖ'], yi: ['ㅇ', 'ㅣ'],
    ra: ['ㄹ', 'ㅏ'], ri: ['ㄹ', 'ㅣ'], ru: ['ㄹ', 'ㅜ'], re: ['ㄹ', 'ㅔ'], ro: ['ㄹ', 'ㅗ'],
    rya: ['ㄹ', 'ㅑ'], ryu: ['ㄹ', 'ㅠ'], ryo: ['ㄹ', 'ㅛ'],
    wa: ['ㅇ', 'ㅘ'], wi: ['ㅇ', 'ㅟ'], we: ['ㅇ', 'ㅞ'], wo: ['ㅇ', 'ㅝ'],
    fa: ['ㅍ', 'ㅏ'], fi: ['ㅍ', 'ㅣ'], fe: ['ㅍ', 'ㅔ'], fo: ['ㅍ', 'ㅗ'],
    va: ['ㅂ', 'ㅏ'], vi: ['ㅂ', 'ㅣ'], vu: ['ㅂ', 'ㅜ'], ve: ['ㅂ', 'ㅔ'], vo: ['ㅂ', 'ㅗ']
  };
  var RV_KEYS = Object.keys(RV_MORA).sort(function (a, b) { return b.length - a.length; });
  var RV_VOWELS = 'aiueo';
  var RV_GEMI = { k: 'ㄱ', g: 'ㄱ', s: 'ㅅ', t: 'ㅅ', p: 'ㅂ', b: 'ㅂ', d: 'ㄷ',
                  z: 'ㅅ', c: 'ㅅ', j: 'ㅅ', m: 'ㅁ', n: 'ㄴ', r: 'ㄹ', f: 'ㅂ', h: 'ㅅ' };
  var RV_DIGIT = { 0: 'zero', 1: 'ichi', 2: 'ni', 3: 'san', 4: 'yon', 5: 'go',
                   6: 'roku', 7: 'nana', 8: 'hachi', 9: 'kyu' };
  var RV_TSU = { 1: 'hitotsu', 2: 'futatsu', 3: 'mittsu', 4: 'yottsu', 5: 'itsutsu',
                 6: 'muttsu', 7: 'nanatsu', 8: 'yattsu', 9: 'kokonotsu', 10: 'to' };

  function rvSyl(cho, jung) {
    return String.fromCharCode(0xAC00 + (RV_CHO.indexOf(cho) * 21 + RV_JUNG.indexOf(jung)) * 28);
  }
  function rvWithJong(s, jong) {
    if (!s) return s;
    var c = s.charCodeAt(s.length - 1);
    if (c < 0xAC00 || c > 0xD7A3) return s + jong;
    if ((c - 0xAC00) % 28) return s;
    return s.slice(0, -1) + String.fromCharCode(c + RV_JONG.indexOf(jong));
  }
  function rvNumber(num) {
    var n = parseInt(num, 10);
    if (!isFinite(n)) return '';
    if (n === 0) return 'zero';
    if (n > 9999) return String(n);
    var out = '';
    var sen = Math.floor(n / 1000); n %= 1000;
    if (sen) out += (sen === 1 ? '' : sen === 3 ? 'san' : sen === 8 ? 'hassen' : RV_DIGIT[sen]) + 'sen';
    var hy = Math.floor(n / 100); n %= 100;
    if (hy) {
      out += (hy === 1 ? '' : hy === 3 ? 'sanbyaku' : hy === 6 ? 'roppyaku' : hy === 8 ? 'happyaku' : RV_DIGIT[hy]);
      if (hy !== 3 && hy !== 6 && hy !== 8) out += 'hyaku';
    }
    var ju = Math.floor(n / 10); n %= 10;
    if (ju) out += (ju === 1 ? '' : RV_DIGIT[ju]) + 'ju';
    if (n) out += RV_DIGIT[n];
    return out;
  }
  function rvWord(w) {
    var out = '', i = 0, n = w.length, lastJung = '';
    while (i < n) {
      var c = w.charAt(i);
      if (w.substr(i, 3) === 'tch') { out = rvWithJong(out, 'ㅅ'); i += 1; continue; }
      if (i + 1 < n && c === w.charAt(i + 1) && RV_GEMI[c]) {
        out = rvWithJong(out, RV_GEMI[c]); i += 1; continue;
      }
      var nx = i + 1 < n ? w.charAt(i + 1) : '';
      if (c === 'n' && (nx === '' || (nx !== 'y' && RV_VOWELS.indexOf(nx) === -1))) {
        if (!out) { out = '은'; }
        else {
          var b1 = out;
          out = rvWithJong(out, 'ㄴ');
          if (out === b1) out = b1 + 'ㄴ';
        }
        i += 1; continue;
      }
      if (c === 'm' && nx && RV_VOWELS.indexOf(nx) === -1 && nx !== 'y') {
        var b2 = out;
        out = rvWithJong(out, 'ㄴ');
        if (out === b2) out = b2 + 'ㄴ';
        i += 1; continue;
      }
      var hit = null;
      for (var k = 0; k < RV_KEYS.length; k++) {
        if (w.substr(i, RV_KEYS[k].length) === RV_KEYS[k]) { hit = RV_KEYS[k]; break; }
      }
      if (hit) {
        if (hit === 'u' && lastJung === 'ㅗ') { i += 1; continue; }
        out += rvSyl(RV_MORA[hit][0], RV_MORA[hit][1]);
        lastJung = RV_MORA[hit][1];
        i += hit.length;
      } else {
        i += 1;
      }
    }
    return out;
  }
  function rvToken(tok) {
    var tail = '';
    var m = tok.match(/[.,?!~]+$/);
    if (m) { tail = m[0]; tok = tok.slice(0, tok.length - tail.length); }
    var body = '';
    var dm = tok.match(/^(\d+)(.*)$/);
    if (dm) {
      var rest = dm[2];
      if (rest.indexOf('tsu') === 0) {
        body += rvWord(RV_TSU[parseInt(dm[1], 10)] || rvNumber(dm[1]));
        rest = rest.slice(3);
      } else {
        body += rvWord(rvNumber(dm[1]));
      }
      tok = rest;
    }
    return body + rvWord(tok) + tail;
  }
  function romajiToHangul(src) {
    if (!src) return '';
    var s = String(src).toLowerCase()
      .replace(/[āàáâ]/g, 'a').replace(/[īìíî]/g, 'i').replace(/[ūùúû]/g, 'u')
      .replace(/[ēèéê]/g, 'e').replace(/[ōòóô]/g, 'o')
      .replace(/[’'`]/g, '').replace(/、/g, ',').replace(/。/g, '.')
      .replace(/？/g, '?').replace(/！/g, '!');
    var words = s.split(/\s+/), out = [], w;
    for (var i = 0; i < words.length; i++) {
      w = rvToken(words[i]);
      if (w) out.push(w);
    }
    return out.join(' ');
  }

  /* ---------- 내 문장 저장 ---------- */
  function loadMine() {
    var out = [];
    try {
      for (var i = 0; i < LS.length; i++) {
        var k = LS.key(i);
        if (!k || k.indexOf(MINE_PREFIX) !== 0) continue;
        try {
          var o = JSON.parse(LS.getItem(k));
          if (!o || typeof o.jp !== 'string' || typeof o.ko !== 'string') continue;
          if (!o.jp.trim() || !o.ko.trim()) continue;
          out.push({
            id: k.slice(MINE_PREFIX.length),
            jp: o.jp, ko: o.ko,
            rom: typeof o.rom === 'string' ? o.rom : '',
            note: typeof o.note === 'string' ? o.note : '',
            mine: true,
            t: +o.t || 0
          });
        } catch (e) {}
      }
    } catch (e) {}
    out.sort(function (a, b) { return (b.t - a.t) || (a.id < b.id ? 1 : -1); });
    return out;
  }

  function saveMine(p) {
    try {
      LS.setItem(MINE_PREFIX + p.id, JSON.stringify({ jp: p.jp, ko: p.ko, rom: p.rom, note: p.note, t: p.t }));
      return true;
    } catch (e) { return false; }
  }

  function removeMine(id) {
    try { LS.removeItem(MINE_PREFIX + id); } catch (e) {}
    var i = favs.indexOf(id);
    if (i !== -1) { favs.splice(i, 1); saveFavs(); }
  }

  function reloadMine() {
    mine = loadMine();
    rebuildData();
  }

  function newMineId() {
    return 'm-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  /* ---------- helpers ---------- */
  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c];
    });
  }
  function norm(s) {
    return String(s || '').toLowerCase().replace(/\s+/g, '');
  }
  function catName(id) {
    for (var i = 0; i < CATS.length; i++) if (CATS[i].id === id) return CATS[i].name;
    return '';
  }

  var toastT = null;
  function toast(msg) {
    var el = $('toast');
    el.textContent = msg;
    el.classList.add('on');
    clearTimeout(toastT);
    toastT = setTimeout(function () { el.classList.remove('on'); }, 1900);
  }

  /* ---------- audio ----------
     재생은 index.html 의 <audio id="ply"> 하나를 계속 재사용한다.
     iOS(WebView)에서는 ① 문서에 있는 엘리먼트를 ② 탭 핸들러 안에서 동기로 play()
     하는 조합이 가장 안정적이고, ③ 재생 중 다른 문장으로 넘어가며 생기는
     play() 거부(AbortError)는 실패가 아니라 정상적인 중단이라 따로 구분해야 한다.
     거부를 모두 '파일 실패'로 보고 기기 음성으로 넘기면 그 문장은 무음이 되고,
     화면에는 '재생 중'만 남아 '듣기가 안 되는 카드'처럼 보인다. */
  var ply = $('ply');
  var curId = null;
  var playToken = 0;      /* 재생 요청 세대 — 늦게 도착한 거부/이벤트를 무시하는 데 쓴다 */
  var srcForm = 0;        /* 0: audio/{id}.mp3  1: {id}.mp3 (파일 경로 형태가 다를 때 대비) */
  var watchdog = null;
  var failedOnce = {};    /* 두 번 모두 불러오지 못한 문장 id */

  function isAbort(err) {
    if (!err) return false;
    return err.name === 'AbortError' || /interrupted|aborted/i.test(String(err.message || ''));
  }

  function applyRate() {
    if (!ply) return;
    try { ply.defaultPlaybackRate = state.speed; } catch (e) {}
    try { ply.playbackRate = state.speed; } catch (e) {}
  }

  function clearWatchdog() {
    if (watchdog) { clearTimeout(watchdog); watchdog = null; }
  }

  function labelFor(id, on) {
    if (on) return '재생 중';
    return failedOnce[id] ? '다시 듣기' : '듣기';
  }

  function setPlaying(id) {
    curId = id;
    var cards = document.querySelectorAll('.card');
    for (var i = 0; i < cards.length; i++) {
      var cid = cards[i].getAttribute('data-id');
      var on = cid === id;
      cards[i].classList.toggle('playing', on);
      var t = cards[i].querySelector('.pl-t');
      if (t) t.textContent = labelFor(cid, on);
    }
    var sh = $('shPlay');
    if (sh && $('sheet') && !$('sheet').hidden) {
      var sid = $('sheet').getAttribute('data-id');
      var on2 = sid === id;
      sh.classList.toggle('playing', on2);
      sh.querySelector('span').textContent = labelFor(sid, on2);
    }
  }

  function resetLabels() {
    var cards = document.querySelectorAll('.card');
    for (var i = 0; i < cards.length; i++) {
      cards[i].classList.remove('playing');
      var t = cards[i].querySelector('.pl-t');
      if (t) t.textContent = labelFor(cards[i].getAttribute('data-id'), false);
    }
    var sh = $('shPlay');
    if (sh) {
      sh.classList.remove('playing');
      sh.querySelector('span').textContent = labelFor($('sheet') && $('sheet').getAttribute('data-id'), false);
    }
  }

  function stopPlay() {
    playToken++;
    curId = null;
    clearWatchdog();
    if (ply) { try { ply.pause(); } catch (e) {} }
    if (window.speechSynthesis) { try { window.speechSynthesis.cancel(); } catch (e) {} }
    resetLabels();
  }

  function pickJaVoice() {
    try {
      var vs = window.speechSynthesis.getVoices() || [];
      for (var i = 0; i < vs.length; i++) {
        if ((vs[i].lang || '').toLowerCase().indexOf('ja') === 0) return vs[i];
      }
    } catch (e) {}
    return null;
  }

  function speakFallback(item, rate) {
    if (!item) return false;
    if (!('speechSynthesis' in window)) return false;
    try {
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(item.jp);
      u.lang = 'ja-JP';
      u.rate = rate || 1;
      var v = pickJaVoice();
      if (v) u.voice = v;
      u.onend = stopPlay;
      u.onerror = stopPlay;
      window.speechSynthesis.speak(u);
      return true;
    } catch (e) { return false; }
  }

  /* 사용자가 직접 추가한 문장은 녹음 파일이 없어 기기 음성(speechSynthesis)으로 읽는다.
     iOS 웹뷰처럼 음성이 막힌 환경에서는 몇 초 안에 onstart가 오지 않으므로 그때 안내로 바꾼다. */
  var VOICE_NOTICE = '직접 추가한 문장은 기기 음성이 지원되는 브라우저에서 들을 수 있어요';

  function voiceNotice(token) {
    if (token !== playToken) return;
    clearWatchdog();
    curId = null;
    resetLabels();
    toast(VOICE_NOTICE);
  }

  function speakMine(item) {
    var token = ++playToken;
    curId = item.id;
    setPlaying(item.id);
    if (ply) { try { ply.pause(); } catch (e) {} }
    var synth = window.speechSynthesis;
    if (!synth || typeof window.SpeechSynthesisUtterance !== 'function') { voiceNotice(token); return; }
    try {
      synth.cancel();
      var u = new window.SpeechSynthesisUtterance(item.jp);
      u.lang = 'ja-JP';
      u.rate = state.speed || 1;
      var v = pickJaVoice();
      if (v) u.voice = v;
      var started = false;
      u.onstart = function () { started = true; clearWatchdog(); };
      u.onend = function () { if (token === playToken) stopPlay(); };
      u.onerror = function () { voiceNotice(token); };
      synth.speak(u);
      clearWatchdog();
      watchdog = setTimeout(function () {
        if (token !== playToken || started) return;
        voiceNotice(token);
      }, 1400);
    } catch (e) { voiceNotice(token); }
  }

  /* 파일을 두 번(경로 형태 2가지) 모두 불러오지 못했을 때만 여기로 온다. */
  function giveUp(item, token) {
    if (token !== playToken) return;
    clearWatchdog();
    failedOnce[item.id] = true;
    curId = null;
    if (ply) { try { ply.pause(); } catch (e) {} }
    resetLabels();
    toast(speakFallback(item, state.speed)
      ? '녹음 음성을 못 불러와 기기 음성으로 읽어요. 다시 누르면 재시도합니다.'
      : '이 문장의 음성을 불러오지 못했어요. 다시 눌러 주세요.');
  }

  function fail(item, token) {
    if (token !== playToken) return;
    if (srcForm === 0) { srcForm = 1; loadAndPlay(item, token); return; }
    giveUp(item, token);
  }

  function loadAndPlay(item, token) {
    if (token !== playToken || !ply) return;
    var url = srcForm === 0 ? ('audio/' + item.id + '.mp3') : (item.id + '.mp3');
    try { ply.pause(); } catch (e) {}
    try { ply.currentTime = 0; } catch (e) {}
    ply.src = url;
    try { ply.load(); } catch (e) {}
    applyRate();

    clearWatchdog();
    var waited = 0;
    (function arm() {
      watchdog = setTimeout(function () {
        if (token !== playToken) return;
        if (!ply.paused || ply.currentTime >= 0.05) return;          /* 소리가 나고 있음 */
        if (ply.networkState === 2 && waited < 6000) {               /* 아직 파일을 받는 중이면 더 기다린다 */
          waited += 3000;
          arm();
          return;
        }
        fail(item, token);
      }, 3000);
    })();

    var pr;
    try {
      pr = ply.play();
    } catch (e) {
      if (!isAbort(e)) fail(item, token);
      return;
    }
    if (pr && typeof pr.then === 'function') {
      pr.catch(function (err) {
        if (token !== playToken) return;                  /* 이미 다른 문장으로 넘어감 */
        if (isAbort(err) && !ply.paused) return;          /* 전환 중 정상적으로 끊긴 경우 */
        fail(item, token);
      });
    }
  }

  function startItem(item) {
    var token = ++playToken;
    curId = item.id;
    srcForm = 0;
    setPlaying(item.id);
    if (window.speechSynthesis) { try { window.speechSynthesis.cancel(); } catch (e) {} }
    loadAndPlay(item, token);                            /* 탭 핸들러 안에서 동기로 시작 */
  }

  function play(id) {
    var item = BY_ID[id];
    if (!item) return;
    if (item.mine) {
      var speaking = window.speechSynthesis && window.speechSynthesis.speaking;
      if (curId === id && speaking) { stopPlay(); return; }
      speakMine(item);
      return;
    }
    /* 실제로 소리가 나고 있을 때만 '정지'. 아직 불러오는 중이면 멈추지 않고 다시 튼다. */
    if (curId === id && ply && !ply.paused && ply.currentTime > 0.12) { stopPlay(); return; }
    startItem(item);
  }

  if (ply) {
    ply.addEventListener('ended', stopPlay);
    ply.addEventListener('playing', clearWatchdog);
    ply.addEventListener('loadedmetadata', applyRate);
    ply.addEventListener('error', function () {
      if (!curId) return;
      var item = BY_ID[curId];
      if (item) fail(item, playToken);
    });
  }

  /* ---------- render ---------- */
  function visibleList() {
    var q = norm(state.q);
    return ITEMS.filter(function (p) {
      if (state.cat === 'mine') { if (!p.mine) return false; }
      else if (state.cat !== 'all' && p.cat !== state.cat) return false;
      if (state.favOnly && !isFav(p.id)) return false;
      if (!q) return true;
      return norm(p.ko).indexOf(q) !== -1 ||
             norm(p.jp).indexOf(q) !== -1 ||
             norm(p.rom).indexOf(q) !== -1;
    });
  }

  function cardHTML(p, manage) {
    /* 카드 주요 기능은 듣기·보여주기 두 가지 — 동일 너비 2열 그리드, 아이콘+텍스트 가로 정렬.
       즐겨찾기 ☆는 카드 우측 상단. */
    return '' +
      '<article class="card" data-id="' + p.id + '">' +
        '<div class="card-hd">' +
          '<p class="ko">' + esc(p.ko) + '</p>' +
          '<button class="star" type="button" data-act="fav" data-id="' + p.id + '" aria-pressed="' + (isFav(p.id) ? 'true' : 'false') + '" aria-label="즐겨찾기">' +
            '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8L3.6 9.7l5.8-.8z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>' +
          '</button>' +
        '</div>' +
        '<p class="jp" lang="ja">' + esc(p.jp) + '</p>' +
        '<p class="rom">' + esc(p.rom) + '</p>' +
        (p.note ? '<p class="note">' + esc(p.note) + '</p>' : '') +
        '<div class="act">' +
          '<button class="play" type="button" data-act="play" data-id="' + p.id + '" aria-label="듣기">' +
            '<svg class="p-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg>' +
            '<span class="eq" aria-hidden="true"><i></i><i></i><i></i></span>' +
            '<span class="pl-t">듣기</span>' +
          '</button>' +
          '<button class="show" type="button" data-act="show" data-id="' + p.id + '" aria-label="보여주기">' +
            '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4H4v5M15 20h5v-5M20 9V4h-5M4 15v5h5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
            '<span>보여주기</span>' +
          '</button>' +
        '</div>' +
        (manage && p.mine ?
          '<div class="my-act">' +
            '<button class="mini" type="button" data-act="edit" data-id="' + p.id + '" aria-label="수정">' +
              '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.5 5.5l3 3L8 19l-4 1 1-4z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>' +
              '<span>수정</span>' +
            '</button>' +
            '<button class="mini del" type="button" data-act="del" data-id="' + p.id + '" aria-label="삭제">' +
              '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M10 4h4M8 7v12h8V7M11 10.5v5.5M13 10.5v5.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
              '<span>삭제</span>' +
            '</button>' +
          '</div>' : '') +
      '</article>';
  }

  function render() {
    var items = visibleList();
    var list = $('list');
    var html = '';
    var manage = state.cat === 'mine';

    if (state.cat === 'all' && !state.q && !state.favOnly) {
      var mineSub = items.filter(function (p) { return p.mine; });
      if (mineSub.length) {
        html += '<section class="grp"><h2 class="grp-h">내 문장' +
                '<span class="n">' + mineSub.length + '</span></h2><div class="cards">' +
                mineSub.map(function (p) { return cardHTML(p, false); }).join('') + '</div></section>';
      }
      CATS.forEach(function (c) {
        var sub = items.filter(function (p) { return p.cat === c.id; });
        if (!sub.length) return;
        html += '<section class="grp"><h2 class="grp-h">' + esc(c.name) +
                '<span class="n">' + sub.length + '</span></h2><div class="cards">' +
                sub.map(function (p) { return cardHTML(p, false); }).join('') + '</div></section>';
      });
    } else if (items.length) {
      html = '<section class="grp"><div class="cards">' + items.map(function (p) {
        return cardHTML(p, manage);
      }).join('') + '</div></section>';
    }

    list.innerHTML = html;

    $('empty').hidden = items.length > 0;
    if (!items.length) {
      var b = $('empty').querySelector('b');
      var s = $('empty').querySelector('span');
      if (state.cat === 'mine' && !state.favOnly && !state.q) {
        b.textContent = '아직 내 문장이 없어요';
        s.textContent = '오른쪽 위 ＋ 를 눌러 자주 쓰는 말을 한국어로 담아 두세요.';
      } else if (state.favOnly && !state.q) {
        b.textContent = '즐겨찾기한 문장이 없어요';
        s.textContent = '문장 카드 오른쪽 ☆을 누르면 여기에 모입니다.';
      } else if (state.favOnly) {
        b.textContent = '즐겨찾기에서 찾는 문장이 없어요';
        s.textContent = '검색어를 지우거나 다른 말로 찾아보세요.';
      } else {
        b.textContent = '찾는 문장이 없어요';
        s.textContent = '다른 말로 검색하거나 상황 탭을 바꿔 보세요.';
      }
    }

    var label = state.favOnly ? '즐겨찾기' :
      (state.cat === 'all' ? '전체' : state.cat === 'mine' ? '내 문장' : catName(state.cat));
    $('cnt').textContent = state.q
      ? (state.favOnly ? '즐겨찾기에서 검색 ' : '검색 ') + items.length + '건'
      : label + ' ' + items.length + '문장';

    if (curId) setPlaying(curId);
  }

  function renderTabs() {
    var el = $('tabs');
    var html = '<button class="tab on" type="button" role="tab" aria-selected="true" data-cat="all">전체</button>' +
               '<button class="tab" type="button" role="tab" aria-selected="false" data-cat="mine">내 문장</button>';
    CATS.forEach(function (c) {
      html += '<button class="tab" type="button" role="tab" aria-selected="false" data-cat="' +
              c.id + '">' + esc(c.name) + '</button>';
    });
    el.innerHTML = html;
  }

  function syncTabs() {
    var tabs = $('tabs').querySelectorAll('.tab');
    for (var i = 0; i < tabs.length; i++) {
      var on = tabs[i].getAttribute('data-cat') === state.cat;
      tabs[i].classList.toggle('on', on);
      tabs[i].setAttribute('aria-selected', on ? 'true' : 'false');
    }
  }

  /* ---------- sheet ---------- */
  var wakeLock = null;
  function keepAwake() {
    try {
      if (navigator.wakeLock && !wakeLock) {
        navigator.wakeLock.request('screen').then(function (l) { wakeLock = l; }).catch(function () {});
      }
    } catch (e) {}
  }
  function releaseAwake() {
    try { if (wakeLock) { wakeLock.release(); wakeLock = null; } } catch (e) {}
  }

  function openSheet(id) {
    var p = BY_ID[id];
    if (!p) return;
    var sh = $('sheet');
    sh.setAttribute('data-id', id);
    $('shJp').textContent = p.jp;
    $('shKo').textContent = p.ko;
    $('shRom').textContent = p.rom;
    var b = $('shPlay');
    b.classList.toggle('playing', curId === id);
    b.querySelector('span').textContent = labelFor(id, curId === id);
    sh.hidden = false;
    document.documentElement.classList.add('lock');
    keepAwake();
  }
  function closeSheet() {
    $('sheet').hidden = true;
    $('sheet').removeAttribute('data-id');
    document.documentElement.classList.remove('lock');
    releaseAwake();
  }

  /* ---------- 내 문장 편집 ---------- */
  var editingId = null;
  var deleteId = null;
  var saveSeq = 0;          /* 번역을 기다리는 동안 닫기·취소를 하면 늦게 온 답을 버리는 표 */
  var busy = false;

  function setBusy(on) {
    busy = on;
    var b = $('edSave');
    if (!b) return;
    b.disabled = on;
    b.textContent = on ? '번역 중…' : '번역해서 저장';
  }

  function openEditor(id) {
    var p = id ? BY_ID[id] : null;
    editingId = p ? p.id : null;
    saveSeq++;
    setBusy(false);
    if (state.q) {                     /* 검색어 때문에 저장한 문장이 가려지지 않게 */
      state.q = '';
      $('q').value = '';
      $('clr').hidden = true;
    }
    $('edTitle').textContent = p ? '문장 수정' : '새 문장';
    $('edKo').value = p ? p.ko : '';
    $('edNote').value = p ? p.note : '';
    $('edErr').hidden = true;
    $('edit').hidden = false;
    document.documentElement.classList.add('lock');
    setTimeout(function () {
      try { $('edKo').focus(); } catch (e) {}
    }, 80);
  }

  function closeEditor() {
    if ($('edit').hidden) return;
    saveSeq++;                          /* 진행 중이던 번역 결과는 버린다 */
    setBusy(false);
    $('edit').hidden = true;
    editingId = null;
    document.documentElement.classList.remove('lock');
    try { $('edKo').blur(); $('edNote').blur(); } catch (e) {}
  }

  function editorError(msg, focusId) {
    var el = $('edErr');
    el.textContent = msg;
    el.hidden = false;
    try { $(focusId || 'edKo').focus(); } catch (e) {}
  }

  /* 일본어·한글 발음은 번역으로 채워지므로 폼에는 한국어와 메모만 둔다. */
  function finishSave(old, ko, note, ja, rom) {
    var rec = {
      id: old ? old.id : newMineId(),
      jp: ja,
      ko: ko,
      rom: rom || '',
      note: note,
      t: (old && old.t) ? old.t : Date.now()
    };
    if (!saveMine(rec)) {
      editorError('저장하지 못했어요. 기기 저장 공간을 확인해 주세요.', 'edKo');
      return;
    }
    var wasEdit = !!old;
    closeEditor();
    reloadMine();
    if (curId === rec.id) stopPlay();
    if (!wasEdit) {                     /* 어느 탭에서 담든 바로 보이도록 내 문장 탭으로 */
      state.cat = 'mine';
      syncTabs();
      window.scrollTo(0, 0);
    }
    render();
    toast(wasEdit ? '문장을 고쳤어요' : '번역해서 내 문장에 담았어요');
  }

  function saveEditor() {
    if (busy) return;
    var ko = $('edKo').value.trim();
    var note = $('edNote').value.trim();
    if (!ko) { editorError('한국어 문장을 입력해 주세요.', 'edKo'); return; }

    var old = editingId ? BY_ID[editingId] : null;
    /* 한국어를 그대로 두고 메모만 고쳤다면 번역을 다시 부르지 않는다. */
    if (old && old.jp && norm(old.ko) === norm(ko)) {
      finishSave(old, ko, note, old.jp, old.rom);
      return;
    }

    var seq = ++saveSeq;
    $('edErr').hidden = true;
    setBusy(true);
    translateKo(ko).then(function (res) {
      if (seq !== saveSeq) return;
      setBusy(false);
      if (!res || !res.ja) {
        editorError('일본어로 바꾸지 못했어요. 잠시 뒤 다시 눌러 주세요.', 'edKo');
        return;
      }
      finishSave(old, ko, note, res.ja, res.rom);
    }, function fail() {
      if (seq !== saveSeq) return;
      setBusy(false);
      editorError('일본어로 바꾸지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요.', 'edKo');
    });
  }

  function askDelete(id) {
    var p = BY_ID[id];
    if (!p || !p.mine) return;
    deleteId = id;
    $('cfJp').textContent = p.jp;
    $('cfKo').textContent = p.ko;
    $('conf').hidden = false;
    document.documentElement.classList.add('lock');
  }

  function closeConfirm() {
    deleteId = null;
    $('conf').hidden = true;
    if ($('edit').hidden) document.documentElement.classList.remove('lock');
  }

  function doDelete() {
    var id = deleteId;
    if (!id) return;
    closeConfirm();
    if (curId === id) stopPlay();
    removeMine(id);
    reloadMine();
    render();
    toast('문장을 지웠어요');
  }

  /* ---------- events ---------- */
  $('tabs').addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('.tab') : null;
    if (!b) return;
    state.cat = b.getAttribute('data-cat');
    syncTabs();
    render();
    window.scrollTo(0, 0);
  });

  var qT = null;
  $('q').addEventListener('input', function () {
    var v = this.value;
    $('clr').hidden = !v;
    clearTimeout(qT);
    qT = setTimeout(function () {
      state.q = v;
      if (v && state.cat !== 'all') { state.cat = 'all'; syncTabs(); }
      render();
    }, 90);
  });

  $('clr').addEventListener('click', function () {
    $('q').value = '';
    $('q').focus();
    $('clr').hidden = true;
    state.q = '';
    render();
  });

  $('favT').addEventListener('click', function () {
    state.favOnly = !state.favOnly;
    this.setAttribute('aria-pressed', state.favOnly ? 'true' : 'false');
    render();
  });

  document.querySelectorAll('.spd button').forEach(function (b) {
    b.addEventListener('click', function () {
      var v = parseFloat(b.getAttribute('data-speed')) || 1;
      state.speed = v;
      try { LS.setItem(SPD_KEY, String(v)); } catch (e) {}
      document.querySelectorAll('.spd button').forEach(function (x) {
        var on = x === b;
        x.classList.toggle('on', on);
        x.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      applyRate();
    });
  });

  $('thmT').addEventListener('click', toggleTheme);

  $('list').addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!b) return;
    var act = b.getAttribute('data-act');
    var id = b.getAttribute('data-id');
    if (act === 'play') {
      play(id);
    } else if (act === 'show') {
      openSheet(id);
    } else if (act === 'edit') {
      openEditor(id);
    } else if (act === 'del') {
      askDelete(id);
    } else if (act === 'fav') {
      var i = favs.indexOf(id);
      if (i === -1) { favs.push(id); toast('즐겨찾기에 담았어요'); }
      else { favs.splice(i, 1); toast('즐겨찾기에서 뺐어요'); }
      saveFavs();
      b.setAttribute('aria-pressed', i === -1 ? 'true' : 'false');
      if (state.favOnly) render();
    }
  });

  $('shX').addEventListener('click', closeSheet);
  $('shPlay').addEventListener('click', function () {
    var id = $('sheet').getAttribute('data-id');
    if (id) play(id);
  });

  $('addBtn').addEventListener('click', function () { openEditor(null); });
  $('edX').addEventListener('click', closeEditor);
  $('edCancel').addEventListener('click', closeEditor);
  $('edForm').addEventListener('submit', function (e) {
    e.preventDefault();
    saveEditor();
  });
  ['edKo', 'edNote'].forEach(function (id) {
    $(id).addEventListener('input', function () {
      if (!$('edErr').hidden) $('edErr').hidden = true;
    });
  });
  $('cfNo').addEventListener('click', closeConfirm);
  $('cfYes').addEventListener('click', doDelete);
  $('conf').addEventListener('click', function (e) {
    if (e.target === this) closeConfirm();
  });

  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (!$('conf').hidden) { closeConfirm(); return; }
    if (!$('edit').hidden) { closeEditor(); return; }
    if (!$('sheet').hidden) closeSheet();
  });

  var bar = $('bar');
  window.addEventListener('scroll', function () {
    bar.classList.toggle('stuck', window.scrollY > 6);
  }, { passive: true });

  /* ---------- init ---------- */
  (function init() {
    applyTheme(currentTheme(), false);
    watchSystemTheme();
    try {
      var s = parseFloat(LS.getItem(SPD_KEY));
      if (s === 0.8) state.speed = 0.8;
    } catch (e) {}
    document.querySelectorAll('.spd button').forEach(function (x) {
      var on = parseFloat(x.getAttribute('data-speed')) === state.speed;
      x.classList.toggle('on', on);
      x.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    renderTabs();
    reloadMine();
    render();
  })();
})();
