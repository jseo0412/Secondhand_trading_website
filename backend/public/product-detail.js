const message = document.querySelector('#detail-message');
const detail = document.querySelector('#product-detail');
const gallery = document.querySelector('#detail-gallery');
const favoriteButton = document.querySelector('#favorite-button');
const loginNote = document.querySelector('#login-note');
const numberFormat = new Intl.NumberFormat('ko-KR');
const statusNames = { selling: '판매 중', reserved: '예약 중', sold: '거래 완료' };
const conditionNames = { new: '새 상품', like_new: '거의 새것', good: '사용감 적음', fair: '사용감 있음' };

function safeImageUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  try {
    const url = new URL(value, location.origin);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
  } catch {
    return '';
  }
}

function setMessage(text, isError = false) {
  message.textContent = text;
  message.dataset.error = String(isError);
  message.hidden = !text;
}

async function updateFavoriteState(productId) {
  const response = await fetch('/api/me/favorites');
  if (response.status === 401) {
    favoriteButton.disabled = true;
    loginNote.hidden = false;
    return;
  }
  const result = await response.json();
  if (!response.ok) {
    favoriteButton.disabled = true;
    setMessage(result.message || '찜 상태를 확인하지 못했어요.', true);
    return;
  }
  const isFavorite = result.favorites.some((item) => String(item.product_id) === String(productId));
  favoriteButton.disabled = false;
  favoriteButton.setAttribute('aria-pressed', String(isFavorite));
  favoriteButton.textContent = isFavorite ? '♥ 찜한 상품' : '♡ 찜하기';
  favoriteButton.dataset.favorite = String(isFavorite);
}

async function loadDetail() {
  const productId = new URLSearchParams(location.search).get('id');
  if (!productId || !/^\d{1,20}$/.test(productId)) {
    setMessage('상품 번호가 올바르지 않습니다.', true);
    return;
  }

  try {
    const response = await fetch('/api/products/' + encodeURIComponent(productId));
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || '상품을 불러오지 못했어요.');

    const product = result.product;
    document.title = product.title + ' | 중고거래';
    document.querySelector('#detail-category').textContent = product.category_name || '기타';
    document.querySelector('#detail-title').textContent = product.title;
    document.querySelector('#detail-price').textContent = numberFormat.format(Number(product.price)) + '원';
    document.querySelector('#detail-meta').textContent =
      [conditionNames[product.product_condition] || '', statusNames[product.status] || product.status]
        .filter(Boolean).join(' · ');
    document.querySelector('#detail-seller').textContent = product.seller_nickname;
    document.querySelector('#detail-location').textContent = product.location_name;
    document.querySelector('#detail-description').textContent = product.description;

    const images = Array.isArray(product.images) ? product.images : [];
    if (!images.length) {
      const placeholder = document.createElement('div');
      placeholder.className = 'product-placeholder detail-placeholder';
      placeholder.textContent = '등록된 사진이 없습니다.';
      gallery.append(placeholder);
    } else {
      for (const item of images) {
        const src = safeImageUrl(item.image_url);
        if (!src) continue;
        const image = document.createElement('img');
        image.src = src;
        image.alt = product.title;
        gallery.append(image);
      }
      if (!gallery.childElementCount) {
        const placeholder = document.createElement('div');
        placeholder.className = 'product-placeholder detail-placeholder';
        placeholder.textContent = '사진을 표시할 수 없습니다.';
        gallery.append(placeholder);
      }
    }

    detail.hidden = false;
    setMessage('');
    await updateFavoriteState(productId);
    favoriteButton.addEventListener('click', async () => {
      const isFavorite = favoriteButton.dataset.favorite === 'true';
      favoriteButton.disabled = true;
      try {
        const changed = await fetch('/api/me/favorites/' + encodeURIComponent(productId), {
          method: isFavorite ? 'DELETE' : 'PUT',
        });
        if (changed.status === 401) {
          loginNote.hidden = false;
          return;
        }
        if (!changed.ok) {
          const failure = await changed.json();
          throw new Error(failure.message || '찜 상태를 바꾸지 못했어요.');
        }
        favoriteButton.dataset.favorite = String(!isFavorite);
        favoriteButton.setAttribute('aria-pressed', String(!isFavorite));
        favoriteButton.textContent = isFavorite ? '♡ 찜하기' : '♥ 찜한 상품';
        setMessage(isFavorite ? '찜 목록에서 뺐어요.' : '찜 목록에 추가했어요.');
      } catch (error) {
        setMessage(error.message, true);
      } finally {
        favoriteButton.disabled = false;
      }
    });
  } catch (error) {
    setMessage(error.message, true);
  }
}

loadDetail();