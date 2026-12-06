import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  closeSync,
  cpSync,
  existsSync,
  fchmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { checkRepo } from "./check.mjs";
import { runDevLoopCli } from "./dev-loop-cli.mjs";
import * as initProjectMod from "./init-project.mjs";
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

test("init --host all configures every host and reports the shared files once", () => {
  withTempDir("dev-loop-init-all-", (dir) => {
    const res = captureCli(["init", "--host", "all", "--dir", dir]);
    assert.equal(res.code, 0, res.stderr);

    for (const path of [".github/copilot/settings.json", ".claude/settings.json"]) {
      const settings = JSON.parse(readFileSync(join(dir, path), "utf8"));
      assert.equal(settings.enabledPlugins["superpowers@superpowers-marketplace"], true);
      assert.equal(settings.enabledPlugins["dev-loop@dev-loop"], true);
    }
    assert.match(res.stdout, /^copilot settings \(created\): /m);
    assert.match(res.stdout, /^claude settings \(created\): /m);
    assert.match(res.stdout, /gemini extensions enable dev-loop/);
    assert.equal(res.stdout.match(/^flow index /gm)?.length, 1);
    assert.equal(res.stdout.match(/^AGENTS\.md /gm)?.length, 1);
    assert.equal(readFileSync(join(dir, "docs/flows/INDEX.md"), "utf8"), FLOW_INDEX_TEMPLATE);
    assert.equal(readFileSync(join(dir, "AGENTS.md"), "utf8"), PROFILE_TEMPLATE);
  });
});

test("init --host copilot,claude configures only the requested hosts", () => {
  withTempDir("dev-loop-init-host-list-", (dir) => {
    const claudePath = join(dir, ".claude/settings.json");
    mkdirSync(dirname(claudePath));
    writeFileSync(claudePath, '{"permissions":{"allow":["Read"]}}\n');

    const res = captureCli(["init", "--host", "copilot,claude", "--dir", dir]);
    assert.equal(res.code, 0, res.stderr);
    assert.ok(existsSync(join(dir, ".github/copilot/settings.json")));
    const claudeSettings = JSON.parse(readFileSync(claudePath, "utf8"));
    assert.deepEqual(claudeSettings.permissions, { allow: ["Read"] });
    assert.equal(claudeSettings.enabledPlugins["dev-loop@dev-loop"], true);
    assert.match(res.stdout, /^claude settings \(merged\): /m);
    assert.doesNotMatch(res.stdout, /gemini extensions/);
  });
});

test("init trims and deduplicates hosts in first-seen order and writes each file once", () => {
  withTempDir("dev-loop-init-duplicate-hosts-", (dir) => {
    const destinations = [];
    const res = initProject({
      host: " claude, copilot ,claude, gemini,copilot ",
      dir,
      fsOps: {
        renameSync(from, to) {
          destinations.push(to);
          renameSync(from, to);
        },
      },
    });
    assert.deepEqual(res.hosts, ["claude", "copilot", "gemini"]);
    assert.deepEqual(res.settingsPaths, {
      claude: join(res.dir, ".claude/settings.json"),
      copilot: join(res.dir, ".github/copilot/settings.json"),
      gemini: null,
    });
    assert.deepEqual(res.actions.settings, { claude: "created", copilot: "created", gemini: "none" });
    assert.deepEqual(destinations, [
      res.settingsPaths.claude,
      res.settingsPaths.copilot,
      join(res.dir, "docs/flows/INDEX.md"),
      join(res.dir, "AGENTS.md"),
    ]);
  });
});

test("init rejects unknown and empty host tokens before writing any files", () => {
  withTempDir("dev-loop-init-invalid-hosts-", (dir) => {
    for (const [value, token] of [["copilot,cursor", "cursor"], ["copilot, ", ""], ["all,claude", "all"]]) {
      const res = captureCli(["init", "--host", value, "--dir", dir]);
      assert.equal(res.code, 1);
      assert.ok(res.stderr.includes(`--host ${JSON.stringify(token)}`), res.stderr);
      assert.match(res.stderr, /copilot, claude, gemini/);
      assert.deepEqual(readdirSync(dir), []);
    }
  });
});

