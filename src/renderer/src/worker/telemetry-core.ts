/**
 * Telemetry worker core (PART B 2 threading: telemetry serialization,
 * statistics and persistence run in a Web Worker; rendering never waits on
 * it). This module holds the message handling so tests can exercise it in
 * Node; telemetry.worker.ts is the thin Worker-scope wrapper.
 *
 * Persistence (better-sqlite3 via the main process) lands with the storage
 * milestone; for now the worker proves the handoff by computing batch
 * statistics, which is its measured job.
 */

export interface OrientationBatch {
  kind: 'orientation-batch'
  count: number
  t: Float64Array
  dx: Float64Array
  dy: Float64Array
  yaw: Float64Array
  pitch: Float64Array
}

export interface AckMessage {
  kind: 'ack'
  count: number
  totalDx: number
  totalDy: number
  totalDistance: number
}

export interface ErrorMessage {
  kind: 'error'
  message: string
}

export type WorkerInbound = OrientationBatch | { kind: 'ping' }
export type WorkerOutbound = AckMessage | { kind: 'pong' } | ErrorMessage

export function handleTelemetryMessage(msg: WorkerInbound): WorkerOutbound {
  if (msg.kind === 'ping') return { kind: 'pong' }
  if (msg.kind === 'orientation-batch') {
    if (
      typeof msg.count !== 'number' ||
      msg.count < 0 ||
      !(msg.t instanceof Float64Array) ||
      !(msg.dx instanceof Float64Array) ||
      !(msg.dy instanceof Float64Array) ||
      !(msg.yaw instanceof Float64Array) ||
      !(msg.pitch instanceof Float64Array)
    ) {
      return { kind: 'error', message: 'malformed orientation batch' }
    }
    if (msg.dx.length < msg.count || msg.dy.length < msg.count || msg.yaw.length < msg.count || msg.pitch.length < msg.count || msg.t.length < msg.count) {
      return { kind: 'error', message: 'batch arrays shorter than count' }
    }
    let totalDx = 0
    let totalDy = 0
    let totalDistance = 0
    for (let i = 0; i < msg.count; i++) {
      const dx = msg.dx[i] as number
      const dy = msg.dy[i] as number
      totalDx += dx
      totalDy += dy
      totalDistance += Math.hypot(dx, dy)
    }
    return { kind: 'ack', count: msg.count, totalDx, totalDy, totalDistance }
  }
  return { kind: 'error', message: 'unknown message kind' }
}
