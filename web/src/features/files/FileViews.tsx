import { type CSSProperties, type ReactNode, useRef, useState } from "react";
import { call, type Schema, words } from "@/api/client";
import type { Message } from "@/api/messages";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { IconButton } from "@/components/ui/icon-button";
import { Menu, MenuItem, MenuLine } from "@/components/ui/menu";
import { toast } from "@/components/ui/toast";
import { ON_DARK, Viewer, ViewerDownload } from "@/components/ui/viewer";
import { articleOf, besides } from "@/features/conversation/editing";
import { userOf, type Where } from "@/features/conversation/where";
import { moment, size } from "@/lib/format";
import { usePhone } from "@/lib/phone";
import { cn } from "@/lib/utils";
import { room } from "./room";

type Of = Schema<"File">;
type Props = { message: Message; where: Where; tab: 0 | -1; /** There is a text or a name above them. */ spaced: boolean };

/** What the server shows in place (contract, section 7). Everything else is only ever a download. */
const PICTURE = /^image\/(png|jpeg|gif|webp|avif)$/, VIDEO = /^video\/(mp4|quicktime|webm)$/, SOUND = /^audio\/(mp4|mpeg|ogg|wav)$/;
const fileIcon = (type: string) => (type.startsWith("image/") ? "image" : /^(video|audio)\//.test(type) ? "play" : "doc");

/** The files of a message: pictures and what one can play in place, the rest as cards. */
export function FileViews({ message, where, tab, spaced }: Props) {
  const phone = usePhone(), [broken, setBroken] = useState<number[]>([]), [at, setAt] = useState<number>();
  const { files, user_id, created_at } = message, pictures = files.filter(({ id, type }) => PICTURE.test(type) && !broken.includes(id)), many = pictures.length > 1;
  const fail = (id: number) => setBroken((all) => (all.includes(id) ? all : [...all, id])), open = at === undefined ? undefined : pictures[at];
  const more = (file: Of) => message.id > 0 && <FileMenu message={message} file={file} where={where} tab={tab} />;
  const rest = files.filter((file) => !pictures.includes(file));
  return (
    <div data-slot="message-files" className={cn("grid grid-cols-1 justify-items-start gap-2", spaced && "mt-2")}>
      {pictures.length > 0 && (
        <div className="flex max-w-full flex-wrap gap-1">
          {pictures.map((file, i) => <Picture key={file.id} file={file} square={many} tab={tab} onOpen={() => setAt(i)} onError={() => fail(file.id)}>{!phone && more(file)}</Picture>)}
        </div>
      )}
      {rest.map((file) => {
        const bad = broken.includes(file.id);
        if (!bad && VIDEO.test(file.type)) {
          return (
            <div key={file.id} className="group/file relative max-w-full">
              <video controls preload="metadata" aria-label={file.name} src={file.url} tabIndex={tab} onError={() => fail(file.id)} className="h-[225px] w-100 max-w-full rounded-lg border bg-scrim-image" />
              <div className={CORNER}>{more(file)}</div>
            </div>
          );
        }
        if (!bad && SOUND.test(file.type)) {
          return (
            <div key={file.id} className="group/file grid w-100 max-w-full gap-1">
              <div className="flex h-7 items-center gap-2 text-sm max-sm:h-11"><Icon name="play" className="text-muted-foreground" /><Name name={file.name} />{more(file)}</div>
              <audio controls preload="metadata" aria-label={file.name} src={file.url} tabIndex={tab} onError={() => fail(file.id)} className="w-full" />
            </div>
          );
        }
        return <Card key={file.id} file={file} bad={bad} tab={tab}>{more(file)}</Card>;
      })}
      <Viewer
        title={open?.name ?? "Picture"}
        text={`${userOf(where, user_id).name}, ${moment(created_at)}`}
        open={open !== undefined}
        onClose={() => setAt(undefined)}
        onStep={many ? (step) => setAt((now) => ((now ?? 0) + step + pictures.length) % pictures.length) : undefined}
        actions={open && <><ViewerDownload href={open.url} name={open.name} />{message.id > 0 && phone && <FileMenu message={message} file={open} where={where} tab={0} className={ON_DARK} />}</>}
      >
        {open && <img key={open.id} src={open.url} alt={open.name} width={open.width ?? undefined} height={open.height ?? undefined} className="h-auto max-h-full w-auto max-w-full object-contain" />}
      </Viewer>
    </div>
  );
}

/** Where the ⋯ of a picture is. Without a mouse it is always there. */
const CORNER = "absolute top-1 right-1 rounded-md bg-popover shadow-sm transition-opacity empty:hidden sm:opacity-0 sm:group-hover/file:opacity-100 sm:focus-within:opacity-100 sm:has-data-popup-open:opacity-100";

type PictureProps = { file: Of; square: boolean; tab: 0 | -1; onOpen: () => void; onError: () => void; children: ReactNode };

function Picture({ file, square, tab, onOpen, onError, children }: PictureProps) {
  const { name, url, width, height } = file, known = !!width && !!height, box = room(width, height);
  const style: CSSProperties | undefined = square ? undefined : { width: box.width, aspectRatio: `${box.width} / ${box.height}` };
  return (
    <div className={cn("group/file relative max-w-full", square && "size-40")} style={style}>
      <button type="button" aria-label={`Open ${name}`} tabIndex={tab} onClick={onOpen} className="block size-full overflow-hidden rounded-lg border bg-accent">
        <img src={url} alt="" loading="lazy" draggable={false} onError={onError} className={cn("size-full", square || known ? "object-cover" : "object-contain")} />
      </button>
      <div className={CORNER}>{children}</div>
    </div>
  );
}

/** A name that is cut in the middle: how it ends says what it is. */
function Name({ name, className }: { name: string; className?: string }) {
  const letters = [...name], cut = Math.max(0, letters.length - 10);
  return (
    <span title={name} className={cn("flex min-w-0 font-medium whitespace-pre", className)}>
      <span className="truncate">{letters.slice(0, cut).join("")}</span>
      <span className="shrink-0">{letters.slice(cut).join("")}</span>
    </span>
  );
}

function Card({ file, bad, tab, children }: { file: Of; bad: boolean; tab: 0 | -1; children: ReactNode }) {
  const { name, type, url } = file, pdf = type === "application/pdf";
  const what = (
    <>
      <Icon name={fileIcon(type)} size={24} className="text-muted-foreground" />
      <span className="min-w-0 flex-1 text-sm">
        <Name name={name} />
        <span className={cn("block truncate text-xs", bad ? "text-destructive" : "text-faint")}>{bad ? "Can’t show this file" : size(file.size)}</span>
      </span>
    </>
  ), box = "flex h-full min-w-0 flex-1 items-center gap-3 rounded-lg pl-3";
  return (
    <div data-slot="file-card" className="group/file flex h-14 w-90 max-w-full items-center rounded-lg border bg-card pr-1">
      {bad ? <div className={box}>{what}</div>
        : <a href={url} {...(pdf ? { target: "_blank", rel: "noopener noreferrer" } : { download: name })} tabIndex={tab} title={name} className={box}>{what}</a>}
      <div className="flex shrink-0">
        {!bad && (
          <IconButton
            icon="download"
            label={`Download ${name}`}
            tabIndex={tab}
            nativeButton={false}
            render={<a href={url} download={name} />}
            className="sm:opacity-0 sm:group-hover/file:opacity-100 sm:focus-visible:opacity-100"
          />
        )}
        {children}
      </div>
    </div>
  );
}

function FileMenu({ message, file, where, tab, className }: { message: Message; file: Of; where: Where; tab: 0 | -1; className?: string }) {
  const { id, name, url } = file, [asks, setAsks] = useState(false), [sending, setSending] = useState(false), next = useRef<HTMLElement>(null);
  const remove = async () => {
    setSending(true);
    next.current = message.text === "" && message.files.length === 1 ? besides(message) : articleOf(message.id); // without a text it goes with its last file
    try {
      await call("file.delete", { file_id: id });
      setAsks(false);
    } catch (error) {
      next.current = null;
      toast(words(error), { kind: "error" });
    }
    setSending(false);
  };
  return (
    <>
      <Menu align="end" trigger={<IconButton icon="more" size="sm" label={`More for ${name}`} tabIndex={tab} className={className ?? "data-popup-open:bg-accent"} />}>
        <MenuItem icon="download" nativeButton={false} render={<a href={url} download={name} />}>Download</MenuItem>
        {(file.user_id === where.me || where.admin) && <MenuLine />}
        {(file.user_id === where.me || where.admin) && <MenuItem icon="trash" danger onClick={() => setAsks(true)}>Delete file</MenuItem>}
      </Menu>
      <Dialog
        kind="confirm"
        title={`Delete ${name}?`}
        text="It goes away for everyone."
        open={asks}
        onOpenChange={setAsks}
        back={() => next.current}
        buttons={<><DialogClose /><Button variant="danger" loading={sending} onClick={() => void remove()}>Delete</Button></>}
      />
    </>
  );
}
