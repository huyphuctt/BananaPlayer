import type { AppView, PlaybackState, Track } from "../types/music";
import { time } from "../utils/format";
import { Icon } from "./Icon";

interface NowPlayingViewProps {
  currentTrack: Track | undefined;
  hasTrack: boolean;
  playback: PlaybackState | null;
  artwork: string | null;
  favorites: number[];
  busy: boolean;
  position: number;
  editing: boolean;
  queueLength: number;
  setPosition: (position: number) => void;
  setEditing: (editing: boolean) => void;
  setActiveView: (view: AppView) => void;
  favorite: (track: Track) => Promise<void>;
  seek: () => Promise<void>;
  command: (name: string, args?: Record<string, number | boolean>) => Promise<void>;
}

export function NowPlayingView({ currentTrack, hasTrack, playback, artwork, favorites, busy, position, editing, queueLength, setPosition, setEditing, setActiveView, favorite, seek, command }: NowPlayingViewProps) {
  if (!currentTrack && !hasTrack) return <div className="empty-state"><Icon name="volume" size={30} /><h2>Nothing playing right now</h2><p>Choose a track from your library to see it here.</p><button className="primary-button" onClick={() => setActiveView("library")}>Browse library</button></div>;
  return <section className="now-playing-view" aria-label="Now Playing">
    <div className="now-playing-hero">
      <div className="now-playing-cover">{artwork ? <img src={artwork} alt="" /> : <Icon name="disc" size={56} />}</div>
      <div className="now-playing-details">
        <p className="eyebrow">CURRENT TRACK</p>
        <h2>{currentTrack?.title ?? playback?.title}</h2>
        <p className="now-playing-byline">{currentTrack?.artist || "Artist unavailable"}{currentTrack?.album ? ` · ${currentTrack.album}` : ""}</p>
        <span className={`playback-status ${playback?.status === "playing" ? "is-playing" : ""}`}><i />{playback?.status ?? "stopped"}</span>
        {currentTrack && <button className={`favorite-large ${favorites.includes(currentTrack.id) ? "is-favorite" : ""}`} onClick={() => void favorite(currentTrack)}><Icon name="heart" size={17} />{favorites.includes(currentTrack.id) ? "Liked" : "Add to liked songs"}</button>}
      </div>
    </div>
    <div className="now-playing-progress">
      <input type="range" aria-label="Seek position" min="0" max={playback?.duration || 0} step="0.1" value={Math.min(position, playback?.duration || 0)} disabled={!playback?.duration || busy} onChange={(event) => { setEditing(true); setPosition(Number(event.target.value)); }} />
      <div className="player-time"><span>{time(editing ? position : playback?.position ?? 0)}</span><span>/</span><span>{time(playback?.duration ?? 0)}</span>{editing && <button onClick={() => void seek()} disabled={busy}>Apply seek</button>}</div>
    </div>
    <div className="now-playing-controls">
      <button className="transport-button" onClick={() => void command("queue_step", { forward: false })} disabled={busy || !queueLength} aria-label="Previous track"><Icon name="back" size={20} /></button>
      <button className="main-play large-play" onClick={() => void command(playback?.status === "playing" ? "pause" : "play")} disabled={!hasTrack || busy} aria-label={playback?.status === "playing" ? "Pause" : "Play"}><Icon name={playback?.status === "playing" ? "pause" : "play"} size={21} /></button>
      <button className="transport-button" onClick={() => void command("queue_step", { forward: true })} disabled={busy || !queueLength} aria-label="Next track"><Icon name="forward" size={20} /></button>
      <button className="transport-button" onClick={() => void command("stop")} disabled={!hasTrack || busy} aria-label="Stop playback"><Icon name="stop" size={17} /></button>
    </div>
    <button className="now-playing-queue-link" onClick={() => setActiveView("queue")}><Icon name="queue" size={17} /> View playback queue <span>{queueLength}</span></button>
  </section>;
}

interface SettingsViewProps {
  playback: PlaybackState | null;
  busy: boolean;
  setBitPerfect: (enabled: boolean) => Promise<void>;
  onOpenLyrics: () => void;
  theme: "light" | "dark";
  onThemeChange: (theme: "light" | "dark") => void;
  trackCount: number;
  importFolder: () => Promise<void>;
}

