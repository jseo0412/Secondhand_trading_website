import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { mountAuth } from './auth.js';
import { mountNearby } from './nearby.js';
import { mountMarketplace } from './marketplace.js';
import { mountTrades } from './trades.js';
import { mountReputation } from './reputation.js';
import { mountAnalytics } from './analytics.js';
import { mountUserLocation } from './user-location.js';
import { mountMemberCenter } from './member-center.js';
import { mountAdminDashboard } from './admin-dashboard.js';
import { mountChat } from './chat.js';
import { mountSellerProfile } from './seller-profile.js';

const deriveKey = promisify(scrypt);
const scryptCost = 32768;
const scryptBlockSize = 8;
const scryptParallelism = 3;

async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await deriveKey(password, salt, 64, {
    N: scryptCost,
    r: scryptBlockSize,
    p: scryptParallelism,
    maxmem: 64 * 1024 * 1024,
  });
  return [
    'scrypt', scryptCost, scryptBlockSize, scryptParallelism,
    salt.toString('hex'), key.toString('hex'),
  ].join('$');
}

async function verifyPassword(password, hash) {
  const [, , , , saltHex, keyHex] = (hash ?? '').split('$');
  const hasHash = /^scrypt\$32768\$8\$3\$[a-f0-9]{32}\$[a-f0-9]{128}$/.test(hash ?? '');
  const salt = Buffer.from(hasHash ? saltHex : '0'.repeat(32), 'hex');
  const expected = Buffer.from(hasHash ? keyHex : '0'.repeat(128), 'hex');
  const actual = await deriveKey(password, salt, expected.length, {
    N: scryptCost, r: scryptBlockSize, p: scryptParallelism, maxmem: 64 * 1024 * 1024,
  });
  return timingSafeEqual(actual, expected) && hasHash;
}

export function createApp(db, authOptions = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '8kb' }));
  app.use(express.static(fileURLToPath(new URL('./public/', import.meta.url))));
  mountAuth(app, db, { ...authOptions, verifyPassword });
  mountUserLocation(app, db, { restApiKey: process.env.KAKAO_REST_API_KEY });
  mountMemberCenter(app, db);
  mountAdminDashboard(app, db);
  mountNearby(app, db, { kakaoMapKey: authOptions.kakaoMapKey });
  mountMarketplace(app, db, authOptions.locateProduct);
  mountTrades(app, db);
  mountChat(app, db);
  mountSellerProfile(app, db);
  mountReputation(app, db, authOptions.reputation);
  mountAnalytics(app, db, authOptions.analytics);
  app.get('/api/health', async (_req, res) => {
    try {
      await db.execute('SELECT 1');
      res.json({ status: 'ok' });
    } catch (error) {
      console.error('DB health check failed:', error.code);
      res.status(503).json({ status: 'unavailable' });
    }
  });

  app.post('/api/auth/signup', async (req, res) => {
    const { loginId, password, nickname } = req.body ?? {};
    const cleanNickname = typeof nickname === 'string' ? nickname.trim() : '';
    const nicknameLength = [...cleanNickname].length;

    if (typeof loginId !== 'string' || !/^[a-zA-Z0-9_]{4,50}$/.test(loginId.trim())) {
      return res.status(400).json({ message: '아이디는 영문, 숫자, 밑줄로 4~50자여야 합니다.' });
    }
    if (typeof password !== 'string' || [...password].length < 8 ||
        [...password].length > 128 || !password.trim()) {
      return res.status(400).json({ message: '비밀번호는 8~128자여야 합니다.' });
    }
    if (nicknameLength < 1 || nicknameLength > 30) {
      return res.status(400).json({ message: '닉네임은 1~30자여야 합니다.' });
    }

    const normalizedLoginId = loginId.trim().toLowerCase();
    try {
      const passwordHash = await hashPassword(password);
      await db.execute(
        'INSERT INTO users (login_id, password_hash, nickname) VALUES (?, ?, ?)',
        [normalizedLoginId, passwordHash, cleanNickname],
      );
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({ message: '이미 사용 중인 아이디입니다.' });
      }
      throw error;
    }

    return res.status(201).json({ loginId: normalizedLoginId, nickname: cleanNickname });
  });

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.status === 400 || error.status === 413 || error.status === 415) {
      return res.status(error.status).json({
        message: 'JSON 요청 형식과 본문 크기를 확인해 주세요.',
      });
    }
    const schemaError = ['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'].includes(error.code);
    const missing = schemaError ? error.sqlMessage?.match(/^(?:Unknown column|Table) '([^']+)'/)?.[1] : null;
    console.error('Request failed:', req.method, req.route?.path ?? '', error.code ?? error.name, missing ?? '');
    return res.status(500).json({ message: '서버에서 요청을 처리하지 못했습니다.' });
  });

  return app;
}
