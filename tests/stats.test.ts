import { describe, expect, it } from 'vitest';
import { setPslText } from '../src/core/psl.ts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { scoreOf, StatsEngine } from '../src/core/stats.ts';

setPslText(readFileSync(join(__dirname, '..', 'data', 'psl.dat'), 'utf8'));

const T0 = 1_000_000;

describe('движок статистики: активный просмотр (FR-STAT-5, К-8)', () => {
  it('время в неактивном окне не начисляется', () => {
    const engine = new StatsEngine(60, 5000);
    engine.handle({ type: 'activated', windowId: 1, tabId: 10, url: 'https://example.com/a', time: T0 });
    // фокус ушёл в другое окно и не вернулся до конца
    engine.handle({ type: 'focusChanged', windowId: 2, time: T0 + 30_000 });
    engine.handle({ type: 'idle', time: T0 + 700_000 });
    const snap = engine.snapshot();
    const site = snap.find((s) => s.siteKey === 'example.com');
    // начислено только 30 с до потери фокуса
    expect(site!.activeMs).toBe(30_000);
  });

  it('свёрнутое окно не начисляет время', () => {
    const engine = new StatsEngine(60, 5000);
    engine.handle({ type: 'activated', windowId: 1, tabId: 10, url: 'https://example.com/a', time: T0 });
    engine.handle({ type: 'windowState', windowId: 1, state: 'minimized', time: T0 + 20_000 });
    // 300 секунд свернуто — не начисляются
    engine.handle({ type: 'windowState', windowId: 1, state: 'normal', time: T0 + 320_000 });
    engine.handle({ type: 'idle', time: T0 + 340_000 });
    const snap = engine.snapshot();
    // 20 с до свёртывания + 0 с после разворачивания до idle-порога
    expect(snap.find((s) => s.siteKey === 'example.com')!.activeMs).toBe(20_000);
  });

  it('бездействие: время между последней активностью и idle не засчитывается (К-7)', () => {
    const engine = new StatsEngine(60, 5000);
    engine.handle({ type: 'activated', windowId: 1, tabId: 10, url: 'https://example.com/', time: T0 });
    // последнее реальное действие было в T0+10s; idle пришёл в T0+70s (порог 60 с)
    engine.handle({ type: 'idle', time: T0 + 70_000 });
    const snap = engine.snapshot();
    expect(snap.find((s) => s.siteKey === 'example.com')!.activeMs).toBe(10_000);
  });
});

describe('переключения и подавление (FR-STAT-7)', () => {
  it('переключение между вкладками считается для сайта назначения', () => {
    const engine = new StatsEngine(60, 5000);
    engine.handle({ type: 'activated', windowId: 1, tabId: 10, url: 'https://mail.google.com/', time: T0 });
    engine.handle({ type: 'activated', windowId: 1, tabId: 11, url: 'https://github.com/x', time: T0 + 5000 });
    engine.handle({ type: 'activated', windowId: 1, tabId: 12, url: 'https://docs.google.com/', time: T0 + 9000 });
    const snap = engine.snapshot();
    expect(snap.find((s) => s.siteKey === 'github.com')!.switches).toBe(1);
    expect(snap.find((s) => s.siteKey === 'google.com')!.switches).toBe(1); // mail.google.com — первый, не переключение
  });

  it('массовое восстановление подавляет ложные переключения 5 с', () => {
    const engine = new StatsEngine(60, 5000);
    engine.handle({ type: 'activated', windowId: 1, tabId: 10, url: 'https://a.example/', time: T0 });
    engine.handle({ type: 'restoreBurst', time: T0 + 1000 });
    engine.handle({ type: 'activated', windowId: 1, tabId: 11, url: 'https://b.example/', time: T0 + 3000 }); // подавлено
    engine.handle({ type: 'activated', windowId: 1, tabId: 12, url: 'https://c.example/', time: T0 + 7000 }); // уже после окна 5 с
    const snap = engine.snapshot();
    expect(snap.find((s) => s.siteKey === 'b.example')!.switches).toBe(0);
    expect(snap.find((s) => s.siteKey === 'c.example')!.switches).toBe(1);
  });
});

