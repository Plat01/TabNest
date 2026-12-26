# 6. Протокол и сквозные сценарии

[Требования](01-overview.md) · [Данные](02-data.md) · [API](03-api.md) ·
[Контракты](04-contracts.md) · [Состояния](05-lifecycle.md).

## Алгоритм клиента и сервера

Клиент после входа определяет userId, регистрирует instanceId и читает snapshot
или delta. Сеть включается после opt-in. Для каждой сессии допускается одна
отправленная неподтверждённая команда. Локальные последующие версии уже сохраняются
на диск, но их wire Change формируется с базой ack предыдущей только перед первой
отправкой. После первой отправки Change неизменяем. В пакете максимум одна команда
на сессию, разные сессии обрабатываются независимо.

Поток событий обслуживает изменения Session и Conflict, а не browser-события.
sequence — строго возрастающий номер пользователя, общий для обоих типов.
revision Session равен sequence её последнего Session event. Создание/закрытие
конфликта может увеличить sequence без изменения revision Session. В delta нет
часового LWW, последовательность задаёт commit под блокировкой app_user.

Сервер на каждую Change:

1. Проверяет аутентификацию/экземпляр/схему envelope. Берёт app_user FOR UPDATE.
2. Ищет Receipt по opId; совпавший hash+instanceId возвращает исходный Result
   (только ID/revision, без URL/имени), другой payload → idempotency_mismatch.
3. Проверяет владельца, ID, состояние и CAS; исполняет действия из таблицы ниже.
4. В той же транзакции пишет новые версии, Session/Conflict, последовательные
   события, минимальный Receipt. Возвращает Result; после отправки клиент читает
   delta для актуальных объектов, Conflict получает по conflictId.

| kind | Предусловие и результат |
|---|---|
| create | base=0, sessionId никогда не существовал у владельца, versionId новый, имя свободно; Version с переданным trigger=manual/migration, Session active |
| commit | active + base=head; новая Version с переданным trigger/content, currentVersionId и name заменяются |
| delete | active + base=head; deletedAt=server now, state=deleted, current/версии сохранены |
| undelete | deleted, срок ещё не истёк, base=head, имя свободно; state=active, тот же currentVersionId |
| restore | active + base=head, sourceVersionId принадлежит сессии; скопировать snapshot источника в новый versionId, trigger=restore, restoredFromVersionId=source; имя оставить |
| resolve | open Conflict принадлежит сессии, base=head; атомарно выбранное действие + state=resolved |

create при занятом ID → rejected invalid_transition, без автоматического merge.
commit/delete/restore со stale base у существующей active/deleted/purged сессии
→ Conflict. commit к deleted/purged создаёт Conflict даже при совпавшей базе.
Для commit candidate берётся из content, для delete candidate=null/intendedState=deleted,
для restore candidate = имя текущей сессии + snapshot sourceVersionId (если источник
уже очищен — rejected not_found, локальная версия остаётся у клиента).
undelete при stale base → rejected revision_mismatch: это команда состояния,
нового содержимого в ней нет. Любая команда с baseRevision > head отклоняется
invalid_request, а не создаёт конфликт. commit/delete/restore к отсутствующему ID
→ not_found. Совпавшая база не разрешает недопустимые переходы из §5.

Конфликт не меняет Session.revision/currentVersionId. Новая конфликтующая команда
другого opId может создать ещё один Conflict; повтор того же opId — нет.
Клиент после outcome=conflict останавливает цепочку данной сессии и показывает
всю локальную ветку, включая более поздние несинхронизированные версии.

Разрешение: keep_server подтверждает отказ от candidate в облаке; клиент прежде
архивирует свою ветку локально и удаляет её только явным действием. apply_candidate
при active candidate создаёт Version trigger=conflict, делает сессию active,
включая явное восстановление из deleted до истечения TTL; после TTL даже до
запуска cleanup доступны только keep_server/save_copy для active candidate. При delete candidate переводит active
в deleted или подтверждает уже deleted. purged не воскрешается — доступны
keep_server или save_copy для active candidate. save_copy создаёт новую Session
с copySessionId/name и Version trigger=conflict. При apply_candidate/copy клиент
передаёт новый versionId и clientSavedAt; content берётся из неизменяемого candidate.
При save_copy Result.sessionId относится к копии. После принятия решения прочие
локальные версии не теряются: их можно последовательно опубликовать в выбранную
сессию или оставить локально; автоматическое удаление цепочки запрещено.

