import fs from "fs";
import path from "path";
import ts from "typescript";

const projectRoot = process.cwd();
const srcRoot = path.join(projectRoot, "src");

const aliasRoots = [
  { prefix: "@utils", root: path.join(srcRoot, "utils") },
  { prefix: "@test", root: path.join(srcRoot, "test") },
  { prefix: "@archive", root: path.join(srcRoot, "modules", "archive") },
  { prefix: "@stream", root: path.join(srcRoot, "modules", "stream") },
  { prefix: "@csv", root: path.join(srcRoot, "modules", "csv") },
  { prefix: "@excel", root: path.join(srcRoot, "modules", "excel") }
];

function toPosix(p) {
  return p.split(path.sep).join("/");
}

function stripExtension(p) {
  return p.replace(/\.(?:ts|tsx|mts|cts|js|jsx)$/, "");
}

function tryResolveFile(absolutePath) {
  // Exact file
  if (fs.existsSync(absolutePath) && fs.statSync(absolutePath).isFile()) return absolutePath;

  // Try with extensions
  const extensions = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx"];
  for (const ext of extensions) {
    const candidate = absolutePath + ext;
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }

  // Directory index
  if (fs.existsSync(absolutePath) && fs.statSync(absolutePath).isDirectory()) {
    for (const ext of extensions) {
      const candidate = path.join(absolutePath, "index" + ext);
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
    }
  }

  return null;
}

function findAliasForResolvedFile(resolvedFile) {
  const normalized = path.normalize(resolvedFile);

  for (const { prefix, root } of aliasRoots) {
    const normalizedRoot = path.normalize(root) + path.sep;
    if (normalized === path.normalize(root) || normalized.startsWith(normalizedRoot)) {
      const rel = path.relative(root, normalized);
      const relNoExt = stripExtension(rel);
      const relPosix = toPosix(relNoExt);

      // Prefer alias to directory when importing index
      if (relPosix === "index") {
        // Only some roots actually have an index.ts (archive/stream do today),
        // but leaving this here makes the result nicer; TS paths should support it.
        return prefix;
      }

      if (relPosix.endsWith("/index")) {
        return `${prefix}/${relPosix.slice(0, -"/index".length)}`;
      }

      return `${prefix}/${relPosix}`;
    }
  }

  return null;
}

function shouldRewriteSpecifier(spec) {
  if (!spec) return false;
  if (spec.startsWith("@")) return false;
  if (spec.startsWith("node:")) return false;
  if (spec.startsWith("http:")) return false;
  if (spec.startsWith("https:")) return false;
  if (spec.startsWith("data:")) return false;
  return spec.startsWith(".");
}

function rewriteModuleSpecifier(filePath, originalSpecifier) {
  if (!shouldRewriteSpecifier(originalSpecifier)) return null;

  const importerDir = path.dirname(filePath);
  const absoluteTarget = path.resolve(importerDir, originalSpecifier);
  const resolved = tryResolveFile(absoluteTarget);
  if (!resolved) return null;

  const alias = findAliasForResolvedFile(resolved);
  if (!alias) return null;

  return alias;
}

function listTsFiles(dir) {
  const results = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name === "dist") continue;

    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listTsFiles(fullPath));
    } else if (entry.isFile()) {
      if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
        if (!entry.name.endsWith(".d.ts")) results.push(fullPath);
      }
    }
  }
  return results;
}

function applyEdits(text, edits) {
  // Apply from end to start so offsets remain valid.
  const sorted = edits.sort((a, b) => b.start - a.start);
  let out = text;
  for (const edit of sorted) {
    out = out.slice(0, edit.start) + edit.newText + out.slice(edit.end);
  }
  return out;
}

function codemodFile(filePath) {
  const input = fs.readFileSync(filePath, "utf8");
  const sourceFile = ts.createSourceFile(filePath, input, ts.ScriptTarget.ESNext, true);

  /** @type {{start:number,end:number,newText:string}[]} */
  const edits = [];

  function considerStringLiteral(node) {
    if (!ts.isStringLiteral(node)) return;
    const original = node.text;
    const rewritten = rewriteModuleSpecifier(filePath, original);
    if (!rewritten || rewritten === original) return;

    edits.push({
      start: node.getStart(sourceFile),
      end: node.getEnd(),
      newText: JSON.stringify(rewritten)
    });
  }

  function visit(node) {
    if (ts.isImportDeclaration(node) && node.moduleSpecifier) {
      considerStringLiteral(node.moduleSpecifier);
    }

    if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      considerStringLiteral(node.moduleSpecifier);
    }

    // dynamic import("...")
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length === 1
    ) {
      considerStringLiteral(node.arguments[0]);
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);

  if (edits.length === 0) return { changed: false, editCount: 0 };

  const output = applyEdits(input, edits);
  if (output === input) return { changed: false, editCount: 0 };

  fs.writeFileSync(filePath, output, "utf8");
  return { changed: true, editCount: edits.length };
}

function main() {
  const files = listTsFiles(srcRoot);

  let changedFiles = 0;
  let totalEdits = 0;

  for (const file of files) {
    const result = codemodFile(file);
    if (result.changed) {
      changedFiles += 1;
      totalEdits += result.editCount;
    }
  }

  console.log(`codemod-alias-imports: changed ${changedFiles} files, ${totalEdits} edits`);
}

main();
