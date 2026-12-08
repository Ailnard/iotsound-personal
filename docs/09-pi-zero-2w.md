# Raspberry Pi Zero 2 W with JustBoom DAC

This fork is tuned for one or more **Raspberry Pi Zero 2 W** with a **JustBoom DAC** (DAC HAT/Zero or Amp HAT/Zero). Every Zero plays on its own (`STANDALONE`), audio sources are **Spotify Connect** and **Bluetooth**.

## What is different from upstream IoTSound

| Topic | Upstream IoTSound | This fork |
| --- | --- | --- |
| Spotify | librespot 0.4.2 (prebuilt image) | librespot 0.8.0, built from source |
| Spotify login | zeroconf or username + password | zeroconf, then cached credentials (password login no longer exists at Spotify) |
| Services | 8 (audio, sound-supervisor, multiroom-server, multiroom-client, bluetooth, airplay, spotify, hostname) | 4 (audio, sound-supervisor, spotify, bluetooth) |
| Default mode | `MULTI_ROOM` on most devices | `STANDALONE` |
| Update strategy | balena default (`download-then-kill`) | `kill-then-download` |

**Why the slim stack:** a Pi Zero 2 W has 512 MB RAM. With all 8 services, RAM and swap fill up completely. The device then becomes so slow that the balena supervisor hangs and updates never finish. With 4 services there is enough free memory.

AirPlay and multi-room are not deleted from the repository, only from `docker-compose.yml`. To get them back (for example on a Pi 3/4), restore the services from the git history of `docker-compose.yml`.

## Setup

### 1. Fleet

Create a fleet with device type **Raspberry Pi Zero 2 W (64bit)** (`raspberrypi0-2w-64`), or with the balena CLI:

```
balena fleet create <fleetName> --type raspberrypi0-2w-64
```

### 2. Fleet-wide configuration

Set these **before** adding devices, so every new Zero picks them up on first boot.

In the balenaCloud dashboard: fleet → **Configuration** → add custom configuration variable:

| Name | Value | Notes |
| --- | --- | --- |
| `BALENA_HOST_CONFIG_dtoverlay` | `justboom-dac` | Same overlay for JustBoom DAC and Amp. Use `justboom-digi` for the Digi HAT. |

### 3. Add devices

Fleet → **Add device** → choose WiFi settings → download the image → flash it to the SD card with [balenaEtcher](https://etcher.balena.io/) → boot the Zero.

A fresh device downloads only the current release, so the first start takes about 10–20 minutes depending on your WiFi.

### 4. Per-device variables

Device → **Device Variables**. Set them all at once and ideally right after the device appears: **every change recreates all containers**, which takes several minutes on a Zero.

| Name | Example | Notes |
| --- | --- | --- |
| `SOUND_DEVICE_NAME` | `iotsound-kitchen` | Name shown in Spotify. Must be unique per Zero. |
| `BLUETOOTH_DEVICE_NAME` | `iotsound-kitchen` | Name shown when pairing via Bluetooth. |
| `SOUND_SPOTIFY_BITRATE` | `320` | Optional: `96`, `160` (default) or `320`. |
| `AUDIO_OUTPUT` | `DAC` | Only needed if audio goes to HDMI instead of the DAC. |
| `SOUND_DISABLE_BLUETOOTH` | `1` | Optional: disable Bluetooth. |

`SOUND_MODE` is not needed: `STANDALONE` is the default in `docker-compose.yml`.

### 5. Deploy

From the repository root:

```
balena push <fleetName>
```

The build runs on balenaCloud builders. Do not build on the Zero itself (`balena build` / local mode): compiling librespot (Rust) needs far more memory than 512 MB. The first build takes 15–30 minutes, later builds use the cache.

## Spotify login

1. Open the Spotify app on a phone or computer **in the same network** and select the Zero as output device.
2. librespot logs in via zeroconf and stores the credentials in the `spotifycache` volume.
3. Optional: set `SOUND_SPOTIFY_USERNAME` to your Spotify username to reuse those cached credentials after restarts.

`SOUND_SPOTIFY_PASSWORD` is ignored: Spotify removed password login, librespot only prints a warning.

Moving a device to another fleet resets its volumes, so you need to select it once again in the Spotify app.

## Checking a device

Dashboard → device → **Terminal** → **Host OS**:

| Check | Command | Expected |
| --- | --- | --- |
| DAC overlay set | `grep -i dtoverlay /mnt/boot/config.txt` | `dtoverlay=justboom-dac` |
| DAC detected | `cat /proc/asound/cards` | `JustBoomDac` / `snd_rpi_justboom_dac` |
| Memory | `free -m` | Swap mostly free |
| Containers | `balena-engine ps -a --format '{{.Names}}\t{{.Status}}'` | 4 app containers `Up` |
| Supervisor log | `journalctl -u balena-supervisor -n 80 --no-pager` | `Device state apply success` |

With the balena CLI (v22+ uses `device` subcommands):

```
balena device logs <uuid> --service spotify --tail
balena device logs <uuid> --service audio --tail
```

In the `audio` log you should see `Detected audio cards: 0 dac JustBoomDac-snd_rpi_justboom_dac` and `Routing 'balena-sound.output' to 'alsa_output.dac.stereo-fallback'`.

## Troubleshooting

**DAC not detected after setting `BALENA_HOST_CONFIG_dtoverlay`**
The overlay is written to `config.txt` but only loaded at boot. Reboot the device (Actions → Reboot).

**Services stay in "Starting" / "Installed", update never finishes**
Check `free -m`. If swap is full, the device is out of memory: stop the app containers so the supervisor can finish, e.g.
`balena-engine stop <container-id> ...` (never stop `balena_supervisor`, `core-next` or `service-relay`). If the device is stuck in a loop, re-flashing with Etcher is often the quickest fix.

**`balena device ssh` says `Permission denied (publickey)`**
Add your SSH public key in balenaCloud (Preferences → SSH Keys, or `balena ssh-key add <name> <path-to-key.pub>`). The dashboard terminal works without a key.

## Known limitations

- **Audiobooks and podcasts:** librespot 0.8.0 cannot always load their context (`context is not available` in the log). After a chapter ends, Play in the app may not react until you select a track again. Music is not affected.
- **Version string:** the log shows `librespot 0.8.0 VERGEN_IDEMPOTENT_OUTPUT`. That is cosmetic: librespot is built from crates.io without git metadata.
- **Hostname:** the `hostname` service was removed, so new devices keep the balenaOS default hostname (first 7 characters of the UUID, e.g. `d592d54`). Devices that ran an older release keep `balena`.
