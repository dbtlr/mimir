import { MarkdownBody } from '../components/markdown-body';
import { FeedCard } from '../components/patterns/feed/card';
import { CardGrid } from '../components/patterns/feed/card-grid';
import { FeedPreview } from '../components/patterns/feed/feed-preview';
import { PreviewRelation } from '../components/patterns/feed/preview-panel';
import type {
  Preview,
  PreviewAbout,
  PreviewRecord,
  PreviewUpdate,
} from '../components/patterns/feed/preview-panel';
import { TaskDescription } from '../components/task-page';
import { ActionButton } from '../components/ui/action-button';
import { StatusBadge, StatusWord } from '../components/ui/status-badge';
import { nodeLink } from '../lib/record-url';
import { splitDescription } from '../lib/task-preview';

/*
 * A task's preview with its record (ADR 0019, MMR-873 refinement) over
 * sample data, one card per case: the newest note leading, the description
 * leading, a needs-you card's reason leading with its notes as updates and
 * its Answer… disabled, a summary alone, a done and an abandoned task, a
 * note that is a code block, one update, and the record loading and failed.
 */

/** The kit does nothing for an action; the card's own button takes focus, as the next surface's opener would. */
const handOn = (cardButton: HTMLElement | null) => {
  cardButton?.focus();
};

/** A note's text, rendered as the preview's feature renders it. */
const note = (text: string) => (
  <MarkdownBody breaks size="lead">
    {text}
  </MarkdownBody>
);

/** The About block a feature builds from a summary and a description. */
function about(summary: string | undefined, description: string | undefined): PreviewAbout {
  const { opening, rest } = splitDescription(description);
  return {
    ...(summary === undefined ? {} : { summary }),
    ...(opening === undefined
      ? {}
      : {
          opening: (prose) => (
            <MarkdownBody breaks size={prose}>
              {opening}
            </MarkdownBody>
          ),
        }),
    ...(rest === undefined ? {} : { rest: <TaskDescription text={rest} /> }),
  };
}

/** A transition's or note's one-line detail, in the inks the feature gives it. */
const handles = (text: string) => <span className="font-mono text-meta text-ink-dim">{text}</span>;
const said = (text: string) => <span className="text-ink">{text}</span>;
const why = (text: string) => <span className="text-ink-dim">— {text}</span>;

const LM_708_UPDATES: PreviewUpdate[] = [
  { detail: handles('Main claude-code/7f3a'), key: 'started', label: 'Started', time: '9m' },
  {
    detail: said(
      'Ruling: the owner chose a new record, ADR-0220, that answers the ceiling question for every plugin.',
    ),
    key: 'note-ruling',
    label: 'Note',
    time: '22m',
  },
  { key: 'queued', label: 'Queued', time: '3h' },
  { detail: said('LM-702'), key: 'dependency', label: 'Dependency added', time: '1d' },
];

const LM_708_DESCRIPTION = [
  'The configuration walk resolves a relative ceiling against the real process’s working directory but starts from the handle’s own, so a mock’s relative ceiling bounds the wrong directory. Found by LM-616’s blind auditor while sorting `rust/docs/deviations.md`; filed on the owner’s ruling of 2026-12-02. In `typescript/packages/plugins/src/config/lookup.ts`, `findUp` takes the ceiling as given. The Rust port resolves it first, against the handle. A plugin that reads its config through a mock handle therefore walks past its own root. The fix resolves the ceiling against the handle’s directory before the walk starts. It keeps an absolute ceiling as it is. The tests cover a relative ceiling, an absolute one, and a ceiling above the start.',
  '## Acceptance\n\n- A relative ceiling resolves against the handle.\n- The deviation entry is removed.',
].join('\n\n');

const CPA_17_DESCRIPTION =
  'The access profile warnings and the “profiles loaded” line are meant to be logged when a config is loaded for use. They are also logged when the management API parses a config.\n\nThe management handlers call the same parse entry point as the loader.';

