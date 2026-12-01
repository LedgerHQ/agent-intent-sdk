---
"@ledgerhq/agent-intent-sdk": minor
---

Add `createAgentIntentReviewerClient`, the BFF client the user's app uses to review intents and manage agent profiles; `AgentIntentRecord` gains the BFF's optional `context`, and a malformed `context` now fails the record, in the agent client's listing too.
