// Copies live next to the component: English is the base, zh-CN/zh-TW are
// curated, every other supported locale falls back to English rather than
// showing a half-translated panel.
import type { Locale } from '../i18n/types';

export interface PrdDeliveryText {
  title: string;
  exportZip: string;
  downloadReview: string;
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
