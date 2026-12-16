import { Fragment, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { Icon } from '../components/Icon';
import {
  addFolder,
  assignFolder,
  moveFolder,
  pageFolderScope,
  projectFileLabel,
  type PageFolder,
  type PageMeta,
} from './page-library';
import './ProjectFileTree.css';

export type TreeFileKind = 'page' | 'board' | 'other';

export interface ProjectTreeFile {
  path: string;
  title: string;
  kind: TreeFileKind;
  badge?: string | number;
}

export interface ProjectTreeFolder {
  id: string;
  name: string;
  parentId: string | null;
  scope: TreeFileKind;
  /** User-created folders can receive drag/drop; path-derived folders cannot. */
  custom: boolean;
  folders: ProjectTreeFolder[];
  files: ProjectTreeFile[];
}

export interface ProjectTreeGroup {
  kind: TreeFileKind;
  label: string;
  count: number;
  folders: ProjectTreeFolder[];
  files: ProjectTreeFile[];
}

const GROUP_LABEL: Record<TreeFileKind, string> = {
  page: '页面',
  board: '白板',
  other: '其他',
};

const FILE_ICON = { page: 'file-text', board: 'artboard', other: 'file' } as const;

const GROUP_TEST_ID: Record<TreeFileKind, string> = {
  page: 'pages',
  board: 'boards',
  other: 'other',
};

function folderSize(folder: ProjectTreeFolder): number {
  return (
    folder.files.length + folder.folders.reduce((sum, child) => sum + folderSize(child), 0)
  );
}

function pathFolderFor(group: ProjectTreeGroup, file: ProjectTreeFile): ProjectTreeFolder | null {
  const parts = file.path.split('/').slice(0, -1).filter(Boolean);
  if (parts.length === 0) return null;
  let siblings = group.folders;
  let current: ProjectTreeFolder | null = null;
  let prefix = '';
  for (const part of parts) {
    prefix = prefix ? `${prefix}/${part}` : part;
    const id = `__path__:${file.kind}:${prefix}`;
    let next = siblings.find((candidate) => candidate.id === id);
    if (!next) {
      next = {
        id,
        name: part,
        parentId: current === null ? null : (current as ProjectTreeFolder).id,
        scope: file.kind,
        custom: false,
        folders: [],
        files: [],
      };
      siblings.push(next);
    }
    current = next;
    siblings = next.folders;
  }
  return current;
}

/** Build the shared 页面 / 白板 / 其他 tree from files + persisted project folder meta. */
export function buildProjectTree(files: ProjectTreeFile[], meta: PageMeta): ProjectTreeGroup[] {
  const groups: ProjectTreeGroup[] = (['page', 'board', 'other'] as const).map((kind) => ({
    kind,
    label: GROUP_LABEL[kind],
    count: 0,
    folders: [],
    files: [],
  }));
  const byKind = new Map(groups.map((group) => [group.kind, group]));
  const folderMaps = new Map<TreeFileKind, Map<string, ProjectTreeFolder>>();
  for (const kind of ['page', 'board', 'other'] as const) folderMaps.set(kind, new Map());

  for (const folder of meta.folders) {
    const scope = pageFolderScope(folder);
    const map = folderMaps.get(scope);
    if (!map) continue;
    map.set(folder.id, {
      id: folder.id,
      name: folder.name,
      parentId: folder.parentId ?? null,
      scope,
      custom: true,
      folders: [],
      files: [],
    });
  }
  for (const kind of ['page', 'board', 'other'] as const) {
    const group = byKind.get(kind)!;
    const map = folderMaps.get(kind)!;
    for (const node of map.values()) {
      const parent = node.parentId ? map.get(node.parentId) : undefined;
      if (parent) parent.folders.push(node);
      else group.folders.push(node);
    }
  }

  for (const file of files) {
    const group = byKind.get(file.kind);
    if (!group) continue;
    group.count += 1;
    const folderId = meta.folderOf[file.path];
    const hasCustom = folderId ? folderMaps.get(file.kind)?.get(folderId) : undefined;
    if (hasCustom) {
      hasCustom.files.push(file);
      continue;
    }
    const pathFolder = pathFolderFor(group, file);
    if (pathFolder) pathFolder.files.push(file);
    else group.files.push(file);
  }

  const sortFolders = (folders: ProjectTreeFolder[]) => {
    folders.sort((left, right) => left.name.localeCompare(right.name));
    folders.forEach((folder) => sortFolders(folder.folders));
  };
  for (const group of groups) sortFolders(group.folders);

  return groups.filter((group) => group.count > 0 || group.folders.length > 0);
}

type DragPayload =
  | { type: 'file'; file: ProjectTreeFile }
  | { type: 'folder'; id: string; scope: TreeFileKind };

function uniqueFolderName(meta: PageMeta, base: string, scope: TreeFileKind): string {
  const names = new Set(
    meta.folders
      .filter((folder) => (folder.parentId ?? null) === null && pageFolderScope(folder) === scope)
      .map((folder) => folder.name),
  );
  if (!names.has(base)) return base;
  let index = 2;
  while (names.has(`${base} ${index}`)) index += 1;
  return `${base} ${index}`;
}

export function ProjectFileTree({
  files,
  meta,
  editable = false,
  selectedPath = null,
  onMetaChange,
  onSelectFile,
  renderChild,
  leading,
  embedded = false,
}: {
  files: ProjectTreeFile[];
  meta: PageMeta;
  editable?: boolean;
  selectedPath?: string | null;
  onMetaChange?: (meta: PageMeta) => void;
  onSelectFile?: (file: ProjectTreeFile) => void;
  renderChild?: (file: ProjectTreeFile) => ReactNode;
  leading?: ReactNode;
  embedded?: boolean;
}) {
  const Wrapper = embedded ? 'div' : 'nav';
  const groups = useMemo(() => buildProjectTree(files, meta), [files, meta]);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [creatingScope, setCreatingScope] = useState<TreeFileKind | null>(null);
  const [folderDraft, setFolderDraft] = useState('');
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const dragRef = useRef<DragPayload | null>(null);

  const toggle = (key: string) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const applyMeta = (next: PageMeta) => {
    if (next !== meta) onMetaChange?.(next);
  };

  const clearDrag = () => {
    dragRef.current = null;
    setDraggingKey(null);
    setDropTarget(null);
  };

  const startFileDrag = (event: DragEvent, file: ProjectTreeFile) => {
    if (!editable) return;
    dragRef.current = { type: 'file', file };
    setDraggingKey(`file:${file.path}`);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', file.path);
  };

  const startFolderDrag = (event: DragEvent, folder: ProjectTreeFolder) => {
    if (!editable || !folder.custom) return;
    dragRef.current = { type: 'folder', id: folder.id, scope: folder.scope };
    setDraggingKey(`folder:${folder.id}`);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', folder.id);
  };

  const allowFolderDrop = (event: DragEvent, folder: ProjectTreeFolder) => {
    if (!editable || !folder.custom) return;
    const drag = dragRef.current;
    if (!drag) return;
    if (drag.type === 'file' && drag.file.kind !== folder.scope) return;
    if (drag.type === 'folder' && (drag.scope !== folder.scope || drag.id === folder.id)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    setDropTarget(`folder:${folder.id}`);
  };

  const dropOnFolder = (event: DragEvent, folder: ProjectTreeFolder) => {
    if (!editable || !folder.custom) return;
    event.preventDefault();
    event.stopPropagation();
    const drag = dragRef.current;
    clearDrag();
    if (!drag) return;
    if (drag.type === 'file' && drag.file.kind === folder.scope) {
      applyMeta(assignFolder(meta, drag.file.path, folder.id));
    } else if (drag.type === 'folder' && drag.scope === folder.scope && drag.id !== folder.id) {
      applyMeta(moveFolder(meta, drag.id, folder.id));
    }
  };

  const allowGroupDrop = (event: DragEvent, group: ProjectTreeGroup) => {
    if (!editable) return;
    const drag = dragRef.current;
    if (!drag) return;
    if (drag.type === 'file' && drag.file.kind !== group.kind) return;
    if (drag.type === 'folder' && drag.scope !== group.kind) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    setDropTarget(`group:${group.kind}`);
  };

  const dropOnGroup = (event: DragEvent, group: ProjectTreeGroup) => {
    if (!editable) return;
    event.preventDefault();
    const drag = dragRef.current;
    clearDrag();
    if (!drag) return;
    if (drag.type === 'file' && drag.file.kind === group.kind) {
      applyMeta(assignFolder(meta, drag.file.path, null));
    } else if (drag.type === 'folder' && drag.scope === group.kind) {
      applyMeta(moveFolder(meta, drag.id, null));
    }
  };

  const beginCreate = (scope: TreeFileKind) => {
    setCollapsed((current) => {
      if (!current.has(`group:${scope}`)) return current;
      const next = new Set(current);
      next.delete(`group:${scope}`);
      return next;
    });
    setCreatingScope(scope);
    setFolderDraft('新建文件夹');
  };

  const submitCreate = (scope: TreeFileKind) => {
    const base = folderDraft.trim() || '新建文件夹';
    const name = uniqueFolderName(meta, base, scope);
    const id = `g-${Math.random().toString(36).slice(2, 10)}`;
    applyMeta(addFolder(meta, name, id, { scope }));
    setCreatingScope(null);
    setFolderDraft('');
  };

  const fileButton = (file: ProjectTreeFile) => (
    <button
      key={file.path}
      type="button"
      className={`pv-nav-item od-tooltip${file.path === selectedPath ? ' is-active' : ''}${draggingKey === `file:${file.path}` ? ' is-dragging' : ''}`}
      data-tooltip={file.path}
      data-tooltip-placement="right"
      aria-current={file.path === selectedPath ? 'page' : undefined}
      title={file.path}
      draggable={editable}
      onDragStart={editable ? (event) => startFileDrag(event, file) : undefined}
      onDragEnd={editable ? clearDrag : undefined}
      onClick={() => onSelectFile?.(file)}
    >
      <span className="pv-nav-item__row">
        <Icon name={FILE_ICON[file.kind]} size={16} className={`pv-icon--${file.kind}`} />
        <span className="pv-nav-item__name">{projectFileLabel(file.title || file.path)}</span>
        {file.badge !== undefined && file.badge !== 0 ? (
          <span className="pv-nav-item__badge">{file.badge}</span>
        ) : null}
      </span>
    </button>
  );

  const fileItem = (file: ProjectTreeFile) => {
    const child = renderChild?.(file);
    if (!child) return fileButton(file);
    return (
      <Fragment key={file.path}>
        {fileButton(file)}
        <div className="pv-folder__children" role="group" aria-label={file.title}>{child}</div>
      </Fragment>
    );
  };

  const folderItem = (folder: ProjectTreeFolder) => {
    const key = `folder:${folder.id}`;
    const isCollapsed = collapsed.has(key);
    return (
      <div
        className={`pv-folder${dropTarget === `folder:${folder.id}` ? ' is-drop-target' : ''}`}
        key={folder.id}
      >
        <button
          type="button"
          className={`pv-folder__toggle${draggingKey === `folder:${folder.id}` ? ' is-dragging' : ''}`}
          aria-expanded={!isCollapsed}
          draggable={editable && folder.custom}
          onDragStart={editable && folder.custom ? (event) => startFolderDrag(event, folder) : undefined}
          onDragEnd={editable ? clearDrag : undefined}
          onDragOver={editable ? (event) => allowFolderDrop(event, folder) : undefined}
          onDrop={editable ? (event) => dropOnFolder(event, folder) : undefined}
          onClick={() => toggle(key)}
        >
          <Icon name={isCollapsed ? 'chevron-right' : 'chevron-down'} size={13} />
          <Icon name="folder" size={14} />
          <span className="pv-folder__name">{folder.name}</span>
          <span className="pv-folder__count">{folderSize(folder)}</span>
        </button>
        {isCollapsed ? null : (
          <div className="pv-folder__children">
            {folder.folders.map(folderItem)}
            {folder.files.map(fileItem)}
          </div>
        )}
      </div>
    );
  };

  return (
    <Wrapper className="pv-tree" aria-label="项目页面">
      {leading}
      {groups.map((group) => {
        const key = `group:${group.kind}`;
        const isCollapsed = collapsed.has(key);
        return (
          <div
            className={`pv-group${dropTarget === `group:${group.kind}` ? ' is-drop-target' : ''}`}
            key={group.kind}
            data-testid={`pv-group-${GROUP_TEST_ID[group.kind]}`}
            onDragOver={editable ? (event) => allowGroupDrop(event, group) : undefined}
            onDrop={editable ? (event) => dropOnGroup(event, group) : undefined}
          >
            <div className="pv-group__head">
              <button
                type="button"
                className="pv-group__toggle"
                aria-expanded={!isCollapsed}
                onClick={() => toggle(key)}
              >
                <Icon name={isCollapsed ? 'chevron-right' : 'chevron-down'} size={13} />
                <span className="pv-group__name">{group.label}</span>
                <span className="pv-group__count">{group.count}</span>
              </button>
              {editable ? (
                <button
                  type="button"
                  className="pv-group__add od-tooltip"
                  data-tooltip="新建文件夹"
                  data-tooltip-placement="right"
                  aria-label={`在${group.label}下新建文件夹`}
                  title="新建文件夹"
                  onClick={(event) => {
                    event.stopPropagation();
                    beginCreate(group.kind);
                  }}
                >
                  <Icon name="plus" size={13} />
                </button>
              ) : null}
            </div>
            {isCollapsed ? null : (
              <div className="pv-group__children">
                {creatingScope === group.kind ? (
                  <form
                    className="pv-folder-create"
                    onSubmit={(event) => {
                      event.preventDefault();
                      submitCreate(group.kind);
                    }}
                  >
                    <input
                      autoFocus
                      aria-label="新建文件夹名称"
                      value={folderDraft}
                      placeholder="文件夹名称"
                      onChange={(event) => setFolderDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') {
                          event.preventDefault();
                          setCreatingScope(null);
                          setFolderDraft('');
                        }
                      }}
                    />
                    <button type="submit">确定</button>
                    <button
                      type="button"
                      onClick={() => {
                        setCreatingScope(null);
                        setFolderDraft('');
                      }}
                    >
                      取消
                    </button>
                  </form>
                ) : null}
                {group.folders.map(folderItem)}
                {group.files.map(fileItem)}
              </div>
            )}
          </div>
        );
      })}
    </Wrapper>
  );
}
