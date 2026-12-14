import type { Dispatch, SetStateAction } from "react";
import type { AppView, PlaybackState, QueueItem, Track } from "../types/music";
import { time } from "../utils/format";
import { Icon } from "./Icon";

interface BottomPlayerProps {
  playback: PlaybackState | null;
  hasTrack: boolean;
  currentTrack: Track | undefined;
  artwork: string | null;
  position: number;
  setPosition: (position: number) => void;
  editing: boolean;
  setEditing: (editing: boolean) => void;
  busy: boolean;
  queue: QueueItem[];
  queueOpen: boolean;
  setQueueOpen: Dispatch<SetStateAction<boolean>>;
  favorites: number[];
  favorite: (track: Track) => Promise<void>;
  command: (name: string, args?: Record<string, number | boolean>) => Promise<void>;
  queueAction: (name: string, args: Record<string, number>) => Promise<void>;
  seek: () => Promise<void>;
  setActiveView: (view: AppView) => void;
}

export function BottomPlayer({ playback, hasTrack, currentTrack, artwork, position, setPosition, editing, setEditing, busy, queue, queueOpen, setQueueOpen, favorites, favorite, command, queueAction, seek, setActiveView }: BottomPlayerProps) {
  return (
    <footer className="player-bar" aria-label="Persistent playback controls">
      <div className="player-progress">
        <input type="range" aria-label="Seek position" min="0" max={playback?.duration || 0} step="0.1" value={Math.min(position, playback?.duration || 0)} disabled={!hasTrack || !playback?.duration || busy} style={{ background: `linear-gradient(to right, var(--accent) ${playback?.duration ? Math.min(position / playback.duration * 100, 100) : 0}%, var(--progress-track) 0)` }} onChange={(event) => { setEditing(true); setPosition(Number(event.target.value)); }} />
      </div>
      {queueOpen && <div className="queue-popover" aria-label="Playback queue">
        <div className="queue-popover-heading"><div><strong>Playback queue</strong><span>{queue.length} tracks</span></div><button className="icon-button subtle" onClick={() => setQueueOpen(false)} aria-label="Close queue"><Icon name="close" size={16} /></button></div>
        <div className="queue-popover-list">
          {queue.length === 0 ? <p className="sidebar-empty">Your queue is empty. Add tracks from your library.</p> : queue.map((item) => (
            <div className={`queue-row ${item.current ? "current-row" : ""}`} key={item.id}>
              <button className="queue-row-play" disabled={!item.available || busy} onClick={() => { setQueueOpen(false); void command("play_queue", { itemId: item.id }); }} aria-label={`Play ${item.title}`}>
                <span className="mini-art"><Icon name="disc" size={15} /></span><span className="queue-row-text"><strong>{item.title}</strong><small>{item.artist || "Unknown artist"}{item.current ? " · Current" : ""}</small></span>
              </button>
              <button className="row-action" disabled={busy || (item.current && playback?.status !== "stopped")} onClick={() => void queueAction("remove_queue", { itemId: item.id })} aria-label={`Remove ${item.title} from queue`}><Icon name="close" size={15} /></button>
            </div>
          ))}
        </div>
        <button className="queue-popover-footer" onClick={() => { setActiveView("queue"); setQueueOpen(false); }}>Open full queue</button>
      </div>}
      <div className="player-main">
        <div className="player-track">
          <div className="player-art">{artwork ? <img src={artwork} alt="" /> : <Icon name="disc" size={21} />}</div>
          <div className="player-track-meta"><strong>{currentTrack?.title ?? playback?.title ?? "No track selected"}</strong><span>{currentTrack?.artist || (hasTrack ? playback?.status : "Import music to begin")}</span></div>
          {currentTrack && <button className={`row-action favorite-action ${favorites.includes(currentTrack.id) ? "is-favorite" : ""}`} onClick={() => void favorite(currentTrack)} aria-label="Toggle favorite"><Icon name="heart" size={16} /></button>}
        </div>
        <div className="player-controls">
          <div className="transport">
            <button className="transport-button reference-control" disabled title="Shuffle is not supported yet" aria-label="Shuffle unavailable"><Icon name="shuffle" size={16} /></button>
            <button className="transport-button" onClick={() => void command("queue_step", { forward: false })} disabled={busy || !queue.length} aria-label="Previous track"><Icon name="back" size={18} /></button>
            <button className="main-play" onClick={() => void command(playback?.status === "playing" ? "pause" : "play")} disabled={!hasTrack || busy} aria-label={playback?.status === "playing" ? "Pause" : "Play"}><Icon name={playback?.status === "playing" ? "pause" : "play"} size={18} /></button>
            <button className="transport-button" onClick={() => void command("queue_step", { forward: true })} disabled={busy || !queue.length} aria-label="Next track"><Icon name="forward" size={18} /></button>
            <button className="transport-button reference-control" disabled title="Repeat is not supported yet" aria-label="Repeat unavailable"><Icon name="repeat" size={16} /></button>
            <button className="transport-button stop-button" onClick={() => void command("stop")} disabled={!hasTrack || busy} aria-label="Stop playback"><Icon name="stop" size={15} /></button>
          </div>
          <div className="player-time"><span>{time(editing ? position : playback?.position ?? 0)}</span><span>/</span><span>{time(playback?.duration ?? 0)}</span>{editing && <button onClick={() => void seek()} disabled={busy}>Apply seek</button>}</div>
        </div>
        <button className={`queue-footer-button ${queueOpen ? "selected" : ""}`} onClick={() => setQueueOpen((open) => !open)} aria-label="Open playback queue" aria-expanded={queueOpen}><Icon name="queue" size={17} /><span>Queue</span></button>
      </div>
    </footer>
  );
}
