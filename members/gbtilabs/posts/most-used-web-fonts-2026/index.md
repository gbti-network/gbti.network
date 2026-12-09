---
title: "The Most Used Web Fonts in 2026"
slug: most-used-web-fonts-2026
status: draft
visibility: public
excerpt: "We combined six 2026 sources into one ranking of the fonts websites use. Roboto and Inter finished almost level, ahead of Open Sans and Arial. All 15 fonts appear on mock social cards."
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

We wanted to answer a simple question: which fonts do websites use most in 2026? It turned out that no single source can say. Google Fonts reports only the fonts it sends out. Most crawls record only the font a page shows. So we gathered six measurements of the web from 2026, scored every font within each one, and combined the scores into a single ranking.

Two fonts finished almost level. Roboto scored 100, and Inter scored 97. Open Sans, Arial and Poppins came next. When we changed how much each source counted, first place moved between Roboto and Inter, but the same four fonts filled the top four every time.

The chart below shows what we found. After it, we explain how the scoring works and where the data is thin. As a bonus, we set each of the 15 fonts on a mock social card, in a tall story size and a wide post size, so you can see what each one looks like at work.

## The 15 most used web fonts in 2026

```bars
caption: Relative usage index, Roboto = 100. Not a percentage of websites.
fonts: names
Roboto: 100
Inter: 97
Open Sans: 64
Arial*: 48
Poppins: 40
Montserrat: 28
Google Sans: 25
Helvetica Neue*: 24
Geist: 21
Helvetica*: 18
PingFang SC*: 17
Lato: 15
Source Sans: 14
Proxima Nova*: 13
Times New Roman*: 12
note: * A system or commercial font, drawn here and on the cards in an open-source look-alike.
```

A font is the design of the letters a page shows. A website gets its fonts in one of two ways. It can download a web font, a font file sent along with the page, often from Google Fonts, Google's free font library. Or it can use a system font, one already installed on the visitor's computer or phone, such as Arial.

The score compares each font with Roboto. Inter's 97 means its combined result is 97% of Roboto's, and Times New Roman's 12 means 12%. It is not the share of websites that use the font.

Nine of the 15 are free on Google Fonts, including Geist and Google Sans. Five are system fonts. Proxima Nova is a commercial font, which a site pays to use under a license. Times New Roman (7.57 before rounding) and DM Sans (7.55) are effectively tied for 15th. The next four are PP Neue Montreal, Geist Mono and Segoe UI at 11, and Suisse Int'l at 10.

## Six 2026 sources behind the font ranking

Each source counts something different, and each can see only some kinds of font. Four of them are crawls: a program visits a list of websites, loads each page the way a browser would, and records which font shows the main text, called the body font.

<!-- sort: off -->
| Source | What it counts | Sites | When | Weight |
|---|---|---|---|---|
| Google Fonts Analytics[^1] | Font files Google Fonts sent out, each one counted as a view | All Google Fonts traffic, about 311 billion views a week | December 2 to 9, 2026 | 25% |
| HTTP Archive Web Almanac[^2] | Pages whose code asks for a font | Millions of pages | Published January 15, 2026 | 25% |
| Fonts Over Time[^3] | The body font of each homepage | 9,547 homepages | Weekly, latest crawl November 29, 2026 | 25% |
| Webaloha[^4] | The body font of each homepage | 511 of the most visited sites | September 26, 2026 | 10% |
| Muzli[^5] | The headline or body font | 2,190 design-gallery sites | January to October 2026 | 7.5% |
| Emblematic[^6] | Web fonts that loaded and showed text | 390 hand-picked homepages | November 17, 2026 | 7.5% |

Google Fonts can only report on its own library. HTTP Archive is a project that crawls millions of pages every year and reports what it finds in its Web Almanac. The Almanac counts web fonts, free and paid, but not system fonts, because a page never asks to download those. Fonts Over Time and Webaloha record whatever font the page shows, system fonts included. Muzli and Emblematic count web fonts only.

The three broad sources get 25% each. Google Fonts and the Web Almanac cover the whole web, and Fonts Over Time is the largest crawl. Webaloha gets 10% because it sees system fonts but checks only 511 sites, the homepages behind the 1,000 most visited domains on the public Tranco list. Muzli and Emblematic get 7.5% each, because designers chose their sites and those sites lean toward new trends.

## How we scored each font

