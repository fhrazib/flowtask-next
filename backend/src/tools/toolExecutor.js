/**
 * toolExecutor.js — Tool Implementation (DB calls)
 * ==================================================
 * Agentic Concept #1: TOOL USE — the execution side
 *
 * When Claude decides to call a tool, this is what actually runs.
 * Each function maps 1:1 to a tool definition in taskTools.js
 *
 * Flow:
 *   Claude returns tool_use block
 *     → preHook() validates
 *       → toolExecutor.run() executes (this file)
 *         → postHook() logs
 *           → result sent back to Claude as tool_result
 *
 * DAY 6 CHANGES:
 * ──────────────
 * Added: import embedTask from taskEmbeddings.js
 * Added: embedTask() call in updateTask() when status changes to DONE
 *
 * WHAT CHANGED ARCHITECTURALLY (Day 6):
 * ──────────────────────────────────────
 * Before Day 6:
 *   updateTask() → DB update → return result
 *   Completed tasks exist in DB but are invisible to Claude's planning
 *
 * After Day 6:
 *   updateTask() → DB update → if DONE: embedTask() fire-and-forget → return result
 *   Completed tasks are now embedded as vectors → searchable by semantic similarity
 *   Claude can reference your actual history when planning ("you usually spend 90min on X")
 *
 * WHY FIRE-AND-FORGET (.catch not await)?
 * ─────────────────────────────────────────
 * await embedTask() would make the user WAIT for the Voyage AI API call to complete
 * before getting their "Task marked done!" confirmation. That's ~300-500ms extra latency
 * for a background enrichment that doesn't affect the immediate response.
 *
 * Fire-and-forget (.catch) means:
 *   - User gets instant confirmation ✓
 *   - Embedding happens in background ✓
 *   - If embedding fails, task is still marked DONE ✓ (RAG degrades gracefully)
 *   - If embedding fails, error is logged but NOT thrown ✓
 *
 * This is the correct pattern for non-critical async enrichment.
 * Same pattern used in analytics, audit logging, cache warming.
 */

import { PrismaClient } from '@prisma/client';
import 'dotenv/config';

// DAY 6: Import RAG embed function
// embedTask() is called fire-and-forget when a task is marked DONE
// It converts the task to a vector and stores it in task_embeddings table
import { embedTask } from '../rag/taskEmbeddings.js';

const prisma = new PrismaClient();
const DEFAULT_USER_ID = process.env.DEFAULT_USER_ID || 'user_default';

// ─── Router: maps tool name → handler ────────────────────────────────────────
export async function run(toolName, input) {
  console.log(`[toolExecutor] Running: ${toolName}`);
  switch (toolName) {
    case 'create_task':     return createTask(input);
    case 'get_tasks':       return getTasks(input);
    case 'update_task':     return updateTask(input);
    case 'delete_task':     return deleteTask(input);
    case 'reschedule_task': return rescheduleTask(input);
    default:
      return { success: false, error: `Unknown tool: ${toolName}` };
  }
}

// ─── create_task ─────────────────────────────────────────────────────────────
async function createTask({ title, description, startTime, endTime, durationMin, priority, areaName }) {
  try {
    // Resolve areaId from areaName if provided
    let areaId = null;
    if (areaName) {
      const area = await prisma.area.findFirst({
        where: { name: { contains: areaName, mode: 'insensitive' }, userId: DEFAULT_USER_ID },
      });
      areaId = area?.id ?? null;
    }

    // Compute durationMin from times if not provided
    let duration = durationMin;
    if (!duration && startTime && endTime) {
      duration = Math.round((new Date(endTime) - new Date(startTime)) / 60000);
    }

    const task = await prisma.task.create({
      data: {
        title,
        description: description || null,
        startTime: startTime ? new Date(startTime) : null,
        endTime: endTime ? new Date(endTime) : null,
        durationMin: duration || null,
        priority: priority || 'MEDIUM',
        status: 'TODO',
        userId: DEFAULT_USER_ID,
        areaId,
      },
      include: { area: true },
    });

    return { success: true, task: _formatTask(task), message: `Task "${task.title}" created.` };
  } catch (e) {
    console.error('[toolExecutor] create_task error:', e);
    return { success: false, error: e.message };
  }
}

