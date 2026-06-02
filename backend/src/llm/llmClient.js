/**
 * llmClient.js — THE LLM Abstraction Layer
 * ==========================================
 * RULE: ALL LLM calls go through here. Never import SDKs directly in business logic.
 * Switch provider: LLM_PROVIDER=anthropic|openai in .env
 *
 * Agentic concepts wired here:
 *  [1] Tool Use       — unified tool interface across providers
 *  [2] MCP            — route tool calls through MCP server (Day 3)
 *  [3] Streaming      — unified SSE streaming interface
 *  [7] Prompt Caching — cache_control (Anthropic only, ignored on others)
 *
 * CHANGES in Day 3:
 *  - Added: _executeTool() — single place that decides HOW to execute a tool
 *  - Added: MCP mode — when USE_MCP=true, tool calls go to taskMcpServer.js
 *  - Added: runAgenticLoop() — extracted from chat route, now lives here
 *    Previously the agentic loop (tool call → result → continue) was
 *    scattered across the route handler. Centralizing it here means
 *    all agents (Day 4) will share the same loop without duplication.
 *
 * CHANGES from Day 1→2:
 *  - Fixed: MODELS and DEFAULT_MAX_TOKENS declaration order (bug fix)
 *  - Added: rawContent returned from stream() — needed for agentic loop
 */

import Anthropic from '@anthropic-ai/sdk';
import 'dotenv/config';
import OpenAI from 'openai';

const PROVIDER = process.env.LLM_PROVIDER || 'anthropic';
const USE_MCP   = process.env.USE_MCP === 'true';
const MCP_URL   = process.env.MCP_URL || 'http://localhost:3002/mcp';

// Model: override via LLM_MODEL env var
// Anthropic: claude-haiku-4-5-20251001 | claude-sonnet-4-20250514
// OpenAI:    gpt-4o | gpt-4o-mini
const MODELS = {
  anthropic: process.env.LLM_MODEL || 'claude-haiku-4-5-20251001',
  openai:    process.env.LLM_MODEL || 'gpt-4o',
};

const DEFAULT_MAX_TOKENS = parseInt(process.env.LLM_MAX_TOKENS || '4096');

// ─── Lazy singletons ──────────────────────────────────────────────────────────
let _anthropic = null;
let _openai    = null;
const getAnthropic = () => (_anthropic ??= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY }));
const getOpenAI    = () => (_openai    ??= new OpenAI({ apiKey: process.env.OPENAI_API_KEY }));

// ─── complete() — single response ────────────────────────────────────────────
export async function complete({ messages, system, tools = [], maxTokens = DEFAULT_MAX_TOKENS, cache = false }) {
  console.log(`[llmClient] complete | provider=${PROVIDER} tools=${tools.length}`);
  if (PROVIDER === 'openai') return _completeOpenAI({ messages, system, tools, maxTokens });
  return _completeAnthropic({ messages, system, tools, maxTokens, cache });
}

// ─── stream() — SSE streaming ─────────────────────────────────────────────────
export async function stream({ messages, system, tools = [], maxTokens = DEFAULT_MAX_TOKENS, cache = false, onChunk, onToolUse }) {
  console.log(`[llmClient] stream | provider=${PROVIDER} tools=${tools.length}`);
  if (PROVIDER === 'openai') return _streamOpenAI({ messages, system, tools, maxTokens, onChunk, onToolUse });
  return _streamAnthropic({ messages, system, tools, maxTokens, cache, onChunk, onToolUse });
}

// ─── _executeTool() — HOW a tool gets executed (NEW in Day 3) ─────────────────
//
// This is the single decision point for tool execution strategy.
// Before Day 3, tool execution was hardwired to toolExecutor.run() inline.
// Now it checks USE_MCP and routes accordingly.
//
// USE_MCP=false → calls toolExecutor.run() directly (Day 2 behavior, inline)
// USE_MCP=true  → forwards to MCP server via HTTP (Day 3 behavior, protocol)
//
// WHY THIS MATTERS:
// All agents (Day 4 orchestrator, schedulerAgent, priorityAgent) will call
// _executeTool() — none of them need to know whether MCP is on or off.
// Switching USE_MCP in .env changes behavior for the entire system at once.
export async function executeTool(toolName, args) {
  if (USE_MCP) {
    return _executeViaMcp(toolName, args);
  }
  // Lazy import — only loads toolExecutor if MCP is off
  const { run } = await import('../tools/toolExecutor.js');
  return run(toolName, args);
}

