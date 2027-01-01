# web-media-zipsaver

轻量级全平台原图与视频打包脚本 (X/Twitter, Bluesky, Pixiv, DeviantArt, Tumblr)，支持 Via 浏览器与油猴扩展，内置原生跨域抓取与本地 ZIP 打包。Lightweight UserScript to batch-save original images &amp; videos as a local ZIP.

# Web Media Zipsaver (全平台原图与视频打包脚本)

一款零外部依赖的轻量级用户脚本（UserScript），支持在手机端与桌面端浏览器中直接抓取 **X (Twitter)、Bluesky、Pixiv、DeviantArt、Tumblr** 五大平台的无损原图与视频，并在本地内存实时打包为 `.zip` 压缩包导出（附带完整的原图直链清单）。

## [Greasy Fork 链接](https://greasyfork.org/zh-CN/scripts/613805-web-media-zipper-原图与视频保存脚本-油猴版)

![License](https://img.shields.io/badge/License-GPLv2-blue.svg)
![PRs](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)
![Platform](https://img.shields.io/badge/Platform-Via%20%7C%20Tampermonkey-brightgreen.svg)

## 核心特性

* **五合一全平台自动识别**：单个脚本同时适配 X (Twitter)、Bluesky、Pixiv、DeviantArt、Tumblr，打开对应站点自动切换专属品牌主题悬浮面板。
* **原生跨域特权直连**：基于标准 `GM_xmlhttpRequest` 接口直接拉取原始媒体二进制数据，自动补全各平台 `Referer` 防盗链请求头，无需依赖第三方镜像站。
* **所见即所得 + 增量归档**：
  * 自动升级原图参数（如 X 的 `name=orig`、Bluesky 的 `feed_fullsize`、Pixiv 的 `/img-original/`、DeviantArt 剥离缩放参数、Tumblr 升级 `s2048x3072`）。
  * 支持同一画师/博主主页下翻页增量追加，自动去重，离开当前画师时自动清空旧缓存。
* **纯 JS 本地 ZIP 打包**：内置零依赖 CRC32 校验与 ZIP 打包引擎，导出时自动按画师建立文件夹，并附带 `_爬取链接清单.txt`。
* **内存防闪退保护**：默认开启 200MB 内存上限熔断机制，防止手机浏览器批量收图时因内存溢出闪退（支持手动解除限制）。

## 支持平台与抓取范围

| 平台 | 支持域名 | 支持媒体类型 | 画质策略 |
| :--- | :--- | :--- | :--- |
| **X (Twitter)** | `x.com` / `twitter.com` | 图片、MP4 视频 | 自动升级 `name=orig` 原图 |
| **Bluesky** | `bsky.app` | 图片、视频封面 | 自动升级 `feed_fullsize` 原图 |
| **Pixiv** | `pixiv.net` / `sketch.pixiv.net` | 单图、多图、漫画、Sketch | 接口拉取 `/img-original/` 原图（自动回退高清大图） |
| **DeviantArt** | `deviantart.com` | 插画、GIF 动图 | 剥离 `/v1/fill/` 参数还原无损原图 |
| **Tumblr** | `tumblr.com` / `*.tumblr.com` | 图片、GIF、MP4 视频 | 优先尝试 `s2048x3072` / `_1280` 最高清版本 |

## 版本兼容性要求 (Version Requirement)
### **Via 版：**
* **实测基准版本**：本脚本仅在 **Via 浏览器 7.6.1**（Android）环境下完整实测通过。
* **最低版本限制**：**请勿在 Via 6.0 以下的旧版本中使用**（早期 5.x/4.x 旧版本 Via 缺乏完整的 `GM_xmlhttpRequest` 跨域接口或存在兼容差异，可能导致脚本无法下载原图或直接报错）。
* **其他环境**：桌面端、 Android 端以及 iPhone 端扩展（如 Tampermonkey / Violentmonkey）通常可正常兼容运行。
### **tm（油猴）版：**
* **版本限制：** 仅推荐在支持完整油猴的浏览器使用，不适配于 Via 浏览器。在 X 浏览器（版本 5.7.0 ）测试通过。

## 一键安装

### 1. 环境准备
* **Android 手机端**：推荐使用 **X 浏览器 / 狐猴浏览器 / Edge / Firefox** + **Tampermonkey（篡改猴）**。也可使用 **Via 浏览器**，但是功能因为适配有所阉割。
* **iOS 手机端**：Safari + **Userscripts** 或 **Stay**。
* **电脑端**：Chrome / Edge / Firefox + **Tampermonkey（篡改猴）** 或 **Violentmonkey（暴力猴）**。

### 2. 安装脚本
安装好上述浏览器或扩展后，直接点击下方链接即可触发自动安装：

# 👉 **[点击此处一键安装 Via / iPhone 等平台兼容版](https://raw.githubusercontent.com/Hinaaa4gh/web-media-zipsaver/main/wms_via.user.js)**
# 👉 **[点击此处一键安装油猴版（仅支持带完整油猴的浏览器）](https://raw.githubusercontent.com/Hinaaa4gh/web-media-zipsaver/main/wms_tm.user.js)**

*(注：桌面端油猴首次运行下载时，若弹出“脚本试图访问跨域资源”安全提示，请选择 **“总是允许所有域名”**。)*

## 使用方法 (Usage Guide)

### 1. 基础操作流程
1. 打开支持的任意网站（画师主页、帖子详情页或信息流）。
2. 点击左下角悬浮面板上的 **【▶ 开始抓取】** 按钮（长按面板空白处可自由拖动位置）。
3. **信息流平台（X / Bluesky / DeviantArt / Tumblr）**：需要**手动慢慢向下滑动页面**，让屏幕里的作品卡片逐步加载出来；滑到哪、脚本就会自动嗅探并后台并发缓存原图与视频。
4. **Pixiv 画师主页与多图分页（重要注意事项）**：
   * 进入画师主页第 1 页并点击 **【▶ 开始抓取】** 后，请**耐心等待当前页抓取完成**（观察悬浮窗右上角，当 **`发现: X | 已存: Y` 的两个数字相等**、且状态提示“当前已全部缓存”时），再手动点击底部的 **“下一页”** 继续抓取。
   * **防丢图提示**：如果点击“下一页”时触发了浏览器整页刷新，内存中的临时缓存会被浏览器清空；因此建议**每抓完一两页（或接近 200MB 上限时）就先点一次【打包下载 ZIP】导出到本地**，再继续翻页。
5. 全部抓取完成后，点击 **【打包下载 ZIP】** 即可将所有原图、视频及原图直链清单（`.txt`）一键导出到本地，导出后会自动清空内存缓存。

---

### Usage Guide (English)
1. Open any supported website (artist profile, post page, or feed) and tap **【▶ 开始抓取】** on the floating panel (drag the panel to reposition).
2. **Feed-based Platforms (X, Bluesky, DeviantArt, Tumblr)**: **Manually scroll down** slowly to load more posts; the script automatically detects and caches original media as you scroll.
3. **Pixiv Pagination Tip**: On Pixiv artist pages, **wait until the current page finishes caching** (when the `Found` and `Saved` counts match) before clicking **Next Page**. If your browser performs a full page reload when switching pages, **export the ZIP first** so in-memory files are not cleared.
4. Tap **【打包下载 ZIP】** to download everything in a single `.zip` archive (including a manifest `.txt` of all original URLs). Memory is automatically freed after export.


## 免责声明

* 本项目仅供个人学习前端技术与合法备份个人公开浏览的媒体资料使用，**不包含任何绕过付费墙、订阅限制或破解加密内容的功能**。
* 该工具仅用于备份自己的图片视频或者在他人授权下帮助备份，请勿在未经授权的情况下使用本工具获取他人图片。
* 个人自用脚本开源备份，随缘维护，不保证长期适配所有网站的前端改版，有急切更新需求者请自行fork并更改。

### Compliance & Disclaimer (English)
* **No Paywall Bypass**: This script is strictly a client-side browser helper tool. It **does NOT contain any paywall bypass, subscription cracking, DRM decryption, or unauthorized access features**. It only archives media that is already legitimately loaded and visible in your own browser session.
* **Personal Use Only**: Intended solely for personal study and local backup of publicly accessible media. Users are responsible for complying with the respective platforms' Terms of Service and respecting creators' copyrights.

## 兼容性与贡献规范 (Via 与油猴独立维护)

* **开发基准说明**：本项目最初完全基于 **Android Via 浏览器**的内置脚本环境编写与测试，为了兼顾手机端轻量化与兼容， tm 版可能仍然未引入部分桌面端油猴（Tampermonkey / Violentmonkey）的专属高级 API，部分功能也可能未按完整油猴标准写全。
* **独立文件提交规范（重要）**：为确保 **Via 浏览器版本**的纯净与稳定，避免因引入高级特性导致 Via 无法运行，**请基于 Via 和 iPhone 等带有非完整油猴扩展的浏览器进行开发**。

## 开发说明 (Development Note)

* **AI 辅助开发**：本项目代码在设计与编写过程中使用了 AI 辅助生成与重构（Vibe Coding），核心逻辑已在 Android Via 浏览器中实测通过。如果代码中存在可优化的写法或边界情况，欢迎提交 Issue 或独立脚本文件进行改进。
* **AI-Assisted Development**: This project was designed and built with AI assistance, and its core features have been tested on Via Browser (Android). Feel free to open an issue or submit a standalone script file for improvements.
