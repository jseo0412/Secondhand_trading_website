import { publicSellerReviews } from './seller-profile.js';
import { createHash } from 'node:crypto';
import { requireMarketWriter } from './auth.js';
import { isId, transaction } from './db-utils.js';

const minimumReviews = 3;
const reviewLimit = 20;
const leaseSeconds = 45;
const retrySeconds = 300;
const positiveWords = /좋[았아음]|빠르|빨랐|정확|친절|잘\s*(?:되|왔|받|해)|깔끔|꼼꼼|만족|문제\s*없|하자\s*없/u;
const concernWords = /느리|느렸|지각|늦었|늦게|노쇼|불친절|무례|파손|고장|하자|흠집|안\s*(?:되|왔|오|받)|미응답|실망|불만/u;
const noConcernWords = /문제\s*없|하자\s*없|흠집\s*없|늦지\s*않|불친절하지\s*않/u;
const topics = {
  communication: { label: '연락·응답', pattern: /연락|답장|응답|소통|채팅/u, tip: '응답 가능한 시간과 연락 방법을 확인하세요.' },
  punctuality: { label: '약속 시간', pattern: /약속|시간|지각|늦었|늦게|노쇼/u, tip: '거래 시간과 만날 장소를 미리 확인하세요.' },
  condition: { label: '상품 상태', pattern: /상품 상태|제품 상태|하자|흠집|작동|설명과|사진과/u, tip: '상품 상태와 하자 여부를 사진이나 실물로 확인하세요.' },
  delivery: { label: '포장·배송', pattern: /포장|배송|택배|발송|운송장/u, tip: '배송 방법과 운송장 제공 여부를 확인하세요.' },
  courtesy: { label: '거래 태도', pattern: /친절|불친절|정중|태도|무례|매너/u, tip: '거래 조건에 서로 동의했는지 확인하세요.' },
  payment: { label: '결제·가격', pattern: /입금|결제|가격|비용|환불/u, tip: '최종 가격과 결제 방법을 거래 전에 확인하세요.' },
};

const format = {
  type: 'object',
  additionalProperties: false,
  required: ['positive', 'concerns'],
  properties: Object.fromEntries(['positive', 'concerns'].map((name) => [name, {
    type: 'array', maxItems: 3, items: { type: 'string', enum: Object.keys(topics) },
  }])),
};

function buildSignals(reviews) {
  const evidence = reviews.map((review, index) => {
    const rating = Number(review.rating);
    const sentences = review.content.split(/[.!?\n。！？]+/u);
    const positiveTopics = rating >= 4 ? Object.keys(topics).filter((key) => sentences.some((sentence) =>
      topics[key].pattern.test(sentence) && positiveWords.test(sentence) &&
      (!concernWords.test(sentence) || noConcernWords.test(sentence)))) : [];
    const concernTopics = rating <= 2 ? Object.keys(topics).filter((key) => sentences.some((sentence) =>
      topics[key].pattern.test(sentence) && concernWords.test(sentence) && !noConcernWords.test(sentence))) : [];
    return {
      number: index + 1, rating,
      date: new Date(review.created_at).toISOString().slice(0, 10),
      topics: [...new Set([...positiveTopics, ...concernTopics])],
      positiveTopics, concernTopics,
    };
  });
  const group = (field) => Object.fromEntries(Object.keys(topics).map((key) => [
    key, evidence.filter((row) => row[field].includes(key)).map((row) => row.number),
  ]).filter(([, numbers]) => numbers.length >= 2));
  return { evidence, positive: group('positiveTopics'), concerns: group('concernTopics') };
}

export function createGeminiAnalyzer(apiKey, model = 'gemini-3.1-flash-lite', fetchRequest = fetch) {
  if (!apiKey?.trim()) return null;
  if (!/^gemini-[a-z0-9.-]+$/i.test(model)) throw new Error('GEMINI_MODEL 값을 확인해 주세요.');
  return async ({ positive, concerns, evidence }) => {
    const input = {
      ratings: evidence.map(({ number, rating }) => ({ number, rating })),
      positive, concerns,
    };
    const response = await fetchRequest(
      'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent',
      {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(14000),
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey.trim() },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: 'Rank the recurring marketplace review topics from the supplied data. Use only the keys in each respective positive or concerns object. Return up to 3 per group. Empty groups remain empty. Never infer fraud or identities.' }] },
          contents: [{ role: 'user', parts: [{ text: JSON.stringify(input) }] }],
          generationConfig: { responseMimeType: 'application/json', responseJsonSchema: format, maxOutputTokens: 256 },
        }),
      },
    );
    if (!response.ok) throw Object.assign(new Error('Gemini request failed'), { code: 'HTTP_' + response.status });
    const payload = await response.json();
    const candidate = payload.candidates?.[0];
    if (candidate?.finishReason !== 'STOP') throw new Error('Gemini did not complete');
    return JSON.parse(candidate.content?.parts?.filter((part) => !part.thought).map((part) => part.text ?? '').join('') ?? '');
  };
}

function summarize(signals, selection) {
  function group(name) {
    if (!Array.isArray(selection?.[name])) throw new Error('Invalid Gemini response');
    const selected = [...new Set(selection[name])].filter((key) => Object.hasOwn(signals[name], key)).slice(0, 3);
    return selected.map((key) => ({ label: topics[key].label, sources: signals[name][key], tip: topics[key].tip }));
  }
  const positive = group('positive');
  const concerns = group('concerns');
  const used = new Set([...positive, ...concerns].flatMap((item) => item.sources));
  return {
    positive: positive.map(({ label, sources }) => ({ label, sources })),
    concerns: concerns.map(({ label, sources }) => ({ label, sources })),
    tips: concerns.map(({ tip }) => tip),
    evidence: signals.evidence.filter(({ number }) => used.has(number)).map(({ number, rating, date, topics: keys }) => ({
      number, rating, date, topics: keys.map((key) => topics[key].label),
    })),
  };
}

