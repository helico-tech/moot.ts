/** Uploads. The bytes are in `files.ts`; here is what is known of them. */
import type { File } from "../../api/types";
import type { Tx } from "../store";

export type FileRow = Omit<File, "url"> & { sha256: string };
export const fileUrl = (id: number, name: string) => `/files/${id}/${encodeURIComponent(name)}`;
export const fileOf = ({ sha256: _, ...row }: FileRow): File => ({
  id: row.id, user_id: row.user_id, message_id: row.message_id, name: row.name, type: row.type, size: row.size, width: row.width, height: row.height, url: fileUrl(row.id, row.name), created_at: row.created_at,
});
export const file = (tx: Tx, id: number) => tx.one<FileRow>("SELECT * FROM files WHERE id = ?", id) ?? undefined;
export const isAvatar = (tx: Tx, id: number) => tx.one("SELECT 1 FROM users WHERE avatar_file_id = ?", id) !== null;
export const addFile = (tx: Tx, row: Omit<FileRow, "id" | "message_id" | "created_at">) =>
  file(tx, tx.add("INSERT INTO files (user_id, name, type, size, sha256, width, height, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", row.user_id, row.name, row.type, row.size, row.sha256, row.width, row.height, tx.now))!;
/** One that this person uploaded, and that is in no message and no picture yet. */
export const looseFile = (tx: Tx, id: number, user: number) => {
  const found = file(tx, id);
  return found && found.user_id === user && found.message_id === null && !isAvatar(tx, id) ? found : undefined;
};
export const attach = (tx: Tx, id: number, message: number) => tx.run("UPDATE files SET message_id = ? WHERE id = ?", message, id);
export const removeFile = (tx: Tx, id: number) => tx.run("DELETE FROM files WHERE id = ?", id);
/** What their bytes are called. */
export const removeFilesOf = (tx: Tx, message: number) => tx.all<{ sha256: string }>("DELETE FROM files WHERE message_id = ? RETURNING sha256", message).map(({ sha256 }) => sha256);
export const filesOf = (tx: Tx, message: number) => tx.all<FileRow>("SELECT * FROM files WHERE message_id = ? ORDER BY id", message);
export const isNamed = (tx: Tx, sha256: string) => tx.one("SELECT 1 FROM files WHERE sha256 = ?", sha256) !== null;
export const allBytes = (tx: Tx) => tx.all<{ sha256: string; size: number }>("SELECT DISTINCT sha256, size FROM files");
/** The ones that nobody attached within a day. */
export const sweepFiles = (tx: Tx) => tx.all<{ sha256: string }>(
  "DELETE FROM files WHERE message_id IS NULL AND created_at < ? AND id NOT IN (SELECT avatar_file_id FROM users WHERE avatar_file_id IS NOT NULL) RETURNING sha256", tx.now - 86_400_000).map(({ sha256 }) => sha256);
