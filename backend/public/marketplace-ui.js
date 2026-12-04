import { api, sendJson, writeHeaders } from './site-api.js';
import { maxProductImages, maxProductImageBytes, maxProductImageMB } from './photo-limits.js';
import { trackProductCreated, trackProductDetail, trackProductSearch, trackWishlistAdded } from './analytics.js';
import { mountTradeCompletion, showSellerReputation } from './product-extras.js';

const el = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const won = new Intl.NumberFormat('ko-KR');
const statusLabel = { FOR_SALE: '판매중', RESERVED: '예약중', SOLD: '판매완료' };
const pictureTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
const priceText = (price) => won.format(price) + '원';
const productLink = (id) => '/?product=' + encodeURIComponent(id);
const loginLink = (next) => '/login.html?next=' + encodeURIComponent(next);

function block(id, text) {
  el(id).textContent = text;
  el(id).hidden = false;
}

function imageElement(url, alt) {
  const image = document.createElement('img');
  image.alt = alt;
  try {
    const source = new URL(url, location.origin);
    if (source.origin === location.origin || ['https:', 'blob:'].includes(source.protocol)) image.src = source.href;
  } catch {}
  return image;
}

function categoryPath(category) {
  const query = new URLSearchParams(params);
  query.delete('before');
  if (category) query.set('category', category);
  else query.delete('category');
  return '/' + (query.size ? '?' + query : '');
}

function appendText(element, tag, text, className) {
  const child = document.createElement(tag);
  child.textContent = text;
  if (className) child.className = className;
  element.append(child);
  return child;
}

async function openCatalog(viewer) {
  const category = params.get('category') ?? '';
  el('catalog').hidden = false;
  el('new-listing').href = viewer ? '/?new=1' : loginLink('/?new=1');
  const { items: categories } = await api('/api/categories').catch(() => {
    block('page-message', '카테고리를 불러오지 못했어요. 상품 목록에서 계속 둘러볼 수 있어요.');
    return { items: [] };
  });
  const menu = el('categories');
  for (const name of new Set(['', ...categories, category])) {
    const link = appendText(menu, 'a', name || '전체');
    link.href = categoryPath(name);
    if (name === category) link.setAttribute('aria-current', 'true');
  }

  const filterForm = el('product-filters');
  for (const name of ['q', 'region', 'minPrice', 'maxPrice', 'status']) {
    const field = filterForm.elements.namedItem(name);
    if (field && params.has(name)) field.value = params.get(name);
  }
  filterForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const query = new URLSearchParams();
    if (category) query.set('category', category);
    for (const name of ['q', 'region', 'minPrice', 'maxPrice', 'status']) {
      const value = filterForm.elements.namedItem(name).value.trim();
      if (value && value !== 'all') query.set(name, value);
    }
    location.assign('/' + (query.size ? '?' + query : ''));
  });

  let nextBefore;
  let trackedSearch = false;
  const more = el('more-listings');
  const listingStatus = el('listing-status');
  async function loadPage() {
    more.disabled = true;
    try {
      const query = new URLSearchParams();
      for (const name of ['category', 'q', 'region', 'minPrice', 'maxPrice', 'status']) {
        if (params.has(name)) query.set(name, params.get(name));
      }
      if (nextBefore) query.set('before', nextBefore);
      const { items, nextBefore: next } = await api('/api/products?' + query);
      const cards = el('listings');
      for (const item of items) {
        const li = document.createElement('li');
        const wrap = document.createElement('div');
        wrap.className = 'listing-card-wrap';
        const card = document.createElement('a');
        card.className = 'listing-card';
        card.href = productLink(item.productId);
        const media = appendText(card, 'div', '', 'listing-media');
        if (item.thumbnail) {
          const image = imageElement(item.thumbnail, '');
          image.loading = 'lazy';
          image.addEventListener('error', () => { media.textContent = '사진 없음'; }, { once: true });
          media.append(image);
        } else {
          media.textContent = '사진 없음';
        }
        const copy = appendText(card, 'div', '', 'listing-copy');
        appendText(copy, 'strong', item.title);
        appendText(copy, 'span', priceText(item.price));
        appendText(copy, 'small', [item.category, statusLabel[item.status]].filter(Boolean).join(' · '));
        wrap.append(card);
        if (viewer && String(viewer.id) !== String(item.sellerId)) {
          const favorite = appendText(wrap, 'button', '♡ 찜하기', 'secondary listing-favorite');
          favorite.type = 'button';
          favorite.addEventListener('click', async () => {
            favorite.disabled = true;
            try {
              await api('/api/me/favorites/' + encodeURIComponent(item.productId), {
                method: 'PUT', headers: writeHeaders,
              });
              favorite.textContent = '♥ 찜 완료';
              await trackWishlistAdded(String(item.productId));
            } catch (error) {
              if (error.status === 409) favorite.textContent = '♥ 찜 완료';
              else block('page-message', error.message);
            } finally { favorite.disabled = false; }
          });
        }
        li.append(wrap);
        cards.append(li);
      }
      nextBefore = next;
      more.hidden = !next;
      listingStatus.textContent = cards.childElementCount ? '' : '이 카테고리에 아직 등록된 상품이 없어요.';
      if (!trackedSearch && (params.has('q') || params.has('region') || params.has('minPrice') ||
          params.has('maxPrice') || params.get('status') && params.get('status') !== 'all')) {
        trackProductSearch(items.length);
        trackedSearch = true;
      }
    } catch (error) {
      listingStatus.textContent = error.message;
    } finally {
      more.disabled = false;
    }
  }
  more.addEventListener('click', loadPage);
  await loadPage();
}

