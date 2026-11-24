/*
 * deck-common.js — 편집기(editor.html)와 발표 대본 페이지(script.html)가 같이 쓰는 도우미.
 *   덱 불러오기·브라우저 저장본, 파일 내려받기, 좋아요·1:1 문의 버튼 연결(feedback.js가 있을 때만).
 */
(function (root) {
  'use strict';
  var STORE_PREFIX = 'deck-editor:deck:';

  function qs(name) { return new URLSearchParams(location.search).get(name); }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function now() { return new Date().toISOString(); }

  function storageGet(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
  function storageSet(key, val) { try { localStorage.setItem(key, val); return true; } catch (e) { return false; } }
  function storageDel(key) { try { localStorage.removeItem(key); } catch (e) { /* 무시 */ } }

  /** 원본 덱 JSON(서버) */
  function fetchDeck(id) {
    return fetch('data/decks/' + encodeURIComponent(id) + '.json', { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error('덱을 찾을 수 없습니다: ' + id + ' (' + r.status + ')');
      return r.json();
    });
  }
  function fetchIndex() {
    return fetch('data/decks/index.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : { decks: [] }; }).catch(function () { return { decks: [] }; });
  }
  /** 브라우저에 저장된 수정본 */
  function loadLocal(id) {
    var s = storageGet(STORE_PREFIX + id);
    if (!s) return null;
    try { return JSON.parse(s); } catch (e) { return null; }
  }
  function saveLocal(deck) { return storageSet(STORE_PREFIX + deck.id, JSON.stringify(deck)); }
  function clearLocal(id) { storageDel(STORE_PREFIX + id); }

  /** 수정본이 있으면 그것을, 없으면 원본을. {deck, fromLocal} */
  function loadDeck(id) {
    var local = loadLocal(id);
    if (local) return Promise.resolve({ deck: DeckRender.normalizeDeck(local), fromLocal: true });
    return fetchDeck(id).then(function (d) { return { deck: DeckRender.normalizeDeck(d), fromLocal: false }; });
  }

  function download(filename, content, type) {
    var blob = content instanceof Blob ? content : new Blob([content], { type: type || 'text/plain;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  /** tokens.css(있으면)의 색·글꼴을 슬라이드 렌더러에 반영 */
  // 슬라이드는 늘 흰 바탕이므로 화면 다크 모드 값이 아니라 tokens.css의 기본(밝은) :root 값을 쓴다.
  function applyTokens() {
    return fetch('css/tokens.css', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.text() : ''; }).then(function (css) {
      if (!css) return {};
      var vars = DeckRender.parseCssVars(css);
      return DeckRender.configureFromVars(function (n) { return vars[n]; });
    }).catch(function () { return {}; });
  }

  // ------------------------------------------------------------ 좋아요·1:1 문의 (feedback.js 연결)
  // 인터페이스: getLikes(ids), toggleLike(id), submitInquiry({materialId, type, message, contact})
  // feedback.js가 없거나 함수가 없으면 버튼을 비활성 상태로 둔다.
  function pickApi(obj) {
    if (!obj) return null;
    var cand = [obj, obj.default, obj.Feedback, obj.feedback, obj.SiteFeedback];
    for (var i = 0; i < cand.length; i++) {
      var c = cand[i];
      if (c && typeof c.getLikes === 'function' && typeof c.toggleLike === 'function') return c;
    }
    return null;
  }
  function loadFeedbackApi() {
    var fromWindow = pickApi(root);
    if (fromWindow) return Promise.resolve(fromWindow);
    return fetch('js/feedback.js', { method: 'HEAD', cache: 'no-cache' }).then(function (r) {
      if (!r.ok) return null;
      return import(new URL('js/feedback.js', location.href).href).then(function (mod) {
        return pickApi(mod) || pickApi(root);
      }).catch(function () {
        return new Promise(function (resolve) {
          var s = document.createElement('script');
          s.src = 'js/feedback.js';
          s.onload = function () { resolve(pickApi(root)); };
          s.onerror = function () { resolve(null); };
          document.head.appendChild(s);
        });
      });
    }).catch(function () { return null; });
  }
  function likeCount(res, id) {
    if (res == null) return null;
    if (typeof res === 'number') return res;
    if (Array.isArray(res)) { var f = res.find(function (x) { return x && (x.id === id || x.materialId === id); }); return f ? (f.count != null ? f.count : f.likes) : null; }
    var v = res[id];
    if (v == null) return null;
    return typeof v === 'object' ? (v.count != null ? v.count : v.likes) : v;
  }
  function likedFlag(res, id) {
    if (!res || typeof res !== 'object') return false;
    var v = Array.isArray(res) ? res.find(function (x) { return x && (x.id === id || x.materialId === id); }) : res[id];
    return !!(v && typeof v === 'object' && (v.liked || v.mine));
  }

  /**
   * likeBtn, inquiryBtn: 버튼 요소. getId(): 현재 자료 id.
   * 버튼은 처음에 disabled로 두고, feedback.js가 있을 때만 켠다.
   */
  function wireFeedback(likeBtn, inquiryBtn, getId) {
    var countEl = likeBtn.querySelector('.fb-count');
    likeBtn.disabled = true; inquiryBtn.disabled = true;
    likeBtn.title = inquiryBtn.title = '준비 중인 기능입니다 (feedback.js 없음)';
    return loadFeedbackApi().then(function (api) {
      if (!api) return null;
      function refresh() {
        return Promise.resolve(api.getLikes([getId()])).then(function (res) {
          var n = likeCount(res, getId());
          if (countEl) countEl.textContent = n == null ? '' : String(n);
          likeBtn.setAttribute('aria-pressed', likedFlag(res, getId()) ? 'true' : 'false');
        }).catch(function () { /* 표시만 생략 */ });
      }
      likeBtn.disabled = false; likeBtn.title = '이 자료가 교육에 도움이 됐다면 눌러 주세요';
      likeBtn.addEventListener('click', function () {
        likeBtn.disabled = true;
        Promise.resolve(api.toggleLike(getId())).then(refresh).finally(function () { likeBtn.disabled = false; });
      });
      if (typeof api.submitInquiry === 'function') {
        inquiryBtn.disabled = false; inquiryBtn.title = '자료 오류·문의를 담당자에게 1:1로 보냅니다';
        inquiryBtn.addEventListener('click', function () { openInquiry(api, getId()); });
      }
      refresh();
      return api;
    });
  }

  function openInquiry(api, materialId) {
    var dlg = document.createElement('dialog');
    dlg.className = 'fb-dialog';
    dlg.innerHTML = '<form method="dialog" class="fb-form">' +
      '<h2>1:1 문의</h2><p class="fb-hint">자료: <b>' + esc(materialId) + '</b> — 답변은 문의한 분에게만 전달됩니다.</p>' +
      '<label>문의 종류<select name="type"><option value="error">자료 오류 신고</option><option value="usage">사용 문의</option><option value="request">자료 요청</option><option value="etc">기타</option></select></label>' +
      '<label>내용<textarea name="message" rows="5" required></textarea></label>' +
      '<label>연락처(선택)<input name="contact" autocomplete="off"></label>' +
      '<p class="fb-status" role="status"></p>' +
      '<div class="fb-actions"><button value="cancel" type="button" data-close>닫기</button><button type="submit" class="primary">보내기</button></div></form>';
    document.body.appendChild(dlg);
    var form = dlg.querySelector('form');
    dlg.querySelector('[data-close]').addEventListener('click', function () { dlg.close(); dlg.remove(); });
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var fd = new FormData(form);
      var st = dlg.querySelector('.fb-status');
      st.textContent = '보내는 중…';
      Promise.resolve(api.submitInquiry({ materialId: materialId, type: fd.get('type'), message: fd.get('message'), contact: fd.get('contact') }))
        .then(function () { st.textContent = '접수되었습니다.'; setTimeout(function () { dlg.close(); dlg.remove(); }, 900); })
        .catch(function (e) { st.textContent = '보내지 못했습니다: ' + (e && e.message ? e.message : e); });
    });
    dlg.showModal();
  }

  root.DeckCommon = {
    qs: qs, clone: clone, now: now, esc: esc,
    storageGet: storageGet, storageSet: storageSet, storageDel: storageDel,
    fetchDeck: fetchDeck, fetchIndex: fetchIndex, loadLocal: loadLocal, saveLocal: saveLocal, clearLocal: clearLocal, loadDeck: loadDeck,
    download: download, applyTokens: applyTokens, wireFeedback: wireFeedback
  };
})(typeof self !== 'undefined' ? self : this);
