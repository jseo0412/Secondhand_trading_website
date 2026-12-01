const centerOfBusan = { latitude: 35.18, longitude: 129.076 };
const ui = Object.fromEntries([
  'locate', 'search-area', 'radius', 'notice', 'map', 'map-status', 'items', 'result-status',
  'selected', 'selected-title', 'selected-price', 'selected-meta', 'selected-description',
  'selected-summary', 'selected-link', 'close-selected',
].map((id) => [id, document.getElementById(id)]));

let maps;
let map;
let location;
let locationMarker;
let overlays = [];
let resultControls = new Map();
let selectedId;
let searchCenter = centerOfBusan;
let pendingSearch;

const currency = new Intl.NumberFormat('ko-KR');
const priceText = (item) => currency.format(item.price) + '원';
const distanceText = (item) => item.distanceM < 1000
  ? item.distanceM + 'm'
  : (item.distanceM / 1000).toFixed(1) + 'km';
const metaText = (item) => [item.category, distanceText(item),
  item.status === 'RESERVED' ? '예약중' : '판매중'].filter(Boolean).join(' · ');
const coordinate = ({ latitude, longitude }) => new maps.LatLng(latitude, longitude);
const roundCoordinate = (value) => Math.round(value * 1000) / 1000;

function announce(message = '') {
  ui.notice.textContent = message;
  ui.notice.hidden = !message;
}

function loadMapSdk(key) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const timeout = setTimeout(() => reject(new Error('지도 연결 시간 초과')), 10000);
    const fail = () => {
      clearTimeout(timeout);
      reject(new Error('지도 SDK를 불러오지 못했어요.'));
    };
    script.src = 'https://dapi.kakao.com/v2/maps/sdk.js?autoload=false&appkey=' + encodeURIComponent(key);
    script.onerror = fail;
    script.onload = () => {
      if (!window.kakao?.maps?.load) return fail();
      window.kakao.maps.load(() => {
        clearTimeout(timeout);
        resolve(window.kakao.maps);
      });
    };
    document.head.append(script);
  });
}

function positionUser() {
  if (!map || !location) return;
  locationMarker?.setMap(null);
  const dot = document.createElement('span');
  dot.className = 'position-marker';
  dot.textContent = '내 위치';
  locationMarker = new maps.CustomOverlay({
    position: coordinate(location), content: dot, yAnchor: 1, zIndex: 3,
  });
  locationMarker.setMap(map);
}

function closeSelection() {
  for (const button of resultControls.get(selectedId) ?? []) button.setAttribute('aria-pressed', 'false');
  selectedId = undefined;
  ui.selected.hidden = true;
}

function selectItem(item, pan) {
  closeSelection();
  selectedId = item.id;
  for (const button of resultControls.get(item.id) ?? []) button.setAttribute('aria-pressed', 'true');
  ui['selected-title'].textContent = item.title;
  ui['selected-price'].textContent = priceText(item);
  ui['selected-meta'].textContent = metaText(item);
  ui['selected-summary'].textContent = item.summary ?? '';
  ui['selected-description'].hidden = !item.summary;
  ui['selected-description'].open = false;
  ui['selected-link'].href = '/?product=' + encodeURIComponent(item.id);
  ui.selected.hidden = false;
  if (map && pan) map.panTo(coordinate(item));
}

function renderItems(items) {
  closeSelection();
  ui.items.replaceChildren();
  for (const overlay of overlays) overlay.setMap(null);
  overlays = [];
  resultControls = new Map();
  for (const item of items) {
    const row = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => selectItem(item, true));
    const title = document.createElement('strong');
    title.textContent = item.title;
    const summary = document.createElement('small');
    summary.textContent = priceText(item) + ' · ' + metaText(item);
    button.append(title, summary);
    row.append(button);
    ui.items.append(row);
    resultControls.set(item.id, [button]);

    if (!map) continue;
    const marker = document.createElement('button');
    marker.type = 'button';
    marker.className = 'price-marker';
    marker.textContent = priceText(item);
    marker.setAttribute('aria-label', item.title + ', ' + priceText(item));
    marker.setAttribute('aria-pressed', 'false');
    marker.addEventListener('click', () => selectItem(item, false));
    resultControls.get(item.id).push(marker);
    const overlay = new maps.CustomOverlay({
      position: coordinate(item), content: marker, yAnchor: 1.12, clickable: true, zIndex: 2,
    });
    overlay.setMap(map);
    overlays.push(overlay);
  }
}

async function search(center) {
  searchCenter = center;
  pendingSearch?.abort();
  const request = new AbortController();
  pendingSearch = request;
  renderItems([]);
  ui['result-status'].textContent = '매물을 불러오는 중이에요.';
  try {
    const response = await fetch('/api/nearby/products', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: request.signal,
      body: JSON.stringify({
        latitude: roundCoordinate(center.latitude),
        longitude: roundCoordinate(center.longitude),
        radiusKm: Number(ui.radius.value),
      }),
    });
    if (!response.ok) throw new Error('매물 조회 실패');
    const { items, hasMore } = await response.json();
    if (request.signal.aborted) return;
    renderItems(items);
    ui['result-status'].textContent = items.length
      ? (hasMore ? '가까운 매물 60개를 표시했어요. 반경을 줄여 보세요.' : '매물 ' + items.length + '개')
      : '이 범위에 표시할 매물이 없어요.';
  } catch {
    if (!request.signal.aborted) ui['result-status'].textContent = '매물을 불러오지 못했어요. 다시 검색해 주세요.';
  }
}

ui.locate.addEventListener('click', () => {
  if (!window.isSecureContext || !navigator.geolocation) {
    announce('현재 위치를 사용하려면 HTTPS 주소에서 접속해 주세요. 지도에서 원하는 지역을 찾을 수 있어요.');
    return;
  }
  ui.locate.disabled = true;
  announce('현재 위치를 확인하는 중이에요.');
  navigator.geolocation.getCurrentPosition(({ coords }) => {
    ui.locate.disabled = false;
    location = { latitude: coords.latitude, longitude: coords.longitude };
    positionUser();
    if (map) map.setCenter(coordinate(location));
    announce();
    search(location);
  }, () => {
    ui.locate.disabled = false;
    announce('현재 위치를 확인하지 못했어요. 위치 권한을 확인하거나 지도에서 원하는 지역을 찾아 주세요.');
  }, { timeout: 10000, maximumAge: 60000 });
});

ui['search-area'].addEventListener('click', () => {
  const position = map.getCenter();
  announce();
  search({ latitude: position.getLat(), longitude: position.getLng() });
});
ui.radius.addEventListener('change', () => search(searchCenter));
ui['close-selected'].addEventListener('click', closeSelection);

async function initialize() {
  try {
    const response = await fetch('/api/nearby/config');
    if (!response.ok) throw new Error('지도 설정 조회 실패');
    const { kakaoMapKey } = await response.json();
    if (!kakaoMapKey) {
      ui['map-status'].textContent = '지도 키를 설정하면 지도에서 매물 위치를 볼 수 있어요.';
      return;
    }
    maps = await loadMapSdk(kakaoMapKey);
    map = new maps.Map(ui.map, { center: coordinate(searchCenter), level: 6, keyboardShortcuts: true });
    map.addControl(new maps.ZoomControl(), maps.ControlPosition.RIGHT);
    positionUser();
    ui['map-status'].hidden = true;
    ui['search-area'].disabled = false;
  } catch {
    ui['map-status'].textContent = '지도를 불러오지 못했어요. 페이지를 새로고침해 주세요.';
  } finally {
    search(searchCenter);
  }
}

initialize();
