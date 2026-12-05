import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { checkRepo } from "./check.mjs";
import { runDevLoopCli } from "./dev-loop-cli.mjs";
import { initProject, runInitCli } from "./init-project.mjs";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FLOW_INDEX_TEMPLATE = readFileSync(
  join(REPO_ROOT, "skills/flow-docs/assets/flow-index.md"),
  "utf8",
);
const PROFILE_TEMPLATE = readFileSync(
  join(REPO_ROOT, "skills/dev-loop/assets/project-profile.md"),
  "utf8",
);

function withTempDir(prefix, fn) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function captureCli(argv, cwd = REPO_ROOT) {
  const out = [];
  const err = [];
  const code = runInitCli(argv, {
    cwd,
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
  });
  return { code, stdout: out.join("\n"), stderr: err.join("\n") };
}

test("init --host copilot creates .github/copilot/settings.json, docs/flows/INDEX.md, and AGENTS.md <= 5,500 UTF-8 bytes", () => {
  withTempDir("dev-loop-init-copilot-", (dir) => {
    const res = captureCli(["init", "--host", "copilot", "--dir", dir]);
    assert.equal(res.code, 0, res.stderr);

    const settings = JSON.parse(
      readFileSync(join(dir, ".github/copilot/settings.json"), "utf8"),
    );
    assert.equal(settings.enabledPlugins["superpowers@superpowers-marketplace"], true);
    assert.equal(settings.enabledPlugins["dev-loop@dev-loop"], true);
    assert.deepEqual(settings.extraKnownMarketplaces["superpowers-marketplace"], {
      source: { source: "github", repo: "obra/superpowers-marketplace" },
    });
    assert.deepEqual(settings.extraKnownMarketplaces["dev-loop"], {
      source: { source: "github", repo: "divydvd/dev-loop" },
    });
    assert.equal(existsSync(join(dir, ".claude/settings.json")), false);

    const flowIndex = readFileSync(join(dir, "docs/flows/INDEX.md"), "utf8");
    assert.equal(flowIndex, FLOW_INDEX_TEMPLATE);

    const agents = readFileSync(join(dir, "AGENTS.md"), "utf8");
    assert.equal(agents, PROFILE_TEMPLATE);
    assert.ok(Buffer.byteLength(agents, "utf8") <= 5_500);
  });
});

test("init --host claude creates .claude/settings.json and preserves existing settings keys and existing INDEX.md", () => {
  withTempDir("dev-loop-init-claude-", (dir) => {
    mkdirSync(join(dir, ".claude"), { recursive: true });
    writeFileSync(
      join(dir, ".claude/settings.json"),
      JSON.stringify(
        {
          permissions: { allow: ["Read"] },
          enabledPlugins: { "custom@acme": true, "dev-loop@dev-loop": false },
          extraKnownMarketplaces: {
            acme: { source: { source: "github", repo: "acme/plugins" } },
          },
        },
        null,
        2,
      ),
    );
    mkdirSync(join(dir, "docs/flows"), { recursive: true });
    writeFileSync(join(dir, "docs/flows/INDEX.md"), "# Custom Flow Index\n");

    const res = captureCli(["--host=claude", "--dir", dir]);
    assert.equal(res.code, 0, res.stderr);

    const settings = JSON.parse(readFileSync(join(dir, ".claude/settings.json"), "utf8"));
    assert.deepEqual(settings.permissions, { allow: ["Read"] });
    assert.equal(settings.enabledPlugins["custom@acme"], true);
    assert.equal(settings.enabledPlugins["superpowers@superpowers-marketplace"], true);
    assert.equal(settings.enabledPlugins["dev-loop@dev-loop"], true);
    assert.deepEqual(settings.extraKnownMarketplaces.acme, {
      source: { source: "github", repo: "acme/plugins" },
    });
    assert.deepEqual(settings.extraKnownMarketplaces["dev-loop"], {
      source: { source: "github", repo: "divydvd/dev-loop" },
    });
    assert.equal(existsSync(join(dir, ".github/copilot/settings.json")), false);

    assert.equal(
      readFileSync(join(dir, "docs/flows/INDEX.md"), "utf8"),
      "# Custom Flow Index\n",
    );
  });
});

