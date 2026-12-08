export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type PlayerIndex = 0 | 1;
export type SurfaceType = 'clay' | 'grass' | 'hard' | 'carpet';
export type ShotType =
  | 'topspin'
  | 'flat'
  | 'slice'
  | 'lob'
  | 'dropshot'
  | 'volley'
  | 'smash'
  | 'serve';
export type TimingQuality = 'perfect' | 'good' | 'early' | 'late';
export type BackhandStyle = 'one-handed' | 'two-handed';
export type Handedness = 'right' | 'left';
export type PlayerCategory = 'pro' | 'legend';
export type PlayerArchetype =
  | 'baseliner_power'
  | 'serve_volley'
  | 'counterpuncher'
  | 'allrounder'
  | 'topspin_specialist';
export type DifficultyLevel = 'beginner' | 'amateur' | 'pro' | 'world_class' | 'legend';
export type ScoringFormat = 'classic_short' | 'classic_full' | 'first_to_7';
export type MatchMode =
  | 'offline_quick'
  | 'offline_tournament'
  | 'offline_endless'
  | 'training'
  | 'online_ranked'
  | 'online_private';
export type MatchPhase =
  | 'serve_ready'
  | 'serve_toss'
  | 'rally'
  | 'point_over'
  | 'paused_reconnect'
  | 'match_over';

export interface PlayerAttributes {
  serve: number;         // 1-100: Aufschlagtempo & Präzision
  forehand: number;      // 1-100: Vorhand-Power & Winkel
  backhand: number;      // 1-100: Rückhand-Stabilität & Power
  volley: number;        // 1-100: Netzspiel, Reflex & Smash-Sicherheit
  speed: number;         // 1-100: Laufgeschwindigkeit & Antritt
  stamina: number;       // 1-100: Ausdauer in langen Ballwechseln
  spinPrecision: number; // 1-100: Topspin/Slice-Effekt & Zielgenauigkeit
}

export interface AIStyleProfile {
  aggression: number;       // 0-1: Winkel/Power vs. Sicherheit
  netRushTendency: number;  // 0-1: Häufigkeit von Netzangriffen
  spinUsage: number;        // 0-1: Topspin/Slice-Variation
  lobTendency: number;      // 0-1: Tendenz zum Lob gegen Netzspieler
  dropShotTendency: number; // 0-1: Tendenz zu Stoppbällen
  riskTolerance: number;    // 0-1: Liniennähe
  preferredPattern: 'cross_heavy' | 'serve_and_volley' | 'deep_middle' | 'all_court' | 'inside_out_fh';
}

export interface PlayerVisuals {
  skinTone: string;
  hairColor: string;
  hairStyle: 'short' | 'medium' | 'ponytail' | 'cap' | 'headband';
  shirtColor: string;
  shirtAccent: string;
  shortsColor: string;
  shoeColor: string;
  racketColor: string;
  heightScale: number;
}

export interface PlayerProfile {
  id: string;
  name: string;
  shortName: string;
  country: string;
  flag: string;
  category: PlayerCategory;
  archetype: PlayerArchetype;
  archetypeLabel: string;
  handedness: Handedness;
  backhandStyle: BackhandStyle;
  favoriteSurface: SurfaceType;
  overall: number;
  bio: string;
  attributes: PlayerAttributes;
  aiProfile: AIStyleProfile;
  visuals: PlayerVisuals;
}

export interface SurfacePhysics {
  type: SurfaceType;
  label: string;
  /** Horizontale Geschwindigkeits-Beibehaltung beim Aufprall (0.65 - 0.90) */
  ballSpeedRetention: number;
  /** Vertikale Rückprall-Elastizität (0.64 - 0.84) */
  bounceRestitution: number;
  /** Wie stark Topspin/Slice beim Absprung greift (0.8 - 1.35) */
  spinGrip: number;
  /** Bodenhaftung des Spielers (niedriger = mehr Rutschen) */
  playerFriction: number;
  /** Rutschfaktor bei scharfem Richtungswechsel (Sand = hoch) */
  slideFactor: number;
  /** Luftwiderstands-Faktor (Höhenlage = geringer) */
  airDragScale: number;
  description: string;
}

export type LocationCategory = 'real' | 'creative';
export type LocationEnvironmentType =
  | 'clay_stadium'
  | 'grass_centre'
  | 'blue_arena'
  | 'night_stadium'
  | 'rooftop_skyline'
  | 'tropical_beach'
  | 'alpine_mountain'
  | 'cyber_neon';

export interface LocationPalette {
  courtColor: string;
  outerColor: string;
  lineColor: string;
  skyTop: string;
  skyBottom: string;
  fogColor: string;
  sunColor: string;
  sunIntensity: number;
  ambientColor: string;
  ambientIntensity: number;
  accentColor: string;
  particleColor: string;
  isNight: boolean;
}

export interface LocationConfig {
  id: string;
  name: string;
  subtitle: string;
  region: string;
  category: LocationCategory;
  surface: SurfaceType;
  environmentType: LocationEnvironmentType;
  physics: SurfacePhysics;
  palette: LocationPalette;
  description: string;
}

