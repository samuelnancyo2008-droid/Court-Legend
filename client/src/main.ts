import './styles/main.css';
import { AudioManager } from './audio/AudioManager.js';
import { MultiplayerClient } from './network/MultiplayerClient.js';
import { MatchController } from './game/MatchController.js';
import { ProfileStorage } from './game/ProfileStorage.js';
import { UIManager } from './ui/UIManager.js';

function bootstrap(): void {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
  const uiRoot = document.getElementById('ui-root');
  const shell = document.getElementById('viewport-shell');
  if (!canvas || !uiRoot || !shell) {
    throw new Error('Erforderliche DOM-Container nicht gefunden.');
  }

  const profile = ProfileStorage.load();
  const audio = new AudioManager();

  // iOS Safari & PWA Audio-Unlock beim ersten Touch/Tap + Resume nach App-Wechsel
  const unlockAudio = () => {
    audio.unlock();
  };
  window.addEventListener('touchstart', unlockAudio, { passive: true, once: true });
  window.addEventListener('pointerdown', unlockAudio, { passive: true, once: true });

  let ui!: UIManager;
  let controller!: MatchController;

  const multiplayer = new MultiplayerClient(
    {
      onConnectionChange: (connected, pingMs) => {
        ui?.setConnectionState(connected, pingMs);
      },
      onQueueStatus: (queued) => {
        ui?.setQueueStatus(queued);
      },
      onLobbyState: (state) => {
        ui?.setLobbyState(state);
      },
      onMatchStart: (payload, isReconnect) => {
        controller.startOnlineMatch(payload);
        ui.enterMatchHud();
        if (isReconnect) {
          ui.showToast('WIEDERVERBINDUNG AKTIV', 'good');
        }
      },
      onSnapshot: (snap) => {
        controller.onOnlineSnapshot(snap);
      },
      onOpponentDisconnected: () => {
        ui.showToast('GEGNER GETRENNT', 'warn');
      },
      onOpponentReconnected: () => {
        ui.showToast('GEGNER ZURÜCK', 'good');
      },
      onMatchEnd: (payload) => {
        controller.onOnlineMatchEnded(payload);
      },
      onError: (msg) => {
        ui.showToast(msg, 'warn');
      },
    },
    profile.serverUrl
  );

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      audio.unlock();
      multiplayer.reconnectIfNeeded();
    }
  });

  controller = new MatchController(canvas, audio, multiplayer, {
    onHudUpdate: (hud) => ui?.updateHud(hud),
    onToast: (text, tone) => ui?.showToast(text, tone),
    onMatchFinished: (result) => ui?.showMatchResults(result),
  });

  ui = new UIManager(uiRoot, shell, controller, multiplayer, profile);

  // 1-Tap-Einladungslink auswerten (?room=XXXXXX)
  const params = new URLSearchParams(window.location.search);
  const inviteCode = params.get('room');
  if (inviteCode) {
    window.history.replaceState({}, '', window.location.pathname);
    void ui.openInviteRoom(inviteCode);
  }

  // Offline-PWA Service Worker registrieren (für 100 % Offline-Verfügbarkeit auf iPhone & Android)
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {
        // Optional im lokalen Dev-Modus
      });
    });
  }
}

bootstrap();
