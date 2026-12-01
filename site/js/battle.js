/** 전투사 상세: 요약 → 도입(질문) → 전투 이야기 → 교훈 → 토의 → 퀴즈 → 출처 */
import { $, esc, params, loadAll, branchBadges, tagChip, likeButton, deckButtons, loadLikes, wireLikes, likeNote, openInquiry, itemHref, showError, heroMini } from './app.js';
import { quizHtml, wireQuiz, tocHtml, sec, titleClass, coverHtml } from './detail.js';

(async function main() {
  const view = $('#view');
  let D;
  try { D = await loadAll(); } catch (e) { showError(view, e); return; }
  const id = params().get('id');
  const b = D.battles.find((x) => x.id === id);
  if (!b) {
    view.innerHTML = `<div class="empty" style="margin-top:32px">‘${esc(id || '')}’ 전투 자료를 찾지 못했습니다. <a href="index.html">대시보드로 돌아가기</a></div>`;
    return;
  }
  document.title = `${b.title} — 정신전력교육 자료실`;
  const films = b.relatedFilms.map((fid) => D.byId.get(fid)).filter(Boolean);
  // 이 전투의 영웅: 영웅 파일 related_battles의 역참조(build-site-data가 battles.json heroes에 넣는다)
  const heroes = (b.heroes || []).map((hid) => D.byId.get(hid)).filter(Boolean);
  const s = b.sections;
  // 교관용 블록(피교육생이 몰라도 되는 세부): 절 글(sections)에는 끝에 접힌 상자로 이미 들어 있고, 따로 그리는 칸은 여기서 붙인다
  const ins = b.instructor || {};
  const steps = [
    ['intro', '도입', '오늘의 질문'],
    ['story', '전투 이야기', '전투 이야기'],
    ['lesson', '교훈', '정신전력 교훈'],
    ['discuss', '토의', '토의 질문'],
    ['quiz', '퀴즈', '확인 퀴즈']
  ];
  const extra = [...(heroes.length ? [['heroes', '이 전투의 영웅']] : []), ...(films.length ? [['films', '관련 영화']] : []), ['sources', '출처'], ['tags', '해시태그']];

  view.innerHTML = `
    <nav class="crumbs" aria-label="현재 위치"><a href="index.html">전투사</a><span aria-hidden="true">›</span><a href="index.html?scope=${encodeURIComponent(b.scope)}">${esc(b.scope)}</a><span aria-hidden="true">›</span><a href="index.html?era=${encodeURIComponent(b.era)}">${esc(b.era)}</a></nav>
    <header class="detail-head">
      <div class="badges"><span class="badge">${esc(b.scope)} 전투</span>${branchBadges(b.branch)}<span class="badge">${esc(b.era)}</span></div>
      <h1 class="${titleClass(b.title)}">${esc(b.title)}</h1>
      <dl class="facts">
        <dt>시기</dt><dd>${esc(b.date)}</dd>
        ${b.place ? `<dt>장소</dt><dd>${esc(b.place)}</dd>` : ''}
        ${b.country ? `<dt>참전</dt><dd>${esc(b.country)}</dd>` : ''}
        ${b.themes.length ? `<dt>주제</dt><dd>${b.themes.map(esc).join(' · ')}</dd>` : ''}
      </dl>
      ${coverHtml(b.cover)}
      <div class="summary-box"><p class="label">한 줄 요약</p><p>${esc(b.summary)}</p>${ins.summary || ''}</div>
      ${b.notice || ins.notice ? `<div class="notice">${b.notice}${ins.notice || ''}</div>` : ''}
      <div class="actions">
        ${likeButton(b.id)}
        ${deckButtons(b.id, D.decks, { small: true })}
        <button type="button" class="btn sm" id="inqBtn">1:1 문의</button>
        <button type="button" class="btn sm ghost" onclick="print()">인쇄</button>
      </div>
      <p class="like-note" id="likeNote"></p>
    </header>

    <div class="detail-layout">
      ${tocHtml(steps, extra)}
      <article>
        ${sec('intro', 1, '도입 — 오늘의 질문', `
          <div class="question-card"><p class="q long">${b.discussion[0] || esc(b.summary)}</p>
          <p class="hint">전투 이야기를 듣기 전에 각자 답을 생각해 봅니다. 토의 시간에 다시 이야기합니다.</p></div>`)}

        ${sec('story', 2, '전투 이야기', `
          ${s.background ? `<h3 class="sub">배경</h3><div class="prose">${s.background}</div>` : ''}
          ${s.forces ? `<h3 class="sub">참전 세력과 지휘관</h3><div class="prose">${s.forces}</div>` : ''}
          ${s.development ? `<h3 class="sub">전개</h3><div class="prose">${s.development}</div>` : ''}
          ${s.result ? `<h3 class="sub">결과와 의의</h3><div class="prose">${s.result}</div>` : ''}
          ${s.people ? `<h3 class="sub">인물 이야기</h3><div class="prose">${s.people}</div>` : ''}`)}

        ${sec('lesson', 3, '정신전력 교훈', `
          <div class="prose lesson-list">${s.lessons}</div>
          ${s.learn ? `<h3 class="sub">우리 군이 배울 점</h3><div class="prose">${s.learn}</div>` : ''}`)}

        ${sec('discuss', 4, '토의 질문', `<ol class="discuss">${b.discussion.map((q) => `<li><span>${q}</span></li>`).join('')}</ol>${ins.discussion || ''}`)}

        ${sec('quiz', 5, '확인 퀴즈', quizHtml(b.quiz) + (ins.quiz || ''))}

        ${heroes.length ? sec('heroes', '', '이 전투의 영웅', `<ul class="related-box hero-minis">${heroes.map(heroMini).join('')}</ul>
          <p class="muted" style="font-size:14px;margin-top:8px">인물 페이지에서 생애 연표·결정적 순간·남긴 말·교훈을 볼 수 있습니다. <a href="heroes.html">전쟁영웅 전체 보기</a></p>`) : ''}

        ${films.length ? sec('films', '', '관련 영화', `<ul class="related-box">${films.map((f) => `<li><a href="${itemHref(f)}"><b>${esc(f.title)}</b><span>${esc(f.mediaType)} · ${esc(f.year)} · ${esc(f.director)} — 사실과 각색 비교, 교육 활용 장면</span></a></li>`).join('')}</ul>`) : ''}

        ${sec('sources', '', '출처', `<div class="prose sources">${b.sources.html}${ins.sources || ''}</div>
          ${s.papers ? `<h3 class="sub">참고 논문</h3><div class="prose sources">${s.papers}</div>` : ''}
          <p class="src-note muted" style="font-size:14px">원 자료: <a href="research/${esc(b.file.replace(/^research\//, ''))}">${esc(b.file)}</a></p>`)}

        ${sec('tags', '', '해시태그', `<ul class="tags">${b.tags.map((t) => `<li>${tagChip(t)}</li>`).join('')}</ul>`)}
      </article>
    </div>`;

  wireQuiz(view);
  wireLikes();
  await loadLikes([b.id]);
  likeNote($('#likeNote'));
  $('#inqBtn').addEventListener('click', () => openInquiry(b.id, b.title));
})();
