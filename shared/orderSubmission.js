export const publicOrderReference=value=>typeof value==='string'&&/^KE-[0-9a-f]{32}$/.test(value);
const text=value=>typeof value==='string'?value.trim():'';
const control=value=>[...value].some(c=>c.codePointAt(0)<32||c.codePointAt(0)===127);
export function validateOrderDelivery(values){
  const delivery={recipientName:text(values?.recipientName),contactPhone:text(values?.contactPhone),handoffInstructions:text(values?.handoffInstructions)},errors={};
  if(!delivery.recipientName||[...delivery.recipientName].length>120||control(delivery.recipientName))errors.recipientName='Enter a recipient name, up to 120 characters.';
  const digits=delivery.contactPhone.replace(/\D/g,'');
  if(!/^\+?[\d ()-]+$/.test(delivery.contactPhone)||digits.length<7||digits.length>15||delivery.contactPhone.length>40)errors.contactPhone='Enter a contact phone with 7–15 digits; spaces, +, brackets and hyphens are allowed.';
  if([...delivery.handoffInstructions].length>500||[...delivery.handoffInstructions].some(c=>c.codePointAt(0)<32&&!['\n','\r','\t'].includes(c)||c.codePointAt(0)===127))errors.handoffInstructions='Keep handoff instructions within 500 characters of plain text.';
  return{delivery,errors};
}
