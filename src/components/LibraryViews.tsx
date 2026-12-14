import type { AppView, PlaybackState, Track } from "../types/music";
import { time } from "../utils/format";
import { ArtworkImage } from "./ArtworkImage";
import { Icon } from "./Icon";

type AlbumEntry = [string, { name: string; artist: string }];

interface CollectionGridProps {
  activeView: AppView;
  albums: AlbumEntry[];
  artists: string[];
  tracks: Track[];
  orderedTracks: Track[];
  onSelectAlbum: (key: string) => void;
  onSelectArtist: (artist: string) => void;
  onError: (message: string) => void;
}

export function CollectionGrid({ activeView, albums, artists, tracks, orderedTracks, onSelectAlbum, onSelectArtist, onError }: CollectionGridProps) {
  return <div className="collection-grid">
    {activeView === "albums" ? albums.map(([key, album]) => (
      <button className="collection-card" key={key} onClick={() => onSelectAlbum(key)}>
        <ArtworkImage track={orderedTracks.find((track) => JSON.stringify([track.album, track.artist]) === key && track.hasArtwork)} className="collection-art" onError={onError} />
        <strong>{album.name || "Unknown album"}</strong><span>{album.artist || "Unknown artist"}</span>
      </button>
    )) : artists.map((artist) => (
      <button className="collection-card" key={artist} onClick={() => onSelectArtist(artist)}>
        <span className="collection-art artist-art"><Icon name="music" size={35} /></span>
        <strong>{artist || "Unknown artist"}</strong><span>{tracks.filter((track) => track.artist === artist).length} tracks</span>
      </button>
    ))}
    {tracks.length === 0 && <p className="sidebar-empty">Import music to browse your collection.</p>}
  </div>;
}

interface TrackTableProps {
  listedTracks: { track: Track; entryId: number | null }[];
  playback: PlaybackState | null;
  activeView: AppView;
  playlistId: number | null;
  favorites: number[];
  busy: boolean;
  onError: (message: string) => void;
  playTrack: (track: Track, entryId: number | null) => void;
  favorite: (track: Track) => Promise<void>;
  editPlaylist: (name: string, args: Record<string, number>) => Promise<void>;
  queueAction: (name: string, args: Record<string, number>) => Promise<void>;
}

export function TrackTable({ listedTracks, playback, activeView, playlistId, favorites, busy, onError, playTrack, favorite, editPlaylist, queueAction }: TrackTableProps) {
  return <div className="track-table">
    <div className="table-heading"><span>#</span><span>Title</span><span className="album-column">Album</span><span>Duration</span><span /></div>
    {listedTracks.map(({ track, entryId }, index) => (
      <div className={`track-row ${track.id === playback?.trackId ? "current-row" : ""}`} key={entryId ?? track.id} onDoubleClick={(event) => {
        if (!busy && track.available && event.target instanceof Element && !event.target.closest("button")) playTrack(track, entryId);
      }}>
        <button className="row-index row-play" onClick={() => playTrack(track, entryId)} disabled={busy || !track.available} aria-label={`Play ${track.title}`}>
          {track.id === playback?.trackId && playback?.status === "playing" ? <Icon name="volume" size={15} /> : <><span>{String(index + 1).padStart(2, "0")}</span><Icon name="play" size={15} /></>}
        </button>
        <div className="row-title">
          <ArtworkImage track={track} className="mini-art" onError={onError} />
          <div><strong>{track.title}</strong><span>{track.artist || "Unknown artist"}{!track.available ? " · Missing file" : ""}</span></div>
        </div>
        <span className="album-column album-name">{track.album || "Unknown album"}</span>
        <span className="track-duration">{time(track.duration)}</span>
        <div className="row-actions">
          <button className={`row-action favorite-action ${favorites.includes(track.id) ? "is-favorite" : ""}`} onClick={() => void favorite(track)} disabled={busy} aria-label={`${favorites.includes(track.id) ? "Remove" : "Add"} ${track.title} ${favorites.includes(track.id) ? "from" : "to"} favorites`}><Icon name="heart" size={16} /></button>
          {activeView === "playlist" && entryId !== null
            ? <button className="row-action" onClick={() => void editPlaylist("remove_playlist_track", { entryId })} disabled={busy} aria-label={`Remove ${track.title} from playlist`}><Icon name="trash" size={15} /></button>
            : <button className="row-action" onClick={() => void queueAction("enqueue", { trackId: track.id })} disabled={busy || !track.available} aria-label={`Add ${track.title} to queue`}><Icon name="plus" size={16} /></button>}
          {activeView !== "playlist" && playlistId !== null && <button className="row-action" onClick={() => void editPlaylist("add_to_playlist", { trackId: track.id })} disabled={busy} aria-label={`Add ${track.title} to playlist`}><Icon name="list" size={15} /></button>}
        </div>
      </div>
    ))}
  </div>;
}
