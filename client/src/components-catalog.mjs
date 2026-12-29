// sow-453: the article component library, as one list a writer (or a writer's agent, through the MCP tool
// list_components) can read. Owner, 2026-10-13: "expand our MCP server to list all available library components for
// use for our writers submitting content through the MCP srver." Every block the renderers know is here; a test
// fails when a renderer learns a fence this list does not describe (KNOWN_FENCES in content-blocks.mjs).
import { IMAGE_LAYOUT_WORDS } from './image-attrs.mjs';
import { LIST_STYLE_WORDS } from './list-attrs.mjs';
import { MEMBER_MARKER } from './member-content.mjs';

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
    purpose: 'A grid of cards, such as products or projects to try: two across in the article column (three with cards 3) and one on a phone. Each card is a picture, a name, a line of text and a small meta line (versions, a price), and with a link: (a full https address, a site path is not accepted) the whole card is the link, with label: as its link line (Read more when there is none). A line holding only --- starts the next card. The picture is an ordinary image line, ./images/<file> beside the article, an https address or a site path, and it is shown at 16 by 10. Every field is plain text, so put no links or footnote markers in them.',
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
  // Chain #6 (owner, 2026-12-15: "make sure that our MCP has an excellent understanding of our available components"):
  // the markdown the site renders that is not a fence. Each was real before this list named it; an agent that was
  // never told wrote around it. test/components-catalog.test.mjs renders every example through the site pipeline and the reader.
  {
    name: 'table',
    kind: 'markdown',
    purpose: 'A table in GitHub markdown: a header row, a row of dashes under it, then one line per row, the cells between | pipes. A column of numbers lines up on the right. A table with at least 5 rows under the header and one column that is numbers all the way down gets sort controls on its headings, so readers can reorder it. A cell counts as a number with thousands separators, a currency sign or a percent sign ($7.99, 1,200, 45%); a column of numbers sorts by value and any other column alphabetically. To decide yourself, put <!-- sort: on --> on the line just before the table to give it sort controls whatever its shape, or <!-- sort: off --> to keep the order as written (steps, or a ranking that must not move). The sort controls show on the published page only, not in the preview.',
    syntax: '<!-- sort: on|off --> (optional, the line before)\n| <heading> | <heading> |\n| --- | --- |\n| <cell> | <cell> |',
    example: '<!-- sort: on -->\n| Plugin | Active installs |\n| --- | --- |\n| Jockey Radio | 1,200 |\n| Traveler\'s Chest | 850 |\n| Simple Voice Chat | 4,000,000 |',
    renders: 'Site: the table, scrolling sideways on a narrow screen, with sort controls when it earns them or the marker asks. Preview and reader: the table in the order written; the sort controls are on the published page. Cross-posts: the markdown table. The marker never shows.',
  },
  {
    name: 'footnote',
    kind: 'markdown',
    purpose: 'A numbered note, the usual way to cite a source. Put [^1] right after the words it supports and a line "[^1]: <the note>" anywhere in the body, usually at the end. Label them 1, 2, 3 in the order they are first cited: the published page numbers notes in that order across the whole article (faq answers included), and the preview and the reader show the label as written, so numbers keep all three the same. Notes are listed at the end with a link back to each citation. A marker with no matching line stays as plain text. With a members-only section (see rules), each part is drawn on its own, so keep every note line in the same part as its citations: notes for the public part go above the marker.',
    syntax: 'Text that needs a source.[^1]\n\n[^1]: The source, with a [link](https://example.com).',
    example: 'The agent server is a single file.[^1]\n\n[^1]: It is [gbti-network-mcp.mjs](https://gbti.network/extension/gbti-network-mcp.mjs), which runs with Node 20 or newer.',
    renders: 'Site: a small raised number linking to the note in a list at the end, with a back link. Preview and reader: the same, showing the label as written. Cross-posts: the markdown as written.',
  },
  {
    name: 'footnotes',
    kind: 'fence',
    purpose: 'Notes at the bottom with no numbers or markers in the text, for a piece the owner wants that way (a story, where a raised number would break the reading). Anything that cites sources claim by claim uses footnote instead. One note per line, with bold, italic, code and https links. Put it last in the body, and do not mix it with numbered [^1] notes, which would draw a second list.',
    syntax: `${F}footnotes\n<one note per line>\n${F}`,
    example: `${F}footnotes\nThis story is a retelling of a Chinese parable, inspired by [an English adaptation](https://example.com).\nIts dialogue is a creative addition.\n${F}`,
    renders: 'Site, preview and reader: a small "Footnotes" heading over the notes in small type, exactly like numbered footnotes but with no numbers or back links. Cross-posts: "Footnotes" in bold, then each note as a paragraph.',
  },
  {
    name: 'dialog',
    kind: 'fence',
    purpose: 'Spoken lines set apart from the narration, in a book serif, set in from the text. Wrap only what a character says; the line that introduces it ("The farmer explained:") stays an ordinary paragraph. One spoken paragraph per line, quotes as written, with bold, italic, code and https links. A speech of several paragraphs is one block. Add large after the name for a short closing line set a size up.',
    syntax: `${F}dialog [large]\n<one spoken paragraph per line>\n${F}`,
    example: `The farmer explained:\n\n${F}dialog\n"When I realized that all my labor amounted to a bowl of rice each day, I determined that I could produce that bowl of rice for myself."\n${F}\n\nBuddha closed his eyes and spoke once more:\n\n${F}dialog large\n"Only a bowl of rice."\n${F}`,
    renders: 'Site, preview and reader: the lines in the Newsreader serif at full ink, set in from the text, quotes as written; large sets them a size up. Cross-posts: each line as a plain paragraph, quotes and all.',
  },
  {
    name: 'contents',
    aliases: ['toc', 'sections', 'chapters', 'jump', 'table-of-contents', 'in-this-article', 'on-this-page', 'jump-to'],
    kind: 'fence',
    purpose: 'A picture contents list near the top of an article: one tile per section, each a picture and the section name, linking to that section. Any of these names opens it: contents, toc, sections, chapters, jump, table-of-contents, in-this-article, on-this-page, jump-to. A word after the name picks the look: posters (the default; also poster, tall) is four tall tiles across with the name on a dark band; stills (also grid, wide, frames) is two across, the whole picture with the name and a second line under it; list (also menu, rows) is a small picture beside the name and second line. Each tile is a picture line, then the text of the heading it links to, written exactly as the heading is; the link is made for you. The text splits at its first colon: the part before is the name, the part after is the second line (stills and list only). Optional lines: label: replaces the word Contents above the tiles (once, anywhere in the block); crop: left or crop: right, inside a tile, picks which side of a wide picture a poster shows (center when absent). Start each further tile with a line holding ---.',
    syntax: `${F}contents [posters|stills|list]\nlabel: <optional words above the tiles>\n![<alt text>](./images/<file>.webp)\n<the heading text this tile links to>\ncrop: <left|right, posters only, optional>\n---\n<the next tile>\n${F}`,
    example: `${F}contents\n![The Osiris crew in close-up, rendered in photoreal CG](./images/osiris.webp)\nFinal Flight of the Osiris: photoreal CG\n---\n![A figure on a tiled roof before a full moon and a red sky](./images/program.webp)\nProgram: red sky and black grass\ncrop: right\n${F}\n\n## Final Flight of the Osiris: photoreal CG\n\nThe only short made entirely in CG.\n\n## Program: red sky and black grass\n\nA training fight in feudal Japan.`,
    renders: 'Site, preview and reader: the tiles in the chosen look, each linking to its heading on the same page; on a phone posters and stills go two across and list one; on the site the pictures are resized like any article image. Cross-posts: the label in bold, then each section name linking to that section on the gbti.network article, with its second line after it.',
  },
  {
    name: 'captioned image',
    kind: 'markdown',
    purpose: 'An image with a caption under it: an image on its own line with the caption in quotes after the address. The caption is plain text, with no links, formatting, footnote markers or double quotes; cite a source in the paragraph above. The image layout words (see image layout) go after it in braces and apply to the image and caption together. Use the alt text to describe the picture and the caption to say why it is there.',
    syntax: '![<alt text>](<./images/<file>.webp, or a site path> "<caption>"){<optional layout words>}',
    example: '![The GBTI Network logo on a dark background](/og-image.png "The card a GBTI page shows when it is shared without a picture of its own.")',
    renders: 'Site, preview and reader: the image with the caption under it. Cross-posts: the image, with the caption as its title.',
  },
  {
    name: 'code block',
    kind: 'markdown',
    purpose: 'Code, a command or a config file, shown exactly as written. Three backticks and a language name (js, bash, json, yaml, php, python and so on), the code, then three backticks. A fence named after a block above (callout, faq, cards) is that block; any other name is a code block in that language, so a mistyped block name shows as code. For a short piece inside a sentence, use single backticks.',
    syntax: `${F}<language>\n<code>\n${F}`,
    example: `${F}bash\nclaude mcp add gbti-network -- node ./gbti-network-mcp.mjs\n${F}`,
    renders: 'Site: coloured by language. Preview and reader: the code as written, in a code box. Cross-posts: the fence as written.',
  },
]);

