# SoraPlay

SoraPlay 是一个 TypeScript 视频平台，支持注册、登录、上传、审核发布和原文件播放。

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

NestJS 的 `AiModule` 导出 `AiService`。业务模块导入 `AiModule` 后，通过构造函数注入 `AiService`。登录后在消息列表打开「yoho助手」即可测试。网页使用流式接口，Flutter 使用普通对话接口，会话仅在当前页面保留，最多携带最近 3 轮模型问答。未配置密钥时仅返回标注为测试回声的原文，配置后每个账号在单个服务进程内每分钟最多调用模型 10 次。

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
| `/api/ai/chat`（兼容 `/api/messages/yoho`） | 返回 text 和 mode，mode 为 ai 或 echo |
| `/api/ai/stream` | NDJSON，每行一条事件。delta 携带 text，done 携带 mode，error 表示中断。缺失 done 时不应保存为完整回答 |
| `/api/ai/structured` | 返回 title、summary、keyPoints。需配置支持结构化输出的模型。缺少配置返回 503，生成失败或格式错误返回 502 |

### 视频助手实际开发顺序

1. AI SDK 统一封装，统一所有模型调用。
2. AI 基础接口，提供普通对话、流式对话和结构化输出。
3. 视频解析，使用 FFmpeg、Whisper 生成字幕时间轴。
4. [yoho助手基础知识库](apps/server/yoho-knowledge.md) 当前由评论和私聊共享，修改后重启后端生效。后续 RAG 知识库，使用 LangChain、Embedding、Milvus。
5. 智能问答，加入混合检索、Reranker 和引用。
6. LangGraph，处理意图识别、多轮对话和工作流。
7. 视频总结，生成分层摘要、章节和知识点。
8. 多模态理解，支持 OCR、关键帧和视觉问答。
9. 前端集成，在 Next.js 和 Flutter 接入完整视频助手。
10. 性能优化，覆盖缓存、并发、成本和评测。

### 第三阶段视频解析

已发布的投稿视频支持手动生成字幕。投稿人或管理员在网页播放页选择“生成字幕”，完成后可在播放器控制栏开关字幕。内置样片和外站片源不参与解析。

- 本机默认使用 whisper.cpp。Windows x64 在项目根目录运行 `npm run setup:whisper`，下载并校验 CPU 版程序和多语言 base 模型。也可在根目录 `.env` 指定 `WHISPER_CLI_PATH` 和 `WHISPER_MODEL_PATH` 两个绝对路径。FFmpeg 不在 PATH 时设置 `FFMPEG_PATH`。
- Linux 容器只读挂载项目的 `.whisper` 目录。使用 Linux 版可执行文件 `.whisper/bin/whisper-cli` 和兼容模型 `.whisper/ggml-base.bin`，确保动态库可用。Windows 可执行文件不能在 Linux 容器内运行。
- 若选择云端，将 `WHISPER_PROVIDER` 设为 `openai` 并填写单独的 `WHISPER_API_KEY`。生成字幕时会将音频片段提交到 OpenAI 的 whisper-1，可能产生费用。更改环境配置后重启后端。聊天服务的密钥不参与转写。

FFmpeg 输出 16 kHz 单声道 PCM WAV，每片 10 分钟。单次任务最长处理 4 小时音频，执行超时 1 小时。Redis 限制一次只运行一个任务。进程退出后任务不会自动续跑，锁过期后可重新提交。原文件更换后使用新的字幕对象，不会读取旧字幕。

| 请求 | 用途 |
| --- | --- |
| POST /api/videos/:id/transcript | 登录并携带 X-Frame-Request 请求头，启动任务或复用已生成字幕 |
| GET /api/videos/:id/transcript | 查询 idle、processing、failed、ready 状态。ready 返回 cues，每条包含 startMs、endMs 和 text |
| GET /api/videos/:id/transcript/captions.vtt | 获取可播放的 WebVTT 字幕，尚未生成时返回 404 |

运行 `npm run test:transcript` 验证真实 FFmpeg 分片和模拟模型转写，无需云端密钥。
