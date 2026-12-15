# LangChain.js 接入验证

NestJS 后端已直接依赖 `@langchain/core@1.5.4`，依赖锁文件与清单一致，与现有 `@langchain/langgraph` 共用安装版本。

## 本次实现

`apps/server/src/ai/knowledge-chain.ts` 使用 LangChain.js 的 `RunnableSequence`、`RunnableLambda`、`Document` 和 `PromptTemplate` 构建公开知识检索链。

1. 校验问题与最近三条历史问题。
2. 调用现有 Python GPU 混合检索接口，验证命中来源、ID、文本长度和分数，将结果转为 Document。
3. 按 ID 去重，限制片段原文总长度为 7000 字符，保留重排序后的顺序。
4. 为片段分配连续编号，并通过 PromptTemplate 生成知识上下文及可展开的来源引用。

`RagService.retrieve()` 已实际调用该处理链。缓存和相同在途请求合并继续在链外生效，返回独立副本。私聊、流式私聊和评论沿现有 RagService 调用链处理知识。AI SDK 统一接口继续承担模型调用与流式响应，Python 服务继续承担 Milvus、GPU embedding 和重排序。

本人记录查询沿原有权限路径处理，历史回答与账号标识不会传入公开知识检索链。本次范围不包括 Function Calling、智能预约或悬浮助手。

## 验证结果

| 检查 | 结果 |
| --- | --- |
| TypeScript 编译 | 通过 |
| 直接依赖与锁文件 | 均为 1.5.4，npm ls 无重复冲突 |
| 原有 AI、多轮与检索回归 | 52 项通过 |
| 更新后的 LangChain.js 与知识检索专项 | 12 项通过，包含原有 10 项及新增 2 项 |
| 普通 HTTP 和流式 HTTP 接入 | 测试通过，模型和账号使用替身 |
| DeepSeek + Milvus 多轮复测 | 4 个场景、14 轮全部符合预设断言，无请求错误 |
| GPU 服务 | cuda:0，索引为最新版本 |

真实模型复测覆盖密码找回及追问、观看历史序号、跨页定位后切换列表、手机字幕与 OCR 指引和用量查询。业务账号和记录为虚构数据。关键词断言不能证明所有自然语言表达都会正确。

完整问答保存在 [多轮测试报告](langchain-js-dialogues.md)，原始数据保存在 [测试 JSON](langchain-js-dialogues.json)。前后两组单元测试有重复用例，不应将 52 与 12 直接相加。

本次没有修改 Python 检索实现或向量索引格式，因此不需要重新构建 RAG GPU 镜像或重新向量化。后端以现有开发模式加载代码；完整应用容器发布时，新代码和依赖会由原有 Docker 构建流程打包。

## 官方接口参考

- [RunnableSequence](https://reference.langchain.com/javascript/langchain-core/runnables/RunnableSequence)
- [PromptTemplate](https://reference.langchain.com/javascript/langchain-core/prompts/PromptTemplate)
