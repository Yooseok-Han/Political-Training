#!/usr/bin/env node
/**
 * research/ 마크다운(전투사·전쟁영화) → site/data/decks/<id>.json 덱 초안.
 *
 *   node tools/build-decks.mjs            # 완성된 자료 전부
 *   node tools/build-decks.mjs 18 41      # 파일 이름에 18 또는 41이 들어간 자료만
 *   node tools/build-decks.mjs --force    # 교관이 고친 덱(history 있음)도 덮어쓰기
 *
 * 규칙
 *  - 내용은 research 파일에서만 가져온다(사실·수치를 만들지 않는다). 슬라이드에는 짧게(첫 문장),
 *    발표자 노트·대본에는 원문 문장 전체를 넣는다. `[확인 필요]` 표시는 그대로 둔다.
 *  - frontmatter와 주요 절이 다 있는 파일만 만든다. 빠진 파일은 목록으로 알려 주고 건너뛴다.
 *  - 이미 교관이 고친 덱(history가 있거나 origin=instructor인 장이 있음)은 --force 없이는 덮어쓰지 않는다.
 *  - 장마다 추천 프롬프트는 site/data/prompt-presets.json(byRole → byLayout)에서 채운다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'site/data/decks');
const PRESETS = JSON.parse(fs.readFileSync(path.join(ROOT, 'site/data/prompt-presets.json'), 'utf8'));
const TOTAL_MINUTES = 50;

const args = process.argv.slice(2);
const FORCE = args.includes('--force');
const FILTERS = args.filter((a) => !a.startsWith('--'));

// ------------------------------------------------------------------ 마크다운 파싱
function parseFrontmatter(src) {
  const m = src.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!m) return { fm: null, body: src };
  const fm = {};
  for (const line of m[1].split('\n')) {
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

function clean(s) {
  return String(s).replace(/`/g, '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
}

/** 목록 항목 파싱: 최상위 "- " 또는 "1. " 항목과 들여쓴 하위 줄 */
function parseList(lines) {
  const items = [];
  let cur = null;
  const paras = [];
  for (const raw of lines) {
    if (!raw.trim()) continue;
    const top = raw.match(/^(?:[-*]|\d+\.)\s+(.*)$/);
    const child = raw.match(/^\s{2,}(?:[-*]\s+|\d+\.\s+)?(.*)$/);
    if (top) { cur = { raw: top[1], children: [] }; items.push(cur); }
    else if (child && cur) cur.children.push(child[1]);
    else paras.push(raw.trim());
  }
  return { items: items.map(splitLabel), paras };
}

/** "**라벨**: 본문" / "**라벨:** 본문" / "**라벨** — 본문" → {label, text} */
function splitLabel(it) {
  const s = it.raw;
  let m = s.match(/^\*\*(.+?)\*\*\s*[:：]\s*(.*)$/) || s.match(/^\*\*(.+?)[:：]\*\*\s*(.*)$/) || s.match(/^\*\*(.+?)\*\*\s*[—–-]\s*(.*)$/);
  if (m) return { label: clean(m[1]), text: clean(m[2]), children: it.children.map(clean) };
  m = s.match(/^\*\*(.+?)\*\*\s*$/);
  if (m) return { label: clean(m[1]), text: '', children: it.children.map(clean) };
  return { label: '', text: clean(s), children: it.children.map(clean) };
}

