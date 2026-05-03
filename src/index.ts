import { join } from "node:path"
import { homedir } from "node:os"
import type { Plugin, Hooks, PluginInput, PluginOptions } from "@opencode-ai/plugin"
import { appendRecord } from "./storage"
import { extractMetricsFromMessages } from "./metrics"

const CONFIG_DIR = join(homedir(), ".config", "opencode")

async function performancePlugin(input: PluginInput, options?: PluginOptions): Promise<Hooks> {
  const metricsFile =
    (options as Record<string, unknown>)?.metricsFile as string | undefined ??
    join(CONFIG_DIR, "performance-metrics.jsonl")

  const recordedMessageIds = new Set<string>()

  const project = input.project ? { id: input.project.id, name: input.project.name ?? input.project.id } : undefined

  async function checkAndRecord(sessionID: string): Promise<void> {
    try {
      const response = await input.client.session.messages({ path: { id: sessionID } })
      const messages = (response as any)?.data ?? response ?? []
      const records = extractMetricsFromMessages(messages as any, recordedMessageIds, project)
      for (const record of records) {
        await appendRecord(metricsFile, record)
      }
    } catch {
    }
  }

  return {
    "chat.params": async (chatInput, _chatOutput) => {
      await checkAndRecord(chatInput.sessionID)
    },

    "event": async (eventInput) => {
      const busEvent = eventInput.event

      if (busEvent.type !== "session.status") return

      const properties = busEvent.properties as Record<string, unknown>
      const status = properties.status as Record<string, unknown> | undefined

      if (status?.type !== "idle") return

      const sessionID = properties.sessionID as string
      if (!sessionID) return

      await checkAndRecord(sessionID)
    },
  }
}

export default performancePlugin
export { performancePlugin }
export { performancePlugin as server }
