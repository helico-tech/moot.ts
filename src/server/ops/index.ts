/** What the operations do, one file per noun. A row without a handler, or a handler without a row, does not compile. */
import type { Op, Output, Parsed } from "../../api/ops";
import type { App } from "../app";
import type { Cx } from "../auth";
import { auth, setup } from "./auth";
import { channel, dm } from "./channel";
import { client, event, push, server, workspace } from "./client";
import { file } from "./file";
import { invite } from "./invite";
import { message, search, typing } from "./message";
import { presence, token, user } from "./user";
import { webhook } from "./webhook";

export type Handlers = { [O in Op]: (app: App, cx: Cx, input: Parsed<O>) => Output<O> | Promise<Output<O>> };
/** The handlers of one noun, by verb. */
export type Of<Noun extends string> = { [O in Op as O extends `${Noun}.${infer Verb}` ? Verb : never]: Handlers[O] };

type Nouns = { [K in Op as K extends `${infer Noun}.${string}` ? Noun : never]: true };
const nouns: { [N in keyof Nouns]: Of<N & string> } = { auth, channel, client, dm, event, file, invite, message, presence, push, search, server, setup, token, typing, user, webhook, workspace };
export const handlers = Object.fromEntries(Object.entries(nouns).flatMap(([noun, verbs]) => Object.entries(verbs).map(([verb, handler]) => [`${noun}.${verb}`, handler]))) as unknown as Handlers;
