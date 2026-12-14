#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { runMetricsCli } from "./collect-metrics.mjs";
import { isDirectCliExecution, runInitCli } from "./init-project.mjs";
import { loadProjectPack, runPackCli } from "./pack-loader.mjs";

const REPO_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const USAGE = [
  "Usage: dev-loop <command> [options]",
  "  init --host copilot|claude|gemini [--dir <path>] [--force]   Initialize a repository for dev-loop",
  "  metrics [--repo <owner/repo>] [--days <n>] [--format markdown|json]  Collect objective dev-loop metrics",
  "  pack <init|check|validate|lock|run-validators> [options]     Validate, lock, or run .dev-loop/pack.json",
  "  -h, --help      Show help",
  "  -v, --version   Show version",
].join("\n");

const optVal = (args, f) => { const i = args.indexOf(f); return i >= 0 && i + 1 < args.length ? args[i + 1] : null; };
const hasFlag = (args, f) => args.some((a) => a === f || a.startsWith(`${f}=`));
function runMetricsWithOptionalPack(mArgs, io) {
  const runner = io.metricsRunner ?? runMetricsCli;
  if (["-h", "--help", "--prs-file", "--forge-provider"].some((f) => hasFlag(mArgs, f))) return runner(mArgs, io);
  const repoRoot = resolve(io.cwd ?? process.cwd(), optVal(mArgs, "--checkout") ?? ".");
  let pack = null; try { pack = loadProjectPack({ repoRoot }); } catch (e) { (io.stderr ?? console.error)(`dev-loop metrics error: ${e.message}`); return e.exitCode ?? 2; }
  if (!pack?.resolvedForgeProvider) return runner(mArgs, io);
  let h = ""; if (!io.metricsRunner) runMetricsCli(["--help"], { stdout: (s) => { h += s; } });
  if (io.metricsRunner || h.includes("--forge-provider")) return runner([...mArgs, "--forge-provider", pack.resolvedForgeProvider], io);
  const fpArgs = ["--op", "merged-prs", "--repo", optVal(mArgs, "--repo") ?? ""], isJs = /\.(?:mjs|cjs|js)$/i.test(pack.resolvedForgeProvider);
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== "NODE_TEST_CONTEXT" && !k.startsWith("GIT_")));
  const raw = JSON.parse(execFileSync(isJs ? process.execPath : pack.resolvedForgeProvider, isJs ? [pack.resolvedForgeProvider, ...fpArgs] : fpArgs, { cwd: repoRoot, env, shell: false, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));
  const tmp = mkdtempSync(join(tmpdir(), "dev-loop-forge-")), prsPath = join(tmp, "prs.json");
  try { writeFileSync(prsPath, JSON.stringify(Array.isArray(raw) ? raw : (raw?.prs ?? [])), "utf8"); return runner([...mArgs, "--prs-file", prsPath], io); } finally { rmSync(tmp, { recursive: true, force: true }); }
}

export function runDevLoopCli(argv = process.argv.slice(2), io = {}) {
  const stdout = io.stdout ?? ((line) => console.log(line));
  const stderr = io.stderr ?? ((line) => console.error(line));
  const cmd = argv[0];
  if (!cmd || cmd === "-h" || cmd === "--help") return (stdout(USAGE), 0);
  if (cmd === "-v" || cmd === "--version") {
    stdout(JSON.parse(readFileSync(join(REPO_ROOT, "plugin.json"), "utf8")).version);
    return 0;
  }
  if (cmd === "init") return runInitCli(argv.slice(1), io);
  if (cmd === "pack") return runPackCli(argv.slice(1), io);
  if (cmd === "metrics") return runMetricsWithOptionalPack(argv.slice(1), io);
  stderr(`dev-loop error: unknown command "${cmd}". Expected "init", "metrics", or "pack".`);
  return 1;
}

if (isDirectCliExecution(import.meta.url, process.argv[1])) process.exitCode = runDevLoopCli();
