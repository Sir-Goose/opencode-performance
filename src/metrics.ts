export type MetricsRecord = {
  timestamp: string
  projectID: string
  projectName: string
  model: string
  provider: string
  inputTokens: number
  cachedInputTokens: number
  outputTokens: number
  reasoningTokens: number
  timeToFirstToken: number | null
  tokensPerSecond: number
  duration: number
  cost: number
  finishReason: string
  sessionID: string
}

export function calculateTokensPerSecond(outputTokens: number, durationMs: number): number {
  if (outputTokens <= 0 || durationMs <= 0) return 0
  const seconds = durationMs / 1000
  return Math.round((outputTokens / seconds) * 10) / 10
}

export function calculateTimeToFirstToken(
  parts: Array<{ type: string; time?: { start: number } }>,
  assistantCreated: number,
): number | null {
  let firstTokenTime: number | null = null
  for (const part of parts) {
    if ((part.type === "text" || part.type === "reasoning") && part.time?.start != null) {
      if (firstTokenTime === null || part.time.start < firstTokenTime) {
        firstTokenTime = part.time.start
      }
    }
  }
  if (firstTokenTime === null) return null
  return firstTokenTime - assistantCreated
}

export function isMessageWithTokens(msg: {
  role?: string
  tokens?: { input: number; output: number }
}): boolean {
  if (msg.role !== "assistant") return false
  if (!msg.tokens) return false
  const { input, output } = msg.tokens
  return input > 0 || output > 0
}

export function extractMetricsFromMessages(
  messages: Array<{
    info: {
      id: string
      role?: string
      sessionID?: string
      time?: { created: number; completed?: number }
      modelID?: string
      providerID?: string
      cost?: number
      tokens?: { input: number; output: number; reasoning: number; cache: { read: number; write: number } }
      finish?: string
    }
    parts: Array<{ type: string; time?: { start: number } }>
  }>,
  recordedIds: Set<string>,
  project?: { id: string; name: string },
): MetricsRecord[] {
  const results: MetricsRecord[] = []
  for (const msg of messages) {
    if (!isMessageWithTokens(msg.info)) continue
    if (recordedIds.has(msg.info.id)) continue
    recordedIds.add(msg.info.id)

    const tokens = msg.info.tokens!
    const duration = (msg.info.time?.completed ?? Date.now()) - (msg.info.time?.created ?? Date.now())
    const tokensPerSecond = calculateTokensPerSecond(tokens.output, duration)
    const timeToFirstToken = calculateTimeToFirstToken(msg.parts, msg.info.time?.created ?? Date.now())

    results.push({
      timestamp: new Date(msg.info.time?.created ?? Date.now()).toISOString(),
      projectID: project?.id ?? "",
      projectName: project?.name ?? "",
      model: msg.info.modelID ?? "",
      provider: msg.info.providerID ?? "",
      inputTokens: tokens.input,
      cachedInputTokens: tokens.cache.read,
      outputTokens: tokens.output,
      reasoningTokens: tokens.reasoning,
      timeToFirstToken,
      tokensPerSecond,
      duration,
      cost: msg.info.cost ?? 0,
      finishReason: msg.info.finish ?? "unknown",
      sessionID: msg.info.sessionID ?? "",
    })
  }
  return results
}
