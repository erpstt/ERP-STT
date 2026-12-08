/** All pages use external scripts and precompiled Vue templates. */
export function contentSecurityPolicy(requestTarget: string): string {
  const invoicePreview=requestTarget.split('?',1)[0]==='/sales-invoice-view.html';
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "form-action 'self'",
    "frame-ancestors 'self'",
    "script-src 'self' https://challenges.cloudflare.com",
    "script-src-attr 'none'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob:",
    "connect-src 'self' https://challenges.cloudflare.com",
    "frame-src 'self' https://challenges.cloudflare.com"+(invoicePreview?' blob:':'')
  ].join('; ');
}