// ─── get_tasks ────────────────────────────────────────────────────────────────
async function getTasks({ date, status } = {}) {
  try {
    const targetDate = date ? new Date(date) : new Date();
    const dayStart = new Date(targetDate);
    dayStart.setHours(0, 0, 0, 0);
    const dayEnd = new Date(targetDate);
    dayEnd.setHours(23, 59, 59, 999);

    const where = {
      userId: DEFAULT_USER_ID,
      // If no date filter, get all; if date given, filter by startTime range
      ...(date && {
        OR: [
          { startTime: { gte: dayStart, lte: dayEnd } },
          { startTime: null }, // include unscheduled tasks too
        ],
      }),
      ...(status && status !== 'ALL' && { status }),
    };

    const tasks = await prisma.task.findMany({
      where,
      include: { area: true },
      orderBy: [{ startTime: 'asc' }, { createdAt: 'asc' }],
    });

    return {
      success: true,
      tasks: tasks.map(_formatTask),
      count: tasks.length,
      message: `Found ${tasks.length} task(s).`,
    };
  } catch (e) {
    console.error('[toolExecutor] get_tasks error:', e);
    return { success: false, error: e.message };
  }
}

// ─── update_task ──────────────────────────────────────────────────────────────
async function updateTask({ id, title, description, status, priority, startTime, endTime, durationMin }) {
  try {
    const updates = {};
    if (title !== undefined)       updates.title = title;
    if (description !== undefined) updates.description = description;
    if (status !== undefined)      updates.status = status;
    if (priority !== undefined)    updates.priority = priority;
    if (startTime !== undefined)   updates.startTime = new Date(startTime);
    if (endTime !== undefined)     updates.endTime = new Date(endTime);
    if (durationMin !== undefined) updates.durationMin = durationMin;

    // Auto-set completedAt when marking DONE
    if (status === 'DONE') updates.completedAt = new Date();

    const task = await prisma.task.update({
      where: { id },
      data: updates,
      include: { area: true },
    });

    // ── DAY 6: RAG — embed task on completion ─────────────────────────────────
    // When a task is marked DONE, convert it to a vector and store in pgvector.
    // This makes it retrievable by semantic similarity in future /plan calls.
    //
    // PATTERN: fire-and-forget with .catch()
    // Why not await?
    //   → User should not wait for Voyage AI API call (~300-500ms) just to see
    //     "Task marked done!" The embedding is background enrichment, not critical.
    // Why .catch()?
    //   → If we omit .catch(), a failure throws an UnhandledPromiseRejection
    //     which can crash the Node.js process. .catch() handles it gracefully.
    // Result:
    //   → User gets instant response ✓
    //   → Embedding happens asynchronously in background ✓
    //   → Failure is logged but never surfaces to user ✓
    if (status === 'DONE') {
      embedTask(task).catch(err =>
          console.error('[toolExecutor] embedTask FULL ERROR:', err)
      );
    }

    return { success: true, task: _formatTask(task), message: `Task "${task.title}" updated.` };
  } catch (e) {
    console.error('[toolExecutor] update_task error:', e);
    return { success: false, error: e.message };
  }
}

// ─── delete_task ──────────────────────────────────────────────────────────────
async function deleteTask({ id }) {
  try {
    const task = await prisma.task.findUnique({ where: { id } });
    if (!task) return { success: false, error: `Task ${id} not found.` };

    await prisma.task.delete({ where: { id } });
    return { success: true, deletedId: id, message: `Task "${task.title}" deleted.` };
  } catch (e) {
    console.error('[toolExecutor] delete_task error:', e);
    return { success: false, error: e.message };
  }
}

// ─── reschedule_task ──────────────────────────────────────────────────────────
async function rescheduleTask({ id, newStartTime, newEndTime }) {
  try {
    const existing = await prisma.task.findUnique({ where: { id } });
    if (!existing) return { success: false, error: `Task ${id} not found.` };

    // If no new end time, preserve the original duration
    let endTime = newEndTime ? new Date(newEndTime) : null;
    if (!endTime && existing.durationMin) {
      endTime = new Date(new Date(newStartTime).getTime() + existing.durationMin * 60000);
    }

    const duration = endTime
        ? Math.round((endTime - new Date(newStartTime)) / 60000)
        : existing.durationMin;

    const task = await prisma.task.update({
      where: { id },
      data: { startTime: new Date(newStartTime), endTime, durationMin: duration },
      include: { area: true },
    });

    return { success: true, task: _formatTask(task), message: `Task rescheduled to ${newStartTime}.` };
  } catch (e) {
    console.error('[toolExecutor] reschedule_task error:', e);
    return { success: false, error: e.message };
  }
}

// ─── Formatter: DB row → frontend-friendly shape ─────────────────────────────
function _formatTask(task) {
  return {
    id: task.id,
    title: task.title,
    description: task.description,
    status: task.status,
    priority: task.priority,
    startTime: task.startTime?.getTime() ?? null,  // ms timestamp (matches frontend)
    endTime: task.endTime?.getTime() ?? null,
    durationMin: task.durationMin,
    area: task.area ? { name: task.area.name, color: task.area.color } : null,
    completedAt: task.completedAt?.toISOString() ?? null,
    createdAt: task.createdAt.toISOString(),
  };
}

export default { run };
