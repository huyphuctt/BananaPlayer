use ffmpeg::{
    codec, format, frame, media,
    software::resampling,
    util::format::sample::{Sample, Type},
    ChannelLayout,
};
use ffmpeg_next as ffmpeg;
use std::path::Path;

pub struct Decoder {
    input: format::context::Input,
    decoder: codec::decoder::Audio,
    stream_index: usize,
    duration: f64,
}

impl Decoder {
    pub fn open(path: &Path) -> Result<Self, String> {
        let input = format::input(path).map_err(|e| format!("Cannot open audio file: {e}"))?;
        let stream = input
            .streams()
            .best(media::Type::Audio)
            .ok_or("The selected file has no audio stream")?;
        let stream_index = stream.index();
        let decoder = codec::context::Context::from_parameters(stream.parameters())
            .and_then(|context| context.decoder().audio())
            .map_err(|e| format!("Cannot initialize audio decoder: {e}"))?;
        let duration = (input.duration().max(0) as f64) / f64::from(ffmpeg::ffi::AV_TIME_BASE);
        Ok(Self {
            input,
            decoder,
            stream_index,
            duration,
        })
    }

    pub fn duration(&self) -> f64 {
        self.duration
    }

    pub fn supports_exact_s16(&self, rate: u32, channels: u16) -> bool {
        let layout = self.decoder.channel_layout();
        matches!(self.decoder.format(), Sample::I16(_))
            && self.decoder.rate() == rate
            && self.decoder.channels() == channels
            && (channels == 1 || channels == 2)
            && (layout.is_empty() || layout == ChannelLayout::default(i32::from(channels)))
    }

