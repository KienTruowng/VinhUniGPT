import assert from 'node:assert/strict';
import { test } from 'node:test';
import { allowsGatewayRoute } from './gatewayRoutes.mjs';

test('the mobile history settings can POST personal conversation deletion', () => {
  assert.equal(allowsGatewayRoute('POST', '/api/delete_all_conversations'), true);
});

test('the gateway rejects extra methods and paths for personal conversation deletion', () => {
  assert.equal(allowsGatewayRoute('GET', '/api/delete_all_conversations'), false);
  assert.equal(allowsGatewayRoute('DELETE', '/api/delete_all_conversations'), false);
  assert.equal(allowsGatewayRoute('POST', '/api/delete_all_conversations/export'), false);
});

test('task model settings use only the existing personal preference route', () => {
  assert.equal(allowsGatewayRoute('GET', '/api/user/preferences'), true);
  assert.equal(allowsGatewayRoute('PUT', '/api/user/preferences'), true);
  assert.equal(allowsGatewayRoute('PATCH', '/api/user/preferences'), false);
  assert.equal(allowsGatewayRoute('GET', '/api/user/preferences/export'), false);
});
