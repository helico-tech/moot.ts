/** The database: one SQLite file and one connection. SQL is only here and in `store/`. */
import { constants, Database, type SQLQueryBindings } from "bun:sqlite";
import { chmodSync, closeSync, existsSync, openSync, rmSync } from "node:fs";
import type { EventData, EventType } from "../api/types";
import type { Clock } from "./clock";
import start from "./migrations/0001_start.sql" with { type: "text" };
import messages from "./migrations/0002_messages.sql" with { type: "text" };
import threads from "./migrations/0003_threads.sql" with { type: "text" };
import files from "./migrations/0004_files.sql" with { type: "text" };
import push from "./migrations/0005_push.sql" with { type: "text" };
import webhooks from "./migrations/0006_webhooks.sql" with { type: "text" };

/** Number N brings `PRAGMA user_version` to N. */
const MIGRATIONS = [start, messages, threads, files, push, webhooks] as unknown as string[];
export const DATABASE_VERSION = MIGRATIONS.length;

/** Every client that comes back gets a `reset`: contract.md, section 5. */
const START_EVENTS_OVER = `
  INSERT INTO events (seq, at, type, payload)
    SELECT ifnull(max(e.seq), 0) + 1000000, CAST(unixepoch('subsec') * 1000 AS INTEGER), 'workspace.updated',
           json_object('workspace', json_object('name', w.name, 'general_id', w.general_id, 'created_at', w.created_at))
    FROM workspace w LEFT JOIN events e;
  DELETE FROM events WHERE seq < (SELECT max(seq) FROM events);`;

/** Who gets an event: contract.md, section 5. Neither: everyone. */
type To = { channel?: number | null; user?: number };
export type Sent = { seq: number; type: EventType; at: number; payload: string; /** `null`: everyone */ to: Set<number> | null; channel: number | null };
type Put = { type: EventType; data: string; channel: number | null; user: number | null; message: number | null };

/** A row of the database, and one transaction in which to write. */
export class Tx {
  readonly db: Database;
  readonly now: number;
  readonly events: Put[] = [];
  /** Whose sessions or tokens ended: their streams look again. */
  readonly checks = new Set<number>();
  constructor(db: Database, now: number) { this.db = db; this.now = now; }
  one<T>(sql: string, ...args: SQLQueryBindings[]) { return this.db.query<T, SQLQueryBindings[]>(sql).get(...args); }
  all<T>(sql: string, ...args: SQLQueryBindings[]) { return this.db.query<T, SQLQueryBindings[]>(sql).all(...args); }
  run(sql: string, ...args: SQLQueryBindings[]) { return this.db.query(sql).run(...args); }
  /** The id of the new row. */
  add(sql: string, ...args: SQLQueryBindings[]) { return Number(this.run(sql, ...args).lastInsertRowid); }
  emit<T extends EventType>(type: T, data: EventData<T>, { channel = null, user }: To = {}, message: number | null = null) {
    this.events.push({ type, data: JSON.stringify(data), channel, user: user ?? null, message });
  }
}

export class Store {
  readonly #db: Database;
  readonly #clock: Clock;
  #open = false;
  /** Hears what was committed. */
  heard: (events: Sent[], checks: Set<number>) => void = () => {};

  private constructor(db: Database, clock: Clock) {
    this.#db = db;
    this.#clock = clock;
    db.run("PRAGMA busy_timeout = 5000");
    db.run("PRAGMA foreign_keys = ON");
    db.run("PRAGMA synchronous = FULL");
    db.run("PRAGMA fullfsync = ON");
  }

