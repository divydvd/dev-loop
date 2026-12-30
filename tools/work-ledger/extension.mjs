// work-ledger: guards and a durable ledger for coding agents.
// Data: ~/.copilot/work-ledger/ (ledger.json, history.jsonl, DISABLED, errors.log, gradle.lock)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { joinSession } from "@github/copilot-sdk/extension";
import { Ledger, ensureUnit, activeApprovals } from "./lib/store.mjs";
import { decide, DEFAULT_CONFIG, TAG, RISKY_COMMAND_RE, exitCodeOf, gradleOutcome, applyReviewPost } from "./lib/policy.mjs";
import { makeLookups } from "./lib/gh.mjs";
import { cleanOwnerTextInfo, planOwnerMessage, applyPlan, hasWork, addPending } from "./lib/grants.mjs";
import { prRefs } from "./lib/approvals.mjs";
import { formatUnit, recordEvidence, EVIDENCE_KINDS, short, findUnit, sameSha } from "./lib/units.mjs";
import { directGuardText, parseGuardCommand, applyGuardCommand, guardStatus, GLOBAL_PAUSE_TEXT } from "./lib/guard-switches.mjs";
import { resolveDataDir, loadPreferences } from "./lib/preferences.mjs";
import { parseOwnerAwayIntent, planOutageResume, claimOutageDispatch, markOutagePromptSent, revertOutagePromptSend, recordOwnerAwayMessage, reconcileAwayHistory, recordOutageProgress } from "./lib/outage-resume.mjs";

const EXT_DIR = path.dirname(fileURLToPath(import.meta.url)), FALLBACK_DATA_DIR = path.join(os.homedir(), ".copilot", "work-ledger");
let { dataDir: DATA_DIR, bootstrapWarnings } = resolveDataDir({ envDir: process.env.WORK_LEDGER_DIR, extDir: EXT_DIR, homeDir: os.homedir() }), ledger;
try { ledger = new Ledger(DATA_DIR); } catch (err) { bootstrapWarnings.push(`Cannot open ${DATA_DIR} (${err?.message || err}); falling back to ${FALLBACK_DATA_DIR}.`); ledger = new Ledger((DATA_DIR = FALLBACK_DATA_DIR)); }
const { config, configDigest, configWarnings } = loadPreferences({ dataDir: DATA_DIR, extDir: EXT_DIR, defaults: DEFAULT_CONFIG });
const startupWarnings = [...new Set([...bootstrapWarnings, ...configWarnings])];
startupWarnings.forEach((w) => ledger.error(`config: ${w}`));
const protectedDirs = [DATA_DIR, ...(config.protectExtensionDir === false ? [] : [EXT_DIR])];
const lockFile = path.join(DATA_DIR, "gradle.lock");
const lookups = makeLookups();

const RULES = `${TAG} Guards are ON. They block these actions:
- Merge without the owner's typed approval in chat ("merge #N"). The approval is valid only for the PR head commit at that time. ask_user answers and agent messages do not count.
- Force push, rebase, amend, and push to main. Add new commits instead.
- Deploys and config changes without typed approval ("deploy firebase", "push the build on playstore").
- A second Copilot review request for the same head commit, or more than ${config.reviewCap} rounds per PR via @copilot request or git push to an open PR ("review again #N" allows 1 more).
- Gradle runs share one lane across sessions. A passing test or lint run is cached per clean commit.
Owner controls: "guards status" shows supported temporary pauses. Each change needs a separate direct confirmation. A pause is not action approval.
When a guard preview appears, show its exact "guard confirm ..." line to the owner in your normal reply. Do not change, shorten, invent, or reuse it, and do not ask for it with ask_user.
A denied call tells you what to do next. Use work_ledger_get for PR status and work_ledger_record to save evidence (exact SHA required).`;
const RULES_SHORT = `${TAG} Guards are ON: merges and deploys need the owner's typed approval; no force push, rebase, amend, or push to main; 1 Copilot review per head commit and at most ${config.reviewCap} review rounds per open PR on git push or @copilot request. A denied call tells you what to do next.`;

let session = null;
let cwdNow = process.cwd();
let defaultRepo = config.defaultRepo;
let lastNamed = [];
let lastNamedMsg = null;
let firstUserId = null;
const processed = new Set();
let ready = Promise.resolve();
let approvalWork = Promise.resolve();
let outageChain = Promise.resolve();
let preChain = Promise.resolve(), leaseSeq = 0; const postQueue = [], shellPosts = new Map(), shellInput = new Map(), shellStopSeq = new Map(), grantLeases = new Map(), prLeases = new Map(), deferPosts = (sh, posts, ttl = 60000, cool = 0) => { const rem = posts.filter((p) => !p.settled); if (!rem.length) return; const now = Date.now(), exp = now + ttl; shellPosts.set(sh, { posts: rem, exp, cool: now + cool }); for (const p of rem) { if (p.grantId) grantLeases.set(p.grantId, exp); for (const id of p.leaseIds || []) if (prLeases.has(id)) prLeases.get(id).exp = exp; } };
const blockedStops = new Set();
const outageTimers = new Map();
const clearOutageTimer = (sid) => { const e = outageTimers.get(sid); if (e) { clearTimeout(e.timer); outageTimers.delete(sid); } };
const clearAllOutageTimers = () => { for (const [, e] of outageTimers) clearTimeout(e.timer); outageTimers.clear(); };
for (const sig of ["SIGTERM", "SIGINT"]) process.once(sig, () => { clearAllOutageTimers(); if (process.listenerCount(sig) === 0) process.exit(0); });
process.once("exit", clearAllOutageTimers);

