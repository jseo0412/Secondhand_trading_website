const title = document.querySelector('#mypage-title');
const summary = document.querySelector('#status-summary');
const message = document.querySelector('#mypage-message');
const products = document.querySelector('#my-products');
const numberFormat = new Intl.NumberFormat('ko-KR');

const statuses = [
  ['selling', '판매 중'],
  ['reserved', '예약 중'],
  ['sold', '거래 완료'],
  ['hidden', '숨김'],
];

function setMessage(text, isError = false) {
  message.textContent = text;
  message.dataset.error = String(isError);
}

function renderSummary(counts) {
  summary.replaceChildren();
  for (const [status, label] of statuses) {
    const item = document.createElement('div');
    item.className = 'status-summary-item';
    const value = document.createElement('strong');
    value.textContent = numberFormat.format(counts[status] || 0);
    const caption = document.createElement('span');
    caption.textContent = label;
    item.append(value, caption);
    summary.append(item);
  }
}

function renderProduct(product) {
  const card = document.createElement('article');
  card.className = 'my-product-card';

  const info = document.createElement('div');
  info.className = 'my-product-info';
  const titleLink = document.createElement('a');
  titleLink.href = '/product.html?id=' + encodeURIComponent(String(product.product_id));
  titleLink.className = 'product-title-link';
  titleLink.textContent = product.title;

  const category = document.createElement('p');
  category.className = 'product-category';
  category.textContent = product.category_name || '기타';

  const price = document.createElement('p');
  price.className = 'product-price';
  price.textContent = numberFormat.format(Number(product.price)) + '원';

  const location = document.createElement('p');
  location.className = 'product-meta';
  location.textContent = product.location_name || '';

  info.append(titleLink, category, price, location);

  const form = document.createElement('form');
  form.className = 'status-form';
  const label = document.createElement('label');
  label.textContent = '거래 상태';
  const select = document.createElement('select');
  select.name = 'status';
  for (const [value, text] of statuses) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = text;
    select.append(option);
  }
  select.value = product.status;
  const save = document.createElement('button');
  save.type = 'submit';
  save.className = 'search-button';
  save.textContent = '상태 저장';
  label.append(select);
  form.append(label, save);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    save.disabled = true;
    try {
      const response = await fetch('/api/me/products/' + encodeURIComponent(String(product.product_id)) + '/status', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: select.value }),
      });
      if (!response.ok) {
        const result = await response.json();
        throw new Error(result.message || '상태를 변경하지 못했어요.');
      }
      setMessage('상품 상태를 저장했어요.');
      await loadMyProducts();
    } catch (error) {
      setMessage(error.message, true);
    } finally {
      save.disabled = false;
    }
  });

  card.append(info, form);
  return card;
}

async function loadMyProducts() {
  const response = await fetch('/api/me/products');
  const result = await response.json();
  if (response.status === 401) {
    products.replaceChildren();
    summary.replaceChildren();
    setMessage('마이페이지는 로그인 후 이용할 수 있어요. ');
    const login = document.createElement('a');
    login.href = '/';
    login.textContent = '로그인하기';
    message.append(login);
    return;
  }
  if (!response.ok) throw new Error(result.message || '내 상품을 불러오지 못했어요.');

  setMessage('');
  title.textContent = '마이페이지';
  renderSummary(result.counts);
  products.replaceChildren();
  if (!result.products.length) {
    setMessage('아직 등록한 상품이 없습니다.');
    return;
  }
  for (const product of result.products) products.append(renderProduct(product));
}

loadMyProducts().catch((error) => setMessage(error.message, true));