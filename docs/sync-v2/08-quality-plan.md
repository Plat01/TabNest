# 8. Трассировка, проверки и реализация

Статус: проектирование второго этапа. Фактические проверки комплекта и ограничения
в [validation.md](validation.md); таблица ниже — **план приёмки будущей реализации**.
Успешный линтер не доказывает реализацию, безопасность или полноту сценариев.

## Матрица трассировки

| Требование | Данные | API / контракт | Сценарий | Приёмочный тест |
|---|---|---|---|---|
| R-01 | Migration, Version | registerInstance/getSnapshot/pushChanges, Change | S-01 | T-01: до opt-in нет upload; после него выбранная история, без Stats |
| R-02 | Snapshot.Tab/Group | getVersion, Snapshot/Pull | S-01,S-02 | T-02: A Chrome → B Firefox → A сохраняет группы/пины/active; unsupported явно |
| R-03 | Outbox, LocalSyncState | pushChanges, Push | S-03 | T-03: offline 5 правок, restart, все версии доступны и догружаются |
| R-04 | Version, restoredFromVersionId | getVersion/pushChanges restore | S-07 | T-04: V1→V3 при head V2, V1/V2 неизменны, current=V3 |
| R-05 | Conflict, Receipt | pushChanges/getConflict, Conflict/Resolution | S-04,S-06 | T-05: два base=1 — head одной ветки и candidate другой; все решения |
| R-06 | Session deleted/purged | pushChanges delete/undelete, Pull | S-06 | T-06: оба порядка edit/delete, TTL boundary, stale после purge |
| R-07 | Receipt(userId,opId) | pushChanges, PushResult | S-05 | T-07: потерять ответ, 10 повторов — одна версия; другое тело отклонено |
| R-08 | staging cache, snapshot, Event | getSnapshot/pullChanges | S-03 | T-08: 410 и expiry страницы, нет пропусков и потери dirty ветки |
| R-09 | Binding, Draft, pendingRemoteRevision | pullChanges/getVersion | S-02,S-06,S-07 | T-09: remote commit/delete не меняет вкладок; применение только после выбора |
| R-10 | User, namespace, Instance | Все API, Profile | S-01,S-08 | T-10: чужие ID/курсоры/версии=404/400, поздний ответ A не касается B |
| R-11 | Stats local, account_erasure | deleteProfile, DeleteProfile | S-08 | T-11: private/URL/token утечки запрещены; удаление и backup replay |
| R-12 | Outbox/RestoreJob/Migration | pushChanges, Change | S-03,S-05,S-07 | T-12: kill до/после каждого durable шага, восстановление без тихой потери |
| N-01 | nextAttemptAt/Event | pullChanges | S-02 | T-13: P-01 p95 ≤60 с, online, awake, polling=30 с, 100 повторов |
| N-02 | квоты и Snapshot | pushChanges/getSnapshot | S-01,S-03 | T-14: 500 tabs/100 sessions, границы bytes/ops/100 MiB, 413 без потери |
| N-03 | auth session / IdP claims | Все API | S-01,S-08 | T-15: неверные state/nonce/iss/aud/exp/alg, code replay, refresh race |
| N-04 | requestId, метрики | Error | S-05,S-08 | T-16: URL с секретом и токен-сентинел нигде не встречаются в логах |

## Позитивные и негативные проверки

| Тест | Позитивная ветка | Негативная / сбой |
|---|---|---|
| T-01 | Выбраны 2 из 3 сессий, история по порядку | ID/имя заняты; миграция прервана посередине, исходник сохранён |
| T-02 | Порядок, pinned, groups, active, containerLabel | Браузер без групп/контейнеров, непередаваемые адреса — placeholders и sidecar |
| T-03 | Online восстановился, очередь по base ack | Фон убит во время flush; диск переполнен — ошибка, успешное сохранение не показывается |
| T-04 | Restore создаёт V3 | Чужой/очищенный source, stale base, versionId уже занят |
| T-05 | keep_server/apply_candidate/save_copy | Два resolve одновременно, stale head, занятое имя, quota; candidate остаётся |
| T-06 | undelete до TTL, имя свободно | Имя уже занято, после TTL, purged; delete candidate не копируется |
| T-07 | Повтор того же opId | Другой payload, другой instance, duplicate в envelope; повтор не меняет head |
| T-08 | Snapshot под нагрузкой + delta без gaps | Событие после highWater, 410, повтор/перестановка страниц, expiry, пустая страница |
| T-09 | Явный выбор remote → RestoreJob | Remote delete при dirty окне, пользователь отменил — окно и локальная ветка целы |
| T-10 | Возврат в A продолжает queue A | B token + A session/version/conflict/snapshot/page/instance, forged cursor |
| T-11 | Каскадное удаление и local purge по выбору | Offline B, старый токен, повторный provisioning, восстановление backup |
| T-12 | Resume миграции/restore и повтор push | tabs.create успел, IDB не успел: partial, сверка, без автоматического дубликата |
| T-13 | Активные два браузера | Sleeping alarms: доставка после wake, без ложной гарантии 60 с |
| T-14 | Граничные допустимые значения | 501 tabs, 21 ops, 5 MiB+1, gzip bomb, name normalization collision |
| T-15 | Code+PKCE в обеих подписанных сборках | Redirect mismatch, invalid_grant, refresh rotation ambiguity, отозванный instance |
| T-16 | Только route/code/latency/requestId | Proxy/error/crash/IdP логи с query, Authorization или телом запрещены |

