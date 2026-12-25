import { useSyncExternalStore } from "react";

/** Something that is so for this page and in no answer of the server: its value, and a hook that has a part of it. `pick` gives the same thing as long as nothing changes. */
export function store<T>(start: T) {
  const heard = new Set<() => void>();
  let now = start;
  const subscribe = (changed: () => void) => { heard.add(changed); return () => { heard.delete(changed); }; };
  return {
    get: () => now,
    set: (next: T) => { now = next; for (const tell of heard) tell(); },
    use: <R>(pick: (value: T) => R) => useSyncExternalStore(subscribe, () => pick(now)),
  };
}
