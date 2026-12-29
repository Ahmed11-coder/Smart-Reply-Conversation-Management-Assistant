/**
 * Phase 1 acceptance tests
 * Run with: node --disable-warning=ExperimentalWarning server/tests/phase1.test.js
 *
 * Uses Node's built-in test runner (node:test) + assert — no extra dependencies.
 */

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, start } from '../index.js';
import { openDatabase } from '../db.js';
import { loadConfig } from '../config.js';
import { ensureCatalog } from '../catalog/store.js';
import { seedDemoConversations } from '../seed.js';
import { createSimulatedConversation, getConversationDetail } from '../services/conversations.js';

// ─── helpers ───────────────────────────────────────────────────────────────

function cfg() {
  return { ...loadConfig(), databasePath: ':memory:', seedDemo: false, appPassword: '' };
}

function freshDb(config) {
  return openDatabase(config.databasePath);
}

async function appWithDb() {
  const config = cfg();
  const db = freshDb(config);
  await ensureCatalog(db, config);
  seedDemoConversations(db);
  const app = createApp({ db, config });
  return { app, db, config };
}

async function req(app, method, path, body) {
  const { default: http } = await import('node:http');
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const opts = {
      hostname: '127.0.0.1',
      port: 0,
      path: `/api${path}`,
      method,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {}),
      },
    };
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      opts.port = port;
      const request = http.request(opts, (res) => {
        let data = '';
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => {
          server.close();
          try { resolve({ status: res.statusCode, body: JSON.parse(data) }); }
          catch { resolve({ status: res.statusCode, body: data }); }
        });
      });
      request.on('error', (err) => { server.close(); reject(err); });
      if (payload) request.write(payload);
      request.end();
    });
  });
}

// ─── tests ─────────────────────────────────────────────────────────────────

