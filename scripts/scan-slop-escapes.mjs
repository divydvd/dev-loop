#!/usr/bin/env node
import { isDirectCli, runScanSlopEscapesCli } from "../skills/dev-loop/scripts/scan-slop-escapes.mjs";
export * from "../skills/dev-loop/scripts/scan-slop-escapes.mjs";
if (isDirectCli(import.meta.url, process.argv[1])) process.exitCode = runScanSlopEscapesCli();
