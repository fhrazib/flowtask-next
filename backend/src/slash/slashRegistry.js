/**
 * slashRegistry.js — Slash Command Definitions
 * ==============================================
 * Agentic Concept #11: SLASH COMMANDS
 *
 * Slash commands are shortcuts that map a short user input like "/plan"
 * to a full, detailed prompt instruction sent to Claude.
 *
 * WHY A SEPARATE FILE?
 * ────────────────────
 * Currently slash commands are defined inline in chat.js.
 * Moving them here means:
 *   - One place to add/remove/edit commands
 *   - chat.js stays clean — it just calls resolveSlashCommand()
 *   - Future: load commands dynamically from DB (user-defined slash commands)
 *   - Future: slash commands can trigger agents directly (Day 4)
 *
 * HOW IT WORKS:
 * ─────────────
 * User types "/plan" in chat panel
 *   → frontend sends { message: "/plan" } to POST /api/chat
 *     → chat.js calls resolveSlashCommand("/plan")
 *       → returns the full enriched prompt
 *         → Claude receives the enriched prompt (not "/plan")
 *           → Claude calls get_tasks, then plans the day
 *
 * ANATOMY OF A SLASH COMMAND:
 * ────────────────────────────
 * Each command has:
 *   - trigger:     the string user types (must start with /)
 *   - description: shown in UI autocomplete (Day 5 frontend work)
 *   - prompt:      the enriched instruction Claude actually receives
 */

// ─── Command definitions ──────────────────────────────────────────────────────
const REGISTRY = [
    {
        trigger: '/plan',
        description: 'Plan your day — get an optimized time-blocked schedule',
        prompt: `The user wants to plan their day.
First call get_tasks to see all of today's tasks.
Then suggest an optimized time-blocked schedule considering priorities.
Group tasks by area if possible.
Be specific with time slots: "9:00–10:30: Deep work on X (HIGH priority)".`,
    },

    {
        trigger: '/summarize',
        description: 'Summarize your tasks — get a quick status overview',
        prompt: `The user wants a summary of their tasks.
Call get_tasks to get all tasks for today.
Give a brief, clear status summary: how many done, in progress, todo.
Highlight any urgent or overdue items.
End with one actionable suggestion.`,
    },

    {
        trigger: '/focus',
        description: 'Focus mode — show only high priority tasks',
        prompt: `The user wants to enter focus mode.
Call get_tasks with no date filter to get all tasks.
Return ONLY tasks with HIGH or URGENT priority that are still TODO.
Format as a clean numbered list with time if available.
If nothing urgent exists, say so and suggest the next best task.`,
    },

    {
        trigger: '/reschedule',
        description: 'Reschedule a task — e.g. /reschedule standup to 10am',
        prompt: `The user wants to reschedule a task.
Extract the task name and new time from their message.
First call get_tasks to find the task ID by matching the name.
Then call reschedule_task with the ID and new time.
Confirm with the new time after rescheduling.`,
    },
];

// ─── resolveSlashCommand() ────────────────────────────────────────────────────
/**
 * Checks if a message starts with a known slash command.
 * If yes, returns the enriched prompt for Claude.
 * If no, returns null (caller uses the original message as-is).
 *
 * @param {string} message - Raw message from the user
 * @returns {{ trigger: string, prompt: string } | null}
 *
 * Usage in chat.js:
 *   const resolved = resolveSlashCommand(message);
 *   const claudeMessage = resolved ? resolved.prompt : message;
 */
export function resolveSlashCommand(message) {
    const lower = message.trim().toLowerCase();
    const match = REGISTRY.find(cmd => lower.startsWith(cmd.trigger));
    if (!match) return null;
    return { trigger: match.trigger, prompt: match.prompt };
}

// ─── listCommands() ───────────────────────────────────────────────────────────
/**
 * Returns all registered commands.
 * Used by the frontend to show autocomplete when user types "/".
 * Day 5: expose this via GET /api/slash-commands endpoint.
 *
 * @returns {Array<{ trigger: string, description: string }>}
 */
export function listCommands() {
    return REGISTRY.map(({ trigger, description }) => ({ trigger, description }));
}

export default { resolveSlashCommand, listCommands };