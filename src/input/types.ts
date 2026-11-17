/**
 * Input-domain types (PART B 2.1, PART C E8).
 *
 * Kept DOM-free so the loop cores are testable in Node. The renderer glue
 * adapts real DOM events to these structural types.
 */

/** One raw mouse sample. `t` is the event's monotonic timeStamp, never Date.now() (E8). */
export interface InputSample {
  t: number
  /** Raw counts, not pixels: OS acceleration must be bypassed via unadjustedMovement (B2). */
  dx: number
  dy: number
}

/** Structural view of a raw mouse sample sufficient for the input loop. */
export interface RawPointerEventLike {
  timeStamp: number
  movementX: number
  movementY: number
  /**
   * Coalesced samples for this event, pre-extracted by the DOM glue with a
   * single `getCoalescedEvents()` call, or undefined. When present and
   * non-empty these samples are applied in order and the parent sample is
   * NOT applied separately (E8).
   */
  coalesced?: readonly RawPointerEventLike[]
}

/**
 * How the session's input was captured (E8). `adjusted` sessions are excluded
 * from sensitivity recommendations; decided when the pointer-lock flow falls
 * back after the user acknowledges the raw-input warning.
 */
export type InputMode = 'raw' | 'adjusted' | 'unknown'

/** One ring-buffer record, exactly the PART B 2.1 field set. */
export interface OrientationRecord {
  t: number
  dx: number
  dy: number
  yaw: number
  pitch: number
}
