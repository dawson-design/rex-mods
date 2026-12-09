// Loads OpenTUI's Solid preload for tests run from the repo's root, which the root bunfig.toml
// preloads. The root has no dependencies, so it can't name the package itself; this file can,
// since shared/ depends on @opentui/solid. Each mod's bunfig.toml names the package directly.

import "@opentui/solid/preload";
