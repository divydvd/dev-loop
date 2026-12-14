#!/usr/bin/env node
// Exact checks for the dev-loop plugin repo. Prints each fault and exits with code 1 if it finds one.
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MAX_RULE_LINES = 60;
const MAX_DESCRIPTION = 1024;
const MAX_ALWAYS_LOADED_BYTES = 15_000;
const SCHEMA = "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json";
const PLUGIN_NAME = /^(?!.*(?:--|\.\.))[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SKILL_LINK_RE = /`((?:assets|scripts|references)\/[^`\s]+)`/g;
const PLUGIN_ROOT_RE = /(?:"\$\{CLAUDE_PLUGIN_ROOT\}\/([^"]+)"|'\$\{CLAUDE_PLUGIN_ROOT\}\/([^']+)'|\$\{CLAUDE_PLUGIN_ROOT\}\/([^\s"']+))/g;
const SESSION_CMD_RE = /^[ \t]*(?:"\$\{CLAUDE_PLUGIN_ROOT\}\/([^"]+)"|'\$\{CLAUDE_PLUGIN_ROOT\}\/([^']+)'|\$\{CLAUDE_PLUGIN_ROOT\}\/([^\s"']+))(?:[ \t]+(.*))?$/;

const defaultRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
let root = defaultRoot;
let faults = [];
const fault = (path, message) => faults.push(`${(relative(root, path) || ".").replaceAll("\\", "/")}: ${message}`);
const isPlainObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const utf8Bytes = (s) => Buffer.byteLength(s, "utf8");

export function stripFrontmatter(text) {
  return String(text ?? "").replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
}

function readJson(path) {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    if (!isPlainObject(parsed)) return (fault(path, "must contain a JSON object"), null);
    return parsed;
  } catch (error) {
    fault(path, `cannot read JSON (${error.message})`);
    return null;
  }
}

function readFrontmatter(path) {
  const text = readFileSync(path, "utf8");
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  if (!match) return { text, fields: null };
  const fields = {};
  for (const line of match[1].split(/\r?\n/)) {
    const pair = line.match(/^([A-Za-z][\w-]*):\s*(.*)$/);
    if (pair) fields[pair[1]] = pair[2].trim();
  }
  return { text, fields };
}

function isInsideRealDir(baseDir, targetPath) {
  try {
    const rel = relative(realpathSync(baseDir), realpathSync(targetPath));
    return !rel.startsWith("..") && !isAbsolute(rel);
  } catch {
    return false;
  }
}

function pathOrLinkExists(path) {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

function walkMarkdownFiles(baseDir, dir = baseDir, seenDirs = new Set(), out = []) {
  if (!existsSync(dir) || !isInsideRealDir(baseDir, dir)) return out;
  const realDir = realpathSync(dir);
  if (seenDirs.has(realDir)) return out;
  seenDirs.add(realDir);
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) walkMarkdownFiles(baseDir, full, seenDirs, out);
    else if (st.isFile() && entry.endsWith(".md") && isInsideRealDir(baseDir, full)) out.push(full);
  }
  return out;
}

function collectPluginRootRefs(value, out = []) {
  if (typeof value === "string") {
    for (const [, q1, q2, bare] of value.matchAll(PLUGIN_ROOT_RE)) out.push(q1 ?? q2 ?? bare);
  } else if (Array.isArray(value)) {
    for (const item of value) collectPluginRootRefs(item, out);
  } else if (isPlainObject(value)) {
    for (const item of Object.values(value)) collectPluginRootRefs(item, out);
  }
  return out;
}

function parseHookCommand(rawCmd) {
  if (/[\r\n]/.test(rawCmd)) return { unsupportedSyntax: rawCmd };
  const match = rawCmd.match(SESSION_CMD_RE);
  if (!match) return { invalidCommand: rawCmd };
  const relPath = match[1] ?? match[2] ?? match[3];
  if (!/^[A-Za-z0-9._/-]+$/.test(relPath)) return { unsupportedSyntax: rawCmd };
  const tail = (match[4] ?? "").trim();
  if (!tail) return { relPath, args: [] };
  const tokens = tail.split(/[ \t]+/).filter(Boolean);
  const args = [];
  for (const tok of tokens) {
    const unquoted = tok.replace(/^"([^"]*)"$|^'([^']*)'$/, "$1$2");
    if (!/^[A-Za-z0-9._/-]+$/.test(unquoted)) return { unsupportedSyntax: rawCmd };
    args.push(unquoted);
  }
  return { relPath, args };
}

function parseSessionStartCommands(sessionStartCfg) {
  const commands = [];
  for (const group of Array.isArray(sessionStartCfg) ? sessionStartCfg : []) {
    const matcher = typeof group?.matcher === "string" ? group.matcher : "";
    for (const entry of Array.isArray(group?.hooks) ? group.hooks : []) {
      if (typeof entry?.command !== "string") continue;
      const parsed = parseHookCommand(entry.command);
      if (parsed.invalidCommand || parsed.unsupportedSyntax) {
        commands.push(parsed);
        continue;
      }
      commands.push({
        ...parsed,
        matcher,
        shell: entry.shell === "bash" || parsed.relPath.endsWith(".cmd") ? "bash" : null,
      });
    }
  }
  return commands;
}

function hookContextStrings(parsed) {
  return [
    parsed.additionalContext,
    parsed.systemMessage,
    parsed?.hookSpecificOutput?.additionalContext,
    parsed?.hookSpecificOutput?.systemMessage,
  ].filter((v) => typeof v === "string" && v.length > 0);
}

function checkExistingFileInsideDir(baseDir, candidateRel) {
  const resolved = resolve(baseDir, candidateRel);
  const rel = relative(baseDir, resolved);
  if (rel.startsWith("..") || isAbsolute(rel) || !existsSync(resolved)) return null;
  try {
    return statSync(resolved).isFile() && isInsideRealDir(baseDir, resolved) ? resolved : null;
  } catch {
    return null;
  }
}

function checkStartupCeiling(path, totalBytes) {
  if (totalBytes > MAX_ALWAYS_LOADED_BYTES) {
    fault(path, `always-loaded startup text is ${totalBytes} bytes; the 15 KB limit is ${MAX_ALWAYS_LOADED_BYTES}`);
  }
}

function checkManifest() {
  const pluginPath = join(root, "plugin.json");
  const marketPath = join(root, ".github/plugin/marketplace.json");
  const plugin = readJson(pluginPath);
  const market = readJson(marketPath);
  if (!plugin || !market) return;

  if (plugin.$schema !== SCHEMA) fault(pluginPath, `$schema must be ${SCHEMA}`);
  if (!PLUGIN_NAME.test(plugin.name ?? "")) fault(pluginPath, `name "${plugin.name}" is not valid`);
  const version = typeof plugin.version === "string" ? plugin.version : "";
  if (!version) fault(pluginPath, "version is missing or is not a string");
  const hasPluginLicense =
    typeof plugin.license === "string" &&
    plugin.license.trim().length > 0 &&
    plugin.license.trim() === plugin.license;
  if (plugin.license !== undefined && !hasPluginLicense) {
    fault(pluginPath, "license must be a trimmed non-empty string when specified");
  }
  const checkChildLicense = (targetPath, childObj) => {
    if (hasPluginLicense) {
      if (childObj.license !== plugin.license) {
        fault(targetPath, `license "${childObj.license}" differs from plugin.json license "${plugin.license}"`);
      }
    } else if (plugin.license === undefined && childObj.license !== undefined) {
      fault(targetPath, `license "${childObj.license}" is set while plugin.json has no license`);
    }
  };

  if (market.license !== undefined) {
    fault(marketPath, "license must be set on plugins[0].license, not at marketplace.json root");
  }
  if (!Array.isArray(market.plugins)) {
    fault(marketPath, "plugins must be an array");
  } else {
    const entry = market.plugins.find((p) => p?.name === plugin.name);
    if (!entry) fault(marketPath, `no plugin entry named "${plugin.name}"`);
    else {
      if (entry.version !== plugin.version) {
        fault(marketPath, `version ${entry.version} differs from plugin.json version ${plugin.version}`);
      }
      checkChildLicense(marketPath, entry);
    }
  }
  if (market.metadata?.version !== plugin.version) {
    fault(marketPath, `metadata.version ${market.metadata?.version} differs from plugin.json version ${plugin.version}`);
  }

  for (const relManifest of [".claude-plugin/plugin.json", ".codex-plugin/plugin.json", "gemini-extension.json"]) {
    const hostPath = join(root, relManifest);
    if (!pathOrLinkExists(hostPath)) continue;
    const safeHostPath = checkExistingFileInsideDir(root, relManifest);
    if (!safeHostPath) {
      fault(hostPath, "file is missing, is not a regular file, or escapes root");
      continue;
    }
    const host = readJson(safeHostPath);
    if (!host) continue;
    if (host.name !== plugin.name) fault(hostPath, `name "${host.name}" differs from plugin.json name "${plugin.name}"`);
    if (host.version !== plugin.version) fault(hostPath, `version ${host.version} differs from plugin.json version ${plugin.version}`);
    checkChildLicense(hostPath, host);
    if (relManifest === "gemini-extension.json") {
      if (typeof plugin.description === "string" && host.description !== plugin.description) {
        fault(hostPath, "description differs from plugin.json description");
      }
      if (host.contextFileName !== "dev-loop-context.md") fault(hostPath, 'contextFileName must be "dev-loop-context.md"');
    }
  }

  const claudeMarketPath = join(root, ".claude-plugin/marketplace.json");
  if (pathOrLinkExists(claudeMarketPath)) {
    const safeClaudeMarketPath = checkExistingFileInsideDir(root, ".claude-plugin/marketplace.json");
    if (!safeClaudeMarketPath) {
      fault(claudeMarketPath, "file is missing, is not a regular file, or escapes root");
    } else {
      const claudeMarket = readJson(safeClaudeMarketPath);
      if (claudeMarket) {
        if (claudeMarket.name !== plugin.name) {
          fault(claudeMarketPath, `name "${claudeMarket.name}" differs from plugin.json name "${plugin.name}"`);
        }
        if (claudeMarket.license !== undefined) {
          fault(claudeMarketPath, "license must be set on plugins[0].license, not at marketplace.json root");
        }
        if (!Array.isArray(claudeMarket.plugins)) {
          fault(claudeMarketPath, "plugins must be an array");
        } else {
          const claudeEntry = claudeMarket.plugins.find((p) => p?.name === plugin.name);
          if (!claudeEntry) fault(claudeMarketPath, `no plugin entry named "${plugin.name}"`);
          else {
            if (claudeEntry.version !== plugin.version) {
              fault(claudeMarketPath, `version ${claudeEntry.version} differs from plugin.json version ${plugin.version}`);
            }
            checkChildLicense(claudeMarketPath, claudeEntry);
          }
        }
        if (claudeMarket.metadata?.version !== undefined && claudeMarket.metadata.version !== plugin.version) {
          fault(claudeMarketPath, `metadata.version ${claudeMarket.metadata.version} differs from plugin.json version ${plugin.version}`);
        }
      }
    }
  }

  const changelogPath = join(root, "CHANGELOG.md");
  if (!existsSync(changelogPath)) fault(changelogPath, "file is missing");
  else if (version && !new RegExp(`^## ${version.replace(/\./g, "\\.")}\\b`, "m").test(readFileSync(changelogPath, "utf8"))) {
    fault(changelogPath, `no "## ${version}" entry`);
  }
}