test("init --host gemini leaves repository settings untouched and prints exact gemini extension commands", () => {
  withTempDir("dev-loop-init-gemini-", (dir) => {
    const res = captureCli(["init", "--host", "gemini", "--dir", dir]);
    assert.equal(res.code, 0, res.stderr);
    assert.equal(existsSync(join(dir, ".github")), false);
    assert.equal(existsSync(join(dir, ".claude")), false);
    assert.equal(existsSync(join(dir, "docs/flows/INDEX.md")), true);
    assert.equal(existsSync(join(dir, "AGENTS.md")), true);

    assert.match(res.stdout, /gemini extensions install https:\/\/github\.com\/obra\/superpowers/);
    assert.match(res.stdout, /gemini extensions install https:\/\/github\.com\/divydvd\/dev-loop/);
    assert.match(res.stdout, /gemini extensions enable superpowers/);
    assert.match(res.stdout, /gemini extensions enable dev-loop/);
  });
});

test("refuses to overwrite existing ## Dev-loop profile without --force and performs zero disk writes", () => {
  withTempDir("dev-loop-init-existing-profile-", (dir) => {
    const existingAgents = "# Repo\n\n## Dev-loop profile\nCustom rule.\n";
    writeFileSync(join(dir, "AGENTS.md"), existingAgents);

    const res = captureCli(["init", "--host", "copilot", "--dir", dir]);
    assert.equal(res.code, 1);
    assert.match(res.stderr, /--force/);
    assert.equal(readFileSync(join(dir, "AGENTS.md"), "utf8"), existingAgents);
    assert.equal(existsSync(join(dir, ".github")), false);
    assert.equal(existsSync(join(dir, "docs")), false);
  });
});

