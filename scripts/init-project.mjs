#!/usr/bin/env node
import { accessSync, constants, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

export const MAX_AGENTS_BYTES = 5_500;
const VALID_HOSTS = new Set(["copilot", "claude", "gemini"]);
const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FLOW_INDEX_ASSET = join(PLUGIN_ROOT, "skills/flow-docs/assets/flow-index.md");
const PROJECT_PROFILE_ASSET = join(PLUGIN_ROOT, "skills/dev-loop/assets/project-profile.md");
const GEMINI_COMMANDS = [
  "gemini extensions install https://github.com/obra/superpowers",
  "gemini extensions install https://github.com/divydvd/dev-loop",
  "gemini extensions enable superpowers",
  "gemini extensions enable dev-loop",
];
const USAGE = "Usage: dev-loop init --host <copilot|claude|gemini> [--dir <path>] [--force] [-h|--help]";
const isPlainObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);

function assertSafeTargetSegments(realRoot, segments) {
  let current = realRoot;
  for (let i = 0; i < segments.length; i += 1) {
    current = join(current, segments[i]);
    const rel = segments.slice(0, i + 1).join("/");
    const stat = lstatSync(current, { throwIfNoEntry: false });
    if (!stat) continue;
    if (stat.isSymbolicLink()) throw new Error(`Refusing to traverse symlink inside target directory: ${rel}`);
    const isLeaf = i === segments.length - 1;
    if (!isLeaf && !stat.isDirectory()) throw new Error(`Expected directory at ${rel}`);
    if (isLeaf && !stat.isFile()) throw new Error(`Expected regular file at ${rel}`);
  }
  return current;
}

