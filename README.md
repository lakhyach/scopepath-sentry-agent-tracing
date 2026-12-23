# ScopePath

ScopePath is a local-first access-review workbench that traces an AI-assisted inspection of effective permissions across nested groups. A deterministic policy gate compares the resolved permission set with the request and routes excess privileges to a human reviewer.

**Safety boundary:** the included case is synthetic. The agent has read-only tools, no identity-provider connection, and no ability to grant, revoke, or change access. The UI is an engineering review aid, not an authorization decision.

## Requirements

- Node.js 20 or later
- [Ollama](https://ollama.com/) with `qwen3:4b` (or configure another locally installed Ollama model)
- A Sentry project and DSN for remote trace evidence (optional when running the app without Sentry export)

## Setup

```powershell
ollama pull qwen3:4b
npm install
Copy-Item .env.example .env
```

Add your own `SENTRY_DSN` to `.env` if you want traces exported. Keep `.env` private; it is ignored by Git. You can leave the value blank for a local run without Sentry export.

Start the app:

```powershell
npm start
```

Open `http://127.0.0.1:4175` (or the local URL printed by the server). The app binds to loopback and is not exposed to the network. Choose **Run baseline** to inspect only direct permissions or **Run review** to expand nested group membership. The first model request can be slower while Ollama loads the model.

## Verify

```powershell
npm test
```

The built-in Node test suite checks static asset delivery, health reporting, invalid request handling, and path traversal rejection. It does not call the model or Sentry. For a live end-to-end check, run both review modes from the UI and verify that the baseline returns `UNVERIFIED` and the inherited-scope path returns `HUMAN REVIEW` for the included fixture.

## What a run does

1. Starts a Sentry `gen_ai.invoke_agent` span.
2. Calls the local Ollama model and records measured input/output token counts and model latency.
3. Records model tool intent. Requests outside the mode-specific allowlist are blocked and traced.
4. Runs allowed read-only evidence calls. The effective review expands the synthetic nested-group path.
5. Evaluates the requested scope in deterministic application code and records a policy span.
6. Returns a result with evidence and a review state. Missing or incomplete evidence cannot produce `WITHIN SCOPE`.

Sentry's GenAI input/output collection is disabled. The app does not attach raw prompts or model responses to span attributes. Spans contain synthetic case/mode labels, tool names and synthetic tool results, policy outcome, timing, and numeric token usage. The Sentry DSN is only read from the local environment and is not returned by the health endpoint.

## Demo and challenge article

- Demo: [ScopePath Sentry walkthrough](https://github.com/lakhyach/scopepath-sentry-agent-tracing/releases/latest) (video release asset)
- Source: [lakhyach/scopepath-sentry-agent-tracing](https://github.com/lakhyach/scopepath-sentry-agent-tracing)
- DEV article: [The Permission Looked Read-Only. The Group Graph Said Otherwise.](https://dev.to/lakhyajit/the-permission-looked-read-only-the-group-graph-said-otherwise-4b42)

The app is intentionally local-only. The walkthrough uses only the synthetic case. Sentry trace detail pages may require organization access; the challenge article links directly to the two traces. Sentry waterfall screenshots are a separate challenge requirement and are not yet embedded in the DEV draft.
