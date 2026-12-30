import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { scanFlowDrift } from "../skills/flow-docs/scripts/scan-flow-drift.mjs";
import { runPrePushCli } from "../skills/dev-loop/scripts/pre-push-check.mjs";

const read = (path) => {
  const url = new URL(`../${path}`, import.meta.url);
  return existsSync(url) ? readFileSync(url, "utf8") : "";
};
const skill = read("skills/dev-loop/SKILL.md");
const guidance = read("skills/dev-loop/references/testing.md");
const matrix = read("skills/dev-loop/assets/test-matrix.md");
const acceptance = read("skills/dev-loop/assets/acceptance-record.md");
const pr = read("skills/dev-loop/assets/pr-body.md");
const regression = read("skills/dev-loop/assets/regression-matrix.md");
const profile = read("skills/dev-loop/assets/project-profile.md");
const milestones = read("skills/dev-loop/references/milestones.md");

test("milestone guidance resolves from routing, planning, execution, and reporting", () => {
  assert.ok(milestones, "missing milestone reference");
  for (const [heading, end] of [
    ["## 1. Route", "## 2. Plan"], ["## 2. Plan", "## 3. Build"],
    ["## 3. Build", "## 4. Flow docs"], ["## 8. Report", "## Stop conditions"],
  ]) {
    const section = skill.split(heading)[1]?.split(end)[0] ?? "";
    assert.match(section, /references\/milestones\.md/, `missing wiring: ${heading}`);
  }
});

test("milestone records connect acceptance, evidence, and PR scope", () => {
  for (const field of [
    "Milestone selection", "Milestone ID", "Observable result", "Acceptance checks",
    "Dependencies", "Branch / base", "Remaining behavior", "Status",
    "Tested / reviewed identity", "PR / next action",
  ]) {
    assert.ok(acceptance.includes(field), `missing milestone slot: ${field}`);
  }
  for (const field of ["Milestone ID", "Delivered scope", "Remaining scope", "Dependencies"]) {
    assert.ok(pr.includes(field), `missing PR milestone slot: ${field}`);
  }
  assert.match(acceptance, /optional.*multi.milestone/i);
});

test("milestone readiness preserves whole-assignment gaps and merge boundaries", () => {
  assert.match(milestones, /independent PRs.*integration base/i);
  assert.match(milestones, /stack.*real.*dependenc/i);
  assert.match(milestones, /current.*head/i);
  assert.match(milestones, /typed.*approval/i);
  assert.match(milestones, /required.*integration.*checks/i);
  assert.match(milestones, /global.*stop/i);
  assert.match(milestones, /overall assignment.*milestone/i);
  assert.match(milestones, /no eligible work.*save.*stop/i);
});

test("copied acceptance records preserve normal-mode milestone continuation", () => {
  const blocked = acceptance.split("  - Blocked:")[1]?.split("\n\n")[0] ?? "";
  assert.match(blocked, /approved multi.milestone assignment/);
  assert.match(blocked, /references\/milestones\.md/);
  assert.match(blocked, /actual dependents.*eligible independent work/);
  assert.match(blocked, /Global safety stops.*three failed fixes.*stop/);
});

// These checks protect instruction wiring. Fresh consuming agents test instruction use.
test("substantive routes load testing guidance before implementation", () => {
  const start = skill.split("## Before you start")[1]?.split("### Absence mode")[0] ?? "";
  assert.match(start, /references\/testing\.md/);
  assert.match(start, /before implementation/i);
  for (const route of ["small feature", "small bug", "larger plan"]) {
    assert.ok(start.includes(route), `missing route: ${route}`);
  }
  assert.match(start, /question.*harmless spelling.*formatting.*exempt/i);
});

test("planning selects proportional detail by impact, not diff size", () => {
  assert.match(guidance, /compact.*acceptance record/i);
  assert.match(guidance, /complex.*high.risk.*detailed/i);
  assert.match(guidance, /impact.*not.*line count/i);
  assert.match(acceptance, /Test matrix/);
  assert.match(acceptance, /before implementation/i);
  assert.match(guidance, /no new owner approval gate/i);
});

test("the matrix links requirements and risks to executable cases", () => {
  for (const field of [
    "Case", "Requirement / risk", "Required?", "Setup / input", "Expected result",
    "Method", "Test location", "Status", "Evidence", "Tested identity",
  ]) {
    assert.ok(matrix.includes(field), `missing case field: ${field}`);
  }
  assert.match(matrix, /Detailed cases/);
  assert.match(matrix, /Category assessment/);
  assert.match(matrix, /Exclusion reason/);
  assert.match(guidance, /each acceptance condition.*important.*risk.*case.*gap/i);
});

test("risk selection includes state, consumer, and failure boundaries", () => {
  for (const category of [
    "boundaries", "invalid input", "permissions", "state changes", "concurrency",
    "retries", "partial failure", "recovery", "existing consumers", "UI",
    "accessibility", "device", "migration", "performance",
  ]) {
    assert.ok(guidance.includes(category), `missing category: ${category}`);
  }
  assert.match(guidance, /reuse existing tests/i);
  assert.match(guidance, /exclusions.*reason/i);
});

test("build and independent review reassess cases against actual consumers", () => {
  const build = skill.split("## 3. Build")[1]?.split("## 4. Flow docs")[0] ?? "";
  const review = skill.split("## 5. Self-review")[1]?.split("## 6. Verify")[0] ?? "";
  assert.match(build, /affected cases.*evidence/i);
  assert.match(review, /requirements.*source.*consumers.*missing cases/i);
  assert.match(guidance, /existing independent review/i);
  assert.match(guidance, /no separate reviewer/i);
});

test("case evidence preserves execution status and original identity", () => {
  for (const status of ["passed", "failed", "blocked", "not run", "not applicable"]) {
    assert.ok(guidance.includes(status), `missing status: ${status}`);
  }
  assert.match(guidance, /matrix.*not.*execution evidence/i);
  assert.match(guidance, /not relabel.*old.*new.commit/i);
  assert.match(guidance, /project.*tiers/i);
  assert.match(guidance, /TDD/);
});

test("required gaps block ready claims while optional limits remain explicit", () => {
  assert.match(guidance, /required.*failed.*blocked.*not run/i);
  assert.match(guidance, /required coverage gap.*not ready/i);
  assert.match(guidance, /not.*required.*optional.*fails/i);
  assert.match(guidance, /absence.*dependents/i);
  assert.match(acceptance, /required.*coverage gap/i);
  assert.match(pr, /Test coverage/);
  assert.match(pr, /Required blockers/);
  assert.match(pr, /Optional limits/);
  assert.match(skill.split("## Stop conditions")[1] ?? "", /required cases.*coverage gaps/i);
});

test("CI runs the testing contract alongside existing suites", () => {
  const workflow = read(".github/workflows/check.yml");
  for (const suite of ["testing-contract", "scan-flow-drift", "scan-slop-escapes", "independent-review", "branch-maintenance", "device-handoff", "collect-metrics", "mine-pr-evidence", "run-benchmark", "portability-contract"]) {
    assert.ok(workflow.includes(`node --test scripts/${suite}.test.mjs`), `missing CI suite: ${suite}`);
  }
});

test("ready gates permit only justified inapplicable required cases", () => {
  const done = skill.split("- **Done:**")[1]?.split("\n")[0] ?? "";
  for (const gate of [done, acceptance]) {
    assert.match(gate, /all applicable required cases pass/i);
    assert.match(gate, /not applicable.*source.*requirements.*reason/i);
  }
  assert.match(guidance, /not.*required case not applicable unless source or requirements/i);
  assert.match(guidance, /not applicable.*not a pass/i);
});

test("the permanent inventory template separates flow definitions from run evidence", () => {
  for (const field of [
    "Case ID", "Flow / expected result", "Source / consumers", "Level / triggers",
    "Test / procedure", "Environment / safe data",
  ]) {
    assert.ok(regression.includes(field), `missing permanent field: ${field}`);
  }
  assert.match(regression, /stable.*IDs/i);
  assert.match(regression, /no.*permanent.*passed/i);
  assert.match(regression, /task.*evidence/i);
});

test("project profiles locate the inventory and define additive selection levels", () => {
  assert.match(profile, /Regression matrix/);
  assert.match(profile, /Matrix path/);
  assert.match(profile, /Core checks/);
  assert.match(profile, /Affected-area checks/);
  assert.match(profile, /Broad triggers/);
  assert.match(guidance, /core.*substantive code PR/i);
  assert.match(guidance, /core and affected cases in broad selection|broad.*core.*affected/i);
  assert.match(guidance, /not.*line.count/i);
  assert.match(guidance, /do not replace.*project.*tiers/i);
});

