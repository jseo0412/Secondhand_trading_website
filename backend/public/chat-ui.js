import { api, sendJson } from './site-api.js';
import './analytics.js';

const el = (id) => document.getElementById(id);
const status = el('chat-status');
const report = (error) => {
  if (error.status === 401) location.replace('/login.html?next=' + encodeURIComponent(location.pathname + location.search));
  else status.textContent = error.message;
};
const roomLink = (id) => '/chat.html?id=' + encodeURIComponent(id);
const dateFormat = new Intl.DateTimeFormat('ko-KR', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

async function openInbox() {
  const list = el('chat-rooms');
  const more = el('more-rooms');
  let cursor = null;
  async function load() {
    more.disabled = true;
    try {
      const { items, nextBefore } = await api('/api/chats' + (cursor ? '?before=' + encodeURIComponent(cursor) : ''));
      for (const room of items) {
        const link = document.createElement('a');
        const title = document.createElement('strong');
        const context = document.createElement('span');
        title.textContent = room.counterpart;
        context.className = 'muted';
        context.textContent = room.title + (room.productVisible ? '' : ' · 숨겨진 상품');
        link.href = roomLink(room.id);
        link.append(title, context);
        const row = document.createElement('li');
        row.append(link);
        list.append(row);
      }
      cursor = nextBefore;
      more.hidden = !cursor;
      el('chat-inbox').hidden = !list.childElementCount;
      status.textContent = list.childElementCount ? '' : '아직 채팅이 없어요.';
    } catch (error) {
      report(error);
    } finally {
      more.disabled = false;
    }
  }
  more.addEventListener('click', load);
  await load();
}

function showProduct(room) {
  el('seller-avatar').textContent = [...room.seller][0] ?? '';
  el('seller-name').textContent = room.seller;
  el('seller-label').textContent = room.isSeller ? '판매자 · 구매자 ' + room.counterpart : '판매자';
  if (room.productVisible) {
    const link = el('chat-product-link');
    link.href = '/?product=' + encodeURIComponent(room.productId);
    link.textContent = room.title;
    link.hidden = false;
    el('chat-product-title').hidden = true;
  } else el('chat-product-title').textContent = room.title + ' · 숨겨진 상품';
  el('chat-price').textContent = new Intl.NumberFormat('ko-KR').format(room.price) + '원';
  const photo = el('chat-photo');
  photo.textContent = '사진 없음';
  if (!room.photo || !room.productVisible) return;
  try {
    const source = new URL(room.photo, location.origin);
    if (source.origin !== location.origin && source.protocol !== 'https:') return;
    const img = document.createElement('img');
    img.alt = '';
    img.addEventListener('error', () => { photo.textContent = '사진 없음'; }, { once: true });
    img.src = source.href;
    photo.replaceChildren(img);
  } catch { /* Leave the placeholder for invalid image URLs. */ }
}

function messageRow(message) {
  const row = document.createElement('li');
  row.className = message.mine ? 'chat-message mine' : 'chat-message';
  const bubble = document.createElement('p');
  bubble.textContent = message.content;
  row.append(bubble);
  const date = new Date(message.createdAt);
  if (!Number.isNaN(date.getTime())) {
    const time = document.createElement('time');
    time.dateTime = date.toISOString();
    time.textContent = dateFormat.format(date);
    row.append(time);
  }
  return row;
}

async function openRoom(id) {
  const endpoint = '/api/chats/' + encodeURIComponent(id);
  const room = await api(endpoint);
  const history = el('chat-history');
  const list = el('chat-messages');
  const older = el('older-messages');
  const composer = el('chat-composer');
  const input = el('chat-text');
  const send = composer.querySelector('button');
  let oldest = null;
  let newest = null;
  let pending = null;
  let timer;

  function refresh({ forceScroll = false } = {}) {
    if (pending) return pending;
    pending = (async () => {
      const cursor = newest ? '?after=' + encodeURIComponent(newest) : '';
      const { items, hasMore } = await api(endpoint + '/messages' + cursor);
      const atEnd = history.scrollHeight - history.clientHeight - history.scrollTop < 60;
      if (!newest) {
        oldest = items[0]?.id ?? null;
        older.hidden = !hasMore;
      }
      if (items.length) {
        newest = items.at(-1).id;
        list.append(...items.map(messageRow));
        await api(endpoint + '/read', sendJson({ lastReadMessageId: newest }));
        if (forceScroll || atEnd) history.scrollTop = history.scrollHeight;
      }
      status.textContent = list.childElementCount ? '' : '첫 메시지를 보내보세요.';
    })().finally(() => { pending = null; });
    return pending;
  }

  showProduct(room);
  el('chat-room').hidden = false;
  older.addEventListener('click', async () => {
    older.disabled = true;
    try {
      const { items, hasMore } = await api(endpoint + '/messages?before=' + encodeURIComponent(oldest));
      const oldHeight = history.scrollHeight;
      list.prepend(...items.map(messageRow));
      oldest = items[0]?.id ?? oldest;
      older.hidden = !hasMore;
      history.scrollTop += history.scrollHeight - oldHeight;
    } catch (error) {
      report(error);
    } finally {
      older.disabled = false;
    }
  });
  composer.addEventListener('submit', async (event) => {
    event.preventDefault();
    const content = input.value.trim();
    if (!content || send.disabled) return;
    send.disabled = true;
    input.readOnly = true;
    try {
      await api(endpoint + '/messages', sendJson({ content }));
      input.value = '';
      // A poll in flight may have started before the message was sent.
      await pending?.catch(() => {});
      await refresh({ forceScroll: true });
    } catch (error) {
      report(error);
    } finally {
      send.disabled = false;
      input.readOnly = false;
      input.focus();
    }
  });
  timer = window.setInterval(() => {
    if (document.hidden || send.disabled) return;
    refresh().catch((error) => {
      report(error);
      if (error.status === 401 || error.status === 404) window.clearInterval(timer);
    });
  }, 2000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refresh().catch(report);
  });
  await refresh({ forceScroll: true });
}

const id = new URLSearchParams(location.search).get('id');
(id ? openRoom(id) : openInbox()).catch(report);
