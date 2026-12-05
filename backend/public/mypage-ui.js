import { api, writeHeaders } from './site-api.js';

const $ = (id) => document.getElementById(id);
const won = new Intl.NumberFormat('ko-KR');
const statusNames = { selling: '판매 중', reserved: '예약 중', sold: '거래 완료', hidden: '숨김' };

function text(parent, tag, value, className) {
  const node = document.createElement(tag);
  node.textContent = value ?? '';
  if (className) node.className = className;
  parent.append(node);
  return node;
}

function productLink(id) { return '/?product=' + encodeURIComponent(id); }

function renderProduct(product) {
  const li = document.createElement('li');
  li.className = 'member-product';
  const head = text(li, 'div', '', 'member-product-head');
  const title = text(head, 'a', product.title, 'member-product-title');
  title.href = productLink(product.productId);
  text(head, 'strong', won.format(product.price) + '원');
  const details = text(li, 'p', [product.category, product.locationName, statusNames[product.status]].filter(Boolean).join(' · '), 'muted');
  if (product.status !== 'sold') {
    const controls = text(li, 'div', '', 'member-product-controls');
    const label = text(controls, 'label', '판매 상태');
    const select = document.createElement('select');
    for (const value of ['selling', 'reserved', 'hidden']) {
      const option = text(select, 'option', statusNames[value]);
      option.value = value;
      option.selected = product.status === value;
    }
    label.append(select);
    const button = text(controls, 'button', '상태 저장', 'secondary');
    button.type = 'button';
    const message = text(li, 'p', '', 'message');
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        await api('/api/me/products/' + encodeURIComponent(product.productId) + '/status', {
          method: 'PATCH', headers: { ...writeHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: select.value }),
        });
        product.status = select.value;
        message.textContent = '상품 상태를 변경했어요.';
        details.textContent = [product.category, product.locationName, statusNames[product.status]].filter(Boolean).join(' · ');
      } catch (error) { message.textContent = error.message; }
      finally { button.disabled = false; }
    });
  }
  return li;
}

function renderFavorite(product) {
  const li = document.createElement('li');
  li.className = 'favorite-item';
  const head = text(li, 'div', '', 'favorite-head');
  const title = text(head, 'a', product.title, 'favorite-title');
  title.href = productLink(product.productId);
  text(head, 'strong', won.format(product.price) + '원');
  text(li, 'p', [product.category, product.locationName, statusNames[product.status]].filter(Boolean).join(' · '), 'muted');
  const button = text(li, 'button', '찜 취소', 'secondary');
  button.type = 'button';
  button.addEventListener('click', async () => {
    button.disabled = true;
    try { await api('/api/me/favorites/' + encodeURIComponent(product.productId), { method: 'DELETE', headers: writeHeaders }); li.remove(); }
    catch (error) { $('favorites-status').textContent = error.message; button.disabled = false; }
  });
  return li;
}

async function initialize() {
  try {
    const data = await api('/api/me/dashboard');
    $('mypage-content').hidden = false;
    $('mypage-status').textContent = '';
    $('member-greeting').textContent = `${data.member.nickname}님, 안녕하세요.`;
    $('product-stats').replaceChildren();
    for (const [key, label] of [['selling', '판매 중'], ['reserved', '예약 중'], ['sold', '거래 완료'], ['hidden', '숨김']]) {
      const row = text($('product-stats'), 'p', '', 'member-stat');
      text(row, 'span', label); text(row, 'strong', String(data.productCounts[key] ?? 0));
    }
    $('trade-stats').replaceChildren();
    for (const [label, value] of [['전체 거래', data.trades.total], ['판매', data.trades.sales], ['구매', data.trades.purchases]]) {
      const row = text($('trade-stats'), 'p', '', 'member-stat'); text(row, 'span', label); text(row, 'strong', String(value));
    }
    $('review-average').textContent = data.reviews.total ? `★ ${data.reviews.average} / 5` : '아직 리뷰가 없어요.';
    $('review-count').textContent = `리뷰 ${data.reviews.total}개`;
    $('review-distribution').replaceChildren();
    for (const rating of [5, 4, 3, 2, 1]) {
      const count = data.reviews.distribution[rating] ?? 0;
      const row = text($('review-distribution'), 'div', '', 'rating-row');
      text(row, 'span', `${rating}점`);
      const track = text(row, 'div', '', 'rating-track');
      const fill = text(track, 'div', '', 'rating-fill');
      fill.style.width = `${data.reviews.total ? (count / data.reviews.total) * 100 : 0}%`;
      text(row, 'span', String(count));
    }
    $('member-location').textContent = data.location?.regionName
      ? `${data.location.regionName} (인증됨)` : '아직 인증된 동네가 없어요.';
    $('my-products').replaceChildren(...data.products.map(renderProduct));
    $('my-products-status').textContent = data.products.length ? '' : '등록한 상품이 아직 없어요.';
    $('my-reviews').replaceChildren(...data.reviews.recent.map((review) => {
      const li = document.createElement('li'); li.className = 'review-item';
      text(li, 'strong', `★ ${review.rating} · ${review.author}님 · ${review.productTitle}`);
      text(li, 'p', review.content); return li;
    }));
    $('favorite-count').textContent = `(${data.favoriteCount})`;
    const favorites = await api('/api/me/favorites');
    $('favorites').replaceChildren(...favorites.items.map(renderFavorite));
    $('favorite-count').textContent = `(${favorites.items.length})`;
    $('favorites-status').textContent = favorites.items.length ? '' : '찜한 상품이 아직 없어요.';
  } catch (error) {
    $('mypage-status').textContent = error.status === 401 ? '로그인 후 이용할 수 있어요.' : error.message;
    if (error.status === 401) {
      const link = text($('mypage-status'), 'a', ' 로그인하기');
      link.href = '/login.html?next=%2Fmypage.html';
    }
  }
}

initialize();
