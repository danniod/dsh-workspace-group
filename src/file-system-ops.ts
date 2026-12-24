/** Filesystem operations: realpath/stat/mkdir/readdir/recursive copy/verify/move/remove and picker listing. */
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { promises as fsp } from 'node:fs'
import type { Dirent, Stats } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { ERROR_CODES, type PickerEntry, type PickerListing } from './contract.js'
import { GroupSpaceError } from './errors.js'
import { expandHome, isSameOrDescendant } from './path-utils.js'

/** Minimal stat shape used by the operations layer. */
export interface FsStatLike {
  readonly dev: number
  readonly size: number
  readonly mode?: number
  readonly mtimeMs?: number
  isDirectory(): boolean
  isFile(): boolean
  isSymbolicLink(): boolean
}

/** Minimal directory entry shape. */
export interface FsDirentLike {
  readonly name: string
  isDirectory(): boolean
  isFile(): boolean
  isSymbolicLink(): boolean
}

/** Primitive filesystem surface; tests may inject an in-memory implementation. */
export interface FileSystemPrimitives {
  realpath(p: string): Promise<string>
  stat(p: string): Promise<FsStatLike>
  lstat(p: string): Promise<FsStatLike>
  mkdir(p: string, options: { recursive?: boolean }): Promise<void>
  readdir(p: string): Promise<readonly FsDirentLike[]>
  rename(from: string, to: string): Promise<void>
  rm(p: string, options: { recursive?: boolean; force?: boolean }): Promise<void>
  readFile(p: string): Promise<Uint8Array>
  writeFile(p: string, data: Uint8Array): Promise<void>
  readlink(p: string): Promise<string>
  symlink(target: string, p: string): Promise<void>
  homedir(): string
  /** Optional streaming/kernel copy; falls back to readFile+writeFile when absent. */
  copyFile?(src: string, dest: string): Promise<void>
  chmod?(p: string, mode: number): Promise<void>
  utimes?(p: string, atimeSeconds: number, mtimeSeconds: number): Promise<void>
  /** Optional streaming SHA-256; falls back to readFile when absent. */
  hashFile?(p: string): Promise<string>
}

/** Normalized stat surfaced to the service. */
export interface PathStat {
  readonly dev: number
  readonly size: number
  readonly isDirectory: boolean
  readonly isFile: boolean
}

/** Option bag for a picker listing. */
export interface PickerListOptions {
  limit?: number
}

/** High-level filesystem contract used by GroupSpaceService. */
export interface FileSystem {
  home(): string
  realpath(p: string): Promise<string>
  stat(p: string): Promise<PathStat>
  exists(p: string): Promise<boolean>
  isDirectory(p: string): Promise<boolean>
  statDev(p: string): Promise<number>
  nearestExistingAncestor(p: string): Promise<string>
  isCrossDisk(sourceDir: string, targetPath: string): Promise<boolean>
  mkdirp(p: string): Promise<void>
  mkdir(p: string): Promise<void>
  readdir(p: string): Promise<readonly string[]>
  readTextFile(p: string): Promise<string>
  listDirectory(p: string, options?: PickerListOptions): Promise<PickerListing>
  copyDirectory(src: string, dst: string): Promise<void>
  verifyDirectoryCopy(src: string, dst: string): Promise<void>
  moveDirectory(src: string, dst: string, crossDisk: boolean): Promise<void>
  removeDirectory(p: string): Promise<void>
  rename(from: string, to: string): Promise<void>
}

function errnoCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code
    return typeof code === 'string' ? code : undefined
  }
  return undefined
}

