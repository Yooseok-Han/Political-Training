/** 해시태그 목록: research/TAGS.md 분류별 표준 태그 + 자유 태그, 태그별 자료 수(전투+전쟁영웅+영화) */
import { $, esc, loadAll, tagHref, showError } from './app.js';

(async function main() {
  const root = $('#cats');
  let D;
  try { D = await loadAll(); } catch (e) { showError(root, e); return; }
  const count = new Map();
  const countB = new Map();
  const countH = new Map();
  for (const it of D.items) for (const t of it.tags) {
    count.set(t, (count.get(t) || 0) + 1);
    if (it.kind === 'battle') countB.set(t, (countB.get(t) || 0) + 1);
    if (it.kind === 'hero') countH.set(t, (countH.get(t) || 0) + 1);
  }
  const syn = D.synonyms.synonyms || {};
  const std = new Set();
  const chip = (t) => {
    const n = count.get(t) || 0;
    const b = countB.get(t) || 0;
    const h = countH.get(t) || 0;
    const title = `전투사 ${b} · 전쟁영웅 ${h} · 영화 ${n - b - h}${syn[t] ? ` — 연관어: ${syn[t].join(', ')}` : ''}`;
    return `<li><a class="tag${n ? '' : ' zero'}" href="${tagHref(t)}" title="${esc(title)}">${esc(t)} <span class="n">${n}</span></a></li>`;
  };
  let html = '';
  for (const c of D.synonyms.categories || []) {
    c.tags.forEach((t) => std.add(t));
    const total = c.tags.reduce((s, t) => s + (count.get(t) ? 1 : 0), 0);
    html += `<section class="tag-cat"><h2>${esc(c.name)} <small>${total}/${c.tags.length}개 사용</small></h2><ul class="tags">${c.tags.map(chip).join('')}</ul></section>`;
  }
  const free = [...count.keys()].filter((t) => !std.has(t)).sort((a, b) => count.get(b) - count.get(a) || a.localeCompare(b, 'ko'));
  html += `<section class="tag-cat"><h2>자유 태그 <small>인물·장소·작전명 등 ${free.length}개</small></h2><ul class="tags">${free.map(chip).join('')}</ul></section>`;
  const synRows = Object.entries(syn);
  if (synRows.length) {
    html += `<section class="tag-cat"><h2>연관어 사전 <small>문장 검색에 쓰는 낱말</small></h2>
      <div class="panel" style="padding:0"><ul class="rank" style="padding:0 20px">${synRows.map(([t, w]) => `<li style="grid-template-columns:minmax(0,150px) minmax(0,1fr)"><a href="${tagHref(t)}">${esc(t)}</a><span class="syn">${w.map(esc).join(', ')}</span></li>`).join('')}</ul></div></section>`;
  }
  root.innerHTML = html;
})();
