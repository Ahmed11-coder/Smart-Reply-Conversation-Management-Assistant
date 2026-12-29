import { FILTERS, STAGES } from '../domain.js';
import { all, get, run } from '../db.js';
import { httpError } from '../httpError.js';
import { nowIso, previewText } from '../text.js';
import { describeMessaging, getAdapter } from '../adapters/messaging.js';
import { getProductDtosByCodes, listCatalogCodes } from '../catalog/store.js';
import { detectProductCodes, resolveCatalogCode } from './detectProducts.js';
import { assessFollowUp } from './followUp.js';
import { generateReplies } from './replyEngine.js';

const REOPEN_ON_INCOMING = new Set([
  'new',
  'waiting_reply',
  'awaiting_customer',
  'follow_up',
  'not_interested',
  'order_confirmed',
]);
const ADVANCE_ON_OUTGOING = new Set(['new', 'waiting_reply', 'awaiting_customer', 'follow_up']);

function validateBody(body, emptyMessage) {
  const text = String(body ?? '').replace(/\u0000/g, '').trim();
  if (!text) throw httpError(400, emptyMessage, 'EMPTY_MESSAGE');
  if (text.length > 4000) throw httpError(400, 'الرسالة طويلة زيادة.', 'MESSAGE_TOO_LONG');
  return text;
}

export function getConversationRow(db, id) {
  return get(db, 'SELECT * FROM conversations WHERE id = ?', [id]);
}

function mustConversation(db, id) {
  const row = getConversationRow(db, id);
  if (!row) throw httpError(404, 'المحادثة مش موجودة.', 'NOT_FOUND');
  return row;
}

function toMessageDto(row) {
  return {
    id: row.id,
    direction: row.direction,
    body: row.body,
    deliveryStatus: row.delivery_status,
    adapter: row.adapter,
    sentViaFacebook: Number(row.sent_via_facebook) === 1,
    createdAt: row.created_at,
  };
}

function toConversationDto(row, extras = {}) {
  const dto = {
    id: row.id,
    customerName: row.customer_name,
    channel: row.channel,
    stage: row.stage,
    unread: Boolean(row.unread),
    important: Boolean(row.important),
    snoozedUntil: row.snoozed_until,
    lastMessagePreview: row.last_message_preview,
    lastMessageAt: row.last_message_at,
    lastDirection: row.last_direction,
    lastInboundAt: row.last_inbound_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    productCount: extras.productCount || 0,
    productCodes: extras.productCodes || [],
  };
  dto.followUp = assessFollowUp(dto);
  return dto;
}

function productMap(db) {
  const links = all(
    db,
    `SELECT conversation_id, product_code
     FROM conversation_products
     WHERE removed = 0
     ORDER BY position, created_at`,
  );
  const grouped = new Map();
  for (const link of links) {
    const codes = grouped.get(link.conversation_id) || [];
    codes.push(link.product_code);
    grouped.set(link.conversation_id, codes);
  }
  return grouped;
}

function priority(item, now) {
  if (item.snoozedUntil && new Date(item.snoozedUntil).getTime() > now) return 50;
  if (item.unread || item.stage === 'new' || item.stage === 'waiting_reply') return 0;
  if (item.followUp.eligible && item.followUp.withinWindow && item.followUp.bucket === '24h') return 1;
  if (item.followUp.eligible && item.followUp.withinWindow) return 2;
  if (item.stage === 'missing_info') return 3;
  if (item.stage === 'chose_color') return 4;
  if (item.important && item.stage !== 'order_confirmed' && item.stage !== 'not_interested') return 5;
  if (item.followUp.eligible && item.followUp.outsideWindow) return 6;
  if (item.stage === 'awaiting_customer') return 7;
  if (item.stage === 'order_confirmed') return 8;
  if (item.stage === 'not_interested') return 9;
  return 7;
}

function activityTime(item) {
  return new Date(item.lastMessageAt || item.createdAt).getTime() || 0;
}

function matchesFilter(item, filter) {
  if (filter === 'all') return true;
  if (filter === 'unread') return item.unread || item.stage === 'new';
  if (filter === 'waiting_reply') return item.stage === 'waiting_reply';
  if (filter === 'follow_up') return item.followUp.eligible || item.stage === 'follow_up';
  return item.stage === filter;
}

