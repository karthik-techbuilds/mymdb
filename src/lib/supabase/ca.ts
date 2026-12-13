// Supabase's root CA certificate, used to verify TLS on direct database connections (the
// agent's checkpointer). It's public, not a secret. Download it from the Supabase
// dashboard: Project Settings -> Database -> SSL Configuration -> Download certificate,
// and paste the whole PEM block between the backticks. SUPABASE_DB_CA (env) overrides it.
export const SUPABASE_CA = ``;
