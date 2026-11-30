# BUG-007 Implementation Plan

```json
{
  "featureId": "BUG-007",
  "tasks": [
    {
      "id": "TASK-001",
      "description": "Write the failing regression test: the id derivation fixture matrix (trailing '/', trailing '\\\\', double separator) must yield the real mission id (it yields 'unknown' today)",
      "acceptanceCriteria": [
        "The matrix covers trailing '/', trailing '\\\\', double separator, and the well-formed case",
        "The test asserts the real mission id in every case"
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
      "description": "Normalize the mission directory path before deriving the id (or filter empty segments), so trailing separators never mask the id",
      "acceptanceCriteria": ["Every fixture case yields the real id", "The pilot-report suite stays green"],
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
      "reason": "The red fixture matrix defines the derivation the fix must satisfy"
    }
  ],
  "verticalSlices": [["TASK-001", "TASK-002"]]
}
```
