# BUG-004 Implementation Plan

```json
{
  "featureId": "BUG-004",
  "tasks": [
    {
      "id": "TASK-001",
      "description": "Write the resolution-outcome matrix test asserting the SPEC §10 class per outcome (if every case already passes, the classification is already correct — record the not-a-defect verdict instead of forcing a red)",
      "acceptanceCriteria": [
        "The matrix covers disabled, stale env, present env, homedir, cwd-sibling, none",
        "Each outcome asserts its expected SPEC §10 class"
      ],
      "verification": {
        "command": [
          "node",
          "--experimental-vm-modules",
          "node_modules/jest/bin/jest.js",
          "tests/multiagent/kit-adapter.test.ts",
          "--maxWorkers=2"
        ],
        "expectedStatus": "failed"
      },
      "dependencies": [],
      "likelyFiles": ["tests/multiagent/kit-adapter.test.ts"],
      "estimatedScope": "s",
      "risk": "low"
    },
    {
      "id": "TASK-002",
      "description": "Align the resolution outcomes with their SPEC §10 classes (or document the pinned not-a-defect verdict in the module), keeping the adapter contract fail-closed",
      "acceptanceCriteria": [
        "The matrix passes (or the not-a-defect verdict is recorded with evidence)",
        "The kit-adapter suite stays green"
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
      "likelyFiles": ["src/tools/sdlc-tools.ts"],
      "estimatedScope": "s",
      "risk": "low"
    }
  ],
  "edges": [
    {
      "from": "TASK-001",
      "to": "TASK-002",
      "reason": "The matrix test defines the classification the fix (or verdict) must satisfy"
    }
  ],
  "verticalSlices": [["TASK-001", "TASK-002"]]
}
```
