#!/usr/bin/env node
// Repo-root CLI and module re-export wrapper for skills/dev-loop/scripts/scan-slop-escapes.mjs.

import { isDirectCli, runScanSlopEscapesCli } from "../skills/dev-loop/scripts/scan-slop-escapes.mjs";

export {
  isDirectCli,
  isScannableCodeFile,
  runScanSlopEscapesCli,
  sanitizeSnippet,
  scanSlopEscapes,
} from "../skills/dev-loop/scripts/scan-slop-escapes.mjs";

if (isDirectCli(import.meta.url, process.argv[1])) {
  process.exitCode = runScanSlopEscapesCli();
}
