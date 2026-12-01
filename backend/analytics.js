import { getSessionUser } from './auth.js';

function analyticsUrl(value) {
  try {
    const url = new URL(value);
    return url.origin === 'https://analytics.google.com' && !url.username && !url.password
      ? url.href : null;
  } catch {
    return null;
  }
}

export function mountAnalytics(app, db, { measurementId = '', reportUrl } = {}) {
  const candidate = measurementId.trim();
  const id = /^G-[A-Z0-9]{4,20}$/.test(candidate) ? candidate : null;
  const report = analyticsUrl(reportUrl);
  app.get('/api/analytics/config', (_req, res) => res.json({ measurementId: id }));
  app.get('/api/admin/analytics', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const member = await getSessionUser(db, req);
    if (!member) return res.status(401).json({ message: '로그인이 필요해요.' });
    if (member.role !== 'ADMIN') return res.status(403).json({ message: '관리자만 보고서를 열 수 있어요.' });
    return res.json({ configured: Boolean(id), reportUrl: report });
  });
}
