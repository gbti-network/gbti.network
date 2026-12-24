---
title: 'Ashen Engine: An Open-Source 3D Film Engine for AI Coding Assistants'
slug: ashen-engine
shortDescription: >-
  Describe a shot, let your AI assistant write the scene in Python, and render the film on your own
  Windows PC. Free, offline and with no render credits.
categories:
  - design
tags:
  - 3d
  - film
  - rendering
  - ai-agents
  - python
  - opengl
  - open-source
platforms:
  - Windows
pricing: free
license: Apache-2.0
licenseUrl: https://github.com/nkieswetter/ashen-engine/blob/main/Ashen%20Core/LICENSE.txt
video: https://www.youtube.com/watch?v=iIN4aPv_htM
links:
  - type: homepage
    url: https://ashenengine.com/
    label: Visit Ashen Engine
    primary: true
    visibility: public
  - type: download
    url: https://github.com/nkieswetter/ashen-engine/releases
    label: Download for Windows
    visibility: public
  - type: repository
    url: https://github.com/nkieswetter/ashen-engine
    visibility: public
  - type: support
    url: https://ashenengine.com/help/
    label: Help and setup
    visibility: public
icon: ./images/ashen-engine-icon.png
featuredImage: ./images/ashen-engine-city.webp
gallery:
  - src: ./images/ashen-engine-opening.webp
    caption: 'Ashen Reach: the opening of the eight-second Bridge flight. By Nick, CC BY 4.0.'
  - src: ./images/ashen-engine-arch.webp
    caption: 'Ashen Reach: the approach to the stone arch. By Nick, CC BY 4.0.'
  - src: ./images/ashen-engine-waterfalls.webp
    caption: 'Ashen Reach: the burning city at the end of the flight. By Nick, CC BY 4.0.'
bannerPreset: ink
status: published
visibility: public
publishedAt: '2026-12-24T18:05:05.573Z'
type: project
author: nkieswetter
---

## What Ashen Engine does

Ashen Engine is a free, open-source engine for making 3D films on a Windows PC. You describe a shot to an AI coding assistant, the assistant writes the scene in Python, and Ashen renders it on your own machine. The scene is code, so everything stays where it was put: ask for the camera six feet lower and the same castle is there when it arrives.

It needs no account and charges no render credits. Once it is set up, films render offline. The AI assistant is separate, and may need the internet or charge for its own use.

## Two films to start from

- **Through the arch.** An eight-second flight over a stone bridge and into a city on fire, in Full HD. It uses the Core and Bridge downloads together.
- **Copper sunset.** A five-second glide across the water towards a copper ring. It needs only the Core download, which is under 3 MB.

Both are editable, so the first change can be to a film that already works. Starting with your own idea is fine too.

## Directing a shot

Ask for changes in plain words: lower the camera, tighten the lens, move the sun, add an object, turn the copper ring lapis blue. Every take is kept with the script that made it, and a local gallery page sets the new pictures beside the previous take.

## Building your own scene

Scenes are assembled from boxes, cylinders, rings, turned and extruded shapes, or custom meshes, with materials, sunlight, shadows, fog and rippling reflective water. Finished films are saved as numbered PNG frames, with a WebM copy for watching.

## What you need

- A Windows x64 PC with OpenGL 3.3 graphics. Built-in graphics can work: the Bridge flight has been rendered on a Dell laptop with Intel UHD graphics.
- 64-bit Python 3.14, from 3.14.10 onwards.
- An AI coding assistant that can open files, run commands and look at pictures on that PC.
- 1 GB of free space for Core, or 5 GB for both downloads and two flights.

## Mac and Linux forks

The official release is for Windows. The [community forks page](https://ashenengine.com/forks/) lists independent versions, each looked after by its own maker, including a Metal port for Apple silicon by [@embwl0x](https://github.com/embwl0x/ashen-engine) and versions for Codex and Claude by Ilya Piontek.

## Licence and picture credits

The engine is licensed under Apache 2.0. The current release is 0.1.0rc6, a release candidate. Films you render can be shown, shared and sold under the terms in the download.

The pictures on this page are frames from Ashen Reach by Nick, with artwork from Ashen Bridge 0.1.0rc6, copyright 2026 Nick, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), no warranty. They were rendered by [@embwl0x's Mac port](https://github.com/embwl0x/ashen-engine/releases/tag/mac-metal-rc6) and cropped to fit. Fictional terrain adapted from U.S. Geological Survey 3DEP n44w111 20250122. No endorsement.
