import type { PlaybackState, Track } from "../types/music";
import { time } from "../utils/format";
import { Icon } from "./Icon";

interface LyricsPanelProps {
  isOpen: boolean;
  onClose: () => void;
  hasTrack: boolean;
  currentTrack: Track | undefined;
  playback: PlaybackState | null;
  artwork: string | null;
}

export function LyricsPanel({ isOpen, onClose, hasTrack, currentTrack, playback, artwork }: LyricsPanelProps) {
  if (!isOpen) return null;
  return <>
    <button className="panel-backdrop is-visible" onClick={onClose} aria-label="Close Lyrics panel" />
    <aside className="right-panel is-open" aria-label="Lyrics panel">
      <div className="lyrics-header">
        <div className="panel-heading"><h2>Lyrics</h2><button className="icon-button subtle panel-close" onClick={onClose} aria-label="Close Lyrics panel"><Icon name="close" size={17} /></button></div>
        {hasTrack ? (
          <div className="lyrics-track-summary">
            <div className="mini-art">{artwork ? <img src={artwork} alt="" /> : <Icon name="disc" size={18} />}</div>
            <div><strong>{currentTrack?.title ?? playback?.title}</strong><span>{currentTrack?.artist || "Artist unavailable"}</span></div>
          </div>
        ) : <p className="lyrics-no-track">Choose a track to view its lyrics.</p>}
        <div className="lyrics-modes" aria-label="Lyrics modes unavailable">
          <button disabled title="Lyrics are not supported yet">Synced</button><button disabled title="Lyrics are not supported yet">Karaoke</button><button disabled title="Lyrics are not supported yet">Static</button><button disabled title="Lyrics are not supported yet">Instr.</button>
        </div>
      </div>
      <div className="lyrics-panel-content" aria-live="polite">
        <div className="lyrics-empty">
          <span className="lyrics-empty-icon"><Icon name="lyrics" size={25} /></span>
          <h3>{hasTrack ? "Lyrics unavailable" : "Nothing playing"}</h3>
          <p>{hasTrack ? "Lyric data is not available from the playback backend yet." : "Lyrics for the current track will appear here when available."}</p>
          <span className="lyrics-status">{hasTrack ? `Playback · ${time(playback?.position ?? 0)}` : "No track selected"}</span>
        </div>
      </div>
    </aside>
  </>;
}
