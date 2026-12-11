# verity-harness-worklets

The typed SDK available inside worklet processes. It connects to the private per-worklet Verity Harness
socket, registers TypeBox-defined tools, reports readiness and status, and receives tool calls.

Verity Harness ships the matching built SDK with its worklet runtime. Worklet source imports
`@verity-harness/worklets`; individual worklets do not vendor or install this package.
