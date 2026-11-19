#!/usr/bin/env python3
"""site/slides/*.pptx 점검 (npm run check:slides)

- python-pptx로 파일을 열어 장 수가 덱 JSON과 같은지, 모든 장에 발표자 노트(대본 포함)가 있는지 본다.
- 글 상자마다 실제 글꼴 폭(PIL)으로 줄바꿈을 계산해 상자 높이를 넘는지 본다.
  글꼴은 글자 조각(run)에 지정된 것(Pretendard·Black Han Sans, 저장소 fonts/ 폴더)으로 재고,
  없으면 맑은 고딕 → 시스템 한글 글꼴 순으로 잰다. (deck-render.js의 추정과 별개인 독립 점검)
- 그림 점검: manifest의 "exclude": true 그림을 덱이 쓰지 않는지, 덱 JSON에 그림이 있는 장은 PPTX에 그림이 실제로 들어갔는지, 파일 하나가 30MB를 넘지 않는지 본다.
- 글꼴 지정 점검: 본문 Pretendard·제목 Black Han Sans가 쓰였는지, 글꼴이 없을 때 맑은 고딕으로
  대체되도록 한글 문자 집합(charset -127)과 맑은 고딕 PANOSE가 붙어 있는지 본다.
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
FONTS_DIR = ROOT / "fonts"
FACE_FILES = {
    ("Pretendard", False): FONTS_DIR / "Pretendard-Regular.otf",
    ("Pretendard", True): FONTS_DIR / "Pretendard-Bold.otf",
    ("Black Han Sans", False): FONTS_DIR / "BlackHanSans-Regular.ttf",
    ("Black Han Sans", True): FONTS_DIR / "BlackHanSans-Regular.ttf",
}
FONT_CANDIDATES = [
    "/usr/share/fonts/truetype/malgun/malgun.ttf",
    "C:/Windows/Fonts/malgun.ttf",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
]
MAX_MB = 30  # PPTX 1개 최대 크기
IMAGES = ROOT / "research" / "images"


def excluded_images():
    """research/images/<id>/manifest.json 의 "exclude": true 그림 → {"img/research/<id>/<file>"}"""
    out = set()
    for man in IMAGES.glob("*/manifest.json"):
        try:
            arr = json.loads(man.read_text(encoding="utf-8"))
        except Exception:
            continue
        arr = arr if isinstance(arr, list) else arr.get("images", [])
        for m in arr:
            if isinstance(m, dict) and m.get("file") and str(m.get("exclude")).lower() == "true":
                out.add(f"img/research/{man.parent.name}/{m['file']}")
    return out
LINE_FACTOR = 1.2 * 1.1  # 글꼴 기본 줄 높이 × PPTX 줄 간격 배수(1.1)

_font_cache = {}


def font_path():
    for p in FONT_CANDIDATES:
        if Path(p).exists():
            return p
    return None


FONT_PATH = font_path()


def face_path(face=None, bold=False):
    p = FACE_FILES.get((face, bool(bold)))
    if p and p.exists():
        return str(p)
    return FONT_PATH


def text_width_pt(text, size_pt, path=None):
    path = path or FONT_PATH
    if not path:
        return sum(size_pt if ord(c) > 0x2E80 else size_pt * 0.55 for c in text)
    if path not in _font_cache:
        _font_cache[path] = ImageFont.truetype(path, 400)  # 400px 기준으로 재고 비례 환산
    return _font_cache[path].getlength(text) * size_pt / 400


def wrap_lines(text, size_pt, width_pt, path=None):
    lines = 0
    for hard in text.split("\n"):
        words = hard.split(" ")
        cur = 0.0
        n = 1
        for w in words:
            ww = text_width_pt(w, size_pt, path)
            sp = text_width_pt(" ", size_pt, path) if cur > 0 else 0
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
        first = p.runs[0] if p.runs else None
        path = face_path(first.font.name, first.font.bold) if first is not None else None
        indent = 0
        pPr = p._p.pPr
        if pPr is not None and pPr.get("marL"):
            indent = int(pPr.get("marL")) / 12700
        need += wrap_lines(text, size, width_pt - indent, path) * size * LINE_FACTOR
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
    faces = {}
    excluded = excluded_images()
    for f in files:
        deck_path = DECKS / f"{f.stem}.json"
        size_mb = f.stat().st_size / 1048576
        if size_mb > MAX_MB:
            problems.append(f"{f.stem}: 파일 크기 {size_mb:.1f}MB > {MAX_MB}MB (그림 크기를 줄이세요)")
        prs = Presentation(str(f))
        n = len(prs.slides)
        total_slides += n
        if deck_path.exists():
            deck = json.loads(deck_path.read_text(encoding="utf-8"))
            if n != len(deck["slides"]):
                problems.append(f"{f.stem}: 장 수 {n} ≠ 덱 {len(deck['slides'])}")
        else:
            problems.append(f"{f.stem}: 덱 JSON 없음")
            deck = None
        # 그림 장: 덱 JSON에 그림이 있는 장은 PPTX에도 그림(사진 도형)이 있어야 한다
        if deck:
            raw = json.dumps(deck, ensure_ascii=False)
            for x in excluded:
                if x in raw:
                    problems.append(f"{f.stem}: 제외 표시(exclude) 그림을 씀 — {x}")
            for i, (sd, s) in enumerate(zip(deck["slides"], prs.slides), 1):
                if (sd.get("image") or {}).get("src"):
                    if not any(sh.shape_type == 13 for sh in s.shapes):
                        problems.append(f"{f.stem} #{i}: 덱에는 그림({sd['image']['src']})이 있는데 PPTX에 그림 없음(파일 없음?)")
        for i, s in enumerate(prs.slides, 1):
            notes = s.notes_slide.notes_text_frame.text if s.has_notes_slide else ""
            if "[발표 대본" not in notes:
                problems.append(f"{f.stem} #{i}: 노트에 발표 대본 없음")
            for sh in s.shapes:
                if not sh.has_text_frame or not sh.text_frame.text.strip():
                    continue
                for p in sh.text_frame.paragraphs:
                    for r in p.runs:
                        faces[r.font.name] = faces.get(r.font.name, 0) + 1
                        rpr = r._r.find("{http://schemas.openxmlformats.org/drawingml/2006/main}rPr")
                        ea = rpr.find("{http://schemas.openxmlformats.org/drawingml/2006/main}ea") if rpr is not None else None
                        if ea is None or ea.get("charset") != "-127" or ea.get("panose") != "020B0503020000020004":
                            problems.append(f"{f.stem} #{i}: 글꼴 대체(맑은 고딕) 지정 없음 «{r.text[:20]}»")
                            break
                need, have = frame_overflow(sh)
                if need > have * 1.02 + 1:
                    problems.append(f"{f.stem} #{i}: 글 넘침 추정 {need:.0f}pt > {have:.0f}pt  «{sh.text_frame.text[:30]}»")
    print(f"점검 파일 {len(files)}개, 총 {total_slides}장 (측정 글꼴: fonts/ 의 Pretendard·Black Han Sans, 그 밖 {FONT_PATH or '근사치'})")
    print("쓰인 글꼴(글자 조각 수): " + ", ".join(f"{k} {v}" for k, v in sorted(faces.items(), key=lambda x: -x[1])))
    for need in ("Pretendard", "Black Han Sans"):
        if files and need not in faces:
            problems.append(f"글꼴 {need}이(가) 쓰이지 않음")
    if problems:
        print(f"문제 {len(problems)}건:")
        for p in problems:
            print("  -", p)
        sys.exit(1)
    print("문제 없음: 장 수 일치, 모든 장에 노트·대본, 글 넘침 없음, 그림 포함·크기 정상, 글꼴 지정·대체(맑은 고딕) 정상")


if __name__ == "__main__":
    main()
