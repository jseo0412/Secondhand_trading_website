const defaultRadiusKm = 3;
const maxRadiusKm = 10;

export function mountNearby(app, db, { kakaoMapKey = '' } = {}) {
  app.get('/api/nearby/config', (_req, res) => {
    // Kakao's browser SDK key is public and restricted by domain in the console.
    res.json({ kakaoMapKey, defaultRadiusKm });
  });

  app.post('/api/nearby/products', async (req, res) => {
    const { latitude, longitude, radiusKm = defaultRadiusKm } = req.body ?? {};
    res.set('Cache-Control', 'no-store');
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
        !Number.isFinite(longitude) || longitude < -180 || longitude > 180 ||
        !Number.isFinite(radiusKm) || radiusKm < 0.5 || radiusKm > maxRadiusKm) {
      return res.status(400).json({ message: '검색 위치 또는 반경을 확인해 주세요.' });
    }

    const longitudeForSql = longitude === -180 ? 180 : longitude;
    const latitudePadding = radiusKm / 110;
    const [rows] = await db.execute(
      `SELECT product_id, title, LEFT(description, 180) AS summary, price, category, status,
              ROUND(latitude, 3) AS public_latitude,
              IF(ROUND(longitude, 3) = -180, 180, ROUND(longitude, 3)) AS public_longitude,
              ST_Distance_Sphere(
                POINT(IF(ROUND(longitude, 3) = -180, 180, ROUND(longitude, 3)), ROUND(latitude, 3)),
                POINT(?, ?)
              ) AS distance_m
       FROM products
       WHERE status IN ('FOR_SALE', 'RESERVED')
         AND latitude BETWEEN ? AND ?
         AND longitude IS NOT NULL
       HAVING distance_m <= ?
       ORDER BY distance_m, product_id
       LIMIT 61`,
      [longitudeForSql, latitude, latitude - latitudePadding - 0.001,
        latitude + latitudePadding + 0.001, radiusKm * 1000],
    );
    const items = rows.slice(0, 60).map((row) => ({
      id: String(row.product_id),
      title: row.title,
      summary: row.summary,
      price: row.price,
      category: row.category,
      status: row.status,
      latitude: Number(row.public_latitude),
      longitude: Number(row.public_longitude),
      distanceM: Math.round(row.distance_m),
    }));
    return res.json({ items, hasMore: rows.length > 60 });
  });
}