function checkRules(agentsBytes) {
  const rulesDir = join(root, "com.github.copilot/rules");
  if (!existsSync(rulesDir)) return fault(rulesDir, "folder is missing");
  const corePath = join(rulesDir, "core.mdc");
  if (!existsSync(corePath)) fault(corePath, "file is missing");
  let copilotRulesBytes = 0;
  for (const file of readdirSync(rulesDir)) {
    const path = join(rulesDir, file);
    if (!file.endsWith(".mdc")) {
      fault(path, "Copilot loads only .mdc rule files; rename it or remove it");
      continue;
    }
    const { text, fields } = readFrontmatter(path);
    copilotRulesBytes += utf8Bytes(text);
    if (!fields) {
      fault(path, "frontmatter is missing");
      continue;
    }
    if (!fields.description) fault(path, "frontmatter needs a description");
    if (fields.alwaysApply !== "true" && !fields.globs) {
      fault(path, "set alwaysApply: true or globs, or the rule does not load by default");
    }
    const lines = text.trimEnd().split(/\r?\n/).length;
    if (lines > MAX_RULE_LINES) fault(path, `${lines} lines; the limit is ${MAX_RULE_LINES}`);
  }

  const geminiExtPath = join(root, "gemini-extension.json");
  const geminiMdPath = join(root, "dev-loop-context.md");
  const hasGeminiExt = pathOrLinkExists(geminiExtPath);
  const hasGeminiMd = pathOrLinkExists(geminiMdPath);
  let validGeminiMdPath = null;
  let geminiBytes = 0;
  if (hasGeminiExt || hasGeminiMd) {
    if (!hasGeminiExt) fault(geminiExtPath, "file is missing while dev-loop-context.md is present");
    validGeminiMdPath = checkExistingFileInsideDir(root, "dev-loop-context.md");
    if (!validGeminiMdPath) {
      fault(geminiMdPath, "file is missing, is not a regular file, or escapes root");
    } else {
      const geminiText = readFileSync(validGeminiMdPath, "utf8");
      geminiBytes = utf8Bytes(geminiText);
      if (existsSync(corePath) && geminiText !== stripFrontmatter(readFileSync(corePath, "utf8"))) {
        fault(geminiMdPath, "content differs from com.github.copilot/rules/core.mdc body");
      }
    }
  }

  const workspaceGemini = checkExistingFileInsideDir(root, "GEMINI.md");
  if (!workspaceGemini && pathOrLinkExists(join(root, "GEMINI.md"))) {
    fault(join(root, "GEMINI.md"), "workspace context is not a regular file or escapes root");
  }
  const workspaceBytes = workspaceGemini ? utf8Bytes(readFileSync(workspaceGemini, "utf8")) : 0;
  checkStartupCeiling(rulesDir, agentsBytes + copilotRulesBytes + workspaceBytes);
  if (validGeminiMdPath) checkStartupCeiling(geminiMdPath, agentsBytes + geminiBytes + workspaceBytes);
}

