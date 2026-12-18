// Starting, watching and stopping the processes of a local run (tools/local.mjs, ADR-012).
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";

const COLOURS = [36, 33, 35, 32, 34, 96, 93, 95]; // ANSI foreground colours

export function colourFor(index) {
  return COLOURS[index % COLOURS.length];
}

/** "name | line", the name padded to `width`, and coloured when `colour` is given. */
export function prefixLine(name, line, width, colour) {
  const label = name.padEnd(width);
  return colour === undefined ? `${label} | ${line}` : `\x1b[${colour}m${label}\x1b[0m | ${line}`;
}

/** Whether `port` can be listened on at `host` right now. */
export function portFree(port, host = "127.0.0.1") {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.listen(port, host, () => server.close(() => resolve(true)));
  });
}

/** Polls `url` until it answers 200. False after `timeoutMs`, or as soon as `gone()` is true. */
export async function waitReady(url, { timeoutMs = 60_000, intervalMs = 500, gone = () => false } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (!gone() && Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
      await response.arrayBuffer();
      if (response.status === 200) return true;
    } catch {
      // Not listening yet.
    }
    await sleep(intervalMs);
  }
  return false;
}

/** Stops a process and every process it started (uv starts Python; Windows needs taskkill /T for that). */
export function killTree(child) {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  } else {
    try {
      process.kill(-child.pid, "SIGTERM"); // its process group: it was started detached
    } catch {
      child.kill("SIGTERM");
    }
  }
}

/**
 * Starts one service. Each line it prints goes to `write`, prefixed, and to `logFile`, which is emptied first.
 * The last `keep` lines are kept for an error report.
 */
export function startService(service, { logFile, write, width, colour, keep = 20 }) {
  writeFileSync(logFile, "");
  const lines = [];
  const onLine = (line) => {
    appendFileSync(logFile, `${line}\n`);
    lines.push(line);
    if (lines.length > keep) lines.shift();
    write(prefixLine(service.name, line, width, colour));
  };
  const child = spawn(service.command, service.args, {
    cwd: service.cwd,
    env: service.env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
    // Outside Windows the launcher stops a service through its process group.
    detached: process.platform !== "win32",
  });
  const handle = { name: service.name, child, code: undefined, tail: () => [...lines] };
  createInterface({ input: child.stdout }).on("line", onLine);
  createInterface({ input: child.stderr }).on("line", onLine);
  handle.exited = new Promise((resolve) => {
    const settle = (code) => {
      if (handle.code !== undefined) return;
      handle.code = code;
      resolve(code);
    };
    child.once("exit", (code, signal) => settle(code ?? signal));
    child.once("error", (error) => {
      onLine(`could not start: ${error.message}`);
      settle(-1);
    });
  });
  return handle;
}

export class Supervisor {
  #handles = [];
  #stopping = false;
  #finish = () => {};
  /** The launcher's exit code: 0 after stop(), 1 after a failure. */
  done = new Promise((resolve) => {
    this.#finish = resolve;
  });

  constructor({ logDir, write = (line) => console.log(line), colours = Boolean(process.stdout.isTTY), width = 15, keep = 20, graceMs = 300 }) {
    this.logDir = logDir;
    this.write = write;
    this.colours = colours;
    this.width = width;
    this.keep = keep;
    this.graceMs = graceMs;
  }

  get handles() {
    return [...this.#handles];
  }

  start(service) {
    const handle = startService(service, {
      logFile: join(this.logDir, `${service.name}.log`),
      write: this.write,
      width: this.width,
      colour: this.colours ? colourFor(this.#handles.length) : undefined,
      keep: this.keep,
    });
    this.#handles.push(handle);
    void handle.exited.then((code) => {
      // Ctrl+C reaches every process in the console at once; give the launcher's own handler time to run first.
      setTimeout(() => this.fail(handle.name, `exited by itself (code ${code})`, handle.tail()), this.graceMs);
    });
    return handle;
  }

  /** Starts each layer once every service of the one before answers readyUrl(service) with 200. */
  async startLayers(layers, { readyUrl, timeoutMs = 60_000, intervalMs = 500 }) {
    for (const layer of layers) {
      if (this.#stopping) return false;
      const handles = layer.map((service) => this.start(service));
      const ready = await Promise.all(
        handles.map((handle, i) =>
          waitReady(readyUrl(layer[i]), { timeoutMs, intervalMs, gone: () => this.#stopping || handle.code !== undefined }),
        ),
      );
      if (this.#stopping) return false;
      const late = ready.indexOf(false);
      if (late !== -1) {
        const handle = handles[late];
        // A service that exited is reported by its exit watcher, a moment later.
        if (handle.code === undefined) this.fail(handle.name, `was not ready within ${timeoutMs / 1000} s`, handle.tail());
        await this.done;
        return false;
      }
    }
    return true;
  }

  /** Reports why `name` failed, with its last log lines, and stops everything. Only the first failure is reported. */
  fail(name, why, tail = []) {
    if (this.#stopping) return;
    this.write(`${name} ${why}. Its last log lines:`);
    for (const line of tail) this.write(`  ${line}`);
    this.stop(1);
  }

  stop(code = 0) {
    if (this.#stopping) return;
    this.#stopping = true;
    for (const handle of this.#handles) killTree(handle.child);
    this.#finish(code);
  }
}