export interface BallState {
  pos: Vec3;
  vel: Vec3;
  spin: Vec3; // spin.x = Topspin(+)/Backspin(-) bezogen auf Flugrichtung, spin.y = Sidespin
  active: boolean;
  bounces: number;
  lastBounceSide: PlayerIndex | null;
  lastBouncePos: Vec3 | null;
  lastHitter: PlayerIndex | null;
  lastShotType: ShotType | null;
  touchedNet: boolean;
  isServeBall: boolean;
  serveSide: 'deuce' | 'ad';
  rallyCount: number;
  peakHeight: number;
}

export type PlayerAnimType =
  | 'idle'
  | 'run'
  | 'slide'
  | 'split_step'
  | 'forehand'
  | 'backhand'
  | 'serve'
  | 'volley_fh'
  | 'volley_bh'
  | 'smash';

export interface PlayerAnimationState {
  type: PlayerAnimType;
  timer: number;
  duration: number;
  intensity: number;
  backhandStyle: BackhandStyle;
}

export interface PlayerSimState {
  index: PlayerIndex;
  profileId: string;
  pos: Vec3;
  vel: Vec3;
  facingAngle: number;
  stamina: number;
  maxStamina: number;
  atNet: boolean;
  targetPos: Vec3;
  anim: PlayerAnimationState;
  isSliding: boolean;
  swingCooldown: number;
  speedScale: number;
  momentum: number; // 0..3 Druck-Aufbau für Signature Weapon Shot
}

export interface MatchStats {
  aces: number;
  doubleFaults: number;
  winners: number;
  unforcedErrors: number;
  netPointsWon: number;
  netApproaches: number;
  maxServeKmh: number;
  longestRally: number;
}

export interface ScoreState {
  format: ScoringFormat;
  server: PlayerIndex;
  serveNumber: 1 | 2;
  serveCourtSide: 'deuce' | 'ad';
  points: [number, number];
  games: [number, number];
  sets: [number, number];
  isTieBreak: boolean;
  tieBreakStartServer: PlayerIndex;
  matchWinner: PlayerIndex | null;
  lastPointReason: string;
  lastCallout: string;
  stats: [MatchStats, MatchStats];
}

export interface ShotCommand {
  playerIndex: PlayerIndex;
  targetX: number;
  targetZ: number;
  power: number; // 0.25 - 1.0
  shotType: ShotType;
  timing: TimingQuality;
  timingOffset: number; // -1 (sehr früh) bis +1 (sehr spät), 0 = perfekt
  weaponCharged?: boolean;
  seq?: number;
}

export interface MoveCommand {
  playerIndex: PlayerIndex;
  targetX: number;
  targetZ: number;
  rushNet?: boolean;
  speedScale?: number;
  seq?: number;
}

export type MatchEventType =
  | 'serve_toss'
  | 'hit'
  | 'bounce'
  | 'net_cord'
  | 'net_fault'
  | 'let'
  | 'fault'
  | 'out'
  | 'ace'
  | 'double_fault'
  | 'winner'
  | 'point'
  | 'match_over';

export interface HawkEyeCall {
  pos: Vec3;
  isIn: boolean;
  distanceMm: number;
  lineType: 'sideline' | 'baseline' | 'service';
}

export interface MatchEvent {
  id: number;
  type: MatchEventType;
  side?: PlayerIndex;
  pos?: Vec3;
  speedKmh?: number;
  shotType?: ShotType;
  timing?: TimingQuality;
  surface?: SurfaceType;
  label?: string;
  isWeaponShot?: boolean;
  hawkEye?: HawkEyeCall;
}

export interface PlayerNetState {
  x: number;
  z: number;
  vx: number;
  vz: number;
  stamina: number;
  atNet: boolean;
  isSliding: boolean;
  momentum: number;
  animType: PlayerAnimType;
  animTimer: number;
  animDuration: number;
  lastAckSeq: number;
}

export interface NetworkSnapshot {
  tick: number;
  serverTime: number;
  phase: MatchPhase;
  phaseTimer: number;
  ball: {
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    sx: number;
    sy: number;
    sz: number;
    active: boolean;
    bounces: number;
    lastHitter: PlayerIndex | null;
    lastShotType: ShotType | null;
    isServeBall: boolean;
  };
  players: [PlayerNetState, PlayerNetState];
  score: ScoreState;
  events: MatchEvent[];
  reconnectCountdownMs?: number;
  disconnectedPlayer?: PlayerIndex | null;
}

export interface MatchConfig {
  mode: MatchMode;
  format: ScoringFormat;
  locationId: string;
  playerIds: [string, string];
  difficulty: DifficultyLevel;
  playerNames?: [string, string];
}

export interface LobbyPlayerInfo {
  slot: PlayerIndex;
  playerId: string;
  displayName: string;
  profileId: string;
  elo: number;
  ready: boolean;
  connected: boolean;
}

export interface LobbyState {
  roomCode: string;
  hostSlot: PlayerIndex;
  locationId: string;
  format: ScoringFormat;
  players: LobbyPlayerInfo[];
  started: boolean;
}

export interface OnlineMatchStartPayload {
  roomId: string;
  roomCode?: string;
  sessionToken: string;
  yourSlot: PlayerIndex;
  config: MatchConfig;
  elos: [number, number];
  snapshot: NetworkSnapshot;
}

export interface LeaderboardEntry {
  playerId: string;
  displayName: string;
  elo: number;
  trophies: number;
  wins: number;
  losses: number;
  league: 'Bronze' | 'Silber' | 'Gold' | 'Platin' | 'Champion';
}