test("init rolls back earlier host settings when a later host write fails", () => {
  withTempDir("dev-loop-init-host-rollback-", (dir) => {
    const settingsPath = join(dir, ".github/copilot/settings.json");
    const existingSettings = '{"custom":true}\n';
    mkdirSync(dirname(settingsPath), { recursive: true });
    writeFileSync(settingsPath, existingSettings);

    assert.throws(() => initProject({
      host: "copilot,claude",
      dir,
      fsOps: {
        renameSync(from, to) {
          if (to.endsWith(join(".claude", "settings.json"))) throw new Error("Claude settings rename failed");
          renameSync(from, to);
        },
      },
    }), /Claude settings rename failed/);
    assert.equal(readFileSync(settingsPath, "utf8"), existingSettings);
    assert.deepEqual(readdirSync(dirname(settingsPath)), ["settings.json"]);
    assert.deepEqual(readdirSync(dir), [".github"]);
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

    // Inline code containing `<!--` and ATX heading indentation / closing hashes
    writeFileSync(
      join(dir, "AGENTS.md"),
      [
        "# Project",
        "",
        "  ## Dev-loop profile ##",
        "",
        "Use `<!--` and `` `<!-- `` to start comments.",
        "",
        "  ## Local notes ##",
        "",
        "Keep indented trailing section.",
        "",
      ].join("\n"),
    );
    assert.equal(captureCli(["init", "--host", "gemini", "--dir", dir]).code, 1);
    assert.equal(captureCli(["init", "--host", "gemini", "--dir", dir, "--force"]).code, 0);
    const updatedAgents = readFileSync(join(dir, "AGENTS.md"), "utf8");
    assert.doesNotMatch(updatedAgents, /start comments/);
    assert.match(updatedAgents, /## Local notes ##\n\nKeep indented trailing section\./);

    // CommonMark block vs inline cases:
    // - paragraph lines starting with inline code (`npm test` # run, `x` ## Dev-loop profile) are NOT headings
    // - `## Dev-loop profile `v2`` is NOT `## Dev-loop profile`
    // - multi-line HTML block closing line `--> ## Note` is ignored
    // - mid-line or 4-space-indented `<!--` does NOT swallow later real `## Dev-loop profile`
    writeFileSync(
      join(dir, "AGENTS.md"),
      [
        "# Project",
        "",
        "`x` ## Dev-loop profile",
        "",
        "## Dev-loop profile `v2`",
        "Keep v2 section.",
        "",
      ].join("\n"),
    );
    assert.equal(captureCli(["init", "--host", "gemini", "--dir", dir]).code, 0);
    assert.match(readFileSync(join(dir, "AGENTS.md"), "utf8"), /## Dev-loop profile `v2`\nKeep v2 section\./);

    writeFileSync(
      join(dir, "AGENTS.md"),
      [
        "# Project",
        "",
        "Prose with unclosed <!-- token",
        "    <!-- 4-space code block",
        "",
        "## Dev-loop profile",
        "",
        "`npm test` # run fast check",
        "<!--",
        "comment body",
        "--> ## Not a heading",
        "Still inside profile.",
        "",
        "## Keep trailing",
        "Keep me.",
        "",
      ].join("\n"),
    );
    assert.equal(captureCli(["init", "--host", "gemini", "--dir", dir]).code, 1);
    assert.equal(captureCli(["init", "--host", "gemini", "--dir", dir, "--force"]).code, 0);
    const blockParsed = readFileSync(join(dir, "AGENTS.md"), "utf8");
    assert.doesNotMatch(blockParsed, /Still inside profile\./);
    assert.doesNotMatch(blockParsed, /Not a heading/);
    assert.match(blockParsed, /## Keep trailing\nKeep me\./);

    // List-contained and blockquote-contained fenced examples and headings must NOT be treated as top-level profiles
    const containerExamples = [
      "# Project",
      "",
      "- ```markdown",
      "  ## Dev-loop profile",
      "  ```",
      "- Example item",
      "  ## Dev-loop profile",
      "> ```markdown",
      "> ## Dev-loop profile",
      "> ```",
      "",
    ].join("\n");
    writeFileSync(join(dir, "AGENTS.md"), containerExamples);
    assert.equal(captureCli(["init", "--host", "gemini", "--dir", dir]).code, 0);
    const appendedAfterContainers = readFileSync(join(dir, "AGENTS.md"), "utf8");
    assert.ok(appendedAfterContainers.startsWith(containerExamples.trimEnd()));
    assert.equal(captureCli(["init", "--host", "gemini", "--dir", dir, "--force"]).code, 0);
    const forcedAfterContainers = readFileSync(join(dir, "AGENTS.md"), "utf8");
    assert.ok(forcedAfterContainers.startsWith(containerExamples.trimEnd()));

    // Blockquote lazy continuation starting with `2. ` must NOT open a false top-level list hiding 3-space headings
    writeFileSync(
      join(dir, "AGENTS.md"),
      [
        "# Project",
        "",
        "> Quote line",
        "2. Lazy continuation line",
        "",
        "   ## Dev-loop profile",
        "Custom profile.",
        "",
        "   ## Keep trailing",
        "Keep me after lazy quote.",
        "",
      ].join("\n"),
    );
    assert.equal(captureCli(["init", "--host", "gemini", "--dir", dir]).code, 1);
    assert.equal(captureCli(["init", "--host", "gemini", "--dir", dir, "--force"]).code, 0);
    const afterLazyQuote = readFileSync(join(dir, "AGENTS.md"), "utf8");
    assert.doesNotMatch(afterLazyQuote, /Custom profile\./);
    assert.match(afterLazyQuote, /## Keep trailing\nKeep me after lazy quote\./);

    // Long space-padded lines in AGENTS.md must be scanned in linear time without quadratic backtracking
    const paddedAgents = `# Project\n## ${"a"}${" ".repeat(100_000)}b\n${" ".repeat(100_000)}c\n`;
    writeFileSync(join(dir, "AGENTS.md"), paddedAgents);
    const t0 = performance.now();
    assert.throws(() => initProject({ host: "gemini", dir }), /5,?500|5\.5 KB/i);
    const elapsedMs = performance.now() - t0;
    assert.ok(elapsedMs < 500, `expected linear scan < 500ms on 100 KB space lines, took ${elapsedMs.toFixed(1)}ms`);
  });

  if (process.platform !== "win32") {
    withTempDir("dev-loop-init-perms-and-staging-", (outer) => {
      assert.equal("commitPlannedWrites" in initProjectMod, false);
      const dir = join(outer, "repo");
      const outside = join(outer, "outside.txt");
      mkdirSync(join(dir, ".claude"), { recursive: true });
      writeFileSync(outside, "PRIVATE OUTSIDE FILE\n");

      // Pre-existing symlink at staging path must be rejected without truncating outside target or deleting the symlink
      const stagingLink = join(dir, `.claude/settings.json.dev-loop-tmp-${process.pid}-collision`);
      symlinkSync(outside, stagingLink);
      assert.throws(() => initProject({ host: "claude", dir, fsOps: { nonce: () => "collision" } }), /EEXIST/);
      assert.equal(readFileSync(outside, "utf8"), "PRIVATE OUTSIDE FILE\n");
      assert.equal(lstatSync(stagingLink).isSymbolicLink(), true);
      assert.equal(existsSync(join(dir, ".claude/settings.json")), false);
      rmSync(stagingLink);

      // Existing 0600 permissions on settings.json and AGENTS.md must be preserved
      const settingsPath = join(dir, ".claude/settings.json");
      const agentsPath = join(dir, "AGENTS.md");
      writeFileSync(settingsPath, '{"privateToken":"secret"}\n', { mode: 0o600 });
      chmodSync(settingsPath, 0o600);
      writeFileSync(agentsPath, "# Repo\n\n## Dev-loop profile\nOld.\n", { mode: 0o600 });
      chmodSync(agentsPath, 0o600);
      assert.equal(captureCli(["init", "--host", "claude", "--dir", dir, "--force"]).code, 0);
      assert.equal(statSync(settingsPath).mode & 0o777, 0o600);
      assert.equal(statSync(agentsPath).mode & 0o777, 0o600);

      // Failed closeSync aborts before renameSync and cleans up staging file
      const savedAgents = readFileSync(agentsPath, "utf8");
      let renameCalledOnCloseErr = false;
      assert.throws(
        () =>
          initProject({
            host: "claude",
            dir,
            force: true,
            fsOps: {
              closeSync(fd) {
                closeSync(fd);
                throw Object.assign(new Error("EIO on close"), { code: "EIO" });
              },
              renameSync() {
                renameCalledOnCloseErr = true;
              },
            },
          }),
        /EIO/,
      );
      assert.equal(renameCalledOnCloseErr, false);
      assert.equal(
        readdirSync(join(dir, ".claude")).some((f) => f.includes(".dev-loop-")),
        false,
      );

      // Persistent ENOSPC during later staging write leaves earlier destinations untouched and cleans up all temp/backup files
      writeFileSync(settingsPath, '{"custom":1}\n', { mode: 0o600 });
      chmodSync(settingsPath, 0o600);
      const beforeRollbackSettings = readFileSync(settingsPath, "utf8");
      let enospcTriggered = false;
      assert.throws(
        () =>
          initProject({
            host: "claude",
            dir,
            force: true,
            fsOps: {
              writeFileSync(fd, data) {
                if (enospcTriggered) throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
                const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data));
                writeFileSync(fd, buf.subarray(0, 4));
                if (buf.toString("utf8").includes("## Dev-loop profile")) {
                  enospcTriggered = true;
                  throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
                }
                writeFileSync(fd, buf.subarray(4));
              },
            },
          }),
        /ENOSPC/,
      );
      assert.equal(readdirSync(dir).some((f) => f.includes(".dev-loop-")), false);
      assert.equal(readdirSync(join(dir, ".claude")).some((f) => f.includes(".dev-loop-")), false);
      assert.equal(readFileSync(settingsPath, "utf8"), beforeRollbackSettings);
      assert.equal(readFileSync(agentsPath, "utf8"), savedAgents);
      assert.equal(statSync(settingsPath).mode & 0o777, 0o600);

      // Failure during later renameSync restores earlier committed file from backup without calling writeFileSync
      let writesFinished = false;
      let writeDuringRollback = false;
      let commitRenames = 0;
      assert.throws(
        () =>
          initProject({
            host: "claude",
            dir,
            force: true,
            fsOps: {
              writeFileSync(fd, data) {
                if (writesFinished) {
                  writeDuringRollback = true;
                  throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
                }
                writeFileSync(fd, data);
              },
              renameSync(from, to) {
                writesFinished = true;
                commitRenames += 1;
                if (to.endsWith("/AGENTS.md")) throw Object.assign(new Error("EXDEV on agents rename"), { code: "EXDEV" });
                renameSync(from, to);
              },
            },
          }),
        /EXDEV on agents rename/,
      );
      assert.equal(writeDuringRollback, false);
      assert.ok(commitRenames >= 2);
      assert.equal(readFileSync(settingsPath, "utf8"), beforeRollbackSettings);
      assert.equal(statSync(settingsPath).mode & 0o777, 0o600);
      assert.equal(readdirSync(join(dir, ".claude")).some((f) => f.includes(".dev-loop-")), false);

      // If backup restoration itself fails, the rollback failure is surfaced and the backup copy is preserved on disk
      assert.throws(
        () =>
          initProject({
            host: "claude",
            dir,
            force: true,
            fsOps: {
              renameSync(from, to) {
                if (to.endsWith("/AGENTS.md")) throw new Error("agents rename boom");
                if (from.includes(".dev-loop-bak-")) throw new Error("restore boom");
                renameSync(from, to);
              },
            },
          }),
        /agents rename boom[\s\S]*rollback failed[\s\S]*\.dev-loop-bak-[\s\S]*restore boom/,
      );
      const preservedBackups = readdirSync(join(dir, ".claude")).filter((f) => f.includes(".dev-loop-bak-"));
      assert.equal(preservedBackups.length, 1, "failed-restore backup hard link must remain on disk");
      assert.equal(readFileSync(join(dir, ".claude", preservedBackups[0]), "utf8"), beforeRollbackSettings);
      renameSync(join(dir, ".claude", preservedBackups[0]), settingsPath);
    });
  }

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
    const npxArgs = ["--yes", "--package", `file:${REPO_ROOT}`, "dev-loop"];
    const npxOptions = {
      cwd: npxTarget,
      encoding: "utf8",
      env: sanitizedEnv({
        npm_config_cache: npxCache,
        NPM_CONFIG_CACHE: npxCache,
        npm_config_userconfig: join(dir, "user.npmrc"),
        npm_config_globalconfig: join(dir, "global.npmrc"),
      }),
    };

    assert.equal(existsSync(join(npxTarget, "node_modules")), false, "npx must install the package into an empty target");
    const npxInit = spawnSync(
      npxCmd,
      [...npxArgs, "init", "--host", "copilot", "--dir", npxTarget],
      npxOptions,
    );
    assert.equal(npxInit.status, 0, npxInit.stderr);
    assert.equal(existsSync(join(npxTarget, ".github/copilot/settings.json")), true);
    assert.equal(existsSync(join(npxTarget, "docs/flows/INDEX.md")), true);
    assert.ok(Buffer.byteLength(readFileSync(join(npxTarget, "AGENTS.md"), "utf8"), "utf8") <= 5_500);

    const npxMetrics = spawnSync(
      npxCmd,
      [
        ...npxArgs,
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
      npxOptions,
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

    // Verify 6-manifest license parity: setting all 5 host manifests to Apache-2.0 while package.json remains MIT must fault
    writeFileSync(pkgPath, `${JSON.stringify(basePkg, null, 2)}\n`);
    for (const relManifest of ["plugin.json", ".claude-plugin/plugin.json", "gemini-extension.json"]) {
      const p = join(repoCopy, relManifest);
      const data = JSON.parse(readFileSync(p, "utf8"));
      writeFileSync(p, `${JSON.stringify({ ...data, license: "Apache-2.0" }, null, 2)}\n`);
    }
    for (const relMarket of [".github/plugin/marketplace.json", ".claude-plugin/marketplace.json"]) {
      const p = join(repoCopy, relMarket);
      const data = JSON.parse(readFileSync(p, "utf8"));
      data.plugins[0].license = "Apache-2.0";
      writeFileSync(p, `${JSON.stringify(data, null, 2)}\n`);
    }
    const licenseParityFaults = checkRepo(repoCopy);
    assert.ok(
      licenseParityFaults.some((f) => /package\.json:.*license.*!==.*plugin\.json/i.test(f)),
      `expected package.json vs plugin.json license parity fault, got: ${JSON.stringify(licenseParityFaults)}`,
    );
    for (const rel of ["plugin.json", ".claude-plugin/plugin.json", "gemini-extension.json", ".github/plugin/marketplace.json", ".claude-plugin/marketplace.json"]) {
      cpSync(join(REPO_ROOT, rel), join(repoCopy, rel));
    }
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

