/** 교관 가이드: 군별 추천 구성(자료 id만 정하고 제목·요약은 데이터에서 읽는다) */
import { $, esc, loadAll, itemHref, branchBadges } from './app.js';

const RECO = [
  { branch: '육군', ids: ['dabudong', 'baekmagoji', 'bongodong', 'stalingrad'], film: 'taegukgi' },
  { branch: '해군', ids: ['myeongnyang-naval-battle', 'korea-strait-naval-battle', 'second-yeonpyeong-naval-battle', 'midway'], film: 'northern-limit-line' },
  { branch: '공군', ids: ['rokaf-first-combat-sortie', 'haeinsa-bombing-refusal', 'seungho-ri-bridge-strike', 'battle-of-britain'], film: 'masters-of-the-air' },
  { branch: '해병대', ids: ['tongyeong-landing', 'dosolsan-battle', 'yeonpyeong-island-shelling', 'iwo-jima'], film: 'the-pacific' },
  { branch: '합동', ids: ['jipyeongri', 'hill-351-air-support', 'january-21-raid', 'normandy'], film: 'operation-chromite' }
];

(async function main() {
  const root = $('#reco');
  let D;
  try { D = await loadAll(); } catch { root.innerHTML = '<p class="empty">자료를 불러오지 못했습니다.</p>'; return; }
  root.innerHTML = RECO.map((r) => {
    const items = r.ids.map((id) => D.byId.get(id)).filter(Boolean);
    const film = D.byId.get(r.film);
    return `<div class="card">
      <div class="badges">${branchBadges([r.branch])}</div>
      <h3>${esc(r.branch)} 추천 구성</h3>
      <ol>${items.map((b) => `<li><a href="${itemHref(b)}">${esc(b.title)}</a> <span class="muted" style="font-size:13px">${esc(b.scope)} · ${esc(b.year < 0 ? 'BC ' + -b.year : b.year)}</span></li>`).join('')}</ol>
      ${film ? `<p class="card-meta" style="white-space:normal">영화: <a href="${itemHref(film)}">${esc(film.title)}</a></p>` : ''}
      <a class="btn sm" href="index.html?branch=${encodeURIComponent(r.branch)}" style="align-self:flex-start">${esc(r.branch)} 자료 모두 보기</a>
    </div>`;
  }).join('');
})();