describe('Phase 1 — Foundation & Reply Assistant', () => {

  describe('1. Catalog loads from sample data', () => {
    test('products are present after ensureCatalog', async () => {
      const config = cfg();
      const db = freshDb(config);
      const result = await ensureCatalog(db, config);
      assert.ok(result.ok, 'ensureCatalog should succeed');
      const { listProductDtos } = await import('../catalog/store.js');
      const products = listProductDtos(db);
      assert.ok(products.length >= 5, `Expected ≥5 products, got ${products.length}`);
    });

    test('unavailable colors have sellable=false', async () => {
      const config = cfg();
      const db = freshDb(config);
      await ensureCatalog(db, config);
      const { listProductDtos } = await import('../catalog/store.js');
      const products = listProductDtos(db);
      for (const p of products) {
        for (const c of p.colors) {
          if (c.stock === 0 && !c.available) {
            assert.equal(c.sellable, false, `${p.code}/${c.name} should not be sellable`);
          }
        }
      }
    });
  });

  describe('2. Product code detection', () => {
    test('detects known codes from customer message', async () => {
      const config = cfg();
      const db = freshDb(config);
      await ensureCatalog(db, config);
      const { listCatalogCodes } = await import('../catalog/store.js');
      const { detectProductCodes } = await import('../services/detectProducts.js');
      const codes = listCatalogCodes(db);
      const result = detectProductCodes('عايزة KZ101 و KZ204', codes);
      assert.ok(result.known.includes('KZ101'), 'Should detect KZ101');
      assert.ok(result.known.includes('KZ204'), 'Should detect KZ204');
    });

    test('flags unknown codes separately', async () => {
      const config = cfg();
      const db = freshDb(config);
      await ensureCatalog(db, config);
      const { listCatalogCodes } = await import('../catalog/store.js');
      const { detectProductCodes } = await import('../services/detectProducts.js');
      const codes = listCatalogCodes(db);
      const result = detectProductCodes('عايزة KZ999 المش موجود', codes);
      assert.ok(result.unknown.includes('KZ999'), 'Unknown code should appear in unknown list');
      assert.ok(!result.known.includes('KZ999'), 'Unknown code must not appear in known');
    });
  });

  describe('3. Reply generation engine', () => {
    test('generates full_details reply with available colors only', async () => {
      const config = cfg();
      const db = freshDb(config);
      await ensureCatalog(db, config);
      const { getProductDtosByCodes } = await import('../catalog/store.js');
      const { generateReplies } = await import('../services/replyEngine.js');
      const products = getProductDtosByCodes(db, ['KZ101']);
      const result = generateReplies({ products, latestMessage: 'عايزة KZ101' });
      const full = result.suggestions.find((s) => s.kind === 'full_details');
      assert.ok(full, 'full_details suggestion must exist');
      // available colors: أسود, بيج, زيتي (stock>0 and available=1)
      assert.ok(full.body.includes('أسود'), 'Should include available color أسود');
      assert.ok(full.body.includes('بيج'),  'Should include available color بيج');
      // كافيه has stock=0, is_available=0 → must NOT appear
      assert.ok(!full.body.includes('كافيه'), 'Unavailable color كافيه must be excluded');
    });

    test('generates combined reply for multiple products', async () => {
      const config = cfg();
      const db = freshDb(config);
      await ensureCatalog(db, config);
      const { getProductDtosByCodes } = await import('../catalog/store.js');
      const { generateReplies } = await import('../services/replyEngine.js');
      const products = getProductDtosByCodes(db, ['KZ101', 'KZ204']);
      const result = generateReplies({ products, latestMessage: 'KZ101 و KZ204' });
      const full = result.suggestions.find((s) => s.kind === 'full_details');
      assert.ok(full, 'full_details must exist for multi-product');
      assert.ok(full.body.includes('KZ101'), 'Reply must mention KZ101');
      assert.ok(full.body.includes('KZ204'), 'Reply must mention KZ204');
    });

    test('warns when no product codes present', async () => {
      const { generateReplies } = await import('../services/replyEngine.js');
      const result = generateReplies({ products: [], latestMessage: 'السلام عليكم' });
      assert.ok(result.warnings.length > 0, 'Should warn about missing product codes');
      assert.ok(
        result.suggestions.some((s) => s.kind === 'ask_code'),
        'Should suggest ask_code when no products found',
      );
    });
  });

  describe('4. Conversation and message persistence (API)', () => {
    test('GET /api/conversations returns seeded conversations', async () => {
      const { app } = await appWithDb();
      const { status, body } = await req(app, 'GET', '/conversations');
      assert.equal(status, 200);
      assert.ok(Array.isArray(body.conversations));
      assert.ok(body.conversations.length > 0, 'Should have seeded conversations');
    });

    test('POST /api/conversations creates a new simulated conversation', async () => {
      const { app } = await appWithDb();
      const { status, body } = await req(app, 'POST', '/conversations', { customerName: 'تست عميلة' });
      assert.equal(status, 201);
      assert.ok(body.conversation.id);
      assert.equal(body.conversation.customerName, 'تست عميلة');
      assert.equal(body.conversation.channel, 'simulated');
    });

    test('POST /api/conversations/:id/messages sends and saves outgoing message', async () => {
      const { app } = await appWithDb();
      const { body: list } = await req(app, 'GET', '/conversations');
      const id = list.conversations[0].id;
      const { status, body } = await req(app, 'POST', `/conversations/${id}/messages`, {
        body: 'رسالة اختبار',
        clientMessageId: 'cm_test_1',
      });
      assert.equal(status, 201);
      assert.equal(body.message.direction, 'out');
      assert.equal(body.message.deliveryStatus, 'simulated_saved');
      assert.equal(body.message.sentViaFacebook, false, 'Must never mark as sent via Facebook');
    });

    test('POST /api/conversations/:id/incoming simulates inbound message', async () => {
      const { app } = await appWithDb();
      const { body: list } = await req(app, 'GET', '/conversations');
      const id = list.conversations[0].id;
      const { status, body } = await req(app, 'POST', `/conversations/${id}/incoming`, {
        body: 'عايزة KZ101',
      });
      assert.equal(status, 201);
      assert.equal(body.message.direction, 'in');
      assert.equal(body.simulated, true);
      assert.equal(body.deliversToFacebook, false);
    });

    test('messages persist — GET detail returns saved messages', async () => {
      const { app, db, config } = await appWithDb();
      const id = createSimulatedConversation(db, { customerName: 'مستخدم اختبار' });
      const { body: send1 } = await req(app, 'POST', `/conversations/${id}/messages`, { body: 'مرحبا' });
      const { body: send2 } = await req(app, 'POST', `/conversations/${id}/incoming`, { body: 'هلا' });
      const detail = getConversationDetail(db, config, id);
      assert.ok(detail.messages.length >= 2, 'Both messages must be persisted');
      const directions = detail.messages.map((m) => m.direction);
      assert.ok(directions.includes('out'));
      assert.ok(directions.includes('in'));
    });

    test('idempotency — duplicate clientMessageId is not double-inserted', async () => {
      const { app } = await appWithDb();
      const { body: list } = await req(app, 'GET', '/conversations');
      const id = list.conversations[0].id;
      const payload = { body: 'رسالة مرة واحدة', clientMessageId: 'cm_idem_test' };
      const first  = await req(app, 'POST', `/conversations/${id}/messages`, payload);
      const second = await req(app, 'POST', `/conversations/${id}/messages`, payload);
      assert.equal(first.status, 201, 'First request should be 201 Created');
      assert.equal(second.status, 200, 'Second request should be 200 (idempotent)');
      assert.equal(first.body.message.id, second.body.message.id, 'Same message id must be returned');
    });
  });

  describe('5. Conversation stage management', () => {
    test('PATCH /api/conversations/:id updates stage', async () => {
      const { app } = await appWithDb();
      const { body: list } = await req(app, 'GET', '/conversations');
      const id = list.conversations[0].id;
      const { status, body } = await req(app, 'PATCH', `/conversations/${id}`, { stage: 'chose_color' });
      assert.equal(status, 200);
      assert.equal(body.conversation.stage, 'chose_color');
    });

    test('rejects unknown stage', async () => {
      const { app } = await appWithDb();
      const { body: list } = await req(app, 'GET', '/conversations');
      const id = list.conversations[0].id;
      const { status } = await req(app, 'PATCH', `/conversations/${id}`, { stage: 'invented_stage' });
      assert.equal(status, 400);
    });
  });

  describe('6. Reply templates', () => {
    test('create and retrieve a template', async () => {
      const { app } = await appWithDb();
      const { status: s1, body: created } = await req(app, 'POST', '/templates', { body: 'قالب اختبار ❤️' });
      assert.equal(s1, 201);
      assert.ok(created.id);
      const { body: list } = await req(app, 'GET', '/templates');
      assert.ok(list.templates.some((t) => t.id === created.id));
    });

    test('delete a template', async () => {
      const { app } = await appWithDb();
      const { body: created } = await req(app, 'POST', '/templates', { body: 'سيُحذف' });
      const { status } = await req(app, 'DELETE', `/templates/${created.id}`);
      assert.equal(status, 200);
      const { body: list } = await req(app, 'GET', '/templates');
      assert.ok(!list.templates.some((t) => t.id === created.id));
    });
  });

  describe('7. Messaging safety guarantees', () => {
    test('sentViaFacebook is always false in simulated mode', async () => {
      const { app } = await appWithDb();
      const { body: list } = await req(app, 'GET', '/conversations');
      const id = list.conversations[0].id;
      const { body } = await req(app, 'POST', `/conversations/${id}/messages`, { body: 'مرحبا' });
      assert.equal(body.message.sentViaFacebook, false);
      assert.equal(body.delivery.deliversToFacebook, false);
      assert.equal(body.delivery.adapter, 'simulated');
    });

    test('/api/status reports simulated messaging mode', async () => {
      const { app } = await appWithDb();
      const { status, body } = await req(app, 'GET', '/status');
      assert.equal(status, 200);
      assert.equal(body.messaging.mode, 'simulated');
      assert.equal(body.messaging.deliversToFacebook, false);
      assert.equal(body.messaging.realDeliveryEnabled, false);
    });
  });

  describe('8. Filters and search', () => {
    test('filter by stage returns only matching conversations', async () => {
      const { app } = await appWithDb();
      const { body } = await req(app, 'GET', '/conversations?filter=not_interested');
      assert.ok(body.conversations.every((c) => c.stage === 'not_interested'),
        'All returned conversations must match the filter');
    });

    test('search by name narrows results', async () => {
      const { app } = await appWithDb();
      const { body } = await req(app, 'GET', `/conversations?q=${encodeURIComponent('نور')}`);
      assert.ok(body.conversations.length >= 1);
      assert.ok(body.conversations.every((c) => c.customerName.includes('نور')));
    });
  });

});

