import type { PlaybackState, Track } from "../types/music";
import { time } from "../utils/format";
import { ArtworkImage } from "./ArtworkImage";
import { Icon } from "./Icon";

interface DiscoveryViewProps {
  featuredTrack: Track | undefined;
  featuredTracks: Track[];
  visibleTracks: Track[];
  playback: PlaybackState | null;
  isPlayingFeatured: boolean;
  favorites: number[];
  busy: boolean;
  onError: (message: string) => void;
  onOpenAlbum: (track: Track) => void;
  onPlayFeatured: (track: Track) => void;
  onPlayTrack: (track: Track) => void;
  favorite: (track: Track) => Promise<void>;
  command: (name: string, args?: Record<string, number | boolean>) => Promise<void>;
  queueAction: (name: string, args: Record<string, number>) => Promise<void>;
  importFolder: () => Promise<void>;
}

export function DiscoveryView({ featuredTrack, featuredTracks, visibleTracks, playback, isPlayingFeatured, favorites, busy, onError, onOpenAlbum, onPlayFeatured, onPlayTrack, favorite, command, queueAction, importFolder }: DiscoveryViewProps) {
  return <>
    <section className="featured-section" aria-labelledby="featured-heading">
      <div className="featured-heading">
        <div><p>Featured Release</p><h1 id="featured-heading">Now Playing &amp; Recommendations</h1></div>
        <button className="primary-button" disabled={busy || !featuredTracks.some((track) => track.available)} onClick={() => {
          if (isPlayingFeatured) { void command("pause"); return; }
          const track = featuredTracks.find((item) => item.available);
          if (track) onPlayFeatured(track);
        }}><Icon name={isPlayingFeatured ? "pause" : "play"} size={15} /> {isPlayingFeatured ? "Pause Album" : "Play Album"}</button>
      </div>
      {featuredTrack ? <div className="featured-card">
        <div className="featured-album">
          <button className="featured-art-button" onClick={() => onOpenAlbum(featuredTrack)} aria-label={`Open ${featuredTrack.album || "album"}`}>
            <ArtworkImage track={featuredTracks.find((track) => track.hasArtwork)} className="featured-art" onError={onError} />
          </button>
          <strong>{featuredTrack.album || "Unknown album"}</strong>
          <span>{featuredTrack.artist || "Unknown artist"}{featuredTrack.genre ? ` · ${featuredTrack.genre}` : ""}</span>
        </div>
        <div className="featured-tracks">
          {featuredTracks.map((track, index) => <div className={`featured-row ${track.id === playback?.trackId ? "current-row" : ""}`} key={track.id} onDoubleClick={(event) => {
            if (!busy && track.available && event.target instanceof Element && !event.target.closest("button")) onPlayFeatured(track);
          }}>
            <button className="row-index row-play" onClick={() => onPlayFeatured(track)} disabled={busy || !track.available} aria-label={`Play ${track.title}`}><span>{index + 1}</span><Icon name="play" size={14} /></button>
            <button className={`row-action favorite-action ${favorites.includes(track.id) ? "is-favorite" : ""}`} onClick={() => void favorite(track)} disabled={busy} aria-label={`${favorites.includes(track.id) ? "Remove" : "Add"} ${track.title} ${favorites.includes(track.id) ? "from" : "to"} favorites`}><Icon name="heart" size={15} /></button>
            <div className="featured-track-name"><strong>{track.title}</strong><span>{track.artist || "Unknown artist"}{!track.available ? " · Missing file" : ""}</span></div>
            <span className="track-duration">{time(track.duration)}</span>
            <button className="row-action" onClick={() => void queueAction("enqueue", { trackId: track.id })} disabled={busy || !track.available} aria-label={`Add ${track.title} to queue`}><Icon name="plus" size={16} /></button>
          </div>)}
        </div>
      </div> : <div className="featured-empty"><Icon name="disc" size={36} /><div><strong>Your music starts here</strong><p>Import a music folder to see a featured release from your library.</p><button className="primary-button" onClick={() => void importFolder()} disabled={busy}><Icon name="folder" size={16} /> Import music</button></div></div>}
    </section>
    <section className="recent-section"><h2>Recently Played</h2><p>Listening history is not available yet.</p></section>
    <div className="library-section-heading"><h2>All Songs ({visibleTracks.length})</h2><button className="secondary-button" disabled={busy || !visibleTracks.some((track) => track.available)} onClick={() => {
      const track = visibleTracks.find((item) => item.available);
      if (track) onPlayTrack(track);
    }}><Icon name="play" size={13} /> Play All</button></div>
  </>;
}
