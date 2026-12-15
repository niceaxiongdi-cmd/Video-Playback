# yoho助手知识库 RAG

以 apps/server/yoho-knowledge.md 的功能条目为唯一语料；当前 62 个功能。当前实现采用 LangChain 文档与切分、BGE-M3 稠密向量、Milvus 原生 BM25、多路召回和本地 cross-encoder 重排。需求中的 EM3 按 BGE-M3 实现。

## 处理过程

1. 按章节和功能标题创建 LangChain Document，使用 RecursiveCharacterTextSplitter 按 480 字符继续切片，重叠 60 字符。保留章节、功能标题、原文、起始位置和固定来源路径。问题规范化通过 RunnableLambda 接入检索流程。
2. 使用本地 BAAI/bge-m3 的 CLS 表示，L2 归一化后得到 1024 维稠密向量，写入 Milvus。
3. 同一个 text 字段通过 Milvus 的 jieba 分词与 lowercase 过滤生成 BM25 稀疏向量，保留 UID、WebM、yoho 等中英文关键词。
4. 检索前做 NFKC 规范化、同义问法归一化和短追问的上下文补全。仅使用最近的问题，不使用历史回答生成语料。
5. 原问题与处理后的问题各做一条 COSINE 稠密检索和一条 BM25 检索。相同问法会合并，共 2 至 4 路，每路召回 20 条。
6. 使用 Milvus RRFRanker 融合，按片段 ID 去重，保留最多 20 条候选。
7. 本地 BAAI/bge-reranker-v2-m3 对问题与候选逐对打分，按分数降序取前 5 条，默认过滤小于 0.15 的结果。阈值需要通过真实问题评测调整。
8. 把命中的片段放进私聊或评论的 system 资料区，再由原有统一 AI 接口生成答案。片段总长度最多 7000 字符，客户端提供的 system 不会替换服务端指令。返回编号、标题、片段和固定公开来源，网页与 Flutter 私聊可展开引用并读取当前原文，公开评论仅列出已引用的来源名称。

## LangChain.js 接入

NestJS 后端直接依赖 `@langchain/core@1.5.4`，与现有 LangGraph 共用同一版本。`apps/server/src/ai/knowledge-chain.ts` 用 `RunnableSequence` 和 `RunnableLambda` 实现四个步骤，依次校验问题、请求混合召回结果并转为 `Document`、按片段 ID 去重与限制上下文长度、使用 `PromptTemplate` 生成带编号的知识上下文和引用。

`RagService.retrieve()` 调用这条 JS 处理链，原有缓存与在途请求合并继续在链外生效。私聊、流式私聊和评论经由原有 `RagService` 接入。问题和最近三条历史问题会进入公开检索，历史回答及账号标识不会传给这条链。本人账号记录继续由权限校验后的业务接口直接返回。

Python RAG 继续负责 GPU 向量化、Milvus BM25/稠密混合召回和 reranker。JS 链准备的上下文交给现有 `AiService`，由 AI SDK 调用项目配置的模型，保留凭证管理、超时、配额、用量统计及流式输出。此次接入没有增加模型工具调用或智能预约。

可用 `npm run test:rag` 验证 JS 链的输入校验、片段去重、长度限制、模板字面量、引用及 HTTP 接入，同时验证 Python 检索逻辑。模型真实多轮验证仍使用文末的 `test:agent` 命令。

## 账号与视频查询

索引只包含公开的平台使用指南。手机号、邮箱、密码、观看历史等不进入向量数据库。本人记录查询仍由已登录身份约束的业务接口返回。视频画面与字幕仍沿用现有取证流程。

以“我的观看历史”为例，会直接返回本人记录，不调用检索和生成模型。“观看历史不同步怎么办”则使用知识库说明。公开评论中无法读取私人账号资料。

## GPU 推理

使用 PyTorch CUDA 12.4 容器和 FP16 权重。没有可用 CUDA 时服务启动失败，不切到 CPU 推理。两个模型先加载到 CPU 内存，推理时分时迁移到同一张 GPU，向量批量默认为 2，重排每次处理一对文本。模型健康检查前会执行真实 GPU 预热。

本机已检测到 RTX 3050 Laptop GPU 4GB。实际显存占用随输入长度和其他模型变化，4GB 上仍需要实机验证。与画面识别服务同时运行可能竞争显存，出现 OOM 时先停止闲置的视觉推理任务，或通过相应服务管理器释放显存，再启动 RAG。不要把模型的 CPU 存储误认为 CPU 推理。

## 环境配置

.env 用于本机开发，.env.yoho 用于完整容器环境。首次执行 configure 或 deploy 会仅在指定环境文件中生成 RAG_API_TOKEN 和 RAG_MINIO_PASSWORD，不会打印密钥或覆盖已有值。

| 变量 | 默认值或用途 |
| --- | --- |
| RAG_ENABLED | 本机初始为 0，实机部署与评测通过后由脚本改为 1 |
| RAG_SERVICE_URL | 本机 http://127.0.0.1:8105，完整容器中 http://rag:8105 |
| RAG_EMBED_MODEL | BAAI/bge-m3 |
| RAG_RERANK_MODEL | BAAI/bge-reranker-v2-m3 |
| RAG_EMBED_REVISION / RAG_RERANK_REVISION | 已固定到官方模型提交，可按需要更新 |
| RAG_BATCH_SIZE / RAG_MAX_TOKENS | 2 / 768 |
| RAG_TIMEOUT_MS | 45000 |
| RAG_MIN_SCORE | 0.15 |
| RAG_API_TOKEN | NestJS 与检索服务之间的服务凭证 |
| RAG_MINIO_USER / RAG_MINIO_PASSWORD | 独立向量存储的访问配置 |
| RAG_PORT | 仅绑定本机回环地址，默认 8105 |

