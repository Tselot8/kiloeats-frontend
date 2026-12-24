import { ApiError } from '../auth/errors.js';
import { uuid } from '../auth/validation.js';
import { publicOrderReference } from '../../../shared/orderSubmission.js';
export function parseOrderPage(query,{reference=false}={}){
 if(Object.keys(query).some(key=>!['limit','before'].includes(key))||query.limit!==undefined&&(typeof query.limit!=='string'||!/^([1-9]|1[0-9]|20)$/.test(query.limit))||query.before!==undefined&&!(reference?publicOrderReference(query.before):uuid(query.before)))throw new ApiError(400,'INVALID_PAGE','Use a limit from 1 to 20 and a valid before cursor.');
 return{limit:query.limit===undefined?10:Number(query.limit),before:query.before===undefined?null:reference?query.before:query.before.toLowerCase()};
}
