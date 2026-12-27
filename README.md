# Slack から動かす個人用 AI チーム（Ubuntu 試作版）

> **ご利用の前に**
>
> - 個人が作った非公式のツールです。OpenAI、Anthropic、Google、Slack、GitHub とは無関係で、各社の承認や提携はありません。
> - AI の API キーは使いませんが、各 AI サービスを使える契約またはアカウントが必要です。Slack と GitHub の連携には、それぞれのトークンも必要です。
> - 利用者が自分のアカウントで各社の公式 CLI にログインして使います。この使い方が認められるかは、各社の最新の規約で利用者自身が確認してください。
> - `!save` と `!app` の保存先は作者のアカウントに固定されているため、作者以外は使えません。
> - 実環境での動作は未検証です。詳しくは「検証範囲と参考資料」を参照してください。
> - ライセンスは [MIT](LICENSE) で、無保証です。各社の CLI には、それぞれの利用条件が適用されます。

Codex、Claude Code、Antigravity CLI（Gemini）を別々のコンテナに入れます。4台目の bridge が Slack Socket Mode、SQLite による依頼・履歴管理、委任、GitHub への公開を担当します。通信には専用の Unix ソケットを使用します。ホストへのポート公開や Docker ソケット共有はありません。

**できること**　本人のメンションへの個別回答、Codex が必要と判断したときの並列委任と再統合、テキストファイルの分析、コード案・資料原稿の作成、承認後の Markdown 公開。1件ずつ処理し、full の担当には同じスレッドで直近4件・最大5500文字の完了履歴を渡します。過去の添付内容は必要に応じて再指定します。

**範囲**　専用ディレクトリ内のテキストが対象です。ホストのソース変更、任意コマンド、Git push、本番反映、Office形式の生成は提供しません。Web調査の可否はCLIの機能・権限に依存します。通常の会話でのSlackスレッドを超えた記憶や作業の自動再開はありません。AIの結果は未検証の提案として扱ってください。