1. **Points within each source.** The most used font in a source gets 100 points there, and every other font gets points in proportion. On Google Fonts, Roboto's 60.97 billion views in a week earn 100 points, and Open Sans, at 39.16 billion, earns 64.2.
2. **A font below a source's cutoff gets half the cutoff.** Each source publishes a list that stops somewhere. A font missing from the list may still be used there, just less than the smallest value the list shows. We give it half that value rather than zero. Emblematic's list stops at 1% of its sites, so Roboto, which is not on it, counts as 0.5%.
3. **Only the sources that can see the font.** When a source cannot see a kind of font at all, it is left out of that font's average instead of counting as zero. Google Fonts cannot send Arial, so a zero there would punish a gap in the data, not low use.
4. **A weighted average, with Roboto set to 100.** Each font's points are averaged with the weights in the table above. Each font's average is then divided by Roboto's and multiplied by 100.

Arial shows how it works. It earns 15.0 points in Fonts Over Time and 70.7 in Webaloha, the only two sources that can see system fonts. Its average is (15.0 × 0.25 + 70.7 × 0.10) ÷ 0.35 = 30.92. Roboto's average is 63.88, so Arial's score is 30.92 ÷ 63.88 × 100 = 48.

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

Five system fonts make the top 15: Arial (4th), Helvetica Neue (8th), Helvetica (10th), PingFang SC (11th) and Times New Roman (15th). PingFang SC is the Simplified Chinese system font on Apple devices. A site that uses a system font sends no font file, because the visitor's device already has it.

Only Fonts Over Time and Webaloha can see system fonts, and together they carry 35% of the weight. Arial's fourth place rests on 2.1% of 9,547 homepages and 29 of 511. PingFang SC rests on Webaloha alone, at 13 of 511, because Fonts Over Time does not list it. These places are less certain than the Google Fonts entries around them.

## Google Sans and Geist

Google Sans is Google's own font. Google Fonts sends out 30.5 billion views of it a week, third after Roboto and Open Sans. Yet it is the body font on only 5 of Webaloha's 511 top homepages, and it does not appear in the other crawls. Most of those views probably come from Google's own products rather than other websites, which would mean its seventh place overstates how often other sites choose it.

Geist, made by the web company Vercel, shows the opposite gap. It is the body font on 4.1% of the homepages Fonts Over Time checks, second to Inter among named fonts, and it appears on 3.5% of Muzli's sites and 4.6% of Emblematic's. Google Fonts sends out only 0.45 billion Geist views a week, and the Web Almanac does not list it. It ranks ninth.

## Limits of the 2026 font data

- The sources count different things: font files sent out, fonts a page asks for, and fonts a page shows. Giving each source's leader 100 points makes them comparable in shape, not in size.
- Leader points favor the font that leads a source. Counting each font's share of the total, or giving points by rank, could put Inter first.
- Half the cutoff is a guess. A font missing from a list could sit anywhere between zero and the cutoff, and the guess matters most for fonts that only a few sources list.
- Fonts Over Time and Webaloha count only the body font, so fonts used mostly for headlines, such as Montserrat and Oswald, are undercounted there.
- The Web Almanac counts the fonts a page asks for, even when the page ends up showing a fallback, the backup font a browser uses when the one asked for does not load. Its chapter was published on January 15, 2026, but the data comes from a 2025 crawl.
- The weights are our judgment. The table above shows how much they matter.

## The 15 fonts on mock social cards

To see the fonts rather than read about them, we set each one on a mock social card: the font's name as the headline and its rank and score below, over a photo from Pexels. Each font has a tall 9:16 card, the shape of a phone story, and a wide 16:9 card, the shape of a post in a feed. On a phone, only the tall cards show.

Six of the 15 are not open-source fonts. Arial, Helvetica, Helvetica Neue, Times New Roman and PingFang SC come with Windows or Apple devices, and Proxima Nova is sold under license. Their cards use open-source look-alikes, and each caption says which.

### 1. Roboto

![Tall story card for Roboto: the name in Roboto and "No. 1 most used web font of 2026 · score 100" in a dark band under a photo of a mountain lake at dawn.](./images/roboto-9x16.webp "Roboto on a 9:16 story card."){right wrap}

Google Fonts sends out 60.97 billion Roboto views a week, more than any other font, and the Web Almanac finds it on about one page in ten. The cards show a mountain lake at dawn.[^7]

![Wide post card for Roboto, the name in Roboto, over the same photo of a mountain lake at dawn.](./images/roboto-16x9.webp){full desktop}

### 2. Inter

![Tall story card for Inter: the name in Inter and "No. 2 most used web font of 2026 · score 97" in a dark band under a photo of a glass facade reflecting the clouds.](./images/inter-9x16.webp "Inter on a 9:16 story card."){right wrap}