  /** Makes the file or brings it up to date. */
  static open(file: string, clock: Clock) {
    // SQLite gives its other files the mode of this one.
    if (!existsSync(file)) closeSync(openSync(file, "a", 0o600));
    chmodSync(file, 0o600);
    versionOf(file);
    const store = new Store(new Database(file, { create: true, strict: true }), clock);
    store.#db.run("PRAGMA journal_mode = WAL");
    store.#migrate(file);
    return store;
  }
  static inMemory(clock: Clock) {
    const store = new Store(new Database(":memory:", { strict: true }), clock);
    store.#migrate();
    return store;
  }
  /** Beside a running server. It changes nothing about the shape. */
  static beside(file: string, clock: Clock) {
    if (versionOf(file) < DATABASE_VERSION) throw new Error("Start the server once first: this data is from an older moot.");
    return new Store(new Database(file, { readwrite: true, strict: true }), clock);
  }

  #migrate(file?: string) {
    const version = read(this.#db);
    if (version === DATABASE_VERSION) return;
    if (file && version > 0) {
      const copy = `${file}.v${version}`;
      rmSync(copy, { force: true });
      this.copyTo(copy);
    }
    this.#db.transaction(() => {
      for (const sql of MIGRATIONS.slice(version)) this.#db.run(sql);
      this.#db.run(`PRAGMA user_version = ${DATABASE_VERSION}`);
    }).immediate();
  }

  /** One consistent moment of the whole database, with its events started over. */
  copyTo(file: string) {
    this.#db.query("VACUUM INTO ?").run(file);
    chmodSync(file, 0o600);
    const copy = new Database(file, { readwrite: true });
    copy.run("PRAGMA journal_mode = DELETE");
    copy.transaction(() => { for (const sql of START_EVENTS_OVER.split(";").filter((s) => s.trim())) copy.run(sql); }).immediate();
    copy.close();
  }

  read<T>(f: (tx: Tx) => T): T { return f(new Tx(this.#db, this.#clock.now())); }

  /** One transaction. The events that it puts out are stored in it, and heard after it. */
  write<T>(f: (tx: Tx) => T): T {
    if (this.#open) throw new Error("a write inside a write");
    const tx = new Tx(this.#db, this.#clock.now()), sent: Sent[] = [];
    this.#db.run("BEGIN IMMEDIATE");
    this.#open = true;
    let result: T;
    try {
      result = f(tx);
      for (const { type, data, channel, user, message } of tx.events) {
        const seq = tx.add("INSERT INTO events (at, type, channel_id, user_id, message_id, payload) VALUES (?, ?, ?, ?, ?, ?)", tx.now, type, channel, user, message, data);
        let to: Set<number> | null = null;
        if (channel !== null || user !== null) to = new Set(channel === null ? [] : tx.all<{ user_id: number }>("SELECT user_id FROM members WHERE channel_id = ?", channel).map((m) => m.user_id));
        if (user !== null) to!.add(user);
        sent.push({ seq, type, at: tx.now, payload: data, to, channel });
      }
      this.#db.run("COMMIT");
    } catch (error) {
      if (this.#db.inTransaction) this.#db.run("ROLLBACK");
      throw error;
    } finally {
      this.#open = false;
    }
    if (sent.length || tx.checks.size) this.heard(sent, tx.checks);
    return result;
  }

  /** For a test of a full disk. */
  setMaxPages(pages: number) { this.#db.run(`PRAGMA max_page_count = ${pages}`); }
  close() {
    try { this.#db.fileControl(constants.SQLITE_FCNTL_PERSIST_WAL, 0); } catch { /* in memory */ }
    this.#db.close();
  }
}
const read = (db: Database) => db.query<{ user_version: number }, []>("PRAGMA user_version").get()!.user_version;
/** The last one who closes a database moves what is in `-wal` into it, but one from a newer moot must stay as it is: so then it looks without a right to write. Without a `-wal` SQLite does not open it like that. */
function versionOf(file: string) {
  const db = new Database(file, existsSync(`${file}-wal`) ? { readonly: true } : { readwrite: true });
  try {
    const version = read(db);
    if (version > DATABASE_VERSION) throw new Error(`This data is from a newer moot (database version ${version}, this moot knows ${DATABASE_VERSION}). Install the newer version, or restore a backup.`);
    return version;
  } finally { db.close(); }
}
