import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LocaleFace } from '../../src/client/i18n'

type Dicts = Record<string, Record<string, string>>

function createFakeLocale(initialActive: string, includeBind = false) {
  let active = initialActive
  const subscribers = new Set<() => void>()
  const registered = new Map<string, Dicts>()
  const bindNamespaces: string[] = []
  const face: LocaleFace = {
    getSnapshot: () => ({ active, revision: 0 }),
    subscribe(listener) {
      subscribers.add(listener)
      return () => subscribers.delete(listener)
    },
    register(ns, dicts) {
      registered.set(ns, dicts)
      return () => registered.delete(ns)
    },
    ...(includeBind
      ? {
          bind(ns: string) {
            bindNamespaces.push(ns)
            return (key: string, params?: Record<string, unknown>) => {
              const lang = active.toLowerCase().startsWith('zh') ? 'zh' : 'en'
              const template = registered.get(ns)?.[lang]?.[key] ?? ''
              if (params === undefined) return template
              return template.replace(/\{(\w+)\}/g, (match, name: string) =>
                name in params ? String(params[name]) : match,
              )
            }
          },
        }
      : {}),
  }
  return {
    face,
    registered,
    bindNamespaces,
    subscriberCount: () => subscribers.size,
    setActive(next: string) {
      active = next
      for (const listener of subscribers) listener()
    },
  }
}

function placeholders(template: string): string[] {
  return [...template.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort()
}

describe('client i18n', () => {
  beforeEach(() => {
    vi.resetModules()
  })

  it('keeps en and zh dictionaries at exact key and placeholder parity', async () => {
    const { en, zh } = await import('../../src/client/i18n')
    const enKeys = Object.keys(en).sort()
    const zhKeys = Object.keys(zh).sort()
    expect(zhKeys).toEqual(enKeys)
    for (const key of enKeys) {
      expect(en[key as keyof typeof en].length).toBeGreaterThan(0)
      expect(zh[key as keyof typeof zh].length).toBeGreaterThan(0)
      expect(placeholders(zh[key as keyof typeof zh])).toEqual(placeholders(en[key as keyof typeof en]))
    }
  })

  it('interpolates {param} templates in renderMessage', async () => {
    const { renderMessage } = await import('../../src/client/i18n')
    expect(renderMessage('{count} items', { count: 3 })).toBe('3 items')
    expect(renderMessage('{name}: {count}', { name: 'group', count: 2 })).toBe('group: 2')
    expect(renderMessage('{known} {missing}', { known: 'ok' })).toBe('ok {missing}')
    expect(renderMessage('plain text')).toBe('plain text')
    expect(renderMessage('plain text', {})).toBe('plain text')
  })

  it('selects English and Chinese after installLocale with a fake LocaleFace', async () => {
    const i18n = await import('../../src/client/i18n')
    const fake = createFakeLocale('en')

    expect(i18n.activeLocale()).toBe('en')
    expect(i18n.t('common.cancel')).toBe('Cancel')

    const uninstall = i18n.installLocale(fake.face)
    expect(fake.registered.get(i18n.LOCALE_NS)).toEqual({ en: i18n.en, zh: i18n.zh })
    expect(i18n.t('common.cancel')).toBe('Cancel')
    expect(i18n.t('flow.renameToast', { name: 'Demo' })).toBe('Display name updated to "Demo"')

    fake.setActive('zh-CN')
    expect(i18n.activeLocale()).toBe('zh-CN')
    expect(i18n.t('common.cancel')).toBe('取消')
    expect(i18n.t('flow.renameToast', { name: 'Demo' })).toBe('显示名称已更新为「Demo」')
    expect(i18n.t('flow.groupStats', { workspaces: 2, sessions: 5 })).toBe('该组空间已登记 2 个工作区、5 个会话')

    uninstall?.()
    expect(fake.registered.size).toBe(0)
    expect(fake.subscriberCount()).toBe(0)
  })

  it('delegates to the DSH locale service when bind is provided', async () => {
    const i18n = await import('../../src/client/i18n')
    const fake = createFakeLocale('zh-CN', true)
    const uninstall = i18n.installLocale(fake.face)

    expect(fake.bindNamespaces).toEqual([i18n.LOCALE_NS])
    expect(i18n.t('common.newGroup')).toBe('新建工作组')
    expect(i18n.t('common.newWorkspace')).toBe('新建工作区')
    expect(i18n.t('flow.workspaceHeading')).toBe('新建工作区')
    expect(i18n.t('footer.label')).toBe('工作组')
    expect(i18n.t('flow.groupStats', { workspaces: 1, sessions: 4 })).toBe('该组空间已登记 1 个工作区、4 个会话')

    fake.setActive('en-US')
    expect(i18n.t('common.newGroup')).toBe('New Workgroup')
    expect(i18n.t('common.newWorkspace')).toBe('New Workspace')
    expect(i18n.t('flow.workspaceHeading')).toBe('New Workspace')
    expect(i18n.t('footer.label')).toBe('Workgroups')

    uninstall?.()
  })

  it('notifies subscribeLocale listeners on locale switches and bumps revision', async () => {
    const i18n = await import('../../src/client/i18n')
    const fake = createFakeLocale('en')
    const listener = vi.fn()
    const unsubscribe = i18n.subscribeLocale(listener)
    const initialRevision = i18n.getLocaleRevision()

    const uninstall = i18n.installLocale(fake.face)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(i18n.getLocaleRevision()).toBe(initialRevision + 1)

    fake.setActive('zh-CN')
    expect(listener).toHaveBeenCalledTimes(2)
    expect(i18n.getLocaleRevision()).toBe(initialRevision + 2)
    expect(i18n.t('common.save')).toBe('保存')

    unsubscribe()
    fake.setActive('en')
    expect(listener).toHaveBeenCalledTimes(2)
    expect(i18n.getLocaleRevision()).toBe(initialRevision + 3)

    uninstall?.()
    expect(i18n.activeLocale()).toBe('en')
    expect(i18n.t('common.save')).toBe('Save')
  })

  it('falls back to English when no locale service is installed', async () => {
    const i18n = await import('../../src/client/i18n')
    expect(i18n.installLocale(undefined)).toBeUndefined()
    expect(i18n.activeLocale()).toBe('en')
    expect(i18n.t('common.cancel')).toBe('Cancel')
    expect(i18n.t('flow.createAndOpen')).toBe('Create and open')
    expect(i18n.t('flow.renameToast', { name: 'Alpha' })).toBe('Display name updated to "Alpha"')
    expect(i18n.t('nonexistent.key' as i18n.MessageKey)).toBe('nonexistent.key')
  })
})
