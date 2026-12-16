use crate::decoder::Decoder;
use crate::exclusive::{default_output_id, ExclusiveDevice};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, SampleFormat, SizedSample, Stream, StreamConfig};
use rtrb::{Consumer, RingBuffer};
use serde::Serialize;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackState {
    pub status: &'static str,
    pub title: Option<String>,
    pub track_id: Option<i64>,
    pub position: f64,
    pub duration: f64,
    pub error: Option<String>,
    pub bit_perfect_requested: bool,
    pub output_mode: &'static str,
    pub output_detail: Option<String>,
}

struct Clock {
    paused: AtomicBool,
    cancelled: AtomicBool,
    finished: AtomicBool,
    samples_played: AtomicU64,
    sample_rate: AtomicU32,
    channels: AtomicU32,
    error: Mutex<Option<String>>,
}

impl Clock {
    fn new(paused: bool) -> Self {
        Self {
            paused: AtomicBool::new(paused),
            cancelled: AtomicBool::new(false),
            finished: AtomicBool::new(false),
            samples_played: AtomicU64::new(0),
            sample_rate: AtomicU32::new(0),
            channels: AtomicU32::new(0),
            error: Mutex::new(None),
        }
    }
}

struct Worker {
    clock: Arc<Clock>,
    thread: JoinHandle<()>,
    start_position: f64,
    output_mode: &'static str,
    output_detail: Option<String>,
    completion_handled: bool,
}

#[derive(Default)]
pub struct Player {
    file: Option<PathBuf>,
    title: Option<String>,
    track_id: Option<i64>,
    duration: f64,
    worker: Option<Worker>,
    bit_perfect_requested: bool,
}

impl Player {
    pub fn set_bit_perfect(&mut self, enabled: bool) -> Result<(), String> {
        if self
            .worker
            .as_ref()
            .is_some_and(|worker| !worker.clock.finished.load(Ordering::Acquire))
        {
            return Err("Stop playback before changing the output mode".into());
        }
        self.bit_perfect_requested = enabled;
        Ok(())
    }

    fn stop_worker(&mut self) -> Result<(), String> {
        if let Some(worker) = self.worker.take() {
            worker.clock.cancelled.store(true, Ordering::Release);
            worker.thread.join().map_err(|_| "Audio worker crashed")?;
        }
        Ok(())
    }

    pub fn select(&mut self, path: PathBuf) -> Result<(), String> {
        self.select_with_id(path, None)
    }

    pub fn select_with_id(&mut self, path: PathBuf, track_id: Option<i64>) -> Result<(), String> {
        let decoder = Decoder::open(&path)?;
        let title = path
            .file_name()
            .ok_or("Selected file has no name")?
            .to_string_lossy()
            .into_owned();
        self.stop_worker()?;
        self.duration = decoder.duration();
        self.title = Some(title);
        self.track_id = track_id;
        self.file = Some(path);
        Ok(())
    }

    pub fn play(&mut self) -> Result<(), String> {
        if let Some(worker) = &self.worker {
            if !worker.clock.finished.load(Ordering::Acquire) {
                worker.clock.paused.store(false, Ordering::Release);
                return Ok(());
            }
        }
        self.start(0.0, false)
    }

    pub fn pause(&mut self) -> Result<(), String> {
        let worker = self.worker.as_ref().ok_or("Nothing is playing")?;
        if worker.clock.finished.load(Ordering::Acquire) {
            return Err("Playback has already stopped".into());
        }
        worker.clock.paused.store(true, Ordering::Release);
        Ok(())
    }

    pub fn stop(&mut self) -> Result<(), String> {
        self.stop_worker()
    }

    pub fn clear(&mut self) -> Result<(), String> {
        self.stop_worker()?;
        self.file = None;
        self.title = None;
        self.track_id = None;
        self.duration = 0.0;
        Ok(())
    }

    pub fn seek(&mut self, position: f64) -> Result<(), String> {
        if !position.is_finite()
            || position < 0.0
            || (self.duration > 0.0 && position > self.duration)
        {
            return Err("Seek position is outside the track".into());
        }
        let paused = self.worker.as_ref().is_none_or(|worker| {
            worker.clock.paused.load(Ordering::Acquire)
                || worker.clock.finished.load(Ordering::Acquire)
        });
        self.start(position, paused)
    }

