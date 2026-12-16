import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArtworkImage } from "./components/ArtworkImage";
import { BottomPlayer } from "./components/BottomPlayer";
import { AllSongs } from "./components/AllSongs";
import { Icon } from "./components/Icon";
import { LeftSidebar } from "./components/LeftSidebar";
import { CollectionGrid, TrackTable } from "./components/LibraryViews";
import { LyricsPanel } from "./components/LyricsPanel";
import { NowPlayingView, SettingsView } from "./components/MainViews";
import { TopHeader } from "./components/TopHeader";
import { useAudioPlayer } from "./hooks/useAudioPlayer";
import type { AppView, CollectionKind, PlaybackRequest, PlaybackState, Playlist, ScanResult, Track } from "./types/music";

const SONGS_PER_PAGE = 50;

export default function App() {
  const { playback, setPlayback, error, setError, tracks, setTracks, artwork, queue, favorites, setFavorites, playlists, setPlaylists } = useAudioPlayer();
  const [position, setPosition] = useState(0);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<"title" | "artist" | "album">("title");
  const [songPage, setSongPage] = useState(0);
  const [genre, setGenre] = useState("");
  const [scanMessage, setScanMessage] = useState<string | null>(null);
  const [playlistId, setPlaylistId] = useState<number | null>(null);
  const [playlistEntries, setPlaylistEntries] = useState<[number, number][]>([]);
  const [playlistName, setPlaylistName] = useState("");
  const [activeView, setActiveView] = useState<AppView>("library");
  const [selectedAlbum, setSelectedAlbum] = useState<string | null>(null);
  const [selectedArtist, setSelectedArtist] = useState<string | null>(null);
  const [showCreatePlaylist, setShowCreatePlaylist] = useState(false);
  const [showLyricsPanel, setShowLyricsPanel] = useState(() => window.innerWidth > 1120);
  const [queueOpen, setQueueOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const searchInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("banana-player-theme");
      if (saved === "dark" || saved === "light") setTheme(saved);
    } catch (reason) {
      setError(`Could not load appearance setting: ${String(reason)}`);
    }
  }, [setError]);

  function changeTheme(next: "light" | "dark") {
    try {
      window.localStorage.setItem("banana-player-theme", next);
      setTheme(next);
    } catch (reason) {
      setError(`Could not save appearance setting: ${String(reason)}`);
    }
  }

  useEffect(() => {
    if (!mobileMenuOpen) return;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setMobileMenuOpen(false);
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [mobileMenuOpen]);

  async function refreshLibrary() {
    setTracks(await invoke<Track[]>("library_tracks"));
  }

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

  async function startCollection(request: PlaybackRequest) {
    setBusy(true);
    setError(null);
    try {
      const state = await invoke<PlaybackState>("play_library_track", { ...request, replace: true });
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
    void startCollection({ trackIds, selectedIndex, kind });
  }

  async function removeLibraryTrack(track: Track) {
    setBusy(true); setError(null);
    try {
      const result = await invoke<{ tracks: Track[]; favorites: number[]; playlistEntries: [number, number][]; playback: PlaybackState }>("remove_library_track", { trackId: track.id, playlistId });
      setTracks(result.tracks);
      setFavorites(result.favorites);
      setPlaylistEntries(result.playlistEntries);
      setPlayback(result.playback);
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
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
  useEffect(() => { setSongPage(0); }, [query, genre, sort]);
  const songPageCount = Math.max(1, Math.ceil(visibleTracks.length / SONGS_PER_PAGE));
  const currentSongPage = Math.min(songPage, songPageCount - 1);
  useEffect(() => {
    if (activeView === "library") setSongPage((page) => Math.min(page, songPageCount - 1));
  }, [activeView, songPageCount]);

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
    : (activeView === "library"
      ? visibleTracks.slice(currentSongPage * SONGS_PER_PAGE, (currentSongPage + 1) * SONGS_PER_PAGE)
      : visibleTracks).map((track) => ({ track, entryId: null }));
  const pageTitle = activeView === "favorites"
    ? "Liked songs"
    : activeView === "playlist"
      ? playlists.find((playlist) => playlist.id === playlistId)?.name ?? "Playlist"
      : activeView === "queue"
        ? "Playback queue"
        : activeView === "now-playing"
          ? "Now Playing"
          : activeView === "settings"
            ? "Settings & Audio"
            : activeView === "albums"
              ? selectedAlbum === null ? "Albums" : albums.find(([key]) => key === selectedAlbum)?.[1].name || "Unknown album"
              : activeView === "artists"
                ? selectedArtist === null ? "Artists" : selectedArtist || "Unknown artist"
            : "Your library";
  const browsingGroups = (activeView === "albums" && selectedAlbum === null) ||
    (activeView === "artists" && selectedArtist === null);

  return (
    <div className={`app-shell ${theme === "dark" ? "theme-dark" : ""}`}>
      <div className="app-window">
        <div className={`workspace ${showLyricsPanel ? "has-panel" : "panel-hidden"}`}>
          <LeftSidebar mobileMenuOpen={mobileMenuOpen} setMobileMenuOpen={setMobileMenuOpen} activeView={activeView} setActiveView={setActiveView} setSelectedAlbum={setSelectedAlbum} setSelectedArtist={setSelectedArtist} favorites={favorites} queueLength={queue.length} playlists={playlists} playlistId={playlistId} openPlaylist={openPlaylist} showCreatePlaylist={showCreatePlaylist} setShowCreatePlaylist={setShowCreatePlaylist} playlistName={playlistName} setPlaylistName={setPlaylistName} createPlaylist={createPlaylist} busy={busy} importFolder={importFolder} />

          <div className="main-column">
            <TopHeader searchInput={searchInput} query={query} setQuery={setQuery} showLyricsPanel={showLyricsPanel} onToggleLyrics={() => setShowLyricsPanel((visible) => !visible)} mobileMenuOpen={mobileMenuOpen} onOpenMenu={() => setMobileMenuOpen(true)} />

            <main className="main-scroll">
              {activeView === "albums" && selectedAlbum !== null && <button type="button" className="collection-back" onClick={() => setSelectedAlbum(null)}><Icon name="arrow-left" size={15} /> Back to Albums</button>}
              {activeView === "artists" && selectedArtist !== null && <button type="button" className="collection-back" onClick={() => setSelectedArtist(null)}><Icon name="arrow-left" size={15} /> Back to Artists</button>}
              {activeView !== "library" && <div className={`page-heading ${activeView === "settings" ? "settings-heading" : ""}`}>
                <div>
                  <p className="eyebrow">{activeView === "favorites" || activeView === "albums" || activeView === "artists" ? "YOUR COLLECTION" : activeView === "playlist" ? "PLAYLIST" : activeView === "queue" || activeView === "now-playing" ? "NOW PLAYING" : activeView === "settings" ? "Preferences" : "MUSIC LIBRARY"}</p>
                  <h1>{pageTitle}</h1>
                  {activeView !== "settings" && <p className="page-subtitle">{activeView === "queue" ? "Manage what plays next." : activeView === "now-playing" ? "Your current track and playback controls." : activeView === "playlist" ? `${playlistEntries.length} tracks in this playlist` : activeView === "favorites" ? "The tracks you’ve saved." : "Your music, ready when you are."}</p>}
                </div>
                {activeView === "favorites" && (
                  <button className="primary-button import-top" onClick={() => void importFolder()} disabled={busy}>
                    <Icon name="plus" size={17} /> Import music
                  </button>
                )}
                {activeView === "playlist" && playlistId !== null && (
                  <button className="secondary-button" onClick={() => void deletePlaylist()} disabled={busy}><Icon name="trash" size={16} /> Delete playlist</button>
                )}
              </div>}

              {error && <p className="notice error-notice" role="alert">{error || playback?.error}</p>}
              {!error && playback?.error && <p className="notice error-notice" role="alert">{playback.error}</p>}
              {scanMessage && <p className="notice success-notice" role="status">{scanMessage}</p>}

              {activeView === "library" && <AllSongs visibleTracks={visibleTracks} busy={busy} onPlayTrack={(track) => playTrack(track, null)} />}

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
                <CollectionGrid activeView={activeView} albums={albums} artists={artists} tracks={tracks} orderedTracks={orderedTracks} onSelectAlbum={(key) => { setSelectedAlbum(key); setGenre(""); setQuery(""); }} onSelectArtist={(artist) => { setSelectedArtist(artist); setGenre(""); setQuery(""); }} onError={setError} />
              ) : activeView === "queue" ? (
                queue.length === 0 ? <div className="empty-state"><Icon name="queue" size={28} /><h2>Your queue is empty</h2><p>Add songs from your library to play them next.</p><button className="primary-button" onClick={() => setActiveView("library")}>Browse library</button></div> :
                  <div className="track-table queue-table">
                    <div className="table-heading"><span>#</span><span>Title</span><span>Availability</span><span /></div>
                    {queue.map((item, index) => (
                      <div className={`track-row ${item.current ? "current-row" : ""}`} key={item.id} onDoubleClick={(event) => {
                        if (!busy && item.available && event.target instanceof Element && !event.target.closest("button")) void command("play_queue", { itemId: item.id });
                      }}>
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
                <NowPlayingView currentTrack={currentTrack} hasTrack={hasTrack} playback={playback} artwork={artwork} favorites={favorites} busy={busy} position={position} editing={editing} queueLength={queue.length} setPosition={setPosition} setEditing={setEditing} setActiveView={setActiveView} favorite={favorite} seek={seek} command={command} />
              ) : activeView === "settings" ? (
                <SettingsView playback={playback} busy={busy} setBitPerfect={setBitPerfect} onOpenLyrics={() => setShowLyricsPanel(true)} theme={theme} onThemeChange={changeTheme} trackCount={tracks.length} importFolder={importFolder} />
              ) : listedTracks.length === 0 ? (
                <div className="empty-state"><Icon name={activeView === "favorites" ? "heart" : "music"} size={28} /><h2>{activeView === "playlist" ? "This playlist is empty" : activeView === "favorites" ? "No liked songs yet" : tracks.length ? "No tracks match" : "Your library is waiting"}</h2><p>{activeView === "playlist" ? "Add tracks from All songs." : activeView === "favorites" ? "Tap the heart on a track to save it here." : tracks.length ? "Try changing your search or filters." : "Import a music folder to get started."}</p>{!tracks.length && <button className="primary-button" onClick={() => void importFolder()} disabled={busy}><Icon name="folder" size={16} /> Import folder</button>}</div>
              ) : (
                <TrackTable listedTracks={listedTracks} startIndex={activeView === "library" ? currentSongPage * SONGS_PER_PAGE : 0} playback={playback} activeView={activeView} playlistId={playlistId} favorites={favorites} busy={busy} onError={setError} playTrack={playTrack} favorite={favorite} editPlaylist={editPlaylist} queueAction={queueAction} removeLibraryTrack={removeLibraryTrack} />
              )}
              {activeView === "library" && songPageCount > 1 && <nav className="song-pagination" aria-label="All songs pages">
                <button className="secondary-button" disabled={currentSongPage === 0} onClick={() => setSongPage(currentSongPage - 1)}>Previous</button>
                <span aria-live="polite">Page {currentSongPage + 1} of {songPageCount}</span>
                <button className="secondary-button" disabled={currentSongPage === songPageCount - 1} onClick={() => setSongPage(currentSongPage + 1)}>Next</button>
              </nav>}
              {activeView === "library" && albums.length > 0 && <section className="collection-highlights">
                <h2>Collection Highlights</h2>
                <div className="collection-grid">{albums.map(([key, album]) => <button className="collection-card" key={key} onClick={() => { setSelectedAlbum(key); setGenre(""); setQuery(""); setActiveView("albums"); }}>
                  <ArtworkImage track={orderedTracks.find((track) => JSON.stringify([track.album, track.artist]) === key && track.hasArtwork)} className="collection-art" onError={setError} />
                  <strong>{album.name || "Unknown album"}</strong><span>{album.artist || "Unknown artist"}</span>
                </button>)}</div>
              </section>}
            </main>
          </div>

          <LyricsPanel isOpen={showLyricsPanel} onClose={() => setShowLyricsPanel(false)} hasTrack={hasTrack} currentTrack={currentTrack} playback={playback} artwork={artwork} />
        </div>

        <BottomPlayer playback={playback} hasTrack={hasTrack} currentTrack={currentTrack} artwork={artwork} position={position} setPosition={setPosition} editing={editing} setEditing={setEditing} busy={busy} queue={queue} queueOpen={queueOpen} setQueueOpen={setQueueOpen} favorites={favorites} favorite={favorite} command={command} queueAction={queueAction} seek={seek} setActiveView={setActiveView} />
      </div>
    </div>
  );
}
