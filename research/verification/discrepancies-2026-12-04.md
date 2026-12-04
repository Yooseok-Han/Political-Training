# 검증 기록: 지도 제작 중 발견된 자료 간 차이 (2026-12-04)

- 검증일: 2026-12-04
- 계기: 지도 제작 에이전트가 `research/maps/myeongnyang-naval-battle.json`, `dabudong.json`, `normandy.json`의 `notes`에 남긴 근거와 전투 자료의 서술이 다른 곳
- 대상 파일과 미확인 표시 수(처리 전 → 처리 후)
  - `research/battles/18-myeongnyang-naval-battle.md`: 3 → 3 (기존 표시는 이번 항목과 무관해 그대로)
  - `research/battles/09-dabudong.md`: 3 → 4 (수암산·숲데미산 동일 여부 1건을 교관용 블록에 새로 붙임)
  - `research/battles/50-normandy.md`: 0 → 0
  - `research/films/01-myeongnyang.md`: 1 → 1 (같은 사실 동기화만)
  - `research/heroes/k42-paik-sun-yup.md`: 5 → 5 (같은 사실 동기화만)
  - `research/heroes/k17-yi-sun-sin.md`: 대조만 함(133척·31척 표기가 다수설과 맞아 고치지 않음)
- 판단별 건수(15항목): 확정 5 / 정정 4 / 학설·범위 병기 5 / 확인 불가 1 (명량: 확정 1·정정 2·병기 2, 다부동: 확정 2·정정 2·범위 2·확인 불가 1, 노르망디: 확정 2·범위 1)
- 지도 JSON은 `notes`와 출처 `title` 문자열만 고쳤다. 좌표·도형은 건드리지 않았다. 바꿔야 할 지도 요소는 아래 '지도에서 바꿔야 할 요소'에 적었다.

## 명량해전 (`research/battles/18-myeongnyang-naval-battle.md`)

