// Copies live next to the component: English is the base, zh-CN/zh-TW are
// curated, every other supported locale falls back to English rather than
// showing a half-translated panel.
import type { Locale } from '../i18n/types';

export interface PrdDeliveryText {
  title: string;
  exportZip: string;
  downloadReview: string;
  downloadOffline: string;
  exportNeedsSave: string;
  freezeTitle: string;
  name: string;
  reviewNotes: string;
  version: string;
  freeze: string;
  review: string;
  deliveries: string;
  empty: string;
  publishTitle: string;
  destination: string;
  confirm: string;
  publishAction: string;
  issuesLabel: string;
  noIssues: string;
  scopeLabel: string;
  issueLimit: (max: number) => string;
  httpsOnly: string;
  hostLabel: string;
  addPage: string;
  pageFile: (index: number) => string;
  pageVersion: (index: number) => string;
  moveUp: (index: number) => string;
  moveDown: (index: number) => string;
  removePage: (index: number) => string;
}

const EN: PrdDeliveryText = {
  title: 'Freeze and deliver',
  exportZip: 'Export current version ZIP',
  downloadReview: 'Download review page',
  downloadOffline: 'Download offline review',
  exportNeedsSave: 'Save the current version before exporting.',
  freezeTitle: 'Freeze iteration',
  name: 'Name',
  reviewNotes: 'Review notes',
  version: 'Version',
  freeze: 'Freeze',
  review: 'Open review page',
  deliveries: 'Frozen iterations',
  empty: 'Nothing frozen yet.',
  publishTitle: 'Publish review page',
  destination: 'Destination',
  confirm: 'I confirm the scope and destination',
  publishAction: 'Publish',
  issuesLabel: 'Frozen review notes',
  noIssues: 'No review notes were frozen.',
  scopeLabel: 'Frozen pages',
  issueLimit: (max) => `At most ${max} review notes, one per line. Trim before freezing.`,
  httpsOnly: 'Publish needs an https:// destination.',
  hostLabel: 'Publishing to',
  addPage: 'Add page',
  pageFile: (index) => `Page ${index} file`,
  pageVersion: (index) => `Page ${index} version`,
  moveUp: (index) => `Move page ${index} up`,
  moveDown: (index) => `Move page ${index} down`,
  removePage: (index) => `Remove page ${index}`,
};

const ZH_CN: PrdDeliveryText = {
  title: '冻结与交付',
  exportZip: '导出当前版本 ZIP',
  downloadReview: '下载离线评审页',
  downloadOffline: '下载整轮离线页',
  exportNeedsSave: '当前有未保存修改，请先保存版本再导出。',
  freezeTitle: '冻结迭代',
  name: '名称',
  reviewNotes: '评审事项',
  version: '版本',
  freeze: '冻结',
  review: '打开评审页',
  deliveries: '已冻结的迭代',
  empty: '还没有冻结点。',
  publishTitle: '发布评审页',
  destination: '目标地址',
  confirm: '我确认发布范围与目的地',
  publishAction: '发布',
  issuesLabel: '冻结的评审事项',
  noIssues: '没有冻结评审事项。',
  scopeLabel: '冻结的页面范围',
  issueLimit: (max) => `评审事项最多 ${max} 条，每行一条。请拆分后再冻结。`,
  httpsOnly: '发布地址必须是 https:// 开头的地址。',
  hostLabel: '将发布到',
  addPage: '添加页面',
  pageFile: (index) => `第 ${index} 页文件`,
  pageVersion: (index) => `第 ${index} 页版本`,
  moveUp: (index) => `上移第 ${index} 页`,
  moveDown: (index) => `下移第 ${index} 页`,
  removePage: (index) => `移除第 ${index} 页`,
};

const ZH_TW: PrdDeliveryText = {
  title: '凍結與交付',
  exportZip: '匯出目前版本 ZIP',
  downloadReview: '下載離線評審頁',
  downloadOffline: '下載整輪離線頁',
  exportNeedsSave: '目前有未儲存的修改，請先儲存版本再匯出。',
  freezeTitle: '凍結迭代',
  name: '名稱',
  reviewNotes: '評審事項',
  version: '版本',
  freeze: '凍結',
  review: '開啟評審頁',
  deliveries: '已凍結的迭代',
  empty: '還沒有凍結點。',
  publishTitle: '發佈評審頁',
  destination: '目標位址',
  confirm: '我確認發佈範圍與目的地',
  publishAction: '發佈',
  issuesLabel: '凍結的評審事項',
  noIssues: '沒有凍結評審事項。',
  scopeLabel: '凍結的頁面範圍',
  issueLimit: (max) => `評審事項最多 ${max} 條，每行一條。請拆分後再凍結。`,
  httpsOnly: '發佈位址必須是 https:// 開頭的位址。',
  hostLabel: '將發佈到',
  addPage: '新增頁面',
  pageFile: (index) => `第 ${index} 頁檔案`,
  pageVersion: (index) => `第 ${index} 頁版本`,
  moveUp: (index) => `上移第 ${index} 頁`,
  moveDown: (index) => `下移第 ${index} 頁`,
  removePage: (index) => `移除第 ${index} 頁`,
};

export function prdDeliveryText(locale: Locale): PrdDeliveryText {
  if (locale === 'zh-CN') return ZH_CN;
  if (locale === 'zh-TW') return ZH_TW;
  return EN;
}
