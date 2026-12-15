import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import type { MongoPrimary } from './mongo-primary.js';
import { createStore } from './store.js';

test('maintenance mode config accepts only 1/true', () => {
  assert.equal(loadConfig({}).maintenanceMode, false);
  assert.equal(loadConfig({ MAINTENANCE_MODE: '1' }).maintenanceMode, true);
  assert.equal(loadConfig({ MAINTENANCE_MODE: ' true ' }).maintenanceMode, true);
  assert.equal(loadConfig({ MAINTENANCE_MODE: 'TRUE' }).maintenanceMode, true);
  assert.equal(loadConfig({ MAINTENANCE_MODE: '0' }).maintenanceMode, false);
  assert.equal(loadConfig({ MAINTENANCE_MODE: 'yes' }).maintenanceMode, false);
});

test('maintenance mode freezes public API and webhooks but allows health/admin', async () => {
  const store = await createStore(':memory:');
  const config = {
    ...loadConfig({ MAINTENANCE_MODE: '1' }),
    adminToken: 'test-admin',
  };
  const mongoPrimary = {
    status: async () => ({
      enabled: true,
      database: 'minibazaar',
      totalRows: 123,
      tables: [],
      meta: null,
    }),
  } as unknown as MongoPrimary;
  const server = createApp(config, store, { mongoPrimary }).listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { ok: true, service: 'minibazaar', db: 'ok' });

    for (const request of [
      fetch(`${baseUrl}/api/apps`),
      fetch(`${baseUrl}/api/submit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'example_bot' }),
      }),
      fetch(`${baseUrl}/api/payments/stripe-webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      }),
      fetch(`${baseUrl}/api/payments/paypal/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      }),
      fetch(`${baseUrl}/api/telegram/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      }),
    ]) {
      const response = await request;
      assert.equal(response.status, 503);
      assert.equal(response.headers.get('retry-after'), '300');
      const body = (await response.json()) as Record<string, unknown>;
      assert.equal(body.error, 'maintenance');
      assert.equal(body.maintenance, true);
    }

    const denied = await fetch(`${baseUrl}/api/admin/mongodb-primary/status`);
    assert.equal(denied.status, 401);
    assert.equal(((await denied.json()) as Record<string, unknown>).error, 'unauthorized');

    const allowed = await fetch(`${baseUrl}/api/admin/mongodb-primary/status`, {
      headers: { 'x-admin-token': 'test-admin' },
    });
    assert.equal(allowed.status, 200);
    const allowedBody = (await allowed.json()) as Record<string, unknown>;
    assert.equal(allowedBody.ok, true);
    assert.equal(allowedBody.totalRows, 123);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await store.close();
  }
});
