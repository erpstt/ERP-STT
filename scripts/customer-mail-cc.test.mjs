import test from'node:test';import assert from'node:assert/strict';import{customerMailRecipients}from'../dist/modules/notifications/customer-mail-recipients.js';import{deliverStatement}from'../dist/modules/notifications/customer-statement.js';import{deliverCustomerEmail}from'../dist/modules/notifications/customer-personal-email.js';
test('collections CC keeps all customer addresses, deduplicates case-insensitively and honors empty snapshot',()=>{
 assert.deepEqual(customerMailRecipients('one@example.com;two@example.com',{cc_recipients:'collector@example.com'}),{to:['one@example.com','two@example.com'],cc:['collector@example.com'],total:3});assert.deepEqual(customerMailRecipients('one@example.com',{cc_recipients:'ONE@example.com'}).cc,[]);assert.deepEqual(customerMailRecipients('one@example.com',{cc_recipients:null,cobros_correo:'old@example.com'}).cc,[]);assert.throws(()=>customerMailRecipients('one@example.com',{cc_recipients:'bad\nBcc:evil@example.com'}));
});
test('statement and personal emails send collections CC and require acceptance of every address',async()=>{
 const payload={empresa_nombre:'Empresa demo',cliente_nombre:'Cliente demo',fecha_corte:'2026-12-10',saldo_total:10,rows:[],summary:{subledger:10,advances:0,netBalance:10},moneda:'USD',cc_recipients:'collections@example.com',sent_subject:'Mensaje personalizado',sent_body:'Mensaje para el cliente'};
 const job={id:'00000000-0000-4000-8000-000000000001',destinatario:'client@example.com',payload,asunto_template:'Estado de cuenta',cuerpo_template:'<p>Mensaje del estado de cuenta.</p>',files:[]};
 for(const deliver of [(send,finish)=>deliverStatement(job,send,finish,async()=>({fileName:'state.pdf',base64:'JVBERi0='})),(send,finish)=>deliverCustomerEmail(job,send,finish)]){
  let status;await deliver(async message=>{assert.equal(message.to,'client@example.com');assert.equal(message.cc,'collections@example.com');return{accepted:['client@example.com','collections@example.com'],messageId:'<cc-test@example.com>'};},async value=>status=value);assert.equal(status,'ENVIADO');
  await deliver(async()=>({accepted:['client@example.com'],messageId:'<partial@example.com>'}),async value=>status=value);assert.equal(status,'INCIERTO');
 }
});
