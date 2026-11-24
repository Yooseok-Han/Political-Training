/** 전쟁영화 목록: 국내/국제·군별·형식 필터, 문장 검색(연관 검색어), 정렬 */
import { $, $$, esc, loadAll, card, likeState, loadLikes, wireLikes, likeNote, showError, BRANCHES } from './app.js';
import { SearchIndex } from './search.js';

const state = { q: '', tags: [], scope: 'all', branch: 'all', media: 'all', sort: 'chrono' };
const SEGS = {
  scope: [['all', '전체'], ['국내', '국내'], ['국제', '국제']],
  branch: [['all', '전체'], ...BRANCHES.map((b) => [b, b])],
  media: [['all', '전체'], ['영화', '영화'], ['드라마', '드라마']]
};
let D, idx;

function readUrl() {
  const p = new URLSearchParams(location.search);
  state.q = p.get('q') || '';
  state.tags = p.getAll('tag').map((t) => (t.startsWith('#') ? t : '#' + t));
  for (const k of ['scope', 'branch', 'media']) state[k] = p.get(k) || 'all';
  state.sort = p.get('sort') || 'chrono';
}
function writeUrl() {
  const p = new URLSearchParams();
  if (state.q) p.set('q', state.q);
  for (const t of state.tags) p.append('tag', t.slice(1));
  for (const k of ['scope', 'branch', 'media']) if (state[k] !== 'all') p.set(k, state[k]);
  if (state.sort !== 'chrono') p.set('sort', state.sort);
  const s = p.toString();
  history.replaceState(null, '', s ? `?${s}` : location.pathname);
}

function renderSegs() {
  for (const el of $$('#filters .seg')) {
    const key = el.dataset.key;
    el.innerHTML = SEGS[key].map(([v, l]) => `<button type="button" data-v="${esc(v)}" ${key === 'branch' && v !== 'all' ? `data-branch="${esc(v)}"` : ''} aria-pressed="${state[key] === v}">${esc(l)}</button>`).join('');
  }
  $('#sort').value = state.sort;
}

function render() {
  const res = idx.search(state.q, state.tags);
  let list = res.results.filter(({ item: f }) =>
    (state.scope === 'all' || f.scope === state.scope) &&
    (state.branch === 'all' || f.branch.includes(state.branch)) &&
    (state.media === 'all' || f.mediaType === state.media));
  const likes = (x) => (likeState.get(x.item.id) || {}).count || 0;
  const cmp = {
    chrono: (a, b) => a.item.sortYear - b.item.sortYear,
    year: (a, b) => b.item.year - a.item.year,
    likes: (a, b) => likes(b) - likes(a) || a.item.sortYear - b.item.sortYear
  }[state.sort];
  list = res.words.length && state.sort === 'chrono' ? list.sort((a, b) => b.score - a.score) : list.sort(cmp);

  const rel = $('#related');
  const chips = [
    ...state.tags.map((t) => `<button type="button" class="tag on" data-remove="${esc(t)}">${esc(t)} <span class="x" aria-hidden="true">×</span></button>`),
    ...res.related.map((r) => `<button type="button" class="tag related" data-add="${esc(r.tag)}">${esc(r.tag)}</button>`)
  ];
  rel.hidden = !chips.length;
  rel.innerHTML = chips.length ? `<span class="related-label">${res.related.length ? '연관 검색어' : '고른 태그'}</span>${chips.join('')}` : '';

  $('#resultTitle').innerHTML = `${res.words.length || state.tags.length ? '검색 결과' : '영화·드라마'} <b>${list.length}</b>건`;
  $('#cards').innerHTML = list.length ? list.map((r) => card(r.item, D.decks, { why: r.why.slice(0, 3) })).join('') : '<li class="empty" style="grid-column:1/-1">조건에 맞는 영화가 없습니다.</li>';
  for (const r of list) {
    const s = likeState.get(r.item.id);
    if (s) { const c = $(`[data-like-count="${CSS.escape(r.item.id)}"]`); if (c) { c.textContent = s.count; c.closest('[data-like]').setAttribute('aria-pressed', s.liked); } }
  }
  writeUrl();
}

(async function main() {
  try { D = await loadAll(); } catch (e) { showError($('#cards'), e); return; }
  idx = new SearchIndex(D.films, D.synonyms);
  readUrl();
  $('#fq').value = state.q;
  const dom = D.films.filter((f) => f.scope === '국내').length;
  $('#stats').innerHTML = `<li>국내 <b>${dom}</b></li><li>국제 <b>${D.films.length - dom}</b></li><li>관련 전투 연결 <b>${D.films.filter((f) => D.byId.has(f.relatedBattle)).length}</b></li>`;
  renderSegs();
  render();
  let t;
  $('#fq').addEventListener('input', (ev) => { clearTimeout(t); t = setTimeout(() => { state.q = ev.target.value.trim(); render(); }, 180); });
  $('#filters').addEventListener('click', (ev) => {
    const b = ev.target.closest('.seg button');
    if (!b) return;
    state[b.parentElement.dataset.key] = b.dataset.v;
    renderSegs(); render();
  });
  $('#sort').addEventListener('change', (ev) => { state.sort = ev.target.value; render(); });
  $('#related').addEventListener('click', (ev) => {
    const a = ev.target.closest('[data-add]');
    const r = ev.target.closest('[data-remove]');
    if (a && !state.tags.includes(a.dataset.add)) state.tags.push(a.dataset.add);
    if (r) state.tags = state.tags.filter((x) => x !== r.dataset.remove);
    if (a || r) render();
  });
  wireLikes(() => { if (state.sort === 'likes') render(); });
  await loadLikes(D.films.map((f) => f.id));
  likeNote($('#likeNote'));
  if (state.sort === 'likes') render();
})();
