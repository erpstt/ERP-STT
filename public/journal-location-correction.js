import {bankContext,watchBankContext}from'./bank-ui.js?v=20261105-banking-functional';

export async function installJournalLocationCorrection(journalId){
 const root=document.querySelector('.actions');if(!root)return;
 const endpoint='/api/accounting/journal-view/'+encodeURIComponent(journalId)+'/location-correction';
 const api=async(method='GET',body)=>{
  const token=localStorage.getItem('nexo_token')||sessionStorage.getItem('nexo_token')||'',device=localStorage.getItem('nexo_device_token')||sessionStorage.getItem('nexo_device_token')||'';
  const r=await fetch(endpoint,{method,headers:{Authorization:'Bearer '+token,'X-Device-Token':device,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const result=await r.json();if(!r.ok)throw Error(result.error?.message||'No fue posible consultar la corrección de ubicación.');return result;
 };
 const initialContext=bankContext();let options;try{options=await api();}catch{return;}
 if(bankContext()!==initialContext||options?.available!==true||!options.lines?.length)return;
 const button=document.createElement('button');button.type='button';button.id='correctJournalLocation';button.textContent='Corregir ubicación';root.append(button);
 const dialog=document.createElement('dialog');dialog.className='journal-location-dialog';dialog.setAttribute('aria-labelledby','journalLocationTitle');
 dialog.innerHTML='<header><small>CORRECCIÓN ADMINISTRATIVA</small><h2 id="journalLocationTitle">Corregir ubicación de una partida</h2></header><div class="journal-location-body"><p>Actualice la ubicación de una partida de costo o gasto. El pago, sus importes y el cierre contable se conservan.</p><label>Partida<select id="journalLocationLine"></select></label><p id="journalLocationCurrent" class="journal-location-current"></p><label>Ubicación nueva<select id="journalLocationTarget"><option value="">Seleccione una ubicación</option></select></label><label>Motivo de la corrección<textarea id="journalLocationReason" rows="3" minlength="20" maxlength="1000" placeholder="Explique por qué corresponde asignar esta ubicación."></textarea></label><label class="journal-location-ack"><input id="journalLocationAck" type="checkbox"><span>Confirmo que revisé la partida y la ubicación. El cambio quedará registrado en la auditoría.</span></label><p id="journalLocationStatus" role="status"></p><section id="journalLocationHistory" hidden><h3>Correcciones registradas</h3><ul></ul></section></div><footer><button id="cancelJournalLocation" type="button">Cerrar</button><button id="saveJournalLocation" type="button" class="primary" disabled>Guardar corrección</button></footer>';
 document.body.append(dialog);
 const field=id=>dialog.querySelector('#'+id),line=field('journalLocationLine'),target=field('journalLocationTarget'),reason=field('journalLocationReason'),ack=field('journalLocationAck'),save=field('saveJournalLocation'),cancel=field('cancelJournalLocation'),status=field('journalLocationStatus');
 let context=initialContext,busy=false,stale=false;
 const selected=()=>options.lines.find(row=>String(row.id)===line.value);
 const sync=()=>{const row=selected();save.disabled=busy||stale||context!==bankContext()||!row||!target.value||Number(target.value)===row.locationId||reason.value.trim().length<20||!ack.checked;};
 const describe=()=>{const row=selected();field('journalLocationCurrent').textContent=row?('Ubicación actual: '+(row.locationName||'Sin ubicación')+(row.note?' · '+row.note:'')):'';ack.checked=false;sync();};
 const render=(keepLine='')=>{
  line.replaceChildren(...options.lines.map(row=>new Option(row.accountNumber+' · '+row.accountName+' · partida #'+row.id,String(row.id))));if(options.lines.some(row=>String(row.id)===keepLine))line.value=keepLine;
  target.replaceChildren(new Option('Seleccione una ubicación',''),...options.locations.map(row=>new Option(row.name,String(row.id))));
  const history=field('journalLocationHistory'),list=history.querySelector('ul');list.replaceChildren();for(const row of(options.history||[])){const item=document.createElement('li');item.textContent='Partida #'+row.lineId+' · '+row.locationName+' · '+row.reason;list.append(item);}history.hidden=!list.children.length;describe();
 };
 button.onclick=async()=>{
  if(busy)return;button.disabled=true;context=bankContext();stale=false;
  try{const latest=await api();if(context!==bankContext())return;if(latest?.available!==true||!latest.lines?.length)throw Error('La corrección ya no está disponible para este asiento.');options=latest;render();reason.value='';status.textContent='';dialog.showModal();line.focus();}catch(error){const note=document.getElementById('error');if(note&&context===bankContext())note.textContent=error.message;}finally{button.disabled=false;sync();}
 };
 for(const input of[target,reason,ack])input.addEventListener('input',sync);line.onchange=describe;target.onchange=()=>{ack.checked=false;sync();};
 cancel.onclick=()=>{if(!busy)dialog.close();};dialog.oncancel=event=>{if(busy)event.preventDefault();};
 watchBankContext(()=>{stale=true;button.hidden=true;save.disabled=true;if(dialog.open)dialog.close();});
 save.onclick=async()=>{
  sync();if(save.disabled)return;const row=selected(),locationId=Number(target.value),snapshot=context;busy=true;sync();cancel.disabled=true;line.disabled=true;target.disabled=true;reason.disabled=true;ack.disabled=true;status.className='';status.textContent='Guardando la corrección…';
  let persisted=false;
  try{
   const result=await api('POST',{lineId:row.id,locationId,revision:row.revision,reason:reason.value.trim(),acknowledged:true});
   if(result?.success!==true||Number(result.journalId)!==Number(journalId)||Number(result.lineId)!==row.id||Number(result.locationId)!==locationId)throw Error('No fue posible confirmar el resultado. Actualice el asiento antes de volver a intentarlo.');
   persisted=true;if(snapshot!==bankContext())return;options=await api();if(snapshot!==bankContext())return;render(String(row.id));reason.value='';
   status.className='success';status.textContent='Ubicación actualizada. Los importes, el pago y el cierre se conservaron.';
  }catch(error){if(snapshot!==bankContext())return;stale=true;status.className='error';status.textContent=persisted?'La ubicación se guardó, pero no se pudo actualizar la vista. Cierre y vuelva a abrir el asiento.':error.message;}
  finally{busy=false;cancel.disabled=false;line.disabled=false;target.disabled=false;reason.disabled=false;ack.disabled=false;sync();}
 };
}
