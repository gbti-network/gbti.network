---
title: 'WPadmin.AI: An AI Agent in Your WordPress Dashboard, with Claude or ChatGPT Codex'
slug: wpadmin-ai
shortDescription: >-
  A WordPress plugin that answers questions in the dashboard and lets Claude or ChatGPT Codex make
  site changes from plain-language prompts, using your own account.
categories:
  - ai
  - agents
tags:
  - wordpress
  - wordpress-plugin
  - claude
  - codex
  - woocommerce
  - no-code
platforms:
  - WordPress
pricing: freemium
pricingUrl: https://wpadmin.ai/#pricing
links:
  - type: download
    url: https://wordpress.org/plugins/ai-assistant-for-wpadmin/
    label: Download on WordPress.org
    primary: true
    visibility: public
  - type: homepage
    url: https://wpadmin.ai/
    label: WPadmin.AI website
    visibility: public
  - type: support
    url: https://wordpress.org/support/plugin/ai-assistant-for-wpadmin/
    label: Support forum
    visibility: public
icon: ./images/wpadmin-ai-icon.png
featuredImage: ./images/wpadmin-ai-cover.png
gallery:
  - src: ./images/wpadmin-ai-setup.png
    caption: 'Developer setup: pair the site with its token, then choose Claude or ChatGPT Codex.'
  - src: ./images/wpadmin-ai-agent.png
    caption: A ChatGPT Codex session running inside wp-admin, working on an SEO task.
  - src: ./images/wpadmin-ai-staging.png
    caption: 'Premium: a staging copy connected to the live site, with one-click Sync for approved changes.'
bannerPreset: ink
status: published
visibility: public
publishedAt: '2026-12-16T20:52:56.298Z'
type: project
author: wpxhouston
---

## What WPadmin.AI does

WPadmin.AI puts two things in the WordPress dashboard. A chatbox answers questions about the site, its plugins and settings, WooCommerce, content, SEO and common errors, without changing anything. For changes, the included Developer Add-on runs an AI coding agent on the site: you describe the result in everyday language, and the agent investigates and makes the change. No code is needed.

## Claude or ChatGPT Codex, on your own account

The agent is Claude or ChatGPT Codex, signed in with your own Claude or ChatGPT account. There is no local install, API key, MCP server or WordPress Abilities API to set up: install the plugin, authorize the Developer Add-on, enter the site's pairing token and sign in to the agent you chose.

The agent's commands and output stay visible while it works, and you can ask it to show the files it changed or a code diff.

## Protection on a live site

- **Backups.** Before eligible file changes on a live site, it tries to save a backup in the site's uploads folder, where the host allows it.
- **Fatal-error recovery.** If new PHP code causes a fatal error, a safeguard can set the new files aside and restore the backed-up versions. It covers file changes and is not a full database rollback.
- **Staging, with Premium.** The agent works on a managed test copy of the site, and changes you approve are synced to the live site.

## Example tasks

The plugin's own examples include building a marketplace, booking flow, membership area or calculator; creating pages, forms, shortcodes and theme sections; fixing a checkout, a plugin conflict or a PHP error; bulk-updating WooCommerce variations from a CSV; and investigating performance and SEO. It works alongside WooCommerce, Yoast SEO, Rank Math, Gravity Forms, Advanced Custom Fields, Elementor, Divi and other common tools.

## Free and Premium

The free plan includes the chatbox and the Developer Add-on, with ads, working on the live site. Premium is $99 a year and adds an ad-free Developer Add-on, the staging copy, and human support by email, chat or screen share. WPadmin.AI puts no cap on developer tasks; the limits of your Claude or ChatGPT account still apply.

WPadmin.AI is published by WPspin LLC under the GPLv2 or later license.