export function listConversations(db, { filter = 'all', query = '' } = {}) {
  if (!FILTERS.includes(filter)) throw httpError(400, 'الفلتر مش معروف.', 'BAD_FILTER');
  const grouped = productMap(db);
  const items = all(db, 'SELECT * FROM conversations').map((row) => {
    const codes = grouped.get(row.id) || [];
    return toConversationDto(row, { productCount: codes.length, productCodes: codes });
  });
  const needle = String(query || '').trim().toLowerCase();
  const now = Date.now();
  const conversations = items
    .filter((item) => matchesFilter(item, filter))
    .filter((item) => {
      if (!needle) return true;
      const haystack = `${item.customerName} ${item.lastMessagePreview || ''} ${item.productCodes.join(' ')}`.toLowerCase();
      return haystack.includes(needle);
    })
    .sort((a, b) => {
      const diff = priority(a, now) - priority(b, now);
      if (diff !== 0) return diff;
      const left = activityTime(a);
      const right = activityTime(b);
      return priority(a, now) === 0 ? left - right : right - left;
    });
  return {
    conversations,
    unreadCount: items.filter((item) => item.unread || item.stage === 'new').length,
  };
}

export function syncDetectedProducts(db, conversationId) {
  const catalogCodes = listCatalogCodes(db);
  const messages = all(
    db,
    `SELECT body FROM messages
     WHERE conversation_id = ? AND direction = 'in'
     ORDER BY created_at ASC, rowid ASC`,
    [conversationId],
  );
  const known = [];
  const unknown = [];
  const ambiguous = [];
  for (const message of messages) {
    const detected = detectProductCodes(message.body, catalogCodes);
    for (const code of detected.known) if (!known.includes(code)) known.push(code);
    for (const code of detected.unknown) if (!unknown.includes(code)) unknown.push(code);
    for (const code of detected.ambiguous) if (!ambiguous.includes(code)) ambiguous.push(code);
  }
  const existing = new Set(
    all(db, 'SELECT product_code FROM conversation_products WHERE conversation_id = ?', [conversationId]).map(
      (row) => row.product_code,
    ),
  );
  let position = get(
    db,
    'SELECT COALESCE(MAX(position), 0) AS n FROM conversation_products WHERE conversation_id = ?',
    [conversationId],
  ).n;
  const insert = db.prepare(
    `INSERT INTO conversation_products
      (conversation_id, product_code, source, removed, position, created_at)
     VALUES (?, ?, 'auto', 0, ?, ?)`,
  );
  const at = nowIso();
  for (const code of known) {
    if (existing.has(code)) continue;
    position += 1;
    insert.run(conversationId, code, position, at);
  }
  return { known, unknown, ambiguous };
}

function orderedProducts(db, conversationId) {
  const links = all(
    db,
    `SELECT product_code, source FROM conversation_products
     WHERE conversation_id = ? AND removed = 0
     ORDER BY position, created_at`,
    [conversationId],
  );
  const byCode = new Map(getProductDtosByCodes(db, links.map((link) => link.product_code)).map((product) => [product.code, product]));
  return links.map((link) => {
    const product = byCode.get(link.product_code);
    if (!product) {
      return {
        code: link.product_code,
        name: link.product_code,
        found: false,
        active: false,
        colors: [],
        source: link.source,
        price: null,
        material: null,
        length: null,
        chestWidth: null,
        weightMin: null,
        weightMax: null,
        description: null,
        imageUrl: null,
      };
    }
    return { ...product, source: link.source };
  });
}

function touchConversation(db, conversationId, { body, createdAt, direction }) {
  const conversation = mustConversation(db, conversationId);
  const nextAt = new Date(createdAt).getTime();
  const lastAt = conversation.last_message_at ? new Date(conversation.last_message_at).getTime() : 0;
  if (!conversation.last_message_at || nextAt >= lastAt) {
    run(
      db,
      `UPDATE conversations
       SET last_message_preview = ?, last_message_at = ?, last_direction = ?, updated_at = ?
       WHERE id = ?`,
      [previewText(body), createdAt, direction, createdAt, conversationId],
    );
  }
  if (direction === 'in') {
    const inboundAt = conversation.last_inbound_at ? new Date(conversation.last_inbound_at).getTime() : 0;
    if (!conversation.last_inbound_at || nextAt >= inboundAt) {
      run(db, 'UPDATE conversations SET last_inbound_at = ? WHERE id = ?', [createdAt, conversationId]);
    }
  }
}

