// Builds dist/rex-github-prs, a program that runs without Bun or node_modules.

import solid from "@opentui/solid/bun-plugin";

await Bun.build({
  entrypoints: ["main.tsx"],
  plugins: [solid],
  compile: {
    outfile: "dist/rex-github-prs",
    // Otherwise a bunfig.toml in the folder it's opened in, such as a clone, could run code.
    autoloadBunfig: false,
    autoloadDotenv: false,
  },
});
