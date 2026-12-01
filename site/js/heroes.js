/**
 * 전쟁영웅 목록: 국내/국제·군별·시대 필터, 문장 검색(연관 검색어), 정렬.
 * 기본 순서는 build-site-data가 정한 묶음(국내 현대 → 국내 6·25전쟁 → 국내 전근대·독립운동 → 국제)과 묶음 안 파일 번호 순.
 * 생존 인물(living)도 다른 인물과 똑같이 보여 준다('생존' 표시를 하지 않는다).
 */
import { $, $$, esc, loadAll, card, likeState, loadLikes, wireLikes, likeNote, showError, BRANCHES } from './app.js';
import { SearchIndex } from './search.js';

const state = { q: '', tags: [], scope: 'all', branch: 'all', era: 'all', sort: 'auto' };
const SEGS = {
  scope: [['all', '전체'], ['국내', '국내'], ['국제', '국제']],
  branch: [['all', '전체'], ...BRANCHES.map((b) => [b, b])]
};
let D, idx;

function readUrl() {
  const p = new URLSearchParams(location.search);
  state.q = p.get('q') || '';
  state.tags = p.getAll('tag').flatMap((t) => t.split(',')).map((t) => t.trim()).filter(Boolean).map((t) => (t.startsWith('#') ? t : '#' + t));
  for (const k of ['scope', 'branch', 'era']) state[k] = p.get(k) || 'all';
  state.sort = p.get('sort') || 'auto';
}
function writeUrl() {
  const p = new URLSearchParams();
  if (state.q) p.set('q', state.q);
  for (const t of state.tags) p.append('tag', t.slice(1));
  for (const k of ['scope', 'branch', 'era']) if (state[k] !== 'all') p.set(k, state[k]);
  if (state.sort !== 'auto') p.set('sort', state.sort);
  const s = p.toString();
  history.replaceState(null, '', s ? `?${s}` : location.pathname);
}

function pass(h) {
  return (state.scope === 'all' || h.scope === state.scope) &&
    (state.branch === 'all' || h.branch.includes(state.branch)) &&
    (state.era === 'all' || (h.eras || [h.era]).includes(state.era));
}

function renderSegs() {
  for (const el of $$('#filters .seg')) {
    const key = el.dataset.key;
    el.innerHTML = SEGS[key].map(([v, l]) => `<button type="button" data-v="${esc(v)}" ${key === 'branch' && v !== 'all' ? `data-branch="${esc(v)}"` : ''} aria-pressed="${state[key] === v}">${esc(l)}</button>`).join('');
  }
  $('#era').value = state.era;
  $('#sort').value = state.sort;
  const active = [state.q && `‘${state.q}’`, ...state.tags, state.scope !== 'all' && state.scope, state.branch !== 'all' && state.branch, state.era !== 'all' && state.era].filter(Boolean);
  $('#filterSummary').textContent = active.length ? active.join(' · ') : '전체';
}

function paintLikes(list) {
  for (const h of list) {
    const s = likeState.get(h.id);
    if (!s) continue;
    for (const c of $$(`[data-like-count="${CSS.escape(h.id)}"]`)) { c.textContent = s.count; c.closest('[data-like]').setAttribute('aria-pressed', s.liked); }
  }
}

