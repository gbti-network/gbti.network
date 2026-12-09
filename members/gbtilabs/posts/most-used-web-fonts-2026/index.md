---
title: "The Most Used Web Fonts in 2026"
slug: most-used-web-fonts-2026
status: draft
visibility: public
excerpt: "Roboto and Inter lead a six-source ranking of the fonts websites use in 2026, 100 to 98, ahead of Open Sans, Arial and Poppins. How each font was scored and how far to trust the order."
categories:
  - design
tags:
  - fonts
  - typography
  - web-design
  - google-fonts
  - research
layout: journal
featured: false
type: post
author: gbtilabs
---

Roboto and Inter are the most used fonts on websites in 2026, and they are almost tied. We combined six measurements of the web from 2026 into one score, with Roboto set to 100. Inter scores 98. Open Sans, Arial and Poppins come next.

A font is the design of the letters a page shows. A website gets its fonts in one of two ways. It can download a web font, a font file sent along with the page, often from Google Fonts, Google's free font library. Or it can use a system font, one already installed on the visitor's computer or phone, such as Arial. No single source counts both kinds across the whole web, so this ranking blends six.

## The 15 most used web fonts in 2026

<!-- sort: off -->
| Rank | Font | Score | Kind |
|---|---|---|---|
| 1 | Roboto | 100 | Google Fonts |
| 2 | Inter | 98 | Google Fonts |
| 3 | Open Sans | 64 | Google Fonts |
| 4 | Arial | 49 | System font |
| 5 | Poppins | 40 | Google Fonts |
| 6 | Montserrat | 27 | Google Fonts |
| 7 | Helvetica Neue | 24 | System font |
| 8 | Google Sans | 22 | Google Fonts |
| 9 | Helvetica | 18 | System font |
| 10 | Geist | 17 | Google Fonts |
| 11 | PingFang SC | 14 | System font |
| 12 | Lato | 12 | Google Fonts |
| 13 | Times New Roman | 12 | System font |
| 14 | Source Sans | 11 | Google Fonts |
| 15 | Proxima Nova | 9 | Commercial |

The score compares each font with Roboto. Inter's 98 means its combined result is 98% of Roboto's, and Proxima Nova's 9 means 9%.

Nine of the 15 are free on Google Fonts, including Geist and Google Sans. Five are system fonts. Proxima Nova is a commercial font, which a site pays to use under a license. Ranks 16 to 20 are Segoe UI (9), DM Sans (8), Geist Mono (7), Verdana (6) and PP Neue Montreal (5).

## Six 2026 sources behind the font ranking

Each source counts something different, and each can see only some kinds of font. Four of them are crawls: a program visits a list of websites, loads each page the way a browser would, and records which font shows the main text, called the body font.

<!-- sort: off -->
| Source | What it counts | Sites | When | Weight |
|---|---|---|---|---|
| Google Fonts Analytics[^1] | Font files Google Fonts sent out, each one counted as a view | All Google Fonts traffic | December 2 to 9, 2026 | 25% |
| HTTP Archive Web Almanac[^2] | Pages whose code asks for a font | Millions of pages | Published January 15, 2026 | 25% |
| Fonts Over Time[^3] | The body font of each homepage | 9,547 homepages | Weekly, latest crawl November 29, 2026 | 25% |
| Webaloha[^4] | The body font of each homepage | 511 of the most visited sites | September 26, 2026 | 10% |
| Muzli[^5] | The headline or body font | 2,190 design-gallery sites | January to October 2026 | 7.5% |
| Emblematic[^6] | Web fonts that loaded and showed text | 390 hand-picked homepages | November 17, 2026 | 7.5% |

Google Fonts can only report on its own library. HTTP Archive is a project that crawls millions of pages every year and reports what it finds in its Web Almanac. The Almanac counts web fonts, free and paid, but not system fonts, because a page never asks to download those. Fonts Over Time and Webaloha record whatever font the page shows, system fonts included. Muzli and Emblematic count web fonts only.

The three broad sources get 25% each. Google Fonts and the Web Almanac cover the whole web, and Fonts Over Time is the largest crawl. Webaloha gets 10% because it sees system fonts but checks only 511 sites, the homepages behind the 1,000 most visited domains on the public Tranco list. Muzli and Emblematic get 7.5% each, because designers chose their sites and those sites lean toward new trends.

## How each font was scored

1. **Points within each source.** The most used font in a source gets 100 points there, and every other font gets points in proportion. On Google Fonts, Roboto's 60.97 billion views in a week earn 100 points, and Open Sans, at 39.16 billion, earns 64.2.
2. **A weighted average across the sources.** Each font's points are averaged with the weights in the table above.
3. **Only the sources that can see the font.** When a source cannot see a kind of font, it is left out of that font's average instead of counting as zero. Google Fonts cannot send Arial, so a zero there would punish a gap in the data, not low use. A font that a source can see but does not list gets zero there.
4. **Roboto set to 100.** Each font's average is divided by Roboto's and multiplied by 100.

Arial shows all four steps. It earns 15.0 points in Fonts Over Time and 70.7 in Webaloha, the only two sources that can see system fonts. Its average is (15.0 × 0.25 + 70.7 × 0.10) ÷ 0.35 = 30.92. Roboto's average is 63.71, so Arial's score is 30.92 ÷ 63.71 × 100 = 49.

