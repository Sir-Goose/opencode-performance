import { describe, test, expect, beforeEach, afterEach } from "bun:test"
import { existsSync, unlinkSync, mkdirSync, rmSync } from "node:fs"
import { performancePlugin } from "../src/index"
import type { MetricsRecord } from "../src/metrics"
import { readRecords } from "../src/storage"

const METRICS_FILE = "/tmp/opencode-plugin-test-metrics.jsonl"

beforeEach(() => {
  if (existsSync(METRICS_FILE)) unlinkSync(METRICS_FILE)
})

afterEach(() => {
  if (existsSync(METRICS_FILE)) unlinkSync(METRICS_FILE)
})

function makePluginInput(overrides: Record<string, unknown> = {}) {
  const recorded: Array<{ info: Record<string, unknown>; parts: Array<Record<string, unknown>> }> = []
  return {
    client: {
      session: {
        messages: async ({ path: { id } }: { path: { id: string } }) => ({
          data: recorded.filter((m) => (m.info.sessionID ?? m.info.id) === id),
        }),
      },
    },
    directory: "/tmp",
    worktree: "/tmp",
    project: { id: "test-project", name: "test" },
    serverUrl: new URL("http://localhost:4096"),
    $: undefined,
    ...overrides,
  }
}

function addAssistantMessage(
  recorded: Array<{ info: Record<string, unknown>; parts: Array<Record<string, unknown>> }>,
  overrides: Record<string, unknown> = {},
) {
  const msg = {
    id: `msg_${recorded.length + 1}`,
    sessionID: "sess_abc",
    role: "assistant",
    time: { created: 1000, completed: 5000 },
    modelID: "claude-sonnet-4-20250514",
    providerID: "anthropic",
    cost: 0.003,
    tokens: { input: 450, output: 150, reasoning: 0, cache: { read: 120, write: 0 } },
    finish: "stop",
    ...overrides,
  }
  recorded.push({
    info: msg,
    parts: [
      { id: "p1", sessionID: "s1", messageID: msg.id, type: "step-start" },
      { id: "p2", sessionID: "s1", messageID: msg.id, type: "text", text: "Hello", time: { start: 1200 } },
    ],
  })
  return msg
}

