/**
 * focusMode.js — Focus Mode Skill
 * ================================
 * Agentic Concept #9: SKILLS
 *
 * Companion skill to planMyDay.js.
 * Where planMyDay gives you a full day schedule,
 * focusMode gives you ONE thing to work on right now.
 *
 * WHAT THIS SKILL DOES:
 * ──────────────────────
 * Assembles a prompt that instructs Claude to:
 *   1. Call get_tasks to fetch all tasks
 *   2. Filter to HIGH/URGENT priority that are still TODO
 *   3. Consider current time — what's most relevant RIGHT NOW
 *   4. Return a clean, distraction-free focus recommendation
 *
 * THE DIFFERENCE FROM /plan:
 * ───────────────────────────
 * /plan  → full day schedule, all tasks, time blocks
 * /focus → single recommendation, right now, no noise
 *
 * Real-world analogy:
 *   /plan  = your calendar for the day
 *   /focus = your sticky note that says "do THIS next"
 *
 * PARAMETERS:
 * ───────────
 * @param {Object} options
 * @param {string} options.userName        - user's name for personalisation
 * @param {string} options.focusTime       - "morning" | "afternoon" | null
 * @param {string} options.workHoursStart  - e.g. "09:00"
 * @param {string} options.workHoursEnd    - e.g. "18:00"
 *
 * @returns {string} — the fully assembled prompt string for Claude
 */
export function focusMode({ userName, focusTime, workHoursStart, workHoursEnd } = {}) {

    // ── Current time (local) ──────────────────────────────────────────────────
    const now      = new Date();
    const hours    = now.getHours();
    const minutes  = String(now.getMinutes()).padStart(2, '0');
    const timeNow  = `${hours}:${minutes}`;
    const dayName  = now.toLocaleDateString('en-US', { weekday: 'long' });
    const today    = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

    // ── Context-aware lines ───────────────────────────────────────────────────
    const greetLine = userName
        ? `You are helping ${userName} decide what to focus on right now.`
        : `You are helping the user decide what to focus on right now.`;

    const timeLine = (workHoursStart && workHoursEnd)
        ? `Current time: ${timeNow}. Work hours: ${workHoursStart} – ${workHoursEnd}.`
        : `Current time: ${timeNow}.`;

    // Is it currently the user's preferred focus period?
    const isMorning   = hours < 12;
    const isAfternoon = hours >= 12 && hours < 17;

    let focusContextLine = '';
    if (focusTime === 'morning' && isMorning) {
        focusContextLine = `This is the user's preferred deep focus time (morning). Strongly prefer HIGH/URGENT cognitively demanding tasks.`;
    } else if (focusTime === 'afternoon' && isAfternoon) {
        focusContextLine = `This is the user's preferred deep focus time (afternoon). Strongly prefer HIGH/URGENT cognitively demanding tasks.`;
    } else if (focusTime) {
        focusContextLine = `The user prefers ${focusTime} for deep focus. It is currently outside that window — suggest a task appropriate for the current time of day.`;
    }

    // ── Assemble final prompt ─────────────────────────────────────────────────
    return `${greetLine}
Today is ${dayName}, ${today}. ${timeLine}
${focusContextLine}

Call get_tasks to retrieve all current tasks.

Then apply this logic:
1. Filter to tasks with HIGH or URGENT priority that are still TODO or IN_PROGRESS.
2. From those, pick the single most important task to work on RIGHT NOW.
3. Consider: deadline proximity, scheduled time vs current time, task dependencies.
4. If nothing is HIGH/URGENT, pick the next best TODO task.

Respond in this format:
🎯 Focus on: [task name]
⏱ Suggested duration: [X minutes]
💡 Why: [one sentence reason]

Then list up to 3 other pending tasks as "Up next:" so the user knows what follows.
If all tasks are done, congratulate the user warmly and suggest they take a break.`;
}