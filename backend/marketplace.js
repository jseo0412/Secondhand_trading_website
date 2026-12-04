import multer from 'multer';
import sharp from 'sharp';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getSessionUser, requireMarketWriter } from './auth.js';
import { isId, transaction } from './db-utils.js';
import { maxProductImages as maxImages, maxProductImageMB, maxProductImageBytes } from './public/photo-limits.js';

export const listingStatus = { selling: 'FOR_SALE', reserved: 'RESERVED', sold: 'SOLD' };
const upload = multer({
  storage: multer.diskStorage({ destination: (req, _file, done) => done(null, req.uploadDirectory) }),
  limits: { files: maxImages, fileSize: maxProductImageBytes + 1, fields: 1, fieldSize: 24 * 1024 },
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
  const locationName = cleanText(data?.locationName);
  const price = data?.price;
  if (!title || size(title) > 120 || !description || size(description) > 3000 ||
      !category || size(category) > 50 || !locationName || size(locationName) > 100 ||
      !Number.isInteger(price) || price < 0 || price > 999999999999) {
    throw new RequestProblem(400, '상품명, 설명, 가격, 카테고리와 거래 지역을 확인해 주세요.');
  }

  const { keptImageIds = [] } = data;
  if (!Array.isArray(keptImageIds) || keptImageIds.length > maxImages ||
      !keptImageIds.every(isId) ||
      new Set(keptImageIds).size !== keptImageIds.length) {
    throw new RequestProblem(400, '유지할 사진을 확인해 주세요.');
  }
  return { title, description, category, locationName, price, keptImageIds };
}

function isRaster(buffer) {
  return buffer.subarray(0, 3).equals(Buffer.from([255, 216, 255])) ||
    buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ||
    (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP');
}

async function prepareImages(files) {
  const images = [];
  for (const { path } of files) {
    const header = Buffer.alloc(12);
    const file = await open(path, 'r');
    try {
      await file.read(header);
    } finally {
      await file.close();
    }
    if (!isRaster(header)) throw new RequestProblem(400, '사진은 JPG, PNG, WebP만 등록할 수 있어요.');
    try {
      images.push(await sharp(path, { limitInputPixels: 50_000_000 })
        .autoOrient().resize(1600, 1600, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 82 }).toBuffer());
    } catch {
      throw new RequestProblem(400, '사진을 열 수 없거나 해상도가 너무 커요.');
    }
  }
  return images;
}


async function replaceImages(db, productId, kept, images) {
  const [old] = await db.execute('SELECT id FROM product_images WHERE product_id = ?', [productId]);
  const existing = new Set(old.map((image) => String(image.id)));
  if (kept.some((id) => !existing.has(id))) {
    throw new RequestProblem(409, '사진 목록이 변경됐어요. 수정 화면을 다시 열어 주세요.');
  }
  for (const id of existing) {
    if (!kept.includes(id)) {
      await db.execute('DELETE FROM product_images WHERE id = ? AND product_id = ?', [id, productId]);
    }
  }
  for (const [order, id] of kept.entries()) {
    await db.execute('UPDATE product_images SET sort_order = ? WHERE id = ? AND product_id = ?',
      [order, id, productId]);
  }
  for (const [order, image] of images.entries()) {
    await db.execute(
      'INSERT INTO product_images (product_id, image_url, sort_order, image_data) VALUES (?, ?, ?, ?)',
      [productId, '', kept.length + order, image],
    );
    const [[{ id }]] = await db.execute('SELECT CAST(LAST_INSERT_ID() AS CHAR) AS id');
    await db.execute('UPDATE product_images SET image_url = ? WHERE id = ?',
      ['/api/product-images/' + id, id]);
  }
}

function listing(row) {
  return {
    productId: String(row.product_id),
    sellerId: String(row.seller_id),
    title: row.title,
    price: Number(row.price),
    category: row.category,
    status: listingStatus[row.status],
    condition: row.product_condition,
    locationName: row.location_name,
    createdAt: row.created_at,
    thumbnail: row.thumbnail ?? null,
  };
}

async function discardUpload(req) {
  if (!req.uploadDirectory) return;
  await rm(req.uploadDirectory, { recursive: true, force: true })
    .catch((error) => console.error('Product upload cleanup failed:', error.code));
}

async function imageUpload(req, res, next) {
  if (!req.is('multipart/form-data')) {
    return res.status(415).json({ message: '상품과 사진을 양식으로 보내 주세요.' });
  }
  req.uploadDirectory = await mkdtemp(join(tmpdir(), 'market-photos-'));
  return upload(req, res, async (error) => {
    if (!error) return next();
    await discardUpload(req);
    if (res.destroyed) return;
    if (error instanceof multer.MulterError) {
      return res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400)
        .json({ message: `사진은 1장당 ${maxProductImageMB}MB, 최대 ${maxImages}장까지 등록할 수 있어요.` });
    }
    if (error.code === 'ENOSPC' || error.code === 'EACCES') return next(error);
    return res.status(400).json({ message: '상품 첨부 양식을 읽을 수 없어요.' });
  });
}

