#[cfg(target_os = "macos")]
mod platform {
    use coreaudio_sys::{
        kAudioDevicePropertyHogMode, kAudioHardwarePropertyDefaultOutputDevice,
        kAudioObjectPropertyElementMain, kAudioObjectPropertyScopeGlobal, kAudioObjectSystemObject,
        AudioObjectGetPropertyData, AudioObjectPropertyAddress, AudioObjectSetPropertyData,
    };
    use std::{mem, ptr};

    fn address(selector: u32) -> AudioObjectPropertyAddress {
        AudioObjectPropertyAddress {
            mSelector: selector,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain,
        }
    }

    fn get<T: Copy + Default>(
        object: u32,
        property: &AudioObjectPropertyAddress,
    ) -> Result<T, String> {
        let mut value = T::default();
        let mut size = mem::size_of::<T>() as u32;
        // CoreAudio writes a value of the size and type required by the queried property.
        let status = unsafe {
            AudioObjectGetPropertyData(
                object,
                property,
                0,
                ptr::null(),
                &mut size,
                (&mut value as *mut T).cast(),
            )
        };
        if status != 0 || size != mem::size_of::<T>() as u32 {
            return Err(format!("CoreAudio property read failed ({status})"));
        }
        Ok(value)
    }

    fn toggle_hog(device: u32) -> Result<i32, String> {
        let mut owner = -1_i32;
        // Hog mode toggles ownership and writes the resulting owner into the supplied value.
        let status = unsafe {
            AudioObjectSetPropertyData(
                device,
                &address(kAudioDevicePropertyHogMode),
                0,
                ptr::null(),
                mem::size_of::<i32>() as u32,
                (&mut owner as *mut i32).cast(),
            )
        };
        if status != 0 {
            return Err(format!("Cannot change exclusive device access ({status})"));
        }
        Ok(owner)
    }

    pub fn default_output_id() -> Result<u32, String> {
        let device = get(
            kAudioObjectSystemObject,
            &address(kAudioHardwarePropertyDefaultOutputDevice),
        )?;
        if device == 0 {
            return Err("No default audio output device".into());
        }
        Ok(device)
    }

    pub struct ExclusiveDevice {
        device: u32,
        held: bool,
    }

    impl ExclusiveDevice {
        pub fn acquire(expected_device: u32) -> Result<Self, String> {
            let device = default_output_id()?;
            if device != expected_device {
                return Err("The default output device changed".into());
            }
            let owner: i32 = get(device, &address(kAudioDevicePropertyHogMode))?;
            if owner != -1 {
                return Err("Audio device is already exclusively owned".into());
            }
            let new_owner = toggle_hog(device)?;
            if new_owner != std::process::id() as i32 {
                return Err("Audio device did not grant exclusive access".into());
            }
            Ok(Self { device, held: true })
        }

        pub fn is_default(&self) -> Result<bool, String> {
            Ok(default_output_id()? == self.device)
        }

        pub fn is_held(&self) -> Result<bool, String> {
            let owner: i32 = get(self.device, &address(kAudioDevicePropertyHogMode))?;
            Ok(owner == std::process::id() as i32)
        }

        pub fn release(&mut self) -> Result<(), String> {
            if !self.held {
                return Ok(());
            }
            let owner: i32 = get(self.device, &address(kAudioDevicePropertyHogMode))?;
            if owner == std::process::id() as i32 {
                let new_owner = toggle_hog(self.device)?;
                if new_owner == std::process::id() as i32 {
                    return Err("Audio device did not release exclusive access".into());
                }
            }
            self.held = false;
            Ok(())
        }
    }

    impl Drop for ExclusiveDevice {
        fn drop(&mut self) {
            if let Err(error) = self.release() {
                eprintln!("Cannot release exclusive audio device: {error}");
            }
        }
    }
}

#[cfg(target_os = "macos")]
pub use platform::{default_output_id, ExclusiveDevice};

#[cfg(not(target_os = "macos"))]
pub fn default_output_id() -> Result<u32, String> {
    Err("Exclusive output is only supported on macOS".into())
}

#[cfg(not(target_os = "macos"))]
pub struct ExclusiveDevice;

#[cfg(not(target_os = "macos"))]
impl ExclusiveDevice {
    pub fn acquire(_expected_device: u32) -> Result<Self, String> {
        Err("Exclusive output is only supported on macOS".into())
    }

    pub fn is_default(&self) -> Result<bool, String> {
        Ok(false)
    }

    pub fn is_held(&self) -> Result<bool, String> {
        Ok(false)
    }

    pub fn release(&mut self) -> Result<(), String> {
        Ok(())
    }
}
