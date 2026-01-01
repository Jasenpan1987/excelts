import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function toPath(fileUrlOrPath: string): string {
  if (fileUrlOrPath.startsWith("file:")) {
    return fileURLToPath(fileUrlOrPath);
  }
  return fileUrlOrPath;
}

function findRepoRoot(startDir: string): string {
  let currentDir = startDir;

  while (true) {
    const candidate = path.join(currentDir, "package.json");
    if (fs.existsSync(candidate)) {
      return currentDir;
    }

    const parentDir = path.dirname(currentDir);
    if (parentDir === currentDir) {
      return startDir;
    }
    currentDir = parentDir;
  }
}

let cachedOutDir: string | undefined;

export function testOutDir(): string {
  if (cachedOutDir) {
    return cachedOutDir;
  }

  const cwdRoot = findRepoRoot(process.cwd());
  const selfDir = path.dirname(fileURLToPath(import.meta.url));
  const selfRoot = findRepoRoot(selfDir);

  const repoRoot = fs.existsSync(path.join(cwdRoot, "package.json")) ? cwdRoot : selfRoot;
  const outDir = path.join(repoRoot, "out");

  fs.mkdirSync(outDir, { recursive: true });
  cachedOutDir = outDir;
  return outDir;
}

function stripKnownTestSuffix(baseName: string): string {
  return baseName
    .replace(/\.test\.[cm]?[jt]s$/i, "")
    .replace(/\.spec\.[cm]?[jt]s$/i, "")
    .replace(/\.test$/i, "")
    .replace(/\.spec$/i, "");
}

export function getUniqueTestFilePath(testFileUrlOrPath: string, extension = ".xlsx"): string {
  const filePath = toPath(testFileUrlOrPath);
  const base = stripKnownTestSuffix(path.basename(filePath));
  return path.join(testOutDir(), `${base}${extension}`);
}

export function getUniqueTestFilePathCJS(filename: string, extension = ".xlsx"): string {
  const base = stripKnownTestSuffix(path.basename(filename));
  return path.join(testOutDir(), `${base}${extension}`);
}

export function testFilePath(name: string, extension = ".xlsx"): string {
  return path.join(testOutDir(), `${name}${extension}`);
}

export function makeTestDataPath(importMetaUrl: string, dataDirRelative: string) {
  const baseDir = path.dirname(fileURLToPath(importMetaUrl));
  const dataDir = path.resolve(baseDir, dataDirRelative);

  return (filename: string): string => path.join(dataDir, filename);
}
