#!/usr/bin/env node
/**
 * 전술지도(작전 경과도) 그리기 (npm run maps)
 *
 *   node tools/build-maps.mjs                    # research/maps/*.json 전부
 *   node tools/build-maps.mjs dabudong           # id에 글자가 들어간 것만
 *   node tools/build-maps.mjs --update           # 내용이 같아도 다시 그리기(그래도 PNG는 바이트가 다를 때만 씀)
 *   node tools/build-maps.mjs --offline          # 고도 타일을 내려받지 않고 캐시만 쓰기
 *   node tools/build-maps.mjs --maps=<폴더> --out=<폴더>   # 시험용 입력(지도 데이터)·출력 폴더
 *
 * 입력: research/maps/<전투 id>.json (형식: research/maps/SCHEMA.md, 좌표는 [위도, 경도]). research/ 는 읽기만 한다.
 * 출력: site/img/maps/<id>/stage-<n>.png (1600×900, 16:9) + site/img/maps/<id>/maps.json(단계별 파일·제목·caption·steps·출처·tier·근사 설명)
 *
 * 바탕 지형: AWS 공개 고도 타일(Mapzen Terrain Tiles, Terrarium 형식: 고도 = R*256 + G + B/256 − 32768 m)을
 *   bbox에 맞는 줌(최대 13, 단계 확대는 14)으로 받아 research/maps/.cache/ 에 캐시(저장소에 넣지 않음)하고,
 *   land_threshold(선택, 기본 1m)보다 높은 곳을 육지로(낮은 땅의 작은 '바다' 조각은 지움), 음영기복, 옅은 등고선을 그린다.
 *   타일을 못 받으면(막힌 망) Natural Earth(world-atlas) 해안선으로 대신 그리고 경고한다(다음 실행 때 다시 시도).
 * 단계에 bbox(선택)가 있으면 그 범위만 확대해 그리고 귀퉁이에 '확대 위치(전체 범위)' 작은 지도를 넣는다.
 *   범위 밖으로 나가는 화살표는 가장자리에서 잘라 가장자리 화살촉으로 그린다.
 * 그 위에 단계별 places(지명·고지·강)·areas·lines(전선·방어선)·moves(기동 화살표: 아군 청색·적군 적색, label 선택,
 *   kind "current" 또는 unit 없는 neutral·naval은 회색 물결 조류 화살표)·
 *   units(milsymbol로 간소화한 부대 부호 + 한국어 라벨)·marks를 그리고, 범례·축척(등급 A만)·방위표·단계 제목·시각,
 *   아래에 "작전 경과도(근사) — 원본: …"(등급 A·B) 또는 "개념도 — 전해지는 전개"(등급 C)와 바탕 자료 출처를 적는다.
 * 라벨은 격자 비용(다른 글자·부호·화살표·선과 겹치는 정도)이 가장 작은 자리에 놓는다. 자리가 한 곳뿐인 바다·해협 이름(이 단계 글에 나오는 것)은
 *   먼저 놓고, 선 이름은 다른 선에 더 가까운 자리·자기 선을 가로지르는 자리를 피하며, 선 옆에 자리가 없으면 지시선을 단다.
 *   지도 제목·단계 글에 나오지 않는 '배경 지명'과 강·도로 이름은 다른 글자·부호를 덮을 자리밖에 없으면 뺀다(콘솔 '참고'에 적음).
 * 선·화살표·지역은 지도 칸 + 여유 40px로 잘라 SVG에 넣는다(멀리 뻗은 좌표는 resvg가 패닉함).
 * 다시 그리기: maps.json의 sourceHash(지도 데이터·그리기 코드 판)가 같고 그림이 다 있으면 건너뛴다. PNG는 내용이 같으면 쓰지 않는다.
 * 색·글꼴: site/css/tokens.css(아군 --color-accent, 적군 --color-danger, 글자색), deck-render.js의 군별 강조색, 저장소 fonts/ 의 나눔스퀘어 네오.
 */
import { loadCmap, useFallback } from './font-fallback.mjs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { parseFrontmatter } from './lib/research.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const optArg = (k, d) => { const a = process.argv.find((x) => x.startsWith('--' + k + '=')); return a ? path.resolve(a.slice(k.length + 3)) : d; };
const MAPS = optArg('maps', path.join(ROOT, 'research/maps'));
const OUT = optArg('out', path.join(ROOT, 'site/img/maps'));
const CACHE = optArg('cache', path.join(ROOT, 'research/maps/.cache'));
const FONTS = path.join(ROOT, 'fonts');
const FALLBACK_FONTS = path.join(ROOT, 'tools', 'fonts');
const FILTERS = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const UPDATE = process.argv.includes('--update');
const OFFLINE = process.argv.includes('--offline');
// 그리는 코드의 지문(이 파일 내용): 코드가 바뀌면 sourceHash가 바뀌어 다시 그린다
const MAPS_VERSION = crypto.createHash('sha1').update(fs.readFileSync(fileURLToPath(import.meta.url))).digest('hex').slice(0, 8);
const UA = 'political-training-edu/1.0 (educational materials)';
const TILE_URL = 'https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png';
const BASE_CREDIT = '고도: Mapzen Terrain Tiles(AWS Open Data, SRTM 등 퍼블릭 도메인 자료 기반)';
const BASE_INFO = {
  title: 'Mapzen Terrain Tiles (Terrarium)', credit: BASE_CREDIT,
  url: 'https://registry.opendata.aws/terrain-tiles/', attribution: 'https://github.com/tilezen/joerd/blob/master/docs/attribution.md',
  license: 'SRTM 등 퍼블릭 도메인 자료 기반(자료별 출처 표기: tilezen/joerd attribution)'
};

const { Resvg } = require('@resvg/resvg-js');
const { PNG } = require('pngjs');
const ms = require('milsymbol');

// ------------------------------------------------------------------ 디자인(tokens.css · deck-render.js)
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
  friendly: V['--color-accent'] || '#2A5BA8',
  friendlySoft: '#C9DAF2',
  enemy: V['--color-danger'] || '#B42318',
  enemySoft: '#F5CDC8',
  neutral: V['--color-text-tertiary'] || '#5F6670',
  neutralSoft: '#E4E1D8',
  area: V['--color-warning'] || '#8A5A00',
  water: '#4F86B8', waterText: '#2F5F8C',
  branch: {
    '육군': V['--branch-army'] || '#4A6B35', '해군': V['--branch-navy'] || '#1F4E86', '공군': V['--branch-airforce'] || '#1F6F8B',
    '해병대': V['--branch-marine'] || '#A33B3B', '합동': V['--branch-joint'] || '#5B4F94'
  }
};
const SIDE_COLOR = { friendly: C.friendly, enemy: C.enemy, neutral: C.neutral };
// 나눔스퀘어 네오(굵기 400·700·800·900). resvg는 글꼴 가족 이름 'NanumSquare Neo'와 font-weight로 굵기를 고른다(500→400, 600→700).
const FONT = 'NanumSquare Neo';
const fontFiles = ['NanumSquareNeo-bRg.ttf', 'NanumSquareNeo-cBd.ttf', 'NanumSquareNeo-dEb.ttf', 'NanumSquareNeo-eHv.ttf'].map((f) => path.join(FONTS, f)).filter((f) => fs.existsSync(f))
  // 나눔스퀘어 네오에 없는 글자(é·ô 같은 악센트 라틴, 키릴·그리스 문자)가 든 글은 tools/fonts 의 Pretendard로 그린다(font-fallback.mjs)
  .concat(['Pretendard-Regular.otf', 'Pretendard-Bold.otf'].map((f) => path.join(FALLBACK_FONTS, f)).filter((f) => fs.existsSync(f)));
const FONT_CMAP = fs.existsSync(path.join(FONTS, 'NanumSquareNeo-bRg.ttf')) ? loadCmap(path.join(FONTS, 'NanumSquareNeo-bRg.ttf')) : null;
const FALLBACK_FILE = fontFiles.find((f) => /Pretendard-Regular/.test(f));
const FALLBACK_FAMILY = FALLBACK_FILE ? 'Pretendard' : null;
const FALLBACK_CMAP = FALLBACK_FILE ? loadCmap(FALLBACK_FILE) : null;

