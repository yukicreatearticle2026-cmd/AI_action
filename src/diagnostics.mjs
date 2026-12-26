// Only these codes can cross the worker boundary or be persisted as diagnostics.
export const causes=Object.freeze({
  AUTH:'認証エラー', QUOTA:'利用制限', MODEL:'モデル設定エラー', SIZE:'入力上限超過',
  TIMEOUT:'応答時間超過', OFFLINE:'ワーカー接続失敗', BUSY:'別の依頼を処理中',
  NETWORK:'外部接続失敗', START:'CLI起動失敗', CLI:'CLI実行失敗',
  FORMAT:'応答形式エラー', EMPTY:'回答なし', OUTPUT_LIMIT:'出力上限超過',
  UNKNOWN:'原因を特定できません'
});

export function safeCode(value){
  return typeof value==='string' && Object.hasOwn(causes,value)?value:'UNKNOWN';
}

export function classify(text){
  if(/\b(rate_limit_error|quota_exceeded|usage_limit_reached|resource_exhausted|too many requests|rate limit exceeded)\b/i.test(text))return 'QUOTA';
  if(/\b(authentication_error|unauthenticated|invalid_grant|invalid_api_key|not logged in|token_expired|authentication failed)\b/i.test(text))return 'AUTH';
  if(/\b(model_not_found|invalid_model)\b/i.test(text))return 'MODEL';
  if(/\b(ENOTFOUND|EAI_AGAIN|ECONNRESET|ECONNREFUSED|ETIMEDOUT|network is unreachable)\b/i.test(text))return 'NETWORK';
  return null;
}
