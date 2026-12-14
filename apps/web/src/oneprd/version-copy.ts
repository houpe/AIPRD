// 旧版本另存副本：同一版本在本项目里再落一份新 HTML。冲突交给服务端 409 判定，
// 这里只负责把结果翻译成表单能显示的三种结局，不猜文件名也不覆盖原页。

export type CopyOutcome =
  | { ok: true; path: string }
  | { ok: false; kind: 'empty' | 'conflict' | 'failed'; detail: string };

export function copyName(path: string, version: number): string {
  const file = path.split('/').pop() ?? path;
  return `${file.replace(/\.html?$/i, '')}-v${version}.html`;
}

export function around(filePath: string, name: string): string {
  const slash = filePath.lastIndexOf('/');
  return `${slash === -1 ? '' : filePath.slice(0, slash + 1)}${name.replace(/^\/+/, '')}`;
}

async function failureText(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: { message?: string } };
    return body.error?.message ? `: ${body.error.message}` : ` (${response.status})`;
  } catch {
    return ` (${response.status})`;
  }
}

export async function copyVersion(
  send: (init: RequestInit) => Promise<Response>,
  path: string,
  name: string,
): Promise<CopyOutcome> {
  const typed = name.trim();
  if (!typed) return { ok: false, kind: 'empty', detail: '' };
  const target = around(path, typed);
  try {
    const response = await send({ method: 'POST', body: JSON.stringify({ name: target }) });
    if (response.status === 409) return { ok: false, kind: 'conflict', detail: '' };
    if (!response.ok) {
      return { ok: false, kind: 'failed', detail: await failureText(response) };
    }
    try {
      const body = (await response.json()) as { file?: { name?: string }; name?: string };
      return { ok: true, path: body.file?.name ?? body.name ?? target };
    } catch {
      // 服务端可能返回空正文，新名字就用请求里的相对路径。
      return { ok: true, path: target };
    }
  } catch {
    return { ok: false, kind: 'failed', detail: '' };
  }
}