Inter is first in four of the six sources, including 14% of the homepages Fonts Over Time checks. The cards show a glass facade reflecting the clouds.[^8]

![Wide post card for Inter, the name in Inter, over the same photo of a glass facade reflecting the clouds.](./images/inter-16x9.webp){full desktop}

### 3. Open Sans

![Tall story card for Open Sans: the name in Open Sans and "No. 3 most used web font of 2026 · score 64" in a dark band under a photo of a wide green field under a cloudy sky.](./images/open-sans-9x16.webp "Open Sans on a 9:16 story card."){right wrap}

Open Sans is second on Google Fonts, at 39.16 billion views a week, and the body font on 26 of Webaloha's 511 top homepages. The cards show a wide green field under a cloudy sky.[^9]

![Wide post card for Open Sans, the name in Open Sans, over the same photo of a wide green field under a cloudy sky.](./images/open-sans-16x9.webp){full desktop}

### 4. Arial

![Tall story card for Arial: the name in Liberation Sans and "No. 4 most used web font of 2026 · score 48" in a dark band under a photo of sand dunes under a clear blue sky.](./images/arial-9x16.webp "Arial on a 9:16 story card, drawn in Liberation Sans, an open-source look-alike."){right wrap}

Arial is the most common system font: the body font on 29 of Webaloha's 511 homepages and on 2.1% of those Fonts Over Time checks. The cards show sand dunes under a clear blue sky.[^10]

![Wide post card for Arial, the name in Liberation Sans, over the same photo of sand dunes under a clear blue sky.](./images/arial-16x9.webp){full desktop}

### 5. Poppins

![Tall story card for Poppins: the name in Poppins and "No. 5 most used web font of 2026 · score 40" in a dark band under a photo of an abstract painting.](./images/poppins-9x16.webp "Poppins on a 9:16 story card."){right wrap}

Poppins is one of only two fonts that all six sources list, with Inter, and the Web Almanac finds it on about 6% of pages. The cards show an abstract painting.[^11]

![Wide post card for Poppins, the name in Poppins, over the same photo of an abstract painting.](./images/poppins-16x9.webp){full desktop}

### 6. Montserrat

![Tall story card for Montserrat: the name in Montserrat and "No. 6 most used web font of 2026 · score 28" in a dark band under a photo of mountains above a hazy valley.](./images/montserrat-9x16.webp "Montserrat on a 9:16 story card."){right wrap}

Montserrat is fifth on Google Fonts, at 12.15 billion views a week, and on about 3.6% of pages in the Web Almanac. The cards show mountains above a hazy valley.[^12]

![Wide post card for Montserrat, the name in Montserrat, over the same photo of mountains above a hazy valley.](./images/montserrat-16x9.webp){full desktop}

### 7. Google Sans

![Tall story card for Google Sans: the name in Google Sans and "No. 7 most used web font of 2026 · score 25" in a dark band under a photo of brightly painted houses beside a canal.](./images/google-sans-9x16.webp "Google Sans on a 9:16 story card."){right wrap}

Google Sans is third on Google Fonts, at 30.5 billion views a week, but the body font on only 5 of Webaloha's 511 homepages. The cards show brightly painted houses beside a canal.[^13]

![Wide post card for Google Sans, the name in Google Sans, over the same photo of brightly painted houses beside a canal.](./images/google-sans-16x9.webp){full desktop}

### 8. Helvetica Neue

![Tall story card for Helvetica Neue: the name in Nimbus Sans and "No. 8 most used web font of 2026 · score 24" in a dark band under a photo of the village of Lauterbrunnen in Switzerland.](./images/helvetica-neue-9x16.webp "Helvetica Neue on a 9:16 story card, drawn in Nimbus Sans, an open-source look-alike."){right wrap}

Helvetica Neue is the body font on 12 of Webaloha's 511 homepages and on 1.4% of those Fonts Over Time checks. The cards show the village of Lauterbrunnen in Switzerland.[^14]

![Wide post card for Helvetica Neue, the name in Nimbus Sans, over the same photo of the village of Lauterbrunnen in Switzerland.](./images/helvetica-neue-16x9.webp){full desktop}

### 9. Geist

![Tall story card for Geist: the name in Geist and "No. 9 most used web font of 2026 · score 21" in a dark band under a photo of a pine forest in fog.](./images/geist-9x16.webp "Geist on a 9:16 story card."){right wrap}

