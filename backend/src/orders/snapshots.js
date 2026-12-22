// Shared private/business snapshots. Callers enforce ownership and hold the
// order/restaurant locks until all three reads are complete.
export async function orderSnapshots(client,rows,{merchant=false}={}){
 if(!rows.length)return[];const ids=rows.map(row=>row.id);
 const {rows:items}=await client.query('SELECT order_id,item_id,name,image_url,quantity,unit_price_minor,line_total_minor FROM student_order_items WHERE order_id=ANY($1::uuid[]) ORDER BY item_id',[ids]);
 const {rows:history}=await client.query('SELECT order_id,actor_id,status,previous_status,reason,order_version,recorded_at FROM student_order_status_history WHERE order_id=ANY($1::uuid[]) ORDER BY order_version',[ids]);
 return rows.map(row=>({source:'backend',schemaVersion:1,...(merchant?{id:row.id}:{studentId:row.student_id,quoteId:row.quote_id,operationKey:row.operation_key}),reference:row.public_reference,version:row.version,
  restaurantId:row.restaurant_id,restaurantName:row.restaurant_name,campusId:row.campus_id,dropoff:{id:row.dropoff_id,name:row.dropoff_name},delivery:{recipientName:row.recipient_name,contactPhone:row.contact_phone,handoffInstructions:row.handoff_instructions},
  items:items.filter(item=>item.order_id===row.id).map(item=>({itemId:item.item_id,name:item.name,image:item.image_url,quantity:Number(item.quantity),unitPriceMinor:item.unit_price_minor,lineTotalMinor:Number(item.line_total_minor)})),
  subtotalMinor:Number(row.subtotal_minor),deliveryFeeMinor:row.fee_minor,totalMinor:Number(row.total_minor),currency:'ETB',status:row.status,paymentMethod:row.payment_method,paymentCollected:false,createdAt:row.created_at.toISOString(),
  statusHistory:history.filter(item=>item.order_id===row.id).map(item=>({status:item.status,previousStatus:item.previous_status,reason:item.reason,version:item.order_version,at:item.recorded_at.toISOString()}))}));
}
