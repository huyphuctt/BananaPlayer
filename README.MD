# **Building a macOS Music Player with Tauri, Rust, FFmpeg and React**

I recommend building this as a **native desktop music player** with a React-based interface and a Rust audio engine powered by FFmpeg.

The key idea is to keep audio processing independent of the frontend. React handles the user experience, Rust manages playback and the audio pipeline, and FFmpeg handles decoding different audio formats.

## Current development status

Phase 1 is in progress. The development app can select one local audio file through the Rust backend and provides play, pause, stop, seek, and playback progress via Tauri commands and events. Seeking currently decodes from the beginning of the track and may be slow for long files.

The optional **Prefer bit-perfect playback** setting attempts exclusive output with lossless conversion of decoded 16-bit samples to float. This is a best-effort mode, not a verified bit-perfect guarantee: CoreAudio, the device, or playback underruns can still affect the output.

Phase 2 provides folder import and rescan, metadata and embedded PNG/JPEG artwork, a persistent SQLite library, search, genre filtering, sorting, and playback by track ID. The scanner recognizes FLAC, APE, MP3, WAV, M4A, AAC, AIFF, OGG, and Opus files. Select the same folder again to rescan it and detect missing files; moved files are added as new tracks. Files that cannot be read are reported without removing previously indexed metadata. Symbolic links are not followed. The database is stored as `library.sqlite` in the Tauri per-user application data directory. Library permissions across app sandbox restarts are not yet implemented.

Phase 3 adds a Now Playing screen, a persistent queue, playlists, favorites, a Settings screen for output preferences and keyboard shortcuts, and macOS media controls. The right-side Lyrics panel is a placeholder; lyric data, import, and synchronization are not implemented. The queue is available from the player and its own library view. Queue entries can be played or removed, and playback advances to the next available queued track at the end. The current entry can be removed when playback is stopped. The queue is restored on restart, but playback is not started automatically; select a queue entry to resume. Playlists allow duplicate tracks; select a playlist and use Add beside a library track. Space toggles playback, and Shift + Left/Right selects the previous/next queue item when the keyboard focus is not in a control. macOS system media controls have not yet been verified end-to-end.

The All songs screen displays 50 tracks per page; search, genre filtering, and sorting apply to the full list. Settings offers Green Banana (light) and Ripe Banana (dark) themes; the appearance choice is stored locally. Listening history, shuffle, repeat, equalizer presets, and lyrics modes shown in the reference design are not yet supported.

Double-click a song row or use its play button to play it immediately, replacing the existing queue with its collection. Right-click a song or use its options button for Play now, Play next, queue, favorite, playlist, and library actions. Play next inserts the song immediately after the current queue item, or at the front when no item is current. Removing a song from the library also removes its queue, playlist, and favorite entries and stops it if selected; the audio file is not deleted and can be imported again. In All songs, the selected track and up to the next 20 tracks in the displayed order are queued. Playlist and album playback queues the complete collection, preserving playlist duplicates and order. Artist and genre playback queues up to 1,000 tracks in a contiguous window that includes the selected track. Selecting a genre in All songs uses the genre rule, even when search is active. Album groups use the stored album and artist tags; library collections use the current sort order, while playlists use their saved order. Missing tracks remain visible in the queue and are skipped during navigation.

The current development build links against locally installed FFmpeg libraries. **FFmpeg bundling and clean-Mac distribution are not implemented yet**; do not distribute this build as a self-contained app.

### Run the development app

On macOS, install Node.js, Rust, Xcode Command Line Tools, `pkg-config`, and FFmpeg 9 development libraries (for example, `brew install pkg-config ffmpeg`). Then run:

```sh
npm install
npm run tauri dev
```

Run the frontend build with `npm run build` and native tests with `cargo test --manifest-path src-tauri/Cargo.toml`. The optional audio-device test uses silence and can be run with `cargo test --manifest-path src-tauri/Cargo.toml plays_pauses_seeks_and_stops -- --ignored`.

