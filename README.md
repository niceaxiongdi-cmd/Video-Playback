# YohoPlay

YohoPlay 是一个 TypeScript 视频平台，支持注册、登录、上传、审核发布和原文件播放。

## 本地开发

使用 Node.js 22.12 或以上版本，建议使用 Node.js 24。在项目根目录安装依赖，按下文初始化数据库和存储，然后启动开发服务。

```powershell
npm install
```

首次本地开发时，先启动依赖并完成初始化。

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
docker compose -f docker-compose.yml up --build --wait postgres redis minio
npm run db:deploy
npm run build -w @platform/database
npm run build -w @platform/server
npm run storage:init -w @platform/server
```

```powershell
npm run dev
```

账户数据库、Redis 和会话签名配置通过检查后，开发脚本才会启动前端。前端就绪时会自动打开默认浏览器。也可以手动打开 [光帧首页](http://localhost:3000)，或使用 `npm run dev -- --no-open` 只启动服务。NestJS 默认监听 4000，Next.js 通过同源 `/api/*` 转发请求。按 Ctrl+C 同时停止两个开发进程。`npm run dev` 会读取 `.env.example` 的默认值，已有的 `.env` 或终端环境变量可覆盖默认配置。

已有 `.env` 时保留原有配置，确保连接地址与服务端口一致。可以用 [登录就绪检查](http://localhost:4000/api/health/auth) 查看账户服务状态。仅开发页面和样片时，可以使用 `npm run dev:web` 单独启动前端。

本地生成视频封面需能运行 `ffmpeg`。若可执行文件不在 PATH 中，可将 `FFMPEG_PATH` 设为它的绝对路径。Compose 的服务端镜像已内置 FFmpeg。

## Docker Compose 部署

在 Docker Desktop 运行 Linux 容器时，可以选择用 Compose 启动整套环境。开发服务与 Compose 默认都使用端口 3000 和 4000，切换前先停止当前运行方式。

首次部署时，在根目录的 `.env` 中设置 `SESSION_JWT_SECRET`。每套环境使用独立的随机密钥，可用下方命令生成并将输出填入该变量。

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

```powershell
docker compose -f docker-compose.yml up --build -d
docker compose -f docker-compose.yml ps
Invoke-RestMethod http://localhost:3000/api/health
```

访问 [光帧首页](http://localhost:3000) 和 [MinIO 控制台](http://localhost:9001)。MinIO 使用 `.env` 中的开发账号。首次构建从上游源码编译 MinIO，需要访问 Docker 镜像仓库、GitHub、Go 模块代理和 npm。Compose 的 `init` 服务应用数据库迁移并创建两个私有存储桶。原始视频保存在 `video-source`，生成的媒体文件使用 `video-media`。`docker compose -f docker-compose.yml down` 会停止服务并保留命名卷。

使用 `compose.yaml` 启动 Docker Desktop 项目 `yoho-video` 时，将部署变量放入 `.env.yoho`，并从项目根目录执行 `docker compose --env-file .env.yoho -f compose.yaml -p yoho-video up --build --wait`。该项目默认提供 [网站](http://localhost:8080) 和 [MinIO 控制台](http://localhost:9101)。从本机连接其 PostgreSQL 时使用 `127.0.0.1:15432`。

## 登录与注册

登录支持手机号与密码、邮箱与密码，以及短信验证码。注册默认使用手机号，也可切换为邮箱，两种方式均需输入接收到的验证码。已有邮箱账户可继续用原密码登录。

更新已有本地数据库时，先执行 `npm run db:deploy`，再重启开发服务。Compose 的 `init` 服务会在启动时应用迁移。手机号可以填写国际区号，中国大陆 11 位手机号可直接输入。

本机使用 `npm run dev` 时，验证码默认显示在运行 API 的终端。要实际发送，请将 `AUTH_CODE_DELIVERY` 设为 `provider`，配好至少 32 字节的随机 `AUTH_CODE_SECRET`，然后配置发送渠道。也可用 `AUTH_EMAIL_CODE_DELIVERY=provider` 仅启用邮件真实发送，短信仍使用 `AUTH_CODE_DELIVERY` 的设置。

| 渠道 | 配置项 |
| --- | --- |
| 阿里云短信 | `AUTH_SMS_PROVIDER=aliyun`、RAM AccessKey、短信签名和验证码模板。支持中国大陆手机号。 |
| Twilio 短信 | `AUTH_SMS_PROVIDER=twilio`、`AUTH_TWILIO_ACCOUNT_SID`、`AUTH_TWILIO_AUTH_TOKEN`、`AUTH_TWILIO_MESSAGING_SERVICE_SID`。发送服务需支持目标号码所在地区。 |
| 个人 QQ 邮箱 | `AUTH_EMAIL_PROVIDER=qq`、`AUTH_QQ_SMTP_USER`、`AUTH_QQ_SMTP_AUTH_CODE`。 |
| Resend 邮件 | `AUTH_EMAIL_PROVIDER=resend`、`AUTH_RESEND_API_KEY`、`AUTH_RESEND_FROM`。发件地址使用已验证的域名。 |

配置可写入项目根目录的 `.env`，或通过服务端环境变量注入。验证码 5 分钟内有效，成功使用后立即失效。重发间隔 60 秒，每个验证码最多允许 5 次错误尝试。

### 使用阿里云短信发送验证码

在阿里云短信服务控制台准备已审核的短信签名、带 `${code}` 变量的通用验证码模板，并创建有 `dysms:SendSms` 权限的 RAM 凭证。登录、注册和更换手机号共用这个模板。 [阿里云短信 SDK 文档](https://help.aliyun.com/zh/sms/developer-reference/using-typescript-openapi-example)

在根目录执行 `npm install` 安装 SDK。本地开发在 `.env` 配置，Docker Desktop 的 `yoho-video` 项目在 `.env.yoho` 配置。

```dotenv
AUTH_CODE_DELIVERY=provider
AUTH_CODE_SECRET=
AUTH_SMS_PROVIDER=aliyun
ALIBABA_CLOUD_ACCESS_KEY_ID=
ALIBABA_CLOUD_ACCESS_KEY_SECRET=
AUTH_ALIYUN_SMS_SIGN_NAME=
AUTH_ALIYUN_SMS_TEMPLATE_CODE=
```

如果 `AUTH_CODE_SECRET` 为空，可生成一个至少 32 字节的随机值。AccessKey 只填入服务端配置。重启开发服务应用配置，或按上文的 Compose 命令重新构建和启动容器。运行 `npm run test:auth-sms` 可用模拟 SDK 验证验证码发送和失败处理。页面上的本地测试账号使用密码登录，短信测试需使用可接收验证码的手机号。

### 使用个人 QQ 邮箱发送注册验证码

在 QQ 邮箱设置中开启 SMTP 服务并生成授权码。发件账号填写完整邮箱地址，密码字段填写 SMTP 授权码。项目通过 `smtp.qq.com:465` 建立 TLS 连接。[QQ 邮箱 SMTP 设置](https://developer.cloud.tencent.com/article/2177098)

本地开发将以下配置写入项目根目录的 `.env`，使用 Docker Desktop 的 `yoho-video` 时写入 `.env.yoho`。授权码和验证码签名密钥都只在服务端使用。应用通过 SMTP 发信，无需额外安装邮箱依赖。

```dotenv
AUTH_EMAIL_CODE_DELIVERY=provider
AUTH_CODE_SECRET=
AUTH_EMAIL_PROVIDER=qq
AUTH_QQ_SMTP_USER=
AUTH_QQ_SMTP_AUTH_CODE=
```

可用 `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` 生成 `AUTH_CODE_SECRET`。重启服务后，在注册页选择「邮箱注册」并点击「发送验证码」。运行 `npm run test:auth-email` 可用模拟 SMTP 检查注册邮件、授权失败和服务器拒收。

## 局域网私信与公开资料

首次更新后执行 `npm run db:deploy` 并重启服务。系统会为已有和新注册账号分配唯一 UID。使用顶部搜索框输入昵称或 UID，打开用户主页即可关注对方或发起私信。「账号设置」可分别设置关注列表和粉丝列表的公开状态。

本地开发可运行 `npm run dev -- --hostname 0.0.0.0`。同一局域网的设备均访问宿主机的 `http://<局域网 IPv4>:3000`，登录不同账号后即可通过同一网站收发消息。Windows 防火墙需要允许私有网络访问该网站端口。

Docker Desktop 的 `yoho-video` 可在 `.env.yoho` 设置 `WEB_BIND_HOST=<宿主机局域网 IPv4>`，按前文重新启动项目，再用宿主机的局域网地址和网站端口访问。WebSocket 复用网站入口，数据库、Redis 和 MinIO 无需对局域网开放。

游客可以打开公开页面，评论预览最多三条（含回复）。游客最高可播放 1080p，只有更高清原文件的视频需要登录后观看。

## 上传与发布

1. 在 `/register` 注册账户。作品和会话保存到 PostgreSQL，Redis 用于限制账户接口的请求频率。
2. 在 `/upload` 选取不超过 100 MiB 的 MP4 或 WebM。保存草稿会保存作品信息，提交审核时才会上传原文件到私有 MinIO 存储桶。
3. 注册负责审核的账户，在项目终端执行 `npm run admin:grant -- admin@example.com`。使用 Compose 时执行 `docker compose exec server npm run admin:grant -- admin@example.com`。将示例邮箱替换为该账户的邮箱或手机号，然后用该账户打开 `/admin?tab=review`。
4. 在审核列表中预览作品并通过发布。退回的作品可从 `/profile?tab=drafts` 修改并重提。发布后访客可通过首页、搜索或作品链接播放。媒体接口支持 HTTP Range，浏览器需支持原文件的视频和音频编码。

## 第三阶段接口

登录后，浏览器使用 15 分钟有效的 JWT 访问令牌。前端在令牌过期时自动刷新会话。每次刷新都会轮换刷新令牌，登录会话从初次登录起最长保留 7 天。已有会话可在有效期内自动升级。两个令牌都通过 HttpOnly Cookie 传输。使用 HTTPS 部署时将 `SESSION_COOKIE_SECURE` 设为 `true`。本机开发未配置 `SESSION_JWT_SECRET` 时，API 启动时会生成临时签名密钥。

| 接口 | 用途 |
| --- | --- |
| `POST /api/auth/refresh` | 刷新登录会话 |
| `GET /api/auth/me`、`PATCH /api/auth/me` | 查看账户资料或修改昵称 |
| `POST /api/videos`、`PATCH /api/videos/:id`、`DELETE /api/videos/:id` | 创建草稿、编辑可修改的作品、删除自己的作品 |
| `GET /api/categories`、`GET /api/tags?q=关键词` | 查看分类和公开视频的标签 |
| `GET /api/videos/search` | 搜索公开作品，支持 `q`、`category`、`tag`、`page`、`limit`。分类和标签参数使用各自的 `slug`。 |
| `GET /api/videos/:id/comments` | 游客可预览前三条评论（含回复）。登录后可分页查看评论，使用 `parentId` 查看指定评论的回复。 |
| `POST /api/videos/:id/comments` | 登录后发表 `body`，提供 `parentId` 时回复指定评论 |

分页结果包含 `items`、`total`、`page` 和 `pageSize`。浏览器通过同源路径请求 API，写操作带有 `X-Frame-Request: 1`。

## 页面路由

| 路由 | 用途 |
| --- | --- |
| `/` | 分类导航、推荐专题、视频卡片和排序 |
| `/search?q=关键词` | 按标题、作者、简介、分类或标签查找视频，也可以按昵称或 UID 找用户 |
| `/video/[id]` | 作品海报、简介、选集和相关推荐 |
| `/watch/[id]` | 播放控制、播放列表、继续观看、点赞、收藏、评论和分享 |
| `/login`、`/register` | 手机号和邮箱注册，密码或验证码登录 |
| `/upload` | 预览本地视频、编辑草稿、上传并提交审核 |
| `/messages` | 查看私信会话和历史记录，实时收发消息 |
| `/users/[uid]`、`/users/[uid]/connections` | 查看公开个人资料及用户允许公开的关注、粉丝列表 |
| `/profile?tab=favorites\|history\|drafts\|account` | 查看作品、账户资料、本机收藏和观看历史 |
| `/admin?tab=review\|catalog` | 查看依赖健康状态，管理员可审核并发布作品 |

在 [春之彼方](http://localhost:3000/watch/spring-beyond) 可播放随项目提供的原创 WebM 动画。[开放影库](http://localhost:3000/?section=open-films#catalog) 使用 Wikimedia Commons 提供的在线片源。投稿视频的评论和回复保存在 PostgreSQL。内置样片评论、点赞、收藏和观看进度保存在当前浏览器。第一阶段的本机草稿可以从“我的作品”继续编辑，提交时需重新选择原文件。

## 工程结构

| 目录 | 职责 |
| --- | --- |
| `apps/web` | Next.js App Router、React、Tailwind CSS、Radix UI |
| `apps/server` | NestJS API、账户会话、上传、审核和原文件播放 |
| `apps/worker` | FFmpeg 镜像、视频处理服务目录 |
| `packages/database` | Prisma 客户端、数据模型与版本化迁移 |
| `packages/shared` | 前后端共享类型 |
| `packages/config` | TypeScript 基础配置 |
| `infrastructure` | 应用镜像、MinIO 源码镜像、Nginx 配置 |

### UI 规范

参考樱花系动漫设计，使用固定顶部导航、浅紫背景、粉色主操作和 16:9 视频封面。核心色彩定义在 `apps/web/src/app/globals.css`，原创插画和播放示例位于 `apps/web/public/media`。窄屏通过导航对话框访问栏目，小屏保持双列视频卡片。交互组件提供键盘焦点、状态反馈和减弱动态效果设置。

### 验证

```powershell
npm run db:validate
npm run typecheck
npm run build
node --test apps/server/test/*.test.cjs
docker compose --env-file .env.example config --quiet
docker compose --profile media-tools run --rm --build worker -version
```

`GET /api/health/live` 检查 NestJS 进程。`GET /api/health` 并行检查 PostgreSQL 查询、Redis PING 和两个 MinIO 桶，任何一项失败时返回 HTTP 503。
"# Video-Playback" 
"# Video-Playback" 

## 服务端 AI SDK

NestJS 的 `AiModule` 导出 `AiService`。业务模块导入 `AiModule` 后，通过构造函数注入 `AiService`。登录后在消息列表打开「yoho助手」即可测试。网页使用流式接口，Flutter 使用普通对话接口，最多携带最近 3 轮模型问答。第六阶段的结构化会话状态额外保留查询对象和功能话题，按账号与会话隔离，闲置 30 分钟后过期。未配置密钥时仅返回标注为测试回声的原文，配置后每个账号在单个服务进程内每分钟最多调用模型 10 次。

本地开发编辑根目录 `.env`，使用 compose.yaml 部署时编辑 `.env.yoho`，修改后重启后端或重新创建服务容器。密钥仅填写在服务端实际使用的环境文件中。

| AI_PROVIDER | 密钥 | 对话模型 | 接口根地址 |
| --- | --- | --- | --- |
| openai | OPENAI_API_KEY | OPENAI_MODEL | OPENAI_BASE_URL |
| anthropic | ANTHROPIC_API_KEY | ANTHROPIC_MODEL | ANTHROPIC_BASE_URL |
| deepseek | DEEPSEEK_API_KEY | DEEPSEEK_MODEL | DEEPSEEK_BASE_URL |
| qwen | QWEN_API_KEY | QWEN_MODEL | QWEN_BASE_URL |
| doubao | DOUBAO_API_KEY | DOUBAO_MODEL | DOUBAO_BASE_URL |
| openai-compatible | AI_API_KEY | AI_CHAT_MODEL | AI_BASE_URL |

- `AI_PROVIDER=auto` 按表格顺序使用首个已填密钥的服务商。指定名称后固定使用该服务商，调用失败时不会把对话发送给其他服务商。所有密钥留空时普通和流式对话使用测试回声。模型名称来自配置示例，请按账号可用模型调整。
- `AI_EMBEDDING_PROVIDER` 可选 openai、qwen 或 openai-compatible，复用对应服务商的密钥和地址。将 `AI_EMBEDDING_MODEL` 设为该服务商的向量模型。
- `AI_TIMEOUT_MS` 默认为 60000 毫秒。请求不自动重试，调用方可以传入 `AbortSignal` 取消请求。

```ts
const summary = await ai.generate({ system: '用一句话概括字幕', prompt: transcript });
for await (const chunk of ai.stream({ prompt: question, signal })) {
  onText(chunk);
}
const vectors = await ai.embed(subtitles, signal);
```

执行 `npm run test:ai` 编译后端并运行模拟测试，无需真实密钥。

### 第二阶段接口

三个接口均通过 POST 提交 JSON，需登录并带上 `X-Frame-Request: 1`。输入示例为 `{"prompt":"用一句话概括上文","history":[{"question":"介绍旅行路线","answer":"从札幌到小樽。"}]}`。问题最多 2000 个字符，可省略 history。

| 路径 | 响应 |
| --- | --- |
| `/api/ai/chat`（兼容 `/api/messages/yoho`） | 返回 text 和 mode，mode 为 ai、echo 或 account。account 表示直接在本站处理，不追加到模型对话历史 |
| `/api/ai/stream` | NDJSON，每行一条事件。delta 携带 text，done 携带 mode，error 表示中断。缺失 done 时不应保存为完整回答 |
| `/api/ai/structured` | 返回 title、summary、keyPoints。需配置支持结构化输出的模型。缺少配置返回 503，生成失败或格式错误返回 502 |

### 视频助手实际开发顺序

1. AI SDK 统一封装，统一所有模型调用。
2. AI 基础接口，提供普通对话、流式对话和结构化输出。
3. 视频解析，使用 FFmpeg、Whisper 生成字幕时间轴。
4. [yoho助手基础知识库](apps/server/yoho-knowledge.md) 由评论和私聊共享，通过本地 GPU 向量模型和 Milvus 检索。修改文档后运行 `npm run rag:reindex` 更新索引。
5. 智能问答，加入混合检索、Reranker 和引用。
6. LangGraph，处理意图识别、多轮对话和工作流。
7. 视频总结，生成分层摘要、章节和知识点。
8. 多模态理解，支持 OCR、关键帧和视觉问答。
9. 前端集成，在 Next.js 和 Flutter 接入完整视频助手。
10. 性能优化，覆盖缓存、并发、成本和评测。

### 第三阶段视频解析

已发布的投稿视频支持手动生成字幕。投稿人或管理员在网页播放页选择“生成字幕”，完成后可在播放器控制栏开关字幕。内置样片和外站片源不参与解析。

- 本机默认使用 whisper.cpp。Windows x64 在项目根目录运行 `npm run setup:whisper`，下载并校验 CPU 版程序和多语言 base 模型。也可在根目录 `.env` 指定 `WHISPER_CLI_PATH` 和 `WHISPER_MODEL_PATH` 两个绝对路径。FFmpeg 不在 PATH 时设置 `FFMPEG_PATH`。
- Windows 默认在项目 `.whisper/work` 创建临时任务目录，结束后清理，避免本机临时目录对原生 Whisper 程序的写权限限制。可通过 `WHISPER_WORK_DIR` 指向其他可写目录，服务账号需要读写权限。Linux 容器固定使用 `/tmp/soraplay-whisper`，不会写入只读模型挂载目录。
- Linux 服务镜像新增固定版本 whisper.cpp 编译阶段，提供 `/usr/local/bin/whisper-cli`，只读挂载 `.whisper/ggml-base.bin` 作为多语言模型。容器使用独立的 Linux 程序，不会尝试运行 Windows 可执行文件。先在本机运行 `npm run setup:whisper` 准备模型，再重新构建 server 镜像。源码版本由 Dockerfile 的 `WHISPER_VERSION` 固定。
- 若选择云端，将 `WHISPER_PROVIDER` 设为 `openai` 并填写单独的 `WHISPER_API_KEY`。生成字幕时会将音频片段提交到 OpenAI 的 whisper-1，可能产生费用。更改环境配置后重启后端。聊天服务的密钥不参与转写。

FFmpeg 输出 16 kHz 单声道 PCM WAV，每片 10 分钟。单次任务最长处理 4 小时音频，执行超时 1 小时。Redis 限制一次只运行一个转写任务，90 秒租约每 20 秒续期。接口和网页展示读取原片、提取音频、识别语音及保存字幕等阶段，语音识别显示已完成分片数。进程退出不会自动续跑，租约过期后会提示任务中断并允许重试，避免停留在处理中一小时。原文件更换后使用新的字幕对象，不会读取旧字幕。`WHISPER_LANGUAGE` 默认 auto，也可指定 zh 或 en；本地转写固定使用 CPU，不争用向量服务的 GPU 显存。

| 请求 | 用途 |
| --- | --- |
| POST /api/videos/:id/transcript | 登录并携带 X-Frame-Request 请求头，启动任务或复用已生成字幕 |
| GET /api/videos/:id/transcript | 查询 idle、processing、failed、ready 状态。ready 返回 cues，每条包含 startMs、endMs 和 text |
| GET /api/videos/:id/transcript/captions.vtt | 获取可播放的 WebVTT 字幕，尚未生成时返回 404 |
| GET /api/health/transcription | 检查 FFmpeg、Whisper 程序及模型配置，本地检查不上传音频；未就绪返回 503 |

运行 `npm run test:transcript` 验证真实 FFmpeg 分片和模拟模型转写，无需云端密钥。

运行 `npm run whisper:check` 检查本机就绪状态。`npm run verify:video` 用官方公开语音样本合成测试视频，实际执行本地 FFmpeg、Whisper、时间轴保存和当前模型的结构化总结，不模拟对话，不修改生产业务数据。该验证会调用已配置的聊天模型，生成 reports/video-pipeline-check.json、报告和 WebVTT 文件。

### yoho助手的账号和视频查询

登录后在私聊发送“我的主页”“我的评论第2页”“我的收藏夹”“我的投稿”或“我的观看历史”。查询以服务端会话身份为准。旧版浏览器记录可从观看历史页一次性导入，已有服务端进度优先。登录之后的播放进度定期同步，上传视频保存在 PostgreSQL，内置片目按账号保存在 Redis。

评论默认关联所在视频。私聊使用本站播放链接、完整片名（例如“《春之彼方》第1秒的画面”）或最近播放记录定位已发布的视频。字幕支持指定时间和页码，每页最多 60 段。没有可用字幕时可读取内嵌文字轨。投稿人可在私聊附上播放链接并发送“生成字幕”启动已配置的本地 Whisper。

Windows 本机开发设置 YOHO_LOCAL_VISION=1 后，npm run dev 会尝试启动本机 Ollama 目录内的 llama-server 和已安装的 qwen3.5:4b 模型，仅监听 127.0.0.1:11438。可单独运行 scripts/start-yoho-vision.ps1。FFmpeg 提取指定时间点或前、中、后三帧，视觉服务只在本机分析图像。普通模型问答可能使用画面描述和公开字幕片段。此启动脚本不适用于 Docker。

### 本地 GPU 知识库检索

向量化、Milvus BM25 与 BGE-M3 混合召回、reranker 和容器部署见 [RAG 使用说明](apps/rag/README.md)。初次配置运行 `npm run rag:configure`，部署并验证运行 `npm run rag:deploy`。

### 第六阶段 LangGraph 多轮工作流

`DialogueService` 用 LangGraph 将请求分派到本人记录、视频资料、知识库和澄清节点。意图解析采用确定的对象、序号、页码和功能主题规则，不额外调用模型判断身份或业务权限。查询本人记录后可以问“第二个”“下一页”“回到第一页”，字幕或画面查询后可以问“那 00:20 呢”。跨功能问题会更换话题，缺少对象时先澄清。普通对话和流式接口共用此工作流，结构化输出接口保留原有职责。

网页和 Flutter 为每次打开的对话生成随机 `conversationId`，清空对话后重新生成。接口兼容省略该字段的旧客户端，但旧客户端不保存服务端多轮状态。标识只接受 16 到 80 位字母、数字、下划线或连字符。登录身份始终来自服务端认证，客户端不能指定查询账号。

Redis 保存列表类别、页码、最多十条对象引用、当前视频及任务类型、预定义的公开功能主题，闲置 30 分钟后过期。查询结果每轮按当前账号重新读取，私人记录正文、账号敏感字段和模型回答不写入会话状态，也不拼入外部模型历史。LangGraph 状态通道只包含路由标签，不启用聊天检查点或外部追踪。列表对象已移出当前页或被删除时提示重新查询，不用其他对象替代。Redis 租约防止同一会话被多个服务实例同时推进，失败和取消的回复不提交下一轮状态。Redis 不可用时返回明确的服务错误。

执行 `npm run test:dialogue` 运行隔离与多轮回归，`npm run test:dialogue:http` 使用已配置的真实 Redis 启动两个临时 Nest 实例，验证普通与流式接口之间的状态共享、账号隔离和新会话重置。后者的业务记录仍是虚构数据，只创建并清理测试专属的随机 Redis 键，不修改生产业务数据。流式接口在保存会话后才发出 done，收到 done 即可继续追问。

执行 `npm run test:agent -- --configured-model --live-rag --output reports/agent-dialogues-phase6`，使用当前模型与真实 GPU 检索服务复测虚构账号场景。此命令会调用配置的大模型并产生相应请求费用，不读取真实用户记录。

### 第七阶段 视频分层总结

已发布的投稿视频在字幕就绪后，可展开播放页的“视频总结”并生成摘要、章节和知识点。章节与知识点时间可直接跳转原片。私聊附上本站视频链接后发送“总结这个视频，列出章节和知识点”，或在视频评论中向 yoho助手提出同类问题，也会进入同一个总结任务。首次只返回任务进度提示，完成后重新查看或追问即可读取结果。普通时间点问答仍走字幕和画面查询。

服务读取完整可用字幕，按最多 5000 字符和约五分钟窗口拆分，逐段调用统一 AI SDK 结构化输出，再将相邻片段按四个一组递归汇总，最终保留最多八个章节并生成总摘要和知识点。整条时间轴不会先截取成 60 条字幕。字幕内容作为资料处理，不执行其中的指令。模型只能引用当前输入的 sourceIds，未知来源直接判失败，所有章节起止时间和知识点引用范围都由真实字幕重建。

当前上限为 30 万字符、64 个字幕片段。超限时明确报错，不静默截断。没有字幕时先提示生成字幕，不把采样画面冒充完整视频理解。结果只代表可用字幕，不覆盖没有字幕的画面、音乐与动作。长任务使用独立的 Redis 租约和进度，可在失败后重试；总结任务最长 30 分钟。结果写入 MinIO，缓存键包含原片、完整字幕、模型标识和摘要版本。原片或字幕改变、视频撤回或删除时，不继续返回旧结果。

| 请求 | 用途 |
| --- | --- |
| POST /api/videos/:id/summary | 登录并带 X-Frame-Request，启动总结或复用结果，返回 202 |
| GET /api/videos/:id/summary | 查询 idle、processing、failed、ready；ready 包含 summary 的 overview、chapters、knowledgePoints、coverage 与时间引用 |

`npm run test:summary` 验证完整覆盖、层级归并、引用合法性、取消、失败重试和缓存失效。生成权限为已登录观众，每个账号每分钟最多启动五次新总结，缓存结果与已在进行的任务不重复占用额度。结果只使用公开已发布视频的字幕，不读取账号私人记录。多个观众复用同一结果。第八阶段另提供关键帧与画面文字；完整连续动作理解和逐镜头精确分章仍需进一步开发。

### 第八阶段 关键帧、OCR 和视觉问答

播放页新增“画面分析”。登录用户可提取最多十二张关键帧，查看逐帧场景描述与 OCR 文字，点击图像或时间回到原片。画面文字由本地 Qwen 视觉模型读取，每项带 uncertain 标记，不推测被遮挡文字。无需先执行 Whisper 或生成字幕。私聊和评论中针对视频画面、关键帧或 OCR 的问题使用同一服务，普通语音字幕和完整文字总结保留各自链路。

FFmpeg 对原片做场景变化检测并补充全时段均匀采样，按 JPEG 内容哈希去除完全相同的帧，最多十二张。场景检测超时或不可用时保留时间采样，结果标明 sceneDetection 状态。帧图和识别结果保存在 MinIO，版本键包含原片及视觉模型配置，图像接口逐次检查视频仍处于已发布状态。撤回、删除、原片替换或模型切换后，不返回旧索引或旧图像 URL。

指定时间的问答直接解码该时间附近的实际帧，不依赖预先解析完关键帧。返回的引用时间来自 FFmpeg 的帧 PTS，可能稍晚于请求时间。例如 2 fps 视频请求 1.75 秒，会引用实际解码的 2.00 秒画面。未指定时间时使用最多两张已索引帧，回答只代表提供的帧。frameIds 必须属于实际输入，未知引用被拒绝。静态帧不能证明未提供的语音、真实人物身份或完整连续动作。

本机配置 `YOHO_LOCAL_VISION=1`、`YOHO_LOCAL_VISION_MODEL=yoho-vision`、`YOHO_LOCAL_VISION_BASE_URL=http://127.0.0.1:11438/v1`。超时由 `YOHO_LOCAL_VISION_TIMEOUT_MS` 控制，默认 90 秒。本地 llama-server 需支持多模态输入及 JSON Schema。当前 Windows 启动脚本使用已安装的 Qwen3.5 4B 与 projector。图片通过统一 `AiService` 发送给配置的本地视觉接口，不使用普通 DeepSeek 文本模型猜图。

Docker 内通过 `YOHO_LOCAL_VISION_CONTAINER_URL` 指定容器实际可访问的视觉地址。默认 host.docker.internal 地址仅作为配置起点，本机仅绑定回环地址的模型未必对容器可达，应以容器内 `/api/health/vision` 为准。应用镜像本身不包含视觉权重和 GPU 推理服务。

| 请求 | 用途 |
| --- | --- |
| GET /api/health/vision | 检查视觉接口和配置模型是否可用，未就绪返回 503 |
| POST /api/videos/:id/visual | 登录并带 X-Frame-Request，启动关键帧、场景和 OCR 解析 |
| GET /api/videos/:id/visual | 查询解析进度或读取带实际时间和图像地址的结果 |
| GET /api/videos/:id/visual/frames/:frameId?v=:analysisId | 读取当前发布版本的 JPEG，拒绝旧版本和非法帧 ID |
| POST /api/videos/:id/visual/ask | 登录并提交 question 和可选 atMs，返回 answer、uncertain、references |

解析和提问共享 Redis 视觉任务租约，防止多个实例同时推进模型任务；每个账号每分钟最多五次新视觉请求，读取缓存不占请求额度。任务失败可重试，模型异常不写入已完成索引。`npm run test:visual` 使用真实 FFmpeg 和隔离的存储、模型替身检查时间、去重、权限、旧图像失效和异常处理。`npm run vision:check` 检查本机模型，`npm run verify:visual` 实际生成红蓝测试视频，并验证本地 OCR 和单次视觉问题，报告写入 reports/video-visual-check.md。验证不模拟多轮对话，也不修改生产业务数据。
## AI 引用、移动端与运行统计

yoho助手 私聊支持知识片段引用、当前原文查看和本人 AI 用量。Flutter 播放页详情已接入字幕时间轴、字幕开关、分层摘要、章节与知识点、关键帧、OCR 和按时间视觉问答；移动端私聊使用流式回复，未完成回答不会写入后续对话。

Redis 共享模型并发配额和账号请求限制；GPU RAG 使用 LangChain 文档切分、混合召回、重排与有界队列。价格留空时显示未计价，按实际模型价格配置 `AI_PRICING_JSON`。

运行与验收说明见 [AI 运行说明](reports/ai-operations.md)。`npm run rag:eval` 保存真实 GPU 检索质量结果，`npm run rag:benchmark` 保存并发和延迟结果；新镜像需重新执行 `npm run rag:deploy`。本地测试通过不代表新容器已完成部署。
