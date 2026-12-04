#!/usr/bin/env python3
"""site/slides/*.pptx 점검 (npm run check:slides)

- python-pptx로 파일을 열어 장 수가 덱 JSON과 같은지, 모든 장에 발표자 노트(대본 포함)가 있는지 본다.
- 글 상자마다 실제 글꼴 폭(PIL)으로 줄바꿈을 계산해 상자 높이를 넘는지 본다.
  글꼴은 글자 조각(run)에 지정된 것(나눔스퀘어 네오 Regular·Bold·ExtraBold, 저장소 fonts/ 폴더)으로 재고,
  없으면 맑은 고딕 → 시스템 한글 글꼴 순으로 잰다. (deck-render.js의 추정과 별개인 독립 점검)
- 그림 점검: manifest의 "exclude": true 그림을 덱이 쓰지 않는지, 덱 JSON에 그림이 있는 장은 PPTX에 그림이 실제로 들어갔는지, 파일 하나가 30MB를 넘지 않는지 본다.
- 글꼴 지정 점검: 본문 NanumSquare Neo Regular·제목 NanumSquare Neo ExtraBold가 쓰였는지, 글꼴이 없을 때 맑은 고딕으로
  대체되도록 한글 문자 집합(charset -127)과 맑은 고딕 PANOSE가 붙어 있는지 본다.
- 발표 내용 점검: 슬라이드 본문(제목·항목·표·캡션)과 대본(글·진행 신호·연결 멘트)에 '확인 필요'·'검색 요약'·'교관용'
  문자열이 없는지 본다(검증 흔적·교관용 블록이 피교육생 화면·대본으로 새지 않게). 교관 참고 장(role briefing, 발표용 아님)은
  빼고, 출처·이미지 출처 장은 따옴표 속 기사·자료 제목(「…」 『…』 “…” "…")을 빼고 본다. PPTX 장의 글도 같은 기준으로 본다.
- 전술지도·그래픽 점검: 지도 장(img/maps/…)은 단계 그림이 maps.json에 있고 파일이 있으며, PPTX 그림 폭 5in 이상·비율 유지,
  그림 아래 출처(등급·근거·Mapzen 바탕 고도)와 노트의 [전술지도] 블록이 있고, 이미지 출처 장에 지도·바탕 고도 출처가 있는지 본다.
  그래픽 장(img/graphics/…)은 파일과 출처 표기가 있는지 본다.
사용: python3 tools/check-slides.py [id ...] [--decks=<덱 JSON 폴더>] [--slides=<PPTX 폴더>]
     (--decks·--slides는 시험용: 기본 site/data/decks, site/slides)
"""
import json
import re
import sys
from pathlib import Path

from pptx import Presentation
from pptx.util import Emu
from PIL import ImageFont

ROOT = Path(__file__).resolve().parent.parent


def _opt(name, default):
    for a in sys.argv[1:]:
        if a.startswith(f"--{name}="):
            return Path(a.split("=", 1)[1]).resolve()
    return default


SLIDES = _opt("slides", ROOT / "site" / "slides")
DECKS = _opt("decks", ROOT / "site" / "data" / "decks")
# 발표 내용(슬라이드 본문·대본)에 있으면 안 되는 글: 검증 흔적, 교관용 블록 표시
FORBIDDEN = ("확인 필요", "검색 요약", "교관용")
QUOTED = re.compile(r"「[^」]*」|『[^』]*』|“[^”]*”|\"[^\"]*\"")


def presented_texts(slide):
    """덱 JSON 한 장 → [(칸 이름, 글)] — 피교육생에게 보이거나 교관이 소리 내어 읽는 글"""
    out = [("제목", slide.get("title") or "")]
    for it in slide.get("body") or []:
        if not isinstance(it, dict):
            continue
        for k in ("label", "text", "answer"):
            if it.get(k):
                out.append(("본문", str(it[k])))
        for x in it.get("sub") or []:
            out.append(("본문", str(x)))
    table = slide.get("table") or {}
    for c in table.get("columns") or []:
        out.append(("표", str(c)))
    for r in table.get("rows") or []:
        out.append(("표", " | ".join(str(c) for c in r)))
    img = slide.get("image") or {}
    if img.get("caption"):
        out.append(("캡션", str(img["caption"])))
    sc = slide.get("script") or {}
    out.append(("대본", sc.get("text") or ""))
    out.append(("연결 멘트", sc.get("transition") or ""))
    for c in sc.get("cues") or []:
        out.append(("진행 신호", str(c)))
    return out


def forbidden_in(text, role):
    """글에 든 금지 문자열 목록(출처·이미지 출처 장은 따옴표 속 제목을 빼고 본다)"""
    t = QUOTED.sub(" ", text) if role in ("sources", "credits") else text
    return [w for w in FORBIDDEN if w in t]