The frontend groups its views and controls in `src/components`, native player connection in `src/hooks`, shared models in `src/types`, and formatting helpers in `src/utils`.

## **1. Recommended technology stack**

| Layer             | Technology         | Responsibility               |
| ----------------- | ------------------ | ---------------------------- |
| Desktop framework | Tauri 2            | Native macOS application     |
| Frontend          | React + TypeScript | UI and interactions          |
| Styling           | Tailwind CSS       | Layouts           |
| Backend           | Rust               | Application logic            |
| Decoder           | FFmpeg             | Audio format decoding        |
| Audio output      | CPAL               | Native audio device output   |
| Audio processing  | Rust               | Volume, EQ, DSP              |
| Metadata          | lofty              | Audio metadata and tags      |
| Database          | SQLite             | Library, playlists, settings |
| Visualization     | Web Audio / Canvas | Waveform and spectrum        |

**Important architectural decision:** FFmpeg should decode audio into PCM samples. Rust should then send those samples to the audio output engine. Don't send decoded audio through the React frontend.

## **2. System architecture**

**React Frontend**

Library · Playlist · Now Playing · Equalizer · Settings

Tauri IPC / Events

**Rust Application Core**

Playback Manager · Queue · Library · Audio Engine

**FFmpeg Decoder**

MP3 · FLAC · APE · AAC · ALAC · WAV

**Audio Processing**

EQ · Volume · DSP · Resampling

**CPAL Audio Output**

macOS CoreAudio · Audio Device

### **Audio playback pipeline**

1. React requests playback through the Tauri command API using a stable track ID.
2. Rust resolves that ID to the selected audio file and opens it.
3. FFmpeg identifies the codec and decodes the file.
4. Decoded PCM samples are converted to the audio output format.
5. Rust sends samples through a buffered audio pipeline.
6. CPAL outputs audio to the selected macOS device.
7. Rust sends playback events and metadata back to React.

One important detail: use a dedicated decoding thread and a bounded PCM buffer. The real-time audio callback should never perform FFmpeg decoding, disk I/O, or blocking operations.

## **3. Audio engine design**

I would separate the audio engine into independent modules.

| Module          | Responsibility                            |
| --------------- | ----------------------------------------- |
| `decoder`       | FFmpeg initialization and decoding        |
| `audio_output`  | Audio device management through CPAL      |
| `playback`      | Play, pause, stop, seek, next, previous   |
| `audio_buffer`  | PCM buffering between decoder and output  |
| `equalizer`     | Frequency bands and filters               |
| `audio_effects` | ReplayGain, normalization, crossfade      |
| `visualizer`    | Spectrum and waveform data                |
| `metadata`      | Read tags, duration, bitrate, sample rate |
| `playlist`      | Queue and playlist management             |
| `library`       | Scan and index music directories          |

### **Suggested Rust crates**

- `tauri`: Desktop application framework.
- `ffmpeg-next`: Rust bindings for FFmpeg.
- `cpal`: Audio output.
- `lofty`: Metadata reading and writing.
- `rusqlite`: SQLite database.
- `crossbeam-channel`: Communication between audio threads.
- `symphonia`: Optional alternative decoder for supported formats.
- `rubato`: Audio resampling.

I would initially use `ffmpeg-next` for decoding, rather than launching FFmpeg as a separate command-line process. This gives you more control over seeking, decoding, and playback state.

### **Supported audio formats**

**Lossless**

FLAC · ALAC · APE · WAV · AIFF

High-quality audio formats

**Compressed**

MP3 · AAC · OGG · Opus · WMA

Common compressed formats

**High-resolution**

24-bit · 32-bit · 96 kHz · 192 kHz

Subject to source and output device support

Note: format support depends on the FFmpeg build and enabled codecs. High-resolution playback also requires preserving the decoded sample format and configuring the output device appropriately. Don't assume every device supports every bit depth or sample rate.

### **Best-effort bit-perfect playback**

