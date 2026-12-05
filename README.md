# Political-Training — 장병 정신전력교육 자료실

간부가 교육장에서 띄워 진행하고, 장병이 휴대폰으로도 보는 정신전력교육 자료(전투사 + 전쟁영웅 + 전쟁사 영화) 정적 웹사이트입니다.
빌드 도구 없이 `site/` 폴더만 웹 서버에 올리면 동작하고, 모든 경로는 상대 경로라 GitHub Pages에 바로 배포할 수 있습니다.

- 내용은 `research/`의 검증 자료에서만 가져옵니다. 원 자료의 `[확인 필요]` 표시는 화면에 노란 표시로 그대로 보입니다.
- 디자인 기준: `docs/DESIGN_REFERENCES.md`의 '디자인 결정'과 `site/css/tokens.css`(글꼴 나눔스퀘어 네오 한 가족: 본문 400, 굵게 700, 표어·짧은 제목 800).

## 사이트 구조

```
research/                 원 자료(마크다운) — 사이트 데이터의 유일한 출처
  battles/*.md            전투사 (frontmatter: id, title, scope, era, branch, date, tags, keywords, themes …)
  films/*.md              전쟁사 영화·드라마 (related_battle로 전투와 연결)
  heroes/k01~k40, w01~w18 전쟁영웅(국내 k·국제 w, related_battles로 전투와 연결). EXCLUDED.md는 제외 인물 검토 메모(사이트에 싣지 않음)
  images/<id>/            사진·지도·초상 등(퍼블릭 도메인·CC·공공누리 제1유형) + manifest.json(제목·저작자·라이선스·원본 주소·종류)
  TAGS.md                 해시태그 사전 + 연관어(문장 검색용)
tools/
  build-site-data.mjs     npm run data   research → site/data/*.json(battles·films·heroes·synonyms) + site/research/ 사본
  build-graphics.mjs      npm run graphics  research/images → site/img/research/<id>/ 복사(큰 그림은 줄임),
                          frontmatter coords·timeline·전력 비교 표 → site/img/generated/<id>-map|timeline|forces.png (+ <id>.json 설명)
  build-decks.mjs         npm run decks  research → site/data/decks/<id>.json (슬라이드 덱 초안: 기본 10~14장, 심화 절이 있으면 확장판 28~32장, 전쟁영웅 24~30장)
  lib/research.mjs        research 공용 파서(coords·timeline·표·수치·그림 크기·manifest)
  build-slides.mjs        npm run slides 덱 JSON → site/slides/<id>.pptx
  build-index.mjs         npm run index  research → research/INDEX.md (자료 목록 표)
  check-slides.py         npm run check:slides  PPTX 장 수·노트·글 넘침·글꼴·그림 포함·파일 크기(30MB) 점검
fonts/                    교육장 PC 설치용 글꼴(나눔스퀘어 네오 Regular·Bold·ExtraBold·Heavy TTF)과 OFL 라이선스 전문
tools/fonts/              그림·지도 생성용 대체 글꼴(Pretendard, OFL) — 나눔스퀘어 네오에 없는 é·키릴 문자가 든 글에만 쓴다(tools/font-fallback.mjs)
firestore.rules           좋아요·문의 Firestore 보안 규칙
docs/
  DESIGN_REFERENCES.md    디자인 조사와 결정
  FIREBASE_SETUP.md       좋아요·1:1 문의 저장소(Firebase) 설정 안내
  screenshots/            화면 캡처(대시보드 데스크톱·모바일, 상세, 검색 결과, 전쟁영웅 목록·상세 heroes-list-*.jpg·hero-detail-desktop.jpg, 슬라이드 장 모음)
site/                     ← 이 폴더만 배포
  index.html              대시보드: 통합 검색(해시태그·문장·연관 검색어·자동완성), 국내/국제·군별·주제·시대 필터,
                          '자료' 필터(전투사·전쟁영웅·영화), 정렬(기본: 국내 전투→국제 전투→전쟁영웅→영화, 각 번호순·시대순·좋아요 많은 순·가나다순),
                          인기 자료(군별·주제별), 자료 카드, 연표
  battle.html?id=<id>     전투 상세: 요약 → 도입 질문 → 전투 이야기(배경·참전 세력·전개·결과·인물) → 교훈
                          (+우리 군이 배울 점) → 토의 → 퀴즈(눌러서 정답) → 이 전투의 영웅 → 관련 영화 → 출처 → 해시태그
  heroes.html             전쟁영웅 목록(국내/국제·군별·시대 필터, 문장 검색, 기본 순서: 국내 현대→국내 6·25→국내 전근대·독립운동→국제)
  hero.html?id=<id>       영웅 상세: 초상(출처) → 교육 전 참고 상자 → 한 줄 소개 → 도입 질문 → 생애 연표 → 결정적 순간 → 남긴 말
                          → 훈장과 추서·기억과 기념 → 리더십·교훈(우리 군이 배울 점, 오늘의 나에게) → 사례 토의·토의 질문 → 퀴즈 → 관련 전투 → 출처
  films.html              전쟁영화 목록(국내/국제·군별·형식 필터, 문장 검색)
  film.html?id=<id>       영화 상세: 실제 역사 배경, 사실과 각색 비교, 교육 활용 장면, 교훈, 토의, 상영 팁, 관련 전투
  tags.html               해시태그 목록(분류별, 태그별 자료 수, 연관어 사전)
  guide.html              교관 진행 가이드(50분 진행 예시, 영화 활용 진행 예시, 인물 중심 진행 예시, 군별 추천 구성, 전투 선택 요령)
  editor.html?id=<id>     슬라이드 편집기(직접 편집 + Claude 수정 요청, PPTX 내보내기)
  script.html?id=<id>     발표 대본(인쇄용)
  css/tokens.css          디자인 토큰      css/site.css  사이트 화면(다크모드·360px·인쇄 포함)  css/editor.css  편집기
  js/app.js               공통(데이터·카드·좋아요 버튼·문의 창)   js/search.js  검색 엔진
  js/feedback.js          좋아요·문의 어댑터 getLikes(ids) / toggleLike(id) / submitInquiry(payload)
  js/index.js battle.js film.js films.js heroes.js hero.js tags.js guide.js detail.js   페이지별 스크립트
  data/battles.json films.json heroes.json synonyms.json   ← npm run data 가 생성 (손으로 고치지 않음)
  data/feedback-config.json                    ← 좋아요·문의 저장소 설정(Firebase)
  data/decks/<id>.json, data/decks/index.json  ← npm run decks
  slides/<id>.pptx                             ← npm run slides (그림 포함)
  img/research/<id>/                           ← npm run graphics 가 research/images 에서 복사(덱 JSON이 이 경로를 참조)
  img/generated/<id>-*.png, <id>.json          ← npm run graphics 가 만든 위치도·연표·막대 도표
  research/                                    ← npm run data 가 복사한 원 자료 사본(편집기가 읽음)
```

