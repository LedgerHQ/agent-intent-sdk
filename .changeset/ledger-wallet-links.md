---
"@ledgerhq/agent-intent-sdk": minor
---

Add `AGENT_INTENT_LEDGER_WALLET_URL` (`ledgerwallet://agent-intent/`) and an `appUrl` option to `createAgentIntentClient`, so enrollment, recovery and intent links can open Ledger Wallet instead of the Agent Intent web app; `buildAgentSetupPrompt` names Ledger Wallet for it. `createAgentEnrollmentUrl`, `createAgentRecoveryUrl` and `buildAgentSetupPrompt` now throw `AgentIntentSdkError` for any other URL, including one with credentials, without repeating it. Intent links keep the app's host even when the BFF's path starts with `//`.