function render() {
  const res = idx.search(state.q, state.tags);
  const list = res.results.filter((r) => pass(r.item));
  const hasWords = res.words.length > 0;
  const mode = state.sort === 'auto' ? (hasWords ? 'score' : 'group') : state.sort;
  const likes = (r) => (likeState.get(r.item.id) || {}).count || 0;
  const cmp = {
    score: (a, b) => b.score - a.score || a.item.order - b.item.order,
    group: (a, b) => a.item.order - b.item.order,
    chrono: (a, b) => a.item.sortYear - b.item.sortYear || a.item.order - b.item.order,
    likes: (a, b) => likes(b) - likes(a) || a.item.order - b.item.order,
    title: (a, b) => a.item.name.localeCompare(b.item.name, 'ko')
  }[mode];
  list.sort(cmp);

  // 연관 검색어 + 고른 태그
  const rel = $('#related');
  const chips = [
    ...state.tags.map((t) => `<button type="button" class="tag on" data-remove="${esc(t)}" aria-label="${esc(t)} 빼기">${esc(t)} <span class="x" aria-hidden="true">×</span></button>`),
    ...res.related.map((r) => `<button type="button" class="tag related" data-add="${esc(r.tag)}" title="'${esc(r.via.join(', '))}'에서 찾은 태그 — 누르면 이 태그로 좁힙니다">${esc(r.tag)}</button>`)
  ];
  rel.hidden = !chips.length;
  rel.innerHTML = chips.length ? `<span class="related-label">${res.related.length ? '연관 검색어' : '고른 태그'}</span>${chips.join('')}` : '';

  const searching = hasWords || state.tags.length;
  $('#resultTitle').innerHTML = `${searching ? '검색 결과' : '전쟁영웅'} <b>${list.length}</b>건`;
  const root = $('#groups');
  if (!list.length) {
    root.innerHTML = '<p class="empty">조건에 맞는 인물이 없습니다. 필터를 ‘전체’로 바꾸거나 다른 낱말로 찾아보세요.</p>';
  } else if (mode === 'group') {
    const groups = D.heroGroups.length ? D.heroGroups : ['국내 현대', '국내 6·25전쟁', '국내 전근대·독립운동', '국제'];
    root.innerHTML = groups.map((g, gi) => {
      const items = list.filter((r) => r.item.group === gi);
      if (!items.length) return '';
      return `<section class="hero-group" aria-labelledby="hg${gi}">
        <h3 class="group-title" id="hg${gi}">${esc(g)} <span class="n">${items.length}</span></h3>
        <ul class="card-grid">${items.map((r) => card(r.item, D.decks, { why: r.why.slice(0, 3) })).join('')}</ul>
      </section>`;
    }).join('');
  } else {
    root.innerHTML = `<ul class="card-grid">${list.map((r) => card(r.item, D.decks, { why: r.why.slice(0, 3) })).join('')}</ul>`;
  }
  paintLikes(list.map((r) => r.item));
  renderSegs();
  writeUrl();
}

(async function main() {
  try { D = await loadAll(); } catch (e) { showError($('#groups'), e); return; }
  if (!D.heroes.length) { $('#groups').innerHTML = '<p class="empty">전쟁영웅 자료가 아직 없습니다. <code>npm run data</code>로 만들어 주세요.</p>'; return; }
  idx = new SearchIndex(D.heroes, D.synonyms);
  readUrl();
  $('#hq').value = state.q;
  const dom = D.heroes.filter((h) => h.scope === '국내').length;
  const linked = D.heroes.filter((h) => h.relatedBattles.some((id) => D.byId.has(id))).length;
  const decks = D.heroes.filter((h) => D.decks.has(h.id)).length;
  $('#stats').innerHTML = `<li>국내 <b>${dom}</b></li><li>국제 <b>${D.heroes.length - dom}</b></li><li>관련 전투 연결 <b>${linked}</b></li>${decks ? `<li>슬라이드 <b>${decks}</b></li>` : ''}`;
  const eras = (D.heroEraOrder.length ? D.heroEraOrder : [...new Set(D.heroes.map((h) => h.era))]).filter((e) => D.heroes.some((h) => h.era === e));
  $('#era').insertAdjacentHTML('beforeend', eras.map((e) => `<option value="${esc(e)}">${esc(e)}</option>`).join(''));
  // 모바일은 필터를 접어 두고, 조건이 있으면 펼친다
  const desk = matchMedia('(min-width: 641px)');
  if (desk.matches || state.q || state.tags.length || state.scope !== 'all' || state.branch !== 'all' || state.era !== 'all') $('#filtersWrap').open = true;
  desk.addEventListener?.('change', (e) => { if (e.matches) $('#filtersWrap').open = true; });
  render();

  let t;
  $('#hq').addEventListener('input', (ev) => { clearTimeout(t); t = setTimeout(() => { state.q = ev.target.value.trim(); render(); }, 180); });
  $('#hq').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); clearTimeout(t); state.q = ev.target.value.trim(); render(); } });
  $('#filters').addEventListener('click', (ev) => {
    const b = ev.target.closest('.seg button');
    if (!b) return;
    state[b.parentElement.dataset.key] = b.dataset.v;
    render();
  });
  $('#era').addEventListener('change', (ev) => { state.era = ev.target.value; render(); });
  $('#sort').addEventListener('change', (ev) => { state.sort = ev.target.value; render(); });
  $('#reset').addEventListener('click', () => {
    Object.assign(state, { q: '', tags: [], scope: 'all', branch: 'all', era: 'all', sort: 'auto' });
    $('#hq').value = '';
    render();
  });
  $('#related').addEventListener('click', (ev) => {
    const a = ev.target.closest('[data-add]');
    const r = ev.target.closest('[data-remove]');
    if (a && !state.tags.includes(a.dataset.add)) state.tags.push(a.dataset.add);
    if (r) state.tags = state.tags.filter((x) => x !== r.dataset.remove);
    if (a || r) render();
  });
  wireLikes(() => { if (state.sort === 'likes') render(); });
  await loadLikes(D.heroes.map((h) => h.id));
  likeNote($('#likeNote'));
  if (state.sort === 'likes') render();
})();
