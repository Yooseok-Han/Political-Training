/**
 * 통합 검색 — 해시태그(#리더십), 일반 단어, 문장(연관 검색어) 모두 브라우저 안에서만 처리한다.
 *
 *  1) 검색어를 낱말로 나누고 조사·어미를 간단히 뗀다(은/는/이/가/을/를/의/에서 …).
 *  2) 낱말을 research/TAGS.md 연관어 사전(data/synonyms.json), 태그 이름, 자료별 keywords와 맞춰
 *     '연관 검색어'(표준 태그)를 고른다.
 *  3) 자료마다 제목·keywords·태그·요약·본문 일치로 점수를 매겨 정렬한다.
 *  해시태그(#…)로 고른 태그는 모두 붙은 자료만 남긴다(AND).
 */

const PARTICLES = [
  '에서부터', '으로부터', '이었는데', '였는데', '이라는', '이었던', '에게서', '으로는', '에서는', '에서도', '한테서',
  '이에요', '인데요', '했는데', '하는데', '한데', '인데', '는데', '은데', '하였다',
  '으로', '에서', '에게', '한테', '께서', '까지', '부터', '처럼', '보다', '라는', '이란', '이다', '했던', '하던', '하는', '해서', '이고',
  '했다', '하다', '되다',
  // 1글자는 남는 말이 2글자 이상일 때만 뗀다('구하다' → '구하', '바다'는 그대로)
  '은', '는', '이', '가', '을', '를', '의', '에', '와', '과', '도', '만', '로', '들', '한', '랑', '다'
];
const STOP = new Set([
  '알려줘', '알려', '주세요', '줘', '좀', '찾아줘', '찾아', '보여줘', '추천', '추천해줘', '관련', '대한', '대해', '있는', '어떤', '무엇', '뭐',
  '이야기', '얘기', '자료', '사례', '내용', '교육', '것', '수', '등', '및', '그', '저', '이런', '그런', '싶어', '싶은', '하고', '해줘'
]);
// 태그 추론에서만 빼는 너무 넓은 낱말(본문 점수에는 쓴다)
const WEAK_FOR_TAGS = new Set(['전투', '전쟁', '군', '군대', '부대', '장병', '병사']);

export function stripParticle(w) {
  for (const p of PARTICLES) {
    if (w.length - p.length >= 2 && w.endsWith(p)) return w.slice(0, -p.length);
  }
  return w;
}

