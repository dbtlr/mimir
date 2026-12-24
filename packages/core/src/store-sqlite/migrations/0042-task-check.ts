/**
 * What each task was checked against. A check keeps the exact text it read, and a
 * later check never changes an earlier one. No stored task gets a check.
 */
export const statements: readonly string[] = [
  `CREATE TABLE task_check (
 node_id text NOT NULL REFERENCES node(id), number integer NOT NULL CHECK (number > 0),
 guidance_number integer NOT NULL CHECK (guidance_number > 0), title text NOT NULL, description text,
 outcome text NOT NULL CHECK (outcome IN ('fits','exception')), reason text, session text, caller text, at text NOT NULL,
 PRIMARY KEY(node_id, number), CHECK (outcome <> 'exception' OR reason IS NOT NULL)
 ) STRICT`,
  `CREATE TABLE task_check_rule (
 node_id text NOT NULL, number integer NOT NULL, rule_id text NOT NULL REFERENCES guidance_rule(id),
 version integer NOT NULL CHECK (version > 0), relation text NOT NULL CHECK (relation IN ('relies_on','departs_from')),
 granted_in integer CHECK (granted_in > 0 AND granted_in <= number),
 PRIMARY KEY(node_id, number, rule_id), FOREIGN KEY(node_id, number) REFERENCES task_check(node_id, number),
 CHECK ((relation = 'departs_from') = (granted_in IS NOT NULL))
 ) STRICT`,
];