function parseSections(body) {
  const secs = {};
  let name = null, sub = null;
  for (const line of body.split('\n')) {
    const h2 = line.match(/^##\s+(.+)$/);
    const h3 = line.match(/^###\s+(.+)$/);
    if (h2) { name = h2[1].trim().replace(/\s*\(.*\)\s*$/, ''); sub = null; secs[name] = { lines: [], subs: {} }; continue; }
    if (h3 && name) { sub = h3[1].trim(); secs[name].subs[sub] = []; continue; }
    if (!name || /^#\s/.test(line)) continue;
    if (sub) secs[name].subs[sub].push(line); else secs[name].lines.push(line);
  }
  return secs;
}
const listOf = (sec) => (sec ? parseList(sec.lines).items : []);
const textOf = (sec) => (sec ? clean(sec.lines.filter((l) => l.trim()).join(' ')) : '');

// ------------------------------------------------------------------ 문장 도우미
function sentences(s) {
  return String(s).split(/(?<=[가-힣\)\]"”'’]\.)\s+(?=\S)/).map((x) => x.trim()).filter(Boolean);
}
/** 슬라이드용 짧은 글: 첫 문장 + 긴 괄호 설명 제거([확인 필요]가 든 괄호는 유지) */
function short(s, max = 140) {
  if (!s) return '';
  let t = sentences(s)[0] || s;
  t = t.replace(/\s*\(([^()]*)\)/g, (m, inner) => (/확인 필요/.test(inner) ? ' [확인 필요]' : inner.length > 14 ? '' : m));
  t = t.replace(/\s+/g, ' ').replace(/\s+([.,])/g, '$1').trim();
  if (t.length > max) {
    const cut = t.lastIndexOf(',', max);
    if (cut > max * 0.5) t = t.slice(0, cut) + ' …' + (/확인 필요/.test(t.slice(cut)) ? ' [확인 필요]' : '');
  }
  return t;
}

// 한글 받침
function jong(ch) { const c = ch.charCodeAt(0) - 0xac00; return c < 0 || c > 11171 ? -1 : c % 28; }
function lastHangul(word) { const m = String(word).replace(/\s*\([^)]*\)\s*$/, '').match(/[가-힣](?=[^가-힣]*$)/); return m ? m[0] : ''; }
function josa(word, withFinal, noFinal) { const j = jong(lastHangul(word) || '가'); return word + (j > 0 ? withFinal : noFinal); }
function josaRo(word) { const j = jong(lastHangul(word) || '가'); return word + (j > 0 && j !== 8 ? '으로' : '로'); }
function setJong(ch, j) { const c = ch.charCodeAt(0) - 0xac00; return String.fromCharCode(0xac00 + c - (c % 28) + j); }

/** 문어체(~다.) → 발표용 경어체(~습니다/ㅂ니다.) */
function politeWord(w) {
  if (/아니$/.test(w)) return w.slice(0, -1) + '닙니다';
  if (/[가-힣]는$/.test(w)) {
    const stem = w.slice(0, -1); const j = jong(stem.slice(-1));
    return j > 0 ? stem + '습니다' : stem.slice(0, -1) + setJong(stem.slice(-1), 17) + '니다';
  }
  const last = w.slice(-1); const j = jong(last);
  if (j < 0) return w + '다';
  if (j === 0) {
    if (last === '이') return w.slice(0, -1) + '입니다';
    if ('크쁘프르쓰'.includes(last)) return w.slice(0, -1) + setJong(last, 17) + '니다';
    return w + '입니다';
  }
  if (j === 4 || j === 8) return w.slice(0, -1) + setJong(last, 17) + '니다';   // 한다→합니다, 만들다→만듭니다
  return w + '습니다';                                                           // 했다, 있다, 없다, 같다 …
}
function polite(s) {
  return String(s)
    .replace(/([가-힣]+)다(?=(?:\s*\([^()]*\))?\s*(?:[.!]|$))/g, (m, w) => politeWord(w))
    // 물음: ~인가? → ~입니까?, ~는가? → ~습니까?/ㅂ니까?, ~을까? → ~을까요?
    .replace(/([가-힣]+)가\?/g, (m, w) => (/(인|는)$/.test(w) ? politeWord(/인$/.test(w) ? w.slice(0, -1) + '이' : w).replace(/니다$/, '니까') + '?' : m))
    .replace(/([가-힣]*까)\?/g, (m, w) => (/(요|니)까$/.test(w) ? m : w + '요?'))
    // 권유: ~보자. → ~봅시다.
    .replace(/([가-힣]+)자(?=\.|$)/g, (m, w) => { const l = w.slice(-1); return jong(l) === 0 ? w.slice(0, -1) + setJong(l, 17) + '시다' : m; });
}
function ensurePeriod(s) { s = String(s).trim(); return !s ? s : /[.!?。…)"”]$/.test(s) ? s : s + '.'; }
function sayItem(it, lead) {
  const parts = [];
  if (lead) parts.push(lead);
  if (it.label) parts.push(/[.!?]$/.test(it.label) ? it.label : it.label + '.');
  if (it.text) parts.push(ensurePeriod(polite(it.text)));
  for (const c of it.children || []) parts.push(ensurePeriod(polite(c)));
  return parts.join(' ');
}
const ORD = ['첫째', '둘째', '셋째', '넷째', '다섯째', '여섯째', '일곱째', '여덟째', '아홉째', '열째'];
const plainTitle = (t) => String(t).replace(/\s*\([^)]*\)\s*$/, '').trim();

// ------------------------------------------------------------------ 덱 만들기
const REQUIRED = {
  battle: ['한 줄 요약', '배경', '전개', '결과와 의의', '정신전력 교훈', '토의 질문', '퀴즈', '출처'],
  film: ['한 줄 소개', '실제 역사 배경', '사실과 각색', '교육 활용 장면', '정신전력 교훈', '토의 질문', '출처']
};
const WEIGHTS = { title: 1, intro: 3, background: 4, forces: 3, timeline: 7, decisive: 4, person: 4, result: 4, lesson: 5, learn: 4, facts: 5, scenes: 8, discussion: 9, quiz: 4, tips: 2, summary: 2, sources: 1 };

function checkComplete(fm, secs, kind, scope) {
  const missing = [];
  if (!fm) return ['frontmatter'];
  for (const k of ['id', 'title', 'tags']) if (!fm[k] || (Array.isArray(fm[k]) && !fm[k].length)) missing.push('frontmatter.' + k);
  const req = [...REQUIRED[kind]];
  if (scope === '국제' && kind === 'battle') req.push('우리 군이 배울 점');
  for (const r of req) {
    const s = secs[r];
    const hasContent = s && (s.lines.some((l) => l.trim()) || Object.values(s.subs).some((ls) => ls.some((l) => l.trim())));
    if (!hasContent) missing.push(r);
  }
  return missing;
}

function quizItems(sec) {
  return listOf(sec).map((it) => {
    const opts = [], ans = [];
    for (const c of it.children) {
      if (/정답/.test(c)) ans.push(c.replace(/^정답\s*[:：]\s*/, '').replace(/\s*\/\s*해설\s*[:：]\s*/, ' — '));
      else opts.push(c);
    }
    const out = { text: it.label ? it.label + ' ' + it.text : it.text };
    if (opts.length) out.sub = opts;
    if (ans.length) out.answer = ans.join(' ');
    return out;
  });
}
function sourceItems(sec) {
  return listOf(sec).map((it) => {
    const s = it.label ? it.label + ': ' + it.text : it.text;
    const m = s.match(/^(.*?)[:：]\s*(https?:\/\/\S+)\s*$/);
    return m ? { label: m[1].trim(), text: m[2] } : { text: s };
  });
}
const toItem = (it, max) => {
  const o = { text: short(it.text, max) };
  if (it.label) o.label = it.label;
  if (it.children && it.children.length) o.sub = it.children.map((c) => short(c, 110));
  return o;
};
const fullNotes = (items) => items.map((it) => '- ' + (it.label ? it.label + ': ' : '') + it.text + (it.children && it.children.length ? ' / ' + it.children.join(' / ') : '')).join('\n');

function humanDate(d) {
  if (!d) return '';
  return clean(d).replace(/\s*\(([^()]*)\)/g, (m, inner) => (inner.length > 10 ? '' : m))
    .replace(/(\d{4})-(\d{2})-(\d{2})/g, (m, y, mo, da) => `${y}년 ${+mo}월 ${+da}일`)
    .replace(/(\d{3,4})-(\d{2})(?![\d-])/g, (m, y, mo) => `${y}년 ${+mo}월`).replace(/\s+/g, ' ').trim();
}
function shortPlace(p) { return clean(p || '').replace(/\s*\(([^()]*)\)/g, (m, inner) => (inner.length > 12 ? '' : m)).trim(); }

function pickDecisive(steps) {
  const withQuote = steps.find((s) => /["“]([^"”]{8,90})["”]/.test(s.text));
  if (withQuote) return { step: withQuote, quote: withQuote.text.match(/["“]([^"”]{8,90})["”]/)[1] };
  const KW = ['결전', '결정적', '승리', '반격', '돌파', '분전', '최후', '결의', '다짐', '격파', '후위', '함락', '포위', '섬멸', '상륙', '침몰', '전사', '사수', '격퇴', '저지'];
  let best = null, bestScore = -1;
  steps.forEach((s, i) => {
    const t = s.label + ' ' + s.text;
    const sc = KW.reduce((a, k) => a + (t.includes(k) ? 1 : 0), 0) + i * 0.01;
    if (sc > bestScore) { best = s; bestScore = sc; }
  });
  return { step: best, quote: null };
}

function buildDeck(file) {
  const rel = path.relative(ROOT, file).split(path.sep).join('/');
  const src = fs.readFileSync(file, 'utf8');
  const { fm, body } = parseFrontmatter(src);
  const kind = rel.includes('/films/') ? 'film' : 'battle';
  const secs = parseSections(body);
  const scope = fm && fm.scope;
  const missing = checkComplete(fm, secs, kind, scope);
  if (missing.length) return { skip: true, rel, missing };

  const title = clean(fm.title);
  const tags = fm.tags;
  const branch = Array.isArray(fm.branch) ? fm.branch : fm.branch ? [fm.branch] : [];
  const oneLine = textOf(secs[kind === 'film' ? '한 줄 소개' : '한 줄 요약']);
  const discussion = listOf(secs['토의 질문']);
  const q1 = discussion[0] ? discussion[0].text : '';
  const lessons = listOf(secs['정신전력 교훈']);
  const learn = listOf(secs['우리 군이 배울 점']);
  const sources = sourceItems(secs['출처']);
  const sourceNote = (secs['출처'] ? parseList(secs['출처'].lines).paras : []).map(clean).join(' ');
  const hasCheck = /확인 필요/.test(src);
  const slides = [];
  const S = (role, layout, t, bodyItems, notes, say, cues, extra = {}) =>
    slides.push({ role, layout, title: t, body: bodyItems, notes, origin: 'research', _say: say, _cues: cues, ...extra });

  const subtitle = kind === 'film'
    ? [fm.year && fm.year + '년', fm.director && '감독 ' + fm.director, fm.rating, fm.runtime && fm.runtime + '분'].filter(Boolean).join(' · ')
    : [humanDate(fm.date), shortPlace(fm.place)].filter(Boolean).join(' · ');

  // 1. 표지
  S('title', 'title', title, [], `${title}. ${subtitle}\n한 줄 요약: ${oneLine}`,
    `안녕하십니까. 오늘 정신전력교육에서는 ${josa(plainTitle(title), '을', '를')} 함께 살펴보겠습니다. ${polite(oneLine)}`,
    ['인사 후 오늘 교육 시간(약 50분)과 진행 순서(이야기 → 교훈 → 토의 → 퀴즈)를 안내']);
  // 2. 도입 질문
  S('intro', 'text', '도입 질문', [{ label: '생각해 봅시다', text: q1 }],
    `도입 질문: ${q1}\n정답을 찾기보다 생각을 끌어내는 질문이다. 교육 마지막 '정리'에서 다시 묻는다.`,
    `본격적으로 들어가기 전에 질문 하나 드리겠습니다. ${polite(q1)} 정답을 찾기보다 떠오르는 생각을 편하게 말해 보십시오.`,
    ['질문을 천천히 두 번 읽기', '2~3명에게 30초씩 답변 듣기', '답을 정리하지 말고 교육 끝에 다시 묻겠다고 예고']);

  if (kind === 'battle') {
    const bg = listOf(secs['배경']);
    const forces = listOf(secs['참전 세력과 지휘관']);
    const steps = listOf(secs['전개']);
    const result = listOf(secs['결과와 의의']);
    const persons = listOf(secs['인물 이야기']);
    const quiz = quizItems(secs['퀴즈']);
    const willOverflow = 2 + 1 + 1 + 1 + (persons.length ? 1 : 0) + 1 + 1 + (learn.length ? 1 : 0) + 1 + 1 + 1 + 1 + (forces.length ? 1 : 0) > 14;
    const foldForces = forces.length && willOverflow;

    S('background', 'bullets', '배경', bg.map((x) => toItem(x)),
      fullNotes(bg) + (foldForces ? '\n[참전 세력과 지휘관]\n' + fullNotes(forces) : ''),
      '먼저 배경입니다. ' + bg.map((x) => sayItem(x)).join(' ') + (foldForces ? ' 양측 전력을 간단히 짚겠습니다. ' + forces.map((x) => sayItem({ ...x, label: x.label && x.label + ' 측' })).join(' ') : ''),
      ['배경을 다 읽지 말고 핵심 한두 줄만 짚기', '“이 상황이라면 어떤 마음이었을까?” 짧게 묻기']);
    if (forces.length && !foldForces) {
      const two = forces.length === 2 && forces.every((f) => f.label);
      S('forces', two ? 'two-column' : 'bullets', '참전 세력과 지휘관',
        forces.map((x) => two ? { label: x.label, text: short(x.text, 120), ...(x.children.length ? { sub: x.children.map((c) => short(c, 100)) } : {}) } : toItem(x)),
        fullNotes(forces),
        '양측의 전력과 지휘관을 보겠습니다. ' + forces.map((x) => sayItem({ ...x, label: x.label && x.label + ' 측' })).join(' '),
        ['수치는 자료마다 다를 수 있음을 짚기', '[확인 필요] 표시는 원문 확인 전 내용이라고 안내']);
    }
    S('timeline', 'timeline', '전개', steps.map((x) => toItem(x, 130)), fullNotes(steps),
      '전투가 어떻게 흘러갔는지 순서대로 보겠습니다. ' + steps.map((x, i) => sayItem(x, (ORD[i] || (i + 1) + '번째') + ',')).join(' '),
      ['단계마다 화면의 번호를 가리키며 설명', '중간에 “여기서 가장 중요한 순간은 어디일까?” 묻기']);
    if (steps.length) {
      const { step, quote } = pickDecisive(steps);
      if (quote) {
        S('decisive', 'quote', '결정적 장면', [{ text: quote, label: step.label || '' }], `${step.label}: ${step.text}`,
          `이 전투의 결정적 장면입니다. ${sayItem(step)} 화면의 말을 함께 읽어 보겠습니다. ${quote}`,
          ['인용문을 천천히 읽은 뒤 5초 멈추기', '“내가 그 자리에 있었다면?” 1~2명에게 묻기']);
      } else {
        S('decisive', 'text', '결정적 장면', [{ label: step.label || '결정적 장면', text: short(step.text, 160) }], `${step.label}: ${step.text}`,
          `이 전투의 결정적 장면입니다. ${sayItem(step)}`,
          ['읽은 뒤 5초 멈추기', '“내가 그 자리에 있었다면?” 1~2명에게 묻기']);
      }
    }
    if (persons.length) {
      S('person', 'person', '인물 이야기', persons.map((x) => toItem(x, 150)), fullNotes(persons),
        '이제 사람 이야기를 해 보겠습니다. ' + persons.map((x) => sayItem({ ...x, label: x.label && josa(x.label, '입니다', '입니다').replace(/입니다$/, '') + ' 이야기입니다' })).join(' '),
        ['인물의 선택에 초점', '“이 사람에게서 본받을 점 하나만 꼽는다면?” 묻기']);
    }
    S('result', 'bullets', '결과와 의의', result.map((x) => toItem(x)), fullNotes(result),
      '전투의 결과와 의의입니다. ' + result.map((x) => sayItem(x)).join(' '),
      ['전과 수치보다 “왜 중요한가”를 강조']);
    S('lesson', 'lesson', '정신전력 교훈', lessons.map((x) => toItem(x, 130)), fullNotes(lessons),
      '오늘 교육의 핵심, 정신전력 교훈입니다. ' + lessons.map((x, i) => sayItem(x, (ORD[i] || (i + 1) + '번째') + ',')).join(' '),
      ['교훈마다 우리 부대 생활에서 떠오르는 사례 하나씩 묻기', '교훈 문장을 함께 소리 내어 읽기']);
    if (learn.length) {
      S('learn', 'bullets', '우리 군이 배울 점', learn.map((x) => toItem(x, 130)), fullNotes(learn),
        '이 전투에서 우리 군이 배울 점을 정리해 보겠습니다. ' + learn.map((x) => sayItem(x)).join(' '),
        ['오늘날 우리 부대 임무와 연결해 설명', '시대가 다르므로 그대로 옮길 수 없다는 점도 짚기']);
    }
    S('discussion', 'discussion', '토의 질문', discussion.map((x) => ({ text: x.label ? x.label + ' ' + x.text : x.text })), fullNotes(discussion),
      '이제 함께 토의해 보겠습니다. ' + discussion.map((x, i) => `질문 ${i + 1}. ${polite(x.text)}`).join(' ') + ' 조별로 이야기를 나눈 뒤 발표해 주십시오.',
      ['4~5명씩 조 편성', '질문별 3~4분 토의', '조별 1명 발표', '교관은 정답을 주기보다 발언을 연결해 정리']);
    S('quiz', 'quiz', '퀴즈', quiz, quiz.map((q, i) => `${i + 1}. ${q.text} → 정답 ${q.answer || '(자료에 없음)'}`).join('\n'),
      '배운 내용을 퀴즈로 확인해 보겠습니다. ' + quiz.map((q, i) => `${i + 1}번. ${q.text} ${(q.sub || []).join(' ')}`).join(' ') + ' 답을 아는 사람은 손을 들어 주십시오.',
      ['문항마다 손을 들어 답하게 하기', ...quiz.map((q, i) => `정답 공개 ${i + 1}번: ${q.answer || '-'}`)]);
  } else {
    const bg = listOf(secs['실제 역사 배경']);
    const scenes = listOf(secs['교육 활용 장면']);
    const factsSec = secs['사실과 각색'];
    const subNames = Object.keys(factsSec.subs);
    const near = subNames.find((n) => /사실/.test(n));
    const adapted = subNames.find((n) => /각색|창작/.test(n));
    const nearItems = near ? parseList(factsSec.subs[near]).items : [];
    const adaptedItems = adapted ? parseList(factsSec.subs[adapted]).items : [];
    const tips = listOf(secs['교육 진행 팁']);
    S('background', 'bullets', '실제 역사 배경', bg.map((x) => toItem(x)), fullNotes(bg),
      '먼저 영화의 실제 역사 배경입니다. ' + bg.map((x) => sayItem(x)).join(' '),
      ['영화를 보기 전 실제 역사를 먼저 짚기']);
    S('scenes', 'timeline', '교육 활용 장면', scenes.map((x) => toItem(x, 130)), fullNotes(scenes),
      '교육에 활용할 장면들입니다. ' + scenes.map((x, i) => sayItem(x, (ORD[i] || (i + 1) + '번째') + ' 장면,')).join(' '),
      ['장면 상영 전 “볼 점”을 먼저 말해 주기', '상영 후 1분 동안 느낀 점 묻기']);
    S('lesson', 'lesson', '정신전력 교훈', lessons.map((x) => toItem(x, 130)), fullNotes(lessons),
      '영화에서 얻을 정신전력 교훈입니다. ' + lessons.map((x, i) => sayItem(x, (ORD[i] || (i + 1) + '번째') + ',')).join(' '),
      ['교훈마다 우리 부대 생활 사례 하나씩 묻기']);
    if (learn.length) {
      S('learn', 'bullets', '우리 군이 배울 점', learn.map((x) => toItem(x, 130)), fullNotes(learn),
        '우리 군이 배울 점을 정리해 보겠습니다. ' + learn.map((x) => sayItem(x)).join(' '),
        ['오늘날 우리 부대 임무와 연결해 설명']);
    }
    const col = (items) => items.map((x) => (x.label ? x.label + ': ' : '') + short(x.text, 90));
    S('facts', 'two-column', '사실과 각색',
      [{ label: near || '사실에 가까운 부분', text: '', sub: col(nearItems) }, { label: adapted || '각색·창작된 부분', text: '', sub: col(adaptedItems) }],
      `[${near}]\n${fullNotes(nearItems)}\n[${adapted}]\n${fullNotes(adaptedItems)}`,
      '영화와 실제 역사를 구분해 보겠습니다. 먼저 사실에 가까운 부분입니다. ' + nearItems.map((x) => sayItem(x)).join(' ') +
        ' 반면 각색되거나 창작된 부분은 이렇습니다. ' + adaptedItems.map((x) => sayItem(x)).join(' '),
      ['영화는 역사 그 자체가 아니라는 점 강조', '“영화의 어느 장면이 사실이라고 믿고 있었나?” 묻기']);
    S('discussion', 'discussion', '토의 질문', discussion.map((x) => ({ text: x.text })), fullNotes(discussion),
      '이제 함께 토의해 보겠습니다. ' + discussion.map((x, i) => `질문 ${i + 1}. ${polite(x.text)}`).join(' ') + ' 조별로 이야기를 나눈 뒤 발표해 주십시오.',
      ['4~5명씩 조 편성', '질문별 3~4분 토의', '조별 1명 발표', '교관은 발언을 연결해 정리']);
    if (tips.length) {
      S('tips', 'bullets', '교육 진행 팁', tips.map((x) => toItem(x, 120)), fullNotes(tips),
        '교관 참고용 진행 안내입니다. ' + tips.map((x) => sayItem(x)).join(' '),
        ['교관 참고용 장: 교육 중에는 건너뛰어도 됨']);
    }
  }
  // 정리
  S('summary', 'text', '정리', [{ label: '오늘의 핵심', text: short(oneLine, 150) }, { label: '해시태그', text: tags.join(' ') }],
    `한 줄 요약: ${oneLine}\n해시태그: ${tags.join(' ')}`,
    `오늘 교육을 정리하겠습니다. ${polite(oneLine)} 처음에 드린 질문을 다시 떠올려 보십시오. ${polite(q1)} 생각이 어떻게 바뀌었습니까?`,
    ['도입 질문에 대한 생각이 바뀌었는지 1~2명에게 묻기', '교훈 한 가지를 함께 소리 내어 다짐하기']);
  // 출처
  S('sources', 'sources', '출처', sources, (sourceNote ? sourceNote + '\n' : '') + `원본 자료: ${rel}`,
    '오늘 내용은 화면의 자료들을 바탕으로 했습니다.' + (hasCheck ? ' 화면이나 자료에 [확인 필요]로 표시된 내용은 아직 원문 확인이 끝나지 않은 부분이니, 그 점을 감안해 주십시오.' : '') + ' 수고하셨습니다.',
    ['출처는 자료집·대시보드에서 다시 볼 수 있다고 안내']);

  // 시간 배분(합계 50분) · 연결 멘트 · 추천 프롬프트
  const w = slides.map((s) => WEIGHTS[s.role] || 3);
  const sum = w.reduce((a, b) => a + b, 0);
  const raw = w.map((x) => (x / sum) * TOTAL_MINUTES);
  const mins = raw.map((x) => Math.max(1, Math.floor(x)));
  let left = TOTAL_MINUTES - mins.reduce((a, b) => a + b, 0);
  const order = raw.map((x, i) => [x - Math.floor(x), i]).sort((a, b) => b[0] - a[0]);
  for (let k = 0; left > 0 && k < order.length; k++, left--) mins[order[k][1]]++;
  const finalSlides = slides.map((s, i) => {
    const next = slides[i + 1];
    const transition = next ? (next.role === 'sources' ? '마지막으로 자료 출처를 안내하겠습니다.' : `이어서 '${next.title}'${next.title.match(/[가-힣]$/) ? josaRo(next.title).slice(next.title.length) : '(으)로'} 넘어가겠습니다.`) : '이상으로 오늘 교육을 마치겠습니다.';
    const prompts = (PRESETS.byRole[s.role] || PRESETS.byLayout[s.layout] || []).map((p) => ({ ...p }));
    const { _say, _cues, ...rest } = s;
    return { ...rest, script: { text: _say.replace(/\s+/g, ' ').trim(), minutes: mins[i], cues: _cues, transition }, prompts };
  });

  return {
    deck: {
      id: fm.id, source: rel, kind, scope: scope || '', title, subtitle, tags, branch,
      version: 1, generatedAt: new Date().toISOString(),
      deckPrompts: PRESETS.deckPrompts.map((p) => ({ ...p })),
      history: [], slides: finalSlides
    }
  };
}

// ------------------------------------------------------------------ 실행
fs.mkdirSync(OUT, { recursive: true });
const files = ['battles', 'films'].flatMap((d) => {
  const dir = path.join(ROOT, 'research', d);
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort().map((f) => path.join(dir, f)) : [];
}).filter((f) => !FILTERS.length || FILTERS.some((x) => path.basename(f).includes(x)));

const made = [], skipped = [], kept = [];
const seen = new Set();
for (const f of files) {
  let res;
  try { res = buildDeck(f); } catch (e) { skipped.push({ rel: path.relative(ROOT, f), missing: ['파싱 오류: ' + e.message] }); continue; }
  if (res.skip) { skipped.push(res); continue; }
  const deck = res.deck;
  if (seen.has(deck.id)) deck.id = (deck.kind === 'film' ? 'film-' : 'battle-') + deck.id;
  seen.add(deck.id);
  const out = path.join(OUT, deck.id + '.json');
  if (fs.existsSync(out) && !FORCE) {
    try {
      const old = JSON.parse(fs.readFileSync(out, 'utf8'));
      if ((old.history && old.history.length) || old.version > 1 || (old.slides || []).some((s) => s.origin === 'instructor')) { kept.push(deck.id); continue; }
    } catch { /* 깨진 파일은 덮어쓴다 */ }
  }
  fs.writeFileSync(out, JSON.stringify(deck, null, 2) + '\n');
  made.push(`${deck.id} (${deck.slides.length}장, ${deck.slides.reduce((a, s) => a + s.script.minutes, 0)}분)`);
}
console.log(`덱 생성 ${made.length}개:\n  ` + made.join('\n  '));
if (kept.length) console.log(`교관 수정본이라 건너뜀(--force로 덮어쓰기): ${kept.join(', ')}`);
if (skipped.length) console.log(`미완성 자료 건너뜀 ${skipped.length}개:\n  ` + skipped.map((s) => `${s.rel} — 없음: ${s.missing.join(', ')}`).join('\n  '));
