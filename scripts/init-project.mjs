#!/usr/bin/env node
import { randomBytes } from "node:crypto";
import { accessSync, closeSync, constants, existsSync, fchmodSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

export const MAX_AGENTS_BYTES = 5_500;
const VALID_HOSTS = new Set(["copilot", "claude", "gemini"]);
const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FLOW_INDEX_ASSET = join(PLUGIN_ROOT, "skills/flow-docs/assets/flow-index.md");
const PROJECT_PROFILE_ASSET = join(PLUGIN_ROOT, "skills/dev-loop/assets/project-profile.md");
const GEMINI_COMMANDS = [
  "gemini extensions install https://github.com/obra/superpowers", "gemini extensions install https://github.com/divydvd/dev-loop",
  "gemini extensions enable superpowers", "gemini extensions enable dev-loop",
];
const USAGE = "Usage: dev-loop init --host <copilot|claude|gemini|all|host,host,...> [--dir <path>] [--force] [-h|--help]";
const isPlainObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const defaultFsOps = { openSync, writeFileSync, fchmodSync, closeSync, linkSync, renameSync, rmSync, nonce: () => randomBytes(8).toString("hex") };

function resolveHosts(value) {
  const selection = typeof value === "string" ? value.trim() : "";
  if (selection === "all") return [...VALID_HOSTS];

  const hosts = new Set();
  for (const token of selection.split(",")) {
    const host = token.trim();
    if (!VALID_HOSTS.has(host)) {
      throw new Error(`Invalid or missing --host ${JSON.stringify(host)}. Expected ${[...VALID_HOSTS].join(", ")} or "all" on its own.`);
    }
    hosts.add(host);
  }
  return [...hosts];
}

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
  let offset = 0, leaf = null, inPara = false, sectionStart = -1;
  const containers = [];
  for (const rawLine of text.split("\n")) {
    const lineStart = offset;
    offset += rawLine.length + 1;
    let exp = "";
    for (const ch of rawLine) exp += ch === "\t" ? " ".repeat(4 - (exp.length % 4)) : ch;
    let end = exp.length; while (end > 0 && exp[end - 1] === " ") end -= 1; exp = exp.slice(0, end);
    let col = 0, m = 0;
    for (; m < containers.length; m += 1) {
      const c = containers[m], rest = exp.slice(col);
      if (c.bq) { const q = rest.match(/^ {0,3}> ?/); if (q) col += q[0].length; else break; }
      else if (c.closed) break;
      else if (!rest) { if (c.empty && m === containers.length - 1 && !leaf && !inPara) c.closed = true; col = exp.length; }
      else { const sp = rest.match(/^ */)[0].length; if (col + sp >= c.col) { col = c.col; c.empty = false; } else break; }
    }
    if (m < containers.length && leaf) { leaf = null; containers.length = m; }
    if (m === containers.length && leaf?.ch) {
      if (new RegExp(`^ {0,3}\\${leaf.ch}{${leaf.len},}$`).test(exp.slice(col))) leaf = null;
      continue;
    }
    if (m === containers.length && leaf?.comment) { if (exp.indexOf("-->", col) !== -1) leaf = null; continue; }
    if (col >= exp.length) { inPara = false; containers.length = m; continue; }
    let themed = false;
    while (col < exp.length) {
      const rest = exp.slice(col), bq = rest.match(/^ {0,3}> ?/);
      if (bq) { inPara = false; leaf = null; containers.length = m; containers.push({ bq: true }); m = containers.length; col += bq[0].length; continue; }
      if (/^ {0,3}(?:\* *\* *\*[* ]*|- *- *-[- ]*|_ *_ *_[_ ]*)$/.test(rest)) { inPara = false; containers.length = m; themed = true; break; }
      const lm = rest.match(/^( {0,3})([-*+]|\d{1,9}[.)])( +|$)/);
      if (lm && !(inPara && containers[m]?.marker !== lm[2].at(-1) && (!lm[3] || (lm[2].length > 1 && Number(lm[2].slice(0, -1)) !== 1)))) {
        inPara = false; leaf = null; containers.length = m;
        const step = !lm[3] || lm[3].length >= 5 ? 1 : lm[3].length;
        containers.push({ col: col + lm[1].length + lm[2].length + step, marker: lm[2].at(-1), empty: !lm[3], closed: false });
        m = containers.length; col = containers.at(-1).col;
        if (!lm[3]) { themed = true; break; }
        continue;
      }
      break;
    }
    if (themed) continue;
    const rest = exp.slice(col);
    if (/^ {4}/.test(rest)) { if (!inPara) containers.length = m; continue; }
    const fm = rest.match(/^ {0,3}(?:(`{3,})[^`]*|(~{3,}).*)$/);
    if (fm) { const r = fm[1] ?? fm[2]; containers.length = m; inPara = false; leaf = { ch: r[0], len: r.length }; continue; }
    if (/^ {0,3}<!--/.test(rest)) { containers.length = m; inPara = false; if (rest.indexOf("-->", rest.indexOf("<!--") + 2) === -1) leaf = { comment: true }; continue; }
    const hm = rest.match(/^ {0,3}(#{1,6})(?: +(.*))?$/);
    if (hm) {
      containers.length = m; inPara = false;
      if (m === 0 && hm[1].length <= 2) {
        let t = (hm[2] ?? "").trim(), hi = t.length; while (hi > 0 && t[hi - 1] === "#") hi -= 1;
        if (hi === 0 || (hi < t.length && t[hi - 1] === " ")) t = t.slice(0, hi).trimEnd();
        if (sectionStart === -1) { if (hm[1] === "##" && t === "Dev-loop profile") sectionStart = lineStart; }
        else return { start: sectionStart, end: lineStart };
      }
      continue;
    }
    if (!inPara) containers.length = m;
    inPara = true;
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
  if (range && !force) throw new Error("AGENTS.md already contains a '## Dev-loop profile' section; pass --force to replace it.");
  const strippedProfile = `${fullProfile.replace(/<!--[\s\S]*?-->\n?/g, "").replace(/\n{3,}/g, "\n\n").trim()}\n`;
  const before = range ? existing.slice(0, range.start).trimEnd() : existing.trimEnd();
  const after = range ? existing.slice(range.end).trimStart() : "";
  for (const block of [fullProfile, strippedProfile]) {
    const content = `${before ? `${before}\n\n` : ""}${block.trim()}${after ? `\n\n${after.trimEnd()}\n` : "\n"}`;
    const bytes = Buffer.byteLength(content, "utf8");
    if (bytes <= MAX_AGENTS_BYTES) return { content, bytes, action: range ? "replaced" : "appended" };
  }
  throw new Error(`AGENTS.md would exceed ${MAX_AGENTS_BYTES} UTF-8 bytes (< 5.5 KB limit); shorten existing AGENTS.md first.`);
}

function planSettingsContent(realRoot, host) {
  if (host === "gemini") return null;
  const segments = host === "copilot" ? [".github", "copilot", "settings.json"] : [".claude", "settings.json"];
  const relPath = segments.join("/"), settingsPath = assertSafeTargetSegments(realRoot, segments), existed = existsSync(settingsPath);
  let existing = {};
  if (existed) {
    let parsed;
    try { parsed = JSON.parse(readFileSync(settingsPath, "utf8")); } catch (err) { throw new Error(`Invalid JSON in ${relPath}: ${err.message}`); }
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

function stageFile(targetPath, data, mode, ops, stagedFiles) {
  const tmp = `${targetPath}.dev-loop-tmp-${process.pid}-${ops.nonce()}`;
  const fd = ops.openSync(tmp, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, mode ?? 0o666);
  stagedFiles.add(tmp);
  let closed = false;
  try { ops.writeFileSync(fd, data); if (mode !== null) ops.fchmodSync(fd, mode); closed = true; ops.closeSync(fd); return tmp; }
  finally { if (!closed) { try { ops.closeSync(fd); } catch { /* ignore */ } } }
}

function commitPlannedWrites(writes, fsOps = {}) {
  const ops = { ...defaultFsOps, ...fsOps };
  for (const w of writes) {
    const st = lstatSync(w.path, { throwIfNoEntry: false });
    if (st && !st.isFile()) throw new Error(`Expected regular file at ${w.path}`);
    let checkPath = st ? w.path : dirname(w.path);
    while (!existsSync(checkPath)) checkPath = dirname(checkPath);
    accessSync(checkPath, constants.W_OK);
    if (st) accessSync(dirname(w.path), constants.W_OK);
    w.existed = Boolean(st); w.mode = st ? st.mode & 0o777 : null;
  }
  const createdDirs = [], stagedFiles = new Set(), backups = new Set(), committed = [];
  try {
    for (const w of writes) {
      let cur = dirname(w.path); const missing = [];
      while (!existsSync(cur)) { missing.unshift(cur); cur = dirname(cur); }
      for (const d of missing) { mkdirSync(d); createdDirs.push(d); }
      w.tmp = stageFile(w.path, Buffer.from(w.content, "utf8"), w.mode, ops, stagedFiles);
      if (w.existed) { w.bak = `${w.path}.dev-loop-bak-${process.pid}-${ops.nonce()}`; ops.linkSync(w.path, w.bak); backups.add(w.bak); }
    }
    for (const w of writes) { ops.renameSync(w.tmp, w.path); stagedFiles.delete(w.tmp); committed.push(w); }
    for (const bak of backups) { try { ops.rmSync(bak, { force: true }); } catch { /* ignore */ } }
  } catch (err) {
    const rbErrors = [];
    for (const tmp of stagedFiles) { try { ops.rmSync(tmp, { force: true }); } catch { /* ignore */ } }
    for (const w of committed.reverse()) {
      if (w.existed) backups.delete(w.bak);
      try { if (w.existed) ops.renameSync(w.bak, w.path); else ops.rmSync(w.path, { force: true }); }
      catch (rbErr) { rbErrors.push(`${w.path}${w.existed ? ` (backup at ${w.bak})` : ""}: ${rbErr.message}`); }
    }
    for (const bak of backups) { try { ops.rmSync(bak, { force: true }); } catch { /* ignore */ } }
    if (rbErrors.length === 0) { for (const d of createdDirs.reverse()) { try { ops.rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ } } }
    if (rbErrors.length > 0) throw new Error(`${err.message} (rollback failed: ${rbErrors.join("; ")})`, { cause: err });
    throw err;
  }
}

export function initProject({ host, dir = process.cwd(), force = false, fsOps } = {}) {
  const hosts = resolveHosts(host);
  const resolvedDir = resolve(dir), dirStat = statSync(resolvedDir, { throwIfNoEntry: false });
  if (!dirStat?.isDirectory()) throw new Error(`Target directory does not exist or is not a directory: ${resolvedDir}`);
  const realRoot = realpathSync(resolvedDir);
  const settingsPlans = hosts.map((selectedHost) => [selectedHost, planSettingsContent(realRoot, selectedHost)]);
  const flowIndexPath = assertSafeTargetSegments(realRoot, ["docs", "flows", "INDEX.md"]), agentsPath = assertSafeTargetSegments(realRoot, ["AGENTS.md"]);
  const flowTemplate = `${readFileSync(FLOW_INDEX_ASSET, "utf8").replace(/\r\n/g, "\n").trimEnd()}\n`;
  const agentsPlan = planAgentsContent(agentsPath, readFileSync(PROJECT_PROFILE_ASSET, "utf8"), Boolean(force)), flowExists = existsSync(flowIndexPath);
  commitPlannedWrites([
    ...settingsPlans.map(([, plan]) => plan).filter(Boolean),
    ...(!flowExists || force ? [{ path: flowIndexPath, content: flowTemplate }] : []),
    { path: agentsPath, content: agentsPlan.content },
  ], fsOps);

  const result = {
    dir: realRoot, flowIndexPath, agentsPath, agentsBytes: agentsPlan.bytes,
    actions: { flowIndex: !flowExists ? "created" : force ? "overwritten" : "preserved", agents: agentsPlan.action },
    instructions: hosts.includes("gemini") ? [...GEMINI_COMMANDS] : [],
  };
  if (hosts.length === 1) {
    const [[selectedHost, plan]] = settingsPlans;
    return {
      ...result,
      host: selectedHost,
      settingsPath: plan?.path ?? null,
      actions: { ...result.actions, settings: plan?.action ?? "none" },
    };
  }
  return {
    ...result,
    hosts,
    settingsPaths: Object.fromEntries(settingsPlans.map(([selectedHost, plan]) => [selectedHost, plan?.path ?? null])),
    actions: {
      ...result.actions,
      settings: Object.fromEntries(settingsPlans.map(([selectedHost, plan]) => [selectedHost, plan?.action ?? "none"])),
    },
  };
}

export function parseInitArgs(argv, cwd = process.cwd()) {
  const args = argv[0] === "init" ? argv.slice(1) : [...argv];
  const { values, positionals } = parseArgs({
    args, allowPositionals: false,
    options: { host: { type: "string" }, dir: { type: "string" }, force: { type: "boolean", default: false }, help: { type: "boolean", short: "h", default: false } },
  });
  if (positionals.length > 0) throw new Error(`Unexpected positional argument: ${positionals[0]}`);
  return { host: values.host ?? null, dir: values.dir ? resolve(cwd, values.dir) : cwd, force: values.force, help: values.help };
}

export function runInitCli(argv, { cwd = process.cwd(), stdout = (s) => console.log(s), stderr = (s) => console.error(s) } = {}) {
  try {
    const parsed = parseInitArgs(argv, cwd);
    if (parsed.help) return (stdout(USAGE), 0);
    const res = initProject(parsed);
    if (res.settingsPaths) {
      for (const [host, path] of Object.entries(res.settingsPaths)) {
        if (path) stdout(`${host} settings (${res.actions.settings[host]}): ${path}`);
      }
    } else if (res.settingsPath) stdout(`settings (${res.actions.settings}): ${res.settingsPath}`);
    stdout(`flow index (${res.actions.flowIndex}): ${res.flowIndexPath}`);
    stdout(`AGENTS.md (${res.actions.agents}, ${res.agentsBytes} B): ${res.agentsPath}`);
    if (res.instructions.length > 0) {
      stdout("Run these Gemini CLI commands to install and enable the extensions:");
      for (const cmd of res.instructions) stdout(`  ${cmd}`);
    }
    return 0;
  } catch (err) { stderr(`dev-loop init error: ${err.message}`); return 1; }
}

export function isDirectCliExecution(metaUrl, argv1 = process.argv[1]) {
  if (!argv1) return false;
  try { return realpathSync(resolve(argv1)) === realpathSync(fileURLToPath(metaUrl)); }
  catch { return resolve(argv1) === fileURLToPath(metaUrl); }
}

if (isDirectCliExecution(import.meta.url)) process.exitCode = runInitCli(process.argv.slice(2));