function renderPhotos(pictures, title) {
  const photo = el('product-photo');
  const gallery = el('product-thumbs');
  if (!pictures.length) { photo.textContent = '사진 없음'; return; }
  function show(index) {
    const image = imageElement(pictures[index].url, title + ' 사진 ' + (index + 1));
    image.addEventListener('error', () => { photo.textContent = '사진을 불러올 수 없어요.'; }, { once: true });
    photo.replaceChildren(image);
    for (const [position, button] of [...gallery.children].entries()) {
      button.setAttribute('aria-pressed', String(position === index));
    }
  }
  if (pictures.length > 1) {
    for (const [index, picture] of pictures.entries()) {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-label', '사진 ' + (index + 1) + ' 보기');
      button.append(imageElement(picture.url, ''));
      button.addEventListener('click', () => show(index));
      gallery.append(button);
    }
  }
  show(0);
}

function addCommentControls(row, body, url, announce, onRemove) {
  const actions = document.createElement('div');
  actions.className = 'comment-actions';
  const edit = appendText(actions, 'button', '수정', 'secondary');
  const remove = appendText(actions, 'button', '삭제', 'secondary');
  edit.type = remove.type = 'button';

  const form = document.createElement('form');
  const input = document.createElement('textarea');
  input.setAttribute('aria-label', '수정할 댓글');
  input.maxLength = 500;
  input.required = true;
  input.rows = 3;
  form.append(input);
  const editorActions = document.createElement('div');
  editorActions.className = 'comment-actions';
  const save = appendText(editorActions, 'button', '저장', 'primary');
  const cancel = appendText(editorActions, 'button', '취소', 'secondary');
  save.type = 'submit';
  cancel.type = 'button';
  form.append(editorActions);
  form.hidden = true;
  row.append(actions, form);

  function stopEditing() {
    form.hidden = true;
    actions.hidden = body.hidden = false;
    edit.focus();
  }

  edit.addEventListener('click', () => {
    input.value = body.textContent;
    body.hidden = actions.hidden = true;
    form.hidden = false;
    input.focus();
  });
  cancel.addEventListener('click', stopEditing);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    save.disabled = cancel.disabled = true;
    try {
      const { content } = await api(url, {
        method: 'PATCH',
        headers: { ...writeHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: input.value }),
      });
      body.textContent = content;
      stopEditing();
      announce('댓글을 수정했어요.');
    } catch (error) {
      announce(error.message);
    } finally {
      save.disabled = cancel.disabled = false;
    }
  });
  remove.addEventListener('click', async () => {
    if (!window.confirm('이 댓글을 삭제할까요?')) return;
    edit.disabled = remove.disabled = true;
    try {
      await api(url, { method: 'DELETE', headers: writeHeaders });
      row.remove();
      onRemove();
    } catch (error) {
      announce(error.message);
      edit.disabled = remove.disabled = false;
    }
  });
}

