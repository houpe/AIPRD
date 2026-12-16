// 文案跟宿主的语言走：英文为底稿，繁简中文单独校对，其他语言回退英文。
import type { Locale } from '../i18n/types';

export interface OneprdEditorText {
  panelTitle: string;
  tabRules: string;
  tabDoc: string;
  tabFlow: string;
  tabHistory: string;
  /** 预览区顶部文字入口（和面板内 tab 不是同一套措辞）。 */
  barRules: string;
  /** 「预览」这类模式入口也由本组件统一出文字。 */
  barPreview: string;
  barDoc: string;
  barFlow: string;
  barHistory: string;
  close: string;
  save: string;
  saving: string;
  dirty: string;
  sync: string;
  empty: string;
  emptyHint: string;
  loadFailed: string;
  saveFailed: string;
  autoSaved: string;
  autoSaveFailed: string;
  retrying: string;
  retrySave: string;
  disconnected: string;
  conflict: string;
  corrupt: string;
  saved: string;
  restore: string;
  restored: string;
  restoreFailed: string;
  readOnly: string;
  current: string;
  pick: string;
  cancelPick: string;
  discard: string;
  refreshBlocked: string;
  discardReload: string;
  pickManual: string;
  pickTaken: string;
  rebindTaken: string;
  anchorTooLong: string;
  rebind: string;
  locate: string;
  remove: string;
  anchor: string;
  hidden: string;
  deferred: string;
  duplicate: string;
  missing: string;
  document: string;
  manual: string;
  unlinked: string;
  proposal: string;
  title: string;
  background: string;
  goal: string;
  docOutline: string;
  docRules: string;
  docIdeal: string;
  docTestCases: string;
  docRisks: string;
  docPreview: string;
  docCopyMd: string;
  docExportWord: string;
  docShare: string;
  shareSaveFailed: string;
  docCopied: string;
  docCopyFailed: string;
  docWordFailed: string;
  tabDone: string;
  acceptance: string;
  status: string;
  statusDraft: string;
  statusConfirmed: string;
  statusQuestion: string;
  nodeNext: string;
  edgeInsert: string;
  edgeRemove: string;
  flowUndo: string;
  flowRedo: string;
  nodeNew: string;
  nodeAdd: string;
  flowSelectHint: string;
  nodeName: string;
  nodeRemove: string;
  edgeAdd: string;
  edgeCondition: string;
  edgeFrom: string;
  edgeTo: string;
  linkedRules: string;
  versionsTitle: string;
  versionsEmpty: string;
  versionAi: string;
  versionManual: string;
  versionRestore: string;
  versionSync: string;
  restoreBlocked: string;
  suggestionsTitle: string;
  adopt: string;
  ignore: string;
  ruleAdd: string;
  edgesTitle: string;
  zoomIn: string;
  zoomOut: string;
  fitView: string;
  flowOpen: string;
  flowHint: string;
  layoutReset: string;
}