function mix(hex, to, t) {
  const a = parseInt(hex.replace('#', ''), 16), b = parseInt(to.replace('#', ''), 16);
  const ch = (s) => Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t);
  return '#' + ((1 << 24) + (ch(16) << 16) + (ch(8) << 8) + ch(0)).toString(16).slice(1).toUpperCase();
}
const rgb = (hex) => { const n = parseInt(hex.replace('#', ''), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const f1 = (v) => (Math.round(v * 10) / 10).toString();
// 글자 폭 추정(배치·줄바꿈용, 약간 넉넉히, 나눔스퀘어 네오 Bold 실측 기준): 한글 1em(실측 0.95), 대문자 0.74em, 숫자 0.69em, 소문자 0.6em, 공백 0.3em
function em(s) { let w = 0; for (const ch of String(s)) { const c = ch.codePointAt(0); w += c === 32 ? 0.3 : c >= 0x1100 ? 1 : /[A-Z]/.test(ch) ? 0.74 : /[0-9]/.test(ch) ? 0.69 : /[.,·:;'()\-~]/.test(ch) ? 0.36 : 0.6; } return w; }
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
  const out = [];
  for (let l of lines) {
    while (em(l) * size > width && l.length > 1) {
      let k = l.length;
      while (k > 1 && em(l.slice(0, k)) * size > width) k--;
      out.push(l.slice(0, k)); l = l.slice(k);
    }
    out.push(l);
  }
  if (maxLines && out.length > maxLines) { const keep = out.slice(0, maxLines); let last = keep[maxLines - 1]; while (last.length > 1 && em(last + '…') * size > width) last = last.slice(0, -1); keep[maxLines - 1] = last + '…'; return keep; }
  return out;
}
function clip(text, size, width) { let t = String(text); if (em(t) * size <= width) return t; while (t.length > 1 && em(t + '…') * size > width) t = t.slice(0, -1); return t + '…'; }

// ------------------------------------------------------------------ 웹 메르카토르
const mxOf = (lon) => (lon + 180) / 360;
const myOf = (lat) => { const s = Math.sin(Math.max(-85, Math.min(85, lat)) * Math.PI / 180); return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); };
const latOf = (y) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180 / Math.PI;
const EARTH = 40075016.686;
// 육지로 볼 고도(m, 이보다 높으면 육지): 지도 파일의 land_threshold, 없으면 1.
// 연안·해협 타일은 수심 없이 0~2m 잡음만 담는 곳이 많아 0m 기준이면 물길이 얼룩으로 끊긴다.
const LAND_DEFAULT = 1;

// ------------------------------------------------------------------ 화면 배치
const W = 1600, H = 900, FOOT = 64;
/** bbox [남, 서, 북, 동] → 화면 배치와 투영. 세로로 긴(또는 정사각에 가까운) 범위는 오른쪽 설명 칸, 가로로 긴 범위는 위쪽 제목 띠 */
function makeLayout(bbox) {
  const [S, Wl, N, E] = bbox;
  let X0 = mxOf(Wl), X1 = mxOf(E), Y0 = myOf(N), Y1 = myOf(S);
  // 가장자리 여유 4%
  const px = (X1 - X0) * 0.04, py = (Y1 - Y0) * 0.04;
  X0 -= px; X1 += px; Y0 -= py; Y1 += py;
  const a = (X1 - X0) / (Y1 - Y0);
  const mapH0 = H - FOOT;
  let L;
  if (a * mapH0 <= W - 400) {
    const PW = Math.round(Math.min(500, Math.max(430, W - a * mapH0)));
    L = { kind: 'panel', map: { x: 0, y: 0, w: W - PW, h: mapH0 }, panel: { x: W - PW, y: 0, w: PW, h: mapH0 } };
  } else {
    const HEAD = 86;
    L = { kind: 'wide', head: { x: 0, y: 0, w: W, h: HEAD }, map: { x: 0, y: HEAD, w: W, h: mapH0 - HEAD } };
  }
  return fitLayout(L, X0, X1, Y0, Y1);
}
/** 그림 칸 비율에 맞춰 범위(메르카토르 0~1)를 넓히고(지정 범위는 모두 들어간다) 투영을 붙인다 */
function fitLayout(L, X0, X1, Y0, Y1) {
  const t = L.map.w / L.map.h;
  const cx = (X0 + X1) / 2, cy = (Y0 + Y1) / 2;
  let hw = (X1 - X0) / 2, hh = (Y1 - Y0) / 2;
  if (hw / hh < t) hw = hh * t; else hh = hw / t;
  L.X0 = cx - hw; L.X1 = cx + hw; L.Y0 = cy - hh; L.Y1 = cy + hh;
  L.latC = latOf(cy);
  L.mPerPx = (L.X1 - L.X0) * EARTH * Math.cos(L.latC * Math.PI / 180) / L.map.w;
  L.proj = (c) => [L.map.x + (mxOf(c[1]) - L.X0) / (L.X1 - L.X0) * L.map.w, L.map.y + (myOf(c[0]) - L.Y0) / (L.Y1 - L.Y0) * L.map.h];
  return L;
}
/** 단계 확대: 단계에 "bbox": [남, 서, 북, 동] 이 있으면 그 단계만 그 범위로 그린다(화면 배치는 전체 지도와 같게). 없으면 null */
function stageView(stage, L0) {
  const b = stage.bbox;
  if (!(Array.isArray(b) && b.length === 4 && b.every((v) => Number.isFinite(+v)) && +b[0] < +b[2] && +b[1] < +b[3])) return null;
  const [S, Wl, N, E] = b.map(Number);
  return fitLayout({ kind: L0.kind, map: L0.map, panel: L0.panel, head: L0.head }, mxOf(Wl), mxOf(E), myOf(N), myOf(S));
}
/** 확대 권유: 단계 요소가 전체 범위의 좁은 곳(가로·세로 모두 40% 이하)에 몰려 있으면 알맞은 bbox [남, 서, 북, 동] */
function zoomHint(stage, L0) {
  const pts = [];
  for (const u of stage.units || []) if (u.coord) pts.push(u.coord);
  for (const m of stage.moves || []) for (const c of m.path || []) pts.push(c);
  for (const l of stage.lines || []) for (const c of l.path || []) pts.push(c);
  for (const k of stage.marks || []) if (k.coord) pts.push(k.coord);
  const ok = pts.filter((c) => Array.isArray(c) && Number.isFinite(+c[0]) && Number.isFinite(+c[1]));
  if (ok.length < 3) return null;
  const la = ok.map((c) => +c[0]), lo = ok.map((c) => +c[1]);
  let s0 = Math.min(...la), n0 = Math.max(...la), w0 = Math.min(...lo), e0 = Math.max(...lo);
  const fx = (mxOf(e0) - mxOf(w0)) / (L0.X1 - L0.X0), fy = (myOf(s0) - myOf(n0)) / (L0.Y1 - L0.Y0);
  if (fx > 0.4 || fy > 0.4) return null;
  const pl = Math.max((n0 - s0) * 0.4, 0.002), pw = Math.max((e0 - w0) * 0.4, 0.002);
  return [s0 - pl, w0 - pw, n0 + pl, e0 + pw].map((v) => Math.round(v * 1e3) / 1e3);
}

// ------------------------------------------------------------------ 고도 타일(Terrarium)
function chooseZoom(L, maxZ = 13) {
  let z = 6;
  for (; z < maxZ; z++) if ((L.X1 - L.X0) * 256 * 2 ** z >= L.map.w * 0.8) break;
  // 타일이 너무 많으면 줌을 낮춘다(160장 이하)
  while (z > 5) {
    const n = (Math.floor(L.X1 * 2 ** z) - Math.floor(L.X0 * 2 ** z) + 1) * (Math.floor(L.Y1 * 2 ** z) - Math.floor(L.Y0 * 2 ** z) + 1);
    if (n <= 160) break;
    z--;
  }
  return z;
}
const tileFile = (z, x, y) => path.join(CACHE, 'terrarium', String(z), String(x), `${y}.png`);
function readTile(f) {
  try { const p = PNG.sync.read(fs.readFileSync(f)); return p.width === 256 && p.height === 256 ? p : null; } catch { return null; }
}
let curlOk = null;
/** 캐시에 없는 타일을 curl로 받는다(프록시·인증서는 curl이 환경 설정을 따른다). 받은 수, 실패 수 */
function fetchTiles(list) {
  if (!list.length || OFFLINE) return { got: 0, failed: list.length };
  if (curlOk === false) return { got: 0, failed: list.length };
  let got = 0;
  for (let i = 0; i < list.length; i += 24) {
    const part = list.slice(i, i + 24);
    const args = ['-sS', '--fail', '--retry', '2', '--connect-timeout', '15', '--max-time', '60', '--parallel', '--parallel-max', '6', '--create-dirs', '-A', UA];
    for (const t of part) args.push('-o', tileFile(t.z, t.x, t.y) + '.part', TILE_URL.replace('{z}', t.z).replace('{x}', t.x).replace('{y}', t.y));
    try { execFileSync('curl', args, { stdio: ['ignore', 'ignore', 'pipe'], timeout: 300000 }); curlOk = true; }
    catch (e) { if (curlOk === null && /not found|ENOENT/i.test(String(e.message))) curlOk = false; }
    for (const t of part) {
      const f = tileFile(t.z, t.x, t.y);
      if (fs.existsSync(f + '.part')) {
        if (readTile(f + '.part')) { fs.renameSync(f + '.part', f); got++; } else fs.rmSync(f + '.part');
      }
    }
  }
  return { got, failed: list.length - got };
}
/** 그림 칸 크기의 고도 격자(Float32Array, 미터). 타일이 하나도 없으면 null */
function elevationGrid(L, z) {
  const n = 2 ** z;
  const tx0 = Math.floor(L.X0 * n), tx1 = Math.floor(L.X1 * n - 1e-12), ty0 = Math.floor(L.Y0 * n), ty1 = Math.floor(L.Y1 * n - 1e-12);
  const want = [];
  for (let x = tx0; x <= tx1; x++) for (let y = ty0; y <= ty1; y++) if (!fs.existsSync(tileFile(z, x, y))) want.push({ z, x: ((x % n) + n) % n, y });
  const fetched = fetchTiles(want);
  const MW = (tx1 - tx0 + 1) * 256, MH = (ty1 - ty0 + 1) * 256;
  const mosaic = new Float32Array(MW * MH).fill(NaN);
  let have = 0, missing = 0;
  for (let x = tx0; x <= tx1; x++) for (let y = ty0; y <= ty1; y++) {
    const p = readTile(tileFile(z, ((x % n) + n) % n, y));
    if (!p) { missing++; continue; }
    have++;
    const ox = (x - tx0) * 256, oy = (y - ty0) * 256;
    for (let j = 0; j < 256; j++) for (let i = 0; i < 256; i++) {
      const k = (j * 256 + i) * 4;
      mosaic[(oy + j) * MW + ox + i] = p.data[k] * 256 + p.data[k + 1] + p.data[k + 2] / 256 - 32768;
    }
  }
  if (!have) return { grid: null, zoom: z, tiles: 0, missing, fetched };
  const w = L.map.w, h = L.map.h;
  const grid = new Float32Array(w * h);
  for (let py = 0; py < h; py++) {
    const gy = (L.Y0 + (py + 0.5) / h * (L.Y1 - L.Y0)) * n * 256 - ty0 * 256 - 0.5;
    const y0 = Math.max(0, Math.min(MH - 1, Math.floor(gy))), y1 = Math.min(MH - 1, y0 + 1), fy = Math.max(0, Math.min(1, gy - y0));
    for (let px = 0; px < w; px++) {
      const gx = (L.X0 + (px + 0.5) / w * (L.X1 - L.X0)) * n * 256 - tx0 * 256 - 0.5;
      const x0 = Math.max(0, Math.min(MW - 1, Math.floor(gx))), x1 = Math.min(MW - 1, x0 + 1), fx = Math.max(0, Math.min(1, gx - x0));
      const a = mosaic[y0 * MW + x0], b = mosaic[y0 * MW + x1], c = mosaic[y1 * MW + x0], d = mosaic[y1 * MW + x1];
      grid[py * w + px] = (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
    }
  }
  return { grid, zoom: z, tiles: have, missing, fetched };
}
function blur(src, w, h, r) {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0, n = 0;
    for (let k = -r; k <= r; k++) { const v = src[y * w + Math.max(0, Math.min(w - 1, x + k))]; if (v === v) { s += v; n++; } }
    tmp[y * w + x] = n ? s / n : NaN;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0, n = 0;
    for (let k = -r; k <= r; k++) { const v = tmp[Math.max(0, Math.min(h - 1, y + k)) * w + x]; if (v === v) { s += v; n++; } }
    out[y * w + x] = n ? s / n : NaN;
  }
  return out;
}
/** 정사각 창(반지름 k) 침식(erode=true: 창 안이 모두 1)·팽창(창 안에 1이 하나라도). 칸 밖은 무시 */
function morph(src, w, h, k, erode) {
  const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
  const pass = (get, set, n, m) => {
    for (let j = 0; j < m; j++) {
      let ones = 0, cnt = 0;
      for (let i = 0; i < Math.min(n, k); i++) { ones += get(j, i); cnt++; }
      for (let i = 0; i < n; i++) {
        const add = i + k, del = i - k - 1;
        if (add < n) { ones += get(j, add); cnt++; }
        if (del >= 0) { ones -= get(j, del); cnt--; }
        set(j, i, erode ? (ones === cnt ? 1 : 0) : (ones > 0 ? 1 : 0));
      }
    }
  };
  pass((y, x) => src[y * w + x], (y, x, v) => { tmp[y * w + x] = v; }, w, h);
  pass((x, y) => tmp[y * w + x], (x, y, v) => { out[y * w + x] = v; }, h, w);
  return out;
}
/** 고도 격자 → 바탕 그림(RGBA): 육지(옅은 단계 색 × 음영기복) · 바다 · 해안선 · 옅은 등고선 */
function terrainRaster(E0, L, LAND = LAND_DEFAULT) {
  const w = L.map.w, h = L.map.h;
  // 해안 근처 바다는 자료에 따라 0m 언저리(0~2m) 잡음만 있고 수심이 없다 → 살짝 흐린 격자에서 LAND 이하를 바다로
  const E = blur(E0, w, h, 1);
  // 잡티 정리(열림 연산): 해발 LAND 이하 칸에서 가는 물길(폭 2k px 미만)로만 이어진 작은 '바다' 얼룩(낮은 논·간척지)을 육지로 돌린다.
  // 지도 가장자리에 닿거나 넓은 물(해협·만)은 그대로 둔다.
  {
    const N = w * h;
    const M = new Uint8Array(N);
    for (let i = 0; i < N; i++) M[i] = E[i] - LAND <= 0 ? 1 : 0;
    const k = Math.max(1, Math.min(8, Math.round(40 / Math.max(1, L.mPerPx))));
    const ER = morph(M, w, h, k, true);
    const minPx = Math.max(40, Math.min(N * 0.003, (500 / Math.max(1, L.mPerPx)) ** 2));
    const keep = new Uint8Array(N), seen = new Uint8Array(N), stack = new Int32Array(N);
    for (let i0 = 0; i0 < N; i0++) {
      if (seen[i0] || !ER[i0]) continue;
      let sp = 0, edge = false;
      const comp = [];
      stack[sp++] = i0; seen[i0] = 1;
      while (sp) {
        const i = stack[--sp]; comp.push(i);
        const x = i % w, y = (i - x) / w;
        if (x <= k || y <= k || x >= w - 1 - k || y >= h - 1 - k) edge = true;
        if (x > 0 && !seen[i - 1] && ER[i - 1]) { seen[i - 1] = 1; stack[sp++] = i - 1; }
        if (x < w - 1 && !seen[i + 1] && ER[i + 1]) { seen[i + 1] = 1; stack[sp++] = i + 1; }
        if (y > 0 && !seen[i - w] && ER[i - w]) { seen[i - w] = 1; stack[sp++] = i - w; }
        if (y < h - 1 && !seen[i + w] && ER[i + w]) { seen[i + w] = 1; stack[sp++] = i + w; }
      }
      if (edge || comp.length >= minPx) for (const i of comp) keep[i] = 1;
    }
    const DL = morph(keep, w, h, k, false);
    for (let i = 0; i < N; i++) if (M[i] && !DL[i]) E[i] = LAND + 2;
  }
  const r = Math.max(1, Math.min(4, Math.round(55 / Math.max(1, L.mPerPx))));
  const S = blur(E0, w, h, r + 1);
  let maxE = 1, minE = 0;
  for (let i = 0; i < S.length; i++) { const v = S[i]; if (v === v) { if (v > maxE) maxE = v; if (v < minE) minE = v; } }
  const relief = Math.max(30, maxE - Math.max(0, minE));
  const interval = [10, 20, 25, 50, 100, 200, 250, 500].find((iv) => relief / iv <= 16) || 500;
  const cs = L.mPerPx;
  // 넓은 범위는 기복을 과장하고, 크게 확대한 범위(1px이 5m보다 작음)는 덜 진하게
  const zf = Math.min(5, Math.max(1, 520 / Math.max(relief, 60))) * Math.min(1, Math.max(0.3, cs / 10));
  const zen = (90 - 45) * Math.PI / 180, az = (360 - 315 + 90) * Math.PI / 180;
  const cz = Math.cos(zen), sz = Math.sin(zen);
  const LOW = rgb('#F2F3EA'), HIGH = rgb('#E7DDCA'), SEA0 = rgb('#DDEAF5'), SEA1 = rgb('#CCDEEE'), COAST = rgb('#7896B2'), CONT = rgb('#8A775F'), NODATA = rgb('#ECEDEE');
  const data = Buffer.alloc(w * h * 4);
  const at = (x, y) => { const v = S[Math.max(0, Math.min(h - 1, y)) * w + Math.max(0, Math.min(w - 1, x))]; return v === v ? v : 0; };
  const ev = (x, y) => E[Math.max(0, Math.min(h - 1, y)) * w + Math.max(0, Math.min(w - 1, x))];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, k = i * 4;
    const e = E[i] - LAND;
    let col;
    if (e !== e) col = NODATA.slice();
    else if (e <= 0) {
      const t = Math.min(1, Math.max(0, -E[i] / 40));
      col = [0, 1, 2].map((c) => SEA0[c] * (1 - t) + SEA1[c] * t);
    } else {
      const t = Math.sqrt(Math.min(1, Math.max(0, S[i]) / Math.max(200, maxE)));
      col = [0, 1, 2].map((c) => LOW[c] * (1 - t) + HIGH[c] * t);
      // 음영기복(Horn): 북서쪽 빛, 겹쳐 그리는 부호·글자가 묻히지 않게 약하게
      const a = at(x - 1, y - 1), b = at(x, y - 1), c = at(x + 1, y - 1), d = at(x - 1, y), f = at(x + 1, y), g = at(x - 1, y + 1), hh = at(x, y + 1), ii = at(x + 1, y + 1);
      const dzdx = ((c + 2 * f + ii) - (a + 2 * d + g)) / (8 * cs), dzdy = ((g + 2 * hh + ii) - (a + 2 * b + c)) / (8 * cs);
      const slope = Math.atan(zf * Math.hypot(dzdx, dzdy));
      const aspect = Math.atan2(dzdy, -dzdx);
      const hs = cz * Math.cos(slope) + sz * Math.sin(slope) * Math.cos(az - aspect);
      const m = Math.max(0.74, Math.min(1.05, 1 + 0.72 * (hs - cz)));
      col = col.map((v) => Math.min(255, v * m));
      // 등고선(거리 기반 부드러운 선), 다섯 번째마다 조금 진하게
      const v = S[i] / interval, fr = v - Math.round(v);
      const gx = (f - d) / 2 / interval, gy = (hh - b) / 2 / interval, gm = Math.hypot(gx, gy);
      if (gm > 1e-6 && Math.round(v) > 0) {
        const dist = Math.abs(fr) / gm;
        const idx = Math.round(v) % 5 === 0;
        const al = Math.max(0, Math.min(1, (idx ? 1.25 : 0.95) - dist)) * (idx ? 0.36 : 0.2);
        if (al > 0) col = col.map((cv, ci) => cv * (1 - al) + CONT[ci] * al);
      }
    }
    // 해안선(이웃 칸과 육지·바다가 실제로 갈리는 곳만)
    const cross = e === e && ((ev(x + 1, y) - LAND) * e <= 0 || (ev(x - 1, y) - LAND) * e <= 0 || (ev(x, y + 1) - LAND) * e <= 0 || (ev(x, y - 1) - LAND) * e <= 0);
    if (cross) {
      const ex = (ev(x + 1, y) - ev(x - 1, y)) / 2, ey = (ev(x, y + 1) - ev(x, y - 1)) / 2;
      const gm = Math.hypot(ex, ey);
      if (gm > 1e-6 && ex === ex && ey === ey) {
        const dist = Math.abs(e) / gm;
        const al = Math.max(0, Math.min(1, 1.1 - dist)) * 0.75;
        if (al > 0) col = col.map((cv, ci) => cv * (1 - al) + COAST[ci] * al);
      }
    }
    data[k] = Math.round(col[0]); data[k + 1] = Math.round(col[1]); data[k + 2] = Math.round(col[2]); data[k + 3] = 255;
  }
  const png = PNG.sync.write({ width: w, height: h, data, colorType: 2, inputColorType: 6, inputHasAlpha: true });
  return { href: 'data:image/png;base64,' + png.toString('base64'), interval, maxE: Math.round(maxE) };
}
/** 타일이 없을 때: Natural Earth 10m 해안선(world-atlas)으로 육지·바다만 */
function fallbackLand(L) {
  try {
    const { geoMercator, geoPath } = require('d3-geo');
    const topojson = require('topojson-client');
    const land = topojson.feature(...(() => { const t = JSON.parse(fs.readFileSync(require.resolve('world-atlas/land-10m.json'), 'utf8')); return [t, t.objects.land]; })());
    const k = L.map.w / ((L.X1 - L.X0) * 2 * Math.PI);
    const proj = geoMercator().scale(k).translate([L.map.x - k * (L.X0 * 2 * Math.PI - Math.PI), L.map.y + (0.5 - L.Y0) * 2 * Math.PI * k])
      .clipExtent([[L.map.x, L.map.y], [L.map.x + L.map.w, L.map.y + L.map.h]]);
    return geoPath(proj)(land) || '';
  } catch { return ''; }
}

// ------------------------------------------------------------------ 라벨 배치 격자
const CELL = 5;
class CostGrid {
  constructor() { this.gw = Math.ceil(W / CELL); this.gh = Math.ceil(H / CELL); this.g = new Float32Array(this.gw * this.gh); }
  rect(x, y, w, h, wt) {
    const a = Math.max(0, Math.floor(x / CELL)), b = Math.min(this.gw - 1, Math.floor((x + w) / CELL));
    const c = Math.max(0, Math.floor(y / CELL)), d = Math.min(this.gh - 1, Math.floor((y + h) / CELL));
    for (let j = c; j <= d; j++) for (let i = a; i <= b; i++) this.g[j * this.gw + i] += wt;
  }
  disc(x, y, r, wt) { this.rect(x - r, y - r, 2 * r, 2 * r, wt); }
  /** 기울어진 띠 안 가장 큰 값 */
  maxSeg(p0, p1, width) {
    const r = width / 2, n = Math.max(1, Math.ceil(Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) / (CELL * 0.8)));
    let m = 0;
    for (let k = 0; k <= n; k++) { const x = p0[0] + (p1[0] - p0[0]) * k / n, y = p0[1] + (p1[1] - p0[1]) * k / n; m = Math.max(m, this.max(x - r, y - r, 2 * r, 2 * r)); }
    return m;
  }
  /** 칸 안 가장 큰 값(기호가 이미 다른 글자에 덮였는지 볼 때) */
  max(x, y, w, h) {
    let m = 0;
    for (let j = Math.max(0, Math.floor(y / CELL)); j <= Math.min(this.gh - 1, Math.floor((y + h) / CELL)); j++) for (let i = Math.max(0, Math.floor(x / CELL)); i <= Math.min(this.gw - 1, Math.floor((x + w) / CELL)); i++) m = Math.max(m, this.g[j * this.gw + i]);
    return m;
  }
  /** own(Set)을 주면 이 선이 차지한 칸 번호를 모은다 — 그 선의 글자는 자기 선과 겹치는 값을 치지 않는다 */
  polyline(pts, width, wt, own) {
    const r = width / 2;
    for (let s = 1; s < pts.length; s++) {
      const [x0, y0] = pts[s - 1], [x1, y1] = pts[s];
      const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / (CELL * 0.8)));
      for (let k = 0; k <= n; k++) {
        const x = x0 + (x1 - x0) * k / n, y = y0 + (y1 - y0) * k / n;
        const a = Math.max(0, Math.floor((x - r) / CELL)), b = Math.min(this.gw - 1, Math.floor((x + r) / CELL));
        const c = Math.max(0, Math.floor((y - r) / CELL)), d = Math.min(this.gh - 1, Math.floor((y + r) / CELL));
        for (let j = c; j <= d; j++) for (let i = a; i <= b; i++) { const q = j * this.gw + i; this.g[q] = Math.max(this.g[q], wt); if (own) own.add(q); }
      }
    }
  }
  /** 칸 값 — 자기 선(own)의 칸이면 선·화살표·강 몫(WT.arrow 이하)은 빼고 본다 */
  val(q, own) { const v = this.g[q]; return own && own.has(q) && v <= WT.arrow ? 0 : v; }
  /** 기울어진 글자 띠(p0→p1, 폭 width)의 비용 */
  costSeg(p0, p1, width, own) {
    const r = width / 2, seen = new Set();
    let s = 0;
    const n = Math.max(1, Math.ceil(Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) / (CELL * 0.8)));
    for (let k = 0; k <= n; k++) {
      const x = p0[0] + (p1[0] - p0[0]) * k / n, y = p0[1] + (p1[1] - p0[1]) * k / n;
      for (let j = Math.floor((y - r) / CELL); j <= Math.floor((y + r) / CELL); j++) for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++) {
        const q = j * 100000 + i;
        if (seen.has(q)) continue;
        seen.add(q);
        s += i < 0 || j < 0 || i >= this.gw || j >= this.gh ? 5000 : this.val(j * this.gw + i, own);
      }
    }
    return s;
  }
  cost(x, y, w, h, own) {
    const a = Math.floor(x / CELL), b = Math.floor((x + w) / CELL), c = Math.floor(y / CELL), d = Math.floor((y + h) / CELL);
    let s = 0;
    for (let j = c; j <= d; j++) for (let i = a; i <= b; i++) {
      if (i < 0 || j < 0 || i >= this.gw || j >= this.gh) { s += 5000; continue; }
      s += this.val(j * this.gw + i, own);
    }
    return s;
  }
}
const WT = { hard: 2000, label: 1500, symbol: 400, marker: 250, leader: 200, arrow: 60, line: 45, river: 14 };

