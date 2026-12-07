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
    $('mineBar').hidden = !manage;

    $('empty').hidden = items.length > 0;
    if (!items.length) {
      var b = $('empty').querySelector('b');
      var s = $('empty').querySelector('span');
      if (state.cat === 'mine' && !state.favOnly && !state.q) {
        b.textContent = '아직 내 문장이 없어요';
        s.textContent = '위의 새 문장 추가를 눌러 자주 쓰는 말을 담아 두세요.';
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

  function openEditor(id) {
    var p = id ? BY_ID[id] : null;
    editingId = p ? p.id : null;
    if (state.q) {                     /* 검색어 때문에 저장한 문장이 가려지지 않게 */
      state.q = '';
      $('q').value = '';
      $('clr').hidden = true;
    }
    $('edTitle').textContent = p ? '문장 수정' : '새 문장';
    $('edJp').value = p ? p.jp : '';
    $('edKo').value = p ? p.ko : '';
    $('edRom').value = p ? p.rom : '';
    $('edNote').value = p ? p.note : '';
    $('edErr').hidden = true;
    $('edit').hidden = false;
    document.documentElement.classList.add('lock');
    setTimeout(function () {
      try { $('edJp').focus(); } catch (e) {}
    }, 80);
  }

  function closeEditor() {
    if ($('edit').hidden) return;
    $('edit').hidden = true;
    editingId = null;
    document.documentElement.classList.remove('lock');
    try { $('edJp').blur(); $('edKo').blur(); $('edRom').blur(); $('edNote').blur(); } catch (e) {}
  }

  function editorError(msg, focusId) {
    var el = $('edErr');
    el.textContent = msg;
    el.hidden = false;
    try { $(focusId || 'edJp').focus(); } catch (e) {}
  }

  function saveEditor() {
    var jp = $('edJp').value.trim();
    var ko = $('edKo').value.trim();
    if (!jp && !ko) { editorError('일본어 문장과 한국어 뜻을 입력해 주세요.', 'edJp'); return; }
    if (!jp) { editorError('일본어 문장을 입력해 주세요.', 'edJp'); return; }
    if (!ko) { editorError('한국어 뜻을 입력해 주세요.', 'edKo'); return; }

    var wasEdit = !!editingId;
    var old = editingId ? BY_ID[editingId] : null;
    var rec = {
      id: editingId || newMineId(),
      jp: jp,
      ko: ko,
      rom: $('edRom').value.trim(),
      note: $('edNote').value.trim(),
      t: (old && old.t) ? old.t : Date.now()
    };
    if (!saveMine(rec)) {
      editorError('저장하지 못했어요. 기기 저장 공간을 확인해 주세요.', 'edJp');
      return;
    }
    closeEditor();
    reloadMine();
    if (curId === rec.id) stopPlay();
    render();
    toast(wasEdit ? '문장을 고쳤어요' : '내 문장에 담았어요');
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

  $('addMine').addEventListener('click', function () { openEditor(null); });
  $('edX').addEventListener('click', closeEditor);
  $('edCancel').addEventListener('click', closeEditor);
  $('edForm').addEventListener('submit', function (e) {
    e.preventDefault();
    saveEditor();
  });
  ['edJp', 'edKo', 'edRom', 'edNote'].forEach(function (id) {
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
