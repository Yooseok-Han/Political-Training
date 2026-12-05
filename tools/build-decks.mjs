#!/usr/bin/env node
/**
 * research/ 마크다운(전투사·전쟁영화·전쟁영웅) → site/data/decks/<id>.json 덱 초안.
 *
 *   node tools/build-decks.mjs            # 완성된 자료 전부(새 덱 만들기 + sourceHash 있는 덱은 자료가 바뀌면 다시 만들기)
 *   node tools/build-decks.mjs 18 41      # 파일 이름에 18 또는 41이 들어간 자료만
 *   node tools/build-decks.mjs --kind=hero  # 종류(battle·film·hero)만
 *   node tools/build-decks.mjs --update   # sourceHash 없는 예전 덱(검증을 마친 전투·영화 덱)도 research에서 다시 만들기
 *   node tools/build-decks.mjs --force    # 교관이 고친 덱(history 있음)도 덮어쓰기
 *
 * 규칙
 *  - 내용은 research 파일에서만 가져온다(사실·수치를 만들지 않는다). 슬라이드에는 짧게(첫 문장),
 *    발표자 노트·대본에는 원문 문장 전체를 넣는다.
 *  - 교관용 블록(<!-- 교관용 --> … <!-- /교관용 -->)은 슬라이드 본문·대본·인용·퀴즈·토의에 넣지 않고, 해당 절의 장
 *    (장이 없으면 앞 절의 장) 발표자 노트 끝에 "[교관 참고]"로 붙인다. 절 전체가 교관용이면 그 절의 장은 만들지 않는다.
 *  - 검증 흔적([확인 필요…]·[원문 대조 필요]·(검색 요약)·(검색 결과 발췌…)·(단서)·문장 끝 출처 괄호)은 슬라이드 본문·
 *    대본·인용·캡션에서 지운다(출처는 '출처' 장과 노트에만). 지운 뒤 깨진 문장은 빼고 노트로 보낸다.
 *  - frontmatter와 주요 절이 다 있는 파일만 만든다. 빠진 파일은 목록으로 알려 주고 건너뛴다.
 *  - 이미 교관이 고친 덱(history가 있거나 origin=instructor인 장이 있음)은 --force 없이는 덮어쓰지 않는다.
 *  - 장마다 추천 프롬프트는 site/data/prompt-presets.json(byRole → byLayout)에서 채운다.
 *  - 덱에는 sourceHash(원본 자료·그림 설명의 지문)를 적는다. sourceHash가 있는 덱은 자료가 바뀌면 다시 만들고
 *    내용이 같으면 파일을 건드리지 않는다. sourceHash가 없는 예전 덱(검증을 마친 전투·영화 덱)은 --update 때만 다시 만든다.
 *  - 전쟁영웅(research/heroes/k··-·, w··-·): 24~30장 인물 덱(kind: hero). 표지 초상, 교관 참고 장(발표용 아님·슬라이드 쇼에서 숨김),
 *    생애 연표·대표 행적지 위치도, 결정적 순간 4~8장, '남긴 말'은 출처가 붙은 직접 인용만 인용 장으로. 생존 인물(living: true)은
 *    공개된 공적 행적만(research 파일 범위) 쓰고 교관 참고 장에 사생활 금지 안내를 단다.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { parseTable, imageSize, readManifest, manifestRefs, shortLicense, isRelated, captionText, isHeroFile, extraFrontmatter, heroPlace, splitInstructor, normalizeHeadings, scrubTraces, stripTraces, hasTrace, isTraceParen } from './lib/research.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// --research=<폴더> --out=<폴더>: 시험용(기본: 저장소 research/ → site/data/decks/)
const optArg = (k, d) => { const a = process.argv.find((x) => x.startsWith('--' + k + '=')); return a ? path.resolve(a.slice(k.length + 3)) : d; };
const RESEARCH = optArg('research', path.join(ROOT, 'research'));
const OUT = optArg('out', path.join(ROOT, 'site/data/decks'));
const SITE = path.join(ROOT, 'site');
const PRESETS = JSON.parse(fs.readFileSync(path.join(ROOT, 'site/data/prompt-presets.json'), 'utf8'));
const TOTAL_MINUTES = 50;
const CHECK_NOTE = '[검증 메모] 원본 자료의 [확인 필요]·(검색 요약)·(단서)·출처 괄호 표시는 슬라이드와 대본에서 뺐다. 원문 문장은 각 장 노트와 원본 자료에 그대로 있다.';

const args = process.argv.slice(2);
const FORCE = args.includes('--force');
const UPDATE = args.includes('--update');
const KIND = (args.find((a) => a.startsWith('--kind=')) || '').slice(7);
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
// research 작업 메모("관련 파일은 아직 research/… 에 없다" 등)는 슬라이드에 넣지 않는다
const listOf = (sec) => (sec ? parseList(sec.lines).items.filter((it) => !/research\/|\.md\b/.test(it.label + ' ' + it.text)) : []);
const textOf = (sec) => (sec ? clean(sec.lines.filter((l) => l.trim()).join(' ')) : '');

// ------------------------------------------------------------------ 문장 도우미
function sentences(s) {
  return String(s).split(/(?<=[가-힣\)\]"”'’]\.)\s+(?=\S)/).map((x) => x.trim()).filter(Boolean);
}
/** 슬라이드용 짧은 글: 검증 흔적을 지운 뒤 첫 문장 + 긴 괄호 설명 제거 */
function short(s, max = 140) {
  if (!s) return '';
  const sc = scrubTraces(s);
  noteDropped(sc.dropped);
  if (!sc.text) return '';
  let t = sentences(sc.text)[0] || sc.text;
  t = t.replace(/\s*\(([^()]*)\)/g, (m, inner) => (inner.length > 14 ? '' : m));
  t = t.replace(/\s+/g, ' ').replace(/\s+([.,])/g, '$1').trim();
  if (t.length > max) {
    const cut = t.lastIndexOf(',', max);
    if (cut > max * 0.5) t = t.slice(0, cut) + ' …';
  }
  return t;
}
/** 슬라이드·대본에서 뺀 문장(검증 흔적을 지우니 깨진 문장) — 장을 만들 때(S) 그 장에 모아 노트로 보낸다 */
let DROPPED = [];
function noteDropped(list) { for (const x of list || []) if (x && String(x).trim()) DROPPED.push(String(x).trim()); }

// 한글 받침
function jong(ch) { const c = ch.charCodeAt(0) - 0xac00; return c < 0 || c > 11171 ? -1 : c % 28; }
function lastHangul(word) { const m = String(word).replace(/\s*\([^)]*\)\s*$/, '').match(/[가-힣](?=[^가-힣]*$)/); return m ? m[0] : ''; }
function josa(word, withFinal, noFinal) { const j = jong(lastHangul(word) || '가'); return word + (j > 0 ? withFinal : noFinal); }
function josaRo(word) { const j = jong(lastHangul(word) || '가'); return word + (j > 0 && j !== 8 ? '으로' : '로'); }
function setJong(ch, j) { const c = ch.charCodeAt(0) - 0xac00; return String.fromCharCode(0xac00 + c - (c % 28) + j); }

// ------------------------------------------------------------------ 발표 대본 말투(구어체 경어)
/*
 * research 문장을 교관이 소리 내어 읽기 좋은 말로 바꾼다. 사실은 그대로 두고 "말투"만 고친다.
 *  - 문장 끝: ~했다/한다/이다 → ~했습니다/합니다/입니다, 명사로 끝난 문장 → ~입니다,
 *    물음 ~인가?/~는가?/~나?/~은? → ~일까요?/~ㄹ까요?/~무엇일까요?, 권유 ~보자 → ~봅시다.
 *  - 괄호: 출처 표기·한자·영문·상호 참조(→)는 읽지 않고 뺀다. 짧은 우리말 풀이(울돌목 등)는 남긴다.
 *  - 검증 흔적([확인 필요]·(검색 요약)·출처 괄호 등)은 읽지 않는다. 지우니 깨지는 문장("~는 [확인 필요]")은 대본에서 빼고 노트로 보낸다.
 *  - research 작업 메모(파일 경로 등)는 대본에서 뺀다.
 */
