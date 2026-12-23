---
title: "The Permission Looked Read-Only. The Group Graph Said Otherwise."
published: false
tags: sentrychallenge, ai, security, observability
---

*This is a submission for the [Sentry Agent Tracing Challenge](https://dev.to/challenges/sentry-2026-12-02).*

## What I Built

ScopePath is a local-first access-review workbench for examining effective permissions across nested groups. It uses Qwen3 4B through Ollama to inspect a synthetic request for 60 minutes of payment-operations access. A deterministic policy gate, written in ordinary application code, compares the resolved permissions with the requested scope and routes excess permissions to human review.

The synthetic direct grant contains `ledger.read` and `case.comment`. Two nested membership edges add `refunds.write`, `settlement.release`, and `ledger.export`. A direct-only check cannot establish that the request is safe: it returns **UNVERIFIED**. Following the inherited path exposes the three additional permissions and returns **HUMAN REVIEW**.

No identity provider is connected. No access is approved, granted, revoked, or changed. The included records are synthetic, and the application is a review aid rather than an authorization system.

## Demo

[Watch the ScopePath walkthrough](https://github.com/lakhyach/scopepath-sentry-agent-tracing/releases/download/v0.3.0/ScopePath-Sentry-Walkthrough-v0.3.0.webm)

The walkthrough shows the local app running the synthetic baseline and inherited-scope review. It is a recorded UI walkthrough, not a hosted production service or a Sentry waterfall recording.

## Code

[Public source repository](https://github.com/lakhyach/scopepath-sentry-agent-tracing). It includes setup steps, the synthetic fixture, a test suite, and the local-only safety boundary.

## How I Traced My Agent with Sentry

ScopePath uses the Sentry Node SDK (`@sentry/node`) with GenAI span conventions. Each run creates a `gen_ai.invoke_agent` root and a `gen_ai.chat` span for the Ollama request. The chat span records the provider, model, measured prompt/evaluation token counts, and inference duration. Each evidence read is a `gen_ai.execute_tool` span. A `scopepath.policy.evaluate` span records the requested permission, decision, and excess-permission count. Sentry also instruments the local HTTP request to Ollama, so the waterfall shows the model call’s network boundary and latency.

The app’s execution timeline distinguishes model tool intent from tools that application code actually runs. The tool set is mode-specific and read-only. If the model makes no allowed tool request, the orchestrator performs the required evidence read explicitly; if evidence is incomplete, the policy result cannot become “within scope.” Sentry export status and the trace ID appear in the result view.

## What the Traces Showed

These are single fresh local runs with Qwen3 4B already loaded. They are observations, not a benchmark or a production latency claim.

| Path | Decision | Model calls | Tokens (input + output) | End-to-end time | Sentry spans |
| --- | --- | ---: | ---: | ---: | ---: |
| Direct-only baseline | UNVERIFIED | 1 | 391 | 12.77 s | 6 |
| Effective-scope review | HUMAN REVIEW | 1 | 446 | 12.74 s | 7 |

The model runs locally through Ollama, so there is no per-token hosted-model charge for these runs; electricity and local hardware cost were not measured. Sentry plan or event-retention cost was not estimated. Token totals are Ollama’s reported prompt and evaluation counts. Timing includes local model inference, which dominates the trace; tool and policy spans each took well below one millisecond in these runs.

The baseline read two directly assigned permissions but did not inspect nested membership. Its `UNVERIFIED` result is deliberate: absence of inherited-scope evidence is not proof of least privilege. The effective run followed both inherited edges, resolved five total permissions, and found three outside the requested `ledger.read` scope: `refunds.write`, `settlement.release`, and `ledger.export`. The deterministic gate returned **HUMAN REVIEW**.

## What Went Wrong and How I Fixed It

An earlier run asked the baseline for `expand_inherited_scope`, which was not in that mode’s allowlist. The first implementation treated that out-of-scope tool request as a failed review. I changed the orchestration boundary to record and block an unapproved tool request, then run only the evidence reads required by the selected review mode. The final policy gate never treats a missing tool call or incomplete evidence as a safe result.

In the final displayed runs, the model returned no allowed tool call. The trace and UI timeline show the orchestrator’s fallback explicitly: one direct-grant read for the baseline, and direct plus inherited-scope reads for the effective review. Model output does not grant the agent authority; the allowlist and deterministic comparison do.

## Traces and Screenshots

- [Effective-scope Sentry trace](https://lakhya.sentry.io/explore/traces/trace/edb1f35d13414a1e80590b0766a62c4a/?project=4512651176640512) — `HUMAN REVIEW`, 12.74 seconds, 7 spans, 0 issues.
- [Baseline Sentry trace](https://lakhya.sentry.io/explore/traces/trace/44e9af0948ae4b219c7cc2828beb919b/?project=4512651176640512) — `UNVERIFIED`, 12.77 seconds, 6 spans, 0 issues.

The linked Sentry traces are the authoritative records for these runs; their waterfalls expose the root request, agent invocation, local model call, executed read-only tools, policy comparison, duration, and span count. The challenge asks for Sentry screenshots as well, and those are not included in this draft yet.

## Bonus

The traces surfaced a useful wasted-work case: the model spent one full inference call (391 tokens for the baseline and 446 for the effective review) but returned no tool request in either final run. The app still gathered required evidence through explicit orchestration, so the result remained grounded and reviewable. A next iteration could test a narrower prompt or a deterministic tool-first path, then compare quality and token cost across repeated runs before removing the model step. These two traces do not establish that such a change would improve overall performance.

## Run It Locally

Requirements: Node.js 20 or later, Ollama, and the `qwen3:4b` model.

```powershell
ollama pull qwen3:4b
npm install
Copy-Item .env.example .env
```

Add a DSN from your own Sentry Node project to `.env` if you want trace export. Keep that file private; Git ignores it. Then run:

```powershell
npm start
```

Open `http://127.0.0.1:4175`. Run the direct-only baseline and the effective-scope review against the included synthetic case. The app binds to loopback. The first model request can take longer while Ollama loads the model. Run `npm test` for the built-in request-validation and static-serving checks; those tests do not call Ollama or Sentry.

## Consent and Data Handling

ScopePath does not use a camera or monitor a person. It uses a bundled synthetic access request and synthetic group-membership records. Model inference is sent to the local Ollama service on the same machine. ScopePath does not persist prompts or transcripts; the latest result is held in process memory for the local UI.

Sentry receives span names, model/provider labels, synthetic case and mode labels, timing and token counts, synthetic tool results, and policy outcomes. Raw prompts and model response text are not attached as span attributes. No real identity, access records, cookies, or credentials are included. The local Sentry DSN is read from an ignored `.env` file and is not in the public repository. Sentry’s own service-side retention and plan settings remain governed by the account’s Sentry configuration.

The tool surface is read-only. No payment operation is executed, no identity provider is contacted, and no access change can be applied. Excess permissions require a human reviewer; ScopePath does not make an authorization decision.

## Prize Categories

This is an overall agent-tracing and security-observability entry. It does not claim the game or accessibility/wellbeing bonus categories.

## What I’d Like Reviewers to Inspect

Does the trace make the boundary clear: what the model asked for, what the allowlist permitted, which evidence calls actually ran, and why incomplete evidence cannot be reported as safe?
