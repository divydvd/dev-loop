import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const core = read("com.github.copilot/rules/core.mdc");
const skill = read("skills/dev-loop/SKILL.md");
const profile = read("skills/dev-loop/assets/project-profile.md");
const pr = read("skills/dev-loop/assets/pr-body.md");

test("the always-loaded rule protects the passing build from stale monitor grants", () => {
  assert.match(core, /passing.*build.*installed/i);
  assert.match(core, /monitor.*grants.*device.*procedure/i);
});

test("test cleanup separates the passing build from restored data and settings", () => {
  assert.match(skill, /passing device test, keep the tested build installed/i);
  assert.match(skill, /restore.*test data and.*settings/i);
  assert.match(skill, /do not reinstall.*pretest.*APK/i);
  assert.match(skill, /project recovery procedure after FAIL or BLOCKED/i);
});

test("the post-merge refresh requires authorization and a confirmed merged PR", () => {
  assert.match(skill, /## After an authorized merge/);
  const refresh = skill.split("## After an authorized merge")[1];
  assert.match(refresh, /confirm.*PR.*merged/i);
  assert.match(refresh, /does not authorize.*merge/i);
  assert.match(refresh, /latest fetched default.branch/i);
  assert.match(refresh, /source.*SHA.*artifact.*installed/i);
});

test("the refresh preserves shared-device and owner safety gates", () => {
  const refresh = skill.split("## After an authorized merge")[1] ?? "";
  assert.match(refresh, /exclusive.*device.*access/i);
  assert.match(refresh, /heavy.build.*lane/i);
  assert.match(refresh, /do not.*downgrade.*uninstall/i);
  assert.match(refresh, /blocked.*preserve.*installed/i);
  assert.match(refresh, /sign.in.*owner/i);
  assert.match(refresh, /do not.*switch.*checkout/i);
});

test("the refresh is limited to projects and changes that need a device build", () => {
  const refresh = skill.split("## After an authorized merge")[1] ?? "";
  assert.match(refresh, /no device test.*not needed/i);
  assert.match(refresh, /no.*release.*deploy/i);
  assert.match(refresh, /default branch.*advanced.*report/i);
});

test("the profile gives monitors and merging sessions an explicit handoff contract", () => {
  assert.match(profile, /\*\*Final build:\*\*/);
  assert.match(profile, /\*\*Device access:\*\*/);
  assert.match(profile, /\*\*Post-merge refresh:\*\*/);
  assert.match(profile, /source.*artifact.*installed/i);
});

test("post-merge results use a comment rather than an unsupported merged-body edit", () => {
  const refresh = skill.split("## After an authorized merge")[1] ?? "";
  assert.match(refresh, /PR comment.*owner.facing report/i);
  assert.match(refresh, /do not.*edit.*merged.*PR body/i);
  assert.doesNotMatch(refresh, /update "Device handoff"/i);
});

test("the report distinguishes installed app identity from the selected keyboard", () => {
  assert.match(skill, /selected keyboard.*separately/i);
  assert.match(pr, /## Device handoff/);
  assert.match(pr, /Installed test build/);
  assert.match(pr, /Selected keyboard/);
  assert.match(pr, /Post-merge refresh/);
  assert.match(pr, /not merged.*blocked.*not needed/i);
});

test("visible-flow verification records a happy-flow video once at final Step-6 HEAD verification and re-records only after flow-changing fixes", () => {
  const verify = skill.split("## 6. Verify")[1]?.split("## 7. Ship")[0] ?? "";
  assert.match(verify, /visible flow.*happy-flow video|happy-flow video.*visible flow/is);
  assert.match(verify, /features and bug fixes/i);
  assert.match(verify, /validated.*screens?.*screenshot|screenshot.*validated.*screens?/is);
  assert.match(verify, /do not record.*during.*Build|do not record.*Step 3|once at.*final.*Verify/is);
  assert.match(verify, /outside the repo/i);
  assert.match(profile, /happy-flow video/i);
  const ship = skill.split("## 7. Ship")[1]?.split("## After an authorized merge")[0] ?? "";
  assert.match(ship, /changes a tested flow or validated screen.*re-record|changes.*flow.*happy-flow video/is);
  assert.match(ship, /do not re-record.*non-flow|keep.*happy-flow video.*when.*do not change.*flow|only when a fix changes/is);
  assert.match(ship, /remove.*stale.*video URL|remove.*prior-commit video URL/is);
});

test("Step 7 enforces multi-frame privacy checks, bare standalone video URLs, and portable PR-body fallbacks", () => {
  const ship = skill.split("## 7. Ship")[1]?.split("## After an authorized merge")[0] ?? "";
  assert.match(ship, /frames across.*start.*end|start, key transitions, and end/is);
  assert.match(ship, /cannot inspect frames.*not sure.*do not upload|cannot view a screenshot.*cannot inspect frames.*not sure/is);
  assert.match(ship, /personal-data, secret, and uninspectable.*never waivable/is);
  assert.match(ship, /user-attachments\/assets\//);
  assert.match(ship, /without `#alt`/);
  assert.match(ship, /alone on its own.*line/i);
  assert.match(ship, /never.*!\[.*\]\(.*\).*<img|do not wrap.*video.*!\[.*<img/is);
  assert.match(ship, /not uploaded:.*without personal data, secrets?, or machine-specific local OS-username paths/is);
  assert.match(ship, /do not commit.*videos? or screenshots?|never commit.*videos?/i);
  const screenshots = pr.split("## Screenshots")[1]?.split("## Flow docs")[0] ?? "";
  assert.match(screenshots, /### Happy-flow video/);
  assert.match(screenshots, /user-attachments\/assets\//);
  assert.match(screenshots, /without `#alt`/);
  assert.match(screenshots, /alone on its own.*line/i);
  assert.match(screenshots, /never.*!\[.*\]\(.*\).*<img/is);
  assert.match(screenshots, /not uploaded:/i);
  assert.match(screenshots, /personal data, secrets?, or machine-specific local OS-username paths/is);
  assert.match(screenshots, /static.*delete `### Happy-flow video`|no unwaived visible flow.*delete `### Happy-flow video`/is);
  assert.match(screenshots, /delete the empty.*table/i);
});

