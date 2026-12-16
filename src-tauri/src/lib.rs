mod decoder;
mod exclusive;
mod library;
mod playback;

use library::{Library, Playlist, QueueItem, ScanResult, Track};
use playback::{PlaybackState, Player};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{Emitter, Manager, State};

type SharedPlayer = Mutex<Player>;
type SharedLibrary = Mutex<Library>;

fn start_queue_item(library: &Library, player: &mut Player, item_id: i64) -> Result<(), String> {
    let item = library
        .queue()?
        .into_iter()
        .find(|item| item.id == item_id)
        .ok_or("Queue item not found")?;
    let path = library.path(item.track_id)?;
    player.select_with_id(path, Some(item.track_id))?;
    library.set_current(item_id)?;
    player.play()
}

fn queue_target(items: &[QueueItem], forward: bool) -> Option<&QueueItem> {
    let current = items.iter().position(|item| item.current);
    if forward {
        items
            .iter()
            .skip(current.map_or(0, |index| index + 1))
            .find(|item| item.available)
    } else {
        items
            .iter()
            .take(current.unwrap_or(items.len()))
            .rev()
            .find(|item| item.available)
    }
}

fn navigate_queue(library: &Library, player: &mut Player, forward: bool) -> Result<(), String> {
    let items = library.queue()?;
    match queue_target(&items, forward) {
        Some(item) => start_queue_item(library, player, item.id),
        None => Err(if forward {
            "No next track in the queue"
        } else {
            "No previous track in the queue"
        }
        .into()),
    }
}

fn queue_updated(app: &tauri::AppHandle, library: &Library) -> Result<(), String> {
    app.emit("queue-changed", library.queue()?)
        .map_err(|e| format!("Cannot publish queue: {e}"))
}

#[tauri::command]
fn queue(library: State<'_, SharedLibrary>) -> Result<Vec<QueueItem>, String> {
    library
        .lock()
        .map_err(|_| "Library is unavailable")?
        .queue()
}

#[tauri::command]
fn enqueue(
    app: tauri::AppHandle,
    library: State<'_, SharedLibrary>,
    track_id: i64,
) -> Result<(), String> {
    let library = library.lock().map_err(|_| "Library is unavailable")?;
    library.enqueue(track_id)?;
    queue_updated(&app, &library)
}

