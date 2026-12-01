#!/usr/bin/env node
/**
 * research/INDEX.md 만들기 (npm run index)
 *
 * research/battles/*.md, research/films/*.md, research/heroes/*.md 의 frontmatter와 본문을 읽어 자료 목록 표를 만든다.
 *  - 전투사 표: 번호, 전투명, 구분(국내/국제), 군별, 시대, 날짜, 주제 태그, [확인 필요] 개수, 참고 논문 수
 *  - 영화 표:   번호, 제목, 연도, 감독, 관련 전투, 군별, 주제 태그, [확인 필요] 개수
 * [확인 필요]는 '참고 논문'·'출처' 절 앞 본문에서 `[... 확인 필요 ...]` 표시만 센다(검증 메모·논문 설명은 빼고).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RESEARCH = path.join(ROOT, 'research');
const OUT = path.join(RESEARCH, 'INDEX.md');

function frontmatter(src) {
  const m = src.match(/^---\n([\s\S]*?)\n---\n?/);
  const fm = {};
  if (!m) return { fm, body: src };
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
const arr = (v) => (Array.isArray(v) ? v : v ? [v] : []);
const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim() || '—';
function section(body, name) {
  const m = body.match(new RegExp(`^##\\s+${name}[^\\n]*\\n([\\s\\S]*?)(?=^##\\s|(?![\\s\\S]))`, 'm'));
  return m ? m[1] : '';
}
function checkCount(body) {
  const cut = body.search(/^##\s+(참고 논문|출처)/m);
  const main = cut >= 0 ? body.slice(0, cut) : body;
  return (main.match(/\[[^\]\n]*확인 필요[^\]\n]*\]/g) || []).length;
}
const paperCount = (body) => section(body, '참고 논문').split('\n').filter((l) => /^\s*[-*]\s+\S/.test(l)).length;
function humanDate(d) {
  return String(d || '').replace(/\s*\(([^()]*(?:\([^()]*\))?[^()]*)\)/g, (m, inner) => (inner.length > 10 ? '' : m)).replace(/(\d{3,4})-(\d{2})-(\d{2})/g, (m, y, mo, da) => `${y}.${+mo}.${+da}.`).replace(/(\d{3,4})-(\d{2})(?![\d-])/g, (m, y, mo) => `${y}.${+mo}.`);
}
const GENERIC = new Set(['#국내전투사', '#국제전투사', '#전쟁영화', '#육군', '#해군', '#공군', '#해병대', '#합동', '#합동작전']);
function topicTags(fm) {
  const era = fm.era ? '#' + String(fm.era).replace(/\s+/g, '') : '';
  const themes = new Set(arr(fm.themes).map((t) => '#' + t));
  const tags = arr(fm.tags).filter((t) => !GENERIC.has(t) && t !== era && !themes.has(t)).slice(0, 5);
  return [...arr(fm.themes), ...tags].join(' ');
}
function read(dir) {
  const d = path.join(RESEARCH, dir);
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d).filter((f) => /^[kw]?\d+.*\.md$/.test(f)).sort().map((f) => {
    const src = fs.readFileSync(path.join(d, f), 'utf8');
    const { fm, body } = frontmatter(src);
    return { file: `${dir}/${f}`, num: /^\d/.test(f) ? parseInt(f, 10) : f.match(/^[kw]\d+/)[0], fm, body };
  });
}

const battles = read('battles');
const films = read('films');
const heroes = read('heroes');
const titleOf = new Map(battles.map((b) => [b.fm.id, b.fm.title]));
const numOf = new Map(battles.map((b) => [b.fm.id, b.num]));

const lines = [
  '# 자료 목록 (INDEX)',
  '',
  '> 이 파일은 `npm run index`(tools/build-index.mjs)가 research/ 파일에서 자동으로 만든다. 직접 고치지 말고 원본 파일을 고친 뒤 다시 만든다.',
  '> [확인 필요]는 본문(참고 논문·출처 절 앞)에 남은 미확인 표시 수, 참고 논문은 \'## 참고 논문\' 절의 항목 수다.',
  ''
];
const sum = (xs, f) => xs.reduce((a, x) => a + f(x), 0);
const dom = battles.filter((b) => b.fm.scope !== '국제');
const intl = battles.filter((b) => b.fm.scope === '국제');
lines.push(`전투사 ${battles.length}건(국내 ${dom.length} · 국제 ${intl.length}), 영화 ${films.length}건, 전쟁영웅 ${heroes.length}건 · [확인 필요] 합계 ${sum(battles, (b) => checkCount(b.body)) + sum(films, (f) => checkCount(f.body)) + sum(heroes, (h) => checkCount(h.body))}개 · 참고 논문 합계 ${sum(battles, (b) => paperCount(b.body)) + sum(heroes, (h) => paperCount(h.body))}편`, '');

lines.push('## 전투사', '');
lines.push('| 번호 | 전투명 | 구분 | 군별 | 시대 | 날짜 | 주제 태그 | [확인 필요] | 참고 논문 |');
lines.push('|---:|---|---|---|---|---|---|---:|---:|');
for (const b of battles) {
  const { fm } = b;
  lines.push(`| ${b.num} | [${cell(fm.title)}](${b.file}) | ${cell(fm.scope)} | ${cell(arr(fm.branch).join('·'))} | ${cell(fm.era)} | ${cell(humanDate(fm.date))} | ${cell(topicTags(fm))} | ${checkCount(b.body)} | ${paperCount(b.body)} |`);
}
lines.push('', '## 영화', '');
lines.push('| 번호 | 제목 | 연도 | 감독 | 관련 전투 | 군별 | 주제 태그 | [확인 필요] |');
lines.push('|---:|---|---:|---|---|---|---|---:|');
for (const f of films) {
  const { fm } = f;
  const rel = arr(fm.related_battle).filter(Boolean).map((id) => (titleOf.has(id) ? `[${titleOf.get(id)}](battles/${fs.readdirSync(path.join(RESEARCH, 'battles')).find((x) => parseInt(x, 10) === numOf.get(id))})` : id)).join(', ');
  lines.push(`| ${f.num} | [${cell(fm.title)}](${f.file}) | ${cell(fm.year)} | ${cell(fm.director)} | ${rel || '—'} | ${cell(arr(fm.branch).join('·'))} | ${cell(topicTags(fm))} | ${checkCount(f.body)} |`);
}
lines.push('', '## 전쟁영웅', '');
lines.push('| 번호 | 인물 | 구분 | 군별 | 시대 | 관련 전투 | 주제 태그 | [확인 필요] | 참고 논문 |');
lines.push('|---|---|---|---|---|---|---|---:|---:|');
for (const h of heroes) {
  const { fm } = h;
  const rel = arr(fm.related_battles).filter(Boolean).map((id) => titleOf.get(id) || id).join(', ');
  lines.push(`| ${h.num} | [${cell(fm.title)}](${h.file}) | ${cell(fm.scope)} | ${cell(arr(fm.branch).join('·'))} | ${cell(fm.era)} | ${cell(rel)} | ${cell(topicTags(fm))} | ${checkCount(h.body)} | ${paperCount(h.body)} |`);
}
lines.push('');
fs.writeFileSync(OUT, lines.join('\n'));
console.log(`research/INDEX.md: 전투사 ${battles.length}건, 영화 ${films.length}건, 전쟁영웅 ${heroes.length}건`);
