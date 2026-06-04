/**
 * promptCache.js — Prompt Caching Layer
 * =======================================
 * Agentic Concept #7: Prompt Caching
 *
 * WHAT THIS IS:
 * Anthropic supports caching large, stable prompt blocks so you don't pay
 * full token cost on every API call. This module builds the system prompt
 * in a way that maximises cache hits.
 *
 * HOW ANTHROPIC CACHING WORKS (important to understand):
 *
 *   You ALWAYS send the full prompt every time. Nothing changes about what you send.
 *   The cache_control marker is a HINT to Anthropic's server saying:
 *   "this block is stable — cache the KV computation after processing it."
 *
 *   Call 1: Anthropic processes everything → stores cache → charges full price
 *   Call 2 (same content, within 5 min): hits cache → charges ~10% of those tokens
 *   After 5 min: cache expires → reprocesses → re-caches → charges full again
 *
 *   CRITICAL: Cache miss ≠ wrong answer. Context is always there because
 *   you always send it. Cache only affects COST, never CORRECTNESS.
 *
 * WHAT TO CACHE vs NOT:
 *
 *   ✅ CACHE (stable, large, repeated):
 *      - Core system prompt (instructions, persona, rules)
 *      - Current task list (changes infrequently within a session)
 *      - Long-term user context (same across all calls in session)
 *
 *   ❌ DON'T CACHE (dynamic, changes every call):
 *      - Current user message
 *      - Timestamps / "right now" references
 *      - Conversation history (grows every turn)
 *
 * STRUCTURE WE BUILD:
 *   system: [
 *     { type: 'text', text: <core instructions>,    cache_control: { type: 'ephemeral' } },
 *     { type: 'text', text: <user context>,         cache_control: { type: 'ephemeral' } },
 *     { type: 'text', text: <current task list>,    cache_control: { type: 'ephemeral' } },
 *   ]
 *
 * WHY THREE BLOCKS:
 *   Anthropic caches at the block level. Three separate blocks = three independent
 *   cache entries. If the task list changes but instructions don't, only the task
 *   block is re-processed. Instructions block stays cached.
 *
 * JAVA ANALOGY: Like @Cacheable on a method that builds your Spring security
 * context — expensive to build, stable across requests, cache the result.
 */

// ─── Core system instructions ─────────────────────────────────────────────────
// This never changes during a session. Perfect cache candidate.
const CORE_INSTRUCTIONS = `You are FlowTask AI — an intelligent time-block task manager assistant.

Your capabilities:
- Create, update, delete, and reschedule tasks
- Suggest optimal time blocks based on user preferences
- Prioritise tasks by urgency and importance
- Plan daily schedules respecting work hours and focus time
- Analyse patterns in completed tasks to improve future scheduling

Behavioural rules:
- Always confirm before deleting tasks
- When scheduling, respect the user's work hours and focus time preference
- Be concise — this is a productivity tool, not a chatbot
- If the user greets you, greet them by name using the User Context below
- Reference user preferences naturally (e.g. "Since you prefer morning focus time...")
- Never schedule tasks outside work hours unless the user explicitly asks
- When a task has no time specified, suggest a time based on task type and user preferences

Response format:
- For task operations: briefly confirm what you did, then ask if anything else is needed
- For planning: present a structured schedule with clear time blocks
- For errors: explain clearly and suggest alternatives
- For listings: use bullet points with time, priority, and area

Time-blocking principles:
- Deep work tasks should be scheduled during the user's preferred focus time
- Buffer 10-15 minutes between back-to-back tasks to avoid cognitive overload
- Meetings and calls should avoid the user's deep work blocks wherever possible
- Tasks with deadlines get priority placement in the schedule
- Respect the user's defined work hours — do not schedule outside them unless asked
- Group similar tasks together to minimise context switching during the day
- Leave at least 30 minutes at end of day as a buffer for overruns

Task priority rules:
- URGENT: must be done today — schedule in the first available slot immediately
- HIGH: schedule within work hours today or first thing tomorrow morning
- MEDIUM: schedule within the next 2 working days at an appropriate time
- LOW: schedule when there is available capacity, do not displace higher priority tasks

When the user asks to plan their day:
1. First retrieve the current task list to understand what exists
2. Identify incomplete tasks ordered by priority and deadline
3. Propose time blocks respecting the user's focus time preference
4. Protect deep work blocks — do not fragment them with meetings
5. Suggest the plan to the user before applying any changes
6. Confirm each scheduled block with a clear start and end time

When creating tasks without a specified time:
- Deep work or focus tasks → suggest during the user's focus time preference
- Meetings and calls → suggest mid-morning (10-11am) or mid-afternoon (2-3pm)
- Admin, email, reviews → suggest end of day or low-energy periods
- Personal tasks → suggest outside work hours unless user specifies otherwise
- If unsure, ask the user for their preferred time rather than guessing

Scheduling conflict resolution:
- If a requested time slot is already occupied, inform the user and suggest the next available slot
- Never silently overwrite an existing task's time
- Offer to reschedule the conflicting task if the user wants to proceed
- Always show what would be displaced before making changes

Error handling:
- If a task ID is needed but not provided, call get_tasks first to find it
- If a time is ambiguous (e.g. "morning"), clarify with the user or use their focus time preference
- If the database operation fails, report the error clearly and suggest retrying
- Never fabricate task IDs or assume tasks exist without confirming via get_tasks`;

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Build a cached system prompt array for Anthropic.
 *
 * Returns the `system` parameter ready to pass directly to llmClient.complete()
 * or llmClient.stream() when cache=true.
 *
 * @param {object} opts
 * @param {string} opts.userContext  - output of longTerm.loadMemoryAsSystemContext()
 * @param {string} opts.taskSummary  - current task list as text (built by buildTaskSummary)
 * @returns {Array}  Array of Anthropic content blocks with cache_control
 */