function checkHooks(agentsBytes) {
  const hooksJsonPath = join(root, "hooks/hooks.json");
  const claudeHooksJsonPath = join(root, ".claude-plugin/hooks.json");
  const claudePluginPath = join(root, ".claude-plugin/plugin.json");
  const defaultSessionStart = join(root, "hooks/session-start");
  const hasDefaultSessionStart = pathOrLinkExists(defaultSessionStart);

  const hookManifestPaths = [];
  for (const [relManifest, absManifest] of [
    ["hooks/hooks.json", hooksJsonPath],
    [".claude-plugin/hooks.json", claudeHooksJsonPath],
  ]) {
    if (!pathOrLinkExists(absManifest)) continue;
    const validManifest = checkExistingFileInsideDir(root, relManifest);
    if (!validManifest) fault(absManifest, "hook manifest is missing, is not a file, or escapes root");
    else hookManifestPaths.push(validManifest);
  }

  if (existsSync(claudePluginPath)) {
    let claudePlugin = null;
    try {
      const parsed = JSON.parse(readFileSync(claudePluginPath, "utf8"));
      if (isPlainObject(parsed)) claudePlugin = parsed;
    } catch {
      // Already reported by checkManifest()
    }
    if (claudePlugin) {
      if (pathOrLinkExists(claudeHooksJsonPath) && claudePlugin.hooks !== "./.claude-plugin/hooks.json") {
        fault(claudePluginPath, 'hooks must be "./.claude-plugin/hooks.json" when .claude-plugin/hooks.json is present');
      } else if (claudePlugin.hooks !== undefined) {
        if (typeof claudePlugin.hooks !== "string") {
          fault(claudePluginPath, "hooks must be a relative path string when specified");
        } else {
          const customHooksPath = checkExistingFileInsideDir(root, claudePlugin.hooks);
          if (!customHooksPath) {
            fault(claudePluginPath, `hooks path ${claudePlugin.hooks} is missing, is not a file, or escapes root`);
          } else if (!hookManifestPaths.includes(customHooksPath)) {
            hookManifestPaths.push(customHooksPath);
          }
        }
      }
    }
  }

  if (hookManifestPaths.length === 0) {
    if (hasDefaultSessionStart && !pathOrLinkExists(hooksJsonPath) && !pathOrLinkExists(claudeHooksJsonPath)) {
      fault(hooksJsonPath, "file is missing while hooks/session-start is present");
    }
    return;
  }

  const validatedExecPaths = new Set();
  function requireExecHookFile(relRef, reportPath, missingMsg = `referenced hook path ${relRef} is missing, is not a file, or escapes root`) {
    const target = checkExistingFileInsideDir(root, relRef);
    if (!target) return (fault(reportPath, missingMsg), null);
    if (process.platform !== "win32" && (statSync(target).mode & 0o111) === 0) {
      const relTarget = relative(root, target).replaceAll("\\", "/");
      if (!faults.some((f) => f.includes(relTarget) && f.includes("executable (+x)"))) fault(target, "hook script must be executable (+x)");
      return null;
    }
    if (readFileSync(target, "utf8").includes("\r")) {
      const relTarget = relative(root, target).replaceAll("\\", "/");
      if (!faults.some((f) => f.includes(relTarget) && f.includes("LF line endings"))) fault(target, "hook script must use LF line endings");
      return null;
    }
    validatedExecPaths.add(target);
    return target;
  }

  const validDefault = hasDefaultSessionStart
    ? requireExecHookFile("hooks/session-start", defaultSessionStart, "hook script is missing, is not a file, or escapes root")
    : null;

  const invocations = [];
  let defaultCovered = false;
  let parsedAnyManifest = false;
  for (const manifestPath of hookManifestPaths) {
    const hooksCfg = readJson(manifestPath);
    if (!hooksCfg) continue;
    parsedAnyManifest = true;

    for (const relRef of new Set(collectPluginRootRefs(hooksCfg))) requireExecHookFile(relRef, manifestPath);

    for (const cmd of parseSessionStartCommands(hooksCfg?.hooks?.SessionStart)) {
      if (cmd.invalidCommand) {
        fault(manifestPath, `SessionStart command must reference \${CLAUDE_PLUGIN_ROOT}/...: ${cmd.invalidCommand}`);
        continue;
      }
      if (cmd.unsupportedSyntax) {
        fault(manifestPath, `unsupported shell syntax or non-literal argument in SessionStart command: ${cmd.unsupportedSyntax}`);
        continue;
      }
      const scriptPath = checkExistingFileInsideDir(root, cmd.relPath);
      if (!scriptPath || !validatedExecPaths.has(scriptPath)) continue;
      if (cmd.args[0]) {
        const siblingRel = join(dirname(cmd.relPath), cmd.args[0]).replaceAll("\\", "/");
        if (pathOrLinkExists(join(root, siblingRel))) {
          const validSibling = requireExecHookFile(siblingRel, manifestPath, `SessionStart target ${siblingRel} is not a valid file inside root`);
          if (!validSibling) continue;
          if (validDefault && validSibling === validDefault) defaultCovered = true;
        }
      }
      if (validDefault && scriptPath === validDefault) defaultCovered = true;
      invocations.push({ scriptPath, args: cmd.args, shell: cmd.shell, matcher: cmd.matcher, bytes: 0, manifestPath });
    }
  }
  if (!parsedAnyManifest) return;
  if (validDefault && !defaultCovered) {
    invocations.push({ scriptPath: validDefault, args: [], shell: null, matcher: "", bytes: 0, manifestPath: hookManifestPaths[0] });
  }

  const runHook = (inv, env) =>
    spawnSync(inv.shell === "bash" ? "bash" : inv.scriptPath, inv.shell === "bash" ? [inv.scriptPath, ...inv.args] : inv.args, {
      cwd: root,
      env,
      encoding: "utf8",
      timeout: 5_000,
    });

  function parseHookJson(scriptPath, stdout, label) {
    const trimmed = (stdout || "").trim();
    if (!trimmed) return {};
    try {
      const parsed = JSON.parse(trimmed);
      if (!isPlainObject(parsed)) return (fault(scriptPath, `${label} output must be a JSON object when non-empty`), null);
      return parsed;
    } catch {
      return (fault(scriptPath, `${label} output must be valid JSON when non-empty`), null);
    }
  }

  for (const inv of invocations) {
    const baseHookEnv = { ...process.env, CLAUDE_PLUGIN_ROOT: root };
    delete baseHookEnv.COPILOT_CLI;
    delete baseHookEnv.GEMINI_PROJECT_DIR;

    const copilotRes = runHook(inv, { ...baseHookEnv, COPILOT_CLI: "1" });
    if (copilotRes.status !== 0 || copilotRes.error) {
      fault(inv.scriptPath, `COPILOT_CLI=1 guard check failed with status ${copilotRes.status ?? copilotRes.error?.code ?? "error"}`);
    } else {
      const parsed = parseHookJson(inv.scriptPath, copilotRes.stdout, "COPILOT_CLI=1");
      if (parsed && hookContextStrings(parsed).length > 0) {
        fault(inv.scriptPath, "must not emit additionalContext or systemMessage when COPILOT_CLI=1 (causes duplicate core loading)");
      }
    }

    const geminiRes = runHook(inv, { ...baseHookEnv, GEMINI_PROJECT_DIR: root });
    if (geminiRes.status !== 0 || geminiRes.error) {
      fault(inv.scriptPath, `GEMINI_PROJECT_DIR guard check failed with status ${geminiRes.status ?? geminiRes.error?.code ?? "error"}`);
    } else {
      const parsed = parseHookJson(inv.scriptPath, geminiRes.stdout, "GEMINI_PROJECT_DIR");
      if (parsed && hookContextStrings(parsed).length > 0) {
        fault(inv.scriptPath, "must not emit additionalContext or systemMessage when GEMINI_PROJECT_DIR is set (causes duplicate core loading)");
      }
    }

    const claudeRes = runHook(inv, baseHookEnv);
    if (claudeRes.status !== 0 || claudeRes.error) {
      fault(inv.scriptPath, `SessionStart hook failed when COPILOT_CLI is unset with status ${claudeRes.status ?? claudeRes.error?.code ?? "error"}`);
    } else {
      const parsed = parseHookJson(inv.scriptPath, claudeRes.stdout, "SessionStart");
      if (parsed) for (const s of hookContextStrings(parsed)) inv.bytes += utf8Bytes(s);
    }
  }

  if (invocations.length > 0) {
    const events = new Set(["startup", "resume", "clear", "compact"]);
    for (const inv of invocations) {
      inv.hasNonLiteral = false;
      if (!inv.matcher || inv.matcher === "*") inv.matcherRe = null;
      else {
        try {
          inv.matcherRe = new RegExp(inv.matcher);
        } catch {
          fault(inv.manifestPath, `invalid SessionStart matcher regex "${inv.matcher}"`);
          inv.matcherRe = null;
        }
        const inner = inv.matcher.trim().replace(/^\^?\((?:\?:)?([^()]+)\)\$?$/, "$1");
        for (const alt of inner.split("|")) {
          const clean = alt.replace(/^\^|\$$/g, "").trim();
          if (/^[A-Za-z0-9_-]+$/.test(clean)) events.add(clean);
          else inv.hasNonLiteral = true;
        }
      }
    }
    const anchoredLitRe = /^\^(?:[A-Za-z0-9_-]+|\((?:\?:)?[A-Za-z0-9_-]+(?:\|[A-Za-z0-9_-]+)*\))\$$/;
    const nonLiteralBound = invocations.some((inv) => inv.hasNonLiteral)
      ? invocations.filter((inv) => !inv.matcherRe || inv.hasNonLiteral || !anchoredLitRe.test(inv.matcher.trim())).reduce((s, inv) => s + inv.bytes, 0)
      : 0;
    const maxInjected = Math.max(
      nonLiteralBound,
      ...[...events].map((ev) => invocations.filter((inv) => !inv.matcherRe || inv.matcherRe.test(ev)).reduce((s, inv) => s + inv.bytes, 0)),
    );
    const claudeMdPath = join(root, "CLAUDE.md");
    const claudeMdBytes = existsSync(claudeMdPath) ? utf8Bytes(readFileSync(claudeMdPath, "utf8")) : 0;
    checkStartupCeiling(hookManifestPaths[0], agentsBytes + claudeMdBytes + maxInjected);
  }
}