// ------------------------------------------------------------------ 곡선·화살표
function quad(a, c, b, n) { const out = []; for (let i = 0; i <= n; i++) { const t = i / n, u = 1 - t; out.push([u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]); } return out; }
function catmull(pts, seg) {
  const out = [];
  const P = [pts[0], ...pts, pts[pts.length - 1]];
  for (let i = 1; i < P.length - 2; i++) {
    const [p0, p1, p2, p3] = [P[i - 1], P[i], P[i + 1], P[i + 2]];
    for (let k = 0; k < seg; k++) {
      const t = k / seg, t2 = t * t, t3 = t2 * t;
      out.push([0, 1].map((c) => 0.5 * ((2 * p1[c]) + (-p0[c] + p2[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2 + (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t3)));
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}
/** 기동 경로 → 매끈한 점 목록(두 점이면 옆으로 살짝 휜 곡선) */
function smoothPath(pts, bend = 0.16) {
  if (pts.length < 2) return pts;
  if (pts.length === 2) {
    const [a, b] = pts; const dx = b[0] - a[0], dy = b[1] - a[1]; const len = Math.hypot(dx, dy) || 1;
    const c = [(a[0] + b[0]) / 2 - dy / len * bend * len, (a[1] + b[1]) / 2 + dx / len * bend * len];
    return quad(a, c, b, 28);
  }
  return catmull(pts, 14);
}
/** 점과 폴리라인 사이 거리 */
function distToPath(p, P) {
  let m = Infinity;
  for (let i = 1; i < P.length; i++) {
    const [ax, ay] = P[i - 1], [bx, by] = P[i], dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / l2)) : 0;
    m = Math.min(m, Math.hypot(p[0] - ax - t * dx, p[1] - ay - t * dy));
  }
  return m;
}
function pathLen(P) { let s = 0; for (let i = 1; i < P.length; i++) s += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]); return s; }
/** 처음부터 거리 d 지점에서 자른 앞부분 */
function cutAt(P, d) {
  const out = [P[0]]; let s = 0;
  for (let i = 1; i < P.length; i++) {
    const l = Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]);
    if (s + l >= d) { const t = (d - s) / (l || 1); out.push([P[i - 1][0] + (P[i][0] - P[i - 1][0]) * t, P[i - 1][1] + (P[i][1] - P[i - 1][1]) * t]); return out; }
    s += l; out.push(P[i]);
  }
  return out;
}
/** 경로 위 비율 t 지점과 그 방향 */
function pointAt(P, t) {
  const L = pathLen(P) * t; let s = 0;
  for (let i = 1; i < P.length; i++) {
    const l = Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]);
    if (s + l >= L) { const u = (L - s) / (l || 1); return { x: P[i - 1][0] + (P[i][0] - P[i - 1][0]) * u, y: P[i - 1][1] + (P[i][1] - P[i - 1][1]) * u, dx: (P[i][0] - P[i - 1][0]) / (l || 1), dy: (P[i][1] - P[i - 1][1]) / (l || 1) }; }
    s += l;
  }
  const n = P.length - 1; const l = Math.hypot(P[n][0] - P[n - 1][0], P[n][1] - P[n - 1][1]) || 1;
  return { x: P[n][0], y: P[n][1], dx: (P[n][0] - P[n - 1][0]) / l, dy: (P[n][1] - P[n - 1][1]) / l };
}
const dOf = (P) => 'M' + P.map((p) => f1(p[0]) + ' ' + f1(p[1])).join(' L');
const MOVE_STYLE = {
  attack: { w: 15, name: '공격' }, flank: { w: 13, name: '우회·포위' }, advance: { w: 11, name: '이동·진출' }, naval: { w: 11, name: '해상 기동' },
  landing: { w: 15, name: '상륙', double: true }, withdraw: { w: 10, name: '철수·후퇴', dash: '20 12' }, air: { w: 6, name: '공중 기동', dash: '4 9' },
  current: { w: 5, name: '조류·해류', wave: true }
};
const CURRENT_COLOR = '#66717D';
/** 조류·해류: 회색 물결 선 + 작은 화살촉 */
function currentSvg(P, color) {
  const hl = 24, hw = 13;
  const total = pathLen(P);
  if (total < hl + 10) return { svg: '', body: P };
  const bodyLen = total - hl * 0.8;
  const pts = [];
  for (let d = 0; d <= bodyLen; d += 3) {
    const q = pointAt(P, d / total);
    const amp = 5.5 * Math.min(1, d / 18, (bodyLen - d) / 18);
    const o = amp * Math.sin(2 * Math.PI * d / 30);
    pts.push([q.x - q.dy * o, q.y + q.dx * o]);
  }
  const tip = P[P.length - 1], base = pointAt(P, (total - hl) / total);
  const ux = tip[0] - base.x, uy = tip[1] - base.y, ul = Math.hypot(ux, uy) || 1, nx = -uy / ul, ny = ux / ul;
  const head = [[tip[0], tip[1]], [base.x + nx * hw, base.y + ny * hw], [base.x - nx * hw, base.y - ny * hw]];
  const hd = 'M' + head.map((p) => f1(p[0]) + ' ' + f1(p[1])).join(' L') + ' Z';
  const s = `<path d="${dOf(pts)}" fill="none" stroke="#FFFFFF" stroke-opacity="0.85" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/>` +
    `<path d="${hd}" fill="#FFFFFF" stroke="#FFFFFF" stroke-width="6" stroke-linejoin="round"/>` +
    `<path d="${dOf(pts)}" fill="none" stroke="${color}" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>` +
    `<path d="${hd}" fill="${color}" stroke="${color}" stroke-width="2" stroke-linejoin="round"/>`;
  return { svg: s, body: P, head };
}
/** 선분 p→q를 사각형 R{x0,y0,x1,y1}로 자른다(Liang–Barsky) → [시작, 끝, t0, t1] 또는 null */
function clipSeg(p, q, R) {
  const dx = q[0] - p[0], dy = q[1] - p[1];
  const pp = [-dx, dx, -dy, dy], qq = [p[0] - R.x0, R.x1 - p[0], p[1] - R.y0, R.y1 - p[1]];
  let t0 = 0, t1 = 1;
  for (let k = 0; k < 4; k++) {
    if (pp[k] === 0) { if (qq[k] < 0) return null; continue; }
    const t = qq[k] / pp[k];
    if (pp[k] < 0) { if (t > t1) return null; if (t > t0) t0 = t; } else { if (t < t0) return null; if (t < t1) t1 = t; }
  }
  return [[p[0] + t0 * dx, p[1] + t0 * dy], [p[0] + t1 * dx, p[1] + t1 * dy], t0, t1];
}
/** 폴리라인을 사각형으로 잘라 안에 든 구간들(점 2개 이상)만 돌려준다. 구간마다 cutStart·cutEnd(원래 끝점이 잘렸는지).
 *  보이는 범위에서 멀리(수백 px 이상) 뻗은 좌표를 SVG에 넣으면 resvg가 패닉하므로(geom.rs fit_to_rect) 모든 선·화살표·지역은 이걸 거친다. */
function clipPolyline(pts, R) {
  const runs = [];
  let cur = null;
  for (let i = 1; i < pts.length; i++) {
    const c = clipSeg(pts[i - 1], pts[i], R);
    if (!c) { cur = null; continue; }
    if (!cur || c[2] > 0) { cur = [c[0]]; cur.cutStart = i > 1 || c[2] > 0; runs.push(cur); }
    cur.push(c[1]);
    cur.cutEnd = c[3] < 1 || i < pts.length - 1;
    if (c[3] < 1) cur = null;
  }
  return runs.filter((r) => r.length >= 2 && pathLen(r) > 0.5);
}
/** 다각형을 사각형으로 자른다(Sutherland–Hodgman) */
function clipPolygon(pts, R) {
  const edges = [[(p) => p[0] >= R.x0, (a, b) => [R.x0, a[1] + (b[1] - a[1]) * (R.x0 - a[0]) / (b[0] - a[0])]],
    [(p) => p[0] <= R.x1, (a, b) => [R.x1, a[1] + (b[1] - a[1]) * (R.x1 - a[0]) / (b[0] - a[0])]],
    [(p) => p[1] >= R.y0, (a, b) => [a[0] + (b[0] - a[0]) * (R.y0 - a[1]) / (b[1] - a[1]), R.y0]],
    [(p) => p[1] <= R.y1, (a, b) => [a[0] + (b[0] - a[0]) * (R.y1 - a[1]) / (b[1] - a[1]), R.y1]]];
  let out = pts;
  for (const [ins, cut] of edges) {
    const src = out; out = [];
    for (let i = 0; i < src.length; i++) {
      const a = src[(i + src.length - 1) % src.length], b = src[i];
      if (ins(b)) { if (!ins(a)) out.push(cut(a, b)); out.push(b); } else if (ins(a)) out.push(cut(a, b));
    }
    if (!out.length) break;
  }
  return out;
}
/** 지도 칸 안에 든 구간만: 끝점이 든 구간(없으면 가장 긴 구간). 끝이 칸 밖이면 그 구간 끝에 화살촉(가장자리 화살표) */
function insideRun(pts, inside) {
  const runs = [];
  let cur = null;
  pts.forEach((p, i) => { if (inside(p)) { if (!cur) { cur = [i, i]; runs.push(cur); } else cur[1] = i; } else cur = null; });
  if (!runs.length) return null;
  const last = runs[runs.length - 1];
  const pick = last[1] === pts.length - 1 ? last : runs.reduce((a, b) => (pathLen(pts.slice(b[0], b[1] + 1)) > pathLen(pts.slice(a[0], a[1] + 1)) ? b : a));
  const out = pts.slice(pick[0], pick[1] + 1);
  return out.length >= 2 ? { pts: out, cutStart: pick[0] > 0, cutEnd: pick[1] < pts.length - 1 } : null;
}
function arrowSvg(P, color, kind) {
  const st = MOVE_STYLE[kind] || MOVE_STYLE.advance;
  const w = st.w, hl = Math.max(30, w * 2.5), hw = Math.max(17, w * 1.45);
  const total = pathLen(P);
  if (total < hl + 6) return { svg: '', body: P };
  const body = cutAt(P, total - hl * 0.85);
  const tip = P[P.length - 1];
  const base = pointAt(P, (total - hl) / total);
  const ux = tip[0] - base.x, uy = tip[1] - base.y, ul = Math.hypot(ux, uy) || 1;
  const nx = -uy / ul, ny = ux / ul;
  const head = [[tip[0], tip[1]], [base.x + nx * hw, base.y + ny * hw], [base.x - nx * hw, base.y - ny * hw]];
  const hd = 'M' + head.map((p) => f1(p[0]) + ' ' + f1(p[1])).join(' L') + ' Z';
  let s = '';
  s += `<path d="${dOf(body)}" fill="none" stroke="#FFFFFF" stroke-opacity="0.9" stroke-width="${w + 7}" stroke-linecap="round" stroke-linejoin="round"${st.dash ? ` stroke-dasharray="${st.dash.split(' ').map((x, i) => (i % 2 ? +x - 7 : +x + 7)).join(' ')}"` : ''}/>`;
  s += `<path d="${hd}" fill="#FFFFFF" stroke="#FFFFFF" stroke-width="7" stroke-linejoin="round"/>`;
  s += `<path d="${dOf(body)}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="${st.dash ? 'butt' : 'round'}" stroke-linejoin="round"${st.dash ? ` stroke-dasharray="${st.dash}"` : ''} stroke-opacity="0.95"/>`;
  if (st.double) s += `<path d="${dOf(cutAt(body, pathLen(body) - 2))}" fill="none" stroke="#FFFFFF" stroke-width="${f1(w * 0.32)}" stroke-linecap="round" stroke-linejoin="round"/>`;
  s += `<path d="${hd}" fill="${color}" stroke="${color}" stroke-width="2" stroke-linejoin="round"/>`;
  return { svg: s, body: P, head };
}