**非公開アプリには `!app` を使います。`!save` の公開先は [yukicreatearticle2026-cmd/AI_action](https://github.com/yukicreatearticle2026-cmd/AI_action) の main に固定されています。** フォークした場合もこの設定は変わりません。Slack で依頼に `!save` を付け、本人がボタンで承認すると、回答全文が一般公開されます。通常の質問は GitHub に送信しません。SQLite は bridge に内蔵されています。ホストへのデータベースのインストールは不要です。

## 得意分野で担当を選ぶ

最初に bridge が SQLite を開くと、[初期設定](src/profiles.json)から3つのAIに計11件の得意分野を登録します。初期値は運用上の仮説です。Codex は依頼のたびに有効な候補と登録内容を読み、自分で回答するか、Claude・Gemini の片方または両方に委任するかを決めます。登録にない作業も選べます。委任するときは担当、作業分類、選んだ理由を伝え、回答を最後に統合します。委任先が失敗した場合も、Codex が得られた情報で回答を続けます。

| AI | 初期の候補 | 入力モード |
|---|---|---|
| Codex | 要件整理、実装案、レビュー、統合 | full |
| Claude | 仕様検討、実装案の比較、レビュー、技術文書 | full |
| Gemini | 文書の下書き、要約、比較表 | brief |

- full では依頼、スレッドの関連履歴、指定された資料を渡します。
- brief では委任先に Codex が作った短い依頼だけを渡します。過去の会話やファイル本文を自動で加えません。直接メンションではその投稿だけを使います。上限は1500文字です。`!file=` 指定やコードブロックは受け付けません。Codex が要約に含めた情報は伝わるため、秘密情報は入力しないでください。
- 今回だけ担当を指定するときは「@lead-bot 今回はClaudeに案内文の校正を依頼して」のように伝えます。継続設定は変わりません。特定のAIに直接メンションした場合は、そのAIだけが回答します。

### 既存環境を更新する

処理中の依頼が終わってから、クローンしたディレクトリで実行します。名前付きボリュームは保持されます。

~~~bash
git pull --ff-only origin main
bash team build
bash team skills list
~~~

Slack が設定済みの場合は `bash team slack` も実行し、常駐する bridge を更新してください。Docker Compose で起動する前に下記の設定コマンドだけを使う場合は、`docker compose --profile slack build bridge` で bridge をビルドできます。

**設定の適用先**　slack.env に TEAM_ID、CHANNEL_ID、OWNER_ID を設定してから得意分野を編集すると、端末と Slack で同じ DB を使えます。3項目とも未設定のときは端末で試すための local.db を使います。local.db の編集内容や履歴は Slack の DB に自動移行しません。初期登録後に profiles.json を変更しても、本人の変更や削除は上書きされません。

### Slack でチームに依頼する

Slack での Bot 名は役割で付けています。

| Slack の Bot | 使用する AI | 設定ファイル |
|---|---|---|
| @lead-bot | Codex（リーダー） | apps/codex.json |
| @review-bot | Claude | apps/claude.json |
| @draft-bot | Gemini | apps/gemini.json |

以前の名前で Slack アプリを作成済みの場合は、各アプリの設定画面でアプリ名と Bot の表示名を変更してください。

チャンネルに3つのBotを招待し、最初の @lead-bot だけを Slack の候補から選びます。

~~~text
@lead-bot Claudeにログインのテスト案を、Geminiに短い利用者案内を依頼し、統合してください。
~~~

Codex が同じスレッドで各担当をメンションします。bridge は指示の投稿成功後に担当を起動します。Claude と Gemini は自分の名前で Codex に返信し、Codex が依頼者をメンションして報告します。Bot の投稿を起動イベントとして再処理しません。Slack 投稿に失敗すると依頼を中止します。各担当の回答がスレッドに表示されるため、チャンネルの参加者を確認してください。

- 重要な不足があれば Codex は回答済みの担当にもう1巡だけ追加依頼できます。端末での依頼は従来どおり1巡です。
- 作業中に同じスレッドで本人が送った短い @lead-bot の追記を、次の統合前に読み込みます（先頭10件まで、各1500文字以内）。半角 ! を含む投稿や長文以降、最後の統合開始後の投稿は別依頼として順番に処理します。実行中の処理は止まりません。
- GitHub の公開承認は従来どおり最終回答だけが対象です。

### Slack で確認・登録する

対象チャンネルで本人が @lead-bot にメンションします。下の例は1投稿ずつ送ります。設定操作は AI に送らず bridge が処理します。

~~~text
@lead-bot !skills
@lead-bot !skills set gemini glossary 利用者向けの用語集を作成する
@lead-bot !skills remove gemini glossary
~~~

`set` は登録と上書き、`remove` は削除です。申請内容を確認し、同じスレッドで10分以内に「変更を承認」を押すと次の依頼から適用されます。取消・期限切れなら設定は変わりません。GitHub の公開承認とは独立しています。分類IDは半角英小文字で始め、英小文字・数字・ハイフン・下線で40文字以内、説明は1行200文字以内です。

### 端末で管理する

端末からの変更は即時反映されます。必要な行だけを選んでください。

~~~bash
bash team skills list
bash team skills set claude review '例外処理と境界条件のレビュー'
bash team skills preference gemini '短い資料作成や用語整理を優先'
bash team skills mode gemini brief
bash team skills disable gemini
bash team skills enable gemini
bash team skills remove claude review
~~~

モードは full または brief。リーダーの Codex は停止・モード変更の対象外です。停止中のAIには直接依頼も委任も送信しません。コンテナ自体は維持し、`bash team check` は3社に疎通確認を送ります。進行中の作業は取り消しません。

### 作業実績を見る

~~~bash
bash team skills runs
bash team skills stats
~~~

`runs` は直近20回の実行、`stats` は AI・モデル・分類別の集計です。成功した実行は `bash team skills rate 12 accepted` のように、12を該当の run_id に置き換えて評価できます。評価は accepted（採用）、revised（修正して採用）、rejected（不採用）です。GitHub 公開とは独立し、実績だけで担当を自動固定しません。

### 進捗とエラー原因を確認する

`bash team ask` は依頼の分析、各担当の回答作成、Codex の統合が始まったときと、完了または失敗したときに、進捗を標準エラー出力に表示します。最終回答は標準出力に出ます。Slack では同じスレッドの進捗メッセージを更新し、最終回答は別に投稿します。短時間に届いた更新はまとめます。生成中の回答本文は配信しません。

`bash team skills runs` の `error_code` 列で、失敗した AI 呼び出しの原因を確認できます。初回起動時に既存の SQLite に列を追加します。更新前の履歴と成功した実行ではこの列は空です。途中で端末から強制終了した場合、未完了の処理は記録されないことがあります。

| コード | 確認すること |
|---|---|
| AUTH / QUOTA / MODEL | ログイン状態、利用枠、モデル設定 |
| OFFLINE / BUSY | 担当コンテナの稼働状況、他の依頼の処理状況 |
| NETWORK / TIMEOUT | 外部への通信、応答時間 |
| SIZE / OUTPUT_LIMIT | 入力または出力の長さ |
| START / CLI | CLI の起動または実行の失敗 |
| FORMAT / EMPTY | 応答の形式または空の回答 |
| UNKNOWN | 原因を識別できなかったエラー |

診断用には定義済みのコードだけを記録します。認証情報を含む可能性がある CLI の標準エラー出力は保存・転送しません。

モデル名を取得できない場合は unknown、識別可能な利用制限は quota、時間切れは timeout、その他の失敗は error として記録します。実行失敗は品質評価に含めません。端末の単発依頼には親の Slack イベントIDがありません。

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
- Google は自分のアカウントでログインします。Starter Quota でも利用可能なモデルがあればその範囲で試せます。ログイン後、`agy models` の一覧にある利用可能な Gemini のモデルIDを設定します。設定すると gemini コンテナが作り直されます。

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
bash team ask codex '得意分野を参考に、テスト観点と利用者向けの案内文をまとめてください。 !file=sample.txt'
~~~

この段階では Slack は不要です。端末での ask は単発で、Slack のスレッド履歴や保存ボタンを使いません。CLIの実行に失敗したらログイン、利用枠、CLIのバージョン、モデルの利用権限を確認します。Google側では次のコマンドも確認してください。キーリングの準備に失敗する場合はログを確認し、ホストのキーリングを丸ごとマウントしないでください。

~~~bash
docker compose logs --tail 30 gemini
docker compose exec gemini agy login --status
docker compose exec gemini agy models
~~~

## 3. GitHub と Slack の接続

### アプリごとに非公開リポジトリを作成する

Slack で本人が @lead-bot に次のように依頼します。1投稿ずつ送り、承認後にコミットのリンクが届いてから次に進んでください。

~~~text
@lead-bot !app todo-list ブラウザで動くタスク管理アプリを作成。ローカル保存と使い方を含めてください。
@lead-bot !app todo-list 完了したタスクを非表示にする機能を追加してください。
@lead-bot !app pomodoro 25分の作業タイマーを作ってください。
~~~

1. 最初の依頼でファイル一式を生成し、Slack の同じスレッドで内容とリポジトリ名を提示します。プレビューはチャンネルの参加者に見えます。秘密情報や危険なコードがないか確認してください。自動検査は一部の機密ファイル名と既知のトークン形式だけが対象です。
2. 本人が10分以内に承認すると、GitHub API で yukicreatearticle2026-cmd 配下に同名の非公開リポジトリを自動初期化し、main に全ファイルを1コミットで保存します。取消・期限切れなら GitHub に送信しません。
3. 同じ名前を指定すると SQLite にある前回保存済みのコードを使って改修し、再承認後に同じリポジトリを更新します。別名なら別のリポジトリです。名前は小文字英数字で始まる半角小文字英数字・ハイフン・下線の80文字以内です。AI_action とアカウント名は使えません。
4. このツールが作った記録のない同名リポジトリ、ID変更、公開化、外部コミット、既存ファイルの削除は拒否します。強制プッシュはしません。通信失敗時は空の初期化済みリポジトリや反映済みコミットが残ることがあります。自動再送はしません。GitHub の履歴を確認してください。SQLite のボリュームを削除したり、Slack の接続先を変えると対応関係を引き継げません。

**専用トークンの設定**

- GitHub の [新規リポジトリの設定](https://github.com/settings/repositories) で既定ブランチが main であることを確認します。
- [Fine-grained personal access tokens](https://github.com/settings/personal-access-tokens) で有効期限の短い専用トークンを作成。Resource owner は yukicreatearticle2026-cmd。将来作成するリポジトリも対象にするため All repositories を選び、Repository permissions の Administration と Contents を Read and write、Metadata を Read-only にします。既存の全リポジトリにも管理権限が及ぶ強いトークンです。許容できない場合は未設定のままにしてください。
- Ubuntu の slack.env に GITHUB_APP_TOKEN= の行を追加し、値をローカルで入力します。既存の GITHUB_TOKEN は公開用のまま分離します。チャットへの貼り付けや Git への登録は禁止です。通常の AI 相談にはどちらのトークンも不要です。

~~~bash
cd ~/bots/AI_action
git pull --ff-only origin main
chmod 600 slack.env
nano slack.env
docker compose --profile slack build bridge
docker compose --profile slack up -d --no-deps --force-recreate bridge
docker compose --profile slack logs --tail 20 bridge
~~~

対象は小規模なテキスト形式のアプリです。初回は依頼文に仕様を含めてください。通常の会話履歴やホストの作業ディレクトリを一括転送しません。全体で JSON 約14,000文字を目安に30ファイル・48,000バイトまで、README.md とソースが必要です。生成コードは自動実行もデプロイもしません。隠しファイルや GitHub Actions は対象外です。!save と !app は併用できません。

### 回答を公開する場合のみ（!save）

Slack の回答を GitHub に保存する場合は、GitHub の [Fine-grained personal access tokens](https://github.com/settings/personal-access-tokens) から有効期限付きのトークンを作成してください。対象は所有者 yukicreatearticle2026-cmd の AI_action のみを選び、Repository permissions の Contents を Read and write にします。Metadata は Read-only のままにします。main に直接追加できる権限が必要です。ブランチ保護により拒否された場合は公開を中止します。

下記で作成する `slack.env` の `GITHUB_TOKEN=` の右側に設定します。空欄でも通常の Slack への返信は使えます。トークンは bridge コンテナにだけ渡します。Ubuntu での運用には個別設定が必要です。設定変更後は `bash team slack` を再実行してください。

### Slack App の設定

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
@lead-bot 得意分野を参考に担当を選び、仕様をレビューして利用者向けに説明してください。 !file=sample.txt !save
@review-bot 境界値の漏れを指摘してください。 !file=sample.txt
@draft-bot 「単価は0以上の整数、数量は1〜99個」を利用者向けの案内文にしてください。
~~~

- !file=名前 で input/ 直下の UTF-8 ファイル1つを本文に添付します。英数字から始まる半角英数字、ピリオド、ハイフン、下線を使い、32,000バイト以内とします。コンテナ内UID 1000で読めるファイルに限ります。full の担当者に委任すると同じ依頼・資料・履歴が他社AIにも渡ります。秘密情報は置かないでください。
- `!save` を付けた場合だけ、Codex が公開確認を表示します。本人が同じスレッドで10分以内に「GitHubで公開する」を押すと、承認した回答全文を `artifacts/<UUID>.md` として main に新規コミットし、Slack にリンクを返します。重複クリックや期限切れのボタンでは送信しません。既存ファイルの更新や削除は行いません。通信失敗時は表示されたパスを確認し、二重の投稿を避けてください。
- Slack の依頼文、入力ファイル、内部の会話履歴を別途 GitHub にアップロードする処理はありません。ただし、回答に引用された情報も全文公開されます。承認前に、分割された返信も含めて内容を確認してください。公開した情報は Git 履歴や第三者によるコピーに残る可能性があります。

## 4. 起動・停止とデータの扱い

Docker 自体が Ubuntu 起動時に起動すれば、稼働中だったサービスは unless-stopped によって再起動します。手動停止は `bash team stop`、Slackを含む再開は `bash team slack` です。PC停止中のメンションをさかのぼって取得しません。

### SQLite に記録する内容

bridge の専用 Docker ボリューム `db` に SQLite ファイルを置きます。ワークスペース・チャンネル・本人の ID の組み合わせごとにファイルが分かれます。AI 用コンテナからはこのボリュームを参照できません。bridge は1台だけ起動してください。

| テーブル | 用途 | 保持するデータ |
|---|---|---|
| jobs | 依頼管理、再配信の重複防止、次回の会話に利用 | Slack イベントID、スレッド、担当、依頼文、処理状態、最終回答 |
| agent_profiles | 利用可否と情報の渡し方 | 有効状態、入力モード、運用上の希望 |
| agent_skills | 担当選定の参考 | AI別の分類、説明、登録元 |
| agent_runs | 作業実績 | 分類、選定理由、モデル、実行結果、エラーコード、任意の品質評価 |
| skill_requests | Slack の設定変更承認 | 申請内容、期限、状態、承認者、日時 |
| app_repos / app_requests | 非公開アプリの保存と承認 | リポジトリID、コミット、生成コード、承認状態、期限、URL |
| publications | 承認待ち、判断の記録、二重投稿防止 | 公開候補の本文、期限、判断者と日時、状態、公開先URL |

- 再起動後も、完了したスレッド内の直近4件・最大5500文字を full の次の依頼に使用します。DBにはそれより古い依頼も残ります。委任時の指示と各担当の回答は exchanges に保存します。チャンネル全体の履歴は取得しません。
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

開発者用のオフラインテストは Node.js 22.13 以上で `node --test tests/*.test.mjs` と `node tests/flow.mjs`。利用時にホストへの Node.js 導入は必要ありません。

- [Codex の認証](https://developers.openai.com/codex/auth/) と [非対話実行](https://developers.openai.com/codex/noninteractive/)
- [Claude Code の認証条件](https://code.claude.com/docs/en/legal-and-compliance) と [非対話実行](https://code.claude.com/docs/en/headless)
- [Antigravity の認証](https://antigravity.google/docs/install/) と [利用枠](https://antigravity.google/docs/plans/) と [非対話実行](https://antigravity.google/docs/cli/headless/)
- [Slack Socket Mode](https://docs.slack.dev/apis/events-api/using-socket-mode/)
