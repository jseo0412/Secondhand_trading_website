# 중고거래 EC2·RDS 로그인 테스트 가이드

이 가이드는 EC2에 접속할 수 있고 RDS 관리 계정을 가진 팀원용입니다. EC2에서 Node.js 서버를 실행하고, 팀원 PC의 브라우저에서 회원가입·일반 로그인·Google·카카오·네이버 로그인을 확인합니다.

준비물은 `중고거래-회원가입-로그인-팀원용-설정포함.zip`, EC2 Ubuntu 터미널 접속 권한, RDS 엔드포인트·포트·관리 계정입니다. ZIP에는 소셜 로그인 키가 들어 있으므로 비공개로 전달하고 보관합니다.

## 1. EC2 Ubuntu에서 파일 준비하기

팀에서 쓰는 파일 전송 방법으로 ZIP을 EC2 사용자 홈 폴더의 `~/market-login.zip`에 올립니다. 이미 올렸다면 다음 명령부터 **EC2 Ubuntu 터미널**에서 실행합니다. `unzip`이나 `mysql`이 없다면 먼저 `sudo apt update`와 `sudo apt install unzip mysql-client`를 실행합니다. Node.js는 22 이상이 필요합니다.

```bash
chmod 600 ~/market-login.zip
umask 077
mkdir -p ~/market-login
unzip ~/market-login.zip -d ~/market-login
cd ~/market-login/backend
chmod 600 .env
node -v
```

## 2. EC2 Ubuntu에서 RDS 설정하기

AWS 콘솔의 **RDS → 연결 및 보안**에서 엔드포인트와 포트를 확인합니다. 아래 명령의 주소, 포트, 관리 계정 이름을 실제 값으로 바꿉니다. 비밀번호는 `-p`의 입력창에 입력합니다. [AWS MySQL TLS 접속 안내](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_ConnectToInstanceSSL.CLI.html)

```bash
curl -fL https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem -o global-bundle.pem

mysql -h "RDS_엔드포인트" -P 3306 -u "RDS_관리계정" -p \
  --ssl-ca=global-bundle.pem --ssl-mode=VERIFY_IDENTITY
```

`mysql>`이 나오면 프로젝트 SQL을 순서대로 적용합니다. 이미 팀에서 같은 이름의 테이블을 사용 중이면 기존 구조와 SQL을 먼저 비교합니다.

```sql
source sql/001_users.sql
source sql/002_login.sql
SHOW TABLES;
```

`users`, `social_accounts`, `auth_sessions`가 표시되면 테이블 준비가 완료된 것입니다. 같은 `mysql>` 창에서 앱 전용 계정을 만듭니다. `EC2_사설_IP`는 EC2의 사설 IPv4 주소로, `새_앱_비밀번호`는 실제 사용할 비밀번호로 바꿉니다. 팀에서 앱 전용 계정을 이미 만들었다면 `CREATE USER`는 건너뛰고 기존 계정에 필요한 권한을 부여합니다.

```sql
CREATE USER 'cloud_market_app'@'EC2_사설_IP'
  IDENTIFIED BY '새_앱_비밀번호' REQUIRE SSL;

GRANT SELECT, INSERT ON cloud_market.users
  TO 'cloud_market_app'@'EC2_사설_IP';
GRANT SELECT, INSERT ON cloud_market.social_accounts
  TO 'cloud_market_app'@'EC2_사설_IP';
GRANT SELECT, INSERT, DELETE ON cloud_market.auth_sessions
  TO 'cloud_market_app'@'EC2_사설_IP';

exit
```

## 3. EC2에서 `.env` 수정하고 서버 실행하기

`backend` 폴더에서 `nano .env`를 실행합니다. ZIP에 들어 있는 소셜 로그인 키는 그대로 두고, 아래 항목만 EC2와 RDS 환경에 맞춰 수정합니다. RDS 포트가 기본값과 다르면 실제 값을 입력합니다.

아래 `APP_ORIGIN`은 기존 localhost 콜백을 사용하는 설정입니다. 이미 Node.js로 요청을 전달하는 HTTPS 주소가 있다면 그 주소를 넣습니다. 예를 들어 `APP_ORIGIN=https://market.example.com`처럼 입력합니다.

```dotenv
HOST=127.0.0.1
PORT=3000
APP_ORIGIN=http://localhost:3000

DB_HOST=RDS_엔드포인트
DB_PORT=3306
DB_NAME=cloud_market
DB_USER=cloud_market_app
DB_PASSWORD="위에서_만든_앱_비밀번호"
DB_SSL_CA_FILE=./global-bundle.pem
```

`Ctrl+O` → `Enter` → `Ctrl+X`로 저장하고 서버를 실행합니다. 테스트가 끝날 때까지 이 SSH 창을 열어 둡니다.

```bash
npm ci
npm start
```

## 4. 팀원 PC 브라우저에서 로그인 테스트하기

**HTTPS 주소가 있으면** 각 개발자 콘솔에 `APP_ORIGIN`과 일치하는 콜백 주소를 등록합니다. 경로는 각각 `/api/auth/social/google/callback`, `/api/auth/social/kakao/callback`, `/api/auth/social/naver/callback`입니다. 팀원 브라우저에서 그 HTTPS 주소를 열어 테스트합니다.

**기존 localhost 콜백을 쓰려면** 브라우저가 있는 **팀원 PC**에서 사용 중인 SSH 클라이언트로 로컬 포트 `3000`을 EC2의 `127.0.0.1:3000`에 연결합니다. OpenSSH를 쓰는 경우 아래 명령을 팀원 PC의 터미널에서 실행합니다. 이 창을 켜 둔 상태로 브라우저에서 `http://localhost:3000/`을 엽니다. [AWS 포트 포워딩 참고](https://docs.aws.amazon.com/cli/latest/reference/ec2-instance-connect/ssh.html)

```bash
ssh -i "/키/경로.pem" -N -o ExitOnForwardFailure=yes -L 127.0.0.1:3000:127.0.0.1:3000 ubuntu@EC2_공인주소
```

선택한 접속 주소에서 아래 순서대로 확인합니다.

1. 접속 주소 뒤에 `/api/health`를 붙여 엽니다. `{"status":"ok"}`가 나오면 EC2에서 RDS에 연결된 상태입니다.
2. 접속 주소의 첫 화면에서 회원가입 → 일반 로그인 → 새로고침 후 로그인 유지 → 로그아웃을 확인합니다.
3. Google·카카오·네이버로 각각 로그인합니다. 인증 후 사이트로 돌아와 닉네임과 로그아웃 버튼이 표시되면 성공입니다. 개발자 콘솔에서 테스트 계정을 제한한 서비스는 팀원 계정을 테스트 대상에 추가합니다.

브라우저에서 `/api/health`에 접속할 수 없으면 Node.js 실행 상태와 선택한 접속 방식(HTTPS 설정 또는 SSH 터널)을 확인합니다. `503`이면 RDS 보안 그룹에서 EC2의 접속을 허용하는지, `.env`의 엔드포인트·포트·계정·CA 경로가 맞는지 확인합니다. `ok`인데 소셜 로그인만 실패하면 각 개발자 콘솔의 콜백 주소와 테스트 계정 설정을 확인합니다.