const RECORD_PREVIEWS: Record<string, Preview & { kitRecord: PreviewRecord }> = {
  'CPA-17': {
    action: { disabled: true, label: 'Answer…', name: 'Answer CPA-17', onAction: handOn },
    age: '11h',
    facts: [{ label: 'Size', value: 'Small' }],
    id: 'CPA-17',
    kitRecord: {
      about: about(undefined, CPA_17_DESCRIPTION),
      state: 'read',
      updates: [
        {
          detail: said('Graded a nit in review and left out of CPA-5 to keep the review small.'),
          key: 'note',
          label: 'Note',
          time: '11h',
        },
        { key: 'created', label: 'Created', time: '11h' },
      ],
    },
    lead: <QuestionLead />,
    open: nodeLink('CPA-17'),
    project: 'CLIProxyAPI',
    reason: (
      <>
        <b>Needs an answer before it can start.</b> Which fix: (1) a parse entry point for the
        management handlers that does not log, or (2) log on change of state?
      </>
    ),
    title: 'Access profile log lines repeat on management config reads and writes',
  },
  'LM-708': {
    age: '9m',
    facts: [
      { label: 'Size', value: 'Small' },
      {
        label: 'Depends on',
        value: (
          <PreviewRelation
            id="LM-702"
            title="A handle’s working directory is read once, when the handle is made, and never again"
          />
        ),
      },
    ],
    id: 'LM-708',
    kitRecord: {
      about: about(
        'A relative ceiling resolves against the handle, not the process.',
        LM_708_DESCRIPTION,
      ),
      note: {
        age: '9m ago',
        body: note(
          'Task agreement, confirmed by the owner: LM-702 and LM-708 ship in one PR; the agent merges when green. Validation:\n\n- `pnpm verify`, `check:api`, `check:conformance`, `check:packed`\n- `cargo fmt`, `clippy -D warnings`, and `cargo test` for loomcli-plugins\n- a two-seat review (Opus on the diff, Sol on the tests) before the PR is called ready, with ADR-0220 reviewed as a contract change in the same pass',
        ),
      },
      state: 'read',
      // The newest four of its earlier updates, as the feature lists them.
      updates: LM_708_UPDATES,
    },
    lead: <StatusBadge status="in_progress" />,
    open: nodeLink('LM-708'),
    project: 'Loom CLI',
    title:
      'TypeScript: a handle’s relative ceiling resolves against the handle’s working directory',
  },
  'LM-709': {
    age: '2m',
    facts: [{ label: 'Size', value: 'Small' }],
    id: 'LM-709',
    kitRecord: { state: 'loading' },
    lead: <StatusBadge status="in_progress" />,
    open: nodeLink('LM-709'),
    project: 'Loom CLI',
    title: 'The record is still loading',
  },
  'LM-710': {
    age: '2m',
    facts: [{ label: 'Size', value: 'Small' }],
    id: 'LM-710',
    kitRecord: { retry: () => undefined, state: 'failed' },
    lead: <StatusBadge status="in_progress" />,
    open: nodeLink('LM-710'),
    project: 'Loom CLI',
    title: 'The record’s read failed',
  },
  'MMR-863': {
    age: '2m',
    facts: [
      { label: 'Size', value: 'Small' },
      {
        label: 'Depends on',
        value: (
          <PreviewRelation id="MMR-862" title="A run can have another kind and belong to no task" />
        ),
      },
    ],
    id: 'MMR-863',
    kitRecord: {
      about: about(
        undefined,
        'A project carries a brief switch, on or off. It is off for existing projects and for new ones. It is board data set through the Engine, so every client can read and change it. The CLI and MCP set it on update, with a flag pair that follows --pinned and --not-pinned, and project reads report it. An archived project keeps its value and never gets a brief.\n\nThe daily brief reads the switch before it writes anything.',
      ),
      state: 'read',
      updates: [
        { detail: handles('Main t3/9c01'), key: 'started', label: 'Started', time: '2m' },
        { key: 'groomed', label: 'Queued', time: '1h' },
        { key: 'created', label: 'Created', time: '1h' },
      ],
    },
    lead: <StatusBadge status="in_progress" />,
    open: nodeLink('MMR-863'),
    project: 'Mimir',
    title: 'Each project has a brief switch that starts off',
  },
  'MMR-870': {
    age: '4h',
    id: 'MMR-870',
    kitRecord: {
      about: about(
        'Ship the console’s service worker with the build’s own version stamp.',
        undefined,
      ),
      note: {
        age: '4h ago',
        body: note(
          '```sh\nbun run --cwd packages/host build\nbun scripts/assert-precache.ts .output/public\n```',
        ),
      },
      state: 'read',
      updates: [{ key: 'created', label: 'Created', time: '2d' }],
    },
    lead: <StatusBadge status="ready" />,
    open: nodeLink('MMR-870'),
    project: 'Mimir',
    title: 'A note that is a code block, a summary alone, and one update',
  },
  'MMR-871': {
    age: '1d',
    facts: [{ label: 'Size', value: 'Medium' }],
    id: 'MMR-871',
    kitRecord: {
      about: about(
        undefined,
        'The preview drawer replaces the side panel on desktop. It opens over the page.',
      ),
      state: 'read',
      updates: [
        { key: 'approved', label: 'Approved', time: '1d' },
        { key: 'submitted', label: 'Submitted for review', time: '2d' },
        { detail: handles('Main claude-code/12ab'), key: 'started', label: 'Started', time: '3d' },
        { key: 'created', label: 'Created', time: '5d' },
      ],
    },
    lead: <StatusBadge status="done" />,
    open: nodeLink('MMR-871'),
    project: 'Mimir',
    title: 'A done task, whose description has no summary',
  },
  'MMR-872': {
    age: '3d',
    id: 'MMR-872',
    kitRecord: {
      state: 'read',
      updates: [
        {
          detail: why('superseded by MMR-873, which keeps the drawer'),
          key: 'abandoned',
          label: 'Abandoned',
          time: '3d',
        },
        { key: 'created', label: 'Created', time: '9d' },
      ],
    },
    lead: <StatusBadge status="abandoned" />,
    open: nodeLink('MMR-872'),
    project: 'Mimir',
    title: 'An abandoned task, with no note and no description',
  },
};