模型下载到持久卷 rag-models，首次启动需要访问模型托管站点。模型与索引状态返回实际加载的提交哈希。后续重启复用缓存和向量，固定 revision 可避免自动更新模型。

## 启动

在项目根目录执行。需要 Docker Desktop 的 Linux containers、可访问的 Docker 引擎和容器 GPU 支持。

仅部署 RAG 基础设施，继续使用 npm run dev 启动现有网站。

```powershell
npm run rag:configure
npm run rag:check
npm run rag:deploy
```

deploy 将构建并启动 etcd、独立 MinIO、Milvus 和 GPU 检索服务，等待健康检查，运行 evaluation.json 中的实际检索评测。只有健康状态报告 cuda:0、索引存在且 Hit@5 达到 80% 后，才启用本机 RAG。开发模式会重新加载后端，生产模式需要重启原后端进程。

完整容器部署使用现有 compose.yaml，加上两份 RAG 配置。

```powershell
npm run rag:configure -- --env-file .env.yoho
npm run rag:check -- --env-file .env.yoho --app
npm run rag:deploy -- --env-file .env.yoho --app
```

完整部署会启动或更新现有网站服务，并执行其既有初始化流程。compose.rag.app.yaml 给 server 注入容器内检索地址，等待 RAG 服务就绪。独立的 rag-minio、Milvus 和 etcd 不占用原视频存储的主机端口。

服务正在首次下载和建立索引时可能等待较久，可用 docker compose 的 logs 命令检查 rag 服务输出。日志不打印提问正文或向量语料。

## 更新与验证

修改知识库后执行 reindex。新内容使用独立集合建立，写入并校验成功后才切换当前服务使用的集合。旧集合保留，重建失败时仍可查询上次的索引。健康状态的 needs_reindex 可识别文档是否发生变化。

```powershell
npm run rag:reindex
npm run rag:status
npm run rag:eval
npm run test:rag
```

使用 .env.yoho 时给上述运维命令追加 -- --env-file .env.yoho。reindex 操作不能指定任意文件或传入新的私人资料。

test:rag 使用模型和 Milvus 替身验证逻辑，不证明 GPU 或数据库已经部署。rag:eval 则对实际服务执行检索，报告 Hit@5、MRR 和 P95 耗时。实际评测失败时脚本以非零状态退出。

## 故障与边界

- Docker pipe 访问被拒绝时，配置检查仍可能通过，但容器无法启动。需要先使当前运行身份能够访问 Docker Desktop。
- CUDA 不可见时检查容器 GPU 支持与 NVIDIA 驱动。无需给 Milvus 分配 GPU，GPU 用于向量化和重排。
- 检索服务不可用时，启用 RAG 的普通问答会明确报错，不静默改用整份文档假装检索成功。本人业务查询仍由现有路径处理。
- 小规模知识库使用分时 GPU 可以降低显存占用，但每次交换模型有延迟。服务单进程串行处理 GPU 请求，同时最多容纳 8 个执行或等待请求，等待超过 10 秒或队列已满返回 429。一个 uvicorn worker 保证这张 GPU 的队列唯一。
- 主机只映射 RAG 的回环端口。Milvus、etcd 和独立 MinIO 不映射主机端口。RAG 接口需要服务 token。
- 旧索引不会自动清理，确认新索引长期可用后再通过 Milvus 运维工具管理旧集合，避免删除正在使用的数据。

## 参考资料

- https://huggingface.co/BAAI/bge-m3
- https://huggingface.co/BAAI/bge-reranker-v2-m3
- https://milvus.io/docs/v2.6.x/chinese-analyzer.md
- https://milvus.io/docs/full-text-search.md
- https://milvus.io/docs/multi-vector-search.md


## 多轮对话评测

运行 `npm run test:agent` 模拟用户真实追问。默认使用本机 Qwen、受控知识片段和虚构业务数据，逐轮检查路由、上下文、跨账号访问、分页和话题切换。完整回答及失败断言输出到 reports/agent-dialogues.md 和对应 JSON。

检索服务就绪后运行 `npm run test:agent -- --live-rag`，使用实际 Milvus 检索。默认评测不代表向量召回或生产 DeepSeek 已通过测试。

使用项目当前配置的大模型可运行 `npm run test:agent -- --configured-model --output reports/agent-dialogues-production`。测试只发送虚构问题与公开知识片段，本地 Qwen 默认上限为 300 tokens，使用项目配置模型时默认采用生产相同的 4096 tokens；可用 --max-output-tokens 显式指定。只运行某些用例可加 `--cases password-recovery,cinema-followup`。

加入 `--followup-probes` 可覆盖改口纠正、跨页序号、换账号后追问，以及手机字幕、OCR 和用量入口。完整 48 轮可执行 `npm run test:agent -- --configured-model --live-rag --followup-probes --output reports/agent-intent-optimized-final`。使用实际配置模型会发起模型调用。

字幕时间追问使用一分钟、六十条带时间字幕的虚构数据，并检查不应混入的远处时间片段。当前按指定时间前后五秒选择字幕，最多十二条。附近没有可用字幕时返回明确提示。平台操作指引会保留手机或网页客户端上下文，用户明确切换客户端时更新该上下文。
