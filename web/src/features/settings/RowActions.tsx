import { Fragment } from "react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import type { IconName } from "@/components/ui/icon";
import { Menu, MenuItem, MenuLine } from "@/components/ui/menu";
import { usePhone } from "@/lib/phone";

export type Action = { label: string; icon: IconName; danger?: boolean; run: (from: Element) => void };

/** What one can do with a row. `behind` is always in the menu ⋯, and on a phone all of it is. */
export function RowActions({ shown = [], behind = [], about }: { shown?: Action[]; behind?: Action[]; about: string }) {
  const phone = usePhone(), hidden = phone ? [...shown, ...behind] : behind;
  return (
    <>
      {!phone && shown.map(({ label, run }) => <Button key={label} size="sm" onClick={(event) => run(event.currentTarget)}>{label}</Button>)}
      {hidden.length > 0 && (
        <Menu align="end" trigger={<IconButton icon="more" label={`More about ${about}`} />}>
          {hidden.map(({ label, icon, danger, run }, i) => (
            <Fragment key={label}>
              {danger && i > 0 && <MenuLine />}
              <MenuItem icon={icon} danger={danger} onClick={(event) => run(event.currentTarget)}>{label}</MenuItem>
            </Fragment>
          ))}
        </Menu>
      )}
    </>
  );
}
