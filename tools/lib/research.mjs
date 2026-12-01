/**
 * research/ 마크다운 공용 파서 (build-decks.mjs, build-graphics.mjs가 같이 쓴다).
 * research/ 파일은 읽기만 한다.
 *
 *  - extraFrontmatter(src): frontmatter의 여러 줄 값(coords, timeline)을 YAML로 읽는다.
 *    (기존 frontmatter는 한 줄짜리 키를 쓰고, 일부는 엄격한 YAML이 아니어서 전체를 YAML로 읽지 않는다)
 *  - parseCoords / parseTimeline: 여러 표기를 받아 {lat, lon, label} / {when, what} 목록으로
 *  - parseTable: 마크다운 표 → {header, rows}
 *  - parseQuantity: 표 칸 글 → 수치(단일·범위). 애매하면 null(지어내지 않기 위해 보수적으로)
 *  - imageSize: PNG·JPEG·GIF·WebP 크기 읽기
 *  - readManifest: research/images/<id>/manifest.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let YAML = null;
try { YAML = require('yaml'); } catch { /* 없으면 간이 파서 */ }

/** frontmatter 원문(--- 사이 글) */
export function frontmatterText(src) {
  const m = String(src).match(/^---\r?\n([\s\S]*?)\r?\n---/);
  return m ? m[1] : '';
}

/** 최상위 키 하나의 블록(키 줄 + 들여쓴 이어지는 줄) */
function keyBlock(fmText, key) {
  const lines = fmText.split(/\r?\n/);
  const i = lines.findIndex((l) => new RegExp('^' + key + '\\s*:').test(l));
  if (i < 0) return null;
  const out = [lines[i]];
  for (let j = i + 1; j < lines.length; j++) {
    if (/^\S/.test(lines[j]) && !/^-\s/.test(lines[j])) break;   // 다음 최상위 키
    out.push(lines[j]);
  }
  return out.join('\n');
}

