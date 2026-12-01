import { getSessionUser, requireMarketWriter } from './auth.js';
import { isId, transaction } from './db-utils.js';

const roomDetails = `SELECT r.id, r.product_id, r.buyer_id, r.seller_id, p.title, p.price,
       p.status AS product_status, buyer.nickname AS buyer_name, seller.nickname AS seller_name,
       (SELECT image_url FROM product_images i WHERE i.product_id = p.id
        ORDER BY i.sort_order, i.id LIMIT 1) AS photo
       FROM chat_rooms r JOIN products p ON p.id = r.product_id
       JOIN users buyer ON buyer.id = r.buyer_id JOIN users seller ON seller.id = r.seller_id`;

function publicRoom(row, viewerId) {
  const isSeller = String(row.seller_id) === viewerId;
  return {
    id: String(row.id), productId: String(row.product_id), seller: row.seller_name,
    counterpart: isSeller ? row.buyer_name : row.seller_name, isSeller,
    title: row.title, price: Number(row.price), photo: row.photo,
    productVisible: row.product_status !== 'hidden',
  };
}

const missingRoom = (res) => res.status(404).json({ message: '채팅방을 찾을 수 없어요.' });
const membershipSql = 'SELECT id FROM chat_rooms WHERE id = ? AND (buyer_id = ? OR seller_id = ?)';