function waitFor(p, ms) {
  let t;
  return Promise.race([p, new Promise((r) => { t = setTimeout(r, ms); })]).finally(() => clearTimeout(t));
}
const repoCache = new Map();
async function repoFor(cwd) {
  if (!cwd) return config.defaultRepo;
  if (!repoCache.has(cwd)) repoCache.set(cwd, await lookups.remoteRepo(cwd).catch(() => null));
  return repoCache.get(cwd) || config.defaultRepo;
}
const RISKY = RISKY_COMMAND_RE;
const mySessionId = () => session?.sessionId || null;
const log = (msg, level) => { try { void session?.log(msg, level ? { level } : undefined); } catch { /* timeline is best effort */ } };

function parseArgs(a) {
  if (typeof a === "string") { try { const v = JSON.parse(a); return v && typeof v === "object" ? v : { input: a }; } catch { return { input: a }; } }
  return a && typeof a === "object" ? a : {};
}

function safe(name, fn) {
  return async (...xs) => {
    try { return await fn(...xs); } catch (e) { ledger.error(`${name}: ${e?.stack || e}`); return undefined; }
  };
}

function hydration(full) {
  const act = activeApprovals(ledger.read()).map((a) => (a.kind === "merge" ? `merge ${a.repo}#${a.pr} at ${short(a.sha)}` : a.kind === "deploy" ? `deploy ${a.target}` : `extra review ${a.repo}#${a.pr}`));
  return `${full ? RULES : RULES_SHORT}${ledger.isDisabled() ? `\n${TAG} ${GLOBAL_PAUSE_TEXT}` : ""}\n${act.length ? `Active owner approvals: ${act.join("; ")}.` : "No active owner approvals."}`;
}

let hydratedOutage = null;
const ackHydratedOutage = () => { if (!hydratedOutage) return; const h = hydratedOutage; hydratedOutage = null; if (ledger.update((d) => markOutagePromptSent(d, h.sid, Date.now(), h.headSha, { attempt: h.attempt, dispatchToken: h.token }))) ledger.history({ type: "outage.hydrated", sessionId: h.sid, attempt: h.attempt }); };
const syncHistoryAway = (events) => { const sid = mySessionId(); if (sid && Array.isArray(events) && events.length) ledger.update((d) => reconcileAwayHistory(d, sid, events, firstUserId, cleanOwnerTextInfo, Date.now())); };
async function checkOutageProgress(dir = cwdNow) {
  ackHydratedOutage();
  const sid = mySessionId(); if (!sid || !ledger.read().outageRecovery?.[sid]?.attemptsUsed) return;
  const headSha = await lookups.gitHead(dir);
  if (ledger.update((d) => recordOutageProgress(d, { sessionId: sid, headSha, now: Date.now() }))) { clearOutageTimer(sid); ledger.history({ type: "outage.reset", sessionId: sid, headSha }); }
}
async function runOutageCheck(rawErr, workingDir) {
  ackHydratedOutage();
  const dir = workingDir || cwdNow, sid = mySessionId(); if (!sid) return;
  const headSha = await lookups.gitHead(dir); await waitFor(approvalWork, 10000); if (workingDir) cwdNow = workingDir;
  const dec = ledger.update((d) => planOutageResume(d, { sessionId: sid, cwd: dir, error: rawErr, headSha, config, now: Date.now() }));
  if (dec.status === "exhausted") return (clearOutageTimer(sid), ledger.history({ type: "outage.exhausted", sessionId: sid, code: dec.code, attempts: dec.attempt }), log(`${TAG} Away-mode outage recovery stopped after ${dec.attempt} unrecovered retries (${dec.code}).`, "warning"));
  if (!dec.resume) return;
  clearOutageTimer(sid); ledger.history({ type: "outage.scheduled", sessionId: sid, code: dec.code, attempt: dec.attempt, delaySec: dec.delaySec });
  log(`${TAG} Transient outage (${dec.code}) in away mode; scheduling reconcile retry ${dec.attempt}/${dec.maxAttempts} in ${dec.delaySec}s.`, "warning");
  const timer = setTimeout(() => {
    outageTimers.delete(sid);
    void (async () => {
      const s0 = ledger.read().outageRecovery?.[sid]?.status; if (s0 !== "retrying" && s0 !== "dispatching") return;
      const sendHead = await lookups.gitHead(dir); await waitFor(approvalWork, 10000);
      const claim = ledger.update((d) => claimOutageDispatch(d, sid, Date.now(), sendHead, { attempt: dec.attempt, prompt: dec.prompt, cwd: dir, config, pid: process.pid }));
      if (!claim) return;
      try {
        if (typeof session?.send !== "function") throw new Error("session.send unavailable");
        await session.send({ prompt: claim.pendingPrompt });
        if (ledger.update((d) => markOutagePromptSent(d, sid, Date.now(), sendHead, { attempt: dec.attempt, dispatchToken: claim.dispatchToken }))) ledger.history({ type: "outage.resumed", sessionId: sid, attempt: dec.attempt });
      } catch (err) { ledger.error(`outage session.send failed: ${err?.message || err}`); ledger.update((d) => revertOutagePromptSend(d, sid, { attempt: dec.attempt, prompt: dec.prompt, delaySec: dec.delaySec, dispatchToken: claim.dispatchToken })); }
    })();
  }, dec.delaySec * 1000);
  timer.unref?.(); outageTimers.set(sid, { timer, prompt: dec.prompt });
}
const queueOutageCheck = (rawErr, workingDir) => { outageChain = outageChain.then(() => runOutageCheck(rawErr, workingDir)).catch((err) => ledger.error(`outage: ${err?.stack || err}`)); return outageChain; };

