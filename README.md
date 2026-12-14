# Netflix Subtitle Filter

With a second subtitle enabled (AI or official), **W/S** moves it up/down and **A/D** moves it left/right. Each press shifts it by 1% of the video height or width, up to 25% in either direction. The extension saves the position.

When only imported local subtitles are active, use **W/S** to move subtitles up/down (2% per press, 4%–40%) and **A/D** to advance/delay them (0.5 seconds per press, ±30 seconds). Holding a key repeats the adjustment. Text inputs, IME composition, and Ctrl/Command/Alt/Shift combinations are ignored.

The independent **Disable featured titles on browsing pages** switch covers Home, Movies, TV Shows and other browsing pages. It collapses banners, mutes and pauses their media, removes media sources and aborts the browser’s current media load. Player replacements and source reassignment are handled continuously. Actual playback, detail dialogs and ordinary card previews are excluded. Refresh after disabling to recreate unloaded previews. This is not network request blocking: initial images, preview requests and Netflix-managed data requests may still occur.

**English** | [简体中文](./README.zh-CN.md)

[Repository](https://github.com/Ryan-H-S-Z/netflix-subtitle-filter) · [Report an issue](https://github.com/Ryan-H-S-Z/netflix-subtitle-filter/issues) · [Download releases](https://github.com/Ryan-H-S-Z/netflix-subtitle-filter/releases)

A Chrome Manifest V3 extension that works without a separate server. Once enabled, it filters title cards on Netflix Home, Movies, TV Shows, New & Popular, genre, My List, and search pages. Titles confirmed not to meet your subtitle requirements can either be hidden or kept with a red warning label. You can also load your own subtitle files on playback pages.

## Features

- Automatically filters existing Netflix title cards on Home, Movies, TV Shows, New & Popular, genre, My List, and search pages
- Supports both the newer Home card layout and the carousel layout used on Movies and TV Shows pages; movies are matched by Netflix title ID, while series are matched by show ID or exact show name
- Can be enabled or disabled globally; disabling it immediately restores all cards without deleting the subtitle catalog cache
- Saves rules once and automatically reapplies them after a refresh, category change, or future Netflix visit
- Supports Boolean language rules: languages within one condition group use OR, while separate condition groups use AND
- Supports combinations such as `(Traditional Chinese OR Simplified Chinese) AND English` and `(Traditional Chinese OR Simplified Chinese) AND Thai`
- Includes bilingual presets for Simplified Chinese + English and Traditional Chinese + English
- Includes a Chinese + Thai preset, which requires Thai plus either Chinese variant
- Defaults to English on a new installation; the interface, progress messages, and title-card labels can be switched between English, Simplified Chinese, and Traditional Chinese
- Always shows confirmed matching subtitle languages on title cards, including confirmed languages when other parts of a rule are still unknown
- When **Hide titles that do not meet the subtitle rule** is enabled, confirmed non-matches are hidden; when disabled, they remain visible with a red **Subtitle rule not met** label
- Keeps identified new releases visible while subtitle availability is uncertain and rechecks the selected language catalogs during browsing
- Keeps titles visible when catalog data is incomplete or cannot be read, preventing unknown titles from being incorrectly treated as unsupported
- Provides common presets and supports English, Thai, Japanese, Korean, and many other European and Asian subtitle languages
- Imports local `.srt`, `.vtt`, `.ass`, and `.ssa` subtitle files on playback pages
- Displays a second official subtitle or pretranslates a full subtitle track using your OpenAI API key, with adjustable placement and size
- Supports UTF-8, GB18030, Big5, and UTF-16 LE subtitle encodings
- Lets you adjust subtitle timing, font size, vertical position, and dark background
- Supports Netflix player fullscreen; if the browser makes the video element itself fullscreen, the extension temporarily uses a native browser subtitle track
- Reads subtitle files locally in the browser and never uploads them to a server

## Installation

### Install from a GitHub release

1. Open the [latest release](https://github.com/Ryan-H-S-Z/netflix-subtitle-filter/releases/latest).
2. Under **Assets**, download the file named `netflix-subtitle-filter-vX.Y.Z.zip`, then extract it.
3. Open `chrome://extensions/` in Chrome.
4. Enable **Developer mode** in the upper-right corner.
5. Select **Load unpacked** and choose the extracted folder.

Chrome cannot install this ordinary ZIP directly, so it must be extracted first. Future versions can be downloaded from the same latest-release page.

### Install from the source folder

1. Open `chrome://extensions/` in Chrome.
2. Enable **Developer mode** in the upper-right corner.
3. Select **Load unpacked**.
4. Choose this project's `netflix-subtitle-filter` folder.
5. Refresh any Netflix tabs that were already open.

## Usage

Choose the target language under **AI translation**. Official Netflix subtitles take priority. Choose a primary language in **Settings**. Automatic preferences apply at playback start and on episode changes. If the preferred primary track is missing, Netflix keeps its current selection.

**Settings → Features** groups the switches for subtitles, playback and library filtering. When automatic preferences are off, you can still load a track manually. Turning off AI translation stops further personal-key batches. Shared jobs already accepted by the server may finish. Traditional-to-Simplified conversion has a separate switch. Disabling conversion will never route that task to paid AI.

**Video quality** defaults to automatic. During playback, select a target resolution from the choices exposed by the player. The panel displays the actual decoded resolution. If playback stays at another resolution, the extension retries at most twice per minute. The target applies to the current title. Selecting automatic reloads the page. Turning off quality control stops retries. If the player offers no choices, check [Netflix playback settings](https://www.netflix.com/settings/playback). [Netflix adapts to the network, device and title](https://help.netflix.com/en/node/13444), so a fixed resolution cannot be guaranteed.

### Subtitle labels

1. Select **Any Chinese**, **Chinese + English**, or **Chinese + Thai** to enable filtering and apply that preset immediately.
2. Open **Custom rules** for additional presets and language combinations. Any language within a group matches, and every group must match. Select **Save and apply** to keep your changes.
3. Choose **Mark** or **Hide** for unmatched titles. This preference takes effect immediately.
4. Open Settings using the gear to change the interface language, turn off billboard previews, or clear the catalog cache.

For example, place Traditional Chinese and Simplified Chinese in the first group and English in the second group to create `(Traditional Chinese OR Simplified Chinese) AND English`. Netflix displays catalog-loading progress in the lower-right corner. The first load also builds compact title-ID and show-name indexes that are stored locally for later visits.

The enabled state and filtering rules are stored in `chrome.storage.sync`, so they are restored when you reopen the popup. The extension starts automatically on supported Netflix pages and rechecks cards added through Netflix's single-page navigation and lazy loading. After installing a new extension version or reloading it from the Extensions page, refresh Netflix tabs that were already open once.

While you browse, the extension reuses each selected language catalog for up to 24 hours. Home, Movies, TV Shows, My List, and other browsing pages share local indexes for the same region, Netflix profile, interface language, and subtitle language. Select **Clear and refresh catalog cache** to check the selected languages immediately.

Netflix can release a movie before its subtitle catalogs list it. The extension recognizes new-release and coming-soon rows, Netflix’s recently added, new season, and new episode badges, and titles in a recently verified release list. These cards stay visible while their subtitle status is uncertain, and any confirmed languages appear immediately. While you browse these cards, the extension rechecks the selected catalogs after an hour. Visiting **New & Popular** can trigger an earlier check when Netflix lists additional titles.

For an OR-only rule, place all languages in one condition group. For an AND-only rule, place one language in each separate group.

On a Netflix playback page, open **字幕与翻译** in the lower-right corner and choose a subtitle file. The text label collapses after five seconds, leaving a compact icon. It expands again when you move the pointer to that corner, hover over it, or focus it with the keyboard, and it stays expanded while the subtitle panel is open. If subtitles are out of sync, use the timing controls to move them earlier or later in 0.5-second steps.

The **Auto** encoding option distinguishes among UTF-8, GB18030, and Big5. If the text is still incorrect, choose an encoding manually; the current file is decoded again immediately, without selecting it a second time. To prevent unusual files from slowing the player, one subtitle file is limited to 16 MB and 50,000 cues.

On the rare pages where the video element itself enters fullscreen, the browser does not allow a normal overlay above it. The extension therefore places only the currently visible subtitle lines in a temporary native subtitle track and removes it immediately after exiting fullscreen. Native browser styling is used in this mode, so the extension's font-size, background, and position settings may temporarily have no effect.

## Dual subtitles and full-track AI translation

1. Open **Audio & Subtitles** during playback. Choose a primary Netflix subtitle and a language in the extension’s **Second subtitles** column. Selecting an official track displays it alongside the primary subtitle. The extension also displays official bitmap subtitles when the player provides their complete image package. Both operate independently of NflxMultiSubs and require no API key.
2. Choose a second language. For an AI track the extension fingerprints the source language, timestamp pairs and dialogue, then checks its local WebVTT file and the subtitle service. A remote cache hit returns the full file in one GET.
3. On a cache miss, AI translation starts automatically. The first request prioritizes cues within five minutes of the playback position in either direction, starting with upcoming dialogue. Each validated batch becomes available during playback. A personal OpenAI key takes priority and keeps the translation on this device. With a service token, the extension uploads the source track once and receives batches over a single streaming response. The service shares concurrent jobs for the same track and caches the complete WebVTT for future players.
4. Adjust the position, height and size in the player’s **字幕与翻译** panel. The extension reserves space for two lines of primary subtitles at first measurement and keeps the second track steady until the player resizes or switches fullscreen modes.

Each request includes the available title, source language, target language and numbered source cues. The prompt asks for idiomatic dialogue, consistent names and register, speaker separation, lyrics and sound labels. Thai and both Chinese scripts have specific language guidance. The extension validates cue IDs and aligns the translations with the original timestamps. Generation uses the selected billing account. Imported subtitle files stay on your device. [Netflix subtitle controls](https://help.netflix.com/en/node/372) · [OpenAI API quickstart](https://developers.openai.com/api/docs/quickstart)

## How filtering works and privacy

Regular Netflix browsing pages do not expose every card's subtitle list in the page. Using the Netflix session already present in the current tab, the extension reads title IDs from Netflix's official **Browse by Languages** catalog and compares them with the Netflix title IDs found on page cards. When server subtitle tags are enabled and a service token is configured, the extension also sends title identifiers, names and language indexes to the subtitle service for matching. Turning off server tags keeps matching local. The extension does not save cookies, login tokens, or complete Netflix responses; `chrome.storage.local` stores translated subtitle files, compact title-ID and normalized show-name indexes plus the cache metadata needed to scope and validate them.

On the Movies page, the extension compares playback IDs with the subtitle catalogs. On other pages a playback link may point to an episode, so the extension uses the parent show ID when available. For an unresolved link, an exact playback ID or normalized title match can still confirm a language. Cards without enough evidence stay visible.

Netflix's catalog interface is not a public developer API and may temporarily stop working after a website update. The extension therefore fails open: absence from a language catalog counts as unsupported only when that catalog is confirmed complete. Titles remain visible if loading fails, their ID cannot be parsed, or the extension cannot safely identify the outer card element. The popup also retains a link to Netflix's official subtitle catalog for manual verification.

The extension hides only outer card elements already mounted by Netflix using CSS; it does not delete or rebuild Netflix's React content. This allows every card to be restored when filtering is disabled and reduces interference with carousel controls, hover previews, and single-page navigation. If a row contains only a few matching cards, Netflix's virtual carousel may not mount additional items to fill the row, so empty space can remain at the end even though excluded cards themselves are hidden.

## Regional availability

Netflix explains that subtitle availability can depend on location, profile language preferences, the specific title, and the device. Caches are separated by country code and a non-readable hash derived from the current profile and Netflix interface locale; the raw profile ID is not stored. This extension does not change your region, bypass licensing restrictions, or download Netflix video. Card filtering uses the official catalog available to your account.

TV-show filtering checks whether the complete show appears in the official language catalog; it does not verify every season or episode. A result therefore means that the show offers the selected subtitle language in the current region, not that every episode is guaranteed to have identical availability.

## Feedback and bug reports

Please use [GitHub Issues](https://github.com/Ryan-H-S-Z/netflix-subtitle-filter/issues) to report bugs, request features, or share compatibility feedback. When reporting a filtering problem, include the Chrome version, Netflix page type, extension version, selected rule, expected result, and actual result when possible. Screenshots are helpful, but never include Netflix cookies, account credentials, or login tokens.

## Development and testing

Install Node.js, then run these commands in the project directory.

```bash
npm ci
npm test
npm run check
```

References:

- [Netflix: Why subtitles or audio aren't available in a specific language](https://help.netflix.com/en/node/101798)
- [Netflix: How to search and browse Netflix](https://help.netflix.com/en/node/47765)
- [Chrome: Manifest file format](https://developer.chrome.com/docs/extensions/mv3/manifest)

## Disclaimer

This project is not affiliated with Netflix, Inc. Netflix is a trademark of its respective owner.
