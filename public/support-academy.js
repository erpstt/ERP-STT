import {bindSupportText} from './support-i18n.js?v=20261228-support-i18n';
const contextKeys=['nexo_token','nexo_role','nexo_company','nexo_device_token'];
const context=()=>JSON.stringify(contextKeys.map(key=>localStorage.getItem(key)||sessionStorage.getItem(key)||''));

export function createSupportAcademy({api,canAccess}){
 const link=document.getElementById('openAcademy'),status=document.getElementById('academyStatus');
 let revision=0,authorizedContext=null;
 function reset(){revision++;authorizedContext=null;link.hidden=true;link.removeAttribute('href');bindSupportText(status,'');status.classList.remove('error');}
 async function load(){
  reset();if(!canAccess())return;
  const current=revision,scope=context();bindSupportText(status,'Preparando el acceso a la academia…');
  try{
   const data=await api('academy');
   if(current!==revision||scope!==context()||!canAccess())return;
   const url=new URL(data.url);
   if(url.origin!=='https://claude.ai'||!url.pathname.startsWith('/artifact/')||url.username||url.password)throw Error('El enlace de la academia no está disponible.');
   authorizedContext=scope;link.href=url.href;link.hidden=false;bindSupportText(status,'');
  }catch(error){if(current!==revision)return;bindSupportText(status,error.message||'No fue posible abrir la academia. Intente nuevamente.');status.classList.add('error');}
 }
 link.addEventListener('click',event=>{if(!canAccess()||authorizedContext!==context()){event.preventDefault();reset();bindSupportText(status,'La sesión o el rol cambiaron. Vuelva a entrar a Academia Gentia.');status.classList.add('error');}});
 window.addEventListener('storage',event=>{if(event.key===null||contextKeys.includes(event.key))reset();});
 window.addEventListener('nexo:approval-context-changed',reset);
 window.addEventListener('pagehide',reset);
 return{load,reset};
}
