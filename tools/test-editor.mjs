#!/usr/bin/env node
/**
 * 편집기·대본 페이지 점검 (npm run test:editor) — Playwright(Chromium)
 *
 * 실제 Claude API는 부르지 않는다. api.anthropic.com 요청을 가로채 가짜 스트리밍 응답(SSE)을 돌려주고,
 * CDN(jsdelivr)의 PptxGenJS·Anthropic SDK는 로컬 node_modules 파일로 바꿔 끼운다(오프라인 점검).
 * 점검: 렌더링, 직접 편집(글·대본), 추천 프롬프트 추가·수정·삭제·내 프롬프트, 되돌리기, 장 추가·이동·삭제,
 *       Claude 수정안 적용/취소/거절, PPTX·JSON 내보내기, 대본 페이지(인쇄용·.md/.txt), 360px 폭 가로 스크롤,
 *       전쟁영웅 덱(덱 메타·표지 초상·교관 참고 장·대본 페이지),
 *       전술지도 덱(지도 전체 화면 장·노트·이미지 출처, 전투 상세 페이지 단계별 지도 이전·다음·360px)과 그래픽 slot 장(있을 때만),
 *       장 구분 아이콘(퀴즈·토의·교훈·사례 토의 장).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = require('playwright');
const OUTDIR = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-editor-test-'));
const DECK_ID = process.argv[2] || 'myeongnyang-naval-battle';

// ---------------------------------------------------------------- 로컬 SDK 묶음(브라우저용 ESM)
const sdkBundle = path.join(OUTDIR, 'anthropic-sdk.mjs');
execFileSync(path.join(ROOT, 'node_modules/.bin/esbuild'), [
  path.join(ROOT, 'node_modules/@anthropic-ai/sdk/index.mjs'), '--bundle', '--format=esm', '--platform=browser', '--log-level=error', '--outfile=' + sdkBundle
]);
const pptxBundle = path.join(ROOT, 'node_modules/pptxgenjs/dist/pptxgen.bundle.js');

// ---------------------------------------------------------------- 정적 서버(저장소 루트)
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.md': 'text/markdown; charset=utf-8', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
  res.end(req.method === 'HEAD' ? undefined : fs.readFileSync(f));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}/site/`;

// ---------------------------------------------------------------- 점검 도우미
const results = [];
async function check(name, fn) {
  try { await fn(); results.push(['통과', name]); console.log('  ✓', name); }
  catch (e) { results.push(['실패', name, e.message]); console.log('  ✗', name, '—', e.message); }
}
function assert(c, msg) { if (!c) throw new Error(msg); }

function sse(text, stopReason = 'end_turn') {
  const ev = (o) => `event: ${o.type}\ndata: ${JSON.stringify(o)}\n\n`;
  let out = ev({ type: 'message_start', message: { id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } } });
  out += ev({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
  for (let i = 0; i < text.length; i += 400) out += ev({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: text.slice(i, i + 400) } });
  out += ev({ type: 'content_block_stop', index: 0 });
  out += ev({ type: 'message_delta', delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 200 } });
  out += ev({ type: 'message_stop' });
  return out;
}
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS' };

const browser = await chromium.launch();
const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1400, height: 900 } });
let nextReply = null;           // 다음 가짜 응답 { text, stop }
const apiRequests = [];
await ctx.route('https://cdn.jsdelivr.net/npm/pptxgenjs@4.0.1/**', (r) => r.fulfill({ path: pptxBundle, headers: { 'content-type': 'text/javascript', ...CORS } }));
await ctx.route('https://cdn.jsdelivr.net/npm/@anthropic-ai/sdk@1.4.0/+esm', (r) => r.fulfill({ path: sdkBundle, headers: { 'content-type': 'text/javascript', ...CORS } }));
// 웹 글꼴(나눔스퀘어 네오)은 사이트가 직접 제공한다(site/fonts, css/fonts.css) — 따로 막을 외부 요청이 없다.
await ctx.route('https://api.anthropic.com/**', async (r) => {
  const req = r.request();
  if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS });
  apiRequests.push({ headers: req.headers(), body: JSON.parse(req.postData() || '{}') });
  const rep = nextReply || { text: '{}', stop: 'end_turn' };
  return r.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream', ...CORS }, body: sse(rep.text, rep.stop) });
});

const page = await ctx.newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/404|Failed to load resource/.test(m.text())) pageErrors.push(m.text()); });
const deckState = () => page.evaluate(() => JSON.parse(JSON.stringify(window.DeckEditor.state.deck)));
const histLen = async () => (await deckState()).history.length;

console.log(`편집기 점검: ${BASE}editor.html?id=${DECK_ID}`);
const original = JSON.parse(fs.readFileSync(path.join(ROOT, 'site/data/decks', DECK_ID + '.json'), 'utf8'));

await check('렌더링: 장 목록·미리보기·폼', async () => {
  await page.goto(`${BASE}editor.html?id=${DECK_ID}`);
  await page.waitForFunction((n) => document.querySelectorAll('#thumbs li').length === n, original.slides.length, { timeout: 10000 });
  assert(await page.locator('#preview .dr-slide').count() === 1, '미리보기 없음');
  assert((await page.locator('#deckTitle').textContent()).includes(original.title), '덱 제목 표시 안 됨');
  assert(await page.locator('#preview .dr-text.dr-over').count() === 0, '미리보기에 넘침 표시');
  await page.screenshot({ path: path.join(OUTDIR, '01-editor.png') });
});

await check('좋아요·1:1 문의 버튼 자리(feedback.js 없으면 비활성)', async () => {
  const has = fs.existsSync(path.join(ROOT, 'site/js/feedback.js'));
  await page.waitForTimeout(300);
  const dis = await page.locator('#likeBtn').isDisabled();
  assert(has ? true : dis, 'feedback.js가 없는데 버튼이 켜져 있음');
  assert(await page.locator('#inquiryBtn').count() === 1, '1:1 문의 버튼 없음');
});

await check('직접 편집: 3번 장 제목·항목 고치고 저장 → 기록·origin', async () => {
  await page.click('#thumbs li:nth-child(3) button');
  await page.click('#preview [data-ref="title"]');
  assert(await page.evaluate(() => document.activeElement.id) === 'fTitle', '미리보기 클릭 → 제목 칸 이동 안 됨');
  await page.fill('#fTitle', '배경 (교관 수정)');
  await page.locator('#items .item-box').first().locator('[data-f="text"]').fill('교관이 고친 첫 항목');
  assert((await page.locator('#preview').textContent()).includes('배경 (교관 수정)'), '미리보기 실시간 반영 안 됨');
  assert(await page.locator('#dirtyMark').isVisible(), '저장 안 된 표시 없음');
  await page.locator('#panel-content .saveDraft').click();
  const d = await deckState();
  assert(d.history.length === 1 && d.history[0].kind === 'direct', '기록 안 쌓임');
  assert(d.slides[2].title === '배경 (교관 수정)' && d.slides[2].origin === 'instructor', 'origin/제목 반영 안 됨');
});

await check('대본 편집: 시간·대본·진행 신호 저장', async () => {
  await page.click('#tab-script');
  await page.fill('#sText', '교관이 직접 고친 대본입니다.');
  await page.fill('#sMinutes', '6');
  await page.fill('#sCues', '질문 던지기\n잠시 멈추기');
  await page.locator('#panel-script .saveDraft').click();
  const d = await deckState();
  const sc = d.slides[2].script;
  assert(sc.text === '교관이 직접 고친 대본입니다.' && sc.minutes === 6 && sc.cues.length === 2, '대본 저장 안 됨');
  assert(d.history.length === 2 && /발표 대본/.test(d.history[1].changeSummary), '대본 변경 기록 없음');
});

await check('추천 프롬프트: 추가·수정·삭제·내 프롬프트 저장/내보내기', async () => {
  await page.click('#tab-prompts');
  const before = (await deckState()).slides[2].prompts.length;
  await page.fill('#pLabel', '우리 대대');
  await page.fill('#pText', '배경을 우리 대대 상황과 연결해줘');
  await page.click('#pAddSlide');
  let d = await deckState();
  assert(d.slides[2].prompts.length === before + 1, '프롬프트 추가 안 됨');
  const row = page.locator('#slidePrompts li', { hasText: '우리 대대' });
  await row.locator('[data-act="edit"]').click();
  await page.locator('#slidePrompts li.editing [data-e="text"]').fill('배경을 우리 대대 훈련과 연결해줘');
  await page.locator('#slidePrompts li.editing [data-act2="ok"]').click();
  d = await deckState();
  assert(d.slides[2].prompts.some((p) => p.text === '배경을 우리 대대 훈련과 연결해줘'), '프롬프트 수정 안 됨');
  page.once('dialog', (dl) => dl.accept());
  await page.locator('#slidePrompts li').first().locator('[data-act="del"]').click();
  d = await deckState();
  assert(d.slides[2].prompts.length === before, '프롬프트 삭제 안 됨');
  await page.locator('#slidePrompts li', { hasText: '우리 대대' }).locator('[data-act="keep"]').click();
  await page.fill('#pLabel', '내 것'); await page.fill('#pText', '내가 자주 쓰는 요청');
  await page.click('#pAddMy');
  const my = await page.evaluate(() => JSON.parse(localStorage.getItem('deck-editor:my-prompts') || '[]'));
  assert(my.length === 2, '내 프롬프트 저장 안 됨: ' + my.length);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#exportMy')]);
  const f = path.join(OUTDIR, 'my-prompts.json'); await dl.saveAs(f);
  assert(JSON.parse(fs.readFileSync(f, 'utf8')).prompts.length === 2, '내 프롬프트 JSON 내보내기 내용 다름');
  await page.setInputFiles('#importMy', { name: 'p.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ prompts: [{ label: '공유', text: '다른 교관이 준 프롬프트' }] })) });
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('deck-editor:my-prompts')).length === 3);
});

await check('되돌리기: 마지막 변경(프롬프트 삭제) 복구', async () => {
  const n = await histLen();
  const before = (await deckState()).slides[2].prompts.length;
  await page.click('#undoBtn');
  const d = await deckState();
  assert(d.history.length === n - 1 && d.slides[2].prompts.length === before + 1, '되돌리기 안 됨');
});

await check('장 추가·이동·삭제', async () => {
  const n = (await deckState()).slides.length;
  await page.selectOption('#newLayout', 'discussion');
  await page.click('#addSlide');
  let d = await deckState();
  assert(d.slides.length === n + 1 && d.slides[3].layout === 'discussion', '장 추가 안 됨');
  await page.click('#upSlide');
  d = await deckState();
  assert(d.slides[2].title === '새 장', '위로 이동 안 됨');
  page.once('dialog', (dl) => dl.accept());
  await page.click('#delSlide');
  d = await deckState();
  assert(d.slides.length === n, '삭제 안 됨');
});

function proposalFrom(d, edit) {
  const out = { changeSummary: '', title: d.title, subtitle: d.subtitle, tags: d.tags, deckPrompts: d.deckPrompts, slides: JSON.parse(JSON.stringify(d.slides)) };
  edit(out);
  return JSON.stringify(out);
}

const imgIdx = original.slides.findIndex((s) => s.image && s.image.src);
const tblIdx = original.slides.findIndex((s) => s.layout === 'table');
if (imgIdx >= 0 || tblIdx >= 0) {
  await check('그림·표 장: 미리보기 그림 표시, 그림·표 칸 편집', async () => {
    await page.click('#tab-content');
    if (imgIdx >= 0) {
      await page.click(`#thumbs li:nth-child(${imgIdx + 1}) button`);
      await page.waitForFunction(() => { const i = document.querySelector('#preview img.dr-img'); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 10000 });
      assert(await page.locator('#imageFields').isVisible(), '그림 칸이 안 보임');
      assert((await page.inputValue('#fImageSrc')) === original.slides[imgIdx].image.src, '그림 경로 칸 값 다름');
      await page.fill('#fImageCredit', '교관이 고친 출처');
      assert((await page.locator('#preview').textContent()).includes('교관이 고친 출처'), '그림 출처 미리보기 반영 안 됨');
      await page.locator('#panel-content .discardDraft').click();
    }
    if (tblIdx >= 0) {
      await page.click(`#thumbs li:nth-child(${tblIdx + 1}) button`);
      assert(await page.locator('#tableFields').isVisible(), '표 칸이 안 보임');
      const t = await page.inputValue('#fTable');
      assert(t.split('\n').length === original.slides[tblIdx].table.rows.length + 1, '표 글 행 수 다름');
      await page.fill('#fTable', t + '\n시험 행 | 가 | 나');
      assert((await page.locator('#preview').textContent()).includes('시험 행'), '표 미리보기 반영 안 됨');
      await page.locator('#panel-content .discardDraft').click();
    }
    assert(!(await page.locator('#dirtyMark').isVisible()), '변경 취소 후에도 저장 안 된 표시');
  });
}

await check('Claude 요청(가짜 응답): 수정안 표시 → 취소', async () => {
  await page.locator('#keyBox summary').click();
  await page.fill('#apiKey', 'sk-ant-test-dummy');
  await page.click('#thumbs li:nth-child(2) button');
  const d = await deckState();
  nextReply = { text: proposalFrom(d, (o) => { o.changeSummary = '2번 장 도입 질문을 쉽게 바꿈'; o.slides[1].body[0].text = '어려울 때 우리는 무엇을 먼저 봐야 할까?'; o.slides[1].origin = 'instructor'; }), stop: 'end_turn' };
  await page.selectOption('#target', 'slide');
  await page.fill('#promptText', '도입 질문을 더 쉽게 바꿔줘');
  await page.click('#runPrompt');
  await page.waitForSelector('#proposalBar:not([hidden])', { timeout: 15000 });
  assert(await page.locator('#thumbs li.changed').count() === 1, '바뀐 장 강조 수가 1이 아님');
  assert((await page.locator('#proposalSummary').textContent()).includes('2번 장'), '변경 요약 표시 안 됨');
  const req = apiRequests.at(-1).body;
  assert(req.model === 'claude-opus-5-5', '모델이 다름: ' + req.model);
  assert(req.output_config && req.output_config.format && req.output_config.format.type === 'json_schema', 'output_config.format 없음');
  assert(req.stream === true, '스트리밍 아님');
  assert(/<current_deck>/.test(typeof req.system === 'string' ? req.system : JSON.stringify(req.system)), '시스템 프롬프트에 덱 없음');
  const sys = typeof req.system === 'string' ? req.system : JSON.stringify(req.system);
  assert(sys.includes(original.title.slice(0, 2)) && /research_source/.test(sys) && /title:/.test(sys.split('<research_source')[1] || ''), '시스템 프롬프트에 원본 자료 없음');
  await page.screenshot({ path: path.join(OUTDIR, '02-proposal.png') });
  const n = await histLen();
  await page.click('#cancelProposal');
  assert(await page.locator('#proposalBar').isHidden(), '취소 후에도 수정안 표시');
  assert(await histLen() === n && (await deckState()).slides[1].body[0].text === d.slides[1].body[0].text, '취소했는데 덱이 바뀜');
});

await check('추천 프롬프트 클릭 실행 → 적용 → 되돌리기', async () => {
  const d = await deckState();
  nextReply = { text: proposalFrom(d, (o) => { o.changeSummary = '2번 장 대본을 1분 분량으로 줄임'; o.slides[1].script.text = '짧아진 도입 대본입니다.'; o.slides[1].script.minutes = 1; o.slides[1].origin = 'instructor'; }), stop: 'end_turn' };
  await page.click('#tab-prompts');
  await page.locator('#slidePrompts li').first().locator('[data-act="run"]').click();
  await page.waitForSelector('#proposalBar:not([hidden])', { timeout: 15000 });
  const n = await histLen();
  await page.click('#applyProposal');
  let after = await deckState();
  assert(after.history.length === n + 1 && after.history.at(-1).kind === 'prompt', '적용 기록 없음');
  assert(after.slides[1].script.text === '짧아진 도입 대본입니다.', '적용 내용 반영 안 됨');
  assert(after.history.at(-1).previous && after.history.at(-1).previous.slides[1].script.text === d.slides[1].script.text, '이전 버전 저장 안 됨');
  await page.click('#undoBtn');
  after = await deckState();
  assert(after.slides[1].script.text === d.slides[1].script.text, '되돌리기 후 원래 대본 아님');
});

await check('거절(stop_reason=refusal) 안내', async () => {
  nextReply = { text: '', stop: 'refusal' };
  await page.fill('#promptText', '아무 요청');
  await page.click('#runPrompt');
  await page.waitForFunction(() => document.getElementById('aiStatus').classList.contains('err'), null, { timeout: 15000 });
  assert(/거절/.test(await page.locator('#aiStatus').textContent()), '거절 안내 문구 없음');
  assert(await page.locator('#proposalBar').isHidden(), '거절인데 수정안 표시');
});

await check('PPTX 내려받기(브라우저 PptxGenJS)', async () => {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click('#exportPptx')]);
  const f = path.join(OUTDIR, 'browser-export.pptx'); await dl.saveAs(f);
  const out = execFileSync('python3', ['-c', `from pptx import Presentation;p=Presentation(${JSON.stringify(f)});print(len(p.slides));print('[발표 대본' in p.slides[2].notes_slide.notes_text_frame.text);print(sum(1 for s in p.slides for sh in s.shapes if sh.shape_type==13))`]).toString().trim().split('\n');
  const d = await deckState();
  assert(+out[0] === d.slides.length, `장 수 다름 ${out[0]} vs ${d.slides.length}`);
  assert(out[1] === 'True', '노트에 대본 없음');
  // 장 그림 + 장 구분 아이콘(퀴즈·토의·교훈·사례 토의 장 제목 왼쪽)
  const icons = d.noIcons ? 0 : d.slides.filter((s) => /^(quiz|discussion|lesson|case)$/.test(s.role)).length;
  const want = d.slides.filter((s) => s.image && s.image.src).length + icons;
  assert(icons > 0, '아이콘이 들어갈 장 없음');
  assert(+out[2] === want, `PPTX 그림 수 ${out[2]} ≠ 그림 장 ${want - icons} + 아이콘 ${icons}`);
  // 글꼴: 나눔스퀘어 네오 굵기별 이름(본문 Regular, 굵게 Bold, 제목 ExtraBold). 굵은 글은 Regular로 쓰지 않는다.
  const faces = JSON.parse(execFileSync('python3', ['-c', `import json;from pptx import Presentation;p=Presentation(${JSON.stringify(f)});c={}
for s in p.slides:
  for sh in s.shapes:
    if sh.has_text_frame:
      for pa in sh.text_frame.paragraphs:
        for r in pa.runs:
          k=(r.font.name or '')+('|b' if r.font.bold else '');c[k]=c.get(k,0)+1
print(json.dumps(c))`]).toString());
  const names = Object.keys(faces);
  assert(faces['NanumSquare Neo Regular'] > 0, '본문 NanumSquare Neo Regular 없음: ' + names.join(', '));
  assert(faces['NanumSquare Neo ExtraBold|b'] > 0, '제목 NanumSquare Neo ExtraBold(굵게) 없음: ' + names.join(', '));
  assert(names.every((k) => /^NanumSquare Neo (Regular|Bold\|b|ExtraBold\|b)$/.test(k)), '예상 밖 글꼴 지정: ' + names.join(', '));
});

await check('웹 글꼴: 나눔스퀘어 네오를 사이트에서 직접 불러옴(400·700·800)', async () => {
  const r = await page.evaluate(async () => {
    const ws = ['400', '700', '800'];
    const loaded = await Promise.all(ws.map((w) => document.fonts.load(`${w} 20px "NanumSquare Neo"`, '가A1').then((l) => l.length)));
    const fam = getComputedStyle(document.body).fontFamily;
    return { loaded, fam, ok: ws.every((w) => document.fonts.check(`${w} 20px "NanumSquare Neo"`, '가')) };
  });
  assert(/NanumSquare Neo/.test(r.fam), '본문 글꼴이 나눔스퀘어 네오가 아님: ' + r.fam);
  assert(r.loaded.every((n) => n > 0) && r.ok, '웹 글꼴을 불러오지 못함: ' + JSON.stringify(r));
});

await check('장 구분 아이콘: 퀴즈 장에 흰 아이콘(투명 바탕), 상세 전개 장에는 없음', async () => {
  const d = await deckState();
  const qi = d.slides.findIndex((s) => s.role === 'quiz');
  const si = d.slides.findIndex((s) => s.role === 'stage');
  await page.click('#tab-content');
  await page.click(`#thumbs button[data-i="${qi}"]`);
  await page.waitForFunction(() => { const im = document.querySelector('#preview img.dr-icon'); return im && im.complete && im.naturalWidth === 256; }, null, { timeout: 10000 });
  const bg = await page.$eval('#preview img.dr-icon', (im) => getComputedStyle(im).backgroundColor);
  assert(/rgba\(0, 0, 0, 0\)|transparent/.test(bg), '아이콘 바탕이 투명하지 않음 ' + bg);
  assert(await page.locator('#preview .dr-text.dr-over').count() === 0, '아이콘 장 제목 넘침');
  await page.click(`#thumbs button[data-i="${si}"]`);
  await page.waitForFunction((t) => document.querySelector('#preview .dr-slide').textContent.includes(t), d.slides[si].title, { timeout: 10000 });
  assert(await page.locator('#preview img.dr-icon').count() === 0, '상세 전개 장에 아이콘');
});

await check('덱 JSON 내려받기 → 다시 불러오기', async () => {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#exportJson')]);
  const f = path.join(OUTDIR, 'deck.json'); await dl.saveAs(f);
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  const d = await deckState();
  assert(j.history.length === d.history.length && j.version === d.version, 'JSON 내용 다름');
  j.title = j.title + ' (불러온 사본)';
  await page.setInputFiles('#importJson', { name: 'deck.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(j)) });
  await page.waitForFunction(() => document.getElementById('deckTitle').textContent.includes('불러온 사본'));
});

await check('발표 대본 페이지: 장 순서·시간·편집 내용·.md/.txt', async () => {
  const sp = await ctx.newPage();
  sp.on('pageerror', (e) => pageErrors.push('script.html: ' + e.message));
  await sp.goto(`${BASE}script.html?id=${DECK_ID}`);
  await sp.waitForSelector('.sc-slide');
  const d = await deckState();
  assert(await sp.locator('.sc-slide').count() === d.slides.length, '장 수 다름');
  assert((await sp.locator('#list').textContent()).includes('교관이 직접 고친 대본입니다.'), '편집기에서 고친 대본이 안 보임');
  assert(/약 \d+분/.test(await sp.locator('#meta').textContent()), '총 시간 표시 없음');
  const [md] = await Promise.all([sp.waitForEvent('download'), sp.click('#mdBtn')]);
  const mf = path.join(OUTDIR, 'script.md'); await md.saveAs(mf);
  assert(fs.readFileSync(mf, 'utf8').includes('발표 대본') && fs.readFileSync(mf, 'utf8').includes('누적'), '.md 내용 이상');
  const [tx] = await Promise.all([sp.waitForEvent('download'), sp.click('#txtBtn')]);
  const tf = path.join(OUTDIR, 'script.txt'); await tx.saveAs(tf);
  assert(fs.readFileSync(tf, 'utf8').includes('===='), '.txt 내용 이상');
  await sp.emulateMedia({ media: 'print' });
  await sp.pdf({ path: path.join(OUTDIR, 'script-print.pdf'), format: 'A4' });
  await sp.screenshot({ path: path.join(OUTDIR, '03-script.png') });
  await sp.close();
});

await check('360px 폭: 편집기·대본 페이지 가로 스크롤 없음', async () => {
  const m = await browser.newPage({ viewport: { width: 360, height: 780 } });
  for (const u of [`editor.html?id=${DECK_ID}`, `script.html?id=${DECK_ID}`]) {
    await m.goto(BASE + u);
    await m.waitForSelector('.dr-slide');
    const over = await m.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert(over <= 0, `${u} 가로 넘침 ${over}px`);
  }
  await m.screenshot({ path: path.join(OUTDIR, '04-mobile.png') });
  await m.close();
});

// 전쟁영웅 덱: 덱 메타 '전쟁영웅', 표지 초상, 교관 참고 장(발표용 아님), 대본 페이지 — 덱 목록에 영웅 덱이 있을 때만
const heroIdx = JSON.parse(fs.readFileSync(path.join(ROOT, 'site/data/decks/index.json'), 'utf8')).decks.filter((d) => d.kind === 'hero');
const HERO_ID = (heroIdx.find((d) => d.id === 'hong-beom-do') || heroIdx[0] || {}).id;
if (HERO_ID) {
  await check(`전쟁영웅 덱(${HERO_ID}): 덱 메타·표지 그림·교관 참고 장·대본 페이지`, async () => {
    const hero = JSON.parse(fs.readFileSync(path.join(ROOT, 'site/data/decks', HERO_ID + '.json'), 'utf8'));
    const hp = await ctx.newPage();
    hp.on('pageerror', (e) => pageErrors.push('hero editor: ' + e.message));
    await hp.goto(`${BASE}editor.html?id=${HERO_ID}`);
    await hp.waitForFunction((n) => document.querySelectorAll('#thumbs li').length === n, hero.slides.length, { timeout: 10000 });
    assert((await hp.locator('#deckMeta').textContent()).includes('전쟁영웅'), '덱 메타에 전쟁영웅 표시 없음');
    assert((await hp.locator('#deckSelect option', { hasText: '[영웅]' }).count()) > 0, '자료 고르기에 [영웅] 표시 없음');
    assert(await hp.locator('#preview .dr-text.dr-over').count() === 0, '표지 미리보기 넘침');
    if (hero.slides[0].image) assert(await hp.locator('#preview img.dr-img').count() === 1, '표지 초상 그림 없음');
    const bi = hero.slides.findIndex((s) => s.role === 'briefing');
    if (bi >= 0) {
      await hp.click(`#thumbs button[data-i="${bi}"]`);
      await hp.waitForFunction(() => document.querySelector('#preview .dr-slide').textContent.includes('발표용 아님'));
    }
    const sp = await ctx.newPage();
    sp.on('pageerror', (e) => pageErrors.push('hero script: ' + e.message));
    await sp.goto(`${BASE}script.html?id=${HERO_ID}`);
    await sp.waitForSelector('.sc-slide');
    assert(await sp.locator('.sc-slide').count() === hero.slides.length, '대본 페이지 장 수 다름');
    assert((await sp.locator('#meta').textContent()).includes('전쟁영웅'), '대본 페이지 메타에 전쟁영웅 없음');
    await hp.screenshot({ path: path.join(OUTDIR, '05-hero-editor.png') });
    await hp.close(); await sp.close();
  });
}

// 전술지도 덱(npm run maps의 site/img/maps/<id>/maps.json이 있는 전투 덱): 편집기 지도 장, 이미지 출처, 전투 상세 페이지 단계별 지도(360px 포함)
const mapIds = fs.existsSync(path.join(ROOT, 'site/img/maps')) ? fs.readdirSync(path.join(ROOT, 'site/img/maps'))
  .filter((d) => fs.existsSync(path.join(ROOT, 'site/img/maps', d, 'maps.json')) && fs.existsSync(path.join(ROOT, 'site/data/decks', d + '.json'))) : [];
const MAP_ID = mapIds.includes(DECK_ID) ? DECK_ID : mapIds[0];
if (MAP_ID) {
  const mdeck = JSON.parse(fs.readFileSync(path.join(ROOT, 'site/data/decks', MAP_ID + '.json'), 'utf8'));
  const mmeta = JSON.parse(fs.readFileSync(path.join(ROOT, 'site/img/maps', MAP_ID, 'maps.json'), 'utf8'));
  await check(`전술지도 덱(${MAP_ID}): 지도 장 미리보기·그림 칸·노트·이미지 출처`, async () => {
    const idx = mdeck.slides.map((s, i) => (s.image && /^img\/maps\//.test(s.image.src) ? i : -1)).filter((i) => i >= 0);
    assert(idx.length, '지도 장 없음(npm run decks를 다시 실행)');
    for (const i of idx) {
      const sl = mdeck.slides[i];
      assert(sl.role === 'stage-map' && sl.layout === 'map-full', `${i + 1}번 장: 전술지도 전체 화면 장(stage-map·map-full) 아님`);
      assert(mdeck.slides[i + 1] && /^stage(-map)?$/.test(mdeck.slides[i + 1].role), `${i + 1}번 장: 지도 장 다음이 상세 전개 장이 아님`);
      assert(fs.existsSync(path.join(ROOT, 'site', sl.image.src)), `${i + 1}번 장: 지도 파일 없음 ${sl.image.src}`);
      assert(/\[전술지도\]/.test(sl.notes) && /Mapzen/.test(sl.notes), `${i + 1}번 장: 노트에 지도 출처·바탕 고도 없음`);
      assert(sl.image.credit && sl.image.alt, `${i + 1}번 장: 그림 출처·설명 없음`);
    }
    assert(idx.some((i) => mdeck.slides[i].script.text.includes(mmeta.legendSentence)), '대본에 지도 읽기 문장 없음');
    const cr = mdeck.slides.filter((s) => s.role === 'credits').map((s) => JSON.stringify(s.body)).join(' ');
    assert(/Mapzen Terrain Tiles/.test(cr) && cr.includes(mmeta.title), '이미지 출처 장에 지도·바탕 고도 출처 없음');
    const mp = await ctx.newPage();
    mp.on('pageerror', (e) => pageErrors.push('map editor: ' + e.message));
    await mp.goto(`${BASE}editor.html?id=${MAP_ID}`);
    await mp.waitForFunction((n) => document.querySelectorAll('#thumbs li').length === n, mdeck.slides.length, { timeout: 10000 });
    await mp.click('#tab-content');
    await mp.click(`#thumbs button[data-i="${idx[0]}"]`);
    await mp.waitForFunction((src) => { const im = document.querySelector('#preview img.dr-img'); return im && im.getAttribute('src').endsWith(src) && im.complete && im.naturalWidth === 1600; }, mdeck.slides[idx[0]].image.src, { timeout: 10000 });
    assert(await mp.locator('#preview .dr-text.dr-over').count() === 0, '지도 장 미리보기 넘침');
    assert((await mp.inputValue('#fImageSrc')) === mdeck.slides[idx[0]].image.src, '그림 경로 칸 값 다름');
    await mp.waitForFunction((n) => [...document.querySelectorAll('#fImagePick option')].filter((o) => o.textContent.startsWith('전술지도:')).length === n, mmeta.stages.length, { timeout: 10000 });
    await mp.screenshot({ path: path.join(OUTDIR, '06-map-slide.png') });
    await mp.close();
  });
  await check(`전투 상세(${MAP_ID}): 단계별 전술지도 이전·다음·출처, 360px 가로 스크롤 없음`, async () => {
    const n = mmeta.stages.length;
    for (const width of [1400, 360]) {
      const bp = await browser.newPage({ viewport: { width, height: 900 } });
      bp.on('pageerror', (e) => pageErrors.push(`battle ${width}px: ` + e.message));
      await bp.goto(`${BASE}battle.html?id=${MAP_ID}`);
      await bp.waitForFunction(() => { const im = document.querySelector('.map-viewer img'); return im && im.complete && im.naturalWidth > 0; }, null, { timeout: 10000 });
      assert((await bp.locator('.map-count').textContent()).startsWith(`1 / ${n}`), '첫 단계 표시 아님');
      await bp.click('.map-nav [data-dir="1"]');
      assert((await bp.locator('.map-count').textContent()).startsWith(`2 / ${n}`), '다음 단계로 안 넘어감');
      assert((await bp.locator('.map-viewer img').getAttribute('src')) === mmeta.stages[1].file, '2단계 그림 아님');
      assert((await bp.locator('.map-title').textContent()) === mmeta.stages[1].title, '2단계 제목 아님');
      assert((await bp.locator('.map-open').getAttribute('href')) === mmeta.stages[1].file, "'지도 크게 보기' 링크가 2단계 그림 아님");
      await bp.click('.map-nav [data-dir="-1"]');
      await bp.click('.map-nav [data-dir="-1"]');
      assert((await bp.locator('.map-count').textContent()).startsWith(`${n} / ${n}`), '이전 단계(처음에서 마지막으로) 안 됨');
      const src = await bp.locator('.map-src').textContent();
      assert(src.includes(mmeta.tierLabel) && src.includes('Mapzen'), '출처·등급·바탕 고도 안내 없음');
      const over = await bp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert(over <= 0, `${width}px 가로 넘침 ${over}px`);
      if (width === 360) { await bp.locator('.map-viewer').scrollIntoViewIfNeeded(); await bp.screenshot({ path: path.join(OUTDIR, '07-battle-map-360.png') }); }
      await bp.close();
    }
  });
}
// 그래픽 slot(사례 토의 그림 등 글 위주 장 오른쪽 그림)이 있는 덱: 미리보기에 그림, 넘침 없음
const gfxDeck = fs.readdirSync(path.join(ROOT, 'site/data/decks')).filter((f) => f.endsWith('.json') && f !== 'index.json')
  .map((f) => JSON.parse(fs.readFileSync(path.join(ROOT, 'site/data/decks', f), 'utf8')))
  .find((d) => (d.slides || []).some((s) => /^(case|lesson|quiz|discussion)$/.test(s.layout) && s.image && /^img\/graphics\//.test(s.image.src)));
if (gfxDeck) {
  await check(`그래픽 덱(${gfxDeck.id}): 글 위주 장 오른쪽 그림 미리보기·넘침 없음`, async () => {
    const gi = gfxDeck.slides.findIndex((s) => /^(case|lesson|quiz|discussion)$/.test(s.layout) && s.image && /^img\/graphics\//.test(s.image.src));
    const gp = await ctx.newPage();
    gp.on('pageerror', (e) => pageErrors.push('graphics editor: ' + e.message));
    await gp.goto(`${BASE}editor.html?id=${gfxDeck.id}`);
    await gp.waitForFunction((n) => document.querySelectorAll('#thumbs li').length === n, gfxDeck.slides.length, { timeout: 10000 });
    await gp.click(`#thumbs button[data-i="${gi}"]`);
    await gp.waitForFunction((src) => { const im = document.querySelector('#preview img.dr-img'); return im && im.getAttribute('src').endsWith(src) && im.complete && im.naturalWidth > 0; }, gfxDeck.slides[gi].image.src, { timeout: 10000 });
    assert(await gp.locator('#preview .dr-text.dr-over').count() === 0, '그래픽 장 미리보기 넘침');
    await gp.close();
  });
}

await check('페이지 오류 없음', async () => { assert(!pageErrors.length, pageErrors.join(' | ')); });

await browser.close();
server.close();
const fail = results.filter((r) => r[0] === '실패');
console.log(`\n결과: 통과 ${results.length - fail.length} / ${results.length}  (스크린샷·내려받은 파일: ${OUTDIR})`);
process.exit(fail.length ? 1 : 0);
