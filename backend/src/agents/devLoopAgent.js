/**
 * devLoopAgent.js — Agentic Dev Loop
 * ====================================
 * Agentic Concept #12: AGENTIC DEV LOOP
 *
 * THE PATTERN:
 * ────────────
 * This is the same core loop behind Devin, Claude Code, and every
 * AI coding agent. The agent:
 *   1. Reads a task checklist (TASKS.md)
 *   2. Picks the next pending item
 *   3. Describes what it would do to implement it
 *   4. Pauses — sends SSE event to frontend: "awaiting_manual_verify"
 *   5. Human approves or rejects via UI
 *   6. On approve → marks task done in TASKS.md + commits via Git
 *   7. On reject  → marks task skipped, moves to next
 *
 * WHY PAUSE FOR HUMAN APPROVAL?
 * ──────────────────────────────
 * Fully autonomous agents make mistakes. The human-in-the-loop pattern
 * (also called "human-on-the-loop") is the production-safe approach:
 * agent proposes, human verifies, agent executes.
 * This is how Anthropic recommends deploying agentic systems today.
 *
 * ARCHITECTURE:
 * ─────────────
 * runDevLoop()  — main entry point called by chat.js
 *   → reads TASKS.md
 *   → picks next [ ] task
 *   → calls LLM to describe implementation plan
 *   → sends awaiting_manual_verify SSE event
 *   → stores pending state in module-level Map
 *
 * approveTask() — called by POST /api/dev-loop/approve
 *   → retrieves pending state from Map
 *   → marks [x] in TASKS.md
 *   → executes git add + git commit via child_process
 *
 * rejectTask()  — called by POST /api/dev-loop/reject
 *   → marks [~] in TASKS.md (skipped, not deleted)
 *   → clears pending state
 *
 * WHY NOT GIT MCP HERE?
 * ──────────────────────
 * Git MCP requires a running MCP server process. For this learning
 * implementation we use Node's child_process to run git commands directly —
 * same outcome, simpler setup. The MCP pattern is already demonstrated
 * in taskMcpServer.js. This shows the alternative: direct shell execution.
 *
 * PENDING STATE:
 * ──────────────
 * pendingTasks Map stores { taskId, taskText, plan, tasksFilePath }
 * between the SSE stream ending and the approve/reject HTTP call.
 * This is intentionally simple — in production you'd persist this
 * to DB so it survives server restarts.
 */

import fs          from 'fs/promises';
import path        from 'path';
import { exec }    from 'child_process';
import { promisify } from 'util';
import { runAgenticLoop } from '../llm/llmClient.js';

const execAsync = promisify(exec);

// ─── Module-level pending state ───────────────────────────────────────────────
// Stores tasks that have been presented to the user but not yet approved/rejected.
// Key: taskId (e.g. "TASK-001"), Value: { taskText, plan, tasksFilePath }
const pendingTasks = new Map();

// ─── Path to TASKS.md ─────────────────────────────────────────────────────────
// Resolves relative to project root (two levels up from backend/src/agents/)
const TASKS_FILE = path.resolve(
    path.dirname(new URL(import.meta.url).pathname),
    '../../../TASKS.md'
);

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Read TASKS.md and parse out all pending [ ] tasks.
 * Returns array of { id, text, line } objects.
 */
async function readPendingTasks() {
    const content = await fs.readFile(TASKS_FILE, 'utf-8');
    const lines   = content.split('\n');
    const pending = [];

    for (let i = 0; i < lines.length; i++) {
        const match = lines[i].match(/^- \[ \] (TASK-\d+): (.+)$/);
        if (match) {
            pending.push({
                id:   match[1],          // "TASK-001"
                text: match[2],          // "Update CLAUDE.md to mark all 12..."
                line: i,                 // line index for targeted replacement
            });
        }
    }

    return pending;
}

/**
 * Mark a task with a new status in TASKS.md.
 * status: 'x' = done, '~' = skipped
 */
async function markTask(taskId, status) {
    const content = await fs.readFile(TASKS_FILE, 'utf-8');

    // Replace [ ] with [x] or [~] for the specific task ID
    const updated = content.replace(
        new RegExp(`^(- )\\[ \\] (${taskId}: .+)$`, 'm'),
        `$1[${status}] $2`
    );

    await fs.writeFile(TASKS_FILE, updated, 'utf-8');
    console.log(`[devLoop] Marked ${taskId} as [${status}]`);
}

/**
 * Run a git command in the project root.
 * Returns { stdout, stderr }.
 */
async function gitCommand(command) {
    const projectRoot = path.resolve(
        path.dirname(new URL(import.meta.url).pathname),
        '../../..'
    );
    console.log(`[devLoop] Running: git ${command} in ${projectRoot}`);
    return execAsync(`git ${command}`, { cwd: projectRoot });
}

// ─── Main: runDevLoop() ───────────────────────────────────────────────────────

/**
 * Main entry point. Called by POST /api/dev-loop in chat.js.
 * Reads TASKS.md, picks next pending task, asks LLM for a plan,
 * then fires awaiting_manual_verify SSE event.
 *
 * @param {Object}   params
 * @param {string}   params.userId   - current user (for context)
 * @param {Function} params.onEvent  - SSE callback: send event to frontend
 */
