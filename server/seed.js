import { get, run } from './db.js';
import { getProductDtosByCodes } from './catalog/store.js';
import { generateReplies } from './services/replyEngine.js';
import { addNote, recordSimulatedMessage, syncDetectedProducts } from './services/conversations.js';

const HOUR = 60 * 60 * 1000;

function ago(ms) {
  return new Date(Date.now() - ms).toISOString();
}

function suggestionBody(db, codes, latestMessage, kind) {
  const products = getProductDtosByCodes(db, codes);
  const replies = generateReplies({ products, latestMessage });
  const match = replies.suggestions.find((item) => item.kind === kind) || replies.suggestions[0];
  if (!match?.body) throw new Error(`Cannot seed a ${kind} reply`);
  return match.body;
}

export function seedDemoConversations(db) {
  const existing = get(db, 'SELECT COUNT(*) AS n FROM conversations');
  if (Number(existing?.n) > 0) return { seeded: false };
  const products = get(db, 'SELECT COUNT(*) AS n FROM products');
  if (Number(products?.n) === 0) return { seeded: false, reason: 'no_catalog' };

  const scenarios = [
    {
      id: 'conv_nour',
      customerName: 'نور حسن',
      stage: 'chose_color',
      unread: 1,
      important: 1,
      note: null,
      messages: [
        { direction: 'in', body: 'عايزة أشوف KZ102', at: ago(3 * HOUR) },
        {
          direction: 'out',
          at: ago(2.5 * HOUR),
          body: () => suggestionBody(db, ['KZ102'], 'عايزة أشوف KZ102', 'full_details'),
        },
        { direction: 'in', body: 'تمام هآخذ الأسود', at: ago(35 * 60 * 1000) },
      ],
    },
    {
      id: 'conv_heba',
      customerName: 'هبة عادل',
      stage: 'missing_info',
      unread: 1,
      important: 0,
      note: 'مستنيين رقم الموبايل. العنوان لحد دلوقتي مدينة نصر.',
      messages: [
        { direction: 'in', body: 'سعر KZ118؟', at: ago(5 * HOUR) },
        {
          direction: 'out',
          at: ago(4.5 * HOUR),
          body: () => suggestionBody(db, ['KZ118'], 'سعر KZ118؟', 'price_colors'),
        },
        { direction: 'in', body: 'أنا هبة عادل، العنوان مدينة نصر، هبعت الرقم كمان شوية', at: ago(20 * 60 * 1000) },
      ],
    },
    {
      id: 'conv_sara',
      customerName: 'سارة محمد',
      stage: 'waiting_reply',
      unread: 1,
      important: 0,
      messages: [
        { direction: 'in', body: 'السلام عليكم، ممكن سعر KZ101 و KZ204 والألوان المتاحة؟', at: ago(4 * 60 * 1000) },
      ],
    },
    {
      id: 'conv_laila',
      customerName: 'ليلى عمر',
      stage: 'waiting_reply',
      unread: 1,
      important: 0,
      messages: [
        { direction: 'in', body: 'لو سمحتي الأبيض في KZ102 متاح؟ وكمان عايزة تفاصيل KZ990', at: ago(2 * 60 * 1000) },
      ],
    },
    {
      id: 'conv_mona',
      customerName: 'منى أحمد',
      stage: 'awaiting_customer',
      unread: 0,
      important: 0,
      messages: [
        { direction: 'in', body: 'بكام الطرحة KZ310 والألوان إيه؟', at: ago(8 * HOUR) },
        {
          direction: 'out',
          at: ago(7 * HOUR),
          body: () => suggestionBody(db, ['KZ310'], 'بكام الطرحة KZ310 والألوان إيه؟', 'price_colors'),
        },
      ],
    },
    {
      id: 'conv_yasmin',
      customerName: 'ياسمين فؤاد',
      stage: 'awaiting_customer',
      unread: 0,
      important: 0,
      messages: [
        { direction: 'in', body: 'كارديجان KZ415 متاح؟', at: ago(31 * HOUR) },
        {
          direction: 'out',
          at: ago(30 * HOUR),
          body: () => suggestionBody(db, ['KZ415'], 'كارديجان KZ415 متاح؟', 'availability'),
        },
      ],
    },
    {
      id: 'conv_dina',
      customerName: 'دينا سامح',
      stage: 'not_interested',
      unread: 0,
      important: 0,
      messages: [
        { direction: 'in', body: 'KZ204 بكام', at: ago(50 * HOUR) },
        {
          direction: 'out',
          at: ago(49 * HOUR),
          body: () => suggestionBody(db, ['KZ204'], 'KZ204 بكام', 'price_colors'),
        },
        { direction: 'in', body: 'شكرًا، مش هطلب دلوقتي', at: ago(48 * HOUR) },
      ],
    },
    {
      id: 'conv_mariam',
      customerName: 'مريم خالد',
      stage: 'order_confirmed',
      unread: 0,
      important: 0,
      messages: [
        { direction: 'in', body: 'لو سمحتي فستان KZ204 البني', at: ago(72 * HOUR) },
        {
          direction: 'out',
          at: ago(71 * HOUR),
          body: () => suggestionBody(db, ['KZ204'], 'لو سمحتي فستان KZ204 البني', 'price_colors'),
        },
        { direction: 'in', body: 'الاسم مريم خالد، الموبايل 01000000000، العنوان المعادي', at: ago(70 * HOUR) },
        { direction: 'out', body: 'تم تثبيت أوردر الفستان البني يا مريم ❤️ هنجهزه للشحن.', at: ago(69 * HOUR) },
      ],
    },
  ];

  for (const scenario of scenarios) {
    const firstAt = scenario.messages[0].at;
    run(
      db,
      `INSERT INTO conversations (
        id, customer_name, external_id, channel, stage, unread, important, created_at, updated_at
      ) VALUES (?, ?, NULL, 'simulated', 'new', 0, 0, ?, ?)`,
      [scenario.id, scenario.customerName, firstAt, firstAt],
    );
    scenario.messages.forEach((message, index) => {
      const body = typeof message.body === 'function' ? message.body() : message.body;
      recordSimulatedMessage(db, {
        conversationId: scenario.id,
        direction: message.direction,
        body,
        createdAt: message.at,
        id: `${scenario.id}_${index + 1}`,
        clientMessageId: `${scenario.id}_${index + 1}`,
        applyStage: false,
      });
    });
    run(
      db,
      'UPDATE conversations SET stage = ?, unread = ?, important = ? WHERE id = ?',
      [scenario.stage, scenario.unread ? 1 : 0, scenario.important ? 1 : 0, scenario.id],
    );
    syncDetectedProducts(db, scenario.id);
    if (scenario.note) addNote(db, scenario.id, scenario.note);
  }

  return { seeded: true };
}