#[tauri::command]
fn enqueue_next(
    app: tauri::AppHandle,
    library: State<'_, SharedLibrary>,
    track_id: i64,
) -> Result<(), String> {
    let library = library.lock().map_err(|_| "Library is unavailable")?;
    library.enqueue_next(track_id)?;
    queue_updated(&app, &library)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RemovedTrackState {
    tracks: Vec<Track>,
    favorites: Vec<i64>,
    playlist_entries: Vec<(i64, i64)>,
    playback: PlaybackState,
}

#[tauri::command]
fn remove_library_track(
    app: tauri::AppHandle,
    library: State<'_, SharedLibrary>,
    player: State<'_, SharedPlayer>,
    track_id: i64,
    playlist_id: Option<i64>,
) -> Result<RemovedTrackState, String> {
    let library = library.lock().map_err(|_| "Library is unavailable")?;
    let mut player = player.lock().map_err(|_| "Playback state is unavailable")?;
    if player.snapshot().track_id == Some(track_id) {
        player.clear()?;
    }
    library.remove_track(track_id)?;
    queue_updated(&app, &library)?;
    Ok(RemovedTrackState {
        tracks: library.tracks()?,
        favorites: library.favorites()?,
        playlist_entries: match playlist_id {
            Some(id) => library.playlist_tracks(id)?,
            None => Vec::new(),
        },
        playback: player.snapshot(),
    })
}

#[tauri::command]
fn remove_queue(
    app: tauri::AppHandle,
    library: State<'_, SharedLibrary>,
    player: State<'_, SharedPlayer>,
    item_id: i64,
) -> Result<(), String> {
    let library = library.lock().map_err(|_| "Library is unavailable")?;
    let player = player.lock().map_err(|_| "Playback state is unavailable")?;
    library.remove_queue(item_id, player.snapshot().status == "stopped")?;
    queue_updated(&app, &library)
}

#[tauri::command]
fn play_queue(
    app: tauri::AppHandle,
    library: State<'_, SharedLibrary>,
    player: State<'_, SharedPlayer>,
    item_id: i64,
) -> Result<PlaybackState, String> {
    let library = library.lock().map_err(|_| "Library is unavailable")?;
    let mut player = player.lock().map_err(|_| "Playback state is unavailable")?;
    let result = start_queue_item(&library, &mut player, item_id);
    queue_updated(&app, &library)?;
    result?;
    Ok(player.snapshot())
}

#[tauri::command]
fn queue_step(
    app: tauri::AppHandle,
    library: State<'_, SharedLibrary>,
    player: State<'_, SharedPlayer>,
    forward: bool,
) -> Result<PlaybackState, String> {
    let library = library.lock().map_err(|_| "Library is unavailable")?;
    let mut player = player.lock().map_err(|_| "Playback state is unavailable")?;
    let result = navigate_queue(&library, &mut player, forward);
    queue_updated(&app, &library)?;
    result?;
    Ok(player.snapshot())
}

#[tauri::command]
fn favorites(library: State<'_, SharedLibrary>) -> Result<Vec<i64>, String> {
    library
        .lock()
        .map_err(|_| "Library is unavailable")?
        .favorites()
}
#[tauri::command]
fn set_favorite(
    library: State<'_, SharedLibrary>,
    track_id: i64,
    favorite: bool,
) -> Result<Vec<i64>, String> {
    let library = library.lock().map_err(|_| "Library is unavailable")?;
    library.set_favorite(track_id, favorite)?;
    library.favorites()
}
#[tauri::command]
fn playlists(library: State<'_, SharedLibrary>) -> Result<Vec<Playlist>, String> {
    library
        .lock()
        .map_err(|_| "Library is unavailable")?
        .playlists()
}
#[tauri::command]
fn create_playlist(
    library: State<'_, SharedLibrary>,
    name: String,
) -> Result<Vec<Playlist>, String> {
    let library = library.lock().map_err(|_| "Library is unavailable")?;
    library.create_playlist(&name)?;
    library.playlists()
}
#[tauri::command]
fn delete_playlist(
    library: State<'_, SharedLibrary>,
    playlist_id: i64,
) -> Result<Vec<Playlist>, String> {
    let library = library.lock().map_err(|_| "Library is unavailable")?;
    library.delete_playlist(playlist_id)?;
    library.playlists()
}
#[tauri::command]
fn playlist_tracks(
    library: State<'_, SharedLibrary>,
    playlist_id: i64,
) -> Result<Vec<(i64, i64)>, String> {
    library
        .lock()
        .map_err(|_| "Library is unavailable")?
        .playlist_tracks(playlist_id)
}
#[tauri::command]
fn add_to_playlist(
    library: State<'_, SharedLibrary>,
    playlist_id: i64,
    track_id: i64,
) -> Result<Vec<(i64, i64)>, String> {
    let library = library.lock().map_err(|_| "Library is unavailable")?;
    library.add_to_playlist(playlist_id, track_id)?;
    library.playlist_tracks(playlist_id)
}
#[tauri::command]
fn remove_playlist_track(
    library: State<'_, SharedLibrary>,
    playlist_id: i64,
    entry_id: i64,
) -> Result<Vec<(i64, i64)>, String> {
    let library = library.lock().map_err(|_| "Library is unavailable")?;
    library.remove_playlist_track(entry_id)?;
    library.playlist_tracks(playlist_id)
}

#[tauri::command]
async fn import_folder(app: tauri::AppHandle) -> Result<Option<ScanResult>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(folder) = rfd::FileDialog::new()
            .set_title("Select a music folder")
            .pick_folder()
        else {
            return Ok(None);
        };
        let library = app.state::<SharedLibrary>();
        let mut library = library.lock().map_err(|_| "Library is unavailable")?;
        library.scan(&folder).map(Some)
    })
    .await
    .map_err(|e| format!("Library scan failed: {e}"))?
}

#[tauri::command]
fn library_tracks(library: State<'_, SharedLibrary>) -> Result<Vec<Track>, String> {
    library
        .lock()
        .map_err(|_| "Library is unavailable")?
        .tracks()
}

