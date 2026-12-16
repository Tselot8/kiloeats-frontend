import { assertMutableDatabase,assertConnectedDatabase } from '../config.js';
import { migrationStatus,DatabaseSetupError } from '../migrations.js';
import { ApiError } from '../auth/errors.js';
import { uuid } from '../auth/validation.js';
const bad=()=>new ApiError(400,'INVALID_DELIVERY_CONFIG','Use valid IDs, explicit active state, version and assessed fee in integer minor units (0 to 9999).');
export function parseDeliveryConfig(input){
  if(!input||!['create-dropoff','update-dropoff','create-fee','update-fee'].includes(input.action)||typeof input.active!=='boolean')throw bad();
  const dropoff=input.action.endsWith('dropoff'),update=input.action.startsWith('update');
  const keys=['action','active',...(dropoff?['campusId','name']:['restaurantId','dropoffId','feeMinor','assessmentConfirmed']),...(update?['id','version']:[])];
  if(Object.keys(input).some(key=>!keys.includes(key))||update&&(!uuid(input.id)||!Number.isInteger(input.version)||input.version<1||input.version>=2147483647))throw bad();
  if(dropoff?(typeof input.campusId!=='string'||typeof input.name!=='string'||[...input.name.trim()].length<1||[...input.name.trim()].length>120||[...input.name].some(char=>char.codePointAt(0)<32||char.codePointAt(0)===127)):
    (!uuid(input.restaurantId)||!uuid(input.dropoffId)||!Number.isInteger(input.feeMinor)||input.feeMinor<0||input.feeMinor>=10000||input.assessmentConfirmed!==true))throw bad();
  return {...input,...(dropoff?{name:input.name.trim()}:{})};
}
export async function configureDelivery(client,config,input){
  assertMutableDatabase(config);if(!['development','test'].includes(config.mode))throw new DatabaseSetupError('Delivery configuration is local development/test only.');
  await assertConnectedDatabase(client,config);if(!(await migrationStatus(client)).current)throw new DatabaseSetupError('Apply migrations before configuring delivery.');
  const data=parseDeliveryConfig(input),dropoff=data.action.endsWith('dropoff'),update=data.action.startsWith('update');
  await client.query('BEGIN');try{
    let result;
    if(dropoff){
      if(!(await client.query('SELECT id FROM campuses WHERE id=$1 FOR SHARE',[data.campusId])).rowCount)throw bad();
      result=update?await client.query('UPDATE campus_dropoffs SET name=$3,is_active=$4 WHERE id=$1 AND version=$2 AND campus_id=$5 RETURNING id,version',[data.id,data.version,data.name,data.active,data.campusId])
        :await client.query('INSERT INTO campus_dropoffs(campus_id,name,is_active) VALUES ($1,$2,$3) RETURNING id,version',[data.campusId,data.name,data.active]);
    }else{
      const {rows:[restaurant]}=await client.query("SELECT id FROM restaurants WHERE id=$1 AND approval_status='approved' FOR SHARE",[data.restaurantId]);
      const {rows:[destination]}=await client.query('SELECT campus_id FROM campus_dropoffs WHERE id=$1 AND is_active FOR SHARE',[data.dropoffId]);
      if(!restaurant||!destination||!(await client.query('SELECT restaurant_id FROM restaurant_campuses WHERE restaurant_id=$1 AND campus_id=$2 FOR SHARE',[data.restaurantId,destination.campus_id])).rowCount)throw bad();
      result=update?await client.query('UPDATE restaurant_delivery_configs SET fee_minor=$3,is_active=$4 WHERE id=$1 AND version=$2 AND restaurant_id=$5 AND dropoff_id=$6 RETURNING id,version',[data.id,data.version,data.feeMinor,data.active,data.restaurantId,data.dropoffId])
        :await client.query('INSERT INTO restaurant_delivery_configs(restaurant_id,dropoff_id,campus_id,fee_minor,is_active) VALUES ($1,$2,$3,$4,$5) RETURNING id,version',[data.restaurantId,data.dropoffId,destination.campus_id,data.feeMinor,data.active]);
    }
    if(!result.rowCount)throw new ApiError(409,'DELIVERY_CONFIG_CONFLICT','Configuration changed, is missing, or belongs to another campus/restaurant. Read it before editing.');
    await client.query('COMMIT');return result.rows[0];
  }catch(error){await client.query('ROLLBACK');if(error.code==='23505')throw new ApiError(409,'DELIVERY_CONFIG_EXISTS','This campus/name or restaurant/destination already exists. Use an explicit versioned update.');throw error;}
}
