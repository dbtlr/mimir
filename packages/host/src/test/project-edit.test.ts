import { MimirError } from '@mimir/contract';
import { describe, expect, it } from 'vitest';

import { PROJECT_EDIT, projectDraft, projectSaveWaits } from '../lib/project-edit';
import type { ProjectDraft } from '../lib/project-edit';
import { engineProject } from './engine-fixtures';
import { engineTag } from './node-fixtures';

const project = engineProject({
  description: 'Work-state store.',
  id: 'MMR',
  remote: 'github.com/owner/mimir',
  tags: [engineTag('core')],
  title: 'Mimir',
});

const baseline = projectDraft(project);
const edit = (change: Partial<ProjectDraft>): ProjectDraft => ({ ...baseline, ...change });
const { writes, settle, writeError, saveReport } = PROJECT_EDIT;

describe('projectDraft', () => {
  it('holds the saved values, an unset description and remote as empty text', () => {
    expect(baseline).toStrictEqual({
      description: 'Work-state store.',
      remote: 'github.com/owner/mimir',
      tags: ['core'],
      title: 'Mimir',
    });
    expect(
      projectDraft({ ...project, description: null, remote: null, tags: undefined }),
    ).toStrictEqual({ description: '', remote: '', tags: [], title: 'Mimir' });
  });
});

describe('project writes', () => {
  it('sends nothing when nothing changed', () => {
    expect(writes(baseline, baseline)).toStrictEqual([]);
  });

  it('sends the changed title and description in one update, and the remote in its own', () => {
    expect(
      writes(
        baseline,
        edit({ description: 'New prose.', remote: ' github.com/owner/norn ', title: 'Mimir 2 ' }),
      ),
    ).toStrictEqual([
      {
        fields: { description: 'New prose.', title: 'Mimir 2' },
        kind: 'content',
        touched: ['title', 'description'],
      },
      { fields: { remote: 'github.com/owner/norn' }, kind: 'content', touched: ['remote'] },
    ]);
  });

  it('clears an emptied remote or description with null', () => {
    expect(writes(baseline, edit({ description: '', remote: '  ' }))).toStrictEqual([
      { fields: { description: null }, kind: 'content', touched: ['description'] },
      { fields: { remote: null }, kind: 'content', touched: ['remote'] },
    ]);
  });

  it('diffs the tags, and never moves a project', () => {
    expect(writes(baseline, edit({ tags: ['console'] }))).toStrictEqual([
      { kind: 'tag', name: 'console' },
      { kind: 'untag', name: 'core' },
    ]);
  });

  it('takes what saved into the snapshot, so a second save sends only what failed', () => {
    const draft = edit({ remote: '', tags: ['core', 'console'] });
    const [content, tagged] = writes(baseline, draft);
    expect(writes(settle(baseline, draft, [tagged!]), draft)).toStrictEqual([content]);
  });
});

describe('project save rules and reports', () => {
  it('holds Save on an empty title', () => {
    expect(projectSaveWaits(baseline)).toBe(false);
    expect(projectSaveWaits(edit({ title: ' ' }))).toBe(true);
  });

  it('names the remote in the footer note', () => {
    expect(
      saveReport(
        [{ kind: 'tag', name: 'console' }],
        [{ fields: { remote: 'x' }, kind: 'content', touched: ['remote'] }],
      ),
    ).toBe("Tags saved. The remote didn't.");
  });

  it('puts a refusal that names the remote under Remote', () => {
    expect(
      writeError(
        { fields: { remote: 'x', title: 'y' }, kind: 'content', touched: ['title', 'remote'] },
        new MimirError('validation', 'remote is not a Git remote'),
      ),
    ).toStrictEqual({ field: 'remote', message: 'Not saved: remote is not a Git remote.' });
  });
});
