import { Loading, Skeleton } from "@/components/ui/skeleton";

/** Where the field of the search and its three filters come. */
export const SearchSkeleton = () => (
  <Loading className="shrink-0 border-b px-8 py-4 max-sm:px-(--gutter) max-sm:py-3">
    <Skeleton shape="block" className="h-8 max-w-180 max-sm:h-11" />
    <span className="mt-2 flex flex-wrap gap-2">{[0, 1, 2].map((one) => <Skeleton key={one} shape="block" className="h-7 w-34 max-sm:h-11 max-sm:w-42" />)}</span>
  </Loading>
);