| 번호 | 위치(절) | 기존 서술(요약) | 근거 URL | 판단 | 고친 파일 |
|---|---|---|---|---|---|
| M1 | 결정적 순간 분석 1, 지형과 기상(교관용) | "폭 293m의 좁은 해협에서 133척의 숫자 우위를 무력화했다". 주격전지를 최협부로 단정하는 것처럼 읽힘 | https://www.riss.kr/link?id=A106904529 (정진술 2016, 『이순신연구논총』 25, 초록), https://scholar.kyobobook.co.kr/article/detail/4010026201727 (임원빈 2016, 26호, 초록), https://sillok.history.go.kr/id/kna_13011010_005 (『선조실록』 '진도 벽파정 앞바다'), https://www.kukinews.com/article/view/kuk202503110139 (제장명 2025 발표 보도, 검색 요약만 확인), https://encykorea.aks.ac.kr/Article/E0018249 (「명량」 폭 293m) | 학설 병기 | 본문은 "좁고 물살이 빠른 명량 해협을 적이 지나오도록 해 … (정확한 주격전지는 학설이 갈린다)"로 고침. 교관용 블록에 학설 정리: ① 진도대교 아래 최협부(통념), ② 해협 북서쪽 출구, ③ 양도 동쪽 우수영 수로(정진술 2016은 ③에 동의), ④ 양도~학동리 사이(임원빈 2016), 양도 서북쪽(제장명 2025). 실록의 '벽파정 앞바다'는 외교 문서의 넓은 표현으로 봄. 폭 293m는 해협 제원으로만 남김. 고친 파일: 18-myeongnyang-naval-battle.md, myeongnyang-naval-battle.json(notes) |
| M2 | 참전 세력(표·교관용), 결과 | 표의 출처 "133척(「명량대첩」·「명량」·『난중일기』), 130여 척(『조선왕조실록』), 333척(「행록」)". 격파 수는 31척만 적음 | https://sillok.history.go.kr/id/kna_13011010_005 (130여 척, 20여 척+11척), https://db.itkc.or.kr/dir/item?itemId=MO#/dir/node?dataId=ITKC_MO_0232A_0110_010_0060 (『이충무공전서』본 『난중일기』: 330여 척, 30척), https://db.itkc.or.kr/dir/item?itemId=MO#/dir/node?dataId=ITKC_MO_0232A_0120_010_0010 (「행록」: 333척, 30척), https://encykorea.aks.ac.kr/Article/E0018250 (「명량대첩」 133척·31척), https://www.riss.kr/link?id=A106904529 (정진술 2016: 친필 정유일기 133척이 정확하고 333척은 편찬자 오기. 정찰 보고 '2백여 척') | 정정(출처 표기) | 133척·31척은 다수설로 유지. '『난중일기』'를 '친필 『난중일기』(정진술 2016)'로 한정함. 『이충무공전서』본 330여 척·30척, 「행록」 333척·30척, 『선조실록』 130여 척·'20여 척+11척'을 교관용에 병기. 결과 절 전과 출처를 '교보 학술 글, 영문 위키'에서 백과사전·임원빈 2016으로 바꿈. 고친 파일: 18-myeongnyang-naval-battle.md, films/01-myeongnyang.md(실제 역사 배경 문장, 330척 교관용 문장, 사실과 각색 표), myeongnyang-naval-battle.json(notes) |
| M3 | 인물 열전, 상세 전개 11 | 정응두를 '평산포대장'으로만 적음. 지도 근거는 『선조실록』 '영등 만호'를 인용 | https://db.itkc.or.kr/dir/item?itemId=MO#/dir/node?dataId=ITKC_MO_0232A_0110_010_0060 (『난중일기』 平山浦代將 丁應斗), https://sillok.history.go.kr/id/kna_13011010_005 (永登萬戶 丁應斗) | 병기 | 두 1차 사료의 직함이 다르다. 둘을 맞춘 연구를 찾지 못해 본문은 『난중일기』의 '평산포대장'(代將 = 대리 지휘관)을 유지하고 교관용에 실록 표기를 병기함. 송여종의 한자가 宋汝悰과 宋汝宗으로 갈리는 점도 함께 적음. 고친 파일: 18-myeongnyang-naval-battle.md, myeongnyang-naval-battle.json(notes) |
| M4 | 전개 4, 상세 전개 8·11, 인물 열전 | 송여종·정응두가 총공격 단계(상세 전개 11)에서 31척 분파에 앞장선 것으로만 적음 | https://db.itkc.or.kr/dir/item?itemId=MO#/dir/node?dataId=ITKC_MO_0232A_0110_010_0060 (『난중일기』 9월 16일: 안위의 배를 구한 직후 두 장수 繼至), https://encykorea.aks.ac.kr/Article/E0018250 (「명량대첩」: 총공격 단계 요약), https://sillok.history.go.kr/id/kna_13011010_005 (마다시의 배가 에워쌀 때 두 장수가 와서 11척 격파) | 정정 | 『난중일기』 순서에 따라 두 장수의 합류를 전개 4와 상세 전개 8(안위 구원 직후)로 옮김. 상세 전개 11은 "여러 배가 일제히 나아가 … 31척 분파"로 고침. 세 사료의 시점 비교는 교관용에 넣음. 고친 파일: 18-myeongnyang-naval-battle.md, myeongnyang-naval-battle.json(notes) |
| M5 | 연표, 상세 전개 6, 결정적 순간 2, 지형과 기상 | 연표 "정조(停潮) 무렵 교전 시작". 결정적 순간 2 "정조 무렵 교전을 시작해". 철쇄설은 "사실로 단정하지 않는다"로 적음 | https://encykorea.aks.ac.kr/Article/E0018250 (「명량대첩」: 출전 무렵 조류 정조, 철쇄 '기록도 일부 전해 온다'), https://www.riss.kr/link?id=A106904529 (정진술 2016: 철쇄설은 후대 설화, 조석 정리), https://scholar.kyobobook.co.kr/article/detail/4010026704297 (박종평 2012: 철쇄 전술 불채용이 통설), https://scholar.kyobobook.co.kr/article/detail/4010026201734 (박진순 2016: 조류·전투 시작 추정) | 확정(일부 문구 정정) | 본문은 철쇄설과 조류 전환 시각을 단정하지 않고 있어 그대로 둠. 철쇄 문장에는 근거(정진술 2016, 박종평 2012)를 추가함. 「명량대첩」 원문은 '출전 무렵 정조'이므로 연표·상세 전개 6·결정적 순간 2의 '교전 시작'을 '출전'으로 맞춤. 조석 연구별 시각은 교관용에만 둠. 고친 파일: 18-myeongnyang-naval-battle.md, myeongnyang-naval-battle.json(notes) |

