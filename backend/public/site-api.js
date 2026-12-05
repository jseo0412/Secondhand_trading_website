export const writeHeaders = { 'X-Marketplace-Request': '1' };

export async function api(path, options) {
  const response = await fetch(path, options);
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw Object.assign(new Error(data.message || '요청에 실패했어요. 다시 시도해 주세요.'), { status: response.status });
  }
  return response.status === 204 ? null : response.json();
}

export function sendJson(body) {
  return {
    method: 'POST',
    headers: { ...writeHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}
