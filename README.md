# 大学講義ノート庫

公開ページ: https://nine9-japan.github.io/university-notes-pages/
管理ページ: https://nine9-japan.github.io/university-notes-pages/admin.html

2026-12-24から、ノートの公開情報は Cloudflare Workers + D1 で管理します。GitHub Pages は画面のみを配信し、PDF は従来どおり Google Drive に保存します。ノート追加・編集ごとの GitHub push は不要です。

## ノートを追加する

1. Google Drive に PDF を置き、一般公開するPDFのみ「リンクを知っている全員・閲覧者」に設定します。
2. 管理ページで専用管理用トークンを入力し、接続します。
3. タイトル、科目、DriveファイルIDなどを入力して下書きを作成します。
4. 内容と公開範囲を確認して「公開する」を押します。公開一覧は次回読み込みから反映され、Discord通知はWorkerが送信します。

既存の73件は同じID・同じ内容で移行済みです。非公開・削除はノート庫の掲載を止めるだけで、元のDriveファイルの公開権限は変わりません。通知失敗時は管理画面でDiscordの受信を確認したうえで再試行してください。

## API・開発

公開API: https://university-notes-pages-api-20261224.teikyo-notifier.workers.dev/api/notes
管理APIは Bearer 認証必須。トークンとWebhookは秘密情報としてWorker Secretsで管理し、リポジトリやブラウザの保存領域には置かないでください。

Worker、D1マイグレーション、検証コード、管理API仕様は [d1-staging ブランチ](https://github.com/nine9-japan/university-notes-pages/tree/d1-staging) の [DEVELOPMENT-D1.md](https://github.com/nine9-japan/university-notes-pages/blob/d1-staging/DEVELOPMENT-D1.md) を参照してください。開発版の初期スナップショットは移行時のバックアップであり、現在の公開データではありません。実運用の旧 notes.json と push 通知ワークフローは廃止しました。旧方式の自動投稿処理は新管理APIへ変更してください。
