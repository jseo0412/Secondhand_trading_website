import { getSessionUser } from './auth.js';

function requireLocationUser(db) {
  return async (req, res, next) => {
    try {
      req.member = await getSessionUser(db, req);
      if (!req.member) {
        return res.status(401).json({ message: '로그인이 필요해요.' });
      }
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

export function mountUserLocation(app, db, { restApiKey }) {
  const requireUser = requireLocationUser(db);

  // 로그인한 사용자의 저장된 동네 조회
  app.get('/api/me/location', requireUser, async (req, res) => {
    try {
      const [[location]] = await db.execute(
        'SELECT region_code, region_name, verified_at ' +
        'FROM user_locations WHERE user_id = ?',
        [req.member.id],
      );
      return res.json({ location: location ?? null });
    } catch (error) {
      console.error('My location lookup failed:', error.code ?? error.name);
      return res.status(503).json({ message: '인증 동네를 불러오지 못했어요.' });
    }
  });

  // 브라우저 좌표를 동네로 바꿔 저장
  app.post('/api/me/location/verify', requireUser, async (req, res) => {
    const { latitude, longitude } = req.body ?? {};

    if (typeof latitude !== 'number' || !Number.isFinite(latitude) ||
        latitude < -90 || latitude > 90 ||
        typeof longitude !== 'number' || !Number.isFinite(longitude) ||
        longitude < -180 || longitude > 180) {
      return res.status(400).json({ message: '위치 좌표를 확인해 주세요.' });
    }

    if (!restApiKey) {
      return res.status(503).json({ message: '서버의 카카오 REST API 키 설정을 확인해 주세요.' });
    }

    try {
      const url = new URL(
        'https://dapi.kakao.com/v2/local/geo/coord2regioncode.json',
      );
      url.search = new URLSearchParams({
        x: String(longitude),
        y: String(latitude),
        input_coord: 'WGS84',
      });

      const kakaoResponse = await fetch(url, {
        headers: { Authorization: `KakaoAK ${restApiKey}` },
      });

      if (!kakaoResponse.ok) {
        return res.status(502).json({ message: '좌표를 동네 정보로 바꾸지 못했어요.' });
      }

      const kakaoResult = await kakaoResponse.json();
      const area = kakaoResult.documents?.find((item) => item.region_type === 'H')
        ?? kakaoResult.documents?.[0];

      if (!area?.code || !area.address_name) {
        return res.status(422).json({ message: '이 위치의 동네 정보를 찾지 못했어요.' });
      }

      await db.execute(
        'INSERT INTO user_locations (user_id, region_code, region_name) VALUES (?, ?, ?) ' +
        'ON DUPLICATE KEY UPDATE region_code = VALUES(region_code), ' +
        'region_name = VALUES(region_name), verified_at = CURRENT_TIMESTAMP',
        [req.member.id, area.code, area.address_name],
      );

      return res.json({
        location: { regionCode: area.code, regionName: area.address_name },
      });
    } catch (error) {
      console.error('Location verification failed:', error.code ?? error.name);
      return res.status(503).json({ message: '동네 인증을 처리하지 못했어요.' });
    }
  });
}