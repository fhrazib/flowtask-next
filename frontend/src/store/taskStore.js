'use client';

/**
 * taskStore.js — Zustand Global State
 * =====================================
 * Day 2 changes:
 *  - Added fetchTasks() — loads real tasks from backend after tool calls
 *  - Added isLoading state
 *  - Seed data kept as fallback (shown before first fetch)
 *
 * When ChatPanel receives 'tasks_updated' SSE event:
 *   onTasksUpdated() → fetchTasks() → setTasks() → Timeline re-renders
 * This is the reactive loop that makes the UI update after Claude acts.
 */

import { create } from 'zustand';

const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:3001';

const today = new Date();
const h = (hour, min = 0) => new Date(today.getFullYear(), today.getMonth(), today.getDate(), hour, min).getTime();

// Seed data: shown immediately on load. Replaced by real DB data after fetchTasks()
const SEED_TASKS = [
  {
    id: '1', title: 'Morning standup', description: 'Daily team sync',
    status: 'IN_PROGRESS', priority: 'HIGH',
    startTime: h(9), endTime: h(9, 30), durationMin: 30,
    area: { name: 'Work', color: '#7c6aff' },
  },
  {
    id: '2', title: 'Deep work: API design', description: 'Design tool use endpoints',
    status: 'TODO', priority: 'HIGH',
    startTime: h(10), endTime: h(12), durationMin: 120,
    area: { name: 'Work', color: '#7c6aff' },
  },
  {
    id: '3', title: 'Lunch break', description: null,
    status: 'TODO', priority: 'LOW',
    startTime: h(12), endTime: h(13), durationMin: 60,
    area: { name: 'Personal', color: '#22d3ee' },
  },
];

export const useTaskStore = create((set, get) => ({
  tasks: SEED_TASKS,
  selectedTaskId: null,
  currentDate: new Date(),
  timeGridStart: 8,
  timeGridEnd: 20,
  isLoading: false,
  lastFetchedAt: null,

  setTasks: (tasks) => set({ tasks }),
  addTask: (task) => set(s => ({ tasks: [...s.tasks, { id: Date.now().toString(), ...task }] })),
  updateTask: (id, updates) => set(s => ({ tasks: s.tasks.map(t => t.id === id ? { ...t, ...updates } : t) })),
  deleteTask: (id) => set(s => ({ tasks: s.tasks.filter(t => t.id !== id) })),
  selectTask: (id) => set({ selectedTaskId: id }),
  setCurrentDate: (date) => set({ currentDate: date }),

  // ── fetchTasks: load real tasks from backend ──────────────────────────────
  // Called on mount and after every Claude tool call that modifies tasks.
  fetchTasks: async (date) => {
    set({ isLoading: true });
    try {
      const targetDate = date || get().currentDate;
      //const dateStr = targetDate.toISOString().split('T')[0]; // YYYY-MM-DD
      const dateStr = [
        targetDate.getFullYear(),
        String(targetDate.getMonth() + 1).padStart(2, '0'),
        String(targetDate.getDate()).padStart(2, '0'),
      ].join('-');

      const res = await fetch(
        `${BACKEND_URL}/api/tasks?date=${dateStr}`,
        { cache: 'no-store' }
      );

      if (!res.ok) {
        console.warn('[taskStore] fetchTasks failed:', res.status);
        return;
      }

      const data = await res.json();
      set({ tasks: data.tasks || [], lastFetchedAt: new Date() });
      console.log(`[taskStore] Fetched ${data.tasks?.length || 0} tasks`);
    } catch (err) {
      console.error('[taskStore] fetchTasks error:', err);
      // Keep existing tasks on error — don't blank the UI
    } finally {
      set({ isLoading: false });
    }
  },

  getTasksForDate: (date) => {
    return get().tasks.filter(t => {
      if (!t.startTime) return false;
      return new Date(t.startTime).toDateString() === date.toDateString();
    });
  },
}));