## 다부동 전투 (`research/battles/09-dabudong.md`)

| 번호 | 위치(절) | 기존 서술(요약) | 근거 URL | 판단 | 고친 파일 |
|---|---|---|---|---|---|
| D1 | 참전 세력(교관용 부대) | 국군 제1사단 제11·12·15연대. 지도 근거(영어 위키백과, 애플먼 인용)는 강변에 남은 연대를 '제13연대'로 적음 | https://www.korea.kr/news/issueQAView.do?newsId=148695114 (양영조 2010, 군사편찬연구소 책임연구원, 국방일보 연재 재수록), https://commons.wikimedia.org/wiki/File:%EC%97%B0%EB%8C%80%EB%AA%85%EB%A0%B9%EC%9A%94%EB%8F%84.jpg (국가기록원 CA0247448, 제15연대 연대명령요도 1950.8.13), https://en.wikipedia.org/wiki/Battle_of_Taegu (단서) | 확정 | 한국 측 기록으로 제11·12·15연대를 확정함. 애플먼의 '제13연대'는 위치로 보아 제15연대(328고지 일대)에 해당한다고 교관용에 병기함. 제8사단 제10연대의 배속(가산 일대)과 미 제23연대의 8월 19일 종심 배치(같은 글 안에서 '두전동'과 '두모동'으로 엇갈림)도 교관용에 추가함. 고친 파일: 09-dabudong.md, dabudong.json(notes) |
| D2 | 지형과 기상 | "유학산 산줄기(약 820m)와 동쪽 가산(약 730m 산줄기)" (영문 위키 '볼링앨리', 단서) | https://encykorea.aks.ac.kr/Article/E0058445 (「칠곡군」: 가산 902m, 유학산 839m), 연대명령요도(위 Commons 주소, 유학산 839.0 표기) | 정정 | 본문을 "유학산(839m)과 동쪽 가산(902m)"으로 고치고 백과사전을 근거로 붙임. 820·730은 애플먼이 말한 능선 높이로 보이며, 이 설명은 교관용에 둠. 지도 JSON의 고지 높이(839, 902)는 이미 맞음. 고친 파일: 09-dabudong.md |
| D3a | 지형과 기상(교관용) | 본문(김익규 2022)은 '수암산', 지도 근거(매일신문)는 '숲데미산(519m)'으로 적음 | 연대명령요도(위 Commons 주소: '水岩山'과 높이 '5?8', 둘째 자리 판독 불가) | 확인 불가 | 1950년 당시 이름이 '수암산'인 것은 연대명령요도로 확인함. 숲데미산과 같은 산인지는 국토지리정보원 지명 자료와 매일신문 원문이 이 환경에서 열리지 않아 확인하지 못함. 교관용 블록에 `[확인 필요: 숲데미산과 수암산이 같은 산인지 — 국토지리정보원 지명 자료와 매일신문 기사 원문을 이 환경에서 열지 못함]`을 붙임. 고친 파일: 09-dabudong.md, dabudong.json(notes) |
| D3b | 지형과 기상(교관용) | 328고지 위치: 매일신문은 '석적면 망정리, 왜관 북쪽 6km' | 한국어 위키백과 '포남 328고지 전투'(단서: 석적읍 포남리 36.0417, 128.4328), 연대명령요도(제15연대 3대대 望亭洞) | 범위 | 망정리와 포남리는 붙은 마을이며 지도 좌표(36.042, 128.433)와 맞음. 교관용에 '석적읍 망정리·포남리 일대'로 정리하고, 당시 '300고지'로도 불렸다는 보도를 함께 적음. 고친 파일: 09-dabudong.md, dabudong.json(notes) |
| D3c | 전개 1, 상세 전개 2 | "방어선 점령(8월 초~11일): 328고지~수암산~유학산~741고지 선에 방어선을 구축했다". 연대 배치는 없음 | https://www.korea.kr/news/issueQAView.do?newsId=148695114 (양영조 2010: 8월 11일 명령, 12일 밤 이동, 13일 제15연대 328고지·제12연대 수암산·유학산·제11연대 신주막 일대), 연대명령요도(1950.8.13 12:00), 김익규 2022(RISS 초록) | 정정 | 연대 배치는 확정. 시기는 8월 11일 방어선 축소 명령 뒤의 일이므로 전개 1을 "방어선 점령(8월 12~13일)"로, 상세 전개 2를 "8월 13일~중순"으로 고치고 연대 배치를 넣음. 같은 사실을 담은 인물 파일 '결정적 순간' 2도 맞춤. 고친 파일: 09-dabudong.md, heroes/k42-paik-sun-yup.md, dabudong.json(notes) |
| D4 | 연표, 배경, 상세 전개 5, 퀴즈 6 | "8월 18일 가산에 침투한 북한군의 박격포탄이 대구역에 떨어지자 …" (백과사전 '다부동전투') | https://encykorea.aks.ac.kr/Article/E0013458 (백과사전: 가산 침투 북한군 박격포탄), https://www.korea.kr/news/issueQAView.do?newsId=148695114 (양영조 2010: 박격포탄), https://en.wikipedia.org/wiki/Battle_of_Taegu (애플먼·Catchpole 인용: artillery shells 여러 발, 기관차 차고 피해, 1명 사망·8명 부상, 단서) | 범위 | 무기 종류를 확정할 자료가 없어 본문(연표·배경·상세 전개 5·퀴즈 6)은 '북한군의 포탄이 대구역 부근에'로 중립화함. 한국 측(가산 박격포)과 미국 측(포탄)의 서술은 교관용에 병기함. 가산 정상에서 대구역까지 직선 약 18km라는 점도 참고로 적음. 고친 파일: 09-dabudong.md, dabudong.json(notes) |
| D5 | 상세 전개 8(교관용) | 백선엽의 돌격(일시·장소 없음) | https://www.korea.kr/news/issueQAView.do?newsId=148695114 (같은 페이지의 '백선엽 장군이 말하는 다부동 전투': 8월 21일 아침, 제11연대 1대대장 김재명) | 확정(보완) | 본인 회고라는 점을 밝혀 교관용에 일시·부대를 추가함. 정확한 고지는 나오지 않음. 고친 파일: 09-dabudong.md, dabudong.json(notes) |

