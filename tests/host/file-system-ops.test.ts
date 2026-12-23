import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  FileSystemOps, nodeFileSystemPrimitives, type FileSystemPrimitives,
} from '../../src/file-system-ops.js'
import { makeTempDir } from './helpers.js'

describe('FileSystemOps (real fs)', () => {
  let root: string
  let home: string

  beforeEach(async () => {
    root = await makeTempDir()
    home = path.join(root, 'home')
    await fsp.mkdir(home, { recursive: true })
  })

  afterEach(async () => {
    await fsp.rm(root, { recursive: true, force: true })
  })

  function makeFs(overrides: { devOf?: (p: string) => Promise<number>; primitives?: FileSystemPrimitives } = {}): FileSystemOps {
    return new FileSystemOps({ home: () => home, devOf: overrides.devOf, primitives: overrides.primitives })
  }

  async function seedTree(dir: string): Promise<void> {
    await fsp.mkdir(path.join(dir, 'nested', 'deep'), { recursive: true })
    await fsp.writeFile(path.join(dir, 'a.txt'), 'hello')
    await fsp.writeFile(path.join(dir, 'nested', 'b.bin'), Buffer.from([0, 1, 2, 255]))
    await fsp.writeFile(path.join(dir, 'nested', 'deep', 'c.txt'), 'deep-content')
  }

  it('moves a directory on the same disk with rename', async () => {
    const fs = makeFs()
    const src = path.join(root, 'src')
    const dst = path.join(root, 'dst')
    await seedTree(src)

    expect(await fs.isCrossDisk(src, dst)).toBe(false)
    await fs.moveDirectory(src, dst, false)

    expect(await fs.exists(src)).toBe(false)
    expect(await fsp.readFile(path.join(dst, 'a.txt'), 'utf8')).toBe('hello')
    expect(await fsp.readFile(path.join(dst, 'nested', 'deep', 'c.txt'), 'utf8')).toBe('deep-content')
  })

  it('copies, verifies and removes the source for a cross-disk move', async () => {
    const src = path.join(root, 'src')
    const dst = path.join(root, 'moved', 'dst')
    await seedTree(src)
    const fs = makeFs({ devOf: async (p) => (p === src || p.startsWith(src + path.sep) ? 1 : 2) })

    expect(await fs.isCrossDisk(src, dst)).toBe(true)
    await fs.moveDirectory(src, dst, true)

    expect(await fs.exists(src)).toBe(false)
    expect(await fsp.readFile(path.join(dst, 'a.txt'), 'utf8')).toBe('hello')
    expect(Buffer.compare(await fsp.readFile(path.join(dst, 'nested', 'b.bin')), Buffer.from([0, 1, 2, 255]))).toBe(0)
  })

  it('preserves the source and cleans the partial target when copying fails', async () => {
    const src = path.join(root, 'src')
    const dst = path.join(root, 'dst')
    await seedTree(src)
    const failing: FileSystemPrimitives = {
      ...nodeFileSystemPrimitives,
      async copyFile(_src, dest) {
        if (dest.startsWith(dst + path.sep)) throw new Error('disk full')
        await nodeFileSystemPrimitives.copyFile!(_src, dest)
      },
      async writeFile(p, data) {
        if (p.startsWith(dst + path.sep)) throw new Error('disk full')
        await nodeFileSystemPrimitives.writeFile(p, data)
      },
    }
    const fs = makeFs({ primitives: failing })

    await expect(fs.moveDirectory(src, dst, true)).rejects.toThrow('disk full')
    expect(await fs.exists(src)).toBe(true)
    expect(await fsp.readFile(path.join(src, 'a.txt'), 'utf8')).toBe('hello')
    expect(await fs.exists(dst)).toBe(false)
  })

  it('preserves an existing empty target directory when copying fails', async () => {
    const src = path.join(root, 'src')
    const dst = path.join(root, 'dst')
    await seedTree(src)
    await fsp.mkdir(dst)
    const failing: FileSystemPrimitives = {
      ...nodeFileSystemPrimitives,
      async copyFile() { throw new Error('disk full') },
      async writeFile() { throw new Error('disk full') },
    }
    const fs = makeFs({ primitives: failing })
    await expect(fs.moveDirectory(src, dst, true)).rejects.toThrow('disk full')
    expect(await fs.exists(src)).toBe(true)
    expect(await fs.exists(dst)).toBe(true)
    expect(await fsp.readdir(dst)).toEqual([])
  })

  it('detects corrupted copies during verification', async () => {
    const src = path.join(root, 'src')
    const dst = path.join(root, 'dst')
    await seedTree(src)
    const fs = makeFs()
    await fs.copyDirectory(src, dst)
    await fs.verifyDirectoryCopy(src, dst)
    await fsp.writeFile(path.join(dst, 'a.txt'), 'HELLO')
    await expect(fs.verifyDirectoryCopy(src, dst)).rejects.toThrow('复制校验失败')
  })

  it('refuses to copy into a non-empty target', async () => {
    const src = path.join(root, 'src')
    const dst = path.join(root, 'dst')
    await seedTree(src)
    await fsp.mkdir(dst)
    await fsp.writeFile(path.join(dst, 'occupied.txt'), 'x')
    const fs = makeFs()
    await expect(fs.copyDirectory(src, dst)).rejects.toThrow('目标目录非空')
  })

  it('removes a directory recursively', async () => {
    const target = path.join(root, 'victim')
    await seedTree(target)
    const fs = makeFs()
    await fs.removeDirectory(target)
    expect(await fs.exists(target)).toBe(false)
  })

  it('lists only directories, sorted by name, with parent/home and truncation', async () => {
    const dir = path.join(root, 'picker')
    await fsp.mkdir(path.join(dir, 'zeta'), { recursive: true })
    await fsp.mkdir(path.join(dir, 'alpha'), { recursive: true })
    await fsp.mkdir(path.join(dir, 'mid'), { recursive: true })
    await fsp.writeFile(path.join(dir, 'file.txt'), 'not a dir')
    const fs = makeFs()

    const listing = await fs.listDirectory(dir)
    expect(listing.path).toBe(dir)
    expect(listing.parent).toBe(root)
    expect(listing.home).toBe(home)
    expect(listing.entries.map(entry => entry.name)).toEqual(['alpha', 'mid', 'zeta'])
    expect(listing.entries[0]?.path).toBe(path.join(dir, 'alpha'))
    expect(listing.truncated).toBe(false)

    const limited = await fs.listDirectory(dir, { limit: 2 })
    expect(limited.entries.map(entry => entry.name)).toEqual(['alpha', 'mid'])
    expect(limited.truncated).toBe(true)

    await expect(fs.listDirectory(path.join(dir, 'missing'))).rejects.toMatchObject({ code: 'group-path-invalid', status: 400 })
    await expect(fs.listDirectory(path.join(dir, 'file.txt'))).rejects.toMatchObject({ code: 'group-path-invalid' })
  })

  it('expands ~ in picker listing and reports null parent at the filesystem root', async () => {
    await fsp.mkdir(path.join(home, 'work'))
    const fs = makeFs()
    const listing = await fs.listDirectory('~/work')
    expect(listing.path).toBe(path.join(home, 'work'))
    const rootListing = await fs.listDirectory('/')
    expect(rootListing.parent).toBeNull()
  })

  it('finds the nearest existing ancestor and compares device ids', async () => {
    const fs = makeFs({ devOf: async (p) => (p.startsWith(path.join(root, 'deva')) ? 1 : 2) })
    const ancestor = await fs.nearestExistingAncestor(path.join(root, 'not', 'yet', 'there'))
    expect(ancestor).toBe(root)
    const deva = path.join(root, 'deva')
    await fsp.mkdir(deva)
    expect(await fs.isCrossDisk(deva, path.join(root, 'devb', 'nested'))).toBe(true)
    expect(await fs.isCrossDisk(deva, path.join(deva, 'child'))).toBe(false)
  })
})