declare module '@penpot/library' {
  interface Builder {
    addFile(file: { name: string }): void;
    addPage(page: { name: string }): void;
    addBoard(board: Record<string, unknown>): void;
    addGroup(group: { name: string }): void;
    addRect(rect: Record<string, unknown>): void;
    addText(text: Record<string, unknown>): void;
    closeGroup(): void;
    closeBoard(): void;
    closeFile(): void;
  }
  export function createBuildContext(): Builder;
  export function exportAsBytes(file: Builder): Promise<Uint8Array<ArrayBuffer>>;
}
