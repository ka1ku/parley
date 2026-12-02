import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

export type HelperStatus = {
  kitRoot: string;
  kitVersion: string;
  dylib: string;
  built: boolean;
  stale: boolean;
  sipDisabled: boolean;
};

const KIT = "@photon-ai/imessage-kit";
const FORK_VERSION = /-mushy\.\d+$/;
const NOT_THE_FORK =
  `${KIT} isn't the ka1ku fork (no -mushy version or no private-api/). ` +
  "Run npm install: @parley/imessage pins github:ka1ku/imessage-kit#mushy.";
const SIP_ON =
  "helper: System Integrity Protection is on, so Messages can't load the helper. " +
  "@mentions and effects will go out as plain text.";
const ALREADY_LOADED = "helper: Messages already has the current helper";
const RELAUNCHING = "helper: relaunching Messages with the current helper";
const PS_START_RESOLUTION_MS = 1000;

type Kit = { root: string; version: string };

export function ensureHelper(): void {
  const helperDir = join(installedKit().root, "private-api");
  if (!isSipDisabled()) {
    console.warn(SIP_ON);
    return;
  }
  const dylib = dylibIn(helperDir);
  buildIfStale(helperDir, dylib);
  if (messagesHasHelper(dylib)) {
    console.log(ALREADY_LOADED);
    return;
  }
  console.log(RELAUNCHING);
  execFileSync(join(helperDir, "launch.sh"), { stdio: "inherit" });
}

export function helperStatus(): HelperStatus {
  const kit = installedKit();
  const helperDir = join(kit.root, "private-api");
  const dylib = dylibIn(helperDir);
  const built = existsSync(dylib);
  return {
    kitRoot: kit.root,
    kitVersion: kit.version,
    dylib,
    built,
    stale: built && isStale(helperDir, dylib),
    sipDisabled: isSipDisabled(),
  };
}

function installedKit(): Kit {
  const entry = createRequire(import.meta.url).resolve(KIT);
  const root = dirname(dirname(entry));
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const hasHelper = existsSync(join(root, "private-api", "launch.sh"));
  if (!FORK_VERSION.test(manifest.version) || !hasHelper) {
    throw new Error(NOT_THE_FORK);
  }
  return { root, version: manifest.version };
}

function dylibIn(helperDir: string): string {
  return join(helperDir, "build", "IMKitHelper.dylib");
}

function isSipDisabled(): boolean {
  const status = execFileSync("csrutil", ["status"], { encoding: "utf8" });
  return status.includes("disabled");
}

function buildIfStale(helperDir: string, dylib: string): void {
  if (existsSync(dylib) && !isStale(helperDir, dylib)) {
    return;
  }
  execFileSync(join(helperDir, "build.sh"), { stdio: "inherit" });
}

function isStale(helperDir: string, dylib: string): boolean {
  const source = join(helperDir, "IMKitHelper.m");
  return statSync(dylib).mtimeMs < statSync(source).mtimeMs;
}

function messagesHasHelper(dylib: string): boolean {
  const pid = messagesPid();
  if (pid === null) {
    return false;
  }
  const startedAt = Date.parse(processStart(pid));
  if (startedAt + PS_START_RESOLUTION_MS <= statSync(dylib).mtimeMs) {
    return false;
  }
  return loadedFiles(pid).includes(dylib);
}

function messagesPid(): string | null {
  const found = spawnSync("pgrep", ["-x", "Messages"], { encoding: "utf8" });
  if (found.status !== 0) {
    return null;
  }
  return found.stdout.trim().split("\n")[0];
}

function processStart(pid: string): string {
  return execFileSync("ps", ["-o", "lstart=", "-p", pid], { encoding: "utf8" }).trim();
}

function loadedFiles(pid: string): string {
  const listed = spawnSync("lsof", ["-p", pid, "-Fn"], { encoding: "utf8" });
  return listed.stdout;
}