async function readReviews(db, sellerId, publicOnly) {
  const [rows] = await db.execute(
    `SELECT r.review_id, r.rating, r.content, r.created_at
     ${publicOnly ? publicSellerReviews : `FROM reviews r JOIN trades t ON t.trade_id = r.trade_id
     WHERE r.target_id = ? AND t.seller_id = r.target_id AND r.author_id = t.buyer_id`}
     ORDER BY r.review_id DESC LIMIT ${reviewLimit}`, [sellerId],
  );
  return rows;
}

async function readCache(db, table, sellerId, lock = false) {
  const [[cache]] = await db.execute(
    `SELECT fingerprint, status, result_json, updated_at,
            TIMESTAMPDIFF(SECOND, updated_at, UTC_TIMESTAMP()) AS age_seconds
     FROM ${table} WHERE seller_id = ?${lock ? ' FOR UPDATE' : ''}`, [sellerId],
  );
  return cache;
}

function cacheState(cache, fingerprint, enabled) {
  if (cache?.fingerprint === fingerprint && cache.status === 'READY') return 'ready';
  if (!enabled) return 'not_configured';
  if (cache?.fingerprint !== fingerprint) return 'needs_analysis';
  if (cache.status === 'PENDING' && cache.age_seconds < leaseSeconds) return 'pending';
  if (cache.status === 'FAILED' && cache.age_seconds < retrySeconds) return 'failed';
  return 'needs_analysis';
}

export function mountReputation(app, db, { analyze = null, model = 'gemini-3.1-flash-lite' } = {}) {
  function readOrRefresh(refresh, publicOnly = false) {
    const table = publicOnly ? 'public_reputation_analyses' : 'reputation_analyses';
    return async (req, res) => {
      const sellerId = req.params.id;
      if (!isId(sellerId)) return res.status(404).json({ message: '판매자를 찾을 수 없어요.' });
      res.set('Cache-Control', 'no-store');
      if (publicOnly) {
        const [[seller]] = await db.execute("SELECT id FROM users WHERE id = ? AND status = 'ACTIVE'", [sellerId]);
        if (!seller) return res.status(404).json({ message: '판매자를 찾을 수 없어요.' });
      }
      const reviews = await readReviews(db, sellerId, publicOnly);
      const base = { reviewCount: reviews.length, minimumReviews };
      if (reviews.length < minimumReviews) return res.json({ ...base, status: 'insufficient' });
      const fingerprint = createHash('sha256').update(JSON.stringify(['v1', model, reviews])).digest('hex');
      const reply = (cache) => {
        const status = cacheState(cache, fingerprint, Boolean(analyze));
        if (status !== 'ready') return res.json({ ...base, status });
        const result = typeof cache.result_json === 'string' ? JSON.parse(cache.result_json) : cache.result_json;
        return res.json({ ...base, status, updatedAt: cache.updated_at, ...result });
      };
      const cache = await readCache(db, table, sellerId);
      if (!refresh || cacheState(cache, fingerprint, Boolean(analyze)) !== 'needs_analysis') return reply(cache);
      const claim = await transaction(db, async (connection) => {
        await connection.execute(
          `INSERT INTO ${table} (seller_id, fingerprint, review_count, status)
           VALUES (?, ?, ?, 'FAILED') ON DUPLICATE KEY UPDATE seller_id = seller_id`,
          [sellerId, '0'.repeat(64), 0],
        );
        const current = await readCache(connection, table, sellerId, true);
        if (current.status === 'PENDING' && current.age_seconds < leaseSeconds) return false;
        if (cacheState(current, fingerprint, true) !== 'needs_analysis') return false;
        await connection.execute(
          `UPDATE ${table} SET fingerprint = ?, review_count = ?, status = 'PENDING',
           result_json = NULL, updated_at = UTC_TIMESTAMP() WHERE seller_id = ?`,
          [fingerprint, reviews.length, sellerId],
        );
        return true;
      });
      if (!claim) {
        const current = await readCache(db, table, sellerId);
        if (current?.status === 'PENDING' && current.age_seconds < leaseSeconds) return res.json({ ...base, status: 'pending' });
        return reply(current);
      }

      try {
        const signals = buildSignals(reviews);
        const result = summarize(signals, await analyze(signals));
        await db.execute(
          `UPDATE ${table} SET status = 'READY', result_json = ?, updated_at = UTC_TIMESTAMP()
           WHERE seller_id = ? AND fingerprint = ? AND status = 'PENDING'`,
          [JSON.stringify(result), sellerId, fingerprint],
        );
      } catch (error) {
        console.error('Reputation analysis failed:', error.code ?? error.name);
        await db.execute(
          `UPDATE ${table} SET status = 'FAILED', updated_at = UTC_TIMESTAMP()
           WHERE seller_id = ? AND fingerprint = ? AND status = 'PENDING'`, [sellerId, fingerprint],
        );
      }
      return reply(await readCache(db, table, sellerId));
    };
  }
  app.get('/api/sellers/:id/reputation', readOrRefresh(false));
  app.post('/api/sellers/:id/reputation', requireMarketWriter(db), readOrRefresh(true));
  app.get('/api/sellers/:id/public-reputation', readOrRefresh(false, true));
  app.post('/api/sellers/:id/public-reputation', requireMarketWriter(db), readOrRefresh(true, true));
}
