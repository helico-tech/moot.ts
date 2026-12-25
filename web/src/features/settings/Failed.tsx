import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";

/** In the place of a list that did not come. */
export const Failed = ({ what, again }: { what: string; again: () => unknown }) => (
  <EmptyState
    icon="warning"
    title={`Can’t load ${what}`}
    text="Check your connection and try again."
    // The button goes, and the focus would go with it.
    action={<Button onClick={(event) => { event.currentTarget.closest("main")?.focus(); void again(); }}>Try again</Button>}
  />
);
