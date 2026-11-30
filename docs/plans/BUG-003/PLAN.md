# BUG-003 Implementation Plan

```json
{
  "featureId": "BUG-003",
  "tasks": [
    {
      "id": "TASK-001",
      "description": "Write the failing regression test: a fixture store whose events.jsonl ends in a torn partial line must render a report with the skip surfaced (it does not tolerate/pin this today — the test must fail first)",
      "acceptanceCriteria": [
        "The fixture store has a valid event line followed by a torn partial line",
        "The test asserts the report renders and the partial line is skipped and surfaced"
      ],
      "verification": {
        "command": [
          "node",
          "--experimental-vm-modules",
          "node_modules/jest/bin/jest.js",
          "tests/multiagent/pilot-report.test.ts",
          "--maxWorkers=2"
        ],
        "expectedStatus": "failed"
      },
      "dependencies": [],
      "likelyFiles": ["tests/multiagent/pilot-report.test.ts"],
      "estimatedScope": "s",
      "risk": "low"
    },
    {
      "id": "TASK-002",
      "description": "Implement skip-and-surface handling for a torn trailing events line in the reader used by the pilot report",
      "acceptanceCriteria": [
        "A torn trailing line is skipped and surfaced in the report",
        "The full pilot-report suite stays green"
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
      "likelyFiles": ["src/orchestration/mission/pilot-report.ts"],
      "estimatedScope": "s",
      "risk": "low"
    }
  ],
  "edges": [
    {
      "from": "TASK-001",
      "to": "TASK-002",
      "reason": "The red fixture test defines the torn-line semantics the fix must satisfy"
    }
  ],
  "verticalSlices": [["TASK-001", "TASK-002"]]
}
```