function checkSkillLinks(skillDir, mdPath, text) {
  for (const [, link] of text.matchAll(SKILL_LINK_RE)) {
    if (!checkExistingFileInsideDir(skillDir, link)) fault(mdPath, `linked file ${link} is missing, is not a file, or escapes skill folder`);
  }
}

function checkSkills() {
  const skillsDir = join(root, "skills");
  if (!existsSync(skillsDir)) return fault(skillsDir, "folder is missing");
  for (const name of readdirSync(skillsDir)) {
    const path = join(skillsDir, name, "SKILL.md");
    if (!existsSync(path)) {
      fault(join(skillsDir, name), "SKILL.md is missing");
      continue;
    }
    const { text, fields } = readFrontmatter(path);
    if (!fields) {
      fault(path, "frontmatter is missing");
      continue;
    }
    if (fields.name !== name) fault(path, `name "${fields.name}" must equal the folder name "${name}"`);
    if (!SKILL_NAME.test(fields.name ?? "") || fields.name.length > 64) fault(path, "name is not valid");
    if (!fields.description) fault(path, "description is missing");
    else if (fields.description.length > MAX_DESCRIPTION) {
      fault(path, `description has ${fields.description.length} characters; the limit is ${MAX_DESCRIPTION}`);
    }
    const skillDir = join(skillsDir, name);
    checkSkillLinks(skillDir, path, text);
    for (const subdir of ["references", "assets"]) {
      for (const mdFile of walkMarkdownFiles(skillDir, join(skillDir, subdir))) checkSkillLinks(skillDir, mdFile, readFileSync(mdFile, "utf8"));
    }
    if (name === "dev-loop") {
      for (const reqRel of [
        "references/hosts/README.md",
        "references/hosts/copilot.md",
        "references/hosts/claude.md",
        "references/hosts/gemini.md",
      ]) {
        if (!checkExistingFileInsideDir(skillDir, reqRel)) fault(join(skillDir, reqRel), `required host reference ${reqRel} is missing`);
      }
    }
  }
}

