import { useQuery } from '@tanstack/react-query';
/** Small contextual links stay independent of the prediction route and its artwork. */
export function usePredictionSeason() {
  return useQuery({
    queryKey: ['predictions', '', 'status'],
    queryFn: async ({ signal }) => {
      const r = await fetch('/api/predictions/status', { signal });
      if (!r.ok) throw Error();
      return r.json() as Promise<{
        available: boolean;
        season: string;
        paths: number;
        snapshot: string;
      }>;
    },
    retry: false,
    staleTime: 60000,
  }).data;
}