#[tauri::command]
fn track_artwork(
    library: State<'_, SharedLibrary>,
    track_id: i64,
) -> Result<Option<String>, String> {
    library
        .lock()
        .map_err(|_| "Library is unavailable")?
        .artwork(track_id)
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum CollectionKind {
    AllSongs,
    Playlist,
    Album,
    Artist,
    Genre,
    Favorites,
}

fn collection_window<'a>(
    tracks: &'a [i64],
    selected: usize,
    kind: &CollectionKind,
) -> Result<(&'a [i64], usize), String> {
    if selected >= tracks.len() {
        return Err("Selected track is not in the collection".into());
    }
    let (start, end) = match kind {
        CollectionKind::AllSongs | CollectionKind::Favorites => {
            (selected, tracks.len().min(selected.saturating_add(21)))
        }
        CollectionKind::Artist | CollectionKind::Genre => {
            let start = selected
                .saturating_sub(500)
                .min(tracks.len().saturating_sub(1000));
            (start, tracks.len().min(start + 1000))
        }
        CollectionKind::Playlist | CollectionKind::Album => (0, tracks.len()),
    };
    Ok((&tracks[start..end], selected - start))
}

#[tauri::command]
fn play_library_track(
    app: tauri::AppHandle,
    library: State<'_, SharedLibrary>,
    player: State<'_, SharedPlayer>,
    track_ids: Vec<i64>,
    selected_index: usize,
    kind: CollectionKind,
    replace: bool,
) -> Result<PlaybackState, String> {
    let library = library.lock().map_err(|_| "Library is unavailable")?;
    let mut player = player.lock().map_err(|_| "Playback state is unavailable")?;
    let (tracks, selected) = collection_window(&track_ids, selected_index, &kind)?;
    let track_id = tracks[selected];
    let path = library.path(track_id)?;
    player.select_with_id(path, Some(track_id))?;
    if let Err(error) = library.queue_collection(tracks, selected, replace) {
        if let Err(clear_error) = library
            .clear_current()
            .and_then(|_| queue_updated(&app, &library))
        {
            return Err(format!(
                "{error}; cannot clear previous queue selection: {clear_error}"
            ));
        }
        return Err(error);
    }
    let result = player.play();
    queue_updated(&app, &library)?;
    result?;
    Ok(player.snapshot())
}

fn snapshot(player: &SharedPlayer) -> Result<PlaybackState, String> {
    Ok(player
        .lock()
        .map_err(|_| "Playback state is unavailable")?
        .snapshot())
}

#[tauri::command]
fn playback_state(player: State<'_, SharedPlayer>) -> Result<PlaybackState, String> {
    snapshot(&player)
}

#[tauri::command]
fn set_bit_perfect(
    player: State<'_, SharedPlayer>,
    enabled: bool,
) -> Result<PlaybackState, String> {
    player
        .lock()
        .map_err(|_| "Playback state is unavailable")?
        .set_bit_perfect(enabled)?;
    snapshot(&player)
}

#[tauri::command]
fn select_track(
    app: tauri::AppHandle,
    library: State<'_, SharedLibrary>,
    player: State<'_, SharedPlayer>,
) -> Result<PlaybackState, String> {
    let path = rfd::FileDialog::new()
        .set_title("Select an audio file")
        .add_filter(
            "Audio",
            &[
                "flac", "ape", "mp3", "wav", "m4a", "aac", "aiff", "ogg", "opus",
            ],
        )
        .pick_file();
    if let Some(path) = path {
        let library = library.lock().map_err(|_| "Library is unavailable")?;
        player
            .lock()
            .map_err(|_| "Playback state is unavailable")?
            .select(path)?;
        library.clear_current()?;
        queue_updated(&app, &library)?;
    }
    snapshot(&player)
}

#[tauri::command]
fn play(player: State<'_, SharedPlayer>) -> Result<PlaybackState, String> {
    player
        .lock()
        .map_err(|_| "Playback state is unavailable")?
        .play()?;
    snapshot(&player)
}

#[tauri::command]
fn pause(player: State<'_, SharedPlayer>) -> Result<PlaybackState, String> {
    player
        .lock()
        .map_err(|_| "Playback state is unavailable")?
        .pause()?;
    snapshot(&player)
}

#[tauri::command]
fn stop(player: State<'_, SharedPlayer>) -> Result<PlaybackState, String> {
    player
        .lock()
        .map_err(|_| "Playback state is unavailable")?
        .stop()?;
    snapshot(&player)
}

#[tauri::command]
fn seek(player: State<'_, SharedPlayer>, position_seconds: f64) -> Result<PlaybackState, String> {
    player
        .lock()
        .map_err(|_| "Playback state is unavailable")?
        .seek(position_seconds)?;
    snapshot(&player)
}

