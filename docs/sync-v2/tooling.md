> Историческая запись настройки среды от 2026-10-27, до создания комплекта.
> Состав перенесённого комплекта — в [указателе](README.md), исторические результаты —
> в [отчёте](validation.md). Все описания установок, путей и команды ниже относятся
> к `/home/dima/programming/tabnest_docs`, а не к репозиторию расширения TabNest.

# TabNest — среда проектирования второго этапа

Здесь локально установлены средства для подготовки документации синхронизации
сессий между Chrome, Firefox и устройствами. Сам комплект проектной документации
ещё не подготовлен; исходное задание сохранено в
[requirements/stage-2-brief.txt](requirements/stage-2-brief.txt).

## Что установлено

| Средство | Назначение | Расположение |
|---|---|---|
| MCP `tabnest_fetch`, пакет `mcp-server-fetch` 2026.10.24 | Чтение официальных спецификаций по URL, без API-ключа | `.venv`, настройка `.codex/config.toml` |
| Skill `tabnest-sync-design` | Подготовка и согласование ERD, API, сообщений, статусов и сценариев TabNest | `.agents/skills/tabnest-sync-design/SKILL.md` |
| Redocly CLI 2.71.1 | Линтинг OpenAPI и разрешение ссылок | `node_modules` |
| jsonschema 4.26.0 | Проверка JSON Schema, примеров и форматов | `.venv` |
| pglast 7.21 | Разбор синтаксиса SQL PostgreSQL | `.venv` |
| Mermaid 12.2.0 + jsdom 26.1.0 | Разбор Mermaid в Markdown и `.mmd`, включая статусные модели | `node_modules` |

Установки проектные. Пользовательский `~/.codex/config.toml` и глобальные skills
не изменялись. MCP для файлов не требуется: у агента уже есть доступ к проекту.
Для SQL на этапе проектирования достаточно локального парсера; подключение
MCP к рабочей базе данных не требуется.

Skill создан специально под приложенное задание с помощью `skill-creator`.
В просмотренном официальном каталоге `openai/skills` отдельного skill для
такого комплекта системного анализа нет.

## Использование

Требуются `uv`, Python ≥ 3.12 и Node.js ≥ 22.12.0. Они доступны на текущем компьютере.
Для повторной установки из зафиксированных lock-файлов:

```bash
uv sync --frozen
npm ci --ignore-scripts
```

Открой новую сессию Codex в этой папке. Skill будет доступен на следующем ходе;
его можно явно вызвать как `$tabnest-sync-design`. Для MCP может потребоваться
перезапуск сессии. Codex загружает проектную конфигурацию для доверенных проектов.

Проверка того, какую настройку видит CLI:

```bash
codex mcp get tabnest_fetch
```

В `.codex/config.toml` указан абсолютный `cwd` текущего проекта, чтобы MCP
запускался и при работе из вложенной папки. При переносе репозитория обнови `cwd`.

Команды для будущих артефактов (пути ниже — примеры, этих файлов пока нет):

```bash
npm run lint:openapi -- docs/api/openapi.yaml
npm run bundle:openapi -- docs/api/openapi.yaml -o /tmp/tabnest-openapi.yaml
uv run --frozen python scripts/check-contract.py docs/contracts/change.schema.json docs/contracts/examples/change.json
uv run --frozen python scripts/check-sql.py docs/data/model.sql
npm run check:mermaid -- docs/data/model.md docs/lifecycle.md
```

JSON-валидатор поддерживает локальные `$ref`, включая схемы с HTTP `$id`:
соседние JSON Schema регистрируются по `$id`, файловому URI и относительному
пути от `$id` корневой схемы. Схемы должны явно задавать `$schema`.
Сетевые ссылки автоматически не скачиваются. Общие схемы держи в одной папке
или её подпапках; ссылки выше корня этой папки не загружаются.

## Фактически выполненные проверки — 2026-10-27

- `codex mcp get tabnest_fetch`: проектная конфигурация прочитана, MCP включён.
- Запуск MCP через stdio: `initialize` и `tools/list` успешны, инструмент `fetch` доступен.
- Вызовы `fetch` для JSON Schema и OpenAPI завершились сетевой ошибкой при чтении
  `robots.txt`. Полный проход MCP → внешняя страница **не подтверждён**.
  Прямые запросы HTTP-клиентом к тем же доменам иногда проходили; в окружении
  используется HTTP-прокси, причина нестабильности окончательно не установлена.
  Обход проверки robots и доступ к приватным IP не включались.
- Валидатор skill: `Skill is valid!`.
- OpenAPI 3.1: корректный временный документ принят, сломанный `$ref` отклонён
  правилами Redocly `spec`. Строгий профиль для будущего API настроен отдельно.
- JSON Schema 2020-12: пример с UUID и внешним локальным `$ref` принят;
  пример с неверным UUID отклонён.
- SQL: корректный `CREATE TABLE` разобран; синтаксически ошибочный отклонён.
- Mermaid: ERD, stateDiagram-v2 и sequenceDiagram разобраны из временного Markdown;
  неизвестный тип диаграммы отклонён.
- `uv lock --check`, `npm ls --depth=0` и `git diff --check` успешны.

Проверки использовали временные примеры, а не проектируемый API TabNest.
SQL не исполнялся в PostgreSQL, диаграммы не рендерились. Семантическая
согласованность будущего комплекта потребует отдельной проверки.

## Источники настройки

Проверены 2026-10-27:

- [Конфигурация Codex в проекте](https://developers.openai.com/codex/config-basic/).
- [MCP и настройки STDIO](https://developers.openai.com/codex/mcp/).
- [Обнаружение локальных skills](https://developers.openai.com/codex/skills/).
- [Исходный Fetch MCP server](https://github.com/modelcontextprotocol/servers/tree/main/src/fetch)
  — README также прочитан через raw.githubusercontent.com.
- [Установка Redocly CLI](https://redocly.com/docs/cli/installation)
  и [правила lint](https://redocly.com/docs/cli/commands/lint).
- [jsdom](https://github.com/jsdom/jsdom) — DOM для разбора статусных диаграмм Mermaid.

Точные версии Python-зависимостей и их хеши находятся в `uv.lock`,
Node-зависимостей — в `package-lock.json`.
