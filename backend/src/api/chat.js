/**
 * chat.js — SSE Streaming Chat Endpoint
 * =======================================
 * Agentic Concepts #1 (Tool Use) + #3 (Streaming SSE)
 *
 * This is the heart of Day 2. The agentic loop:
 *
 *   1. Receive user message
 *   2. Open SSE connection to browser
 *   3. Call llmClient.stream() → Claude starts streaming text
 *   4. Claude decides to use a tool → stop streaming
 *   5. preHook() → toolExecutor.run() → postHook()
 *   6. Send tool result back to Claude
 *   7. Claude continues streaming (confirms action)
 *   8. Emit 'tasks_updated' event so frontend refreshes Timeline
 *   9. Close SSE connection
 *
 * SSE Format (each line sent to browser):
 *   data: {"type":"chunk","text":"Hello"}
 *   data: {"type":"tool_start","tool":"create_task"}
 *   data: {"type":"tool_result","result":{...}}
 *   data: {"type":"tasks_updated"}
 *   data: {"type":"done"}
 *   data: {"type":"error","message":"..."}
 */

import express from 'express';
import { stream } from '../llm/llmClient.js';
import { TASK_TOOLS } from '../tools/taskTools.js';
import { run as executeTool } from '../tools/toolExecutor.js';
import { postHook, preHook } from '../tools/toolHooks.js';

const router = express.Router();

// ─── System prompt ────────────────────────────────────────────────────────────
// Concept #7 (Prompt Caching): This is what we'll add cache_control to on Day 5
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
- /plan    → call get_tasks for today, then suggest an optimized schedule
- /summarize → call get_tasks and give a brief status summary
- /reschedule [task] [time] → reschedule the named task
- /focus   → list only HIGH/URGENT priority TODO tasks

Today's date: ${new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}`;

// ─── POST /api/chat ───────────────────────────────────────────────────────────
router.post('/chat', async (req, res) => {
  const { message, history = [] } = req.body;

  if (!message?.trim()) {
    return res.status(400).json({ error: 'Message is required.' });
  }

  // ── Set SSE headers ──────────────────────────────────────────────────────
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no'); // Disable nginx buffering
  res.flushHeaders();

  // Helper: send SSE event
  const send = (data) => {
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  try {
    // Build message history (short-term memory — Day 5 will enhance this)
    const messages = [
      ...history,
      { role: 'user', content: message },
    ];

    let tasksWereModified = false;
    let loopCount = 0;
    const MAX_LOOPS = 5; // Safety: prevent infinite tool-call loops

    // ── Agentic Loop ────────────────────────────────────────────────────────
    // Claude may call multiple tools in sequence before finishing.
    // e.g. "add standup at 9am and review at 2pm" → two create_task calls
    while (loopCount < MAX_LOOPS) {
      loopCount++;
      console.log(`\n[chat] Agentic loop iteration ${loopCount}`);

      let toolCallsThisRound = [];
      let textThisRound = '';

      // Call LLM — streams text chunks and collects tool calls
      const result = await stream({
        messages,
        system: SYSTEM_PROMPT,
        tools: TASK_TOOLS,
        cache: false, // Day 5: flip to true
        onChunk: (text) => {
          textThisRound += text;
          send({ type: 'chunk', text });
        },
        onToolUse: (toolCall) => {
          toolCallsThisRound.push(toolCall);
        },
      });

      // If no tool calls → Claude is done, exit loop
      if (result.toolCalls.length === 0) {
        console.log(`[chat] No tool calls — Claude is done.`);
        break;
      }

      // Notify frontend which tools are being called
      send({ type: 'tool_start', tools: result.toolCalls.map(t => t.name) });

      // ── Execute each tool call ───────────────────────────────────────────
      const toolResults = [];

      for (const toolCall of result.toolCalls) {
        const { name, input, id } = toolCall;

        // PRE-HOOK: validate + log
        const hookResult = preHook(name, input);
        if (!hookResult.allowed) {
          // Tool blocked — tell Claude why
          toolResults.push({
            type: 'tool_result',
            tool_use_id: id,
            content: JSON.stringify({ success: false, error: hookResult.reason }),
          });
          send({ type: 'tool_result', tool: name, success: false, reason: hookResult.reason });
          continue;
        }

        // EXECUTE TOOL
        const execResult = await executeTool(name, input);

        // POST-HOOK: audit log + side effects
        postHook(name, input, execResult);

        // Track if any write operations happened (so we tell frontend to refresh)
        if (['create_task', 'update_task', 'delete_task', 'reschedule_task'].includes(name)) {
          tasksWereModified = true;
        }

        // Send tool result to frontend (for UI feedback)
        send({ type: 'tool_result', tool: name, success: execResult.success, data: execResult });

        // Collect for Claude's next message
        toolResults.push({
          type: 'tool_result',
          tool_use_id: id,
          content: JSON.stringify(execResult),
        });
      }

      // ── Feed tool results back to Claude ─────────────────────────────────
      // This is what makes it "agentic" — Claude sees the results and continues
      messages.push({ role: 'assistant', content: result.rawContent || textThisRound });
      messages.push({ role: 'user', content: toolResults });
    }

    // If tasks were created/updated/deleted, tell frontend to refresh Timeline
    if (tasksWereModified) {
      send({ type: 'tasks_updated' });
    } 

    send({ type: 'done' });

  } catch (err) {
    console.error('[chat] Error:', err);
    send({ type: 'error', message: err.message || 'Something went wrong.' });
  } finally {
    res.end();
  }
});

// ─── GET /api/audit — debug endpoint to see hook logs ─────────────────────────
router.get('/audit', async (_req, res) => {
  const { getAuditLog } = await import('../tools/toolHooks.js');
  res.json({ log: getAuditLog() });
});

export default router;