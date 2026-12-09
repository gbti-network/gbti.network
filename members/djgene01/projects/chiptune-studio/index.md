---
title: 'ChipTune Studio: Compose Retro Game Music by Hand, in Python or over MCP'
slug: chiptune-studio
shortDescription: >-
  A free, open-source Windows studio for writing retro game music on 14 emulated sound chips, with a
  built-in MCP server so Claude can compose, mix and export.
categories:
  - ai
  - mcp
tags:
  - chiptune
  - music
  - game-audio
  - synthesizer
  - mcp
  - python
  - dotnet
platforms:
  - Windows
pricing: free
license: MIT
licenseUrl: https://github.com/djgene01/ChipTuneStudio/blob/main/LICENSE
links:
  - type: download
    url: https://github.com/djgene01/ChipTuneStudio/releases/latest
    label: Download for Windows
    primary: true
    visibility: public
  - type: repository
    url: https://github.com/djgene01/ChipTuneStudio
    visibility: public
  - type: documentation
    url: https://github.com/djgene01/ChipTuneStudio/blob/main/python/chiptune/API.md
    label: Python API reference
    visibility: public
  - type: support
    url: https://github.com/djgene01/ChipTuneStudio/issues
    label: Issues
    visibility: public
icon: ./images/chiptune-studio-icon.png
featuredImage: ./images/chiptune-studio-cover.png
gallery:
  - src: ./images/chiptune-studio-piano-roll.png
    caption: >-
      The piano roll on the NES console, with the other channels shown as ghost notes and the volume
      lane below.
  - src: ./images/chiptune-studio-channels.png
    caption: The five NES channels, each with its own instrument, volume, solo and mute.
  - src: ./images/chiptune-studio-instruments.png
    caption: The instrument list, with the envelope and vibrato settings of the selected voice.
bannerPreset: ink
status: published
visibility: public
publishedAt: '2026-12-09T02:29:43.344Z'
type: project
author: djgene01
---

## Writing a song in ChipTune Studio

ChipTune Studio is a Windows desktop app for composing chiptune and polyphonic music. A song can be written three ways:

- **By hand,** in a piano roll with a volume lane, or in a drum grid that works as a step sequencer. A MIDI keyboard can enter notes step by step.
- **In Python,** with the bundled `chiptune` package. The app ships its own Python 3.13, so there is nothing to install, and the script is saved inside the project file.
- **Through an AI client,** using the MCP server built into the app.

Every console comes with an example song. The README has [playable samples](https://github.com/djgene01/ChipTuneStudio#-listen) of each one, rendered by the engine.

## The 14 sound chips

- **Nintendo:** NES / Famicom, Famicom with the Konami VRC6, Game Boy and Super Nintendo.
- **Sega:** Master System / Game Gear and Genesis / Mega Drive.
- **Home computers:** Commodore 64, Commodore Amiga, Sharp X68000, and the AY-3-8910 used in the ZX Spectrum 128, MSX, Amstrad CPC and Atari ST.
- **PC sound cards:** AdLib (OPL2) and Sound Blaster 16 (OPL3).
- **Other consoles:** Atari 2600 and PC Engine / TurboGrafx-16.

Each classic console keeps the channel count, waveforms and note ranges of its chip, and each channel plays one note at a time. The README describes them as emulations in the style of the hardware, not cycle-exact ones.

## The polyphonic studio console

A fifteenth console, `studio`, has no hardware behind it. It starts with 12 stereo tracks and goes up to 32, and adds a synthesizer:

- Multi-mode and Moog-style ladder filters, unison, hard sync, ring modulation and nine distortion curves.
- Six-operator FM in the style of the DX7, with `.syx` patch import and export.
- Synthesized 808 and 909 drum kits.
- WAV samples and SoundFont (`.sf2`) presets as instruments.

## Composing with Claude over MCP

The app hosts an MCP server on the local machine. A connected client can write notes, edit instruments, run a Python song script, play the result and export it. Buttons in the app copy the setup command for Claude Code and the configuration for Claude Desktop.

A model cannot hear the song, so the server measures it. The mix analysis reports loudness in LUFS, peak level, clipping, an eight-band spectrum and the level of every track, with plain-language hints about what to change.

The server accepts local connections only and requires an access token. Its `run_python` tool runs code with the rights of the signed-in Windows user, so the README advises connecting only clients you trust.

## Mixing, export and MIDI

Every console can use the mixer: reverb, delay, chorus, a compressor, a limiter, channel EQ, sidechain ducking and automation lanes. Songs export to WAV, MP3 and MIDI, and Standard MIDI Files can be imported. A command-line tool, `chiptune-cli`, renders and analyzes songs without the window.

## Installing or building it

The installer is a 64-bit Windows MSI, and it needs neither .NET nor Python on the PC. Building from source takes Windows 10 or 11 and the .NET 10 SDK. The code is MIT licensed, and the README welcomes contributions such as new sound chips, instrument presets and example songs.
