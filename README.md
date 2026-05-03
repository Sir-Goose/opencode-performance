# OpenCode Performance Metrics

A server plugin for [OpenCode](https://opencode.ai) that tracks model performance metrics for every LLM request.

## What it tracks

| Metric | Description |
|--------|-------------|
| `timestamp` | When the request started (ISO 8601) |
| `projectID` / `projectName` | Which project made the request |
| `model` | Model ID (e.g. `claude-sonnet-4-20250514`) |
| `provider` | Provider ID (e.g. `anthropic`) |
| `inputTokens` | Input tokens sent to the model |
| `cachedInputTokens` | Input tokens served from cache |
| `outputTokens` | Output tokens generated |
| `reasoningTokens` | Reasoning tokens (if applicable) |
| `timeToFirstToken` | Time to first text/reasoning token (ms) |
| `tokensPerSecond` | Output tokens per second |
| `duration` | Total request duration (ms) |
| `cost` | Estimated dollar cost of the request |
| `finishReason` | Why generation stopped (`stop`, `length`, etc.) |
| `sessionID` | Correlates requests within a session |

## How it works

The plugin uses two existing OpenCode server hooks — no core modifications needed:

- **`chat.params`** fires before each LLM call. After each call completes, the plugin detects newly finished assistant messages and extracts their metrics.
- **`event`** listens for `session.status` with `type: "idle"`, catching any final unrecorded messages when the session finishes.

Metrics are written as **JSONL** (one JSON object per line) so you can analyze them with `jq`, import into SQLite, or pipe into any analytics pipeline.

## Installation

Place `src/index.ts` (or the built `dist/server.js`) in your project's `.opencode/plugins/` directory. OpenCode auto-discovers local plugins in that path.

```bash
mkdir -p .opencode/plugins
cp path/to/opencode-performance/src/index.ts .opencode/plugins/performance-metrics.ts
```

Or symlink it for development:

```bash
ln -s /path/to/opencode-performance/src/index.ts .opencode/plugins/performance-metrics.ts
```

No config changes needed — the plugin is picked up automatically on next launch.

## Data Location

Records are appended to `~/.config/opencode/performance-metrics.jsonl`. Each line is a complete JSON record.

## Analyzing the data

```bash
# Latest 10 requests
tail -10 ~/.config/opencode/performance-metrics.jsonl | jq -s

# Average tokens per second by model
jq -s 'group_by(.model) | map({model: .[0].model, avgTPS: (map(.tokensPerSecond) | add / length)})' \
  ~/.config/opencode/performance-metrics.jsonl

# Total cost by project
jq -s 'group_by(.projectID) | map({project: .[0].projectName, totalCost: (map(.cost) | add)})' \
  ~/.config/opencode/performance-metrics.jsonl

# Export to SQLite for deeper analysis
sqlite3 metrics.db ".mode json" ".import ~/.config/opencode/performance-metrics.jsonl metrics"
```

## Development

```bash
git clone https://github.com/anomalyco/opencode-performance
cd opencode-performance
bun install
bun test        # run tests
bun run build   # build dist/
```

## License

MIT
