import { ListSkeleton } from "@/components/ui/list-row";
import { Skeleton } from "@/components/ui/skeleton";
import { Content } from "./Content";

/** Where the page of the people comes: the field, the button, and the rows with their faces. */
export const PeopleSkeleton = () => (
  <Content>
    <ListSkeleton start="face" className="-mx-2">
      <div className="mx-2 mb-4 flex gap-2">
        <Skeleton shape="block" className="h-8 flex-1 max-sm:h-11" />
        <Skeleton shape="block" className="h-8 w-29 max-sm:h-11 max-sm:w-34" />
      </div>
    </ListSkeleton>
  </Content>
);
