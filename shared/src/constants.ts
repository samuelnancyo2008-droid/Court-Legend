/**
 * Offizielle ITF-Spielfeldmaße (in Metern) sowie zentrale Physik- & Netzwerk-Konstanten.
 * Koordinatensystem (kanonisch):
 *  - X: Breite (-4.115 m links bis +4.115 m rechts im Einzel)
 *  - Y: Höhe (0 = Boden)
 *  - Z: Länge (-11.885 m ferne Grundlinie bis +11.885 m nahe Grundlinie; Netz bei Z = 0)
 *  - Spieler 0 steht auf +Z, Spieler 1 steht auf -Z.
 */
export const COURT = {
  LENGTH: 23.77,
  HALF_LENGTH: 11.885,
  SINGLES_WIDTH: 8.23,
  SINGLES_HALF_WIDTH: 4.115,
  DOUBLES_WIDTH: 10.97,
  DOUBLES_HALF_WIDTH: 5.485,
  SERVICE_LINE_Z: 6.40,
  NET_HEIGHT_CENTER: 0.914,
  NET_HEIGHT_POST: 1.07,
  NET_POST_X: 6.40,
  LINE_WIDTH: 0.05,
  BASELINE_LINE_WIDTH: 0.08,
  RUNOFF_Z: 16.5,
  RUNOFF_X: 8.2,
  BASELINE_READY_Z: 12.15,
  SERVE_READY_Z: 12.25,
  NET_RUSH_Z: 3.35,
  MAX_PLAYER_X: 7.2,
  MAX_PLAYER_Z: 15.6,
  MIN_NET_Z: 1.35,
} as const;

export const PHYSICS = {
  GRAVITY: 9.81,
  BALL_RADIUS: 0.0335,
  AIR_DRAG: 0.0175,
  MAGNUS_COEFF: 0.00058,
  FIXED_DT: 1 / 60,
  MAX_SUBSTEPS: 4,
  NET_CORD_TOLERANCE: 0.085,
  CONTACT_REACH_XZ: 1.88,
  CONTACT_REACH_NET_XZ: 2.05,
  CONTACT_MIN_Y: 0.14,
  CONTACT_MAX_Y: 3.15,
  SMASH_MIN_Y: 1.85,
  SERVE_TOSS_VELOCITY_Y: 5.75,
  SERVE_OPTIMAL_Y: 2.88,
} as const;

export const NETWORK = {
  SERVER_TICK_HZ: 60,
  SNAPSHOT_HZ: 25,
  RECONNECT_GRACE_MS: 30_000,
  INTERPOLATION_DELAY_MS: 75,
  DEFAULT_PORT: 3001,
  DEFAULT_ELO: 1000,
} as const;

/**
 * Exakte parabolische Netzhöhe an der X-Position (0.914 m in der Mitte, 1.07 m am Pfosten).
 */
export function getNetHeightAtX(x: number): number {
  const ratio = Math.min(1, Math.abs(x) / COURT.NET_POST_X);
  return COURT.NET_HEIGHT_CENTER + (COURT.NET_HEIGHT_POST - COURT.NET_HEIGHT_CENTER) * (ratio * ratio);
}