// ─── _executeViaMcp() — forwards tool call to MCP server ─────────────────────
//
// Sends a tools/call request to taskMcpServer.js running on port 3002.
// The MCP server handles hooks + DB execution — llmClient just forwards.
//
// This is the CLIENT side of MCP. taskMcpServer.js is the SERVER side.
// llmClient <──HTTP POST──> taskMcpServer <──Prisma──> PostgreSQL
async function _executeViaMcp(toolName, args) {
  console.log(`[llmClient] MCP call → ${toolName}`, args);

  const response = await fetch(MCP_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      method: 'tools/call',
      params: { name: toolName, arguments: args },
    }),
  });

  if (!response.ok) {
    const err = await response.json();
    throw new Error(`MCP error: ${err.error?.message || response.statusText}`);
  }

  const data = await response.json();
  return data.result;
}

// ─── runAgenticLoop() — the tool-use loop (extracted from chat route) ─────────
//
// Previously this loop lived in the Express route handler (chat.js or similar).
// Moving it here means every agent in Day 4 can share it without duplication.
//
// THE LOOP:
//   1. Call LLM with tools
//   2. If Claude returns tool_use → execute tool → feed result back → repeat
//   3. If Claude returns end_turn (no more tools) → return final response
//
// This is the core pattern of ALL agentic systems. Every agent framework
// (LangChain, AutoGen, CrewAI) is essentially this loop with extra features.
//
// @param {object} opts
// @param {Array}  opts.messages   - conversation history
// @param {string} opts.system     - system prompt
// @param {Array}  opts.tools      - tool definitions (from taskTools.js)
// @param {fn}     opts.onChunk    - SSE callback for streaming text
// @param {fn}     opts.onToolUse  - callback when tool is called (for UI feedback)
export async function runAgenticLoop({ messages, system, tools, onChunk, onToolUse }) {
  // Working copy — we append to this as the loop progresses
  const history = [...messages];

  // Safety limit — prevents infinite loops if Claude keeps calling tools
  // In production, you'd also add a timeout
  const MAX_ITERATIONS = 10;
  let iterations = 0;

  while (iterations < MAX_ITERATIONS) {
    iterations++;
    console.log(`[llmClient] Agentic loop iteration ${iterations}`);

    // Call LLM (streaming so UI gets text in real time)
    const response = await stream({
      messages: history,
      system,
      tools,
      onChunk,
      onToolUse,
    });

    // Append Claude's response to history (rawContent preserves tool_use blocks)
    history.push({ role: 'assistant', content: response.rawContent });

    // No tool calls → Claude is done, return final text
    if (!response.toolCalls || response.toolCalls.length === 0) {
      return { text: response.text, history };
    }

    // Execute each tool call and collect results
    const toolResults = [];
    for (const toolCall of response.toolCalls) {
      console.log(`[llmClient] Executing tool: ${toolCall.name}`);
      onToolUse?.({ name: toolCall.name, input: toolCall.input });

      let result;
      try {
        // Goes through MCP or inline depending on USE_MCP env var
        result = await executeTool(toolCall.name, toolCall.input);
      } catch (err) {
        // Tool errors are fed back to Claude as error results
        // Claude can then decide to retry, ask user, or give up gracefully
        result = { success: false, error: err.message };
      }

      toolResults.push({
        type: 'tool_result',
        tool_use_id: toolCall.id,
        content: JSON.stringify(result),
      });
    }

    // Feed tool results back to Claude as a user message
    // This is how Claude learns what the tool returned before continuing
    history.push({ role: 'user', content: toolResults });

    // Loop continues → Claude will process tool results and either
    // call more tools or return end_turn with final text
  }

  console.warn(`[llmClient] Agentic loop hit max iterations (${MAX_ITERATIONS})`);
  return { text: 'I reached the maximum number of steps. Please try again.', history };
}

