/**
 * chat.js — SSE Streaming Chat Endpoint
 * =======================================
 * Agentic Concepts #1 (Tool Use) + #2 (MCP) + #3 (Streaming SSE) + #11 (Slash Commands)
 *
 * DAY 3 CHANGES:
 * - Removed: inline agentic loop (while loop + manual tool execution)
 * - Removed: direct imports of toolExecutor, preHook, postHook
 * - Removed: inline SLASH_COMMANDS object → moved to slashRegistry.js
 * - Added: runAgenticLoop() from llmClient — loop now lives there
 * - Added: resolveSlashCommand() from slashRegistry — commands live there
 *
 * WHY MOVE THE LOOP TO llmClient?
 * ────────────────────────────────
 * The agentic loop is now shared infrastructure. Day 4 agents
 * (orchestrator, schedulerAgent, priorityAgent) all need the same loop.
 * Keeping it in llmClient.js means one implementation, used everywhere.
 *
 * WHY MOVE SLASH COMMANDS TO slashRegistry?
 * ──────────────────────────────────────────
 * One place to add/edit/remove commands. chat.js stays clean.
 * Future: load commands from DB (user-defined slash commands).
 * Future: slash commands can trigger agents directly (Day 4).
 *
 * chat.js is now responsible for ONLY:
 *   1. SSE connection setup
 *   2. Slash command detection → enrich message before sending to LLM
 *   3. Calling runAgenticLoop()
 *   4. Forwarding SSE events to browser
 *   5. Telling frontend to refresh when tasks change
 *
 * SSE Format (each line sent to browser):
 *   data: {"type":"chunk","text":"Hello"}
 *   data: {"type":"tool_start","tool":"create_task"}
 *   data: {"type":"tool_result","result":{...}}
 *   data: {"type":"slash_command","command":"/plan"}
 *   data: {"type":"tasks_updated"}
 *   data: {"type":"done"}
 *   data: {"type":"error","message":"..."}
 */

import express from 'express';
import { runAgenticLoop } from '../llm/llmClient.js';
import { TASK_TOOLS } from '../tools/taskTools.js';
import { resolveSlashCommand } from '../slash/slashRegistry.js';

const router = express.Router();

// ─── System prompt ────────────────────────────────────────────────────────────
// Concept #7 (Prompt Caching): cache_control will be added on Day 5.
// We also tell Claude about slash commands here so it understands
// the intent even if the user types them mid-conversation naturally.
const SYSTEM_PROMPT = `You are FlowTask AI — a smart, concise assistant for managing time-blocked tasks.

You help users create, view, update, delete, and reschedule tasks through natural conversation.

RULES:
- Be concise. No long explanations unless asked.
- Always confirm after tool calls: "Done! Created 'X' at 2pm."
- For ambiguous times, assume today's date.
- When listing tasks, format them cleanly: bullet points with time and priority.
- If you don't know the task ID, call get_tasks first to find it.
- Timezone: assume local time (no UTC conversion unless user specifies).

SLASH COMMANDS (detect and handle these):
- /plan       → call get_tasks for today, then suggest an optimized schedule
- /summarize  → call get_tasks and give a brief status summary
- /reschedule [task] [time] → reschedule the named task
- /focus      → list only HIGH/URGENT priority TODO tasks

Today's date: ${new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}`;

// ─── POST /api/chat ───────────────────────────────────────────────────────────
router.post('/chat', async (req, res) => {
  const { message, history = [] } = req.body;

  if (!message?.trim()) {
    return res.status(400).json({ error: 'Message is required.' });
  }

  // ── SSE headers ───────────────────────────────────────────────────────────
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no'); // Disable nginx buffering
  res.flushHeaders();

  const send = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`);

  try {
    // ── Slash command detection ────────────────────────────────────────────
    // resolveSlashCommand() checks if message starts with a known command.
    // If yes → returns { trigger: '/plan', prompt: 'enriched instruction...' }
    // If no  → returns null → we use the original message as-is
    //
    // Example:
    //   user types:  "/plan"
    //   Claude sees: "The user wants to plan their day. First call get_tasks..."
    //
    // The enriched prompt is what makes slash commands powerful — Claude gets
    // a full detailed instruction instead of just two characters.
    const resolved = resolveSlashCommand(message);
    const resolvedMessage = resolved ? resolved.prompt : message;

    if (resolved) {
      console.log(`[chat] Slash command detected: ${resolved.trigger}`);
      // Tell frontend a slash command fired — UI can show a badge/indicator
      send({ type: 'slash_command', command: resolved.trigger });
    }

    // Build message history (short-term memory — Day 5 will enhance this)
    const messages = [
      ...history,
      { role: 'user', content: resolvedMessage },
    ];

    // ── Run the agentic loop ───────────────────────────────────────────────
    // All tool-call logic lives in llmClient.runAgenticLoop().
    // We pass callbacks so SSE events still flow to the browser in real time.
    //
    // THE LOOP (lives in llmClient.js now):
    //   1. Call LLM with tools
    //   2. If Claude returns tool_use → executeTool() → feed result back → repeat
    //   3. If Claude returns end_turn → exit loop, return final text
    let tasksWereModified = false;

    await runAgenticLoop({
      messages,
      system: SYSTEM_PROMPT,
      tools: TASK_TOOLS,

      // Stream text chunks to browser word by word
      onChunk: (text) => send({ type: 'chunk', text }),

      // Notify browser when a tool is being called
      // Also track write operations so we know to refresh the Timeline
      onToolUse: ({ name }) => {
        send({ type: 'tool_start', tool: name });

        if (['create_task', 'update_task', 'delete_task', 'reschedule_task'].includes(name)) {
          tasksWereModified = true;
        }
      },
    });

    // If any tasks were created/updated/deleted, tell frontend to refresh Timeline
    if (tasksWereModified) send({ type: 'tasks_updated' });

    send({ type: 'done' });

  } catch (err) {
    console.error('[chat] Error:', err);
    send({ type: 'error', message: err.message || 'Something went wrong.' });
  } finally {
    res.end();
  }
});

// ─── GET /api/audit ───────────────────────────────────────────────────────────
// Debug endpoint — shows the in-memory hook audit log
// Useful to verify hooks are firing correctly during development
// Hit: GET http://localhost:3001/api/audit
router.get('/audit', async (_req, res) => {
  const { getAuditLog } = await import('../tools/toolHooks.js');
  res.json({ log: getAuditLog() });
});

export default router;