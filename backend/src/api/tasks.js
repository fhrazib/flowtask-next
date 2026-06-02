/**
 * tasks.js — REST API for Tasks
 * ================================
 * Simple REST endpoints the frontend calls directly
 * (separate from the AI chat endpoint)
 *
 * GET /api/tasks?date=YYYY-MM-DD  — fetch tasks for a day (used by taskStore.fetchTasks)
 */

import { PrismaClient } from '@prisma/client';
import 'dotenv/config';
import express from 'express';

const router = express.Router();
const prisma = new PrismaClient();
const DEFAULT_USER_ID = process.env.DEFAULT_USER_ID || 'user_default';

// GET /api/tasks
router.get('/tasks', async (req, res) => {
  try {
    const { date, status } = req.query;

    const targetDate = date ? new Date(date) : new Date();
    const dayStart = new Date(targetDate);
    dayStart.setHours(0, 0, 0, 0);
    const dayEnd = new Date(targetDate);
    dayEnd.setHours(23, 59, 59, 999);

    const tasks = await prisma.task.findMany({
      where: {
        userId: DEFAULT_USER_ID,
        OR: [
          { startTime: { gte: dayStart, lte: dayEnd } },
          { startTime: null },
        ],
        ...(status && status !== 'ALL' && { status }),
      },
      include: { area: true },
      orderBy: [{ startTime: 'asc' }, { createdAt: 'asc' }],
    });

    const formatted = tasks.map(task => ({
      id: task.id,
      title: task.title,
      description: task.description,
      status: task.status,
      priority: task.priority,
      startTime: task.startTime?.getTime() ?? null,
      endTime: task.endTime?.getTime() ?? null,
      durationMin: task.durationMin,
      area: task.area ? { name: task.area.name, color: task.area.color } : null,
      completedAt: task.completedAt?.toISOString() ?? null,
    }));

    res.json({ tasks: formatted, count: formatted.length });
  } catch (err) {
    console.error('[tasks] GET error:', err);
    res.status(500).json({ error: err.message });
  }
});

export default router;