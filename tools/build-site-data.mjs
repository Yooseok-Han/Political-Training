#!/usr/bin/env node
/**
 * research/ 마크다운 → 웹사이트 데이터 (npm run data)
 *
 *   research/battles/*.md → site/data/battles.json
 *   research/films/*.md   → site/data/films.json
 *   research/TAGS.md      → site/data/synonyms.json (표준 태그 분류 + 연관어 사전)
 *   research/**           → site/research/** (원본 글 사본: site/ 폴더만 배포해도 편집기가 원본을 읽도록. images/ 는 빼고 — 그림은 npm run graphics가 site/img/research/ 로 복사)
 *
 * 규칙
 *  - research/ 파일은 읽기만 한다. 내용은 원문 그대로 옮기고(사실·수치를 만들지 않는다),
 *    `[확인 필요]` 표시는 지우지 않고 화면에서 눈에 띄게 표시할 수 있도록 <span class="verify">로 감싼다.
 *  - 절(## 제목)이 빠진 파일도 건너뛰지 않고, 있는 절만 담는다. 빠진 절은 경고로 알려 준다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readManifest, manifestRefs, shortLicense, isRelated, imageSize, captionText } from './lib/research.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RESEARCH = path.join(ROOT, 'research');
const SITE = path.join(ROOT, 'site');
const DATA = path.join(SITE, 'data');
const warnings = [];

/** 상세 페이지 대표 그림: research/images/<id>/manifest.json 의 첫 비제외 항목(경로는 build-graphics가 복사하는 site/img/research/<id>/) */
function coverImage(id, depth = 1) {
  const dir = path.join(RESEARCH, 'images', id);
  const m = readManifest(dir).find((x) => fs.existsSync(path.join(dir, x.file)));
  // 자기 그림이 없으면 manifest의 {ref: '<다른 id>'}(관련 전투) 첫 그림
  if (!m) { for (const r of depth > 0 ? manifestRefs(dir) : []) { const c = coverImage(r, depth - 1); if (c) return c; } return null; }
  const one = (v) => String(v || '').split(/\s+\/\s+원 설명|\n/)[0].replace(/\s+/g, ' ').trim();
  let caption = captionText(m);
  if (caption.length > 160) caption = caption.slice(0, 158).replace(/\s+\S*$/, '') + '…';
  if (isRelated(m)) caption = '관련 사진: ' + caption;
  const author = one(String(m.author || '').split('\n').filter((l) => !/derivative work/i.test(l))[0] || '').replace(/\s*\((?:talk|토론)\)\s*/gi, '');
  const dim = imageSize(path.join(dir, m.file)) || {};
  return {
    src: `img/research/${id}/${m.file}`, width: dim.width || null, height: dim.height || null,
    alt: one(m.title) || caption, caption, author: author.length > 60 ? author.slice(0, 58) + '…' : author,
    license: shortLicense(m.license), url: m.source_url || '', kind: String(m.kind || 'photo')
  };
}

