PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS agent_profiles (
  agent TEXT PRIMARY KEY CHECK (agent IN ('codex','claude','gemini')),
  enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
  input_mode TEXT NOT NULL CHECK (input_mode IN ('full','brief')),
  preference TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS agent_skills (
  agent TEXT NOT NULL REFERENCES agent_profiles(agent),
  task_type TEXT NOT NULL,
  strength TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('hypothesis','owner','trial')),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (agent, task_type)
);

-- 1件の親依頼から複数の作業に分けられる。実行結果と品質評価を分離。
CREATE TABLE IF NOT EXISTS agent_runs (
  run_id INTEGER PRIMARY KEY,
  job_id TEXT REFERENCES jobs(id),
  agent TEXT NOT NULL REFERENCES agent_profiles(agent),
  model TEXT NOT NULL,
  task_type TEXT NOT NULL,
  reason TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('success','quota','timeout','error')),
  error_code TEXT,
  feedback TEXT CHECK (feedback IN ('accepted','revised','rejected')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (feedback IS NULL OR outcome='success')
);

CREATE INDEX IF NOT EXISTS agent_runs_by_task
  ON agent_runs(agent,task_type,model,run_id DESC);

-- 得意分野の未登録は「禁止」を意味しない。実行権限は別途 bridge が検証する。
CREATE VIEW IF NOT EXISTS agent_candidates AS
SELECT p.agent, p.input_mode, p.preference, s.task_type, s.strength, s.source
FROM agent_profiles p LEFT JOIN agent_skills s ON s.agent=p.agent
WHERE p.enabled=1;

-- モデル変更前の実績を混ぜない。利用枠切れ・通信障害は品質集計から除外する。
CREATE VIEW IF NOT EXISTS agent_results AS
SELECT agent, model, task_type, COUNT(*) AS attempts,
       SUM(outcome='success') AS completed, SUM(outcome='quota') AS quota_events,
       COUNT(feedback) AS reviewed,
       SUM(CASE WHEN feedback='accepted' THEN 1 ELSE 0 END) AS accepted
FROM agent_runs GROUP BY agent,model,task_type;

-- Slack settings requests are separate from GitHub publication approvals.
CREATE TABLE IF NOT EXISTS skill_requests (
  token TEXT PRIMARY KEY, thread TEXT NOT NULL, command TEXT NOT NULL,
  expiry INTEGER NOT NULL, status TEXT NOT NULL, actor TEXT, decided INTEGER
);
