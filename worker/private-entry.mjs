import { DurableObject } from "cloudflare:workers";
import { QuotaStore } from "./quota.mjs";
import { privateWorker } from "./private-api.mjs";
import assets from "./generated-private-assets.mjs";

export class DailyQuota extends DurableObject {
  constructor(ctx,env){super(ctx,env);this.store=new QuotaStore(ctx.storage)}
  fetch(req){return this.store.fetch(req)}
}
export default privateWorker(assets);
