import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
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
  startIndex?: number;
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
  removeLibraryTrack: (track: Track) => Promise<void>;
}

export function TrackTable({ listedTracks, startIndex = 0, playback, activeView, playlistId, favorites, busy, onError, playTrack, favorite, editPlaylist, queueAction, removeLibraryTrack }: TrackTableProps) {
  const [menu, setMenu] = useState<{ track: Track; entryId: number | null; x: number; y: number } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);

  useLayoutEffect(() => {
    const element = menuRef.current;
    if (!element || !menu) return;
    const bounds = element.getBoundingClientRect();
    element.style.left = `${Math.max(8, Math.min(menu.x, window.innerWidth - bounds.width - 8))}px`;
    element.style.top = `${Math.max(8, Math.min(menu.y, window.innerHeight - bounds.height - 8))}px`;
    element.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    function dismiss(event: Event) {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return;
      setMenu(null);
    }
    window.addEventListener("pointerdown", dismiss);
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    return () => {
      window.removeEventListener("pointerdown", dismiss);
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
    };
  }, [menu]);

  function run(action: () => void) {
    setMenu(null);
    menuButtonRef.current?.focus();
    action();
  }

  return <><div className="track-table">
    <div className="table-heading"><span>#</span><span>Title</span><span className="album-column">Album</span><span>Duration</span><span /></div>
    {listedTracks.map(({ track, entryId }, index) => (
      <div className={`track-row ${track.id === playback?.trackId ? "current-row" : ""}`} key={entryId ?? track.id} onContextMenu={(event) => {
        event.preventDefault();
        menuButtonRef.current = event.currentTarget.querySelector<HTMLButtonElement>(".song-menu-button");
        setMenu({ track, entryId, x: event.clientX, y: event.clientY });
      }} onDoubleClick={(event) => {
        if (!busy && track.available && event.target instanceof Element && !event.target.closest("button")) playTrack(track, entryId);
      }}>
        <button className="row-index row-play" onClick={() => playTrack(track, entryId)} disabled={busy || !track.available} aria-label={`Play ${track.title}`}>
          {track.id === playback?.trackId && playback?.status === "playing" ? <Icon name="volume" size={15} /> : <><span>{String(startIndex + index + 1).padStart(2, "0")}</span><Icon name="play" size={15} /></>}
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
            ? <button className="row-action song-extra-action" onClick={() => void editPlaylist("remove_playlist_track", { entryId })} disabled={busy} aria-label={`Remove ${track.title} from playlist`}><Icon name="trash" size={15} /></button>
            : <button className="row-action song-extra-action" onClick={() => void queueAction("enqueue", { trackId: track.id })} disabled={busy || !track.available} aria-label={`Add ${track.title} to queue`}><Icon name="plus" size={16} /></button>}
          {activeView !== "playlist" && playlistId !== null && <button className="row-action song-extra-action" onClick={() => void editPlaylist("add_to_playlist", { trackId: track.id })} disabled={busy} aria-label={`Add ${track.title} to playlist`}><Icon name="list" size={15} /></button>}
          <button className="row-action song-menu-button" aria-label={`More options for ${track.title}`} aria-haspopup="menu" aria-expanded={menu?.track.id === track.id && menu.entryId === entryId} onClick={(event) => {
            const bounds = event.currentTarget.getBoundingClientRect();
            menuButtonRef.current = event.currentTarget;
            setMenu({ track, entryId, x: bounds.right, y: bounds.bottom });
          }}><Icon name="more" size={16} /></button>
        </div>
      </div>
    ))}
  </div>
  {menu && createPortal(<div ref={menuRef} className="song-context-menu" role="menu" aria-label={`Options for ${menu.track.title}`} style={{ left: menu.x, top: menu.y }} onKeyDown={(event) => {
    if (event.key === "Escape") { event.preventDefault(); setMenu(null); menuButtonRef.current?.focus(); }
    if (event.key === "Tab") { setMenu(null); }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      buttons[(index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
    }
  }}>
    <button role="menuitem" disabled={busy || !menu.track.available} onClick={() => run(() => playTrack(menu.track, menu.entryId))}>Play now</button>
    <button role="menuitem" disabled={busy || !menu.track.available} onClick={() => run(() => void queueAction("enqueue_next", { trackId: menu.track.id }))}>Play next</button>
    <button role="menuitem" disabled={busy || !menu.track.available} onClick={() => run(() => void queueAction("enqueue", { trackId: menu.track.id }))}>Add to queue</button>
    <button role="menuitem" disabled={busy} onClick={() => run(() => void favorite(menu.track))}>{favorites.includes(menu.track.id) ? "Remove from favorites" : "Add to favorites"}</button>
    {playlistId !== null && <button role="menuitem" disabled={busy} onClick={() => run(() => void editPlaylist("add_to_playlist", { trackId: menu.track.id }))}>Add to current playlist</button>}
    {activeView === "playlist" && menu.entryId !== null && <button role="menuitem" disabled={busy} onClick={() => run(() => void editPlaylist("remove_playlist_track", { entryId: menu.entryId! }))}>Remove from playlist</button>}
    <button role="menuitem" disabled={busy} onClick={() => run(() => void removeLibraryTrack(menu.track))}>Remove from library</button>
  </div>, document.querySelector(".app-shell") ?? document.body)}
  </>;
}
