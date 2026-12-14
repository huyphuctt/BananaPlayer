import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";
import type { PlaybackState, Playlist, QueueItem, Track } from "../types/music";

export function useAudioPlayer() {
  const [playback, setPlayback] = useState<PlaybackState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [artwork, setArtwork] = useState<string | null>(null);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [favorites, setFavorites] = useState<number[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);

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
    let active = true;
    setArtwork(null);
    if (playback?.trackId != null && tracks.some((track) => track.id === playback.trackId && track.hasArtwork)) {
      invoke<string | null>("track_artwork", { trackId: playback.trackId })
        .then((image) => { if (active) setArtwork(image); })
        .catch((reason) => { if (active) setError(`Could not load artwork: ${String(reason)}`); });
    }
    return () => { active = false; };
  }, [playback?.trackId, tracks]);

  return { playback, setPlayback, error, setError, tracks, setTracks, artwork, queue, favorites, setFavorites, playlists, setPlaylists };
}