function isErrno(error: unknown, code: string): boolean {
  return errnoCode(error) === code
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Default primitives backed by node:fs/promises. */
export const nodeFileSystemPrimitives: FileSystemPrimitives = {
  realpath: p => fsp.realpath(p),
  stat: (p): Promise<Stats> => fsp.stat(p),
  lstat: (p): Promise<Stats> => fsp.lstat(p),
  async mkdir(p, options) { await fsp.mkdir(p, options) },
  readdir: (p): Promise<Dirent[]> => fsp.readdir(p, { withFileTypes: true }),
  async rename(from, to) { await fsp.rename(from, to) },
  async rm(p, options) { await fsp.rm(p, options) },
  readFile: p => fsp.readFile(p),
  async writeFile(p, data) { await fsp.writeFile(p, data) },
  readlink: p => fsp.readlink(p),
  async symlink(target, p) { await fsp.symlink(target, p) },
  homedir: () => homedir(),
  async copyFile(src, dest) { await fsp.copyFile(src, dest) },
  async chmod(p, mode) { await fsp.chmod(p, mode) },
  async utimes(p, atimeSeconds, mtimeSeconds) { await fsp.utimes(p, atimeSeconds, mtimeSeconds) },
  hashFile(p) {
    return new Promise<string>((resolve, reject) => {
      const hash = createHash('sha256')
      const stream = createReadStream(p)
      stream.on('data', (chunk) => { hash.update(chunk) })
      stream.on('error', reject)
      stream.on('end', () => { resolve(hash.digest('hex')) })
    })
  },
}

/** Injectable options; devOf lets tests simulate a second device. */
export interface FileSystemOpsOptions {
  primitives?: FileSystemPrimitives
  home?: () => string
  devOf?: (p: string) => Promise<number>
}

/** Default FileSystem implementation over node:fs/promises. */
export class FileSystemOps implements FileSystem {
  private readonly primitives: FileSystemPrimitives
  private readonly homeFn: () => string
  private readonly devOf: ((p: string) => Promise<number>) | undefined

  constructor(options: FileSystemOpsOptions = {}) {
    this.primitives = options.primitives ?? nodeFileSystemPrimitives
    this.homeFn = options.home ?? (() => homedir())
    this.devOf = options.devOf
  }

  home(): string {
    return this.homeFn()
  }

  async realpath(p: string): Promise<string> {
    return await this.primitives.realpath(p)
  }

  async stat(p: string): Promise<PathStat> {
    const stats = await this.primitives.stat(p)
    return {
      dev: stats.dev,
      size: stats.size,
      isDirectory: stats.isDirectory(),
      isFile: stats.isFile(),
    }
  }

  async exists(p: string): Promise<boolean> {
    try {
      await this.primitives.stat(p)
      return true
    } catch (error) {
      if (isErrno(error, 'ENOENT') || isErrno(error, 'ENOTDIR')) return false
      throw error
    }
  }

  async isDirectory(p: string): Promise<boolean> {
    try {
      return (await this.primitives.stat(p)).isDirectory()
    } catch (error) {
      if (isErrno(error, 'ENOENT') || isErrno(error, 'ENOTDIR')) return false
      throw error
    }
  }

  async statDev(p: string): Promise<number> {
    if (this.devOf !== undefined) return await this.devOf(p)
    return (await this.primitives.stat(p)).dev
  }

  async nearestExistingAncestor(p: string): Promise<string> {
    let current = path.resolve(p)
    for (;;) {
      try {
        await this.primitives.stat(current)
        return current
      } catch (error) {
        if (!isErrno(error, 'ENOENT') && !isErrno(error, 'ENOTDIR')) throw error
      }
      const parent = path.dirname(current)
      if (parent === current) return current
      current = parent
    }
  }

  async isCrossDisk(sourceDir: string, targetPath: string): Promise<boolean> {
    const sourceDev = await this.statDev(sourceDir)
    const targetBase = await this.nearestExistingAncestor(targetPath)
    const targetDev = await this.statDev(targetBase)
    return sourceDev !== targetDev
  }

  async mkdirp(p: string): Promise<void> {
    await this.primitives.mkdir(p, { recursive: true })
  }

  async mkdir(p: string): Promise<void> {
    await this.primitives.mkdir(p, {})
  }

  async readdir(p: string): Promise<readonly string[]> {
    const entries = await this.primitives.readdir(p)
    return entries.map(entry => entry.name)
  }

  async readTextFile(p: string): Promise<string> {
    return new TextDecoder().decode(await this.primitives.readFile(p))
  }

  async rename(from: string, to: string): Promise<void> {
    await this.primitives.rename(from, to)
  }

  async removeDirectory(p: string): Promise<void> {
    await this.primitives.rm(p, { recursive: true, force: true })
  }

  /** List only child directories, sorted by name, capped at limit (default 1000). */
  async listDirectory(inputPath: string, options: PickerListOptions = {}): Promise<PickerListing> {
    const limit = options.limit ?? 1000
    const expanded = expandHome(inputPath, this.home())
    if (!path.isAbsolute(expanded)) {
      throw new GroupSpaceError(ERROR_CODES.GROUP_PATH_INVALID, '目录路径必须为绝对路径', { path: inputPath })
    }
    let canonical: string
    try {
      canonical = await this.primitives.realpath(expanded)
    } catch (error) {
      throw new GroupSpaceError(ERROR_CODES.GROUP_PATH_INVALID, '目录不存在或无法访问: ' + inputPath, { path: inputPath, cause: errorText(error) })
    }
    const stats = await this.primitives.stat(canonical)
    if (!stats.isDirectory()) {
      throw new GroupSpaceError(ERROR_CODES.GROUP_PATH_INVALID, '路径不是目录: ' + inputPath, { path: inputPath })
    }
    const raw = await this.primitives.readdir(canonical)
    const dirs: PickerEntry[] = []
    for (const entry of raw) {
      let isDir = entry.isDirectory()
      if (!isDir && entry.isSymbolicLink()) {
        try {
          isDir = (await this.primitives.stat(path.join(canonical, entry.name))).isDirectory()
        } catch {
          isDir = false
        }
      }
      if (isDir) dirs.push({ name: entry.name, path: path.join(canonical, entry.name) })
    }
    dirs.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    const truncated = dirs.length > limit
    const entries = truncated ? dirs.slice(0, limit) : dirs
    const parentDir = path.dirname(canonical)
    return {
      path: canonical,
      parent: parentDir === canonical ? null : parentDir,
      home: this.home(),
      entries,
      truncated,
    }
  }

  /** Recursively copy src into dst (dst must be absent or an empty directory). */
  async copyDirectory(src: string, dst: string): Promise<void> {
    const srcStat = await this.primitives.stat(src)
    if (!srcStat.isDirectory()) throw new Error('源路径不是目录: ' + src)
    if (await this.exists(dst)) {
      const dstStat = await this.primitives.stat(dst)
      if (!dstStat.isDirectory()) throw new Error('目标路径已存在且不是目录: ' + dst)
      const existing = await this.primitives.readdir(dst)
      if (existing.length > 0) throw new Error('目标目录非空: ' + dst)
    } else {
      await this.primitives.mkdir(dst, { recursive: true })
    }
    await this.copyContents(src, dst)
  }

  private async copyContents(src: string, dst: string): Promise<void> {
    const entries = await this.primitives.readdir(src)
    for (const entry of entries) {
      const from = path.join(src, entry.name)
      const to = path.join(dst, entry.name)
      const stats = await this.primitives.lstat(from)
      if (stats.isSymbolicLink()) {
        const linkTarget = await this.primitives.readlink(from)
        await this.primitives.symlink(linkTarget, to)
      } else if (stats.isDirectory()) {
        await this.primitives.mkdir(to, {})
        await this.copyContents(from, to)
      } else {
        if (!stats.isFile()) {
          throw new Error('不支持的非常规文件（仅支持普通文件、目录与符号链接）: ' + from)
        }
        if (this.primitives.copyFile !== undefined) {
          await this.primitives.copyFile(from, to)
        } else {
          const data = await this.primitives.readFile(from)
          await this.primitives.writeFile(to, data)
        }
        const mode = stats.mode
        if (mode !== undefined && this.primitives.chmod !== undefined) await this.primitives.chmod(to, mode)
        const mtimeMs = stats.mtimeMs
        if (mtimeMs !== undefined && this.primitives.utimes !== undefined) {
          await this.primitives.utimes(to, mtimeMs / 1000, mtimeMs / 1000)
        }
      }
    }
  }

  /** Verify that dst is a faithful copy of src (structure, sizes, content hashes, symlinks). */
  async verifyDirectoryCopy(src: string, dst: string): Promise<void> {
    await this.verifyEntry(src, dst, '')
  }

  private async verifyEntry(src: string, dst: string, rel: string): Promise<void> {
    const where = rel === '' ? '.' : rel
    let srcStat: FsStatLike
    let dstStat: FsStatLike
    try {
      srcStat = await this.primitives.lstat(src)
      dstStat = await this.primitives.lstat(dst)
    } catch (error) {
      throw new Error('复制校验失败（无法读取 ' + where + '）: ' + errorText(error))
    }
    if (srcStat.isSymbolicLink() !== dstStat.isSymbolicLink()) {
      throw new Error('复制校验失败（类型不一致）: ' + where)
    }
    if (srcStat.isSymbolicLink()) {
      const [a, b] = await Promise.all([this.primitives.readlink(src), this.primitives.readlink(dst)])
      if (a !== b) throw new Error('复制校验失败（符号链接不一致）: ' + where)
      return
    }
    if (srcStat.isDirectory() !== dstStat.isDirectory()) {
      throw new Error('复制校验失败（类型不一致）: ' + where)
    }
    if (srcStat.isDirectory()) {
      const [a, b] = await Promise.all([this.primitives.readdir(src), this.primitives.readdir(dst)])
      const aNames = a.map(entry => entry.name).sort()
      const bNames = b.map(entry => entry.name).sort()
      if (aNames.length !== bNames.length || aNames.some((name, index) => name !== bNames[index])) {
        throw new Error('复制校验失败（目录条目不一致）: ' + where)
      }
      for (const name of aNames) {
        await this.verifyEntry(path.join(src, name), path.join(dst, name), rel === '' ? name : path.join(rel, name))
      }
      return
    }
    if (srcStat.size !== dstStat.size) throw new Error('复制校验失败（大小不一致）: ' + where)
    const [aHash, bHash] = await Promise.all([this.hashFile(src), this.hashFile(dst)])
    if (aHash !== bHash) throw new Error('复制校验失败（内容不一致）: ' + where)
  }

  private async hashFile(p: string): Promise<string> {
    if (this.primitives.hashFile !== undefined) return await this.primitives.hashFile(p)
    const data = await this.primitives.readFile(p)
    return createHash('sha256').update(data).digest('hex')
  }

  /**
   * Move src to dst. Same-disk uses rename with EXDEV fallback; cross-disk (or
   * EXDEV fallback) copies, verifies, then removes the source. Failed copies
   * preserve the source and clean up the partial target.
   */
  async moveDirectory(src: string, dst: string, crossDisk: boolean): Promise<void> {
    if (!crossDisk) {
      try {
        await this.primitives.rename(src, dst)
        return
      } catch (error) {
        if (!isErrno(error, 'EXDEV')) throw error
      }
    }
    const existed = await this.exists(dst)
    const before = existed ? new Set((await this.primitives.readdir(dst)).map(entry => entry.name)) : undefined
    try {
      await this.copyDirectory(src, dst)
      await this.verifyDirectoryCopy(src, dst)
    } catch (error) {
      try {
        if (before === undefined) {
          // dst was created by this operation: remove only what we created.
          await this.primitives.rm(dst, { recursive: true, force: true })
        } else {
          // dst pre-existed: never delete pre-existing entries; drop only newly copied ones.
          for (const entry of await this.primitives.readdir(dst)) {
            if (!before.has(entry.name)) {
              await this.primitives.rm(path.join(dst, entry.name), { recursive: true, force: true })
            }
          }
        }
      } catch {
        // best-effort cleanup only; the source stays untouched
      }
      throw error
    }
    await this.primitives.rm(src, { recursive: true, force: false })
  }
}

/** True when child equals parent or is inside parent (re-exported convenience for tests). */
export { isSameOrDescendant }