// ------------------------------------------------------------------ 공통 파싱
function parseFrontmatter(src) {
  const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { fm: {}, body: src };
  const fm = {};
  for (const line of m[1].split(/\r?\n/)) {
    const mm = line.match(/^([A-Za-z_]+):\s*(.*)$/);
    if (!mm) continue;
    let v = mm[2].trim();
    if (v.startsWith('[')) {
      try { v = JSON.parse(v); } catch { v = v.replace(/^\[|\]$/g, '').split(',').map((x) => x.trim().replace(/^["']|["']$/g, '')).filter(Boolean); }
    } else v = v.replace(/^["']|["']$/g, '');
    fm[mm[1]] = v;
  }
  return { fm, body: src.slice(m[0].length) };
}

/** "## 제목" 단위로 나눈다. 제목 뒤 괄호 설명은 key에서 뗀다. */
function splitSections(body) {
  const out = {};
  let key = '_intro';
  out[key] = [];
  for (const line of body.split(/\r?\n/)) {
    const h = line.match(/^##\s+(.+?)\s*$/);
    if (h && !line.startsWith('###')) {
      key = h[1].replace(/\s*\(.*\)\s*$/, '').trim();
      out[key] = out[key] || [];
      continue;
    }
    out[key].push(line);
  }
  return out;
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** 인라인 마크다운 → HTML (굵게, 기울임, 코드, 링크, 맨 URL, [확인 필요]) */
function inline(src) {
  let s = esc(src);
  // `[확인 필요]` → 표시
  s = s.replace(/`(\[[^\]`]*확인[^\]`]*\])`/g, '$1');
  s = s.replace(/\[([^\]\[]*확인 필요[^\]\[]*)\](?!\()/g, '<span class="verify">[$1]</span>');
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*])\*([^*\s][^*]*)\*(?!\*)/g, '$1<em>$2</em>');
  s = s.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  s = s.replace(/(^|[\s(:：])(https?:\/\/[^\s<)]+)/g, (m, pre, url) => `${pre}<a href="${url}" target="_blank" rel="noopener">${url}</a>`);
  return s;
}

/** 글자만 (검색·요약용) */
function plain(src) {
  return String(src)
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[`*>#]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 블록 마크다운 → HTML (문단, 목록, 번호 목록, 인용, ### 소제목). 들여쓴 하위 목록 지원. */
function blocks(lines) {
  const html = [];
  let i = 0;
  const L = lines.slice();
  while (i < L.length) {
    const line = L[i];
    if (!line.trim()) { i++; continue; }
    if (/^###\s+/.test(line)) { html.push(`<h3>${inline(line.replace(/^###\s+/, ''))}</h3>`); i++; continue; }
    if (/^>\s?/.test(line)) {
      const buf = [];
      while (i < L.length && /^>\s?/.test(L[i])) { buf.push(L[i].replace(/^>\s?/, '')); i++; }
      html.push(`<blockquote>${inline(buf.join(' '))}</blockquote>`);
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const { html: h, next } = list(L, i, indentOf(line));
      html.push(h);
      i = next;
      continue;
    }
    const buf = [];
    while (i < L.length && L[i].trim() && !/^\s*([-*]|\d+\.)\s+/.test(L[i]) && !/^###\s+/.test(L[i]) && !/^>/.test(L[i])) { buf.push(L[i].trim()); i++; }
    html.push(`<p>${inline(buf.join(' '))}</p>`);
  }
  return html.join('\n');
}
function indentOf(line) { return line.match(/^\s*/)[0].length; }
function list(L, start, indent) {
  const ordered = /^\s*\d+\.\s+/.test(L[start]);
  const items = [];
  let i = start;
  while (i < L.length) {
    const line = L[i];
    if (!line.trim()) {
      // 빈 줄 다음에 같은 들여쓰기 목록이 이어지면 계속
      let j = i + 1;
      while (j < L.length && !L[j].trim()) j++;
      if (j < L.length && indentOf(L[j]) >= indent && /^\s*([-*]|\d+\.)\s+/.test(L[j])) { i = j; continue; }
      break;
    }
    const ind = indentOf(line);
    const m = line.match(/^\s*([-*]|\d+\.)\s+(.*)$/);
    if (m && ind === indent) { items.push({ text: [m[2]], sub: [] }); i++; continue; }
    if (ind > indent && items.length) {
      if (m) {
        const r = list(L, i, ind);
        items[items.length - 1].sub.push(r.html);
        i = r.next;
      } else { items[items.length - 1].text.push(line.trim()); i++; }
      continue;
    }
    break;
  }
  const tag = ordered ? 'ol' : 'ul';
  return { html: `<${tag}>${items.map((it) => `<li>${inline(it.text.join(' '))}${it.sub.join('')}</li>`).join('')}</${tag}>`, next: i };
}

/** 최상위 목록 항목(하위 줄 포함)을 원문 문자열 배열로 */
function topItems(lines) {
  const items = [];
  for (const line of lines) {
    const m = line.match(/^([-*]|\d+\.)\s+(.*)$/);
    if (m) { items.push([m[2]]); continue; }
    if (line.trim() && items.length && /^\s+/.test(line)) items[items.length - 1].push(line.trim());
  }
  return items;
}

function sectionHtml(sec, name) { return sec[name] ? blocks(sec[name]) : ''; }
function sectionText(sec, name) { return sec[name] ? plain(sec[name].join(' ')) : ''; }

function parseQuiz(lines) {
  if (!lines) return [];
  return topItems(lines).map((parts) => {
    const all = parts.join('\n');
    const ansLineIdx = parts.findIndex((p) => /정답/.test(p));
    const qParts = ansLineIdx >= 0 ? parts.slice(0, ansLineIdx) : parts;
    const ansParts = ansLineIdx >= 0 ? parts.slice(ansLineIdx) : [];
    const qText = qParts.join(' ').replace(/^-\s*/, '');
    const firstOpt = qText.search(/[①②③④⑤]/);
    const question = firstOpt >= 0 ? qText.slice(0, firstOpt).trim() : qText.trim();
    const options = [];
    if (firstOpt >= 0) {
      const optStr = qText.slice(firstOpt);
      const re = /([①②③④⑤])\s*([^①②③④⑤]*)/g;
      let m;
      while ((m = re.exec(optStr))) options.push({ mark: m[1], html: inline(m[2].trim()) });
    }
    const ansStr = ansParts.join(' ').replace(/^-\s*/, '');
    const am = ansStr.match(/정답\s*[:：]?\s*\**\s*([①②③④⑤])\s*\**\s*[.\/—–\-:]*\s*(?:해설\s*[:：]\s*)?(.*)$/);
    if (!am) warnings.push(`퀴즈 정답 해석 실패: ${all.slice(0, 40)}…`);
    return {
      question: inline(question),
      options,
      answer: am ? am[1] : '',
      explain: am ? inline(am[2].replace(/^[\s/—–\-]+/, '').trim()) : inline(ansStr)
    };
  });
}

/** 출처 절: 하위 목록까지 그대로 HTML로, 링크 수를 함께 센다 */
function parseSources(lines) {
  if (!lines) return { html: '', count: 0 };
  const count = (lines.join('\n').match(/https?:\/\//g) || []).length;
  return { html: blocks(lines), count };
}

const ERA_ORDER = ['고대', '삼국·고려', '조선', '근세', '독립운동', '1차대전', '2차대전', '6·25전쟁', '냉전', '베트남전', '북한도발·현대', '현대'];
const TAG_TO_ERA = {
  '#고대': '고대', '#삼국시대': '삼국·고려', '#고려': '삼국·고려', '#조선': '조선', '#근세': '근세', '#독립운동': '독립운동',
  '#1차세계대전': '1차대전', '#2차세계대전': '2차대전', '#6·25전쟁': '6·25전쟁', '#냉전': '냉전', '#베트남전': '베트남전',
  '#북한도발': '북한도발·현대', '#현대전': '현대'
};

/** 날짜 문자열에서 정렬용 연도(기원전은 음수) */
function yearOf(date) {
  const s = String(date || '');
  const bc = s.match(/기원전\s*(\d{1,4})/);
  if (bc) return -Number(bc[1]);
  const m = s.match(/(\d{3,4})(?=-|년|\s|$)/);
  return m ? Number(m[1]) : null;
}
/** 정렬용 값: 연도 + 월/100 + 일/10000 (기원전은 음수 연도) */
function sortKeyOf(date) {
  const y = yearOf(date);
  if (y == null) return null;
  const m = String(date).match(/\d{3,4}-(\d{2})(?:-(\d{2}))?/);
  const mm = m ? Number(m[1]) : 0;
  const dd = m && m[2] ? Number(m[2]) : 0;
  return y + mm / 100 + dd / 10000;
}
function dateLabel(date) {
  // 짧은 표시용: 괄호 설명 앞부분만
  return String(date || '').split(/\s*[(/]/)[0].replace(/`/g, '').trim();
}

const THEMES = ['국가관', '대적관', '군인정신', '역사관'];
const BRANCHES = ['육군', '해군', '공군', '해병대', '합동'];
const arr = (v) => (Array.isArray(v) ? v : v ? [v] : []);

function normTags(tags) { return arr(tags).map((t) => (t.startsWith('#') ? t : '#' + t).replace(/\s+/g, '')); }

function readDir(dir) {
  return fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort();
}

// ------------------------------------------------------------------ 전투사
function buildBattle(file) {
  const src = fs.readFileSync(path.join(RESEARCH, 'battles', file), 'utf8');
  const { fm, body } = parseFrontmatter(src);
  const sec = splitSections(body);
  const id = fm.id || file.replace(/^\d+-|\.md$/g, '');
  for (const need of ['한 줄 요약', '전개', '정신전력 교훈', '토의 질문', '퀴즈', '출처']) if (!sec[need]) warnings.push(`${file}: '${need}' 절 없음`);
  const intro = (sec._intro || []).filter((l) => !/^#\s/.test(l));
  const discussion = topItems(sec['토의 질문'] || []).map((p) => inline(p.join(' ')));
  const tags = normTags(fm.tags);
  const out = {
    id, kind: 'battle', file: `research/battles/${file}`,
    title: fm.title || id,
    scope: fm.scope || '',
    country: fm.country || '',
    era: fm.era || '',
    branch: arr(fm.branch).filter((b) => BRANCHES.includes(b)),
    date: fm.date || '',
    dateLabel: dateLabel(fm.date),
    year: yearOf(fm.date),
    sortKey: sortKeyOf(fm.date),
    place: fm.place || '',
    tags,
    keywords: arr(fm.keywords),
    themes: arr(fm.themes).filter((t) => THEMES.includes(t)),
    notice: blocks(intro),
    summary: sectionText(sec, '한 줄 요약'),
    summaryHtml: sectionHtml(sec, '한 줄 요약'),
    sections: {
      background: sectionHtml(sec, '배경'),
      forces: sectionHtml(sec, '참전 세력과 지휘관'),
      development: sectionHtml(sec, '전개'),
      result: sectionHtml(sec, '결과와 의의'),
      people: sectionHtml(sec, '인물 이야기'),
      lessons: sectionHtml(sec, '정신전력 교훈'),
      learn: sectionHtml(sec, '우리 군이 배울 점'),
      papers: sectionHtml(sec, '참고 논문')
    },
    discussion,
    quiz: parseQuiz(sec['퀴즈']),
    sources: parseSources(sec['출처']),
    text: plain([sec['배경'], sec['전개'], sec['결과와 의의'], sec['인물 이야기'], sec['정신전력 교훈'], sec['우리 군이 배울 점']].flat().filter(Boolean).join(' ')),
    relatedFilms: [],
    cover: coverImage(id)
  };
  return out;
}

// ------------------------------------------------------------------ 영화
function buildFilm(file) {
  const src = fs.readFileSync(path.join(RESEARCH, 'films', file), 'utf8');
  const { fm, body } = parseFrontmatter(src);
  const sec = splitSections(body);
  const id = fm.id || file.replace(/^\d+-|\.md$/g, '');
  for (const need of ['한 줄 소개', '실제 역사 배경', '사실과 각색', '교육 활용 장면', '토의 질문', '출처']) if (!sec[need]) warnings.push(`${file}: '${need}' 절 없음`);
  // 사실과 각색 → ### 소제목으로 나눔
  const fa = { fact: [], fiction: [], other: [] };
  let cur = 'other';
  for (const line of sec['사실과 각색'] || []) {
    const h = line.match(/^###\s+(.+)$/);
    if (h) { cur = /사실/.test(h[1]) && !/각색|창작/.test(h[1]) ? 'fact' : /각색|창작/.test(h[1]) ? 'fiction' : 'other'; continue; }
    fa[cur].push(line);
  }
  const tags = normTags(fm.tags);
  const eras = [...new Set(tags.map((t) => TAG_TO_ERA[t]).filter(Boolean))];
  const runtime = String(fm.runtime || '');
  return {
    id, kind: 'film', file: `research/films/${file}`,
    title: fm.title || id,
    mediaType: fm.type || '영화',
    scope: fm.scope || '',
    year: Number(fm.year) || null,
    director: fm.director || '',
    rating: fm.rating || '',
    runtime: /^\d+$/.test(runtime) ? `${runtime}분` : runtime,
    branch: arr(fm.branch).filter((b) => BRANCHES.includes(b)),
    relatedBattle: fm.related_battle || '',
    era: eras[0] || '',
    eras,
    tags,
    keywords: arr(fm.keywords),
    themes: arr(fm.themes).filter((t) => THEMES.includes(t)),
    summary: sectionText(sec, '한 줄 소개'),
    summaryHtml: sectionHtml(sec, '한 줄 소개'),
    sections: {
      background: sectionHtml(sec, '실제 역사 배경'),
      fact: blocks(fa.fact),
      fiction: blocks(fa.fiction),
      factOther: blocks(fa.other),
      scenes: sectionHtml(sec, '교육 활용 장면'),
      lessons: sectionHtml(sec, '정신전력 교훈'),
      learn: sectionHtml(sec, '우리 군이 배울 점'),
      tips: sectionHtml(sec, '교육 진행 팁')
    },
    discussion: topItems(sec['토의 질문'] || []).map((p) => inline(p.join(' '))),
    sources: parseSources(sec['출처']),
    text: plain([sec['실제 역사 배경'], sec['사실과 각색'], sec['교육 활용 장면'], sec['정신전력 교훈']].flat().filter(Boolean).join(' ')),
    cover: coverImage(id)
  };
}

// ------------------------------------------------------------------ 해시태그 사전
function buildSynonyms() {
  const src = fs.readFileSync(path.join(RESEARCH, 'TAGS.md'), 'utf8');
  const sec = splitSections(src);
  const categories = [];
  let cat = null;
  for (const line of sec['표준 태그'] || []) {
    const h = line.match(/^###\s+(.+)$/);
    if (h) { cat = { name: h[1].trim(), tags: [] }; categories.push(cat); continue; }
    if (cat) for (const m of line.matchAll(/`(#[^`]+)`/g)) cat.tags.push(m[1]);
  }
  const synonyms = {};
  for (const line of sec['연관어'] || []) {
    const m = line.match(/^-\s+(.+?):\s*(.+)$/);
    if (!m) continue;
    const tags = [...m[1].matchAll(/`(#[^`]+)`/g)].map((x) => x[1]);
    if (!tags.length) continue;
    const words = m[2].split(',').map((w) => w.trim()).filter(Boolean);
    for (const t of tags) synonyms[t] = [...new Set([...(synonyms[t] || []), ...words])];
  }
  return { source: 'research/TAGS.md', categories, synonyms };
}

// ------------------------------------------------------------------ 원본 사본
function copyResearch() {
  const dest = path.join(SITE, 'research');
  fs.rmSync(dest, { recursive: true, force: true });
  // research/images 는 tools/build-graphics.mjs가 site/img/research/ 로 따로 복사한다(크기를 줄여서). 여기서는 글 자료만.
  const images = path.join(RESEARCH, 'images');
  fs.cpSync(RESEARCH, dest, { recursive: true, filter: (p) => !path.basename(p).startsWith('.') && p !== images && !p.startsWith(images + path.sep) });
  return dest;
}

// ------------------------------------------------------------------ 실행
const battles = readDir(path.join(RESEARCH, 'battles')).map(buildBattle);
const films = readDir(path.join(RESEARCH, 'films')).map(buildFilm);
const byId = new Map(battles.map((b) => [b.id, b]));
for (const f of films) {
  if (f.relatedBattle && byId.has(f.relatedBattle)) byId.get(f.relatedBattle).relatedFilms.push(f.id);
  else if (f.relatedBattle) warnings.push(`${f.file}: related_battle '${f.relatedBattle}' 전투 자료 없음`);
}
const ids = new Set();
for (const x of [...battles, ...films]) { if (ids.has(x.id)) warnings.push(`id 중복: ${x.id}`); ids.add(x.id); }
battles.sort((a, b) => (a.sortKey ?? 9999) - (b.sortKey ?? 9999));

const generatedAt = new Date().toISOString();
fs.mkdirSync(DATA, { recursive: true });
const syn = buildSynonyms();
fs.writeFileSync(path.join(DATA, 'battles.json'), JSON.stringify({ generatedAt, eraOrder: ERA_ORDER, battles }, null, 1));
fs.writeFileSync(path.join(DATA, 'films.json'), JSON.stringify({ generatedAt, films }, null, 1));
fs.writeFileSync(path.join(DATA, 'synonyms.json'), JSON.stringify({ generatedAt, ...syn }, null, 1));
copyResearch();

// 표준 태그에 없는 태그(자유 태그) 수 집계만 알려 준다
const std = new Set(syn.categories.flatMap((c) => c.tags));
const free = new Set([...battles, ...films].flatMap((x) => x.tags).filter((t) => !std.has(t)));
console.log(`전투사 ${battles.length}건, 영화 ${films.length}건, 표준 태그 ${std.size}개(자유 태그 ${free.size}개), 연관어 태그 ${Object.keys(syn.synonyms).length}개`);
console.log('→ site/data/battles.json, films.json, synonyms.json, site/research/ 사본');
if (warnings.length) { console.log(`경고 ${warnings.length}건:`); for (const w of warnings) console.log('  - ' + w); }
