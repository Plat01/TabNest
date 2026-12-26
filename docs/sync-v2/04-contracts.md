# 4. Контракты интеграций

HTTP JSON достаточно для двух клиентов и одного сервиса. Брокер не нужен:
доставка — повторяемые HTTP-запросы и durable outbox. JSON Schema **2020-12**
выражает структуры JSON и используется прямо из OpenAPI 3.1.1. XML отсутствует,
поэтому XSD не добавляется ради демонстрации технологий.

[model.schema.json](contracts/model.schema.json) — единственный источник типов.
Standalone-обёртки имеют собственные $id/$schema. Домены `.example` обозначают
идентичность схем, а не сетевую загрузку: валидатор разрешает их локально.

| Контракт: схема / пример | Отправитель → получатель | Когда |
|---|---|---|
| [change](contracts/change.schema.json) / [пример](contracts/examples/change.json) | Локальное ядро → outbox → API | Фиксация версии, delete, undelete, restore, resolve |
| [push](contracts/push.schema.json) / [пример](contracts/examples/push.json) | Экземпляр → POST /sync/push | Сеть доступна и очередь непуста |
| [push-result](contracts/push-result.schema.json) / [пример](contracts/examples/push-result.json) | API → экземпляр | Решение по каждой операции |
| [pull](contracts/pull.schema.json) / [пример](contracts/examples/pull.json) | API → GET /sync/changes | После snapshot, polling и push |
| [conflict](contracts/conflict.schema.json) / [пример](contracts/examples/conflict.json) | API → инициатор и другие экземпляры | CAS не совпал, вариант сохранён |
| [resolution](contracts/resolution.schema.json) / [пример](contracts/examples/resolution.json) | Пользователь через ядро → push | Явный выбор варианта конфликта |
| [snapshot-page](contracts/snapshot-page.schema.json) / [пример](contracts/examples/snapshot-page.json) | API → экземпляр | Первый вход или 410 |
| [snapshot](contracts/snapshot.schema.json) / [пример](contracts/examples/snapshot.json) | Ядро ↔ API внутри Content/Version | Снимок окна, перенос v1 |
| [error](contracts/error.schema.json) / [пример](contracts/examples/error.json) | API → экземпляр | Ошибка запроса или операции |

Экспорт/импорт v1 остаётся локальным существующим форматом formatVersion=1
(его описание — spec-v1 §5.5). Новый формат файла не вводится. Прямой адаптер
миграции описан в §2; upload использует Change, не отправляет v1 export целиком
со статистикой. Контракт v2 не объявляется совместимым с экспортом v1.

## Правила обработки для всех контрактов

1. Сначала проверяется схема с format-проверками UUID/date-time и ограничениями.
   Затем семантика: ссылки внутри snapshot, unique keys, pinned-префикс, URL,
   нормализация имён, владелец, состояние, CAS, квота. Схема этого не заменяет.
2. Push/Pull/SnapshotPage имеют formatVersion=2; вложенные объекты наследуют
   версию envelope. Неизвестный formatVersion → unsupported_format без записи.
   Неизвестные поля запрещены additionalProperties=false. Расширение полей или
   enum требует новой согласованной версии контракта/API; не выкатывается
   односторонне. Клиент, встретивший неизвестный ответ, не продвигает cursor.
3. opId — идентичность намерения, requestId — корреляция попытки, instanceId —
   источник и отзыв. event.sequence — порядок доставки на пользователя.
   Отдельный messageId не нужен: opId/sequence/snapshotId уже покрывают эти роли.
4. push/change: дубликат возвращает receipt; reordering между сессиями безопасен,
   внутри сессии клиент держит только одну отправленную неполучившую ack операцию.
   Остальные локальные версии ждут ack, затем получают его revision как базу.
5. pull: событие sequence ≤ lastApplied пропускается; новые применяются по
   порядку, данные+cursor коммитятся одной локальной транзакцией. Пропуск номера
   допустим после retention только через новый snapshot, не «догадыванием» клиента.
6. conflict: дедупликация по conflictId; candidate и исходные base/observed
   неизменны. resolved из более позднего события заменяет локальный open.
   Receipt содержит только conflictId; повтор не откатывает уже применённый resolved.
7. resolution: новый opId для решения, baseRevision — свежий head исходной
   сессии; stale решение → revision_mismatch, без создания нового конфликта.
   Повтор исходного opId возвращает прежний receipt.
8. snapshot: страницы привязаны к одному snapshotId, expiry и highWater;
   сначала staging, потом атомарная замена чистого кэша. Дубликат страницы
   upsert по ID. Истечение — новый snapshot, outbox/candidates сохраняются.
9. error: code — управляющий признак; message предназначен человеку и не
   парсится. retryable=true только для временных ошибок; 401 отдельно запускает
   один refresh. Невалидный ответ → локальная ошибка протокола без удаления outbox.

Пакет ограничен 20 операциями и 5 MiB, поля — общей схемой. Сервер не доверяет
schemaVersion локальной БД. Изменение content после первой отправки запрещено:
новая пользовательская правка создаёт следующую локальную версию, а не мутирует
уже отправленную команду.
