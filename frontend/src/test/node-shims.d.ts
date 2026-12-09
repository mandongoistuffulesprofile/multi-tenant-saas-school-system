// The project has no @types/node, and the contrast test needs to read the
// stylesheet at run time. Declare only the two calls it uses.
declare module "node:fs" {
  export function readFileSync(path: string | URL, encoding: "utf8"): string;
}
