/*
 * deck-render.js — 덱 JSON 하나로 PPTX와 웹 미리보기를 같은 디자인으로 그리는 공통 렌더러.
 *
 * Node(tools/build-slides.mjs)와 브라우저(site/editor.html, site/script.html)가 같이 쓴다.
 *   - Node:    const DeckRender = require('../site/js/deck-render.js')
 *   - 브라우저: <script src="js/deck-render.js"></script>  → window.DeckRender
 *
 * 구조: layoutSlide()가 장 하나를 "도형 목록"(사각형·원·선·글 상자, 단위 인치)으로 바꾸고,
 *       renderPptx()는 그 목록을 PptxGenJS 호출로, renderSlideHtml()은 절대 위치 HTML로 옮긴다.
 *       글자 크기는 countLines·fitSize 함수가 상자 크기에 맞춰 고른다(넘침 방지).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DeckRender = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------------------------------------------------------------- 공통 디자인 규칙
  var W = 13.333, H = 7.5;               // 16:9 (LAYOUT_WIDE), 인치
  var PT_PER_IN = 72;
  /*
   * 글꼴(docs/DESIGN_REFERENCES.md '디자인 결정' > 글꼴)
   *   - 나눔스퀘어 네오(NAVER, SIL OFL 1.1) 한 가족만 쓴다: 본문 Regular, 굵게 Bold,
   *     장 제목·표지 제목·핵심 문구(화면당 1~2곳, 24pt 이상) ExtraBold.
   *   - 이 글꼴은 Windows에서 굵기마다 다른 글꼴 이름("NanumSquare Neo Regular"·"… Bold"·"… ExtraBold")으로 설치된다.
   *     PPTX에는 굵기별 이름을 적고, 굵은 글은 bold도 켜 둔다(설치된 PC에서는 글꼴 자체가 굵어 덧칠하지 않고,
   *     없는 PC에서는 맑은 고딕 굵게로 보인다).
   *   - PPTX는 받는 PC에 글꼴이 없을 수 있다. 글꼴 이름 옆에 맑은 고딕의 PANOSE·한글 문자 집합을 적어 두어
   *     (fixPptxFonts) PowerPoint가 없는 글꼴을 맑은 고딕으로 대체하게 하고, 테마 글꼴도 맑은 고딕으로 둔다.
   *     교육장 PC에는 저장소 fonts/ 폴더의 글꼴을 설치하면 디자인 그대로 보인다.
   *   - 한자는 이 글꼴에 없어 시스템 글꼴(맑은 고딕 등)로 보인다.
   */
  var FONT = 'NanumSquare Neo Regular';          // PPTX 본문
  var FONT_BOLD = 'NanumSquare Neo Bold';        // PPTX 굵은 글
  var FONT_DISPLAY = 'NanumSquare Neo ExtraBold'; // PPTX 제목·핵심 문구
  var FONT_FALLBACK = 'Malgun Gothic';   // 글꼴이 없을 때 대체(테마 글꼴)
  var DISPLAY_MIN = 24;
  var DISPLAY_MAX_CHARS = 50;            // 핵심 문구로 제목 굵기(ExtraBold)를 쓰는 최대 글자 수. 이보다 작게 줄여야 들어가는 글은 굵게(Bold)로 쓴다(디자인 결정: 표어 28px 이상)
  var CSS_FONT = "'NanumSquare Neo',-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Malgun Gothic','맑은 고딕','Noto Sans KR','Noto Sans CJK KR',sans-serif";
  var CSS_DISPLAY = "'NanumSquare Neo','Apple SD Gothic Neo','Malgun Gothic','맑은 고딕',sans-serif";
  var LINE = 1.15;                       // PPTX 줄 간격 배수(나눔스퀘어 네오는 기본 줄 높이가 1.1em으로 낮아, 1.15배로 미리보기 1.3과 비슷하게 맞춘다)
  var LH_EST = 1.42;                     // 넘침 계산용 줄 높이(글자 크기 대비, 여유 포함)
  var INSET = 0.08;                      // 글 상자 안쪽 여백(인치)

  var BRANCH_COLORS = {
    '육군': '4B5E2A',   // 올리브
    '해군': '1F3A68',   // 네이비
    '공군': '22638F',   // 스카이 블루(짙게)
    '해병대': '9A1B1F', // 해병 레드
    '합동': '4A4A6E'    // 합동·연합: 슬레이트 퍼플
  };
  var BASE = { ink: '1F2328', muted: '5B6470', line: 'C9CED6', bg: 'FFFFFF' };

  /*
   * 디자인 설정 한 곳. site/css/tokens.css(디자인 리서치 결과)가 있으면 그 CSS 변수로 덮어쓴다.
   *   - 브라우저: DeckRender.configureFromCss() — 문서에 불러온 tokens.css의 :root 변수를 읽는다.
   *   - Node:     tools/build-slides.mjs가 tokens.css 글을 읽어 DeckRender.configureFromVars()에 넘긴다.
   * 읽는 변수(먼저 찾은 것): 군별 색 --branch-army|--color-army|--army (navy·airforce·marines·joint 동일),
   *   글자색 --color-text|--text|--ink, 보조 글자색 --color-text-muted|--text-muted|--muted,
   *   선 --color-border|--border|--line, 글꼴 --font-slide|--font-sans|--font-body|--font-family.
   */
  var VAR_NAMES = {
    '육군': ['--branch-army', '--color-army', '--army', '--color-branch-army'],
    '해군': ['--branch-navy', '--color-navy', '--navy', '--color-branch-navy'],
    '공군': ['--branch-airforce', '--branch-air-force', '--color-airforce', '--color-air-force', '--airforce', '--color-branch-airforce'],
    '해병대': ['--branch-marines', '--branch-marine', '--color-marines', '--color-marine', '--marines', '--color-branch-marines'],
    '합동': ['--branch-joint', '--color-joint', '--joint', '--color-branch-joint'],
    ink: ['--color-text', '--text', '--ink', '--color-ink', '--fg'],
    muted: ['--color-text-secondary', '--color-text-muted', '--text-muted', '--muted', '--color-muted'],
    line: ['--color-border', '--border', '--line', '--color-line'],
    font: ['--font-slide', '--font-sans', '--font-body', '--font-family', '--font-base'],
    display: ['--font-display']
  };
  function toHex(v) {
    if (!v) return null;
    v = String(v).trim();
    var m = v.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (m) { var h = m[1]; if (h.length === 3) h = h.split('').map(function (c) { return c + c; }).join(''); return h.toUpperCase(); }
    m = v.match(/^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i);
    if (m) return ((1 << 24) + (+m[1] << 16) + (+m[2] << 8) + +m[3]).toString(16).slice(1).toUpperCase();
    return null;
  }
  /** get(name) → CSS 변수 값(문자열) 또는 빈 값. 찾은 변수만 반영한다. */
  function configureFromVars(get) {
    var applied = {};
    function first(names) { for (var i = 0; i < names.length; i++) { var v = get(names[i]); if (v && String(v).trim()) return String(v).trim(); } return null; }
    Object.keys(BRANCH_COLORS).forEach(function (k) { var hx = toHex(first(VAR_NAMES[k])); if (hx) { BRANCH_COLORS[k] = hx; applied[k] = hx; } });
    ['ink', 'muted', 'line'].forEach(function (k) { var hx = toHex(first(VAR_NAMES[k])); if (hx) { BASE[k] = hx; applied[k] = hx; } });
    var f = first(VAR_NAMES.font);
    if (f) { CSS_FONT = f + ', ' + CSS_FONT; applied.cssFont = f; }
    var df = first(VAR_NAMES.display);
    if (df && !/var\(/.test(df)) { CSS_DISPLAY = df + ', ' + CSS_DISPLAY; applied.cssDisplay = df; }
    // PPTX는 받는 PC에 글꼴이 없을 수 있어 맑은 고딕을 기본으로 두고, --font-pptx(또는 --font-slide)가 있을 때만 바꾼다.
    var pf = first(['--font-pptx', '--font-slide']);
    if (pf) { FONT = pf.split(',')[0].trim().replace(/^["']|["']$/g, ''); applied.font = FONT; }
    return applied;
  }
  function configureFromCss(el) {
    if (typeof getComputedStyle === 'undefined') return {};
    var cs = getComputedStyle(el || document.documentElement);
    return configureFromVars(function (n) { return cs.getPropertyValue(n); });
  }
  /** tokens.css 글에서 :root 변수 표 만들기(Node용) */
  function parseCssVars(cssText) {
    var map = {};
    String(cssText).replace(/\/\*[\s\S]*?\*\//g, '').replace(/:root[^{]*\{([^}]*)\}/g, function (m, body) {
      body.replace(/(--[\w-]+)\s*:\s*([^;]+);/g, function (mm, k, v) { if (!(k in map)) map[k] = v.trim(); });
    });
    // var(--x) 한 단계 풀기
    Object.keys(map).forEach(function (k) { map[k] = map[k].replace(/var\((--[\w-]+)\)/g, function (m, r) { return map[r] || m; }); });
    return map;
  }

  var LAYOUTS = ['title', 'agenda', 'text', 'bullets', 'timeline', 'two-column', 'quote', 'person', 'lesson', 'discussion', 'quiz', 'sources',
    'objectives', 'image-full', 'image-side', 'map', 'chart', 'table', 'case', 'credits', 'map-full'];
  /* 그림이 들어가는 레이아웃. slide.image = {src, width, height, caption, credit, alt}
   *   src: site/ 기준 상대 경로(예: img/research/<id>/01.jpg, img/generated/<id>-map.png).
   *   width·height: 원본 픽셀 크기(비율 유지 배치에 쓴다). 없으면 4:3으로 본다. */
  var IMAGE_LAYOUTS = ['image-full', 'image-side', 'map', 'chart', 'map-full'];
  /* 장 구분 아이콘: 이 역할의 장은 제목 왼쪽에 강조색 사각형 + 흰 아이콘(img/icons/<이름>.png, npm run graphics가 만든다).
   * deck.noIcons가 true면 그리지 않는다. */
  var ICON_ROLES = { quiz: 'quiz', discussion: 'discussion', lesson: 'lesson', 'case': 'case' };
  var ICON_DIR = 'img/icons/';
  /* 글 위주 장에 그림이 붙으면(그래픽 slot: 사례 토의 상황 그림·교훈·퀴즈·토의 등) 오른쪽 칸에 그림을 두고 글은 남은 폭에 맞춘다 */
  var ASIDE_LAYOUTS = ['case', 'lesson', 'quiz', 'discussion'];
  var ASIDE_W = 4.5;
  /* 전술지도·자체 제작 가로 그림(16:9)은 image-side에서 그림 칸을 넓힌다(지도 글자가 읽히게) */
  function wideSide(img) { return !!img && (img.kind === 'tactical-map' || img.kind === 'graphic') && (+img.width || 4) / (+img.height || 3) >= 1.5; }

  function branchKey(deck) {
    var b = (deck && deck.branch) || [];
    if (b.length === 1 && BRANCH_COLORS[b[0]]) return b[0];
    return '합동';
  }
  function mix(hex, withHex, t) {
    var a = parseInt(hex, 16), b = parseInt(withHex, 16);
    var r = Math.round(((a >> 16) & 255) * (1 - t) + ((b >> 16) & 255) * t);
    var g = Math.round(((a >> 8) & 255) * (1 - t) + ((b >> 8) & 255) * t);
    var bl = Math.round((a & 255) * (1 - t) + (b & 255) * t);
    return ((1 << 24) + (r << 16) + (g << 8) + bl).toString(16).slice(1).toUpperCase();
  }
  function theme(deck) {
    var key = branchKey(deck);
    var accent = BRANCH_COLORS[key];
    var b = (deck && deck.branch) || [];
    return {
      key: key, accent: accent,
      // 표지 군 표시: 군이 하나면 그 이름(경찰 등 군별 색이 없는 소속도 이름은 그대로, 색은 합동), 여럿이면 '합동'
      label: b.length === 1 && b[0] ? String(b[0]) : key,
      accentSoft: mix(accent, 'FFFFFF', 0.9),
      accentMid: mix(accent, 'FFFFFF', 0.55),
      ink: BASE.ink, muted: BASE.muted, line: BASE.line, bg: BASE.bg,
      panel: 'F4F5F7'
    };
  }

  // ---------------------------------------------------------------- 글 넘침 추정
  function charEm(ch) {
    var c = ch.codePointAt(0);
    if (c === 32 || c === 9) return 0.3;
    if ((c >= 0xAC00 && c <= 0xD7A3) || (c >= 0x1100 && c <= 0x11FF) || (c >= 0x3130 && c <= 0x318F) ||
        (c >= 0x4E00 && c <= 0x9FFF) || (c >= 0x3000 && c <= 0x303F) || (c >= 0xFF00 && c <= 0xFFEF) ||
        (c >= 0x2460 && c <= 0x24FF) || (c >= 0x3200 && c <= 0x32FF)) return 1.0;
    if (c >= 0x0370 && c <= 0x03FF) return 0.62;           // 그리스 문자
    // 나눔스퀘어 네오 실측(Regular~ExtraBold): 대문자 0.71~0.73, 숫자 0.67~0.68, 소문자 0.57~0.60, 한글 0.95
    if (/[A-Z#%&@]/.test(ch)) return 0.74;
    if (/[0-9]/.test(ch)) return 0.69;
    if (/[a-z]/.test(ch)) return 0.6;
    if ('.,:;\'"!|()[]·-/'.indexOf(ch) >= 0) return 0.36;
    return 0.7;
  }
  function textEm(s) { var w = 0; for (var ch of String(s)) w += charEm(ch); return w; }

  /** 글 s를 size(pt)로 widthIn(인치) 폭에 넣었을 때 줄 수(낱말 단위 줄바꿈, 긴 낱말은 글자 단위). */
  function countLines(s, size, widthIn) {
    var maxEm = Math.max(1, widthIn * PT_PER_IN / size);
    var total = 0;
    String(s).split('\n').forEach(function (hard) {
      var words = hard.split(/(\s+)/).filter(function (x) { return x.length; });
      var line = 0, lines = 1;
      words.forEach(function (wd) {
        var w = textEm(wd);
        var isSpace = /^\s+$/.test(wd);
        if (isSpace) { if (line > 0) line += w; return; }
        if (line + w <= maxEm) { line += w; return; }
        if (line > 0) { lines++; line = 0; }
        while (w > maxEm) { lines++; w -= maxEm; }
        line = w;
      });
      total += lines;
    });
    return total;
  }
  function paraText(p) { return p.runs.map(function (r) { return r.text; }).join(''); }
  /** 문단 목록의 높이(인치). */
  function parasHeight(paras, size, widthIn) {
    var h = 0;
    paras.forEach(function (p, i) {
      var s = size * (p.rel || 1);
      var indent = (p.bullet ? 0.28 : 0) + (p.indent || 0) * 0.32;
      var lines = countLines(paraText(p), s, widthIn - indent);
      h += lines * s * LH_EST / PT_PER_IN;
      if (i > 0) h += (p.spaceBefore || 0) / PT_PER_IN;
    });
    return h;
  }
  /** 상자(w×h)에 들어가는 가장 큰 글자 크기. */
  function fitSize(paras, w, h, maxSize, minSize) {
    var iw = w - 2 * INSET, ih = h - 2 * INSET;
    for (var s = maxSize; s >= minSize; s -= 0.5) {
      if (parasHeight(paras, s, iw) <= ih) return { size: s, overflow: false };
    }
    return { size: minSize, overflow: parasHeight(paras, minSize, iw) > ih };
  }

  /**
   * 제목·핵심 문구용 맞춤: 제목 굵기(ExtraBold)로 maxSize→DISPLAY_MIN 사이에서 맞으면 그 크기,
   * 그보다 줄여야 하면 굵게(Bold, minSize까지)로 바꾼다. → {size, display, overflow}
   */
  function displayFit(text, w, h, maxSize, minSize) {
    if (/[\u3400-\u9fff]/.test(text)) { var g = fitSize([para([run(text)])], w, h, Math.min(DISPLAY_MIN, maxSize), minSize); return { size: g.size, display: false, overflow: g.overflow }; }
    var ps = [para([run(text)])];
    // ExtraBold는 Regular보다 글자 폭이 조금 넓어(라틴·숫자 약 3%) 추정 폭보다 여유를 둔다
    var f = fitSize(ps, w * 0.92, h, maxSize, Math.min(DISPLAY_MIN, maxSize));
    if (!f.overflow) return { size: f.size, display: true, overflow: false };
    f = fitSize(ps, w, h, Math.min(DISPLAY_MIN, maxSize), minSize);
    return { size: f.size, display: false, overflow: f.overflow };
  }
  /** displayFit 결과에 맞는 글자 모양(run 옵션) */
  function dispRun(fit, o) { return Object.assign(fit.display ? { display: true } : { bold: true }, o || {}); }

  // ---------------------------------------------------------------- 도형 만들기 도우미
  function rect(x, y, w, h, fill, opt) { return Object.assign({ kind: 'rect', x: x, y: y, w: w, h: h, fill: fill }, opt || {}); }
  function ellipse(x, y, w, h, fill) { return { kind: 'ellipse', x: x, y: y, w: w, h: h, fill: fill }; }
  function line(x, y, w, color, width) { return { kind: 'line', x: x, y: y, w: w, h: 0, color: color, width: width || 0.75 }; }
  function textBox(x, y, w, h, paras, o) {
    return Object.assign({ kind: 'text', x: x, y: y, w: w, h: h, paras: paras, size: 18, color: BASE.ink, align: 'left', valign: 'top' }, o || {});
  }
  function picture(x, y, w, h, img) { return { kind: 'image', x: x, y: y, w: w, h: h, src: img.src, alt: img.alt || img.caption || '' }; }
  /** 상자(x,y,w,h) 안에 비율을 지켜 가운데 맞춤(잘라 내지 않음) */
  function fitImage(img, x, y, w, h, alignTop) {
    var iw = +img.width || 4, ih = +img.height || 3;
    var r = Math.min(w / iw, h / ih);
    var dw = iw * r, dh = ih * r;
    return { x: x + (w - dw) / 2, y: alignTop ? y : y + (h - dh) / 2, w: dw, h: dh };
  }
  function run(text, o) { return Object.assign({ text: String(text == null ? '' : text) }, o || {}); }
  function para(runs, o) { return Object.assign({ runs: runs }, o || {}); }

  /** 핵심 문구(lead 표시 run)가 DISPLAY_MIN 이상으로 맞으면 제목 굵기(ExtraBold)로 바꾼다(화면당 1곳). */
  function useDisplay(ps, size) {
    ps.forEach(function (p) {
      p.runs.forEach(function (r) {
        if (!r.lead) return;
        delete r.lead;
        // 짧은 핵심 문구만(긴 문장은 굵게(Bold)가 더 읽기 쉽다). 한자가 들어 있으면(글꼴에 없어 다른 글꼴로 섞여 보임) 쓰지 않는다.
        if (size * (p.rel || 1) >= DISPLAY_MIN && String(r.text).length <= DISPLAY_MAX_CHARS && !/[\u3400-\u9fff]/.test(r.text)) { r.display = true; r.bold = false; }
      });
    });
  }

  function itemRuns(it, th, sep) {
    var runs = [];
    if (it.label) runs.push(run(it.label + (it.text ? (sep == null ? ': ' : sep) : ''), { bold: true, color: th.accent }));
    if (it.text) runs.push(run(it.text));
    return runs.length ? runs : [run('')];
  }

  var CONTENT = { x: 0.6, y: 1.42, w: W - 1.2, h: 5.38 };

  function master(deck, slide, idx, total, th, out) {
    out.push(rect(0, 0, W, H, th.bg));
    out.push(rect(0, 0, W, 0.09, th.accent));
    var icon = deck && !deck.noIcons && ICON_ROLES[slide.role];
    var tx = 0.8;
    if (icon) {
      out.push(rect(0.6, 0.39, 0.68, 0.68, th.accent, { radius: 0.1 }));
      out.push({ kind: 'image', x: 0.7, y: 0.49, w: 0.48, h: 0.48, src: ICON_DIR + icon + '.png', alt: '', role: 'icon' });
      tx = 1.46;
    } else out.push(rect(0.6, 0.42, 0.09, 0.62, th.accent));
    var tf = displayFit(slide.title || '', W - 0.8 - tx, 0.86, 30, 18);
    out.push(textBox(tx, 0.3, W - 0.8 - tx, 0.86, [para([run(slide.title || '', dispRun(tf))])],
      { size: tf.size, valign: 'middle', ref: 'title', overflow: tf.overflow, role: 'title' }));
    out.push(line(0.6, 1.2, W - 1.2, th.line, 0.75));
    out.push(line(0.6, 6.98, W - 1.2, th.line, 0.5));
    var foot = (deck.title || '') + '  |  정신전력교육  ·  출처는 마지막 장';
    out.push(textBox(0.6, 7.0, 8.6, 0.38, [para([run(foot)])], { size: 10, color: th.muted, valign: 'middle', role: 'footer' }));
    if (slide.origin === 'instructor') {
      out.push(rect(9.35, 7.07, 1.35, 0.26, th.accentSoft, { radius: 0.06 }));
      out.push(textBox(9.35, 7.02, 1.35, 0.36, [para([run('교관 수정', { bold: true, color: th.accent })])], { size: 9, align: 'center', valign: 'middle', role: 'footer' }));
    }
    // 교관 참고 장(발표용 아님): 아래쪽에 표시하고, PPTX에서는 슬라이드 쇼에서 숨긴다(renderPptx)
    if (slide.role === 'briefing') {
      var bx = slide.origin === 'instructor' ? 7.45 : 9.35;
      out.push(rect(bx, 7.07, 1.8, 0.26, 'FDECC8', { radius: 0.06 }));
      out.push(textBox(bx, 7.02, 1.8, 0.36, [para([run('교관 참고 · 발표용 아님', { bold: true, color: '7A4B00' })])], { size: 9, align: 'center', valign: 'middle', role: 'footer' }));
    }
    out.push(textBox(W - 2.1, 7.0, 1.5, 0.38, [para([run((idx + 1) + ' / ' + total)])], { size: 10, color: th.muted, align: 'right', valign: 'middle', role: 'footer' }));
  }

  /** 바로 앞 장들이 같은 제목의 같은 레이아웃(예: '퀴즈 (1/2)' → '퀴즈 (2/2)')이면 그 항목 수만큼 번호를 이어서 매긴다 */
  function seriesOffset(deck, slide, idx) {
    var base = function (t) { return String(t || '').replace(/\s*\(\d+\/\d+\)\s*$/, ''); };
    var offset = 0;
    for (var j = idx - 1; j >= 0 && deck && deck.slides && deck.slides[j] && deck.slides[j].layout === slide.layout && base(deck.slides[j].title) === base(slide.title); j--) offset += (deck.slides[j].body || []).length;
    return offset;
  }

  // 세로로 쌓는 카드(전개·교훈·인물·토의·퀴즈)
  function cards(items, th, out, opts) {
    var area = opts.area || CONTENT;
    var n = items.length || 1;
    var gap = n > 5 ? 0.08 : 0.14;
    var pad = 0.1;
    var markW = opts.marker === 'none' ? 0.16 : 0.62;
    var textW = area.w - markW - 0.12;
    var parasList = items.map(function (it, i) { return opts.parasFor(it, i); });
    function totalH(s) {
      return parasList.reduce(function (acc, ps) {
        return acc + Math.max(opts.marker === 'none' ? 0.3 : 0.56, parasHeight(ps, s, textW - 2 * INSET) + 2 * INSET + 2 * pad);
      }, 0) + gap * (n - 1);
    }
    var size = opts.min, overflow = true;
    for (var s = opts.max; s >= opts.min; s -= 0.5) { if (totalH(s) <= area.h) { size = s; overflow = false; break; } }
    var y = area.y;
    // 카드가 영역의 85%도 안 차면 세로 가운데에 둔다(opts.center)
    if (opts.center && !overflow && totalH(size) < area.h * 0.85) y = area.y + (area.h - totalH(size)) / 2;
    items.forEach(function (it, i) {
      var ps = parasList[i];
      var ch = Math.max(opts.marker === 'none' ? 0.3 : 0.56, parasHeight(ps, size, textW - 2 * INSET) + 2 * INSET + 2 * pad);
      out.push(rect(area.x, y, area.w, ch, i % 2 ? 'F7F8FA' : th.accentSoft, { radius: 0.05 }));
      if (opts.marker === 'none') {
        out.push(rect(area.x, y, 0.08, ch, th.accent));
      } else {
        var d = 0.46;
        out.push(ellipse(area.x + 0.1, y + Math.min(pad + 0.02, (ch - d) / 2), d, d, th.accent));
        out.push(textBox(area.x + 0.1, y + Math.min(pad + 0.02, (ch - d) / 2), d, d,
          [para([run(opts.markerText(it, i), { bold: true, color: 'FFFFFF' })])],
          { size: String(opts.markerText(it, i)).length > 1 ? 10.5 : 14, align: 'center', valign: 'middle', role: 'marker' }));
      }
      out.push(textBox(area.x + markW, y + pad, textW, ch - 2 * pad, ps,
        { size: size, valign: 'middle', ref: 'body.' + (i + (opts.refBase || 0)), overflow: overflow }));
      y += ch + gap;
    });
  }

  function bulletParas(items, th, o) {
    var ps = [];
    items.forEach(function (it, i) {
      ps.push(para(itemRuns(it, th), { bullet: o && o.numbered ? false : true, spaceBefore: i ? 9 : 0, item: i }));
      (it.sub || []).forEach(function (sb) { ps.push(para([run(sb)], { bullet: true, indent: 1, rel: 0.88, spaceBefore: 3, item: i })); });
    });
    return ps;
  }

  /** 그림 + 아래 짧은 출처 줄. 그림이 없으면 회색 자리표시. */
  function imageBlock(img, area, th, out, o) {
    o = o || {};
    var credH = o.credH == null ? 0.3 : o.credH;
    img = img || {};
    // 캡션을 본문에 따로 보여 주는 레이아웃(image-full)은 아래 줄에 출처만 쓴다
    var credit = (o.noCaption ? [img.credit] : [img.caption, img.credit]).filter(Boolean).join('  ·  ');
    // 출처 줄이 한 줄(최소 7pt)에 안 들어가면 그림 높이를 조금 줄여 두 줄 자리를 만든다
    if (credit && credH) {
      var cwGuess = o.align === 'center' ? area.w : Math.min(area.w, 6);
      if (fitSize([para([run(credit)])], cwGuess, credH, 9.5, 7).overflow) {
        var extra = 0.2;
        area = { x: area.x, y: area.y, w: area.w, h: area.h - extra };
        credH += extra;
      }
    }
    var box = { x: area.x, y: area.y, w: area.w, h: Math.max(0.5, area.h) };
    if (img.src) {
      var f = fitImage(img, box.x, box.y, box.w, box.h, o.alignTop);
      out.push(picture(f.x, f.y, f.w, f.h, img));
      box = f;
    } else {
      out.push(rect(box.x, box.y, box.w, box.h, 'EEF0F3', { radius: 0.06 }));
      out.push(textBox(box.x, box.y, box.w, box.h, [para([run('그림 없음 — 편집기에서 그림 경로를 넣으세요', { color: th.muted })])], { size: 12, align: 'center', valign: 'middle', role: 'placeholder' }));
    }
    if (credit && credH) {
      var cw = o.align === 'center' ? area.w : Math.max(box.w, Math.min(area.w, 6));
      var cx = o.align === 'center' ? area.x + (area.w - cw) / 2 : (o.align === 'right' ? area.x + area.w - cw : box.x);
      var ps = [para([run(credit, { color: th.muted })])];
      var cf = fitSize(ps, cw, credH, 9.5, 7);
      out.push(textBox(cx, box.y + box.h + 0.02, cw, credH, ps, { size: cf.size, valign: 'top', align: o.align === 'center' ? 'center' : 'left', role: 'credit', ref: 'image', overflow: cf.overflow }));
    }
    return box;
  }
  /** 그림 한쪽 + 글 한쪽(image-side, map) */
  function sideLayout(slide, th, out, o) {
    var gap = 0.35, credH = 0.32;
    var iw = o.imageW, tw = CONTENT.w - iw - gap;
    var ix = o.imageLeft ? CONTENT.x : CONTENT.x + tw + gap;
    var tx = o.imageLeft ? CONTENT.x + iw + gap : CONTENT.x;
    imageBlock(slide.image, { x: ix, y: CONTENT.y, w: iw, h: CONTENT.h - credH }, th, out, { credH: credH, alignTop: false, align: 'left' });
    var items = slide.body || [];
    var ps = [];
    items.forEach(function (it, i) {
      if (it.label) ps.push(para([run(it.label, { bold: true, color: th.accent })], { rel: 1.02, spaceBefore: i ? 12 : 0, item: i }));
      if (it.text) ps.push(para([run(it.text)], { spaceBefore: it.label ? 3 : (i ? 12 : 0), item: i }));
      (it.sub || []).forEach(function (sb) { ps.push(para([run(sb)], { bullet: true, rel: 0.92, spaceBefore: 4, item: i })); });
    });
    if (!ps.length) return;
    var f = fitSize(ps, tw - 0.3, CONTENT.h - 0.24, 22, 11);
    out.push(rect(tx, CONTENT.y, tw, CONTENT.h, th.accentSoft, { radius: 0.06 }));
    out.push(textBox(tx + 0.15, CONTENT.y + 0.12, tw - 0.3, CONTENT.h - 0.24, ps, { size: f.size, valign: 'middle', ref: 'body.0', overflow: f.overflow }));
  }

  // ---------------------------------------------------------------- 레이아웃
  var LAYOUT_FNS = {
    title: function (deck, slide, idx, total, th, out) {
      out.push(rect(0, 0, W, H, th.accent));
      out.push(rect(0, H - 0.5, W, 0.5, mix(th.accent, '000000', 0.25)));
      out.push(rect(0.9, 2.05, 1.2, 0.07, 'FFFFFF'));
      var kicker = '정신전력교육  ·  ' + (deck.kind === 'film' ? '전쟁영화로 배우는 역사' : deck.kind === 'hero' ? ((deck.scope === '국제' ? '해외' : (deck.scope || '')) + ' 전쟁영웅').trim() : ((deck.scope || '') + ' 전투사').trim());
      // 표지 그림(전쟁영웅 초상 등): 오른쪽에 비율을 지켜 넣고, 글은 왼쪽 폭으로 줄인다
      var img = slide.image && slide.image.src ? slide.image : null;
      var tw = img ? W - 1.8 - 3.7 - 0.4 : W - 1.8;
      if (img) {
        var pb = { x: W - 0.9 - 3.7, y: 1.25, w: 3.7, h: 4.72 };
        var f = fitImage(img, pb.x, pb.y, pb.w, pb.h);
        out.push(rect(f.x - 0.06, f.y - 0.06, f.w + 0.12, f.h + 0.12, 'FFFFFF', { radius: 0.04 }));
        out.push(picture(f.x, f.y, f.w, f.h, img));
        if (img.credit) {
          var cps = [para([run(img.credit, { color: 'E8EBF0' })], { align: 'center' })];
          var cfit = fitSize(cps, pb.w + 0.3, 0.42, 9, 7);
          out.push(textBox(pb.x - 0.15, f.y + f.h + 0.1, pb.w + 0.3, 0.42, cps, { size: cfit.size, valign: 'top', align: 'center', role: 'credit', ref: 'image', overflow: cfit.overflow }));
        }
      }
      out.push(textBox(0.9, 1.25, Math.min(9, tw), 0.6, [para([run(kicker, { bold: true, color: mix(th.accent, 'FFFFFF', 0.75) })])], { size: 16, valign: 'bottom' }));
      out.push(rect(W - 2.4, 0.55, 1.5, 0.46, mix(th.accent, 'FFFFFF', 0.18), { radius: 0.08 }));
      out.push(textBox(W - 2.4, 0.55, 1.5, 0.46, [para([run(th.label || th.key, { bold: true, color: 'FFFFFF' })])], { size: 14, align: 'center', valign: 'middle' }));
      var t = slide.title || deck.title || '';
      var tf = displayFit(t, tw, 1.5, 54, 28);
      out.push(textBox(0.9, 2.25, tw, 1.5, [para([run(t, dispRun(tf, { color: 'FFFFFF' }))])], { size: tf.size, valign: 'top', ref: 'title', overflow: tf.overflow, role: 'title' }));
      var sub = (slide.body && slide.body.length && slide.body[0].label === '부제') ? slide.body[0].text : (deck.subtitle || '');
      var sf = fitSize([para([run(sub)])], tw, 0.9, 22, 14);
      out.push(textBox(0.9, 3.85, tw, 0.9, [para([run(sub, { color: 'E8EBF0' })])], { size: sf.size, ref: 'subtitle', overflow: sf.overflow }));
      var rest = (slide.body || []).filter(function (it) { return it.label !== '부제'; });
      if (rest.length) {
        var ps = rest.map(function (it) { return para(itemRuns(it, { accent: 'FFFFFF' })); });
        ps.forEach(function (p) { p.runs.forEach(function (r) { r.color = r.color || 'E8EBF0'; }); });
        var bf = fitSize(ps, tw, 1.2, 16, 11);
        out.push(textBox(0.9, 4.8, tw, 1.2, ps, { size: bf.size, ref: 'body.0', overflow: bf.overflow }));
      }
      var tags = (deck.tags || []).join('   ');
      var tg = fitSize([para([run(tags)])], tw, 0.7, 14, 9);
      out.push(textBox(0.9, 6.15, tw, 0.7, [para([run(tags, { color: 'F0F2F5' })])], { size: tg.size, valign: 'bottom', role: 'tags', overflow: tg.overflow }));
      out.push(textBox(0.9, H - 0.5, W - 1.8, 0.5, [para([run('출처는 마지막 장에 있습니다', { color: 'D5DAE1' })])], { size: 10, valign: 'middle', role: 'footer' }));
    },

    text: function (deck, slide, idx, total, th, out) {
      master(deck, slide, idx, total, th, out);
      var items = slide.body || [];
      var a = { x: CONTENT.x + 0.4, y: CONTENT.y + 0.2, w: CONTENT.w - 0.8, h: CONTENT.h - 0.4 };
      out.push(rect(CONTENT.x, CONTENT.y, CONTENT.w, CONTENT.h, th.accentSoft, { radius: 0.08 }));
      var ps = [];
      items.forEach(function (it, i) {
        var lead = i === 0;
        if (it.label) ps.push(para([run(it.label, { bold: true, color: th.accent })], { rel: lead ? 0.6 : 0.62, spaceBefore: i ? 18 : 0, item: i, align: lead ? 'center' : 'left' }));
        ps.push(para([run(it.text || '', { bold: lead, lead: lead })], { rel: lead ? 1 : 0.62, spaceBefore: it.label ? 4 : (i ? 14 : 0), item: i, align: lead ? 'center' : 'left' }));
        (it.sub || []).forEach(function (sb) { ps.push(para([run(sb)], { bullet: true, rel: 0.56, spaceBefore: 3, item: i })); });
      });
      var f = fitSize(ps, a.w, a.h, 34, 14);
      useDisplay(ps, f.size);
      out.push(textBox(a.x, a.y, a.w, a.h, ps, { size: f.size, valign: 'middle', ref: 'body.0', overflow: f.overflow }));
    },

    agenda: function (deck, slide, idx, total, th, out) {
      master(deck, slide, idx, total, th, out);
      cards(slide.body || [], th, out, {
        max: 22, min: 12, marker: 'num', markerText: function (it, i) { return String(i + 1); },
        parasFor: function (it) { return [para(itemRuns(it, th, '  —  '))]; }
      });
    },

    bullets: function (deck, slide, idx, total, th, out) {
      master(deck, slide, idx, total, th, out);
      var ps = bulletParas(slide.body || [], th);
      var f = fitSize(ps, CONTENT.w, CONTENT.h, 24, 12);
      out.push(textBox(CONTENT.x, CONTENT.y, CONTENT.w, CONTENT.h, ps, { size: f.size, valign: 'top', ref: 'body.0', overflow: f.overflow }));
    },

    timeline: function (deck, slide, idx, total, th, out) {
      master(deck, slide, idx, total, th, out);
      var items = slide.body || [];
      // 바로 앞 장이 같은 제목의 전개 장(예: '전개 (1/2)' → '전개 (2/2)')이면 번호를 이어서 매긴다
      var offset = seriesOffset(deck, slide, idx);
      out.push(rect(CONTENT.x + 0.31, CONTENT.y + 0.2, 0.03, CONTENT.h - 0.4, th.accentMid));
      cards(items, th, out, {
        max: 20, min: 11, marker: 'num', markerText: function (it, i) { return String(offset + i + 1); },
        parasFor: function (it) {
          var ps = [];
          if (it.label) ps.push(para([run(it.label, { bold: true, color: th.accent })]));
          ps.push(para([run(it.text || '')], { spaceBefore: it.label ? 2 : 0 }));
          return ps;
        }
      });
    },

    person: function (deck, slide, idx, total, th, out) {
      master(deck, slide, idx, total, th, out);
      var few = (slide.body || []).length <= 3;
      cards(slide.body || [], th, out, {
        max: few ? 24 : 20, min: 11, marker: 'none', center: true,
        parasFor: function (it) {
          var ps = [];
          if (it.label) ps.push(para([run(it.label, { bold: true, color: th.accent })], { rel: 1.08 }));
          ps.push(para([run(it.text || '')], { spaceBefore: it.label ? 3 : 0 }));
          return ps;
        }
      });
    },

    lesson: function (deck, slide, idx, total, th, out) {
      master(deck, slide, idx, total, th, out);
      cards(slide.body || [], th, out, {
        max: 22, min: 11, marker: 'num', markerText: function (it, i) { return String(i + 1); },
        parasFor: function (it) {
          var ps = [];
          if (it.label) ps.push(para([run(it.label, { bold: true, color: th.accent })], { rel: 1.05 }));
          ps.push(para([run(it.text || '')], { spaceBefore: it.label ? 3 : 0 }));
          return ps;
        }
      });
    },

    discussion: function (deck, slide, idx, total, th, out) {
      master(deck, slide, idx, total, th, out);
      cards(slide.body || [], th, out, {
        max: 24, min: 12, marker: 'num', markerText: function (it, i) { return 'Q' + (i + 1); },
        parasFor: function (it) { return [para(itemRuns(it, th, '  '))]; }
      });
    },

    quiz: function (deck, slide, idx, total, th, out) {
      master(deck, slide, idx, total, th, out);
      var qoff = seriesOffset(deck, slide, idx);
      cards(slide.body || [], th, out, {
        max: 22, min: 11, marker: 'num', markerText: function (it, i) { return String(qoff + i + 1); },
        parasFor: function (it) {
          var ps = [para([run(it.text || '', { bold: true })])];
          if (it.sub && it.sub.length) ps.push(para([run(it.sub.join('    '), { color: th.muted })], { rel: 0.9, spaceBefore: 4 }));
          return ps;
        }
      });
    },

    quote: function (deck, slide, idx, total, th, out) {
      master(deck, slide, idx, total, th, out);
      var items = slide.body || [];
      var q = items[0] || { text: '' };
      out.push(rect(CONTENT.x, CONTENT.y, CONTENT.w, CONTENT.h, th.accentSoft, { radius: 0.08 }));
      out.push(textBox(CONTENT.x + 0.3, CONTENT.y + 0.05, 1.4, 1.4, [para([run('\u201C', { bold: true, color: th.accentMid })])], { size: 60, role: 'marker' }));
      var ps = [para([run(q.text || '', { bold: true, lead: true })], { align: 'center' })];
      if (q.label) ps.push(para([run('— ' + q.label, { color: th.muted })], { rel: 0.55, spaceBefore: 16, align: 'center' }));
      items.slice(1).forEach(function (it, i) { ps.push(para(itemRuns(it, th), { rel: 0.5, spaceBefore: 10, item: i + 1 })); });
      var a = { x: CONTENT.x + 1.0, y: CONTENT.y + 0.5, w: CONTENT.w - 2.0, h: CONTENT.h - 1.0 };
      var f = fitSize(ps, a.w, a.h, 36, 14);
      useDisplay(ps, f.size);
      out.push(textBox(a.x, a.y, a.w, a.h, ps, { size: f.size, valign: 'middle', ref: 'body.0', overflow: f.overflow }));
    },

    'two-column': function (deck, slide, idx, total, th, out) {
      master(deck, slide, idx, total, th, out);
      var items = (slide.body || []).slice(0, 2);
      while (items.length < 2) items.push({ label: '', text: '' });
      var gap = 0.3, cw = (CONTENT.w - gap) / 2, headH = 0.58;
      var cols = items.map(function (it) {
        var ps = [];
        if (it.text) ps.push(para([run(it.text)], { spaceBefore: 0 }));
        (it.sub || []).forEach(function (sb, j) { ps.push(para([run(sb)], { bullet: true, spaceBefore: (j || it.text) ? 8 : 0 })); });
        if (!ps.length) ps.push(para([run('')]));
        return ps;
      });
      var bodyH = CONTENT.h - headH - 0.1;
      var size = Math.min(fitSize(cols[0], cw - 0.2, bodyH, 20, 11).size, fitSize(cols[1], cw - 0.2, bodyH, 20, 11).size);
      var overflow = cols.some(function (ps) { return parasHeight(ps, size, cw - 0.2 - 2 * INSET) > bodyH - 2 * INSET; });
      items.forEach(function (it, i) {
        var x = CONTENT.x + i * (cw + gap);
        out.push(rect(x, CONTENT.y, cw, CONTENT.h, i ? 'F7F8FA' : th.accentSoft, { radius: 0.06 }));
        out.push(rect(x, CONTENT.y, cw, headH, i ? th.muted : th.accent, { radius: 0.06 }));
        out.push(textBox(x + 0.1, CONTENT.y, cw - 0.2, headH, [para([run(it.label || '', { bold: true, color: 'FFFFFF' })])], { size: 17, valign: 'middle', ref: 'body.' + i }));
        out.push(textBox(x + 0.1, CONTENT.y + headH + 0.05, cw - 0.2, bodyH, cols[i], { size: size, valign: 'top', ref: 'body.' + i, overflow: overflow }));
      });
    },

    objectives: function (deck, slide, idx, total, th, out) {
      master(deck, slide, idx, total, th, out);
      cards(slide.body || [], th, out, {
        max: 24, min: 12, marker: 'num', markerText: function (it, i) { return String(i + 1); },
        parasFor: function (it) { return [para(itemRuns(it, th, '  '))]; }
      });
    },

    'image-full': function (deck, slide, idx, total, th, out) {
      master(deck, slide, idx, total, th, out);
      var items = slide.body || [];
      var capPs = items.map(function (it, i) { return para(itemRuns(it, th, '  '), { spaceBefore: i ? 4 : 0, item: i }); });
      var capH = capPs.length ? Math.min(1.1, 0.42 + 0.3 * (capPs.length - 1)) : 0;
      var credH = 0.3;
      var area = { x: CONTENT.x, y: CONTENT.y, w: CONTENT.w, h: CONTENT.h - capH - credH - (capH ? 0.08 : 0) };
      imageBlock(slide.image, area, th, out, { credH: credH, align: 'center', noCaption: capPs.length > 0 });
      if (capPs.length) {
        var f = fitSize(capPs, CONTENT.w, capH, 18, 10);
        out.push(textBox(CONTENT.x, CONTENT.y + CONTENT.h - capH, CONTENT.w, capH, capPs, { size: f.size, valign: 'middle', align: 'center', ref: 'body.0', overflow: f.overflow }));
      }
    },

    'image-side': function (deck, slide, idx, total, th, out) {
      master(deck, slide, idx, total, th, out);
      sideLayout(slide, th, out, { imageLeft: false, imageW: wideSide(slide.image) ? 7.3 : 5.9 });
    },

    // 전술지도 전체 화면: 지도 그림(16:9 — 제목·설명·범례·출처 띠가 그림 안에 있다)이 장을 꽉 채운다. 장 번호만 오른쪽 아래에 작게.
    'map-full': function (deck, slide, idx, total, th, out) {
      var img = slide.image || {};
      if (!img.src) {
        master(deck, slide, idx, total, th, out);
        out.push(rect(CONTENT.x, CONTENT.y, CONTENT.w, CONTENT.h, 'EEF0F3', { radius: 0.06 }));
        out.push(textBox(CONTENT.x, CONTENT.y, CONTENT.w, CONTENT.h, [para([run('지도 그림이 없습니다 — 그림을 고르십시오')])], { size: 16, color: th.muted, align: 'center', valign: 'middle', role: 'placeholder' }));
        return;
      }
      out.push(rect(0, 0, W, H, 'FFFFFF'));
      var f = fitImage(img, 0, 0, W, H);
      out.push(picture(f.x, f.y, f.w, f.h, img));
      out.push(textBox(W - 1.6, H - 0.4, 1.45, 0.38, [para([run((idx + 1) + ' / ' + total)])], { size: 9, color: th.muted, align: 'right', valign: 'middle', role: 'footer' }));
    },

    map: function (deck, slide, idx, total, th, out) {
      master(deck, slide, idx, total, th, out);
      sideLayout(slide, th, out, { imageLeft: true, imageW: 7.25 });
    },

    chart: function (deck, slide, idx, total, th, out) {
      master(deck, slide, idx, total, th, out);
      var img = slide.image || {};
      var ps = bulletParas(slide.body || [], th);
      var aspect = (+img.width || 16) / (+img.height || 9);
      var credH = 0.3;
      var textMin = ps.length ? 1.15 : 0;
      var imgH = Math.min(CONTENT.h - textMin - credH - (ps.length ? 0.12 : 0), CONTENT.w / aspect);
      var imgY = ps.length ? CONTENT.y : CONTENT.y + Math.max(0, (CONTENT.h - credH - imgH) / 2);
      imageBlock(img, { x: CONTENT.x, y: imgY, w: CONTENT.w, h: imgH }, th, out, { credH: credH, align: 'center', alignTop: true });
      if (ps.length) {
        var ty = CONTENT.y + imgH + credH + 0.12, tH = CONTENT.y + CONTENT.h - ty;
        var f = fitSize(ps, CONTENT.w, tH, 20, 10);
        out.push(textBox(CONTENT.x, ty, CONTENT.w, tH, ps, { size: f.size, valign: 'top', ref: 'body.0', overflow: f.overflow }));
      }
    },

    table: function (deck, slide, idx, total, th, out) {
      master(deck, slide, idx, total, th, out);
      var t = slide.table || { columns: [], rows: [] };
      var cols = (t.columns && t.columns.length) ? t.columns : ((t.rows && t.rows[0]) || []).map(function () { return ''; });
      var nc = Math.max(1, cols.length);
      var rows = (t.rows || []).map(function (r) { var a = (r || []).slice(0, nc); while (a.length < nc) a.push(''); return a; });
      var notePs = (slide.body || []).map(function (it, i) { return para(itemRuns(it, th), { bullet: true, spaceBefore: i ? 4 : 0, item: i }); });
      var noteH = notePs.length ? Math.min(1.3, 0.4 + 0.32 * notePs.length) : 0;
      var area = { x: CONTENT.x, y: CONTENT.y, w: CONTENT.w, h: CONTENT.h - noteH - (noteH ? 0.12 : 0) };
      // 열 폭: 글 길이에 비례(첫 열은 좁게, 최소 폭 보장)
      var lens = [];
      for (var c = 0; c < nc; c++) {
        var mx = textEm(cols[c] || '');
        rows.forEach(function (r) { mx = Math.max(mx, Math.min(textEm(r[c]), 60)); });
        lens.push(Math.max(c === 0 ? 4 : 7, Math.sqrt(mx) * 3));
      }
      var sum = lens.reduce(function (a, b) { return a + b; }, 0);
      var widths = lens.map(function (l) { return area.w * l / sum; });
      var padY = 0.06;
      function rowH(cells, size, bold) {
        var h = 0;
        cells.forEach(function (txt, ci) { h = Math.max(h, countLines(txt || ' ', size, widths[ci] - 2 * INSET - 0.08) * size * LH_EST / PT_PER_IN); });
        return h + 2 * INSET + 2 * padY;
      }
      function tableH(size) { var h = rowH(cols, size * 0.95, true); rows.forEach(function (r) { h += rowH(r, size); }); return h; }
      var size = 9, overflow = true;
      for (var sz = 18; sz >= 9; sz -= 0.5) { if (tableH(sz) <= area.h) { size = sz; overflow = false; break; } }
      var y = area.y;
      var hh = rowH(cols, size * 0.95, true);
      var x = area.x;
      out.push(rect(area.x, y, area.w, hh, th.accent, { radius: 0.04 }));
      cols.forEach(function (cname, ci) {
        out.push(textBox(x + 0.04, y + padY, widths[ci] - 0.08, hh - 2 * padY, [para([run(cname, { bold: true, color: 'FFFFFF' })])], { size: size * 0.95, valign: 'middle', ref: 'table.head.' + ci, overflow: overflow }));
        x += widths[ci];
      });
      y += hh;
      rows.forEach(function (r, ri) {
        var h = rowH(r, size);
        out.push(rect(area.x, y, area.w, h, ri % 2 ? 'FFFFFF' : th.accentSoft));
        var cx = area.x;
        r.forEach(function (txt, ci) {
          out.push(textBox(cx + 0.04, y + padY, widths[ci] - 0.08, h - 2 * padY, [para([run(txt, ci === 0 ? { bold: true, color: th.accent } : {})])], { size: size, valign: 'middle', ref: 'table.' + ri + '.' + ci, overflow: overflow }));
          cx += widths[ci];
        });
        y += h;
        out.push(line(area.x, y, area.w, th.line, 0.5));
      });
      if (notePs.length) {
        var nf = fitSize(notePs, CONTENT.w, noteH, 15, 9);
        out.push(textBox(CONTENT.x, CONTENT.y + CONTENT.h - noteH, CONTENT.w, noteH, notePs, { size: nf.size, valign: 'bottom', color: th.muted, ref: 'body.0', overflow: nf.overflow }));
      }
    },

    case: function (deck, slide, idx, total, th, out) {
      master(deck, slide, idx, total, th, out);
      var items = slide.body || [];
      var sit = items[0] || { text: '' };
      var qs = items.slice(1);
      var sitPs = [para([run(sit.label || '상황', { bold: true, color: th.accent })], { rel: 0.8 }), para([run(sit.text || '')], { spaceBefore: 4 })];
      (sit.sub || []).forEach(function (sb) { sitPs.push(para([run(sb)], { bullet: true, rel: 0.9, spaceBefore: 3 })); });
      var sitH = qs.length ? Math.min(2.6, Math.max(1.3, CONTENT.h * 0.42)) : CONTENT.h;
      var sf = fitSize(sitPs, CONTENT.w - 0.5, sitH - 0.3, 24, 12);
      out.push(rect(CONTENT.x, CONTENT.y, CONTENT.w, sitH, th.accentSoft, { radius: 0.08 }));
      out.push(rect(CONTENT.x, CONTENT.y, 0.09, sitH, th.accent));
      out.push(textBox(CONTENT.x + 0.3, CONTENT.y + 0.15, CONTENT.w - 0.5, sitH - 0.3, sitPs, { size: sf.size, valign: 'middle', ref: 'body.0', overflow: sf.overflow }));
      if (qs.length) {
        var area = { x: CONTENT.x, y: CONTENT.y + sitH + 0.2, w: CONTENT.w, h: CONTENT.h - sitH - 0.2 };
        cards(qs, th, out, {
          area: area, max: 22, min: 11, marker: 'num', markerText: function (it, i) { return 'Q' + (i + 1); }, refBase: 1,
          parasFor: function (it) { return [para(itemRuns(it, th, '  '))]; }
        });
      }
    },

    credits: function (deck, slide, idx, total, th, out) {
      master(deck, slide, idx, total, th, out);
      var ps = (slide.body || []).map(function (it, i) {
        var runs = [];
        if (it.label) runs.push(run(it.label + (it.text ? '  ' : ''), { bold: true }));
        if (it.text) runs.push(run(it.text, { color: th.muted }));
        return para(runs.length ? runs : [run('')], { bullet: true, spaceBefore: i ? 4 : 0, item: i });
      });
      var f = fitSize(ps, CONTENT.w, CONTENT.h, 14, 7.5);
      out.push(textBox(CONTENT.x, CONTENT.y, CONTENT.w, CONTENT.h, ps, { size: f.size, valign: 'top', ref: 'body.0', overflow: f.overflow }));
    },

    sources: function (deck, slide, idx, total, th, out) {
      master(deck, slide, idx, total, th, out);
      var ps = (slide.body || []).map(function (it, i) {
        var runs = [];
        if (it.label) runs.push(run(it.label + (it.text ? '  ' : ''), { bold: true }));
        if (it.text) runs.push(run(it.text, { color: th.muted }));
        return para(runs.length ? runs : [run('')], { bullet: true, spaceBefore: i ? 5 : 0, item: i });
      });
      var f = fitSize(ps, CONTENT.w, CONTENT.h, 15, 8);
      out.push(textBox(CONTENT.x, CONTENT.y, CONTENT.w, CONTENT.h, ps, { size: f.size, valign: 'top', ref: 'body.0', overflow: f.overflow }));
    }
  };

  /** 장 하나 → 도형 목록 */
  function layoutSlide(deck, slide, idx, total) {
    var th = theme(deck);
    var out = [];
    var fn = LAYOUT_FNS[slide.layout] || LAYOUT_FNS.bullets;
    var n = total == null ? (deck.slides || []).length : total;
    if (ASIDE_LAYOUTS.indexOf(slide.layout) >= 0 && slide.image && slide.image.src) {
      // 글 칸을 왼쪽으로 줄여 그리고, 오른쪽에 그림(위쪽 맞춤)
      var full = CONTENT, gap = 0.3;
      CONTENT = { x: full.x, y: full.y, w: full.w - ASIDE_W - gap, h: full.h };
      try { fn(deck, slide, idx, n, th, out); } finally { CONTENT = full; }
      imageBlock(slide.image, { x: full.x + full.w - ASIDE_W, y: full.y, w: ASIDE_W, h: full.h - 0.32 }, th, out, { credH: 0.32, alignTop: true, align: 'left' });
      return out;
    }
    fn(deck, slide, idx, n, th, out);
    return out;
  }

  // ---------------------------------------------------------------- 발표자 노트·대본
  function notesText(slide, numOffset) {
    var s = slide.script || {};
    numOffset = numOffset || 0;
    var parts = [];
    if (slide.notes) parts.push('[요점]\n' + slide.notes);
    var answers = (slide.body || []).filter(function (it) { return it.answer; });
    if (answers.length) parts.push('[정답]\n' + (slide.body || []).map(function (it, i) { return it.answer ? (numOffset + i + 1) + '. ' + it.answer : null; }).filter(Boolean).join('\n'));
    if (s.text) parts.push('[발표 대본' + (s.minutes ? ' · 약 ' + s.minutes + '분' : '') + ']\n' + s.text);
    if (s.cues && s.cues.length) parts.push('[진행 신호]\n' + s.cues.map(function (c) { return '- ' + c; }).join('\n'));
    if (s.transition) parts.push('[연결 멘트]\n' + s.transition);
    return parts.join('\n\n');
  }
  function totalMinutes(deck) {
    return (deck.slides || []).reduce(function (a, s) { return a + ((s.script && +s.script.minutes) || 0); }, 0);
  }
  function scriptMarkdown(deck) {
    var lines = ['# ' + deck.title + ' — 발표 대본', ''];
    if (deck.subtitle) lines.push(deck.subtitle, '');
    lines.push('- 장 수: ' + deck.slides.length + '장, 예상 시간: 약 ' + Math.round(totalMinutes(deck)) + '분');
    lines.push('- 원본 자료: ' + deck.source, '');
    var t = 0;
    deck.slides.forEach(function (s, i) {
      var sc = s.script || {};
      lines.push('## ' + (i + 1) + '. ' + s.title + (s.role === 'briefing' ? ' [교관 참고 · 발표용 아님]' : '') + '  (' + (sc.minutes || 0) + '분 · 누적 ' + (t += (+sc.minutes || 0)) + '분)', '');
      if (s.notes) lines.push('> 요점: ' + s.notes.replace(/\n/g, ' '), '');
      if (sc.text) lines.push(sc.text, '');
      if (sc.cues && sc.cues.length) { lines.push('**진행 신호**'); sc.cues.forEach(function (c) { lines.push('- ' + c); }); lines.push(''); }
      if (sc.transition) lines.push('**연결 멘트:** ' + sc.transition, '');
    });
    return lines.join('\n');
  }
  function scriptText(deck) {
    var lines = [deck.title + ' — 발표 대본', (deck.subtitle || ''), '장 수 ' + deck.slides.length + '장 / 예상 약 ' + Math.round(totalMinutes(deck)) + '분', ''];
    var t = 0;
    deck.slides.forEach(function (s, i) {
      var sc = s.script || {};
      lines.push('==== ' + (i + 1) + '. ' + s.title + (s.role === 'briefing' ? ' [교관 참고 · 발표용 아님]' : '') + ' (' + (sc.minutes || 0) + '분, 누적 ' + (t += (+sc.minutes || 0)) + '분) ====');
      if (s.notes) lines.push('[요점] ' + s.notes.replace(/\n/g, ' '));
      if (sc.text) lines.push(sc.text);
      if (sc.cues && sc.cues.length) lines.push('[진행 신호] ' + sc.cues.join(' / '));
      if (sc.transition) lines.push('[연결 멘트] ' + sc.transition);
      lines.push('');
    });
    return lines.join('\n');
  }

  // ---------------------------------------------------------------- 정규화(빠진 필드 채우기)
  function normalizeDeck(deck) {
    var d = JSON.parse(JSON.stringify(deck || {}));
    d.title = d.title || '제목 없음';
    d.subtitle = d.subtitle || '';
    d.tags = d.tags || [];
    d.branch = d.branch || [];
    d.version = d.version || 1;
    d.history = d.history || [];
    d.deckPrompts = d.deckPrompts || [];
    d.kind = d.kind || 'battle';
    d.source = d.source || '';
    d.slides = (d.slides || []).map(function (s) {
      s.layout = LAYOUTS.indexOf(s.layout) >= 0 ? s.layout : 'bullets';
      s.title = s.title || '';
      s.body = (s.body || []).map(function (it) { return typeof it === 'string' ? { text: it } : Object.assign({ text: '' }, it); });
      s.notes = s.notes || '';
      s.script = Object.assign({ text: '', minutes: 0, cues: [], transition: '' }, s.script || {});
      s.prompts = s.prompts || [];
      s.origin = s.origin === 'instructor' ? 'instructor' : 'research';
      return s;
    });
    return d;
  }

  // ---------------------------------------------------------------- PPTX (PptxGenJS 인스턴스를 받아 그린다)
  function pptxText(prim) {
    var arr = [];
    prim.paras.forEach(function (p, pi) {
      var size = Math.round(prim.size * (p.rel || 1) * 2) / 2;
      p.runs.forEach(function (r, ri) {
        var o = { fontSize: size, color: r.color || prim.color, bold: !!(r.bold || r.display), fontFace: r.display ? FONT_DISPLAY : r.bold ? FONT_BOLD : FONT };
        if (ri === 0) {
          if (p.bullet) o.bullet = { indent: 16 };
          if (p.indent) o.indentLevel = p.indent;
          if (pi > 0 && p.spaceBefore) o.paraSpaceBefore = p.spaceBefore;
          if (p.align) o.align = p.align;
        }
        if (ri === p.runs.length - 1 && pi < prim.paras.length - 1) o.breakLine = true;
        arr.push({ text: r.text, options: o });
      });
    });
    return arr;
  }
  function addPrims(pptx, s, prims, opts) {
    prims.forEach(function (p) {
      if (p.kind === 'image') {
        var res = opts && opts.resolveImage ? opts.resolveImage(p.src) : { path: p.src };
        if (res && (res.path || res.data)) {
          var io = { x: p.x, y: p.y, w: p.w, h: p.h, altText: p.alt || '' };
          if (res.data) io.data = res.data; else io.path = res.path;
          s.addImage(io);
        } else {
          s.addShape(pptx.ShapeType.rect, { x: p.x, y: p.y, w: p.w, h: p.h, fill: { color: 'EEF0F3' }, line: { color: 'C9CED6', width: 0.75 } });
          s.addText('그림 파일 없음: ' + p.src, { x: p.x, y: p.y, w: p.w, h: p.h, fontFace: FONT, fontSize: 10, color: '5B6470', align: 'center', valign: 'middle' });
        }
      } else if (p.kind === 'rect') {
        var o = { x: p.x, y: p.y, w: p.w, h: p.h, fill: { color: p.fill }, line: { color: p.fill, width: 0 } };
        if (p.radius) { o.rectRadius = p.radius; s.addShape(pptx.ShapeType.roundRect, o); }
        else s.addShape(pptx.ShapeType.rect, o);
      } else if (p.kind === 'ellipse') {
        s.addShape(pptx.ShapeType.ellipse, { x: p.x, y: p.y, w: p.w, h: p.h, fill: { color: p.fill }, line: { color: p.fill, width: 0 } });
      } else if (p.kind === 'line') {
        s.addShape(pptx.ShapeType.line, { x: p.x, y: p.y, w: p.w, h: 0, line: { color: p.color, width: p.width } });
      } else if (p.kind === 'text') {
        s.addText(pptxText(p), {
          x: p.x, y: p.y, w: p.w, h: p.h, fontFace: FONT, fontSize: p.size, color: p.color,
          align: p.align, valign: p.valign, margin: Math.round(INSET * PT_PER_IN),
          lineSpacingMultiple: LINE, paraSpaceBefore: 0, paraSpaceAfter: 0
        });
      }
    });
  }
  /**
   * pptx: new PptxGenJS() 인스턴스. 덱 전체를 그린 뒤 같은 인스턴스를 돌려준다.
   * opts.resolveImage(src) → {path} | {data: 'data:image/png;base64,…'} | null(없음 → 자리표시)
   *   Node: site/ 기준 경로를 파일 경로로 바꿔 준다(tools/build-slides.mjs). 브라우저: 기본값(상대 주소를 그대로 path로).
   */
  function renderPptx(pptx, deck, opts) {
    deck = normalizeDeck(deck);
    pptx.layout = 'LAYOUT_WIDE';
    pptx.author = '정신전력교육 자료';
    pptx.company = '정신전력교육';
    pptx.title = deck.title;
    pptx.subject = deck.subtitle;
    pptx.theme = { headFontFace: FONT_FALLBACK, bodyFontFace: FONT_FALLBACK };
    var total = deck.slides.length;
    deck.slides.forEach(function (slide, i) {
      var s = pptx.addSlide();
      // 교관 참고 장(발표용 아님)은 파일에는 두되 슬라이드 쇼에서는 건너뛰게 숨긴다
      if (slide.role === 'briefing') s.hidden = true;
      addPrims(pptx, s, layoutSlide(deck, slide, i, total), opts);
      s.addNotes(notesText(slide, slide.layout === 'quiz' ? seriesOffset(deck, slide, i) : 0));
    });
    return pptx;
  }
  /*
   * 글꼴 대체 지정(PPTX 후처리). PptxGenJS는 글꼴 이름만 적고 동아시아 문자 집합을 중국어(-122)로 둔다.
   * 맑은 고딕의 PANOSE와 한글 문자 집합(-127)으로 바꿔, 받는 PC에 나눔스퀘어 네오가 없으면
   * PowerPoint가 비슷한 한글 고딕(맑은 고딕)을 고르게 한다. 테마의 동아시아 글꼴도 맑은 고딕으로 채운다.
   */
  var MALGUN_ATTRS = 'panose="020B0503020000020004" pitchFamily="50" charset="-127"';
  function fixFontXml(name, xml) {
    if (/^ppt\/(slides|notesSlides|slideLayouts|slideMasters)\/[^/]+\.xml$/.test(name)) {
      return xml.replace(/<a:(latin|ea|cs) typeface="([^"]*)" pitchFamily="\d+" charset="-?\d+"\/>/g, function (m, tag, face) {
        return '<a:' + tag + ' typeface="' + face + '" ' + MALGUN_ATTRS + '/>';
      }).replace(/<a:p>([\s\S]*?)<\/a:p>/g, function (m, inner) {
        // PptxGenJS는 한 문단에 글자 조각이 여럿이면 조각마다 <a:pPr>를 또 넣는다(스키마 위반: 두 번째 조각부터
        // 글머리표가 꺼짐). 첫 조각 앞의 문단 속성만 남긴다.
        var k = inner.indexOf('<a:r>');
        if (k < 0) return m;
        var rest = inner.slice(k).replace(/<a:pPr\b[^>]*\/>|<a:pPr\b[^>]*>[\s\S]*?<\/a:pPr>/g, '');
        return '<a:p>' + inner.slice(0, k) + rest + '</a:p>';
      });
    }
    if (/^ppt\/theme\/theme\d+\.xml$/.test(name)) {
      return xml.replace(/<a:latin typeface="(?:Malgun Gothic|맑은 고딕)"\/>/g, '<a:latin typeface="맑은 고딕" ' + MALGUN_ATTRS + '/>')
        .replace(/<a:ea typeface=""\/>/g, '<a:ea typeface="맑은 고딕"/>');
    }
    return xml;
  }
  /** JSZip 인스턴스(PPTX를 연 것)의 XML을 고친다. Promise<zip> */
  function fixPptxFonts(zip) {
    var names = Object.keys(zip.files).filter(function (n) { return /\.xml$/.test(n) && /^ppt\/(slides|notesSlides|slideLayouts|slideMasters|theme)\//.test(n); });
    return Promise.all(names.map(function (n) {
      return zip.file(n).async('string').then(function (x) { var y = fixFontXml(n, x); if (y !== x) zip.file(n, y); });
    })).then(function () { return zip; });
  }
  /**
   * 그린 PptxGenJS 인스턴스 → 글꼴 대체를 고친 PPTX. JSZip 생성자를 받는다(Node: require('jszip'), 브라우저: pptxgen.bundle.js의 window.JSZip).
   * type: 'nodebuffer' | 'blob' | 'arraybuffer'
   */
  function writePptx(pptx, JSZip, type) {
    return pptx.write({ outputType: 'arraybuffer' }).then(function (buf) {
      if (!JSZip) return buf;
      return JSZip.loadAsync(buf).then(fixPptxFonts).then(function (zip) {
        return zip.generateAsync({ type: type || 'arraybuffer', compression: 'DEFLATE', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' });
      });
    });
  }

  /** 덱을 그릴 때 쓰는 그림 경로 전부(장 그림 + 장 구분 아이콘 등). PPTX로 내보내기 전에 미리 읽어 둘 목록 */
  function imageSources(deck) {
    deck = normalizeDeck(deck);
    var srcs = [];
    deck.slides.forEach(function (slide, i) {
      layoutSlide(deck, slide, i).forEach(function (p) { if (p.kind === 'image' && p.src && srcs.indexOf(p.src) < 0) srcs.push(p.src); });
    });
    return srcs;
  }

  /** 넘침 점검: 글 상자마다 추정 넘침 여부 목록 */
  function overflowReport(deck) {
    deck = normalizeDeck(deck);
    var res = [];
    deck.slides.forEach(function (slide, i) {
      layoutSlide(deck, slide, i).forEach(function (p) {
        if (p.kind === 'text' && p.overflow) res.push({ slide: i + 1, title: slide.title, ref: p.ref || p.role, size: p.size });
      });
    });
    return res;
  }

  // ---------------------------------------------------------------- HTML 미리보기
  var CSS = [
    '.dr-slide{position:relative;width:100%;aspect-ratio:16/9;container-type:inline-size;overflow:hidden;background:#fff;font-family:__FONT__;color:#1F2328;line-height:1.3;user-select:text}',
    '.dr-slide *{box-sizing:border-box}',
    '.dr-p{position:absolute}',
    '.dr-rect{position:absolute}',
    '.dr-ell{position:absolute;border-radius:50%}',
    '.dr-line{position:absolute;height:0}',
    '.dr-img{position:absolute;display:block;object-fit:contain;background:#EEF0F3}',
    '.dr-icon{background:transparent}',
    '.dr-text{position:absolute;display:flex;flex-direction:column;overflow:hidden;padding:calc(100cqw * ' + (INSET / W) + ')}',
    '.dr-text p{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;word-break:keep-all}',
    '.dr-text p.dr-b{position:relative;padding-left:1.1em}',
    '.dr-text p.dr-b::before{content:"\\2022";position:absolute;left:.15em}',
    '.dr-text p.dr-i1{margin-left:1.3em}',
    '.dr-text[data-ref]{cursor:pointer}',
    '.dr-disp{font-family:__DISPLAY__;font-weight:800;font-synthesis:none;letter-spacing:0}',
    '.dr-slide.dr-edit .dr-text[data-ref]:hover{outline:2px dashed rgba(0,0,0,.25);outline-offset:-2px}',
    '.dr-text.dr-over{outline:2px solid #d33;outline-offset:-2px}',
    '.dr-slide.dr-changed{box-shadow:0 0 0 4px #e8a317}'
  ].join('\n');

  function ensureStyles(doc) {
    doc = doc || (typeof document !== 'undefined' ? document : null);
    if (!doc || doc.getElementById('deck-render-css')) return;
    var st = doc.createElement('style');
    st.id = 'deck-render-css';
    st.textContent = CSS.replace('__FONT__', CSS_FONT).replace('__DISPLAY__', CSS_DISPLAY);
    doc.head.appendChild(st);
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function pct(v, of) { return (v / of * 100).toFixed(4) + '%'; }
  function cq(pt) { return 'calc(100cqw * ' + (pt / (W * PT_PER_IN)).toFixed(6) + ')'; }

  /** 장 하나 → HTML 문자열. opts: {edit:bool, changed:bool, showOverflow:bool, imageBase:'그림 경로 앞에 붙일 주소(기본 없음: site/ 기준)'} */
  function renderSlideHtml(deck, slide, idx, total, opts) {
    opts = opts || {};
    var prims = layoutSlide(deck, slide, idx, total);
    var html = prims.map(function (p) {
      var pos = 'left:' + pct(p.x, W) + ';top:' + pct(p.y, H) + ';width:' + pct(p.w, W) + ';height:' + pct(p.h, H) + ';';
      if (p.kind === 'rect') return '<div class="dr-rect" style="' + pos + 'background:#' + p.fill + ';' + (p.radius ? 'border-radius:' + cq(p.radius * 72) + ';' : '') + '"></div>';
      if (p.kind === 'ellipse') return '<div class="dr-ell" style="' + pos + 'background:#' + p.fill + '"></div>';
      if (p.kind === 'line') return '<div class="dr-line" style="' + pos + 'border-top:' + cq(p.width) + ' solid #' + p.color + '"></div>';
      // 장 구분 아이콘(투명 바탕)은 그림 자리표시 회색을 깔지 않고, 편집기에서 '장 그림'으로 잡히지 않게 한다
      if (p.kind === 'image' && p.role === 'icon') return '<img class="dr-img dr-icon" style="' + pos + '" src="' + esc((opts.imageBase || '') + p.src) + '" alt="" draggable="false">';
      if (p.kind === 'image') return '<img class="dr-img" style="' + pos + '" src="' + esc((opts.imageBase || '') + p.src) + '" alt="' + esc(p.alt) + '" loading="lazy" draggable="false"' + ' data-ref="image">';
      var jc = p.valign === 'middle' ? 'center' : p.valign === 'bottom' ? 'flex-end' : 'flex-start';
      var inner = p.paras.map(function (pa, i) {
        var cls = (pa.bullet ? 'dr-b ' : '') + (pa.indent ? 'dr-i' + pa.indent : '');
        var st = 'font-size:' + cq(p.size * (pa.rel || 1)) + ';text-align:' + (pa.align || p.align) + ';' + (i > 0 && pa.spaceBefore ? 'margin-top:' + cq(pa.spaceBefore) + ';' : '');
        var runs = pa.runs.map(function (r) {
          return '<span' + (r.display ? ' class="dr-disp"' : '') + ' style="color:#' + (r.color || p.color) + ';' + (r.bold ? 'font-weight:700;' : '') + '">' + esc(r.text) + '</span>';
        }).join('');
        return '<p class="' + cls.trim() + '" style="' + st + '"' + (pa.item != null ? ' data-item="' + pa.item + '"' : '') + '>' + runs + '</p>';
      }).join('');
      return '<div class="dr-text' + (opts.showOverflow && p.overflow ? ' dr-over' : '') + '" style="' + pos + 'justify-content:' + jc + ';color:#' + p.color + '"' +
        (p.ref ? ' data-ref="' + p.ref + '"' : '') + '>' + inner + '</div>';
    }).join('');
    return '<div class="dr-slide' + (opts.edit ? ' dr-edit' : '') + (opts.changed ? ' dr-changed' : '') + '" data-index="' + idx + '">' + html + '</div>';
  }

  return {
    W: W, H: H, IMAGE_LAYOUTS: IMAGE_LAYOUTS, ASIDE_LAYOUTS: ASIDE_LAYOUTS, FONT: FONT, FONT_DISPLAY: FONT_DISPLAY, FONT_FALLBACK: FONT_FALLBACK, writePptx: writePptx, fixPptxFonts: fixPptxFonts, fixFontXml: fixFontXml, LAYOUTS: LAYOUTS, BRANCH_COLORS: BRANCH_COLORS,
    theme: theme, layoutSlide: layoutSlide, renderPptx: renderPptx, renderSlideHtml: renderSlideHtml,
    ensureStyles: ensureStyles, css: CSS, configureFromVars: configureFromVars, configureFromCss: configureFromCss, parseCssVars: parseCssVars,
    design: function () { return { font: FONT, fontDisplay: FONT_DISPLAY, fontFallback: FONT_FALLBACK, cssFont: CSS_FONT, cssDisplay: CSS_DISPLAY, branch: Object.assign({}, BRANCH_COLORS), base: Object.assign({}, BASE) }; }, notesText: notesText, scriptMarkdown: scriptMarkdown, scriptText: scriptText,
    seriesOffset: seriesOffset, totalMinutes: totalMinutes, normalizeDeck: normalizeDeck, overflowReport: overflowReport, imageSources: imageSources, ICON_ROLES: ICON_ROLES,
    countLines: countLines, fitSize: fitSize
  };
});