export function mountChat(app, db) {
  const write = requireMarketWriter(db);
  const read = async (req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    req.member = await getSessionUser(db, req);
    if (!req.member) return res.status(401).json({ message: '로그인이 필요해요.' });
    next();
  };

  async function memberRoom(req, res, next) {
    const id = req.params.id;
    const me = String(req.member.id);
    if (!isId(id)) return missingRoom(res);
    const [[room]] = await db.execute(membershipSql, [id, me, me]);
    if (!room) return missingRoom(res);
    next();
  }

  app.post('/api/products/:id/chat', write, async (req, res) => {
    const productId = req.params.id;
    const buyerId = String(req.member.id);
    if (!isId(productId)) return res.status(404).json({ message: '상품을 찾을 수 없어요.' });
    const [[product]] = await db.execute("SELECT seller_id FROM products WHERE id = ? AND status <> 'hidden'", [productId]);
    if (!product) return res.status(404).json({ message: '상품을 찾을 수 없어요.' });
    if (String(product.seller_id) === buyerId) {
      return res.status(403).json({ message: '자신의 상품에는 채팅을 시작할 수 없어요.' });
    }
    try {
      await db.execute(
        `INSERT INTO chat_rooms (product_id, buyer_id, seller_id)
         SELECT id, ?, seller_id FROM products WHERE id = ? AND status <> 'hidden' AND seller_id <> ?`,
        [buyerId, productId, buyerId],
      );
    } catch (error) {
      if (error.code !== 'ER_DUP_ENTRY') throw error;
    }
    const [[room]] = await db.execute('SELECT id FROM chat_rooms WHERE product_id = ? AND buyer_id = ?', [productId, buyerId]);
    if (!room) return missingRoom(res);
    return res.json({ id: String(room.id) });
  });

  app.get('/api/chats', read, async (req, res) => {
    const me = String(req.member.id);
    const { before } = req.query;
    if (before !== undefined && !isId(before)) return res.status(400).json({ message: '채팅 목록을 다시 열어 주세요.' });
    const [rows] = await db.execute(
      `${roomDetails} WHERE (r.buyer_id = ? OR r.seller_id = ?)
       ${before ? 'AND r.id < ?' : ''} ORDER BY r.id DESC LIMIT 31`,
      [me, me, ...(before ? [before] : [])],
    );
    const items = rows.slice(0, 30).map((row) => publicRoom(row, me));
    return res.json({ items, nextBefore: rows.length > 30 ? items.at(-1).id : null });
  });

  app.get('/api/chats/unread-status', read, async (req, res) => {
    const me = String(req.member.id);
    const [[row]] = await db.execute(
      `SELECT EXISTS (
         SELECT 1 FROM chat_rooms r
         JOIN chat_messages m ON m.room_id = r.id
         LEFT JOIN chat_room_reads rr ON rr.room_id = r.id AND rr.user_id = ?
         WHERE (r.buyer_id = ? OR r.seller_id = ?)
           AND m.sender_id <> ?
           AND m.id > COALESCE(rr.last_read_message_id, 0)
       ) AS has_unread`,
      [me, me, me, me],
    );
    return res.json({ hasUnread: Number(row.has_unread) === 1 });
  });

  app.get('/api/chats/:id', read, async (req, res) => {
    const id = req.params.id;
    const me = String(req.member.id);
    if (!isId(id)) return missingRoom(res);
    const [[room]] = await db.execute(`${roomDetails} WHERE r.id = ? AND (r.buyer_id = ? OR r.seller_id = ?)`, [id, me, me]);
    if (!room) return missingRoom(res);
    return res.json(publicRoom(room, me));
  });

  app.get('/api/chats/:id/messages', read, memberRoom, async (req, res) => {
    const { before, after } = req.query;
    if ((before !== undefined && !isId(before)) || (after !== undefined && !isId(after)) || (before && after)) {
      return res.status(400).json({ message: '채팅방을 다시 열어 주세요.' });
    }
    const cursor = after ?? before;
    const [rows] = await db.execute(
      `SELECT id, sender_id, content, created_at FROM chat_messages WHERE room_id = ?
       ${after ? 'AND id > ?' : before ? 'AND id < ?' : ''} ORDER BY id ${after ? 'ASC' : 'DESC'} LIMIT 51`,
      [req.params.id, ...(cursor ? [cursor] : [])],
    );
    const page = rows.slice(0, 50);
    if (!after) page.reverse();
    const items = page.map((row) => ({
      id: String(row.id), mine: String(row.sender_id) === String(req.member.id),
      content: row.content, createdAt: row.created_at,
    }));
    return res.json({ items, hasMore: rows.length > 50 });
  });

  app.post('/api/chats/:id/read', write, async (req, res) => {
    const roomId = req.params.id;
    const lastReadMessageId = req.body?.lastReadMessageId;
    if (!isId(roomId) || !isId(lastReadMessageId)) return missingRoom(res);
    const me = String(req.member.id);
    const [[message]] = await db.execute(
      'SELECT id FROM chat_messages WHERE room_id = ? AND id = ?',
      [roomId, lastReadMessageId],
    );
    if (!message) return missingRoom(res);
    const [[room]] = await db.execute(membershipSql, [roomId, me, me]);
    if (!room) return missingRoom(res);
    await db.execute(
      `INSERT INTO chat_room_reads (room_id, user_id, last_read_message_id)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE
         last_read_message_id = GREATEST(last_read_message_id, VALUES(last_read_message_id)),
         updated_at = CURRENT_TIMESTAMP`,
      [roomId, me, lastReadMessageId],
    );
    return res.status(204).end();
  });

  app.post('/api/chats/:id/messages', write, async (req, res) => {
    const id = req.params.id;
    if (!isId(id)) return missingRoom(res);
    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
    if (!content || [...content].length > 500) return res.status(400).json({ message: '메시지를 1~500자로 입력해 주세요.' });
    const me = String(req.member.id);
    const saved = await transaction(db, async (connection) => {
      // Keep message IDs in commit order within the room for cursor-based refresh.
      const [[room]] = await connection.execute(membershipSql + ' FOR UPDATE', [id, me, me]);
      if (!room) return false;
      await connection.execute('INSERT INTO chat_messages (room_id, sender_id, content) VALUES (?, ?, ?)',
        [id, me, content]);
      return true;
    });
    if (!saved) return missingRoom(res);
    return res.status(201).json({ sent: true });
  });
}