/** A question card's lead: its attention dot and the word. */
function QuestionLead() {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden className="inline-block size-[7px] shrink-0 rounded-full bg-attention" />
      <StatusWord>Question</StatusWord>
    </span>
  );
}

/** A kit preview, its record handed straight to the panel's blocks as a feature's read would. */
function recordPreview(key: string): Preview | undefined {
  const sample = RECORD_PREVIEWS[key];
  if (sample === undefined) {
    return undefined;
  }
  const { kitRecord, ...preview } = sample;
  return { ...preview, record: (blocks) => blocks(kitRecord) };
}

export function PreviewRecordKit() {
  return (
    <div className="flex flex-col gap-3" data-kit="preview-record">
      <p className="m-0 text-meta text-ink-dim">
        A task’s record in its preview: tap a card to see each case.
      </p>
      <FeedPreview preview={recordPreview}>
        <CardGrid>
          {Object.entries(RECORD_PREVIEWS).map(([key, sample]) => (
            <FeedCard
              key={key}
              previewKey={key}
              lead={sample.lead}
              id={sample.id}
              project={sample.project}
              age={sample.age}
              title={sample.title}
              action={
                sample.action === undefined ? undefined : (
                  <ActionButton
                    size="form"
                    variant="formOutline"
                    className="md:h-9"
                    aria-label={sample.action.name}
                    aria-disabled
                  >
                    {sample.action.label}
                  </ActionButton>
                )
              }
            />
          ))}
        </CardGrid>
      </FeedPreview>
    </div>
  );
}
