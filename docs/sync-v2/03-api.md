# 3. HTTP API

Машиночитаемый контракт: [OpenAPI 3.1.1](api/openapi.yaml).
Общие [JSON Schema 2020-12](contracts/model.schema.json) подключены через $ref.
Версия API `/v2`, версия формата `formatVersion=2`, версия документа `2.0.0-design`.
Выбор стабильного 3.1.1 позволяет использовать тот же dialect, не вести две модели.
Адрес `sync.tabnest.example` — заглушка, развёрнутого сервиса нет.

## Интерфейсы

| operationId | HTTP | Назначение |
|---|---|---|
| getProfile | GET /me | Внутренний userId и displayName после проверки токена |
| deleteProfile | DELETE /me | Удаление аккаунта с телом confirmation=delete_profile |
| registerInstance | POST /instances | Идемпотентная регистрация/смена label своего instanceId |
| revokeInstance | DELETE /instances/{instanceId} | Отзыв экземпляра |
| getSnapshot | GET /sync/snapshot | Первоначальная и повторная синхронизация |
| pullChanges | GET /sync/changes?cursor=… | Последовательный delta-поток |
| pushChanges | POST /sync/push | Все записи и разрешение конфликтов |
| getSession | GET /sessions/{sessionId} | Session, включая deleted/purged |
| listVersions / getVersion | GET /sessions/{sessionId}/versions[/{versionId}] | История/неизменяемый снимок |
| listConflicts / getConflict | GET /conflicts[/{conflictId}] | Открытые конфликты/конкретный конфликт |

CRUD-записей отдельно нет: Change.kind=create/commit/delete/undelete/restore/resolve
в одном push-интерфейсе. commit создаёт новую версию, включая переименование с
тем же содержимым. Это сознательная цена простого полного снимка. Черновики и
статистика не создают сетевых операций до фиксации версии.

## Вход и доступ

IdP обслуживает authorization/token/revocation/discovery/JWKS вне нашего API.
Расширение — публичный OAuth клиент без secret, PKCE S256; детали [§7](07-security.md).
API принимает только access token с aud=tabnest-sync и scope sync; issuer из
фиксированного allowlist. Владелец определяется по проверенным issuer+sub.
Свежий вход для deleteProfile проверяется по доверенному auth_time, не по телу.
JWT/ключи и auth_time — обязательные критерии выбора IdP, а не готовая интеграция.

После getProfile/registerInstance запросы sync/read несут X-Instance-Id.
Он проверяется у владельца и должен быть не отозван; push.instanceId совпадает
с заголовком. Параметр не заменяет аутентификацию. getProfile/registerInstance/
deleteProfile не требуют экземпляра, чтобы можно было отозвать установки и
удалить аккаунт даже без активной установки. Все чтения/записи SQL включают user_id.
Для чужих идентификаторов ответ 404, для отозванного своего экземпляра 403.

Authorization: Bearer … обязателен на всех операциях. Content-Type: application/json
для тел; ответы JSON, 204 без тела. Cache-Control: no-store на API (версии
кэшируются только в приватной локальной БД). CORS — allowlist реальных origin
двух сборок; не `*`, без cookies. Origin не является доказательством владения.

## Пагинация и курсоры

limit 1..100, байтовый предел 5 MiB сокращает страницу. В snapshot суммарно
sessions+conflicts ≤100, а не по 100 каждого. Первый getSnapshot материализует
Session кроме purged и все open Conflict в одном REPEATABLE READ снимке с
highWater. Сервер подписывает page(snapshotId,ordinal,userId,expiry) и
deltaCursor(userId,lastSequence,retentionEpoch). nextPage=null завершает snapshot;
одинаковые deltaCursor/expiresAt/snapshotId на всех страницах. После конца
клиент атомарно переключает staging-кэш и читает deltaCursor. Версии получает
getVersion по сохранённым immutable ID. Если purged во время загрузки — getVersion
404, клиент читает delta; грязную локальную ветку сохраняет.

