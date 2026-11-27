/**
 * 사이트 공통: 데이터 불러오기, 테마, 배지·태그 칩·카드, 좋아요 버튼, 1:1 문의 대화상자, 슬라이드 버튼.
 * 데이터는 tools/build-site-data.mjs(npm run data)가 research/ 마크다운에서 만든다.
 */
import * as feedback from './feedback.js';

export const BRANCHES = ['육군', '해군', '공군', '해병대', '합동'];
export const THEMES = ['국가관', '대적관', '군인정신', '역사관'];

// ------------------------------------------------------------ 기본 도구
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
export function params() { return new URLSearchParams(location.search); }

const cache = {};
async function getJSON(url) {
  if (!cache[url]) cache[url] = fetch(url).then((r) => { if (!r.ok) throw new Error(`${url} ${r.status}`); return r.json(); });
  return cache[url];
}
export async function loadAll() {
  const [b, f, s, d, h] = await Promise.all([
    getJSON('data/battles.json'),
    getJSON('data/films.json'),
    getJSON('data/synonyms.json'),
    getJSON('data/decks/index.json').catch(() => ({ decks: [] })),
    getJSON('data/heroes.json').catch(() => ({ heroes: [], groups: [], eraOrder: [] }))
  ]);
  const decks = new Map((d.decks || []).map((x) => [x.id, x]));
  const battles = b.battles;
  const films = f.films;
  const heroes = h.heroes || [];
  const byId = new Map([...battles, ...films, ...heroes].map((x) => [x.id, x]));
  // 영화 정렬용 연도: 관련 전투 연도 → 같은 시대 전투의 첫 연도 → 개봉 연도
  const eraFirst = {};
  for (const x of battles) if (x.year != null && eraFirst[x.era] == null) eraFirst[x.era] = x.sortKey ?? x.year;
  for (const x of films) {
    const rb = byId.get(x.relatedBattle);
    x.sortYear = rb && rb.year != null ? (rb.sortKey ?? rb.year) + 0.00001 : eraFirst[x.era] != null ? eraFirst[x.era] + 0.00001 : x.year || 9999;
  }
  for (const x of battles) x.sortYear = x.sortKey ?? x.year ?? 9999;
  // 영웅: 결정적 순간의 연도(없으면 관련 전투·별세 연도) — build-site-data가 sortKey로 넣어 둔다
  for (const x of heroes) x.sortYear = x.sortKey ?? x.year ?? 9999;
  return {
    battles, films, heroes, items: [...battles, ...films, ...heroes], byId, synonyms: s, decks,
    eraOrder: b.eraOrder || [], heroGroups: h.groups || [], heroEraOrder: h.eraOrder || []
  };
}

// ------------------------------------------------------------ 테마
export function initTheme() {
  const btn = $('#themeBtn');
  if (!btn) return;
  const sync = () => {
    const forced = document.documentElement.getAttribute('data-theme');
    const dark = forced ? forced === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    btn.setAttribute('aria-label', dark ? '밝은 화면으로' : '어두운 화면으로');
    btn.title = btn.getAttribute('aria-label');
    btn.innerHTML = dark
      ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>'
      : '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
  };
  btn.addEventListener('click', () => {
    const forced = document.documentElement.getAttribute('data-theme');
    const dark = forced ? forced === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    const next = dark ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('pt-theme', next); } catch { /* 무시 */ }
    sync();
  });
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', sync);
  sync();
}

