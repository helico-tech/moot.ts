/** The `moot` binary: the server, and the command line made from the operation table. */
import { HERE, run, split } from "./cli/commands";
import { version } from "./version";

async function main(words: string[]): Promise<number> {
  const { name, before, after } = split(words);
  if (before.includes("--version") || before.includes("-V")) {
    console.log(`moot ${version}`);
    return 0;
  }
  // `moot help serve` is `moot serve --help`.
  const helped = name === "help" && after[0] !== undefined && Object.hasOwn(HERE, after[0]);
  // A flag before one of these counts as one after it: `--data=x backup y` must not copy another folder.
  const here = helped ? after[0] : name, args = helped ? ["--help"] : [...before, ...after];
  // Late, so that a command does not wait for the server to load.
  switch (here) {
    // A server that was told to stop does not wait for a webhook that hangs.
    case "serve": process.exit(await (await import("./cli/serve")).serve(args));
    case "setup-link": return (await import("./cli/admin")).setupLink(args);
    case "reset-link": return (await import("./cli/admin")).resetLink(args);
    case "backup": return (await import("./cli/admin")).backup(args);
    default: return run(words);
  }
}

// All is written and closed by now. A timer that still waits, such as that of a stop in time, must not hold up the end.
main(process.argv.slice(2)).then((code) => process.exit(code));
