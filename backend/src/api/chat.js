/**
 * chat.js — SSE Streaming Chat Endpoint
 * =======================================
 * Agentic Concepts #1 (Tool Use) + #2 (MCP) + #3 (Streaming SSE)
 *                  + #4 (Multi-Agent Orchestration) + #5 (Short-term Memory)
 *                  + #6 (Long-term Memory) + #7 (Prompt Caching) + #8 (RAG)
 *                  + #9 (Skills) + #11 (Slash Commands)
 *
 * DAY 5 CHANGES:
 * ──────────────
 * Added: sessionId from request body → drives short-term memory
 * Added: loadMemoryAsSystemContext(userId) → user preferences injected into system prompt
 * Added: buildCachedSystemPrompt() → system prompt now uses cache_control blocks
 * Added: buildTaskSummary(tasks) → current tasks included in cached system prompt
 * Added: setHistory() after orchestrator completes → saves full agentic loop history
 * Added: GET /api/memory + POST /api/memory endpoints for preference management
 * Added: POST /api/memory/seed for dev convenience (seed default prefs)
 *
 * DAY 6 CHANGES:
 * ──────────────
 * Added: userId passed to runOrchestrator() → enables RAG search scoped to user
 *
 * DAY 7 CHANGES:
 * ──────────────
 * Added: userPrefs extracted from userContext string → passed to resolveSlashCommand()
 *        Skill-backed commands (/plan, /focus) now receive live user context
 *        so the assembled prompt is personalised to THIS user's work hours,
 *        focus preference, and name — not hardcoded defaults.
 * Added: POST /api/dev-loop → triggers devLoopAgent (Concept #12: Agentic Dev Loop)
 *
 * WHAT CHANGED ARCHITECTURALLY (Day 7 — Skills):
 * ────────────────────────────────────────────────
 * Before Day 7:
 *   resolveSlashCommand(message) → returns static string prompt
 *
 * After Day 7:
 *   resolveSlashCommand(message, userPrefs) → /plan and /focus call skill
 *   functions that produce dynamic, context-aware prompts.
 *   userPrefs is parsed from the already-loaded userContext string —
 *   no extra DB call needed.
 *
 * WHAT CHANGED ARCHITECTURALLY (Day 6):
 * ──────────────────────────────────────
 * Before Day 6:
 *   chat.js → runOrchestrator({ messages, systemPrompt, useCache, ... })
 *   Orchestrator had no way to scope vector search to the right user.
 *
 * After Day 6:
 *   chat.js → runOrchestrator({ messages, systemPrompt, useCache, userId, ... })
 *   Orchestrator uses userId to call searchSimilarTasks(query, userId)
 *   so RAG results are always scoped to THIS user's completed task history.
 *
 * WHAT CHANGED ARCHITECTURALLY (Day 5):
 * ──────────────────────────────────────
 * Before Day 5:
 *   chat.js → runOrchestrator(messages from request body)
 *   Every call: Claude has no memory of previous turns unless frontend sends history
 *   System prompt: plain string, re-processed every call
 *
 * After Day 5:
 *   chat.js → loads short-term history from shortTerm.js (server owns the history)
 *           → loads user preferences from DB via longTerm.js
 *           → builds cached system prompt via promptCache.js
 *           → runOrchestrator(history + cached system)
 *           → saves updated history back to shortTerm.js
 *
 * Frontend no longer needs to send `history` in the request body.
 * It only sends: { message, sessionId, userId }
 * The server is now the source of truth for conversation state.
 *
 * NEW ENDPOINTS (Day 7):
 *   POST /api/dev-loop  → trigger agentic dev loop (read TASKS.md → approve → commit)
 */

import express from 'express';
import { PrismaClient } from '@prisma/client';
import { runOrchestrator } from '../agents/orchestrator.js';
import { resolveSlashCommand } from '../slash/slashRegistry.js';
import { getHistory, appendMessage, setHistory, clearHistory, getSessionCount } from '../memory/shortTerm.js';
import { loadMemoryAsSystemContext, saveMemoryBulk, seedDefaultMemory, loadMemory } from '../memory/longTerm.js';
import { buildCachedSystemPrompt, buildTaskSummary } from '../llm/promptCache.js';
import { runDevLoop } from '../agents/devLoopAgent.js';  // DAY 7: Concept #12

