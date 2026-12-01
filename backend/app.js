import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { mountAuth } from './auth.js';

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
  app.use(express.json({ limit: '4kb' }));
  app.use(express.static(fileURLToPath(new URL('./public/', import.meta.url))));
  mountAuth(app, db, { ...authOptions, verifyPassword });

  app.get('/api/categories', async (_req, res) => {
    try {
      const [categories] = await db.execute(
        'SELECT id, name FROM categories WHERE is_active = 1 ORDER BY sort_order, name',
      );
      return res.json({ categories });
    } catch (error) {
      console.error('Category list failed:', error.code ?? error.name);
      return res.status(503).json({ message: '카테고리를 불러오지 못했습니다.' });
    }
  });

  app.get('/api/products', async (req, res) => {
    const readText = (value) => typeof value === 'string' ? value.trim() : '';
    const keyword = readText(req.query.q);
    const region = readText(req.query.region);
    const rawCategory = readText(req.query.category);
    const status = readText(req.query.status) || 'selling';
    const condition = readText(req.query.condition) || 'all';

    if (keyword.length > 80 || region.length > 80) {
      return res.status(400).json({ message: '검색어와 지역은 80자 이하로 입력해 주세요.' });
    }
    if (rawCategory && (!/^\d{1,18}$/.test(rawCategory) || !Number.isSafeInteger(Number(rawCategory)))) {
      return res.status(400).json({ message: '카테고리 값이 올바르지 않습니다.' });
    }
    if (!['all', 'selling', 'reserved', 'sold'].includes(status)) {
      return res.status(400).json({ message: '거래 상태 값이 올바르지 않습니다.' });
    }
    if (!['all', 'new', 'like_new', 'good', 'fair'].includes(condition)) {
      return res.status(400).json({ message: '상품 상태 값이 올바르지 않습니다.' });
    }

    const parsePrice = (value) => {
      const text = readText(value);
      if (!text) return null;
      if (!/^\d{1,12}$/.test(text)) return Number.NaN;
      return Number(text);
    };
    const minPrice = parsePrice(req.query.minPrice);
    const maxPrice = parsePrice(req.query.maxPrice);
    if (Number.isNaN(minPrice) || Number.isNaN(maxPrice) ||
        (minPrice !== null && maxPrice !== null && minPrice > maxPrice)) {
      return res.status(400).json({ message: '가격 범위를 올바르게 입력해 주세요.' });
    }

    const clauses = ['p.status <> ?'];
    const values = ['hidden'];
    if (status !== 'all') {
      clauses.push('p.status = ?');
      values.push(status);
    }
    if (rawCategory) {
      clauses.push('p.category_id = ?');
      values.push(Number(rawCategory));
    }
    if (keyword) {
      clauses.push('(p.title LIKE ? OR p.description LIKE ?)');
      values.push('%' + keyword + '%', '%' + keyword + '%');
    }
    if (region) {
      clauses.push('p.location_name LIKE ?');
      values.push('%' + region + '%');
    }
    if (minPrice !== null) {
      clauses.push('p.price >= ?');
      values.push(minPrice);
    }
    if (maxPrice !== null) {
      clauses.push('p.price <= ?');
      values.push(maxPrice);
    }
    if (condition !== 'all') {
      clauses.push('p.product_condition = ?');
      values.push(condition);
    }

    const where = clauses.join(' AND ');
    try {
      const [countRows] = await db.execute(
        'SELECT COUNT(*) AS total FROM products p WHERE ' + where,
        values,
      );
      const [products] = await db.execute(
        'SELECT p.id AS product_id, p.title, p.description, p.price, ' +
          'p.product_condition, p.status, p.location_name, p.created_at, ' +
          'c.name AS category_name, ' +
          '(SELECT pi.image_url FROM product_images pi ' +
            'WHERE pi.product_id = p.id ORDER BY pi.sort_order, pi.id LIMIT 1) AS image_url ' +
          'FROM products p LEFT JOIN categories c ON c.id = p.category_id ' +
          'WHERE ' + where +
          ' ORDER BY p.created_at DESC, p.id DESC LIMIT 60',
        values,
      );
      return res.json({
        products,
        total: Number(countRows[0].total),
        limit: 60,
      });
    } catch (error) {
      console.error('Product search failed:', error.code ?? error.name);
      return res.status(503).json({
        message: '상품을 불러오지 못했습니다. DB에 sql/003_products.sql을 적용했는지 확인해 주세요.',
      });
    }
  });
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

  app.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.status === 400 || error.status === 413 || error.status === 415) {
      return res.status(error.status).json({
        message: 'JSON 요청 형식과 본문 크기를 확인해 주세요.',
      });
    }
    console.error('Request failed:', error.code ?? error.name);
    return res.status(500).json({ message: '서버에서 요청을 처리하지 못했습니다.' });
  });

  return app;
}
