# Image Preview in Prompt Studio

A Claude Code mod: hover a pasted `[Image #1]` and the picture opens by the pointer, in a small window of its own or drawn in the terminal. Click it to open a verified preview copy in a desktop viewer.

```text
[Image #1] hover to preview · click to open        ← hover: the picture opens by the pointer
──────────────────────────────────────────────────
❯ what is wrong in this screenshot? [Image #1]
```

- **While you write**: hover `[Image #N]` for a preview, including in mixed drafts and while the gallery is open. With images alone, click to open the desktop viewer or, over SSH or without a supported viewer, the Studio pane. With a mix of attachments or an active gallery, click the chip to preview in the pane. Use ‹ / › to switch between images and text, and Open for the desktop viewer. When a draft has neither a window nor a transcript row for the card, Studio draws a small color thumbnail above the prompt instead.
- **After you send it**: hover `[Image #N]` on the first line of a prompt you typed, or the `⎿ [Image #N]` rows Claude Code lists under it. The first line supports desktop clicks when a viewer is available. Resumed messages need a composer origin and the session’s stored image. An unstamped message or a label alone is not enough.

The preview shows only while the pointer is on the `[Image #N]` that opened it. Typing, sending the prompt or a click closes it, and so does the transcript moving under a sent prompt's; moving the pointer on the `[Image #N]` again opens it again.

Hovering needs the mouse, so it needs Claude Code's fullscreen interface (`"tui": "fullscreen"` in your settings, or `/config`).

## In a window, by the pointer

Where the terminal cannot draw a picture itself (Warp, iTerm2, Terminal.app, VS Code), the preview is a small borderless window outside the terminal: above the pointer and to its right, under it or to its left where the screen has no room, never over the pointer. It never takes the focus or the pointer, so you keep typing and hovering in the terminal, and it stands over every window, full-screen ones too.

The source is decoded to an 800-pixel preview raster, then fitted within 800 points and 70% of the screen for a hover window. Each system draws the window with what it has:

| System | The window | Needs |
| --- | --- | --- |
| macOS | An AppKit panel with the HUD material, round corners and a shadow, run by `osascript` (JavaScript for Automation) | Nothing to install |
| Windows | A Windows Forms tool window, run by PowerShell | Nothing to install |
| WSL | The same Windows Forms window, run by `powershell.exe` from WSL, by the Windows pointer | Nothing to install |
| Linux | A Tk tooltip window on X11, the picture shrunk to a PNG | Python's Tk (`python3-tk` on Debian and Ubuntu, `python3-tkinter` on Fedora) and ImageMagick |

Turn it off with the **Preview in a window** option (`/config`) to keep the preview in the terminal. Over SSH the desktop preview is disabled because it would open on the other machine. If the window fails, subsequent previews use the terminal when there is room.

## In the terminal

The attachment ribbon shares the area above the prompt with other mods. Studio leaves the row order unchanged; the ribbon is not pinned to a particular status row. This fork keeps the upstream floating card when it fits above the prompt. When a draft has too little transcript space, the preview uses the upstream pointer window instead of adding rows to the status band. If the window is disabled or unavailable, click the chip to open the image.

In Ghostty and kitty the terminal draws the picture itself, through the kitty graphics protocol, using the verified PNG bytes held in memory. The first card asks Claude Code whether the terminal drew it. If it cannot, Studio falls back to a window or colored cells. Elsewhere, without the window, it is drawn in colored block elements: each cell is sampled at eight by eight points, in linear light, and drawn with the half, eighth or quarter block (`▀ ▂ ▎ ▚ …`) that splits those points best, in their two colors, in any terminal with true color. Cells are coarse: a screenshot of text shows its layout, not text you can read.

```text
  12
╭──────────────────────────────────────────╮
│▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀│
│▃▁▁▘▘▁▃▀▀▖▗▀▖▗▀▏▊▎▗▘▃▗▀▖▀▂▁▉▚▉▘▏▗▀▖▗▀▖▀▀▀│   ← the picture, in color, over the transcript
│[Image #1] PNG · 151 KB                   │
╰──────────────────────────────────────────╯
[Image #1] hover to preview · click to open
```

The card floats over the transcript and moves nothing: the transcript does not scroll, the prompt does not jump, and the `[Image #N]` that opened it stays uncovered. A card from the row above the prompt floats over the lowest rows of the transcript; when there is too little room, it uses the pointer window or leaves the band unchanged if the window is unavailable. One from a sent prompt opens above the prompt or under its list, wherever there are more rows; where neither has six, it does not open.

Warp speaks the kitty graphics protocol, but not the Unicode placeholders Claude Code draws pictures with, so Warp cannot draw it in the terminal. `CLAUDE_CODE_FORCE_TERMINAL_IMAGES=1` makes this mod send the picture to a terminal Claude Code does not know draws pictures; it only helps in one that supports those placeholders. It sends the bounded preview as PNG bytes, at most 2 MiB; if no verified PNG is available it uses cells.

