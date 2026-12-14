export interface PlaybackState {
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

export interface Track {
  id: number;
  title: string;
  artist: string;
  album: string;
  genre: string;
  duration: number;
  available: boolean;
  hasArtwork: boolean;
}

export interface ScanResult {
  imported: number;
  missing: number;
  errors: string[];
}

export interface QueueItem {
  id: number;
  trackId: number;
  title: string;
  artist: string;
  available: boolean;
  current: boolean;
}

export interface Playlist { id: number; name: string }

export type AppView = "library" | "now-playing" | "favorites" | "queue" | "playlist" | "settings" | "albums" | "artists";
export type CollectionKind = "all_songs" | "playlist" | "album" | "artist" | "genre" | "favorites";
export interface PlaybackRequest { trackIds: number[]; selectedIndex: number; kind: CollectionKind }