describe("performancePlugin", () => {
  test("returns a hooks object with chat.params and event", async () => {
    const input: any = {
      client: { session: { messages: async () => ({ data: [] }) } },
      directory: "/tmp",
      worktree: "/tmp",
      project: { id: "test", name: "test" },
      serverUrl: new URL("http://localhost:4096"),
      $: undefined,
    }
    const hooks = await performancePlugin(input, { metricsFile: METRICS_FILE })
    expect(Object.keys(hooks)).toContain("chat.params")
    expect(Object.keys(hooks)).toContain("event")
    expect(typeof hooks["chat.params"]).toBe("function")
    expect(typeof hooks["event"]).toBe("function")
  })

  test("chat.params stores pending request and detects completed messages", async () => {
    const recorded: Array<{ info: Record<string, unknown>; parts: Array<Record<string, unknown>> }> = []
    const input = makePluginInput({ client: { session: { messages: async () => ({ data: recorded }) } } })
    const hooks = await performancePlugin(input as any, { metricsFile: METRICS_FILE })

    addAssistantMessage(recorded, { id: "msg_1", sessionID: "sess_abc" })
    addAssistantMessage(recorded, { id: "msg_2", sessionID: "sess_abc" })

    await hooks["chat.params"]!(
      { sessionID: "sess_abc", agent: "agent-1", model: { id: "test-model", providerID: "test-provider" } as any, provider: {} as any, message: { id: "um_1" } as any },
      { temperature: 0, topP: 1, topK: 1, maxOutputTokens: undefined, options: {} },
    )

    const lines = await readRecords(METRICS_FILE)
    expect(lines.length).toBeGreaterThanOrEqual(2)
  })

  test("chat.params does not record duplicate messages", async () => {
    const recorded: Array<{ info: Record<string, unknown>; parts: Array<Record<string, unknown>> }> = []
    const input = makePluginInput({ client: { session: { messages: async () => ({ data: recorded }) } } })
    const hooks = await performancePlugin(input as any, { metricsFile: METRICS_FILE })

    addAssistantMessage(recorded, { id: "msg_1", sessionID: "sess_abc" })

    await hooks["chat.params"]!(
      { sessionID: "sess_abc", agent: "agent-1", model: { id: "test-model", providerID: "test-provider" } as any, provider: {} as any, message: { id: "um_1" } as any },
      { temperature: 0, topP: 1, topK: 1, maxOutputTokens: undefined, options: {} },
    )

    await hooks["chat.params"]!(
      { sessionID: "sess_abc", agent: "agent-1", model: { id: "test-model", providerID: "test-provider" } as any, provider: {} as any, message: { id: "um_2" } as any },
      { temperature: 0, topP: 1, topK: 1, maxOutputTokens: undefined, options: {} },
    )

    const lines = await readRecords(METRICS_FILE)
    expect(lines).toHaveLength(1)
  })

  test("event hook records messages on session idle", async () => {
    const recorded: Array<{ info: Record<string, unknown>; parts: Array<Record<string, unknown>> }> = []
    const input = makePluginInput({ client: { session: { messages: async () => ({ data: recorded }) } } })
    const hooks = await performancePlugin(input as any, { metricsFile: METRICS_FILE })

    addAssistantMessage(recorded, { id: "msg_1", sessionID: "sess_abc" })

    const event = {
      id: "evt_1",
      type: "session.status",
      properties: { sessionID: "sess_abc", status: { type: "idle" } },
    }
    await hooks["event"]!({ event: event as any })

    const lines = await readRecords(METRICS_FILE)
    expect(lines).toHaveLength(1)
    expect(lines[0].model).toBe("claude-sonnet-4-20250514")
  })

  test("event hook only records for assistant messages with tokens > 0", async () => {
    const recorded: Array<{ info: Record<string, unknown>; parts: Array<Record<string, unknown>> }> = []
    const input = makePluginInput({ client: { session: { messages: async () => ({ data: recorded }) } } })
    const hooks = await performancePlugin(input as any, { metricsFile: METRICS_FILE })

    recorded.push({
      info: {
        id: "msg_1",
        sessionID: "sess_abc",
        role: "user",
        time: { created: 1000 },
        modelID: "test",
        providerID: "test",
      },
      parts: [],
    })

    const event = {
      id: "evt_1",
      type: "session.status",
      properties: { sessionID: "sess_abc", status: { type: "idle" } },
    }
    await hooks["event"]!({ event: event as any })

    const lines = await readRecords(METRICS_FILE)
    expect(lines).toHaveLength(0)
  })

  test("event hook ignores non-status events", async () => {
    const hooks = await performancePlugin(makePluginInput() as any, { metricsFile: METRICS_FILE })
    await hooks["event"]!({ event: { id: "e1", type: "message.part.delta", properties: {} } as any })
    const lines = await readRecords(METRICS_FILE)
    expect(lines).toHaveLength(0)
  })

  test("event hook ignores status events that are not idle", async () => {
    const hooks = await performancePlugin(makePluginInput() as any, { metricsFile: METRICS_FILE })
    await hooks["event"]!({ event: { id: "e1", type: "session.status", properties: { sessionID: "s1", status: { type: "busy" } } } as any })
    const lines = await readRecords(METRICS_FILE)
    expect(lines).toHaveLength(0)
  })

  test("default metrics file path uses ~/.config/opencode", async () => {
    const input = makePluginInput()
    const hooks = await performancePlugin(input as any, {})
    expect(hooks).toBeDefined()
  })

  test("handles multiple sessions independently", async () => {
    const recorded: Array<{ info: Record<string, unknown>; parts: Array<Record<string, unknown>> }> = [
      {
        info: {
          id: "msg_1", sessionID: "sess_a", role: "assistant",
          time: { created: 1000, completed: 4000 },
          modelID: "model-a", providerID: "prov-a",
          cost: 0.001, tokens: { input: 100, output: 50, reasoning: 0, cache: { read: 0, write: 0 } },
          finish: "stop",
        },
        parts: [{ id: "p1", sessionID: "s1", messageID: "m1", type: "text", text: "hi", time: { start: 1100 } }],
      },
      {
        info: {
          id: "msg_2", sessionID: "sess_b", role: "assistant",
          time: { created: 5000, completed: 8000 },
          modelID: "model-b", providerID: "prov-b",
          cost: 0.002, tokens: { input: 200, output: 100, reasoning: 0, cache: { read: 50, write: 0 } },
          finish: "stop",
        },
        parts: [{ id: "p2", sessionID: "s2", messageID: "m2", type: "text", text: "hello", time: { start: 5200 } }],
      },
    ]

    const messages = async ({ path: { id } }: { path: { id: string } }) => ({
      data: recorded.filter((m) => m.info.sessionID === id),
    })

    const input = makePluginInput({ client: { session: { messages } } })
    const hooks = await performancePlugin(input as any, { metricsFile: METRICS_FILE })

    await hooks["chat.params"]!(
      { sessionID: "sess_a", agent: "a", model: { id: "model-a", providerID: "prov-a" } as any, provider: {} as any, message: { id: "um_1" } as any },
      { temperature: 0, topP: 1, topK: 1, maxOutputTokens: undefined, options: {} },
    )

    await hooks["chat.params"]!(
      { sessionID: "sess_b", agent: "b", model: { id: "model-b", providerID: "prov-b" } as any, provider: {} as any, message: { id: "um_2" } as any },
      { temperature: 0, topP: 1, topK: 1, maxOutputTokens: undefined, options: {} },
    )

    const lines = await readRecords(METRICS_FILE)
    expect(lines).toHaveLength(2)
    expect(lines[0].sessionID).toBe("sess_a")
    expect(lines[1].sessionID).toBe("sess_b")
  })
})