def check_presented(stem, deck, prs, problems):
    """슬라이드 본문·대본에 검증 흔적·교관용 표시가 없는지(교관 참고 장 제외)"""
    slides = deck.get("slides") or []
    # 덱 제목·부제는 표지에 그려진다
    for field in ("title", "subtitle"):
        bad = forbidden_in(str(deck.get(field) or ""), "title")
        if bad:
            problems.append(f"{stem}: 덱 {'제목' if field == 'title' else '부제'}에 '{bad[0]}' — «{deck.get(field)}»")
    for i, sd in enumerate(slides, 1):
        role = sd.get("role") or ""
        if role == "briefing":
            continue
        for field, text in presented_texts(sd):
            bad = forbidden_in(text, role)
            if bad:
                k = text.find(bad[0])
                problems.append(f"{stem} #{i}: {field}에 '{bad[0]}' — «{text[max(0, k - 25):k + 20]}»")
    if prs is None:
        return
    for i, (sd, s) in enumerate(zip(slides, prs.slides), 1):
        role = sd.get("role") or ""
        if role == "briefing":
            continue
        for sh in s.shapes:
            if sh.has_text_frame:
                bad = forbidden_in(sh.text_frame.text, role)
                if bad:
                    problems.append(f"{stem} #{i}: PPTX 글 상자에 '{bad[0]}' — «{sh.text_frame.text[:40]}»")
