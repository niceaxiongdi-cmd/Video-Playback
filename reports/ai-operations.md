# AI 功能运行与验证

## 启动和更新

`npm run dev` 启动现有 Web 和 NestJS。Flutter 保留原启动方式，通过 `SORAPLAY_API_URL` 连接同一后端。移动端视频详情新增字幕、总结、关键帧、OCR、画面问答；消息中的 yoho助手 使用 NDJSON 流式回复和知识引用。

更新 GPU 检索服务：

```powershell
npm run rag:deploy
npm run rag:status
npm run rag:eval
npm run rag:benchmark -- --requests=12 --concurrency=2
```

完整 Web、NestJS、Milvus 与 RAG 容器更新使用 `npm run rag:deploy -- --app`，或给命令追加 `-- --env-file .env.yoho --app` 使用独立部署配置。部署会构建镜像，不仅重新启动旧容器。当前 `core.py` 升级了切分版本，新镜像首次启动会创建新的集合；旧集合保留，不删除已有业务数据。只更新知识文档时执行 `npm run rag:reindex`。

本机视觉模型仍使用现有本地服务；`scripts/start-yoho-vision.ps1` 仅监听回环地址。容器需要通过 `YOHO_LOCAL_VISION_CONTAINER_URL` 连接实际可达的视觉模型服务，不能把仅在宿主机回环地址监听的服务视为容器内可达。可通过已有 HTTPS 推理入口连接；视觉功能已在宿主机验证，容器内视觉链路需要单独验收。

## 并发和缓存

- NestJS 用 Redis 排序集合共享模型配额：`AI_MODEL_CONCURRENCY=2`、`AI_VISION_CONCURRENCY=1`，取值 1–32；等待两秒后提示繁忙。每个租约五分钟，三十秒续租，异常会中止推理，完成后释放；进程崩溃由过期租约回收。Redis 配置存在但无法连接时停止发起模型调用。
- 聊天账号配额由 Redis 共享：同一账号同时只允许一个请求，每分钟最多十次，计数与租约使用相同 hash slot。原本的进程内快速拦截、同一会话 Redis 锁和视频任务去重继续生效；全局文本和视觉配额分别统计。RAG 与视觉仍可能竞争同一 GPU 显存，部署时需按实际显存选择模型卸载层数及配额。
- GPU RAG 只有一个 worker，同一时刻执行一个模型任务，最多八个执行或等待请求；等待超过十秒或队列已满返回 429。
- RAG 只缓存公开检索命中片段和来源，不缓存私人业务回答。服务端缓存最多 128 项、60 秒，以集合版本、问题变体、top-k 和阈值分隔，重建索引后清空。
- NestJS 检索缓存最多 128 项，`RAG_CLIENT_CACHE_MS=15000`（可设 0，最大 60000），合并相同在途请求，以问题、历史问题、服务地址、凭证哈希及文档修改时间分隔；返回独立副本。账号资料、观看历史、收藏和评论正文沿既有会话权限查询，不放进公开向量索引。
- 字幕、分层摘要和关键帧沿现有 source/model 哈希缓存；旧视频源或模型产生的画面链接不作为当前证据。

## 用量和费用

用户在 yoho助手 顶部点击“我的用量”，查询本人近七天统计。接口 `GET /api/ai/usage?days=7` 只使用登录账号；`GET /api/ai/usage/admin?days=7` 仅管理员可看全站汇总，天数为 1–31。

记录普通生成、流式生成、结构化输出、视频摘要、本地视觉、旧版视觉采样及 AI SDK embedding 的调用次数、状态、输入输出 tokens、耗时桶、模型与用途，不记录提问、回答或密钥。仅按日汇总，保留 93 天，日期采用上海时区。GPU RAG 的本地编码与重排由检索性能报告统计；Whisper、GPU 电费、存储和网络费用不计入 token 费用。开始部署统计功能前的调用不会补录。

在 `.env` 设置 `AI_PRICING_JSON`，键是精确的 `provider/model`，价格为每百万输入和输出 token 的价格；币种用 `AI_PRICE_CURRENCY`，统计保留期内保持同一币种。以下数字仅用于说明配置格式：

```dotenv
AI_PRICING_JSON={"provider/model":{"inputPerMillion":1,"outputPerMillion":2}}
AI_PRICE_CURRENCY=USD
```

必须按实际模型报价填写。缺少价格或 usage 时为未计价；`estimatedCost=null` 表示没有可估算费用。部分已计价时只汇总已计价调用，同时返回 `unpricedCalls`，不能作为完整账单。模型可能计费但失败响应没有返回 tokens，这种情况也属于未计价。明确填写本地模型的 0 价格时可表示不按 tokens 付费，不代表硬件和电费为零。

## 质量与性能检查

```powershell
npm run test:ai
npm run test:usage
python -m pip install -r apps/rag/requirements-test.txt
npm run test:rag
npm run test:transcript
npm run test:summary
npm run test:visual
cd apps/mobile
flutter analyze
flutter test
```

以上逻辑与组件测试不调用真实付费模型。CI 配置 `.github/workflows/ai-quality.yaml` 在相关代码提交、PR 或手动触发时执行。该配置在本地已建立，尚未提交/推送，不能视为远程 CI 已运行。

实际 `rag:eval` 只查询公开指南，检查 15 道固定问题的 Hit@5、MRR、P95，低于 80% 返回非零退出码，结果保存 `reports/rag-evaluation.json`。其中短追问仅用于检索上下文，不运行多轮对话模拟。`rag:benchmark` 默认 12 请求、2 并发，不进行模型文本生成，保存 `reports/rag-performance.json`；成功率低于 95%、有非繁忙错误或命中率低于 80% 时返回非零。不同并发数的测试结果应独立保留再比较。

测试替身通过不等于真实 GPU 或新容器验收通过；健康状态应报告 `pipeline=langchain`、`device=cuda:0`、`needs_reindex=false`，再运行实际检索和并发压测。
