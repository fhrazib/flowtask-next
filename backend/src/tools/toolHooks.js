/**
 * toolHooks.js — Pre/Post Hooks on Tool Calls
 * =============================================
 * Agentic Concept #10: HOOKS
 *
 * Every tool call passes through these hooks BEFORE and AFTER execution.
 * This is the "middleware" pattern for agentic systems.
 *
 * preHook:  runs BEFORE the tool executes  → validate, log, rate-limit, auth check
 * postHook: runs AFTER the tool executes   → audit log, emit events, side effects
 *
 * WHY THIS MATTERS:
 * In production agentic systems, hooks are where you add:
 *   - Security (block destructive tools for certain users)
 *   - Observability (log every tool call to a tracing system)
 *   - Rate limiting (prevent agents from spamming delete calls)
 *   - Side effects (send webhook after task created)
 *
 * DAY 3 ADDITION: withHooks() wrapper
 * ─────────────────────────────────────
 * Previously (Day 2), hooks were called MANUALLY in llmClient.js:
 *
 *   preHook(toolName, args);           ← easy to forget
 *   const result = execute(toolName);
 *   postHook(toolName, args, result);  ← easy to forget
 *
 * Now we use the DECORATOR PATTERN via withHooks():
 *
 *   const safeHandler = withHooks('create_task', originalFn);
 *   safeHandler(args); // hooks fire automatically, no way to bypass
 *
 * This is the JS equivalent of Spring AOP @Before/@After.
 * The MCP server wraps every tool handler through withHooks at registration time.
 * There is no code path that reaches a tool executor without passing through hooks.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ─── Audit log file path (persisted to disk) ──────────────────────────────────
// In-memory log is kept for fast /api/audit reads.
// File log survives server restarts — useful for debugging agentic loops.
const AUDIT_LOG_DIR = path.join(__dirname, '../../../logs');
const AUDIT_LOG_PATH = path.join(AUDIT_LOG_DIR, 'audit.log');
fs.mkdirSync(AUDIT_LOG_DIR, { recursive: true }); // create logs/ if missing

// ─── In-memory audit log (same as Day 2, kept for /api/audit endpoint) ───────
const auditLog = [];

// ─── withHooks — THE DECORATOR WRAPPER (new in Day 3) ────────────────────────
/**
 * Wraps any tool handler function with automatic pre/post hooks.
 *
 * Usage:
 *   const wrapped = withHooks('create_task', async (args) => { ... });
 *   await wrapped(args); // preHook → fn → postHook, automatically
 *
 * @param {string}   toolName - Name of the tool (used for logging + validation)
 * @param {Function} fn       - The actual tool handler to wrap
 * @returns {Function}        - New function with hooks baked in
 */
export function withHooks(toolName, fn) {
  return async (args) => {
    // preHook now throws on validation failure (instead of returning { allowed: false })
    // This stops execution immediately — no need for the caller to check a return value
    await preHook(toolName, args);

    const result = await fn(args);

    await postHook(toolName, args, result);

    return result;
  };
}

// ─── Pre-hook ─────────────────────────────────────────────────────────────────
/**
 * Runs before a tool is executed.
 *
 * DAY 3 CHANGE: now THROWS on validation failure instead of returning
 * { allowed: false }. This is required for withHooks() to work correctly —
 * a thrown error stops the chain; a return value would be silently ignored.
 *
 * @param {string} toolName - Name of the tool being called
 * @param {object} input    - Tool input from Claude
 * @throws {Error}          - If validation fails (blocks tool execution)
 */
export async function preHook(toolName, input) {
  const timestamp = new Date().toISOString();

  console.log(`\n[HOOK:PRE] ──────────────────────────────────`);
  console.log(`  tool:      ${toolName}`);
  console.log(`  timestamp: ${timestamp}`);
  console.log(`  input:     ${JSON.stringify(input, null, 2)}`);

  // ── Validation rules ────────────────────────────────────────────────────
  // Add more rules here as you add tools. Each throw stops execution cleanly.

  if (toolName === 'create_task') {
    if (!input.title?.trim()) {
      console.log(`  ❌ BLOCKED: create_task requires a non-empty title`);
      throw new Error('Task title cannot be empty.');
    }
    if (!input.startTime || !input.endTime) {
      console.log(`  ❌ BLOCKED: create_task requires startTime and endTime`);
      throw new Error('create_task requires startTime and endTime.');
    }
  }

  if (toolName === 'delete_task' && !input.id) {
    console.log(`  ❌ BLOCKED: delete_task requires an ID`);
    throw new Error('Cannot delete: no task ID provided.');
  }

  if (toolName === 'update_task' && !input.id) {
    console.log(`  ❌ BLOCKED: update_task requires an ID`);
    throw new Error('Cannot update: no task ID provided.');
  }

  console.log(`  ✅ ALLOWED`);

  // Write pre-hook entry to file audit log
  appendAuditLogFile({ phase: 'PRE', tool: toolName, input, timestamp });
}

// ─── Post-hook ────────────────────────────────────────────────────────────────
/**
 * Runs after a tool executes successfully.
 * Writes to both in-memory log (fast reads) and file log (survives restarts).
 *
 * @param {string} toolName - Name of the tool that ran
 * @param {object} input    - What Claude sent in
 * @param {object} result   - What the tool returned
 */
export async function postHook(toolName, input, result) {
  const timestamp = new Date().toISOString();

  console.log(`[HOOK:POST] ─────────────────────────────────`);
  console.log(`  tool:      ${toolName}`);
  console.log(`  timestamp: ${timestamp}`);
  console.log(`  success:   ${result.success}`);
  if (result.task) console.log(`  taskId:    ${result.task.id}`);
  console.log(`────────────────────────────────────────────\n`);

  // ── In-memory audit log (same as Day 2) ─────────────────────────────────
  auditLog.push({
    timestamp,
    tool: toolName,
    input,
    result: { success: result.success, id: result.task?.id },
  });
  if (auditLog.length > 100) auditLog.shift(); // keep last 100 entries only

  // ── File audit log (new in Day 3) ────────────────────────────────────────
  appendAuditLogFile({
    phase: 'POST',
    tool: toolName,
    input,
    result: { success: result.success, id: result.task?.id },
    timestamp,
  });
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Appends one JSON line to the audit log file.
 * Each line is a self-contained JSON object (JSON Lines format).
 * Easy to parse later: one JSON.parse() per line.
 */
function appendAuditLogFile(entry) {
  const line = JSON.stringify(entry) + '\n';
  fs.appendFileSync(AUDIT_LOG_PATH, line, 'utf8');
}

// Export audit log for the /api/audit endpoint (useful for debugging)
export function getAuditLog() {
  return [...auditLog];
}

export default { withHooks, preHook, postHook, getAuditLog };