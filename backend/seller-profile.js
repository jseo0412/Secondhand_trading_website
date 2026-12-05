import { isId } from './db-utils.js';

export const publicSellerReviews = `FROM reviews r JOIN trades t ON t.trade_id = r.trade_id
  WHERE r.target_id = ? AND t.seller_id = r.target_id AND r.author_id = t.buyer_id AND r.is_public = 1`;

const pageSize = 12;

async function products(db, id, before) {
  const [rows] = await db.execute(
    `SELECT p.id, p.title, p.price,
       (SELECT i.image_url FROM product_images i WHERE i.product_id = p.id ORDER BY i.sort_order, i.id LIMIT 1) AS photo
     FROM products p WHERE p.seller_id = ? AND p.status = 'selling' ${before ? 'AND p.id < ?' : ''}
     ORDER BY p.id DESC LIMIT ${pageSize + 1}`,
    before ? [id, before] : [id],
  );
  return page(rows, (row) => ({ id: String(row.id), title: row.title, price: Number(row.price), photo: row.photo }));
}

async function reviews(db, id, before) {
  const [rows] = await db.execute(
    `SELECT r.review_id AS id, r.rating, r.content, r.created_at ${publicSellerReviews}
     ${before ? 'AND r.review_id < ?' : ''} ORDER BY r.review_id DESC LIMIT ${pageSize + 1}`,
    before ? [id, before] : [id],
  );
  return page(rows, (row) => ({ id: String(row.id), rating: Number(row.rating), content: row.content, createdAt: row.created_at }));
}

function page(rows, map) {
  const items = rows.slice(0, pageSize).map(map);
  return { items, nextBefore: rows.length > pageSize ? items.at(-1).id : null };
}

export function mountSellerProfile(app, db) {
  app.get('/api/sellers/:id/profile', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const id = req.params.id;
    if (!isId(id)) return res.status(404).json({ message: '판매자를 찾을 수 없어요.' });
    const { section, before } = req.query;
    if ((section !== undefined && !['products', 'reviews'].includes(section)) ||
        (before !== undefined && (!section || !isId(before)))) {
      return res.status(400).json({ message: '프로필을 다시 열어 주세요.' });
    }
    const [[seller]] = await db.execute("SELECT nickname FROM users WHERE id = ? AND status = 'ACTIVE'", [id]);
    if (!seller) return res.status(404).json({ message: '판매자를 찾을 수 없어요.' });
    if (section === 'products') return res.json(await products(db, id, before));
    if (section === 'reviews') return res.json(await reviews(db, id, before));
    const [[[counts]], [[rating]], listedProducts, listedReviews] = await Promise.all([
      db.execute(`SELECT (SELECT COUNT(*) FROM trades WHERE seller_id = ? OR buyer_id = ?) AS completed,
                  (SELECT COUNT(*) FROM products WHERE seller_id = ? AND status = 'selling') AS selling`, [id, id, id]),
      db.execute(`SELECT COUNT(*) AS total, AVG(r.rating) AS average ${publicSellerReviews}`, [id]),
      products(db, id), reviews(db, id),
    ]);
    return res.json({
      nickname: seller.nickname, completedTrades: Number(counts.completed), sellingCount: Number(counts.selling),
      reviewCount: Number(rating.total), averageRating: rating.average == null ? null : Number(rating.average),
      products: listedProducts, reviews: listedReviews,
    });
  });
}
