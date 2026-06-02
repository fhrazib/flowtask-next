'use client';

/**
 * DashboardClient.jsx — Interactive Dashboard Shell
 * ===================================================
 * Day 2 changes:
 *  - CURRENT_DAY updated to 2
 *  - IMPLEMENTED updated to include tool_use, streaming, hooks
 *  - Added onTasksUpdated handler → fetchTasks() → Timeline re-renders
 *  - Added useEffect to fetch real tasks on mount
 *  - Added isLoading indicator
 */

import { useEffect } from 'react';
import ChatPanel from '../components/ChatPanel/ChatPanel';
import Timeline from '../components/Timeline/Timeline';
import { useTaskStore } from '../store/taskStore';

const CONCEPTS = [
  { id: 'tool_use', label: 'Tool Use', day: 2 },
  { id: 'mcp', label: 'MCP', day: 3 },
  { id: 'streaming', label: 'Streaming', day: 2 },
  { id: 'multi_agent', label: 'Multi-Agent', day: 4 },
  { id: 'short_mem', label: 'Short Mem', day: 5 },
  { id: 'long_mem', label: 'Long Mem', day: 5 },
  { id: 'caching', label: 'Caching', day: 5 },
  { id: 'rag', label: 'RAG', day: 6 },
  { id: 'skills', label: 'Skills', day: 7 },
  { id: 'hooks', label: 'Hooks', day: 2 }, // moved to Day 2 (we implemented it today)
  { id: 'slash', label: 'Slash Cmds', day: 3 },
  { id: 'dev_loop', label: 'Dev Loop', day: 7 },
];

const CURRENT_DAY = 2;
// Update this array as you implement each concept
const IMPLEMENTED = ['tool_use', 'streaming', 'hooks'];

export default function DashboardClient() {
  const { fetchTasks, isLoading } = useTaskStore();

  // Load real tasks from DB on first render
  useEffect(() => {
    fetchTasks();
  }, []);

  // Called by ChatPanel when Claude modifies tasks via tool calls
  const handleTasksUpdated = () => {
    fetchTasks();
  };

  return (
    <div className="flex flex-col h-screen overflow-hidden bg-gray-50 text-gray-900">
      {/* ─── Header ──────────────────────────────────────────────────────── */}
      <header className="flex items-center justify-between px-6 py-3 border-b border-[#1a1a24] flex-shrink-0">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5">
            <div className="w-5 h-5 rounded bg-[#7c6aff] flex items-center justify-center">
              <span className="text-[10px] text-white font-bold">F</span>
            </div>
            <span className="text-sm font-semibold text-[#e8e8f0] tracking-wide">
              FlowTask
            </span>
          </div>
          <span className="text-[10px] font-mono text-[#7c6aff] bg-[#7c6aff15] px-2 py-0.5 rounded">
            Day {CURRENT_DAY} / 7
          </span>
          <span className="text-[10px] font-mono text-[#44445a] bg-[#111118] px-2 py-0.5 rounded border border-[#1a1a24]">
            Next.js 15
          </span>
          {/* Loading indicator */}
          {isLoading && (
            <span className="text-[10px] font-mono text-[#f59e0b] animate-pulse">
              syncing...
            </span>
          )}
        </div>

        {/* Concept pills — visual progress tracker */}
        <div className="flex items-center gap-1 flex-wrap justify-center max-w-lg">
          {CONCEPTS.map((c) => (
            <span
              key={c.id}
              className={`text-[9px] font-mono px-1.5 py-0.5 rounded transition-colors ${
                IMPLEMENTED.includes(c.id)
                  ? 'bg-[#7c6aff] text-white'
                  : c.day === CURRENT_DAY
                    ? 'bg-[#ede9ff] text-[#7c6aff] border border-[#7c6aff44]'
                    : 'bg-[#e8e8f0] text-[#6666aa]'
              }`}
            >
              {c.label}
            </span>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[11px] text-[#44445a] font-mono">
            {process.env.NEXT_PUBLIC_LLM_PROVIDER || 'anthropic'}
          </span>
          <div className="w-1.5 h-1.5 rounded-full bg-green-500" />
        </div>
      </header>

      {/* ─── Main ────────────────────────────────────────────────────────── */}
      <div className="flex flex-1 overflow-hidden">
        <main className="flex-1 overflow-hidden border-r border-[#1a1a24]">
          <Timeline />
        </main>
        <aside className="w-80 flex-shrink-0 overflow-hidden">
          <ChatPanel onTasksUpdated={handleTasksUpdated} />
        </aside>
      </div>
    </div>
  );
}
