/*
 * editor.js — 슬라이드 편집기 (site/editor.html?id=<덱 id>)
 *  - 직접 편집: 장 글·노트·발표 대본 고치기, 장 추가·복제·삭제·순서 바꾸기
 *  - Claude 수정 요청: 브라우저에서 Anthropic API를 직접 호출(교관 본인 키) → 바뀐 장 강조 → [적용]/[취소]
 *  - 추천 프롬프트: 장별·덱 전체·내 프롬프트(브라우저 저장, JSON 내보내기/가져오기)
 *  - 모든 변경은 deck.history에 (요청/설명, 변경 요약, 이전 버전)으로 쌓여 되돌릴 수 있다.
 *  - 내보내기: PPTX(PptxGenJS, deck-render.js와 같은 디자인), 덱 JSON
 */
(function () {
  'use strict';
  var C = window.DeckCommon, R = window.DeckRender;

  // 외부 라이브러리(CDN, 버전 고정). 쓸 때만 불러온다(오프라인에서도 편집기는 동작).
  var PPTXGENJS_URL = 'https://cdn.jsdelivr.net/npm/pptxgenjs@4.0.1/dist/pptxgen.bundle.js';
  var ANTHROPIC_SDK_URL = 'https://cdn.jsdelivr.net/npm/@anthropic-ai/sdk@1.4.0/+esm';
  var MODEL = 'claude-opus-5-5';
  var KEY_STORE = 'deck-editor:anthropic-key';
  var MY_PROMPTS = 'deck-editor:my-prompts';
  var HISTORY_MAX = 40;

  var LAYOUT_NAMES = {
    title: '표지', agenda: '순서', text: '강조 글', bullets: '글머리 목록', timeline: '전개(타임라인)',
    'two-column': '두 칸 비교', quote: '인용', person: '인물', lesson: '교훈', discussion: '토의 질문', quiz: '퀴즈', sources: '출처',
    objectives: '학습 목표', 'image-full': '사진+캡션', 'image-side': '사진+본문', map: '위치도+설명', chart: '도표+설명', table: '표', 'case': '사례 토의', credits: '이미지 출처', 'map-full': '전술지도 전체 화면'
  };
  var IMAGE_LAYOUTS = R.IMAGE_LAYOUTS || ['image-full', 'image-side', 'map', 'chart'];
  // 표 ↔ 글: "a | b | c" 줄
  function tableToText(t) { return t ? [t.columns || []].concat(t.rows || []).map(function (r) { return r.join(' | '); }).join('\n') : ''; }
  function textToTable(txt) {
    var lines = String(txt || '').split('\n').map(function (l) { return l.trim(); }).filter(Boolean).map(function (l) { return l.split('|').map(function (c) { return c.trim(); }); });
    if (!lines.length) return { columns: [], rows: [] };
    var n = Math.max.apply(null, lines.map(function (r) { return r.length; }));
    lines = lines.map(function (r) { while (r.length < n) r.push(''); return r; });
    return { columns: lines[0], rows: lines.slice(1) };
  }
  /** 그림 원본 크기(비율 유지 배치용)를 읽어 채운다 */
  function probeImage(img) {
    if (typeof Image === 'undefined' || img._probing) return;
    Object.defineProperty(img, '_probing', { value: true, enumerable: false });
    var el = new Image();
    el.onload = function () {
      if (!state.draft || !state.draft.image || state.draft.image.src !== img.src) return;
      state.draft.image.width = el.naturalWidth; state.draft.image.height = el.naturalHeight;
      renderPreview(); renderThumbsOne();
    };
    el.src = img.src;
  }
  /** 이 덱에서 고를 수 있는 그림: site/img/research/<id>/manifest.json + site/img/generated/<id>.json
   *  + 전술지도 단계 그림(site/img/maps/<id>/maps.json) + 자체 제작 그래픽(site/img/graphics/<id>/manifest.json, 아이콘 제외)
   *  지도·그래픽의 캡션·출처 줄은 tools/build-decks.mjs(mapImage·loadGraphics)와 같은 꼴로 만든다. */
  function loadImageChoices(id) {
    state.imageChoices = [];
    function get(u) { return fetch(u).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }); }
    var rid = String(id || '').replace(/^film-/, '');
    // manifest의 {ref: '<다른 id>'} 항목은 그 자료의 그림 목록을 함께 읽는다
    function man(mid, depth) {
      return get('img/research/' + encodeURIComponent(mid) + '/manifest.json').then(function (j) {
        var arr = (Array.isArray(j) ? j : (j && j.images) || []).filter(Boolean);
        // "exclude": true 그림(저작권 불명·저해상도·부적절)은 고를 수 없게 뺀다
        var own = arr.filter(function (m) { return m.file && !(m.exclude === true || String(m.exclude) === 'true'); }).map(function (m) { return Object.assign({ _dir: mid }, m); });
        var refs = depth > 0 ? arr.filter(function (m) { return m.ref; }).map(function (m) { return man(String(m.ref), depth - 1); }) : [];
        return Promise.all(refs).then(function (more) { return own.concat.apply(own, more); });
      });
    }
    var enc = encodeURIComponent(id);
    return Promise.all([man(rid, 1), get('img/generated/' + enc + '.json'), get('img/maps/' + enc + '/maps.json'), get('img/graphics/' + enc + '/manifest.json')]).then(function (res) {
      var list = [];
      (res[0] || []).forEach(function (m) {
        if (!m || !m.file) return;
        var author = String(m.author || '').split('\n')[0].trim();
        // "related": true = 사건 현장이 아닌 관련 사진(같은 시기·부대·장비) — 캡션에 그대로 밝힌다
        var rel = m.related === true || String(m.related) === 'true' ? '관련 사진: ' : '';
        list.push({ label: (rel ? '관련 사진: ' : '사진: ') + (String(m.description || m.title || m.file).split(/ \/ 원 설명|\n/)[0]).slice(0, 60), image: { src: 'img/research/' + m._dir + '/' + m.file, caption: rel + String(m.description || m.title || '').split(/ \/ 원 설명|\n/)[0].slice(0, 70), credit: [author, m.license].filter(Boolean).join(' · '), alt: m.title || '', kind: m.kind || 'photo' } });
      });
      var g = res[1] || {};
      [['map', '위치도'], ['timeline', '연표'], ['forces', '전력 막대 도표']].forEach(function (k) {
        var x = g[k[0]]; if (!x) return;
        list.push({ label: '생성 그림: ' + k[1], image: { src: x.file, width: x.width, height: x.height, caption: x.caption, credit: x.credit, alt: x.caption, kind: 'generated-' + k[0] } });
      });
      var mp = res[2];
      if (mp && Array.isArray(mp.stages)) {
        var short = function (t) { var x = String(t || '').replace(/\s*[(（][^)）]*[)）]?/g, '').replace(/\s+/g, ' ').trim(); return x.length > 34 ? x.slice(0, 33).replace(/[\s,·]+$/, '') + '…' : x; };
        mp.stages.forEach(function (st) {
          if (!st || !st.file) return;
          var used = (mp.sources || []).filter(function (x) { return (st.sources || []).indexOf(x.id) >= 0; });
          if (!used.length) used = mp.sources || [];
          var by = used.length ? short(used[0].title) + (used.length > 1 ? ' 외 ' + (used.length - 1) + '건' : '') : '';
          list.push({ label: '전술지도: ' + st.n + '단계 — ' + String(st.title || '').slice(0, 50), image: {
            src: st.file, width: st.width, height: st.height,
            alt: mp.title + ' ' + st.n + '단계 — ' + st.title + '. ' + (st.caption || ''),
            caption: st.title ? mp.tierLabel + ' ' + st.n + '단계 — ' + st.title : mp.tierLabel,
            credit: [mp.tierLabel + '(자료로 그림)', by && (mp.tier === 'C' ? '근거: ' : '원본: ') + by, '고도: Mapzen Terrain Tiles'].filter(Boolean).join(' · '),
            kind: 'tactical-map' } });
        });
      }
      (Array.isArray(res[3]) ? res[3] : []).forEach(function (m) {
        if (!m || !m.file || m.kind === 'icon') return;
        var file = String(m.file).split('/').pop();
        var title = String(m.title || file);
        var cap = m.kind === 'illustration' ? '가상 상황 그림 — ' + title.replace(/^사례 토의\s*\d+\s*[—–:-]\s*/, '') : title;
        list.push({ label: '그래픽: ' + title.slice(0, 60), image: {
          src: 'img/graphics/' + id + '/' + file, caption: cap.slice(0, 80),
          credit: [String(m.author || '').split('\n')[0].trim(), String(m.license || '').split('\n')[0].trim()].filter(Boolean).join(' · '),
          alt: String(m.description || title), kind: 'graphic' } });
      });
      state.imageChoices = list;
      return list;
    });
  }

  var state = { deck: null, original: null, sel: 0, draft: null, proposal: null, presets: null, schema: null, sourceText: null, busy: false };
  var $ = function (id) { return document.getElementById(id); };

  // ------------------------------------------------------------ 공통
  function notice(msg, isErr) {
    var n = $('notice');
    if (!msg) { n.hidden = true; return; }
    n.hidden = false; n.textContent = msg; n.classList.toggle('err', !!isErr);
  }
  function status(msg, isErr) { var s = $('aiStatus'); s.textContent = msg || ''; s.classList.toggle('err', !!isErr); }
  function snapshot(d) { var c = C.clone(d); delete c.history; return c; }
  function stable(o) {
    if (Array.isArray(o)) return '[' + o.map(stable).join(',') + ']';
    if (o && typeof o === 'object') return '{' + Object.keys(o).sort().filter(function (k) { return o[k] !== undefined; }).map(function (k) { return JSON.stringify(k) + ':' + stable(o[k]); }).join(',') + '}';
    return JSON.stringify(o);
  }
  function curSlide() {
    if (state.proposal) return state.proposal.deck.slides[state.sel];
    return state.draft ? state.draft : state.deck.slides[state.sel];
  }
  function viewDeck() {
    // 미리보기에 쓸 덱: 수정안이 있으면 수정안, 아니면 (임시 편집을 반영한) 현재 덱
    if (state.proposal) return state.proposal.deck;
    if (!state.draft) return state.deck;
    var d = C.clone(state.deck);
    d.slides[state.sel] = state.draft;
    if (state.draftDeck) { d.title = state.draftDeck.title; d.subtitle = state.draftDeck.subtitle; }
    return d;
  }
  function save() { C.saveLocal(state.deck); }

  /** 변경 확정: history에 (kind, prompt, changeSummary, 이전 버전)을 쌓는다 */
  function commit(newDeck, entry) {
    var prev = snapshot(state.deck);
    var hist = (state.deck.history || []).concat([{ at: C.now(), kind: entry.kind, prompt: entry.prompt, changeSummary: entry.changeSummary, previous: prev }]);
    if (hist.length > HISTORY_MAX) hist = hist.slice(hist.length - HISTORY_MAX);
    newDeck.history = hist;
    newDeck.version = (state.deck.version || 1) + 1;
    newDeck.updatedAt = C.now();
    state.deck = R.normalizeDeck(newDeck);
    state.draft = null; state.draftDeck = null;
    if (state.sel >= state.deck.slides.length) state.sel = state.deck.slides.length - 1;
    save();
    renderAll();
  }
  function undo() {
    if (state.proposal) { cancelProposal(); return; }
    if (state.draft) { discardDraft(); return; }
    var h = state.deck.history || [];
    if (!h.length) { notice('되돌릴 변경이 없습니다.'); return; }
    var last = h[h.length - 1];
    var restored = R.normalizeDeck(last.previous);
    restored.history = h.slice(0, -1);
    state.deck = restored;
    if (state.sel >= state.deck.slides.length) state.sel = Math.max(0, state.deck.slides.length - 1);
    save();
    notice('되돌렸습니다: ' + (last.changeSummary || last.prompt));
    renderAll();
  }

  // ------------------------------------------------------------ 불러오기
  function loadPresets() {
    return fetch('data/prompt-presets.json').then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
  }
  function loadSchema() {
    return fetch('data/deck.schema.json').then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
  }
  function start() {
    var id = C.qs('id');
    Promise.all([C.fetchIndex(), loadPresets(), loadSchema(), C.applyTokens()]).then(function (res) {
      R.ensureStyles(document);
      var index = res[0]; state.presets = res[1]; state.schema = res[2];
      var sel = $('deckSelect');
      sel.innerHTML = '<option value="">자료 고르기…</option>' + (index.decks || []).map(function (d) {
        return '<option value="' + C.esc(d.id) + '">' + C.esc((d.kind === 'film' ? '[영화] ' : d.kind === 'hero' ? '[영웅] ' : '') + d.title) + '</option>';
      }).join('');
      sel.addEventListener('change', function () { if (sel.value) location.search = '?id=' + encodeURIComponent(sel.value); });
      if (!id && index.decks && index.decks.length) id = index.decks[0].id;
      if (!id) { notice('덱이 없습니다. 덱 JSON 불러오기를 쓰세요.'); return; }
      sel.value = id;
      return C.loadDeck(id).then(function (r) {
        setDeck(r.deck);
        if (r.fromLocal) notice('이 브라우저에 저장된 수정본(버전 ' + r.deck.version + ')을 불러왔습니다. 처음 원본이 필요하면 [원본으로]를 누르세요.');
      });
    }).catch(function (e) { notice(e.message, true); });
    bindEvents();
    C.wireFeedback($('likeBtn'), $('inquiryBtn'), function () { return state.deck ? state.deck.id : ''; });
  }
  function setDeck(deck) {
    state.deck = R.normalizeDeck(deck);
    state.sel = 0; state.draft = null; state.proposal = null; state.sourceText = null;
    document.title = state.deck.title + ' · 슬라이드 편집기';
    var url = new URL(location.href);
    if (url.searchParams.get('id') !== state.deck.id) { url.searchParams.set('id', state.deck.id); history.replaceState(null, '', url); }
    renderAll();
    loadImageChoices(state.deck.id).then(function () { renderForm(); });
  }

  // ------------------------------------------------------------ 그리기
  /** 덱 종류 표시: 전쟁영화 / 국내·국제 전투사 / 국내·해외 전쟁영웅(생존 인물 표시) */
  function kindLabel(d) {
    if (d.kind === 'film') return '전쟁영화';
    if (d.kind === 'hero') return ((d.scope === '국제' ? '해외' : (d.scope || '')) + ' 전쟁영웅').trim() + (d.living ? '(생존 인물)' : '');
    return ((d.scope || '') + ' 전투사').trim();
  }
  function renderAll() {
    var d = state.deck;
    $('deckTitle').textContent = d.title;
    $('deckMeta').textContent = kindLabel(d) + ' · ' + d.slides.length + '장 · 약 ' + Math.round(R.totalMinutes(d)) + '분';
    $('scriptLink').href = 'script.html?id=' + encodeURIComponent(d.id);
    $('undoBtn').disabled = !(d.history && d.history.length) && !state.draft && !state.proposal;
    renderThumbs();
    renderPreview();
    renderForm();
    renderPrompts();
    renderHistory();
    renderProposalBar();
  }
  function renderThumbs() {
    var d = viewDeck();
    var changed = state.proposal ? state.proposal.changed : null;
    $('thumbs').innerHTML = d.slides.map(function (s, i) {
      return '<li class="' + (changed && changed.has(i) ? 'changed' : '') + '"><button type="button" data-i="' + i + '" aria-current="' + (i === state.sel) + '" aria-label="' + (i + 1) + '번 장: ' + C.esc(s.title) + '">' +
        '<span class="num">' + (i + 1) + '</span><span class="min">' + ((s.script && s.script.minutes) || 0) + '분</span>' +
        R.renderSlideHtml(d, s, i, d.slides.length) + '</button></li>';
    }).join('');
  }
  function renderPreview() {
    var d = viewDeck();
    var i = Math.min(state.sel, d.slides.length - 1);
    var changed = state.proposal && state.proposal.changed.has(i);
    $('preview').innerHTML = d.slides.length ? R.renderSlideHtml(d, d.slides[i], i, d.slides.length, { edit: !state.proposal, changed: changed, showOverflow: true }) : '<p class="empty">장이 없습니다.</p>';
  }
  function renderProposalBar() {
    var p = state.proposal;
    $('proposalBar').hidden = !p;
    if (!p) return;
    var list = Array.from(p.changed).sort(function (a, b) { return a - b; }).map(function (i) { return i + 1; });
    $('proposalInfo').textContent = '— 바뀐 장: ' + (list.length ? list.join(', ') + '번' : '없음') + (p.removed ? ' / 장 수 ' + state.deck.slides.length + '→' + p.deck.slides.length : '');
    $('proposalSummary').textContent = p.summary || '';
  }

  // 직접 편집 폼
  function itemHtml(it, i, layout) {
    var subLabel = layout === 'quiz' ? '보기 (한 줄에 하나)' : '하위 항목 (한 줄에 하나)';
    return '<div class="item-box" data-item="' + i + '">' +
      '<div class="item-head"><span>항목 ' + (i + 1) + '</span><span class="ops">' +
      '<button type="button" data-op="up" title="위로">▲</button><button type="button" data-op="down" title="아래로">▼</button><button type="button" data-op="del" class="danger" title="항목 삭제">✕</button></span></div>' +
      '<label>머리말<input data-f="label" value="' + C.esc(it.label || '') + '"></label>' +
      '<label>본문<textarea data-f="text" rows="2">' + C.esc(it.text || '') + '</textarea></label>' +
      '<label>' + subLabel + '<textarea data-f="sub" rows="' + Math.max(1, (it.sub || []).length) + '">' + C.esc((it.sub || []).join('\n')) + '</textarea></label>' +
      (layout === 'quiz' || it.answer ? '<label>정답(슬라이드에는 숨김, 노트에 표시)<input data-f="answer" value="' + C.esc(it.answer || '') + '"></label>' : '') +
      '</div>';
  }
  function renderForm() {
    var s = curSlide();
    var empty = !s;
    document.querySelectorAll('#panel-content input, #panel-content textarea, #panel-content select, #panel-script input, #panel-script textarea').forEach(function (el) { el.disabled = empty || !!state.proposal; });
    if (empty) return;
    $('fLayout').innerHTML = R.LAYOUTS.map(function (l) { return '<option value="' + l + '"' + (l === s.layout ? ' selected' : '') + '>' + LAYOUT_NAMES[l] + '</option>'; }).join('');
    $('fTitle').value = s.title;
    var showDeck = s.layout === 'title';
    $('deckFields').hidden = !showDeck;
    var dd = state.draftDeck || state.deck;
    $('fDeckTitle').value = dd.title; $('fDeckSubtitle').value = dd.subtitle;
    var hasImg = IMAGE_LAYOUTS.indexOf(s.layout) >= 0 || !!(s.image && s.image.src);
    $('imageFields').hidden = !hasImg;
    var im = s.image || {};
    $('fImageSrc').value = im.src || ''; $('fImageCaption').value = im.caption || ''; $('fImageCredit').value = im.credit || '';
    $('fImagePick').innerHTML = '<option value="">— 고르기 —</option>' + (state.imageChoices || []).map(function (c, k) {
      return '<option value="' + k + '"' + (c.image.src === im.src ? ' selected' : '') + '>' + C.esc(c.label) + '</option>';
    }).join('');
    $('tableFields').hidden = s.layout !== 'table';
    $('fTable').value = tableToText(s.table);
    $('items').innerHTML = (s.body || []).map(function (it, i) { return itemHtml(it, i, s.layout); }).join('');
    $('items').querySelectorAll('input, textarea').forEach(function (el) { el.disabled = !!state.proposal; });
    $('fNotes').value = s.notes || '';
    $('sMinutes').value = s.script.minutes;
    $('sText').value = s.script.text;
    $('sCues').value = (s.script.cues || []).join('\n');
    $('sTransition').value = s.script.transition;
    $('totalMinutes').textContent = String(Math.round(R.totalMinutes(viewDeck()) * 10) / 10);
    updateDirty();
  }
  function updateDirty() {
    document.querySelectorAll('.dirty').forEach(function (el) { el.hidden = !state.draft; });
    $('undoBtn').disabled = !(state.deck.history && state.deck.history.length) && !state.draft && !state.proposal;
  }

  // 폼 → 임시 편집(draft)
  function ensureDraft() {
    if (!state.draft) { state.draft = C.clone(state.deck.slides[state.sel]); state.draftDeck = { title: state.deck.title, subtitle: state.deck.subtitle }; }
    return state.draft;
  }
  function readForm() {
    var s = ensureDraft();
    s.layout = $('fLayout').value;
    s.title = $('fTitle').value;
    s.notes = $('fNotes').value;
    s.body = Array.from($('items').querySelectorAll('.item-box')).map(function (box) {
      var get = function (f) { var el = box.querySelector('[data-f="' + f + '"]'); return el ? el.value : ''; };
      var it = { text: get('text') };
      if (get('label').trim()) it.label = get('label');
      var sub = get('sub').split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
      if (sub.length) it.sub = sub;
      if (get('answer').trim()) it.answer = get('answer');
      return it;
    });
    if (!$('imageFields').hidden) {
      var src = $('fImageSrc').value.trim();
      if (src) {
        var prev = s.image && s.image.src === src ? s.image : {};
        var pick = (state.imageChoices || []).filter(function (c) { return c.image.src === src; })[0];
        s.image = Object.assign({}, pick ? pick.image : {}, prev, { src: src, caption: $('fImageCaption').value, credit: $('fImageCredit').value });
        if (!s.image.width) delete s.image.width;
        if (!s.image.height) delete s.image.height;
      } else delete s.image;
    }
    if (s.layout === 'table') s.table = textToTable($('fTable').value);
    if (s.image && s.image.src && !s.image.width) probeImage(s.image);
    s.script = {
      text: $('sText').value,
      minutes: Math.max(0, parseFloat($('sMinutes').value) || 0),
      cues: $('sCues').value.split('\n').map(function (x) { return x.trim(); }).filter(Boolean),
      transition: $('sTransition').value
    };
    if (s.layout === 'title') state.draftDeck = { title: $('fDeckTitle').value, subtitle: $('fDeckSubtitle').value };
  }
  function onFormInput() {
    if (state.proposal) return;
    var layoutBefore = state.draft ? state.draft.layout : state.deck.slides[state.sel].layout;
    readForm();
    renderPreview();
    renderThumbsOne();
    $('totalMinutes').textContent = String(Math.round(R.totalMinutes(viewDeck()) * 10) / 10);
    if (state.draft.layout !== layoutBefore) renderForm();
    updateDirty();
  }
  function renderThumbsOne() {
    var li = $('thumbs').children[state.sel];
    if (!li) return;
    var d = viewDeck();
    var btn = li.querySelector('button');
    var old = btn.querySelector('.dr-slide');
    var tmp = document.createElement('div');
    tmp.innerHTML = R.renderSlideHtml(d, d.slides[state.sel], state.sel, d.slides.length);
    old.replaceWith(tmp.firstChild);
    btn.querySelector('.min').textContent = ((d.slides[state.sel].script && d.slides[state.sel].script.minutes) || 0) + '분';
  }
  function describeDraft(before, after) {
    var parts = [];
    if (before.title !== after.title || stable(before.body) !== stable(after.body) || before.layout !== after.layout || stable(before.table) !== stable(after.table)) parts.push('슬라이드 글');
    if (stable(before.image) !== stable(after.image)) parts.push('그림');
    if (before.notes !== after.notes) parts.push('노트');
    if (stable(before.script) !== stable(after.script)) parts.push('발표 대본');
    return parts;
  }
  function saveDraft() {
    if (!state.draft) return;
    var before = state.deck.slides[state.sel];
    var after = state.draft;
    var parts = describeDraft(before, after);
    var deckChanged = state.draftDeck && (state.draftDeck.title !== state.deck.title || state.draftDeck.subtitle !== state.deck.subtitle);
    if (!parts.length && !deckChanged) { state.draft = null; state.draftDeck = null; renderAll(); return; }
    var nd = C.clone(state.deck); delete nd.history;
    if (parts.indexOf('슬라이드 글') >= 0 || parts.indexOf('발표 대본') >= 0 || parts.indexOf('그림') >= 0) after.origin = 'instructor';
    nd.slides[state.sel] = after;
    if (deckChanged) { nd.title = state.draftDeck.title; nd.subtitle = state.draftDeck.subtitle; parts.push('덱 제목·부제'); }
    var n = state.sel + 1;
    commit(nd, { kind: 'direct', prompt: '(직접 편집) ' + n + '번 장', changeSummary: n + '번 장 \'' + after.title + '\' ' + parts.join('·') + ' 직접 수정' });
  }
  function discardDraft() { state.draft = null; state.draftDeck = null; renderAll(); }
  function flushDraft() { if (state.draft) saveDraft(); }

  // 장 구조 바꾸기
  function newSlide(layout) {
    var presets = state.presets || { byLayout: {} };
    var s = {
      layout: layout, title: '새 장', body: [{ text: '' }], notes: '',
      script: { text: '', minutes: 2, cues: [], transition: '' },
      prompts: C.clone((presets.byLayout || {})[layout] || []), origin: 'instructor'
    };
    if (layout === 'table') s.table = { columns: ['구분', '', ''], rows: [['', '', '']] };
    if (layout === 'case') s.body = [{ label: '상황', text: '' }, { text: '' }];
    return s;
  }
  function structural(fn, summary) {
    flushDraft();
    var nd = C.clone(state.deck); delete nd.history;
    var res = fn(nd.slides);
    if (res === false) return;
    if (typeof res === 'number') state.sel = res;
    commit(nd, { kind: 'direct', prompt: '(직접 편집) 장 구성', changeSummary: summary() });
  }

  // ------------------------------------------------------------ 프롬프트 목록
  function myPrompts() { try { return JSON.parse(C.storageGet(MY_PROMPTS) || '[]'); } catch (e) { return []; } }
  function setMyPrompts(list) { C.storageSet(MY_PROMPTS, JSON.stringify(list)); }
  function promptRow(p, i, scope) {
    return '<li data-scope="' + scope + '" data-i="' + i + '">' +
      '<button type="button" class="run" data-act="run" title="바로 실행">▶ ' + C.esc(p.label) + '</button>' +
      '<button type="button" data-act="load" title="문구를 고쳐서 실행">✎ 고쳐서 실행</button>' +
      '<button type="button" data-act="edit">수정</button>' +
      '<button type="button" data-act="del" class="danger">삭제</button>' +
      (scope !== 'my' ? '<button type="button" data-act="keep" title="내 프롬프트에 저장">☆ 내 프롬프트로</button>' : '') +
      '<span class="ptext">' + C.esc(p.text) + '</span></li>';
  }
  function renderPrompts() {
    var s = state.deck.slides[state.sel] || null;
    var sp = (s && s.prompts) || [];
    $('slidePrompts').innerHTML = sp.length ? sp.map(function (p, i) { return promptRow(p, i, 'slide'); }).join('') : '<li class="empty">추천 프롬프트가 없습니다. 아래에서 추가하세요.</li>';
    var dp = state.deck.deckPrompts || [];
    $('deckPrompts').innerHTML = dp.length ? dp.map(function (p, i) { return promptRow(p, i, 'deck'); }).join('') : '<li class="empty">없음</li>';
    var mp = myPrompts();
    $('myPrompts').innerHTML = mp.length ? mp.map(function (p, i) { return promptRow(p, i, 'my'); }).join('') : '<li class="empty">저장한 프롬프트가 없습니다.</li>';
  }
  function promptListFor(scope) {
    if (scope === 'my') return myPrompts();
    if (scope === 'deck') return state.deck.deckPrompts || [];
    return state.deck.slides[state.sel].prompts || [];
  }
  function updatePromptList(scope, mutate, summary) {
    if (scope === 'my') { var l = myPrompts(); mutate(l); setMyPrompts(l); renderPrompts(); return; }
    flushDraft();
    var nd = C.clone(state.deck); delete nd.history;
    var list = scope === 'deck' ? (nd.deckPrompts = nd.deckPrompts || []) : (nd.slides[state.sel].prompts = nd.slides[state.sel].prompts || []);
    mutate(list);
    commit(nd, { kind: 'direct', prompt: '(직접 편집) 프롬프트', changeSummary: summary });
  }
  function onPromptClick(ev) {
    var btn = ev.target.closest('button[data-act]');
    if (!btn) return;
    var li = btn.closest('li');
    var scope = li.dataset.scope, i = +li.dataset.i;
    var p = promptListFor(scope)[i];
    if (!p) return;
    var where = scope === 'deck' ? '덱 전체' : (state.sel + 1) + '번 장';
    switch (btn.dataset.act) {
      case 'run':
        $('target').value = scope === 'deck' ? 'deck' : 'slide';
        $('promptText').value = p.text;
        runClaude();
        break;
      case 'load':
        $('target').value = scope === 'deck' ? 'deck' : 'slide';
        $('promptText').value = p.text;
        $('promptText').focus();
        status('문구를 고친 뒤 [수정 요청 보내기]를 누르세요.');
        break;
      case 'del':
        if (!confirm('\'' + p.label + '\' 프롬프트를 삭제할까요?')) return;
        updatePromptList(scope, function (l) { l.splice(i, 1); }, where + ' 프롬프트 \'' + p.label + '\' 삭제');
        break;
      case 'keep': {
        var mp = myPrompts();
        if (!mp.some(function (x) { return x.text === p.text; })) { mp.push({ label: p.label, text: p.text }); setMyPrompts(mp); }
        renderPrompts();
        notice('\'' + p.label + '\'을(를) 내 프롬프트에 저장했습니다.');
        break;
      }
      case 'edit': {
        li.classList.add('editing');
        li.innerHTML = '<input data-e="label" value="' + C.esc(p.label) + '" aria-label="프롬프트 이름"><textarea data-e="text" rows="2" aria-label="프롬프트 문구">' + C.esc(p.text) + '</textarea>' +
          '<button type="button" data-act2="ok" class="primary">저장</button><button type="button" data-act2="cancel">취소</button>';
        li.querySelector('[data-act2="cancel"]').onclick = renderPrompts;
        li.querySelector('[data-act2="ok"]').onclick = function () {
          var nl = li.querySelector('[data-e="label"]').value.trim() || p.label;
          var nt = li.querySelector('[data-e="text"]').value.trim() || p.text;
          updatePromptList(scope, function (l) { l[i] = { label: nl, text: nt }; }, where + ' 프롬프트 \'' + p.label + '\' 수정');
        };
        break;
      }
    }
  }
  function addPrompt(scope) {
    var label = $('pLabel').value.trim(), text = $('pText').value.trim();
    if (!text) { notice('프롬프트 문구를 입력하세요.', true); return; }
    if (!label) label = text.slice(0, 12);
    var where = scope === 'deck' ? '덱 전체' : scope === 'my' ? '내 프롬프트' : (state.sel + 1) + '번 장';
    updatePromptList(scope, function (l) { l.push({ label: label, text: text }); }, where + '에 프롬프트 \'' + label + '\' 추가');
    $('pLabel').value = ''; $('pText').value = '';
    if (scope === 'my') notice('내 프롬프트에 저장했습니다.');
  }

  // ------------------------------------------------------------ 기록
  function renderHistory() {
    var h = state.deck.history || [];
    $('versionLabel').textContent = '버전 ' + state.deck.version;
    $('history').innerHTML = h.length ? h.slice().reverse().map(function (e) {
      var kind = e.kind === 'prompt' ? 'Claude' : e.kind === 'claude-code' ? 'Claude Code' : '직접';
      return '<li><div><b>[' + kind + ']</b> ' + C.esc(e.changeSummary || '') + '</div>' +
        (e.kind === 'prompt' ? '<div class="when">요청: ' + C.esc(e.prompt) + '</div>' : '') +
        '<div class="when">' + C.esc(new Date(e.at).toLocaleString('ko-KR')) + '</div></li>';
    }).join('') : '<li class="empty">아직 변경이 없습니다.</li>';
  }

  // ------------------------------------------------------------ Claude 호출
  function llmSchema() {
    var defs = C.clone((state.schema && state.schema.$defs) || {});
    delete defs.historyEntry;
    (function strip(o) {
      if (!o || typeof o !== 'object') return;
      ['minimum', 'maximum', 'minLength', 'maxLength', 'minItems', 'maxItems', 'format', '$schema', '$id'].forEach(function (k) { delete o[k]; });
      Object.keys(o).forEach(function (k) { strip(o[k]); });
    })(defs);
    return {
      type: 'object', additionalProperties: false,
      required: ['changeSummary', 'title', 'subtitle', 'tags', 'deckPrompts', 'slides'],
      properties: {
        changeSummary: { type: 'string', description: '바꾼 내용 요약(한국어, 장 번호 포함)' },
        title: { type: 'string' }, subtitle: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        deckPrompts: { type: 'array', items: { $ref: '#/$defs/prompt' } },
        slides: { type: 'array', items: { $ref: '#/$defs/slide' } }
      },
      $defs: defs
    };
  }
  function loadSourceText() {
    if (state.sourceText != null) return Promise.resolve(state.sourceText);
    // 1) site/ 폴더만 배포했을 때: site/research/... 사본(npm run data가 복사)
    // 2) 저장소 루트를 웹으로 열었을 때: site/../research/... 원본
    function get(url) { return fetch(url).then(function (r) { return r.ok ? r.text() : null; }).then(function (t) { return t && !/^\s*<!doctype/i.test(t) ? t : null; }).catch(function () { return null; }); }
    return get(state.deck.source).then(function (t) { return t || get('../' + state.deck.source); })
      .then(function (t) { state.sourceText = t || ''; return state.sourceText; });
  }
  function systemPrompt(deckJson, source) {
    return [
      '당신은 한국군 정신전력교육 슬라이드를 고치는 편집자입니다. 교관의 요청에 맞춰 아래 덱 JSON을 고쳐 덱 전체를 다시 돌려줍니다.',
      '규칙:',
      '1. 요청한 부분만 바꾸고, 나머지 장·필드는 글자 하나 바꾸지 말고 그대로 둡니다. 장 순서도 요청이 없으면 그대로 둡니다.',
      '2. 원본 자료(research)에 없는 사실·수치·인물·인용을 새로 만들지 않습니다. 쉬운 말로 바꾸기·줄이기·순서 바꾸기·질문 만들기는 괜찮습니다. 원본의 검증 흔적([확인 필요…]·[원문 대조 필요]·(검색 요약)·(단서)·문장 끝 출처 괄호)은 슬라이드 본문·대본에 쓰지 않고 notes에만 둡니다. 확인되지 않은 내용을 확정된 사실처럼 쓰지도 않습니다.',
      '2-1. 원본의 <!-- 교관용 --> … <!-- /교관용 --> 블록 안 내용(피교육생이 몰라도 되는 개인 신상·출처 논쟁·지엽적 세부)은 슬라이드 본문·대본·인용·퀴즈·토의에 넣지 않습니다. 교관이 직접 요청하면 해당 장 notes 끝의 [교관 참고]에만 둡니다.',
      '3. 교관이 요청 문장 안에서 직접 준 내용(우리 부대 사례 등)은 반영하되, 그 내용이 들어간 장의 origin을 "instructor"로 표시합니다. 그 밖에 내용을 바꾼 장도 origin을 "instructor"로 둡니다. 바꾸지 않은 장의 origin은 그대로 둡니다.',
      '4. 바꾼 내용을 changeSummary에 한국어로 짧게 요약합니다(장 번호 포함).',
      '5. 장마다 script(구어체 발표 대본: text, minutes, cues, transition)를 유지합니다. 글을 바꾼 장은 대본도 맞게 고치고, 장을 줄이거나 늘리면 각 장 minutes와 연결 멘트(transition)를 맞춥니다. 시간 요청이 없으면 덱 합계는 약 50분입니다.',
      '6. 장마다 prompts(추천 수정 프롬프트 3~5개)와 deckPrompts는 요청이 없으면 그대로 둡니다. 새 장에는 성격에 맞는 prompts를 3개 넣습니다.',
      '7. 퀴즈 정답은 body 항목의 answer에 둡니다(슬라이드에는 숨겨지고 노트에 들어갑니다). 슬라이드 글은 짧게, 자세한 설명은 notes와 script에 둡니다.',
      '8. 장의 image(그림 경로·캡션·출처)와 table(표)은 요청이 없으면 그대로 둡니다. 그림 경로를 새로 지어내지 않습니다(덱에 이미 있는 경로만 옮기거나 뺄 수 있음). 그림을 쓰는 장의 출처 표기(credit)와 마지막 \'이미지 출처\' 장은 지우지 않습니다. table의 칸 글은 원본 자료의 표에 있는 사실만 씁니다.'
    ].concat(state.deck.kind === 'hero' ? [
      '9. 전쟁영웅 덱입니다. 인물의 말(인용)은 원본 \'남긴 말\' 절에 출처와 함께 있는 것만 쓰고, 말이나 대사를 새로 만들지 않습니다. role이 briefing인 장(교관 참고·발표용 아님, 0분)은 요청이 없으면 그대로 둡니다.'
    ] : []).concat(state.deck.living ? [
      '10. 이 덱의 인물은 생존 인물(living: true)입니다. 공개된 공적 행적만 다루고, 가족·건강·주소·근황 등 사생활을 새로 넣거나 추측하지 않습니다.'
    ] : []).concat([
      '',
      '<current_deck>', deckJson, '</current_deck>',
      '',
      '<research_source path="' + state.deck.source + '">',
      source || '(원본 파일을 불러오지 못했습니다. 각 장의 notes와 script에 원본 문장이 들어 있으니 그것만 사실의 근거로 씁니다.)',
      '</research_source>'
    ]).join('\n');
  }
  function loadSdk() {
    return import(ANTHROPIC_SDK_URL).then(function (m) { return m.default || m.Anthropic; });
  }
  function apiKey() {
    var k = $('apiKey').value.trim();
    if (k && $('rememberKey').checked) C.storageSet(KEY_STORE, k);
    return k;
  }
  function runClaude() {
    if (state.busy) return;
    var text = $('promptText').value.trim();
    if (!text) { status('요청 문장을 입력하세요.', true); return; }
    var key = apiKey();
    if (!key) {
      $('keyBox').open = true;
      status('API 키가 없습니다. [API 키 설정]에 본인 키를 넣거나, 왼쪽 [슬라이드 글]·[발표 대본]에서 직접 고치세요.', true);
      return;
    }
    flushDraft();
    var target = $('target').value;
    var s = state.deck.slides[state.sel];
    var scopeLine = target === 'deck' ? '[요청 범위: 덱 전체]' : '[요청 범위: ' + (state.sel + 1) + '번 장 "' + s.title + '" (다른 장은 요청이 명시적으로 언급할 때만 바꿈)]';
    var userMsg = scopeLine + '\n' + text;
    var deckJson = JSON.stringify(snapshot(state.deck));
    state.busy = true; $('runPrompt').disabled = true;
    status('Claude에게 보내는 중…');
    var received = 0;
    Promise.all([loadSdk(), loadSourceText()]).then(function (res) {
      var Anthropic = res[0];
      var client = new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true });
      var stream = client.beta.messages.stream({
        model: MODEL,
        max_tokens: 64000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        thinking: { type: 'adaptive' },
        output_config: { effort: 'medium', format: { type: 'json_schema', schema: llmSchema() } },
        system: systemPrompt(deckJson, res[1]),
        messages: [{ role: 'user', content: userMsg }]
      });
      stream.on('text', function (delta) { received += delta.length; status('수정안을 받는 중… (' + received.toLocaleString() + '자)'); });
      return stream.finalMessage();
    }).then(function (msg) {
      if (msg.stop_reason === 'refusal') throw new Error('Claude가 이 요청을 처리하지 않았습니다(안전 정책에 따른 거절). 요청 문장을 바꾸거나 직접 편집을 쓰세요.');
      if (msg.stop_reason === 'max_tokens') throw new Error('응답이 너무 길어 중간에 끊겼습니다. 요청 범위를 줄여 다시 시도하세요.');
      var out = msg.content.filter(function (b) { return b.type === 'text'; }).map(function (b) { return b.text; }).join('');
      var parsed;
      try { parsed = JSON.parse(out); } catch (e) { throw new Error('응답을 덱 JSON으로 읽지 못했습니다.'); }
      makeProposal(parsed, text);
      status('수정안이 도착했습니다. 바뀐 장(노란 테두리)을 확인하고 [적용] 또는 [취소]를 누르세요.');
    }).catch(function (e) {
      var m = e && e.message ? e.message : String(e);
      if (/Failed to fetch|NetworkError|import/i.test(m)) m += '\n(외부 접속이 막혀 있을 수 있습니다. 직접 편집 모드를 쓰세요.)';
      if (e && e.status === 401) m = 'API 키가 올바르지 않습니다(401).';
      status('오류: ' + m, true);
    }).finally(function () { state.busy = false; $('runPrompt').disabled = false; });
  }
  /** API 응답(JSON) → 수정안. 테스트에서도 이 함수를 쓴다. */
  function makeProposal(parsed, promptText) {
    if (!parsed || !Array.isArray(parsed.slides)) throw new Error('응답에 slides가 없습니다.');
    var nd = snapshot(state.deck);
    nd.title = parsed.title || nd.title;
    nd.subtitle = parsed.subtitle != null ? parsed.subtitle : nd.subtitle;
    nd.tags = Array.isArray(parsed.tags) ? parsed.tags : nd.tags;
    nd.deckPrompts = Array.isArray(parsed.deckPrompts) ? parsed.deckPrompts : nd.deckPrompts;
    nd.slides = parsed.slides;
    nd = R.normalizeDeck(nd);
    nd.slides.forEach(function (s, i) { var old = state.deck.slides[i]; if (old && !s.role && old.role) s.role = old.role; });
    var changed = new Set();
    nd.slides.forEach(function (s, i) {
      var old = state.deck.slides[i];
      if (!old || stable(s) !== stable(old)) changed.add(i);
    });
    state.proposal = { deck: nd, changed: changed, summary: parsed.changeSummary || '', prompt: promptText, removed: nd.slides.length !== state.deck.slides.length };
    var first = Array.from(changed).sort(function (a, b) { return a - b; })[0];
    if (first != null) state.sel = Math.min(first, nd.slides.length - 1);
    renderAll();
  }
  function applyProposal() {
    var p = state.proposal;
    if (!p) return;
    state.proposal = null;
    var nd = C.clone(p.deck);
    commit(nd, { kind: 'prompt', prompt: p.prompt, changeSummary: p.summary || 'Claude 수정 적용' });
    status('적용했습니다. 되돌리려면 [되돌리기]를 누르세요.');
  }
  function cancelProposal() {
    state.proposal = null;
    if (state.sel >= state.deck.slides.length) state.sel = state.deck.slides.length - 1;
    status('수정안을 취소했습니다.');
    renderAll();
  }

  // ------------------------------------------------------------ 내보내기·불러오기
  function loadPptxGen() {
    if (window.PptxGenJS) return Promise.resolve(window.PptxGenJS);
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = PPTXGENJS_URL;
      s.onload = function () { window.PptxGenJS ? resolve(window.PptxGenJS) : reject(new Error('PptxGenJS를 찾지 못했습니다.')); };
      s.onerror = function () { reject(new Error('PPTX 라이브러리를 불러오지 못했습니다(인터넷 연결 필요). 저장소의 site/slides/' + state.deck.id + '.pptx를 쓰거나, 덱 JSON을 내려받아 npm run slides로 만드세요.')); };
      document.head.appendChild(s);
    });
  }
  function exportPptx() {
    flushDraft();
    var btn = $('exportPptx');
    btn.disabled = true;
    Promise.all([loadPptxGen(), imagesAsData(state.deck)]).then(function (res) {
      var PptxGenJS = res[0], data = res[1];
      var pptx = new PptxGenJS();
      // 그림은 미리 읽어 data URL로 넣는다(파일이 없으면 자리표시로 그린다)
      R.renderPptx(pptx, state.deck, { resolveImage: function (src) { return data[src] ? { data: data[src] } : null; } });
      // 글꼴이 없는 PC에서 맑은 고딕으로 대체되도록 글꼴 정보를 고쳐서 내려받는다(JSZip은 pptxgen.bundle.js에 들어 있음).
      if (!window.JSZip) return pptx.writeFile({ fileName: state.deck.id + '.pptx' });
      return R.writePptx(pptx, window.JSZip, 'blob').then(function (blob) { C.download(state.deck.id + '.pptx', blob, blob.type); });
    }).then(function () { notice('PPTX를 내려받았습니다(대본은 슬라이드 노트에 들어 있습니다). 발표 PC에 나눔스퀘어 네오 글꼴이 없으면 맑은 고딕으로 보이니 [글꼴 받기]로 설치하세요.'); })
      .catch(function (e) { notice(e.message, true); })
      .finally(function () { btn.disabled = false; });
  }
  /** 덱에 쓰인 그림 → {src: dataURL} (못 읽은 그림은 빠짐) */
  function imagesAsData(deck) {
    // 장 그림뿐 아니라 렌더러가 그리는 그림(장 구분 아이콘 등)도 모두 읽는다
    var srcs = R.imageSources ? R.imageSources(deck) : [];
    (deck.slides || []).forEach(function (sl) { if (sl.image && sl.image.src && srcs.indexOf(sl.image.src) < 0) srcs.push(sl.image.src); });
    var out = {};
    return Promise.all(srcs.map(function (src) {
      return fetch(src).then(function (r) { if (!r.ok) throw new Error(); return r.blob(); }).then(function (b) {
        // 서버가 그림 형식을 잘못 알려 줘도 확장자로 형식을 정한다(PPTX 안 파일 확장자가 여기서 정해짐)
        var ext = (String(src).match(/\.(png|jpe?g|gif|webp|svg)(?:[?#]|$)/i) || [, 'png'])[1].toLowerCase().replace('jpg', 'jpeg');
        return new Promise(function (ok) { var fr = new FileReader(); fr.onload = function () { out[src] = String(fr.result).replace(/^data:[^;,]*/, 'data:image/' + (ext === 'svg' ? 'svg+xml' : ext)); ok(); }; fr.onerror = function () { ok(); }; fr.readAsDataURL(b); });
      }).catch(function () { /* 없는 그림 */ });
    })).then(function () { return out; });
  }
  function exportJson() {
    flushDraft();
    C.download(state.deck.id + '.json', JSON.stringify(state.deck, null, 2), 'application/json');
  }
  function importJson(file) {
    var fr = new FileReader();
    fr.onload = function () {
      try {
        var d = JSON.parse(fr.result);
        if (!d || !Array.isArray(d.slides) || !d.id) throw new Error('덱 JSON 형식이 아닙니다(id, slides 필요).');
        var nd = R.normalizeDeck(d);
        C.saveLocal(nd);
        setDeck(nd);
        $('deckSelect').value = nd.id;
        notice('덱 JSON을 불러왔습니다: ' + nd.title + ' (버전 ' + nd.version + ', 기록 ' + nd.history.length + '건)');
      } catch (e) { notice('불러오기 실패: ' + e.message, true); }
    };
    fr.readAsText(file);
  }
  function resetDeck() {
    if (!confirm('이 브라우저에 저장된 수정본과 변경 기록을 지우고 원본을 다시 불러올까요? (먼저 덱 JSON을 내려받아 두면 다시 불러올 수 있습니다)')) return;
    C.clearLocal(state.deck.id);
    C.fetchDeck(state.deck.id).then(function (d) { setDeck(d); notice('원본을 다시 불러왔습니다.'); }).catch(function (e) { notice(e.message, true); });
  }

  // ------------------------------------------------------------ 이벤트
  function selectSlide(i) {
    if (i === state.sel) return;
    flushDraft();
    state.sel = i;
    renderAll();
  }
  function showTab(name) {
    ['content', 'script', 'prompts'].forEach(function (t) {
      $('tab-' + t).setAttribute('aria-selected', String(t === name));
      $('panel-' + t).hidden = t !== name;
    });
  }
  function bindEvents() {
    $('thumbs').addEventListener('click', function (e) { var b = e.target.closest('button[data-i]'); if (b) selectSlide(+b.dataset.i); });
    $('preview').addEventListener('click', function (e) {
      var t = e.target.closest('[data-ref]');
      if (!t || state.proposal) return;
      showTab('content');
      var ref = t.dataset.ref;
      if (ref === 'title') { $('fTitle').focus(); return; }
      if (ref === 'subtitle') { $('fDeckSubtitle').focus(); return; }
      if (ref === 'image') { if (!$('imageFields').hidden) $('fImageSrc').focus(); return; }
      if (/^table\./.test(ref)) { $('fTable').focus(); return; }
      var p = e.target.closest('[data-item]');
      var idx = p ? +p.dataset.item : +(ref.split('.')[1] || 0);
      var box = $('items').querySelector('.item-box[data-item="' + idx + '"]');
      if (box) {
        document.querySelectorAll('.item-box.focus').forEach(function (b) { b.classList.remove('focus'); });
        box.classList.add('focus');
        box.querySelector('[data-f="text"]').focus();
        box.scrollIntoView({ block: 'nearest' });
      }
    });
    ['content', 'script', 'prompts'].forEach(function (t) { $('tab-' + t).addEventListener('click', function () { showTab(t); }); });
    $('fImagePick').addEventListener('change', function (e) {
      e.stopPropagation();
      var c = (state.imageChoices || [])[+this.value];
      if (!c || this.value === '') return;
      $('fImageSrc').value = c.image.src; $('fImageCaption').value = c.image.caption || ''; $('fImageCredit').value = c.image.credit || '';
      var d = ensureDraft(); d.image = C.clone(c.image);
      onFormInput();
    });
    ['panel-content', 'panel-script'].forEach(function (id) {
      $(id).addEventListener('input', onFormInput);
      $(id).addEventListener('change', function (e) { if (e.target.id === 'fLayout') onFormInput(); });
    });
    $('items').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-op]');
      if (!b) return;
      readForm();
      var i = +b.closest('.item-box').dataset.item;
      var body = state.draft.body;
      if (b.dataset.op === 'del') body.splice(i, 1);
      if (b.dataset.op === 'up' && i > 0) body.splice(i - 1, 0, body.splice(i, 1)[0]);
      if (b.dataset.op === 'down' && i < body.length - 1) body.splice(i + 1, 0, body.splice(i, 1)[0]);
      renderForm(); renderPreview(); renderThumbsOne();
    });
    $('addItem').addEventListener('click', function () { readForm(); state.draft.body.push({ text: '' }); renderForm(); renderPreview(); });
    document.querySelectorAll('.saveDraft').forEach(function (b) { b.addEventListener('click', saveDraft); });
    document.querySelectorAll('.discardDraft').forEach(function (b) { b.addEventListener('click', discardDraft); });

    $('newLayout').innerHTML = R.LAYOUTS.filter(function (l) { return l !== 'title'; }).map(function (l) { return '<option value="' + l + '">' + LAYOUT_NAMES[l] + '</option>'; }).join('');
    $('newLayout').value = 'bullets';
    $('addSlide').addEventListener('click', function () {
      var layout = $('newLayout').value;
      structural(function (sl) { sl.splice(state.sel + 1, 0, newSlide(layout)); return state.sel + 1; },
        function () { return (state.sel + 1) + '번에 새 장(' + LAYOUT_NAMES[layout] + ') 추가'; });
    });
    $('dupSlide').addEventListener('click', function () {
      var n = state.sel + 1;
      structural(function (sl) { var c = C.clone(sl[state.sel]); c.origin = 'instructor'; sl.splice(state.sel + 1, 0, c); return state.sel + 1; },
        function () { return n + '번 장 복제'; });
    });
    $('delSlide').addEventListener('click', function () {
      var s = state.deck.slides[state.sel];
      if (state.deck.slides.length <= 1 || !confirm((state.sel + 1) + '번 장 \'' + s.title + '\'을(를) 삭제할까요? ([되돌리기]로 복구할 수 있습니다)')) return;
      var n = state.sel + 1;
      structural(function (sl) { sl.splice(state.sel, 1); return Math.max(0, state.sel - 1); }, function () { return n + '번 장 \'' + s.title + '\' 삭제'; });
    });
    $('upSlide').addEventListener('click', function () {
      if (state.sel === 0) return;
      var n = state.sel + 1;
      structural(function (sl) { sl.splice(state.sel - 1, 0, sl.splice(state.sel, 1)[0]); return state.sel - 1; }, function () { return n + '번 장을 위로 이동'; });
    });
    $('downSlide').addEventListener('click', function () {
      if (state.sel >= state.deck.slides.length - 1) return;
      var n = state.sel + 1;
      structural(function (sl) { sl.splice(state.sel + 1, 0, sl.splice(state.sel, 1)[0]); return state.sel + 1; }, function () { return n + '번 장을 아래로 이동'; });
    });

    ['slidePrompts', 'deckPrompts', 'myPrompts'].forEach(function (id) { $(id).addEventListener('click', onPromptClick); });
    $('pAddSlide').addEventListener('click', function () { addPrompt('slide'); });
    $('pAddDeck').addEventListener('click', function () { addPrompt('deck'); });
    $('pAddMy').addEventListener('click', function () { addPrompt('my'); });
    $('exportMy').addEventListener('click', function () {
      C.download('my-prompts.json', JSON.stringify({ type: 'deck-editor-my-prompts', version: 1, prompts: myPrompts() }, null, 2), 'application/json');
    });
    $('importMy').addEventListener('change', function (e) {
      var f = e.target.files[0]; if (!f) return;
      var fr = new FileReader();
      fr.onload = function () {
        try {
          var d = JSON.parse(fr.result);
          var list = Array.isArray(d) ? d : d.prompts;
          if (!Array.isArray(list)) throw new Error('prompts 목록이 없습니다.');
          var mp = myPrompts(), added = 0;
          list.forEach(function (p) {
            if (p && p.text && !mp.some(function (x) { return x.text === p.text; })) { mp.push({ label: String(p.label || p.text.slice(0, 12)), text: String(p.text) }); added++; }
          });
          setMyPrompts(mp); renderPrompts();
          notice('내 프롬프트 ' + added + '개를 가져왔습니다.');
        } catch (err) { notice('가져오기 실패: ' + err.message, true); }
        e.target.value = '';
      };
      fr.readAsText(f);
    });

    $('runPrompt').addEventListener('click', runClaude);
    $('applyProposal').addEventListener('click', applyProposal);
    $('cancelProposal').addEventListener('click', cancelProposal);
    $('undoBtn').addEventListener('click', undo);
    $('exportPptx').addEventListener('click', exportPptx);
    $('exportJson').addEventListener('click', exportJson);
    $('importJson').addEventListener('change', function (e) { if (e.target.files[0]) importJson(e.target.files[0]); e.target.value = ''; });
    $('resetBtn').addEventListener('click', resetDeck);
    var saved = C.storageGet(KEY_STORE);
    if (saved) $('apiKey').value = saved;
    $('rememberKey').addEventListener('change', function () { if (!$('rememberKey').checked) C.storageDel(KEY_STORE); });
    $('clearKey').addEventListener('click', function () { C.storageDel(KEY_STORE); $('apiKey').value = ''; status('API 키를 지웠습니다.'); });
    document.addEventListener('keydown', function (e) {
      var inField = /INPUT|TEXTAREA|SELECT/.test((e.target || {}).tagName || '');
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !inField) { e.preventDefault(); undo(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveDraft(); }
    });
    window.addEventListener('beforeunload', function (e) { if (state.draft) { e.preventDefault(); e.returnValue = ''; } });
  }

  // 점검(테스트)용 연결 — 화면 기능과 같은 함수
  window.DeckEditor = { state: state, makeProposal: makeProposal, applyProposal: applyProposal, cancelProposal: cancelProposal, undo: undo, urls: { pptx: PPTXGENJS_URL, sdk: ANTHROPIC_SDK_URL } };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
