export function normalizeEndpoint(value: string, allowLoopbackHttp = false): string {
  const url = new URL(value.trim());
  const localHttp = allowLoopbackHttp && url.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((!localHttp && url.protocol !== 'https:') || url.username || url.password ||
      url.search || url.hash || url.pathname !== '/') {
    throw new Error('Nhập địa chỉ HTTPS của máy chủ, không kèm đường dẫn.');
  }
  return url.origin;
}
