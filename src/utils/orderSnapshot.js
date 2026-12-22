import { restaurantUuid } from './restaurantProfileClient.js';
import { findCampus } from './studentBrowsing.js';
import { validateOrderDelivery,publicOrderReference } from '../../shared/orderSubmission.js';
import { validOrderHistory } from '../../shared/orderLifecycle.js';
const money=value=>Number.isSafeInteger(value)&&value>=0;
const text=(value,max=500)=>typeof value==='string'&&value.trim().length>0&&[...value].length<=max;
export function validOrderSnapshot(r){
 if(!r||r.source!=='backend'||r.schemaVersion!==1||!publicOrderReference(r.reference)||!restaurantUuid(r.restaurantId)||!text(r.restaurantName)||!findCampus(r.campusId)||!restaurantUuid(r.dropoff?.id)||!text(r.dropoff.name)||Object.keys(validateOrderDelivery(r.delivery).errors).length
  ||r.paymentMethod!=='cash-on-delivery'||r.paymentCollected!==false||r.currency!=='ETB'||!Number.isFinite(Date.parse(r.createdAt))||!validOrderHistory(r)
  ||!Array.isArray(r.items)||!r.items.length||r.items.length>50||new Set(r.items.map(row=>row?.itemId)).size!==r.items.length||!money(r.subtotalMinor)||!money(r.deliveryFeeMinor)||r.deliveryFeeMinor>=10000||!money(r.totalMinor))return false;
 let sum=0n;for(const row of r.items){if(!restaurantUuid(row?.itemId)||!text(row.name)||typeof row.image!=='string'||row.image.length>2048||!Number.isSafeInteger(row.quantity)||row.quantity<1||!money(row.unitPriceMinor)||!money(row.lineTotalMinor)||BigInt(row.quantity)*BigInt(row.unitPriceMinor)!==BigInt(row.lineTotalMinor))return false;sum+=BigInt(row.lineTotalMinor);}
 return sum===BigInt(r.subtotalMinor)&&sum+BigInt(r.deliveryFeeMinor)===BigInt(r.totalMinor);
}
export const immutableOrderSnapshot=order=>JSON.stringify(Object.fromEntries(Object.entries(order).filter(([key])=>!['status','version','statusHistory'].includes(key)).sort(([a],[b])=>a.localeCompare(b))));