const ZH_CN: OneprdEditorText = {
  panelTitle: '需求',
  tabRules: '清单',
  tabDoc: '文档',
  tabFlow: '流程',
  tabHistory: '历史',
  barRules: '需求标注',
  barPreview: '预览',
  barDoc: 'PRD 文档',
  barFlow: '流程图',
  barHistory: '版本历史',
  close: '关闭',
  save: '保存',
  saving: '保存中…',
  dirty: '未保存',
  sync: '同步到对话',
  empty: '该文件还没有需求',
  emptyHint: '在对话里打开「同时生成 PRD」，生成后这里会出现 PRD 文档、流程图与需求标注。',
  loadFailed: '读取需求失败',
  saveFailed: '保存失败',
  autoSaved: '已自动保存',
  autoSaveFailed: '自动保存失败',
  retrying: '正在自动重试…',
  retrySave: '重试保存',
  disconnected: '连接中断',
  conflict: '版本已被其他人更新，请对比最新版本后再保存',
  corrupt: '需求数据损坏，暂不展示清单',
  saved: '已保存',
  restore: '恢复此版本',
  restored: '已恢复该版本',
  restoreFailed: '恢复失败',
  readOnly: '只读',
  current: '当前',
  pick: '点选元素',
  cancelPick: '取消点选',
  discard: '撤销草稿',
  refreshBlocked: '已有新版本，但你有未保存的修改；先保存或丢弃后再刷新',
  discardReload: '丢弃我的修改并载入最新版',
  pickManual: '该元素缺少 data-aiprd，请手绑选择器',
  pickTaken: '这个元素已经绑定过规则了',
  rebindTaken: '这个元素已绑定其他规则，请先解除',
  anchorTooLong: '锚点过长，换一个元素试试',
  rebind: '重绑',
  locate: '定位',
  remove: '删除',
  anchor: '锚点',
  hidden: '当前不可见',
  deferred: '当前视图未显示，打开对应弹窗后可定位',
  duplicate: '多个元素匹配，需要重绑',
  missing: '未找到元素，需要重绑',
  document: '文档规则，无角标',
  manual: '需要手绑选择器',
  unlinked: '已解除 {count} 个流程节点引用',
  proposal: '收到新的需求建议，先保存或丢弃当前草稿',
  title: '标题',
  background: '背景',
  goal: '目标',
  docOutline: '文档目录',
  docRules: '需求',
  docIdeal: 'AI 理想态',
  docTestCases: '测试集',
  docRisks: '风险',
  docPreview: '预览',
  docCopyMd: '复制 Markdown',
  docExportWord: '导出 Word',
  docShare: '分享',
  shareSaveFailed: '保存失败，无法分享',
  docCopied: '已复制 Markdown',
  docCopyFailed: '复制失败',
  docWordFailed: '导出 Word 失败',
  tabDone: '已完成',
  acceptance: '验收标准',
  status: '状态',
  statusDraft: '草稿',
  statusConfirmed: '已确认',
  statusQuestion: '待确认',
  nodeNext: '添加下一步',
  edgeInsert: '插入步骤',
  edgeRemove: '删除连线',
  flowUndo: '撤销',
  flowRedo: '重做',
  nodeNew: '新步骤',
  nodeAdd: '新增节点',
  flowSelectHint: '选中节点后可在这里编辑名称和关联规则。',
  nodeName: '节点名称',
  nodeRemove: '删除节点',
  edgeAdd: '新增连线',
  edgeCondition: '条件',
  edgeFrom: '起点',
  edgeTo: '终点',
  linkedRules: '关联规则',
  versionsTitle: '版本历史',
  versionsEmpty: '还没有历史版本',
  versionAi: 'AI 生成',
  versionManual: '手动保存',
  versionRestore: '恢复版本',
  versionSync: '同步保存',
  restoreBlocked: '有未保存的修改，先保存或丢弃再恢复',
  suggestionsTitle: '建议修改',
  adopt: '采用',
  ignore: '忽略',
  ruleAdd: '新增文档规则',
  edgesTitle: '连线',
  zoomIn: '放大',
  zoomOut: '缩小',
  fitView: '适应',
  flowOpen: '双击节点进入编辑',
  flowHint: '双击改名 · 拖圆点连线 · 点连线插入步骤或修改条件',
  layoutReset: '重排',
};

