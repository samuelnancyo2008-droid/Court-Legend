import {
  DIFFICULTY_CONFIGS,
  LOCATIONS,
  PLAYER_ROSTER,
  formatPointDisplay,
  getEndlessRoundSetup,
  getLocationById,
  getLocationUnlockStatus,
  getNewlyUnlockedItems,
  getPlayerById,
  getPlayerUnlockStatus,
  type DifficultyLevel,
  type LeaderboardEntry,
  type LobbyState,
  type LocationCategory,
  type MatchConfig,
  type PlayerCategory,
  type PlayerIndex,
  type ScoreState,
  type ScoringFormat,
} from '@tennis/shared';
import type { MatchController, HudSnapshot, HudToastTone } from '../game/MatchController.js';
import type { MultiplayerClient, OnlineMatchEndPayload } from '../network/MultiplayerClient.js';
import {
  ProfileStorage,
  createFreshTournament,
  getCareerStats,
  type LocalUserProfile,
  type OrientationPreference,
} from '../game/ProfileStorage.js';
import type { GraphicsQuality } from '../engine/SceneManager.js';

type ScreenId =
  | 'home'
  | 'offline_setup'
  | 'endless'
  | 'tournament'
  | 'roster'
  | 'locations'
  | 'online'
  | 'leaderboard'
  | 'settings'
  | 'hud'
  | 'results';

interface MatchResultView {
  isOnline: boolean;
  config: MatchConfig;
  localSlot: PlayerIndex;
  winnerSlot: PlayerIndex;
  score: ScoreState;
  reason: string;
  onlineRanking?: OnlineMatchEndPayload['ranking'];
  newlyUnlocked?: Array<{ kind: 'player' | 'location'; id: string; name: string }>;
  endlessAchievedStreak?: number;
}

