// 独立 PRD 预览页的地址：/?projectId=<项目 id>&p=<项目 slug>&page=<页面路径>
export function previewSlug(raw: string): string {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
  return slug || 'project';
}

export function oneprdPreviewUrl(input: {
  origin: string;
  projectId: string;
  projectName?: string;
  path?: string;
}): string {
  const url = new URL('/', input.origin);
  url.searchParams.set('projectId', input.projectId);
  url.searchParams.set('p', previewSlug(input.projectName || input.projectId));
  if (input.path) url.searchParams.set('page', input.path);
  return url.toString();
}
