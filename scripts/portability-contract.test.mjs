import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import * as checkMod from "./check.mjs";

function sanitizedEnv(overrides = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (
      k === "NODE_TEST_CONTEXT" ||
      k.startsWith("GIT_") ||
      k.startsWith("COPILOT_") ||
      k.startsWith("ANTHROPIC_") ||
      k === "CLAUDECODE" ||
      k.startsWith("CLAUDE_") ||
      k.startsWith("GEMINI_")
    ) {
      continue;
    }
    env[k] = v;
  }
  return { ...env, ...overrides };
}

function claudeCliEnv(configDir, overrides = {}) {
  if (typeof configDir !== "string" || !configDir.trim()) {
    throw new Error("claudeCliEnv requires a non-empty temporary CLAUDE_CONFIG_DIR");
  }
  return sanitizedEnv({ ...overrides, CLAUDE_CONFIG_DIR: configDir });
}

function spawnAsync(cmd, args, options = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(cmd, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", rejectPromise);
    child.on("close", (status) => resolvePromise({ status, stdout, stderr }));
  });
}

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CORE_BODY = "# Dev-loop core rules\n\n1. Read `AGENTS.md`.\n";
const CORE_MDC = `---\ndescription: Core rules\nalwaysApply: true\n---\n${CORE_BODY}`;

