#!/usr/bin/env node
import { isDirectCli } from "../skills/dev-loop/scripts/diff-move-budget.mjs";
import { runPrePushCli } from "../skills/dev-loop/scripts/pre-push-check.mjs";
export * from "../skills/dev-loop/scripts/pre-push-check.mjs";
if (isDirectCli(import.meta.url, process.argv[1])) process.exitCode = runPrePushCli();
