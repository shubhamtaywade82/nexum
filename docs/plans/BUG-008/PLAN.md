# BUG-008 Implementation Plan

```json
{
  "featureId": "BUG-008",
  "tasks": [
    {
      "id": "TASK-001",
      "description": "Write the concurrent-start test: same second, same goal, two starts; assert distinct stores and independent journals (if ids are UUID-based this passes immediately — then pin the not-a-defect verdict instead of forcing a red)",
      "acceptanceCriteria": [
        "The test starts two missions concurrently with identical goals",
        "The test asserts two distinct store directories with independent events.jsonl"
      ],
      "verification": {
        "command": [
          "node",
          "--experimental-vm-modules",
          "node_modules/jest/bin/jest.js",
          "tests/multiagent/mission-concurrent-start.test.ts",
          "--maxWorkers=2"
        ],
        "expectedStatus": "failed"
      },
      "dependencies": [],
      "likelyFiles": ["tests/multiagent/mission-concurrent-start.test.ts"],
      "estimatedScope": "s",
      "risk": "low"
    },
    {
      "id": "TASK-002",
      "description": "Guarantee distinct store ids under concurrency (or pin the not-a-defect verdict: the UUID-based id generation is collision-safe, evidenced by the passing test)",
      "acceptanceCriteria": [
        "Concurrent starts never share a store",
        "The mission CLI and coordinator suites stay green"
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
      "reason": "The concurrent-start test defines the distinct-store invariant the fix (or verdict) must satisfy"
    }
  ],
  "verticalSlices": [["TASK-001", "TASK-002"]]
}
```
