import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { consumeSSE } from '../src/api/sse.ts';

const raw = process.env.VINH_MOBILE_SMOKE_ORIGIN || 'http://127.0.0.1:7091';
const origin = new URL(raw);
assert(origin.protocol === 'https:' || (origin.protocol === 'http:' && origin.hostname === '127.0.0.1'));
const supplied = JSON.parse(process.env.VINH_MOBILE_SMOKE_SESSIONS || '{}');
assert(supplied.student && supplied.staff && supplied.admin, 'Three fixture sessions are required.');

function call(role, path, options = {}) {
  return fetch(new URL(path, origin), {
    ...options,
    signal: AbortSignal.timeout(100_000),
    headers: { Authorization: `Bearer ${supplied[role]}`, 'X-DocsGPT-Workspace': 'personal',
      ...options.headers },
    redirect: 'error',
  });
}

for (const role of ['student', 'staff', 'admin']) {
  const response = await call(role, '/api/user/me');
  assert.equal(response.status, 200);
  assert.equal((await response.json()).university_role, role);
  const admin = await call(role, '/api/vinhgpt/admin/llm');
  assert.equal(admin.status, role === 'admin' ? 200 : 403);
}
assert.equal((await fetch(new URL('/api/user/me', origin))).status, 401);
console.log('PASS real bearer sessions, backend roles and admin gate');

const models = await (await call('student', '/api/vinhgpt/llm')).json();
assert.equal(models.qwen.status, 'ready');
assert.notEqual(models.gemini.status, 'ready');
const library = await call('student', '/api/vinhgpt/library?limit=1');
assert.equal(library.status, 200);
assert(Array.isArray((await library.json()).sources));
const history = await call('student', '/api/get_conversations?limit=1');
assert.equal(history.status, 200);
assert(Array.isArray(await history.json()));
console.log('PASS real catalog and history with Gemini locked');

const response = await call('student', '/stream', {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
  body: JSON.stringify({ question: 'What is 2 + 3? Reply with only the number.', isNoneDoc: true,
    vinhgpt_llm_mode: 'auto', visibility: 'hidden', persist: false }),
});
assert.equal(response.status, 200);
let result = '';
let ended = false;
let model;
let id;
await consumeSSE(response.body, frame => {
  if (frame.type === 'answer') result += frame.answer;
  if (frame.type === 'answer_origin') model = frame.model;
  if (frame.type === 'end') ended = true;
  if (frame.type === 'id') id = frame.id;
  if (frame.type === 'error') throw new Error(`Unexpected SSE error: ${frame.code || 'unknown'}`);
}, () => {});
assert.equal(result.trim(), '5');
assert.equal(model, 'qwen3.5:2b');
assert(ended);
if (typeof id === 'string' && /^[a-f0-9-]{36}$/i.test(id)) {
  assert.equal((await call('student', `/api/get_single_conversation?id=${encodeURIComponent(id)}`)).status, 404);
} else assert([undefined, null, '', 'None'].includes(id));
console.log('PASS real SSE with mobile parser, Auto → Qwen 3.5 2B, terminal end, no persisted conversation');