export function normalize(s) {
  return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** 검색어 → { tags:[#…], words:[낱말], raw } */
export function parseQuery(str) {
  const raw = String(str || '');
  const tags = [];
  const words = [];
  for (const part of raw.split(/[\s,.!?~"'“”‘’()「」『』·]+/)) {
    if (!part) continue;
    if (part.startsWith('#')) { if (part.length > 1) tags.push(part); continue; }
    const w = stripParticle(part.toLowerCase());
    if (!w || STOP.has(w) || STOP.has(part)) continue;
    words.push(w);
  }
  return { tags, words: [...new Set(words)], raw: normalize(raw.replace(/#\S+/g, ' ')) };
}

function wordMatches(token, word) {
  // 한 글자 연관어(배, 산, 적, 강)는 똑같을 때만 맞춘다
  const w = word.toLowerCase();
  if (w.length < 2 || token.length < 2) return token === w;
  return token === w || token.includes(w) || w.includes(token);
}

export class SearchIndex {
  /**
   * @param items [{id, kind, title, summary, tags, keywords, text}]
   * @param synonymsData data/synonyms.json
   */
  constructor(items, synonymsData) {
    this.items = items;
    this.synonyms = (synonymsData && synonymsData.synonyms) || {};
    this.categories = (synonymsData && synonymsData.categories) || [];
    this.standard = new Set(this.categories.flatMap((c) => c.tags));
    this.tagCount = new Map();
    for (const it of items) for (const t of it.tags) this.tagCount.set(t, (this.tagCount.get(t) || 0) + 1);
    this.allTags = [...this.tagCount.keys()].sort((a, b) => this.tagCount.get(b) - this.tagCount.get(a) || a.localeCompare(b, 'ko'));
    this.prepared = items.map((it) => ({
      it,
      title: normalize(it.title),
      summary: normalize(it.summary),
      text: normalize(it.text),
      keywords: (it.keywords || []).map(normalize),
      tagNames: it.tags.map((t) => normalize(t.slice(1)))
    }));
  }

  count(tag) { return this.tagCount.get(tag) || 0; }

  /** 낱말·문장 → 연관 표준 태그 [{tag, score, via}] (자료가 있는 태그만) */
  relatedTags(words, raw = '') {
    const hits = new Map();
    const add = (tag, score, via) => {
      if (!this.count(tag)) return;
      const h = hits.get(tag) || { tag, score: 0, via: new Set() };
      h.score += score; h.via.add(via);
      hits.set(tag, h);
    };
    const tokens = words.filter((w) => !WEAK_FOR_TAGS.has(w));
    // (1) 연관어 사전
    for (const [tag, list] of Object.entries(this.synonyms)) {
      for (const syn of list) {
        if (syn.includes(' ')) { if (raw && raw.includes(syn.toLowerCase())) add(tag, 3, syn); continue; }
        for (const t of tokens) if (wordMatches(t, syn)) add(tag, 2, t);
      }
    }
    // (2) 태그 이름 자체 (표준 + 자유 태그)
    for (const tag of this.allTags) {
      const name = tag.slice(1).toLowerCase();
      for (const t of tokens) {
        if (t.length < 2) continue;
        if (name === t) { add(tag, 4, t); continue; }
        // 표준 태그는 부분 일치(수적 → #수적열세극복), 자유 태그(고유명사)는 3글자 이상 일치만
        const partial = this.standard.has(tag)
          ? name.includes(t) || (t.length >= 3 && name.length >= 2 && t.includes(name))
          : t.length >= 3 && (name.includes(t) || t.includes(name));
        if (partial) add(tag, 2, t);
      }
    }
    return [...hits.values()]
      .map((h) => ({ tag: h.tag, score: h.score + (this.standard.has(h.tag) ? 1 : 0), via: [...h.via] }))
      .sort((a, b) => b.score - a.score || this.count(b.tag) - this.count(a.tag))
      .slice(0, 8);
  }

  /** 자료 점수 */
  scoreItem(p, words, related) {
    let score = 0;
    let matched = 0;
    const why = [];
    for (const w of words) {
      let s = 0;
      if (p.title.includes(w)) { s += 8; }
      if (p.keywords.some((k) => k.includes(w) || (k.length >= 2 && w.length >= 3 && w.includes(k)))) s += 5;
      if (p.tagNames.some((n) => n === w || (w.length >= 2 && n.includes(w)))) s += 4;
      if (p.summary.includes(w)) s += 2;
      if (w.length >= 2 && p.text.includes(w)) s += 1;
      if (s) { matched++; score += s; }
    }
    for (const r of related) {
      if (p.it.tags.includes(r.tag)) { score += 3 + Math.min(r.score, 4); why.push(r.tag); }
    }
    // 낱말을 많이 맞춘 자료를 위로
    score += matched * 3 + why.length * 2;
    return { score, why, matched };
  }

  /**
   * @param q 검색창 문자열
   * @param selectedTags 고른 태그(AND)
   * @returns { results:[{item, score, why}], related:[…], tags:[…], words:[…] }
   */
  search(q, selectedTags = []) {
    const parsed = parseQuery(q);
    const tags = [...new Set([...selectedTags, ...parsed.tags])];
    const related = parsed.words.length ? this.relatedTags(parsed.words, parsed.raw).filter((r) => !tags.includes(r.tag)) : [];
    let pool = this.prepared;
    if (tags.length) pool = pool.filter((p) => tags.every((t) => p.it.tags.includes(t)));
    if (!parsed.words.length) return { results: pool.map((p) => ({ item: p.it, score: 0, why: [] })), related, tags, words: [] };
    const results = [];
    for (const p of pool) {
      const r = this.scoreItem(p, parsed.words, related);
      if (r.score > 0) results.push({ item: p.it, score: r.score, why: r.why });
    }
    results.sort((a, b) => b.score - a.score);
    return { results, related, tags, words: parsed.words };
  }

  /** 자동완성: '#리' → 태그, 일반 낱말 → 연관 검색어 + 태그 이름 일치 */
  suggest(input, selectedTags = []) {
    const str = String(input || '');
    const last = str.split(/\s+/).pop() || '';
    const out = [];
    if (last.startsWith('#')) {
      const k = last.slice(1).toLowerCase();
      const starts = [];
      const contains = [];
      for (const t of this.allTags) {
        if (selectedTags.includes(t)) continue;
        const n = t.slice(1).toLowerCase();
        if (!k || n.startsWith(k)) starts.push(t); else if (n.includes(k)) contains.push(t);
      }
      for (const t of [...starts, ...contains].slice(0, 10)) out.push({ tag: t, kind: 'tag', count: this.count(t), why: this.standard.has(t) ? '표준 태그' : '자유 태그' });
      return { mode: 'tag', items: out, replace: last };
    }
    const parsed = parseQuery(str);
    if (!parsed.words.length) return { mode: 'none', items: [] };
    for (const r of this.relatedTags(parsed.words, parsed.raw)) {
      if (selectedTags.includes(r.tag)) continue;
      out.push({ tag: r.tag, kind: 'related', count: this.count(r.tag), why: `'${r.via.slice(0, 2).join(', ')}' 연관` });
    }
    return { mode: 'related', items: out.slice(0, 8), replace: '' };
  }
}