export async function runDevLoop({ userId, onEvent }) {
    onEvent({ type: 'dev_loop_start', message: 'Reading TASKS.md...' });

    // ── Step 1: Read pending tasks ─────────────────────────────────────────
    let pending;
    try {
        pending = await readPendingTasks();
    } catch (err) {
        onEvent({ type: 'error', message: `Could not read TASKS.md: ${err.message}` });
        return;
    }

    if (pending.length === 0) {
        onEvent({
            type:    'dev_loop_complete',
            message: '🎉 All tasks in TASKS.md are complete! Nothing left to do.',
        });
        return;
    }

    // ── Step 2: Pick the next pending task ────────────────────────────────
    const task = pending[0];
    console.log(`[devLoop] Next task: ${task.id} — ${task.text}`);

    onEvent({
        type:    'dev_loop_task_selected',
        taskId:  task.id,
        message: `📋 Next task: [${task.id}] ${task.text}`,
    });

    // ── Step 3: Ask LLM to produce an implementation plan ─────────────────
    // The agent describes WHAT it would do — not actually doing it here.
    // This is the "propose" step before human approval.
    onEvent({ type: 'dev_loop_thinking', message: 'Generating implementation plan...' });

    let plan = '';
    try {
        await runAgenticLoop({
            messages: [{
                role:    'user',
                content: `You are a senior developer working on FlowTask, an AI-powered task manager built with Node.js/Express backend and Next.js frontend.

Your current task is: "${task.text}"

Provide a concise implementation plan:
1. Which file(s) need to change and why
2. What specifically needs to be added or modified (2-3 sentences max per file)
3. Any important considerations or risks

Be specific and practical. This plan will be shown to the developer for approval before any changes are made.`,
            }],
            systemPrompt: 'You are a senior developer. Be concise and specific. No code blocks — just clear prose.',
            useCache:     false,
            tools:        [],
            onChunk:      (text) => { plan += text; },
        });
    } catch (err) {
        onEvent({ type: 'error', message: `LLM plan generation failed: ${err.message}` });
        return;
    }

    // ── Step 4: Store pending state ────────────────────────────────────────
    // The SSE stream ends here. Approve/reject come in as separate HTTP calls.
    // We persist the task context so approveTask() / rejectTask() can act on it.
    pendingTasks.set(task.id, {
        taskId:        task.id,
        taskText:      task.text,
        plan,
        tasksFilePath: TASKS_FILE,
    });

    // ── Step 5: Fire awaiting_manual_verify ───────────────────────────────
    // This is the key event — frontend renders Approve/Reject panel on receipt.
    onEvent({
        type:     'awaiting_manual_verify',
        taskId:   task.id,
        taskText: task.text,
        plan,
        remaining: pending.length - 1,
        message:  `Waiting for your approval to proceed with: ${task.id}`,
    });
}

// ─── approveTask() ────────────────────────────────────────────────────────────

/**
 * Called when user clicks "Approve" in the frontend.
 * Marks task [x] in TASKS.md and creates a git commit.
 *
 * @param {string} taskId - e.g. "TASK-001"
 * @returns {Object} result summary
 */
export async function approveTask(taskId) {
    const pending = pendingTasks.get(taskId);
    if (!pending) {
        throw new Error(`No pending task found for ${taskId}. It may have already been approved or rejected.`);
    }

    console.log(`[devLoop] Approving ${taskId}`);

    // ── Mark task done in TASKS.md ─────────────────────────────────────────
    await markTask(taskId, 'x');

    // ── Git: stage TASKS.md and commit ────────────────────────────────────
    // We only commit TASKS.md — the agent is not writing code here,
    // it's recording that a task was verified by the human.
    try {
        await gitCommand('add TASKS.md');
        await gitCommand(`commit -m "chore: mark ${taskId} complete — ${pending.taskText.substring(0, 60)}"`);
        console.log(`[devLoop] Git commit created for ${taskId}`);
    } catch (err) {
        // Git commit failing should not undo the TASKS.md update
        console.warn(`[devLoop] Git commit failed (continuing): ${err.message}`);
    }

    // ── Clear pending state ────────────────────────────────────────────────
    pendingTasks.delete(taskId);

    return {
        taskId,
        taskText: pending.taskText,
        status:   'approved',
        message:  `✅ ${taskId} marked complete and committed to Git.`,
    };
}

// ─── rejectTask() ─────────────────────────────────────────────────────────────

/**
 * Called when user clicks "Reject" in the frontend.
 * Marks task [~] (skipped) in TASKS.md. No git commit.
 *
 * @param {string} taskId - e.g. "TASK-001"
 * @returns {Object} result summary
 */
export async function rejectTask(taskId) {
    const pending = pendingTasks.get(taskId);
    if (!pending) {
        throw new Error(`No pending task found for ${taskId}.`);
    }

    console.log(`[devLoop] Rejecting ${taskId}`);

    await markTask(taskId, '~');
    pendingTasks.delete(taskId);

    return {
        taskId,
        taskText: pending.taskText,
        status:   'rejected',
        message:  `⏭️ ${taskId} skipped. Run dev loop again to see the next task.`,
    };
}