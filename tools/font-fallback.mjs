/**
 * 그림 도구(build-maps·build-graphics)용 글자 대체.
 *
 * 나눔스퀘어 네오에는 악센트 라틴(é·ô)·키릴·그리스 문자·한자가 없다. resvg(2.6)는 글 하나에 없는 글자가
 * 하나라도 있으면 그 글 전체를 대체 글꼴의 보통 굵기로 다시 그린다(굵기가 사라짐). 그래서 그런 글만
 * 글 전체를 Pretendard(tools/fonts)로 지정해 굵기를 지킨다. 나머지 글은 나눔스퀘어 네오 그대로다.
 */
import fs from 'node:fs';

/** TrueType/OpenType cmap(형식 4·12) → 글자 코드 Set */
export function loadCmap(file) {
  const b = fs.readFileSync(file);
  const n = b.readUInt16BE(4);
  let cmap = -1;
  for (let i = 0; i < n; i++) {
    const r = 12 + i * 16;
    if (b.toString('latin1', r, r + 4) === 'cmap') { cmap = b.readUInt32BE(r + 8); break; }
  }
  if (cmap < 0) return null;
  const subs = [];
  for (let i = 0, k = b.readUInt16BE(cmap + 2); i < k; i++) {
    const r = cmap + 4 + i * 8;
    subs.push({ pid: b.readUInt16BE(r), eid: b.readUInt16BE(r + 2), off: cmap + b.readUInt32BE(r + 4) });
  }
  const pick = subs.find((s) => s.pid === 3 && s.eid === 10 && b.readUInt16BE(s.off) === 12)
    || subs.find((s) => s.pid === 0 && b.readUInt16BE(s.off) === 12)
    || subs.find((s) => s.pid === 3 && s.eid === 1 && b.readUInt16BE(s.off) === 4)
    || subs.find((s) => s.pid === 0 && b.readUInt16BE(s.off) === 4);
  if (!pick) return null;
  const set = new Set();
  const o = pick.off;
  if (b.readUInt16BE(o) === 12) {
    const groups = b.readUInt32BE(o + 12);
    for (let i = 0; i < groups; i++) {
      const g = o + 16 + i * 12;
      for (let c = b.readUInt32BE(g), e = b.readUInt32BE(g + 4); c <= e; c++) set.add(c);
    }
  } else {
    const seg = b.readUInt16BE(o + 6) / 2;
    const ends = o + 14, starts = ends + seg * 2 + 2, deltas = starts + seg * 2, ranges = deltas + seg * 2;
    for (let i = 0; i < seg; i++) {
      const end = b.readUInt16BE(ends + i * 2), start = b.readUInt16BE(starts + i * 2);
      const delta = b.readInt16BE(deltas + i * 2), ro = b.readUInt16BE(ranges + i * 2);
      for (let c = start; c <= end && c !== 0xffff; c++) {
        let gid;
        if (ro === 0) gid = (c + delta) & 0xffff;
        else {
          const at = ranges + i * 2 + ro + (c - start) * 2;
          gid = b.readUInt16BE(at);
          if (gid) gid = (gid + delta) & 0xffff;
        }
        if (gid) set.add(c);
      }
    }
  }
  return set;
}

/**
 * svg 문자열의 <text> 가운데 cmap에 없는 글자(공백 제외)가 든 것은 글 전체의 font-family를 family로 바꾼다.
 * (resvg 2.6은 글 하나에 없는 글자가 있으면 tspan으로 나눠도 그 글 전체를 대체 글꼴 보통 굵기로 그린다.
 *  글 전체를 대체 글꼴로 지정하면 굵기는 지킨다.) fallbackCmap을 주면 대체 글꼴에도 없는 글자(한자 등)가 든 글은
 * 바꾸지 않는다(어차피 resvg가 글자를 찾지 못한다). → [바꾼 svg, 바꾼 글 수]
 */
export function useFallback(svg, cmap, family, fallbackCmap) {
  if (!cmap || !family) return [svg, 0];
  const fam = family.replace(/"/g, '&quot;');
  let n = 0;
  const out = svg.replace(/<text\b[^>]*>[\s\S]*?<\/text>/g, (el) => {
    const txt = el.replace(/<[^>]*>/g, '').replace(/&[#\w]+;/g, ' ');
    let miss = false;
    for (const ch of txt) {
      const c = ch.codePointAt(0);
      if (/\s/.test(ch) || cmap.has(c)) continue;
      if (fallbackCmap && !fallbackCmap.has(c)) return el;
      miss = true;
    }
    if (!miss) return el;
    n++;
    const body = el.replace(/\sfont-family="[^"]*"/g, '');
    return body.replace(/^<text\b/, `<text font-family="${fam}"`);
  });
  return [out, n];
}