function findDevLoopProfileRange(text) {
  const lines = text.split("\n");
  let offset = 0;
  let inFence = null;
  let inHtmlComment = false;
  let sectionStart = -1;
  for (const line of lines) {
    const lineStart = offset;
    offset += line.length + 1;
    if (inFence) {
      if (new RegExp(`^ {0,3}${inFence.char}{${inFence.len},}[ \\t]*$`).test(line)) inFence = null;
      continue;
    }
    if (inHtmlComment) {
      const closeIdx = line.lastIndexOf("-->");
      if (closeIdx !== -1 && closeIdx > line.lastIndexOf("<!--")) inHtmlComment = false;
      continue;
    }
    const fenceMatch = line.match(/^ {0,3}(?:(`{3,})[^`]*|(~{3,}).*)$/);
    if (fenceMatch) {
      const run = fenceMatch[1] ?? fenceMatch[2];
      inFence = { char: run[0], len: run.length };
      continue;
    }
    if (line.includes("<!--")) {
      if (line.lastIndexOf("<!--") > line.lastIndexOf("-->")) inHtmlComment = true;
      if (line.trimStart().startsWith("<!--")) continue;
    }
    const headingMatch = line.match(/^(#{1,2})\s+(.*)$/);
    if (!headingMatch) continue;
    if (sectionStart === -1) {
      if (headingMatch[1] === "##" && headingMatch[2].trim() === "Dev-loop profile") sectionStart = lineStart;
    } else {
      return { start: sectionStart, end: lineStart };
    }
  }
  return sectionStart === -1 ? null : { start: sectionStart, end: text.length };
}

function planAgentsContent(agentsPath, profileTemplate, force) {
  const fullProfile = `${profileTemplate.replace(/\r\n/g, "\n").trimEnd()}\n`;
  const existing = existsSync(agentsPath) ? readFileSync(agentsPath, "utf8").replace(/\r\n/g, "\n") : "";
  if (!existing.trim()) {
    const bytes = Buffer.byteLength(fullProfile, "utf8");
    if (bytes > MAX_AGENTS_BYTES) throw new Error(`Starter AGENTS.md exceeds ${MAX_AGENTS_BYTES} UTF-8 bytes (< 5.5 KB).`);
    return { content: fullProfile, bytes, action: "created" };
  }
  const range = findDevLoopProfileRange(existing);
  if (range && !force) {
    throw new Error("AGENTS.md already contains a '## Dev-loop profile' section; pass --force to replace it.");
  }
  const strippedProfile = `${fullProfile.replace(/<!--[\s\S]*?-->\n?/g, "").replace(/\n{3,}/g, "\n\n").trim()}\n`;
  for (const block of [fullProfile, strippedProfile]) {
    const trimmed = block.trim();
    let content;
    if (!range) {
      content = `${existing.trimEnd()}\n\n${trimmed}\n`;
    } else {
      const before = existing.slice(0, range.start).trimEnd();
      const after = existing.slice(range.end).trimStart();
      content = `${before ? `${before}\n\n` : ""}${trimmed}${after ? `\n\n${after.trimEnd()}\n` : "\n"}`;
    }
    const bytes = Buffer.byteLength(content, "utf8");
    if (bytes <= MAX_AGENTS_BYTES) return { content, bytes, action: range ? "replaced" : "appended" };
  }
  throw new Error(`AGENTS.md would exceed ${MAX_AGENTS_BYTES} UTF-8 bytes (< 5.5 KB limit); shorten existing AGENTS.md first.`);
}

function planSettingsContent(realRoot, host) {
  if (host === "gemini") return null;
  const segments = host === "copilot" ? [".github", "copilot", "settings.json"] : [".claude", "settings.json"];
  const relPath = segments.join("/");
  const settingsPath = assertSafeTargetSegments(realRoot, segments);
  const existed = existsSync(settingsPath);
  let existing = {};
  if (existed) {
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(settingsPath, "utf8"));
    } catch (err) {
      throw new Error(`Invalid JSON in ${relPath}: ${err.message}`);
    }
    if (!isPlainObject(parsed)) throw new Error(`${relPath} must contain a top-level JSON object.`);
    for (const key of ["enabledPlugins", "extraKnownMarketplaces"]) {
      if (parsed[key] !== undefined && !isPlainObject(parsed[key])) throw new Error(`${relPath}: ${key} must be a JSON object.`);
    }
    existing = parsed;
  }
  const merged = {
    ...existing,
    enabledPlugins: { ...(existing.enabledPlugins ?? {}), "superpowers@superpowers-marketplace": true, "dev-loop@dev-loop": true },
    extraKnownMarketplaces: {
      ...(existing.extraKnownMarketplaces ?? {}),
      "superpowers-marketplace": { source: { source: "github", repo: "obra/superpowers-marketplace" } },
      "dev-loop": { source: { source: "github", repo: "divydvd/dev-loop" } },
    },
  };
  return { path: settingsPath, content: `${JSON.stringify(merged, null, 2)}\n`, action: existed ? "merged" : "created" };
}

function commitPlannedWrites(writes) {
  for (const w of writes) {
    let checkPath = existsSync(w.path) ? w.path : dirname(w.path);
    while (!existsSync(checkPath)) checkPath = dirname(checkPath);
    accessSync(checkPath, constants.W_OK);
    if (existsSync(w.path)) accessSync(dirname(w.path), constants.W_OK);
    w.prev = existsSync(w.path) ? readFileSync(w.path) : null;
  }
  const createdDirs = [];
  const committed = [];
  try {
    for (let i = 0; i < writes.length; i += 1) {
      const w = writes[i];
      let cur = dirname(w.path);
      const missing = [];
      while (!existsSync(cur)) { missing.unshift(cur); cur = dirname(cur); }
      for (const d of missing) { mkdirSync(d); createdDirs.push(d); }
      const tmp = `${w.path}.dev-loop-tmp-${process.pid}-${i}`;
      writeFileSync(tmp, w.content, "utf8");
      renameSync(tmp, w.path);
      committed.push(w);
    }
  } catch (err) {
    for (const w of committed.reverse()) {
      try { if (w.prev === null) rmSync(w.path, { force: true }); else writeFileSync(w.path, w.prev); } catch { /* best-effort rollback */ }
    }
    for (const d of createdDirs.reverse()) {
      try { rmSync(d, { recursive: true, force: true }); } catch { /* best-effort rollback */ }
    }
    throw err;
  }
}

