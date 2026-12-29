---
"@ledgerhq/agent-intent-sdk": minor
---

Add `claude-duet`, `openai-dots` and `venice-ai` to `SUPPORTED_AGENT_SOURCES`, so enrollment, recovery and `resolveAgent` accept them. `AgentSource` gains these values: an exhaustive `Record<AgentSource, …>` or switch must handle them. Apps on earlier versions refuse links with these sources, so update the app before the agent CLI.
