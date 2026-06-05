/**
 * orchestrator.js — Multi-Agent Orchestrator
 * ============================================
 * Agentic Concept #4: MULTI-AGENT ORCHESTRATION — the brain
 *
 * THE ORCHESTRATOR-WORKER PATTERN:
 * ──────────────────────────────────
 * This is the most important pattern in production agentic systems.
 *
 *   User message
 *       ↓
 *   Orchestrator (LLM call #1)
 *   → classifies intent: scheduling? priority? both? simple crud?
 *       ↓                    ↓
 *   SchedulerAgent      PriorityAgent
 *   (LLM call #2)       (LLM call #3 — runs in parallel)
 *       ↓                    ↓
 *   Orchestrator collects results (LLM call #4)
 *   → synthesizes into one coherent response
 *       ↓
 *   SSE stream to user
 *
 * WHY IS THE ROUTER ITSELF AN LLM CALL?
 * ──────────────────────────────────────
 * Keywords like "plan my day" could mean scheduling OR priority OR both.
 * "My demo is at 3pm and I have 5 tasks" needs scheduling.
 * "What should I work on first?" needs priority.
 * "Help me organize today" needs both.
 *
 * An LLM classifier is far more robust than any keyword matcher.
 * This is Option A — the real pattern.
 *
 * INTENT TYPES:
 *   scheduling  → delegate to schedulerAgent only
 *   priority    → delegate to priorityAgent only
 *   both        → run both agents (in parallel via Promise.all)
 *   simple      → skip agents, call runAgenticLoop directly (CRUD)
 *
 * IMPORTANT: Agents run in parallel when both are needed.
 * Promise.all() → scheduling + priority determined simultaneously.
 * This is a key production optimization.
 *
 * OPTIMIZATION: isObviouslySimple() pre-screen
 * ─────────────────────────────────────────────
 * Before hitting the LLM classifier, a cheap regex pre-screen catches
 * obvious CRUD messages (specific time + action verb, no planning language).
 * These skip the classifier entirely → 1 LLM call total, same as Day 3.
 *
 * Call count summary:
 *   Obvious CRUD:   1 call  (pre-screen short-circuits classifier)
 *   Simple (LLM):   2 calls (classifier → loop)
 *   Single agent:   3 calls (classifier → agent → synthesis)
 *   Both agents:    4 calls (classifier → scheduler+priority parallel → synthesis)
 *
 * DAY 5 CHANGES:
 * ──────────────
 * - Added `systemPrompt` param — pre-built cached blocks from promptCache.js
 *   Replaces the hardcoded SIMPLE_SYSTEM_PROMPT on the simple/CRUD path.
 *   Classifier and synthesis paths still use their own focused prompts
 *   (they intentionally don't need user context or task list).
 * - Added `useCache` param — forwarded to runAgenticLoop for Anthropic caching.
 * - Return signature changed:
 *     Before: return tasksWereModified (boolean)
 *     After:  return { tasksModified, finalHistory }
 *   chat.js uses finalHistory to persist the agentic loop history to shortTerm store.
 *
 * DAY 6 CHANGES:
 * ──────────────
 * - Added: import { searchSimilarTasks, formatRagContext } from taskEmbeddings.js
 * - Added: RAG context fetch before agent paths (scheduling, priority, both)
 * - Added: ragContext injected into buildSynthesisContext()
 * - Added: ragContext injected into SYNTHESIS_SYSTEM_PROMPT via parameter
 *
 * WHAT CHANGED ARCHITECTURALLY (Day 6):
 * ──────────────────────────────────────
 * Before Day 6:
 *   Orchestrator → agents → synthesis
 *   Claude only knows current tasks. No historical context.
 *   "Plan my day" → generic suggestions with no awareness of your patterns.
 *
 * After Day 6:
 *   Orchestrator → RAG search (vector similarity) → agents → synthesis
 *   Claude now knows: "Last 3 times you did deep work, it took ~90min"
 *   "Plan my day" → duration suggestions grounded in YOUR actual history.
 *
 * RAG only runs on agent paths (scheduling/priority/both).
 * Simple CRUD paths skip RAG — no value in embedding context for "delete task X".
 *
 * WHY INJECT RAG INTO SYNTHESIS NOT AGENTS?
 * ───────────────────────────────────────────
 * The synthesis step is where Claude writes the final human-readable response.
 * That is the right place to inject "based on your history, deep work takes 90min"
 * because the synthesis prompt is the one talking directly to the user.
 * Scheduler/priority agents work with structured task data — they don't need history.
 */

