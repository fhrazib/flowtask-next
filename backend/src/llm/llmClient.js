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
 * DAY 5 CHANGES:
 *  - runAgenticLoop() now accepts `systemPrompt` as either:
 *      string      → plain text (old behaviour, OpenAI compatible)
 *      Array       → pre-built Anthropic cache blocks from promptCache.js
 *  - runAgenticLoop() now returns { text, history, finalHistory }
 *    `finalHistory` is the complete post-loop history including tool turns
 *    chat.js uses this to update shortTerm store after each turn
 *  - Added `useCache` flag — when true AND provider is Anthropic AND systemPrompt
 *    is already an array of blocks, passes it directly without re-wrapping
 */

import Anthropic from '@anthropic-ai/sdk';
import 'dotenv/config';
import OpenAI from 'openai';

const PROVIDER = process.env.LLM_PROVIDER || 'anthropic';
const USE_MCP   = process.env.USE_MCP === 'true';
const MCP_URL   = process.env.MCP_URL || 'http://localhost:3002/mcp';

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

// ─── executeTool() — HOW a tool gets executed ─────────────────────────────────
export async function executeTool(toolName, args) {
  if (USE_MCP) return _executeViaMcp(toolName, args);
  const { run } = await import('../tools/toolExecutor.js');
  return run(toolName, args);
}

// ─── _executeViaMcp() ─────────────────────────────────────────────────────────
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

// ─── runAgenticLoop() ─────────────────────────────────────────────────────────
//
// DAY 5 CHANGES:
//   - `system` param renamed to `systemPrompt` to signal it may be an array
//   - When systemPrompt is an Array (cache blocks from promptCache.js) AND
//     provider is Anthropic, it's passed directly — no re-wrapping needed
//   - Returns `finalHistory` in addition to `text` and `history`
//     chat.js saves finalHistory to shortTerm store after each turn
//
// @param {object} opts
// @param {Array}    opts.messages      - full conversation history (from shortTerm.js)
// @param {string|Array} opts.systemPrompt - plain string OR cached blocks array
// @param {boolean}  opts.useCache      - true = pass cache blocks to Anthropic
// @param {Array}    opts.tools         - tool definitions
// @param {fn}       opts.onChunk       - SSE text chunk callback
// @param {fn}       opts.onToolUse     - tool call notification callback
// @param {fn}       opts.onAgentEvent  - agent lifecycle event callback
export async function runAgenticLoop({ messages, systemPrompt, useCache = false, tools = [], onChunk, onToolUse, onAgentEvent }) {
  const history = [...messages];
  const MAX_ITERATIONS = 10;
  let iterations = 0;

  // Resolve how to pass system to the underlying stream/complete calls
  // If systemPrompt is already an array (cache blocks) and we're on Anthropic,
  // pass it directly. Otherwise stringify it.
  const resolvedSystem = (Array.isArray(systemPrompt) && PROVIDER === 'anthropic')
      ? systemPrompt  // pre-built cache blocks — _streamAnthropic handles arrays
      : (Array.isArray(systemPrompt)
          ? systemPrompt.map(b => b.text).join('\n\n')  // OpenAI: flatten to string
          : systemPrompt);

  while (iterations < MAX_ITERATIONS) {
    iterations++;
    console.log(`[llmClient] Agentic loop iteration ${iterations}`);

    const response = await stream({
      messages: history,
      system:   resolvedSystem,
      tools,
      cache:    useCache && PROVIDER === 'anthropic',
      onChunk,
      onToolUse,
    });

    history.push({ role: 'assistant', content: response.rawContent });

    if (!response.toolCalls || response.toolCalls.length === 0) {
      // No more tool calls — loop complete
      // Return finalHistory so chat.js can persist it to shortTerm store
      return { text: response.text, history, finalHistory: history };
    }

    const toolResults = [];
    for (const toolCall of response.toolCalls) {
      console.log(`[llmClient] Executing tool: ${toolCall.name}`);
      onToolUse?.({ name: toolCall.name, input: toolCall.input });

      let result;
      try {
        result = await executeTool(toolCall.name, toolCall.input);
      } catch (err) {
        result = { success: false, error: err.message };
      }

      toolResults.push({
        type:        'tool_result',
        tool_use_id: toolCall.id,
        content:     JSON.stringify(result),
      });
    }

    history.push({ role: 'user', content: toolResults });
  }

  console.warn(`[llmClient] Agentic loop hit max iterations (${MAX_ITERATIONS})`);
  return {
    text: 'I reached the maximum number of steps. Please try again.',
    history,
    finalHistory: history,
  };
}

