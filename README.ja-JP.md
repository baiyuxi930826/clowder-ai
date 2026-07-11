# Baiyuxi Agent Studio

[English](./README.md) | [中文](./README.zh-CN.md) | [Setup](./SETUP.md) | [Security](./SECURITY.md) | [Contributing](./CONTRIBUTING.md) | [License](./LICENSE)

**Repository:** [github.com/baiyuxi930826/clowder-ai](https://github.com/baiyuxi930826/clowder-ai)

Baiyuxi Agent Studio は、プロジェクトの要求を観測可能でレビュー可能な成果物へ変換する、ローカル優先の AI ワークフロー・ワークベンチです。実装、検証、UI 作業、調査、メモリ、運用エビデンスを一つのデスクトップ指向ワークスペースにまとめます。

## 最新スクリーンショット

現在の Agent Studio ワークスペースから取得した画面です。

![Baiyuxi Agent Studio workspace](./docs/assets/readme/agent-studio-home.png)

![Agent Studio review showcase](./docs/assets/readme/agent-studio-review-showcase.png)

## 主な機能

- 明示的な mention、キュー、呼び出し記録、callback surface によるマルチ Agent ルーティング
- CLI / モデル provider、MCP、ワークスペース、ターミナル、プレビュー、サービス管理の統合
- SSE 対応のストリーミング、リトライ、identity encoding、usage 正規化
- スレッド単位のメモリ、recall metrics、trajectory 検証、検索評価
- trace、step summary、Prometheus metrics、token / cost、readiness、degraded health の可観測性
- quality gate、merge gate、release provenance、side-effect approval による Human-in-the-loop 運用

## アーキテクチャ

```mermaid
flowchart LR
  U["Operator / project thread"] --> W["Agent Studio workspace"]
  W --> R["Agent router"]
  R --> E["Ethan: implementation"]
  R --> O["Owen: validation"]
  R --> A["Andy: interface"]
  R --> N["Nora: research"]
  W --> M["Memory and recall"]
  W --> T["Telemetry and usage"]
  W --> G["Review and merge gates"]
```

## クイックスタート

必要環境は Node.js 20 以降、pnpm 9.x、Git です。

```bash
pnpm install
pnpm dev
```

Web のみを起動する場合：

```bash
pnpm --filter @agent-studio/web run dev
```

詳しいセットアップ、デスクトップパッケージ、provider 設定、トラブルシューティングは [SETUP.md](./SETUP.md) を参照してください。

## リポジトリ構成

```text
packages/api/          Fastify API、agent runtime、workflow routes、memory、telemetry
packages/web/          Next.js UI、ワークスペースパネル、インタラクション状態
packages/shared/       共有 schema、型、registry、コマンド解析
packages/mcp-server/   MCP runtime surfaces
desktop/               デスクトップシェルと service manager
agent-studio-skills/   Agent skills、review gates、workflow playbooks
docs/                  SOP、feature specs、設計資料、public lessons
scripts/               起動、検証、同期、メンテナンス用スクリプト
```

## セキュリティとライセンス

認証や runtime を変更する前に [SECURITY.md](./SECURITY.md) を確認してください。秘密鍵、Cookie、プライベート URL、raw log はリポジトリに保存しないでください。

このプロジェクトは MIT License で配布されています。詳細は [LICENSE](./LICENSE) と [TRADEMARKS.md](./TRADEMARKS.md) を参照してください。
