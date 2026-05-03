import { describe, test, expect, beforeEach, afterEach } from "bun:test"
import { existsSync, unlinkSync, rmSync } from "node:fs"
import { appendRecord, readRecords } from "../src/storage"
import type { MetricsRecord } from "../src/metrics"

const TEST_FILE = "/tmp/opencode-metrics-test.jsonl"

beforeEach(() => {
  if (existsSync(TEST_FILE)) unlinkSync(TEST_FILE)
})

afterEach(() => {
  if (existsSync(TEST_FILE)) unlinkSync(TEST_FILE)
})

const sampleRecord: MetricsRecord = {
  timestamp: "2026-05-03T12:00:00.000Z",
  projectID: "test-project",
  projectName: "test",
  model: "claude-sonnet-4-20250514",
  provider: "anthropic",
  inputTokens: 450,
  cachedInputTokens: 120,
  outputTokens: 150,
  reasoningTokens: 0,
  timeToFirstToken: 200,
  tokensPerSecond: 37.5,
  duration: 4000,
  cost: 0.003,
  finishReason: "stop",
  sessionID: "sess_abc",
}

describe("appendRecord", () => {
  test("creates file and appends a JSON line", async () => {
    await appendRecord(TEST_FILE, sampleRecord)
    const lines = await readRecords(TEST_FILE)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toEqual(sampleRecord)
  })

  test("appends multiple records", async () => {
    await appendRecord(TEST_FILE, sampleRecord)
    await appendRecord(TEST_FILE, { ...sampleRecord, sessionID: "sess_def", model: "gpt-4" })
    await appendRecord(TEST_FILE, { ...sampleRecord, sessionID: "sess_ghi", outputTokens: 300 })

    const lines = await readRecords(TEST_FILE)
    expect(lines).toHaveLength(3)
    expect(lines[0].sessionID).toBe("sess_abc")
    expect(lines[1].sessionID).toBe("sess_def")
    expect(lines[1].model).toBe("gpt-4")
    expect(lines[2].outputTokens).toBe(300)
  })

  test("creates parent directories if needed", async () => {
    const deepDir = "/tmp/opencode-metrics-test/deep/nested"
    const deepPath = `${deepDir}/metrics.jsonl`
    try {
      await appendRecord(deepPath, sampleRecord)
      const lines = await readRecords(deepPath)
      expect(lines).toHaveLength(1)
      expect(lines[0].model).toBe("claude-sonnet-4-20250514")
    } finally {
      rmSync("/tmp/opencode-metrics-test", { recursive: true, force: true })
    }
  })

  test("handles concurrent appends", async () => {
    const promises = Array.from({ length: 10 }, (_, i) =>
      appendRecord(TEST_FILE, { ...sampleRecord, sessionID: `sess_${i}`, outputTokens: i * 10 }),
    )
    await Promise.all(promises)

    const lines = await readRecords(TEST_FILE)
    expect(lines).toHaveLength(10)
    const sessionIDs = lines.map((l) => l.sessionID).sort()
    for (let i = 0; i < 10; i++) expect(sessionIDs).toContain(`sess_${i}`)
  })

  test("round-trips all numeric fields", async () => {
    const precise: MetricsRecord = {
      timestamp: "2026-01-15T08:30:00.000Z",
      model: "deepseek-v4-pro-precision",
      provider: "crofai",
      inputTokens: 12345,
      cachedInputTokens: 678,
      outputTokens: 9876,
      reasoningTokens: 500,
      timeToFirstToken: 1500,
      tokensPerSecond: 6.58,
      duration: 1500000,
      cost: 0.123456,
      finishReason: "stop",
      sessionID: "sess_precision",
    }
    await appendRecord(TEST_FILE, precise)
    const lines = await readRecords(TEST_FILE)
    expect(lines[0]).toEqual(precise)
  })
})

describe("readRecords", () => {
  test("returns empty array for non-existent file", async () => {
    const lines = await readRecords("/tmp/nonexistent-file.jsonl")
    expect(lines).toEqual([])
  })

  test("parses valid JSON lines, skips invalid", async () => {
    const encoder = new TextEncoder()
    const file = Bun.file(TEST_FILE)
    const writer = file.writer()
    writer.write(encoder.encode(JSON.stringify(sampleRecord) + "\n"))
    writer.write(encoder.encode("not valid json\n"))
    writer.write(encoder.encode(JSON.stringify({ ...sampleRecord, sessionID: "sess_2" }) + "\n"))
    writer.write(encoder.encode("also invalid\n"))
    writer.end()

    const lines = await readRecords(TEST_FILE)
    expect(lines).toHaveLength(2)
    expect(lines[0].sessionID).toBe("sess_abc")
    expect(lines[1].sessionID).toBe("sess_2")
  })

  test("skips empty lines", async () => {
    const encoder = new TextEncoder()
    const file = Bun.file(TEST_FILE)
    const writer = file.writer()
    writer.write(encoder.encode("\n"))
    writer.write(encoder.encode(JSON.stringify(sampleRecord) + "\n"))
    writer.write(encoder.encode("\n"))
    writer.write(encoder.encode("\n"))
    writer.end()

    const lines = await readRecords(TEST_FILE)
    expect(lines).toHaveLength(1)
  })
})