// ------------------------------------------------------------------ 부대 부호(milsymbol, 간소화)
const ECH = { squad: 'B', section: 'C', platoon: 'D', company: 'E', battalion: 'F', regiment: 'G', brigade: 'H', division: 'I', corps: 'J', army: 'K' };
const TYPE = { infantry: 'UCI---', armor: 'UCA---', artillery: 'UCF---', mechanized: 'UCIZ--', airborne: 'UCIA--', marine: 'UCIN--', engineer: 'UCE---', hq: 'UCI---', militia: 'UCI---' };
const AFF = { friendly: 'F', enemy: 'H', neutral: 'N' };
function sidcOf(u) {
  const aff = AFF[u.side] || 'U';
  const naval = u.type === 'naval' || /^(fleet|squadron|ship)$/.test(u.echelon || '');
  if (naval) return `S${aff}SP-----------`;
  if (u.type === 'air') return `S${aff}APMF---------`;
  const fn = TYPE[u.type] || 'UCI---';
  return `S${aff}GP${fn}${u.type === 'hq' ? 'A' : '-'}${ECH[u.echelon] || '-'}---`;
}
const COLOR_MODE = (f, h, n) => ({ Civilian: n, Friend: f, Hostile: h, Neutral: n, Unknown: n, Suspect: h });
function unitSymbol(u) {
  const s = new ms.Symbol(sidcOf(u), {
    size: 34, colorMode: COLOR_MODE(C.friendlySoft, C.enemySoft, C.neutralSoft), frameColor: COLOR_MODE(C.friendly, C.enemy, C.neutral),
    iconColor: COLOR_MODE(C.ink, C.ink, C.ink), strokeWidth: 6, outlineWidth: 5, outlineColor: '#FFFFFF'
  });
  const sz = s.getSize(), an = s.getAnchor();
  return { svg: s.asSVG(), w: sz.width, h: sz.height, ax: an.x, ay: an.y };
}

// ------------------------------------------------------------------ 지명·표시 기호
function markGlyph(kind, x, y) {
  const c = kind === 'fire' ? '#C2410C' : kind === 'explosion' ? '#B42318' : kind === 'sinking' ? '#1F3A68' : kind === 'air' ? '#2F3A48' : C.area;
  if (kind === 'fire' || kind === 'explosion') {
    const R = kind === 'explosion' ? 22 : 18, r = R * 0.5, n = 10;
    const pts = []; for (let i = 0; i < n * 2; i++) { const a = Math.PI * i / n - Math.PI / 2; const rr = i % 2 ? r : R; pts.push([x + Math.cos(a) * rr, y + Math.sin(a) * rr]); }
    return { svg: `<path d="M${pts.map((p) => f1(p[0]) + ' ' + f1(p[1])).join(' L')} Z" fill="${kind === 'fire' ? '#F59E42' : '#F26B4F'}" stroke="${c}" stroke-width="2.5" stroke-linejoin="round"/>`, r: R };
  }
  if (kind === 'air') {
    // 비행기 윤곽(위를 향함)
    const p = [[0, -17], [3, -10], [3, -3], [17, 5], [17, 9], [3, 5], [2.5, 13], [7, 17], [7, 19], [0, 17], [-7, 19], [-7, 17], [-2.5, 13], [-3, 5], [-17, 9], [-17, 5], [-3, -3], [-3, -10]];
    return { svg: `<circle cx="${x}" cy="${y}" r="22" fill="#FFFFFF" stroke="${c}" stroke-width="2.5"/><path d="M${p.map((q) => f1(x + q[0]) + ' ' + f1(y + q[1])).join(' L')} Z" fill="${c}"/>`, r: 22 };
  }
  if (kind === 'sinking') {
    return { svg: `<g transform="translate(${f1(x)} ${f1(y)}) rotate(-18)"><path d="M-20 -2 L20 -2 L13 9 L-14 9 Z" fill="${c}"/><rect x="-4" y="-14" width="8" height="12" fill="${c}"/></g><path d="M${f1(x - 22)} ${f1(y + 15)} q5.5 -5 11 0 t11 0 t11 0 t11 0" fill="none" stroke="${C.water}" stroke-width="3"/>`, r: 22 };
  }
  return { svg: `<circle cx="${x}" cy="${y}" r="17" fill="#FFFFFF" stroke="${c}" stroke-width="3.5"/><text x="${x}" y="${f1(y + 8)}" font-size="24" font-weight="800" fill="${c}" text-anchor="middle">!</text>`, r: 18 };
}