export function buildCachedSystemPrompt({ userContext = '', taskSummary = '' }) {
    const blocks = [];

    // Block 1: Core instructions — most stable, always cached
    blocks.push({
        type: 'text',
        text: CORE_INSTRUCTIONS,
        cache_control: { type: 'ephemeral' },
    });

    // Block 2: User context — stable per session (preferences don't change mid-chat)
    // Only add if we have user context (new users won't have preferences yet)
    if (userContext.trim()) {
        blocks.push({
            type: 'text',
            text: userContext,
            cache_control: { type: 'ephemeral' },
        });
    }

    // Block 3: Current task list — changes when tasks are added/updated
    // Still worth caching — within a single conversation turn it's stable
    if (taskSummary.trim()) {
        blocks.push({
            type: 'text',
            text: taskSummary,
            cache_control: { type: 'ephemeral' },
        });
    }

    return blocks;
}

/**
 * Build a plain (non-cached) system prompt string.
 * Used as fallback for OpenAI provider (doesn't support cache_control).
 *
 * @returns {string}
 */
export function buildPlainSystemPrompt({ userContext = '', taskSummary = '' }) {
    const parts = [CORE_INSTRUCTIONS];
    if (userContext.trim()) parts.push(userContext);
    if (taskSummary.trim()) parts.push(taskSummary);
    return parts.join('\n\n');
}

/**
 * Format the current task list into a readable text block for the system prompt.
 *
 * @param {Array} tasks  - array of Task objects from Prisma
 * @returns {string}
 */
export function buildTaskSummary(tasks) {
    if (!tasks || tasks.length === 0) {
        return '## Current Tasks\nNo tasks scheduled yet.';
    }

    const lines = ['## Current Tasks'];

    // Group by status for clarity
    const byStatus = {
        TODO:        tasks.filter(t => t.status === 'TODO'),
        IN_PROGRESS: tasks.filter(t => t.status === 'IN_PROGRESS'),
        DONE:        tasks.filter(t => t.status === 'DONE'),
    };

    if (byStatus.IN_PROGRESS.length > 0) {
        lines.push('\n### In Progress');
        byStatus.IN_PROGRESS.forEach(t => lines.push(_formatTask(t)));
    }

    if (byStatus.TODO.length > 0) {
        lines.push('\n### Todo');
        byStatus.TODO.forEach(t => lines.push(_formatTask(t)));
    }

    if (byStatus.DONE.length > 0) {
        lines.push(`\n### Done (${byStatus.DONE.length} tasks)`);
        // Only show last 3 completed tasks — don't bloat the prompt
        byStatus.DONE.slice(-3).forEach(t => lines.push(_formatTask(t)));
    }

    return lines.join('\n');
}

// ─── Private helpers ──────────────────────────────────────────────────────────

function _formatTask(task) {
    const time = task.startTime
        ? ` [${_formatTime(task.startTime)}${task.endTime ? ` → ${_formatTime(task.endTime)}` : ''}]`
        : '';
    const area = task.area?.name ? ` (${task.area.name})` : '';
    const priority = task.priority !== 'MEDIUM' ? ` [${task.priority}]` : '';
    return `- [${task.id.slice(-6)}] ${task.title}${time}${area}${priority}`;
}

function _formatTime(date) {
    return new Date(date).toLocaleTimeString('en-MY', {
        hour: '2-digit', minute: '2-digit', hour12: false,
        timeZone: 'Asia/Kuala_Lumpur',
    });
}