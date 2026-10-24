// Каркас типов TabNest. Протокол команд UI -> фон (шаг 0.5).
// Полная модель данных сущностей (раздел 5.2 ТЗ) — шаг 1.1.

export type CommandName =
  | 'list' | 'get' | 'save' | 'restore' | 'focus' | 'copy'
  | 'rename' | 'trash' | 'history' | 'stats' | 'export' | 'import';

export interface TabNestRequest {
  id: string;
  command: CommandName;
  payload?: unknown;
}

export interface TabNestResponse {
  id: string;
  ok: boolean;
  result?: unknown;
  error?: string;
}

// Каркас кратких данных сессии для списков UI; детализируется на шаге 1.1.
export interface SessionSummary {
  sessionId: string;
  name: string;
  state: 'open' | 'closed' | 'closed-unknown';
  updatedAt: number;
  tabCount: number;
}
