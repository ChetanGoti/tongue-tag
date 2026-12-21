// Browser protections sent with every page. web/_headers holds the same values for the files
// Cloudflare serves by itself; a test keeps the two equal.

// Scripts only from this site; the camera only for this site; no other site may show this one in a
// frame. The only outside connection is the face model's download from Hugging Face.
// 'wasm-unsafe-eval' lets the face model's WebAssembly run; it does not allow eval() of text.
export const csp = (nonce = '') => ["default-src 'self'", `script-src 'self' 'wasm-unsafe-eval'${nonce && ` 'nonce-${nonce}'`}`, "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:", "font-src 'self'", "connect-src 'self' https://huggingface.co https://*.huggingface.co https://*.hf.co", "worker-src 'self'",
  "object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'"].join('; ');

export const PROTECT = {
  'Content-Security-Policy': csp(),
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=(), payment=(), usb=()',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
};
export const HTTPS_ONLY = 'max-age=31536000';      // this address only, not other subdomains

// The dashboard has its script inside the page, so it gets a one-time pass for exactly that script.
export function dashboard(html) {
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  return {html: String(html).replace('<script type="module">', `<script type="module" nonce="${nonce}">`), policy: csp(nonce)};
}

// Messages a minute from one address. A normal player sends about 8 events, 1 round, 1 result.
export const PER_MINUTE = {'/api/events': 20, '/api/round': 20, '/api/result': 10, pages: 60};

// One home connection owns a whole IPv6 /64, so those count as one address.
export function addressKey(ip = '') {
  if (!ip.includes(':') || ip.startsWith('::ffff:')) return ip || 'unknown';
  const [head, tail] = ip.split('::'), a = head ? head.split(':') : [];
  if (tail !== undefined) { const b = tail ? tail.split(':') : []; while (a.length + b.length < 8) a.push('0'); a.push(...b); }
  return a.slice(0, 4).map((x) => parseInt(x, 16).toString(16)).join(':') + '::/64';
}
