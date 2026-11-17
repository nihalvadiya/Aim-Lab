/**
 * Telemetry worker scope (PART B 2). Serialization of ring-buffer batches
 * and batch statistics happen here, off the render thread.
 */
import { handleTelemetryMessage, type WorkerInbound, type WorkerOutbound } from './telemetry-core'

/**
 * The worker scope, typed structurally: the DOM-lib `self` (Window) has a
 * two-argument postMessage, which does not match the worker scope. Keep the
 * cast to a narrow structural type instead of pulling in WebWorker lib.
 */
const scope = self as unknown as {
  addEventListener(type: 'message', listener: (event: MessageEvent<WorkerInbound>) => void): void
  postMessage(message: WorkerOutbound): void
}

scope.addEventListener('message', (event) => {
  scope.postMessage(handleTelemetryMessage(event.data))
})