Geist, from Vercel, is the body font on 4.1% of the homepages Fonts Over Time checks, more than Roboto there. The cards show a pine forest in fog.[^15]

![Wide post card for Geist, the name in Geist, over the same photo of a pine forest in fog.](./images/geist-16x9.webp){full desktop}

### 10. Helvetica

![Tall story card for Helvetica: the name in Nimbus Sans and "No. 10 most used web font of 2026 · score 18" in a dark band under a photo of a snow-covered mountain in the Swiss Alps.](./images/helvetica-9x16.webp "Helvetica on a 9:16 story card, drawn in Nimbus Sans, an open-source look-alike."){right wrap}

Helvetica is the body font on 11 of Webaloha's 511 homepages and on 0.7% of those Fonts Over Time checks. The cards show a snow-covered mountain in the Swiss Alps.[^16]

![Wide post card for Helvetica, the name in Nimbus Sans, over the same photo of a snow-covered mountain in the Swiss Alps.](./images/helvetica-16x9.webp){full desktop}

### 11. PingFang SC

![Tall story card for PingFang SC: the name in Noto Sans SC and "No. 11 most used web font of 2026 · score 17" in a dark band under a photo of a bamboo forest.](./images/pingfang-sc-9x16.webp "PingFang SC on a 9:16 story card, drawn in Noto Sans SC, an open-source look-alike."){right wrap}

PingFang SC, Apple's Simplified Chinese system font, is the body font on 13 of Webaloha's 511 homepages. The cards show a bamboo forest.[^17]

![Wide post card for PingFang SC, the name in Noto Sans SC, over the same photo of a bamboo forest.](./images/pingfang-sc-16x9.webp){full desktop}

### 12. Lato

![Tall story card for Lato: the name in Lato and "No. 12 most used web font of 2026 · score 15" in a dark band under a photo of a turquoise beach seen from above.](./images/lato-9x16.webp "Lato on a 9:16 story card."){right wrap}

Lato is eighth on Google Fonts, at 7.33 billion views a week, and the body font on 1.4% of the homepages Fonts Over Time checks. The cards show a turquoise beach seen from above.[^18]

![Wide post card for Lato, the name in Lato, over the same photo of a turquoise beach seen from above.](./images/lato-16x9.webp){full desktop}

### 13. Source Sans

![Tall story card for Source Sans: the name in Source Sans and "No. 13 most used web font of 2026 · score 14" in a dark band under a photo of a mountain stream running over rocks.](./images/source-sans-9x16.webp "Source Sans on a 9:16 story card."){right wrap}

Source Sans is the body font on 15 of Webaloha's 511 homepages, more than Lato or Poppins there. The cards show a mountain stream running over rocks.[^19]

![Wide post card for Source Sans, the name in Source Sans, over the same photo of a mountain stream running over rocks.](./images/source-sans-16x9.webp){full desktop}

### 14. Proxima Nova

![Tall story card for Proxima Nova: the name in Montserrat and "No. 14 most used web font of 2026 · score 13" in a dark band under a photo of a night sky full of stars.](./images/proxima-nova-9x16.webp "Proxima Nova on a 9:16 story card, drawn in Montserrat, the closest free match."){right wrap}

Proxima Nova is the only commercial font in the top 15, and the body font on 12 of Webaloha's 511 homepages. The cards show a night sky full of stars.[^20]

![Wide post card for Proxima Nova, the name in Montserrat, over the same photo of a night sky full of stars.](./images/proxima-nova-16x9.webp){full desktop}

### 15. Times New Roman

![Tall story card for Times New Roman: the name in Liberation Serif and "No. 15 most used web font of 2026 · score 12" in a dark band under a photo of a historic library.](./images/times-new-roman-9x16.webp "Times New Roman on a 9:16 story card, drawn in Liberation Serif, an open-source look-alike."){right wrap}

Times New Roman is effectively tied with DM Sans for 15th, and the body font on 5 of Webaloha's 511 homepages. The cards show a historic library.[^21]

![Wide post card for Times New Roman, the name in Liberation Serif, over the same photo of a historic library.](./images/times-new-roman-16x9.webp){full desktop}

## Thanks for reading

