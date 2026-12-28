/**
 * The per-call key of an OpenCode tool part.
 *
 * OpenCode 1.x named it `callID`. 2.x renamed that handle to `id` — still a
 * `call_…` string — and dropped `callID`, so a reader that insists on the old
 * name sees no tool calls at all on a 2.x CLI: the frames reach it, match
 * nothing, and the UI shows a turn that is "running" while nothing appears.
 * `partID` is the part's own key and stands in when a build carries no call
 * handle.
 */
export function openCodeToolCallId(part: Record<string, unknown>): string | null {
  for (const key of ['callID', 'id', 'partID']) {
    const value = part[key];
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return null;
}
