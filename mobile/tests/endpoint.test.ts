import { normalizeEndpoint } from '../src/api/endpoint';

test('accepts a trusted HTTPS origin and strips the terminal slash', () => {
  expect(normalizeEndpoint(' https://vinhgpt.example:8443/ ')).toBe('https://vinhgpt.example:8443');
});

test.each([
  'http://192.168.1.2:7091', 'http://127.0.0.1:7091', 'https://user:pass@host.test',
  'https://host.test/path', 'https://host.test?q=secret', 'https://host.test#fragment', 'file:///token',
])('rejects unsafe endpoint %s', value => {
  expect(() => normalizeEndpoint(value)).toThrow();
});

test('allows HTTP only on loopback in the development scenario', () => {
  expect(normalizeEndpoint('http://127.0.0.1:7091', true)).toBe('http://127.0.0.1:7091');
  expect(() => normalizeEndpoint('http://172.16.0.5', true)).toThrow();
});