const ZH_TW: OneprdEditorText = {
  ...ZH_CN,
  panelTitle: '需求',
  tabRules: '清單',
  tabDoc: '文件',
  tabFlow: '流程',
  tabHistory: '歷史',
  barRules: '需求標註',
  barPreview: '預覽',
  barDoc: 'PRD 文件',
  barFlow: '流程圖',
  barHistory: '版本歷史',
  close: '關閉',
  save: '儲存',
  saving: '儲存中…',
  dirty: '未儲存',
  sync: '同步到對話',
  empty: '該檔案還沒有需求',
  emptyHint: '在對話裡開啟「同時產生 PRD」，生成後這裡會出現 PRD 文件、流程圖與需求標註。',
  loadFailed: '讀取需求失敗',
  saveFailed: '儲存失敗',
  autoSaved: '已自動儲存',
  autoSaveFailed: '自動儲存失敗',
  retrying: '正在自動重試…',
  retrySave: '重試儲存',
  disconnected: '連線中斷',
  conflict: '版本已被其他人更新，請對比最新版本後再儲存',
  corrupt: '需求資料損壞，暫不顯示清單',
  saved: '已儲存',
  restore: '恢復此版本',
  restored: '已恢復該版本',
  restoreFailed: '恢復失敗',
  readOnly: '唯讀',
  current: '目前',
  pick: '點選元素',
  cancelPick: '取消點選',
  discard: '撤銷草稿',
  refreshBlocked: '已有新版本，但你有未儲存的修改；先儲存或捨棄後再重新整理',
  discardReload: '捨棄我的修改並載入最新版',
  rebind: '重綁',
  locate: '定位',
  remove: '刪除',
  anchor: '錨點',
  hidden: '目前不可見',
  deferred: '目前檢視未顯示，開啟對應彈窗後可定位',
  duplicate: '多個元素符合，需要重綁',
  missing: '找不到元素，需要重綁',
  document: '文件規則，無角標',
  manual: '需要手綁選擇器',
  unlinked: '已解除 {count} 個流程節點引用',
  proposal: '收到新的需求建議，先儲存或捨棄目前草稿',
  title: '標題',
  background: '背景',
  goal: '目標',
  docOutline: '文件目錄',
  docRules: '需求',
  docIdeal: 'AI 理想態',
  docTestCases: '測試集',
  docRisks: '風險',
  docPreview: '預覽',
  docCopyMd: '複製 Markdown',
  docExportWord: '匯出 Word',
  docShare: '分享',
  shareSaveFailed: '儲存失敗，無法分享',
  docCopied: '已複製 Markdown',
  docCopyFailed: '複製失敗',
  docWordFailed: '匯出 Word 失敗',
  tabDone: '已完成',
  acceptance: '驗收標準',
  status: '狀態',
  statusDraft: '草稿',
  statusConfirmed: '已確認',
  statusQuestion: '待確認',
  nodeNext: '新增下一步',
  edgeInsert: '插入步驟',
  edgeRemove: '刪除連線',
  flowUndo: '復原',
  flowRedo: '重做',
  nodeNew: '新步驟',
  nodeAdd: '新增節點',
  flowSelectHint: '選取節點後可在這裡編輯名稱與關聯規則。',
  nodeName: '節點名稱',
  nodeRemove: '刪除節點',
  edgeAdd: '新增連線',
  edgeCondition: '條件',
  edgeFrom: '起點',
  edgeTo: '終點',
  linkedRules: '關聯規則',
  versionsTitle: '版本歷史',
  versionsEmpty: '還沒有歷史版本',
  versionAi: 'AI 生成',
  versionManual: '手動儲存',
  versionRestore: '恢復版本',
  versionSync: '同步儲存',
  restoreBlocked: '有未儲存的修改，先儲存或捨棄再恢復',
  suggestionsTitle: '建議修改',
  adopt: '採用',
  ignore: '忽略',
  ruleAdd: '新增文件規則',
  edgesTitle: '連線',
  zoomIn: '放大',
  zoomOut: '縮小',
  fitView: '適應',
  flowOpen: '雙擊節點進入編輯',
  flowHint: '雙擊改名 · 拖圓點連線 · 點連線插入步驟或修改條件',
  layoutReset: '重排',
};

