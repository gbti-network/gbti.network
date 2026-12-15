---
title: 'Herdr Power Tools: mods that add Git review, an editor and search to Herdr'
slug: herdr-power-tools
shortDescription: >-
  Git review, an editor and project search for Herdr, so you can review, fix and commit code beside
  the terminals where your coding agents write it.
categories:
  - devops
  - ide-plugins
status: published
visibility: public
pricing: free
license: Apache-2.0
requires: Herdr 0.1.19 or later
tags:
  - herdr
  - coding-agents
  - claude-code
  - codex
  - git
  - code-review
  - editor
  - terminal
platforms:
  - macOS
  - Linux
  - Windows
icon: ./images/herdr-power-tools-icon-256x256.webp
iconLarge: ./images/herdr-power-tools-icon-256x256.webp
featuredImage: ./images/herdr-power-tools-featured.webp
bannerPreset: ink
gallery:
  - src: ./images/herdr-power-tools-go-to-file.webp
    caption: 'Go to File: a few letters of the folder and the name find the file.'
  - src: ./images/herdr-power-tools-spaces-sidebar.webp
    caption: >-
      The Spaces sidebar and the agents list, with running containers and an idle agent about to be
      marked unread.
sidebarPosition: right
links:
  - type: repository
    url: https://github.com/stefanoginella/herdr-powertools
    label: View on GitHub
    primary: true
  - type: documentation
    url: https://github.com/stefanoginella/herdr-powertools#install
    label: Install steps
  - type: documentation
    url: https://github.com/stefanoginella/herdr-powertools#whats-here
    label: Feature pages
  - type: support
    url: https://github.com/stefanoginella/herdr-powertools/issues
    label: Report an issue
updatedAt: '2026-12-15T16:12:09.154Z'
publishedAt: '2026-12-15T16:12:09.471Z'
type: project
author: stefanoginella
---

Coding agents write the code in a terminal. To see what they changed, you usually switch to an editor: find the files, read the diff, fix a small thing, commit and switch back.

Herdr Power Tools brings those steps into [Herdr](https://herdr.dev), the desktop app for running coding agents in terminals. It adds Git review, an editor and project search to the window where the agents work. There are 16 tools. Install the whole workspace or only the ones you want.

It is a community add-on, not part of Herdr itself: a layout and a set of mods, Herdr's name for its plugins. You need Herdr to use it.

![Herdr with Power Tools: the Spaces sidebar, an agent's terminal, the editor and the Git panel in one window](./images/herdr-power-tools-featured.webp)

## Review what the agent changed

- **Git Panel.** The repository as a graph of commits and branches, with what is not committed on top, and a second view of branches, remotes, tags and stashes. Stage, commit, fetch, pull, push, switch, branch, tag and stash by click. Claude, Codex or Copilot can draft the commit message. With the GitHub CLI, a branch shows its pull request and a commit its checks.
- **Git Diff.** Click a changed file and its diff opens in a pane, side by side, with the changed words marked. J and K move between files and V marks one as viewed. Stage a single hunk, or review a whole branch against its base and keep notes on changed lines.

![The Git panel: the graph of commits and branches, with the changes not committed yet on top](./images/herdr-power-tools-git-panel.webp)

The Git panel never rebases, merges, resets or forces. Those stay in a terminal. Before it changes anything, it checks that what it showed is still true, and a change you discard becomes a stash.

![The diff pane in split view with one of four files marked as viewed, and the J, K and V keys](./images/herdr-power-tools-diff.webp)

## Read and fix code beside the terminal

- **File Editor.** An editor that opens as a pane beside the terminals. Cmd-click a path such as `src/initials.js:11:17` in a terminal and the file opens at that line and column. It previews Markdown, images, PDF, Office files, CSV, SVG and HTML, shows two files side by side and marks the lines changed since the last commit. Nothing is saved by itself, and a save over a change made elsewhere asks first.
- **Go to File.** Cmd+O, then some of the name, with words in any order.
- **Project Search.** Search and replace across the project, with every replacement shown before you confirm it. Powered by ripgrep.
- **File Explorer.** The Files panel as a file manager: a right-click menu, drag to move, undo, and a file dragged onto a terminal pastes its path.

![A path Cmd-clicked in a terminal, and the file open in the editor beside it at line 11](./images/herdr-power-tools-open-path.webp)

## Know if your limits will last

Agent Usage reads Claude Code, Codex, GitHub Copilot CLI, OpenCode and Antigravity CLI. It shows subscription limits, token use and cost across machines, and draws the week as a chart: what was used against an even pace, and where this pace ends. It also shows which projects are using the most right now. A small widget above the sidebar keeps the limits in view.

Like every tool here, Agent Usage can be installed on its own.

![Agent Usage showing weekly forecasts for Claude and Codex, and the projects using the most in the last hour](./images/herdr-power-tools-usage.webp)

## Keep track of projects and agents

A space is Herdr's name for a project's workspace: its tabs, its terminals and its agents.

- **Spaces Sidebar.** Group spaces into folders and see each one's branch, agents and DDEV or Docker Compose containers.
- **Mark Agents Unread.** Put an idle agent back under Done until you return to it.
- **Machine Stats.** CPU, GPU, RAM, disk, power and temperature of every connected machine.
- **Other machines.** Files, search, Git and the editor also work on a project that lives on another machine connected through Herdr.

## Smaller tools

Hide Names disguises project, branch and machine names for a screenshot or a screen share. Quick Actions runs saved commands for the current project. Back and Forward returns to the tab and pane you left. Equalize panes shares a tab's space evenly. Spotify Mini controls the Spotify desktop app on macOS.

## What it is not

Power Tools is not an IDE. It has no language servers and no extensions. If you write most of your code by hand, keep your IDE open.

## Requirements

- Herdr 0.1.19 or later. The collection was built against 0.1.21.
- [ripgrep](https://github.com/BurntSushi/ripgrep) for Project Search and Go to File.
- Node.js 18 or later for Agent Usage.
- Optional: the [GitHub CLI](https://cli.github.com) for pull request and check marks, and a logged-in `claude`, `codex` or `copilot` CLI for commit messages.

I build and test Power Tools on macOS. Linux and Windows support comes from the people who use it there.

## Install

Power Tools installs with the community herdr-pkg manager, as one workspace or one tool at a time. The [install steps](https://github.com/stefanoginella/herdr-powertools#install) are in the repository.

## License

Herdr Power Tools is Apache-2.0. The bundled Material Icon Theme icons, Back and Forward, Quick Actions and one macOS helper used by Spotify Mini are MIT.