import { runAgenticLoop } from '../llm/llmClient.js';
import { TASK_TOOLS } from '../tools/taskTools.js';
import { run as executeTool } from '../tools/toolExecutor.js';
import { runSchedulerAgent } from './schedulerAgent.js';
import { runPriorityAgent } from './priorityAgent.js';

// DAY 6: Import RAG search functions
// searchSimilarTasks() — finds completed tasks semantically similar to query
// formatRagContext()   — formats results into a prompt-ready string
import { searchSimilarTasks, formatRagContext } from '../rag/taskEmbeddings.js';

// ─── Intent classifier prompt ─────────────────────────────────────────────────
// This is the orchestrator's ONLY job — route correctly.
// It does NOT know how to schedule or prioritize. That's the agents' job.
const CLASSIFIER_SYSTEM_PROMPT = `You are an intent classifier for a task management AI assistant.

Classify the user's message into ONE of these intent types:

- "scheduling"  → user wants to arrange tasks in time, plan time blocks, ask about WHEN to do things
- "priority"    → user wants to know WHAT to work on first, rank tasks, determine urgency
- "both"        → user wants both scheduling AND priority (e.g. "help me plan my day" = both)
- "simple"      → user wants to create/read/update/delete a specific task (basic CRUD)

EXAMPLES:
"Add a meeting at 3pm tomorrow"          → simple
"What should I work on first?"           → priority
"Block time for deep work this morning"  → scheduling
"Help me plan my day"                    → both
"I have a deadline and 4 tasks, help"    → both
"Delete the standup task"                → simple
"Reschedule my review to 4pm"            → simple
"Which task is most urgent?"             → priority
"Show me my tasks"                       → simple

Return ONLY a JSON object — no explanation, no markdown:
{ "intent": "scheduling|priority|both|simple", "reasoning": "one-line reason" }`;

// ─── Final synthesis prompt ───────────────────────────────────────────────────
// After agents run, this prompt turns structured JSON data into a human reply.
// DAY 6: ragContext is now appended dynamically in buildSynthesisContext()
// so Claude sees historical task patterns when forming its response.
const SYNTHESIS_SYSTEM_PROMPT = `You are FlowTask AI — a smart, concise assistant for managing time-blocked tasks.

You will receive structured data from specialist agents (scheduler and/or priority ranker).
Your job is to synthesize this into a clear, helpful, conversational response to the user.

RULES:
- Be concise. Use bullet points for lists.
- Lead with the most actionable insight.
- If scheduler produced a schedule, show it as a clean time-block list.
- If priority agent ranked tasks, show the top 3 with brief reasoning.
- Always end with one clear "suggested next step".
- Do NOT expose raw JSON or agent internals to the user.
- If task history is provided, use it to suggest realistic durations based on past patterns.
- Reference history naturally: "Based on your history, this usually takes about 90 minutes."

Today: ${new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}`;

// ─── Fallback system prompt for simple CRUD (used when no systemPrompt passed) ─
// DAY 5 NOTE: This is now the FALLBACK only.
// When chat.js passes systemPrompt (cached blocks with user context + task list),
// that is used instead on the simple/CRUD path. This fallback only activates
// if orchestrator is called without a systemPrompt (e.g. direct unit tests).
const SIMPLE_SYSTEM_PROMPT_FALLBACK = `You are FlowTask AI — a smart, concise assistant for managing time-blocked tasks.

You help users create, view, update, delete, and reschedule tasks through natural conversation.

RULES:
- Be concise. No long explanations unless asked.
- Always confirm after tool calls: "Done! Created 'X' at 2pm."
- For ambiguous times, assume today's date.
- When listing tasks, format them cleanly: bullet points with time and priority.
- If you don't know the task ID, call get_tasks first to find it.
- Timezone: assume local time.

Today: ${new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}`;

