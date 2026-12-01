import { randomUUID } from 'node:crypto';
import multer from 'multer';
import sharp from 'sharp';
import { requireMarketWriter } from './auth.js';
import { isId, transaction } from './db-utils.js';

const categories = ['디지털기기', '가구·인테리어', '생활·주방', '의류·잡화', '스포츠·취미', '도서·문구', '기타'];
const maxImages = 5;
const maxImageBytes = 3 * 1024 * 1024;
const imageIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { files: maxImages, fileSize: maxImageBytes, fields: 1, fieldSize: 24 * 1024 },
}).array('images', maxImages);

class RequestProblem extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const cleanText = (value) => typeof value === 'string' ? value.trim() : '';
const size = (value) => [...value].length;

function parseListing(body) {
  let data;
  try { data = JSON.parse(body?.listing ?? ''); } catch { throw new RequestProblem(400, '상품 정보를 확인해 주세요.'); }
  const title = cleanText(data?.title);
  const description = cleanText(data?.description);
  const category = cleanText(data?.category);
  const price = data?.price;
  if (!title || size(title) > 120 || !description || size(description) > 3000 ||
      !category || size(category) > 40 || !Number.isInteger(price) || price < 0 || price > 4294967295) {
    throw new RequestProblem(400, '상품명, 설명, 가격과 카테고리를 확인해 주세요.');
  }

  let { latitude = null, longitude = null, keptImageIds = [] } = data;
  if (latitude !== null || longitude !== null) {
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
        Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
      throw new RequestProblem(400, '위도와 경도를 모두 올바르게 입력해 주세요.');
    }
    latitude = Math.round(latitude * 1000) / 1000;
    longitude = Math.round(longitude * 1000) / 1000;
  }
  if (!Array.isArray(keptImageIds) || keptImageIds.length > maxImages ||
      !keptImageIds.every((id) => typeof id === 'string' && imageIdPattern.test(id)) ||
      new Set(keptImageIds).size !== keptImageIds.length) {
    throw new RequestProblem(400, '유지할 사진을 확인해 주세요.');
  }
  return { title, description, category, price, latitude, longitude, keptImageIds };
}

function isRaster(buffer) {
  return buffer.subarray(0, 3).equals(Buffer.from([255, 216, 255])) ||
    buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ||
    (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP');
}

async function prepareImages(files) {
  const images = [];
  for (const { buffer } of files) {
    if (!isRaster(buffer)) throw new RequestProblem(400, '사진은 JPG, PNG, WebP만 등록할 수 있어요.');
    try {
      images.push(await sharp(buffer, { limitInputPixels: 24_000_000 })
        .autoOrient().resize(1600, 1600, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 82 }).toBuffer());
    } catch {
      throw new RequestProblem(400, '사진을 열 수 없거나 해상도가 너무 커요.');
    }
  }
  return images;
}


async function replaceImages(db, productId, kept, images) {
  const [old] = await db.execute('SELECT image_id FROM product_images WHERE product_id = ?', [productId]);
  const existing = new Set(old.map((image) => image.image_id));
  if (kept.some((id) => !existing.has(id))) {
    throw new RequestProblem(409, '사진 목록이 변경됐어요. 수정 화면을 다시 열어 주세요.');
  }
  for (const id of existing) {
    if (!kept.includes(id)) {
      await db.execute('DELETE FROM product_images WHERE image_id = ? AND product_id = ?', [id, productId]);
    }
  }
  for (const [order, id] of kept.entries()) {
    await db.execute('UPDATE product_images SET sort_order = ? WHERE image_id = ? AND product_id = ?',
      [order, id, productId]);
  }
  for (const [order, image] of images.entries()) {
    const id = randomUUID();
    await db.execute(
      'INSERT INTO product_images (image_id, product_id, image_url, sort_order, image_data) VALUES (?, ?, ?, ?, ?)',
      [id, productId, '/api/product-images/' + id, kept.length + order, image],
    );
  }
}

