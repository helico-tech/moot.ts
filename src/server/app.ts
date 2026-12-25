/** The running server: what every part of it shares. */
import { Clock } from "./clock";
import { Hub, Presence } from "./events";
import { Files } from "./files";
import { Limits } from "./limits";
import { Push } from "./push";
import { Store } from "./store";
import { sweep } from "./store/events";
import { sweepFiles } from "./store/files";
import { Webhooks } from "./webhooks";

export type Options = {
  store: Store;
  clock?: Clock;
  /** The folder of the uploads. */
  files: string;
  /** `MOOT_URL`, without a slash at the end. */
  url?: string | undefined;
  maxUpload?: number;
  limits?: boolean;
  /** A made-up team: nothing leaves this machine. */
  demo?: boolean;
  log?: (line: string) => void;
};
const HOUR = 3_600_000;

export class App {
  readonly store: Store;
  readonly clock: Clock;
  readonly url: string | undefined;
  readonly maxUpload: number;
  readonly limits: Limits;
  readonly log: (line: string) => void;
  readonly hub: Hub;
  readonly presence: Presence;
  readonly files: Files;
  readonly push: Push;
  readonly webhooks: Webhooks;
  stopping = false;
  readonly #sweeper: Timer;

  constructor({ store, clock = new Clock(), files, url, maxUpload = 50_000_000, limits = true, demo = false, log = (line) => console.error(line) }: Options) {
    this.store = store;
    this.clock = clock;
    this.url = url;
    this.maxUpload = maxUpload;
    this.limits = new Limits(limits);
    this.log = log;
    this.hub = new Hub(this);
    this.presence = new Presence(this);
    this.files = new Files(this, files);
    this.push = new Push(this, !demo);
    this.webhooks = new Webhooks(this, !demo);
    store.heard = (events, checks) => {
      this.hub.heard(events, checks);
      if (events.length) this.webhooks.wake();
    };
    if (clock.isTest) this.cleanUp();
    this.#sweeper = setInterval(() => this.cleanUp(), HOUR);
    this.#sweeper.unref();
  }

  cleanUp() {
    try {
      this.files.drop(this.store.write((tx) => { sweep(tx); return sweepFiles(tx); }));
      this.files.sweep();
    } catch (error) { this.log(`The clean-up failed: ${String(error)}`); }
  }
  /** Nothing new starts, and every stream is told to come back. */
  stop() {
    this.stopping = true;
    clearInterval(this.#sweeper);
    this.webhooks.stop();
    this.hub.closeAll();
  }
}
