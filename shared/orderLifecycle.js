export const ORDER_ACTIONS=Object.freeze({accept:{from:'Pending',to:'Accepted',label:'Accept order'},decline:{from:'Pending',to:'Declined',label:'Decline order'},ready:{from:'Accepted',to:'Ready',label:'Mark ready'},deliver:{from:'Ready',to:'Delivered',label:'Confirm delivery'}});
export const ORDER_STATUSES=Object.freeze(['Pending','Accepted','Ready','Delivered','Declined','Cancelled']);
export const declineReason=value=>typeof value==='string'?value.trim():'';
export const validDeclineReason=value=>typeof value==='string'&&declineReason(value).length>0&&[...declineReason(value)].length<=500&&![...value].some(c=>c.codePointAt(0)<32||c.codePointAt(0)===127);
export function validOrderHistory(order){
  if(!Number.isInteger(order?.version)||order.version<1||order.version>4||!ORDER_STATUSES.includes(order.status)||!Array.isArray(order.statusHistory)||order.statusHistory.length!==order.version)return false;
  return order.statusHistory.every((row,index,all)=>row?.version===index+1&&Number.isFinite(Date.parse(row.at))&&typeof row.reason==='string'&&(index===0?row.status==='Pending'&&row.previousStatus===null&&row.reason===''&&row.at===order.createdAt:row.previousStatus===all[index-1].status&&(row.previousStatus==='Pending'&&row.status==='Cancelled'||Object.values(ORDER_ACTIONS).some(action=>action.from===row.previousStatus&&action.to===row.status))&&(row.status==='Declined'?validDeclineReason(row.reason):row.reason==='')))&&order.statusHistory.at(-1).status===order.status;
}
