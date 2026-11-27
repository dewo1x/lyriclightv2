# Wordlight (Windows 10/11)

Your lyrics as an iMessage-style chat. Main lyrics arrive as grey received messages, background vocals as blue sent messages.

## Run it

1. Install Node.js LTS from https://nodejs.org
2. In this folder run `npm install`, then `npm start`.
   (If Electron says it "failed to install correctly": `node node_modules\electron\install.js`, then `npm start`.)
3. Play a song in the **Spotify desktop app** (or Apple Music for Windows) and **left-click the purple tray icon**.

Installer: `npm run dist`, or push to GitHub and run the included workflow (Actions tab).

## Controls

- **Tray left-click** or **Ctrl+Alt+L**: open / close the fullscreen lyrics. **Click anywhere** or **Esc** closes.
- **Ctrl+Alt+← / →** (overlay open): nudge the current song's lyrics 100 ms earlier / later. It is remembered. **Ctrl+Alt+↑** resets.
- **Tray right-click**: Settings, per-song timing, start with Windows, quit.

## What you get

- **Messages only**: grey received bubbles for lyrics, blue sent bubbles for (background vocals). Choose how many previous lines stay visible.
- **Instrumental breaks**: only for gaps longer than 15 s. `♪ Entered the chat.` appears when the gap begins and `♪ Left the chat.` 2 s before the lyrics resume. Shorter gaps are ignored.
- **Four backgrounds**: Pure Black, White, Light Gray, or Cover Art (blurred, zoomed artwork with flowing gradients from its dominant colors). Your choice is remembered.
- **Frosted glass** (optional): a soft rectangular glass panel that blurs the lyrics scrolling through it. Fixed, tuned look; on or off.
- **Typography**: SF UI for English, Kohinoor Devanagari for Devanagari, switched automatically per character. You can import your own .ttf in Settings, Appearance.
- **Song completion**: `Sent · time` with blue double ticks under the last main message, or `Delivered · time` under the last blue message if the song ends on background vocals.
- **Notifications**: orange flashing "Word-synced lyrics not found" (lyrics exist, but only line-synced) and red flashing "Lyrics not found". They can be turned off in Settings, Lyrics.
- **Motion**: spring-physics pop-ins and upward pushes, staggered song changes, animated Settings. Respects Windows' reduced-motion setting. Nothing runs while the overlay is hidden.

## Lyrics and sync

- Song info and artwork come from the Windows media session (`smtc.ps1`). Windows 10 1809 or newer.
- Lyrics come from [LRCLIB](https://lrclib.net) (line-level timing; word timing inside a line is estimated). Wordlight picks the entry whose length is closest to your track and honors `[offset:]` tags. Lyric files with word timing (Enhanced LRC) are used for exact sync.
- **Extra lyrics server** (Settings, Lyrics): any LRCLIB-compatible address, tried before LRCLIB. [Karalyr](https://github.com/lemara98/karalyr) is an open example that stores word-synced lyrics.
- Words inside ( ) in lyrics are treated as background vocals.

## Notes

- Developed by **Dewoix**.
- The bundled SF Pro Text Heavy and Kohinoor Devanagari fonts were supplied by the project owner. Check their licenses before redistributing; keep them out of public repositories.
- Settings: `%APPDATA%\wordlight\settings.json`