// ─── Anthropic internals ──────────────────────────────────────────────────────
async function _completeAnthropic({ messages, system, tools, maxTokens, cache }) {
  const client = getAnthropic();

  // Concept #7: Prompt Caching — marks system prompt as cacheable
  // Saves tokens on repeated calls with same system prompt (Day 5 activates this)
  const systemBlock = cache
      ? [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }]
      : system;

  const res = await client.messages.create({
    model: MODELS.anthropic,
    max_tokens: maxTokens,
    system: systemBlock,
    messages,
    ...(tools.length > 0 && { tools }),
  });

  return _normalizeAnthropic(res);
}

async function _streamAnthropic({ messages, system, tools, maxTokens, cache, onChunk, onToolUse }) {
  const client = getAnthropic();
  const systemBlock = cache
      ? [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }]
      : system;

  const s = client.messages.stream({
    model: MODELS.anthropic,
    max_tokens: maxTokens,
    system: systemBlock,
    messages,
    ...(tools.length > 0 && { tools }),
  });

  let fullText = '';
  for await (const event of s) {
    if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
      fullText += event.delta.text;
      onChunk?.(event.delta.text);
    }
  }

  const final = await s.finalMessage();

  const toolCalls = final.content
      .filter(b => b.type === 'tool_use')
      .map(b => ({ name: b.name, input: b.input, id: b.id }));

  toolCalls.forEach(tc => onToolUse?.(tc));

  return {
    text: fullText,
    toolCalls,
    rawContent: final.content,
    stopReason: final.stop_reason,
    usage: final.usage,
  };
}

// ─── OpenAI internals ─────────────────────────────────────────────────────────
async function _completeOpenAI({ messages, system, tools, maxTokens }) {
  const client = getOpenAI();
  const res = await client.chat.completions.create({
    model: MODELS.openai,
    max_tokens: maxTokens,
    messages: [{ role: 'system', content: system }, ...messages],
    ...(tools.length > 0 && { tools: tools.map(_toOpenAITool) }),
  });
  return _normalizeOpenAI(res);
}

async function _streamOpenAI({ messages, system, tools, maxTokens, onChunk }) {
  const client = getOpenAI();
  const s = await client.chat.completions.create({
    model: MODELS.openai,
    max_tokens: maxTokens,
    messages: [{ role: 'system', content: system }, ...messages],
    ...(tools.length > 0 && { tools: tools.map(_toOpenAITool) }),
    stream: true,
  });

  let fullText = '';
  for await (const chunk of s) {
    const text = chunk.choices[0]?.delta?.content || '';
    fullText += text;
    if (text) onChunk?.(text);
  }
  return { text: fullText, toolCalls: [], rawContent: fullText, stopReason: 'end_turn', usage: null };
}

// ─── Shared helpers ───────────────────────────────────────────────────────────
function _normalizeAnthropic(res) {
  const text = res.content.find(b => b.type === 'text')?.text || '';
  const toolCalls = res.content
      .filter(b => b.type === 'tool_use')
      .map(b => ({ name: b.name, input: b.input, id: b.id }));
  return { text, toolCalls, rawContent: res.content, stopReason: res.stop_reason, usage: res.usage };
}

function _normalizeOpenAI(res) {
  const choice = res.choices[0];
  const toolCalls = (choice.message.tool_calls || []).map(tc => ({
    name: tc.function.name,
    input: JSON.parse(tc.function.arguments),
    id: tc.id,
  }));
  return { text: choice.message.content || '', toolCalls, rawContent: choice.message, stopReason: 'end_turn', usage: res.usage };
}

// Anthropic tool format → OpenAI function calling format
function _toOpenAITool(tool) {
  return {
    type: 'function',
    function: { name: tool.name, description: tool.description, parameters: tool.input_schema },
  };
}

export default { complete, stream, executeTool, runAgenticLoop };