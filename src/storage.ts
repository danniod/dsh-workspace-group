/** Persistence of group spaces through ctx.storageDomain (zod 4 schemas). */
import { z } from 'zod'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { Domain, DomainGlobalSpec, KvTable } from '@deepseek-ai/dsh-storage-domain'
import { STORAGE_DOMAIN, type GroupSpaceGlobal, type GroupSpaceRecord } from './contract.js'

/** Zod schema for one persisted group space record. */
export const groupSpaceRecordSchema: z.ZodType<GroupSpaceRecord> = z.object({
  id: z.string(),
  name: z.string(),
  path: z.string(),
  archived: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
})

/** Zod schema for the persisted global singleton. */
export const groupSpaceGlobalSchema: z.ZodType<GroupSpaceGlobal> = z.object({
  defaultGroupSpaceId: z.string().optional(),
  lastPickerDirectory: z.string().optional(),
  importInitialized: z.boolean().optional(),
})

type DomainTableValueSchema<T> = Parameters<typeof domainTable<string, T>>[0]
type DomainGlobalValueSchema<T> = DomainGlobalSpec<T>['schema']

/**
 * Domain declaration opened via ctx.storageDomain.open(). The casts bridge the
 * duplicate zod copies (root 4.6.7 vs dsh-storage-domain's nested 4.6.6);
 * both are zod 4 schemas and parse identically at runtime.
 */
export const groupSpaceDomainSpec = defineDomain({
  name: STORAGE_DOMAIN,
  version: 1,
  global: {
    schema: groupSpaceGlobalSchema as unknown as DomainGlobalValueSchema<GroupSpaceGlobal>,
    initial: {},
  },
  tables: {
    groups: domainTable<string, GroupSpaceRecord>(
      groupSpaceRecordSchema as unknown as DomainTableValueSchema<GroupSpaceRecord>,
    ),
  },
})

/** Typed handle for the opened group-space domain. */
export type GroupSpaceDomain = Domain<typeof groupSpaceDomainSpec>

/** Storage abstraction used by GroupSpaceService (in-memory fakes implement this). */
export interface GroupSpaceStore {
  listRecords(): GroupSpaceRecord[]
  getRecord(id: string): GroupSpaceRecord | undefined
  putRecord(record: GroupSpaceRecord): Promise<void>
  deleteRecord(id: string): Promise<boolean>
  getGlobal(): GroupSpaceGlobal
  setGlobal(global: GroupSpaceGlobal): Promise<void>
  subscribe(listener: () => void): () => void
  close(): Promise<void>
}

/**
 * Storage-domain backed store. Writes are durable before promises resolve; a
 * notification fires after every successful write.
 */
export class DomainGroupSpaceStore implements GroupSpaceStore {
  private readonly domain: GroupSpaceDomain
  private readonly table: KvTable<string, GroupSpaceRecord>
  private readonly listeners = new Set<() => void>()

  constructor(domain: GroupSpaceDomain) {
    this.domain = domain
    this.table = domain.table('groups')
  }

  listRecords(): GroupSpaceRecord[] {
    return [...this.table.entries()].map(([, record]) => record)
  }

  getRecord(id: string): GroupSpaceRecord | undefined {
    return this.table.get(id)
  }

  async putRecord(record: GroupSpaceRecord): Promise<void> {
    await this.table.put(record.id, record)
    this.notify()
  }

  async deleteRecord(id: string): Promise<boolean> {
    const deleted = await this.table.delete(id)
    if (deleted) this.notify()
    return deleted
  }

  getGlobal(): GroupSpaceGlobal {
    return this.domain.global.get()
  }

  async setGlobal(global: GroupSpaceGlobal): Promise<void> {
    await this.domain.global.set(global)
    this.notify()
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  async close(): Promise<void> {
    await this.domain.close()
  }

  private notify(): void {
    for (const listener of [...this.listeners]) {
      try {
        listener()
      } catch {
        // listener failures must never break a durable write
      }
    }
  }
}