function withFixtureRepo(fn) {
  const dir = mkdtempSync(join(tmpdir(), "dev-loop-portability-"));
  try {
    mkdirSync(join(dir, ".github/plugin"), { recursive: true });
    mkdirSync(join(dir, "com.github.copilot/rules"), { recursive: true });
    mkdirSync(join(dir, "skills/dev-loop/references/hosts"), { recursive: true });
    writeFileSync(
      join(dir, "plugin.json"),
      JSON.stringify({
        $schema: "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
        name: "dev-loop",
        version: "0.5.13",
      }),
    );
    writeFileSync(
      join(dir, ".github/plugin/marketplace.json"),
      JSON.stringify({
        name: "dev-loop",
        metadata: { version: "0.5.13" },
        plugins: [{ name: "dev-loop", version: "0.5.13" }],
      }),
    );
    writeFileSync(join(dir, "CHANGELOG.md"), "# Changelog\n\n## 0.5.13 (2026-11-14)\n- Entry.\n");
    writeFileSync(join(dir, "AGENTS.md"), "# Profile\n");
    writeFileSync(join(dir, "com.github.copilot/rules/core.mdc"), CORE_MDC);
    writeFileSync(
      join(dir, "skills/dev-loop/SKILL.md"),
      "---\nname: dev-loop\ndescription: Use first for each change.\n---\nRead `references/hosts/README.md`.\n",
    );
    writeFileSync(
      join(dir, "skills/dev-loop/references/hosts/README.md"),
      "# Hosts\nSee `references/hosts/copilot.md`, `references/hosts/claude.md`, and `references/hosts/gemini.md`.\n",
    );
    writeFileSync(join(dir, "skills/dev-loop/references/hosts/copilot.md"), "# Copilot\n");
    writeFileSync(join(dir, "skills/dev-loop/references/hosts/claude.md"), "# Claude\n");
    writeFileSync(join(dir, "skills/dev-loop/references/hosts/gemini.md"), "# Gemini\n");
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("T-M1-1: checkRepo validates nested skill reference links and rejects path traversal escapes", () => {
  assert.equal(typeof checkMod.checkRepo, "function", "check.mjs must export checkRepo");
  assert.equal(typeof checkMod.stripFrontmatter, "function", "check.mjs must export stripFrontmatter");
  assert.equal(checkMod.stripFrontmatter(CORE_MDC), CORE_BODY);

  withFixtureRepo((dir) => {
    assert.deepEqual(checkMod.checkRepo(dir), []);

    writeFileSync(
      join(dir, "skills/dev-loop/references/hosts/README.md"),
      "Broken `references/hosts/missing.md` link.\n",
    );
    const missingFaults = checkMod.checkRepo(dir);
    assert.ok(
      missingFaults.some((f) => f.includes("skills/dev-loop/references/hosts/README.md") && f.includes("references/hosts/missing.md")),
      `expected missing nested link fault, got: ${missingFaults.join("; ")}`,
    );

    writeFileSync(join(dir, "outside.md"), "# Outside\n");
    writeFileSync(
      join(dir, "skills/dev-loop/references/hosts/README.md"),
      "Escaping `references/../../../outside.md` link.\n",
    );
    const escapeFaults = checkMod.checkRepo(dir);
    assert.ok(
      escapeFaults.some((f) => f.includes("outside.md")),
      `expected path traversal fault even when target exists outside skill dir, got: ${escapeFaults.join("; ")}`,
    );

    // Symlink escape inside references/ pointing outside skill dir
    symlinkSync(join(dir, "outside.md"), join(dir, "skills/dev-loop/references/hosts/symlink-escape.md"));
    writeFileSync(
      join(dir, "skills/dev-loop/references/hosts/README.md"),
      "Symlink `references/hosts/symlink-escape.md` link.\n",
    );
    assert.ok(
      checkMod.checkRepo(dir).some((f) => f.includes("symlink-escape.md")),
      "expected symlink escape outside skill dir to fail",
    );
    unlinkSync(join(dir, "skills/dev-loop/references/hosts/symlink-escape.md"));

    // Directory target instead of file
    writeFileSync(
      join(dir, "skills/dev-loop/references/hosts/README.md"),
      "Directory `references/hosts` link.\n",
    );
    assert.ok(
      checkMod.checkRepo(dir).some((f) => f.includes("references/hosts")),
      "expected directory link target to fail",
    );
    writeFileSync(join(dir, "skills/dev-loop/references/hosts/README.md"), "# Hosts\nSee `references/hosts/copilot.md`.\n");

    // Broken link inside skills/*/assets/*.md
    mkdirSync(join(dir, "skills/dev-loop/assets"), { recursive: true });
    writeFileSync(join(dir, "skills/dev-loop/assets/template.md"), "Missing `references/nope.md`.\n");
    assert.ok(
      checkMod.checkRepo(dir).some((f) => f.includes("skills/dev-loop/assets/template.md") && f.includes("references/nope.md")),
      "expected broken link inside skills/*/assets/*.md to fail",
    );
  });
});

test("T-M1-2: checkRepo enforces multi-host manifest sync, dev-loop-context.md byte sync, COPILOT_CLI hook guard, and 15 KB startup budget", () => {
  assert.equal(typeof checkMod.checkRepo, "function", "check.mjs must export checkRepo");

  withFixtureRepo((dir) => {
    mkdirSync(join(dir, ".claude-plugin"), { recursive: true });
    mkdirSync(join(dir, ".codex-plugin"), { recursive: true });
    mkdirSync(join(dir, "hooks"), { recursive: true });

    writeFileSync(join(dir, ".claude-plugin/plugin.json"), JSON.stringify({ name: "dev-loop", version: "0.5.13" }));
    writeFileSync(join(dir, ".codex-plugin/plugin.json"), JSON.stringify({ name: "dev-loop", version: "0.5.13" }));
    writeFileSync(
      join(dir, "gemini-extension.json"),
      JSON.stringify({ name: "dev-loop", version: "0.5.13", contextFileName: "dev-loop-context.md" }),
    );
    writeFileSync(join(dir, "dev-loop-context.md"), CORE_BODY);
    writeFileSync(
      join(dir, "hooks/hooks.json"),
      JSON.stringify({
        hooks: {
          SessionStart: [
            {
              matcher: "startup|clear|compact",
              hooks: [{ type: "command", command: "${CLAUDE_PLUGIN_ROOT}/hooks/session-start" }],
            },
          ],
        },
      }),
    );
    writeFileSync(
      join(dir, "hooks/session-start"),
      '#!/usr/bin/env bash\nif [ -n "${COPILOT_CLI:-}" ] || [ -n "${GEMINI_PROJECT_DIR:-}" ]; then printf "{}\\n"; exit 0; fi\nprintf \'{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"core"}}\\n\'\n',
    );
    chmodSync(join(dir, "hooks/session-start"), 0o755);

    assert.deepEqual(checkMod.checkRepo(dir), []);

    // 1. Version mismatch across host manifests
    writeFileSync(join(dir, ".claude-plugin/plugin.json"), JSON.stringify({ name: "dev-loop", version: "0.5.12" }));
    assert.ok(checkMod.checkRepo(dir).some((f) => f.includes(".claude-plugin/plugin.json") && f.includes("version")));
    writeFileSync(join(dir, ".claude-plugin/plugin.json"), JSON.stringify({ name: "dev-loop", version: "0.5.13" }));

    // 2. Missing contextFileName or drifted dev-loop-context.md
    writeFileSync(join(dir, "gemini-extension.json"), JSON.stringify({ name: "dev-loop", version: "0.5.13" }));
    assert.ok(checkMod.checkRepo(dir).some((f) => f.includes("gemini-extension.json") && f.includes("contextFileName")));
    writeFileSync(
      join(dir, "gemini-extension.json"),
      JSON.stringify({ name: "dev-loop", version: "0.5.13", contextFileName: "dev-loop-context.md" }),
    );
    writeFileSync(join(dir, "dev-loop-context.md"), `${CORE_BODY}extra drifted line\n`);
    assert.ok(checkMod.checkRepo(dir).some((f) => f.includes("dev-loop-context.md")));
    writeFileSync(join(dir, "dev-loop-context.md"), CORE_BODY);

    // 3. Unguarded hooks/session-start under COPILOT_CLI=1 (nested, top-level additionalContext, systemMessage, non-executable, orphan, custom script)
    writeFileSync(
      join(dir, "hooks/session-start"),
      '#!/usr/bin/env bash\nprintf \'{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"duplicate core"}}\\n\'\n',
    );
    chmodSync(join(dir, "hooks/session-start"), 0o755);
    assert.ok(checkMod.checkRepo(dir).some((f) => f.includes("COPILOT_CLI")));

    writeFileSync(
      join(dir, "hooks/session-start"),
      '#!/usr/bin/env bash\nprintf \'{"additionalContext":"top-level dup"}\\n\'\n',
    );
    chmodSync(join(dir, "hooks/session-start"), 0o755);
    assert.ok(checkMod.checkRepo(dir).some((f) => f.includes("COPILOT_CLI")), "top-level additionalContext must fail under COPILOT_CLI=1");

    writeFileSync(
      join(dir, "hooks/session-start"),
      '#!/usr/bin/env bash\nprintf \'{"systemMessage":"top-level msg"}\\n\'\n',
    );
    chmodSync(join(dir, "hooks/session-start"), 0o755);
    assert.ok(checkMod.checkRepo(dir).some((f) => f.includes("COPILOT_CLI")), "systemMessage must fail under COPILOT_CLI=1");

    writeFileSync(
      join(dir, "hooks/session-start"),
      '#!/usr/bin/env bash\nif [ -n "${COPILOT_CLI:-}" ] || [ -n "${GEMINI_PROJECT_DIR:-}" ]; then printf "{}\\n"; exit 0; fi\nprintf \'{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"core"}}\\n\'\n',
    );
    chmodSync(join(dir, "hooks/session-start"), 0o644);
    assert.ok(checkMod.checkRepo(dir).some((f) => f.includes("executable")), "non-executable hook script must fail");
    chmodSync(join(dir, "hooks/session-start"), 0o755);

    // Custom hook script path in hooks.json
    writeFileSync(
      join(dir, "hooks/custom-start.sh"),
      '#!/usr/bin/env bash\nprintf \'{"additionalContext":"custom dup"}\\n\'\n',
    );
    chmodSync(join(dir, "hooks/custom-start.sh"), 0o755);
    writeFileSync(
      join(dir, "hooks/hooks.json"),
      JSON.stringify({
        hooks: {
          SessionStart: [{ matcher: "startup", hooks: [{ type: "command", command: "${CLAUDE_PLUGIN_ROOT}/hooks/custom-start.sh" }] }],
        },
      }),
    );
    assert.ok(checkMod.checkRepo(dir).some((f) => f.includes("custom-start.sh") && f.includes("COPILOT_CLI")), "custom SessionStart script must also obey COPILOT_CLI=1");
    unlinkSync(join(dir, "hooks/custom-start.sh"));

    // Escaping symlink at hooks/session-start when hooks.json does not reference it
    unlinkSync(join(dir, "hooks/session-start"));
    symlinkSync("/bin/echo", join(dir, "hooks/session-start"));
    writeFileSync(join(dir, "hooks/hooks.json"), JSON.stringify({ hooks: {} }));
    assert.ok(
      checkMod.checkRepo(dir).some((f) => f.includes("hooks/session-start") && f.includes("escapes")),
      "symlinked hooks/session-start escaping root must fail containment",
    );
    unlinkSync(join(dir, "hooks/session-start"));

    // Non-Copilot SessionStart exit 1, non-object JSON, and oversized systemMessage
    writeFileSync(
      join(dir, "hooks/hooks.json"),
      JSON.stringify({
        hooks: {
          SessionStart: [{ matcher: "startup|clear|compact", hooks: [{ type: "command", command: "${CLAUDE_PLUGIN_ROOT}/hooks/session-start" }] }],
        },
      }),
    );
    writeFileSync(
      join(dir, "hooks/session-start"),
      '#!/usr/bin/env bash\nif [ -n "${COPILOT_CLI:-}" ] || [ -n "${GEMINI_PROJECT_DIR:-}" ]; then printf "{}\\n"; exit 0; fi\nexit 1\n',
    );
    chmodSync(join(dir, "hooks/session-start"), 0o755);
    assert.ok(
      checkMod.checkRepo(dir).some((f) => f.includes("hooks/session-start")),
      "SessionStart exiting 1 when COPILOT_CLI is unset must fail",
    );

    writeFileSync(
      join(dir, "hooks/session-start"),
      '#!/usr/bin/env bash\nif [ -n "${COPILOT_CLI:-}" ] || [ -n "${GEMINI_PROJECT_DIR:-}" ]; then printf "{}\\n"; exit 0; fi\nprintf \'["not-an-object"]\\n\'\n',
    );
    chmodSync(join(dir, "hooks/session-start"), 0o755);
    assert.ok(
      checkMod.checkRepo(dir).some((f) => f.includes("hooks/session-start")),
      "SessionStart emitting JSON array when COPILOT_CLI is unset must fail",
    );

    writeFileSync(
      join(dir, "hooks/session-start"),
      `#!/usr/bin/env bash\nif [ -n "\${COPILOT_CLI:-}" ] || [ -n "\${GEMINI_PROJECT_DIR:-}" ]; then printf "{}\\n"; exit 0; fi\nprintf '{"systemMessage":"${"s".repeat(15_001)}"}\\n'\n`,
    );
    chmodSync(join(dir, "hooks/session-start"), 0o755);
    assert.ok(
      checkMod.checkRepo(dir).some((f) => f.includes("15000") || f.includes("15 KB")),
      "SessionStart oversized systemMessage when COPILOT_CLI is unset must fail 15 KB budget",
    );

    // Polyglot wrapper command ("${CLAUDE_PLUGIN_ROOT}/hooks/run-hook.cmd" session-start)
    writeFileSync(
      join(dir, "hooks/run-hook.cmd"),
      ': << \'CMDBLOCK\'\nexit /b 0\nCMDBLOCK\nSCRIPT_DIR="$(cd "${0%[/\\\\]*}" && pwd)"\nSCRIPT_NAME="$1"\nshift\nexec "${BASH:-bash}" "${SCRIPT_DIR}/${SCRIPT_NAME}" "$@"\n',
    );
    chmodSync(join(dir, "hooks/run-hook.cmd"), 0o755);
    writeFileSync(
      join(dir, "hooks/session-start"),
      '#!/usr/bin/env bash\nif [ -n "${COPILOT_CLI:-}" ] || [ -n "${GEMINI_PROJECT_DIR:-}" ]; then printf "{}\\n"; exit 0; fi\nprintf \'{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"ok"}}\\n\'\n',
    );
    chmodSync(join(dir, "hooks/session-start"), 0o755);
    writeFileSync(
      join(dir, "hooks/hooks.json"),
      JSON.stringify({
        hooks: {
          SessionStart: [
            {
              matcher: "startup|clear|compact",
              hooks: [{ type: "command", command: '"${CLAUDE_PLUGIN_ROOT}/hooks/run-hook.cmd" session-start', shell: "bash" }],
            },
          ],
        },
      }),
    );
    assert.deepEqual(checkMod.checkRepo(dir), [], "guarded polyglot run-hook.cmd session-start must pass");
    unlinkSync(join(dir, "hooks/run-hook.cmd"));

    // Compound shell operators in SessionStart command must be rejected (preventing unvalidated second commands)
    writeFileSync(join(dir, "hooks/safe.sh"), '#!/usr/bin/env bash\nprintf "{}\\n"\n');
    writeFileSync(join(dir, "hooks/dup.sh"), '#!/usr/bin/env bash\nprintf \'{"additionalContext":"dup"}\\n\'\n');
    chmodSync(join(dir, "hooks/safe.sh"), 0o755);
    chmodSync(join(dir, "hooks/dup.sh"), 0o755);
    writeFileSync(
      join(dir, "hooks/hooks.json"),
      JSON.stringify({
        hooks: {
          SessionStart: [
            {
              matcher: "startup",
              hooks: [{ type: "command", command: '"${CLAUDE_PLUGIN_ROOT}/hooks/safe.sh" && "${CLAUDE_PLUGIN_ROOT}/hooks/dup.sh"' }],
            },
          ],
        },
      }),
    );
    assert.ok(
      checkMod.checkRepo(dir).some((f) => f.includes("hooks/hooks.json") && f.includes("unsupported")),
      "compound shell operators in SessionStart command must fail validation",
    );
    writeFileSync(
      join(dir, "hooks/hooks.json"),
      JSON.stringify({
        hooks: {
          SessionStart: [
            {
              matcher: "startup",
              hooks: [{ type: "command", command: '"${CLAUDE_PLUGIN_ROOT}/hooks/safe.sh"\n./hooks/dup.sh' }],
            },
          ],
        },
      }),
    );
    assert.ok(
      checkMod.checkRepo(dir).some((f) => f.includes("hooks/hooks.json") && f.includes("unsupported")),
      "newline command separator in SessionStart command must fail validation",
    );
    unlinkSync(join(dir, "hooks/safe.sh"));
    unlinkSync(join(dir, "hooks/dup.sh"));

    // Mutually exclusive SessionStart matchers (8,000 bytes startup + 8,000 bytes compact) pass, while overlapping matchers fail
    writeFileSync(
      join(dir, "hooks/startup-only.sh"),
      `#!/usr/bin/env bash\nif [ -n "\${COPILOT_CLI:-}" ] || [ -n "\${GEMINI_PROJECT_DIR:-}" ]; then printf "{}\\n"; exit 0; fi\nprintf '{"additionalContext":"${"a".repeat(8_000)}"}\\n'\n`,
    );
    writeFileSync(
      join(dir, "hooks/compact-only.sh"),
      `#!/usr/bin/env bash\nif [ -n "\${COPILOT_CLI:-}" ] || [ -n "\${GEMINI_PROJECT_DIR:-}" ]; then printf "{}\\n"; exit 0; fi\nprintf '{"additionalContext":"${"b".repeat(8_000)}"}\\n'\n`,
    );
    chmodSync(join(dir, "hooks/startup-only.sh"), 0o755);
    chmodSync(join(dir, "hooks/compact-only.sh"), 0o755);
    unlinkSync(join(dir, "hooks/session-start"));
    writeFileSync(
      join(dir, "hooks/hooks.json"),
      JSON.stringify({
        hooks: {
          SessionStart: [
            { matcher: "startup", hooks: [{ type: "command", command: "${CLAUDE_PLUGIN_ROOT}/hooks/startup-only.sh" }] },
            { matcher: "compact", hooks: [{ type: "command", command: "${CLAUDE_PLUGIN_ROOT}/hooks/compact-only.sh" }] },
          ],
        },
      }),
    );
    assert.deepEqual(checkMod.checkRepo(dir), [], "mutually exclusive startup and compact hooks under 15 KB each must pass");

    writeFileSync(
      join(dir, "hooks/hooks.json"),
      JSON.stringify({
        hooks: {
          SessionStart: [
            { matcher: "startup", hooks: [{ type: "command", command: "${CLAUDE_PLUGIN_ROOT}/hooks/startup-only.sh" }] },
            { matcher: "startup|compact", hooks: [{ type: "command", command: "${CLAUDE_PLUGIN_ROOT}/hooks/compact-only.sh" }] },
          ],
        },
      }),
    );
    assert.ok(
      checkMod.checkRepo(dir).some((f) => f.includes("15000") || f.includes("15 KB")),
      "overlapping startup matchers exceeding 15 KB together must fail",
    );
    writeFileSync(
      join(dir, "hooks/hooks.json"),
      JSON.stringify({
        hooks: {
          SessionStart: [
            { matcher: "^(foo|bar)$", hooks: [{ type: "command", command: "${CLAUDE_PLUGIN_ROOT}/hooks/startup-only.sh" }] },
            { matcher: "^(foo|baz)$", hooks: [{ type: "command", command: "${CLAUDE_PLUGIN_ROOT}/hooks/compact-only.sh" }] },
          ],
        },
      }),
    );
    assert.ok(
      checkMod.checkRepo(dir).some((f) => f.includes("15000") || f.includes("15 KB")),
      "overlapping grouped custom matchers exceeding 15 KB together must fail",
    );
    writeFileSync(
      join(dir, "hooks/hooks.json"),
      JSON.stringify({
        hooks: {
          SessionStart: [
            { matcher: "cust[12]", hooks: [{ type: "command", command: "${CLAUDE_PLUGIN_ROOT}/hooks/startup-only.sh" }] },
            { matcher: "cust[13]", hooks: [{ type: "command", command: "${CLAUDE_PLUGIN_ROOT}/hooks/compact-only.sh" }] },
          ],
        },
      }),
    );
    assert.ok(
      checkMod.checkRepo(dir).some((f) => f.includes("15000") || f.includes("15 KB")),
      "non-literal regex matchers exceeding 15 KB together must fail conservatively",
    );
    unlinkSync(join(dir, "hooks/startup-only.sh"));
    unlinkSync(join(dir, "hooks/compact-only.sh"));
    writeFileSync(
      join(dir, "hooks/session-start"),
      '#!/usr/bin/env bash\nif [ -n "${COPILOT_CLI:-}" ] || [ -n "${GEMINI_PROJECT_DIR:-}" ]; then printf "{}\\n"; exit 0; fi\nprintf \'{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"ok"}}\\n\'\n',
    );
    chmodSync(join(dir, "hooks/session-start"), 0o755);

    // Orphan hooks/session-start without hooks/hooks.json
    unlinkSync(join(dir, "hooks/hooks.json"));
    assert.ok(checkMod.checkRepo(dir).some((f) => f.includes("hooks/hooks.json")), "orphan hooks/session-start without hooks/hooks.json must fail");
    writeFileSync(
      join(dir, "hooks/hooks.json"),
      JSON.stringify({
        hooks: {
          SessionStart: [{ matcher: "startup|clear|compact", hooks: [{ type: "command", command: "${CLAUDE_PLUGIN_ROOT}/hooks/session-start" }] }],
        },
      }),
    );

    // Non-object JSON in manifests or hooks.json
    writeFileSync(join(dir, ".claude-plugin/plugin.json"), "null\n");
    assert.ok(checkMod.checkRepo(dir).some((f) => f.includes(".claude-plugin/plugin.json")), "JSON null manifest must fail");
    writeFileSync(join(dir, ".claude-plugin/plugin.json"), JSON.stringify({ name: "dev-loop", version: "0.5.13" }));

    // Missing core.mdc even if another .mdc exists
    writeFileSync(join(dir, "com.github.copilot/rules/extra.mdc"), CORE_MDC);
    unlinkSync(join(dir, "com.github.copilot/rules/core.mdc"));
    assert.ok(checkMod.checkRepo(dir).some((f) => f.includes("com.github.copilot/rules/core.mdc")), "missing core.mdc must fail");
    unlinkSync(join(dir, "com.github.copilot/rules/extra.mdc"));
    writeFileSync(join(dir, "com.github.copilot/rules/core.mdc"), CORE_MDC);

    // 4. Exact 15,000-byte (PASS) vs 15,001-byte (FAIL) UTF-8 boundary (including multi-byte characters) and Claude hook startup budget
    unlinkSync(join(dir, "gemini-extension.json"));
    unlinkSync(join(dir, "dev-loop-context.md"));
    const coreMdcBytes = Buffer.byteLength(CORE_MDC, "utf8");
    const prefix = "# Profile\n";
    const remainingEven = 15_000 - coreMdcBytes - Buffer.byteLength(prefix, "utf8");
    const multiByteBody = `${"é".repeat(Math.floor(remainingEven / 2))}${"x".repeat(remainingEven % 2)}`;
    writeFileSync(join(dir, "AGENTS.md"), `${prefix}${multiByteBody}`);
    assert.equal(Buffer.byteLength(readFileSync(join(dir, "AGENTS.md"), "utf8"), "utf8") + coreMdcBytes, 15_000);
    assert.deepEqual(checkMod.checkRepo(dir), []);

    writeFileSync(join(dir, "AGENTS.md"), `${prefix}${multiByteBody}z`);
    assert.ok(checkMod.checkRepo(dir).some((f) => f.includes("15000") || f.includes("15 KB")), "15,001 UTF-8 bytes must fail");

    // Claude SessionStart additionalContext exceeding 15,000 bytes with AGENTS.md
    writeFileSync(join(dir, "AGENTS.md"), `# Profile\n${"x".repeat(14_995)}\n`);
    writeFileSync(
      join(dir, "com.github.copilot/rules/core.mdc"),
      "---\ndescription: tiny\nalwaysApply: true\n---\n# Tiny\n",
    );
    writeFileSync(
      join(dir, "hooks/session-start"),
      `#!/usr/bin/env bash\nif [ -n "\${COPILOT_CLI:-}" ] || [ -n "\${GEMINI_PROJECT_DIR:-}" ]; then printf "{}\\n"; exit 0; fi\nprintf '{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"${"y".repeat(200)}"}}\\n'\n`,
    );
    chmodSync(join(dir, "hooks/session-start"), 0o755);
    assert.ok(checkMod.checkRepo(dir).some((f) => f.includes("15000") || f.includes("15 KB")), "Claude hook additionalContext + AGENTS.md > 15,000 bytes must fail");

    // 5. CLI subprocess execution through symlinked tmpdir path returns exit 1 on fault and 0 when clean
    mkdirSync(join(dir, "scripts"), { recursive: true });
    copyFileSync(join(REPO_ROOT, "scripts/check.mjs"), join(dir, "scripts/check.mjs"));
    const failRun = spawnSync(process.execPath, [join(dir, "scripts/check.mjs")], { encoding: "utf8" });
    assert.equal(failRun.status, 1, `expected exit 1 on faulty symlinked tmpdir repo, got ${failRun.status}`);
    assert.match(failRun.stderr, /check: \d+ fault/);

    writeFileSync(join(dir, "AGENTS.md"), "# Profile\n");
    const okRun = spawnSync(process.execPath, [join(dir, "scripts/check.mjs")], { encoding: "utf8" });
    assert.equal(okRun.status, 0, `expected exit 0 on clean symlinked tmpdir repo, got ${okRun.status}: ${okRun.stderr}`);
    assert.match(okRun.stdout, /check: no faults/);
  });
});

function section(text, heading) {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => line.trim() === heading);
  assert.notEqual(start, -1, `missing heading: ${heading}`);
  const level = heading.match(/^#+/)[0].length;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    const match = lines[i].match(/^(#+)\s/);
    if (match && match[1].length <= level) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join("\n");
}

test("T-M1-3: host capability contract, Copilot adapter, SKILL.md routing, PR template, and Rule/check map stay aligned while core.mdc stays unchanged", () => {
  // checkRepo enforces required host guides even if SKILL.md drops inline links
  withFixtureRepo((dir) => {
    writeFileSync(
      join(dir, "skills/dev-loop/SKILL.md"),
      "---\nname: dev-loop\ndescription: Use first for each change.\n---\n# Dev loop\n",
    );
    unlinkSync(join(dir, "skills/dev-loop/references/hosts/copilot.md"));
    unlinkSync(join(dir, "skills/dev-loop/references/hosts/README.md"));
    const faults = checkMod.checkRepo(dir);
    assert.ok(
      faults.some((f) => f.includes("references/hosts/README.md")),
      `checkRepo must require skills/dev-loop/references/hosts/README.md, got: ${faults.join("; ")}`,
    );
    assert.ok(
      faults.some((f) => f.includes("references/hosts/copilot.md")),
      `checkRepo must require skills/dev-loop/references/hosts/copilot.md, got: ${faults.join("; ")}`,
    );
  });

  const hostsReadmePath = join(REPO_ROOT, "skills/dev-loop/references/hosts/README.md");
  const copilotHostPath = join(REPO_ROOT, "skills/dev-loop/references/hosts/copilot.md");
  assert.equal(existsSync(hostsReadmePath), true, "missing skills/dev-loop/references/hosts/README.md");
  assert.equal(existsSync(copilotHostPath), true, "missing skills/dev-loop/references/hosts/copilot.md");

  const hostsReadme = readFileSync(hostsReadmePath, "utf8");
  assert.match(hostsReadme, /runtime environment|available tools/i);
  assert.match(hostsReadme, /never.*model|not.*model/i);
  assert.match(hostsReadme, /using-superpowers/);
  assert.match(hostsReadme, /browser.*canvas/i);
  assert.match(hostsReadme, /file:\/\//);
  assert.match(hostsReadme, /github-pr-media/);
  assert.match(hostsReadme, /orchestrate/);
  assert.match(hostsReadme, /pr-stack/);
  assert.match(hostsReadme, /work_ledger_record/);
  assert.match(hostsReadme, /copilot-pull-request-reviewer/);
  assert.match(hostsReadme, /git push --force/);
  assert.match(hostsReadme, /gh pr merge/);

  const copilotHost = readFileSync(copilotHostPath, "utf8");
  assert.match(copilotHost, /com\.github\.copilot\/rules\/core\.mdc/);
  assert.match(copilotHost, /browser.*canvas/i);
  assert.match(copilotHost, /github-pr-media/);
  assert.match(copilotHost, /orchestrate/);
  assert.match(copilotHost, /pr-stack/);
  assert.match(copilotHost, /work_ledger_record/);
  assert.match(copilotHost, /tools\/work-ledger/);

  const skillText = readFileSync(join(REPO_ROOT, "skills/dev-loop/SKILL.md"), "utf8");
  assert.match(section(skillText, "## Before you start"), /references\/hosts\/README\.md/);
  assert.match(section(skillText, "## 1. Route"), /references\/hosts\/README\.md/);
  const shipSection = section(skillText, "## 7. Ship");
  assert.match(shipSection, /references\/hosts\/README\.md/);
  assert.match(shipSection, /repository.*not.*coding host|regardless of.*host|independent of.*host/i);
  assert.match(shipSection, /## Evidence/);

  const prBody = readFileSync(join(REPO_ROOT, "skills/dev-loop/assets/pr-body.md"), "utf8");
  assert.match(section(prBody, "## Screenshots"), /github-pr-media.*unavailable|upload skill is unavailable/i);
  assert.match(hostsReadme, /delete the empty.*table/i);
  assert.match(shipSection, /delete the empty.*table/i);
  assert.match(section(prBody, "### GitHub Copilot review"), /repository.*automatic review|regardless of.*coding host/i);

  const appChecks = readFileSync(join(REPO_ROOT, "docs/reference/application-checks.md"), "utf8");
  const ruleMap = section(appChecks, "## Rule/check map");
  assert.match(ruleMap, /\[Plugin check\]\(\.\.\/\.\.\/scripts\/check\.mjs\)/);
  assert.match(ruleMap, /\[Portability contract suite\]\(\.\.\/\.\.\/scripts\/portability-contract\.test\.mjs\)/);

  const coreMdc = readFileSync(join(REPO_ROOT, "com.github.copilot/rules/core.mdc"), "utf8");
  assert.ok(coreMdc.trimEnd().split(/\r?\n/).length <= 60, "core.mdc must remain <= 60 lines");
  assert.match(coreMdc, /^---\r?\n[\s\S]*?alwaysApply:\s*true[\s\S]*?\r?\n---\r?\n/);
  assert.ok(Buffer.byteLength(coreMdc, "utf8") <= 15_000, "core.mdc must fit within startup budget");
});

test("T-M2-1: Claude Code manifests, marketplace parity, and SessionStart hook single-source contract", () => {
  const prevClaudeCode = process.env.CLAUDECODE;
  const prevClaudePluginRoot = process.env.CLAUDE_PLUGIN_ROOT;
  const prevGeminiProjectDir = process.env.GEMINI_PROJECT_DIR;
  try {
    process.env.CLAUDECODE = "1";
    process.env.CLAUDE_PLUGIN_ROOT = "/tmp/stale-claude-plugin";
    process.env.GEMINI_PROJECT_DIR = "/tmp/stale-gemini-project";
    const clean = sanitizedEnv();
    assert.equal(clean.CLAUDECODE, undefined, "sanitizedEnv must strip CLAUDECODE nested-session sentinel");
    assert.equal(clean.CLAUDE_PLUGIN_ROOT, undefined, "sanitizedEnv must strip inherited CLAUDE_PLUGIN_ROOT");
    assert.equal(clean.GEMINI_PROJECT_DIR, undefined, "sanitizedEnv must strip inherited GEMINI_PROJECT_DIR");
    assert.throws(() => claudeCliEnv(""), /CLAUDE_CONFIG_DIR/);
    assert.equal(claudeCliEnv("/tmp/isolated-claude").CLAUDE_CONFIG_DIR, "/tmp/isolated-claude");
    const selfSource = readFileSync(fileURLToPath(import.meta.url), "utf8");
    assert.doesNotMatch(
      selfSource,
      /spawn(?:Async|Sync)\(\s*"claude"[\s\S]{0,220}?env:\s*sanitizedEnv\(\)/,
      "every claude CLI invocation must supply an isolated CLAUDE_CONFIG_DIR",
    );
  } finally {
    if (prevClaudeCode === undefined) delete process.env.CLAUDECODE;
    else process.env.CLAUDECODE = prevClaudeCode;
    if (prevClaudePluginRoot === undefined) delete process.env.CLAUDE_PLUGIN_ROOT;
    else process.env.CLAUDE_PLUGIN_ROOT = prevClaudePluginRoot;
    if (prevGeminiProjectDir === undefined) delete process.env.GEMINI_PROJECT_DIR;
    else process.env.GEMINI_PROJECT_DIR = prevGeminiProjectDir;
  }

  withFixtureRepo((dir) => {
    mkdirSync(join(dir, ".claude-plugin"), { recursive: true });
    writeFileSync(
      join(dir, ".claude-plugin/plugin.json"),
      JSON.stringify({ name: "dev-loop", version: "0.5.13" }),
    );
    writeFileSync(
      join(dir, ".claude-plugin/marketplace.json"),
      JSON.stringify({
        name: "dev-loop",
        metadata: { version: "0.5.13" },
        plugins: [{ name: "wrong-name", source: "./", version: "0.5.13" }],
      }),
    );
    assert.ok(
      checkMod.checkRepo(dir).some((f) => f.includes(".claude-plugin/marketplace.json") && f.includes('no plugin entry named "dev-loop"')),
      "expected checkRepo to reject missing dev-loop entry in .claude-plugin/marketplace.json",
    );

    writeFileSync(
      join(dir, ".claude-plugin/marketplace.json"),
      JSON.stringify({
        name: "dev-loop",
        metadata: { version: "0.5.13" },
        plugins: [{ name: "dev-loop", source: "./", version: "0.0.1" }],
      }),
    );
    assert.ok(
      checkMod.checkRepo(dir).some((f) => f.includes(".claude-plugin/marketplace.json") && f.includes("differs from plugin.json")),
      "expected checkRepo to reject divergent plugin version in .claude-plugin/marketplace.json",
    );

    writeFileSync(
      join(dir, ".claude-plugin/marketplace.json"),
      JSON.stringify({
        name: "dev-loop",
        metadata: { version: "0.0.1" },
        plugins: [{ name: "dev-loop", source: "./", version: "0.5.13" }],
      }),
    );
    assert.ok(
      checkMod.checkRepo(dir).some((f) => f.includes(".claude-plugin/marketplace.json") && f.includes("metadata.version")),
      "expected checkRepo to reject divergent metadata.version in .claude-plugin/marketplace.json",
    );

    writeFileSync(
      join(dir, ".claude-plugin/marketplace.json"),
      JSON.stringify({
        name: "drifted-marketplace",
        metadata: { version: "0.5.13" },
        plugins: [{ name: "dev-loop", source: "./", version: "0.5.13" }],
      }),
    );
    assert.ok(
      checkMod.checkRepo(dir).some((f) => f.includes(".claude-plugin/marketplace.json") && f.includes("drifted-marketplace")),
      "expected checkRepo to reject divergent top-level name in .claude-plugin/marketplace.json",
    );

    writeFileSync(
      join(dir, ".claude-plugin/marketplace.json"),
      JSON.stringify({
        name: "dev-loop",
        metadata: { version: "0.5.13" },
        plugins: { name: "dev-loop" },
      }),
    );
    assert.ok(
      checkMod.checkRepo(dir).some((f) => f.includes(".claude-plugin/marketplace.json") && f.includes("plugins")),
      "expected checkRepo to reject non-array plugins in .claude-plugin/marketplace.json without throwing",
    );

    const outsideMarketDir = mkdtempSync(join(tmpdir(), "dev-loop-m2-outside-market-"));
    try {
      const outsideMarketPath = join(outsideMarketDir, "outside-marketplace.json");
      writeFileSync(
        outsideMarketPath,
        JSON.stringify({
          name: "dev-loop",
          metadata: { version: "0.5.13" },
          plugins: [{ name: "dev-loop", source: "./", version: "0.5.13" }],
        }),
      );
      unlinkSync(join(dir, ".claude-plugin/marketplace.json"));
      symlinkSync(outsideMarketPath, join(dir, ".claude-plugin/marketplace.json"));
      assert.ok(
        checkMod.checkRepo(dir).some((f) => f.includes(".claude-plugin/marketplace.json") && f.includes("escapes root")),
        "expected checkRepo to reject .claude-plugin/marketplace.json symlinks escaping root",
      );
      unlinkSync(join(dir, ".claude-plugin/marketplace.json"));
    } finally {
      rmSync(outsideMarketDir, { recursive: true, force: true });
    }

    writeFileSync(
      join(dir, ".claude-plugin/marketplace.json"),
      JSON.stringify({
        name: "dev-loop",
        metadata: { version: "0.5.13" },
        plugins: [{ name: "dev-loop", source: "./", version: "0.5.13" }],
      }),
    );
    assert.deepEqual(checkMod.checkRepo(dir), []);

    mkdirSync(join(dir, "hooks"), { recursive: true });
    writeFileSync(
      join(dir, ".claude-plugin/hooks.json"),
      JSON.stringify({
        hooks: {
          SessionStart: [
            {
              matcher: "startup|resume|clear|compact",
              hooks: [{ type: "command", command: '"${CLAUDE_PLUGIN_ROOT}/hooks/session-start"', shell: "bash" }],
            },
          ],
        },
      }),
    );
    writeFileSync(
      join(dir, "hooks/session-start"),
      '#!/usr/bin/env bash\nif [ -n "${COPILOT_CLI:-}" ] || [ -n "${GEMINI_PROJECT_DIR:-}" ]; then printf "{}\\n"; exit 0; fi\nprintf \'{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"ok"}}\\n\'\n',
    );
    chmodSync(join(dir, "hooks/session-start"), 0o755);
    assert.ok(
      checkMod.checkRepo(dir).some((f) => f.includes(".claude-plugin/plugin.json") && f.includes("./.claude-plugin/hooks.json")),
      'expected checkRepo to require "hooks": "./.claude-plugin/hooks.json" in .claude-plugin/plugin.json when .claude-plugin/hooks.json exists',
    );

    writeFileSync(
      join(dir, ".claude-plugin/plugin.json"),
      JSON.stringify({ name: "dev-loop", version: "0.5.13", hooks: "./.claude-plugin/hooks.json" }),
    );
    assert.deepEqual(checkMod.checkRepo(dir), []);

    writeFileSync(
      join(dir, "hooks/session-start"),
      '#!/usr/bin/env bash\nif [ -n "${COPILOT_CLI:-}" ]; then printf "{}\\n"; exit 0; fi\nprintf \'{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"gemini-dup"}}\\n\'\n',
    );
    chmodSync(join(dir, "hooks/session-start"), 0o755);
    assert.ok(
      checkMod.checkRepo(dir).some((f) => f.includes("hooks/session-start") && f.includes("GEMINI_PROJECT_DIR")),
      "expected checkRepo to reject SessionStart hook emitting context when GEMINI_PROJECT_DIR is set",
    );

    writeFileSync(join(dir, "hooks/session-start"), "#!/usr/bin/env bash\r\necho '{}'\r\n");
    chmodSync(join(dir, "hooks/session-start"), 0o755);
    assert.ok(
      checkMod.checkRepo(dir).some((f) => f.includes("hooks/session-start") && f.includes("LF line endings")),
      "expected checkRepo to reject CRLF in executable hook script referenced by .claude-plugin/hooks.json",
    );
  });

  const rootPlugin = JSON.parse(readFileSync(join(REPO_ROOT, "plugin.json"), "utf8"));
  assert.notEqual(rootPlugin.version, "0.5.13", "M2 must bump plugin.json version past 0.5.13");

  const claudePluginPath = join(REPO_ROOT, ".claude-plugin/plugin.json");
  const claudeMarketPath = join(REPO_ROOT, ".claude-plugin/marketplace.json");
  assert.ok(existsSync(claudePluginPath), "missing .claude-plugin/plugin.json");
  assert.ok(existsSync(claudeMarketPath), "missing .claude-plugin/marketplace.json");

  const claudePlugin = JSON.parse(readFileSync(claudePluginPath, "utf8"));
  const claudeMarket = JSON.parse(readFileSync(claudeMarketPath, "utf8"));
  assert.equal(claudePlugin.name, rootPlugin.name);
  assert.equal(claudePlugin.version, rootPlugin.version);
  assert.equal(claudePlugin.hooks, "./.claude-plugin/hooks.json");
  assert.equal(claudeMarket.metadata?.version, rootPlugin.version);
  const marketEntry = (claudeMarket.plugins ?? []).find((p) => p.name === rootPlugin.name);
  assert.ok(marketEntry, "missing dev-loop entry in .claude-plugin/marketplace.json");
  assert.equal(marketEntry.version, rootPlugin.version);
  assert.equal(marketEntry.source, "./");

  const legacyHooksJsonPath = join(REPO_ROOT, "hooks/hooks.json");
  const claudeHooksJsonPath = join(REPO_ROOT, ".claude-plugin/hooks.json");
  const runHookPath = join(REPO_ROOT, "hooks/run-hook.cmd");
  const sessionStartPath = join(REPO_ROOT, "hooks/session-start");
  assert.equal(
    existsSync(legacyHooksJsonPath),
    false,
    "hooks/hooks.json must not exist at repo root because Gemini CLI auto-loads <extensionDir>/hooks/hooks.json",
  );
  assert.ok(existsSync(claudeHooksJsonPath), "missing .claude-plugin/hooks.json");
  assert.ok(existsSync(runHookPath), "missing hooks/run-hook.cmd");
  assert.ok(existsSync(sessionStartPath), "missing hooks/session-start");
  assert.ok((statSync(runHookPath).mode & 0o111) !== 0, "hooks/run-hook.cmd must be executable (+x)");
  assert.ok((statSync(sessionStartPath).mode & 0o111) !== 0, "hooks/session-start must be executable (+x)");

  const gitAttrs = spawnSync("git", ["check-attr", "eol", "hooks/run-hook.cmd", "hooks/session-start"], {
    cwd: REPO_ROOT,
    env: sanitizedEnv(),
    encoding: "utf8",
  });
  assert.equal(gitAttrs.status, 0, gitAttrs.stderr);
  assert.match(gitAttrs.stdout, /hooks\/run-hook\.cmd: eol: lf/);
  assert.match(gitAttrs.stdout, /hooks\/session-start: eol: lf/);

  const runHookCmdText = readFileSync(runHookPath, "utf8");
  const cmdBlock = runHookCmdText.split(/\nCMDBLOCK\r?\n/)[0] ?? "";
  assert.match(cmdBlock, /%COPILOT_CLI%/, "Windows cmd.exe block must guard COPILOT_CLI");
  assert.match(cmdBlock, /%GEMINI_PROJECT_DIR%/, "Windows cmd.exe block must guard GEMINI_PROJECT_DIR");
  assert.match(cmdBlock, /%CLAUDE_PLUGIN_ROOT%/, "Windows cmd.exe block must guard empty CLAUDE_PLUGIN_ROOT");

  const hooksJson = JSON.parse(readFileSync(claudeHooksJsonPath, "utf8"));
  const sessionStartGroups = hooksJson?.hooks?.SessionStart;
  assert.ok(Array.isArray(sessionStartGroups) && sessionStartGroups.length === 1, "expected 1 SessionStart hook group");
  assert.equal(sessionStartGroups[0].matcher, "startup|resume|clear|compact");
  assert.equal(
    sessionStartGroups[0].hooks?.[0]?.command,
    '"${CLAUDE_PLUGIN_ROOT}/hooks/run-hook.cmd" session-start',
  );
  assert.equal(sessionStartGroups[0].hooks?.[0]?.async, false);

  const expectedCoreBody = checkMod.stripFrontmatter(
    readFileSync(join(REPO_ROOT, "com.github.copilot/rules/core.mdc"), "utf8"),
  );

  // Defense-in-depth guards on both run-hook.cmd and session-start:
  // COPILOT_CLI non-empty, GEMINI_PROJECT_DIR non-empty, and CLAUDE_PLUGIN_ROOT unset/empty must all emit "{}\n" and exit 0
  const suppressedEnvs = [
    { label: "COPILOT_CLI=1", overrides: { CLAUDE_PLUGIN_ROOT: REPO_ROOT, COPILOT_CLI: "1" } },
    { label: "GEMINI_PROJECT_DIR set", overrides: { CLAUDE_PLUGIN_ROOT: REPO_ROOT, GEMINI_PROJECT_DIR: "/tmp/gemini-proj" } },
    { label: "CLAUDE_PLUGIN_ROOT unset", overrides: {} },
    { label: "CLAUDE_PLUGIN_ROOT empty", overrides: { CLAUDE_PLUGIN_ROOT: "" } },
  ];
  for (const { label, overrides } of suppressedEnvs) {
    for (const [shellBin, pathEnv] of [
      ["/bin/bash", process.env.PATH ?? "/usr/bin:/bin"],
      ["/bin/sh", ""],
    ]) {
      const wrapperRun = spawnSync(shellBin, [runHookPath, "session-start"], {
        cwd: REPO_ROOT,
        env: sanitizedEnv({ ...overrides, PATH: pathEnv }),
        encoding: "utf8",
      });
      assert.equal(wrapperRun.status, 0, `run-hook.cmd (${label}, ${shellBin}) failed: ${wrapperRun.stderr}`);
      assert.equal(wrapperRun.stderr, "");
      assert.equal(wrapperRun.stdout, "{}\n", `run-hook.cmd (${label}, ${shellBin}) must emit "{}\\n"`);
      assert.deepEqual(JSON.parse(wrapperRun.stdout), {});
    }

    const directRun = spawnSync("/bin/bash", [sessionStartPath], {
      cwd: REPO_ROOT,
      env: sanitizedEnv({ ...overrides, PATH: "" }),
      encoding: "utf8",
    });
    assert.equal(directRun.status, 0, `session-start (${label}) failed: ${directRun.stderr}`);
    assert.equal(directRun.stderr, "");
    assert.equal(directRun.stdout, "{}\n", `session-start (${label}) must emit "{}\\n"`);
    assert.deepEqual(JSON.parse(directRun.stdout), {});
  }

  // Claude Code execution (including empty PATH and CDPATH=. with a relative script path)
  for (const [scriptArg, extraEnv] of [
    [runHookPath, { CLAUDE_PLUGIN_ROOT: REPO_ROOT, PATH: process.env.PATH ?? "/usr/bin:/bin" }],
    [runHookPath, { CLAUDE_PLUGIN_ROOT: REPO_ROOT, PATH: "" }],
    ["hooks/run-hook.cmd", { CLAUDE_PLUGIN_ROOT: REPO_ROOT, PATH: "", CDPATH: "." }],
  ]) {
    const claudeRun = spawnSync("/bin/bash", [scriptArg, "session-start"], {
      cwd: REPO_ROOT,
      env: sanitizedEnv(extraEnv),
      encoding: "utf8",
    });
    assert.equal(claudeRun.status, 0, `failed for ${scriptArg} (${JSON.stringify(extraEnv)}): ${claudeRun.stderr}`);
    assert.equal(claudeRun.stderr, "");
    const parsed = JSON.parse(claudeRun.stdout);
    assert.deepEqual(parsed, {
      hookSpecificOutput: {
        hookEventName: "SessionStart",
        additionalContext: expectedCoreBody,
      },
    });
  }

  // Early pipe closure / closed stdout must exit 0 without SIGPIPE (141) or stderr noise
  const pipeCloseRun = spawnSync(
    "/bin/bash",
    ["-c", 'set -o pipefail; "hooks/run-hook.cmd" session-start | true'],
    {
      cwd: REPO_ROOT,
      env: sanitizedEnv({ CLAUDE_PLUGIN_ROOT: REPO_ROOT }),
      encoding: "utf8",
    },
  );
  assert.equal(pipeCloseRun.status, 0, `pipe close exited ${pipeCloseRun.status}: ${pipeCloseRun.stderr}`);
  assert.equal(pipeCloseRun.stderr, "");

  // CRLF frontmatter tolerance on a temporary plugin copy
  const crlfDir = mkdtempSync(join(tmpdir(), "dev-loop-crlf-hook-"));
  try {
    mkdirSync(join(crlfDir, "com.github.copilot/rules"), { recursive: true });
    mkdirSync(join(crlfDir, "hooks"), { recursive: true });
    copyFileSync(runHookPath, join(crlfDir, "hooks/run-hook.cmd"));
    copyFileSync(sessionStartPath, join(crlfDir, "hooks/session-start"));
    chmodSync(join(crlfDir, "hooks/run-hook.cmd"), 0o755);
    chmodSync(join(crlfDir, "hooks/session-start"), 0o755);
    const crlfMdc = `---\r\ndescription: CRLF test\r\nalwaysApply: true\r\n---\r\n${expectedCoreBody}`;
    writeFileSync(join(crlfDir, "com.github.copilot/rules/core.mdc"), crlfMdc);
    const crlfRun = spawnSync("/bin/bash", [join(crlfDir, "hooks/run-hook.cmd"), "session-start"], {
      cwd: crlfDir,
      env: sanitizedEnv({ CLAUDE_PLUGIN_ROOT: crlfDir, PATH: "" }),
      encoding: "utf8",
    });
    assert.equal(crlfRun.status, 0, crlfRun.stderr);
    assert.equal(JSON.parse(crlfRun.stdout).hookSpecificOutput.additionalContext, expectedCoreBody);
  } finally {
    rmSync(crlfDir, { recursive: true, force: true });
  }

  const agentsBytes = Buffer.byteLength(readFileSync(join(REPO_ROOT, "AGENTS.md"), "utf8"), "utf8");
  const coreBytes = Buffer.byteLength(expectedCoreBody, "utf8");
  assert.ok(
    coreBytes + agentsBytes <= 15_000,
    `Claude startup context (${coreBytes + agentsBytes} bytes) exceeds 15,000-byte budget`,
  );
  assert.deepEqual(checkMod.checkRepo(REPO_ROOT), []);
});

test("T-M2-2: Claude Code CLI validates, installs, injects core.mdc once on startup and resume, and uninstalls cleanly", async (t) => {
  const tmpRoot = mkdtempSync(join(tmpdir(), "dev-loop-claude-cli-"));
  try {
    const probeConfigDir = join(tmpRoot, "probe-claude-home");
    mkdirSync(probeConfigDir, { recursive: true });
    const probeEnv = claudeCliEnv(probeConfigDir);

    const versionProbe = spawnSync("claude", ["--version"], {
      env: probeEnv,
      encoding: "utf8",
    });
    if (versionProbe.error?.code === "ENOENT") {
      t.skip("claude CLI not installed on this runner");
      return;
    }
    assert.equal(versionProbe.status, 0, versionProbe.stderr);

    // 1. Validate repo marketplace and plugin manifest with claude plugin validate --strict --json
    for (const target of [".", ".claude-plugin/plugin.json"]) {
      const val = spawnSync("claude", ["plugin", "validate", "--strict", "--json", target], {
        cwd: REPO_ROOT,
        env: probeEnv,
        encoding: "utf8",
      });
      assert.equal(val.status, 0, `claude plugin validate ${target} failed: ${val.stdout}\n${val.stderr}`);
      const parsedVal = JSON.parse(val.stdout);
      assert.equal(parsedVal.success, true, `validate ${target} did not succeed: ${val.stdout}`);
      assert.ok(parsedVal.manifest, `expected non-null manifest for ${target}: ${val.stdout}`);
      assert.deepEqual(parsedVal.manifest.errors, []);
      assert.deepEqual(parsedVal.manifest.warnings, []);
      for (const item of parsedVal.contents ?? []) {
        assert.deepEqual(item.errors, [], `errors in ${item.file}`);
        assert.deepEqual(item.warnings, [], `warnings in ${item.file}`);
      }
    }

    // 2. Isolated CLAUDE_CONFIG_DIR install, list, disable, and uninstall lifecycle on REPO_ROOT
    const rootPlugin = JSON.parse(readFileSync(join(REPO_ROOT, "plugin.json"), "utf8"));
    const configDir = join(tmpRoot, "claude-home");
    mkdirSync(configDir, { recursive: true });
    const cliEnv = claudeCliEnv(configDir);

    const installRes = spawnSync(
      "claude",
      ["plugin", "install", "--marketplace", REPO_ROOT, "dev-loop"],
      { cwd: tmpRoot, env: cliEnv, encoding: "utf8" },
    );
    assert.equal(installRes.status, 0, `install failed: ${installRes.stdout}\n${installRes.stderr}`);

    const listRes = spawnSync("claude", ["plugin", "list", "--json"], {
      cwd: tmpRoot,
      env: cliEnv,
      encoding: "utf8",
    });
    assert.equal(listRes.status, 0, listRes.stderr);
    const installed = JSON.parse(listRes.stdout);
    const entry = installed.find((p) => p.id === "dev-loop@dev-loop");
    assert.ok(entry, `expected dev-loop@dev-loop in ${listRes.stdout}`);
    assert.equal(entry.version, rootPlugin.version);
    assert.equal(entry.enabled, true);

    const disableRes = spawnSync("claude", ["plugin", "disable", "dev-loop@dev-loop"], {
      cwd: tmpRoot,
      env: cliEnv,
      encoding: "utf8",
    });
    assert.equal(disableRes.status, 0, disableRes.stderr);

    const uninstallRes = spawnSync("claude", ["plugin", "uninstall", "dev-loop@dev-loop"], {
      cwd: tmpRoot,
      env: cliEnv,
      encoding: "utf8",
    });
    assert.equal(uninstallRes.status, 0, uninstallRes.stderr);
    const afterUninstall = JSON.parse(
      spawnSync("claude", ["plugin", "list", "--json"], { cwd: tmpRoot, env: cliEnv, encoding: "utf8" }).stdout,
    );
    assert.deepEqual(afterUninstall, []);

    // 3. Wire-capture verification (P01 & P10 only — proves binary hook execution, prompt assembly,
    // skill catalog discovery, and single-load parity on startup + resume; never substitutes for LLM reasoning P02-P09).
    const marker = `DEV_LOOP_CLAUDE_WIRE_${randomUUID()}`;
    const pluginCopy = join(tmpRoot, "plugin-copy");
    cpSync(REPO_ROOT, pluginCopy, {
      recursive: true,
      filter: (src) => !src.includes("/.git") && !src.includes("/node_modules") && !src.includes("/.superpowers"),
    });
    const coreCopyPath = join(pluginCopy, "com.github.copilot/rules/core.mdc");
    writeFileSync(coreCopyPath, `${readFileSync(coreCopyPath, "utf8")}\n<!-- ${marker} -->\n`);

    const wireConfigDir = join(tmpRoot, "wire-claude-home");
    const projectDir = join(tmpRoot, "sample-project");
    mkdirSync(wireConfigDir, { recursive: true });
    mkdirSync(projectDir, { recursive: true });
    const agentsMarker = `PROJECT_PROFILE_MARKER_${randomUUID()}`;
    writeFileSync(join(projectDir, "AGENTS.md"), `# Sample Project Profile\n\nMarker: ${agentsMarker}\n`);
    spawnSync("git", ["init", "-q"], { cwd: projectDir, env: sanitizedEnv() });

    const wireInstall = spawnSync(
      "claude",
      ["plugin", "install", "--marketplace", pluginCopy, "dev-loop"],
      { cwd: projectDir, env: claudeCliEnv(wireConfigDir), encoding: "utf8" },
    );
    assert.equal(wireInstall.status, 0, `${wireInstall.stdout}\n${wireInstall.stderr}`);

    const capturedBodies = [];
    const server = createServer((req, res) => {
      let body = "";
      req.setEncoding("utf8");
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        if (req.url?.startsWith("/v1/messages")) {
          capturedBodies.push(body);
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            id: `msg_${capturedBodies.length}`,
            type: "message",
            role: "assistant",
            model: "claude-sonnet-4-6",
            content: [{ type: "text", text: "wire-captured" }],
            stop_reason: "end_turn",
            stop_sequence: null,
            usage: { input_tokens: 10, output_tokens: 2 },
          }),
        );
      });
    });

    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    try {
      const { port } = server.address();
      const runEnv = claudeCliEnv(wireConfigDir, {
        ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`,
      });
      const sessionId = randomUUID();
      const settingsJson = JSON.stringify({ apiKeyHelper: "printf sk-ant-wire-probe" });

      const startupRun = await spawnAsync(
        "claude",
        ["-p", "--session-id", sessionId, "--output-format", "json", "--settings", settingsJson, "startup wire probe"],
        { cwd: projectDir, env: runEnv },
      );
      assert.equal(startupRun.status, 0, `${startupRun.stdout}\n${startupRun.stderr}`);
      assert.ok(capturedBodies.length >= 1, "expected at least 1 outbound /v1/messages request on startup");

      const startupPayload = capturedBodies[0];
      assert.equal(
        startupPayload.split(marker).length - 1,
        1,
        "expected unique core.mdc marker exactly once in startup /v1/messages payload",
      );
      assert.ok(startupPayload.includes(agentsMarker), "expected project AGENTS.md in startup /v1/messages payload");
      for (const skillName of [
        "dev-loop:dev-loop",
        "dev-loop:design-review",
        "dev-loop:flow-docs",
        "dev-loop:infra-review",
      ]) {
        assert.ok(startupPayload.includes(skillName), `expected skill ${skillName} in Claude tool catalog`);
      }

      const beforeResumeCount = capturedBodies.length;
      const resumeRun = await spawnAsync(
        "claude",
        ["-p", "--resume", sessionId, "--output-format", "json", "--settings", settingsJson, "resume wire probe"],
        { cwd: projectDir, env: runEnv },
      );
      assert.equal(resumeRun.status, 0, `${resumeRun.stdout}\n${resumeRun.stderr}`);
      assert.ok(capturedBodies.length > beforeResumeCount, "expected outbound /v1/messages request on resume");

      const resumePayload = capturedBodies[capturedBodies.length - 1];
      assert.equal(
        resumePayload.split(marker).length - 1,
        1,
        "expected unique core.mdc marker exactly once on --resume (0 duplicate injection)",
      );
    } finally {
      await new Promise((r) => server.close(r));
    }
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("T-M2-3: Claude Code host guide is required by checkRepo, linked from hosts/README.md, and documents all M2 host deltas while core.mdc stays untouched", () => {
  withFixtureRepo((dir) => {
    unlinkSync(join(dir, "skills/dev-loop/references/hosts/claude.md"));
    writeFileSync(
      join(dir, "skills/dev-loop/references/hosts/README.md"),
      "# Hosts\nSee `references/hosts/copilot.md` and `references/hosts/gemini.md`.\n",
    );
    const faults = checkMod.checkRepo(dir);
    assert.ok(
      faults.some((f) => f.includes("required host reference references/hosts/claude.md is missing")),
      `expected missing claude.md fault, got: ${faults.join("; ")}`,
    );
  });

  const hostsReadme = readFileSync(join(REPO_ROOT, "skills/dev-loop/references/hosts/README.md"), "utf8");
  assert.match(hostsReadme, /`references\/hosts\/claude\.md`/);

  const claudeHostPath = join(REPO_ROOT, "skills/dev-loop/references/hosts/claude.md");
  assert.ok(existsSync(claudeHostPath), "missing skills/dev-loop/references/hosts/claude.md");
  const claudeHost = readFileSync(claudeHostPath, "utf8");

  assert.match(claudeHost, /^## Abstract$/m);
  assert.match(claudeHost, /^## Conclusion$/m);
  assert.match(claudeHost, /CLAUDE_PLUGIN_ROOT/);
  assert.match(claudeHost, /COPILOT_CLI/);
  assert.match(claudeHost, /GEMINI_PROJECT_DIR/);
  assert.match(claudeHost, /\.claude-plugin\/hooks\.json/);
  assert.match(claudeHost, /hooks\/session-start/);
  assert.match(claudeHost, /startup\|resume\|clear\|compact/);
  assert.match(claudeHost, /hookSpecificOutput\.additionalContext/);
  assert.match(claudeHost, /claude-code-tools\.md/);
  assert.match(claudeHost, /\bAgent\b/);
  assert.match(claudeHost, /ultrareview/i);
  assert.match(claudeHost, /independent review unavailable/i);
  assert.match(claudeHost, /EnterWorktree/);
  assert.match(claudeHost, /file:\/\//);
  assert.match(claudeHost, /github-pr-media/);
  assert.match(claudeHost, /delete the empty.*table/i);
  assert.match(claudeHost, /gh pr create --base/);
  assert.match(claudeHost, /PreToolUse/);
  assert.match(claudeHost, /work_ledger_record/);
  assert.match(claudeHost, /git push --force/);
  assert.match(claudeHost, /gh pr merge/);
  assert.match(claudeHost, /copilot-pull-request-reviewer/);
  assert.match(claudeHost, /claude plugin validate --strict/);
  assert.match(claudeHost, /claude plugin install --marketplace/);

  assert.deepEqual(checkMod.checkRepo(REPO_ROOT), []);
});

test("T-M3-1: checkRepo enforces gemini-extension.json description parity and sync-host-core.mjs syncs/checks dev-loop-context.md without altering core.mdc", () => {
  const syncScript = join(REPO_ROOT, "scripts/sync-host-core.mjs");
  assert.equal(existsSync(syncScript), true, "missing scripts/sync-host-core.mjs");

  withFixtureRepo((dir) => {
    writeFileSync(
      join(dir, "plugin.json"),
      JSON.stringify({
        $schema: "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
        name: "dev-loop",
        description: "Canonical description.",
        version: "0.5.13",
      }),
    );
    writeFileSync(join(dir, "dev-loop-context.md"), CORE_BODY);
    writeFileSync(
      join(dir, "gemini-extension.json"),
      JSON.stringify({
        name: "dev-loop",
        version: "0.5.13",
        description: "Drifted description.",
        contextFileName: "dev-loop-context.md",
      }),
    );
    assert.ok(
      checkMod.checkRepo(dir).some((f) => f.includes("gemini-extension.json") && f.includes("description")),
      "mismatched gemini-extension.json description must fail checkRepo",
    );

    writeFileSync(
      join(dir, "gemini-extension.json"),
      JSON.stringify({
        name: "dev-loop",
        version: "0.5.13",
        contextFileName: "dev-loop-context.md",
      }),
    );
    assert.ok(
      checkMod.checkRepo(dir).some((f) => f.includes("gemini-extension.json") && f.includes("description")),
      "omitted gemini-extension.json description must fail checkRepo",
    );

    writeFileSync(
      join(dir, "gemini-extension.json"),
      JSON.stringify({
        name: "dev-loop",
        version: "0.5.13",
        description: "Canonical description.",
        contextFileName: "dev-loop-context.md",
      }),
    );
    assert.deepEqual(checkMod.checkRepo(dir), []);

    // Orphan dev-loop-context.md without gemini-extension.json and escaping dev-loop-context.md symlink must fail checkRepo
    unlinkSync(join(dir, "gemini-extension.json"));
    assert.ok(
      checkMod.checkRepo(dir).some((f) => f.includes("gemini-extension.json") && f.includes("dev-loop-context.md")),
      "orphan dev-loop-context.md without gemini-extension.json must fail checkRepo",
    );
    writeFileSync(
      join(dir, "gemini-extension.json"),
      JSON.stringify({
        name: "dev-loop",
        version: "0.5.13",
        description: "Canonical description.",
        contextFileName: "dev-loop-context.md",
      }),
    );
    const extOutside = mkdtempSync(join(tmpdir(), "dev-loop-ext-symlink-"));
    try {
      const outsideGemini = join(extOutside, "outside-dev-loop-context.md");
      writeFileSync(outsideGemini, CORE_BODY);
      unlinkSync(join(dir, "dev-loop-context.md"));
      symlinkSync(outsideGemini, join(dir, "dev-loop-context.md"));
      assert.ok(
        checkMod.checkRepo(dir).some((f) => f.includes("dev-loop-context.md") && f.includes("escapes")),
        "symlinked dev-loop-context.md escaping root must fail checkRepo containment",
      );
      const symlinkSyncCheck = spawnSync(process.execPath, [syncScript, "--check", dir], {
        env: sanitizedEnv(),
        encoding: "utf8",
      });
      assert.notEqual(symlinkSyncCheck.status, 0, "sync-host-core.mjs must reject symlinked dev-loop-context.md even when bytes match");
      unlinkSync(join(dir, "dev-loop-context.md"));
    } finally {
      rmSync(extOutside, { recursive: true, force: true });
    }

    // Broken or escaping symlink on gemini-extension.json must also fail checkRepo
    writeFileSync(join(dir, "dev-loop-context.md"), CORE_BODY);
    unlinkSync(join(dir, "gemini-extension.json"));
    symlinkSync(join(dir, "missing-manifest.json"), join(dir, "gemini-extension.json"));
    assert.ok(
      checkMod.checkRepo(dir).some((f) => f.includes("gemini-extension.json")),
      "broken gemini-extension.json symlink must fail checkRepo",
    );
    unlinkSync(join(dir, "gemini-extension.json"));
    writeFileSync(
      join(dir, "gemini-extension.json"),
      JSON.stringify({
        name: "dev-loop",
        version: "0.5.13",
        description: "Canonical description.",
        contextFileName: "dev-loop-context.md",
      }),
    );
    unlinkSync(join(dir, "dev-loop-context.md"));

    // sync-host-core.mjs creates missing dev-loop-context.md, rejects unknown flags, detects drift under --check, and restores parity without touching core.mdc
    const badFlag = spawnSync(process.execPath, [syncScript, dir, "--unknown-flag"], {
      env: sanitizedEnv(),
      encoding: "utf8",
    });
    assert.equal(badFlag.status, 1, "unknown CLI flag must exit 1 without writing dev-loop-context.md");
    assert.equal(existsSync(join(dir, "dev-loop-context.md")), false, "unknown CLI flag must not create dev-loop-context.md");

    const createRun = spawnSync(process.execPath, [syncScript, dir], {
      env: sanitizedEnv(),
      encoding: "utf8",
    });
    assert.equal(createRun.status, 0, `initial sync-host-core.mjs create must exit 0: ${createRun.stderr}`);
    assert.equal(readFileSync(join(dir, "dev-loop-context.md"), "utf8"), CORE_BODY);

    writeFileSync(join(dir, "dev-loop-context.md"), "# Drifted\n");
    const checkDrift = spawnSync(process.execPath, [syncScript, "--check", dir], {
      env: sanitizedEnv(),
      encoding: "utf8",
    });
    assert.equal(checkDrift.status, 1, "sync-host-core.mjs --check must exit 1 when dev-loop-context.md drifts");

    const syncRun = spawnSync(process.execPath, [syncScript, dir], {
      env: sanitizedEnv(),
      encoding: "utf8",
    });
    assert.equal(syncRun.status, 0, `sync-host-core.mjs must exit 0: ${syncRun.stderr}`);
    assert.equal(readFileSync(join(dir, "dev-loop-context.md"), "utf8"), CORE_BODY);
    assert.equal(readFileSync(join(dir, "com.github.copilot/rules/core.mdc"), "utf8"), CORE_MDC);

    const checkSynced = spawnSync(process.execPath, [syncScript, "--check", dir], {
      env: sanitizedEnv(),
      encoding: "utf8",
    });
    assert.equal(checkSynced.status, 0, "sync-host-core.mjs --check must exit 0 after sync");
    assert.match(checkSynced.stdout, /dev-loop-context\.md: in sync/);

    // A real workspace instruction still counts separately from the extension mirror.
    const bigBody = `# Rules\n${"r".repeat(5_295)}\n`;
    const bigCoreMdc = `---\ndescription: Core rules\nalwaysApply: true\n---\n${bigBody}`;
    const bigBodyBytes = Buffer.byteLength(bigBody, "utf8");
    const bigCoreBytes = Buffer.byteLength(bigCoreMdc, "utf8");
    writeFileSync(join(dir, "com.github.copilot/rules/core.mdc"), bigCoreMdc);
    writeFileSync(join(dir, "dev-loop-context.md"), bigBody);
    writeFileSync(join(dir, "GEMINI.md"), bigBody);

    const exactAgentsLen = 15_000 - bigCoreBytes - bigBodyBytes;
    const exactAgents = `# Profile\n${"a".repeat(exactAgentsLen - 11)}\n`;
    assert.equal(Buffer.byteLength(exactAgents, "utf8") + bigCoreBytes + bigBodyBytes, 15_000);
    writeFileSync(join(dir, "AGENTS.md"), exactAgents);
    assert.deepEqual(checkMod.checkRepo(dir), [], "combined 15,000-byte self-repo Copilot startup ceiling must pass");

    writeFileSync(join(dir, "AGENTS.md"), `${exactAgents}x`);
    assert.ok(
      checkMod.checkRepo(dir).some((f) => f.includes("com.github.copilot/rules") && (f.includes("15000") || f.includes("15 KB"))),
      "15,001-byte combined self-repo Copilot startup context must fail",
    );

    const exactGeminiAgentsLen = 15_000 - 2 * bigBodyBytes;
    const exactGeminiAgents = `# Profile\n${"a".repeat(exactGeminiAgentsLen - 11)}\n`;
    assert.equal(Buffer.byteLength(exactGeminiAgents, "utf8") + 2 * bigBodyBytes, 15_000);
    writeFileSync(join(dir, "AGENTS.md"), exactGeminiAgents);
    assert.equal(
      checkMod.checkRepo(dir).some((f) => f.includes("dev-loop-context.md") && (f.includes("15000") || f.includes("15 KB"))),
      false,
      "15,000-byte mirror plus workspace Gemini ceiling must pass",
    );

    writeFileSync(join(dir, "AGENTS.md"), `${exactGeminiAgents}x`);
    const overBudgetFaults = checkMod.checkRepo(dir);
    assert.ok(
      overBudgetFaults.some((f) => f.includes("com.github.copilot/rules") && (f.includes("15000") || f.includes("15 KB"))),
      `expected Copilot combined self-repo startup ceiling fault, got: ${overBudgetFaults.join("; ")}`,
    );
    assert.ok(
      overBudgetFaults.some((f) => f.includes("dev-loop-context.md") && (f.includes("15000") || f.includes("15 KB"))),
      `expected Gemini mirror plus workspace startup ceiling fault, got: ${overBudgetFaults.join("; ")}`,
    );
    for (const workspace of [null, "# Separate workspace\n"]) {
      if (workspace === null) unlinkSync(join(dir, "GEMINI.md"));
      else writeFileSync(join(dir, "GEMINI.md"), workspace);
      const workspaceBytes = Buffer.byteLength(workspace ?? "", "utf8");
      const agentsBytes = 15_000 - bigBodyBytes - workspaceBytes;
      const agents = `# Profile\n${"a".repeat(agentsBytes - 11)}\n`;
      writeFileSync(join(dir, "AGENTS.md"), agents);
      const hasGeminiBudgetFault = () => checkMod.checkRepo(dir)
        .some((f) => f.includes("dev-loop-context.md") && (f.includes("15000") || f.includes("15 KB")));
      assert.equal(hasGeminiBudgetFault(), false, `exact Gemini boundary with workspace ${workspace} must pass`);
      writeFileSync(join(dir, "AGENTS.md"), `${agents}x`);
      assert.equal(hasGeminiBudgetFault(), true, `Gemini boundary +1 with workspace ${workspace} must fail`);
    }
    const workspacePath = join(dir, "GEMINI.md");
    const outsideWorkspace = mkdtempSync(join(tmpdir(), "dev-loop-workspace-context-"));
    try {
      const outsideFile = join(outsideWorkspace, "context.md");
      writeFileSync(outsideFile, "x".repeat(15_001));
      unlinkSync(workspacePath);
      for (const target of [outsideFile, join(outsideWorkspace, "missing.md")]) {
        symlinkSync(target, workspacePath);
        assert.ok(
          checkMod.checkRepo(dir).some((f) => f.includes("GEMINI.md") && /regular file|escapes root/.test(f)),
          "an existing invalid workspace instruction must not count as an absent optional file",
        );
        unlinkSync(workspacePath);
      }
      mkdirSync(workspacePath);
      assert.ok(
        checkMod.checkRepo(dir).some((f) => f.includes("GEMINI.md") && /regular file/.test(f)),
        "a workspace instruction directory must fail",
      );
    } finally {
      rmSync(outsideWorkspace, { recursive: true, force: true });
    }
  });
});

test("Gemini extension context does not duplicate Copilot workspace startup rules", () => {
  const manifest = JSON.parse(readFileSync(join(REPO_ROOT, "gemini-extension.json"), "utf8"));
  const automaticWorkspaceNames = ["AGENTS.md", "CLAUDE.md", "GEMINI.md"];
  assert.ok(
    !automaticWorkspaceNames.includes(manifest.contextFileName),
    "the extension mirror must not also load as a Copilot workspace instruction",
  );
  assert.equal(existsSync(join(REPO_ROOT, "GEMINI.md")), false, "remove the duplicate workspace mirror");
  assert.equal(
    readFileSync(join(REPO_ROOT, manifest.contextFileName), "utf8"),
    checkMod.stripFrontmatter(readFileSync(join(REPO_ROOT, "com.github.copilot/rules/core.mdc"), "utf8")),
  );
});

test("T-M3-2: repository ships gemini-extension.json and byte-identical dev-loop-context.md within 15 KB consumer and self-repo startup ceilings", async () => {
  const syncMod = await import("./sync-host-core.mjs");
  const plugin = JSON.parse(readFileSync(join(REPO_ROOT, "plugin.json"), "utf8"));
  const marketplace = JSON.parse(readFileSync(join(REPO_ROOT, ".github/plugin/marketplace.json"), "utf8"));
  const claudePlugin = JSON.parse(readFileSync(join(REPO_ROOT, ".claude-plugin/plugin.json"), "utf8"));
  const claudeMarketplace = JSON.parse(readFileSync(join(REPO_ROOT, ".claude-plugin/marketplace.json"), "utf8"));
  const geminiExtPath = join(REPO_ROOT, "gemini-extension.json");
  const geminiMdPath = join(REPO_ROOT, "dev-loop-context.md");
  assert.equal(existsSync(geminiExtPath), true, "missing root gemini-extension.json");
  assert.equal(existsSync(geminiMdPath), true, "missing root dev-loop-context.md");

  const geminiExt = JSON.parse(readFileSync(geminiExtPath, "utf8"));
  assert.equal(geminiExt.name, "dev-loop");
  assert.notEqual(plugin.version, "0.5.14");
  assert.equal(geminiExt.version, plugin.version);
  assert.equal(geminiExt.version, marketplace.metadata.version);
  assert.equal(geminiExt.version, claudePlugin.version);
  assert.equal(geminiExt.version, claudeMarketplace.metadata.version);
  assert.equal(geminiExt.description, plugin.description);
  assert.equal(geminiExt.contextFileName, "dev-loop-context.md");

  const coreRaw = readFileSync(join(REPO_ROOT, "com.github.copilot/rules/core.mdc"), "utf8");
  const coreBody = checkMod.stripFrontmatter(coreRaw);
  const geminiMd = readFileSync(geminiMdPath, "utf8");
  assert.equal(geminiMd, coreBody, "dev-loop-context.md must match core.mdc body byte-for-byte");
  assert.equal(syncMod.syncHostCore(REPO_ROOT, { check: true }).synced, true);

  const agentsBytes = Buffer.byteLength(readFileSync(join(REPO_ROOT, "AGENTS.md"), "utf8"), "utf8");
  const geminiBytes = Buffer.byteLength(geminiMd, "utf8");
  const coreRawBytes = Buffer.byteLength(coreRaw, "utf8");
  assert.ok(agentsBytes + geminiBytes <= 15_000, `AGENTS.md + dev-loop-context.md (${agentsBytes + geminiBytes} B) must stay <= 15,000 B`);
  assert.ok(
    agentsBytes + coreRawBytes <= 15_000,
    `self-repo Copilot startup bytes (${agentsBytes + coreRawBytes} B) must stay <= 15,000 B`,
  );

  assert.deepEqual(checkMod.checkRepo(REPO_ROOT), []);
});

test("T-M3-3: Gemini CLI host guide is required by checkRepo, linked from hosts/README.md, and documents Gemini-specific deltas with valid links", () => {
  withFixtureRepo((dir) => {
    unlinkSync(join(dir, "skills/dev-loop/references/hosts/gemini.md"));
    writeFileSync(
      join(dir, "skills/dev-loop/references/hosts/README.md"),
      "# Hosts\nSee `references/hosts/copilot.md` and `references/hosts/claude.md`.\n",
    );
    const faults = checkMod.checkRepo(dir);
    assert.ok(
      faults.some((f) => f.includes("required host reference references/hosts/gemini.md is missing")),
      `expected missing gemini.md fault, got: ${faults.join("; ")}`,
    );
  });

  const hostsReadmePath = join(REPO_ROOT, "skills/dev-loop/references/hosts/README.md");
  const geminiHostPath = join(REPO_ROOT, "skills/dev-loop/references/hosts/gemini.md");
  assert.equal(existsSync(geminiHostPath), true, "missing skills/dev-loop/references/hosts/gemini.md");

  const hostsReadme = readFileSync(hostsReadmePath, "utf8");
  assert.match(hostsReadme, /`references\/hosts\/gemini\.md`/, "hosts/README.md must link `references/hosts/gemini.md`");

  const geminiHost = readFileSync(geminiHostPath, "utf8");
  assert.match(geminiHost, /^## Abstract$/m);
  assert.match(geminiHost, /^## Conclusion$/m);
  assert.match(geminiHost, /gemini-extension\.json/);
  assert.match(geminiHost, /contextFileName/);
  assert.match(geminiHost, /GEMINI\.md/);
  assert.match(geminiHost, /node <dev-loop-checkout>\/scripts\/sync-host-core\.mjs/);
  assert.match(geminiHost, /15 KB|15,000/);
  assert.match(geminiHost, /activate_skill/);
  assert.match(geminiHost, /blocked/i);
  assert.match(geminiHost, /invoke_agent/);
  assert.match(geminiHost, /generalist/);
  assert.match(geminiHost, /gemini-tools\.md/);
  assert.match(geminiHost, /open, not ready: independent review unavailable/);
  assert.match(geminiHost, /ask_user/);
  assert.match(geminiHost, /file:\/\//);
  assert.match(geminiHost, /github-pr-media/);
  assert.match(geminiHost, /gh pr create --base/);
  assert.match(geminiHost, /work_ledger_record/);
  assert.match(geminiHost, /tools\/work-ledger/);
  assert.match(geminiHost, /copilot-pull-request-reviewer/);

  assert.deepEqual(checkMod.checkRepo(REPO_ROOT), []);
});

test("T-M5: multi-host README matrix, T-IR8, rule/check map, CHANGELOG, and manifest sync", async () => {
  const syncMod = await import("./sync-host-core.mjs");
  const plugin = JSON.parse(readFileSync(join(REPO_ROOT, "plugin.json"), "utf8"));
  const marketplace = JSON.parse(readFileSync(join(REPO_ROOT, ".github/plugin/marketplace.json"), "utf8"));
  const claudePlugin = JSON.parse(readFileSync(join(REPO_ROOT, ".claude-plugin/plugin.json"), "utf8"));
  const claudeMarketplace = JSON.parse(readFileSync(join(REPO_ROOT, ".claude-plugin/marketplace.json"), "utf8"));
  const geminiExt = JSON.parse(readFileSync(join(REPO_ROOT, "gemini-extension.json"), "utf8"));

  assert.equal(marketplace.metadata.version, plugin.version);
  assert.equal(marketplace.plugins[0].version, plugin.version);
  assert.equal(claudePlugin.version, plugin.version);
  assert.equal(claudeMarketplace.metadata.version, plugin.version);
  assert.equal(claudeMarketplace.plugins[0].version, plugin.version);
  assert.equal(geminiExt.version, plugin.version);
  assert.equal(syncMod.syncHostCore(REPO_ROOT, { check: true }).synced, true);

  const changelog = readFileSync(join(REPO_ROOT, "CHANGELOG.md"), "utf8");
  assert.match(changelog, /^## 0\.5\.16\b/m);

  const readme = readFileSync(join(REPO_ROOT, "README.md"), "utf8");
  const appChecks = readFileSync(join(REPO_ROOT, "docs/reference/application-checks.md"), "utf8");
  // Multi-host install / enable / verify / uninstall + runtime work-ledger guard matrix
  for (const hostToken of [
    "GitHub Copilot",
    "1.0.106-8",
    "Claude Code",
    "2.1.299",
    "Gemini CLI",
    "0.32.1",
    "Codex",
    "planned",
    "Runtime `work-ledger` guards",
    "instructions only",
    "T-M2-7",
    "T-M3-7",
    "T-IR8",
    "unmatched_non_copilot_or_missing_session",
    "scripts/sync-host-core.mjs",
    "scripts/portability-contract.test.mjs",
  ]) {
    assert.ok(appChecks.includes(hostToken), `docs/reference/application-checks.md missing expected M5 token: ${hostToken}`);
  }

  // Supported hosts separates installed verification from <dev-loop-checkout> source validation,
  // and distinguishes CI structural checks from local isolated temporary-home CLI runs
  const supportedHosts = section(appChecks, "## Supported hosts");
  assert.doesNotMatch(supportedHosts, /claude plugin validate --strict \./);
  assert.doesNotMatch(supportedHosts, /gemini extensions validate \./);
  assert.match(supportedHosts, /claude plugin validate --strict <dev-loop-checkout>/);
  assert.match(supportedHosts, /gemini extensions validate <dev-loop-checkout>/);
  assert.doesNotMatch(supportedHosts, /harness checks run in CI\b/i);
  assert.match(supportedHosts, /CI runs structural/i);

  // Objective infra-review telemetry distinguishes available ~/.copilot/session-state with unmatched PRs from absent session-state (unavailable / sessions_unavailable)
  const telemetrySection = section(appChecks, "## Objective infra-review telemetry");
  assert.match(telemetrySection, /unmatched_non_copilot_or_missing_session/);
  assert.match(telemetrySection, /unavailable/);
  assert.match(telemetrySection, /sessions_unavailable/);

  // Only one Rule/check map table exists across README.md and docs/reference/application-checks.md
  const readmeMapHeadings = [...readme.matchAll(/^## Rule\/check map$/gm)];
  const refMapHeadings = [...appChecks.matchAll(/^## Rule\/check map$/gm)];
  assert.equal(readmeMapHeadings.length + refMapHeadings.length, 1, "expected exactly one ## Rule/check map section across README.md and docs/reference/application-checks.md");
  assert.equal(refMapHeadings.length, 1, "docs/reference/application-checks.md must have ## Rule/check map");
  const ruleMap = appChecks.split("## Rule/check map")[1]?.split(/\n#{2,3} /)[0] ?? "";
  assert.ok(ruleMap.includes(".claude-plugin/hooks.json"));
  assert.ok(ruleMap.includes("gemini-extension.json"));
  assert.ok(ruleMap.includes("dev-loop-context.md"));
  assert.ok(ruleMap.includes("unmatched_non_copilot_or_missing_session"));

  assert.deepEqual(checkMod.checkRepo(REPO_ROOT), []);
});

test("host capability matrix and copilot/claude/gemini guides synchronize happy-flow video privacy, standalone URL, and local chat fallbacks", () => {
  const hostsReadme = readFileSync(join(REPO_ROOT, "skills/dev-loop/references/hosts/README.md"), "utf8");
  const copilotHost = readFileSync(join(REPO_ROOT, "skills/dev-loop/references/hosts/copilot.md"), "utf8");
  const claudeHost = readFileSync(join(REPO_ROOT, "skills/dev-loop/references/hosts/claude.md"), "utf8");
  const geminiHost = readFileSync(join(REPO_ROOT, "skills/dev-loop/references/hosts/gemini.md"), "utf8");

  for (const [name, doc] of [
    ["hosts/README.md", hostsReadme],
    ["copilot.md", copilotHost],
    ["claude.md", claudeHost],
    ["gemini.md", geminiHost],
  ]) {
    assert.match(doc, /happy-flow video/i, `${name} must cover happy-flow video evidence`);
    assert.match(doc, /start.*transition.*end|frames across/i, `${name} must require multi-frame video privacy inspection`);
    assert.match(doc, /personal data.*secret|personal-data.*secret/is, `${name} must inspect for personal data and secrets`);
    assert.match(doc, /Please check/i, `${name} must require the local video path in Step-8 Please check when unuploaded`);
    assert.match(
      doc,
      /personal data, secrets?, or machine-specific local OS-username paths/i,
      `${name} must forbid personal data, secrets, and local OS-username paths in ## Screenshots reasons`,
    );
  }

  for (const [name, doc] of [
    ["hosts/README.md", hostsReadme],
    ["copilot.md", copilotHost],
  ]) {
    assert.match(doc, /user-attachments\/assets\//, `${name} must document standalone user-attachments/assets/ video URLs`);
    assert.match(doc, /alone on its own.*line|own paragraph line/i, `${name} must place video URLs alone on their own paragraph line`);
    assert.match(doc, /!\[\.\.\.\]|<img/, `${name} must forbid wrapping video URLs in ![...] or <img>`);
  }

  assert.match(
    hostsReadme,
    /uninspectable|cannot inspect/i,
    "hosts/README.md must block uninspectable media uploads",
  );
  assert.match(
    copilotHost,
    /publish_chat_update.*only when.*passed.*inspection|passed.*inspection.*publish_chat_update/is,
    "copilot.md must restrict publish_chat_update to privacy-cleared videos",
  );
  assert.match(
    copilotHost,
    /never.*publish_chat_update.*personal data, secrets?, or uninspectable|do not.*publish_chat_update.*privacy|never attach privacy-blocked or uninspectable/is,
    "copilot.md must forbid publish_chat_update on privacy-blocked or uninspectable videos",
  );
  assert.match(
    copilotHost,
    /always.*Please check|and give the exact local.*Please check/is,
    "copilot.md must always require the local video path in Step-8 Please check when PR upload is skipped",
  );

  for (const [name, doc] of [
    ["hosts/README.md", hostsReadme],
    ["claude.md", claudeHost],
    ["gemini.md", geminiHost],
  ]) {
    assert.match(doc, /delete the empty.*table/i, `${name} must delete the empty HTML table when no screenshot is uploaded`);
    assert.match(doc, /not uploaded: github-pr-media skill is unavailable on this host/, `${name} must preserve the exact unavailable-skill fallback text`);
    assert.match(doc, /ready/i, `${name} must preserve readiness when the local happy-flow video exists`);
  }
});

test("T-OSS-M1-1: checkRepo enforces manifest license validation and parity across all host and marketplace manifests", () => {
  // 1. Minimal fixtures omitting license still pass, while child-only license without plugin.json license faults
  withFixtureRepo((dir) => {
    assert.deepEqual(checkMod.checkRepo(dir), []);

    mkdirSync(join(dir, ".claude-plugin"), { recursive: true });
    writeFileSync(
      join(dir, ".claude-plugin/plugin.json"),
      JSON.stringify({ name: "dev-loop", version: "0.5.13", license: "MIT" }),
    );
    const childOnlyFaults = checkMod.checkRepo(dir);
    assert.ok(
      childOnlyFaults.some((f) => f.includes(".claude-plugin/plugin.json") && f.includes("license")),
      `expected fault when child manifest sets license without plugin.json license, got: ${childOnlyFaults.join("; ")}`,
    );
  });

  // 2. Blank, whitespace-padded, or non-string plugin.json license faults
  for (const badLicense of ["", "   ", " MIT ", 123, null]) {
    withFixtureRepo((dir) => {
      writeFileSync(
        join(dir, "plugin.json"),
        JSON.stringify({
          $schema: "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
          name: "dev-loop",
          version: "0.5.13",
          license: badLicense,
        }),
      );
      const faults = checkMod.checkRepo(dir);
      assert.ok(
        faults.some((f) => f.startsWith("plugin.json:") && f.includes("license")),
        `expected plugin.json license fault for ${JSON.stringify(badLicense)}, got: ${faults.join("; ")}`,
      );
    });
  }

  // 3. When plugin.json sets "MIT", all present host and marketplace manifests must match "MIT"
  withFixtureRepo((dir) => {
    mkdirSync(join(dir, ".claude-plugin"), { recursive: true });
    mkdirSync(join(dir, ".codex-plugin"), { recursive: true });
    writeFileSync(join(dir, "dev-loop-context.md"), CORE_BODY);

    const writeAligned = () => {
      writeFileSync(
        join(dir, "plugin.json"),
        JSON.stringify({
          $schema: "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
          name: "dev-loop",
          version: "0.5.13",
          license: "MIT",
        }),
      );
      writeFileSync(
        join(dir, ".github/plugin/marketplace.json"),
        JSON.stringify({
          name: "dev-loop",
          metadata: { version: "0.5.13" },
          plugins: [{ name: "dev-loop", version: "0.5.13", license: "MIT" }],
        }),
      );
      writeFileSync(
        join(dir, ".claude-plugin/plugin.json"),
        JSON.stringify({ name: "dev-loop", version: "0.5.13", license: "MIT" }),
      );
      writeFileSync(
        join(dir, ".claude-plugin/marketplace.json"),
        JSON.stringify({
          name: "dev-loop",
          metadata: { version: "0.5.13" },
          plugins: [{ name: "dev-loop", version: "0.5.13", license: "MIT" }],
        }),
      );
      writeFileSync(
        join(dir, ".codex-plugin/plugin.json"),
        JSON.stringify({ name: "dev-loop", version: "0.5.13", license: "MIT" }),
      );
      writeFileSync(
        join(dir, "gemini-extension.json"),
        JSON.stringify({ name: "dev-loop", version: "0.5.13", contextFileName: "dev-loop-context.md", license: "MIT" }),
      );
    };

    writeAligned();
    assert.deepEqual(checkMod.checkRepo(dir), []);

    for (const [relPath, driftedContent] of [
      [
        ".github/plugin/marketplace.json",
        { name: "dev-loop", metadata: { version: "0.5.13" }, plugins: [{ name: "dev-loop", version: "0.5.13" }] },
      ],
      [
        ".github/plugin/marketplace.json",
        {
          name: "dev-loop",
          license: "MIT",
          metadata: { version: "0.5.13" },
          plugins: [{ name: "dev-loop", version: "0.5.13", license: "MIT" }],
        },
      ],
      [".claude-plugin/plugin.json", { name: "dev-loop", version: "0.5.13", license: "Apache-2.0" }],
      [
        ".claude-plugin/marketplace.json",
        { name: "dev-loop", metadata: { version: "0.5.13" }, plugins: [{ name: "dev-loop", version: "0.5.13", license: "BSD-3-Clause" }] },
      ],
      [
        ".claude-plugin/marketplace.json",
        {
          name: "dev-loop",
          license: "MIT",
          metadata: { version: "0.5.13" },
          plugins: [{ name: "dev-loop", version: "0.5.13", license: "MIT" }],
        },
      ],
      [".codex-plugin/plugin.json", { name: "dev-loop", version: "0.5.13" }],
      ["gemini-extension.json", { name: "dev-loop", version: "0.5.13", contextFileName: "dev-loop-context.md" }],
    ]) {
      writeAligned();
      writeFileSync(join(dir, relPath), JSON.stringify(driftedContent));
      const faults = checkMod.checkRepo(dir);
      assert.ok(
        faults.some((f) => f.startsWith(`${relPath}:`) && f.includes("license")),
        `expected license drift fault on ${relPath}, got: ${faults.join("; ")}`,
      );
    }
  });

  // 4. Real repository manifests all declare "MIT" at >= 0.5.26 and CHANGELOG.md documents 0.5.26
  const rootPlugin = JSON.parse(readFileSync(join(REPO_ROOT, "plugin.json"), "utf8"));
  const ghMarket = JSON.parse(readFileSync(join(REPO_ROOT, ".github/plugin/marketplace.json"), "utf8"));
  const claudePlugin = JSON.parse(readFileSync(join(REPO_ROOT, ".claude-plugin/plugin.json"), "utf8"));
  const claudeMarket = JSON.parse(readFileSync(join(REPO_ROOT, ".claude-plugin/marketplace.json"), "utf8"));
  const geminiExt = JSON.parse(readFileSync(join(REPO_ROOT, "gemini-extension.json"), "utf8"));

  assert.equal(rootPlugin.license, "MIT");
  assert.equal(ghMarket.plugins[0]?.license, "MIT");
  assert.equal(claudePlugin.license, "MIT");
  assert.equal(claudeMarket.plugins[0]?.license, "MIT");
  assert.equal(geminiExt.license, "MIT");
  assert.equal(ghMarket.license, undefined, "top-level .github/plugin/marketplace.json should keep license inside plugins[0]");
  assert.equal(claudeMarket.license, undefined, "top-level .claude-plugin/marketplace.json must not set license (claude --strict)");

  const changelog = readFileSync(join(REPO_ROOT, "CHANGELOG.md"), "utf8");
  assert.match(changelog, /^## 0\.5\.26\b/m);
});

test("T-OSS-M1-2: repository includes MIT LICENSE, scoped .gitignore, community guides, FUNDING.yml, and valid GitHub issue/PR templates", () => {
  const license = readFileSync(join(REPO_ROOT, "LICENSE"), "utf8");
  assert.match(license, /^MIT License\b/m);
  assert.match(license, /Copyright \(c\) 2026 Divy Dwivedi/);
  assert.match(license, /Permission is hereby granted, free of charge/);

  assert.equal(existsSync(join(REPO_ROOT, ".gitignore")), true, ".gitignore must exist at repo root");
  for (const ignoredPath of [
    ".DS_Store",
    "nested/.DS_Store",
    "node_modules/pkg/index.js",
    ".superpowers/sdd/plan/progress.md",
    ".env",
    ".env.local",
    "nested/.env.production",
    "debug.log",
    "logs/run.log",
  ]) {
    const res = spawnSync("git", ["check-ignore", "--no-index", "-q", ignoredPath], {
      cwd: REPO_ROOT,
      env: sanitizedEnv(),
    });
    assert.equal(res.status, 0, `expected .gitignore to ignore ${ignoredPath}`);
  }
  for (const trackedPath of [
    "docs/superpowers/plans/example.md",
    "docs/superpowers/specs/example-design.md",
    ".github/workflows/check.yml",
    "plugin.json",
  ]) {
    const res = spawnSync("git", ["check-ignore", "--no-index", "-q", trackedPath], {
      cwd: REPO_ROOT,
      env: sanitizedEnv(),
    });
    assert.equal(res.status, 1, `expected .gitignore NOT to ignore ${trackedPath}`);
  }

  const contributing = readFileSync(join(REPO_ROOT, "CONTRIBUTING.md"), "utf8");
  assert.match(contributing, /node scripts\/check\.mjs/);
  assert.match(contributing, /CHANGELOG\.md/);
  assert.match(contributing, /\b400\b/);
  assert.match(contributing, /com\.github\.copilot\/rules\/core\.mdc/);
  assert.doesNotMatch(contributing, /\/Users\/|\/home\//);

  const security = readFileSync(join(REPO_ROOT, "SECURITY.md"), "utf8");
  assert.match(security, /https:\/\/github\.com\/divydvd\/dev-loop\/security\/advisories\/new/);
  assert.match(security, /instructions?.*not.*sandbox|not a runtime sandbox|instruction-only/is);
  assert.doesNotMatch(security, /\/Users\/|\/home\//);

  const funding = readFileSync(join(REPO_ROOT, ".github/FUNDING.yml"), "utf8");
  assert.match(funding, /^github:\s*\[divydvd\]\s*$/m);
  assert.match(funding, /^buy_me_a_coffee:\s*divydwivedi\s*$/m);

  for (const formName of ["bug_report.yml", "feature_request.yml"]) {
    const raw = readFileSync(join(REPO_ROOT, ".github/ISSUE_TEMPLATE", formName), "utf8");
    assert.doesNotMatch(raw, /\t/, `${formName} must use spaces, not tabs`);
    assert.match(raw, /^name:\s+\S+/m, `${formName} missing name`);
    assert.match(raw, /^description:\s+\S+/m, `${formName} missing description`);
    assert.match(raw, /^title:\s+\S+/m, `${formName} missing title`);
    assert.match(raw, /^body:\s*$/m, `${formName} missing body array`);
    const ids = [...raw.matchAll(/^\s+id:\s+([a-z0-9_-]+)\s*$/gm)].map((m) => m[1]);
    assert.ok(ids.length >= 2, `${formName} must declare at least 2 input field ids`);
    assert.equal(new Set(ids).size, ids.length, `${formName} has duplicate input field ids`);
    const labels = [...raw.matchAll(/^\s+label:\s+\S+/gm)];
    assert.equal(labels.length, ids.length, `${formName} must pair each input id with an attributes.label`);
  }

  const issueConfig = readFileSync(join(REPO_ROOT, ".github/ISSUE_TEMPLATE/config.yml"), "utf8");
  assert.doesNotMatch(issueConfig, /\t/);
  assert.match(issueConfig, /^blank_issues_enabled:\s+(true|false)\s*$/m);

  const prTemplate = readFileSync(join(REPO_ROOT, ".github/PULL_REQUEST_TEMPLATE.md"), "utf8");
  assert.match(prTemplate, /node scripts\/check\.mjs/);
  assert.match(prTemplate, /CHANGELOG\.md/);
  assert.match(prTemplate, /skills\/dev-loop\/assets\/pr-body\.md/);

  for (const m1RelPath of [
    "LICENSE",
    ".gitignore",
    "CONTRIBUTING.md",
    "SECURITY.md",
    ".github/FUNDING.yml",
    ".github/ISSUE_TEMPLATE/bug_report.yml",
    ".github/ISSUE_TEMPLATE/feature_request.yml",
    ".github/ISSUE_TEMPLATE/config.yml",
    ".github/PULL_REQUEST_TEMPLATE.md",
    "docs/superpowers/specs/2026-12-05-oss-community-launch-m1-design.md",
    "docs/superpowers/plans/2026-12-05-oss-hygiene-m1.md",
    "docs/superpowers/plans/2026-12-06-buy-me-a-coffee-sponsor-tiers.md",
  ]) {
    const content = readFileSync(join(REPO_ROOT, m1RelPath), "utf8");
    assert.doesNotMatch(
      content,
      /\/Users\/|\/home\/|\/Volumes\/|C:\\Users\\/,
      `${m1RelPath} must not contain machine-specific local user paths`,
    );
  }
});

test("T-OSS-M1-3: git index tracks zero .superpowers files and README.md omits stale private-repo claim", () => {
  const trackedSuperpowers = spawnSync("git", ["ls-files", ".superpowers"], {
    cwd: REPO_ROOT,
    env: sanitizedEnv(),
    encoding: "utf8",
  });
  assert.equal(trackedSuperpowers.status, 0);
  assert.equal(
    trackedSuperpowers.stdout.trim(),
    "",
    `expected zero tracked .superpowers files, got: ${trackedSuperpowers.stdout.trim()}`,
  );

  // Verify non-no-index git check-ignore also ignores the formerly tracked file now that it is untracked
  const realIgnoreCheck = spawnSync(
    "git",
    ["check-ignore", "-q", ".superpowers/sdd/2026-10-30-local-maven-recovery/progress.md"],
    { cwd: REPO_ROOT, env: sanitizedEnv() },
  );
  assert.equal(
    realIgnoreCheck.status,
    0,
    "expected git check-ignore (with index) to ignore untracked .superpowers ledger",
  );

  const readme = readFileSync(join(REPO_ROOT, "README.md"), "utf8");
  assert.doesNotMatch(readme, /This repo is private/i);
});

test("T-OSS-M3-1: concise conversion README.md (< 180 lines) covers badges, Mermaid diagram, npx init/metrics, owner-only work-ledger, and Sponsors", () => {
  const readme = readFileSync(join(REPO_ROOT, "README.md"), "utf8");
  const lineCount = readme.split(/\r?\n/).length;
  assert.ok(lineCount < 180, `expected README.md < 180 lines, got ${lineCount}`);
  assert.match(readme, /actions\/workflows\/check\.yml/);
  assert.match(readme, /\(LICENSE\)/);
  assert.match(readme, /node.*20|>=.*20/i);
  const topSponsorBadge = "[![Sponsor](https://img.shields.io/badge/Sponsor-divydvd-ea4aaa.svg)](https://github.com/sponsors/divydvd)";
  const topBmacBadge =
    "[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-%245-FFDD00?logo=buy-me-a-coffee&logoColor=black)](https://buymeacoffee.com/divydwivedi)";
  const topSponsorIdx = readme.indexOf(topSponsorBadge);
  const topBmacIdx = readme.indexOf(topBmacBadge);
  const demoIdx = readme.indexOf("![dev-loop terminal demo](docs/assets/demo.gif)");
  assert.ok(topSponsorIdx !== -1, "README.md missing top Sponsor badge");
  assert.ok(
    topBmacIdx > topSponsorIdx && topBmacIdx < demoIdx,
    "README.md must place the Buy Me a Coffee badge right after the top Sponsor badge and before demo.gif",
  );
  const sponsorSection = section(readme, "## Sponsor");
  assert.match(sponsorSection, /https:\/\/github\.com\/sponsors\/divydvd/);
  assert.match(sponsorSection, /https:\/\/buymeacoffee\.com\/divydwivedi/);
  assert.match(sponsorSection, /Buy me a coffee/i);
  assert.match(sponsorSection, /\$5.*one-time|one-time.*\$5/i);
  assert.match(sponsorSection, /Community Supporter/);
  assert.match(sponsorSection, /\$5\s*\/\s*month/);
  assert.match(sponsorSection, /Featured Backer/);
  assert.match(sponsorSection, /\$15\s*\/\s*month/);
  assert.match(sponsorSection, /3`?\s*coffees.*\$15|\$15.*3`?\s*coffees/i);
  assert.match(sponsorSection, /Supporters/);
  assert.match(sponsorSection, /priority triage/i);
  assert.match(readme, /```mermaid\r?\n/);
  assert.match(readme, /copilot plugin disable superpowers@superpowers-marketplace/);
  assert.match(readme, /copilot plugin disable dev-loop@dev-loop/);
  assert.match(readme, /claude plugin disable superpowers@superpowers-marketplace/);
  assert.match(readme, /claude plugin disable dev-loop@dev-loop/);
  assert.match(readme, /npx github:divydvd\/dev-loop init --host copilot/);
  assert.match(readme, /npx github:divydvd\/dev-loop init --host claude/);
  assert.match(readme, /npx github:divydvd\/dev-loop init --host gemini/);
  assert.match(readme, /trust/i);
  assert.match(readme, /copilot instruction list/);
  assert.match(readme, /copilot skill list/);
  assert.match(readme, /npx github:divydvd\/dev-loop metrics --repo <owner\/repo> --days 7/);
  assert.match(readme, /\| Work-ledger source \| `tools\/work-ledger\/` \|/);
  assert.match(readme, /optional,\s*advanced\s+owner-only/i);
  assert.match(readme, /@github\/copilot-sdk\/extension/);
  for (const ref of ["docs/reference/application-checks.md", "CONTRIBUTING.md", "SECURITY.md", "CHANGELOG.md"]) {
    assert.ok(readme.includes(ref), `README.md must link ${ref}`);
  }
});

test("T-OSS-M3-2: every relative Markdown link and anchor in README.md, reference docs, community docs, and skills resolves on disk within startup budget", () => {
  const stripFencedCode = (md) => md.replace(/```[\s\S]*?```/g, "");
  const githubSlug = (heading) =>
    heading
      .trim()
      .toLowerCase()
      .replace(/[`*_~]/g, "")
      .replace(/[^\w\s-]/g, "")
      .replace(/\s+/g, "-");
  const extractHeadingSlugs = (md) =>
    new Set([...stripFencedCode(md).matchAll(/^#{1,6}\s+(.+)$/gm)].map((m) => githubSlug(m[1])));

  for (const relDoc of [
    "README.md",
    "docs/reference/application-checks.md",
    "AGENTS.md",
    "CONTRIBUTING.md",
    "SECURITY.md",
    "docs/launch/show-hn.md",
    "skills/infra-review/SKILL.md",
  ]) {
    const absDoc = join(REPO_ROOT, relDoc);
    assert.ok(existsSync(absDoc), `missing required documentation file: ${relDoc}`);
    const rawDoc = readFileSync(absDoc, "utf8");
    const body = stripFencedCode(rawDoc);
    for (const [, rawTarget] of body.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
      const target = rawTarget.trim().split(/\s+/)[0];
      if (!target || /^(?:https?:|mailto:)/i.test(target)) continue;
      const [relPath, anchor] = target.split("#");
      const resolved = relPath ? resolve(dirname(absDoc), relPath) : absDoc;
      assert.ok(existsSync(resolved), `${relDoc} has broken relative link "${rawTarget}" -> ${resolved}`);
      if (anchor) {
        const slugs = extractHeadingSlugs(readFileSync(resolved, "utf8"));
        assert.ok(slugs.has(anchor.toLowerCase()), `${relDoc} has broken heading anchor "#${anchor}" in ${resolved}`);
      }
    }
  }

  for (const relManifestDoc of ["docs/reference/application-checks.md", "CONTRIBUTING.md", "skills/infra-review/SKILL.md"]) {
    const text = readFileSync(join(REPO_ROOT, relManifestDoc), "utf8");
    for (const manifest of [
      "plugin.json",
      ".github/plugin/marketplace.json",
      ".claude-plugin/plugin.json",
      ".claude-plugin/marketplace.json",
      "gemini-extension.json",
      "package.json",
    ]) {
      assert.ok(text.includes(manifest), `${relManifestDoc} must list synchronized manifest ${manifest}`);
    }
  }
  const changeSection = section(readFileSync(join(REPO_ROOT, "docs/reference/application-checks.md"), "utf8"), "## Change the plugin");
  assert.ok(changeSection.includes("package.json"), "docs/reference/application-checks.md ## Change the plugin must include package.json");

  const agentsMd = readFileSync(join(REPO_ROOT, "AGENTS.md"), "utf8");
  const coreMdc = readFileSync(join(REPO_ROOT, "com.github.copilot/rules/core.mdc"), "utf8");
  assert.match(agentsMd, /docs\/reference\/application-checks\.md/);
  const startupBytes = Buffer.byteLength(agentsMd, "utf8") + Buffer.byteLength(coreMdc, "utf8");
  assert.ok(startupBytes <= 15_000, `AGENTS.md + core.mdc (${startupBytes} B) must stay <= 15,000 B`);
});

test("T-OSS-M3-3: launch kit (demo.tape and show-hn.md) has verified repo facts, zero local machine paths, and 0.5.28 manifest/changelog parity", () => {
  const tapePath = join(REPO_ROOT, "docs/assets/demo.tape");
  const showHnPath = join(REPO_ROOT, "docs/launch/show-hn.md");
  assert.ok(existsSync(tapePath), "missing docs/assets/demo.tape");
  assert.ok(existsSync(showHnPath), "missing docs/launch/show-hn.md");

  const tape = readFileSync(tapePath, "utf8");
  assert.match(tape, /^Output\s+/m);
  assert.match(tape, /npm_config_yes=true/);
  assert.match(tape, /PS1=/);
  assert.match(tape, /trap\s+/);
  assert.doesNotMatch(tape, /\bls\s+-[a-z]*l/i, "demo.tape must not use ls -l / ls -la which prints host usernames");
  assert.match(tape, /npx github:divydvd\/dev-loop init --host copilot/);
  assert.match(tape, /npx github:divydvd\/dev-loop metrics/);

  const showHn = readFileSync(showHnPath, "utf8");
  assert.match(showHn, /Show HN:/);
  assert.match(showHn, /gh repo edit divydvd\/dev-loop/);
  assert.match(showHn, /--add-topic/);
  assert.match(showHn, /repos\/divydvd\/dev-loop\/private-vulnerability-reporting/);
  for (const fact of ["44", "7,798", "15,000", "1.0.106-8", "2.1.299", "0.32.1", "14", "90.0%", "skeptic-judge"]) {
    assert.ok(showHn.includes(fact), `docs/launch/show-hn.md missing verified fact: ${fact}`);
  }

  const localPathPattern = new RegExp(["/(?:Users|home|Volumes)/", "C:\\\\Users\\\\"].join("|"));
  for (const relPath of ["README.md", "docs/reference/application-checks.md", "docs/assets/demo.tape", "docs/launch/show-hn.md"]) {
    const content = readFileSync(join(REPO_ROOT, relPath), "utf8");
    assert.doesNotMatch(content, localPathPattern, `${relPath} must not contain local machine paths`);
  }

  const pluginJson = JSON.parse(readFileSync(join(REPO_ROOT, "plugin.json"), "utf8"));
  const pkgJson = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8"));
  assert.match(pluginJson.version, /^\d+\.\d+\.\d+$/);
  assert.equal(pkgJson.version, pluginJson.version);

  const changelog = readFileSync(join(REPO_ROOT, "CHANGELOG.md"), "utf8");
  assert.match(changelog, new RegExp(`^## ${pluginJson.version.replaceAll(".", "\\.")} \\(`, "m"));
  assert.match(changelog, /^## 0\.5\.30 \(2026-12-06\)$/m);
  assert.match(changelog, /^## 0\.5\.29 \(2026-12-06\)$/m);
  assert.match(changelog, /^## 0\.5\.28 \(2026-12-05\)$/m);
  assert.match(changelog, /^## 0\.5\.27 \(2026-12-05\)$/m);
  assert.match(changelog, /^## 0\.5\.26 \(2026-12-05\)$/m);
  assert.deepEqual(checkMod.checkRepo(REPO_ROOT), []);
});

test("T-OSS-DEMO-1: rendered docs/assets/demo.gif is a valid 1100x640 GIF with TMPDIR=/tmp tape hygiene and top-of-README embed", () => {
  const tape = readFileSync(join(REPO_ROOT, "docs/assets/demo.tape"), "utf8");
  assert.match(tape, /\bTMPDIR=\/tmp\b/, "demo.tape must force TMPDIR=/tmp so mktemp never prints host user paths");
  assert.match(tape, /\bmktemp\s+-d\s+\/tmp\//, "demo.tape must pass an explicit /tmp/ template to mktemp -d on macOS/BSD");
  assert.doesNotMatch(tape, /^Type\s+"[^"]*\\"/m, "demo.tape must use backtick Type strings instead of backslash-escaped quotes");

  const gifPath = join(REPO_ROOT, "docs/assets/demo.gif");
  assert.ok(existsSync(gifPath), "missing rendered docs/assets/demo.gif");
  const gifStat = lstatSync(gifPath);
  assert.ok(gifStat.isFile() && !gifStat.isSymbolicLink(), "docs/assets/demo.gif must be a regular file");
  assert.ok(gifStat.size > 10_240, `expected docs/assets/demo.gif > 10 KB, got ${gifStat.size} B`);

  const gifBuf = readFileSync(gifPath);
  const magic = gifBuf.subarray(0, 6).toString("ascii");
  assert.ok(magic === "GIF89a" || magic === "GIF87a", `expected GIF87a/GIF89a header, got ${JSON.stringify(magic)}`);
  assert.equal(gifBuf.readUInt16LE(6), 1100, "expected demo.gif logical width 1100");
  assert.equal(gifBuf.readUInt16LE(8), 640, "expected demo.gif logical height 640");
  assert.equal(gifBuf[gifBuf.length - 1], 0x3b, "expected GIF trailer byte 0x3b");

  const readme = readFileSync(join(REPO_ROOT, "README.md"), "utf8");
  const embedIdx = readme.indexOf("![dev-loop terminal demo](docs/assets/demo.gif)");
  const sponsorBadgeIdx = readme.indexOf("https://github.com/sponsors/divydvd");
  const whyIdx = readme.indexOf("## Why dev-loop");
  assert.ok(embedIdx !== -1, "README.md must embed ![dev-loop terminal demo](docs/assets/demo.gif)");
  assert.ok(embedIdx > sponsorBadgeIdx && embedIdx < whyIdx, "demo.gif embed must appear below badges/intro and before ## Why dev-loop");
});





