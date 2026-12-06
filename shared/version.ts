// The version a mod's program reports. build.ts writes the release's version into the program.

declare const MOD_VERSION: string | undefined;

// "dev" for a program run from source, or built without a version.
export const VERSION = typeof MOD_VERSION === "string" ? MOD_VERSION : "dev";
