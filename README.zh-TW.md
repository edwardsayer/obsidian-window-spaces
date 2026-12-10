# Window Spaces — Obsidian 多視窗工作空間與置頂便利貼

<div align="center">

> **解放擁擠的主視窗。將重量級外掛與多元工作流，無痛遷移至獨立、專注的 Popout 彈出式視窗工作艙。**  
> *獨立視窗佈局 · Popout 原生活動列 · Sticky 模式 · Folder Spaces 協同 · 主題邊框與視覺標識*

[![Downloads](https://img.shields.io/badge/dynamic/json?style=flat-square&logo=obsidian&color=7C3AED&label=Downloads&query=%24%5B%27window-spaces%27%5D.downloads&url=https%3A%2F%2Fraw.githubusercontent.com%2Fobsidianmd%2Fobsidian-releases%2Fmaster%2Fcommunity-plugin-stats.json)](https://obsidian.md/plugins?id=window-spaces)
[![Release](https://img.shields.io/github/v/release/edwardsayer/obsidian-window-spaces?style=flat-square&logo=github)](https://github.com/edwardsayer/obsidian-window-spaces/releases)
[![Obsidian Min Version](https://img.shields.io/badge/Obsidian-1.13.0%2B-purple?style=flat-square&logo=obsidian)](https://obsidian.md)
[![Platform](https://img.shields.io/badge/Platform-Desktop%20only-lightgrey?style=flat-square)](#-系統相容性)
[![License](https://img.shields.io/badge/License-MIT-blue?style=flat-square)](LICENSE)

[ English ](README.md) | [ 繁體中文 ](README.zh-TW.md) | [ 简体中文 ](README.zh-CN.md)

---

</div>

## 💡 設計哲學：為你的「萬物筆記庫」打造無干擾的專注工作艙

Obsidian 靈活的佈局與強大的外掛生態，讓許多人將其視為終極的**「Everything Notebook（萬物筆記庫）」**。然而，隨著筆記庫日益龐大與各類實用外掛的加入，主視窗往往變得無比擁擠：

- 🗂️ **擁擠不堪的主視窗**：Canvas 畫布、Excalidraw 繪圖、Dataview 查詢儀表板、關係圖譜與多欄分割筆記，都在爭奪同一個主視窗的有限空間。
- ⚡ **繁重的語境切換成本**：在專案規劃、深度文獻研究、日常任務審查之間切換時，必須頻繁打亂原有分頁與側邊欄排版。
- 🖥️ **未被充分發揮的多螢幕優勢**：在多螢幕或大螢幕環境下，缺乏一套能將不同視窗的獨立佈局各自持久保存與快速切換的機制。

**Window Spaces** 作為 Obsidian 的自然、無縫擴展而生。它不是要取代現有佈局，而是透過**焦點攔截技術**、**Popout 專屬活動列引擎**與 **Per-Window 獨立視窗佈局生命週期控管**，讓各類重量級外掛與複合筆記分割，無痛遷移至獨立的 **Popout 彈出式視窗工作艙（Spaces）**。

主視窗保持簡潔乾淨，不同任務在各自的獨立視窗中自由協作、互不干擾。

---

## ⚖️ Obsidian 原生 Workspaces vs. Window Spaces

| 比較維度 | Obsidian 原生 Workspaces | Window Spaces |
| :--- | :--- | :--- |
| **排版控管範圍** | 全域覆蓋（連同主視窗全部替換） | **Per-Window（獨立管理每一個 Popout 彈出式視窗）** |
| **Popout 側邊欄與活動列** | ❌ 無（僅為陽春分頁視窗） | **✅ 完整原生級左右垂直活動列與折疊側邊欄** |
| **視窗視覺識別** | ❌ 所有視窗外觀一致無區別 | **✅ 4 邊沉浸式主題邊框、自訂 Logo 與狀態列徽章** |
| **目錄脈絡隔離** | ❌ 顯示全庫上萬篇雜亂檔案樹 | **✅ 深度整合 [Folder Spaces](https://github.com/edwardsayer/obsidian-folder-spaces) 鎖定特定子目錄** |
| **開檔路由保護** | 無，主視窗／彈出式視窗的檔案分頁與功能檢視互相影響 | **✅ Popout 路由技術：從 Popout 側欄開檔導向該視窗中央編輯區、明確的側欄請求留在該 Popout；內建（Outline / Backlinks）與社群 View（如 Grid Explorer）多實體獨立共存、互不干擾** |
| **雙重版面防坍塌保護** | ❌ 關閉最後分頁或頁籤時容器立即被銷毀導致版面崩塌 | **✅ 雙重版面防護網：中央關閉最後分頁原地轉 New Tab 保留分欄；側欄最後頁籤防刪保護** |
| **自動儲存粒度** | 僅支援手動儲存快照 | **✅ 獨立 Per-Space Auto-Save（5 秒防抖 + 關閉即存）** |
| **多螢幕幾何座標** | 多 DPI 環境易位移跑位 | **✅ 像素級精確還原座標，內建螢幕拔除防溢出保護** |

---

## 🖼️ 介面預覽

| 🗺️ Quartz Studio 工作艙 | 📁 子目錄聚焦專案工作艙 |
| :---: | :---: |
| ![Quartz Studio 主展示工作艙](assets/screenshots/01-hero-showcase.png) | ![子目錄聚焦專案工作艙](assets/screenshots/02-folder-scoped-cabin.png) |
| *翠綠主題邊框、Canvas、架構筆記與即時狀態徽章的 Popout 工作艙* | *Folder Space Explorer 將 Apollo 專案檔案樹鎖定在專屬工作艙內* |

| 🧭 Popout 活動列 | 🛡️ 雙重版面防護 |
| :---: | :---: |
| ![Popout 活動列右鍵選單](assets/screenshots/03-popout-activity-bar.png) | ![雙重版面防護](assets/screenshots/04-layout-guardrails.png) |
| *專屬 Popout 中的原生風格活動列、`Other views` 子選單與自適應圓角內縮外框* | *三欄佈局完整保留：中央最後分頁轉為 New Tab，側欄顯示防刪 Notice* |

| ⚙️ 活動列設定 | 🎨 Space 外觀 |
| :---: | :---: |
| ![活動列設定](assets/screenshots/05-settings-activity-bar.png) | ![Space 外觀設定對話框](assets/screenshots/06-space-appearance-modal.png) |
| *拖曳排序控制與一鍵從主視窗匯入* | *名稱、圖示、主題色與即時預覽，一次建立清晰的 Space 身分* |

| 🧩 統一面板與切換器 |
| :---: |
| ![統一 Window Spaces 面板與切換器](assets/screenshots/07-unified-panels.png) |
| *左側 Folder Space Explorer、中間與右側 Window Spaces 面板，以及依 Project／Research／Writing 分組的七個 Space 切換器* |

| 🧩 側邊欄切換器 |
| :---: |
| ![常駐於主視窗右側欄的 Window Spaces 切換器](assets/screenshots/08-window-spaces-switcher.png) |
| *同一面板常駐於主視窗右側欄：以鍵盤快速切換 Project／Research／Writing 各區段的 Space* |

| 📌 Sticky 模式：貼邊 Rail 與浮動側欄 | 🏷️ 切換器中的 Sticky 模式標記 |
| :---: | :---: |
| ![Sticky 模式貼邊活動列與可折疊浮動側欄](assets/screenshots/10-sticky-mode-panel.png) | ![Window Spaces 切換器中的 STICKY 徽章與開啟狀態](assets/screenshots/12-sticky-mode-switcher.png) |
| *貼靠螢幕邊緣的活動列與可展開 File Explorer 側欄，內建釘選／收合與浮動筆記快捷按鈕* | *啟用 Sticky 模式的 Space 會在切換器中顯示 `STICKY` 徽章與即時開啟狀態* |

| 🎛️ 單一 Space 行為與路由覆寫 |
| :---: |
| ![Space 行為設定：Sticky 模式與單一 Space 路由覆寫](assets/screenshots/11-space-behavior-settings.png) |
| *於 Space 設定中獨立切換 Sticky 模式、自動儲存與視圖路由策略（跟隨預設／啟用／停用）* |

---

## ✨ 核心特色與近期重磅亮點

### 🪟 1. Popout 彈出式視窗專屬活動列與雙側欄引擎 *(v1.1+ 重磅)*
Obsidian 原生 Popout 彈出式視窗完全沒有側邊欄。Window Spaces 為彈出式視窗注入了**原生級左右垂直活動列（Activity Bar）與折疊側邊欄容器**：
- **可折疊雙側欄**：透過頂部原生風格工具列按鈕或快捷鍵，自由展開/收合左右側邊欄。
- **右鍵視圖上下文選單**：直接在活動列按鈕上按右鍵，可呼出原生右鍵選單快速切換/啟用/停用各個 View，或切換側欄與活動列的可見度。無法可靠分類或檔案型 View（如 Bases、Canvas、未開啟的社群 View）會歸入**「其他 views」**子選單，提供**試開 view** 與**加入／從活動列移除**。
- **動態視圖探索與預熱**：直接在 Popout 側欄嵌入 File Explorer、Bookmarks（書籤）、Outline（大綱）、Search（搜尋）或第三方外掛視圖。「新增 View」會列出已註冊**以及目前已開啟**的視圖，並在可用時採用該視圖自身的顯示名稱。
- **極致平滑的側欄調整**：採用精確的 `borderBoxSize` 測量與 1px 變動防護閥值，徹底消除側邊欄拖曳時的回彈與邊框縮水現象。
- **設定頁拖曳排序與一鍵匯入**：在外掛設定中透過直覺的拖曳手柄（Drag-to-Reorder）自訂按鈕順序，支援從主視窗側邊欄一鍵匯入常用視圖配置；重設設定時安全保留所有已儲存的 Spaces。

### 🚀 2. 深度生態協同：與 Folder Spaces 聯手打造子目錄聚焦工作艙
將 Window Spaces 與姊妹外掛 **[Folder Spaces](https://github.com/edwardsayer/obsidian-folder-spaces)** 搭配，實現極致的**「雙層語境隔離（Double Context Isolation）」**：
- **視窗層級隔離**：Window Spaces 管理獨立 Popout 彈出式視窗生命週期、多螢幕座標、Popout 活動列與主題邊框。
- **目錄脈絡鎖定**：在 Popout 側邊欄中直接停靠 `Folder Space Explorer`，將檔案樹嚴格鎖定於指定專案子目錄（例如 `Projects/Apollo/`）。
- **智慧開檔路由**：在限定目錄樹中點選筆記，Window Spaces 自動攔截並於中央編輯區開啟，永不打亂側欄排版。
- **專案微型庫（Micro-Vault）**：打造宛如為該專案獨立開啟的專屬 IDE，徹底告別全庫雜訊。

### 🎨 3. 沉浸式視窗主題邊框與標識 *(v1.1+ 核心)*
多螢幕視窗堆疊時，再也不會迷失焦點：
- **4 邊沉浸式內縮邊框（Accent Perimeter Frame）**：以該 Space 的專屬主題色繪製自適應 OS 圓角的內縮外框（支援 Windows 11/10、macOS、Linux 與多螢幕 DPI 縮放，最大化或全螢幕時圓角自動歸零）。
- **自訂 Logo 與折頁裝飾**：自由設定專屬 Emoji 或 Lucide 圖示，搭配左上角折頁（Corner Fold）視覺點綴。
- **狀態列空間徽章**：於 Popout 左下角即時顯示目前空間名稱與快速存檔狀態。
- **氛圍增強**：窗格調整分隔條帶有主題色微光，左右活動列注入柔和底色。

### 🎯 4. Popout 路由與雙重防坍塌保護（Popout Routing & Dual Layout Guardrails）*(v1.2+ 核心技術)*
Obsidian 原生架構以單一主視窗為中心。從彈出式視窗開啟的 View，以及從 Popout 自身側欄開啟的筆記，常因為 Obsidian 的全域解析而落到主視窗、搶奪焦點或互相覆蓋。Window Spaces 會把這些請求導向發起它們的視窗，並加入全方位的版面防坍塌保護：
- **內建與社群 View 多實體獨立共存**：突破官方單例限制，讓原生核心視圖（Outline 大綱、Backlinks 反向連結、Tags 標籤、Search 搜尋）與社群外掛視圖（如 Grid Explorer、Notebook Navigator 等）在主視窗與多個彈出式視窗中**同時存在多個獨立實體（Multi-Instance Concurrency）**，各自運作、永不搶焦。若某個視圖已在其他視窗開啟，請使用該 Popout 的活動列或「新增 View」開啟本地實體。
- **全域探索與明確的 Popout 路由（Global Discovery with Explicit Popout Routing）**：`getLeavesOfType()` 保留 Obsidian 的全域結果與順序，`getLeftLeaf()` / `getRightLeaf()` 維持原生行為，且啟動期間的靜默 `ensureSideLeaf({ reveal: false })` 請求絕不被劫持進 Popout。受管理的 Popout 取得焦點時，明確的 `getLeaf("left"/"right")` / `ensureSideLeaf()` 請求會選取或建立本地側欄 Leaf，從側欄開檔則導向中央編輯區。你可在全域或單一 Space 設定中覆寫**「將 View 路由至所屬的 Popout 視窗」**（跟隨預設／啟用／停用），關閉時仍保留各視窗的筆記情境。本開關無法阻止其他同樣路由的外掛（例如 Folder Spaces）；需停用該外掛，或請其作者提供對應開關。
- **事件廣播與作用檔案視窗感知**：精確攔截 `file-open` 事件傳遞與 `workspace.getActiveFile()`。視窗 A 的大綱與反鏈只追蹤視窗 A 當前閱讀的筆記，視窗 B 只追蹤視窗 B，徹底解決官方跨視窗連動錯亂與畫面跳動的陳年痛點。切換分頁時，**當前實際作用中的筆記優先於快取的筆記**；當焦點落在側欄或其他視窗時，快取則負責保留該視窗的筆記情境。
- **「新增 View」納入已開啟的視圖**：`新增 View` 會列出已註冊的視圖**以及目前已開啟的視圖**；若某個視圖只在其實體上提供顯示名稱（例如 MAKE.md Navigator），會直接採用該名稱，而不是把 view type id 美化後的字串。
- **已儲存分頁還原（Saved Tab Restoration）**：建立版面時，逐一分頁把儲存的視圖型別與狀態還原到正確的視窗。當導覽類外掛移除空白窗格、或把重複的開檔重新導向時，分頁仍能保留；延遲載入的檔案檢視則仍交由 Obsidian 原生機制控制。
- **雙重版面崩塌防護網（Dual Layout Collapse Guardrails）**：
  - **中央最後分頁原地轉 New Tab**：當關閉中央編輯區最後一個分頁時，Window Spaces 會攔截 `detach`，原地將其轉換為 Obsidian 原生 New Tab (`empty` view)，防止所屬的 `WorkspaceTabs` 容器被銷毀導致分欄崩塌或視窗結構失衡。
  - **側邊欄最後頁籤防刪保護**：嘗試關閉側邊欄上的最後一個頁籤時，自動阻止關閉並彈出「側邊欄上最後一個頁籤不可刪除」原生提示，杜絕側邊欄被意外銷毀。
- **不可導航視圖與 Pinned 分頁智慧開檔**：中央分頁為不可導航視圖（如 Outline 大綱、Canvas 畫布、Graph 等）或已 Pin（釘選）時，點擊檔案自動於中央開啟新分頁，避免覆蓋既有畫面或導航失敗。
- **版面邊界防崩塌**：分頁拖曳防護機制防止分頁在拖曳時誤入活動列而破壞結構；即便特定檔案被移動或更名，仍會以原生空白分頁佔位，保留精心設計的分欄比例。

### ⚡ 5. 零抖動還原與多螢幕記憶 *(v1.2+ 效能)*
- **Target-Only 局部協調**：還原或切換單一空間時，僅對目標視窗進行更新，絕不抖動或閃爍其他已開啟的視窗。
- **幾何座標預定位**：精準記住跨螢幕的視窗像素座標與尺寸。
- **螢幕溢出防護**：外接螢幕拔除時自動校正視窗座標，確保視窗永遠在可視範圍內生成。
- **啟動自動對齊**：Obsidian 重啟時自動重新配對既有彈出式視窗並還原空間名稱與外觀標記。

### 🔄 6. Per-Space 獨立自動儲存
- **無感背景同步**：可為特定 Space 開啟 `🔄 自動儲存`。工作過程中的分欄調整與開啟分頁，會在背景以 5 秒防抖自動更新，並在關閉視窗時立即快照存檔。
- **範本手動防護**：固定標準範本可關閉自動儲存，避免臨時微調污染範本結構。

### 🗂️ 7. 3+1 原生介面與 Section 分組管理
- **彈性停靠位置**：管理面板可自由停靠於**左側邊欄**、**右側邊欄**、**編輯區標籤頁（Tab）**，或透過 **Ribbon 圖示與快捷鍵** 呼叫快速浮動對話框。
- **Section 分組與封存**：支援將 Spaces 依照專案分類分組、拖曳排序、雙擊重新命名，並支援一鍵封存（`📦 封存空間`）。
- **懸停內容預覽**：游標懸停即可即時預覽該空間收錄的檔案清單與釘選結構。


### 🧭 8. 各開窗管道的行為（Per-Entry-Point Popout Behavior）
Window Spaces 可以針對每一種「視窗被打開的方式」決定要介入多少。兩個開關都位於 **設定 → Window Spaces → 新 Popout 預設設定**：
- **Obsidian 原生開窗行為**：適用於由 Obsidian 自身命令開啟的 Popout（Move to new window、分頁右鍵選單），以及其他外掛替你開啟的 Popout（例如 *Folder Spaces → Open in new window*）。**僅啟用狀態列（預設）** 只保留單欄的純淨 Popout 與狀態列，讓你隨時可將它存成 Space；**完整開啟** 會建立含左右活動列的完整三欄版面；**完全禁用** 則完全不介入該視窗。
- **URL 與網頁彈窗行為**：適用於顯示網址的 Popout，例如 OpenID／OAuth 登入跳轉與網頁檢視器。**完全禁用（預設）** 讓它們保持完全原生；**僅啟用狀態列** 與 **完整開啟** 則可選擇同樣的兩個介入層級。
- **顯示空間狀態列** 仍是全域開關：關閉後，不論上面兩個策略為何，所有 Popout 都不再顯示狀態列。
- 由 Window Spaces 切換器建立的 Space，一律以完整模式還原，不受上述設定影響。

### 📌 9. Sticky 模式（Sticky Mode）*(v1.6+ 新增)*
任何 Window Space 都可切換為 **Sticky 模式**，在不佔據整個畫面的情況下跨應用程式隨時取用筆記與側欄：
- **螢幕貼邊 Rail 與可折疊浮動側欄**：在螢幕左／右側貼邊顯示精簡活動列，點擊即可展開浮動側欄（支援釘選常駐，或於點擊外部／按 `Esc`／開檔後自動收合），並內建快速開檔與新增浮動筆記按鈕。
- **置頂浮動筆記（Floating Notes）**：以獨立浮動視窗開啟筆記，支援視窗置頂（Always on Top）、透明度調整、精簡外觀、捲收至標題列、最小化為圖示、一鍵隱藏／顯示全部浮動視窗與筆記底色標記。
- **單一 Space 切換與切換器整合**：可於 Space 設定開啟 **Sticky 模式**，或透過命令面板執行 **Toggle Sticky Space**；切換器中會以 `STICKY` 徽章與即時開啟狀態清楚標示。
- **與 Window Space 無縫銜接**：共用同一組 Space 身分、主題視覺、自動儲存與活動列項目設定，讓 Sticky 模式成為 Window Space 自然的桌面工作模式。

---

## 🚀 典型工作空間場景（Space Workflows）

| 工作空間場景 | 佈局與外掛組合 | 核心優勢與適用情境 |
| :--- | :--- | :--- |
| 🚀 **Scoped Project Cabin**<br>*(Folder Spaces 協同)* | **Popout 側邊欄**：`Folder Space Explorer` 鎖定 `/Projects/Apollo/`<br>+ **中央編輯區**：釘選 Canvas 白板與規格筆記雙欄 | **零雜訊專案微型庫**：側欄僅展示該專案目錄下的檔案；開檔自動路由至中央編輯區，打造專案專屬 IDE。 |
| 🗺️ **Project Map & Workbench** | 左側釘選 Canvas 畫布 / 總覽 + 右側專案規格筆記 | 架構設計、里程碑規劃、交付項目即時追蹤。 |
| 🧠 **Deep Research & Literature** | Popout 活動列（Outline）+ 左側文獻閱讀/PDF + 右側雙鏈卡片筆記 | 沉浸式學術研讀、概念串聯與知識萃取。 |
| ✍️ **Focus Writing & Showcase** | 純淨 Markdown 編輯區 + 即時樣式預覽 | 長篇創作、技術專欄寫作、發布前校對排版。 |
| ⚙️ **Dev & System Maintenance** | Dataview 查詢表格 + 系統設定範本與清單 | 筆記庫定期維護、發行檢查清單、任務分流。 |

---

## 📥 安裝方式

### 從 Obsidian 社群外掛市場安裝（推薦）
1. 開啟 Obsidian **設定** > **社群外掛程式**。
2. 關閉「安全模式」，點擊「瀏覽」。
3. 搜尋 **Window Spaces**。
4. 點擊「安裝」，隨後點擊「啟用」。

### 手動安裝
1. 前往 [GitHub Releases](https://github.com/edwardsayer/obsidian-window-spaces/releases) 下載最新版的 `main.js`、`manifest.json` 與 `styles.css`。
2. 在您的 Vault 中建立目錄：`<vault>/.obsidian/plugins/window-spaces/`。
3. 將下載的 3 個檔案放入該目錄中。
4. 重新載入 Obsidian 並在「社群外掛程式」中啟用 **Window Spaces**。

---

## 🛠️ 快速上手

### 1. 建立並儲存你的第一個 Space
1. 建立一個新彈出式視窗（按 `Ctrl/Cmd + Shift + N` 或將任何標籤頁拖曳出來）。
2. 排版好你所需的分割視圖（例如：左側 Canvas、右側 Markdown 筆記，或展開側邊欄）。
3. 按 `Ctrl/Cmd + P` 開啟指令面板，執行 **`Window Spaces: Save current Space`**。
4. 輸入名稱，挑選專屬 Emoji/圖示與主題邊框顏色，並可開啟自動儲存。

### 2. 還原與管理 Space
- 透過左側 **Ribbon 圖示**、側邊欄或執行 **`Window Spaces: Open as popup window`** 開啟面板。
- **`點擊` 或 `Enter`**：立即在新彈出式視窗中開啟該 Space。
- **`Shift + 點擊` 或 `Shift + Enter`**：將該 Space 套用覆蓋至目前的彈出式視窗。
- 點擊右側選單（`...` 或右鍵）可隨時開啟 **自動儲存 🔄**、重新命名、編輯或刪除。

---

## ⌨️ 快捷鍵一覽

| 操作動作 | 快捷鍵 / 觸發方式 | 說明 |
| :--- | :--- | :--- |
| **開啟 Spaces 彈出式視窗** | 可於 Obsidian 快捷鍵設定 | 快速呼叫浮動切換與管理對話框 |
| **於新彈出式視窗開啟** | `Enter` / 單擊滑鼠左鍵 | 於獨立新視窗中還原選取的 Space |
| **套用至目前視窗** | `Shift + Enter` / `Shift + 單擊` | 將選取的 Space 載入至當前彈出式視窗 |
| **快速選取導航** | `↑` / `↓` 方向鍵 | 在 Spaces 清單中上下移動選取項目 |
| **關閉 / 離開** | `Escape` | 關閉對話框或退出搜尋焦點 |

---

## 🤝 大型社群外掛協同工作指南

Window Spaces 與社群中許多強大且佔空間的外掛（如 **Excalidraw**、**Excalibrain**、**Canvas**、**Dataview**、**Notebook Navigator** 等）能達成完美的視窗隔離協同效果。

詳細整合案例與多視窗工作流示範，請參閱：

📖 **[完整使用手冊與外掛協同工作指南](docs/user-guide.zh-TW.md)**

---

## 💻 系統相容性

- **Obsidian 版本需求**：`v1.13.0` 或以上
- **支援平台**：桌面端（Windows, macOS, Linux）
- **授權協議**：MIT License
