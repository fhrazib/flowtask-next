'use client';

/**
 * ChatPanel.jsx — AI Chat Interface
 * ===================================
 * Agentic Concept #3: STREAMING (SSE consumer)
 * Agentic Concept #11: SLASH COMMANDS (detection + display)
 *
 * What this does:
 *  1. Sends user message to POST /api/chat
 *  2. Opens SSE stream — reads word-by-word chunks
 *  3. Shows tool calls as they happen (e.g. "⚡ Creating task...")
 *  4. Detects /slash commands and highlights them in UI
 *  5. Emits onTasksUpdated() when backend signals tasks changed
 *     → parent re-fetches tasks → Timeline re-renders
 *
 * DAY 3 CHANGES:
 * - Fixed: tool_start handler — backend now sends { tool: string }
 *   not { tools: string[] }. Updated to handle both for safety.
 * - Added: slash_command event handler — shows a badge when a
 *   slash command fires so user knows it was detected.
 *
 * DAY 5/6 CHANGES:
 * - Added: sessionId generated once on component mount via crypto.randomUUID()
 *   Sent with every request so backend can maintain short-term memory per session.
 * - Added: userId sent with every request so backend can:
 *     Day 5: load long-term memory (user preferences)
 *     Day 6: scope RAG vector search to this user's completed tasks
 * - Removed: history from request body — server now owns conversation history.
 *   The backend builds history from shortTerm.js, not from what frontend sends.
 *
 * WHY sessionId ON THE FRONTEND?
 * ────────────────────────────────
 * The backend uses sessionId as a key into its in-memory Map (shortTerm.js).
 * Each browser tab gets its own UUID → its own conversation context.
 * If the user opens two tabs, they get two independent chat sessions.
 * crypto.randomUUID() generates a new UUID on every page mount — intentional.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

const BACKEND_URL =
    process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:3001';

// Default user ID — matches DEFAULT_USER_ID in backend .env
// In a real app this would come from auth (JWT, session, etc.)
const DEFAULT_USER_ID = process.env.NEXT_PUBLIC_DEFAULT_USER_ID || 'user_default';

// Slash commands with descriptions (shown in autocomplete dropdown)
// Keep in sync with slashRegistry.js on the backend
const SLASH_COMMANDS = [
  { cmd: '/plan',       desc: 'Plan and optimize your day' },
  { cmd: '/summarize',  desc: 'Summarize your tasks' },
  { cmd: '/reschedule', desc: 'Reschedule a task' },
  { cmd: '/focus',      desc: 'Show high-priority tasks only' },
];

// Tool name → human friendly label shown in chat
const TOOL_LABELS = {
  create_task:    '✨ Creating task',
  get_tasks:      '🔍 Fetching tasks',
  update_task:    '✏️  Updating task',
  delete_task:    '🗑️  Deleting task',
  reschedule_task:'📅 Rescheduling',
};

export default function ChatPanel({ onTasksUpdated }) {
  const [messages, setMessages]         = useState([
    {
      role: 'assistant',
      content: "Hi! I'm FlowTask AI. Tell me what to add to your schedule, or try `/plan` to optimize your day.",
    },
  ]);
  const [input, setInput]               = useState('');
  const [isStreaming, setIsStreaming]   = useState(false);
  const [showSlashMenu, setShowSlashMenu] = useState(false);
  const [slashFilter, setSlashFilter]   = useState('');
  const [activeToolLabel, setActiveToolLabel] = useState(null);

  const messagesEndRef = useRef(null);
  const inputRef       = useRef(null);

  // DAY 5/6: sessionId generated once on mount — identifies this browser tab's session
  // Used by backend shortTerm.js to maintain conversation history server-side
  const sessionIdRef = useRef(crypto.randomUUID());

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // ── Slash command autocomplete ─────────────────────────────────────────────
  const handleInputChange = (e) => {
    const val = e.target.value;
    setInput(val);

    if (val.startsWith('/')) {
      const filter = val.slice(1).toLowerCase();
      setSlashFilter(filter);
      setShowSlashMenu(true);
    } else {
      setShowSlashMenu(false);
    }
  };

  const selectSlashCommand = (cmd) => {
    setInput(cmd + ' ');
    setShowSlashMenu(false);
    inputRef.current?.focus();
  };

  const filteredCommands = SLASH_COMMANDS.filter(({ cmd }) =>
      cmd.slice(1).startsWith(slashFilter),
  );

  // ── Send message ───────────────────────────────────────────────────────────
  const sendMessage = useCallback(async () => {
    const text = input.trim();
    if (!text || isStreaming) return;

    setInput('');
    setShowSlashMenu(false);
    setIsStreaming(true);
    setActiveToolLabel(null);

    // Add user message to UI immediately
    const userMsg = { role: 'user', content: text };
    setMessages((prev) => [...prev, userMsg]);

    // Add empty placeholder for streaming assistant response
    const assistantMsgId = Date.now();
    setMessages((prev) => [
      ...prev,
      { id: assistantMsgId, role: 'assistant', content: '', streaming: true },
    ]);

    try {
      const response = await fetch(`${BACKEND_URL}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message:   text,
          sessionId: sessionIdRef.current, // DAY 5: server uses this for short-term memory
          userId:    DEFAULT_USER_ID,       // DAY 5/6: server uses for long-term memory + RAG
          // NOTE: history removed — server now owns conversation state (Day 5 change)
        }),
      });

      if (!response.ok) throw new Error(`Backend error: ${response.status}`);

      // ── Read SSE stream ──────────────────────────────────────────────────
      // SSE is plain text over HTTP — no WebSocket needed.
      // Each line from server: "data: {JSON}\n\n"
      // We decode the stream, split by newlines, parse each event.
      const reader  = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer   = '';
      let fullText = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop(); // keep last incomplete line for next iteration

        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          const raw = line.slice(6).trim();
          if (!raw) continue;

          let event;
          try { event = JSON.parse(raw); }
          catch { continue; }

          switch (event.type) {

              // ── Word-by-word text from Claude ──────────────────────────────
            case 'chunk':
              fullText += event.text;
              setMessages((prev) =>
                  prev.map((m) =>
                      m.id === assistantMsgId ? { ...m, content: fullText } : m,
                  ),
              );
              break;

              // ── Claude is calling a tool ───────────────────────────────────
              // DAY 3 FIX: backend sends { tool: string } (singular).
              // We normalise to array so TOOL_LABELS lookup always works.
            case 'tool_start': {
              const toolNames = event.tools
                  ? event.tools                    // array (old format)
                  : event.tool ? [event.tool] : []; // string (new format) → wrap

              const label = toolNames
                  .map((t) => TOOL_LABELS[t] || t)
                  .join(', ');

              setActiveToolLabel(label + '...');
              setMessages((prev) => [
                ...prev,
                { role: 'tool', content: label, tools: toolNames },
              ]);
              break;
            }

              // ── Tool finished executing ────────────────────────────────────
            case 'tool_result':
              setActiveToolLabel(null);
              setMessages((prev) =>
                  prev.map((m) =>
                      m.role === 'tool' && m.tools?.includes(event.tool)
                          ? { ...m, success: event.success, done: true }
                          : m,
                  ),
              );
              break;

              // ── Slash command was detected by backend ──────────────────────
            case 'slash_command':
              setMessages((prev) => [
                ...prev,
                {
                  role: 'system',
                  content: `Running ${event.command}...`,
                },
              ]);
              break;

              // ── RAG search started (Day 6) ─────────────────────────────────
              // Backend is searching vector store for similar past tasks
            case 'rag_search_start':
              setMessages((prev) => [
                ...prev,
                { role: 'system', content: '🔍 Searching task history...' },
              ]);
              break;

              // ── RAG search complete (Day 6) ────────────────────────────────
              // Shows how many similar tasks were found
            case 'rag_search_complete':
              if (event.count > 0) {
                setMessages((prev) => [
                  ...prev,
                  { role: 'system', content: `📚 Found ${event.count} similar past tasks` },
                ]);
              }
              break;

              // ── Tasks changed in DB — refresh Timeline ─────────────────────
            case 'tasks_updated':
              onTasksUpdated?.();
              break;

              // ── Stream complete ────────────────────────────────────────────
            case 'done':
              setMessages((prev) =>
                  prev.map((m) =>
                      m.id === assistantMsgId ? { ...m, streaming: false } : m,
                  ),
              );
              break;

            case 'error':
              setMessages((prev) =>
                  prev.map((m) =>
                      m.id === assistantMsgId
                          ? { ...m, content: `❌ Error: ${event.message}`, streaming: false, error: true }
                          : m,
                  ),
              );
              break;
          }
        }
      }
    } catch (err) {
      console.error('[ChatPanel] Error:', err);
      setMessages((prev) =>
          prev.map((m) =>
              m.id === assistantMsgId
                  ? { ...m, content: `❌ Connection error: ${err.message}`, streaming: false, error: true }
                  : m,
          ),
      );
    } finally {
      setIsStreaming(false);
      setActiveToolLabel(null);
    }
  }, [input, isStreaming, onTasksUpdated]);

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); }
    if (e.key === 'Escape') setShowSlashMenu(false);
  };

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
      <div className="flex flex-col h-full bg-[#f7f7fc] border-l border-[#e0e0ec]">

        {/* Header */}
        <div className="px-4 py-3 border-b border-[#e0e0ec] bg-white flex items-center gap-2">
          <div className="w-2 h-2 rounded-full bg-[#7c6aff] animate-pulse" />
          <span className="text-sm font-semibold text-[#1a1a2e]">FlowTask AI</span>
          {isStreaming && (
              <span className="ml-auto text-[10px] text-[#8888aa] font-mono animate-pulse">
            {activeToolLabel || 'thinking...'}
          </span>
          )}
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
          {messages.map((msg, i) => (
              <MessageBubble key={i} msg={msg} />
          ))}
          <div ref={messagesEndRef} />
        </div>

        {/* Input area */}
        <div className="px-4 pb-4 pt-2 border-t border-[#e0e0ec] bg-white relative">

          {/* Slash command autocomplete dropdown */}
          {showSlashMenu && filteredCommands.length > 0 && (
              <div className="absolute bottom-full left-4 right-4 mb-2 bg-white border border-[#e0e0ec] rounded-lg overflow-hidden shadow-xl">
                {filteredCommands.map(({ cmd, desc }) => (
                    <button
                        key={cmd}
                        onClick={() => selectSlashCommand(cmd)}
                        className="w-full flex items-center gap-3 px-3 py-2 hover:bg-[#f0f0f8] transition-colors text-left"
                    >
                      <span className="text-[#7c6aff] font-mono text-sm font-bold">{cmd}</span>
                      <span className="text-[#8888aa] text-xs">{desc}</span>
                    </button>
                ))}
              </div>
          )}

          <div className="flex gap-2">
            <input
                ref={inputRef}
                value={input}
                onChange={handleInputChange}
                onKeyDown={handleKeyDown}
                disabled={isStreaming}
                placeholder={isStreaming ? 'Claude is thinking...' : 'Add a task, or type / for commands'}
                className="flex-1 bg-white border border-[#e0e0ec] rounded-lg px-3 py-2
              text-sm text-[#1a1a2e] placeholder-[#9999bb]
              focus:outline-none focus:border-[#7c6aff] transition-colors
              disabled:opacity-50 disabled:cursor-not-allowed"
            />
            <button
                onClick={sendMessage}
                disabled={isStreaming || !input.trim()}
                className="px-3 py-2 bg-[#7c6aff] hover:bg-[#6b5ae0] disabled:opacity-40
              disabled:cursor-not-allowed rounded-lg transition-colors"
                aria-label="Send"
            >
              <SendIcon />
            </button>
          </div>
          <p className="text-[10px] text-[#44445a] mt-1.5 text-center">
            Try: "add standup at 9am" · "show my tasks" · "/plan"
          </p>
        </div>
      </div>
  );
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function MessageBubble({ msg }) {
  if (msg.role === 'system') {
    return (
        <div className="flex justify-center">
        <span className="text-[10px] text-[#8888aa] bg-[#f0f0f8] px-2 py-0.5 rounded-full font-mono">
          {msg.content}
        </span>
        </div>
    );
  }

  if (msg.role === 'tool') {
    return (
        <div className="flex items-center gap-2 text-xs text-[#8888aa] font-mono py-1">
          <div className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${
              msg.done
                  ? (msg.success ? 'bg-[#22d3ee]' : 'bg-[#f43f5e]')
                  : 'bg-[#f59e0b] animate-pulse'
          }`} />
          <span>
          {msg.content}{msg.done ? (msg.success ? ' ✓' : ' ✗') : '...'}
        </span>
        </div>
    );
  }

  const isUser = msg.role === 'user';

  return (
      <div className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
        <div className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm leading-relaxed
        ${isUser
            ? 'bg-[#7c6aff] text-white rounded-br-sm'
            : msg.error
                ? 'bg-[#f43f5e]/10 text-[#f43f5e] border border-[#f43f5e]/20 rounded-bl-sm'
                : 'bg-white text-[#1a1a2e] border border-[#e0e0ec] rounded-bl-sm'
        }`}
        >
          {msg.content.split('\n').map((line, i, arr) => (
              <span key={i}>
            {line}
                {i < arr.length - 1 && <br />}
          </span>
          ))}
          {msg.streaming && (
              <span className="inline-block w-0.5 h-3.5 bg-[#7c6aff] ml-0.5 animate-pulse align-middle" />
          )}
        </div>
      </div>
  );
}

function SendIcon() {
  return (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none"
           stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <line x1="22" y1="2" x2="11" y2="13" />
        <polygon points="22 2 15 22 11 13 2 9 22 2" />
      </svg>
  );
}