const router = express.Router();
const prisma = new PrismaClient();

// ─── POST /api/chat ───────────────────────────────────────────────────────────
router.post('/chat', async (req, res) => {
  // DAY 5: sessionId is now required. Frontend generates a UUID on mount and
  // keeps it for the lifetime of the browser tab.
  // userId is the logged-in user (for long-term memory lookup + DAY 6 RAG search).
  const { message, sessionId, userId } = req.body;

  if (!message?.trim()) return res.status(400).json({ error: 'Message is required.' });
  if (!sessionId)        return res.status(400).json({ error: 'sessionId is required.' });

  // ── SSE headers ───────────────────────────────────────────────────────────
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const send = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`);

  try {
    // ── DAY 5: Load short-term history (server owns this now) ─────────────
    // getHistory returns [] for new sessions — safe on first message
    const history = getHistory(sessionId);

    // ── DAY 5: Load long-term user context (DB preferences) ───────────────
    // Returns formatted string like "## User Context\n- Name: Razib\n..."
    // Empty string if user has no preferences yet — handled gracefully
    const userContext = userId ? await loadMemoryAsSystemContext(userId) : '';
    console.log('[debug] userContext:', userContext);

    // ── DAY 7: Extract userPrefs from userContext for skill-backed commands ─
    // Parses the formatted string produced by loadMemoryAsSystemContext().
    // Example line: "- Work hours: 09:00 – 18:00"
    // These are passed to resolveSlashCommand() so /plan and /focus skills
    // can produce personalised prompts without an extra DB call.
    const userPrefs = {
      workHoursStart: userContext.match(/- Work hours: (\S+)/)?.[1]?.trim(),
      workHoursEnd:   userContext.match(/- Work hours: \S+ – (\S+)/)?.[1]?.trim(),
      focusTime:      userContext.match(/- Focus time preference: ([^\n]+)/)?.[1]?.trim(),
      userName:       userContext.match(/- Name: ([^\n]+)/)?.[1]?.trim(),
    };
    console.log('[debug] userPrefs for skills:', userPrefs);

    // ── Slash command detection ────────────────────────────────────────────
    // DAY 7: userPrefs passed so skill-backed commands get live context.
    // resolveSlashCommand() calls planMyDay(userPrefs) or focusMode(userPrefs)
    // when the matched command's prompt is a function, otherwise returns
    // the static string as before.
    const resolved = resolveSlashCommand(message, userPrefs);
    const resolvedMessage = resolved ? resolved.prompt : message;
    if (resolved) send({ type: 'slash_command', command: resolved.trigger });

    // ── DAY 5: Load current tasks for system prompt ────────────────────────
    const tasks = userId
        ? await prisma.task.findMany({
          where:    { userId },
          include:  { area: true },
          orderBy:  { createdAt: 'desc' },
          take: 50,
        })
        : [];

    const taskSummary = buildTaskSummary(tasks);

    // ── DAY 5: Build cached system prompt ─────────────────────────────────
    // Returns array of Anthropic content blocks with cache_control markers.
    const systemPrompt = buildCachedSystemPrompt({ userContext, taskSummary });
    console.log('[debug] systemPrompt blocks:', systemPrompt.length);

    // ── Append new user message to history ────────────────────────────────
    appendMessage(sessionId, { role: 'user', content: resolvedMessage });
    const messages = getHistory(sessionId);

    // ── Run the orchestrator ───────────────────────────────────────────────
    const { tasksModified, finalHistory } = await runOrchestrator({
      messages,
      systemPrompt,   // DAY 5: pre-built cached prompt blocks
      useCache: true, // DAY 5: tells llmClient to use cache_control mode
      userId,         // DAY 6: enables RAG search scoped to this user

      onChunk:      (text)  => send({ type: 'chunk', text }),
      onToolUse:    ({ name }) => send({ type: 'tool_start', tool: name }),
      onAgentEvent: (event) => {
        send(event);
        console.log(`[chat] Agent event: ${JSON.stringify(event)}`);
      },
    });

    // ── DAY 5: Save updated history back to short-term store ───────────────
    if (finalHistory) {
      setHistory(sessionId, finalHistory);
    }

    if (tasksModified) send({ type: 'tasks_updated' });
    send({ type: 'done' });

  } catch (err) {
    console.error('[chat] Error:', err);
    send({ type: 'error', message: err.message || 'Something went wrong.' });
  } finally {
    res.end();
  }
});

// ─── POST /api/dev-loop ───────────────────────────────────────────────────────
// DAY 7: Concept #12 — Agentic Dev Loop
//
// Triggers the dev loop agent which:
//   1. Reads TASKS.md and picks the next [ ] item
//   2. Streams SSE events back to the frontend
//   3. Sends awaiting_manual_verify when ready for human approval
//   4. On approval (POST /api/dev-loop/approve), commits via Git MCP
//
// This endpoint uses SSE — same pattern as /api/chat.
// Frontend opens this stream when user clicks "Run Dev Loop" button.
router.post('/dev-loop', async (req, res) => {
  const { userId } = req.body;

  // ── SSE headers ───────────────────────────────────────────────────────────
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const send = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`);

  try {
    await runDevLoop({
      userId,
      onEvent: (event) => {
        send(event);
        console.log(`[dev-loop] ${JSON.stringify(event)}`);
      },
    });
    send({ type: 'done' });
  } catch (err) {
    console.error('[dev-loop] Error:', err);
    send({ type: 'error', message: err.message || 'Dev loop failed.' });
  } finally {
    res.end();
  }
});