Модельный oracle для T-05..08: число принятых opId равно числу ожидаемых изменений,
receipt на каждый окончательный opId, current FK существует, candidate каждой
конкурирующей ветки доступен; snapshot+delta эквивалентен head БД при остановленной
записи. Проверять разные interleaving и падение после COMMIT до ответа.

## Проверка документации

Команды ниже выполняются в исходном репозитории `/home/dima/programming/tabnest_docs`
и используют его инструменты и исходные пути. В репозитории расширения эти
скрипты и зависимости не устанавливались. Порядок проверки перенесённых файлов
описан в [указателе](README.md#проверки).

OpenAPI: `npm run lint:openapi -- docs/api/openapi.yaml`, затем
`npm run bundle:openapi -- docs/api/openapi.yaml -o /tmp/tabnest-openapi.yaml`.
Примеры: `uv run --frozen python scripts/check-contract.py docs/contracts/push.schema.json docs/contracts/examples/push.json`
и аналогично остальным; сводная проверка с позитивными/негативными вариантами:
`uv run --frozen python scripts/check-design.py`.
SQL: `uv run --frozen python scripts/check-sql.py docs/data/model.sql`; отдельно
временная PostgreSQL 16 и `scripts/sql-integrity.sql`, не рабочая БД.
Mermaid: `npm run check:mermaid -- docs/01-overview.md docs/02-data.md docs/05-lifecycle.md docs/06-protocol.md`.
Рендеринг/читаемость проверяются отдельно от parse; факт выполнения — validation.md.

Ручная сверка: общий словарь → JSON Schema → OpenAPI $ref → DDL → state guards
→ S-01..08 → T-01..16; особенно nullable, enum, immutable IDs, purged и resolved.
Нет внешних сервисов проверки с передачей проектных схем.

## План реализации и риски

| Этап | Зависимость | Результат и gate |
|---|---|---|
| I-01 | Согласование A/D/P | Утверждены URL-политика, retention, квоты, IdP и правила удаления; спецификация заморожена |
| I-02 | I-01 | Прототипы P1–P5 ниже; исправленные решения и результаты наблюдений |
| I-03 | I-02 | IDB-модель, миграционный журнал, local namespace; T-01/03/10/12 |
| I-04 | I-02 | API/DDL, роли, IdP, CAS/receipts/snapshot/retention; T-04..08/11/15 |
| I-05 | I-03,I-04 | Клиент sync и UI конфликтов/согласия; T-02/05/09 |
| I-06 | I-05 | Две сборки, fault injection, нагрузка и privacy audit; T-01..16 с протоколами |
| I-07 | I-06 | Обновлённая политика конфиденциальности и разрешения, релиз по решению владельца |

P1: PKCE redirect и session storage/refresh в Chrome и Firefox, включая остановку
фона. P2: миграция v1 с авариями между ключами storage.local и IDB, quota.
P3: CAS/receipt под параллельной нагрузкой и snapshot при конкурентных commit.
P4: группы, контейнеры, URL sanitization и окно, закрытое во время restore.
P5: удаление профиля, IdP revocation, denylist и backup replay до открытия трафика.

## Открытые вопросы

Все разрешены допущениями для текущего проектирования; перед production требуют
решения владельца: Q-01 поставщик/регион IdP и БД; Q-02 URL/query политика;
Q-03 лимиты P-01 и стоимость бессрочной истории/receipts/graveyard;
Q-04 сроки локального архива, resolved conflicts и backup; Q-05 минимальные
версии браузеров после прототипов; Q-06 юридический текст согласия/удаления.
Журнал D-01..D-07 находится в §1; изменения решения сохраняют ID, дату, причину и
влияние на контракты/сценарии. Все D предложены 2026-10-27, ещё не утверждены.
