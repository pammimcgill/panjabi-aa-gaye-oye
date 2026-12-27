// Venue-local clock for event displays, rather than the visitor's timezone.
// BC's coastal region stopped changing clocks in March 2026; use a fixed
// offset after the transition so older browser/Worker TZ data stays correct.
export function eventTimeZone(event) {
  if(event.region==='Vancouver'||event.source==='Bell Performing Arts Centre'){
    return Date.parse(event.startsAt)>=Date.parse('2026-03-08T10:00:00Z')?'Etc/GMT+7':'America/Vancouver';
  }
  return 'America/Los_Angeles';
}
export function formatEventDate(event,options){
  const value=event.startsAt;
  if(!value)return 'Date to be confirmed';
  try{
    const {timeZoneName,hour,minute,second,...dateOptions}=options;
    if(event.dateOnly)return new Intl.DateTimeFormat('en-US',{...dateOptions,timeZone:'UTC'}).format(new Date(value))+(hour?' · Time to be confirmed':'');
    const zone=eventTimeZone(event);
    const fixed=zone==='Etc/GMT+7';
    return new Intl.DateTimeFormat('en-US',{...options,timeZone:zone,...(fixed?{timeZoneName:undefined}:{})}).format(new Date(value))+(fixed&&timeZoneName?' PCT':'');
  }catch{return String(value);}
}
const dayFormatters=new Map();
export function localEventDay(event) {
  if(event.dateOnly)return String(event.startsAt).slice(0,10);
  try {
    const zone=eventTimeZone(event);
    if(!dayFormatters.has(zone))dayFormatters.set(zone,new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}));
    const p=Object.fromEntries(dayFormatters.get(zone).formatToParts(new Date(event.startsAt)).map(p=>[p.type,p.value]));
    return [p.year,p.month,p.day].join('-');
  }catch{return String(event.startsAt||'').slice(0,10);}
}
