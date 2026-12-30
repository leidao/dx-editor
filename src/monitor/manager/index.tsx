import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { App as AntApp, ConfigProvider, Modal } from 'antd'
import {
  ApiOutlined,
  AppstoreOutlined,
  CloseOutlined,
  DatabaseOutlined,
} from '@ant-design/icons'
import type { IObject } from '@/dxCanvas'
import type { EditorView } from '@/dxEditor'
import { EditorEvent } from '@/dxEditor/event'
import type { Drawing, DrawingPage, Project } from '../model'
import { getAllDrawingPages, isMultiPageDrawing } from '../pages'
import { buildMultiPageReferenceIndex, buildReferenceIndex } from '../references'
export type { CanvasRef, PointBindingRef, ReferenceIndex } from '../references'
import { assertBindings, assertProject } from '../validation'
import EntitiesPanel from './EntitiesPanel'
import PointsPanel, { type QuickCreatePointRequest } from './PointsPanel'
import SourcesPanel from './SourcesPanel'
import PointExchange from './PointExchange'
import './index.scss'

export type ManagerTab = 'entities' | 'points' | 'sources'

export type DataManagerProps = {
  editor: EditorView
  initialTab: ManagerTab
  initialEntityId?: string
  initialPointId?: string
  initialSourceId?: string
  onClose: () => void
  onLocate: (uuid: string, pointId?: string) => void
  onInsert: (pointId: string) => void
}

export type CommitResult = { ok: true } | { ok: false; error: string }

function readEditorSnapshot(editor: EditorView): {
  project: Project
  children: IObject[]
  pages: DrawingPage[]
  multiPage: boolean
} {
  const doc: Drawing = editor.getDocument()
  return {
    project: editor.project ?? doc.project,
    children: doc.children ?? [],
    pages: getAllDrawingPages(doc),
    multiPage: isMultiPageDrawing(doc),
  }
}

