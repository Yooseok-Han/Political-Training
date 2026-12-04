/** 전쟁영화 상세: 소개 → 실제 역사 배경 → 사실과 각색 → 교육 활용 장면 → 교훈 → 토의 → 상영 팁 → 출처 */
import { $, esc, params, loadAll, branchBadges, tagChip, likeButton, deckButtons, loadLikes, wireLikes, likeNote, openInquiry, itemHref, showError } from './app.js';
import { tocHtml, sec, titleClass, coverHtml } from './detail.js';

(async function main() {
  const view = $('#view');
  let D;
  try { D = await loadAll(); } catch (e) { showError(view, e); return; }
  const id = params().get('id');
  const f = D.films.find((x) => x.id === id);
  if (!f) {
    view.innerHTML = `<div class="empty" style="margin-top:32px">‘${esc(id || '')}’ 영화 자료를 찾지 못했습니다. <a href="films.html">영화 목록으로</a></div>`;
    return;
  }
  document.title = `${f.title} — 전쟁영화 교육 자료`;
  const rb = f.relatedBattle ? D.byId.get(f.relatedBattle) : null;
  // 같은 전투를 다룬 다른 영화
  const siblings = rb ? D.films.filter((x) => x.relatedBattle === rb.id && x.id !== f.id) : [];
  // 본문 속 전투사 원 자료 경로(research/battles/….md)를 전투 상세 링크로 바꾼다
  const linkFiles = (html) => String(html || '').replace(/<code>(research\/battles\/[^<]+?\.md)<\/code>/g, (m, file) => {
    const b = D.battles.find((x) => x.file === file);
    return b ? `<a href="${itemHref(b)}">${esc(b.title)} 전투사 자료</a>` : m;
  });
  const s = Object.fromEntries(Object.entries(f.sections).map(([k, v]) => [k, linkFiles(v)]));
  // 교관용 블록: 절 글에는 끝에 접힌 상자로 들어 있고, 따로 그리는 칸(요약·토의·출처)은 여기서 붙인다
  const ins = Object.fromEntries(Object.entries(f.instructor || {}).map(([k, v]) => [k, linkFiles(v)]));
  const steps = [
    ['background', '실제 역사'],
    ['facts', '사실과 각색'],
    ['scenes', '활용 장면'],
    ['lesson', '교훈'],
    ['discuss', '토의'],
    ['tips', '상영 팁']
  ];
  const extra = [...(rb ? [['battle', '관련 전투']] : []), ['sources', '출처'], ['tags', '해시태그']];

  view.innerHTML = `
    <nav class="crumbs" aria-label="현재 위치"><a href="films.html">전쟁영화</a><span aria-hidden="true">›</span><a href="films.html?scope=${encodeURIComponent(f.scope)}">${esc(f.scope)}</a></nav>
    <header class="detail-head">
      <div class="badges"><span class="badge kind-film">${esc(f.mediaType)}</span><span class="badge">${esc(f.scope)}</span>${branchBadges(f.branch)}${f.era ? `<span class="badge">${esc(f.era)}</span>` : ''}</div>
      <h1 class="${titleClass(f.title)}">${esc(f.title)}</h1>
      <dl class="facts">
        <dt>연도</dt><dd>${esc(f.year)}</dd>
        ${f.director ? `<dt>감독</dt><dd>${esc(f.director)}</dd>` : ''}
        ${f.rating ? `<dt>등급</dt><dd>${esc(f.rating)}</dd>` : ''}
        ${f.runtime ? `<dt>상영시간</dt><dd>${esc(f.runtime).replace(/\[([^\]]*확인 필요[^\]]*)\]/g, '<span class="verify">[$1]</span>')}</dd>` : ''}
        ${rb ? `<dt>관련 전투</dt><dd><a href="${itemHref(rb)}">${esc(rb.title)}</a></dd>` : ''}
      </dl>
      ${coverHtml(f.cover)}
      <div class="summary-box"><p class="label">한 줄 소개</p><p>${esc(f.summary)}</p>${ins.summary || ''}</div>
      <div class="actions">
        ${likeButton(f.id)}
        ${deckButtons(f.id, D.decks, { small: true })}
        <button type="button" class="btn sm" id="inqBtn">1:1 문의</button>
        <button type="button" class="btn sm ghost" onclick="print()">인쇄</button>
      </div>
      <p class="like-note" id="likeNote"></p>
    </header>

    <div class="detail-layout">
      ${tocHtml(steps, extra)}
      <article>
        ${sec('background', 1, '실제 역사 배경', `<div class="prose">${s.background}</div>`)}

        ${sec('facts', 2, '사실과 각색', `
          ${s.factOther ? `<div class="prose">${s.factOther}</div>` : ''}
          <div class="compare">
            <section class="fact"><h3>사실에 가까운 부분</h3><div class="prose">${s.fact || '<p class="muted">자료 없음</p>'}</div></section>
            <section class="fiction"><h3>각색·창작된 부분</h3><div class="prose">${s.fiction || '<p class="muted">자료 없음</p>'}</div></section>
          </div>`)}

        ${sec('scenes', 3, '교육 활용 장면', `<div class="prose lesson-list">${s.scenes}</div>`)}

        ${sec('lesson', 4, '정신전력 교훈', `<div class="prose lesson-list">${s.lessons}</div>
          ${s.learn ? `<h3 class="sub">우리 군이 배울 점</h3><div class="prose">${s.learn}</div>` : ''}`)}

        ${sec('discuss', 5, '토의 질문', `<ol class="discuss">${f.discussion.map((q) => `<li><span>${q}</span></li>`).join('')}</ol>${ins.discussion || ''}`)}

        ${sec('tips', 6, '상영 팁', `<div class="prose">${s.tips}</div>`)}

        ${rb ? sec('battle', '', '관련 전투', `<ul class="related-box"><li><a href="${itemHref(rb)}"><b>${esc(rb.title)}</b><span>${esc(rb.dateLabel)} · ${esc(rb.summary)}</span></a></li>
          ${siblings.map((x) => `<li><a href="${itemHref(x)}"><b>${esc(x.title)}</b><span>같은 전투를 다룬 ${esc(x.mediaType)} · ${esc(x.year)}</span></a></li>`).join('')}</ul>`) : ''}

        ${sec('sources', '', '출처', `<div class="prose sources">${f.sources.html}${ins.sources || ''}</div>
          <p class="muted" style="font-size:14px">원 자료: <a href="research/${esc(f.file.replace(/^research\//, ''))}">${esc(f.file)}</a></p>`)}

        ${sec('tags', '', '해시태그', `<ul class="tags">${f.tags.map((t) => `<li>${tagChip(t)}</li>`).join('')}</ul>`)}
      </article>
    </div>`;

  wireLikes();
  await loadLikes([f.id]);
  likeNote($('#likeNote'));
  $('#inqBtn').addEventListener('click', () => openInquiry(f.id, f.title));
})();
