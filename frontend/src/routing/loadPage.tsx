import { useEffect, useState, type ComponentType } from 'react';
import { LoadingLine } from '../ui/DataState';

// On a direct visit the page's own queries must start as soon as its module
// arrives. Waiting for a Suspense fallback to finish can delay them a frame
// sequence even when the browser has already preloaded the entire module.
export function loadPage(
  load: () => Promise<{ default: ComponentType }>,
  label: string,
) {
  let ready: ComponentType | undefined;
  let pending: ReturnType<typeof load> | undefined;
  return function Page() {
    const [PageComponent, setPage] = useState(() => ready);
    const [failure, setFailure] = useState<Error>();
    useEffect(() => {
      if (PageComponent) return;
      let active = true;
      pending ??= load();
      pending.then(
        (module) => {
          ready = module.default;
          if (active) setPage(() => module.default);
        },
        (error: unknown) => {
          pending = undefined;
          if (active) setFailure(error instanceof Error ? error : new Error(label));
        },
      );
      return () => {
        active = false;
      };
    }, [PageComponent]);
    if (failure) throw failure;
    if (PageComponent) return <PageComponent />;
    return (
      <div className="wrap route-fallback">
        <LoadingLine>{label}</LoadingLine>
      </div>
    );
  };
}
