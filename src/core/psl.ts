// Определение регистрируемого домена (eTLD+1) по Public Suffix List (4.5).
// Ядро не знает о browser.* и файловой системе: текст списка подаётся через setPslText
// (в расширении — из встроенного data/psl.dat, в тестах — из файла).
// Служебные схемы (about:, chrome://, moz-extension://, file: и адреса расширения) — метка «служебные» [У].

export const SPECIAL_SITE_KEY = 'служебные';

export interface ParsedPsl {
  rules: Set<string>;      // нормализованные правила, например "com", "co.uk"
  wildcards: Set<string>;  // родительский домен для правил вида "*.ck": "ck"
  exceptions: Set<string>; // правила "!www.ck"
}

export function parsePsl(text: string): ParsedPsl {
  const rules = new Set<string>();
  const wildcards = new Set<string>();
  const exceptions = new Set<string>();
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith('//')) continue;
    if (line.startsWith('!')) {
      exceptions.add(line.slice(1).toLowerCase());
    } else if (line.startsWith('*.')) {
      wildcards.add(line.slice(2).toLowerCase());
    } else {
      rules.add(line.toLowerCase());
    }
  }
  return { rules, wildcards, exceptions };
}

let parsed: ParsedPsl | null = null;

// Инициализация встроенным списком; вызывается фоновым процессом при старте.
export function setPslText(text: string): void {
  parsed = parsePsl(text);
}

function getPsl(): ParsedPsl {
  if (!parsed) throw new Error('psl: список не инициализирован (setPslText)');
  return parsed;
}

// Число меток публичного суффикса для hostname; для неизвестных TLD действует правило "*".
export function suffixLength(hostname: string, psl: ParsedPsl): number {
  const labels = hostname.split('.').filter((l) => l.length > 0);
  for (let i = 0; i < labels.length; i++) {
    const candidate = labels.slice(i).join('.');
    if (psl.exceptions.has(candidate)) {
      // Исключение "!www.ck": суффикс — правило без крайней левой метки.
      return labels.length - i - 1;
    }
    if (psl.rules.has(candidate)) {
      return labels.length - i;
    }
    if (i + 1 < labels.length && psl.wildcards.has(labels.slice(i + 1).join('.'))) {
      // Правило "*.parent": суффикс = одна метка + parent.
      return labels.length - i;
    }
  }
  return 1;
}

// eTLD+1 для hostname или null, если hostname целиком публичный суффикс / не имя хоста.
export function registrableDomainFromPsl(psl: ParsedPsl, hostname: string): string | null {
  const host = hostname.trim().toLowerCase().replace(/\.+$/, '');
  if (host.length === 0) return null;
  // IP-адреса и прочие не-имена не агрегируются
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[') || host.includes(':')) return null;
  const labels = host.split('.');
  const len = suffixLength(host, psl);
  if (len >= labels.length) return null; // hostname — сам публичный суффикс
  return labels.slice(labels.length - len - 1).join('.');
}

export function registrableDomain(hostname: string): string | null {
  return registrableDomainFromPsl(getPsl(), hostname);
}

export function isSpecialUrlScheme(protocol: string): boolean {
  return protocol !== 'http:' && protocol !== 'https:';
}

// Сайтовый ключ URL для статистики: eTLD+1 для http/https; служебные адреса — SPECIAL_SITE_KEY.
// Возврат null — URL неразборчив.
export function siteKeyForUrl(url: string): { key: string; special: boolean } | null {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    return null;
  }
  if (isSpecialUrlScheme(parsedUrl.protocol)) {
    return { key: SPECIAL_SITE_KEY, special: true };
  }
  const domain = registrableDomain(parsedUrl.hostname);
  if (domain === null) {
    // Публичные суффиксы и IP-адреса не становятся сайтами
    return { key: SPECIAL_SITE_KEY, special: true };
  }
  return { key: domain, special: false };
}

// Нормализованный ключ страницы: без hash, без завершающего слэша у корня.
export function pageKeyForUrl(url: string): string | null {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    return null;
  }
  if (isSpecialUrlScheme(parsedUrl.protocol)) return parsedUrl.protocol + parsedUrl.pathname;
  parsedUrl.hash = '';
  let result = parsedUrl.toString();
  if (result.endsWith('/') && parsedUrl.pathname === '/') {
    result = result.slice(0, -1);
  }
  return result;
}