function yamlValue(block, key) {
  if (!block) return undefined;
  if (YAML) {
    try { const o = YAML.parse(block); if (o && key in o) return o[key]; } catch { /* 아래 간이 해석 */ }
  }
  // 간이 해석: "key: [a, b]" 또는 "- 항목" 목록
  const first = block.split('\n')[0].replace(/^[^:]+:\s*/, '').replace(/\s+#.*$/, '').trim();
  if (first.startsWith('[')) { try { return JSON.parse(first); } catch { return first.replace(/^\[|\]$/g, '').split(',').map((x) => x.trim()); } }
  if (first) return first;
  return block.split('\n').slice(1).filter((l) => /^\s*-\s+/.test(l)).map((l) => l.replace(/^\s*-\s+/, '').replace(/^["']|["']$/g, ''));
}

/** coords·timeline 등 여러 줄 frontmatter 값 */
export function extraFrontmatter(src) {
  const t = frontmatterText(src);
  const out = {};
  for (const k of ['coords', 'coords_source', 'coords_note', 'timeline']) {
    const b = keyBlock(t, k);
    if (b) out[k] = yamlValue(b, k);
  }
  return out;
}

const num = (v) => (typeof v === 'number' ? v : typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim()) ? +v : NaN);
const okLat = (v) => Number.isFinite(v) && v >= -90 && v <= 90;
const okLon = (v) => Number.isFinite(v) && v >= -180 && v <= 180;

/** coords 값 → [{lat, lon, label}] (없거나 이상하면 []) */
export function parseCoords(v) {
  const pts = [];
  const push = (lat, lon, label) => { lat = num(lat); lon = num(lon); if (okLat(lat) && okLon(lon)) pts.push({ lat, lon, label: label ? String(label) : '' }); };
  const one = (x) => {
    if (x == null) return;
    if (Array.isArray(x)) {
      if (x.length >= 2 && Number.isFinite(num(x[0])) && Number.isFinite(num(x[1]))) push(x[0], x[1], typeof x[2] === 'string' ? x[2] : '');
      else x.forEach(one);
      return;
    }
    if (typeof x === 'object') {
      const lat = x.lat ?? x.latitude ?? x.위도;
      const lon = x.lon ?? x.lng ?? x.long ?? x.longitude ?? x.경도;
      if (lat != null && lon != null) push(lat, lon, x.label || x.name || x.place || x.이름 || '');
      else if (Array.isArray(x.point || x.coords)) { const p = x.point || x.coords; push(p[0], p[1], x.label || x.name || ''); }
      return;
    }
    const m = String(x).match(/(-?\d+(?:\.\d+)?)\s*[,，\s]\s*(-?\d+(?:\.\d+)?)/);
    if (m) push(m[1], m[2], '');
  };
  one(v);
  return pts;
}

/** timeline 값 → [{when, what}] */
export function parseTimeline(v) {
  if (!Array.isArray(v)) return [];
  return v.map((x) => {
    if (x == null) return null;
    if (typeof x === 'object' && !Array.isArray(x)) {
      const when = x.time ?? x.date ?? x.when ?? x.at ?? x.시각 ?? x.날짜 ?? x.datetime;
      const what = x.event ?? x.label ?? x.text ?? x.what ?? x.desc ?? x.description ?? x.내용 ?? x.사건 ?? x.title;
      if (when != null && what != null) return { when: String(when).trim(), what: String(what).trim() };
      const keys = Object.keys(x);
      if (keys.length === 1) return { when: keys[0], what: String(x[keys[0]]).trim() };   // - "06:00": 내용
      return null;
    }
    if (Array.isArray(x) && x.length >= 2) return { when: String(x[0]), what: String(x[1]) };
    const s = String(x).trim();
    let m = s.match(/^(.{2,40}?)\s*(?:[:：](?=\s)|—|–|\s-\s|\|)\s*(.+)$/);
    if (!m) m = s.match(/^((?:\d{3,4}[-.]\d{1,2}[-.]\d{1,2}\.?)?\s*(?:\d{1,2}:\d{2})?)\s+(.+)$/);
    return m && m[1].trim() ? { when: m[1].trim(), what: m[2].trim() } : { when: '', what: s };
  }).filter((x) => x && x.what);
}

/** 마크다운 표(파이프) → {header:[...], rows:[[...]], before:[줄], after:[줄]} 또는 null */
export function parseTable(lines) {
  const isRow = (l) => /^\s*\|.*\|\s*$/.test(l);
  const start = lines.findIndex(isRow);
  if (start < 0) return null;
  let end = start;
  while (end < lines.length && isRow(lines[end])) end++;
  const cells = (l) => l.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, '|').trim());
  const rowsRaw = lines.slice(start, end).map(cells);
  if (rowsRaw.length < 2) return null;
  const sepIdx = rowsRaw.findIndex((r) => r.every((c) => /^:?-{2,}:?$/.test(c.replace(/\s/g, '')) || c === ''));
  const header = sepIdx === 1 ? rowsRaw[0] : null;
  const rows = rowsRaw.filter((r, i) => i !== sepIdx && !(header && i === 0));
  return { header: header || rowsRaw[0].map(() => ''), rows, before: lines.slice(0, start), after: lines.slice(end) };
}

// ---------------------------------------------------------------- 수치 읽기(막대 도표용)
const UNIT_RE = '(명|척|대|기|문|정|발|톤|개|량|척)';
function koNumber(s) {
  // "1만 2천", "12,000", "2.5만", "300여"
  s = String(s).replace(/,/g, '').trim();
  let m = s.match(/^(\d+(?:\.\d+)?)\s*만(?:\s*(\d+(?:\.\d+)?)\s*천)?(?:\s*(\d+))?/);
  if (m) return Math.round(+m[1] * 10000 + (m[2] ? +m[2] * 1000 : 0) + (m[3] ? +m[3] : 0));
  m = s.match(/^(\d+(?:\.\d+)?)\s*천/);
  if (m) return Math.round(+m[1] * 1000);
  m = s.match(/^(\d+(?:\.\d+)?)/);
  return m ? +m[1] : NaN;
}
/**
 * 표 칸 글 → {min, max, unit, approx, text} 또는 null.
 *  - 한 개 수치: "약 13척", "1만 2천 명"
 *  - 범위: "120~133척", "2만–3만 명", 출처별로 다른 값 "133척(난중일기) / 200여 척(징비록)"
 *  - 종류가 다른 수치가 섞인 칸("판옥선 13척, 협선 32척")은 애매하므로 null
 *  - [확인 필요]가 든 칸은 null
 */
export function parseQuantity(cell) {
  const raw = String(cell || '');
  if (!raw.trim() || /확인 필요/.test(raw)) return null;
  const t = raw.replace(/\*\*/g, '').replace(/`/g, '');
  const numPat = '(\\d[\\d,]*(?:\\.\\d+)?\\s*(?:만(?:\\s*\\d+(?:\\.\\d+)?\\s*천)?|천)?)';
  // 범위 표기
  let m = t.match(new RegExp(numPat + '\\s*(?:여\\s*)?' + UNIT_RE + '?\\s*[~〜–—]\\s*' + numPat + '\\s*(?:여\\s*)?' + UNIT_RE));
  if (m) {
    const a = koNumber(m[1]), b = koNumber(m[3]);
    if (Number.isFinite(a) && Number.isFinite(b) && (!m[2] || m[2] === m[4])) return { min: Math.min(a, b), max: Math.max(a, b), unit: m[4], approx: /약|여|정도|내외|안팎/.test(t), text: raw.trim() };
  }
  const all = [...t.matchAll(new RegExp(numPat + '\\s*(여\\s*)?' + UNIT_RE, 'g'))]
    .map((x) => ({ v: koNumber(x[1]), unit: x[3], at: x.index })).filter((x) => Number.isFinite(x.v) && x.v > 0);
  if (!all.length) return null;
  const unit = all[0].unit;
  if (all.some((x) => x.unit !== unit)) return null;
  if (all.length === 1) return { min: all[0].v, max: all[0].v, unit, approx: /약|여|정도|내외|안팎|이상|이하/.test(t), text: raw.trim() };
  // 여러 수치: 출처별 대안 표기('/', '또는', 괄호 출처, ';')일 때만 범위로 본다
  const alt = /\s\/\s|또는|혹은|;|설\b|\)\s*[,，/]\s*\d/.test(t) || (t.match(/\(/g) || []).length >= all.length - 0;
  const mixed = /[가-힣]+\s*\d[\d,]*\s*(?:여\s*)?(척|명|대)\s*[,，]\s*[가-힣]+\s*\d/.test(t) && !/\(/.test(t);
  if (!alt || mixed) return null;
  const vs = all.map((x) => x.v);
  return { min: Math.min(...vs), max: Math.max(...vs), unit, approx: /약|여|정도|내외|안팎/.test(t), text: raw.trim() };
}

// ---------------------------------------------------------------- 이미지 크기
export function imageSize(file) {
  let buf;
  try { const fd = fs.openSync(file, 'r'); buf = Buffer.alloc(256 * 1024); const n = fs.readSync(fd, buf, 0, buf.length, 0); fs.closeSync(fd); buf = buf.subarray(0, n); } catch { return null; }
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), type: 'png' };
  if (buf.length > 10 && buf.toString('ascii', 0, 3) === 'GIF') return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8), type: 'gif' };
  if (buf.length > 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    const fmt = buf.toString('ascii', 12, 16);
    if (fmt === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3), type: 'webp' };
    if (fmt === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff, type: 'webp' };
    if (fmt === 'VP8L') { const b = buf.readUInt32LE(21); return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1, type: 'webp' }; }
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const mk = buf[i + 1];
      if (mk === 0xd8 || mk === 0x01 || (mk >= 0xd0 && mk <= 0xd7)) { i += 2; continue; }
      const len = buf.readUInt16BE(i + 2);
      if ((mk >= 0xc0 && mk <= 0xcf) && mk !== 0xc4 && mk !== 0xc8 && mk !== 0xcc) return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5), type: 'jpg' };
      i += 2 + len;
    }
  }
  return null;
}

/** research/images/<id>/manifest.json → 배열(없거나 깨지면 []).
 *  "exclude": true 항목(저작권 불명·저해상도·부적절)은 기본으로 뺀다 — 슬라이드·사이트·이미지 출처 어디에도 쓰지 않는다.
 *  {all: true}면 제외 항목까지 돌려준다(복사 단계에서 제외 파일을 거르는 용도). */
export function readManifest(dir, opts = {}) {
  const f = path.join(dir, 'manifest.json');
  if (!fs.existsSync(f)) return [];
  try {
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    const arr = Array.isArray(j) ? j : Array.isArray(j.images) ? j.images : [];
    return arr.filter((x) => x && x.file && (opts.all || !isExcluded(x)));
  } catch { return []; }
}
/** manifest 항목이 제외 표시인지("exclude": true / "true") */
export const isExcluded = (m) => !!m && (m.exclude === true || String(m.exclude).toLowerCase() === 'true');
/** 사건 현장을 직접 찍은 것이 아니라 같은 시기·같은 부대·같은 장비 등을 보여 주는 '관련 사진'인지("related": true) */
export const isRelated = (m) => !!m && (m.related === true || String(m.related).toLowerCase() === 'true');

/** manifest 설명 → 캡션용 한 줄: 다국어 설명이면 한국어 부분을, 언어 표시("English:" 등)는 떼고,
 *  소장처 관리 문구("General notes: …")처럼 내용이 아닌 설명이면 제목을 쓴다. 설명을 새로 쓰지 않는다. */
export function captionText(m) {
  const one = (v) => String(v || '').replace(/[\u200b\u200e\u200f\ufeff]/g, '').split(/\s+\/\s+원 설명|\n/)[0].replace(/\s+/g, ' ').trim();
  const LANG = '(?:English|한국어|Polski|Français|Deutsch|Español|Italiano|日本語|中文(?:[（(][^）)]*[）)])?|Русский|Tiếng Việt)';
  let d = one(m.description);
  const ko = d.match(new RegExp('한국어\\s*[:：]\\s*(.+?)(?:\\s+' + LANG + '\\s*[:：]|$)'));
  if (ko) d = ko[1].trim();
  d = d.replace(new RegExp('^' + LANG + '\\s*[:：]\\s*'), '').trim();
  // 국방화보 사진의 머리말(발행물 이름)만 떼고 사진 설명을 쓴다
  d = d.replace(/^\d{4}\s*국방화보\s*Rep\.\s*of Korea,?\s*Defense Photo Magazine\s*/i, '').trim();
  const title = one(m.title).replace(/\.(jpe?g|png|svg|tiff?)$/i, '').replace(/\s+-\s+NARA\s+-\s+\d+$/, '');
  if (!d || /^General notes\s*:/i.test(d) || /^(NH|SC|IWM)\s*\d+/.test(d) && d.length < 20) d = title;
  return d;
}

/** manifest.json 의 참조 항목 [{ref: '<다른 id>'}] → 참조 id 목록(영화가 관련 전투의 그림을 함께 쓸 때) */
export function manifestRefs(dir) {
  const f = path.join(dir, 'manifest.json');
  if (!fs.existsSync(f)) return [];
  try {
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    const arr = Array.isArray(j) ? j : Array.isArray(j.images) ? j.images : [];
    return [...arr.filter((x) => x && x.ref).map((x) => String(x.ref)), ...(!Array.isArray(j) && j.ref ? [String(j.ref)] : [])];
  } catch { return []; }
}

/** 라이선스 표기 줄이기: "CC BY-SA 4.0", "퍼블릭 도메인", "공공누리 제1유형" */
export function shortLicense(l) {
  const s = String(l || '').trim();
  if (/public\s*domain|^pd\b|퍼블릭\s*도메인|공유\s*저작물/i.test(s)) return '퍼블릭 도메인';
  if (/공공누리/.test(s)) return s.replace(/\s+/g, ' ');
  return s.replace(/Creative Commons /i, 'CC ').replace(/Attribution-ShareAlike/i, 'BY-SA').replace(/Attribution/i, 'BY');
}

// ---------------------------------------------------------------- 기본 파서(한 줄 frontmatter, ## 절)
export function parseFrontmatter(src) {
  const m = String(src).match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { fm: null, body: src };
  const fm = {};
  for (const line of m[1].split(/\r?\n/)) {
    const mm = line.match(/^([A-Za-z_]+):\s*(.*)$/);
    if (!mm) continue;
    let v = mm[2].trim();
    if (v.startsWith('[')) {
      try { v = JSON.parse(v); } catch { v = v.replace(/\s+#.*$/, '').replace(/^\[|\]$/g, '').split(',').map((x) => x.trim().replace(/^["']|["']$/g, '')).filter(Boolean); }
    } else v = v.replace(/^["']|["']$/g, '');
    fm[mm[1]] = v;
  }
  return { fm, body: src.slice(m[0].length) };
}
/** "## 제목"(괄호 설명 뗌) → {lines, subs:{"### 소제목": lines}, order:[소제목]} */
export function parseSections(body) {
  const secs = {};
  let name = null, sub = null;
  for (const line of String(body).split(/\r?\n/)) {
    const h2 = line.match(/^##\s+(.+?)\s*$/);
    const h3 = line.match(/^###\s+(.+?)\s*$/);
    if (h2 && !/^###/.test(line)) { name = h2[1].trim().replace(/\s*\(.*\)\s*$/, ''); sub = null; secs[name] = { lines: [], subs: {}, order: [] }; continue; }
    if (h3 && name) { sub = h3[1].trim(); secs[name].subs[sub] = []; secs[name].order.push(sub); continue; }
    if (!name || /^#\s/.test(line)) continue;
    if (sub) secs[name].subs[sub].push(line); else secs[name].lines.push(line);
  }
  return secs;
}
/** 절 안의 모든 줄(소제목 포함) */
export function allLines(sec) {
  if (!sec) return [];
  return [...sec.lines, ...sec.order.flatMap((k) => sec.subs[k])];
}

// ---------------------------------------------------------------- 전쟁영웅(research/heroes/) 도우미
/** research/heroes/ 의 인물 파일(k01-…, w01-…)만. EXCLUDED.md 같은 검토 메모는 뺀다 */
export const isHeroFile = (name) => /^[kw]\d+-.*\.md$/.test(name);

/** frontmatter `coords:` 줄 끝의 YAML 주석(# 뒤 글) — 사람이 적은 지점 설명 */
export function coordsComment(src) {
  const m = frontmatterText(src).match(/^coords:[^\n#]*#\s*(.+)$/m);
  return m ? m[1].trim() : '';
}

/**
 * 좌표 설명(coords 주석 또는 coords_source) → 위치도에 쓸 짧은 장소 이름과 성격.
 *  "추정 — 축석령 고개(경기 의정부시 …) 대표값 [확인 필요]" → {place: '축석령 고개', memorial: false}
 *  "대표 기념지 — 경남 창원시 진해구 해군사관학교(동상 소재지) 지도상 대략값. …" → {place: '경남 창원시 진해구 해군사관학교', memorial: true}
 * 설명에 없는 이름을 만들지 않는다(글을 줄이기만 한다).
 */
export function heroPlace(src, extra = {}) {
  const notes = [coordsComment(src), String(extra.coords_source || '')].filter(Boolean);
  const qual = (s) => /^(추정|대략값|근사값|대표 기념지|대표값)$/.test(s) || /research\/|\.md\b|전투사\s+[a-z]|같은\s*(값|좌표|기준|추정값)|위키|백과|브리핑|보도|자료|좌표는/.test(s);
  for (const note of notes) {
    const t = note.replace(/`/g, '').replace(/\*\*/g, '').replace(/\[[^\]]*\]?/g, ' ').replace(/\s+/g, ' ').trim();
    for (let seg of t.split(/\s+[—–]\s+/)) {
      // 괄호 먼저: 짧은 다른 이름(울돌목 등)만 남기고 설명·출처 괄호는 뗀다(괄호 안 쉼표에서 끊기지 않게)
      seg = seg.replace(/\s*\(([^()]*)\)/g, (m, inner) => (inner.length <= 6 && !/\d|기준|소재|섬|좌표|사진|일대|부근|거점/.test(inner) ? `(${inner})` : ''));
      seg = seg.split(/(?<![A-Z])[.。;]\s|,\s|\s\/\s/)[0].trim();
      if (!seg || qual(seg)) continue;
      for (let k = 0; k < 3; k++) seg = seg.replace(/\s*(?:의\s*)?(?:지도상\s*)?(?:대표값|근사값|대략값|좌표|일대|부근|중심부|대표 거점|지점)\s*$/g, '').trim();
      seg = seg.replace(/^(?:추정|대략값|대표 기념지)\s*/, '').trim();
      if (seg.length < 2) continue;
      return { place: seg, memorial: /대표 기념지/.test(note) || /동상|기념(?:비|탑|관|공원|지)|현충원|묘역|추모|공원/.test(seg), note: t };
    }
  }
  return { place: '', memorial: false, note: notes[0] || '' };
}

/** 위치도 점 옆에 쓸 짧은 이름: 긴 장소 설명이면 끝쪽 낱말(구체적인 이름)만 남긴다(최대 max자) */
export function shortPlaceLabel(place, max = 16) {
  const t = String(place || '').replace(/['‘’"“”]/g, '').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const words = t.split(' ');
  let out = '';
  for (let i = words.length - 1; i >= 0; i--) {
    const next = words[i] + (out ? ' ' + out : '');
    if (next.length > max && out) break;
    out = next;
  }
  return out.length > max + 6 ? out.slice(0, max) + '…' : out;
}
