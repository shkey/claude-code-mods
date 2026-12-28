# Claude Code mods: composer, cockpit and session history

**English** · [简体中文](README.zh-CN.md)

Choose a Claude Code terminal mod by what you want to do. Install, configure, update or remove each one independently.

[Install](#install) · [Use and configure](#use-and-configure) · [Update](#update) · [Contribute a mod](CONTRIBUTING.md)

## Product groups

| Group | Plugins | Use it for |
| --- | --- | --- |
| Prompt Composer | [prompt-studio](plugins/prompt-studio/README.md), [turn-compass](#turn-compass) | Edit the current draft, preview attachments and optionally generate next-step suggestions. |
| Session Cockpit | [status-band](plugins/status-band/README.md), [prompt-timeline](plugins/prompt-timeline/README.md) | Observe the current run and jump around the active conversation. |
| Session History | [resume-lens](plugins/resume-lens/README.md) | Search and resume a previous session in the current project. |

The groups are documentation profiles, not runtime dependencies. `turn-compass` may send conversation excerpts to a separate model and can incur charges; `prompt-studio`, `status-band`, `prompt-timeline` and `resume-lens` do not call a model for their normal local UI features.

Prompt Studio, Resume Lens and the Turn Compass terminal UI were tested with Claude Code 2.1.358. The other mods were tested with 2.1.332. These are tested versions, not minimum-version claims. Use the fullscreen terminal renderer for prompt navigation, image hover and the full-window session browser.

## Install

Add the marketplace once, then choose a profile or run just the line for the plugin you want. If you’re upgrading from Image Preview in this marketplace, [check the old scope and settings before refreshing](plugins/prompt-studio/README.md#upgrading-from-image-preview).

```sh
claude plugin marketplace add shkey/claude-code-mods --scope user
```

### Input enhancement

```sh
claude plugin install prompt-studio@claude-code-mods --scope user
```

### Input enhancement + AI suggestions

```sh
claude plugin install prompt-studio@claude-code-mods --scope user
claude plugin install turn-compass@claude-code-mods --scope user
```

### Current-session cockpit

```sh
claude plugin install status-band@claude-code-mods --scope user
claude plugin install prompt-timeline@claude-code-mods --scope user
```

### Session history

```sh
claude plugin install resume-lens@claude-code-mods --scope user
```

To install a single plugin, run only its line. If this marketplace is already installed but a mod is missing, refresh it using the first command under [Update](#update). Restart Claude Code without a development `--plugin-dir` for the same mod. Select the fullscreen renderer in `/config`, or set `"tui": "fullscreen"` in your Claude Code settings.

If you already use Better Claude's Image Preview, disable that copy before running this one. This leaves it installed:

```sh
claude plugin disable image-preview@better-claude --scope user
```

## Use and configure

Starting with Prompt Studio 0.3.3, the attachment ribbon is no longer pinned above Status Band. Look for the attachment labels rather than a fixed row. No change to installation order is needed.

### status-band

The band appears above the prompt. Click rows with an arrow to see tool-call, file, permission, or agent details. When more than five tool types are counted, click `[all N types]` to see every type and its count above the recent calls. Click `[history]` in the Git row or run `/status-band git` to browse commits reachable from the local `HEAD`. Scroll in the pane and click `Load older commits` to load the next page. Git is optional; without it, the Git row is omitted. Historical metrics depend on the current session's local transcript. `tps~` is an end-to-end estimate, not decode speed.

Use these commands to inspect or change local display preferences:

```text
/status-band order
/status-band hide tools
/status-band show tools
/status-band expand
/status-band collapse
```

See the [status-band guide](plugins/status-band/README.md) for all rows and commands.

### prompt-timeline

Click a prompt in the fullscreen terminal's right-hand pane to jump to it. Click `回复` to jump to a single reply, or `回复 N` to choose a segment when the prompt has multiple replies. Click `工具 N` to list that prompt's tool calls and jump to a call or its folded group. Recognized Bash commands show a short preview without raw arguments. After compaction, older entries can remain in the timeline even if Claude Code no longer displays those messages. Scroll within the pane to see more entries. Use the native close button to hide it. To reopen it, run:

```text
/prompt-timeline
```

On Claude Code 2.1.332, the pane opens automatically at 144 columns or more. At 110–143 columns, open it with the command. Below 110 columns or in classic mode, it does not render. Tool buttons are on by default. See [configuration](plugins/prompt-timeline/README.md#configuration) to hide them. If Claude Code remembers a wider dock, drag the divider to resize it. See the [prompt-timeline guide](plugins/prompt-timeline/README.md) for details.

### resume-lens

Restart Claude Code in a project with saved sessions. Run this in the Claude Code prompt:

```text
/resume-lens
```

Click a session or use **j / k** to preview it without switching. Press **1** for the overview, **2** for recent exchanges, or **3** for tools and files. Use **/** to search loaded previews, **?** for help, **r** to resume, and **q** to close. On narrow screens, press **v** to switch between the list and preview.

The interface is in Chinese. See the [安装与使用指南](plugins/resume-lens/README.md) for search examples, privacy notes and troubleshooting. The built-in `/resume` remains available.

### turn-compass

Generation is **off by default**. After installation, start a fresh session and try the built-in examples without calling a model:

```text
/compass demo long
```

Hover a suggestion in fullscreen mode for a preview. Click **+** to see the full text or the page number to cycle through long suggestions. Click a suggestion to fill an empty draft, then edit and send it yourself.

For on-demand recaps, run the following command, ask a question, then click the generation button above the prompt:

```text
/compass manual
```

Use `/compass on` for automatic generation, `/compass stats` to check usage, and `/compass off` to stop. Generation sends conversation excerpts to a separate model (Haiku 5.5 by default) and may incur charges. The default limit is 20 calls per plugin load, not a spending cap. Recaps and suggestions follow the user's language; the controls are in Chinese. See the [Turn Compass guide](plugins/turn-compass/README.md) for configuration and privacy details.

### prompt-studio

Use **F6** or **Ctrl+X then S** to select the draft. **Ctrl+X then E** opens a multiline editing buffer (copy edits, no automatic draft replacement) or attachment browser. In fullscreen, hover a text or image chip for a quick preview, or click a chip in a mixed draft for the full view. **‹ / ›** cycles through text and images in draft order. In image-only drafts, a click opens a verified preview in a desktop viewer, or the Studio pane over SSH or without a supported viewer.

Install and start Claude Code normally. If a text chip has no original available, close the pane and press **Ctrl+G** to view or edit the full draft in your configured editor. Hovering or clicking a preview never exports the draft or calls a model.

The `window` setting enables image popups where supported; it does not control text hover. For an existing installation, open the configuration dialog:

```text
/plugin configure prompt-studio@claude-code-mods
```

Upgrading from Image Preview? [Check migration](plugins/prompt-studio/README.md#upgrading-from-image-preview). A marketplace refresh alone may not install the new ID. Contributors: see the [development and verification guide](plugins/prompt-studio/DEVELOPMENT.md).

## Update

Refresh the marketplace and update each mod you installed. Restart Claude Code afterward.

```sh
claude plugin marketplace update claude-code-mods
claude plugin update status-band@claude-code-mods --scope user
claude plugin update prompt-timeline@claude-code-mods --scope user
claude plugin update resume-lens@claude-code-mods --scope user
claude plugin update turn-compass@claude-code-mods --scope user
claude plugin update prompt-studio@claude-code-mods --scope user
```

To check the installed source, version, scope, and enabled state:

```sh
claude plugin list --json
```

## Uninstall

Run the commands for the mods you want to remove:

```sh
claude plugin uninstall status-band@claude-code-mods --scope user
claude plugin uninstall prompt-timeline@claude-code-mods --scope user
claude plugin uninstall resume-lens@claude-code-mods --scope user
claude plugin uninstall turn-compass@claude-code-mods --scope user
claude plugin uninstall prompt-studio@claude-code-mods --scope user
```

If you no longer want any mods from this marketplace, remove the marketplace too:

```sh
claude plugin marketplace remove claude-code-mods
```

## Contributing

Start in a dedicated worktree. The scaffold creates only a new plugin directory; it does not edit the marketplace or install anything. Replace `example-mod` with your ID. Run the last command as the integrator **after** registering the plugin and updating both homepages.

```sh
python3 -I scripts/mods.py new example-mod
python3 -I scripts/mods.py check example-mod
```

```sh
python3 -I scripts/mods.py check --static --base origin/main
```

Use the last installable revision as the comparison base. See the [contributor guide](CONTRIBUTING.md), [architecture](docs/architecture.md) and [combination checks](docs/testing-matrix.md) for type checks, shared files and release verification.

## Upstream & acknowledgments

Thanks to the maintainers of these projects. The source import is listed separately from design references: you do not need to install any of these upstream plugins to use this marketplace.

| Project | Relationship |
| --- | --- |
| [Better Claude / Image Preview](https://github.com/midudev/better-claude/tree/79282ad5c55313a65ab5e0de103d5eda99292e4c/plugins/image-preview) by midudev | **Source import.** This repository integrates image code from `79282ad5c55313a65ab5e0de103d5eda99292e4c`. The [MIT license and copyright notice](plugins/prompt-studio/LICENSE) are preserved. See [upstream baseline and local differences](plugins/prompt-studio/THIRD_PARTY_NOTICES.md). |
| [prompt-rail](https://github.com/oikon48/prompt-rail) by oikon48 | **Design reference.** Inspired `prompt-timeline`'s docked prompt markers and click-to-jump interaction. |
| [Cockpit](https://github.com/MatheusChiodi/cockpit) by MatheusChiodi | **Design reference.** Inspired `status-band`'s theme-based colors, thin gauges, and Git summary. |
| [Claude Flightdeck](https://github.com/scasella/claude-flightdeck) by scasella | **Design reference.** Inspired `status-band`'s subagent controls and permission summaries. |
| [context-band](https://github.com/EricJamie/claude-code-mods) by EricJamie | **Design reference.** Informed early `status-band` context layouts and color experiments. |
