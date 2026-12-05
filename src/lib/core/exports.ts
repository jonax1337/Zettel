/**
 * Reads the core modules with the TypeScript checker, for the guard tests and later for the build
 * step that generates the wrappers (phase 5a) and the server's call table. Runs in Node only.
 *
 * What a wrapper sends is decided by the type, not the spelling (spike S2): every exported function
 * whose type returns a Promise is sent, aliases (`markSent`) and arrow functions without `async`
 * (`getInvoiceYears`) included. Synchronous functions and values stay local and must therefore get
 * by without the database. A Promise-returning function that takes or returns a function (a callback,
 * a `revert` in its result) cannot cross the wire at all: it is internal to the core, and only core
 * modules may call it (package 1.6).
 */
import ts from "typescript";

export type ModuleExports = {
  /** Exported functions whose type returns a Promise: these cross the transport. */
  sent: string[];
  /** Promise-returning functions with a function among their parameters or in their result: callable only inside the core. */
  internal: string[];
  /** Synchronous functions and values: they run where they are imported. */
  local: string[];
};

export type GlobalUse = { file: string; line: number; name: string };

/** Globals of the browser window; on the server they do not exist. */
const BROWSER_GLOBALS = new Set(["window", "document", "localStorage", "sessionStorage", "navigator", "location", "history"]);

/** A program over `files` (absolute paths) with the project's compiler options. */
export function createProjectProgram(files: string[]): ts.Program {
  const configPath = ts.findConfigFile(ts.sys.getCurrentDirectory(), ts.sys.fileExists, "tsconfig.json");
  if (!configPath) throw new Error("tsconfig.json not found");
  const config = ts.getParsedCommandLineOfConfigFile(configPath, {}, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (d) => {
      throw new Error(ts.flattenDiagnosticMessageText(d.messageText, "\n"));
    },
  });
  if (!config) throw new Error(`Cannot read ${configPath}`);
  return ts.createProgram(files, { ...config.options, noEmit: true });
}

function returnsPromise(checker: ts.TypeChecker, type: ts.Type): boolean {
  return type.getCallSignatures().some((signature) => {
    const returned = checker.getReturnTypeOfSignature(signature);
    const parts = returned.isUnion() ? returned.types : [returned];
    return parts.some((part) => ["Promise", "PromiseLike"].includes(part.getSymbol()?.getName() ?? ""));
  });
}

/** The runtime exports of a module, split by whether they would be sent. Type exports are left out. */
export function classifyExports(program: ts.Program, file: string): ModuleExports {
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(file);
  if (!source) throw new Error(`Not in the program: ${file}`);
  const moduleSymbol = checker.getSymbolAtLocation(source);
  const result: ModuleExports = { sent: [], internal: [], local: [] };
  if (!moduleSymbol) return result;
  for (const exported of checker.getExportsOfModule(moduleSymbol)) {
    const target = exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
    if (!(target.flags & ts.SymbolFlags.Value)) continue;
    const type = checker.getTypeOfSymbolAtLocation(target, source);
    const bucket = !returnsPromise(checker, type)
      ? result.local
      : signaturesCarryFunctions(program, type, source)
        ? result.internal
        : result.sent;
    bucket.push(exported.getName());
  }
  result.sent.sort();
  result.internal.sort();
  result.local.sort();
  return result;
}

