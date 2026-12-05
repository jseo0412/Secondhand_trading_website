import { getSessionUser, requireMarketWriter } from './auth.js';
import { isId, transaction } from './db-utils.js';

function fail(status, message) {
  return Object.assign(new Error(message), { status });
}

const buyerCandidates = `
  SELECT c.author_id AS user_id, c.created_at AS interacted_at FROM product_comments c
  WHERE c.product_id = ?
  UNION ALL
  SELECT r.buyer_id, m.created_at FROM chat_rooms r
  JOIN chat_messages m ON m.room_id = r.id AND m.sender_id = r.buyer_id
  WHERE r.product_id = ? AND r.seller_id = ?`;

export function mountTrades(app, db) {
  const writer = requireMarketWriter(db);

  app.get('/api/products/:id/trade-candidates', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const member = await getSessionUser(db, req);
    if (!member) return res.status(401).json({ message: '로그인이 필요해요.' });
    const productId = req.params.id;
    if (!isId(productId)) return res.status(404).json({ message: '상품을 찾을 수 없어요.' });
    const [[product]] = await db.execute('SELECT seller_id, status FROM products WHERE id = ?', [productId]);
    if (!product || product.status === 'hidden') return res.status(404).json({ message: '상품을 찾을 수 없어요.' });
    if (String(product.seller_id) !== String(member.id)) {
      return res.status(403).json({ message: '판매자만 거래를 완료할 수 있어요.' });
    }
    if (product.status === 'sold') return res.json({ items: [] });
    const [rows] = await db.execute(
      `SELECT u.id, u.nickname FROM (${buyerCandidates}) contact JOIN users u ON u.id = contact.user_id
       WHERE u.id <> ? AND u.status = 'ACTIVE'
       GROUP BY u.id, u.nickname ORDER BY MAX(contact.interacted_at) DESC, u.id DESC LIMIT 100`,
      [productId, productId, String(member.id), String(member.id)],
    );
    return res.json({ items: rows.map((row) => ({ id: String(row.id), nickname: row.nickname })) });
  });

  app.post('/api/products/:id/complete-trade', writer, async (req, res) => {
    const productId = req.params.id;
    const buyerId = req.body?.buyerId;
    const sellerId = String(req.member.id);
    if (!isId(productId) || !isId(buyerId) || buyerId === sellerId) {
      return res.status(400).json({ message: '구매자를 선택해 주세요.' });
    }
    try {
      const tradeId = await transaction(db, async (connection) => {
        const [[product]] = await connection.execute(
          'SELECT seller_id, status FROM products WHERE id = ? FOR UPDATE', [productId],
        );
        if (!product || product.status === 'hidden') throw fail(404, '상품을 찾을 수 없어요.');
        if (String(product.seller_id) !== sellerId) throw fail(403, '판매자만 거래를 완료할 수 있어요.');
        if (product.status === 'sold') throw fail(409, '이미 완료된 거래예요.');
        const [[buyer]] = await connection.execute(
          `SELECT u.id FROM users u WHERE u.id = ? AND u.status = 'ACTIVE'
           AND EXISTS (SELECT 1 FROM (${buyerCandidates}) contact WHERE contact.user_id = u.id)`,
          [buyerId, productId, productId, sellerId],
        );
        if (!buyer) throw fail(400, '이 상품에 댓글이나 채팅을 남긴 회원 중에서 구매자를 선택해 주세요.');
        await connection.execute('INSERT INTO trades (product_id, seller_id, buyer_id) VALUES (?, ?, ?)',
          [productId, sellerId, buyerId]);
        const [[{ id }]] = await connection.execute('SELECT CAST(LAST_INSERT_ID() AS CHAR) AS id');
        await connection.execute("UPDATE products SET status = 'sold' WHERE id = ?", [productId]);
        return id;
      });
      return res.status(201).json({ tradeId });
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ message: '이미 완료된 거래예요.' });
      if (error.status) return res.status(error.status).json({ message: error.message });
      throw error;
    }
  });

  app.get('/api/trades', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const member = await getSessionUser(db, req);
    if (!member) return res.status(401).json({ message: '로그인이 필요해요.' });
    const me = String(member.id);
    const { before } = req.query;
    if (before !== undefined && !isId(before)) return res.status(400).json({ message: '조회 조건을 확인해 주세요.' });
    const params = [me, me, me, me, me, ...(before ? [before] : [])];
    const [rows] = await db.execute(
      `SELECT t.trade_id, t.product_id, t.seller_id, t.completed_at, p.title, p.price,
              partner.nickname AS other_name, mine.rating AS my_rating, mine.content AS my_content, mine.is_public AS my_public,
              received.rating AS other_rating, received.content AS other_content
       FROM trades t JOIN products p ON p.id = t.product_id
       JOIN users partner ON partner.id = IF(t.seller_id = ?, t.buyer_id, t.seller_id)
       LEFT JOIN reviews mine ON mine.trade_id = t.trade_id AND mine.author_id = ?
       LEFT JOIN reviews received ON received.trade_id = t.trade_id AND received.target_id = ?
       WHERE (t.seller_id = ? OR t.buyer_id = ?) ${before ? 'AND t.trade_id < ?' : ''}
       ORDER BY t.trade_id DESC LIMIT 31`, params,
    );
    const items = rows.slice(0, 30).map((row) => ({
      tradeId: String(row.trade_id), productId: String(row.product_id), title: row.title, price: Number(row.price),
      role: String(row.seller_id) === me ? 'seller' : 'buyer',
      partner: row.other_name, completedAt: row.completed_at,
      myReview: row.my_rating === null ? null : { rating: row.my_rating, content: row.my_content, isPublic: Boolean(row.my_public) },
      receivedReview: row.other_rating === null ? null : { rating: row.other_rating, content: row.other_content },
    }));
    return res.json({ items, nextBefore: rows.length > 30 ? items.at(-1).tradeId : null });
  });

  app.post('/api/trades/:id/reviews', writer, async (req, res) => {
    const tradeId = req.params.id;
    const authorId = String(req.member.id);
    const { rating } = req.body ?? {};
    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
    if (!isId(tradeId)) return res.status(404).json({ message: '완료된 거래를 찾을 수 없어요.' });
    if (!Number.isInteger(rating) || rating < 1 || rating > 5 || !content || [...content].length > 1000) {
      return res.status(400).json({ message: '별점 1~5점과 리뷰 내용을 입력해 주세요.' });
    }
    const [[trade]] = await db.execute('SELECT seller_id, buyer_id FROM trades WHERE trade_id = ?', [tradeId]);
    if (!trade) return res.status(404).json({ message: '완료된 거래를 찾을 수 없어요.' });
    const sellerId = String(trade.seller_id);
    const buyerId = String(trade.buyer_id);
    if (authorId !== sellerId && authorId !== buyerId) {
      return res.status(403).json({ message: '거래 참여자만 상대를 평가할 수 있어요.' });
    }
    const targetId = authorId === sellerId ? buyerId : sellerId;
    if (authorId === targetId) return res.status(400).json({ message: '본인에 대한 리뷰는 남길 수 없어요.' });
    try {
      const isPublic = authorId === String(trade.buyer_id) && req.body?.isPublic === true;
      await db.execute('INSERT INTO reviews (trade_id, author_id, target_id, rating, content, is_public) VALUES (?, ?, ?, ?, ?, ?)',
        [tradeId, authorId, targetId, rating, content, isPublic ? 1 : 0]);
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ message: '이미 이 거래에 리뷰를 남겼어요.' });
      throw error;
    }
    return res.status(201).json({ message: '리뷰를 남겼어요.' });
  });
}