async function openComments(id, viewer) {
  const form = el('comment-form');
  const list = el('comments');
  const status = el('comment-status');
  const more = el('more-comments');
  const endpoint = '/api/products/' + encodeURIComponent(id) + '/comments';
  form.hidden = !viewer;
  el('comment-login').hidden = Boolean(viewer);
  el('comment-login-link').href = loginLink(productLink(id));
  let nextBefore;
  let version = 0;

  async function load(older = false, success = '') {
    const request = ++version;
    const query = older ? '?before=' + encodeURIComponent(nextBefore) : '';
    more.disabled = true;
    try {
      const { items, nextBefore: next } = await api(endpoint + query);
      if (request !== version) return;
      if (!older) list.replaceChildren();
      for (const comment of items) {
        const row = document.createElement('li');
        appendText(row, 'strong', comment.nickname);
        const date = new Date(comment.createdAt);
        if (!Number.isNaN(date.getTime())) {
          const time = appendText(row, 'time', date.toLocaleString('ko-KR'), 'muted');
          time.dateTime = date.toISOString();
        }
        const body = appendText(row, 'p', comment.content);
        if (viewer && comment.canEdit) {
          addCommentControls(row, body, endpoint + '/' + encodeURIComponent(comment.id),
            (message) => { status.textContent = message; },
            () => {
              const empty = !list.childElementCount && !nextBefore;
              status.textContent = empty ? '댓글을 삭제했어요. 아직 댓글이 없어요.' : '댓글을 삭제했어요.';
            });
        }
        list.append(row);
      }
      nextBefore = next;
      more.hidden = !next;
      status.textContent = success || (list.childElementCount ? '' : '아직 댓글이 없어요.');
    } catch (error) {
      if (request === version) status.textContent = error.message;
    } finally {
      if (request === version) more.disabled = false;
    }
  }

  more.addEventListener('click', () => load(true));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector('button');
    const input = el('comment-text');
    button.disabled = true;
    try {
      await api(endpoint, {
        method: 'POST',
        headers: { ...writeHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: input.value }),
      });
      form.reset();
      await load(false, '댓글을 등록했어요.');
    } catch (error) {
      status.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
  await load();
}

async function openProduct(id, viewer) {
  const item = await api('/api/products/' + encodeURIComponent(id));
  trackProductDetail(item.productId);
  el('product-view').hidden = false;
  document.title = item.title + ' · 중고거래';
  el('product-name').textContent = item.title;
  el('product-meta').textContent = [item.category, statusLabel[item.status], item.locationName].filter(Boolean).join(' · ');
  el('product-price').textContent = priceText(item.price);
  const seller = el('product-seller');
  const profile = document.createElement('a');
  profile.href = '/seller.html?id=' + encodeURIComponent(item.sellerId) + '&from=' + encodeURIComponent(id);
  profile.textContent = item.sellerName;
  seller.replaceChildren('판매자 ', profile);
  const favoriteButton = el('product-favorite');
  const favoriteStatus = el('product-favorite-status');
  favoriteButton.hidden = !viewer || String(viewer.id) === String(item.sellerId);
  if (favoriteButton.hidden) favoriteStatus.textContent = '';
  else {
    favoriteButton.onclick = async () => {
      favoriteButton.disabled = true;
      try {
        if (favoriteButton.dataset.saved === 'true') {
          await api('/api/me/favorites/' + encodeURIComponent(id), { method: 'DELETE', headers: writeHeaders });
          favoriteButton.dataset.saved = 'false';
          favoriteButton.textContent = '♡ 찜하기';
          favoriteStatus.textContent = '찜을 취소했어요.';
        } else {
          await api('/api/me/favorites/' + encodeURIComponent(id), { method: 'PUT', headers: writeHeaders });
          favoriteButton.dataset.saved = 'true';
          favoriteButton.textContent = '♥ 찜 완료';
          favoriteStatus.textContent = '관심 상품에 저장했어요.';
          await trackWishlistAdded(String(id));
        }
      } catch (error) { favoriteStatus.textContent = error.message; }
      finally { favoriteButton.disabled = false; }
    };
    try {
      const { items: saved } = await api('/api/me/favorites');
      const isSaved = saved.some((entry) => String(entry.productId) === String(id));
      favoriteButton.dataset.saved = String(isSaved);
      favoriteButton.textContent = isSaved ? '♥ 찜 완료' : '♡ 찜하기';
    } catch (error) { favoriteStatus.textContent = error.message; }
  }
  el('product-description').textContent = item.description;
  renderPhotos(item.images, item.title);
  const chat = el('start-chat');
  const chatStatus = el('start-chat-status');
  chat.hidden = viewer?.id === item.sellerId;
  chat.addEventListener('click', async () => {
    if (!viewer) {
      location.assign(loginLink(productLink(id)));
      return;
    }
    chat.disabled = true;
    chatStatus.hidden = true;
    try {
      const room = await api('/api/products/' + encodeURIComponent(id) + '/chat', sendJson({}));
      location.assign('/chat.html?id=' + encodeURIComponent(room.id));
    } catch (error) {
      chatStatus.textContent = error.message;
      chatStatus.hidden = false;
      chat.disabled = false;
    }
  });
  if (viewer?.id === item.sellerId) {
    el('edit-link').href = '/?edit=' + encodeURIComponent(id);
    el('edit-link').hidden = false;
    const remove = el('delete-product');
    const status = el('delete-product-status');
    remove.hidden = false;
    remove.addEventListener('click', async () => {
      if (!window.confirm('이 게시글을 삭제할까요?')) return;
      remove.disabled = true;
      status.hidden = true;
      try {
        await api('/api/products/' + encodeURIComponent(id), { method: 'DELETE', headers: writeHeaders });
        location.assign('/');
      } catch (error) {
        status.textContent = error.message;
        status.hidden = false;
        remove.disabled = false;
      }
    });
    if (item.status !== 'SOLD') mountTradeCompletion(id);
  }
  showSellerReputation(item.sellerId, Boolean(viewer));
  await openComments(id, viewer);
}

