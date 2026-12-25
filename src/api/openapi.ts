/** `docs/openapi.json`, and `GET /api/v1/openapi.json`. */
import { version } from "../version";
import { OPS } from "./ops";
import type { Json, Refs } from "./schema";
import { ErrorBody, Event } from "./types";

export function openapi(): Json {
  const refs: Refs = new Map(), json = (schema: Json) => ({ content: { "application/json": { schema } } });
  const failed = { description: "It did not work.", ...json(ErrorBody.json(refs)) };
  const paths = Object.fromEntries(Object.entries(OPS).map(([name, op]) => [`/api/v1/${name}`, {
    post: {
      operationId: name, tags: [name.split(".")[0]], summary: op.summary,
      ...(op.who === "anyone" ? { security: [] } : {}),
      requestBody: { required: true, ...json(op.in.json(refs)) },
      responses: { 200: { description: "It worked.", ...json(op.out.json(refs)) }, default: failed },
    },
  }]));
  Event.json(refs); // the stream has no path of its own here
  return {
    openapi: "3.1.0",
    info: { title: "moot", version, description: "Every operation is a POST with a JSON object. Events: GET /api/v1/events, a WebSocket." },
    paths,
    components: {
      schemas: Object.fromEntries([...refs].sort(([a], [b]) => (a < b ? -1 : 1))),
      securitySchemes: { token: { type: "http", scheme: "bearer" }, session: { type: "apiKey", in: "cookie", name: "moot_session" } },
    },
    security: [{ token: [] }, { session: [] }],
  };
}
