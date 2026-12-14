// 版本对比与复制副本的文案：英文为底稿，繁简中文单独校对，其余语言回退英文。
// 字段名和确认状态复用 editor-i18n 的现有翻译，这里只放这个组件新增的措辞。
import type { Locale } from '../i18n/types';

export interface VersionChangesText {
  title: string;
  selectedVersion: string;
  currentVersion: string;
  htmlSame: string;
  htmlChanged: string;
  htmlUnknown: string;
  doc: string;
  docNoChange: string;
  detail: string;
  status: string;
  rules: string;
  rulesNone: string;
  added: string;
  removed: string;
  changed: string;
  flow: string;
  flowNone: string;
  noPrd: string;
  copyTitle: string;
  copyName: string;
  copyAction: string;
  copySuccess: (name: string) => string;
  copyConflict: string;
  copyFailed: string;
  copyNameRequired: string;
}

const ZH_CN: VersionChangesText = {
  title: '版本变化',
  selectedVersion: '所选版本',
  currentVersion: '当前已保存',
  htmlSame: '原型 HTML 未变化',
  htmlChanged: '原型 HTML 已变化',
  htmlUnknown: '缺少 HTML 摘要，无法判断',
  doc: '文档',
  docNoChange: '标题、背景、目标未变化',
  detail: '描述',
  status: '状态',
  rules: '规则',
  rulesNone: '规则无变化',
  added: '新增',
  removed: '删除',
  changed: '修改',
  flow: '流程',
  flowNone: '流程无变化',
  noPrd: '该版本没有可比对的需求',
  copyTitle: '复制为新文件',
  copyName: '新文件名',
  copyAction: '复制此版本',
  copySuccess: (name) => `已复制到 ${name}`,
  copyConflict: '同名文件已存在',
  copyFailed: '复制失败',
  copyNameRequired: '请填写文件名',
};

const ZH_TW: VersionChangesText = {
  ...ZH_CN,
  title: '版本變化',
  selectedVersion: '所選版本',
  currentVersion: '目前已儲存',
  htmlSame: '原型 HTML 未變化',
  htmlChanged: '原型 HTML 已變化',
  htmlUnknown: '缺少 HTML 摘要，無法判斷',
  doc: '文件',
  docNoChange: '標題、背景、目標未變化',
  detail: '描述',
  status: '狀態',
  rules: '規則',
  rulesNone: '規則無變化',
  added: '新增',
  removed: '刪除',
  changed: '修改',
  flow: '流程',
  flowNone: '流程無變化',
  noPrd: '該版本沒有可比對的需求',
  copyTitle: '複製為新檔案',
  copyName: '新檔案名稱',
  copyAction: '複製此版本',
  copySuccess: (name) => `已複製到 ${name}`,
  copyConflict: '同名檔案已存在',
  copyFailed: '複製失敗',
  copyNameRequired: '請填寫檔案名稱',
};

const EN: VersionChangesText = {
  title: 'Version changes',
  selectedVersion: 'Selected',
  currentVersion: 'Current saved',
  htmlSame: 'Prototype HTML unchanged',
  htmlChanged: 'Prototype HTML changed',
  htmlUnknown: 'Prototype HTML summary unavailable',
  doc: 'Document',
  docNoChange: 'Title, background and goal unchanged',
  detail: 'Detail',
  status: 'Status',
  rules: 'Rules',
  rulesNone: 'No rule changes',
  added: 'Added',
  removed: 'Removed',
  changed: 'Changed',
  flow: 'Flow',
  flowNone: 'No flow changes',
  noPrd: 'This version has no requirements to compare',
  copyTitle: 'Copy as new file',
  copyName: 'New file name',
  copyAction: 'Copy this version',
  copySuccess: (name) => `Copied to ${name}`,
  copyConflict: 'A file with that name already exists',
  copyFailed: 'Copy failed',
  copyNameRequired: 'Enter a file name',
};

export function versionChangesText(locale: Locale): VersionChangesText {
  if (locale === 'zh-CN') return ZH_CN;
  if (locale === 'zh-TW') return ZH_TW;
  return EN;
}