    pub fn decode(
        mut self,
        output_rate: u32,
        output_channels: u16,
        start_seconds: f64,
        exact_s16: bool,
        mut output: impl FnMut(&[f32]) -> Result<bool, String>,
    ) -> Result<(), String> {
        if exact_s16 && !self.supports_exact_s16(output_rate, output_channels) {
            return Err("Source format cannot use exact 16-bit output".into());
        }
        let source_layout = if self.decoder.channel_layout().is_empty() {
            ChannelLayout::default(i32::from(self.decoder.channels()))
        } else {
            self.decoder.channel_layout()
        };
        let output_layout = ChannelLayout::default(i32::from(output_channels));
        if source_layout.is_empty() || output_layout.is_empty() {
            return Err("Unsupported audio channel layout".into());
        }
        let input_rate = self.decoder.rate();
        let input_format = self.decoder.format();
        if input_rate == 0 || output_rate == 0 {
            return Err("Invalid audio sample rate".into());
        }
        let mut resampler = if exact_s16 {
            None
        } else {
            Some(
                resampling::Context::get(
                    self.decoder.format(),
                    source_layout,
                    input_rate,
                    Sample::F32(Type::Packed),
                    output_layout,
                    output_rate,
                )
                .map_err(|e| format!("Cannot configure audio conversion: {e}"))?,
            )
        };
        let mut skip_samples =
            (start_seconds * f64::from(output_rate)).round() as u64 * u64::from(output_channels);
        let mut forward = |samples: &[f32]| -> Result<bool, String> {
            let skipped = skip_samples.min(samples.len() as u64) as usize;
            skip_samples -= skipped as u64;
            output(&samples[skipped..])
        };

        let mut drain = |decoder: &mut codec::decoder::Audio| -> Result<bool, String> {
            loop {
                let mut decoded = frame::Audio::empty();
                match decoder.receive_frame(&mut decoded) {
                    Ok(()) => {}
                    Err(ffmpeg::Error::Other { errno }) if errno == ffmpeg::error::EAGAIN => {
                        return Ok(true)
                    }
                    Err(ffmpeg::Error::Eof) => return Ok(true),
                    Err(e) => return Err(format!("Audio decoding failed: {e}")),
                }
                if decoded.channel_layout().is_empty() {
                    decoded.set_channel_layout(source_layout);
                }
                if exact_s16 {
                    if decoded.format() != input_format
                        || decoded.rate() != input_rate
                        || decoded.channels() != output_channels
                        || decoded.channel_layout() != source_layout
                    {
                        return Err("Audio format changed during exact playback".into());
                    }
                    if !forward(&exact_samples(&decoded)?)? {
                        return Ok(false);
                    }
                    continue;
                }
                let capacity = ((decoded.samples() as u64 * u64::from(output_rate))
                    .div_ceil(u64::from(input_rate)) as usize)
                    + 256;
                let mut converted =
                    frame::Audio::new(Sample::F32(Type::Packed), capacity, output_layout);
                converted.set_rate(output_rate);
                resampler
                    .as_mut()
                    .expect("resampler exists for normal playback")
                    .run(&decoded, &mut converted)
                    .map_err(|e| format!("Audio conversion failed: {e}"))?;
                let sample_count = converted.samples() * usize::from(output_channels);
                let bytes = converted.data(0);
                if bytes.len() < sample_count * 4 {
                    return Err("FFmpeg returned an incomplete audio frame".into());
                }
                let samples: Vec<f32> = bytes[..sample_count * 4]
                    .as_chunks::<4>()
                    .0
                    .iter()
                    .map(|value| f32::from_ne_bytes(*value))
                    .collect();
                if !forward(&samples)? {
                    return Ok(false);
                }
            }
        };

        let mut packet = ffmpeg::Packet::empty();
        loop {
            match packet.read(&mut self.input) {
                Ok(()) if packet.stream() == self.stream_index => {
                    self.decoder
                        .send_packet(&packet)
                        .map_err(|e| format!("Cannot submit audio packet: {e}"))?;
                    if !drain(&mut self.decoder)? {
                        return Ok(());
                    }
                }
                Ok(()) => {}
                Err(ffmpeg::Error::Eof) => break,
                Err(e) => return Err(format!("Cannot read audio packet: {e}")),
            }
        }
        self.decoder
            .send_eof()
            .map_err(|e| format!("Cannot finish audio decoding: {e}"))?;
        if !drain(&mut self.decoder)? {
            return Ok(());
        }
        drop(drain);
        while let Some(resampler) = resampler.as_mut() {
            let mut converted = frame::Audio::new(Sample::F32(Type::Packed), 4096, output_layout);
            converted.set_rate(output_rate);
            resampler
                .flush(&mut converted)
                .map_err(|e| format!("Cannot flush audio conversion: {e}"))?;
            let sample_count = converted.samples() * usize::from(output_channels);
            let bytes = converted.data(0);
            if bytes.len() < sample_count * 4 {
                return Err("FFmpeg returned an incomplete audio frame".into());
            }
            let samples: Vec<f32> = bytes[..sample_count * 4]
                .as_chunks::<4>()
                .0
                .iter()
                .map(|value| f32::from_ne_bytes(*value))
                .collect();
            if samples.is_empty() || !forward(&samples)? {
                break;
            }
        }
        Ok(())
    }
}