// ─── Anthropic internals ──────────────────────────────────────────────────────
async function _completeAnthropic({ messages, system, tools, maxTokens, cache }) {
  const client = getAnthropic();

  // system can be:
  //   string → wrap in plain text block
  //   Array  → already cache blocks from promptCache.js, use directly
  const systemBlock = Array.isArray(system)
      ? system
      : cache
          ? [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }]
          : system;

  const res = await client.messages.create({
    model:      MODELS.anthropic,
    max_tokens: maxTokens,
    system:     systemBlock,
    messages,
    ...(tools.length > 0 && { tools }),
  });

  return _normalizeAnthropic(res);
}

async function _streamAnthropic({ messages, system, tools, maxTokens, cache, onChunk, onToolUse }) {
  const client = getAnthropic();

  const systemBlock = Array.isArray(system)
      ? system
      : cache
          ? [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }]
          : system;
  // TEMPORARY DEBUG — add this line
  console.log('[cache-debug] has cache_control:',
      Array.isArray(systemBlock)
          ? systemBlock.map(b => !!b.cache_control)
          : 'not an array'
  );

  const s = client.messages.stream({
    model:      MODELS.anthropic,
    max_tokens: maxTokens,
    system:     systemBlock,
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
  console.log('[cache] usage:', JSON.stringify(final.usage));
  const toolCalls = final.content
      .filter(b => b.type === 'tool_use')
      .map(b => ({ name: b.name, input: b.input, id: b.id }));

  toolCalls.forEach(tc => onToolUse?.(tc));

  return {
    text:       fullText,
    toolCalls,
    rawContent: final.content,
    stopReason: final.stop_reason,
    usage:      final.usage,
  };
}

// ─── OpenAI internals ─────────────────────────────────────────────────────────
async function _completeOpenAI({ messages, system, tools, maxTokens }) {
  const client = getOpenAI();
  const systemText = Array.isArray(system) ? system.map(b => b.text).join('\n\n') : system;
  const res = await client.chat.completions.create({
    model:      MODELS.openai,
    max_tokens: maxTokens,
    messages:   [{ role: 'system', content: systemText }, ...messages],
    ...(tools.length > 0 && { tools: tools.map(_toOpenAITool) }),
  });
  return _normalizeOpenAI(res);
}

async function _streamOpenAI({ messages, system, tools, maxTokens, onChunk }) {
  const client = getOpenAI();
  const systemText = Array.isArray(system) ? system.map(b => b.text).join('\n\n') : system;
  const s = await client.chat.completions.create({
    model:      MODELS.openai,
    max_tokens: maxTokens,
    messages:   [{ role: 'system', content: systemText }, ...messages],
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
  const text      = res.content.find(b => b.type === 'text')?.text || '';
  const toolCalls = res.content
      .filter(b => b.type === 'tool_use')
      .map(b => ({ name: b.name, input: b.input, id: b.id }));
  return { text, toolCalls, rawContent: res.content, stopReason: res.stop_reason, usage: res.usage };
}

function _normalizeOpenAI(res) {
  const choice    = res.choices[0];
  const toolCalls = (choice.message.tool_calls || []).map(tc => ({
    name:  tc.function.name,
    input: JSON.parse(tc.function.arguments),
    id:    tc.id,
  }));
  return { text: choice.message.content || '', toolCalls, rawContent: choice.message, stopReason: 'end_turn', usage: res.usage };
}

function _toOpenAITool(tool) {
  return {
    type:     'function',
    function: { name: tool.name, description: tool.description, parameters: tool.input_schema },
  };
}

export default { complete, stream, executeTool, runAgenticLoop };