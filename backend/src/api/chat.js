/**
 * chat.js — SSE Streaming Chat Endpoint
 * =======================================
 * Agentic Concepts #1 (Tool Use) + #2 (MCP) + #3 (Streaming SSE)
 *                  + #4 (Multi-Agent Orchestration) + #11 (Slash Commands)
 *
 * DAY 4 CHANGES:
 * - Removed: direct runAgenticLoop() call
 * - Removed: direct TASK_TOOLS import (orchestrator owns tool routing now)
 * - Added: runOrchestrator() from orchestrator.js
 * - Added: onAgentEvent callback → new SSE event type "agent_*" for frontend
 *
 * WHAT CHANGED ARCHITECTURALLY:
 * ──────────────────────────────
 * Before Day 4:
 *   chat.js → runAgenticLoop() directly
 *
 * After Day 4:
 *   chat.js → runOrchestrator() → classifies intent
 *                               → schedulerAgent (if needed)
 *                               → priorityAgent (if needed)
 *                               → synthesis LLM call
 *                               → streams result back here
 *
 * chat.js still owns ONLY:
 *   1. SSE connection setup
 *   2. Slash command detection
 *   3. Calling runOrchestrator()
 *   4. Forwarding ALL SSE events (including new agent_* events)
 *   5. Telling frontend to refresh when tasks change
 *
 * NEW SSE EVENTS (Day 4):
 *   data: {"type":"agent_intent","intent":"scheduling|priority|both|simple"}
 *   data: {"type":"agent_start","agents":["scheduler","priority"]}
 *   data: {"type":"agent_complete"}
 *
 * These let the frontend show "🤖 Consulting scheduler..." while agents run.
 */

import express from 'express';
import { runOrchestrator } from '../agents/orchestrator.js';
import { resolveSlashCommand } from '../slash/slashRegistry.js';

const router = express.Router();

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
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const send = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`);

  try {
    // ── Slash command detection ────────────────────────────────────────────
    const resolved = resolveSlashCommand(message);
    const resolvedMessage = resolved ? resolved.prompt : message;

    if (resolved) {
      console.log(`[chat] Slash command detected: ${resolved.trigger}`);
      send({ type: 'slash_command', command: resolved.trigger });
    }

    // Build message history
    const messages = [
      ...history,
      { role: 'user', content: resolvedMessage },
    ];

    // ── Run the orchestrator ───────────────────────────────────────────────
    // The orchestrator replaces the direct runAgenticLoop call.
    // It decides whether to invoke specialist agents or handle directly.
    //
    // Three new callbacks compared to Day 3:
    //
    //   onChunk      — same as before, streams text chunks to browser
    //   onToolUse    — same as before, notifies browser of tool calls
    //   onAgentEvent — NEW: tells browser about orchestration activity
    //
    // onAgentEvent fires events like:
    //   { type: 'agent_intent', intent: 'both' }
    //   { type: 'agent_start', agents: ['scheduler', 'priority'] }
    //   { type: 'agent_complete' }
    //
    // The frontend can use these to show a "thinking" indicator while
    // agents are running (before streaming begins).
    const tasksWereModified = await runOrchestrator({
      messages,

      onChunk: (text) => send({ type: 'chunk', text }),

      onToolUse: ({ name }) => send({ type: 'tool_start', tool: name }),

      // Forward agent lifecycle events to frontend
      onAgentEvent: (event) => {
        send(event);
        // Also log for learning/debugging — you can watch orchestration in terminal
        console.log(`[chat] Agent event: ${JSON.stringify(event)}`);
      },
    });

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
router.get('/audit', async (_req, res) => {
  const { getAuditLog } = await import('../tools/toolHooks.js');
  res.json({ log: getAuditLog() });
});

export default router;
