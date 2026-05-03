import { describe, test, expect } from "bun:test"
import { calculateTokensPerSecond, calculateTimeToFirstToken, extractMetricsFromMessages } from "../src/metrics"

describe("calculateTokensPerSecond", () => {
  test("returns correct TPS for normal values", () => {
    expect(calculateTokensPerSecond(100, 2000)).toBeCloseTo(50, 1)
  })

  test("returns 0 for zero output tokens", () => {
    expect(calculateTokensPerSecond(0, 2000)).toBe(0)
  })

  test("returns 0 for zero duration", () => {
    expect(calculateTokensPerSecond(100, 0)).toBe(0)
  })

  test("handles fractional output", () => {
    expect(calculateTokensPerSecond(50, 3000)).toBeCloseTo(16.7, 0)
  })

  test("handles very fast generation", () => {
    expect(calculateTokensPerSecond(10, 100)).toBeCloseTo(100, 1)
  })

  test("handles negative duration gracefully", () => {
    expect(calculateTokensPerSecond(100, -100)).toBe(0)
  })
})

describe("calculateTimeToFirstToken", () => {
  const makeTextPart = (start?: number, end?: number) =>
    ({
      id: "p1",
      sessionID: "s1",
      messageID: "m1",
      type: "text" as const,
      text: "hello",
      ...(start !== undefined ? { time: { start, ...(end !== undefined ? { end } : {}) } } : {}),
    })

  test("returns TTFT from first text part", () => {
    const parts = [
      { id: "p0", sessionID: "s1", messageID: "m1", type: "step-start" as const },
      makeTextPart(1100),
      { id: "p2", sessionID: "s1", messageID: "m1", type: "text" as const, text: "more", time: { start: 1200 } },
    ]
    expect(calculateTimeToFirstToken(parts, 1000)).toBe(100)
  })

  test("returns null when no text parts have timing", () => {
    const parts = [
      { id: "p0", sessionID: "s1", messageID: "m1", type: "step-start" as const },
      { id: "p1", sessionID: "s1", messageID: "m1", type: "text" as const, text: "hello" },
    ]
    expect(calculateTimeToFirstToken(parts, 1000)).toBeNull()
  })

  test("returns null when no text parts exist", () => {
    const parts = [
      { id: "p0", sessionID: "s1", messageID: "m1", type: "step-start" as const },
      { id: "p1", sessionID: "s1", messageID: "m1", type: "tool" as const, tool: "bash" },
    ]
    expect(calculateTimeToFirstToken(parts, 1000)).toBeNull()
  })
})

