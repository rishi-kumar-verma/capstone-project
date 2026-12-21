import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "@jest/globals";
import { createFolderStorage, pathForKey } from "./folder-storage.js";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "bf-documents-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("createFolderStorage", () => {
  it("writes, reads and removes a file under its key", async () => {
    const storage = createFolderStorage(dir);
    await storage.put("transactions/t1/d1", Buffer.from("%PDF-1.7 one"), "application/pdf");
    expect((await storage.get("transactions/t1/d1")).toString()).toBe("%PDF-1.7 one");
    await storage.remove("transactions/t1/d1");
    await expect(storage.get("transactions/t1/d1")).rejects.toThrow();
  });

  it("replaces a file and leaves no temporary file behind", async () => {
    const storage = createFolderStorage(dir);
    await storage.put("transactions/t1/d1", Buffer.from("first"), "application/pdf");
    await storage.put("transactions/t1/d1", Buffer.from("second"), "application/pdf");
    expect((await storage.get("transactions/t1/d1")).toString()).toBe("second");
    expect(await readdir(join(dir, "transactions", "t1"))).toEqual(["d1"]);
  });

  it("rejects reading a key that has no file", async () => {
    await expect(createFolderStorage(dir).get("transactions/t1/missing")).rejects.toThrow();
  });

  it("removing a key that has no file succeeds, as in MinIO", async () => {
    await expect(createFolderStorage(dir).remove("transactions/t1/missing")).resolves.toBeUndefined();
  });

  it("names the folder as its bucket", () => {
    expect(createFolderStorage(dir).bucket).toBe(resolve(dir));
  });

  it("check passes for a folder, and fails for a missing folder or a file", async () => {
    await expect(createFolderStorage(dir).check()).resolves.toBeUndefined();
    await expect(createFolderStorage(join(dir, "missing")).check()).rejects.toThrow();
    const file = join(dir, "a-file");
    await writeFile(file, "x");
    await expect(createFolderStorage(file).check()).rejects.toThrow(/not a folder/);
  });

  it.each(["", "/abs", "a//b", "a/", "./a", "a/./b", "..", "a/../../b", "a\\b", "C:/x", "a/b:c"])(
    "refuses the key %j, and writes nothing",
    async (key) => {
      const storage = createFolderStorage(join(dir, "store"));
      await expect(storage.put(key, Buffer.from("x"), "application/pdf")).rejects.toThrow(/invalid document key/);
      await expect(storage.get(key)).rejects.toThrow(/invalid document key/);
      await expect(storage.remove(key)).rejects.toThrow(/invalid document key/);
      expect(await readdir(dir)).toEqual([]);
    },
  );
});

describe("pathForKey", () => {
  it("maps each part of the key to a folder under the root", () => {
    expect(pathForKey(resolve(dir), "transactions/t1/d1")).toBe(join(resolve(dir), "transactions", "t1", "d1"));
  });
});
