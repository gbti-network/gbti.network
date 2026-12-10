// sow-453: the article component library, as one list a writer (or a writer's agent, through the MCP tool
// list_components) can read. Owner, 2026-10-13: "expand our MCP server to list all available library components for
// use for our writers submitting content through the MCP srver." Every block the renderers know is here; a test
// fails when a renderer learns a fence this list does not describe (KNOWN_FENCES in content-blocks.mjs).
import { IMAGE_LAYOUT_WORDS } from './image-attrs.mjs';
import { LIST_STYLE_WORDS } from './list-attrs.mjs';

const F = '```';

export const COMPONENTS = Object.freeze([
  {
    name: 'callout',
    kind: 'fence',
    purpose: 'A highlighted box for a tip, a warning, a note or extra information. Add the word small after the variant to set the box in smaller type, for example a calculation beside a chart.',
    syntax: `${F}callout <info|note|warning|tip> [small]\nText of the callout. **Bold**, *italic*, \`code\` and [links](https://example.com) work.\n${F}`,
    example: `${F}callout tip\nSave your work before you update a plugin.\n${F}`,
    renders: 'Site, preview and extension reader: a coloured box. Cross-posts: a code block.',
  },
  {
    name: 'embed',
    kind: 'fence',
    purpose: 'A video player (YouTube, Vimeo, TikTok, Rumble). Add the word lightbox to show a full-width poster that opens the player in the page lightbox, which loads nothing until the reader clicks.',
    syntax: `${F}embed [lightbox]\n<one video URL>\n${F}`,
    example: `${F}embed lightbox\nhttps://www.youtube.com/watch?v=n-ETaiZvHns\n${F}`,
    renders: 'Site: the player, or with lightbox a poster that opens the lightbox. Preview and reader: the same. Cross-posts: the video thumbnail linking to it.',
  },
  {
    name: 'directory',
    kind: 'fence',
    purpose: 'A sortable list. Put it just before a run of entries; each entry is a "### #N. Name" heading and what follows it, up to the next "##" heading. Readers sort by score (the order written), category (the first tag of each entry) or subscribers. Add the word youtube for YouTube-style chips, the chosen one in YouTube red.',
    syntax: `${F}directory [youtube]\n${F}`,
    example: `${F}directory\n${F}\n\n### #2. Second channel\n...\n\n### #1. First channel\n...`,
    renders: 'Site and preview: a sort bar over the entries. Reader and cross-posts: nothing; the entries stay in the order written.',
  },
  {
    name: 'tags',
    kind: 'fence',
    purpose: 'A row of tags. The first tag is the primary one (green); the rest are outlined. In a directory, the first tag is the entry\'s category.',
    syntax: `${F}tags\n<primary tag>\n<more tags, one per line>\n${F}`,
    example: `${F}tags\nOfficial and community\nAlways included\n${F}`,
    renders: 'Site, preview and reader: chips. Cross-posts: an italic line.',
  },
  {
    name: 'bar',
    kind: 'fence',
    purpose: 'One measure as a labelled bar from 0% to 100%, with an optional note under it.',
    syntax: `${F}bar\nlabel: <what is measured>\nvalue: <whole percentage, 0% to 100%>\nnote: <optional line under the bar>\n${F}`,
    example: `${F}bar\nlabel: 2026 videos about WordPress\nvalue: 60%\nnote: 118K subscribers · 240 WordPress videos in 2026\n${F}`,
    renders: 'Site, preview and reader: the label and value over a bar. Cross-posts: "**60%** label (note)".',
  },
  {
    name: 'facts',
    kind: 'fence',
    purpose: 'A labelled fact table, one "Label: value" per line. Add {bar} after a percentage to draw a small bar in that row.',
    syntax: `${F}facts\n<Label>: <value>\n<Label>: <percentage> {bar}\n${F}`,
    example: `${F}facts\nType: Official and community\nSubscribers: 118K\nAbout WordPress: 60% {bar}\n${F}`,
    renders: 'Site, preview and reader: a two-column table. Cross-posts: a bulleted list with bold labels.',
  },
  {
    name: 'stats',
    kind: 'fence',
    purpose: 'A strip of big numbers with labels, with an optional small caption above. In a directory, the first part of the caption (before a ·) is the entry\'s category.',
    syntax: `${F}stats\ncaption: <optional small line above>\n<value>: <label>\n<value>: <label>\n${F}`,
    example: `${F}stats\ncaption: Official and community · Always included\n118K: subscribers\n60%: of 2026 videos about WordPress\n240: WordPress videos in 2026\n${F}`,
    renders: 'Site, preview and reader: the number strip. Cross-posts: an italic caption and a line of bold figures.',
  },
  {
    name: 'button',
    kind: 'fence',
    purpose: 'A link shown as a button. The label on the first line, an http or https URL on the second. Add the word primary for a filled green button.',
    syntax: `${F}button [primary]\n<label>\n<https URL>\n${F}`,
    example: `${F}button\nSubscribe to @WordPress\nhttps://www.youtube.com/@WordPress?sub_confirmation=1\n${F}`,
    renders: 'Site, preview and reader: an outlined button, or filled with primary. Cross-posts: a plain link.',
  },
  {
    name: 'reveal',
    kind: 'fence',
    purpose: 'A section readers can skip or open. A short summary always shows (an optional weight bar with a legend, and an optional note); the part after --- stays closed until the reader clicks the label. Weights must add up to 100, at most 6 parts. The part after --- takes paragraphs, "- " lists, **bold**, *italic*, `code` and links.',
    syntax: `${F}reveal <label, such as Show the full formula>\nweights: <Name> <number>, <Name> <number>\nnote: <optional line under the bar>\n---\n<what opens on request>\n${F}`,
    example: `${F}reveal Show the full formula\nweights: Focus 40, Volume 20, Reach 20, Engagement 20\nnote: Then **× 0.75** for channels run by plugin or theme companies.\n---\n**Score = 100 × (0.4 × Focus + 0.2 × Volume + 0.2 × Reach + 0.2 × Engagement) × Seller**\n\n- **Focus:** share of 2026 videos about WordPress\n${F}`,
    renders: 'Site, preview and reader: the summary, then a Show and Hide toggle, closed at first. Cross-posts: everything written out open.',
  },
  {
    name: 'audio',
    kind: 'fence',
    purpose: 'Play a recording, such as the podcast version of an article, under a label and its length. The source is EITHER a file on gbti.network (src: ./audio/<file>.mp3 for a recording the author uploaded in the WorkBench podcast block, committed in the audio/ folder beside the article and played on a published, public article only; or src: lines under /media/podcasts/ for a site-wide recording, Opus in an .ogg file first, then an MP3 copy; nothing downloads until play; style: card swaps the browser bar for the card) OR one soundcloud:, spotify: or apple: line holding the page link copied from that service, played in the service\'s own player (SoundCloud tracks and playlists, Spotify and Apple Podcasts episodes and shows). An optional link: (and link-label:) adds a link out to the recording\'s own page; without words it reads, for example, Listen on Spotify.',
    syntax: `${F}audio <label...>\nlength: <how long>\nsrc: ./audio/<name>.mp3 (an upload) or src: /media/podcasts/<name>.ogg and .mp3\nstyle: card (optional, files only)\nlink: <page address> (optional)\nlink-label: <its words> (optional)\n${F}\n\nor, for a provider, one of these in place of the src: lines:\nsoundcloud: https://soundcloud.com/<account>/<track>\nspotify: https://open.spotify.com/episode/<id>\napple: https://podcasts.apple.com/<country>/podcast/<name>/id<show>?i=<episode>`,
    example: `${F}audio Listen to the podcast version\nlength: 22 minutes\nsrc: /media/podcasts/how-ai-agents-replace-web-dashboards.ogg\nsrc: /media/podcasts/how-ai-agents-replace-web-dashboards.mp3\n${F}`,
    renders: 'Site, preview and reader: the label and length with the link out beside them (under the player on a phone), then the browser player, the card, or the provider\'s own player. Cross-posts: the label as a link to the MP3 file or the provider page, with the length and the link out.',
  },
  {
    name: 'faq',
    kind: 'fence',
    purpose: 'Questions and answers as an accordion: each question is a row with a plus sign, and its answer opens under it while the question stays in view. Every answer starts closed. A question is a line starting with Q:, and its answer is the lines below it up to the next Q:. An answer is ordinary markdown: paragraphs, lists, bold, links, and footnote markers, which number with the rest of the article.',
    syntax: `${F}faq\nQ: <question>\n<answer>\n\nQ: <question>\n<answer>\n${F}`,
    example: `${F}faq\nQ: What is the latest version of Minecraft Java?\nThe latest release is 26.3. Mojang shipped it on 15 September 2026.\n\nQ: Why do some servers still run 1.8?\nThe sources do not state a reason.\n${F}`,
    renders: 'Site, preview and reader: the questions as rows between rules, each answer closed until its question is clicked. Cross-posts: every question in bold with its answer written out under it.',
  },
  {
    name: 'cards',
    kind: 'fence',
    purpose: 'A grid of cards, such as products or projects to try: two across in the article column (three with cards 3) and one on a phone. Each card is a picture, a name, a line of text and a small meta line (versions, a price), and with a link: the whole card is the link, with label: as its link line (Read more when there is none). A line holding only --- starts the next card. The picture is an ordinary image line, ./images/<file> beside the article, an https address or a site path, and it is shown at 16 by 10. Every field is plain text, so put no links or footnote markers in them.',
    syntax: `${F}cards [3]\n![<alt text>](./images/<file>.webp)\ntitle: <name>\ntext: <one line>\nmeta: <small print>\nlink: https://<address>\nlabel: <link line>\n---\n<the next card>\n${F}`,
    example: `${F}cards\n![Jockey Radio music discs in many colours](./images/jockey-radio.webp)\ntitle: Jockey Radio\ntext: Live radio, streams and your own audio on music discs, heard through Simple Voice Chat.\nmeta: Minecraft 26.2 · Free\nlink: https://gbti.network/projects/jockey-radio/\nlabel: See the plugin\n---\n![A Traveler's Chest on a sandy shore](./images/travelers-chest.webp)\ntitle: Traveler's Chest\ntext: Chests that refill themselves after a cooldown you set.\nmeta: Minecraft 1.20 to 1.20.4, 1.21 to 1.21.11, 26.1 to 26.3\nlink: https://gbti.network/projects/travelers-chest/\nlabel: See the plugin\n${F}`,
    renders: 'Site, preview and reader: the cards in a grid that steps down to one column as the page narrows; on the site the pictures are resized like any article image. Cross-posts: each card as its picture, its name in bold linking to its page with its line, and its meta in italics.',
  },
  {
    name: 'row',
    kind: 'fence',
    purpose: 'Two or three pictures side by side in one row, at one shared height, together filling the article column, such as a tall and a wide version of the same design. On a phone they stack, each full width, in the order written. Each picture is an ordinary image line, ./images/<file> beside the article, an https address or a site path; caption: (optional, plain text) shows once under the row. Put a footnote marker in the paragraph above, not in the caption.',
    syntax: `${F}row\n![<alt text>](./images/<file>.webp)\n![<alt text>](./images/<file>.webp)\ncaption: <one line>\n${F}`,
    example: `${F}row\n![Tall story card for Roboto over a mountain lake at dawn](./images/roboto-9x16.webp)\n![Wide post card for Roboto over the same lake](./images/roboto-16x9.webp)\ncaption: Roboto on a 9:16 story card and a 16:9 post card.\n${F}`,
    renders: 'Site, preview and reader: the pictures in one row at one height, stacked on a phone; on the site they are resized like any article image. Cross-posts: each picture on its own, then the caption in italics.',
  },
  {
    name: 'bars',
    kind: 'fence',
    purpose: 'A ranked bar chart drawn as text the reader can select: each row is a name and its number on one line with a full-width bar under it, scaled to the largest number (or to max:). Rows keep the order they are written in. caption: (above the rows), note: (below them), max: and fonts: are optional. With fonts: names, each name is set in the font it names (Roboto, Inter, Open Sans, Poppins, Montserrat, Google Sans, Geist, Lato, Source Sans, Noto Sans SC, and Arial, Helvetica, Helvetica Neue, Times New Roman, PingFang SC and Proxima Nova in open-source look-alikes), so a font ranking shows each font. A trailing * on a name is kept as a footnote mark. A number may end in %.',
    syntax: `${F}bars\ncaption: <one line above the rows>\nmax: <number>\nfonts: names\n<name>: <number>\n<name>: <number>\nnote: <one line below the rows>\n${F}`,
    example: `${F}bars\ncaption: Relative usage index, Roboto = 100.\nfonts: names\nRoboto: 100\nInter: 97\nOpen Sans: 64\nArial*: 48\nnote: * A system font, drawn in an open-source look-alike.\n${F}`,
    renders: 'Site and preview: the chart in a bordered card, names in their own fonts when fonts: names is set. Extension reader: the same chart with the names in the body font. Cross-posts: the caption and note in italics and each row as a bullet with its number in bold.',
  },
  {
    name: 'image layout',
    kind: 'suffix',
    purpose: `Place an image. Add words in braces after the image line: ${IMAGE_LAYOUT_WORDS.join(', ')} (wrap goes with left or right; desktop hides the image on a phone, with its caption).`,
    syntax: '![alt text](./images/name.webp){<words>}',
    example: '![A dashboard screenshot](./images/dashboard.webp){full}',
    renders: 'Site, preview and reader: the layout. Cross-posts: the image, with the brace words shown as text after it.',
  },
  {
    name: 'list style',
    kind: 'suffix',
    purpose: `Change a list's markers. Add one word in braces to the FIRST item: ${LIST_STYLE_WORDS.join(', ')}.`,
    syntax: '- First item {<word>}',
    example: '1. First step {lower-alpha}\n2. Second step',
    renders: 'Site, preview and reader: the marker style. Cross-posts: a plain list, with the brace word shown as text.',
  },
]);

/** What the MCP tool list_components returns. */
export function listComponents() {
  return {
    components: COMPONENTS.map((c) => ({ ...c })),
    notes: 'Blocks go in the markdown body. A fence is three backticks, the block name, the lines, then three backticks. validate_content warns about a malformed block before you publish.',
  };
}
