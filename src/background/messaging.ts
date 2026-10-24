// Единая точка приёма команд UI в фоновом процессе (шаг 0.5).
// Фон — единая точка истины: UI не пишет в хранилище, только шлёт команды.

import type { TabNestRequest, TabNestResponse } from '../core/types.ts';

export type CommandHandler = (payload: unknown) => Promise<unknown> | unknown;
export type CommandRegistry = Partial<Record<TabNestRequest['command'], CommandHandler>>;

export function createDispatcher(registry: CommandRegistry): (raw: unknown) => Promise<TabNestResponse> {
  return async (raw: unknown): Promise<TabNestResponse> => {
    const request = raw as Partial<TabNestRequest> | null;
    if (!request || typeof request !== 'object' || typeof request.id !== 'string' || typeof request.command !== 'string') {
      return { id: '', ok: false, error: 'bad-request' };
    }
    const handler = registry[request.command];
    if (!handler) {
      return { id: request.id, ok: false, error: `unknown-command:${request.command}` };
    }
    try {
      const result = await handler(request.payload);
      return { id: request.id, ok: true, result };
    } catch (err) {
      return { id: request.id, ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  };
}
