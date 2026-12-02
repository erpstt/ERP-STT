const fold=value=>String(value??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('es').trim();
export const collectionsUserName=user=>[user.first_name,user.last_name].filter(Boolean).join(' ').trim()||user.name||user.email||'Usuario';
export function collectionsUserOptions(users,subsidiaryId,query=''){
 if(!subsidiaryId)return[];
 const terms=fold(query).split(/\s+/).filter(Boolean);
 return users.filter(user=>user.is_active!==false&&(user.subsidiary_ids||[]).map(String).includes(String(subsidiaryId))&&terms.every(term=>fold(collectionsUserName(user)+' '+(user.email||'')).includes(term))).sort((a,b)=>collectionsUserName(a).localeCompare(collectionsUserName(b),'es',{sensitivity:'base'})).slice(0,50);
}
