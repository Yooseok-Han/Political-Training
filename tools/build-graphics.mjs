#!/usr/bin/env node
/**
 * 슬라이드용 그림 만들기 (npm run graphics)
 *
 *   node tools/build-graphics.mjs           # 모든 research 자료(전투사·영화·전쟁영웅)
 *   node tools/build-graphics.mjs 41 18     # 파일 이름에 41 또는 18이 들어간 자료만
 *   node tools/build-graphics.mjs --update  # 예전에 만든(sourceHash 없는) 그림도 다시 그리기
 *
 * 다시 그리기 규칙: 그림 설명 파일(<id>.json)에 sourceHash가 있으면(이 규칙 이후 만든 것) 자료가 바뀔 때마다
 * 다시 그리고, 내용이 같으면 파일을 건드리지 않는다. sourceHash가 없는 예전 그림(검증을 마친 전투·영화 덱이 쓰는 것)은
 * 덱과 어긋나지 않도록 그대로 두고, --update를 줄 때만 다시 그린다.
 *
 * 1) research/images/<id>/ (사진·지도·초상 등, manifest.json 포함) → site/img/research/<id>/ 로 복사.
 *    긴 변 1600px·600KB를 넘는 그림은 python3 PIL이 있으면 줄여서 복사한다(PPTX 1개 30MB 이하 유지).
 * 2) 코드로 만드는 그림(사실 기반만) → site/img/generated/<id>-*.png
 *    - <id>-map.png      : frontmatter coords → 위치도(개념). Natural Earth(world-atlas) 지도에 지점 표시, 해당 지역 확대 + 전체 위치 작은 지도
 *                          (전쟁영웅: 대표 행적지 — 지점 이름은 coords 주석·coords_source의 장소 설명을 줄여 쓴다)
 *    - <id>-timeline.png : frontmatter timeline → 연표(순서만 나타냄. 전쟁영웅은 '생애 연표')
 *    - <id>-forces.png   : '양측 전력 비교' 표의 수치 → 막대 도표(출처별로 다른 값은 범위 막대)
 *    그림 설명·출처는 site/img/generated/<id>.json 에 적고, tools/build-decks.mjs가 읽어 덱에 넣는다.
 * 3) research/graphics/<id>/ (그래픽 디자이너가 SVG로 그린 개념도·사례 일러스트·인용 카드·아이콘, manifest.json의 slot으로 넣을 장을 지정)
 *    → site/img/graphics/<id>/ 로 PNG와 manifest.json만 복사(SVG 원본은 research에만 둔다). 내용이 같은 파일은 다시 쓰지 않는다.
 *    아이콘(_icons)은 흰색 256px로 다시 그려 site/img/icons/<slot>.png 에도 둔다(덱의 퀴즈·토의·교훈·사례 토의 장 제목 왼쪽).
 * 색·글꼴: site/css/tokens.css(군별 강조색·글자색), 글꼴은 저장소 fonts/ 의 나눔스퀘어 네오.
 * research/ 는 읽기만 한다. AI가 상상해 그린 전투 장면·인물 그림은 만들지 않는다.
 */
import { loadCmap, useFallback } from './font-fallback.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import { parseFrontmatter, parseSections, extraFrontmatter, parseCoords, parseTimeline, parseTable, parseQuantity, imageSize, readManifest, manifestRefs, isExcluded, isHeroFile, heroPlace, shortPlaceLabel, stripTraces } from './lib/research.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// --research=<폴더>: 시험용 다른 research 폴더(기본: 저장소 research/)
const RESEARCH = path.resolve(ROOT, (process.argv.find((a) => a.startsWith('--research=')) || '--research=research').slice(11));
const IMG_SRC = path.join(RESEARCH, 'images');
const IMG_OUT = path.join(ROOT, 'site/img/research');
const GEN_OUT = path.join(ROOT, 'site/img/generated');
const GFX_SRC = path.join(RESEARCH, 'graphics');
const GFX_OUT = path.join(ROOT, 'site/img/graphics');
const FONTS = path.join(ROOT, 'fonts');
const FALLBACK_FONTS = path.join(ROOT, 'tools', 'fonts');
const FILTERS = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const UPDATE = process.argv.includes('--update');
// 그림 그리는 코드가 바뀌면 올린다(sourceHash에 들어가 sourceHash 있는 그림을 다시 그리게 한다)
const GRAPHICS_VERSION = 'g3'; // g3: 글꼴 나눔스퀘어 네오

const { Resvg } = require('@resvg/resvg-js');
const { geoMercator, geoPath, geoGraticule10, geoArea } = require('d3-geo');
const topojson = require('topojson-client');

