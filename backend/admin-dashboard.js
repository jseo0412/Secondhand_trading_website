import { getSessionUser } from './auth.js';

export function mountAdminDashboard(app, db) {
  app.get('/api/admin/summary', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const member = await getSessionUser(db, req);
    if (!member) return res.status(401).json({ message: '로그인이 필요해요.' });
    if (member.role !== 'ADMIN') return res.status(403).json({ message: '관리자만 볼 수 있어요.' });

    try {
      const [[users]] = await db.execute(
        "SELECT COUNT(*) AS total, COALESCE(SUM(status = 'ACTIVE'), 0) AS active FROM users",
      );
      const [productRows] = await db.execute('SELECT status, COUNT(*) AS total FROM products GROUP BY status');
      const [[trades]] = await db.execute('SELECT COUNT(*) AS total FROM trades');
      const [recentProducts] = await db.execute(
        `SELECT p.id AS product_id, p.title, p.price, p.status, p.created_at,
                u.nickname AS seller, c.name AS category
         FROM products p JOIN users u ON u.id = p.seller_id
         JOIN categories c ON c.id = p.category_id
         ORDER BY p.id DESC LIMIT 20`,
      );
      return res.json({
        users: { total: Number(users.total), active: Number(users.active) },
        products: Object.fromEntries(productRows.map((row) => [row.status, Number(row.total)])),
        completedTrades: Number(trades.total),
        recentProducts: recentProducts.map((row) => ({
          productId: String(row.product_id), title: row.title, price: Number(row.price),
          status: row.status, createdAt: row.created_at, seller: row.seller, category: row.category,
        })),
      });
    } catch (error) {
      console.error('Admin summary failed:', error.code ?? error.name);
      return res.status(503).json({ message: '관리자 현황을 불러오지 못했어요.' });
    }
  });
}
