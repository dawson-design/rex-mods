// Lets TypeScript accept a PNG imported with { type: "file" }, which gives its path: the file in
// the source tree, or its copy embedded in a compiled build.
declare module "*.png" {
  const path: string;
  export default path;
}
