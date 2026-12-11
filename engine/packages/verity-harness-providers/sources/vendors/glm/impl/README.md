# GLM compaction continuation

```text
summary output -> markup formatter -> checkpoint + continuation
```

`createGlmCompactedContext` drops the analysis block, keeps the summary, and appends the engine's
continuation text. The replacement is explicit, keeps the system instructions unchanged, and
does not mutate the caller's history.
