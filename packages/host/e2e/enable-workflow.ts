import { openSqlite } from '@mimir/core';
import { enableWorkflowForTest } from '@mimir/core/testing';

/*
 * Turn a project's workflow on in the fixture's scratch store, beside the host
 * that serves it, for a suite about what follows: the console's own switch has
 * its suite (workflow-switch.test.ts), and the Engine refuses the fixture's paired
 * device. Bun runs this file, since the suite runs in Node, which cannot open the store.
 */

const [file, project] = process.argv.slice(2);
if (file === undefined || project === undefined) {
  throw new Error('name the store and the project');
}
const { close, db } = await openSqlite(file);
try {
  await enableWorkflowForTest(db, project);
} finally {
  await close();
}
