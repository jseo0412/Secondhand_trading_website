import { getSessionUser, requireMarketWriter } from './auth.js';
import { isId } from './db-utils.js';

async function signedInMember(db, req, res) {
  const member = await getSessionUser(db, req);
  if (!member) res.status(401).json({ message: '로그인이 필요해요.' });
  return member;
}

export function mountMemberCenter(app, db) {
  const writer = requireMarketWriter(db);

  app.get('/api/me/dashboard', async (req, res) => {
    const member = await signedInMember(db, req, res);
    if (!member) return;
    try {
      const [products] = await db.execute(
        `SELECT p.id AS product_id, p.title, p.price, p.status, p.location_name,
                p.created_at, c.name AS category,
                (SELECT i.image_url FROM product_images i WHERE i.product_id = p.id
                 ORDER BY i.sort_order, i.id LIMIT 1) AS thumbnail
         FROM products p JOIN categories c ON c.id = p.category_id
         WHERE p.seller_id = ? ORDER BY p.id DESC LIMIT 100`, [String(member.id)],
      );
      const [productStatusRows] = await db.execute(
        'SELECT status, COUNT(*) AS total FROM products WHERE seller_id = ? GROUP BY status',
        [String(member.id)],
      );
      const [[tradeStats]] = await db.execute(
        `SELECT COUNT(*) AS total,
                COALESCE(SUM(seller_id = ?), 0) AS sales,
                COALESCE(SUM(buyer_id = ?), 0) AS purchases
         FROM trades WHERE seller_id = ? OR buyer_id = ?`,
        [String(member.id), String(member.id), String(member.id), String(member.id)],
      );
      const [[reviewStats]] = await db.execute(
        `SELECT COUNT(*) AS total, COALESCE(AVG(rating), 0) AS average,
                COALESCE(SUM(rating = 5), 0) AS five,
                COALESCE(SUM(rating = 4), 0) AS four,
                COALESCE(SUM(rating = 3), 0) AS three,
                COALESCE(SUM(rating = 2), 0) AS two,
                COALESCE(SUM(rating = 1), 0) AS one
         FROM reviews WHERE target_id = ?`, [String(member.id)],
      );
      const [receivedReviews] = await db.execute(
        `SELECT r.review_id, r.rating, r.content, r.created_at,
                author.nickname AS author_nickname, p.title AS product_title
         FROM reviews r JOIN users author ON author.id = r.author_id
         JOIN trades t ON t.trade_id = r.trade_id
         JOIN products p ON p.id = t.product_id
         WHERE r.target_id = ? ORDER BY r.review_id DESC LIMIT 10`, [String(member.id)],
      );
      const [[location]] = await db.execute(
        'SELECT region_code, region_name, verified_at FROM user_locations WHERE user_id = ?',
        [String(member.id)],
      );
      const [[favoriteCount]] = await db.execute(
        'SELECT COUNT(*) AS total FROM favorites WHERE user_id = ?', [String(member.id)],
      );

      return res.json({
        member: { id: String(member.id), loginId: member.login_id, nickname: member.nickname },
        products: products.map((row) => ({
          productId: String(row.product_id), title: row.title, price: Number(row.price),
          status: row.status, locationName: row.location_name, category: row.category,
          thumbnail: row.thumbnail, createdAt: row.created_at,
        })),
        productCounts: Object.fromEntries(productStatusRows.map((row) => [row.status, Number(row.total)])),
        trades: { total: Number(tradeStats.total), sales: Number(tradeStats.sales), purchases: Number(tradeStats.purchases) },
        reviews: {
          total: Number(reviewStats.total), average: Number(Number(reviewStats.average).toFixed(1)),
          distribution: {
            5: Number(reviewStats.five), 4: Number(reviewStats.four), 3: Number(reviewStats.three),
            2: Number(reviewStats.two), 1: Number(reviewStats.one),
          },
          recent: receivedReviews.map((row) => ({
            id: String(row.review_id), rating: Number(row.rating), content: row.content,
            author: row.author_nickname, productTitle: row.product_title, createdAt: row.created_at,
          })),
        },
        location: location ? {
          regionCode: location.region_code, regionName: location.region_name, verifiedAt: location.verified_at,
        } : null,
        favoriteCount: Number(favoriteCount.total),
      });
    } catch (error) {
      console.error('Member dashboard failed:', error.code ?? error.name);
      return res.status(503).json({ message: '마이페이지 정보를 불러오지 못했어요.' });
    }
  });

  app.get('/api/me/favorites', async (req, res) => {
    const member = await signedInMember(db, req, res);
    if (!member) return;
    try {
      const [rows] = await db.execute(
        `SELECT p.id AS product_id, p.seller_id, p.title, p.price, p.status,
                p.location_name, c.name AS category,
                (SELECT i.image_url FROM product_images i WHERE i.product_id = p.id
                 ORDER BY i.sort_order, i.id LIMIT 1) AS thumbnail,
                f.created_at AS favorited_at
         FROM favorites f JOIN products p ON p.id = f.product_id
         JOIN categories c ON c.id = p.category_id
         WHERE f.user_id = ? AND p.status <> 'hidden'
         ORDER BY f.created_at DESC LIMIT 100`, [String(member.id)],
      );
      return res.json({ items: rows.map((row) => ({
        productId: String(row.product_id), sellerId: String(row.seller_id), title: row.title,
        price: Number(row.price), status: row.status, locationName: row.location_name,
        category: row.category, thumbnail: row.thumbnail, favoritedAt: row.favorited_at,
      })) });
    } catch (error) {
      console.error('Favorite list failed:', error.code ?? error.name);
      return res.status(503).json({ message: '찜 목록을 불러오지 못했어요. favorites 테이블을 확인해 주세요.' });
    }
  });

  app.put('/api/me/favorites/:id', writer, async (req, res) => {
    if (!isId(req.params.id)) return res.status(404).json({ message: '상품을 찾을 수 없어요.' });
    try {
      const [[product]] = await db.execute(
        "SELECT seller_id FROM products WHERE id = ? AND status <> 'hidden'", [req.params.id],
      );
      if (!product) return res.status(404).json({ message: '상품을 찾을 수 없어요.' });
      if (String(product.seller_id) === String(req.member.id)) {
        return res.status(409).json({ message: '내 상품은 찜할 수 없어요.' });
      }
      await db.execute('INSERT IGNORE INTO favorites (user_id, product_id) VALUES (?, ?)',
        [String(req.member.id), req.params.id]);
      return res.status(204).end();
    } catch (error) {
      console.error('Favorite add failed:', error.code ?? error.name);
      return res.status(503).json({ message: '찜하기를 처리하지 못했어요. favorites 테이블을 확인해 주세요.' });
    }
  });

  app.delete('/api/me/favorites/:id', writer, async (req, res) => {
    if (!isId(req.params.id)) return res.status(404).json({ message: '상품을 찾을 수 없어요.' });
    try {
      await db.execute('DELETE FROM favorites WHERE user_id = ? AND product_id = ?',
        [String(req.member.id), req.params.id]);
      return res.status(204).end();
    } catch (error) {
      console.error('Favorite remove failed:', error.code ?? error.name);
      return res.status(503).json({ message: '찜 취소를 처리하지 못했어요.' });
    }
  });

  app.patch('/api/me/products/:id/status', writer, async (req, res) => {
    if (!isId(req.params.id)) return res.status(404).json({ message: '상품을 찾을 수 없어요.' });
    const nextStatus = req.body?.status;
    if (!['selling', 'reserved', 'hidden'].includes(nextStatus)) {
      return res.status(400).json({ message: '판매 중, 예약 중, 숨김 중 하나를 선택해 주세요. 거래 완료는 상품 상세에서 처리해 주세요.' });
    }
    const allowed = {
      selling: ['reserved', 'hidden'],
      reserved: ['selling', 'hidden'],
      hidden: ['selling'],
      sold: [],
    };
    try {
      const [[product]] = await db.execute(
        'SELECT status FROM products WHERE id = ? AND seller_id = ?',
        [req.params.id, String(req.member.id)],
      );
      if (!product) return res.status(404).json({ message: '내 상품을 찾을 수 없어요.' });
      if (!allowed[product.status]?.includes(nextStatus)) {
        return res.status(409).json({ message: '현재 상태에서 선택한 상태로 바꿀 수 없어요.' });
      }
      const [result] = await db.execute(
        'UPDATE products SET status = ? WHERE id = ? AND seller_id = ? AND status = ?',
        [nextStatus, req.params.id, String(req.member.id), product.status],
      );
      if (!result.affectedRows) return res.status(409).json({ message: '상품 상태가 바뀌었어요. 새로고침해 주세요.' });
      return res.json({ status: nextStatus });
    } catch (error) {
      console.error('Product status update failed:', error.code ?? error.name);
      return res.status(503).json({ message: '상품 상태를 바꾸지 못했어요.' });
    }
  });
}
