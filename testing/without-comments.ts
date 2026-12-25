// Shared by the source checks beside it. Private to the package: it is not in
// package.json "exports".

/** Comments out, code and strings kept. */
export const withoutComments = (source: string) =>
  source.replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (found) => (found[0] === "/" ? " " : found));