const EN: OneprdEditorText = {
  panelTitle: 'Requirements',
  tabRules: 'Checklist',
  tabDoc: 'Document',
  tabFlow: 'Flow',
  tabHistory: 'History',
  barRules: 'Requirements',
  barPreview: 'Preview',
  barDoc: 'PRD doc',
  barFlow: 'Flow',
  barHistory: 'Versions',
  close: 'Close',
  save: 'Save',
  saving: 'Saving…',
  dirty: 'Unsaved',
  sync: 'Sync to chat',
  empty: 'This file has no requirements yet',
  emptyHint: 'Turn on "Generate PRD too" in the chat; the PRD document, flow chart and annotations land here.',
  loadFailed: 'Could not read requirements',
  saveFailed: 'Save failed',
  autoSaved: 'Autosaved',
  autoSaveFailed: 'Autosave failed',
  retrying: 'Retrying automatically…',
  retrySave: 'Retry save',
  disconnected: 'Connection lost',
  conflict: 'Someone updated this version. Compare with the latest before saving again',
  corrupt: 'Requirement data is corrupt, checklist hidden',
  saved: 'Saved',
  restore: 'Restore this version',
  restored: 'Version restored',
  restoreFailed: 'Restore failed',
  readOnly: 'Read only',
  current: 'Current',
  pick: 'Pick element',
  cancelPick: 'Cancel picking',
  discard: 'Discard draft',
  refreshBlocked: 'A newer version is ready, but you have unsaved changes. Save or discard first',
  discardReload: 'Discard my changes and load the latest',
  pickManual: 'This element has no data-aiprd. Bind a selector manually',
  pickTaken: 'This element is already annotated',
  rebindTaken: 'This element is bound to another rule. Unlink it first',
  anchorTooLong: 'Anchor is too long. Try another element',
  rebind: 'Rebind',
  locate: 'Locate',
  remove: 'Delete',
  anchor: 'Anchor',
  hidden: 'Currently not visible',
  deferred: 'Not in this view — open its dialog to locate',
  duplicate: 'Several elements match, rebind needed',
  missing: 'Element not found, rebind needed',
  document: 'Document rule, no badge',
  manual: 'Needs a manual selector',
  unlinked: 'Unlinked {count} flow node(s)',
  proposal: 'New requirement proposal arrived. Save or drop the current draft first',
  title: 'Title',
  background: 'Background',
  goal: 'Goal',
  docOutline: 'Document outline',
  docRules: 'Requirements',
  docIdeal: 'AI ideal state',
  docTestCases: 'Test cases',
  docRisks: 'Risks',
  docPreview: 'Preview',
  docCopyMd: 'Copy Markdown',
  docExportWord: 'Export Word',
  docShare: 'Share',
  shareSaveFailed: 'Save failed; cannot share',
  docCopied: 'Markdown copied',
  docCopyFailed: 'Copy failed',
  docWordFailed: 'Word export failed',
  tabDone: 'Done',
  acceptance: 'Acceptance',
  status: 'Status',
  statusDraft: 'Draft',
  statusConfirmed: 'Confirmed',
  statusQuestion: 'Question',
  nodeNext: 'Add next step',
  edgeInsert: 'Insert step',
  edgeRemove: 'Delete connection',
  flowUndo: 'Undo',
  flowRedo: 'Redo',
  nodeNew: 'New step',
  nodeAdd: 'Add node',
  flowSelectHint: 'Select a node to edit its name and linked rules here.',
  nodeName: 'Node name',
  nodeRemove: 'Delete node',
  edgeAdd: 'Add edge',
  edgeCondition: 'Condition',
  edgeFrom: 'From',
  edgeTo: 'To',
  linkedRules: 'Linked rules',
  versionsTitle: 'Version history',
  versionsEmpty: 'No versions yet',
  versionAi: 'AI generated',
  versionManual: 'Manual save',
  versionRestore: 'Restored',
  versionSync: 'Sync save',
  restoreBlocked: 'Unsaved changes — save or discard before restoring',
  suggestionsTitle: 'Suggested changes',
  adopt: 'Adopt',
  ignore: 'Dismiss',
  ruleAdd: 'Add document rule',
  edgesTitle: 'Connections',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  fitView: 'Fit',
  flowOpen: 'Double-click a node to edit',
  flowHint: 'Double-click to rename · drag a dot to connect · select a connection to insert a step or edit its condition',
  layoutReset: 'Relayout',
};

export function oneprdEditorText(locale: Locale): OneprdEditorText {
  if (locale === 'zh-CN') return ZH_CN;
  if (locale === 'zh-TW') return ZH_TW;
  return EN;
}
