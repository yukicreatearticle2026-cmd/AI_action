# Slack から動かす個人用 AI チーム（Ubuntu 試作版）

Codex、Claude Code、Antigravity CLI（Gemini）を別々のコンテナに入れます。4台目の bridge が Slack Socket Mode、SQLite による依頼・履歴管理、委任、GitHub への公開を担当します。通信には専用の Unix ソケットを使用します。ホストへのポート公開や Docker ソケット共有はありません。

**できること**　本人のメンションへの個別回答、Codex が必要と判断したときの一段階の並列委任と再統合、テキストファイルの分析、コード案・資料原稿の作成、承認後の Markdown 公開。1件ずつ処理し、同じスレッドで直近4件・最大5500文字の完了履歴を共有します。過去の添付内容は必要に応じて再指定します。

**範囲**　専用ディレクトリ内のテキストが対象です。ホストのソース変更、任意コマンド、Git push、本番反映、Office形式の生成は提供しません。Web調査の可否はCLIの機能・権限に依存します。Slackスレッドを超えた記憶や作業の自動再開はありません。AIの結果は未検証の提案として扱ってください。

**公開先は [yukicreatearticle2026-cmd/AI_action](https://github.com/yukicreatearticle2026-cmd/AI_action) の main に固定されています。** フォークした場合もこの設定は変わりません。Slack で依頼に `!save` を付け、本人がボタンで承認すると、回答全文が一般公開されます。通常の質問は GitHub に送信しません。SQLite は bridge に内蔵されています。ホストへのデータベースのインストールは不要です。

## 1. コンテナ準備

Ubuntu で Docker Engine と Docker Compose v2.24 以上を使います。[ZIP](https://github.com/yukicreatearticle2026-cmd/AI_action/archive/refs/heads/main.zip) を展開するか、Git があれば以下で取得します。端末でこの README のあるディレクトリに移動してください。十分な空きディスクを確保してください。配布版にトークンや認証情報は含まれません。

~~~bash
git clone https://github.com/yukicreatearticle2026-cmd/AI_action.git
cd AI_action
~~~

~~~bash
docker compose version
df -h .
bash team build
docker compose ps
~~~

上記は4イメージを作り、AIの3サービスのみを起動します。ビルドはインターネット接続が必要です。Dockerfile は npm の Codex 0.180.0、Claude Code 2.1.358 を使用し、Antigravity は Google 公式インストーラーでその時点の版を導入します。更新後はCLIのヘルプと利用条件を再確認してください。

## 2. 月額契約で本人がログイン

各社のプラン画面で追加利用、自動購入、有料の超過枠を無効にします。Google では Use AI Credits も確認します。API キーや他人のアカウントを使わず、以下を1行ずつ実行します。表示されたURLを自分のブラウザで開き、必要なコードは該当CLIにのみ入力します。

~~~bash
bash team login codex
bash team login claude
bash team login gemini
~~~

- Codex は対象の ChatGPT 契約でデバイスコード認証を利用します。必要に応じて ChatGPT のセキュリティ設定で有効にしてください。対象外の場合はここで止め、プランの対象範囲を確認します。
- Claude は Claude Pro のアカウントで公式 CLI に直接ログインしてください。最初の設定が必要な場合は `docker compose exec claude claude` を実行します。本人の個人利用を想定しています。契約の共有・他者向けの提供は想定していません。利用規約上の可否は各契約で確認してください。
- Google は個人の Google AI Pro を選択します。ログイン後、`agy models` の一覧にある利用可能な Gemini のモデルIDを設定します。設定すると gemini コンテナが作り直されます。

~~~bash
read -rp 'GeminiのモデルIDを入力 > ' model
bash team model "$model"
bash team status
~~~

認証の永続化は次の順に確認します。作業中には実行しないでください。`check` は各社に短い問い合わせを1回行い、利用枠を消費します。課金APIへ切り替える処理はありません。認証失敗時はAPIキーを追加せずにログインを確認してください。

~~~bash
docker compose up -d --force-recreate codex claude gemini
bash team status
bash team check
bash team ask codex 'ClaudeとGeminiにそれぞれ独立に確認を依頼し、境界値テスト案を統合してください。 !file=sample.txt'
~~~

この段階では Slack は不要です。端末での ask は単発で、Slack のスレッド履歴や保存ボタンを使いません。CLIの実行に失敗したらログイン、利用枠、CLIのバージョン、モデルの利用権限を確認します。Google側では次のコマンドも確認してください。キーリングの準備に失敗する場合はログを確認し、ホストのキーリングを丸ごとマウントしないでください。

~~~bash
docker compose logs --tail 30 gemini
docker compose exec gemini agy login --status
docker compose exec gemini agy models
~~~

## 3. GitHub と Slack の接続

Slack の回答を GitHub に保存する場合は、GitHub の [Fine-grained personal access tokens](https://github.com/settings/personal-access-tokens) から有効期限付きのトークンを作成してください。対象は所有者 yukicreatearticle2026-cmd の AI_action のみを選び、Repository permissions の Contents を Read and write にします。Metadata は Read-only のままにします。main に直接追加できる権限が必要です。ブランチ保護により拒否された場合は公開を中止します。

下記で作成する `slack.env` の `GITHUB_TOKEN=` の右側に設定します。空欄でも通常の Slack への返信は使えます。トークンは bridge コンテナにだけ渡します。Ubuntu での運用には個別設定が必要です。設定変更後は `bash team slack` を再実行してください。

1. https://api.slack.com/apps で Create New App → From a manifest を選択。apps/ 内のJSONを1ファイルずつ使い、独立した3個のアプリを作ります。Slack公式の既存AIアプリとは別物です。
2. 各アプリに connections:write 付きの App-Level Token（xapp）を発行します。ワークスペースへインストールし、OAuth & Permissions から Bot User OAuth Token（xoxb）を取得します。Botの権限は app_mentions:read と chat:write です。Codexだけボタン操作も受信します。
3. 本人だけの非公開チャンネルに3つのBotを招待します。ブラウザ版で https://app.slack.com/client/T…/C… の T… がワークスペースID、C… がチャンネルIDです。本人のプロフィールからメンバーID（U…など）をコピーします。
4. 次のコマンドで slack.env を用意し、IDと対応するトークンをすべて入力します。トークンはチャットに送信しないでください。

~~~bash
cp -n slack.env.example slack.env
chmod 600 slack.env
nano slack.env
bash team slack
docker compose --profile slack logs --tail 30 bridge
~~~

3件の connected を確認します。Botへの直接メッセージやメンションのない投稿は処理しません。Slackの候補から先頭にBotを1つ選択します。スレッドへの追加指示にもメンションを付けてください。

~~~text
@Codex Claudeに仕様の抜け、Geminiにテスト観点を聞き、テスト計画書にまとめてください。 !file=sample.txt !save
@Claude 境界値の漏れを指摘してください。 !file=sample.txt
@Gemini この仕様で決めるべき端数処理の論点を挙げてください。 !file=sample.txt
~~~

- !file=名前 で input/ 直下の UTF-8 ファイル1つを本文に添付します。英数字から始まる半角英数字、ピリオド、ハイフン、下線を使い、32,000バイト以内とします。コンテナ内UID 1000で読めるファイルに限ります。委任すると同じ依頼・資料・履歴が他社AIにも渡ります。秘密情報は置かないでください。
- `!save` を付けた場合だけ、Codex が公開確認を表示します。本人が同じスレッドで10分以内に「GitHubで公開する」を押すと、承認した回答全文を `artifacts/<UUID>.md` として main に新規コミットし、Slack にリンクを返します。重複クリックや期限切れのボタンでは送信しません。既存ファイルの更新や削除は行いません。通信失敗時は表示されたパスを確認し、二重の投稿を避けてください。
- Slack の依頼文、入力ファイル、内部の会話履歴を別途 GitHub にアップロードする処理はありません。ただし、回答に引用された情報も全文公開されます。承認前に、分割された返信も含めて内容を確認してください。公開した情報は Git 履歴や第三者によるコピーに残る可能性があります。

## 4. 起動・停止とデータの扱い

Docker 自体が Ubuntu 起動時に起動すれば、稼働中だったサービスは unless-stopped によって再起動します。手動停止は `bash team stop`、Slackを含む再開は `bash team slack` です。PC停止中のメンションをさかのぼって取得しません。

### SQLite に記録する内容

bridge の専用 Docker ボリューム `db` に SQLite ファイルを置きます。ワークスペース・チャンネル・本人の ID の組み合わせごとにファイルが分かれます。AI 用コンテナからはこのボリュームを参照できません。bridge は1台だけ起動してください。

| テーブル | 用途 | 保持するデータ |
|---|---|---|
| jobs | 依頼管理、再配信の重複防止、次回の会話に利用 | Slack イベントID、スレッド、担当、依頼文、処理状態、最終回答 |
| publications | 承認待ち、判断の記録、二重投稿防止 | 公開候補の本文、期限、判断者と日時、状態、公開先URL |

- 再起動後も、完了したスレッド内の直近4件・最大5500文字を次の依頼に使用します。DBにはそれより古い依頼も残ります。対象はこのBotが受けたメンションと最終回答です。Slack全体や、委任の途中の応答は収集しません。
- 未着手の依頼は再開します。処理中だった依頼は `interrupted` と記録し、自動的に再実行しません。添付資料の実体はDBに保存せず、処理時点の input/ を参照します。
- 公開ボタンの期限は発行時から10分です。再起動後も残り時間内なら使用できます。拒否・期限切れ・処理済みのボタンは使えません。旧版の同名ボリュームにある会話履歴を再利用できます。旧版のローカル保存承認は公開に転用しません。
- 公開処理中に停止した場合や結果が未確認の場合、次回起動時に GitHub の同じパスを読み、回答と一致すれば公開済みに更新します。自動再投稿はしません。`unconfirmed` は GitHub で確認が必要です。
- GitHub に送るのは承認された回答本文と公開用のファイル名・コミット情報です。DB自体はアップロードしません。ローカルのDBには会話と公開候補が平文で残り、自動削除されません。`docker compose down -v` はデータと認証のボリュームも削除するため、通常の停止には `bash team stop` を使ってください。

実行中の bridge で、依頼の状態別件数と直近20件の公開申請の状態、判断者、判断日時、公開URLを確認できます。

~~~bash
bash team activity
~~~

認証は各AIの名前付きボリュームに保存します。Google のキーリングは同じ専用ボリューム内の自動解除用ファイルを使います。ボリュームにアクセスできる人には認証情報を読める可能性があります。Docker管理者を限定し、端末のディスク暗号化を推奨します。端末やDockerボリュームを他の人に共有しないでください。ボリュームを削除すると保存した認証を失います。

## 検証範囲と参考資料

Compose の構文、実ファイルを使ったSQLiteの再起動テスト、模擬テストでのメンション、委任、承認、公開処理を確認しました。実際の各社ログイン、コンテナ間の実通信、Googleのキーリング永続化、Slackとの往復、Ubuntuからの実トークンを使ったGitHubへの成果物投稿は未検証です。動作確認には無害なサンプルだけを使ってください。

開発者用のオフラインテストは Node.js 22.13 以上で `node --test tests/team.test.mjs` と `node tests/flow.mjs`。利用時にホストへの Node.js 導入は必要ありません。

- [Codex の認証](https://developers.openai.com/codex/auth/) と [非対話実行](https://developers.openai.com/codex/noninteractive/)
- [Claude Code の認証条件](https://code.claude.com/docs/en/legal-and-compliance) と [非対話実行](https://code.claude.com/docs/en/headless)
- [Antigravity の認証](https://antigravity.google/docs/install/) と [利用枠](https://antigravity.google/docs/plans/) と [非対話実行](https://antigravity.google/docs/cli/headless/)
- [Slack Socket Mode](https://docs.slack.dev/apis/events-api/using-socket-mode/)
