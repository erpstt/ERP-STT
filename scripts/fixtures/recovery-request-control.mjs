// Pure synthetic transport for existing recovery-flow fixtures; no product flags.
import assert from'node:assert/strict';
export function recoveryRequestControlReply(url,init={}){
 if(url.pathname!=='/rest/v1/rpc/security_admit_password_recovery_request')return undefined;
 assert.equal(init.method,'POST');const body=JSON.parse(init.body);assert.deepEqual(Object.keys(body),['p_key_digest']);assert.match(body.p_key_digest,/^[a-f0-9]{64}$/);
 return{version:1,keyDigest:body.p_key_digest,status:'admitted'};
}
