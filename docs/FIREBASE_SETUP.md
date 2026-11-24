# 좋아요·1:1 문의 저장소 설정 (Firebase 무료 요금제)

사이트는 서버가 없는 정적 사이트라서, 좋아요 수와 1:1 문의는 **Firebase(Cloud Firestore + 익명 인증)**에 저장한다.
연결 코드는 `site/js/feedback.js` 한 곳에 있고, 어떤 프로젝트를 쓸지는 `site/data/feedback-config.json`에서 정한다.

설정하기 전에도 사이트는 동작한다.

- 좋아요: 누른 사람의 브라우저 안에서만 기록되고 화면에 "공유 집계 미설정"으로 표시된다.
- 1:1 문의: `inquiryFallback.email`을 적어 두면 메일 앱이 열리고, 비어 있으면 `inquiryFallback.note` 안내문만 보여 준다.

## 1. Firebase 프로젝트 만들기

1. https://console.firebase.google.com 에 관리용 Google 계정으로 로그인한다.
2. [프로젝트 추가] → 이름(예: `political-training`)을 정한다. Google 애널리틱스는 꺼도 된다.
3. 요금제는 기본값 **Spark(무료)** 그대로 둔다. 결제 정보를 넣지 않으면 한도를 넘어도 요금이 나가지 않는다(대신 그날은 기능이 멈춘다).

## 2. Cloud Firestore 켜기

1. 왼쪽 메뉴 [빌드] → [Firestore Database] → [데이터베이스 만들기].
2. 위치: `asia-northeast3 (서울)`을 권한다. **한 번 정하면 바꿀 수 없다.**
3. 시작 모드는 **프로덕션 모드**를 고른다(모든 접근 차단 상태로 시작한다. 다음 단계에서 규칙을 넣는다).

## 3. 익명 인증 켜기

1. [빌드] → [Authentication] → [시작하기].
2. [로그인 방법] 탭 → [익명] → 사용 설정 → 저장.
3. 사이트를 쓰는 사람은 로그인 화면을 보지 않는다. 브라우저마다 익명 사용자 id(uid)가 하나 생기고, 이것으로 "한 사람이 자료 하나에 좋아요 한 번"을 지킨다.
   - 브라우저 데이터를 지우거나 다른 기기를 쓰면 새 사람으로 센다. 무로그인 방식의 한계다.

## 4. 보안 규칙 배포

저장소 루트의 `firestore.rules`가 규칙 원본이다.

**콘솔에서 붙여넣기(가장 쉬움)**

1. [Firestore Database] → [규칙] 탭.
2. 내용을 모두 지우고 `firestore.rules` 전체를 붙여넣은 뒤 [게시].

**Firebase CLI로 배포(선택)**

```bash
npm install -g firebase-tools
firebase login
firebase use --add            # 만든 프로젝트 선택
firebase deploy --only firestore:rules   # firebase.json에 "firestore": {"rules": "firestore.rules"} 필요
```

규칙 요약:

| 경로 | 읽기 | 쓰기 |
|---|---|---|
| `likes/{materialId}` (`count`) | 누구나 | 익명 로그인 사용자. `count`는 **+1 또는 -1만**, 그리고 같은 일괄 쓰기에서 내 투표 문서를 만들거나 지울 때만 |
| `likes/{materialId}/voters/{uid}` (`createdAt`) | 본인 문서만 | 본인 uid 문서만 생성·삭제, 수정 불가 |
| `inquiries/{autoId}` | **아무도 못 읽음** | 생성만. 필드 5개(`materialId`, `type`, `message`, `contact`, `createdAt`) 정확히, `type`은 `fact`·`improve`·`slide`·`etc`, `message` 5~2,000자, `contact` 100자 이하, `createdAt`은 서버 시각 |
| 그 밖의 경로 | 막음 | 막음 |

문의는 사이트의 누구도 읽을 수 없다. 공개 목록·개수도 만들지 않는다.

## 5. 웹 앱 등록하고 설정값 붙여넣기

1. 프로젝트 개요(톱니바퀴) → [프로젝트 설정] → [내 앱]에서 웹 아이콘(`</>`)을 눌러 앱을 등록한다. Hosting은 체크하지 않아도 된다.
2. 화면에 나오는 `firebaseConfig` 값을 `site/data/feedback-config.json`의 `firebase`에 옮겨 적는다.

