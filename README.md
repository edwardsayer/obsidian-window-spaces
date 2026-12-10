# Window Spaces — Multi-Window Workspaces & Sticky Notes for Obsidian

<div align="center">

> **Transform bare popouts into dedicated, distraction-free workstations.**  
> *Per-Window Layouts · Native Popout Activity Bars · Sticky Mode · Folder Spaces Synergy · Accent Identity Frames*

[![Downloads](https://img.shields.io/badge/dynamic/json?style=flat-square&logo=obsidian&color=7C3AED&label=Downloads&query=%24%5B%27window-spaces%27%5D.downloads&url=https%3A%2F%2Fraw.githubusercontent.com%2Fobsidianmd%2Fobsidian-releases%2Fmaster%2Fcommunity-plugin-stats.json)](https://obsidian.md/plugins?id=window-spaces)
[![Release](https://img.shields.io/github/v/release/edwardsayer/obsidian-window-spaces?style=flat-square&logo=github)](https://github.com/edwardsayer/obsidian-window-spaces/releases)
[![Obsidian Min Version](https://img.shields.io/badge/Obsidian-1.13.0%2B-purple?style=flat-square&logo=obsidian)](https://obsidian.md)
[![Platform](https://img.shields.io/badge/Platform-Desktop%20only-lightgrey?style=flat-square)](#-system-compatibility)
[![License](https://img.shields.io/badge/License-MIT-blue?style=flat-square)](LICENSE)

[ English ](README.md) | [ 繁體中文 ](README.zh-TW.md) | [ 简体中文 ](README.zh-CN.md)

---

</div>

## 💡 The Philosophy: Free Your Main Workspace

Obsidian’s vibrant plugin ecosystem and flexible layouts make it the ultimate **"Everything Notebook"**. But as our vaults grow, so does the clutter:

- 🗂️ **The Overcrowded Main Window**: Canvas whiteboards, Excalidraw sketches, Dataview dashboards, graph views, and complex note splits all compete for the exact same screen real estate.
- ⚡ **Context Switching Overhead**: Switching between project management, deep literature research, and daily task review constantly disrupts your open tabs, sidebars, and pane splits.
- 🖥️ **Underutilized Multi-Monitors**: Modern workstations feature multiple displays, yet managing distinct, persistent layouts across separate windows is difficult.

**Window Spaces** is an organic, seamless extension of Obsidian. Instead of cramming everything into a single main window, Window Spaces lets you isolate distinct workflows into dedicated **Popout Work Cabins (Spaces)**.

With **focus interception technology**, **popout activity bar engines**, and **per-window layout lifecycle management**, your heavy plugins, complex splits, and research setups effortlessly transition into independent windows — letting you focus on one task at a time with zero clutter.

---

## ⚖️ Obsidian Core Workspaces vs. Window Spaces

| Feature | Obsidian Native Workspaces | Window Spaces |
| :--- | :--- | :--- |
| **Scope of Layout** | Global (replaces main window & all splits) | **Per-Window (isolates independent popout cabins)** |
| **Popout Sidebar & Activity Bar** | ❌ None (bare popout windows only) | **✅ Full Native-like Left & Right Activity Bars** |
| **Visual Window Identity** | ❌ Generic, indistinguishable windows | **✅ 4-Side Accent Frames, Logos, & Status Badges** |
| **Filesystem Context Isolation** | ❌ Shows full vault file tree | **✅ Pairs with [Folder Spaces](https://github.com/edwardsayer/obsidian-folder-spaces) for directory scoping** |
| **File Routing Protection** | None; tabs and views across main/popout windows interfere with each other | **✅ Popout Routing: file opens from a popout sidebar go to that popout's center editor, explicit sidebar requests stay in that popout, and core (Outline, Backlinks) & community views (Grid Explorer) co-exist as independent multi-instances without interference** |
| **Dual Layout Collapse Guardrails** | ❌ Closing the last tab destroys container and breaks split layout | **✅ Dual Guardrails: Closing last central tab converts in-place to New Tab; sidebar last tab deletion prevention** |
| **Auto-Save Granularity** | Manual snapshot only | **✅ Per-Space Auto-Save (5s debounce + close snapshot)** |
| **Multi-Monitor Geometry** | Prone to multi-DPI shifts | **✅ Pixel-precise restoration with off-screen protection** |

---

## 🖼️ Visual Showcase

| 🗺️ Quartz Studio Work Cabin | 📁 Folder-Scoped Project Cabin |
| :---: | :---: |
| ![Quartz Studio flagship work cabin](assets/screenshots/01-hero-showcase.png) | ![Folder-scoped project cabin](assets/screenshots/02-folder-scoped-cabin.png) |
| *Emerald-accented popout with Canvas, architecture notes, and a live status badge* | *Folder Space Explorer keeps the Apollo project tree focused inside its own cabin* |

| 🧭 Popout Activity Bar | 🛡️ Dual Layout Guardrails |
| :---: | :---: |
| ![Popout Activity Bar context menu](assets/screenshots/03-popout-activity-bar.png) | ![Dual layout guardrails](assets/screenshots/04-layout-guardrails.png) |
| *Native-style activity bar, `Other views` submenu, and OS-aware rounded inset frame in a dedicated popout* | *Three-column layout preserved: central last tab becomes New Tab while the sidebar shows its protection Notice* |

| ⚙️ Activity Bar Settings | 🎨 Space Appearance |
| :---: | :---: |
| ![Activity Bar settings](assets/screenshots/05-settings-activity-bar.png) | ![Space appearance modal](assets/screenshots/06-space-appearance-modal.png) |
| *Drag-to-reorder controls and one-click import from the main window* | *Name, icon, accent color, and live preview for a distinctive Space identity* |

| 🧩 Unified Panels & Switcher |
| :---: |
| ![Unified Window Spaces panels and switcher](assets/screenshots/07-unified-panels.png) |
| *Folder Space Explorer on the left, Window Spaces panels in the center and right, plus a seven-space Project / Research / Writing switcher* |

| 🧩 Sidebar Switcher |
| :---: |
| ![Window Spaces switcher docked in the main window's right sidebar](assets/screenshots/08-window-spaces-switcher.png) |
| *The same panel docked in the main window's right sidebar: keyboard-driven switching across Project / Research / Writing sections* |

| 📌 Sticky Mode: Edge Rail & Side Panel | 🏷️ Sticky Mode in Switcher |
| :---: | :---: |
| ![Sticky Mode edge rail and collapsible side panel](assets/screenshots/10-sticky-mode-panel.png) | ![Sticky Mode badge and active indicator in Window Spaces switcher](assets/screenshots/12-sticky-mode-switcher.png) |
| *Screen-edge Activity Rail with expandable File Explorer side panel, pin/collapse controls, and floating-note shortcuts* | *Spaces in Sticky Mode display a `STICKY` badge and live active status alongside regular Window Spaces* |

| 🎛️ Per-Space Behavior & Routing |
| :---: |
| ![Space Behavior settings with Sticky Mode and per-space routing override](assets/screenshots/11-space-behavior-settings.png) |
| *Toggle Sticky Mode, auto-save, and per-space view routing (`Follow default` / `Enable` / `Disable`) per Space* |

---

## ✨ Key Features & Recent Highlights

### 🪟 1. Popout Activity Bar & Sidebar Engine *(New in v1.1+)*
Obsidian popout windows natively lack sidebars. Window Spaces injects a **true, native-like Activity Bar & Collapsible Sidebar engine** directly into popout windows:
- **Collapsible Sidebars**: Toggle left/right sidebars using native-styled toolbar buttons or customizable hotkeys.
- **Right-Click Context Menu**: Right-click directly on any Activity Bar icon to toggle view visibility, switch sidebars, or hide/show the activity bar and sidebar. Unclassified or file-type views (such as Bases, Canvas, or unopened community views) are grouped under **Other views**, offering **Try view** and **Add to / Remove from activity bar**.
- **Dynamic View Discovery & Prewarming**: Embed File Explorer, Bookmarks, Search, Outline, or third-party views directly in popouts. Add view includes registered and already-open views, using their display names when available.
- **Ultra-Smooth Sidebar Resizing**: Uses exact `borderBoxSize` measurements with a 1px change-threshold guard to eliminate sidebar jitter, bounce-back, and slow border shrinkage.
- **Drag-to-Reorder & One-Click Import in Settings**: Rearrange popout activity bar buttons with intuitive drag-and-drop, and import your current main window sidebar layout with a single click; resetting settings safely preserves your saved spaces.

### 🚀 2. Folder Spaces Synergy: Scoped Project Cabins
Pair Window Spaces with **[Folder Spaces](https://github.com/edwardsayer/obsidian-folder-spaces)** to achieve **Double Context Isolation**:
- **Window Isolation**: Window Spaces isolates the window lifecycle, multi-monitor position, popout activity bars, and accent frame themes.
- **Filesystem Scoping**: Dock a `Folder Space Explorer` in the popout sidebar, locking the visible file tree strictly to a specific project subfolder (e.g. `Projects/Apollo/`).
- **Smart Leaf Routing**: Clicking any file inside the scoped explorer routes directly into the popout's central editor without disturbing the sidebar structure.
- **Micro-Vault Experience**: Work in an isolated project cabin with zero visual clutter from the rest of your vault.

### 🎨 3. Visual Identity & Accent Window Frames *(New in v1.1+)*
Never lose track of your open cabins across multiple displays:
- **4-Side Perimeter Accent Frame**: Draws an OS-aware rounded inset frame in your Space's theme color (dynamically adapts to Windows 11/10, macOS, Linux, DPI scaling, and automatically resets corner radius to `0px` when maximized or fullscreen).
- **Custom Logos & Corner Folds**: Assign any Emoji or Lucide icon, paired with folded corner accents.
- **Status Bar Badge**: Displays the active space name and quick-save status at the bottom of the popout.
- **Atmospheric Accents**: Subtle theme glows on pane splitters and soft background tints on activity bars.

### 🎯 4. Popout Routing & Dual Layout Guardrails *(New in v1.2+)*
Obsidian's architecture is natively designed around a single main window. Views opened from a popout window — and notes opened from a popout's own sidebar — frequently land in the main window, steal focus, or overwrite each other, because Obsidian resolves those requests globally. Window Spaces routes them to the window that made them, paired with comprehensive layout collapse defenses:
- **Multi-Instance Concurrency for Core & Community Views**: Breaks Obsidian's singleton limitations. Native core views (Outline, Backlinks, Tags, Search, Bookmarks) and community plugin views (e.g. Grid Explorer, Notebook Navigator) can now **co-exist as multiple independent instances across different windows simultaneously** without stealing focus or colliding. Use the popout's activity bar or `Add view` to open a local instance of a view that is already open elsewhere.
- **Global Discovery with Explicit Popout Routing**: `getLeavesOfType()` keeps Obsidian's global results and ordering, `getLeftLeaf()` / `getRightLeaf()` stay native, and silent startup `ensureSideLeaf({ reveal: false })` calls are never hijacked into popouts. While a managed popout is focused, explicit `getLeaf("left"/"right")` / `ensureSideLeaf()` requests select or create local sidebar leaves, and file opens from its sidebar target the editor area. You can override **Route views to their popout windows** globally or per Space (`Follow default` / `Enable` / `Disable`) in Space Settings without disabling per-window note context. This switch cannot stop another plugin that performs the same kind of routing (for example Folder Spaces); such a plugin has to be disabled, or asked for an equivalent switch.
- **Per-Window Event Gating & Active File Tracking**: Intercepts `file-open` event broadcasts and `workspace.getActiveFile()`. An Outline in Window A strictly tracks the note active in Window A, while an Outline in Window B tracks Window B — completely eliminating cross-window context bleeding. During tab switches the live active note takes priority over the cached note, and the cache keeps a window's note context while a sidebar or another window holds focus.
- **Dynamic View Discovery in Add view**: `Add view` lists registered views **and already-open views**, using a view's own display name when it only exposes one on its live instance (e.g. MAKE.md Navigator), instead of a prettified view type id.
- **Saved Tab Restoration**: Restores each tab's saved view type and state in its intended window as the layout is built. This preserves tabs when navigation plugins remove empty panes or redirect duplicate file opens, while native file loading remains in control of deferred file views.
- **Dual Layout Collapse Guardrails**:
  - **In-Place New Tab Conversion**: When closing the last remaining tab in the central content area, Window Spaces intercepts `detach` and converts the view in-place into an Obsidian native New Tab (`empty` view), preventing container destruction and split collapse.
  - **Sidebar Tab Protection**: Attempting to close the sole remaining tab in a popout sidebar is cleanly blocked with a native notice (*"The last tab in the sidebar cannot be closed"*), safeguarding the sidebar container.
- **Non-Navigable & Pinned Tab Safe Routing**: When the active center leaf contains a non-navigable view (e.g., Outline, Canvas, Graph) or a pinned tab, clicking a file from the sidebar automatically opens a new tab in the central area rather than failing navigation or overwriting the view.
- **Layout Structure Guardrails**: Drop boundaries prevent tabs from accidentally breaking activity bars; missing or renamed files are safely held by native empty tab placeholders.

### ⚡ 5. Zero-Flicker Restore & Multi-Monitor Geometry *(New in v1.2+)*
- **Target-Only Reconcile**: Restoring or updating a space only updates the target window without jittering or flickering other open windows.
- **Geometry Pre-positioning**: Remembers exact window coordinates and sizes across multiple monitors.
- **Off-Screen Guard**: Automatically recalculates coordinates if an external monitor was disconnected.
- **Startup Auto-Matching**: Automatically detects and re-links existing popout windows upon Obsidian restart.

### 🔄 6. Per-Space Auto-Save
- **Effortless Synchronization**: Toggle `🔄 Auto-save` on any Space. Modifications made during your work session are automatically saved in the background with a 5-second debounce and an instant snapshot on window close.
- **Template Safety**: Keep auto-save disabled on standard template spaces to prevent accidental layout drift.

### 🗂️ 7. Unified 3-in-1 Interface & Section Groups
- **Flexible Mount Points**: Access your Spaces seamlessly from the **Left/Right Sidebar**, as an **Editor Tab**, or via the **Quick-Popup Modal** (`Ribbon Icon` or `Hotkeys`).
- **Section Groups & Archiving**: Organize your spaces into collapsible sections, drag to reorder, and archive inactive spaces (`📦 Archived`).
- **Hover Content Preview**: Hover over any Space to instantly preview its included files, active tab, and pinned document structure.


### 🧭 8. Per-Entry-Point Popout Behavior
Window Spaces decides, for each way a window can be opened, how much it should take over. Both switches live under **Settings → Window Spaces → New Popout Defaults**:
- **Native popout window behavior**: applies to popouts opened by Obsidian's own commands (Move to new window, the tab context menu), and to popouts another plugin opens for you (for example *Folder Spaces → Open in new window*). **Status bar only (default)** keeps a plain single-column popout with just the status bar, so you can save it as a Space whenever you want; **Full** builds the complete three-column layout with both activity bars; **Disabled** leaves the window untouched.
- **URL & web popout behavior**: applies to popouts displaying a URL, such as OpenID/OAuth login redirects and web viewers. **Disabled (default)** keeps them completely native; **Status bar only** and **Full** opt into the same two levels when you want Window Spaces present in web windows too.
- **Show space status bar** stays a global switch: turning it off removes the status bar from every popout, regardless of the two policies above.
- Spaces created by the Window Spaces switcher always restore in full, whatever these settings say.

### 📌 9. Sticky Mode *(New in v1.6+)*
Open any Window Space in **Sticky Mode** for a lightweight, always-accessible desktop workflow alongside other applications:
- **Screen-Edge Rail & Collapsible Side Panel**: Dock a slim Activity Rail to the left or right screen edge with an expandable side panel (pin open or auto-collapse on outside click, `Esc`, or file open), plus quick-open and new floating-note buttons.
- **Always-on-Top Floating Notes**: Open notes as independent floating windows with always-on-top pinning, opacity slider, simplified chrome, collapse-to-titlebar (shade), minimize-to-icon, hide/show all floats, and per-note background tinting.
- **Per-Space Toggle & Switcher Integration**: Enable **Sticky Mode** per Space in Space Settings or run **Toggle Sticky Space** from the Command Palette; Spaces in Sticky Mode display a `STICKY` badge and live active status in the Window Spaces switcher.
- **Unified Space Continuity**: Shares your Space's identity, theme accents, auto-save, and Activity Bar item configuration so Sticky Mode works naturally as a mode of your Window Space.

---

## 🚀 Typical Space Workflows

| Space Workflow | Layout Composition | Primary Use Case |
| :--- | :--- | :--- |
| 🚀 **Scoped Project Cabin**<br>*(Folder Spaces Synergy)* | **Popout Sidebar**: `Folder Space Explorer` locked to `/Projects/Apollo/`<br>+ **Center**: Pinned Canvas roadmap + active specs note | **Zero-clutter project workstation**: Restricts file tree to project files only; file clicks route cleanly to the center editor. |
| 🗺️ **Project Map & Workbench** | Pinned Canvas/Base on the left + Project specs on the right | High-level system architecture, milestone planning, and active deliverables. |
| 🧠 **Deep Research & Literature** | Popout Activity Bar (Outline) + PDF reader / Literature note + Zettelkasten splits | Distraction-free academic reading, concept linking, and knowledge synthesis. |
| ✍️ **Focus Writing & Showcase** | Clean markdown editor + Rendered preview / CSS showcase | Deep long-form writing, technical documentation, and publishing workflows. |
| ⚙️ **Dev & System Maintenance** | Dataview queries + Configuration templates & checklists | Task reviews, vault maintenance, release checklists, and issue triage. |

---

## 📥 Installation

### From Obsidian Community Plugins *(Recommended)*
1. Open Obsidian **Settings** > **Community plugins**.
2. Turn off Restricted mode and click **Browse**.
3. Search for **Window Spaces**.
4. Click **Install**, then click **Enable**.

### Manual Installation
1. Download `main.js`, `manifest.json`, and `styles.css` from the latest [GitHub Release](https://github.com/edwardsayer/obsidian-window-spaces/releases).
2. Create a folder named `window-spaces` inside your vault: `<vault>/.obsidian/plugins/window-spaces/`.
3. Move the downloaded files into this folder.
4. Reload Obsidian and enable **Window Spaces** under **Community plugins**.

---

## 🛠️ Quick Start Guide

### 1. Save Your First Space
1. Open a new popout window (`Ctrl/Cmd + Shift + N` or drag any tab out).
2. Arrange your split panes (e.g. Canvas on the left, notes on the right, or a sidebar view).
3. Open the Command Palette (`Ctrl/Cmd + P`) and run **`Window Spaces: Save current Space`**.
4. Set a name, assign an icon/emoji, choose an accent border color, and optionally enable auto-save.

### 2. Restore and Manage Spaces
- Open the Spaces panel from the **Ribbon Icon**, the sidebar, or run **`Window Spaces: Open as popup window`**.
- **`Click` or `Enter`**: Instantly launches the Space in a fresh popout window.
- **`Shift + Click` or `Shift + Enter`**: Restores the layout directly into the current window.
- Click the dropdown menu (`...` or right-click) to toggle **Auto-save 🔄**, rename, edit, or delete.

---

## ⌨️ Shortcuts & Hotkeys

| Action | Shortcut / Trigger | Description |
| :--- | :--- | :--- |
| **Open Spaces Modal** | Configurable via Hotkeys | Quick floating modal to switch or launch Spaces |
| **Open in New Window** | `Enter` / Single Click | Spawns the highlighted Space in a new popout window |
| **Apply to Current Window** | `Shift + Enter` / `Shift + Click` | Restores the selected Space into the active popout window |
| **Quick Navigate** | `↑` / `↓` Arrow Keys | Move selection up or down within the list |
| **Dismiss / Close** | `Escape` | Closes the modal or exits search focus |

---

## 🤝 Ecosystem Synergy & Heavy Plugins

Window Spaces harmonizes beautifully with heavy and canvas-like community plugins. For detailed integration patterns with **Excalidraw**, **Excalibrain**, **Canvas**, **Dataview**, and **Notebook Navigator**, check out our community guide:

📖 **[Full User Guide & Plugin Synergy Walkthrough](docs/user-guide.md)**

---

## 💻 System Compatibility

- **Obsidian Version**: `v1.13.0` or newer
- **Platform**: Desktop (Windows, macOS, Linux)
- **License**: MIT License
