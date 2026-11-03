import { describe, expect, it } from 'vitest';
import { hostOf, isAppHost, isSiteStaticPath } from './host';
import { cleanContent, cleanSocial, cleanTags, normalizeDomain, normalizePath, phoneDigits, slugify, slugValid, tagProblem } from './settings';

describe('company website settings', () => {
  it('keeps only well-formed tag ids, so nothing else is printed into a page', () => {
    expect(cleanTags({ gtm: 'GTM-ABC123', meta_pixel: '1234567890123', ga4: 'G-12345678', snap_pixel: '0b1c2d3e-0000-4000-8000-000000000001' }))
      .toEqual({ gtm: 'GTM-ABC123', meta_pixel: '1234567890123', ga4: 'G-12345678', snap_pixel: '0b1c2d3e-0000-4000-8000-000000000001' });
    expect(cleanTags({ gtm: "GTM-X');alert(1);//", meta_pixel: '123</script>', tiktok_pixel: 'lowercase', other: 'x' })).toEqual({});
    expect(cleanTags(null)).toEqual({});
    expect(tagProblem('google_ads', 'AW-123')).toBe('google_ads');
    expect(tagProblem('google_ads', '')).toBeNull();
  });

  it('keeps known texts within their limits and https social links only', () => {
    expect(cleanContent({ hero_title_ar: 'مرحبا', unknown: 'x', about_en: 7 })).toEqual({ hero_title_ar: 'مرحبا' });
    expect(cleanContent({ hero_title_en: 'x'.repeat(121) })).toEqual({});
    expect(cleanSocial({ instagram: 'https://instagram.com/x', x: 'javascript:alert(1)', tiktok: 'http://tiktok.com/x' })).toEqual({ instagram: 'https://instagram.com/x' });
  });

  it('reduces a typed domain to its host', () => {
    expect(normalizeDomain(' https://WWW.Menaco.sa/ar?x=1 ')).toBe('www.menaco.sa');
    expect(normalizeDomain('menaco.sa:443')).toBe('menaco.sa');
    expect(normalizeDomain('not a domain')).toBeNull();
    expect(normalizeDomain('localhost')).toBeNull();
  });

  it('stores an old address as a decoded path without query, fragment or trailing slash', () => {
    expect(normalizePath('https://menaco.sa/listings/865393/?utm=1#top')).toBe('/listings/865393');
    expect(normalizePath('listings/1')).toBe('/listings/1');
    expect(normalizePath('/ar/%D9%85%D9%8A%D9%86%D8%A7')).toBe('/ar/مينا');
    expect(normalizePath('//a//b/')).toBe('/a/b');
    expect(normalizePath('/a b')).toBe('/a%20b');
    expect(normalizePath('/')).toBe('/');
    expect(normalizePath('  ')).toBeNull();
  });

  it('makes page addresses from names, keeping Latin letters and digits', () => {
    expect(slugify('Mena 52 - Al Narjis')).toBe('mena-52-al-narjis');
    expect(slugify('مينا ٥٢')).toBe('52');
    expect(slugify('Élevée')).toBe('elevee');
    expect(slugValid('mena-52')).toBe(true);
    expect(slugValid('Mena 52')).toBe(false);
    expect(slugValid('a')).toBe(false);
  });

  it('turns a typed phone number into digits a link can use', () => {
    expect(phoneDigits('0551234567')).toBe('966551234567');
    expect(phoneDigits('+966 55 123 4567')).toBe('966551234567');
    expect(phoneDigits('٠٥٥١٢٣٤٥٦٧')).toBe('966551234567');
    expect(phoneDigits('00971501234567')).toBe('971501234567');
    expect(phoneDigits('12')).toBe('');
  });
});

describe('which host is the site', () => {
  it('keeps the app on its own address, Vercel addresses and local work', () => {
    expect(isAppHost('mena.app.wassel.example', 'https://mena.app.wassel.example')).toBe(true);
    expect(isAppHost('wd-mena-wassel1.vercel.app', 'https://mena.app.wassel.example')).toBe(true);
    expect(isAppHost('localhost:5194', null)).toBe(true);
    expect(isAppHost('menaco.sa', 'https://mena.app.wassel.example')).toBe(false);
    expect(isAppHost('www.menaco.sa', 'not a url')).toBe(false);
    expect(hostOf('WWW.Menaco.SA:443')).toBe('www.menaco.sa');
    expect(isSiteStaticPath('/brand/fonts/Tajawal-Bold.woff2')).toBe(true);
    expect(isSiteStaticPath('/brand/wassel-logo-earth.svg')).toBe(false);
  });
});
