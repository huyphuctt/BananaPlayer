import type { Track } from "../types/music";
import { Icon } from "./Icon";

interface AllSongsProps {
  visibleTracks: Track[];
  busy: boolean;
  onPlayTrack: (track: Track) => void;
}

export function AllSongs({ visibleTracks, busy, onPlayTrack }: AllSongsProps) {
  return <>
    <section className="recent-section"><h2>Recently Played</h2><p>Listening history is not available yet.</p></section>
    <div className="library-section-heading"><h1>All Songs ({visibleTracks.length})</h1><button className="secondary-button" disabled={busy || !visibleTracks.some((track) => track.available)} onClick={() => {
      const track = visibleTracks.find((item) => item.available);
      if (track) onPlayTrack(track);
    }}><Icon name="play" size={13} /> Play All</button></div>
  </>;
}