// ─── POST /api/dev-loop/approve ───────────────────────────────────────────────
// DAY 7: Called by the frontend when user clicks "Approve" in the UI.
// Signals the dev loop agent to proceed with the Git commit.
// The agent stores pending commit state in devLoopAgent.js (module-level Map).
router.post('/dev-loop/approve', async (req, res) => {
  try {
    const { taskId } = req.body;
    const { approveTask } = await import('../agents/devLoopAgent.js');
    const result = await approveTask(taskId);
    res.json({ success: true, result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── POST /api/dev-loop/reject ────────────────────────────────────────────────
// DAY 7: Called by the frontend when user clicks "Reject" in the UI.
// Marks the task as skipped in TASKS.md without committing.
router.post('/dev-loop/reject', async (req, res) => {
  try {
    const { taskId } = req.body;
    const { rejectTask } = await import('../agents/devLoopAgent.js');
    const result = await rejectTask(taskId);
    res.json({ success: true, result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── GET /api/memory/:userId ──────────────────────────────────────────────────
router.get('/memory/:userId', async (req, res) => {
  try {
    const memory = await loadMemory(req.params.userId);
    res.json({ memory });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── POST /api/memory/:userId ─────────────────────────────────────────────────
router.post('/memory/:userId', async (req, res) => {
  try {
    await saveMemoryBulk(req.params.userId, req.body);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── POST /api/memory/:userId/seed ────────────────────────────────────────────
router.post('/memory/:userId/seed', async (req, res) => {
  try {
    const { displayName } = req.body;
    await seedDefaultMemory(req.params.userId, displayName || 'User');
    const memory = await loadMemory(req.params.userId);
    res.json({ success: true, memory });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── DELETE /api/memory/session/:sessionId ────────────────────────────────────
router.delete('/memory/session/:sessionId', (req, res) => {
  clearHistory(req.params.sessionId);
  res.json({ success: true });
});

// ─── GET /api/memory/sessions/count ──────────────────────────────────────────
router.get('/memory/sessions/count', (_req, res) => {
  res.json({ count: getSessionCount() });
});

// ─── GET /api/audit ───────────────────────────────────────────────────────────
router.get('/audit', async (_req, res) => {
  const { getAuditLog } = await import('../tools/toolHooks.js');
  res.json({ log: getAuditLog() });
});

export default router;