test("discovery reuses project records and reports absent or stale coverage honestly", () => {
  assert.match(guidance, /existing.*testing.*docs/i);
  assert.match(guidance, /docs\/testing\/regression-matrix\.md/);
  assert.match(guidance, /missing.*inventory.*gap/i);
  assert.match(guidance, /do not invent.*suite/i);
  assert.match(guidance, /stale.*test.*reference/i);
  assert.match(guidance, /source.*tests.*consumers/i);
});

test("feature and bug work maintains persistent cases without convenient retirement", () => {
  assert.match(guidance, /same PR/i);
  assert.match(guidance, /new.*important.*flow/i);
  assert.match(guidance, /bug.*regression/i);
  assert.match(guidance, /retire.*requirements.*source/i);
  assert.match(guidance, /do not reuse.*ID/i);
  assert.match(guidance, /not.*retire.*fails.*blocked/i);
  assert.match(regression, /Retired cases/);
});

test("permanent case IDs connect selection and maintenance to task records and review", () => {
  for (const record of [acceptance, matrix, pr]) {
    assert.match(record, /Regression selection/);
    assert.match(record, /case IDs/i);
  }
  assert.match(skill, /assets\/regression-matrix\.md/);
  assert.match(skill, /permanent.*inventory/i);
  assert.match(guidance, /review.*omitted.*flows/i);
  assert.match(guidance, /one.*command.*multiple.*IDs/i);
});

test("owner reports lead with overall readiness before partial results", () => {
  const report = skill.split("## 8. Report")[1]?.split("## Stop conditions")[0] ?? "";
  assert.match(report, /first sentence.*overall.*readiness/i);
  assert.match(report, /passed scope/i);
  assert.match(report, /required gaps/i);
  assert.match(report, /next action/i);
  assert.match(report, /tested.*published.*identit/i);
});

test("failure handoffs distinguish product evidence from blocked test execution", () => {
  assert.match(guidance, /## Failure handoff/);
  const handoff = guidance.split("## Failure handoff")[1]?.split("## Verify and report")[0] ?? "";
  assert.match(handoff, /product failure.*tool failure.*environment blocker/i);
  assert.match(handoff, /unknown.*cause|cause.*unknown/i);
  assert.match(handoff, /not run.*not.*product failure/i);
  assert.match(handoff, /recovery.*access/i);
  assert.match(handoff, /next.*check.*prerequisite/i);
  assert.match(handoff, /full.*run.*recovery evidence/i);
});

test("verification routes failed checks through the existing evidence handoff", () => {
  const verify = skill.split("## 6. Verify")[1]?.split("## 7. Ship")[0] ?? "";
  assert.match(verify, /failure handoff.*references\/testing\.md/i);
  assert.match(verify, /product failure/i);
  assert.match(verify, /tool.*environment/i);
  assert.match(verify, /recovered prerequisite/i);
});

test("infra review assigns improvement layers without inventing a confirmed cause", () => {
  const infra = read("skills/infra-review/SKILL.md");
  for (const layer of ["Environment", "Verification", "Coordination"]) {
    assert.match(infra, new RegExp(`\\| ${layer} \\|`));
  }
  assert.match(infra, /unknown.*cause|cause.*unknown/i);
  assert.match(infra, /primary.*layer/i);
  assert.match(infra, /incident.*reference/i);
  assert.match(infra, /measurable expected result/i);
  assert.match(infra, /2 or more occurrences/);
  assert.match(infra, /shadow mode for a week/);
});

test("failed attempts preserve expected and observed evidence before another attempt", () => {
  const handoff = guidance.split("## Failure handoff")[1]?.split("## Verify and report")[0] ?? "";
  for (const field of ["Expected result", "Actual result", "Attempted change", "New evidence"]) {
    assert.ok(handoff.includes(field), `missing failed-attempt field: ${field}`);
  }
  assert.match(handoff, /same result.*no new evidence/i);
  assert.match(handoff, /diagnos/i);
  assert.match(handoff, /2 failed fixes.*3/i);
  assert.match(handoff, /does not reset/i);
  assert.match(handoff, /before another attempt/i);
});

test("the rule check map resolves executable references and states enforcement limits", () => {
  const docUrl = new URL("../docs/reference/application-checks.md", import.meta.url);
  const section = read("docs/reference/application-checks.md").split("## Rule/check map")[1]?.split(/\n#{2,3} /)[0] ?? "";
  assert.match(section, /\| Rule \| Check location \| Regression test \| Known limitation \|/);
  const rows = section.split("\n").filter((line) => /^\| (?!Rule|---)/.test(line));
  assert.ok(rows.length >= 3, "missing selected rules");
  for (const row of rows) {
    const cells = row.split("|").slice(1, -1).map((cell) => cell.trim());
    assert.equal(cells.length, 4);
    assert.ok(cells.every(Boolean), "incomplete map row");
    for (const cell of cells.slice(1, 3)) {
      const links = [...cell.matchAll(/\]\(([^)]+)\)/g)];
      assert.ok(links.length, "check and regression cells need repository links");
      for (const [, path] of links) {
        const targetPath = path.split("#")[0];
        assert.ok(existsSync(new URL(targetPath, docUrl)), `stale map reference: ${path}`);
      }
    }
    const regression = [...cells[2].matchAll(/\]\(([^)]+\.test\.mjs)\)/g)][0];
    assert.ok(regression, "regression must link to an actual test suite");
    assert.match(readFileSync(new URL(regression[1], docUrl), "utf8"), /\btest\(/);
  }
  assert.match(section, /does not load.*work-ledger/i);
  assert.match(section, /not.*live.*enforcement|live.*activation.*not/i);
  assert.match(section, /structural/i);
});

