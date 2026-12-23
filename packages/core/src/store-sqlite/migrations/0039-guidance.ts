/**
 * Project guidance: rules with frozen versions, changes with their drafts, the
 * links between them, and one log for both. Every vocabulary is a literal, so a
 * later enum cannot alter this step.
 */
export const statements: readonly string[] = [
  `ALTER TABLE project ADD COLUMN last_guidance_rule_seq integer NOT NULL DEFAULT 0`,
  `ALTER TABLE project ADD COLUMN last_guidance_change_seq integer NOT NULL DEFAULT 0`,
  `CREATE TABLE guidance_rule (
 id text PRIMARY KEY, project_key text NOT NULL REFERENCES project(key), seq integer NOT NULL,
 kind text NOT NULL CHECK (kind IN ('principle','architecture','product','branding')),
 retired_at text, created_at text NOT NULL, updated_at text NOT NULL,
 UNIQUE(project_key, seq)
 ) STRICT`,
  `CREATE TABLE guidance_change (
 id text PRIMARY KEY, project_key text NOT NULL REFERENCES project(key), seq integer NOT NULL,
 title text NOT NULL, reason text NOT NULL,
 lifecycle text NOT NULL CHECK (lifecycle IN ('open','approved','declined','withdrawn')),
 revision integer NOT NULL CHECK (revision > 0), outcome_reason text,
 created_at text NOT NULL, updated_at text NOT NULL,
 UNIQUE(project_key, seq),
 CHECK (lifecycle <> 'open' OR outcome_reason IS NULL),
 CHECK (lifecycle NOT IN ('declined','withdrawn') OR outcome_reason IS NOT NULL)
 ) STRICT`,
  `CREATE TABLE guidance_version (
 rule_id text NOT NULL REFERENCES guidance_rule(id), version integer NOT NULL CHECK (version > 0),
 title text NOT NULL, wording text NOT NULL, applies_to text NOT NULL, why text NOT NULL,
 replaces text REFERENCES guidance_rule(id), change_id text NOT NULL REFERENCES guidance_change(id),
 settled_at text NOT NULL,
 PRIMARY KEY(rule_id, version), CHECK (replaces <> rule_id)
 ) STRICT`,
  `CREATE TABLE guidance_draft (
 id integer PRIMARY KEY AUTOINCREMENT, change_id text NOT NULL REFERENCES guidance_change(id),
 rule_id text NOT NULL REFERENCES guidance_rule(id),
 action text NOT NULL CHECK (action IN ('add','reword','retire')), base_version integer,
 title text, wording text, applies_to text, why text, replaces text REFERENCES guidance_rule(id),
 edit integer NOT NULL CHECK (edit > 0),
 state text NOT NULL CHECK (state IN ('held','removed','closed')),
 created_at text NOT NULL, updated_at text NOT NULL,
 FOREIGN KEY(rule_id, base_version) REFERENCES guidance_version(rule_id, version),
 CHECK ((action = 'add') = (base_version IS NULL)),
 CHECK ((action = 'retire') = (title IS NULL)), CHECK ((action = 'retire') = (wording IS NULL)),
 CHECK ((action = 'retire') = (applies_to IS NULL)), CHECK ((action = 'retire') = (why IS NULL)),
 CHECK (action <> 'retire' OR replaces IS NULL), CHECK (replaces <> rule_id)
 ) STRICT`,
  `CREATE UNIQUE INDEX idx_guidance_draft_held ON guidance_draft(rule_id) WHERE state = 'held'`,
  `CREATE INDEX idx_guidance_draft_change ON guidance_draft(change_id, id)`,
  `CREATE INDEX idx_guidance_draft_rule ON guidance_draft(rule_id, id)`,
  `CREATE TABLE guidance_tag (rule_id text NOT NULL REFERENCES guidance_rule(id), tag text NOT NULL, PRIMARY KEY(rule_id, tag)) STRICT`,
  `CREATE TABLE guidance_relation (
 rule_id text NOT NULL REFERENCES guidance_rule(id), related_id text NOT NULL REFERENCES guidance_rule(id),
 PRIMARY KEY(rule_id, related_id), CHECK (rule_id <> related_id)
 ) STRICT`,
  `CREATE INDEX idx_guidance_relation_related ON guidance_relation(related_id)`,
  `CREATE TABLE guidance_source (
 rule_id text NOT NULL REFERENCES guidance_rule(id), task text REFERENCES node(id), artifact text REFERENCES artifact(id),
 UNIQUE(rule_id, task), UNIQUE(rule_id, artifact), CHECK ((task IS NULL) <> (artifact IS NULL))
 ) STRICT`,
  `CREATE TABLE guidance_history (
 id integer PRIMARY KEY AUTOINCREMENT, change_id text REFERENCES guidance_change(id), rule_id text REFERENCES guidance_rule(id),
 kind text NOT NULL CHECK (kind IN ('lifecycle','member','draft','field')), from_value text, to_value text,
 reason text, session text, caller text, at text NOT NULL
 ) STRICT`,
  `CREATE INDEX idx_guidance_history_change ON guidance_history(change_id, id)`,
  `CREATE INDEX idx_guidance_history_rule ON guidance_history(rule_id, id)`,
];
