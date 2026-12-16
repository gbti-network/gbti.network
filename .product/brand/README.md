# GBTI brand assets

The GBTI Network logo package: the chalice mark, the palette, the avatar set, the social cover set, and the
favicon set, for manual reuse (social profiles, decks, print, third-party tools). The live style guide is at https://gbti.network/brand/ and the same
mark art drives the site header, the favicons, and the browser-extension icons.

## Palette

| Name        | Hex       | Use                                             |
|-------------|-----------|-------------------------------------------------|
| Ink         | `#25232b` | primary dark, text, mark on light, icon tiles   |
| Brand green | `#1f9e5f` | accent, primary actions, mark on light          |
| Mint        | `#5fd49a` | green on dark, secondary accent                 |
| Paper       | `#faf9f8` | warm off-white page base                        |

Type: Baloo Da 2 (display and wordmark), Hanken Grotesk (body), JetBrains Mono (labels).

## Files

`logo/`: the chalice mark, named by the ground it sits on rather than by a colour. Square canvas, the glyph
trimmed and centered.

- `mark-ink.png`: ink mark, for light backgrounds.
- `mark-green.png`: brand-green mark, for light backgrounds.
- `mark-white.png`: white mark, for ink or green backgrounds.
- `mark-mint.png`: mint mark, for ink backgrounds.

`avatars/`: the mark centered on a brand ground at 1024 x 1024, for social profiles and app directories. The
mark sits at 50 percent of the canvas, which clears the 25 percent clear-space rule with room to spare and
survives every platform's circle crop. The square files are full bleed (for platforms that crop themselves);
the `-round` files are pre-cropped circles with transparent corners, for surfaces that do not crop. The same
files are served under https://gbti.network/brand/avatars/.

- `avatar-ink.png` / `avatar-ink-round.png`: white mark on ink. The primary avatar.
- `avatar-green.png` / `avatar-green-round.png`: white mark on brand green.
- `avatar-white.png` / `avatar-white-round.png`: ink mark on white, for dark surrounding UI.

`covers/`: the social profile banners (the white lockup on a brand ground with the top-right glow), rendered at
each platform's native dimensions. Three grounds per platform: `ink` (solid), `green` (the green radial), and
`ink-green` (ink with the green glow), each in three lockup alignments: `-left`, `-center`, and `-right`
(`cover-<platform>-<ground>-<alignment>.png`). Most platforms overlay the round profile avatar on the banner's
bottom-left, where it clashes with a left lockup; pick center or right there, and check the platform's current
overlap before choosing left. Any choice reads as one system. The same files are served under
https://gbti.network/brand/covers/ and are the images shown on the brand page's social section.

**Superseded on 2026-12-16 by brand 2.0.** The matrix described above is gone. Each platform now has ONE
cover, built by `npm run build:brand` into `2.0/covers/` and served from the same URL, with the chalice
centred on a concrete texture and the tagline bottom right. No cover spells out GBTI, because the account
name already does. Two figures in the old list were wrong and are corrected here:

- `cover-x.png`: 1500 x 500.
- `cover-bluesky.png`: 3000 x 1000.
- `cover-reddit.png`: 1920 x 384.
- `cover-linkedin.png`: **4200 x 700**, not the 1584 x 396 this file used to give. That figure is a
  PERSONAL profile cover and never applied to a company page. LinkedIn's own published Page cover spec is
  4200 x 700, exactly 6:1, and the smaller numbers in circulation (1512 x 256, 1128 x 191) share that
  ratio, so one file at this size downscales to whichever is really being served.
- `cover-devto.png`: 1500 x 500.
- `cover-dailydev.png`: 1500 x 300.
- `cover-substack.png`: 1456 x 816.
- `cover-youtube.png`: 2560 x 1440, with the whole lockup inside the 1546 x 423 TV-safe area so a TV crop
  cannot take the tagline off the bottom.
- Mastodon is gone, not renamed: the account was retired in sow-159.

`favicons/`: the mark on an ink rounded tile, at the standard sizes.

- `favicon-16x16.png`, `favicon-32x32.png`, `favicon-48x48.png`, `favicon-180x180.png`, `favicon-192x192.png`,
  `favicon-512x512.png`.
- `apple-touch-icon.png`: 180, for iOS home-screen.

## Lockup

The horizontal lockup is the mark plus the wordmark "GBTI" in Baloo Da 2, with the tagline "NETWORK" in mono
beneath. The mark sits at the wordmark's optical height, with a fixed gap. On light grounds use the ink mark and
ink wordmark; on ink or green grounds use the white mark and white wordmark.

## Usage rules

- Keep clear space of at least 25 percent of the mark on every side.
- Do not stretch the mark. Keep its aspect ratio.
- Do not place the mark on a low-contrast ground. Keep it legible.
- Do not recolor the mark outside this palette.

## Related packages

The Chrome Web Store listing set (marquee, small promo tile, store icon, four feature screenshots) lives in
the sibling folder `.product/chrome-extension/` and is served under https://gbti.network/brand/chrome-extension/
(shown on the brand page's Chrome extension listing section).

## Source

Built from the DesignSync "GBTI Logo Package" project. The 1.0 PNGs were derived from the packaged monogram at the
project's export resolution. For a higher-resolution or vector master, export from the DesignSync project.
