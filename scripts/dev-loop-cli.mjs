#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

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

const DAY_MS = 86_400_000, METRICS_OPTS = { repo: { type: "string" }, days: { type: "string" }, "prs-file": { type: "string" }, checkout: { type: "string" }, "ledger-dir": { type: "string" }, "sessions-dir": { type: "string" }, from: { type: "string" }, to: { type: "string" }, "maturity-days": { type: "string" }, "target-ref": { type: "string" }, format: { type: "string" }, "forge-provider": { type: "string" } };
const strOpt = (v) => (typeof v === "string" ? v : null);
function runMetricsWithOptionalPack(mArgs, io) {
  const runner = io.metricsRunner ?? runMetricsCli, errOut = io.stderr ?? ((s) => console.error(s));
  if (mArgs.includes("-h") || mArgs.includes("--help")) return runner(mArgs, io);
  const { values: mv } = parseArgs({ args: mArgs, options: METRICS_OPTS, strict: false, allowPositionals: true });
  if (mv["prs-file"] !== undefined || mv["forge-provider"] !== undefined) return runner(mArgs, io);
  const repoRoot = resolve(io.cwd ?? process.cwd(), strOpt(mv.checkout) || ".");
  let pack = null; try { pack = loadProjectPack({ repoRoot }); } catch (e) { errOut(`dev-loop metrics error: ${e.message}`); return e.exitCode ?? 2; }
  if (!pack?.resolvedForgeProvider) return runner(mArgs, io);
  let h = ""; if (!io.metricsRunner) runMetricsCli(["--help"], { stdout: (s) => { h += s; } });
  if (io.metricsRunner || h.includes("--forge-provider")) return runner([...mArgs, "--forge-provider", pack.resolvedForgeProvider], io);
  try {
    const daysRaw = strOpt(mv.days), matRaw = strOpt(mv["maturity-days"]) ?? "14", matDays = matRaw === "" ? NaN : Number(matRaw), nowMs = io.nowMs ?? Date.now();
    let fromIso = strOpt(mv.from) || null, toIso = strOpt(mv.to) || null;
    if (daysRaw !== null && mv.from === undefined) { const anchor = mv.to !== undefined ? Date.parse(toIso ?? "") : nowMs; if (daysRaw !== "" && Number.isFinite(Number(daysRaw)) && Number(daysRaw) > 0 && Number.isFinite(anchor)) { fromIso = new Date(anchor - Number(daysRaw) * DAY_MS).toISOString(); if (mv.to === undefined) toIso = new Date(anchor).toISOString(); } }
    const cutoffMs = fromIso && Number.isFinite(matDays) && matDays >= 0 ? Date.parse(fromIso) - matDays * DAY_MS * 2 : NaN;
    const fpArgs = ["--op", "merged-prs", "--repo", strOpt(mv.repo) ?? "", ...(fromIso ? ["--from", fromIso] : []), ...(toIso ? ["--to", toIso] : []), ...(Number.isFinite(cutoffMs) ? ["--cutoff", new Date(cutoffMs).toISOString()] : [])];
    const isJs = /\.(?:mjs|cjs|js)$/i.test(pack.resolvedForgeProvider), env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== "NODE_TEST_CONTEXT" && !k.startsWith("GIT_")));
    const raw = JSON.parse(execFileSync(isJs ? process.execPath : pack.resolvedForgeProvider, isJs ? [pack.resolvedForgeProvider, ...fpArgs] : fpArgs, { cwd: repoRoot, env, shell: false, timeout: io.forgeTimeoutMs ?? 30_000, killSignal: "SIGKILL", encoding: "utf8", maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] }));
    const prs = Array.isArray(raw) ? raw : Array.isArray(raw?.prs) ? raw.prs : null;
    if (!prs || raw?.truncated) throw new Error(!prs ? "forgeProvider must emit { prs: [...] } or [...]" : "forgeProvider returned truncated=true; narrow --days/--from");
    const tmp = mkdtempSync(join(tmpdir(), "dev-loop-forge-")), prsPath = join(tmp, "prs.json");
    try { writeFileSync(prsPath, JSON.stringify(prs), "utf8"); return runner([...mArgs, "--prs-file", prsPath], io); } finally { rmSync(tmp, { recursive: true, force: true }); }
  } catch (e) { errOut(`dev-loop metrics error: ${e.stderr ? String(e.stderr).trim() || e.message : e.message}`); return 1; }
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
