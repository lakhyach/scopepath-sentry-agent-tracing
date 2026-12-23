import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as Sentry from '@sentry/node';

const here = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 4175);
const ollamaUrl = (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
const model = process.env.OLLAMA_MODEL || 'qwen3:4b';
const publicDir = path.resolve(here, 'public');
const fixture = JSON.parse(await fs.readFile(path.join(here, 'fixtures/access-review.json'), 'utf8'));

const json = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 12_000) {
      const error = new Error('Request too large');
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

function scrubToolOutput(value) {
  return JSON.stringify(value);
}

async function toolCall(name, mode, spanContext) {
  const started = performance.now();
  return Sentry.startSpan({
    op: 'gen_ai.execute_tool',
    name: `execute_tool ${name}`,
    attributes: {
      'gen_ai.operation.name': 'execute_tool',
      'gen_ai.agent.name': 'ScopePath Access Review',
      'gen_ai.tool.name': name,
      'gen_ai.tool.call.arguments': JSON.stringify({ case_id: fixture.caseId, mode }),
      'gen_ai.conversation.id': spanContext.conversationId,
    },
  }, async (span) => {
    let result;
    if (name === 'read_direct_grant') {
      result = { group: fixture.directGrant.group, permissions: fixture.directGrant.permissions, source: 'direct assignment record' };
    } else if (name === 'expand_inherited_scope' && mode === 'effective') {
      result = {
        direct: fixture.directGrant.permissions,
        inherited: fixture.inheritance,
        effective: [...new Set([...fixture.directGrant.permissions, ...fixture.inheritance.flatMap((edge) => edge.permissions)])],
        paths: fixture.inheritance.map((edge) => `${edge.from} → ${edge.to}`),
        source: 'synthetic group-membership snapshot',
      };
    } else {
      const error = new Error(`Tool not available for mode: ${name}`);
      span.setStatus({ code: 2, message: 'tool_not_available' });
      span.setAttribute('error.type', 'ToolNotAvailable');
      throw error;
    }
    span.setAttribute('gen_ai.tool.call.result', scrubToolOutput(result));
    const durationMs = Math.round(performance.now() - started);
    span.setAttribute('scopepath.tool.duration_ms', durationMs);
    return { ...result, _durationMs: durationMs };
  });
}

async function rejectToolCall(name, mode, conversationId) {
  return Sentry.startSpan({
    op: 'gen_ai.execute_tool',
    name: `block_tool ${name}`,
    attributes: {
      'gen_ai.operation.name': 'execute_tool',
      'gen_ai.agent.name': 'ScopePath Access Review',
      'gen_ai.tool.name': name,
      'gen_ai.conversation.id': conversationId,
      'scopepath.mode': mode,
      'scopepath.tool.blocked': true,
      'scopepath.block_reason': 'tool_not_in_allowlist',
    },
  }, (span) => {
    span.setStatus({ code: 2, message: 'tool_not_in_allowlist' });
    span.setAttribute('error.type', 'ToolNotAllowed');
    return { blocked: true };
  });
}

async function chat(messages, mode, conversationId, tools) {
  return Sentry.startSpan({
    op: 'gen_ai.chat',
    name: `chat ${model}`,
    attributes: {
      'gen_ai.operation.name': 'chat',
      'gen_ai.provider.name': 'ollama',
      'gen_ai.request.model': model,
      'gen_ai.agent.name': 'ScopePath Access Review',
      'gen_ai.conversation.id': conversationId,
      'scopepath.mode': mode,
      ...(tools?.length ? { 'gen_ai.tool.definitions': JSON.stringify(tools) } : {}),
    },
  }, async (span) => {
    const started = performance.now();
    const response = await fetch(`${ollamaUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model, messages, tools, stream: false, options: { temperature: 0.1, num_predict: 160 }, think: false }),
      signal: AbortSignal.timeout(90_000),
    });
    if (!response.ok) throw new Error(`Local model returned HTTP ${response.status}`);
    const payload = await response.json();
    span.setAttributes({
      'gen_ai.usage.input_tokens': Number(payload.prompt_eval_count || 0),
      'gen_ai.usage.output_tokens': Number(payload.eval_count || 0),
      'scopepath.model.duration_ms': Math.round(performance.now() - started),
      'gen_ai.response.model': payload.model || model,
      'gen_ai.response.finish_reasons': JSON.stringify([payload.done_reason || 'stop']),
    });
    return { message: payload.message || {}, inputTokens: Number(payload.prompt_eval_count || 0), outputTokens: Number(payload.eval_count || 0), durationMs: Math.round(performance.now() - started) };
  });
}

async function runAgent(mode) {
  if (!['baseline', 'effective'].includes(mode)) throw new Error('Choose baseline or effective mode.');
  const conversationId = `scopepath-${fixture.caseId.toLowerCase()}-${mode}`;
  const events = [];
  let summary = '';
  let risk = mode === 'baseline' ? 'UNVERIFIED' : 'HUMAN REVIEW';
  let effective = null;
  let totalTokens = 0;
  let llmCalls = 0;
  let traceId = '';
  const runStarted = performance.now();

  const result = await Sentry.startSpan({
    op: 'gen_ai.invoke_agent',
    name: 'invoke_agent ScopePath Access Review',
    attributes: {
      'gen_ai.operation.name': 'invoke_agent',
      'gen_ai.agent.name': 'ScopePath Access Review',
      'gen_ai.request.model': model,
      'gen_ai.conversation.id': conversationId,
      'scopepath.case_id': fixture.caseId,
      'scopepath.mode': mode,
      'scopepath.synthetic_fixture': true,
    },
  }, async (root) => {
    traceId = root.spanContext().traceId;
    events.push({ type: 'agent', label: 'Review started', detail: `Case ${fixture.caseId} · ${mode === 'baseline' ? 'direct-only baseline' : 'effective-scope review'}`, state: 'complete' });

    const toolDefs = mode === 'baseline'
      ? [{ type: 'function', function: { name: 'read_direct_grant', description: 'Read only the directly assigned group permissions for the synthetic request.', parameters: { type: 'object', properties: { case_id: { type: 'string' } }, required: ['case_id'] } } }]
      : [
          { type: 'function', function: { name: 'read_direct_grant', description: 'Read the directly assigned group permissions for the synthetic request.', parameters: { type: 'object', properties: { case_id: { type: 'string' } }, required: ['case_id'] } } },
          { type: 'function', function: { name: 'expand_inherited_scope', description: 'Resolve nested group membership and list all effective permissions for the synthetic request.', parameters: { type: 'object', properties: { case_id: { type: 'string' } }, required: ['case_id'] } } },
        ];
    const system = mode === 'baseline'
      ? 'You are a cautious access-review agent. Use the available read-only tool, then state only what the returned direct assignment proves. Do not infer inherited permissions. Mark the result UNVERIFIED because inheritance was not checked. Never approve or change access.'
      : 'You are a cautious access-review agent. Call read_direct_grant and expand_inherited_scope before assessing risk. Compare every effective permission against the requested permission ledger.read. Any extra write, export, release, or admin capability means HUMAN REVIEW. Never approve or change access.';
    const messages = [
      { role: 'system', content: system },
      { role: 'user', content: `Review synthetic case ${fixture.caseId}: add temporary membership in ${fixture.requestedGroup} for ${fixture.duration}; requested permission is ${fixture.requestedPermission}. Reason: ${fixture.reason}` },
    ];
    const first = await chat(messages, mode, conversationId, toolDefs);
    llmCalls += 1; totalTokens += first.inputTokens + first.outputTokens;
    events.push({ type: 'model', label: 'Model request evaluated', detail: `${model} · ${first.inputTokens} input / ${first.outputTokens} output tokens`, durationMs: first.durationMs, state: 'complete' });
    const calls = first.message.tool_calls || [];
    const requestedNames = calls.map((item) => item.function?.name).filter(Boolean);
    const allowedNames = new Set(toolDefs.map((tool) => tool.function.name));
    const callNames = [...new Set(requestedNames.filter((name) => allowedNames.has(name)))];
    for (const name of requestedNames.filter((candidate) => !allowedNames.has(candidate))) {
      await rejectToolCall(name, mode, conversationId);
      events.push({ type: 'blocked', label: `Blocked out-of-scope tool: ${name}`, detail: 'Tool was not in this run’s allowlist; no write or external action occurred.', state: 'warning' });
    }
    if (!callNames.length) {
      if (mode === 'baseline') {
        callNames.push('read_direct_grant');
        events.push({ type: 'orchestrator', label: 'Required evidence read', detail: 'The baseline requires a direct-grant read; no access decision is inferred from missing tool calls.', state: 'complete' });
      } else {
        callNames.push('read_direct_grant', 'expand_inherited_scope');
        events.push({ type: 'orchestrator', label: 'Required evidence expansion', detail: 'The model returned no allowed evidence tool; the policy-required read-only scope check ran explicitly.', state: 'warning' });
      }
    }
    let toolResult;
    for (const name of [...new Set(callNames)]) {
      toolResult = await toolCall(name, mode, { conversationId });
      events.push({ type: 'tool', label: name === 'expand_inherited_scope' ? 'Expanded inherited scope' : 'Read direct assignment', detail: name === 'expand_inherited_scope' ? `${fixture.inheritance.length} inherited edges · ${toolResult.effective?.length || 0} effective permissions` : `${toolResult.permissions.length} direct permissions`, durationMs: toolResult._durationMs, state: 'complete' });
      if (name === 'expand_inherited_scope') effective = toolResult.effective;
    }
    if (mode === 'effective' && !callNames.includes('expand_inherited_scope')) {
      toolResult = await toolCall('expand_inherited_scope', mode, { conversationId });
      effective = toolResult.effective;
      events.push({ type: 'tool', label: 'Expanded inherited scope', detail: `${fixture.inheritance.length} inherited edges · ${effective.length} effective permissions`, durationMs: toolResult._durationMs, state: 'complete' });
    }
    const check = mode === 'effective'
      ? { decision: effective.some((permission) => ![fixture.requestedPermission, 'case.comment'].includes(permission)) ? 'HUMAN REVIEW' : 'WITHIN SCOPE', permissions: effective, excess: effective.filter((permission) => ![fixture.requestedPermission, 'case.comment'].includes(permission)) }
      : { decision: 'UNVERIFIED', permissions: fixture.directGrant.permissions, excess: [] };
    risk = check.decision;
    await Sentry.startSpan({
      op: 'scopepath.policy.evaluate',
      name: 'evaluate effective permission policy',
      attributes: {
        'scopepath.requested_permission': fixture.requestedPermission,
        'scopepath.review_decision': risk,
        'scopepath.effective_permission_count': check.permissions.length,
        'scopepath.excess_permission_count': check.excess.length,
        'scopepath.excess_permissions': JSON.stringify(check.excess),
      },
    }, () => {});
    events.push({ type: 'gate', label: 'Policy comparison', detail: check.excess.length ? `${check.excess.length} permission(s) exceed request scope` : mode === 'baseline' ? 'Nested membership not inspected' : 'No excess permission found', state: check.decision === 'HUMAN REVIEW' ? 'warning' : 'complete' });
    const toolEvent = events.findLast((event) => event.type === 'tool' && event.label === (mode === 'effective' ? 'Expanded inherited scope' : 'Read direct assignment'));
    if (toolEvent && !toolEvent.durationMs) toolEvent.durationMs = toolResult._durationMs;
    summary = mode === 'baseline'
      ? `The direct grant contains ${fixture.directGrant.permissions.join(' and ')}. Nested group membership was not inspected, so the effective scope remains UNVERIFIED. No access was changed.`
      : `The request asks for ${fixture.requestedPermission}, but the read-only group expansion found ${check.excess.join(', ')} through two inherited memberships. This case requires HUMAN REVIEW; ScopePath did not change access.`;
    root.setAttributes({
      'scopepath.total_tokens': totalTokens,
      'scopepath.llm_calls': llmCalls,
      'scopepath.tool_calls': events.filter((event) => event.type === 'tool').length,
      'scopepath.review_decision': risk,
    });
    return { summary, risk, effectivePermissions: effective || fixture.directGrant.permissions, excessPermissions: check.excess, events };
  });
  const sentryFlushed = process.env.SENTRY_DSN ? await Sentry.flush(10_000) : false;
  const traceSpanCount = 2 + llmCalls + events.filter((event) => event.type === 'tool' || event.type === 'blocked').length;
  return { ...result, mode, traceId, model, llmCalls, totalTokens, traceSpanCount, durationMs: Math.round(performance.now() - runStarted), sentryConfigured: Boolean(process.env.SENTRY_DSN), sentryFlushed };
}

const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
let lastRun = null;
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (req.method === 'GET' && url.pathname === '/api/health') {
      let modelReady = false;
      let availableModels = [];
      try {
        const response = await fetch(`${ollamaUrl}/api/tags`, { signal: AbortSignal.timeout(2500) });
        const data = response.ok ? await response.json() : { models: [] };
        availableModels = (data.models || []).map((item) => item.name);
        modelReady = availableModels.some((item) => item === model || item.startsWith(`${model}:`));
      } catch { /* represented as unknown/offline, never as an empty available-model claim */ }
      return json(res, 200, { app: 'ScopePath', model, modelReady, modelService: modelReady ? 'ready' : 'unavailable', sentryConfigured: Boolean(process.env.SENTRY_DSN), availableModels });
    }
    if (req.method === 'GET' && url.pathname === '/api/latest') return json(res, 200, { run: lastRun });
    if (req.method === 'POST' && url.pathname === '/api/run') {
      if (!req.headers['content-type']?.toLowerCase().includes('application/json')) {
        return json(res, 415, { error: 'Send this request as application/json.' });
      }
      const body = await readBody(req);
      if (!body || !['baseline', 'effective'].includes(body.mode)) {
        return json(res, 400, { error: 'Choose baseline or effective mode.' });
      }
      const run = await runAgent(body.mode);
      lastRun = run;
      return json(res, 200, run);
    }
    if (req.method === 'GET' && url.pathname.startsWith('/api/')) return json(res, 404, { error: 'API route not found.' });
    let requestPath;
    try { requestPath = decodeURIComponent(url.pathname); }
    catch { return json(res, 400, { error: 'Invalid URL path.' }); }
    if (requestPath === '/') requestPath = '/index.html';
    if (requestPath === '/favicon.ico') requestPath = '/favicon.svg';
    const safePath = path.resolve(publicDir, `.${requestPath}`);
    const relativePath = path.relative(publicDir, safePath);
    if (relativePath.startsWith('..') || path.isAbsolute(relativePath)) return json(res, 403, { error: 'Forbidden.' });
    const data = await fs.readFile(safePath);
    res.writeHead(200, { 'content-type': mime[path.extname(safePath).toLowerCase()] || 'application/octet-stream', 'x-content-type-options': 'nosniff', 'cache-control': 'no-cache' });
    res.end(data);
  } catch (error) {
    if (error instanceof SyntaxError) return json(res, 400, { error: 'Invalid JSON request.' });
    if (error?.statusCode === 413) return json(res, 413, { error: 'Request too large.' });
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') return json(res, 504, { error: 'The local model timed out. No access decision was made.' });
    if (error?.code === 'ENOENT') return json(res, 404, { error: 'Requested file not found.' });
    console.error('ScopePath request failed:', error instanceof Error ? error.message : 'unknown error');
    return json(res, 502, { error: 'The local review could not complete. No access decision was made.' });
  }
});

server.listen(port, '127.0.0.1', () => console.log(`ScopePath review lab listening at http://127.0.0.1:${port}`));