자료 카드·상세 페이지의 버튼은 경로 규칙 `slides/<id>.pptx`, `editor.html?id=<id>`, `script.html?id=<id>`를 따르고,
`data/decks/index.json`에 덱이 있을 때만 켜집니다.

### 검색

- 해시태그: 검색창에 `#리`처럼 치면 태그 자동완성. 여러 태그를 고르면 모두 붙은 자료만 남습니다(AND). 카드·상세의 태그 칩을 누르면 그 태그로 검색됩니다.
- 문장 검색: "수적으로 불리한데 이긴 해전"처럼 입력하면 낱말로 나누고 조사를 뗀 뒤, `TAGS.md` 연관어 사전(`synonyms.json`)·자료별 `keywords`·제목·요약·본문과 맞춰 점수순으로 보여 줍니다. 찾은 표준 태그는 **연관 검색어** 칩으로 뜨고, 누르면 그 태그로 좁혀집니다. 입력하는 동안에도 연관 검색어를 제안합니다.
- 검색 상태는 주소에 남습니다: `index.html?tag=리더십&tag=해전`, `index.html?q=후임+챙기는+선임&branch=육군`.

## 전쟁영웅 파트

`research/heroes/`의 인물 파일(국내 `k01`~`k40`, 국제 `w01`~`w18`)을 `npm run data`가 `site/data/heroes.json`으로 만듭니다. 화면은 이 데이터만 읽습니다.