FONTS_DIR = ROOT / "fonts"
# 나눔스퀘어 네오는 굵기마다 글꼴 이름이 따로다(Windows). 굵은 글은 bold도 켜지만 글꼴 자체가 굵어 덧칠하지 않는다.
FACE_FILES = {
    ("NanumSquare Neo Regular", False): FONTS_DIR / "NanumSquareNeo-bRg.ttf",
    ("NanumSquare Neo Regular", True): FONTS_DIR / "NanumSquareNeo-cBd.ttf",
    ("NanumSquare Neo Bold", False): FONTS_DIR / "NanumSquareNeo-cBd.ttf",
    ("NanumSquare Neo Bold", True): FONTS_DIR / "NanumSquareNeo-cBd.ttf",
    ("NanumSquare Neo ExtraBold", False): FONTS_DIR / "NanumSquareNeo-dEb.ttf",
    ("NanumSquare Neo ExtraBold", True): FONTS_DIR / "NanumSquareNeo-dEb.ttf",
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
SITE = ROOT / "site"
MIN_MAP_W_IN = 5.0  # 지도 그림 최소 폭(인치) — 이보다 작으면 단계 지도 글자를 읽기 어렵다


def check_maps(stem, deck, prs, problems):
    """전술지도(img/maps/<id>/stage-n.png)·그래픽(img/graphics/…) 장 점검"""
    slides = deck.get("slides") or []
    map_slides, meta_cache = [], {}
    for i, (sd, s) in enumerate(zip(slides, prs.slides), 1):
        img = sd.get("image") or {}
        src = img.get("src") or ""
        if not src.startswith(("img/maps/", "img/graphics/")):
            continue
        if not (SITE / src).exists():
            problems.append(f"{stem} #{i}: 그림 파일 없음 {src}")
            continue
        if not (img.get("credit") or "").strip():
            problems.append(f"{stem} #{i}: 그림 출처 표기 없음 {src}")
        if src.startswith("img/graphics/"):
            continue
        map_slides.append(i)
        mid = src.split("/")[2]
        if mid not in meta_cache:
            mj = SITE / "img" / "maps" / mid / "maps.json"
            meta_cache[mid] = json.loads(mj.read_text(encoding="utf-8")) if mj.exists() else None
        meta = meta_cache[mid]
        if not meta:
            problems.append(f"{stem} #{i}: maps.json 없음 (img/maps/{mid}/maps.json)")
            continue
        if not any(st.get("file") == src for st in meta.get("stages") or []):
            problems.append(f"{stem} #{i}: maps.json에 없는 단계 그림 {src}")
        if "Mapzen" not in img["credit"] or meta.get("tierLabel", "") not in img["credit"]:
            problems.append(f"{stem} #{i}: 지도 출처에 등급·바탕 고도(Mapzen) 표기 없음")
        notes = sd.get("notes") or ""
        if "[전술지도]" not in notes or "Mapzen" not in notes:
            problems.append(f"{stem} #{i}: 노트에 [전술지도] 출처·근사 안내 없음")
        pics = [sh for sh in s.shapes if sh.shape_type == 13]
        if pics:
            pic = max(pics, key=lambda p: p.width)
            w_in, h_in = pic.width / 914400, pic.height / 914400
            if w_in < MIN_MAP_W_IN:
                problems.append(f"{stem} #{i}: 지도 그림 폭 {w_in:.2f}in < {MIN_MAP_W_IN}in (읽기 어려움)")
            try:
                from PIL import Image
                with Image.open(SITE / src) as im:
                    ratio = im.width / im.height
                if abs((w_in / h_in) / ratio - 1) > 0.02:
                    problems.append(f"{stem} #{i}: 지도 그림 비율 바뀜 {w_in:.2f}×{h_in:.2f}in")
            except Exception:
                pass
        ptext = " ".join(sh.text_frame.text for sh in s.shapes if sh.has_text_frame)
        # 전술지도 전체 화면 장(map-full)은 출처 띠가 지도 그림 안에 있다(build-maps가 그림 아래 띠에 원본·바탕 고도를 적음)
        if sd.get("layout") == "map-full":
            if not pics or pics and max(pics, key=lambda p: p.width).width / 914400 < 13.0:
                problems.append(f"{stem} #{i}: 지도 전체 화면 장인데 그림이 장을 채우지 않음")
            continue
        if "Mapzen" not in ptext:
            problems.append(f"{stem} #{i}: PPTX 지도 장에 출처(바탕 고도) 글 없음")
    if map_slides:
        credits = " ".join(json.dumps(sd.get("body") or [], ensure_ascii=False) for sd in slides if sd.get("role") == "credits")
        if "Mapzen Terrain Tiles" not in credits:
            problems.append(f"{stem}: 이미지 출처 장에 전술지도 바탕 고도(Mapzen Terrain Tiles) 없음")
        for meta in meta_cache.values():
            if meta and meta.get("title") and meta["title"] not in credits:
                problems.append(f"{stem}: 이미지 출처 장에 지도 «{meta['title']}» 없음")


LINE_FACTOR = 1.2 * 1.15  # 글꼴 기본 줄 높이(넉넉히 1.2em; 나눔스퀘어 네오 실측 1.105em) × PPTX 줄 간격 배수(deck-render.js LINE 1.15)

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


_cmap_cache = {}


def font_cmap(path):
    """글꼴의 글자 코드 집합(fontTools가 없으면 None — 글자별 대체 없이 잰다)."""
    if path not in _cmap_cache:
        try:
            from fontTools.ttLib import TTFont
            _cmap_cache[path] = set(TTFont(path, fontNumber=0, lazy=True).getBestCmap() or {})
        except Exception:
            _cmap_cache[path] = None
    return _cmap_cache[path]


def _measure(text, size_pt, path):
    if not path:
        return sum(size_pt if ord(c) > 0x2E80 else size_pt * 0.55 for c in text)
    if path not in _font_cache:
        _font_cache[path] = ImageFont.truetype(path, 400)  # 400px 기준으로 재고 비례 환산
    return _font_cache[path].getlength(text) * size_pt / 400


def text_width_pt(text, size_pt, path=None):
    path = path or FONT_PATH
    # 나눔스퀘어 네오에 없는 글자(é·키릴·한자 등)는 PowerPoint가 다른 글꼴로 대신 그리므로 시스템 글꼴로 잰다
    cm = font_cmap(path) if path and path != FONT_PATH else None
    if not cm or all(ord(c) in cm or c.isspace() for c in text):
        return _measure(text, size_pt, path)
    w, run, run_ok = 0.0, "", True
    for c in text:
        ok = ord(c) in cm or c.isspace()
        if run and ok != run_ok:
            w += _measure(run, size_pt, path if run_ok else FONT_PATH)
            run = ""
        run_ok = ok
        run += c
    if run:
        w += _measure(run, size_pt, path if run_ok else FONT_PATH)
    return w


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
        # 발표 내용: 슬라이드 본문·대본에 검증 흔적·교관용 표시가 없어야 한다
        if deck:
            check_presented(f.stem, deck, prs, problems)
            check_maps(f.stem, deck, prs, problems)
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
    print(f"점검 파일 {len(files)}개, 총 {total_slides}장 (측정 글꼴: fonts/ 의 나눔스퀘어 네오, 그 밖 {FONT_PATH or '근사치'})")
    print("쓰인 글꼴(글자 조각 수): " + ", ".join(f"{k} {v}" for k, v in sorted(faces.items(), key=lambda x: -x[1])))
    for need in ("NanumSquare Neo Regular", "NanumSquare Neo ExtraBold"):
        if files and need not in faces:
            problems.append(f"글꼴 {need}이(가) 쓰이지 않음")
    if problems:
        print(f"문제 {len(problems)}건:")
        for p in problems:
            print("  -", p)
        sys.exit(1)
    print("문제 없음: 장 수 일치, 모든 장에 노트·대본, 글 넘침 없음, 그림 포함·크기 정상, 전술지도·그래픽 출처·크기 정상, 글꼴 지정·대체(맑은 고딕) 정상, 본문·대본에 검증 흔적·교관용 표시 없음")


if __name__ == "__main__":
    main()
