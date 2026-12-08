import { Card, CardContent, CardHeader } from '../../src/components/ui/card';
import { Drawer, DrawerContent, DrawerTitle } from '../../src/components/ui/drawer';
import { Skeleton } from '../../src/components/ui/skeleton';

/** Three text lines loading, as the line Skeleton draws them. */
function LoadingLines() {
  return (
    <div className="flex flex-col gap-3">
      <Skeleton variant="line" className="h-3.5 w-full" />
      <Skeleton variant="line" className="h-3.5 w-[94%]" />
      <Skeleton variant="line" className="h-3.5 w-3/5" />
    </div>
  );
}

/**
 * Loading lines on the console's `well-850` surfaces (e2e/skeleton-line.test.ts):
 * a Card on the page, and an open Content sheet, a right Drawer from `md`.
 */
export function SkeletonLinePage() {
  return (
    <main className="min-h-dvh bg-well-900 p-6">
      <Card data-ground="card" className="w-80">
        <CardHeader>A card whose text is loading</CardHeader>
        <CardContent>
          <LoadingLines />
        </CardContent>
      </Card>
      <Drawer open modal={false}>
        <DrawerContent data-ground="drawer">
          <DrawerTitle>A sheet whose text is loading</DrawerTitle>
          <LoadingLines />
        </DrawerContent>
      </Drawer>
    </main>
  );
}