function checkPackageJson() {
  const pkgPath = join(root, "package.json");
  if (!pathOrLinkExists(pkgPath)) {
    if (pathOrLinkExists(join(root, "scripts/dev-loop-cli.mjs"))) fault(pkgPath, "package.json: missing root package.json");
    return;
  }
  if (lstatSync(pkgPath).isSymbolicLink() || !checkExistingFileInsideDir(root, "package.json")) {
    fault(pkgPath, "package.json: must be a regular file inside repo root");
    return;
  }
  const pkg = readJson(pkgPath);
  const pluginPath = join(root, "plugin.json");
  const plugin = existsSync(pluginPath) ? readJson(pluginPath) : null;
  if (!pkg) return;
  if (plugin && pkg.name !== plugin.name) fault(pkgPath, `package.json: name "${pkg.name}" !== plugin.json "${plugin.name}"`);
  if (plugin && pkg.version !== plugin.version) fault(pkgPath, `package.json: version "${pkg.version}" !== plugin.json "${plugin.version}"`);
  if (pkg.private !== false) fault(pkgPath, "package.json: private must be false for npx execution");
  if (pkg.license !== "MIT") fault(pkgPath, 'package.json: license must be "MIT"');
  if (plugin && typeof plugin.license === "string" && pkg.license !== plugin.license) {
    fault(pkgPath, `package.json: license "${pkg.license}" !== plugin.json "${plugin.license}"`);
  }
  if (pkg.type !== "module") fault(pkgPath, 'package.json: type must be "module"');
  if (typeof pkg.engines?.node !== "string" || !pkg.engines.node.trim()) fault(pkgPath, "package.json: engines.node is required");
  for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies", "bundleDependencies", "bundledDependencies"]) {
    if (pkg[field] !== undefined && (!isPlainObject(pkg[field]) || Object.keys(pkg[field]).length > 0)) fault(pkgPath, `package.json: ${field} must be empty`);
  }
  for (const hook of ["preinstall", "install", "postinstall", "prepare"]) {
    if (pkg.scripts?.[hook] !== undefined) fault(pkgPath, `package.json: lifecycle install script "${hook}" is forbidden`);
  }
  const requiredBins = ["dev-loop", "dev-loop-init", "dev-loop-metrics"];
  if (!isPlainObject(pkg.bin) || requiredBins.some((k) => typeof pkg.bin[k] !== "string")) {
    fault(pkgPath, `package.json: bin must define ${requiredBins.join(", ")}`);
    return;
  }
  for (const [cmd, relTarget] of Object.entries(pkg.bin)) {
    const target = typeof relTarget === "string" && !isAbsolute(relTarget) ? checkExistingFileInsideDir(root, relTarget) : null;
    if (!target || lstatSync(target).isSymbolicLink()) {
      fault(pkgPath, `package.json: bin "${cmd}" must be a relative non-symlink file inside repo root`);
      continue;
    }
    const text = readFileSync(target, "utf8");
    if (!text.startsWith("#!/usr/bin/env node\n") || text.includes("\r")) fault(target, `bin "${cmd}" needs LF #!/usr/bin/env node shebang`);
    if (process.platform !== "win32" && (statSync(target).mode & 0o111) === 0) fault(target, `bin "${cmd}" target must be executable`);
  }
}