const DataManager: React.FC<DataManagerProps> = ({
  editor,
  initialTab,
  initialEntityId,
  initialPointId,
  initialSourceId,
  onClose,
  onLocate,
  onInsert,
}) => {
  const { modal } = AntApp.useApp()
  const [activeTab, setActiveTab] = useState<ManagerTab>(initialTab)
  const [snapshot, setSnapshot] = useState(() => readEditorSnapshot(editor))
  const [pointsEntityFilter, setPointsEntityFilter] = useState<string | undefined>(
    initialTab === 'points' ? initialEntityId : undefined
  )
  const [pointToOpen, setPointToOpen] = useState(initialPointId)
  const [pointsSourceFilter, setPointsSourceFilter] = useState<string | undefined>(undefined)
  const [quickCreateRequest, setQuickCreateRequest] = useState<QuickCreatePointRequest | null>(null)
  const quickCreateSeqRef = useRef(0)
  const dirtyRef = useRef(false)

  const handleDirtyChange = useCallback((dirty: boolean) => {
    dirtyRef.current = dirty
  }, [])

  const confirmDiscard = useCallback(
    (action: () => void) => {
      if (!dirtyRef.current) {
        action()
        return
      }
      modal.confirm({
        title: '当前有未保存修改',
        content: '继续操作将放弃当前表单中尚未保存的更改，是否继续？',
        okText: '放弃修改',
        cancelText: '继续编辑',
        okButtonProps: { danger: true },
        centered: true,
        onOk: () => {
          dirtyRef.current = false
          action()
        },
      })
    },
    [modal]
  )

  const handleTabChange = useCallback(
    (nextTab: ManagerTab) => {
      if (nextTab === activeTab) return
      confirmDiscard(() => {
        setPointToOpen(undefined)
        setActiveTab(nextTab)
      })
    },
    [activeTab, confirmDiscard]
  )

  const handleClose = useCallback(() => {
    confirmDiscard(onClose)
  }, [confirmDiscard, onClose])

  const handleLocate = useCallback(
    (uuid: string, pointId?: string) => {
      confirmDiscard(() => onLocate(uuid, pointId))
    },
    [confirmDiscard, onLocate]
  )

  const handleInsert = useCallback(
    (pointId: string) => {
      confirmDiscard(() => onInsert(pointId))
    },
    [confirmDiscard, onInsert]
  )

  const syncFromEditor = useCallback(() => {
    setSnapshot(readEditorSnapshot(editor))
  }, [editor])

  useEffect(() => {
    syncFromEditor()
    const handleSync = () => syncFromEditor()
    editor.addEventListener(EditorEvent.HISTORY_CHANGE, handleSync)
    editor.addEventListener(EditorEvent.PAGE_CHANGE, handleSync)
    return () => {
      editor.removeEventListener(EditorEvent.HISTORY_CHANGE, handleSync)
      editor.removeEventListener(EditorEvent.PAGE_CHANGE, handleSync)
    }
  }, [editor, syncFromEditor])

  const refs = useMemo(
    () =>
      snapshot.multiPage
        ? buildMultiPageReferenceIndex(snapshot.project, snapshot.pages)
        : buildReferenceIndex(snapshot.project, snapshot.children),
    [snapshot.multiPage, snapshot.pages, snapshot.project, snapshot.children]
  )

  const commitProject = useCallback(
    (next: Project): CommitResult => {
      try {
        assertProject(next)
        const latestDoc = editor.getDocument()
        const latestPages = getAllDrawingPages(latestDoc)
        const multi = isMultiPageDrawing(latestDoc)
        for (const page of latestPages) {
          try {
            assertBindings(page.children ?? [], next)
          } catch (err) {
            if (multi && err instanceof Error) {
              throw new Error(`页面「${page.name}」${err.message}`)
            }
            throw err
          }
        }
        editor.updateProject(next)
        return { ok: true }
      } catch (err) {
        const errorText =
          err instanceof Error && err.message
            ? err.message
            : typeof err === 'string' && err
            ? err
            : '配置校验失败，请检查输入项。'
        return { ok: false, error: errorText }
      }
    },
    [editor]
  )

  const handleQuickCreatePoint = useCallback(
    (entityId: string) => {
      confirmDiscard(() => {
        quickCreateSeqRef.current += 1
        setPointsEntityFilter(entityId)
        setPointsSourceFilter('')
        setQuickCreateRequest({ entityId, seq: quickCreateSeqRef.current })
        setActiveTab('points')
      })
    },
    [confirmDiscard]
  )

  const handleQuickCreateConsumed = useCallback(() => {
    setQuickCreateRequest(null)
  }, [])

  const handleViewEntityPoints = useCallback(
    (entityId: string) => {
      confirmDiscard(() => {
        setQuickCreateRequest(null)
        setPointsEntityFilter(entityId)
        setPointsSourceFilter('')
        setActiveTab('points')
      })
    },
    [confirmDiscard]
  )

  const handleViewSourcePoints = useCallback(
    (sourceId: string) => {
      confirmDiscard(() => {
        setQuickCreateRequest(null)
        setPointsEntityFilter('')
        setPointsSourceFilter(sourceId)
        setActiveTab('points')
      })
    },
    [confirmDiscard]
  )

  const { project } = snapshot

  // Delayed modal focus can steal a keystroke from a newly opened picker or CSV dialog.
  return (
    <ConfigProvider theme={{ token: { motion: false } }}>
      <Modal
        open
        centered
        width={1160}
        footer={null}
        closable={false}
        keyboard
        maskClosable
        onCancel={handleClose}
        className="dx-data-manager-modal"
      >
        <div className="dx-data-manager" role="dialog" aria-label="工程数据管理">
          {/* 顶部栏 */}
          <div className="dx-data-manager__header">
            <div className="dx-data-manager__title-group">
              <span className="dx-data-manager__seal" aria-hidden="true">
                <img src={import.meta.env.BASE_URL + 'dx.svg'} alt="" />
              </span>
              <h2 className="dx-data-manager__title">工程数据管理</h2>
              <span className="dx-data-manager__project-meta" title={project.name || '未命名工程'}>
                {project.name || '未命名工程'}
              </span>
            </div>

            <div className="dx-data-manager__nav" role="tablist" aria-label="工程配置分类">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'entities'}
                className={`dx-data-manager__nav-btn ${
                  activeTab === 'entities' ? 'dx-data-manager__nav-btn--active' : ''
                }`}
                onClick={() => handleTabChange('entities')}
              >
                <AppstoreOutlined />
                <span>设备台账</span>
                <span className="dx-data-manager__nav-count">{project.entities.length}</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'points'}
                className={`dx-data-manager__nav-btn ${
                  activeTab === 'points' ? 'dx-data-manager__nav-btn--active' : ''
                }`}
                onClick={() => handleTabChange('points')}
              >
                <DatabaseOutlined />
                <span>测点点表</span>
                <span className="dx-data-manager__nav-count">{project.points.length}</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'sources'}
                className={`dx-data-manager__nav-btn ${
                  activeTab === 'sources' ? 'dx-data-manager__nav-btn--active' : ''
                }`}
                onClick={() => handleTabChange('sources')}
              >
                <ApiOutlined />
                <span>数据源</span>
                <span className="dx-data-manager__nav-count">{project.sources.length}</span>
              </button>
            </div>

            <div className="dx-data-manager__header-actions">
              {activeTab === 'points' && <PointExchange editor={editor} onCommit={commitProject} />}
              <button
                type="button"
                className="dx-data-manager__close-btn"
                onClick={handleClose}
                title="关闭 (Esc)"
                aria-label="关闭工程数据管理"
              >
                <CloseOutlined />
              </button>
            </div>
          </div>

          {/* 主内容区 */}
          <div className="dx-data-manager__body">
            {activeTab === 'entities' && (
              <EntitiesPanel
                project={project}
                refs={refs}
                initialEntityId={initialEntityId}
                onCommit={commitProject}
                onLocate={handleLocate}
                onQuickCreatePoint={handleQuickCreatePoint}
                onViewEntityPoints={handleViewEntityPoints}
                onDirtyChange={handleDirtyChange}
                confirmDiscard={confirmDiscard}
              />
            )}

            {activeTab === 'points' && (
              <PointsPanel
                project={project}
                refs={refs}
                initialEntityId={pointsEntityFilter}
                initialPointId={pointToOpen}
                initialSourceId={pointsSourceFilter}
                quickCreateRequest={quickCreateRequest}
                onQuickCreateConsumed={handleQuickCreateConsumed}
                onCommit={commitProject}
                onLocate={handleLocate}
                onInsert={handleInsert}
                onJumpToEntities={() => handleTabChange('entities')}
                onJumpToSources={() => handleTabChange('sources')}
                onDirtyChange={handleDirtyChange}
                confirmDiscard={confirmDiscard}
              />
            )}

            {activeTab === 'sources' && (
              <SourcesPanel
                project={project}
                refs={refs}
                initialSourceId={initialSourceId}
                onCommit={commitProject}
                onViewSourcePoints={handleViewSourcePoints}
                onDirtyChange={handleDirtyChange}
                confirmDiscard={confirmDiscard}
              />
            )}
          </div>

          {/* 底部状态条 */}
          <div className="dx-data-manager__footer-bar">
            <span>
              设备{' '}
              <strong className="dx-data-manager__mono">{project.entities.length}</strong> · 测点{' '}
              <strong className="dx-data-manager__mono">{project.points.length}</strong> · 数据源{' '}
              <strong className="dx-data-manager__mono">{project.sources.length}</strong>
            </span>
            <span>{activeTab === 'points' ? '点表使用 UTF-8 CSV，保留测点 ID 可更新原有测点' : '保存修改后可在工作台撤销或重做'}　·　Esc 关闭</span>
          </div>
        </div>
      </Modal>
    </ConfigProvider>
  )
}

export default DataManager
