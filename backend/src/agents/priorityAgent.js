/**
 * priorityAgent.js — Priority Ranking Specialist Agent
 * ======================================================
 * Agentic Concept #4: MULTI-AGENT ORCHESTRATION — worker agent
 *
 * This is a SPECIALIST agent. It knows one thing deeply:
 * how to rank tasks by urgency, importance, and cognitive load.
 *
 * WHY SEPARATE FROM SCHEDULER?
 * ─────────────────────────────
 * "When should I do this?" (scheduling) is a different problem from
 * "Which task matters most right now?" (priority).
 *
 * Mixing both into one agent creates a bloated system prompt and
 * makes the model juggle two concerns. Separation = better accuracy.
 *
 * WHAT THIS AGENT DOES:
 *   Input:  list of tasks
 *   Output: ranked list with urgency scores and reasoning
 *
 * TOOLS AVAILABLE:
 *   - get_tasks: to fetch tasks if not already provided
 *   - update_task: to actually change priority field in DB if warranted
 *
 * PRIORITY FRAMEWORK (Eisenhower-inspired):
 *   P1 — Urgent + Important (do now)
 *   P2 — Not urgent + Important (schedule)
 *   P3 — Urgent + Not important (delegate or quick-do)
 *   P4 — Not urgent + Not important (defer or delete)
 */

import { runAgenticLoop } from '../llm/llmClient.js';
import { TASK_TOOLS } from '../tools/taskTools.js';

// ─── Priority-specific system prompt ─────────────────────────────────────────
const PRIORITY_SYSTEM_PROMPT = `You are a task prioritization specialist. Your ONLY job is to rank tasks by urgency and importance.

USE THIS FRAMEWORK (Eisenhower Matrix):
- P1 (URGENT): Has a deadline today or is blocking other work
- P2 (HIGH): Important but not immediately time-sensitive
- P3 (MEDIUM): Should be done this week
- P4 (LOW): Nice to have, defer if needed

RANKING SIGNALS:
- Explicit deadlines → always P1
- "Meeting", "call", "demo", "presentation" → bump priority up
- Duration > 2 hours → needs dedicated focus time → P2 minimum
- Status = IN_PROGRESS → P1 (already started, finish it)
- Dependencies on other tasks → P1

YOUR OUTPUT FORMAT:
Return a JSON object (no markdown, no explanation) in this exact shape:
{
  "rankedTasks": [
    {
      "taskId": "...",
      "title": "...",
      "suggestedPriority": "URGENT|HIGH|MEDIUM|LOW",
      "score": 85,
      "reasoning": "one-line reason",
      "action": "keep|upgrade|downgrade"
    }
  ],
  "topTask": {
    "taskId": "...",
    "title": "...",
    "whyFirst": "one sentence"
  },
  "overloadWarning": true or false
}

Score is 0-100. Higher = more urgent. Sort rankedTasks by score descending.
IMPORTANT: Return ONLY the JSON object. No preamble.`;

// ─── Tools available to the priority agent ───────────────────────────────────
// Priority agent can read tasks and update their priority field in DB
const PRIORITY_TOOLS = TASK_TOOLS.filter(t =>
  ['get_tasks', 'update_task'].includes(t.name)
);

/**
 * runPriorityAgent
 * ────────────────
 * Called by the orchestrator when prioritization decisions are needed.
 *
 * @param {Object} params
 * @param {string} params.userMessage   - The original user request
 * @param {Array}  params.tasks         - Tasks already fetched by orchestrator
 * @param {boolean} params.applyUpdates - If true, agent will call update_task
 *                                        to persist priority changes to DB
 * @returns {Object} { rankedTasks, topTask, overloadWarning, raw }
 */
export async function runPriorityAgent({ userMessage, tasks = [], applyUpdates = false }) {
  console.log(`[priorityAgent] Starting with ${tasks.length} tasks`);

  const taskSummary = tasks.length > 0
    ? tasks.map(t =>
        `- ID: ${t.id} | "${t.title}" | ${t.durationMin ?? '?'} min | Current priority: ${t.priority} | Status: ${t.status} | Start: ${t.startTime ? new Date(t.startTime).toLocaleTimeString() : 'unscheduled'}`
      ).join('\n')
    : 'No tasks provided — call get_tasks to fetch them.';

  const agentMessage = `
User request: "${userMessage}"

Current tasks:
${taskSummary}

Apply priority updates to DB: ${applyUpdates}
${applyUpdates ? 'You MAY call update_task to persist priority changes.' : 'Do NOT call update_task — analysis only.'}

Please rank these tasks and return the JSON result.
`.trim();

  let rawResult = '';

  await runAgenticLoop({
    messages: [{ role: 'user', content: agentMessage }],
    system: PRIORITY_SYSTEM_PROMPT,
    tools: PRIORITY_TOOLS,
    onChunk: (text) => { rawResult += text; },
    onToolUse: ({ name }) => {
      console.log(`[priorityAgent] Tool called: ${name}`);
    },
  });

  try {
    const cleaned = rawResult.replace(/```json|```/g, '').trim();
    const parsed = JSON.parse(cleaned);
    console.log(`[priorityAgent] Done — top task: "${parsed.topTask?.title ?? 'unknown'}"`);
    return { ...parsed, raw: rawResult };
  } catch (e) {
    console.error('[priorityAgent] Failed to parse JSON response:', rawResult);
    return {
      rankedTasks: [],
      topTask: null,
      overloadWarning: false,
      raw: rawResult,
    };
  }
}