// ------------------------------------------------------------------ 진영 이름(범례·대본용)
const NATION = { '미': '미군', '미국': '미군', '영국': '영국군', '캐나다': '캐나다군', '독일': '독일군', '북한': '북한군', '일본': '일본군', '조선': '조선군', '중국': '중국군', '중공': '중공군', '프랑스': '프랑스군', '소련': '소련군', '러시아': '러시아군', '우크라이나': '우크라이나군', '한국': '국군', '대한민국': '국군', '왜': '왜군', '아르헨티나': '아르헨티나군', '이스라엘': '이스라엘군', '이집트': '이집트군', '시리아': '시리아군', '베트남': '베트남군', '이라크': '이라크군', '폴란드': '폴란드군', '호주': '호주군', '뉴질랜드': '뉴질랜드군', '터키': '터키군', '튀르키예': '튀르키예군', '그리스': '그리스군', '페르시아': '페르시아군', '로마': '로마군', '카르타고': '카르타고군', '수': '수군', '당': '당군', '거란': '거란군', '몽골': '몽골군', '청': '청군', '명': '명군' };
function sideName(units, side) {
  const names = [];
  for (const u of units.filter((x) => x.side === side)) {
    const tk = String(u.label || '').trim().split(/\s+/);
    if (!tk[0]) continue;
    let n = null;
    const t1 = (tk[1] || '').replace(/\(.*$/, '');
    if (/^(수군|해군|육군|공군|해병대|수병|공수부대)$/.test(t1) && tk[0].length <= 5) n = tk[0] + ' ' + t1;
    else if (/군$/.test(tk[0]) && tk[0].length >= 2) n = tk[0];
    else if (NATION[tk[0]]) n = NATION[tk[0]];
    if (n && !names.includes(n)) names.push(n);
  }
  return names.slice(0, 3).join('·');
}

// ------------------------------------------------------------------ 한 단계 그리기
const TIER_LABEL = { A: '작전 경과도(근사)', B: '작전 경과도(근사)', C: '개념도' };
function footerText(data, stageSources) {
  const tier = String(data.tier || 'B').toUpperCase();
  const srcs = (data.sources || []).filter((s) => stageSources.has(s.id));
  const list = (srcs.length ? srcs : data.sources || []).map((s) => String(s.title || s.id).replace(/\s+/g, ' ').trim());
  if (tier === 'C') return { lead: '개념도 — 전해지는 전개', rest: list.length ? ' · 근거: ' + list.join(' · ') : '' };
  return { lead: '작전 경과도(근사)', rest: list.length ? ' — 원본: ' + list.join(' · ') : '' };
}

function renderStage(data, stage, si, L, terrain, ctx, view = {}) {
  const tier = String(data.tier || 'B').toUpperCase();
  const grid = new CostGrid();
  const warn = ctx.warn;
  const map = L.map;
  const P = (c) => L.proj(c);
  const inMap = (p, m = 0) => p[0] >= map.x + m && p[0] <= map.x + map.w - m && p[1] >= map.y + m && p[1] <= map.y + map.h - m;
  // SVG로 내보내는 선·지역은 지도 칸 + 여유 40px로 자른다(그 밖은 mapclip이 어차피 가림; 멀리 뻗은 좌표는 resvg 패닉 원인)
  const CLIP = { x0: map.x - 40, y0: map.y - 40, x1: map.x + map.w + 40, y1: map.y + map.h + 40 };
  // 지도 밖 칸은 글자가 못 가게
  grid.rect(0, 0, W, map.y, WT.hard); grid.rect(0, map.y + map.h, W, H, WT.hard);
  if (map.x > 0) grid.rect(0, 0, map.x, H, WT.hard);
  if (map.x + map.w < W) grid.rect(map.x + map.w, 0, W - map.x - map.w, H, WT.hard);

  let defs = `<clipPath id="mapclip"><rect x="${map.x}" y="${map.y}" width="${map.w}" height="${map.h}"/></clipPath>`;
  let bg = '';
  if (terrain.href) bg += `<image x="${map.x}" y="${map.y}" width="${map.w}" height="${map.h}" href="${terrain.href}" preserveAspectRatio="none"/>`;
  else bg += `<rect x="${map.x}" y="${map.y}" width="${map.w}" height="${map.h}" fill="#DCE9F4"/><path d="${terrain.landD || ''}" fill="#EEF0E5" stroke="#6E8DAA" stroke-width="1.5"/>`;

  const layers = { area: '', river: '', line: '', move: '', mark: '', place: '', unit: '', label: '' };
  const fixed = [];   // 부대 부호가 덮지 않게 피할 표시·지명 기호 [x, y, r]
  const labels = [];
  const usedSources = new Set();
  const used = { sides: new Set(), moves: new Set(), lines: new Set(), areas: new Map() };
  const srcOk = (el, what) => {
    if (!el.source) warn(`${data.id} ${stage.n}단계: ${what}에 source 없음`);
    else if (!(data.sources || []).some((s) => s.id === el.source)) warn(`${data.id} ${stage.n}단계: ${what}의 source '${el.source}'가 sources에 없음`);
    else usedSources.add(el.source);
  };

  // --- 지명(파일 공통: 강·도로·고지·마을 …)
  // 지도 제목·이 단계의 제목·설명·요소 글자에 나오지 않는 지명은 '배경 지명' — 자리가 없으면(다른 글자와 겹치면) 기호·글자를 함께 뺀다(강·도로는 선만 남김)
  const stageText = [data.title, stage.title, stage.caption, ...['units', 'moves', 'lines', 'areas', 'marks'].flatMap((k) => (stage[k] || []).map((x) => x.label || ''))].join(' ');
  const mentioned = (name) => { const b = String(name).replace(/\s*[(（][^)）]*[)）]/g, '').replace(/\s*해변$/, '').trim(); return !!b && stageText.includes(b); };
  for (const pl of data.places || []) {
    // (선택) stages: 이 지명을 찍을 단계 번호들 — 확대도에만 필요한 고지·마을이 넓은 지도에 찍히지 않게
    if (Array.isArray(pl.stages) && !pl.stages.includes(stage.n)) continue;
    const bgPlace = !mentioned(pl.name);
    if (pl.path && pl.path.length >= 2) {
      const pts = pl.path.map(P);
      const sm = pts.length > 2 ? catmull(pts, 10) : pts;
      // 확대한 단계 등에서 지도 칸에 전혀 들지 않는 강·도로는 그리지 않는다(선은 칸+여유로 자르고, 글자는 칸 안에 든 구간에만)
      const runs = clipPolyline(sm, CLIP);
      if (!runs.length) continue;
      const d = runs.map(dOf).join(' ');
      const vis = insideRun(sm, (q) => inMap(q, 16));
      const lab = vis && pathLen(vis.pts) > 80 ? vis.pts : null;
      const own = new Set();
      for (const r of runs) grid.polyline(r, 8, WT.river, own);
      if (pl.kind === 'river') {
        layers.river += `<path d="${d}" fill="none" stroke="#FFFFFF" stroke-opacity="0.7" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/><path d="${d}" fill="none" stroke="${C.water}" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>`;
        if (lab) labels.push({ text: pl.name, size: 23, weight: 600, color: C.waterText, line: lab, prio: 30, rotate: true, lineW: 10, bgPlace, own, pathName: true });
      } else {
        layers.river += `<path d="${d}" fill="none" stroke="#FFFFFF" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/><path d="${d}" fill="none" stroke="#857A6A" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="${pl.kind === 'road' ? '14 6' : ''}"/>`;
        if (lab) labels.push({ text: pl.name, size: 21, weight: 500, color: '#5C5346', line: lab, prio: 25, rotate: true, lineW: 10, bgPlace, own, pathName: true });
      }
      continue;
    }
    if (!pl.coord) continue;
    const p = P(pl.coord);
    if (!inMap(p, 4)) continue;
    const k = pl.kind || 'town';
    if (k === 'peak' || k === 'hill') {
      const s = k === 'peak' ? 11 : 9;
      const glyph = `<path d="M${f1(p[0])} ${f1(p[1] - s)} L${f1(p[0] + s * 1.05)} ${f1(p[1] + s * 0.75)} L${f1(p[0] - s * 1.05)} ${f1(p[1] + s * 0.75)} Z" fill="${k === 'peak' ? '#5E4F3F' : '#FFFFFF'}" stroke="${k === 'peak' ? '#FFFFFF' : '#5E4F3F'}" stroke-width="${k === 'peak' ? 2.5 : 3}" stroke-linejoin="round"/>`;
      grid.disc(p[0], p[1], s + 2, WT.marker);
      fixed.push([p[0], p[1], s + 1]);
      // 이름에 이미 높이가 들어 있으면('328고지', '수암산(518고지)') 높이 글자를 또 붙이지 않는다
      const ele = pl.ele != null && pl.ele !== '' && !String(pl.name).includes(String(pl.ele)) ? String(pl.ele) + 'm' : '';
      labels.push({ text: pl.name, sub: ele, size: 24, weight: 700, color: '#3F352B', at: p, r: s + 5, prio: 60, bgPlace, glyph });
    } else if (k === 'sea' || k === 'strait') {
      // 이 단계 글에 나오는 바다·해협·해변 이름은 자리가 한 곳뿐이라 미끄러질 수 있는 선·화살표 글자보다 먼저 놓는다
      labels.push({ text: pl.name, size: k === 'sea' ? 26 : 23, weight: 700, color: C.waterText, at: p, r: 0, prio: bgPlace ? 20 : 75, center: true, spacing: k === 'sea' ? 4 : 1, bgPlace });
    } else if (k === 'island') {
      labels.push({ text: pl.name, size: 23, weight: 700, color: '#3F352B', at: p, r: 0, prio: bgPlace ? 35 : 75, center: true, bgPlace });
    } else if (k === 'pass') {
      const glyph = `<path d="M${f1(p[0] - 9)} ${f1(p[1] - 10)} Q${f1(p[0] - 3)} ${f1(p[1])} ${f1(p[0] - 9)} ${f1(p[1] + 10)} M${f1(p[0] + 9)} ${f1(p[1] - 10)} Q${f1(p[0] + 3)} ${f1(p[1])} ${f1(p[0] + 9)} ${f1(p[1] + 10)}" fill="none" stroke="#FFFFFF" stroke-width="7" stroke-linecap="round"/><path d="M${f1(p[0] - 9)} ${f1(p[1] - 10)} Q${f1(p[0] - 3)} ${f1(p[1])} ${f1(p[0] - 9)} ${f1(p[1] + 10)} M${f1(p[0] + 9)} ${f1(p[1] - 10)} Q${f1(p[0] + 3)} ${f1(p[1])} ${f1(p[0] + 9)} ${f1(p[1] + 10)}" fill="none" stroke="#3A3F45" stroke-width="3.5" stroke-linecap="round"/>`;
      grid.disc(p[0], p[1], 11, WT.marker);
      labels.push({ text: pl.name, size: 22, weight: 600, color: C.ink, at: p, r: 14, prio: 50, bgPlace, glyph });
    } else {
      const glyph = `<circle cx="${f1(p[0])}" cy="${f1(p[1])}" r="7.5" fill="#3A3F45" stroke="#FFFFFF" stroke-width="3"/>`;
      grid.disc(p[0], p[1], 9, WT.marker);
      fixed.push([p[0], p[1], 8]);
      labels.push({ text: pl.name, size: 23, weight: 600, color: C.ink, at: p, r: 10, prio: 55, bgPlace, glyph });
    }
  }

  // --- 지역
  for (const a of stage.areas || []) {
    if (!a.polygon || a.polygon.length < 3) continue;
    srcOk(a, `지역 '${a.label || ''}'`);
    const pts = clipPolygon(a.polygon.map(P), CLIP);
    if (pts.length < 3) continue;
    const ax0 = Math.min(...pts.map((q) => q[0])), ax1 = Math.max(...pts.map((q) => q[0])), ay0 = Math.min(...pts.map((q) => q[1])), ay1 = Math.max(...pts.map((q) => q[1]));
    if (ax1 < map.x || ax0 > map.x + map.w || ay1 < map.y || ay0 > map.y + map.h) continue;
    const col = a.side === 'friendly' ? C.friendly : a.side === 'enemy' ? C.enemy : C.area;
    // 범례 이름: a.legend(예: '1950년 당시 바다', '함포 화력 장막') — 없으면 '주요 지역'. 같은 이름·색은 한 번만
    const legName = a.legend || '주요 지역';
    if (!used.areas.has(legName + '|' + col)) used.areas.set(legName + '|' + col, { text: legName, color: col });
    layers.area += `<path d="${dOf(pts)} Z" fill="${col}" fill-opacity="0.16" stroke="${col}" stroke-width="3.5" stroke-dasharray="12 7" stroke-linejoin="round"/>`;
    const cx = pts.reduce((s, q) => s + q[0], 0) / pts.length, cy = pts.reduce((s, q) => s + q[1], 0) / pts.length;
    if (a.label && inMap([cx, cy], 20)) labels.push({ text: a.label, size: 23, weight: 700, color: col === C.area ? '#6B4600' : col, at: [cx, cy], r: 0, prio: 45, center: true, area: pts });
  }

  // --- 선(전선·방어선·목표선·경계)
  const lineGeoms = [];   // 이 단계 선들(선 글자가 다른 선에 더 가까이 붙어 엉뚱한 선의 이름으로 읽히지 않게)
  const enemyUnits = (stage.units || []).filter((u) => u.side === 'enemy' && u.coord).map((u) => P(u.coord));
  const enemyC = enemyUnits.length ? [enemyUnits.reduce((s, q) => s + q[0], 0) / enemyUnits.length, enemyUnits.reduce((s, q) => s + q[1], 0) / enemyUnits.length] : null;
  for (const ln of stage.lines || []) {
    if (!ln.path || ln.path.length < 2) continue;
    srcOk(ln, `선 '${ln.label || ''}'`);
    const style = ln.style || 'front';
    const pts = ln.path.map(P);
    const sm = pts.length > 2 ? catmull(pts, 10) : pts;
    const runs = clipPolyline(sm, CLIP);
    if (!runs.some((r) => r.some((q) => inMap(q, -20)))) continue;
    const ld = runs.map(dOf).join(' ');
    used.lines.add(style);
    const col = style === 'boundary' ? '#3A3F45' : SIDE_COLOR[ln.side] || C.neutral;
    if (style === 'boundary') {
      layers.line += `<path d="${ld}" fill="none" stroke="#FFFFFF" stroke-width="7" stroke-opacity="0.8"/><path d="${ld}" fill="none" stroke="${col}" stroke-width="3.5" stroke-dasharray="16 6 3 6"/>`;
    } else if (style === 'objective') {
      layers.line += `<path d="${ld}" fill="none" stroke="#FFFFFF" stroke-width="10" stroke-opacity="0.8" stroke-linecap="round"/><path d="${ld}" fill="none" stroke="${col}" stroke-width="5.5" stroke-dasharray="18 10" stroke-linecap="round"/>`;
    } else {
      layers.line += `<path d="${ld}" fill="none" stroke="#FFFFFF" stroke-width="13" stroke-opacity="0.9" stroke-linecap="round" stroke-linejoin="round"/><path d="${ld}" fill="none" stroke="${col}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>`;
      if (style === 'defense') {
        // 방어선: 적 쪽으로 짧은 빗금
        const mid = pointAt(sm, 0.5);
        let sgn = 1;
        if (enemyC) sgn = ((enemyC[0] - mid.x) * -mid.dy + (enemyC[1] - mid.y) * mid.dx) >= 0 ? 1 : -1;
        let ticks = '';
        for (const r of runs) {
          const total = pathLen(r);
          for (let d = 14; d < total - 8; d += 24) {
            const q = pointAt(r, d / total);
            const nx = -q.dy * sgn, ny = q.dx * sgn;
            ticks += `M${f1(q.x + nx * 3)} ${f1(q.y + ny * 3)} L${f1(q.x + nx * 15)} ${f1(q.y + ny * 15)} `;
          }
        }
        if (ticks) layers.line += `<path d="${ticks}" stroke="#FFFFFF" stroke-width="7" stroke-linecap="round"/><path d="${ticks}" stroke="${col}" stroke-width="3.5" stroke-linecap="round"/>`;
      }
    }
    const own = new Set();
    for (const r of runs) grid.polyline(r, style === 'defense' ? 32 : 14, WT.line, own);
    for (const r of runs) lineGeoms.push({ ln, pts: r });
    const lrun = insideRun(sm, (q) => inMap(q, 20));
    if (ln.label && lrun && pathLen(lrun.pts) > 30) labels.push({ text: ln.label, size: 23, weight: 700, color: col, line: lrun.pts, prio: 70, lineW: style === 'defense' ? 32 : 14, rotate: true, own, ownLine: ln });
  }

  // --- 기동 화살표
  const unitIds = new Set((stage.units || []).map((u) => u.id));
  for (const mv of stage.moves || []) {
    if (!mv.path || mv.path.length < 2) continue;
    srcOk(mv, `기동 '${mv.unit || ''}'`);
    if (mv.unit && !unitIds.has(mv.unit)) ctx.info(`${data.id} ${stage.n}단계: 기동의 unit '${mv.unit}'가 이 단계 units에 없음(화살표만 그림)`);
    const side = mv.side || ((stage.units || []).find((u) => u.id === mv.unit) || {}).side || 'neutral';
    // 조류·해류: kind "current", 또는 부대 없이 side neutral + kind naval
    const kind = mv.kind === 'current' || (!mv.unit && side === 'neutral' && mv.kind === 'naval') ? 'current' : MOVE_STYLE[mv.kind] ? mv.kind : 'advance';
    const pts = mv.path.map(P);
    const full = smoothPath(pts, typeof mv.bend === 'number' ? mv.bend : 0.16);
    // 확대한 단계 등에서 지도 칸 밖으로 나가는 부분은 칸 가장자리(2px 안쪽)에서 잘라 내고, 끝이 밖이면 가장자리에 화살촉.
    // 여러 구간이 남으면 끝점이 든 구간, 없으면 가장 긴 구간
    const mruns = clipPolyline(full, { x0: map.x + 2, y0: map.y + 2, x1: map.x + map.w - 2, y1: map.y + map.h - 2 });
    const mlast = mruns[mruns.length - 1];
    const mpick = mlast && !mlast.cutEnd ? mlast : mruns.reduce((a, b) => (!a || pathLen(b) > pathLen(a) ? b : a), null);
    const run = mpick ? { pts: mpick, cutStart: !!mpick.cutStart, cutEnd: !!mpick.cutEnd } : null;
    if (!run || pathLen(run.pts) < 40) { if (!view.zoomed) warn(`${data.id} ${stage.n}단계: 기동 '${mv.label || mv.unit || ''}'가 지도 범위 밖`); continue; }
    const sm = run.pts;
    const color = kind === 'current' ? CURRENT_COLOR : SIDE_COLOR[side] || C.neutral;
    const a = kind === 'current' ? currentSvg(sm, color) : arrowSvg(sm, color, kind);
    if (!a.svg) continue;
    if (kind !== 'current') used.sides.add(side);
    used.moves.add(kind);
    layers.move += a.svg;
    const own = new Set();
    grid.polyline(sm, (MOVE_STYLE[kind].w || 10) + 10, WT.arrow, own);
    if (a.head) grid.polyline([a.head[1], a.head[0], a.head[2]], 10, WT.arrow, own);
    // 화살표 글자(선택): 자리가 없으면 그리지 않는다
    if (mv.label) labels.push({ text: mv.label, size: kind === 'current' ? 21 : 20, weight: 700, color: kind === 'current' ? '#4A535D' : side === 'neutral' ? C.ink2 : SIDE_COLOR[side], line: sm, prio: kind === 'current' ? 18 : 15, lineW: (MOVE_STYLE[kind].w || 10) + (kind === 'current' ? 20 : 10), optional: true, rotate: true, own });
  }

  // --- 표시(폭격·화력·침몰 …)
  for (const mk of stage.marks || []) {
    if (!mk.coord) continue;
    srcOk(mk, `표시 '${mk.label || ''}'`);
    const p = P(mk.coord);
    if (!inMap(p)) { if (view.zoomed) ctx.info(`${data.id} ${stage.n}단계: 표시 '${mk.label}'는 확대 범위 밖이라 그리지 않음`); else warn(`${data.id} ${stage.n}단계: 표시 '${mk.label}'가 지도 범위 밖`); continue; }
    const g = markGlyph(mk.kind || 'event', p[0], p[1]);
    layers.mark += g.svg;
    fixed.push([p[0], p[1], g.r + 2]);
    grid.disc(p[0], p[1], g.r + 2, WT.symbol);
    if (mk.label) labels.push({ text: mk.label, size: 23, weight: 700, color: '#2F3A48', at: p, r: g.r + 4, prio: 65 });
  }

  // --- 부대 부호: 겹치면 조금씩 밀어내고(최대 80px) 실제 위치에서 지시선
  const units = [];
  for (const u of stage.units || []) {
    if (!u.coord) continue;
    srcOk(u, `부대 '${u.label || u.id}'`);
    used.sides.add(u.side || 'neutral');
    const p = P(u.coord);
    if (!inMap(p)) { if (view.zoomed) ctx.info(`${data.id} ${stage.n}단계: 부대 '${u.label}'는 확대 범위 밖이라 그리지 않음`); else warn(`${data.id} ${stage.n}단계: 부대 '${u.label}'가 지도 범위 밖`); continue; }
    if (ctx.elevAt) {
      const e = ctx.elevAt(p);
      const naval = u.type === 'naval' || /^(fleet|squadron|ship)$/.test(u.echelon || '');
      if (e != null && !naval && u.type !== 'air' && e < ctx.land - 3) warn(`${data.id} ${stage.n}단계: 육상 부대 '${u.label}'가 바다(${Math.round(e)}m)에 찍힘`);
      if (e != null && naval && e > ctx.land + 4) warn(`${data.id} ${stage.n}단계: 함대 '${u.label}'가 육지(${Math.round(e)}m)에 찍힘`);
    }
    const sym = unitSymbol(u);
    units.push({ u, p, x: p[0], y: p[1], sym });
  }
  for (let it = 0; it < 60; it++) {
    let moved = false;
    for (let i = 0; i < units.length; i++) for (let j = i + 1; j < units.length; j++) {
      const A = units[i], B = units[j];
      const ox = (A.sym.w + B.sym.w) / 2 + 6 - Math.abs(A.x - B.x), oy = (A.sym.h + B.sym.h) / 2 + 6 - Math.abs(A.y - B.y);
      if (ox > 0 && oy > 0) {
        moved = true;
        if (ox < oy) { const s = (A.x <= B.x ? -1 : 1) * ox / 2; A.x += s; B.x -= s; }
        else { const s = (A.y <= B.y ? -1 : 1) * oy / 2; A.y += s; B.y -= s; }
      }
    }
    // 표시·지명 기호와 겹치면 부대 쪽만 비킨다
    for (const U of units) for (const [fx, fy, fr] of fixed) {
      const ox = U.sym.w / 2 + fr + 4 - Math.abs(U.x - fx), oy = U.sym.h / 2 + fr + 4 - Math.abs(U.y - fy);
      if (ox > 0 && oy > 0) { moved = true; if (ox < oy) U.x += (U.x >= fx ? 1 : -1) * ox; else U.y += (U.y >= fy ? 1 : -1) * oy; }
    }
    for (const U of units) { const dx = U.x - U.p[0], dy = U.y - U.p[1], d = Math.hypot(dx, dy); if (d > 80) { U.x = U.p[0] + dx / d * 80; U.y = U.p[1] + dy / d * 80; } }
    // 부호가 지도 가장자리에서 잘리지 않게 칸 안으로(실제 위치와는 지시선으로 잇는다)
    for (const U of units) {
      const nx = Math.max(map.x + 6 + U.sym.ax, Math.min(map.x + map.w - 6 - (U.sym.w - U.sym.ax), U.x)), ny = Math.max(map.y + 6 + U.sym.ay, Math.min(map.y + map.h - 6 - (U.sym.h - U.sym.ay), U.y));
      if (Math.abs(nx - U.x) > 0.5 || Math.abs(ny - U.y) > 0.5) { U.x = nx; U.y = ny; moved = true; }
    }
    if (!moved) break;
  }
  for (const U of units) {
    const col = SIDE_COLOR[U.u.side] || C.neutral;
    if (Math.hypot(U.x - U.p[0], U.y - U.p[1]) > 8) {
      layers.unit += `<line x1="${f1(U.p[0])}" y1="${f1(U.p[1])}" x2="${f1(U.x)}" y2="${f1(U.y)}" stroke="#FFFFFF" stroke-width="5"/><line x1="${f1(U.p[0])}" y1="${f1(U.p[1])}" x2="${f1(U.x)}" y2="${f1(U.y)}" stroke="${col}" stroke-width="2.5"/><circle cx="${f1(U.p[0])}" cy="${f1(U.p[1])}" r="5" fill="${col}" stroke="#FFFFFF" stroke-width="2"/>`;
    }
    const x0 = U.x - U.sym.ax, y0 = U.y - U.sym.ay;
    layers.unit += U.sym.svg.replace('<svg ', `<svg x="${f1(x0)}" y="${f1(y0)}" `);
    grid.rect(x0, y0, U.sym.w, U.sym.h, WT.symbol);
    U.box = { x: x0, y: y0, w: U.sym.w, h: U.sym.h };
    if (U.u.label) labels.push({ text: U.u.label, size: 27, weight: 800, color: col, at: [U.x, U.y], box: U.box, r: Math.max(U.sym.w, U.sym.h) / 2 + 3, prio: 100 });
  }

  // --- 범례(이 단계에 나온 것만)
  const friendlyName = ctx.sides.friendly, enemyName = ctx.sides.enemy;
  const legend = [];
  if (used.sides.has('friendly')) legend.push({ kind: 'side', side: 'friendly', text: '아군' + (friendlyName ? ` — ${friendlyName}` : '') });
  if (used.sides.has('enemy')) legend.push({ kind: 'side', side: 'enemy', text: '적군' + (enemyName ? ` — ${enemyName}` : '') });
  if (used.sides.has('neutral')) legend.push({ kind: 'side', side: 'neutral', text: '중립·기타' });
  for (const k of ['attack', 'flank', 'advance', 'naval', 'landing', 'withdraw', 'air', 'current']) if (used.moves.has(k)) legend.push({ kind: 'move', move: k, text: MOVE_STYLE[k].name });
  const LINE_NAME = { front: '전선', defense: '방어선', objective: '목표선', boundary: '경계' };
  for (const k of ['front', 'defense', 'objective', 'boundary']) if (used.lines.has(k)) legend.push({ kind: 'line', style: k, text: LINE_NAME[k] });
  for (const it of used.areas.values()) legend.push({ kind: 'area', text: it.text, color: it.color });


  // 확대한 단계: 전체 범위 안에서 이 그림이 어디인지 보여 주는 작은 위치 지도(가장 덜 겹치는 귀퉁이)
  let locator = '';
  const taken = new Set();
  if (view.zoomed && view.L0) {
    const L0 = view.L0;
    const lw = L.kind === 'panel' ? 230 : 250, lh = Math.round(lw * L0.map.h / L0.map.w), top = 26;
    const bw = lw + 12, bh = lh + top + 8;
    const corners = [['TR', map.x + map.w - bw - 14, map.y + 14, 0], ['TL', map.x + 14, map.y + 14, 20], ['BR', map.x + map.w - bw - 14, map.y + map.h - bh - 14, 30], ['BL', map.x + 14, map.y + map.h - bh - 14, 40]];
    let best = null;
    for (const [k, x, y, pen] of corners) { const c = grid.cost(x, y, bw, bh) + pen; if (!best || c < best.c) best = { k, x, y, c }; }
    taken.add(best.k);
    if (best.c > WT.symbol) ctx.info(`${data.id} ${stage.n}단계: 위치 지도(${best.k})가 지도 요소 일부를 가림`);
    grid.rect(best.x - 4, best.y - 4, bw + 8, bh + 8, WT.hard);
    const ix = best.x + 6, iy = best.y + top, sc = lw / L0.map.w;
    const rx = (L.X0 - L0.X0) / (L0.X1 - L0.X0) * lw, ry = (L.Y0 - L0.Y0) / (L0.Y1 - L0.Y0) * lh;
    const rw = Math.max(8, (L.X1 - L.X0) / (L0.X1 - L0.X0) * lw), rh = Math.max(6, (L.Y1 - L.Y0) / (L0.Y1 - L0.Y0) * lh);
    defs += `<clipPath id="locclip"><rect x="${ix}" y="${iy}" width="${lw}" height="${lh}"/></clipPath>`;
    const t0 = view.terrain0 || {};
    const base0 = t0.href ? `<image x="${L0.map.x}" y="${L0.map.y}" width="${L0.map.w}" height="${L0.map.h}" href="${t0.href}" preserveAspectRatio="none"/>`
      : `<rect x="${L0.map.x}" y="${L0.map.y}" width="${L0.map.w}" height="${L0.map.h}" fill="#DCE9F4"/><path d="${t0.landD || ''}" fill="#EEF0E5"/>`;
    locator = `<g><rect x="${f1(best.x)}" y="${f1(best.y)}" width="${bw}" height="${bh}" rx="6" fill="#FFFFFF" fill-opacity="0.95" stroke="${C.line}" stroke-width="2"/>` +
      `<text x="${f1(best.x + 8)}" y="${f1(best.y + 20)}" font-size="16" font-weight="800" fill="${C.ink2}">확대 위치(전체 범위)</text>` +
      `<g clip-path="url(#locclip)"><g transform="translate(${f1(ix)} ${f1(iy)}) scale(${sc.toFixed(5)}) translate(${-L0.map.x} ${-L0.map.y})">${base0}</g></g>` +
      `<rect x="${ix}" y="${iy}" width="${lw}" height="${lh}" fill="none" stroke="${C.ink3}" stroke-width="1"/>` +
      `<rect x="${f1(ix + rx)}" y="${f1(iy + ry)}" width="${f1(rw)}" height="${f1(rh)}" fill="${ctx.accent}" fill-opacity="0.12" stroke="${ctx.accent}" stroke-width="3"/></g>`;
  }

  // 가로 배치: 범례 상자는 지도 네 귀퉁이 가운데 그려진 요소와 가장 덜 겹치는 곳에, 방위표는 그 반대쪽 위 귀퉁이에(둘 다 라벨이 피해 가게)
  let legendBox = null, northAt = null;
  if (L.kind === 'wide') {
    if (legend.length || tier === 'A') {
      const cols = legend.length > 4 ? 2 : 1;
      const colW = legend.length ? Math.max(...legend.map((it) => 90 + em(it.text) * 21)) + 24 : 260;
      const rows = Math.ceil(legend.length / cols);
      const bw = Math.max(legend.length ? colW * cols + 24 : 0, tier === 'A' ? 290 : 0), bh = (legend.length ? 44 + rows * 36 : 10) + (tier === 'A' ? 46 : 0);
      const corners = [['BL', map.x + 16, map.y + map.h - bh - 16, 0], ['BR', map.x + map.w - bw - 16, map.y + map.h - bh - 16, 50], ['TL', map.x + 16, map.y + 16, 80], ['TR', map.x + map.w - bw - 16, map.y + 16, 120]];
      let best = null;
      for (const [k, x, y, pen] of corners) { if (taken.has(k)) continue; const c = grid.cost(x, y, bw, bh) + pen; if (!best || c < best.c) best = { k, x, y, c }; }
      taken.add(best.k);
      legendBox = { x: best.x, y: best.y, w: bw, h: bh, cols, rows, colW, corner: best.k };
      if (best.c > WT.symbol) ctx.info(`${data.id} ${stage.n}단계: 범례 상자(${best.k})가 지도 요소 일부를 가림`);
      grid.rect(best.x - 4, best.y - 4, bw + 8, bh + 8, WT.hard);
    }
    northAt = !taken.has('TR') ? [map.x + map.w - 46, map.y + 46] : !taken.has('TL') ? [map.x + 46, map.y + 46] : !taken.has('BR') ? [map.x + map.w - 46, map.y + map.h - 46] : [map.x + 46, map.y + map.h - 46];
    grid.rect(northAt[0] - 34, northAt[1] - 34, 68, 68, WT.hard);
  }

  // --- 라벨 배치(우선순위 높은 것부터, 비용이 가장 작은 자리)
  labels.sort((a, b) => b.prio - a.prio);
  const placed = [];
  const measure = (lb) => [em(lb.text) * lb.size + (lb.spacing || 0) * [...lb.text].length + (lb.sub ? em(' ' + lb.sub) * lb.size * 0.75 : 0), lb.size * 1.18];
  // 바다·해협·섬 이름 자리를 미리 살짝(칸당 RESV) 잡아 두어, 먼저 놓이는 선·화살표·지명 글자가 그 자리를 되도록 피하게 한다. 자기 차례에 돌려놓는다.
  const RESV = 20;
  const reserve = (lb, sgn) => { const [tw, th] = measure(lb); grid.rect(lb.at[0] - tw / 2, lb.at[1] - th / 2, tw, th, sgn * RESV); };
  for (const lb of labels) if (lb.center && !lb.area) reserve(lb, 1);
  for (const lb of labels) {
    const [tw, th] = measure(lb);
    if (lb.center && !lb.area) reserve(lb, -1);
    const cands = [];
    // 글자가 보이는 선보다 훨씬 길면 선을 따라 기울이지 않는다(짧은 선 끝에서 길게 삐져나가 다른 자리를 막음)
    if (lb.line && lb.rotate && pathLen(lb.line) >= tw * 0.8) {
      // 화살표 글자: 화살표 방향을 따라 기울여(거꾸로 서지 않게) 화살표 옆에
      for (const t of [0.5, 0.4, 0.6, 0.3, 0.7, 0.22, 0.78, 0.15, 0.85]) {
        const q = pointAt(lb.line, t);
        let ux = q.dx, uy = q.dy;
        if (ux < 0) { ux = -ux; uy = -uy; }
        const deg = Math.atan2(uy, ux) * 180 / Math.PI;
        for (const [far, fp] of [[0, 0], [th + 6, 18]]) {
          const off = (lb.lineW || 12) / 2 + 6 + th / 2 + far;
          for (const sgn of [-1, 1]) {
            const pen = Math.abs(t - 0.5) * 30 + (sgn > 0 ? 2 : 0) + fp;
            if (Math.abs(deg) <= 35) {
              const cx = q.x - uy * off * sgn, cy = q.y + ux * off * sgn;
              const p0 = [cx - ux * tw / 2, cy - uy * tw / 2], p1 = [cx + ux * tw / 2, cy + uy * tw / 2];
              cands.push({ rot: { cx, cy, deg, p0, p1 }, pen });
            } else {
              // 가파른 화살표: 글자는 눕혀서 옆에
              const gx = (lb.lineW || 12) / 2 + 8 + far;
              cands.push({ x: sgn > 0 ? q.x + gx : q.x - gx - tw, y: q.y - th / 2, pen: pen + 4 });
            }
          }
        }
      }
    } else if (lb.line) {
      for (const t of [0.5, 0.4, 0.6, 0.3, 0.7, 0.22, 0.78, 0.14, 0.86]) {
        const q = pointAt(lb.line, t);
        for (const [far, fp] of [[0, 0], [th + 6, 18]]) {
          const off = (lb.lineW || 12) / 2 + (lb.optional ? 8 : 4) + th / 2 + far;
          for (const sgn of [-1, 1]) {
            const cx = q.x - q.dy * off * sgn, cy = q.y + q.dx * off * sgn;
            cands.push({ x: cx - tw / 2, y: cy - th / 2, pen: Math.abs(t - 0.5) * 30 + (sgn > 0 ? 2 : 0) + fp });
          }
        }
      }
    } else if (lb.center) {
      const [ax, ay] = lb.at;
      for (const [dx, dy, pen] of [[0, 0, 0], [0, -th, 6], [0, th, 6], [-tw * 0.4, 0, 8], [tw * 0.4, 0, 8], [0, -2 * th, 14], [0, 2 * th, 14], [-tw * 0.7, -th, 16], [tw * 0.7, th, 16]]) cands.push({ x: ax - tw / 2 + dx, y: ay - th / 2 + dy, pen });
      // 지역 이름: 지역 테두리 안에서 위아래로 더(가운데가 부대 부호 등으로 막혔을 때)
      if (lb.area) {
        const ys = lb.area.map((q) => q[1]), y0 = Math.min(...ys), y1 = Math.max(...ys);
        for (const k of [-4, -3, 3, 4]) { const y = ay - th / 2 + k * th; if (y >= y0 + 4 && y + th <= y1 - 4) cands.push({ x: ax - tw / 2, y, pen: 18 + Math.abs(k) * 3 }); }
        // 좁은 지역(글자가 안에 안 들어감)은 테두리 바로 바깥 네 방향에도
        const xs = lb.area.map((q) => q[0]), x0 = Math.min(...xs), x1 = Math.max(...xs);
        cands.push({ x: x0 - tw - 10, y: ay - th / 2, pen: 34 }, { x: x1 + 10, y: ay - th / 2, pen: 34 }, { x: ax - tw / 2, y: y0 - th - 6, pen: 36 }, { x: ax - tw / 2, y: y1 + 6, pen: 36 });
      }
      // 해협·바다 이름: 가운데가 막히면 조금 떨어진 둘레에(지시선 없이)
      if (!lb.area) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]]) cands.push({ x: ax - tw / 2 + dx * (tw / 2 + 14), y: ay - th / 2 + dy * (th / 2 + 14), pen: 24 });
      // 그래도 막히면 위아래로 두세 줄 떨어진 곳까지(옆으로는 조금만 — 해안을 따라 멀리 밀리면 다른 해변·해협으로 읽힌다)
      if (!lb.area) for (const [m, pen] of [[2, 40], [3, 60]]) for (const dy of [-1, 1]) for (const dx of [0, -0.4, 0.4]) cands.push({ x: ax - tw / 2 + dx * tw, y: ay - th / 2 + dy * m * (th / 2 + 14), pen: pen + Math.abs(dx) * 20 });
    } else {
      const [ax, ay] = lb.at;
      const bx = lb.box;
      const rr = lb.r;
      for (const [ring, k] of [[0, 0], [1, 14], [2, 32], [3, 56], [4, 90], [5, 130]]) {
        // 배경 지명(이 단계 글에 안 나옴)은 지시선을 달고 멀리 놓지 않는다 — 옆에 자리가 없으면 뺀다
        if (lb.bgPlace && ring >= 2) break;
        const d = ring;
        const gx = (bx ? bx.w / 2 : rr) + 6 + k, gy = (bx ? bx.h / 2 : rr) + 3 + k;
        const pos = [
          ['E', ax + gx, ay - th / 2, 0], ['W', ax - gx - tw, ay - th / 2, 1], ['S', ax - tw / 2, ay + gy, 1.5], ['N', ax - tw / 2, ay - gy - th, 2],
          ['SE', ax + gx * 0.7, ay + gy * 0.55, 3], ['NE', ax + gx * 0.7, ay - gy * 0.55 - th, 3], ['SW', ax - gx * 0.7 - tw, ay + gy * 0.55, 3.5], ['NW', ax - gx * 0.7 - tw, ay - gy * 0.55 - th, 3.5]
        ];
        for (const [, x, y, pen] of pos) cands.push({ x, y, pen: pen + d * 12, ring: d });
      }
    }
    // 배경 지명: 기호 자리가 이미 다른 글자에 덮였으면 기호·글자를 함께 뺀다
    if (lb.bgPlace && lb.glyph && grid.max(lb.at[0] - 4, lb.at[1] - 4, 8, 8) >= WT.label) { ctx.info(`${data.id} ${stage.n}단계: 배경 지명 '${lb.text}'는 기호 자리가 다른 글자에 덮여 뺌(이 단계 글에 나오지 않음)`); continue; }
    // 멀리 놓는 라벨(둘레 2 이상)은 지시선이 지나는 자리도 비용에 넣는다(지시선이 다른 글자를 가로지르지 않게)
    const leaderOf = (c, at = c.at || lb.at, r = c.r ?? lb.r) => {
      const cx = Math.max(c.x, Math.min(c.x + tw, at[0])), cy = Math.max(c.y, Math.min(c.y + th, at[1]));
      const d = Math.hypot(cx - at[0], cy - at[1]) || 1, r0 = Math.min(d, (r || 6) + 3);
      return [[at[0] + (cx - at[0]) * r0 / d, at[1] + (cy - at[1]) * r0 / d], [cx, cy]];
    };
    let best = null;
    for (const c of cands) {
      // 자기 선과 겹치는 값은 선을 따라 기울인 글자에만 빼 준다(굽은 선을 살짝 지나는 것은 괜찮지만, 눕힌 글자가 자기 선을 가로지르면 안 됨)
      let cost = (c.rot ? grid.costSeg(c.rot.p0, c.rot.p1, th + 4, lb.own) : grid.cost(c.x - 3, c.y - 2, tw + 6, th + 4)) + c.pen;
      if (c.ring >= 2 && lb.at) { const [a, b] = leaderOf(c); cost += grid.costSeg(a, b, 4); }
      // 선 이름: 다른 선이 자기 선보다 가까운 자리는 엉뚱한 선의 이름으로 읽히므로 글자 겹침만큼 비싸게
      if (lb.ownLine && lineGeoms.length > 1) {
        const samp = c.rot ? [0, 0.25, 0.5, 0.75, 1].map((t) => [c.rot.p0[0] + (c.rot.p1[0] - c.rot.p0[0]) * t, c.rot.p0[1] + (c.rot.p1[1] - c.rot.p0[1]) * t])
          : [0, 0.25, 0.5, 0.75, 1].flatMap((t) => [[c.x + tw * t, c.y], [c.x + tw * t, c.y + th]]);
        let dOwn = Infinity, dOther = Infinity;
        for (const g of lineGeoms) for (const q of samp) { const d = distToPath(q, g.pts); if (g.ln === lb.ownLine) dOwn = Math.min(dOwn, d); else dOther = Math.min(dOther, d); }
        if (dOther < dOwn) cost += WT.label;
      }
      // 눕힌 선 이름이 굽은 자기 선을 가로지르면 글자 겹침만큼 비싸게
      if (lb.ownLine && !c.rot && lineGeoms.some((g) => g.ln === lb.ownLine && clipPolyline(g.pts, { x0: c.x, y0: c.y + 3, x1: c.x + tw, y1: c.y + th - 3 }).length)) cost += WT.label;
      if (!best || cost < best.cost) best = { ...c, cost };
    }
    if (!best) continue;
    // 선 이름이 선 옆 어디에도 자리가 없으면 선 가운데쯤에서 지시선을 단 둘레 자리도 본다
    if (lb.line && !lb.optional && best.cost >= WT.label) {
      for (const t of [0.5, 0.35, 0.65]) {
        const q = pointAt(lb.line, t), at = [q.x, q.y], r = (lb.lineW || 12) / 2 + 2;
        for (const [ring, k] of [[2, 32], [3, 56], [4, 90], [5, 130]]) {
          const gx = r + 6 + k, gy = r + 3 + k;
          for (const [x, y, pen] of [[at[0] + gx, at[1] - th / 2, 0], [at[0] - gx - tw, at[1] - th / 2, 1], [at[0] - tw / 2, at[1] + gy, 1.5], [at[0] - tw / 2, at[1] - gy - th, 2]]) {
            const c = { x, y, ring, at, r, pen: 40 + pen + ring * 12 + Math.abs(t - 0.5) * 30 };
            const [a, b] = leaderOf(c);
            let cost = grid.cost(x - 3, y - 2, tw + 6, th + 4) + grid.costSeg(a, b, 4, lb.own) + c.pen;
            if (lb.ownLine && lineGeoms.some((g) => g.ln === lb.ownLine && clipPolyline(g.pts, { x0: x, y0: y + 3, x1: x + tw, y1: y + th - 3 }).length)) cost += WT.label;
            if (cost < best.cost) best = { ...c, cost };
          }
        }
      }
    }
    if (lb.optional && best.cost >= WT.symbol) { ctx.info(`${data.id} ${stage.n}단계: 화살표 글자 '${lb.text}'는 자리가 없어 뺌(화살표만 그림)`); continue; }
    // 가장 나은 자리도 다른 글자·부대 부호·지명 기호를 덮는가(선·화살표·강과 겹치는 건 괜찮음)
    // (놓인 글자가 둘레에 잡아 둔 여백 칸은 빼고 보려고 상자를 조금 줄여서 본다)
    const covers = best.cost >= WT.marker && (best.rot ? grid.maxSeg(best.rot.p0, best.rot.p1, th - 10) : grid.max(best.x + 9, best.y + 6, tw - 18, th - 12)) >= WT.marker;
    // 배경 지명은 그러면 뺀다. 강·도로 이름도 다른 글자·부호를 덮을 바에는 뺀다(선은 그대로 남음)
    if (covers && lb.pathName && !lb.bgPlace) { ctx.info(`${data.id} ${stage.n}단계: 강·도로 이름 '${lb.text}'는 자리가 없어 뺌(선만 그림)`); continue; }
    if (lb.bgPlace && covers) { ctx.info(`${data.id} ${stage.n}단계: 배경 지명 '${lb.text}'는 자리가 없어 뺌(이 단계 글에 나오지 않음)`); continue; }
    if (lb.glyph) layers.place += lb.glyph;
    if (covers) ctx.info(`${data.id} ${stage.n}단계: 라벨 '${lb.text}' 자리가 좁아 다른 글자·부호와 겹칠 수 있음`);
    // 글자끼리 붙지 않게 둘레 여백까지 차지한다
    if (best.rot) grid.polyline([best.rot.p0, best.rot.p1], th + 10, WT.label);
    else grid.rect(best.x - 8, best.y - 5, tw + 16, th + 10, WT.label);
    const at = best.at || lb.at;
    if (best.ring >= 2 && at) grid.polyline(leaderOf(best), 6, WT.leader);
    placed.push({ lb, x: best.x, y: best.y, tw, th, ring: best.ring || 0, rot: best.rot, at });
  }
  for (const { lb, x, y, tw, th, ring, rot, at } of placed) {
    if (rot) {
      layers.label += `<text transform="translate(${f1(rot.cx)} ${f1(rot.cy)}) rotate(${f1(rot.deg)})" x="${f1(-tw / 2)}" y="${f1(lb.size * 0.36)}" font-size="${lb.size}" font-weight="${lb.weight}" fill="${lb.color}" stroke="#FFFFFF" stroke-width="6" stroke-linejoin="round" paint-order="stroke">${esc(lb.text)}</text>`;
      continue;
    }
    // 멀리 놓인 부대·표시 라벨은 가는 지시선
    if (ring >= 2 && at) {
      const cx = Math.max(x, Math.min(x + tw, at[0])), cy = Math.max(y, Math.min(y + th, at[1]));
      layers.label += `<line x1="${f1(at[0])}" y1="${f1(at[1])}" x2="${f1(cx)}" y2="${f1(cy)}" stroke="${lb.color}" stroke-width="2" stroke-opacity="0.8"/>`;
    }
    const base = y + th * 0.8;
    const sp = lb.spacing ? ` letter-spacing="${lb.spacing}"` : '';
    // 앞 공백은 SVG 글 처리에서 지워지므로 dx로 띄운다
    const sub = lb.sub ? `<tspan dx="${f1(lb.size * 0.3)}" font-size="${f1(lb.size * 0.75)}" font-weight="600" fill="#5C5346">${esc(lb.sub)}</tspan>` : '';
    layers.label += `<text x="${f1(x)}" y="${f1(base)}" font-size="${lb.size}" font-weight="${lb.weight}" fill="${lb.color}"${sp} stroke="#FFFFFF" stroke-width="7" stroke-linejoin="round" paint-order="stroke">${esc(lb.text)}${sub}</text>`;
  }

  // --- 방위표·축척·제목
  const legendItem = (it, x, y) => {
    let s = '';
    const fs = 21;
    if (it.kind === 'side') {
      const col = SIDE_COLOR[it.side] || C.neutral, soft = it.side === 'friendly' ? C.friendlySoft : it.side === 'enemy' ? C.enemySoft : C.neutralSoft;
      s += it.side !== 'enemy' ? `<rect x="${x}" y="${y - 12}" width="34" height="24" fill="${soft}" stroke="${col}" stroke-width="3"/>` : `<path d="M${x + 17} ${y - 15} L${x + 32} ${y} L${x + 17} ${y + 15} L${x + 2} ${y} Z" fill="${soft}" stroke="${col}" stroke-width="3"/>`;
      s += `<rect x="${x + 44}" y="${y - 4}" width="34" height="9" fill="${col}"/>`;
      s += `<text x="${x + 90}" y="${y + 8}" font-size="${fs}" font-weight="700" fill="${C.ink}">${esc(it.text)}</text>`;
    } else if (it.kind === 'move' && it.move === 'current') {
      let d = `M${x} ${y}`;
      for (let k = 1; k <= 20; k++) d += ` L${f1(x + k * 3)} ${f1(y + 5 * Math.sin(2 * Math.PI * k * 3 / 30))}`;
      s += `<path d="${d}" fill="none" stroke="${CURRENT_COLOR}" stroke-width="4.5" stroke-linecap="round"/><path d="M${x + 78} ${y} L${x + 60} ${y - 10} L${x + 60} ${y + 10} Z" fill="${CURRENT_COLOR}"/>`;
      s += `<text x="${x + 90}" y="${y + 8}" font-size="${fs}" fill="${C.ink}">${esc(it.text)}</text>`;
    } else if (it.kind === 'move') {
      const st = MOVE_STYLE[it.move];
      const sw = Math.min(10, st.w * 0.7);
      s += `<path d="M${x} ${y} L${x + 56} ${y}" stroke="${C.ink2}" stroke-width="${sw}"${st.dash ? ` stroke-dasharray="${st.dash.split(' ').map((v) => Math.max(3, Math.round(v * 0.6))).join(' ')}"` : ''}/>`;
      if (st.double) s += `<path d="M${x} ${y} L${x + 54} ${y}" stroke="#FFFFFF" stroke-width="${f1(sw * 0.35)}"/>`;
      s += `<path d="M${x + 78} ${y} L${x + 54} ${y - 12} L${x + 54} ${y + 12} Z" fill="${C.ink2}"/>`;
      s += `<text x="${x + 90}" y="${y + 8}" font-size="${fs}" fill="${C.ink}">${esc(it.text)}</text>`;
    } else if (it.kind === 'line') {
      const col = it.style === 'boundary' ? '#3A3F45' : C.ink2;
      if (it.style === 'boundary') s += `<path d="M${x} ${y} L${x + 78} ${y}" stroke="${col}" stroke-width="3.5" stroke-dasharray="16 6 3 6"/>`;
      else if (it.style === 'objective') s += `<path d="M${x} ${y} L${x + 78} ${y}" stroke="${col}" stroke-width="5.5" stroke-dasharray="18 10"/>`;
      else {
        s += `<path d="M${x} ${y} L${x + 78} ${y}" stroke="${col}" stroke-width="7"/>`;
        if (it.style === 'defense') s += `<path d="${[8, 30, 52, 74].map((d) => `M${x + d} ${y - 3} L${x + d} ${y - 14}`).join(' ')}" stroke="${col}" stroke-width="3.5"/>`;
      }
      s += `<text x="${x + 90}" y="${y + 8}" font-size="${fs}" fill="${C.ink}">${esc(it.text)}</text>`;
    } else if (it.kind === 'area') {
      const ac = it.color || C.area;
      s += `<rect x="${x + 4}" y="${y - 12}" width="70" height="24" fill="${ac}" fill-opacity="0.16" stroke="${ac}" stroke-width="3" stroke-dasharray="10 6"/>`;
      s += `<text x="${x + 90}" y="${y + 8}" font-size="${fs}" fill="${C.ink}">${esc(it.text)}</text>`;
    }
    return s;
  };
  const northArrow = (x, y) => `<g><circle cx="${x}" cy="${y}" r="30" fill="#FFFFFF" fill-opacity="0.92" stroke="${C.line}" stroke-width="2"/><path d="M${x} ${y - 22} L${x + 11} ${y + 12} L${x} ${y + 5} L${x - 11} ${y + 12} Z" fill="${C.ink}"/><text x="${x}" y="${y + 26}" font-size="15" font-weight="800" fill="${C.ink}" text-anchor="middle">N</text></g>`;
  const scaleBar = (x, y, maxW) => {
    if (tier !== 'A') return '';
    const target = maxW * 0.7 * L.mPerPx;
    const nice = [100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000, 25000, 50000, 100000, 200000].filter((v) => v <= target).pop() || 100;
    const w = nice / L.mPerPx;
    const lab = nice >= 1000 ? `${nice / 1000}km` : `${nice}m`;
    return `<rect x="${x}" y="${y}" width="${f1(w / 2)}" height="9" fill="${C.ink}"/><rect x="${f1(x + w / 2)}" y="${y}" width="${f1(w / 2)}" height="9" fill="#FFFFFF" stroke="${C.ink}" stroke-width="2"/>` +
      `<text x="${x}" y="${y + 32}" font-size="18" fill="${C.ink2}">0</text><text x="${f1(x + w)}" y="${y + 32}" font-size="18" fill="${C.ink2}" text-anchor="end">${lab}</text>`;
  };

  const nStages = data.stages.length;
  const kicker = `${TIER_LABEL[tier] || TIER_LABEL.B} · ${si + 1} / ${nStages}단계${view.zoomed ? ' · 확대' : ''}`;
  let chrome = '';
  const accent = ctx.accent;
  if (L.kind === 'panel') {
    const pn = L.panel, px = pn.x + 30, pw = pn.w - 60;
    chrome += `<rect x="${pn.x}" y="0" width="${pn.w}" height="${pn.h}" fill="#FFFFFF"/><line x1="${pn.x}" y1="0" x2="${pn.x}" y2="${pn.h}" stroke="${C.line}" stroke-width="2"/><rect x="${pn.x}" y="0" width="${pn.w}" height="8" fill="${accent}"/>`;
    let y = 54;
    chrome += `<text x="${px}" y="${y}" font-size="21" font-weight="700" fill="${accent}">${esc(kicker)}</text>`;
    y += 14;
    for (const l of wrap(stage.title || '', 35, pw, 3)) { y += 45; chrome += `<text x="${px}" y="${y}" font-size="35" font-weight="800" fill="${C.ink}">${esc(l)}</text>`; }
    for (const l of stage.when ? wrap(stage.when, 25, pw, 2) : []) { y += 38; chrome += `<text x="${px}" y="${y}" font-size="25" font-weight="600" fill="${C.ink2}">${esc(l)}</text>`; }
    y += 24;
    chrome += `<line x1="${px}" y1="${y}" x2="${px + pw}" y2="${y}" stroke="${C.line}" stroke-width="2"/>`;
    // 범례(아래쪽)와 축척·방위표 높이를 먼저 잡고, 남는 칸에 caption
    const legendH = legend.length ? 40 + legend.length * 38 : 0;
    const bottomH = 84;
    const capTop = y + 12, capBottom = pn.h - bottomH - legendH - 16;
    const capSize = 26, capLH = 38;
    const capLines = wrap(stage.caption || '', capSize, pw, Math.max(1, Math.floor((capBottom - capTop) / capLH)));
    capLines.forEach((l, i) => { chrome += `<text x="${px}" y="${capTop + 28 + i * capLH}" font-size="${capSize}" fill="${C.ink}">${esc(l)}</text>`; });
    let ly = pn.h - bottomH - legendH;
    if (legend.length) {
      chrome += `<text x="${px}" y="${ly + 24}" font-size="20" font-weight="800" fill="${C.ink2}">범례</text>`;
      legend.forEach((it, i) => { chrome += legendItem(it, px, ly + 58 + i * 38); });
    }
    const by = pn.h - bottomH + 18;
    chrome += scaleBar(px, by + 6, pw - 90);
    chrome += northArrow(px + pw - 32, by + 22);
  } else {
    const hd = L.head;
    chrome += `<rect x="0" y="0" width="${W}" height="${hd.h}" fill="#FFFFFF"/><rect x="0" y="0" width="${W}" height="8" fill="${accent}"/><line x1="0" y1="${hd.h}" x2="${W}" y2="${hd.h}" stroke="${C.line}" stroke-width="2"/>`;
    chrome += `<text x="30" y="40" font-size="20" font-weight="700" fill="${accent}">${esc(kicker)}</text>`;
    const whenT = stage.when ? clip(stage.when, 24, W * 0.42) : '';
    const whenW = whenT ? em(whenT) * 24 + 40 : 0;
    chrome += `<text x="30" y="74" font-size="31" font-weight="800" fill="${C.ink}">${esc(clip(stage.title || '', 31, W - 60 - whenW))}</text>`;
    if (whenT) chrome += `<text x="${W - 30}" y="74" font-size="24" font-weight="600" fill="${C.ink2}" text-anchor="end">${esc(whenT)}</text>`;
    if (legendBox) {
      const { x: bx, y: byy, w: bw, h: bh, rows, colW } = legendBox;
      chrome += `<rect x="${f1(bx)}" y="${f1(byy)}" width="${f1(bw)}" height="${bh}" rx="8" fill="#FFFFFF" fill-opacity="0.93" stroke="${C.line}" stroke-width="2"/>`;
      if (legend.length) {
        chrome += `<text x="${f1(bx + 14)}" y="${f1(byy + 30)}" font-size="19" font-weight="800" fill="${C.ink2}">범례</text>`;
        legend.forEach((it, i) => { chrome += legendItem(it, bx + 14 + Math.floor(i / rows) * colW, byy + 60 + (i % rows) * 36); });
      }
      if (tier === 'A') chrome += scaleBar(bx + 14, byy + bh - 44, Math.min(260, bw - 28));
    }
    chrome += northArrow(northAt[0], northAt[1]);
  }
  // 아래 출처 띠
  const ft = footerText(data, usedSources);
  const leadW = em(ft.lead) * 21;
  chrome += `<rect x="0" y="${H - FOOT}" width="${W}" height="${FOOT}" fill="#FFFFFF"/><line x1="0" y1="${H - FOOT}" x2="${W}" y2="${H - FOOT}" stroke="${C.line}" stroke-width="2"/>`;
  chrome += `<text x="24" y="${H - FOOT + 27}" font-size="19" fill="${C.ink2}"><tspan font-size="21" font-weight="800" fill="${C.ink}">${esc(ft.lead)}</tspan>${esc(clip(ft.rest, 19, W - 48 - leadW))}</text>`;
  const baseLine = terrain.href ? `${BASE_CREDIT} · 등고선 ${terrain.interval}m 간격` : '해안선: Natural Earth(퍼블릭 도메인) — 고도 타일을 받지 못해 지형 음영 없이 그림';
  chrome += `<text x="24" y="${H - FOOT + 52}" font-size="17" fill="${C.ink3}">${esc(clip(baseLine + ' · 부대 위치·화살표는 근사이며 정확한 경로가 아님', 17, W - 48))}</text>`;

  // 단계 범위 밖 요소 점검(지도 안이지만 bbox 밖)
  const [S0, W0, N0, E0] = data.bbox;
  for (const u of stage.units || []) if (u.coord && (u.coord[0] < S0 || u.coord[0] > N0 || u.coord[1] < W0 || u.coord[1] > E0)) ctx.info(`${data.id} ${stage.n}단계: 부대 '${u.label}'가 bbox 밖(지도에는 들어감)`);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${FONT}"><defs>${defs}</defs>` +
    `<rect width="${W}" height="${H}" fill="#FFFFFF"/><g clip-path="url(#mapclip)">${bg}${layers.area}${layers.river}${layers.line}${layers.move}${layers.mark}${layers.place}${layers.unit}${layers.label}</g>` +
    `<rect x="${map.x}" y="${map.y}" width="${map.w}" height="${map.h}" fill="none" stroke="${C.line}" stroke-width="2"/>${locator}${chrome}</svg>`;
  const count = (stage.units || []).length + (stage.moves || []).length + (stage.lines || []).length + (stage.areas || []).length + (stage.marks || []).length;
  return { svg, usedSources, footer: ft.lead + ft.rest, count };
}

