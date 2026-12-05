import { readFile } from 'node:fs/promises';
import { JWT } from 'google-auth-library';

const events = {
  product_search: '상품 검색',
  view_item: '상품 상세 조회',
  add_to_wishlist: '관심 상품 추가',
  product_listing_created: '상품 등록',
};
const pages = {
  '/market': '상품 목록', '/market/detail': '상품 상세', '/market/editor': '상품 등록·수정',
  '/market/map': '주변 매물 지도', '/account/login': '로그인', '/account/trades': '완료 거래',
  '/account/chat': '1:1 채팅',
};
const value = (row, index = 0) => Number(row?.metricValues?.[index]?.value) || 0;

function daysInReport(now, timeZone = 'UTC') {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    year: 'numeric', month: '2-digit', day: '2-digit', timeZone,
  }).formatToParts(now).map(({ type, value: part }) => [type, part]));
  return Array.from({ length: 30 }, (_, i) =>
    new Date(Date.UTC(+parts.year, +parts.month - 1, +parts.day - 30 + i)).toISOString().slice(0, 10));
}

export function createGa4Reporter({ propertyId, credentialsFile } = {}) {
  const id = propertyId?.trim();
  const file = credentialsFile?.trim();
  if (!/^[1-9]\d+$/.test(id ?? '') || !file) return null;
  let client;
  return async (requests) => {
    if (!client) {
      const credential = JSON.parse(await readFile(file, 'utf8'));
      if (credential.type !== 'service_account' || !credential.client_email || !credential.private_key) {
        throw new Error('Invalid GA4 service account file');
      }
      client = new JWT({
        email: credential.client_email, key: credential.private_key,
        scopes: ['https://www.googleapis.com/auth/analytics.readonly'],
      });
    }
    const { data } = await client.request({
      url: `https://analyticsdata.googleapis.com/v1beta/properties/${id}:batchRunReports`,
      method: 'POST', data: { requests }, timeout: 10000,
    });
    return data.reports;
  };
}

export async function readGa4Report(run, now = new Date()) {
  const dateRanges = [{ startDate: '30daysAgo', endDate: 'yesterday' }];
  const metrics = (...names) => names.map((name) => ({ name }));
  const filtered = (dimension, names) => ({
    dimensions: [{ name: dimension }],
    dimensionFilter: { filter: { fieldName: dimension, inListFilter: { values: Object.keys(names) } } },
  });
  const reports = await run([
    { dateRanges, metrics: metrics('activeUsers', 'sessions', 'screenPageViews') },
    { dateRanges, dimensions: [{ name: 'date' }], metrics: metrics('sessions', 'screenPageViews') },
    { dateRanges, ...filtered('pagePath', pages), metrics: metrics('screenPageViews') },
    { dateRanges, ...filtered('eventName', events), metrics: metrics('eventCount') },
  ]);
  if (!Array.isArray(reports) || reports.length !== 4) throw new Error('Incomplete GA4 report');
  const [total, daily, byPage, byEvent] = reports;
  const dates = daysInReport(now, daily.metadata?.timeZone);
  const rowsByDay = new Map((daily.rows ?? []).map((row) => [row.dimensionValues?.[0]?.value, row]));
  const labeled = (report, labels) => {
    const counts = new Map((report.rows ?? []).map((row) => [row.dimensionValues?.[0]?.value, value(row)]));
    return Object.entries(labels).map(([key, label]) => ({ label, count: counts.get(key) ?? 0 }));
  };
  const first = total.rows?.[0];
  return {
    period: { start: dates[0], end: dates.at(-1) },
    totals: { activeUsers: value(first), sessions: value(first, 1), views: value(first, 2) },
    daily: dates.map((date) => {
      const row = rowsByDay.get(date.replaceAll('-', ''));
      return { date, sessions: value(row), views: value(row, 1) };
    }),
    pages: labeled(byPage, pages).sort((a, b) => b.count - a.count),
    events: labeled(byEvent, events),
    thresholded: reports.some((report) => report.metadata?.subjectToThresholding === true),
  };
}
