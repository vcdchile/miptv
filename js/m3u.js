/**
 * Safe M3U/M3U8 parser, GitHub URL normalizer, remote config checker,
 * and optional online/offline signal tester for Miptv PWA.
 */

export const SECTION_ALL = 'Todos';
export const SECTION_FAVORITES = 'Favoritos';
export const DEFAULT_SECTION = 'General';
export const APP_VERSION_CODE = 1;

const ATTR_QUOTED_RE = /([a-zA-Z0-9_-]+)=["']([^"']*)["']/g;
const ATTR_UNQUOTED_RE = /([a-zA-Z0-9_-]+)=([^\s,"']+)/g;

export function isSafeHttpUrl(raw) {
  if (!raw || typeof raw !== 'string') return false;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export function stripFragment(url) {
  const idx = url.indexOf('#');
  return idx >= 0 ? url.slice(0, idx).trim() : url.trim();
}

export function normalizeGitHubUrl(rawUrl) {
  const trimmed = stripFragment(String(rawUrl || '').trim().replace(/^["']|["']$/g, ''));
  if (!trimmed) return '';
  const ghPrefix = 'https://github.com/';
  if (trimmed.startsWith(ghPrefix) && trimmed.includes('/blob/')) {
    const rest = trimmed.slice(ghPrefix.length);
    const idx = rest.indexOf('/blob/');
    return `https://raw.githubusercontent.com/${rest.slice(0, idx)}/${rest.slice(idx + 6)}`;
  }
  if (trimmed.startsWith(ghPrefix) && trimmed.includes('/raw/')) {
    const rest = trimmed.slice(ghPrefix.length);
    const idx = rest.indexOf('/raw/');
    return `https://raw.githubusercontent.com/${rest.slice(0, idx)}/${rest.slice(idx + 5)}`;
  }
  if (trimmed.startsWith('https://gist.github.com/') && !trimmed.includes('/raw')) {
    return `${trimmed.replace(/\/+$/, '').replace('https://gist.github.com/', 'https://gist.githubusercontent.com/')}/raw`;
  }
  return trimmed;
}

export function deriveSiblingRemoteConfigUrl(playlistUrl) {
  const clean = normalizeGitHubUrl(playlistUrl);
  if (!isSafeHttpUrl(clean)) return null;
  const qIdx = clean.indexOf('?');
  const base = qIdx >= 0 ? clean.slice(0, qIdx) : clean;
  const query = qIdx >= 0 ? clean.slice(qIdx) : '';
  const lastSlash = base.lastIndexOf('/');
  if (lastSlash <= 8) return null;
  return `${base.slice(0, lastSlash + 1)}remote_config.json${query}`;
}

export function applyCorsProxy(url, proxyPrefix) {
  const cleanProxy = String(proxyPrefix || '').trim();
  if (!cleanProxy || !isSafeHttpUrl(cleanProxy)) return url;
  if (cleanProxy.includes('{url}')) {
    return cleanProxy.replace('{url}', encodeURIComponent(url));
  }
  const sep = cleanProxy.endsWith('?') || cleanProxy.endsWith('=') || cleanProxy.endsWith('/') ? '' : '?url=';
  return `${cleanProxy}${sep}${encodeURIComponent(url)}`;
}

function findTitleCommaIndex(headerAndTitle) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < headerAndTitle.length; i++) {
    const ch = headerAndTitle[i];
    if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === ',' && !inSingle && !inDouble) return i;
  }
  return headerAndTitle.lastIndexOf(',');
}

function parseAttributes(meta) {
  const result = Object.create(null);
  ATTR_QUOTED_RE.lastIndex = 0;
  let match;
  while ((match = ATTR_QUOTED_RE.exec(meta)) !== null) {
    result[match[1].toLowerCase()] = match[2];
  }
  ATTR_UNQUOTED_RE.lastIndex = 0;
  while ((match = ATTR_UNQUOTED_RE.exec(meta)) !== null) {
    const key = match[1].toLowerCase();
    if (!(key in result)) {
      result[key] = match[2];
    }
  }
  return result;
}

function normalizeSectionName(raw) {
  if (!raw) return null;
  const cleaned = String(raw).split(';')[0].trim().replace(/\s+/g, ' ');
  return cleaned || null;
}

function stableChannelId(name, section, url) {
  // Fast deterministic FNV-1a 64-bit style hex ID for browser stability
  const input = `${name}|${section}|${url}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function parseM3u(rawContent, defaultSection = DEFAULT_SECTION) {
  if (!rawContent || typeof rawContent !== 'string') return [];
  const cleaned = rawContent.replace(/^\uFEFF/, '');
  const lines = cleaned
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const channels = [];
  let pendingName = null;
  let pendingLogo = null;
  let pendingSection = null;
  let pendingTvgId = null;

  for (const line of lines) {
    const lower = line.toLowerCase();
    if (lower.startsWith('#extm3u')) continue;

    if (lower.startsWith('#extinf:')) {
      const headerAndTitle = line.slice(8);
      const commaIdx = findTitleCommaIndex(headerAndTitle);
      const metaPart = commaIdx >= 0 ? headerAndTitle.slice(0, commaIdx) : headerAndTitle;
      const titlePart = commaIdx >= 0 ? headerAndTitle.slice(commaIdx + 1).trim() : '';

      const attrs = parseAttributes(metaPart);
      const tvgName = (attrs['tvg-name'] || '').trim();
      pendingName = titlePart || tvgName || `Canal ${channels.length + 1}`;
      const candidateLogo = (attrs['tvg-logo'] || attrs['logo'] || '').trim();
      pendingLogo = isSafeHttpUrl(candidateLogo) ? candidateLogo : null;
      pendingSection = normalizeSectionName(attrs['group-title']);
      pendingTvgId = (attrs['tvg-id'] || '').trim() || null;
      continue;
    }

    if (lower.startsWith('#extgrp:')) {
      const grp = normalizeSectionName(line.slice(8));
      if (grp) pendingSection = grp;
      continue;
    }

    if (line.startsWith('#')) continue;

    const pipeIdx = line.indexOf('|');
    const cleanUrl = (pipeIdx >= 0 ? line.slice(0, pipeIdx) : line).trim();
    if (isSafeHttpUrl(cleanUrl)) {
      const name = pendingName || `Canal ${channels.length + 1}`;
      const section = pendingSection || defaultSection;
      channels.push({
        id: stableChannelId(name, section, cleanUrl),
        name,
        section,
        logoUrl: pendingLogo,
        streamUrl: cleanUrl,
        tvgId: pendingTvgId,
      });
    }
    pendingName = null;
    pendingLogo = null;
    pendingSection = null;
    pendingTvgId = null;
  }

  return channels;
}

export function buildSections(channels, favoriteIds) {
  const dynamic = [];
  const seen = new Set();
  for (const ch of channels) {
    if (!seen.has(ch.section)) {
      seen.add(ch.section);
      dynamic.push(ch.section);
    }
  }
  const hasFav = favoriteIds.size > 0;
  return [SECTION_ALL, ...(hasFav ? [SECTION_FAVORITES] : []), ...dynamic];
}

export async function fetchPlaylistFromSource({ url, token, corsProxy }) {
  const cleanOriginal = stripFragment(String(url || '').trim().replace(/^["']|["']$/g, ''));
  if (!isSafeHttpUrl(cleanOriginal)) {
    throw new Error('URL de lista inválida. Usa un enlace http:// o https://');
  }
  const normalized = normalizeGitHubUrl(cleanOriginal);
  const candidates = normalized !== cleanOriginal ? [normalized, cleanOriginal] : [normalized];
  const cleanToken = String(token || '').trim();
  const authAttempts = cleanToken ? [cleanToken, null] : [null];
  let lastStatus = null;

  for (const candidate of candidates) {
    const requestUrl = applyCorsProxy(candidate, corsProxy);
    for (const authToken of authAttempts) {
      const headers = {};
      if (authToken) {
        headers.Authorization = `Bearer ${authToken}`;
        if (candidate.toLowerCase().includes('api.github.com')) {
          headers.Accept = 'application/vnd.github.v3.raw';
        }
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      try {
        const res = await fetch(requestUrl, {
          method: 'GET',
          cache: 'no-store',
          headers,
          signal: controller.signal,
        });
        if (!res.ok) {
          lastStatus = res.status;
          continue;
        }
        const text = await res.text();
        const channels = parseM3u(text);
        if (channels.length === 0) {
          throw new Error('El archivo no contiene canales M3U/M3U8 válidos.');
        }
        return { raw: text, channels, updatedAt: Date.now() };
      } catch (err) {
        if (err && err.message && err.message.includes('válidos')) throw err;
        lastStatus = lastStatus || 'CORS/Red';
      } finally {
        clearTimeout(timer);
      }
    }
  }

  throw new Error(
    `No se pudo descargar la lista (${lastStatus ?? 'error de red'}). Revisa el enlace, token o bloqueo CORS.`
  );
}

export async function fetchRemoteStatus({ playlistUrl, configUrl, token, corsProxy }) {
  const target =
    stripFragment(String(configUrl || '').trim()) ||
    deriveSiblingRemoteConfigUrl(playlistUrl);
  if (!target || !isSafeHttpUrl(target)) {
    return { isActive: true, minVersion: 1, message: null };
  }
  const requestUrl = applyCorsProxy(normalizeGitHubUrl(target), corsProxy);
  const cleanToken = String(token || '').trim();
  const attempts = cleanToken ? [cleanToken, null] : [null];

  for (const authToken of attempts) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const headers = {};
      if (authToken) headers.Authorization = `Bearer ${authToken}`;
      const res = await fetch(requestUrl, {
        method: 'GET',
        cache: 'no-store',
        headers,
        signal: controller.signal,
      });
      if (!res.ok) continue;
      const text = (await res.text()).trim();
      if (!text.startsWith('{')) continue;
      const obj = JSON.parse(text);
      const isActive =
        typeof obj.activa === 'boolean'
          ? obj.activa
          : typeof obj.active === 'boolean'
            ? obj.active
            : true;
      const minVersion = Number(
        obj.min_version ?? obj.minVersion ?? obj.min_version_code ?? 1
      ) || 1;
      const message = String(obj.mensaje || obj.message || '').trim() || null;
      return { isActive, minVersion, message };
    } catch {
      // Ignore network/CORS issues for optional remote switch check
    } finally {
      clearTimeout(timer);
    }
  }

  return { isActive: true, minVersion: 1, message: null };
}

export async function checkChannelSignal(streamUrl, corsProxy, parentSignal) {
  if (!isSafeHttpUrl(streamUrl)) return 'offline';
  const targetUrl = applyCorsProxy(streamUrl, corsProxy);
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (parentSignal) {
    if (parentSignal.aborted) return 'unknown';
    parentSignal.addEventListener('abort', onAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(targetUrl, {
      method: 'GET',
      cache: 'no-store',
      mode: 'cors',
      signal: controller.signal,
    });
    return res.ok ? 'online' : 'offline';
  } catch {
    if (parentSignal && parentSignal.aborted) return 'unknown';
    // Fallback probe with no-cors to verify server reachability when CORS blocks headers
    const fallbackCtrl = new AbortController();
    const fallbackTimer = setTimeout(() => fallbackCtrl.abort(), 3500);
    try {
      await fetch(targetUrl, {
        method: 'GET',
        mode: 'no-cors',
        cache: 'no-store',
        signal: fallbackCtrl.signal,
      });
      return 'online';
    } catch {
      return 'offline';
    } finally {
      clearTimeout(fallbackTimer);
    }
  } finally {
    clearTimeout(timer);
    if (parentSignal) parentSignal.removeEventListener('abort', onAbort);
  }
}