Два разных resolve одного Conflict: первый завершает его, второй получает
invalid_transition даже если base Session не менялась (например, keep_server).
Если Session изменилась после observedRevision, resolve обязан использовать
свежую baseRevision; stale решение даёт rejected revision_mismatch без нового
Conflict и не закрывает прежний.

## Доставка, retention и открытое окно

Retry network/5xx/429: те же opId, full jitter в [0,min(300,2^attempt)] секунд,
начальный cap 1 с; Retry-After — нижняя граница. Значения P-01 рекомендуемые.
Повторы планируются durable nextAttemptAt и alarms, не живущим в памяти таймером.
401 — один refresh; invalid_grant — paused. Ошибки контракта/квоты требуют действия.

Delta хранится P-01 90 дней; нижний watermark и подписанный курсор дают 410,
если гарантировать полную доставку уже нельзя. После 410 клиент сохраняет outbox,
черновики и dirty версии, загружает snapshot в staging. Отсутствующие чистые
сессии убирает из списка, отсутствующие dirty архивирует и проверяет getSession:
purged/404 не превращаются в create с тем же ID. Пользователь сохраняет копию с
новым ID либо отказывается от своей ветки. Для присутствующей dirty сессии база
остаётся исходной — следующий push обнаружит конкуренцию.

Корзина P-01 30 дней. До purge undelete разрешён, если now < deletedAt+TTL;
после срока команда отклоняется, даже если cleanup job ещё не запустился.
Purge атомарно создаёт Session event state=purged, удаляет Version и name.
Минимальный graveyard и Receipt (IDs, hash, result без content) хранятся до удаления
аккаунта: устройство offline дольше TTL не воскресит старый ID. События Session
не содержат snapshot/URL, но могут содержать имя до истечения delta retention.
Snapshot-копии удаляются после 15 минут. Resolved Conflict удаляется через 30 дней
после разрешения; open candidate удерживается до решения, показывается пользователю
как отдельная сохраняемая ветка и учитывается в квоте. Его нельзя «очистить»
вместе с корзиной. Повтор старого conflict receipt может ссылаться на уже очищенный
Conflict: getConflict=404, следует получить snapshot, а не повторно применить операцию.

Remote update/delete изменяет кэш и pendingRemoteRevision, показывает уведомление,
но не трогает tabs/window. Рабочий Draft сохраняет базу, на которой окно открыли.
Пользователь может открыть удалённую версию как копию, либо подтвердить применение
через RestoreJob с сохранением прежнего снимка. Remote delete снимает автоматическую
публикацию этого окна; следующее сохранение требует выбора конфликт/копия, а не
молчаливого undelete. Принятие нового head как базы допустимо только после выбора
пользователем и согласования с содержимым окна.

## S-01. Первый вход и публикация v1

R-01,R-02,R-10; Migration, Session, Version, Instance; getProfile/registerInstance/
getSnapshot/pushChanges; SnapshotPage/Push/Change; disabled→pending→syncing→idle.

```mermaid
sequenceDiagram
  actor U as Пользователь
  participant A as Расширение A
  participant I as IdP
  participant S as API
  U->>A: Войти и выбрать сессии/историю
  A->>I: Code + PKCE
  I-->>A: Access token
  A->>S: getProfile, registerInstance
  A->>S: getSnapshot (все страницы)
  S-->>A: Состояние и deltaCursor
  A->>A: Предпросмотр ID/имён/URL, журнал миграции
  loop От старой версии к текущей, ack перед следующей
    A->>S: pushChanges create/commit migration
    S-->>A: accepted ID/revision
  end
  A->>S: pullChanges deltaCursor
```

Совпавшие имена → выбор переименования, исходные данные не меняются молча.
Прерванная миграция продолжает прежние opId; выбранный аккаунт фиксирован в журнале.

## S-02. Изменение A → B

R-02,R-09,N-01; Version/Session/Event/Binding; pushChanges/pullChanges/getVersion;
Change/Push/Pull; A pending→syncing→idle, B idle→syncing→idle.

```mermaid
sequenceDiagram
  participant A as A
  participant S as API
  participant B as B
  A->>S: commit baseRevision=1
  S-->>A: accepted revision=2
  B->>S: pullChanges cursor=1
  S-->>B: Session revision=2
  B->>S: getVersion currentVersionId
  S-->>B: Неизменяемый снимок
  B->>B: Обновить кэш, показать remote update
  Note over B: Открытое окно остаётся прежним
```

## S-03. Offline и возврат сети

