import { createHash, randomBytes } from 'node:crypto';

const token = () => randomBytes(32).toString('base64url');
const digest = (value) => createHash('sha256').update(value).digest('hex');
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const sessionCookie = 'cloud_market_session';
const identityQuery = `SELECT u.id, u.login_id, u.nickname, u.status
  FROM social_accounts s JOIN users u ON u.id = s.user_id
  WHERE s.provider = ? AND s.provider_user_id = ?`;

function readCookie(req, name) {
  const value = req.headers.cookie?.split(';').map((part) => part.trim())
    .find((part) => part.startsWith(name + '='))?.slice(name.length + 1);
  return tokenPattern.test(value ?? '') ? value : null;
}

function publicUser(user) {
  return { id: String(user.id), loginId: user.login_id, nickname: user.nickname };
}

export function requireAuth(db) {
  return async function requireAuthenticatedUser(req, res, next) {
    const session = readCookie(req, sessionCookie);
    if (!session) {
      return res.status(401).json({ message: '로그인이 필요합니다.' });
    }

    try {
      const [[user]] = await db.execute(
        'SELECT u.id, u.nickname ' +
          'FROM auth_sessions s JOIN users u ON u.id = s.user_id ' +
          'WHERE s.token_hash = ? AND s.expires_at > UTC_TIMESTAMP() AND u.status = ?',
        [digest(session), 'ACTIVE'],
      );
      if (!user) {
        return res.status(401).json({ message: '로그인이 필요합니다.' });
      }
      req.user = { id: String(user.id), nickname: user.nickname };
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

export function requireAdmin(db) {
  return async function requireAdministrator(req, res, next) {
    const session = readCookie(req, sessionCookie);
    if (!session) return res.status(401).json({ message: '로그인이 필요합니다.' });

    try {
      const [[user]] = await db.execute(
        'SELECT u.id, u.nickname, u.role ' +
          'FROM auth_sessions s JOIN users u ON u.id = s.user_id ' +
          'WHERE s.token_hash = ? AND s.expires_at > UTC_TIMESTAMP() AND u.status = ?',
        [digest(session), 'ACTIVE'],
      );
      if (!user) return res.status(401).json({ message: '로그인이 필요합니다.' });
      if (user.role !== 'ADMIN') return res.status(403).json({ message: '관리자 권한이 필요합니다.' });
      req.user = { id: String(user.id), nickname: user.nickname, role: user.role };
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

async function socialUser(db, provider, { id, nickname }) {
  const [existing] = await db.execute(identityQuery, [provider, id]);
  if (existing.length) return existing[0];

  const connection = await db.getConnection();
  const cleanName = typeof nickname === 'string' ? nickname.trim() : '';
  const displayName = [...cleanName].slice(0, 30).join('') || '새 회원';
  try {
    await connection.beginTransaction();
    await connection.execute('INSERT INTO users (nickname) VALUES (?)', [displayName]);
    await connection.execute(
      'INSERT INTO social_accounts (provider, provider_user_id, user_id) VALUES (?, ?, LAST_INSERT_ID())',
      [provider, id],
    );
    const [rows] = await connection.execute(identityQuery, [provider, id]);
    await connection.commit();
    return rows[0];
  } catch (error) {
    await connection.rollback();
    if (error.code !== 'ER_DUP_ENTRY') throw error;
    const [rows] = await connection.execute(identityQuery, [provider, id]);
    if (!rows.length) throw error;
    return rows[0];
  } finally {
    connection.release();
  }
}

export function mountAuth(app, db, { verifyPassword, providers = {}, secureCookies = false }) {
  const cookieOptions = { httpOnly: true, sameSite: 'lax', secure: secureCookies, path: '/' };

  async function removeSession(req) {
    const previous = readCookie(req, sessionCookie);
    if (previous) await db.execute('DELETE FROM auth_sessions WHERE token_hash = ?', [digest(previous)]);
  }

  async function startSession(req, res, user) {
    await removeSession(req);
    const sessionToken = token();
    await db.execute(
      'INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES (?, ?, UTC_TIMESTAMP() + INTERVAL 7 DAY)',
      [digest(sessionToken), user.id],
    );
    res.cookie(sessionCookie, sessionToken, { ...cookieOptions, maxAge: 7 * 86400_000 });
  }

  app.use(['/api/auth', '/api/me'], (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  app.post('/api/auth/login', async (req, res) => {
    const { loginId, password } = req.body ?? {};
    if (typeof loginId !== 'string' || !/^[a-zA-Z0-9_]{4,50}$/.test(loginId.trim()) ||
        typeof password !== 'string' || !password || [...password].length > 128) {
      return res.status(400).json({ message: '아이디와 비밀번호를 확인해 주세요.' });
    }
    const [[user]] = await db.execute(
      'SELECT id, login_id, nickname, password_hash, status FROM users WHERE login_id = ?',
      [loginId.trim().toLowerCase()],
    );
    const correct = await verifyPassword(password, user?.password_hash);
    if (!correct || user?.status !== 'ACTIVE') {
      return res.status(401).json({ message: '아이디 또는 비밀번호가 올바르지 않습니다.' });
    }
    await startSession(req, res, user);
    return res.json(publicUser(user));
  });

  app.get('/api/me', async (req, res) => {
    const session = readCookie(req, sessionCookie);
    if (session) {
      const [[user]] = await db.execute(
        `SELECT u.id, u.login_id, u.nickname
         FROM auth_sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > UTC_TIMESTAMP() AND u.status = 'ACTIVE'`,
        [digest(session)],
      );
      if (user) return res.json(publicUser(user));
    }
    return res.status(401).json({ message: '로그인이 필요합니다.' });
  });

  app.post('/api/auth/logout', async (req, res) => {
    await removeSession(req);
    res.clearCookie(sessionCookie, cookieOptions).status(204).end();
  });

  app.get('/api/auth/providers', (_req, res) => res.json(Object.keys(providers)));

  app.get('/api/auth/social/:provider', (req, res) => {
    const { provider } = req.params;
    if (!Object.hasOwn(providers, provider)) return res.redirect('/?auth=unavailable');
    const verifier = token();
    res.cookie('oauth_' + provider, verifier, { ...cookieOptions, maxAge: 10 * 60_000 });
    return res.redirect(providers[provider].authorize(digest(verifier), verifier));
  });

  app.get('/api/auth/social/:provider/callback', async (req, res) => {
    const { provider } = req.params;
    if (!Object.hasOwn(providers, provider)) return res.redirect('/?auth=unavailable');
    const verifier = readCookie(req, 'oauth_' + provider);
    res.clearCookie('oauth_' + provider, cookieOptions);
    const { code, state, error } = req.query;
    if (!verifier || digest(verifier) !== state || error || typeof code !== 'string' || !code) {
      return res.redirect('/?auth=failed');
    }
    try {
      const profile = await providers[provider].profile(code, state, verifier);
      const user = await socialUser(db, provider, profile);
      if (user.status !== 'ACTIVE') return res.redirect('/?auth=failed');
      await startSession(req, res, user);
      return res.redirect('/');
    } catch (failure) {
      console.error('Social login failed:', provider, failure.code ?? failure.name);
      return res.redirect('/?auth=failed');
    }
  });
}
