---
name: test-hygiene
description: Find and fix what makes a mimir test slow, and narrow or delete tests without losing what they prove. Use when a test or file runs slow, times out, or trips `bun run test:budget`, when a suite needs trimming, or before you merge, narrow, or delete a test.
---

# Test hygiene

`docs/contributing/testing.md` holds the rules: "Tests that run slow or time
out" for speed, "Which tests to write" for whether a test should exist. This
skill is the order to apply them in. Keep scratch reports under `.scratch/`.

## 1. Profile

Measure before you change anything, under the lane's own command:

```sh
bun run test --reporter=junit --reporter-outfile=.scratch/bun-junit.xml
bun run test:budget bun .scratch/bun-junit.xml
bun run test:ui --reporter=default --reporter=junit --outputFile.junit="$PWD/.scratch/ui-junit.xml"
bun run test:budget ui .scratch/ui-junit.xml
```

The budget lists every test over 1 s and every file over 10 s, slowest first.
Bun counts `beforeAll` and `afterAll` only in the file's time, so a slow file
with no slow test points at shared setup. To rank one file's cases, run it
alone with the junit reporter. Done when you can name the file or the case
that costs the time, with its time from a report.

The shared host's timings swing two to three times with load. Compare a change
against its base under the same load, or on Linux CI.

## 2. Find the cause

Match the cost to a cause: a real process, setup rebuilt per case, a real
wait, or a query over a large DOM (testing.md's list), or a PGlite store a
SQLite one would serve (Rule 3). Time the suspect part on its own (the render apart from the
query, the setup apart from the assertions). Done when one change is predicted
to remove the cost.

## 3. Fix the setup, keep the proof

Change how a test is set up, never what it asserts and never its timeout.
Share a read-only store with `sharedSeededStore`, copy a seeded image instead
of reseeding, inject the clock, mount a narrower route with `renderRoute`, or
move a rule from PGlite to `sqliteOnly`. Done when the profile from step 1 shows
the cost gone.

## 4. Mutation-check every narrowing or deletion

A claim that another test already covers a case was wrong in most tasks of the
2026-11 audit, so check it before you merge, narrow, or delete a test:

1. Break the rule the test proves in the source: invert the condition, drop
   the refusal, return early.
2. Run the tests that stay. At least one goes red on the break.
3. Restore the source.

Done when every test you removed or narrowed has a named surviving test that
went red, recorded in the PR description. A test that "Which tests to write"
says should not exist (a test helper, a constant, a closed migration) needs no
mutation, only the rule's number.

## 5. Confirm

- Run each touched file under the default timeouts several times:
  `bun test <file> --rerun-each 10`, or the Vitest file repeated under load.
- When file costs moved, refresh the Bun lane's record with
  `bun run test --update-timings` and commit `test-timings.json`. The budget
  warns about a slow file missing from it or recorded at under half its time.
- Rerun step 1. Done when both lanes print `test budget: ok`.
