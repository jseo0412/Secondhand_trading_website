# 중고거래 회원가입 및 로그인 (SER-01 · SIR-01)

Node.js 22 이상과 MySQL이 필요합니다. 아래 명령은 이 `backend` 폴더에서 실행합니다.

1. MySQL Workbench에서 로컬 MySQL에 접속하고 DB 관리 계정으로 `sql/001_users.sql`, `sql/002_login.sql`을 차례로 실행합니다. 이미 `users` 테이블이 있으면 스크립트와 기존 구조가 같은지 확인합니다.
2. MySQL 관리 계정으로 앱 전용 계정을 만듭니다. 아래 예시는 앱과 MySQL이 같은 PC에 있을 때의 설정입니다. 실제로 사용할 비밀번호를 정해 넣습니다.

   ```sql
   CREATE USER 'cloud_market_app'@'localhost' IDENTIFIED BY 'REPLACE_WITH_A_NEW_PASSWORD';
   GRANT SELECT, INSERT ON cloud_market.users TO 'cloud_market_app'@'localhost';
   GRANT SELECT, INSERT ON cloud_market.social_accounts TO 'cloud_market_app'@'localhost';
   GRANT SELECT, INSERT, DELETE ON cloud_market.auth_sessions TO 'cloud_market_app'@'localhost';
   ```

3. Windows PowerShell에서 설정 파일을 복사합니다. `.env`의 `DB_PASSWORD`에는 2단계에서 정한 비밀번호를 입력합니다.

   ```powershell
   Copy-Item .env.example .env
   npm.cmd ci
   npm.cmd start
   ```

4. 다른 PowerShell 창에서 DB 연결과 회원가입을 확인합니다.

   ```powershell
   Invoke-RestMethod http://127.0.0.1:3000/api/health
   $signup = @{loginId='demo_user'; password='LocalTestPass123'; nickname='테스트'} | ConvertTo-Json
   Invoke-RestMethod -Method Post -Uri http://127.0.0.1:3000/api/auth/signup -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($signup))
   ```

`GET /api/health`에서 `status: ok`가 나오면 DB 연결 성공입니다.
`POST /api/auth/signup`은 JSON 본문에 `loginId`, `password`, `nickname`을 받습니다.
성공하면 HTTP 201과 `loginId`, `nickname`을 반환합니다. 입력 조건을 충족하지 않으면 400, 아이디가 이미 있으면 409를 반환합니다. 아이디는 소문자로 저장하고, 비밀번호는 scrypt로 해시합니다.

MySQL Workbench에서 다음 쿼리로 계정 저장을 확인할 수 있습니다.

```sql
SELECT login_id, nickname, role, status, created_at
FROM cloud_market.users
WHERE login_id = 'demo_user';
```

## 로그인 화면 및 소셜 로그인 (SIR-01)

서버 실행 후 브라우저에서 `http://localhost:3000/`의 상단 **로그인**을 누르면 로그인·회원가입 화면을 볼 수 있습니다. 직접 열려면 `/login.html`로 이동합니다. 가입 후 일반 로그인, 로그인 유지, 로그아웃을 테스트합니다.

- `POST /api/auth/login`은 `loginId`, `password`를 받아 세션 쿠키를 발급합니다.
- `GET /api/me`는 로그인한 회원 정보를 반환합니다. `POST /api/auth/logout`은 서버 세션을 삭제합니다.
- Google·카카오·네이버 버튼은 해당 서비스의 값 두 개가 모두 설정되면 활성화됩니다. 첫 소셜 로그인에서는 서비스 회원을 생성하고 이후 동일한 제공자 계정으로 로그인합니다.

개발자 콘솔에 웹 앱을 등록하고 아래의 콜백 URL을 각각 등록합니다. 배포 환경에서는 `APP_ORIGIN`에 HTTPS 웹 주소를 넣고 콜백 URL에도 같은 주소를 사용합니다.

| 제공자 | 설정 이름 | 로컬 콜백 URL |
| --- | --- | --- |
| Google | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | `http://localhost:3000/api/auth/social/google/callback` |
| 카카오 | `KAKAO_CLIENT_ID`(REST API 키), `KAKAO_CLIENT_SECRET` | `http://localhost:3000/api/auth/social/kakao/callback` |
| 네이버 | `NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET` | `http://localhost:3000/api/auth/social/naver/callback` |

