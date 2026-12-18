// Documents in a folder on this computer, for running without containers (DOCUMENTS_DIR; ADR-012).
// MinIO (storage.ts) is the store everywhere else. The file type is not kept: downloads take it from the document's row.
/* eslint-disable security/detect-non-literal-fs-filename -- every path comes from pathForKey, which keeps it inside the folder */
import { randomUUID } from "node:crypto";
import { access, constants, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { DocumentStorage } from "./storage.js";

/** The file for an object key such as transactions/<id>/<documentId>. Refuses any key that could leave the root. */
export function pathForKey(root: string, key: string): string {
  const parts = key.split("/");
  if (parts.some((part) => part === "" || part === "." || part === ".." || part.includes("\\") || part.includes(":"))) {
    throw new Error(`invalid document key: ${JSON.stringify(key)}`);
  }
  return join(root, ...parts);
}

export function createFolderStorage(dir: string): DocumentStorage {
  const root = resolve(dir);
  return {
    bucket: root,
    async check() {
      if (!(await stat(root)).isDirectory()) throw new Error(`${root} is not a folder`);
      await access(root, constants.W_OK);
    },
    async put(key, content) {
      const file = pathForKey(root, key);
      await mkdir(dirname(file), { recursive: true });
      // Write beside the file, then rename: a reader never sees half a file.
      const temporary = `${file}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, content);
        await rename(temporary, file);
      } catch (error) {
        await rm(temporary, { force: true });
        throw error;
      }
    },
    async get(key) {
      return readFile(pathForKey(root, key));
    },
    async remove(key) {
      await rm(pathForKey(root, key), { force: true });
    },
  };
}