## 노르망디 상륙작전 (`research/battles/50-normandy.md`)

| 번호 | 위치(절) | 기존 서술(요약) | 근거 URL | 판단 | 고친 파일 |
|---|---|---|---|---|---|
| N1 | 상세 전개 8 | "포는 이미 옮겨져 있었으나, 레인저들은 약 550m 남쪽 과수원에서 포를 찾아 무력화했다" | https://en.wikipedia.org/wiki/Normandy_landings (Beevor 2009 인용: 곶 남쪽 약 550m, 단서), https://www.britannica.com/place/Omaha-Beach/Pointe-du-Hoc (포대 진지에서 약 500m, 검색 발췌만 확인), https://muse.jhu.edu/books/9781603442640/9781603442640-16.pdf (약 1마일 내륙, 검색 발췌만 확인, 저자·서명 미확인), https://www.abmc.gov/multimedia/the-germans-after-suffering-bombardment-before-d-day-moved-the-surviving-155mm-guns-from-pointe-du-hoc-and-re-positioned-them-in-a-hedgerow-south-of-this-location-they-erected-dummy-guns-made-from (곶 남쪽 산울타리, 검색 발췌만 확인) | 범위 | 본문에서 거리를 빼고 "포는 이미 내륙으로 옮겨져 있었으나, 레인저 정찰조가 남쪽 농로 옆 과수원에 숨겨진 포를 찾아 무력화했다"로 고침. 자료별 거리와 기준점은 교관용에 정리함. 미 육군 『Small Unit Actions』 원문은 열지 못함. 고친 파일: 50-normandy.md, normandy.json(notes) |
| N2 | 지형과 기상 | "유타에서는 약 1,800m 남쪽에 내렸는데 오히려 방어가 약한 곳이었다" | https://ibiblio.org/hyperwar/USA/USA-A-Utah/USA-A-Utah-3.html (미 육군 『Utah Beach to Cherbourg』 1947: 출구 3 앞 계획 → 출구 2를 사이에 두고 약 2,000야드 남쪽, 원인은 꼬집기 어렵다고 적음. 원문 접속 차단으로 검색 발췌만 확인), https://en.wikipedia.org/wiki/Normandy_landings (Ford·Zaloga 2009 인용: 약 2,000야드 남쪽, 단서) | 확정(보완) | 거리는 공간사와 Ford·Zaloga로 확정함. 본문을 "계획한 곳(출구 3 앞)보다 약 2,000야드(약 1.8km) 남쪽, 출구 2 앞"으로 보완함. 원인을 해류 하나로 단정하지 않도록 교관용에 공간사·Ford·Zaloga와 연막·항법 착오 등 다른 설명을 정리함. 고친 파일: 50-normandy.md, normandy.json(notes) |
| N3 | 상세 전개 7, 양측 전력 비교 | 독일 제352보병사단은 오마하에서 맞닥뜨린 부대로만 적음. 제91사단 위치는 서술 없음 | https://en.wikipedia.org/wiki/Normandy_landings (Ford·Zaloga 인용: 오마하에서 예상한 1개 연대 대신 제352사단. 5월 중순 제91사단 도착 정보로 공수 낙하지대 변경, 단서) | 확정(수정 없음) | 본문 서술이 근거와 맞아 고치지 않음. 지도 상황도(s3)와 사단 위치도(s4)가 다른 것은 당시 정보 판단과 실제 배치의 차이이며, 지도 notes에 설명함. 고친 파일: normandy.json(notes) |

