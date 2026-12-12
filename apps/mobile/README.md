# SoraPlay 移动端

Android 和 iOS Flutter 工程位于 `apps/mobile`，沿用仓库中的 NestJS API。首页和发现页提供视频分区、关键词搜索及排序。账号支持手机号或邮箱密码登录、短信验证码登录、手机号或邮箱注册和找回密码。个人中心可修改昵称和个性签名，下拉刷新可读取 Web 端保存的资料。验证码使用后端现有的发送渠道。登录会话保留在进程内存中，重启应用后需要重新登录。

投稿使用系统文件选择器，支持 100 MiB 以内的 MP4 或 WebM。消息页支持查看和回复已有私信、查看审核通知及一起看邀请。移动端可从邀请详情查看视频，一起看房间的同步播放和语音仍通过网页使用。

Android 播放页接入原生播放器，支持播放、暂停、进度拖动、全屏和选集。清晰度列表来自 NestJS 的转码接口，切换清晰度时保留播放进度。自动模式优先使用已就绪且不超过 1080p 的最高档位。相关推荐最多显示 30 条。iOS 当前可查看视频详情。

## 开发运行

在仓库根目录运行 `npm run dev`。Android 模拟器 Debug 模式默认访问 `10.0.2.2:4000`，对应电脑上的 NestJS API。模拟器和后端运行后，在 `apps/mobile` 执行：

```powershell
& D:\flutter\bin\flutter.bat pub get
& D:\flutter\bin\flutter.bat analyze
& D:\flutter\bin\flutter.bat test
& D:\flutter\bin\flutter.bat run
```

手机真机可用 `--dart-define=SORAPLAY_API_URL=https://你的服务地址` 指定现有 SoraPlay 服务。发布用构建也需要指定 HTTPS 地址。iOS 原生构建需要 macOS 和 Xcode。

Android 真机也可通过 USB 连接电脑上的开发后端。开启 USB 调试后，在 `apps/mobile` 执行：

```powershell
& "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" reverse tcp:4000 tcp:4000
& D:\flutter\bin\flutter.bat run --dart-define=SORAPLAY_API_URL=http://127.0.0.1:4000
```

## 本机构建环境（已验证）

本机已装好并成功产出 APK：

| 组件 | 版本 / 位置 |
| --- | --- |
| Flutter SDK | 3.24.5 stable · `D:\flutter`（`D:\flutter_flutter` 是 OpenHarmony 定制版，只有 `ohos-*` 引擎，编不了 Android，保留勿删） |
| Dart | 3.5.4 |
| JDK | OpenJDK 17.0.2 · `D:\jdk17`（`flutter config --jdk-dir D:\jdk17`；Android Studio 自带的 Java 25 与 Gradle 7.6.3 不兼容） |
| Gradle | 7.6.3，发行包在 `D:\flutter_dl\gradle-7.6.3-all.zip` |
| Android SDK | `C:\Users\c\AppData\Local\Android\Sdk`（platform 34/36、build-tools 36.0.0 + 30.0.3） |
| pub 镜像 | `PUB_HOSTED_URL=https://pub.flutter-io.cn` |

Android 调试包

```powershell
& D:\flutter\bin\flutter.bat build apk --debug
```

产物位于 `build\app\outputs\flutter-apk\app-debug.apk`。应用 ID 为 `com.soraplay.soraplay_mobile`。

### 两个本机特有的坑

1. **Gradle 分发**：`gradle-wrapper.properties` 指向本地包 `file:/D:/flutter_dl/gradle-7.6.3-all.zip`。wrapper 自带的下载器在本机写出的 zip 是 0 字节（`zip file is empty`）。换机器或 CI 时改回 `https\://mirrors.huaweicloud.com/gradle/gradle-7.6.3-all.zip`。
2. **镜像选择**：`storage.flutter-io.cn` 当前返回 522 不可用，因此**不要**设置 `FLUTTER_STORAGE_BASE_URL`（默认的 `storage.googleapis.com` 可用）；`pub.flutter-io.cn` 正常。

一键复现（新机器）：

```powershell
powershell -ExecutionPolicy Bypass -File scripts\flutter-android-setup.ps1 -DryRun   # 看计划
powershell -ExecutionPolicy Bypass -File scripts\flutter-android-setup.ps1           # 真执行
```

### 在设备上运行

- **模拟器**打开 Android Studio 的 Device Manager，启动已配置的 AVD，再运行 Flutter。
- **真机**开启 USB 调试，并在运行 Flutter 时指定 SoraPlay HTTPS 地址。

