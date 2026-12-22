# dsh-followup-hint

DSH 的「下一条建议」。回复完成后，空输入框会以灰字显示一条后续消息。桌面端按 **Tab**，移动端按**空格键（Space）**，即可把建议填入草稿。你可以继续编辑，消息不会自动发送。

没有灰字建议时，空格照常输入。中文输入法组词时，仍可按空格选词。

采纳建议、输入文字或添加附件后，灰字暂时隐藏。同一轮内，清空草稿和附件后会恢复原建议，不会重新调用模型。

建议按会话保存在当前页面。切到别的会话再切回来，只要原会话没有开启新一轮，空输入框会恢复原建议。刷新页面或重启应用后不保留。

## 从 GitHub 安装

需要 DSH `>=0.2.3-alpha.3` 且 `<0.3.0`，包括 `0.3.0-rc.1`。启动后，在「插件」的已安装列表中确认 `dsh-followup-hint` 已启用。

### 桌面版

首次使用 DSH 时，先打开一次桌面版以初始化 `desktop` profile。

1. 完全退出 DSH 桌面版。
2. 在终端执行安装命令。

   ```sh
   dsh plugin --profile desktop add 'github:Jack-OuCJ/dsh-followup-hint#main'
   ```

3. 重新打开 DSH 桌面版。

如果 macOS 终端找不到 `dsh`，可用应用包内的 `Contents/Resources/runtime/cli/bin/dsh` 执行同一命令。

### Web 版

1. 在终端执行安装命令。

   ```sh
   dsh plugin --profile web add 'github:Jack-OuCJ/dsh-followup-hint#main'
   ```

2. 启动 `dsh web`。服务已运行时，先停止再启动。

## 从本地源码安装

安装到桌面版前，先完全退出 DSH。在插件目录运行下方命令，再重新打开桌面版。安装到 Web 时，将 `desktop` 换成 `web`，然后重启 Web 服务。

```sh
dsh plugin --profile desktop add "link:$PWD"
```

## 模型和数据

插件默认跟随会话最近一次实际模型请求的渠道和模型，并发起独立的预测调用。该调用会消耗所用模型的额度。宿主从近期消息提取最多 6 条文本，合计不超过 8,000 字节。建议留在界面内存中，采纳后由编辑器按普通草稿管理。

需要单独选模型时，可在对应 profile 的插件配置里同时指定 `provider` 和 `model`。单次调用默认超时为 `timeoutMs: 12000`。

## 目录

- `src/` 包含 DSH 宿主入口、建议生成和输入框界面。
- `test/` 包含预测和输入框交互测试。
- `cordis.patch.yml` 将插件注册到 DSH profile。

## 测试

```sh
npm install
npm test
```
