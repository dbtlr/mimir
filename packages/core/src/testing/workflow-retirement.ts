/** A v0.36.0 board with an approved task and an unfinished review. */
export const workflowBoard = (enabled: string) => [
  `INSERT INTO project (key, name, created_at, updated_at) VALUES ('PRG', 'Board', 't', 't')`,
  `INSERT INTO node (id, project_key, type, seq, title, created_at, updated_at) VALUES ('PRG-1', 'PRG', 'phase', 1, 'x', 't', 't')`,
  `INSERT INTO node (id, project_key, parent_id, type, seq, title, lifecycle, hold, grooming, created_at, updated_at)
   VALUES ('PRG-2', 'PRG', 'PRG-1', 'task', 2, 'x', 'todo', 'none', 'groomed', 't', 't')`,
  `INSERT INTO delivery (id, project_key, seq, phase, title, lifecycle, hold, created_at, updated_at)
   VALUES ('PRG-d1', 'PRG', 1, 'PRG-1', 'x', 'agreed', 'none', 't', 't')`,
  `INSERT INTO agreement (project, number, at, caller, action, reply, terms, target, method, merge_by)
     VALUES ('PRG', 1, 't', 'device:laptop', 'approve', 'Yes', 'Check it', 'main', 'squash', 'operator')`,
  `INSERT INTO agreement_member (project, number, position, id, title, authorized)
     VALUES ('PRG', 1, 1, 'PRG-2', 'x', ${enabled})`,
  `INSERT INTO pickup_reservation VALUES ('PRG-2', 'first', 'thread-1', 'Laptop')`,
  `INSERT INTO workflow_activation VALUES ('PRG', ${enabled}, 1)`,
  `INSERT INTO workflow_revision VALUES ('PRG', 1, 't', '{}')`,
  `INSERT INTO workflow_progress (task, number, request_id, step, role, state, settings_revision, project, caller, at, request_digest, work_revision, next)
     VALUES ('PRG-2', 1, 'r', 'review', 'judge', 'started', 1, 'PRG', 'console', 't', 'd', 'w', 'n')`,
];
