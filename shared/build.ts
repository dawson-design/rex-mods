// Builds the mod in this folder into dist, as a program that runs without Bun or node_modules.

import { basename } from "node:path";
import solid from "@opentui/solid/bun-plugin";

await Bun.build({
  entrypoints: ["main.tsx"],
  plugins: [solid],
  compile: {
    outfile: `dist/${basename(process.cwd())}`,
    // Otherwise a bunfig.toml in the folder it's opened in, such as a clone, could run code.
    autoloadBunfig: false,
    autoloadDotenv: false,
  },
});
