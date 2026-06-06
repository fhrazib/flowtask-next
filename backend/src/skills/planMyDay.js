/**
 * planMyDay.js — Plan My Day Skill
 * =================================
 * Agentic Concept #9: SKILLS
 *
 * A Skill is a reusable, callable prompt template.
 * Unlike a hardcoded string in slashRegistry.js, a skill is a FUNCTION
 * that accepts live context and returns a dynamically assembled prompt.
 *
 * WHY A FUNCTION NOT A STRING?
 * ─────────────────────────────
 * A static string: always identical, no awareness of user or time.
 * A skill function: receives user preferences, date, context → produces
 * a prompt tailored to THIS user at THIS moment.
 *
 * This is the same pattern used by production AI products:
 *   - Notion AI "improve writing" skill knows your document type
 *   - Linear AI "suggest priority" skill knows your team's history
 *   - Our planMyDay skill knows YOUR work hours and focus preference
 *
 * WHAT THIS SKILL DOES:
 * ──────────────────────
 * Assembles a planning prompt that instructs Claude to:
 *   1. Call get_tasks to fetch current tasks
 *   2. Schedule deep work during the user's preferred focus time
 *   3. Respect work hours from long-term memory
 *   4. Suggest realistic durations (RAG context arrives via orchestrator)
 *
 * NOTE ON RAG:
 * ────────────
 * This skill does NOT fetch RAG context itself.
 * RAG injection happens downstream in orchestrator.js (already built Day 6).
 * The skill just produces the right prompt — orchestrator handles enrichment.
 *
 * PARAMETERS:
 * ───────────
 * @param {Object} options
 * @param {string} options.workHoursStart  - e.g. "09:00" from long-term memory
 * @param {string} options.workHoursEnd    - e.g. "18:00" from long-term memory
 * @param {string} options.focusTime       - "morning" | "afternoon" | null
 * @param {string} options.userName        - user's name for personalisation
 *
 * @returns {string} — the fully assembled prompt string for Claude
 */
export function planMyDay({ workHoursStart, workHoursEnd, focusTime, userName } = {}) {

    // ── Build context-aware scheduling instruction ────────────────────────────
    // Only include lines that have actual values — no "undefined" leaking into prompt

    const hoursLine = (workHoursStart && workHoursEnd)
        ? `Work hours: ${workHoursStart} – ${workHoursEnd}. Do not schedule tasks outside this window.`
        : `Use standard working hours (9:00 – 18:00) unless the user specifies otherwise.`;

    const focusLine = focusTime
        ? `The user prefers ${focusTime} for deep focus work. Schedule high-priority or cognitively demanding tasks during ${focusTime} hours.`
        : `Schedule high-priority tasks earlier in the day when possible.`;

    const greetLine = userName
        ? `You are helping ${userName} plan their day.`
        : `You are helping the user plan their day.`;

    // ── Today's date (local, not UTC) ─────────────────────────────────────────
    // Using getFullYear/getMonth/getDate to avoid UTC off-by-one bug
    // (toISOString() returns UTC which can show yesterday's date in UTC+8)
    const now   = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const dayName = now.toLocaleDateString('en-US', { weekday: 'long' });

    // ── Assemble final prompt ─────────────────────────────────────────────────
    return `${greetLine}
Today is ${dayName}, ${today}.

First, call get_tasks to retrieve all current tasks.

Then produce an optimized time-blocked schedule following these rules:
- ${hoursLine}
- ${focusLine}
- Group tasks by area when multiple tasks share the same area.
- Be specific with time slots: "09:00–10:30: Deep work on X (HIGH priority)".
- Leave at least 15 minutes buffer between tasks.
- If a task has no scheduled time, assign one based on priority and focus preference.
- End with a one-line summary: total tasks, estimated finish time.

If historical task data is provided, use it to suggest realistic durations.
Reference it naturally: "Based on your history, this type of task usually takes about 90 minutes."`;
}