- **목록 `heroes.html`**: 국내/국제·군별·시대 필터와 검색(이름·부대·문장, 연관 검색어). 기본 순서는 국내 현대(베트남전·북한도발·해외파병) → 국내 6·25전쟁 → 국내 전근대·독립운동 → 국제 묶음이고, 묶음 안은 파일 번호 순입니다. 카드에는 초상·이름·계급·한 줄 소개·훈장·해시태그·좋아요·[PPT 받기][슬라이드 편집][대본]이 있습니다.
  - 초상은 `research/images/<id>/manifest.json`에서 `"kind": "portrait"`인 그림만 씁니다. 초상이 없으면 별 표지로 대신합니다(관련 사진을 본인 사진처럼 보이지 않게).
  - 주소로 상태를 공유할 수 있습니다: `heroes.html?scope=국제&branch=해군`, `heroes.html?era=6·25전쟁`, `heroes.html?q=부하를+구하다+순직`.
- **상세 `hero.html?id=<id>`**: 초상과 출처(저작자·라이선스·원본), 생몰, 관련 전투 → 한 줄 소개 → 도입 질문 → 생애 연표(frontmatter `timeline`) → 시대 배경·생애 → 결정적 순간·함께한 사람들 → 남긴 말 → 훈장과 추서·기억과 기념 → 리더십·정신 분석·정신전력 교훈·우리 군이 배울 점·오늘의 나에게 → 사례 토의·토의 질문 → 퀴즈(눌러서 정답) → 관련 전투(같은 전투의 영화·다른 영웅 포함) → 출처·참고 논문 → 해시태그. 좋아요와 [1:1 문의]가 있습니다.
  - 파일의 `## 한 줄 소개` 아래 인용문(`>`)이 **교육 전 참고** 또는 **교육 시 유의**로 시작하면 제목 아래 노란 안내 상자로 보입니다(예: 홍범도, 베트남전 인물, 천안함 46용사). 다른 인용문(→ 다른 파일 안내 등)은 회색 안내로 보입니다.
  - 본문 속 `→ k29` 같은 파일 번호, `research/battles/….md` 경로, `` `전투 id` ``는 해당 인물·전투·영화 페이지 링크로 바뀝니다(글자는 자료 제목).
- **대시보드·검색**: '자료' 필터의 **전쟁영웅**, 해시태그(`#전쟁영웅`, `#호국영웅` …)·문장 검색·연관 검색어·좋아요 정렬·인기 자료에 영웅이 함께 들어갑니다. `#전쟁영웅` 연관어(영웅, 위인, 용사, 훈장, 순직 …)는 `research/TAGS.md`에서 읽습니다.
- **전투와 연결**: 영웅 파일 `related_battles: [전투 id, …]`를 거꾸로 모아 전투 상세에 **이 전투의 영웅**을 보여 주고(`battles.json`의 `heroes`), 영웅 상세에는 **관련 전투** 링크를 둡니다.
- **생존 인물**(`living: true`): 카드·상세 어디에도 '생존' 표시를 하지 않고, 생몰과 출생 연표 항목을 싣지 않습니다. 한 줄 소개·안내문에 든 작성 원칙 문장("생존 인물이므로 공개된 공적 행적만 다룬다" 등)도 화면 데이터에서 뺍니다(원 자료 사본에는 남음).
- **교관 가이드**의 '인물 중심 교육 진행 예시(50분)'에 인물 자료로 한 차시를 진행하는 순서가 있습니다.
- 슬라이드 경로 규칙은 전투·영화와 같습니다(`slides/<id>.pptx`, `editor.html?id=<id>`, `script.html?id=<id>`). `data/decks/index.json`에 그 영웅 덱이 들어가면 버튼이 켜지고, 그 전에는 'PPT 준비 중'으로 보입니다.

### 영웅 자료 추가

