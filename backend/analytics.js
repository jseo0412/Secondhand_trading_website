import { getSessionUser } from './auth.js';
import { readGa4Report } from './ga4-report.js';

export function mountAnalytics(app, db, { measurementId = '', runReport } = {}) {
  const candidate = measurementId.trim();
  const id = /^G-[A-Z0-9]{4,20}$/.test(candidate) ? candidate : null;
  let cached;
  let expiresAt = 0;
  let pending;
  app.get('/api/analytics/config', (_req, res) => res.json({ measurementId: id }));
  app.get('/api/admin/analytics', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const member = await getSessionUser(db, req);
    if (!member) return res.status(401).json({ message: '로그인이 필요해요.' });
    if (member.role !== 'ADMIN') return res.status(403).json({ message: '관리자만 보고서를 볼 수 있어요.' });
    if (!runReport) return res.json({ configured: false });

    try {
      if (Date.now() >= expiresAt) {
        pending ??= readGa4Report(runReport).then((report) => {
          cached = report;
          expiresAt = Date.now() + 5 * 60 * 1000;
        }).finally(() => { pending = null; });
        await pending;
      }
      return res.json({ configured: true, ...cached });
    } catch (error) {
      const status = error.response?.status ?? error.code ?? error.name;
      console.error('GA4 report failed:', status);
      return res.status(503).json({ message: status === 403
        ? 'GA4 보고서 읽기 권한 또는 Data API 활성화 상태를 확인해 주세요.'
        : 'GA4 보고서를 불러오지 못했어요. 서버의 GA4 설정을 확인해 주세요.' });
    }
  });
}