// ─── result summary ────────────────────────────────────────────────────────
// node:test prints its own summary; nothing extra needed.

describe('Login', () => {
  async function serve() {
    const config = { ...cfg(), appPassword: 'test-password' };
    const db = freshDb(config);
    await ensureCatalog(db, config);
    const server = createApp({ db, config }).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    return { server, base: `http://127.0.0.1:${server.address().port}/api` };
  }
  const login = (base, password) => fetch(`${base}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }),
  });

  test('API is closed without a session and open after login', async (t) => {
    const { server, base } = await serve();
    t.after(() => server.close());
    assert.equal((await fetch(`${base}/conversations`)).status, 401);
    assert.equal((await login(base, 'wrong')).status, 401);
    const ok = await login(base, 'test-password');
    const cookie = ok.headers.get('set-cookie').split(';')[0];
    assert.equal((await fetch(`${base}/conversations`, { headers: { cookie } })).status, 200);
    const forged = 'kenze_session=9999999999999.abc';
    assert.equal((await fetch(`${base}/conversations`, { headers: { cookie: forged } })).status, 401);
  });

  test('repeated wrong passwords are blocked', async (t) => {
    const { server, base } = await serve();
    t.after(() => server.close());
    for (let i = 0; i < 10; i += 1) await login(base, 'wrong');
    assert.equal((await login(base, 'test-password')).status, 429);
  });
});
