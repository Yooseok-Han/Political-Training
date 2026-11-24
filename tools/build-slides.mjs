#!/usr/bin/env node
/**
 * site/data/decks/*.json → site/slides/<id>.pptx  (npm run slides)
 *
 *   node tools/build-slides.mjs              # 모든 덱
 *   node tools/build-slides.mjs myeongnyang  # id에 해당 글자가 들어간 덱만
 *
 * 디자인은 site/js/deck-render.js(웹 편집기와 같은 코드)가 정한다.
 * site/css/tokens.css가 있으면 그 색·글꼴 변수를 먼저 반영한다.
 * 끝나면 site/data/decks/index.json(덱 목록: 대시보드용)을 다시 쓴다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DeckRender = require(path.join(ROOT, 'site/js/deck-render.js'));
const PptxGenJS = require('pptxgenjs');
const JSZip = require('jszip');

// --decks=<폴더> --out=<폴더>: 시험용(기본: site/data/decks → site/slides)
const optArg = (k, d) => { const a = process.argv.find((x) => x.startsWith('--' + k + '=')); return a ? path.resolve(a.slice(k.length + 3)) : d; };
const DECKS = optArg('decks', path.join(ROOT, 'site/data/decks'));
const OUT = optArg('out', path.join(ROOT, 'site/slides'));
const SITE = path.join(ROOT, 'site');
const MAX_BYTES = 30 * 1024 * 1024;
/** 덱 JSON의 그림 경로(site/ 기준) → 파일 경로. 없으면 null(자리표시로 그린다) */
const missingImages = [];
function resolveImage(src) {
  if (!src || /^(https?:|data:)/.test(src)) return src && src.startsWith('data:') ? { data: src } : null;
  const f = path.resolve(SITE, src.replace(/^\/+/, ''));
  if (!f.startsWith(SITE + path.sep) || !fs.existsSync(f)) { missingImages.push(src); return null; }
  return { path: f };
}
const TOKENS = path.join(ROOT, 'site/css/tokens.css');
const filters = process.argv.slice(2).filter((a) => !a.startsWith('--'));

if (fs.existsSync(TOKENS)) {
  const vars = DeckRender.parseCssVars(fs.readFileSync(TOKENS, 'utf8'));
  const applied = DeckRender.configureFromVars((n) => vars[n]);
  console.log('tokens.css 반영:', Object.keys(applied).length ? JSON.stringify(applied) : '(맞는 변수 없음 — 기본값 사용)');
} else {
  console.log('tokens.css 없음 — deck-render.js 기본 색·글꼴 사용');
}

fs.mkdirSync(OUT, { recursive: true });
const files = fs.readdirSync(DECKS).filter((f) => f.endsWith('.json') && f !== 'index.json').sort();
const index = [];
let built = 0;
const overflowAll = [];
const bigFiles = [];
for (const f of files) {
  const deck = DeckRender.normalizeDeck(JSON.parse(fs.readFileSync(path.join(DECKS, f), 'utf8')));
  index.push({
    id: deck.id, title: deck.title, subtitle: deck.subtitle, kind: deck.kind, scope: deck.scope,
    branch: deck.branch, tags: deck.tags, source: deck.source,
    slides: deck.slides.length, minutes: Math.round(DeckRender.totalMinutes(deck)), version: deck.version,
    json: `data/decks/${deck.id}.json`, pptx: `slides/${deck.id}.pptx`,
    editor: `editor.html?id=${encodeURIComponent(deck.id)}`, script: `script.html?id=${encodeURIComponent(deck.id)}`
  });
  if (filters.length && !filters.some((x) => deck.id.includes(x))) continue;
  const pptx = new PptxGenJS();
  DeckRender.renderPptx(pptx, deck, { resolveImage });
  const buf = await DeckRender.writePptx(pptx, JSZip, 'nodebuffer');
  fs.writeFileSync(path.join(OUT, `${deck.id}.pptx`), buf);
  if (buf.length > MAX_BYTES) bigFiles.push(`${deck.id}.pptx ${(buf.length / 1048576).toFixed(1)}MB`);
  built++;
  for (const o of DeckRender.overflowReport(deck)) overflowAll.push(`${deck.id} #${o.slide} ${o.title} (${o.ref}, ${o.size}pt)`);
}
if (!process.argv.some((a) => a.startsWith('--decks='))) fs.writeFileSync(path.join(DECKS, 'index.json'), JSON.stringify({ generatedAt: new Date().toISOString(), decks: index }, null, 2) + '\n');
console.log(`PPTX ${built}개 → site/slides/  (index.json ${index.length}개)`);
if (overflowAll.length) console.log(`넘침 추정 ${overflowAll.length}건(최소 글자 크기에서도 넘칠 수 있음):\n  ` + overflowAll.join('\n  '));
else console.log('넘침 추정: 없음');
if (missingImages.length) console.log(`그림 파일 없음 ${missingImages.length}건(자리표시로 그림 — npm run graphics 먼저): ` + [...new Set(missingImages)].join(', '));
if (bigFiles.length) { console.log('30MB 넘는 PPTX: ' + bigFiles.join(', ')); process.exitCode = 1; }
