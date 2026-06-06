'use client';

/**
 * ChatPanel.jsx — AI Chat Interface
 * ===================================
 * Agentic Concept #3: STREAMING (SSE consumer)
 * Agentic Concept #11: SLASH COMMANDS (detection + display)
 * Agentic Concept #12: AGENTIC DEV LOOP (approve/reject UI)
 *
 * DAY 7 CHANGES:
 * ──────────────
 * Added: pendingVerification state — set when SSE sends awaiting_manual_verify
 * Added: ApprovalPanel component — renders Approve/Reject buttons inline in chat
 * Added: handleApprove() — calls POST /api/dev-loop/approve
 * Added: handleReject()  — calls POST /api/dev-loop/reject
 * Added: dev_loop_* SSE event handlers for status messages
 * Added: "Run Dev Loop" button in header
 *
 * WHY IN CHATPANEL NOT A SEPARATE PAGE?
 * ──────────────────────────────────────
 * The dev loop streams events exactly like the chat — SSE chunks, tool
 * events, status messages. ChatPanel already knows how to handle all of
 * this. Adding the dev loop here reuses the entire SSE infrastructure
 * rather than building a second streaming UI from scratch.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

const BACKEND_URL =
    process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:3001';

const DEFAULT_USER_ID = process.env.NEXT_PUBLIC_DEFAULT_USER_ID || 'user_default';

const SLASH_COMMANDS = [
  { cmd: '/plan',       desc: 'Plan and optimize your day' },
  { cmd: '/summarize',  desc: 'Summarize your tasks' },
  { cmd: '/reschedule', desc: 'Reschedule a task' },
  { cmd: '/focus',      desc: 'Show high-priority tasks only' },
];

const TOOL_LABELS = {
  create_task:     '✨ Creating task',
  get_tasks:       '🔍 Fetching tasks',
  update_task:     '✏️  Updating task',
  delete_task:     '🗑️  Deleting task',
  reschedule_task: '📅 Rescheduling',
};

export default function ChatPanel({ onTasksUpdated }) {
  const [messages, setMessages] = useState([
    {
      role:    'assistant',
      content: "Hi! I'm FlowTask AI. Tell me what to add to your schedule, or try `/plan` to optimize your day.",
    },
  ]);
  const [input, setInput]                         = useState('');
  const [isStreaming, setIsStreaming]             = useState(false);
  const [showSlashMenu, setShowSlashMenu]         = useState(false);
  const [slashFilter, setSlashFilter]             = useState('');
  const [activeToolLabel, setActiveToolLabel]     = useState(null);

  // DAY 7: pendingVerification holds the awaiting_manual_verify payload
  // when the dev loop agent is waiting for human approval.
  // null = no pending task, object = task waiting for approve/reject.
  const [pendingVerification, setPendingVerification] = useState(null);
  const [isDevLoopRunning, setIsDevLoopRunning]       = useState(false);

  const messagesEndRef = useRef(null);
  const inputRef       = useRef(null);
  const sessionIdRef   = useRef(crypto.randomUUID());

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // ── Slash command autocomplete ─────────────────────────────────────────────
  const handleInputChange = (e) => {
    const val = e.target.value;
    setInput(val);
    if (val.startsWith('/')) {
      setSlashFilter(val.slice(1).toLowerCase());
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

  // ── Send chat message ──────────────────────────────────────────────────────
  const sendMessage = useCallback(async () => {
    const text = input.trim();
    if (!text || isStreaming) return;

    setInput('');
    setShowSlashMenu(false);
    setIsStreaming(true);
    setActiveToolLabel(null);

    const userMsg = { role: 'user', content: text };
    setMessages((prev) => [...prev, userMsg]);

    const assistantMsgId = Date.now();
    setMessages((prev) => [
      ...prev,
      { id: assistantMsgId, role: 'assistant', content: '', streaming: true },
    ]);

    try {
      const response = await fetch(`${BACKEND_URL}/api/chat`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message:   text,
          sessionId: sessionIdRef.current,
          userId:    DEFAULT_USER_ID,
        }),
      });

      if (!response.ok) throw new Error(`Backend error: ${response.status}`);
      await readSSEStream(response, assistantMsgId);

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

  // ── DAY 7: Run Dev Loop ────────────────────────────────────────────────────
  // Triggers POST /api/dev-loop and reads the SSE stream.
  // When awaiting_manual_verify arrives, sets pendingVerification state
  // which renders the ApprovalPanel below the messages.
  const runDevLoop = useCallback(async () => {
    if (isDevLoopRunning) return;
    setIsDevLoopRunning(true);
    setPendingVerification(null);

    // Show a system message so user knows the loop started
    setMessages((prev) => [
      ...prev,
      { role: 'system', content: '🤖 Dev loop started — reading TASKS.md...' },
    ]);

    const assistantMsgId = Date.now();
    setMessages((prev) => [
      ...prev,
      { id: assistantMsgId, role: 'assistant', content: '', streaming: true },
    ]);

    try {
      const response = await fetch(`${BACKEND_URL}/api/dev-loop`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ userId: DEFAULT_USER_ID }),
      });

      if (!response.ok) throw new Error(`Backend error: ${response.status}`);
      await readSSEStream(response, assistantMsgId);

    } catch (err) {
      console.error('[ChatPanel] Dev loop error:', err);
      setMessages((prev) => [
        ...prev,
        { role: 'system', content: `❌ Dev loop error: ${err.message}` },
      ]);
    } finally {
      setIsDevLoopRunning(false);
    }
  }, [isDevLoopRunning]);

  // ── DAY 7: Approve task ────────────────────────────────────────────────────
  const handleApprove = useCallback(async () => {
    if (!pendingVerification) return;
    const { taskId, taskText } = pendingVerification;
    setPendingVerification(null);

    setMessages((prev) => [
      ...prev,
      { role: 'system', content: `✅ Approved: ${taskId} — committing to Git...` },
    ]);

    try {
      const res  = await fetch(`${BACKEND_URL}/api/dev-loop/approve`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ taskId }),
      });
      const data = await res.json();
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', content: data.result?.message || `✅ ${taskId} committed.` },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        { role: 'system', content: `❌ Approve failed: ${err.message}` },
      ]);
    }
  }, [pendingVerification]);

  // ── DAY 7: Reject task ─────────────────────────────────────────────────────
  const handleReject = useCallback(async () => {
    if (!pendingVerification) return;
    const { taskId } = pendingVerification;
    setPendingVerification(null);

    setMessages((prev) => [
      ...prev,
      { role: 'system', content: `⏭️ Skipped: ${taskId}` },
    ]);

    try {
      const res  = await fetch(`${BACKEND_URL}/api/dev-loop/reject`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ taskId }),
      });
      const data = await res.json();
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', content: data.result?.message || `⏭️ ${taskId} skipped.` },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        { role: 'system', content: `❌ Reject failed: ${err.message}` },
      ]);
    }
  }, [pendingVerification]);

  // ── Shared SSE stream reader ───────────────────────────────────────────────
  // Used by both sendMessage() and runDevLoop() — same SSE format.
  // DAY 7: Added dev_loop_* and awaiting_manual_verify event handlers.
  const readSSEStream = async (response, assistantMsgId) => {
    const reader  = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer   = '';
    let fullText = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop();

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const raw = line.slice(6).trim();
        if (!raw) continue;

        let event;
        try { event = JSON.parse(raw); }
        catch { continue; }

        switch (event.type) {

          case 'chunk':
            fullText += event.text;
            setMessages((prev) =>
                prev.map((m) =>
                    m.id === assistantMsgId ? { ...m, content: fullText } : m,
                ),
            );
            break;

          case 'tool_start': {
            const toolNames = event.tools
                ? event.tools
                : event.tool ? [event.tool] : [];
            const label = toolNames.map((t) => TOOL_LABELS[t] || t).join(', ');
            setActiveToolLabel(label + '...');
            setMessages((prev) => [
              ...prev,
              { role: 'tool', content: label, tools: toolNames },
            ]);
            break;
          }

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

          case 'slash_command':
            setMessages((prev) => [
              ...prev,
              { role: 'system', content: `Running ${event.command}...` },
            ]);
            break;

          case 'rag_search_start':
            setMessages((prev) => [
              ...prev,
              { role: 'system', content: '🔍 Searching task history...' },
            ]);
            break;

          case 'rag_search_complete':
            if (event.count > 0) {
              setMessages((prev) => [
                ...prev,
                { role: 'system', content: `📚 Found ${event.count} similar past tasks` },
              ]);
            }
            break;

            // ── DAY 7: Dev loop status events ─────────────────────────────────
          case 'dev_loop_start':
          case 'dev_loop_task_selected':
          case 'dev_loop_thinking':
          case 'dev_loop_complete':
            setMessages((prev) => [
              ...prev,
              { role: 'system', content: event.message },
            ]);
            break;

            // ── DAY 7: Human approval required ────────────────────────────────
            // This is the key event. Store the payload in state so the
            // ApprovalPanel renders below the message list.
          case 'awaiting_manual_verify':
            setMessages((prev) => [
              ...prev,
              {
                role:    'system',
                content: `🔍 Review required for ${event.taskId}: ${event.taskText}`,
              },
            ]);
            // Store full payload — ApprovalPanel reads taskId, taskText, plan
            setPendingVerification({
              taskId:    event.taskId,
              taskText:  event.taskText,
              plan:      event.plan,
              remaining: event.remaining,
            });
            break;

          case 'tasks_updated':
            onTasksUpdated?.();
            break;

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
  };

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
          {/* DAY 7: Dev Loop trigger button */}
          <button
              onClick={runDevLoop}
              disabled={isDevLoopRunning || isStreaming}
              className="ml-auto text-[10px] px-2 py-1 rounded bg-[#f0f0f8] hover:bg-[#e0e0f0]
               text-[#7c6aff] font-mono font-semibold disabled:opacity-40
               disabled:cursor-not-allowed transition-colors"
              title="Run the agentic dev loop — reads TASKS.md and proposes next task"
          >
            {isDevLoopRunning ? '⏳ running...' : '🤖 dev loop'}
          </button>
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
          {messages.map((msg, i) => (
              <MessageBubble key={i} msg={msg} />
          ))}
          <div ref={messagesEndRef} />
        </div>

        {/* DAY 7: Approval panel — renders when dev loop awaits human verify */}
        {pendingVerification && (
            <ApprovalPanel
                taskId={pendingVerification.taskId}
                taskText={pendingVerification.taskText}
                plan={pendingVerification.plan}
                remaining={pendingVerification.remaining}
                onApprove={handleApprove}
                onReject={handleReject}
            />
        )}

        {/* Input area */}
        <div className="px-4 pb-4 pt-2 border-t border-[#e0e0ec] bg-white relative">

          {/* Slash command autocomplete dropdown */}
          {showSlashMenu && filteredCommands.length > 0 && (
              <div className="absolute bottom-full left-4 right-4 mb-2 bg-white border
               border-[#e0e0ec] rounded-lg overflow-hidden shadow-xl">
                {filteredCommands.map(({ cmd, desc }) => (
                    <button
                        key={cmd}
                        onClick={() => selectSlashCommand(cmd)}
                        className="w-full flex items-center gap-3 px-3 py-2 hover:bg-[#f0f0f8]
                     transition-colors text-left"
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

// ─── ApprovalPanel ────────────────────────────────────────────────────────────
// DAY 7: Renders between messages and input when dev loop awaits human verify.
// Shows the task, the agent's implementation plan, and Approve/Reject buttons.

function ApprovalPanel({ taskId, taskText, plan, remaining, onApprove, onReject }) {
  return (
      <div className="mx-4 mb-3 border border-[#7c6aff]/30 rounded-xl bg-white overflow-hidden">

        {/* Panel header */}
        <div className="px-4 py-2 bg-[#7c6aff]/10 border-b border-[#7c6aff]/20
             flex items-center gap-2">
          <span className="text-[#7c6aff] text-sm font-semibold">🤖 Agent Proposal</span>
          <span className="ml-auto text-[10px] text-[#8888aa] font-mono">{taskId}</span>
        </div>

        {/* Task */}
        <div className="px-4 pt-3 pb-1">
          <p className="text-xs font-semibold text-[#1a1a2e] mb-1">Task</p>
          <p className="text-sm text-[#1a1a2e]">{taskText}</p>
        </div>

        {/* Plan */}
        <div className="px-4 pt-2 pb-3">
          <p className="text-xs font-semibold text-[#1a1a2e] mb-1">Implementation Plan</p>
          <div className="text-xs text-[#44445a] leading-relaxed whitespace-pre-wrap
               bg-[#f7f7fc] rounded-lg p-2 max-h-32 overflow-y-auto">
            {plan}
          </div>
        </div>

        {/* Remaining tasks indicator */}
        {remaining > 0 && (
            <div className="px-4 pb-2">
              <p className="text-[10px] text-[#8888aa]">
                {remaining} more task{remaining !== 1 ? 's' : ''} pending after this one
              </p>
            </div>
        )}

        {/* Approve / Reject buttons */}
        <div className="px-4 pb-4 flex gap-2">
          <button
              onClick={onApprove}
              className="flex-1 py-2 bg-[#7c6aff] hover:bg-[#6b5ae0] text-white
               text-sm font-semibold rounded-lg transition-colors"
          >
            ✅ Approve & Commit
          </button>
          <button
              onClick={onReject}
              className="flex-1 py-2 bg-[#f0f0f8] hover:bg-[#e0e0f0] text-[#44445a]
               text-sm font-semibold rounded-lg transition-colors"
          >
            ⏭️ Skip
          </button>
        </div>
      </div>
  );
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function MessageBubble({ msg }) {
  if (msg.role === 'system') {
    return (
        <div className="flex justify-center">
          <span className="text-[10px] text-[#8888aa] bg-[#f0f0f8] px-2 py-0.5
               rounded-full font-mono">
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
          <span>{msg.content}{msg.done ? (msg.success ? ' ✓' : ' ✗') : '...'}</span>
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
              <span className="inline-block w-0.5 h-3.5 bg-[#7c6aff] ml-0.5
                   animate-pulse align-middle" />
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