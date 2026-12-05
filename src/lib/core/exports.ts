/**
 * Reads the core modules with the TypeScript checker, for the guard tests and later for the build
 * step that generates the wrappers (phase 5a) and the server's call table. Runs in Node only.
 *
 * What a wrapper sends is decided by the type, not the spelling (spike S2): every exported function
 * whose type returns a Promise is sent, aliases (`markSent`) and arrow functions without `async`
 * (`getInvoiceYears`) included. Synchronous functions and values stay local and must therefore get
 * by without the database.
 */
import ts from "typescript";

export type ModuleExports = {
  /** Exported functions whose type returns a Promise: these cross the transport. */
  sent: string[];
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
  const result: ModuleExports = { sent: [], local: [] };
  if (!moduleSymbol) return result;
  for (const exported of checker.getExportsOfModule(moduleSymbol)) {
    const target = exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
    if (!(target.flags & ts.SymbolFlags.Value)) continue;
    const type = checker.getTypeOfSymbolAtLocation(target, source);
    (returnsPromise(checker, type) ? result.sent : result.local).push(exported.getName());
  }
  result.sent.sort();
  result.local.sort();
  return result;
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
  const inSeam = (symbol: ts.Symbol | undefined) => {
    const target = symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
    if (!target || !(target.flags & ts.SymbolFlags.Value)) return false;
    const declaration = target.declarations?.find((d) => seamFiles.includes(d.getSourceFile().fileName));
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
