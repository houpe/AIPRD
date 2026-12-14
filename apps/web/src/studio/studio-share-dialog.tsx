import { Download, FileText, Send, X } from 'lucide-react';
import { useState } from 'react';
import { validDestination } from './studio-library';

type Props = {
  options: { id: string; label: string }[];
  selected: string;
  summary: string;
  onSelect: (id: string) => void;
  onExportHtml: () => Promise<string | null>;
  onPublish: (destination: string) => Promise<string | null>;
  // 迭代分享不提供 ZIP：ZIP 只导当前页。
  onZip?: (() => Promise<string | null>) | undefined;
  onClose: () => void;
};

export function StudioShareDialog(props: Props) {
  const [destination, setDestination] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  async function run(task: () => Promise<string | null>, done: string) {
    setBusy(true);
    setNote(null);
    try {
      const result = await task();
      setNote(
        result
          ? { ok: true, text: `${done}${result}` }
          : { ok: false, text: '没有导出：可能已拒绝或缺少可读版本，看左侧提示。' },
      );
    } catch (error) {
      setNote({ ok: false, text: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  }

  const canPublish = validDestination(destination) && !busy;

  return (
    <div className="studio-overlay" role="dialog" aria-modal="true" aria-label="分享与导出">
      <div className="studio-dialog is-share">
        <header className="studio-dialog-head">
          <span>分享与导出</span>
          <button
            type="button"
            className="studio-icon-btn"
            onClick={props.onClose}
            aria-label="关闭"
          >
            <X size={14} />
          </button>
        </header>

        <div className="studio-dialog-body">
          <div className="studio-share-scope">
            {props.options.map((option) => (
              <button
                type="button"
                key={option.id}
                className={`studio-chip${props.selected === option.id ? ' is-on' : ''}`}
                onClick={() => props.onSelect(option.id)}
              >
                {option.label}
              </button>
            ))}
          </div>
          <p className="studio-model">{props.summary}</p>
          {!props.onZip && (
            <p className="studio-model">ZIP 交付包只导出当前页，迭代请用 HTML 评审页或发布。</p>
          )}

          <div className="studio-share-actions">
            <button
              type="button"
              className="studio-ghost"
              disabled={busy}
              onClick={() => run(props.onExportHtml, '已生成评审页：')}
            >
              <FileText size={13} /> HTML 评审页
            </button>
            {props.onZip && (
              <button
                type="button"
                className="studio-ghost"
                disabled={busy}
                onClick={() => run(props.onZip as () => Promise<string | null>, '已导出：')}
              >
                <Download size={13} /> ZIP 交付包
              </button>
            )}
          </div>

          <p className="studio-model">
            评审页是一个 HTML 文件，包含所选范围内全部页面，可直接转发同事。
          </p>

          <div className="studio-share-publish">
            <input
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
              placeholder="https:// 对象存储预签名 PUT 地址"
              aria-label="发布地址"
            />
            <button
              type="button"
              className="studio-primary"
              disabled={!canPublish}
              onClick={() => run(() => props.onPublish(destination), '已发布：')}
            >
              <Send size={13} /> 发布
            </button>
          </div>
          <p className="studio-model">
            预签名地址只用于这一次上传，不会保存。返回的是去掉签名的地址，读权限取决于存储桶设置。
          </p>

          {note && <p className={`studio-note${note.ok ? '' : ' is-error'}`}>{note.text}</p>}
        </div>
      </div>
    </div>
  );
}
