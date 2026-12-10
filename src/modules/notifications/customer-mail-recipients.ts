import {parseCustomerEmailRecipients} from '../../../public/customer-email-recipients.js';

/** Keep customer To addresses and the company-scoped collections CC separate. */
export function customerMailRecipients(to:unknown,payload:Record<string,unknown>={}){
 const recipients=parseCustomerEmailRecipients(to);if(!recipients.length)throw Error('El cliente no tiene un correo válido.');
 const selected=Object.hasOwn(payload,'cc_recipients')?payload.cc_recipients:payload.cobros_correo;
 const customerAddresses=new Set(recipients.map(address=>address.toLowerCase()));
 const cc=parseCustomerEmailRecipients(selected??'').filter(address=>!customerAddresses.has(address.toLowerCase()));
 return{to:recipients,cc,total:recipients.length+cc.length};
}
