import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, call, type Schema } from "@/api/client";

/** How many files one message has at most. */
export const MOST = 10;

/** How big a picture is, turned the way the photo says. Nothing when the browser cannot read it. */
async function measure(file: File): Promise<Record<string, string>> {
  if (!file.type.startsWith("image/")) return {};
  try {
    const picture = await createImageBitmap(file), { width, height } = picture;
    picture.close();
    return { width: String(width), height: String(height) };
  } catch { return {}; }
}

/** Sends the bytes of a file. `fetch` cannot tell how far it is. */
export async function upload(file: File, onProgress: (percent: number) => void, signal: AbortSignal): Promise<Schema<"File">> {
  const where = new URLSearchParams({ name: file.name, ...(await measure(file)) });
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", `/api/v1/files?${where}`);
    request.responseType = "json";
    request.upload.onprogress = ({ loaded, total }) => { if (total > 0) onProgress(Math.round((loaded / total) * 100)); };
    request.onload = () => {
      const body: unknown = request.response;
      if (request.status === 200 && body !== null) resolve(body as Schema<"File">);
      else reject(new ApiError(request.status, (body as Schema<"ErrorBody"> | null)?.error));
    };
    request.onerror = () => reject(new ApiError(0));
    signal.addEventListener("abort", () => { request.abort(); reject(new ApiError(0)); });
    request.send(file);
  });
}

/** One file in the box. */
export type Upload = {
  id: number;
  file: File;
  /** The address of a small picture of it. */
  picture: string | undefined;
  /** 0 to 100 */
  progress: number;
  /** What the server made of it: then it is in. */
  done: Schema<"File"> | undefined;
  /** Why it did not come in. */
  failed: string | undefined;
};

let last = 0;

/** The files that go with the message that is being written. They go one after the other: a message has its files in the order in which they came in. */
export function useUploads() {
  const [files, setFiles] = useState<Upload[]>([]), running = useRef(new Map<number, AbortController>()), pictures = useRef(new Set<string>());
  const before = useRef(Promise.resolve());
  const change = useCallback((id: number, to: Partial<Upload>) => setFiles((all) => all.map((one) => (one.id === id ? { ...one, ...to } : one))), []);

  const send = useCallback(async (id: number, file: File, stop: AbortController) => {
    try {
      stop.signal.throwIfAborted(); // taken out while it waited
      const done = await upload(file, (progress) => change(id, { progress }), stop.signal);
      change(id, { done, progress: 100 });
    } catch (error) {
      if (!stop.signal.aborted) change(id, { failed: error instanceof ApiError && error.code !== "network" ? error.message : "Upload failed." });
    }
    running.current.delete(id);
  }, [change]);
  const start = useCallback((id: number, file: File) => {
    const stop = new AbortController();
    running.current.set(id, stop);
    before.current = before.current.then(() => send(id, file, stop));
  }, [send]);

  const add = useCallback((more: File[]) => {
    const next = more.map((file): Upload => ({ id: ++last, file, picture: file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined, progress: 0, done: undefined, failed: undefined }));
    for (const { id, file, picture } of next) {
      if (picture) pictures.current.add(picture);
      start(id, file);
    }
    setFiles((all) => [...all, ...next]);
  }, [start]);

  const again = useCallback(({ id, file }: Upload) => {
    change(id, { failed: undefined, progress: 0 });
    start(id, file);
  }, [change, start]);

  const forget = useCallback((picture: string | undefined) => {
    if (!picture) return;
    URL.revokeObjectURL(picture);
    pictures.current.delete(picture);
  }, []);
  const remove = useCallback(({ id, picture, done }: Upload) => {
    running.current.get(id)?.abort();
    forget(picture);
    setFiles((all) => all.filter((one) => one.id !== id));
    if (done) call("file.delete", { file_id: done.id }).catch(() => {}); // the server's clean-up gets it otherwise
  }, [forget]);
  /** They have gone with the message. */
  const clear = useCallback(() => setFiles((all) => { for (const { picture } of all) forget(picture); return []; }), [forget]);

  // The conversation is gone, and its files with it.
  useEffect(() => {
    const going = running.current, shown = pictures.current;
    return () => {
      for (const stop of going.values()) stop.abort();
      for (const picture of shown) URL.revokeObjectURL(picture);
    };
  }, []);
  return { files, add, again, remove, clear };
}
