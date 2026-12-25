type Hears = (event: PopStateEvent) => void;
let first: Hears | undefined;

// Added before the router adds its own: Chromium calls these in the order in which they were added, `capture` or not. So this is in the
// first file of the app, and not in that of the settings.
window.addEventListener("popstate", (event) => first?.(event));

/** Hears that the browser went back or forward, before the app does, until what it returns is called. */
export function hearFirst(hears: Hears) {
  first = hears;
  return () => { first = undefined; };
}