function listing(row) {
  return {
    productId: String(row.product_id),
    sellerId: String(row.seller_id),
    title: row.title,
    price: Number(row.price),
    category: row.category,
    status: row.status,
    createdAt: row.created_at,
    thumbnail: row.thumbnail ?? null,
  };
}

function imageUpload(req, res, next) {
  if (!req.is('multipart/form-data')) {
    return res.status(415).json({ message: '상품과 사진을 양식으로 보내 주세요.' });
  }
  return upload(req, res, (error) => {
    if (!error) return next();
    if (error instanceof multer.MulterError) {
      return res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400)
        .json({ message: '사진은 1장당 3MB, 최대 5장까지 등록할 수 있어요.' });
    }
    return res.status(400).json({ message: '상품 첨부 양식을 읽을 수 없어요.' });
  });
}

export function mountMarketplace(app, db) {
  const requireMember = requireMarketWriter(db);

  const requireProductId = (req, res, next) => {
    if (!isId(req.params.id)) return res.status(404).json({ message: '상품을 찾을 수 없어요.' });
    next();
  };

  app.get('/api/categories', async (_req, res) => {
    const [rows] = await db.execute('SELECT DISTINCT category FROM products WHERE category <> ? ORDER BY category', ['']);
    res.json({ items: [...new Set([...categories, ...rows.map((row) => row.category)])] });
  });

  app.get('/api/products', async (req, res) => {
    const { category, before } = req.query;
    if ((category !== undefined && (typeof category !== 'string' || size(category) > 40)) ||
        (before !== undefined && !isId(before))) {
      return res.status(400).json({ message: '상품 조회 조건을 확인해 주세요.' });
    }
    const where = [];
    const parameters = [];
    if (category) { where.push('p.category = ?'); parameters.push(category); }
    if (before) { where.push('p.product_id < ?'); parameters.push(before); }
    const [rows] = await db.execute(
      `SELECT p.product_id, p.seller_id, p.title, p.price, p.category, p.status, p.created_at,
          (SELECT image_url FROM product_images i WHERE i.product_id = p.product_id
           ORDER BY i.sort_order, i.image_id LIMIT 1) AS thumbnail
       FROM products p ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY p.product_id DESC LIMIT 25`, parameters,
    );
    const items = rows.slice(0, 24).map(listing);
    res.json({ items, nextBefore: rows.length > 24 ? items.at(-1).productId : null });
  });

  app.get('/api/products/:id', requireProductId, async (req, res) => {
    const [[row]] = await db.execute(
      `SELECT p.*, u.nickname AS seller_name FROM products p
       JOIN users u ON u.id = p.seller_id WHERE p.product_id = ?`,
      [req.params.id],
    );
    if (!row) return res.status(404).json({ message: '상품을 찾을 수 없어요.' });
    const [images] = await db.execute(
      'SELECT image_id, image_url FROM product_images WHERE product_id = ? ORDER BY sort_order, image_id',
      [req.params.id],
    );
    return res.json({
      ...listing(row),
      description: row.description,
      sellerName: row.seller_name,
      latitude: row.latitude === null ? null : Math.round(Number(row.latitude) * 1000) / 1000,
      longitude: row.longitude === null ? null : Math.round(Number(row.longitude) * 1000) / 1000,
      images: images.map((image) => ({ id: image.image_id, url: image.image_url })),
    });
  });

  app.get('/api/product-images/:id', async (req, res) => {
    if (!imageIdPattern.test(req.params.id)) return res.sendStatus(404);
    const [[image]] = await db.execute('SELECT image_data FROM product_images WHERE image_id = ?', [req.params.id]);
    if (!image) return res.sendStatus(404);
    return res.set({ 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' })
      .type('image/webp').send(image.image_data);
  });

  function saveListing(edit) {
    return async (req, res) => {
      try {
        const data = parseListing(req.body);
        const kept = data.keptImageIds;
        if ((!edit && kept.length) || kept.length + req.files.length > maxImages) {
          throw new RequestProblem(400, '상품 사진은 최대 5장까지 등록할 수 있어요.');
        }
        if (edit) {
          const [[owner]] = await db.execute('SELECT seller_id FROM products WHERE product_id = ?', [req.params.id]);
          if (!owner) throw new RequestProblem(404, '상품을 찾을 수 없어요.');
          if (String(owner.seller_id) !== String(req.member.id)) {
            throw new RequestProblem(403, '작성자만 상품을 수정할 수 있어요.');
          }
        }
        const images = await prepareImages(req.files);
        const values = [data.title, data.description, data.price, data.category, data.latitude, data.longitude];
        const productId = await transaction(db, async (connection) => {
          if (!edit) {
            await connection.execute(
              `INSERT INTO products (seller_id, title, description, price, category, latitude, longitude, status)
               VALUES (?, ?, ?, ?, ?, ?, ?, 'FOR_SALE')`, [String(req.member.id), ...values],
            );
            const [[{ id }]] = await connection.execute('SELECT CAST(LAST_INSERT_ID() AS CHAR) AS id');
            await replaceImages(connection, id, kept, images);
            return id;
          }
          const [[owner]] = await connection.execute(
            'SELECT seller_id FROM products WHERE product_id = ? FOR UPDATE', [req.params.id],
          );
          if (!owner) throw new RequestProblem(404, '상품을 찾을 수 없어요.');
          if (String(owner.seller_id) !== String(req.member.id)) {
            throw new RequestProblem(403, '작성자만 상품을 수정할 수 있어요.');
          }
          await connection.execute(
            `UPDATE products SET title = ?, description = ?, price = ?, category = ?,
             latitude = ?, longitude = ?, updated_at = CURRENT_TIMESTAMP WHERE product_id = ?`,
            [...values, req.params.id],
          );
          await replaceImages(connection, req.params.id, kept, images);
          return req.params.id;
        });
        return res.status(edit ? 200 : 201).json({ productId });
      } catch (error) {
        if (error instanceof RequestProblem) return res.status(error.status).json({ message: error.message });
        throw error;
      }
    };
  }
  app.post('/api/products', requireMember, imageUpload, saveListing(false));
  app.patch('/api/products/:id', requireProductId, requireMember, imageUpload, saveListing(true));

  app.get('/api/products/:id/comments', requireProductId, async (req, res) => {
    const { before } = req.query;
    if (before !== undefined && !isId(before)) {
      return res.status(400).json({ message: '댓글 조회 조건을 확인해 주세요.' });
    }
    const [[product]] = await db.execute('SELECT product_id FROM products WHERE product_id = ?', [req.params.id]);
    if (!product) return res.status(404).json({ message: '상품을 찾을 수 없어요.' });
    const parameters = before ? [req.params.id, before] : [req.params.id];
    const [rows] = await db.execute(
      `SELECT c.comment_id, c.content, c.created_at, u.nickname
       FROM product_comments c JOIN users u ON u.id = c.author_id
       WHERE c.product_id = ? ${before ? 'AND c.comment_id < ?' : ''}
       ORDER BY c.comment_id DESC LIMIT 31`, parameters,
    );
    const items = rows.slice(0, 30).map((row) => ({
      id: String(row.comment_id), content: row.content, nickname: row.nickname, createdAt: row.created_at,
    }));
    return res.json({ items, nextBefore: rows.length > 30 ? items.at(-1).id : null });
  });

  app.post('/api/products/:id/comments', requireProductId, requireMember, async (req, res) => {
    const content = cleanText(req.body?.content);
    if (!content || size(content) > 500) {
      return res.status(400).json({ message: '댓글을 1~500자로 입력해 주세요.' });
    }
    const [result] = await db.execute(
      `INSERT INTO product_comments (product_id, author_id, content)
       SELECT product_id, ?, ? FROM products WHERE product_id = ?`,
      [String(req.member.id), content, req.params.id],
    );
    if (!result.affectedRows) return res.status(404).json({ message: '상품을 찾을 수 없어요.' });
    return res.status(201).json({ message: '댓글을 등록했어요.' });
  });
}
