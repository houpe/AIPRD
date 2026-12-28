import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../i18n';
import { oneprdEditorText } from './editor-i18n';
import { buildDrawing, nodeId, readDrawing } from './drawio-model';
import { FlowEditor } from './FlowEditor';

type Props = ComponentProps<typeof FlowEditor> & { toolsHost?: HTMLElement | null };
type Cell = { id: string };
type DrawUi = {
  editor: { graph: {
    model: { getCell: (id: string) => Cell | undefined };
    getSelectionCell: () => Cell | null;
    setSelectionCell: (cell: Cell) => void;
    scrollCellToVisible: (cell: Cell) => void;
    getSelectionModel: () => { addListener: (name: string, callback: () => void) => void };
  } };
  importFiles: (files: File[], x: number, y: number) => void;
  getFileData: (xml: boolean) => string;
};
type DrawWindow = Window & { Draw?: { loadPlugin: (callback: (ui: DrawUi) => void) => void } };
const source = '/drawio/32.8.8-local/index.html?embed=1&proto=json&offline=1&local=1&libraries=1&noExitBtn=1&noSaveBtn=1&saveAndExit=0&modified=0&plugins=0&ui=kennedy&lang=';

function download(name: string, url: string) {
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
}

function DrawioIframeEditor(props: Props) {
  const { draft, initialNode, focusRule, onRule, onChange } = props;
  const { locale } = useI18n();
  const zh = locale.startsWith('zh');
  const text = oneprdEditorText(locale);
  const frame = useRef<HTMLIFrameElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const ui = useRef<DrawUi>();
  const latest = useRef(draft);
  const [selected, select] = useState<string>();
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [attempt, retry] = useState(0);
  const node = draft.nodes.find(item => item.id === selected);
  const focus = initialNode ?? draft.nodes.find(item => item.ruleIds.includes(focusRule ?? ''))?.id;

  const send = useCallback((message: object) => {
    frame.current?.contentWindow?.postMessage(JSON.stringify(message), window.location.origin);
  }, []);
  const load = useCallback(() => {
    try {
      send({ action: 'load', xml: buildDrawing(latest.current), autosave: 1, title: latest.current.title });
    } catch {
      setInvalid(true);
    }
  }, [send]);

  // Only an external version (AI, discard or restore) should reset Draw.io undo history.
  useLayoutEffect(() => {
    const previous = latest.current;
    latest.current = draft;
    if (ready && (previous.drawio !== draft.drawio || previous.edges !== draft.edges || previous.nodes !== draft.nodes)) load();
  }, [draft, ready, load]);

  useLayoutEffect(() => {
    const timer = window.setTimeout(() => setFailed(true), 15000);
    const receive = (event: MessageEvent) => {
      const child = frame.current?.contentWindow as DrawWindow | null;
      if (!child || event.source !== child || event.origin !== window.location.origin || typeof event.data !== 'string') return;
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      if (message?.event === 'init') {
        child.Draw?.loadPlugin(editor => {
          ui.current = editor;
          const graph = editor.editor.graph;
          graph.getSelectionModel().addListener('change', () => select(nodeId(graph.getSelectionCell()?.id ?? '')));
        });
        load();
      } else if (message?.event === 'load') {
        window.clearTimeout(timer);
        setInvalid(!!message.error);
        setReady(!message.error);
      } else if (message?.event === 'autosave' || message?.event === 'save') {
        try {
          latest.current = readDrawing(latest.current, message.xml);
          onChange(latest.current);
          setInvalid(false);
        } catch {
          setInvalid(true);
        }
      } else if (message?.event === 'export' && /^data:image\/(svg\+xml|png)[;,]/.test(message.data)) {
        download(latest.current.title + (message.format === 'xmlpng' ? '.png' : '.svg'), message.data);
      }
    };
    window.addEventListener('message', receive);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('message', receive);
    };
  }, [attempt, onChange, zh, load]);

  useEffect(() => {
    const graph = ui.current?.editor.graph;
    if (!ready || !focus || !graph) return;
    const cell = graph.model.getCell('oneprd:' + focus) ?? graph.model.getCell(focus);
    if (cell) {
      graph.setSelectionCell(cell);
      graph.scrollCellToVisible(cell);
    }
  }, [ready, focus]);

  function linkRule(id: string) {
    if (!node || !id) return;
    const ruleIds = node.ruleIds.includes(id) ? node.ruleIds.filter(key => key !== id) : [...node.ruleIds, id];
    const nodes = draft.nodes.map(item => item === node ? { ...node, ruleIds } : item);
    latest.current = { ...draft, nodes };
    onChange(latest.current);
  }
  function exportFile(format: string) {
    if (format === 'drawio') {
      const xml = ui.current?.getFileData(true) ?? buildDrawing(draft);
      const url = URL.createObjectURL(new Blob([xml], { type: 'application/xml' }));
      download(draft.title + '.drawio', url);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } else if (format) send({ action: 'export', format, currentPage: true, border: 8 });
  }

  if (failed) return <>
    <div role="alert">{zh ? '本地 Draw.io 未加载' : 'Local Draw.io unavailable'}
      <button className="oneprd-link" type="button" onClick={() => { setFailed(false); retry(attempt + 1); }}>{zh ? '重试' : 'Retry'}</button>
    </div>
    {!draft.drawio && <FlowEditor {...props} />}
  </>;
  const tools = (
    <div className="oneprd-drawio__bar">
      {!props.toolsHost && <strong>Draw.io</strong>}
      <input hidden type="file" ref={input} accept=".drawio,.xml,.svg,.png" onChange={event => {
        const file = event.target.files?.[0];
        if (file) ui.current?.importFiles([file], 40, 40);
        event.target.value = '';
      }} />
      <button className="oneprd-button" type="button" disabled={!ready} onClick={() => input.current?.click()}>{zh ? '导入' : 'Import'}</button>
      <select className="oneprd-button" aria-label={zh ? '导出流程图' : 'Export diagram'} value="" disabled={!ready} onChange={event => exportFile(event.target.value)}>
        <option value="">{zh ? '导出' : 'Export'}</option>
        <option value="drawio">.drawio</option><option value="xmlsvg">SVG</option><option value="xmlpng">PNG</option>
      </select>
      {node && <>
        <span title={node.label}>{node.label}</span>
        {node.ruleIds.map(id => {
          const rule = draft.rules.find(item => item.id === id);
          if (!rule) return null;
          const label = '#' + rule.number + ' ' + rule.title;
          return rule.anchor ? <button key={id} className="oneprd-node__rule" type="button" onClick={() => onRule(id)}>{label}</button>
            : <span key={id} className="oneprd-node__rule">{label}</span>;
        })}
        {!!draft.rules.length && <select className="oneprd-button" aria-label={text.linkedRules} value="" onChange={event => linkRule(event.target.value)}>
          <option value="">{text.linkedRules}</option>
          {draft.rules.map(rule => <option key={rule.id} value={rule.id}>
            {node.ruleIds.includes(rule.id) ? (zh ? '取消关联 ' : 'Unlink ') : ''}#{rule.number} {rule.title}
          </option>)}
        </select>}
      </>}
      {invalid && <span role="alert">{zh ? '图稿解析失败，未保存' : 'Could not parse diagram. Changes unsaved.'}</span>}
    </div>
  );
  return <div className="oneprd-drawio">
    {props.toolsHost ? createPortal(tools, props.toolsHost) : tools}
    <iframe ref={frame} title="Draw.io" src={source + (zh ? 'zh' : 'en')} onLoad={event => {
      // Browsers emit load even for an HTTP 404 inside an iframe.
      if (!event.currentTarget.contentDocument?.querySelector('script[src="js/main.js"]')) setFailed(true);
    }} />
  </div>;
}

export function DrawioEditor(props: Props) {
  // Browser-service builds omit the offline draw.io bundle and use the built-in flow editor.
  if (process.env.NEXT_PUBLIC_ONEDESIGN_SERVICE === '1') return <FlowEditor {...props} />;
  return <DrawioIframeEditor {...props} />;
}