## 부수 정정(검증 중 발견)

| 위치 | 기존 | 판단 | 근거 | 고친 파일 |
|---|---|---|---|---|
| 명량 지도 출처 s4 title | 『선조실록』 1597.11.10 기사의 일진을 '정묘'로 적음 | 정정('정유') | https://sillok.history.go.kr/id/kna_13011010_005 | myeongnyang-naval-battle.json(sources s4 title) |
| 명량 지도 출처 s11 title | 교보문고 스콜라 초록 두 편에 저자 표기 없음 | 보완(임원빈, 박진순) | https://scholar.kyobobook.co.kr/article/detail/4010026201727 , https://scholar.kyobobook.co.kr/article/detail/4010026201734 | myeongnyang-naval-battle.json(sources s11 title) |
| 명량 지도 notes '전투 장소' | '양도~학동리 사이'를 정진술 2016(26호)의 주장으로 적음 | 정정: 정진술 2016은 25호이고 '양도 동쪽 우수영 수로'를 지지함. '양도~학동리 사이'는 임원빈 2016(26호)의 주장 | 위 M1 근거 | myeongnyang-naval-battle.json(notes) |
| 명량 전투 자료 출처 절 | 교보문고 스콜라 링크를 저자 없이 '학술 논문 초록'으로 적음 | 보완: 임원빈·박진순·박종평의 논문 서지로 바꿈. 『선조실록』 기사와 쿠키뉴스(검색 요약만 확인) 링크를 추가함 | 위 M1·M5 근거 | 18-myeongnyang-naval-battle.md |

