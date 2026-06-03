/**
 * schedulerAgent.js — Time-Blocking Specialist Agent
 * ====================================================
 * Agentic Concept #4: MULTI-AGENT ORCHESTRATION — worker agent
 *
 * This is a SPECIALIST agent. It knows one thing deeply:
 * how to arrange tasks into a time-blocked schedule.
 *
 * KEY INSIGHT — Why a separate agent instead of just a prompt?
 * ─────────────────────────────────────────────────────────────
 * Each agent = its own LLM call with:
 *   - Its own system prompt (tight, focused context)
 *   - Its own tools (only what it needs)
 *   - Its own message history (only what's relevant)
 *   - Its own token budget
 *
 * A focused system prompt → better results + lower cost.
 * The orchestrator doesn't need to know HOW to schedule —
 * it just needs to know THAT scheduling is needed, then delegates here.
 *
 * WHAT THIS AGENT DOES:
 *   Input:  list of tasks + constraints (work hours, break time, etc.)
 *   Output: an ordered schedule with time blocks assigned
 *
 * TOOLS AVAILABLE:
 *   - get_tasks: to fetch current tasks if needed
 *   - reschedule_task: to actually move tasks on the timeline
 *
 * NOTE: This agent does NOT stream — it returns a structured result
 * that the orchestrator merges into the final streaming response.
 */

import { runAgenticLoop } from '../llm/llmClient.js';
import { TASK_TOOLS } from '../tools/taskTools.js';

// ─── Scheduler-specific system prompt ────────────────────────────────────────
// Deliberately narrow. This agent doesn't know about priority sorting,
// user preferences (Day 5), or RAG (Day 6). It only knows scheduling.
const SCHEDULER_SYSTEM_PROMPT = `You are a time-blocking specialist. Your ONLY job is to arrange tasks into an efficient daily schedule.

SCHEDULING RULES:
- Work hours: 9:00 AM – 6:00 PM (unless user specifies otherwise)
- Deep work blocks: 90–120 min, mornings preferred
- Short tasks (< 30 min): batch together, afternoons
- Mandatory buffer: 15 min between tasks (no back-to-back blocks)
- Lunch: protect 12:00–1:00 PM (do not schedule tasks here)
- Never schedule more than 6 hours of focused work in one day

YOUR OUTPUT FORMAT:
Return a JSON object (no markdown, no explanation) in this exact shape:
{
  "schedule": [
    {
      "taskId": "...",
      "title": "...",
      "suggestedStart": "HH:MM",
      "suggestedEnd": "HH:MM",
      "reasoning": "one-line reason"
    }
  ],
  "warnings": ["optional: any conflicts or overloads detected"],
  "totalFocusHours": 4.5
}

IMPORTANT: Return ONLY the JSON object. No preamble. No explanation outside the JSON.

Today's date: ${new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}`;

// ─── Tools available to the scheduler ────────────────────────────────────────
// Scheduler only needs read + reschedule. It cannot create or delete.
const SCHEDULER_TOOLS = TASK_TOOLS.filter(t =>
  ['get_tasks', 'reschedule_task'].includes(t.name)
);

/**
 * runSchedulerAgent
 * ─────────────────
 * Called by the orchestrator when scheduling decisions are needed.
 *
 * @param {Object} params
 * @param {string} params.userMessage   - The original user request
 * @param {Array}  params.tasks         - Tasks the orchestrator already fetched
 *                                        (avoids redundant DB call)
 * @param {Object} params.constraints   - Optional: { workStart, workEnd, breakDuration }
 * @returns {Object} { schedule, warnings, totalFocusHours, raw }
 */
export async function runSchedulerAgent({ userMessage, tasks = [], constraints = {} }) {
  console.log(`[schedulerAgent] Starting with ${tasks.length} tasks`);

  // Build the message we send to this agent.
  // We pass task data directly — this agent has its OWN context,
  // it does NOT share the orchestrator's conversation history.
  const taskSummary = tasks.length > 0
    ? tasks.map(t =>
        `- ID: ${t.id} | "${t.title}" | ${t.durationMin ?? '?'} min | Priority: ${t.priority} | Status: ${t.status}`
      ).join('\n')
    : 'No tasks provided — call get_tasks to fetch them.';

  const agentMessage = `
User request: "${userMessage}"

Current tasks:
${taskSummary}

Constraints: ${JSON.stringify(constraints)}

Please produce an optimized time-block schedule for today.
Return ONLY the JSON object as specified in your instructions.
`.trim();

  let rawResult = '';

  // Each agent call goes through llmClient — never Anthropic SDK directly.
  // This agent does NOT stream (no onChunk callback).
  // It just runs to completion and returns structured data.
  await runAgenticLoop({
    messages: [{ role: 'user', content: agentMessage }],
    system: SCHEDULER_SYSTEM_PROMPT,
    tools: SCHEDULER_TOOLS,
    onChunk: (text) => { rawResult += text; },
    onToolUse: ({ name }) => {
      console.log(`[schedulerAgent] Tool called: ${name}`);
    },
  });

  // Parse the JSON response
  try {
    // Strip potential markdown fences if the model wraps anyway
    const cleaned = rawResult.replace(/```json|```/g, '').trim();
    const parsed = JSON.parse(cleaned);
    console.log(`[schedulerAgent] Done — ${parsed.schedule?.length ?? 0} slots produced`);
    return { ...parsed, raw: rawResult };
  } catch (e) {
    console.error('[schedulerAgent] Failed to parse JSON response:', rawResult);
    // Return a graceful fallback so orchestrator can still respond
    return {
      schedule: [],
      warnings: ['Scheduler could not produce a structured result.'],
      totalFocusHours: 0,
      raw: rawResult,
    };
  }
}
