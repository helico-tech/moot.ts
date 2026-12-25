import { Loading, Skeleton } from "@/components/ui/skeleton";

type Props = {
  /** Its group has a heading. */
  heading?: boolean;
  /** It starts with a picture. */
  face?: boolean;
  fields?: number;
};

/** Where a page of settings with a form comes. */
export const FormSkeleton = ({ heading = false, face = false, fields = 1 }: Props) => (
  <Loading className="max-w-180 px-8 py-6 max-sm:px-(--gutter)">
    {heading && <div className="mb-4 flex h-5 items-center max-sm:h-[22px]"><Skeleton className="w-28" /></div>}
    {face && <Skeleton shape="circle" className="mb-4 size-18" />}
    <div className="flex flex-col gap-4">
      {Array.from({ length: fields }, (_, i) => (
        <div key={i}>
          <div className="mb-1 flex h-4 items-center max-sm:h-[18px]"><Skeleton className="w-12" /></div>
          <Skeleton shape="block" className="h-8 w-100 max-w-full max-sm:h-11" />
        </div>
      ))}
    </div>
  </Loading>
);
