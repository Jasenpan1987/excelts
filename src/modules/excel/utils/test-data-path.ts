import path from "node:path";
import { fileURLToPath } from "node:url";

export function makeTestDataPath(importMetaUrl: string, dataDirRelative: string) {
  const baseDir = path.dirname(fileURLToPath(importMetaUrl));
  const dataDir = path.resolve(baseDir, dataDirRelative);

  return (filename: string): string => path.join(dataDir, filename);
}
