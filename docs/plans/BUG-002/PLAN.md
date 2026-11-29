# BUG-002 Implementation Plan

```json
{
  "featureId": "BUG-002",
  "tasks": [
    {
      "id": "TASK-001",
      "description": "Write the failing regression test: spawn a trap-ignoring child through the adapter's timeout path and assert the process is reaped (it is not today — the test must fail first)",
      "acceptanceCriteria": [
        "The regression test exists in tests/multiagent/kit-adapter.test.ts and spawns a child that traps SIGTERM",
        "The test asserts the child is reaped within the SIGTERM grace period"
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
      "description": "Implement SIGKILL escalation in the adapter's timeout race after the SIGTERM grace period, so a trap-ignoring child is reaped deterministically",
      "acceptanceCriteria": [
        "The timeout path escalates to SIGKILL after the existing SIGTERM grace",
        "The regression test from TASK-001 passes",
        "The full adapter suite stays green"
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
      "likelyFiles": ["src/domains/agentic-sdlc-kit/adapter.ts"],
      "estimatedScope": "s",
      "risk": "low"
    }
  ],
  "edges": [
    {
      "from": "TASK-001",
      "to": "TASK-002",
      "reason": "The red test defines the reap behavior the fix must satisfy"
    }
  ],
  "verticalSlices": [["TASK-001", "TASK-002"]]
}
```
