import { readFileSync } from 'node:fs';
import mysql from 'mysql2/promise';
import { createApp } from './app.js';
import { configureProviders } from './social.js';
import { createGeminiAnalyzer } from './reputation.js';
import { createGa4Reporter } from './ga4-report.js';
import { backfillProductLocations, createProductLocator } from './product-locations.js';

const {
  HOST = '127.0.0.1', PORT = '3000', DB_HOST = '127.0.0.1', DB_PORT = '3306',
  DB_NAME = 'cloud_market', DB_USER, DB_PASSWORD, DB_SSL_CA_FILE,
} = process.env;

if (!DB_USER || !DB_PASSWORD) {
  console.error('.env에 DB_USER와 DB_PASSWORD를 설정해 주세요.');
  process.exit(1);
}

const pool = mysql.createPool({
  host: DB_HOST,
  port: Number(DB_PORT),
  database: DB_NAME,
  user: DB_USER,
  password: DB_PASSWORD,
  charset: 'utf8mb4',
  supportBigNumbers: true,
  bigNumberStrings: true,
  connectionLimit: 5,
  queueLimit: 20,
  ssl: DB_SSL_CA_FILE ? {
    ca: readFileSync(DB_SSL_CA_FILE),
    rejectUnauthorized: true,
    verifyIdentity: true,
  } : undefined,
});

const kakaoRestApiKey = process.env.KAKAO_REST_API_KEY?.trim() || process.env.KAKAO_CLIENT_ID?.trim();
const locateProduct = createProductLocator(kakaoRestApiKey);
if (process.argv.includes('--backfill-product-locations')) {
  try {
    if (!kakaoRestApiKey) throw new Error('카카오 REST API 키(KAKAO_REST_API_KEY 또는 KAKAO_CLIENT_ID) 설정이 필요해요.');
    const apply = process.argv.includes('--apply');
    const result = await backfillProductLocations(pool, locateProduct, { apply });
    console.log(apply ? 'DB 반영 결과:' : '미리보기 (DB 변경 없음):', result);
  } catch (error) {
    console.error('상품 지도 좌표를 채우지 못했어요.', error.code ?? error.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
} else {
  startServer();
}

function startServer() {
  const publicUrl = new URL(process.env.APP_ORIGIN || 'http://localhost:3000');
  const geminiModel = process.env.GEMINI_MODEL?.trim() || 'gemini-3.1-flash-lite';
  const server = createApp(pool, {
    providers: configureProviders(process.env, publicUrl.origin),
    secureCookies: publicUrl.protocol === 'https:',
    locateProduct,
    kakaoMapKey: process.env.KAKAO_MAP_JS_KEY?.trim(),
    reputation: { analyze: createGeminiAnalyzer(process.env.GEMINI_API_KEY, geminiModel), model: geminiModel },
    analytics: {
      measurementId: process.env.GA4_MEASUREMENT_ID,
      runReport: createGa4Reporter({
        propertyId: process.env.GA4_PROPERTY_ID,
        credentialsFile: process.env.GA4_CREDENTIALS_FILE,
      }),
    },
  }).listen(Number(PORT), HOST, () => {
    console.log(`Cloud Market API listening at http://${HOST}:${PORT}`);
  });

  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
      server.close(() => {
        pool.end().catch((error) => {
          console.error('DB pool shutdown failed:', error.code);
          process.exitCode = 1;
        });
      });
    });
  }
}