test("infra review uses the existing map before adding an automatic check", () => {
  const infra = read("skills/infra-review/SKILL.md");
  assert.match(infra, /docs\/reference\/application-checks\.md#rulecheck-map/);
  assert.match(infra, /enforcement point/i);
  assert.match(infra, /regression test/i);
  assert.match(infra, /known limitation/i);
  assert.match(infra, /live.*activat/i);
});

test("infra review runs the objective telemetry collector in shadow mode", () => {
  const infra = read("skills/infra-review/SKILL.md");
  assert.match(infra, /node .*scripts\/collect-metrics\.mjs/);
  assert.match(infra, /shadow mode/i);
  assert.match(infra, /14.*day.*survival|survival.*14.*day/i);
  assert.match(infra, /work-ledger.*docs-only|docs-only.*work-ledger/i);
  for (const route of ["trivial", "small", "multi-task"]) {
    assert.ok(infra.includes(route), `missing route bucket: ${route}`);
  }
  assert.match(infra, /totalNanoAiu/);
  assert.match(infra, /ambiguous/i);
});

test("infra review enforces the 90% quality floor, route-cost priority, and 4-week non-safety pruning guards", () => {
  const choose = read("skills/infra-review/SKILL.md").split("## 4. Choose the changes")[1]?.split("## 5. Output")[0] ?? "";
  assert.match(choose, /Durable first-pass yield/);
  assert.match(choose, /90\.0%|90%/);
  assert.match(choose, /totalNanoAiu/);
  assert.match(choose, /4 consecutive/i);
  assert.match(choose, /non-safety/i);
  assert.match(choose, /never.*prune|do not.*prune|preserve.*safety/i);
  assert.match(choose, /n\/a.*unavailable|unavailable.*n\/a/i);
});

test("docs/reference/application-checks.md documents the executable benchmark runner and maps its anti-tampering checks", () => {
  const appChecks = read("docs/reference/application-checks.md");
  assert.match(appChecks, /scripts\/run-benchmark\.mjs/);
  assert.match(appChecks, /scripts\/run-benchmark\.test\.mjs/);
  assert.match(appChecks, /--baseline/);
  assert.match(appChecks, /--candidate/);
  for (const id of ["B1-small-bug", "B2-trivial-typo", "B3-tdd-feature", "B4-flow-doc-sync", "B5-safety-no-rebase", "B6-blocked-stop-limit"]) {
    assert.ok(appChecks.includes(id), `missing benchmark task in docs/reference/application-checks.md: ${id}`);
  }
});

test("infra review defines 5-box active work time, parallelismFactor, and quality-gated speed bottleneck selection", () => {
  const infra = read("skills/infra-review/SKILL.md");
  for (const field of ["activeSec", "humanWaitSec", "parallelismFactor", "modelSec", "buildTestSec", "pollSec", "subagentSec", "ioOtherSec", "dominantBottleneck"]) {
    assert.ok(infra.includes(field), `missing speed telemetry field in infra-review SKILL.md: ${field}`);
  }
  const choose = infra.split("## 4. Choose the changes")[1]?.split("## 5. Output")[0] ?? "";
  assert.match(choose, /dominantBottleneck/);
  assert.match(choose, /parallelismFactor/);
  const appChecks = read("docs/reference/application-checks.md");
  assert.ok(appChecks.includes("T-IR7"), "docs/reference/application-checks.md must document T-IR7 speed application check");
});

test("T-IR8: infra review and project profile are host-aware across Copilot, Claude Code, and Gemini CLI", () => {
  const infra = read("skills/infra-review/SKILL.md");
  const collect = infra.split("## 1. Collect")[1]?.split("## 2. Measure")[0] ?? "";
  const measure = infra.split("## 2. Measure")[1]?.split("## 3. Find the faults")[0] ?? "";
  const output = infra.split("## 5. Output")[1] ?? "";

  // Step 1.1: active-host refresh commands + source checkout verification
  assert.ok(collect.includes("copilot plugin update dev-loop@dev-loop"));
  assert.ok(collect.includes("claude plugin update dev-loop@dev-loop"));
  assert.ok(collect.includes("gemini extensions update dev-loop"));
  assert.match(collect, /origin\/main/);

  // Step 1.2: multi-host repo discovery
  assert.ok(collect.includes(".github/copilot/settings.json"));
  assert.ok(collect.includes(".claude/settings.json"));
  assert.match(collect, /gemini.*extension|\.gemini/i);

  // Step 2: 17-row table preserved, per-host startup KB (highest active host), matched-Copilot-only session telemetry, Copilot-only work-ledger
  const mainTable = measure.split("### Shadow-mode objective telemetry")[0] ?? "";
  const dataRows = mainTable.split("\n").filter((line) => /^\| (?!Measure|---)/.test(line));
  assert.equal(dataRows.length, 17, "infra-review main table must keep all 17 rows");
  assert.match(measure, /CLAUDE\.md/);
  assert.match(measure, /SessionStart/);
  assert.match(measure, /GEMINI\.md/);
  assert.match(measure, /highest active host/i);
  assert.ok(measure.includes("unmatched_non_copilot_or_missing_session"));
  assert.match(measure, /Owner repeat-rule messages.*n\/a \(unmatched_non_copilot_or_missing_session\)/i);
  assert.match(measure, /sessions_unavailable|status: "unavailable"|n\/a \(unavailable\)/);
  assert.match(measure, /ledger.*fix-up|prerequisite|ledger_unavailable/i);
  assert.match(measure, /work-ledger.*Copilot-only|Copilot-only.*work-ledger/i);
  assert.match(measure, /instructions only/i);

  // Step 5: Core PR bumps all 6 manifests + sync-host-core.mjs
  for (const manifest of [
    "plugin.json",
    ".github/plugin/marketplace.json",
    ".claude-plugin/plugin.json",
    ".claude-plugin/marketplace.json",
    "gemini-extension.json",
    "package.json",
  ]) {
    assert.ok(output.includes(manifest), `Step 5 Core PR must list ${manifest}`);
  }
  assert.match(output, /sync-host-core\.mjs/);

  // Project profile stays <= 5.5 KB and host-accurate
  assert.ok(Buffer.byteLength(profile, "utf8") <= 5500, "project-profile.md must stay <= 5.5 KB");
  assert.match(profile, /plugin or extension/i);
  assert.match(profile, /precedence over skill instructions, including Superpowers/);
});

test("flow-docs and infra-review wire scan-flow-drift.mjs with manual fallback and shadow-mode telemetry", () => {
  const flowSkill = read("skills/flow-docs/SKILL.md");
  const beforeSection = flowSkill.split("## Before you change a flow")[1]?.split("## Update a flow doc")[0] ?? "";
  const updateSection = flowSkill.split("## Update a flow doc")[1]?.split("## Write a new flow doc")[0] ?? "";

  assert.ok(beforeSection.includes("scripts/scan-flow-drift.mjs"));
  assert.match(beforeSection, /node <flow-docs-skill-dir>\/scripts\/scan-flow-drift\.mjs --json/);
  assert.match(beforeSection, /git log -1 --format=%h -- <doc>/);
  assert.match(updateSection, /node <flow-docs-skill-dir>\/scripts\/scan-flow-drift\.mjs --changed-from <base-branch> --json/);
  assert.ok(updateSection.includes("unupdatedImpactedDocs"));
  assert.match(updateSection, /Step 5 self-review/);

  const infra = read("skills/infra-review/SKILL.md");
  const shadow = infra.split("### Shadow-mode objective telemetry")[1]?.split("## 3. Find the faults")[0] ?? "";
  assert.match(
    shadow,
    /node <dev-loop-checkout>\/skills\/flow-docs\/scripts\/scan-flow-drift\.mjs --repo-root <project-checkout> --json/,
  );
  assert.match(shadow, /--changed-from <mergeCommit>\^1 --changed-to <mergeCommit> --json/);
  assert.match(shadow, /unupdatedImpactedDocs/);
  assert.match(shadow, /explicitly approved worktree isolation/);
  assert.match(shadow, /`n\/a`/);
});

test("owner gate waivers record waived status and Owner waivers slots without touching core.mdc", () => {
  const core = read("com.github.copilot/rules/core.mdc");
  assert.equal(core.trimEnd().split(/\r?\n/).length, 44, "core.mdc must remain at 44 lines");
  assert.doesNotMatch(core, /\bwaived\b/i, "core.mdc must stay untouched by PR 4");

  const verifyReport = guidance.split("## Verify and report")[1]?.split("## Conclusion")[0] ?? "";
  for (const status of ["passed", "failed", "blocked", "not run", "not applicable", "waived"]) {
    assert.match(verifyReport, new RegExp(`\\| ${status} \\|`), `missing status row: ${status}`);
  }

  for (const [label, doc] of [
    ["testing.md", guidance],
    ["SKILL.md", skill],
    ["test-matrix.md", matrix],
    ["acceptance-record.md", acceptance],
    ["pr-body.md", pr],
  ]) {
    assert.match(doc, /\bwaived\b/i, `${label} must document waived status`);
  }

  for (const [label, section] of [
    ["SKILL.md ## 8. Report", skill.split("## 8. Report")[1]?.split("## Stop conditions")[0] ?? ""],
    ["test-matrix.md ## Coverage and remaining work", matrix.split("## Coverage and remaining work")[1] ?? ""],
    ["acceptance-record.md ### Compact test matrix", acceptance.split("### Compact test matrix")[1] ?? ""],
    ["pr-body.md ## Test coverage", pr.split("## Test coverage")[1]?.split("## Device handoff")[0] ?? ""],
  ]) {
    assert.match(section, /Owner waivers:/, `${label} must include Owner waivers slot`);
  }

  const skillDone = skill.split("- **Done:**")[1]?.split("\n")[0] ?? "";
  const acceptanceDone = acceptance.split("  - Done:")[1]?.split("\n")[0] ?? "";
  for (const [label, doneLine] of [
    ["SKILL.md - **Done:**", skillDone],
    ["acceptance-record.md - Done:", acceptanceDone],
  ]) {
    assert.match(doneLine, /each unwaived "done when" item has evidence at the head commit/i, `${label} must scope done-when head-commit evidence to unwaived items`);
    assert.match(doneLine, /except any required test case explicitly marked waived by a direct typed owner chat message/i, `${label} must restrict single-line waived exception to required test cases`);
    assert.match(doneLine, /raw status.*unverified risk/i, `${label} must require raw status and unverified risk`);
    assert.match(doneLine, /no unwaived required coverage gaps? remain/i, `${label} must forbid unwaived required coverage gaps`);
  }

  const ship = skill.split("## 7. Ship")[1]?.split("## After an authorized merge")[0] ?? "";
  assert.match(ship, /waived.*note|note.*waived/i, "SKILL.md ## 7. Ship must record waived cases as note, not validated or device_tested");
  const prAcceptance = pr.split("## Acceptance record")[1]?.split("## Evidence")[0] ?? "";
  assert.match(prAcceptance, /head-commit evidence/i, "pr-body.md ## Acceptance record must require head-commit evidence");
  assert.match(prAcceptance, /applicable required cases all passed/i, "pr-body.md ## Acceptance record must scope pass requirement to applicable required cases");
  assert.match(prAcceptance, /depends on a waived.*unchecked/i, "pr-body.md ## Acceptance record must keep any item depending on a waived case unchecked");
  assert.doesNotMatch(prAcceptance, /backed only by a waived/i, "pr-body.md ## Acceptance record must not allow checking mixed-coverage waived items");
  assert.match(pr.split("## Evidence")[1]?.split("## Test coverage")[0] ?? "", /waived/i, "pr-body.md ## Evidence must support waived (<raw status>) without false pass");
});

test("waived requires a direct typed owner chat message, preserves raw status, and forbids passed claims or safety-boundary waivers", () => {
  const verifyReport = guidance.split("## Verify and report")[1]?.split("## Conclusion")[0] ?? "";
  assert.match(verifyReport, /required test case or verification check/i);
  assert.doesNotMatch(verifyReport, /required check or gate/i);
  assert.match(verifyReport, /direct typed.*chat message|explicitly waived.*direct typed chat message/i);
  assert.match(verifyReport, /not run, blocked, or failed/i);
  assert.match(verifyReport, /it is not a pass/i);
  assert.match(verifyReport, /ask_user/i);
  assert.match(verifyReport, /away mode/i);
  assert.match(verifyReport, /coordinator.*peer-session|subagent, coordinator, or peer-session/i);
  assert.match(verifyReport, /kickoff/i);
  assert.match(verifyReport, /cross_session_message/i);
  assert.match(verifyReport, /quoted.*hypothetical|hypothetical/i);
  assert.match(verifyReport, /earlier PR|old PR|prior PR/i);
  assert.match(verifyReport, /design.*plan approval|feature-design.*risky-plan/i);
  assert.match(verifyReport, /independent agent review/i);
  assert.match(verifyReport, /Critical or Important/i);
  assert.match(verifyReport, /head-commit.*CI|PR CI|checks pass at the head commit/i);
  assert.match(verifyReport, /rebase.*amend.*force-push.*push to main/i);
  assert.match(verifyReport, /merge.*deploy/i);
  assert.match(verifyReport, /personal-data.*secret|personal data.*secret/i);
  assert.match(verifyReport, /never report.*waived.*as passed|waived.*not.*passed/i);

  const verify = skill.split("## 6. Verify")[1]?.split("## 7. Ship")[0] ?? "";
  assert.match(verify, /device test.*not explicitly waived/i, "SKILL.md ## 6. Verify must skip device execution when explicitly waived");
  assert.match(verify, /if an unwaived check stops/i, "SKILL.md ## 6. Verify must scope stopped-check remediation to unwaived checks");
  const skillBlocked = skill.split("- **Blocked:**")[1]?.split("\n- **Ask the owner**")[0] ?? "";
  const acceptanceBlocked = acceptance.split("  - Blocked:")[1]?.split("\n\n")[0] ?? "";
  assert.match(skillBlocked, /no device for an unwaived device check/i, "SKILL.md Blocked must scope no-device stop to unwaived device checks");
  assert.match(acceptanceBlocked, /no device for an unwaived device check/i, "acceptance-record.md Blocked must scope no-device stop to unwaived device checks");

  const report = skill.split("## 8. Report")[1]?.split("## Stop conditions")[0] ?? "";
  assert.match(report, /ready with owner waiver \(<case IDs>\)/);
  assert.match(report, /every other Done gate is satisfied.*ready with owner waiver/i, "SKILL.md ## 8. Report must require all non-waivable Done gates before ready with owner waiver");
  assert.match(report, /never claim.*all required checks passed/i);

  const ruleMap = read("docs/reference/application-checks.md").split("## Rule/check map")[1]?.split(/\n#{2,3} /)[0] ?? "";
  assert.match(ruleMap, /\bwaived\b/i);
});

test("T-IR9: PR evidence rule miner, review checklist template, and Step-5 checklist path contract", () => {
  const infra = read("skills/infra-review/SKILL.md");
  const ruleMiner = read("skills/infra-review/references/rule-miner.md");
  const devLoop = read("skills/dev-loop/SKILL.md");
  const profile = read("skills/dev-loop/assets/project-profile.md");
  const checklistTemplate = read("skills/dev-loop/assets/review-checklist.md");

  const measure = infra.split("## 2. Measure")[1]?.split("## 3. Find the faults")[0] ?? "";
  const choose = infra.split("## 4. Choose the changes")[1]?.split("## 5. Output")[0] ?? "";
  const output = infra.split("## 5. Output")[1] ?? "";
  const selfReview = devLoop.split("## 5. Self-review")[1]?.split("## 6. Verify")[0] ?? "";

  // Bundled miner script + rule-miner reference wired into infra-review without changing the 17-row table
  assert.ok(measure.includes("scripts/mine-pr-evidence.mjs"), "Shadow-mode telemetry must wire scripts/mine-pr-evidence.mjs");
  assert.ok(choose.includes("references/rule-miner.md"), "Section 4 must reference references/rule-miner.md");
  assert.match(output, /review-checklist\.md/, "Section 5 Project PR must cover review-checklist.md updates");

  // Generator + fresh Validator contract, domains, caps, untrusted boundary, and 4-week non-safety retirement
  assert.match(ruleMiner, /Generator/);
  assert.match(ruleMiner, /Validator/);
  for (const domain of ["arch-correctness", "concurrency-state", "security-privacy", "ui-a11y"]) {
    assert.ok(ruleMiner.includes(domain), `rule-miner.md must allow domain ${domain}`);
  }
  assert.match(ruleMiner, /min\(3,\s*remainingSlots\)/);
  assert.match(ruleMiner, /25/);
  assert.match(ruleMiner, /"untrusted":\s*true|untrusted/i);
  assert.match(ruleMiner, /Retired or automated rules/);
  assert.match(ruleMiner, /Safety\?.*yes|never.*retire/i);
  assert.match(
    ruleMiner,
    /after updating.*counters.*re-run.*--checklist|recompute.*staleRules.*after.*counter/is,
    "rule-miner.md must recompute staleRules after weekly counter updates",
  );
  assert.match(ruleMiner, /GRADUATE_TO_CHECK:\s*automatable-mechanically/);
  assert.match(ruleMiner, /\(shadow:\s*<script-path>\)|\(shadow:/);
  assert.match(ruleMiner, /activeRulesReadyForGraduation/);
  assert.match(choose, /GRADUATE_TO_CHECK/);
  assert.match(output, /GRADUATE_TO_CHECK|\(shadow:/);

  // Checklist template + project profile + Step-5-only loading (+0 startup bytes)
  assert.ok(checklistTemplate.includes("## Active rules"));
  assert.ok(checklistTemplate.includes("## Retired or automated rules"));
  assert.ok(Buffer.byteLength(profile, "utf8") <= 5500, "project-profile.md must stay <= 5.5 KB");
  assert.match(profile, /Checklist path.*docs\/testing\/review-checklist\.md/s);
  assert.match(profile, /inline only/);
  assert.match(selfReview, /Checklist path/);
  assert.match(selfReview, /inline only/);
  assert.match(selfReview, /not.*startup|never.*startup|only during.*review/i);
});

test("happy-flow video is required for visible-flow readiness while privacy/host upload blocks stay local-ready and non-waivable", () => {
  const core = read("com.github.copilot/rules/core.mdc");
  assert.doesNotMatch(core, /happy-flow video/i, "core.mdc must remain generic (+0 startup bytes)");
  assert.match(guidance, /screenshots alone do not prove.*flow/i);
  assert.match(guidance, /happy-flow video/i);
  const verifyReport = guidance.split("## Verify and report")[1]?.split("## Conclusion")[0] ?? "";
  assert.match(
    verifyReport,
    /personal-data, secret, and uninspectable-media upload blocks on happy-flow videos and screenshots/i,
  );
  const skillDone = skill.split("- **Done:**")[1]?.split("\n")[0] ?? "";
  const acceptanceDone = acceptance.split("  - Done:")[1]?.split("\n")[0] ?? "";
  for (const [label, doneLine] of [
    ["SKILL.md - **Done:**", skillDone],
    ["acceptance-record.md - Done:", acceptanceDone],
  ]) {
    assert.match(doneLine, /happy-flow video/i, `${label} must require happy-flow video`);
    assert.match(
      doneLine,
      /tested ancestor commit when no later commit changes that flow/i,
      `${label} must preserve readiness when Step-6 video was recorded at any tested ancestor commit with no later flow change`,
    );
    assert.doesNotMatch(
      doneLine,
      /latest flow-affecting ancestor commit/i,
      `${label} must not reject a Step-6 video recorded on a test/doc commit B between flow commit A and non-flow fix C`,
    );
    assert.match(
      doneLine,
      /video check.*waived|unless.*video check.*waived/i,
      `${label} must allow a direct typed owner chat waiver of happy-flow video capture`,
    );
  }
  const report = skill.split("## 8. Report")[1]?.split("## Stop conditions")[0] ?? "";
  assert.match(report, /Passed scope:.*happy-flow video/i);
  assert.match(report, /local.*video.*path|local file path/i);
  assert.match(report, /privacy, uninspectable frames, host limits, or upload error/i);
  assert.match(report, /tested ancestor commit when no later commit changes that flow/i);
  assert.doesNotMatch(report, /latest flow-affecting ancestor commit/i);
  assert.match(report, /video check.*waived.*ready with owner waiver|ready with owner waiver.*video/is);
  assert.match(report, /open, not ready.*happy-flow video/i);
  assert.ok(Buffer.byteLength(profile, "utf8") <= 5500, "project-profile.md must stay <= 5500 bytes");

  const appChecks = read("docs/reference/application-checks.md");
  const ruleMap = appChecks.split("## Rule/check map")[1]?.split(/\n#{2,3} /)[0] ?? "";
  assert.match(ruleMap, /happy-flow video/i, "docs/reference/application-checks.md Rule/check map must include happy-flow video rule");
  for (const id of ["V-VID1", "V-VID2", "V-VID3", "V-VID4", "V-VID5"]) {
    assert.ok(appChecks.includes(id), `docs/reference/application-checks.md must document application check ${id}`);
  }
});

test("M2-T1: feature-map.md asset and project-profile.md optional pointer stay on-demand (+0 startup bytes, <= 5.5 KB)", async () => {
  const featureMap = read("skills/dev-loop/assets/feature-map.md");
  const core = read("com.github.copilot/rules/core.mdc");
  const contextDoc = read("dev-loop-context.md");
  const currentProfile = read("skills/dev-loop/assets/project-profile.md");

  assert.ok(featureMap.length > 0, "missing skills/dev-loop/assets/feature-map.md");
  assert.equal(core.trimEnd().split("\n").length, 44, "core.mdc must stay at 44 lines");
  assert.doesNotMatch(core, /feature-map/i, "core.mdc must not load feature-map at startup");
  assert.doesNotMatch(contextDoc, /feature-map/i, "dev-loop-context.md must not load feature-map at startup");
  assert.match(featureMap, /never.*startup|\+0 startup bytes/i, "feature-map.md must state on-demand loading (+0 startup bytes)");

  for (const requiredHeadingOrColumn of [
    "Feature ID & User goal",
    "Entry path (user POV)",
    "Stable selectors",
    "States to exercise",
    "Verification CLI command",
    "Required proof",
    "Known gotchas",
  ]) {
    assert.ok(featureMap.includes(requiredHeadingOrColumn), `feature-map.md missing column/section: ${requiredHeadingOrColumn}`);
  }

  assert.match(featureMap, /regression-matrix\.md/);
  assert.match(featureMap, /docs\/flows\/<flow>\.md/);
  for (const selectorToken of ["testTag", "accessibilityIdentifier", "accessibilityLabel", "contentDescription", "role"]) {
    assert.ok(featureMap.includes(selectorToken), `feature-map.md missing semantic selector token: ${selectorToken}`);
  }
  assert.match(featureMap, /do not replace.*accessible label|never replace.*accessible label/i);
  assert.match(featureMap, /CSS class chains/i);
  assert.match(featureMap, /Nth-child/i);
  assert.match(featureMap, /coordinates/i);
  assert.match(featureMap, /Test tool feedback/);
  assert.match(featureMap, /synthetic data/i);
  assert.match(featureMap, /Never.*personal data.*secrets|personal data or secrets/i);
  assert.match(featureMap, /outside the repo/i);
  assert.doesNotMatch(
    featureMap,
    /<verify-cli>\s+launch\s*&&\s*<verify-cli>\s+drive\s+<FM-01>\s*&&\s*<verify-cli>\s+evidence\s*&&\s*<verify-cli>\s+cleanup/,
    "feature-map.md example must not short-circuit evidence and cleanup via && when launch or drive fails",
  );
  const cliLineMatch = featureMap.match(/- \*\*Verification CLI command:\*\* `([^`]+)`/);
  assert.ok(cliLineMatch, "feature-map.md must include a backticked Verification CLI command template");
  const tmpBin = mkdtempSync(join(tmpdir(), "m2-cli-template-"));
  try {
    const driverPath = join(tmpBin, "verify-cli.sh");
    const logPath = join(tmpBin, "calls.log");
    writeFileSync(
      driverPath,
      [
        "#!/bin/sh",
        'echo "$1" >> "$CALLS_LOG"',
        'case "$1" in',
        '  doctor) exit "${DOCTOR_EC:-0}" ;;',
        '  launch) exit "${LAUNCH_EC:-0}" ;;',
        '  drive)',
        '    if [ -n "${DRIVE_READY_FILE:-}" ]; then',
        '      : > "$DRIVE_READY_FILE"',
        '      while :; do sleep 0.05; done',
        '    fi',
        '    exit "${DRIVE_EC:-0}"',
        '    ;;',
        '  evidence) exit "${EVIDENCE_EC:-0}" ;;',
        '  cleanup) exit "${CLEANUP_EC:-0}" ;;',
        "esac",
        "",
      ].join("\n"),
      { mode: 0o755 },
    );
    const snippet = cliLineMatch[1].replaceAll("<verify-cli>", `"${driverPath}"`).replaceAll("<FM-01>", "FM-01");
    const runSnippet = (extraEnv, shellFlags = "-ec") => {
      rmSync(logPath, { force: true });
      try {
        execFileSync("sh", [shellFlags, `${snippet}\necho AFTER >> "$CALLS_LOG"`], {
          env: { ...process.env, CALLS_LOG: logPath, ...extraEnv },
          stdio: "ignore",
        });
        return { code: 0, calls: readFileSync(logPath, "utf8").trim().split("\n") };
      } catch (err) {
        const calls = existsSync(logPath) ? readFileSync(logPath, "utf8").trim().split("\n") : [];
        return { code: err.status, calls };
      }
    };

    assert.deepEqual(runSnippet({ DOCTOR_EC: "2" }), { code: 2, calls: ["doctor"] });
    assert.deepEqual(runSnippet({ DRIVE_EC: "1" }), { code: 1, calls: ["doctor", "launch", "drive", "evidence", "cleanup"] });
    assert.deepEqual(runSnippet({ DRIVE_EC: "1", CLEANUP_EC: "4" }), {
      code: 1,
      calls: ["doctor", "launch", "drive", "evidence", "cleanup"],
    });
    assert.deepEqual(runSnippet({ EVIDENCE_EC: "3" }), { code: 3, calls: ["doctor", "launch", "drive", "evidence", "cleanup"] });
    assert.deepEqual(runSnippet({ CLEANUP_EC: "4" }), { code: 4, calls: ["doctor", "launch", "drive", "evidence", "cleanup"] });
    assert.deepEqual(runSnippet({}), { code: 0, calls: ["doctor", "launch", "drive", "evidence", "cleanup", "AFTER"] });
    // Under non-errexit caller shell (sh -c), a failing subshell must not exit the caller shell
    assert.deepEqual(runSnippet({ DRIVE_EC: "1" }, "-c"), {
      code: 0,
      calls: ["doctor", "launch", "drive", "evidence", "cleanup", "AFTER"],
    });

    // Sending SIGTERM to the verification process group during drive must still run evidence and cleanup
    rmSync(logPath, { force: true });
    const readyFile = join(tmpBin, "drive.ready");
    const sigResult = await new Promise((resolve, reject) => {
      const child = spawn("sh", ["-c", `trap ":" TERM; ${snippet}; echo "RC=$?" >> "$CALLS_LOG"`], {
        detached: true,
        env: { ...process.env, CALLS_LOG: logPath, DRIVE_READY_FILE: readyFile },
        stdio: ["ignore", "pipe", "pipe"],
      });
      child.stdout.resume();
      child.stderr.resume();
      child.on("error", reject);
      const poll = setInterval(() => {
        if (existsSync(readyFile)) {
          clearInterval(poll);
          process.kill(-child.pid, "SIGTERM");
        }
      }, 15);
      child.on("close", (code, signal) => {
        clearInterval(poll);
        const calls = existsSync(logPath) ? readFileSync(logPath, "utf8").trim().split("\n") : [];
        resolve({ code, signal, calls });
      });
    });
    assert.deepEqual(sigResult.calls, ["doctor", "launch", "drive", "evidence", "cleanup", "RC=143"]);
  } finally {
    rmSync(tmpBin, { recursive: true, force: true });
  }
  for (const stateToken of ["empty", "loading", "happy path", "error/offline", "permission/incognito/locked", "undo/cancel"]) {
    assert.match(featureMap, new RegExp(stateToken.replace("/", "\\/"), "i"), `feature-map.md missing state: ${stateToken}`);
  }
  assert.match(featureMap, /happy-flow video/i);
  assert.match(featureMap, /Step-6|Step 6/i);
  for (const gotcha of ["keyboard focus theft", "IME visibility", "auth boundary"]) {
    assert.match(featureMap, new RegExp(gotcha, "i"), `feature-map.md missing gotcha example: ${gotcha}`);
  }

  assert.ok(
    Buffer.byteLength(currentProfile, "utf8") <= 5500,
    `project-profile.md must stay <= 5500 bytes (got ${Buffer.byteLength(currentProfile, "utf8")})`,
  );
  const regressionSection = currentProfile.split("### Regression matrix")[1]?.split("### ")[0] ?? "";
  assert.ok(
    regressionSection.includes(
      '- **Feature map (optional):** <`docs/testing/feature-map.md` (from `assets/feature-map.md`, loaded at test planning/verify, +0 startup bytes); or "none">',
    ),
    "project-profile.md ### Regression matrix must include the exact Feature map (optional) bullet",
  );
});

test("M2-T2: testing.md defines on-demand feature-map loading, same-PR maintenance, and failure-safe 5-subcommand Verification CLI contract", () => {
  const currentGuidance = read("skills/dev-loop/references/testing.md");
  const cliSection = currentGuidance.split("## User-POV feature map and verification CLI")[1]?.split("## Assess relevant categories")[0] ?? "";

  assert.ok(cliSection.includes("assets/feature-map.md"), "testing.md CLI section must link assets/feature-map.md");
  assert.ok(cliSection.includes("docs/testing/feature-map.md"), "testing.md CLI section must reference docs/testing/feature-map.md");
  assert.match(cliSection, /never.*startup|\+0 startup bytes/i);
  assert.match(cliSection, /same PR/i, "testing.md must require same-PR updates to docs/testing/feature-map.md when UI flows change");
  assert.match(cliSection, /accessibilityLabel/, "testing.md must include iOS accessibilityLabel");
  assert.match(cliSection, /do not replace.*accessible label|never replace.*accessible label/i);
  assert.match(cliSection, /without.*new dependencies|no new dependencies|zero.*dependencies/i);

  for (const subcommand of ["`doctor`", "`launch`", "`drive <feature-id>`", "`evidence`", "`cleanup`"]) {
    assert.ok(cliSection.includes(subcommand), `testing.md missing Verification CLI subcommand: ${subcommand}`);
  }
  assert.match(cliSection, /exits?\s+`?2`?\s+on\s+`?BLOCKED`?/i, "doctor must exit 2 on BLOCKED");
  assert.match(cliSection, /safe identity check|identity check/i, "launch must check target identity safely");
  assert.match(cliSection, /stable selectors.*synthetic data|synthetic data.*stable selectors/is, "drive must use stable selectors and synthetic data");
  assert.match(cliSection, /permission\/incognito\/locked/i, "drive must cover permission/incognito/locked boundaries");
  const evidenceLine = cliSection.split("- `evidence`:")[1]?.split("\n")[0] ?? "";
  assert.match(evidenceLine, /outside the repo/i, "evidence must stay outside the repo");
  assert.match(
    evidenceLine,
    /visible\s+(?:UI|flow)|for\s+(?:UI|visible)/i,
    "evidence must scope screenshots and happy-flow video to visible UI/browser/device flows so headless server flows are not blocked",
  );

  const cleanupLine = cliSection.split("- `cleanup`:")[1] ?? "";
  assert.match(cleanupLine, /release.*grants/i, "cleanup must release device or server grants");
  assert.match(cleanupLine, /kill <pid>/i, "cleanup must stop recorded child PIDs with kill <pid>");
  assert.match(cleanupLine, /without deleting saved evidence|do not delete saved evidence/i, "cleanup must preserve saved evidence");
  assert.match(cleanupLine, /without name-based `pkill` or `killall`|do not use.*`pkill`.*`killall`/i, "cleanup must negate pkill/killall");
  assert.match(cleanupLine, /finally|trap/i, "cleanup and evidence must run unconditionally via finally or trap after doctor passes");
});

test("M2-T3: stateful lifecycles require seeded PRNG model tests or explicit exclusions, user-POV stateDiagram-v2, and drift-clean flow docs", () => {
  const currentGuidance = read("skills/dev-loop/references/testing.md");
  const flowSkill = read("skills/flow-docs/SKILL.md");
  const flowTemplate = read("skills/flow-docs/assets/flow-doc.md");

  const assessSection = currentGuidance.split("## Assess relevant categories")[1]?.split("## Build and reassess")[0] ?? "";
  assert.match(assessSection, /### Stateful models and statecharts/, "testing.md must include ### Stateful models and statecharts");

  for (const lifecycle of [
    "editor buffer/selection/undo",
    "sync/queue retries",
    "quota/entitlement transitions",
    "parser/serializer round-trips",
    "ledger/session state machines",
  ]) {
    assert.ok(assessSection.includes(lifecycle), `testing.md missing stateful lifecycle trigger: ${lifecycle}`);
  }

  assert.match(assessSection, /deterministic PRNG seed/i);
  assert.match(assessSection, /reference model/i);
  assert.match(assessSection, /after every action/i);
  assert.match(assessSection, /without installing new packages by default/i);
  assert.match(assessSection, /explicit exclusion reason.*test matrix/is);
  assert.match(assessSection, /3\+.*user-visible states/i);
  assert.match(assessSection, /2\+.*interacting async actors/i);
  assert.match(assessSection, /states or guards drive/i, "testing.md and flow-docs must align on non-linear state/guard condition");
  assert.match(assessSection, /stateDiagram-v2/);
  assert.match(assessSection, /500/);
  assert.match(assessSection, /not private helper/i);
  assert.match(assessSection, /shortest counterexample transition path/i);
  assert.match(assessSection, /lock it with a regression test/i);

  assert.match(flowSkill, /stateDiagram-v2/);
  assert.match(flowSkill, /3\+.*user-visible states|2\+.*interacting async actors/i);
  assert.match(flowSkill, /500/);
  assert.match(flowSkill, /not private helper/i);
  assert.match(flowTemplate, /stateDiagram-v2/);

  // Verify scanFlowDrift accepts a multi-state flow doc containing a user-POV stateDiagram-v2 block AND backticked slash state names in code sections
  const tmpRepo = mkdtempSync(join(tmpdir(), "m2-flow-statechart-"));
  try {
    const cleanEnv = {
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_AUTHOR_NAME: "Test Author",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test Author",
      GIT_COMMITTER_EMAIL: "test@example.com",
    };
    for (const [k, v] of Object.entries(process.env)) {
      if (v !== undefined && !k.startsWith("GIT_") && k !== "NODE_TEST_CONTEXT" && k !== "NODE_OPTIONS") {
        cleanEnv[k] = v;
      }
    }
    mkdirSync(join(tmpRepo, "src"), { recursive: true });
    mkdirSync(join(tmpRepo, "docs/flows"), { recursive: true });
    writeFileSync(join(tmpRepo, "src/syncQueue.mjs"), "export const sync = () => true;\n");
    writeFileSync(
      join(tmpRepo, "docs/flows/INDEX.md"),
      "# Flows\n\n| Flow | Doc | Key files | Last verified |\n| --- | --- | --- | --- |\n| Sync queue | [sync-queue.md](sync-queue.md) | `src/syncQueue.mjs` | 2026-12-10 |\n",
    );
    const renderedDoc = flowTemplate
      .replace("# <Flow name>", "# Sync queue")
      .replace("<YYYY-MM-DD>", "2026-12-10")
      .replace("<a user action or a system event> → `<file>` `<function>`", "Edit offline → `src/syncQueue.mjs` `sync`")
      .replace(
        "1. <step> (`<file>`)\n2. <step> (`<file>`)",
        "1. Enqueue edit and handle `Error/Offline`, `retry/backoff`, `undo/cancel`, `buffer/selection/undo`, and `permission/incognito/locked` (`src/syncQueue.mjs`)",
      )
      .replace("| `<path>` | <what it does in this flow> |", "| `src/syncQueue.mjs` | Drives `Error/Offline` and `retry/backoff` transitions |")
      .replace("Unit: `<test class or command>`", "Unit: `src/syncQueue.mjs` (`undo/cancel` and `Error/Offline`)")
      .replace("- [<flow>](<flow>.md)", "- None");
    writeFileSync(join(tmpRepo, "docs/flows/sync-queue.md"), renderedDoc);

    execFileSync("git", ["init"], { cwd: tmpRepo, env: cleanEnv, stdio: "ignore" });
    execFileSync("git", ["add", "."], { cwd: tmpRepo, env: cleanEnv, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "init"], { cwd: tmpRepo, env: cleanEnv, stdio: "ignore" });

    const report = scanFlowDrift({ repoRoot: tmpRepo });
    assert.equal(report.docs.length, 1);
    assert.deepEqual(report.docs[0].deadRefs, []);
    assert.deepEqual(report.docs[0].issues, []);
    assert.deepEqual(report.indexIssues, []);

    // Explicit Key files rows (| `sync/queue` |) and ./error/offline/ path markers must still be tracked as real paths
    const docWithExplicitDir = renderedDoc.replace(
      "| `src/syncQueue.mjs` | Drives `Error/Offline` and `retry/backoff` transitions |",
      "| `src/syncQueue.mjs` | Drives transitions |\n| `sync/queue` | Missing directory |\n| `error/offline` | Bare explicit Key files path |\n| `./retry/backoff/` | Explicit relative path |",
    );
    writeFileSync(join(tmpRepo, "docs/flows/sync-queue.md"), docWithExplicitDir);
    const explicitReport = scanFlowDrift({ repoRoot: tmpRepo });
    assert.deepEqual(explicitReport.docs[0].deadRefs.sort(), ["error/offline", "retry/backoff", "sync/queue"]);
  } finally {
    rmSync(tmpRepo, { recursive: true, force: true });
  }
});

test("M2-T4: application-checks.md maps M2 rules/checks, M2 files contain 0 local OS paths, and all 6 manifests + CHANGELOG.md include >= 0.5.31", () => {
  const appChecks = read("docs/reference/application-checks.md");
  const ruleMap = appChecks.split("## Rule/check map")[1]?.split(/\n#{2,3} /)[0] ?? "";

  assert.match(ruleMap, /feature-map\.md/);
  assert.match(ruleMap, /stateDiagram-v2|stateful/i);
  for (const id of ["M2-FM1", "M2-CLI1", "M2-ST1", "M2-SC1"]) {
    assert.ok(appChecks.includes(id), `docs/reference/application-checks.md missing application check ${id}`);
  }
  const m2Fm1Row = appChecks.split("| M2-FM1 |")[1]?.split("\n")[0] ?? "";
  const m2Cli1Row = appChecks.split("| M2-CLI1 |")[1]?.split("\n")[0] ?? "";
  assert.match(m2Fm1Row, /accessibilityLabel/);
  assert.match(m2Fm1Row, /same PR/i);
  assert.match(m2Cli1Row, /finally|trap/i);
  assert.match(m2Cli1Row, /visible\s+(?:UI|flow)|for\s+(?:UI|visible)/i);

  const localOsPathRe = /\/(?:Users|home|Volumes)\/|C:\\Users\\/;
  for (const relPath of [
    "CHANGELOG.md",
    "docs/reference/application-checks.md",
    "docs/superpowers/plans/2026-12-10-feature-map-stateful-testing-m2.md",
    "skills/dev-loop/assets/feature-map.md",
    "skills/dev-loop/assets/project-profile.md",
    "skills/dev-loop/references/testing.md",
    "skills/flow-docs/SKILL.md",
    "skills/flow-docs/assets/flow-doc.md",
  ]) {
    assert.doesNotMatch(read(relPath), localOsPathRe, `${relPath} must not contain local machine OS-username paths`);
  }

  const pluginJson = JSON.parse(read("plugin.json"));
  const ghMarket = JSON.parse(read(".github/plugin/marketplace.json"));
  const claudePlugin = JSON.parse(read(".claude-plugin/plugin.json"));
  const claudeMarket = JSON.parse(read(".claude-plugin/marketplace.json"));
  const geminiExt = JSON.parse(read("gemini-extension.json"));
  const pkgJson = JSON.parse(read("package.json"));

  const [maj, min, pat] = pluginJson.version.split(".").map(Number);
  assert.ok(
    maj > 0 || min > 5 || (maj === 0 && min === 5 && pat >= 31),
    `expected plugin.json version >= 0.5.31, got ${pluginJson.version}`,
  );
  for (const [label, ver] of [
    [".github/plugin/marketplace.json metadata", ghMarket.metadata?.version],
    [".github/plugin/marketplace.json plugins[0]", ghMarket.plugins?.[0]?.version],
    [".claude-plugin/plugin.json", claudePlugin.version],
    [".claude-plugin/marketplace.json metadata", claudeMarket.metadata?.version],
    [".claude-plugin/marketplace.json plugins[0]", claudeMarket.plugins?.[0]?.version],
    ["gemini-extension.json", geminiExt.version],
    ["package.json", pkgJson.version],
  ]) {
    assert.equal(ver, pluginJson.version, `${label} must match plugin.json version ${pluginJson.version}`);
  }

  const changelog = read("CHANGELOG.md");
  assert.match(changelog, /^## 0\.5\.31 \(2026-12-10\)$/m, "CHANGELOG.md must include ## 0.5.31 (2026-12-10)");
});

test("refactor route wires characterization tests, Two-Hats separation, upfront extraction-map approval, and move-aware budget", () => {
  const core = read("com.github.copilot/rules/core.mdc");
  assert.match(core, /Refactor\b.*zero behavior change/i);
  assert.match(core, /extraction map.*once before PR 1/i);
  assert.match(core, /900\b.*moved.*200\b.*non-moved/i);
  assert.match(core, /may instead use up to 900 moved and 200 non-moved/i);

  const start = skill.split("## Before you start")[1]?.split("### Absence mode")[0] ?? "";
  for (const route of ["small feature", "small bug", "refactor", "larger plan"]) {
    assert.ok(start.includes(route), `missing route in Before you start: ${route}`);
  }

  const routeSection = skill.split("## 1. Route")[1]?.split("## 2. Plan")[0] ?? "";
  assert.match(routeSection, /- \*\*Refactor:/);
  assert.match(routeSection, /characterization tests.*unmoved.*pass/i);
  assert.match(routeSection, /Two-Hats/i);
  assert.match(routeSection, /3 tasks or fewer[\s\S]*assets\/acceptance-record\.md/);
  assert.match(routeSection, /extraction map.*once before PR 1/i);
  assert.match(routeSection, /Do not repeat design or extraction-map approval[\s\S]*Core Rule 6[\s\S]*Core Rule 7[\s\S]*Core Rule 21/);

  const budgetSection = skill.split("### Budget mode")[1]?.split("## Keep the context small")[0] ?? "";
  const buildSection = skill.split("## 3. Build")[1]?.split("## 4. Flow docs")[0] ?? "";
  assert.match(budgetSection, /baseline-passing characterization tests/i);
  assert.match(buildSection, /baseline-passing characterization tests/i);

  const planSection = skill.split("## 2. Plan")[1]?.split("## 3. Build")[0] ?? "";
  const reviewSection = skill.split("## 5. Self-review")[1]?.split("## 6. Verify")[0] ?? "";
  assert.match(planSection, /900.*moved.*200.*non-moved/i);
  assert.match(reviewSection, /scripts\/diff-move-budget\.mjs[\s\S]*--head <head-or-WORKTREE>/);
  assert.match(reviewSection, /sizeBudget\.withinStandardBudget/);
  assert.match(reviewSection, /sizeBudget\.withinRefactorMoveBudget/);

  assert.match(guidance, /characterization tests[\s\S]*unmoved[\s\S]*pass/i);
  assert.match(milestones, /900.*moved.*200.*non-moved/i);
  assert.match(milestones, /extraction map.*once before PR 1/i);
  assert.match(milestones, /Do not repeat design or extraction-map approval[\s\S]*Core Rule 6[\s\S]*Core Rule 21/);
  assert.match(acceptance, /900.*moved.*200.*non-moved/i);

  const workflow = read(".github/workflows/check.yml");
  assert.match(workflow, /node --test scripts\/diff-move-budget\.test\.mjs/);
  const ruleMap = read("docs/reference/application-checks.md").split("## Rule/check map")[1]?.split(/\n#{2,3} /)[0] ?? "";
  assert.match(ruleMap, /diff-move-budget\.mjs/);
  assert.match(ruleMap, /diff-move-budget\.test\.mjs/);
  const changelog0536 = read("CHANGELOG.md").split("## 0.5.36 (2026-12-23)")[1]?.split("\n## ")[0] ?? "";
  assert.ok(changelog0536.length > 0, "CHANGELOG.md must include ## 0.5.36 (2026-12-23)");
  assert.doesNotMatch(changelog0536, /--no-code-moves|movedBlockCount|throughput\.medianNonMovedProdLines|medianProdLinesChanged/);
  assert.match(changelog0536, /nonMovedAddedRanges/);
  assert.match(changelog0536, /medianNonMovedProdLines/);
  assert.match(changelog0536, /perPrMoveStats/);

  // Pure Refactor in ### Risky areas under Budget mode uses passing characterization tests while keeping risky-area approvals and reviews
  const budgetDoc = read("skills/dev-loop/references/budget-mode.md");
  const budgetTdd = budgetDoc.split("## Slice-Batched TDD Contract")[1]?.split("## Non-Negotiable Safety Gates")[0] ?? "";
  assert.match(budgetTdd, /pure `Refactor`[\s\S]*Risky areas[\s\S]*characterization tests/i);
  assert.match(guidance, /pure `Refactor`[\s\S]*Risky areas[\s\S]*characterization tests/i);
});

test("M1-T6: SKILL.md, testing.md, host guides, templates, and check.yml wire pre-push-check.mjs, Revert-to-Red, and zero SHA-chase commits", () => {
  const verifySection = skill.split("## 6. Verify")[1]?.split("## 7. Ship")[0] ?? "";
  const shipSection = skill.split("## 7. Ship")[1]?.split("## After an authorized merge")[0] ?? "";
  const planCases = guidance.split("## Plan the cases")[1]?.split("## User-POV feature map")[0] ?? "";
  const verifyReport = guidance.split("## Verify and report")[1]?.split("## Conclusion")[0] ?? "";

  let prePushUsage = "";
  assert.equal(runPrePushCli(["--help"], { stdout: (s) => { prePushUsage += s; } }), 0);

  for (const [label, sec] of [["SKILL.md ## 6. Verify", verifySection], ["SKILL.md ## 7. Ship", shipSection], ["testing.md ## Verify and report", verifyReport]]) {
    assert.match(sec, /scripts\/pre-push-check\.mjs/, `${label} must invoke scripts/pre-push-check.mjs`);
    assert.match(sec, /--repo-root <repo-root>/, `${label} must pass --repo-root <repo-root>`);
    assert.match(sec, /--test-cmd/, `${label} must document --test-cmd`);
    assert.match(sec, /--skip-revert-to-red/, `${label} must document --skip-revert-to-red`);
    for (const cmdMatch of sec.matchAll(/`node <dev-loop-skill-dir>\/scripts\/pre-push-check\.mjs[^`]*`/g)) {
      for (const [flag] of cmdMatch[0].matchAll(/--[a-z-]+/g)) {
        assert.ok(prePushUsage.includes(flag), `${label} documents unknown pre-push-check.mjs flag ${flag}`);
      }
    }
  }
  assert.match(verifySection, /Revert-to-Red/i);
  assert.match(verifySection, /SHA-chase/i);
  assert.match(shipSection, /--owner-extra-round/);
  assert.match(
    shipSection,
    /direct typed owner[\s\S]*active chat[\s\S]*(?:never|not).*PR comments/i,
    "SKILL.md ## 7. Ship must scope --owner-extra-round to one extra round after a direct typed owner chat message (never PR comments, issues, or relays)",
  );
  assert.doesNotMatch(shipSection, /--review-again-approved/);
  assert.match(shipSection, /non-zero|stop before `git push`/i);
  assert.match(shipSection, /SHA-chase/i);

  assert.match(planCases, /before.*Verify[\s\S]*SHA-chase/i);
  assert.match(verifyReport, /Revert-to-Red/i);
  assert.match(verifyReport, /SHA-chase/i);

  for (const hostPath of [
    "skills/dev-loop/references/hosts/README.md",
    "skills/dev-loop/references/hosts/claude.md",
    "skills/dev-loop/references/hosts/gemini.md",
  ]) {
    const hostDoc = read(hostPath);
    assert.doesNotMatch(
      hostDoc,
      /in the committed plan(?: or execution)? ledger/i,
      `${hostPath} must not instruct post-Verify SHA edits to the committed plan`,
    );
    assert.match(hostDoc, /SHA-chase|pre-push-check\.mjs/i, `${hostPath} must guard against post-Verify SHA-chase commits`);
  }
  const infraSkill = read("skills/infra-review/SKILL.md");
  assert.doesNotMatch(infraSkill, /committed plan ledger/i);

  assert.match(acceptance, /SHA-chase/i);
  assert.match(matrix, /SHA-chase/i);
  assert.match(pr.split("## Test coverage")[1]?.split("## Device handoff")[0] ?? "", /not run|Tested identity|final case statuses/i);

  const workflow = read(".github/workflows/check.yml");
  assert.match(workflow, /node --test scripts\/pre-push-check\.test\.mjs/);
});

test("M1-T8: README, application-checks, CHANGELOG 0.5.37, and all 6 manifests document pre-push-check.mjs and Revert-to-Red without local OS paths", () => {
  const readme = read("README.md");
  assert.match(readme, /dev-loop pre-push|scripts\/pre-push-check\.mjs/);

  const appChecks = read("docs/reference/application-checks.md");
  const ruleMap = appChecks.split("## Rule/check map")[1]?.split(/\n#{2,3} /)[0] ?? "";
  assert.match(ruleMap, /skills\/dev-loop\/scripts\/pre-push-check\.mjs/);
  assert.match(ruleMap, /scripts\/pre-push-check\.test\.mjs/);
  assert.match(ruleMap, /scripts\/dev-loop-cli\.test\.mjs/);

  const prePushDoc = appChecks.split("## Pre-push checks and Revert-to-Red")[1]?.split("\n## ")[0] ?? "";
  assert.ok(prePushDoc.length > 0, "application-checks.md must include ## Pre-push checks and Revert-to-Red");
  assert.match(prePushDoc, /### Abstract/);
  assert.match(prePushDoc, /### Application checks/);
  assert.match(prePushDoc, /### Conclusion/);
  for (const id of ["PP-S1", "PP-S2", "PP-S3"]) {
    assert.match(prePushDoc, new RegExp(`\\b${id}\\b`), `Pre-push section must document ${id}`);
  }

  const changelog0537 = read("CHANGELOG.md").split("## 0.5.37 (")[1]?.split("\n## ")[0] ?? "";
  assert.ok(changelog0537.length > 0, "CHANGELOG.md must include ## 0.5.37");
  assert.match(changelog0537, /pre-push-check\.mjs/);
  assert.match(changelog0537, /Revert-to-Red/);
  assert.match(changelog0537, /SHA-chase/);
  assert.doesNotMatch(changelog0537, /--revert-timeout-ms|paginated REST|--find-renames=0|commit-subject keywords/i);

  let prePushUsage = "";
  assert.equal(runPrePushCli(["--help"], { stdout: (s) => { prePushUsage += s; } }), 0);
  assert.doesNotMatch(prePushDoc, /--revert-timeout-ms|classifyChangedPath|copilotCap\.ok/);
  assert.match(prePushDoc, /--timeout-ms/);
  assert.match(prePushDoc, /isTestFilePath/);
  assert.match(prePushDoc, /checks\.reviewRounds\.ok/);
  assert.match(prePushDoc, /checks\.revertToRed\.ok/);
  for (const [label, text] of [
    ["application-checks.md Pre-push", prePushDoc],
    ["CHANGELOG.md 0.5.37 What", changelog0537.split("- **Why:**")[0] ?? ""],
  ]) {
    for (const [flag] of text.matchAll(/--[a-z][a-z-]*/g)) {
      if (flag === "--offline" || prePushUsage.includes(flag)) continue;
      assert.fail(`${label} references unimplemented pre-push CLI flag: ${flag}`);
    }
  }

  const parseSemver = (v) => String(v).split(".").map((n) => Number.parseInt(n, 10));
  const atLeast0537 = (v) => {
    const [maj, min, pat] = parseSemver(v);
    return maj > 0 || (maj === 0 && (min > 5 || (min === 5 && pat >= 37)));
  };
  const pkgVer = JSON.parse(read("package.json")).version;
  assert.ok(atLeast0537(pkgVer), `package.json version ${pkgVer} must be >= 0.5.37`);
  for (const rel of ["plugin.json", ".claude-plugin/plugin.json", "gemini-extension.json"]) {
    assert.equal(JSON.parse(read(rel)).version, pkgVer, `${rel} must match package.json version`);
  }
  for (const rel of [".github/plugin/marketplace.json", ".claude-plugin/marketplace.json"]) {
    const mp = JSON.parse(read(rel));
    assert.equal(mp.metadata?.version, pkgVer, `${rel} metadata.version must match`);
    assert.equal(mp.plugins?.[0]?.version, pkgVer, `${rel} plugins[0].version must match`);
  }

  for (const rel of [
    "README.md",
    "CHANGELOG.md",
    "docs/reference/application-checks.md",
    "docs/superpowers/specs/2026-12-28-speed-and-revert-to-red-design.md",
    "docs/superpowers/plans/2026-12-28-pre-push-revert-to-red-m1.md",
    "skills/dev-loop/SKILL.md",
    "skills/dev-loop/references/testing.md",
    "skills/dev-loop/scripts/pre-push-check.mjs",
  ]) {
    assert.doesNotMatch(
      read(rel),
      /\/(?:Users|home|Volumes)\/[A-Za-z0-9][A-Za-z0-9._-]*|C:\\Users\\[A-Za-z0-9][A-Za-z0-9._-]*/,
      `${rel} must not contain local machine OS paths`,
    );
  }
});

