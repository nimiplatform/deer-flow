# DeerFlow

在项目里整理资料，围绕同一问题持续追问，并在对话旁检查生成的文件。可以先上传一份短文档，让 DeerFlow 读取内容。工作区会显示使用的工具和生成的附件。

## 在主 PC 上开始使用

1. 打开 DeerFlow 工作区，登录 DeerFlow。首次打开全新工作区时，先创建管理员。
2. 在 DeerFlow 打开 **设置 → 账号 → 管理 Nimi 关联与模型**，选择 **关联当前 Nimi 账号**。
3. 为文本生成选择支持工具调用的模型。需要生成图片、视频、音乐、语音或做语音转写时，再配置对应模型。
4. 在项目里新建对话。点击返回的文件即可预览，也可以生成演示文稿或播客。指定讲述声音时，请选用当前语音模型提供的声线。

## 账号、资料与模型

DeerFlow 在主 PC 保存账号、项目、SQLite 会话记录、上传文件和生成的附件。Windows 开发版和安装版使用 `%APPDATA%/DeerFlow/workspaces/` 下的独立目录，分别为 `development` 和 `installed`。

关联时，DeerFlow 签发可撤销的访问令牌。主 PC 使用 Windows 凭据保护加密，再写入当前 Nimi 账号的应用私有存储。选择 **解除关联** 会撤销授权，DeerFlow 账号及其工作区资料继续保留。

本机模型在 PC 上处理请求。选择云端模型时，相关提示词、附件或音频可能发送给所选服务，并可能产生费用。使用前请核对转写、计算和生成文件。首次从网页连接时，主 PC 需已关联工作区并在 Nimi Home 中允许访问。

DeerFlow 采用 MIT 许可，版权归 Bytedance Ltd. 及其关联方和 DeerFlow Authors 所有。[帮助与问题反馈](https://github.com/nimiplatform/deer-flow/issues)
