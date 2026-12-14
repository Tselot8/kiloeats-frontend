export async function recordAccessAudit(client, { actorId = null, actorKind = 'admin', restaurantId, userId = null, action, reason = '', previousStatus = null, status, version }) {
  await client.query(`INSERT INTO public.restaurant_access_audit(actor_user_id,actor_kind,restaurant_id,target_user_id,action,reason,previous_status,status,target_version)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [actorId,actorKind,restaurantId,userId,action,reason,previousStatus,status,version]);
}
