import { api } from './site-api.js';

const el = (id) => document.getElementById(id);
const number = new Intl.NumberFormat('ko-KR');

function add(parent, tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  parent.append(node);
  return node;
}

function stat(parent, label, value) {
  const card = add(parent, 'section', undefined, 'member-panel');
  add(card, 'h3', label);
  add(card, 'p', number.format(value), 'review-average');
}

function table(parent, headers, rows) {
  const wrap = add(parent, 'div', undefined, 'admin-table-wrap');
  const grid = add(wrap, 'table', undefined, 'admin-table');
  const top = add(add(grid, 'thead'), 'tr');
  for (const header of headers) add(top, 'th', header).scope = 'col';
  const body = add(grid, 'tbody');
  for (const [label, ...values] of rows) {
    const row = add(body, 'tr');
    add(row, 'th', label).scope = 'row';
    for (const n of values) add(row, 'td', number.format(n));
  }
}

function bars(parent, rows, unit) {
  const max = Math.max(1, ...rows.map(({ count }) => count));
  const list = add(parent, 'ul', undefined, 'admin-bars');
  for (const { label, count } of rows) {
    const row = add(list, 'li');
    add(row, 'span', label);
    const progress = add(row, 'progress');
    progress.max = max;
    progress.value = count;
    progress.setAttribute('aria-hidden', 'true');
    add(row, 'strong', number.format(count) + unit);
  }
}

function svg(parent, tag, attrs, text) {
  const child = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) child.setAttribute(key, value);
  if (text !== undefined) child.textContent = text;
  parent.append(child);
  return child;
}

function plot(parent, dateLabel, rows, keys, series) {
  const graph = add(parent, 'figure', undefined, 'admin-graph');
  const legend = add(graph, 'ul', undefined, 'admin-chart-legend');
  for (const { label, color } of series) {
    const item = add(legend, 'li');
    add(item, 'span').style.backgroundColor = color;
    item.append(label);
  }
  const chart = svg(add(graph, 'div', undefined, 'admin-graph-frame'), 'svg', {
    viewBox: '0 0 560 208', 'aria-hidden': 'true',
  });
  const left = 52, right = 540, top = 15, bottom = 177;
  const tick = Math.max(1, Math.ceil(Math.max(...rows.flatMap((row) => keys.map((key) => row[key]))) / 4));
  const x = (index) => left + index * (right - left) / Math.max(rows.length - 1, 1);
  const y = (point) => bottom - point * (bottom - top) / (tick * 4);
  for (let i = 0; i <= 4; i++) {
    const position = y(tick * i);
    svg(chart, 'line', { x1: left, y1: position, x2: right, y2: position, stroke: '#e2e8e1' });
    svg(chart, 'text', { x: left - 7, y: position + 4, 'text-anchor': 'end' }, number.format(tick * i));
  }
  for (const [index, row] of rows.entries()) {
    const last = index === rows.length - 1;
    if (rows.length > 7 && !last && (index % 7 || rows.length - index < 4)) continue;
    svg(chart, 'text', { x: x(index), y: 198, 'text-anchor': last ? 'end' : index ? 'middle' : 'start' }, row.label);
  }
  for (const [index, key] of keys.entries()) {
    const { color, dash } = series[index];
    const points = rows.map((row, i) => `${x(i)},${y(row[key])}`).join(' ');
    svg(chart, 'polyline', {
      points, fill: 'none', stroke: color, 'stroke-width': 2.5, 'stroke-linecap': 'round',
      'stroke-linejoin': 'round', ...(dash ? { 'stroke-dasharray': dash } : {}),
    });
    if (rows.length <= 7) {
      rows.forEach((row, i) => svg(chart, 'circle', { cx: x(i), cy: y(row[key]), r: 3, fill: color }));
    }
  }
  const values = add(graph, 'details', undefined, 'admin-chart-values');
  add(values, 'summary', '수치 보기');
  table(values, [dateLabel, ...series.map(({ label }) => label)], rows.map((row) => [row.date, ...keys.map((key) => row[key])]));
}

async function showSummary() {
  const data = await api('/api/admin/summary');
  const stats = el('admin-stats');
  stat(stats, '전체 회원', data.users.total);
  stat(stats, '활성 회원', data.users.active);
  stat(stats, '판매 중 상품', data.products.selling ?? 0);
  stat(stats, '예약 중 상품', data.products.reserved ?? 0);
  stat(stats, '거래 완료 상품', data.products.sold ?? 0);
  stat(stats, '완료된 거래', data.completedTrades);
  const products = el('admin-products');
  for (const item of data.recentProducts) {
    const row = add(products, 'li', undefined, 'admin-product');
    add(row, 'a', item.title).href = '/?product=' + encodeURIComponent(item.productId);
    add(row, 'p', `${item.seller} · ${item.category} · ${number.format(item.price)}원 · ${item.status}`, 'muted');
  }
  if (!data.recentProducts.length) products.textContent = '등록된 상품이 아직 없어요.';
  el('admin-summary').hidden = false;
  el('admin-recent').hidden = false;
}

async function showCharts() {
  const { months, ratings } = await api('/api/admin/charts');
  el('admin-charts').hidden = false;
  plot(el('activity-chart'), '월', months.map((point) => ({ ...point, date: point.month, label: Number(point.month.slice(5)) + '월' })),
    ['signups', 'withdrawals', 'trades'], [
      { label: '가입', color: '#35654d' }, { label: '탈퇴', color: '#9a4e37', dash: '7 4' },
      { label: '거래 완료', color: '#2d5c8b', dash: '2 4' },
    ]);
  const ratingsNode = el('rating-chart');
  if (!ratings.some(({ count }) => count)) add(ratingsNode, 'p', '등록된 리뷰가 아직 없어요.', 'muted');
  bars(ratingsNode, ratings.map(({ rating, count }) => ({ label: rating + '점', count })), '건');
}

async function showAnalytics() {
  const data = await api('/api/admin/analytics');
  el('analytics-panel').hidden = false;
  const status = el('analytics-status');
  if (!data.configured) {
    status.textContent = 'GA4 보고서 연결 설정이 필요해요.';
    return;
  }
  el('analytics-report').hidden = false;
  const messages = [data.period.start + ' ~ ' + data.period.end];
  if (!Object.values(data.totals).some(Boolean)) messages.push('이 기간에 집계된 방문 데이터가 없어요.');
  if (data.thresholded) messages.push('Google에서 일부 소량의 데이터를 숨겼을 수 있어요.');
  status.textContent = messages.join(' · ');
  const totals = el('analytics-totals');
  stat(totals, '활성 사용자', data.totals.activeUsers);
  stat(totals, '방문 세션', data.totals.sessions);
  stat(totals, '페이지 조회', data.totals.views);
  plot(el('analytics-trend'), '날짜', data.daily.map((row) => ({ ...row, label: row.date.slice(5).replace('-', '/') })),
    ['sessions', 'views'], [{ label: '방문 세션', color: '#35654d' }, { label: '페이지 조회', color: '#2d5c8b', dash: '7 4' }]);
  table(el('analytics-pages'), ['화면', '조회수'], data.pages.map(({ label, count }) => [label, count]));
  bars(el('analytics-events'), data.events, '건');
}

showSummary().catch((error) => { el('admin-status').textContent = error.message; });
for (const [load, panel, status] of [
  [showCharts, 'admin-charts', 'chart-status'], [showAnalytics, 'analytics-panel', 'analytics-status'],
]) {
  load().catch((error) => {
    if (error.status === 401 || error.status === 403) return;
    el(panel).hidden = false;
    el(status).textContent = error.message;
  });
}
