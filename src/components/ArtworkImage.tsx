import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import type { Track } from "../types/music";
import { Icon } from "./Icon";

export function ArtworkImage({ track, className, onError }: { track: Track | undefined; className: string; onError: (message: string) => void }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [image, setImage] = useState<string | null>(null);

  useEffect(() => {
    setImage(null);
    if (!track?.hasArtwork || !ref.current) return;
    let active = true;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      invoke<string | null>("track_artwork", { trackId: track.id })
        .then((result) => { if (active) setImage(result); })
        .catch((reason) => { if (active) onError(`Could not load artwork: ${String(reason)}`); });
    });
    observer.observe(ref.current);
    return () => { active = false; observer.disconnect(); };
  }, [track, onError]);

  return <span ref={ref} className={className}>{image ? <img src={image} alt="" /> : <Icon name="disc" size={className.includes("mini-art") ? 17 : 38} />}</span>;
}
