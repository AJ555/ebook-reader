// Network access for catalogues and downloads.
//
// In the phone app, fetch() goes through the native HTTP stack (CapacitorHttp),
// so any site works without CORS. In a browser, sites that send no CORS headers
// are fetched through the app's own small proxy (server.mjs / the Vite dev
// server), which only forwards to the hosts listed there.
import { Capacitor } from '@capacitor/core';

export const native = Capacitor.isNativePlatform();
export const platform = Capacitor.getPlatform(); // 'android' | 'ios' | 'web'

/** Hosts that answer browsers directly (they send Access-Control-Allow-Origin). */
const CORS_OK = new Set(['gutendex.com', 'archive.org', 'standardebooks.org', 'en.wikisource.org', 'api.dictionaryapi.dev', 'en.wikipedia.org', 'api.mymemory.translated.net', 'cdn.jsdelivr.net', 'data.jsdelivr.com']);

function viaProxy(url: string) {
  const u = new URL(url);
  // Pages and APIs send CORS headers; downloads and Standard Ebooks' images don't.
  if (CORS_OK.has(u.host) && !u.pathname.startsWith('/download/') && !u.pathname.includes('/downloads/') && !u.pathname.startsWith('/images/')) return url;
  return `./proxy?u=${encodeURIComponent(url)}`;
}

export async function get(url: string, init?: RequestInit & { timeout?: number }): Promise<Response> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), init?.timeout ?? 45000);
  try {
    return await fetch(native ? url : viaProxy(url), { ...init, signal: ctl.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function getJson<T = any>(url: string, init?: RequestInit & { timeout?: number }): Promise<T> {
  const r = await get(url, init);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

export async function getText(url: string, init?: RequestInit & { timeout?: number }): Promise<string> {
  const r = await get(url, init);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
}

/** Small JSON response cache in localStorage (catalogue pages, a few days). */
export async function cachedJson<T = any>(key: string, url: string, days = 3, fetcher: () => Promise<T> = () => getJson<T>(url)): Promise<T> {
  const CK = 'quire.netcache';
  let cache: Record<string, { t: number; d: any }> = {};
  try {
    cache = JSON.parse(localStorage.getItem(CK) || '{}');
  } catch {
    /* corrupt cache */
  }
  const k = key + '|' + url;
  const hit = cache[k];
  if (hit && Date.now() - hit.t < days * 864e5) return hit.d;
  const d = await fetcher();
  cache[k] = { t: Date.now(), d };
  const keys = Object.keys(cache).sort((a, b) => cache[b].t - cache[a].t).slice(0, 60);
  try {
    localStorage.setItem(CK, JSON.stringify(Object.fromEntries(keys.map((x) => [x, cache[x]]))));
  } catch {
    localStorage.removeItem(CK);
  }
  return d;
}