describe("extractMetricsFromMessages", () => {
  const makeMessage = (overrides: Record<string, unknown> = {}) => ({
    id: "msg_1",
    sessionID: "sess_abc",
    role: "assistant" as const,
    time: { created: 1000, completed: 5000 },
    modelID: "claude-sonnet-4-20250514",
    providerID: "anthropic",
    cost: 0.003,
    tokens: { input: 450, output: 150, reasoning: 0, cache: { read: 120, write: 0 } },
    finish: "stop",
    ...overrides,
  })

  const makeParts = (textStart?: number): Array<Record<string, unknown>> => [
    { id: "p0", sessionID: "s1", messageID: "m1", type: "step-start" },
    {
      id: "p1",
      sessionID: "s1",
      messageID: "m1",
      type: "text",
      text: "Hello world",
      ...(textStart !== undefined ? { time: { start: textStart } } : {}),
    },
  ]

  test("extracts metrics from completed assistant message", () => {
    const result = extractMetricsFromMessages(
      [{ info: makeMessage(), parts: makeParts(1200) }],
      new Set(),
    )
    expect(result).toHaveLength(1)
    expect(result[0]).toEqual({
      timestamp: expect.any(String),
      projectID: "",
      projectName: "",
      model: "claude-sonnet-4-20250514",
      provider: "anthropic",
      inputTokens: 450,
      cachedInputTokens: 120,
      outputTokens: 150,
      reasoningTokens: 0,
      timeToFirstToken: 200,
      tokensPerSecond: expect.closeTo(37.5, 0),
      duration: 4000,
      cost: 0.003,
      finishReason: "stop",
      sessionID: "sess_abc",
    })
  })

  test("skips already recorded messages", () => {
    const recorded = new Set(["msg_1"])
    const result = extractMetricsFromMessages(
      [{ info: makeMessage(), parts: makeParts(1200) }],
      recorded,
    )
    expect(result).toHaveLength(0)
  })

  test("skips user messages", () => {
    const userMsg = {
      id: "msg_u1",
      sessionID: "sess_abc",
      role: "user" as const,
      time: { created: 1000 },
      parts: [],
    }
    const result = extractMetricsFromMessages(
      [{ info: userMsg, parts: [] }],
      new Set(),
    )
    expect(result).toHaveLength(0)
  })

  test("skips assistant messages without tokens", () => {
    const noTokens = makeMessage({ tokens: undefined })
    const result = extractMetricsFromMessages(
      [{ info: noTokens, parts: makeParts(1200) }],
      new Set(),
    )
    expect(result).toHaveLength(0)
  })

  test("skips assistant messages with zero everything", () => {
    const zeroTokens = makeMessage({ tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } } })
    const result = extractMetricsFromMessages(
      [{ info: zeroTokens, parts: makeParts() }],
      new Set(),
    )
    expect(result).toHaveLength(0)
  })

  test("returns null TTFT when text parts lack timing", () => {
    const result = extractMetricsFromMessages(
      [{ info: makeMessage(), parts: makeParts() }],
      new Set(),
    )
    expect(result[0].timeToFirstToken).toBeNull()
  })

  test("returns null TTFT when no text parts exist (tool-only response)", () => {
    const toolParts = [
      { id: "p0", sessionID: "s1", messageID: "m1", type: "step-start" },
      { id: "p1", sessionID: "s1", messageID: "m1", type: "tool" as const, tool: "bash" },
    ]
    const result = extractMetricsFromMessages(
      [{ info: makeMessage(), parts: toolParts }],
      new Set(),
    )
    expect(result[0].timeToFirstToken).toBeNull()
  })

  test("uses first text part for TTFT even if multiple exist", () => {
    const parts = [
      { id: "p0", sessionID: "s1", messageID: "m1", type: "step-start" },
      { id: "p1", sessionID: "s1", messageID: "m1", type: "text", text: "a", time: { start: 1300 } },
      { id: "p2", sessionID: "s1", messageID: "m1", type: "text", text: "b", time: { start: 1500 } },
    ]
    const result = extractMetricsFromMessages(
      [{ info: makeMessage(), parts }],
      new Set(),
    )
    expect(result[0].timeToFirstToken).toBe(300)
  })

  test("handles missing completed time by using current time", () => {
    const msg = makeMessage({ time: { created: 1000 } })
    const result = extractMetricsFromMessages(
      [{ info: msg, parts: makeParts(1200) }],
      new Set(),
    )
    expect(result[0].duration).toBeGreaterThan(0)
  })

  test("extracts multiple messages from the same session", () => {
    const msg1 = makeMessage({ id: "msg_1" })
    const msg2 = makeMessage({ id: "msg_2", time: { created: 6000, completed: 8000 }, tokens: { input: 100, output: 50, reasoning: 0, cache: { read: 0, write: 0 } } })
    const result = extractMetricsFromMessages(
      [
        { info: msg1, parts: makeParts(1200) },
        { info: msg2, parts: makeParts(6500) },
      ],
      new Set(),
    )
    expect(result).toHaveLength(2)
    expect(result[0].sessionID).toBe("sess_abc")
    expect(result[1].sessionID).toBe("sess_abc")
  })

  test("uses reasoning part for TTFT when it precedes text", () => {
    const parts = [
      { id: "p0", sessionID: "s1", messageID: "m1", type: "step-start" },
      { id: "p1", sessionID: "s1", messageID: "m1", type: "reasoning", text: "thinking...", time: { start: 1050 } },
      { id: "p2", sessionID: "s1", messageID: "m1", type: "text", text: "answer", time: { start: 2000 } },
    ]
    const result = extractMetricsFromMessages(
      [{ info: makeMessage(), parts }],
      new Set(),
    )
    expect(result[0].timeToFirstToken).toBe(50)
  })
})
