import { api } from './site-api.js';
import { showSellerReputation } from './product-extras.js';

const el = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const id = params.get('id') ?? '';
const from = params.get('from');
const endpoint = '/api/sellers/' + encodeURIComponent(id) + '/profile';
const number = new Intl.NumberFormat('ko-KR');
const status = el('profile-status');
if (/^[1-9]\d{0,19}$/.test(from ?? '')) {
  const back = el('profile-back');
  back.href = '/?product=' + encodeURIComponent(from);
  back.textContent = '← 상품 상세';
}

function append(parent, tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  parent.append(node);
  return node;
}

function productRow(list, item) {
  const link = append(append(list, 'li'), 'a');
  link.href = '/?product=' + encodeURIComponent(item.id);
  const photo = append(link, 'div', '사진 없음', 'profile-photo muted');
  if (item.photo) {
    try {
      const url = new URL(item.photo, location.origin);
      if (url.origin === location.origin || url.protocol === 'https:') {
        const img = document.createElement('img');
        img.alt = '';
        img.loading = 'lazy';
        img.addEventListener('error', () => { photo.textContent = '사진 없음'; }, { once: true });
        img.src = url.href;
        photo.replaceChildren(img);
      }
    } catch { /* Leave the placeholder if the image URL is invalid. */ }
  }
  append(link, 'strong', item.title);
  append(link, 'small', number.format(item.price) + '원');
}

function reviewRow(list, item) {
  const row = append(list, 'li');
  append(row, 'strong', '★ ' + item.rating + '점');
  const date = new Date(item.createdAt);
  if (!Number.isNaN(date.getTime())) {
    const label = append(row, 'time', date.toLocaleDateString('ko-KR'), 'muted');
    label.dateTime = date.toISOString();
  }
  append(row, 'p', item.content);
}

function showList(section, page, render) {
  const list = el('profile-' + section);
  const button = el('profile-more-' + section);
  let next = page.nextBefore;
  const renderPage = (data) => {
    for (const item of data.items) render(list, item);
    next = data.nextBefore;
    button.hidden = !next;
    el('profile-no-' + section).hidden = Boolean(list.childElementCount);
  };
  renderPage(page);
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      renderPage(await api(endpoint + '?section=' + section + '&before=' + encodeURIComponent(next)));
      status.textContent = '';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
}

async function showProfile() {
  if (!/^[1-9]\d{0,19}$/.test(id)) throw new Error('판매자를 찾을 수 없어요.');
  const data = await api(endpoint);
  document.title = data.nickname + ' · 중고거래';
  el('profile-initial').textContent = [...data.nickname][0] ?? '';
  el('profile-nickname').textContent = data.nickname;
  el('profile-trades').textContent = number.format(data.completedTrades) + '건';
  el('profile-average').textContent = data.averageRating == null ? '—' : data.averageRating.toFixed(1) + '점';
  el('profile-review-count').textContent = number.format(data.reviewCount) + '개';
  el('profile-selling-count').textContent = number.format(data.sellingCount) + '개';
  showList('products', data.products, productRow);
  showList('reviews', data.reviews, reviewRow);
  el('seller-profile').hidden = false;
  const viewer = await api('/api/me').catch(() => null);
  await showSellerReputation(id, Boolean(viewer), { publicOnly: true });
}

showProfile().catch((error) => { status.textContent = error.message; });
