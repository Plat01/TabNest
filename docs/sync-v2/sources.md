# Источники и границы проверки

Фактическая дата чтения через MCP `tabnest_fetch`: **2026-10-27**. Все ссылки
ниже ответили содержимым; это проверка документации, не работоспособности интеграции.
На внешние сервисы передавались только публичные URL спецификаций.

| Источник | Что подтверждает и где используется |
|---|---|
| [Chrome identity](https://developer.chrome.com/docs/extensions/reference/api/identity) | launchWebAuthFlow, getRedirectURL, разрешение identity; D-06, §7 |
| [Mozilla launchWebAuthFlow](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/identity/launchWebAuthFlow) | redirect/client registration, interactive по действию пользователя; §7 |
| [OpenAPI 3.1.1](https://spec.openapis.org/oas/v3.1.1.html) | Schema Object и совместимость с JSON Schema 2020-12; §3 |
| [JSON Schema 2020-12 Core](https://json-schema.org/draft/2020-12/json-schema-core) | $id, $ref, dialect, схемы сообщений; §4 |
| [IETF RFC 9700](https://www.rfc-editor.org/rfc/rfc9700.html) | §2.1.1 PKCE публичного клиента, §2.2.2 rotation refresh token; §7 |
| [PostgreSQL 16 constraints](https://www.postgresql.org/docs/16/ddl-constraints.html) | CHECK, FK, UNIQUE, частичный уникальный индекс; §2 |

Выбран стабильный OpenAPI 3.1.1, а не заявленная «последняя версия»: достаточно
нужных возможностей и установленного инструментария. PostgreSQL 16 выбран как
поддерживаемая проектная база, доступная для изолированной проверки DDL.
Прочитана также страница ограничений PostgreSQL 18; проект на её новые функции не опирается.

Локальный контекст: [ТЗ v1](../spec-v1.md) (§1, 4–9),
[план реализации v1](../implementation-plan.md), [тестирование v1](../testing.md). Пересказ статусов этих документов —
сообщённые сведения v1, не независимый аудит кода или исполнение его тестов.
Браузерные версии/совместимость групп и redirect выбранного IdP проверяются
прототипами до реализации; успешный fetch этого не доказывает.
