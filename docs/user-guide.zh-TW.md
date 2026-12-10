# Window Spaces 使用者手冊與外掛協同工作指南

Language: [English](user-guide.md) | **繁體中文** | [简体中文](user-guide.zh-CN.md)

> **Window Spaces** 旨在為 Obsidian「萬物筆記庫（Everything Notebook）」的使用者提供一套無干擾、輕量且高效的多視窗管理架構。透過獨立的 Popout 彈出式視窗工作艙（Spaces），你可以將重量級外掛與繁複的排版分離至獨立視窗，徹底釋放擁擠的主畫面。

---

## 目錄

1. [核心架構與設計哲學](#1-核心架構與設計哲學)
2. [介面入口與四大互動模式](#2-介面入口與四大互動模式)
   - [2.1 側邊欄模式（Sidebar Panel）](#21-側邊欄模式sidebar-panel)
   - [2.2 標籤頁模式（Tab Panel）](#22-標籤頁模式tab-panel)
   - [2.3 快速彈出式對話框（Quick Popup Modal）](#23-快速彈出式對話框quick-popup-modal)
   - [2.4 Popout 彈出式視窗活動列與右鍵視圖管理](#24-popout-彈出式視窗活動列與右鍵視圖管理)
   - [2.5 Sticky 模式（貼邊活動列、浮動側欄與置頂浮動筆記）](#25-sticky-模式貼邊活動列浮動側欄與置頂浮動筆記)
3. [焦點攔截與全鍵盤操作流](#3-焦點攔截與全鍵盤操作流)
4. [Per-Window 自動儲存與雙重版面防坍塌保護](#4-per-window-自動儲存與雙重版面防坍塌保護)
   - [4.1 獨立自動儲存（5 秒防抖 + 關閉即存）](#41-獨立自動儲存5-秒防抖--關閉即存)
   - [4.2 雙重版面崩塌防護網（Dual Layout Collapse Guardrails）](#42-雙重版面崩塌防護網dual-layout-collapse-guardrails)
   - [4.3 不可導航視圖與 Pinned 分頁智慧開檔](#43-不可導航視圖與-pinned-分頁智慧開檔)
5. [社群重量級外掛協同工作流示範](#5-社群重量級外掛協同工作流示範)
   - [5.1 Folder Spaces 子目錄聚焦工作艙（雙層語境隔離）](#51-folder-spaces-子目錄聚焦工作艙雙層語境隔離)
   - [5.2 Excalidraw 視覺構思工作艙](#52-excalidraw-視覺構思工作艙)
   - [5.3 Excalibrain 互動式知識圖譜工作艙](#53-excalibrain-互動式知識圖譜工作艙)
   - [5.4 Obsidian Canvas 專案看板與白板](#54-obsidian-canvas-專案看板與白板)
   - [5.5 Dataview / Projects 數據儀表板](#55-dataview--projects-數據儀表板)
   - [5.6 Notebook Navigator / GridExplorer 結構化導航](#56-notebook-navigator--gridexplorer-結構化導航)
6. [空間自訂、視覺標籤與排序](#6-空間自訂視覺標籤與排序)
7. [備份、匯出與跨裝置同步](#7-備份匯出與跨裝置同步)
8. [常見問題與故障排除（FAQ）](#8-常見問題與故障排除faq)

---

## 1. 核心架構與設計哲學

### 為什麼需要 Window Spaces？
Obsidian 的生態極為蓬勃，但當我們開啟愈來愈多功能時，主視窗往往被各種邊欄、標籤頁和畫布擠滿。
- **主視窗擁擠**：Canvas、Excalidraw、Dataview 各自都需要很大的螢幕空間。
- **情境切換干擾**：在研究、寫作、專案管理之間切換時，往往必須重新排列視窗與分頁。
- **多螢幕浪費**：多螢幕環境下，缺乏一套能將不同視窗的獨立佈局各自持久保存與快速切換的機制。

Window Spaces 的定位是 **Obsidian 的自然擴展**：它專注於管理每一個獨立 Popout 彈出式視窗（Popout Window）的佈局生命週期，不干擾主視窗，讓每個視窗成為專屬的「工作艙」。

![Quartz Studio 主展示工作艙](../assets/screenshots/01-hero-showcase.png)
*Quartz Studio 以翠綠主題邊框、Canvas、架構筆記與即時狀態徽章組成完整的 Popout 工作艙。*

---

## 2. 介面入口與四大互動模式

Window Spaces 提供高度整合且一致的操作介面：

### 2.1 側邊欄模式（Sidebar Panel）
- **開啟方式**：在指令面板執行 `Window Spaces: Open in left sidebar` 或 `Open in right sidebar`。
- **特點**：常駐於側邊欄，緊貼檔案清單，隨時點擊切換不同工作空間。

![統一 Window Spaces 面板與切換器](../assets/screenshots/07-unified-panels.png)
*統一示範中，左側是 Folder Space Explorer，中間與右側皆可使用 Window Spaces 面板。*

![常駐於主視窗右側欄的 Window Spaces 切換器](../assets/screenshots/08-window-spaces-switcher.png)
*常駐於主視窗右側欄（緊貼筆記）：切換器依區段列出所有 Space，底部並顯示鍵盤操作提示。*

### 2.2 標籤頁模式（Tab Panel）
- **開啟方式**：執行 `Window Spaces: Open as tab panel`。
- **特點**：在主編輯區以一個獨立標籤頁展開，適合大螢幕綜覽所有已儲存的 Spaces、進行批次整理與重新命名。

### 2.3 快速彈出式對話框（Quick Popup Modal）
- **開啟方式**：點擊左側功能列的 Ribbon 圖示（版面圖標），或自訂快捷鍵觸發 `Window Spaces: Open as popup window`。
- **特點**：輕量級浮動視窗，支援鍵盤快速搜尋，用完即走。

*統一示範前景的切換器提供七個 Space，並依 Project、Research、Writing 分組，適合快速鍵盤檢索。*

### 2.4 Popout 彈出式視窗活動列與右鍵視圖管理
Window Spaces 為每一個獨立的 Popout 彈出式視窗注入了原生級活動列與側邊欄引擎：
- **可折疊雙側欄與平滑調整**：點擊活動列頂部的折疊按鈕或使用快捷鍵即可展開/收合左右側邊欄；調整寬度時採用 `borderBoxSize` 精準測量與 1px 變動防護閥值，徹底解決拖曳回彈與邊框縮水。
- **活動列右鍵上下文選單**：直接在活動列圖示上按滑鼠右鍵，即可呼出選單快速切換/啟用/停用各個 View，或控制左右側欄與活動列的可見度。無法可靠分類的 View（例如 Bases、Canvas 等檔案型 View，或尚未開啟過的社群 View）會收在「其他 views」子選單中，每一項都可「試開 view」（以空白狀態開啟暫時分頁；若 Obsidian 退回新分頁則自動移除）或「加入／從活動列移除」。
- **設定頁一鍵匯入與安全重設**：在外掛設定中可透過拖曳手柄（Drag-to-Reorder）調整活動列順序，並支援點擊「從主視窗側欄匯入」一鍵同步主視窗側欄佈局；「重設設定」僅還原設定選項為原廠預設值，完整保留使用者已儲存的所有 Spaces。

![Popout 活動列右鍵選單](../assets/screenshots/03-popout-activity-bar.png)
*在 Popout 活動列圖示按右鍵，即可使用原生風格的 View 與側欄控制。*

![活動列設定](../assets/screenshots/05-settings-activity-bar.png)
*設定頁提供拖曳排序與一鍵從主視窗匯入的控制項。*

### 2.5 Sticky 模式（貼邊活動列、浮動側欄與置頂浮動筆記）
任何 Window Space 都可切換為 **Sticky 模式**，在不放棄原有 Space 身分、主題視覺、自動儲存與活動列設定的前提下，化身為輕量級的跨應用桌面工作模式：
- **啟用方式**：開啟任一 Space 的 **Space Settings**，在 *Space Behavior* 區段開啟 **Sticky Mode**；或於命令面板執行 `Window Spaces: Toggle Sticky Space`。切換器會以 `STICKY` 徽章與即時開啟狀態標示該 Space。
- **螢幕貼邊 Rail 與可折疊浮動側欄**：精簡活動列貼靠螢幕左／右邊緣（可垂直拖曳並支援閒置自動隱藏）。點擊圖示即可展開浮動側欄，右上角可按 **Pin** 釘選常駐，未釘選時於點擊外部、按 `Esc` 或開啟檔案後自動收合。
- **置頂浮動筆記**：從 Sticky Rail 或快速開啟功能開啟的筆記會以獨立浮動視窗呈現，支援視窗置頂（Always on Top）、透明度調整、精簡外觀、捲收至標題列、最小化為圖示、一鍵隱藏／顯示全部浮動視窗與筆記底色標記。

![Sticky 模式貼邊活動列與可折疊浮動側欄](../assets/screenshots/10-sticky-mode-panel.png)
*Sticky 模式的貼邊活動列可展開為浮動側欄，附帶釘選／收合控制鈕與快速開檔、新增浮動筆記捷徑。*

![Window Spaces 切換器中的 STICKY 徽章與開啟狀態](../assets/screenshots/12-sticky-mode-switcher.png)
*啟用 Sticky 模式的 Space 會在 Window Spaces 切換器中顯示 `STICKY` 徽章與即時開啟狀態。*

---

## 3. 焦點攔截與全鍵盤操作流

Window Spaces 採用**精確焦點攔截技術**，讓你在完全不使用滑鼠的情況下極速切換工作空間：

| 按鍵 | 操作效果 | 說明 |
| :--- | :--- | :--- |
| `↑` / `↓` | 移動選取項目 | 在工作空間清單中快速上下遊走 |
| `Enter` | **於新視窗開啟** | 將選取的 Space 於全新的 Popout 彈出式視窗中展開 |
| `Shift + Enter` | **套用至目前視窗** | 將選取的 Space 直接載入至目前的視窗中 |
| `Esc` | 關閉面板 / 退出焦點 | 關閉浮動視窗或退出搜尋焦點 |

> **安全機制**：按鍵歸屬交由 Obsidian 原生的 Scope 機制決定——面板（側邊欄或編輯區分頁）使用 View scope，只有當它是 Obsidian 的 active leaf 時才接管按鍵；浮動 Switcher 則使用原生 Modal 的 scope。因此只要面板取得焦點（包含只以滑鼠點擊面板、輸入框未取得鍵盤焦點的情況），`↑` / `↓` 即可操作；而 Quick Switcher、命令面板、下拉選單或其他對話框開啟時，它們的 scope 會自動壓在上層，Window Spaces 絕不攔截任何按鍵。

---

## 4. Per-Window 自動儲存與雙重版面防坍塌保護

### 4.1 獨立自動儲存（5 秒防抖 + 關閉即存）
每一個 Space 都可以獨立設定是否開啟 **`🔄 自動儲存（Auto-Save）`**：
1. **5 秒防抖（Debounce）更新**：當你在工作艙內開啟新分頁、調整垂直/水平分割比例時，Window Spaces 會在背景自動記錄最新狀態。
2. **關閉視窗即時快照**：當你關閉 Popout 彈出式視窗時，系統會立即進行最後一次狀態快照，確保任何細微調整都不會遺失。
3. **手動模式保護**：若某些 Space 是固定的標準範本（例如：每日審查樣板），可關閉自動儲存，避免臨時的操作改動了範本。

### 4.2 雙重版面崩塌防護網（Dual Layout Collapse Guardrails）
在複雜的多分欄或側邊欄環境下，Obsidian 原生機制容易因為分頁關閉而連帶摧毀容器，導致版面崩塌。Window Spaces 深度研發了雙重攔截防護機制：
- **中央內容區最後分頁原地轉換為 New Tab (`empty` view)**：
  在中央內容區中，若某個分割窗格只剩最後一個分頁，當使用者點擊關閉分頁（或透過快捷鍵關閉）時，Window Spaces 會攔截 `WorkspaceLeaf.prototype.detach`，在該分頁原地將其 view 替換為 Obsidian 原生的 New Tab（空白分頁），完整保留該分欄的 `WorkspaceTabs` 容器與分割比例，防止整個分欄或相鄰佈局崩塌。
- **側邊欄最後頁籤防刪保護**：
  在 Popout 側邊欄（Left / Right Sidebar）中，若使用者嘗試關閉最後一個頁籤，系統會攔截 `detach` 動作並主動阻止關閉，同時在畫面右上角彈出原生 Notice 提示：**「側邊欄上最後一個頁籤不可刪除」**，徹底杜絕側欄容器被銷毀造成佈局結構異常。

![雙重版面防護](../assets/screenshots/04-layout-guardrails.png)
*同一個三欄 Popout 中，中央最後分頁轉為原生 New Tab，右側側欄保持完整並顯示防刪 Notice。*

### 4.3 不可導航視圖與 Pinned 分頁智慧開檔
在彈出式視窗的側邊欄（如 File Explorer、Bookmarks 或 Folder Spaces Explorer）點擊檔案時，Window Spaces 會執行智慧開檔路由：
- **中央編輯區優先**：點選筆記永遠精準導向至中央內容區，永不覆蓋或破壞側邊欄既有的功能視圖。
- **不可導航與釘選保護（Navigation Fallback）**：若中央作用中的分頁為**不可導航視圖**（如 Outline 大綱、Canvas 畫布、Graph 圖譜等）或是已被**釘選（Pinned）**的筆記分頁，直接在其上載入檔案會導致導航失敗或畫面被洗掉。Window Spaces 會自動偵測並於中央編輯區**新建獨立分頁（New Tab）**開啟檔案，兼顧操作流暢性與畫面安全。

此路由行為可由全域設定中的**「將 View 路由至所屬的 Popout 視窗」**（設定 → Window Spaces）控制，亦可於個別 Space 的 **Space Settings → Space Behavior** 進行**單一 Space 覆寫**（跟隨預設／啟用／停用）。檢視探索本身仍維持全域，因此其他外掛的單例面板不會被誤判為不存在；關閉路由後，明確的側欄請求與 Popout 開檔會回到 Obsidian 原生行為，而各視窗的筆記情境仍會保留。

![將 View 路由至所屬的 Popout 視窗設定](../assets/screenshots/09-routing-setting.png)

![Space 行為設定：Sticky 模式與單一 Space 路由覆寫](../assets/screenshots/11-space-behavior-settings.png)
*在 Space Settings 中可為單一 Space 獨立設定 Sticky 模式、自動儲存與視圖路由覆寫。*

---

## 5. 社群重量級外掛協同工作流示範

### 5.1 Folder Spaces 子目錄聚焦工作艙（雙層語境隔離）
- **痛點**：即使將筆記拖至 Popout 彈出式視窗，左側的原生 File Explorer 依然充斥著整個筆記庫數萬篇檔案與深層資料夾，極易造成視覺干擾與分心。
- **工作流配置**：
  - 安裝並啟用 **[Folder Spaces](https://github.com/edwardsayer/obsidian-folder-spaces)** 外掛。
  - 在 Popout 彈出式視窗的 Left Activity Bar 中，將視圖設定為 `Folder Space Explorer`，並鎖定於特定專案子目錄（例如 `Projects/Apollo/`）。
  - 中央編輯區排版為 Canvas 白板與 Markdown 規格筆記。
  - 命名為 `🚀 Apollo Project`，挑選翠綠色邊框與火箭 Emoji，並開啟自動儲存。
- **協同優勢**：
  - **雙層語境隔離**：視窗層級獨立排版，檔案層級僅呈現該專案所需的目錄樹。
   - **智慧開檔路由**：在 Folder Space 樹狀清單中點擊任何檔案，皆會自動於中央編輯區開啟，絕不替換或打亂側欄視圖。

![子目錄聚焦專案工作艙](../assets/screenshots/02-folder-scoped-cabin.png)
*Folder Space Explorer 將可見檔案樹縮限至 Apollo 專案，同時保留 Window Spaces 的完整工作艙佈局。*

### 5.2 Excalidraw 視覺構思工作艙
- **痛點**：Excalidraw 需要寬廣的畫布，若與筆記擠在主視窗，筆記閱讀區會被壓縮得極小。
- **工作流配置**：
  - 建立一個名為 `🎨 Sketch & Brainstorm` 的 Popout Space。
  - 左側 60% 開啟 Excalidraw 畫布，右側 40% 分割為文字筆記。
  - 畫布上繪製架構圖，右側直接記錄關聯想法與雙向連結。

### 5.3 Excalibrain 互動式知識圖譜工作艙
- **痛點**：Excalibrain 在導航龐大關聯時需要動態渲染全局與局部關係圖，佔用大量主視窗面板。
- **工作流配置**：
  - 建立 `🧠 Excalibrain — Knowledge Graph` 獨立視窗。
  - 將其放置於副螢幕，隨著主視窗聚焦不同筆記，副螢幕的工作艙即時呈現周邊脈絡。

### 5.4 Obsidian Canvas 專案看板與白板
- **痛點**：Canvas 包含大量卡片與連接線，頻繁放大縮小容易打亂工作節奏。
- **工作流配置**：
  - 建立 `🗺️ Project — Map & Workbench` 工作艙。
  - 左側釘選 Canvas（包含需求分組、顏色標籤、任務卡片），右側開啟正在執行的具體規格筆記。
  - 透過釘選（Pin）保護 Canvas 分頁，在右側點擊卡片連結時，永遠在右側分頁開啟，不覆蓋畫布。

### 5.5 Dataview / Projects 數據儀表板
- **痛點**：複雜的 Dataview 表格或 Projects 看板需要較大寬度才能完整展示欄位。
- **工作流配置**：
  - 建立 `📊 Dashboard — Metrics & Triage` 視窗。
  - 上半部為 Dataview 待辦與進度查詢表，下半部為快速紀錄區。

### 5.6 Notebook Navigator / GridExplorer 結構化導航
- **痛點**：多層級樹狀結構或網格目錄外掛在側邊欄往往過於擁擠。
- **工作流配置**：
  - 建立專屬的導航工作空間，將導航檢索與深度內容閱讀雙欄並列。

---

## 6. 空間自訂、視覺標籤與排序

- **自訂圖示與 Emoji**：可在建立或編輯 Space 時指定專屬 Emoji（如 🗺️、🧠、✍️、⚙️）或 Lucide 圖示。
- **顏色預設集（Color Presets）**：支援多種主題顏色標記，便於在清單中快速辨識工作類型。
- **分類與標籤（Tags / Folders）**：可將 Spaces 依照專案、日常、研究等分類歸納。
- **6 種維度排序**：透過齒輪選單（⚙️）可依自訂順序、名稱（A-Z / Z-A）、分頁數量、建立時間等維度即時排序。

![Space 外觀設定對話框](../assets/screenshots/06-space-appearance-modal.png)
*外觀對話框將 Space 名稱、圖示、主題色與即時預覽集中在同一處。*

---

## 7. 備份、匯出與跨裝置同步

- **本地設定檔**：Window Spaces 的所有設定與空間資料均存放於 `.obsidian/plugins/window-spaces/data.json`。
- **批次匯出**：在外掛設定中點擊「Export Spaces」，可匯出標準 JSON 格式。
- **批次匯入**：在不同電腦或新筆記庫中，可透過「Import Spaces」一鍵匯入預設的工作艙佈局。

---

## 8. 常見問題與故障排除（FAQ）

### Q1: 為什麼點擊 Space 沒有開新視窗，而是跳轉到已有視窗？
**A**: 這是 Window Spaces 的智慧防重複機制。若該 Space 已經在某個 Popout 彈出式視窗中開啟，再次點擊會直接聚焦至該視窗，避免在畫面上產生多個重複的工作視窗。

### Q2: 如果我拔除外接螢幕，視窗會不會跑到螢幕外面去？
**A**: 不會。Window Spaces 內建螢幕邊界安全校正演算法，當偵測到螢幕解析度改變或外接螢幕中斷時，會自動將視窗安全置中於主顯示器。

### Q3: 空白分頁（Empty Tab）的作用是什麼？
**A**: 若某個 Space 包含的檔案被移動或更名，Window Spaces 會以 Obsidian 原生空白分頁佔位，保留原本精心設計的分欄佈局架構，避免版面直接崩塌。

### Q4: 為什麼關閉中央編輯區的最後一個分頁時，會原地變成 New Tab 而不是直接關閉分欄？
**A**: 這是 Window Spaces 的版面防坍塌保護機制（Central Tab Guard）。Obsidian 原生架構在關閉分欄中最後一個分頁時，會直接銷毀整個 `WorkspaceTabs` 容器，導致原本精心調校的多欄分割排版瞬間瓦解。Window Spaces 攔截 detach 並原地轉換為乾淨的 New Tab，完整保全視窗佈局結構。

### Q5: 為什麼在側邊欄嘗試關閉最後一個頁籤時會提示「側邊欄上最後一個頁籤不可刪除」？
**A**: 這是側邊欄防刪保護（Sidebar Guard）。Obsidian 原生側邊欄若被移除了所有 Leaf，側欄容器可能陷入無效狀態。Window Spaces 透過主動攔截保護側欄容器的完整性。若暫時不需要側邊欄，只需點擊頂部活動列的折疊按鈕收合即可。

### Q6: 為什麼在 Outline 大綱或 Canvas 畫布作用中時，點選側欄檔案會自動開新分頁？
**A**: 像 Outline、Canvas 或已 Pin（釘選）的分頁屬於「不可導航或受保護」的視圖，原生直接在其中導航檔案可能會失敗或破壞當前的工作畫面。Window Spaces 會自動辨識並智慧引導至中央內容區新開分頁。