// ─── Pre-screen: skip classifier for obvious CRUD ────────────────────────────
//
// Catches messages that are unambiguously simple CRUD.
// Requires ALL of:
//   1. A clear action verb (add, create, delete, reschedule, show, mark...)
//   2. A time/day signal OR a specific subject (task name + verb is enough)
//   3. NO planning language that would indicate agents are needed
//
// This is NOT trying to be smart — it only short-circuits when it's obvious.
// When in doubt, it returns false and lets the LLM classifier decide.
//
// Examples that return true (skip classifier):
//   "add deep work at 8:30am tomorrow"
//   "delete the standup task"
//   "reschedule dentist to Monday 5:30pm"
//   "mark the review task as done"
//   "show my tasks"
//
// Examples that return false (go to LLM classifier):
//   "help me plan my day"             ← planning language
//   "what should I work on first?"    ← priority language
//   "I have a deadline, organize me"  ← agent territory
//   "block time for deep work"        ← scheduling language
function isObviouslySimple(message) {
  const msg = message.toLowerCase().trim();

  // These phrases always mean agent territory — bail immediately
  const agentSignals = [
    /\bplan my day\b/,
    /\bprioritize\b/,
    /\bmost urgent\b/,
    /\bwhat should I (work on|do|focus on|tackle)\b/,
    /\bhelp me organize\b/,
    /\bschedule everything\b/,
    /\boptimize my (day|schedule|tasks)\b/,
    /\bblock time\b/,
    /\bdeep work session\b.*\bwhen\b/,
  ];

  if (agentSignals.some(r => r.test(msg))) return false;

  // Clear CRUD action verbs
  const hasActionVerb = /\b(add|create|new task|delete|remove|reschedule|move|update|edit|change|mark|complete|finish|show|list|get|find)\b/.test(msg);

  // Time signals (specific enough to be CRUD, not planning)
  const hasTimeSignal = /\b(\d{1,2}:\d{2}|\d{1,2}(am|pm)|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|next week|today)\b/.test(msg);

  // Even without time, some verbs alone are unambiguous CRUD
  const isUnambiguousCrud = /\b(delete|remove|show me|list|get|find) (the |my |all )?(tasks?|meetings?|appointments?)\b/.test(msg);

  return hasActionVerb && (hasTimeSignal || isUnambiguousCrud);
}

// ─── Main export ──────────────────────────────────────────────────────────────

/**
 * runOrchestrator
 * ───────────────
 * Entry point called by chat.js. Replaces the direct runAgenticLoop call.
 *
 * @param {Object}         params
 * @param {Array}          params.messages       - Conversation history + current message
 * @param {string|Array}   params.systemPrompt   - Day 5: pre-built cached prompt from chat.js
 * @param {boolean}        params.useCache       - Day 5: enable cache_control (Anthropic only)
 * @param {string}         params.userId         - Day 6: needed for RAG user-scoped search
 * @param {Function}       params.onChunk        - SSE callback: streams text to browser
 * @param {Function}       params.onToolUse      - SSE callback: notifies browser of tool calls
 * @param {Function}       params.onAgentEvent   - SSE callback: notifies browser of agent activity
 * @returns {{ tasksModified: boolean, finalHistory: Array }}
 */
