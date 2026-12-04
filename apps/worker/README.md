# 视频处理 Worker

工作目录为 `apps/worker`。根 Compose 的 `media-tools` profile 提供可单独运行的 FFmpeg 容器。

第四阶段在此实现 Redis 任务消费、FFmpeg 转码和 HLS 输出。输入对象位于 `video-source`，封面和播放文件写入 `video-media`。转码任务由 PostgreSQL 的 `TranscodeTask` 记录追踪。
