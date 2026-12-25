/** The files of the web app. `scripts/build.ts` puts a list of what it built in the place of this file. */
export type Asset = { path: string; type: string; gzip: boolean; body: Blob };
export const ASSETS: Asset[] = [];
