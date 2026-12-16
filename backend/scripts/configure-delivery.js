import process from 'node:process';
import { createInterface } from 'node:readline/promises';
import { runDatabaseCommand } from './cli.js';
import { configureDelivery } from '../src/delivery/configure.js';
try{
  if(process.argv.length!==2||!process.stdin.isTTY||!process.stdout.isTTY)throw new Error('Use an interactive local terminal without arguments.');
  const reader=createInterface({input:process.stdin,output:process.stdout}),input={};
  try{
    input.action=(await reader.question('Action (list, create-dropoff, update-dropoff, create-fee, update-fee): ')).trim();
    if(!['list','create-dropoff','update-dropoff','create-fee','update-fee'].includes(input.action))throw new Error('Invalid action.');
    if(input.action!=='list'){
      if(input.action.startsWith('update')){input.id=(await reader.question('Configuration/drop-off UUID: ')).trim();input.version=Number(await reader.question('Current version: '));}
      if(input.action.endsWith('dropoff')){input.campusId=(await reader.question('Configured campus ID: ')).trim();input.name=await reader.question('Drop-off label (no personal information): ');}
      else{input.restaurantId=(await reader.question('Approved restaurant UUID: ')).trim();input.dropoffId=(await reader.question('Active drop-off UUID: ')).trim();const fee=(await reader.question('Explicit assessed fee in ETB MINOR units (0 to 9999): ')).trim();if(!/^\d+$/.test(fee))throw new Error('Enter an explicit integer fee, including zero only deliberately.');input.feeMinor=Number(fee);input.assessmentConfirmed=await reader.question('Type DISTANCE ASSESSED to confirm an operational assessment, not an automatic formula: ')==='DISTANCE ASSESSED';}
      const active=await reader.question('Active? (yes/no): ');if(!['yes','no'].includes(active))throw new Error('Invalid active state.');input.active=active==='yes';
    }
    if(await reader.question('Type CONFIGURE LOCAL DELIVERY to confirm the dedicated local database: ')!=='CONFIGURE LOCAL DELIVERY')throw new Error('Cancelled.');
  }finally{reader.close();}
  await runDatabaseCommand(async(client,config)=>{
    // runDatabaseCommand already rejects production/nonlocal/unrelated targets.
    if(input.action==='list'){
      console.table((await client.query('SELECT id,campus_id,name,is_active,version FROM campus_dropoffs ORDER BY campus_id,name')).rows);
      console.table((await client.query('SELECT id,restaurant_id,dropoff_id,fee_minor,is_active,version FROM restaurant_delivery_configs ORDER BY id')).rows);
    }else{const result=await configureDelivery(client,config,input);console.log(`Local delivery configuration saved: ${result.id}, version ${result.version}. No order was created.`);}
  });
}catch{console.error('Delivery configuration cancelled or invalid. Use the documented dedicated local development database and explicit values.');process.exitCode=1;}
