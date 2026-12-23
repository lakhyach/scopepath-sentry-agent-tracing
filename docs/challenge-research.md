# Sentry challenge research notes

Reviewed 2026-12-23. This is a working selection, not an exhaustive reading of every tagged entry.

## Official brief

The [Sentry Agent Tracing Challenge](https://dev.to/challenges/sentry-2026-12-02) asks for an AI agent instrumented with Sentry Agent Tracing, with an explanation of performance, failure, and debugging. It emphasizes model/tool spans and token use; bonus areas include conversations, broken tool calls, and wasted tokens. Entries should include trace evidence and a video or working demo link, and carry `#sentrychallenge`. Judging emphasizes meaningful Agent Tracing, clarity, and originality. The page currently shows “Live Ended” while also giving a future deadline of Dec 27, 2026 at 11:59 PM PST. Eligibility therefore needs confirmation from the organizer; this project makes no promise of acceptance or winning.

## Entry scan

I surveyed the challenge tag’s paginated entries (pages 1–19 at the time of review) and read a representative subset in detail:

- [A job-hunting agent trace](https://dev.to/kidkender/i-traced-my-job-hunting-agent-with-sentry-the-trace-argued-with-every-fix-3nbh): real model/tool spans and privacy-conscious evidence; the app avoids making changes on behalf of the user.
- [Eight wasted model calls and two wrong tools](https://dev.to/huppota/eight-wasted-model-calls-and-two-wrong-tools-in-a-sentry-trace-43md): focuses on tool selection, retries, and call/token cost.
- [A local-model bounty agent](https://dev.to/alberto_soldado/tracing-a-local-model-bounty-agent-cold-starts-repetition-loops-and-a-404-5ek4): cold-start performance, repetition, and a broken endpoint.
- [A 1.5B model on a 4 GB laptop](https://dev.to/agebreakcoprog/i-traced-a-15b-open-weight-agent-on-a-4-gb-laptop-with-sentry-heres-everything-that-broke-1mdj): traces local inference constraints and failures.
- [A contest-rules agent](https://dev.to/ij_slango_12d7f30422fa0b2/debugging-a-contest-rules-agent-with-sentry-20dp): a constrained domain where a trace can explain a wrong result.

The broader tag shows repeated territory around plausible-but-wrong answers, retries and wasted tokens, broken tools, stale evidence, deadline/order workflows, and unsafe agent permissions. Strong entries tend to make the failure reproducible and connect a visible trace to a specific fix. Screenshots that only show an attractive dashboard are weaker evidence than trace details that expose model and tool behavior.

## ScopePath differentiation

ScopePath uses a synthetic identity-governance case: a direct read-only group grant inherits write/release/export privileges through nested groups. The agent can request evidence tools, but a policy gate computes the final result. Out-of-allowlist requests are blocked and traced; missing model tool intent cannot be mistaken for a clean access result. No access is changed.

This angle is intentionally distinct from the frequent hallucination/retry demo. It makes the tracing question “what did the agent ask to do, what did the allowlist permit, and what evidence justified the review state?” It is not guaranteed to be unique across every participant or to win.

## Publication checks still open

- The fresh post-fix runs and trace links are in the draft. The DEV instructions also ask for actual Sentry trace screenshots; those waterfall images are not embedded yet.
- The recorded walkthrough shows the two app states, not the Sentry waterfalls. It is a UI walkthrough, not a live hosted service.
- The source can be made public and the walkthrough released as a downloadable asset; verify both URLs after upload.
- The challenge page showed “Live Ended” alongside a Dec 27, 2026 deadline on Dec 23, 2026. Confirm whether this affects eligibility before representing the article as a contest submission.