async function openEditor(id, viewer) {
  if (!viewer) {
    location.replace(loginLink(location.pathname + location.search));
    return;
  }
  const endpoint = '/api/products' + (id ? '/' + encodeURIComponent(id) : '');
  const [categories, item] = await Promise.all([api('/api/categories'), id ? api(endpoint) : null]);
  if (item && viewer.id !== item.sellerId) throw new Error('작성자만 상품을 수정할 수 있어요.');
  const form = el('listing-form');
  const input = (name) => form.elements.namedItem(name);
  const status = el('editor-status');
  const button = el('save-listing');
const locationButton = el('verify-location');
const locationStatus = el('location-status');

// 새 상품 등록 화면을 열 때 저장된 인증 동네를 기본값으로 불러옴
if (!item) {
  try {
    const saved = await api('/api/me/location');
    const name = saved.location?.regionName || saved.location?.region_name;
    if (name) {
      input('locationName').value = name;
      locationStatus.textContent = '저장된 인증 동네: ' + name;
    }
  } catch {
    // 인증된 동네가 아직 없으면 직접 입력할 수 있어요.
  }
}

// 버튼을 누르면 현재 위치를 확인해 동네를 인증하고 입력란에 채움
locationButton.addEventListener('click', () => {
  if (!window.isSecureContext || !navigator.geolocation) {
    locationStatus.textContent = 'HTTPS 주소에서 위치 권한을 허용해 주세요.';
    return;
  }

  locationButton.disabled = true;
  locationStatus.textContent = '현재 위치를 확인하고 있어요.';

  navigator.geolocation.getCurrentPosition(async ({ coords }) => {
    try {
      const result = await api('/api/me/location/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          latitude: coords.latitude,
          longitude: coords.longitude,
        }),
      });

      const name = result.location.regionName;
      input('locationName').value = name;
      locationStatus.textContent = '인증된 동네: ' + name;
    } catch (error) {
      locationStatus.textContent = error.message;
    } finally {
      locationButton.disabled = false;
    }
  }, () => {
    locationStatus.textContent = '위치 권한을 허용했는지 확인해 주세요.';
    locationButton.disabled = false;
  }, { timeout: 10000, maximumAge: 60000 });
});
  const selection = el('photos');
  let stored = item?.images ?? [];
  let newImages = [];

  const select = input('category');
  const placeholder = appendText(select, 'option', '카테고리 선택');
  placeholder.value = '';
  for (const category of new Set([...categories.items, item?.category].filter(Boolean))) {
    appendText(select, 'option', category).value = category;
  }
  if (item) {
    el('editor-title').textContent = button.textContent = '상품 수정';
    el('editor-back').href = productLink(id);
    el('editor-back').textContent = '← 상품 상세';
    for (const field of ['title', 'price', 'category', 'description', 'locationName']) {
      input(field).value = item[field] ?? '';
    }
  }

  function renderPreviews() {
    const previews = el('image-previews');
    previews.replaceChildren();
    for (const [index, picture] of [...stored, ...newImages].entries()) {
      const entry = document.createElement('li');
      const remove = appendText(entry, 'button', '사진 빼기', 'secondary');
      remove.type = 'button';
      remove.setAttribute('aria-label', (index + 1) + '번 사진 빼기');
      remove.addEventListener('click', () => {
        if (picture.file) {
          URL.revokeObjectURL(picture.url);
          newImages = newImages.filter((image) => image !== picture);
        } else {
          stored = stored.filter((image) => image !== picture);
        }
        renderPreviews();
        selection.focus();
      });
      const image = imageElement(picture.url, (index + 1) + '번 사진 미리보기');
      image.loading = 'lazy';
      image.decoding = 'async';
      entry.prepend(image);
      previews.append(entry);
    }
  }
  renderPreviews();

  selection.addEventListener('change', () => {
    const files = [...selection.files];
    selection.value = '';
    if (files.some((file) => !pictureTypes.has(file.type) || file.size > maxProductImageBytes) ||
        stored.length + newImages.length + files.length > maxProductImages) {
      status.textContent = `사진은 JPG, PNG, WebP만 가능하며 한 장당 ${maxProductImageMB}MB, 최대 ${maxProductImages}장이에요.`;
      return;
    }
    newImages.push(...files.map((file) => ({ file, url: URL.createObjectURL(file) })));
    status.textContent = '';
    renderPreviews();
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const payload = new FormData();
    payload.set('listing', JSON.stringify({
      title: input('title').value,
      price: input('price').valueAsNumber,
      category: select.value,
      description: input('description').value,
      locationName: input('locationName').value,
      keptImageIds: stored.map((image) => image.id),
    }));
    for (const { file } of newImages) payload.append('images', file);
    button.disabled = true;
    status.textContent = '저장하는 중이에요.';
    try {
      const saved = await api(endpoint, { method: id ? 'PATCH' : 'POST', headers: writeHeaders, body: payload });
      if (!id) await trackProductCreated(saved.productId);
      location.assign(productLink(saved.productId));
    } catch (error) {
      status.textContent = error.message;
      button.disabled = false;
    }
  });
  el('editor').hidden = false;
}

