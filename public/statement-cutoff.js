// Match the statement calendar enforced by the database, regardless of browser/server timezone.
export function statementToday(now=new Date()){
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Costa_Rica',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now),part=type=>parts.find(value=>value.type===type).value;
 return `${part('year')}-${part('month')}-${part('day')}`;
}
export function validStatementCutoff(value,today=statementToday()){
 return typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&value>='0001-01-01'&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value&&value<=today;
}