test("--force replaces only top-level ## Dev-loop profile section and overwrites docs/flows/INDEX.md", () => {
  withTempDir("dev-loop-init-force-", (dir) => {
    const existingAgents = [
      "# Acme App",
      "",
      "Intro paragraph.",
      "",
      "## Dev-loop profile",
      "### Commands",
      "Old commands.",
      "",
      "## Architecture Notes",
      "Keep these notes.",
      "",
    ].join("\n");
    writeFileSync(join(dir, "AGENTS.md"), existingAgents);
    mkdirSync(join(dir, "docs/flows"), { recursive: true });
    writeFileSync(join(dir, "docs/flows/INDEX.md"), "# Old Index\n");

    const res = captureCli(["init", "--host", "copilot", "--dir", dir, "--force"]);
    assert.equal(res.code, 0, res.stderr);

    const agents = readFileSync(join(dir, "AGENTS.md"), "utf8");
    assert.match(agents, /^# Acme App\n\nIntro paragraph\./);
    assert.doesNotMatch(agents, /Old commands\./);
    assert.match(agents, /## Dev-loop profile\n/);
    assert.match(agents, /## Architecture Notes\nKeep these notes\./);
    assert.ok(Buffer.byteLength(agents, "utf8") <= 5_500);
    assert.equal(
      readFileSync(join(dir, "docs/flows/INDEX.md"), "utf8"),
      FLOW_INDEX_TEMPLATE,
    );
  });
});

test("ignores ## Dev-loop profile inside fenced code blocks and HTML comments, strips template comments when needed for <= 5,500 UTF-8 bytes, and rejects oversized AGENTS.md cleanly", () => {
  withTempDir("dev-loop-init-utf8-budget-", (dir) => {
    const multiByteLine = "Note — arrow → café 🚀 ".repeat(25); // multi-byte UTF-8
    const preamble = [
      "# Existing Guide",
      "",
      "<!--",
      "## Dev-loop profile",
      "-->",
      "```markdown",
      "## Dev-loop profile",
      "```",
      multiByteLine,
      "",
    ].join("\n");
    writeFileSync(join(dir, "AGENTS.md"), preamble);

    const res = captureCli(["init", "--host", "copilot", "--dir", dir]);
    assert.equal(res.code, 0, res.stderr);

    const merged = readFileSync(join(dir, "AGENTS.md"), "utf8");
    assert.ok(
      Buffer.byteLength(merged, "utf8") <= 5_500,
      `expected <= 5500 UTF-8 bytes, got ${Buffer.byteLength(merged, "utf8")}`,
    );
    assert.ok(merged.startsWith("# Existing Guide\n"));
    assert.match(merged, /\n## Dev-loop profile\n/);
  });

  withTempDir("dev-loop-init-oversized-", (dir) => {
    const huge = `# Huge Repo\n\n${"x".repeat(3_000)}\n`;
    writeFileSync(join(dir, "AGENTS.md"), huge);

    const res = captureCli(["init", "--host", "copilot", "--dir", dir]);
    assert.equal(res.code, 1);
    assert.match(res.stderr, /5,?500|5\.5 KB/i);
    assert.equal(readFileSync(join(dir, "AGENTS.md"), "utf8"), huge);
    assert.equal(existsSync(join(dir, ".github")), false);
    assert.equal(existsSync(join(dir, "docs")), false);
  });
});

test("rejects invalid CLI flags, malformed settings.json, and symlink escapes without writing files", () => {
  withTempDir("dev-loop-init-errors-", (dir) => {
    assert.equal(captureCli(["--help"]).code, 0);
    assert.equal(captureCli(["init"]).code, 1);
    assert.equal(captureCli(["init", "--host", "cursor", "--dir", dir]).code, 1);
    assert.equal(captureCli(["init", "--host", "copilot", "--bogus", "--dir", dir]).code, 1);
    assert.equal(captureCli(["init", "extra", "--host", "copilot", "--dir", dir]).code, 1);
    assert.equal(existsSync(join(dir, "AGENTS.md")), false);

    mkdirSync(join(dir, ".github/copilot"), { recursive: true });
    writeFileSync(join(dir, ".github/copilot/settings.json"), "{bad json");
    const badJson = captureCli(["init", "--host", "copilot", "--dir", dir]);
    assert.equal(badJson.code, 1);
    assert.equal(readFileSync(join(dir, ".github/copilot/settings.json"), "utf8"), "{bad json");
    assert.equal(existsSync(join(dir, "AGENTS.md")), false);

    writeFileSync(join(dir, ".github/copilot/settings.json"), "[]");
    const arrayJson = captureCli(["init", "--host", "copilot", "--dir", dir]);
    assert.equal(arrayJson.code, 1);
    assert.equal(existsSync(join(dir, "AGENTS.md")), false);
  });

  withTempDir("dev-loop-init-inline-fence-", (dir) => {
    writeFileSync(
      join(dir, "AGENTS.md"),
      "# Project\n\n```inline code``` note before profile.\n\n## Dev-loop profile\n\nCustom profile.\n\n## Local notes\n\nKeep me.\n",
    );
    assert.equal(captureCli(["init", "--host", "gemini", "--dir", dir]).code, 1);

    writeFileSync(
      join(dir, "AGENTS.md"),
      "# Project\n\n## Dev-loop profile\n\n```inline code``` inside profile.\n\n## Local notes\n\nKeep me.\n",
    );
    assert.equal(captureCli(["init", "--host", "gemini", "--dir", dir, "--force"]).code, 0);
    assert.match(readFileSync(join(dir, "AGENTS.md"), "utf8"), /## Local notes\n\nKeep me\./);
  });

  if (process.platform !== "win32") {
    withTempDir("dev-loop-init-readonly-", (dir) => {
      const agentsPath = join(dir, "AGENTS.md");
      writeFileSync(agentsPath, "# Project\n");
      chmodSync(agentsPath, 0o444);
      try {
        assert.equal(captureCli(["init", "--host", "copilot", "--dir", dir]).code, 1);
        assert.equal(existsSync(join(dir, ".github/copilot/settings.json")), false);
        assert.equal(existsSync(join(dir, "docs/flows/INDEX.md")), false);
        assert.equal(readFileSync(agentsPath, "utf8"), "# Project\n");
      } finally {
        chmodSync(agentsPath, 0o644);
      }
    });
  }

  withTempDir("dev-loop-init-symlink-", (outer) => {
    const targetDir = join(outer, "repo");
    const symlinkedDir = join(outer, "repo-link");
    const outsideFile = join(outer, "outside-agents.md");
    mkdirSync(targetDir);
    symlinkSync(targetDir, symlinkedDir);
    assert.equal(captureCli(["init", "--host", "gemini", "--dir", symlinkedDir]).code, 0);
    rmSync(join(targetDir, "AGENTS.md"));
    rmSync(join(targetDir, "docs"), { recursive: true, force: true });

    writeFileSync(outsideFile, "DO NOT TOUCH\n");
    symlinkSync(outsideFile, join(targetDir, "AGENTS.md"));

    assert.throws(
      () => initProject({ host: "copilot", dir: targetDir, force: true }),
      /symlink/i,
    );
    assert.equal(readFileSync(outsideFile, "utf8"), "DO NOT TOUCH\n");
    assert.equal(existsSync(join(targetDir, ".github")), false);
  });
});

function sanitizedEnv(extra = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (k === "NODE_TEST_CONTEXT" || k === "NODE_OPTIONS" || k.startsWith("GIT_") || /^npm_config_/i.test(k)) continue;
    env[k] = v;
  }
  return { ...env, ...extra };
}

test("dev-loop-cli routes init, metrics, --help, --version, and rejects unknown subcommands", () => {
  withTempDir("dev-loop-router-", (dir) => {
    const out = [];
    const err = [];
    const io = {
      cwd: dir,
      stdout: (line) => out.push(line),
      stderr: (line) => err.push(line),
    };

    assert.equal(runDevLoopCli(["--help"], io), 0);
    assert.match(out.join("\n"), /init/);
    assert.match(out.join("\n"), /metrics/);

    out.length = 0;
    assert.equal(runDevLoopCli(["--version"], io), 0);
    const pluginVersion = JSON.parse(readFileSync(join(REPO_ROOT, "plugin.json"), "utf8")).version;
    assert.equal(out.join("\n").trim(), pluginVersion);

    out.length = 0;
    assert.equal(runDevLoopCli(["init", "--host", "copilot", "--dir", dir], io), 0);
    assert.equal(existsSync(join(dir, ".github/copilot/settings.json")), true);

    const prsPath = join(dir, "prs.json");
    writeFileSync(prsPath, "[]");
    out.length = 0;
    assert.equal(
      runDevLoopCli(
        [
          "metrics",
          "--repo",
          "org/app",
          "--prs-file",
          "prs.json",
          "--ledger-dir",
          "no-ledger",
          "--sessions-dir",
          "no-sessions",
          "--format",
          "json",
        ],
        io,
      ),
      0,
    );
    assert.equal(JSON.parse(out.join("\n")).mergedPrCount, 0);

    assert.equal(runDevLoopCli(["unknown-subcommand"], io), 1);
    assert.match(err.join("\n"), /unknown/i);
  });
});

test("symlinked .bin shims and real npx --yes file:<checkout> execute init and metrics end-to-end", () => {
  withTempDir("dev-loop-npx-", (dir) => {
    const binDir = join(dir, ".bin");
    mkdirSync(binDir);
    const devLoopShim = join(binDir, "dev-loop");
    const initShim = join(binDir, "dev-loop-init");
    const metricsShim = join(binDir, "dev-loop-metrics");
    symlinkSync(join(REPO_ROOT, "scripts/dev-loop-cli.mjs"), devLoopShim);
    symlinkSync(join(REPO_ROOT, "scripts/init-project.mjs"), initShim);
    symlinkSync(join(REPO_ROOT, "scripts/collect-metrics.mjs"), metricsShim);

    const routerShimOut = spawnSync(devLoopShim, ["--version"], {
      encoding: "utf8",
      env: sanitizedEnv(),
    });
    assert.equal(routerShimOut.status, 0, routerShimOut.stderr);

    const shimRepo = join(dir, "shim-repo");
    mkdirSync(shimRepo);
    const shimInit = spawnSync(initShim, ["--host", "claude", "--dir", shimRepo], {
      encoding: "utf8",
      env: sanitizedEnv(),
    });
    assert.equal(shimInit.status, 0, shimInit.stderr);
    assert.equal(existsSync(join(shimRepo, ".claude/settings.json")), true);

    const prsPath = join(dir, "prs.json");
    writeFileSync(prsPath, "[]");
    const shimMetrics = spawnSync(
      metricsShim,
      [
        "--repo",
        "org/app",
        "--prs-file",
        prsPath,
        "--ledger-dir",
        join(dir, "no-ledger"),
        "--sessions-dir",
        join(dir, "no-sessions"),
        "--format",
        "json",
      ],
      { encoding: "utf8", env: sanitizedEnv() },
    );
    assert.equal(shimMetrics.status, 0, shimMetrics.stderr);
    assert.equal(JSON.parse(shimMetrics.stdout).mergedPrCount, 0);

    const npxCache = join(dir, "npm-cache");
    const npxTarget = join(dir, "npx-target");
    mkdirSync(npxCache);
    mkdirSync(npxTarget);
    const npxCmd = process.platform === "win32" ? "npx.cmd" : "npx";
    const pkgSpec = `file:${REPO_ROOT}`;

    const npxInit = spawnSync(
      npxCmd,
      ["--yes", pkgSpec, "init", "--host", "copilot", "--dir", npxTarget],
      {
        cwd: npxTarget,
        encoding: "utf8",
        env: sanitizedEnv({ npm_config_cache: npxCache, NPM_CONFIG_CACHE: npxCache }),
      },
    );
    assert.equal(npxInit.status, 0, npxInit.stderr);
    assert.equal(existsSync(join(npxTarget, ".github/copilot/settings.json")), true);
    assert.equal(existsSync(join(npxTarget, "docs/flows/INDEX.md")), true);
    assert.ok(Buffer.byteLength(readFileSync(join(npxTarget, "AGENTS.md"), "utf8"), "utf8") <= 5_500);

    const npxMetrics = spawnSync(
      npxCmd,
      [
        "--yes",
        pkgSpec,
        "metrics",
        "--repo",
        "org/app",
        "--prs-file",
        prsPath,
        "--ledger-dir",
        join(dir, "no-ledger"),
        "--sessions-dir",
        join(dir, "no-sessions"),
        "--format",
        "json",
      ],
      {
        cwd: npxTarget,
        encoding: "utf8",
        env: sanitizedEnv({ npm_config_cache: npxCache, NPM_CONFIG_CACHE: npxCache }),
      },
    );
    assert.equal(npxMetrics.status, 0, npxMetrics.stderr);
    assert.equal(JSON.parse(npxMetrics.stdout).mergedPrCount, 0);
  });
});

test("checkRepo validates root package.json parity, zero dependencies, MIT license, private:false, and executable bin targets", () => {
  assert.deepEqual(checkRepo(REPO_ROOT), []);

  withTempDir("dev-loop-pkg-check-", (dir) => {
    const repoCopy = join(dir, "repo");
    mkdirSync(repoCopy);
    for (const rel of [
      "AGENTS.md",
      "CHANGELOG.md",
      "plugin.json",
      "package.json",
      "gemini-extension.json",
      "dev-loop-context.md",
      ".github",
      ".claude-plugin",
      "com.github.copilot",
      "hooks",
      "skills",
      "scripts",
      "tools",
    ]) {
      cpSync(join(REPO_ROOT, rel), join(repoCopy, rel), { recursive: true });
    }
    assert.deepEqual(checkRepo(repoCopy), []);

    const pkgPath = join(repoCopy, "package.json");
    const basePkg = JSON.parse(readFileSync(pkgPath, "utf8"));
    const expectFault = (patch, pattern) => {
      writeFileSync(pkgPath, `${JSON.stringify({ ...basePkg, ...patch }, null, 2)}\n`);
      const faults = checkRepo(repoCopy);
      assert.ok(
        faults.some((f) => pattern.test(f)),
        `expected fault matching ${pattern}, got: ${JSON.stringify(faults)}`,
      );
    };

    expectFault({ version: "9.9.9" }, /package\.json:.*version/);
    expectFault({ name: "wrong-name" }, /package\.json:.*name/);
    expectFault({ private: true }, /package\.json:.*private/);
    expectFault({ license: "Apache-2.0" }, /package\.json:.*license/);
    expectFault({ type: "commonjs" }, /package\.json:.*type/);
    expectFault({ dependencies: { chalk: "^5.0.0" } }, /package\.json:.*dependencies/);
    expectFault({ devDependencies: { vitest: "^1.0.0" } }, /package\.json:.*devDependencies/);
    expectFault({ bundleDependencies: ["chalk"] }, /package\.json:.*bundleDependencies/);
    expectFault({ scripts: { postinstall: "node evil.js" } }, /package\.json:.*install/);
    expectFault({ bin: { ...basePkg.bin, "dev-loop": "../escape.mjs" } }, /package\.json:.*bin/);
    expectFault(
      { bin: { ...basePkg.bin, "dev-loop": join(repoCopy, "scripts/dev-loop-cli.mjs") } },
      /package\.json:.*bin/,
    );

    writeFileSync(pkgPath, `${JSON.stringify(basePkg, null, 2)}\n`);
    if (process.platform !== "win32") {
      const cliTarget = join(repoCopy, "scripts/dev-loop-cli.mjs");
      chmodSync(cliTarget, 0o644);
      const faults = checkRepo(repoCopy);
      assert.ok(faults.some((f) => /executable/.test(f)), `expected executable fault, got ${faults}`);
      chmodSync(cliTarget, 0o755);
    }

    // Missing package.json when scripts/dev-loop-cli.mjs exists is caught; minimal synthetic fixtures without CLI pass
    rmSync(pkgPath);
    assert.ok(checkRepo(repoCopy).some((f) => /missing root package\.json/.test(f)));
    rmSync(join(repoCopy, "scripts/dev-loop-cli.mjs"));
    assert.deepEqual(checkRepo(repoCopy), []);
  });
});

