import { Tray, Menu, nativeImage, app } from 'electron';
import path from 'path';

type TrayState = 'connected' | 'syncing' | 'error' | 'paused';

export class PebBeepTray {
  private tray: Tray;
  private state: TrayState = 'connected';
  private onSettings: () => void;
  private onSyncNow: () => void;
  private onTogglePause: () => void;
  private paused = false;

  constructor(opts: {
    onSettings: () => void;
    onSyncNow: () => void;
    onTogglePause: () => void;
  }) {
    this.onSettings = opts.onSettings;
    this.onSyncNow = opts.onSyncNow;
    this.onTogglePause = opts.onTogglePause;

    const iconPath = path.join(__dirname, '..', '..', 'assets', 'icon.png');
    const icon = nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 });
    if (process.platform === 'darwin') icon.setTemplateImage(true);
    this.tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
    this.tray.setToolTip('PebBeep');
    // macOS opens the menu on click. On Windows (and Linux trays that report
    // clicks) a left click should open the app; right click shows the menu.
    if (process.platform !== 'darwin') {
      this.tray.on('click', () => this.onSettings());
    }
    this.updateMenu();
  }

  setState(state: TrayState): void {
    this.state = state;
    const tooltips: Record<TrayState, string> = {
      connected: 'PebBeep — Connected',
      syncing: 'PebBeep — Syncing...',
      error: 'PebBeep — Error',
      paused: 'PebBeep — Paused',
    };
    this.tray.setToolTip(tooltips[state]);
    this.updateMenu();
  }

  private updateMenu(): void {
    const statusLabel = {
      connected: '● Connected',
      syncing: '◐ Syncing...',
      error: '● Error',
      paused: '○ Paused',
    }[this.state];

    const menu = Menu.buildFromTemplate([
      { label: statusLabel, enabled: false },
      { type: 'separator' },
      { label: 'Settings', click: () => this.onSettings() },
      { label: 'Sync Now', click: () => this.onSyncNow() },
      {
        label: this.paused ? 'Resume Sync' : 'Pause Sync',
        click: () => {
          this.paused = !this.paused;
          this.onTogglePause();
          this.updateMenu();
        },
      },
      { type: 'separator' },
      { label: 'Quit PebBeep', click: () => app.quit() },
    ]);
    this.tray.setContextMenu(menu);
  }

  destroy(): void {
    this.tray.destroy();
  }
}