## 지도에서 바꿔야 할 요소(좌표·도형은 고치지 않았음)

- 명량(`research/maps/myeongnyang-naval-battle.json`)
  - 부대 `song_jeong`(녹도만호 송여종·평산포대장 정응두)이 지금은 5단계에만 나온다. 『난중일기』 순서에 맞추려면 3단계(안위·김응함 돌진) 끝이나 4단계(마다시 효수 전)에 처음 나오게 해야 한다.
  - 3~5단계에서 해협 안 교전 위치는 학설 하나를 따른 것이 아니다. 범례나 caption에 '개념 표시'라고 밝혀야 한다.
  - 133척·31척 표기와 2단계의 '출전 무렵 정조'는 그대로 둔다.
- 다부동(`research/maps/dabudong.json`)
  - 3단계 caption "가산에 침투한 북한군의 박격포탄이 대구역에 떨어져"를 "북한군의 포탄이 대구역 부근에 떨어져"로 바꿔야 한다. 표시 '가산 침투 북한군 박격포'(36.038, 128.583)는 발사 위치를 단정하므로 빼거나 '한국 측 서술' 주석을 붙여야 한다. '8.18 대구역 피탄'은 '대구역 부근 피탄'으로 바꿔야 한다.
  - 지명 '328고지'의 설명은 '석적읍 망정리·포남리 일대'로 쓴다. 좌표는 맞다.
  - 지명 '수암산(518고지)': 연대명령요도의 높이는 '5?8'(둘째 자리 판독 불가)이다. 숲데미산(519m)과 같은 산인지는 확인하지 못했다. 이름과 높이는 그대로 두되 확정 표기는 피한다.
  - 선택 표시: 백선엽 돌격을 '8월 21일, 제11연대 정면(신주막 일대), 본인 회고'로 근사 표시할 수 있다. 미 제23연대(8월 19일, 두전동 또는 두모동 종심 배치)는 지명 좌표를 확인하지 못해 표시하지 말 것을 권한다.
  - 1단계 caption('8월 11일 303고지~다부동~군위 선으로 물러났다')과 2단계(8월 14~30일) 주저항선(328고지~741고지)은 정정된 시기(8월 12~13일 점령)와 맞아 그대로 둔다.
- 노르망디(`research/maps/normandy.json`)
  - 3단계 표시 '옮겨진 포 발견·무력화'(49.391, -0.989)는 곶에서 약 556m로, Beevor의 약 550m에 맞춘 위치다. 자료에 따라 0.5~1.6km로 다르므로 라벨을 '옮겨진 포(추정 위치)'처럼 근사 표시로 바꿔야 한다.
  - 유타 상륙 화살표(출구 2 앞, 약 1.8km 남쪽)와 독일군 사단 위치는 그대로 둔다.

## 참고: 고치지 않은 관찰

- `research/films/01-myeongnyang.md`의 마다시 장면 서술("시신을 끌어올려")은 「행록」의 '尙不死'(아직 죽지 않았음)와 다르다. 이번 대상 항목이 아니고 미확인 표시도 없어 고치지 않았다. 영화 파일 담당 검증 때 확인할 것을 권한다.
- `research/films/*.md` 여러 파일의 frontmatter `title`에 따옴표 없이 ': '가 들어 있어(예: `명량 (The Admiral: Roaring Currents)`) 엄격한 YAML 파서로는 읽히지 않는다. 이번 수정과는 관계없는 기존 상태다.

## 접속 제한

- 열리지 않은 곳: history.army.mil, abmc.gov, ibiblio.org(HyperWar), britannica.com, muse.jhu.edu, archives.go.kr, ngii(국토지리정보원), imaeil(매일신문), kukinews 등. 프록시 차단 또는 접속 오류.
- 이 사이트들의 내용은 웹 검색 결과 발췌로만 확인했고, 해당 문장에 '검색 발췌만 확인'이라고 밝혔다. 국가기록원 연대명령요도는 위키미디어 공용의 퍼블릭 도메인 사본 이미지를 판독했다.