We publish research like this on GBTI Network. To catch the next one, follow us on [X](https://x.com/gbti_network), [LinkedIn](https://www.linkedin.com/company/gbti-network/posts), [Bluesky](https://bsky.app/profile/gbti.bsky.social), [YouTube](https://www.youtube.com/@gbti_network) or [Reddit](https://www.reddit.com/r/GBTI_network).

For a weekly roundup of what the network publishes, scroll down to the "Get the weekly digest" box below this article and add your email. It is free.

[^1]: Google Fonts, [Analytics](https://fonts.google.com/analytics), font views over the 7 days from December 2 to 9, 2026.
[^2]: HTTP Archive, [Web Almanac 2025: Fonts](https://almanac.httparchive.org/en/2025/fonts), published January 15, 2026. The chapter gives a range for each font (Roboto: 10 to 10.7% of pages); the score uses the middle of each range.
[^3]: [Fonts Over Time](https://fontsovertime.com/), share of homepages by body font, 9,547 homepages crawled weekly, latest crawl November 29, 2026. A generic "system-ui" entry is left out.
[^4]: Webaloha, [fonts used by top websites in 2026](https://webaloha.co/fonts-used-by-top-websites-2026/), body font on 511 homepages behind the Tranco top 1,000 domains, measured September 26, 2026.
[^5]: Muzli, [font pairings 2026](https://muz.li/blog/font-pairings-2026/), headline and body fonts on 2,190 design-gallery sites, January to October 2026.
[^6]: Emblematic, [State of web design 2026](https://emblematic.dev/reports/state-of-web-design-2026), web fonts loaded and shown on 390 hand-picked homepages, measured November 17, 2026.

[^7]: Photo on the Roboto cards: "Serene Mountain Lake Reflection at Dawn" by eberhard grossgasteiger on [Pexels](https://www.pexels.com/photo/serene-mountain-lake-reflection-at-dawn-29609552/).
[^8]: Photo on the Inter cards: "Modern Architectural Glass Facade with Reflections" by Jan van der Wolf on [Pexels](https://www.pexels.com/photo/modern-architectural-glass-facade-with-reflections-31375721/).
[^9]: Photo on the Open Sans cards: "Vast Green Grass Field Under Blue Sky and White Clouds" by Quang Nguyen Vinh on [Pexels](https://www.pexels.com/photo/vast-green-grass-field-under-blue-sky-and-white-clouds-6877860/).
[^10]: Photo on the Arial cards: "Sand Dunes in the Desert" by Mo Eid on [Pexels](https://www.pexels.com/photo/sand-dunes-in-the-desert-18672830/).
[^11]: Photo on the Poppins cards: "Abstract Painting" by Steve A Johnson on [Pexels](https://www.pexels.com/photo/abstract-painting-1050822/).
[^12]: Photo on the Montserrat cards: "Brown Mountains" by Ingo Joseph on [Pexels](https://www.pexels.com/photo/brown-mountains-551876/).
[^13]: Photo on the Google Sans cards: "Multicolored Concrete Houses Beside Canal" by Chait Goli on [Pexels](https://www.pexels.com/photo/multicolored-concrete-houses-beside-canal-2031762/).
[^14]: Photo on the Helvetica Neue cards: "Village of Lauterbrunnen in Switzerland" by Josh Klassen on [Pexels](https://www.pexels.com/photo/village-of-lauterbrunnen-in-switzerland-14699769/).
[^15]: Photo on the Geist cards: "Misty Forest with Pine Trees in Fog" by eberhard grossgasteiger on [Pexels](https://www.pexels.com/photo/misty-forest-with-pine-trees-in-fog-31979792/).
[^16]: Photo on the Helvetica cards: "Snow-covered Swiss Alps with Village Rooftops" by Parth Patel on [Pexels](https://www.pexels.com/photo/snow-covered-swiss-alps-with-village-rooftops-37713461/).
[^17]: Photo on the PingFang SC cards: "Photo of a Bamboo Forest" by Tom Van Dyck on [Pexels](https://www.pexels.com/photo/photo-of-a-bamboo-forest-15549131/).
[^18]: Photo on the Lato cards: "Aerial View Photography of a Turquoise Beach" by Jess Loiterton on [Pexels](https://www.pexels.com/photo/aerial-view-photography-of-a-turquoise-beach-4784200/).
[^19]: Photo on the Source Sans cards: "Serene Mountain Stream Flowing Through Rocks" by Carsten Ruthemann on [Pexels](https://www.pexels.com/photo/serene-mountain-stream-flowing-through-rocks-34444188/).
[^20]: Photo on the Proxima Nova cards: "Starry Night Sky" by Felix Mittermeier on [Pexels](https://www.pexels.com/photo/starry-night-sky-1205301/).
[^21]: Photo on the Times New Roman cards: "Historic Library Interior with Bookshelves" by Thomas balabaud on [Pexels](https://www.pexels.com/photo/historic-library-interior-with-bookshelves-37340932/).
