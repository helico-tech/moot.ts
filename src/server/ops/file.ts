import type { Of } from "./index";
import type { App } from "../app";
import { callerOf, isAdmin } from "../auth";
import { forbidden, invalid, notFound } from "../fail";
import type { Tx } from "../store";
import { canRead } from "../store/channels";
import { file as fileIn, fileOf, type FileRow, isAvatar, removeFile } from "../store/files";
import { channelOfMessage, message as messageIn } from "../store/messages";
import { changed, remove } from "./message";

/** A file that somebody may have: with the channel of its message, a loose one of their own, or anybody's picture. */
export function readableFile(tx: Tx, id: number, me: number): FileRow {
  const found = fileIn(tx, id);
  if (!found || !(found.message_id === null ? found.user_id === me || isAvatar(tx, id) : canRead(tx, channelOfMessage(tx, found.message_id)!, me))) throw notFound("This file doesn’t exist.");
  return found;
}
export const file: Of<"file"> = {
  show(app, cx, { file_id }) {
    const { id: me } = callerOf(cx);
    return app.store.read((tx) => fileOf(readableFile(tx, file_id, me)));
  },
  delete(app: App, cx, { file_id }) {
    const caller = callerOf(cx);
    app.files.drop(app.store.write((tx) => {
      const found = readableFile(tx, file_id, caller.id);
      if (found.user_id !== caller.id && !isAdmin(caller)) throw forbidden("Only the person who uploaded it can delete a file, or an admin.");
      if (isAvatar(tx, file_id)) throw invalid("This is somebody’s picture. Change it in their profile.").at("file_id");
      const message = found.message_id === null ? undefined : messageIn(tx, found.message_id);
      if (message && !message.text && message.files.length === 1) return remove(tx, message);
      removeFile(tx, file_id);
      if (message) changed(tx, "message.updated", message.id);
      return [found.sha256];
    }));
    return {};
  },
};