export async function runOrchestrator({
                                        messages,
                                        systemPrompt,       // DAY 5: pre-built cached blocks from chat.js (or undefined)
                                        useCache = false,   // DAY 5: enable cache_control forwarding
                                        userId,             // DAY 6: used for RAG search scoped to this user
                                        onChunk,
                                        onToolUse,
                                        onAgentEvent,
                                      }) {
  const userMessage = messages[messages.length - 1]?.content ?? '';
  console.log(`[orchestrator] Received: "${String(userMessage).substring(0, 80)}..."`);

  // Resolve which system prompt to use on the simple/CRUD path.
  // If chat.js provided one (with user context + task list), use it.
  // Otherwise fall back to the hardcoded one (backward compatible).
  const effectiveSimplePrompt = systemPrompt ?? SIMPLE_SYSTEM_PROMPT_FALLBACK;

  // ── PRE-SCREEN: skip classifier for obvious CRUD ───────────────────────────
  // DAY 6 NOTE: RAG is NOT run on simple/CRUD path — no value in
  // fetching task history for "delete task X" or "add meeting at 3pm".
  if (isObviouslySimple(String(userMessage))) {
    console.log('[orchestrator] Pre-screen hit — skipping classifier (obvious CRUD)');
    onAgentEvent?.({ type: 'agent_intent', intent: 'simple', source: 'pre-screen' });

    let tasksModified = false;

    const result = await runAgenticLoop({
      messages,
      systemPrompt: effectiveSimplePrompt,
      useCache,
      tools: TASK_TOOLS,
      onChunk,
      onToolUse: ({ name }) => {
        onToolUse?.({ name });
        if (['create_task', 'update_task', 'delete_task', 'reschedule_task'].includes(name)) {
          tasksModified = true;
        }
      },
    });

    return { tasksModified, finalHistory: result.finalHistory };
  }

  // ── STEP 1: Classify intent (LLM) ─────────────────────────────────────────
  // Classifier uses its own focused prompt — NOT the cached user prompt.
  // It only needs to understand the message intent, not user prefs.
  let intentRaw = '';
  await runAgenticLoop({
    messages:     [{ role: 'user', content: String(userMessage) }],
    systemPrompt: CLASSIFIER_SYSTEM_PROMPT,
    useCache:     false,  // classifier prompt changes daily — don't cache
    tools:        [],
    onChunk:      (text) => { intentRaw += text; },
  });

  let intent = 'simple'; // safe default
  try {
    const cleaned = intentRaw.replace(/```json|```/g, '').trim();
    const parsed  = JSON.parse(cleaned);
    intent = parsed.intent ?? 'simple';
    console.log(`[orchestrator] Intent classified: "${intent}" — ${parsed.reasoning}`);
  } catch (e) {
    console.warn('[orchestrator] Intent parse failed, defaulting to simple:', intentRaw);
  }

  onAgentEvent?.({ type: 'agent_intent', intent, source: 'classifier' });

  // ── STEP 2: Route to agents ────────────────────────────────────────────────

  // SIMPLE PATH: classifier said simple but pre-screen didn't catch it.
  // DAY 6 NOTE: Still no RAG here — same reasoning as pre-screen path above.
  if (intent === 'simple') {
    console.log('[orchestrator] Classifier: simple path — bypassing agents');
    let tasksModified = false;

    const result = await runAgenticLoop({
      messages,
      systemPrompt: effectiveSimplePrompt,
      useCache,
      tools: TASK_TOOLS,
      onChunk,
      onToolUse: ({ name }) => {
        onToolUse?.({ name });
        if (['create_task', 'update_task', 'delete_task', 'reschedule_task'].includes(name)) {
          tasksModified = true;
        }
      },
    });

    return { tasksModified, finalHistory: result.finalHistory };
  }

  // ── AGENT PATHS: scheduling | priority | both ──────────────────────────────
  // From here on, the user wants planning help.
  // This is where RAG adds real value — inject historical task patterns.

  onAgentEvent?.({ type: 'agent_start', agents: intent === 'both' ? ['scheduler', 'priority'] : [intent] });

  // Pre-fetch current tasks so both agents reuse same data
  let tasks = [];
  try {
    const result = await executeTool('get_tasks', {});
    tasks = result.tasks ?? [];
    console.log(`[orchestrator] Pre-fetched ${tasks.length} tasks for agents`);
  } catch (e) {
    console.warn('[orchestrator] Could not pre-fetch tasks:', e.message);
  }

  // ── DAY 6: RAG — fetch similar completed tasks ─────────────────────────────
  // Before running agents, search the vector store for completed tasks
  // semantically similar to the user's current message.
  //
  // WHY HERE (before agents, not inside agents)?
  //   Agents produce structured data (JSON schedules, priority lists).
  //   RAG context is narrative history — it belongs in the synthesis step
  //   where Claude writes the final human response, not in structured planning.
  //
  // WHY await (not fire-and-forget)?
  //   Unlike embedTask(), we NEED these results before synthesis runs.
  //   The context must be in hand before we call Claude for the final response.
  //
  // Safe fallback: searchSimilarTasks() returns [] on any error,
  // formatRagContext([]) returns '' — synthesis runs normally without history.
  let ragContext = '';
  if (userId) {
    try {
      onAgentEvent?.({ type: 'rag_search_start' });
      const similarTasks = await searchSimilarTasks(String(userMessage), userId);
      ragContext = formatRagContext(similarTasks);
      if (ragContext) {
        console.log(`[orchestrator] RAG: injecting ${similarTasks.length} similar tasks into synthesis`);
        onAgentEvent?.({ type: 'rag_search_complete', count: similarTasks.length });
      }
    } catch (e) {
      // RAG failure must never break the planning flow
      console.warn('[orchestrator] RAG search failed, continuing without history:', e.message);
    }
  }

  // ── STEP 3: Run specialist agents ─────────────────────────────────────────
  let schedulerResult = null;
  let priorityResult  = null;

  if (intent === 'scheduling') {
    schedulerResult = await runSchedulerAgent({ userMessage, tasks });
  } else if (intent === 'priority') {
    priorityResult = await runPriorityAgent({ userMessage, tasks });
  } else if (intent === 'both') {
    console.log('[orchestrator] Running scheduler + priority in parallel');
    [schedulerResult, priorityResult] = await Promise.all([
      runSchedulerAgent({ userMessage, tasks }),
      runPriorityAgent({ userMessage, tasks }),
    ]);
  }

  onAgentEvent?.({ type: 'agent_complete' });

  // ── STEP 4: Synthesize results ─────────────────────────────────────────────
  // DAY 6: ragContext is now passed into buildSynthesisContext()
  // It gets appended to the synthesis input so Claude sees:
  //   - What the user asked
  //   - What the agents produced (schedule / priority list)
  //   - What similar tasks looked like historically (RAG)
  // Result: Claude can say "based on your history, deep work usually takes 90min"
  const synthesisContext = buildSynthesisContext({
    userMessage,
    schedulerResult,
    priorityResult,
    taskCount: tasks.length,
    ragContext,           // DAY 6: historical task context from pgvector search
  });

  console.log('[orchestrator] Synthesizing final response');

  const synthesisResult = await runAgenticLoop({
    messages:     [{ role: 'user', content: synthesisContext }],
    systemPrompt: SYNTHESIS_SYSTEM_PROMPT,
    useCache:     false,  // synthesis prompt changes daily — don't cache
    tools:        [],
    onChunk,
  });

  return {
    tasksModified: schedulerResult !== null,
    finalHistory:  synthesisResult.finalHistory,
  };
}

// ─── Helper: build synthesis input ───────────────────────────────────────────
// DAY 6: Added ragContext parameter
// If RAG found similar tasks, their formatted history is appended here.
// If RAG returned nothing (no history yet, or search failed), ragContext is ''
// and the synthesis prompt works exactly as it did before Day 6.
function buildSynthesisContext({ userMessage, schedulerResult, priorityResult, taskCount, ragContext }) {
  const parts = [`User asked: "${userMessage}"\nTotal tasks: ${taskCount}\n`];

  if (schedulerResult) {
    parts.push(`SCHEDULER AGENT RESULT:\n${JSON.stringify(schedulerResult, null, 2)}`);
  }

  if (priorityResult) {
    parts.push(`PRIORITY AGENT RESULT:\n${JSON.stringify(priorityResult, null, 2)}`);
  }

  // DAY 6: Inject RAG context if available
  // This is the moment where past experience meets current planning.
  if (ragContext) {
    parts.push(ragContext);
  }

  parts.push('\nSynthesize the above into a clear, helpful response for the user.');
  return parts.join('\n\n');
}