// ------------------------------------------------------------------ 디자인(tokens.css)
function cssVars() {
  const f = path.join(ROOT, 'site/css/tokens.css');
  const map = {};
  if (!fs.existsSync(f)) return map;
  const txt = fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const m = txt.match(/:root\s*\{([^}]*)\}/);
  if (m) for (const x of m[1].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) map[x[1]] = x[2].trim();
  return map;
}
const V = cssVars();
const C = {
  ink: V['--color-text'] || '#1E2124',
  ink2: V['--color-text-secondary'] || '#464C53',
  ink3: V['--color-text-tertiary'] || '#5F6670',
  line: V['--color-border'] || '#DCE0E5',
  lineStrong: V['--color-border-strong'] || '#B9C0C9',
  sunken: V['--color-surface-sunken'] || '#EEF0F3',
  bg: V['--color-bg'] || '#F5F6F8',
  branch: {
    '육군': V['--branch-army'] || '#4A6B35', '해군': V['--branch-navy'] || '#1F4E86', '공군': V['--branch-airforce'] || '#1F6F8B',
    '해병대': V['--branch-marine'] || '#A33B3B', '합동': V['--branch-joint'] || '#5B4F94'
  }
};
// 나눔스퀘어 네오(굵기 400·700·800·900). resvg는 글꼴 가족 이름 'NanumSquare Neo'와 font-weight로 굵기를 고른다(500→400, 600→700).
const FONT = 'NanumSquare Neo';
const fontFiles = ['NanumSquareNeo-bRg.ttf', 'NanumSquareNeo-cBd.ttf', 'NanumSquareNeo-dEb.ttf', 'NanumSquareNeo-eHv.ttf'].map((f) => path.join(FONTS, f)).filter((f) => fs.existsSync(f))
  // 나눔스퀘어 네오에 없는 글자(é·ô 같은 악센트 라틴, 키릴·그리스 문자)가 든 글은 tools/fonts 의 Pretendard로 그린다(font-fallback.mjs)
  .concat(['Pretendard-Regular.otf', 'Pretendard-Bold.otf'].map((f) => path.join(FALLBACK_FONTS, f)).filter((f) => fs.existsSync(f)));
const FONT_CMAP = fs.existsSync(path.join(FONTS, 'NanumSquareNeo-bRg.ttf')) ? loadCmap(path.join(FONTS, 'NanumSquareNeo-bRg.ttf')) : null;
const FALLBACK_FILE = fontFiles.find((f) => /Pretendard-Regular/.test(f));
const FALLBACK_FAMILY = FALLBACK_FILE ? 'Pretendard' : null;
const FALLBACK_CMAP = FALLBACK_FILE ? loadCmap(FALLBACK_FILE) : null;

