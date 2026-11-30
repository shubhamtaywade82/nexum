# BUG-005 Implementation Plan

```json
{
  "featureId": "BUG-005",
  "tasks": [
    {
      "id": "TASK-001",
      "description": "Write the failing regression test: two children trip the budget in the same tick; assert exactly one budget_exhausted termination event is journaled (a double-emit today, or an unpinned invariant — the test must fail first or pin the verdict)",
      "acceptanceCriteria": [
        "The test drives two children to simultaneous budget trips",
        "The test asserts a single termination event and a single terminal transition"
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
      "description": "Make the terminal transition idempotent (guard the emission against an already-terminal state), keeping the audit trail single-write",
      "acceptanceCriteria": [
        "The termination event is emitted exactly once under concurrent trips",
        "The coordinator e2e suite stays green"
      ],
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
      "reason": "The red race test defines the single-emission invariant the fix must satisfy"
    }
  ],
  "verticalSlices": [["TASK-001", "TASK-002"]]
}
```
