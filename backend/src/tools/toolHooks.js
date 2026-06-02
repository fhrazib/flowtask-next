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
 */

// ─── Audit log (in-memory for now, Day 5 will persist to DB) ─────────────────
const auditLog = [];

// ─── Pre-hook ─────────────────────────────────────────────────────────────────
/**
 * Runs before a tool is executed.
 * @param {string} toolName - Name of the tool being called
 * @param {object} input    - Tool input from Claude
 * @returns {object}        - { allowed: boolean, reason?: string }
 */
export function preHook(toolName, input) {
  const timestamp = new Date().toISOString();

  console.log(`\n[HOOK:PRE] ──────────────────────────────────`);
  console.log(`  tool:      ${toolName}`);
  console.log(`  timestamp: ${timestamp}`);
  console.log(`  input:     ${JSON.stringify(input, null, 2)}`);

  // Validation rules
  if (toolName === 'create_task' && !input.title?.trim()) {
    console.log(`  ❌ BLOCKED: create_task requires a non-empty title`);
    return { allowed: false, reason: 'Task title cannot be empty.' };
  }

  if (toolName === 'delete_task' && !input.id) {
    console.log(`  ❌ BLOCKED: delete_task requires an ID`);
    return { allowed: false, reason: 'Cannot delete: no task ID provided.' };
  }

  if (toolName === 'update_task' && !input.id) {
    console.log(`  ❌ BLOCKED: update_task requires an ID`);
    return { allowed: false, reason: 'Cannot update: no task ID provided.' };
  }

  console.log(`  ✅ ALLOWED`);
  return { allowed: true };
}

// ─── Post-hook ────────────────────────────────────────────────────────────────
/**
 * Runs after a tool executes successfully.
 * @param {string} toolName - Name of the tool that ran
 * @param {object} input    - What Claude sent in
 * @param {object} result   - What the tool returned
 */
export function postHook(toolName, input, result) {
  const timestamp = new Date().toISOString();

  console.log(`[HOOK:POST] ─────────────────────────────────`);
  console.log(`  tool:      ${toolName}`);
  console.log(`  timestamp: ${timestamp}`);
  console.log(`  success:   ${result.success}`);
  if (result.task) console.log(`  taskId:    ${result.task.id}`);
  console.log(`────────────────────────────────────────────\n`);

  // Append to in-memory audit log
  auditLog.push({
    timestamp,
    tool: toolName,
    input,
    result: { success: result.success, id: result.task?.id },
  });

  // Keep last 100 entries only
  if (auditLog.length > 100) auditLog.shift();
}

// Export audit log for the /api/audit endpoint (useful for debugging)
export function getAuditLog() {
  return [...auditLog];
}

export default { preHook, postHook, getAuditLog };