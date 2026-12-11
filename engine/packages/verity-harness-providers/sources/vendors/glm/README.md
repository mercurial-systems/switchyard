# GLM on Bedrock

`GlmProvider` serves GLM 5.3 through Bedrock Runtime's OpenAI-compatible Chat Completions endpoint.
It accepts existing Bedrock bearer-token and AWS credentials. There is no direct Z.ai provider or
Mantle transport.

```text
GlmProvider -> shared Chat Completions session -> Bedrock Runtime
     |
     +-- prompts/   the engine's own compaction instructions
     +-- impl/      native summary formatting and continuation
```

Canonical model ID: `zai/glm-5.3`. US source regions select `us.zai.glm-5.3`; other regions select
`global.zai.glm-5.3`. Explicit profile IDs are accepted. The unprefixed native ID cannot be used
for on-demand inference; AWS requires a cross-region inference profile and eligible account.

GLM 5.3 supports text input, tool calls, structured output, and streamed reasoning. Reasoning effort
is `low`, `high`, or `max`, with `max` as the default. Replay assistant reasoning on tool turns.
Its documented context window is 1M tokens and its maximum output is 128k tokens.

Reference: the [AWS model card](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-zai-glm-5-3.html).

Z.ai does not publish a GLM coding system prompt. The system prompt, runtime environment, tools,
skills, and other conditional sections are caller-owned; this provider preserves caller-supplied
content and supplies only its own compaction instructions.