1. `research/heroes/k41-<slug>.md`(국내) 또는 `w19-<slug>.md`(국제)를 기존 파일과 같은 형식으로 씁니다.
   - frontmatter: `id`, `title`(이름 + 괄호 안 계급·직책 — 괄호 안이 카드의 계급 줄), `name`, `scope`(국내/국제), `country`, `branch`, `era`(전근대·독립운동·6·25전쟁·베트남전·북한도발·현대·해외파병·2차대전·냉전 …), `born`, `died`, `living`, `related_battles`, `honors`, `timeline`(`- {date: "…", event: "…"}`), `tags`(`#전쟁영웅` 포함), `keywords`.
   - 본문 첫 줄 `# 이름`이 화면의 이름(목록·상세 제목)이 됩니다.
   - 절: `## 한 줄 소개`, `## 시대 배경`, `## 생애`, `## 결정적 순간`, `## 함께한 사람들`, `## 남긴 말`, `## 훈장과 추서`, `## 기억과 기념`, `## 리더십·정신 분석`, `## 정신전력 교훈`, `## 우리 군이 배울 점`, `## 오늘의 나에게`, `## 사례 토의`, `## 토의 질문`, `## 퀴즈`(한 줄 `① … ④ … — **정답 ②** 해설` 또는 다음 줄 `- 정답: ② — 해설`), `## 출처`, `## 참고 논문`(선택). 빠진 절은 `npm run data`가 경고로 알려 줍니다.
   - 그림은 `research/images/<id>/manifest.json`에 넣고, 얼굴 사진이면 `"kind": "portrait"`로 적습니다.
2. `npm run data` → (그림을 새로 넣었으면) `npm run graphics`. `npm run data`는 영웅 대표 그림이 `site/img/research/<id>/`에 아직 없으면 그 한 장만 원본 그대로 복사해 두고, `npm run graphics`가 폴더 전체를 다시(큰 그림은 줄여서) 복사합니다.

## 로컬에서 열기

