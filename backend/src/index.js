/**
 * index.js — Express App Entry Point
 * =====================================
 * Day 2 changes:
 *  - Added /api/chat (SSE streaming + tool use)
 *  - Added /api/audit (debug hook log)
 */

import cors from 'cors';
import 'dotenv/config';
import express from 'express';
import chatRouter from './api/chat.js';
import healthRouter from './api/health.js';
import tasksRouter from './api/tasks.js';


const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors({
  origin: 'http://localhost:3000', // Next.js default
  // SSE requires these headers
  exposedHeaders: ['Content-Type'],
}));
app.use(express.json());

// Request logger
app.use((req, _res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
  next();
});

// Routes
app.use('/api', healthRouter);
app.use('/api', chatRouter);   // POST /api/chat  — SSE streaming
app.use('/api', tasksRouter); 

// 404
app.use((req, res) => res.status(404).json({ error: `Not found: ${req.method} ${req.path}` }));

// Global error handler
app.use((err, _req, res, _next) => {
  console.error('[ERROR]', err);
  res.status(500).json({ error: err.message });
});

app.listen(PORT, () => {
  console.log(`\n  FlowTask Backend → http://localhost:${PORT}`);
  console.log(`  Provider: ${process.env.LLM_PROVIDER || 'anthropic'}`);
  console.log(`  Model:    ${process.env.LLM_MODEL || 'claude-haiku-4-5-20251001'}`);
  console.log(`  Routes:   POST /api/chat | GET /api/health | GET /api/audit\n`);
});

export default app;