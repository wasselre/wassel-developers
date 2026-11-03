/**
 * Which requests are the company's public site (docs/website.md). One deployment serves
 * both: the app on its own address (APP_ORIGIN), on Vercel's addresses and in local work,
 * and the site on every other host pointed at it, which only Wassel adds to the company's
 * Vercel project. The site then checks that host against the domains in its settings and
 * answers "not found" for any other, so an unknown host never shows the app or the site.
 */
export const SITE_PATH_PARAM = '__site';
export const SITE_BASE_PARAM = '__base';
/** Staff preview on the app's own address: /site/ar, /site/ar/projects/… */
export const PREVIEW_BASE = '/site';

export function hostOf(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
}

export function isAppHost(host: string, appOrigin: string | null | undefined): boolean {
  const name = hostOf(host);
  if (!name || name === 'localhost' || name === '127.0.0.1' || name === '[::1]' || name.endsWith('.localhost')) return true;
  if (name.endsWith('.vercel.app')) return true;
  if (!appOrigin) return false;
  try { return new URL(appOrigin).hostname.toLowerCase() === name; } catch { return false; /* An unreadable APP_ORIGIN names no host. */ }
}

/** Files the site's pages load from the deployment itself (its fonts), never rewritten. */
export function isSiteStaticPath(path: string): boolean {
  return path.startsWith('/brand/fonts/');
}

/** The public bucket of the site's own photos, PDFs and videos (20261102900000_company_website.sql). */
export const SITE_BUCKET = 'company-site';
