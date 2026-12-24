#!/usr/bin/env node
import { isDirectCli, runDiffMoveBudgetCli } from "../skills/dev-loop/scripts/diff-move-budget.mjs";
export * from "../skills/dev-loop/scripts/diff-move-budget.mjs";
if (isDirectCli(import.meta.url, process.argv[1])) process.exitCode = runDiffMoveBudgetCli();
