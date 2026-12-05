# dsh-followup-hint

DSH 的「下一条建议」。回复完成后，空输入框会以灰字显示一条后续消息。按 **Tab** 填入可编辑的草稿，再决定是否发送。

## 本地安装

首版面向 DSH `0.2.3-alpha.3` 至 `<0.3.0`。在插件目录执行下方命令，再重启对应的 DSH 实例。

```sh
dsh plugin --profile desktop add "link:$PWD"
```

Web 实例把 `desktop` 换成 `web`。使用 Desktop 自带 CLI 时，先启动一次 Desktop 初始化 profile，完全退出后再运行命令。

## 模型和数据

插件默认跟随会话最近一次实际模型请求的渠道和模型，并发起独立的预测调用。该调用会消耗所用模型的额度。宿主从近期消息提取最多 6 条文本，合计不超过 8,000 字节。建议留在界面内存中，采纳后由编辑器按普通草稿管理。

需要单独选模型时，可在对应 profile 的插件配置里同时指定 `provider` 和 `model`。单次调用默认超时为 `timeoutMs: 12000`。

## 目录

- `src/` 包含 DSH 宿主入口、建议生成和输入框界面。
- `test/` 包含预测测试。
- `cordis.patch.yml` 将插件注册到 DSH profile。

## 测试

```sh
npm test
```
