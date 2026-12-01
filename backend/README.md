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

서버 실행 후 브라우저에서 `http://localhost:3000/`을 열면 로그인·회원가입 화면을 볼 수 있습니다. 가입 후 일반 로그인, 로그인 유지, 로그아웃을 테스트합니다.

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
- AWS 담당자가 EC2에서 RDS 연결을 확인하고, RDS 관리 계정으로 두 생성 SQL을 적용합니다. EC2 앱 전용 MySQL 계정에 위의 테이블별 권한을 부여합니다. 계정의 호스트 조건은 배포 환경에 맞게 설정합니다.
- EC2의 `.env`에서 `DB_HOST`를 RDS 엔드포인트로, `DB_SSL_CA_FILE`을 [AWS RDS CA 번들](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/UsingWithRDS.SSL.html)의 로컬 경로로 설정합니다. 앱 전용 DB 계정 정보를 사용합니다.
- EC2에서는 `npm ci`, `npm start`로 실행하고 EC2 내부에서 `GET /api/health`를 확인합니다. 외부 공개 시에는 HTTPS 프록시를 사용하고 회원가입·로그인 요청 빈도를 제한합니다. 운영 중에는 만료된 세션을 주기적으로 삭제합니다.


## 상품 검색 및 카테고리 API (PER-02)

상품 검색 화면은 public/products.html이며 로그인 화면에서 상품 둘러보기로 이동합니다. 검색 API는 다음 조건을 지원합니다.

- q: 상품 제목·설명 키워드
- category: 카테고리 ID
- region: 거래 지역명
- minPrice, maxPrice: 가격 범위
- condition: new, like_new, good, fair
- status: 기본값 selling; reserved, sold, all도 선택 가능
- 한 번에 최신 상품 최대 60개를 반환합니다.

RDS 관리자 계정으로 sql/003_products.sql을 적용하면 categories, products, product_images 테이블과 기본 카테고리가 생성됩니다. 로그인 앱과 같은 DB를 사용하며 products.seller_id는 users.id를 참조합니다. 상품 등록 코드는 상품 상태를 products.product_condition 컬럼에 저장해야 합니다.

화면을 사용하기 전에 이 SQL을 RDS에 적용하세요. 앱 전용 DB 계정에는 최소한 categories, products, product_images에 대한 SELECT 권한이 필요합니다. 상품 등록·수정 기능을 연결할 때는 products 및 product_images에 필요한 쓰기 권한도 부여합니다.

## 상품 상세 및 찜하기 (SFR-04 · SFR-06)

- 상품 목록의 제목을 누르면 /product.html?id=상품번호 상세 화면으로 이동합니다.
- GET /api/products/:productId는 공개된 상품 정보와 사진 목록을 반환합니다.
- 로그인한 사용자는 PUT /api/me/favorites/:productId로 찜하고 DELETE로 취소합니다.
- GET /api/me/favorites는 로그인 사용자의 찜 목록을 반환합니다.
- RDS 관리자 계정으로 sql/004_favorites.sql을 추가 적용합니다. 기존 users/products에 연결하는 favorites 테이블만 생성하며 기존 데이터는 삭제하지 않습니다.
찜 목록 화면은 public/favorites.html이며, 상품 상세 화면은 public/product.html입니다. 찜 API는 로그인 세션을 확인합니다.

## 마이페이지 및 거래 상태 (SFR-05 · SFR-07)

- GET /api/me/products는 로그인한 사용자의 상품 목록과 상태별 개수를 반환합니다.
- PATCH /api/me/products/:productId/status는 소유자만 상태를 변경할 수 있게 합니다.
- 판매 중 상품은 예약·완료·숨김으로, 예약 상품은 판매 중·완료·숨김으로, 숨김 상품은 판매 중으로 바꿀 수 있습니다. 완료된 상품은 다시 판매 상태로 되돌릴 수 없습니다.
- 마이페이지 화면은 public/mypage.html입니다.

## 관리자 현황 화면 (SER-03)

- 관리자 화면은 public/admin.html이며 GET /api/admin/summary는 관리자 세션에서만 사용할 수 있습니다.
- RDS 관리 계정으로 팀에서 승인한 관리자 계정의 역할만 변경합니다. 예: `UPDATE cloud_market.users SET role = 'ADMIN' WHERE login_id = '관리자아이디';`
- 일반 사용자에게 ADMIN 역할을 주지 마세요. 권한은 요청마다 DB의 사용자 역할을 확인합니다.
