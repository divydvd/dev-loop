#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { runMetricsCli } from "./collect-metrics.mjs";
import { isDirectCliExecution, runInitCli } from "./init-project.mjs";

const REPO_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const USAGE = [
  "Usage: dev-loop <command> [options]",
  "  init --host copilot|claude|gemini [--dir <path>] [--force]   Initialize a repository for dev-loop",
  "  metrics [--repo <owner/repo>] [--days <n>] [--format markdown|json] [-o|--output <path>]  Collect objective dev-loop metrics",
  "  -h, --help      Show help",
  "  -v, --version   Show version",
].join("\n");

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
  if (cmd === "metrics") return runMetricsCli(argv.slice(1), io);
  stderr(`dev-loop error: unknown command "${cmd}". Expected "init" or "metrics".`);
  return 1;
}

if (isDirectCliExecution(import.meta.url, process.argv[1])) process.exitCode = runDevLoopCli();
