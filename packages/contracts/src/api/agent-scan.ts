/**
 * Agent detection stream — `GET /api/agents?stream=1`.
 *
 * Server-Sent Events. Every event is one record: `event: <name>` followed by a
 * single `data: <json>` line.
 *
 * | event     | data      | meaning                                                                 |
 * | --------- | --------- | ----------------------------------------------------------------------- |
 * | `agent`   | `AgentInfo` | One CLI, written the moment its probe settles (completion order).       |
 * | `settled` | `{}`      | Progressive only: every agent has been introduced at least once.        |
 * | `error`   | `{error}` | Detection failed; nothing further is coming.                            |
 * | `done`    | `{}`      | Terminal: the daemon will write nothing more to this response.          |
 *
 * A consumer can treat `done` as the end of a scan — that is the whole
 * contract without `progressive`, and older clients keep it.
 *
 * With `progressive=1` a slow model listing no longer holds the scan hostage:
 * `settled` arrives once every agent is known, and an `agent` record may be
 * written again for the same `id` when its listing finishes, carrying the
 * freshly listed `models` / `modelsSource`. Progressive consumers must resolve
 * their scan on `settled`, keep reading until `done`, and let the latest record
 * for an `id` replace the earlier one.
 */

export const AGENT_SCAN_STREAM_QUERY = {
  stream: 'stream',
  progressive: 'progressive',
} as const;

export const AGENT_SCAN_STREAM_EVENTS = {
  agent: 'agent',
  settled: 'settled',
  error: 'error',
  done: 'done',
} as const;

export type AgentScanStreamEventName =
  (typeof AGENT_SCAN_STREAM_EVENTS)[keyof typeof AGENT_SCAN_STREAM_EVENTS];