fn exact_samples(frame: &frame::Audio) -> Result<Vec<f32>, String> {
    let channels = usize::from(frame.channels());
    let count = frame.samples();
    let mut samples = Vec::with_capacity(count * channels);
    match frame.format() {
        Sample::I16(Type::Packed) => {
            let bytes = frame.data(0);
            if bytes.len() < count * channels * 2 {
                return Err("Incomplete 16-bit audio frame".into());
            }
            for value in bytes[..count * channels * 2].as_chunks::<2>().0 {
                samples.push(f32::from(i16::from_ne_bytes(*value)) / 32768.0);
            }
        }
        Sample::I16(Type::Planar) => {
            for index in 0..count {
                for channel in 0..channels {
                    samples.push(f32::from(frame.plane::<i16>(channel)[index]) / 32768.0);
                }
            }
        }
        _ => return Err("Unsupported exact audio format".into()),
    }
    Ok(samples)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::io::Write;

    pub(crate) fn wav(sample_rate: u32, sample: i16) -> tempfile::NamedTempFile {
        let mut file = tempfile::Builder::new().suffix(".wav").tempfile().unwrap();
        let frames = sample_rate;
        let data_size = frames * 2;
        file.write_all(b"RIFF").unwrap();
        file.write_all(&(36 + data_size).to_le_bytes()).unwrap();
        file.write_all(b"WAVEfmt ").unwrap();
        file.write_all(&16_u32.to_le_bytes()).unwrap();
        file.write_all(&1_u16.to_le_bytes()).unwrap();
        file.write_all(&1_u16.to_le_bytes()).unwrap();
        file.write_all(&sample_rate.to_le_bytes()).unwrap();
        file.write_all(&(sample_rate * 2).to_le_bytes()).unwrap();
        file.write_all(&2_u16.to_le_bytes()).unwrap();
        file.write_all(&16_u16.to_le_bytes()).unwrap();
        file.write_all(b"data").unwrap();
        file.write_all(&data_size.to_le_bytes()).unwrap();
        for _ in 0..frames {
            file.write_all(&sample.to_le_bytes()).unwrap();
        }
        file.flush().unwrap();
        file
    }

    #[test]
    fn decodes_and_resamples_complete_audio() {
        ffmpeg::init().unwrap();
        let file = wav(44_100, 8192);
        let decoder = Decoder::open(file.path()).unwrap();
        assert!((decoder.duration() - 1.0).abs() < 0.001);
        let mut samples = Vec::new();
        decoder
            .decode(48_000, 2, 0.0, false, |chunk| {
                samples.extend_from_slice(chunk);
                Ok(true)
            })
            .unwrap();
        assert_eq!(samples.len(), 48_000 * 2);
        assert!(samples.iter().all(|sample| sample.is_finite()));
        assert!(samples.iter().any(|sample| *sample > 0.1));
    }

    #[test]
    fn skips_to_requested_position() {
        ffmpeg::init().unwrap();
        let file = wav(48_000, 8192);
        let decoder = Decoder::open(file.path()).unwrap();
        let mut count = 0;
        decoder
            .decode(48_000, 2, 0.75, false, |chunk| {
                count += chunk.len();
                Ok(true)
            })
            .unwrap();
        assert_eq!(count, 24_000);
    }

    #[test]
    fn decodes_flac() {
        ffmpeg::init().unwrap();
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/tone.flac");
        let decoder = Decoder::open(&path).unwrap();
        let mut count = 0;
        let mut has_audio = false;
        decoder
            .decode(44_100, 1, 0.0, false, |chunk| {
                count += chunk.len();
                has_audio |= chunk.iter().any(|sample| sample.abs() > 0.01);
                Ok(true)
            })
            .unwrap();
        assert_eq!(count, 11_025);
        assert!(has_audio);
    }

    #[test]
    fn exact_path_preserves_s16_samples_and_seek_position() {
        ffmpeg::init().unwrap();
        let file = wav(48_000, -32767);
        let decoder = Decoder::open(file.path()).unwrap();
        assert!(decoder.supports_exact_s16(48_000, 1));
        assert!(!decoder.supports_exact_s16(44_100, 1));
        assert!(!decoder.supports_exact_s16(48_000, 2));
        let mut samples = Vec::new();
        decoder
            .decode(48_000, 1, 0.75, true, |chunk| {
                samples.extend_from_slice(chunk);
                Ok(true)
            })
            .unwrap();
        assert_eq!(samples.len(), 12_000);
        assert!(samples
            .iter()
            .all(|sample| (*sample * 32768.0) as i32 == -32767));
    }

    #[test]
    fn exact_samples_preserve_planar_channel_order_and_extremes() {
        let mut frame = frame::Audio::new(Sample::I16(Type::Planar), 2, ChannelLayout::STEREO);
        frame.plane_mut::<i16>(0).copy_from_slice(&[i16::MIN, 1]);
        frame.plane_mut::<i16>(1).copy_from_slice(&[i16::MAX, -1]);
        let samples = exact_samples(&frame).unwrap();
        let restored: Vec<i32> = samples
            .iter()
            .map(|sample| (*sample * 32768.0) as i32)
            .collect();
        assert_eq!(restored, [i16::MIN as i32, i16::MAX as i32, 1, -1]);
    }
}
