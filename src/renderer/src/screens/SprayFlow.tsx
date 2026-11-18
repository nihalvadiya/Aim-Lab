/**
 * Stage 8 spray transfer screen (PART B 6 Stage 8, B5.3).
 *
 * The stage is intentionally unavailable with the shipped data: no weapon has
 * a verified recoil pattern, so there is no honest plan to run. This screen
 * shows the eligibility verdict and reasons rather than offering a fake spray.
 */
import React from 'react'
import { buildShippedSprayPlan, stageSprayStatuses } from '../../../../src/sim/sprayRunner'

export default function SprayFlow({ onExit }: { onExit: () => void }): React.ReactElement {
  const statuses = stageSprayStatuses()
  const plan = buildShippedSprayPlan(1)
  const eligible = statuses.filter((status) => status.eligible)

  return (
    <div className="stage-flow">
      <div className="viewport-bar">
        <button type="button" onClick={onExit}>
          ← Home
        </button>
        <span className="status">Stage 8 — spray transfer</span>
      </div>
      <section className="stage-panel">
        <h2>Spray scoring is disabled</h2>
        <p className="status">
          {plan.unavailableReason ??
            'No stage plan is available because no roster weapon has a verified recoil pattern.'}
        </p>
        <p className="status">
          PART B 5.3 allows spray scoring only with a verified pattern. The data file marks every recoil pattern
          approximate with the reason “recoil/spray pattern not published”, so this build ships the eligibility and
          metric engine but does not invent a pattern or a score.
        </p>
        <table className="stage-table">
          <thead>
            <tr>
              <th scope="col">Weapon</th>
              <th scope="col">Spray scoring</th>
              <th scope="col">Reason</th>
            </tr>
          </thead>
          <tbody>
            {statuses.map((status) => (
              <tr key={status.name}>
                <td>{status.name}</td>
                <td>{status.eligible ? 'eligible' : 'disabled'}</td>
                <td>{status.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="status">
          Eligible weapons: {eligible.length === 0 ? 'none' : eligible.map((status) => status.name).join(', ')}. A
          verified pattern added to the data would produce a plan; no code path fills one in.
        </p>
        <div className="home-actions">
          <button type="button" onClick={onExit}>
            Back to home
          </button>
        </div>
      </section>
    </div>
  )
}
