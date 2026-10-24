import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  parsePsl, registrableDomainFromPsl, setPslText, siteKeyForUrl, pageKeyForUrl, SPECIAL_SITE_KEY,
  type ParsedPsl,
} from '../src/core/psl.ts';

const SAMPLE = `
// комментарии пропускаются
com
co.uk
ck
*.ck
!www.ck
ru
`;

function sample(): ParsedPsl {
  return parsePsl(SAMPLE);
}

describe('psl: образец правил', () => {
  it('поддомен обычного правила даёт eTLD+1', () => {
    expect(registrableDomainFromPsl(sample(), 'example.ru')).toBe('example.ru');
    expect(registrableDomainFromPsl(sample(), 'mail.example.ru')).toBe('example.ru');
  });

  it('example.co.uk — example.co.uk', () => {
    expect(registrableDomainFromPsl(sample(), 'example.co.uk')).toBe('example.co.uk');
    expect(registrableDomainFromPsl(sample(), 'mail.example.co.uk')).toBe('example.co.uk');
  });

  it('co.uk не сайт (публичный суффикс)', () => {
    expect(registrableDomainFromPsl(sample(), 'co.uk')).toBeNull();
  });

  it('wildcard *.ck и исключение !www.ck', () => {
    expect(registrableDomainFromPsl(sample(), 'foo.bar.ck')).toBe('foo.bar.ck');
    expect(registrableDomainFromPsl(sample(), 'bar.ck')).toBeNull(); // bar.ck подпадает под *.ck
    expect(registrableDomainFromPsl(sample(), 'www.ck')).toBe('www.ck'); // исключение делает www.ck регистрируемым
  });

  it('неизвестный TLD: суффикс из одной метки (правило "*")', () => {
    expect(registrableDomainFromPsl(sample(), 'host.example-tld-unknown')).toBe('host.example-tld-unknown');
    expect(registrableDomainFromPsl(sample(), 'example-tld-unknown')).toBeNull();
  });
});

describe('psl: реальный data/psl.dat', () => {
  beforeAll(() => {
    setPslText(readFileSync(join(__dirname, '..', 'data', 'psl.dat'), 'utf8'));
  });

  it('mail.google.com и docs.google.com дают google.com', () => {
    expect(siteKeyForUrl('https://mail.google.com/mail/u/0')).toEqual({ key: 'google.com', special: false });
    expect(siteKeyForUrl('https://docs.google.com/document/d/x')).toEqual({ key: 'google.com', special: false });
  });

  it('example.co.uk — example.co.uk', () => {
    expect(siteKeyForUrl('http://example.co.uk/')).toEqual({ key: 'example.co.uk', special: false });
    expect(siteKeyForUrl('http://deep.example.co.uk/a')).toEqual({ key: 'example.co.uk', special: false });
  });

  it('co.uk не сайт', () => {
    expect(siteKeyForUrl('http://co.uk/')).toEqual({ key: SPECIAL_SITE_KEY, special: true });
  });

  it('служебные схемы — метка «служебные»', () => {
    expect(siteKeyForUrl('about:blank')).toEqual({ key: SPECIAL_SITE_KEY, special: true });
    expect(siteKeyForUrl('chrome://extensions/')).toEqual({ key: SPECIAL_SITE_KEY, special: true });
    expect(siteKeyForUrl('moz-extension://uuid/popup.html')).toEqual({ key: SPECIAL_SITE_KEY, special: true });
    expect(siteKeyForUrl('file:///etc/hosts')).toEqual({ key: SPECIAL_SITE_KEY, special: true });
  });

  it('github.io — публичный суффикс, проект — сайт', () => {
    expect(siteKeyForUrl('https://user.github.io/repo/')).toEqual({ key: 'user.github.io', special: false });
  });

  it('IP-адрес не агрегируется', () => {
    expect(siteKeyForUrl('http://192.168.1.1/')).toEqual({ key: SPECIAL_SITE_KEY, special: true });
  });

  it('некорректный URL даёт null', () => {
    expect(siteKeyForUrl('::не url::')).toBeNull();
  });
});

describe('pageKeyForUrl', () => {
  it('убирает hash, сохраняет путь и запрос', () => {
    expect(pageKeyForUrl('https://example.com/a/b?q=1#frag')).toBe('https://example.com/a/b?q=1');
  });

  it('корень без лишнего слэша', () => {
    expect(pageKeyForUrl('https://example.com/')).toBe('https://example.com');
  });
});
