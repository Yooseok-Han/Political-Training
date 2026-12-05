# 전술지도 데이터 형식 (`research/maps/<전투 id>.json`)

전투 하나에 파일 하나. 지도 제작 에이전트(tactical-map-maker)가 만들고, `tools/build-maps.mjs`가 단계별 지도 그림으로 그린다.
좌표는 모두 **[위도, 경도]** 순서다(전투 자료 frontmatter `coords`와 같음).

```jsonc
{
  "id": "dabudong",                          // research/battles 의 frontmatter id
  "battle": "research/battles/09-dabudong.md",
  "tier": "A",                               // A: 퍼블릭 도메인 원본 작전도를 따라 그림 · B: 공식 서술의 상대 위치만(축척 없음) · C: 전해지는 진형·지형 설명
  "tier_note": "미 육군 군사사센터(CMH) 작전도를 한국어로 다시 그림. 부대 위치는 원본 지도 판독 근사값",
  "title": "다부동 전투 작전 경과도",
  "bbox": [35.95, 128.35, 36.25, 128.75],    // [남, 서, 북, 동] — 지도에 그릴 범위
  "land_threshold": 1,                       // (선택) 이 고도(m)보다 높으면 육지로 그린다. 기본 1 — 얕은 바다·해협의 0~2m 잡음을 피함
  "sides": { "friendly": "국군·유엔군", "enemy": "북한군" },   // (선택) 범례의 진영 이름('아군 — 국군·유엔군'). 없으면 부대 이름에서 짐작한다(어색하면 꼭 적는다)
  "places": [                                // 지형 이름(고지·강·마을·해협). 지도에 글자로 찍는다
    { "name": "유학산", "coord": [36.07, 128.47], "kind": "peak", "ele": 839, "source": "s1" },
    { "name": "낙동강", "kind": "river", "path": [[36.2, 128.38], [36.1, 128.39]], "source": "s2" },
    { "name": "328고지", "coord": [36.05, 128.46], "kind": "hill", "stages": [3, 4], "source": "s1" }
    // kind: peak | hill | town | river | sea | strait | island | road | pass
    // stages(선택): 이 지명을 찍을 단계 번호. 확대도에만 필요한 고지·마을은 넓은 지도에 찍히지 않게 적는다
    // 그 단계의 제목·설명·요소 글자에 나오지 않는 지명은 '배경 지명' — 옆에 자리가 없으면 빠진다(지시선을 달고 멀리 놓지 않음)
    // 강·도로는 path(선)로 적는다. 바탕 지형 데이터에 강이 없으므로 교육에 꼭 필요한 강만 근사로 그린다
  ],
  "stages": [
    {
      "n": 1,
      "steps": [1, 2],                       // 전투 자료 '## 상세 전개'의 번호(이 단계 지도가 설명하는 항목)
      "title": "8월 초 — 낙동강 방어선 형성",
      "when": "1950-08-01~11",
      "caption": "국군 제1사단이 낙동강 동안으로 물러나 방어선을 폈다.",   // 한두 문장, 피교육생용
      "bbox": [36.0, 128.4, 36.15, 128.6],   // (선택) 이 단계만 확대해 그릴 범위. 없으면 파일의 bbox
      "units": [
        { "id": "rok1", "side": "friendly", "label": "국군 1사단", "echelon": "division", "type": "infantry",
          "coord": [36.08, 128.48], "source": "s1" }
        // side: friendly(아군·국군·연합군 — 청색) | enemy(적군 — 적색) | neutral
        // echelon: army | corps | division | brigade | regiment | battalion | company | platoon | squad | fleet | squadron | ship
        // type: infantry | armor | artillery | mechanized | airborne | marine | naval | air | engineer | hq | militia
      ],
      "moves": [
        { "unit": "nk13", "side": "enemy", "kind": "attack", "path": [[36.2, 128.4], [36.1, 128.5]], "label": "(선택) 화살표 글자 — 자리가 없으면 빠진다(빌드 '참고'에 나옴)", "source": "s1" }
        // kind: attack | advance | withdraw | landing | naval | air | flank | current(조류·해류 — unit 없이 side neutral)
      ],
      "lines": [
        { "label": "낙동강 방어선", "side": "friendly", "style": "front", "path": [[36.3, 128.4], [35.9, 128.4]], "source": "s1" }
        // style: front(전선) | defense(방어선) | objective(목표선) | boundary(경계)
      ],
      "areas": [
        { "label": "볼링앨리", "side": "neutral", "polygon": [[36.1, 128.5], [36.1, 128.55], [36.05, 128.55]], "legend": "(선택) 범례 이름 — 없으면 '주요 지역'", "source": "s3" }
      ],
      "marks": [
        { "label": "융단폭격", "kind": "air", "coord": [36.1, 128.4], "source": "s1" }   // kind: air | fire | explosion | sinking | event
      ]
    }
  ],
  "sources": [
    { "id": "s1", "title": "Appleman, South to the Naktong, North to the Yalu (CMH, 1961), Map V", "url": "https://history.army.mil/...", "license": "퍼블릭 도메인(미국 정부 저작물)", "used_for": "부대 위치·방어선" }
  ],
  "approximation": "부대 위치는 원본 지도에서 판독한 근사값(오차 수 km). 화살표는 기동 방향을 나타내며 정확한 경로가 아니다.",
  "checked": "2026-12-03"
}
```

## 원칙
- 모든 부대·화살표·선·표시에 `source`(sources의 id)를 단다. 근거가 없는 요소는 넣지 않는다.
- 단계는 4~8개. 각 단계는 `steps`로 전투 자료의 상세 전개 번호와 이어 둔다(슬라이드의 '상세 전개 1~2단계' 장에 그 단계 지도가 들어간다).
- 단계마다 그리는 요소는 10~15개 이내로, 교육에 필요한 것만.
- 부대 이름은 전투 자료 본문과 같은 표기를 쓴다.
- 확인 못 한 위치는 그리지 않고 `notes` 배열(파일 최상위)에 적는다.
