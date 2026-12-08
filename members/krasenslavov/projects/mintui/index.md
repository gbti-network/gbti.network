---
title: MintUI
slug: mintui
shortDescription: >-
  A private image generation server for Linux, set up with one script. Runs stable-diffusion.cpp
  with checksum-verified models on your own GPU or CPU.
categories:
  - ai
  - image-generation
status: published
visibility: public
pricing: free
pricingUrl: https://havemint.com/mintui/cloud/
version: 0.7-alpha
requires: Linux, a Vulkan GPU with 8 GB (CPU-only works, slower)
icon: ./images/download-1-.png
featuredImage: ./images/download-2-.png
banner: ./images/download-3-.png
gallery:
  - ./images/1-web-ui.png
  - ./images/2-examples.png
  - ./images/3-help.png
galleryStyle: grid
sidebarPosition: right
links:
  - type: repository
    url: https://github.com/havemint/MintUI
    label: GitHub
  - type: homepage
    url: https://havemint.com/mintui/?utm_source=gbti&utm_medium=listing
    label: Website
  - type: documentation
    url: https://havemint.com/mintui/benchmarks/?utm_source=gbti&utm_medium=listing
    label: Benchmarks by GPU
updatedAt: '2026-12-08T14:30:01.387Z'
publishedAt: '2026-12-08T14:30:01.387Z'
type: project
author: krasenslavov
---

MintUI is a script and a small web UI around [stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp). It does not include an inference engine of its own.

## What `./install.sh` does

- builds stable-diffusion.cpp at a pinned, tested commit (Vulkan, or CPU if no GPU is found)
- downloads the models, each pinned to a repo commit and checked by sha256
- runs a smoke test that must produce an image on the GPU
- starts one server for all installed models, loading each on demand

## What you get

- a web UI for generating, editing and making animated GIFs, with history and about 150 worked examples
- a desktop window with its own icon in the applications menu
- `mint-gen`, `mint-anim` and `mint-bench` for the terminal; `mint-bench` times a fixed set of images and writes a result you can share

## Install

```sh
 it clone https://github.com/havemint/MintUI.git mintui && cd mintui
./install.sh --dry-run     # shows what it will do, changes nothing
./install.sh --services    # uses sudo to install packages and the services
```

## Status

v0.7-alpha, Linux only. It has been measured on an AMD Radeon 8060S desktop, seven NVIDIA cards from the RTX 3070 (8 GB) to the RTX 4090, and CPU-only machines. Everything else is untested. The default model, FLUX.2 klein 9B, has a non-commercial model licence (its images may be used freely); the others are Apache 2.0. No model weights are in the repository.

```
Code and issues: https://github.com/havemint/MintUI
Results by GPU: https://havemint.com/mintui/benchmarks/?utm_source=gbti&utm_medium=listing
```
