// Spike S2: classify exports by their type (Promise-returning or not), aliases resolved.
import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";

const dir = resolve(import.meta.dirname, "../../src/lib/db");
const files = readdirSync(dir)
  .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !["client.ts", "sqlite-test-db.ts", "schema.ts"].includes(f))
  .map((f) => resolve(dir, f));
const t0 = performance.now();
const cfg = ts.getParsedCommandLineOfConfigFile(resolve(import.meta.dirname, "../../tsconfig.json"), {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} })!;
const program = ts.createProgram(files, { ...cfg.options, noEmit: true });
const checker = program.getTypeChecker();
let wrapped = 0, plain = 0, values = 0;
const promiseButNotSyntactic: string[] = [];
const aliases: string[] = [];
for (const file of files) {
  const sf = program.getSourceFile(file)!;
  const mod = checker.getSymbolAtLocation(sf)!;
  for (const exp of checker.getExportsOfModule(mod)) {
    const target = exp.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exp) : exp;
    if (!(target.flags & (ts.SymbolFlags.Function | ts.SymbolFlags.Variable))) continue;
    const type = checker.getTypeOfSymbolAtLocation(target, sf);
    const sigs = type.getCallSignatures();
    if (!sigs.length) { values++; continue; }
    const ret = checker.getReturnTypeOfSignature(sigs[0]);
    const isPromise = ret.getSymbol()?.getName() === "Promise";
    if (isPromise) {
      wrapped++;
      const decl = target.declarations?.[0];
      const name = `${file.split("/").pop()}:${exp.getName()}`;
      if (exp !== target) aliases.push(`${name} -> ${target.getName()}`);
      else if (decl && ts.isVariableDeclaration(decl) && decl.initializer && ts.isArrowFunction(decl.initializer) && !(ts.getModifiers(decl.initializer) ?? []).length) promiseButNotSyntactic.push(name);
    } else plain++;
  }
}
console.log({ ms: Math.round(performance.now() - t0), wrapped, plain, values, promiseButNotSyntactic, aliases });