`fetch`로 JSON을 읽으므로 파일을 더블클릭(file://)하지 말고 웹 서버로 엽니다.

```bash
npm install           # 처음 한 번 (PPTX 생성·편집기 점검용 패키지)
npm run data          # research → site/data (자료가 바뀔 때마다)
npx serve site        # http://localhost:3000
# 또는: python3 -m http.server -d site 8000
```

저장소 루트를 서버로 열어도(`npx serve .` → `/site/`) 동작합니다.

## 자료 추가·수정 절차

1. `research/battles/NN-<slug>.md` 또는 `research/films/NN-<slug>.md`를 기존 파일과 같은 형식으로 추가·수정합니다.
   - frontmatter의 `id`가 페이지 주소가 됩니다(영문 소문자·숫자·하이픈).
   - `tags`는 `research/TAGS.md`의 표준 태그를 먼저 쓰고 자유 태그를 더합니다. 문장 검색용 낱말은 `keywords`에 넣습니다.
   - 절 제목(`## 한 줄 요약`, `## 전개`, `## 정신전력 교훈`, `## 토의 질문`, `## 퀴즈`, `## 출처` …, 영화는 `## 사실과 각색` 아래 `### 사실에 가까운 부분`/`### 각색·창작된 부분`)을 지킵니다.
   - 영화는 `related_battle: <전투 id>`로 전투와 서로 링크됩니다.
   - 학술 논문은 `## 참고 논문` 절에 적습니다(슬라이드 마지막 '출처와 참고 논문' 장에 서지가 들어갑니다).
   - **확장판(28~32장)**: 심화 절(`## 시대 배경`, `## 전략적 상황`, `## 양측 전력 비교`(표), `## 지형과 기상`, `## 주요 무기와 장비`, `## 상세 전개`, `## 결정적 순간 분석`, `## 인물 열전`, `## 전후 영향`, `## 기억과 기념`, `## 오늘의 의미`, `## 사례 토의` / 영화: `## 제작 배경`, `## 실제 역사 상세`, `## 실존 인물과 극중 인물`(표), `## 장면별 교육 활용`, `## 사실과 각색 상세`, `## 군별 활용 포인트`) 가운데 3개 이상이 있으면 확장판으로 만듭니다. 없는 절은 장을 만들지 않고, 32장을 넘으면 막대 도표·인용 장·두 번째 장부터 빼고 상세 전개를 두 단계씩 묶습니다(최소 6장).
   - frontmatter `coords: [위도, 경도]` → 위치도(개념), `timeline:`(목록, `"1597-09-16 06:00: 내용"` 또는 `{time, event}`) → 연표, `## 양측 전력 비교` 표의 병력·함선 수치 → 막대 도표(출처마다 다른 값은 범위 막대, `[확인 필요]` 칸·종류가 섞인 칸은 뺌). 사진은 `research/images/<id>/manifest.json`의 종류(kind)·이름으로 전개·인물·무기·기념 장에 배치하고, 장 아래 짧은 출처(저작자·라이선스)와 마지막 '이미지 출처' 장(제목·저작자·라이선스·원본 주소)을 붙입니다. AI가 상상으로 그린 그림은 쓰지 않습니다. manifest 항목에 `"exclude": true`(저작권 불명·저해상도·부적절)를 달면 사이트 복사·슬라이드·이미지 출처·편집기 그림 목록 어디에도 쓰지 않고(`check-slides.py`가 확인), `"related": true`(사건 현장이 아닌 같은 시기·부대·장비 사진)를 달면 캡션 앞에 '관련 사진:'을 붙여 manifest 설명을 그대로 씁니다. 전개 장 사진은 촬영 날짜(manifest `date`·설명)가 맞는 단계에 놓고, 날짜가 동떨어진 사진은 전개 장에 넣지 않습니다. 전투·영화 상세 페이지 상단에는 manifest 첫 비제외 그림을 출처와 함께 보여 줍니다.
2. **`npm run build`** — 아래 여섯 단계를 차례로 실행합니다(data → graphics → maps → decks → slides → index).
   1. `npm run data` — 사이트 데이터(전투·영화·전쟁영웅)·연관어 사전 생성, `site/research/` 사본 갱신(그림 제외). 빠진 절·잘못된 연결(영화 `related_battle`, 영웅 `related_battles`·`→ kNN`)은 경고로 알려 줍니다.
   2. `npm run graphics` — 그림 복사·위치도·연표·막대 도표 생성, `research/graphics/<id>/`의 자체 제작 그래픽(PNG·manifest)을 `site/img/graphics/`로 복사(덱보다 먼저: 덱이 그림 크기·설명을 읽음).
   3. `npm run maps` — `research/maps/<id>.json`으로 단계별 전술지도 그림 생성(아래 '전술지도' 참고, 덱보다 먼저).
   4. `npm run decks` — 슬라이드 덱(JSON)과 장별 발표 대본 생성(전투사·영화·전쟁영웅). 교관이 편집기에서 고친 덱(`history`가 있거나 `origin: instructor`인 장)은 덮어쓰지 않습니다. 일부러 다시 만들려면 `node tools/build-decks.mjs --force <번호>`. 덱에 `sourceHash`가 있으면 research·그림이 바뀔 때 다시 만들고, `sourceHash`가 없는 예전 덱(검증을 마친 전투·영화 덱)과 그 그림은 그대로 둡니다 — research를 고친 뒤 다시 만들려면 `node tools/build-graphics.mjs --update <번호>`와 `node tools/build-decks.mjs --update <번호>`. `npm run slides`는 내용이 바뀐 PPTX만 새로 씁니다.
   5. `npm run slides` — PPTX 생성(그림 포함, 30MB 넘으면 실패 표시), `data/decks/index.json` 갱신.
   6. `npm run index` — `research/INDEX.md`(번호·전투명·구분·군별·시대·날짜·주제 태그·[확인 필요] 수·참고 논문 수, 영화 표) 갱신.
3. `npm run check:slides`와 `npm run test:editor`로 점검하고, 로컬에서 확인한 뒤 커밋·배포합니다.

### 교육장 PC에 글꼴 설치

슬라이드는 **나눔스퀘어 네오**(NAVER) 한 가족으로 만들어집니다 — 본문 `NanumSquare Neo Regular`, 굵은 글 `NanumSquare Neo Bold`, 제목·표지·핵심 문구 `NanumSquare Neo ExtraBold`. 교육장 PC에 이 글꼴이 없으면 PowerPoint가 맑은 고딕(굵은 글은 맑은 고딕 굵게)으로 대신 보여 주므로 내용은 그대로 읽히지만 인상이 달라집니다. 저장소의 `fonts/` 폴더에 있는 `NanumSquareNeo-*.ttf` 4개(bRg Regular·cBd Bold·dEb ExtraBold·eHv Heavy)를 모두 선택해 마우스 오른쪽 버튼 → **[모든 사용자용으로 설치]**(Windows) 또는 서체 관리자(macOS)로 설치한 뒤 PowerPoint를 다시 여세요. 네이버 공식 페이지(https://campaign.naver.com/nanumsquare_neo)에서 받아도 같습니다. SIL Open Font License 1.1이라 상업적 이용·교육용 배포·설치가 자유롭고, PowerPoint의 '파일에 글꼴 포함'도 허용됩니다(글꼴 자체 판매만 금지, 라이선스 전문: `fonts/OFL-NanumSquareNeo.txt`). 외부로 파일을 보낼 때는 `fonts/` 폴더를 함께 넘기면 됩니다. 이 글꼴에는 한자가 없어 한자는 맑은 고딕 등 시스템 글꼴로 보입니다.

### Claude Code로 슬라이드 고치기

저장소에서 Claude Code에 "명량 슬라이드 5번을 ○○로 바꿔줘"처럼 요청하면 해당 덱 JSON(`site/data/decks/<id>.json`)을 research 자료의 사실만으로 고치고(교관이 준 내용은 `origin: instructor`, 바꾸기 전 내용은 `history`에 기록), `npm run slides`로 PPTX를 다시 만듭니다.

## 전술지도(단계별 작전 경과도)

전투의 '상세 전개'를 단계별 지도 그림으로 보여 줍니다. 지도 데이터는 사람이(또는 지도 제작 에이전트가) 출처를 달아 적고, 그림은 코드가 그립니다. AI가 상상으로 그린 그림은 쓰지 않습니다.

- **데이터 형식**: `research/maps/<전투 id>.json` 하나에 전투 하나 — 형식과 원칙은 **`research/maps/SCHEMA.md`**. 좌표는 모두 `[위도, 경도]`, 모든 부대·화살표·선·표시에 `source`(파일의 `sources` id)를 답니다. 단계(`stages`)마다 `steps`로 전투 자료 `## 상세 전개`의 번호를 이어 둡니다.
  - 선택 항목: 최상위 `land_threshold`(이 고도(m)보다 높으면 육지, 기본 1), 단계별 `bbox`(그 단계만 확대 — 귀퉁이에 '확대 위치' 작은 지도가 붙고, 범위 밖으로 나가는 화살표는 가장자리에서 잘라 화살촉으로 그림), `moves[].label`(화살표 글자), `moves[].kind: "current"` 또는 unit 없는 `side: "neutral"`+`kind: "naval"`(회색 물결 조류 화살표).
- **등급**: A — 퍼블릭 도메인 원본 작전도를 따라 그림(축척 막대 표시) · B — 공식 서술의 상대 위치만(축척 없음) · C — 전해지는 진형·지형 설명으로 그린 개념도. 지도 아래에 등급 문구(작전 경과도(근사)/개념도)와 근거 자료, 바탕 고도 출처가 찍힙니다.
- **바탕 지형**: AWS Open Data의 Mapzen Terrain Tiles(Terrarium 형식, SRTM 등 퍼블릭 도메인 자료 기반 — https://registry.opendata.aws/terrain-tiles/ , 자료별 출처 표기: https://github.com/tilezen/joerd/blob/master/docs/attribution.md)로 음영기복·옅은 등고선·해안선을 그립니다. 받은 타일은 `research/maps/.cache/`에 캐시하고 저장소에는 넣지 않습니다(.gitignore). 망이 막혀 타일을 못 받으면 Natural Earth 해안선으로 대신 그리고 경고합니다.
- **명령**:
  ```bash
  npm run maps                                   # research/maps/*.json 전부 → site/img/maps/<id>/stage-<n>.png(1600×900) + maps.json
  node tools/build-maps.mjs dabudong             # id에 글자가 들어간 것만
  node tools/build-maps.mjs --update             # 지도 데이터·코드가 같아도 다시 그리기(PNG는 바이트가 다를 때만 씀)
  node tools/build-maps.mjs --offline            # 고도 타일을 내려받지 않고 캐시만 사용
  node tools/build-maps.mjs --maps=<폴더> --out=<폴더>   # 시험용 데이터·출력 폴더(시험 데이터는 저장소에 넣지 않음)
  ```
  지도 데이터를 고친 뒤에는 `npm run maps && npm run decks && npm run slides`. 글자가 다른 글자·부호를 덮을 수밖에 없으면 콘솔 '참고'에 '자리가 좁아' 안내가, 단계 요소가 지도 일부에만 몰려 있으면 단계 `bbox` 제안이 나옵니다. 지도 제목·단계 글(제목·설명·요소 글자)에 나오지 않는 '배경 지명'과 강·도로 이름은 자리가 없으면 그 단계 그림에서 빼고(강·도로 선은 남김) 그 사실을 '참고'에 적습니다. 선 이름은 선 옆에 자리가 없으면 지시선을 달아 조금 떨어진 곳에 둡니다. 선·화살표·지역은 보이는 범위(+여유)로 잘라 그리므로 단계 `bbox`를 좁게 잡아도 됩니다.
- **덱 연결**(`npm run decks`): 단계 지도마다 '전술지도 전체 화면' 장(role `stage-map`, layout `map-full`)을 만들어 `steps`가 가장 많이 겹치는 '상세 전개' 장 바로 앞에 넣습니다. 지도 그림(16:9) 안에 제목·설명·범례·출처 띠가 있으므로 장을 꽉 채우고 장 번호만 작게 적습니다. 상세 전개 장은 원래 사진을 그대로 씁니다. 지도 장은 확장판 장 수(32장)에 넣지 않으므로(지도가 있어도 다른 내용을 빼지 않음) 지도가 있는 덱은 37~38장이 되고, 지도 장 대본은 30초입니다. 첫 지도 장 대본에 범례 읽기 한 문장과 근사 안내가, 노트에 `[전술지도]` 블록(근거 자료·라이선스·근사 설명·바탕 고도)이 붙고, '이미지 출처' 장에 지도 근거 자료와 바탕 고도 출처가 들어갑니다. 지도·그래픽이 없는 덱은 바뀌지 않습니다.
- **자체 제작 그래픽**(`research/graphics/<id>/manifest.json`): `slot`에 따라 상세 전개 장(`stage`, `basis`의 단계 번호), 도입(`intro`), 사례 토의(`case-N`), 교훈·퀴즈·토의(`lesson`/`quiz`/`discussion`, 글 오른쪽에 그림), 인용(`quote`)에 넣습니다. 개념도가 상세 전개 장 그림 자리에 들어가면 그 장 사진은 날짜가 없으면 빈 단계 장으로, 옮길 곳이 없으면 '결정적 순간 분석' 장 오른쪽으로 옮깁니다.
- **장 구분 아이콘**(`research/graphics/_icons`): `npm run graphics`가 흰색 256px PNG(`site/img/icons/<slot>.png`)로 다시 그리고, 렌더러(`deck-render.js`)가 퀴즈·토의 질문·정신전력 교훈·사례 토의 장(role `quiz`/`discussion`/`lesson`/`case`) 제목 왼쪽에 군별 강조색 사각형과 함께 그립니다. 덱 JSON은 바뀌지 않으며, 덱에 `"noIcons": true`를 두면 그리지 않습니다.
- **사이트**: 전투 상세 페이지 '전개' 절에 단계별 지도 보기(이전·다음, 단계 제목·시각·설명·근거·근사 안내·바탕 고도 출처)가 붙습니다(`site/data/battles.json`의 `maps`).

## 좋아요·1:1 문의 (Firebase)

- 좋아요는 공개 집계(1인 1회, 다시 누르면 취소), 부정적 의견·개선 요청은 비공개 1:1 문의로만 받습니다. 댓글·싫어요는 없습니다.
- 저장 코드는 `site/js/feedback.js` 한 곳(어댑터)이고, 설정은 `site/data/feedback-config.json`입니다. 기본 저장소는 Firebase 무료 요금제(Cloud Firestore + 익명 인증)입니다.
- 설정 방법·보안 규칙 배포·문의 확인·무료 한도: **`docs/FIREBASE_SETUP.md`**.
- 설정이 비어 있으면 좋아요는 그 브라우저 안에서만 동작하고 '공유 집계 미설정'으로 표시합니다. 문의는 `inquiryFallback.email`(있으면 메일 앱) 또는 `inquiryFallback.note` 안내로 대신합니다.

## 슬라이드 편집기와 API 키

- `editor.html`의 'Claude에게 수정 요청'은 브라우저에서 Anthropic API를 직접 부릅니다. 각 교관이 자기 API 키를 편집기 화면에 넣습니다.
- 키는 사이트·저장소에 넣지 않습니다. '이 브라우저에 저장'을 켜면 그 브라우저의 localStorage에만 남고, [키 지우기]로 지울 수 있습니다. 공용 PC에서는 저장을 끄세요.
- 키가 없어도 직접 편집, PPTX·JSON 내보내기, 대본 보기는 모두 됩니다.
- 그림이 있는 장(사진+캡션·사진+본문·위치도·도표)은 [슬라이드 글] 탭의 '그림' 칸에서 이 자료의 그림을 고르거나 캡션·짧은 출처를 고칠 수 있고, 표 장은 '표' 칸(한 줄에 한 행, `|`로 칸 구분)에서 고칩니다. 브라우저에서 PPTX를 내려받을 때 그림도 함께 들어갑니다.
- 편집기는 원 자료를 `site/research/…`(배포본) → `../research/…`(저장소 루트로 연 경우) 순서로 읽습니다.

## Vercel 배포

저장소 루트의 `vercel.json`이 설치·빌드를 건너뛰고 `site/` 폴더를 그대로 배포하도록 설정한다. Vercel에서 이 저장소를 Import할 때 Root Directory는 비워 두고(저장소 루트), Framework Preset은 Other로 두면 된다. main에 반영될 때마다 자동으로 다시 배포된다. 자료를 고친 뒤에는 `npm run build`로 생성물을 만들어 함께 커밋해야 배포본에 반영된다.

## GitHub Pages 배포

`site/` 폴더만 배포합니다. 생성물(`site/data/*.json`, `site/research/`, `site/slides/`)도 커밋해야 합니다.

- **Actions로 배포(선택)**: 지금은 Vercel로 배포하므로 `.github/workflows/pages.yml`은 자동 실행하지 않는다(수동 실행 전용). Pages를 쓰려면 저장소 Settings → Pages → Source를 **GitHub Actions**로 켜고, Actions 탭 → 'Deploy site to GitHub Pages' → Run workflow로 실행한다. 자료를 고친 뒤에는 `npm run build`로 생성물을 만들어 함께 커밋해야 배포본에 반영됩니다.
- **브랜치로 배포**: `site/` 내용을 `gh-pages` 브랜치 루트에 올립니다. 예: `git subtree push --prefix site origin gh-pages`.
- 모든 경로가 상대 경로라 `https://<계정>.github.io/<저장소>/`처럼 하위 경로에서도 동작합니다.
- Firebase를 쓰면 Authentication의 승인된 도메인에 `<계정>.github.io`를 넣습니다.

## 점검

- `npm run test:editor` — 편집기·대본 페이지 점검(Playwright, 전역 설치).
- `npm run check:slides` — PPTX 장 수·발표 대본 노트·글 넘침(fonts/의 실제 글꼴 폭으로 계산)·글꼴 지정과 맑은 고딕 대체 지정, 전술지도 장(그림 폭·비율·출처·노트·이미지 출처 장, 전체 화면 장은 그림이 장을 채우는지)과 그래픽 장 출처 점검.
- `npm run test:editor`는 장 구분 아이콘(퀴즈 장에 있고 상세 전개 장에 없는지, PPTX 그림 수), 전술지도 덱이 있으면 편집기 지도 장 미리보기와 전투 상세 페이지의 단계별 지도(이전·다음, 360px 가로 스크롤 없음)도 봅니다.
- 웹폰트는 사이트가 직접 제공합니다: `site/fonts/NanumSquareNeo-{bRg,cBd,dEb}.woff2`(저장소 `fonts/`의 TTF를 손실 없이 woff2로만 바꾼 것, 굵기 400·700·800)와 `site/css/fonts.css`. 외부 CDN을 쓰지 않아 막힌 망에서도 같은 모양으로 보입니다. 그림·지도 생성 도구(build-graphics·build-maps)와 check-slides도 `fonts/`의 같은 글꼴을 씁니다.
