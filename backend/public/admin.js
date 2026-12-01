const message = document.querySelector('#admin-message');
const counts = document.querySelector('#admin-counts');
const products = document.querySelector('#admin-products');
const numberFormat = new Intl.NumberFormat('ko-KR');
const statusNames = { selling: '판매 중', reserved: '예약 중', sold: '거래 완료', hidden: '숨김' };

function setMessage(text, error = false) {
  message.textContent = text;
  message.dataset.error = String(error);
}

function addCount(label, value) {
  const item = document.createElement('div');
  item.className = 'status-summary-item';
  const number = document.createElement('strong');
  number.textContent = numberFormat.format(value || 0);
  const caption = document.createElement('span');
  caption.textContent = label;
  item.append(number, caption);
  counts.append(item);
}

async function loadSummary() {
  const response = await fetch('/api/admin/summary');
  const result = await response.json();
  if (response.status === 401) throw new Error('로그인이 필요합니다. 먼저 로그인한 뒤 다시 열어 주세요.');
  if (response.status === 403) throw new Error('관리자 권한이 있는 계정으로 로그인해야 합니다.');
  if (!response.ok) throw new Error(result.message || '관리자 정보를 불러오지 못했어요.');

  addCount('전체 회원', result.users.total);
  addCount('활성 회원', result.users.active);
  for (const [status, label] of Object.entries(statusNames)) addCount(label, result.products[status]);

  if (!result.recentProducts.length) {
    setMessage('아직 등록된 상품이 없습니다.');
    return;
  }
  products.replaceChildren();
  for (const product of result.recentProducts) {
    const row = document.createElement('article');
    row.className = 'my-product-card';
    const title = document.createElement('a');
    title.className = 'product-title-link';
    title.href = '/product.html?id=' + encodeURIComponent(String(product.product_id));
    title.textContent = product.title;
    const details = document.createElement('p');
    details.className = 'product-meta';
    details.textContent = [product.category_name, product.seller_nickname,
      numberFormat.format(Number(product.price)) + '원', statusNames[product.status] || product.status]
      .filter(Boolean).join(' · ');
    row.append(title, details);
    products.append(row);
  }
  setMessage('최근 상품 20개까지 보여줍니다.');
}

loadSummary().catch((error) => setMessage(error.message, true));
