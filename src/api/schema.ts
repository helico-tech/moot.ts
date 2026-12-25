/** Schemas: one definition gives the TypeScript type, the check at run time and the JSON Schema. */

export type Json = { [key: string]: unknown };
/** Collects named schemas for a document with references. Left out: everything is written in place. */
export type Refs = Map<string, Json>;

export interface Schema<T = unknown, In = T> {
  readonly json: (refs?: Refs) => Json;
  /** Checks a value from outside, or throws a `Mismatch`. */
  readonly parse: (value: unknown, at: string) => T;
  /** The field may be left out. */
  readonly optional?: boolean;
  /** What a field that was left out becomes. */
  readonly fallback?: unknown;
  readonly _in?: In;
}
export type Out<S> = S extends Schema<infer T, infer _> ? T : never;
export type In<S> = S extends Schema<infer _, infer I> ? I : never;

/** A value that does not fit. The message says what was expected, for a person. */
export class Mismatch extends Error {}
const wrong = (at: string, wanted: string): never => { throw new Mismatch(`${at ? `\`${at}\`` : "The input"} must be ${wanted}.`); };

type Note = { description?: string };
const note = (json: Json, description?: string): Json => (description ? { ...json, description } : json);

export const str = (description?: string): Schema<string> => ({
  json: () => note({ type: "string" }, description),
  parse: (v, at) => (typeof v === "string" ? v : wrong(at, "text")),
});

const integer = (json: Json, min: number, max: number, wanted: string, description?: string): Schema<number> => ({
  json: () => note(json, description),
  parse: (v, at) => (typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max ? v : wrong(at, wanted)),
});
export const id = (description?: string) => integer({ type: "integer", format: "int64" }, -Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, "a whole number", description);
export const time = (description?: string) => integer({ type: "integer", format: "unix-ms" }, -Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, "a time in Unix milliseconds", description);
export const count = (description?: string) => integer({ type: "integer", format: "uint32", minimum: 0 }, 0, 4_294_967_295, "a whole number, 0 or more", description);
export const size = (description?: string) => integer({ type: "integer", format: "uint64", minimum: 0 }, 0, Number.MAX_SAFE_INTEGER, "a whole number, 0 or more", description);

export const bool = (description?: string): Schema<boolean> => ({
  json: () => note({ type: "boolean" }, description),
  parse: (v, at) => (typeof v === "boolean" ? v : wrong(at, "true or false")),
});

export const oneOf = <const V extends readonly string[]>(values: V, description?: string): Schema<V[number]> => ({
  json: () => note({ type: "string", enum: [...values] }, description),
  parse: (v, at) => ((values as readonly unknown[]).includes(v) ? (v as V[number]) : wrong(at, `one of ${values.join(", ")}`)),
});

export const literal = <const V extends string>(value: V): Schema<V> => ({
  json: () => ({ type: "string", const: value }),
  parse: (v, at) => (v === value ? value : wrong(at, value)),
});

/** An id, or a name: the server finds out which. */
export const ref = (description?: string): Schema<number | string> => ({
  json: () => note({ anyOf: [{ type: "integer", format: "int64" }, { type: "string" }] }, description),
  parse: (v, at) => (typeof v === "string" || Number.isSafeInteger(v) ? (v as number | string) : wrong(at, "an id or a name")),
});

export const list = <T, I>(item: Schema<T, I>, description?: string): Schema<T[], I[]> => ({
  json: (refs) => note({ type: "array", items: item.json(refs) }, description),
  parse: (v, at) => (Array.isArray(v) ? v.map((one, i) => item.parse(one, `${at}[${i}]`)) : wrong(at, "a list")),
});

export const nullable = <T, I>(inner: Schema<T, I>): Schema<T | null, I | null> => ({
  json: (refs) => {
    const { description, ...json } = inner.json(refs);
    return note({ anyOf: [json, { type: "null" }] }, description as string | undefined);
  },
  parse: (v, at) => (v === null ? null : inner.parse(v, at)),
});

/** A field that may be left out. */
export const opt = <T, I>(inner: Schema<T, I>) => ({ ...inner, optional: true }) as Schema<T | undefined, I | undefined> & { optional: true };
/** A field that may be left out, and what it is then. */
export const or = <T, I>(inner: Schema<T, I>, fallback: T) =>
  ({ ...inner, optional: true, fallback, json: (refs?: Refs) => ({ ...inner.json(refs), default: fallback }) }) as Schema<T, I | undefined> & { optional: true };

type Fields = Record<string, Schema<any, any>>;
type Flat<T> = { [K in keyof T]: T[K] } & {};
type OutOf<F extends Fields> = Flat<
  { [K in keyof F as undefined extends Out<F[K]> ? never : K]: Out<F[K]> } & { [K in keyof F as undefined extends Out<F[K]> ? K : never]?: Out<F[K]> }
>;
type InOf<F extends Fields> = keyof F extends never ? Record<string, never> : Flat<
  { [K in keyof F as F[K] extends { optional: true } ? never : K]: In<F[K]> } & { [K in keyof F as F[K] extends { optional: true } ? K : never]?: In<F[K]> | null }
>;

export interface ObjectSchema<F extends Fields = Fields> extends Schema<OutOf<F>, InOf<F>> { readonly fields: F }

export function object<F extends Fields>(fields: F, { description }: Note = {}): ObjectSchema<F> {
  const required = Object.keys(fields).filter((name) => !fields[name]!.optional);
  return {
    fields,
    json: (refs) => note({
      type: "object",
      properties: Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, field.json(refs)])),
      ...(required.length ? { required } : {}),
      additionalProperties: false,
    }, description),
    parse(value, at) {
      if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Mismatch(at ? `\`${at}\` must be an object.` : "Send a JSON object.");
      const given = value as Json, out: Json = {}, path = (name: string) => (at ? `${at}.${name}` : name);
      for (const name of Object.keys(given)) if (!Object.hasOwn(fields, name)) throw new Mismatch(`There is no field \`${path(name).slice(0, 80)}\`. Known: ${Object.keys(fields).join(", ") || "none"}.`);
      for (const [name, field] of Object.entries(fields)) {
        // `null` means the same as leaving the field out.
        const v = Object.hasOwn(given, name) ? given[name] : undefined;
        if (v !== undefined && v !== null) out[name] = field.parse(v, path(name));
        else if (!field.optional) throw new Mismatch(`\`${path(name)}\` is missing.`);
        else if (field.fallback !== undefined) out[name] = field.fallback;
      }
      return out as OutOf<F>;
    },
  };
}

/** One of several shapes. For answers only: nothing that comes in has one. */
export const union = <S extends readonly Schema<any, any>[]>(...of: S): Schema<Out<S[number]>, In<S[number]>> => ({
  json: (refs) => ({ anyOf: of.map((one) => one.json(refs)) }),
  parse: (_, at) => wrong(at, "something else"),
});

/** Gives a schema a name in `docs/openapi.json`. */
export function named<S extends Schema<any, any>>(name: string, schema: S): S {
  return {
    ...schema,
    json(refs?: Refs) {
      if (!refs) return schema.json();
      if (!refs.has(name)) {
        refs.set(name, {}); // before its own fields: a type may have itself in it
        refs.set(name, schema.json(refs));
      }
      return { $ref: `#/components/schemas/${name}` };
    },
  };
}