Icon fonts are left out, and so are generic names such as system-ui, which tells the browser to use the font the device shows in its own menus. Neither is a single font.

## Why Roboto and Inter trade first place

Roboto leads the two largest sources by a wide margin. Google Fonts sent out 60.97 billion Roboto views in a week, nearly three times Inter's 21.04 billion. In the Web Almanac, about 10% to 10.7% of pages ask for Roboto, against 1.4% to 1.5% for Inter.

Inter leads the other four. It is the body font on 14% of the homepages Fonts Over Time checks (Roboto: 3.9%) and on 41 of Webaloha's 511 (Roboto: 26), and it tops Muzli at 13% of sites and Emblematic at 21.5%. Because the leader of each source gets 100 points, Inter collects four of them.

So first place depends on the weights. This table shows the top four under other weightings:

<!-- sort: off -->
| Weighting | First | Second | Third | Fourth |
|---|---|---|---|---|
| Our weights | Roboto | Inter | Open Sans | Arial |
| All six sources equal | Inter | Roboto | Arial | Open Sans |
| Only the four crawls | Inter | Arial | Roboto | Open Sans |
| More weight on Google Fonts and the Web Almanac | Roboto | Open Sans | Inter | Arial |
| Without Muzli and Emblematic | Roboto | Inter | Open Sans | Arial |

"Only the four crawls" weights Fonts Over Time 50%, Webaloha 30% and the other two 10% each. "More weight" gives Google Fonts and the Web Almanac 35% each, Fonts Over Time 20% and Webaloha 10%.

The same four fonts make the top four under every weighting we tried. Arial moves between second and fourth. Ranks five to eight move more: Poppins and Helvetica Neue stay in that band under every weighting, and Montserrat, Google Sans, Helvetica, Geist, Source Sans and PingFang SC move in and out of it.

## Arial, Helvetica and other system fonts

Five system fonts make the top 15: Arial (4th), Helvetica Neue (7th), Helvetica (9th), PingFang SC (11th) and Times New Roman (13th). PingFang SC is the Simplified Chinese system font on Apple devices. A site that uses a system font sends no font file, because the visitor's device already has it.

Only Fonts Over Time and Webaloha can see system fonts, and together they carry 35% of the weight. Arial's fourth place rests on 2.1% of 9,547 homepages and 29 of 511. PingFang SC rests on Webaloha alone, at 13 of 511, because Fonts Over Time does not list it. These places are less certain than the Google Fonts entries around them.

## Google Sans and Geist

Google Sans is Google's own font. Google Fonts sends out 30.5 billion views of it a week, third after Roboto and Open Sans. Yet it is the body font on only 5 of Webaloha's 511 top homepages, and it does not appear in the other crawls. Most of those views probably come from Google's own products rather than other websites, which would mean its eighth place overstates how often other sites choose it.

Geist, made by the web company Vercel, shows the opposite gap. It is the body font on 4.1% of the homepages Fonts Over Time checks, second to Inter among named fonts, and it appears on 3.5% of Muzli's sites and 4.6% of Emblematic's. Google Fonts sends out only 0.45 billion Geist views a week, and the Web Almanac does not list it. It ranks tenth.

## Limits of the 2026 font data

- The sources count different things: font files sent out, fonts a page asks for, and fonts a page shows. Giving each source's leader 100 points makes them comparable in shape, not in size.
- Leader points favor the font that leads a source. Counting each font's share of the total, or giving points by rank, could put Inter first.
- Fonts Over Time and Webaloha count only the body font, so fonts used mostly for headlines, such as Montserrat and Oswald, are undercounted there.
- The Web Almanac counts the fonts a page asks for, even when the page ends up showing a fallback, the backup font a browser uses when the one asked for does not load. Its chapter was published on January 15, 2026, but the data comes from a 2025 crawl.
- The weights are our judgment. The table above shows how much they matter.

[^1]: Google Fonts, [Analytics](https://fonts.google.com/analytics), font views over the 7 days from December 2 to 9, 2026.
[^2]: HTTP Archive, [Web Almanac 2025: Fonts](https://almanac.httparchive.org/en/2025/fonts), published January 15, 2026. The chapter gives a range for each font (Roboto: 10 to 10.7% of pages); the score uses the middle of each range.
[^3]: [Fonts Over Time](https://fontsovertime.com/), share of homepages by body font, 9,547 homepages crawled weekly, latest crawl November 29, 2026. A generic "system-ui" entry is left out.
[^4]: Webaloha, [fonts used by top websites in 2026](https://webaloha.co/fonts-used-by-top-websites-2026/), body font on 511 homepages behind the Tranco top 1,000 domains, measured September 26, 2026.
[^5]: Muzli, [font pairings 2026](https://muz.li/blog/font-pairings-2026/), headline and body fonts on 2,190 design-gallery sites, January to October 2026.
[^6]: Emblematic, [State of web design 2026](https://emblematic.dev/reports/state-of-web-design-2026), web fonts loaded and shown on 390 hand-picked homepages, measured November 17, 2026.
