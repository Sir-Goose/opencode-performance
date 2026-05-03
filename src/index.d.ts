import type { Plugin, PluginModule } from "@opencode-ai/plugin"
declare const server: Plugin
declare const plugin: PluginModule & { id: string }
export default plugin
export { server }
