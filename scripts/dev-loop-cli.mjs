#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { runMetricsCli } from "./collect-metrics.mjs";
import { isDirectCliExecution, runInitCli } from "./init-project.mjs";
import { loadProjectPack, runPackCli, sanitizeSecretText } from "./pack-loader.mjs";
import { runPrePushCli } from "./pre-push-check.mjs";

const REPO_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const USAGE = [
  "Usage: dev-loop <command> [options]",
  "  init --host copilot|claude|gemini [--dir <path>] [--force]   Initialize a repository for dev-loop",
  "  metrics [--repo <owner/repo>] [--days <n>] [--format markdown|json]  Collect objective dev-loop metrics",
  "  pack <init|check|validate|lock|run-validators> [options]     Validate, lock, or run .dev-loop/pack.json",
  "  pre-push --route <feature|bug|refactor|trivial> [options]    Verify clean tree, budget, review cap, and Revert-to-Red",
  "  -h, --help      Show help",
  "  -v, --version   Show version",
].join("\n");

const DAY_MS = 86_400_000, strOpt = (v) => (typeof v === "string" ? v : null), METRICS_OPTS = { repo: { type: "string" }, days: { type: "string" }, "prs-file": { type: "string" }, checkout: { type: "string" }, "ledger-dir": { type: "string" }, "sessions-dir": { type: "string" }, from: { type: "string" }, to: { type: "string" }, "maturity-days": { type: "string" }, "target-ref": { type: "string" }, format: { type: "string" }, "forge-provider": { type: "string" } };
function runMetricsWithOptionalPack(mArgs, io) {
  const runner = io.metricsRunner ?? runMetricsCli, errOut = io.stderr ?? ((s) => console.error(s));
  let mv; if (mArgs.includes("-h") || mArgs.includes("--help")) return runner(mArgs, io);
  try { mv = parseArgs({ args: mArgs, options: METRICS_OPTS }).values; } catch { return runner(mArgs, io); }
  const repoRoot = resolve(io.cwd ?? process.cwd(), strOpt(mv.checkout) || "."); if (mv["prs-file"] !== undefined || mv["forge-provider"] !== undefined || !existsSync(repoRoot)) return runner(mArgs, io);
  let pack = null; try { pack = loadProjectPack({ repoRoot }); } catch (e) { errOut(`dev-loop metrics error: ${sanitizeSecretText(e.message, 400)}`); return e.exitCode ?? 2; }
  if (!pack?.resolvedForgeProvider || io.metricsRunner) return runner(pack?.resolvedForgeProvider ? [...mArgs, "--forge-provider", pack.resolvedForgeProvider] : mArgs, io);
  const fmt = strOpt(mv.format) ?? "markdown", daysRaw = strOpt(mv.days), matRaw = strOpt(mv["maturity-days"]) ?? "14", matDays = matRaw === "" ? NaN : Number(matRaw), nowMs = io.nowMs ?? Date.now();
  let fromIso = strOpt(mv.from), toIso = strOpt(mv.to);
  if ((fmt !== "markdown" && fmt !== "json") || !Number.isFinite(matDays) || matDays < 0 || (fromIso !== null && (!fromIso || !Number.isFinite(Date.parse(fromIso)))) || (toIso !== null && (!toIso || !Number.isFinite(Date.parse(toIso))))) return runner(mArgs, io);
  if (daysRaw !== null) {
    const anchor = toIso !== null ? Date.parse(toIso) : nowMs, days = daysRaw === "" ? NaN : Number(daysRaw), startMs = anchor - days * DAY_MS;
    if (fromIso !== null || !Number.isFinite(days) || days <= 0 || !Number.isFinite(anchor) || Math.abs(anchor) > 8.64e15 || !Number.isFinite(startMs) || Math.abs(startMs) > 8.64e15) return runner(mArgs, io);
    fromIso = new Date(startMs).toISOString(); if (toIso === null) toIso = new Date(anchor).toISOString();
  }
  if (fromIso && toIso && Date.parse(fromIso) > Date.parse(toIso)) return runner(mArgs, io);
  try {
    const cutoffMs = fromIso ? Date.parse(fromIso) - matDays * DAY_MS * 2 : NaN, fpArgs = ["--op", "merged-prs", "--repo", strOpt(mv.repo) ?? "", ...(fromIso ? ["--from", fromIso] : []), ...(toIso ? ["--to", toIso] : []), ...(Number.isFinite(cutoffMs) && Math.abs(cutoffMs) <= 8.64e15 ? ["--cutoff", new Date(cutoffMs).toISOString()] : [])];
    const isJs = /\.(?:mjs|cjs|js)$/i.test(pack.resolvedForgeProvider), env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k === "NODE_EXTRA_CA_CERTS" || !/^(?:NODE_|GIT_|LD_|DYLD_|BASH_FUNC_|BASH_ENV$|ENV$|SHELLOPTS$|BASHOPTS$|PS4$|ZDOTDIR$|PYTHON(?:STARTUP|PATH|INSPECT)$|RUBY(?:OPT|LIB)$|PERL(?:5OPT|5LIB|LIB)$)/i.test(k)));
    const raw = JSON.parse(execFileSync(isJs ? process.execPath : pack.resolvedForgeProvider, isJs ? [pack.resolvedForgeProvider, ...fpArgs] : fpArgs, { cwd: repoRoot, env, shell: false, timeout: io.forgeTimeoutMs ?? 30_000, killSignal: "SIGKILL", encoding: "utf8", maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] }));
    const prs = Array.isArray(raw) ? raw : Array.isArray(raw?.prs) ? raw.prs : null; if (!prs) throw new Error("forgeProvider must emit { prs: [...] } or [...]");
    const tmp = mkdtempSync(join(tmpdir(), "dev-loop-forge-")), prsPath = join(tmp, "prs.json");
    try { writeFileSync(prsPath, JSON.stringify({ prs, truncated: Boolean(!Array.isArray(raw) && (raw?.truncated || raw?.prsTruncated)) }), "utf8"); return runner([...mArgs, "--prs-file", prsPath], io); } finally { rmSync(tmp, { recursive: true, force: true }); }
  } catch (e) { errOut(`dev-loop metrics error: ${sanitizeSecretText(e.stderr ? String(e.stderr).trim() || e.message : e.message, 400)}`); return 1; }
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
  if (cmd === "pre-push") return runPrePushCli(argv.slice(1), io);
  if (cmd === "metrics") return runMetricsWithOptionalPack(argv.slice(1), io);
  stderr(`dev-loop error: unknown command "${cmd}". Expected "init", "metrics", "pack", or "pre-push".`);
  return 1;
}

if (isDirectCliExecution(import.meta.url, process.argv[1])) process.exitCode = runDevLoopCli();
