---
title: 'AsCited: Open-Source AI Visibility Tracking That Runs Locally'
slug: ascited
shortDescription: >-
  A free, MIT-licensed desktop app that checks whether AI answers mention, recommend and cite your
  business, and keeps the evidence on your computer. Formerly OpenGEO.
categories:
  - devops
  - open-source
  - free-open-source
tags:
  - ai-search
  - ai-visibility
  - geo
  - aeo
  - seo
  - site-audit
  - mcp
  - self-hosted
  - local-first
platforms:
  - Windows
  - macOS
  - Docker
pricing: free
version: 0.1.0-beta.17
requires: Windows x64 or macOS; Docker on Linux
license: MIT
links:
  - type: homepage
    url: https://ascited.com/
    label: Get AsCited
    primary: true
    visibility: public
  - type: homepage
    url: https://ascited.com/demo
    label: Try the demo
    visibility: public
  - type: repository
    url: https://github.com/surfacedby/AsCited
    visibility: public
  - type: documentation
    url: https://github.com/surfacedby/AsCited/blob/develop/docs/getting-started.md
    label: Getting started
    visibility: public
  - type: support
    url: https://github.com/surfacedby/AsCited/issues
    visibility: public
icon: ./images/ascited-icon.png
featuredImage: ./images/ascited-cover.webp
gallery:
  - src: ./images/ascited-demo.webp
    caption: The Overview in the interactive demo on ascited.com. The figures are illustrative.
  - src: ./images/ascited-pages.webp
    caption: 'Pages: what is accessible on a website and what needs attention, shown for example.com.'
  - src: ./images/ascited-connections.webp
    caption: The connection choices in App settings, before any of them is connected.
bannerPreset: ink
status: published
visibility: public
publishedAt: '2027-01-01T16:46:24.251Z'
type: project
author: bomsn
---

AsCited is a free, open-source desktop app that shows whether AI answers mention, recommend and link to your business, then helps you work on the pages behind those answers. Projects, evidence and drafts live in a SQLite workspace on your own computer. It was called OpenGEO until December 2026.

Website checks and project storage need no account at all. For AI answers you connect a service of your choice. The managed SurfacedBy connection, from the company that maintains AsCited, is one of five.

## What AsCited checks

- **AI visibility.** Pick the questions your customers ask and run them against an AI service. See which answers name your brand, which recommend it, and which cite your site. The full answers and citations stay behind every number.
- **Competitors and sources.** See which brands an answer recommends instead of yours, and which websites the answers cite.
- **Your pages.** An optional scan looks at titles, descriptions, headings, indexing and structured data, with or without an AI connection.
- **Change over time.** Repeat the same questions with the same settings and compare the answers.
- **Several websites.** Each one is its own project, with exports and backups, and the app sets no limit on how many you keep.

## How it measures

A mention, a recommendation and a link are counted separately. An answer can name you without recommending you, and a link by itself does not count as a mention. Recommendations are read from explicit choices in English answers, so indirect praise can be missed.

If you request 10 answers and collect 8, the two missing ones stay marked as missing and are not counted as zero. Citations come from the source evidence returned with each answer, not from links guessed out of the text.

## From evidence to a page update

Actions lists suggested page updates, new resources and site changes, each beside the evidence for it. The content workspace develops briefs and drafts from your pages and the collected answers, and keeps the sources and factual review notes with each draft.

## Connections and spending

- **ChatGPT**, through an eligible subscription, with no separate API key. Your plan limits apply.
- **OpenRouter**, with your choice of model, billed by OpenRouter. Its answers do not use live web search.
- **DataForSEO**, for collecting answers. Add OpenRouter for analysis and content.
- **DeepSeek**, with your own API key.
- **SurfacedBy**, for managed checks and insights.

AsCited asks for spending approval where it is needed and does not switch you to a paid provider on its own.

## For developers

The interface is React and TypeScript over a Fastify backend, and the Electron app and the Docker image run the same server. A command-line tool and an MCP server over stdio use the same operations as the app. Credentials are never passed on the command line. They are encrypted separately and left out of project exports.

## About the beta

Version 0.1.0-beta.17 was released on 27 December 2026 for Windows x64 and for Macs with Apple silicon or Intel chips. Linux runs it through Docker or from source. The Windows installer is unsigned and the Mac builds are not notarized, so expect a warning on first launch. The app checks for updates and installs one only after you confirm.

Setup preselects usage sharing, which sends activity counts and never your websites, prompts, answers or credentials. Untick it before finishing setup, or turn it off later in App settings under Data & privacy.

Already using OpenGEO? Your existing workspace carries over. Export a backup first and follow the [update instructions](https://github.com/surfacedby/AsCited/blob/develop/docs/distribution.md#updating-from-opengeo).
