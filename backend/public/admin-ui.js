const status = document.getElementById('admin-status');

function stat(label, value) {
  const card = document.createElement('section');
  card.className = 'member-panel';
  const heading = document.createElement('h3'); heading.textContent = label;
  const number = document.createElement('p'); number.className = 'review-average'; number.textContent = Number(value).toLocaleString('ko-KR');
  card.append(heading, number);
  document.getElementById('admin-stats').append(card);
}

try {
  const summary = await fetch('/api/admin/summary');
  const data = await summary.json();
  if (!summary.ok) throw new Error(data.message || '관리자만 볼 수 있어요.');
  document.getElementById('admin-summary').hidden = false;
  stat('전체 회원', data.users.total);
  stat('활성 회원', data.users.active);
  stat('판매 중 상품', data.products.selling ?? 0);
  stat('예약 중 상품', data.products.reserved ?? 0);
  stat('거래 완료 상품', data.products.sold ?? 0);
  stat('완료된 거래', data.completedTrades);
  const products = document.getElementById('admin-products');
  for (const item of data.recentProducts) {
    const row = document.createElement('li'); row.className = 'admin-product';
    const link = document.createElement('a'); link.href = '/?product=' + encodeURIComponent(item.productId); link.textContent = item.title;
    const detail = document.createElement('p'); detail.className = 'muted';
    detail.textContent = `${item.seller} · ${item.category} · ${item.price.toLocaleString('ko-KR')}원 · ${item.status}`;
    row.append(link, detail); products.append(row);
  }
  if (!data.recentProducts.length) products.textContent = '등록된 상품이 아직 없어요.';
} catch (error) {
  status.textContent = error.message || '관리자 현황을 열 수 없어요.';
}

try {
  const response = await fetch('/api/admin/analytics');
  const data = await response.json();
  if (!response.ok) throw new Error(data.message);
  document.getElementById('analytics-panel').hidden = false;
  if (data.reportUrl) {
    const report = document.getElementById('analytics-report');
    report.href = data.reportUrl;
    report.hidden = false;
  }
  if (!data.configured || !data.reportUrl) status.textContent = 'GA4 측정 ID와 보고서 링크 설정을 확인해 주세요.';
} catch (error) {
  status.textContent = error.message || '서비스 이용 현황을 열 수 없어요.';
}
