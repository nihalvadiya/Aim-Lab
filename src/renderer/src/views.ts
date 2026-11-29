export type View =
  | 'home'
  | 'finder'
  | 'range'
  | 'stage0'
  | 'stages'
  | 'tracking'
  | 'stage4'
  | 'switching'
  | 'stage6'
  | 'stage7'
  | 'trackfit'
  | 'stage9'
  | 'crosshair'
  | 'settings'
  | 'verdict'
  | 'history'
  | 'analysis'
  | 'weapons'
  | 'colors'
  | 'angular'

/** Which screen resumes a stored run, by the `stageId` it was saved under.
 * `warmup` is deliberately absent: two different screens save warm-up runs,
 * so it cannot identify a single resume target (and a warm-up is never worth
 * resuming ahead of a real stage). Each screen still detects and offers its
 * own resume on mount; this only picks the screen to open. */
export const VIEW_FOR_STAGE_ID: Readonly<Record<string, View>> = {
  stage1: 'stages',
  stage2: 'stages',
  stage3: 'tracking',
  stage4: 'stage4',
  stage5: 'switching',
  stage6: 'stage6',
  stage7: 'stage7',
  stage9: 'stage9'
}