## Limits

- The text inside the prompt box can only be colored by a mod, not hovered, so while you write the pointer target is the row above it, not the `[Image #N]` in the box itself.
- In a sent prompt, the `[Image #N]` takes the pointer and the click in the prompt's first line only, before it would wrap: past that, the mod cannot tell where the line puts it. The `⎿ [Image #N]` rows show the preview but take no click, which Claude Code keeps for itself.
- A hover window stays two minutes at most, even with the pointer still on its `[Image #N]`: move off and back on to open it again.
- A click opens a verified PNG preview in Preview on macOS, a dedicated Windows Forms viewer on Windows and WSL, or a Tk window on Linux. It does not invoke the original attachment or a shell file association. If the viewer is unavailable, use the Studio pane.
- On Linux the window needs X11 (or XWayland): under Wayland alone there is none, and the terminal draws the card. Under XWayland the window may not stand by the pointer when the terminal is a Wayland window.
- Windows hover compiles its helper in memory; it does not load a shared temporary DLL. Windows and WSL command paths are covered by synthetic tests; this release is not a new Windows desktop acceptance run.
- Under WSL (`WSL_DISTRO_NAME` is set) the session is Linux but the desktop is Windows', so the window, the converter and the viewer are Windows': a WSLg window could not tell where the pointer is over a Windows terminal.
- Hovering needs the terminal to report mouse motion. A terminal multiplexer between Claude Code and the terminal must pass it on: in testing, herdr 0.9.1 did not, and no preview opened.
- PNG, JPEG, GIF, WebP and BMP files are accepted when the format matches, the file is regular and non-linked, and it is under the active project's identifiable session directory. For shortened project names, Studio checks the current session’s directory metadata against the project prefix and session ID. It neither reads transcript contents nor scans other projects. It keeps resized copies in the session's `prompt-studio` cache beside `images`. Changing the project root or session invalidates pending loads and cached previews. Studio closes its own windows, not the external macOS Preview windows the user opened. Desktop previews are checked against the in-memory PNG again before launch.
- A session resumed with `--continue` draws its rows all at once, its prompts apart from the rest; the mod puts them back in order by turns. A turn with no `done` line (one interrupted) can put a card a few rows off.
- It shrinks the picture with `sips` on macOS, ImageMagick (`magick` or `convert`) on Linux, and ImageMagick or PowerShell on Windows and under WSL (there `powershell.exe`, its variables passed through `WSLENV`). Without them, the card says it cannot read it.

## How it works

The image module ([`hooks/images.tsx`](hooks/images.tsx)), a surface module for the pointer targets ([`hooks/chip.tsx`](hooks/chip.tsx)), a decoder ([`hooks/pixels.ts`](hooks/pixels.ts)) and the window programs ([`hooks/window.ts`](hooks/window.ts)):

- `prompt.edit` and a look at the box every half second (a paste puts the placeholder there without an edit event) keep the list of `[Image #N]` in the draft.
- Historical rows queue image requests for the next poll instead of launching converters during rendering. Each image is found in the session's temp folder, shrunk to a BMP of 800 pixels with `sips`, ImageMagick or PowerShell, and parsed into pixels; each cell is sampled from them in linear light at eight by eight points.
- Desktop image-only drafts and history use a `Client` for each `[Image #N]`: in the band, a chip it draws; in a sent prompt, an unpainted region laid over the `[Image #N]` Claude Code draws, in the prompt and in the rows under it. It posts when the pointer comes onto it, moves on it and leaves it, and when it is clicked; a `ui.message` hook opens and closes the preview, or opens the image.
- In a window, a hover starts the system's program with `$.process.spawn`, told the picture, its largest side and how long it may stay (`IMAGE_PREVIEW_FILE`, `IMAGE_PREVIEW_SIZE`, `IMAGE_PREVIEW_LIFE`). It says `shown` once the window is up, then a `.` every tenth of a second, so the mod wakes to end it when the pointer leaves: it stops reading, and the program ends. One that ends without saying `shown` hands the previews back to the terminal.
- In the terminal, a `ui.render` hook on every transcript row notes which of its rows show. The card is drawn `position: "absolute"` (out of the flow, so it moves nothing) in the row that holds it: the lowest on screen for a chip of the band, the sent prompt itself or the lowest row for its list. It covers only rows drawn before that row, never the `[Image #N]` that opened it. Only the row the card leaves and the one it joins draw again (a state family, one flag per row).
- Where the terminal is sent the picture, the first card is sent again with `$.ui.blit`: taken, the terminal draws it; denied because the `Image` draws its `alt` there, the mod steps down, from PNG bytes to the window or the cells.

## Development

```bash
claude plugin validate ./plugins/prompt-studio   # from the repository root
claude plugin test ./plugins/prompt-studio       # runs hooks/register.test.tsx against the engine
```

MIT © Miguel Ángel Durán (midudev)
