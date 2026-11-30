import { cn } from '../../lib/cn';
import { PAGE_COLUMN } from '../../lib/page-column';
import { Skeleton } from '../ui/skeleton';

/**
 * A record page before its record arrives: skeleton lines while the read is
 * in flight, or the unreachable notice when it failed with nothing cached.
 */
export function RecordPending({ unreachable }: { unreachable: boolean }) {
  return (
    <main className={cn(PAGE_COLUMN, 'flex flex-1 flex-col gap-2 p-5')}>
      {unreachable ? (
        <p className="text-xs text-status-blocked-foreground">
          Unreachable, and nothing cached yet — is the Mimir host running?
        </p>
      ) : (
        <>
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="h-7 w-2/3" />
          <Skeleton className="h-24 w-full" />
        </>
      )}
    </main>
  );
}
