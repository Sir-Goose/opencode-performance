import { mkdir, appendFile, readFile } from "node:fs/promises"
import { dirname } from "node:path"
import type { MetricsRecord } from "./metrics"

export async function appendRecord(filePath: string, record: MetricsRecord): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true })
  const line = JSON.stringify(record) + "\n"
  await appendFile(filePath, line, "utf-8")
}

export async function readRecords(filePath: string): Promise<MetricsRecord[]> {
  try {
    const text = await readFile(filePath, "utf-8")
    if (!text) return []
    const lines = text.split("\n")
    const records: MetricsRecord[] = []
    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed) continue
      try {
        records.push(JSON.parse(trimmed) as MetricsRecord)
      } catch {
        continue
      }
    }
    return records
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return []
    throw err
  }
}