R-03,R-08,R-12; Outbox/LocalSyncState; pullChanges/getSnapshot/pushChanges;
Push/Pull/SnapshotPage; pending→offline→pending→syncing.

```mermaid
sequenceDiagram
  participant A as A
  participant L as IndexedDB
  participant S as API
  A->>L: Версии и очередь в транзакции offline
  A->>S: pullChanges после подключения
  alt cursor valid
    S-->>A: Delta
  else cursor expired
    S-->>A: 410 cursor_expired
    A->>S: getSnapshot все страницы
    A->>L: Replace clean cache, preserve dirty
  end
  A->>S: Старые неизменённые opId
  S-->>A: accepted или conflict
```

## S-04. Одновременное редактирование

R-05,R-09; Conflict/Version/Receipt; pushChanges/getConflict; Conflict/Resolution;
A syncing→idle, B syncing→conflict→pending→syncing→idle.

```mermaid
sequenceDiagram
  participant A as A
  participant S as API
  participant B as B
  A->>S: commit base=1, variant A
  S-->>A: accepted revision=2
  B->>S: commit base=1, variant B
  S-->>B: outcome conflict, conflictId
  B->>S: getConflict и getSession
  S-->>B: candidate B, head A
  B->>S: resolve save_copy base=2, новый sessionId/name
  S-->>B: accepted копия, Conflict resolved
```

Автослияние URL/порядка не выполняется. Потеря quota или конфликт имени оставляет
Conflict open и вариант B доступным.

## S-05. Потеря ответа

R-07,R-12; Receipt/Version; pushChanges; Push/PushResult; syncing→offline→pending→idle.

```mermaid
sequenceDiagram
  participant A as A
  participant S as API
  participant DB as PostgreSQL
  A->>S: commit opId=X
  S->>DB: Version + Session + Event + Receipt COMMIT
  S--xA: Ответ потерян
  A->>S: Тот же opId=X и payload
  S->>DB: Найти Receipt до CAS
  S-->>A: Исходный accepted без новой версии
```

## S-06. Удаление против редактирования

R-05,R-06,R-08; Session tombstone/Conflict; pushChanges/pullChanges; Change/Conflict;
active→deleted, B syncing→conflict.

```mermaid
sequenceDiagram
  participant A as A
  participant S as API
  participant B as B offline
  A->>S: delete base=2
  S-->>A: deleted revision=3
  B->>S: commit base=2 с сохранённым вариантом
  S-->>B: conflict, candidate сохранён
  B->>S: resolve save_copy base=3
  S-->>B: Новая сессия, оригинал deleted
```

При обратном порядке commit принимается первым, stale delete становится
конфликтом с намерением удаления. В пределах корзины apply_candidate может явно
восстановить; после purge только копия. Окно на B не закрывается.

## S-07. Восстановление старой версии

R-04,R-09,R-12; Version/RestoreJob; getVersion/pushChanges; Change restore;
Session active→active, RestoreJob planned→running→succeeded/partial.

```mermaid
sequenceDiagram
  actor U as Пользователь
  participant A as A
  participant S as API
  U->>A: Выбрать старую V1
  A->>S: restore source=V1, новый versionId=V3, base=head
  S-->>A: accepted current=V3, V1 неизменна
  A->>U: Применить V3 к рабочему окну?
  U->>A: Подтвердить
  A->>A: RestoreJob с журналом, новое окно
```

При отсутствии сети пользователь может открыть локально сохранённую V1 как
копию; облачный restore остаётся pending. Не создаются ложные cloud ack.

## S-08. Выход и другая учётная запись

R-10,R-11; Account/Outbox/Binding; getProfile/registerInstance/getSnapshot;
SnapshotPage; enabled→paused, новый namespace init disabled.

```mermaid
sequenceDiagram
  actor U as Пользователь
  participant A as Расширение
  participant S as API
  U->>A: Выйти из аккаунта A
  A->>A: Отменить запросы, заморозить namespace A, очистить токены
  U->>A: Войти в аккаунт B
  A->>S: getProfile токеном B
  S-->>A: userId B
  A->>A: Открыть namespace B, создать новый instanceId
  A->>S: registerInstance, getSnapshot B
  Note over A: Очередь A и старые окна не становятся данными B
```

Поздний ответ запросов A проверяется по captured userId/generation и пишется
только в A или отбрасывается; не меняет B. Окна остаются открыты, их автосохранение
идёт в локальный архив A. Публикация их в B требует явного создания копии с новым
ID, согласия и предпросмотра. Возвращение в A продолжает прежнюю очередь.
