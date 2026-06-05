/**
 * chat.js — SSE Streaming Chat Endpoint
 * =======================================
 * Agentic Concepts #1 (Tool Use) + #2 (MCP) + #3 (Streaming SSE)
 *                  + #4 (Multi-Agent Orchestration) + #5 (Short-term Memory)
 *                  + #6 (Long-term Memory) + #7 (Prompt Caching) + #8 (RAG)
 *                  + #11 (Slash Commands)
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
 * This is a minimal change — one new param. All RAG logic lives in
 * orchestrator.js and taskEmbeddings.js, not here.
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
 * NEW ENDPOINTS:
 *   GET  /api/memory/:userId          → load all user preferences
 *   POST /api/memory/:userId          → save/update preferences
 *   POST /api/memory/:userId/seed     → seed defaults (dev/onboarding use)
 *   DELETE /api/memory/session/:id    → clear short-term session
 */

import express from 'express';
import { PrismaClient } from '@prisma/client';
import { runOrchestrator } from '../agents/orchestrator.js';
import { resolveSlashCommand } from '../slash/slashRegistry.js';
import { getHistory, appendMessage, setHistory, clearHistory, getSessionCount } from '../memory/shortTerm.js';
import { loadMemoryAsSystemContext, saveMemoryBulk, seedDefaultMemory, loadMemory } from '../memory/longTerm.js';
import { buildCachedSystemPrompt, buildPlainSystemPrompt, buildTaskSummary } from '../llm/promptCache.js';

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
    // ── Slash command detection ────────────────────────────────────────────
    const resolved = resolveSlashCommand(message);
    const resolvedMessage = resolved ? resolved.prompt : message;
    if (resolved) send({ type: 'slash_command', command: resolved.trigger });

    // ── DAY 5: Load short-term history (server owns this now) ─────────────
    // getHistory returns [] for new sessions — safe on first message
    const history = getHistory(sessionId);

    // ── DAY 5: Load long-term user context (DB preferences) ───────────────
    // Returns formatted string like "## User Context\n- Name: Razib\n..."
    // Empty string if user has no preferences yet — handled gracefully
    const userContext = userId ? await loadMemoryAsSystemContext(userId) : '';
    // TEMPORARY DEBUG
    console.log('[debug] userContext:', userContext);

    // ── DAY 5: Load current tasks for system prompt ────────────────────────
    // Include tasks in system prompt so Claude always knows what exists.
    // This is the block that benefits most from prompt caching — it's large
    // and stable within a conversation turn.
    const tasks = userId
        ? await prisma.task.findMany({
          where: { userId },
          include: { area: true },
          orderBy: { createdAt: 'desc' },
          take: 50, // cap at 50 tasks to avoid huge prompts
        })
        : [];

    const taskSummary = buildTaskSummary(tasks);

    // ── DAY 5: Build cached system prompt ─────────────────────────────────
    // Returns array of Anthropic content blocks with cache_control markers.
    // llmClient reads these when cache=true is passed.
    const systemPrompt = buildCachedSystemPrompt({ userContext, taskSummary });
    console.log('[debug] systemPrompt type:', typeof systemPrompt, Array.isArray(systemPrompt), 'blocks:', systemPrompt.length);

    // ── Append new user message to history ────────────────────────────────
    // We do this BEFORE calling orchestrator so history is complete
    appendMessage(sessionId, { role: 'user', content: resolvedMessage });
    const messages = getHistory(sessionId);

    // ── Run the orchestrator ───────────────────────────────────────────────
    // DAY 5: pass systemPrompt (cached blocks array) + useCache: true
    // DAY 6: pass userId so orchestrator can scope RAG search to this user
    //
    // userId already exists in scope from req.body destructuring above.
    // The orchestrator uses it to call searchSimilarTasks(query, userId)
    // so vector search only returns THIS user's completed task history.
    const { tasksModified, finalHistory } = await runOrchestrator({
      messages,
      systemPrompt,   // DAY 5: pre-built cached prompt blocks
      useCache: true, // DAY 5: tells llmClient to use cache_control mode
      userId,         // DAY 6: enables RAG search scoped to this user

      onChunk: (text) => send({ type: 'chunk', text }),

      onToolUse: ({ name }) => send({ type: 'tool_start', tool: name }),

      onAgentEvent: (event) => {
        send(event);
        console.log(`[chat] Agent event: ${JSON.stringify(event)}`);
      },
    });

    // ── DAY 5: Save updated history back to short-term store ───────────────
    // The agentic loop adds tool_use and tool_result turns to history.
    // We replace the session history with the complete post-loop history
    // so the next turn has full context including intermediate tool calls.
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

// ─── GET /api/memory/:userId ──────────────────────────────────────────────────
// Returns all stored preferences for a user.
// Frontend uses this to populate the Settings panel.
router.get('/memory/:userId', async (req, res) => {
  try {
    const memory = await loadMemory(req.params.userId);
    res.json({ memory });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── POST /api/memory/:userId ─────────────────────────────────────────────────
// Save/update one or more preferences.
// Body: { work_hours_start: "09:00", focus_time: "morning", ... }
router.post('/memory/:userId', async (req, res) => {
  try {
    await saveMemoryBulk(req.params.userId, req.body);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── POST /api/memory/:userId/seed ────────────────────────────────────────────
// Seeds default preferences for a new user.
// Call this on first login or from a setup script.
// Safe to call multiple times — won't overwrite existing values.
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
// Clear short-term memory for a session (user clicks "New Chat").
router.delete('/memory/session/:sessionId', (req, res) => {
  clearHistory(req.params.sessionId);
  res.json({ success: true });
});

// ─── GET /api/memory/sessions/count ──────────────────────────────────────────
// Debug endpoint — how many active sessions in memory.
router.get('/memory/sessions/count', (_req, res) => {
  res.json({ count: getSessionCount() });
});

// ─── GET /api/audit ───────────────────────────────────────────────────────────
router.get('/audit', async (_req, res) => {
  const { getAuditLog } = await import('../tools/toolHooks.js');
  res.json({ log: getAuditLog() });
});

export default router;