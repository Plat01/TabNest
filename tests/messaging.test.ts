import { describe, expect, it } from 'vitest';
import { createDispatcher } from '../src/background/messaging.ts';

describe('createDispatcher', () => {
  it('тестовый запрос list возвращает пустой список', async () => {
    const handle = createDispatcher({ list: () => [] });
    const response = await handle({ id: '1', command: 'list' });
    expect(response).toEqual({ id: '1', ok: true, result: [] });
  });

  it('неизвестная команда возвращает ошибку', async () => {
    const handle = createDispatcher({});
    const response = await handle({ id: '2', command: 'nosuch' });
    expect(response.ok).toBe(false);
    expect(response.error).toBe('unknown-command:nosuch');
  });

  it('ошибка обработчика превращается в ошибку ответа', async () => {
    const handle = createDispatcher({ get: () => { throw new Error('нет такой сессии'); } });
    const response = await handle({ id: '3', command: 'get' });
    expect(response).toEqual({ id: '3', ok: false, error: 'нет такой сессии' });
  });

  it('некорректный запрос отклоняется', async () => {
    const handle = createDispatcher({ list: () => [] });
    expect((await handle(null)).ok).toBe(false);
    expect((await handle({ command: 'list' })).ok).toBe(false);
    expect((await handle({ id: '4' })).ok).toBe(false);
  });
});
