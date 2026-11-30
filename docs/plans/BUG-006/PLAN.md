# BUG-006 Implementation Plan

```json
{
  "featureId": "BUG-006",
  "tasks": [
    {
      "id": "TASK-001",
      "description": "Write the failing regression test: a fixture store with a partially executed plan resumes and every step runs exactly once (a duplicate re-execution today, or an unpinned invariant — the test must fail first or pin the verdict)",
      "acceptanceCriteria": [
        "The fixture store has two completed steps and one not-yet-run",
        "The test asserts each completed step does not re-execute and the pending step runs once"
      ],
      "verification": {
        "command": [
          "node",
          "--experimental-vm-modules",
          "node_modules/jest/bin/jest.js",
          "tests/multiagent/mission-coordinator-e2e.test.ts",
          "--maxWorkers=2"
        ],
        "expectedStatus": "failed"
      },
      "dependencies": [],
      "likelyFiles": ["tests/multiagent/mission-coordinator-e2e.test.ts"],
      "estimatedScope": "s",
      "risk": "low"
    },
    {
      "id": "TASK-002",
      "description": "Make resume skip recorded-completed steps via idempotency keys, so execution is once-only across resume boundaries",
      "acceptanceCriteria": ["Completed steps never re-execute on resume", "The coordinator e2e suite stays green"],
      "verification": {
        "command": [
          "node",
          "--experimental-vm-modules",
          "node_modules/jest/bin/jest.js",
          "tests/multiagent/",
          "--maxWorkers=2"
        ],
        "expectedStatus": "passed"
      },
      "dependencies": ["TASK-001"],
      "likelyFiles": ["src/orchestration/mission/mission-coordinator.ts"],
      "estimatedScope": "s",
      "risk": "low"
    }
  ],
  "edges": [
    {
      "from": "TASK-001",
      "to": "TASK-002",
      "reason": "The red resume fixture defines the once-only semantics the fix must satisfy"
    }
  ],
  "verticalSlices": [["TASK-001", "TASK-002"]]
}
```