Enable the setting while stopped. For mono or stereo decoded 16-bit audio, the player attempts exclusive access when the current output device already uses the source sample rate and channel count and supports float output. The 16-bit-to-float conversion preserves each sample value without resampling or remixing. Other formats, mismatched device settings, or unavailable exclusive access fall back to shared playback with a reason shown in the player. The player does not change the device sample rate or persist this preference across restarts.

Exclusive access may interrupt other apps and is released when playback stops. Hardware output, system processing, and uninterrupted delivery have not been independently verified, so the player does not claim verified bit-perfect playback. Normal shared playback may resample, remix, or reduce precision.

## **4. Application features**

I suggest organizing the application into these main sections.

[The Mortimiser - Hicks.design](https://images.openai.com/static-rsc-4/zcLZvnbUy3_HFdc2OxOYE5yygrOhUFn6XImNKfF4qAT8eOBGh38VITANVDymp6riuO6gg09p_nV4sLI-VhOYPlEekHBjwkviu6qQXmSLoljw8NU2O_fcGQMQJIWj3PTOCYr_oPOI1uBJrvsINLiK7U8F3BrmnArQNnNVPlnH-FM?purpose=inline)

**Music Library**

Songs, Artists, Albums, Genres, Folders, Recently Added

[Audio Player – Everappz](https://images.openai.com/static-rsc-4/QUn0OnC4QnPUgEW9H1P4DW-FOVULgIAihzRnlMlg9h34ktCqNQ4BFKmqG4Iri92fNEp7OmUruvHl1jEDBUBK6Vo0trRwpuLPOsL_tsMyICCwGkhEPRZS0JtNeZb6e83hH4kBirZVZL_t5k2GLwHRqGLCcPMFKp3nH-F0ptNZzFw?purpose=inline)

**Playlists**

Create playlists, smart playlists, favorites, queue management

[Show Off Your Layout : r/musicbee](https://images.openai.com/static-rsc-4/208-NGXiO3s19DFn7EJeNs-9zcMGLNEtLq8szsz270yHk2-XfGndWYmE9LIcNiqkxuu4_lOsP8brlVW6MvddBXbkjL-9yVJ1yqSwv1CftGkWBOrj0FjIOeHuO7howspbyEbfEdVzfmJ1lSnr8As5m3xYGX013GZkZq_ZrWPVy-s?purpose=inline)

**Now Playing**

Album artwork, progress, lyrics, playback controls

[jetAudio Hi-Res Music Player - Descargar APK para Android | Aptoide](https://images.openai.com/static-rsc-4/6BkrOHTOmY6smShrxtQvCi65dQSWpsKlmbBi88-URYYfDJkK2m1o1F3csuO1lvZMcpGarnFCtHk8ZITOEDymJQWNHVFR3oyV-RKDiU0wFJRENUG8aPvHaCrHublC0wj0FGo4Q6zVLb8cIs0TsgE2f1H6HKD6xr7XJGRqj2yzVMw?purpose=inline)

**Equalizer**

10-band EQ, presets, custom profiles, audio effects

[jetAudio Hi-Res Music Player by Jae Ook Jeong](https://images.openai.com/static-rsc-4/ERdiFFlH1Ho2HRdQeuYUjj4l51PXAXhKgOvD8nCHjx4ph2HP01XfTWU1DC8GinWBhkHOB_m-twUvrScYAUCnUCaC58AtHjrYnmX1D8vLJeNRXU3O3-VnL4pp4uemVPKy5L6ITHLlnh92wMHEgQ7jg2uSjbYVqQl-EQCbfczKiuE?purpose=inline)

**Visualizer**

Spectrum analyzer, waveform, audio-reactive animations

## **5. Suggested project structure**

Keep the frontend and Rust backend separated.

```
lossless-player/
│
├── src/
│   ├── components/
│   │   ├── Sidebar/
│   │   ├── Player/
│   │   ├── AlbumCard/
│   │   ├── Playlist/
│   │   ├── Equalizer/
│   │   └── Visualizer/
│   │
│   ├── pages/
│   │   ├── Library.tsx
│   │   ├── Artists.tsx
│   │   ├── Albums.tsx
│   │   ├── Playlists.tsx
│   │   ├── NowPlaying.tsx
│   │   └── Settings.tsx
│   │
│   ├── hooks/
│   │   ├── usePlayback.ts
│   │   ├── useLibrary.ts
│   │   └── useVisualizer.ts
│   │
│   ├── stores/
│   │   ├── playbackStore.ts
│   │   ├── libraryStore.ts
│   │   └── settingsStore.ts
│   │
│   └── App.tsx
│
├── src-tauri/
│   ├── src/
│   │   ├── main.rs
│   │   ├── commands/
│   │   │   ├── playback.rs
│   │   │   ├── library.rs
│   │   │   └── playlist.rs
│   │   │
│   │   ├── audio/
│   │   │   ├── decoder.rs
│   │   │   ├── output.rs
│   │   │   ├── buffer.rs
│   │   │   ├── equalizer.rs
│   │   │   └── visualizer.rs
│   │   │
│   │   ├── library/
│   │   ├── database/
│   │   └── models/
│   │
│   ├── capabilities/
│   ├── icons/
│   └── tauri.conf.json
│
└── package.json
```

## **6. Frontend and backend communication**

Use Tauri commands for requests and Tauri events for playback updates.

**File and data access boundary:** The frontend must not read or write local files, directories, or SQLite directly, and must not use browser filesystem APIs, raw filesystem paths, or `file://` URLs. All file, library, and database operations go through the Rust backend's Tauri command/event API. For a remote service, use its API or connection instead. The backend owns permissioned filesystem access, scanning, metadata extraction, and persistence; expose stable IDs and the data the UI needs, not local file paths. Serve artwork or other file-backed content through a backend-managed API/resource interface.

Folder selection and import should also be initiated through the backend bridge. The frontend requests the operation and receives a result such as track IDs and metadata; Rust retains and uses any required filesystem permissions.

**Playback synchronization:** Keep Rust's playback engine as the source of truth and maintain a bidirectional sync channel between the UI and backend. The frontend sends controls such as play, pause, and seek through the API; the backend publishes authoritative playback state and progress updates over Tauri events. For a remote backend, use a persistent WebSocket connection for live state updates and send controls through that connection or the service API.

Example frontend:

```
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

// Start playback
await invoke("play_track", {
  trackId: "track-001"
});

// Seek to 42 seconds; the backend responds with updated playback state.
await invoke("seek", {
  positionSeconds: 42
});

// Listen for playback updates
const unlisten = await listen("playback-progress", (event) => {
  console.log(event.payload);
});
```

Example Rust backend:

```
#[tauri::command]
async fn play_track(
    track_id: String,
    state: tauri::State<'_, AudioState>,
) -> Result<(), String> {
    state.play(track_id).await
}
```

I recommend exposing a consistent playback state:

```
interface PlaybackState {
  status: "playing" | "paused" | "stopped";
  trackId: string | null;
  position: number;
  duration: number;
  volume: number;
  repeat: "off" | "one" | "all";
  shuffle: boolean;
}
```

Avoid emitting progress events every few milliseconds. Around 10–20 updates per second is generally sufficient for a smooth progress bar.
After a seek, publish the new position immediately so the progress display stays synchronized with the audio engine.

## **7. Database design**

SQLite is a good choice for a local music library. The Rust backend must create and manage the SQLite database in the application's per-user data directory, using Tauri's app-data path resolution rather than a hard-coded path. The frontend accesses database-backed data only through the backend API.

Suggested tables:

| Table             | Purpose                                    |
| ----------------- | ------------------------------------------ |
| `tracks`          | Backend-only file location, title, duration, codec, bitrate |
| `artists`         | Artist information                         |
| `albums`          | Album information and artwork              |
| `genres`          | Music genres                               |
| `playlists`       | Playlist definitions                       |
| `playlist_tracks` | Playlist ordering                          |
| `play_history`    | Recently played tracks                     |
| `favorites`       | Favorite tracks                            |
| `settings`        | Application preferences                    |

One important consideration: store the actual file path only in backend-managed storage, but use a UUID or database ID as the stable application identifier exposed to the frontend. Files can be moved or renamed, so your library should support rescanning and missing-file detection.

## **8. macOS-specific considerations**

There are a few important technical decisions before implementation.

- **FFmpeg distribution:** Bundle FFmpeg and the required enabled codec libraries with the `.app`. The app must not depend on FFmpeg installed separately through Homebrew or another package manager.
- **Licensing:** FFmpeg's licensing depends on the configuration and enabled codecs. Review LGPL/GPL obligations before distributing the application.
- **Apple Silicon:** Build and test for `aarch64-apple-darwin`; optionally provide an Intel build for `x86_64-apple-darwin`.
- **Audio devices:** Support device changes while playing, sample-rate conversion and output-device errors.
- **Sandboxing:** Plan macOS file access permissions and persistent security-scoped access in the Rust backend if using the App Sandbox.
- **Distribution:** Configure code signing, notarization and a DMG installer.

Package and test the bundled FFmpeg runtime on a clean Mac without Homebrew installed to verify the distributed `.app` works independently.

## **9. Development roadmap**

I recommend implementing the application in stages rather than building everything simultaneously.

1. **Phase 1 – Foundation**
   - Create Tauri 2 + React + TypeScript project.
   - Configure Rust audio engine.
   - Integrate FFmpeg.
   - Implement basic audio output.
   - Play, pause, stop and seek.
2. **Phase 2 – Music Library**
   - Scan local folders.
   - Read metadata and album artwork.
   - Build SQLite database.
   - Search, sort and filter tracks.
3. **Phase 3 – Player Interface**
   - Now Playing screen.
   - Playback queue.
   - Playlists and favorites.
   - Keyboard shortcuts and media controls.
4. **Phase 4 – Audio Experience**
   - Equalizer.
   - Audio visualization.
   - ReplayGain.
   - Crossfade.
   - High-resolution audio output.
5. **Phase 5 – Polish and Distribution**
   - macOS native integration.
   - Apple Silicon and Intel builds.
   - Code signing and notarization.
   - DMG installer.

## **10. My most important recommendations**

There are three things I would prioritize:

1. **Native audio decoding:** Make FFmpeg decoding work reliably with FLAC, APE, ALAC and other lossless formats before investing in the UI.
2. **Audio engine independence:** The Rust audio engine should work independently of React. This makes it easier to debug audio problems and evolve the interface.
3. **Audio quality:** Avoid unnecessary conversion of decoded PCM data. Preserve the original sample rate and bit depth as far as the output device allows.

Useful documentation:

- [Tauri 2](https://v2.tauri.app/?utm_source=chatgpt.com)
- [FFmpeg Rust bindings](https://github.com/zmwangx/rust-ffmpeg?utm_source=chatgpt.com)
- [CPAL](https://github.com/RustAudio/cpal?utm_source=chatgpt.com)
- [Lofty metadata library](https://github.com/Serial-ATA/lofty-rs?utm_source=chatgpt.com)
- [FFmpeg licensing](https://ffmpeg.org/legal.html?utm_source=chatgpt.com)

## **11. Recommended initial scope**

I'd start with a functional MVP:

## **Lossless Player – MVP**

Initial release

**Must-have**

- Import local music folders
- Play FLAC, MP3, WAV, APE and ALAC
- Read metadata and album artwork
- Songs / Artists / Albums / Genres
- Play / Pause / Seek / Next / Previous
- Playback queue
- Volume control
- SQLite persistence

**Next release**

- Equalizer
- Audio spectrum visualization
- Custom playlists
- ReplayGain
- Gapless playback

My recommendation is to establish the Rust audio engine first, including a working APE decoder and actual macOS audio output. Once that works, connect it to React.

**The first milestone should be simple: select an APE or FLAC file, decode it through FFmpeg, and hear it playing through the Mac's speakers without relying on browser audio playback.**

I can help turn this architecture into a complete `AGENTS.md` development specification, including implementation requirements, Rust module responsibilities, IPC contracts, database schemas and development milestones.&#x20;