changes выдаёт события строго по sequence > cursor. hasMore=true требует
продолжения без задержки; при false клиент ждёт следующего polling. nextCursor
указывает на последний просмотренный номер, пустой ответ допустим. Повтор
страницы безопасен. Подделка/чужой cursor → 400 invalid_request; истёкший валидный
→ 410 cursor_expired. Истёкший snapshot → 410 snapshot_expired и новый snapshot.
Курсор — не временная метка. Клиент не вычисляет и не сравнивает его строковое значение.

История: keyset по (createdAt,versionId), page фиксирует верхнюю границу первого
чтения; новые версии — на новом обходе. Conflict list — вспомогательная навигация,
не источник строгого снимка; окончательную сходимость даёт changes.

## Конкуренция, результаты и идемпотентность

baseRevision — ожидаемая Session.revision; create требует 0 и отсутствующий ID.
Ни ETag/If-Match, ни часы клиента дополнительно не нужны. Конкретные действия
описаны в [протоколе](06-protocol.md). Получение remote версии не изменяет базу
открытого/dirty локального снимка автоматически.

Весь envelope проверяется до выполнения: размер/formatVersion/instance/схема,
уникальные opId и не более одной операции на sessionId в одном пакете. Нарушение
→ HTTP error, ничего не применено. Затем операции идут по порядку массива,
каждая в своей транзакции. Ответ 200 PushResult содержит столько же results
в том же порядке. outcome=conflict — сохранён конфликт, исходная запись не принята;
outcome=rejected — окончательная ошибка операции. Другие операции могут быть приняты.
При server failure возможен частичный commit без ответа: повторить весь пакет.

opId генерируется до первой отправки, не меняется при retry. Receipt ключ
(userId,opId), сохраняется до удаления профиля. Он хранит исходный результат;
даже после изменения Session повтор возвращает прежний результат. Клиент
получает свежий head через delta. Тот же opId с другим деревом операции или
другим instanceId → rejected idempotency_mismatch. requestId — корреляция попытки,
может меняться; он не входит в hash операции. JSON форматирование/порядок ключей
не меняют hash; массивы сохраняют порядок. Дубликат opId внутри envelope → 400.
Неопределённый сетевой исход не повод создавать новый opId.

## Ошибки и пределы

Общий Error: code, message (без пользовательских URL), requestId UUID, retryable.
Точный enum в схеме. Для per-operation error тот же формат внутри Result.

| HTTP / code | Действие клиента |
|---|---|
| 400 invalid_request / unsupported_format | Исправить контракт, очередь сохранить; автоматический retry не нужен |
| 401 unauthorized | Одно обновление токена, затем paused до входа |
| 403 forbidden | Остановить upload экземпляра; проверить scope/отзыв |
| 404 not_found | Не подбирать чужие ID; локальные данные сохранить |
| 409 revision_mismatch / name_taken / invalid_transition / version_exists / idempotency_mismatch | Обновить head/имя; исправленная команда имеет новый opId |
| 410 cursor_expired / snapshot_expired | Полная синхронизация; outbox не удалять |
| 413 payload_too_large / quota_exceeded | Разбить пакет либо освободить квоту; локальный снимок сохранить |
| 429 rate_limited | Retry-After, затем jitter |
| 500 internal_error / 503 internal_error | Повтор того же opId; 503 учитывает Retry-After |

Для push ошибки бизнес-операций из строки 409/404/413 обычно находятся в
200/rejected; HTTP-коды применяются к envelope или всему запросу. Отсутствующая
сессия при commit/delete → rejected not_found без утечки чужих данных.
Рекомендуемые пределы P-01: §1. Предел 100 сессий считается для active+deleted
одного владельца, graveyard исключён. Квота 100 MiB считается по UTF-8 JSON
версий и всех ещё хранимых candidate; receipts/events/служебные snapshot-копии
учитываются отдельно при расчёте инфраструктуры. Реализация проверяет байтовый размер
до разбора и квоту транзакционно под блокировкой пользователя; gzip не снимает
лимит распакованного тела. Ответ 429/503 несёт Retry-After в секундах.

Примеры: [push](contracts/examples/push.json),
[успешный результат](contracts/examples/push-result.json),
[410](contracts/examples/error.json), [delta](contracts/examples/pull.json).
Ошибочный Change с baseRevision=-1 не соответствует схеме; stale положительная
база соответствует схеме, но превращается в Conflict по бизнес-правилам.