function remember(id, cwd, cmds, posts) { const now = Date.now(), ks = new Set(cmds.filter(Boolean)); for (let i = postQueue.length - 1; i >= 0; i--) if (now - postQueue[i].at > 7200000 || (id && postQueue[i].id === id)) postQueue.splice(i, 1); if (postQueue.push({ id: id || null, cwd: cwd || null, ks, posts, at: now }) > 200) postQueue.shift(); }
function takePosts(id, cwd, cmd) { let i = id ? postQueue.findIndex((e) => e.id === id) : -1; if (i < 0 && cwd) i = postQueue.findIndex((e) => (!id || !e.id) && e.cwd === cwd && e.ks.has(cmd)); if (i < 0) i = postQueue.findIndex((e) => (!id || !e.id) && (!cwd || !e.cwd) && e.ks.has(cmd)); return i >= 0 ? postQueue.splice(i, 1)[0].posts : null; }
function preToolUse(input, inv) { const p = preChain.then(() => runPre(input, inv)); preChain = p.catch(() => {}); return p; }
async function runPre(input, inv) {
  const batchClaimed = new Set(), batchLeases = [], shPrev = new Map(), denyPre = (reason) => { for (const id of batchClaimed) grantLeases.delete(id); for (const id of batchLeases) prLeases.delete(id); for (const [k, [v, seq]] of shPrev) if ((shellStopSeq.get(k) || 0) === seq) v === undefined ? shellInput.delete(k) : shellInput.set(k, v); return { permissionDecision: "deny", permissionDecisionReason: reason }; }; try {
  ackHydratedOutage(); const inCwd = input?.workingDirectory || input?.cwd || null; if (inCwd) cwdNow = inCwd; const callCwd = inCwd || cwdNow; if (config.debug) ledger.history({ type: "debug.pre", sessionId: inv?.sessionId, tool: input?.toolName ?? (input?.toolCalls || []).map((c) => c.name ?? c.toolName).join(","), batched: Array.isArray(input?.toolCalls), argsType: typeof input?.toolArgs, cwd: callCwd });
  await waitFor(approvalWork, 10000); const calls = Array.isArray(input?.toolCalls) ? input.toolCalls.map((c) => ({ toolCallId: c.id ?? c.toolCallId ?? null, toolName: c.name ?? c.toolName, args: parseArgs(c.args ?? c.arguments ?? c.toolArgs) })) : [{ toolCallId: input?.toolCallId ?? input?.id ?? null, toolName: input?.toolName, args: parseArgs(input?.toolArgs) }];
  const data = ledger.read(); void data;
  const globalPause = ledger.isDisabled();
  const sid = inv?.sessionId || input?.sessionId || mySessionId();
  const now0 = Date.now(), pushRoundGrants = new Map(), upgradedReviews = new Set(), pendingPosts = []; let curLeases = [], singleModified = null, freshChk; for (const [sh, ent] of shellPosts) { if (ent.exp > now0 && !(sh.startsWith("__retry_") && (ent.cool || 0) <= now0)) continue; if (ent.exp > now0) { if (freshChk === undefined) freshChk = shellInput.size > 0 || calls.some((c) => /^(write_bash|write_shell|write_powershell|send_input)$/i.test(String(c.toolName || "")) || /push_files|create_or_update_file|delete_file|update_pull_request_branch|merge_pull_request|auto_?merge|request_(?:copilot_)?review/i.test(String(c.toolName || "")) || (/^bash$/i.test(String(c.toolName || "")) && /(?:\b(?:git|gh)\b|[$\`\\{])/i.test(String(c.args?.command ?? "")))); if (!freshChk) continue; } shellPosts.delete(sh); if (!(await settlePosts(ent.posts, -1, null, "", "expire"))) deferPosts(sh, ent.posts, 60000, 5000); } for (const [id, exp] of grantLeases) if (exp <= now0) grantLeases.delete(id); for (const [id, l] of prLeases) if (l.exp <= now0) prLeases.delete(id);
  const addLease = (prKey, rounds, req) => { const id = ++leaseSeq; batchLeases.push(id); curLeases.push(id); prLeases.set(id, { prKey, rounds, req, exp: Date.now() + 660000 }); }, requestedPrs = { has: (k) => [...prLeases.values()].some((l) => l.prKey === k && l.req && l.exp > Date.now()), add: (k) => addLease(k, 0, true) }, newReviewPrs = { has: (k) => [...prLeases.values()].some((l) => l.prKey === k && l.rounds > 0 && l.exp > Date.now()), count: (k) => [...prLeases.values()].reduce((s, l) => s + (l.prKey === k && l.exp > Date.now() ? l.rounds : 0), 0), add: (k) => addLease(k, 1, false) }, claimedGrantIds = { has: (id) => batchClaimed.has(id) || (grantLeases.get(id) > Date.now()) || Boolean(ledger.read().approvals.find((a) => a.id === id)?.usedAt), add: (id) => { batchClaimed.add(id); grantLeases.set(id, Date.now() + 660000); } };
  for (const call of calls) {
    curLeases = []; if (/^(write_bash|write_shell|write_powershell|send_input)$/i.test(String(call.toolName || ""))) { const sk = String(call.args?.shellId ?? call.args?.id ?? "default"); if (!shPrev.has(sk)) shPrev.set(sk, [shellInput.get(sk), shellStopSeq.get(sk) || 0]); } let res;
    try { res = await decide({ ...call, cwd: callCwd, sessionId: mySessionId() || sid }, { get data() { return ledger.read(); }, lookups, config, now: Date.now(), protectedDirs, lockFile, globalPause, claimedGrantIds, pushRoundGrants, upgradedReviews, requestedPrs, newReviewPrs, shellInput }); } catch (e) { try { ledger.error(`decide: ${e?.stack || e}`); } catch {} let text = String(call.toolName || ""); if (/^(?:bash|write_bash|write_shell|write_powershell|send_input|(?:edit|create|write|apply_patch|str_replace|multi_edit|delete|move|rename))/i.test(text) || /merge_pull_request|auto_?merge|request_(?:copilot_)?review|run_workflow|rerun|dispatch|push_files|create_or_update_file|delete_file|update_pull_request_branch/i.test(text)) return denyPre(`${TAG} The guard could not check this command (internal error), so it stays blocked. Try again once. If it fails again, tell the owner.`); try { text += ` ${call.args?.command ?? ""} ${call.args?.input ?? ""} ${JSON.stringify(call.args)}`; } catch { return denyPre(`${TAG} The guard could not check this command (internal error), so it stays blocked. Try again once. If it fails again, tell the owner.`); } if (RISKY.test(text)) return denyPre(`${TAG} The guard could not check this command (internal error), so it stays blocked. Try again once. If it fails again, tell the owner.`); continue; }
    for (const n of res.notes) ledger.history({ type: "note", sessionId: sid, note: n });
    if (res.deny) {
      if (res.pending.length) { try { ledger.update((d) => res.pending.forEach((p) => addPending(d, p))); } catch (e) { try { ledger.error(`pending: ${e?.message || e}`); } catch {} } }
      ledger.history({ type: "deny", sessionId: sid, tool: call.toolName, reason: res.deny, command: String(call.args.command ?? "").slice(0, 400) });
      return denyPre(res.deny);
    }
    if (res.localMaven && Array.isArray(input.toolCalls)) {
      const reason = `${TAG} Run verified local Maven as one separate bash call so the shared Gradle lock wrapper can be applied.`;
      ledger.history({ type: "deny", sessionId: sid, tool: call.toolName, reason });
      return denyPre(reason);
    }
    const original = String(call.args.command ?? ""), items = res.post.map((p) => ({ ...p, sessionId: sid })); if (curLeases.length) { for (const id of curLeases) { const l = prLeases.get(id), pk = l?.prKey || "", ms = pk ? items.filter((x) => x.repo && x.pr && `${String(x.repo).toLowerCase()}#${x.pr}` === pk && (l.rounds > 0 ? /^review/.test(x.kind) : x.kind === "review-upgrade" || x.kind === "review")) : []; if (ms.length) for (const it of ms) it.leaseIds = [...(it.leaseIds || []), id]; else items.push({ kind: "lease", prKey: pk, leaseIds: [id], sessionId: sid }); } }
    if (items.length || call.toolName === "bash") pendingPosts.push([call.toolCallId, call.toolName === "bash" ? [original, res.modifiedArgs?.command] : [`${call.toolName}\0${JSON.stringify(call.args)}`], items.length ? items : null]); if (calls.length === 1 && res.modifiedArgs) singleModified = { modifiedArgs: res.modifiedArgs, lane: res.lane, original };
  }
  for (const [id, cmds, items] of pendingPosts) remember(id, input.workingDirectory || input.cwd || null, cmds, items); if (singleModified) { ledger.history({ type: singleModified.lane ? "gradle-lane" : "modify", sessionId: sid, command: singleModified.original.slice(0, 400) }); return { modifiedArgs: singleModified.modifiedArgs }; } return undefined;
  } catch (e) { try { ledger.error(`runPre: ${e?.stack || e}`); } catch {} return denyPre(`${TAG} The guard could not check this command (internal error), so it stays blocked. Try again once. If it fails again, tell the owner.`); }
}

async function postToolUse(input) {
  const tool = String(input?.toolName || ""), isSh = tool === "bash" || tool === "read_bash" || tool === "stop_bash"; if (!isSh && !postQueue.length && !/push_files|create_or_update_file|delete_file|update_pull_request_branch|run_workflow|rerun|dispatch/i.test(tool)) return undefined; const prev = preChain; let rel; preChain = new Promise((r) => { rel = r; }); await prev; try { const SH_RUN_TAIL = String.raw`(?:(?:is\s+)?still\s+running(?:\s*\([^<>]*\))?(?:[.,][^<>]*)?|moved\s+to\s+background[^<>]*)`, SH_TERM_TAIL = String.raw`(?:terminated|timed\s+out|killed|(?:completed|exited)(?!\s+with\s+exit\s+code:?\s*-?\d+))`, SH_END_TAIL = String.raw`(?:${SH_RUN_TAIL}|(?:completed|exited)(?:\s+with\s+exit\s+code:?\s*-?\d+)?|terminated|timed\s+out|killed)`, SH_OUT_RE = new RegExp(String.raw`^<(?:command\s+started\s+in\s+background\s+with\s+shellId:\s*(.+?)|[^<>]*?\bshellId:\s*(.+?)(?:\s+${SH_END_TAIL})?)\s*>$`, "i"), SH_RUN_RE = new RegExp(String.raw`^<(?:command\s+started\s+in\s+background\s+with\s+shellId:\s*(.+?)|[^<>]*?\bshellId:\s*(.+?)\s+${SH_RUN_TAIL})\s*>$`, "i"), SH_TERM_RE = new RegExp(String.raw`^<[^<>]*?\bshellId:\s*(.+?)\s+${SH_TERM_TAIL}\s*>$`, "i"), rawCwd = input.workingDirectory || input.cwd || null, postCwd = rawCwd || cwdNow, args = parseArgs(input.toolArgs), cmd = String(args.command ?? ""), shId = isSh ? (args.shellId != null ? String(args.shellId) : (args.id != null ? String(args.id) : null)) : null;
  const text = String(input.toolResult?.textResultForLlm ?? ""), failed = input.toolResult?.resultType === "failure", rawCode = isSh ? exitCodeOf(text) : (failed ? -1 : 0), last = isSh ? text.trimEnd().split("\n").at(-1)?.trim() || "" : "", mOut = isSh ? last.match(SH_OUT_RE) : null, outSh = (mOut?.[1] || mOut?.[2])?.trim() || null, code = isSh && shId && outSh && outSh !== shId ? null : rawCode, mTerm = isSh && code === null ? last.match(SH_TERM_RE) : null, isTerm = Boolean(mTerm && (!shId || outSh === shId)), effCode = tool === "stop_bash" || isTerm || (code === null && failed) ? -1 : code, mRun = isSh && tool !== "stop_bash" && code === null && !isTerm && !failed ? last.match(SH_RUN_RE) : null, mRunSh = (mRun?.[1] || mRun?.[2])?.trim() || null, runningSh = mRunSh ? (tool === "bash" && shId ? shId : mRunSh) : (tool === "read_bash" && code === null && !isTerm ? shId : null); if (tool === "bash" && shId && shellPosts.has(shId) && (!failed || code !== null || isTerm)) { const prev = shellPosts.get(shId); shellPosts.delete(shId); if (!(await settlePosts(prev.posts, -1, null, "", "reuse"))) deferPosts(`__retry_${++leaseSeq}`, prev.posts); } const posts = !isSh ? takePosts(input.toolCallId ?? input.id, rawCwd, `${tool}\0${JSON.stringify(args)}`) : tool === "bash" ? takePosts(input.toolCallId ?? input.id, rawCwd, cmd) : (shId ? shellPosts.get(shId)?.posts || null : null); if (isSh && !runningSh && ((tool === "stop_bash" && !failed) || code !== null || isTerm)) { const delSh = shId || (tool === "bash" ? outSh : null); if (delSh) { shellInput.delete(delSh); shellStopSeq.set(delSh, (shellStopSeq.get(delSh) || 0) + 1); } }
  if (!posts) { if (tool === "bash" && !failed && !isTerm && (code === null || code === 0) && /\bgit\b[^\n]*\bcommit\b/.test(cmd)) await checkOutageProgress(postCwd); return undefined; } if (tool === "read_bash" && code === null && !isTerm && failed) return undefined; if (runningSh) { deferPosts(runningSh, posts, 660000); return undefined; } if (isSh && tool !== "bash" && shId) shellPosts.delete(shId); if (!(await settlePosts(posts, effCode, code, text, tool, failed && !isTerm))) deferPosts(`__retry_${++leaseSeq}`, posts); await checkOutageProgress(postCwd); return undefined; } catch (e) { try { ledger.error(`postToolUse: ${e?.stack || e}`); } catch {} return undefined; } finally { rel(); }
}
async function settlePosts(posts, effCode, code, text, tool, failed = false) { const at = new Date().toISOString(), retryNoHead = tool === "expire" || tool === "reuse" || tool === "stop_bash", spawnFail = tool === "bash" && code === null && failed, mcpFail = !/^(?:bash|read_bash|stop_bash|expire|reuse)$/.test(tool) && failed, allLeases = posts.flatMap((x) => x.leaseIds || []), localSha = async (p) => { const ref = p.srcRef || "HEAD"; return p.sha || (p.cwd && ((await lookups.gitRev?.(p.cwd, ref)) || (ref === "HEAD" ? await lookups.gitHead?.(p.cwd) : null))) || null; }, commitReview = (p, patch, c) => { const k = `${String(p.repo).toLowerCase()}#${p.pr}`; let grew = false; ledger.update((d) => { const prev = findUnit(d, p.repo, p.pr)?.reviews.length ?? 0; applyReviewPost(d, patch, c, at); grew = (findUnit(d, p.repo, p.pr)?.reviews.length ?? 0) > prev; }); if (grew) for (const id of allLeases) { const l = prLeases.get(id); if (l && l.prKey === k && l.rounds > 0) { l.rounds = 0; break; } } }; let keep = false; try {
  for (const p of posts) {
    if (p.settled) continue; try { p.settled = true; if (mcpFail) p.mcpFail = true; if (p.kind === "review-push" || p.kind === "review-upgrade" || p.kind === "review" || p.kind === "lease") {
      const unmaskedOk = (effCode === null || effCode === 0) && !p.masked; if (p.kind === "review-push") { const h = await lookups.prHead(p.repo, p.pr), exp = h ? null : await localSha(p), mayAdv = !spawnFail && !p.mcpFail && (!exp || !p.remoteSha || !sameSha(exp, p.remoteSha)); if (!h && !unmaskedOk && (p.mcpFail || retryNoHead || mayAdv) && Date.now() < (p.retryUntil ??= Date.now() + 660000)) { p.settled = false; keep = true; continue; } if (h?.sha) { if (!p.remoteSha || !sameSha(h.sha, p.remoteSha)) commitReview(p, { ...p, sha: h.sha }, 0); } else if (!h && (unmaskedOk || ((mayAdv || p.mcpFail) && (p.grantId || p.masked)))) commitReview(p, { ...p, sha: exp || "unknown" }, 0); } else if (p.kind === "review-upgrade" || p.kind === "review") { const h = await lookups.prHead(p.repo, p.pr), exp = p.kind === "review" ? null : await localSha(p), canDefer = retryNoHead || !spawnFail; if (!h && !unmaskedOk && canDefer && Date.now() < (p.retryUntil ??= Date.now() + 660000)) { p.settled = false; keep = true; continue; } const ghNew = Boolean(h && ((!p.wasReq && h.copilotRequested) || (h.copilotReviewTotal ?? 0) > (p.prevTotal ?? 0))); if (p.kind === "review") { if (ghNew || (h ? (unmaskedOk && h.copilotRequested !== false) : (unmaskedOk || (canDefer && (p.grantId || p.masked))))) commitReview(p, p, 0); } else { const unch = Boolean(h?.sha && p.remoteSha && sameSha(h.sha, p.remoteSha)), okExp = !unch || !exp || sameSha(h?.sha, exp); if (ghNew || (okExp && (h ? (unmaskedOk && h.copilotRequested !== false) : (unmaskedOk || (canDefer && (p.grantId || p.masked)))))) commitReview(p, { ...p, sha: h?.sha || exp || "unknown" }, 0); } }
    } else if (p.kind === "merge" && (code === null || code === 0 || tool === "stop_bash")) {
      void (async () => {
        const h = await lookups.prHead(p.repo, p.pr);
        if (h?.state !== "MERGED") return;
        ledger.update((d) => {
          const u = findUnit(d, p.repo, p.pr) || ensureUnit(d, p.repo, p.pr);
          u.merges.push({ sha: p.sha, at, sessionId: p.sessionId });
          u.updatedAt = at;
          const a = d.approvals.find((x) => x.id === p.approvalId);
          if (a) a.usedAt = at;
        });
        ledger.history({ type: "merged", repo: p.repo, pr: p.pr, sha: p.sha, sessionId: p.sessionId });
      })().catch((e) => ledger.error(`merge check: ${e?.stack || e}`));
    } else if (p.kind === "gradle") {
      const outcome = gradleOutcome(text);
      if (outcome === null) continue;
      const ex = code !== null && code !== 0 ? code : outcome;
      ledger.update((d) => { d.validations.push({ sha: p.sha, dirty: false, tasks: p.tasks, exit: ex, at, sessionId: p.sessionId, cwd: p.cwd }); });
    } else if (p.kind === "deploy") {
      ledger.history({ type: "deploy", target: p.target, exit: code, sessionId: p.sessionId });
    } } catch (e) { try { ledger.error(`settlePosts: ${e?.stack || e}`); } catch {} if (Date.now() < (p.retryUntil ??= Date.now() + 660000)) { p.settled = false; keep = true; } else p.settled = true; }
  }
  } finally { const rem = keep ? posts.filter((x) => !x.settled) : [], actG = new Set(rem.map((x) => x.grantId).filter(Boolean)), actL = new Set(rem.flatMap((x) => x.leaseIds || [])); for (const id of actG) if (grantLeases.has(id)) grantLeases.set(id, Date.now() + 660000); for (const id of actL) { const l = prLeases.get(id); if (l) l.exp = Date.now() + 660000; } for (const p of posts) if (!keep || p.settled) { if (p.grantId && !actG.has(p.grantId)) grantLeases.delete(p.grantId); for (const id of p.leaseIds || []) if (!actL.has(id)) prLeases.delete(id); } } return !keep;
}

async function onUserMessage(e) {
  await ready;
  if (config.debug) ledger.history({ type: "debug.user", id: e?.id, agentId: e?.agentId, source: e?.data?.source, auto: e?.data?.isAutopilotContinuation, first: !firstUserId || firstUserId === e?.id, len: String(e?.data?.content || "").length });
  if (!e || e.agentId || processed.has(e.id)) return;
  processed.add(e.id);
  if (processed.size > 500) processed.delete(processed.values().next().value);
  const d = e.data || {};
  if (String(d.content || "").trimStart().startsWith(TAG)) return;
  firstUserId ||= e.id;
  if (e.id === firstUserId || d.source || d.isAutopilotContinuation) return;
  const { text, dropped } = cleanOwnerTextInfo(d.content), sid = mySessionId();
  if (sid) {
    clearOutageTimer(sid);
    const awayIntent = parseOwnerAwayIntent(text), st = ledger.read().outageRecovery?.[sid]?.status;
    if (awayIntent === "return") hydratedOutage = null;
    if (awayIntent || st === "retrying" || st === "dispatching") ledger.update((data) => recordOwnerAwayMessage(data, sid, awayIntent, e.id, Date.now()));
  }
  const control = directGuardText(e, firstUserId);
  if (control && !/^guards?\s+(on|off)$/i.test(control)) {
    const context = { owner: true, repo: await lookups.scopeRepo(cwdNow), sessionId: mySessionId(), messageId: e.id, globalPause: ledger.isDisabled() };
    const result = ledger.update((data) => applyGuardCommand(data, parseGuardCommand(control), { ...context, config }));
    ledger.history({ type: "guard.control", ...context, command: control, result: result.text });
    log(`${TAG} ${result.text}`);
    return;
  }
  if (dropped) log(`${TAG} Part of this message was too long for the guard to read approvals from. To approve, type a short message, for example "merge #301".`, "warning");
  if (!text) return;
  const dr = await repoFor(cwdNow);
  defaultRepo = dr;
  const snap = ledger.read();
  const named = lastNamed.map((r) => ({ ...r, repo: r.repo || dr }));
  const plan = planOwnerMessage(text, { sessionId: mySessionId(), pending: snap.pending, approvals: snap.approvals, lastNamed: named, defaultRepo: dr, now: Date.now() });
  if (!hasWork(plan)) return;
  if (plan.guards) {
    ledger.setDisabled(plan.guards === "off", `owner in session ${mySessionId()}`);
    log(`${TAG} ${plan.guards === "off" ? GLOBAL_PAUSE_TEXT : "Guards are ON for all sessions. The global pause has ended."}`, plan.guards === "off" ? "warning" : undefined);
    if (plan.guards === "on") log(`${TAG} ${guardStatus(ledger.read(), { repo: await lookups.scopeRepo(cwdNow), sessionId: mySessionId() })}`);
  }
  const heads = new Map();
  await Promise.all(plan.merges.map(async (m) => { heads.set(`${m.repo}#${m.pr}`, m.repo ? await lookups.prHead(m.repo, m.pr) : null); }));
  const notes = ledger.update((data) => applyPlan(data, plan, { heads, sessionId: mySessionId(), text, config }));
  ledger.history({ type: "owner", sessionId: mySessionId(), text: text.slice(0, 200), merges: plan.merges, deploys: plan.deploys, reviews: plan.reviews, revoke: plan.revoke, guards: plan.guards });
  for (const n of notes) log(`${TAG} ${n}`);
}

function onAssistantMessage(e) {
  if (!e || e.agentId || e.data?.parentToolCallId) return;
  ackHydratedOutage();
  const refs = prRefs(e.data?.content || "", null);
  if (!refs.length) return;
  const id = e.data?.messageId;
  if (id && id === lastNamedMsg) refs.forEach((r) => { if (!lastNamed.some((x) => x.pr === r.pr && x.repo === r.repo)) lastNamed.push(r); });
  else lastNamed = refs;
  lastNamedMsg = id || null;
}

const SHA_IN_TEXT = /\b(?=[0-9a-f]*\d)[0-9a-f]{7,40}\b/i;
const CLAIM = /\b(tests?\s+(all\s+)?(pass|passed|passing|are\s+green|green)|all\s+(checks|tests)\s+(pass|passed|are\s+green|green)|validation\s+(passed|succeeded|is\s+green)|build\s+(passes|passed|succeeded|successful)|verified\s+on\s+(the\s+|a\s+)?(device|emulator))\b/i;
const READ_ONLY_AGENTS = /^(explore|rubber-duck|code-review|research|security-review)$/i;

session = await joinSession({
  hooks: {
    onSessionStart: safe("onSessionStart", async (input) => {
      if (input?.workingDirectory || input?.cwd) cwdNow = input.workingDirectory || input.cwd;
      await ready;
      await waitFor(approvalWork, 10000);
      const base = hydration(true), sid = mySessionId();
      if (sid && ledger.read().outageRecovery?.[sid]) { try { syncHistoryAway(await session.getEvents()); } catch { /* ignore */ } }
      const pending = sid && !outageTimers.has(sid) ? ledger.read().outageRecovery?.[sid] : null;
      if ((pending?.status === "retrying" || pending?.status === "dispatching") && pending.pendingPrompt) {
        const prompt = pending.pendingPrompt, headNow = await lookups.gitHead(cwdNow);
        await waitFor(approvalWork, 10000);
        const claim = !outageTimers.has(sid) && ledger.update((d) => claimOutageDispatch(d, sid, Date.now(), headNow, { attempt: pending.attemptsUsed, prompt, cwd: cwdNow, config, pid: process.pid }));
        if (claim) { hydratedOutage = { sid, attempt: claim.attemptsUsed, token: claim.dispatchToken, headSha: headNow }; return { additionalContext: `${base}\n\n${prompt}` }; }
      }
      return { additionalContext: base };
    }),
    onSessionEnd: safe("onSessionEnd", async () => { const sid = mySessionId(); if (sid) clearOutageTimer(sid); return undefined; }),
    onErrorOccurred: safe("onErrorOccurred", async (input) => { await queueOutageCheck(input, input?.workingDirectory); return undefined; }),
    onSubagentStart: safe("onSubagentStart", async (input) => {
      if (config.debug) ledger.history({ type: "debug.substart", agentName: input?.agentName, agentType: input?.agentType });
      return { additionalContext: hydration(false) };
    }),
    onSubagentStop: safe("onSubagentStop", async (input) => {
      if (READ_ONLY_AGENTS.test(input.agentType || "") || READ_ONLY_AGENTS.test(input.agentName || "")) return undefined;
      const r = String(input.response || "");
      const key = input.agentId || input.transcriptPath || r.slice(0, 80);
      if (config.debug) ledger.history({ type: "debug.substop", agentName: input.agentName, agentType: input.agentType, claim: CLAIM.test(r), sha: SHA_IN_TEXT.test(r), seen: blockedStops.has(key) });
      if (blockedStops.has(key) || !CLAIM.test(r) || SHA_IN_TEXT.test(r)) return undefined;
      blockedStops.add(key);
      ledger.history({ type: "claim-block", agentName: input.agentName, agentType: input.agentType, response: r.slice(0, 200) });
      return { decision: "block", reason: `${TAG} Your handoff says tests or validation passed but names no commit. Restate it with the exact head SHA (git rev-parse HEAD) and the command you ran. Save it with work_ledger_record.` };
    }),
    onPreToolUse: safe("onPreToolUse", preToolUse),
    onPostToolUse: safe("onPostToolUse", postToolUse),
  },
  tools: [
    {
      name: "work_ledger_get",
      description: "Read the work ledger: owner approvals, Copilot review rounds, and evidence pinned to commits. Pass pr for one PR (its live head commit is read from GitHub). Without pr: active approvals and recently updated PRs.",
      parameters: { type: "object", properties: { pr: { type: "number", description: "PR number" }, repo: { type: "string", description: "owner/repo (default: this repo)" } } },
      skipPermission: true,
      handler: async ({ pr, repo } = {}) => {
        try {
          ackHydratedOutage();
          const data = ledger.read();
          const guards = `Guards: ON\nConfig: digest=${configDigest}, defaultRepo=${config.defaultRepo || "git-remote"}\n${guardStatus(data, { repo: await lookups.scopeRepo(cwdNow), sessionId: mySessionId(), globalPause: ledger.isDisabled() })}`;
          if (pr) {
            const r = repo || await repoFor(cwdNow);
            if (!r) return { textResultForLlm: `Cannot resolve a GitHub repository for #${pr}. Pass repo: "owner/repo".`, resultType: "failure" };
            const h = await lookups.prHead(r, Number(pr));
            const out = formatUnit(data, r, Number(pr), h?.sha || null);
            return `${guards}\n${out}${h ? `\nGitHub state: ${h.state}` : "\n(GitHub head lookup failed; facts shown without head filter may be incomplete)"}`;
          }
          const act = activeApprovals(data).map((a) => `- ${a.kind} ${a.kind === "deploy" ? a.target : `${a.repo}#${a.pr}${a.sha ? " at " + short(a.sha) : ""}`} (until ${a.expiresAt.slice(0, 16)}Z)`);
          const units = Object.values(data.units).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))).slice(0, 8)
            .map((u) => `- ${u.repo}#${u.pr}: ${u.reviews.length} review round(s)${u.merges.length ? ", merged" : ""}${(u.evidence || []).length ? `, last evidence ${u.evidence.at(-1).kind} at ${short(u.evidence.at(-1).sha)}` : ""}`);
          return [guards, "Active owner approvals:", ...(act.length ? act : ["- none"]), "Recent PRs:", ...(units.length ? units : ["- none"])].join("\n");
        } catch (e) {
          ledger.error(`work_ledger_get: ${e?.stack || e}`);
          return { textResultForLlm: `work_ledger_get failed: ${e?.message || e}`, resultType: "failure" };
        }
      },
    },
    {
      name: "work_ledger_record",
      description: "Save evidence for a PR, pinned to the exact commit SHA: validated (tests ran and passed), review_clean (no open review findings), device_tested (checked on a device or emulator), or note. Owner approvals cannot be saved here.",
      parameters: {
        type: "object",
        properties: {
          pr: { type: "number", description: "PR number" },
          repo: { type: "string", description: "owner/repo (default: this repo)" },
          kind: { type: "string", enum: EVIDENCE_KINDS },
          sha: { type: "string", description: "Exact commit SHA the evidence applies to (git rev-parse HEAD). Optional only for note." },
          evidence: { type: "string", description: "What you ran and the result, for example './gradlew :app:testDebugUnitTest: 214 passed, 0 failed'" },
        },
        required: ["pr", "kind", "evidence"],
      },
      skipPermission: true,
      handler: async ({ pr, repo, kind, sha, evidence } = {}) => {
        try {
          ackHydratedOutage();
          const r = repo || await repoFor(cwdNow);
          if (!r) return { textResultForLlm: `Cannot record #${pr} without a GitHub repository. Pass repo: "owner/repo".`, resultType: "failure" };
          const entry = ledger.update((d) => recordEvidence(d, { repo: r, pr: Number(pr), kind, sha, text: evidence, sessionId: mySessionId() }));
          await checkOutageProgress(cwdNow);
          return `Saved ${kind} for ${r}#${pr}${entry.sha ? ` at ${short(entry.sha)}` : ""}.`;
        } catch (e) {
          return { textResultForLlm: `Not saved: ${e?.message || e}`, resultType: "failure" };
        }
      },
    },
  ],
});

for (const w of startupWarnings) log(`${TAG} Config warning: ${w}`, "warning");

session.on("user.message", (e) => { approvalWork = approvalWork.then(() => onUserMessage(e)).catch((err) => ledger.error(`user.message: ${err?.stack || err}`)); });
session.on("assistant.message", (e) => { try { onAssistantMessage(e); } catch (err) { ledger.error(`assistant.message: ${err?.stack || err}`); } });
session.on("session.error", (e) => { if (!e?.agentId && !e?.checkpoint) void queueOutageCheck(e, cwdNow); });
session.on("session.idle", (e) => { if (!e?.agentId && !e?.checkpoint) void checkOutageProgress(cwdNow).catch((err) => ledger.error(`session.idle: ${err?.stack || err}`)); });

ready = (async () => {
  if (config.debug) {
    const auth = config.defaultRepo ? await lookups.prHead(config.defaultRepo, 1).catch((err) => ({ error: String(err) })) : null;
    ledger.history({ type: "debug.start", node: process.version, sessionId: mySessionId(), ext: EXT_DIR, data: DATA_DIR, gh: lookups.gh, ghAuthOk: !!auth?.sha, cwd: cwdNow });
  }
  defaultRepo = await repoFor(cwdNow);
  try {
    const events = await session.getEvents();
    if (config.debug) ledger.history({ type: "debug.events", users: events.filter((e) => e.type === "user.message").map((e) => ({ id: String(e.id).slice(0, 8), agentId: e.agentId, source: e.data?.source, auto: e.data?.isAutopilotContinuation, head: String(e.data?.content || "").slice(0, 40) })) });
    for (const e of events) {
      if (e.type === "user.message" && !e.agentId && !String(e.data?.content || "").trimStart().startsWith(TAG)) firstUserId ||= e.id;
      else if (e.type === "assistant.message") onAssistantMessage(e);
    }
    syncHistoryAway(events);
  } catch (err) {
    ledger.error(`getEvents: ${err?.stack || err}`);
  }
})();
