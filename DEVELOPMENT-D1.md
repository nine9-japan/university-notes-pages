# 大学ノート庫 動的公開・開発版

**2026-12-24 / 本番未反映。** 基準リポジトリ: `nine9-japan/university-notes-pages`、commit `54d4e48702530add4fd967b4e542fa8e6665e414`。初期スナップショット73件（以前の72件から1件増加）。GitHub Pages、Drive、Discord本番設定、Cloudflareアカウントには変更していない。

## 構成
- GitHub Pages: 現在のページ、URL、CSS、検索・学年/学期/科目フィルター、5件表示とページ送り、関連ノート、Drive PDFプレビュー、既存詳細URLを維持。
- Workers: `GET /api/notes`（公開中のみ、配列形式）、`GET /api/notes/:id`。認証済み管理APIとは分離。データは再読込時に取得する。API障害時は古い静的JSONに戻さず、再試行を表示する。
- D1: ノートIDとDriveファイルIDは一意。公開状態、版番号、通知の状態を保持。公開時、DB更新と通知イベント生成はSQLトリガーで同一トランザクション。公開と通知送信は分離し、送信失敗で公開を巻き戻さない。通知履歴は1ノート1件、移行済みノートを通知しない。送信結果不明の再送は重複し得るため管理者がDiscordを確認してから。送信中の異常終了は自動再送せず保留。
- PDF: 元のDrive ID（resourceKey含む）のまま。新規PDFは従来どおりDriveへ置き、意図的にリンク共有したことを確認して公開する。DBの非公開/削除ではDrive共有権限は変わらない。過去の公開URLを知る人が見られる場合があるため、PDF自体を非公開にする場合はDriveでも共有を解除する必要がある。
- 管理画面: `admin.html`。管理用トークンを入力して一覧・下書き作成・編集・公開/非公開・削除・通知再試行。トークンはJSのメモリのみ（保存・URL埋め込みなし）。API用トークンはWorker Secret、Discord WebhookもSecretにする。Driveのアップロード自動化、OAuth、MCP接続自体は本開発版の対象外（外部AIは下記APIを呼ぶ）。

## ローカル再現（Node.js 24推奨）
```sh
npm ci
npm test
# 画面のローカル確認をするときだけ：
# .dev.vars.example を .dev.vars にコピーし、32文字以上の専用ランダム ADMIN_TOKEN に置換。
npm run migrate:local
npm run seed:local
npm run dev
# 別の端末で
npm run preview
```
http://127.0.0.1:8000/university-notes-pages/ と admin.html。検証中はDiscord Webhookを設定しない。`wrangler.jsonc`はローカル専用のダミーDB ID、workers_dev:false。すべての操作は --local のみ。テストは実際のworkerd+D1ローカルとSQLiteおよびDOMテスト。GUI起動が環境制限でできなかった場合、npm test はGUIなしでも実行できる。

## 管理API
全管理操作: `Authorization: Bearer <ADMIN_TOKEN>`。JSONにはContent-Type application/json。GETは一覧と単体（公開/下書き/非公開）。ブラウザの管理操作は指定Originのみ、外部AIからのサーバー間リクエストはBearer認証必須。
- `POST /api/admin/notes`: 例 `{"driveFileId":"既存DriveファイルID","title":"題名","subject":"科目","grade":"1年","semester":"後期","classSession":"第1回","classDate":"2026-12-24","keyTerms":["語句"]}`。必ず下書き。IDは任意（省略時UUID）、重複ID/Drive IDは409。既に公開済みなら再投稿せず一覧を確認。
- `PATCH /api/admin/notes/:id`: `{"expectedVersion":1,"note":{"title":"修正タイトル"}}`。競合時409。ID、DriveファイルID、createdAtは不変（Drive差し替えは別ノートとして扱う）。
- `POST /api/admin/notes/:id/publish`: `{"expectedTitle":"題名","expectedVersion":1,"confirmPublish":true,"confirmDrivePublic":true}`。ユーザー確認が取れたときだけ実行し、公開用PDFであることを別途確認する。
- `POST /api/admin/notes/:id/unpublish`: expectedTitle、expectedVersion、confirmUnpublish:true。
- `DELETE /api/admin/notes/:id`: expectedTitle、expectedVersion、confirmDelete:true。論理削除でDriveはそのまま、削除IDの再利用を防止。
- `POST /api/admin/notes/:id/notify`: expectedTitle、expectedVersion、confirmRetry:true。送信済み・送信中・移行済みは拒否。失敗の再送前はDiscordで受信有無を確認すること。

## 本番切替計画（承認があるまで実行しない）
1. 現行mainの最新notes.jsonを再取得。新規追加分も含めたバックアップを作り、ID/Drive IDの重複と73件以降の差分を確認。切替中の旧方式からの新規投稿は短時間停止する。既存のSites版はこの変更の対象外。
2. Cloudflareの無料枠、残りDB数/既存Workers使用数を確認。独立したD1とWorkerを作成する準備。管理トークン・Discord Webhookを新規Worker Secretへ登録。既存SecretをGitやフロントエンドにコピーしない。ローカル設定ファイルをそのまま本番に使わない。
3. 初回D1マイグレーションと公開済みデータの移行。公開済みノートは通知対象外。DBが正しく公開73件＋最新差分を返し、IDと内容が一致すること、非公開漏れがないことを確認する。既存のPDFリンクは共有範囲を変えず維持。
4. 承認後のみ、Workerの公開API URLをcatalog-config.jsに設定し、Pagesを1回更新。同時に旧Push通知ワークフローを無効化し、旧notes.jsonを公開ルートから除去する（検証済みバックアップは別に保存）。旧ファイルはGit履歴には残る。旧投稿処理/AIプラグインは管理API利用に切替。新規ノートごとのpushは不要。
5. 実環境の一覧・検索・詳細・管理画面・APIを再検証し、ユーザーが承認した1件で通知とPDF閲覧をテストする。DBや実行ログを確認。問題があれば旧ページ＋旧データへ戻すが、新規DB投稿を照合して失わない。切替前の通知ワークフローは重複配信を避けるまで停止。
   
注意: 管理画面を本番で同一のGitHub Pagesオリジンに置く場合、そのオリジン上の他サイトも信頼できることを確認する。必要なら独立した管理用オリジンでホストする。外部AIに管理トークンを登録する場合、秘密情報として扱い、会話・ソース・公開ページに含めない。

## 検証結果
- 73件を既存項目含め完全一致で照合。重複移行しても件数不変。
- D1実行時、公開トリガーによる変更行数の増加を1行固定で誤判定していた問題を検出・修正。
- 10テスト: 移行、API認証・CORS、下書きの非公開、重複防止、公開、バージョン競合、編集・非公開・削除、通知失敗/再試行/同時公開、実workerd+D1、DOMの一覧・詳細・管理操作。
- Discord実送信なし。Driveの共有権限・PDF配信の実環境確認なし。クラウドブラウザがローカルプレビューに接続できなかったため、画面の操作はDOMテストのみ。目視・スマホ実機の確認は本番切替前に実施。
