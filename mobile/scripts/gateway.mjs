import { readFileSync } from 'node:fs';
import { request as upstreamRequest } from 'node:http';
import { createServer } from 'node:https';
import { isIPv4 } from 'node:net';
import { parseArgs } from 'node:util';
import { allowsGatewayRoute } from './gatewayRoutes.mjs';

const { values } = parseArgs({ options: {
  bind: { type: 'string' }, peer: { type: 'string' }, cert: { type: 'string' },
  key: { type: 'string' }, port: { type: 'string', default: '8443' },
} });
function privateIPv4(address) {
  return typeof address === 'string' && isIPv4(address) &&
    /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(address);
}
const port = Number(values.port);
if (!privateIPv4(values.bind) || !privateIPv4(values.peer) || values.bind === values.peer ||
    !values.cert || !values.key || !Number.isSafeInteger(port) || port < 1024 || port > 65535) {
  throw new Error('Supply distinct private IPv4 addresses, a TLS certificate and key, and an unprivileged port.');
}

const copyHeaders = new Set(['accept', 'authorization', 'content-type', 'content-length', 'idempotency-key',
  'last-event-id', 'range', 'x-docsgpt-workspace']);

const server = createServer({ cert: readFileSync(values.cert), key: readFileSync(values.key), minVersion: 'TLSv1.2' }, (incoming, outgoing) => {
  outgoing.setHeader('Cache-Control', 'no-store');
  if (incoming.socket.remoteAddress !== values.peer) {
    outgoing.writeHead(403).end();
    return;
  }
  const path = incoming.url?.split('?', 1)[0];
  if (!path || !allowsGatewayRoute(incoming.method, path)) {
    outgoing.writeHead(404).end();
    return;
  }
  const maximum = /\/(?:upload|store_attachment)$/.test(path) ? 22 * 1024 * 1024
    : path.endsWith('/speech/transcribe') ? 4 * 1024 * 1024
    : /^\/api\/vinhgpt\/academic\/(?:me|import)$/.test(path) ? 256 * 1024 : 128 * 1024;
  if (Number(incoming.headers['content-length']) > maximum) {
    outgoing.writeHead(413).end();
    return;
  }
  const headers = Object.fromEntries(Object.entries(incoming.headers).filter(([name]) => copyHeaders.has(name)));
  const upstream = upstreamRequest({
    host: '127.0.0.1', port: 7091, method: incoming.method, path: incoming.url, headers, timeout: 120_000,
  }, response => {
    if (response.statusCode >= 300 && response.statusCode < 400) {
      response.resume();
      outgoing.writeHead(502).end();
      return;
    }
    const allowed = Object.fromEntries(Object.entries(response.headers).filter(([name]) =>
      ['content-type', 'content-length', 'content-range', 'content-disposition', 'accept-ranges', 'retry-after'].includes(name)));
    outgoing.writeHead(response.statusCode ?? 502, allowed);
    response.on('error', () => outgoing.destroy());
    response.pipe(outgoing);
  });
  let size = 0;
  incoming.on('data', chunk => {
    size += chunk.length;
    if (size <= maximum) return;
    incoming.unpipe(upstream);
    if (!outgoing.headersSent) outgoing.writeHead(413).end();
    else outgoing.destroy();
    upstream.destroy();
  });
  upstream.on('timeout', () => upstream.destroy());
  upstream.on('error', () => {
    if (!outgoing.headersSent) outgoing.writeHead(502).end();
    else if (!outgoing.writableEnded) outgoing.destroy();
  });
  outgoing.on('close', () => upstream.destroy());
  incoming.on('error', () => upstream.destroy());
  incoming.pipe(upstream);
});
server.maxConnections = 16;
server.listen(port, values.bind, () => {
  console.log(`VinhUniGPT HTTPS LAN: https://${values.bind}:${port} · iPhone ${values.peer}`);
});