export function initProject({ host, dir = process.cwd(), force = false } = {}) {
  if (!VALID_HOSTS.has(host)) throw new Error(`Invalid or missing --host "${host ?? ""}". Expected copilot, claude, or gemini.`);
  const resolvedDir = resolve(dir);
  const dirStat = statSync(resolvedDir, { throwIfNoEntry: false });
  if (!dirStat || !dirStat.isDirectory()) throw new Error(`Target directory does not exist or is not a directory: ${resolvedDir}`);
  const realRoot = realpathSync(resolvedDir);
  const settingsPlan = planSettingsContent(realRoot, host);
  const flowIndexPath = assertSafeTargetSegments(realRoot, ["docs", "flows", "INDEX.md"]);
  const agentsPath = assertSafeTargetSegments(realRoot, ["AGENTS.md"]);
  const flowTemplate = `${readFileSync(FLOW_INDEX_ASSET, "utf8").replace(/\r\n/g, "\n").trimEnd()}\n`;
  const agentsPlan = planAgentsContent(agentsPath, readFileSync(PROJECT_PROFILE_ASSET, "utf8"), Boolean(force));
  const flowExists = existsSync(flowIndexPath);
  const writes = [
    ...(settingsPlan ? [{ path: settingsPlan.path, content: settingsPlan.content }] : []),
    ...(!flowExists || force ? [{ path: flowIndexPath, content: flowTemplate }] : []),
    { path: agentsPath, content: agentsPlan.content },
  ];
  commitPlannedWrites(writes);
  return {
    host, dir: realRoot, settingsPath: settingsPlan ? settingsPlan.path : null, flowIndexPath, agentsPath, agentsBytes: agentsPlan.bytes,
    actions: { settings: settingsPlan ? settingsPlan.action : "none", flowIndex: !flowExists ? "created" : force ? "overwritten" : "preserved", agents: agentsPlan.action },
    instructions: host === "gemini" ? [...GEMINI_COMMANDS] : [],
  };
}

export function parseInitArgs(argv, cwd = process.cwd()) {
  const args = argv[0] === "init" ? argv.slice(1) : [...argv];
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: false,
    options: {
      host: { type: "string" },
      dir: { type: "string" },
      force: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (positionals.length > 0) throw new Error(`Unexpected positional argument: ${positionals[0]}`);
  return { host: values.host ?? null, dir: values.dir ? resolve(cwd, values.dir) : cwd, force: values.force, help: values.help };
}

export function runInitCli(argv, { cwd = process.cwd(), stdout = (s) => console.log(s), stderr = (s) => console.error(s) } = {}) {
  try {
    const parsed = parseInitArgs(argv, cwd);
    if (parsed.help) {
      stdout(USAGE);
      return 0;
    }
    const res = initProject(parsed);
    if (res.settingsPath) stdout(`settings (${res.actions.settings}): ${res.settingsPath}`);
    stdout(`flow index (${res.actions.flowIndex}): ${res.flowIndexPath}`);
    stdout(`AGENTS.md (${res.actions.agents}, ${res.agentsBytes} B): ${res.agentsPath}`);
    if (res.instructions.length > 0) {
      stdout("Run these Gemini CLI commands to install and enable the extensions:");
      for (const cmd of res.instructions) stdout(`  ${cmd}`);
    }
    return 0;
  } catch (err) {
    stderr(`dev-loop init error: ${err.message}`);
    return 1;
  }
}

export function isDirectCliExecution(metaUrl, argv1 = process.argv[1]) {
  if (!argv1) return false;
  try {
    return realpathSync(resolve(argv1)) === realpathSync(fileURLToPath(metaUrl));
  } catch {
    return resolve(argv1) === fileURLToPath(metaUrl);
  }
}

if (isDirectCliExecution(import.meta.url)) process.exitCode = runInitCli(process.argv.slice(2));
