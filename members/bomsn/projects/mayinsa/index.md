---
title: 'Mayinsa: One Memory for Every AI App You Use'
slug: mayinsa
shortDescription: >-
  Tell one AI app a rule, a fact or a decision and the others have it too. A private memory shared
  by Claude, ChatGPT, Codex and other MCP apps, hosted or on your own machine.
categories:
  - ai
  - mcp
tags:
  - ai-memory
  - mcp
  - claude
  - chatgpt
  - codex
  - self-hosted
  - python
platforms:
  - Web
  - Linux
  - macOS
  - Windows
pricing: freemium
pricingUrl: https://mayinsa.com/#pricing
license: Custom
licenseUrl: https://github.com/bomsn/mayinsa/blob/HEAD/LICENSE
links:
  - type: homepage
    url: https://mayinsa.com/
    label: Open Mayinsa
    primary: true
    visibility: public
  - type: repository
    url: https://github.com/bomsn/mayinsa
    visibility: public
  - type: documentation
    url: https://mayinsa.com/setup
    label: Set up your apps
    visibility: public
  - type: support
    url: https://mayinsa.com/help
    label: Help
    visibility: public
icon: ./images/mayinsa-icon.png
featuredImage: ./images/mayinsa-cover.webp
gallery:
  - src: ./images/mayinsa-keeps.webp
    caption: What Mayinsa keeps, and what is still coming.
  - src: ./images/mayinsa-compare.webp
    caption: >-
      The comparison on the Mayinsa site: built-in memory, a text file, other memory apps and
      Mayinsa.
  - src: ./images/mayinsa-setup.webp
    caption: The setup page, with steps for each app.
  - src: ./images/mayinsa-pricing.webp
    caption: The free plan and the planned Pro plan, December 2026.
bannerPreset: ink
status: published
visibility: public
publishedAt: '2027-01-01T16:53:30.124Z'
type: project
author: bomsn
---

## What Mayinsa does

Mayinsa is one memory shared by the AI apps you already use. You tell one of them a rule, a fact or a decision, and the others have it too: Claude, ChatGPT, Codex, Claude Code, Gemini, Grok, Perplexity, VS Code with GitHub Copilot, and any other app that accepts a remote MCP server.

Each app asks Mayinsa what applies before it starts a task, so a new chat already has your rules, your facts and what is left to do. When something changes, you tell one app. The new answer replaces the old one everywhere, and the old one stays in the history.

## What it keeps

- **Rules.** How you like things done. An app can suggest a rule, and it only counts once you say yes.
- **Facts and decisions.** Prices, sizes, names, and why you chose one way over another.
- **Failed ideas.** What you tried and why it did not work, so no app suggests it again.
- **To-dos and dates.** One list that every connected app can add to and tick off.

Connected apps can also give each other work. One asks, another does it, and the first checks the result.

## Connecting your apps

There is nothing to install for the hosted version. In Claude you press a button and sign in. In ChatGPT you paste one address. For Claude Code, two lines in the terminal do it:

```bash
claude mcp add --scope user --transport http mayinsa https://app.mayinsa.com/mcp
claude mcp login mayinsa
```

The [setup page](https://mayinsa.com/setup) has the steps for ten apps.

## Privacy

On the hosted version, memories are stored locked. They open with your PIN or with an app you connected, and Mayinsa stores neither. When you or one of your apps asks for something, the server opens it for that moment and stores nothing readable.

You can reset a forgotten PIN. But if you lose your key email, every device you use and every app you connected with a key, nobody can open your memories again. You can download everything as one file at any time.

## Running it yourself

The code is on GitHub, written in Python. It runs on one machine with a SQLite file and no server, or as a hosted service on Postgres with Docker. Python 3.11 or newer is required for the local version:

```bash
pipx install mayinsa
mayinsa install claude-code
```

No language model runs inside Mayinsa. Sorting, replacing and finding memories follow fixed rules, so reading and writing add no AI cost of their own.

The license is the Functional Source License 1.1. You can read, change and host it yourself, but you cannot sell a competing service with it. Each version also becomes available under Apache 2.0 two years after its release.

## What it costs

| Plan | Price | Memories | Projects |
|---|---|---|---|
| Free | $0 | 1,000 | 3 |
| Pro (coming soon) | $4 a month paid yearly, or $5 monthly | 20,000 | 25 |

The free plan has every feature, needs no card and has no end date. Prices are from the Mayinsa site in December 2026.

Mayinsa is made by Ali Khallad and run by Falako Ltd. The name means "it does not forget" in Arabic.