/**
 * Rules for writing a body that are not visual blocks: what is kept, what is removed, and the one marker that
 * changes who can read part of an item. Returned to the agent by list_components; the WorkBench handbook shows only
 * COMPONENTS. The raw HTML list names the useful tags of the sanitizer's allowlist (src/lib/markdown-sanitize.mjs);
 * a test proves each one survives and that the ones it leaves out are removed.
 */
export const RAW_HTML_TAGS = Object.freeze(['details', 'summary', 'kbd', 'sub', 'sup', 'del', 'ins', 'br', 'dl', 'dt', 'dd', 'q', 'samp', 'var']);

export const WRITING_RULES = Object.freeze([
  {
    name: 'members-only section',
    rule: `A line holding only ${MEMBER_MARKER} splits the body. On a public item, everything after it is for members: the published page shows a locked panel in its place, and the section never reaches the repository or a cross-post as readable text. On an item whose visibility is "members", the part before it stays public as a teaser and the rest is locked. Use it once per body. Without it, a public item is entirely public and a members item is entirely locked. Everything after the marker, headings included, is locked and left out of the list of contents, so put a ## heading above the marker when readers should see what the locked part is about. Keep footnote lines in the same part as their citations. visibility is an input of add_post, add_product and add_prompt, public when left out.`,
  },
  {
    name: 'headings',
    rule: 'The title is the page heading, so start the body with text or a ## section heading, never a # heading (one is turned into ## when the page is built). Use ## for sections, since the article\'s list of contents is built from the ## headings, and ### for parts of a section.',
  },
  {
    name: 'raw HTML',
    rule: `Prefer markdown and the blocks above. A few HTML tags are kept when written by hand: ${RAW_HTML_TAGS.join(', ')}. Every other tag is removed when the page is built, including script, style and video, and so are class and style attributes on the kept tags. Put a video or a player in the embed or audio block, never in an iframe.`,
  },
  {
    name: 'pictures',
    rule: 'A picture of your own is written as ./images/<name> and its file is sent in the images argument of add_post, add_product or add_prompt (the file rules are under images). A site path such as /og-image.png is used as written and needs no upload. Give every picture alt text that says what it shows. For a picture made somewhere else (a stock photo, an official still, another site), send credit (the credit line, such as "Photo by Jane Doe on Pexels") and source (the https page it came from) with it in images, and credit it in the footnotes too. Publishing removes each picture\'s existing metadata, including any record that an image generator made it, and writes in the page it is published on with its credit.',
  },
  {
    name: 'links',
    rule: 'Write links as [words](https://address). A link to another site opens in a new tab on its own, so do not add target or rel. In an ordinary link, a page on gbti.network may be written as its path, such as /projects/jockey-radio/; the link: of a card and the address of a button must be a full https address. A partner\'s name may be linked for you when the page is built.',
  },
]);

/** Every component's name, in catalog order: the list_components tool description is built from it. */
export function componentNames() {
  return COMPONENTS.map((c) => c.name);
}

/** What the MCP tool list_components returns. */
export function listComponents() {
  return {
    components: COMPONENTS.map((c) => ({ ...c })),
    rules: WRITING_RULES.map((r) => ({ ...r })),
    notes: 'Blocks go in the markdown body. A fence is three backticks, the block name, the lines, then three backticks. Read rules too: they say what a page keeps, what it removes, and how to lock a section for paid members. validate_content warns about a malformed block before you publish.',
  };
}
