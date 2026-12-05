const words = (value) => String(value ?? '').trim().split(/\s+/);
const province = (value) => value.replace(/(?:특별자치도|특별자치시|특별시|광역시|도)$/, '');

function sameRegion(candidate, input) {
  const parts = words(candidate);
  if (parts.length < input.length) return false;
  const tail = parts.slice(-input.length);
  return input.every((part, index) => tail[index] === part ||
    (index === 0 && parts.length === input.length && province(tail[index]) === province(part)));
}

export function createProductLocator(restApiKey, fetchAddress = fetch) {
  const key = restApiKey?.trim();
  return async (locationName) => {
    const parts = words(locationName);
    if (!key || parts.length < 2 || parts.length > 4 ||
        !parts.every((word) => /^[가-힣]+(?:\d+[가-힣]+)?$/.test(word)) ||
        !/[읍면동리]$/.test(parts.at(-1)) || !/[시군구읍면]$/.test(parts.at(-2))) return null;

    const url = new URL('https://dapi.kakao.com/v2/local/search/address.json');
    url.search = new URLSearchParams({ query: parts.join(' '), size: '30' });
    try {
      const response = await fetchAddress(url, {
        headers: { Authorization: `KakaoAK ${key}` },
        signal: AbortSignal.timeout(3500),
      });
      if (!response.ok) {
        console.warn('Product neighborhood lookup HTTP:', response.status);
        return null;
      }
      const { documents = [], meta } = await response.json();
      if (meta?.is_end === false) return null;
      const matches = documents.filter((item) =>
        item.address_type === 'REGION' && sameRegion(item.address_name, parts));
      if (matches.length !== 1) return null;
      const { y, x } = matches[0];
      if (!y || !x) return null;
      const latitude = Number(y);
      const longitude = Number(x);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
          Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
      return { latitude: Math.round(latitude * 1000) / 1000,
        longitude: Math.round(longitude * 1000) / 1000 };
    } catch (error) {
      console.warn('Product neighborhood lookup failed:', error.name);
      return null;
    }
  };
}

export async function backfillProductLocations(db, locate, { apply = false } = {}) {
  const results = { matched: 0, updated: 0, unresolved: 0 };
  const lookups = new Map();
  let after = '0';
  for (;;) {
    const [rows] = await db.execute(
      `SELECT id, location_name FROM products
       WHERE id > ? AND status IN ('selling', 'reserved')
         AND (latitude IS NULL OR longitude IS NULL)
       ORDER BY id LIMIT 100`, [after],
    );
    if (!rows.length) return results;
    for (const row of rows) {
      after = String(row.id);
      const name = row.location_name.trim();
      if (!lookups.has(name)) lookups.set(name, await locate(name));
      const location = lookups.get(name);
      if (!location) {
        results.unresolved += 1;
        continue;
      }
      results.matched += 1;
      if (!apply) continue;
      const [result] = await db.execute(
        `UPDATE products SET latitude = ?, longitude = ?, updated_at = updated_at
         WHERE id = ? AND BINARY location_name = BINARY ?
           AND status IN ('selling', 'reserved')
           AND (latitude IS NULL OR longitude IS NULL)`,
        [location.latitude, location.longitude, after, row.location_name],
      );
      results.updated += result.affectedRows;
    }
  }
}
