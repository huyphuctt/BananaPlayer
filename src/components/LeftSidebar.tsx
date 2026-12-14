import type { Dispatch, FormEvent, SetStateAction } from "react";
import type { AppView, Playlist } from "../types/music";
import { Icon } from "./Icon";

interface LeftSidebarProps {
  mobileMenuOpen: boolean;
  setMobileMenuOpen: (open: boolean) => void;
  activeView: AppView;
  setActiveView: (view: AppView) => void;
  setSelectedAlbum: (album: string | null) => void;
  setSelectedArtist: (artist: string | null) => void;
  favorites: number[];
  queueLength: number;
  playlists: Playlist[];
  playlistId: number | null;
  openPlaylist: (id: number) => void;
  showCreatePlaylist: boolean;
  setShowCreatePlaylist: Dispatch<SetStateAction<boolean>>;
  playlistName: string;
  setPlaylistName: (name: string) => void;
  createPlaylist: (event: FormEvent) => Promise<void>;
  busy: boolean;
  importFolder: () => Promise<void>;
}

export function LeftSidebar({ mobileMenuOpen, setMobileMenuOpen, activeView, setActiveView, setSelectedAlbum, setSelectedArtist, favorites, queueLength, playlists, playlistId, openPlaylist, showCreatePlaylist, setShowCreatePlaylist, playlistName, setPlaylistName, createPlaylist, busy, importFolder }: LeftSidebarProps) {
  return <>
    {mobileMenuOpen && <button className="sidebar-backdrop" onClick={() => setMobileMenuOpen(false)} aria-label="Close navigation" />}
    <aside className={`sidebar ${mobileMenuOpen ? "mobile-open" : ""}`} aria-label="Music navigation" onClick={(event) => {
      const target = event.target as HTMLElement;
      if (!target.closest(".new-playlist-link") && target.closest("nav button, .playlist-links button, .sidebar-bottom button, .brand")) setMobileMenuOpen(false);
    }}>
      <button className="brand" onClick={() => setActiveView("library")} aria-label="Banana Player home">
        <span className="brand-mark"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M17.5 4.5C17.5 11.4 11.9 17 5 17C4.2 17 3.5 16.9 3 16.8C5.4 19.3 8.8 20.5 12.4 20C17.9 19.2 21.6 13.7 20.5 8.1C20.1 6.2 19 4.9 17.5 4.5Z" fill="currentColor" /><path d="M8.5 7.5V12.5M11.5 5.5V13.5M14.5 8.5V11.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg></span>
        <span className="brand-name">Banana Player</span>
      </button>
      <button className="mobile-sidebar-close icon-button" onClick={() => setMobileMenuOpen(false)} aria-label="Close navigation"><Icon name="close" /></button>
      <p className="sidebar-label">My Music</p>
      <nav className="side-nav">
        <button className={activeView === "library" ? "active" : ""} onClick={() => setActiveView("library")} aria-label="All songs">
          <Icon name="music" /><span>All songs</span>
        </button>
        <button className={activeView === "now-playing" ? "active" : ""} onClick={() => setActiveView("now-playing")} aria-label="Now Playing">
          <Icon name="volume" /><span>Now Playing</span>
        </button>
        <button className={activeView === "favorites" ? "active" : ""} onClick={() => setActiveView("favorites")} aria-label="Liked songs">
          <Icon name="heart" /><span>Liked Songs</span><span className="nav-count">{favorites.length}</span>
        </button>
        <button className={activeView === "albums" ? "active" : ""} onClick={() => { setSelectedAlbum(null); setActiveView("albums"); }} aria-label="Albums">
          <Icon name="disc" /><span>Albums</span>
        </button>
        <button className={activeView === "artists" ? "active" : ""} onClick={() => { setSelectedArtist(null); setActiveView("artists"); }} aria-label="Artists">
          <Icon name="artist" /><span>Artists</span>
        </button>
        <button disabled title="Listening history is not available yet" aria-label="Recent unavailable">
          <Icon name="clock" /><span>Recent</span>
        </button>
        <button className={activeView === "queue" ? "active" : ""} onClick={() => setActiveView("queue")} aria-label="Queue">
          <Icon name="queue" /><span>Queue</span><span className="nav-count">{queueLength}</span>
        </button>
      </nav>
      <div className="playlist-nav">
        <div className="section-label-row">
          <p className="sidebar-label">Playlists</p>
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
          <button className="new-playlist-link" onClick={() => setShowCreatePlaylist(true)}><Icon name="plus" size={15} /><span>New Playlist</span></button>
        </div>
      </div>
      <div className="sidebar-bottom">
        <button className="import-button" onClick={() => void importFolder()} disabled={busy}>
          <Icon name="folder" size={17} /><span>{busy ? "Working…" : "Import Music"}</span>
        </button>
        <button className={`import-button ${activeView === "settings" ? "active" : ""}`} onClick={() => setActiveView("settings")} aria-label="Settings">
          <Icon name="settings" size={17} /><span>Settings &amp; Audio</span>
        </button>
      </div>
    </aside>
  </>;
}