    fn start(&mut self, position: f64, paused: bool) -> Result<(), String> {
        let path = self.file.clone().ok_or("Select an audio file first")?;
        self.stop_worker()?;
        let clock = Arc::new(Clock::new(paused));
        let worker_clock = Arc::clone(&clock);
        let (ready_tx, ready_rx) = mpsc::sync_channel(1);
        let prefer_exact = self.bit_perfect_requested;
        let thread = thread::spawn(move || {
            let result = run_audio(path, position, prefer_exact, &worker_clock, &ready_tx);
            if let Err(error) = result {
                let _ = ready_tx.try_send(Err(error.clone()));
                eprintln!("{error}");
                if let Ok(mut stored) = worker_clock.error.lock() {
                    *stored = Some(error);
                } else {
                    eprintln!("Cannot store playback error");
                }
            }
            worker_clock.finished.store(true, Ordering::Release);
        });
        match ready_rx.recv() {
            Ok(Ok((output_mode, output_detail))) => {
                self.worker = Some(Worker {
                    clock,
                    thread,
                    start_position: position,
                    output_mode,
                    output_detail,
                    completion_handled: false,
                });
                Ok(())
            }
            Ok(Err(error)) => {
                thread.join().map_err(|_| "Audio worker crashed")?;
                Err(error)
            }
            Err(_) => {
                thread.join().map_err(|_| "Audio worker crashed")?;
                Err("Audio worker stopped before starting".into())
            }
        }
    }

    pub fn take_completed(&mut self) -> Result<bool, String> {
        let Some(worker) = self.worker.as_mut() else {
            return Ok(false);
        };
        if worker.completion_handled || !worker.clock.finished.load(Ordering::Acquire) {
            return Ok(false);
        }
        worker.completion_handled = true;
        let error = worker
            .clock
            .error
            .lock()
            .map_err(|_| "Playback error state is unavailable")?;
        Ok(error.is_none())
    }

    pub fn snapshot(&self) -> PlaybackState {
        let Some(worker) = &self.worker else {
            return PlaybackState {
                status: "stopped",
                title: self.title.clone(),
                track_id: self.track_id,
                position: 0.0,
                duration: self.duration,
                error: None,
                bit_perfect_requested: self.bit_perfect_requested,
                output_mode: "stopped",
                output_detail: None,
            };
        };
        let finished = worker.clock.finished.load(Ordering::Acquire);
        let rate = worker.clock.sample_rate.load(Ordering::Acquire);
        let channels = worker.clock.channels.load(Ordering::Acquire);
        let played = worker.clock.samples_played.load(Ordering::Acquire);
        let position = if rate == 0 || channels == 0 {
            worker.start_position
        } else {
            worker.start_position + played as f64 / (f64::from(rate) * f64::from(channels))
        };
        PlaybackState {
            status: if finished {
                "stopped"
            } else if worker.clock.paused.load(Ordering::Acquire) {
                "paused"
            } else {
                "playing"
            },
            title: self.title.clone(),
            track_id: self.track_id,
            position: if self.duration > 0.0 {
                position.min(self.duration)
            } else {
                position
            },
            duration: self.duration,
            error: match worker.clock.error.lock() {
                Ok(error) => error.clone(),
                Err(_) => Some("Playback error state is unavailable".into()),
            },
            bit_perfect_requested: self.bit_perfect_requested,
            output_mode: if finished {
                "stopped"
            } else {
                worker.output_mode
            },
            output_detail: if finished {
                None
            } else {
                worker.output_detail.clone()
            },
        }
    }
}

impl Drop for Player {
    fn drop(&mut self) {
        if let Err(error) = self.stop_worker() {
            eprintln!("{error}");
        }
    }
}

