# MiniMax 语音听写

把 DeepSeek Harness 内置 **语音输入（听写）** 的云端识别提供方换成 MiniMax ASR。

> 非官方社区插件，与 DeepSeek、MiniMax 官方无关。

## 安装

在 DeepSeek Harness 的 **Plugins → 添加插件** 中填入本仓库地址，或运行：

```sh
dsh plugin --profile <profile> add github:lianglitong/dsh-minimax-asr-provider
```

安装前先在 DSH 凭据库中配置 `MINIMAX_CN_API_KEY`（或在启动环境里导出同名变量）。启用后，DSH 内置听写的默认识别提供方会改为本插件；停用后回退到原有配置。

## 配套插件：三个插件一起用

本插件是「MiniMax 语音套件」里的语音识别环节：把 DSH 内置的 **语音输入（听写）** 接到 MiniMax 云端 ASR。同一个套件里还有另外两个仓库，分别负责语音合成和连续语音对话：

| 插件 | 负责什么 | 在什么时候被用到 |
| --- | --- | --- |
| [dsh-minimax-voice-chat](https://github.com/lianglitong/dsh-minimax-voice-chat) | 连续语音对话控制器：快捷键或唤醒词进入，自动录音、停顿后发送，等待回复时插话，朗读时开口打断，读完自动继续听 | 想用语音一句接一句地聊天时开启；它复用本插件转写录音 |
| **dsh-minimax-asr-provider**（本仓库） | 在 DSH 内置语音输入（听写）上注册 MiniMax 云端识别提供方 `minimax-asr`（模型 `asr-1.0`），把录音转写成文字 | 点输入框的麦克风听写，以及连续对话收听到每一段语音时都用它 |
| [dsh-minimax-read-aloud](https://github.com/lianglitong/dsh-minimax-read-aloud) | 在 DSH 内置朗读上注册 MiniMax 云端语音合成提供方 `minimax-tts`（默认模型 `speech-2.8-hd`，内置 64 个中文音色），把回复读出来 | 点「朗读」按钮、使用选区朗读，以及连续对话朗读回复时都走它 |

三个插件共用 DSH 凭据库里的同一个 `MINIMAX_CN_API_KEY`，不用为每个插件重复填 Key。只装本插件也可以：DSH 自带的麦克风听写会直接改用 MiniMax；再配上另外两个，就是完整的 MiniMax 连续语音对话。

全套安装：

```sh
dsh plugin --profile <profile> add github:lianglitong/dsh-minimax-asr-provider
dsh plugin --profile <profile> add github:lianglitong/dsh-minimax-read-aloud
dsh plugin --profile <profile> add github:lianglitong/dsh-minimax-voice-chat
```

## 功能

- 注册 `minimax-asr` 到 DSH 的 `ctx.speechToText`，使用 MiniMax `asr-1.0` 模型。
- 将 `speech-to-text` 行的 `defaultProvider` 设为 `minimax-asr`，并把 `autoOrder` 设为 `[minimax-asr, deepseek-asr, sensevoice-local]`。
- 每次识别都从 DSH 凭据库或环境变量读取 `MINIMAX_CN_API_KEY`，不把密钥写入配置。
- 支持语言提示（`auto`、`zh`、`en` 等），默认 `auto` 由 MiniMax 自动识别并可中英混识别。
- 完整录音以 `multipart/form-data` 一次上传；不使用流式识别。

## 使用

启用本 bundle 后，DSH 内置听写（输入框旁的麦克风）就会走 MiniMax。可在听写设置里换回 DeepSeek 云端或本地 SenseVoice。费用按音频时长计入你的 MiniMax 账户。

## 限制

- 单次录音需为 WAV，最大 50 MB、500 秒；超过时会在上传前报错。
- MiniMax ASR 与 TTS 是分别收费的服务；MiniMax ASR 的公开按量价为 2.50 元/小时（以 MiniMax 官方账单为准）。
- 未配置 `MINIMAX_CN_API_KEY` 时听写会报错。
- 只做一次性转写；不使用说话人分离、字幕导出或流式识别等 MiniMax 附加能力。

## 文件

- `index.js`：MiniMax ASR 提供方实现。
- `cordis.patch.yml`：注册提供方并切换 `speech-to-text` 默认选择。
- `locale/zh.json`、`locale/en.json`：插件页标题与说明。
