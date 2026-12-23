// Positive synthetic control for existing login/session tests. New M01 suites
// separately exercise the actual SQL and failure/timeout/capacity contracts.
import assert from'node:assert/strict';
export function createLoginCredentialControlFixture(){
 const reservations=new Map();
 return(path,input)=>{
  if(!['/rest/v1/rpc/security_reserve_login_credential_attempt','/rest/v1/rpc/security_finish_login_credential_attempt'].includes(path))return undefined;
  assert.match(input?.p_request_id??'',/^[0-9a-f-]{36}$/);const id=input.p_request_id;
  if(path.includes('/security_reserve_')){
   assert.match(input.p_pair_digest,/^[0-9a-f]{64}$/);assert.ok(input.p_ip_digest===null||/^[0-9a-f]{64}$/.test(input.p_ip_digest));const identity=JSON.stringify([input.p_pair_digest,input.p_ip_digest]),before=reservations.get(id);
   if(before){assert.equal(before.identity,identity);assert.equal(before.status,'PENDING');}else{assert.ok(reservations.size<1000);reservations.set(id,{identity,status:'PENDING'});}return{version:1,requestId:id,status:'reserved'};
  }
  assert.equal(typeof input.p_success,'boolean');const before=reservations.get(id);assert.ok(before,'A completion requires its prior synthetic reservation');const status=input.p_success?'SUCCEEDED':'FAILED';assert.ok(before.status==='PENDING'||before.status===status);before.status=status;return{version:1,requestId:id,status:'accepted'};
 };
}
