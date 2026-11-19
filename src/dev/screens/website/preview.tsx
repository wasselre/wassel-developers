/**
 * Design-standard entry for the Website workspace: the same DEV-only synthetic preview as website-preview.html
 * (the real WebsitePage, builder and public renderer on the in-memory stand-in in src/dev/websitePreview.tsx),
 * served from design-standard-website-preview.html for scripts/product/rendered/website.mjs. No second fake.
 */
if (!import.meta.env.DEV) throw new Error('Synthetic preview is development-only');

import '../../websitePreview';
