/** Path helpers shared by the host service, picker and filesystem operations. */
import path from 'node:path'

/** Expand a leading ~ or ~/ to the supplied home directory. */
export function expandHome(input: string, home: string): string {
  if (input === '~') return home
  if (input.startsWith('~/')) return path.join(home, input.slice(2))
  return input
}

/** True when the path is non-empty and absolute. */
export function isFullyQualified(input: string): boolean {
  return input.length > 0 && path.isAbsolute(input)
}

/**
 * Return the relative path from parent to child when child is parent itself or
 * a descendant of parent, otherwise null. The result is '' for the same path.
 */
export function relativeWithin(parent: string, child: string): string | null {
  const rel = path.relative(parent, child)
  if (rel === '') return ''
  if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) return null
  return rel
}

/** True when child equals parent or lies inside parent. */
export function isSameOrDescendant(parent: string, child: string): boolean {
  return relativeWithin(parent, child) !== null
}

/** True when child lies strictly inside parent. */
export function isStrictDescendant(parent: string, child: string): boolean {
  const rel = relativeWithin(parent, child)
  return rel !== null && rel !== ''
}

/** Replace an old path prefix with a new one, or return null when target is outside oldPrefix. */
export function replacePathPrefix(oldPrefix: string, newPrefix: string, target: string): string | null {
  const rel = relativeWithin(oldPrefix, target)
  if (rel === null) return null
  return rel === '' ? newPrefix : path.join(newPrefix, rel)
}

/** Validate a single path segment used as a directory name. Returns an error message or null. */
export function validateDirectoryName(name: string): string | null {
  if (typeof name !== 'string' || name.length === 0) return '目录名称不能为空'
  if (name.trim().length === 0) return '目录名称不能为空白'
  if (name !== name.trim()) return '目录名称不能以空白字符开头或结尾'
  if (name === '.' || name === '..') return '目录名称不能为 . 或 ..'
  if (name.includes('/') || name.includes('\\')) return '目录名称不能包含路径分隔符'
  if (name.includes('\0')) return '目录名称不能包含 NUL 字符'
  if (/[\u0000-\u001f\u007f]/.test(name)) return '目录名称不能包含控制字符'
  if (/[<>:"|?*]/.test(name)) return '目录名称不能包含 < > : " | ? * 等字符'
  if (name.length > 120) return '目录名称不能超过 120 个字符'
  return null
}

const SYSTEM_DIRECTORIES = [
  '/etc', '/usr', '/bin', '/sbin', '/var', '/opt', '/System', '/Library', '/Applications',
  '/Users', '/private', '/dev', '/proc', '/tmp', '/home',
]

/** True when a path must never be recursively deleted (root, ~, home, ancestors of home, or a system directory). */
export function isProtectedDeletionPath(target: string, home: string): boolean {
  if (target.length === 0) return true
  if (target === '~') return true
  const resolved = path.resolve(target)
  const root = path.parse(resolved).root
  if (resolved === root) return true
  if (SYSTEM_DIRECTORIES.includes(resolved)) return true
  const resolvedHome = path.resolve(home)
  if (resolved === resolvedHome) return true
  if (isSameOrDescendant(resolved, resolvedHome)) return true
  return false
}
