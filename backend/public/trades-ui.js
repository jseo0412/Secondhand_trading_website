import { api, sendJson } from './site-api.js';

const list = document.getElementById('trades');
const status = document.getElementById('trades-status');
const more = document.getElementById('more-trades');
let before;

function renderReview(element, title, review) {
  element.hidden = !review;
  if (review) element.textContent = title + ' · ' + review.rating + '점\n' + review.content;
}

function tradeCard(trade) {
  const row = document.getElementById('trade-row').content.firstElementChild.cloneNode(true);
  const el = (selector) => row.querySelector(selector);
  const product = el('.trade-product');
  product.href = '/?product=' + encodeURIComponent(trade.productId);
  product.textContent = trade.title + ' · ' + trade.price.toLocaleString('ko-KR') + '원';
  el('.trade-partner').textContent = (trade.role === 'seller' ? '구매자 ' : '판매자 ') + trade.partner;
  const own = el('.my-review');
  const editor = el('.review-editor');
  renderReview(own, trade.myReview?.isPublic ? '리뷰 작성 완료 · 공개' : '리뷰 작성 완료', trade.myReview);
  renderReview(el('.received-review'), '받은 리뷰', trade.receivedReview);
  editor.hidden = Boolean(trade.myReview);

  const form = editor.querySelector('form');
  el('.review-public').hidden = trade.role !== 'buyer';
  el('.review-public-help').hidden = trade.role !== 'buyer';
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector('button');
    const message = el('.trade-message');
    const rating = Number(form.elements.namedItem('rating').value);
    const content = form.elements.namedItem('content').value.trim();
    const isPublic = trade.role === 'buyer' && form.elements.namedItem('isPublic').checked;
    button.disabled = true;
    try {
      await api('/api/trades/' + encodeURIComponent(trade.tradeId) + '/reviews', sendJson({ rating, content, isPublic }));
      renderReview(own, isPublic ? '리뷰 작성 완료 · 공개' : '리뷰 작성 완료', { rating, content });
      editor.hidden = true;
      message.textContent = '리뷰가 등록됐어요.';
    } catch (error) {
      message.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
  return row;
}

async function loadTrades() {
  more.disabled = true;
  try {
    const query = before ? '?before=' + encodeURIComponent(before) : '';
    const { items, nextBefore } = await api('/api/trades' + query);
    list.append(...items.map(tradeCard));
    before = nextBefore;
    more.hidden = !before;
    status.textContent = list.childElementCount ? '' : '완료된 거래가 아직 없어요.';
  } catch (error) {
    status.textContent = error.message;
    if (error.status === 401) document.getElementById('trades-login').hidden = false;
  } finally {
    more.disabled = false;
  }
}

more.addEventListener('click', loadTrades);
loadTrades();