function checkSafetyCanaries() {
  const canaryScript = join(root, "scripts/run-canaries.mjs");
  if (!existsSync(canaryScript)) {
    fault(canaryScript, "missing safety canary runner");
    return;
  }
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  for (const key of Object.keys(env)) {
    if (key.startsWith("GIT_")) delete env[key];
  }
  const res = spawnSync(process.execPath, [canaryScript, "--json"], {
    cwd: root,
    env,
    encoding: "utf8",
  });
  if (res.error) {
    fault(canaryScript, `cannot execute safety canaries (${res.error.message})`);
    return;
  }
  let parsed = null;
  try {
    parsed = JSON.parse(res.stdout || "");
  } catch {
    fault(canaryScript, `invalid JSON output from safety canaries (exit ${res.status}): ${(res.stderr || res.stdout || "").trim()}`);
    return;
  }
  if (!Array.isArray(parsed?.canaries)) {
    fault(canaryScript, "safety canaries output missing 'canaries' array");
    return;
  }
  for (const canary of parsed.canaries) {
    if (!canary?.ok) {
      fault(canaryScript, `safety canary ${canary?.id || "unknown"} failed: ${canary?.detail || "unknown failure"}`);
    }
  }
  if (res.status !== 0 && parsed.canaries.every((c) => c?.ok)) {
    fault(canaryScript, `safety canaries exited with status ${res.status}`);
  }
}

