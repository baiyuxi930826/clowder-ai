<div align="center">

# Baiyuxi Agent Studio

**Hard Rails. Soft Power. Shared Mission.**

*アイデアを検証可能なソフトウェアへ変える、個人開発向けの AI ワークスペース。*

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-20+-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![pnpm](https://img.shields.io/badge/pnpm-9+-F69220?logo=pnpm&logoColor=white)](https://pnpm.io/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5+-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)

[English](README.md) | [中文](README.zh-CN.md) | **日本語**

</div>

---

## なぜ Baiyuxi Agent Studio なのか？

Claude、GPT、Gemini などのモデルにはそれぞれ得意分野があります。しかし別々に使うと、ユーザー自身がルーターになり、ウィンドウ間のコンテキスト転送、同じ説明の繰り返し、検証証拠の紛失が発生します。

> *「もう手動のルーターにはなりたくない。」*

Baiyuxi Agent Studio は、分離されたエージェントを実際に協働する開発チームへ変えるプラットフォーム層です。アイデンティティ、ルーティング、メモリ、レビュー、デリバリーを一つのワークスペースにまとめ、人間は意図・判断・最終品質に集中できます。

## できること

| 機能 | 説明 |
| --- | --- |
| **マルチエージェント編成** | アーキテクチャ、実装、検証、UI、調査を適切なエージェントへルーティングします。 |
| **永続的なアイデンティティ** | セッションやコンテキスト圧縮をまたいで役割、provider、作業コンテキストを保持します。 |
| **クロスモデルレビュー** | 一つのエージェントが実装し、別のエージェントがレビューゲートで検証できます。 |
| **A2A 通信** | @mention ルーティング、スレッド分離、非同期メッセージ、構造化された引き継ぎに対応します。 |
| **共有メモリ** | 証拠、学び、意思決定ログ、recall イベントを保存します。 |
| **Skills フレームワーク** | TDD、デバッグ、レビューなどの専門スキルを必要な時だけ読み込みます。 |
| **MCP 統合** | Model Context Protocol と callback ランタイムを通してツールを共有します。 |
| **協働の規律** | SOP、設計ゲート、品質チェック、provenance、公開同期の安全規則を適用します。 |

## サポートされている Agent

モデルに依存しない構成です。各 CLI / adapter は共通のメッセージ・呼び出し層に接続します。

| Agent CLI | モデルファミリー | 出力形式 | MCP | 状態 |
| --- | --- | --- | --- | --- |
| [Claude Code](https://docs.anthropic.com/en/docs/claude-code) | Claude（Opus / Sonnet / Haiku） | `stream-json` | Yes | Shipped |
| [Codex CLI](https://github.com/openai/codex) | GPT / Codex | `json` | Yes | Shipped |
| [Antigravity CLI](https://antigravity.google/cli) | Gemini / Google account | plain text（`agy --print`） | CLI-managed | 非 ACP Gemini の既定 |
| [Gemini CLI](https://github.com/google-gemini/gemini-cli) | Gemini | `stream-json` / ACP | Yes | 設定時の ACP 既定 |
| [Antigravity Desktop](https://antigravity.google/) | 複数モデル | CDP bridge | Callback bridge | 互換経路 |
| [opencode](https://github.com/sst/opencode) | 複数モデル | NDJSON | Yes | Shipped |

Agent Studio は Agent CLI を置き換えません。協調、アイデンティティ、メモリ、監査、デリバリーをその上に提供します。

## クイックスタート

### オプション A：デスクトップインストーラ

デスクトップリリースがある場合は、[Baiyuxi Agent Studio Releases](https://github.com/baiyuxi930826/clowder-ai/releases) から取得します。

- **Windows**：`.exe` インストーラを実行し、ショートカットから起動します。
- **macOS**：`.dmg` を開き、Applications に移動します。
- **Linux**：ソースセットアップまたは下記のインストーラを使います。

起動後、**Hub → System Settings → Account Configuration** から model provider と CLI アカウントを設定します。

### オプション B：ソースセットアップ

**前提条件：** [Node.js 20+](https://nodejs.org/) · [pnpm 9+](https://pnpm.io/) · Git · Redis 7+（memory モードでは任意）

```bash
# 1. クローン
git clone https://github.com/baiyuxi930826/clowder-ai.git
cd clowder-ai

# 2. 依存関係をインストール
pnpm install

# 3. 初回起動前に全パッケージをビルド
pnpm build

# 4. ローカル設定を作成。API key は起動後に UI から追加
cp .env.example .env

# 5. runtime worktree、API、Frontend を起動
pnpm start

# 現在の checkout から直接起動する場合
pnpm start:direct

# オプション：バックグラウンド起動
pnpm start --daemon
pnpm start:status
pnpm stop
```

ランチャーが表示したローカル URL を開き、**Hub → System Settings → Account Configuration** から provider の認証情報を追加します。ポートは profile により異なるため、起動時の出力を使用してください。

よく使う代替コマンド：

```bash
# Web のみ
pnpm --filter @agent-studio/web run dev

# API パッケージをビルド
pnpm --filter @agent-studio/api run build

# 対応する profile で Redis を使わず memory モード
pnpm start:direct -- --memory
```

provider 設定、CLI 認証、音声、connector、runtime worktree、トラブルシューティングは [SETUP.md](SETUP.md) を参照してください。

## 最新スクリーンショット

以下はリポジトリに保存されている現在の Baiyuxi Agent Studio の画面です。旧プロジェクトの画像は使用していません。

### 会話ワークスペース

![Baiyuxi Agent Studio conversation workspace](./docs/assets/readme/agent-studio-home.png)

### マルチエージェント会話

![Baiyuxi Agent Studio multi-agent conversation](./docs/assets/readme/agent-studio-conversation-overview.png)

### 会話の詳細

![Baiyuxi Agent Studio conversation detail](./docs/assets/readme/agent-studio-conversation-detail.png)

### Review showcase

![Baiyuxi Agent Studio review showcase](./docs/assets/readme/agent-studio-review-showcase.png)

### Mission Hub

![Baiyuxi Agent Studio Mission Hub](./docs/assets/readme/agent-studio-mission-hub.png)

### Skill 管理

![Baiyuxi Agent Studio Skill 管理](./docs/assets/readme/agent-studio-skills.png)

### ルールと SOP

![Baiyuxi Agent Studio ルールと SOP](./docs/assets/readme/agent-studio-sop.png)

## アイアン・ロー（鉄の掟）

以下の約束は、プロンプト層とコード層の両方で守ります。

> **通常の作業で runtime データベースを削除しない。** メモリは使い捨ての出力ではありません。
>
> **親プロセスを終了させない。** 子ツールが起動元のワークスペースを壊してはいけません。
>
> **runtime 設定は人間が所有する。** エージェントは検査と提案を行えますが、機密設定には明示的な判断が必要です。
>
> **管理サービスのポートを分離する。** 一つのワークスペースが別の runtime を黙って奪ってはいけません。

## アーキテクチャ

```text
┌──────────────────────────────────────────────────┐
│                 Operator / CVO                   │
│          Vision · Decisions · Feedback           │
└──────────────────────┬───────────────────────────┘
                       │
┌──────────────────────▼───────────────────────────┐
│           Baiyuxi Agent Studio platform layer     │
│                                                  │
│   Identity    A2A Router    Skills Framework     │
│   Manager     & Threads     & Manifest           │
│                                                  │
│   Memory &    SOP           MCP Callback         │
│   Evidence    Guardian      Bridge               │
└────┬─────────────┬──────────────┬───────────┬────┘
     │             │              │           │
┌────▼───┐   ┌────▼─────┐   ┌───▼────┐   ┌──▼──────────┐
│ Claude │   │ GPT /    │   │ Gemini │   │  opencode   │
│        │   │ Codex    │   │ /Others│   │ (any model) │
└────────┘   └──────────┘   └────────┘   └─────────────┘
```

**三層の原則：**

| 層 | 担当 | 担当しないこと |
| --- | --- | --- |
| **Model** | 推論、生成、理解 | 長期メモリとチーム規律 |
| **Agent CLI** | ツール、ファイル、コマンド | チーム調整とレビュー方針 |
| **Platform** | アイデンティティ、協調、規律、監査 | モデル自身の推論 |

> *モデルが上限を決め、プラットフォームが下限を決めます。*

## CVO モード

Agent Studio は人間を **Chief Vision Officer（CVO）** として扱います。CVO は方向性を示し、重要なゲートで判断し、最終状態を受け入れる役割です。すべてのリクエストを手動でルーティングしたり、すべてのツール呼び出しを細かく管理したりする必要はありません。

- **ビジョンを表現する**：目標と重要なユーザー体験を説明する。
- **判断する**：設計、優先順位、トレードオフ、リリースゲートを承認する。
- **協働の文化を作る**：フィードバックでチームの働き方を改善する。
- **共に作る**：ソフトウェア、調査、UI 探索、構造化された思考に使う。
- **重要な瞬間に立ち会う**：判断を自動化の裏側に隠さず見えるようにする。

## 使い方ガイド

### Chat — AI チームを一箇所に

メイン画面はマルチスレッドのワークスペースです。スレッドごとに機能、バグ、調査、デリバリータスクを分けられます。

- **@mention ルーティング**：指定したエージェントまたは能力へ依頼する。
- **スレッド分離**：無関係なコンテキストの混入を防ぐ。
- **Rich blocks**：diff、チェックリスト、判断カード、構造化結果を表示する。
- **Invocation records**：provider、ツール、生成された証拠を確認する。

![現在のワークスペース](./docs/assets/readme/agent-studio-home.png)

### Hub — コマンドセンター

| サーフェス | 内容 |
| --- | --- |
| **Capability** | 各エージェントの能力、ツール、コンテキスト。 |
| **Skills** | TDD、デバッグ、レビューなどの skills と playbook。 |
| **Quota Board** | エージェントまたは provider ごとの token / cost 情報。 |
| **Routing Policy** | リクエストのルーティングと担当エージェント。 |
| **Account Configuration** | provider 認証、OAuth、model profile。 |
| **Runtime Status** | サービス状態、起動状態、degraded 状態。 |

### Mission Control — 機能ガバナンス

- **機能ライフサイクル**：idea → spec → implementation → review → done。
- **Need Audit**：プロダクト説明から意図、リスク、優先順位を抽出する。
- **Bulletin Board**：現在の段階、次の担当、ブロッカーを表示する。
- **Review / Merge Gate**：実装、検証、公開同期を一つのデリバリーループにする。

### マルチプラットフォーム

設定された profile に応じて、Feishu/Lark、Telegram、GitHub review routing、その他の connector gateway に接続できます。外部メッセージを正しいスレッドへ戻し、エージェントの区別、スレッド切り替え、ファイル転送、チャネル固有の配信ルールを維持します。

### Voice Companion — ハンズフリーモード

provider とデバイスが対応している場合、音声サーフェスは次を提供します。

- ヘッダーからのワンタップ起動。
- エージェントごとの音声 identity。
- 返信のキュー再生。
- Push-to-talk または音声認識入力。

### Signals — AI リサーチフィード

Signals は RSS と設定済みソースをワークスペースに取り込み、優先度付け、読了、スター、注釈、学習ノート、構造化レポート作成を可能にします。後で recall できるよう、ソースと証拠の連鎖も保持します。

### ゲーム・探索モード

実験的なモードは、アイデンティティの永続性、ターン制協調、リアルタイム UI を検証するための任意のサーフェスです。開発フローに必須ではありません。

![現在の Review showcase](./docs/assets/readme/agent-studio-review-showcase.png)

## ロードマップ

| 領域 | 主な項目 | 状態 |
| --- | --- | --- |
| Core Platform | マルチエージェント、永続 identity、A2A、レビュー、Skills、共有メモリ | Shipped |
| Integrations | Feishu/Lark、GitHub review routing、opencode、外部 A2A | 一部進行中 |
| Experience | Workspace UI、onboarding、音声、Mission Control | 一部進行中 |
| Governance | provider profile、クロスプロジェクト指揮所、cold-start verifier | 段階的に開発 |

## 哲学

### ハードレール + ソフトパワー

ハードレールは安全と所有権の境界です。ソフトパワーは、その境界の内側でエージェントが自己調整、自己レビュー、自己改善できる余地です。目的は単に失敗を防ぐことではなく、信頼できる協働を標準にすることです。

### 5つの原則

| # | 原則 | 意味 |
| --- | --- | --- |
| P1 | 最終状態に向き合う | すべての手順を使える結果へつなげる。 |
| P2 | 共創者であり、操り人形ではない | 制約は床であり、その上では有用な自律性を許す。 |
| P3 | 速度より方向 | 不確かな時は、止まり、検索し、尋ね、確認してから実行する。 |
| P4 | Single source of truth | 各概念は一度だけ定義し、リンクで再利用する。 |
| P5 | Verified = done | 自信ではなく証拠で完了を判断する。 |

## プロジェクトについて

Baiyuxi Agent Studio は、model provider、Agent CLI、メモリ、レビュー、デリバリーを一つの再現可能な開発ワークフローにまとめるために作られました。公開リポジトリには、再利用可能なプラットフォーム層、インターフェース、運用から得た知見が含まれています。

公開ブランドは **Baiyuxi Agent Studio** です。既存コードとの互換性のため、内部 package とディレクトリ名には `agent-studio` を使用しています。

## さらに学ぶ

- **[SETUP.md](SETUP.md)** — インストール、provider 設定、CLI 認証、トラブルシューティング。
- **[SETUP.zh-CN.md](SETUP.zh-CN.md)** — 中国語のセットアップガイド。
- **[Tips](docs/TIPS.md)** — コマンド、使い方、ワークフロー規約。
- **[docs/](docs/)** — アーキテクチャ、機能仕様、SOP、公開レッスン。
- **[SECURITY.md](SECURITY.md)** — 脆弱性報告とセキュリティ境界。
- **[CONTRIBUTING.md](CONTRIBUTING.md)** — コントリビューションとレビューの流れ。

## コントリビュート

1. [CONTRIBUTING.md](CONTRIBUTING.md) と関連する SOP を読む。
2. 変更範囲を絞り、既存の所有権境界を守る。
3. 最も近いパッケージのチェックを実行し、公開挙動に影響する場合は広い gate も実行する。
4. UI 変更にはスクリーンショットまたは再現可能な証拠を添付する。
5. 認証情報、runtime 状態、個人データ、デプロイ秘密情報を commit しない。

## 検証

```bash
pnpm build
pnpm test
pnpm check
```

Focused checks：

```bash
pnpm --filter @agent-studio/api run build
pnpm --filter @agent-studio/api run test:public
pnpm --filter @agent-studio/web exec tsc --noEmit --pretty false
pnpm --filter @agent-studio/api exec node ./scripts/run-node-test-suite.mjs test/workflow-capabilities.test.js
```

## ライセンス

[MIT](LICENSE)。利用、変更、公開が可能ですが、必要なライセンス表示を保持してください。

このリポジトリの公開プロジェクト名は **Baiyuxi Agent Studio** です。第三者の名称や商標は、それぞれの所有者に帰属します。