// ------------------------------------------------------------ 조각
export function branchBadges(list) {
  return (list || []).map((b) => `<span class="badge" data-branch="${esc(b)}">${esc(b)}</span>`).join('');
}
export function kindBadge(item) {
  if (item.kind === 'film') return `<span class="badge kind-film">${esc(item.mediaType || '영화')}</span>`;
  if (item.kind === 'hero') return `<span class="badge kind-hero">전쟁영웅</span>`;
  return `<span class="badge">${esc(item.scope ? item.scope + ' 전투' : '전투')}</span>`;
}
/** 자료 종류 이름(목록 부제·인기 자료용) */
export function kindLabel(item) {
  return item.kind === 'film' ? item.mediaType || '영화' : item.kind === 'hero' ? '전쟁영웅' : '전투사';
}
export function tagHref(tag) { return `index.html?tag=${encodeURIComponent(tag.replace(/^#/, ''))}`; }
export function tagChip(tag, { count, cls = '' } = {}) {
  return `<a class="tag ${cls}" href="${tagHref(tag)}" data-tag="${esc(tag)}">${esc(tag)}${count != null ? ` <span class="n">${count}</span>` : ''}</a>`;
}
export function itemHref(item) { return `${item.kind === 'film' ? 'film' : item.kind === 'hero' ? 'hero' : 'battle'}.html?id=${encodeURIComponent(item.id)}`; }
export function itemMeta(item) {
  if (item.kind === 'film') return [item.year, item.director && `감독 ${item.director}`, item.rating].filter(Boolean).join(' · ');
  if (item.kind === 'hero') return item.rank || '';
  return [item.dateLabel, item.place && item.place.split(/[,(]/)[0].trim()].filter(Boolean).join(' · ');
}

export function likeButton(id, { compact = false } = {}) {
  return `<button type="button" class="btn sm like-btn" data-like="${esc(id)}" aria-pressed="false" title="교육에 도움이 됐다면 눌러 주세요(다시 누르면 취소)">
    <span aria-hidden="true">👍</span><span class="${compact ? 'sr-only' : ''}">교육에 도움됐어요</span> <span class="like-count" data-like-count="${esc(id)}">0</span></button>`;
}

/** [PPT 받기] [슬라이드 편집] [대본] — 경로 규칙: slides/<id>.pptx, editor.html?id=<id>, script.html?id=<id> */
export function deckButtons(id, decks, { small = true } = {}) {
  const d = decks && decks.get(id);
  const sz = small ? ' sm' : '';
  if (!d) {
    return `<span class="btn${sz}" aria-disabled="true" title="슬라이드 준비 중">PPT 준비 중</span>`;
  }
  return `<a class="btn${sz}" href="${esc(d.pptx || `slides/${id}.pptx`)}" download>PPT 받기</a>
    <a class="btn${sz}" href="${esc(d.editor || `editor.html?id=${id}`)}">슬라이드 편집</a>
    <a class="btn${sz} ghost" href="${esc(d.script || `script.html?id=${id}`)}">대본</a>`;
}

export function card(item, decks, { why = [], tagLimit = 5 } = {}) {
  if (item.kind === 'hero') return heroCard(item, decks, { why, tagLimit });
  const tags = item.tags.filter((t) => !['#국내전투사', '#국제전투사', '#전쟁영화'].includes(t));
  const shown = tags.slice(0, tagLimit);
  const more = tags.length - shown.length;
  return `<li class="card" data-id="${esc(item.id)}">
    <div class="card-top"><div class="badges">${kindBadge(item)}${item.kind === 'film' ? `<span class="badge">${esc(item.scope)}</span>` : ''}${branchBadges(item.branch)}</div>${likeButton(item.id, { compact: true })}</div>
    <h3 class="card-title"><a href="${itemHref(item)}">${esc(item.title)}</a></h3>
    <p class="card-meta">${esc(itemMeta(item))}</p>
    <p class="card-summary">${esc(item.summary)}</p>
    ${why.length ? `<p class="match">연관: ${why.map(esc).join(' ')}</p>` : ''}
    <ul class="tags" aria-label="해시태그">${shown.map((t) => `<li>${tagChip(t)}</li>`).join('')}${more > 0 ? `<li><a class="tag more" href="${itemHref(item)}#tags">+${more}</a></li>` : ''}</ul>
    <div class="card-actions">${deckButtons(item.id, decks)}</div>
  </li>`;
}

// ------------------------------------------------------------ 전쟁영웅 조각
const STAR = '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.2l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.6l-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z"/></svg>';
/** 초상 썸네일: manifest의 초상(kind: portrait)만 얼굴 사진으로 쓰고, 초상이 없으면 별 표지(관련 사진을 초상처럼 보이지 않게) */
export function heroThumb(h, { cls = '' } = {}) {
  const c = h.cover;
  if (c && c.portrait) {
    return `<span class="portrait-thumb ${cls}"><img src="${esc(c.src)}" alt="${esc(h.name)} 초상" loading="lazy" decoding="async"${c.width && c.height ? ` width="${c.width}" height="${c.height}"` : ''}></span>`;
  }
  return `<span class="portrait-thumb mono ${cls}" aria-hidden="true">${STAR}</span>`;
}
/** 구분 배지: 국내 / 국제 · 나라 */
export function scopeBadge(h) {
  const country = h.scope === '국제' && h.country ? ` · ${h.country}` : '';
  return `<span class="badge">${esc(h.scope)}${esc(country)}</span>`;
}
/** 훈장 한 줄(카드용): 앞의 두 개 + 외 N */
export function honorsLine(h, max = 2) {
  const list = h.honors || [];
  if (!list.length) return '';
  const shown = list.slice(0, max).join(' · ');
  return `${shown}${list.length > max ? ` 외 ${list.length - max}` : ''}`;
}
export function heroCard(h, decks, { why = [], tagLimit = 4 } = {}) {
  const tags = h.tags.filter((t) => t !== '#전쟁영웅');
  const shown = tags.slice(0, tagLimit);
  const more = tags.length - shown.length;
  const hon = honorsLine(h);
  return `<li class="card hero-card" data-id="${esc(h.id)}">
    <div class="card-top"><div class="badges">${kindBadge(h)}${scopeBadge(h)}${branchBadges(h.branch)}</div>${likeButton(h.id, { compact: true })}</div>
    <div class="person">
      <div class="person-text">
        <h3 class="card-title"><a href="${itemHref(h)}">${esc(h.name)}</a></h3>
        ${h.rank ? `<p class="card-rank">${esc(h.rank)}</p>` : ''}
      </div>
      ${heroThumb(h)}
    </div>
    <p class="card-summary">${esc(h.summary)}</p>
    ${hon ? `<p class="card-honors" title="${esc((h.honors || []).join(' · '))}"><span class="lbl">훈장</span>${esc(hon)}</p>` : ''}
    ${why.length ? `<p class="match">연관: ${why.map(esc).join(' ')}</p>` : ''}
    <ul class="tags" aria-label="해시태그">${shown.map((t) => `<li>${tagChip(t)}</li>`).join('')}${more > 0 ? `<li><a class="tag more" href="${itemHref(h)}#tags">+${more}</a></li>` : ''}</ul>
    <div class="card-actions">${deckButtons(h.id, decks)}</div>
  </li>`;
}
/** 관련 목록용 작은 영웅 행(전투 상세 '이 전투의 영웅') */
export function heroMini(h) {
  return `<li><a class="hero-mini" href="${itemHref(h)}">${heroThumb(h, { cls: 'sm' })}<span class="hm-text"><b>${esc(h.name)}</b>${h.rank ? `<span class="hm-rank">${esc(h.rank)}</span>` : ''}<span class="hm-sum">${esc(h.summary)}</span></span></a></li>`;
}

// ------------------------------------------------------------ 좋아요
export const likeState = new Map(); // id → {count, liked}
let status = null;
export async function feedbackStatus() {
  if (!status) status = await feedback.getStatus();
  return status;
}

function paintLike(id) {
  const s = likeState.get(id) || { count: 0, liked: false };
  for (const b of $$(`[data-like="${CSS.escape(id)}"]`)) b.setAttribute('aria-pressed', s.liked ? 'true' : 'false');
  for (const c of $$(`[data-like-count="${CSS.escape(id)}"]`)) c.textContent = String(s.count);
}

export async function loadLikes(ids) {
  try {
    const res = await feedback.getLikes(ids);
    for (const id of ids) likeState.set(id, res[id] || { count: 0, liked: false });
  } catch (e) { console.warn(e); }
  ids.forEach(paintLike);
  return likeState;
}

let likeWired = false;
/** 문서 전체에서 [data-like] 버튼 클릭 처리(한 번만 연결) */
export function wireLikes(onChange) {
  if (likeWired) return;
  likeWired = true;
  document.addEventListener('click', async (ev) => {
    const btn = ev.target.closest('[data-like]');
    if (!btn) return;
    ev.preventDefault();
    const id = btn.dataset.like;
    btn.disabled = true;
    try {
      const r = await feedback.toggleLike(id);
      likeState.set(id, r);
      paintLike(id);
      onChange && onChange(id, r);
    } catch (e) {
      toast('좋아요를 저장하지 못했습니다. 잠시 뒤 다시 눌러 주세요.');
      console.warn(e);
    } finally { btn.disabled = false; }
  });
}

export async function likeNote(el) {
  if (!el) return;
  const s = await feedbackStatus();
  el.textContent = s.shared ? '좋아요 수는 이 자료를 쓴 교관 전체의 집계입니다.' : `${s.label}. 다시 누르면 취소됩니다.`;
}

// ------------------------------------------------------------ 1:1 문의
export async function openInquiry(materialId, title) {
  const s = await feedbackStatus();
  const dlg = document.createElement('dialog');
  dlg.className = 'dialog';
  dlg.setAttribute('aria-labelledby', 'inqTitle');
  const types = feedback.INQUIRY_TYPES.map((t, i) => `<label><input type="radio" name="type" value="${t.value}" ${i === 0 ? 'checked' : ''}>${esc(t.label)}</label>`).join('');
  if (s.inquiry === 'none') {
    dlg.innerHTML = `<form method="dialog">
      <h2 id="inqTitle">1:1 문의</h2>
      <p class="hint">자료: <b>${esc(title)}</b> (id: <code>${esc(materialId)}</code>)</p>
      <p>${esc(s.note || '문의 접수가 아직 설정되지 않았습니다.')}</p>
      <p class="hint">문의 내용은 공개되지 않으며 관리자만 확인합니다.</p>
      <div class="row"><button class="btn primary" value="close">닫기</button></div></form>`;
  } else {
    dlg.innerHTML = `<form>
      <h2 id="inqTitle">1:1 문의</h2>
      <p class="hint">자료: <b>${esc(title)}</b> (id: <code>${esc(materialId)}</code>)<br>문의 내용은 공개되지 않고 관리자만 볼 수 있습니다.${s.inquiry === 'email' ? ' 보내기를 누르면 메일 앱이 열립니다.' : ''}</p>
      <input type="hidden" name="materialId" value="${esc(materialId)}">
      <fieldset class="typeset"><legend>문의 유형</legend>${types}</fieldset>
      <label>내용<textarea name="message" required minlength="5" maxlength="2000" placeholder="어느 부분이 어떻게 틀렸는지, 또는 무엇을 고치면 좋을지 적어 주세요."></textarea></label>
      <label>연락처 (선택)<input name="contact" maxlength="100" autocomplete="off" placeholder="답변을 받을 군 메일·전화 (적지 않아도 됩니다)"></label>
      <p class="status" role="status"></p>
      <div class="row"><button type="button" class="btn ghost" data-close>취소</button><button type="submit" class="btn primary">보내기</button></div>
    </form>`;
    const form = $('form', dlg);
    const st = $('.status', dlg);
    $('[data-close]', dlg).addEventListener('click', () => dlg.close());
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const fd = new FormData(form);
      st.className = 'status'; st.textContent = '보내는 중…';
      $('button[type=submit]', dlg).disabled = true;
      try {
        await feedback.submitInquiry({ materialId, type: fd.get('type'), message: fd.get('message'), contact: fd.get('contact') });
        st.className = 'status ok'; st.textContent = '접수되었습니다. 고맙습니다.';
        setTimeout(() => dlg.close(), 1200);
      } catch (e) {
        st.className = 'status err'; st.textContent = e && e.message ? e.message : '보내지 못했습니다.';
        $('button[type=submit]', dlg).disabled = false;
      }
    });
  }
  dlg.addEventListener('close', () => dlg.remove());
  document.body.appendChild(dlg);
  dlg.showModal();
}

// ------------------------------------------------------------ 기타
export function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.setAttribute('role', 'status');
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2600);
}

export function showError(el, e) {
  console.error(e);
  el.innerHTML = `<div class="empty">자료를 불러오지 못했습니다. 로컬에서는 <code>npx serve site</code>처럼 웹 서버로 열어 주세요.<br><small>${esc(e && e.message)}</small></div>`;
}

initTheme();
