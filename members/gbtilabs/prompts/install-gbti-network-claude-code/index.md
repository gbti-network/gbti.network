---
type: prompt
kind: prompt
title: Install GBTI Network Access in Claude Code
slug: install-gbti-network-claude-code
shortDescription: >-
  Set up GBTI Network authoring access in Claude Code, from connecting the agent server to
  publishing your first change.
author: gbtilabs
status: published
visibility: public
categories:
  - devops
  - tooling
tags:
  - GBTI Network
  - MCP
  - Onboarding
  - claude-code
targets:
  - Claude Code
exampleOutput: >-
  Set up GBTI Network authoring access inside Claude Code: add the MCP
  server, sign in with GitHub, and edit or publish your pages with a preview you approve.
publishedAt: 2026-06-06T00:00:00.000Z
updatedAt: '2027-01-01T21:34:51.000Z'
---

You are setting up GBTI Network authoring access inside Claude Code, so I can edit and publish my articles, projects and prompts on gbti.network through you.

Work through the steps below, and confirm each one with me before moving on.

1. Check that Node 20 or newer and Git are installed. Then register the GBTI Network MCP server:

   ```bash
   claude mcp add --scope user gbti-network -- npx -y --allow-git=root github:gbti-network/mcp
   ```

   On Windows outside WSL, put `cmd /c` before `npx`. Tell me to start Claude Code again so it loads the server, and to paste this prompt again afterward. The server comes from https://github.com/gbti-network/mcp, which also covers other agents and installing from a file.

2. Sign me in. Call the `login` tool, give me the GitHub address and the code it returns, and ask me to open the address, enter the code and approve. Then call `login_confirm`, and repeat it until it returns `ok`. The sign-in asks GitHub only who I am.

3. Call `whoami` and tell me my login and whether I can publish. Publishing is for members of the network.

4. Call `list_my_content` and show me what I have published.

5. Tell me how a change goes live:

   - You save it as a draft and give me a preview link.
   - I open the link while signed in on gbti.network, and press Accept if it looks right.
   - You call `publish_draft`. The page updates about three minutes later, and `pr_status` says when it has merged.

Before you write anything, call `list_fields` and `list_components`, so you use the real field names and blocks. When setup is done, ask me which page I would like to change, or what I would like to publish first.