function accentOf(fm) {
  const b = Array.isArray(fm.branch) ? fm.branch : fm.branch ? [fm.branch] : [];
  return b.length === 1 && C.branch[b[0]] ? C.branch[b[0]] : C.branch['합동'];
}
function mix(hex, to, t) {
  const a = parseInt(hex.replace('#', ''), 16), b = parseInt(to.replace('#', ''), 16);
  const ch = (s) => Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t);
  return '#' + ((1 << 24) + (ch(16) << 16) + (ch(8) << 8) + ch(0)).toString(16).slice(1).toUpperCase();
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const clean = (s) => String(s || '').replace(/\*\*/g, '').replace(/`/g, '').replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1').replace(/\s+/g, ' ').trim();

function toPng(svg, file) {
  [svg] = useFallback(svg, FONT_CMAP, FALLBACK_FAMILY, FALLBACK_CMAP); // 나눔스퀘어 네오에 없는 글자(é 등)가 든 글은 글 전체를 Pretendard로
  const r = new Resvg(svg, { font: { fontFiles, loadSystemFonts: fontFiles.length === 0, defaultFontFamily: FONT }, fitTo: { mode: 'original' }, background: '#FFFFFF' });
  const png = r.render().asPng();
  // 내용이 같으면 쓰지 않는다(생성물 변경 없음)
  if (!fs.existsSync(file) || !fs.readFileSync(file).equals(png)) fs.writeFileSync(file, png);
  return { bytes: png.length, ...imageSize(file) };
}

// 글자 폭 추정(줄바꿈용): 한글 1em, 라틴·숫자 0.58em, 공백 0.3em
// 글자 폭 추정(나눔스퀘어 네오 실측 기준, 약간 넉넉히): 한글 1em, 대문자 0.74, 숫자 0.69, 그 밖 0.6
function em(s) { let w = 0; for (const ch of String(s)) { const c = ch.codePointAt(0); w += c === 32 ? 0.3 : c >= 0x1100 ? 1 : /[A-Z]/.test(ch) ? 0.74 : /[0-9]/.test(ch) ? 0.69 : 0.6; } return w; }
function wrap(text, size, width, maxLines) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const t = cur ? cur + ' ' + w : w;
    if (em(t) * size <= width || !cur) { cur = t; continue; }
    lines.push(cur); cur = w;
  }
  if (cur) lines.push(cur);
  // 한 낱말이 폭보다 길면 글자 단위로 자른다
  const out = [];
  for (let l of lines) {
    while (em(l) * size > width && l.length > 1) {
      let k = l.length;
      while (k > 1 && em(l.slice(0, k)) * size > width) k--;
      out.push(l.slice(0, k)); l = l.slice(k);
    }
    out.push(l);
  }
  if (maxLines && out.length > maxLines) { const keep = out.slice(0, maxLines); keep[maxLines - 1] = keep[maxLines - 1].replace(/.{1}$/, '') + '…'; return keep; }
  return out;
}
function textLines(lines, x, y, size, lh, attrs = '') {
  return lines.map((l, i) => `<text x="${x}" y="${(y + i * size * lh).toFixed(1)}" font-size="${size}" ${attrs}>${esc(l)}</text>`).join('');
}

// ------------------------------------------------------------------ 위치도
let WORLD = null;
function world() {
  if (WORLD) return WORLD;
  const load = (f) => JSON.parse(fs.readFileSync(require.resolve('world-atlas/' + f), 'utf8'));
  const t50 = load('countries-50m.json');
  const l50 = load('land-50m.json');
  WORLD = {
    land50: topojson.feature(l50, l50.objects.land),
    borders50: topojson.mesh(t50, t50.objects.countries, (a, b) => a !== b),
    _t10: null
  };
  return WORLD;
}
function world10() {
  const w = world();
  if (!w._t10) {
    const t10 = JSON.parse(fs.readFileSync(require.resolve('world-atlas/countries-10m.json'), 'utf8'));
    const l10 = JSON.parse(fs.readFileSync(require.resolve('world-atlas/land-10m.json'), 'utf8'));
    // 10m 자료에는 감기는 방향이 뒤집힌 아주 작은 다각형이 몇 개 있어(면적이 지구 전체에 가까움) 빼 둔다
    const land = topojson.feature(l10, l10.objects.land);
    for (const f of land.features || [land]) {
      if (f.geometry.type === 'MultiPolygon') f.geometry.coordinates = f.geometry.coordinates.filter((p) => geoArea({ type: 'Polygon', coordinates: p }) < 2 * Math.PI);
    }
    w._t10 = { land, borders: topojson.mesh(t10, t10.objects.countries, (a, b) => a !== b) };
  }
  return w._t10;
}
const KOREA_BOX = { lon: [124.0, 131.2], lat: [33.0, 43.0] };
function inKorea(p) { return p.lon >= 123 && p.lon <= 132 && p.lat >= 32.5 && p.lat <= 43.5; }
function bboxFeature(lon0, lat0, lon1, lat1) {
  // 투영 맞춤용 사각형(경위선 따라 촘촘히)
  const ring = [];
  const n = 16;
  for (let i = 0; i <= n; i++) ring.push([lon0 + (lon1 - lon0) * i / n, lat0]);
  for (let i = 0; i <= n; i++) ring.push([lon1, lat0 + (lat1 - lat0) * i / n]);
  for (let i = 0; i <= n; i++) ring.push([lon1 - (lon1 - lon0) * i / n, lat1]);
  for (let i = 0; i <= n; i++) ring.push([lon0, lat1 - (lat1 - lat0) * i / n]);
  return { type: 'Feature', geometry: { type: 'LineString', coordinates: ring } };
}

function mapSvg({ pts, label, accent, domestic, what = '전장의 대표 위치' }) {
  const W = 1500, H = 1100, FOOT = 92;
  const mapH = H - FOOT;
  const sea = '#E6EDF3', land = '#F7F5EF', landStroke = '#9AA6B2';
  // 확대 범위: 지점들을 감싸고, 최소 ±1.6°(위도) 여유
  const lats = pts.map((p) => p.lat), lons = pts.map((p) => p.lon);
  const cLat = (Math.min(...lats) + Math.max(...lats)) / 2, cLon = (Math.min(...lons) + Math.max(...lons)) / 2;
  const halfLat = Math.max(1.6, (Math.max(...lats) - Math.min(...lats)) / 2 + 0.8);
  const kx = Math.cos(cLat * Math.PI / 180);
  const halfLon = Math.max(halfLat * (W / mapH) / kx, (Math.max(...lons) - Math.min(...lons)) / 2 + 0.8);
  const box = bboxFeature(cLon - halfLon, cLat - halfLat, cLon + halfLon, cLat + halfLat);
  const proj = geoMercator().fitExtent([[0, 0], [W, mapH]], box).clipExtent([[0, 0], [W, mapH]]);
  const gp = geoPath(proj);
  const hi = halfLat < 4 ? world10() : null;
  const landD = gp(hi ? hi.land : world().land50) || '';
  const bordD = gp(hi ? hi.borders : world().borders50) || '';
  const grat = gp(geoGraticule10()) || '';
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${FONT}">`;
  svg += `<rect width="${W}" height="${H}" fill="#FFFFFF"/><rect width="${W}" height="${mapH}" fill="${sea}"/>`;
  svg += `<path d="${grat}" fill="none" stroke="#C9D5E0" stroke-width="1"/>`;
  svg += `<path d="${landD}" fill="${land}" stroke="${landStroke}" stroke-width="1.6" stroke-linejoin="round"/>`;
  svg += `<path d="${bordD}" fill="none" stroke="#8A8F98" stroke-width="1.6" stroke-dasharray="7 5"/>`;
  // 지점
  pts.forEach((p, i) => {
    const [x, y] = proj([p.lon, p.lat]);
    svg += `<circle cx="${x}" cy="${y}" r="34" fill="${accent}" fill-opacity="0.16"/><circle cx="${x}" cy="${y}" r="14" fill="${accent}" stroke="#FFFFFF" stroke-width="5"/>`;
    const name = p.label || (i === 0 ? label : '');
    if (name) {
      const size = Math.max(28, Math.min(40, Math.floor(720 / Math.max(1, em(name))))), tw = em(name) * size;
      const left = x + 30 + tw > W - 20;
      const tx = left ? x - 30 : x + 30;
      svg += `<text x="${tx}" y="${y + 14}" font-size="${size}" font-weight="700" fill="${C.ink}" text-anchor="${left ? 'end' : 'start'}" stroke="#FFFFFF" stroke-width="9" stroke-linejoin="round" paint-order="stroke">${esc(name)}</text>`;
    }
  });
  // 전체 위치(작은 지도)
  const IW = 360, IH = 300, IX = W - IW - 24, IY = 24;
  const ib = domestic ? bboxFeature(KOREA_BOX.lon[0], KOREA_BOX.lat[0], KOREA_BOX.lon[1], KOREA_BOX.lat[1]) : bboxFeature(cLon - 22, Math.max(-75, cLat - 15), cLon + 22, Math.min(78, cLat + 15));
  const ip = geoMercator().fitExtent([[IX + 8, IY + 8], [IX + IW - 8, IY + IH - 8]], ib).clipExtent([[IX, IY], [IX + IW, IY + IH]]);
  const igp = geoPath(ip);
  svg += `<rect x="${IX}" y="${IY}" width="${IW}" height="${IH}" fill="${sea}" stroke="${C.ink3}" stroke-width="2"/>`;
  svg += `<path d="${igp(world().land50) || ''}" fill="${land}" stroke="${landStroke}" stroke-width="1"/>`;
  svg += `<path d="${igp(world().borders50) || ''}" fill="none" stroke="#8A8F98" stroke-width="1" stroke-dasharray="4 3"/>`;
  const corners = [[cLon - halfLon, cLat + halfLat], [cLon + halfLon, cLat - halfLat]].map((c) => ip(c));
  const rx = Math.max(IX, Math.min(corners[0][0], corners[1][0])), ry = Math.max(IY, Math.min(corners[0][1], corners[1][1]));
  const rw = Math.max(6, Math.min(IX + IW, Math.max(corners[0][0], corners[1][0])) - rx), rh = Math.max(6, Math.min(IY + IH, Math.max(corners[0][1], corners[1][1])) - ry);
  svg += `<rect x="${rx}" y="${ry}" width="${rw}" height="${rh}" fill="none" stroke="${accent}" stroke-width="3"/>`;
  svg += `<text x="${IX + 10}" y="${IY + IH - 12}" font-size="22" fill="${C.ink2}" stroke="#FFFFFF" stroke-width="5" paint-order="stroke">전체 위치</text>`;
  // 아래 표기
  const p0 = pts[0];
  const ll = `${p0.lat >= 0 ? '북위' : '남위'} ${Math.abs(p0.lat).toFixed(2)}°, ${p0.lon >= 0 ? '동경' : '서경'} ${Math.abs(p0.lon).toFixed(2)}°`;
  svg += `<rect x="0" y="${mapH}" width="${W}" height="${FOOT}" fill="#FFFFFF"/><line x1="0" y1="${mapH}" x2="${W}" y2="${mapH}" stroke="${C.line}" stroke-width="2"/>`;
  svg += `<text x="28" y="${mapH + 40}" font-size="30" font-weight="700" fill="${C.ink}">위치도(개념)</text>`;
  svg += `<text x="230" y="${mapH + 40}" font-size="26" fill="${C.ink2}">${esc(`표시 지점은 ${what}이며 실제 ${what === '전장의 대표 위치' ? '전장 ' : ''}범위·당시 해안선과 다를 수 있음 · ` + ll)}</text>`;
  svg += `<text x="28" y="${mapH + 76}" font-size="22" fill="${C.ink3}">지도 데이터: Natural Earth (퍼블릭 도메인), world-atlas · 점선은 오늘날 국경</text>`;
  return svg + '</svg>';
}

