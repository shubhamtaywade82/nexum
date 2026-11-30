# REF-001 Implementation Plan

```json
{
  "featureId": "REF-001",
  "tasks": [
    {
      "id": "TASK-001",
      "description": "Capture the safety net before the move: run and pin the suites that cover the extracted region (tests/multiagent/ + tests/architecture/), confirming every current test is green so the extraction is provably behavior-preserving",
      "acceptanceCriteria": [
        "The covering suites are identified and run green before any move",
        "Any coverage gap in the extraction region is named before the move"
      ],
      "verification": {
        "command": [
          "node",
          "--experimental-vm-modules",
          "node_modules/jest/bin/jest.js",
          "tests/multiagent/",
          "tests/architecture/",
          "--maxWorkers=2"
        ],
        "expectedStatus": "passed"
      },
      "dependencies": [],
      "likelyFiles": ["src/orchestration/mission/mission-coordinator.ts"],
      "estimatedScope": "xs",
      "risk": "low"
    },
    {
      "id": "TASK-002",
      "description": "Perform the extraction (at least ~200 lines move out of mission-coordinator.ts) with import rewiring only — no logic changes — keeping every suite green untouched",
      "acceptanceCriteria": [
        "The new module holds the extracted region and the original file imports it",
        "Every covering suite stays green with no test edits",
        "tsc, eslint, and prettier stay clean"
      ],
      "verification": {
        "command": [
          "node",
          "--experimental-vm-modules",
          "node_modules/jest/bin/jest.js",
          "tests/multiagent/",
          "tests/architecture/",
          "--maxWorkers=2"
        ],
        "expectedStatus": "passed"
      },
      "dependencies": ["TASK-001"],
      "likelyFiles": ["src/orchestration/mission/mission-coordinator.ts"],
      "estimatedScope": "m",
      "risk": "low"
    }
  ],
  "edges": [
    {
      "from": "TASK-001",
      "to": "TASK-002",
      "reason": "The pinned green suites are the proof the extraction stays behavior-preserving"
    }
  ],
  "verticalSlices": [["TASK-001", "TASK-002"]]
}
```
