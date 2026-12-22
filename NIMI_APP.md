# DeerFlow

Use DeerFlow to research a question, organize sources in projects, and produce files you can open alongside the conversation. Try uploading a short document and asking DeerFlow to read it. The workspace shows the tools it used and the files it produced.

## Get started on your PC

1. Open the DeerFlow workspace and sign in to DeerFlow. A new workspace first asks you to create its administrator.
2. In DeerFlow, open **Settings → Account → Manage account link**. In the separate account window, choose **Link current Nimi account**.
3. Choose **Configure models** in the chat box to open Nimi Center. Select a text model that supports tools. Configure image, video, music, speech or transcription separately when you need them.
4. Start a conversation inside a project. Open a returned attachment to preview it. PowerPoint and podcast requests can produce downloadable files. For a named speaker, choose a voice offered by the configured speech model.

## Continue in the browser

Open the web companion to read a public research sample right away. To open your personal projects, keep DeerFlow running on your primary PC and connect with the linked Nimi account. In Home, allow the project, conversation and message actions you want to use. Select a project or create one, then send a question. You can ask DeerFlow to write a report and read it back in the same conversation. Open the desktop workspace to preview or download the original file.

Use the Nimi button at the side of the browser window to change models. A connection interruption keeps your unsent message on screen. Use the connection control to reconnect or sign out. Your saved projects and conversations remain on the primary PC.

## Accounts, files and models

DeerFlow keeps its accounts, projects, SQLite conversation history, uploads and outputs on the primary PC. Windows development and installed workspaces use separate directories under `%APPDATA%/DeerFlow/workspaces/`. The development workspace is `development` and the installed workspace is `installed`.

Linking creates a revocable DeerFlow access token. The PC encrypts it with Windows credential protection before storing it in the Nimi account’s private App storage. **Unlink account** revokes the association. Your DeerFlow account and its files stay in the workspace.

Local model selections process requests on the PC. Cloud selections can send prompts, attachments or audio to the configured service and may incur charges. Review transcripts, calculations and generated files before using them. A first web connection requires the linked workspace and permission in Nimi Home.

DeerFlow is distributed under the MIT License. Copyright Bytedance Ltd. and/or its affiliates and DeerFlow Authors. [Help and issue tracker](https://github.com/nimiplatform/deer-flow/issues)
