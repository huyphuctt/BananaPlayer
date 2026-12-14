import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useMemo, useRef, useState } from "react";

interface PlaybackState {
  status: "playing" | "paused" | "stopped";
  title: string | null;
  trackId: number | null;
  position: number;
  duration: number;
  error: string | null;
  bitPerfectRequested: boolean;
  outputMode: "stopped" | "shared" | "fallback" | "exclusive_unverified";
  outputDetail: string | null;
}

interface Track {
  id: number;
  title: string;
  artist: string;
  album: string;
  genre: string;
  duration: number;
  available: boolean;
  hasArtwork: boolean;
}

interface ScanResult {
  imported: number;
  missing: number;
  errors: string[];
}

interface QueueItem {
  id: number;
  trackId: number;
  title: string;
  artist: string;
  available: boolean;
  current: boolean;
}

interface Playlist { id: number; name: string }

type AppView = "library" | "now-playing" | "favorites" | "queue" | "playlist" | "settings" | "albums" | "artists";
type CollectionKind = "all_songs" | "playlist" | "album" | "artist" | "genre" | "favorites";
interface PlaybackRequest { trackIds: number[]; selectedIndex: number; kind: CollectionKind }

function Icon({ name, size = 18 }: { name: string; size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {name === "music" && <><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></>}
      {name === "heart" && <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8l1.1 1.1L12 21l7.8-7.5 1.1-1.1a5.5 5.5 0 0 0-.1-7.8Z" />}
      {name === "list" && <><path d="M8 6h13M8 12h13M8 18h13" /><path d="M3 6h.01M3 12h.01M3 18h.01" /></>}
      {name === "plus" && <><path d="M12 5v14M5 12h14" /></>}
      {name === "search" && <><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></>}
      {name === "folder" && <><path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" /></>}
      {name === "play" && <path d="m8 5 12 7-12 7z" fill="currentColor" stroke="none" />}
      {name === "pause" && <><path d="M8 5h3v14H8zM15 5h3v14h-3z" fill="currentColor" stroke="none" /></>}
      {name === "back" && <><path d="M5 5v14" /><path d="m19 5-10 7 10 7z" fill="currentColor" stroke="none" /></>}
      {name === "forward" && <><path d="M19 5v14" /><path d="m5 5 10 7-10 7z" fill="currentColor" stroke="none" /></>}
      {name === "stop" && <rect x="6" y="6" width="12" height="12" rx="1" fill="currentColor" stroke="none" />}
      {name === "close" && <><path d="m18 6-12 12M6 6l12 12" /></>}
      {name === "trash" && <><path d="M3 6h18M8 6V4h8v2m3 0-1 14H6L5 6" /><path d="M10 11v5m4-5v5" /></>}
      {name === "queue" && <><path d="M4 6h12M4 10h12M4 14h8M4 18h8" /><path d="m17 15 4 3-4 3z" fill="currentColor" stroke="none" /></>}
      {name === "volume" && <><path d="M11 5 6 9H3v6h3l5 4z" /><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" /></>}
      {name === "disc" && <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="2" /><path d="M12 3v7" /></>}
      {name === "lyrics" && <><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /><path d="M3 8h3M3 12h3" /></>}
      {name === "settings" && <><circle cx="12" cy="12" r="3" /><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.7a8 8 0 0 1-1.6.9l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.6-.9l-1.7.7-1.4-2.4 1.4-1.1a7 7 0 0 1 0-1.9l-1.4-1.1 1.4-2.4 1.7.7a8 8 0 0 1 1.6-.9l.3-1.8h2.8l.3 1.8a8 8 0 0 1 1.6.9l1.7-.7 1.4 2.4-1.4 1.1a7 7 0 0 1 0 1.8Z" /></>}
    </svg>
  );
}

function time(seconds: number): string {
  const total = Math.floor(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

export default function App() {
  const [playback, setPlayback] = useState<PlaybackState | null>(null);
  const [position, setPosition] = useState(0);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<"title" | "artist" | "album">("title");
  const [genre, setGenre] = useState("");
  const [artwork, setArtwork] = useState<string | null>(null);
  const [scanMessage, setScanMessage] = useState<string | null>(null);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [favorites, setFavorites] = useState<number[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [playlistId, setPlaylistId] = useState<number | null>(null);
  const [playlistEntries, setPlaylistEntries] = useState<[number, number][]>([]);
  const [playlistName, setPlaylistName] = useState("");
  const [activeView, setActiveView] = useState<AppView>("library");
  const [selectedAlbum, setSelectedAlbum] = useState<string | null>(null);
  const [selectedArtist, setSelectedArtist] = useState<string | null>(null);
  const [pendingPlayback, setPendingPlayback] = useState<PlaybackRequest | null>(null);
  const [showCreatePlaylist, setShowCreatePlaylist] = useState(false);
  const [showLyricsPanel, setShowLyricsPanel] = useState(() => window.innerWidth > 1120);
  const [queueOpen, setQueueOpen] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);

  async function refreshLibrary() {
    setTracks(await invoke<Track[]>("library_tracks"));
  }

  useEffect(() => {
    let active = true;
    const cleanup: (() => void)[] = [];
    async function connect() {
      try {
        const unlisten = await listen<PlaybackState>("playback-progress", (event) => {
          if (active) setPlayback(event.payload);
        });
        if (!active) {
          unlisten();
          return;
        }
        cleanup.push(unlisten);
        const unlistenQueue = await listen<QueueItem[]>("queue-changed", (event) => {
          if (active) setQueue(event.payload);
        });
        if (!active) { unlistenQueue(); return; }
        cleanup.push(unlistenQueue);
        const unlistenError = await listen<string>("player-error", (event) => {
          if (active) setError(event.payload);
        });
        if (!active) { unlistenError(); return; }
        cleanup.push(unlistenError);
        const state = await invoke<PlaybackState>("playback_state");
        if (active) setPlayback(state);
        const library = await invoke<Track[]>("library_tracks");
        if (active) setTracks(library);
        const [queueItems, savedFavorites, savedPlaylists] = await Promise.all([
          invoke<QueueItem[]>("queue"), invoke<number[]>("favorites"), invoke<Playlist[]>("playlists"),
        ]);
        if (active) { setQueue(queueItems); setFavorites(savedFavorites); setPlaylists(savedPlaylists); }
      } catch (reason) {
        if (active) setError(`Could not connect to the application: ${String(reason)}`);
      }
    }
    void connect();
    return () => {
      active = false;
      cleanup.forEach((unlisten) => unlisten());
    };
  }, []);

  useEffect(() => {
    if (!editing && playback) setPosition(playback.position);
  }, [editing, playback]);

  useEffect(() => {
    let active = true;
    setPlaylistEntries([]);
    if (playlistId !== null) {
      invoke<[number, number][]>("playlist_tracks", { playlistId })
        .then((entries) => { if (active) setPlaylistEntries(entries); })
        .catch((reason) => { if (active) setError(String(reason)); });
    }
    return () => { active = false; };
  }, [playlistId]);

  useEffect(() => {
    let active = true;
    setArtwork(null);
    if (playback?.trackId != null && tracks.some((track) => track.id === playback.trackId && track.hasArtwork)) {
      invoke<string | null>("track_artwork", { trackId: playback.trackId })
        .then((image) => { if (active) setArtwork(image); })
        .catch((reason) => { if (active) setError(`Could not load artwork: ${String(reason)}`); });
    }
    return () => { active = false; };
  }, [playback?.trackId, tracks]);

  async function command(name: string, args?: Record<string, number | boolean>) {
    setBusy(true);
    setError(null);
    try {
      setPlayback(await invoke<PlaybackState>(name, args));
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  }

  async function queueAction(name: string, args: Record<string, number>) {
    setBusy(true); setError(null);
    try { await invoke(name, args); } catch (reason) { setError(String(reason)); } finally { setBusy(false); }
  }

  async function favorite(track: Track) {
    setBusy(true); setError(null);
    try { setFavorites(await invoke<number[]>("set_favorite", { trackId: track.id, favorite: !favorites.includes(track.id) })); }
    catch (reason) { setError(String(reason)); } finally { setBusy(false); }
  }

  async function createPlaylist(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true); setError(null);
    try { setPlaylists(await invoke<Playlist[]>("create_playlist", { name: playlistName })); setPlaylistName(""); setShowCreatePlaylist(false); }
    catch (reason) { setError(String(reason)); } finally { setBusy(false); }
  }

  async function editPlaylist(name: string, args: Record<string, number>) {
    if (playlistId === null) return;
    setBusy(true); setError(null);
    try { setPlaylistEntries(await invoke<[number, number][]>(name, { playlistId, ...args })); }
    catch (reason) { setError(String(reason)); } finally { setBusy(false); }
  }

  async function deletePlaylist() {
    if (playlistId === null) return;
    setBusy(true); setError(null);
    try { setPlaylists(await invoke<Playlist[]>("delete_playlist", { playlistId })); setPlaylistId(null); setPlaylistEntries([]); setActiveView("library"); }
    catch (reason) { setError(String(reason)); } finally { setBusy(false); }
  }

  function openPlaylist(id: number) {
    setPlaylistId(id);
    setActiveView("playlist");
  }

  async function importFolder() {
    setBusy(true);
    setError(null);
    setScanMessage(null);
    try {
      const result = await invoke<ScanResult | null>("import_folder");
      if (result) {
        await refreshLibrary();
        setScanMessage(`${result.imported} tracks scanned; ${result.missing} missing.`);
        if (result.errors.length) setError(`Some files could not be scanned:\n${result.errors.join("\n")}`);
      }
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  }

  async function startCollection(request: PlaybackRequest, replace: boolean) {
    setPendingPlayback(null);
    setBusy(true);
    setError(null);
    try {
      const state = await invoke<PlaybackState>("play_library_track", { ...request, replace });
      setPlayback(state);
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  }

  function playTrack(track: Track, entryId: number | null) {
    let trackIds: number[];
    let selectedIndex: number;
    let kind: CollectionKind;
    if (activeView === "playlist") {
      kind = "playlist";
      trackIds = playlistEntries.map(([, id]) => id);
      selectedIndex = playlistEntries.findIndex(([id]) => id === entryId);
    } else {
      let collection: Track[];
      if (activeView === "albums" && selectedAlbum !== null) {
        kind = "album";
        collection = orderedTracks.filter((item) => JSON.stringify([item.album, item.artist]) === selectedAlbum);
      } else if (activeView === "artists" && selectedArtist !== null) {
        kind = "artist";
        collection = orderedTracks.filter((item) => item.artist === selectedArtist);
      } else if (activeView === "library" && genre) {
        kind = "genre";
        collection = orderedTracks.filter((item) => item.genre === genre);
      } else {
        kind = activeView === "favorites" ? "favorites" : "all_songs";
        collection = visibleTracks;
      }
      trackIds = collection.map((item) => item.id);
      selectedIndex = trackIds.indexOf(track.id);
    }
    if (selectedIndex < 0) {
      setError("Selected track is no longer in this collection.");
      return;
    }
    const request = { trackIds, selectedIndex, kind };
    if (queue.length) setPendingPlayback(request);
    else void startCollection(request, false);
  }

  const orderedTracks = useMemo(() => [...tracks]
    .sort((a, b) => a[sort].localeCompare(b[sort]) || a.title.localeCompare(b.title) || a.id - b.id), [tracks, sort]);
  const visibleTracks = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return orderedTracks.filter((track) =>
      (activeView !== "favorites" || favorites.includes(track.id)) &&
      (activeView !== "albums" || selectedAlbum === JSON.stringify([track.album, track.artist])) &&
      (activeView !== "artists" || selectedArtist === track.artist) &&
      (!genre || track.genre === genre) && [track.title, track.artist, track.album, track.genre]
        .some((value) => value.toLocaleLowerCase().includes(needle)));
  }, [orderedTracks, query, genre, favorites, activeView, selectedAlbum, selectedArtist]);
  const genres = useMemo(() => [...new Set(tracks.map((track) => track.genre).filter(Boolean))].sort(), [tracks]);
  const albums = useMemo(() => [...new Map(orderedTracks.map((track) => [
    JSON.stringify([track.album, track.artist]), { name: track.album, artist: track.artist },
  ])).entries()].sort((a, b) => a[1].name.localeCompare(b[1].name) || a[1].artist.localeCompare(b[1].artist)), [orderedTracks]);
  const artists = useMemo(() => [...new Set(orderedTracks.map((track) => track.artist))].sort((a, b) => a.localeCompare(b)), [orderedTracks]);

  async function seek() {
    await command("seek", { positionSeconds: position });
    setEditing(false);
  }

  async function setBitPerfect(enabled: boolean) {
    setBusy(true);
    setError(null);
    try {
      setPlayback(await invoke<PlaybackState>("set_bit_perfect", { enabled }));
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  }

  const hasTrack = Boolean(playback?.title);
  const currentTrack = tracks.find((track) => track.id === playback?.trackId);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target;
      if (busy || event.repeat || event.metaKey || event.ctrlKey || event.altKey || (target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(target.tagName)))) return;
      if (event.code === "Space" && hasTrack) { event.preventDefault(); void command(playback?.status === "playing" ? "pause" : "play"); }
      if (event.code === "ArrowRight" && event.shiftKey) { event.preventDefault(); void command("queue_step", { forward: true }); }
      if (event.code === "ArrowLeft" && event.shiftKey) { event.preventDefault(); void command("queue_step", { forward: false }); }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  useEffect(() => {
    function focusSearch(event: KeyboardEvent) {
      const target = event.target;
      const typing = target instanceof HTMLElement &&
        (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchInput.current?.focus();
      } else if (event.key === "/" && !typing && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        searchInput.current?.focus();
      } else if (event.key === "Escape" && document.activeElement === searchInput.current) {
        searchInput.current?.blur();
      }
    }
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, []);

  const listedTracks = activeView === "playlist"
    ? playlistEntries.flatMap(([entryId, trackId]) => {
        const track = tracks.find((item) => item.id === trackId);
        if (!track) return [];
        const needle = query.trim().toLocaleLowerCase();
        const matches = (!genre || track.genre === genre) &&
          [track.title, track.artist, track.album, track.genre].some((value) => value.toLocaleLowerCase().includes(needle));
        return matches ? [{ track, entryId }] : [];
      })
    : visibleTracks.map((track) => ({ track, entryId: null }));
  const pageTitle = activeView === "favorites"
    ? "Liked songs"
    : activeView === "playlist"
      ? playlists.find((playlist) => playlist.id === playlistId)?.name ?? "Playlist"
      : activeView === "queue"
        ? "Playback queue"
        : activeView === "now-playing"
          ? "Now Playing"
          : activeView === "settings"
            ? "Settings"
            : activeView === "albums"
              ? selectedAlbum === null ? "Albums" : albums.find(([key]) => key === selectedAlbum)?.[1].name || "Unknown album"
              : activeView === "artists"
                ? selectedArtist === null ? "Artists" : selectedArtist || "Unknown artist"
            : "Your library";
  const browsingGroups = (activeView === "albums" && selectedAlbum === null) ||
    (activeView === "artists" && selectedArtist === null);

  return (
    <div className="app-shell">
      {pendingPlayback && (
        <div className="dialog-backdrop">
          <div className="queue-dialog" role="dialog" aria-modal="true" aria-labelledby="queue-dialog-title" aria-describedby="queue-dialog-description" onKeyDown={(event) => {
            if (event.key === "Escape") setPendingPlayback(null);
            if (event.key === "Tab") {
              const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
              const index = buttons.findIndex((button) => button === document.activeElement);
              if (buttons.length && (event.shiftKey ? index <= 0 : index === buttons.length - 1)) {
                event.preventDefault();
                buttons[event.shiftKey ? buttons.length - 1 : 0].focus();
              }
            }
          }}>
            <h2 id="queue-dialog-title">Update playback queue</h2>
            <p id="queue-dialog-description">Add this collection after the existing queue, or replace the queue? Playback starts at the selected track.</p>
            <div className="queue-dialog-actions">
              <button className="secondary-button" onClick={() => setPendingPlayback(null)} autoFocus>Cancel</button>
              <button className="secondary-button" onClick={() => void startCollection(pendingPlayback, false)}>Append</button>
              <button className="primary-button" onClick={() => void startCollection(pendingPlayback, true)}>Replace</button>
            </div>
          </div>
        </div>
      )}
      <div className="app-window">
        <div className={`workspace ${showLyricsPanel ? "has-panel" : "panel-hidden"}`}>
          <aside className="sidebar" aria-label="Music navigation">
            <button className="brand" onClick={() => setActiveView("library")} aria-label="Banana Player home">
              <span className="brand-mark"><Icon name="music" size={20} /></span>
              <span className="brand-name">Banana Player</span>
            </button>
            <p className="sidebar-label">YOUR MUSIC</p>
            <nav className="side-nav">
              <button className={activeView === "library" ? "active" : ""} onClick={() => setActiveView("library")} aria-label="All songs">
                <Icon name="music" /><span>All songs</span><span className="nav-count">{tracks.length}</span>
              </button>
              <button className={activeView === "now-playing" ? "active" : ""} onClick={() => setActiveView("now-playing")} aria-label="Now Playing">
                <Icon name="volume" /><span>Now Playing</span>
              </button>
              <button className={activeView === "favorites" ? "active" : ""} onClick={() => setActiveView("favorites")} aria-label="Liked songs">
                <Icon name="heart" /><span>Liked songs</span><span className="nav-count">{favorites.length}</span>
              </button>
              <button className={activeView === "albums" ? "active" : ""} onClick={() => { setSelectedAlbum(null); setActiveView("albums"); }} aria-label="Albums">
                <Icon name="disc" /><span>Albums</span><span className="nav-count">{albums.length}</span>
              </button>
              <button className={activeView === "artists" ? "active" : ""} onClick={() => { setSelectedArtist(null); setActiveView("artists"); }} aria-label="Artists">
                <Icon name="music" /><span>Artists</span><span className="nav-count">{artists.length}</span>
              </button>
              <button className={activeView === "queue" ? "active" : ""} onClick={() => setActiveView("queue")} aria-label="Queue">
                <Icon name="queue" /><span>Queue</span><span className="nav-count">{queue.length}</span>
              </button>
            </nav>
            <div className="playlist-nav">
              <div className="section-label-row">
                <p className="sidebar-label">PLAYLISTS</p>
                <button className="icon-button subtle" onClick={() => setShowCreatePlaylist((visible) => !visible)} aria-label="Create playlist" title="Create playlist">
                  <Icon name={showCreatePlaylist ? "close" : "plus"} size={16} />
                </button>
              </div>
              {showCreatePlaylist && (
                <form className="playlist-create" onSubmit={(event) => { void createPlaylist(event); }}>
                  <input autoFocus value={playlistName} onChange={(event) => setPlaylistName(event.target.value)} maxLength={200} placeholder="Playlist name" aria-label="Playlist name" />
                  <button className="icon-button accent-icon" type="submit" disabled={busy || !playlistName.trim()} aria-label="Save playlist"><Icon name="plus" size={16} /></button>
                </form>
              )}
              <div className="playlist-links">
                {playlists.map((playlist) => (
                  <button key={playlist.id} className={activeView === "playlist" && playlistId === playlist.id ? "active" : ""} onClick={() => openPlaylist(playlist.id)} aria-label={playlist.name} title={playlist.name}>
                    <Icon name="list" size={16} /><span>{playlist.name}</span>
                  </button>
                ))}
                {playlists.length === 0 && <p className="sidebar-empty">Your playlists will appear here.</p>}
              </div>
            </div>
            <div className="sidebar-bottom">
              <button className={`import-button ${activeView === "settings" ? "active" : ""}`} onClick={() => setActiveView("settings")} aria-label="Settings">
                <Icon name="settings" size={17} /><span>Settings</span>
              </button>
              <button className="import-button" onClick={() => void importFolder()} disabled={busy}>
                <Icon name="folder" size={17} /><span>{busy ? "Working…" : "Import music"}</span>
              </button>
              <p className="shortcut-hint">Space · Play / pause<br />⇧ ← / → · Previous / next</p>
            </div>
          </aside>

          <div className="main-column">
            <header className="topbar">
              <div className="search-box">
                <Icon name="search" size={17} />
                <input ref={searchInput} type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search songs, albums, artists…" aria-label="Search music library" />
                {query && <button className="search-clear" onClick={() => setQuery("")} aria-label="Clear search"><Icon name="close" size={15} /></button>}
              </div>
              <button className={`queue-toggle ${showLyricsPanel ? "selected" : ""}`} onClick={() => setShowLyricsPanel((visible) => !visible)} aria-label="Toggle Lyrics panel" title="Toggle Lyrics panel" aria-pressed={showLyricsPanel}>
                <Icon name="lyrics" size={17} /><span>Lyrics</span>
              </button>
            </header>

            <main className="main-scroll">
              <div className="page-heading">
                <div>
                  <p className="eyebrow">{activeView === "favorites" || activeView === "albums" || activeView === "artists" ? "YOUR COLLECTION" : activeView === "playlist" ? "PLAYLIST" : activeView === "queue" || activeView === "now-playing" ? "NOW PLAYING" : activeView === "settings" ? "PREFERENCES" : "MUSIC LIBRARY"}</p>
                  <h1>{pageTitle}</h1>
                  <p className="page-subtitle">{activeView === "queue" ? "Manage what plays next." : activeView === "now-playing" ? "Your current track and playback controls." : activeView === "settings" ? "Configure playback output and view app shortcuts." : activeView === "playlist" ? `${playlistEntries.length} tracks in this playlist` : activeView === "favorites" ? "The tracks you’ve saved." : "Your music, ready when you are."}</p>
                </div>
                {(activeView === "library" || activeView === "favorites") && (
                  <button className="primary-button import-top" onClick={() => void importFolder()} disabled={busy}>
                    <Icon name="plus" size={17} /> Import music
                  </button>
                )}
                {activeView === "playlist" && playlistId !== null && (
                  <button className="secondary-button" onClick={() => void deletePlaylist()} disabled={busy}><Icon name="trash" size={16} /> Delete playlist</button>
                )}
                {activeView === "albums" && selectedAlbum !== null && <button className="secondary-button" onClick={() => setSelectedAlbum(null)}>All albums</button>}
                {activeView === "artists" && selectedArtist !== null && <button className="secondary-button" onClick={() => setSelectedArtist(null)}>All artists</button>}
              </div>

              {error && <p className="notice error-notice" role="alert">{error || playback?.error}</p>}
              {!error && playback?.error && <p className="notice error-notice" role="alert">{playback.error}</p>}
              {scanMessage && <p className="notice success-notice" role="status">{scanMessage}</p>}

              {(activeView === "library" || activeView === "favorites" || activeView === "playlist" || ((activeView === "albums" || activeView === "artists") && !browsingGroups)) && (
                <div className="library-toolbar">
                  <p className="result-count">{activeView === "playlist" ? listedTracks.length : visibleTracks.length} tracks</p>
                  <div className="filter-controls">
                    <label>
                      <span className="sr-only">Filter by genre</span>
                      <select value={genre} onChange={(event) => setGenre(event.target.value)} aria-label="Filter by genre">
                        <option value="">All genres</option>
                        {genres.map((value) => <option key={value} value={value}>{value}</option>)}
                      </select>
                    </label>
                    {activeView !== "playlist" && <label>
                      <span className="sr-only">Sort tracks</span>
                      <select value={sort} onChange={(event) => setSort(event.target.value as "title" | "artist" | "album")} aria-label="Sort tracks">
                        <option value="title">Title</option><option value="artist">Artist</option><option value="album">Album</option>
                      </select>
                    </label>}
                  </div>
                </div>
              )}

              {browsingGroups ? (
                <div className="collection-grid">
                  {activeView === "albums" ? albums.map(([key, album]) => (
                    <button className="collection-card" key={key} onClick={() => { setSelectedAlbum(key); setGenre(""); setQuery(""); }}>
                      <span className="collection-art"><Icon name="disc" size={35} /></span>
                      <strong>{album.name || "Unknown album"}</strong><span>{album.artist || "Unknown artist"}</span>
                    </button>
                  )) : artists.map((artist) => (
                    <button className="collection-card" key={artist} onClick={() => { setSelectedArtist(artist); setGenre(""); setQuery(""); }}>
                      <span className="collection-art artist-art"><Icon name="music" size={35} /></span>
                      <strong>{artist || "Unknown artist"}</strong><span>{tracks.filter((track) => track.artist === artist).length} tracks</span>
                    </button>
                  ))}
                  {tracks.length === 0 && <p className="sidebar-empty">Import music to browse your collection.</p>}
                </div>
              ) : activeView === "queue" ? (
                queue.length === 0 ? <div className="empty-state"><Icon name="queue" size={28} /><h2>Your queue is empty</h2><p>Add songs from your library to play them next.</p><button className="primary-button" onClick={() => setActiveView("library")}>Browse library</button></div> :
                  <div className="track-table queue-table">
                    <div className="table-heading"><span>#</span><span>Title</span><span>Availability</span><span /></div>
                    {queue.map((item, index) => (
                      <div className={`track-row ${item.current ? "current-row" : ""}`} key={item.id}>
                        <span className="row-index">{item.current ? <Icon name={playback?.status === "playing" ? "volume" : "play"} size={15} /> : String(index + 1).padStart(2, "0")}</span>
                        <div className="row-title"><div className="mini-art"><Icon name="disc" size={17} /></div><div><strong>{item.title}</strong><span>{item.artist || "Unknown artist"}{item.current ? " · Playing" : ""}</span></div></div>
                        <span className={`availability ${item.available ? "" : "missing"}`}>{item.available ? "Available" : "Missing"}</span>
                        <div className="row-actions">
                          <button className="row-action" disabled={busy || !item.available} onClick={() => void command("play_queue", { itemId: item.id })} aria-label={`Play ${item.title}`}><Icon name="play" size={15} /></button>
                          <button className="row-action" disabled={busy || (item.current && playback?.status !== "stopped")} onClick={() => void queueAction("remove_queue", { itemId: item.id })} aria-label={`Remove ${item.title} from queue`}><Icon name="trash" size={15} /></button>
                        </div>
                      </div>
                    ))}
                  </div>
              ) : activeView === "now-playing" ? (
                currentTrack || hasTrack ? (
                  <section className="now-playing-view" aria-label="Now Playing">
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
                      <button className="transport-button" onClick={() => void command("queue_step", { forward: false })} disabled={busy || !queue.length} aria-label="Previous track"><Icon name="back" size={20} /></button>
                      <button className="main-play large-play" onClick={() => void command(playback?.status === "playing" ? "pause" : "play")} disabled={!hasTrack || busy} aria-label={playback?.status === "playing" ? "Pause" : "Play"}><Icon name={playback?.status === "playing" ? "pause" : "play"} size={21} /></button>
                      <button className="transport-button" onClick={() => void command("queue_step", { forward: true })} disabled={busy || !queue.length} aria-label="Next track"><Icon name="forward" size={20} /></button>
                      <button className="transport-button" onClick={() => void command("stop")} disabled={!hasTrack || busy} aria-label="Stop playback"><Icon name="stop" size={17} /></button>
                    </div>
                    <button className="now-playing-queue-link" onClick={() => setActiveView("queue")}><Icon name="queue" size={17} /> View playback queue <span>{queue.length}</span></button>
                  </section>
                ) : <div className="empty-state"><Icon name="volume" size={30} /><h2>Nothing playing right now</h2><p>Choose a track from your library to see it here.</p><button className="primary-button" onClick={() => setActiveView("library")}>Browse library</button></div>
              ) : activeView === "settings" ? (
                <section className="settings-view" aria-label="Application settings">
                  <article className="settings-card">
                    <div className="settings-card-heading"><span className="settings-icon"><Icon name="volume" size={19} /></span><div><h2>Audio output</h2><p>Choose the preferred playback path.</p></div></div>
                    <label className="settings-toggle"><input type="checkbox" checked={playback?.bitPerfectRequested ?? false} disabled={busy || !playback || playback.status !== "stopped"} onChange={(event) => void setBitPerfect(event.target.checked)} /><span><strong>Prefer bit-perfect playback</strong><small>Best effort; exclusive access may interrupt other apps. Change this while playback is stopped.</small></span></label>
                    <div className="settings-status"><span>Current output mode</span><strong>{playback?.outputMode.replaceAll("_", " ") ?? "Connecting"}</strong></div>
                    {playback?.outputDetail && <p className="settings-detail">{playback.outputDetail}</p>}
                    {playback?.outputMode === "exclusive_unverified" && <p className="settings-detail">Exclusive output is active, but hardware bit-perfect output is not verified.</p>}
                  </article>
                  <article className="settings-card">
                    <div className="settings-card-heading"><span className="settings-icon"><Icon name="lyrics" size={19} /></span><div><h2>Lyrics</h2><p>Lyrics are not provided by the playback backend yet.</p></div></div>
                    <p className="settings-copy">The Lyrics panel is available as an interface placeholder. Loading, importing, syncing, and saving lyric data are not supported yet.</p>
                    <button className="secondary-button" onClick={() => setShowLyricsPanel(true)}>Open Lyrics panel</button>
                  </article>
                  <article className="settings-card">
                    <div className="settings-card-heading"><span className="settings-icon"><Icon name="settings" size={19} /></span><div><h2>Keyboard shortcuts</h2><p>Available throughout the player.</p></div></div>
                    <div className="shortcut-row"><span>Play or pause</span><kbd>Space</kbd></div>
                    <div className="shortcut-row"><span>Previous track</span><kbd>Shift + ←</kbd></div>
                    <div className="shortcut-row"><span>Next track</span><kbd>Shift + →</kbd></div>
                  </article>
                  <article className="settings-card">
                    <div className="settings-card-heading"><span className="settings-icon"><Icon name="music" size={19} /></span><div><h2>System integration</h2><p>macOS media controls are connected; end-to-end verification is pending.</p></div></div>
                    <p className="settings-copy">This development build uses locally installed FFmpeg libraries. Bundled FFmpeg distribution is not implemented yet.</p>
                  </article>
                </section>
              ) : listedTracks.length === 0 ? (
                <div className="empty-state"><Icon name={activeView === "favorites" ? "heart" : "music"} size={28} /><h2>{activeView === "playlist" ? "This playlist is empty" : activeView === "favorites" ? "No liked songs yet" : tracks.length ? "No tracks match" : "Your library is waiting"}</h2><p>{activeView === "playlist" ? "Add tracks from All songs." : activeView === "favorites" ? "Tap the heart on a track to save it here." : tracks.length ? "Try changing your search or filters." : "Import a music folder to get started."}</p>{!tracks.length && <button className="primary-button" onClick={() => void importFolder()} disabled={busy}><Icon name="folder" size={16} /> Import folder</button>}</div>
              ) : (
                <div className="track-table">
                  <div className="table-heading"><span>#</span><span>Title</span><span className="album-column">Album</span><span>Duration</span><span /></div>
                  {listedTracks.map(({ track, entryId }, index) => (
                    <div className={`track-row ${track.id === playback?.trackId ? "current-row" : ""}`} key={entryId ?? track.id}>
                      <button className="row-index row-play" onClick={() => playTrack(track, entryId)} disabled={busy || !track.available} aria-label={`Play ${track.title}`}>
                        {track.id === playback?.trackId && playback?.status === "playing" ? <Icon name="volume" size={15} /> : <><span>{String(index + 1).padStart(2, "0")}</span><Icon name="play" size={15} /></>}
                      </button>
                      <div className="row-title">
                        <div className="mini-art"><Icon name="disc" size={17} /></div>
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
                </div>
              )}
            </main>
          </div>

          {showLyricsPanel && <button className="panel-backdrop is-visible" onClick={() => setShowLyricsPanel(false)} aria-label="Close Lyrics panel" />}
          {showLyricsPanel && <aside className="right-panel is-open" aria-label="Lyrics panel">
            <div className="lyrics-header">
              <div className="panel-heading"><div><p className="eyebrow">SYNCHRONIZED LYRICS</p><h2>Lyrics</h2></div><button className="icon-button subtle panel-close" onClick={() => setShowLyricsPanel(false)} aria-label="Close Lyrics panel"><Icon name="close" size={17} /></button></div>
              {hasTrack ? (
                <div className="lyrics-track-summary">
                  <div className="mini-art">{artwork ? <img src={artwork} alt="" /> : <Icon name="disc" size={18} />}</div>
                  <div><strong>{currentTrack?.title ?? playback?.title}</strong><span>{currentTrack?.artist || "Artist unavailable"}</span></div>
                </div>
              ) : <p className="lyrics-no-track">Choose a track to view its lyrics.</p>}
            </div>
            <div className="lyrics-panel-content" aria-live="polite">
              <div className="lyrics-empty">
                <span className="lyrics-empty-icon"><Icon name="lyrics" size={25} /></span>
                <h3>{hasTrack ? "Lyrics unavailable" : "Nothing playing"}</h3>
                <p>{hasTrack ? "Lyric data is not available from the playback backend yet." : "Lyrics for the current track will appear here when available."}</p>
                <span className="lyrics-status">{hasTrack ? `Playback · ${time(playback?.position ?? 0)}` : "No track selected"}</span>
              </div>
            </div>
          </aside>}
        </div>

        <footer className="player-bar" aria-label="Persistent playback controls">
          <div className="player-progress">
            <input type="range" aria-label="Seek position" min="0" max={playback?.duration || 0} step="0.1" value={Math.min(position, playback?.duration || 0)} disabled={!hasTrack || !playback?.duration || busy} onChange={(event) => { setEditing(true); setPosition(Number(event.target.value)); }} />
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
                <button className="transport-button" onClick={() => void command("queue_step", { forward: false })} disabled={busy || !queue.length} aria-label="Previous track"><Icon name="back" size={18} /></button>
                <button className="main-play" onClick={() => void command(playback?.status === "playing" ? "pause" : "play")} disabled={!hasTrack || busy} aria-label={playback?.status === "playing" ? "Pause" : "Play"}><Icon name={playback?.status === "playing" ? "pause" : "play"} size={18} /></button>
                <button className="transport-button" onClick={() => void command("queue_step", { forward: true })} disabled={busy || !queue.length} aria-label="Next track"><Icon name="forward" size={18} /></button>
                <button className="transport-button stop-button" onClick={() => void command("stop")} disabled={!hasTrack || busy} aria-label="Stop playback"><Icon name="stop" size={15} /></button>
              </div>
              <div className="player-time"><span>{time(editing ? position : playback?.position ?? 0)}</span><span>/</span><span>{time(playback?.duration ?? 0)}</span>{editing && <button onClick={() => void seek()} disabled={busy}>Apply seek</button>}</div>
            </div>
            <button className={`queue-footer-button ${queueOpen ? "selected" : ""}`} onClick={() => setQueueOpen((open) => !open)} aria-label="Open playback queue" aria-expanded={queueOpen}><Icon name="queue" size={17} /><span>Queue</span></button>
          </div>
        </footer>
      </div>
    </div>
  );
}
