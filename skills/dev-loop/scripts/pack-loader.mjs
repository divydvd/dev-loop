#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

export const RESERVED_ROLE_IDS = new Set(["single-reviewer", "arch-correctness", "concurrency-state", "security-privacy", "ui-a11y", "skeptic-judge", "routing"]);
const PACK_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/, SLUG_ID_RE = /^[a-z0-9][a-z0-9-]{1,39}$/, ALLOWED_PACK_KEYS = new Set(["schemaVersion", "packId", "version", "description", "bindings", "forgeProvider", "specialistRoles", "validators"]);
const SECRET_KEY_RE = /(?:^|[_.-])(?:secret|password|passwd|token|authorization|credential|api[_-]?key|account[_-]?key|auth[_-]?token|access[_-]?token|private[_-]?key|client[_-]?secret)$/i, SECRET_CAMEL_RE = /(?:Secret|Password|Passwd|Token|Authorization|Credential|ApiKey|AccountKey|AuthToken|AccessToken|PrivateKey|ClientSecret)$/;
const RAW_SECRET_RE = /(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_.-]{16,}|sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|xox[baprs]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z0-9 ]{0,32}PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]{0,32}PRIVATE KEY-----|$))/g, URL_CRED_RE = /:(?:\/|\\\/){2}(?:\\[^/?#\s]|[^/?#\s:@"`\\])+:(?:\\[^/?#\s]|[^/?#\s@"`\\])+@/g, CAP_TAIL_URL_RE = /:(?:\/|\\\/){2}(?:(?:\\[^/?#\s]|[^/?#\s:@"`\\])+:(?:\\[^/?#\s]|[^/?#\s@"`\\])*|(?:\\[^/?#\s]|[^/?#\s@"`\\]){300,})\\?$/, BEARER_PREFIX_RE = /\b(Bearer|Basic)(\s+)/yi, LABELED_PREFIX_RE = /(?:(\\?["'`])[A-Za-z0-9_.-]{0,64}(?:api[_-]?key|account[_-]?key|private[_-]?key|secret|token|password|passwd|authorization)\1|(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{0,64}(?:api[_-]?key|account[_-]?key|private[_-]?key|secret|token|password|passwd|authorization))["'`]?\??\s*(?::=|:|=)\s*(?:(?:Bearer|Basic)\s+)?/yi, UNQUOTED_SEC_RE = /(?:\\(?!["'`])|[^\s"'`,;()\\])+/y, SECRET_HINT_RE = /bearer|basic|key|secret|token|pass|auth|:(?:\/|\\\/){2}|\\(?:u[0-9a-f{]|x[0-9a-f]{2})|gh[pousr]_|github_pat_|glpat-|sk-|AKIA|AIza|xox[baprs]-/i;
const EXTERNAL_REF_RE = /(?:https?:\/\/\S+|\bb\/\d{4,}\b|\bFB\d{4,}\b|\brdar:\/\/\d+\b|\bIssue\s+#\d+\b|\bRFC\s+\d+\b)/i, TOKEN_FILE_RE = /(?:^|\/|[-_.])(?:tokens?|themes?|palettes?)(?:[-_.]|\.[A-Za-z0-9]+$|$)/i, HASH_COMMENT_EXT_RE = /\.(?:py|pyi|sh|bash|zsh|rb|ya?ml|toml|conf|ini)$/i, INTERP_RE = /^(?:node|nodejs|deno|bun|tsx|ts-node|sh|bash|zsh|dash|ksh|python(?:\d+(?:\.\d+)?)?|py|ruby|perl|php)(?:\.exe)?$/i, HEX_COLOR_RE = /#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g, PX_LITERAL_RE = /\b\d+px\b/g;
const packError = (msg, exitCode = 2) => Object.assign(new Error(msg), { exitCode }), sha256Hex = (b) => createHash("sha256").update(b).digest("hex"), cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0), lstatOrNull = (p) => { try { return lstatSync(p); } catch { return null; } };
const readQuotedEnd = (s, p) => { const q = s[p]; for (let j = p + 1; j < s.length; j++) { if (s[j] === "\\") j++; else if (s[j] === q) return [j + 1, true]; } return [s.length, false]; }, oddEscBefore = (s, p) => { let b = 0; while (p > b && s[p - 1 - b] === "\\") b++; return (b & 1) === 1; }, trimOpenEsc = (b, cl) => { if (cl) return b; const m = /\\(?:u\{[0-9a-fA-F]{0,6}|u[0-9a-fA-F]{0,3}|x[0-9a-fA-F]?)?$/.exec(b); return m && !oddEscBefore(b, m.index) ? b.slice(0, m.index) : b; };
const UNSAFE_SUBPROC_ENV_RE = /^(?:NODE_|GIT_|LD_|DYLD_|BASH_FUNC_|BASH_ENV$|ENV$|SHELLOPTS$|BASHOPTS$|PS4$|ZDOTDIR$|PYTHON(?:STARTUP|PATH|INSPECT)$|RUBY(?:OPT|LIB)$|PERL(?:5OPT|5LIB|LIB)$)/i, sanitizedSubprocessEnv = (extra = {}) => ({ ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k === "NODE_EXTRA_CA_CERTS" || !UNSAFE_SUBPROC_ENV_RE.test(k))), ...extra }), runGit = (cwd, args) => execFileSync("git", ["-c", "core.quotepath=false", ...args], { cwd, env: sanitizedSubprocessEnv(), encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
function readSecretVal(s, p, minLen = 1) {
  if (p >= s.length) return null; if (s[p] === '"' || s[p] === "'" || s[p] === "`") { const [end, cl] = readQuotedEnd(s, p); return { end, redacted: (cl ? end - 1 : end) > p + 1 ? `${s[p]}[REDACTED]${s[p]}` : null }; } if (s[p] === "\\" && (s[p + 1] === '"' || s[p + 1] === "'" || s[p + 1] === "`")) { const q = s[p + 1]; for (let j = p + 2; j < s.length; j++) if (s[j] === q) { let b = 0; while (j - 1 - b >= p + 2 && s[j - 1 - b] === "\\") b++; if (b % 4 === 1) return { end: j + 1, redacted: j - 1 > p + 2 ? `\\${q}[REDACTED]\\${q}` : null }; } return { end: s.length, redacted: s.length > p + 2 ? `\\${q}[REDACTED]\\${q}` : null }; } UNQUOTED_SEC_RE.lastIndex = p; const m = UNQUOTED_SEC_RE.exec(s); return m && m[0].length >= minLen && !(minLen === 1 && /^(?:Bearer|Basic)$/i.test(m[0])) ? { end: p + m[0].length, redacted: "[REDACTED]" } : null;
}
function sanitizeLayer(s, depth = 0, outLimit = Infinity) {
  const base = depth > 0 ? s.replace(/:\/\/[^/?#\s:@]+:[^/?#\s@]+@/g, "://[REDACTED]@") : s, str = base.replace(URL_CRED_RE, "://[REDACTED]@").replace(RAW_SECRET_RE, "[REDACTED]"); let out = "", i = 0; while (i < str.length && (depth > 0 || out.length <= outLimit)) {
    BEARER_PREFIX_RE.lastIndex = i; LABELED_PREFIX_RE.lastIndex = i; const bm = BEARER_PREFIX_RE.exec(str), pm = bm || LABELED_PREFIX_RE.exec(str); if (pm) { const v = readSecretVal(str, i + pm[0].length, bm ? 8 : 1); out += v ? (v.redacted ? `${pm[0]}${v.redacted}` : str.slice(i, v.end)) : pm[0]; i = v ? v.end : i + pm[0].length; continue; }
    const ch = str[i]; if (depth < 3 && (ch === '"' || ch === "'" || ch === "`") && !oddEscBefore(str, i) && !(ch === "'" && i > 0 && /[A-Za-z0-9]/.test(str[i - 1]))) { const [end, cl] = readQuotedEnd(str, i), body = str.slice(i + 1, cl ? end - 1 : end), jb = trimOpenEsc(body, cl); if (SECRET_HINT_RE.test(body)) { let jsonOk = false; if (ch === '"') { try { const p = JSON.parse(`"${jb}"`), p0 = cl ? p : p.replace(/:\/\/(?:[^/?#\s:@]+:[^/?#\s@]*|[^/?#\s@]{300,})$/, "://[REDACTED]"), r = sanitizeLayer(p0, depth + 1); jsonOk = true; if (r !== p) { out += cl ? JSON.stringify(r) : JSON.stringify(r).slice(0, -1); i = end; continue; } } catch {} } if (!jsonOk) { const dec = jb.replace(/\\(\\|["'`]|n|r|t|u([0-9a-fA-F]{4})|u\{([0-9a-fA-F]{1,6})\}|x([0-9a-fA-F]{2})|(.))|\\$/g, (_m, e, u4, uBr, x2, o) => { if (e === undefined) return "\0"; const hex = u4 || uBr || x2; if (hex) { const cp = parseInt(hex, 16); return cp > 0x10FFFF ? `\0${e}` : cp === 0 ? "\uFFFD" : String.fromCodePoint(cp); } return o ? `\0${o}` : e === "n" ? "\n" : e === "r" ? "\r" : e === "t" ? "\t" : e; }), d0 = cl ? dec : dec.replace(/:\/\/(?:[^/?#\s:@]+:[^/?#\s@]*|[^/?#\s@]{300,})$/, "://[REDACTED]"), red = sanitizeLayer(d0, depth + 1); if (red !== dec) { out += `${ch}${red.replace(/\0(.?)|\\|\n|\r|\t|["'`]/g, (m, o) => o !== undefined ? `\\${o}` : m === "\\" ? "\\\\" : m === "\n" ? "\\n" : m === "\r" ? "\\r" : m === "\t" ? "\\t" : m === ch ? `\\${m}` : m)}${cl ? ch : ""}`; i = end; continue; } } } }
    out += ch; i++; } return out;
}
export function sanitizeSecretText(raw, maxChars = 240) { const s0 = String(raw ?? ""), cap = Math.max(maxChars + 4096, 262_144), s1 = s0.length > cap ? s0.slice(0, cap).replace(CAP_TAIL_URL_RE, "://[REDACTED]") : s0, out = sanitizeLayer(s1.replace(/[\x00-\x1F\x7F]+/g, " ").trim(), 0, maxChars + 64); return out.length > maxChars ? `${out.slice(0, maxChars - 1)}…` : out; }
function normalizeRepoRelPath(raw, field, allowGlob = false) {
  if (typeof raw !== "string" || !raw.trim() || raw.includes("\0")) throw packError(`Invalid ${field}: expected repo-relative path.`);
  const norm = raw.trim().replaceAll("\\", "/").replace(/^(?:\.\/)+/, ""), parts = norm.split("/");
  if (!norm || norm.startsWith("/") || /^[A-Za-z]:/.test(norm) || parts.some((p) => !p || p === "." || p === ".." || (!allowGlob && /[*?[\]]/.test(p)))) throw packError(`Invalid ${field} (${raw}): forbidden path.`);
  return parts.join("/");
}
function ensureAncestorsContained(realRepoRoot, relPath, label, resolvedRefs = null) {
  const prefix = `${realRepoRoot}${sep}`; let cur = realRepoRoot;
  for (const part of relPath.split("/")) {
    cur = join(cur, part); const st = lstatOrNull(cur); if (!st) break; if (!st.isSymbolicLink()) continue;
    let real; try { real = realpathSync(cur); } catch { throw packError(`Pack path ${label} (${relPath}) has a broken symlink.`); }
    if (real !== realRepoRoot && !real.startsWith(prefix)) throw packError(`Pack path ${label} (${relPath}) escapes repository root via symlink.`);
    if (resolvedRefs && real !== realRepoRoot) resolvedRefs.add(relative(realRepoRoot, real).replaceAll("\\", "/"));
  }
}
function readContainedWorktreeFile(realRepoRoot, relPath, label, allowMissing = false, resolvedRefs = null) {
  ensureAncestorsContained(realRepoRoot, relPath, label, resolvedRefs); const abs = join(realRepoRoot, relPath);
  if (!lstatOrNull(abs)) { if (allowMissing) return null; throw packError(`Missing ${label}: ${relPath}`); }
  let realAbs; try { realAbs = realpathSync(abs); } catch { throw packError(`Unresolvable ${label}: ${relPath}`); }
  if (!realAbs.startsWith(`${realRepoRoot}${sep}`) || !statSync(realAbs).isFile()) throw packError(`Pack ${label} (${relPath}) escapes repository root or is not a regular file.`);
  if (resolvedRefs) resolvedRefs.add(relative(realRepoRoot, realAbs).replaceAll("\\", "/")); const bytes = readFileSync(realAbs); return { bytes, content: bytes.toString("utf8"), realAbs };
}
function resolvePackLocations(realRepoRoot, packPath) {
  if (!packPath) return { manifestRel: ".dev-loop/pack.json", lockRel: ".dev-loop/pack.lock.json", explicit: false };
  let relCand = String(packPath).trim(); if (isAbsolute(relCand)) { const r = relative(realRepoRoot, resolve(relCand)).replaceAll("\\", "/"); if (!r || r.startsWith("..") || isAbsolute(r)) throw packError(`--pack (${packPath}) escapes repository root.`); relCand = r; }
  const cleanRel = normalizeRepoRelPath(relCand, "--pack"), manifestRel = cleanRel.endsWith(".json") ? cleanRel : posix.join(cleanRel, "pack.json"), dirRel = posix.dirname(manifestRel);
  return { manifestRel, lockRel: dirRel === "." ? "pack.lock.json" : posix.join(dirRel, "pack.lock.json"), explicit: true };
}
export function globToRegExp(globPattern) {
  const norm = globPattern.trim().replaceAll("\\", "/").replace(/^\.\//, ""); let rx = "^";
  for (let i = 0; i < norm.length; i += 1) { const ch = norm[i]; if (ch === "*" && norm[i + 1] === "*") { rx += norm[i + 2] === "/" ? "(?:.*/)?" : ".*"; i += norm[i + 2] === "/" ? 2 : 1; } else rx += ch === "*" ? "[^/]*" : ch === "?" ? "[^/]" : "+.^$|()[]{}\\".includes(ch) ? `\\${ch}` : ch; } return new RegExp(`${rx}$`);
}
function validateCommandArgv(argv, id, realRepoRoot, readFile, isRev = false, resolvedRefs = null) {
  if (!Array.isArray(argv) || argv.length === 0 || argv.length > 32) throw packError(`Validator ${id}: invalid argv.`);
  const localScripts = [], seenScripts = new Set(), resolvedArgs = [], execReal = realpathSync(process.execPath), relSeen = [], pushScript = (relPath, bytes) => { if (!seenScripts.has(relPath)) { seenScripts.add(relPath); localScripts.push({ relPath, bytes }); } };
  const loadScript = (relRaw, idx) => { if (typeof relRaw !== "string" || relRaw !== relRaw.trim()) throw packError(`Validator ${id}: invalid argv[${idx}].`); const relNorm = normalizeRepoRelPath(cwdRel && !isAbsolute(relRaw) ? `${cwdRel}/${relRaw}` : relRaw, `validators[${id}].argv[${idx}]`), loaded = readFile(relNorm, `validator script (${id})`); pushScript(relNorm, loaded.bytes); return loaded.realAbs ?? join(realRepoRoot, relNorm); };
  let resolvedCmd = "", cmdBase = "", entrySeen = false, optsDone = false, subcmdSeen = false, subcmd = "", isInterp = false, cwdRel = "", wtRel = null, wtRaw = null, wtIdx = -1, litPs = false, makeF = false; const noNull = (s, idx) => { if (typeof s !== "string" || s.includes("\0")) throw packError(`Validator ${id}: invalid argv[${idx}].`); }, noTrav = (s, idx) => { noNull(s, idx); if (/(?:^|[\s\\/=]|^-[A-Za-z0-9]+)\.\.(?:[\s\\/]|$)/.test(s)) throw packError(`Validator ${id}: '..' traversal or invalid argv[${idx}].`); }, pushEq = (out, v0) => { let v = v0; out.push(v); for (let k = v.indexOf("="); k > 0 && /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(v.slice(0, k)); k = v.indexOf("=")) { v = v.slice(k + 1); out.push(v); } };
  const srcHas = (c) => { const ps = c.split("/"), w = ps.findIndex((p) => /[*?[\]]/.test(p)), bs = w > 0 ? [c, ps.slice(0, w).join("/")] : [c]; for (const b of bs) { if (!b || b.startsWith("/") || /(?:^|\/)\.\.(?:\/|$)/.test(b)) continue; for (const p of cwdRel ? [`${cwdRel}/${b}`, b] : [b]) { if (!isRev) { if (lstatOrNull(join(realRepoRoot, p))) return true; } else { try { if (readFile(p, "arg", true, false)) return true; } catch (e) { if (/directory/i.test(e?.message)) return true; throw e; } } } } return false; }, optSpec = () => { const ig = /^git(?:\.exe)?$/i.test(cmdBase), gp = ig && /^(?:diff(?:-(?:tree|index|files))?|log|show|rev-list|whatchanged)$/.test(subcmd); if (entrySeen || optsDone) return [null, null, null, ig, gp]; if (ig) return !subcmd ? [null, null, null, ig, gp] : subcmd === "grep" ? [/[fOemABC]/, /[emABC]/, /[f]/, ig, gp] : subcmd === "config" ? [/[f]/, null, /[f]/, ig, gp] : subcmd === "ls-files" ? [/[Xx]/, /x/, /[X]/, ig, gp] : gp ? [/[OSGLXoI]/, /[SGI]/, /[O]/, ig, gp] : [/[FOoXS]/, null, /[FOo]/, ig, gp]; return /^[ef]?grep(?:\.exe)?$/i.test(cmdBase) ? [/[efmABCdD]/, /[emABCdD]/, /[f]/, ig, gp] : /^rg(?:\.exe)?$/i.test(cmdBase) ? [/[efgtTmABCjME]/, /[egtTmABCjME]/, /[f]/, ig, gp] : /^diff(?:\.exe)?$/i.test(cmdBase) ? [/[XxFILSUCD]/, /[xFILUCD]/, /[XS]/, ig, gp] : /^(?:g|bsd)?make(?:\.exe)?$/i.test(cmdBase) ? [/[CfIoWN]/, /N/, /[fIoW]/, ig, gp] : /^(?:g|bsd)?tar(?:\.exe)?$/i.test(cmdBase) ? [/[CfTXbLFVKMN]/, /[bLVKMN]/, /[fTXF]/, ig, gp] : /^sed(?:\.exe)?$/i.test(cmdBase) ? [/[efil]/, /[el]/, /[f]/, ig, gp] : /^g?awk(?:\.exe)?$/i.test(cmdBase) ? [/[fFvW]/, /[FvW]/, /[f]/, ig, gp] : /^sort(?:\.exe)?$/i.test(cmdBase) ? [/[koStT]/, /[kS]/, /[oT]/, ig, gp] : /^jq(?:\.exe)?$/i.test(cmdBase) ? [/[fL]/, null, /[fL]/, ig, gp] : /^curl(?:\.exe)?$/i.test(cmdBase) ? [/[oKTDbcE]/, null, /[oKTDbcE]/, ig, gp] : [null, null, null, ig, gp]; }, takesPath = (s) => { if (/^--(?:file|from-file|makefile|include-dir|old-file|assume-old|what-if|new-file|assume-new|exclude-from|files-from|ignore-file|pre-glob|output|config)$/i.test(s)) return true; if (!s.startsWith("-") || s.startsWith("--") || s.includes("=")) return false; const [ac, , reqP] = optSpec(); if (!ac || !reqP) return false; for (let j = 1; j < s.length && /[A-Za-z0-9]/.test(s[j]); j += 1) if (ac.test(s[j])) return j === s.length - 1 && reqP.test(s[j]); return false; };
  const extractCands = (s) => { if (s.startsWith("--")) { if (!/^--[A-Za-z0-9_.-]+=/.test(s)) return []; const v = s.slice(s.indexOf("=") + 1); if (/^--(?:allow|deny)-[a-z-]+=/i.test(s)) return v.split(","); const out = []; pushEq(out, v); return out; } if (!s.startsWith("-")) { if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]*=/.test(s)) return [s]; const out = [s]; pushEq(out, s.slice(s.indexOf("=") + 1)); return out; } if (s.length <= 2) return []; const [ac, np, , , gp] = optSpec(), out = []; if (ac) { let j = 1; while (j < s.length && /[A-Za-z0-9]/.test(s[j])) { if (ac.test(s[j])) { if (np?.test(s[j])) return []; const r = s.slice(j + 1); if (r) { if (gp && s[j] === "L") { if (r.includes(":")) pushEq(out, r.slice(r.lastIndexOf(":") + 1)); return out; } if (r.startsWith("=")) out.push(r); pushEq(out, r.startsWith("=") ? r.slice(1) : r); } return out; } j += 1; } if (j === s.length) return []; if (s[j] === "=") { pushEq(out, s.slice(j + 1)); return out; } } if (/^-[A-Za-z0-9_.-]+=/.test(s)) { const eq = s.indexOf("="); for (let k = 2; k <= eq; k += 1) out.push(s.slice(k)); pushEq(out, s.slice(eq + 1)); return out; } const m = s.match(/^-([A-Za-z0-9]+)(.*)$/); if (!m) return [s.slice(1)]; for (let k = 2; k <= m[1].length; k += 1) out.push(s.slice(k)); if (m[2].startsWith(",")) { for (const part of m[2].slice(1).split(",")) if (part) out.push(part); } else if (m[2]) { if (!(m[1].length > 1 && out.some(srcHas))) out.push(m[2]); } return out; };
  const checkSingle = (norm, idx, hf) => { if (!norm) return; if (isRev) { const f = readFile(norm, `validator arg (${id})`, true, true); if (f && hf) pushScript(norm, f.bytes); return; } ensureAncestorsContained(realRepoRoot, norm, `validator arg (${id})`, resolvedRefs); const abs = join(realRepoRoot, norm), st = lstatOrNull(abs); if (!st) return; let real; try { real = realpathSync(abs); } catch { throw packError(`Validator ${id}: broken symlink in argv[${idx}].`); } if (real !== realRepoRoot && !real.startsWith(`${realRepoRoot}${sep}`)) throw packError(`Validator ${id}: argv[${idx}] escapes repository root.`); if (hf && statSync(real).isFile()) { const f = readFile(norm, `validator arg (${id})`, true); if (f) pushScript(norm, f.bytes); } }, checkOne = (norm0, idx, hashFile) => { if (!norm0) return; checkSingle(norm0, idx, hashFile); const parts = norm0.split("/"), wIdx = parts.findIndex((p) => /[*?[\]]/.test(p)); if (wIdx > 0) checkSingle(parts.slice(0, wIdx).join("/"), idx, false); };
  const checkPath = (rawCand, idx, hashFile = true, rec = true, allowDash = false, noMagic = false, noBs = false) => {
    const t0 = rawCand.trim(), useMagic = !noMagic && /^git(?:\.exe)?$/i.test(cmdBase) && !litPs && subcmd !== "config", pm = useMagic ? rawCand.match(/^:((?:\([^)]*\)|[/!^])+)/) : null, cand = pm ? rawCand.slice(pm[0].length) : rawCand, tc = cand.trim(), isTop = pm ? pm[1].replace(/\([^)]*\)/g, "").includes("/") || (pm[1].match(/\([^)]*\)/g) || []).some((g) => g.slice(1, -1).split(",").some((x) => x.trim().toLowerCase() === "top")) : false;
    if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(cand) || /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(tc) || /^file:/i.test(t0) || /^file:/i.test(tc) || cand.startsWith("~") || tc.startsWith("~")) throw packError(`Validator ${id}: forbidden path in argv[${idx}].`); if (isAbsolute(cand) || isAbsolute(tc) || tc.startsWith("\\\\") || /^[A-Za-z]:[\\/]/.test(tc) || (process.platform === "win32" && (tc.startsWith("\\") || /^[A-Za-z]:/.test(tc)))) { if (cand !== tc || !isAbsolute(cand)) throw packError(`Validator ${id}: argv[${idx}] escapes repository root.`); const rr = relative(realRepoRoot, resolve(cand)), r = process.platform === "win32" ? rr.replaceAll("\\", "/") : rr; if (r.startsWith("..") || isAbsolute(r)) throw packError(`Validator ${id}: argv[${idx}] escapes repository root.`); checkPath(r, idx, hashFile, false, true, true, noBs); return { rel: r, rawRel: null }; }
    if (pm) checkPath(rawCand, idx, hashFile, rec, allowDash, true, noBs); if (!noBs && process.platform !== "win32" && cand.includes("\\")) { checkPath(cand.replaceAll("\\", "/"), idx, false, rec, allowDash, true, true); if (useMagic) checkPath(cand.replace(/\\(.)/g, "$1"), idx, hashFile, rec, allowDash, true, true); } if (t0 && t0 !== rawCand) { if (t0.startsWith("-") && !allowDash) { for (const q of extractCands(t0)) { noTrav(q, idx); checkPath(q, idx, false, rec, true, noMagic, noBs); } } else checkPath(t0, idx, false, rec, allowDash, noMagic, noBs); }
    if ((cand || pm) && (allowDash || !cand.startsWith("-"))) { const rawSegs = (process.platform === "win32" ? cand.replaceAll("\\", "/") : cand).split("/"); if (rawSegs.includes("..")) throw packError(`Validator ${id}: '..' traversal or invalid argv[${idx}].`); const segs = rawSegs.filter((p) => p && p !== "."); if (segs.length === 0) { const tb = isTop ? (wtRel ?? "") : cwdRel; if (rec) relSeen.push(["", idx, false, isTop, cwdRel]); else { checkOne(tb, idx, false); if (!isTop && wtRel !== null && wtRel !== cwdRel) checkOne(wtRel, idx, false); } return { rel: tb, rawRel: "" }; } const c = segs.join("/"), n1 = isTop ? (wtRel ? `${wtRel}/${c}` : c) : (cwdRel ? `${cwdRel}/${c}` : c); if (rec) relSeen.push([c, idx, hashFile, isTop, cwdRel]); else { checkOne(n1, idx, hashFile); if (!isTop && wtRel !== null && wtRel !== cwdRel) checkOne(wtRel ? `${wtRel}/${c}` : c, idx, hashFile); } return { rel: n1, rawRel: c }; } return null; };
  const setDir = (rawDir, idx, isWt = false) => { if (!rawDir.trim()) throw packError(`Validator ${id}: invalid path in argv[${idx}].`); const p = checkPath(rawDir, idx, false, false); if (!p) throw packError(`Validator ${id}: invalid path in argv[${idx}].`); if (isWt) { wtRel = p.rel; wtRaw = p.rawRel; wtIdx = idx; } else { cwdRel = p.rel; if (wtRaw !== null) { wtRel = wtRaw ? (cwdRel ? `${cwdRel}/${wtRaw}` : wtRaw) : cwdRel; checkOne(wtRel, wtIdx, false); } } };
  for (let i = 0; i < argv.length; i += 1) {
    const item = argv[i], isGit = /^git(?:\.exe)?$/i.test(cmdBase), isGitPick = isGit && /^(?:diff(?:-(?:tree|index|files))?|log|show|rev-list|whatchanged)$/.test(subcmd), pick = i > 0 && !isInterp && !entrySeen && !optsDone && isGitPick && /^-[^-]/.test(item) ? (() => { for (let j = 1; j < item.length && /[A-Za-z0-9]/.test(item[j]); j += 1) if (/[OSGLXoI]/.test(item[j])) return /[SGI]/.test(item[j]) ? (item.slice(j + 1) ? 1 : 2) : 0; return 0; })() : 0; noNull(item, i);
    if (i > 0 && !isInterp && !entrySeen && !optsDone) { const rxCmd = isGit || /^(?:[ef]?grep|rg)(?:\.exe)?$/i.test(cmdBase); if ((isGit && /^--(?:format|pretty)=/i.test(item)) || (rxCmd && /^--(?:(?:[a-z0-9]+-)*(?:regex|regexp)|grep)=/i.test(item)) || pick === 1) { resolvedArgs.push(item); continue; } if (pick === 2) { if (i + 1 >= argv.length) throw packError(`Validator ${id}: missing value after ${item}.`); noNull(argv[++i], i); resolvedArgs.push(item, argv[i]); continue; } if (rxCmd && /^--(?:(?:[a-z0-9]+-)*(?:regex|regexp)|grep)$/i.test(item)) { if (i + 1 >= argv.length) throw packError(`Validator ${id}: missing value after ${item}.`); if (!argv[i + 1]?.startsWith("-")) { noNull(argv[++i], i); resolvedArgs.push(item, argv[i]); continue; } } }
    noTrav(item, i); if (i === 0) {
      if (!item.trim() || item !== item.trim()) throw packError(`Validator ${id}: invalid argv[0].`); if (/^env(?:\.exe)?$/i.test(item)) throw packError(`Validator ${id}: 'env' wrapper is forbidden in argv[0].`);
      if (!item.includes("/") && !item.includes("\\") && !/^[A-Za-z]:/.test(item)) { resolvedCmd = cmdBase = item; isInterp = INTERP_RE.test(item); continue; }
      if (isAbsolute(item)) { let binReal = null; try { binReal = realpathSync(item); } catch { binReal = null; } if (binReal === execReal) { resolvedCmd = execReal; cmdBase = "node"; isInterp = true; continue; } const r = relative(realRepoRoot, resolve(item)).replaceAll("\\", "/"); if (!r || r.startsWith("..") || isAbsolute(r)) throw packError(`Validator ${id}: argv[0] escapes repository root.`); resolvedCmd = loadScript(r, 0); entrySeen = true; continue; }
      resolvedCmd = loadScript(item, 0); entrySeen = true; continue;
    }
    const isJs = /^(?:node|nodejs|deno|bun|tsx|ts-node)(?:\.exe)?$/i.test(cmdBase), isGitGlobal = isGit && !subcmdSeen, isTar = /^(?:g|bsd)?tar(?:\.exe)?$/i.test(cmdBase), isMake = /^(?:g|bsd)?make(?:\.exe)?$/i.test(cmdBase), isDirCmd = isTar || isMake;
    if (!entrySeen && !optsDone) {
      if (isGitGlobal && /^--(?:no-)?literal-pathspecs$/.test(item)) litPs = item === "--literal-pathspecs"; if (isMake && /^--(?:file|makefile)(?:=|$)|^-[^CfIoWN=]*f/.test(item)) makeF = true;
      const isSh = /^(?:sh|bash|zsh|dash|ksh)(?:\.exe)?$/i.test(cmdBase), isPy = /^(?:python(?:\d+(?:\.\d+)?)?|py)(?:\.exe)?$/i.test(cmdBase), isRb = /^ruby(?:\.exe)?$/i.test(cmdBase), isPl = /^perl(?:\.exe)?$/i.test(cmdBase), isPhp = /^php(?:\.exe)?$/i.test(cmdBase), isChdirC = isGitGlobal || isDirCmd || isRb || /^(?:cargo|pnpm|ninja)(?:\.exe)?$/i.test(cmdBase);
      const badEval = isSh ? /^-[A-Za-z]*c|^--command(?:=|$)/ : isPy ? /^-[A-Za-z]*[cm]/ : isRb ? /^-[A-Za-z]*[exS]|^--eval(?:=|$)/ : isPl ? /^-[A-Za-z]*[eExS]/ : isPhp ? /^-[A-Za-z]*[rc]|^--(?:run|php-ini)(?:=|$)/ : isJs ? /^-[A-Za-z]*[ep]|^--(?:eval|print|redirect-warnings|diagnostic-dir|openssl-config|icu-data-dir|cpu-prof|heap-prof|test-reporter)(?:=|$|-)/ : /^-(?:e|p|c)|^--(?:eval|print|command|config-env|exec-path)(?:=|$)/;
      if (badEval.test(item) || ((isRb || isPl || isPhp) && /^-I/.test(item))) throw packError(`Validator ${id}: forbidden eval or config flag in argv[${i}].`);
      if (/^(?:deno|bun)(?:\.exe)?$/i.test(cmdBase) && !subcmdSeen && !item.startsWith("-")) { if (item === "run") { subcmdSeen = true; subcmd = item; resolvedArgs.push(item); continue; } if (/^deno/i.test(cmdBase) || /^(?:eval|exec|x)$/i.test(item)) throw packError(`Validator ${id}: forbidden ${cmdBase} subcommand '${item}'.`); }
      if (item === "--") { resolvedArgs.push("--"); if (isInterp) { if (i + 1 >= argv.length) throw packError(`Validator ${id}: missing script after '--'.`); noTrav(argv[i + 1], i + 1); resolvedArgs.push(loadScript(argv[++i], i)); entrySeen = true; } else optsDone = true; continue; }
      if ((item === "-C" && isChdirC) || (isTar && /^-[^fTXbL]*C$/.test(item)) || (isMake && /^-[^CfIoWN]*C$/.test(item)) || (item === "--work-tree" && isGitGlobal) || (item === "--directory" && isDirCmd)) { if (i + 1 >= argv.length) throw packError(`Validator ${id}: missing path after ${item}.`); const nx = argv[++i]; noTrav(nx, i); setDir(nx, i, item === "--work-tree"); resolvedArgs.push(item, nx); continue; }
      const cdEq = (isChdirC && item.match(/^(-C)(.+)$/)) || (isTar && item.match(/^(-[^fTXbL=]*C)(.+)$/)) || (isMake && item.match(/^(-[^CfIoWN=]*C)(.+)$/)) || (isGitGlobal && item.match(/^(--work-tree=)(.+)$/)) || (isDirCmd && item.match(/^(--directory=)(.+)$/)); if (cdEq) { if (cdEq[1].endsWith("C") && cdEq[2].startsWith("=")) checkPath(cdEq[2].slice(1), i, false, false); setDir(cdEq[2], i, cdEq[1].startsWith("--work-tree")); resolvedArgs.push(item); continue; }
      if ((isGitGlobal && /^--(?:git-dir|namespace|super-prefix)$/.test(item)) || (!isInterp && takesPath(item))) { if (i + 1 >= argv.length) throw packError(`Validator ${id}: missing value after ${item}.`); const nx = argv[++i]; noTrav(nx, i); const cs = [nx]; pushEq(cs, nx); for (const p of new Set(cs)) { noTrav(p, i); checkPath(p, i, true, true, true); } resolvedArgs.push(item, nx); continue; } if (isGitGlobal && !item.startsWith("-")) { subcmdSeen = true; subcmd = item; } if (isInterp) {
        const preloadEq = item.match(/^(-r|--require|--import|--(?:experimental-)?loader|--env-file(?:-if-exists)?|--rcfile|--init-file|--import-map|--config)=(.+)$/); if (preloadEq) { const p = loadScript(preloadEq[2], i); resolvedArgs.push(`${preloadEq[1]}=${/^--(?:import|(?:experimental-)?loader)$/.test(preloadEq[1]) ? pathToFileURL(p).href : p}`); continue; }
        if (/^(?:-r|--require|--import|--(?:experimental-)?loader|--env-file(?:-if-exists)?|--rcfile|--init-file|--import-map|--config)$/.test(item)) { if (i + 1 >= argv.length) throw packError(`Validator ${id}: missing path after ${item}.`); const nx = argv[++i]; noTrav(nx, i); const p = loadScript(nx, i); resolvedArgs.push(item, /^--(?:import|(?:experimental-)?loader)$/.test(item) ? pathToFileURL(p).href : p); continue; }
        if ((isJs && /^(?:-C|--conditions|--input-type|--inspect-port|--title)$/.test(item)) || (isPy && /^-[WX]$/.test(item)) || (isRb && item === "-E") || (isSh && item === "-o")) { if (i + 1 >= argv.length) throw packError(`Validator ${id}: missing value after ${item}.`); const nx = argv[++i]; noTrav(nx, i); for (const p of extractCands(nx)) { noTrav(p, i); checkPath(p, i, true); } resolvedArgs.push(item, nx); continue; }
        if (!item.startsWith("-")) { resolvedArgs.push(loadScript(item, i)); entrySeen = true; continue; }
      }
    }
    const allowD = optsDone || (!entrySeen && item.startsWith("-")); for (const p of optsDone ? [item] : extractCands(item)) { noTrav(p, i); checkPath(p, i, true, true, allowD); } resolvedArgs.push(item);
  }
  const isTarEnd = /^(?:g|bsd)?tar(?:\.exe)?$/i.test(cmdBase); for (const [rc, ri, rh, rt, cwdAt] of relSeen) { if (rt) { const tb = wtRel ?? ""; checkOne(tb ? (rc ? `${tb}/${rc}` : tb) : rc, ri, rh); } else if (isTarEnd) { checkOne(cwdAt ? (rc ? `${cwdAt}/${rc}` : cwdAt) : rc, ri, rh); if (cwdAt && rc) checkOne(rc, ri, rh); } else { checkOne(cwdRel ? (rc ? `${cwdRel}/${rc}` : cwdRel) : rc, ri, rh); if (wtRel !== null && wtRel !== cwdRel) checkOne(wtRel ? (rc ? `${wtRel}/${rc}` : wtRel) : rc, ri, rh); } }
  if (/^(?:g|bsd)?make(?:\.exe)?$/i.test(cmdBase) && !makeF) { let ents = null; if (!isRev) try { ents = readdirSync(join(realRepoRoot, cwdRel)); } catch {} for (const mf of ["GNUmakefile", "makefile", "Makefile"]) if (isRev || ents?.includes(mf)) checkOne(cwdRel ? `${cwdRel}/${mf}` : mf, 0, true); } if (isInterp && !entrySeen) throw packError(`Validator ${id}: missing interpreter entry script.`); return { localScripts, resolvedExec: { cmd: resolvedCmd, args: resolvedArgs } };
}
function parseAndValidatePack({ realRepoRoot, packPath, requireLock = false, skipLockVerify = false, readFileAtRev = null }) {
  const { manifestRel, lockRel, explicit } = resolvePackLocations(realRepoRoot, packPath), resolvedRefs = new Set();
  const readFile = readFileAtRev ? (rel, lbl, opt = false, allowDir = false) => { let c; try { c = readFileAtRev(rel, { allowDir }); } catch (e) { throw e?.exitCode ? e : packError(e?.message || `Invalid ${lbl}: ${rel}`); } if (c == null) { if (opt) return null; throw packError(`Missing ${lbl}: ${rel}`); } const bytes = Buffer.isBuffer(c) ? c : Buffer.from(String(c), "utf8"); return { bytes, content: bytes.toString("utf8"), realAbs: null }; } : (rel, lbl, opt = false) => readContainedWorktreeFile(realRepoRoot, rel, lbl, opt, resolvedRefs);
  const manifestEntry = readFile(manifestRel, "pack manifest", !explicit), lockEntry = skipLockVerify ? null : readFile(lockRel, "pack lockfile", true);
  if (!manifestEntry) { if (requireLock || lockEntry) throw packError(`Missing pack manifest (${manifestRel}) while lock verification is active.`); return null; }
  let raw; try { raw = JSON.parse(manifestEntry.content); } catch (e) { throw packError(`Invalid JSON in ${manifestRel}: ${e?.message?.match(/\bat position \d+(?: \(line \d+ column \d+\))?/)?.[0] ?? "syntax error"}`); }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw packError(`Invalid ${manifestRel}: expected JSON object.`); for (const k of Object.keys(raw)) if (!ALLOWED_PACK_KEYS.has(k)) throw packError(`Unknown key '${k}' in ${manifestRel}.`);
  if (raw.schemaVersion !== 1 || typeof raw.packId !== "string" || !PACK_ID_RE.test(raw.packId) || typeof raw.version !== "string" || !raw.version.trim() || (raw.description !== undefined && typeof raw.description !== "string")) throw packError(`Invalid schemaVersion, packId, version, or description in ${manifestRel}.`);
  const fileHashes = new Map([[manifestRel, sha256Hex(manifestEntry.bytes)]]), bindings = {};
  if (raw.bindings !== undefined) {
    if (!raw.bindings || typeof raw.bindings !== "object" || Array.isArray(raw.bindings) || Object.keys(raw.bindings).length > 20) throw packError("Invalid bindings (max 20 entries).");
    for (const [k, v] of Object.entries(raw.bindings)) { if (!k.trim() || !["string", "number", "boolean"].includes(typeof v)) throw packError(`Invalid binding '${k}'.`); bindings[k] = SECRET_KEY_RE.test(k) || SECRET_CAMEL_RE.test(k) ? "[REDACTED]" : typeof v === "string" ? sanitizeSecretText(v, 240) : v; }
  }
  let forgeProvider = null, resolvedForgeProvider = null; if (raw.forgeProvider !== undefined) { forgeProvider = normalizeRepoRelPath(raw.forgeProvider, "forgeProvider"); const ff = readFile(forgeProvider, "forgeProvider"); fileHashes.set(forgeProvider, sha256Hex(ff.bytes)); resolvedForgeProvider = ff.realAbs; }
  const specialistRoles = [];
  if (raw.specialistRoles !== undefined) {
    if (!Array.isArray(raw.specialistRoles) || raw.specialistRoles.length > 8) throw packError("Invalid specialistRoles: max 8 roles.");
    const seen = new Set();
    for (const r of raw.specialistRoles) {
      const id = String(r?.id ?? ""); if (!r || Array.isArray(r) || RESERVED_ROLE_IDS.has(id) || !SLUG_ID_RE.test(id) || seen.has(id) || typeof r.focus !== "string" || !r.focus.trim()) throw packError(`Invalid, duplicate, or reserved specialistRole '${id}'.`);
      seen.add(id); const triggerPaths = Array.isArray(r.triggerPaths) ? r.triggerPaths.map((p) => normalizeRepoRelPath(p, `specialistRoles[${id}].triggerPaths`, true)) : [];
      const triggerTokens = Array.isArray(r.triggerTokens) ? r.triggerTokens.map((t) => { if (typeof t !== "string" || !t.trim()) throw packError(`Empty triggerToken in '${id}'.`); return t.trim(); }) : [];
      if (!triggerPaths.length && !triggerTokens.length) throw packError(`specialistRole '${id}' requires triggerPaths or triggerTokens.`);
      let checklistPath = null, checklistText = ""; if (r.checklistPath !== undefined) { checklistPath = normalizeRepoRelPath(r.checklistPath, `specialistRoles[${id}].checklistPath`); const cf = readFile(checklistPath, `checklistPath (${id})`); fileHashes.set(checklistPath, sha256Hex(cf.bytes)); checklistText = cf.content; }
      specialistRoles.push({ id, focus: sanitizeSecretText(r.focus, 300), triggerPaths, triggerTokens, checklistPath, checklistText });
    }
  }
  const validators = [];
  if (raw.validators !== undefined) {
    if (!Array.isArray(raw.validators) || raw.validators.length > 10) throw packError("Invalid validators: max 10 entries.");
    const seen = new Set();
    for (const v of raw.validators) {
      const id = String(v?.id ?? ""), mode = v?.mode ?? "shadow"; if (!v || Array.isArray(v) || !SLUG_ID_RE.test(id) || seen.has(id) || (mode !== "shadow" && mode !== "strict")) throw packError(`Invalid validator '${id}'.`);
      seen.add(id);
      if (v.kind === "design-token-literals") { if (!Array.isArray(v.includePaths) || !v.includePaths.length) throw packError(`Validator '${id}' requires includePaths.`); validators.push({ id, kind: v.kind, mode, includePaths: v.includePaths.map((p) => normalizeRepoRelPath(p, `validators[${id}].includePaths`, true)), excludePaths: Array.isArray(v.excludePaths) ? v.excludePaths.map((p) => normalizeRepoRelPath(p, `validators[${id}].excludePaths`, true)) : [] }); }
      else if (v.kind === "command") { const { localScripts, resolvedExec } = validateCommandArgv(v.argv, id, realRepoRoot, readFile, Boolean(readFileAtRev), resolvedRefs); for (const s of localScripts) fileHashes.set(s.relPath, sha256Hex(s.bytes)); validators.push({ id, kind: v.kind, mode, argv: [...v.argv], localScripts: localScripts.map((s) => s.relPath), resolvedExec }); }
      else throw packError(`Validator '${id}': unsupported kind '${v.kind}'.`);
    }
  }
  const expectedLock = { schemaVersion: 1, packId: raw.packId, files: Object.fromEntries([...fileHashes.entries()].sort(([a], [b]) => cmpStr(a, b))) };
  if (!skipLockVerify && requireLock && !lockEntry) throw packError(`Missing required pack lockfile: ${lockRel}`);
  if (!skipLockVerify && lockEntry) {
    let pl; try { pl = JSON.parse(lockEntry.content); } catch (e) { throw packError(`Invalid JSON in ${lockRel}: ${e?.message?.match(/\bat position \d+(?: \(line \d+ column \d+\))?/)?.[0] ?? "syntax error"}`); }
    const expKeys = Object.keys(expectedLock.files).sort(cmpStr), actKeys = pl?.files && typeof pl.files === "object" && !Array.isArray(pl.files) ? Object.keys(pl.files).sort(cmpStr) : null;
    if (!pl || pl.schemaVersion !== 1 || pl.packId !== expectedLock.packId || !actKeys || actKeys.length !== expKeys.length || actKeys.some((k, i) => k !== expKeys[i] || pl.files[k] !== expectedLock.files[k])) throw packError(`Pack lock digest mismatch in ${lockRel}: run "dev-loop pack lock" after reviewing changes.`);
  }
  const referencedFiles = [...new Set([...fileHashes.keys(), ...(lockEntry ? [lockRel] : []), ...resolvedRefs])].sort(cmpStr);
  return { schemaVersion: 1, packId: raw.packId, version: raw.version.trim(), description: raw.description ?? "", packRelPath: manifestRel, lockRelPath: lockRel, lockVerified: Boolean(lockEntry), expectedLock, referencedFiles, bindings, forgeProvider, resolvedForgeProvider, specialistRoles, validators };
}
const mustRepo = (r) => { if (!r) throw packError("Missing repoRoot."); return realpathSync(resolve(r)); };
export const loadProjectPack = ({ repoRoot, packPath, requireLock = false, readFileAtRev = null } = {}) => { const p = parseAndValidatePack({ realRepoRoot: mustRepo(repoRoot), packPath, requireLock, readFileAtRev }); if (!p) return null; const { expectedLock: _u, ...pub } = p; return pub; };
export const computePackLock = ({ repoRoot, packPath } = {}) => { const p = parseAndValidatePack({ realRepoRoot: mustRepo(repoRoot), packPath, skipLockVerify: true }); if (!p) throw packError("Cannot lock pack: .dev-loop/pack.json was not found."); return p.expectedLock; };
export const writePackLock = ({ repoRoot, packPath } = {}) => {
  const realRepoRoot = mustRepo(repoRoot), p = parseAndValidatePack({ realRepoRoot, packPath, skipLockVerify: true }); if (!p) throw packError("Cannot lock pack: .dev-loop/pack.json was not found.");
  ensureAncestorsContained(realRepoRoot, p.lockRelPath, "pack lockfile"); const lockAbs = join(realRepoRoot, p.lockRelPath), st = lstatOrNull(lockAbs); if (st && (st.isSymbolicLink() || !st.isFile() || st.nlink > 1)) throw packError(`Refusing to write lockfile to non-regular or hard-linked path: ${p.lockRelPath}`);
  mkdirSync(dirname(lockAbs), { recursive: true }); const tmpAbs = `${lockAbs}.tmp.${process.pid}.${randomBytes(6).toString("hex")}`; try { writeFileSync(tmpAbs, `${JSON.stringify(p.expectedLock, null, 2)}\n`, { encoding: "utf8", flag: "wx" }); renameSync(tmpAbs, lockAbs); } finally { try { unlinkSync(tmpAbs); } catch {} } return { lockPath: lockAbs, lock: p.expectedLock };
};
function stripCommentsForTokens(rawLine, relPath, state) {
  const allowHash = HASH_COMMENT_EXT_RE.test(relPath), allowSlashLine = !allowHash && !/\.css$/i.test(relPath), allowRx = /\.(?:[cm]?[jt]sx?|vue|svelte)$/i.test(relPath);
  let out = "", tok = "", cmt = "", q = state.inTpl ? "`" : "", inBlock = Boolean(state.inBlock), inHtml = Boolean(state.inHtml), prevTok = state.prevTok ?? "", ctrlClosed = Boolean(state.ctrlClosed);
  const parens = [...(state.parens ?? [])], nextTok = () => { const t = `${prevTok} ${tok}`.trim(); return t.length > 64 ? t.slice(Math.max(0, t.search(/[A-Za-z0-9_$.]*$/) - 2)) : t; };
  for (let i = 0; i < rawLine.length; i += 1) {
    if (inBlock) { const e = rawLine.indexOf("*/", i); if (e < 0) return { code: out, comment: `${cmt} ${rawLine.slice(i)}`, state: { inBlock: true, inHtml: false, inTpl: false, prevTok: nextTok(), parens, ctrlClosed } }; cmt += ` ${rawLine.slice(i, e)}`; i = e + 1; inBlock = false; continue; }
    if (inHtml) { const e = rawLine.indexOf("-->", i); if (e < 0) return { code: out, comment: `${cmt} ${rawLine.slice(i)}`, state: { inBlock: false, inHtml: true, inTpl: false, prevTok: nextTok(), parens, ctrlClosed } }; cmt += ` ${rawLine.slice(i, e)}`; i = e + 2; inHtml = false; continue; }
    const ch = rawLine[i];
    if (q) { if (ch === "\\") { out += rawLine.slice(i, i + 2); i += 1; continue; } if (ch === q) { q = ""; tok += '""'; ctrlClosed = false; } out += ch; continue; }
    if (ch === '"' || ch === "'" || ch === "`") { q = ch; out += ch; ctrlClosed = false; continue; }
    if (allowSlashLine && ch === "/" && rawLine[i + 1] === "/") { cmt += ` ${rawLine.slice(i + 2)}`; break; }
    if (!allowHash && ch === "/" && rawLine[i + 1] === "*") { const e = rawLine.indexOf("*/", i + 2); if (e < 0) { cmt += ` ${rawLine.slice(i + 2)}`; inBlock = true; break; } cmt += ` ${rawLine.slice(i + 2, e)}`; i = e + 1; continue; }
    if (allowRx && ch === "/") {
      const prev = nextTok();
      if (!prev || ctrlClosed || (!/(?:\+\+|--)$/.test(prev) && /(?:=>|\.\.\.|[({[};:?,=!?&|+\-*%^~])$/.test(prev)) || /(?:^|[^A-Za-z0-9_$.])(?:return|throw|case|typeof|void|delete|in|instanceof|of|await|yield|else|do)$/.test(prev)) {
        let j = i + 1, inCls = false; for (; j < rawLine.length; j += 1) { if (rawLine[j] === "\\") j += 1; else if (rawLine[j] === "[") inCls = true; else if (rawLine[j] === "]") inCls = false; else if (rawLine[j] === "/" && !inCls) break; }
        if (j < rawLine.length) { while (/[A-Za-z]/.test(rawLine[j + 1] ?? "")) j += 1; out += rawLine.slice(i, j + 1); tok += "0"; ctrlClosed = false; i = j; continue; }
      }
    }
    if (rawLine.startsWith("<!--", i)) { const e = rawLine.indexOf("-->", i + 4); if (e < 0) { cmt += ` ${rawLine.slice(i + 4)}`; inHtml = true; break; } cmt += ` ${rawLine.slice(i + 4, e)}`; i = e + 2; continue; }
    if (allowHash && ch === "#" && (i === 0 || /\s/.test(rawLine[i - 1]))) { cmt += ` ${rawLine.slice(i + 1)}`; break; }
    if (ch === "(") parens.push(/(?:^|[^A-Za-z0-9_$.])(?:if|while|for|with)$/.test(nextTok()) ? 1 : 0), ctrlClosed = false;
    else ctrlClosed = ch === ")" ? parens.pop() === 1 : (/\s/.test(ch) ? ctrlClosed : false);
    out += ch; tok += ch;
  }
  return { code: out, comment: cmt, state: { inBlock, inHtml, inTpl: q === "`", prevTok: nextTok(), parens, ctrlClosed } };
}
function collectAddedLinesByFile(realRepoRoot, base, head) {
  const checkRef = (r, flag) => { const s = String(r ?? "").trim(); if (!s || s.startsWith("-") || /[\s\0]/.test(s)) throw packError(`Invalid ${flag}: ${r}`); return s; };
  const validBase = checkRef(base, "--base"), validHead = head === "WORKTREE" ? "WORKTREE" : checkRef(head, "--head");
  let diffBase = validBase; try { diffBase = runGit(realRepoRoot, ["merge-base", validBase, validHead === "WORKTREE" ? "HEAD" : validHead]).trim() || validBase; } catch { diffBase = validBase; }
  const rawDiff = runGit(realRepoRoot, ["--literal-pathspecs", "diff", "--no-color", "--no-renames", "--no-ext-diff", "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/", "--unified=0", "--inter-hunk-context=0", diffBase, ...(validHead === "WORKTREE" ? ["--"] : [validHead, "--"])]), addedByFile = new Map();
  let curFile = null, curLine = 0, oldRem = 0, newRem = 0;
  for (const line of rawDiff.split(/\r?\n/)) {
    if (oldRem > 0 || newRem > 0) {
      if (line.startsWith(" ") && oldRem > 0 && newRem > 0) { oldRem -= 1; newRem -= 1; curLine += 1; continue; }
      if (line.startsWith("-") && oldRem > 0) { oldRem -= 1; continue; }
      if (line.startsWith("+") && newRem > 0) { if (curFile) { if (!addedByFile.has(curFile)) addedByFile.set(curFile, new Map()); addedByFile.get(curFile).set(curLine, line.slice(1)); } curLine += 1; newRem -= 1; continue; }
      if (line.startsWith("\\")) continue; oldRem = newRem = 0;
    }
    if (line.startsWith("diff --git ")) curFile = null, curLine = 0;
    else if (line.startsWith("+++ ")) { const t = line.slice(4).trim(); curFile = t === "/dev/null" ? null : t.replace(/^b\//, ""); curLine = 0; }
    else if (line.startsWith("@@ ")) { const m = line.match(/^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/); if (m) oldRem = m[1] === undefined ? 1 : +m[1], curLine = +m[2], newRem = m[3] === undefined ? 1 : +m[3]; }
  }
  if (validHead === "WORKTREE") for (const relPath of runGit(realRepoRoot, ["ls-files", "--others", "--exclude-standard", "-z"]).split("\0").filter(Boolean)) {
    try { const e = readContainedWorktreeFile(realRepoRoot, relPath, "untracked file", true); if (!e || e.bytes.includes(0)) continue; const lines = e.content.split(/\r?\n/); if (lines.at(-1) === "") lines.pop(); if (lines.length > 0) addedByFile.set(relPath, new Map(lines.map((txt, idx) => [idx + 1, txt]))); } catch {}
  }
  return { addedByFile, validHead };
}
export function runPackValidators({ repoRoot, packPath, base, head = "WORKTREE", strict = false, requireLock = false, timeoutMs = 60_000 } = {}) {
  if (!repoRoot || !base) throw packError("runPackValidators requires repoRoot and base.");
  const realRepoRoot = realpathSync(resolve(repoRoot)), pack = parseAndValidatePack({ realRepoRoot, packPath, requireLock });
  if (!pack || pack.validators.length === 0) return { mode: strict ? "strict" : "shadow", findingsCount: 0, blockingCount: 0, results: [] };
  let cachedDiff = null, findingsCount = 0, blockingCount = 0; const results = [];
  for (const val of pack.validators) {
    const effectiveMode = strict || val.mode === "strict" ? "strict" : "shadow", findings = [];
    if (val.kind === "design-token-literals") {
      cachedDiff ??= collectAddedLinesByFile(realRepoRoot, base, head);
      const inc = val.includePaths.map(globToRegExp), exc = val.excludePaths.map(globToRegExp);
      for (const [relPath, addedMap] of cachedDiff.addedByFile.entries()) {
        if (TOKEN_FILE_RE.test(relPath) || !inc.some((rx) => rx.test(relPath)) || exc.some((rx) => rx.test(relPath))) continue;
        let postLines = null; try { postLines = cachedDiff.validHead !== "WORKTREE" ? (() => { const t = runGit(realRepoRoot, ["--literal-pathspecs", "ls-tree", "-z", cachedDiff.validHead, "--", relPath]).replace(/\0+$/, "").trim(); return /^(?:100644|100755) /.test(t) ? runGit(realRepoRoot, ["cat-file", "blob", t.split(/\s+/)[2]]).split(/\r?\n/) : null; })() : (() => { const e = readContainedWorktreeFile(realRepoRoot, relPath, "file", true); return e && !e.bytes.includes(0) ? e.content.split(/\r?\n/) : null; })(); } catch { postLines = null; }
        if (!postLines) continue;
        let st = { inBlock: false, inHtml: false, inTpl: false }, prevComment = "";
        for (let idx = 0; idx < postLines.length; idx += 1) {
          const lineNo = idx + 1, rawLine = postLines[idx], stripped = stripCommentsForTokens(rawLine, relPath, st), prevCmt = prevComment; st = stripped.state; prevComment = stripped.comment;
          if (!addedMap.has(lineNo)) continue;
          const citedExternalRef = EXTERNAL_REF_RE.test(stripped.comment) || EXTERNAL_REF_RE.test(prevCmt);
          for (const [rx, rule] of [[HEX_COLOR_RE, "raw-hex-color"], [PX_LITERAL_RE, "raw-px-literal"]]) for (const m of stripped.code.matchAll(rx)) findings.push({ validatorId: val.id, kind: val.kind, rule, file: relPath, line: lineNo, literal: m[0], citedExternalRef, severity: !citedExternalRef && effectiveMode === "strict" ? "blocking" : "advisory", snippet: sanitizeSecretText(rawLine, 160) });
        }
      }
    } else if (val.kind === "command") {
      try { execFileSync(val.resolvedExec.cmd, val.resolvedExec.args, { cwd: realRepoRoot, env: sanitizedSubprocessEnv({ DEV_LOOP_BASE: String(base), DEV_LOOP_HEAD: String(head), DEV_LOOP_REPO_ROOT: realRepoRoot }), shell: false, timeout: timeoutMs, killSignal: "SIGKILL", encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); }
      catch (err) { if (typeof err?.status !== "number") throw packError(`Validator '${val.id}' failed to execute: ${sanitizeSecretText(String(err?.stderr ?? "").trim() || String(err?.stdout ?? "").trim() || err?.message, 200)}`); findings.push({ validatorId: val.id, kind: val.kind, rule: "command-exit-nonzero", exitCode: err.status, citedExternalRef: false, severity: effectiveMode === "strict" ? "blocking" : "advisory", snippet: sanitizeSecretText(err.stderr || err.stdout || err.message, 200) }); }
    }
    findingsCount += findings.length; blockingCount += findings.filter((f) => f.severity === "blocking").length; results.push({ id: val.id, kind: val.kind, mode: effectiveMode, findings });
  }
  return { mode: strict || results.some((r) => r.mode === "strict") ? "strict" : "shadow", findingsCount, blockingCount, results };
}
const PACK_USAGE = "Usage: dev-loop pack <init|check|validate|lock|run-validators> [--checkout <dir>] [--pack <path>] [--base <ref>] [--head <ref>] [--strict] [--require-lock] [--json]";
export function runPackCli(argv = process.argv.slice(2), io = {}) {
  const stdout = io.stdout ?? ((s) => process.stdout.write(s)), stderr = io.stderr ?? ((s) => process.stderr.write(s)), baseCwd = io.cwd ?? process.cwd(), sub = argv[0];
  if (argv.length === 0 || sub === "-h" || sub === "--help") { stdout(`${PACK_USAGE}\n`); return 0; }
  try {
    const { values, positionals } = parseArgs({ args: argv.slice(1), options: { dir: { type: "string" }, checkout: { type: "string" }, "repo-root": { type: "string" }, pack: { type: "string" }, base: { type: "string" }, head: { type: "string" }, strict: { type: "boolean" }, "require-lock": { type: "boolean" }, json: { type: "boolean" }, help: { type: "boolean", short: "h" } }, strict: true, allowPositionals: false });
    if (values.help || positionals.length > 0) { stdout(`${PACK_USAGE}\n`); return 0; }
    const repoRoot = resolve(baseCwd, values.dir ?? values.checkout ?? values["repo-root"] ?? "."), packPath = values.pack, requireLock = Boolean(values["require-lock"]), jsonOut = Boolean(values.json);
    if (sub === "init") { const realRepoRoot = mustRepo(repoRoot), { manifestRel } = resolvePackLocations(realRepoRoot, packPath), manifestAbs = join(realRepoRoot, manifestRel); ensureAncestorsContained(realRepoRoot, manifestRel, "pack manifest"); if (lstatOrNull(manifestAbs)) throw packError(`Refusing to overwrite existing ${manifestRel}.`); mkdirSync(dirname(manifestAbs), { recursive: true }); writeFileSync(manifestAbs, `${JSON.stringify({ schemaVersion: 1, packId: "project-work-pack", version: "0.1.0", bindings: {}, specialistRoles: [], validators: [] }, null, 2)}\n`, "utf8"); const { lock } = writePackLock({ repoRoot: realRepoRoot, packPath }); stdout(jsonOut ? `${JSON.stringify({ status: "initialized", manifestRel, lock }, null, 2)}\n` : `Initialized ${manifestRel} and pack.lock.json\n`); return 0; }
    if (sub === "lock") { const { lockPath, lock } = writePackLock({ repoRoot, packPath }); stdout(jsonOut ? `${JSON.stringify(lock, null, 2)}\n` : `Wrote ${lockPath} (${Object.keys(lock.files).length} file(s))\n`); return 0; }
    if (sub === "check" || sub === "validate") { const pack = loadProjectPack({ repoRoot, packPath, requireLock }); stdout(jsonOut ? `${JSON.stringify(pack ? { present: true, packId: pack.packId, version: pack.version, lockVerified: pack.lockVerified } : { present: false }, null, 2)}\n` : pack ? `Pack ${pack.packId}@${pack.version}: valid (lockVerified=${pack.lockVerified})\n` : "No .dev-loop/pack.json present (optional).\n"); return 0; }
    if (sub === "run-validators") { const res = runPackValidators({ repoRoot, packPath, base: values.base, head: values.head ?? "WORKTREE", strict: Boolean(values.strict), requireLock }); stdout(jsonOut ? `${JSON.stringify(res, null, 2)}\n` : `Pack validators (${res.mode}): ${res.findingsCount} finding(s), ${res.blockingCount} blocking\n`); return res.blockingCount > 0 ? 1 : 0; }
    throw packError(`Unknown pack subcommand: ${sub}.`);
  } catch (err) { stderr(`Error: ${sanitizeSecretText(err.message, 400)}\n`); return err.exitCode ?? 2; }
}
export const isDirectCli = (metaUrl, argv1 = process.argv[1]) => { if (!argv1) return false; try { return realpathSync(resolve(argv1)) === realpathSync(fileURLToPath(metaUrl)); } catch { return resolve(argv1) === fileURLToPath(metaUrl); } };
if (isDirectCli(import.meta.url)) process.exit(runPackCli());
