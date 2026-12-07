// This configuration runs in Vite's Node process and is never a browser value.
export function authProxyTarget(value) {
  const target = value || 'http://127.0.0.1:3001';
  let url;
  try { url = new URL(target); }
  catch { throw new Error('AUTH_PROXY_TARGET must be a valid local origin.'); }
  if (!['http:', 'https:'].includes(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('AUTH_PROXY_TARGET must be a local origin without credentials or a path.');
  return url.origin;
}
