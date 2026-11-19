/** 상세 페이지 공통 조각: 목차, 절, 퀴즈(눌러서 정답 보기), 제목 글꼴 규칙 */
import { esc } from './app.js';

/** 표어·짧은 제목(공백 빼고 12자 이하, 라틴 문자가 적을 때)만 디스플레이 글꼴. 긴 제목은 본문 글꼴 800. */
export function titleClass(title) {
  const t = String(title).replace(/\s/g, '');
  const latin = (t.match(/[A-Za-z]/g) || []).length;
  return t.length <= 12 && latin <= 2 ? 'detail-title display' : 'detail-title';
}

export function tocHtml(steps, extra = []) {
  return `<aside class="toc no-print" aria-label="교육 흐름"><nav><ol>
    ${steps.map(([id, label], i) => `<li><a href="#${id}"><span class="step">${i + 1}</span>${esc(label)}</a></li>`).join('')}
    ${extra.map(([id, label]) => `<li><a href="#${id}">${esc(label)}</a></li>`).join('')}
  </ol></nav></aside>`;
}

export function sec(id, step, title, body) {
  return `<section class="flow-sec" id="${id}" aria-labelledby="${id}-h">
    <header>${step ? `<span class="step">${String(step).padStart(2, '0')}</span>` : ''}<h2 id="${id}-h">${esc(title)}</h2></header>
    ${body}
  </section>`;
}

export function quizHtml(quiz) {
  if (!quiz || !quiz.length) return '<p class="muted">이 자료에는 퀴즈가 없습니다.</p>';
  return `<div class="actions no-print" style="margin:0 0 16px"><button type="button" class="btn sm" data-quiz-all>정답 모두 보기</button></div>
  <ol class="quiz">${quiz.map((q, i) => `<li>
    <p class="qq">${q.question}</p>
    ${q.options.length ? `<ol class="opts">${q.options.map((o) => `<li class="${o.mark === q.answer ? 'correct' : ''}"><span class="mk">${o.mark}</span><span>${o.html}</span></li>`).join('')}</ol>` : ''}
    <button type="button" class="btn sm" data-quiz="${i}" aria-expanded="false" aria-controls="ans${i}">정답 보기</button>
    <p class="answer" id="ans${i}" hidden><b>정답 ${esc(q.answer)}</b>${q.explain ? ` — ${q.explain}` : ''}</p>
  </li>`).join('')}</ol>`;
}

export function wireQuiz(root) {
  const toggle = (btn, force) => {
    const li = btn.closest('li');
    const ans = li.querySelector('.answer');
    const open = force ?? ans.hidden;
    ans.hidden = !open;
    li.classList.toggle('revealed', open);
    btn.setAttribute('aria-expanded', String(open));
    btn.textContent = open ? '정답 숨기기' : '정답 보기';
  };
  root.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-quiz]');
    if (b) { toggle(b); return; }
    const all = ev.target.closest('[data-quiz-all]');
    if (all) {
      const btns = root.querySelectorAll('[data-quiz]');
      const open = [...btns].some((x) => x.getAttribute('aria-expanded') !== 'true');
      btns.forEach((x) => toggle(x, open));
      all.textContent = open ? '정답 모두 숨기기' : '정답 모두 보기';
    }
  });
}

/** 상세 상단 대표 그림(manifest 첫 비제외 그림) + 캡션·출처 표기(저작자 · 라이선스 · 원본) */
export function coverHtml(c) {
  if (!c || !c.src) return '';
  const credit = [c.author, c.license].filter(Boolean).map(esc).join(' · ');
  const wh = c.width && c.height ? ` width="${c.width}" height="${c.height}"` : '';
  return `<figure class="detail-cover">
    <img src="${esc(c.src)}" alt="${esc(c.alt || c.caption || '')}"${wh} loading="lazy" decoding="async">
    <figcaption>${c.caption ? `<span class="cap">${esc(c.caption)}</span>` : ''}<span class="credit">출처: ${credit || '표기 없음'}${c.url ? ` · <a href="${esc(c.url)}" target="_blank" rel="noopener">원본</a>` : ''}</span></figcaption>
  </figure>`;
}
