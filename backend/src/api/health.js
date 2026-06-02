import express from 'express';
import { PrismaClient } from '@prisma/client';

const router = express.Router();
const prisma = new PrismaClient();

router.get('/health', async (_req, res) => {
  let db = 'disconnected';
  try {
    await prisma.$queryRaw`SELECT 1`;
    db = 'connected';
  } catch (e) {
    db = `error: ${e.message}`;
  }

  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    provider: process.env.LLM_PROVIDER || 'anthropic',
    db,
    day: 1,
    concepts_done: [],
    concepts_pending: [
      'tool_use', 'mcp', 'streaming', 'multi_agent',
      'short_term_memory', 'long_term_memory', 'prompt_caching',
      'rag', 'skills', 'hooks', 'slash_commands', 'dev_loop',
    ],
  });
});

export default router;