const ICON = {
  online: (size = 30) =>
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a13.5 13.5 0 0 1 0 18"/><path d="M12 3a13.5 13.5 0 0 0 0 18"/></svg>`,
  play: (size = 30) =>
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor"><path d="M7.5 5.25v13.5L19 12 7.5 5.25z"/></svg>`,
  crown: (size = 26) =>
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 18h18l-1.5-10-4.5 4-3-6-3 6-4.5-4L3 18z"/></svg>`,
  trophy: (size = 26) =>
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4h10v5a5 5 0 0 1-10 0V4z"/><path d="M7 6H4v2a3 3 0 0 0 3 3"/><path d="M17 6h3v2a3 3 0 0 1-3 3"/><path d="M12 14v5"/><path d="M8 20h8"/></svg>`,
  target: (size = 22) =>
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/></svg>`,
  player: (size = 26) =>
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="7.5" r="3.5"/><path d="M5.5 20a6.5 6.5 0 0 1 13 0"/></svg>`,
  court: (size = 26) =>
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="14" rx="1.5"/><path d="M12 5v14"/><path d="M3 8.5h18"/><path d="M3 15.5h18"/><path d="M7.5 8.5v7"/><path d="M16.5 8.5v7"/></svg>`,
  rank: (size = 26) =>
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 20v-7h4v7"/><path d="M10 20V5h4v15"/><path d="M16 20v-10h4v10"/><path d="M2 20h20"/></svg>`,
  settings: (size = 22) =>
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h16"/><circle cx="9" cy="7" r="2" fill="currentColor"/><path d="M4 17h16"/><circle cx="15" cy="17" r="2" fill="currentColor"/></svg>`,
  lock: (size = 15) =>
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>`,
  back: (size = 20) =>
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>`,
  pause: (size = 20) =>
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1.5"/><rect x="14" y="5" width="4" height="14" rx="1.5"/></svg>`,
  net: (size = 22) =>
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 18V6"/><path d="M7 11l5-5 5 5"/><path d="M4 4h16"/></svg>`,
  baseline: (size = 22) =>
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 6v12"/><path d="M7 13l5 5 5-5"/><path d="M4 20h16"/></svg>`,
  bolt: (size = 30) =>
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2L4 14h7l-1 8 10-12h-7l0-8z"/></svg>`,
  key: (size = 30) =>
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="12" r="4"/><path d="M12 12h9"/><path d="M18 12v3"/><path d="M21 12v2"/></svg>`,
  close: (size = 18) =>
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>`,
  refresh: (size = 22) =>
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0 2 5.3"/><path d="M20 4v7h-7"/></svg>`,
  chevronDown: (size = 16) =>
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>`,
};

const SHORT_DIFF_LABEL: Record<DifficultyLevel, string> = {
  beginner: 'ANFÄNGER',
  amateur: 'AMATEUR',
  pro: 'PROFI',
  world_class: 'WELT',
  legend: 'LEGENDE',
};

const SHORT_FORMAT_LABEL: Record<ScoringFormat, string> = {
  classic_short: 'KURZ (3)',
  classic_full: 'SATZ (6)',
  first_to_7: 'FIRST TO 7',
};

const SHORT_SURFACE_LABEL: Record<string, string> = {
  clay: 'SAND',
  grass: 'RASEN',
  hard: 'HART',
  carpet: 'TEPPICH',
};

/**
 * Ultraminimalistische Benutzeroberfläche mit:
 * - Endlos-Modus („King of the Court“) inkl. Streak-Rekord
 * - Strenger Karriere-Freischalt-Progression (Schloss-Karten + Fortschritt erst bei Auswahl)
 * - 3 Momentum-Punkten & Hawk-Eye-IN/OUT-Overlay im kompakten In-Game-HUD
 */
export class UIManager {
  private root: HTMLElement;
  private shell: HTMLElement;
  private controller: MatchController;
  private multiplayer: MultiplayerClient;
  private profile: LocalUserProfile;

  private screen: ScreenId = 'home';
  private rosterFilter: 'all' | PlayerCategory = 'all';
  private locationFilter: 'all' | LocationCategory = 'all';

  private inspectedPlayerId: string | null = null;
  private inspectedLocationId: string | null = null;
  private onlineSubMode: 'choice' | 'private' = 'choice';

  private serverConnected = false;
  private serverPingMs = 0;
  private isQueued = false;
  private queueSeconds = 0;
  private queueTimer: ReturnType<typeof setInterval> | null = null;
  private activeLobby: LobbyState | null = null;
  private joinCodeInput = '';
  private onlineError = '';
  private leaderboard: LeaderboardEntry[] = [];

  private lastHud: HudSnapshot | null = null;
  private pauseOpen = false;
  private lastResult: MatchResultView | null = null;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    root: HTMLElement,
    shell: HTMLElement,
    controller: MatchController,
    multiplayer: MultiplayerClient,
    profile: LocalUserProfile
  ) {
    this.root = root;
    this.shell = shell;
    this.controller = controller;
    this.multiplayer = multiplayer;
    this.profile = profile;

    this.applyOrientation(profile.orientation);
    this.controller.setGraphicsQuality(profile.graphicsQuality);
    this.controller.audio.configure(profile.audio);
    this.controller.showMenuPreview(
      profile.selectedLocationId,
      profile.selectedPlayerId,
      profile.selectedOpponentId
    );
    this.render();
  }

  public setConnectionState(connected: boolean, pingMs: number): void {
    this.serverConnected = connected;
    this.serverPingMs = pingMs;
    if (this.screen === 'online') {
      this.render();
    } else if (this.screen === 'hud') {
      const pingEl = this.root.querySelector<HTMLElement>('#hud-ping-val');
      if (pingEl) pingEl.textContent = `${pingMs} MS`;
    }
  }

  public setQueueStatus(queued: boolean): void {
    this.isQueued = queued;
    if (this.queueTimer) {
      clearInterval(this.queueTimer);
      this.queueTimer = null;
    }
    if (queued) {
      this.queueSeconds = 0;
      this.queueTimer = setInterval(() => {
        this.queueSeconds += 1;
        const el = this.root.querySelector<HTMLElement>('#queue-timer-text');
        if (el) el.textContent = `${this.queueSeconds}s`;
      }, 1000);
    }
    if (this.screen === 'online') this.render();
  }

  public setLobbyState(state: LobbyState | null): void {
    this.activeLobby = state;
    this.onlineError = '';
    if (state) this.onlineSubMode = 'private';
    if (this.screen === 'online') this.render();
  }

  /** Öffnet bei einem 1-Tap-Einladungslink (?room=XXXXXX) direkt den Online-Raum. */
  public async openInviteRoom(roomCode: string): Promise<void> {
    const clean = roomCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    if (!clean) return;
    this.screen = 'online';
    this.onlineSubMode = 'private';
    this.joinCodeInput = clean;
    this.onlineError = '';
    this.render();

    const ok = await this.multiplayer.connect();
    if (!ok) {
      this.onlineError = 'SERVER NICHT ERREICHBAR';
      this.render();
      return;
    }

    const synced = await this.multiplayer.syncProfile(
      this.profile.playerId,
      this.profile.displayName
    );
    if (synced) {
      this.profile.elo = synced.profile.elo;
      this.profile.trophies = synced.profile.trophies;
      this.leaderboard = synced.leaderboard;
      ProfileStorage.save(this.profile);
    }

    const res = await this.multiplayer.joinLobby({
      roomCode: clean,
      playerId: this.profile.playerId,
      displayName: this.profile.displayName,
      profileId: this.profile.selectedPlayerId,
    });
    if (!res.ok) {
      this.onlineError = (res.error ?? 'FEHLER').toUpperCase();
      this.render();
    } else if (res.state) {
      this.setLobbyState(res.state);
      this.showToast(`RAUM ${clean}`, 'good');
    }
  }

  public enterMatchHud(): void {
    this.screen = 'hud';
    this.pauseOpen = false;
    this.isQueued = false;
    this.activeLobby = null;
    if (this.queueTimer) {
      clearInterval(this.queueTimer);
      this.queueTimer = null;
    }
    this.render();
  }

  public updateHud(hud: HudSnapshot): void {
    this.lastHud = hud;
    if (this.screen !== 'hud') return;

    const p0Idx = hud.localSlot;
    const p1Idx = (1 - hud.localSlot) as PlayerIndex;
    const [pts0, pts1] = formatPointDisplay(hud.score);
    const localPts = p0Idx === 0 ? pts0 : pts1;
    const remotePts = p1Idx === 0 ? pts0 : pts1;

    this.setText('#hud-name-remote', hud.playerNames[p1Idx]);
    this.setText('#hud-name-local', hud.playerNames[p0Idx]);
    this.setText('#hud-games-remote', String(hud.score.games[p1Idx]));
    this.setText('#hud-games-local', String(hud.score.games[p0Idx]));
    this.setText('#hud-pts-remote', remotePts);
    this.setText('#hud-pts-local', localPts);

    const srvRemote = this.root.querySelector<HTMLElement>('#hud-srv-remote');
    const srvLocal = this.root.querySelector<HTMLElement>('#hud-srv-local');
    if (srvRemote) srvRemote.style.opacity = hud.score.server === p1Idx ? '1' : '0';
    if (srvLocal) srvLocal.style.opacity = hud.score.server === p0Idx ? '1' : '0';

    this.setText(
      '#hud-serve-badge',
      hud.isTraining
        ? 'TRAINING'
        : hud.score.isTieBreak
          ? hud.score.format === 'first_to_7'
            ? 'TO 7'
            : 'TB'
          : `${hud.score.serveNumber}. SERVE`
    );

    // 3 winzige Momentum-Punkte im Scoreboard-Header (Signalgelb bei 1/2/3 Druckschlägen!)
    const pips = this.root.querySelectorAll<HTMLElement>('.m-pip');
    pips.forEach((pip, idx) => {
      pip.classList.toggle('filled', idx < hud.localMomentum);
      pip.classList.toggle('charged', hud.localMomentum >= 3);
    });

    // Hawk-Eye-Einblendung bei < 8 cm knappen Linienbällen
    const heEl = this.root.querySelector<HTMLElement>('#hud-hawkeye');
    if (heEl) {
      if (hud.hawkEyeBanner) {
        const verdict = hud.hawkEyeBanner.isIn ? 'IN' : 'OUT';
        heEl.textContent = `HAWK-EYE · ${verdict} · ${hud.hawkEyeBanner.distanceMm} MM`;
        heEl.className = `hawkeye-pill show ${hud.hawkEyeBanner.isIn ? 'is-in' : 'is-out'}`;
      } else {
        heEl.className = 'hawkeye-pill';
      }
    }

    const stamFill = this.root.querySelector<HTMLElement>('#hud-stamina-fill');
    if (stamFill) {
      stamFill.style.width = `${Math.max(4, hud.localStamina)}%`;
      stamFill.style.background =
        hud.localStamina > 35 ? '#ffd600' : hud.localStamina > 18 ? '#e4e4e7' : '#71717a';
    }

    const netBtn = this.root.querySelector<HTMLButtonElement>('#btn-net-toggle');
    if (netBtn) {
      netBtn.classList.toggle('active', hud.localAtNet);
      netBtn.innerHTML = hud.localAtNet
        ? `${ICON.baseline(20)}<span>BASIS</span>`
        : `${ICON.net(20)}<span>NETZ</span>`;
    }

    const reconOverlay = this.root.querySelector<HTMLElement>('#hud-reconnect-overlay');
    const reconSec = this.root.querySelector<HTMLElement>('#hud-reconnect-sec');
    if (reconOverlay && reconSec) {
      if (hud.reconnectCountdownSec !== null) {
        reconOverlay.classList.remove('hidden');
        reconSec.textContent = `${hud.reconnectCountdownSec}s`;
      } else {
        reconOverlay.classList.add('hidden');
      }
    }
  }

  public showToast(text: string, tone: HudToastTone): void {
    const el = this.root.querySelector<HTMLElement>('#hud-toast');
    if (!el) return;
    el.textContent = text;
    el.className = `hud-toast show tone-${tone}`;
    if (this.toastTimer) clearTimeout(this.toastTimer);
    const dur = tone === 'subtle' || tone === 'subtle_gold' ? 620 : 980;
    this.toastTimer = setTimeout(() => {
      el.classList.remove('show');
    }, dur);
  }

  public showMatchResults(result: MatchResultView): void {
    const beforeStats = getCareerStats(this.profile);
    const won = result.winnerSlot === result.localSlot;
    let endlessAchievedStreak: number | undefined;

    if (result.isOnline) {
      if (won) this.profile.onlineWins += 1;
      else this.profile.onlineLosses += 1;
      const myRank = result.onlineRanking?.[result.localSlot];
      if (myRank) {
        this.profile.elo = myRank.elo;
        this.profile.trophies = myRank.trophies;
      }
    } else if (result.config.mode !== 'training') {
      if (won) this.profile.offlineWins += 1;
      else this.profile.offlineLosses += 1;

      if (result.config.mode === 'offline_endless') {
        if (won) {
          this.profile.endlessCurrentStreak += 1;
          endlessAchievedStreak = this.profile.endlessCurrentStreak;
          if (this.profile.endlessCurrentStreak > this.profile.endlessBestStreak) {
            this.profile.endlessBestStreak = this.profile.endlessCurrentStreak;
          }
        } else {
          endlessAchievedStreak = this.profile.endlessCurrentStreak;
          this.profile.endlessCurrentStreak = 0;
        }
      } else if (result.config.mode === 'offline_tournament') {
        const t = this.profile.tournament;
        const currentMatch = t.matches[t.currentRound - 1];
        if (currentMatch) {
          currentMatch.completed = true;
          currentMatch.won = won;
          if (won) {
            if (t.currentRound < 3) {
              t.currentRound = (t.currentRound + 1) as 1 | 2 | 3;
            } else {
              t.champion = true;
              t.trophiesWon += 1;
              this.profile.trophies += 50;
            }
          }
        }
      }
    }

    const afterStats = getCareerStats(this.profile);
    const newlyUnlocked = getNewlyUnlockedItems(beforeStats, afterStats);

    ProfileStorage.save(this.profile);
    this.lastResult = { ...result, newlyUnlocked, endlessAchievedStreak };
    this.screen = 'results';
    this.render();
  }

  private applyOrientation(pref: OrientationPreference): void {
    this.shell.classList.remove('orientation-portrait', 'orientation-landscape', 'orientation-auto');
    this.shell.classList.add(`orientation-${pref}`);
    setTimeout(() => this.controller.sceneManager.resize(), 40);
  }

  private navigate(next: ScreenId): void {
    this.controller.audio.playUiClick();
    this.screen = next;
    this.inspectedPlayerId = null;
    this.inspectedLocationId = null;
    if (next === 'online' && !this.activeLobby) {
      this.onlineSubMode = 'choice';
    }

    if (next !== 'hud' && next !== 'results') {
      if (next === 'endless') {
        const setup = getEndlessRoundSetup(
          this.profile.endlessCurrentStreak,
          this.profile.selectedPlayerId
        );
        this.controller.showMenuPreview(
          setup.locationId,
          this.profile.selectedPlayerId,
          setup.opponentId
        );
      } else {
        this.controller.showMenuPreview(
          this.profile.selectedLocationId,
          this.profile.selectedPlayerId,
          this.profile.selectedOpponentId
        );
      }
    }
    if (next === 'online' || next === 'leaderboard') {
      void this.ensureOnlineSync();
    }
    this.render();
  }

  private async ensureOnlineSync(): Promise<void> {
    const ok = await this.multiplayer.connect();
    if (ok) {
      const synced = await this.multiplayer.syncProfile(
        this.profile.playerId,
        this.profile.displayName
      );
      if (synced) {
        this.profile.elo = synced.profile.elo;
        this.profile.trophies = synced.profile.trophies;
        this.leaderboard = synced.leaderboard;
        ProfileStorage.save(this.profile);
        if (this.screen === 'online' || this.screen === 'leaderboard') {
          this.render();
        }
      }
    }
  }

  // ==================== SCREENS ====================

  private render(): void {
    switch (this.screen) {
      case 'home':
        this.renderHome();
        break;
      case 'offline_setup':
        this.renderOfflineSetup();
        break;
      case 'endless':
        this.renderEndless();
        break;
      case 'tournament':
        this.renderTournament();
        break;
      case 'roster':
        this.renderRoster();
        break;
      case 'locations':
        this.renderLocations();
        break;
      case 'online':
        this.renderOnline();
        break;
      case 'leaderboard':
        this.renderLeaderboard();
        break;
      case 'settings':
        this.renderSettings();
        break;
      case 'hud':
        this.renderHud();
        break;
      case 'results':
        this.renderResults();
        break;
    }
  }

  private renderHome(): void {
    this.root.innerHTML = `
      <div class="screen home-screen">
        <div class="top-bar">
          <div class="brand-minimal">
            <span class="brand-dot"></span>
            <span class="brand-title">COURT LEGENDS</span>
          </div>
          <div class="top-actions">
            <span class="elo-pill">${this.profile.elo}</span>
            <button class="icon-circle-btn" data-nav="settings" aria-label="Optionen" title="Optionen">
              ${ICON.settings(21)}
            </button>
          </div>
        </div>

        <div class="home-spacer"></div>

        <div class="home-dock">
          <div class="hero-pill-stack">
            <button class="pill-hero pill-yellow" data-nav="online">
              <span class="hero-icon">${ICON.online(32)}</span>
              <span class="hero-label">ONLINE</span>
            </button>

            <button class="pill-hero pill-white" data-nav="offline_setup">
              <span class="hero-icon">${ICON.play(32)}</span>
              <span class="hero-label">OFFLINE</span>
            </button>
          </div>

          <div class="icon-nav-dock">
            <button class="icon-dock-btn" data-nav="endless" title="Endlos">
              <span class="dock-circle">${ICON.crown(26)}</span>
              <span class="dock-label">ENDLOS</span>
            </button>
            <button class="icon-dock-btn" data-nav="tournament" title="Turnier">
              <span class="dock-circle">${ICON.trophy(26)}</span>
              <span class="dock-label">TURNIER</span>
            </button>
            <button class="icon-dock-btn" data-nav="roster" title="Spieler">
              <span class="dock-circle">${ICON.player(26)}</span>
              <span class="dock-label">SPIELER</span>
            </button>
            <button class="icon-dock-btn" data-nav="locations" title="Plätze">
              <span class="dock-circle">${ICON.court(26)}</span>
              <span class="dock-label">PLÄTZE</span>
            </button>
            <button class="icon-dock-btn" data-nav="leaderboard" title="Rangliste">
              <span class="dock-circle">${ICON.rank(26)}</span>
              <span class="dock-label">RANG</span>
            </button>
          </div>
        </div>
      </div>
    `;

    this.bindNavButtons();
  }

  /**
   * Neuer Endlos-Modus („King of the Court“): Eskalierende Gegner & Streak-Rekord.
   */
  private renderEndless(): void {
    const setup = getEndlessRoundSetup(
      this.profile.endlessCurrentStreak,
      this.profile.selectedPlayerId
    );
    const opp = getPlayerById(setup.opponentId);
    const loc = getLocationById(setup.locationId);

    this.root.innerHTML = `
      <div class="screen panel-screen">
        <div class="sub-header">
          <button class="icon-circle-btn" data-nav="home" aria-label="Zurück">${ICON.back(20)}</button>
          <h2>ENDLOS</h2>
          <span class="tag-pill yellow">BEST ${this.profile.endlessBestStreak}</span>
        </div>

        <div class="scroll-body">
          <div class="endless-hero">
            <div class="micro-label">AKTUELLER STREAK</div>
            <div class="streak-big">${this.profile.endlessCurrentStreak}</div>
            <span class="tag-pill">RUNDE ${setup.round} · ${SHORT_DIFF_LABEL[setup.difficulty]}</span>
          </div>

          <div class="line-list">
            <div class="list-row">
              <span class="micro-label">GEGNER</span>
              <span class="row-title">${opp.name} (${opp.overall})</span>
            </div>
            <div class="list-row">
              <span class="micro-label">PLATZ</span>
              <span class="row-title">${loc.name}</span>
            </div>
            <div class="list-row">
              <span class="micro-label">MODUS</span>
              <span class="row-title">FIRST TO 7</span>
            </div>
          </div>
        </div>

        <div class="bottom-cta-bar ${this.profile.endlessCurrentStreak > 0 ? 'row-2-cta' : ''}">
          <button class="pill-hero pill-yellow full-w" id="btn-start-endless">
            <span class="hero-icon">${ICON.crown(28)}</span>
            <span class="hero-label">${this.profile.endlessCurrentStreak > 0 ? 'WEITER' : 'START'}</span>
          </button>
          ${
            this.profile.endlessCurrentStreak > 0
              ? `<button class="pill-btn-outline" id="btn-reset-endless">${ICON.refresh(20)}</button>`
              : ''
          }
        </div>
      </div>
    `;

    this.bindNavButtons();
    this.root.querySelector('#btn-start-endless')?.addEventListener('click', () => {
      this.startLocalMatch({
        mode: 'offline_endless',
        format: 'first_to_7',
        locationId: setup.locationId,
        playerIds: [this.profile.selectedPlayerId, setup.opponentId],
        difficulty: setup.difficulty,
        playerNames: [this.profile.displayName, opp.shortName],
      });
    });

    this.root.querySelector('#btn-reset-endless')?.addEventListener('click', () => {
      this.profile.endlessCurrentStreak = 0;
      ProfileStorage.save(this.profile);
      this.render();
    });
  }

  private renderOfflineSetup(): void {
    const stats = getCareerStats(this.profile);
    const opp = getPlayerById(this.profile.selectedOpponentId);
    const activeLoc = getLocationById(this.profile.selectedLocationId);

    const opponentOptions = PLAYER_ROSTER.map(
      (pl) =>
        `<option value="${pl.id}" ${pl.id === this.profile.selectedOpponentId ? 'selected' : ''}>${pl.name} · ${pl.country} · ${pl.overall}</option>`
    ).join('');

    // Nur freigeschaltete Plätze im Offline-Setup wählbar (strenge Progression!)
    const unlockedLocations = LOCATIONS.filter((l) => getLocationUnlockStatus(l.id, stats).unlocked);
    const locationOptions = unlockedLocations
      .map(
        (l) =>
          `<option value="${l.id}" ${l.id === this.profile.selectedLocationId ? 'selected' : ''}>${l.name} · ${SHORT_SURFACE_LABEL[l.surface]}</option>`
      )
      .join('');

    const oppDisplayLabel = `${opp.name} · ${opp.country} · ${opp.overall}`;
    const locDisplayLabel = `${activeLoc.name} · ${SHORT_SURFACE_LABEL[activeLoc.surface]}`;

    const diffButtons = (Object.keys(DIFFICULTY_CONFIGS) as DifficultyLevel[])
      .map(
        (key) =>
          `<button class="pill-chip ${this.profile.difficulty === key ? 'active' : ''}" data-diff="${key}">${SHORT_DIFF_LABEL[key]}</button>`
      )
      .join('');

    const formats: ScoringFormat[] = ['classic_short', 'classic_full', 'first_to_7'];
    const formatButtons = formats
      .map(
        (f) =>
          `<button class="pill-chip ${this.profile.scoringFormat === f ? 'active' : ''}" data-format="${f}">${SHORT_FORMAT_LABEL[f]}</button>`
      )
      .join('');

    this.root.innerHTML = `
      <div class="screen panel-screen">
        <div class="sub-header">
          <button class="icon-circle-btn" data-nav="home" aria-label="Zurück">${ICON.back(20)}</button>
          <h2>OFFLINE</h2>
          <button class="pill-chip training-top-pill" id="btn-start-training">${ICON.target(15)}<span>TRAINING</span></button>
        </div>

        <div class="scroll-body">
          <div class="line-section">
            <label class="micro-label" for="sel-opponent">GEGNER</label>
            <div class="pill-select-wrap">
              <span class="pill-select-value">${escapeHtml(oppDisplayLabel)}</span>
              <span class="pill-select-chevron" aria-hidden="true">${ICON.chevronDown(16)}</span>
              <select id="sel-opponent" class="pill-select-native">${opponentOptions}</select>
            </div>
          </div>

          <div class="line-section">
            <label class="micro-label">STUFE</label>
            <div class="pill-wrap">${diffButtons}</div>
          </div>

          <div class="line-section">
            <label class="micro-label">MODUS</label>
            <div class="pill-wrap">${formatButtons}</div>
          </div>

          <div class="line-section">
            <label class="micro-label" for="sel-location">PLATZ</label>
            <div class="pill-select-wrap">
              <span class="pill-select-value">${escapeHtml(locDisplayLabel)}</span>
              <span class="pill-select-chevron" aria-hidden="true">${ICON.chevronDown(16)}</span>
              <select id="sel-location" class="pill-select-native">${locationOptions}</select>
            </div>
          </div>
        </div>

        <div class="bottom-cta-bar">
          <button class="pill-hero pill-yellow full-w" id="btn-launch-offline">
            <span class="hero-icon">${ICON.play(32)}</span>
            <span class="hero-label">START</span>
          </button>
        </div>
      </div>
    `;

    this.bindNavButtons();
    this.root.querySelector('#btn-start-training')?.addEventListener('click', () => {
      this.startLocalMatch({
        mode: 'training',
        format: 'first_to_7',
        locationId: this.profile.selectedLocationId,
        playerIds: [this.profile.selectedPlayerId, this.profile.selectedOpponentId],
        difficulty: 'amateur',
        playerNames: [this.profile.displayName, 'SPARRING'],
      });
    });

    this.root.querySelector<HTMLSelectElement>('#sel-opponent')?.addEventListener('change', (e) => {
      this.profile.selectedOpponentId = (e.target as HTMLSelectElement).value;
      ProfileStorage.save(this.profile);
      this.controller.showMenuPreview(
        this.profile.selectedLocationId,
        this.profile.selectedPlayerId,
        this.profile.selectedOpponentId
      );
      this.render();
    });

    this.root.querySelector<HTMLSelectElement>('#sel-location')?.addEventListener('change', (e) => {
      this.profile.selectedLocationId = (e.target as HTMLSelectElement).value;
      ProfileStorage.save(this.profile);
      this.controller.showMenuPreview(
        this.profile.selectedLocationId,
        this.profile.selectedPlayerId,
        this.profile.selectedOpponentId
      );
      this.render();
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-diff]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.profile.difficulty = btn.dataset.diff as DifficultyLevel;
        ProfileStorage.save(this.profile);
        this.render();
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-format]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.profile.scoringFormat = btn.dataset.format as ScoringFormat;
        ProfileStorage.save(this.profile);
        this.render();
      });
    });

    this.root.querySelector('#btn-launch-offline')?.addEventListener('click', () => {
      this.startLocalMatch({
        mode: 'offline_quick',
        format: this.profile.scoringFormat,
        locationId: this.profile.selectedLocationId,
        playerIds: [this.profile.selectedPlayerId, this.profile.selectedOpponentId],
        difficulty: this.profile.difficulty,
        playerNames: [this.profile.displayName, opp.shortName],
      });
    });
  }

  private renderTournament(): void {
    const t = this.profile.tournament;
    const rows = t.matches
      .map((m) => {
        const opp = getPlayerById(m.opponentId);
        const loc = getLocationById(m.locationId);
        const isCurrent = !t.champion && m.round === t.currentRound;
        const status = m.completed
          ? m.won
            ? 'SIEG'
            : 'AUS'
          : isCurrent
            ? 'AKTIV'
            : '—';

        return `
          <div class="list-row ${isCurrent ? 'active' : ''}">
            <div>
              <div class="row-title">${m.roundLabel.toUpperCase()}</div>
              <div class="row-sub">${opp.name} · ${loc.name}</div>
            </div>
            <span class="tag-pill ${isCurrent || m.won ? 'yellow' : ''}">${status}</span>
          </div>
        `;
      })
      .join('');

    const activeNode = t.matches[t.currentRound - 1];
    const eliminated = activeNode?.completed && !activeNode.won;

    this.root.innerHTML = `
      <div class="screen panel-screen">
        ${this.headerHtml(`TURNIER · ${t.trophiesWon}`, 'home')}
        <div class="scroll-body">
          <div class="line-list">${rows}</div>
        </div>
        <div class="bottom-cta-bar row-2-cta">
          ${
            !t.champion && !eliminated
              ? `<button class="pill-hero pill-yellow" id="btn-play-tourney">
                  <span class="hero-icon">${ICON.play(26)}</span>
                  <span class="hero-label">SPIELEN</span>
                </button>`
              : ''
          }
          <button class="pill-btn-outline" id="btn-reset-tourney">
            ${ICON.refresh(20)}
            <span>NEU</span>
          </button>
        </div>
      </div>
    `;

    this.bindNavButtons();
    this.root.querySelector('#btn-play-tourney')?.addEventListener('click', () => {
      const node = this.profile.tournament.matches[this.profile.tournament.currentRound - 1];
      const opp = getPlayerById(node.opponentId);
      this.startLocalMatch({
        mode: 'offline_tournament',
        format: 'classic_short',
        locationId: node.locationId,
        playerIds: [this.profile.selectedPlayerId, node.opponentId],
        difficulty: node.difficulty,
        playerNames: [this.profile.displayName, opp.shortName],
      });
    });

    this.root.querySelector('#btn-reset-tourney')?.addEventListener('click', () => {
      this.profile.tournament = createFreshTournament(
        this.profile.selectedPlayerId,
        this.profile.tournament.trophiesWon
      );
      ProfileStorage.save(this.profile);
      this.render();
    });
  }

  /**
   * Spieler-Roster mit strenger Freischalt-Progression:
   * - Gesperrte Profis & Legenden zeigen ein minimalistisches Schloss-Symbol.
   * - Attribute & Freischalt-Fortschritt erscheinen erst bei direkter Auswahl!
   */
  private renderRoster(): void {
    const stats = getCareerStats(this.profile);
    const filtered =
      this.rosterFilter === 'all'
        ? PLAYER_ROSTER
        : PLAYER_ROSTER.filter((p) => p.category === this.rosterFilter);

    const cards = filtered
      .map((pl) => {
        const unlock = getPlayerUnlockStatus(pl.id, stats);
        const isEquipped = pl.id === this.profile.selectedPlayerId;
        const isInspected = pl.id === this.inspectedPlayerId;
        return `
        <button class="minimal-tile ${isEquipped ? 'equipped' : ''} ${isInspected ? 'inspected' : ''} ${!unlock.unlocked ? 'locked' : ''}" data-inspect-player="${pl.id}">
          <div class="tile-top">
            <span class="tile-ovr">${pl.overall}</span>
            ${!unlock.unlocked ? `<span class="lock-icon">${ICON.lock(14)}</span>` : ''}
          </div>
          <span class="tile-name">${pl.name}</span>
        </button>`;
      })
      .join('');

    let detailSheetHtml = '';
    if (this.inspectedPlayerId) {
      const p = getPlayerById(this.inspectedPlayerId);
      const unlock = getPlayerUnlockStatus(p.id, stats);
      const isEquipped = p.id === this.profile.selectedPlayerId;
      const attrs: Array<[string, number]> = [
        ['AUFSCHLAG', p.attributes.serve],
        ['VORHAND', p.attributes.forehand],
        ['RÜCKHAND', p.attributes.backhand],
        ['VOLLEY', p.attributes.volley],
        ['TEMPO', p.attributes.speed],
        ['AUSDAUER', p.attributes.stamina],
        ['SPIN', p.attributes.spinPrecision],
      ];

      const actionHtml = unlock.unlocked
        ? `<button class="pill-hero ${isEquipped ? 'pill-white' : 'pill-yellow'} full-w compact-hero" id="btn-confirm-player">
            <span class="hero-label">${isEquipped ? 'AKTIV' : 'AUSWÄHLEN'}</span>
          </button>`
        : `<div class="unlock-box">
            <div class="unlock-head">
              <span class="unlock-label">${ICON.lock(13)} ${unlock.requirementLabel}</span>
              <strong>${unlock.progressLabel}</strong>
            </div>
            <div class="stat-track"><div class="stat-fill" style="width:${Math.round(unlock.progressRatio * 100)}%"></div></div>
          </div>`;

      detailSheetHtml = `
        <div class="detail-sheet">
          <div class="sheet-head">
            <div>
              <div class="sheet-title">${p.name}</div>
              <div class="sheet-meta">${p.country} · ${p.category === 'legend' ? 'LEGENDE' : 'PROFI'} · ${p.handedness === 'left' ? 'LINKS' : 'RECHTS'} · ${p.backhandStyle === 'one-handed' ? '1H-RH' : '2H-RH'}</div>
            </div>
            <button class="icon-circle-btn sm" id="btn-close-sheet" aria-label="Schließen">${ICON.close(16)}</button>
          </div>
          <div class="stat-bars">
            ${attrs
              .map(
                ([lbl, val]) => `
              <div class="stat-bar-row">
                <span>${lbl}</span>
                <div class="stat-track"><div class="stat-fill" style="width:${val}%"></div></div>
                <strong>${val}</strong>
              </div>`
              )
              .join('')}
          </div>
          ${actionHtml}
        </div>
      `;
    }

    this.root.innerHTML = `
      <div class="screen panel-screen">
        ${this.headerHtml('SPIELER', 'home')}
        <div class="filter-tabs">
          <button class="pill-chip ${this.rosterFilter === 'all' ? 'active' : ''}" data-rf="all">ALLE</button>
          <button class="pill-chip ${this.rosterFilter === 'pro' ? 'active' : ''}" data-rf="pro">PROFIS</button>
          <button class="pill-chip ${this.rosterFilter === 'legend' ? 'active' : ''}" data-rf="legend">LEGENDEN</button>
        </div>

        <div class="scroll-body">
          <div class="tile-grid">${cards}</div>
        </div>
        ${detailSheetHtml}
      </div>
    `;

    this.bindNavButtons();
    this.root.querySelectorAll<HTMLButtonElement>('[data-rf]').forEach((b) => {
      b.addEventListener('click', () => {
        this.rosterFilter = b.dataset.rf as 'all' | PlayerCategory;
        this.inspectedPlayerId = null;
        this.render();
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-inspect-player]').forEach((b) => {
      b.addEventListener('click', () => {
        const id = b.dataset.inspectPlayer!;
        this.inspectedPlayerId = id;
        this.controller.audio.playUiClick();
        this.controller.showMenuPreview(
          this.profile.selectedLocationId,
          id,
          this.profile.selectedOpponentId
        );
        this.render();
      });
    });

    this.root.querySelector('#btn-close-sheet')?.addEventListener('click', () => {
      this.inspectedPlayerId = null;
      this.controller.showMenuPreview(
        this.profile.selectedLocationId,
        this.profile.selectedPlayerId,
        this.profile.selectedOpponentId
      );
      this.render();
    });

    this.root.querySelector('#btn-confirm-player')?.addEventListener('click', () => {
      if (this.inspectedPlayerId) {
        const st = getPlayerUnlockStatus(this.inspectedPlayerId, getCareerStats(this.profile));
        if (!st.unlocked) return;
        this.profile.selectedPlayerId = this.inspectedPlayerId;
        ProfileStorage.save(this.profile);
        this.controller.audio.playUiClick();
        this.inspectedPlayerId = null;
        this.render();
      }
    });
  }

  /**
   * Plätze mit strenger Freischalt-Progression (4 reale Stadien frei, 4 kreative Courts freischaltbar).
   */
  private renderLocations(): void {
    const stats = getCareerStats(this.profile);
    const filtered =
      this.locationFilter === 'all'
        ? LOCATIONS
        : LOCATIONS.filter((l) => l.category === this.locationFilter);

    const rows = filtered
      .map((loc) => {
        const unlock = getLocationUnlockStatus(loc.id, stats);
        const isEquipped = loc.id === this.profile.selectedLocationId;
        const isInspected = loc.id === this.inspectedLocationId;
        return `
        <button class="list-row clickable ${isEquipped ? 'active' : ''} ${isInspected ? 'inspected' : ''} ${!unlock.unlocked ? 'locked' : ''}" data-inspect-loc="${loc.id}">
          <span class="row-title">${loc.name}</span>
          <span class="row-right">
            ${!unlock.unlocked ? `<span class="lock-icon">${ICON.lock(14)}</span>` : ''}
            <span class="tag-pill ${isEquipped ? 'yellow' : ''}">${SHORT_SURFACE_LABEL[loc.surface]}</span>
          </span>
        </button>`;
      })
      .join('');

    let detailSheetHtml = '';
    if (this.inspectedLocationId) {
      const loc = getLocationById(this.inspectedLocationId);
      const unlock = getLocationUnlockStatus(loc.id, stats);
      const isEquipped = loc.id === this.profile.selectedLocationId;
      const metrics: Array<[string, number]> = [
        ['TEMPO', Math.round(loc.physics.ballSpeedRetention * 100)],
        ['ABSPRUNG', Math.round(loc.physics.bounceRestitution * 100)],
        ['SPIN', Math.min(100, Math.round(loc.physics.spinGrip * 75))],
        ['RUTSCHEN', Math.round(loc.physics.slideFactor * 100)],
      ];

      const actionHtml = unlock.unlocked
        ? `<button class="pill-hero ${isEquipped ? 'pill-white' : 'pill-yellow'} full-w compact-hero" id="btn-confirm-loc">
            <span class="hero-label">${isEquipped ? 'AKTIV' : 'AUSWÄHLEN'}</span>
          </button>`
        : `<div class="unlock-box">
            <div class="unlock-head">
              <span class="unlock-label">${ICON.lock(13)} ${unlock.requirementLabel}</span>
              <strong>${unlock.progressLabel}</strong>
            </div>
            <div class="stat-track"><div class="stat-fill" style="width:${Math.round(unlock.progressRatio * 100)}%"></div></div>
          </div>`;

      detailSheetHtml = `
        <div class="detail-sheet">
          <div class="sheet-head">
            <div>
              <div class="sheet-title">${loc.name}</div>
              <div class="sheet-meta">${loc.physics.label.toUpperCase()} · ${loc.region.toUpperCase()}</div>
            </div>
            <button class="icon-circle-btn sm" id="btn-close-loc" aria-label="Schließen">${ICON.close(16)}</button>
          </div>
          <div class="stat-bars">
            ${metrics
              .map(
                ([lbl, val]) => `
              <div class="stat-bar-row">
                <span>${lbl}</span>
                <div class="stat-track"><div class="stat-fill" style="width:${val}%"></div></div>
                <strong>${val}</strong>
              </div>`
              )
              .join('')}
          </div>
          ${actionHtml}
        </div>
      `;
    }

    this.root.innerHTML = `
      <div class="screen panel-screen">
        ${this.headerHtml('PLÄTZE', 'home')}
        <div class="filter-tabs">
          <button class="pill-chip ${this.locationFilter === 'all' ? 'active' : ''}" data-lf="all">ALLE</button>
          <button class="pill-chip ${this.locationFilter === 'real' ? 'active' : ''}" data-lf="real">REAL</button>
          <button class="pill-chip ${this.locationFilter === 'creative' ? 'active' : ''}" data-lf="creative">KREATIV</button>
        </div>

        <div class="scroll-body">
          <div class="line-list">${rows}</div>
        </div>
        ${detailSheetHtml}
      </div>
    `;

    this.bindNavButtons();
    this.root.querySelectorAll<HTMLButtonElement>('[data-lf]').forEach((b) => {
      b.addEventListener('click', () => {
        this.locationFilter = b.dataset.lf as 'all' | LocationCategory;
        this.inspectedLocationId = null;
        this.render();
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-inspect-loc]').forEach((b) => {
      b.addEventListener('click', () => {
        const id = b.dataset.inspectLoc!;
        this.inspectedLocationId = id;
        this.controller.audio.playUiClick();
        this.controller.showMenuPreview(
          id,
          this.profile.selectedPlayerId,
          this.profile.selectedOpponentId
        );
        this.render();
      });
    });

    this.root.querySelector('#btn-close-loc')?.addEventListener('click', () => {
      this.inspectedLocationId = null;
      this.controller.showMenuPreview(
        this.profile.selectedLocationId,
        this.profile.selectedPlayerId,
        this.profile.selectedOpponentId
      );
      this.render();
    });

    this.root.querySelector('#btn-confirm-loc')?.addEventListener('click', () => {
      if (this.inspectedLocationId) {
        const st = getLocationUnlockStatus(this.inspectedLocationId, getCareerStats(this.profile));
        if (!st.unlocked) return;
        this.profile.selectedLocationId = this.inspectedLocationId;
        ProfileStorage.save(this.profile);
        this.controller.audio.playUiClick();
        this.inspectedLocationId = null;
        this.render();
      }
    });
  }

  private renderOnline(): void {
    const statusPill = this.serverConnected
      ? `<span class="tag-pill yellow">${this.serverPingMs} MS</span>`
      : `<button class="tag-pill" id="btn-retry-connect">OFFLINE · RETRY</button>`;

    let bodyHtml = '';

    if (this.isQueued) {
      bodyHtml = `
        <div class="center-stack">
          <div class="spinner"></div>
          <div class="row-title">SUCHE · <span id="queue-timer-text">${this.queueSeconds}s</span></div>
          <button class="pill-btn-outline" id="btn-cancel-queue">ABBRECHEN</button>
        </div>
      `;
    } else if (this.activeLobby) {
      const lobby = this.activeLobby;
      const isHost = lobby.players.some(
        (p) => p.slot === lobby.hostSlot && p.playerId === this.profile.playerId
      );
      const localPlayer = lobby.players.find((p) => p.playerId === this.profile.playerId);
      const playersHtml = lobby.players
        .map(
          (lp) => `
          <div class="list-row">
            <div>
              <div class="row-title">${escapeHtml(lp.displayName)}</div>
              <div class="row-sub">ELO ${lp.elo}</div>
            </div>
            <span class="tag-pill ${lp.ready ? 'yellow' : ''}">${lp.slot === 0 ? 'HOST' : lp.ready ? 'BEREIT' : 'WARTET'}</span>
          </div>`
        )
        .join('');

      bodyHtml = `
        <div class="room-code-pill">
          <span class="micro-label">CODE</span>
          <strong id="lobby-code-display">${lobby.roomCode}</strong>
          <span class="room-code-actions">
            <button class="pill-chip" id="btn-copy-code">COPY</button>
            <button class="pill-chip active" id="btn-share-lobby">TEILEN</button>
          </span>
        </div>
        <div class="line-list">${playersHtml}</div>
        <div class="bottom-cta-bar row-2-cta">
          ${
            isHost
              ? `<button class="pill-hero pill-yellow" id="btn-start-lobby" ${lobby.players.length < 2 ? 'disabled' : ''}>
                  <span class="hero-icon">${ICON.play(26)}</span>
                  <span class="hero-label">START</span>
                </button>`
              : `<button class="pill-hero ${localPlayer?.ready ? 'pill-white' : 'pill-yellow'}" id="btn-toggle-ready">
                  <span class="hero-label">${localPlayer?.ready ? 'BEREIT ✓' : 'BEREIT'}</span>
                </button>`
          }
          <button class="pill-btn-outline" id="btn-leave-lobby">EXIT</button>
        </div>
      `;
    } else if (this.onlineSubMode === 'private') {
      bodyHtml = `
        <div class="center-stack">
          <button class="pill-hero pill-yellow full-w" id="btn-create-lobby" ${!this.serverConnected ? 'disabled' : ''}>
            <span class="hero-icon">${ICON.key(28)}</span>
            <span class="hero-label">ERSTELLEN</span>
          </button>

          <div class="divider-line"></div>

          <input id="inp-room-code" class="pill-input center-input" maxlength="6" placeholder="RAUM-CODE" value="${escapeHtml(this.joinCodeInput)}" />
          <button class="pill-hero pill-white full-w compact-hero" id="btn-join-lobby" ${!this.serverConnected ? 'disabled' : ''}>
            <span class="hero-label">BEITRETEN</span>
          </button>
          ${this.onlineError ? `<div class="error-text">${escapeHtml(this.onlineError)}</div>` : ''}
          <button class="pill-chip" id="btn-online-back">ZURÜCK</button>
        </div>
      `;
    } else {
      bodyHtml = `
        <div class="center-stack">
          <button class="pill-hero pill-yellow full-w" id="btn-quick-match" ${!this.serverConnected ? 'disabled' : ''}>
            <span class="hero-icon">${ICON.bolt(32)}</span>
            <span class="hero-label">QUICK MATCH</span>
          </button>

          <button class="pill-hero pill-white full-w" id="btn-open-private" ${!this.serverConnected ? 'disabled' : ''}>
            <span class="hero-icon">${ICON.key(30)}</span>
            <span class="hero-label">RAUM-CODE</span>
          </button>
        </div>
      `;
    }

    this.root.innerHTML = `
      <div class="screen panel-screen">
        <div class="sub-header">
          <button class="icon-circle-btn" data-nav="home" aria-label="Zurück">${ICON.back(20)}</button>
          <h2>ONLINE</h2>
          ${statusPill}
        </div>
        <div class="scroll-body">${bodyHtml}</div>
      </div>
    `;

    this.bindNavButtons();
    this.root.querySelector('#btn-retry-connect')?.addEventListener('click', () => void this.ensureOnlineSync());

    this.root.querySelector('#btn-open-private')?.addEventListener('click', () => {
      this.onlineSubMode = 'private';
      this.render();
    });

    this.root.querySelector('#btn-online-back')?.addEventListener('click', () => {
      this.onlineSubMode = 'choice';
      this.onlineError = '';
      this.render();
    });

    this.root.querySelector('#btn-quick-match')?.addEventListener('click', () => {
      this.multiplayer.joinQuickMatch({
        playerId: this.profile.playerId,
        displayName: this.profile.displayName,
        profileId: this.profile.selectedPlayerId,
        locationId: this.profile.selectedLocationId,
        format: this.profile.scoringFormat,
      });
    });

    this.root.querySelector('#btn-cancel-queue')?.addEventListener('click', () => {
      this.multiplayer.cancelQuickMatch();
    });

    this.root.querySelector('#btn-create-lobby')?.addEventListener('click', async () => {
      const state = await this.multiplayer.createLobby({
        playerId: this.profile.playerId,
        displayName: this.profile.displayName,
        profileId: this.profile.selectedPlayerId,
        locationId: this.profile.selectedLocationId,
        format: this.profile.scoringFormat,
      });
      if (state) this.setLobbyState(state);
    });

    const codeInp = this.root.querySelector<HTMLInputElement>('#inp-room-code');
    codeInp?.addEventListener('input', () => {
      this.joinCodeInput = codeInp.value.toUpperCase();
    });

    this.root.querySelector('#btn-join-lobby')?.addEventListener('click', async () => {
      const code = (codeInp?.value ?? this.joinCodeInput).trim().toUpperCase();
      if (!code) {
        this.onlineError = 'CODE EINGEBEN';
        this.render();
        return;
      }
      const res = await this.multiplayer.joinLobby({
        roomCode: code,
        playerId: this.profile.playerId,
        displayName: this.profile.displayName,
        profileId: this.profile.selectedPlayerId,
      });
      if (!res.ok) {
        this.onlineError = (res.error ?? 'FEHLER').toUpperCase();
        this.render();
      } else if (res.state) {
        this.setLobbyState(res.state);
      }
    });

    this.root.querySelector('#btn-copy-code')?.addEventListener('click', () => {
      if (this.activeLobby && navigator.clipboard) {
        void navigator.clipboard.writeText(this.activeLobby.roomCode).then(() => {
          this.showToast('CODE KOPIERT', 'good');
        });
      }
    });

    this.root.querySelector('#btn-share-lobby')?.addEventListener('click', async () => {
      if (!this.activeLobby) return;
      const code = this.activeLobby.roomCode;
      const inviteUrl = `${window.location.origin}/?room=${encodeURIComponent(code)}`;
      if (typeof navigator.share === 'function') {
        try {
          await navigator.share({
            title: 'Court Legends 3D',
            text: `Tennis-Match gegen mich! Raum-Code: ${code}`,
            url: inviteUrl,
          });
          return;
        } catch {
          // Abbruch oder nicht unterstützt -> Clipboard-Fallback
        }
      }
      if (navigator.clipboard) {
        try {
          await navigator.clipboard.writeText(inviteUrl);
          this.showToast('LINK KOPIERT', 'good');
        } catch {
          this.showToast(`CODE: ${code}`, 'good');
        }
      }
    });

    this.root.querySelector('#btn-start-lobby')?.addEventListener('click', async () => {
      const res = await this.multiplayer.startLobby();
      if (!res.ok && res.error) {
        this.onlineError = res.error;
        this.render();
      }
    });

    this.root.querySelector('#btn-toggle-ready')?.addEventListener('click', () => {
      const me = this.activeLobby?.players.find((p) => p.playerId === this.profile.playerId);
      this.multiplayer.updateLobby({ ready: !(me?.ready ?? false) });
    });

    this.root.querySelector('#btn-leave-lobby')?.addEventListener('click', () => {
      this.multiplayer.leaveLobby();
      this.onlineSubMode = 'choice';
    });
  }

  private renderLeaderboard(): void {
    const rows =
      this.leaderboard.length > 0
        ? this.leaderboard
            .map(
              (entry, idx) => `
          <div class="list-row ${entry.playerId === this.profile.playerId ? 'active' : ''}">
            <div class="lb-left">
              <span class="tile-ovr">${String(idx + 1).padStart(2, '0')}</span>
              <span class="row-title">${escapeHtml(entry.displayName)}</span>
            </div>
            <span class="tag-pill ${idx === 0 ? 'yellow' : ''}">${entry.elo}</span>
          </div>`
            )
            .join('')
        : `<div class="list-row active"><span class="row-title">${escapeHtml(this.profile.displayName)}</span><span class="tag-pill yellow">${this.profile.elo}</span></div>`;

    this.root.innerHTML = `
      <div class="screen panel-screen">
        ${this.headerHtml('RANGLISTE', 'home')}
        <div class="scroll-body">
          <div class="line-list">${rows}</div>
        </div>
      </div>
    `;
    this.bindNavButtons();
  }

  private renderSettings(): void {
    const orientOpts: Array<[OrientationPreference, string]> = [
      ['portrait', 'HOCH'],
      ['landscape', 'QUER'],
      ['auto', 'AUTO'],
    ];
    const qualOpts: Array<[GraphicsQuality, string]> = [
      ['low', 'LOW'],
      ['medium', '60 FPS'],
      ['high', 'ULTRA'],
    ];

    this.root.innerHTML = `
      <div class="screen panel-screen">
        ${this.headerHtml('OPTIONEN', 'home')}
        <div class="scroll-body">
          <div class="line-section">
            <label class="micro-label">NAME</label>
            <input id="inp-display-name" class="pill-input" maxlength="18" value="${escapeHtml(this.profile.displayName)}" />
          </div>

          <div class="line-section">
            <label class="micro-label">FORMAT</label>
            <div class="pill-wrap">
              ${orientOpts.map(([k, lbl]) => `<button class="pill-chip ${this.profile.orientation === k ? 'active' : ''}" data-orient="${k}">${lbl}</button>`).join('')}
            </div>
          </div>

          <div class="line-section">
            <label class="micro-label">GRAFIK</label>
            <div class="pill-wrap">
              ${qualOpts.map(([k, lbl]) => `<button class="pill-chip ${this.profile.graphicsQuality === k ? 'active' : ''}" data-qual="${k}">${lbl}</button>`).join('')}
            </div>
          </div>

          <div class="line-section">
            <label class="micro-label">AUDIO</label>
            <div class="pill-wrap">
              <button class="pill-chip ${this.profile.audio.sfxEnabled ? 'active' : ''}" data-audio="sfxEnabled">SFX</button>
              <button class="pill-chip ${this.profile.audio.crowdEnabled ? 'active' : ''}" data-audio="crowdEnabled">STADION</button>
              <button class="pill-chip ${this.profile.audio.umpireVoiceEnabled ? 'active' : ''}" data-audio="umpireVoiceEnabled">STIMME</button>
              <button class="pill-chip ${this.profile.audio.hapticsEnabled ? 'active' : ''}" data-audio="hapticsEnabled">HAPTIK</button>
            </div>
          </div>

          <div class="line-section">
            <label class="micro-label">SERVER</label>
            <input id="inp-server-url" class="pill-input" placeholder="LOKAL / PROXY" value="${escapeHtml(this.profile.serverUrl)}" />
          </div>
        </div>
      </div>
    `;

    this.bindNavButtons();
    this.root.querySelector<HTMLInputElement>('#inp-display-name')?.addEventListener('change', (e) => {
      this.profile.displayName = (e.target as HTMLInputElement).value.trim() || 'Champion';
      ProfileStorage.save(this.profile);
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-orient]').forEach((b) => {
      b.addEventListener('click', () => {
        this.profile.orientation = b.dataset.orient as OrientationPreference;
        this.applyOrientation(this.profile.orientation);
        ProfileStorage.save(this.profile);
        this.render();
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-qual]').forEach((b) => {
      b.addEventListener('click', () => {
        this.profile.graphicsQuality = b.dataset.qual as GraphicsQuality;
        this.controller.setGraphicsQuality(this.profile.graphicsQuality);
        ProfileStorage.save(this.profile);
        this.render();
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-audio]').forEach((b) => {
      b.addEventListener('click', () => {
        const key = b.dataset.audio as 'sfxEnabled' | 'crowdEnabled' | 'umpireVoiceEnabled' | 'hapticsEnabled';
        this.profile.audio[key] = !this.profile.audio[key];
        this.controller.audio.configure(this.profile.audio);
        ProfileStorage.save(this.profile);
        this.render();
      });
    });

    this.root.querySelector<HTMLInputElement>('#inp-server-url')?.addEventListener('change', (e) => {
      this.profile.serverUrl = (e.target as HTMLInputElement).value.trim();
      this.multiplayer.setServerUrl(this.profile.serverUrl);
      ProfileStorage.save(this.profile);
    });
  }

  /**
   * Ultraclean In-Game HUD:
   * - Scoreboard mit 3 winzigen Momentum-Punkten (Signalgelb bei 3/3 -> Weapon-Shot!)
   * - Hawk-Eye IN/OUT-Anzeige nur bei < 8 cm Linienbällen
   * - Kein vertikaler Aufschlag-Wurf-Balken & keine Spin/Slice/Lob-Leiste
   */
  private renderHud(): void {
    const isOnline = this.lastHud?.isOnline ?? false;

    this.root.innerHTML = `
      <div class="hud-layer">
        <div class="hud-top">
          <div class="scoreboard">
            <div class="sb-header">
              <span id="hud-serve-badge">1. SERVE</span>
              <div class="sb-header-right">
                <div class="momentum-pips" title="Weapon-Momentum">
                  <span class="m-pip"></span>
                  <span class="m-pip"></span>
                  <span class="m-pip"></span>
                </div>
                ${isOnline ? `<span class="ping-pill" id="hud-ping-val">${this.serverPingMs} MS</span>` : ''}
              </div>
            </div>
            <div class="sb-row">
              <span class="srv-dot" id="hud-srv-remote">●</span>
              <span class="sb-name" id="hud-name-remote">GEGNER</span>
              <span class="sb-games" id="hud-games-remote">0</span>
              <span class="sb-pts" id="hud-pts-remote">0</span>
            </div>
            <div class="sb-row local">
              <span class="srv-dot" id="hud-srv-local">●</span>
              <span class="sb-name" id="hud-name-local">DU</span>
              <span class="sb-games" id="hud-games-local">0</span>
              <span class="sb-pts" id="hud-pts-local">0</span>
            </div>
          </div>

          <button class="icon-circle-btn hud-pause-btn" id="btn-hud-pause" aria-label="Pause" title="Pause">
            ${ICON.pause(18)}
          </button>
        </div>

        <div id="hud-toast" class="hud-toast"></div>
        <div id="hud-hawkeye" class="hawkeye-pill"></div>

        <div class="hud-bottom">
          <div class="stamina-track"><div id="hud-stamina-fill" class="stamina-fill"></div></div>

          <div class="hud-controls-row single-control">
            <button id="btn-net-toggle" class="net-rush-pill">
              ${ICON.net(20)}<span>NETZ</span>
            </button>
          </div>
        </div>

        <div id="hud-reconnect-overlay" class="modal-overlay hidden">
          <div class="modal-box">
            <div class="micro-label">RECONNECT</div>
            <div class="countdown-big" id="hud-reconnect-sec">30s</div>
          </div>
        </div>

        <div id="hud-pause-overlay" class="modal-overlay ${this.pauseOpen ? '' : 'hidden'}">
          <div class="modal-box">
            <button class="pill-hero pill-yellow full-w compact-hero" id="btn-resume">
              <span class="hero-icon">${ICON.play(24)}</span>
              <span class="hero-label">WEITER</span>
            </button>
            <button class="pill-btn-outline full-w" id="btn-toggle-orient-ingame">HOCH / QUER</button>
            <button class="pill-btn-outline full-w" id="btn-exit-match">BEENDEN</button>
          </div>
        </div>
      </div>
    `;

    this.root.querySelector('#btn-hud-pause')?.addEventListener('click', () => {
      this.pauseOpen = true;
      this.controller.setPaused(true);
      this.root.querySelector('#hud-pause-overlay')?.classList.remove('hidden');
    });

    this.root.querySelector('#btn-resume')?.addEventListener('click', () => {
      this.pauseOpen = false;
      this.controller.setPaused(false);
      this.root.querySelector('#hud-pause-overlay')?.classList.add('hidden');
    });

    this.root.querySelector('#btn-toggle-orient-ingame')?.addEventListener('click', () => {
      this.profile.orientation = this.profile.orientation === 'portrait' ? 'landscape' : 'portrait';
      this.applyOrientation(this.profile.orientation);
      ProfileStorage.save(this.profile);
    });

    this.root.querySelector('#btn-exit-match')?.addEventListener('click', () => {
      if (this.lastHud?.isOnline) {
        this.multiplayer.sendForfeit();
      }
      this.pauseOpen = false;
      this.controller.setPaused(false);
      this.navigate('home');
    });

    this.root.querySelector('#btn-net-toggle')?.addEventListener('click', () => {
      this.controller.setNetRush(!(this.lastHud?.localAtNet ?? false));
    });

    if (this.lastHud) {
      this.updateHud(this.lastHud);
    }
  }

  private renderResults(): void {
    const r = this.lastResult;
    if (!r) {
      this.navigate('home');
      return;
    }

    const won = r.winnerSlot === r.localSlot;
    const isEndless = r.config.mode === 'offline_endless';
    const myStats = r.score.stats[r.localSlot];
    const oppStats = r.score.stats[(1 - r.localSlot) as PlayerIndex];
    const myRank = r.onlineRanking?.[r.localSlot];

    const scoreSummary =
      r.score.format === 'first_to_7'
        ? `${r.score.points[r.localSlot]} : ${r.score.points[(1 - r.localSlot) as PlayerIndex]}`
        : `${r.score.games[r.localSlot]} : ${r.score.games[(1 - r.localSlot) as PlayerIndex]}`;

    const unlockBadges =
      r.newlyUnlocked && r.newlyUnlocked.length > 0
        ? `<div class="unlock-celebration">
            ${r.newlyUnlocked.map((u) => `<span class="tag-pill yellow">FREIGESCHALTET · ${u.name.toUpperCase()}</span>`).join('')}
          </div>`
        : '';

    this.root.innerHTML = `
      <div class="screen panel-screen">
        <div class="scroll-body">
          <div class="result-hero ${won ? 'win' : ''}">
            <div class="result-title">${won ? 'SIEG' : 'NIEDERLAGE'}</div>
            <div class="result-score">${scoreSummary}</div>
            ${
              isEndless
                ? `<span class="tag-pill ${won ? 'yellow' : ''}">STREAK ${r.endlessAchievedStreak ?? 0} · BEST ${this.profile.endlessBestStreak}</span>`
                : ''
            }
            ${
              myRank
                ? `<div class="tag-pill yellow">ELO ${myRank.elo} (${myRank.eloDelta >= 0 ? '+' : ''}${myRank.eloDelta})</div>`
                : ''
            }
            ${unlockBadges}
          </div>

          <div class="line-list stats-list">
            <div class="st-row"><span>${myStats.aces}</span><span>ASSE</span><span>${oppStats.aces}</span></div>
            <div class="st-row"><span>${myStats.winners}</span><span>WINNER</span><span>${oppStats.winners}</span></div>
            <div class="st-row"><span>${myStats.netPointsWon}</span><span>NETZ</span><span>${oppStats.netPointsWon}</span></div>
            <div class="st-row"><span>${myStats.maxServeKmh}</span><span>KM/H</span><span>${oppStats.maxServeKmh}</span></div>
          </div>
        </div>

        <div class="bottom-cta-bar row-2-cta">
          ${
            isEndless && won
              ? `<button class="pill-hero pill-yellow" id="btn-endless-next">${ICON.crown(24)}<span class="hero-label">NÄCHSTER</span></button>`
              : !r.isOnline
                ? `<button class="pill-hero pill-yellow" id="btn-rematch">${ICON.refresh(22)}<span class="hero-label">REVANCHE</span></button>`
                : `<button class="pill-hero pill-yellow" data-nav="online"><span class="hero-label">ONLINE</span></button>`
          }
          <button class="pill-btn-outline" data-nav="${r.config.mode === 'offline_tournament' ? 'tournament' : isEndless ? 'endless' : 'home'}">MENÜ</button>
        </div>
      </div>
    `;

    this.bindNavButtons();
    this.root.querySelector('#btn-rematch')?.addEventListener('click', () => {
      this.startLocalMatch(r.config);
    });

    this.root.querySelector('#btn-endless-next')?.addEventListener('click', () => {
      const nextSetup = getEndlessRoundSetup(
        this.profile.endlessCurrentStreak,
        this.profile.selectedPlayerId
      );
      const nextOpp = getPlayerById(nextSetup.opponentId);
      this.startLocalMatch({
        mode: 'offline_endless',
        format: 'first_to_7',
        locationId: nextSetup.locationId,
        playerIds: [this.profile.selectedPlayerId, nextSetup.opponentId],
        difficulty: nextSetup.difficulty,
        playerNames: [this.profile.displayName, nextOpp.shortName],
      });
    });
  }

  private startLocalMatch(config: MatchConfig): void {
    this.controller.startOfflineMatch(config);
    this.enterMatchHud();
  }

  private headerHtml(title: string, backTarget: ScreenId): string {
    return `
      <div class="sub-header">
        <button class="icon-circle-btn" data-nav="${backTarget}" aria-label="Zurück">${ICON.back(20)}</button>
        <h2>${title}</h2>
        <div class="header-spacer"></div>
      </div>
    `;
  }

  private bindNavButtons(): void {
    this.root.querySelectorAll<HTMLElement>('[data-nav]').forEach((el) => {
      el.addEventListener('click', () => {
        this.navigate(el.dataset.nav as ScreenId);
      });
    });
  }

  private setText(selector: string, val: string): void {
    const el = this.root.querySelector<HTMLElement>(selector);
    if (el && el.textContent !== val) el.textContent = val;
  }
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
