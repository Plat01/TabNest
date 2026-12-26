-- PostgreSQL 16. snake_case в БД соответствует camelCase wire-полям.
BEGIN;
CREATE TABLE app_user (
 user_id uuid PRIMARY KEY,
 issuer text NOT NULL,
 subject text NOT NULL,
 display_name text NOT NULL CHECK (char_length(display_name) <= 120),
 sequence bigint NOT NULL DEFAULT 0 CHECK (sequence BETWEEN 0 AND 9007199254740991),
 UNIQUE (issuer, subject)
);
CREATE TABLE extension_instance (
 instance_id uuid PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES app_user ON DELETE CASCADE,
 browser text NOT NULL CHECK (browser IN ('chrome','firefox')),
 label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 120),
 registered_at timestamptz NOT NULL DEFAULT now(),
 revoked_at timestamptz,
 UNIQUE (user_id, instance_id)
);
CREATE TABLE session (
 user_id uuid NOT NULL REFERENCES app_user ON DELETE CASCADE,
 session_id uuid NOT NULL,
 name text,
 name_key text,
 state text NOT NULL CHECK (state IN ('active','deleted','purged')),
 revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
 current_version_id uuid,
 deleted_at timestamptz,
 updated_at timestamptz NOT NULL,
 PRIMARY KEY (user_id, session_id),
 CHECK ((state = 'purged' AND name IS NULL AND name_key IS NULL AND current_version_id IS NULL)
     OR (state IN ('active','deleted') AND name IS NOT NULL AND name_key IS NOT NULL
         AND char_length(name) BETWEEN 1 AND 120 AND current_version_id IS NOT NULL)),
 CHECK ((state = 'active' AND deleted_at IS NULL)
     OR (state IN ('deleted','purged') AND deleted_at IS NOT NULL))
);
CREATE UNIQUE INDEX session_name_active ON session(user_id, name_key) WHERE state = 'active';
CREATE INDEX session_trash ON session(deleted_at) WHERE state = 'deleted';
CREATE TABLE session_version (
 user_id uuid NOT NULL,
 session_id uuid NOT NULL,
 version_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 client_saved_at timestamptz NOT NULL,
 trigger text NOT NULL CHECK (trigger IN ('manual','auto','window-close','browser-exit','restore','migration','conflict')),
 restored_from_version_id uuid,
 snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
 PRIMARY KEY (user_id, session_id, version_id),
 UNIQUE (user_id, version_id),
 FOREIGN KEY (user_id, session_id) REFERENCES session ON DELETE CASCADE,
 FOREIGN KEY (user_id, session_id, restored_from_version_id)
   REFERENCES session_version(user_id, session_id, version_id) DEFERRABLE INITIALLY DEFERRED,
 CHECK ((trigger = 'restore') = (restored_from_version_id IS NOT NULL)),
 CHECK (restored_from_version_id IS NULL OR restored_from_version_id <> version_id)
);
ALTER TABLE session ADD CONSTRAINT session_current_version
 FOREIGN KEY (user_id, session_id, current_version_id)
 REFERENCES session_version(user_id, session_id, version_id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX version_history ON session_version(user_id, session_id, created_at, version_id);
CREATE FUNCTION reject_version_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'session_version is immutable';
END $$;
CREATE TRIGGER immutable_version BEFORE UPDATE ON session_version
 FOR EACH ROW EXECUTE FUNCTION reject_version_update();
CREATE TABLE conflict (
 user_id uuid NOT NULL,
 conflict_id uuid NOT NULL,
 session_id uuid NOT NULL,
 op_id uuid NOT NULL,
 base_revision bigint NOT NULL CHECK (base_revision BETWEEN 0 AND 9007199254740991),
 observed_revision bigint NOT NULL CHECK (observed_revision BETWEEN 1 AND 9007199254740991),
 state text NOT NULL CHECK (state IN ('open','resolved')),
 intended_state text NOT NULL CHECK (intended_state IN ('active','deleted')),
 candidate jsonb,
 created_at timestamptz NOT NULL DEFAULT now(),
 resolved_at timestamptz,
 resolution text CHECK (resolution IN ('keep_server','apply_candidate','save_copy')),
 PRIMARY KEY (user_id, conflict_id),
 UNIQUE (user_id, op_id),
 FOREIGN KEY (user_id, session_id) REFERENCES session ON DELETE CASCADE,
 CHECK ((state = 'open' AND resolution IS NULL AND resolved_at IS NULL) OR (state = 'resolved' AND resolution IS NOT NULL AND resolved_at IS NOT NULL)),
 CHECK ((intended_state = 'active' AND candidate IS NOT NULL AND jsonb_typeof(candidate) = 'object')
     OR (intended_state = 'deleted' AND candidate IS NULL))
);
CREATE INDEX conflict_open ON conflict(user_id, created_at, conflict_id) WHERE state = 'open';
CREATE TABLE operation_receipt (
 user_id uuid NOT NULL REFERENCES app_user ON DELETE CASCADE,
 op_id uuid NOT NULL,
 instance_id uuid NOT NULL,
 payload_hash text NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
 result jsonb NOT NULL CHECK (jsonb_typeof(result) = 'object'),
 PRIMARY KEY (user_id, op_id),
 FOREIGN KEY (user_id, instance_id) REFERENCES extension_instance(user_id, instance_id)
);
CREATE TABLE change_event (
 user_id uuid NOT NULL REFERENCES app_user ON DELETE CASCADE,
 sequence bigint NOT NULL CHECK (sequence BETWEEN 1 AND 9007199254740991),
 created_at timestamptz NOT NULL DEFAULT now(),
 payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
 PRIMARY KEY (user_id, sequence)
);
CREATE INDEX event_retention ON change_event(created_at);
CREATE TABLE sync_snapshot (
 user_id uuid NOT NULL REFERENCES app_user ON DELETE CASCADE,
 snapshot_id uuid NOT NULL,
 high_water bigint NOT NULL CHECK (high_water BETWEEN 0 AND 9007199254740991),
 expires_at timestamptz NOT NULL,
 PRIMARY KEY (user_id, snapshot_id)
);
CREATE TABLE sync_snapshot_item (
 user_id uuid NOT NULL,
 snapshot_id uuid NOT NULL,
 ordinal integer NOT NULL CHECK (ordinal >= 0),
 kind text NOT NULL CHECK (kind IN ('session','conflict')),
 payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
 PRIMARY KEY (user_id, snapshot_id, ordinal),
 FOREIGN KEY (user_id, snapshot_id) REFERENCES sync_snapshot ON DELETE CASCADE
);
-- Инфраструктурный журнал удаления: не содержит сырых issuer/sub или содержимого.
CREATE TABLE account_erasure (
 identity_hash text PRIMARY KEY CHECK (identity_hash ~ '^[0-9a-f]{64}$'),
 erased_at timestamptz NOT NULL,
 token_deny_until timestamptz NOT NULL,
 backup_replay_until timestamptz NOT NULL,
 CHECK (token_deny_until >= erased_at AND backup_replay_until >= token_deny_until)
);
COMMIT;
