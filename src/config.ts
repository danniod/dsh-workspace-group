/** Plugin configuration contract (Schemastery schema + resolved defaults). */
import Schema from '@deepseek-ai/schemastery'
import { CONFIG_DEFAULTS, type PluginConfig } from './contract.js'

/** Host plugin config. */
export type Config = PluginConfig

/** Schemastery schema for the plugin config; every field carries its default. */
export const Config: Schema<Config> = Schema.object({
  defaultPickerDirectory: Schema.string().default(CONFIG_DEFAULTS.defaultPickerDirectory),
  rememberLastPickerDirectory: Schema.boolean().default(CONFIG_DEFAULTS.rememberLastPickerDirectory),
  batchOperationLimit: Schema.number().min(1).default(CONFIG_DEFAULTS.batchOperationLimit),
})

/** Merge a partial user config with the contract defaults. */
export function resolveConfig(config?: Partial<Config> | undefined): Config {
  const merged: Config = { ...CONFIG_DEFAULTS }
  if (config !== undefined) {
    if (config.defaultPickerDirectory !== undefined) merged.defaultPickerDirectory = config.defaultPickerDirectory
    if (config.rememberLastPickerDirectory !== undefined) merged.rememberLastPickerDirectory = config.rememberLastPickerDirectory
    if (config.batchOperationLimit !== undefined) merged.batchOperationLimit = config.batchOperationLimit
  }
  return merged
}
