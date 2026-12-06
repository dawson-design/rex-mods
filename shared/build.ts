// Builds the mod in this folder into dist, as a program that runs without Bun or node_modules.

import { basename } from "node:path";
import solid from "@opentui/solid/bun-plugin";

// The release workflow passes the version: bun run build 0.1.0. Without one the program says "dev".
const version = process.argv[2] ?? "dev";

await Bun.build({
  entrypoints: ["main.tsx"],
  plugins: [solid],
  define: { MOD_VERSION: JSON.stringify(version) },
  compile: {
    outfile: `dist/${basename(process.cwd())}`,
    // Otherwise a bunfig.toml in the folder it's opened in, such as a clone, could run code.
    autoloadBunfig: false,
    autoloadDotenv: false,
  },
});