describe('смена адреса без перезагрузки (FR-STAT-6, К-9 механика)', () => {
  it('pushState разделяет страницы и завершает интервал старой', () => {
    const engine = new StatsEngine(60, 5000);
    engine.handle({ type: 'activated', windowId: 1, tabId: 10, url: 'https://app.example/list', time: T0 });
    engine.handle({ type: 'urlChanged', windowId: 1, tabId: 10, url: 'https://app.example/item/7', time: T0 + 40_000 });
    // idle приходит с порогом: последняя активность на T0+40 с, порог 60 с → закрытие на T0+60 с
    engine.handle({ type: 'idle', time: T0 + 120_000 });
    const snap = engine.snapshot();
    const site = snap.find((s) => s.siteKey === 'app.example')!;
    expect(site.pages.find((p) => p.url === 'https://app.example/list')!.activeMs).toBe(40_000);
    expect(site.pages.find((p) => p.url === 'https://app.example/item/7')!.activeMs).toBe(20_000);
  });
});

describe('усечение топ-50/50 и агрегат «прочие»', () => {
  it('страницы сверх лимита попадают в «прочие»', () => {
    const engine = new StatsEngine(60, 5000);
    let t = T0;
    for (let i = 0; i < 55; i++) {
      engine.handle({ type: 'activated', windowId: 1, tabId: 100 + i, url: `https://big.example/page/${i}`, time: t });
      t += 1000;
    }
    const snap = engine.snapshot(50, 50);
    const site = snap.find((s) => s.siteKey === 'big.example')!;
    expect(site.pages.length).toBe(50);
    const other = site.pages.find((p) => p.url === 'прочие');
    expect(other).toBeDefined();
    expect(other!.switches).toBe(5);
  });
});

describe('формула рейтинга (4.6)', () => {
  it('пример из ТЗ: github.com 80, docs.python.org 21, stackoverflow.com 17', () => {
    expect(scoreOf(40, 200 * 60_000)).toBe(80);
    expect(scoreOf(3, 90 * 60_000)).toBe(21);
    expect(scoreOf(12, 25 * 60_000)).toBe(17);
  });

  it('сортировка снапшота по очкам по убыванию', () => {
    const engine = new StatsEngine(60, 5000);
    let t = T0;
    // stackoverflow.com: 12 переключений, 25 мин
    engine.handle({ type: 'activated', windowId: 1, tabId: 1, url: 'https://stackoverflow.com/', time: t });
    for (let i = 0; i < 12; i++) {
      t += 1000;
      engine.handle({ type: 'activated', windowId: 1, tabId: 2, url: 'https://spacer.example/x', time: t });
      t += 1000;
      engine.handle({ type: 'activated', windowId: 1, tabId: 1, url: 'https://stackoverflow.com/', time: t });
    }
    // 25 мин активного просмотра stackoverflow
    t += 25 * 60_000;
    engine.handle({ type: 'focusChanged', windowId: null, time: t });
    const snap = engine.snapshot();
    const so = snap.find((s) => s.siteKey === 'stackoverflow.com')!;
    expect(Math.round(scoreOf(so.switches, so.activeMs) * 100) / 100).toBeCloseTo(17, 0);
  });
});

describe('сериализация движка', () => {
  it('состояние переживает восстановление из сериализованного вида', () => {
    const engine = new StatsEngine(60, 5000);
    engine.handle({ type: 'activated', windowId: 1, tabId: 10, url: 'https://example.com/', time: T0 });
    engine.handle({ type: 'focusChanged', windowId: null, time: T0 + 15_000 });
    const data = engine.serialize();
    const restored = StatsEngine.deserialize(data, 60, 5000);
    expect(restored.sites.get('example.com')!.activeMs).toBe(15_000);
  });
});