export function setStage(db, id, stage) {
  if (!STAGES.includes(stage)) throw httpError(400, 'حالة المحادثة غير معروفة.', 'BAD_STAGE');
  const conversation = mustConversation(db, id);
  if (conversation.stage === stage) return;
  const at = nowIso();
  run(db, 'UPDATE conversations SET stage = ?, updated_at = ? WHERE id = ?', [stage, at, id]);
  run(
    db,
    `INSERT INTO stage_events (id, conversation_id, from_stage, to_stage, created_at)
     VALUES (?, ?, ?, ?, ?)`,
    [crypto.randomUUID(), id, conversation.stage, stage, at],
  );
}

function applyIncomingEffects(db, id) {
  const conversation = mustConversation(db, id);
  run(db, 'UPDATE conversations SET unread = 1, snoozed_until = NULL, updated_at = ? WHERE id = ?', [nowIso(), id]);
  if (REOPEN_ON_INCOMING.has(conversation.stage)) setStage(db, id, 'waiting_reply');
}

function applyOutgoingEffects(db, id) {
  const conversation = mustConversation(db, id);
  run(db, 'UPDATE conversations SET unread = 0, updated_at = ? WHERE id = ?', [nowIso(), id]);
  if (ADVANCE_ON_OUTGOING.has(conversation.stage)) setStage(db, id, 'awaiting_customer');
}

function existingClientMessage(db, clientMessageId) {
  if (!clientMessageId) return null;
  const row = get(db, 'SELECT * FROM messages WHERE client_message_id = ?', [clientMessageId]);
  return row ? toMessageDto(row) : null;
}

