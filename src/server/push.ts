/** Web Push: a message for somebody who is away, encrypted for their browser (RFC 8291, 8188, 8292). */
import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign } from "node:crypto";
import type { Message } from "../api/types";
import type { App } from "./app";
import { channel, type Door } from "./store/channels";
import { pushKey, removeSubscription, setPushKey, type Subscription, subscriptions, user } from "./store/people";
import { summary } from "./text";

const CURVE = "prime256v1", TTL = 43_200, TIMEOUT = 10_000;
const HOSTS = /^(fcm\.googleapis\.com|[a-z0-9.-]+\.push\.services\.mozilla\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)$/;
/** The server posts to this address, so a member must not be able to pick any host. */
export function isPushService(endpoint: string) {
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" && !url.port && !url.username && !url.password && HOSTS.test(url.hostname) && endpoint.length <= 2000;
  } catch { return false; }
}
const b64 = (bytes: Uint8Array | string) => Buffer.from(bytes as Uint8Array).toString("base64url");
export const isKeys = ({ p256dh, auth }: Pick<Subscription, "p256dh" | "auth">) => {
  const point = Buffer.from(p256dh, "base64url");
  if (point.length !== 65 || point[0] !== 4 || Buffer.from(auth, "base64url").length !== 16) return false;
  try { const probe = createECDH(CURVE); probe.generateKeys(); probe.computeSecret(point); return true; } catch { return false; } // not on the curve
};

/** The body: one record of aes128gcm. A test gives the salt and the private key; else they are new each time. */
export function encrypt(text: string, { p256dh, auth }: Pick<Subscription, "p256dh" | "auth">, { salt = randomBytes(16), key: own }: { salt?: Uint8Array; key?: Uint8Array } = {}) {
  const theirs = Buffer.from(p256dh, "base64url"), ours = createECDH(CURVE);
  if (own) ours.setPrivateKey(own); else ours.generateKeys();
  const point = ours.getPublicKey(), derive = (key: Uint8Array, salt: Uint8Array, info: Uint8Array, size: number) => Buffer.from(hkdfSync("sha256", key, salt, info, size));
  const key = derive(ours.computeSecret(theirs), Buffer.from(auth, "base64url"), Buffer.concat([Buffer.from("WebPush: info\0"), theirs, point]), 32);
  const cipher = createCipheriv("aes-128-gcm", derive(key, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16), derive(key, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const size = Buffer.alloc(5);
  size.writeUInt32BE(4096);
  size[4] = point.length;
  return Buffer.concat([salt, size, point, cipher.update(text), cipher.update(Buffer.from([2])), cipher.final(), cipher.getAuthTag()]);
}

export class Push {
  readonly #app: App;
  readonly #on: boolean;
  readonly #private: Buffer;
  readonly #public: Buffer;
  constructor(app: App, on: boolean) {
    this.#app = app;
    this.#on = on;
    const pair = createECDH(CURVE), kept = app.store.read(pushKey);
    if (kept) pair.setPrivateKey(Buffer.from(kept)); else pair.generateKeys();
    this.#public = pair.getPublicKey();
    const key = pair.getPrivateKey();
    this.#private = Buffer.concat([Buffer.alloc(32 - key.length), key]);
    if (!kept) app.store.write((tx) => setPushKey(tx, this.#private));
  }
  /** What a browser subscribes with. */
  get key() { return b64(this.#public); }

  #authorization(endpoint: string) {
    const { url } = this.#app, sub = url?.startsWith("https://") ? url : "https://moot.helico.app";
    const claims = `${b64(JSON.stringify({ typ: "JWT", alg: "ES256" }))}.${b64(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + TTL, sub }))}`;
    const jwk = { kty: "EC", crv: "P-256", d: b64(this.#private), x: b64(this.#public.subarray(1, 33)), y: b64(this.#public.subarray(33)) };
    const signature = sign("sha256", Buffer.from(claims), { key: createPrivateKey({ key: jwk, format: "jwk" }), dsaEncoding: "ieee-p1363" });
    return `vapid t=${claims}.${b64(signature)}, k=${this.key}`;
  }

  /** After the commit. Nobody waits for it. */
  notify(message: Message, { kind, name }: Pick<Door, "kind" | "name">, people: number[]) {
    if (!this.#on) return;
    const away = people.filter((id) => !this.#app.presence.isRecent(id));
    if (!away.length) return;
    const { to, author } = this.#app.store.read((tx) => ({ to: away.flatMap((id) => subscriptions(tx, id)), author: user(tx, message.user_id).name }));
    if (!to.length) return;
    const where = message.thread_id === null ? "" : `/t/${message.thread_id}`;
    const text = JSON.stringify({
      title: kind === "dm" ? author : `${author} in #${name ?? this.#app.store.read((tx) => channel(tx, message.channel_id)).name}`,
      body: message.text ? summary(message.text) : `Sent ${message.files.map((file) => file.name).join(", ")}`.slice(0, 140),
      tag: `message-${message.id}`, url: `/c/${message.channel_id}${where}?m=${message.id}`,
    });
    for (const subscription of to) void this.#send(subscription, text);
  }
  async #send(subscription: Subscription, text: string) {
    try {
      const answer = await fetch(subscription.endpoint, {
        method: "POST", redirect: "manual", signal: AbortSignal.timeout(TIMEOUT), body: encrypt(text, subscription) as Uint8Array<ArrayBuffer>,
        headers: { authorization: this.#authorization(subscription.endpoint), "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: String(TTL), urgency: "high" },
      });
      void answer.body?.cancel();
      if (answer.status === 404 || answer.status === 410) this.#app.store.write((tx) => removeSubscription(tx, subscription.endpoint));
      else if (!answer.ok) this.#app.log(`A push was not taken: ${new URL(subscription.endpoint).host} answered ${answer.status}`);
    } catch (error) { this.#app.log(`A push was not sent to ${new URL(subscription.endpoint).host}: ${(error as Error).name}`); }
  }
}
