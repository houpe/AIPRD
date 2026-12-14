// 文案跟宿主的语言走：英文为底稿，繁简中文单独校对，其他语言回退英文。
import type { Locale } from '../i18n/types';

export interface PageDirectoryText {
  title: string;
  search: string;
  latest: string;
  frozen: string;
  loose: string;
  newFolder: string;
  addFolder: string;
  moveUp: string;
  moveDown: string;
  folder: string;
  empty: string;
  blocked: string;
  loadFailed: string;
}

const EN: PageDirectoryText = {
  title: 'Pages',
  search: 'Search pages',
  latest: 'Latest version',
  frozen: 'Frozen',
  loose: 'Ungrouped',
  newFolder: 'New group',
  addFolder: 'Add group',
  moveUp: 'Move up',
  moveDown: 'Move down',
  folder: 'Group',
  empty: 'No HTML pages yet',
  blocked: 'That page has no frozen version in this delivery, so the latest file is not opened',
  loadFailed: 'Could not load deliveries',
};

const ZH_CN: PageDirectoryText = {
  title: '页面目录',
  search: '搜索页面',
  latest: '最新版本',
  frozen: '已冻结',
  loose: '未分组',
  newFolder: '新建分组',
  addFolder: '添加分组',
  moveUp: '上移',
  moveDown: '下移',
  folder: '分组',
  empty: '还没有 HTML 页面',
  blocked: '该页在这次交付里没有冻结版本，不能打开最新内容',
  loadFailed: '交付列表加载失败',
};

const ZH_TW: PageDirectoryText = {
  title: '頁面目錄',
  search: '搜尋頁面',
  latest: '最新版本',
  frozen: '已凍結',
  loose: '未分組',
  newFolder: '新增分組',
  addFolder: '加入分組',
  moveUp: '上移',
  moveDown: '下移',
  folder: '分組',
  empty: '還沒有 HTML 頁面',
  blocked: '該頁在這次交付裡沒有凍結版本，不能開啟最新內容',
  loadFailed: '交付列表載入失敗',
};

export function pageDirectoryText(locale: Locale): PageDirectoryText {
  if (locale === 'zh-CN') return ZH_CN;
  if (locale === 'zh-TW') return ZH_TW;
  return EN;
}
