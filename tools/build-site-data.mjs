#!/usr/bin/env node
/**
 * research/ 마크다운 → 웹사이트 데이터 (npm run data)
 *
 *   research/battles/*.md → site/data/battles.json
 *   research/films/*.md   → site/data/films.json
 *   research/heroes/*.md  → site/data/heroes.json (전쟁영웅. 전투 데이터에는 역참조 heroes 목록을 더한다)
 *   research/TAGS.md      → site/data/synonyms.json (표준 태그 분류 + 연관어 사전, #전쟁영웅 연관어 포함)
 *   research/**           → site/research/** (원본 글 사본: site/ 폴더만 배포해도 편집기가 원본을 읽도록. images/·graphics/ 는 빼고 — 그림은 npm run graphics가 site/img/research/·site/img/graphics/ 로 복사.
 *                           heroes/EXCLUDED.md(제외 인물 검토 메모)는 교육 자료가 아니므로 사본에서 뺀다)
 *
 * 규칙
 *  - research/ 파일은 읽기만 한다. 내용은 원문 그대로 옮기고(사실·수치를 만들지 않는다),
 *    `[확인 필요]` 표시는 지우지 않고 화면에서 눈에 띄게 표시할 수 있도록 <span class="verify">로 감싼다.
 *  - 절(## 제목)이 빠진 파일도 건너뛰지 않고, 있는 절만 담는다. 빠진 절은 경고로 알려 준다.
 *  - 교관용 블록(<!-- 교관용 --> … <!-- /교관용 -->: 피교육생이 몰라도 되는 세부)은 본문에서 빼고, 각 절 끝에 접힌
 *    '상세 기록(교관 참고)'(<details class="instructor-detail">)로 붙인다. 토의·퀴즈·출처·요약처럼 화면이 따로 그리는 절은
 *    instructor.{summary,notice,discussion,quiz,sources} 로 따로 담는다. 검색용 글(text)에는 블록 내용도 넣는다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readManifest, manifestRefs, shortLicense, isRelated, imageSize, captionText, extraFrontmatter, parseTimeline, splitInstructor, normalizeHeadings, INSTRUCTOR_MARK } from './lib/research.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// --research=<폴더> --data=<폴더>: 시험용(기본: 저장소 research/ → site/data/). --data를 주면 site/ 에는 아무것도 쓰지 않는다
// (site/research 사본·영웅 대표 그림 임시 복사를 건너뛴다).
const optArg = (k) => { const a = process.argv.find((x) => x.startsWith('--' + k + '=')); return a ? path.resolve(a.slice(k.length + 3)) : null; };
const TEST_DATA = optArg('data');
const RESEARCH = optArg('research') || path.join(ROOT, 'research');
const SITE = path.join(ROOT, 'site');
const DATA = TEST_DATA || path.join(SITE, 'data');
const warnings = [];

/** 상세 페이지 대표 그림: research/images/<id>/manifest.json 의 첫 비제외 항목(경로는 build-graphics가 복사하는 site/img/research/<id>/) */
function coverImage(id, depth = 1, pick = (list) => list[0]) {
  const dir = path.join(RESEARCH, 'images', id);
  const m = pick(readManifest(dir).filter((x) => fs.existsSync(path.join(dir, x.file))));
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

/** "## 제목" 단위로 나눈다. 제목 뒤 괄호 설명은 key에서 뗀다.
 *  교관용 블록은 본문 줄에서 빼고 out.instr[절]에(블록 목록), 블록까지 든 원문 줄은 out.raw[절]에 둔다(둘 다 열거되지 않는 속성). */
function splitSections(body) {
  const { body: student, blocks } = splitInstructor(body);
  const cut = (text) => {
    const out = {};
    let key = '_intro';
    out[key] = [];
    for (const line of text.split(/\r?\n/)) {
      const h = line.match(/^##\s+(.+?)\s*$/);
      if (h && !line.startsWith('###')) {
        key = h[1].replace(/\s*\(.*\)\s*$/, '').trim();
        out[key] = out[key] || [];
        continue;
      }
      out[key].push(line);
    }
    return out;
  };
  const out = cut(student);
  const instr = {};
  for (const b of blocks) (instr[b.sec || '_intro'] = instr[b.sec || '_intro'] || []).push(b);
  Object.defineProperty(out, 'instr', { value: instr, enumerable: false });
  Object.defineProperty(out, 'raw', { value: cut(normalizeHeadings(body).split(/\r?\n/).filter((l) => !INSTRUCTOR_MARK.test(l) || l.replace(INSTRUCTOR_MARK, '').trim()).map((l) => l.replace(new RegExp(INSTRUCTOR_MARK.source, 'g'), '')).join('\n')), enumerable: false });
  return out;
}

/** 교관용 블록들 → 접힌 '상세 기록(교관 참고)' 상자(없으면 '') */
function instructorBox(list) {
  if (!list || !list.length) return '';
  const inner = list.map((b) => {
    const ind = Math.min(...b.lines.filter((l) => l.trim()).map((l) => l.match(/^\s*/)[0].length));
    return blocks(b.lines.map((l) => l.slice(Number.isFinite(ind) ? ind : 0)));
  }).filter(Boolean).join('\n');
  return inner ? `<details class="instructor-detail"><summary>상세 기록(교관 참고)</summary><div class="instructor-body">${inner}</div></details>` : '';
}
/** 화면이 따로 그리는 절(요약·토의·퀴즈·출처 등)의 교관용 상자 */
function instructorOf(sec, map) {
  const out = {};
  for (const [k, name] of Object.entries(map)) { const h = instructorBox((sec.instr || {})[name]); if (h) out[k] = h; }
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

function sectionHtml(sec, name) { return (sec[name] ? blocks(sec[name]) : '') + instructorBox((sec.instr || {})[name]); }
function sectionText(sec, name) { return sec[name] ? plain(sec[name].join(' ')) : ''; }

function parseQuiz(lines) {
  if (!lines) return [];
  return topItems(lines).map((parts) => {
    const all = parts.join('\n');
    const ansLineIdx = parts.findIndex((p) => /정답/.test(p));
    let qParts = ansLineIdx >= 0 ? parts.slice(0, ansLineIdx) : parts;
    let ansParts = ansLineIdx >= 0 ? parts.slice(ansLineIdx) : [];
    // 한 줄 퀴즈("문제 ① … ④ … — **정답 ②** 해설")는 정답 앞을 문제로 떼어 낸다
    if (ansLineIdx >= 0) {
      const sp = parts[ansLineIdx].match(/^(.*?)(?:\s*[—–]\s*)?(\**\s*정답.*)$/);
      if (sp && sp[1].replace(/^[-\s*]+/, '').trim()) {
        qParts = [...qParts, sp[1]];
        ansParts = [sp[2], ...parts.slice(ansLineIdx + 1)];
      }
    }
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

// '전근대'·'해외파병'은 전쟁영웅 frontmatter의 시대 값(전투사에는 없음). 화면 필터는 자료가 있는 시대만 보여 준다.
const ERA_ORDER = ['전근대', '고대', '삼국·고려', '조선', '근세', '독립운동', '1차대전', '2차대전', '6·25전쟁', '냉전', '베트남전', '북한도발·현대', '현대', '해외파병'];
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
  const raw = sec.raw;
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
    instructor: instructorOf(sec, { summary: '한 줄 요약', notice: '_intro', discussion: '토의 질문', quiz: '퀴즈', sources: '출처' }),
    text: plain([raw['배경'], raw['전개'], raw['결과와 의의'], raw['인물 이야기'], raw['정신전력 교훈'], raw['우리 군이 배울 점']].flat().filter(Boolean).join(' ')),
    relatedFilms: [],
    cover: coverImage(id),
    // 전술지도(research/maps/<id>.json이 있으면): 상세 페이지가 npm run maps의 출력 maps.json을 읽어 단계별 지도를 보여 준다
    ...(fs.existsSync(path.join(RESEARCH, 'maps', id + '.json')) ? { maps: `img/maps/${id}/maps.json` } : {})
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
  const faKind = (h) => (/사실/.test(h) && !/각색|창작/.test(h) ? 'fact' : /각색|창작/.test(h) ? 'fiction' : 'other');
  let cur = 'other';
  for (const line of sec['사실과 각색'] || []) {
    const h = line.match(/^###\s+(.+)$/);
    if (h) { cur = faKind(h[1]); continue; }
    fa[cur].push(line);
  }
  // 교관용 블록은 블록 앞 소제목(사실/각색)의 칸 끝에
  const faInstr = { fact: [], fiction: [], other: [] };
  for (const b of (sec.instr || {})['사실과 각색'] || []) faInstr[b.sub ? faKind(b.sub) : 'other'].push(b);
  const raw = sec.raw;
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
      fact: blocks(fa.fact) + instructorBox(faInstr.fact),
      fiction: blocks(fa.fiction) + instructorBox(faInstr.fiction),
      factOther: blocks(fa.other) + instructorBox(faInstr.other),
      scenes: sectionHtml(sec, '교육 활용 장면'),
      lessons: sectionHtml(sec, '정신전력 교훈'),
      learn: sectionHtml(sec, '우리 군이 배울 점'),
      tips: sectionHtml(sec, '교육 진행 팁')
    },
    discussion: topItems(sec['토의 질문'] || []).map((p) => inline(p.join(' '))),
    sources: parseSources(sec['출처']),
    instructor: instructorOf(sec, { summary: '한 줄 소개', discussion: '토의 질문', sources: '출처' }),
    text: plain([raw['실제 역사 배경'], raw['사실과 각색'], raw['교육 활용 장면'], raw['정신전력 교훈']].flat().filter(Boolean).join(' ')),
    cover: coverImage(id)
  };
}

// ------------------------------------------------------------------ 전쟁영웅
// 기본 순서: 국내 현대 → 국내 6·25전쟁 → 국내 전근대·독립운동 → 국제 (묶음 안은 파일 번호 순)
const HERO_GROUPS = ['국내 현대', '국내 6·25전쟁', '국내 전근대·독립운동', '국제'];
function heroGroup(scope, era) {
  if (scope === '국제') return 3;
  if (era === '6·25전쟁') return 1;
  if (['전근대', '고대', '삼국·고려', '조선', '근세', '독립운동'].includes(era)) return 2;
  return 0;
}

/** 영웅 대표 그림: manifest에서 kind=portrait(초상)를 먼저, 없으면 첫 비제외 그림.
 *  site/img/research/<id>/ 에 그 파일이 아직 없으면(그림 복사 단계 npm run graphics 전) 원본을 그대로 한 장 복사해 둔다.
 *  npm run graphics가 나중에 폴더째 다시 복사(큰 그림은 줄여서)하므로 충돌하지 않는다. */
function heroCover(id) {
  const dir = path.join(RESEARCH, 'images', id);
  let chosen = null;
  const cover = coverImage(id, 0, (list) => (chosen = list.find((x) => String(x.kind) === 'portrait') || list[0]));
  if (!cover || !chosen) return null;
  cover.portrait = cover.kind === 'portrait' && !isRelated(chosen);
  const dst = path.join(SITE, cover.src);
  if (!fs.existsSync(dst) && !TEST_DATA) {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(path.join(dir, chosen.file), dst);
    heroImagesCopied++;
  }
  return cover;
}
let heroImagesCopied = 0;

/** "## 한 줄 소개" 절: 본문 문단 + 인용(>) 안내문. '교육 전 참고'·'교육 시 유의'는 눈에 띄는 안내 상자로 쓴다. */
function splitIntro(lines) {
  const text = [];
  const notes = [];
  let cur = null;
  for (const line of lines || []) {
    if (/^>\s?/.test(line)) {
      if (!cur) { cur = []; notes.push(cur); }
      cur.push(line.replace(/^>\s?/, ''));
    } else { cur = null; if (line.trim()) text.push(line); }
  }
  const caution = [];
  const other = [];
  for (const n of notes) {
    const s = n.join(' ').trim();
    (/교육\s*전\s*참고|교육\s*시\s*유의/.test(s) ? caution : other).push(/교육\s*전\s*참고|교육\s*시\s*유의/.test(s) ? n : s);
  }
  // 상자 제목은 원문의 앞머리("교육 전 참고 — …:", "교육 시 유의:")를 그대로 쓴다
  const cautionOut = caution.map((n) => {
    const s = n.join(' ').trim();
    // 여러 문단·목록으로 된 상자: 첫 줄의 굵은 제목을 상자 제목으로, 나머지는 문단·목록 그대로
    if (n.some((l) => !l.trim()) || n.some((l) => /^\s*[-*]\s/.test(l))) {
      const f = n.findIndex((l) => l.trim());
      const tm = n[f].trim().match(/^\*\*\s*(교육\s*(?:전\s*참고|시\s*유의)[^*]*?)\s*[:：]?\s*\*\*\s*[:：]?\s*(.*)$/);
      const rest = tm ? [...(tm[2] ? [tm[2]] : []), ...n.slice(f + 1)] : n;
      return { title: tm ? tm[1].trim() : '교육 전 참고', html: blocks(rest), block: true };
    }
    const m = s.match(/^\**\s*(교육\s*(?:전\s*참고|시\s*유의)[^:：*]*?)\s*\**\s*[:：]\s*\**\s*(.*)$/);
    return m ? { title: m[1].trim(), html: inline(m[2].trim()) } : { title: '교육 전 참고', html: inline(s) };
  });
  return { text, caution: cautionOut, notes: other.map(inline) };
}

/** 결정적 순간에서 처음 나오는 연도(정렬용). 없으면 null */
function firstYear(lines) {
  const m = plain((lines || []).join(' ')).match(/(?:^|[^\d])(1\d{3}|20\d{2})년/);
  return m ? Number(m[1]) : null;
}

function buildHero(file) {
  const src = fs.readFileSync(path.join(RESEARCH, 'heroes', file), 'utf8');
  const { fm, body } = parseFrontmatter(src);
  const extra = extraFrontmatter(src);
  const sec = splitSections(body);
  const id = fm.id || file.replace(/^[kw]\d+-|\.md$/g, '');
  const num = (file.match(/^([kw]\d+)/) || [])[1] || '';
  for (const need of ['한 줄 소개', '결정적 순간', '정신전력 교훈', '토의 질문', '퀴즈', '출처']) if (!sec[need]) warnings.push(`heroes/${file}: '${need}' 절 없음`);
  const h1 = (body.match(/^#\s+(.+)$/m) || [])[1];
  const fullTitle = fm.title || id;
  const name = (h1 || fullTitle.replace(/\s*\((?:[^()]|\([^()]*\))*\)/g, '')).trim();
  // 계급·직책: 제목의 " (…)" 괄호(여러 사람이면 ' / '로 잇는다)
  const rank = [...fullTitle.matchAll(/\s\(((?:[^()]|\([^()]*\))*)\)/g)].map((m) => m[1].trim()).join(' / ');
  const living = String(fm.living).toLowerCase() === 'true';
  const tags = normTags(fm.tags);
  const scope = fm.scope || '';
  const era = fm.era || '';
  const eras = [...new Set([era, ...tags.map((t) => TAG_TO_ERA[t])].filter(Boolean))];
  const intro = splitIntro(sec['한 줄 소개']);
  // 생존 인물: 한 줄 소개·안내문에 든 작성 원칙 문장("생존 인물이므로 공개된 공적 행적만 다룬다" 등)은
  // 카드·상세에 '생존' 표시가 되므로 화면용 데이터에서 뺀다(사실 내용은 그대로, 원 자료 사본에는 남는다).
  if (living) {
    const meta = /생존|공개된\s*(?:군\s*)?공적[^.]*(?:쓴다|다룬다)|본인이 공개 석상/;
    const scrub = (s) => String(s).split(/(?<=\.)\s+/).filter((x) => !meta.test(x)).join(' ').trim();
    intro.text = intro.text.map(scrub).filter(Boolean);
    intro.notes = intro.notes.map(scrub).filter((x) => x.replace(/<[^>]+>/g, '').trim());
  }
  const lessonLines = [sec['정신전력 교훈'], sec['리더십·정신 분석']].flat().filter(Boolean).join(' ');
  const themes = THEMES.filter((t) => tags.includes('#' + t) || new RegExp(`\\*\\*${t}\\*\\*`).test(lessonLines));
  let timeline = parseTimeline(extra.timeline);
  // 생존 인물: 출생일 등 사생활 정보는 싣지 않는다
  if (living) timeline = timeline.filter((t) => !/출생|태어/.test(t.what));
  const honors = arr(fm.honors).map(String);
  const relatedBattles = arr(fm.related_battles).map(String).filter(Boolean);
  const momentYear = firstYear(sec['결정적 순간']);
  const diedYear = living ? null : yearOf(fm.died);
  const out = {
    id, kind: 'hero', file: `research/heroes/${file}`, num,
    title: name,
    fullTitle,
    name,
    nameFull: fm.name || name,
    rank,
    scope,
    country: fm.country || '',
    era,
    eras,
    group: heroGroup(scope, era),
    branch: arr(fm.branch).filter((b) => BRANCHES.includes(b)),
    branchAll: arr(fm.branch),
    // 생몰: 생존 인물은 비운다(사생활 보호, '생존' 표시도 하지 않는다)
    born: living ? '' : String(fm.born || ''),
    died: living ? '' : String(fm.died || ''),
    living,
    honors,
    honorsHtml: honors.map(inline),
    relatedBattles,
    tags,
    keywords: arr(fm.keywords),
    themes,
    year: momentYear ?? diedYear,
    momentYear,
    caution: intro.caution,
    notes: intro.notes,
    summary: plain(intro.text.join(' ')),
    summaryHtml: blocks(intro.text),
    timeline: timeline.map((t) => ({ when: inline(t.when), what: inline(t.what) })),
    sections: {
      background: sectionHtml(sec, '시대 배경'),
      life: sectionHtml(sec, '생애'),
      moments: sectionHtml(sec, '결정적 순간'),
      people: sectionHtml(sec, '함께한 사람들'),
      words: sectionHtml(sec, '남긴 말'),
      honors: sectionHtml(sec, '훈장과 추서'),
      memory: sectionHtml(sec, '기억과 기념'),
      leadership: sectionHtml(sec, '리더십·정신 분석'),
      lessons: sectionHtml(sec, '정신전력 교훈'),
      learn: sectionHtml(sec, '우리 군이 배울 점'),
      today: sectionHtml(sec, '오늘의 나에게'),
      cases: sectionHtml(sec, '사례 토의'),
      papers: sectionHtml(sec, '참고 논문')
    },
    discussion: topItems(sec['토의 질문'] || []).map((p) => inline(p.join(' '))),
    quiz: parseQuiz(sec['퀴즈']),
    sources: parseSources(sec['출처']),
    instructor: instructorOf(sec, { summary: '한 줄 소개', discussion: '토의 질문', quiz: '퀴즈', sources: '출처' }),
    text: plain([[fullTitle, fm.name || '', fm.country || '', ...honors].join(' '), ...['시대 배경', '생애', '결정적 순간', '함께한 사람들', '남긴 말', '훈장과 추서', '기억과 기념', '리더십·정신 분석', '정신전력 교훈', '우리 군이 배울 점'].map((k) => sec.raw[k])].flat().filter(Boolean).join(' ')),
    cover: heroCover(id)
  };
  if (!out.quiz.length) warnings.push(`heroes/${file}: 퀴즈 없음`);
  for (const q of out.quiz) if (!q.question || !q.answer) warnings.push(`heroes/${file}: 퀴즈 해석 불완전 — ${plain(q.question || q.explain).slice(0, 30)}`);
  return out;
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
  // research/graphics(자체 제작 그래픽 PNG·SVG)도 build-graphics가 site/img/graphics/ 로 PNG만 복사하므로 빼고, research/maps 는 지도 데이터(JSON)만 싣는다.
  const images = path.join(RESEARCH, 'images'), graphics = path.join(RESEARCH, 'graphics');
  const under = (p, d) => p === d || p.startsWith(d + path.sep);
  // heroes/EXCLUDED.md: 인물 파일로 만들지 않은 사람과 사유(편집 검토 메모) — 교육 자료가 아니므로 배포본에 싣지 않는다
  const excluded = path.join(RESEARCH, 'heroes', 'EXCLUDED.md');
  fs.cpSync(RESEARCH, dest, { recursive: true, filter: (p) => !path.basename(p).startsWith('.') && !under(p, images) && !under(p, graphics) && p !== excluded });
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
// 전쟁영웅: 기본 순서(국내 현대 → 국내 6·25 → 국내 전근대·독립운동 → 국제, 묶음 안은 파일 번호 순)
const heroDir = path.join(RESEARCH, 'heroes');
const heroes = (fs.existsSync(heroDir) ? readDir(heroDir).filter((f) => /^[kw]\d+-/.test(f)) : []).map(buildHero);
const numKey = (h) => (h.num[0] === 'k' ? 0 : 1000) + (parseInt(h.num.slice(1), 10) || 999);
heroes.sort((a, b) => a.group - b.group || numKey(a) - numKey(b));
heroes.forEach((h, i) => { h.order = i; });
for (const b of battles) b.heroes = [];
const byNum = new Map(heroes.map((h) => [h.num, h]));
for (const h of heroes) {
  // 정렬용 연도: 결정적 순간의 첫 연도 → 관련 전투 → 별세 연도 → 연표 첫 연도
  const rb = h.relatedBattles.map((id) => byId.get(id)).filter(Boolean);
  const tlYear = h.timeline.map((t) => yearOf(t.when.replace(/<[^>]+>/g, ''))).find((y) => y != null);
  const base = h.momentYear ?? (rb.length ? Math.min(...rb.map((b) => b.sortKey ?? b.year ?? 9999)) : null) ?? h.year ?? tlYear ?? 9999;
  h.sortKey = base + 0.00002;
  if (h.year == null) h.year = Math.floor(base) === 9999 ? null : Math.floor(base);
  for (const id of h.relatedBattles) {
    if (byId.has(id)) byId.get(id).heroes.push(h.id);
    else warnings.push(`${h.file}: related_battles '${id}' 전투 자료 없음`);
  }
  // 본문의 '→ k29' 같은 다른 영웅 파일 번호가 실제로 있는지만 확인한다(링크는 화면에서 건다)
  for (const m of JSON.stringify(h.sections).matchAll(/→ ([kw]\d{2})/g)) if (!byNum.has(m[1])) warnings.push(`${h.file}: '→ ${m[1]}' 영웅 파일 없음`);
}
const heroEras = ERA_ORDER.filter((e) => heroes.some((h) => h.era === e));
for (const h of heroes) if (h.era && !ERA_ORDER.includes(h.era)) { warnings.push(`${h.file}: 시대 '${h.era}'가 정렬 목록에 없음`); heroEras.push(h.era); }

const ids = new Set();
for (const x of [...battles, ...films, ...heroes]) { if (ids.has(x.id)) warnings.push(`id 중복: ${x.id}`); ids.add(x.id); }
battles.sort((a, b) => (a.sortKey ?? 9999) - (b.sortKey ?? 9999));

const generatedAt = new Date().toISOString();
fs.mkdirSync(DATA, { recursive: true });
const syn = buildSynonyms();
fs.writeFileSync(path.join(DATA, 'battles.json'), JSON.stringify({ generatedAt, eraOrder: ERA_ORDER, battles }, null, 1));
fs.writeFileSync(path.join(DATA, 'films.json'), JSON.stringify({ generatedAt, films }, null, 1));
fs.writeFileSync(path.join(DATA, 'heroes.json'), JSON.stringify({ generatedAt, groups: HERO_GROUPS, eraOrder: heroEras, heroes }, null, 1));
fs.writeFileSync(path.join(DATA, 'synonyms.json'), JSON.stringify({ generatedAt, ...syn }, null, 1));
if (!TEST_DATA) copyResearch();

// 표준 태그에 없는 태그(자유 태그) 수 집계만 알려 준다
const std = new Set(syn.categories.flatMap((c) => c.tags));
const free = new Set([...battles, ...films, ...heroes].flatMap((x) => x.tags).filter((t) => !std.has(t)));
console.log(`전투사 ${battles.length}건, 영화 ${films.length}건, 전쟁영웅 ${heroes.length}건(국내 ${heroes.filter((h) => h.scope === '국내').length}·국제 ${heroes.filter((h) => h.scope === '국제').length}, 이 전투의 영웅 연결 ${battles.filter((b) => b.heroes.length).length}개 전투), 표준 태그 ${std.size}개(자유 태그 ${free.size}개), 연관어 태그 ${Object.keys(syn.synonyms).length}개${syn.synonyms['#전쟁영웅'] ? `(#전쟁영웅 연관어 ${syn.synonyms['#전쟁영웅'].length}개)` : ''}`);
console.log(TEST_DATA ? `→ (시험) ${DATA}/battles.json, films.json, heroes.json, synonyms.json` : `→ site/data/battles.json, films.json, heroes.json, synonyms.json, site/research/ 사본${heroImagesCopied ? ` · 영웅 대표 그림 ${heroImagesCopied}장을 site/img/research/ 에 임시 복사(npm run graphics가 다시 복사)` : ''}`);
if (warnings.length) { console.log(`경고 ${warnings.length}건:`); for (const w of warnings) console.log('  - ' + w); }