export function recordSimulatedMessage(db, input) {
  const conversation = mustConversation(db, input.conversationId);
  const text = validateBody(input.body, 'اكتبي الرسالة الأول.');
  const direction = input.direction === 'out' ? 'out' : 'in';
  const deliveryStatus = direction === 'out' ? 'simulated_saved' : 'received';
  const adapter = 'simulated';
  if (direction === 'out' && input.deliveryStatus && input.deliveryStatus !== 'simulated_saved') {
    throw httpError(500, 'تم إيقاف الإرسال لأن الحالة مش متأكد إنها تجريبية. مفيش رسالة اتسجلت كأنها اتبعتت على فيسبوك.', 'UNSAFE_DELIVERY_STATE');
  }
  if (conversation.channel !== 'simulated') {
    throw httpError(400, 'المحادثة دي مش تجريبية، وإرسال ماسنجر الحقيقي لسه مش متفعل.', 'CHANNEL_NOT_SIMULATED');
  }
  const existing = existingClientMessage(db, input.clientMessageId);
  if (existing) return { message: existing, idempotent: true, changed: existing.body !== text };
  const createdAt = input.createdAt || nowIso();
  const id = input.id || crypto.randomUUID();
  try {
    run(
      db,
      `INSERT INTO messages (
        id, conversation_id, direction, body, delivery_status, adapter, sent_via_facebook, client_message_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      [id, input.conversationId, direction, text, deliveryStatus, adapter, input.clientMessageId || null, createdAt],
    );
  } catch (error) {
    const raced = existingClientMessage(db, input.clientMessageId);
    if (raced && String(error.message).includes('UNIQUE')) {
      return { message: raced, idempotent: true, changed: raced.body !== text };
    }
    throw error;
  }
  touchConversation(db, input.conversationId, { body: text, createdAt, direction });
  if (input.applyStage !== false) {
    if (direction === 'in') applyIncomingEffects(db, input.conversationId);
    else applyOutgoingEffects(db, input.conversationId);
  }
  syncDetectedProducts(db, input.conversationId);
  return { message: toMessageDto(get(db, 'SELECT * FROM messages WHERE id = ?', [id])), idempotent: false, changed: false };
}

export async function sendOperatorMessage(db, config, { conversationId, body, clientMessageId }) {
  const conversation = mustConversation(db, conversationId);
  const text = validateBody(body, 'اكتبي الرسالة الأول.');
  const adapter = getAdapter(conversation, config);
  const result = await adapter.send({ conversation, body: text });
  if (result.adapter !== 'simulated' || result.deliversToFacebook !== false || result.deliveryStatus !== 'simulated_saved') {
    throw httpError(500, 'تم إيقاف الإرسال لأن الحالة مش متأكد إنها تجريبية. مفيش رسالة اتسجلت كأنها اتبعتت على فيسبوك.', 'UNSAFE_DELIVERY_STATE');
  }
  const saved = recordSimulatedMessage(db, {
    conversationId,
    direction: 'out',
    body: text,
    clientMessageId,
    deliveryStatus: result.deliveryStatus,
  });
  return {
    ...saved,
    delivery: {
      adapter: 'simulated',
      deliversToFacebook: false,
      status: 'simulated_saved',
    },
  };
}

export function createSimulatedConversation(db, { customerName } = {}) {
  const count = get(db, 'SELECT COUNT(*) AS n FROM conversations').n;
  const name = String(customerName || '').trim() || `عميلة تجريبية ${Number(count) + 1}`;
  if (name.length > 80) throw httpError(400, 'الاسم طويل زيادة.', 'NAME_TOO_LONG');
  const id = `conv_${crypto.randomUUID().slice(0, 8)}`;
  const at = nowIso();
  run(
    db,
    `INSERT INTO conversations (
      id, customer_name, external_id, channel, stage, unread, important, created_at, updated_at
    ) VALUES (?, ?, NULL, 'simulated', 'new', 0, 0, ?, ?)`,
    [id, name, at, at],
  );
  return id;
}

export function updateConversation(db, id, patch) {
  mustConversation(db, id);
  if (patch.stage) setStage(db, id, patch.stage);
  if (typeof patch.important === 'boolean') {
    run(db, 'UPDATE conversations SET important = ?, updated_at = ? WHERE id = ?', [patch.important ? 1 : 0, nowIso(), id]);
  }
  if (patch.snoozeHours === 0) {
    run(db, 'UPDATE conversations SET snoozed_until = NULL, updated_at = ? WHERE id = ?', [nowIso(), id]);
  } else if (patch.snoozeHours === 6 || patch.snoozeHours === 24) {
    const until = new Date(Date.now() + patch.snoozeHours * 60 * 60 * 1000).toISOString();
    run(db, 'UPDATE conversations SET snoozed_until = ?, updated_at = ? WHERE id = ?', [until, nowIso(), id]);
  } else if (patch.snoozeHours != null) {
    throw httpError(400, 'مدة التأجيل لازم تكون 6 أو 24 ساعة.', 'BAD_SNOOZE');
  }
  if (patch.markRead === true) run(db, 'UPDATE conversations SET unread = 0 WHERE id = ?', [id]);
}

export function addManualProduct(db, conversationId, rawCode) {
  mustConversation(db, conversationId);
  const resolved = resolveCatalogCode(rawCode, listCatalogCodes(db));
  if (!resolved) throw httpError(400, 'الكود مش موجود في الكتالوج.', 'UNKNOWN_CODE');
  const existing = get(
    db,
    'SELECT removed FROM conversation_products WHERE conversation_id = ? AND product_code = ?',
    [conversationId, resolved],
  );
  if (!existing) {
    const position = get(
      db,
      'SELECT COALESCE(MAX(position), 0) AS n FROM conversation_products WHERE conversation_id = ?',
      [conversationId],
    ).n + 1;
    run(
      db,
      `INSERT INTO conversation_products
        (conversation_id, product_code, source, removed, position, created_at)
       VALUES (?, ?, 'manual', 0, ?, ?)`,
      [conversationId, resolved, position, nowIso()],
    );
  } else if (Number(existing.removed) === 1) {
    run(
      db,
      `UPDATE conversation_products SET removed = 0, source = 'manual'
       WHERE conversation_id = ? AND product_code = ?`,
      [conversationId, resolved],
    );
  }
}

export function removeConversationProduct(db, conversationId, rawCode) {
  mustConversation(db, conversationId);
  const resolved = resolveCatalogCode(rawCode, listCatalogCodes(db)) || String(rawCode || '').trim();
  const result = run(
    db,
    `UPDATE conversation_products SET removed = 1
     WHERE conversation_id = ? AND product_code = ? AND removed = 0`,
    [conversationId, resolved],
  );
  if (!result.changes) throw httpError(404, 'المنتج مش مضاف في المحادثة.', 'PRODUCT_NOT_LINKED');
}

export function addNote(db, conversationId, body) {
  mustConversation(db, conversationId);
  const text = String(body ?? '').trim();
  if (!text) throw httpError(400, 'اكتبي الملاحظة الأول.', 'EMPTY_NOTE');
  if (text.length > 1000) throw httpError(400, 'الملاحظة طويلة زيادة.', 'NOTE_TOO_LONG');
  const id = crypto.randomUUID();
  run(db, 'INSERT INTO notes (id, conversation_id, body, created_at) VALUES (?, ?, ?, ?)', [
    id,
    conversationId,
    text,
    nowIso(),
  ]);
  return id;
}

export function listTemplates(db) {
  return all(db, 'SELECT * FROM reply_templates ORDER BY created_at DESC').map((row) => ({
    id: row.id,
    body: row.body,
    createdAt: row.created_at,
  }));
}

export function createTemplate(db, body) {
  const text = String(body ?? '').trim();
  if (!text) throw httpError(400, 'اكتبي نص القالب الأول.', 'EMPTY_TEMPLATE');
  if (text.length > 2000) throw httpError(400, 'القالب طويل زيادة.', 'TEMPLATE_TOO_LONG');
  const count = get(db, 'SELECT COUNT(*) AS n FROM reply_templates').n;
  if (Number(count) >= 50) throw httpError(400, 'وصلتي للحد الأقصى للقوالب.', 'TEMPLATE_LIMIT');
  const id = crypto.randomUUID();
  const createdAt = nowIso();
  run(db, 'INSERT INTO reply_templates (id, body, created_at) VALUES (?, ?, ?)', [id, text, createdAt]);
  return { id, body: text, createdAt };
}

export function deleteTemplate(db, id) {
  const result = run(db, 'DELETE FROM reply_templates WHERE id = ?', [id]);
  if (!result.changes) throw httpError(404, 'القالب مش موجود.', 'NOT_FOUND');
}

export function getConversationDetail(db, config, id) {
  syncDetectedProducts(db, id);
  const row = mustConversation(db, id);
  const messages = all(
    db,
    'SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC',
    [id],
  ).map(toMessageDto);
  const products = orderedProducts(db, id);
  const latestInbound = [...messages].reverse().find((message) => message.direction === 'in');
  const detectionCodes = detectAll(db, id);
  const replies = generateReplies({
    products,
    latestMessage: latestInbound?.body || '',
    unknownCodes: detectionCodes.unknown,
    ambiguousCodes: detectionCodes.ambiguous,
  });
  return {
    conversation: toConversationDto(row, {
      productCount: products.length,
      productCodes: products.map((product) => product.code),
    }),
    messages,
    products,
    suggestions: replies.suggestions,
    warnings: replies.warnings,
    notes: all(db, 'SELECT * FROM notes WHERE conversation_id = ? ORDER BY created_at DESC', [id]).map((note) => ({
      id: note.id,
      body: note.body,
      createdAt: note.created_at,
    })),
    events: all(db, 'SELECT * FROM stage_events WHERE conversation_id = ? ORDER BY created_at DESC', [id]).map((event) => ({
      id: event.id,
      fromStage: event.from_stage,
      toStage: event.to_stage,
      createdAt: event.created_at,
    })),
    followUp: assessFollowUp(toConversationDto(row)),
    messaging: describeMessaging(row, config),
  };
}

function detectAll(db, conversationId) {
  const catalogCodes = listCatalogCodes(db);
  const messages = all(
    db,
    `SELECT body FROM messages WHERE conversation_id = ? AND direction = 'in' ORDER BY created_at ASC`,
    [conversationId],
  );
  const unknown = [];
  const ambiguous = [];
  for (const message of messages) {
    const detected = detectProductCodes(message.body, catalogCodes);
    for (const code of detected.unknown) if (!unknown.includes(code)) unknown.push(code);
    for (const code of detected.ambiguous) if (!ambiguous.includes(code)) ambiguous.push(code);
  }
  return { unknown, ambiguous };
}
