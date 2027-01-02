import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Select } from 'antd'
import { EDITOR_EVENTS } from '#core/doc/events'
import { getEffectiveLineRole } from '#core/topology/lineRole'
import { Group, Line, type IObject, type Object2D } from '@dx/canvas'
import type { EditorView } from '@/dxEditor'
import type { Project, TopologyRoleConfig, TopologyRoleKind } from './model'
import { buildTopologyGraph, inferTopologyRole } from '#core/topology/topologyEnergize'

const AUTO_ROLE_VALUE = '__auto__'

const AUTO_ROLE_SHORT_LABELS: Record<TopologyRoleKind, string> = {
  source: '电源起点',
  switch: '开关节点',
  passthrough: '普通导电',
  isolate: '阻断'
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      [Object.prototype, null].includes(Object.getPrototypeOf(value))
  )
}

function readExplicitTopologyRole(target: Object2D): TopologyRoleConfig | null {
  const userData = target.userData
  if (!isPlainRecord(userData) || !isPlainRecord(userData.topologyRole)) return null
  const role = userData.topologyRole.role
  if (
    role !== 'source' &&
    role !== 'switch' &&
    role !== 'passthrough' &&
    role !== 'isolate'
  ) {
    return null
  }
  const defaultClosed = userData.topologyRole.defaultClosed
  return typeof defaultClosed === 'boolean' ? { role, defaultClosed } : { role }
}

/** 构造不含图片字节流的极轻拓扑节点快照，并可按需剥离目标图元的显式配置以预览自动识别结果 */
function toLiteTopologyObject(node: Object2D, stripExplicitUuid?: string): IObject {
  const rawData = isPlainRecord(node.userData) ? node.userData : {}
  let userData: Record<string, unknown> = rawData
  if (stripExplicitUuid && node.uuid === stripExplicitUuid && 'topologyRole' in rawData) {
    userData = { ...rawData }
    delete userData.topologyRole
  }
  const out: IObject = {
    tag: node.tag,
    uuid: node.uuid,
    name: node.name,
    visible: node.visible,
    enableCamera: node.enableCamera,
    userData
  }
  if (node instanceof Line) {
    out.points = node.getPoints()
  } else if (node instanceof Group) {
    out.children = node.children.map(child => toLiteTopologyObject(child, stripExplicitUuid))
  }
  return out
}

export type TopologyRoleSectionProps = {
  editor: EditorView
  target: Object2D
  project: Project
}

