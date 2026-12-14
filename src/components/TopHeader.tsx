import type { RefObject } from "react";
import { Icon } from "./Icon";

interface TopHeaderProps {
  searchInput: RefObject<HTMLInputElement | null>;
  query: string;
  setQuery: (query: string) => void;
  showLyricsPanel: boolean;
  onToggleLyrics: () => void;
  mobileMenuOpen: boolean;
  onOpenMenu: () => void;
}

export function TopHeader({ searchInput, query, setQuery, showLyricsPanel, onToggleLyrics, mobileMenuOpen, onOpenMenu }: TopHeaderProps) {
  return (
    <header className="topbar">
      <button className="mobile-menu-button icon-button" onClick={onOpenMenu} aria-label="Open library menu" aria-expanded={mobileMenuOpen}><Icon name="menu" size={19} /></button>
      <div className="search-box">
        <Icon name="search" size={17} />
        <input ref={searchInput} type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search songs, albums, artists…" aria-label="Search music library" />
        {query ? <button className="search-clear" onClick={() => setQuery("")} aria-label="Clear search"><Icon name="close" size={15} /></button> : <kbd className="search-shortcut">⌘K</kbd>}
      </div>
      <button className={`queue-toggle ${showLyricsPanel ? "selected" : ""}`} onClick={onToggleLyrics} aria-label="Toggle Lyrics panel" title="Toggle Lyrics panel" aria-pressed={showLyricsPanel}>
        <Icon name="panel" size={17} />
      </button>
    </header>
  );
}
