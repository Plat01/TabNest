// Отправка команд фоновому процессу из UI (шаг 0.5).
import type { TabNestRequest, TabNestResponse } from '../../core/types.ts';
import { getAdapter } from '../../platform/adapter.ts';

let nextId = 0;

export function sendCommand<R = unknown>(command: TabNestRequest['command'], payload?: unknown): Promise<R> {
  const request: TabNestRequest = { id: `ui-${++nextId}`, command, payload };
  return getAdapter().sendMessage(request).then((raw) => {
    const response = raw as TabNestResponse;
    if (!response || typeof response !== 'object' || typeof response.ok !== 'boolean') {
      throw new Error('tabnest: некорректный ответ фонового процесса');
    }
    if (!response.ok) {
      throw new Error(`tabnest: команда ${command} не выполнена: ${response.error ?? 'без описания'}`);
    }
    return response.result as R;
  });
}