export function SettingsView({ playback, busy, setBitPerfect, onOpenLyrics, theme, onThemeChange, trackCount, importFolder }: SettingsViewProps) {
  return <section className="settings-view" aria-label="Application settings">
    <article className="settings-reference-card">
      <section className="settings-section">
        <h2>Appearance</h2>
        <div className="appearance-options">
          <button type="button" className={`settings-choice ${theme === "light" ? "selected" : ""}`} onClick={() => onThemeChange("light")} aria-pressed={theme === "light"}><Icon name="sun" size={16} /> Green Banana (Light)</button>
          <button type="button" className={`settings-choice ${theme === "dark" ? "selected" : ""}`} onClick={() => onThemeChange("dark")} aria-pressed={theme === "dark"}><Icon name="moon" size={16} /> Ripe Banana (Dark)</button>
        </div>
      </section>
      <section className="settings-section">
        <h2>Audio Equalizer</h2>
        <p>Equalizer presets are not yet supported by the native audio engine.</p>
        <div className="settings-presets" aria-label="Equalizer presets unavailable">
          {["Flat", "Warm", "Vocal", "Bass Boost", "Studio"].map((preset) => <button key={preset} type="button" disabled title="Equalizer is not supported yet">{preset}</button>)}
        </div>
      </section>
      <section className="settings-section">
        <h2>Playback &amp; Lyrics</h2>
        <label className="settings-option"><span><strong>Continuous Auto-Play</strong><small>Automatically advances to the next available track in the queue.</small></span><input type="checkbox" checked disabled readOnly title="Automatic queue advancement is always enabled" /></label>
        <p className="settings-field-label">Default Lyrics Display Mode</p>
        <div className="lyrics-options" aria-label="Lyrics display modes unavailable">
          {["Synchronized", "Karaoke", "Static"].map((mode) => <button className="settings-choice" type="button" disabled key={mode} title="Lyrics are not supported yet">{mode}</button>)}
        </div>
        <p>Loading, importing, syncing, and saving lyrics are not supported yet. <button className="settings-text-button" onClick={onOpenLyrics}>Open Lyrics panel</button></p>
      </section>
      <section className="settings-section">
        <h2>Audio Output</h2>
        <label className="settings-option"><span><strong>Prefer bit-perfect playback</strong><small>Best effort; exclusive access may interrupt other apps. Change this while playback is stopped.</small></span><input type="checkbox" checked={playback?.bitPerfectRequested ?? false} disabled={busy || !playback || playback.status !== "stopped"} onChange={(event) => void setBitPerfect(event.target.checked)} /></label>
        <div className="settings-status"><span>Current output mode</span><strong>{playback?.outputMode.replaceAll("_", " ") ?? "Connecting"}</strong></div>
        {playback?.outputDetail && <p className="settings-detail">{playback.outputDetail}</p>}
        {playback?.outputMode === "exclusive_unverified" && <p className="settings-detail">Exclusive output is active, but hardware bit-perfect output is not verified.</p>}
      </section>
    </article>
    <article className="settings-reference-card">
      <section className="settings-section">
        <h2>Music Library Management</h2>
        <p>{trackCount} imported local audio {trackCount === 1 ? "file" : "files"} in your library.</p>
        <div className="settings-library-actions">
          <button className="primary-button" onClick={() => void importFolder()} disabled={busy}><Icon name="folder" size={14} /> Import Music</button>
          <button className="settings-reset" disabled title="Resetting library data is not supported yet"><Icon name="trash" size={14} /> Reset Library &amp; Data</button>
        </div>
      </section>
      <div className="settings-shortcuts">
        <span><kbd>Space</kbd> Play / Pause</span>
        <span><kbd>⌘K / /</kbd> Search</span>
        <span><kbd>Shift + ← / →</kbd> Previous / Next</span>
      </div>
      <p className="settings-system-copy">macOS media controls are connected; end-to-end verification is pending. This development build uses locally installed FFmpeg libraries.</p>
    </article>
  </section>;
}
