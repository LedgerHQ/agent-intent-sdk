---
"@ledgerhq/agent-intent-sdk": minor
---

Accept enrollment and recovery links whose `source` this SDK does not list yet, so an app older than its agent CLI still enrolls the agent. Links now check the source's shape (`isAgentSourceFormat`: lowercase letters, digits and dashes, up to `AGENT_SOURCE_MAX_LENGTH`, 32), and a source outside it is `malformed` with an `invalid-value` issue on `source`. The `unsupported-source` reason is gone. `AgentEnrollmentRequest["source"]`, `AgentRecoveryRequest["source"]` and `AgentRecoverySource` are now `string`: the signed value, to save as is and to show only through `toKnownAgentSource`, which maps an unlisted source to `other`. `AgentSource` stays the list of supported sources.