발급받은 값은 서버의 `.env`에 입력합니다. 개발 상태인 앱은 콘솔에서 테스트 계정을 허용해야 할 수 있습니다. [Google 설정](https://developers.google.com/identity/protocols/oauth2/web-server) · [카카오 설정](https://developers.kakao.com/docs/ko/kakaologin/rest-api) · [네이버 설정](https://developers.naver.com/docs/login/devguide)

## 주변 매물 지도 (SIR-02)

1. 팀 상품 테이블에 `sql/006_product_media_locations.sql`을 적용해 지도 좌표를 추가합니다.
2. 앱 전용 DB 계정에 `products`, `categories` 조회 권한을 부여합니다. 테스트할 때는 판매자 회원 ID와 공개할 동네 중심 좌표가 들어 있는 상품을 사용합니다. 상품 등록 화면에는 거래 지역 이름만 입력합니다. 지도에는 DB에 공개 가능한 동네 좌표가 저장된 상품만 표시됩니다.
3. 카카오디벨로퍼스에서 **카카오맵 사용 설정**을 켜고, **JavaScript 키의 JavaScript SDK 도메인**에 테스트할 웹사이트 주소를 등록합니다. 서버의 `.env`에 `KAKAO_MAP_JS_KEY`를 추가하고 재시작합니다. [카카오 지도 Web API 가이드](https://apis.map.kakao.com/web/guide/)
4. `/nearby.html`을 열고 **내 위치로 찾기**를 누릅니다. 브라우저가 위치 권한을 받으면 파란 점을 표시하고, 해당 위치 주변 매물을 조회합니다. 가격 마커나 목록의 매물을 선택하면 지도 위에서 요약 정보를 볼 수 있습니다. 위치 권한을 사용할 수 없으면 지도를 이동한 뒤 **이 지역에서 찾기**를 누릅니다.

브라우저 위치 기능은 배포 사이트의 HTTPS 또는 로컬 테스트의 localhost 환경에서 사용합니다. 기본 검색 반경은 3km입니다. 메인 화면 상단의 **주변 매물 지도** 링크로도 열 수 있습니다.

### 동네 이름에서 지도 핀 만들기

상품 위치 조회는 EC2의 `.env`에 있는 `KAKAO_REST_API_KEY`를 사용합니다. 비어 있으면 카카오 로그인에 쓰는 REST 키인 `KAKAO_CLIENT_ID`를 사용합니다. 상품을 등록하거나 수정하면 `부산진구 개금동`처럼 구와 동이 포함된 거래 지역을 카카오 주소 검색으로 조회합니다. 공개 가능한 동네 이름이 하나로 확인될 때만 지도 좌표를 저장합니다. 번지·도로명 주소나 기기 GPS는 상품 좌표로 사용하지 않습니다.

기존 매물은 `backend` 폴더에서 아래 명령으로 좌표를 확인하고 채울 수 있습니다. 006 SQL로 좌표 컬럼을 추가한 DB에서 실행하세요.

```bash
npm run backfill:locations
npm run backfill:locations -- --apply
```

첫 명령은 저장 없이 매칭 수를 보여줍니다. 두 번째 명령은 판매 중·예약 중 상품 중 좌표가 비어 있고 동네가 확인된 것만 업데이트합니다. `unresolved`로 집계된 항목은 핀 없이 남습니다.

## 메인 화면, 상품 등록·수정, 댓글 (SFR-01 · PER-01 · SFR-02)

1. 새 DB에는 `sql/001_users.sql`부터 `sql/007_favorites.sql`까지 번호 순으로 적용합니다.
2. 팀의 `products.id`, `products.category_id`, `product_images.id`를 사용하는 기존 RDS에는 상품 테이블을 다시 만들 필요가 없습니다. DB 관리 계정으로 댓글 테이블용 `004_product_images_comments.sql`, 거래 및 리뷰용 `005_trades_reviews_reputation.sql`, 좌표 및 이미지용 `006_product_media_locations.sql`을 적용합니다. 006은 기존 행을 유지하고 없는 컬럼만 추가합니다.
3. 앱 전용 DB 계정에 `categories`는 `SELECT`, `products`는 `SELECT, INSERT, UPDATE`, `product_images`는 `SELECT, INSERT, UPDATE, DELETE`, `product_comments`는 `SELECT, INSERT, UPDATE, DELETE` 권한이 필요합니다.
4. `backend`에서 `npm ci` 후 서버를 실행합니다. 메인에서 카테고리를 골라 상품을 확인하고, 로그인한 뒤 **상품 등록**에서 사진을 여러 장 첨부합니다. 작성자 계정에서는 상세 화면에서 **상품 수정**을 사용할 수 있습니다. 다른 계정으로 로그인해 상세 화면 하단에서 댓글을 남길 수 있습니다. 댓글 작성자는 자신의 댓글을 수정하거나 삭제할 수 있습니다.

상품 사진은 JPG, PNG, WebP를 한 장당 20MB(20 × 1024²바이트) 이하, 최대 10장 받습니다. 서버는 원본을 임시 디렉터리에서 한 장씩 WebP로 변환하고, EXIF를 제거한 결과를 `product_images`에 저장합니다. 사진은 최대 5천만 픽셀까지 처리합니다. EC2에서 역방향 프록시로 Nginx를 쓰면 HTTPS 사이트의 `server` 또는 해당 `location`에 `client_max_body_size 210m;`를 설정하고 `sudo nginx -t`로 검사한 뒤 다시 불러옵니다. 원본 10장의 합계는 최대 200MiB이므로 Nginx 및 Node.js 임시 파일에 필요한 디스크 여유도 확인합니다.

작성자는 상품 상세 화면에서 **게시글 삭제**를 할 수 있습니다. 삭제된 게시글은 상품 목록과 상세 화면에서 숨겨지며, 기존 거래·리뷰 기록은 유지됩니다.

### 기존 RDS에 댓글과 평판 테이블 적용

상품이 이미 등록되는 RDS에서는, DB 관리 계정으로 접속한 MySQL에서 다음 두 SQL을 실행합니다. 파일 경로는 EC2에서 저장소를 내려받은 위치에 맞춥니다.

```sql
SOURCE /path/to/checkout/backend/sql/004_product_images_comments.sql;
SOURCE /path/to/checkout/backend/sql/005_trades_reviews_reputation.sql;
SHOW TABLES;
```

`product_comments`, `trades`, `reviews`, `reputation_analyses`가 있는지 확인하고, 앱 전용 DB 계정에 아래의 기능별 권한을 부여합니다. 파일 번호가 같은 `005_user_locations.sql`은 동네 인증용입니다.

## 완료 거래와 상호 리뷰 (SFR-03)

1. 001~004를 준비한 DB에 `sql/005_trades_reviews_reputation.sql`을 적용합니다.
2. 앱 전용 DB 계정에 `trades`, `reviews`는 `SELECT, INSERT`, `reputation_analyses`는 `SELECT, INSERT, UPDATE` 권한을 추가합니다. 판매 완료 처리에는 `products`에 이미 부여한 `UPDATE`, 구매자 후보 조회에는 `product_comments`의 `SELECT`가 필요합니다.
3. 구매자 계정으로 상품에 댓글을 남기고, 판매자 계정의 상품 상세에서 **거래 완료 처리**로 실제 구매자를 선택합니다. 한 상품의 완료 거래는 한 건입니다. 팀원이 기존 거래 기능과 합칠 때도 `trades`의 구매자·판매자 기록 생성과 상품의 `sold` 변경을 같은 트랜잭션으로 유지합니다.
4. 두 계정에서 상단 **완료 거래**를 열고 각각 상대에게 1~5점과 리뷰를 남깁니다. 자기 평가, 참여하지 않은 거래의 리뷰, 같은 거래의 중복 리뷰는 서버에서 제한합니다.

## 상품별 1:1 채팅

기존 상품·회원 테이블이 있는 RDS에 관리 계정으로 `sql/008_product_chat.sql`을 적용합니다. 앱 전용 DB 계정에 다음 권한을 부여합니다.

```sql
GRANT SELECT, INSERT ON cloud_market.chat_rooms TO 'cloud_market_app'@'%';
GRANT SELECT, INSERT ON cloud_market.chat_messages TO 'cloud_market_app'@'%';
GRANT SELECT, INSERT, UPDATE ON cloud_market.chat_room_reads TO 'cloud_market_app'@'%';
```

구매자는 상품 상세의 **1:1 채팅**에서 방을 열고, 판매자는 상단 **채팅** 메뉴에서 구매자 대화를 열어 답합니다. 같은 구매자가 같은 상품에서 다시 열면 기존 대화를 사용합니다. 구매자가 채팅에 메시지를 한 번 이상 보내면 판매자의 거래 완료 화면에서 그 구매자를 선택할 수 있습니다. 메시지는 로그인한 구매자와 판매자만 조회하거나 보낼 수 있습니다. 열린 채팅방은 약 2초마다 새 메시지를 가져오며, 상품 목록의 **채팅** 메뉴에는 읽지 않은 메시지가 있을 때 빨간 점을 표시합니다.

## 판매자 공개 프로필

배포 전에 RDS에 `sql/009_public_seller_profiles.sql`을 적용합니다. 앱 DB 계정에 `public_reputation_analyses`의 `SELECT, INSERT, UPDATE` 권한을 부여합니다. `reviews`에는 기존 `SELECT, INSERT` 권한을 사용합니다.

상품 상세의 판매자 이름에서 공개 프로필을 엽니다. 완료 거래 수는 판매와 구매를 모두 포함합니다. 별점과 리뷰 수, 원문, 프로필의 AI 평판은 구매자가 판매자에게 작성하면서 공개에 동의한 리뷰만 사용합니다. 기존 리뷰는 비공개로 유지됩니다.

## Gemini 판매자 AI 평판 요약 (SFR-09)

1. [Google AI Studio](https://aistudio.google.com/apikey)에서 팀 프로젝트의 API 키를 만듭니다. `gemini-3.1-flash-lite` 텍스트 모델이 무료 플랜에서 가능한지 [가격표](https://ai.google.dev/gemini-api/docs/pricing#gemini-3.1-flash-lite)와 [프로젝트 한도](https://ai.google.dev/gemini-api/docs/rate-limits)에서 확인합니다. 무료 플랜을 사용하려면 결제를 연결하지 않은 무료 프로젝트의 키를 사용합니다.
2. 서버 `.env`에 `GEMINI_API_KEY`를 설정하고 재시작합니다. 기본 모델은 `gemini-3.1-flash-lite`입니다.
3. 구매자로부터 받은 리뷰가 3개 이상인 판매자의 상품 상세를 열어 확인합니다. 분석 대상은 최근 20개이며, 같은 리뷰의 결과는 DB에서 재사용합니다. 리뷰가 달라지면 로그인한 사용자의 다음 상세 조회에서 갱신합니다.

무료 플랜에 전송한 입력은 제품 개선에 활용될 수 있습니다. 이 프로젝트는 원문, 닉네임, 연락처, 사용자 ID를 Gemini에 보내지 않습니다. 서버에서 정해진 평가 항목을 추출하고 별점·항목·일회용 리뷰 순번만 사용합니다. 정해진 표현으로 확인하기 어려운 평가는 요약에 나타나지 않을 수 있습니다. AI 평판의 근거에는 별점·날짜·평가 항목을 표시합니다. 공개 프로필에는 작성자가 동의한 리뷰의 원문만 표시됩니다.

## GA4 연동 (SIR-03)

1. [Google Analytics 속성과 웹 데이터 스트림](https://support.google.com/analytics/answer/14183469?hl=ko)을 만든 뒤 측정 ID(`G-...`)를 복사합니다. GA4는 프런트엔드에서 직접 수집하므로 Google 로그인 키가 필요하지 않습니다.
2. 웹 스트림에서 **향상된 측정**을 끕니다. 코드가 쿼리 문자열과 검색 내용이 없는 주소로 페이지 조회를 직접 보내므로, 자동 페이지 조회와 사이트 검색 이벤트를 함께 켜면 중복이나 원하지 않는 검색어 수집이 생길 수 있습니다. [수동 페이지 조회 안내](https://developers.google.com/analytics/devguides/collection/ga4/views)
3. Google Cloud 프로젝트에 [Google Analytics Data API](https://console.cloud.google.com/apis/library/analyticsdata.googleapis.com)를 사용 설정하고, 보고서 전용 서비스 계정을 만듭니다. GA4의 **관리 → 속성 액세스 관리**에서 해당 서비스 계정의 이메일에 **보기 권한 사용자**를 부여합니다. [Google 설정 가이드](https://developers.google.com/analytics/devguides/reporting/data/v1/quickstart)
4. 서비스 계정 JSON 키를 EC2의 저장소 밖에 보관하고 Node.js를 실행하는 계정만 읽게 합니다. EC2의 `.env`에 `GA4_MEASUREMENT_ID`(기존 `G-...`), `GA4_PROPERTY_ID`(관리 → 속성 세부정보에 나오는 숫자 ID), `GA4_CREDENTIALS_FILE`(JSON 파일의 절대 경로)을 설정하고 서버를 재시작합니다.
5. 웹사이트의 `ADMIN` 계정으로 **관리자 → 서비스 이용 현황**을 열어 어제까지 최근 30일의 활성 사용자, 방문 세션, 페이지 조회, 화면별 조회수와 주요 이벤트를 확인합니다. 집계는 5분 동안 서버에서 재사용합니다. 태그 수집 여부는 GA4 실시간 보고서나 [DebugView](https://support.google.com/analytics/answer/7201382?hl=ko)에서 확인합니다.

검색·찜 이벤트는 `public/analytics.js`에서 검색 결과 개수(`product_search`)와 찜 추가 상품 번호(`add_to_wishlist`)를 전송합니다. 실제 검색어, 사용자 정보, 리뷰·댓글 내용은 이벤트 매개변수로 사용하지 않습니다.

## 키워드 검색, 필터, 찜, 마이페이지 (PER-02 · SFR-05 · SFR-06 · SFR-08)

1. 기존 RDS에는 관리자 계정으로 `sql/007_favorites.sql`을 실행합니다. 이미 `favorites` 테이블이 있으면 구조를 먼저 비교합니다. 앱 계정에는 `favorites`의 `SELECT, INSERT, DELETE`, 회원과 상품의 조회 권한이 필요합니다. 상품 상태 변경에는 `products`의 `UPDATE` 권한도 필요합니다. 예: `GRANT SELECT, INSERT, DELETE ON cloud_market.favorites TO 'cloud_market_app'@'%';`
2. 메인 상품 목록에서 상품명·설명 키워드, 지역명, 최저/최고 가격, 상품 상태, 판매 상태를 조합해 검색할 수 있습니다. 카테고리 선택도 검색 조건과 함께 유지됩니다. 검색어는 API 요청에만 사용하며 GA4 이벤트에는 검색 결과 개수만 보냅니다.
3. 로그인 사용자는 상품 목록이나 상세 화면에서 찜을 추가할 수 있고, `/mypage.html`에서 관심 상품을 확인·취소합니다. 마이페이지에는 내 상품, 판매·구매 거래 수, 받은 리뷰 평균·분포·최근 리뷰, 인증 동네가 표시됩니다.
4. 마이페이지에서 판매 중 상품을 예약 또는 숨김으로 바꾸고, 예약 상품을 판매 중 또는 숨김으로 바꿀 수 있습니다. 숨긴 상품은 판매 중으로 다시 공개할 수 있습니다. 실제 거래 완료는 상품 상세의 **거래 완료 처리**에서 댓글을 남긴 구매자를 선택해 기록해야 하므로 마이페이지에서 직접 판매 완료로 바꾸지 않습니다.
5. `ADMIN` 역할 회원은 `/admin.html`에서 전체/활성 회원, 상품 상태별 개수, 최근 등록 상품, 최근 6개월 가입·탈퇴·거래 완료 그래프와 리뷰 별점 분포(SFR-08)를 확인합니다. 월별 집계는 UTC로 저장된 DB 시각을 한국 시간으로 바꿉니다. GA4 설정이 완료되면 같은 화면에 서비스 이용 통계(SIR-03)가 표시됩니다. 최초 관리자 계정의 역할은 DB 관리자가 승인한 회원에 한해 `users.role='ADMIN'`으로 지정합니다.

## GPS 동네 인증 (SER-02)

로그인 후 상품 등록 폼의 **현재 위치로 동네 인증** 버튼으로 인증합니다. 브라우저 위치 권한과 HTTPS가 필요합니다. 인증한 결과는 마이페이지에서 확인할 수 있습니다. 인증 기록을 저장하려면 기존 DB에 `sql/005_user_locations.sql`이 적용되어 있어야 하며, 앱 계정에는 `user_locations`의 조회·삽입·수정 권한이 필요합니다.

## RDS 업데이트와 운영 서버 반영

이 기능 변경 후 EC2에서는 앱을 멈추고 최신 `main` 코드를 가져와 의존성을 설치한 다음 다시 실행합니다. favorites가 없는 RDS에는 `backend/sql/007_favorites.sql`만 관리자 계정으로 적용하고, 앱 계정에 해당 테이블 권한을 추가합니다. 실제 `.env`는 Git에 올리지 않습니다. `admin.html` 통계는 DB에 누적된 실제 회원·상품·거래 데이터를 보여주며, 관리자 로그인 계정에 `ADMIN` 역할이 있어야 합니다.

## EC2와 RDS에서 팀원 테스트

1. EC2에 `backend` 폴더를 복사합니다. EC2에서 RDS에 접속해 DB 관리 계정으로 `sql/001_users.sql`, `sql/002_login.sql`을 차례로 적용하고, 위 예시와 같은 테이블별 권한을 앱 전용 계정에 부여합니다. 이미 팀에서 사용 중인 테이블이 있으면 SQL과 구조를 먼저 비교합니다.
2. EC2의 `.env`에 RDS 엔드포인트와 앱 전용 계정 정보를 입력합니다. `DB_SSL_CA_FILE`에는 [AWS RDS CA 번들](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/UsingWithRDS.SSL.html) 파일 경로를 입력합니다. 테스트 중에는 `HOST=127.0.0.1`, `PORT=3000`, `APP_ORIGIN=http://localhost:3000`을 사용합니다.
3. EC2의 `backend` 폴더에서 `npm ci`, `npm start`를 실행합니다. 다른 EC2 터미널에서 `curl -fsS http://127.0.0.1:3000/api/health`로 DB 연결을 확인합니다.
4. 팀원 **PC**에서 기존 EC2 SSH 인증으로 터널을 엽니다. 아래에서 키 경로와 EC2 주소를 팀원 환경에 맞게 바꿉니다.

   ```bash
   ssh -i "키파일.pem" -N -L 127.0.0.1:3000:127.0.0.1:3000 ubuntu@EC2주소
   ```

5. SSH 터널을 켜 둔 상태에서 팀원 PC 브라우저로 `http://localhost:3000/`에 접속합니다. 일반 회원가입·로그인·로그아웃과 소셜 로그인 세 가지를 각각 확인합니다. 테스트 계정만 허용된 앱은 팀원 계정을 개발자 콘솔의 테스트 대상에 추가합니다. [AWS 포트 포워딩 참고](https://docs.aws.amazon.com/cli/latest/reference/ec2-instance-connect/ssh.html)

## 팀원 배포

- `backend` 폴더의 코드를 전달합니다. Git에는 `.env.example`을 포함하고 실제 `.env`와 `node_modules`는 제외합니다.
- AWS 담당자가 EC2에서 RDS 연결을 확인하고, 위 상품 등록 절차에 따라 필요한 SQL을 RDS 관리 계정으로 적용합니다. EC2 앱 전용 MySQL 계정에 위의 테이블별 권한을 부여합니다. 계정의 호스트 조건은 배포 환경에 맞게 설정합니다.
- EC2의 `.env`에서 `DB_HOST`를 RDS 엔드포인트로, `DB_SSL_CA_FILE`을 [AWS RDS CA 번들](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/UsingWithRDS.SSL.html)의 로컬 경로로 설정합니다. 앱 전용 DB 계정 정보를 사용합니다.
- EC2에서는 `npm ci`, `npm start`로 실행하고 EC2 내부에서 `GET /api/health`를 확인합니다. 외부 공개 시에는 HTTPS 프록시를 사용하고 회원가입·로그인 요청 빈도를 제한합니다. 운영 중에는 만료된 세션을 주기적으로 삭제합니다.
