/**
 * 전쟁영웅 상세: 초상(출처) → 한 줄 소개 → 도입 질문 → 생애 연표 → 결정적 순간 → 남긴 말 → 훈장과 기념
 *               → 리더십·교훈(우리 군이 배울 점, 오늘의 나에게) → 사례 토의·토의 질문 → 퀴즈 → 관련 전투 → 출처
 * 원 자료 첫머리의 '교육 전 참고'·'교육 시 유의' 상자는 제목 바로 아래 눈에 띄는 안내 상자로 보여 준다.
 * 생존 인물(living)은 생몰·'생존' 표시를 하지 않는다(데이터에서도 생몰을 비운다).
 */
import { $, esc, params, loadAll, branchBadges, tagChip, likeButton, deckButtons, loadLikes, wireLikes, likeNote, openInquiry, itemHref, showError, kindBadge, scopeBadge } from './app.js';
import { quizHtml, wireQuiz, tocHtml, sec, titleClass, coverHtml } from './detail.js';

/** 본문 속 다른 자료 가리킴(research/…/*.md, `전투 id`, '→ k29')을 사이트 링크로 바꾼다. 글자는 자료 제목으로만 바꾼다. */
function linker(D) {
  const byFile = new Map(D.items.map((x) => [x.file, x]));
  const byNum = new Map(D.heroes.map((x) => [x.num, x]));
  const label = (it) => (it.kind === 'battle' ? `${it.title} 전투사 자료` : it.kind === 'film' ? `${it.mediaType || '영화'} 「${it.title}」 자료` : it.name);
  return (html) => String(html || '')
    .replace(/(?:<code>)?(research\/(?:battles|films|heroes)\/[^<\s`)]+?\.md)(?:<\/code>)?/g, (m, file) => {
      const it = byFile.get(file);
      return it ? `<a href="${itemHref(it)}">${esc(label(it))}</a>` : m;
    })
    .replace(/<code>([a-z0-9][a-z0-9-]+)<\/code>/g, (m, id) => {
      const it = D.byId.get(id);
      return it ? `<a href="${itemHref(it)}">${esc(label(it))}</a>` : m;
    })
    .replace(/→\s*([kw]\d{2})(?!\d)/g, (m, n) => {
      const x = byNum.get(n);
      return x ? `→ <a href="${itemHref(x)}">${esc(x.name)}</a>` : m;
    });
}

function portraitHtml(h) {
  const c = h.cover;
  if (!c || !c.portrait) return '';
  const credit = [c.author, c.license].filter(Boolean).map(esc).join(' · ');
  const wh = c.width && c.height ? ` width="${c.width}" height="${c.height}"` : '';
  return `<figure class="hero-portrait">
    <img src="${esc(c.src)}" alt="${esc(c.alt || h.name + ' 초상')}"${wh} decoding="async">
    <figcaption>${c.caption ? `<span class="cap">${esc(c.caption)}</span>` : ''}<span class="credit">출처: ${credit || '표기 없음'}${c.url ? ` · <a href="${esc(c.url)}" target="_blank" rel="noopener">원본</a>` : ''}</span></figcaption>
  </figure>`;
}

(async function main() {
  const view = $('#view');
  let D;
  try { D = await loadAll(); } catch (e) { showError(view, e); return; }
  const id = params().get('id');
  const h = D.heroes.find((x) => x.id === id);
  if (!h) {
    view.innerHTML = `<div class="empty" style="margin-top:32px">‘${esc(id || '')}’ 전쟁영웅 자료를 찾지 못했습니다. <a href="heroes.html">전쟁영웅 목록으로</a></div>`;
    return;
  }
  document.title = `${h.name} — 전쟁영웅 · 정신전력교육 자료실`;
  const link = linker(D);
  const s = Object.fromEntries(Object.entries(h.sections).map(([k, v]) => [k, link(v)]));
  // 교관용 블록: 절 글에는 끝에 접힌 상자로 들어 있고, 따로 그리는 칸(요약·토의·퀴즈·출처)은 여기서 붙인다
  const ins = Object.fromEntries(Object.entries(h.instructor || {}).map(([k, v]) => [k, link(v)]));
  const battles = h.relatedBattles.map((x) => D.byId.get(x)).filter(Boolean);
  const films = battles.flatMap((b) => (b.relatedFilms || []).map((f) => D.byId.get(f))).filter(Boolean);
  // 같은 전투의 다른 영웅
  const peers = [...new Set(battles.flatMap((b) => b.heroes || []))].filter((x) => x !== h.id).map((x) => D.byId.get(x)).filter(Boolean);
  const life = !h.living && (h.born || h.died) ? `${h.born || '미상'} ~ ${h.died || '미상'}` : '';
  const portrait = portraitHtml(h);

  const steps = [
    ['intro', '도입'],
    ['life', '생애 연표'],
    ['moments', '결정적 순간'],
    ['words', '남긴 말'],
    ['honors', '훈장과 기념'],
    ['lesson', '리더십과 교훈'],
    ['discuss', '토의'],
    ['quiz', '퀴즈']
  ];
  const extra = [...(battles.length ? [['battles', '관련 전투']] : []), ['sources', '출처'], ['tags', '해시태그']];

  view.innerHTML = `
    <nav class="crumbs" aria-label="현재 위치"><a href="heroes.html">전쟁영웅</a><span aria-hidden="true">›</span><a href="heroes.html?scope=${encodeURIComponent(h.scope)}">${esc(h.scope)}</a><span aria-hidden="true">›</span><a href="heroes.html?era=${encodeURIComponent(h.era)}">${esc(h.era)}</a></nav>
    <header class="detail-head">
      <div class="hero-head${portrait ? ' has-portrait' : ''}">
        <div class="hh-main">
          <div class="badges">${kindBadge(h)}${scopeBadge(h)}${branchBadges(h.branch)}${h.era ? `<span class="badge">${esc(h.era)}</span>` : ''}</div>
          <h1 class="${titleClass(h.name)}">${esc(h.name)}</h1>
          ${h.rank ? `<p class="hero-rank">${esc(h.rank)}</p>` : ''}
          <dl class="facts">
            ${h.nameFull && h.nameFull !== h.name ? `<dt>이름</dt><dd>${esc(h.nameFull)}</dd>` : ''}
            ${h.country ? `<dt>국가</dt><dd>${esc(h.country)}</dd>` : ''}
            ${(h.branchAll || h.branch).length ? `<dt>군별</dt><dd>${(h.branchAll || h.branch).map(esc).join(' · ')}</dd>` : ''}
            ${life ? `<dt>생몰</dt><dd>${esc(life)}</dd>` : ''}
            ${battles.length ? `<dt>관련 전투</dt><dd>${battles.map((b) => `<a href="${itemHref(b)}">${esc(b.title)}</a>`).join(' · ')}</dd>` : ''}
            ${h.themes.length ? `<dt>주제</dt><dd>${h.themes.map(esc).join(' · ')}</dd>` : ''}
          </dl>
        </div>
        ${portrait}
      </div>
      ${h.caution.map((c) => `<aside class="caution" role="note" aria-label="${esc(c.title)}"><p class="caution-title"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 3 2 21h20L12 3z"/><path d="M12 10v5M12 18h.01"/></svg>${esc(c.title)}</p>${c.block ? `<div class="caution-body">${link(c.html)}</div>` : `<p>${link(c.html)}</p>`}</aside>`).join('')}
      ${portrait ? '' : coverHtml(h.cover)}
      <div class="summary-box"><p class="label">한 줄 소개</p>${h.summaryHtml || `<p>${esc(h.summary)}</p>`}${ins.summary || ''}</div>
      ${h.notes.length ? `<div class="notice">${h.notes.map((n) => `<blockquote>${link(n)}</blockquote>`).join('')}</div>` : ''}
      ${h.honors.length ? `<div class="honor-chips" aria-label="훈장과 추서"><span class="lbl">훈장</span><ul>${h.honorsHtml.map((x) => `<li>${x}</li>`).join('')}</ul></div>` : ''}
      <div class="actions">
        ${likeButton(h.id)}
        ${deckButtons(h.id, D.decks, { small: true })}
        <button type="button" class="btn sm" id="inqBtn">1:1 문의</button>
        <button type="button" class="btn sm ghost" onclick="print()">인쇄</button>
      </div>
      <p class="like-note" id="likeNote"></p>
    </header>

    <div class="detail-layout">
      ${tocHtml(steps, extra)}
      <article>
        ${sec('intro', 1, '도입 — 오늘의 질문', `
          <div class="question-card"><p class="q long">${h.discussion[0] || esc(h.summary)}</p>
          <p class="hint">이 사람의 이야기를 듣기 전에 각자 답을 생각해 봅니다. 토의 시간에 다시 이야기합니다.</p></div>`)}

        ${sec('life', 2, '생애 연표', `
          ${h.timeline.length ? `<ol class="life-tl">${h.timeline.map((t) => `<li><span class="when">${link(t.when)}</span><span class="what">${link(t.what)}</span></li>`).join('')}</ol>` : ''}
          ${s.background ? `<h3 class="sub">시대 배경</h3><div class="prose">${s.background}</div>` : ''}
          ${s.life ? `<h3 class="sub">생애</h3><div class="prose">${s.life}</div>` : ''}`)}

        ${sec('moments', 3, '결정적 순간', `
          <div class="prose lesson-list">${s.moments}</div>
          ${s.people ? `<h3 class="sub">함께한 사람들</h3><div class="prose">${s.people}</div>` : ''}`)}

        ${sec('words', 4, '남긴 말', `<div class="prose words">${s.words || '<p class="muted">자료 없음</p>'}</div>`)}

        ${sec('honors', 5, '훈장과 추서 · 기억과 기념', `
          ${s.honors ? `<h3 class="sub first">훈장과 추서</h3><div class="prose">${s.honors}</div>` : ''}
          ${s.memory ? `<h3 class="sub">기억과 기념</h3><div class="prose">${s.memory}</div>` : ''}`)}

        ${sec('lesson', 6, '리더십과 교훈', `
          ${s.leadership ? `<h3 class="sub first">리더십·정신 분석</h3><div class="prose lesson-list">${s.leadership}</div>` : ''}
          ${s.lessons ? `<h3 class="sub">정신전력 교훈</h3><div class="prose lesson-list">${s.lessons}</div>` : ''}
          ${s.learn ? `<h3 class="sub">우리 군이 배울 점</h3><div class="prose">${s.learn}</div>` : ''}
          ${s.today ? `<h3 class="sub">오늘의 나에게</h3><div class="prose lesson-list today">${s.today}</div>` : ''}`)}

        ${sec('discuss', 7, '토의', `
          ${s.cases ? `<h3 class="sub first">사례 토의</h3><div class="prose lesson-list cases">${s.cases}</div>` : ''}
          ${h.discussion.length ? `<h3 class="sub">토의 질문</h3><ol class="discuss">${h.discussion.map((q) => `<li><span>${link(q)}</span></li>`).join('')}</ol>` : ''}${ins.discussion || ''}`)}

        ${sec('quiz', 8, '확인 퀴즈', quizHtml(h.quiz) + (ins.quiz || ''))}

        ${battles.length ? sec('battles', '', '관련 전투', `<ul class="related-box">${battles.map((b) => `<li><a href="${itemHref(b)}"><b>${esc(b.title)}</b><span>${esc(b.scope)} 전투 · ${esc(b.dateLabel)} — ${esc(b.summary)}</span></a></li>`).join('')}
          ${films.map((f) => `<li><a href="${itemHref(f)}"><b>${esc(f.title)}</b><span>같은 전투를 다룬 ${esc(f.mediaType)} · ${esc(f.year)}</span></a></li>`).join('')}
          ${peers.map((x) => `<li><a href="${itemHref(x)}"><b>${esc(x.name)}</b><span>같은 전투의 영웅 · ${esc(x.rank)}</span></a></li>`).join('')}</ul>`) : ''}

        ${sec('sources', '', '출처', `<div class="prose sources">${link(h.sources.html)}${ins.sources || ''}</div>
          ${s.papers ? `<h3 class="sub">참고 논문</h3><div class="prose sources">${s.papers}</div>` : ''}
          ${h.cover ? `<p class="muted" style="font-size:14px">${h.cover.portrait ? '초상' : '사진'}: ${esc([h.cover.author, h.cover.license].filter(Boolean).join(' · ') || '표기 없음')}${h.cover.url ? ` · <a href="${esc(h.cover.url)}" target="_blank" rel="noopener">원본</a>` : ''}</p>` : ''}
          <p class="muted" style="font-size:14px">원 자료: <a href="${esc(h.file)}">${esc(h.file)}</a></p>`)}

        ${sec('tags', '', '해시태그', `<ul class="tags">${h.tags.map((t) => `<li>${tagChip(t)}</li>`).join('')}</ul>`)}
      </article>
    </div>`;

  wireQuiz(view);
  wireLikes();
  await loadLikes([h.id]);
  likeNote($('#likeNote'));
  $('#inqBtn').addEventListener('click', () => openInquiry(h.id, h.name));
})();
