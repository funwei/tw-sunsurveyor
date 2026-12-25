// One SQLite-backed Durable Object per installation. The UTC window matches
// the provider's daily free-tier reset. All four counters are changed atomically.
const buckets = Object.freeze({
  cwa: { site: 200, account: 45 },
  brief: { site: 40, account: 10 },
  tdx: { site: 30, account: 12 }
});
const overall = { site: 220, account: 50 };

export function utcQuotaRetryAfter(now=Date.now()){return String(Math.max(1,Math.ceil((Math.floor(now/86400000)*86400000+86400000-now)/1000)))}

export class QuotaStore {
  constructor(storage) {
    this.storage = storage;
    this.sql = storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS daily_quota (day TEXT NOT NULL, bucket TEXT NOT NULL, scope TEXT NOT NULL, n INTEGER NOT NULL CHECK(n>=0), PRIMARY KEY(day,bucket,scope))");
  }
  reserve(account, bucket, now = Date.now()) {
    if (!/^[a-f0-9]{64}$/.test(account) || !Object.hasOwn(buckets,bucket) || !Number.isFinite(now))
      return false;
    const day = new Date(now).toISOString().slice(0,10);
    const limits = [
      ["all","site",overall.site], ["all",account,overall.account],
      [bucket,"site",buckets[bucket].site], [bucket,account,buckets[bucket].account]
    ];
    return this.storage.transactionSync(() => {
      // Do not let a clock regression restore a quota window already removed.
      const latest = this.sql.exec("SELECT max(day) AS day FROM daily_quota").toArray()[0]?.day;
      if (latest && latest > day) return false;
      this.sql.exec("DELETE FROM daily_quota WHERE day < ?",day);
      for (const [kind,scope,limit] of limits) {
        const n = this.sql.exec("SELECT n FROM daily_quota WHERE day=? AND bucket=? AND scope=?",day,kind,scope).toArray()[0]?.n ?? 0;
        if (!Number.isSafeInteger(n) || n < 0 || n >= limit) return false;
      }
      for (const [kind,scope] of limits)
        this.sql.exec("INSERT INTO daily_quota(day,bucket,scope,n) VALUES(?,?,?,1) ON CONFLICT(day,bucket,scope) DO UPDATE SET n=n+1",day,kind,scope);
      return true;
    });
  }
  async fetch(req) {
    // Only called through the private Durable Object binding; no public route.
    if (req.method !== "POST" || new URL(req.url).pathname !== "/reserve") return new Response(null,{status:404});
    try {
      const data = await req.json();
      if (!data || typeof data.account !== "string" || typeof data.bucket !== "string") return new Response(null,{status:400});
      return new Response(null,{status:this.reserve(data.account,data.bucket)?204:429});
    } catch {
      return new Response(null,{status:503});
    }
  }
}

export async function reservePrivateQuota(env, account, bucket) {
  // Never replace the global gate with a local counter or IP fallback.
  try {
    const stub = env.QUOTA.get(env.QUOTA.idFromName("site-quota-v1"));
    const reply = await stub.fetch("https://quota.internal/reserve",{
      method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({account,bucket})
    });
    return reply.status === 204 ? 200 : reply.status === 429 ? 429 : 503;
  } catch { return 503; }
}