export const TopologyRoleSection: React.FC<TopologyRoleSectionProps> = ({
  editor,
  target,
  project
}) => {
  const [revision, setRevision] = useState(0)

  const sync = useCallback(() => {
    setRevision(v => v + 1)
  }, [])

  useEffect(() => {
    const events = [
      EDITOR_EVENTS.PAGE_CHANGE,
      EDITOR_EVENTS.HISTORY_CHANGE,
      EDITOR_EVENTS.UPDATE,
      EDITOR_EVENTS.ADD,
      EDITOR_EVENTS.REMOVE
    ]
    for (const ev of events) editor.addEventListener(ev, sync)
    return () => {
      for (const ev of events) editor.removeEventListener(ev, sync)
    }
  }, [editor, sync])

  const explicitConfig = readExplicitTopologyRole(target)

  // 仅面向单个非导线、非连接点导电图元（含内置/自定义 Img 图元、母线、开关微件，或已显式带 topologyRole 的对象）
  const isBusbar = target instanceof Line && getEffectiveLineRole(target) === 'busbar'
  const isSwitchWidget =
    target.userData?.widget === 'breaker' || target.userData?.widget === 'tie'
  const eligible =
    !target.userData?.junction &&
    (target.tag === 'Img' || isBusbar || isSwitchWidget || explicitConfig !== null)

  const { autoRoleKind, resolvedSwitchMeta } = useMemo(() => {
    void revision
    if (!eligible) {
      return {
        autoRoleKind: 'passthrough' as TopologyRoleKind,
        resolvedSwitchMeta: null
      }
    }
    const liteChildren = editor.tree.children.map(child =>
      toLiteTopologyObject(child, target.uuid)
    )
    const autoGraph = buildTopologyGraph(liteChildren, project)
    const autoInferred = autoGraph.nodeRoles.get(target.uuid)
    const resolvedAuto: TopologyRoleKind = autoInferred
      ? autoInferred.role
      : autoGraph.conductiveUuids.has(target.uuid)
        ? 'passthrough'
        : 'isolate'

    const currentLite = toLiteTopologyObject(target)
    const withExplicit = inferTopologyRole(currentLite, project)
    return {
      autoRoleKind: resolvedAuto,
      resolvedSwitchMeta: withExplicit
    }
  }, [eligible, revision, editor.tree.children, target, project])

  if (!eligible) return null

  const writeTopologyRole = (nextConfig: TopologyRoleConfig | null) => {
    if (!target.parent || editor.tree.getObjectById(target.uuid) !== target) return
    const nextUserData: Record<string, unknown> = { ...(target.userData || {}) }
    if (nextConfig) {
      nextUserData.topologyRole =
        nextConfig.role === 'switch' && typeof nextConfig.defaultClosed === 'boolean'
          ? { role: 'switch', defaultClosed: nextConfig.defaultClosed }
          : { role: nextConfig.role }
    } else {
      delete nextUserData.topologyRole
    }
    editor.transact(
      '修改拓扑角色',
      tx => tx.update(target.uuid, { userData: nextUserData }),
      { focusUuids: [target.uuid] }
    )
    editor.render()
  }

  const handleRoleChange = (val: string) => {
    if (!val || val === AUTO_ROLE_VALUE) {
      writeTopologyRole(null)
      return
    }
    const role = val as TopologyRoleKind
    if (role === 'switch') {
      const keepDefault =
        typeof explicitConfig?.defaultClosed === 'boolean'
          ? explicitConfig.defaultClosed
          : undefined
      writeTopologyRole(
        keepDefault !== undefined ? { role: 'switch', defaultClosed: keepDefault } : { role: 'switch' }
      )
      return
    }
    writeTopologyRole({ role })
  }

  const handleDefaultStateChange = (val: 'closed' | 'open') => {
    writeTopologyRole({
      role: 'switch',
      defaultClosed: val === 'closed'
    })
  }

  const autoLabel = `自动 · ${AUTO_ROLE_SHORT_LABELS[autoRoleKind]}`
  const roleOptions = [
    { value: AUTO_ROLE_VALUE, label: autoLabel },
    { value: 'source', label: '电源起点' },
    { value: 'switch', label: '开关节点' },
    { value: 'passthrough', label: '普通导电' },
    { value: 'isolate', label: '阻断（不导电）' }
  ]

  const hasBoundSwitchPoint = Boolean(resolvedSwitchMeta?.closedPointId)
  const showDefaultClosedSelect = explicitConfig?.role === 'switch' && !hasBoundSwitchPoint
  const effectiveDefaultClosed =
    explicitConfig?.defaultClosed ?? resolvedSwitchMeta?.defaultClosed ?? true

  return (
    <div className="dx-binding-editor__section dx-topology-role-section" data-testid="topology-role-section">
      <div className="dx-binding-editor__head">
        <span className="dx-binding-editor__title">拓扑角色</span>
      </div>

      <div className="dx-binding-editor__field">
        <span className="dx-binding-editor__label">导电与开关属性</span>
        <Select
          size="small"
          className="dx-binding-editor__full-width"
          aria-label="拓扑角色"
          value={explicitConfig ? explicitConfig.role : AUTO_ROLE_VALUE}
          options={roleOptions}
          onChange={handleRoleChange}
        />
      </div>

      {showDefaultClosedSelect && (
        <div className="dx-binding-editor__field">
          <span className="dx-binding-editor__label">默认初始状态</span>
          <Select
            size="small"
            className="dx-binding-editor__full-width"
            aria-label="默认初始状态"
            value={effectiveDefaultClosed ? 'closed' : 'open'}
            options={[
              { value: 'closed', label: '合闸' },
              { value: 'open', label: '分闸' }
            ]}
            onChange={handleDefaultStateChange}
          />
        </div>
      )}
    </div>
  )
}

export default TopologyRoleSection
