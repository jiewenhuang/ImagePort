<div align="center">
  <img src="static/brand/imageport-app-icon-trimmed.png" width="96" alt="ImagePort logo" />

# ImagePort

桌面端 AI 图片生成与编辑工作台。

把参考图、蒙版、生成历史、Agent 对话和本地备份放进一个更稳定的 Tauri 应用里，让 OpenAI-compatible 图片工作流不再受浏览器 CORS 和本地存储限制影响。

![Version](https://img.shields.io/github/package-json/v/jiewenhuang/ImagePort?style=flat-square&label=version&color=111827)
![Tauri](https://img.shields.io/badge/Tauri-2-24C8DB?style=flat-square&logo=tauri&logoColor=white)
![Svelte](https://img.shields.io/badge/Svelte-5-FF3E00?style=flat-square&logo=svelte&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-38BDF8?style=flat-square&logo=tailwindcss&logoColor=white)
![License](https://img.shields.io/badge/license-MIT-10B981?style=flat-square)

</div>

---

## Highlights

| 能力               | 说明                                                                                        |
| ------------------ | ------------------------------------------------------------------------------------------- |
| Gallery 生图与改图 | 支持 OpenAI Images / Responses、xAI Imagine、Gemini Interactions / generateContent 和自定义 manifest。 |
| 参考图与蒙版       | 输入区可加入多张参考图，内置 mask 编辑器，适合反复迭代局部修改。                            |
| Agent 模式         | 基于 Responses API 的多轮创作流，支持会话、工具调用预算、partial images、停止、重试和继续。 |
| 本地历史           | 任务记录、输入图、输出图、mask、partial images 和设置都落在本机。                           |
| 收藏与批量管理     | 支持收藏集合、集合筛选、批量下载、批量删除，以及 Lightbox 大图查看。                        |
| 完整备份           | 支持 ZIP 备份与恢复，避免把大图直接塞进大型 JSON。                                          |

## Preview

<div align="center">
  <img src="docs/screenshot/1.png" alt="ImagePort Gallery workspace" />
  <br>
  <sub>Gallery workspace</sub>
</div>

<details>
<summary><strong>更多截图</strong></summary>
<br>

<div align="center">
  <img src="docs/screenshot/3.png" alt="ImagePort output preview and actions" />
  <br>
  <sub>输出预览与快捷操作</sub>
</div>

<br>

<div align="center">
  <img src="docs/screenshot/2.png" alt="ImagePort mask editor" />
  <br>
  <sub>参考图遮罩编辑器</sub>
</div>

<br>

<div align="center">
  <img src="docs/screenshot/4.png" alt="ImagePort settings dialog" />
  <br>
  <sub>应用设置</sub>
</div>

</details>

## Tech Stack

| 层       | 技术                                                  |
| -------- | ----------------------------------------------------- |
| 桌面容器 | Tauri 2                                               |
| 前端     | SvelteKit 2, Svelte 5                                 |
| UI       | shadcn-svelte, bits-ui, Tailwind CSS 4                |
| 本地数据 | SQLite via `@tauri-apps/plugin-sql`, Tauri Store, FS  |
| 原生能力 | Dialog, Clipboard Manager, Rust `reqwest` HTTP bridge |

## How It Works

```mermaid
flowchart LR
  A["SvelteKit UI"] --> B["Provider adapter"]
  B --> C["Tauri HTTP bridge"]
  C --> D["OpenAI / xAI / Gemini / Custom provider"]
  A --> E["SQLite task history"]
  A --> F["App data image files"]
  A --> G["Tauri Store settings"]
```

前端负责 Gallery、Agent、设置、收藏与交互状态；Tauri 后端负责代理 HTTP 请求、流式响应和取消请求；本地 SQLite、Store 与应用数据目录共同保存长期历史。

## Quick Start

需要先安装：

- Bun
- Rust
- Tauri 2 对应平台依赖

安装依赖：

```bash
bun install
```

启动 Web 开发服务器：

```bash
bun run dev
```

启动桌面端：

```bash
bun run tauri dev
```

生产构建：

```bash
bun run tauri build
```

## Common Commands

| 命令                          | 用途                            |
| ----------------------------- | ------------------------------- |
| `bun test`                    | 运行前端与领域逻辑测试。        |
| `bun run check`               | 运行 Svelte 类型与组件检查。    |
| `bun run build`               | 构建静态前端产物。              |
| `cd src-tauri && cargo check` | 检查 Rust/Tauri 后端。          |
| `bun run tauri dev`           | 启动桌面开发模式。              |
| `bun run tauri build`         | 打包桌面应用。                  |
| `bun run release 0.2.0`       | 同步版本、提交、打 tag 并推送。 |

## Project Layout

```text
ImagePort-Desktop/
  src/
    lib/api/          Provider adapter、OpenAI-compatible、Responses/Agent runner
    lib/components/   Gallery、Settings、Lightbox、Mask editor、品牌组件
    lib/domain/       纯业务模型、设置归一化、下载、收藏、备份、任务历史
    lib/storage/      SQLite、Store、FS 图片文件、剪贴板、下载
    lib/tauri/        前端 Tauri command wrapper
    routes/           SvelteKit 页面入口
  src-tauri/
    capabilities/     Tauri 权限配置
    src/commands/     Tauri commands
    src/services/     Rust HTTP client、streaming、cancellation
  static/brand/       ImagePort logo 与图标草案
  docs/               发布检查清单等项目文档
```

## API Profiles

在应用设置中创建 API 连接。模型能力预设与接口协议彼此独立：官方服务使用原生协议，第三方网关按其文档选择兼容协议，不需要为每个网站新增适配器。

| Profile            | 适用场景                                                     |
| ------------------ | ------------------------------------------------------------ |
| OpenAI Images      | 常规 `/v1/images/generations` 与 `/v1/images/edits`。        |
| OpenAI Responses   | Agent 模式，以及 Gallery 的 Responses 生图/改图路径。        |
| xAI Grok Imagine   | Gallery 文生图与 JSON 图像编辑，支持最多 3 张参考图。        |
| Google Nano Banana | Gallery 文生图与多参考图编辑，支持 Gemini Interactions 和 generateContent API。 |
| Custom Provider    | 通过 JSON manifest 描述提交、轮询和结果解析路径。            |

API Key 保存在本地 Tauri Store 中。导出设置时默认不包含 API Key。

内置协议包括 OpenAI Images、OpenAI Responses、xAI Imagine Images、Gemini Interactions 与 Gemini generateContent。OpenAI Images 无参考图时调用 `/v1/images/generations`，有参考图时调用 `/v1/images/edits`，无需遮罩；中转站需要同时支持所选模型的两个接口。设置页分别预览两种输入对应的请求地址。

对于支持 Gemini/Banana 原生 `generateContent` 的中转，将接口协议设为 **Gemini generateContent**，API URL 填写该中转的 `https://你的中转域名/v1beta`，保留模型名称和 API Key。文生图和参考图编辑都会调用 `/v1beta/models/{model}:generateContent`，多张参考图以 `contents[].parts[].inlineData` 发送。该协议与 Gemini Interactions 的 `/interactions` 接口不同，输出格式由上游决定；当前界面提供 PNG。中转需要同时正确配置模型接口能力和计费方式，仅切换客户端协议无法修复服务端配置冲突。

[Rolldek 的 Banana 2.1 文档](https://www.rolldek.com/docs/#/banana-2-1) 使用 `generationConfig.responseFormat.image` 传递图片尺寸和比例。接入时选择 **Gemini generateContent（responseFormat）**，API URL 填 `https://rolldek.com/v1beta`，模型填 `gemini-nano-banana-2.1`，API Key 使用 Rolldek 的密钥。这个选项发送 `responseModalities: ["IMAGE"]`，保留最多 14 张参考图，并使用平台默认思考等级；普通 **Gemini generateContent** 仍使用 `imageConfig`。接口路径相同不代表各平台接受相同的参数格式或计费配置。

Gallery 参数会根据当前服务商和模型能力动态调整。Grok 与 Gemini 不支持像素级蒙版；Gemini 生成多张图片时会发起多次独立请求。Agent 模式目前仍使用 OpenAI Responses API。

## Local Data

ImagePort 的数据默认保存在本机：

| 数据                                         | 存储位置          |
| -------------------------------------------- | ----------------- |
| 任务记录与 Agent 会话                        | SQLite            |
| 输出图、缩略图、输入图、mask、partial images | App data 图片目录 |
| 应用设置与输入草稿                           | Tauri Store       |

历史数据优先级最高：应用不会在启动时自动清理历史图片，清理动作必须由用户确认。

历史列表优先读取缩略图，详情、复用和下载时再读取原图；全局备份和导入会覆盖尚未分页加载的历史。当前主线围绕图片生成、编辑与管理，Studio/视频专用实现已退出，旧数据保留方式见 [升级说明](docs/image-workbench-upgrade.md)。实施范围与测试记录分别见 [收敛计划](docs/image-workbench-plan.md) 和 [验收记录](docs/image-workbench-validation.md)。

## Acknowledgements

ImagePort 的桌面端工作流灵感来自 [gpt_image_playground](https://github.com/CookSleep/gpt_image_playground)。感谢这个 Web 端项目在 Gallery 生图、参考图、蒙版编辑和 Agent 创作体验上的探索；ImagePort 在此基础上面向桌面端重新组织了应用结构，并重点补上跨域请求、本地大图持久化和长期历史管理。

## Release

发布前至少运行：

```bash
bun test
bun run check
bun run build
cd src-tauri && cargo check
```

更多手动检查见 [release-checklist.md](docs/release-checklist.md)。

`.github/workflows/ci.yml` 在分支推送和 PR 时运行前端、数据、原生测试，并构建 macOS、Windows 和 Linux 安装包。全部通过后可从 Actions 下载安装包和 SHA-256 校验文件。

使用发版命令前需保证工作区干净、当前代码已合入 main，并准备对应的 `docs/releases/<版本>.md`。命令同步四处版本；有版本变更时创建提交，然后创建并推送 tag：

```bash
bun run release 0.2.0
```

推送 `v0.2.0` 后，`.github/workflows/release.yml` 校验版本及 main 归属，重新执行全部 CI，最后自动创建附带安装包、校验文件及发布说明的草稿 Release。完成平台实机验收与签名检查后，再手动公开草稿。工作流不会自动公开 Release，也不会修改已公开的版本。

当前 workflow 尚未配置代码签名、公证、Windows 签名证书或 updater 私钥；这些凭据后续可通过 GitHub Secrets 接入。
