/**
 * shortTerm.js — Session-scoped Conversation History
 * ====================================================
 * Agentic Concept #5: Short-term Memory
 *
 * WHAT THIS IS:
 * The raw Anthropic API is stateless — every POST /v1/messages is independent.
 * This module maintains the `messages[]` array per session so Claude remembers
 * the current conversation. This is exactly what Claude.ai does internally.
 *
 * HOW IT WORKS:
 *   sessionId → messages[]
 *   Each message: { role: 'user' | 'assistant', content: string | array }
 *
 * LIFECYCLE:
 *   Session starts  → getHistory() returns []
 *   User sends msg  → append({ role: 'user', content })
 *   Claude replies  → append({ role: 'assistant', content })
 *   Session ends    → clearHistory() or auto-expire via TTL
 *
 * STORAGE: In-memory Map (process memory)
 * WHY NOT REDIS/DB: Short-term = current session only. If server restarts,
 * session is gone — that's acceptable. Long-term preferences live in DB (longTerm.js).
 *
 * JAVA ANALOGY: This is your HttpSession / ConcurrentHashMap<sessionId, List<Message>>
 */

// sessionId → { messages: [], lastActivity: Date }
const sessions = new Map();

// Auto-expire sessions after 2 hours of inactivity
const SESSION_TTL_MS = 2 * 60 * 60 * 1000;

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Get conversation history for a session.
 * Returns empty array if session doesn't exist yet.
 */
export function getHistory(sessionId) {
    _touch(sessionId);
    return sessions.get(sessionId)?.messages ?? [];
}

/**
 * Append a message to session history.
 * @param {string} sessionId
 * @param {{ role: 'user'|'assistant', content: string|array }} message
 */
export function appendMessage(sessionId, message) {
    _touch(sessionId);
    sessions.get(sessionId).messages.push(message);
    console.log(`[shortTerm] session=${sessionId} messages=${sessions.get(sessionId).messages.length}`);
}

/**
 * Replace the entire history for a session.
 * Used when runAgenticLoop returns updated history (includes tool_result turns).
 *
 * WHY: The agentic loop adds intermediate messages (tool calls + tool results)
 * that the frontend never sees. After the loop completes we replace history
 * with the full loop history so next turn has complete context.
 */
export function setHistory(sessionId, messages) {
    _touch(sessionId);
    sessions.get(sessionId).messages = messages;
    console.log(`[shortTerm] setHistory session=${sessionId} messages=${messages.length}`);
}

/**
 * Clear history for a session (e.g. user clicks "New Chat").
 */
export function clearHistory(sessionId) {
    sessions.delete(sessionId);
    console.log(`[shortTerm] cleared session=${sessionId}`);
}

/**
 * How many active sessions currently exist.
 * Useful for monitoring / debug endpoint.
 */
export function getSessionCount() {
    return sessions.size;
}

// ─── Internal helpers ─────────────────────────────────────────────────────────

/**
 * Create session if missing, update lastActivity timestamp.
 * Also triggers cleanup of expired sessions.
 */
function _touch(sessionId) {
    if (!sessions.has(sessionId)) {
        sessions.set(sessionId, { messages: [], lastActivity: Date.now() });
        console.log(`[shortTerm] new session=${sessionId}`);
    } else {
        sessions.get(sessionId).lastActivity = Date.now();
    }
    _cleanup();
}

/**
 * Remove sessions that have been idle longer than SESSION_TTL_MS.
 * Called on every touch — cheap because Map iteration is O(n) but sessions are few.
 * For production with thousands of sessions, use a scheduled job instead.
 */
function _cleanup() {
    const now = Date.now();
    for (const [id, session] of sessions) {
        if (now - session.lastActivity > SESSION_TTL_MS) {
            sessions.delete(id);
            console.log(`[shortTerm] expired session=${id}`);
        }
    }
}