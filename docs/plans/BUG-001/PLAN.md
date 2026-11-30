# BUG-001 Implementation Plan

```json
{
  "featureId": "BUG-001",
  "tasks": [
    {
      "id": "TASK-001",
      "description": "Write the failing regression test: inject a backwards clock step mid-mission and assert remaining budget never increases (it can today — the test must fail first)",
      "acceptanceCriteria": [
        "The test injects a Date.now that steps backwards between two budget checks",
        "The test asserts the consumed budget never decreases"
      ],
      "verification": {
        "command": [
          "node",
          "--experimental-vm-modules",
          "node_modules/jest/bin/jest.js",
          "tests/orchestration/mission-budget.test.ts",
          "--maxWorkers=2"
        ],
        "expectedStatus": "failed"
      },
      "dependencies": [],
      "likelyFiles": ["tests/orchestration/mission-budget.test.ts"],
      "estimatedScope": "s",
      "risk": "low"
    },
    {
      "id": "TASK-002",
      "description": "Fix the clock: default to a monotonic source (performance.now) or pin the wall-clock semantics with an evidence note in the module; the injected backwards/forwards step tests pass",
      "acceptanceCriteria": [
        "Remaining budget never increases on a backwards step",
        "No false budget_exhausted on a forward step",
        "The orchestration and multiagent suites stay green"
      ],
      "verification": {
        "command": [
          "node",
          "--experimental-vm-modules",
          "node_modules/jest/bin/jest.js",
          "tests/orchestration/",
          "tests/multiagent/",
          "--maxWorkers=2"
        ],
        "expectedStatus": "passed"
      },
      "dependencies": ["TASK-001"],
      "likelyFiles": ["src/orchestration/mission/mission-budget.ts"],
      "estimatedScope": "s",
      "risk": "low"
    }
  ],
  "edges": [
    {
      "from": "TASK-001",
      "to": "TASK-002",
      "reason": "The red tests define the monotonic behavior the fix must satisfy"
    }
  ],
  "verticalSlices": [["TASK-001", "TASK-002"]]
}
```