/** Whether a parameter or the (awaited) result of any call signature contains a function. */
function signaturesCarryFunctions(program: ts.Program, type: ts.Type, at: ts.Node): boolean {
  const checker = program.getTypeChecker();
  const seen = new Set<ts.Type>();
  const fromLibrary = (t: ts.Type) =>
    (t.getSymbol()?.declarations ?? []).some((d) => program.isSourceFileDefaultLibrary(d.getSourceFile()));
  const typeArguments = (t: ts.Type) =>
    t.flags & ts.TypeFlags.Object && (t as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference
      ? checker.getTypeArguments(t as ts.TypeReference)
      : [];
  const carries = (t: ts.Type): boolean => {
    if (seen.has(t)) return false;
    seen.add(t);
    if (t.getCallSignatures().length > 0) return true;
    if (t.isUnionOrIntersection()) return t.types.some(carries);
    // Promise, Array, Map, Set, Date and friends: their methods do not travel, their contents do.
    if (fromLibrary(t)) return typeArguments(t).some(carries);
    if (!(t.flags & ts.TypeFlags.Object)) return false;
    if (checker.isTupleType(t)) return typeArguments(t).some(carries);
    return (
      t.getProperties().some((p) => carries(checker.getTypeOfSymbolAtLocation(p, at))) ||
      checker.getIndexInfosOfType(t).some((info) => carries(info.type))
    );
  };
  return type.getCallSignatures().some(
    (signature) =>
      signature.getParameters().some((p) => carries(checker.getTypeOfSymbolAtLocation(p, at))) ||
      carries(checker.getReturnTypeOfSignature(signature)),
  );
}

/** Every use of a browser global (`window`, `localStorage`, …) in the file; local names that merely look alike do not count. */
export function browserGlobalUses(program: ts.Program, file: string): GlobalUse[] {
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(file);
  if (!source) throw new Error(`Not in the program: ${file}`);
  const uses: GlobalUse[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) && BROWSER_GLOBALS.has(node.text)) {
      const declarations = checker.getSymbolAtLocation(node)?.declarations ?? [];
      if (declarations.some((d) => program.isSourceFileDefaultLibrary(d.getSourceFile()))) {
        uses.push({ file, line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, name: node.text });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return uses;
}

/** Globals of Node; in the window they do not exist. */
const NODE_GLOBALS = new Set(["process", "Buffer", "global", "__dirname", "__filename", "require"]);

/**
 * Every use of a Node global (`process`, `Buffer`, …) in the file: such a name that the project does
 * not declare itself. The app's type check cannot catch them since @types/node is in the workspace
 * (server/) and the type definitions of Vite and Vitest pull it in.
 */
export function nodeGlobalUses(program: ts.Program, file: string): GlobalUse[] {
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(file);
  if (!source) throw new Error(`Not in the program: ${file}`);
  const uses: GlobalUse[] = [];
  const visit = (node: ts.Node) => {
    const isMemberName = (id: ts.Identifier) => ts.isPropertyAccessExpression(id.parent) && id.parent.name === id;
    if (ts.isIdentifier(node) && NODE_GLOBALS.has(node.text) && !isMemberName(node)) {
      const declarations = checker.getSymbolAtLocation(node)?.declarations ?? [];
      if (!declarations.some((d) => !d.getSourceFile().isDeclarationFile)) {
        uses.push({ file, line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, name: node.text });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return uses;
}

/**
 * Local (synchronous) exports that reach a seam directly, i.e. use an async value declared in one of
 * `seamFiles` (`select`, `host.call`). Imported from outside the core they would run without a
 * database in a connected window.
 */
export function localExportsUsingSeams(program: ts.Program, file: string, seamFiles: string[]): string[] {
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(file);
  if (!source) throw new Error(`Not in the program: ${file}`);
  const moduleSymbol = checker.getSymbolAtLocation(source);
  if (!moduleSymbol) return [];
  const local = new Set(classifyExports(program, file).local);
  // Compared as source files: on Windows the caller's paths carry `\` while TypeScript's file names use `/`.
  const seams = new Set(
    seamFiles.map((seam) => {
      const seamSource = program.getSourceFile(seam);
      if (!seamSource) throw new Error(`Not in the program: ${seam}`);
      return seamSource;
    }),
  );
  const inSeam = (symbol: ts.Symbol | undefined) => {
    const target = symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
    if (!target || !(target.flags & ts.SymbolFlags.Value)) return false;
    const declaration = target.declarations?.find((d) => seams.has(d.getSourceFile()));
    if (!declaration) return false;
    // Pure helpers of a seam (`toSqlBool`, `containsPattern`) are fine; what reaches the outside is async.
    const type = checker.getTypeOfSymbolAtLocation(target, declaration);
    return returnsPromise(checker, type) || type.getProperties().some((p) => returnsPromise(checker, checker.getTypeOfSymbolAtLocation(p, declaration)));
  };
  const offenders: string[] = [];
  for (const exported of checker.getExportsOfModule(moduleSymbol)) {
    if (!local.has(exported.getName())) continue;
    const target = exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
    let found = false;
    const visit = (node: ts.Node) => {
      if (found) return;
      if (ts.isIdentifier(node) && inSeam(checker.getSymbolAtLocation(node))) found = true;
      else ts.forEachChild(node, visit);
    };
    for (const declaration of target.declarations ?? []) visit(declaration);
    if (found) offenders.push(exported.getName());
  }
  return offenders;
}
