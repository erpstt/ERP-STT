import {bindSupportText} from './support-i18n.js?v=20261228-support-i18n';
const defaults={sla_green:90,sla_yellow:80,closure_green:100,closure_yellow:80,reopen_red:2,overdue_red:3,aging_red:2,csat_green:null,csat_yellow:null};
export function createQualityTargets(){
 const details=document.createElement('details');details.className='quality-targets';
 const summary=document.createElement('summary');bindSupportText(summary,'Ajustar metas y semáforos del informe');details.append(summary);
 const help=document.createElement('p');help.className='hint';bindSupportText(help,'Los umbrales se conservan en cada informe. El verde de los indicadores por cantidad es cero casos; el amarillo abarca desde un caso hasta el umbral rojo. Sin muestra se presenta en gris. CSAT queda informativo mientras sus dos metas estén vacías.');details.append(help);
 const fields=[['sla_green','Primera respuesta y resolución: verde desde (%)',100],['sla_yellow','Primera respuesta y resolución: amarillo desde (%)',100],['closure_green','Tasa de cierre: verde desde (%)',1000],['closure_yellow','Tasa de cierre: amarillo desde (%)',1000],['reopen_red','Reaperturas: rojo desde (casos)',100],['overdue_red','Vencidos acumulados: rojo desde (casos)',100],['aging_red','Pendientes de más de 10 días: rojo desde (casos)',100],['csat_green','CSAT: verde desde (%) · opcional',100],['csat_yellow','CSAT: amarillo desde (%) · opcional',100]];
 const grid=document.createElement('div');grid.className='grid two';details.append(grid);
 for(const[key,labelText,max]of fields){const label=document.createElement('label');const caption=document.createElement('span');bindSupportText(caption,labelText);label.append(caption);const input=document.createElement('input');input.type='number';input.id='qualityTarget_'+key;input.min=key.endsWith('_red')?'2':'0';input.max=String(max);input.step=key.endsWith('_red')?'1':'0.1';input.required=!key.startsWith('csat_');label.append(input);grid.append(label);}
 document.getElementById('qualitySave').before(details);
 return{
  load(targets){const values={...defaults,...targets};for(const[key]of fields)document.getElementById('qualityTarget_'+key).value=values[key]??'';},
  read(){const result={};for(const[key]of fields){const el=document.getElementById('qualityTarget_'+key);if(!el.checkValidity()){details.open=true;el.reportValidity();throw Error('Revise las metas del informe.');}result[key]=el.value===''?null:Number(el.value);}
   if(result.sla_yellow>=result.sla_green||result.closure_yellow>=result.closure_green||(result.csat_green===null)!==(result.csat_yellow===null)||(result.csat_green!==null&&result.csat_yellow>=result.csat_green))throw Error('El umbral amarillo debe ser menor que la meta verde. Para dejar CSAT informativo, vacíe sus dos metas.');return result;
  }
 };
}
