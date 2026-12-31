'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, 'ai-routes.js'), 'utf8');

test('AI chat route exports an Express router and returns a non-forwarding 503', () => {
  const routes = {};
  const router = {
    post(routePath, ...handlers) { routes[`POST ${routePath}`] = handlers; },
  };
  const module = { exports: {} };
  const fakeExpress = { Router: () => router };
  const fakeAuth = { requireAuth: (_req, _res, next) => next() };

  vm.runInNewContext(source, {
    module,
    require(name) {
      if (name === 'express') return fakeExpress;
      if (name === './auth') return fakeAuth;
      throw new Error(`Unexpected dependency: ${name}`);
    },
  }, { filename: 'ai-routes.js' });

  assert.equal(module.exports, router, 'server.js expects the module to export router middleware directly');
  assert.ok(Array.isArray(routes['POST /ai/chat']));

  let statusCode = null;
  let payload = null;
  let cacheControl = null;
  const response = {
    set(name, value) { if (name === 'Cache-Control') cacheControl = value; return this; },
    status(code) { statusCode = code; return this; },
    json(body) { payload = body; return this; },
  };
  const handlers = routes['POST /ai/chat'];
  handlers[0]({}, response, () => {});
  handlers[1]({}, response);

  assert.equal(cacheControl, 'no-store');
  assert.equal(statusCode, 503);
  assert.deepEqual(JSON.parse(JSON.stringify(payload)), { error: 'ai_provider_unavailable' });
});
