use base64::{engine::general_purpose::STANDARD, Engine};
use lofty::file::{AudioFile, TaggedFileExt};
use lofty::picture::{MimeType, PictureType};
use lofty::prelude::Accessor;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

pub struct Library {
    connection: Connection,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub id: i64,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub genre: String,
    pub duration: f64,
    pub available: bool,
    pub has_artwork: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub imported: usize,
    pub missing: usize,
    pub errors: Vec<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueItem {
    pub id: i64,
    pub track_id: i64,
    pub title: String,
    pub artist: String,
    pub available: bool,
    pub current: bool,
}

#[derive(Serialize)]
pub struct Playlist {
    pub id: i64,
    pub name: String,
}

impl Library {
    pub fn open(path: &Path) -> Result<Self, String> {
        let connection = Connection::open(path).map_err(|e| format!("Cannot open library: {e}"))?;
        let version: i64 = connection
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .map_err(|e| format!("Cannot read library version: {e}"))?;
        if version > 2 {
            return Err(format!(
                "Library schema version {version} is newer than this application"
            ));
        }
        if version == 0 {
            connection
                .execute_batch(
                    "BEGIN;
                 CREATE TABLE IF NOT EXISTS tracks (
                    id INTEGER PRIMARY KEY,
                    path TEXT NOT NULL UNIQUE,
                    title TEXT NOT NULL,
                    artist TEXT NOT NULL,
                    album TEXT NOT NULL,
                    genre TEXT NOT NULL,
                    duration REAL NOT NULL,
                    available INTEGER NOT NULL DEFAULT 1,
                    artwork BLOB,
                    artwork_mime TEXT
                 );
                 PRAGMA user_version = 1;
                 COMMIT;",
                )
                .map_err(|e| format!("Cannot initialize library: {e}"))?;
        }
        if version < 2 {
            connection.execute_batch(
                "BEGIN;
                 CREATE TABLE playlists (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
                 CREATE TABLE playlist_tracks (id INTEGER PRIMARY KEY, playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE, track_id INTEGER NOT NULL REFERENCES tracks(id), position INTEGER NOT NULL);
                 CREATE TABLE favorites (track_id INTEGER PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE);
                 CREATE TABLE queue (id INTEGER PRIMARY KEY, track_id INTEGER NOT NULL REFERENCES tracks(id), position INTEGER NOT NULL);
                 CREATE TABLE queue_state (id INTEGER PRIMARY KEY CHECK(id=1), current_id INTEGER REFERENCES queue(id) ON DELETE SET NULL);
                 INSERT INTO queue_state (id) VALUES (1);
                 PRAGMA user_version=2;
                 COMMIT;"
            ).map_err(|e| format!("Cannot migrate library: {e}"))?;
        }
        connection
            .execute_batch("PRAGMA foreign_keys=ON;")
            .map_err(|e| format!("Cannot enable library integrity checks: {e}"))?;
        Ok(Self { connection })
    }

    pub fn scan(&mut self, root: &Path) -> Result<ScanResult, String> {
        let root = root
            .canonicalize()
            .map_err(|e| format!("Cannot open selected folder: {e}"))?;
        if !root.is_dir() {
            return Err("The selected location is not a folder".into());
        }
        let tx = self
            .connection
            .transaction()
            .map_err(|e| format!("Cannot start library scan: {e}"))?;
        let mut result = ScanResult {
            imported: 0,
            missing: 0,
            errors: Vec::new(),
        };
        for entry in WalkDir::new(&root).follow_links(false) {
            let entry = match entry {
                Ok(entry) => entry,
                Err(error) => {
                    let reason = error.io_error().map_or_else(
                        || "unknown traversal error".to_string(),
                        ToString::to_string,
                    );
                    result
                        .errors
                        .push(format!("Cannot scan part of the folder: {reason}"));
                    continue;
                }
            };
            if !entry.file_type().is_file() || !supported(entry.path()) {
                continue;
            }
            let path = entry.path();
            let Some(path_text) = path.to_str() else {
                result
                    .errors
                    .push("Skipped a file with a non-UTF-8 path".into());
                continue;
            };
            let tagged = match lofty::read_from_path(path) {
                Ok(tagged) => tagged,
                Err(error) => {
                    result.errors.push(format!(
                        "Could not read {}: {error}",
                        path.file_name().unwrap_or_default().to_string_lossy()
                    ));
                    continue;
                }
            };
            let tag = tagged.primary_tag().or_else(|| tagged.first_tag());
            let title = tag
                .and_then(|tag| tag.title())
                .filter(|value| !value.trim().is_empty())
                .map(|value| value.into_owned())
                .unwrap_or_else(|| {
                    path.file_stem()
                        .unwrap_or_default()
                        .to_string_lossy()
                        .into_owned()
                });
            let artist = tag
                .and_then(|tag| tag.artist())
                .map(|value| value.into_owned())
                .unwrap_or_default();
            let album = tag
                .and_then(|tag| tag.album())
                .map(|value| value.into_owned())
                .unwrap_or_default();
            let genre = tag
                .and_then(|tag| tag.genre())
                .map(|value| value.into_owned())
                .unwrap_or_default();
            let picture = tag.and_then(|tag| {
                tag.pictures()
                    .iter()
                    .find(|picture| picture.pic_type() == PictureType::CoverFront)
                    .or_else(|| tag.pictures().first())
            });
            let artwork = picture.and_then(|picture| {
                let mime = match picture.mime_type() {
                    Some(MimeType::Jpeg) => "image/jpeg",
                    Some(MimeType::Png) => "image/png",
                    _ => return None,
                };
                Some((picture.data(), mime))
            });
            tx.execute(
                "INSERT INTO tracks (path, title, artist, album, genre, duration, available, artwork, artwork_mime)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, ?7, ?8)
                 ON CONFLICT(path) DO UPDATE SET title=excluded.title, artist=excluded.artist,
                   album=excluded.album, genre=excluded.genre, duration=excluded.duration,
                   available=1, artwork=excluded.artwork, artwork_mime=excluded.artwork_mime",
                params![path_text, title, artist, album, genre, tagged.properties().duration().as_secs_f64(),
                    artwork.map(|(bytes, _)| bytes), artwork.map(|(_, mime)| mime)],
            ).map_err(|e| format!("Cannot save library track: {e}"))?;
            result.imported += 1;
        }
        {
            let mut query = tx
                .prepare("SELECT id, path FROM tracks")
                .map_err(|e| format!("Cannot check missing tracks: {e}"))?;
            let tracks = query
                .query_map([], |row| {
                    Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
                })
                .map_err(|e| format!("Cannot check missing tracks: {e}"))?;
            for track in tracks {
                let (id, path) = track.map_err(|e| format!("Cannot read library track: {e}"))?;
                let path = Path::new(&path);
                if path.starts_with(&root) {
                    match path.try_exists() {
                        Ok(false) => {
                            tx.execute("UPDATE tracks SET available=0 WHERE id=?1", [id])
                                .map_err(|e| format!("Cannot mark missing track: {e}"))?;
                            result.missing += 1;
                        }
                        Ok(true) => {}
                        Err(error) => result
                            .errors
                            .push(format!("Cannot check a library file: {error}")),
                    }
                }
            }
        }
        tx.commit()
            .map_err(|e| format!("Cannot finish library scan: {e}"))?;
        Ok(result)
    }

    pub fn tracks(&self) -> Result<Vec<Track>, String> {
        let mut query = self.connection.prepare(
            "SELECT id, title, artist, album, genre, duration, available, artwork IS NOT NULL FROM tracks"
        ).map_err(|e| format!("Cannot query library: {e}"))?;
        let tracks = query
            .query_map([], |row| {
                Ok(Track {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    artist: row.get(2)?,
                    album: row.get(3)?,
                    genre: row.get(4)?,
                    duration: row.get(5)?,
                    available: row.get(6)?,
                    has_artwork: row.get(7)?,
                })
            })
            .map_err(|e| format!("Cannot query library: {e}"))?;
        tracks
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Cannot read library: {e}"))
    }

    pub fn path(&self, id: i64) -> Result<PathBuf, String> {
        let (path, available): (String, bool) = self
            .connection
            .query_row(
                "SELECT path, available FROM tracks WHERE id=?1",
                [id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .map_err(|e| format!("Cannot find track: {e}"))?
            .ok_or("Track not found")?;
        if !available {
            return Err("This track is missing. Rescan its folder after restoring it.".into());
        }
        Ok(PathBuf::from(path))
    }

    pub fn artwork(&self, id: i64) -> Result<Option<String>, String> {
        let artwork: Option<(Option<Vec<u8>>, Option<String>)> = self
            .connection
            .query_row(
                "SELECT artwork, artwork_mime FROM tracks WHERE id=?1",
                [id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .map_err(|e| format!("Cannot load artwork: {e}"))?;
        let (data, mime) = artwork.ok_or("Track not found")?;
        match (data, mime) {
            (Some(data), Some(mime)) => Ok(Some(format!(
                "data:{mime};base64,{}",
                STANDARD.encode(data)
            ))),
            (None, None) => Ok(None),
            _ => Err("Invalid artwork stored in library".into()),
        }
    }

    pub fn queue(&self) -> Result<Vec<QueueItem>, String> {
        let mut stmt = self.connection.prepare("SELECT q.id, t.id, t.title, t.artist, t.available, q.id = s.current_id FROM queue q JOIN tracks t ON t.id=q.track_id CROSS JOIN queue_state s ORDER BY q.position, q.id")
                .map_err(|e| format!("Cannot read queue: {e}"))?;
        let rows = stmt
            .query_map([], |row| {
                Ok(QueueItem {
                    id: row.get(0)?,
                    track_id: row.get(1)?,
                    title: row.get(2)?,
                    artist: row.get(3)?,
                    available: row.get(4)?,
                    current: row.get::<_, Option<bool>>(5)?.unwrap_or(false),
                })
            })
            .map_err(|e| format!("Cannot read queue: {e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Cannot read queue: {e}"))
    }

    pub fn enqueue(&self, track_id: i64) -> Result<i64, String> {
        self.path(track_id)?;
        self.connection.execute("INSERT INTO queue (track_id, position) VALUES (?1, (SELECT COALESCE(MAX(position),0)+1 FROM queue))", [track_id])
                .map_err(|e| format!("Cannot add track to queue: {e}"))?;
        Ok(self.connection.last_insert_rowid())
    }

    pub fn enqueue_next(&self, track_id: i64) -> Result<(), String> {
        self.path(track_id)?;
        let tx = self
            .connection
            .unchecked_transaction()
            .map_err(|e| format!("Cannot update queue: {e}"))?;
        let position: i64 = tx.query_row(
            "SELECT COALESCE((SELECT q.position FROM queue q JOIN queue_state s ON q.id=s.current_id WHERE s.id=1), (SELECT MIN(position)-1 FROM queue), 0)",
            [], |row| row.get(0),
        ).map_err(|e| format!("Cannot read queue position: {e}"))?;
        let next = position.checked_add(1).ok_or("Queue is too large")?;
        let max: Option<i64> = tx
            .query_row("SELECT MAX(position) FROM queue", [], |row| row.get(0))
            .map_err(|e| format!("Cannot read queue position: {e}"))?;
        if max == Some(i64::MAX) {
            return Err("Queue is too large".into());
        }
        tx.execute(
            "UPDATE queue SET position=position+1 WHERE position>=?1",
            [next],
        )
        .map_err(|e| format!("Cannot update queue positions: {e}"))?;
        tx.execute(
            "INSERT INTO queue (track_id, position) VALUES (?1, ?2)",
            params![track_id, next],
        )
        .map_err(|e| format!("Cannot add track to queue: {e}"))?;
        tx.commit().map_err(|e| format!("Cannot save queue: {e}"))
    }

    pub fn remove_track(&self, track_id: i64) -> Result<(), String> {
        let tx = self
            .connection
            .unchecked_transaction()
            .map_err(|e| format!("Cannot update library: {e}"))?;
        tx.execute("DELETE FROM playlist_tracks WHERE track_id=?1", [track_id])
            .map_err(|e| format!("Cannot remove playlist entries: {e}"))?;
        tx.execute("DELETE FROM queue WHERE track_id=?1", [track_id])
            .map_err(|e| format!("Cannot remove queue entries: {e}"))?;
        if tx
            .execute("DELETE FROM tracks WHERE id=?1", [track_id])
            .map_err(|e| format!("Cannot remove track: {e}"))?
            == 0
        {
            return Err("Track not found".into());
        }
        tx.commit().map_err(|e| format!("Cannot save library: {e}"))
    }

    pub fn queue_collection(
        &self,
        tracks: &[i64],
        selected: usize,
        replace: bool,
    ) -> Result<(), String> {
        if selected >= tracks.len() {
            return Err("Selected track is not in the collection".into());
        }
        let tx = self
            .connection
            .unchecked_transaction()
            .map_err(|e| format!("Cannot update queue: {e}"))?;
        if replace {
            tx.execute("DELETE FROM queue", [])
                .map_err(|e| format!("Cannot replace queue: {e}"))?;
        }
        let mut position: i64 = tx
            .query_row("SELECT COALESCE(MAX(position), 0) FROM queue", [], |row| {
                row.get(0)
            })
            .map_err(|e| format!("Cannot read queue position: {e}"))?;
        let mut selected_id = None;
        {
            let mut insert = tx
                .prepare("INSERT INTO queue (track_id, position) VALUES (?1, ?2)")
                .map_err(|e| format!("Cannot prepare queue: {e}"))?;
            for (index, track_id) in tracks.iter().enumerate() {
                position = position.checked_add(1).ok_or("Queue is too large")?;
                insert
                    .execute(params![track_id, position])
                    .map_err(|e| format!("Cannot add collection to queue: {e}"))?;
                if index == selected {
                    selected_id = Some(tx.last_insert_rowid());
                }
            }
        }
        tx.execute(
            "UPDATE queue_state SET current_id=?1 WHERE id=1",
            [selected_id.ok_or("Selected track is not in the collection")?],
        )
        .map_err(|e| format!("Cannot select queued track: {e}"))?;
        tx.commit().map_err(|e| format!("Cannot save queue: {e}"))
    }

    pub fn set_current(&self, id: i64) -> Result<(), String> {
        let count = self.connection.execute("UPDATE queue_state SET current_id=?1 WHERE id=1 AND EXISTS(SELECT 1 FROM queue WHERE id=?1)", [id])
                .map_err(|e| format!("Cannot select queued track: {e}"))?;
        if count == 0 {
            return Err("Queue item not found".into());
        }
        Ok(())
    }

    pub fn clear_current(&self) -> Result<(), String> {
        self.connection
            .execute("UPDATE queue_state SET current_id=NULL WHERE id=1", [])
            .map_err(|e| format!("Cannot clear queue selection: {e}"))?;
        Ok(())
    }

    pub fn remove_queue(&self, id: i64, allow_current: bool) -> Result<(), String> {
        let current: Option<i64> = self
            .connection
            .query_row("SELECT current_id FROM queue_state WHERE id=1", [], |row| {
                row.get(0)
            })
            .map_err(|e| format!("Cannot read queue: {e}"))?;
        if current == Some(id) && !allow_current {
            return Err("Cannot remove the current track from the queue".into());
        }
        let count = self
            .connection
            .execute("DELETE FROM queue WHERE id=?1", [id])
            .map_err(|e| format!("Cannot remove queued track: {e}"))?;
        if count == 0 {
            return Err("Queue item not found".into());
        }
        Ok(())
    }

    pub fn favorites(&self) -> Result<Vec<i64>, String> {
        let mut stmt = self
            .connection
            .prepare("SELECT track_id FROM favorites ORDER BY track_id")
            .map_err(|e| format!("Cannot read favorites: {e}"))?;
        let rows = stmt
            .query_map([], |row| row.get(0))
            .map_err(|e| format!("Cannot read favorites: {e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Cannot read favorites: {e}"))
    }

    pub fn set_favorite(&self, track_id: i64, favorite: bool) -> Result<(), String> {
        if favorite {
            self.connection.execute(
                "INSERT OR IGNORE INTO favorites(track_id) VALUES (?1)",
                [track_id],
            )
        } else {
            self.connection
                .execute("DELETE FROM favorites WHERE track_id=?1", [track_id])
        }
        .map_err(|e| format!("Cannot update favorite: {e}"))?;
        Ok(())
    }

    pub fn playlists(&self) -> Result<Vec<Playlist>, String> {
        let mut stmt = self
            .connection
            .prepare("SELECT id,name FROM playlists ORDER BY name COLLATE NOCASE,id")
            .map_err(|e| format!("Cannot read playlists: {e}"))?;
        let rows = stmt
            .query_map([], |row| {
                Ok(Playlist {
                    id: row.get(0)?,
                    name: row.get(1)?,
                })
            })
            .map_err(|e| format!("Cannot read playlists: {e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Cannot read playlists: {e}"))
    }

    pub fn create_playlist(&self, name: &str) -> Result<(), String> {
        let name = name.trim();
        if name.is_empty() || name.len() > 200 {
            return Err("Playlist name must contain 1 to 200 bytes".into());
        }
        self.connection
            .execute("INSERT INTO playlists(name) VALUES (?1)", [name])
            .map_err(|e| format!("Cannot create playlist: {e}"))?;
        Ok(())
    }

    pub fn delete_playlist(&self, id: i64) -> Result<(), String> {
        if self
            .connection
            .execute("DELETE FROM playlists WHERE id=?1", [id])
            .map_err(|e| format!("Cannot delete playlist: {e}"))?
            == 0
        {
            return Err("Playlist not found".into());
        }
        Ok(())
    }

    pub fn add_to_playlist(&self, playlist_id: i64, track_id: i64) -> Result<(), String> {
        self.connection.execute("INSERT INTO playlist_tracks(playlist_id,track_id,position) VALUES (?1,?2,(SELECT COALESCE(MAX(position),0)+1 FROM playlist_tracks WHERE playlist_id=?1))", params![playlist_id,track_id])
                .map_err(|e| format!("Cannot add track to playlist: {e}"))?;
        Ok(())
    }

    pub fn playlist_tracks(&self, playlist_id: i64) -> Result<Vec<(i64, i64)>, String> {
        let mut stmt = self
            .connection
            .prepare(
                "SELECT id,track_id FROM playlist_tracks WHERE playlist_id=?1 ORDER BY position,id",
            )
            .map_err(|e| format!("Cannot read playlist: {e}"))?;
        let rows = stmt
            .query_map([playlist_id], |row| Ok((row.get(0)?, row.get(1)?)))
            .map_err(|e| format!("Cannot read playlist: {e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Cannot read playlist: {e}"))
    }

    pub fn remove_playlist_track(&self, entry_id: i64) -> Result<(), String> {
        if self
            .connection
            .execute("DELETE FROM playlist_tracks WHERE id=?1", [entry_id])
            .map_err(|e| format!("Cannot remove playlist track: {e}"))?
            == 0
        {
            return Err("Playlist entry not found".into());
        }
        Ok(())
    }
}

fn supported(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            [
                "flac", "ape", "mp3", "wav", "m4a", "aac", "aiff", "aif", "ogg", "opus",
            ]
            .iter()
            .any(|supported| extension.eq_ignore_ascii_case(supported))
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use lofty::config::WriteOptions;
    use lofty::picture::Picture;
    use lofty::tag::{Tag, TagExt, TagType};

    fn tagged_flac(path: &Path) {
        std::fs::copy(
            Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/tone.flac"),
            path,
        )
        .unwrap();
        let mut tag = Tag::new(TagType::VorbisComments);
        tag.set_title("First song".into());
        tag.set_artist("An artist".into());
        tag.set_album("An album".into());
        tag.set_genre("Jazz".into());
        tag.push_picture(Picture::new_unchecked(
            PictureType::CoverFront,
            Some(MimeType::Png),
            None,
            vec![0x89, b'P', b'N', b'G', 1, 2, 3],
        ));
        tag.save_to_path(path, WriteOptions::default()).unwrap();
    }

    #[test]
    fn scan_persists_metadata_artwork_and_detects_missing_tracks() {
        let temp = tempfile::tempdir().unwrap();
        let music = temp.path().join("music");
        std::fs::create_dir(&music).unwrap();
        let song = music.join("first.flac");
        tagged_flac(&song);
        let database = temp.path().join("library.sqlite");
        let mut library = Library::open(&database).unwrap();
        let result = library.scan(&music).unwrap();
        assert_eq!(result.imported, 1);
        assert!(result.errors.is_empty());
        let tracks = library.tracks().unwrap();
        assert_eq!(tracks.len(), 1);
        let id = tracks[0].id;
        assert_eq!(tracks[0].title, "First song");
        assert_eq!(tracks[0].artist, "An artist");
        assert_eq!(tracks[0].album, "An album");
        assert_eq!(tracks[0].genre, "Jazz");
        assert!((tracks[0].duration - 0.25).abs() < 0.01);
        assert!(tracks[0].has_artwork);
        assert_eq!(
            library.artwork(id).unwrap().unwrap(),
            "data:image/png;base64,iVBORwECAw=="
        );
        assert_eq!(library.path(id).unwrap(), song.canonicalize().unwrap());

        let mut updated_tag = Tag::new(TagType::VorbisComments);
        updated_tag.set_title("Updated song".into());
        updated_tag
            .save_to_path(&song, WriteOptions::default())
            .unwrap();
        assert_eq!(library.scan(&music).unwrap().imported, 1);
        assert_eq!(library.tracks().unwrap()[0].id, id);
        assert_eq!(library.tracks().unwrap()[0].title, "Updated song");
        std::fs::remove_file(&song).unwrap();
        assert_eq!(library.scan(&music).unwrap().missing, 1);
        assert!(!library.tracks().unwrap()[0].available);
        assert!(library.path(id).is_err());
        drop(library);
        let mut library = Library::open(&database).unwrap();
        assert_eq!(library.tracks().unwrap()[0].id, id);
        assert!(!library.tracks().unwrap()[0].available);
        tagged_flac(&song);
        assert_eq!(library.scan(&music).unwrap().imported, 1);
        assert_eq!(library.tracks().unwrap()[0].id, id);
        assert!(library.tracks().unwrap()[0].available);
    }

    #[test]
    fn corrupt_audio_is_reported_without_erasing_existing_tracks() {
        let temp = tempfile::tempdir().unwrap();
        let music = temp.path().join("music");
        std::fs::create_dir(&music).unwrap();
        let song = music.join("song.flac");
        tagged_flac(&song);
        let mut library = Library::open(&temp.path().join("library.sqlite")).unwrap();
        library.scan(&music).unwrap();
        let id = library.tracks().unwrap()[0].id;
        std::fs::write(&song, b"not a flac").unwrap();
        let result = library.scan(&music).unwrap();
        assert_eq!(result.errors.len(), 1);
        assert_eq!(library.tracks().unwrap()[0].id, id);
        assert_eq!(library.tracks().unwrap()[0].title, "First song");
    }

    #[test]
    fn queue_playlists_and_favorites_survive_reopen() {
        let temp = tempfile::tempdir().unwrap();
        let music = temp.path().join("music");
        std::fs::create_dir(&music).unwrap();
        tagged_flac(&music.join("song.flac"));
        let database = temp.path().join("library.sqlite");
        let mut library = Library::open(&database).unwrap();
        library.scan(&music).unwrap();
        let track = library.tracks().unwrap()[0].id;
        let first = library.enqueue(track).unwrap();
        let second = library.enqueue(track).unwrap();
        library.set_current(first).unwrap();
        library.set_favorite(track, true).unwrap();
        library.create_playlist("Favorites").unwrap();
        let playlist = library.playlists().unwrap()[0].id;
        library.add_to_playlist(playlist, track).unwrap();
        library.add_to_playlist(playlist, track).unwrap();
        drop(library);
        let library = Library::open(&database).unwrap();
        let queue = library.queue().unwrap();
        assert_eq!(
            queue.iter().map(|item| item.id).collect::<Vec<_>>(),
            vec![first, second]
        );
        assert!(queue[0].current);
        assert!(!queue[1].current);
        assert_eq!(library.favorites().unwrap(), vec![track]);
        assert_eq!(library.playlist_tracks(playlist).unwrap().len(), 2);
        assert!(library.remove_queue(first, false).is_err());
        library.remove_queue(second, false).unwrap();
        library.remove_queue(first, true).unwrap();
        assert!(library.queue().unwrap().is_empty());
        let entry = library.playlist_tracks(playlist).unwrap()[0].0;
        library.remove_playlist_track(entry).unwrap();
        assert_eq!(library.playlist_tracks(playlist).unwrap().len(), 1);
        library.delete_playlist(playlist).unwrap();
        assert!(library.playlist_tracks(playlist).unwrap().is_empty());
        library.set_favorite(track, false).unwrap();
        assert!(library.favorites().unwrap().is_empty());
    }

    #[test]
    fn play_next_inserts_after_current_or_at_front() {
        let temp = tempfile::tempdir().unwrap();
        let library = Library::open(&temp.path().join("library.sqlite")).unwrap();
        library
            .connection
            .execute_batch(
                "INSERT INTO tracks (id, path, title, artist, album, genre, duration, available)
             VALUES (1, '/one', 'One', '', '', '', 0, 1),
                    (2, '/two', 'Two', '', '', '', 0, 1),
                    (3, '/three', 'Three', '', '', '', 0, 1);",
            )
            .unwrap();
        library.enqueue_next(1).unwrap();
        library.enqueue(2).unwrap();
        library.enqueue_next(3).unwrap();
        assert_eq!(
            library
                .queue()
                .unwrap()
                .iter()
                .map(|item| item.track_id)
                .collect::<Vec<_>>(),
            vec![3, 1, 2]
        );
        let current = library.queue().unwrap()[1].id;
        library.set_current(current).unwrap();
        library.enqueue_next(3).unwrap();
        library.enqueue_next(2).unwrap();
        let queue = library.queue().unwrap();
        assert_eq!(
            queue.iter().map(|item| item.track_id).collect::<Vec<_>>(),
            vec![3, 1, 2, 3, 2]
        );
        assert!(queue[1].current);
        assert!(library.enqueue_next(999).is_err());
        assert_eq!(library.queue().unwrap().len(), 5);
    }

    #[test]
    fn removing_track_clears_references_but_keeps_file() {
        let temp = tempfile::tempdir().unwrap();
        let music = temp.path().join("music");
        std::fs::create_dir(&music).unwrap();
        let song = music.join("song.flac");
        tagged_flac(&song);
        let mut library = Library::open(&temp.path().join("library.sqlite")).unwrap();
        library.scan(&music).unwrap();
        let track = library.tracks().unwrap()[0].id;
        let queued = library.enqueue(track).unwrap();
        library.enqueue(track).unwrap();
        library.set_current(queued).unwrap();
        library.set_favorite(track, true).unwrap();
        library.create_playlist("Test").unwrap();
        let playlist = library.playlists().unwrap()[0].id;
        library.add_to_playlist(playlist, track).unwrap();
        library.add_to_playlist(playlist, track).unwrap();
        library.remove_track(track).unwrap();
        assert!(song.exists());
        assert!(library.tracks().unwrap().is_empty());
        assert!(library.queue().unwrap().is_empty());
        assert!(library.favorites().unwrap().is_empty());
        assert!(library.playlist_tracks(playlist).unwrap().is_empty());
        assert!(library.remove_track(track).is_err());
        library.scan(&music).unwrap();
        assert_eq!(library.tracks().unwrap().len(), 1);
    }

    #[test]
    fn collection_queue_is_atomic_ordered_and_persistent() {
        let temp = tempfile::tempdir().unwrap();
        let database = temp.path().join("library.sqlite");
        let library = Library::open(&database).unwrap();
        library
            .connection
            .execute_batch(
                "INSERT INTO tracks (id, path, title, artist, album, genre, duration, available)
             VALUES (1, '/one', 'One', '', '', '', 0, 1),
                    (2, '/two', 'Two', '', '', '', 0, 1);",
            )
            .unwrap();
        let old = library.enqueue(1).unwrap();
        library.set_current(old).unwrap();

        library.queue_collection(&[2, 1, 2], 2, false).unwrap();
        let items = library.queue().unwrap();
        assert_eq!(
            items.iter().map(|item| item.track_id).collect::<Vec<_>>(),
            vec![1, 2, 1, 2]
        );
        assert_eq!(items.iter().position(|item| item.current), Some(3));
        assert!(library.queue_collection(&[1, 999], 0, true).is_err());
        assert!(library.queue_collection(&[1], 1, true).is_err());
        assert_eq!(library.queue().unwrap().len(), 4);
        assert_eq!(
            library
                .queue()
                .unwrap()
                .iter()
                .position(|item| item.current),
            Some(3)
        );

        library.queue_collection(&[2, 1, 2], 1, true).unwrap();
        drop(library);
        let reopened = Library::open(&database).unwrap();
        let items = reopened.queue().unwrap();
        assert_eq!(
            items.iter().map(|item| item.track_id).collect::<Vec<_>>(),
            vec![2, 1, 2]
        );
        assert_eq!(items.iter().position(|item| item.current), Some(1));
    }

    #[test]
    fn migrates_existing_v1_database() {
        let temp = tempfile::tempdir().unwrap();
        let database = temp.path().join("library.sqlite");
        let connection = Connection::open(&database).unwrap();
        connection.execute_batch("CREATE TABLE tracks(id INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE, title TEXT NOT NULL, artist TEXT NOT NULL, album TEXT NOT NULL, genre TEXT NOT NULL, duration REAL NOT NULL, available INTEGER NOT NULL, artwork BLOB, artwork_mime TEXT); INSERT INTO tracks VALUES (42,'/missing','Existing','','','',0,0,NULL,NULL); PRAGMA user_version=1;").unwrap();
        drop(connection);
        let library = Library::open(&database).unwrap();
        assert_eq!(library.tracks().unwrap()[0].id, 42);
        assert!(library.queue().unwrap().is_empty());
        assert!(library.playlists().unwrap().is_empty());
    }
}
