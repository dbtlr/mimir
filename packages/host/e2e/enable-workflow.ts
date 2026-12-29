import { openSqlite } from '@mimir/core';
import { enableWorkflowForTest } from '@mimir/core/testing';

/*
 * Turn a project's workflow on in the fixture's scratch store, beside the host
 * that serves it: nothing in the product can do it yet. Bun runs this file,
 * since the suite itself runs in Node, which cannot open the store.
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