el('logout').addEventListener('click', async () => {
  try {
    await api('/api/auth/logout', { method: 'POST' });
    location.assign('/');
  } catch (error) {
    block('page-message', error.message);
  }
});

async function initialize() {
  const viewer = await api('/api/me').catch(() => null);
  el('login-link').hidden = Boolean(viewer);
  el('logout').hidden = !viewer;
  el('trades-link').hidden = !viewer;
  el('chats-link').hidden = !viewer;
  el('mypage-link').hidden = !viewer;
  el('admin-link').hidden = viewer?.role !== 'ADMIN';
  if (viewer) {
    const badge = el('chat-unread-badge');
    let checkingUnread = false;
    const refreshUnread = async () => {
      if (document.hidden || checkingUnread) return;
      checkingUnread = true;
      try {
        const { hasUnread } = await api('/api/chats/unread-status');
        badge.hidden = !hasUnread;
      } catch { /* Keep the last known badge state if a refresh temporarily fails. */ }
      finally { checkingUnread = false; }
    };
    refreshUnread();
    window.setInterval(refreshUnread, 3000);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) refreshUnread();
    });
    window.addEventListener('focus', refreshUnread);
  }
  if (params.has('edit') || params.has('new')) return openEditor(params.get('edit'), viewer);
  if (params.has('product')) return openProduct(params.get('product'), viewer);
  return openCatalog(viewer);
}

initialize().catch((error) => block('page-message', error.message));