export function mountMarketplace(app, db, locateProduct = async () => null) {
  const requireMember = requireMarketWriter(db);

  const requireProductId = (req, res, next) => {
    if (!isId(req.params.id)) return res.status(404).json({ message: '상품을 찾을 수 없어요.' });
    next();
  };

  app.get('/api/categories', async (_req, res) => {
    const [rows] = await db.execute('SELECT name FROM categories WHERE is_active = 1 ORDER BY sort_order, id');
    res.json({ items: rows.map((row) => row.name) });
  });

  app.get('/api/products', async (req, res) => {
    const { category, before, q, region, minPrice, maxPrice, condition = 'all', status = 'all' } = req.query;
    const stringParams = [category, before, q, region, minPrice, maxPrice, condition, status];
    if (stringParams.some((value) => value !== undefined && typeof value !== 'string') ||
        (category !== undefined && size(category) > 50) ||
        (before !== undefined && !isId(before)) || size(q ?? '') > 80 || size(region ?? '') > 100 ||
        !['all', 'new', 'like_new', 'good', 'fair'].includes(condition) ||
        !['all', 'FOR_SALE', 'RESERVED', 'SOLD'].includes(status) ||
        (minPrice !== undefined && !/^\d{1,12}$/.test(minPrice)) ||
        (maxPrice !== undefined && !/^\d{1,12}$/.test(maxPrice)) ||
        (minPrice !== undefined && maxPrice !== undefined && Number(minPrice) > Number(maxPrice))) {
      return res.status(400).json({ message: '상품 조회 조건을 확인해 주세요.' });
    }
    const where = ["p.status <> 'hidden'"];
    const parameters = [];
    if (category) { where.push('c.name = ?'); parameters.push(category); }
    if (before) { where.push('p.id < ?'); parameters.push(before); }
    if (q?.trim()) {
      where.push('(p.title LIKE ? OR p.description LIKE ?)');
      parameters.push('%' + q.trim() + '%', '%' + q.trim() + '%');
    }
    if (region?.trim()) { where.push('p.location_name LIKE ?'); parameters.push('%' + region.trim() + '%'); }
    if (minPrice !== undefined) { where.push('p.price >= ?'); parameters.push(Number(minPrice)); }
    if (maxPrice !== undefined) { where.push('p.price <= ?'); parameters.push(Number(maxPrice)); }
    if (condition !== 'all') { where.push('p.product_condition = ?'); parameters.push(condition); }
    const databaseStatus = { FOR_SALE: 'selling', RESERVED: 'reserved', SOLD: 'sold' }[status];
    if (databaseStatus) { where.push('p.status = ?'); parameters.push(databaseStatus); }
    const [rows] = await db.execute(
      `SELECT p.id AS product_id, p.seller_id, p.title, p.price, c.name AS category,
          p.product_condition, p.location_name, p.status, p.created_at,
          (SELECT image_url FROM product_images i WHERE i.product_id = p.id
           ORDER BY i.sort_order, i.id LIMIT 1) AS thumbnail
       FROM products p JOIN categories c ON c.id = p.category_id WHERE ${where.join(' AND ')}
       ORDER BY p.id DESC LIMIT 25`, parameters,
    );
    const items = rows.slice(0, 24).map(listing);
    res.json({ items, nextBefore: rows.length > 24 ? items.at(-1).productId : null });
  });

  app.get('/api/products/:id', requireProductId, async (req, res) => {
    const [[row]] = await db.execute(
      `SELECT p.*, p.id AS product_id, c.name AS category, u.nickname AS seller_name FROM products p
       JOIN categories c ON c.id = p.category_id
       JOIN users u ON u.id = p.seller_id WHERE p.id = ? AND p.status <> 'hidden'`,
      [req.params.id],
    );
    if (!row) return res.status(404).json({ message: '상품을 찾을 수 없어요.' });
    const [images] = await db.execute(
      'SELECT id, image_url FROM product_images WHERE product_id = ? ORDER BY sort_order, id',
      [req.params.id],
    );
    return res.json({
      ...listing(row),
      description: row.description,
      locationName: row.location_name,
      sellerName: row.seller_name,
      latitude: row.latitude == null ? null : Math.round(Number(row.latitude) * 1000) / 1000,
      longitude: row.longitude == null ? null : Math.round(Number(row.longitude) * 1000) / 1000,
      images: images.map((image) => ({ id: String(image.id), url: image.image_url })),
    });
  });

  app.get('/api/product-images/:id', async (req, res) => {
    if (!isId(req.params.id)) return res.sendStatus(404);
    const [[image]] = await db.execute(
      `SELECT i.image_data FROM product_images i JOIN products p ON p.id = i.product_id
       WHERE i.id = ? AND p.status <> 'hidden'`, [req.params.id],
    );
    if (!image?.image_data) return res.sendStatus(404);
    return res.set({ 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' })
      .type('image/webp').send(image.image_data);
  });

  function saveListing(edit) {
    return async (req, res) => {
      try {
        const data = parseListing(req.body);
        const kept = data.keptImageIds;
        if (req.files.some((file) => file.size > maxProductImageBytes)) {
          throw new RequestProblem(413, `상품 사진은 한 장당 ${maxProductImageMB}MB까지 등록할 수 있어요.`);
        }
        if ((!edit && kept.length) || kept.length + req.files.length > maxImages) {
          throw new RequestProblem(400, `상품 사진은 최대 ${maxImages}장까지 등록할 수 있어요.`);
        }
        if (edit) {
          const [[owner]] = await db.execute('SELECT seller_id FROM products WHERE id = ? AND status <> \'hidden\'', [req.params.id]);
          if (!owner) throw new RequestProblem(404, '상품을 찾을 수 없어요.');
          if (String(owner.seller_id) !== String(req.member.id)) {
            throw new RequestProblem(403, '작성자만 상품을 수정할 수 있어요.');
          }
        }
        const images = await prepareImages(req.files);
        const coordinates = await locateProduct(data.locationName);
        const productId = await transaction(db, async (connection) => {
          const [[category]] = await connection.execute(
            'SELECT id FROM categories WHERE name = ? AND is_active = 1', [data.category],
          );
          if (!category) throw new RequestProblem(400, '사용할 수 있는 카테고리를 선택해 주세요.');
          const values = [data.title, data.description, data.price, category.id,
            data.locationName];
          if (!edit) {
            await connection.execute(
              `INSERT INTO products (seller_id, title, description, price, category_id, location_name)
               VALUES (?, ?, ?, ?, ?, ?)`, [String(req.member.id), ...values],
            );
            const [[{ id }]] = await connection.execute('SELECT CAST(LAST_INSERT_ID() AS CHAR) AS id');
            if (coordinates) {
              await connection.execute('UPDATE products SET latitude = ?, longitude = ? WHERE id = ?',
                [coordinates.latitude, coordinates.longitude, id]);
            }
            await replaceImages(connection, id, kept, images);
            return id;
          }
          const [[owner]] = await connection.execute(
            'SELECT seller_id, location_name FROM products WHERE id = ? AND status <> \'hidden\' FOR UPDATE', [req.params.id],
          );
          if (!owner) throw new RequestProblem(404, '상품을 찾을 수 없어요.');
          if (String(owner.seller_id) !== String(req.member.id)) {
            throw new RequestProblem(403, '작성자만 상품을 수정할 수 있어요.');
          }
          await connection.execute(
            `UPDATE products SET title = ?, description = ?, price = ?, category_id = ?, location_name = ?,
             updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
            [...values, req.params.id],
          );
          if (coordinates || owner.location_name !== data.locationName) {
            await connection.execute('UPDATE products SET latitude = ?, longitude = ? WHERE id = ?',
              [coordinates?.latitude ?? null, coordinates?.longitude ?? null, req.params.id]);
          }
          await replaceImages(connection, req.params.id, kept, images);
          return req.params.id;
        });
        return res.status(edit ? 200 : 201).json({ productId });
      } catch (error) {
        if (error instanceof RequestProblem) return res.status(error.status).json({ message: error.message });
        throw error;
      } finally {
        await discardUpload(req);
      }
    };
  }
  app.post('/api/products', requireMember, imageUpload, saveListing(false));
  app.patch('/api/products/:id', requireProductId, requireMember, imageUpload, saveListing(true));

  app.delete('/api/products/:id', requireProductId, requireMember, async (req, res) => {
    const [result] = await db.execute(
      `UPDATE products SET status = 'hidden'
       WHERE id = ? AND seller_id = ? AND status <> 'hidden'`,
      [req.params.id, String(req.member.id)],
    );
    if (!result.affectedRows) return res.status(404).json({ message: '삭제할 수 있는 상품을 찾을 수 없어요.' });
    return res.sendStatus(204);
  });

  app.get('/api/products/:id/comments', requireProductId, async (req, res) => {
    const { before } = req.query;
    if (before !== undefined && !isId(before)) {
      return res.status(400).json({ message: '댓글 조회 조건을 확인해 주세요.' });
    }
    const [[product]] = await db.execute('SELECT id FROM products WHERE id = ? AND status <> \'hidden\'', [req.params.id]);
    if (!product) return res.status(404).json({ message: '상품을 찾을 수 없어요.' });
    res.set('Cache-Control', 'no-store');
    const viewer = await getSessionUser(db, req);
    const parameters = before ? [req.params.id, before] : [req.params.id];
    const [rows] = await db.execute(
      `SELECT c.comment_id, c.author_id, c.content, c.created_at, u.nickname
       FROM product_comments c JOIN users u ON u.id = c.author_id
       WHERE c.product_id = ? ${before ? 'AND c.comment_id < ?' : ''}
       ORDER BY c.comment_id DESC LIMIT 31`, parameters,
    );
    const items = rows.slice(0, 30).map((row) => ({
      id: String(row.comment_id), content: row.content, nickname: row.nickname, createdAt: row.created_at,
      canEdit: Boolean(viewer && String(viewer.id) === String(row.author_id)),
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
       SELECT id, ?, ? FROM products WHERE id = ? AND status <> 'hidden'`,
      [String(req.member.id), content, req.params.id],
    );
    if (!result.affectedRows) return res.status(404).json({ message: '상품을 찾을 수 없어요.' });
    return res.status(201).json({ message: '댓글을 등록했어요.' });
  });

  const commentPath = '/api/products/:id/comments/:commentId';
  const visibleProduct = `EXISTS (SELECT 1 FROM products p WHERE p.id = ? AND p.status <> 'hidden')`;
  function commentScope(req) {
    return [req.params.commentId, req.params.id, String(req.member.id), req.params.id];
  }

  app.patch(commentPath, requireProductId, requireMember, async (req, res) => {
    if (!isId(req.params.commentId)) return res.sendStatus(404);
    const content = cleanText(req.body?.content);
    if (!content || size(content) > 500) {
      return res.status(400).json({ message: '댓글을 1~500자로 입력해 주세요.' });
    }
    const [result] = await db.execute(
      `UPDATE product_comments SET content = ?
       WHERE comment_id = ? AND product_id = ? AND author_id = ? AND ${visibleProduct}`,
      [content, ...commentScope(req)],
    );
    if (!result.affectedRows) return res.status(404).json({ message: '수정할 수 있는 댓글을 찾을 수 없어요.' });
    return res.json({ content });
  });

  app.delete(commentPath, requireProductId, requireMember, async (req, res) => {
    if (!isId(req.params.commentId)) return res.sendStatus(404);
    const [result] = await db.execute(
      `DELETE FROM product_comments
       WHERE comment_id = ? AND product_id = ? AND author_id = ? AND ${visibleProduct}`,
      commentScope(req),
    );
    if (!result.affectedRows) return res.status(404).json({ message: '삭제할 수 있는 댓글을 찾을 수 없어요.' });
    return res.sendStatus(204);
  });
}
