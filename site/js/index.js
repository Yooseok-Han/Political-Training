/** 대시보드: 통합 검색(해시태그·문장·연관 검색어·자동완성), 필터, 정렬, 인기 자료, 연표 */
import { $, $$, esc, loadAll, card, branchBadges, itemHref, kindLabel, likeState, loadLikes, wireLikes, likeNote, feedbackStatus, showError, BRANCHES, THEMES } from './app.js';
import { SearchIndex } from './search.js';

const state = { q: '', tags: [], kind: 'all', scope: 'all', branch: 'all', theme: 'all', era: 'all', sort: 'auto' };
const SEGS = {
  kind: [['all', '전체'], ['battle', '전투사'], ['hero', '전쟁영웅'], ['film', '영화·드라마']],
  scope: [['all', '전체'], ['국내', '국내'], ['국제', '국제']],
  branch: [['all', '전체'], ...BRANCHES.map((b) => [b, b])],
  theme: [['all', '전체'], ...THEMES.map((t) => [t, t])]
};
let D; // 데이터
let idx;
const pop = { branch: 'all', theme: 'all' };

// ------------------------------------------------------------ URL 상태
function readUrl() {
  const p = new URLSearchParams(location.search);
  state.q = p.get('q') || '';
  state.tags = p.getAll('tag').flatMap((t) => t.split(',')).map((t) => t.trim()).filter(Boolean).map((t) => (t.startsWith('#') ? t : '#' + t));
  for (const k of ['kind', 'scope', 'branch', 'theme', 'era', 'sort']) state[k] = p.get(k) || (k === 'sort' ? 'auto' : 'all');
}
function writeUrl() {
  const p = new URLSearchParams();
  if (state.q) p.set('q', state.q);
  for (const t of state.tags) p.append('tag', t.replace(/^#/, ''));
  for (const k of ['kind', 'scope', 'branch', 'theme', 'era']) if (state[k] !== 'all') p.set(k, state[k]);
  if (state.sort !== 'auto') p.set('sort', state.sort);
  const s = p.toString();
  history.replaceState(null, '', s ? `?${s}` : location.pathname);
}

// ------------------------------------------------------------ 필터
function passFilters(it, { ignore = [] } = {}) {
  if (!ignore.includes('kind') && state.kind !== 'all' && it.kind !== state.kind) return false;
  if (state.scope !== 'all' && it.scope !== state.scope) return false;
  if (state.branch !== 'all' && !it.branch.includes(state.branch)) return false;
  if (state.theme !== 'all' && !it.themes.includes(state.theme)) return false;
  if (state.era !== 'all') {
    // 영화·영웅은 여러 시대(태그로 찾은 시대 포함)에 걸칠 수 있다
    const eras = it.eras && it.eras.length ? it.eras : [it.era];
    if (!eras.includes(state.era)) return false;
  }
  return true;
}

function sortResults(list, hasWords) {
  const mode = state.sort === 'auto' ? (hasWords ? 'score' : 'group') : state.sort;
  // 기본 순서(검색어 없음): 국내 전투 → 국제 전투 → 전쟁영웅 → 영화, 묶음 안은 자료 번호(파일 이름 앞 숫자)순.
  // 전쟁영웅은 영웅 목록의 기본 순서(국내 현대 → 국내 6·25 → 국내 전근대·독립운동 → 국제)를 따른다.
  const rank = (it) => (it.kind === 'film' ? 3 : it.kind === 'hero' ? 2 : it.scope === '국제' ? 1 : 0);
  const num = (it) => (it.kind === 'hero' ? it.order ?? 999 : parseInt(String(it.file || '').split('/').pop(), 10) || 999);
  const group = (a, b) => rank(a.item) - rank(b.item) || num(a.item) - num(b.item);
  const kindRank = { battle: 0, hero: 1, film: 2 };
  const chrono = (a, b) => a.item.sortYear - b.item.sortYear || (kindRank[a.item.kind] ?? 3) - (kindRank[b.item.kind] ?? 3);
  const likes = (x) => (likeState.get(x.item.id) || {}).count || 0;
  const cmp = {
    score: (a, b) => b.score - a.score || chrono(a, b),
    chrono,
    group,
    likes: (a, b) => likes(b) - likes(a) || chrono(a, b),
    title: (a, b) => (a.item.name || a.item.title).localeCompare(b.item.name || b.item.title, 'ko')
  }[mode] || chrono;
  return list.sort(cmp);
}

// ------------------------------------------------------------ 렌더
function renderSegs() {
  for (const el of $$('#filters .seg')) {
    const key = el.dataset.key;
    el.innerHTML = SEGS[key].map(([v, label]) => `<button type="button" data-v="${esc(v)}" ${key === 'branch' && v !== 'all' ? `data-branch="${esc(v)}"` : ''} aria-pressed="${state[key] === v}">${esc(label)}</button>`).join('');
  }
  $('#era').value = state.era;
  const active = [state.kind !== 'all' && SEGS.kind.find((x) => x[0] === state.kind)[1], state.scope !== 'all' && state.scope, state.branch !== 'all' && state.branch, state.theme !== 'all' && state.theme, state.era !== 'all' && state.era].filter(Boolean);
  $('#filterSummary').textContent = active.length ? active.join(' · ') : '전체';
  $('#sort').value = state.sort;
}

function renderSelTags() {
  $('#selTags').innerHTML = state.tags.map((t) => `<button type="button" class="tag on" role="listitem" data-remove="${esc(t)}" aria-label="${esc(t)} 빼기">${esc(t)} <span class="x" aria-hidden="true">×</span></button>`).join('');
}

function render() {
  const res = idx.search(state.q, state.tags);
  const filtered = res.results.filter((r) => passFilters(r.item));
  sortResults(filtered, res.words.length > 0);

  // 연관 검색어
  const rel = $('#related');
  if (res.related.length) {
    rel.hidden = false;
    rel.innerHTML = `<span class="related-label">연관 검색어</span>` + res.related.map((r) => `<button type="button" class="tag related" data-add="${esc(r.tag)}" title="'${esc(r.via.join(', '))}'에서 찾은 태그 — 누르면 이 태그로 좁힙니다">${esc(r.tag)} <span class="n">${idx.count(r.tag)}</span></button>`).join('');
  } else { rel.hidden = true; rel.innerHTML = ''; }
  $('#searchHint').hidden = !!(state.q || state.tags.length);

  // 제목
  const parts = [];
  if (state.tags.length) parts.push(state.tags.map(esc).join(' + '));
  if (res.words.length) parts.push(`‘${esc(state.q.replace(/#\S+/g, '').trim())}’`);
  $('#resultTitle').innerHTML = `${parts.length ? parts.join(' · ') + ' 검색 결과' : '전체 자료'} <b>${filtered.length}</b>건`;
  document.title = parts.length ? `${state.tags.join(' ')} ${state.q} — 정신전력교육 자료실`.trim() : '정신전력교육 자료실 — 전투사·전쟁영웅·전쟁영화';

  const cards = $('#cards');
  if (!filtered.length) {
    cards.innerHTML = `<li class="empty" style="grid-column:1/-1">조건에 맞는 자료가 없습니다. 태그를 하나 빼거나 필터를 ‘전체’로 바꿔 보세요.</li>`;
  } else {
    cards.innerHTML = filtered.map((r) => card(r.item, D.decks, { why: r.why.slice(0, 3) })).join('');
  }
  for (const id of filtered.map((r) => r.item.id)) {
    const s = likeState.get(id);
    if (s) for (const c of $$(`[data-like-count="${CSS.escape(id)}"]`, cards)) { c.textContent = s.count; c.closest('[data-like]').setAttribute('aria-pressed', s.liked); }
  }
  renderSelTags();
  renderTimeline();
  writeUrl();
}

function renderTimeline() {
  const list = D.battles.filter((b) => passFilters(b, { ignore: ['kind'] }));
  const groups = new Map();
  for (const b of list) {
    if (!groups.has(b.era)) groups.set(b.era, []);
    groups.get(b.era).push(b);
  }
  const order = [...groups.keys()].sort((a, b) => Math.min(...groups.get(a).map((x) => x.sortYear)) - Math.min(...groups.get(b).map((x) => x.sortYear)));
  $('#tlNote').textContent = `전투사 ${list.length}건${state.scope !== 'all' || state.branch !== 'all' || state.theme !== 'all' || state.era !== 'all' ? ' · 필터 적용' : ''}`;
  $('#tl').innerHTML = order.length ? order.map((era) => `<div class="era"><h3>${esc(era)}</h3><ol>${groups.get(era).map((b) => `<li>
      <span class="yr">${b.year == null ? '' : b.year < 0 ? `BC ${-b.year}` : b.year}</span>
      <span class="t"><a href="${itemHref(b)}">${esc(b.title)}</a><span class="s">${esc(b.scope)} · ${esc(b.dateLabel)}</span></span>
      <span class="badges">${branchBadges(b.branch)}</span></li>`).join('')}</ol></div>`).join('') : '<p class="empty">필터에 맞는 전투가 없습니다.</p>';
}

function renderPopular() {
  $('#popBranch').innerHTML = [['all', '전체'], ...BRANCHES.map((b) => [b, b])].map(([v, l]) => `<button type="button" data-v="${v}" ${v !== 'all' ? `data-branch="${v}"` : ''} aria-pressed="${pop.branch === v}">${l}</button>`).join('');
  const anyLikes = D.items.some((it) => ((likeState.get(it.id) || {}).count || 0) > 0);
  $('#popControls').hidden = !anyLikes;
  const list = D.items
    .filter((it) => (pop.branch === 'all' || it.branch.includes(pop.branch)) && (pop.theme === 'all' || it.themes.includes(pop.theme)))
    .map((it) => ({ it, n: (likeState.get(it.id) || {}).count || 0 }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n || a.it.sortYear - b.it.sortYear)
    .slice(0, 5);
  $('#popList').innerHTML = list.length
    ? list.map((x, i) => `<li><span class="no">${i + 1}</span><span><a href="${itemHref(x.it)}">${esc(x.it.name || x.it.title)}</a><span class="sub">${esc(kindLabel(x.it))}${x.it.branch.length ? ` · ${esc(x.it.branch.join('·'))}` : ''}</span></span><span class="cnt">👍 ${x.n}</span></li>`).join('')
    : `<li class="none">아직 좋아요를 받은 자료가 없습니다. 교육에 도움이 된 자료에 👍를 눌러 주세요.</li>`;
}

// ------------------------------------------------------------ 자동완성
let sugg = { items: [], active: -1, mode: 'none', replace: '' };
function openSuggest() {
  const input = $('#q');
  const s = idx.suggest(input.value, state.tags);
  sugg = { ...s, active: -1 };
  const box = $('#suggest');
  if (!s.items.length) { box.hidden = true; input.setAttribute('aria-expanded', 'false'); return; }
  box.innerHTML = `<li class="suggest-head" role="presentation">${s.mode === 'tag' ? '해시태그' : '연관 검색어'}</li>` +
    s.items.map((x, i) => `<li role="option" id="sg${i}" data-i="${i}" aria-selected="false"><span>${esc(x.tag)} <span class="why">${x.count}건</span></span><span class="why">${esc(x.why)}</span></li>`).join('');
  box.hidden = false;
  input.setAttribute('aria-expanded', 'true');
}
function closeSuggest() { $('#suggest').hidden = true; $('#q').setAttribute('aria-expanded', 'false'); $('#q').removeAttribute('aria-activedescendant'); sugg.active = -1; }
function moveActive(d) {
  if ($('#suggest').hidden || !sugg.items.length) return;
  sugg.active = (sugg.active + d + sugg.items.length) % sugg.items.length;
  $$('#suggest [role=option]').forEach((li, i) => li.setAttribute('aria-selected', i === sugg.active));
  $('#q').setAttribute('aria-activedescendant', `sg${sugg.active}`);
  $(`#sg${sugg.active}`).scrollIntoView({ block: 'nearest' });
}
function choose(i) {
  const x = sugg.items[i];
  if (!x) return;
  const input = $('#q');
  if (sugg.mode === 'tag' && sugg.replace) {
    input.value = input.value.slice(0, input.value.lastIndexOf(sugg.replace)).trim();
  }
  addTag(x.tag, { keepFocus: true });
}

function addTag(tag, { keepFocus = false } = {}) {
  if (!state.tags.includes(tag)) state.tags.push(tag);
  state.q = $('#q').value.trim();
  closeSuggest();
  render();
  if (keepFocus) $('#q').focus();
}

// ------------------------------------------------------------ 이벤트
function wire() {
  const input = $('#q');
  let timer;
  input.addEventListener('input', () => {
    openSuggest();
    clearTimeout(timer);
    timer = setTimeout(() => {
      // '#태그 ' 처럼 완성된 해시태그는 칩으로 옮긴다
      const done = input.value.match(/(^|\s)(#[^\s#]+)\s/);
      if (done && idx.count(done[2])) { input.value = input.value.replace(done[2], '').replace(/\s+/g, ' ').trimStart(); if (!state.tags.includes(done[2])) state.tags.push(done[2]); }
      state.q = input.value.trim();
      render();
    }, 180);
  });
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowDown') { ev.preventDefault(); if ($('#suggest').hidden) openSuggest(); else moveActive(1); }
    else if (ev.key === 'ArrowUp') { ev.preventDefault(); moveActive(-1); }
    else if (ev.key === 'Enter') {
      ev.preventDefault();
      if (sugg.active >= 0) { choose(sugg.active); return; }
      const last = input.value.split(/\s+/).pop();
      if (last.startsWith('#') && sugg.mode === 'tag' && sugg.items.length) { choose(0); return; }
      state.q = input.value.trim(); closeSuggest(); render();
      $('#resultTitle').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (ev.key === 'Escape') closeSuggest();
    else if (ev.key === 'Backspace' && !input.value && state.tags.length) { state.tags.pop(); render(); }
  });
  input.addEventListener('focus', () => { if (input.value) openSuggest(); });
  input.addEventListener('blur', () => setTimeout(closeSuggest, 150));
  $('#suggest').addEventListener('mousedown', (ev) => {
    const li = ev.target.closest('[role=option]');
    if (li) { ev.preventDefault(); choose(Number(li.dataset.i)); }
  });
  $('#searchBox').addEventListener('click', (ev) => {
    const rm = ev.target.closest('[data-remove]');
    if (rm) { state.tags = state.tags.filter((t) => t !== rm.dataset.remove); render(); input.focus(); return; }
    if (ev.target === ev.currentTarget) input.focus();
  });
  $('#related').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-add]');
    if (b) addTag(b.dataset.add);
  });
  // 카드·연표의 태그 칩: 페이지 이동 없이 검색에 더한다
  document.addEventListener('click', (ev) => {
    const a = ev.target.closest('a.tag[data-tag]');
    if (!a || ev.metaKey || ev.ctrlKey) return;
    ev.preventDefault();
    addTag(a.dataset.tag);
    $('#search').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('#searchHint').addEventListener('click', (ev) => {
    const a = ev.target.closest('a');
    if (!a) return;
    ev.preventDefault();
    history.replaceState(null, '', a.getAttribute('href'));
    readUrl(); input.value = state.q; renderSegs(); render();
  });
  $('#filters').addEventListener('click', (ev) => {
    const b = ev.target.closest('.seg button');
    if (!b) return;
    const key = b.parentElement.dataset.key;
    state[key] = b.dataset.v;
    renderSegs(); render();
  });
  $('#era').addEventListener('change', (ev) => { state.era = ev.target.value; render(); });
  $('#sort').addEventListener('change', (ev) => { state.sort = ev.target.value; render(); });
  $('#reset').addEventListener('click', () => {
    Object.assign(state, { q: '', tags: [], kind: 'all', scope: 'all', branch: 'all', theme: 'all', era: 'all', sort: 'auto' });
    input.value = ''; renderSegs(); render();
  });
  $('#popBranch').addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (b) { pop.branch = b.dataset.v; renderPopular(); } });
  $('#popTheme').addEventListener('change', (ev) => { pop.theme = ev.target.value; renderPopular(); });
  wireLikes(() => { renderPopular(); if (state.sort === 'likes') render(); });
}

// ------------------------------------------------------------ 시작
(async function main() {
  try {
    D = await loadAll();
  } catch (e) { showError($('#cards'), e); return; }
  idx = new SearchIndex(D.items, D.synonyms);
  readUrl();
  $('#q').value = state.q;
  $('#stats').innerHTML = `<li>전투사 <b>${D.battles.length}</b></li><li>전쟁영웅 <b>${D.heroes.length}</b></li><li>영화·드라마 <b>${D.films.length}</b></li><li>해시태그 <b>${idx.allTags.length}</b></li><li>슬라이드 <b>${D.decks.size}</b></li>`;
  const eras = [...new Set([...D.eraOrder, ...D.battles.map((b) => b.era)])].filter((e) => D.items.some((it) => it.era === e || (it.eras || []).includes(e)));
  $('#era').insertAdjacentHTML('beforeend', eras.map((e) => `<option value="${esc(e)}">${esc(e)}</option>`).join(''));
  $('#popTheme').insertAdjacentHTML('beforeend', THEMES.map((t) => `<option value="${t}">${t}</option>`).join(''));
  if (matchMedia('(min-width: 641px)').matches || state.kind !== 'all' || state.scope !== 'all' || state.branch !== 'all' || state.theme !== 'all' || state.era !== 'all') $('#filtersWrap').open = true;
  matchMedia('(min-width: 641px)').addEventListener?.('change', (e) => { if (e.matches) $('#filtersWrap').open = true; });
  renderSegs();
  wire();
  render();
  renderPopular();
  await loadLikes(D.items.map((x) => x.id));
  const st = await feedbackStatus();
  $('#popNote').textContent = st.shared ? '좋아요 많은 순 · 전체 교관 집계' : `좋아요 많은 순 · ${st.label}`;
  likeNote($('#likeNote'));
  renderPopular();
  if (state.sort === 'likes') render();
})();
