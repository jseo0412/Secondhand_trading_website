const form = document.querySelector('#search-form');
const categorySelect = form.elements.namedItem('category');
const productList = document.querySelector('#product-list');
const message = document.querySelector('#message');
const resultCount = document.querySelector('#result-count');
const numberFormat = new Intl.NumberFormat('ko-KR');

const statusNames = {
  selling: '판매 중',
  reserved: '예약 중',
  sold: '거래 완료',
};
const conditionNames = {
  new: '새 상품',
  like_new: '거의 새것',
  good: '사용감 적음',
  fair: '사용감 있음',
};

function showMessage(text = '', isError = false) {
  message.textContent = text;
  message.dataset.error = String(isError);
}

function setFormFromUrl() {
  const params = new URLSearchParams(location.search);
  for (const name of ['q', 'category', 'region', 'minPrice', 'maxPrice', 'condition', 'status']) {
    const value = params.get(name);
    const field = form.elements.namedItem(name);
    if (value !== null && field) field.value = value;
  }
}

async function loadCategories() {
  const response = await fetch('/api/categories');
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || '카테고리를 불러오지 못했어요.');

  const selected = new URLSearchParams(location.search).get('category') || '';
  for (const category of result.categories) {
    const option = document.createElement('option');
    option.value = String(category.id);
    option.textContent = category.name;
    categorySelect.append(option);
  }
  categorySelect.value = selected;
}

function safeImageUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  try {
    const url = new URL(value, location.origin);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
  } catch {
    return '';
  }
}

function makeCard(product) {
  const card = document.createElement('article');
  card.className = 'product-card';

  const imageUrl = safeImageUrl(product.image_url);
  if (imageUrl) {
    const image = document.createElement('img');
    image.src = imageUrl;
    image.alt = product.title;
    image.loading = 'lazy';
    card.append(image);
  } else {
    const placeholder = document.createElement('div');
    placeholder.className = 'product-placeholder';
    placeholder.textContent = '이미지 준비 중';
    card.append(placeholder);
  }

  const body = document.createElement('div');
  body.className = 'product-info';
  const category = document.createElement('p');
  category.className = 'product-category';
  category.textContent = product.category_name || '기타';

  const title = document.createElement('h3');
  title.textContent = product.title;

  const price = document.createElement('p');
  price.className = 'product-price';
  price.textContent = numberFormat.format(Number(product.price)) + '원';

  const meta = document.createElement('p');
  meta.className = 'product-meta';
  const condition = conditionNames[product.product_condition] || '상품 상태 미입력';
  const status = statusNames[product.status] || product.status;
  meta.textContent = [condition, product.location_name, status].filter(Boolean).join(' · ');

  body.append(category, title, price, meta);
  card.append(body);
  return card;
}

async function loadProducts(params) {
  productList.replaceChildren();
  resultCount.textContent = '';
  showMessage('상품을 불러오는 중이에요.');

  try {
    const response = await fetch('/api/products?' + params.toString());
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || '상품을 불러오지 못했어요.');

    showMessage();
    resultCount.textContent = '총 ' + numberFormat.format(result.total) + '개';
    if (result.products.length === 0) {
      showMessage('조건에 맞는 상품이 없습니다.');
      return;
    }
    for (const product of result.products) productList.append(makeCard(product));
    if (result.total > result.limit) {
      showMessage('최신 상품 ' + numberFormat.format(result.limit) + '개만 표시하고 있어요.');
    }
  } catch (error) {
    showMessage(error.message, true);
  }
}

function currentParams() {
  const params = new URLSearchParams();
  for (const [name, rawValue] of new FormData(form)) {
    const value = String(rawValue).trim();
    if (value) params.set(name, value);
  }
  return params;
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const params = currentParams();
  const query = params.toString();
  history.replaceState(null, '', query ? location.pathname + '?' + query : location.pathname);
  loadProducts(params);
});

form.addEventListener('reset', () => {
  setTimeout(() => {
    form.elements.namedItem('condition').value = 'all';
    form.elements.namedItem('status').value = 'selling';
    history.replaceState(null, '', location.pathname);
    loadProducts(new URLSearchParams());
  });
});

(async () => {
  try {
    await loadCategories();
    setFormFromUrl();
    await loadProducts(currentParams());
  } catch (error) {
    showMessage(error.message, true);
  }
})();