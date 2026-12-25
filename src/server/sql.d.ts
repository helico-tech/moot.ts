declare module "*.sql" { const text: string; export default text; }
/** Set by scripts/build.ts. From the sources it is not there, and tests may set the clock. */
declare const MOOT_RELEASE: boolean | undefined;
declare module "*.html" { const text: string; export default text; }