fn run_audio(
    path: PathBuf,
    position: f64,
    prefer_exact: bool,
    clock: &Arc<Clock>,
    ready: &mpsc::SyncSender<Result<(&'static str, Option<String>), String>>,
) -> Result<(), String> {
    let decoder = Decoder::open(&path)?;
    let expected_device = prefer_exact.then(default_output_id);
    let device = cpal::default_host()
        .default_output_device()
        .ok_or("No audio output device is available")?;
    let supported = device
        .default_output_config()
        .map_err(|e| format!("Cannot configure audio device: {e}"))?;
    let format = supported.sample_format();
    let config: StreamConfig = supported.into();
    let mut detail = None;
    let mut exclusive = None;
    let mut exact = false;
    if prefer_exact {
        if format != SampleFormat::F32
            || !decoder.supports_exact_s16(config.sample_rate.0, config.channels)
        {
            detail = Some("Source and device must match at the current sample rate and channel count, with 16-bit decoded audio and float output.".into());
        } else {
            let acquisition = expected_device
                .expect("device lookup exists for best-effort mode")
                .and_then(ExclusiveDevice::acquire);
            match acquisition {
                Ok(mut guard) => match guard.is_default() {
                    Ok(true) => {
                        exact = true;
                        exclusive = Some(guard);
                    }
                    Ok(false) => {
                        guard.release()?;
                        detail =
                            Some("The default output device changed; using shared output.".into())
                    }
                    Err(error) => {
                        guard.release()?;
                        detail = Some(format!("Cannot verify output device: {error}"));
                    }
                },
                Err(error) => detail = Some(format!("Exclusive output unavailable: {error}")),
            }
        }
    }
    let capacity = config.sample_rate.0 as usize * usize::from(config.channels) / 2;
    clock
        .sample_rate
        .store(config.sample_rate.0, Ordering::Release);
    clock
        .channels
        .store(u32::from(config.channels), Ordering::Release);
    let (mut producer, mut stream) = match output_stream(&device, &config, format, clock, capacity)
    {
        Ok(output) => output,
        Err(error) if exact => {
            if let Some(mut guard) = exclusive.take() {
                guard.release()?;
            }
            exact = false;
            detail = Some(format!("Exclusive output could not start: {error}"));
            output_stream(&device, &config, format, clock, capacity)?
        }
        Err(error) => return Err(error),
    };
    if let Some(guard) = exclusive.as_ref() {
        let ownership = guard.is_held();
        if !matches!(ownership, Ok(true)) {
            drop(stream);
            if let Some(mut guard) = exclusive.take() {
                guard.release()?;
            }
            exact = false;
            detail = Some(match ownership {
                Ok(_) => "Exclusive access was lost during startup.".into(),
                Err(error) => format!("Cannot verify exclusive access: {error}"),
            });
            (producer, stream) = output_stream(&device, &config, format, clock, capacity)?;
        }
    }
    let output_mode = if exact {
        "exclusive_unverified"
    } else if prefer_exact {
        "fallback"
    } else {
        "shared"
    };
    if exact {
        detail = Some("16-bit sample conversion is lossless; hardware processing and uninterrupted delivery are not verified.".into());
    }
    ready
        .send(Ok((output_mode, detail)))
        .map_err(|e| format!("Cannot report audio startup: {e}"))?;

    let mut next_ownership_check = Instant::now();
    let mut check_ownership = || -> Result<(), String> {
        if let Some(guard) = exclusive.as_ref() {
            if Instant::now() >= next_ownership_check {
                if !guard.is_held()? {
                    return Err("Exclusive audio access was lost during playback".into());
                }
                next_ownership_check = Instant::now() + Duration::from_millis(250);
            }
        }
        Ok(())
    };
    decoder.decode(
        config.sample_rate.0,
        config.channels,
        position,
        exact,
        |samples| {
            check_ownership()?;
            for &sample in samples {
                while producer.is_full() {
                    if clock.cancelled.load(Ordering::Acquire) {
                        return Ok(false);
                    }
                    check_ownership()?;
                    thread::sleep(Duration::from_millis(5));
                }
                if clock.cancelled.load(Ordering::Acquire) {
                    return Ok(false);
                }
                producer
                    .push(sample)
                    .map_err(|_| "Audio buffer unexpectedly full")?;
            }
            Ok(!clock.cancelled.load(Ordering::Acquire))
        },
    )?;
    while producer.slots() != capacity && !clock.cancelled.load(Ordering::Acquire) {
        check_ownership()?;
        thread::sleep(Duration::from_millis(5));
    }
    drop(check_ownership);
    drop(stream);
    if let Some(mut guard) = exclusive {
        guard.release()?;
    }
    Ok(())
}

fn output_stream(
    device: &cpal::Device,
    config: &StreamConfig,
    format: SampleFormat,
    clock: &Arc<Clock>,
    capacity: usize,
) -> Result<(rtrb::Producer<f32>, Stream), String> {
    let (producer, consumer) = RingBuffer::new(capacity);
    let stream = match format {
        SampleFormat::F32 => make_stream::<f32>(device, config, consumer, clock)?,
        SampleFormat::I16 => make_stream::<i16>(device, config, consumer, clock)?,
        SampleFormat::U16 => make_stream::<u16>(device, config, consumer, clock)?,
        _ => return Err(format!("Unsupported audio output format: {format}")),
    };
    stream
        .play()
        .map_err(|error| format!("Cannot start audio output: {error}"))?;
    Ok((producer, stream))
}

fn make_stream<T>(
    device: &cpal::Device,
    config: &StreamConfig,
    mut consumer: Consumer<f32>,
    clock: &Arc<Clock>,
) -> Result<Stream, String>
where
    T: SizedSample + FromSample<f32>,
{
    let playback_clock = Arc::clone(clock);
    let error_clock = Arc::clone(clock);
    device
        .build_output_stream(
            config,
            move |data: &mut [T], _| {
                let mut played = 0;
                let paused = playback_clock.paused.load(Ordering::Acquire);
                for sample in data {
                    let value = if paused {
                        0.0
                    } else if let Ok(value) = consumer.pop() {
                        played += 1;
                        value
                    } else {
                        0.0
                    };
                    *sample = T::from_sample(value);
                }
                playback_clock
                    .samples_played
                    .fetch_add(played, Ordering::Relaxed);
            },
            move |error| {
                let message = format!("Audio device error: {error}");
                eprintln!("{message}");
                if let Ok(mut stored) = error_clock.error.lock() {
                    *stored = Some(message);
                }
                error_clock.cancelled.store(true, Ordering::Release);
            },
            None,
        )
        .map_err(|e| format!("Cannot open audio output: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    #[test]
    fn completion_is_consumed_once_and_errors_do_not_advance() {
        let mut player = Player::default();
        let clock = Arc::new(Clock::new(false));
        player.worker = Some(Worker {
            clock: Arc::clone(&clock),
            thread: thread::spawn(|| {}),
            start_position: 0.0,
            output_mode: "shared",
            output_detail: None,
            completion_handled: false,
        });
        assert!(!player.take_completed().unwrap());
        clock.finished.store(true, Ordering::Release);
        assert!(player.take_completed().unwrap());
        assert!(!player.take_completed().unwrap());
        player.worker.as_mut().unwrap().completion_handled = false;
        *clock.error.lock().unwrap() = Some("decoder failed".into());
        assert!(!player.take_completed().unwrap());
        assert!(!player.take_completed().unwrap());
        player.stop().unwrap();
    }

    #[test]
    fn clearing_selection_stops_worker_and_prevents_replay() {
        let mut player = Player::default();
        player.file = Some(PathBuf::from("/music/song.flac"));
        player.title = Some("song.flac".into());
        player.track_id = Some(12);
        player.duration = 42.0;
        player.bit_perfect_requested = true;
        player.worker = Some(Worker {
            clock: Arc::new(Clock::new(false)),
            thread: thread::spawn(|| {}),
            start_position: 0.0,
            output_mode: "shared",
            output_detail: None,
            completion_handled: false,
        });
        player.clear().unwrap();
        let state = player.snapshot();
        assert_eq!(state.status, "stopped");
        assert!(state.title.is_none());
        assert!(state.track_id.is_none());
        assert_eq!(state.duration, 0.0);
        assert!(state.bit_perfect_requested);
        assert!(player.play().is_err());
    }

    #[test]
    #[ignore = "requires a working audio output device"]
    fn plays_pauses_seeks_and_stops() {
        ffmpeg_next::init().unwrap();
        let file = crate::decoder::tests::wav(48_000, 0);
        let mut player = Player::default();
        player.select(file.path().to_path_buf()).unwrap();
        player.play().unwrap();
        let deadline = Instant::now() + Duration::from_secs(3);
        while player.snapshot().position < 0.1 && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(10));
        }
        assert!(
            player.snapshot().position >= 0.1,
            "audio output did not advance"
        );
        player.pause().unwrap();
        thread::sleep(Duration::from_millis(100));
        let paused = player.snapshot();
        thread::sleep(Duration::from_millis(100));
        assert_eq!(player.snapshot().position, paused.position);
        player.seek(0.5).unwrap();
        let sought = player.snapshot();
        assert_eq!(sought.status, "paused");
        assert!((sought.position - 0.5).abs() < 0.001);
        player.play().unwrap();
        let deadline = Instant::now() + Duration::from_secs(3);
        while player.snapshot().position < 0.6 && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(10));
        }
        assert!(
            player.snapshot().position >= 0.6,
            "playback did not resume after seeking"
        );
        player.stop().unwrap();
        assert_eq!(player.snapshot().status, "stopped");
        assert_eq!(player.snapshot().position, 0.0);
    }
}
