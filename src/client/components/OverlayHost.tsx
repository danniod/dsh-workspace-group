/** shell.overlay slot: manager panel, dialogs, the unified flow modal and toasts. */
import { useEffect } from 'react'
import * as api from '../api'
import { closeDialog, getState, pushToast, refresh, setDialog, useUiState } from '../store'
import { describeError } from '../util'
import { DeleteGroupsDialog } from './ConfirmDialog'
import { CreateWorkspaceDialog } from './CreateWorkspaceDialog'
import { CreateGroupModal, MoveGroupModal } from './DirectoryBrowserModal'
import { DirectoryFlowOverlay } from './DirectoryFlow'
import { ImportDialog } from './ImportDialog'
import { ManagerPanel } from './ManagerPanel'
import { RemoveDialog } from './RemoveDialog'
import { ToastHost } from './Toast'

let firstRunChecked = false

export function OverlayHost() {
  const state = useUiState()

  useEffect(() => {
    void (async () => {
      await refresh()
      if (firstRunChecked) return
      const current = getState()
      const snapshot = current.snapshot
      if (snapshot === null) return
      if (snapshot.groups.length > 0 || snapshot.importInitialized === true) {
        firstRunChecked = true
        return
      }
      try {
        const preview = await api.importPreview()
        firstRunChecked = true
        const latest = getState()
        if (preview.candidates.length === 0 || latest.dialog.kind !== 'none') return
        if (latest.snapshot === null || latest.snapshot.groups.length > 0 || latest.snapshot.importInitialized === true) return
        setDialog({ kind: 'import', firstRun: true })
      } catch (error) {
        console.warn('[dsh-workspace-group] import preview failed', error)
      }
    })()
  }, [])

  return (
    <>
      {state.panelOpen && <ManagerPanel />}
      <ManagerDialogs />
      <DirectoryFlowOverlay />
      <ToastHost />
    </>
  )
}

function ManagerDialogs() {
  const state = useUiState()
  const dialog = state.dialog
  const snapshot = state.snapshot
  const groups = snapshot?.groups ?? []

  const missingTarget = ((): boolean => {
    if (snapshot === null || state.loading) return false
    if (dialog.kind === 'move-group' || dialog.kind === 'create-workspace') {
      return !groups.some((group) => group.id === dialog.groupId)
    }
    if (dialog.kind === 'remove' || dialog.kind === 'delete') {
      return dialog.ids.length === 0 || dialog.ids.every((id) => !groups.some((group) => group.id === id))
    }
    return false
  })()

  useEffect(() => {
    if (missingTarget) setDialog({ kind: 'none' })
  }, [missingTarget])

  if (missingTarget) return null

  switch (dialog.kind) {
    case 'none':
      return null
    case 'create-group':
      return <CreateGroupModal onClose={closeDialog} />
    case 'import':
      return (
        <ImportDialog
          firstRun={dialog.firstRun}
          onClose={() => {
            closeDialog()
            if (!dialog.firstRun) return
            void (async () => {
              try {
                await api.dismissImport()
                await refresh()
              } catch (error) {
                pushToast('error', describeError(error))
              }
            })()
          }}
        />
      )
    case 'move-group': {
      const group = groups.find((item) => item.id === dialog.groupId)
      return group !== undefined ? <MoveGroupModal key={group.id} group={group} onClose={closeDialog} /> : null
    }
    case 'create-workspace': {
      const group = groups.find((item) => item.id === dialog.groupId)
      return group !== undefined ? <CreateWorkspaceDialog key={group.id} group={group} onClose={closeDialog} /> : null
    }
    case 'remove':
      return <RemoveDialog key={dialog.ids.join(',')} ids={dialog.ids} onClose={closeDialog} />
    case 'delete':
      return <DeleteGroupsDialog key={dialog.ids.join(',')} ids={dialog.ids} onClose={closeDialog} />
    default:
      return null
  }
}
