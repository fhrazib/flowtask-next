/**
 * slashRegistry.js — Slash Command Definitions
 * ==============================================
 * Agentic Concept #11: SLASH COMMANDS
 * Agentic Concept #9:  SKILLS (wired here on Day 7)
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
 * DAY 7 CHANGES:
 * ──────────────
 * /plan  and /focus now call skill functions instead of returning static strings.
 * Skills receive live user context (work hours, focus preference, name) and
 * return a dynamically assembled prompt tailored to THIS user at THIS moment.
 *
 * /summarize and /reschedule remain static strings — they don't benefit
 * from dynamic context. Not every command needs to be a skill.
 *
 * HOW IT WORKS:
 * ─────────────
 * User types "/plan" in chat panel
 *   → frontend sends { message: "/plan" } to POST /api/chat
 *     → chat.js calls resolveSlashCommand("/plan", userPrefs)
 *       → returns the skill-assembled prompt
 *         → Claude receives the enriched prompt (not "/plan")
 *           → Claude calls get_tasks, then plans the day
 *
 * ANATOMY OF A SLASH COMMAND:
 * ────────────────────────────
 * Each command has:
 *   - trigger:     the string user types (must start with /)
 *   - description: shown in UI autocomplete
 *   - prompt:      string (static) OR function(userPrefs) → string (skill-backed)
 */

import { planMyDay }  from '../skills/planMyDay.js';
import { focusMode }  from '../skills/focusMode.js';

// ─── Command definitions ──────────────────────────────────────────────────────
const REGISTRY = [
    {
        trigger: '/plan',
        description: 'Plan your day — get an optimized time-blocked schedule',
        // DAY 7: skill function — receives user context, returns dynamic prompt
        prompt: (userPrefs) => planMyDay(userPrefs),
    },

    {
        trigger: '/summarize',
        description: 'Summarize your tasks — get a quick status overview',
        // Static string — no user context needed
        prompt: `The user wants a summary of their tasks.
Call get_tasks to get all tasks for today.
Give a brief, clear status summary: how many done, in progress, todo.
Highlight any urgent or overdue items.
End with one actionable suggestion.`,
    },

    {
        trigger: '/focus',
        description: 'Focus mode — identify the single most important task right now',
        // DAY 7: skill function — receives user context, returns dynamic prompt
        prompt: (userPrefs) => focusMode(userPrefs),
    },

    {
        trigger: '/reschedule',
        description: 'Reschedule a task — e.g. /reschedule standup to 10am',
        // Static string — no user context needed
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
 * DAY 7: Now accepts optional userPrefs parameter.
 * If the matched command's prompt is a function (skill-backed),
 * it is called with userPrefs to produce the final prompt string.
 * If it is a plain string (static), it is returned as-is.
 * This keeps chat.js changes minimal — one extra argument.
 *
 * @param {string} message      - Raw message from the user
 * @param {Object} userPrefs    - User preferences from long-term memory
 * @param {string} userPrefs.workHoursStart
 * @param {string} userPrefs.workHoursEnd
 * @param {string} userPrefs.focusTime
 * @param {string} userPrefs.userName
 * @returns {{ trigger: string, prompt: string } | null}
 *
 * Usage in chat.js:
 *   const resolved = resolveSlashCommand(message, userPrefs);
 *   const claudeMessage = resolved ? resolved.prompt : message;
 */
export function resolveSlashCommand(message, userPrefs = {}) {
    const lower = message.trim().toLowerCase();
    const match = REGISTRY.find(cmd => lower.startsWith(cmd.trigger));
    if (!match) return null;

    // If prompt is a skill function, call it with user context
    // If prompt is a plain string, use it directly
    const prompt = typeof match.prompt === 'function'
        ? match.prompt(userPrefs)
        : match.prompt;

    return { trigger: match.trigger, prompt };
}

// ─── listCommands() ───────────────────────────────────────────────────────────
/**
 * Returns all registered commands.
 * Used by the frontend to show autocomplete when user types "/".
 *
 * @returns {Array<{ trigger: string, description: string }>}
 */
export function listCommands() {
    return REGISTRY.map(({ trigger, description }) => ({ trigger, description }));
}

export default { resolveSlashCommand, listCommands };