#!/usr/bin/env node
import { isDirectCli, runPackCli } from "../skills/dev-loop/scripts/pack-loader.mjs";

export * from "../skills/dev-loop/scripts/pack-loader.mjs";

if (isDirectCli(import.meta.url)) {
  process.exit(runPackCli());
}
