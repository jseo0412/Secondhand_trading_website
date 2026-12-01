const list = document.querySelector('#favorites-list');
const message = document.querySelector('#favorites-message');
const numberFormat = new Intl.NumberFormat('ko-KR');
const statusNames = { selling: '판매 중', reserved: '예약 중', sold: '거래 완료' };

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
  const detailUrl = '/product.html?id=' + encodeURIComponent(String(product.product_id));

  const link = document.createElement('a');
  link.className = 'product-image-link';
  link.href = detailUrl;
  const imageUrl = safeImageUrl(product.image_url);
  if (imageUrl) {
    const image = document.createElement('img');
    image.src = imageUrl;
    image.alt = product.title;
    image.loading = 'lazy';
    link.append(image);
  } else {
    const placeholder = document.createElement('div');
    placeholder.className = 'product-placeholder';
    placeholder.textContent = '이미지 준비 중';
    link.append(placeholder);
  }

  const body = document.createElement('div');
  body.className = 'product-info';
  const category = document.createElement('p');
  category.className = 'product-category';
  category.textContent = product.category_name || '기타';

  const heading = document.createElement('h2');
  heading.className = 'favorite-title';
  const title = document.createElement('a');
  title.className = 'product-title-link';
  title.href = detailUrl;
  title.textContent = product.title;
  heading.append(title);

  const price = document.createElement('p');
  price.className = 'product-price';
  price.textContent = numberFormat.format(Number(product.price)) + '원';

  const meta = document.createElement('p');
  meta.className = 'product-meta';
  meta.textContent = [product.location_name, statusNames[product.status] || product.status]
    .filter(Boolean).join(' · ');

  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'favorite-button';
  remove.textContent = '찜 해제';
  remove.addEventListener('click', async () => {
    remove.disabled = true;
    try {
      const response = await fetch('/api/me/favorites/' + encodeURIComponent(product.product_id), {
        method: 'DELETE',
      });
      if (!response.ok) {
        const result = await response.json();
        throw new Error(result.message || '찜 해제에 실패했어요.');
      }
      card.remove();
      message.textContent = list.childElementCount ? '' : '찜한 상품이 없습니다.';
    } catch (error) {
      remove.disabled = false;
      message.textContent = error.message;
      message.dataset.error = 'true';
    }
  });

  body.append(category, heading, price, meta, remove);
  card.append(link, body);
  return card;
}

async function loadFavorites() {
  try {
    const response = await fetch('/api/me/favorites');
    const result = await response.json();
    if (response.status === 401) {
      message.replaceChildren();
      message.append(document.createTextNode('찜 목록은 로그인 후 볼 수 있어요. '));
      const login = document.createElement('a');
      login.href = '/';
      login.textContent = '로그인하기';
      message.append(login);
      return;
    }
    if (!response.ok) throw new Error(result.message || '찜 목록을 불러오지 못했어요.');

    message.dataset.error = 'false';
    if (!result.favorites.length) {
      message.textContent = '찜한 상품이 없습니다.';
      return;
    }
    message.textContent = '';
    for (const product of result.favorites) list.append(makeCard(product));
  } catch (error) {
    message.textContent = error.message;
    message.dataset.error = 'true';
  }
}

loadFavorites();