// ------------------------------------------------------------------ 실행
// PNG 줄이기: python3 PIL이 있으면 256색 팔레트(옥트리 + 오차 확산)로 바꾼다(지형 음영 그림이 1.7MB → 0.35MB 안팎, PPTX 30MB 한도 여유).
// 없으면 resvg 출력 그대로 쓴다.
let PY = null;
function hasPil() {
  if (PY !== null) return PY;
  try { execFileSync('python3', ['-I', '-c', 'import PIL'], { stdio: 'ignore' }); PY = true; } catch { PY = false; }
  return PY;
}
const QUANT_PY = `
import sys, io
from PIL import Image
im = Image.open(io.BytesIO(sys.stdin.buffer.read())).convert('RGB')
Q = getattr(Image, 'Quantize', None); D = getattr(Image, 'Dither', None)
q = im.quantize(colors=256, method=Q.FASTOCTREE if Q else 2, dither=D.FLOYDSTEINBERG if D else 3)
b = io.BytesIO(); q.save(b, 'PNG', optimize=True); sys.stdout.buffer.write(b.getvalue())
`;
function shrinkPng(buf) {
  if (!hasPil()) return buf;
  try { const out = execFileSync('python3', ['-I', '-c', QUANT_PY], { input: buf, maxBuffer: 64 * 1024 * 1024 }); return out.length && out.length < buf.length ? out : buf; } catch { return buf; }
}
function toPng(svg, file) {
  [svg] = useFallback(svg, FONT_CMAP, FALLBACK_FAMILY, FALLBACK_CMAP); // 나눔스퀘어 네오에 없는 글자(é 등)가 든 글은 글 전체를 Pretendard로
  const r = new Resvg(svg, { font: { fontFiles, loadSystemFonts: fontFiles.length === 0, defaultFontFamily: FONT }, fitTo: { mode: 'original' }, background: '#FFFFFF' });
  const png = shrinkPng(r.render().asPng());
  const changed = !fs.existsSync(file) || !fs.readFileSync(file).equals(png);
  if (changed) fs.writeFileSync(file, png);
  return { bytes: png.length, changed };
}
function accentOf(battleRel) {
  try {
    const f = path.join(ROOT, battleRel || '');
    if (!battleRel || !fs.existsSync(f)) return C.branch['합동'];
    const { fm } = parseFrontmatter(fs.readFileSync(f, 'utf8'));
    const b = Array.isArray(fm.branch) ? fm.branch : fm.branch ? [fm.branch] : [];
    return b.length === 1 && C.branch[b[0]] ? C.branch[b[0]] : C.branch['합동'];
  } catch { return C.branch['합동']; }
}

