#!/usr/bin/env python3
"""site/slides/*.pptx 점검 (npm run check:slides)

- python-pptx로 파일을 열어 장 수가 덱 JSON과 같은지, 모든 장에 발표자 노트(대본 포함)가 있는지 본다.
- 글 상자마다 실제 글꼴 폭(PIL, 시스템 한글 글꼴)으로 줄바꿈을 계산해 상자 높이를 넘는지 본다.
  (deck-render.js의 추정과 별개인 독립 점검. 맑은 고딕이 없으면 비슷한 폭의 한글 글꼴로 잰다.)
사용: python3 tools/check-slides.py [id ...]
"""
import json
import sys
from pathlib import Path

from pptx import Presentation
from pptx.util import Emu
from PIL import ImageFont

ROOT = Path(__file__).resolve().parent.parent
SLIDES = ROOT / "site" / "slides"
DECKS = ROOT / "site" / "data" / "decks"
FONT_CANDIDATES = [
    "/usr/share/fonts/truetype/malgun/malgun.ttf",
    "C:/Windows/Fonts/malgun.ttf",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
]
LINE_FACTOR = 1.2 * 1.1  # 글꼴 기본 줄 높이 × PPTX 줄 간격 배수(1.1)

_font_cache = {}


def font_path():
    for p in FONT_CANDIDATES:
        if Path(p).exists():
            return p
    return None


FONT_PATH = font_path()


def text_width_pt(text, size_pt):
    if not FONT_PATH:
        return sum(size_pt if ord(c) > 0x2E80 else size_pt * 0.55 for c in text)
    key = round(size_pt * 4)
    if key not in _font_cache:
        _font_cache[key] = ImageFont.truetype(FONT_PATH, 400)  # 400px 기준으로 재고 비례 환산
    f = _font_cache[key]
    return f.getlength(text) * size_pt / 400


def wrap_lines(text, size_pt, width_pt):
    lines = 0
    for hard in text.split("\n"):
        words = hard.split(" ")
        cur = 0.0
        n = 1
        for w in words:
            ww = text_width_pt(w, size_pt)
            sp = text_width_pt(" ", size_pt) if cur > 0 else 0
            if cur + sp + ww <= width_pt:
                cur += sp + ww
                continue
            if cur > 0:
                n += 1
                cur = 0
            while ww > width_pt:
                n += 1
                ww -= width_pt
            cur = ww
        lines += n
    return lines


def frame_overflow(shape):
    tf = shape.text_frame
    ins = (tf.margin_left or Emu(91440)) + (tf.margin_right or Emu(91440))
    vins = (tf.margin_top or Emu(45720)) + (tf.margin_bottom or Emu(45720))
    width_pt = (shape.width - ins) / 12700
    height_pt = (shape.height - vins) / 12700
    need = 0.0
    for i, p in enumerate(tf.paragraphs):
        text = "".join(r.text for r in p.runs)
        sizes = [r.font.size.pt for r in p.runs if r.font.size] or [18]
        size = max(sizes)
        indent = 0
        pPr = p._p.pPr
        if pPr is not None and pPr.get("marL"):
            indent = int(pPr.get("marL")) / 12700
        need += wrap_lines(text, size, width_pt - indent) * size * LINE_FACTOR
        if i > 0 and pPr is not None:
            sb = pPr.find("{http://schemas.openxmlformats.org/drawingml/2006/main}spcBef")
            if sb is not None:
                pts = sb.find("{http://schemas.openxmlformats.org/drawingml/2006/main}spcPts")
                if pts is not None:
                    need += int(pts.get("val")) / 100
    return need, height_pt


def main():
    ids = [a for a in sys.argv[1:] if not a.startswith("-")]
    files = sorted(SLIDES.glob("*.pptx"))
    if ids:
        files = [f for f in files if any(x in f.stem for x in ids)]
    problems, total_slides = [], 0
    for f in files:
        deck_path = DECKS / f"{f.stem}.json"
        prs = Presentation(str(f))
        n = len(prs.slides)
        total_slides += n
        if deck_path.exists():
            deck = json.loads(deck_path.read_text(encoding="utf-8"))
            if n != len(deck["slides"]):
                problems.append(f"{f.stem}: 장 수 {n} ≠ 덱 {len(deck['slides'])}")
        else:
            problems.append(f"{f.stem}: 덱 JSON 없음")
        for i, s in enumerate(prs.slides, 1):
            notes = s.notes_slide.notes_text_frame.text if s.has_notes_slide else ""
            if "[발표 대본" not in notes:
                problems.append(f"{f.stem} #{i}: 노트에 발표 대본 없음")
            for sh in s.shapes:
                if not sh.has_text_frame or not sh.text_frame.text.strip():
                    continue
                need, have = frame_overflow(sh)
                if need > have * 1.02 + 1:
                    problems.append(f"{f.stem} #{i}: 글 넘침 추정 {need:.0f}pt > {have:.0f}pt  «{sh.text_frame.text[:30]}»")
    print(f"점검 파일 {len(files)}개, 총 {total_slides}장 (측정 글꼴: {FONT_PATH or '근사치'})")
    if problems:
        print(f"문제 {len(problems)}건:")
        for p in problems:
            print("  -", p)
        sys.exit(1)
    print("문제 없음: 장 수 일치, 모든 장에 노트·대본, 글 넘침 없음")


if __name__ == "__main__":
    main()