const CHK = '\u0001';
const CITE_RE = /[「『]|https?:|백과|사전|위키|wiki|기사|논문|보고서|실록|일기|연구|홈페이지|뉴스|신문|재인용|원문|초록|항목|교보|학술|단서|보도|기록원|수록|요약|\.org|\.com|서지|자료|출처|Slate|Reporter|Jalopnik|Guardian|BBC|History|IWM|\b(?:1[0-9]|20)\d{2}\b(?!\s*년)/i;
const HANJA_RE = /[㐀-鿿豈-﫿]+/g;
function stripParen(inner) {
  if (/확인 필요|\u0001/.test(inner)) return CHK;
  if (/^\s*(?:→|->|※|참고|cf\.)/.test(inner)) return '';
  const parts = inner.split(/\s*[,，;]\s*/).map((x) => x.replace(HANJA_RE, ' ').replace(/\s+/g, ' ').trim())
    .filter((x) => x && /[가-힣]/.test(x.replace(/등$/, '')) && !CITE_RE.test(x));
  const t = parts.join(', ');
  return t && t.length <= 30 ? `(${t})` : '';
}
/** 괄호·[확인 필요]·작업 메모 정리 */
function tidyForSpeech(s) {
  let t = clean(s).replace(/\[[^\]]*확인 필요[^\]]*\]/g, CHK).replace(/\s*\[[^\]]*(?:출처|차이|단서|견해)[^\]]*\]/g, ' ' + CHK);
  for (let k = 0; k < 4 && /\([^()]*\)/.test(t); k++) t = t.replace(/\s*\(([^()]*)\)/g, (m, inner) => { const r = stripParen(inner); return r === CHK ? ' ' + CHK : r; });
  return t.replace(/\s+/g, ' ').replace(/\s+([.,?!])/g, '$1').replace(/,\s*,/g, ',').trim();
}
/** 따옴표 안은 끊지 않고 문장 단위로 나눈다 */
function splitSentences(s) {
  const out = []; let cur = '', dq = 0;
  const chars = [...s];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]; cur += ch;
    if (ch === '"') dq ^= 1;
    if (ch === '“') dq = 1;
    if (ch === '”') dq = 0;
    if (!dq && /[.?!]/.test(ch) && (i + 1 >= chars.length || /\s/.test(chars[i + 1])) && /[가-힣A-Za-z0-9)\]"”'’\u0001]/.test(chars[i - 1] || '')) { out.push(cur.trim()); cur = ''; }
  }
  if (cur.trim()) out.push(cur.trim());
  return out.filter(Boolean);
}
function politeWord(w) {
  if (/아니$/.test(w)) return w.slice(0, -1) + '닙니다';
  if (/바$/.test(w)) return w + '다입니다';                                       // 바다
  if (/[가-힣]는$/.test(w)) {
    const stem = w.slice(0, -1); const j = jong(stem.slice(-1));
    return j > 0 ? stem + '습니다' : stem.slice(0, -1) + setJong(stem.slice(-1), 17) + '니다';
  }
  const last = w.slice(-1); const j = jong(last);
  if (j < 0) return w + '다';
  if (j === 0) {
    if ('이하크쁘프르쓰뜨'.includes(last)) return w.slice(0, -1) + setJong(last, 17) + '니다';   // 이다→입니다, 중요하다→중요합니다
    return w + '입니다';                                                                         // 전투다→전투입니다
  }
  if (j === 4 || j === 8) return w.slice(0, -1) + setJong(last, 17) + '니다';   // 한다→합니다, 길다→깁니다
  return w + '습니다';                                                           // 했다, 있다, 같다 …
}
/** 물음 끝 → ~까요? */
function politeQuestion(body) {
  // body: 물음표 앞 글
  if (/(요|니까|세요)$/.test(body)) return body + '?';
  if (/까$/.test(body)) return body + '요?';
  let m;
  if ((m = body.match(/^(.*?)(인가|이었나|였나)$/))) return m[1] + ({ '인가': '일까요', '이었나': '이었을까요', '였나': '였을까요' })[m[2]] + '?';
  if ((m = body.match(/^(.*[가-힣])는가$/))) { const st = m[1]; const l = st.slice(-1); return (jong(l) > 0 ? st + '을' : st.slice(0, -1) + setJong(l, 8)) + '까요?'; }
  if ((m = body.match(/^(.*[가-힣])가$/)) && jong(m[1].slice(-1)) === 4) {          // 다른가 → 다를까요, 좋은가 → 좋을까요
    const st = m[1]; const l = st.slice(-1);
    if (l === '은') return st.slice(0, -1) + '을까요?';
    return st.slice(0, -1) + setJong(l, 8) + '까요?';
  }
  if ((m = body.match(/^(.*[가-힣])나$/)) && (jong(m[1].slice(-1)) === 20 || /(있|없)$/.test(m[1]))) return m[1] + '을까요?';
  if ((m = body.match(/^(.*(?:하|되|지))나$/))) { const st = m[1]; const l = st.slice(-1); return st.slice(0, -1) + setJong(l, 8) + '까요?'; }
  if (/다면$/.test(body)) return body + ' 어떨까요?';
  if (/[은는]$/.test(body)) {
    const kind = /(장교|인물|지휘관|장군|사령관|사람|함장|조종사|대원|요원|장수|승장|주인공|병사|부대장|대장|왕|구성원|영웅|장병|부사관|군인|의병장|독립군)[은는]$/.test(body) ? '누구일까요'
      : /(수|규모|병력|숫자|거리|기간|인원|척수|높이|길이|비율)[은는]$/.test(body) ? '얼마일까요'
      : /(날짜|날|연도|해|시기|때|일자|시각)[은는]$/.test(body) ? '언제일까요'
      : /(곳|장소|지역|위치)[은는]$/.test(body) ? '어디일까요' : '무엇일까요';
    return body + ' ' + kind + '?';
  }
  if (/(을|를)$/.test(body)) return body + ' 할까요?';
  return body + '?';
}
const NOMINAL_END = [[/큼$/, () => '큽니다'], [/(많|적|높|낮|좋|같)음$/, (m, a) => a + '습니다'], [/다름$/, () => '다릅니다'], [/(있|없|았|었|였|했|겠)음$/, (m, a) => a + '습니다']];   // 함·임 등은 군함·책임 같은 명사와 헷갈려 바꾸지 않는다
/** 한 문장 끝을 구어체 경어로 */
function politeSentence(sen) {
  let t = sen.trim();
  const hasChk = t.includes(CHK);
  t = t.replace(/\s*\u0001\s*/g, ' ').replace(/\s+([.?!,])/g, '$1').trim();
  if (/^(?:※|>)/.test(t) || /research\/|\.md\b|파일/.test(t)) return '';
  // "A: B" → "A입니다. B" 또는 "A는 B입니다"
  let lead = '';
  const cm = t.match(/^([^:："“]{1,24})[:：]\s*(.+)$/);
  if (cm) {
    const rest = cm[2];
    if (/(다|요|까)[.?!]?$/.test(rest) || /\?$/.test(rest)) { lead = cm[1].trim() + '입니다. '; t = rest; }
    else t = josa(cm[1].trim(), '은', '는') + ' ' + rest;
  }
  let punct = (t.match(/[.?!]+$/) || ['.'])[0];
  let body = t.replace(/[.?!]+$/, '').replace(/[,;:：]\s*$/, '').trim();
  const only = body.match(/^\(([^()]*)\)$/);
  if (only) body = only[1].trim();
  // 끝에 붙은 짧은 괄호 풀이 "~되었다(음력)"는 떼어 두었다가 말끝을 고친 뒤 다시 붙인다
  let tail = '';
  const tm = body.match(/^(.*[가-힣])(\([^()]*\))$/);
  if (tm && /(다|까|요)$/.test(tm[1])) { body = tm[1]; tail = tm[2]; }
  if (!body) return '';
  let out;
  if (punct.includes('?')) {
    out = body.split(/,\s*/).length > 1 && /인가,/.test(body)
      ? politeQuestion(body.replace(/인가,/g, '일까요,'))
      : politeQuestion(body);
  } else if (/(니다|[ㅂ읍]?시다|시오|세요|어요|아요|해요|예요|이에요|군요|네요|죠|까요)$/.test(body) || /[가-힣]시다$/.test(body) && jong(body.slice(-3, -2)) === 17) out = body + '.';
  else if (/[은는]$/.test(body) && hasChk) { noteDropped([sen.replace(/\u0001/g, '').trim()]); return ''; }   // 서술어가 표시뿐이던 문장
  else if (/['’"”)」』]다$/.test(body)) out = body.slice(0, -1) + '입니다.';                 // '~의지'다 → '~의지'입니다
  else if (/[가-힣]다$/.test(body)) out = body.replace(/([가-힣]+)다$/, (m, w) => politeWord(w)) + '.';
  else if (/(보|하|가|나누|지키|새기|되|두|세우|키우|만들)자$/.test(body) && jong(body.slice(-2, -1)) === 0) out = body.slice(0, -2) + setJong(body.slice(-2, -1), 17) + '시다.';
  else if (/(보|하)라$/.test(body)) out = body.slice(0, -1) + '십시오.';
  else {
    const ne = NOMINAL_END.find(([re]) => re.test(body));
    if (ne) out = body.replace(ne[0], ne[1]) + '.';
    else if (/[가-힣0-9A-Za-z)'’"”」』%]$/.test(body)) out = body + '입니다.';
    else out = body + '.';
  }
  if (tail) out = out.replace(/([.?!])$/, tail + '$1');
  return lead + out;
}
/** research 글 → 대본 문장들 */
function speak(s) {
  if (!s) return '';
  const sc = scrubTraces(clean(s));
  noteDropped(sc.dropped);
  s = sc.text;
  if (!s) return '';
  const whole = clean(s).match(/^\((.*)\)$/);
  if (whole && !/[()]/.test(whole[1])) s = whole[1];
  return splitSentences(tidyForSpeech(s)).map(politeSentence).filter(Boolean).join(' ');
}
/** 라벨(소제목) → 말하는 문장. "국가관 — 조건이 아니라 사명으로 싸운다" → "국가관입니다. 조건이 아니라 사명으로 싸웁니다." */
function speakLabel(label) {
  return String(label).replace(/\s+\/\s+/g, '·').split(/\s+[—–]\s+/).map((x) => speak(x.replace(/[.:]$/, '') + '.')).join(' ');
}
function sayItem(it, lead) {
  const parts = [];
  if (it.label) parts.push((lead ? lead + ' ' : '') + speakLabel(it.label));
  else if (lead) parts.push(lead);
  if (it.text) parts.push(speak(it.text));
  for (const c of it.children || []) parts.push(speak(c));
  return parts.filter(Boolean).join(' ');
}
/** 라벨 있는 항목 목록을 '먼저/다음으로/마지막으로'로 잇는다 */
function sayList(items) {
  const labeled = items.filter((x) => x.label).length;
  return items.map((x, i) => sayItem(x, labeled > 1 && x.label ? (i === 0 ? '먼저' : i === items.length - 1 ? '마지막으로' : '다음으로') : '')).join(' ');
}
/** 인용문 → 읽을 문장: 한자·괄호 풀이 정리 */
function speakQuote(q) {
  let t = stripTraces(clean(q)).replace(/\(([^()]*)\)/g, (m, inner) => { const x = inner.replace(HANJA_RE, ' ').replace(/^[\s,]+|[\s,]+$/g, '').replace(/\s+/g, ' '); return x && /[가-힣]/.test(x) ? ', ' + x : ''; });
  t = t.replace(HANJA_RE, '').replace(/\s+/g, ' ').replace(/\s+,/g, ',').trim();
  return '“' + (/[.?!…]$/.test(t) || !/(다|요|까|라|오|자|네|지)$/.test(t) ? t : t + '.') + '”';
}
/** 퀴즈 문항 → 대본: 물음 + 보기 */
function speakQuiz(q, i) {
  const full = [q.text, ...(q.sub || [])].join(' ');
  const k = full.indexOf('①');
  const stem = k >= 0 ? full.slice(0, k) : full;
  const opts = k >= 0 ? full.slice(k).split(/\s*(?=[②③④⑤])/).map((x) => x.trim()).filter(Boolean) : [];
  const head = `${ORD_N[i] || (i + 1) + '번'} 문제입니다. ${speak(stem)}`;
  return opts.length ? `${head} 보기는 다음과 같습니다. ${opts.join(', ')}.` : head;
}
const ORD_N = ['첫 번째', '두 번째', '세 번째', '네 번째', '다섯 번째', '여섯 번째', '일곱 번째', '여덟 번째', '아홉 번째', '열 번째'];
const ORD = ['첫째', '둘째', '셋째', '넷째', '다섯째', '여섯째', '일곱째', '여덟째', '아홉째', '열째'];
const plainTitle = (t) => String(t).replace(/\s*\([^)]*\)\s*$/, '').trim();

// ------------------------------------------------------------------ 덱 만들기
const REQUIRED = {
  battle: ['한 줄 요약', '배경', '전개', '결과와 의의', '정신전력 교훈', '토의 질문', '퀴즈', '출처'],
  film: ['한 줄 소개', '실제 역사 배경', '사실과 각색', '교육 활용 장면', '정신전력 교훈', '토의 질문', '출처'],
  hero: ['한 줄 소개', '결정적 순간', '정신전력 교훈', '토의 질문', '퀴즈', '출처']
};
const WEIGHTS = { title: 1, intro: 3, background: 4, forces: 3, timeline: 7, decisive: 4, person: 4, result: 4, lesson: 5, learn: 4, facts: 5, scenes: 8, discussion: 9, quiz: 4, tips: 2, summary: 2, sources: 1 };

function checkComplete(fm, secs, kind, scope) {
  const missing = [];
  if (!fm) return ['frontmatter'];
  for (const k of ['id', 'title', 'tags']) if (!fm[k] || (Array.isArray(fm[k]) && !fm[k].length)) missing.push('frontmatter.' + k);
  const req = [...REQUIRED[kind]];
  if (scope === '국제' && kind === 'battle') req.push('우리 군이 배울 점');
  // 확장판 자료는 심화 절이 기본 절을 대신할 수 있다
  const ALT = { '배경': '시대 배경', '전개': '상세 전개', '실제 역사 배경': '실제 역사 상세', '교육 활용 장면': '장면별 교육 활용', '사실과 각색': '사실과 각색 상세' };
  for (const r0 of req) {
    const r = !secs[r0] && ALT[r0] && secs[ALT[r0]] ? ALT[r0] : r0;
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
/** '참고 논문' 절 → 출처 장 항목(서지 + 확인 수준, 주소는 노트로) */
function paperItems(sec) {
  return listOf(sec).map((it) => {
    const raw = it.label ? it.label + ': ' + it.text : it.text;
    const url = (raw.match(/https?:\/\/\S+/) || [''])[0].replace(/[).,]+$/, '');
    const status = (raw.match(/\((초록 확인|서지만 확인|원문 확인|본문 확인)/) || [])[1];
    let cite = raw.replace(/https?:\/\/\S+/, '').replace(/\s*\((?:초록|서지|원문|본문)[^]*$/, '').replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '');
    return { slide: { label: '논문', text: cite + (status ? ` (${status})` : '') }, note: `- ${raw}`, url };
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
  const rel = file.startsWith(ROOT + path.sep) ? path.relative(ROOT, file).split(path.sep).join('/') : 'research/' + path.relative(RESEARCH, file).split(path.sep).join('/');
  const src = fs.readFileSync(file, 'utf8');
  const { fm, body: rawBody } = parseFrontmatter(src);
  const kind = rel.includes('/films/') ? 'film' : rel.includes('/heroes/') ? 'hero' : 'battle';
  // 교관용 블록은 떼어 두었다가 발표자 노트(교관 참고)로만 보낸다
  const { body, blocks: instr } = splitInstructor(rawBody);
  const secs = parseSections(body);
  const scope = fm && fm.scope;
  // 필수 절 점검은 교관용 블록까지 포함한 원문으로 한다(절 전체를 교관용으로 돌려도 자료는 완성된 것)
  const missing = checkComplete(fm, parseSections(normalizeHeadings(rawBody)), kind, scope);
  if (missing.length) return { skip: true, rel, missing };
  DROPPED = [];
  const instrCtx = { instr, secOrder: Object.keys(secs) };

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
  const papers = paperItems(secs['참고 논문']);
  const paperNote = (secs['참고 논문'] ? parseList(secs['참고 논문'].lines).paras : []).map(clean).join(' ');
  // 검증 흔적이 있는 자료: 출처 장 노트에 '슬라이드·대본에서 뺐다'고 적어 둔다
  const hasCheck = hasTrace(body);
  const slides = [];
  const S = (role, layout, t, bodyItems, notes, say, cues, extra = {}) =>
    slides.push({ role, layout, title: t, body: bodyItems, notes, origin: 'research', _say: say, _cues: cues, _dropped: DROPPED.splice(0), ...extra });

  const subtitle = kind === 'film'
    ? [fm.year && fm.year + '년', fm.director && '감독 ' + fm.director, fm.rating, fm.runtime && (typeof fm.runtime === 'number' || /^\d+$/.test(String(fm.runtime)) ? fm.runtime + '분' : String(fm.runtime))].filter(Boolean).join(' · ')
    : [humanDate(fm.date), shortPlace(fm.place)].filter(Boolean).join(' · ');

  if (kind === 'hero') {
    return buildHero({ fm, rel, src, kind, secs, scope, tags, branch, discussion, q1, lessons, learn, sources, sourceNote, papers, paperNote, hasCheck, ...instrCtx });
  }
  if (isExpanded(secs, kind)) {
    return buildExpanded({ fm, rel, src, kind, secs, scope, title, subtitle, tags, branch, oneLine, discussion, q1, lessons, learn, sources, sourceNote, papers, paperNote, hasCheck, ...instrCtx });
  }

  // 1. 표지
  S('title', 'title', title, [], `${title}. ${subtitle}\n한 줄 요약: ${oneLine}`,
    `안녕하십니까. 오늘 정신전력교육에서는 ${josa(plainTitle(title), '을', '를')} 함께 살펴보겠습니다. ${speak(oneLine)}`,
    ['인사 후 오늘 교육 시간(약 50분)과 진행 순서(이야기 → 교훈 → 토의 → 퀴즈)를 안내']);
  // 2. 도입 질문
  S('intro', 'text', '도입 질문', [{ label: '생각해 봅시다', text: q1 }],
    `도입 질문: ${q1}\n정답을 찾기보다 생각을 끌어내는 질문이다. 교육 마지막 '정리'에서 다시 묻는다.`,
    `본격적으로 들어가기 전에 질문 하나 드리겠습니다. ${speak(q1)} 정답을 찾기보다 떠오르는 생각을 편하게 말해 보십시오.`,
    ['질문을 천천히 두 번 읽기', '2~3명에게 30초씩 답변 듣기', '답을 정리하지 말고 교육 끝에 다시 묻겠다고 예고']);

  if (kind === 'battle') {
    const bg = listOf(secs['배경']);
    const forces = listOf(secs['참전 세력과 지휘관']);
    const steps = listOf(secs['전개']);
    const result = listOf(secs['결과와 의의']);
    const persons = listOf(secs['인물 이야기']);
    const quiz = quizItems(secs['퀴즈']);
    const willOverflow = 2 + 1 + 1 + 1 + (persons.length ? 1 : 0) + 1 + 1 + (learn.length ? 1 : 0) + 1 + 1 + 1 + 1 + (forces.length ? 1 : 0) + (steps.length > 5 ? 1 : 0) > 14;
    const foldForces = forces.length && willOverflow;

    if (bg.length || foldForces) S('background', 'bullets', '배경', bg.map((x) => toItem(x)),
      fullNotes(bg) + (foldForces ? '\n[참전 세력과 지휘관]\n' + fullNotes(forces) : ''),
      '배경부터 보겠습니다. ' + sayList(bg) + (foldForces ? ' 양측 전력을 간단히 짚겠습니다. ' + sayList(forces.map((x) => ({ ...x, label: x.label && x.label + ' 측' }))) : ''),
      ['배경을 다 읽지 말고 핵심 한두 줄만 짚기', '“이 상황이라면 어떤 마음이었을까?” 짧게 묻기']);
    if (forces.length && !foldForces) {
      const two = forces.length === 2 && forces.every((f) => f.label);
      S('forces', two ? 'two-column' : 'bullets', '참전 세력과 지휘관',
        forces.map((x) => two ? { label: x.label, text: short(x.text, 120), ...(x.children.length ? { sub: x.children.map((c) => short(c, 100)) } : {}) } : toItem(x)),
        fullNotes(forces),
        '양측의 전력과 지휘관을 보겠습니다. ' + sayList(forces.map((x) => ({ ...x, label: x.label && x.label + ' 측' }))),
        ['수치는 자료마다 다를 수 있음을 짚기']);
    }
    // 전개가 6단계 이상이면 글자가 너무 작아지므로 두 장으로 나눈다(번호는 deck-render가 이어서 매김)
    const parts = steps.length > 5 ? [steps.slice(0, Math.ceil(steps.length / 2)), steps.slice(Math.ceil(steps.length / 2))] : steps.length ? [steps] : [];
    let done = 0;
    parts.forEach((part, pi) => {
      const off = done; done += part.length;
      S('timeline', 'timeline', parts.length > 1 ? `전개 (${pi + 1}/${parts.length})` : '전개', part.map((x) => toItem(x, 130)), fullNotes(part),
        (pi === 0 ? '전투가 어떻게 흘러갔는지 순서대로 보겠습니다. ' : '이어서 전투의 뒷부분을 보겠습니다. ') + part.map((x, i) => sayItem(x, (ORD[off + i] || (off + i + 1) + '번째') + ',')).join(' '),
        ['단계마다 화면의 번호를 가리키며 설명', '중간에 “여기서 가장 중요한 순간은 어디일까?” 묻기']);
    });
    if (steps.length) {
      const { step, quote } = pickDecisive(steps);
      if (quote) {
        S('decisive', 'quote', '결정적 장면', [{ text: quote, label: step.label || '' }], `${step.label}: ${step.text}`,
          `이 전투의 결정적 장면을 다시 짚어 보겠습니다. ${sayItem(step)} 화면의 말을 함께 읽어 보겠습니다. ${speakQuote(quote)}`,
          ['인용문을 천천히 읽은 뒤 5초 멈추기', '“내가 그 자리에 있었다면?” 1~2명에게 묻기']);
      } else {
        S('decisive', 'text', '결정적 장면', [{ label: step.label || '결정적 장면', text: short(step.text, 160) }], `${step.label}: ${step.text}`,
          `이 전투의 결정적 장면을 다시 짚어 보겠습니다. ${sayItem(step)}`,
          ['읽은 뒤 5초 멈추기', '“내가 그 자리에 있었다면?” 1~2명에게 묻기']);
      }
    }
    if (persons.length) {
      S('person', 'person', '인물 이야기', persons.map((x) => toItem(x, 150)), fullNotes(persons),
        '이제 사람 이야기를 해 보겠습니다. ' + persons.map((x) => sayItem({ ...x, label: x.label && x.label + ' 이야기' })).join(' '),
        ['인물의 선택에 초점', '“이 사람에게서 본받을 점 하나만 꼽는다면?” 묻기']);
    }
    if (result.length) S('result', 'bullets', '결과와 의의', result.map((x) => toItem(x)), fullNotes(result),
      '전투의 결과와 의의를 보겠습니다. ' + sayList(result),
      ['전과 수치보다 “왜 중요한가”를 강조']);
    if (lessons.length) S('lesson', 'lesson', '정신전력 교훈', lessons.map((x) => toItem(x, 130)), fullNotes(lessons),
      '오늘 교육의 핵심, 정신전력 교훈입니다. ' + lessons.map((x, i) => sayItem(x, (ORD[i] || (i + 1) + '번째') + ',')).join(' '),
      ['교훈마다 우리 부대 생활에서 떠오르는 사례 하나씩 묻기', '교훈 문장을 함께 소리 내어 읽기']);
    if (learn.length) {
      S('learn', 'bullets', '우리 군이 배울 점', learn.map((x) => toItem(x, 130)), fullNotes(learn),
        '이 전투에서 우리 군이 배울 점을 정리해 보겠습니다. ' + sayList(learn),
        ['오늘날 우리 부대 임무와 연결해 설명', '시대가 다르므로 그대로 옮길 수 없다는 점도 짚기']);
    }
    if (discussion.length) S('discussion', 'discussion', '토의 질문', discussion.map((x) => ({ text: x.label ? x.label + ' ' + x.text : x.text })), fullNotes(discussion),
      '이제 함께 토의해 보겠습니다. ' + discussion.map((x, i) => `${ORD_N[i] || (i + 1) + '번째'} 질문입니다. ${speak(x.text)}`).join(' ') + ' 조별로 이야기를 나눈 뒤 발표해 주십시오.',
      ['4~5명씩 조 편성', '질문별 3~4분 토의', '조별 1명 발표', '교관은 정답을 주기보다 발언을 연결해 정리']);
    if (quiz.length) S('quiz', 'quiz', '퀴즈', quiz, quiz.map((q, i) => `${i + 1}. ${q.text} → 정답 ${q.answer || '(자료에 없음)'}`).join('\n'),
      '배운 내용을 퀴즈로 확인해 보겠습니다. 문제마다 답을 아는 사람은 손을 들어 주십시오. ' + quiz.map((q, i) => speakQuiz(q, i)).join(' '),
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
      '영화의 바탕이 된 실제 역사부터 보겠습니다. ' + sayList(bg),
      ['영화를 보기 전 실제 역사를 먼저 짚기']);
    S('scenes', 'timeline', '교육 활용 장면', scenes.map((x) => toItem(x, 130)), fullNotes(scenes),
      '교육에 활용할 장면들입니다. ' + scenes.map((x, i) => sayItem(x, (ORD[i] || (i + 1) + '번째') + ' 장면,')).join(' '),
      ['장면 상영 전 “볼 점”을 먼저 말해 주기', '상영 후 1분 동안 느낀 점 묻기']);
    S('lesson', 'lesson', '정신전력 교훈', lessons.map((x) => toItem(x, 130)), fullNotes(lessons),
      '영화에서 얻을 정신전력 교훈입니다. ' + lessons.map((x, i) => sayItem(x, (ORD[i] || (i + 1) + '번째') + ',')).join(' '),
      ['교훈마다 우리 부대 생활 사례 하나씩 묻기']);
    if (learn.length) {
      S('learn', 'bullets', '우리 군이 배울 점', learn.map((x) => toItem(x, 130)), fullNotes(learn),
        '우리 군이 배울 점을 정리해 보겠습니다. ' + sayList(learn),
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
      '이제 함께 토의해 보겠습니다. ' + discussion.map((x, i) => `${ORD_N[i] || (i + 1) + '번째'} 질문입니다. ${speak(x.text)}`).join(' ') + ' 조별로 이야기를 나눈 뒤 발표해 주십시오.',
      ['4~5명씩 조 편성', '질문별 3~4분 토의', '조별 1명 발표', '교관은 발언을 연결해 정리']);
    if (tips.length) {
      S('tips', 'bullets', '교육 진행 팁', tips.map((x) => toItem(x, 120)), fullNotes(tips),
        '교관 참고용 진행 안내입니다. ' + sayList(tips),
        ['교관 참고용 장: 교육 중에는 건너뛰어도 됨']);
    }
  }
  // 정리
  S('summary', 'text', '정리', [{ label: '오늘의 핵심', text: short(oneLine, 150) }, { label: '해시태그', text: tags.join(' ') }],
    `한 줄 요약: ${oneLine}\n해시태그: ${tags.join(' ')}`,
    `오늘 교육을 정리하겠습니다. ${speak(oneLine)} 처음에 드린 질문을 다시 떠올려 보십시오. ${speak(q1)} 교육을 듣고 생각이 어떻게 바뀌었는지 한두 사람이 말해 주십시오.`,
    ['도입 질문에 대한 생각이 바뀌었는지 1~2명에게 묻기', '교훈 한 가지를 함께 소리 내어 다짐하기']);
  // 출처
  S('sources', 'sources', papers.length ? '출처와 참고 논문' : '출처', [...sources, ...papers.map((p) => p.slide)],
    (sourceNote ? sourceNote + '\n' : '') + (papers.length ? '[참고 논문]\n' + papers.map((p) => p.note).join('\n') + (paperNote ? '\n' + paperNote : '') + '\n' : '') + (hasCheck ? CHECK_NOTE + '\n' : '') + `원본 자료: ${rel}`,
    '오늘 내용은 화면의 자료들을 바탕으로 했습니다.' + (papers.length ? ` 공개 자료와 함께 학술 논문 ${papers.length}편도 참고했습니다.` : '') + ' 수고하셨습니다.',
    ['출처는 자료집·대시보드에서 다시 볼 수 있다고 안내']);

  return finalizeDeck(slides, { fm, rel, kind, scope, title, subtitle, tags, branch, ...instrCtx }, 1);
}

// ------------------------------------------------------------------ 교관용 블록 → 발표자 노트 '[교관 참고]'
/** research 절 → 그 절의 내용이 들어가는 장의 role(앞의 것부터 찾는다) */
const SEC_ROLES = {
  '한 줄 요약': ['title'], '한 줄 소개': ['title'],
  '배경': ['era', 'background'], '시대 배경': ['era', 'background'], '전략적 상황': ['strategy'],
  '양측 전력 비교': ['forces', 'forces-chart'], '참전 세력과 지휘관': ['forces', 'background'],
  '지형과 기상': ['terrain'], '주요 무기와 장비': ['weapons'], '상세 전개': ['stage', 'timeline'], '전개': ['stage', 'timeline'],
  '결정적 순간 분석': ['decisive', 'decisive-quote'], '인물 열전': ['person'], '인물 이야기': ['person'],
  '결과와 의의': ['result'], '전후 영향': ['aftermath'], '기억과 기념': ['memory', 'place'],
  '정신전력 교훈': ['lesson'], '우리 군이 배울 점': ['learn'], '오늘의 의미': ['today'],
  '사례 토의': ['case'], '토의 질문': ['discussion', 'intro'], '퀴즈': ['quiz'], '출처': ['sources'], '참고 논문': ['sources'],
  '제작 배경': ['production'], '실제 역사 상세': ['history', 'background'], '실제 역사 배경': ['history', 'background'],
  '실존 인물과 극중 인물': ['cast'], '장면별 교육 활용': ['scenes'], '교육 활용 장면': ['scenes'],
  '사실과 각색 상세': ['facts'], '사실과 각색': ['facts'], '군별 활용 포인트': ['branches'], '교육 진행 팁': ['tips'],
  '생애': ['life'], '결정적 순간': ['moment'], '함께한 사람들': ['companions'], '남긴 말': ['quote'],
  '훈장과 추서': ['honors'], '리더십·정신 분석': ['leadership'], '오늘의 나에게': ['pledge']
};
/** 교관용 블록 원문 줄 → 노트 줄(목록·표 행·소제목을 읽기 쉬운 한 줄씩) */
function instructorLines(lines) {
  const ind = Math.min(...lines.filter((l) => l.trim()).map((l) => l.match(/^\s*/)[0].length));
  const out = [];
  for (const raw of lines) {
    if (!raw.trim()) continue;
    const l = raw.slice(Number.isFinite(ind) ? ind : 0).replace(/^>\s?/, '');
    if (/^\s*\|?[\s:|-]+\|?\s*$/.test(l) && /-{2,}/.test(l)) continue;                     // 표 구분선
    const h = l.match(/^#{2,4}\s+(.+)$/);
    if (h) { out.push(`[${clean(h[1])}]`); continue; }
    if (/^\s*\|/.test(l)) { out.push('- ' + l.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(cleanCell).join(' | ')); continue; }
    const sub = /^\s{2,}/.test(l);
    const t = clean(l).replace(/^(?:[-*]|\d+\.)\s+/, '');
    if (t) out.push((sub ? '  - ' : '- ') + t);
  }
  return out;
}
/** 블록을 붙일 장: 절의 장 가운데 블록 앞뒤 글·소제목이 노트에 든 장(없으면 첫 장) */
function pickInstructorSlide(cands, b) {
  if (cands.length <= 1) return cands[0];
  const key = (x) => clean(x).replace(/^\s*(?:[-*]|\d+\.)\s+/, '').replace(/[\s()\[\]'"“”‘’:：.,·—–\-/→]/g, '');
  const hay = cands.map((sl) => key(sl.title + ' ' + sl.notes));
  const probes = [];
  if (b.sub) probes.push(key(stripStep(b.sub)).slice(0, 12), key(b.sub).slice(0, 12));
  for (const l of [b.prev, b.next]) if (l) { const k = key(l); probes.push(k.slice(0, 16), k.slice(-16), k.slice(Math.floor(k.length / 2), Math.floor(k.length / 2) + 12)); }
  for (const p of probes) { if (!p || p.length < 6) continue; const i = hay.findIndex((h) => h.includes(p)); if (i >= 0) return cands[i]; }
  return cands[0];
}
/** 교관용 블록을 장 노트 끝에 '[교관 참고]'로 붙인다. 절의 장이 없으면(절 전체가 교관용 등) 앞 절의 장, 그것도 없으면 출처 장 */
function attachInstructor(slides, blocks, secOrder) {
  if (!blocks || !blocks.length) return;
  const bySlide = new Map();
  const slidesOf = (sec) => { for (const r of SEC_ROLES[sec] || []) { const c = slides.filter((sl) => sl.role === r); if (c.length) return c; } return []; };
  for (const b of blocks) {
    const lines = instructorLines(b.lines);
    if (!lines.length) continue;
    let target = null, own = true;
    const cands = slidesOf(b.sec);
    if (cands.length) target = pickInstructorSlide(cands, b);
    else {
      own = false;
      const at = secOrder.indexOf(b.sec);
      for (let k = at - 1; k >= 0 && !target; k--) { const c = slidesOf(secOrder[k]); if (c.length) target = c[c.length - 1]; }
      target = target || slides.find((sl) => sl.role === 'sources') || slides[slides.length - 1];
    }
    if (!target) continue;
    if (!bySlide.has(target)) bySlide.set(target, []);
    bySlide.get(target).push((own ? '' : `〈${b.sec || '머리말'} 절 — 장 없음〉\n`) + lines.join('\n'));
  }
  for (const [sl, parts] of bySlide) sl.notes = (sl.notes ? sl.notes.replace(/\s+$/, '') + '\n\n' : '') + '[교관 참고]\n' + parts.join('\n');
}

// ------------------------------------------------------------------ 검증 흔적 지우기(마지막 점검)
/*
 * 장을 다 만든 뒤 슬라이드 본문(제목·항목·표·캡션)과 대본(글·진행 신호·연결 멘트)을 한 번 더 훑어 검증 흔적을 지운다.
 * 출처 장·이미지 출처 장은 출처 괄호를 남기고 검증 표시만 지운다. 교관 참고 장(briefing, 발표용 아님)의 본문은 원문 그대로 둔다.
 * 지운 뒤 깨진 문장은 빼고, 노트에 그 문장이 없으면 노트 끝에 적어 둔다.
 */
function scrubSlide(sl) {
  const cites = !/^(sources|credits)$/.test(sl.role);
  const drop = [...(sl._dropped || [])];
  const fix = (v) => { if (typeof v !== 'string' || !v.trim()) return v; const r = scrubTraces(v, { cites }); drop.push(...r.dropped); return r.text; };
  const fixShort = (v) => (typeof v === 'string' ? stripTraces(v, { cites }) : v);
  if (sl.role !== 'briefing') {
    sl.title = fixShort(sl.title);
    if (Array.isArray(sl.body) && sl.body.length) {
      sl.body = sl.body.map((it) => {
        if (!it || typeof it !== 'object') return it;
        const o = { ...it };
        if (o.label) o.label = fixShort(o.label);
        if (o.text) o.text = fix(o.text);
        if (Array.isArray(o.sub)) o.sub = o.sub.map(fix).filter((x) => x && String(x).trim());
        if (o.answer) o.answer = fixShort(o.answer);
        return o;
      }).filter((o) => !o || typeof o !== 'object' || o.label || (o.text && o.text.trim()) || (o.sub && o.sub.length) || o.answer);
      if (!sl.body.length) sl.body = [{ text: '' }];
    }
    if (sl.table) {
      sl.table = { ...sl.table, columns: (sl.table.columns || []).map(fixShort), rows: (sl.table.rows || []).map((r) => r.map((c) => { const t = fix(c); return t && t.trim() ? t : '—'; })) };
    }
    if (sl.image) sl.image = { ...sl.image, ...(sl.image.caption ? { caption: fixShort(sl.image.caption) } : {}), ...(sl.image.alt ? { alt: fixShort(sl.image.alt) } : {}) };
  }
  sl._say = fix(sl._say || '');
  sl._cues = (sl._cues || []).map(fix).filter((x) => x && x.trim());
  const nn = (x) => String(x).replace(/\[[^\]]*\]|\([^()]*\)|[\s*`'"“”‘’.,]/g, '');
  const notes = nn(sl.notes || '');
  const missing = [...new Set(drop)].filter((d) => { const k = nn(d); return k && !notes.includes(k.slice(0, 24)); });
  if (missing.length) sl.notes = (sl.notes ? sl.notes.replace(/\s+$/, '') + '\n\n' : '') + '[슬라이드·대본에서 뺀 문장(검증 표시만 남은 문장)]\n' + missing.map((d) => '- ' + d).join('\n');
  delete sl._dropped;
}

/** 시간 배분(합계 50분, step 단위) · 연결 멘트 · 추천 프롬프트 → 덱 */
function finalizeDeck(slides, meta, step) {
  // 검증 흔적 지우기(대본 시간 배분이 대본 길이를 쓰므로 먼저) → 교관용 블록을 노트에
  slides.forEach(scrubSlide);
  attachInstructor(slides, meta.instr, meta.secOrder || []);
  // 확장판(step 0.5): 대본 길이도 반영한다(짧은 대본은 덜, 긴 대본은 더). 토의·퀴즈 등 활동 장은 역할 비중 그대로
  const ACTIVITY = /^(title|objectives|intro|case|discussion|quiz|sources|credits|summary)$/;
  const w = slides.map((s) => {
    const base = s._w != null ? s._w : WEIGHTS[s.role] || 3;
    if (step === 1 || ACTIVITY.test(s.role)) return base;
    return base * Math.min(1.6, Math.max(0.55, (s._say || '').length / 330));
  });
  const sum = w.reduce((a, b) => a + b, 0);
  const units = TOTAL_MINUTES / step;
  const raw = w.map((x) => (x / sum) * units);
  // 최소 시간: 확장판 내용 장은 1분, 출처 장은 30초
  // 교관 참고 장(briefing)은 발표하지 않으므로 0분
  // 전술지도 전체 화면 장(stage-map)은 지도만 짚고 넘어가므로 최소 1단위(확장판 30초)
  const minU = slides.map((s) => (s.role === 'briefing' ? 0 : step < 1 && !/^(sources|credits|stage-map)$/.test(s.role) ? Math.round(1 / step) : 1));
  const mins = raw.map((x, i) => Math.max(minU[i], Math.floor(x)));
  let left = units - mins.reduce((a, b) => a + b, 0);
  const order = raw.map((x, i) => [x - Math.floor(x), i]).sort((a, b) => b[0] - a[0]);
  for (let k = 0; left > 0 && k < order.length; k++, left--) mins[order[k][1]]++;
  // 최소 1단위 때문에 넘치면 가장 긴 장부터 줄인다
  while (left < 0) { let mi = 0; mins.forEach((m, i) => { if (m - minU[i] > mins[mi] - minU[mi]) mi = i; }); if (mins[mi] <= minU[mi]) break; mins[mi]--; left++; }
  const finalSlides = slides.map((s, i) => {
    // 연결 멘트는 발표하지 않는 교관 참고 장(briefing)을 건너뛰고 다음 발표 장으로 잇는다
    const next = slides.slice(i + 1).find((x) => x.role !== 'briefing');
    const transition = next ? (next.role === 'sources' ? '마지막으로 자료 출처를 안내하겠습니다.' : next.role === 'credits' ? '끝으로 오늘 쓴 그림의 출처를 안내하겠습니다.' : `이어서 '${next.title}'${next.title.match(/[가-힣]$/) ? josaRo(next.title).slice(next.title.length) : '(으)로'} 넘어가겠습니다.`) : '이상으로 오늘 교육을 마치겠습니다.';
    const prompts = (PRESETS.byRole[s.role] || PRESETS.byLayout[s.layout] || []).map((p) => ({ ...p }));
    const { _say, _cues, _w, _opt, _dropped, ...rest } = s;
    return { ...rest, script: { text: _say.replace(/\s+/g, ' ').trim(), minutes: mins[i] * step, cues: _cues, transition }, prompts };
  });
  return {
    deck: {
      // 제목·부제(표지에 그려진다)도 검증 흔적을 뗀다: "기원전 480년 9월 [확인 필요: …]" → "기원전 480년 9월"
      id: meta.fm.id, source: meta.rel, kind: meta.kind, scope: meta.scope || '', title: stripTraces(meta.title), subtitle: stripTraces(meta.subtitle || ''), tags: meta.tags, branch: meta.branch,
      ...(meta.living ? { living: true } : {}),
      version: 1, generatedAt: new Date().toISOString(),
      deckPrompts: PRESETS.deckPrompts.map((p) => ({ ...p })),
      history: [], slides: finalSlides
    }
  };
}

// ------------------------------------------------------------------ 확장판(자료당 28~32장)
/*
 * research 파일에 심화 절(시대 배경·상세 전개·인물 열전 … / 영화: 제작 배경·실제 역사 상세 …)이 3개 이상 있으면
 * 확장판 구성으로 만든다. 없는 절은 장을 만들지 않는다(빈 장·반복 문장 금지). 장 수가 32장을 넘으면
 * 선택 장(막대 도표·인용·두 번째 장)부터 빼고, 그래도 넘으면 상세 전개를 두 단계씩 묶는다(최소 6장).
 * 그림: site/img/research/<id>/(build-graphics가 research/images에서 복사) + site/img/generated/<id>.json(위치도·연표·막대).
 */
const DEEP = {
  battle: ['시대 배경', '전략적 상황', '양측 전력 비교', '지형과 기상', '주요 무기와 장비', '상세 전개', '결정적 순간 분석', '인물 열전', '전후 영향', '기억과 기념', '오늘의 의미', '사례 토의'],
  film: ['제작 배경', '실제 역사 상세', '실존 인물과 극중 인물', '장면별 교육 활용', '사실과 각색 상세', '군별 활용 포인트', '사례 토의']
};
const MAX_SLIDES = 32;
const W2 = {
  title: 1, objectives: 1.5, intro: 2.5, era: 2, strategy: 2, forces: 2, 'forces-chart': 1, terrain: 2, weapons: 1.5, chronology: 1.5,
  stage: 1.6, 'stage-map': 0.6, decisive: 2.5, 'decisive-quote': 1.5, person: 2, result: 2, aftermath: 1.5, memory: 1.5, lesson: 2.5, learn: 2, today: 2,
  case: 3.5, discussion: 4, quiz: 2, tips: 1, summary: 1.5, sources: 0.5, credits: 0.5,
  production: 1.5, history: 1.8, photo: 1, cast: 2, scenes: 2.5, facts: 2, branches: 1.5,
  // 전쟁영웅 덱
  briefing: 0, life: 1.8, moment: 1.7, place: 1.2, companions: 1.8, quote: 1.5, honors: 1.2, leadership: 2.2, pledge: 2, related: 0.8
};
const secHas = (sec) => !!sec && (sec.lines.some((l) => l.trim()) || Object.values(sec.subs).some((ls) => ls.some((l) => l.trim())));
function isExpanded(secs, kind) { return DEEP[kind].filter((k) => secHas(secs[k])).length >= 3; }

const NOTE_RE = /research\/|\.md\b/;
const isTableLine = (l) => /^\s*\|/.test(l);
/** 문단(빈 줄로 나뉜 글) 목록. 표·인용(>)·※ 메모는 뺀다 */
function paragraphs(lines) {
  const out = []; let cur = [];
  const flush = () => { if (cur.length) out.push(clean(cur.join(' '))); cur = []; };
  for (const l of lines) {
    if (!l.trim() || isTableLine(l)) { flush(); continue; }
    if (/^\s*>/.test(l) || /^\s*※/.test(l)) { flush(); continue; }
    cur.push(l.trim());
  }
  flush();
  return out.filter((t) => t && !NOTE_RE.test(t));
}
/** 한 묶음 줄 → 항목: 목록이 있으면 목록 항목, 없으면 문단 */
function blockItems(lines) {
  const ls = lines.filter((l) => !isTableLine(l) && !/^\s*>/.test(l));
  const { items } = parseList(ls);
  const its = items.filter((it) => !NOTE_RE.test(it.label + ' ' + it.text) && !/^※/.test(it.text));
  if (its.length) return its.map((it) => ({ ...it, fields: [] }));
  return paragraphs(lines).map((t) => ({ label: '', text: t, children: [], fields: [] }));
}
/** "### 소제목" 묶음 → 항목 하나(label=소제목, text=문단, fields=목록 항목들) */
function subItem(name, lines) {
  const { items } = parseList(lines.filter((l) => !isTableLine(l)));
  const prose = paragraphs(lines.filter((l) => !/^\s*(?:[-*]|\d+\.)\s+/.test(l) && !/^\s{2,}\S/.test(l)));
  const fields = items.filter((it) => !NOTE_RE.test(it.label + ' ' + it.text)).map((it) => ({ label: it.label, text: [it.text, ...it.children].filter(Boolean).join(' ') }));
  return { label: clean(name), text: prose.join(' '), children: [], fields };
}
/** 절 → 항목들(### 소제목이 있으면 소제목마다 하나) */
function itemsOf(sec) {
  if (!sec) return [];
  const subs = Object.keys(sec.subs);
  const top = blockItems(sec.lines);
  if (!subs.length) return top;
  return [...top.filter((x) => x.label || x.text.length > 0), ...subs.map((n) => subItem(n, sec.subs[n]))];
}
/** 단계·인물·장면처럼 "하나씩" 다루는 절: ### 소제목이 있으면 소제목, 아니면 최상위 목록 항목(하위 줄 → fields) */
function entriesOf(sec) {
  if (!sec) return [];
  const subs = Object.keys(sec.subs);
  if (subs.length) return subs.map((n) => subItem(n, sec.subs[n]));
  // "**과제 1 — 제목**" 줄 아래 "- 상황: …", "- 질문: …" 목록이 붙는 형식: 굵은 제목마다 한 항목(목록 줄은 fields)
  const HEAD = /^\s*\*\*(.+?)\*\*\s*$/;
  if (sec.lines.filter((l) => HEAD.test(l)).length >= 1 && sec.lines.some((l) => /^\s*[-*]\s+\S/.test(l))) {
    const out = []; let cur = null;
    for (const raw of sec.lines) {
      const h = raw.match(HEAD);
      if (h) { cur = { label: clean(h[1]), text: '', children: [], fields: [] }; out.push(cur); continue; }
      if (!cur || !raw.trim() || /^\s*(?:>|※)/.test(raw)) continue;
      const l = clean(raw.replace(/^\s*(?:[-*]|\d+[.)])\s+/, ''));
      const m = l.match(/^([^:：]{1,14})[:：]\s*(.+)$/);
      if (m) cur.fields.push({ label: m[1].trim(), text: m[2].trim() });
      else if (/^\s{2,}/.test(raw) && cur.fields.length) cur.fields[cur.fields.length - 1].text += ' ' + l;
      else cur.text = [cur.text, l].filter(Boolean).join(' ');
    }
    if (out.length) return out.filter((e) => (e.label || e.text || e.fields.length) && !NOTE_RE.test(e.label + ' ' + e.text));
  }
  if (!listOf(sec).length) {
    // 목록이 없으면 빈 줄로 나뉜 묶음마다 한 항목: 첫 줄이 **굵은 제목**이면 label, "머리말: 글" 줄은 fields
    const blocks = []; let cur = [];
    for (const l of sec.lines) { if (!l.trim()) { if (cur.length) blocks.push(cur); cur = []; } else if (!/^\s*(?:>|※)/.test(l)) cur.push(l.trim()); }
    if (cur.length) blocks.push(cur);
    return blocks.map((b) => {
      const head = b[0].match(/^\*\*(.+?)\*\*\s*$/);
      const rest = head ? b.slice(1) : b;
      const fields = [], prose = [];
      for (const l of rest) { const m = clean(l).match(/^([^:：]{1,14})[:：]\s*(.+)$/); if (m) fields.push({ label: m[1].trim(), text: m[2].trim() }); else prose.push(clean(l)); }
      return { label: head ? clean(head[1]) : '', text: prose.join(' '), children: [], fields };
    }).filter((e) => (e.label || e.text || e.fields.length) && !NOTE_RE.test(e.label + ' ' + e.text));
  }
  return listOf(sec).map((it) => {
    // "본문 → 의미" 표기는 의미 칸으로 나눈다
    const [main, ...means] = it.text.split(/\s+→\s+/);
    const fields = it.children.map((c) => { c = c.replace(/^→\s*/, ''); const m = c.match(/^([^:：]{1,14})[:：]\s*(.+)$/); return m ? { label: m[1].trim(), text: m[2].trim() } : { label: '', text: c }; });
    // "→ **질문**: …"처럼 화살표 뒤에 머리말이 있으면 그 머리말을 쓴다
    means.reverse().forEach((m) => { const mm = clean(m).match(/^([^:：]{1,14})[:：]\s*(.+)$/); fields.unshift(mm ? { label: mm[1].trim(), text: mm[2].trim() } : { label: '의미', text: m }); });
    return { label: it.label, text: main, children: [], fields };
  });
}
const field = (e, re) => { const f = (e.fields || []).find((x) => re.test(x.label)); return f ? f.text : ''; };
const allText = (e) => [e.text, ...(e.children || []), ...(e.fields || []).map((f) => (f.label ? f.label + ': ' : '') + f.text)].filter(Boolean).join(' ');
function noteOf(e) {
  return '- ' + (e.label ? e.label + ': ' : '') + [e.text, ...(e.children || [])].filter(Boolean).join(' / ') +
    ((e.fields || []).length ? (e.text ? ' / ' : '') + e.fields.map((f) => (f.label ? f.label + ': ' : '') + f.text).join(' / ') : '');
}
const notesOf = (list) => list.map(noteOf).join('\n');
const MAIN_FIELD = /무슨 일|내용|경과|전개|상황|설명|장면 설명|사실/;
function sayEntry(e, lead) {
  const parts = [];
  if (e.label) parts.push((lead ? lead + ' ' : '') + speakLabel(e.label));
  else if (lead) parts.push(lead);
  if (e.text) parts.push(speak(e.text));
  for (const c of e.children || []) parts.push(speak(c));
  for (const f of e.fields || []) parts.push(MAIN_FIELD.test(f.label) || !f.label ? speak(f.text) : speak(f.label + ': ' + f.text));
  return parts.filter(Boolean).join(' ');
}
const sayEntries = (list, ord) => list.map((e, i) => sayEntry(e, ord ? (ORD[i] || (i + 1) + '번째') + ',' : '')).join(' ');
/** 슬라이드 항목(짧게) */
function slideItem(e, max = 140) {
  const o = { text: short(e.text || (e.fields || []).map((f) => f.text).find(Boolean) || '', max) };
  if (e.label) o.label = e.label;
  const subs = [...(e.children || []), ...(e.text ? (e.fields || []) : (e.fields || []).slice(1)).map((f) => (f.label ? f.label + ': ' : '') + f.text)];
  if (subs.length) o.sub = subs.slice(0, 3).map((c) => short(c, 100));
  return o;
}
function chunk(arr, n) {
  n = Math.max(1, Math.min(n, arr.length));
  const out = []; let k = 0;
  for (let i = 0; i < n; i++) { const size = Math.floor(arr.length / n) + (i < arr.length % n ? 1 : 0); out.push(arr.slice(k, k + size)); k += size; }
  return out.filter((c) => c.length);
}
const chunkBy = (arr, size) => chunk(arr, Math.ceil(arr.length / size));
const stripStep = (h) => clean(h).replace(/^(?:\d+\s*(?:단계|\.|\))|[①-⑳])\s*(?:[—–:\-·.]\s*)?/, '').trim();
const cleanCell = (c) => clean(String(c).replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1').replace(/<br\s*\/?>/gi, ' '));

// ---------- 그림
function loadImages(id, seen = new Set()) {
  if (seen.has(id)) return [];
  seen.add(id);
  const dir = path.join(SITE, 'img/research', id);
  const man = readManifest(dir);
  // {ref: '<id>'} 항목: 다른 자료(예: 관련 전투)의 그림을 함께 쓴다
  const refd = manifestRefs(dir).flatMap((r) => loadImages(r, seen));
  return [...man.map((m) => {
    const f = path.join(dir, m.file);
    const dim = fs.existsSync(f) ? imageSize(f) : null;
    if (!dim) return null;
    const author = clean(String(m.author || '').split('\n').filter((l) => !/derivative work/i.test(l))[0] || '').replace(/\s*\((?:talk|토론)\)\s*/gi, '').replace(/^[^:]{1,60}\.(?:svg|png|jpe?g):\s*/i, '');
    const desc = clean(captionText(m));
    let cap = desc ? short(desc, 70).replace(/\s*[—–]\s*당시 사진이 없는.*$/, '') : clean(m.title || '').replace(/\.(jpe?g|png|svg|tiff?)$/i, '');
    if (cap.length > 80) cap = cap.slice(0, 78).replace(/\s+\S*$/, '') + '…';
    // 사건 현장 사진이 아닌 '관련 사진'(같은 시기·지역·부대·장비): manifest 설명을 그대로 쓰되 앞에 표시한다
    if (isRelated(m)) cap = '관련 사진: ' + cap;
    return {
      kind: String(m.kind || 'photo'), title: clean(m.title || m.file), desc, author: author.length > 50 ? author.slice(0, 48) + '…' : author,
      license: shortLicense(m.license), url: m.source_url || '', date: m.date || '',
      image: { src: `img/research/${id}/${m.file}`, width: dim.width, height: dim.height, alt: desc || clean(m.title || ''), caption: cap, credit: [author && (author.length > 40 ? author.slice(0, 38) + '…' : author), shortLicense(m.license)].filter(Boolean).join(' · '), kind: String(m.kind || 'photo') }
    };
  }).filter(Boolean), ...refd];
}
function loadGenerated(id) {
  const f = path.join(SITE, 'img/generated', id + '.json');
  if (!fs.existsSync(f)) return {};
  try {
    const g = JSON.parse(fs.readFileSync(f, 'utf8'));
    for (const k of ['map', 'timeline', 'forces']) if (g[k] && !fs.existsSync(path.join(SITE, g[k].file))) delete g[k];
    return g;
  } catch { return {}; }
}
const genImage = (g, kind) => ({ src: g.file, width: g.width, height: g.height, alt: g.caption, caption: g.caption, credit: g.credit, kind });

// ---------- 전술지도·그래픽
// 전술지도: npm run maps → site/img/maps/<id>/maps.json(단계별 그림·steps·출처·등급). 전투 덱의 상세 전개 장 중 단계 번호(steps)가 겹치는 장에 넣는다.
// 그래픽: npm run graphics → site/img/graphics/<id>/manifest.json(slot: stage | case-1 | case-2 | intro | quote | lesson | quiz | discussion).
// 둘 다 없는 자료의 덱은 이 코드가 아무것도 바꾸지 않는다.
const RENDER = createRequire(import.meta.url)('../site/js/deck-render.js');
function loadMaps(id) {
  const f = path.join(SITE, 'img/maps', id, 'maps.json');
  if (!fs.existsSync(f)) return null;
  try {
    const m = JSON.parse(fs.readFileSync(f, 'utf8'));
    m.stages = (m.stages || []).filter((st) => st.file && fs.existsSync(path.join(SITE, st.file)));
    return m.stages.length ? m : null;
  } catch { return null; }
}
const shortTitle = (t, n = 34) => { const x = clean(String(t || '')).replace(/\s*[(（][^)）]*[)）]?/g, '').replace(/\s+/g, ' ').trim(); return x.length > n ? x.slice(0, n - 1).replace(/[\s,·]+$/, '') + '…' : x; };
const mapSources = (m, st) => { const u = (m.sources || []).filter((x) => (st.sources || []).includes(x.id)); return u.length ? u : m.sources || []; };
/** 지도 단계 → slide.image(설명 = 지도 caption, 출처 줄 = 등급·근거·바탕 고도) */
function mapImage(m, st) {
  const used = mapSources(m, st);
  const by = used.length ? shortTitle(used[0].title) + (used.length > 1 ? ` 외 ${used.length - 1}건` : '') : '';
  return {
    src: st.file, width: st.width, height: st.height,
    alt: stripTraces(`${m.title} ${st.n}단계 — ${st.title}. ${st.caption}`),
    caption: stripTraces(st.title ? `${m.tierLabel} ${st.n}단계 — ${st.title}` : m.tierLabel),
    credit: [`${m.tierLabel}(자료로 그림)`, by && (m.tier === 'C' ? '근거: ' : '원본: ') + by, '고도: Mapzen Terrain Tiles'].filter(Boolean).join(' · '),
    kind: 'tactical-map'
  };
}
function mapNotes(m, st) {
  return [
    `[전술지도] ${m.tierLabel}(${m.tier}등급) ${st.n}/${m.stages.length}단계 — ${st.title}${st.when ? ` (${st.when})` : ''}${st.zoom ? ' · 확대 범위' : ''}`,
    st.caption && `지도 설명: ${st.caption}`,
    `근거: ${mapSources(m, st).map((x) => `${x.title}${x.license ? ` (${x.license})` : ''}`).join(' / ')}`,
    m.approximation ? `근사: ${m.approximation}` : m.tierNote ? `등급 설명: ${m.tierNote}` : '',
    `바탕 ${((m.base && m.base.credit) || '고도: Mapzen Terrain Tiles').replace(/^고도:\s*/, '고도: ')}${m.base && m.base.contourInterval ? ` · 등고선 ${m.base.contourInterval}m 간격` : ''}`
  ].filter(Boolean).join('\n');
}
/** basis의 "'상세 전개' 4·5·6" → [4, 5, 6] */
function basisSteps(basis) {
  const out = new Set();
  for (const b of Array.isArray(basis) ? basis : []) {
    const m = String(b).match(/상세 전개['’]?\s*([\d·,\s~\-–]+)/);
    if (!m) continue;
    for (const part of m[1].split(/[·,\s]+/).filter(Boolean)) {
      const r = part.split(/[~\-–]/).map(Number);
      if (r.length === 2 && r.every(Number.isFinite)) for (let k = r[0]; k <= r[1]; k++) out.add(k);
      else if (Number.isFinite(r[0])) out.add(r[0]);
    }
  }
  return [...out].sort((a, b) => a - b);
}
const GFX_KIND = { diagram: '개념도', illustration: '가상 상황 그림', card: '인용 카드', icon: '아이콘' };
function loadGraphics(id) {
  const dir = path.join(SITE, 'img/graphics', id);
  let man;
  try { man = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')); } catch { return []; }
  return (Array.isArray(man) ? man : []).map((m) => {
    const file = m && m.file ? path.basename(m.file) : '';
    const dim = file && fs.existsSync(path.join(dir, file)) ? imageSize(path.join(dir, file)) : null;
    if (!dim || m.kind === 'icon') return null;
    const title = clean(m.title || file);
    const kind = String(m.kind || 'diagram');
    let cap = kind === 'illustration' ? '가상 상황 그림 — ' + title.replace(/^사례 토의\s*\d+\s*[—–:-]\s*/, '') : title;
    if (cap.length > 80) cap = cap.slice(0, 78).replace(/\s+\S*$/, '') + '…';
    const author = clean(m.author || '');
    return {
      slot: String(m.slot || ''), kind, title, desc: clean(m.description || ''), author, license: shortLicense(m.license), steps: basisSteps(m.basis),
      image: { src: `img/graphics/${id}/${file}`, width: dim.width, height: dim.height, alt: clean(m.description || title), caption: cap, credit: [author, shortLicense(m.license)].filter(Boolean).join(' · '), kind: 'graphic' }
    };
  }).filter(Boolean);
}
/** 글을 견주기 위해 띄어쓰기·문장부호를 뺀다 */
const squash = (t) => String(t || '').replace(/[\s.,·:;!?'"“”‘’()（）「」『』—–\-]/g, '');
/** 글 위주 장(lesson 등)에 오른쪽 그림을 넣어도 본문이 넘치지 않고 글자가 1pt 넘게 작아지지 않으면 true(deck-render 배치로 잼) */
function asideFits(slide, image) {
  const sizes = (img) => {
    const d = RENDER.normalizeDeck({ title: 'x', slides: [{ ...slide, image: img }] });
    const parts = RENDER.layoutSlide(d, d.slides[0], 0, 1).filter((p) => p.kind === 'text' && /^body/.test(p.ref || ''));
    return { over: parts.some((p) => p.overflow), min: Math.min(...parts.map((p) => p.size)) };
  };
  const a = sizes(image), b = sizes(undefined);
  return !a.over && a.min >= b.min - 1;
}
/** 지도 장 본문이 image-full 아래 설명 줄(최대 18pt → 13pt 이상)에 들어가면 true */
function fitsUnderImage(body) {
  const ps = body.map((it, i) => ({ runs: [{ text: (it.label ? it.label + '  ' : '') + (it.text || '') }], spaceBefore: i ? 4 : 0 }));
  if (!ps.length) return true;
  const capH = Math.min(1.1, 0.42 + 0.3 * (ps.length - 1));
  const f = RENDER.fitSize(ps, RENDER.W - 1.2, capH, 18, 10);
  return !f.overflow && f.size >= 13;
}
/**
 * 그래픽 slot을 장에 넣는다(상세 전개 stage는 expandedBattle에서 넣고, 자리가 없던 개념도는 '결정적 순간 분석' 장에).
 *  intro → 도입 질문 장을 image-side로 · quote → 같은 글을 담은 '남긴 말'·'결정적 장면' 장(카드가 인용문을 대신함)
 *  case-1·case-2 → n번째 사례 토의 장 · lesson·quiz·discussion → 그 장(장 모양은 그대로, deck-render가 오른쪽에 그림)
 * 넣지 못한 그림은 GFX_UNUSED에 적어 보고한다.
 */
const GFX_UNUSED = [];
const MAP_UNUSED = [];
function applyGraphicSlots(deckId, slides, gfx, leftover) {
  const free = (sl) => sl && !(sl.image && sl.image.src);
  const addNote = (sl, g) => { sl.notes = (sl.notes ? sl.notes + '\n' : '') + `[그래픽 — ${GFX_KIND[g.kind] || g.kind}] ${g.title}${g.desc ? ': ' + g.desc : ''} (${g.image.credit})`; };
  for (const g of gfx) {
    if (g.slot === 'stage' && !leftover.includes(g)) continue;
    let sl = null;
    if (g.slot === 'stage') sl = slides.find((x) => x.role === 'decisive' && x.layout === 'lesson' && free(x));
    else if (g.slot === 'intro') sl = slides.find((x) => x.role === 'intro' && free(x));
    else if (/^case-\d+$/.test(g.slot)) sl = slides.filter((x) => x.role === 'case')[+g.slot.slice(5) - 1];
    else if (/^(lesson|quiz|discussion)$/.test(g.slot)) sl = slides.find((x) => x.role === g.slot && free(x));
    else if (g.slot === 'quote') {
      const card = squash(g.title + ' ' + g.desc);
      sl = slides.find((x) => /^(quote|decisive-quote)$/.test(x.role) && free(x) && (x.body || [])[0] && squash(x.body[0].text).length >= 6 && card.includes(squash(x.body[0].text)));
    }
    if (!free(sl)) { GFX_UNUSED.push(`${deckId}: ${g.image.src} (slot ${g.slot || '없음'})`); continue; }
    if (g.slot === 'intro') sl.layout = 'image-side';
    if (g.slot === 'quote') {
      // 카드가 인용문(과 원문)을 담고 있으므로 장 글에서는 뺀다. 남는 글(다른 인용 등)이 있으면 옆에, 없으면 카드를 크게
      const card = squash(g.title + ' ' + g.desc);
      const rest = (sl.body || []).slice(1).filter((it) => !(it.label === '원문' && card.includes(squash(it.text))));
      sl.body = rest;
      sl.layout = rest.length ? 'image-side' : 'image-full';
    }
    sl.image = { ...g.image };
    addNote(sl, g);
  }
}

// ---------- 확장판 만들기
function buildExpanded(ctx) {
  // 장 수가 넘치면 선택 장부터 줄인다
  const knobs = { chart: true, quote: true, weapons2: true, era2: true, lesson2: true, persons: 3, quiz: 3, stages: 10, sources2: true, scenes: 3, history: 3, photos: 3 };
  const reducers = [
    () => knobs.chart && !(knobs.chart = false), () => knobs.quote && !(knobs.quote = false), () => knobs.weapons2 && !(knobs.weapons2 = false),
    () => knobs.photos > 1 && !!knobs.photos--, () => knobs.era2 && !(knobs.era2 = false), () => knobs.lesson2 && !(knobs.lesson2 = false),
    () => knobs.persons > 2 && !!knobs.persons--, () => knobs.quiz > 2 && !!knobs.quiz--, () => knobs.scenes > 2 && !!knobs.scenes--,
    () => knobs.history > 2 && !!knobs.history--, () => knobs.stages > 5 && !!knobs.stages--, () => knobs.sources2 && !(knobs.sources2 = false)
  ];
  let slides;
  for (let guard = 0; guard < 40; guard++) {
    slides = ctx.kind === 'film' ? expandedFilm(ctx, knobs) : expandedBattle(ctx, knobs);
    // 전술지도 전체 화면 장(stage-map)은 장 수에 넣지 않는다(지도가 있어도 다른 내용을 빼지 않게)
    if (slides.filter((x) => x.role !== 'stage-map').length <= MAX_SLIDES) break;
    let reduced = false;
    for (const r of reducers) if (r()) { reduced = true; break; }
    if (!reduced) break;
  }
  return finalizeDeck(slides, ctx, 0.5);
}

function commonHead(ctx, S, objectives) {
  const { title, subtitle, oneLine, q1 } = ctx;
  S('title', 'title', title, [], `${title}. ${subtitle}\n한 줄 요약: ${oneLine}`,
    `안녕하십니까. 오늘 정신전력교육에서는 ${josa(plainTitle(title), '을', '를')} 함께 살펴보겠습니다. ${speak(oneLine)}`,
    ['인사 후 오늘 교육 시간(약 50분)과 진행 순서(배경 → 전개 → 인물 → 교훈 → 토의 → 퀴즈)를 안내']);
  S('objectives', 'objectives', '학습 목표', objectives.map((t) => ({ text: t })), '학습 목표(교육 설계용 문장, 사실 서술 아님)\n' + objectives.map((t, i) => `${i + 1}. ${t}`).join('\n'),
    '오늘 교육을 마치면 여러분이 할 수 있어야 할 것을 먼저 말씀드리겠습니다. ' + objectives.map((t, i) => `${ORD[i] || i + 1 + '번째'}, ${speak(t)}`).join(' '),
    ['목표를 한 줄씩 짚고, 교육 끝 정리에서 다시 확인하겠다고 예고']);
  if (q1) {
    S('intro', 'text', '도입 질문', [{ label: '생각해 봅시다', text: q1 }],
      `도입 질문: ${q1}\n정답을 찾기보다 생각을 끌어내는 질문이다. 교육 마지막 '정리'에서 다시 묻는다.`,
      `본격적으로 들어가기 전에 질문 하나 드리겠습니다. ${speak(q1)} 정답을 찾기보다 떠오르는 생각을 편하게 말해 보십시오.`,
      ['질문을 천천히 두 번 읽기', '2~3명에게 30초씩 답변 듣기', '답을 정리하지 말고 교육 끝에 다시 묻겠다고 예고']);
  }
}

function commonTail(ctx, S, knobs, extra) {
  const { secs, discussion, q1, oneLine, tags, sources, sourceNote, papers, paperNote, rel, hasCheck } = ctx;
  // 사례 토의
  // 퀴즈처럼 보이는 항목(보기 ①·정답)은 사례에서 뺀다
  const cases = entriesOf(secs['사례 토의']).filter((c) => !(/①/.test(allText(c)) && /정답/.test(allText(c)))).slice(0, 3);
  cases.forEach((c, i) => {
    const sit = field(c, /상황|배경|사례/) || c.text;
    // "토의: ① … ② …"처럼 한 줄에 여러 질문이면 나눈다
    const qs = (c.fields || []).filter((f) => /질문|과제|물음|토의/.test(f.label)).flatMap((f) => f.text.split(/\s*[①-⑩]\s*/).map((x) => x.trim()).filter(Boolean));
    const others = (c.fields || []).filter((f) => !/상황|배경|사례|질문|과제|물음|토의/.test(f.label));
    // 사례의 상황은 첫 문장만 자르면 토의 조건이 빠지므로 전체를 싣는다(길면 글자 크기가 줄어든다)
    const body = [{ label: '상황', text: clean(sit), ...(others.length ? { sub: others.map((f) => short((f.label ? f.label + ': ' : '') + f.text, 100)) } : {}) }, ...qs.map((q) => ({ text: clean(q) }))];
    const name = /^(상황|사례|과제)$/.test(c.label) ? '' : stripStep(c.label.replace(/^(?:사례|과제)\s*\d+\s*[—–:\-·.]?\s*/, '')) || '';
    if (!sit && !qs.length) return;
    S('case', 'case', `사례 토의 ${i + 1}${name ? ' · ' + name : ''}`, body, noteOf(c),
      `분임 토의 과제${cases.length > 1 ? ' ' + (i + 1) : ''}입니다. 상황을 먼저 보겠습니다. ${speak(sit)} ` + qs.map((q, k) => `${ORD_N[k] || k + 1 + '번째'} 질문입니다. ${speak(q)}`).join(' ') + ' 조별로 5분 동안 이야기를 나누고 결론을 한 문장으로 정리해 주십시오.',
      ['4~5명씩 조 편성', '상황을 읽고 1분 개인 생각 → 4분 조 토의', '조별 1명이 결론 한 문장 발표', '정답을 정하기보다 판단 근거를 묻기']);
  });
  if (discussion.length) {
    S('discussion', 'discussion', '토의 질문', discussion.map((x) => ({ text: x.label ? x.label + ' ' + x.text : x.text })), fullNotes(discussion),
      '이제 전체 토의 질문입니다. ' + discussion.map((x, i) => `${ORD_N[i] || (i + 1) + '번째'} 질문입니다. ${speak(x.text)}`).join(' ') + ' 자유롭게 손을 들고 말씀해 주십시오.',
      ['질문별 3~4분', '발언을 연결해 정리', '정답을 주기보다 근거를 묻기']);
  }
  const quiz = ctx.quiz || quizItems(secs['퀴즈']);
  if (quiz.length) {
    const n = quiz.length <= 4 ? 1 : quiz.length <= 8 ? 2 : knobs.quiz;
    const parts = chunk(quiz, n);
    let off = 0;
    parts.forEach((part, pi) => {
      const o = off; off += part.length;
      S('quiz', 'quiz', parts.length > 1 ? `퀴즈 (${pi + 1}/${parts.length})` : '퀴즈', part, part.map((q, i) => `${o + i + 1}. ${q.text} → 정답 ${q.answer || '(자료에 없음)'}`).join('\n'),
        (pi === 0 ? '배운 내용을 퀴즈로 확인해 보겠습니다. 문제마다 답을 아는 사람은 손을 들어 주십시오. ' : '퀴즈를 이어 가겠습니다. ') + part.map((q, i) => speakQuiz(q, o + i)).join(' '),
        ['문항마다 손을 들어 답하게 하기', ...part.map((q, i) => `정답 공개 ${o + i + 1}번: ${q.answer || '-'}`)]);
    });
  }
  if (extra && extra.beforeSummary) extra.beforeSummary();
  S('summary', 'text', '정리', [{ label: '오늘의 핵심', text: short(oneLine, 150) }, { label: '해시태그', text: tags.join(' ') }],
    `한 줄 요약: ${oneLine}\n해시태그: ${tags.join(' ')}`,
    `오늘 교육을 정리하겠습니다. ${speak(oneLine)}` + (q1 ? ` 처음에 드린 질문을 다시 떠올려 보십시오. ${speak(q1)} 교육을 듣고 생각이 어떻게 바뀌었는지 한두 사람이 말해 주십시오.` : ''),
    ['학습 목표를 다시 짚고 확인', '교훈 한 가지를 함께 소리 내어 다짐하기']);
  const srcItems = [...sources, ...papers.map((p) => p.slide)];
  // 출처가 아주 길면(가장 작은 글자로도 넘침) 장 수와 상관없이 둘로 나눈다
  const srcChars = srcItems.reduce((n, x) => n + JSON.stringify(x).length, 0);
  const srcParts = srcItems.length > 14 && (knobs.sources2 || srcChars > 3000) ? chunk(srcItems, 2) : [srcItems];
  srcParts.forEach((part, pi) => {
    S('sources', 'sources', (papers.length ? '출처와 참고 논문' : '출처') + (srcParts.length > 1 ? ` (${pi + 1}/${srcParts.length})` : ''), part,
      pi === srcParts.length - 1 ? (sourceNote ? sourceNote + '\n' : '') + (papers.length ? '[참고 논문]\n' + papers.map((p) => p.note).join('\n') + (paperNote ? '\n' + paperNote : '') + '\n' : '') + (hasCheck ? CHECK_NOTE + '\n' : '') + `원본 자료: ${rel}` : '출처 목록(이어짐)',
      pi === 0 ? '오늘 내용은 화면의 자료들을 바탕으로 했습니다.' + (papers.length ? ` 공개 자료와 함께 학술 논문 ${papers.length}편도 참고했습니다.` : '') : '출처 목록이 이어집니다.',
      ['출처는 자료집·대시보드에서 다시 볼 수 있다고 안내']);
  });
}

/** 장에 실제로 쓴 그림(장 순서) → '이미지 출처' 장. extra: { maps, gfx } (전술지도·그래픽이 있는 자료만) */
function creditsSlide(S, slides, pool, extra = {}) {
  const info = new Map(pool.all.map((x) => [x.image.src, x]));
  const gen = new Map(pool.used.filter((u) => u.generated).map((u) => [u.image.src, u]));
  const gfx = new Map((extra.gfx || []).map((g) => [g.image.src, g]));
  const m = extra.maps;
  const seen = new Set();
  const items = [];
  const decode = (u) => { try { return decodeURI(u); } catch { return u; } };
  const mapSlides = m ? slides.filter((sl) => sl.image && m.stages.some((st) => st.file === sl.image.src)) : [];
  let mapSrcs = [];
  for (const sl of slides) {
    const src = sl.image && sl.image.src;
    if (!src || seen.has(src)) continue;
    seen.add(src);
    // 전술지도: 단계 그림을 한 줄로 묶고, 근거 자료와 바탕 고도 자료를 따로 적는다
    if (mapSlides.includes(sl)) {
      if (!mapSrcs.length) {
        const used = new Set(mapSlides.flatMap((x) => (m.stages.find((st) => st.file === x.image.src) || {}).sources || []));
        mapSrcs = (m.sources || []).filter((x) => used.has(x.id));
        if (!mapSrcs.length) mapSrcs = m.sources || [];
        const list = mapSrcs.slice(0, 5).map((x) => shortTitle(x.title, 40) + (x.license ? `(${shortLicense(x.license)})` : '')).join('; ') + (mapSrcs.length > 5 ? ` 외 ${mapSrcs.length - 5}건(전체는 노트)` : '');
        items.push({ label: `${stripTraces(m.title)} — 단계 지도 ${mapSlides.length}장(${m.tierLabel})`, text: `research/maps 지도 데이터로 코드가 그림 · ${m.tier === 'C' ? '근거' : '원본'}: ${stripTraces(list)}` });
        items.push({ label: '전술지도 바탕 고도', text: `Mapzen Terrain Tiles(AWS Open Data, SRTM 등 퍼블릭 도메인 자료 기반) · ${(m.base && m.base.url) || 'https://registry.opendata.aws/terrain-tiles/'}` });
      }
      continue;
    }
    const gx = gfx.get(src);
    if (gx) { items.push({ label: gx.image.caption, text: [gx.author, gx.license, '자체 제작 그래픽(SVG)'].filter(Boolean).join(' · ') }); continue; }
    const g = gen.get(src);
    // 좌표 근거에 적힌 research 경로는 자료 이름으로 바꿔 쓴다
    if (g) { items.push({ label: g.image.caption, text: refToTitle(g.credit) }); continue; }
    const u = info.get(src);
    if (!u) continue;
    items.push({ label: u.image.caption || u.title, text: [u.title !== u.image.caption ? '원본: ' + u.title : '', u.author, u.license, decode(u.url)].filter(Boolean).join(' · ') });
  }
  if (!items.length) return;
  const parts = items.length > 10 ? chunk(items, 2) : [items];
  // 전술지도·그래픽을 쓴 덱만 설명을 더한다(그 밖의 덱은 예전과 같은 글)
  const usedGfx = slides.some((sl) => sl.image && gfx.has(sl.image.src));
  const more = (mapSlides.length ? `\n전술지도: ${m.tierLabel}(${m.tier}등급) — ${m.tierNote || m.approximation || ''}\n[전술지도 근거 전체]\n` + mapSrcs.map((x) => `- ${x.title}${x.license ? ` · ${x.license}` : ''}${x.url ? ` · ${x.url}` : ''}`).join('\n') + `\n바탕 ${((m.base && m.base.credit) || '').replace(/^고도:\s*/, '고도: ')} · ${(m.base && m.base.attribution) || ''}` : '') +
    (usedGfx ? '\n개념도·상황 그림·인용 카드는 자료 제작팀이 연구 자료의 사실로 그린 자체 제작 그래픽이다(research/graphics/<id>/manifest.json의 basis).' : '');
  const sayMore = (mapSlides.length ? ' 전술지도는 기록을 바탕으로 그린 근사 그림입니다.' : '') + (usedGfx ? ' 개념도와 상황 그림은 자료 제작팀이 직접 그렸습니다.' : '');
  parts.forEach((part, i) => S('credits', 'credits', '이미지 출처' + (parts.length > 1 ? ` (${i + 1}/${parts.length})` : ''), part,
    '이미지 출처(제목 · 저작자 · 라이선스 · 원본 주소)\n' + part.map((x) => `- ${x.label}: ${x.text}`).join('\n') + '\n사진은 퍼블릭 도메인·CC·공공누리 제1유형만 썼다(research/images/<id>/manifest.json). 위치도·연표·막대 도표는 연구 자료의 사실로 코드가 그렸다.' + (i === parts.length - 1 ? more : ''),
    i === 0 ? '오늘 화면에 쓴 사진과 도표의 출처입니다. 사진은 저작권이 허용된 자료만 썼고, 지도와 도표는 연구 자료의 수치로 그렸습니다.' + sayMore : '그림 출처가 이어집니다.',
    ['교관 참고용 장: 읽지 않고 넘어가도 됨']));
}

function makeS(slides) {
  return (role, layout, t, body, notes, say, cues, extra = {}) => {
    slides.push({ role, layout, title: t, body, notes, origin: 'research', _say: say, _cues: cues, _w: W2[role] != null ? W2[role] : 2, _dropped: DROPPED.splice(0), ...extra });
  };
}

/** 사진 고르기 도우미: 종류·이름으로 꺼내 쓰고, 쓴 것은 used에 기록 */
function imagePool(images) {
  const left = images.slice();
  const used = [];
  const take = (pred) => { const i = left.findIndex(pred); if (i < 0) return null; const [x] = left.splice(i, 1); used.push(x); return x; };
  return {
    left, used, all: images,
    byKind: (re) => take((x) => re.test(x.kind)),
    byName: (names) => take((x) => x.kind !== 'map' && names.some((n) => n.length >= 2 && (x.title + ' ' + x.desc).includes(n))),
    any: (re) => take((x) => !re || re.test(x.kind)),
    giveBack: (x) => { const i = used.indexOf(x); if (i >= 0) used.splice(i, 1); left.push(x); },
    useGenerated: (g, kind) => { const img = genImage(g, kind); used.push({ generated: true, image: img, credit: g.creditFull || g.credit }); return img; }
  };
}

const MON = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };
/** 그림의 촬영 날짜(년·월·일이 다 있을 때만) → 비교용 수(년*400+월*31+일) */
function imageDayKey(p) {
  for (const t of [String(p.date || ''), String(p.desc || '')]) {
    let m = t.match(/(\d{4})-(\d{2})-(\d{2})/);
    if (m) return +m[1] * 400 + +m[2] * 31 + +m[3];
    m = t.match(/(\d{1,2})\s+(January|February|March|April|May|June|July|August|September|October|November|December),?\s+(\d{4})/i);
    if (m) return +m[3] * 400 + MON[m[2].toLowerCase()] * 31 + +m[1];
    m = t.match(/(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일/);
    if (m) return +m[1] * 400 + +m[2] * 31 + +m[3];
  }
  // 달까지만 있으면 그 달 15일로 본다(“1942년 12월”, “August 1942”, “1942-12”)
  for (const t of [String(p.date || ''), String(p.desc || '')]) {
    let m = t.match(/(\d{4})-(\d{2})(?!-?\d)/);
    if (m && +m[2] <= 12) return +m[1] * 400 + +m[2] * 31 + 15;
    m = t.match(/(January|February|March|April|May|June|July|August|September|October|November|December),?\s+(\d{4})/i);
    if (m) return +m[2] * 400 + MON[m[1].toLowerCase()] * 31 + 15;
    m = t.match(/(\d{4})년\s*(\d{1,2})월(?!\s*\d)/);
    if (m) return +m[1] * 400 + +m[2] * 31 + 15;
  }
  return null;
}
/** 단계 글의 첫 날짜("9월 15일", "1950년 9월 15일", "1950-09-15") → 같은 비교용 수(년이 없으면 전투 시작 해) */
function stageDayKey(text, year) {
  if (!Number.isFinite(year)) return null;
  const t = String(text);
  let m = t.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (m) return +m[1] * 400 + +m[2] * 31 + +m[3];
  m = t.match(/(?:(\d{4})년\s*)?(\d{1,2})월\s*(\d{1,2})(?:\s*[~～\-–]\s*\d{1,2})?일/);
  if (m) return (m[1] ? +m[1] : year) * 400 + +m[2] * 31 + +m[3];
  m = t.match(/(?:(\d{4})년\s*)?(\d{1,2})월(?!\s*\d)/);
  if (m) return (m[1] ? +m[1] : year) * 400 + +m[2] * 31 + 1;
  return null;
}

function expandedBattle(ctx, knobs) {
  const { fm, secs, title, lessons, learn } = ctx;
  const slides = [];
  const S = makeS(slides);
  const gen = loadGenerated(fm.id);
  const pool = imagePool(loadImages(fm.id));
  const maps = loadMaps(fm.id);
  const displaced = [];   // 개념도에 자리를 내준 전개 장 사진
  const gfx = loadGraphics(fm.id);
  const gfxLeft = [];
  const steps = entriesOf(secs['상세 전개']).length ? entriesOf(secs['상세 전개']) : entriesOf(secs['전개']);
  const persons = entriesOf(secs['인물 열전']).length ? entriesOf(secs['인물 열전']) : entriesOf(secs['인물 이야기']);
  const decisive = itemsOf(secs['결정적 순간 분석']);
  const lessonHeads = lessons.map((l) => clean(l.label || '').split(/\s+[—–]\s+/)[0]).filter(Boolean);
  const objectives = [
    `${plainTitle(title)}의 시대 배경과 전개 과정을 설명할 수 있다.`,
    (decisive.length || persons.length) && '승패를 가른 결정적 요인과 인물의 선택을 말할 수 있다.',
    lessons.length && `정신전력 교훈${lessonHeads.length ? `(${lessonHeads.slice(0, 3).join('·')})` : ''}을 우리 부대 생활과 연결할 수 있다.`,
    secHas(secs['사례 토의']) && '사례 토의로 비슷한 상황에서 내가 할 행동을 정할 수 있다.'
  ].filter(Boolean);
  commonHead(ctx, S, objectives);

  // 그림 미리 배정(종류·이름 기준)
  const personImg = persons.map((p) => {
    const names = [...p.label.split(/[·,，/]/).map((x) => x.replace(/\s*\([^)]*\)\s*/g, '')), ...[...p.label.matchAll(/\(([^)]+)\)/g)].map((m) => m[1]).filter((x) => !/[\u3400-\u9fff]/.test(x))]
      .map((x) => clean(x)).filter((x) => x.length >= 2);
    return pool.byName(names);
  });
  const memoryImg = secHas(secs['기억과 기념']) ? pool.byKind(/memorial/) : null;
  const weaponImg = secHas(secs['주요 무기와 장비']) ? pool.byKind(/artifact|weapon/) : null;
  const strategyImg = secHas(secs['전략적 상황']) ? pool.byKind(/^map$/) : null;

  // 시대 배경
  const era = itemsOf(secs['시대 배경']);
  if (era.length) {
    const parts = era.length >= 4 && knobs.era2 ? chunk(era, 2) : [era];
    parts.forEach((part, pi) => S('era', 'bullets', parts.length > 1 ? `시대 배경 (${pi + 1}/2)` : '시대 배경', part.map((x) => slideItem(x, 150)), notesOf(part),
      (pi === 0 ? '먼저 이 전투가 일어난 시대부터 보겠습니다. ' : '시대 배경을 이어서 보겠습니다. ') + sayEntries(part),
      ['핵심 한두 줄만 짚기', pi === 0 ? '“이 시대에 군인이었다면 무엇이 가장 두려웠을까?” 짧게 묻기' : '연표 위치를 손으로 가리키며 설명']));
  } else {
    const bg = listOf(secs['배경']);
    if (bg.length) S('era', 'bullets', '배경', bg.map((x) => toItem(x)), fullNotes(bg), '배경부터 보겠습니다. ' + sayList(bg), ['배경을 다 읽지 말고 핵심 한두 줄만 짚기']);
  }
  // 전략적 상황
  const strat = itemsOf(secs['전략적 상황']);
  if (strat.length) {
    const subs = Object.keys(secs['전략적 상황'].subs);
    const say = '양측이 무엇을 노렸는지, 전략적 상황을 보겠습니다. ' + sayEntries(strat);
    const cues = ['양측의 목표를 한 문장씩 대비해 말하기', '“상대의 의도를 읽는 것이 왜 중요한가?” 묻기'];
    if (strategyImg) S('strategy', 'image-side', '전략적 상황', strat.map((x) => slideItem(x, 120)), notesOf(strat), say, cues, { image: strategyImg.image });
    else if (subs.length === 2 && strat.length === 2) S('strategy', 'two-column', '전략적 상황', strat.map((x) => ({ label: x.label, text: short(x.text, 110), sub: (x.fields || []).map((f) => short((f.label ? f.label + ': ' : '') + f.text, 100)) })), notesOf(strat), say, cues);
    else S('strategy', 'bullets', '전략적 상황', strat.map((x) => slideItem(x, 130)), notesOf(strat), say, cues);
  }
  // 양측 전력 비교(표) + 막대 도표
  const fsec = secs['양측 전력 비교'];
  const table = fsec ? parseTable([...fsec.lines, ...Object.values(fsec.subs).flat()]) : null;
  if (table && table.rows.length) {
    const cols = table.header.map(cleanCell);
    const rows = table.rows.map((r) => r.map(cleanCell));
    const after = paragraphs([...table.before, ...table.after]).map((t) => ({ text: short(t, 140) })).slice(0, 2);
    const tnotes = '[양측 전력 비교]\n' + [cols.join(' | '), ...rows.map((r) => r.join(' | '))].join('\n') + (after.length ? '\n' + paragraphs([...table.before, ...table.after]).join('\n') : '');
    const sayRows = rows.map((r) => speak(`${r[0]}: ` + r.slice(1).map((c, i) => `${cols[i + 1] || ''} ${c}`.trim()).join(', ') + '.')).join(' ');
    S('forces', 'table', '양측 전력 비교', after, tnotes, '양측의 전력을 표로 비교해 보겠습니다. ' + sayRows,
      ['수치는 출처마다 다를 수 있음을 짚기'], { table: { columns: cols, rows } });
  } else {
    const forces = itemsOf(fsec).length ? itemsOf(fsec) : itemsOf(secs['참전 세력과 지휘관']);
    if (forces.length) S('forces', forces.length === 2 && forces.every((f) => f.label) ? 'two-column' : 'bullets', fsec ? '양측 전력 비교' : '참전 세력과 지휘관',
      forces.map((x) => slideItem(x, 120)), notesOf(forces), '양측의 전력과 지휘관을 보겠습니다. ' + sayEntries(forces.map((x) => ({ ...x, label: x.label && x.label + ' 측' }))),
      ['수치는 자료마다 다를 수 있음을 짚기']);
  }
  if (gen.forces && knobs.chart) {
    const img = pool.useGenerated(gen.forces, 'generated-chart');
    S('forces-chart', 'chart', '전력 비교 도표', [{ text: '막대 길이는 항목마다 따로 잰 것입니다. 옅은 점선 막대는 출처마다 다른 값(범위)입니다.' }],
      '[막대 도표 수치]\n' + gen.forces.metrics.map((m) => `- ${m.name}(${m.unit}): ` + m.values.map((v, i) => `${gen.forces.sides[i]} ${v}`).join(' / ')).join('\n'),
      '같은 수치를 막대로 보면 차이가 한눈에 들어옵니다. ' + gen.forces.metrics.map((m) => speak(`${m.name}은 ` + m.values.map((v, i) => `${gen.forces.sides[i]} ${v}`).join(', ') + '.')).join(' '),
      ['막대 차이를 손으로 가리키며 “이 차이를 어떻게 극복했을까?” 묻기'], { image: img });
  }
  // 지형과 기상 + 위치도
  const terrain = itemsOf(secs['지형과 기상']);
  if (gen.map) {
    const img = pool.useGenerated(gen.map, 'generated-map');
    const body = terrain.length ? terrain.map((x) => slideItem(x, 110)) : [{ label: '장소', text: shortPlace(fm.place) }, ...(fm.date ? [{ label: '시기', text: humanDate(fm.date) }] : [])];
    S('terrain', 'map', terrain.length ? '지형과 기상' : '전장 위치', body, (terrain.length ? notesOf(terrain) + '\n' : '') + `위치도(개념): ${shortPlace(fm.place)} — frontmatter coords 기준 대표 지점`,
      `지도를 보겠습니다. 표시한 곳이 ${shortPlace(fm.place) || '전장'}입니다. ` + (terrain.length ? sayEntries(terrain) : ''),
      ['지도에서 지점을 가리키며 설명', '지도는 개념도이며 정확한 전장 범위가 아님을 안내'], { image: img });
  } else if (terrain.length) {
    S('terrain', 'bullets', '지형과 기상', terrain.map((x) => slideItem(x, 130)), notesOf(terrain), '전장의 지형과 날씨를 보겠습니다. ' + sayEntries(terrain), ['지형이 전투에 끼친 영향을 한 문장으로 정리']);
  }
  // 주요 무기와 장비
  const weapons = itemsOf(secs['주요 무기와 장비']);
  if (weapons.length) {
    const parts = weapons.length >= 3 && knobs.weapons2 ? chunk(weapons, 2) : [weapons];
    parts.forEach((part, pi) => {
      const ttl = parts.length > 1 ? `주요 무기와 장비 (${pi + 1}/2)` : '주요 무기와 장비';
      const say = (pi === 0 ? '이 전투에 쓰인 주요 무기와 장비입니다. ' : '무기와 장비를 이어서 보겠습니다. ') + sayEntries(part);
      if (pi === 0 && weaponImg) S('weapons', 'image-side', ttl, part.map((x) => slideItem(x, 110)), notesOf(part), say, ['무기의 특징이 전술에 어떻게 이어졌는지 짚기'], { image: weaponImg.image });
      else S('weapons', 'bullets', ttl, part.map((x) => slideItem(x, 130)), notesOf(part), say, ['무기의 특징이 전술에 어떻게 이어졌는지 짚기']);
    });
  }
  // 연표
  if (gen.timeline) {
    const img = pool.useGenerated(gen.timeline, 'generated-timeline');
    S('chronology', 'chart', '전투 연표', [], '[연표]\n' + gen.timeline.items.map((t) => `- ${t.when}: ${t.what}`).join('\n'),
      '전투의 흐름을 연표로 먼저 훑어보겠습니다. ' + gen.timeline.items.slice(0, 12).map((t) => speak(`${t.when}, ${t.what}.`)).join(' '),
      ['연표 전체를 한 번 훑고, 다음 장부터 단계별로 자세히 본다고 안내'], { image: img });
  }
  // 상세 전개(단계마다 1장, 많으면 묶음)
  if (steps.length) {
    const groups = chunk(steps, Math.min(knobs.stages, steps.length));
    const stageImgs = groups.map(() => null);
    const pics = [];
    for (let x; (x = pool.any(/photo|map|painting|artifact/)) && pics.length < groups.length;) pics.push(x);
    // 촬영 날짜(manifest date/설명)가 단계 날짜와 맞으면 그 단계에, 날짜가 없는 그림은 남은 단계에 고르게 놓는다
    const by = parseInt(String(fm.date || '').match(/-?\d{3,4}/)?.[0], 10);
    // 단계마다 날짜(없으면 앞 단계 날짜를 이어 씀: "06:30 — 오마하"처럼 시각만 적힌 단계)
    let carry = null;
    const stepKeys = steps.map((e) => (carry = stageDayKey(e.label, by) ?? carry));
    let off = 0;
    const gDates = [], gEnds = [];
    groups.forEach((g) => { const ks = stepKeys.slice(off, off + g.length).filter((k) => k != null); gDates.push(ks.length ? Math.min(...ks) : null); gEnds.push(ks.length ? Math.max(...ks) : null); off += g.length; });
    const known = gDates.filter((d) => d != null);
    const lo = Math.min(...known) - 31, hi = Math.max(...known) + 31;
    const free = [];
    const dated = [];
    pics.forEach((p) => {
      const k = imageDayKey(p);
      if (k == null || !known.length) free.push(p);
      else if (k < lo || k > hi) pool.giveBack(p); // 전투 기간과 동떨어진 날짜의 사진은 전개 장에 쓰지 않는다
      else dated.push([k, p]);
    });
    // 날짜 순으로, 그 날짜가 들어가는 단계(시작일 ≤ 촬영일 중 가장 늦은 단계)부터 가까운 빈 단계에 놓는다
    dated.sort((x, y) => x[0] - y[0]).forEach(([k, p]) => {
      const cost = (i) => { const d = gDates[i], e = gEnds[i]; return d == null ? 1e9 : k < d ? (d - k) * 2 : k <= e ? 0 : k - e; };
      const at = groups.map((_, i) => i).filter((i) => !stageImgs[i] && cost(i) <= 3).sort((x, y) => cost(x) - cost(y))[0];
      if (at != null) stageImgs[at] = p;
      else pool.giveBack(p); // 날짜가 맞는 단계가 없으면 전개 장에 억지로 넣지 않는다(다른 장·다음 기회에 쓰임)
    });
    const empty = stageImgs.map((x, i) => (x ? -1 : i)).filter((i) => i >= 0);
    free.forEach((p, i) => { if (empty.length) stageImgs[empty[Math.min(empty.length - 1, Math.round(i * empty.length / free.length))]] = p; });
    // 전술지도 단계(steps): 단계 번호가 가장 많이 겹치는 전개 장 바로 앞에 '전술지도 전체 화면' 장(stage-map)을 넣는다.
    //   지도가 장 하나를 다 쓰므로 전개 장의 사진은 그대로 둔다. 겹치는 장이 없으면 steps가 가장 가까운 장 앞에.
    // 개념도(그래픽 slot stage, basis의 '상세 전개' 번호)는 단계 번호가 가장 많이 겹치는 전개 장의 그림 자리에 넣는다.
    //   자리를 내준 사진: 날짜 없는 사진은 그림 없는 단계로 옮기고, 날짜가 있거나 빈 단계가 없으면 돌려놓는다.
    const over = groups.map(() => null);
    const mapAt = groups.map(() => []);
    const stageGfx = gfx.filter((x) => x.slot === 'stage');
    const ranges = [];
    groups.reduce((o, g) => { ranges.push([o + 1, o + g.length]); return o + g.length; }, 0);
    if (maps) {
      maps.stages.forEach((st) => {
        const steps = (st.steps || []).map(Number).filter(Number.isFinite);
        if (!steps.length || !ranges.length) { MAP_UNUSED.push(`${fm.id}: ${st.file} (steps 없음)`); return; }
        const score = ranges.map(([lo2, hi2]) => steps.filter((x) => x >= lo2 && x <= hi2).length);
        const best = Math.max(...score);
        const mid = steps.reduce((a, b) => a + b, 0) / steps.length;
        const gi = best > 0 ? score.indexOf(best)
          : ranges.map(([lo2, hi2], i) => [Math.min(Math.abs(mid - lo2), Math.abs(mid - hi2)), i]).sort((x, y) => x[0] - y[0])[0][1];
        mapAt[gi].push(st);
      });
      mapAt.forEach((a) => a.sort((x, y) => x.n - y.n));
    }
    if (stageGfx.length) {
      // 개념도는 그림 번호 순서대로(①→②→③ 차례가 장 순서와 같게)
      const assign = (cands, make, miss, inOrder) => {
        const pairs = [];
        cands.forEach((c, ci) => ranges.forEach(([lo2, hi2], gi) => { const k = c.steps.filter((x) => x >= lo2 && x <= hi2).length; if (k) pairs.push([k, ci, gi]); }));
        pairs.sort((x, y) => (inOrder ? x[1] - y[1] : 0) || y[0] - x[0] || x[1] - y[1] || x[2] - y[2]);
        const done = new Set();
        for (const [, ci, gi] of pairs) if (!done.has(ci) && !over[gi]) { over[gi] = make(cands[ci]); done.add(ci); }
        cands.forEach((c, ci) => { if (!done.has(ci)) miss(c); });
      };
      assign(stageGfx, (c) => ({ gfx: c }), (c) => gfxLeft.push(c), true);
      over.forEach((x, i) => {
        if (!x || !stageImgs[i]) return;
        const p = stageImgs[i];
        stageImgs[i] = null;
        const to = imageDayKey(p) == null ? groups.map((_, k) => k).filter((k) => !over[k] && !stageImgs[k]).sort((u, v) => Math.abs(u - i) - Math.abs(v - i))[0] : undefined;
        if (to != null) stageImgs[to] = p; else { pool.giveBack(p); displaced.push(p); }
      });
    }
    let mapSaid = false;
    let n = 0;
    groups.forEach((g, gi) => {
      const a = n + 1; n += g.length;
      const head = g.length === 1 ? `전개 ${a} · ${stripStep(g[0].label) || '단계 ' + a}` : `상세 전개 ${a}~${n}단계`;
      const body = g.length === 1
        ? [g[0].text ? { text: short(g[0].text, 170) } : null, ...(g[0].fields || []).map((f) => ({ ...(f.label ? { label: f.label } : {}), text: short(f.text, 140) }))].filter(Boolean)
        : g.map((e, k) => ({ label: `${a + k}. ${stripStep(e.label) || '단계'}`, text: short(e.text || (e.fields || []).map((f) => f.text).find(Boolean) || '', 120) }));
      let sayIntro = gi === 0 ? '이제 전투를 단계별로 자세히 보겠습니다. ' : '';
      const sayBody = g.map((e, k) => sayEntry(e, (ORD[a - 1 + k] || (a + k) + '번째') + ' 단계,')).join(' ');
      // 이 묶음의 전술지도 장(전체 화면)을 먼저: 지도로 흐름을 보고 → 다음 장에서 자세히
      mapAt[gi].forEach((st) => {
        // 지도 읽기 한 문장(첫 지도 장): 색과 등급(근사·개념도)
        const lead = !mapSaid ? `지도를 보겠습니다. ${maps.legendSentence} ${maps.tier === 'C' ? '전해지는 기록을 바탕으로 그린 개념도라서 위치와 화살표는 대략적인 것입니다.' : '부대 위치와 화살표는 원본 작전도를 옮긴 근사입니다.'} `
          : st.zoom ? '이번 지도는 싸움이 벌어진 곳을 확대한 것입니다. ' : '';
        const mcues = !mapSaid ? ['지도에서 청색(아군)·적색(적군) 화살표를 손으로 따라가며 설명', maps.tier === 'C' ? '개념도: 위치·경로는 전해지는 서술에 따른 근사임을 안내' : '작전 경과도(근사): 원본 작전도를 옮긴 근사임을 안내'] : ['지도에서 이 단계의 화살표를 따라가며 설명'];
        mapSaid = true;
        const stTitle = stripTraces(st.title || '');
        S('stage-map', 'map-full', `작전 경과도 ${st.n}/${maps.stages.length}${stTitle ? ' · ' + shortTitle(stTitle, 40) : ''}`, [], mapNotes(maps, st),
          sayIntro + lead + (stTitle ? speakLabel(stTitle) + ' ' : '') + speak(stripTraces(st.caption || '')), [...mcues, '세부 내용은 다음 장에서 설명'], { image: mapImage(maps, st) });
        sayIntro = '';
      });
      const say = (mapAt[gi].length ? '지도에서 본 장면을 자세히 보겠습니다. ' : sayIntro) + sayBody;
      const cues = gi === 0 ? ['단계 번호를 말하며 연표와 연결', '중간에 “여기서 가장 중요한 순간은?” 묻기'] : ['이 단계의 의미를 한 문장으로 정리'];
      const ov = over[gi];
      if (ov) {
        const bd = body.length ? body : [{ text: '' }];
        const layout = fitsUnderImage(bd) ? 'image-full' : 'image-side';
        const gx = ov.gfx;
        S('stage', layout, head, bd, notesOf(g) + `\n[그래픽 — 개념도] ${gx.title}${gx.desc ? ': ' + gx.desc : ''} (${gx.image.credit})`, say, [...cues, '개념도: 배 기호의 수·위치는 단순화한 그림임을 안내'], { image: { ...gx.image } });
        return;
      }
      const img = stageImgs[gi];
      if (img) S('stage', g.length === 1 && img.kind === 'map' && body.length <= 1 ? 'image-full' : 'image-side', head, body.length ? body : [{ text: '' }], notesOf(g), say, cues, { image: img.image });
      else if (g.length === 1) {
        // 그림 없는 한 단계: 강조 글(가운데 큰 글) — 첫 줄은 본문, 나머지(의미 등)는 아래 작은 글
        const [first, ...rest] = body.length ? body : [{ text: '' }];
        S('stage', 'text', head, [{ label: stripStep(g[0].label) || '', text: first.text }, ...rest], notesOf(g), say, cues);
      } else S('stage', 'person', head, body.length ? body : [{ text: '' }], notesOf(g), say, cues);
    });
  }
  // 결정적 순간 분석 + 인용
  if (decisive.length) {
    S('decisive', 'lesson', '결정적 순간 분석', decisive.map((x) => slideItem(x, 120)), notesOf(decisive),
      '승패를 가른 결정적 요인을 분석해 보겠습니다. ' + sayEntries(decisive, true), ['요인마다 “우리 부대라면?” 한 번씩 묻기', '읽은 뒤 5초 멈추기']);
  }
  if (steps.length && (knobs.quote || !decisive.length)) {
    const flat = steps.map((e) => ({ label: e.label, text: allText(e) }));
    const { step, quote } = pickDecisive(flat);
    if (quote) S('decisive-quote', 'quote', '결정적 장면', [{ text: quote, label: stripStep(step.label) }], `${step.label}: ${step.text}`,
      `결정적 장면을 다시 짚어 보겠습니다. 화면의 말을 함께 읽어 보겠습니다. ${speakQuote(quote)}`, ['인용문을 천천히 읽은 뒤 5초 멈추기', '“내가 그 자리에 있었다면?” 1~2명에게 묻기']);
  }
  // 인물 열전
  if (persons.length) {
    const nSl = Math.min(knobs.persons, persons.length);
    const idx = persons.map((p, i) => i);
    const groups = chunk(idx, nSl);
    groups.forEach((g, gi) => {
      const ps = g.map((i) => persons[i]);
      const img = g.length === 1 ? personImg[g[0]] : g.map((i) => personImg[i]).find(Boolean);
      const ttl = '인물 열전' + (groups.length > 1 ? ` (${gi + 1}/${groups.length})` : '') + (g.length === 1 ? ' · ' + ps[0].label.replace(/\s*\(.*\)\s*$/, '') : '');
      const say = (gi === 0 ? '이제 이 전투의 사람들을 만나 보겠습니다. ' : '') + ps.map((p) => sayEntry({ ...p, label: p.label && p.label.replace(/\s*\([^)]*\)\s*$/, '') + ' 이야기' })).join(' ');
      const cues = ['인물의 선택에 초점', '“이 사람에게서 본받을 점 하나만 꼽는다면?” 묻기'];
      const card = (p) => {
        const role = field(p, /역할|직위|직책|신분/), deed = field(p, /행적|활약|생애|업적|한 일/);
        const text = [role && short(role, 60).replace(/[.。]$/, ''), deed && short(deed, 120)].filter(Boolean).join(' — ') || short(allText(p), 150);
        return { label: p.label, text };
      };
      if (img && g.length === 1) {
        const p = ps[0];
        const body = (p.fields || []).length ? p.fields.slice(0, 4).map((f) => ({ ...(f.label ? { label: f.label } : {}), text: short(f.text, 110) })) : [{ text: short(p.text, 200) }];
        S('person', 'image-side', ttl, body, notesOf(ps), say, cues, { image: img.image });
      } else if (img) {
        S('person', 'image-side', ttl, ps.map(card), notesOf(ps), say, cues, { image: img.image });
      } else S('person', 'person', ttl, ps.map(card), notesOf(ps), say, cues);
    });
  }
  // 결과와 의의 · 전후 영향 · 기억과 기념
  const result = itemsOf(secs['결과와 의의']);
  if (result.length) S('result', 'bullets', '결과와 의의', result.map((x) => slideItem(x, 130)), notesOf(result), '전투의 결과와 의의를 보겠습니다. ' + sayEntries(result), ['전과 수치보다 “왜 중요한가”를 강조']);
  const after = itemsOf(secs['전후 영향']);
  if (after.length) {
    const subs = Object.keys(secs['전후 영향'].subs);
    const two = subs.length === 2 && after.length === 2;
    S('aftermath', two ? 'two-column' : 'bullets', '전후 영향', two ? after.map((x) => ({ label: x.label, text: short(x.text, 120), sub: (x.fields || []).map((f) => short((f.label ? f.label + ': ' : '') + f.text, 100)) })) : after.map((x) => slideItem(x, 130)),
      notesOf(after), '이 전투가 남긴 영향입니다. ' + sayEntries(after), ['단기 영향과 장기 영향을 나눠 설명']);
  }
  const memory = itemsOf(secs['기억과 기념']);
  if (memory.length) {
    const say = '이 전투를 우리는 어떻게 기억하고 있을까요? ' + sayEntries(memory);
    const cues = ['가까운 기념 시설·행사가 있으면 소개', '“우리가 기억해야 하는 이유는?” 묻기'];
    if (memoryImg) S('memory', 'image-side', '기억과 기념', memory.map((x) => slideItem(x, 110)), notesOf(memory), say, cues, { image: memoryImg.image });
    else S('memory', 'bullets', '기억과 기념', memory.map((x) => slideItem(x, 130)), notesOf(memory), say, cues);
  }
  // 교훈 · 배울 점 · 오늘의 의미
  if (lessons.length) {
    const parts = lessons.length >= 4 && knobs.lesson2 ? chunk(lessons, 2) : [lessons];
    let off = 0;
    parts.forEach((part, pi) => {
      const o = off; off += part.length;
      S('lesson', 'lesson', parts.length > 1 ? `정신전력 교훈 (${pi + 1}/2)` : '정신전력 교훈', part.map((x) => toItem(x, 130)), fullNotes(part),
        (pi === 0 ? '오늘 교육의 핵심, 정신전력 교훈입니다. ' : '교훈을 이어서 보겠습니다. ') + part.map((x, i) => sayItem(x, (ORD[o + i] || (o + i + 1) + '번째') + ',')).join(' '),
        ['교훈마다 우리 부대 생활에서 떠오르는 사례 하나씩 묻기', '교훈 문장을 함께 소리 내어 읽기']);
    });
  }
  if (learn.length) S('learn', 'bullets', '우리 군이 배울 점', learn.map((x) => toItem(x, 130)), fullNotes(learn), '이 전투에서 우리 군이 배울 점을 정리해 보겠습니다. ' + sayList(learn), ['오늘날 우리 부대 임무와 연결해 설명', '시대가 다르므로 그대로 옮길 수 없다는 점도 짚기']);
  const today = itemsOf(secs['오늘의 의미']);
  if (today.length) S('today', 'bullets', '오늘의 의미', today.map((x) => slideItem(x, 140)), notesOf(today), '이 전투가 오늘 우리에게 주는 의미를 생각해 보겠습니다. ' + sayEntries(today), ['과장하지 말고 자료 범위 안에서 연결', '“오늘 우리 부대에 적용한다면?” 묻기']);

  commonTail(ctx, S, knobs);
  if (gfx.length) applyGraphicSlots(fm.id, slides, gfx, gfxLeft);
  // 개념도에 자리를 내준 전개 장 사진: 옮길 빈 전개 장이 없었으면 첫 장을 '결정적 순간 분석' 장 오른쪽에
  // (그래픽이 이미 들어갔거나, 그림을 넣으면 본문이 넘치거나 글자가 작아지면 넣지 않음 — 그 사진은 이 덱에서 빠짐)
  const dec = displaced.length && slides.find((x) => x.role === 'decisive' && x.layout === 'lesson' && !(x.image && x.image.src));
  const moved = dec && displaced.find((p) => pool.left.includes(p) && asideFits(dec, p.image));
  if (moved) {
    pool.left.splice(pool.left.indexOf(moved), 1);
    pool.used.push(moved);
    dec.image = moved.image;
    dec.notes = (dec.notes ? dec.notes + '\n' : '') + `[사진] ${moved.image.caption || moved.title || ''} — 상세 전개 장에 개념도를 넣으면서 이 장으로 옮김(${moved.image.credit || ''})`;
  }
  creditsSlide(S, slides, pool, maps || gfx.length ? { maps, gfx } : {});
  return slides;
}

function expandedFilm(ctx, knobs) {
  const { fm, secs, title, lessons, learn } = ctx;
  const slides = [];
  const S = makeS(slides);
  const pool = imagePool(loadImages(fm.id));
  const rb = fm.related_battle ? loadGenerated(fm.related_battle) : {};
  const own = loadGenerated(ctx.deckId || fm.id);
  const map = own.map || rb.map;
  const objectives = [
    '영화가 다루는 실제 역사를 설명할 수 있다.',
    (secHas(secs['사실과 각색 상세']) || secHas(secs['사실과 각색'])) && '영화의 사실과 각색을 구분할 수 있다.',
    lessons.length && '장면에서 정신전력 교훈을 찾아 우리 부대 생활과 연결할 수 있다.',
    secHas(secs['사례 토의']) && '사례 토의로 비슷한 상황에서 내가 할 행동을 정할 수 있다.'
  ].filter(Boolean);
  commonHead(ctx, S, objectives);
  const prod = itemsOf(secs['제작 배경']);
  if (prod.length) S('production', 'bullets', '제작 배경', prod.map((x) => slideItem(x, 130)), notesOf(prod), '먼저 이 작품이 어떻게 만들어졌는지 보겠습니다. ' + sayEntries(prod), ['작품 정보(연도·감독·등급)를 짧게 안내']);
  // 실제 역사 상세
  const hist = entriesOf(secs['실제 역사 상세']);
  const histItems = hist.length >= 2 ? hist : itemsOf(secs['실제 역사 상세']).length ? itemsOf(secs['실제 역사 상세']) : itemsOf(secs['실제 역사 배경']).length ? itemsOf(secs['실제 역사 배경']) : listOf(secs['실제 역사 배경']).map((x) => ({ ...x, fields: [] }));
  if (histItems.length) {
    const parts = histItems.length > 5 ? chunk(histItems, Math.min(knobs.history, Math.ceil(histItems.length / 4))) : [histItems];
    parts.forEach((part, pi) => S('history', 'timeline', parts.length > 1 ? `실제 역사 (${pi + 1}/${parts.length})` : '실제 역사', part.map((x) => ({ ...(x.label ? { label: stripStep(x.label) || x.label } : {}), text: short(x.text || (x.fields || []).map((f) => f.text).find(Boolean) || '', 130) })), notesOf(part),
      (pi === 0 ? '영화의 바탕이 된 실제 역사를 보겠습니다. ' : '실제 역사를 이어서 보겠습니다. ') + sayEntries(part), ['영화를 보기 전 실제 역사를 먼저 짚기']));
  }
  if (map) {
    const img = pool.useGenerated(map, 'generated-map');
    S('terrain', 'map', '실제 전투 위치', [{ label: '장소', text: map.place || '' }].filter((x) => x.text), `위치도(개념): ${map.place || ''} — 관련 전투 자료의 coords 기준`, `실제 사건이 일어난 곳을 지도로 보겠습니다.${map.place ? ' ' + speak(map.place + '입니다.') : ''}`, ['지도는 개념도임을 안내'], { image: img });
  }
  for (let i = 0; i < knobs.photos; i++) {
    const p = pool.any();
    if (!p) break;
    S('photo', 'image-full', '실제 역사 자료' + (i ? ` ${i + 1}` : ''), [{ text: p.image.caption }], `${p.desc || p.title}\n출처: ${p.author} · ${p.license} · ${p.url}`,
      `실제 당시 자료를 보겠습니다. ${speak(p.image.caption)}`, ['영화 장면과 실제 자료를 비교해 보게 하기'], { image: p.image });
  }
  // 실존 인물과 극중 인물
  const csec = secs['실존 인물과 극중 인물'];
  const ctab = csec ? parseTable([...csec.lines, ...Object.values(csec.subs).flat()]) : null;
  if (ctab && ctab.rows.length) {
    const cols = ctab.header.map(cleanCell);
    const rows = ctab.rows.map((r) => r.map(cleanCell));
    const parts = rows.length > 6 ? chunk(rows, 2) : [rows];
    parts.forEach((part, pi) => S('cast', 'table', '실존 인물과 극중 인물' + (parts.length > 1 ? ` (${pi + 1}/2)` : ''), [], [cols.join(' | '), ...part.map((r) => r.join(' | '))].join('\n'),
      (pi === 0 ? '영화 속 인물과 실제 인물을 비교해 보겠습니다. ' : '') + part.map((r) => speak(r.map((c, i) => `${cols[i] || ''} ${c}`.trim()).join(', ') + '.')).join(' '),
      ['실존 인물과 창작 인물을 구분해 짚기'], { table: { columns: cols, rows: part } }));
  } else if (itemsOf(csec).length) {
    const it = itemsOf(csec);
    S('cast', 'bullets', '실존 인물과 극중 인물', it.map((x) => slideItem(x, 120)), notesOf(it), '영화 속 인물과 실제 인물입니다. ' + sayEntries(it), ['실존 인물과 창작 인물을 구분해 짚기']);
  }
  // 장면별 교육 활용
  const scenes = entriesOf(secs['장면별 교육 활용']).length ? entriesOf(secs['장면별 교육 활용']) : listOf(secs['교육 활용 장면']).map((x) => ({ ...x, fields: [] }));
  if (scenes.length) {
    const parts = scenes.length > 3 ? chunk(scenes, Math.min(knobs.scenes, Math.ceil(scenes.length / 2))) : [scenes];
    let off = 0;
    parts.forEach((part, pi) => {
      const o = off; off += part.length;
      const card = (e) => {
        const desc = field(e, /장면|설명/) || e.text, point = field(e, /볼 점|볼점|포인트/), q = field(e, /질문/);
        return { label: e.label, text: [desc && short(desc, 90), point && '볼 점: ' + short(point, 80)].filter(Boolean).join(' / ') || short(allText(e), 140), ...(q ? { sub: [short(q, 90)] } : {}) };
      };
      S('scenes', 'person', parts.length > 1 ? `장면별 교육 활용 (${pi + 1}/${parts.length})` : '장면별 교육 활용', part.map(card), notesOf(part),
        (pi === 0 ? '교육에 활용할 장면들입니다. ' : '') + part.map((e, i) => sayEntry(e, (ORD[o + i] || (o + i + 1) + '번째') + ' 장면,')).join(' '),
        ['장면 상영 전 “볼 점”을 먼저 말해 주기', '상영 후 1분 동안 느낀 점 묻기']);
    });
  }
  // 사실과 각색 상세
  const fsec = secs['사실과 각색 상세'];
  const ftab = fsec ? parseTable([...fsec.lines, ...Object.values(fsec.subs).flat()]) : null;
  if (ftab && ftab.rows.length) {
    const cols = ftab.header.map(cleanCell);
    const rows = ftab.rows.map((r) => r.map(cleanCell));
    const parts = rows.length > 5 ? chunk(rows, 2) : [rows];
    parts.forEach((part, pi) => S('facts', 'table', '사실과 각색' + (parts.length > 1 ? ` (${pi + 1}/2)` : ''), [], [cols.join(' | '), ...part.map((r) => r.join(' | '))].join('\n'),
      (pi === 0 ? '영화와 실제 역사를 구분해 보겠습니다. ' : '') + part.map((r) => speak(r.map((c, i) => `${cols[i] || ''} ${c}`.trim()).join(', ') + '.')).join(' '),
      ['영화는 역사 그 자체가 아니라는 점 강조'], { table: { columns: cols, rows: part } }));
  } else if (itemsOf(fsec).length) {
    const it = itemsOf(fsec);
    const parts = it.length > 4 ? chunk(it, 2) : [it];
    parts.forEach((part, pi) => S('facts', 'bullets', '사실과 각색' + (parts.length > 1 ? ` (${pi + 1}/2)` : ''), part.map((x) => slideItem(x, 110)), notesOf(part),
      (pi === 0 ? '영화와 실제 역사를 구분해 보겠습니다. ' : '') + sayEntries(part), ['영화는 역사 그 자체가 아니라는 점 강조']));
  } else if (secs['사실과 각색']) {
    const factsSec = secs['사실과 각색'];
    const subNames = Object.keys(factsSec.subs);
    const near = subNames.find((n) => /사실/.test(n)), adapted = subNames.find((n) => /각색|창작/.test(n));
    const nearItems = near ? parseList(factsSec.subs[near]).items : [], adaptedItems = adapted ? parseList(factsSec.subs[adapted]).items : [];
    const col = (items) => items.map((x) => (x.label ? x.label + ': ' : '') + short(x.text, 90));
    S('facts', 'two-column', '사실과 각색', [{ label: near || '사실에 가까운 부분', text: '', sub: col(nearItems) }, { label: adapted || '각색·창작된 부분', text: '', sub: col(adaptedItems) }],
      `[${near}]\n${fullNotes(nearItems)}\n[${adapted}]\n${fullNotes(adaptedItems)}`,
      '영화와 실제 역사를 구분해 보겠습니다. ' + nearItems.map((x) => sayItem(x)).join(' ') + ' 반면 각색되거나 창작된 부분은 이렇습니다. ' + adaptedItems.map((x) => sayItem(x)).join(' '),
      ['영화는 역사 그 자체가 아니라는 점 강조']);
  }
  if (lessons.length) S('lesson', 'lesson', '정신전력 교훈', lessons.map((x) => toItem(x, 130)), fullNotes(lessons), '영화에서 얻을 정신전력 교훈입니다. ' + lessons.map((x, i) => sayItem(x, (ORD[i] || (i + 1) + '번째') + ',')).join(' '), ['교훈마다 우리 부대 생활 사례 하나씩 묻기']);
  if (learn.length) S('learn', 'bullets', '우리 군이 배울 점', learn.map((x) => toItem(x, 130)), fullNotes(learn), '우리 군이 배울 점을 정리해 보겠습니다. ' + sayList(learn), ['오늘날 우리 부대 임무와 연결해 설명']);
  const br = itemsOf(secs['군별 활용 포인트']).filter((x) => x.label || x.text);
  if (br.length) {
    const labeled = br.every((x) => x.label);
    if (labeled) S('branches', 'table', '군별 활용 포인트', [], notesOf(br), '군별로 이 영화를 어떻게 활용할지 보겠습니다. ' + sayEntries(br), ['우리 군 항목을 중심으로 설명'],
      { table: { columns: ['군', '활용 포인트'], rows: br.map((x) => [x.label, short(x.text || (x.fields || []).map((f) => f.text).join(' '), 150)]) } });
    else S('branches', 'bullets', '군별 활용 포인트', br.map((x) => slideItem(x, 130)), notesOf(br), '군별 활용 포인트입니다. ' + sayEntries(br), ['우리 군 항목을 중심으로 설명']);
  }
  const tips = listOf(secs['교육 진행 팁']);
  commonTail(ctx, S, knobs, {
    beforeSummary: () => { if (tips.length) S('tips', 'bullets', '교육 진행 팁', tips.map((x) => toItem(x, 120)), fullNotes(tips), '교관 참고용 진행 안내입니다. ' + sayList(tips), ['교관 참고용 장: 교육 중에는 건너뛰어도 됨']); }
  });
  // 그래픽(같은 id의 전투 자료가 있으면 그 전투 덱 몫이라 쓰지 않는다)
  const gfxF = battleIndex().has(fm.id) ? [] : loadGraphics(fm.id);
  if (gfxF.length) applyGraphicSlots(fm.id, slides, gfxF, []);
  creditsSlide(S, slides, pool, gfxF.length ? { gfx: gfxF } : {});
  return slides;
}

// ------------------------------------------------------------------ 전쟁영웅 덱(24~30장)
/*
 * research/heroes/<k|w>NN-<id>.md → 인물 덱. 순서(내용이 없는 절은 장을 만들지 않는다):
 *   표지(초상) → [교관 참고: 발표용 아님] → 학습 목표 → 도입 질문 → 시대 배경 → 생애 연표(그림) → 생애(1~2)
 *   → [대표 행적지 위치도] → 결정적 순간(4~8, 사진·위치도) → 함께한 사람들 → 남긴 말(인용, 출처 있는 직접 인용만)
 *   → 훈장과 추서 → 기억과 기념(사진) → 리더십·정신 분석 → 정신전력 교훈 → 우리 군이 배울 점 → 오늘의 나에게
 *   → 사례 토의(2) → 토의 질문 → 퀴즈(2~3) → 관련 전투 → 정리 → 출처 → 이미지 출처
 * 30장을 넘으면 선택 장(두 번째 인용·세 번째 퀴즈·두 번째 생애·두 번째 출처)부터 줄이고, 그래도 넘으면 결정적 순간을 묶는다(최소 4장).
 */
const HERO_MAX = 30;
const REF_RE = /research\/|\.md\b/;
/** 본문 속 research 경로 표기(작업 메모)를 뗀다: "(research/battles/50-normandy.md)" → "", "(2016, research/films/…)" → "(2016)" */
function stripRefs(s) {
  let t = String(s || '');
  t = t.replace(/\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g, (m, inner) => {
    if (!REF_RE.test(inner)) return m;
    const parts = inner.split(/\s*[,;，]\s*/).filter((p) => p.trim() && !REF_RE.test(p) && !/^→/.test(p.trim()));
    return parts.length ? '(' + parts.join(', ') + ')' : '';
  });
  return t.replace(/`?research\/[^\s`)]*`?/g, '').replace(/\s+([.,])/g, '$1').replace(/\(\s*\)/g, '').replace(/\s{2,}/g, ' ').trim();
}
/** 절 → 목록 항목(라벨·본문·하위 줄). research 경로 메모는 항목째 버리지 않고 표기만 뗀다 */
function heroList(sec) {
  if (!sec) return [];
  const all = parseList(sec.lines.filter((l) => !/^\s*>/.test(l))).items
    .map((it) => ({ label: stripRefs(it.label), text: stripRefs(it.text), children: it.children.map(stripRefs).filter(Boolean) }))
    .filter((it) => it.label || it.text);
  // "※ 기록 차이: …" 같은 자료 메모는 장 글·대본에 넣지 않고 발표자 노트에만 남긴다
  const isMemo = (it) => /^※/.test(it.label || it.text);
  const out = all.filter((it) => !isMemo(it));
  out.memo = all.filter(isMemo).map((it) => [it.label, it.text].filter(Boolean).join(': ').replace(/^※\s*/, '')).join(' / ');
  return out;
}
/** 발표자 노트: 항목 전문 + 자료 메모(※) */
const hNotes = (items, memo) => fullNotes(items) + ((memo != null ? memo : items.memo) ? '\n[자료 메모] ' + (memo != null ? memo : items.memo) : '');
/** 절 → 항목(목록이 없으면 문단) */
function heroItems(sec) {
  const l = heroList(sec);
  if (l.length) return l;
  return sec ? paragraphs(sec.lines).map((t) => ({ label: '', text: stripRefs(t), children: [] })) : [];
}

let BATTLES = null, HEROES = null, FILMS = null;
function researchIndex(dir) {
  const out = new Map();
  const d = path.join(RESEARCH, dir);
  if (!fs.existsSync(d)) return out;
  for (const f of fs.readdirSync(d).filter((x) => x.endsWith('.md') && (dir !== 'heroes' || isHeroFile(x))).sort()) {
    const src = fs.readFileSync(path.join(d, f), 'utf8');
    const { fm, body } = parseFrontmatter(src);
    if (!fm || !fm.id) continue;
    const secs = parseSections(splitInstructor(body).body);
    out.set(fm.id, { id: fm.id, file: `research/${dir}/${f}`, num: f.split('-')[0], title: dir === 'heroes' ? heroTitle(fm) : clean(fm.title), date: humanDate(fm.date), place: shortPlace(fm.place), oneLine: textOf(secs['한 줄 요약']) || paragraphs((secs['한 줄 소개'] || { lines: [] }).lines).join(' '), src });
  }
  return out;
}
const battleIndex = () => BATTLES || (BATTLES = researchIndex('battles'));
const heroIndex = () => HEROES || (HEROES = researchIndex('heroes'));
const filmIndex = () => FILMS || (FILMS = researchIndex('films'));
/** 출처 줄의 research 경로 → 자료 이름: research/battles/17-hansando-naval-battle.md → 「한산도대첩」 전투사 자료 */
function refToTitle(s) {
  // "research/battles/22-…md" 또는 "research/battles/22"(번호만)
  const name = (dir, file) => { const idx = dir === 'battles' ? battleIndex() : dir === 'films' ? filmIndex() : heroIndex(); const e = [...idx.values()].find((x) => x.file === `research/${dir}/${file}` || (/^[kw]?\d+$/.test(file) && x.file.startsWith(`research/${dir}/${file}-`))); return e ? e.title : null; };
  let t = String(s).replace(/`?research\/(battles|films|heroes)\/([^\s`,()]+\.md|[kw]?\d+(?=[^\w-]|$))`?/g, (m, dir, file) => { const n = name(dir, file); return n ? `「${n}」 ${dir === 'battles' ? '전투사' : dir === 'films' ? '영화' : '전쟁영웅'} 자료` : m; });
  t = t.replace(/전투사\s+`?([a-z0-9-]+)`?/g, (m, id) => (battleIndex().has(id) ? `전투사 「${battleIndex().get(id).title}」` : m));
  return clean(t);
}
/** 덱 제목: frontmatter title에서 설명 괄호(띄어 쓴 괄호)를 뗀다 — "이순신 (조선 …)" → "이순신" */
function heroTitle(fm) { return clean(fm.title).replace(/\s+\([^()]*(?:\([^()]*\)[^()]*)*\)/g, '').replace(/\s+/g, ' ').trim(); }
function heroRoles(fm) { return [...clean(fm.title).matchAll(/\s\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g)].map((m) => m[1].trim()); }
/** 생몰 연도: 한 사람이고 둘 다 있으면 "1545~1598", 여러 사람·생년 미상이면 사망(사건) 해만. 생존 인물은 쓰지 않는다 */
function heroYears(fm, many) {
  if (String(fm.living) === 'true') return '';
  const y = (v) => { const m = String(v || '').match(/\b(\d{3,4})\b/); return m ? m[1] : ''; };
  const b = String(fm.born || ''), d = String(fm.died || '');
  if (/\//.test(d) || !y(d)) return '';
  if (!many && !/\//.test(b) && y(b)) return `${y(b)}~${y(d)}`;
  return `${y(d)}년`;
}
/** 결정적 순간 라벨 → {head: 장 제목, date: 날짜·때} */
function splitMomentLabel(label) {
  const head = clean(label);
  let m = head.match(/^(.+?)\s*\(([^()]*\d[^()]*)\)\s*$/);
  if (m) return { head: m[1].trim(), date: m[2].trim() };
  m = head.match(/^([^,，—–]{1,26}?)\s*(?:[,，]|\s[—–])\s*(.+)$/);
  if (m && /(\d{3,4}년|\d{1,2}월|\d{1,2}일|\d{1,2}시(?!간)|\d{1,2}:\d{2}|새벽|오전|오후|밤)/.test(m[1])) return { head: m[2].trim(), date: m[1].trim() };
  return { head, date: '' };
}
/** 슬라이드용 짧은 글: 앞 문장부터 max자 안에서 1~2문장 */
function brief(s, max = 180) {
  const ss = sentences(s);
  let out = short(ss[0] || s, max);
  for (let i = 1; i < ss.length; i++) { const nx = short(ss[i], max); if ((out + ' ' + nx).length > max) break; out += ' ' + nx; }
  return out;
}
// 이름 맞추기(그림 설명 ↔ 장 글)에 쓰지 않을 낱말
const MATCH_STOP = new Set(('경기 강원 충남 충북 전남 전북 경남 경북 서울 인천 부산 대구 대전 광주 울산 제주 평북 평남 평안남도 평안북도 함경남도 함경북도 황해도 ' +
  '일본 중국 베트남 프랑스 영국 스페인 미국 러시아 핀란드 이스라엘 아프가니스탄 독일 북한 한국 대한민국 조선 고려 고구려 ' +
  '북방 남방 북쪽 남쪽 동쪽 서쪽 서남방 남서쪽 남서부 북서쪽 북부 남부 부근 일대 하류 상공 해상 해역 앞바다 기슭 고개 고지 산악 지점 추락 대표 자리인 소재지 현 ' +
  '결과 그뒤 추서 의의 순간 전투 해전 작전 전쟁 출동 출격 승리 공격 기습 결심 판단 행동 임무 준비 사고 마지막 최후 이후 당시 첫 두 세 번째 아군 적군 적 부대 장병 사진 모습 전경 ' +
  '육군 해군 공군 해병대 해병 경찰 미군 국군 유엔군 소대 중대 대대 연대 사단 군단 함대 기지 진지 섬 ' +
  '수군 백성 병사 전우 대원 동료 의료진 장교 부하 승조원 조종사 가족 어머니 아버지 아내 정부 지휘관 함장 분대 반원 포대 동지 학생 시민 주민').split(/\s+/));
/** 그림의 촬영 날짜(사진만). 유물·그림·지도 사진의 날짜는 찍거나 그린 날이라 사건 날짜로 쓰지 않는다. 'uploaded on'(올린 날)도 뺀다 */
function heroImageKey(p) {
  if (p.kind !== 'photo') return null;
  // 날짜 칸(촬영·스캔·올린 날)과 설명 속 날짜가 크게 다르면 설명을 믿는다("1950년 9월 …" 사진을 2022년에 디지털화한 경우)
  const kd = /upload/i.test(String(p.date || '')) ? null : imageDayKey({ date: p.date, desc: '' });
  const kx = imageDayKey({ date: '', desc: p.desc });
  if (kd != null && kx != null && Math.abs(kd - kx) > 31) return kx;
  return kd ?? kx;
}
function matchTokens(s, extraStop) {
  const out = new Set();
  for (let t of clean(s).split(/[\s·,，/'"“”‘’「」『』()（）\[\]~=]+/)) {
    t = t.replace(/(에서|으로|에게|까지|부터|과|와|의|을|를|은|는|이|가|에|로|도의)$/, '');
    if (t.length < 2 || MATCH_STOP.has(t) || /^\d+$/.test(t) || /\d+\s*(년|월|일|시|분|경|초|주년)|^\d/.test(t) && !/\d+(고지|호|함|번|진)/.test(t) || (extraStop && extraStop.has(t))) continue;
    out.add(t);
    const stem = t.replace(/(대첩|해전|전투|작전|공방전|시|군|구|읍|면|도)$/, '');
    if (stem !== t && stem.length >= 2 && !MATCH_STOP.has(stem) && !(extraStop && extraStop.has(stem))) out.add(stem);
  }
  return [...out];
}
const imgText = (p) => clean((p.title || '') + ' ' + (p.desc || ''));

/** '남긴 말' 절 → 인용 묶음. 출처가 붙은 직접 인용만(전해지는 말·간접 인용·[확인 필요]·"찾지 못했다"는 뺀다) */
function heroQuotes(sec) {
  const raw = [];
  if (!sec) return { groups: [], all: [] };
  let para = '';
  for (const line of sec.lines) {
    if (!line.trim() || /^\s*>/.test(line)) continue;
    const li = line.match(/^\s*(?:[-*]|\d+\.)\s+(.*)$/);
    if (li) raw.push({ text: stripRefs(clean(li[1])), para });
    else if (/^\s{2,}\S/.test(line) && raw.length) raw[raw.length - 1].text += ' ' + stripRefs(clean(line));
    else para = stripRefs(clean(line));
  }
  const parse = (it) => {
    const t = it.text;
    if (/찾지 못했|확인하지 못했|확인하지 못해|싣지 않는다|인용하지 않는다|남기지 않았다|전해진다|전해지는 말|취지로|취지의|\(취지\)|확인 필요/.test(t)) return null;
    const qi = t.search(/["“]/);
    if (qi < 0) return null;
    const rest = t.slice(qi + 1);
    const ci = rest.search(/["”]/);
    if (ci < 1) return null;
    let quote = rest.slice(0, ci).trim();
    let after = rest.slice(ci + 1).trim();
    if (/^[가-힣]/.test(after)) return null;                         // 문장 속 일부 인용("…"을 했다)
    const prefix = t.slice(0, qi).trim();
    let speaker = '';
    if (prefix) {
      const pm = prefix.match(/^(.{1,60}?)[:：]\s*(.*)$/);
      const bad = (x) => x.length > 14 || /[은는이가을를에의]$/.test(x);
      if (pm) { speaker = pm[1].trim(); if (pm[2]) { if (bad(pm[2])) return null; speaker += ' ' + pm[2].trim(); } }
      else if (!bad(prefix)) speaker = prefix;
      else return null;
    }
    // 번역·원문: "English"(번역) / "必死則生(풀이)" / "한국어(English)"
    let main = quote, orig = '';
    const tm = after.match(/^\(([^()]*(?:\([^()]*\)[^()]*)*)\)\s*/);
    const hasKo = (x) => /[가-힣]/.test(x);
    if (tm && hasKo(tm[1]) && !hasKo(quote)) { main = tm[1].trim(); orig = quote; after = after.slice(tm[0].length).trim(); }
    else {
      const im = quote.match(/^(.*?)\s*\(([^()]{6,})\)\s*$/);
      if (im && hasKo(im[1]) !== hasKo(im[2])) { main = hasKo(im[1]) ? im[1].trim() : im[2].trim(); orig = hasKo(im[1]) ? im[2].trim() : im[1].trim(); }
    }
    const source = after.replace(/^[—–-]\s*/, '').trim();
    if (!speaker && !source && !it.para) return null;              // 출처 없는 말은 싣지 않는다
    return { main, orig, speaker, source, para: it.para, raw: t };
  };
  const ok = raw.map((it) => ({ it, q: parse(it) }));
  // 같은 문단 아래 출처 표기 없는 인용들(편지 구절, 원문+풀이)은 한 묶음으로
  const groups = [];
  for (const { q } of ok) {
    if (!q) continue;
    const last = groups[groups.length - 1];
    if (last && !q.speaker && !q.source && last.bare && last.para === q.para) { last.quotes.push(q); continue; }
    groups.push({ bare: !q.speaker && !q.source, para: q.para, quotes: [q] });
  }
  for (const g of groups) {
    // 원문(한자·영어)과 우리말 풀이가 따로 적힌 경우: 우리말을 주 인용으로
    if (g.quotes.length === 2 && !/[가-힣]/.test(g.quotes[0].main) && /[가-힣]/.test(g.quotes[1].main)) g.quotes = [{ ...g.quotes[1], orig: g.quotes[0].main }];
    const q0 = g.quotes[0];
    // 인용 장의 말한 이: 출처가 웹·백과·보도 표기면 장에는 싣지 않는다(노트에 원문 그대로 있음)
    const src = (x) => { const t = refToTitle(x || '').replace(/^\(|\)$/g, '').trim(); return !t || isTraceParen(t, true) ? '' : brief(t, 110); };
    g.attr = q0.speaker ? q0.speaker + (src(q0.source) ? ' — ' + src(q0.source) : '') : src(q0.source) || src(g.para);
  }
  return { groups, all: raw.map((x) => x.text), para: raw.length ? '' : '' };
}

/** 퀴즈: 한 줄 형식("문제? ① … ④ … — 정답 ③ 해설")도 문제·보기·정답으로 나눈다 */
function heroQuizItems(sec) {
  return quizItems(sec).map((q) => {
    let { text } = q;
    const out = { ...q };
    if (!out.answer) {
      const am = text.match(/\s*[—–-]\s*정답\s*[:：]?\s*(.+)$/);
      if (am) { out.answer = am[1].trim().replace(/^([①-⑩])\s*[.:]?\s*/, '$1 — ').replace(/ — $/, ''); text = text.slice(0, am.index).trim(); }
    }
    const k = text.indexOf('①');
    if (k > 0 && !(out.sub && out.sub.length)) { out.sub = [text.slice(k).trim()]; text = text.slice(0, k).trim(); }
    out.text = text;
    out.answer = out.answer ? stripRefs(out.answer).replace(/\s+—\s*$/, '') : out.answer;
    return out;
  });
}

function buildHero(ctx0) {
  const { fm, rel, src, secs } = ctx0;
  const title = heroTitle(fm);
  const name = title.replace(/\([^()]*\)/g, '').replace(/\s+/g, ' ').trim();   // 말할 때 쓰는 이름
  const many = /[·]|과\s|와\s|용사|장병|들(\s|$)|중대|부대|의용군/.test(title);
  const roles = heroRoles(fm);
  const years = heroYears(fm, many);
  const subtitle = [roles.join(' / '), years].filter(Boolean).join(' · ');
  const living = String(fm.living) === 'true';
  const oneLine = stripRefs(paragraphs((secs['한 줄 소개'] || { lines: [] }).lines).join(' '));
  const gen = loadGenerated(fm.id);
  const extra = extraFrontmatter(src);
  const hp = heroPlace(src, extra);
  const discussion = heroList(secs['토의 질문']);
  const ctx = { ...ctx0, title, subtitle, oneLine, living, discussion, q1: discussion[0] ? discussion[0].text : '', lessons: heroList(secs['정신전력 교훈']),
    quiz: heroQuizItems(secs['퀴즈']), sources: heroSources(secs['출처']) };
  // placeSplit: 위치도를 붙일 순간에 맞는 사진도 있으면 위치도를 바로 앞 장으로 따로 둠(끄면 위치도만 그 순간에)
  // placeAlone: 결정적 순간에 행적지 이름이 안 나오면 위치도를 따로 한 장(끄면 첫 순간 장에)
  const knobs = { quotes: 2, quiz: 3, life2: true, sources2: true, placeSplit: true, placeAlone: true, moments: 8 };
  const reducers = [() => knobs.quotes > 1 && !!knobs.quotes--, () => knobs.quiz > 2 && !!knobs.quiz--, () => knobs.life2 && !(knobs.life2 = false),
    () => knobs.sources2 && !(knobs.sources2 = false), () => knobs.placeSplit && !(knobs.placeSplit = false), () => knobs.placeAlone && !(knobs.placeAlone = false),
    () => knobs.moments > 4 && !!knobs.moments--];
  let slides;
  for (let guard = 0; guard < 30; guard++) {
    slides = heroSlides(ctx, knobs, { name, many, gen, hp, extra });
    if (slides.length <= HERO_MAX) break;
    let reduced = false;
    for (const r of reducers) if (r()) { reduced = true; break; }
    if (!reduced) break;
  }
  return finalizeDeck(slides, { ...ctx, living }, 0.5);
}
function heroSources(sec) {
  return sec ? parseList(sec.lines).items.map((it) => {
    const s = refToTitle(it.label ? it.label + ': ' + it.text : it.text);
    const m = s.match(/^(.*?)[:：]\s*(https?:\/\/\S+)\s*$/);
    return m ? { label: m[1].trim(), text: m[2] } : { text: s };
  }).filter((x) => x.text && !REF_RE.test(x.text + ' ' + (x.label || ''))) : [];
}

function heroSlides(ctx, knobs, { name, many, gen, hp, extra }) {
  const { fm, secs, title, oneLine, living, discussion, q1, lessons, learn } = ctx;
  const slides = [];
  const S = makeS(slides);
  const pool = imagePool(loadImages(fm.id));
  const nameStop = new Set(matchTokens(title + ' ' + (fm.name || '')));
  const isKo = /[가-힣]$/.test(name);
  const nameJ = (a, b) => (isKo ? josa(name, a, b) : name + a);

  // ---- 그림 미리 배정
  const portrait = pool.byKind(/^portrait$/);
  const honorsRe = /훈장|메달|Medal|십자\s*훈장|명예\s*훈장|무공훈장|공로상|award/i;
  const honorsSec = heroItems(secs['훈장과 추서']);
  const takeIf = (pred) => { const i = pool.left.findIndex(pred); if (i < 0) return null; const [x] = pool.left.splice(i, 1); pool.used.push(x); return x; };
  const honorPic = honorsSec.length ? takeIf((x) => x.kind !== 'map' && honorsRe.test(imgText(x))) : null;

  // ---- 결정적 순간: 그림 배정(지명 → 날짜 → 날짜 없는 그림 순)
  const moments = heroList(secs['결정적 순간']).map((m) => ({ ...m, ...splitMomentLabel(m.label) }));
  const groups = moments.length > knobs.moments ? chunk(moments, knobs.moments) : moments.map((m) => [m]);
  const gImg = groups.map(() => null);
  let mapAt = -1, mapBefore = -1;
  // 위치도: 대표 행적지 이름이 나오는 순간에 붙인다
  if (gen.map && hp.place && !hp.memorial) {
    const toks = matchTokens(hp.place, nameStop);
    mapAt = groups.findIndex((g) => g.some((m) => { const t = clean(m.label + ' ' + m.text); return toks.some((k) => t.includes(k)); }));
  }
  // 지명·이름이 맞는 그림(기념 사진도 허용). 위치도를 붙일 순간에 맞는 사진이 있으면 사진을 쓰고 위치도는 바로 앞 장으로
  groups.forEach((g, gi) => {
    const toks = matchTokens(g.map((m) => m.head + ' ' + m.date).join(' '), nameStop);
    if (!toks.length) return;
    if (gi === mapAt && !knobs.placeSplit) return;
    const p = takeIf((x) => /^(photo|map|painting|artifact|memorial)$/.test(x.kind) && toks.some((k) => imgText(x).includes(k)));
    if (!p) return;
    gImg[gi] = p;
    if (gi === mapAt) { mapBefore = gi; mapAt = -1; }
  });
  if (gen.map && hp.place && !hp.memorial && mapAt < 0 && mapBefore < 0 && !knobs.placeAlone && groups.length) mapAt = gImg.findIndex((x) => !x) >= 0 ? gImg.findIndex((x) => !x) : 0;
  // 날짜가 맞는 사진
  let carry = null;
  const keys = groups.map((g) => {
    const m = g[0];
    const yy = (m.date + ' ' + m.label + ' ' + m.text).match(/(\d{3,4})년/);
    if (yy) carry = +yy[1];
    else {
      // 해가 안 적힌 날짜("9월 25일")는 생애 연표에서 같은 달·날의 해를 찾는다
      const md = (m.date + ' ' + m.label + ' ' + m.text).match(/(\d{1,2})월\s*(\d{1,2})일/);
      const tl = (gen.timeline && gen.timeline.items) || [];
      const hit = md && tl.find((t) => new RegExp(`\\d{3,4}-0?${md[1]}-0?${md[2]}(?!\\d)|${md[1]}월\\s*${md[2]}일`).test(t.when));
      if (hit) carry = +hit.when.match(/\d{3,4}/)[0];
    }
    return stageDayKey(m.date + ' ' + m.label + ' ' + m.text, carry);
  });
  const known = keys.filter((k) => k != null);
  const first = known.length ? Math.min(...known) : null, last = known.length ? Math.max(...known) : null;
  const cand = pool.left.filter((x) => /^(photo|map|painting|artifact)$/.test(x.kind));
  const free = [];
  for (const p of cand) {
    const k = heroImageKey(p);
    if (k == null) { free.push(p); continue; }
    if (first == null || k < first - 400 || k > last + 400) continue;   // 동떨어진 시기의 사진은 결정적 순간에 쓰지 않는다
    let best = -1, bc = Infinity;
    keys.forEach((kk, gi) => { if (kk == null || gImg[gi] || gi === mapAt) return; const c = Math.abs(kk - k); if (c < bc) { bc = c; best = gi; } });
    // 같은 주(7일 안)에 찍은 사진만 그 순간에. 같은 시기지만 날이 먼 사진은 생애·시대 배경 장에서 쓴다
    if (best >= 0 && bc <= 7) { gImg[best] = p; pool.left.splice(pool.left.indexOf(p), 1); pool.used.push(p); }
  }
  // 둘째 차례: 아직 그림 없는 순간에, 날짜가 가장 가까운(45일 안) 같은 시기 사진을
  for (const p of cand.filter((x) => pool.left.includes(x) && heroImageKey(x) != null)) {
    const k = heroImageKey(p);
    let best = -1, bc = Infinity;
    keys.forEach((kk, gi) => { if (kk == null || gImg[gi] || gi === mapAt) return; const c = Math.abs(kk - k); if (c < bc) { bc = c; best = gi; } });
    if (best >= 0 && bc <= 45) { gImg[best] = p; pool.left.splice(pool.left.indexOf(p), 1); pool.used.push(p); }
  }
  // 날짜 없는(또는 같은 시기) 그림은 빈 순간에 고르게
  const empty = gImg.map((x, i) => (x || i === mapAt ? -1 : i)).filter((i) => i >= 0);
  const nFree = Math.min(free.length, empty.length);
  for (let i = 0; i < nFree; i++) {
    const at = empty[Math.min(empty.length - 1, Math.round(i * empty.length / nFree))];
    if (gImg[at]) continue;
    gImg[at] = free[i]; pool.left.splice(pool.left.indexOf(free[i]), 1); pool.used.push(free[i]);
  }

  // 기억과 기념 그림, 생애 그림, 함께한 사람들 그림
  const memory = heroItems(secs['기억과 기념']);
  let memoryImg = memory.length ? (takeIf((x) => x.kind === 'memorial') || takeIf((x) => /^(photo|artifact)$/.test(x.kind) && /기념|동상|묘역|묘비|현충|추모|이름을\s*(딴|이은)|기념관|기념비/.test(imgText(x)))) : null;
  const lifeItems = heroItems(secs['생애']);
  const lifeToks = matchTokens(lifeItems.map((x) => x.label + ' ' + x.text).join(' '), nameStop).filter((t) => t.length >= 3);
  const lifeImg = lifeItems.length ? (takeIf((x) => x.kind === 'portrait') || takeIf((x) => x.kind === 'photo' && lifeToks.some((k) => imgText(x).includes(k)))) : null;
  const companions = heroList(secs['함께한 사람들']);
  const compToks = companions.flatMap((c) => matchTokens(c.label.replace(/\([^()]*\)/g, ' '), nameStop)).filter((t) => t.length >= 2);
  const compImg = companions.length && compToks.length ? takeIf((x) => x.kind !== 'map' && compToks.some((k) => imgText(x).includes(k))) : null;
  // 남은 사진: 결정적 순간보다 뒤(훗날)의 사진은 기억과 기념에, 앞선 시기 사진은 시대 배경에
  if (!memoryImg && memory.length) memoryImg = takeIf((x) => x.kind === 'photo' && last != null && (heroImageKey(x) ?? -Infinity) > last + 400);
  const era = heroItems(secs['시대 배경']);
  const eraImg = era.length ? takeIf((x) => x.kind === 'photo' && first != null && (heroImageKey(x) ?? Infinity) < first) : null;

  // ---- 표지
  const lessonHeads = lessons.map((l) => clean(l.label || '').split(/\s+[—–]\s+/)[0]).filter(Boolean);
  S('title', 'title', title, [], `${title}. ${ctx.subtitle}\n한 줄 소개: ${oneLine}` + (portrait ? `\n표지 그림: ${portrait.desc || portrait.title}` : ''),
    `안녕하십니까. 오늘 정신전력교육에서는 ${nameJ('을', '를')} 만나 보겠습니다. ${speak(oneLine)}`,
    ['인사 후 오늘 교육 시간(약 50분)과 진행 순서(생애 → 결정적 순간 → 교훈 → 토의 → 퀴즈)를 안내'], portrait ? { image: portrait.image } : {});
  // ---- 교관 참고(발표용 아님)
  const briefing = [];
  const bq = [];
  for (const l of (secs['한 줄 소개'] || { lines: [] }).lines) { if (/^\s*>/.test(l)) bq.push(l.replace(/^\s*>\s?/, '')); else if (bq.length && bq[bq.length - 1] !== '') bq.push(''); }
  const blocks = bq.join('\n').split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
  for (const b of blocks) {
    // 굵은 머리말("**확인된 사실** …")은 refToTitle()이 굵은 표시를 지우기 전에 떼어 둔다
    const bm = b.match(/^\*\*([^*]+?)\*\*\s*[:：]?\s*([\s\S]*)$/);
    let t = (bm ? bm[2] : b).replace(/\n\s*[-*]\s+/g, ' · ').replace(/^\s*[-*]\s+/, '').replace(/\s+/g, ' ');
    // (→ k29) 같은 상호 참조는 덱 이름으로
    t = t.replace(/\(→\s*([kw]\d+)\)/g, (m, num) => { const h = [...heroIndex().values()].find((x) => x.num === num); return h ? `('${h.title}' 덱)` : ''; });
    t = refToTitle(t.replace(/\s*\(`?research\/heroes\/EXCLUDED\.md`?(?:,\s*[^)]*)?\)/g, ''));
    if (bm) { briefing.push({ label: clean(bm[1]).replace(/[:：]$/, ''), text: t }); continue; }
    const lm = t.match(/^(교육 (?:전 참고|시 유의)[^:：]*)[:：]\s*(.*)$/);
    briefing.push(lm ? { label: clean(lm[1]).replace(/[:：]$/, ''), text: clean(lm[2]) } : { label: '자료 안내', text: clean(t) });
  }
  // 머리말만 있는 상자 제목("교육 전 참고 — …")은 다음 항목과 합치지 않고 제목 항목으로 둔다
  for (const b of briefing) if (!b.text && /교육\s*(?:전\s*참고|시\s*유의)/.test(b.label)) { b.text = '아래 사실과 쟁점을 확인하고 교육 범위와 표현을 정해 두십시오.'; }
  if (living) briefing.push({ label: '생존 인물', text: '공개된 공적 행적만 다룬다. 교육 중 가족·건강·근황 등 사생활을 묻거나 덧붙이지 않는다.' });
  if (briefing.length) {
    // 긴 안내 상자는 장 안에 다 들어가지 않으므로 각 항목의 첫 문장만 싣고, 전문은 발표자 노트(아래)와 사이트 상자에 둔다
    const total = briefing.reduce((n, b) => n + (b.label || '').length + b.text.length, 0);
    const firstSentence = (x) => { const m = x.match(/^(.{20,110}?(?:다|요|음)\.)(?=\s|$)/); const f = m ? m[1] : x.length > 90 ? x.slice(0, 88).replace(/\s+\S*$/, '') + '…' : x; return f.length < x.length && !/…$/.test(f) ? f + ' …' : f; };
    const shown = total > 520 ? [...briefing.map((b) => ({ ...b, text: firstSentence(b.text) })), { label: '전문', text: '발표자 노트와 사이트의 「교육 전 참고」 상자에 있다.' }] : briefing;
    S('briefing', 'bullets', '교관 참고 — 발표 전 확인(발표용 아님)', shown, '[교관 참고 — 발표용 아님, 슬라이드 쇼에서 숨김]\n' + briefing.map((b) => `- ${b.label ? b.label + ': ' : ''}${b.text}`).join('\n'),
      '이 장은 교관 참고용이라 교육 중에는 띄우지 않습니다(슬라이드 쇼에서 숨김). 교육 전에 다음 내용을 확인해 두십시오. ' + briefing.map((b) => speak((b.label ? b.label + ': ' : '') + b.text)).join(' '),
      ['교관 참고용 장: 발표하지 않음(PPTX에서 숨김 처리)', '교육 범위와 표현을 미리 정해 두기']);
  }
  // ---- 학습 목표·도입 질문
  const objectives = [
    `${name}의 시대 배경과 ${many ? '주요 행적' : '생애'}을 설명할 수 있다.`,
    `${name}의 결정적 순간과 그 행동의 의미를 말할 수 있다.`,
    lessons.length && `정신전력 교훈${lessonHeads.length ? `(${lessonHeads.slice(0, 3).join('·')})` : ''}을 우리 부대 생활과 연결할 수 있다.`,
    secHas(secs['사례 토의']) && '사례 토의로 비슷한 상황에서 내가 할 행동을 정할 수 있다.'
  ].filter(Boolean);
  S('objectives', 'objectives', '학습 목표', objectives.map((t) => ({ text: t })), '학습 목표(교육 설계용 문장, 사실 서술 아님)\n' + objectives.map((t, i) => `${i + 1}. ${t}`).join('\n'),
    '오늘 교육을 마치면 여러분이 할 수 있어야 할 것을 먼저 말씀드리겠습니다. ' + objectives.map((t, i) => `${ORD[i] || i + 1 + '번째'}, ${speak(t)}`).join(' '),
    ['목표를 한 줄씩 짚고, 교육 끝 정리에서 다시 확인하겠다고 예고']);
  if (q1) {
    S('intro', 'text', '도입 질문', [{ label: '생각해 봅시다', text: q1 }],
      `도입 질문: ${q1}\n정답을 찾기보다 생각을 끌어내는 질문이다. 교육 마지막 '정리'에서 다시 묻는다.`,
      `본격적으로 들어가기 전에 질문 하나 드리겠습니다. ${speak(q1)} 정답을 찾기보다 떠오르는 생각을 편하게 말해 보십시오.`,
      ['질문을 천천히 두 번 읽기', '2~3명에게 30초씩 답변 듣기', '답을 정리하지 말고 교육 끝에 다시 묻겠다고 예고']);
  }
  // ---- 시대 배경
  if (era.length) {
    const say = `먼저 ${name}의 시대 배경부터 보겠습니다. ` + sayList(era);
    const cues = ['핵심 한두 줄만 짚기', '“이 시대에 군인이었다면 무엇이 가장 두려웠을까?” 짧게 묻기'];
    if (eraImg) S('era', 'image-side', '시대 배경', era.map((x) => toItem(x, 120)), hNotes(era), say, cues, { image: eraImg.image });
    else S('era', 'bullets', '시대 배경', era.map((x) => toItem(x, 150)), hNotes(era), say, cues);
  }
  // ---- 생애 연표
  if (gen.timeline) {
    const img = pool.useGenerated(gen.timeline, 'generated-timeline');
    S('chronology', 'chart', many ? '연표' : '생애 연표', [], '[연표]\n' + gen.timeline.items.map((t) => `- ${t.when}: ${t.what}`).join('\n'),
      `${name}의 ${many ? '발자취' : '생애'}를 연표로 먼저 훑어보겠습니다. ` + gen.timeline.items.slice(0, 12).map((t) => speak(`${t.when}, ${t.what}.`)).join(' '),
      ['연표 전체를 한 번 훑고, 다음 장부터 자세히 본다고 안내'], { image: img });
  }
  // ---- 생애
  if (lifeItems.length) {
    const len = lifeItems.reduce((a, x) => a + (x.text || '').length, 0);
    const parts = knobs.life2 && (lifeItems.length >= 5 || (lifeItems.length >= 3 && len > 900)) ? chunk(lifeItems, 2) : [lifeItems];
    parts.forEach((part, pi) => {
      const ttl = parts.length > 1 ? `생애 (${pi + 1}/${parts.length})` : '생애';
      const say = (pi === 0 ? `${name}의 생애를 따라가 보겠습니다. ` : '생애를 이어서 보겠습니다. ') + sayList(part);
      const cues = pi === 0 ? ['성장·입대 과정에서 오늘의 장병과 닮은 점 찾기'] : ['생애의 전환점을 한 문장으로 정리'];
      if (pi === 0 && lifeImg) S('life', 'image-side', ttl, part.map((x) => toItem(x, 120)), hNotes(part), say, cues, { image: lifeImg.image });
      else S('life', 'bullets', ttl, part.map((x) => toItem(x, 150)), hNotes(part), say, cues);
    });
  }
  // ---- 대표 행적지(결정적 순간에 이름이 나오지 않는 경우)
  const placeSlide = (role, ttl) => {
    const img = pool.useGenerated(gen.map, 'generated-map');
    // 위치 설명: coords_source가 장소 이름 말고 더 알려 주는 것이 있을 때만(연구 자료 경로·같은 말 반복은 뺀다)
    const cs = clean(String(extra.coords_source || '')).replace(/\[[^\]]*\]/g, '').replace(/\s+/g, ' ').trim();
    const est = /^추정/.test(cs);
    let desc = cs.replace(/^(?:추정|대략값|대표 기념지)\s*[—–]\s*/, '').split(/\s+[—–]\s+/)[0].trim();
    const norm = (x) => x.replace(/[\s()'‘’]/g, '');
    if (!desc || REF_RE.test(desc) || /전투사|위키|백과|브리핑|보도|자료/.test(desc) || norm(desc).includes(norm(hp.place)) || norm(hp.place).includes(norm(desc))) desc = '';
    if (desc.length > 140) desc = desc.slice(0, 138).replace(/\s+\S*$/, '') + ' …';
    if (desc && est) desc = '추정: ' + desc;
    S('place', 'map', ttl, [{ label: hp.memorial ? '기념 장소' : '대표 행적지', text: hp.place }, ...(desc && desc !== hp.place ? [{ label: '위치 설명', text: desc }] : [])],
      `위치도(개념): ${hp.place}\n좌표 근거: ${refToTitle(hp.note)}`,
      `지도를 보겠습니다. 표시한 곳은 ${speak(hp.place + '입니다.')}` + (desc ? ' ' + speak(desc) : '') + ' 지도는 대표 위치를 보여 주는 개념도입니다.',
      ['지도에서 지점을 가리키며 설명', '지도는 개념도이며 정확한 위치·범위가 아님을 안내'], { image: img });
  };
  if (gen.map && hp.place && !hp.memorial && mapAt < 0 && mapBefore < 0) placeSlide('place', '대표 행적지');
  // ---- 결정적 순간
  groups.forEach((g, gi) => {
    if (gi === mapBefore) placeSlide('place', '대표 행적지');
    const n0 = moments.indexOf(g[0]) + 1;
    const ttl = g.length === 1 ? `결정적 순간 ${n0} · ${g[0].head}` : `결정적 순간 ${n0}~${n0 + g.length - 1}`;
    const say = (gi === 0 ? '이제 결정적 순간을 하나씩 보겠습니다. ' : '') + g.map((m, k) => sayItem(m, `${ORD_N[n0 - 1 + k] || (n0 + k) + '번째'} 순간,`)).join(' ');
    const cues = gi === 0 ? ['순간마다 “내가 그 자리에 있었다면?”을 마음속으로 묻게 하기'] : gi === groups.length - 1 ? ['결정적 순간 전체를 한 문장으로 정리'] : ['이 순간의 선택을 한 문장으로 정리'];
    const notes = hNotes(g, gi === groups.length - 1 ? moments.memo : '');
    const img = gi === mapAt ? pool.useGenerated(gen.map, 'generated-map') : gImg[gi] && gImg[gi].image;
    if (g.length === 1) {
      const m = g[0];
      const body = [{ ...(m.date ? { label: m.date } : {}), text: brief(m.text, img ? 170 : 190) }, ...(m.children.length ? [{ text: '', sub: m.children.map((c) => short(c, 100)) }] : [])].filter((x) => x.text || (x.sub && x.sub.length));
      if (img) S('moment', gi === mapAt ? 'map' : 'image-side', ttl, body, notes + (gi === mapAt ? `\n위치도(개념): ${hp.place}` : ''), say, cues, { image: img });
      else S('moment', 'text', ttl, body, notes, say, cues);
    } else {
      const body = g.map((m) => ({ label: [m.head, m.date].filter(Boolean).join(' · '), text: short(m.text, 120) }));
      if (img) S('moment', gi === mapAt ? 'map' : 'image-side', ttl, body, notes, say, cues, { image: img });
      else S('moment', 'timeline', ttl, body, notes, say, cues);
    }
  });
  // ---- 함께한 사람들
  if (companions.length) {
    const say = `${name}${isKo ? (jong(lastHangul(name) || '가') > 0 ? '과' : '와') : '와'} 함께한 사람들입니다. ` + companions.map((c) => sayItem(c)).join(' ');
    const cues = ['한 사람의 영웅 뒤에 함께한 전우·부대가 있었음을 강조', '“우리 분대에서 나는 누구의 전우인가?” 묻기'];
    // 카드가 많으면 한 줄 안팎으로 자른다(전문은 노트·대본에)
    const clip = (t, max) => { t = short(t, max); return t.length > max ? t.slice(0, max).replace(/\s+\S*$/, '') + ' …' : t; };
    const card = (c, max) => ({ label: c.label || '', text: clip(c.text, max) });
    if (compImg) S('companions', 'image-side', '함께한 사람들', companions.map((c) => card(c, 90)), hNotes(companions), say, cues, { image: compImg.image });
    else if (companions.length >= 6) S('companions', 'bullets', '함께한 사람들', companions.map((c) => card(c, 90)), hNotes(companions), say, cues);
    else S('companions', 'person', '함께한 사람들', companions.map((c) => card(c, [140, 140, 140, 140, 110, 80][companions.length])), hNotes(companions), say, cues);
  }
  // ---- 남긴 말(인용 장)
  const { groups: qg, all: qall } = heroQuotes(secs['남긴 말']);
  if (qg.length) {
    const nq = Math.min(knobs.quotes, qg.length);
    for (let i = 0; i < nq; i++) {
      const mine = i === nq - 1 ? qg.slice(i) : [qg[i]];
      const g = mine[0];
      const body = [{ text: g.quotes[0].main, label: g.attr }];
      if (g.quotes[0].orig) body.push({ label: '원문', text: g.quotes[0].orig });
      g.quotes.slice(1).forEach((q) => body.push({ text: '“' + q.main + '”' }));
      mine.slice(1).forEach((o) => body.push({ label: o.attr, text: '“' + o.quotes[0].main + '”' }));
      const say = (i === 0 ? '기록으로 남은 말을 함께 읽어 보겠습니다. ' : '남은 말을 하나 더 읽어 보겠습니다. ') +
        mine.map((o) => `${speak(o.attr.replace(/\s*[—–]\s*/, '. ') + '.')} ${o.quotes.map((q) => speakQuote(q.main)).join(' ')}`).join(' ');
      S('quote', 'quote', nq > 1 ? `남긴 말 (${i + 1}/${nq})` : '남긴 말', body,
        '[남긴 말 — 출처가 붙은 직접 인용만 장에 실음]\n' + mine.map((o) => '- ' + o.quotes.map((q) => q.raw).join(' / ')).join('\n') + (i === nq - 1 ? '\n[절 전체(장에 싣지 않은 간접 인용·미확인 포함)]\n' + qall.map((x) => '- ' + x).join('\n') : ''),
        say, ['인용문을 천천히 읽은 뒤 5초 멈추기', '“이 말을 우리 부대 생활에 옮긴다면?” 1~2명에게 묻기']);
    }
  }
  // ---- 훈장과 추서
  if (honorsSec.length) {
    const say = '나라가 이 공을 어떻게 기렸는지 보겠습니다. ' + sayList(honorsSec);
    const cues = ['훈장의 이름보다 “무엇을 기린 것인가”를 강조'];
    if (honorPic) S('honors', 'image-side', '훈장과 추서', honorsSec.map((x) => toItem(x, 110)), hNotes(honorsSec), say, cues, { image: honorPic.image });
    else S('honors', 'bullets', '훈장과 추서', honorsSec.map((x) => toItem(x, 140)), hNotes(honorsSec), say, cues);
  }
  // ---- 기억과 기념
  if (memory.length) {
    const say = `우리는 ${nameJ('을', '를')} 어떻게 기억하고 있을까요? ` + sayList(memory);
    const cues = ['가까운 기념 시설·행사가 있으면 소개', '“우리가 기억해야 하는 이유는?” 묻기'];
    const memMap = gen.map && hp.memorial && !memoryImg;
    if (memMap) S('memory', 'map', '기억과 기념', memory.map((x) => toItem(x, 110)), hNotes(memory) + `\n위치도(개념): 기념 장소 — ${hp.place}`, say, cues, { image: pool.useGenerated(gen.map, 'generated-map') });
    else if (memoryImg) S('memory', 'image-side', '기억과 기념', memory.map((x) => toItem(x, 110)), hNotes(memory), say, cues, { image: memoryImg.image });
    else S('memory', 'bullets', '기억과 기념', memory.map((x) => toItem(x, 140)), hNotes(memory), say, cues);
    if (gen.map && hp.place && hp.memorial && !memMap) placeSlide('place', '기념 장소');
  } else if (gen.map && hp.place && hp.memorial) placeSlide('place', '기념 장소');
  // ---- 리더십·정신 분석 · 교훈 · 배울 점 · 오늘의 나에게
  const lead = heroList(secs['리더십·정신 분석']);
  if (lead.length) S('leadership', 'lesson', '리더십·정신 분석', lead.map((x) => toItem(x, 130)), hNotes(lead),
    `${name}의 리더십과 정신을 분석해 보겠습니다. ` + lead.map((x, i) => sayItem(x, (ORD[i] || (i + 1) + '번째') + ',')).join(' '),
    ['항목마다 “우리 부대라면?” 한 번씩 묻기', '읽은 뒤 5초 멈추기']);
  if (lessons.length) S('lesson', 'lesson', '정신전력 교훈', lessons.map((x) => toItem({ ...x, label: stripRefs(x.label), text: stripRefs(x.text) }, 130)), hNotes(lessons),
    '오늘 교육의 핵심, 정신전력 교훈입니다. ' + lessons.map((x, i) => sayItem(x, (ORD[i] || (i + 1) + '번째') + ',')).join(' '),
    ['교훈마다 우리 부대 생활에서 떠오르는 사례 하나씩 묻기', '교훈 문장을 함께 소리 내어 읽기']);
  const learnH = heroList(secs['우리 군이 배울 점']);
  if (learnH.length) S('learn', 'bullets', '우리 군이 배울 점', learnH.map((x) => toItem(x, learnH.length > 4 ? 110 : 130)), hNotes(learnH),
    '우리 군이 배울 점을 정리해 보겠습니다. ' + sayList(learnH), ['오늘날 우리 부대 임무와 연결해 설명', '시대가 다르므로 그대로 옮길 수 없다는 점도 짚기']);
  const pledge = heroList(secs['오늘의 나에게']);
  if (pledge.length) S('pledge', 'objectives', '오늘의 나에게', pledge.map((x) => ({ ...(x.label ? { label: x.label } : {}), text: short(x.text, 150) })), hNotes(pledge),
    '오늘 배운 것을 내 생활로 가져와 보겠습니다. ' + pledge.map((x, i) => `${ORD[i] || i + 1 + '번째'}, ${sayItem(x)}`).join(' '),
    ['한 가지를 골라 오늘 바로 실천할 것을 정하게 하기', '1~2명에게 고른 것을 발표하게 하기']);
  // ---- 사례 토의 · 토의 · 퀴즈 · (관련 전투) · 정리 · 출처
  const rel = (Array.isArray(fm.related_battles) ? fm.related_battles : []).map((id) => battleIndex().get(String(id).trim())).filter(Boolean);
  commonTail(ctx, S, knobs, {
    beforeSummary: () => {
      if (!rel.length) return;
      S('related', 'person', '관련 전투', rel.map((b) => ({ label: b.title + ' (전투사 덱)', text: [[b.date.split(/\s*[~/]\s*/)[0], b.place.split(/[,，]/)[0]].filter(Boolean).join(' · '), short(b.oneLine, 110)].filter(Boolean).join(' — ') })),
        '[관련 전투 — 전투사 덱으로 이어서 교육할 수 있음]\n' + rel.map((b) => `- ${b.title}: ${b.file} (덱 id: ${b.id})`).join('\n'),
        `${name}${isKo ? (jong(lastHangul(name) || '가') > 0 ? '과' : '와') : '와'} 관련된 전투는 전투사 교육 자료로 따로 준비되어 있습니다. ` + rel.map((b) => speak(`${b.title}.`)).join(' ') + ' 더 깊이 공부하고 싶다면 이어서 보시기 바랍니다.',
        ['교관 안내: 대시보드에서 해당 전투사 덱을 열 수 있음', '시간이 부족하면 건너뛰어도 됨']);
    }
  });
  const gfxH = loadGraphics(fm.id);
  if (gfxH.length) applyGraphicSlots(fm.id, slides, gfxH, []);
  creditsSlide(S, slides, pool, gfxH.length ? { gfx: gfxH } : {});
  return slides;
}

// ------------------------------------------------------------------ 실행
fs.mkdirSync(OUT, { recursive: true });
const DIRS = { battles: 'battle', films: 'film', heroes: 'hero' };
const files = Object.keys(DIRS).filter((d) => !KIND || DIRS[d] === KIND).flatMap((d) => {
  const dir = path.join(RESEARCH, d);
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.md') && (d !== 'heroes' || isHeroFile(f))).sort().map((f) => path.join(dir, f)) : [];
}).filter((f) => !FILTERS.length || FILTERS.some((x) => path.basename(f).includes(x)));

/** 덱의 원본 지문: research 파일 + 그림 설명(<id>.json, 만든 시각 제외) + 그림 manifest(참조 포함) (+ 영웅: 관련 전투 파일) */
function sourceHash(file, deck) {
  const h = crypto.createHash('sha1');
  h.update(fs.readFileSync(file));
  const ids = [deck.id.replace(/^(film|battle|hero)-/, '')];
  const gfile = (id) => path.join(SITE, 'img/generated', id + '.json');
  for (const g of [gfile(deck.id), gfile(ids[0])]) if (fs.existsSync(g)) { try { const j = JSON.parse(fs.readFileSync(g, 'utf8')); delete j.generatedAt; h.update(JSON.stringify(j)); } catch { /* 무시 */ } }
  const seenM = new Set();
  const man = (id) => { if (seenM.has(id)) return; seenM.add(id); const m = path.join(SITE, 'img/research', id, 'manifest.json'); if (fs.existsSync(m)) { h.update(fs.readFileSync(m)); manifestRefs(path.dirname(m)).forEach(man); } };
  man(ids[0]);
  // 전술지도(maps.json, 만든 시각 제외)·그래픽 manifest: 있는 자료만(없는 덱의 지문은 예전과 같다)
  const mj = path.join(SITE, 'img/maps', ids[0], 'maps.json');
  if (deck.kind === 'battle' && fs.existsSync(mj)) { try { const j = JSON.parse(fs.readFileSync(mj, 'utf8')); delete j.generatedAt; h.update('maps:' + JSON.stringify(j)); } catch { /* 무시 */ } }
  const gm = path.join(SITE, 'img/graphics', ids[0], 'manifest.json');
  if (fs.existsSync(gm) && (deck.kind !== 'film' || !battleIndex().has(ids[0]))) h.update('graphics:' + fs.readFileSync(gm));
  if (deck.kind === 'hero') for (const s of deck.slides) if (s.role === 'related') for (const b of battleIndex().values()) if (s.notes.includes(b.file)) h.update(b.src);
  return h.digest('hex').slice(0, 16);
}
const stripVolatile = (d) => { const c = { ...d }; delete c.generatedAt; return JSON.stringify(c); };

const made = [], skipped = [], kept = [], legacy = [], same = [];
const seen = new Set();
for (const f of files) {
  let res;
  try { res = buildDeck(f); } catch (e) { skipped.push({ rel: path.relative(ROOT, f), missing: ['파싱 오류: ' + e.message] }); continue; }
  if (res.skip) { skipped.push(res); continue; }
  let deck = res.deck;
  if (seen.has(deck.id)) deck.id = ({ film: 'film-', hero: 'hero-' }[deck.kind] || 'battle-') + deck.id;
  seen.add(deck.id);
  // sourceHash는 source 바로 뒤에 둔다(읽기 쉽게)
  const { id, source, ...restDeck } = deck;
  deck = { id, source, sourceHash: sourceHash(f, deck), ...restDeck };
  const out = path.join(OUT, deck.id + '.json');
  if (fs.existsSync(out)) {
    let old = null;
    try { old = JSON.parse(fs.readFileSync(out, 'utf8')); } catch { /* 깨진 파일은 덮어쓴다 */ }
    if (old && !FORCE && ((old.history && old.history.length) || old.version > 1 || (old.slides || []).some((s) => s.origin === 'instructor'))) { kept.push(deck.id); continue; }
    // sourceHash 없는 예전 덱(검증을 마친 전투·영화 덱)은 --update 때만 다시 만든다
    if (old && !old.sourceHash && !UPDATE && !FORCE) { legacy.push(deck.id); continue; }
    if (old && stripVolatile(old) === stripVolatile(deck)) { same.push(deck.id); continue; }
  }
  fs.writeFileSync(out, JSON.stringify(deck, null, 2) + '\n');
  made.push(`${deck.id} (${deck.slides.length}장, ${deck.slides.reduce((a, s) => a + s.script.minutes, 0)}분)`);
}
console.log(`덱 생성·갱신 ${made.length}개${made.length ? ':\n  ' + made.join('\n  ') : ''}`);
if (same.length) console.log(`바뀐 내용 없음 ${same.length}개(그대로 둠)`);
if (legacy.length) console.log(`예전 덱 그대로 둠 ${legacy.length}개(sourceHash 없음: 검증을 마친 덱 — research에서 다시 만들려면 --update): ${legacy.join(', ')}`);
if (kept.length) console.log(`교관 수정본이라 건너뜀(--force로 덮어쓰기): ${kept.join(', ')}`);
if (MAP_UNUSED.length) console.log(`넣을 장을 찾지 못한 전술지도 단계 ${MAP_UNUSED.length}개:\n  ` + MAP_UNUSED.join('\n  '));
if (GFX_UNUSED.length) console.log(`넣을 장을 찾지 못한 그래픽 ${GFX_UNUSED.length}개:\n  ` + GFX_UNUSED.join('\n  '));
if (skipped.length) console.log(`미완성 자료 건너뜀 ${skipped.length}개:\n  ` + skipped.map((s) => `${s.rel} — 없음: ${s.missing.join(', ')}`).join('\n  '));
