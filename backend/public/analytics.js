const screens = {
  catalog: ['/market', '상품 목록'],
  detail: ['/market/detail', '상품 상세'],
  editor: ['/market/editor', '상품 등록·수정'],
  map: ['/market/map', '주변 매물 지도'],
  login: ['/account/login', '로그인'],
  trades: ['/account/trades', '완료 거래'],
  chat: ['/account/chat', '1:1 채팅'],
};

function currentScreen() {
  if (location.pathname.endsWith('/nearby.html')) return 'map';
  if (location.pathname.endsWith('/login.html')) return 'login';
  if (location.pathname.endsWith('/trades.html')) return 'trades';
  if (location.pathname.endsWith('/chat.html')) return 'chat';
  const params = new URLSearchParams(location.search);
  if (params.has('product')) return 'detail';
  if (params.has('new') || params.has('edit')) return 'editor';
  return 'catalog';
}

let setupPromise;
let page;

function setup() {
  if (setupPromise) return setupPromise;
  setupPromise = (async () => {
    const response = await fetch('/api/analytics/config');
    if (!response.ok) return null;
    const { measurementId } = await response.json();
    if (!/^G-[A-Z0-9]{4,20}$/.test(measurementId ?? '')) return null;
    const [path, title] = screens[currentScreen()];
    page = {
      page_location: new URL(path, location.origin).href,
      page_title: title,
      page_referrer: '',
    };
    window.dataLayer = window.dataLayer || [];
    window.gtag = window.gtag || function () { window.dataLayer.push(arguments); };
    window.gtag('js', new Date());
    window.gtag('config', measurementId, {
      ...page,
      send_page_view: false,
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
    });
    window.gtag('event', 'page_view', { ...page, send_to: measurementId });
    const script = document.createElement('script');
    script.async = true;
    script.referrerPolicy = 'no-referrer';
    script.src = 'https://www.googletagmanager.com/gtag/js?id=' + measurementId;
    document.head.append(script);
    return measurementId;
  })().catch(() => null);
  return setupPromise;
}

async function track(event, data, wait = false) {
  const measurementId = await setup();
  if (!measurementId) return;
  const options = { ...page, ...data, send_to: measurementId };
  if (!wait) {
    window.gtag('event', event, options);
    return;
  }
  await new Promise((resolve) => {
    const fallback = setTimeout(resolve, 350);
    window.gtag('event', event, {
      ...options, event_timeout: 350,
      event_callback() { clearTimeout(fallback); resolve(); },
    });
  });
}

const item = (id) => typeof id === 'string' && /^[1-9]\d{0,19}$/.test(id) ? { item_id: id } : null;

export function trackProductDetail(productId) {
  if (item(productId)) return track('view_item', { items: [item(productId)] });
}

export function trackProductSearch(resultCount) {
  if (Number.isInteger(resultCount) && resultCount >= 0) {
    return track('product_search', { result_count: resultCount });
  }
}

export function trackWishlistAdded(productId) {
  if (item(productId)) return track('add_to_wishlist', { items: [item(productId)] });
}

export function trackProductCreated(productId) {
  if (!item(productId)) return;
  return Promise.race([
    track('product_listing_created', { product_id: productId }, true),
    new Promise((resolve) => setTimeout(resolve, 500)),
  ]);
}

setup();
