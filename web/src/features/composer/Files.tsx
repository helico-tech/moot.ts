import { Icon } from "@/components/ui/icon";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Progress } from "@/components/ui/progress";
import { size } from "@/lib/format";
import type { Upload } from "./upload";

/** The ending stays when a name is cut: it says what kind of file it is. */
function Name({ name }: { name: string }) {
  const keep = name.length - Math.min(8, Math.max(0, name.length - Math.max(0, name.lastIndexOf(".")) + 2));
  return <span title={name} className="flex min-w-0 font-medium"><span className="truncate">{name.slice(0, keep)}</span><span className="shrink-0 whitespace-pre">{name.slice(keep)}</span></span>;
}

const iconOf = (type: string) => (type.startsWith("image/") ? "image" : /^(video|audio)\//.test(type) ? "play" : "doc");

type Props = { files: Upload[]; onAgain: (file: Upload) => void; onRemove: (file: Upload) => void };

/** The files that go with the message, above its text. Each says how far it is. */
export function Files({ files, onAgain, onRemove }: Props) {
  if (files.length === 0) return null;
  return (
    <ul aria-label="Files" className="flex max-h-[30dvh] flex-wrap gap-2 overflow-y-auto pb-2 max-sm:p-2">
      {files.map((one) => {
        const { id, file, picture, progress, done, failed } = one;
        return (
          <li key={id} data-slot="upload" className="relative flex h-14 w-64 max-w-full items-center gap-2 overflow-hidden rounded-md border bg-background pl-2 text-xs max-sm:w-full">
            <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-sm bg-accent text-muted-foreground">
              {picture ? <img src={picture} alt="" className="size-full object-cover" /> : <Icon name={iconOf(file.type)} />}
            </span>
            <span className="min-w-0 flex-1">
              <Name name={file.name} />
              {failed ? <span role="alert" title={failed} className="block truncate text-destructive">{failed}</span> : <span className="block truncate text-muted-foreground">{size(file.size)}</span>}
            </span>
            {failed && <Button variant="ghost" size="sm" className="text-xs text-link max-sm:px-2" onClick={() => onAgain(one)}>Try again</Button>}
            <IconButton icon="close" size="sm" label={`Remove ${file.name}`} className="mr-1 max-sm:mr-0" onClick={() => onRemove(one)} />
            {!done && !failed && <Progress value={progress} label={`Uploading ${file.name}`} className="absolute inset-x-0 bottom-0" />}
          </li>
        );
      })}
    </ul>
  );
}
