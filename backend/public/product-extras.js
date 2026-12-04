import { api, sendJson } from './site-api.js';

const el = (id) => document.getElementById(id);
const add = (parent, tag, text) => {
  const child = document.createElement(tag);
  child.textContent = text;
  parent.append(child);
  return child;
};

export function mountTradeCompletion(productId) {
  const panel = el('complete-trade');
  const form = el('complete-trade-form');
  const candidates = el('trade-buyer');
  const status = el('complete-trade-status');
  const submit = form.querySelector('button');
  const endpoint = '/api/products/' + encodeURIComponent(productId);
  panel.hidden = false;

  panel.addEventListener('toggle', async () => {
    if (!panel.open) return;
    candidates.disabled = submit.disabled = true;
    candidates.replaceChildren();
    status.textContent = '구매자 후보를 불러오는 중이에요.';
    try {
      const { items } = await api(endpoint + '/trade-candidates');
      add(candidates, 'option', '구매자 선택').value = '';
      for (const candidate of items) add(candidates, 'option', candidate.nickname).value = candidate.id;
      candidates.disabled = submit.disabled = !items.length;
      status.textContent = items.length ? '' : '아직 구매자 후보가 없어요.';
    } catch (error) {
      status.textContent = error.message;
    }
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!candidates.value || !window.confirm('선택한 회원과의 거래를 완료할까요? 두 사람은 완료 후 서로 리뷰를 남길 수 있어요.')) return;
    submit.disabled = true;
    try {
      await api(endpoint + '/complete-trade', sendJson({ buyerId: candidates.value }));
      location.assign('/trades.html');
    } catch (error) {
      status.textContent = error.message;
      submit.disabled = false;
    }
  });
}

const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

export async function showSellerReputation(sellerId, signedIn, { publicOnly = false } = {}) {
  const status = el('reputation-status');
  const panel = el('reputation-content');
  const endpoint = '/api/sellers/' + encodeURIComponent(sellerId) + (publicOnly ? '/public-reputation' : '/reputation');
  const reviewLabel = publicOnly ? '공개 리뷰' : '리뷰';
  try {
    let data = await api(endpoint);
    if (data.status === 'needs_analysis' && signedIn) {
      status.textContent = '최근 거래 리뷰를 분석하는 중이에요.';
      data = await api(endpoint, sendJson({}));
    }
    for (let i = 0; i < 2 && data.status === 'pending'; i++) {
      await wait(2200);
      data = await api(endpoint);
    }
    if (data.status !== 'ready') {
      status.textContent = {
        insufficient: '판매자가 받은 ' + reviewLabel + '가 ' + data.minimumReviews + '개 이상이면 분석할 수 있어요. 현재 ' + data.reviewCount + '개예요.',
        not_configured: 'AI 평판 분석이 아직 설정되지 않았어요.',
        pending: '분석 중이에요. 잠시 뒤 다시 확인해 주세요.',
        failed: '지금은 분석을 표시할 수 없어요. 잠시 뒤 다시 확인해 주세요.',
        needs_analysis: signedIn ? '다시 방문하면 최근 리뷰를 분석해요.' : '로그인하면 최근 리뷰를 분석할 수 있어요.',
      }[data.status] ?? '평판 요약을 확인할 수 없어요.';
      return;
    }
    status.textContent = reviewLabel + ' ' + data.reviewCount + '개 분석 · ' + new Date(data.updatedAt).toLocaleString('ko-KR') + ' 갱신';
    if (!data.positive.length && !data.concerns.length) {
      add(panel, 'p', '반복해서 언급된 평가 항목이 아직 없어요.');
    }
    for (const [label, group] of [['좋았던 점', data.positive], ['반복된 불만', data.concerns]]) {
      if (!group.length) continue;
      add(panel, 'h3', label);
      const list = add(panel, 'ul', '');
      for (const item of group) add(list, 'li', item.label + ' · ' + item.sources.length + '건 (근거 ' + item.sources.join(', ') + ')');
    }
    if (data.tips.length) {
      add(panel, 'h3', '거래 전 확인할 점');
      const list = add(panel, 'ul', '');
      for (const tip of data.tips) add(list, 'li', tip);
    }
    if (data.evidence.length) {
      const evidence = add(panel, 'details', '');
      add(evidence, 'summary', '근거 리뷰 보기');
      const list = add(evidence, 'ul', '');
      for (const review of data.evidence) {
        add(list, 'li', '리뷰 ' + review.number + ' · ' + review.rating + '점 · ' + review.date + ' · ' + review.topics.join(', '));
      }
    }
    panel.hidden = false;
  } catch {
    status.textContent = '지금은 판매자 평판을 불러올 수 없어요.';
  }
}