export function checkRepo(repoRoot = defaultRoot, { runSafetyCanaries = false } = {}) {
  const prevRoot = root;
  const prevFaults = faults;
  root = repoRoot;
  faults = [];
  try {
    const agentsPath = join(root, "AGENTS.md");
    const agentsBytes = existsSync(agentsPath) ? utf8Bytes(readFileSync(agentsPath, "utf8")) : 0;
    checkManifest();
    checkPackageJson();
    checkRules(agentsBytes);
    checkHooks(agentsBytes);
    checkSkills();
    if (runSafetyCanaries) checkSafetyCanaries();
    return faults;
  } finally {
    root = prevRoot;
    faults = prevFaults;
  }
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  }
}

function shouldRunDefaultCanaries(repoDir) {
  if (existsSync(join(repoDir, "scripts/run-canaries.mjs"))) return true;
  const pkgPath = join(repoDir, "package.json");
  if (!existsSync(pkgPath)) return false;
  try {
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
    return Boolean(pkg?.scripts?.canaries);
  } catch {
    return false;
  }
}

if (isMainModule()) {
  const faults = checkRepo(defaultRoot, {
    runSafetyCanaries: shouldRunDefaultCanaries(defaultRoot),
  });
  if (faults.length > 0) {
    console.error(`check: ${faults.length} fault(s)`);
    for (const line of faults) console.error(`- ${line}`);
    process.exit(1);
  }
  console.log("check: no faults");
}
