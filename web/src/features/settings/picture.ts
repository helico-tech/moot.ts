import { ApiError, type Schema } from "@/api/client";

/** The longest side of a picture of a person, in pixels. */
const MOST = 512;

/** One that was chosen and is not sent yet. `url` shows it here. */
export type Picture = { bytes: Blob; url: string; size: number };

/** The largest square in the middle of a picture, and how large it becomes. */
export function crop(width: number, height: number) {
  const side = Math.min(width, height);
  return { x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), side, size: Math.min(side, MOST) };
}

/** Makes a file small and square. Fails for one that the browser cannot show. */
export async function squared(file: Blob): Promise<Picture> {
  const image = await createImageBitmap(file), { x, y, side, size } = crop(image.width, image.height);
  const canvas = document.createElement("canvas"), type = file.type === "image/jpeg" ? file.type : "image/png"; // a photo stays small, and what one can see through stays so
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("no canvas");
  context.imageSmoothingQuality = "high";
  context.drawImage(image, x, y, side, side, 0, 0, size, size);
  image.close();
  const bytes = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.9));
  if (!bytes) throw new Error("no picture");
  return { bytes, url: canvas.toDataURL(type, 0.9), size };
}

/** Sends it, and gives the id for `user.update`. */
export async function upload({ bytes, size }: Picture) {
  const name = bytes.type === "image/jpeg" ? "picture.jpg" : "picture.png";
  const answer = await fetch(`/api/v1/files?name=${name}&width=${size}&height=${size}`, { method: "POST", headers: { "content-type": bytes.type }, body: bytes })
    .catch(() => { throw new ApiError(0); });
  const body = (await answer.json().catch(() => null)) as Schema<"File"> | Schema<"ErrorBody"> | null;
  if (!answer.ok || !body || !("id" in body)) throw new ApiError(answer.status, body && "error" in body ? body.error : undefined);
  return body.id;
}
