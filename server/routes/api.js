import { Router } from 'express';
import { describeMessaging } from '../adapters/messaging.js';
import { getCatalogMeta, listProductDtos, syncCatalog } from '../catalog/store.js';
import { FILTERS } from '../domain.js';
import { httpError } from '../httpError.js';
import {
  addManualProduct,
  addNote,
  createSimulatedConversation,
  createTemplate,
  deleteTemplate,
  getConversationDetail,
  listConversations,
  listTemplates,
  recordSimulatedMessage,
  removeConversationProduct,
  sendOperatorMessage,
  updateConversation,
} from '../services/conversations.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function idParam(value) {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(String(value || ''))) {
    throw httpError(400, 'معرّف غير صالح.', 'BAD_ID');
  }
  return value;
}

function clientMessageId(value) {
  if (value == null || value === '') return crypto.randomUUID();
  const text = String(value);
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(text)) throw httpError(400, 'معرّف الرسالة غير صالح.', 'BAD_CLIENT_ID');
  return text;
}

export function createApiRouter({ db, config }) {
  const router = Router();
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/status', wrap(async (req, res) => {
    res.json({ messaging: describeMessaging(null, config), catalog: getCatalogMeta(db, config) });
  }));

  router.get('/catalog', wrap(async (req, res) => {
    res.json({ products: listProductDtos(db), catalog: getCatalogMeta(db, config) });
  }));

  router.post('/catalog/sync', wrap(async (req, res) => {
    const result = await syncCatalog(db, config);
    res.status(result.ok ? 200 : 502).json({
      ...result,
      products: listProductDtos(db),
      catalog: getCatalogMeta(db, config),
    });
  }));

  router.get('/conversations', wrap(async (req, res) => {
    const filter = String(req.query.filter || 'all');
    if (!FILTERS.includes(filter)) throw httpError(400, 'الفلتر مش معروف.', 'BAD_FILTER');
    const query = String(req.query.q || '').slice(0, 80);
    res.json(listConversations(db, { filter, query }));
  }));

  router.post('/conversations', wrap(async (req, res) => {
    const id = createSimulatedConversation(db, { customerName: req.body?.customerName });
    res.status(201).json(getConversationDetail(db, config, id));
  }));

  router.get('/conversations/:id', wrap(async (req, res) => {
    res.json(getConversationDetail(db, config, idParam(req.params.id)));
  }));

  router.patch('/conversations/:id', wrap(async (req, res) => {
    const id = idParam(req.params.id);
    updateConversation(db, id, {
      stage: req.body?.stage,
      important: req.body?.important,
      snoozeHours: req.body?.snoozeHours,
      markRead: req.body?.markRead,
    });
    res.json(getConversationDetail(db, config, id));
  }));

  router.post('/conversations/:id/messages', wrap(async (req, res) => {
    const id = idParam(req.params.id);
    const saved = await sendOperatorMessage(db, config, {
      conversationId: id,
      body: req.body?.body,
      clientMessageId: clientMessageId(req.body?.clientMessageId),
    });
    res.status(saved.idempotent ? 200 : 201).json({ ...saved, detail: getConversationDetail(db, config, id) });
  }));

  router.post('/conversations/:id/incoming', wrap(async (req, res) => {
    const id = idParam(req.params.id);
    const saved = recordSimulatedMessage(db, {
      conversationId: id,
      direction: 'in',
      body: req.body?.body,
      clientMessageId: clientMessageId(req.body?.clientMessageId),
    });
    res.status(saved.idempotent ? 200 : 201).json({
      ...saved,
      simulated: true,
      deliversToFacebook: false,
      detail: getConversationDetail(db, config, id),
    });
  }));

  router.post('/conversations/:id/products', wrap(async (req, res) => {
    const id = idParam(req.params.id);
    addManualProduct(db, id, req.body?.code);
    res.json(getConversationDetail(db, config, id));
  }));

  router.delete('/conversations/:id/products/:code', wrap(async (req, res) => {
    const id = idParam(req.params.id);
    removeConversationProduct(db, id, req.params.code);
    res.json(getConversationDetail(db, config, id));
  }));

  router.post('/conversations/:id/notes', wrap(async (req, res) => {
    const id = idParam(req.params.id);
    addNote(db, id, req.body?.body);
    res.status(201).json(getConversationDetail(db, config, id));
  }));

  router.get('/templates', wrap(async (req, res) => {
    res.json({ templates: listTemplates(db) });
  }));

  router.post('/templates', wrap(async (req, res) => {
    res.status(201).json(createTemplate(db, req.body?.body));
  }));

  router.delete('/templates/:id', wrap(async (req, res) => {
    deleteTemplate(db, idParam(req.params.id));
    res.json({ ok: true });
  }));

  router.use((req, res) => {
    res.status(404).json({ error: 'المسار مش موجود.', code: 'NOT_FOUND' });
  });

  return router;
}