```json
{
  "provider": "firebase",
  "firebase": {
    "apiKey": "AIza...",
    "authDomain": "political-training.firebaseapp.com",
    "projectId": "political-training",
    "storageBucket": "political-training.appspot.com",
    "messagingSenderId": "1234567890",
    "appId": "1:1234567890:web:abcdef"
  },
  "sdkVersion": "10.14.1",
  "inquiryFallback": { "email": "", "note": "…" }
}
```

- 이 값들은 **공개돼도 되는 값**이다(브라우저가 Firebase를 찾는 주소일 뿐이고, 실제 보호는 4단계 보안 규칙이 한다).
- `apiKey`, `projectId`, `appId` 세 개가 모두 있어야 Firebase 모드가 켜진다.
- `sdkVersion`은 Firebase JS SDK 버전을 고정한다. SDK는 `https://www.gstatic.com/firebasejs/<버전>/`에서 불러온다.

3. (권장) [Authentication] → [설정] → [승인된 도메인]에 사이트 주소(예: `<계정>.github.io`)가 있는지 확인한다. 로컬 점검용 `localhost`는 기본으로 들어 있다.
4. (권장) Google Cloud 콘솔 → [API 및 서비스] → [사용자 인증 정보]에서 이 API 키에 **HTTP 리퍼러 제한**(사이트 주소)을 건다.

설정 후 사이트를 열어 좋아요를 눌러 보면, 안내 문구가 "전체 교관 집계"로 바뀌고 Firestore `likes` 컬렉션에 문서가 생긴다.

## 6. 문의 확인하는 법 (관리자)

1. Firebase 콘솔 → [Firestore Database] → [데이터] 탭 → `inquiries` 컬렉션.
2. 문서마다 `materialId`(자료 id, 예: `myeongnyang-naval-battle`), `type`(fact=사실 오류, improve=내용 개선, slide=슬라이드 오류, etc=기타), `message`, `contact`, `createdAt`이 있다.
3. 처리한 문의는 콘솔에서 지우면 된다(콘솔·관리자 권한은 보안 규칙을 거치지 않는다).
4. 여러 관리자가 볼 경우 [프로젝트 설정] → [사용자 및 권한]에서 뷰어 권한으로 추가한다.
5. 새 문의 알림이 필요하면 Cloud Functions(유료 Blaze 요금제 필요)나 콘솔 정기 확인으로 처리한다. 이 사이트는 무료 요금제 기준이라 알림 기능은 넣지 않았다.

## 7. 무료 한도 (Spark, 2026년 기준 — 바뀔 수 있으니 콘솔의 [사용량] 탭에서 확인)

| 항목 | 하루 한도 | 이 사이트에서 쓰는 양 |
|---|---|---|
| Firestore 문서 읽기 | 50,000회 | 대시보드 1회 열람 ≈ 좋아요 받은 자료 수만큼(최대 65회), 상세 1회 ≈ 2회 |
| Firestore 문서 쓰기 | 20,000회 | 좋아요 1번 = 2회(카운트 + 투표 기록), 문의 1건 = 1회 |
| Firestore 문서 삭제 | 20,000회 | 좋아요 취소 1번 = 1회 |
| 저장 용량 | 1 GiB | 매우 적음 |
| 익명 인증 | 사실상 제한 없음(일일 생성 한도는 콘솔 참고) | 브라우저당 1명 |

대략 하루 대시보드 열람 수백~천 회 수준까지는 무료 한도 안에서 동작한다. 한도를 넘으면 그날 남은 시간 동안 좋아요 수 표시와 문의 접수가 실패하고(사이트 자체는 계속 열린다), 다음 날(태평양 시간 자정) 다시 동작한다.

## 8. 문제 해결

- **안내 문구가 계속 "공유 집계 미설정"**: `feedback-config.json`의 `apiKey`·`projectId`·`appId`가 비었거나 JSON 문법 오류. 브라우저 개발자 도구 콘솔을 본다.
- **"공유 집계 연결 실패"**: gstatic CDN이 막힌 망(예: 일부 내부망)이거나 익명 인증이 꺼져 있음.
- **좋아요가 저장되지 않음 (permission-denied)**: 규칙이 게시되지 않았거나 예전 규칙이 남아 있음. 4단계를 다시 한다.
- **문의가 저장되지 않음**: 내용이 5자 미만이거나 2,000자 초과, 연락처 100자 초과.
