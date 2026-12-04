import { getSessionUser } from './auth.js';

async function requireAdmin(req, res, next, db) {
  res.set('Cache-Control', 'no-store');
  const member = await getSessionUser(db, req);
  if (!member) return res.status(401).json({ message: '로그인이 필요해요.' });
  if (member.role !== 'ADMIN') return res.status(403).json({ message: '관리자만 볼 수 있어요.' });
  return next();
}

export function mountAdminDashboard(app, db) {
  const admin = (req, res, next) => requireAdmin(req, res, next, db);
  app.get('/api/admin/summary', admin, async (_req, res) => {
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

  app.get('/api/admin/charts', admin, async (_req, res) => {
    const seoulOffset = 9 * 60 * 60 * 1000;
    const now = new Date(Date.now() + seoulOffset);
    const year = now.getUTCFullYear();
    const month = now.getUTCMonth();
    const months = Array.from({ length: 6 }, (_, index) => ({
      month: new Date(Date.UTC(year, month - 5 + index, 1)).toISOString().slice(0, 7),
      signups: 0, withdrawals: 0, trades: 0,
    }));
    const utcBoundary = (m) => new Date(Date.UTC(year, m, 1) - seoulOffset).toISOString().slice(0, 19).replace('T', ' ');
    const range = [utcBoundary(month - 5), utcBoundary(month + 1)];
    const byMonth = new Map(months.map((point) => [point.month, point]));
    const [monthly, reviewResult] = await Promise.all([
      Promise.all([
        ['signups', 'users', 'created_at'],
        ['withdrawals', 'users', 'withdrawn_at'],
        ['trades', 'trades', 'completed_at'],
      ].map(async ([metric, table, column]) => {
        const [rows] = await db.execute(
          `SELECT DATE_FORMAT(DATE_ADD(${column}, INTERVAL 9 HOUR), '%Y-%m') AS month_key, COUNT(*) AS total
           FROM ${table} WHERE ${column} >= ? AND ${column} < ? GROUP BY month_key`, range,
        );
        return [metric, rows];
      })),
      db.execute('SELECT rating, COUNT(*) AS total FROM reviews WHERE rating BETWEEN 1 AND 5 GROUP BY rating'),
    ]);
    for (const [metric, rows] of monthly) {
      for (const row of rows) {
        const point = byMonth.get(row.month_key);
        if (point) point[metric] = Number(row.total);
      }
    }
    const [ratingRows] = reviewResult;
    const ratings = new Map(ratingRows.map((row) => [Number(row.rating), Number(row.total)]));
    return res.json({ months, ratings: Array.from({ length: 5 }, (_, index) => ({
      rating: index + 1, count: ratings.get(index + 1) ?? 0,
    })) });
  });
}