const warnings = [], infos = [], report = [];
if (!fs.existsSync(MAPS)) { console.log(`지도 데이터 폴더 없음: ${path.relative(ROOT, MAPS) || MAPS} — 건너뜀`); process.exit(0); }
const files = fs.readdirSync(MAPS).filter((f) => f.endsWith('.json') && !f.startsWith('.')).sort()
  .filter((f) => !FILTERS.length || FILTERS.some((x) => f.includes(x)));
fs.mkdirSync(OUT, { recursive: true });
const seenIds = new Set();
let drawn = 0, skipped = 0, written = 0;
for (const file of files) {
  const raw = fs.readFileSync(path.join(MAPS, file), 'utf8');
  let data;
  try { data = JSON.parse(raw); } catch (e) { warnings.push(`${file}: JSON 오류 — ${e.message}`); continue; }
  const id = data.id || file.replace(/\.json$/, '');
  data.id = id;
  seenIds.add(id);
  if (!Array.isArray(data.bbox) || data.bbox.length !== 4 || !Array.isArray(data.stages) || !data.stages.length) { warnings.push(`${file}: bbox 또는 stages 없음 — 건너뜀`); continue; }
  const [S0, W0, N0, E0] = data.bbox;
  if (!(S0 < N0 && W0 < E0)) { warnings.push(`${file}: bbox 순서는 [남, 서, 북, 동] — 건너뜀`); continue; }
  const outDir = path.join(OUT, id);
  const metaFile = path.join(outDir, 'maps.json');
  const sourceHash = crypto.createHash('sha1').update(MAPS_VERSION + '\n' + raw + '\n' + JSON.stringify(C)).digest('hex').slice(0, 16);
  let old = null;
  try { old = fs.existsSync(metaFile) ? JSON.parse(fs.readFileSync(metaFile, 'utf8')) : null; } catch { old = null; }
  const stageNo = (st, i) => (Number.isFinite(+st.n) && +st.n > 0 ? +st.n : i + 1);
  if (!UPDATE && old && old.sourceHash === sourceHash && (old.stages || []).every((s) => fs.existsSync(path.join(outDir, path.basename(s.file))))) {
    skipped++; report.push(`${id}: 바뀐 내용 없음(${old.stages.length}단계)`); continue;
  }
  const n = data.stages.length;
  if (n < 4 || n > 8) infos.push(`${id}: 단계 ${n}개(권장 4~8개)`);
  // 바탕(고도 격자·지형 그림)은 화면 범위마다 한 번 만든다: 전체 범위 + 확대한 단계
  const views = [];
  const viewOf = (L, maxZ) => {
    const z = chooseZoom(L, maxZ);
    const el = elevationGrid(L, z);
    let terrain, elevAt = null;
    if (el.grid) {
      terrain = terrainRaster(el.grid, L, land);
      elevAt = (p) => { const x = Math.round(p[0] - L.map.x), y = Math.round(p[1] - L.map.y); if (x < 0 || y < 0 || x >= L.map.w || y >= L.map.h) return null; const v = el.grid[y * L.map.w + x]; return v === v ? v : null; };
    } else terrain = { href: null, interval: null, landD: fallbackLand(L) };
    const v = { L, z, el, terrain, elevAt };
    views.push(v);
    return v;
  };
  const land = Number.isFinite(+data.land_threshold) && data.land_threshold !== null && data.land_threshold !== '' ? +data.land_threshold : LAND_DEFAULT;
  const base = viewOf(makeLayout(data.bbox), 13);
  const L = base.L;
  const units = data.stages.flatMap((s) => s.units || []);
  const sides = { friendly: (data.sides && data.sides.friendly) || sideName(units, 'friendly'), enemy: (data.sides && data.sides.enemy) || sideName(units, 'enemy') };
  const ctx = { warn: (m) => warnings.push(m), info: (m) => infos.push(m), sides, accent: accentOf(data.battle), elevAt: null, land };
  fs.mkdirSync(outDir, { recursive: true });
  const stages = [];
  const keep = new Set(['maps.json']);
  let zoomed = 0;
  data.stages.forEach((st, i) => {
    const no = stageNo(st, i);
    st.n = no;
    const Lz = stageView(st, L);
    const v = Lz ? viewOf(Lz, 14) : base;
    if (Lz) zoomed++;
    else { const hint = zoomHint(st, L); if (hint) infos.push(`${id} ${no}단계: 요소가 지도의 좁은 곳에 몰려 있음 — 단계 bbox ${JSON.stringify(hint)} 정도로 확대를 권함`); }
    ctx.elevAt = v.elevAt;
    const r = renderStage(data, st, i, v.L, v.terrain, ctx, { zoomed: !!Lz, L0: L, terrain0: base.terrain });
    if (r.count > 15) infos.push(`${id} ${no}단계: 요소 ${r.count}개(권장 15개 이내)`);
    const fname = `stage-${no}.png`;
    keep.add(fname);
    const res = toPng(r.svg, path.join(outDir, fname));
    if (res.changed) written++;
    const zb = Lz ? [latOf(Lz.Y1), (Lz.X0 * 360) - 180, latOf(Lz.Y0), (Lz.X1 * 360) - 180].map((v) => Math.round(v * 1e4) / 1e4) : null;
    stages.push({ n: no, steps: (st.steps || []).map(Number).filter(Number.isFinite), title: st.title || '', when: st.when || '', caption: st.caption || '',
      file: `img/maps/${id}/${fname}`, width: W, height: H, ...(zb ? { zoom: zb } : {}), sources: [...r.usedSources], footer: r.footer, elements: r.count, bytes: res.bytes });
  });
  for (const f of fs.readdirSync(outDir)) if (!keep.has(f)) fs.rmSync(path.join(outDir, f), { recursive: true, force: true });
  const tier = String(data.tier || 'B').toUpperCase();
  const meta = {
    id, battle: data.battle || '', title: data.title || '', tier, tierLabel: TIER_LABEL[tier] || TIER_LABEL.B,
    tierNote: data.tier_note || '', approximation: data.approximation || '', notes: Array.isArray(data.notes) ? data.notes : [],
    sides, legendSentence: `지도에서 청색은 ${sides.friendly || '아군'}, 적색은 ${sides.enemy || '적군'}입니다.`,
    base: { ...BASE_INFO, zoom: base.el.grid ? base.z : null, available: !!base.el.grid, contourInterval: base.terrain.interval || null },
    sources: (data.sources || []).map((s) => ({ id: s.id, title: s.title || '', url: s.url || '', license: s.license || '', used_for: s.used_for || '' })),
    stages, checked: data.checked || '',
    sourceHash: sourceHash + (views.every((v) => v.el.grid && !v.el.missing) ? '' : '-fallback'), generatedAt: new Date().toISOString()
  };
  const same = old && JSON.stringify({ ...old, generatedAt: 0 }) === JSON.stringify({ ...meta, generatedAt: 0 });
  if (!same) fs.writeFileSync(metaFile, JSON.stringify(meta, null, 2) + '\n');
  drawn++;
  const kb = stages.reduce((a, s) => a + s.bytes, 0) / 1024;
  const missing = views.reduce((a, v) => a + (v.el.grid ? v.el.missing : 1), 0), got = views.reduce((a, v) => a + v.el.fetched.got, 0);
  if (!base.el.grid) warnings.push(`${id}: 고도 타일을 받지 못해 Natural Earth 해안선으로 대신 그림(지형 음영 없음) — 망이 열리면 다시 실행`);
  else if (missing) warnings.push(`${id}: 고도 타일 일부를 받지 못함(그 부분은 회색이거나 해안선 대체) — 망이 열리면 다시 실행`);
  report.push(`${id}: 등급 ${tier}, ${stages.length}단계${zoomed ? `(확대 ${zoomed})` : ''}, 바탕 ${base.el.grid ? `고도 타일 z${base.z}${zoomed ? `·z${views[views.length - 1].z}` : ''} ${views.reduce((a, v) => a + v.el.tiles, 0)}장${got ? `(새로 받음 ${got})` : ''}` : 'Natural Earth 해안선'}, ${L.kind === 'panel' ? '오른쪽 설명 칸' : '위쪽 제목 띠'}, PNG 합계 ${(kb / 1024).toFixed(1)}MB`);
}
// 입력이 없어진 지도 출력 폴더는 지운다(기본 폴더로 전체를 돌릴 때만)
if (!FILTERS.length && fs.existsSync(OUT)) {
  for (const d of fs.readdirSync(OUT)) {
    const p = path.join(OUT, d);
    if (fs.statSync(p).isDirectory() && !seenIds.has(d) && fs.existsSync(path.join(p, 'maps.json'))) { fs.rmSync(p, { recursive: true, force: true }); report.push(`${d}: 지도 데이터가 없어 출력 폴더를 지움`); }
  }
}
console.log(`전술지도: 데이터 ${files.length}개 — 그림 ${drawn}개(PNG 새로 씀 ${written}장), 바뀐 내용 없음 ${skipped}개${report.length ? '\n  ' + report.join('\n  ') : ''}`);
if (!fontFiles.length) console.log('경고: fonts/ 에 나눔스퀘어 네오가 없어 시스템 글꼴로 그렸습니다.');
if (infos.length) console.log(`참고 ${infos.length}건:\n  ` + infos.join('\n  '));
if (warnings.length) console.log(`경고 ${warnings.length}건:\n  ` + warnings.join('\n  '));