#[cfg(target_os = "macos")]
fn media_event(app: &tauri::AppHandle, event: souvlaki::MediaControlEvent) -> Result<(), String> {
    use souvlaki::{MediaControlEvent as Event, SeekDirection};
    let library = app.state::<SharedLibrary>();
    let player = app.state::<SharedPlayer>();
    let library = library.lock().map_err(|_| "Library is unavailable")?;
    let mut player = player.lock().map_err(|_| "Playback state is unavailable")?;
    match event {
        Event::Play => player.play()?,
        Event::Pause => player.pause()?,
        Event::Toggle => {
            if player.snapshot().status == "playing" {
                player.pause()?
            } else {
                player.play()?
            }
        }
        Event::Stop => player.stop()?,
        Event::Next => {
            let result = navigate_queue(&library, &mut player, true);
            queue_updated(app, &library)?;
            result?;
        }
        Event::Previous => {
            let result = navigate_queue(&library, &mut player, false);
            queue_updated(app, &library)?;
            result?;
        }
        Event::SetPosition(position) => player.seek(position.0.as_secs_f64())?,
        Event::Seek(direction) | Event::SeekBy(direction, _) => {
            let amount = match event {
                Event::SeekBy(_, value) => value.as_secs_f64(),
                _ => 10.0,
            };
            let state = player.snapshot();
            let target = match direction {
                SeekDirection::Forward => state.position + amount,
                SeekDirection::Backward => state.position - amount,
            };
            player.seek(target.max(0.0).min(state.duration))?;
        }
        _ => {}
    }
    Ok(())
}

pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            ffmpeg_next::init()?;
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let library =
                Library::open(&data_dir.join("library.sqlite")).map_err(std::io::Error::other)?;
            app.manage(Mutex::new(library));
            app.manage(Mutex::new(Player::default()));
            #[cfg(target_os = "macos")]
            let mut media = {
                let mut controls = souvlaki::MediaControls::new(souvlaki::PlatformConfig {
                    dbus_name: "banana_player",
                    display_name: "Banana Player",
                    hwnd: None,
                })?;
                let app = app.handle().clone();
                controls.attach(move |event| {
                    let app = app.clone();
                    std::thread::spawn(move || {
                        if let Err(error) = media_event(&app, event) {
                            eprintln!("Media control failed: {error}");
                            if let Err(emit_error) = app.emit("player-error", error) {
                                eprintln!("Cannot report media control error: {emit_error}");
                            };
                        }
                    });
                })?;
                controls
            };
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                #[cfg(target_os = "macos")]
                let mut last_metadata: Option<(Option<i64>, Option<String>)> = None;
                loop {
                    std::thread::sleep(Duration::from_millis(100));
                    let advance_result = (|| -> Result<(), String> {
                        let library = handle.state::<SharedLibrary>();
                        let player = handle.state::<SharedPlayer>();
                        let library = library.lock().map_err(|_| "Library is unavailable")?;
                        let mut player =
                            player.lock().map_err(|_| "Playback state is unavailable")?;
                        if player.take_completed()? {
                            let items = library.queue()?;
                            if items.iter().any(|item| item.current) {
                                if let Some(item) = queue_target(&items, true) {
                                    let result = start_queue_item(&library, &mut player, item.id);
                                    queue_updated(&handle, &library)?;
                                    result?;
                                }
                            }
                        }
                        Ok(())
                    })();
                    if let Err(error) = advance_result {
                        eprintln!("Cannot advance queue: {error}");
                        if let Err(emit_error) = handle.emit("player-error", error) {
                            eprintln!("Cannot report player error: {emit_error}");
                        }
                        if handle.state::<SharedLibrary>().is_poisoned()
                            || handle.state::<SharedPlayer>().is_poisoned()
                        {
                            break;
                        }
                    }
                    match snapshot(&handle.state::<SharedPlayer>()) {
                        Ok(state) => {
                            #[cfg(target_os = "macos")]
                            {
                                use souvlaki::{MediaMetadata, MediaPlayback, MediaPosition};
                                let position =
                                    MediaPosition(Duration::from_secs_f64(state.position.max(0.0)));
                                let status = match state.status {
                                    "playing" => MediaPlayback::Playing {
                                        progress: Some(position),
                                    },
                                    "paused" => MediaPlayback::Paused {
                                        progress: Some(position),
                                    },
                                    _ => MediaPlayback::Stopped,
                                };
                                let key = (state.track_id, state.title.clone());
                                if last_metadata.as_ref() != Some(&key) {
                                    let details = match handle.state::<SharedLibrary>().lock() {
                                        Ok(library) => match library.tracks() {
                                            Ok(tracks) => tracks
                                                .into_iter()
                                                .find(|track| Some(track.id) == state.track_id),
                                            Err(error) => {
                                                eprintln!("Cannot read media metadata: {error}");
                                                None
                                            }
                                        },
                                        Err(error) => {
                                            eprintln!("Cannot read media metadata: {error}");
                                            None
                                        }
                                    };
                                    if let Err(error) = media.set_metadata(MediaMetadata {
                                        title: details
                                            .as_ref()
                                            .map(|track| track.title.as_str())
                                            .or(state.title.as_deref()),
                                        artist: details.as_ref().map(|track| track.artist.as_str()),
                                        album: details.as_ref().map(|track| track.album.as_str()),
                                        duration: Some(Duration::from_secs_f64(
                                            state.duration.max(0.0),
                                        )),
                                        ..Default::default()
                                    }) {
                                        eprintln!("Cannot update media metadata: {error}");
                                    }
                                    last_metadata = Some(key);
                                }
                                if let Err(error) = media.set_playback(status) {
                                    eprintln!("Cannot update media playback: {error}");
                                }
                            }
                            if let Err(error) = handle.emit("playback-progress", state) {
                                eprintln!("Cannot emit playback state: {error}");
                            }
                        }
                        Err(error) => {
                            eprintln!("{error}");
                            break;
                        }
                    }
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            playback_state,
            select_track,
            play,
            pause,
            stop,
            seek,
            set_bit_perfect,
            import_folder,
            library_tracks,
            track_artwork,
            play_library_track,
            queue,
            enqueue,
            enqueue_next,
            remove_library_track,
            remove_queue,
            play_queue,
            queue_step,
            favorites,
            set_favorite,
            playlists,
            create_playlist,
            delete_playlist,
            playlist_tracks,
            add_to_playlist,
            remove_playlist_track
        ])
        .run(tauri::generate_context!())
        .expect("error while running Banana Player");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(id: i64, current: bool, available: bool) -> QueueItem {
        QueueItem {
            id,
            track_id: 1,
            title: String::new(),
            artist: String::new(),
            available,
            current,
        }
    }

    #[test]
    fn queue_navigation_respects_current_entry_and_skips_missing_tracks() {
        let mut items = vec![
            item(1, false, true),
            item(2, true, true),
            item(3, false, false),
            item(4, false, true),
        ];
        assert_eq!(queue_target(&items, true).unwrap().id, 4);
        assert_eq!(queue_target(&items, false).unwrap().id, 1);
        items[1].current = false;
        assert_eq!(queue_target(&items, true).unwrap().id, 1);
        assert_eq!(queue_target(&items, false).unwrap().id, 4);
        items[3].current = true;
        assert!(queue_target(&items, true).is_none());
        assert_eq!(queue_target(&items, false).unwrap().id, 2);
    }

    #[test]
    fn collection_limits_and_selection_preserve_order() {
        let tracks: Vec<i64> = (0..1500).collect();
        let (all, index) = collection_window(&tracks, 100, &CollectionKind::AllSongs).unwrap();
        assert_eq!(all, &tracks[100..121]);
        assert_eq!(index, 0);
        assert_eq!(
            collection_window(&tracks, 1498, &CollectionKind::AllSongs)
                .unwrap()
                .0
                .len(),
            2
        );
        for kind in [CollectionKind::Artist, CollectionKind::Genre] {
            for selected in [0, 750, 1499] {
                let (window, index) = collection_window(&tracks, selected, &kind).unwrap();
                assert_eq!(window.len(), 1000);
                assert_eq!(window[index], tracks[selected]);
            }
        }
        for kind in [CollectionKind::Playlist, CollectionKind::Album] {
            let (window, index) = collection_window(&tracks, 750, &kind).unwrap();
            assert_eq!(window, tracks);
            assert_eq!(index, 750);
        }
        assert!(collection_window(&tracks, 1500, &CollectionKind::Album).is_err());
        assert!(collection_window(&[], 0, &CollectionKind::Genre).is_err());
    }
}
