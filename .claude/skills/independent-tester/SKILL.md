---
name: independent-tester
description: Start and brief an independent tester or reviewer subagent for a finished OpenWhispr+ change or pull request, and handle its verdict. Use when a part of the work is done and needs testing before anyone calls it done or asks the owner to merge.
---

# Independent testing of a finished part

The owner's rule: every finished part gets an independent tester before it counts as done. Only the owner decides merges. Never merge a PR yourself.

## Model

- **Never Fable.** Use Sonnet (`model: "sonnet"`) when the job is checks, replays and reading results. Use Opus at most, for app-driving work that needs judgment. Tester runs are the biggest token cost in this project, so keep them narrow.

## Brief

The tester knows only what you write. Include:

- the PR URL, branch and exact head commit;
- the builder's claims, with its numbers;
- the owner's priority, for example "pasting must never break where it worked before";
- what counts as a blocking defect versus a coverage gap;
- the apps and environments the owner actually uses, and the ones they excluded;
- for app or sound work, an instruction to follow the `dev-app-test-instance` skill (locks, isolated instance, keychain, sound and cleanup rules);
- the report path, `/Users/jozin/Projects/openwhispr-2/.baseline/<topic>-test-report.md`. For a later round, append a new "Round N" section instead of overwriting;
- a throwaway local merge with current `origin/main`, never pushed, with typecheck, lint and the full suite compared against a `main` run.

## Report

- **Lead with the verdict:** merge or don't merge.
- **Use a table** of claim, expected, measured and runs.
- **Use only numbers it computed.** Label numbers that came from someone else.
- **List what it did not run**, and what it left on disk.

## After the verdict

- **Defects** go back to the builder session and get a narrow re-check, not a full new round.
- **Owner decisions:** when the verdict raises a cost only the owner can accept, such as a trade-off they haven't seen, stop and put it to them with the numbers and a recommendation.
