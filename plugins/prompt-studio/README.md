# Prompt Studio

[简体中文](README.zh-CN.md) · [Image rendering](IMAGES.md) · [Preview build migration](native/README.md) · [Development and verification](DEVELOPMENT.md)

Select drafts, edit multiline text, and preview attachments locally without a model call or a vendor-specific terminal. Version 0.3.3 was tested in the Claude Code 2.1.358 terminal. Use fullscreen for the attachment ribbon, hover and mouse controls.

```text
/plugin install prompt-studio --marketplace shkey/claude-code-mods
```

## Updating Prompt Studio

Starting with 0.3.3, Studio leaves the order of rows above the prompt unchanged. Look for the attachment labels rather than a fixed position next to the status band. If you use Turn Compass, copy any local edits and close the Studio pane before picking a suggestion for an empty draft.

Version 0.3.2 prevents a pending selection from carrying over to another session, isolates previews when you switch projects, locates images in long project paths and dismisses previews when you page through attachments. If the underlying draft changes, the pane flags your local copy. Copy any edits you want to keep, then choose **Refresh** to load the current draft.

Update at the original scope. For a project installation, run these commands inside the project with `project` instead of `user`. Check the installed version (`0.3.3` or later for the new row behavior), then start a fresh session without `--plugin-dir`.

```sh
claude plugin marketplace update claude-code-mods
claude plugin update prompt-studio@claude-code-mods --scope user
claude plugin list --json
```

## Upgrading from Image Preview

This marketplace replaces `image-preview` 0.2.6 with `prompt-studio`. Keep `image-preview@better-claude` separate: don't enable two preview implementations. The marketplace rename can move settings without installing the new runtime. Check the old scope, enabled state and `window` preference first. Refresh the market, inspect the list, and **only for an enabled old installation missing the new runtime**, install the new ID at the same scope (example: user). Installation enables it. If the old plugin was disabled, skip installation until you want it enabled.

```sh
claude plugin marketplace update claude-code-mods
claude plugin list --json
```

```sh
# If the old popup setting was off, keep it off. Otherwise omit --config window=false.
claude plugin install prompt-studio@claude-code-mods --scope user --config window=false
claude plugin list --json
```

Use the original scope (`project` instead of `user` for a project installation). Confirm the new version, installation path and preference. If `image-preview@claude-code-mods` is still installed and enabled, disable that exact ID at its original scope before testing the new copy. Keep the old copy installed until the new one has been verified; never delete caches to force migration. Start a fresh session without a development override.

## Controls

| Key | Effect |
| --- | --- |
| F6 or Ctrl+X then S | Highlight the current composer draft. Type or Backspace to replace it in one native edit. Esc cancels. |
| Ctrl+_ | Native undo, including native paste and image references. |
| Ctrl+X then E or I | Open the local editing buffer or attachment inspector. Click the field when the prompt still owns the keyboard. |
| Ctrl+G | Use the native external editor for the expanded original, including previously folded pastes. |

```text
/studio
```

At an edge where a native deletion would do nothing, switch to the other deletion key as prompted. Use native undo for both text and attachments.

Click the editing field before typing. Use Ctrl+J for a new line and Find / With for literal replace-all. **Enter / Copy edits** sends the buffer to the clipboard, without replacing the draft or sending a prompt. Copy before closing if you want to keep the buffer. Then close the pane, check the current draft and paste explicitly. To edit and save directly, close the pane and use the host’s Ctrl+G. While the pane is shown, Studio guards ordinary prompt edits and single Enter from reaching the underlying composer; close it before using native prompt commands.

### Hover for a quick look, click for details

Hover an image to peek; move away to dismiss. Drafts can show a terminal thumbnail where the usual transcript card or window is unavailable. If the host passes the original text in the same edit transaction, hover a text chip for up to three lines, or click it to read and copy that block. If Claude Code exposes only a label, the chip shows a hint, not the paste. Close the pane and press **Ctrl+G** to view or edit the full draft in your configured external editor.

The **‹ / ›** controls cycle through attachments in draft order. **All** returns to the list, **Esc** closes it, and **View** opens the list directly. In mixed drafts, click an image to preview it here, then **Open** to view a verified PNG copy in the desktop viewer. In image-only drafts, click to open the desktop viewer. Over SSH or without a supported desktop viewer, the same click opens the Studio pane. If a native paste changes the attachment list, use **Refresh** to see the current draft. Copy any local edits before switching to a new attachment. Numbered PDF, File and Document labels are references only, not file contents.

Desktop actions are available only for successfully decoded images from the current session, not over SSH. The viewer receives a resized preview, not the original attachment.

The release does not relay terminal input, export drafts automatically or bundle a runnable external editor. If you used either prerelease helper, [return to a normal launch](native/README.md).

A native paste can bypass the edit hook entirely. For large or image pastes **delete the selection first**, then paste. Studio cannot undo or rewrite a late native insertion on your behalf. An unchanged external file may leave the original block folded. Unknown blocks and images are never reconstructed from label strings. The panel won't overwrite a mixed draft. Text transactions are limited to 131,072 UTF-16 code units. No clipboard polling, transcript scraping or model calls. The image module uses per-session temporary files as described in the image guide.

## Configuration

```text
/plugin configure prompt-studio@claude-code-mods
```

`imagePreview`, `textPreview`, `window` and `shortcuts` default on. `window` controls image popups only. `ctrlA` and `toolbar` default off. Enable `toolbar` to show actions for plain text too. Enable `ctrlA` to replace line-start when Control+A actually reaches the prompt. For preview-only use, disable `shortcuts` and `textPreview`. The mod never edits terminal settings. To use Command+A, make a **Claude-only** terminal profile send F6 instead of selecting the terminal. Keep terminal Select All on another key; do not remap all programs blindly. Use F6 or the two-step chord if your host cannot scope the binding.

## Troubleshooting

- **Clicking a text chip shows a folded-paste hint:** Claude Code did not give the mod the original. Close the pane and press Ctrl+G. Pasting again does not guarantee that the mod will receive the text.
- **Ctrl+G reports that the editor is disabled:** restore your previous `VISUAL` / `EDITOR` and restart Claude Code. The prerelease editor integration is no longer supported.
- **Image hover works but no desktop popup appears:** the `window` setting is for images only. SSH does not open a viewer on the remote machine. Click the image chip or use **View** for the terminal preview.

## References and development

- [Development and verification](DEVELOPMENT.md): dev startup, logic ownership, regression commands and migration checks.
- [Image rendering](IMAGES.md) · [Preview build migration](native/README.md) · [Upstream source and license](THIRD_PARTY_NOTICES.md).
