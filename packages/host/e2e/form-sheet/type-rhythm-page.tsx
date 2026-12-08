import { Quiet } from '../../src/components/patterns/feed/quiet';
import { ActionButton } from '../../src/components/ui/action-button';

/**
 * Body copy and a label side by side, for the line-height checks
 * (e2e/type-rhythm.test.ts): a bare `text-body` paragraph, a quiet state, and
 * the default ActionButton, whose label is not prose (DESIGN.md, Type). Three
 * bare `text-meta` lines that set no leading of their own: one under the page's
 * inherited 1.5, one under a 14px `text-sm` parent, and one under a
 * `text-label` parent, so each would take its ancestor's line without the
 * role's paired 20px.
 */
export function TypeRhythmPage() {
  return (
    <main className="p-4">
      <p data-probe="body" className="max-w-prose text-body text-ink">
        A paragraph of body copy that runs long enough to wrap onto a second line at a phone width,
        so its line box shows.
      </p>
      <Quiet>Nothing needs you.</Quiet>
      <ActionButton>Resolve</ActionButton>
      <span data-probe="meta-alone" className="block text-meta text-ink-dim">
        3 open
      </span>
      <div className="text-sm">
        <span data-probe="meta-under-sm" className="block text-meta text-ink-dim">
          AUR-3 · In progress
        </span>
      </div>
      <div className="text-label">
        <span data-probe="meta-under-label" className="block text-meta text-ink-dim">
          14:05
        </span>
      </div>
    </main>
  );
}