// ------------------------------------------------------------------ 연표
function timelineSvg({ items, accent, note }) {
  const MAX = 12;
  const list = items.slice(0, MAX);
  const n = list.length;
  const W = 1600, FOOT = 70;
  // 모든 항목을 가운데 맞춤으로 두고, 양 끝 항목도 글이 그림 밖으로 나가지 않게 여백(padX)을 잡는다
  let step = n > 1 ? (W - 16) / (n + 1) : 0;
  let slot = n > 1 ? 2 * step - 24 : 600;
  let padX = slot / 2 + 20;
  if (n > 1 && slot > 420) { slot = 420; padX = 230; step = (W - 2 * padX) / (n - 1); }
  if (n === 1) padX = W / 2;
  const whenSize = n > 8 ? 24 : n > 6 ? 27 : 30, whatSize = n > 8 ? 23 : n > 6 ? 26 : 28;
  const CITE = /\s*\([^()]*(?:백과|사전|실록|일기|논문|자료|기사|「|『|'|항목|기준|따름|참고|재인용|출처)[^()]*\)/g;
  const blocks = list.map((it, i) => {
    const w = slot;
    // 연표 그림은 슬라이드에 그대로 보이므로 검증 흔적([확인 필요]·(단서)·출처 괄호)을 뗀다
    const whenL = wrap(stripTraces(clean(it.when)), whenSize, w, 2);
    const whatL = wrap(stripTraces(clean(it.what)).replace(CITE, '').trim(), whatSize, w, 4);
    return { up: i % 2 === 0, whenL, whatL, h: whenL.length * whenSize * 1.25 + 8 + whatL.length * whatSize * 1.3 };
  });
  const maxUp = Math.max(0, ...blocks.filter((b) => b.up).map((b) => b.h));
  const maxDown = Math.max(0, ...blocks.filter((b) => !b.up).map((b) => b.h));
  const axisY = 40 + maxUp + 46;
  const H = Math.max(420, axisY + 46 + maxDown + 40 + FOOT);
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${FONT}">`;
  svg += `<rect width="${W}" height="${H}" fill="#FFFFFF"/>`;
  svg += `<line x1="${Math.max(20, padX - 60)}" y1="${axisY}" x2="${Math.min(W - 20, W - padX + 60)}" y2="${axisY}" stroke="${mix(accent, '#FFFFFF', 0.45)}" stroke-width="8" stroke-linecap="round"/>`;
  blocks.forEach((b, i) => {
    const x = n > 1 ? padX + i * step : W / 2;
    const anchor = 'middle', tx = x;
    const top = b.up ? axisY - 46 - b.h : axisY + 46;
    svg += `<line x1="${x}" y1="${axisY}" x2="${x}" y2="${b.up ? axisY - 36 : axisY + 36}" stroke="${mix(accent, '#FFFFFF', 0.3)}" stroke-width="3"/>`;
    svg += `<circle cx="${x}" cy="${axisY}" r="15" fill="${accent}" stroke="#FFFFFF" stroke-width="4"/>`;
    svg += `<text x="${x}" y="${axisY + 6}" font-size="16" font-weight="700" fill="#FFFFFF" text-anchor="middle">${i + 1}</text>`;
    const y0 = top + whenSize;
    svg += textLines(b.whenL, tx, y0, whenSize, 1.25, `font-weight="700" fill="${accent}" text-anchor="${anchor}"`);
    svg += textLines(b.whatL, tx, y0 + b.whenL.length * whenSize * 1.25 + 8, whatSize, 1.3, `fill="${C.ink}" text-anchor="${anchor}"`);
  });
  svg += `<line x1="0" y1="${H - FOOT}" x2="${W}" y2="${H - FOOT}" stroke="${C.line}" stroke-width="2"/>`;
  svg += textLines(wrap(note, 22, W - 56, 2), 28, H - FOOT + 32, 22, 1.35, `fill="${C.ink2}"`);
  return svg + '</svg>';
}

// ------------------------------------------------------------------ 전력 비교 막대
const SIDE_SKIP = /출처|비고|근거|참고|설명|자료/;
const METRIC_HINT = /병력|군사|인원|함선|전함|함정|선박|전선|군함|함대|항공기|전투기|폭격기|전차|화포|대포|사상자|전사|피해|손실|부상|포로/;
const LOSS_WORD = /격파|격침|침몰|전사|손실|사상|피해|부상|포로|격추/;
function forcesData(table) {
  if (!table) return null;
  let { header, rows } = table;
  // 방향: 열 머리가 항목(병력·함선…)이면 행이 진영 → 뒤집는다
  const headerIsMetric = header.slice(1).filter((h) => METRIC_HINT.test(h)).length >= Math.max(1, Math.floor((header.length - 1) / 2));
  let sides, metrics;
  if (headerIsMetric) {
    const cols = header.map((h, i) => i).filter((i) => i > 0 && !SIDE_SKIP.test(header[i]));
    sides = rows.map((r) => clean(r[0]));
    metrics = cols.map((ci) => ({ name: clean(header[ci]), cells: rows.map((r) => r[ci] || '') }));
  } else {
    const cols = header.map((h, i) => i).filter((i) => i > 0 && !SIDE_SKIP.test(header[i]));
    sides = cols.map((ci) => clean(header[ci]));
    metrics = rows.map((r) => ({ name: clean(r[0]), cells: cols.map((ci) => r[ci] || '') }));
  }
  if (sides.length < 2 || sides.length > 4 || sides.some((s) => !s)) return null;
  const out = [];
  for (const m of metrics) {
    // 항목 이름이 수량 항목(병력·함선 등)일 때만, 손실 수치는 손실 항목에서만 쓴다(뜻이 다른 수치를 한 막대에 섞지 않기)
    if (!METRIC_HINT.test(m.name)) continue;
    if (!LOSS_WORD.test(m.name) && m.cells.some((c) => LOSS_WORD.test(c))) continue;
    const q = m.cells.map(parseQuantity);
    if (q.some((x) => !x)) continue;
    if (q.some((x) => x.unit !== q[0].unit)) continue;
    out.push({ name: m.name.replace(/\s*\(.*\)\s*$/, ''), unit: q[0].unit, values: q });
  }
  return out.length ? { sides, metrics: out.slice(0, 5) } : null;
}
function fmtNum(v) { return v >= 10000 && v % 1000 === 0 ? (v / 10000).toLocaleString('ko-KR') + '만' : v.toLocaleString('ko-KR'); }
function forcesSvg({ data, accent, note }) {
  const W = 1600, FOOT = 74;
  const nM = data.metrics.length, nS = data.sides.length;
  const barH = nS > 2 ? 34 : 44, gapB = 12, groupGap = 40, labelW = 300, valueW = 330, top = 96;
  const groupH = nS * barH + (nS - 1) * gapB + 46;
  const H = top + nM * groupH + (nM - 1) * groupGap + 40 + FOOT;
  const colors = [accent, '#6B7280', mix(accent, '#000000', 0.35), '#A0A7B1'];
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${FONT}">`;
  svg += `<rect width="${W}" height="${H}" fill="#FFFFFF"/>`;
  // 범례
  let lx = 40;
  data.sides.forEach((s, i) => {
    svg += `<rect x="${lx}" y="30" width="34" height="34" rx="6" fill="${colors[i]}"/>`;
    svg += `<text x="${lx + 46}" y="58" font-size="30" font-weight="700" fill="${C.ink}">${esc(s)}</text>`;
    lx += 46 + em(s) * 30 + 56;
  });
  svg += `<rect x="${lx}" y="30" width="60" height="34" rx="6" fill="${mix(colors[0], '#FFFFFF', 0.62)}" stroke="${colors[0]}" stroke-width="2" stroke-dasharray="6 4"/>`;
  svg += `<text x="${lx + 72}" y="58" font-size="26" fill="${C.ink2}">= 출처마다 다른 값(범위)</text>`;
  const barX = 40 + labelW, barW = W - barX - valueW - 40;
  data.metrics.forEach((m, gi) => {
    const gy = top + gi * (groupH + groupGap);
    const max = Math.max(...m.values.map((v) => v.max));
    svg += `<text x="40" y="${gy + 36}" font-size="30" font-weight="700" fill="${C.ink}">${esc(m.name)}</text>`;
    svg += `<text x="40" y="${gy + 72}" font-size="22" fill="${C.ink3}">단위: ${esc(m.unit)} · 이 항목 기준 축</text>`;
    m.values.forEach((v, si) => {
      const y = gy + 10 + si * (barH + gapB);
      const w0 = Math.max(3, barW * v.min / max), w1 = barW * v.max / max;
      svg += `<rect x="${barX}" y="${y}" width="${barW}" height="${barH}" fill="${C.sunken}" rx="4"/>`;
      if (v.max > v.min) svg += `<rect x="${barX}" y="${y}" width="${w1}" height="${barH}" rx="4" fill="${mix(colors[si], '#FFFFFF', 0.62)}" stroke="${colors[si]}" stroke-width="2" stroke-dasharray="6 4"/>`;
      svg += `<rect x="${barX}" y="${y}" width="${w0}" height="${barH}" rx="4" fill="${colors[si]}"/>`;
      const label = (v.approx ? '약 ' : '') + (v.max > v.min ? `${fmtNum(v.min)}~${fmtNum(v.max)}` : fmtNum(v.min)) + m.unit;
      svg += `<text x="${barX + Math.max(w1, w0) + 14}" y="${y + barH * 0.72}" font-size="${barH > 40 ? 28 : 24}" font-weight="700" fill="${C.ink}">${esc(label)}</text>`;
    });
  });
  svg += `<line x1="0" y1="${H - FOOT}" x2="${W}" y2="${H - FOOT}" stroke="${C.line}" stroke-width="2"/>`;
  svg += textLines(wrap(note, 22, W - 56, 2), 28, H - FOOT + 32, 22, 1.35, `fill="${C.ink2}"`);
  return { svg: svg + '</svg>' };
}

// ------------------------------------------------------------------ 이미지 복사
let PY = null;
function hasPil() {
  if (PY !== null) return PY;
  try { execFileSync('python3', ['-I', '-c', 'import PIL'], { stdio: 'ignore' }); PY = true; } catch { PY = false; }
  return PY;
}
const SHRINK_PY = `
import sys
from PIL import Image
src, dst, edge = sys.argv[1], sys.argv[2], int(sys.argv[3])
im = Image.open(src)
im.thumbnail((edge, edge))
if dst.lower().endswith(('.jpg', '.jpeg')):
    im.convert('RGB').save(dst, 'JPEG', quality=85, optimize=True, progressive=True)
else:
    im.save(dst, optimize=True)
`;
function copyImages(id) {
  const src = path.join(IMG_SRC, id);
  const dst = path.join(IMG_OUT, id);
  fs.rmSync(dst, { recursive: true, force: true });
  if (!fs.existsSync(src)) return { copied: 0, shrunk: 0, bytes: 0 };
  fs.mkdirSync(dst, { recursive: true });
  const man = readManifest(src);
  // "exclude": true 그림은 사이트에 복사하지 않는다(슬라이드·사이트·이미지 출처 어디에도 쓰지 않음)
  const excluded = new Set(readManifest(src, { all: true }).filter(isExcluded).map((m) => m.file));
  let copied = 0, shrunk = 0, bytes = 0;
  for (const f of fs.readdirSync(src)) {
    const from = path.join(src, f);
    if (fs.statSync(from).isDirectory() || f.startsWith('.') || excluded.has(f)) continue;
    const to = path.join(dst, f);
    const size = fs.statSync(from).size;
    const dim = /\.(png|jpe?g|gif|webp)$/i.test(f) ? imageSize(from) : null;
    if (dim && (size > 600 * 1024 || Math.max(dim.width, dim.height) > 1600) && hasPil()) {
      try { execFileSync('python3', ['-I', '-c', SHRINK_PY, from, to, '1600']); shrunk++; } catch { fs.copyFileSync(from, to); }
    } else fs.copyFileSync(from, to);
    bytes += fs.statSync(to).size;
    if (dim) copied++;
  }
  const missing = man.filter((m) => !fs.existsSync(path.join(dst, m.file))).map((m) => m.file);
  if (missing.length) warnings.push(`${id}: manifest에 있으나 파일 없음 — ${missing.join(', ')}`);
  return { copied, shrunk, bytes };
}

/** research/graphics/<id>/ → site/img/graphics/<id>/ : manifest에 적힌 PNG와 manifest.json. 바이트가 같으면 쓰지 않는다 */
function copyGraphics() {
  const out = { dirs: 0, files: 0, written: 0, bytes: 0 };
  const keepDirs = new Set();
  if (fs.existsSync(GFX_SRC)) {
    for (const d of fs.readdirSync(GFX_SRC).sort()) {
      const src = path.join(GFX_SRC, d);
      if (d.startsWith('.') || !fs.statSync(src).isDirectory()) continue;
      let man = [];
      try { man = JSON.parse(fs.readFileSync(path.join(src, 'manifest.json'), 'utf8')); } catch { warnings.push(`graphics/${d}: manifest.json 없음·읽기 오류 — 건너뜀`); continue; }
      if (!Array.isArray(man)) { warnings.push(`graphics/${d}: manifest.json이 배열이 아님 — 건너뜀`); continue; }
      const dst = path.join(GFX_OUT, d);
      fs.mkdirSync(dst, { recursive: true });
      keepDirs.add(d);
      const keep = new Set(['manifest.json']);
      for (const m of man) {
        if (!m || !m.file || !/\.png$/i.test(m.file)) continue;
        const from = path.join(src, path.basename(m.file));
        if (!fs.existsSync(from)) { warnings.push(`graphics/${d}: manifest에 있으나 파일 없음 — ${m.file}`); continue; }
        keep.add(path.basename(m.file));
      }
      for (const f of keep) {
        const from = path.join(src, f), to = path.join(dst, f);
        const buf = fs.readFileSync(from);
        out.files++; out.bytes += buf.length;
        if (fs.existsSync(to) && fs.readFileSync(to).equals(buf)) continue;
        fs.writeFileSync(to, buf); out.written++;
      }
      for (const f of fs.readdirSync(dst)) if (!keep.has(f)) fs.rmSync(path.join(dst, f), { recursive: true, force: true });
      out.dirs++;
    }
  }
  // research에서 없어진 폴더는 지운다
  if (fs.existsSync(GFX_OUT)) for (const d of fs.readdirSync(GFX_OUT)) if (!keepDirs.has(d)) fs.rmSync(path.join(GFX_OUT, d), { recursive: true, force: true });
  return out;
}

/**
 * 장 구분 아이콘: research/graphics/_icons 의 아이콘(kind icon, slot quiz·discussion·lesson·case) SVG를
 * 흰색·투명 바탕 256px PNG로 그려 site/img/icons/<slot>.png 에 둔다. deck-render가 강조색 사각형 위에 얹는다(군별 색과 무관).
 */
const ICON_OUT = path.join(ROOT, 'site/img/icons');
function buildIcons() {
  const out = { files: 0, written: 0 };
  const dir = path.join(GFX_SRC, '_icons');
  let man = [];
  try { man = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')); } catch { return out; }
  fs.mkdirSync(ICON_OUT, { recursive: true });
  const keep = new Set();
  for (const m of Array.isArray(man) ? man : []) {
    if (!m || m.kind !== 'icon' || !m.slot || !m.source_svg) continue;
    const from = path.join(dir, path.basename(m.source_svg));
    if (!fs.existsSync(from)) { warnings.push(`graphics/_icons: SVG 없음 — ${m.source_svg}`); continue; }
    // 선·면 색을 모두 흰색으로(none은 그대로)
    const svg = fs.readFileSync(from, 'utf8').replace(/(stroke|fill)="#[0-9A-Fa-f]{3,8}"/g, '$1="#FFFFFF"');
    const png = new Resvg(svg, { fitTo: { mode: 'width', value: 256 } }).render().asPng();
    const name = String(m.slot).replace(/[^a-z0-9-]/gi, '') + '.png';
    const to = path.join(ICON_OUT, name);
    keep.add(name); out.files++;
    if (fs.existsSync(to) && fs.readFileSync(to).equals(png)) continue;
    fs.writeFileSync(to, png); out.written++;
  }
  for (const f of fs.readdirSync(ICON_OUT)) if (!keep.has(f)) fs.rmSync(path.join(ICON_OUT, f), { recursive: true, force: true });
  return out;
}

// ------------------------------------------------------------------ 실행
const warnings = [];
fs.mkdirSync(GEN_OUT, { recursive: true });
fs.mkdirSync(IMG_OUT, { recursive: true });
const files = ['battles', 'films', 'heroes'].flatMap((d) => {
  const dir = path.join(RESEARCH, d);
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.md') && (d !== 'heroes' || isHeroFile(f))).sort().map((f) => path.join(dir, f)) : [];
}).filter((f) => !FILTERS.length || FILTERS.some((x) => path.basename(f).includes(x)));

const report = [];
const kept = [];
const ids = new Set();
// research/images 의 모든 폴더를 복사한다(영화 manifest가 {ref: 전투 id}로 다른 폴더를 가리킬 수 있으므로 자료 파일과 관계없이)
const copied = new Map();
if (fs.existsSync(IMG_SRC)) {
  for (const d of fs.readdirSync(IMG_SRC)) {
    if (d.startsWith('.') || !fs.statSync(path.join(IMG_SRC, d)).isDirectory()) continue;
    if (FILTERS.length && !files.some((f) => { const fm = parseFrontmatter(fs.readFileSync(f, 'utf8')).fm; return fm && (fm.id === d || manifestRefs(path.join(IMG_SRC, fm.id)).includes(d)); })) continue;
    copied.set(d, { ...copyImages(d), refs: manifestRefs(path.join(IMG_SRC, d)) });
  }
}
for (const [d, c] of copied) for (const r of c.refs) if (!fs.existsSync(path.join(IMG_SRC, r))) warnings.push(`${d}: manifest의 ref '${r}' 그림 폴더 없음`);
for (const file of files) {
  const rel = path.relative(ROOT, file).split(path.sep).join('/');
  const src = fs.readFileSync(file, 'utf8');
  const { fm, body } = parseFrontmatter(src);
  if (!fm || !fm.id) continue;
  const id = fm.id;
  const kind = rel.includes('/films/') ? 'film' : rel.includes('/heroes/') ? 'hero' : 'battle';
  const secs = parseSections(body);
  const extra = extraFrontmatter(src);
  const accent = accentOf(fm);
  const sourceHash = crypto.createHash('sha1').update(GRAPHICS_VERSION + '\n' + src).digest('hex').slice(0, 16);
  const meta = { id, source: rel, sourceHash, generatedAt: new Date().toISOString() };
  const done = [];
  const c = copied.get(id);
  if (c && c.copied) done.push(`사진 ${c.copied}개${c.shrunk ? `(줄임 ${c.shrunk})` : ''} ${(c.bytes / 1048576).toFixed(1)}MB`);
  if (c && c.refs.length) done.push(`그림 참조 ${c.refs.join(', ')}`);
  ids.add(id);
  const outId = kind === 'film' && files.some((f) => f !== file && f.includes('/battles/') && parseFrontmatter(fs.readFileSync(f, 'utf8')).fm?.id === id) ? 'film-' + id : id;
  const metaFile = path.join(GEN_OUT, `${outId}.json`);
  // 예전 그림(sourceHash 없음)은 검증된 덱과 어긋나지 않게 그대로 둔다(--update로 다시 그림)
  let old = null;
  try { old = fs.existsSync(metaFile) ? JSON.parse(fs.readFileSync(metaFile, 'utf8')) : null; } catch { old = null; }
  if (old && !old.sourceHash && !UPDATE) { kept.push(outId); if (done.length) report.push(`${outId}: ${done.join(', ')}`); continue; }
  // 위치도
  const pts = parseCoords(extra.coords);
  const genFiles = [];
  if (pts.length) {
    // 전쟁영웅은 장소(place) 대신 좌표 설명(coords 주석·coords_source)에서 대표 행적지 이름을 줄여 쓴다
    const hp = kind === 'hero' ? heroPlace(src, extra) : null;
    const place = hp ? hp.place : clean(String(fm.place || '').replace(/\s*\([^)]*\)/g, '').split(/[,，·/]/)[0]);
    const label = hp ? shortPlaceLabel(place) : place;
    const domestic = pts.every(inKorea);
    const f = path.join(GEN_OUT, `${outId}-map.png`);
    const r = toPng(mapSvg({ pts, label, accent, domestic, ...(hp ? { what: hp.memorial ? '기념 장소의 대표 위치' : '대표 행적지' } : {}) }), f);
    meta.map = { file: `img/generated/${outId}-map.png`, width: r.width, height: r.height, coords: pts, place,
      ...(hp ? { label, memorial: hp.memorial } : {}),
      caption: `위치도(개념)${place ? ' — ' + (hp ? (hp.memorial ? '기념 장소: ' : '대표 행적지: ') : '') + place : ''}`, credit: '지도 데이터: Natural Earth(퍼블릭 도메인) · 지점: 연구 자료 frontmatter coords',
      // 좌표 근거 전문은 '이미지 출처' 장·노트용(그림 아래 출처 줄은 짧게)
      creditFull: '지도 데이터: Natural Earth(퍼블릭 도메인) · 지점: 연구 자료 frontmatter coords' + (extra.coords_source ? `(${clean(extra.coords_source)})` : '') };
    genFiles.push(f); done.push('위치도');
  }
  // 연표
  const tl = parseTimeline(extra.timeline);
  if (tl.length >= 2) {
    const f = path.join(GEN_OUT, `${outId}-timeline.png`);
    const note = `${kind === 'hero' ? '생애 연표' : '연표'}: 연구 자료(${rel})의 timeline 기준 · 점 간격은 순서만 나타냄(시간 비례 아님)` + (tl.length > 12 ? ` · 주요 12개만 표시(전체 ${tl.length}개)` : '');
    const r = toPng(timelineSvg({ items: tl, accent, note }), f);
    meta.timeline = { file: `img/generated/${outId}-timeline.png`, width: r.width, height: r.height, items: tl, caption: kind === 'hero' ? '생애 연표' : '연표', credit: '연구 자료 timeline 기준(생성 도표)' };
    genFiles.push(f); done.push(`연표 ${tl.length}개`);
  }
  // 전력 비교 막대
  const fsec = secs['양측 전력 비교'];
  const table = fsec ? parseTable(fsec.lines.length ? fsec.lines : Object.values(fsec.subs).flat()) : null;
  const fd = forcesData(table);
  if (fd) {
    const f = path.join(GEN_OUT, `${outId}-forces.png`);
    const note = `출처: 연구 자료(${rel}) '양측 전력 비교' 표의 수치. 범위 막대는 출처마다 다른 값, 항목마다 축이 다름. 확인되지 않은 칸·종류가 섞인 칸은 제외.`;
    const { svg } = forcesSvg({ data: fd, accent, note });
    const r = toPng(svg, f);
    meta.forces = { file: `img/generated/${outId}-forces.png`, width: r.width, height: r.height, sides: fd.sides,
      metrics: fd.metrics.map((m) => ({ name: m.name, unit: m.unit, values: m.values.map((v) => v.text) })), caption: '양측 전력 비교(막대 도표)', credit: "연구 자료 '양측 전력 비교' 표 기준(생성 도표)" };
    genFiles.push(f); done.push(`전력 막대 ${fd.metrics.length}항목`);
  }
  // 이전에 만든 그림 중 이번에 만들지 않은 것은 지운다(자료에서 절이 빠진 경우)
  for (const k of ['map', 'timeline', 'forces']) {
    const f = path.join(GEN_OUT, `${outId}-${k}.png`);
    if (!meta[k] && fs.existsSync(f)) fs.rmSync(f);
  }
  if (meta.map || meta.timeline || meta.forces) {
    // 만든 시각만 다르면 그대로 둔다
    const same = old && JSON.stringify({ ...old, generatedAt: 0 }) === JSON.stringify({ ...meta, generatedAt: 0 });
    if (!same) fs.writeFileSync(metaFile, JSON.stringify(meta, null, 2) + '\n');
  } else if (fs.existsSync(metaFile)) fs.rmSync(metaFile);
  if (done.length) report.push(`${outId}: ${done.join(', ')}`);
}
// 그래픽(개념도·사례 일러스트·인용 카드·아이콘)은 자료 필터와 관계없이 전부 맞춘다(작고 빠름)
const gfx = copyGraphics();
if (gfx.dirs) report.push(`그래픽 research/graphics → site/img/graphics: 폴더 ${gfx.dirs}개, 파일 ${gfx.files}개(새로 씀 ${gfx.written}) ${(gfx.bytes / 1048576).toFixed(1)}MB`);
const icons = buildIcons();
if (icons.files) report.push(`장 구분 아이콘 → site/img/icons: ${icons.files}개(새로 씀 ${icons.written})`);
console.log(`그림 만들기: 자료 ${files.length}개 중 ${report.length}개${report.length ? '\n  ' + report.join('\n  ') : ''}`);
if (kept.length) console.log(`예전 생성 그림 그대로 둠 ${kept.length}개(검증된 덱이 쓰는 그림 — 다시 그리려면 --update): ${kept.join(', ')}`);
if (!fontFiles.length) console.log('경고: fonts/ 에 나눔스퀘어 네오가 없어 시스템 글꼴로 그렸습니다.');
if (warnings.length) console.log(`경고 ${warnings.length}건:\n  ` + warnings.join('\n  '));
